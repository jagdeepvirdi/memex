import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest'
import request from 'supertest'
import jwt from 'jsonwebtoken'
import { app } from '../index'
import { pool } from '../db/client'
import { isMcpRoute } from '../lib/mcpScope'

vi.mock('../db/client', () => ({ pool: { query: vi.fn(), connect: vi.fn() } }))
vi.mock('../services/embeddingService', async (orig) => ({ ...(await orig<typeof import('../services/embeddingService')>()), embedAndStoreItem: vi.fn() }))

let AUTH = ''
beforeAll(() => {
  const secret = process.env.JWT_SECRET || 'memex-default-secret'
  AUTH = `Bearer ${jwt.sign({ userId: 'u1', email: 't@t.com' }, secret)}`
})

const ID = '3f2b8c1e-0000-4000-8000-000000000001'
const REV = '3f2b8c1e-0000-4000-8000-0000000000aa'
function client(queries: Array<{ rows: unknown[] } | null>) {
  let i = 0
  const c = { query: vi.fn().mockImplementation(() => Promise.resolve(queries[i++] ?? { rows: [] })), release: vi.fn() }
  vi.mocked(pool.connect).mockResolvedValue(c as never)
  return c
}
const ITEM_ROW = {
  id: ID, title: 'Now', type: 'note', content: 'c', structured: {}, source: 'manual', source_url: null, encrypted: false,
  reviewed: true, created_at: new Date(), updated_at: new Date(), categories: [], tags: [],
}
beforeEach(() => vi.resetAllMocks())

describe('GET /api/items/:id/history', () => {
  it('needs a login and is not an MCP route', async () => {
    expect((await request(app).get(`/api/items/${ID}/history`)).status).toBe(401)
    expect(isMcpRoute('GET', `/api/items/${ID}/history`)).toBe(false)
    expect(isMcpRoute('POST', `/api/items/${ID}/history/${REV}/restore`)).toBe(false)
  })

  it('lists revisions newest first in the client shape', async () => {
    client([{ rows: [{ id: REV, item_id: ID, created_at: new Date('2026-12-01T10:00:00Z'), actor: 'ai:gemini:x', changed_fields: ['title'], before: { title: 'Old' } }] }])
    const res = await request(app).get(`/api/items/${ID}/history`).set('Authorization', AUTH)
    expect(res.status).toBe(200)
    expect(res.body[0]).toEqual({ id: REV, itemId: ID, createdAt: '2026-12-01T10:00:00.000Z', actor: 'ai:gemini:x', changedFields: ['title'], before: { title: 'Old' } })
  })

  it('rejects a malformed id', async () => {
    expect((await request(app).get('/api/items/nope/history').set('Authorization', AUTH)).status).toBe(400)
  })
})

describe('POST /api/items/:id/history/:revId/restore', () => {
  const post = () => request(app).post(`/api/items/${ID}/history/${REV}/restore`).set('Authorization', AUTH)

  it('404s an unknown item or revision', async () => {
    client([null, { rows: [] }]) // BEGIN, fetchItem -> none
    expect((await post()).status).toBe(404)
    const c = client([null, { rows: [ITEM_ROW] }, { rows: [] }]) // BEGIN, item, revision lookup -> none
    expect((await post()).status).toBe(404)
    expect(c.query.mock.calls.some((x) => String(x[0]) === 'ROLLBACK')).toBe(true)
  })

  it('refuses an encrypted item', async () => {
    client([null, { rows: [{ ...ITEM_ROW, encrypted: true }] }])
    const res = await post()
    expect(res.status).toBe(409)
    expect(res.body.error).toMatch(/encrypted/)
  })
})
