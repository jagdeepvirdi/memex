import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../db/client', () => ({ pool: { query: vi.fn() } }))
vi.mock('./topicPage', async (orig) => ({ ...(await orig<typeof import('./topicPage')>()), selectCandidates: vi.fn() }))

import { selectCandidates } from './topicPage'
import { topicPageStatus, readTopicPage, type StoredTopicPage } from './topicPageStatus'

const T0 = '2026-12-01T10:00:00.000Z'
const LATER = '2026-12-02T10:00:00.000Z'
const note = (id: string, updatedAt: string, over: Record<string, unknown> = {}) => ({ id, title: id, updatedAt, categories: ['Food'], tags: [], type: 'note', encrypted: false, ...over })
const page = (over: Partial<StoredTopicPage> = {}): StoredTopicPage => ({
  scopeKey: 'tag:thai', scope: { kind: 'tag', name: 'thai' },
  sources: [{ id: 'a', title: 'a', updatedAt: T0 }, { id: 'b', title: 'b', updatedAt: T0 }],
  generatedAt: '2026-12-01T12:00:00.000Z', ...over,
})
const candidates = (...c: unknown[]) => vi.mocked(selectCandidates).mockResolvedValue(c as never)

beforeEach(() => vi.resetAllMocks())

describe('topicPageStatus', () => {
  it('is fresh when nothing behind or in the topic changed', async () => {
    candidates(note('a', T0), note('b', T0), note('c', '2026-11-20T00:00:00.000Z'))
    expect(await topicPageStatus(page())).toEqual({ stale: false, changed: 0, removed: 0, added: 0 })
  })

  it('a note behind the page was edited', async () => {
    candidates(note('a', LATER), note('b', T0))
    expect(await topicPageStatus(page())).toEqual({ stale: true, changed: 1, removed: 0, added: 0 })
  })

  it('a note behind the page is gone from the topic (deleted, moved, encrypted)', async () => {
    candidates(note('a', T0))
    expect(await topicPageStatus(page())).toEqual({ stale: true, changed: 0, removed: 1, added: 0 })
  })

  it('a new or newly edited note in the topic counts, an old one outside the page does not', async () => {
    candidates(note('a', T0), note('b', T0), note('new', LATER), note('old-extra', '2026-11-01T00:00:00.000Z'))
    expect(await topicPageStatus(page())).toEqual({ stale: true, changed: 0, removed: 0, added: 1 })
  })

  it('after a cloud run, a new private note does not make the page look stale; a new ordinary one does', async () => {
    const p = page({ leftOut: 2 })
    candidates(note('a', T0), note('b', T0), note('secret', LATER, { categories: ['Personal'] }))
    expect((await topicPageStatus(p)).stale).toBe(false)
    candidates(note('a', T0), note('b', T0), note('secret', LATER, { categories: ['Personal'] }), note('fresh', LATER))
    expect(await topicPageStatus(p)).toMatchObject({ stale: true, added: 1 })
  })

  it('without a cloud run a new private note does count (the page was built locally and saw them)', async () => {
    candidates(note('a', T0), note('b', T0), note('secret', LATER, { categories: ['Personal'] }))
    expect(await topicPageStatus(page())).toMatchObject({ stale: true, added: 1 })
  })
})

describe('readTopicPage', () => {
  it('reads a stored page and rejects anything else', () => {
    expect(readTopicPage({ topicPage: page() })?.scopeKey).toBe('tag:thai')
    expect(readTopicPage({})).toBeNull()
    expect(readTopicPage(null)).toBeNull()
    expect(readTopicPage({ topicPage: { scopeKey: 'x' } })).toBeNull()
  })
})
