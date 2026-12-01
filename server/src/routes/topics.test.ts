import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest'
import request from 'supertest'
import jwt from 'jsonwebtoken'
import { app } from '../index'
import { isMcpRoute } from '../lib/mcpScope'
import { isCancellableJobKind } from '../services/jobControl'

vi.mock('../db/client', () => ({ pool: { query: vi.fn(), connect: vi.fn() } }))
vi.mock('../services/actionJobs', async (orig) => ({ ...(await orig<typeof import('../services/actionJobs')>()), anotherAiJobRunning: vi.fn() }))
vi.mock('../services/ingestJobs', async (orig) => ({ ...(await orig<typeof import('../services/ingestJobs')>()), createJob: vi.fn(), saveJobDetails: vi.fn() }))
vi.mock('../services/topicPage', async (orig) => ({ ...(await orig<typeof import('../services/topicPage')>()), estimateTopicPage: vi.fn() }))
vi.mock('../services/topicPageJob', () => ({ runTopicPageJob: vi.fn() }))

import { anotherAiJobRunning } from '../services/actionJobs'
import { createJob, saveJobDetails } from '../services/ingestJobs'
import { estimateTopicPage } from '../services/topicPage'
import { runTopicPageJob } from '../services/topicPageJob'
import { AiProviderError } from '../services/ai'

let AUTH = ''
beforeAll(() => {
  const secret = process.env.JWT_SECRET || 'memex-default-secret'
  AUTH = `Bearer ${jwt.sign({ userId: 'u1', email: 't@t.com' }, secret)}`
})
beforeEach(() => vi.resetAllMocks())

const gen = (body: unknown) => request(app).post('/api/topics/generate').set('Authorization', AUTH).send(body as object)

describe('topic page routes', () => {
  it('need a login, are not MCP routes, and the job kind is cancellable', async () => {
    expect((await request(app).post('/api/topics/generate').send({})).status).toBe(401)
    expect(isMcpRoute('POST', '/api/topics/generate')).toBe(false)
    expect(isMcpRoute('POST', '/api/topics/estimate')).toBe(false)
    expect(isCancellableJobKind('topic-page')).toBe(true)
  })

  it('rejects a bad scope', async () => {
    expect((await gen({})).status).toBe(400)
    expect((await gen({ scope: { kind: 'tag', name: '  ' } })).status).toBe(400)
    expect((await gen({ scope: { kind: 'entity', id: 'nope' } })).status).toBe(400)
    expect((await gen({ scope: { kind: 'folder', name: 'x' } })).status).toBe(400)
    expect(runTopicPageJob).not.toHaveBeenCalled()
  })

  it('starts a job and returns 202 with its id', async () => {
    vi.mocked(anotherAiJobRunning).mockResolvedValue(false)
    vi.mocked(createJob).mockResolvedValue(undefined as never)
    vi.mocked(saveJobDetails).mockResolvedValue(undefined as never)
    const res = await gen({ scope: { kind: 'category', name: 'Food' }, provider: 'gemini' })
    expect(res.status).toBe(202)
    expect(typeof res.body.jobId).toBe('string')
    expect(vi.mocked(createJob).mock.calls[0]).toEqual([res.body.jobId, 4, 'topic-page'])
    expect(runTopicPageJob).toHaveBeenCalledWith({ jobId: res.body.jobId, scope: { kind: 'category', name: 'Food' }, provider: 'gemini' })
  })

  it('answers 409 while another AI job runs', async () => {
    vi.mocked(anotherAiJobRunning).mockResolvedValue(true)
    const res = await gen({ scope: { kind: 'tag', name: 'thai' } })
    expect(res.status).toBe(409)
    expect(runTopicPageJob).not.toHaveBeenCalled()
  })

  it('estimate returns the read-only numbers and maps a refused provider to its status', async () => {
    vi.mocked(estimateTopicPage).mockResolvedValue({ sources: 5, leftOut: 1, characters: 4000, approxTokens: 1000, cloud: true })
    const ok = await request(app).post('/api/topics/estimate').set('Authorization', AUTH).send({ scope: { kind: 'tag', name: 'thai' }, provider: 'gemini' })
    expect(ok.status).toBe(200)
    expect(ok.body).toMatchObject({ sources: 5, leftOut: 1, approxTokens: 1000 })

    vi.mocked(estimateTopicPage).mockRejectedValue(new AiProviderError('claude', 'blocked', 'Cannot use claude: no key'))
    const bad = await request(app).post('/api/topics/estimate').set('Authorization', AUTH).send({ scope: { kind: 'tag', name: 'thai' }, provider: 'claude' })
    expect(bad.status).toBeGreaterThanOrEqual(400)
    expect(bad.status).toBeLessThan(500)
  })
})
