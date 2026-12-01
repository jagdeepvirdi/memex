// Ask and topic pages (Phase 11, S5.7): only an approved, up-to-date page may be a source, always after the real notes,
// labelled as a summary, with a prompt rule that a summary cannot be the only citation for a fact.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../db/client', () => ({ pool: { query: vi.fn() } }))
vi.mock('./topicPageStatus', async (orig) => ({ ...(await orig<typeof import('./topicPageStatus')>()), topicPageStatus: vi.fn() }))
vi.mock('../lib/logger', () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }))

import { askKnowledge, usableSources, buildAskPrompt, RAG_SYSTEM_PROMPT, SUMMARY_RULE, MAX_SUMMARIES } from './ragService'
import { topicPageStatus } from './topicPageStatus'
import { markAnswer } from './askEvalMarking'

const note = (id: string, title = `Note ${id}`) => ({ id, title, content: `Text of ${id}`, structured: {}, categories: [], tags: [], encrypted: false, type: 'note', reviewed: true }) as never
const page = (id: string, reviewed = true) => ({
  id, title: `Topic: ${id}`, content: 'summary', reviewed, categories: [], tags: [], encrypted: false, type: 'note',
  structured: { topicPage: { scopeKey: `tag:${id}`, scope: { kind: 'tag', name: id }, sources: [], generatedAt: '2026-12-01T00:00:00.000Z' } },
}) as never
const fresh = { stale: false, changed: 0, removed: 0, added: 0 }

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(topicPageStatus).mockResolvedValue(fresh)
})

describe('usableSources', () => {
  it('keeps every ordinary item and puts approved, fresh pages after them', async () => {
    const out = await usableSources([page('p1'), note('a'), note('b')])
    expect(out.map((i) => i.id)).toEqual(['a', 'b', 'p1'])
  })

  it('leaves out an unapproved page without even checking it', async () => {
    const out = await usableSources([note('a'), page('p1', false)])
    expect(out.map((i) => i.id)).toEqual(['a'])
    expect(topicPageStatus).not.toHaveBeenCalled()
  })

  it('leaves out a stale page, and a page whose freshness cannot be checked', async () => {
    vi.mocked(topicPageStatus).mockResolvedValueOnce({ stale: true, changed: 1, removed: 0, added: 0 })
    expect((await usableSources([note('a'), page('p1')])).map((i) => i.id)).toEqual(['a'])
    vi.mocked(topicPageStatus).mockRejectedValueOnce(new Error('db down'))
    expect((await usableSources([note('a'), page('p2')])).map((i) => i.id)).toEqual(['a'])
  })

  it(`uses at most ${MAX_SUMMARIES} summaries`, async () => {
    const out = await usableSources([page('p1'), page('p2'), page('p3'), note('a')])
    expect(out.map((i) => i.id)).toEqual(['a', 'p1', 'p2'])
  })

  it('the page check can be replaced (the evaluation does this)', async () => {
    const out = await usableSources([note('a'), page('p1')], async () => false)
    expect(out.map((i) => i.id)).toEqual(['a'])
  })
})

describe('buildAskPrompt', () => {
  it('labels a topic page as a summary, not a note, and leaves ordinary notes alone', () => {
    const prompt = buildAskPrompt('q', [note('a'), page('p1')])
    expect(prompt).toContain('[1] Title: Note a')
    expect(prompt).toContain('[2] Title: Summary (AI-written, not a note): Topic: p1')
  })
})

describe('askKnowledge with topic pages', () => {
  const run = (items: unknown[]) => {
    const chat = vi.fn().mockResolvedValue('Answer [1].')
    return askKnowledge('q', { retrieve: async () => ({ items: items as never, semantic: true }), chat }).then((res) => ({ res, chat }))
  }

  it('adds the summary rule to the system prompt only when a summary is in the context', async () => {
    const withPage = await run([note('a'), page('p1')])
    expect(withPage.chat.mock.calls[0][1]).toBe(RAG_SYSTEM_PROMPT + SUMMARY_RULE)
    expect(withPage.res.sources.map((s) => s.id)).toEqual(['a', 'p1'])
    const without = await run([note('a')])
    expect(without.chat.mock.calls[0][1]).toBe(RAG_SYSTEM_PROMPT)
  })

  it('an unapproved page never reaches the model or the answer sources', async () => {
    const { res, chat } = await run([note('a'), page('p1', false)])
    expect(chat.mock.calls[0][0]).not.toContain('Summary')
    expect(res.sources.map((s) => s.id)).toEqual(['a'])
  })

  it('when only an unusable page was found, Ask says it found nothing instead of asking the model', async () => {
    const { res, chat } = await run([page('p1', false)])
    expect(chat).not.toHaveBeenCalled()
    expect(res).toMatchObject({ sources: [], known: false })
  })
})

describe('marking: a summary is not evidence', () => {
  const q = { id: 'f', kind: 'fact', question: 'q', mustContain: ['daily'], expectedSourceIds: ['n01'] } as never
  it('a fact answer that cites only the summary does not pass, one that cites the real note does', () => {
    const sourceIds = ['n02', 'page-1'] // [1] unrelated note, [2] summary
    expect(markAnswer(q, 'Feed it daily [2].', { sourceIds }).pass).toBe(false)
    expect(markAnswer(q, 'Feed it daily [1].', { sourceIds: ['n01', 'page-1'] }).pass).toBe(true)
  })
})
