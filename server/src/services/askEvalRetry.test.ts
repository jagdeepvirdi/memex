import { describe, it, expect, vi } from 'vitest'
import { withBackoff, isBusyError, DEFAULT_DELAYS_MS } from './askEvalRetry'
import { AiProviderError } from './ai'

const busy = () => new Error('{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}')

describe('isBusyError', () => {
  it('treats a busy or rate-limited provider as worth waiting for', () => {
    expect(isBusyError(busy())).toBe(true)
    expect(isBusyError(new Error('429 RESOURCE_EXHAUSTED'))).toBe(true)
    expect(isBusyError(new AiProviderError('gemini', 'timeout', 'slow'))).toBe(true)
    expect(isBusyError(new AiProviderError('gemini', 'unavailable', 'busy'))).toBe(true)
  })
  it('does not retry a bad key, a blocked call or a malformed answer', () => {
    expect(isBusyError(new AiProviderError('gemini', 'auth', 'no'))).toBe(false)
    expect(isBusyError(new AiProviderError('gemini', 'blocked', 'no'))).toBe(false)
    expect(isBusyError(new AiProviderError('gemini', 'bad_response', 'no'))).toBe(false)
    expect(isBusyError(new Error('Type error'))).toBe(false)
  })
})

describe('withBackoff', () => {
  it('waits with the given delays and then succeeds', async () => {
    const fn = vi.fn().mockRejectedValueOnce(busy()).mockRejectedValueOnce(busy()).mockResolvedValue('ok')
    const sleep = vi.fn(async () => {})
    const waits: number[] = []
    const out = await withBackoff(fn, { delaysMs: [5, 10, 20], sleep, onRetry: (i) => waits.push(i.waitMs) })
    expect(out).toBe('ok')
    expect(fn).toHaveBeenCalledTimes(3)
    expect(waits).toEqual([5, 10])
  })

  it('gives up after the last delay and throws the last error', async () => {
    const fn = vi.fn().mockRejectedValue(busy())
    await expect(withBackoff(fn, { delaysMs: [1, 1], sleep: async () => {} })).rejects.toThrow(/high demand/)
    expect(fn).toHaveBeenCalledTimes(3)
  })

  it('does not wait for an error that is not about being busy', async () => {
    const fn = vi.fn().mockRejectedValue(new AiProviderError('gemini', 'auth', 'bad key'))
    const sleep = vi.fn(async () => {})
    await expect(withBackoff(fn, { delaysMs: [1], sleep })).rejects.toThrow(/bad key/)
    expect(fn).toHaveBeenCalledTimes(1)
    expect(sleep).not.toHaveBeenCalled()
  })

  it('has sensible default waits (about four minutes in all, never zero)', () => {
    expect(DEFAULT_DELAYS_MS.every((d) => d >= 1000)).toBe(true)
    expect(DEFAULT_DELAYS_MS.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(5 * 60_000)
  })
})
