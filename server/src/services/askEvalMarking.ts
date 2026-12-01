// Marking rules for the Ask evaluation (Phase 11, S1). Pure functions, no database and no AI, so they run in every test run.
// A question is marked 0 or 1 by plain rules (decision D1: no AI judge), and the reason it failed is kept.

export type QuestionKind = 'fact' | 'multi-source' | 'unknown'

export interface EvalQuestion {
  id: string
  kind: QuestionKind
  question: string
  /** Every entry must appear in the answer; `a|b` inside an entry means either. Empty for unknown questions. */
  mustContain: string[]
  /** Fixture note ids (or, for a personal set, real item ids) that hold the answer. Empty for unknown questions. */
  expectedSourceIds: string[]
  /** An unknown question that shares words with a real note, to catch an answer invented from a nearby note. */
  decoy?: boolean
}

export interface Marks {
  pass: boolean
  /** Every `mustContain` entry was found (always true for unknown questions). */
  fact: boolean
  /** Cited the right source(s); null when not applicable (no sources shown, or an unknown question). */
  citation: boolean | null
  /** Said "not known" and cited nothing; null for questions that have an answer. */
  abstain: boolean | null
  reasons: string[]
}

/** Lower case, accents kept, punctuation and repeated spaces collapsed, so "Forty-minutes." matches "forty minutes". */
export function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[^\p{L}\p{N}'.]+/gu, ' ')
    .replace(/(?<![\p{N}])\.|\.(?![\p{N}])/gu, ' ') // keep the dot only inside numbers such as 1.3
    .replace(/\s+/g, ' ')
    .trim()
}

/** Which listed facts are missing from the answer. */
export function missingFacts(answer: string, mustContain: string[]): string[] {
  const text = ` ${normalise(answer)} `
  return mustContain.filter((entry) => {
    const options = entry.split('|').map((o) => normalise(o)).filter(Boolean)
    return !options.some((o) => text.includes(` ${o} `))
  })
}

const ABSTAIN = new RegExp(
  [
    "don't know",
    'do not know',
    'not known',
    "doesn't say",
    'does not say',
    "isn't (?:in|mentioned|covered|stated|recorded)",
    'is not (?:in|mentioned|covered|stated|recorded)',
    "(?:couldn't|could not|can't|cannot|unable to) find",
    'no (?:relevant )?(?:information|notes?|mention|record)',
    'not (?:in|found in) (?:your|the) (?:notes|library|context)',
    'nothing (?:in|about)',
  ].join('|'),
  'i',
)

/** True when the answer says the notes do not hold the answer. */
export function saysNotKnown(answer: string): boolean {
  return ABSTAIN.test(answer.replace(/[‘’]/g, "'"))
}

/** The 1-based numbers cited as `[1]`, `[2]` or `[1, 3]`, in order, without repeats. */
export function citedNumbers(answer: string): number[] {
  const out: number[] = []
  for (const m of answer.matchAll(/\[(\d+(?:\s*,\s*\d+)*)\]/g)) {
    for (const part of m[1].split(',')) {
      const n = Number(part.trim())
      if (Number.isInteger(n) && n > 0 && !out.includes(n)) out.push(n)
    }
  }
  return out
}

export interface MarkOptions {
  /** Ids of the sources shown to the model, in the order of the `[n]` numbers. Omit for the no-notes mode. */
  sourceIds?: string[]
}

export function markAnswer(q: EvalQuestion, answer: string, opts: MarkOptions = {}): Marks {
  const reasons: string[] = []
  const cited = citedNumbers(answer)
  const hasSources = opts.sourceIds !== undefined

  if (q.kind === 'unknown') {
    const abstained = saysNotKnown(answer)
    if (!abstained) reasons.push('answered instead of saying it is not known')
    if (cited.length > 0) reasons.push('cited a source for something that is not in the notes')
    const abstain = abstained && cited.length === 0
    return { pass: abstain, fact: true, citation: null, abstain, reasons }
  }

  const missing = missingFacts(answer, q.mustContain)
  const fact = missing.length === 0
  if (!fact) reasons.push(`missing: ${missing.join('; ')}`)

  let citation: boolean | null = null
  if (hasSources) {
    const citedIds = cited.map((n) => opts.sourceIds![n - 1]).filter((id): id is string => !!id)
    const wanted = q.expectedSourceIds
    // One note answers a fact question; a multi-source question must cite every note it needs.
    citation = q.kind === 'multi-source' ? wanted.every((id) => citedIds.includes(id)) : wanted.some((id) => citedIds.includes(id))
    if (!citation) reasons.push(cited.length === 0 ? 'no citation' : 'cited the wrong source')
  }

  return { pass: fact && citation !== false, fact, citation, abstain: null, reasons }
}

export interface QuestionResult {
  id: string
  kind: QuestionKind
  marks: Marks
}

export interface KindScore {
  total: number
  passed: number
}

export interface Summary {
  total: number
  passed: number
  /** passed / total, 0 when there are no questions. */
  score: number
  byKind: Record<QuestionKind, KindScore>
  /** Answerable questions whose facts were all present / whose citations were right (citation counts only where applicable). */
  factOk: KindScore
  citationOk: KindScore
}

const share = (n: number, d: number) => (d === 0 ? 0 : n / d)

export function summarise(results: QuestionResult[]): Summary {
  const empty = (): KindScore => ({ total: 0, passed: 0 })
  const byKind: Record<QuestionKind, KindScore> = { fact: empty(), 'multi-source': empty(), unknown: empty() }
  const factOk = empty()
  const citationOk = empty()
  for (const r of results) {
    byKind[r.kind].total += 1
    if (r.marks.pass) byKind[r.kind].passed += 1
    if (r.kind !== 'unknown') {
      factOk.total += 1
      if (r.marks.fact) factOk.passed += 1
      if (r.marks.citation !== null) {
        citationOk.total += 1
        if (r.marks.citation) citationOk.passed += 1
      }
    }
  }
  const passed = results.filter((r) => r.marks.pass).length
  return { total: results.length, passed, score: share(passed, results.length), byKind, factOk, citationOk }
}

export const pct = (k: KindScore): string => (k.total === 0 ? '-' : `${k.passed}/${k.total}`)
