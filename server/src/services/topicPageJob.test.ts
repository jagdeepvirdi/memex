import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({ client: { query: vi.fn(), release: vi.fn() } }))
vi.mock('../db/client', () => ({ pool: { query: vi.fn(), connect: vi.fn().mockResolvedValue(h.client) } }))
vi.mock('./topicPage', async (orig) => ({ ...(await orig<typeof import('./topicPage')>()), generateTopicPage: vi.fn() }))
vi.mock('./topicPageSave', () => ({ saveTopicPage: vi.fn() }))
vi.mock('./embeddingService', () => ({ embedAndStoreItem: vi.fn() }))
vi.mock('./ingestJobs', () => ({
  reportJobProgress: vi.fn().mockResolvedValue(undefined),
  completeJob: vi.fn().mockResolvedValue(undefined),
  failJob: vi.fn().mockResolvedValue(undefined),
  cancelJob: vi.fn().mockResolvedValue(true),
}))
vi.mock('../lib/logger', () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }))

import { pool } from '../db/client'
import { runTopicPageJob } from './topicPageJob'
import { generateTopicPage } from './topicPage'
import { saveTopicPage } from './topicPageSave'
import { completeJob, failJob, cancelJob, reportJobProgress } from './ingestJobs'
import { cancelRunningJob, runningJobCount } from './jobControl'
import { AiProviderError } from './ai'

const scope = { kind: 'tag', name: 'thai' } as const
const OK = { ok: true, page: { sections: [] }, content: 'md', sources: [], kept: 5, dropped: 1, leftOut: 2, localOnly: false, model: 'ollama:llama3.2' }

beforeEach(() => {
  vi.resetAllMocks()
  h.client.query.mockResolvedValue({ rows: [] })
  vi.mocked(pool.connect).mockResolvedValue(h.client as never)
  vi.mocked(reportJobProgress).mockResolvedValue(undefined as never)
  vi.mocked(completeJob).mockResolvedValue(undefined as never)
  vi.mocked(failJob).mockResolvedValue(undefined as never)
  vi.mocked(cancelJob).mockResolvedValue(true as never)
})

describe('runTopicPageJob', () => {
  it('saves the page in one transaction and completes the job with the item id', async () => {
    vi.mocked(generateTopicPage).mockResolvedValue(OK as never)
    vi.mocked(saveTopicPage).mockResolvedValue({ item: { id: 'i1', title: 'Topic: thai', content: 'md' }, created: true } as never)
    await runTopicPageJob({ jobId: 'j1', scope })
    const sql = h.client.query.mock.calls.map((c) => String(c[0]))
    expect(sql).toEqual(['BEGIN', 'COMMIT'])
    expect(completeJob).toHaveBeenCalledWith('j1', expect.objectContaining({ found: true, itemId: 'i1', created: true, kept: 5, dropped: 1, leftOut: 2, scopeKey: 'tag:thai' }))
    expect(failJob).not.toHaveBeenCalled()
    expect(runningJobCount()).toBe(0)
  })

  it('"the notes do not cover it" is a normal answer: completes with found:false and saves nothing', async () => {
    vi.mocked(generateTopicPage).mockResolvedValue({ ok: false, reason: 'not_enough', leftOut: 0, dropped: 4 })
    await runTopicPageJob({ jobId: 'j1', scope })
    expect(saveTopicPage).not.toHaveBeenCalled()
    expect(completeJob).toHaveBeenCalledWith('j1', expect.objectContaining({ found: false, reason: 'not_enough', dropped: 4 }))
    expect(failJob).not.toHaveBeenCalled()
  })

  it('rolls back and fails the job when saving fails', async () => {
    vi.mocked(generateTopicPage).mockResolvedValue(OK as never)
    vi.mocked(saveTopicPage).mockRejectedValue(new Error('disk full'))
    await runTopicPageJob({ jobId: 'j1', scope })
    expect(h.client.query.mock.calls.map((c) => String(c[0]))).toEqual(['BEGIN', 'ROLLBACK'])
    expect(failJob).toHaveBeenCalledWith('j1', 'Failed to build the topic page', expect.anything())
    expect(h.client.release).toHaveBeenCalled()
  })

  it('shows a readable provider error on the job', async () => {
    vi.mocked(generateTopicPage).mockRejectedValue(new AiProviderError('claude', 'blocked', 'Cannot use claude: no key'))
    await runTopicPageJob({ jobId: 'j1', scope, provider: 'claude' })
    expect(failJob).toHaveBeenCalledTimes(1)
    expect(vi.mocked(failJob).mock.calls[0][1]).toMatch(/claude/i)
  })

  it('a cancel while the model runs saves nothing and marks the job cancelled', async () => {
    vi.mocked(generateTopicPage).mockImplementation(async (_s, opts) => {
      cancelRunningJob('j1')
      expect(opts?.signal?.aborted).toBe(true)
      throw new Error('aborted')
    })
    await runTopicPageJob({ jobId: 'j1', scope })
    expect(cancelJob).toHaveBeenCalledTimes(1)
    expect(saveTopicPage).not.toHaveBeenCalled()
    expect(failJob).not.toHaveBeenCalled()
  })

  it('a cancel that lands just as the model returns still wins', async () => {
    vi.mocked(generateTopicPage).mockImplementation(async () => { cancelRunningJob('j1'); return OK as never })
    await runTopicPageJob({ jobId: 'j1', scope })
    expect(saveTopicPage).not.toHaveBeenCalled()
    expect(cancelJob).toHaveBeenCalledTimes(1)
  })
})
