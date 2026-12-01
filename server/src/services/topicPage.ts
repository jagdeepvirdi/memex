// Topic pages (Phase 11, S5.2): a short, cited summary of what the library says about one category, tag or entity.
// This file selects the sources and asks the model; `topicPageVerify.ts` decides which lines survive; saving the page
// as an item and the job around it come later (S5.4). Built from ORIGINAL notes only. Design: CLAUDE.md "Topic pages".
import { pool } from '../db/client.js'
import { rowToItem } from '../db/helpers.js'
import { COLUMNS } from './retrievalService.js'
import { aiChat, activeProvider } from './ai.js'
import { cloudSafe } from './cloudSafe.js'
import { parseTopicPageJson, verifyTopicPage, renderTopicPage, type TopicPage } from './topicPageVerify.js'
import type { Item } from '../../../shared/types.js'

export type TopicScope =
  | { kind: 'category'; name: string }
  | { kind: 'tag'; name: string }
  | { kind: 'entity'; id: string; name?: string }

/** Local models get fewer, shorter sources; a cloud model can read more. */
export const LOCAL_LIMITS = { sources: 12, chars: 800 } as const
export const CLOUD_LIMITS = { sources: 25, chars: 1500 } as const
/** Candidates read from the database before the privacy filter and the cap (newest first). */
const CANDIDATES = 60
const REPLY_TOKENS = 2500

export const TOPIC_SYSTEM_PROMPT = `You write a short summary page about one topic, using ONLY the numbered notes you are given.

Rules:
1. Every line must be a fact stated in at least one numbered note, and must list the numbers of the notes it comes from.
2. Add nothing from outside the notes: no background knowledge, no guesses, no advice of your own.
3. If the notes do not cover something, leave it out. Do not fill gaps.
4. Group the lines into 2-6 short sections with plain headings. Keep each line to one or two sentences.
5. Answer with JSON only, in exactly this shape:
{"sections":[{"heading":"...","lines":[{"text":"...","cites":[1,3]}]}]}`

export const scopeKey = (s: TopicScope): string =>
  s.kind === 'entity' ? `entity:${s.id}` : `${s.kind}:${s.name.trim().toLowerCase()}`

export const scopeLabel = (s: TopicScope): string => (s.kind === 'entity' ? s.name ?? s.id : s.name.trim())

/** Original, readable, live notes in the scope, newest first. Pages, trashed, encrypted and password items never qualify. */
export async function selectCandidates(scope: TopicScope, limit = CANDIDATES): Promise<Item[]> {
  const params: unknown[] = []
  const add = (v: unknown) => { params.push(v); return `$${params.length}` }
  const conditions = [
    'i.deleted_at IS NULL',
    'i.encrypted = FALSE',
    `i.type <> 'password'`,
    `NOT (i.structured ? 'topicPage')`,
  ]
  if (scope.kind === 'category') {
    conditions.push(`EXISTS (SELECT 1 FROM item_categories ic JOIN categories c ON c.id = ic.category_id WHERE ic.item_id = i.id AND c.name = ${add(scope.name.trim())})`)
  } else if (scope.kind === 'tag') {
    conditions.push(`EXISTS (SELECT 1 FROM item_tags it JOIN tags t ON t.id = it.tag_id WHERE it.item_id = i.id AND t.name = ${add(scope.name.trim().toLowerCase())})`)
  } else {
    conditions.push(`EXISTS (SELECT 1 FROM item_entities ie WHERE ie.item_id = i.id AND ie.entity_id = ${add(scope.id)})`)
  }
  const { rows } = await pool.query(
    `SELECT ${COLUMNS} FROM items i WHERE ${conditions.join(' AND ')} ORDER BY i.updated_at DESC, i.id LIMIT ${add(limit)}`,
    params,
  )
  return rows.map(rowToItem)
}

export interface TopicPlan {
  cloud: boolean
  /** The notes the page will be built from, in citation order ([1] is the first). */
  sources: Item[]
  /** Notes in the scope that were left out because a cloud run may not see them. */
  leftOut: number
  /** True when a source is not safe for a cloud model: the run is local and the page must be tagged `local-only`. */
  localOnly: boolean
  limits: { sources: number; chars: number }
}

/** What a run would read, without calling any model. `provider` is an explicit choice (it may be refused: that error is the caller's). */
export async function planTopicPage(scope: TopicScope, provider?: string): Promise<TopicPlan> {
  const resolved = await activeProvider({ task: 'topic_page', ...(provider ? { provider: provider as never } : {}), cloudSafe: true })
  const cloud = resolved !== 'ollama'
  const limits = cloud ? CLOUD_LIMITS : LOCAL_LIMITS
  const candidates = await selectCandidates(scope)
  const allowed = cloud ? candidates.filter((c) => cloudSafe(c)) : candidates
  const sources = allowed.slice(0, limits.sources)
  return {
    cloud,
    sources,
    leftOut: candidates.length - allowed.length,
    localOnly: sources.some((s) => !cloudSafe(s)),
    limits,
  }
}

export function sourceText(item: Item, chars: number): string {
  return `${item.title}\n${item.content}`.slice(0, chars)
}

export interface TopicEstimate {
  sources: number
  leftOut: number
  characters: number
  approxTokens: number
  cloud: boolean
}

export async function estimateTopicPage(scope: TopicScope, provider?: string): Promise<TopicEstimate> {
  const plan = await planTopicPage(scope, provider)
  const characters = plan.sources.reduce((n, s) => n + sourceText(s, plan.limits.chars).length, 0) + TOPIC_SYSTEM_PROMPT.length
  return { sources: plan.sources.length, leftOut: plan.leftOut, characters, approxTokens: Math.ceil(characters / 4), cloud: plan.cloud }
}

export function buildTopicPrompt(scope: TopicScope, sources: Item[], chars: number): string {
  const blocks = sources.map((s, i) => `[${i + 1}] ${sourceText(s, chars).replace(/\n/g, ' ')}`).join('\n\n')
  return `Topic: ${scopeLabel(scope)}\n\nNotes:\n${blocks}\n\nWrite the summary page as JSON.`
}

export type TopicResult =
  | { ok: false; reason: 'no_sources' | 'not_enough'; leftOut: number; dropped: number }
  | {
      ok: true
      page: TopicPage
      content: string
      sources: Item[]
      kept: number
      dropped: number
      leftOut: number
      localOnly: boolean
      model: string
    }

export interface GenerateOptions {
  provider?: string
  signal?: AbortSignal
  onStage?: (stage: 'reading' | 'writing' | 'checking') => void
}

/** Builds and verifies a page. Does not save anything. Provider problems (refused, rate limit, timeout) are thrown as AiProviderError. */
export async function generateTopicPage(scope: TopicScope, opts: GenerateOptions = {}): Promise<TopicResult> {
  opts.onStage?.('reading')
  const plan = await planTopicPage(scope, opts.provider)
  if (plan.sources.length === 0) return { ok: false, reason: 'no_sources', leftOut: plan.leftOut, dropped: 0 }

  opts.onStage?.('writing')
  let model = 'unknown'
  const reply = await aiChat(
    buildTopicPrompt(scope, plan.sources, plan.limits.chars),
    TOPIC_SYSTEM_PROMPT,
    'json',
    { temperature: 0, num_predict: REPLY_TOKENS },
    opts.signal,
    {
      task: 'topic_page',
      ...(opts.provider ? { provider: opts.provider as never } : {}),
      // A source that may not go to a cloud model pins the call to the local one.
      cloudSafe: !plan.localOnly,
      userInitiated: true,
      onProvider: (p) => { model = `${p.provider}:${p.model}` },
    },
  )

  opts.onStage?.('checking')
  const verified = verifyTopicPage(
    plan.sources.map((s) => ({ title: s.title, content: s.content.slice(0, plan.limits.chars) })),
    parseTopicPageJson(reply),
  )
  if (!verified.enough) return { ok: false, reason: 'not_enough', leftOut: plan.leftOut, dropped: verified.dropped }
  return {
    ok: true,
    page: verified.page,
    content: renderTopicPage(verified.page, plan.sources.map((s) => s.title)),
    sources: plan.sources,
    kept: verified.kept,
    dropped: verified.dropped,
    leftOut: plan.leftOut,
    localOnly: plan.localOnly,
    model,
  }
}
