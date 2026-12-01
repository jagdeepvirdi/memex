import { describe, it, expect, vi } from 'vitest'
import type { PoolClient } from 'pg'

vi.mock('../db/client', () => ({ pool: { query: vi.fn() } }))

import {
  parseClippings, splitTitleLine, dedupeClips, planKindle, saveKindle, kindleContent, bookKey, readKindleUpload,
  MAX_KINDLE_BOOKS, MAX_CLIP_CHARS, type Clip, type ParsedBook,
} from './kindleImport'

// Synthetic clippings: invented books and quotes.
const SEP = '=========='
const FILE = [
  '﻿The Garden Year (Mira Test)',
  '- Your Highlight on page 12 | Location 123-125 | Added on Monday, 3 March 2025 10:15:30 AM',
  '',
  'Plant the beans after the last frost.',
  SEP,
  'The Garden Year (Mira Test)',
  '- Your Note on page 12 | Location 125 | Added on Monday, 3 March 2025 10:16:00 AM',
  '',
  'Try this on the north bed',
  SEP,
  'The Garden Year (Mira Test)',
  '- Your Bookmark on page 30 | Location 400 | Added on Tuesday, 4 March 2025 9:00:00 AM',
  '',
  SEP,
  'Slow Rivers (Omar Sample; Jun Example)',
  '- Your Highlight at location 80-81 | Added on Friday, 7 March 2025 8:00:00 PM',
  '',
  'Water remembers the shape of the land.',
  SEP,
].join('\r\n')

describe('splitTitleLine', () => {
  it('splits the last bracket as the author', () => {
    expect(splitTitleLine('Dune (Frank Herbert)')).toEqual({ title: 'Dune', author: 'Frank Herbert' })
    expect(splitTitleLine('Slow Rivers (Omar Sample; Jun Example)')).toEqual({ title: 'Slow Rivers', author: 'Omar Sample; Jun Example' })
    expect(splitTitleLine('Big Book (Deluxe Edition) (Ann Writer)')).toEqual({ title: 'Big Book (Deluxe Edition)', author: 'Ann Writer' })
  })
  it('keeps a bracket that is part of the title, and a title with no author', () => {
    expect(splitTitleLine('Cooking Basics (2nd Edition)')).toEqual({ title: 'Cooking Basics (2nd Edition)' })
    expect(splitTitleLine('Just A Title')).toEqual({ title: 'Just A Title' })
  })
})

describe('parseClippings', () => {
  it('reads highlights and notes grouped by book, ignores bookmarks, handles a BOM and Windows line ends', () => {
    const r = parseClippings(FILE)
    expect(r.books.map((b) => b.title)).toEqual(['The Garden Year', 'Slow Rivers'])
    expect(r.ignored).toBe(1)
    const garden = r.books[0]
    expect(garden.author).toBe('Mira Test')
    expect(garden.clips).toEqual([
      expect.objectContaining({ kind: 'highlight', text: 'Plant the beans after the last frost.', page: '12', location: '123-125' }),
      expect.objectContaining({ kind: 'note', text: 'Try this on the north bed', location: '125' }),
    ])
    expect(garden.clips[0].addedAt).toMatch(/^2025-03-0[23]T/)
    expect(r.books[1].clips[0]).toMatchObject({ kind: 'highlight', location: '80-81', page: undefined })
  })

  it('keeps the longest of an edited highlight (Kindle writes a new clipping each time)', () => {
    const file = [
      'Slow Rivers (Omar Sample)', '- Your Highlight on Location 80-81 | Added on Friday, 7 March 2025 8:00:00 PM', '', 'Water remembers', SEP,
      'Slow Rivers (Omar Sample)', '- Your Highlight on Location 80-82 | Added on Friday, 7 March 2025 8:05:00 PM', '', 'Water remembers the shape of the land.', SEP,
    ].join('\n')
    const r = parseClippings(file)
    expect(r.books[0].clips).toHaveLength(1)
    expect(r.books[0].clips[0].text).toBe('Water remembers the shape of the land.')
    expect(r.dropped).toBe(1)
  })

  it('orders clips by location and skips the "clipping limit" placeholder and over-long highlights', () => {
    const file = [
      'B (A)', '- Your Highlight on Location 300 | Added on Friday, 7 March 2025 8:00:00 PM', '', 'second', SEP,
      'B (A)', '- Your Highlight on Location 10 | Added on Friday, 7 March 2025 8:00:00 PM', '', 'first', SEP,
      'B (A)', '- Your Highlight on Location 50 | Added on Friday, 7 March 2025 8:00:00 PM', '', '<You have reached the clipping limit for this item>', SEP,
      'B (A)', '- Your Highlight on Location 60 | Added on Friday, 7 March 2025 8:00:00 PM', '', 'x'.repeat(MAX_CLIP_CHARS + 1), SEP,
    ].join('\n')
    const r = parseClippings(file)
    expect(r.books[0].clips.map((c) => c.text)).toEqual(['first', 'second'])
    expect(r.ignored).toBe(1)
    expect(r.dropped).toBe(1)
  })

  it('refuses a file that is empty or not a clippings file, with a readable reason', () => {
    expect(() => parseClippings('')).toThrow(/empty/i)
    expect(() => parseClippings('hello\nworld\n==========\nmore text')).toThrow(/English Kindle/)
    expect(() => parseClippings('Livre (Auteur)\n- Votre surlignement à la page 3\n\ntexte\n==========')).toThrow(/English Kindle/)
  })

  it('a date it cannot read is left out, not invented', () => {
    const file = ['B (A)', '- Your Highlight on Location 1 | Added on Someday soon', '', 'text', SEP].join('\n')
    expect(parseClippings(file).books[0].clips[0].addedAt).toBeUndefined()
  })

  it('readKindleUpload reads a Buffer', () => {
    expect(readKindleUpload(Buffer.from(FILE)).books).toHaveLength(2)
  })
})

describe('dedupeClips', () => {
  it('drops an exact repeat of a note and of a highlight', () => {
    const a: Clip = { kind: 'highlight', text: 'Same line', location: '5' }
    const n: Clip = { kind: 'note', text: 'Remember' }
    const r = dedupeClips([a, { ...a }, n, { ...n }])
    expect(r.clips).toHaveLength(2)
    expect(r.dropped).toBe(2)
  })
})

// ── planning ─────────────────────────────────────────────────────────────────

const book = (title: string, texts: string[], author = 'A. Writer'): ParsedBook => ({
  title, author, key: bookKey(title, author), clips: texts.map((text, i) => ({ kind: 'highlight' as const, text, location: String(i + 1) })),
})

describe('planKindle', () => {
  it('a new book is new, a known book with new highlights is an update, a known book with none is skipped', async () => {
    const known = new Map([[bookKey('Old', 'A. Writer'), { id: 'i1', clips: [{ kind: 'highlight' as const, text: 'one' }] }],
                           [bookKey('Same', 'A. Writer'), { id: 'i2', clips: [{ kind: 'highlight' as const, text: 'x' }] }]])
    const plan = await planKindle(
      [book('Fresh', ['a', 'b']), book('Old', ['one', 'two']), book('Same', ['X'])],
      { findExisting: async (key) => known.get(key) ?? null },
    )
    expect(plan.map((p) => p.status)).toEqual(['new', 'update', 'skipped'])
    expect(plan[0].added).toHaveLength(2)
    expect(plan[1].added.map((c) => c.text)).toEqual(['two'])
    expect(plan[1].existingId).toBe('i1')
    expect(plan[2].reason).toBe('already-saved')
  })

  it('stops at the book limit', async () => {
    const many = Array.from({ length: MAX_KINDLE_BOOKS + 2 }, (_, i) => book(`Book ${i}`, ['t']))
    const plan = await planKindle(many, { findExisting: async () => null })
    expect(plan.filter((p) => p.status === 'new')).toHaveLength(MAX_KINDLE_BOOKS)
    expect(plan.filter((p) => p.reason === 'limit-reached')).toHaveLength(2)
  })
})

// ── saving ───────────────────────────────────────────────────────────────────

function fakeClient(existing?: { content: string; structured: Record<string, unknown> }) {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const client = {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      queries.push({ sql, params })
      if (/INSERT INTO items/.test(sql)) return { rows: [{ id: 'new-1' }] }
      if (/FOR UPDATE/.test(sql)) return { rows: existing ? [existing] : [] }
      return { rows: [] }
    }),
  }
  return { client: client as unknown as PoolClient, queries }
}

describe('saveKindle', () => {
  const deps = () => ({ setTags: vi.fn().mockResolvedValue(undefined), setCategories: vi.fn().mockResolvedValue(undefined) })

  it('creates a book item with the highlights, a from-kindle tag and Media > Books', async () => {
    const { client, queries } = fakeClient()
    const d = deps()
    const [b] = await planKindle([book('Slow Rivers', ['Water remembers.', 'Mud keeps time.'])], { findExisting: async () => null })
    const ids = await saveKindle(client, [b], d)
    expect(ids).toEqual(['new-1'])
    const insert = queries.find((q) => /INSERT INTO items/.test(q.sql))!
    expect(insert.sql).toMatch(/'book'/)
    expect(insert.params![1]).toContain('Highlights from Slow Rivers by A. Writer')
    expect(insert.params![1]).toContain('- Water remembers. (loc. 1)')
    const structured = JSON.parse(insert.params![2] as string)
    expect(structured.author).toBe('A. Writer')
    expect(structured.highlights).toEqual(['Water remembers.', 'Mud keeps time.'])
    expect(structured.kindle.key).toBe(bookKey('Slow Rivers', 'A. Writer'))
    expect(d.setTags).toHaveBeenCalledWith(client, 'new-1', ['from-kindle'])
    expect(d.setCategories).toHaveBeenCalledWith(client, 'new-1', ['Media', 'Books'])
  })

  it('an update appends only the new highlights and keeps whatever the user wrote', async () => {
    const existing = {
      content: 'Highlights from Old by A. Writer\n\n- one (loc. 1)\n\nMy own thoughts: great book.',
      structured: { author: 'A. Writer', kindle: { key: bookKey('Old', 'A. Writer'), clips: [{ kind: 'highlight', text: 'one', location: '1' }] } },
    }
    const { client, queries } = fakeClient(existing)
    const [b] = await planKindle([book('Old', ['one', 'two'])], {
      findExisting: async () => ({ id: 'i1', clips: [{ kind: 'highlight', text: 'one' }] }),
    })
    const ids = await saveKindle(client, [b], deps())
    expect(ids).toEqual(['i1'])
    const update = queries.find((q) => /UPDATE items SET content/.test(q.sql))!
    expect(update.params![0]).toContain('My own thoughts: great book.')
    expect(update.params![0]).toMatch(/- two \(loc\. 2\)$/)
    const structured = JSON.parse(update.params![1] as string)
    expect(structured.kindle.clips.map((c: Clip) => c.text)).toEqual(['one', 'two'])
    expect(structured.highlights).toEqual(['one', 'two'])
  })
})

describe('kindleContent', () => {
  it('labels notes and shows page and location', () => {
    const text = kindleContent('T', undefined, [
      { kind: 'highlight', text: 'a', page: '3', location: '10-11' },
      { kind: 'note', text: 'mine' },
    ])
    expect(text).toBe('Highlights from T\n\n- a (p. 3, loc. 10-11)\n- My note: mine')
  })
})
