import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest'
import request from 'supertest'
import jwt from 'jsonwebtoken'
import { app } from '../index'
import { pool } from '../db/client'
import { isMcpRoute } from '../lib/mcpScope'
import { questionKey } from '../services/gapService'

vi.mock('../db/client', () => ({ pool: { query: vi.fn(), connect: vi.fn() } }))
vi.mock('../services/ragService', async (orig) => ({
  ...(await orig<typeof import('../services/ragService')>()),
  askKnowledge: vi.fn(),
}))

import { askKnowledge } from '../services/ragService'

let AUTH = ''
beforeAll(() => {
  const secret = process.env.JWT_SECRET || 'memex-default-secret'
  AUTH = `Bearer ${jwt.sign({ userId: 'u1', email: 't@t.com' }, secret)}`
})
beforeEach(() => vi.resetAllMocks())

const ID = '3f2b8c1e-0000-4000-8000-000000000001'
const ROW = {
  id: ID, question: 'What is the wifi code?', reason: 'no_sources', status: 'open', times_asked: 2,
  first_asked_at: new Date('2026-12-01T10:00:00Z'), last_asked_at: new Date('2026-12-02T10:00:00Z'), answered_by_item_id: null,
}

describe('questionKey', () => {
  it('treats the same question in any spelling as one', () => {
    expect(questionKey('  What is the WiFi code?? ')).toBe('what is the wifi code')
    expect(questionKey('what is the wifi code')).toBe(questionKey('What is the wifi-code?'))
    expect(questionKey('???')).toBe('')
  })
})

describe('/api/gaps', () => {
  it('needs a login, and is not reachable with an MCP key', async () => {
    expect((await request(app).get('/api/gaps')).status).toBe(401)
    expect(isMcpRoute('GET', '/api/gaps')).toBe(false)
    expect(isMcpRoute('PUT', `/api/gaps/${ID}`)).toBe(false)
  })

  it('lists open and maybe-answered gaps by default, in the client shape', async () => {
    vi.mocked(pool.query).mockResolvedValueOnce({ rows: [ROW] } as never)
    const res = await request(app).get('/api/gaps').set('Authorization', AUTH)
    expect(res.status).toBe(200)
    expect(res.body[0]).toMatchObject({ id: ID, question: 'What is the wifi code?', timesAsked: 2, status: 'open', answeredByItemId: null })
    expect(vi.mocked(pool.query).mock.calls[0][1]).toEqual([['open', 'maybe_answered']])
  })

  it('rejects an unknown status filter', async () => {
    expect((await request(app).get('/api/gaps?status=nope').set('Authorization', AUTH)).status).toBe(400)
  })

  it('dismisses a gap, validates the body, and 404s an unknown id', async () => {
    vi.mocked(pool.query).mockResolvedValueOnce({ rows: [{ ...ROW, status: 'dismissed' }] } as never)
    const ok = await request(app).put(`/api/gaps/${ID}`).set('Authorization', AUTH).send({ status: 'dismissed' })
    expect(ok.status).toBe(200)
    expect(ok.body.status).toBe('dismissed')

    expect((await request(app).put(`/api/gaps/${ID}`).set('Authorization', AUTH).send({ status: 'weird' })).status).toBe(400)
    expect((await request(app).put('/api/gaps/not-an-id').set('Authorization', AUTH).send({ status: 'open' })).status).toBe(400)

    vi.mocked(pool.query).mockResolvedValueOnce({ rows: [] } as never)
    expect((await request(app).put(`/api/gaps/${ID}`).set('Authorization', AUTH).send({ status: 'open' })).status).toBe(404)
  })

  it('deletes a gap', async () => {
    vi.mocked(pool.query).mockResolvedValueOnce({ rowCount: 1, rows: [] } as never)
    expect((await request(app).delete(`/api/gaps/${ID}`).set('Authorization', AUTH)).status).toBe(204)
    vi.mocked(pool.query).mockResolvedValueOnce({ rowCount: 0, rows: [] } as never)
    expect((await request(app).delete(`/api/gaps/${ID}`).set('Authorization', AUTH)).status).toBe(404)
  })
})

describe('POST /api/search/ask records what it could not answer', () => {
  const ask = () => request(app).post('/api/search/ask').set('Authorization', AUTH).send({ question: 'What is the wifi code?' })

  it('records a gap (no_sources) and returns its id', async () => {
    vi.mocked(askKnowledge).mockResolvedValue({ answer: 'none', sources: [], semantic: true, known: false })
    vi.mocked(pool.query).mockResolvedValueOnce({ rows: [{ id: ID }] } as never)
    const res = await ask()
    expect(res.status).toBe(200)
    expect(res.body.gapId).toBe(ID)
    const [sql, params] = vi.mocked(pool.query).mock.calls[0] as unknown as [string, unknown[]]
    expect(sql).toMatch(/INSERT INTO ask_gaps/)
    expect(params).toEqual(['What is the wifi code?', 'what is the wifi code', 'no_sources'])
  })

  it('records model_unknown when notes were found but the model said it does not know', async () => {
    vi.mocked(askKnowledge).mockResolvedValue({ answer: "I don't know.", sources: [{ id: 'a' } as never], semantic: true, known: false })
    vi.mocked(pool.query).mockResolvedValueOnce({ rows: [{ id: ID }] } as never)
    await ask()
    expect((vi.mocked(pool.query).mock.calls[0][1] as unknown[])[2]).toBe('model_unknown')
  })

  it('records nothing for an answered question', async () => {
    vi.mocked(askKnowledge).mockResolvedValue({ answer: 'Daily [1].', sources: [{ id: 'a' } as never], semantic: true, known: true })
    const res = await ask()
    expect(res.status).toBe(200)
    expect(res.body.gapId).toBeUndefined()
    expect(pool.query).not.toHaveBeenCalled()
  })

  it('still answers when the gaps table is broken (failure-soft)', async () => {
    vi.mocked(askKnowledge).mockResolvedValue({ answer: 'none', sources: [], semantic: true, known: false })
    vi.mocked(pool.query).mockRejectedValueOnce(new Error('relation "ask_gaps" does not exist'))
    const res = await ask()
    expect(res.status).toBe(200)
    expect(res.body.answer).toBe('none')
    expect(res.body.gapId).toBeUndefined()
  })
})
