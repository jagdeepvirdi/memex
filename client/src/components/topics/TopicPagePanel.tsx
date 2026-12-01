import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { BadgeCheck, Loader2, RefreshCw, TriangleAlert, X } from 'lucide-react'
import { toast } from 'sonner'
import { apiFetch, fetchTopicStatus, generateTopicPage, updateItem, type TopicScope, type TopicStatus } from '../../lib/api'
import { useActionJob } from '../item/useActionJob'
import { NOT_ENOUGH, NO_SOURCES } from './BuildTopicPage'
import type { Item } from '../../../../shared/types'

interface StoredPage {
  scope: TopicScope
  sources: Array<{ id: string; title: string }>
  sections: Array<{ heading: string; lines: Array<{ text: string; cites: number[] }> }>
  generatedAt: string
  model: string
  dropped: number
}

function readPage(item: Item): StoredPage | null {
  const tp = (item.structured as { topicPage?: StoredPage } | null)?.topicPage
  return tp && Array.isArray(tp.sections) && Array.isArray(tp.sources) && tp.scope ? tp : null
}

/**
 * A topic page on the Item page (Phase 11, S5.6): the verified lines with clickable citations, a banner when the notes
 * behind it changed (with Regenerate), and Approve. Until it is approved Ask does not use it.
 */
export default function TopicPagePanel({ item, onChanged }: { item: Item; onChanged: (item: Item) => void }) {
  const navigate = useNavigate()
  const page = readPage(item)
  const [status, setStatus] = useState<TopicStatus | null>(null)
  const [approving, setApproving] = useState(false)

  useEffect(() => {
    let live = true
    fetchTopicStatus(item.id).then(s => { if (live) setStatus(s) }).catch(() => { if (live) setStatus(null) }) // no status is not an error: just no banner
    return () => { live = false }
  }, [item.id, item.updatedAt])

  const { run, start, cancel } = useActionJob({
    itemId: item.id,
    kind: 'topic-page',
    launch: () => generateTopicPage(page!.scope),
    onCompleted: async (job) => {
      if (job.details?.found) onChanged(await apiFetch<Item>(`/items/${item.id}`))
      else toast.message(job.details?.reason === 'no_sources' ? NO_SOURCES : NOT_ENOUGH)
    },
  })

  if (!page) return null

  const approve = async () => {
    setApproving(true)
    try { onChanged(await updateItem(item.id, { reviewed: true })) }
    catch { toast.error('Could not approve the page. Try again.') }
    finally { setApproving(false) }
  }

  const cite = (n: number) => {
    const src = page.sources[n - 1]
    return (
      <button
        key={n}
        type="button"
        onClick={() => src && navigate(`/item/${src.id}`)}
        title={src?.title}
        aria-label={`Open source ${n}: ${src?.title ?? 'unknown'}`}
        className="mx-0.5 rounded px-1 text-[11px] font-medium text-accent hover:bg-accent/10"
      >[{n}]</button>
    )
  }

  return (
    <div className="flex flex-col gap-5">
      {item.reviewed
        ? status?.stale
          ? <p className="flex items-center gap-2 text-xs text-amber-200"><BadgeCheck size={14} />Approved, but Ask is not using this page while the notes behind it have changed. Regenerate it to bring it up to date.</p>
          : <p className="flex items-center gap-2 text-xs text-emerald-300"><BadgeCheck size={14} />Approved. Ask can use this page as a summary, ranked below your own notes.</p>
        : (
          <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/20 bg-amber-500/10 p-3 text-xs text-amber-200">
            <span>AI-written, not yet approved. Ask does not use it. Check the lines against their notes, then approve.</span>
            <button type="button" onClick={() => void approve()} disabled={approving} className="min-h-[44px] rounded-lg bg-accent px-4 py-2 font-medium text-bg disabled:opacity-50">{approving ? 'Approving…' : 'Approve'}</button>
          </div>
        )}

      {status?.stale && !run.running && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/5 p-3 text-xs text-ink-muted">
          <span className="flex items-center gap-2"><TriangleAlert size={14} className="text-amber-300" />Notes behind this page changed
            ({[status.changed && `${status.changed} edited`, status.removed && `${status.removed} removed`, status.added && `${status.added} new`].filter(Boolean).join(', ')}).
          </span>
          <button type="button" onClick={() => void start({}).catch(err => toast.error(err instanceof Error ? err.message : 'Could not start'))} className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-white/10 px-3 py-2 hover:text-ink"><RefreshCw size={13} />Regenerate</button>
        </div>
      )}

      {run.running && (
        <div role="status" className="flex flex-col gap-2 rounded-xl border border-white/10 bg-white/5 p-3 text-xs text-ink-muted">
          <div className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2"><Loader2 size={14} className="animate-spin text-accent" />{run.label}</span>
            <button type="button" onClick={() => void cancel()} disabled={run.cancelling} className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-white/10 px-3 py-2 hover:text-ink disabled:opacity-40"><X size={13} />Cancel</button>
          </div>
          <div className="h-1.5 overflow-hidden rounded bg-white/10"><div className="h-full bg-accent transition-all" style={{ width: `${run.percent}%` }} /></div>
        </div>
      )}

      {page.sections.map(section => (
        <section key={section.heading} className="flex flex-col gap-2">
          <h3 className="font-display text-lg text-ink">{section.heading}</h3>
          <ul className="flex flex-col gap-2">
            {section.lines.map((line, i) => (
              <li key={i} className="text-sm leading-relaxed text-ink">{line.text}{line.cites.map(cite)}</li>
            ))}
          </ul>
        </section>
      ))}

      <section className="flex flex-col gap-1 border-t border-white/5 pt-4">
        <h3 className="text-[10px] font-bold uppercase tracking-widest text-ink-muted">Sources</h3>
        <ol className="flex flex-col gap-1 text-xs text-ink-muted">
          {page.sources.map((s, i) => (
            <li key={s.id}>[{i + 1}] <button type="button" onClick={() => navigate(`/item/${s.id}`)} className="text-accent hover:underline">{s.title}</button></li>
          ))}
        </ol>
        <p className="mt-2 text-[11px] text-ink-muted">Written {new Date(page.generatedAt).toLocaleDateString()} by {page.model}.{page.dropped > 0 ? ` ${page.dropped} line${page.dropped === 1 ? '' : 's'} the notes did not support ${page.dropped === 1 ? 'was' : 'were'} removed.` : ''}</p>
      </section>
    </div>
  )
}
