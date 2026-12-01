// Import Kindle highlights from the "My Clippings.txt" file (a Kindle device, or the Kindle app's export).
//
// One `book` item per book, holding its highlights and notes. Nothing is fetched and no AI is called here: the file is parsed in
// memory, planned (what is new, what is already saved) and saved. Importing the same file again, or a newer copy of it, only adds
// the highlights that are not saved yet, so the file can be re-imported as it grows. Only the English clippings format is read.
import { createHash } from 'crypto'
import type { PoolClient } from 'pg'
import { pool } from '../db/client.js'
import { trackRevision } from './itemRevisions.js'

export const MAX_KINDLE_BOOKS = 300
export const MAX_CLIPS_PER_BOOK = 1000
/** A single highlight longer than this is skipped rather than cut (Kindle itself limits how much of a book can be clipped). */
export const MAX_CLIP_CHARS = 5000
export const FROM_KINDLE_TAG = 'from-kindle'
const SEPARATOR = /^={5,}\s*$/m

export type ClipKind = 'highlight' | 'note'

export interface Clip {
  kind: ClipKind
  text: string
  page?: string
  /** "123" or "123-125" */
  location?: string
  addedAt?: string
}

export interface ParsedBook {
  title: string
  author?: string
  /** Stable id of the book across imports: title + author, lower case. */
  key: string
  clips: Clip[]
}

export interface KindleParse {
  books: ParsedBook[]
  /** Bookmarks and empty clippings: nothing to save. */
  ignored: number
  /** Highlights dropped because a longer clipping of the same passage exists, or because they are too long. */
  dropped: number
}

// ── Parsing ───────────────────────────────────────────────────────────────────

const normalise = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()

export function bookKey(title: string, author?: string): string {
  return createHash('sha1').update(`${normalise(title)}\n${normalise(author ?? '')}`).digest('hex')
}

/** "Dune (Frank Herbert)" -> title + author. A last bracket that is plainly part of the title ("(2nd Edition)") stays in the title. */
export function splitTitleLine(line: string): { title: string; author?: string } {
  const text = line.trim()
  const m = /^(.*\S)\s*\(([^()]*)\)\s*$/.exec(text)
  if (!m) return { title: text }
  const inside = m[2].trim()
  if (!inside || /edition|vol\.|volume|\bpart\b|\bbook\b|\b\d{4}\b|\bed\.$/i.test(inside)) return { title: text }
  return { title: m[1].trim(), author: inside }
}

function parseAdded(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const cleaned = raw.replace(/^[A-Za-z]+day,?\s+/, '').trim()
  const d = new Date(cleaned)
  return Number.isNaN(d.getTime()) || d.getFullYear() < 2000 || d > new Date(Date.now() + 86_400_000) ? undefined : d.toISOString()
}

interface RawClip extends Clip { title: string; author?: string }

function parseBlock(block: string): RawClip | 'ignored' | null {
  const lines = block.replace(/^﻿/, '').split('\n').map((l) => l.replace(/\s+$/, ''))
  while (lines.length > 0 && lines[0].trim() === '') lines.shift()
  if (lines.length < 2) return null
  const meta = /^-\s*Your\s+(Highlight|Note|Bookmark)\b(.*)$/i.exec(lines[1].trim())
  if (!meta) return null
  const kindWord = meta[1].toLowerCase()
  const text = lines.slice(2).join('\n').trim()
  if (kindWord === 'bookmark' || text === '' || /^<You have reached the clipping limit/i.test(text)) return 'ignored'
  const rest = meta[2]
  const page = /\bpage\s+([\w-]+)/i.exec(rest)?.[1]
  const loc = /\blocation\s+(\d+(?:\s*-\s*\d+)?)/i.exec(rest)?.[1]?.replace(/\s+/g, '')
  const added = parseAdded(/Added on\s+(.+?)\s*$/i.exec(rest)?.[1])
  const { title, author } = splitTitleLine(lines[0])
  return { kind: kindWord === 'note' ? 'note' : 'highlight', text, page, location: loc, addedAt: added, title, author }
}

const locStart = (c: Clip): number => (c.location ? parseInt(c.location, 10) : Number.MAX_SAFE_INTEGER)

/** Kindle writes a new clipping each time a highlight is edited: keep the longest of any that overlap or repeat. */
export function dedupeClips(clips: Clip[]): { clips: Clip[]; dropped: number } {
  const keep: Clip[] = []
  let dropped = 0
  for (const clip of clips) {
    if (clip.kind === 'note') {
      if (keep.some((k) => k.kind === 'note' && normalise(k.text) === normalise(clip.text))) dropped += 1
      else keep.push(clip)
      continue
    }
    const t = normalise(clip.text)
    const i = keep.findIndex((k) => {
      if (k.kind !== 'highlight') return false
      const kt = normalise(k.text)
      return kt === t || kt.includes(t) || t.includes(kt) || (k.location && clip.location && locStart(k) === locStart(clip))
    })
    if (i < 0) { keep.push(clip); continue }
    dropped += 1
    if (normalise(keep[i].text).length < t.length) keep[i] = clip
  }
  return { clips: keep, dropped }
}

/** Reads the text of a clippings file. Throws an Error with a readable message when it is not one. */
export function parseClippings(input: string): KindleParse {
  const text = input.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  const blocks = text.split(SEPARATOR).map((b) => b.trim()).filter(Boolean)
  const byBook = new Map<string, { title: string; author?: string; clips: Clip[] }>()
  let ignored = 0
  let recognised = 0
  let tooLong = 0
  for (const block of blocks) {
    const clip = parseBlock(block)
    if (clip === null) continue
    recognised += 1
    if (clip === 'ignored') { ignored += 1; continue }
    if (clip.text.length > MAX_CLIP_CHARS) { tooLong += 1; continue }
    const { title, author, ...rest } = clip
    const key = bookKey(title, author)
    const book = byBook.get(key) ?? { title, author, clips: [] }
    book.clips.push(rest)
    byBook.set(key, book)
  }
  if (recognised === 0) {
    throw new Error(
      blocks.length > 0
        ? 'This does not look like an English Kindle "My Clippings.txt" file. Memex reads the English format ("Your Highlight on page…") only.'
        : 'The file is empty.',
    )
  }
  let dropped = tooLong
  const books: ParsedBook[] = []
  for (const [key, b] of byBook) {
    const d = dedupeClips(b.clips)
    dropped += d.dropped
    const ordered = [...d.clips].sort((a, c) => locStart(a) - locStart(c) || (a.addedAt ?? '').localeCompare(c.addedAt ?? ''))
    if (ordered.length > 0) books.push({ title: b.title, author: b.author, key, clips: ordered })
  }
  return { books, ignored, dropped }
}

export function readKindleUpload(buffer: Buffer): KindleParse {
  return parseClippings(buffer.toString('utf8'))
}

// ── Planning (no writes) ──────────────────────────────────────────────────────

export type KindleSkipReason = 'already-saved' | 'limit-reached'

export interface PlannedBook extends ParsedBook {
  index: number
  status: 'new' | 'update' | 'skipped'
  reason?: KindleSkipReason
  existingId?: string
  /** Highlights and notes that will be added (all of them for a new book). */
  added: Clip[]
  /** Clips the book already holds (update / skipped). */
  alreadyHad: number
}

export interface ExistingBook { id: string; clips: Clip[] }

export interface PlanDeps {
  findExisting: (key: string) => Promise<ExistingBook | null>
}

export const defaultPlanDeps: PlanDeps = {
  async findExisting(key) {
    const { rows } = await pool.query<{ id: string; clips: Clip[] | null }>(
      `SELECT id, structured #> '{kindle,clips}' AS clips FROM items
       WHERE deleted_at IS NULL AND structured #>> '{kindle,key}' = $1 LIMIT 1`,
      [key],
    )
    return rows[0] ? { id: rows[0].id, clips: Array.isArray(rows[0].clips) ? rows[0].clips : [] } : null
  },
}

const clipId = (c: Clip) => `${c.kind}:${normalise(c.text)}`

export async function planKindle(books: ParsedBook[], deps: PlanDeps = defaultPlanDeps): Promise<PlannedBook[]> {
  const planned: PlannedBook[] = []
  let accepted = 0
  for (const [index, book] of books.entries()) {
    const clips = book.clips.slice(0, MAX_CLIPS_PER_BOOK)
    const base: PlannedBook = { ...book, clips, index, status: 'new', added: clips, alreadyHad: 0 }
    if (accepted >= MAX_KINDLE_BOOKS) { planned.push({ ...base, status: 'skipped', reason: 'limit-reached', added: [] }); continue }
    const existing = await deps.findExisting(book.key)
    if (!existing) { accepted += 1; planned.push(base); continue }
    const have = new Set(existing.clips.map(clipId))
    const added = clips.filter((c) => !have.has(clipId(c)))
    if (added.length === 0) { planned.push({ ...base, status: 'skipped', reason: 'already-saved', existingId: existing.id, added: [], alreadyHad: existing.clips.length }); continue }
    accepted += 1
    planned.push({ ...base, status: 'update', existingId: existing.id, added, alreadyHad: existing.clips.length })
  }
  return planned
}

// ── Saving ────────────────────────────────────────────────────────────────────

function clipLine(c: Clip): string {
  const where = [c.page ? `p. ${c.page}` : '', c.location ? `loc. ${c.location}` : ''].filter(Boolean).join(', ')
  return `- ${c.kind === 'note' ? 'My note: ' : ''}${c.text.replace(/\n+/g, ' ')}${where ? ` (${where})` : ''}`
}

export function kindleContent(title: string, author: string | undefined, clips: Clip[]): string {
  return `Highlights from ${title}${author ? ` by ${author}` : ''}\n\n${clips.map(clipLine).join('\n')}`
}

export interface SaveDeps {
  setTags: (client: PoolClient, itemId: string, tags: string[]) => Promise<void>
  setCategories: (client: PoolClient, itemId: string, path: string[]) => Promise<void>
}

/**
 * Creates the new books and adds the new highlights to books already saved (a tracked change, actor `import:kindle`, so the
 * history panel can show and undo it). The caller owns the transaction. Returns the ids that changed, for embedding afterwards.
 */
export async function saveKindle(client: PoolClient, planned: PlannedBook[], deps: SaveDeps): Promise<string[]> {
  const ids: string[] = []
  for (const b of planned) {
    if (b.status === 'new') {
      const structured = {
        ...(b.author ? { author: b.author } : {}),
        highlights: b.added.filter((c) => c.kind === 'highlight').map((c) => c.text),
        kindle: { key: b.key, clips: b.added, importedAt: new Date().toISOString() },
      }
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO items (title, type, content, raw_content, structured, source, reviewed)
         VALUES ($1, 'book', $2, $2, $3::jsonb, 'manual', FALSE) RETURNING id`,
        [b.title, kindleContent(b.title, b.author, b.added), JSON.stringify(structured)],
      )
      const id = rows[0].id
      await deps.setTags(client, id, [FROM_KINDLE_TAG])
      await deps.setCategories(client, id, ['Media', 'Books'])
      ids.push(id)
    } else if (b.status === 'update' && b.existingId) {
      const id = b.existingId
      await trackRevision(client, id, 'import:kindle', async () => {
        const { rows } = await client.query<{ content: string; structured: Record<string, unknown> }>('SELECT content, structured FROM items WHERE id = $1 FOR UPDATE', [id])
        const cur = rows[0]
        const kindle = (cur.structured?.kindle ?? {}) as { clips?: Clip[] }
        const clips = [...(kindle.clips ?? []), ...b.added]
        const structured = {
          ...cur.structured,
          highlights: clips.filter((c) => c.kind === 'highlight').map((c) => c.text),
          kindle: { ...kindle, key: b.key, clips },
        }
        // Appended, never regenerated: anything the user wrote in the note stays.
        const content = `${cur.content.replace(/\s+$/, '')}\n${b.added.map(clipLine).join('\n')}`
        await client.query('UPDATE items SET content = $1, raw_content = $1, structured = $2::jsonb, updated_at = NOW() WHERE id = $3', [content, JSON.stringify(structured), id])
      })
      ids.push(id)
    }
  }
  return ids
}
