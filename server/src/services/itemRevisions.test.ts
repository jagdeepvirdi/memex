import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../db/client', () => ({ pool: { query: vi.fn() } }))
vi.mock('../lib/logger', () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }))
const h = vi.hoisted(() => ({ fetchItem: vi.fn() }))
vi.mock('../db/helpers', () => ({ fetchItem: h.fetchItem, setItemCategories: vi.fn(), setItemTags: vi.fn() }))
vi.mock('./entityService', () => ({ extractAndLinkEntities: vi.fn() }))

import { changedFields, revisionSkipped, trackRevision, aiActor, KEEP_REVISIONS } from './itemRevisions'

const ITEM = { id: 'i1', title: 'Old', type: 'note', content: 'text', structured: { a: 1 }, categories: ['Food'], tags: ['x'], encrypted: false }
const client = () => ({ query: vi.fn().mockResolvedValue({ rows: [] }) })
const sqls = (c: ReturnType<typeof client>) => c.query.mock.calls.map((x) => String(x[0]))

beforeEach(() => vi.resetAllMocks())

describe('changedFields', () => {
  it('lists only the tracked fields that differ', () => {
    expect(changedFields(ITEM as never, { ...ITEM, title: 'New', tags: ['x', 'y'] } as never)).toEqual(['title', 'tags'])
    expect(changedFields(ITEM as never, { ...ITEM, reviewed: true } as never)).toEqual([])
  })
})

describe('revisionSkipped', () => {
  it('skips encrypted and password items and a missing item', () => {
    expect(revisionSkipped({ encrypted: true, type: 'note' })).toBe(true)
    expect(revisionSkipped({ encrypted: false, type: 'password' })).toBe(true)
    expect(revisionSkipped(null)).toBe(true)
    expect(revisionSkipped({ encrypted: false, type: 'note' })).toBe(false)
  })
})

describe('trackRevision', () => {
  it('stores the BEFORE values of the changed fields with the actor, and prunes to the last 20', async () => {
    h.fetchItem.mockResolvedValueOnce(ITEM).mockResolvedValueOnce({ ...ITEM, title: 'New' })
    const c = client()
    const work = vi.fn().mockResolvedValue('done')
    expect(await trackRevision(c as never, 'i1', aiActor('gemini:x'), work)).toBe('done')
    const insert = c.query.mock.calls.find((x) => /INSERT INTO item_revisions/.test(String(x[0])))!
    expect(insert[1]).toEqual(['i1', 'ai:gemini:x', ['title'], JSON.stringify({ title: 'Old' })])
    expect(sqls(c).some((s) => /DELETE FROM item_revisions/.test(s) && s.includes(`LIMIT ${KEEP_REVISIONS}`))).toBe(true)
  })

  it('writes nothing when nothing tracked changed', async () => {
    h.fetchItem.mockResolvedValue(ITEM)
    const c = client()
    await trackRevision(c as never, 'i1', 'user', async () => undefined)
    expect(sqls(c).some((s) => /item_revisions/.test(s))).toBe(false)
  })

  it('never records an encrypted item', async () => {
    h.fetchItem.mockResolvedValueOnce({ ...ITEM, encrypted: true }).mockResolvedValueOnce({ ...ITEM, encrypted: true, title: 'New' })
    const c = client()
    await trackRevision(c as never, 'i1', 'user', async () => undefined)
    expect(c.query).not.toHaveBeenCalled()
  })

  it('skips the first classification of an unclassified import when asked to', async () => {
    h.fetchItem.mockResolvedValueOnce({ ...ITEM, structured: {} }).mockResolvedValueOnce({ ...ITEM, title: 'New' })
    const c = client()
    await trackRevision(c as never, 'i1', 'ai:x', async () => undefined, { skipIfUnclassified: true })
    expect(sqls(c).some((s) => /item_revisions/.test(s))).toBe(false)
  })

  it('a failing history write is rolled back to its savepoint and never fails the real change', async () => {
    h.fetchItem.mockResolvedValueOnce(ITEM).mockResolvedValueOnce({ ...ITEM, title: 'New' })
    const c = client()
    c.query.mockImplementation(async (sql: string) => {
      if (/INSERT INTO item_revisions/.test(sql)) throw new Error('no table')
      return { rows: [] }
    })
    const work = vi.fn().mockResolvedValue('ok')
    expect(await trackRevision(c as never, 'i1', 'user', work)).toBe('ok')
    expect(sqls(c)).toContain('ROLLBACK TO SAVEPOINT item_revision')
  })

  it('propagates an error from the real change (so the caller rolls back)', async () => {
    h.fetchItem.mockResolvedValue(ITEM)
    await expect(trackRevision(client() as never, 'i1', 'user', async () => { throw new Error('boom') })).rejects.toThrow('boom')
  })
})
