// Ask evaluation against the real retrieval SQL (Phase 11, S1.5). Opt-in like the other *.realdb tests
// (MEMEX_REALDB_TEST=1 and a migrated Postgres with pgvector at DATABASE_URL); CI runs it against a throwaway database.
// The synthetic notes go into one transaction (every other item is hidden inside it), the deterministic hashed vectors
// stand in for an embedding model, the stub model answers, and the answers are marked by rules. Everything is rolled back.
// It guards the ranking SQL, the prompt, the citations and the marking; it does NOT measure a real model.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { config } from 'dotenv'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'
import pg from 'pg'

const h = vi.hoisted(() => ({ client: null as null | { query: (...a: unknown[]) => Promise<unknown> } }))
vi.mock('../db/client', () => ({ pool: { query: (...a: unknown[]) => h.client!.query(...a) } }))
vi.mock('../lib/logger', () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }))

import { retrieveItems } from './retrievalService'
import { NOTES } from './retrievalFixture'
import { hashedEmbedding } from './retrievalMetrics'
import { stubChat } from './askEvalStub'
import { loadFixture } from './askEvalDb'
import { loadQuestions, runAsk, runSearch, describeRun, describeSearch, type EvalContext } from './askEval'

config({ path: resolve(dirname(fileURLToPath(import.meta.url)), '../../../.env') })
const enabled = process.env.MEMEX_REALDB_TEST === '1' && !!process.env.DATABASE_URL

describe.skipIf(!enabled)('Ask evaluation against the real database (rolled back)', () => {
  let tx: pg.Client
  let probe: pg.Client
  let before = 0
  let ctx: EvalContext

  const liveCount = async (c: pg.Client) =>
    Number((await c.query(`SELECT count(*) FROM items WHERE deleted_at IS NULL`)).rows[0].count)

  beforeAll(async () => {
    tx = new pg.Client({ connectionString: process.env.DATABASE_URL })
    probe = new pg.Client({ connectionString: process.env.DATABASE_URL })
    await Promise.all([tx.connect(), probe.connect()])
    before = await liveCount(probe)
    await tx.query('BEGIN')
    h.client = tx as never
    const { noteOf } = await loadFixture(tx as never, NOTES)
    ctx = {
      questions: loadQuestions(),
      retrieve: (opts) => retrieveItems(opts, async (q) => hashedEmbedding(q)),
      idOf: (item) => noteOf.get(item.id),
      chat: async (prompt) => stubChat(prompt),
    }
  })

  afterAll(async () => {
    const during = await liveCount(probe) // another connection must not see the hidden items or the sample notes
    await tx.query('ROLLBACK')
    const after = await liveCount(probe)
    await Promise.all([tx.end(), probe.end()])
    expect(during).toBe(before)
    expect(after).toBe(before)
  })

  it('search: the right note is near the top through the real SQL', async () => {
    const s = await runSearch(ctx)
    // eslint-disable-next-line no-console
    console.log(`ask eval [sql] ${describeSearch(s)}`)
    expect(s.score.hitAt3).toBeGreaterThanOrEqual(0.9)
    expect(s.contextRecall).toBeGreaterThanOrEqual(0.9)
  })

  it('ask: the stub model scores above the floor on the full pipeline', async () => {
    const run = await runAsk(ctx)
    // eslint-disable-next-line no-console
    console.log(`ask eval [sql] ${describeRun(run)}`)
    expect(run.summary.score).toBeGreaterThanOrEqual(0.88)
    expect(run.summary.byKind.fact.passed).toBeGreaterThanOrEqual(14)
    expect(run.summary.byKind['multi-source'].passed).toBeGreaterThanOrEqual(3)
  })
})
