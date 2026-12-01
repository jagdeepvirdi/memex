import { describe, it, expect, vi } from 'vitest'
import AdmZip from 'adm-zip'

vi.mock('../db/client', () => ({ pool: { query: vi.fn() } }))

import { stripNotionId, splitProperties, cleanNotionLinks, parseNotionPage, readNotionUpload, FROM_NOTION_TAG } from './notionImport'

// Synthetic export: invented pages. Ids are made-up 32-character hex strings.
const ID1 = '3f2a9c0e1b7d4c5a8e6f0a1b2c3d4e5f'
const ID2 = '0a1b2c3d4e5f60718293a4b5c6d7e8f9'
const ID3 = 'aaaabbbbccccddddeeeeffff00001111'
const ID4 = '11112222333344445555666677778888'

const zipOf = (files: Record<string, string>) => {
  const z = new AdmZip()
  for (const [name, text] of Object.entries(files)) z.addFile(name, Buffer.from(text, 'utf8'))
  return z.toBuffer()
}

describe('stripNotionId', () => {
  it('removes the 32-character id and nothing else', () => {
    expect(stripNotionId(`Trip plan ${ID1}`)).toBe('Trip plan')
    expect(stripNotionId('Plain name')).toBe('Plain name')
    expect(stripNotionId('Version 2 of the plan')).toBe('Version 2 of the plan')
  })
})

describe('splitProperties', () => {
  it('reads the Key: value lines at the top of a database row', () => {
    const r = splitProperties('Tags: dinner, quick\nCreated: December 1, 2025 10:00 AM\n\nBody text here.')
    expect(r.props).toEqual([['Tags', 'dinner, quick'], ['Created', 'December 1, 2025 10:00 AM']])
    expect(r.rest.trim()).toBe('Body text here.')
  })
  it('reads nothing when the first paragraph is ordinary text', () => {
    const body = 'This is a normal paragraph.\n\nSecond one.'
    expect(splitProperties(body)).toEqual({ props: [], rest: body })
  })
})

describe('cleanNotionLinks', () => {
  it('keeps the words of a link to another page, drops local pictures, keeps web links', () => {
    const md = `See [Packing list](Packing%20list%20${ID2}.md) and [the site](https://example.com/x).\n\n![image.png](Trip/image.png)\n![A diagram of the route](Trip/route.png)`
    expect(cleanNotionLinks(md)).toBe('See Packing list and [the site](https://example.com/x).\n\n\nA diagram of the route')
  })
})

describe('parseNotionPage', () => {
  it('takes the title from the heading, removes it from the body and tags the page from-notion and with its parent page', () => {
    const n = parseNotionPage(`Export/Trips ${ID3}/Lisbon ${ID1}.md`, '# Lisbon\n\nBook the tram ticket.\n', false)
    expect(n.title).toBe('Lisbon')
    expect(n.body).toBe('Book the tram ticket.')
    expect(n.tags).toEqual([FROM_NOTION_TAG, 'trips'])
    expect(n.path).toBe('Export/Trips/Lisbon.md')
  })

  it('without a heading the title is the file name without the id', () => {
    expect(parseNotionPage(`Shopping list ${ID1}.md`, 'Milk and eggs', false).title).toBe('Shopping list')
  })

  it('in a database, Tags and Created become tags and the date, other properties stay as text', () => {
    const raw = '# Soup\n\nTags: dinner, Quick\nStatus: Done\nCreated: December 1, 2025 10:00 AM\n\nSimmer for an hour.'
    const n = parseNotionPage(`Export/Recipes ${ID3}/Soup ${ID1}.md`, raw, true)
    expect(n.tags).toEqual([FROM_NOTION_TAG, 'dinner', 'quick', 'recipes'])
    expect(n.createdAt?.getFullYear()).toBe(2025)
    expect(n.body).toBe('Status: Done\n\nSimmer for an hour.')
  })

  it('outside a database a first line like "Note: x" is left alone', () => {
    const n = parseNotionPage(`Page ${ID1}.md`, '# Page\n\nNote: remember this\n\nmore', false)
    expect(n.body).toBe('Note: remember this\n\nmore')
  })
})

describe('readNotionUpload', () => {
  const EXPORT = {
    [`Export/Recipes ${ID3}.csv`]: 'Name,Tags\nSoup,dinner\n',
    [`Export/Recipes ${ID3}_all.csv`]: 'Name,Tags\nSoup,dinner\n',
    [`Export/Recipes ${ID3}/Soup ${ID1}.md`]: '# Soup\n\nTags: dinner\n\nSimmer for an hour. See [Bread](Bread%20' + ID2 + '.md).',
    [`Export/Recipes ${ID3}/Bread ${ID2}.md`]: '# Bread\n\nTags: baking\n\nBake it.',
    [`Export/Notes ${ID4}.md`]: '# Notes\n\nNote: not a property\n\nplain page',
    [`Export/Notes ${ID4}/photo.png`]: 'binary',
    'Export/.hidden/secret.md': '# Secret\n\nno',
  }

  it('reads pages from the ZIP, treats a folder with a matching csv as a database, skips tables, pictures and hidden folders', () => {
    const r = readNotionUpload(zipOf(EXPORT), 'Export.zip')
    expect(r.notes.map((n) => n.title).sort()).toEqual(['Bread', 'Notes', 'Soup'])
    const soup = r.notes.find((n) => n.title === 'Soup')!
    expect(soup.tags).toEqual([FROM_NOTION_TAG, 'dinner', 'recipes'])
    expect(soup.body).toBe('Simmer for an hour. See Bread.')
    expect(r.notes.find((n) => n.title === 'Notes')!.body).toBe('Note: not a property\n\nplain page')
    expect(r.skipped.map((s) => s.reason).sort()).toEqual(['database-table', 'database-table', 'hidden-folder', 'not-a-page'])
  })

  it('opens a ZIP inside the ZIP (Notion splits big exports)', () => {
    const inner = zipOf({ [`Export/Soup ${ID1}.md`]: '# Soup\n\nSimmer.' })
    const outer = new AdmZip()
    outer.addFile('Export-Part-1.zip', inner)
    expect(readNotionUpload(outer.toBuffer(), 'Export.zip').notes.map((n) => n.title)).toEqual(['Soup'])
  })

  it('reads one exported page', () => {
    const r = readNotionUpload(Buffer.from('# Solo\n\nOne page.'), `Solo ${ID1}.md`)
    expect(r.notes[0]).toMatchObject({ title: 'Solo', body: 'One page.' })
  })

  it('refuses something that is not a ZIP with a readable message', () => {
    expect(() => readNotionUpload(Buffer.from('not a zip'), 'export.zip')).toThrow(/Markdown & CSV/)
  })
})
