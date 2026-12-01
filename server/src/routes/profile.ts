import { Router } from 'express'
import { z } from 'zod'
import { getProfile, saveProfile, nowIsStale, PROFILE_MAX } from '../services/profileService.js'
import logger from '../lib/logger.js'

// "About me / this week" (Phase 11, S3). The only writer of the profile_* settings, and only for the logged-in user.
// Deliberately NOT in MCP_ROUTES.
const router = Router()

router.get('/', async (_req, res) => {
  try {
    const p = await getProfile()
    res.json({ ...p, nowStale: nowIsStale(p), max: PROFILE_MAX })
  } catch (err) {
    logger.error(err, 'GET /api/profile error')
    res.status(500).json({ error: 'Failed to load the profile' })
  }
})

const body = z.object({
  about: z.string().max(PROFILE_MAX).optional(),
  now: z.string().max(PROFILE_MAX).optional(),
  shareWithCloud: z.boolean().optional(),
}).strict()

router.put('/', async (req, res) => {
  const parsed = body.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: `Each text can be at most ${PROFILE_MAX} characters.` })
  try {
    const p = await saveProfile(parsed.data)
    res.json({ ...p, nowStale: nowIsStale(p), max: PROFILE_MAX })
  } catch (err) {
    logger.error(err, 'PUT /api/profile error')
    res.status(500).json({ error: 'Failed to save the profile' })
  }
})

export default router
