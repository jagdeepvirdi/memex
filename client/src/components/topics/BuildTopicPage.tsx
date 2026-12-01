import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { BookOpenText, Loader2, X } from 'lucide-react'
import { toast } from 'sonner'
import { estimateTopicPage, generateTopicPage, topicScopeKey, type TopicEstimate, type TopicScope } from '../../lib/api'
import { useActionJob } from '../item/useActionJob'

export const NOT_ENOUGH = 'Your notes do not cover this topic well enough for a page, so nothing was saved.'
export const NO_SOURCES = 'There are no notes in this topic that can be used for a page.'

/**
 * "Build topic page" (Phase 11, S5.6): only ever on a button press. It first shows what would be read (and, for a cloud AI,
 * what would be sent and what is left out), then runs the background job with a progress bar and Cancel, and opens the page.
 */
export default function BuildTopicPage({ scope, label, compact = false }: { scope: TopicScope; label: string; compact?: boolean }) {
  const navigate = useNavigate()
  const [phase, setPhase] = useState<'idle' | 'estimating' | 'confirm'>('idle')
  const [estimate, setEstimate] = useState<TopicEstimate | null>(null)
  const [note, setNote] = useState<string | null>(null)

  const { run, start, cancel } = useActionJob({
    itemId: topicScopeKey(scope),
    kind: 'topic-page',
    launch: () => generateTopicPage(scope),
    onCompleted: (job) => {
      const d = job.details
      if (d?.found && d.itemId) { navigate(`/item/${d.itemId}`); return }
      setNote(d?.reason === 'no_sources' ? NO_SOURCES : NOT_ENOUGH)
    },
  })

  const begin = async () => {
    setNote(null)
    setPhase('estimating')
    try {
      const e = await estimateTopicPage(scope)
      if (e.sources === 0) { setPhase('idle'); setNote(NO_SOURCES + (e.leftOut > 0 ? ` ${e.leftOut} private note${e.leftOut === 1 ? ' is' : 's are'} left out of a cloud run.` : '')); return }
      setEstimate(e)
      setPhase('confirm')
    } catch (err) {
      setPhase('idle')
      toast.error(err instanceof Error ? err.message : 'Could not prepare the page')
    }
  }

  const go = async () => {
    setPhase('idle')
    try { await start({}) } catch (err) { toast.error(err instanceof Error ? err.message : 'Could not start') }
  }

  if (run.running) {
    return (
      <div role="status" className="flex flex-col gap-2 rounded-xl border border-white/10 bg-white/5 p-3 text-xs text-ink-muted">
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-2"><Loader2 size={14} className="animate-spin text-accent" />{run.label}</span>
          <button type="button" onClick={() => void cancel()} disabled={run.cancelling} className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-white/10 px-3 py-2 hover:text-ink disabled:opacity-40"><X size={13} />Cancel</button>
        </div>
        <div className="h-1.5 overflow-hidden rounded bg-white/10"><div className="h-full bg-accent transition-all" style={{ width: `${run.percent}%` }} /></div>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2">
      {phase === 'confirm' && estimate ? (
        <div className="flex flex-col gap-3 rounded-xl border border-white/10 bg-white/5 p-4 text-sm">
          <p className="text-ink">Build a summary page for “{label}” from {estimate.sources} note{estimate.sources === 1 ? '' : 's'} (about {estimate.approxTokens.toLocaleString()} tokens).</p>
          <p className="text-xs text-ink-muted">
            {estimate.cloud
              ? `These notes will be sent to your cloud AI provider. ${estimate.leftOut > 0 ? `${estimate.leftOut} private note${estimate.leftOut === 1 ? ' is' : 's are'} left out and will not leave this machine. ` : ''}`
              : 'This runs on your own computer; nothing is sent anywhere. '}
            Every line on the page has to point at a note, and the page waits for your approval before Ask uses it.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void go()} className="min-h-[44px] rounded-lg bg-accent px-4 py-2 text-xs font-medium text-bg hover:bg-accent-dark">{estimate.cloud ? 'Send and build' : 'Build page'}</button>
            <button type="button" onClick={() => setPhase('idle')} className="min-h-[44px] rounded-lg border border-white/10 px-4 py-2 text-xs text-ink-muted hover:text-ink">Cancel</button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => void begin()}
          disabled={phase === 'estimating'}
          className={`inline-flex min-h-[44px] items-center gap-2 self-start rounded-lg border border-white/10 px-3 py-2 text-ink-muted transition-colors hover:border-accent/30 hover:text-accent disabled:opacity-50 ${compact ? 'text-[11px]' : 'text-xs'}`}
        >
          {phase === 'estimating' ? <Loader2 size={14} className="animate-spin" /> : <BookOpenText size={14} />}
          Build topic page
        </button>
      )}
      {note && <p role="status" className="text-xs text-ink-muted">{note}</p>}
    </div>
  )
}
