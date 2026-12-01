// Runs the whole Ask evaluation with no database and no AI: an in-memory retriever and the lexical stub model.
// It guards the plumbing (question file, retrieval, prompt, citations, marking) and a score floor; the real SQL is checked
// by askEval.realdb.test.ts, and a real model by `npm run eval:ask -- --live <provider>`.
import { describe, it, expect, vi } from 'vitest'

vi.mock('../db/client', () => ({ pool: { query: vi.fn() } }))
vi.mock('./embedder', () => ({ embedQuery: vi.fn() }))

import { writeFileSync, mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  loadQuestions,
  memoryRetriever,
  fixtureIdOf,
  runAlone,
  runAsk,
  runSearch,
  scoreRows,
  type EvalContext,
} from './askEval'
import { stubChat, parseContext, STUB_NOT_KNOWN } from './askEvalStub'
import { buildAskPrompt, RAG_SYSTEM_PROMPT } from './ragService'
import { NOTES } from './retrievalFixture'
import { missingFacts } from './askEvalMarking'

const questions = loadQuestions()
const ctx = (): EvalContext => ({
  questions,
  retrieve: memoryRetriever(),
  idOf: fixtureIdOf,
  chat: async (prompt) => stubChat(prompt),
})

describe('the question file', () => {
  it('has 25 questions: 15 facts, 4 multi-source, 6 not-known (2 of them decoys)', () => {
    const count = (k: string) => questions.filter((q) => q.kind === k).length
    expect(questions).toHaveLength(25)
    expect([count('fact'), count('multi-source'), count('unknown')]).toEqual([15, 4, 6])
    expect(questions.filter((q) => q.decoy)).toHaveLength(2)
  })

  it('only points at notes that exist, and every required fact is really in those notes', () => {
    const byId = new Map(NOTES.map((n) => [n.id, n]))
    for (const q of questions) {
      for (const id of q.expectedSourceIds) expect(byId.has(id), `${q.id} -> ${id}`).toBe(true)
      const text = q.expectedSourceIds.map((id) => `${byId.get(id)!.title} ${byId.get(id)!.content}`).join(' ')
      // an answer made only of the expected notes must contain every required fact, or the question cannot be passed
      expect(missingFacts(text, q.mustContain), q.id).toEqual([])
    }
  })

  it('rejects a malformed file with a readable error', () => {
    const dir = mkdtempSync(join(tmpdir(), 'askeval-'))
    try {
      const bad = join(dir, 'q.json')
      writeFileSync(bad, JSON.stringify({ questions: [{ id: 'x', kind: 'unknown', question: 'q', mustContain: ['a'], expectedSourceIds: [] }] }))
      expect(() => loadQuestions(bad)).toThrow(/unknown question must have no mustContain/)
      writeFileSync(bad, JSON.stringify({ questions: [{ id: 'x', kind: 'fact', question: 'q', mustContain: ['a'], expectedSourceIds: ['n01'] }, { id: 'x', kind: 'fact', question: 'q', mustContain: ['a'], expectedSourceIds: ['n01'] }] }))
      expect(() => loadQuestions(bad)).toThrow(/duplicate id x/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('the stub model', () => {
  it('cites the notes that share the most words and says not known when none do', () => {
    const prompt = buildAskPrompt('How often should I feed my sourdough starter?', [
      { id: 'a', title: 'Sourdough starter feeding schedule', content: 'Feed the sourdough starter daily.' } as never,
      { id: 'b', title: 'Bike maintenance routine', content: 'Lubricate the chain monthly.' } as never,
    ])
    expect(parseContext(prompt)).toHaveLength(2)
    expect(stubChat(prompt)).toMatch(/daily.*\[1\]/)
    expect(stubChat(prompt)).not.toMatch(/\[2\]/)
    expect(stubChat('What is the melting temperature of tungsten?')).toBe(STUB_NOT_KNOWN)
  })
})

describe('ask evaluation with the in-memory retriever and the stub model', () => {
  it('search mode finds the right note near the top', async () => {
    const s = await runSearch(ctx())
    expect(s.score.answerable).toBe(19)
    expect(s.score.hitAt3).toBeGreaterThanOrEqual(0.85)
    expect(s.contextRecall).toBeGreaterThanOrEqual(0.9)
  })

  it('ask mode: the stub scores well, and the two decoys are what it cannot do', async () => {
    const run = await runAsk(ctx())
    // Baseline measured 2026-12-01: 23/25 (15/15 facts, 4/4 multi-source, 4/6 not-known: only the two decoys fail).
    // The floor sits one question below it, so a real regression fails and a harmless change does not.
    expect(run.summary.score).toBeGreaterThanOrEqual(0.88)
    expect(run.summary.byKind.fact.passed).toBeGreaterThanOrEqual(14)
    expect(run.summary.byKind['multi-source'].passed).toBeGreaterThanOrEqual(3)
    const failedUnknown = run.results.filter((r) => r.kind === 'unknown' && !r.marks.pass).map((r) => r.id)
    for (const id of failedUnknown) expect(questions.find((q) => q.id === id)?.decoy, `${id} should be a decoy`).toBe(true)
  })

  it('alone mode (no notes): facts cannot be known, only the not-known questions pass', async () => {
    const run = await runAlone(ctx())
    expect(run.summary.byKind.fact.passed).toBe(0)
    expect(run.summary.byKind.unknown.passed).toBe(6)
    expect(run.summary.score).toBeCloseTo(6 / 25, 5)
  })

  it('notes lift the score well above no notes', async () => {
    const [alone, ask] = [await runAlone(ctx()), await runAsk(ctx())]
    expect(ask.summary.score).toBeGreaterThan(alone.summary.score + 0.4)
  })

  it('the marking catches a broken pipeline: with retrieval returning nothing useful, ask fails', async () => {
    const broken: EvalContext = { ...ctx(), retrieve: async () => ({ items: [], semantic: true }) }
    const run = await runAsk(broken)
    expect(run.summary.byKind.fact.passed).toBe(0)
  })

  it('the marking catches a model that stops saying it does not know', async () => {
    const eager: EvalContext = { ...ctx(), chat: async (p) => (stubChat(p) === STUB_NOT_KNOWN ? 'It is 42 [1].' : stubChat(p)) }
    const run = await runAsk(eager)
    expect(run.summary.byKind.unknown.passed).toBe(0)
  })

  it('answers come from the real prompt: system prompt and numbered context', async () => {
    const seen: string[] = []
    const spy: EvalContext = { ...ctx(), chat: async (p, system) => { seen.push(p, system); return stubChat(p) } }
    await runAsk({ ...spy, questions: questions.slice(0, 1) })
    expect(seen[0]).toMatch(/^Context:\n\[1\] Title: /)
    expect(seen[1]).toBe(RAG_SYSTEM_PROMPT)
  })

  it('writes one table row per mode', async () => {
    const rows = scoreRows({ date: '2026-12-01', chat: 'stub', retrieval: 'memory', runs: [await runAsk(ctx())], search: await runSearch(ctx()) })
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatch(/\| search \|/)
    expect(rows[1]).toMatch(/\| ask \| \d+\/25 /)
  })
})
