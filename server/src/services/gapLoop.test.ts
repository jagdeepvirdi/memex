// S2 acceptance against the S1 question set: the "not known" questions are what lands on the gaps list, and adding a
// matching note is what flips one to maybe_answered. No database and no AI (in-memory retriever, stub model).
import { describe, it, expect, vi } from 'vitest'

vi.mock('../db/client', () => ({ pool: { query: vi.fn() } }))
vi.mock('./embedder', () => ({ embedQuery: vi.fn() }))

import { loadQuestions, memoryRetriever } from './askEval'
import { stubChat } from './askEvalStub'
import { askKnowledge } from './ragService'
import { likelyAnswers } from './gapService'

const unknown = loadQuestions().filter((q) => q.kind === 'unknown')

describe('gaps loop against the S1 not-known questions', () => {
  it('Ask flags the not-known questions as unknown (known: false) so they are recorded as gaps', async () => {
    const flagged: string[] = []
    for (const q of unknown) {
      const res = await askKnowledge(q.question, { retrieve: memoryRetriever(), chat: async (p) => stubChat(p) })
      if (res.known === false) flagged.push(q.id)
    }
    // The stub flags the four plain ones; the two decoys reuse a real note's words and fool it (its documented ceiling).
    expect(flagged).toEqual(['u01', 'u02', 'u03', 'u04'])
  })

  it('a question that has an answer is not flagged', async () => {
    const q = loadQuestions().find((x) => x.kind === 'fact')!
    const res = await askKnowledge(q.question, { retrieve: memoryRetriever(), chat: async (p) => stubChat(p) })
    expect(res.known).toBe(true)
  })

  it('adding a matching synthetic note flips exactly that gap to maybe-answered', () => {
    const note = { title: 'Dentist', content: 'The name of my dentist is Dr Okafor, appointments on Tuesdays.' }
    const matching = unknown.filter((q) => likelyAnswers(q.question, note)).map((q) => q.id)
    expect(matching).toEqual(['u03'])
  })
})
