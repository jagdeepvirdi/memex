import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import { v4 as uuidv4 } from 'uuid'
import { describeActionError, actionErrorBody } from '../services/actionErrors.js'
import { anotherAiJobRunning, AI_JOB_BUSY_MESSAGE, TOPIC_PAGE_JOB_KIND } from '../services/actionJobs.js'
import { createJob, saveJobDetails } from '../services/ingestJobs.js'
import { estimateTopicPage, scopeKey, type TopicScope } from '../services/topicPage.js'
import { runTopicPageJob } from '../services/topicPageJob.js'
import { readTopicPage, topicPageStatus } from '../services/topicPageStatus.js'
import { pool } from '../db/client.js'
import logger from '../lib/logger.js'

// Topic pages (Phase 11, S5). Only when the user presses a button (decision D3). Behind the normal login; NOT in MCP_ROUTES.
const router = Router()

const limiter = rateLimit({
  windowMs: 60 * 1000,
  limit: Number(process.env.AI_ACTION_RATE_LIMIT_MAX ?? 10),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many AI requests. Slow down.' },
})

const name = z.string().trim().min(1).max(100)
const scopeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('category'), name }),
  z.object({ kind: z.literal('tag'), name }),
  z.object({ kind: z.literal('entity'), id: z.guid(), name: name.optional() }),
])
const bodySchema = z.object({
  scope: scopeSchema,
  provider: z.enum(['ollama', 'claude', 'gemini', 'openai', 'groq']).optional(),
})

function fail(res: import('express').Response, err: unknown, what: string) {
  const info = describeActionError(err)
  if (info) return res.status(info.status).json(actionErrorBody(info))
  logger.error(err, what)
  return res.status(500).json({ error: 'Something went wrong' })
}

// Read-only: how many notes a run would read, what a cloud run would leave out, and the size. Calls no model.
router.post('/estimate', async (req, res) => {
  const body = bodySchema.safeParse(req.body)
  if (!body.success) return res.status(400).json({ error: 'Invalid request body' })
  try {
    res.json(await estimateTopicPage(body.data.scope as TopicScope, body.data.provider))
  } catch (err) {
    fail(res, err, 'POST /api/topics/estimate error')
  }
})

// Starts the background job; poll GET /api/ingest/jobs/:id (details: stage, then found + itemId, or found:false + reason).
router.post('/generate', limiter, async (req, res) => {
  const body = bodySchema.safeParse(req.body)
  if (!body.success) return res.status(400).json({ error: 'Invalid request body' })
  const scope = body.data.scope as TopicScope
  try {
    if (await anotherAiJobRunning()) return res.status(409).json({ error: AI_JOB_BUSY_MESSAGE, running: true })
    const jobId = uuidv4()
    await createJob(jobId, 4, TOPIC_PAGE_JOB_KIND)
    await saveJobDetails(jobId, { scopeKey: scopeKey(scope), stage: 'reading' }).catch(() => {})
    void runTopicPageJob({ jobId, scope, provider: body.data.provider })
    res.status(202).json({ jobId })
  } catch (err) {
    fail(res, err, 'POST /api/topics/generate error')
  }
})

// Is this topic page still up to date? Worked out now, from the notes as they are (no background job).
router.get('/status/:id', async (req, res) => {
  const id = z.guid().safeParse(req.params.id)
  if (!id.success) return res.status(400).json({ error: 'Invalid id' })
  try {
    const { rows } = await pool.query<{ structured: unknown }>('SELECT structured FROM items WHERE id = $1 AND deleted_at IS NULL', [id.data])
    if (rows.length === 0) return res.status(404).json({ error: 'Item not found' })
    const page = readTopicPage(rows[0].structured)
    if (!page) return res.status(404).json({ error: 'This item is not a topic page' })
    res.json({ scope: page.scope, generatedAt: page.generatedAt, ...(await topicPageStatus(page)) })
  } catch (err) {
    fail(res, err, 'GET /api/topics/status error')
  }
})

export default router
