// Build a topic page as a background job (Phase 11, S5.4), the same shape as Explain / Extract recipe: one AI job at a
// time, cancellable, stage text on the job row. "The notes do not cover this" is a normal answer (found: false), not a failure.
import { pool } from '../db/client.js'
import { describeActionError } from './actionErrors.js'
import { reportJobProgress, completeJob, failJob, cancelJob } from './ingestJobs.js'
import { registerJobAbort, unregisterJob } from './jobControl.js'
import { AI_JOB_TIMEOUT_MS } from './actionJobs.js'
import { generateTopicPage, scopeKey, type TopicScope } from './topicPage.js'
import { saveTopicPage } from './topicPageSave.js'
import { embedAndStoreItem } from './embeddingService.js'
import logger from '../lib/logger.js'

export interface TopicPageJobInput {
  jobId: string
  scope: TopicScope
  provider?: string
}

/** What the job row's `details` carry, for the UI. */
export interface TopicPageJobDetails {
  scopeKey: string
  stage?: 'reading' | 'writing' | 'checking' | 'saving'
  found?: boolean
  /** When nothing was saved: `no_sources` or `not_enough`. */
  reason?: string
  itemId?: string
  created?: boolean
  kept?: number
  dropped?: number
  leftOut?: number
  model?: string
}

export const NO_SOURCES_MESSAGE = 'There are no notes in this topic that can be used (private notes are left out of a cloud run).'
export const NOT_ENOUGH_MESSAGE = 'Your notes do not cover this topic well enough for a page. Nothing was saved.'

export async function runTopicPageJob(input: TopicPageJobInput): Promise<void> {
  const { jobId, scope } = input
  const key = scopeKey(scope)
  const control = registerJobAbort(jobId)
  const signal = AbortSignal.any([control.signal, AbortSignal.timeout(AI_JOB_TIMEOUT_MS)])
  const stage = (s: NonNullable<TopicPageJobDetails['stage']>, done: number) =>
    reportJobProgress(jobId, done, 4, { scopeKey: key, stage: s } satisfies TopicPageJobDetails).catch(() => {})
  try {
    const result = await generateTopicPage(scope, {
      provider: input.provider,
      signal,
      onStage: (s) => void stage(s, s === 'reading' ? 0 : s === 'writing' ? 1 : 2),
    })

    // Cancelled just as it finished: honour the user's choice, save nothing.
    if (control.signal.aborted) {
      await cancelJob(jobId, { scopeKey: key } satisfies TopicPageJobDetails).catch(() => {})
      return
    }

    if (!result.ok) {
      await completeJob(jobId, {
        scopeKey: key, found: false, reason: result.reason, dropped: result.dropped, leftOut: result.leftOut,
      } satisfies TopicPageJobDetails)
      return
    }

    await stage('saving', 3)
    const client = await pool.connect()
    let saved
    try {
      await client.query('BEGIN')
      saved = await saveTopicPage(client, scope, result)
      await client.query('COMMIT')
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw err
    } finally {
      client.release()
    }
    void embedAndStoreItem({ id: saved.item.id, title: saved.item.title, content: saved.item.content })

    await completeJob(jobId, {
      scopeKey: key, found: true, itemId: saved.item.id, created: saved.created,
      kept: result.kept, dropped: result.dropped, leftOut: result.leftOut, model: result.model,
    } satisfies TopicPageJobDetails)
  } catch (err) {
    // A user cancel surfaces as an aborted call: that is not a failure.
    if (control.signal.aborted) {
      await cancelJob(jobId, { scopeKey: key } satisfies TopicPageJobDetails).catch(() => {})
      return
    }
    const known = describeActionError(err)
    if (!known) logger.error(err, `Topic page job ${jobId} failed`)
    const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
    const message = known?.message
      ?? (timedOut ? 'Building the page took too long and was stopped. Try again, or pick a faster provider.' : 'Failed to build the topic page')
    await failJob(jobId, message, { scopeKey: key, ...(known?.kind ? { kind: known.kind } : {}) }).catch(() => {})
  } finally {
    unregisterJob(jobId)
  }
}
