import { Router } from 'express'
import { z } from 'zod'
import { deleteGap, listGaps, updateGap } from '../services/gapService.js'
import logger from '../lib/logger.js'

// Questions Ask could not answer (Phase 11, S2). Behind the normal login; deliberately NOT in MCP_ROUTES.
const router = Router()

const STATUSES = ['open', 'maybe_answered', 'answered', 'dismissed'] as const

router.get('/', async (req, res) => {
  try {
    const raw = typeof req.query.status === 'string' ? req.query.status.split(',') : undefined
    const parsed = raw ? z.array(z.enum(STATUSES)).safeParse(raw) : null
    if (parsed && !parsed.success) return res.status(400).json({ error: 'Unknown status' })
    res.json(await listGaps(parsed?.data))
  } catch (err) {
    logger.error(err, 'GET /api/gaps error')
    res.status(500).json({ error: 'Failed to load unanswered questions' })
  }
})

const updateSchema = z.object({ status: z.enum(STATUSES), answeredByItemId: z.guid().nullable().optional() })

router.put('/:id', async (req, res) => {
  const id = z.guid().safeParse(req.params.id)
  const body = updateSchema.safeParse(req.body)
  if (!id.success || !body.success) return res.status(400).json({ error: 'Invalid request' })
  try {
    const gap = await updateGap(id.data, body.data.status, body.data.answeredByItemId)
    if (!gap) return res.status(404).json({ error: 'Not found' })
    res.json(gap)
  } catch (err) {
    logger.error(err, 'PUT /api/gaps/:id error')
    res.status(500).json({ error: 'Failed to update' })
  }
})

router.delete('/:id', async (req, res) => {
  const id = z.guid().safeParse(req.params.id)
  if (!id.success) return res.status(400).json({ error: 'Invalid id' })
  try {
    if (!(await deleteGap(id.data))) return res.status(404).json({ error: 'Not found' })
    res.status(204).end()
  } catch (err) {
    logger.error(err, 'DELETE /api/gaps/:id error')
    res.status(500).json({ error: 'Failed to delete' })
  }
})

export default router
