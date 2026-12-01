// Saving topic pages against the real schema (Phase 11, S5.4). Opt-in (MEMEX_REALDB_TEST=1, Postgres migrated through 028).
// One transaction, rolled back; a second connection confirms nothing leaked. No AI: the generated page is a literal.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { config } from 'dotenv'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'
import pg from 'pg'

vi.mock('../db/client', () => ({ pool: { query: vi.fn() } }))
vi.mock('../lib/logger', () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }))

import { saveTopicPage, findTopicPageId } from './topicPageSave'
import { listRevisions } from './itemRevisions'
import { fetchItem } from '../db/helpers'

config({ path: resolve(dirname(fileURLToPath(import.meta.url)), '../../../.env') })
const enabled = process.env.MEMEX_REALDB_TEST === '1' && !!process.env.DATABASE_URL

const scope = { kind: 'tag', name: 'topicsaveprobe' } as const
const gen = (content: string, over: Record<string, unknown> = {}) => ({
  ok: true as const,
  page: { sections: [{ heading: 'H', lines: [{ text: 'a line', cites: [1] }] }] },
  content,
  sources: [{ id: '3f2b8c1e-0000-4000-8000-000000000001', title: 'Src', updatedAt: new Date('2026-12-01T00:00:00Z') }],
  kept: 3, dropped: 1, leftOut: 0, localOnly: false, model: 'ollama:test', ...over,
})

describe.skipIf(!enabled)('saving topic pages against the real database (rolled back)', () => {
  let tx: pg.Client
  let probe: pg.Client
  let before = 0
  const count = async (c: pg.Client) => Number((await c.query('SELECT count(*) FROM items')).rows[0].count)
  const asClient = () => tx as unknown as import('pg').PoolClient

  beforeAll(async () => {
    tx = new pg.Client({ connectionString: process.env.DATABASE_URL })
    probe = new pg.Client({ connectionString: process.env.DATABASE_URL })
    await Promise.all([tx.connect(), probe.connect()])
    before = await count(probe)
    await tx.query('BEGIN')
  })

  afterAll(async () => {
    const during = await count(probe)
    await tx.query('ROLLBACK')
    const after = await count(probe)
    await Promise.all([tx.end(), probe.end()])
    expect(during).toBe(before)
    expect(after).toBe(before)
  })

  it('creates an unreviewed page, finds it again by scope, and regenerating rewrites it in place with the old text in history', async () => {
    const first = await saveTopicPage(asClient(), scope, gen('first text') as never)
    expect(first.created).toBe(true)
    expect(first.item).toMatchObject({ title: 'Topic: topicsaveprobe', type: 'note', reviewed: false, tags: ['topic-page'] })
    expect((first.item.structured as { topicPage: { scopeKey: string; sources: unknown[] } }).topicPage).toMatchObject({ scopeKey: 'tag:topicsaveprobe' })
    expect(await findTopicPageId(asClient(), 'tag:topicsaveprobe')).toBe(first.item.id)

    // the user approves it and adds a tag of their own, then it is regenerated
    await tx.query(`UPDATE items SET reviewed = TRUE WHERE id = $1`, [first.item.id])
    await tx.query(`INSERT INTO tags (name) VALUES ('mine') ON CONFLICT DO NOTHING`)
    await tx.query(`INSERT INTO item_tags (item_id, tag_id) SELECT $1, id FROM tags WHERE name = 'mine'`, [first.item.id])

    const second = await saveTopicPage(asClient(), scope, gen('second text', { localOnly: true }) as never)
    expect(second.created).toBe(false)
    expect(second.item.id).toBe(first.item.id)
    expect(second.item).toMatchObject({ content: 'second text', reviewed: false })
    expect([...second.item.tags].sort()).toEqual(['local-only', 'mine', 'topic-page'])

    const revs = await listRevisions(asClient(), first.item.id)
    expect(revs).toHaveLength(1)
    expect(revs[0].actor).toBe('ai:ollama:test')
    expect(revs[0].before).toMatchObject({ content: 'first text' })

    // regenerating again with no private source drops the local-only tag, keeps the user's own
    const third = await saveTopicPage(asClient(), scope, gen('third text') as never)
    expect([...third.item.tags].sort()).toEqual(['mine', 'topic-page'])
    expect((await fetchItem(asClient(), first.item.id))!.content).toBe('third text')
  })
})
