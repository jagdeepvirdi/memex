// "About me" and "this week" (Phase 11, S3): two short texts the user writes, added to the Ask, Insights and Digest
// prompts so answers fit their life. They are personal text: they reach a cloud model only when the user turned on
// `profile_share_with_cloud` AND the text passes the sensitive-content scan; otherwise a cloud call simply leaves them out
// (the call is never forced local, decision D2). Only `PUT /api/profile` writes these settings.
import { pool } from '../db/client.js'
import logger from '../lib/logger.js'
import { asBool } from './settings.js'
import { looksSensitiveContent } from './cloudSafe.js'

export const PROFILE_MAX = 4000
/** What goes into a prompt: the two texts together, never more than this. */
export const PROFILE_PROMPT_MAX = 1500
export const NOW_STALE_DAYS = 14

export interface Profile {
  about: string
  now: string
  nowUpdatedAt: string | null
  shareWithCloud: boolean
}

const KEYS = ['profile_about', 'profile_now', 'profile_now_updated_at', 'profile_share_with_cloud'] as const

export async function getProfile(): Promise<Profile> {
  const { rows } = await pool.query<{ key: string; value: unknown }>('SELECT key, value FROM settings WHERE key = ANY($1::text[])', [KEYS])
  const v = Object.fromEntries(rows.map((r) => [r.key, r.value]))
  const text = (x: unknown) => (typeof x === 'string' ? x : '')
  return {
    about: text(v.profile_about),
    now: text(v.profile_now),
    nowUpdatedAt: typeof v.profile_now_updated_at === 'string' ? v.profile_now_updated_at : null,
    shareWithCloud: asBool(v.profile_share_with_cloud),
  }
}

export async function saveProfile(patch: { about?: string; now?: string; shareWithCloud?: boolean }): Promise<Profile> {
  const current = await getProfile()
  const set = async (key: (typeof KEYS)[number], value: unknown) =>
    pool.query(
      `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, NOW())
       ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = NOW()`,
      [key, JSON.stringify(value)],
    )
  if (patch.about !== undefined) await set('profile_about', patch.about)
  if (patch.now !== undefined) {
    await set('profile_now', patch.now)
    if (patch.now !== current.now) await set('profile_now_updated_at', new Date().toISOString())
  }
  if (patch.shareWithCloud !== undefined) await set('profile_share_with_cloud', patch.shareWithCloud)
  return getProfile()
}

/** True when "this week" has not been touched for 14 days (and there is something to be stale). */
export function nowIsStale(p: Pick<Profile, 'now' | 'nowUpdatedAt'>, today = new Date()): boolean {
  if (!p.now.trim() || !p.nowUpdatedAt) return false
  return today.getTime() - new Date(p.nowUpdatedAt).getTime() > NOW_STALE_DAYS * 86_400_000
}

/** The prompt block, capped at 1500 characters; '' when nothing is written. */
export function profileBlock(p: Pick<Profile, 'about' | 'now'>): string {
  const parts: string[] = []
  if (p.about.trim()) parts.push(`About the user: ${p.about.trim()}`)
  if (p.now.trim()) parts.push(`What the user is focused on now: ${p.now.trim()}`)
  if (parts.length === 0) return ''
  const body = parts.join('\n').slice(0, PROFILE_PROMPT_MAX)
  return `\n\nBackground about the user (for tone and relevance only; it is not one of the notes, never cite it):\n${body}`
}

/**
 * The block to add to a call's system prompt, or '' when none applies. `toCloud` is whether the call will leave this
 * machine: then the user must have switched sharing on and the text must not look sensitive. Failure-soft: any error
 * means no profile, never a failed AI call.
 */
export async function profileForCall(toCloud: boolean): Promise<string> {
  try {
    const p = await getProfile()
    const block = profileBlock(p)
    if (!block) return ''
    if (toCloud && (!p.shareWithCloud || looksSensitiveContent(`${p.about}\n${p.now}`))) return ''
    return block
  } catch (err) {
    logger.warn({ err }, 'Could not read the profile for an AI call')
    return ''
  }
}
