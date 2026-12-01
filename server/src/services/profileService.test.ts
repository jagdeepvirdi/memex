import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../db/client', () => ({ pool: { query: vi.fn() } }))
vi.mock('../lib/logger', () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }))

import { pool } from '../db/client'
import { profileBlock, profileForCall, nowIsStale, PROFILE_PROMPT_MAX } from './profileService'

beforeEach(() => vi.resetAllMocks())
const stored = (o: Record<string, unknown>) =>
  vi.mocked(pool.query).mockResolvedValue({ rows: Object.entries(o).map(([key, value]) => ({ key, value })) } as never)

describe('profileBlock', () => {
  it('is empty when nothing is written, and capped at 1500 characters', () => {
    expect(profileBlock({ about: ' ', now: '' })).toBe('')
    const long = profileBlock({ about: 'a'.repeat(4000), now: 'b'.repeat(4000) })
    expect(long.length).toBeLessThan(PROFILE_PROMPT_MAX + 200)
    expect(long).toMatch(/never cite it/)
  })
})

describe('profileForCall (decision D2)', () => {
  it('a local call always gets the profile', async () => {
    stored({ profile_about: 'I run a small bakery.' })
    expect(await profileForCall(false)).toMatch(/small bakery/)
  })
  it('a cloud call leaves it out unless sharing is on', async () => {
    stored({ profile_about: 'I run a small bakery.' })
    expect(await profileForCall(true)).toBe('')
    stored({ profile_about: 'I run a small bakery.', profile_share_with_cloud: true })
    expect(await profileForCall(true)).toMatch(/small bakery/)
  })
  it('even with sharing on, a cloud call leaves out text that looks sensitive', async () => {
    stored({ profile_about: 'My IBAN is DE89 3704 0044 0532 0130 00', profile_share_with_cloud: true })
    expect(await profileForCall(true)).toBe('')
    expect(await profileForCall(false)).toMatch(/IBAN/)
  })
  it('a database error means no profile, not a failed call', async () => {
    vi.mocked(pool.query).mockRejectedValue(new Error('down'))
    expect(await profileForCall(false)).toBe('')
  })
})

describe('nowIsStale', () => {
  it('needs text and a date older than 14 days', () => {
    const d = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString()
    expect(nowIsStale({ now: 'x', nowUpdatedAt: d(15) })).toBe(true)
    expect(nowIsStale({ now: 'x', nowUpdatedAt: d(5) })).toBe(false)
    expect(nowIsStale({ now: '', nowUpdatedAt: d(40) })).toBe(false)
    expect(nowIsStale({ now: 'x', nowUpdatedAt: null })).toBe(false)
  })
})
