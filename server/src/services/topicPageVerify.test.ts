import { describe, it, expect } from 'vitest'
import { parseTopicPageJson, supports, verifyTopicPage, renderTopicPage, MIN_PAGE_LINES } from './topicPageVerify'

const SOURCES = [
  { title: 'Sourdough starter feeding', content: 'Feed the sourdough starter daily with equal flour and water. Keep it at room temperature.' },
  { title: 'Bread baking temperature', content: 'Bake the loaf at 230 degrees for 35 minutes with steam in the first ten minutes.' },
  { title: 'Bike maintenance', content: 'Lubricate the chain monthly and check the brake pads.' },
]
const sec = (heading: string, ...lines: Array<[string, number[]]>) => ({ heading, lines: lines.map(([text, cites]) => ({ text, cites })) })

describe('parseTopicPageJson', () => {
  it('reads sections and lines, tolerating text around the JSON', () => {
    const raw = 'Here you go: {"sections":[{"heading":"Starter","lines":[{"text":"Feed daily","cites":[1]}]}]} thanks'
    expect(parseTopicPageJson(raw)).toEqual([sec('Starter', ['Feed daily', [1]])])
  })
  it('gives nothing for unusable output', () => {
    expect(parseTopicPageJson('no json here')).toEqual([])
    expect(parseTopicPageJson('{"sections": "oops"}')).toEqual([])
    expect(parseTopicPageJson('{"sections":[{"heading":"x"}]')).toEqual([])
  })
  it('ignores a line whose text is not a string and a cite that is not a number', () => {
    const raw = '{"sections":[{"heading":"A","lines":[{"text":5,"cites":[1]},{"text":"ok","cites":["1",2]}]}]}'
    expect(parseTopicPageJson(raw)).toEqual([sec('A', ['ok', [2]])])
  })
})

describe('supports', () => {
  it('accepts a line that rests on the source and rejects one that does not', () => {
    expect(supports('Feed the sourdough starter every day with flour and water', SOURCES[0])).toBe(true)
    expect(supports('Feed the sourdough starter every day with flour and water', SOURCES[2])).toBe(false)
  })
  it('a long line cannot lean on two common words', () => {
    expect(supports('Feed the starter while planning an elaborate dinner party menu with seven courses and wine pairings', SOURCES[0])).toBe(false)
  })
})

describe('verifyTopicPage', () => {
  const good = sec('Sourdough',
    ['Feed the sourdough starter daily with flour and water.', [1]],
    ['Keep the starter at room temperature.', [1]],
  )
  const good2 = sec('Baking', ['Bake the loaf at 230 degrees for 35 minutes with steam.', [2]])

  it('keeps well-supported cited lines and renders them with [n] and the sources used', () => {
    const v = verifyTopicPage(SOURCES, [good, good2])
    expect(v.kept).toBe(3)
    expect(v.dropped).toBe(0)
    expect(v.enough).toBe(v.kept >= MIN_PAGE_LINES)
    const md = renderTopicPage(v.page, SOURCES.map((s) => s.title))
    expect(md).toContain('- Feed the sourdough starter daily with flour and water. [1]')
    expect(md).toContain('## Sources\n[1] Sourdough starter feeding\n[2] Bread baking temperature')
    expect(md).not.toContain('Bike maintenance') // never cited, so not listed
  })

  it('drops an invented line: a citation to a source that does not back it', () => {
    const v = verifyTopicPage(SOURCES, [sec('Baking', ['Bake the loaf at 230 degrees for 35 minutes with steam.', [2]], ['The best flour is imported from Italy and costs twelve dollars.', [2]])])
    expect(v.kept).toBe(1)
    expect(v.dropped).toBe(1)
  })

  it('drops a wrong citation (right words, wrong source) and a citation that does not exist', () => {
    const v = verifyTopicPage(SOURCES, [sec('Mixed',
      ['Feed the sourdough starter daily with flour and water.', [3]], // real sentence, cites the bike note
      ['Feed the sourdough starter daily with flour and water.', [9]], // no such source
      ['Feed the sourdough starter daily with flour and water.', [0]],
    )])
    expect(v.kept).toBe(0)
    expect(v.dropped).toBe(3)
  })

  it('drops a line with no citation, and removes bracket marks the model left in the text', () => {
    const v = verifyTopicPage(SOURCES, [sec('A', ['Feed the sourdough starter daily with flour and water.', []], ['Feed the sourdough starter daily [1] with flour and water.', [1]])])
    expect(v.kept).toBe(1)
    expect(v.dropped).toBe(1)
    expect(v.page.sections[0].lines[0].text).not.toMatch(/\[1\]/)
  })

  it('a repeated line is collapsed, not counted as dropped; an empty section disappears', () => {
    const line: [string, number[]] = ['Feed the sourdough starter daily with flour and water.', [1]]
    const v = verifyTopicPage(SOURCES, [sec('A', line, line), sec('Empty', ['Nothing real here at all today.', [1]])])
    expect(v.kept).toBe(1)
    expect(v.page.sections.map((s) => s.heading)).toEqual(['A'])
  })

  it('too few surviving lines is not a page', () => {
    const v = verifyTopicPage(SOURCES, [good2_()])
    expect(v.enough).toBe(false)
  })
})

function good2_() {
  return sec('Baking', ['Bake the loaf at 230 degrees for 35 minutes with steam.', [2]])
}
