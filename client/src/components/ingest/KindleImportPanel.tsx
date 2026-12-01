import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Loader2, Search, Check, AlertCircle, BookOpen } from 'lucide-react'
import { previewKindleImport, startKindleImport } from '../../lib/api'
import type { KindleEntryResult, KindleImportResponse } from '../../lib/api'

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

function EntryRow({ e }: { e: KindleEntryResult }) {
  const skipped = e.status === 'skipped'
  const note = skipped
    ? e.reason === 'limit-reached' ? 'Over the 300-book limit' : 'Already in Memex'
    : e.status === 'updated' ? `${plural(e.highlights, 'new highlight')}` : plural(e.highlights, 'highlight')
  return (
    <li
      data-testid={skipped ? 'entry-skipped' : 'entry-new'}
      className={`flex items-center gap-2 text-xs px-2 py-1.5 rounded ${skipped ? 'text-ink-muted/60' : 'text-ink'}`}
    >
      <span className="flex-1 min-w-0 truncate" title={e.author ? `${e.title} (${e.author})` : e.title}>
        {e.title}{e.author ? <span className="text-ink-muted"> · {e.author}</span> : null}
      </span>
      <span className={`shrink-0 text-[10px] ${skipped ? 'text-amber-400/80' : 'text-ink-muted'}`}>
        {note}
        {e.itemId && (e.status !== 'saved' || skipped) && (
          <>{' · '}<Link to={`/item/${e.itemId}`} className="underline hover:text-ink">view</Link></>
        )}
      </span>
    </li>
  )
}

/**
 * Import Kindle highlights from "My Clippings.txt". Preview shows each book and how many highlights would be added (nothing is
 * written); Import saves them. Importing a newer copy of the file later only adds what is new. No AI is used.
 */
export default function KindleImportPanel() {
  const [file, setFile] = useState<File | null>(null)
  const [plan, setPlan] = useState<KindleImportResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<KindleImportResponse | null>(null)

  const onPick = (f: File | null) => { setFile(f); setPlan(null); setError(null) }

  const handlePreview = async () => {
    if (!file) return
    setBusy(true); setError(null)
    try {
      setPlan(await previewKindleImport(file))
    } catch (err) {
      setPlan(null)
      setError(err instanceof Error ? err.message : 'Preview failed')
    } finally {
      setBusy(false)
    }
  }

  const handleImport = async () => {
    if (!file) return
    setBusy(true); setError(null)
    try {
      const res = await startKindleImport(file)
      setResult(res)
      if ((res.saved ?? 0) > 0) window.dispatchEvent(new Event('memex:item-captured'))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed')
    } finally {
      setBusy(false)
    }
  }

  const reset = () => { setFile(null); setPlan(null); setResult(null); setError(null) }

  if (result) {
    return (
      <div data-testid="kindle-result" className="flex flex-col gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-green-500/20 text-green-500 rounded-full flex items-center justify-center shrink-0">
            <Check size={20} />
          </div>
          <div>
            <p className="text-ink font-medium">
              {(result.saved ?? 0) === 0
                ? 'Nothing new to save'
                : `${plural(result.new, 'new book')}${result.updated > 0 ? `, ${plural(result.updated, 'book')} updated` : ''}`}
            </p>
            <p className="text-xs text-ink-muted">
              {(result.saved ?? 0) === 0
                ? 'Every highlight in that file is already in Memex.'
                : `${plural(result.highlightsToAdd, 'highlight')} added. They are in Media > Books, tagged from-kindle, waiting in your review queue.`}
            </p>
          </div>
        </div>
        <ul className="max-h-44 overflow-y-auto border border-white/5 rounded-lg p-1">
          {result.entries.map(e => <EntryRow key={e.index} e={e} />)}
        </ul>
        <button onClick={reset} className="self-start text-xs bg-white/5 hover:bg-white/10 text-ink border border-white/10 px-4 py-2 rounded-lg font-bold">
          Import more
        </button>
      </div>
    )
  }

  const changed = plan ? plan.new + plan.updated : 0
  return (
    <div className="flex flex-col gap-4">
      <div>
        <label htmlFor="kindle-file" className="block text-sm text-ink mb-1.5">Your Kindle clippings file (My Clippings.txt)</label>
        <input
          id="kindle-file"
          type="file"
          accept=".txt"
          disabled={busy}
          onChange={e => onPick(e.target.files?.[0] ?? null)}
          className="w-full text-sm text-ink-muted file:mr-3 file:rounded-lg file:border file:border-white/10 file:bg-white/5 file:px-3 file:py-2 file:text-ink hover:file:bg-white/10"
        />
        <p className="text-[11px] text-ink-muted mt-1.5 flex items-start gap-1.5">
          <BookOpen size={12} className="mt-0.5 shrink-0" />
          <span>Connect your Kindle by USB and copy <em>documents/My Clippings.txt</em>. One note per book, with its highlights and your notes. Import the file again later and only the new highlights are added. No AI is used and nothing is sent anywhere. English clippings only.</span>
        </p>
      </div>

      {plan && (
        <div data-testid="kindle-plan" className="space-y-2">
          <p className="text-sm text-ink">
            <span className="font-medium">{plural(plan.highlightsToAdd, 'highlight')}</span> to add across {plural(changed, 'book')}
            {plan.new > 0 && plan.updated > 0 && <span className="text-ink-muted"> ({plan.new} new, {plan.updated} updated)</span>}
            {plan.skipped > 0 && <span className="text-ink-muted"> · {plan.skipped} already saved</span>}
          </p>
          <ul className="max-h-44 overflow-y-auto border border-white/5 rounded-lg p-1">
            {plan.entries.map(e => <EntryRow key={e.index} e={e} />)}
          </ul>
        </div>
      )}

      {error && (
        <div role="alert" className="p-3 bg-red-400/10 border border-red-400/20 rounded-lg text-red-400 text-sm flex items-start gap-2">
          <AlertCircle size={16} className="shrink-0 mt-0.5" />
          <p>{error}</p>
        </div>
      )}

      <div className="flex gap-2">
        <button
          onClick={handlePreview}
          disabled={busy || !file}
          className="flex items-center justify-center gap-2 text-sm bg-white/5 hover:bg-white/10 text-ink border border-white/10 px-5 py-3 rounded-lg font-bold disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {busy && !plan ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />}
          Preview
        </button>
        <button
          onClick={handleImport}
          disabled={busy || !plan || changed === 0}
          className="flex-1 flex items-center justify-center gap-2 text-sm bg-accent hover:bg-accent-dark text-bg font-bold px-5 py-3 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {busy && plan ? <Loader2 size={16} className="animate-spin" /> : null}
          {plan ? `Import ${plural(plan.highlightsToAdd, 'highlight')}` : 'Import'}
        </button>
      </div>
    </div>
  )
}
