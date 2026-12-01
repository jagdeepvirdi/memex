// Change history against the real schema (Phase 11, S4.6). Opt-in like the other *.realdb tests (MEMEX_REALDB_TEST=1 and a
// Postgres migrated through 028 at DATABASE_URL). Everything runs in one transaction that is rolled back, and a second
// connection confirms nothing leaked. No AI: the classification result is a literal.
// Acceptance: re-classify an item, see the revision, restore it, and the original text/categories/tags are back.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { config } from 'dotenv'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'
import pg from 'pg'

vi.mock('../db/client', () => ({ pool: { query: vi.fn() } }))
vi.mock('../lib/logger', () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }))

import { applyClassificationResult } from './itemService'
import { listRevisions, restoreRevision, trackRevision, KEEP_REVISIONS } from './itemRevisions'
import { fetchItem, setItemCategories, setItemTags } from '../db/helpers'

config({ path: resolve(dirname(fileURLToPath(import.meta.url)), '../../../.env') })
const enabled = process.env.MEMEX_REALDB_TEST === '1' && !!process.env.DATABASE_URL

describe.skipIf(!enabled)('item history against the real database (rolled back)', () => {
  let tx: pg.Client
  let probe: pg.Client
  let before = 0
  const count = async (c: pg.Client) => Number((await c.query('SELECT count(*) FROM item_revisions')).rows[0].count)
  const asClient = () => tx as unknown as import('pg').PoolClient

  const newItem = async (type = 'note', encrypted = false) => {
    const { rows } = await tx.query(
      `INSERT INTO items (title, type, content, structured, encrypted) VALUES ('Original title', $1, 'Original text', '{"summary":"old"}', $2) RETURNING id`,
      [type, encrypted],
    )
    const id = String(rows[0].id)
    await setItemCategories(asClient(), id, ['Food', 'Bakery'])
    await setItemTags(asClient(), id, ['bread'])
    return id
  }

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

  it('re-classify -> a revision by the AI -> restore -> the original is back, and the restore is itself undoable', async () => {
    const id = await newItem()
    await applyClassificationResult(asClient(), id, {
      type: 'recipe', title: 'Sourdough loaf', summary: 'A loaf', structured: { servings: 2 }, categories: ['Food', 'Savory'], tags: ['dinner'],
      confidence: 90, model: 'gemini:test',
    } as never, false)

    const changed = await fetchItem(asClient(), id)
    expect(changed).toMatchObject({ title: 'Sourdough loaf', type: 'recipe', categories: ['Food', 'Savory'], tags: ['dinner'] })

    const revs = await listRevisions(asClient(), id)
    expect(revs).toHaveLength(1)
    expect(revs[0].actor).toBe('ai:gemini:test')
    expect(revs[0].changedFields.sort()).toEqual(['categories', 'structured', 'tags', 'title', 'type'])
    expect(revs[0].before).toMatchObject({ title: 'Original title', type: 'note', categories: ['Food', 'Bakery'], tags: ['bread'] })

    const out = await restoreRevision(asClient(), id, revs[0].id)
    expect(out.ok).toBe(true)
    const restored = await fetchItem(asClient(), id)
    expect(restored).toMatchObject({ title: 'Original title', type: 'note', content: 'Original text', categories: ['Food', 'Bakery'], tags: ['bread'] })
    expect(restored!.structured).toEqual({ summary: 'old' })

    const after = await listRevisions(asClient(), id)
    expect(after).toHaveLength(2)
    expect(after[0].actor).toBe('user') // the restore is a change too
  })

  it('never records an encrypted or password item, and refuses to restore one', async () => {
    const enc = await newItem('note', true)
    await trackRevision(asClient(), enc, 'user', async () => { await tx.query(`UPDATE items SET title = 'changed' WHERE id = $1`, [enc]) })
    expect(await listRevisions(asClient(), enc)).toHaveLength(0)
    const out = await restoreRevision(asClient(), enc, '3f2b8c1e-0000-4000-8000-0000000000aa')
    expect(out).toMatchObject({ ok: false, status: 409 })
  })

  it('keeps only the last 20 revisions per item', async () => {
    const id = await newItem()
    for (let n = 0; n < KEEP_REVISIONS + 5; n++) {
      await trackRevision(asClient(), id, 'user', async () => { await tx.query(`UPDATE items SET title = $2 WHERE id = $1`, [id, `title ${n}`]) })
    }
    const revs = await listRevisions(asClient(), id)
    expect(revs).toHaveLength(KEEP_REVISIONS)
    expect(revs[0].before).toEqual({ title: `title ${KEEP_REVISIONS + 3}` }) // newest first
  })

  it('deleting the item removes its history', async () => {
    const id = await newItem()
    await trackRevision(asClient(), id, 'user', async () => { await tx.query(`UPDATE items SET title = 'x' WHERE id = $1`, [id]) })
    await tx.query('DELETE FROM items WHERE id = $1', [id])
    expect(Number((await tx.query('SELECT count(*) FROM item_revisions WHERE item_id = $1', [id])).rows[0].count)).toBe(0)
  })
})
