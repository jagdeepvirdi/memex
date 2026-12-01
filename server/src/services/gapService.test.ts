import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../db/client', () => ({ pool: { query: vi.fn() } }))
vi.mock('../lib/logger', () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }))

import { pool } from '../db/client'
import { likelyAnswers, checkGapsForItem, recordGap } from './gapService'

beforeEach(() => vi.resetAllMocks())

const NOTE = { id: 'n1', title: 'Wifi at the cabin', content: 'The wifi password for the cabin router is on the fridge door.' }

describe('likelyAnswers', () => {
  it('matches a note that holds most of the question words', () => {
    expect(likelyAnswers('What is the wifi password at the cabin?', NOTE)).toBe(true)
  })
  it('does not match an unrelated note, or a question too short to judge', () => {
    expect(likelyAnswers('How tall is Mount Everest?', NOTE)).toBe(false)
    expect(likelyAnswers('wifi?', NOTE)).toBe(false)
  })
  it('does not match on a single shared word', () => {
    expect(likelyAnswers('Which cabin should we book for the summer holiday?', NOTE)).toBe(false)
  })
})

describe('checkGapsForItem', () => {
  it('marks only the gaps the note probably answers as maybe_answered, never dismissing', async () => {
    vi.mocked(pool.query)
      .mockResolvedValueOnce({ rows: [{ id: 'g1', question: 'What is the wifi password at the cabin?' }, { id: 'g2', question: 'How tall is Mount Everest?' }] } as never)
      .mockResolvedValueOnce({ rows: [] } as never)
    expect(await checkGapsForItem(NOTE)).toBe(1)
    const [sql, params] = vi.mocked(pool.query).mock.calls[1] as unknown as [string, unknown[]]
    expect(sql).toMatch(/status = 'maybe_answered'/)
    expect(sql).not.toMatch(/dismissed/)
    expect(params).toEqual([['g1'], 'n1'])
  })
  it('writes nothing when no gap matches, and survives a database error', async () => {
    vi.mocked(pool.query).mockResolvedValueOnce({ rows: [{ id: 'g2', question: 'How tall is Mount Everest?' }] } as never)
    expect(await checkGapsForItem(NOTE)).toBe(0)
    expect(pool.query).toHaveBeenCalledTimes(1)
    vi.mocked(pool.query).mockRejectedValueOnce(new Error('no table'))
    expect(await checkGapsForItem(NOTE)).toBe(0)
  })
})

describe('recordGap', () => {
  it('ignores an empty question and never throws', async () => {
    expect(await recordGap('???', 'no_sources')).toBeNull()
    expect(pool.query).not.toHaveBeenCalled()
    vi.mocked(pool.query).mockRejectedValueOnce(new Error('down'))
    expect(await recordGap('Real question here', 'no_sources')).toBeNull()
  })
})
