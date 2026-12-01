// Saving a verified topic page as an item (Phase 11, S5.4). One page per scope: generating again for the same scope rewrites
// that item through `trackRevision` (so the previous text stays in its history) and sets it back to unreviewed.
import type { PoolClient } from 'pg'
import { createItem, fetchItem, setItemTags } from '../db/helpers.js'
import { trackRevision, aiActor } from './itemRevisions.js'
import { scopeKey, scopeLabel, type TopicScope, type TopicResult } from './topicPage.js'
import type { Item } from '../../../shared/types.js'

export const TOPIC_TAG = 'topic-page'
export const LOCAL_ONLY_TAG = 'local-only'

type Generated = Extract<TopicResult, { ok: true }>

/** What lives in `items.structured.topicPage`. `sources` is in citation order ([1] is the first). */
export function topicPageStructured(scope: TopicScope, r: Generated, now = new Date()) {
  return {
    topicPage: {
      scopeKey: scopeKey(scope),
      scope,
      sources: r.sources.map((s) => ({ id: s.id, title: s.title, updatedAt: new Date(s.updatedAt).toISOString() })),
      sections: r.page.sections,
      generatedAt: now.toISOString(),
      model: r.model,
      kept: r.kept,
      dropped: r.dropped,
      leftOut: r.leftOut,
    },
  }
}

export async function findTopicPageId(client: Pick<PoolClient, 'query'>, key: string): Promise<string | null> {
  const { rows } = await client.query<{ id: string }>(
    `SELECT id FROM items WHERE structured->'topicPage'->>'scopeKey' = $1 AND deleted_at IS NULL ORDER BY created_at LIMIT 1`,
    [key],
  )
  return rows[0]?.id ?? null
}

/** Tags for the page: keep what the user added, set `topic-page`, and set `local-only` exactly when a source needs it. */
export function topicTags(existing: string[], localOnly: boolean): string[] {
  const rest = existing.filter((t) => t !== TOPIC_TAG && t !== LOCAL_ONLY_TAG)
  return [TOPIC_TAG, ...(localOnly ? [LOCAL_ONLY_TAG] : []), ...rest]
}

/** Creates the page, or rewrites the existing page for this scope. The caller owns the transaction. */
export async function saveTopicPage(
  client: PoolClient,
  scope: TopicScope,
  r: Generated,
): Promise<{ item: Item; created: boolean }> {
  const title = `Topic: ${scopeLabel(scope)}`.slice(0, 200)
  const structured = topicPageStructured(scope, r)
  const existingId = await findTopicPageId(client, scopeKey(scope))

  if (!existingId) {
    const item = await createItem(client, {
      title,
      type: 'note',
      content: r.content,
      structured,
      source: 'manual',
      tags: topicTags([], r.localOnly),
      reviewed: false, // AI-written: it waits for the user's approval, and Ask ignores it until then
    })
    await client.query('UPDATE items SET extraction_model = $1 WHERE id = $2', [r.model, item.id])
    return { item: (await fetchItem(client, item.id))!, created: true }
  }

  const before = await fetchItem(client, existingId)
  await trackRevision(client, existingId, aiActor(r.model), async () => {
    await client.query(
      `UPDATE items SET title = $1, content = $2, structured = $3, extraction_model = $4, reviewed = FALSE, updated_at = NOW() WHERE id = $5`,
      [title, r.content, JSON.stringify(structured), r.model, existingId],
    )
    await setItemTags(client, existingId, topicTags(before?.tags ?? [], r.localOnly))
  })
  return { item: (await fetchItem(client, existingId))!, created: false }
}
