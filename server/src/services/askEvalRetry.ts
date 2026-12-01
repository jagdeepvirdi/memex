// Retry with waiting for the LIVE evaluation run only (never used by the app: a provider that is busy for a minute should not
// kill a 50-call run, but the app has its own rules for background and user calls).
import { AiProviderError } from './ai.js'

export const DEFAULT_DELAYS_MS = [15_000, 30_000, 60_000, 60_000, 60_000]

/** A busy or rate-limited provider is worth waiting for; a bad key, a blocked call or a malformed answer is not. */
export function isBusyError(e: unknown): boolean {
  if (e instanceof AiProviderError) return e.kind === 'rate_limit' || e.kind === 'unavailable' || e.kind === 'timeout'
  const text = e instanceof Error ? e.message : String(e)
  return /\b(429|500|502|503|504)\b|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|overloaded|rate.?limit/i.test(text)
}

export interface RetryOptions {
  delaysMs?: number[]
  sleep?: (ms: number) => Promise<void>
  /** Called before each wait (attempt counts from 1). Must not print prompts or answers. */
  onRetry?: (info: { attempt: number; waitMs: number }) => void
}

/** Runs `fn`; on a busy error waits and tries again, up to `delaysMs.length` more times, then throws the last error. */
export async function withBackoff<T>(fn: () => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const delays = opts.delaysMs ?? DEFAULT_DELAYS_MS
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn()
    } catch (e) {
      if (attempt >= delays.length || !isBusyError(e)) throw e
      opts.onRetry?.({ attempt: attempt + 1, waitMs: delays[attempt] })
      await sleep(delays[attempt])
    }
  }
}
