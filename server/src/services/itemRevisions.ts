// Change history (Phase 11, S4): every writer that changes what an item SAYS wraps its work in `trackRevision`, which
// reads the item before and after inside the writer's own transaction and, when something changed, stores the BEFORE
// values of the changed fields. Restoring is itself a tracked change, so nothing is ever lost by restoring.
//
// Not tracked on purpose (flags and bookkeeping, not content): review-all and bulk priority (a flag), share tokens,
// GitHub stats, recipe-extraction status, embeddings and `extraction_model`-only writes, soft delete (Trash restores it).
// Never stored for encrypted/password items. The first classification of a freshly imported note is skipped
// (`skipIfUnclassified`): there is nothing meaningful to go back to.
import type { PoolClient } from 'pg'
import { fetchItem, setItemCategories, setItemTags } from '../db/helpers.js'
import { extractAndLinkEntities } from './entityService.js'
import logger from '../lib/logger.js'
import type { Item, ItemRevision } from '../../../shared/types.js'

export const KEEP_REVISIONS = 20
export const TRACKED_FIELDS = ['title', 'type', 'content', 'structured', 'categories', 'tags'] as const
export type TrackedField = (typeof TRACKED_FIELDS)[number]
type Before = Partial<Record<TrackedField, unknown>>

export const aiActor = (model: string | null | undefined): string => `ai:${model || 'unknown'}`

export function revisionSkipped(item: Pick<Item, 'encrypted' | 'type'> | null): boolean {
  return !item || !!item.encrypted || item.type === 'password'
}

const valueOf = (item: Item, f: TrackedField): unknown => (item as unknown as Record<string, unknown>)[f]

/** Which tracked fields differ between two reads of the same item. */
export function changedFields(before: Item, after: Item): TrackedField[] {
  return TRACKED_FIELDS.filter((f) => JSON.stringify(valueOf(before, f)) !== JSON.stringify(valueOf(after, f)))
}

export interface TrackOptions {
  /** Skip the revision when the item had no structured data yet (first classification of an import). */
  skipIfUnclassified?: boolean
}

/**
 * Runs `work` and records a revision if a tracked field changed. Must be called inside the writer's transaction.
 * Recording is failure-soft through a savepoint: a problem with the history never fails or rolls back the real change.
 */
export async function trackRevision<T>(
  client: PoolClient,
  itemId: string,
  actor: string,
  work: () => Promise<T>,
  opts: TrackOptions = {},
): Promise<T> {
  let before: Item | null = null
  try {
    before = await fetchItem(client, itemId)
  } catch (err) {
    logger.warn({ err }, 'Could not read an item before a change; no history entry')
  }
  const result = await work()
  if (revisionSkipped(before)) return result
  if (opts.skipIfUnclassified && Object.keys(before!.structured ?? {}).length === 0) return result

  try {
    const after = await fetchItem(client, itemId)
    if (!after) return result
    const fields = changedFields(before!, after)
    if (fields.length === 0) return result
    const snapshot: Before = {}
    for (const f of fields) snapshot[f] = valueOf(before!, f)
    await client.query('SAVEPOINT item_revision')
    try {
      await client.query(
        'INSERT INTO item_revisions (item_id, actor, changed_fields, before, created_at) VALUES ($1, $2, $3, $4, clock_timestamp())',
        [itemId, actor, fields, JSON.stringify(snapshot)],
      )
      await client.query(
        `DELETE FROM item_revisions WHERE item_id = $1 AND id NOT IN (
           SELECT id FROM item_revisions WHERE item_id = $1 ORDER BY created_at DESC, id DESC LIMIT ${KEEP_REVISIONS})`,
        [itemId],
      )
      await client.query('RELEASE SAVEPOINT item_revision')
    } catch (err) {
      await client.query('ROLLBACK TO SAVEPOINT item_revision')
      throw err
    }
  } catch (err) {
    logger.warn({ err }, 'Could not record an item revision')
  }
  return result
}

interface RevisionRow {
  id: string
  item_id: string
  created_at: Date
  actor: string
  changed_fields: TrackedField[]
  before: Before
}

export const toRevision = (r: RevisionRow): ItemRevision => ({
  id: r.id,
  itemId: r.item_id,
  createdAt: new Date(r.created_at).toISOString(),
  actor: r.actor,
  changedFields: r.changed_fields,
  before: r.before,
})

export async function listRevisions(client: PoolClient, itemId: string): Promise<ItemRevision[]> {
  const { rows } = await client.query<RevisionRow>(
    'SELECT id, item_id, created_at, actor, changed_fields, before FROM item_revisions WHERE item_id = $1 ORDER BY created_at DESC, id DESC',
    [itemId],
  )
  return rows.map(toRevision)
}

export type RestoreResult = { ok: true; item: Item } | { ok: false; status: 404 | 409; error: string }

/**
 * Puts the changed fields of one revision back. Refuses encrypted/password items. The restore is itself a tracked change
 * (actor `user`), so it can be undone. The caller owns the transaction and re-embeds after commit.
 */
export async function restoreRevision(client: PoolClient, itemId: string, revisionId: string): Promise<RestoreResult> {
  const current = await fetchItem(client, itemId)
  if (!current) return { ok: false, status: 404, error: 'Item not found' }
  if (revisionSkipped(current)) return { ok: false, status: 409, error: 'This item is encrypted, so it has no history.' }
  const { rows } = await client.query<RevisionRow>(
    'SELECT id, item_id, created_at, actor, changed_fields, before FROM item_revisions WHERE id = $1 AND item_id = $2',
    [revisionId, itemId],
  )
  if (rows.length === 0) return { ok: false, status: 404, error: 'Revision not found' }
  const before = rows[0].before

  await trackRevision(client, itemId, 'user', async () => {
    const sets: string[] = []
    const params: unknown[] = []
    const add = (col: string, value: unknown) => { params.push(value); sets.push(`${col} = $${params.length}`) }
    if ('title' in before) add('title', before.title)
    if ('type' in before) add('type', before.type)
    if ('content' in before) add('content', before.content)
    if ('structured' in before) add('structured', JSON.stringify(before.structured ?? {}))
    if (sets.length > 0) {
      params.push(itemId)
      await client.query(`UPDATE items SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${params.length}`, params)
    }
    if ('categories' in before) await setItemCategories(client, itemId, (before.categories as string[]) ?? [])
    if ('tags' in before) await setItemTags(client, itemId, (before.tags as string[]) ?? [])
    if ('structured' in before || 'type' in before) {
      const now = await fetchItem(client, itemId)
      if (now) await extractAndLinkEntities(client, itemId, now.type, now.structured)
    }
  })
  const item = await fetchItem(client, itemId)
  return { ok: true, item: item! }
}
