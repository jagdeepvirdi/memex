// Database side of the Ask evaluation: puts the synthetic notes into a transaction the caller rolls back.
// Used by askEval.realdb.test.ts and `npm run eval:ask -- --sql`. Never commits.
import { hashedEmbedding } from './retrievalMetrics.js'
import { activeEmbeddingId } from './embeddingService.js'
import type { FixtureNote } from './retrievalFixture.js'

export const MARK = 'askeval'

interface Queryable {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>
}

/**
 * Inside the caller's transaction: soft-delete every other item (so only the sample notes can be retrieved, even on a
 * library with real notes), then insert the sample notes with the deterministic hashed vectors under the active model id.
 * Returns database id -> fixture id. The caller must ROLLBACK; nothing here is meant to be kept.
 */
export async function loadFixture(tx: Queryable, notes: FixtureNote[]): Promise<{ noteOf: Map<string, string> }> {
  await tx.query(`UPDATE items SET deleted_at = now() WHERE deleted_at IS NULL`)
  const noteOf = new Map<string, string>()
  for (const n of notes) {
    const vec = JSON.stringify(hashedEmbedding(`${n.title}\n\n${n.content}`))
    const { rows } = await tx.query(
      `INSERT INTO items (title, type, content, embedding, embedding_model)
       VALUES ($1, 'note', $2, $3::vector, $4) RETURNING id`,
      [`${MARK} ${n.title}`, n.content, vec, activeEmbeddingId()],
    )
    noteOf.set(String(rows[0].id), n.id)
  }
  return { noteOf }
}
