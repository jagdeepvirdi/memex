// S5.8: the "with topic pages" mode. Integrity of generated pages, and what pages do to the multi-source answers.
import { describe, it, expect, vi } from 'vitest'

vi.mock('../db/client', () => ({ pool: { query: vi.fn() } }))
vi.mock('./embedder', () => ({ embedQuery: vi.fn() }))

import { loadQuestions, memoryRetriever, fixtureIdOf, runAsk, type EvalContext } from './askEval'
import { buildPagesFor, pageProblems, runPages, retrieverWithPages, writeRawPage, buildFixturePage } from './askEvalPages'
import { stubChat } from './askEvalStub'
import { NOTES } from './retrievalFixture'
import { verifyTopicPage } from './topicPageVerify'

const questions = loadQuestions()
const ctx = (): EvalContext => ({ questions, retrieve: memoryRetriever(), idOf: fixtureIdOf, chat: async (p) => stubChat(p) })
const multi = questions.filter((q) => q.kind === 'multi-source')

describe('generated pages', () => {
  it('there is one page per multi-source question, and every citation on them resolves to a real note', () => {
    const pages = buildPagesFor(questions, NOTES)
    expect(pages).toHaveLength(multi.length)
    expect(pageProblems(pages, NOTES)).toEqual([])
    for (const p of pages) {
      expect(p.kept).toBeGreaterThanOrEqual(2)
      expect(p.item.reviewed).toBe(true)
      expect(p.item.structured).toHaveProperty('topicPage.sources')
    }
  })

  it('the deliberately bad lines (an invented one and a citation that does not exist) never reach a page', () => {
    const group = [NOTES[0], NOTES[1]]
    const raw = writeRawPage(group)
    expect(raw[0].lines).toHaveLength(4) // 2 real + 2 bad
    const v = verifyTopicPage(group.map((n) => ({ title: n.title, content: n.content })), raw)
    expect(v.dropped).toBe(2)
    expect(v.kept).toBe(2)
    const built = buildFixturePage(0, group)!
    expect(built.item.content).not.toMatch(/Geneva/)
    expect(built.dropped).toBe(2)
  })

  it('pageProblems catches a citation that points nowhere', () => {
    const pages = buildPagesFor(questions, NOTES)
    pages[0].page.sections[0].lines[0].cites = [99]
    expect(pageProblems(pages, NOTES)).toEqual([expect.stringMatching(/cite \[99\] does not exist/)])
  })
})

describe('pages in the library', () => {
  it('the retriever can return a page, as the page item', async () => {
    const pages = buildPagesFor(questions, NOTES)
    const found = await retrieverWithPages(NOTES, pages)({ query: multi[0].question, limit: 10, requireVector: true })
    const page = found.items.find((i) => i.id.startsWith('pg'))
    expect(page?.structured).toHaveProperty('topicPage')
  })

  it('a page that is not approved is invisible to Ask: the answers equal plain Ask', async () => {
    const pages = buildPagesFor(questions, NOTES)
    const plain = await runAsk({ ...ctx(), questions: multi })
    const hidden = await runAsk({ ...ctx(), questions: multi, retrieve: retrieverWithPages(NOTES, pages), pageUsable: async () => false })
    expect(hidden.summary.byKind['multi-source'].passed).toBe(plain.summary.byKind['multi-source'].passed)
    expect([...hidden.sourceIds.values()].flat().some((id) => id.startsWith('pg'))).toBe(false)
  })

  it('records what approved pages do to the multi-source answers (the stub ignores the "prefer the notes" rule)', async () => {
    const r = await runPages(ctx(), NOTES)
    expect(r.problems).toEqual([])
    expect(r.dropped).toBe(multi.length * 2)
    expect(r.usedSummary).toBeGreaterThan(0)
    expect(r.run.mode).toBe('pages')
    // Baseline 2026-12-01: plain Ask passes 4/4 of these, with pages 3/4. A lexical stub answers from whichever blocks share
    // the most words and cites the summary instead of the notes; marking correctly refuses that. A real model is the live run.
    const passed = r.run.summary.byKind['multi-source'].passed
    expect(passed).toBeGreaterThanOrEqual(3)
    expect(passed).toBeLessThanOrEqual(multi.length)
  })
})
