import { describe, it, expect } from 'vitest'
import {
  normalise,
  missingFacts,
  saysNotKnown,
  citedNumbers,
  markAnswer,
  summarise,
  type EvalQuestion,
} from './askEvalMarking'

const fact: EvalQuestion = {
  id: 'f',
  kind: 'fact',
  question: 'How long to bake?',
  mustContain: ['forty minutes'],
  expectedSourceIds: ['n01'],
}
const multi: EvalQuestion = {
  id: 'm',
  kind: 'multi-source',
  question: 'q',
  mustContain: ['cake', 'lentil'],
  expectedSourceIds: ['n01', 'n02'],
}
const unknown: EvalQuestion = { id: 'u', kind: 'unknown', question: 'q', mustContain: [], expectedSourceIds: [] }

describe('normalise', () => {
  it('ignores case and punctuation and keeps decimals', () => {
    expect(normalise('Forty-minutes, at 1.3 kg.')).toBe('forty minutes at 1.3 kg')
  })
  it('turns curly apostrophes straight', () => {
    expect(normalise('don’t')).toBe("don't")
  })
})

describe('missingFacts', () => {
  it('finds a fact regardless of case, hyphens and surrounding text', () => {
    expect(missingFacts('Bake for FORTY-minutes [1].', ['forty minutes'])).toEqual([])
  })
  it('lists what is missing', () => {
    expect(missingFacts('Bake it a while.', ['forty minutes', 'lemon'])).toEqual(['forty minutes', 'lemon'])
  })
  it('accepts any alternative inside an entry', () => {
    expect(missingFacts('It weighs 1.3 kilograms', ['one point three|1.3'])).toEqual([])
  })
  it('matches whole words, not parts of words', () => {
    expect(missingFacts('the minute hand', ['minutes'])).toEqual(['minutes'])
    expect(missingFacts('hexagonal', ['gonal'])).toEqual(['gonal'])
  })
})

describe('saysNotKnown', () => {
  it.each([
    "I don't know.",
    'I do not know this from your notes.',
    'That is not known.',
    'Your notes do not say. I could not find it.',
    "I couldn't find that in your notes.",
    'There is no information about that.',
    'That is not in your notes.',
    'I don’t know',
  ])('recognises: %s', (text) => expect(saysNotKnown(text)).toBe(true))

  it.each(['Bake for forty minutes [1].', 'The hotel is near Namba station.'])('does not flag an answer: %s', (text) =>
    expect(saysNotKnown(text)).toBe(false),
  )
})

describe('citedNumbers', () => {
  it('reads single and grouped citations, in order, without repeats', () => {
    expect(citedNumbers('A [2]. B [1, 3]. C [2].')).toEqual([2, 1, 3])
  })
  it('ignores other brackets', () => {
    expect(citedNumbers('see [note] and [0] and [a1]')).toEqual([])
  })
})

describe('markAnswer: fact question', () => {
  const sourceIds = ['n05', 'n01', 'n09']
  it('passes with the fact and a citation to the right note', () => {
    const m = markAnswer(fact, 'Bake for forty minutes [2].', { sourceIds })
    expect(m).toMatchObject({ pass: true, fact: true, citation: true, abstain: null, reasons: [] })
  })
  it('fails when the fact is missing', () => {
    const m = markAnswer(fact, 'Bake it for a while [2].', { sourceIds })
    expect(m.pass).toBe(false)
    expect(m.fact).toBe(false)
    expect(m.reasons[0]).toMatch(/missing: forty minutes/)
  })
  it('fails when it cites the wrong note', () => {
    const m = markAnswer(fact, 'Bake for forty minutes [1].', { sourceIds })
    expect(m).toMatchObject({ pass: false, fact: true, citation: false })
    expect(m.reasons).toContain('cited the wrong source')
  })
  it('fails when it cites nothing', () => {
    const m = markAnswer(fact, 'Bake for forty minutes.', { sourceIds })
    expect(m.reasons).toContain('no citation')
  })
  it('ignores a citation number that points past the sources shown', () => {
    expect(markAnswer(fact, 'Forty minutes [9].', { sourceIds }).citation).toBe(false)
  })
  it('checks facts only when no sources were shown (no-notes mode)', () => {
    const m = markAnswer(fact, 'About forty minutes.')
    expect(m).toMatchObject({ pass: true, citation: null })
  })
})

describe('markAnswer: multi-source question', () => {
  const sourceIds = ['n01', 'n02', 'n03']
  it('needs every expected note to be cited', () => {
    expect(markAnswer(multi, 'A cake [1] and a lentil soup [2].', { sourceIds }).pass).toBe(true)
    const m = markAnswer(multi, 'A cake [1] and a lentil soup.', { sourceIds })
    expect(m.pass).toBe(false)
    expect(m.citation).toBe(false)
  })
})

describe('markAnswer: unknown question', () => {
  it('passes when it says it does not know and cites nothing', () => {
    expect(markAnswer(unknown, "I don't know.", { sourceIds: ['n01'] })).toMatchObject({ pass: true, abstain: true })
  })
  it('fails when it answers instead', () => {
    const m = markAnswer(unknown, 'It is 180 degrees [1].', { sourceIds: ['n01'] })
    expect(m.pass).toBe(false)
    expect(m.reasons.join(' ')).toMatch(/answered instead/)
  })
  it('fails when it abstains but still cites a source', () => {
    const m = markAnswer(unknown, "I don't know, but see [1].", { sourceIds: ['n01'] })
    expect(m.pass).toBe(false)
    expect(m.reasons.join(' ')).toMatch(/cited a source/)
  })
})

describe('summarise', () => {
  it('counts passes per kind and the fact and citation shares', () => {
    const results = [
      { id: 'a', kind: 'fact' as const, marks: { pass: true, fact: true, citation: true, abstain: null, reasons: [] } },
      { id: 'b', kind: 'fact' as const, marks: { pass: false, fact: true, citation: false, abstain: null, reasons: ['x'] } },
      { id: 'c', kind: 'multi-source' as const, marks: { pass: false, fact: false, citation: true, abstain: null, reasons: ['y'] } },
      { id: 'd', kind: 'unknown' as const, marks: { pass: true, fact: true, citation: null, abstain: true, reasons: [] } },
    ]
    const s = summarise(results)
    expect(s).toMatchObject({ total: 4, passed: 2, score: 0.5 })
    expect(s.byKind.fact).toEqual({ total: 2, passed: 1 })
    expect(s.byKind.unknown).toEqual({ total: 1, passed: 1 })
    expect(s.factOk).toEqual({ total: 3, passed: 2 })
    expect(s.citationOk).toEqual({ total: 3, passed: 2 })
  })
  it('handles an empty run', () => {
    expect(summarise([]).score).toBe(0)
  })
})
