import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../db/client', () => ({ pool: { query: vi.fn() } }))
vi.mock('./ai', () => ({ aiChat: vi.fn(), activeProvider: vi.fn() }))

import { pool } from '../db/client'
import { aiChat, activeProvider } from './ai'
import {
  scopeKey, selectCandidates, planTopicPage, estimateTopicPage, generateTopicPage, buildTopicPrompt,
  LOCAL_LIMITS, CLOUD_LIMITS,
} from './topicPage'

const row = (n: number, over: Record<string, unknown> = {}) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, title: `Note ${n}`, type: 'note',
  content: `Feed the sourdough starter daily number ${n}.`, structured: {}, source: 'manual', source_url: null, encrypted: false,
  created_at: new Date(), updated_at: new Date(), categories: ['Food'], tags: [], ...over,
})
const rows = (count: number, over: Record<string, unknown> = {}) => ({ rows: Array.from({ length: count }, (_, i) => row(i + 1, over)) })
const PRIVATE = { categories: ['Personal'] }

const GOOD_REPLY = JSON.stringify({
  sections: [
    { heading: 'Feeding', lines: [
      { text: 'Feed the sourdough starter daily.', cites: [1] },
      { text: 'The sourdough starter wants feeding daily.', cites: [2] },
      { text: 'Feed the starter daily every day.', cites: [1, 2] },
    ] },
  ],
})
const scope = { kind: 'category', name: 'Food' } as const

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(activeProvider).mockResolvedValue('ollama')
})

describe('scopeKey', () => {
  it('is stable for a scope in any spelling', () => {
    expect(scopeKey({ kind: 'tag', name: ' Thai ' })).toBe('tag:thai')
    expect(scopeKey({ kind: 'category', name: 'Food' })).toBe('category:food')
    expect(scopeKey({ kind: 'entity', id: 'abc' })).toBe('entity:abc')
  })
})

describe('selectCandidates', () => {
  it('never selects pages, trashed, encrypted or password items, whatever the scope', async () => {
    for (const s of [scope, { kind: 'tag', name: 'Thai' }, { kind: 'entity', id: 'e1' }] as const) {
      vi.mocked(pool.query).mockResolvedValueOnce({ rows: [] } as never)
      await selectCandidates(s)
      const sql = String(vi.mocked(pool.query).mock.calls.at(-1)![0])
      expect(sql).toContain('i.deleted_at IS NULL')
      expect(sql).toContain('i.encrypted = FALSE')
      expect(sql).toContain(`i.type <> 'password'`)
      expect(sql).toContain(`NOT (i.structured ? 'topicPage')`)
      expect(sql).toMatch(/ORDER BY i\.updated_at DESC/)
    }
  })
  it('lower-cases a tag name, as tags are stored', async () => {
    vi.mocked(pool.query).mockResolvedValueOnce({ rows: [] } as never)
    await selectCandidates({ kind: 'tag', name: ' Thai ' })
    expect(vi.mocked(pool.query).mock.calls[0][1]).toContain('thai')
  })
})

describe('planTopicPage (privacy and size)', () => {
  it('a local run keeps private notes (pinning the call local), caps at 12, and says the page is local-only', async () => {
    vi.mocked(pool.query).mockResolvedValueOnce(rows(20, PRIVATE) as never)
    const plan = await planTopicPage(scope)
    expect(plan).toMatchObject({ cloud: false, leftOut: 0, localOnly: true, limits: LOCAL_LIMITS })
    expect(plan.sources).toHaveLength(LOCAL_LIMITS.sources)
  })

  it('a cloud run leaves private notes out, caps at 25, and the page is not local-only', async () => {
    vi.mocked(activeProvider).mockResolvedValue('gemini')
    const mixed = { rows: [...rows(30).rows, ...rows(3, PRIVATE).rows.map((r, i) => ({ ...r, id: `99999999-0000-4000-8000-${String(i).padStart(12, '0')}` }))] }
    vi.mocked(pool.query).mockResolvedValueOnce(mixed as never)
    const plan = await planTopicPage(scope, 'gemini')
    expect(plan).toMatchObject({ cloud: true, leftOut: 3, localOnly: false, limits: CLOUD_LIMITS })
    expect(plan.sources).toHaveLength(CLOUD_LIMITS.sources)
    expect(plan.sources.every((s) => !s.categories.includes('Personal'))).toBe(true)
  })

  it('passes an explicit provider through, so a refusal surfaces to the caller', async () => {
    vi.mocked(activeProvider).mockRejectedValue(new Error('blocked'))
    await expect(planTopicPage(scope, 'claude')).rejects.toThrow('blocked')
    expect(vi.mocked(activeProvider).mock.calls[0][0]).toMatchObject({ provider: 'claude', task: 'topic_page' })
  })
})

describe('estimateTopicPage', () => {
  it('reports sources, characters and tokens without calling a model', async () => {
    vi.mocked(pool.query).mockResolvedValueOnce(rows(5) as never)
    const e = await estimateTopicPage(scope)
    expect(e.sources).toBe(5)
    expect(e.approxTokens).toBe(Math.ceil(e.characters / 4))
    expect(aiChat).not.toHaveBeenCalled()
  })
})

describe('generateTopicPage', () => {
  it('builds a verified page with sources in citation order, and walks the stages', async () => {
    vi.mocked(pool.query).mockResolvedValueOnce(rows(3) as never)
    vi.mocked(aiChat).mockImplementation(async (_p, _s, _f, _o, _sig, opts) => {
      opts?.onProvider?.({ provider: 'ollama', model: 'llama3.2' })
      return GOOD_REPLY
    })
    const stages: string[] = []
    const r = await generateTopicPage(scope, { onStage: (s) => stages.push(s) })
    expect(stages).toEqual(['reading', 'writing', 'checking'])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r).toMatchObject({ kept: 3, dropped: 0, localOnly: false, model: 'ollama:llama3.2' })
    expect(r.content).toContain('- Feed the sourdough starter daily. [1]')
    expect(r.content).toContain('## Sources\n[1] Note 1\n[2] Note 2')
    const prompt = vi.mocked(aiChat).mock.calls[0][0]
    expect(prompt).toContain('[1] Note 1')
    expect(vi.mocked(aiChat).mock.calls[0][2]).toBe('json')
  })

  it('a private source pins the model call local and tags the page local-only', async () => {
    vi.mocked(pool.query).mockResolvedValueOnce(rows(3, PRIVATE) as never)
    vi.mocked(aiChat).mockResolvedValue(GOOD_REPLY)
    const r = await generateTopicPage(scope)
    expect(vi.mocked(aiChat).mock.calls[0][5]).toMatchObject({ cloudSafe: false, task: 'topic_page', userInitiated: true })
    expect(r.ok && r.localOnly).toBe(true)
  })

  it('drops an invented line and a wrong citation, and fails when too little is left', async () => {
    vi.mocked(pool.query).mockResolvedValueOnce(rows(2) as never)
    vi.mocked(aiChat).mockResolvedValue(JSON.stringify({ sections: [{ heading: 'X', lines: [
      { text: 'Feed the sourdough starter daily.', cites: [1] },
      { text: 'Quantum computers factor large primes quickly.', cites: [1] },
      { text: 'Feed the sourdough starter daily.', cites: [7] },
    ] }] }))
    const r = await generateTopicPage(scope)
    expect(r).toMatchObject({ ok: false, reason: 'not_enough', dropped: 2 })
  })

  it('reports no_sources without calling a model, and not_enough for unusable output', async () => {
    vi.mocked(pool.query).mockResolvedValueOnce({ rows: [] } as never)
    expect(await generateTopicPage(scope)).toMatchObject({ ok: false, reason: 'no_sources' })
    expect(aiChat).not.toHaveBeenCalled()
    vi.mocked(pool.query).mockResolvedValueOnce(rows(3) as never)
    vi.mocked(aiChat).mockResolvedValue('sorry, I cannot')
    expect(await generateTopicPage(scope)).toMatchObject({ ok: false, reason: 'not_enough' })
  })

  it('hands the cancel signal to the model call', async () => {
    vi.mocked(pool.query).mockResolvedValueOnce(rows(3) as never)
    vi.mocked(aiChat).mockResolvedValue(GOOD_REPLY)
    const ctl = new AbortController()
    await generateTopicPage(scope, { signal: ctl.signal })
    expect(vi.mocked(aiChat).mock.calls[0][4]).toBe(ctl.signal)
  })
})

describe('buildTopicPrompt', () => {
  it('numbers the notes from 1 and trims each to the limit', () => {
    const items = rows(2).rows.map((r) => ({ ...r, content: 'x'.repeat(5000) })) as never
    const p = buildTopicPrompt(scope, items, 100)
    expect(p).toContain('Topic: Food')
    expect(p).toMatch(/\[1\] Note 1 x+/)
    expect(p.length).toBeLessThan(400)
  })
})
