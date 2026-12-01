// The "gaps" list (Phase 11, S2): questions Ask could not answer from the library. Question text stays in this database;
// nothing here calls an AI. Recording is failure-soft: a broken gaps table must never break Ask.
import { pool } from '../db/client.js'
import logger from '../lib/logger.js'
import { contentWords } from './askEvalStub.js'
import type { AskGap, AskGapReason, AskGapStatus } from '../../../shared/types.js'

const MAX_QUESTION = 1000

/** The same question in any spelling: lower case, punctuation gone, spaces collapsed. */
export function questionKey(question: string): string {
  return question
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_QUESTION)
}

interface GapRow {
  id: string
  question: string
  reason: AskGapReason
  status: AskGapStatus
  times_asked: number
  first_asked_at: Date
  last_asked_at: Date
  answered_by_item_id: string | null
}

export function rowToGap(r: GapRow): AskGap {
  return {
    id: r.id,
    question: r.question,
    reason: r.reason,
    status: r.status,
    timesAsked: r.times_asked,
    firstAskedAt: new Date(r.first_asked_at).toISOString(),
    lastAskedAt: new Date(r.last_asked_at).toISOString(),
    answeredByItemId: r.answered_by_item_id,
  }
}

/**
 * Records that `question` was not answered. The same question counts up instead of adding a row. A question the user had
 * dismissed stays dismissed (they said they do not care); one marked answered or maybe-answered is asked again, so it
 * goes back to open. Returns the gap id, or null when recording failed.
 */
export async function recordGap(question: string, reason: AskGapReason): Promise<string | null> {
  const key = questionKey(question)
  if (!key) return null
  try {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO ask_gaps (question, question_key, reason)
       VALUES ($1, $2, $3)
       ON CONFLICT (question_key) DO UPDATE SET
         times_asked = ask_gaps.times_asked + 1,
         last_asked_at = NOW(),
         reason = EXCLUDED.reason,
         status = CASE WHEN ask_gaps.status = 'dismissed' THEN 'dismissed' ELSE 'open' END,
         answered_by_item_id = CASE WHEN ask_gaps.status = 'dismissed' THEN ask_gaps.answered_by_item_id ELSE NULL END
       RETURNING id`,
      [question.trim().slice(0, MAX_QUESTION), key, reason],
    )
    return rows[0]?.id ?? null
  } catch (err) {
    logger.warn({ err }, 'Could not record an unanswered question')
    return null
  }
}

export async function listGaps(statuses: AskGapStatus[] = ['open', 'maybe_answered']): Promise<AskGap[]> {
  const { rows } = await pool.query<GapRow>(
    `SELECT id, question, reason, status, times_asked, first_asked_at, last_asked_at, answered_by_item_id
     FROM ask_gaps WHERE status = ANY($1::text[])
     ORDER BY (status = 'maybe_answered') DESC, last_asked_at DESC
     LIMIT 200`,
    [statuses],
  )
  return rows.map(rowToGap)
}

/** Changes a gap's status by the user's decision; `answeredByItemId` only matters for `answered`. */
export async function updateGap(
  id: string,
  status: AskGapStatus,
  answeredByItemId?: string | null,
): Promise<AskGap | null> {
  const { rows } = await pool.query<GapRow>(
    `UPDATE ask_gaps SET status = $2,
       answered_by_item_id = CASE WHEN $2 = 'answered' THEN COALESCE($3::uuid, answered_by_item_id) ELSE answered_by_item_id END
     WHERE id = $1
     RETURNING id, question, reason, status, times_asked, first_asked_at, last_asked_at, answered_by_item_id`,
    [id, status, answeredByItemId ?? null],
  )
  return rows[0] ? rowToGap(rows[0]) : null
}

export async function deleteGap(id: string): Promise<boolean> {
  const { rowCount } = await pool.query('DELETE FROM ask_gaps WHERE id = $1', [id])
  return (rowCount ?? 0) > 0
}

// ── Closing the loop (S2.5) ───────────────────────────────────────────────────

const CHECK_LIMIT = 20
/** A note "likely answers" a question when it holds at least this share of the question's content words (and two words). */
const ANSWER_SHARE = 0.6
const ANSWER_MIN_WORDS = 2

/** Pure: does this note look like it answers the question? Word overlap only, so nothing is sent anywhere. */
export function likelyAnswers(question: string, note: { title: string; content: string }): boolean {
  const q = contentWords(question)
  if (q.size < ANSWER_MIN_WORDS) return false
  const words = contentWords(`${note.title} ${note.content}`)
  let hit = 0
  for (const w of q) if (words.has(w)) hit += 1
  return hit >= ANSWER_MIN_WORDS && hit / q.size >= ANSWER_SHARE
}

/**
 * A note was just embedded: look at up to 20 open gaps and mark the ones this note probably answers as `maybe_answered`
 * (with the note as the candidate) for the user to confirm. Local only (word overlap, no embedding of the question text,
 * no AI), failure-soft, and it never dismisses anything. Returns how many gaps changed.
 */
export async function checkGapsForItem(item: { id: string; title: string; content: string }): Promise<number> {
  try {
    const { rows } = await pool.query<{ id: string; question: string }>(
      `SELECT id, question FROM ask_gaps WHERE status = 'open' ORDER BY last_asked_at DESC LIMIT $1`,
      [CHECK_LIMIT],
    )
    const ids = rows.filter((g) => likelyAnswers(g.question, item)).map((g) => g.id)
    if (ids.length === 0) return 0
    await pool.query(
      `UPDATE ask_gaps SET status = 'maybe_answered', answered_by_item_id = $2 WHERE id = ANY($1::uuid[]) AND status = 'open'`,
      [ids, item.id],
    )
    return ids.length
  } catch (err) {
    logger.warn({ err }, 'Could not check the unanswered questions against a new note')
    return 0
  }
}
