// The "with topic pages" evaluation mode (Phase 11, S5.8). A page is written by a deterministic stand-in (the first sentence
// of each note, cited), plus deliberately bad lines, and goes through the REAL verifier; the pages that survive are added as
// approved summaries to the in-memory library, and the multi-source questions are asked again. It checks two things:
//   1. integrity: every citation on a generated page resolves to a real source, and the bad lines are dropped;
//   2. effect: does having the pages in the library help, change nothing, or hurt the multi-source answers?
// The writer is NOT a language model, so this says nothing about how good a real model's pages are (that is the live run).
import { verifyTopicPage, renderTopicPage, type RawTopicSection, type TopicPage } from './topicPageVerify.js'
import { type FixtureNote } from './retrievalFixture.js'
import { memoryRetriever, noteToItem, runAsk, type EvalContext, type ModeRun, type Retrieve } from './askEval.js'
import type { EvalQuestion } from './askEvalMarking.js'
import type { Item } from '../../../shared/types.js'

export interface PageBuild {
  item: Item
  page: TopicPage
  /** Lines the verifier threw away (the bad ones the builder slipped in on purpose, and anything else unsupported). */
  dropped: number
  kept: number
  /** The notes behind the page, in citation order. */
  sourceIds: string[]
}

const firstSentence = (text: string): string => (text.match(/^[^.!?]*[.!?]/)?.[0] ?? text).trim()

/** What a careful but unintelligent writer would produce: one cited line per note, plus two lines that must not survive. */
export function writeRawPage(notes: FixtureNote[], injectBad = true): RawTopicSection[] {
  const lines = notes.map((n, i) => ({ text: firstSentence(n.content), cites: [i + 1] }))
  const bad = injectBad
    ? [
        { text: 'The committee approved the quarterly budget after a long meeting in Geneva.', cites: [1] }, // invented
        { text: lines[0]?.text ?? 'x', cites: [notes.length + 3] }, // a source that does not exist
      ]
    : []
  return [{ heading: 'What the notes say', lines: [...lines, ...bad] }]
}

export function buildFixturePage(index: number, notes: FixtureNote[], injectBad = true): PageBuild | null {
  const sources = notes.map((n) => ({ title: n.title, content: n.content }))
  const verified = verifyTopicPage(sources, writeRawPage(notes, injectBad))
  if (!verified.enough && verified.kept < Math.min(3, notes.length)) return null
  const id = `pg${String(index + 1).padStart(2, '0')}`
  const title = `Topic: ${notes.map((n) => n.title).join(' / ')}`.slice(0, 120)
  const item: Item = {
    ...noteToItem({ id, title, content: renderTopicPage(verified.page, notes.map((n) => n.title)) }),
    reviewed: true, // approved: the only kind Ask may use
    structured: {
      topicPage: {
        scopeKey: `eval:${id}`,
        scope: { kind: 'tag', name: id },
        sources: notes.map((n) => ({ id: n.id, title: n.title, updatedAt: new Date(0).toISOString() })),
        sections: verified.page.sections,
        generatedAt: new Date(0).toISOString(),
        model: 'stub-writer',
        kept: verified.kept,
        dropped: verified.dropped,
      },
    },
  }
  return { item, page: verified.page, dropped: verified.dropped, kept: verified.kept, sourceIds: notes.map((n) => n.id) }
}

/** One page per multi-source question, built from exactly the notes that question needs (the best case for pages). */
export function buildPagesFor(questions: EvalQuestion[], notes: FixtureNote[], injectBad = true): PageBuild[] {
  const byId = new Map(notes.map((n) => [n.id, n]))
  const pages: PageBuild[] = []
  for (const q of questions.filter((x) => x.kind === 'multi-source')) {
    const group = q.expectedSourceIds.map((id) => byId.get(id)).filter((n): n is FixtureNote => !!n)
    const built = buildFixturePage(pages.length, group, injectBad)
    if (built) pages.push(built)
  }
  return pages
}

/** Citation integrity: every cite on every page points at one of its sources, and every source is a note that exists. */
export function pageProblems(pages: PageBuild[], notes: FixtureNote[]): string[] {
  const known = new Set(notes.map((n) => n.id))
  const problems: string[] = []
  for (const p of pages) {
    for (const s of p.page.sections) {
      for (const l of s.lines) {
        for (const c of l.cites) if (!Number.isInteger(c) || c < 1 || c > p.sourceIds.length) problems.push(`${p.item.id}: cite [${c}] does not exist`)
      }
    }
    for (const id of p.sourceIds) if (!known.has(id)) problems.push(`${p.item.id}: source ${id} is not a note`)
  }
  return problems
}

/** The library plus the pages. Pages are returned as the page items (so Ask sees `structured.topicPage`). */
export function retrieverWithPages(notes: FixtureNote[], pages: PageBuild[]): Retrieve {
  const asNotes: FixtureNote[] = [...notes, ...pages.map((p) => ({ id: p.item.id, title: p.item.title, content: p.item.content }))]
  const base = memoryRetriever(asNotes)
  const pageById = new Map(pages.map((p) => [p.item.id, p.item]))
  return async (opts) => {
    const out = await base(opts)
    return { ...out, items: out.items.map((i) => pageById.get(i.id) ?? i) }
  }
}

export interface PagesRun {
  run: ModeRun
  pages: PageBuild[]
  dropped: number
  problems: string[]
  /** Ask answers whose sources included a summary. */
  usedSummary: number
}

/** Multi-source questions only, with the pages in the library and the approval rule applied (every eval page is approved). */
export async function runPages(ctx: EvalContext, notes: FixtureNote[]): Promise<PagesRun> {
  const pages = buildPagesFor(ctx.questions, notes)
  const questions = ctx.questions.filter((q) => q.kind === 'multi-source')
  const idOf = (item: Item) => (item.id.startsWith('pg') ? item.id : ctx.idOf(item))
  const run = await runAsk({ ...ctx, questions, retrieve: retrieverWithPages(notes, pages), idOf, pageUsable: async (i) => i.reviewed })
  const usedSummary = [...run.sourceIds.values()].filter((ids) => ids.some((id) => id.startsWith('pg'))).length
  return {
    run: { ...run, mode: 'pages' },
    pages,
    dropped: pages.reduce((n, p) => n + p.dropped, 0),
    problems: pageProblems(pages, notes),
    usedSummary,
  }
}
