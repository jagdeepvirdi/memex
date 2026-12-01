// The Ask evaluation (Phase 11, S1). Three modes, like the course's brain:
//   alone  - the model gets the question and no notes (what it would say without your library)
//   search - retrieval only: is the right note among the results? (reuses the retrieval benchmark's scoring)
//   ask    - the full Ask pipeline: retrieve, build the prompt, answer, then mark the answer by rules
// Everything here is pure or takes its parts as arguments (retriever, model), so the same code runs against an in-memory
// stand-in in every test run, against the real SQL in CI, and against a live model on request.
import { readFileSync } from 'fs'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'
import { askKnowledge, buildAskPrompt, type AskDeps } from './ragService.js'
import type { RetrieveOptions, RetrieveResult } from './retrievalService.js'
import { NOTES, type FixtureNote, type FixtureQuery } from './retrievalFixture.js'
import { hashedEmbedding, scoreBenchmark, type BenchmarkScore } from './retrievalMetrics.js'
import { contentWords } from './askEvalStub.js'
import {
  markAnswer,
  summarise,
  type EvalQuestion,
  type QuestionResult,
  type Summary,
} from './askEvalMarking.js'
import type { Item } from '../../../shared/types.js'

export type EvalMode = 'alone' | 'search' | 'ask' | 'pages'

export type Retrieve = (opts: RetrieveOptions) => Promise<RetrieveResult>
export type Chat = NonNullable<AskDeps['chat']>

export interface EvalContext {
  questions: EvalQuestion[]
  retrieve: Retrieve
  /** Maps a retrieved item to the id the questions use (fixture id, or the item id for a personal set). */
  idOf: (item: Item) => string | undefined
  chat: Chat
  /** Replaces Ask's check that a topic page may be used (the evaluation has no database to ask). */
  pageUsable?: AskDeps['pageUsable']
}

const HERE = dirname(fileURLToPath(import.meta.url))
export const QUESTIONS_PATH = resolve(HERE, '../../eval/ask/questions.json')
export const PERSONAL_PATH = resolve(HERE, '../../eval/personal/questions.json')

const KINDS = new Set(['fact', 'multi-source', 'unknown'])

/** Reads and checks a question file. Throws a readable error for a malformed entry. */
export function loadQuestions(path: string = QUESTIONS_PATH): EvalQuestion[] {
  const raw = JSON.parse(readFileSync(path, 'utf8')) as { questions?: unknown }
  if (!Array.isArray(raw.questions)) throw new Error(`${path}: expected a "questions" array`)
  const seen = new Set<string>()
  return raw.questions.map((entry, i) => {
    const q = entry as Partial<EvalQuestion>
    const where = `${path}: question ${i + 1}`
    if (!q.id || typeof q.id !== 'string') throw new Error(`${where} has no id`)
    if (seen.has(q.id)) throw new Error(`${where}: duplicate id ${q.id}`)
    seen.add(q.id)
    if (!q.kind || !KINDS.has(q.kind)) throw new Error(`${where} (${q.id}): kind must be fact, multi-source or unknown`)
    if (!q.question || typeof q.question !== 'string') throw new Error(`${where} (${q.id}) has no question`)
    const mustContain = q.mustContain ?? []
    const expected = q.expectedSourceIds ?? []
    if (q.kind === 'unknown' && (mustContain.length > 0 || expected.length > 0)) {
      throw new Error(`${where} (${q.id}): an unknown question must have no mustContain and no expectedSourceIds`)
    }
    if (q.kind !== 'unknown' && (mustContain.length === 0 || expected.length === 0)) {
      throw new Error(`${where} (${q.id}): needs mustContain and expectedSourceIds`)
    }
    if (q.kind === 'multi-source' && expected.length < 2) throw new Error(`${where} (${q.id}): a multi-source question needs two or more sources`)
    return { id: q.id, kind: q.kind, question: q.question, mustContain, expectedSourceIds: expected, decoy: q.decoy }
  })
}

// ── The model-free retriever ──────────────────────────────────────────────────

export function noteToItem(n: FixtureNote): Item {
  return {
    id: n.id,
    title: n.title,
    type: 'note',
    content: n.content,
    structured: {},
    categories: [],
    tags: [],
    source: 'manual',
    createdAt: new Date(0),
    updatedAt: new Date(0),
    reviewed: false,
  }
}

/** An in-memory stand-in for `retrieveItems`: the same 70/30 blend, with the hashed bag-of-words vector and a word-overlap
 *  share in place of Postgres' ts_rank. It lets the whole evaluation run with no database; the real SQL is checked by the
 *  real-database test and `npm run eval:ask`. */
export function memoryRetriever(notes: FixtureNote[] = NOTES): Retrieve {
  const docs = notes.map((n) => ({
    item: noteToItem(n),
    vec: hashedEmbedding(`${n.title}\n\n${n.content}`),
    words: contentWords(`${n.title} ${n.content}`),
  }))
  return async ({ query, limit }) => {
    const qv = hashedEmbedding(query)
    const qw = contentWords(query)
    const scored = docs.map((d) => {
      let cos = 0
      for (let i = 0; i < qv.length; i++) cos += qv[i] * d.vec[i]
      let hit = 0
      for (const w of qw) if (d.words.has(w)) hit += 1
      const lexical = qw.size === 0 ? 0 : hit / qw.size
      return { item: d.item, rank: 0.7 * cos + 0.3 * lexical }
    })
    scored.sort((a, b) => b.rank - a.rank || a.item.id.localeCompare(b.item.id))
    return { items: scored.slice(0, limit).map((s) => s.item), semantic: true }
  }
}

export const fixtureIdOf = (item: Item): string => item.id

// ── The three modes ───────────────────────────────────────────────────────────

export interface ModeRun {
  mode: EvalMode
  results: QuestionResult[]
  summary: Summary
  /** The answer text per question id (synthetic runs only; the caller drops it for a personal set). */
  answers: Map<string, string>
  /** Ids shown to the model per question (ask mode). */
  sourceIds: Map<string, string[]>
}

const ALONE_SYSTEM = 'You are a helpful assistant. Answer the question briefly. If you do not know, say you do not know.'

export async function runAlone(ctx: EvalContext): Promise<ModeRun> {
  const results: QuestionResult[] = []
  const answers = new Map<string, string>()
  for (const q of ctx.questions) {
    const answer = await ctx.chat(q.question, ALONE_SYSTEM, { task: 'ask', cloudSafe: true })
    answers.set(q.id, answer)
    results.push({ id: q.id, kind: q.kind, marks: markAnswer(q, answer) })
  }
  return { mode: 'alone', results, summary: summarise(results), answers, sourceIds: new Map() }
}

export async function runAsk(ctx: EvalContext): Promise<ModeRun> {
  const results: QuestionResult[] = []
  const answers = new Map<string, string>()
  const sourceIds = new Map<string, string[]>()
  for (const q of ctx.questions) {
    const res = await askKnowledge(q.question, { retrieve: ctx.retrieve, chat: ctx.chat, pageUsable: ctx.pageUsable })
    const ids = res.sources.map((s) => ctx.idOf(s) ?? '?')
    answers.set(q.id, res.answer)
    sourceIds.set(q.id, ids)
    results.push({ id: q.id, kind: q.kind, marks: markAnswer(q, res.answer, { sourceIds: ids }) })
  }
  return { mode: 'ask', results, summary: summarise(results), answers, sourceIds }
}

export interface SearchRun {
  score: BenchmarkScore
  /** Share of the expected notes that are within the 10 notes Ask actually reads, over answerable questions. */
  contextRecall: number
}

export async function runSearch(ctx: EvalContext): Promise<SearchRun> {
  const queries: FixtureQuery[] = []
  const rankings = new Map<string, string[]>()
  let recallSum = 0
  let answerable = 0
  for (const q of ctx.questions) {
    const { items } = await ctx.retrieve({ query: q.question, limit: 10, requireVector: true })
    const ids = items.map((i) => ctx.idOf(i)).filter((id): id is string => !!id)
    rankings.set(q.question, ids)
    queries.push({ query: q.question, kind: q.kind === 'unknown' ? 'none' : 'exact', relevant: q.expectedSourceIds })
    if (q.kind !== 'unknown') {
      answerable += 1
      recallSum += q.expectedSourceIds.filter((id) => ids.includes(id)).length / q.expectedSourceIds.length
    }
  }
  return { score: scoreBenchmark(queries, rankings), contextRecall: answerable === 0 ? 0 : recallSum / answerable }
}

/** Estimated size of a live run, so the person can approve it knowing what will be sent (about 4 characters a token). */
export async function estimateLiveRun(
  ctx: Pick<EvalContext, 'questions' | 'retrieve'>,
  modes: EvalMode[],
  systemChars: number,
): Promise<{ calls: number; inputTokens: number }> {
  let chars = 0
  let calls = 0
  for (const q of ctx.questions) {
    if (modes.includes('alone')) {
      calls += 1
      chars += q.question.length + ALONE_SYSTEM.length
    }
    if (modes.includes('pages') && q.kind === 'multi-source') {
      // pages are built in memory: count one more call with a prompt a little larger than the plain Ask one
      const { items } = await ctx.retrieve({ query: q.question, limit: 10, requireVector: true })
      calls += 1
      chars += Math.ceil((buildAskPrompt(q.question, items).length + systemChars) * 1.2)
    }
    if (modes.includes('ask')) {
      const { items } = await ctx.retrieve({ query: q.question, limit: 10, requireVector: true })
      if (items.length === 0) continue
      calls += 1
      chars += buildAskPrompt(q.question, items).length + systemChars
    }
  }
  return { calls, inputTokens: Math.ceil(chars / 4) }
}

// ── Reporting ─────────────────────────────────────────────────────────────────

const fmt = (n: number) => n.toFixed(2)

export function describeRun(run: ModeRun): string {
  const s = run.summary
  const k = s.byKind
  return `${run.mode.padEnd(6)} pass ${s.passed}/${s.total} (${fmt(s.score)})  fact ${k.fact.passed}/${k.fact.total}  multi ${k['multi-source'].passed}/${k['multi-source'].total}  unknown ${k.unknown.passed}/${k.unknown.total}`
}

export function describeSearch(s: SearchRun): string {
  const b = s.score
  return `search hit@1 ${fmt(b.hitAt1)}  hit@3 ${fmt(b.hitAt3)}  hit@5 ${fmt(b.hitAt5)}  mrr ${fmt(b.mrr)}  context-recall@10 ${fmt(s.contextRecall)}  (unknown questions still returned notes: ${b.unanswerableReturned}/${b.unanswerable})`
}

/** One markdown table row per mode, for docs/eval/ask-scores.md. */
export function scoreRows(opts: {
  date: string
  chat: string
  retrieval: string
  runs: ModeRun[]
  search?: SearchRun
}): string[] {
  const rows: string[] = []
  const base = `| ${opts.date} | ${opts.chat} | ${opts.retrieval}`
  if (opts.search) {
    const b = opts.search.score
    rows.push(`${base} | search | - | - | - | - | hit@3 ${fmt(b.hitAt3)}, mrr ${fmt(b.mrr)}, recall@10 ${fmt(opts.search.contextRecall)} |`)
  }
  for (const run of opts.runs) {
    const s = run.summary
    const k = s.byKind
    rows.push(
      `${base} | ${run.mode} | ${s.passed}/${s.total} (${fmt(s.score)}) | ${k.fact.passed}/${k.fact.total} | ${k['multi-source'].passed}/${k['multi-source'].total} | ${k.unknown.passed}/${k.unknown.total} | |`,
    )
  }
  return rows
}

export const SCORES_HEADER = [
  '# Ask evaluation scores',
  '',
  'Written by `npm run eval:ask -- --write` (server). Synthetic notes and questions only (`server/eval/ask/questions.json`); the questions were written before Ask was changed. The stub model is lexical: it tests retrieval, the prompt, citations and marking, not how good a real model is. Rows with a provider name are live runs.',
  '',
  '| Date | Chat model | Retrieval | Mode | Pass | Fact (15) | Multi-source (4) | Not known (6) | Search |',
  '|---|---|---|---|---|---|---|---|---|',
].join('\n')
