// Kindle import against the real schema. Opt-in like the other *.realdb tests (MEMEX_REALDB_TEST=1 and a Postgres migrated through
// 028 at DATABASE_URL). One transaction, rolled back; a second connection confirms nothing leaked. No AI, no network, invented text.
// Acceptance: import a file, import a longer copy, and only the new highlights are added, the user's own text stays, and the
// addition shows up in the item's history as an `import:kindle` change.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { config } from 'dotenv'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'
import pg from 'pg'

vi.mock('../db/client', () => ({ pool: { query: vi.fn() } }))
vi.mock('../lib/logger', () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }))

import { pool } from '../db/client'
import { parseClippings, planKindle, saveKindle } from './kindleImport'
import { listRevisions } from './itemRevisions'
import { setItemCategories, setItemTags } from '../db/helpers'

config({ path: resolve(dirname(fileURLToPath(import.meta.url)), '../../../.env') })
const enabled = process.env.MEMEX_REALDB_TEST === '1' && !!process.env.DATABASE_URL

const clip = (title: string, loc: number, text: string) =>
  `${title}\n- Your Highlight on page ${loc} | Location ${loc * 10}-${loc * 10 + 2} | Added on Monday, 3 March 2025 10:15:30 AM\n\n${text}\n==========\n`

const FIRST = clip('Slow Rivers (Omar Sample)', 1, 'Water remembers the shape of the land.') + clip('Slow Rivers (Omar Sample)', 2, 'Mud keeps time.')
const SECOND = FIRST + clip('Slow Rivers (Omar Sample)', 3, 'Rivers argue with stone and win.')

describe.skipIf(!enabled)('Kindle import against the real database (rolled back)', () => {
  let tx: pg.Client
  let probe: pg.Client
  let before = 0
  const count = async (c: pg.Client) => Number((await c.query("SELECT count(*) FROM items WHERE structured ? 'kindle'")).rows[0].count)
  const asClient = () => tx as unknown as import('pg').PoolClient
  const deps = { setTags: setItemTags, setCategories: setItemCategories }
  const run = async (file: string) => {
    const plan = await planKindle(parseClippings(file).books)
    const ids = await saveKindle(asClient(), plan.filter((b) => b.status !== 'skipped'), deps)
    return { plan, ids }
  }

  beforeAll(async () => {
    tx = new pg.Client({ connectionString: process.env.DATABASE_URL })
    probe = new pg.Client({ connectionString: process.env.DATABASE_URL })
    await Promise.all([tx.connect(), probe.connect()])
    before = await count(probe)
    await tx.query('BEGIN')
    // The plan step reads through the pool: send it to this transaction.
    vi.mocked(pool.query).mockImplementation(((...a: unknown[]) => (tx.query as (...x: unknown[]) => unknown)(...a)) as never)
  })

  afterAll(async () => {
    const during = await count(probe)
    await tx.query('ROLLBACK')
    const after = await count(probe)
    await Promise.all([tx.end(), probe.end()])
    expect(during).toBe(before)
    expect(after).toBe(before)
  })

  it('creates a book with its highlights, filed under Media > Books and tagged from-kindle', async () => {
    const { plan, ids } = await run(FIRST)
    expect(plan[0].status).toBe('new')
    expect(ids).toHaveLength(1)
    const { rows } = await tx.query(
      `SELECT i.type, i.title, i.content, i.reviewed, i.structured,
              (SELECT array_agg(c.name ORDER BY ic.depth) FROM item_categories ic JOIN categories c ON c.id = ic.category_id WHERE ic.item_id = i.id) AS cats,
              (SELECT array_agg(t.name) FROM item_tags it JOIN tags t ON t.id = it.tag_id WHERE it.item_id = i.id) AS tags
       FROM items i WHERE i.id = $1`,
      [ids[0]],
    )
    expect(rows[0].type).toBe('book')
    expect(rows[0].reviewed).toBe(false)
    expect(rows[0].cats).toEqual(['Media', 'Books'])
    expect(rows[0].tags).toEqual(['from-kindle'])
    expect(rows[0].content).toContain('Water remembers the shape of the land.')
    expect(rows[0].structured.highlights).toHaveLength(2)
    expect(rows[0].structured.author).toBe('Omar Sample')
  })

  it('importing the same file again plans nothing; a longer copy adds only the new highlight, keeps the user\'s text, and is tracked', async () => {
    const same = await planKindle(parseClippings(FIRST).books)
    expect(same[0].status).toBe('skipped')
    expect(same[0].reason).toBe('already-saved')

    const bookId = same[0].existingId!
    await tx.query(`UPDATE items SET content = content || E'\\n\\nMy own thoughts: loved it.' WHERE id = $1`, [bookId])

    const { plan, ids } = await run(SECOND)
    expect(plan[0].status).toBe('update')
    expect(plan[0].added.map((c) => c.text)).toEqual(['Rivers argue with stone and win.'])
    expect(ids).toEqual([bookId])

    const { rows } = await tx.query('SELECT content, structured FROM items WHERE id = $1', [bookId])
    expect(rows[0].content).toContain('My own thoughts: loved it.')
    expect(rows[0].content).toMatch(/Rivers argue with stone and win\. \(p\. 3, loc\. 30-32\)$/)
    expect(rows[0].structured.kindle.clips).toHaveLength(3)
    expect(rows[0].structured.highlights).toHaveLength(3)

    const history = await listRevisions(asClient(), bookId)
    expect(history[0].actor).toBe('import:kindle')
    expect(history[0].changedFields).toEqual(expect.arrayContaining(['content', 'structured']))
  })
})
