// Topic pages are summaries of notes, not notes: Insights, the Digest and Rediscovery must not feed on them (S5.7).
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'

const here = dirname(fileURLToPath(import.meta.url))

describe.each(['insightService.ts', 'digestService.ts', 'rediscoveryService.ts'])('%s', (file) => {
  it('never selects a topic page', () => {
    const src = readFileSync(resolve(here, file), 'utf8')
    const live = src.match(/i\.deleted_at IS NULL/g) ?? []
    const guarded = src.match(/i\.deleted_at IS NULL AND NOT \(i\.structured \? 'topicPage'\)/g) ?? []
    expect(live.length).toBeGreaterThan(0)
    expect(guarded.length).toBe(live.length)
  })
})
