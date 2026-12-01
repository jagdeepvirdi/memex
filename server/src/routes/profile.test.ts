import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest'
import request from 'supertest'
import jwt from 'jsonwebtoken'
import { readdirSync, readFileSync, statSync } from 'fs'
import { join, resolve, dirname, basename } from 'path'
import { fileURLToPath } from 'url'
import { app } from '../index'
import { pool } from '../db/client'
import { isMcpRoute } from '../lib/mcpScope'

vi.mock('../db/client', () => ({ pool: { query: vi.fn(), connect: vi.fn() } }))

let AUTH = ''
beforeAll(() => {
  const secret = process.env.JWT_SECRET || 'memex-default-secret'
  AUTH = `Bearer ${jwt.sign({ userId: 'u1', email: 't@t.com' }, secret)}`
})
beforeEach(() => vi.resetAllMocks())

const rows = (o: Record<string, unknown>) => ({ rows: Object.entries(o).map(([key, value]) => ({ key, value })) }) as never

describe('/api/profile', () => {
  it('needs a login and is not reachable with an MCP key (S3.6)', async () => {
    expect((await request(app).get('/api/profile')).status).toBe(401)
    expect(isMcpRoute('GET', '/api/profile')).toBe(false)
    expect(isMcpRoute('PUT', '/api/profile')).toBe(false)
  })

  it('returns empty defaults with sharing off', async () => {
    vi.mocked(pool.query).mockResolvedValueOnce(rows({}))
    const res = await request(app).get('/api/profile').set('Authorization', AUTH)
    expect(res.body).toMatchObject({ about: '', now: '', nowUpdatedAt: null, shareWithCloud: false, nowStale: false, max: 4000 })
  })

  it('flags "this week" as stale after 14 days', async () => {
    const old = new Date(Date.now() - 20 * 86_400_000).toISOString()
    vi.mocked(pool.query).mockResolvedValueOnce(rows({ profile_now: 'Moving house', profile_now_updated_at: old }))
    expect((await request(app).get('/api/profile').set('Authorization', AUTH)).body.nowStale).toBe(true)
  })

  it('saves, stamps the time only when "this week" changed, and rejects long or unknown fields', async () => {
    vi.mocked(pool.query)
      .mockResolvedValueOnce(rows({ profile_now: 'old' })) // current
      .mockResolvedValue({ rows: [] } as never)
    await request(app).put('/api/profile').set('Authorization', AUTH).send({ now: 'new focus' })
    const writes = vi.mocked(pool.query).mock.calls.filter(c => /INSERT INTO settings/.test(String(c[0]))).map(c => (c[1] as unknown[])[0])
    expect(writes).toEqual(['profile_now', 'profile_now_updated_at'])

    expect((await request(app).put('/api/profile').set('Authorization', AUTH).send({ about: 'x'.repeat(4001) })).status).toBe(400)
    expect((await request(app).put('/api/profile').set('Authorization', AUTH).send({ ai_provider: 'claude' })).status).toBe(400)
  })

  it('PUT /api/settings refuses every profile_ key', async () => {
    const res = await request(app).put('/api/settings').set('Authorization', AUTH).send({ profile_about: 'x' })
    expect(res.status).toBe(400)
    expect(pool.connect).not.toHaveBeenCalled()
  })
})

describe('only the profile route and service touch the profile settings (S3.1)', () => {
  it('no other source file names a profile_ setting', () => {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
    const allowed = new Set(['profileService.ts', 'profile.ts', 'settings.ts'])
    const offenders: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name)
        if (statSync(p).isDirectory()) { walk(p); continue }
        if (!p.endsWith('.ts') || /\.test\.ts$/.test(p) || allowed.has(basename(p))) continue
        if (/profile_(about|now|share)/.test(readFileSync(p, 'utf8'))) offenders.push(p)
      }
    }
    walk(root)
    expect(offenders).toEqual([])
  })
})
