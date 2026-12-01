// Import a Notion export ("Export > Markdown & CSV", a ZIP) into Memex.
//
// This only READS the export: it turns each page into the same ParsedNote the Markdown import uses, so planning (duplicates,
// limits) and saving are shared with markdownImport.ts, and classification afterwards is the normal background job under the
// usual provider and privacy settings. Nothing is fetched or sent anywhere here. What it cleans up that a plain Markdown import
// would not: the 32-character ids Notion adds to every file and folder name, links between pages (kept as plain text because the
// target file names are gone), local image references (the pictures are not imported), and the property lines at the top of a
// database row (Tags and Created become tags and the date; the rest stay as text).
import AdmZip from 'adm-zip'
import { MAX_MARKDOWN_ENTRIES, MAX_TOTAL_BYTES, type ParsedNote } from './markdownImport.js'

export { MAX_MARKDOWN_ENTRIES as MAX_NOTION_ENTRIES }
export const FROM_NOTION_TAG = 'from-notion'
const MAX_TAGS = 12
const MAX_NESTED_DEPTH = 2
const NOTE_EXT = /\.(md|markdown)$/i
const NOTION_ID = /\s[0-9a-f]{32}$/i

export type NotionSkipReason = 'database-table' | 'hidden-folder' | 'not-a-page'

export interface NotionReadResult {
  notes: ParsedNote[]
  /** Files that were seen but not imported as pages (database tables, pictures, attachments...). */
  skipped: { path: string; reason: NotionSkipReason }[]
}

// ── Names ─────────────────────────────────────────────────────────────────────

function decode(s: string): string {
  try { return decodeURIComponent(s) } catch { return s }
}

/** "Trip plan 3f2a9c0e1b7d4c5a8e6f0a1b2c3d4e5f" -> "Trip plan" */
export function stripNotionId(name: string): string {
  return name.replace(NOTION_ID, '').trim()
}

function stemOf(file: string): string {
  return stripNotionId(file.replace(/\.[^.]+$/, ''))
}

/** Folder and file names with the ids removed, for display and for matching a database to its row pages. */
function cleanSegments(path: string): string[] {
  const parts = path.replace(/\\/g, '/').split('/').filter(Boolean)
  return parts.map((p, i) => (i === parts.length - 1 ? p : stripNotionId(p)))
}

// ── Properties and links ──────────────────────────────────────────────────────

const TAG_KEYS = new Set(['tags', 'tag', 'labels', 'label', 'category', 'categories', 'topic', 'topics'])
const CREATED_KEYS = new Set(['created', 'created time', 'created at', 'date'])

const cleanTag = (raw: string) => raw.trim().replace(/^#+/, '').replace(/^["']|["']$/g, '').trim().toLowerCase().slice(0, 40)

/**
 * A database row starts with "Key: value" lines straight after the title. Only read them as properties when the page belongs to
 * a database (otherwise a normal page that happens to open with "Note: ..." would lose that line).
 */
export function splitProperties(body: string): { props: Array<[string, string]>; rest: string } {
  const lines = body.split('\n')
  let i = 0
  while (i < lines.length && lines[i].trim() === '') i++
  const props: Array<[string, string]> = []
  let j = i
  while (j < lines.length && lines[j].trim() !== '') {
    const m = /^([^:\n]{1,60}):\s*(.*)$/.exec(lines[j])
    if (!m) return { props: [], rest: body }
    props.push([m[1].trim(), m[2].trim()])
    j++
  }
  if (props.length === 0) return { props: [], rest: body }
  return { props, rest: lines.slice(j).join('\n') }
}

const isExternal = (href: string) => /^(https?:|mailto:|tel:)/i.test(href.trim())

/** Links to other exported pages and local pictures point at files that no longer exist here: keep the words, drop the address. */
export function cleanNotionLinks(body: string): string {
  return body
    .replace(/!\[([^\]]*)\]\(([^)]*)\)/g, (m, alt: string, href: string) => (isExternal(href) ? m : alt.trim() && !/\.(png|jpe?g|gif|webp|svg|heic)$/i.test(alt.trim()) ? alt.trim() : ''))
    .replace(/\[([^\]]+)\]\(([^)]*)\)/g, (m, text: string, href: string) => (isExternal(href) ? m : text))
}

function parseDate(raw: string | undefined): Date | undefined {
  if (!raw) return undefined
  const d = new Date(raw.replace(/\s+\(.*\)$/, ''))
  return Number.isNaN(d.getTime()) || d.getFullYear() < 1990 || d > new Date() ? undefined : d
}

// ── One page ──────────────────────────────────────────────────────────────────

export function parseNotionPage(path: string, raw: string, inDatabase: boolean): ParsedNote {
  const text = raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n').trim()
  const segments = cleanSegments(path)
  const file = segments[segments.length - 1] ?? path
  const heading = /^#\s+(.+?)\s*#*\s*(?:\n|$)/.exec(text)
  const title = (heading ? heading[1].trim() : stemOf(decode(file)) || 'Untitled').slice(0, 200)
  let body = heading ? text.slice(heading[0].length) : text

  const tags: string[] = [FROM_NOTION_TAG]
  let createdAt: Date | undefined
  if (inDatabase) {
    const { props, rest } = splitProperties(body)
    if (props.length > 0) {
      const kept: string[] = []
      for (const [key, value] of props) {
        const k = key.toLowerCase()
        if (TAG_KEYS.has(k)) tags.push(...value.split(',').map(cleanTag).filter(Boolean))
        else if (CREATED_KEYS.has(k)) createdAt ??= parseDate(value)
        else if (value) kept.push(`${key}: ${value}`)
      }
      body = `${kept.join('\n')}${kept.length > 0 ? '\n\n' : ''}${rest.trim()}`
    }
  }

  // The page's own folder (its parent page or database) is a useful tag; the export's root folder is not.
  const parent = segments.length >= 3 ? segments[segments.length - 2] : ''
  if (parent) tags.push(cleanTag(decode(parent)))

  const ext = /\.[^.]+$/.exec(file)?.[0] ?? ''
  return {
    path: [...segments.slice(0, -1).map(decode), stemOf(decode(file)) + ext].join('/'),
    title,
    body: cleanNotionLinks(body).replace(/\n{3,}/g, '\n\n').trim(),
    tags: [...new Set(tags.filter(Boolean))].slice(0, MAX_TAGS),
    createdAt,
  }
}

// ── Reading the ZIP ───────────────────────────────────────────────────────────

interface RawFile { path: string; read: () => Buffer }

function collect(zip: AdmZip, depth: number, out: RawFile[], budget: { total: number }): void {
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue
    budget.total += entry.header.size
    if (budget.total > MAX_TOTAL_BYTES) throw new Error('The export is too large once unpacked (over 100 MB). Export fewer pages and try again.')
    const path = entry.entryName.replace(/\\/g, '/')
    // Notion splits a large export into ZIPs inside the ZIP.
    if (/\.zip$/i.test(path) && depth < MAX_NESTED_DEPTH) {
      let inner: AdmZip
      try { inner = new AdmZip(entry.getData()) } catch { continue }
      collect(inner, depth + 1, out, budget)
      continue
    }
    out.push({ path, read: () => entry.getData() })
  }
}

/** Reads a Notion export ZIP, or one exported page (.md). Throws an Error with a readable message when it is neither. */
export function readNotionUpload(buffer: Buffer, filename: string): NotionReadResult {
  if (NOTE_EXT.test(filename) && !/\.zip$/i.test(filename)) {
    return { notes: [parseNotionPage(filename, buffer.toString('utf8'), false)], skipped: [] }
  }
  let zip: AdmZip
  try {
    zip = new AdmZip(buffer)
  } catch {
    throw new Error('That does not look like a ZIP file. In Notion choose Export, format "Markdown & CSV", and pick the downloaded ZIP.')
  }

  const files: RawFile[] = []
  collect(zip, 0, files, { total: 0 })

  // A database is a .csv (or _all.csv) next to a folder of the same name; its row pages open with property lines.
  const databases = new Set<string>()
  for (const f of files) {
    if (!/\.csv$/i.test(f.path)) continue
    const segs = cleanSegments(f.path)
    const last = (segs[segs.length - 1] ?? '').replace(/_all\.csv$/i, '').replace(/\.csv$/i, '')
    databases.add([...segs.slice(0, -1), stripNotionId(last)].join('/'))
  }

  const notes: ParsedNote[] = []
  const skipped: NotionReadResult['skipped'] = []
  for (const f of files) {
    if (f.path.split('/').some((part) => part.startsWith('.') && part !== '.' && part !== '..')) {
      skipped.push({ path: f.path, reason: 'hidden-folder' })
      continue
    }
    if (/\.csv$/i.test(f.path)) { skipped.push({ path: f.path, reason: 'database-table' }); continue }
    if (!NOTE_EXT.test(f.path)) { skipped.push({ path: f.path, reason: 'not-a-page' }); continue }
    const segs = cleanSegments(f.path)
    const inDatabase = databases.has(segs.slice(0, -1).join('/'))
    notes.push(parseNotionPage(f.path, f.read().toString('utf8'), inDatabase))
  }
  return { notes, skipped }
}
