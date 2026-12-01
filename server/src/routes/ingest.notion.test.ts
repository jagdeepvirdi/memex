import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest'
import request from 'supertest'
import jwt from 'jsonwebtoken'
import AdmZip from 'adm-zip'
import { app } from '../index'
import { pool } from '../db/client'
import { classifyAndUpdateBatch } from '../services/enrichBatch'
import { setItemTags } from '../db/helpers'

vi.hoisted(() => { process.env.INGEST_RATE_LIMIT_MAX = '1000' })

vi.mock('../db/client', () => ({ pool: { query: vi.fn(), connect: vi.fn() } }))
vi.mock('../services/classifier', () => ({ classify: vi.fn(), classifyBatch: vi.fn() }))
vi.mock('../services/scraper', () => ({ scrapeUrl: vi.fn() }))
vi.mock('../services/summarizer', () => ({ summarizeAndClassify: vi.fn() }))
vi.mock('../services/embedder', () => ({ embedQuery: vi.fn(), embedItem: vi.fn() }))
vi.mock('../services/enrichBatch', () => ({ classifyAndUpdateBatch: vi.fn().mockResolvedValue(undefined) }))
vi.mock('../db/helpers', async orig => ({ ...(await orig<typeof import('../db/helpers')>()), setItemTags: vi.fn().mockResolvedValue(undefined) }))

let AUTH = ''
beforeAll(() => {
  AUTH = `Bearer ${jwt.sign({ userId: 'u1', email: 't@t.com' }, process.env.JWT_SECRET || 'memex-default-secret')}`
})

function mockClient() {
  let n = 0
  const client = {
    query: vi.fn().mockImplementation(async (sql: string) =>
      /INSERT INTO items/.test(sql) ? { rows: [{ id: `item-${++n}` }] } : { rows: [] }),
    release: vi.fn(),
  }
  vi.mocked(pool.connect).mockResolvedValue(client as never)
  return client
}

// Synthetic export: invented pages, made-up ids.
const ID1 = '3f2a9c0e1b7d4c5a8e6f0a1b2c3d4e5f'
const ID2 = '0a1b2c3d4e5f60718293a4b5c6d7e8f9'
const ID3 = 'aaaabbbbccccddddeeeeffff00001111'
const zipOf = (files: Record<string, string>) => {
  const z = new AdmZip()
  for (const [name, text] of Object.entries(files)) z.addFile(name, Buffer.from(text, 'utf8'))
  return z.toBuffer()
}
const EXPORT = zipOf({
  [`Export/Recipes ${ID3}.csv`]: 'Name,Tags\nSoup,dinner\n',
  [`Export/Recipes ${ID3}/Soup ${ID1}.md`]: `# Soup\n\nTags: dinner\n\nSimmer for an hour. See [Bread](Bread%20${ID2}.md).`,
  [`Export/Recipes ${ID3}/Bread ${ID2}.md`]: '# Bread\n\nTags: baking\n\nBake it.',
})

const upload = (buf: Buffer, name: string, dryRun?: boolean) => {
  const r = request(app).post('/api/ingest/notion').set('Authorization', AUTH).attach('file', buf, name)
  return dryRun === undefined ? r : r.field('dryRun', String(dryRun))
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(pool.query).mockResolvedValue({ rows: [] } as never) // no running job, nothing already saved
})

describe('POST /api/ingest/notion', () => {
  it('requires auth', async () => {
    expect((await request(app).post('/api/ingest/notion')).status).toBe(401)
  })

  it('400s with no file', async () => {
    const res = await request(app).post('/api/ingest/notion').set('Authorization', AUTH)
    expect(res.status).toBe(400)
    expect(res.body.error).toMatch(/no file/i)
  })

  it('400s with a readable message when the file is not a ZIP', async () => {
    const res = await upload(Buffer.from('nope'), 'export.zip')
    expect(res.status).toBe(400)
    expect(res.body.error).toMatch(/Markdown & CSV/)
  })

  it('400s when the export has no pages', async () => {
    const res = await upload(zipOf({ [`Export/Recipes ${ID3}.csv`]: 'a,b\n1,2\n' }), 'export.zip')
    expect(res.status).toBe(400)
    expect(res.body.error).toMatch(/No Notion pages/)
  })

  it('a dry run lists the pages with cleaned titles and tags and writes nothing', async () => {
    const client = mockClient()
    const res = await upload(EXPORT, 'export.zip', true)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ dryRun: true, total: 2, new: 2, skipped: 0, otherFilesIgnored: 1 })
    const soup = res.body.entries.find((e: { title: string }) => e.title === 'Soup')
    expect(soup.tags).toEqual(['from-notion', 'dinner', 'recipes'])
    expect(soup.path).toBe('Export/Recipes/Soup.md')
    expect(pool.connect).not.toHaveBeenCalled()
    expect(client.query).not.toHaveBeenCalled()
    expect(classifyAndUpdateBatch).not.toHaveBeenCalled()
  })

  it('saves the pages in one transaction with the from-notion tag, then classifies them in the background', async () => {
    const client = mockClient()
    const res = await upload(EXPORT, 'export.zip')
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ dryRun: false, saved: 2, new: 2 })
    expect(res.body.jobId).toBeTruthy()
    const sqls = client.query.mock.calls.map(c => String(c[0]))
    expect(sqls[0]).toBe('BEGIN')
    expect(sqls.filter(s => /INSERT INTO items/.test(s))).toHaveLength(2)
    expect(sqls.at(-1)).toBe('COMMIT')
    expect(vi.mocked(setItemTags)).toHaveBeenCalledWith(client, 'item-1', expect.arrayContaining(['from-notion']))
    expect(classifyAndUpdateBatch).toHaveBeenCalledTimes(1)
    const [ids, inputs] = vi.mocked(classifyAndUpdateBatch).mock.calls[0] as unknown as [string[], Array<{ title: string; content: string; labels: string[] }>]
    expect(ids).toEqual(['item-1', 'item-2'])
    const soup = inputs.find(i => i.title === 'Soup')!
    expect(soup.content).toBe('Simmer for an hour. See Bread.')
    expect(soup.labels).toEqual(expect.arrayContaining(['from-notion', 'dinner']))
  })

  it('409s while another Notion import is running', async () => {
    vi.mocked(pool.query).mockResolvedValue({ rows: [{ id: 'job-1' }] } as never)
    const res = await upload(EXPORT, 'export.zip')
    expect(res.status).toBe(409)
  })

  it('rolls back and answers 500 when saving fails', async () => {
    const client = { query: vi.fn().mockImplementation(async (sql: string) => { if (/INSERT INTO items/.test(sql)) throw new Error('boom'); return { rows: [] } }), release: vi.fn() }
    vi.mocked(pool.connect).mockResolvedValue(client as never)
    const res = await upload(EXPORT, 'export.zip')
    expect(res.status).toBe(500)
    expect(client.query.mock.calls.map(c => String(c[0]))).toContain('ROLLBACK')
    expect(client.release).toHaveBeenCalled()
  })
})
