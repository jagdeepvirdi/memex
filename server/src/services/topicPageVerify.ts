// Safety net for topic pages (Phase 11, S5.3), pure like `verifyPlaces`: the model writes lines with citations, and only
// lines that really rest on the source they cite get through. A dropped line is a model inventing or mis-citing something.
import { contentWords } from './askEvalStub.js'

export interface TopicSource {
  title: string
  content: string
}

export interface RawTopicLine {
  text: string
  cites: number[]
}
export interface RawTopicSection {
  heading: string
  lines: RawTopicLine[]
}

export interface TopicLine {
  text: string
  /** 1-based numbers into the source list the page was built from. */
  cites: number[]
}
export interface TopicSection {
  heading: string
  lines: TopicLine[]
}
export interface TopicPage {
  sections: TopicSection[]
}

/** A line needs at least this many content words in common with a source it cites... */
export const MIN_SHARED_WORDS = 2
/** ...and at least this share of the line's own content words (a long line cannot lean on two common words). */
export const MIN_SHARED_SHARE = 0.4
/** Fewer surviving lines than this is not a page: the notes do not cover the topic. */
export const MIN_PAGE_LINES = 3
const MAX_LINE = 400
const MAX_SECTIONS = 8
const MAX_LINES_PER_SECTION = 10

/** Reads the model's JSON (tolerates text around it and a cut-off reply); anything unusable gives no sections. */
export function parseTopicPageJson(raw: string): RawTopicSection[] {
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start === -1 || end <= start) return []
  let sections: unknown
  try {
    sections = (JSON.parse(raw.slice(start, end + 1)) as { sections?: unknown })?.sections
  } catch {
    return []
  }
  if (!Array.isArray(sections)) return []
  return sections.flatMap((s): RawTopicSection[] => {
    const o = s as { heading?: unknown; lines?: unknown }
    if (typeof o?.heading !== 'string' || !Array.isArray(o.lines)) return []
    const lines = o.lines.flatMap((l): RawTopicLine[] => {
      const x = l as { text?: unknown; cites?: unknown }
      if (typeof x?.text !== 'string') return []
      const cites = Array.isArray(x.cites) ? x.cites.filter((c): c is number => typeof c === 'number') : []
      return [{ text: x.text, cites }]
    })
    return [{ heading: o.heading, lines }]
  })
}

const stripMarks = (s: string) => s.replace(/\[\d+(?:\s*,\s*\d+)*\]/g, ' ').replace(/\s+/g, ' ').trim()

/** Does `line` rest on `source`? Shared content words, by count and by share of the line's own. */
export function supports(line: string, source: TopicSource): boolean {
  const lineWords = contentWords(stripMarks(line))
  if (lineWords.size === 0) return false
  const sourceWords = contentWords(`${source.title} ${source.content}`)
  let shared = 0
  for (const w of lineWords) if (sourceWords.has(w)) shared += 1
  const needed = Math.min(MIN_SHARED_WORDS, lineWords.size)
  return shared >= needed && shared / lineWords.size >= MIN_SHARED_SHARE
}

export interface VerifiedTopicPage {
  page: TopicPage
  /** Lines that passed. */
  kept: number
  /** Lines thrown away: no citation, a citation that does not exist, or a source that does not back the line. */
  dropped: number
  /** True when enough survived to be worth saving as a page. */
  enough: boolean
}

export function verifyTopicPage(sources: TopicSource[], raw: RawTopicSection[]): VerifiedTopicPage {
  const seen = new Set<string>()
  const sections: TopicSection[] = []
  let kept = 0
  let dropped = 0
  for (const section of raw.slice(0, MAX_SECTIONS)) {
    const heading = section.heading.replace(/\s+/g, ' ').trim().slice(0, 80)
    const lines: TopicLine[] = []
    for (const line of section.lines) {
      const text = stripMarks(line.text).slice(0, MAX_LINE)
      const cites = [...new Set(line.cites)]
      const real = cites.length > 0 && cites.every((c) => Number.isInteger(c) && c >= 1 && c <= sources.length)
      if (!text || !real || !cites.some((c) => supports(text, sources[c - 1]))) { dropped += 1; continue }
      const key = text.toLowerCase()
      if (seen.has(key)) continue // a repeated line is noise, not an invention
      seen.add(key)
      if (lines.length >= MAX_LINES_PER_SECTION) { dropped += 1; continue }
      lines.push({ text, cites: cites.sort((a, b) => a - b) })
      kept += 1
    }
    if (heading && lines.length > 0) sections.push({ heading, lines })
  }
  return { page: { sections }, kept, dropped, enough: kept >= MIN_PAGE_LINES }
}

/** The page as Markdown: sections, one bullet per verified line ending in `[n]`, then the numbered sources. */
export function renderTopicPage(page: TopicPage, sourceTitles: string[]): string {
  const body = page.sections
    .map((s) => `## ${s.heading}\n${s.lines.map((l) => `- ${l.text} ${l.cites.map((c) => `[${c}]`).join('')}`).join('\n')}`)
    .join('\n\n')
  const used = new Set(page.sections.flatMap((s) => s.lines.flatMap((l) => l.cites)))
  const list = sourceTitles
    .map((title, i) => (used.has(i + 1) ? `[${i + 1}] ${title}` : null))
    .filter((x): x is string => x !== null)
    .join('\n')
  return `${body}\n\n## Sources\n${list}`
}
