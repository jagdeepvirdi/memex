// The source-selection SQL of topic pages against the real schema (Phase 11, S5.2). Opt-in (MEMEX_REALDB_TEST=1 and a
// migrated Postgres at DATABASE_URL). One transaction, rolled back; a second connection confirms nothing leaked.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { config } from 'dotenv'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'
import pg from 'pg'

const h = vi.hoisted(() => ({ client: null as null | { query: (...a: unknown[]) => Promise<unknown> } }))
vi.mock('../db/client', () => ({ pool: { query: (...a: unknown[]) => h.client!.query(...a) } }))
vi.mock('../lib/logger', () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }))

import { selectCandidates } from './topicPage'
import { setItemCategories, setItemTags } from '../db/helpers'

config({ path: resolve(dirname(fileURLToPath(import.meta.url)), '../../../.env') })
const enabled = process.env.MEMEX_REALDB_TEST === '1' && !!process.env.DATABASE_URL

describe.skipIf(!enabled)('topic page sources against the real database (rolled back)', () => {
  let tx: pg.Client
  let probe: pg.Client
  let before = 0
  const count = async (c: pg.Client) => Number((await c.query('SELECT count(*) FROM items')).rows[0].count)
  const asClient = () => tx as unknown as import('pg').PoolClient

  const add = async (title: string, over: { structured?: object; encrypted?: boolean; type?: string; deleted?: boolean } = {}) => {
    const { rows } = await tx.query(
      `INSERT INTO items (title, type, content, structured, encrypted, deleted_at) VALUES ($1, $2, 'topicprobe text', $3, $4, $5) RETURNING id`,
      [title, over.type ?? 'note', JSON.stringify(over.structured ?? {}), over.encrypted ?? false, over.deleted ? new Date() : null],
    )
    const id = String(rows[0].id)
    await setItemCategories(asClient(), id, ['TopicProbeCat'])
    await setItemTags(asClient(), id, ['topicprobetag'])
    return id
  }

  beforeAll(async () => {
    tx = new pg.Client({ connectionString: process.env.DATABASE_URL })
    probe = new pg.Client({ connectionString: process.env.DATABASE_URL })
    await Promise.all([tx.connect(), probe.connect()])
    before = await count(probe)
    await tx.query('BEGIN')
    h.client = tx as never
  })

  afterAll(async () => {
    const during = await count(probe)
    await tx.query('ROLLBACK')
    const after = await count(probe)
    await Promise.all([tx.end(), probe.end()])
    expect(during).toBe(before)
    expect(after).toBe(before)
  })

  it('finds originals by category and by tag, and never a page, a trashed, an encrypted or a password item', async () => {
    const ok1 = await add('Original one')
    const ok2 = await add('Original two')
    await add('A topic page', { structured: { topicPage: { scopeKey: 'x' } } })
    await add('Trashed', { deleted: true })
    await add('Encrypted', { encrypted: true })
    await add('Password', { type: 'password' })

    const byCategory = (await selectCandidates({ kind: 'category', name: 'TopicProbeCat' })).map((i) => i.id).sort()
    expect(byCategory).toEqual([ok1, ok2].sort())
    const byTag = (await selectCandidates({ kind: 'tag', name: 'TopicProbeTag' })).map((i) => i.id).sort()
    expect(byTag).toEqual([ok1, ok2].sort())
  })

  it('finds originals linked to an entity', async () => {
    const id = await add('Entity note')
    const { rows } = await tx.query(`INSERT INTO entities (name, type) VALUES ('Probe Person', 'person') RETURNING id`)
    await tx.query(`INSERT INTO item_entities (item_id, entity_id, role) VALUES ($1, $2, 'author')`, [id, rows[0].id])
    const found = await selectCandidates({ kind: 'entity', id: String(rows[0].id) })
    expect(found.map((i) => i.id)).toEqual([id])
  })
})
