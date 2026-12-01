// Ask evaluation runner (Phase 11, S1).
//
//   npm run eval:ask                              stub model, in-memory retrieval, prints the scores (no database, no AI)
//   npm run eval:ask -- --sql                     same, but the real retrieval SQL in a rolled-back transaction (needs Postgres)
//   npm run eval:ask -- --write                   also appends rows to docs/eval/ask-scores.md
//   npm run eval:ask -- --live gemini --sql       a real model on the SYNTHETIC notes; prints a size estimate and asks first
//   npm run eval:ask -- --personal                your own questions (server/eval/personal/questions.json, git-ignored) against
//                                                 your real library: stub model + keyword search, so nothing leaves this machine
//   ... --personal --semantic                     also embed the questions with the active embedding model (asks first if cloud)
//   ... --personal --live <provider>              a real model reads library text (always asks, you must type SEND)
//
// Options: --modes alone,search,ask   --yes (skips the question for synthetic live runs only)
// It never starts Ollama. A personal run prints scores and question ids, never titles, questions or answers.
import { createInterface } from 'readline/promises'
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'fs'
import { dirname, resolve } from 'path'
import { fileURLToPath } from 'url'
import type pg from 'pg'
import { pool } from '../db/client.js'
import logger from '../lib/logger.js'
import { aiChat, type ProviderId } from '../services/ai.js'
import { PROVIDER_IDS } from '../services/settings.js'
import { RAG_SYSTEM_PROMPT } from '../services/ragService.js'
import { retrieveItems } from '../services/retrievalService.js'
import { activeEmbedding, loadEmbeddingConfig } from '../services/embeddingConfig.js'
import { NOTES } from '../services/retrievalFixture.js'
import { hashedEmbedding } from '../services/retrievalMetrics.js'
import { stubChat } from '../services/askEvalStub.js'
import { loadFixture } from '../services/askEvalDb.js'
import { runPages } from '../services/askEvalPages.js'
import { withBackoff } from '../services/askEvalRetry.js'
import {
  PERSONAL_PATH,
  QUESTIONS_PATH,
  SCORES_HEADER,
  describeRun,
  describeSearch,
  estimateLiveRun,
  fixtureIdOf,
  loadQuestions,
  memoryRetriever,
  runAlone,
  runAsk,
  runSearch,
  scoreRows,
  type Chat,
  type EvalContext,
  type EvalMode,
  type ModeRun,
  type Retrieve,
  type SearchRun,
} from '../services/askEval.js'
import type { Item } from '../../../shared/types.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const SCORES_PATH = resolve(HERE, '../../../docs/eval/ask-scores.md')

const args = process.argv.slice(2)
const flag = (name: string) => args.includes(`--${name}`)
const value = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : undefined
}

async function ask(prompt: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    return (await rl.question(prompt)).trim()
  } finally {
    rl.close()
  }
}

async function main(): Promise<void> {
  logger.level = 'silent' // keyword-only retrieval logs a warning per question; this script prints its own results
  const personal = flag('personal')
  const live = value('live')
  const sql = flag('sql')
  const write = flag('write')
  const modes = (value('modes') ?? (personal ? 'search,ask' : 'alone,search,ask,pages')).split(',') as EvalMode[]
  for (const m of modes) if (!['alone', 'search', 'ask', 'pages'].includes(m)) throw new Error(`Unknown mode "${m}" (alone, search, ask, pages)`)
  if (modes.includes('pages') && (personal || sql)) {
    if (flag('modes') || value('modes')) throw new Error('The "pages" mode builds pages in memory from the sample notes: it cannot run with --personal or --sql')
    modes.splice(modes.indexOf('pages'), 1)
  }
  if (personal && modes.includes('alone')) throw new Error('--personal has no "alone" mode: it would send your questions to a model with no notes')
  if (personal && write) throw new Error('--write is for the synthetic set only: a personal run is never written to the repo')
  if (personal && sql) throw new Error('--sql is for the synthetic set (it loads the sample notes); --personal reads your real library')
  if (live && !(PROVIDER_IDS as readonly string[]).includes(live)) throw new Error(`Unknown provider "${live}" (${PROVIDER_IDS.join(', ')})`)

  const questions = loadQuestions(personal ? PERSONAL_PATH : QUESTIONS_PATH)
  const chatLabel = live ?? 'stub'
  let retrieval = personal ? 'keyword' : sql ? 'sql' : 'memory'

  // ── what will leave this machine, and the consent for it ────────────────────
  let embed: (q: string) => Promise<number[]> = async (q) => hashedEmbedding(q)
  if (personal) {
    await loadEmbeddingConfig()
    const emb = activeEmbedding()
    if (flag('semantic')) {
      const cloud = emb.provider !== 'ollama'
      console.log(`Questions will be embedded with ${emb.id}${cloud ? ' (a cloud service)' : ' (local Ollama: it must already be running; this script never starts it)'}.`)
      if (cloud && (await ask('Your question texts would be sent to that service. Type SEND to allow: ')) !== 'SEND') return abort()
      embed = async (q) => (await import('../services/embedder.js')).embedQuery(q)
      retrieval = emb.id
    } else {
      embed = async () => { throw new Error('keyword only') } // forces the keyword fallback: nothing is embedded anywhere
    }
  }

  let chat: Chat = async (prompt) => stubChat(prompt)
  if (live) {
    // A busy provider (503/429) is waited for, up to about four minutes per call, so one spike does not end a 50-call run.
    chat = (prompt, system, opts) =>
      withBackoff(
        () => aiChat(prompt, system, undefined, undefined, undefined, { ...opts, provider: live as ProviderId, userInitiated: true }),
        { onRetry: ({ attempt, waitMs }) => console.log(`  ${live} is busy; waiting ${waitMs / 1000}s (retry ${attempt})`) },
      )
  }

  // ── retrieval ───────────────────────────────────────────────────────────────
  let tx: pg.PoolClient | null = null
  let probe: pg.PoolClient | null = null
  let liveBefore = 0
  let retrieve: Retrieve
  let idOf: (item: Item) => string | undefined = fixtureIdOf
  const realQuery = pool.query.bind(pool)

  if (personal) {
    retrieve = (opts) => retrieveItems(opts, embed)
    idOf = (item) => item.id
  } else if (sql) {
    probe = await pool.connect()
    tx = await pool.connect()
    liveBefore = Number((await probe.query('SELECT count(*) FROM items WHERE deleted_at IS NULL')).rows[0].count)
    await tx.query('BEGIN')
    // Inside this one transaction only: hide the real library so only the sample notes can be found, then add them.
    // Everything is rolled back at the end; the check below proves it.
    const { noteOf } = await loadFixture(tx, NOTES)
    ;(pool as unknown as { query: unknown }).query = tx.query.bind(tx)
    retrieve = (opts) => retrieveItems(opts, embed)
    idOf = (item) => noteOf.get(item.id)
  } else {
    retrieve = memoryRetriever()
  }

  const ctx: EvalContext = { questions, retrieve, idOf, chat }

  try {
    // ── consent for a live run ────────────────────────────────────────────────
    if (live) {
      const est = await estimateLiveRun(ctx, modes, RAG_SYSTEM_PROMPT.length)
      console.log(`Live run: about ${est.calls} calls to ${live}, roughly ${est.inputTokens} input tokens (+ the answers).`)
      if (personal) {
        console.log('This sends text from YOUR LIBRARY to that model. (Items that must stay local are still kept local by the privacy guard.)')
        if (live !== 'ollama' && (await ask('Type SEND to allow: ')) !== 'SEND') return abort()
      } else if (live !== 'ollama' && !flag('yes')) {
        console.log('Only the invented sample notes and questions are sent.')
        if ((await ask('Continue? (y/N): ')).toLowerCase() !== 'y') return abort()
      }
    }

    // ── run ───────────────────────────────────────────────────────────────────
    const runs: ModeRun[] = []
    let search: SearchRun | undefined
    if (modes.includes('search')) search = await runSearch(ctx)
    if (modes.includes('alone')) runs.push(await runAlone(ctx))
    if (modes.includes('ask')) runs.push(await runAsk(ctx))
    let pagesInfo = ''
    if (modes.includes('pages')) {
      const p = await runPages(ctx, NOTES)
      runs.push(p.run)
      pagesInfo = `pages: ${p.pages.length} built from the sample notes, ${p.dropped} bad lines dropped by the verifier, ${p.problems.length} citation problems, summaries reached the model in ${p.usedSummary}/${p.run.results.length} answers`
    }

    console.log(`\nAsk evaluation: ${questions.length} questions, chat=${chatLabel}, retrieval=${retrieval}${personal ? ' (your library; numbers only)' : ''}`)
    if (search) console.log(describeSearch(search))
    for (const r of runs) console.log(describeRun(r))
    if (pagesInfo) console.log(pagesInfo)
    for (const r of runs) {
      const failed = r.results.filter((x) => !x.marks.pass)
      if (failed.length === 0) continue
      console.log(`\nFailed in ${r.mode} mode:`)
      for (const f of failed) {
        const q = questions.find((x) => x.id === f.id)!
        // a personal run prints ids only; the sample set may show the question and the reason
        console.log(personal ? `  ${f.id} (${f.kind})` : `  ${f.id} (${f.kind}${q.decoy ? ', decoy' : ''}): ${q.question}  ->  ${f.marks.reasons.join('; ')}`)
      }
    }

    if (write) {
      const rows = scoreRows({ date: new Date().toISOString().slice(0, 10), chat: chatLabel, retrieval, runs, search })
      mkdirSync(dirname(SCORES_PATH), { recursive: true })
      if (!existsSync(SCORES_PATH)) writeFileSync(SCORES_PATH, `${SCORES_HEADER}\n`)
      appendFileSync(SCORES_PATH, `${rows.join('\n')}\n`)
      console.log(`\nAppended ${rows.length} rows to ${SCORES_PATH}`)
    }
  } finally {
    if (tx) {
      await tx.query('ROLLBACK').catch(() => undefined)
      ;(pool as unknown as { query: unknown }).query = realQuery
      const after = Number((await probe!.query('SELECT count(*) FROM items WHERE deleted_at IS NULL')).rows[0].count)
      tx.release()
      probe!.release()
      console.log(`\nDatabase check: live items before ${liveBefore}, after ${after} (${after === liveBefore ? 'unchanged' : 'CHANGED - investigate'})`)
      if (after !== liveBefore) process.exitCode = 1
    }
  }
}

function abort(): void {
  console.log('Not confirmed: nothing was sent.')
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err)
    process.exitCode = 1
  })
  .finally(() => pool.end())
