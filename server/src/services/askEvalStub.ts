// A deterministic stand-in for the chat model, used by the Ask evaluation (Phase 11, S1) when no AI is wanted.
// It reads the numbered context blocks Ask puts in the prompt and answers from the notes that share the most words with
// the question, citing them; when no note shares a word it says it does not know. It is lexical, so it can be fooled
// by a question that merely uses a note's words (the "decoy" questions): that is its ceiling, and a real model is
// what the live mode measures. It tests the plumbing: retrieval, prompt, citations and marking. It never calls anything.

const STOP = new Set([
  'the', 'and', 'for', 'with', 'how', 'what', 'which', 'where', 'when', 'who', 'whom', 'are', 'was', 'were', 'has', 'have',
  'does', 'did', 'from', 'that', 'this', 'your', 'you', 'much', 'many', 'long', 'often', 'should', 'would', 'could', 'into',
  'about', 'say', 'says', 'mention', 'notes', 'note', 'use', 'any', 'all', 'out', 'there', 'their', 'them', 'than', 'then',
  'its', 'not', 'but', 'can', 'will', 'one', 'also', 'been', 'being', 'some', 'what', 'whose',
])

/** Content words of a text: lower case, short and common words dropped, a crude stem so "tarts" meets "tart". */
export function contentWords(text: string): Set<string> {
  const out = new Set<string>()
  for (const raw of text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []) {
    if (STOP.has(raw)) continue
    out.add(raw.length > 4 ? raw.replace(/(ing|ed|es|s)$/, '') : raw)
  }
  return out
}

export interface ContextBlock {
  n: number
  title: string
  content: string
}

/** The `[n] Title: ...\nContent: ...\n---` blocks `buildAskPrompt` writes. */
export function parseContext(prompt: string): ContextBlock[] {
  const blocks: ContextBlock[] = []
  for (const m of prompt.matchAll(/\[(\d+)\] Title: ([^\n]*)\nContent: ([\s\S]*?)\n---/g)) {
    blocks.push({ n: Number(m[1]), title: m[2], content: m[3] })
  }
  return blocks
}

export function parseQuestion(prompt: string): string {
  const m = prompt.match(/Question: ([\s\S]*?)\n\nAnswer:/)
  // The no-notes mode sends the bare question.
  return (m ? m[1] : prompt).trim()
}

const MIN_OVERLAP = 1
/** A note is used when it shares at least this share of the best note's overlap (so two-note questions get both). */
const RELATIVE = 0.6

export const STUB_NOT_KNOWN = "I don't know. That is not in your notes."

export function stubChat(prompt: string): string {
  const blocks = parseContext(prompt)
  const question = contentWords(parseQuestion(prompt))
  const scored = blocks
    .map((b) => {
      const words = contentWords(`${b.title} ${b.content}`)
      let overlap = 0
      for (const w of question) if (words.has(w)) overlap += 1
      return { b, overlap }
    })
    .filter((s) => s.overlap >= MIN_OVERLAP)
  if (scored.length === 0) return STUB_NOT_KNOWN
  const best = Math.max(...scored.map((s) => s.overlap))
  const used = scored.filter((s) => s.overlap >= RELATIVE * best)
  return used.map((s) => `${s.b.title}: ${s.b.content} [${s.b.n}]`).join(' ')
}
