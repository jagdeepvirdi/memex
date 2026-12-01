import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest'
import request from 'supertest'
import jwt from 'jsonwebtoken'
import { app } from '../index'
import { pool } from '../db/client'
import { embedAndStoreItem } from '../services/embeddingService'
import { classifyAndUpdateBatch } from '../services/enrichBatch'

vi.hoisted(() => { process.env.INGEST_RATE_LIMIT_MAX = '1000' })

vi.mock('../db/client', () => ({ pool: { query: vi.fn(), connect: vi.fn() } }))
vi.mock('../services/classifier', () => ({ classify: vi.fn(), classifyBatch: vi.fn() }))
vi.mock('../services/scraper', () => ({ scrapeUrl: vi.fn() }))
vi.mock('../services/summarizer', () => ({ summarizeAndClassify: vi.fn() }))
vi.mock('../services/embedder', () => ({ embedQuery: vi.fn(), embedItem: vi.fn() }))
vi.mock('../services/embeddingService', async orig => ({ ...(await orig<typeof import('../services/embeddingService')>()), embedAndStoreItem: vi.fn().mockResolvedValue('embedded') }))
vi.mock('../services/enrichBatch', () => ({ classifyAndUpdateBatch: vi.fn().mockResolvedValue(undefined) }))
vi.mock('../db/helpers', async orig => ({
  ...(await orig<typeof import('../db/helpers')>()),
  setItemTags: vi.fn().mockResolvedValue(undefined),
  setItemCategories: vi.fn().mockResolvedValue(undefined),
}))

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

// Synthetic clippings: invented books only.
const CLIPS = [
  'The Garden Year (Mira Test)', '- Your Highlight on page 12 | Location 123-125 | Added on Monday, 3 March 2025 10:15:30 AM', '', 'Plant the beans after the last frost.', '==========',
  'The Garden Year (Mira Test)', '- Your Highlight on page 14 | Location 150 | Added on Monday, 3 March 2025 10:20:30 AM', '', 'Mulch keeps the soil cool.', '==========',
  'Slow Rivers (Omar Sample)', '- Your Highlight at location 80-81 | Added on Friday, 7 March 2025 8:00:00 PM', '', 'Water remembers the shape of the land.', '==========',
  'Slow Rivers (Omar Sample)', '- Your Bookmark at location 90 | Added on Friday, 7 March 2025 8:01:00 PM', '', '==========',
].join('\n')

const upload = (buf: Buffer | string, name: string, dryRun?: boolean) => {
  const r = request(app).post('/api/ingest/kindle').set('Authorization', AUTH).attach('file', Buffer.from(buf), name)
  return dryRun === undefined ? r : r.field('dryRun', String(dryRun))
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(pool.query).mockResolvedValue({ rows: [] } as never) // no book saved yet
})

describe('POST /api/ingest/kindle', () => {
  it('requires auth', async () => {
    expect((await request(app).post('/api/ingest/kindle')).status).toBe(401)
  })

  it('400s with no file', async () => {
    expect((await request(app).post('/api/ingest/kindle').set('Authorization', AUTH)).status).toBe(400)
  })

  it('400s with a readable message for a file that is not a clippings file', async () => {
    const res = await upload('just some text\nand more', 'notes.txt')
    expect(res.status).toBe(400)
    expect(res.body.error).toMatch(/English Kindle/)
  })

  it('a dry run lists the books and what would be saved, and writes nothing', async () => {
    const client = mockClient()
    const res = await upload(CLIPS, 'My Clippings.txt', true)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ dryRun: true, total: 2, new: 2, updated: 0, skipped: 0, highlightsToAdd: 3, ignored: 1 })
    expect(res.body.entries.map((e: { title: string; highlights: number }) => [e.title, e.highlights])).toEqual([['The Garden Year', 2], ['Slow Rivers', 1]])
    expect(pool.connect).not.toHaveBeenCalled()
    expect(client.query).not.toHaveBeenCalled()
    expect(classifyAndUpdateBatch).not.toHaveBeenCalled()
  })

  it('saves the books in one transaction, calls no classifier, and indexes the new items', async () => {
    const client = mockClient()
    vi.mocked(pool.query).mockImplementation(async (sql: unknown) =>
      (/FROM items WHERE id/.test(String(sql)) ? { rows: [{ id: 'item-1', title: 'T', content: 'C' }] } : { rows: [] }) as never)
    const res = await upload(CLIPS, 'My Clippings.txt')
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ dryRun: false, saved: 2, new: 2 })
    const sqls = client.query.mock.calls.map(c => String(c[0]))
    expect(sqls[0]).toBe('BEGIN')
    expect(sqls.filter(s => /INSERT INTO items/.test(s))).toHaveLength(2)
    expect(sqls.at(-1)).toBe('COMMIT')
    expect(classifyAndUpdateBatch).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(embedAndStoreItem).toHaveBeenCalled())
    expect(res.body.entries.every((e: { status: string; itemId?: string }) => e.status === 'saved' && e.itemId)).toBe(true)
  })

  it('importing the same file again saves nothing', async () => {
    vi.mocked(pool.query).mockImplementation(async (sql: unknown) =>
      (/kindle,key/.test(String(sql))
        ? { rows: [{ id: 'old', clips: [
            { kind: 'highlight', text: 'Plant the beans after the last frost.' },
            { kind: 'highlight', text: 'Mulch keeps the soil cool.' },
            { kind: 'highlight', text: 'Water remembers the shape of the land.' },
          ] }] }
        : { rows: [] }) as never)
    const res = await upload(CLIPS, 'My Clippings.txt')
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ saved: 0, new: 0, updated: 0, skipped: 2 })
    expect(pool.connect).not.toHaveBeenCalled()
  })

  it('rolls back and answers 500 when saving fails', async () => {
    const client = { query: vi.fn().mockImplementation(async (sql: string) => { if (/INSERT INTO items/.test(sql)) throw new Error('boom'); return { rows: [] } }), release: vi.fn() }
    vi.mocked(pool.connect).mockResolvedValue(client as never)
    const res = await upload(CLIPS, 'My Clippings.txt')
    expect(res.status).toBe(500)
    expect(client.query.mock.calls.map(c => String(c[0]))).toContain('ROLLBACK')
    expect(client.release).toHaveBeenCalled()
  })
})
