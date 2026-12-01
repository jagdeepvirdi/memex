import { pool } from '../db/client.js'
import { rowToItem } from '../db/helpers.js'
import { aiChat } from './ai.js'
import { allCloudSafe } from './cloudSafe.js'
import type { Item, DigestResponse, DigestConnection, DigestPriority } from '../../../shared/types.js'

const CONNECTION_PROMPT = `You are a personal knowledge assistant.
Given two notes from someone's knowledge base, reveal ONE surprising or non-obvious connection between them.
Write a single sentence (max 40 words). Be specific — name the actual theme, pattern, or tension.
Do not say "both notes discuss" — show the insight. Return ONLY the sentence.`

/** Most items shown per priority group. */
const PRIORITY_GROUP_LIMIT = 5

const ITEM_COLS = `
  i.id, i.title, i.type, i.content, i.structured,
  i.source, i.source_url, i.encrypted, i.reviewed,
  i.created_at, i.updated_at, i.confidence, i.intent, i.priority, i.derived_from, i.remind_at,
  COALESCE(
    (SELECT array_agg(c.name ORDER BY ic2.depth)
     FROM item_categories ic2
     JOIN categories c ON c.id = ic2.category_id
     WHERE ic2.item_id = i.id),
    '{}'::text[]
  ) AS categories,
  COALESCE(
    (SELECT array_agg(t.name ORDER BY t.name)
     FROM item_tags it2
     JOIN tags t ON t.id = it2.tag_id
     WHERE it2.item_id = i.id),
    '{}'::text[]
  ) AS tags
`

async function generateConnection(candidates: Item[]): Promise<DigestConnection | null> {
  if (candidates.length < 2) return null

  // Prefer pairing items of different types for cross-domain insight
  const shuffled = [...candidates].sort(() => Math.random() - 0.5)
  const item1 = shuffled[0]
  const item2 = shuffled.find(i => i.type !== item1.type && i.id !== item1.id)
    ?? shuffled.find(i => i.id !== item1.id)
  if (!item2) return null

  const s1 = (item1.structured as Record<string, unknown>)?.summary as string ?? item1.content.slice(0, 300)
  const s2 = (item2.structured as Record<string, unknown>)?.summary as string ?? item2.content.slice(0, 300)

  const prompt =
    `Note 1 — "${item1.title}" (${item1.type}):\n${s1}\n\n` +
    `Note 2 — "${item2.title}" (${item2.type}):\n${s2}\n\n` +
    `What is the unexpected connection?`

  try {
    const insight = await Promise.race([
      aiChat(prompt, CONNECTION_PROMPT, undefined, { temperature: 0.4 }, undefined, {
        task: 'digest',
        profile: true,
        cloudSafe: allCloudSafe([item1, item2]),
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('AI timeout')), 15_000)
      ),
    ])
    return {
      item1: { id: item1.id, title: item1.title, type: item1.type, summary: s1 },
      item2: { id: item2.id, title: item2.title, type: item2.type, summary: s2 },
      insight: insight.trim(),
    }
  } catch {
    return null
  }
}

export async function generateDigest(): Promise<DigestResponse> {
  const client = await pool.connect()
  try {
    // ── This week's items ────────────────────────────────────────────────────
    const { rows: recentRows } = await client.query(
      `SELECT ${ITEM_COLS} FROM items i
       WHERE i.deleted_at IS NULL AND NOT (i.structured ? 'topicPage') AND i.created_at >= NOW() - INTERVAL '7 days'
       ORDER BY i.created_at DESC LIMIT 12`,
    )
    const recentItems = recentRows.map(rowToItem)

    // ── Week-over-week counts ────────────────────────────────────────────────
    const { rows: countRows } = await client.query<{
      this_week: string; prev_week: string
      essential?: string; useful?: string; skip?: string; untriaged?: string
    }>(`
      SELECT
        COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days')              AS this_week,
        COUNT(*) FILTER (WHERE created_at BETWEEN NOW() - INTERVAL '14 days'
                                               AND NOW() - INTERVAL '7 days')        AS prev_week,
        COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days' AND priority = 'essential') AS essential,
        COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days' AND priority = 'useful')    AS useful,
        COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days' AND priority = 'skip')      AS skip,
        COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days' AND priority IS NULL)       AS untriaged
      FROM items WHERE deleted_at IS NULL
    `)
    const weekCount = parseInt(countRows[0].this_week, 10)
    const prevWeekCount = parseInt(countRows[0].prev_week, 10)
    const n = (v?: string) => parseInt(v ?? '0', 10) || 0
    const counts = {
      essential: n(countRows[0].essential),
      useful: n(countRows[0].useful),
      skip: n(countRows[0].skip),
      untriaged: n(countRows[0].untriaged),
    }

    // ── On this day ──────────────────────────────────────────────────────────
    const { rows: onThisDayRows } = await client.query(
      `SELECT ${ITEM_COLS} FROM items i
       WHERE i.deleted_at IS NULL AND NOT (i.structured ? 'topicPage')
         AND EXTRACT(MONTH FROM i.created_at) = EXTRACT(MONTH FROM CURRENT_DATE)
         AND EXTRACT(DAY   FROM i.created_at) = EXTRACT(DAY   FROM CURRENT_DATE)
         AND EXTRACT(YEAR  FROM i.created_at) < EXTRACT(YEAR  FROM CURRENT_DATE)
       ORDER BY RANDOM() LIMIT 1`,
    )
    const onThisDayItem = onThisDayRows.length > 0 ? rowToItem(onThisDayRows[0]) : null
    const onThisDay = onThisDayItem
      ? {
          type: 'on-this-day' as const,
          reason: `Saved ${new Date().getFullYear() - new Date(onThisDayItem.createdAt).getFullYear()} year${new Date().getFullYear() - new Date(onThisDayItem.createdAt).getFullYear() > 1 ? 's' : ''} ago today`,
          item: onThisDayItem,
        }
      : null

    // ── Random reviewed items for connection ─────────────────────────────────
    const { rows: randomRows } = await client.query(
      `SELECT ${ITEM_COLS} FROM items i
       WHERE i.deleted_at IS NULL AND NOT (i.structured ? 'topicPage') AND i.reviewed = true
         AND i.structured != '{}'::jsonb
       ORDER BY RANDOM() LIMIT 10`,
    )

    // ── This week's essential / useful items (top few of each) ───────────────
    const { rows: priorityRows } = await client.query(
      `SELECT * FROM (
         SELECT ${ITEM_COLS},
                ROW_NUMBER() OVER (PARTITION BY i.priority ORDER BY i.created_at DESC) AS rn
         FROM items i
         WHERE i.deleted_at IS NULL AND NOT (i.structured ? 'topicPage') AND i.created_at >= NOW() - INTERVAL '7 days'
           AND i.priority IN ('essential', 'useful')
       ) ranked
       WHERE rn <= $1
       ORDER BY created_at DESC`,
      [PRIORITY_GROUP_LIMIT],
    )
    const prioritized = priorityRows.map(rowToItem)
    const byPriority: DigestPriority = {
      counts,
      essential: prioritized.filter(i => i.priority === 'essential'),
      useful: prioritized.filter(i => i.priority === 'useful'),
    }

    const connection = await generateConnection(randomRows.map(rowToItem))

    // ── Period label ─────────────────────────────────────────────────────────
    const now = new Date()
    const weekStart = new Date(now)
    weekStart.setDate(now.getDate() - 6)
    const fmt = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    const period = `${fmt(weekStart)} – ${fmt(now)}, ${now.getFullYear()}`

    return { period, recentItems, byPriority, weekCount, prevWeekCount, onThisDay, connection }
  } finally {
    client.release()
  }
}
