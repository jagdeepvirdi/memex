import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { HelpCircle, Check, X, FilePlus2 } from 'lucide-react'
import { fetchGaps, updateGap } from '../../lib/api'
import type { AskGap } from '../../../../shared/types'

/**
 * Questions Ask could not answer (Phase 11, S2). Full list on the Ask page; `compact` is the Dashboard widget (how many are
 * open and how long the oldest has waited). Renders nothing while there are none, so an empty library shows no clutter.
 */
export default function GapsPanel({ compact = false }: { compact?: boolean }) {
  const [gaps, setGaps] = useState<AskGap[]>([])
  const navigate = useNavigate()

  useEffect(() => {
    let live = true
    fetchGaps().then(g => { if (live) setGaps(g) }).catch(() => undefined) // a missing table or an old server must not break the page
    return () => { live = false }
  }, [])

  if (gaps.length === 0) return null

  const resolve = async (gap: AskGap, status: 'answered' | 'dismissed' | 'open') => {
    setGaps(prev => prev.filter(g => g.id !== gap.id))
    await updateGap(gap.id, status, status === 'answered' ? gap.answeredByItemId : undefined).catch(() => undefined)
  }
  const addNote = (question: string) => window.dispatchEvent(new CustomEvent('memex:open-capture', { detail: { text: question } }))

  if (compact) {
    const oldest = gaps.reduce((a, b) => (a.firstAskedAt < b.firstAskedAt ? a : b))
    const days = Math.max(0, Math.floor((Date.now() - new Date(oldest.firstAskedAt).getTime()) / 86_400_000))
    const maybe = gaps.filter(g => g.status === 'maybe_answered').length
    return (
      <section className="flex flex-col gap-3 pb-4" aria-label="Unanswered questions">
        <div className="flex items-center gap-3">
          <HelpCircle size={20} className="text-amber-300" />
          <h3 className="font-display text-xl text-ink">Questions your notes can’t answer yet</h3>
        </div>
        <button type="button" onClick={() => navigate('/ask')} className="rounded-xl border border-white/10 bg-white/5 p-4 text-left text-sm text-ink-muted hover:border-accent/30">
          <span className="text-ink">{gaps.length} open</span>
          {maybe > 0 && <span> · {maybe} may be answered now</span>}
          <span> · the oldest has waited {days === 0 ? 'since today' : `${days} day${days === 1 ? '' : 's'}`}</span>
        </button>
      </section>
    )
  }

  return (
    <section className="mt-6 w-full max-w-lg text-left" aria-label="Unanswered questions">
      <h3 className="mb-2 flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest text-ink-muted"><HelpCircle size={12} />Not in your library yet ({gaps.length})</h3>
      <ul className="flex flex-col gap-2">
        {gaps.map(gap => (
          <li key={gap.id} className="rounded-xl border border-white/10 bg-white/5 p-3 text-sm">
            <p className="text-ink">{gap.question}</p>
            <p className="mt-1 text-[11px] text-ink-muted">
              {gap.timesAsked > 1 ? `Asked ${gap.timesAsked} times` : 'Asked once'}
              {gap.status === 'maybe_answered' && <span className="text-emerald-300"> · a new note may answer this</span>}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {gap.status === 'maybe_answered' && gap.answeredByItemId && (
                <button type="button" onClick={() => navigate(`/item/${gap.answeredByItemId}`)} className="min-h-[44px] rounded-lg border border-emerald-400/30 px-3 py-2 text-xs text-emerald-300">Open the note</button>
              )}
              {gap.status === 'maybe_answered'
                ? <button type="button" onClick={() => void resolve(gap, 'answered')} className="inline-flex min-h-[44px] items-center gap-1 rounded-lg bg-accent px-3 py-2 text-xs font-medium text-bg"><Check size={14} />Yes, answered</button>
                : <button type="button" onClick={() => addNote(gap.question)} className="inline-flex min-h-[44px] items-center gap-1 rounded-lg bg-accent px-3 py-2 text-xs font-medium text-bg"><FilePlus2 size={14} />Add a note</button>}
              {gap.status === 'maybe_answered' && (
                <button type="button" onClick={() => void resolve(gap, 'open')} className="min-h-[44px] rounded-lg border border-white/10 px-3 py-2 text-xs text-ink-muted">Not yet</button>
              )}
              <button type="button" onClick={() => void resolve(gap, 'dismissed')} className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-white/10 px-3 py-2 text-xs text-ink-muted hover:text-ink"><X size={14} />Dismiss</button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
