// The gaps SQL against the real schema (Phase 11, S2). Opt-in like the other *.realdb tests (MEMEX_REALDB_TEST=1 and a
// Postgres migrated through 027 at DATABASE_URL). Everything runs in one transaction that is rolled back; a second
// connection checks that nothing leaked. No AI, no embeddings.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { config } from 'dotenv'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'
import pg from 'pg'

const h = vi.hoisted(() => ({ client: null as null | { query: (...a: unknown[]) => Promise<unknown> } }))
vi.mock('../db/client', () => ({ pool: { query: (...a: unknown[]) => h.client!.query(...a) } }))
vi.mock('../lib/logger', () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }))

import { recordGap, listGaps, updateGap, deleteGap, checkGapsForItem } from './gapService'

config({ path: resolve(dirname(fileURLToPath(import.meta.url)), '../../../.env') })
const enabled = process.env.MEMEX_REALDB_TEST === '1' && !!process.env.DATABASE_URL

describe.skipIf(!enabled)('ask_gaps against the real database (rolled back)', () => {
  let tx: pg.Client
  let probe: pg.Client
  let before = 0
  const count = async (c: pg.Client) => Number((await c.query('SELECT count(*) FROM ask_gaps')).rows[0].count)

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

  it('the same question in another spelling counts up instead of adding a row', async () => {
    const a = await recordGap('What is the Wifi code?', 'no_sources')
    const b = await recordGap('  what is the wifi code ', 'model_unknown')
    expect(a).toBeTruthy()
    expect(b).toBe(a)
    const gaps = await listGaps()
    expect(gaps).toHaveLength(1)
    expect(gaps[0]).toMatchObject({ question: 'What is the Wifi code?', timesAsked: 2, reason: 'model_unknown', status: 'open' })
  })

  it('a matching new note makes it maybe_answered; asking again reopens it; dismissed stays dismissed', async () => {
    const [gap] = await listGaps()
    const { rows } = await tx.query(`INSERT INTO items (title, type, content) VALUES ('Cabin', 'note', 'The wifi code is on the fridge.') RETURNING id`)
    const itemId = String(rows[0].id)
    expect(await checkGapsForItem({ id: itemId, title: 'Cabin', content: 'The wifi code is on the fridge.' })).toBe(1)
    expect((await listGaps())[0]).toMatchObject({ status: 'maybe_answered', answeredByItemId: itemId })

    await recordGap('What is the wifi code', 'no_sources')
    expect((await listGaps())[0]).toMatchObject({ status: 'open', answeredByItemId: null })

    await updateGap(gap.id, 'dismissed')
    await recordGap('what is the wifi code?', 'no_sources')
    expect(await listGaps()).toHaveLength(0) // dismissed: not in the default (open + maybe-answered) list
    expect((await listGaps(['dismissed']))[0].timesAsked).toBe(4)
  })

  it('delete removes it', async () => {
    const [gap] = await listGaps(['dismissed'])
    expect(await deleteGap(gap.id)).toBe(true)
    expect(await deleteGap(gap.id)).toBe(false)
  })
})
