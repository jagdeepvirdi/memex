import { useEffect, useState } from 'react'
import { Clock, RotateCcw, Bot, UserRound } from 'lucide-react'
import { toast } from 'sonner'
import { fetchItemHistory, restoreItemRevision } from '../../lib/api'
import type { Item, ItemRevision } from '../../../../shared/types'

const FIELD_LABEL: Record<string, string> = {
  title: 'title', type: 'type', content: 'text', structured: 'details', categories: 'categories', tags: 'tags',
}

/** "AI (gemini:gemini-3.8-flash)" / "You" / "Import" / "Memex" from an actor string. */
export function actorLabel(actor: string): string {
  if (actor === 'user') return 'You'
  if (actor.startsWith('ai:')) return `AI (${actor.slice(3)})`
  if (actor.startsWith('import:')) return `Import (${actor.slice(7)})`
  return 'Memex'
}

/**
 * Change history for one item (Phase 11, S4): who changed what and when, with Restore. Also the "changed by AI" badge:
 * shown when the most recent change was made by an AI and nobody has edited the item since, so a reviewed item that an
 * AI later rewrote does not go unnoticed. Renders nothing for an item with no history (including encrypted items).
 */
export default function ItemHistory({ item, onRestored }: { item: Item; onRestored: (item: Item) => void }) {
  const [revisions, setRevisions] = useState<ItemRevision[]>([])
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    fetchItemHistory(item.id).then(r => { if (live) setRevisions(r) }).catch(() => undefined) // an old server must not break the page
    return () => { live = false }
  }, [item.id, item.updatedAt])

  if (revisions.length === 0) return null
  const changedByAi = revisions[0].actor.startsWith('ai:')

  const restore = async (rev: ItemRevision) => {
    setBusy(rev.id)
    try {
      onRestored(await restoreItemRevision(item.id, rev.id))
      toast.success('Restored. The restore can be undone from this list too.')
    } catch {
      toast.error('Couldn’t restore that version.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex flex-col gap-3" aria-label="Change history">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => setOpen(v => !v)}
          aria-expanded={open}
          className="flex min-h-[44px] items-center gap-2 text-[10px] font-bold uppercase tracking-widest text-ink-muted transition-colors hover:text-ink"
        >
          <Clock size={12} /> Changes ({revisions.length})
        </button>
        {changedByAi && (
          <span role="status" className="flex items-center gap-1 rounded-md border border-amber-500/20 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-300">
            <Bot size={12} /> Last changed by AI{item.reviewed ? ' after you reviewed it' : ''}
          </span>
        )}
      </div>
      {open && (
        <ul className="flex flex-col gap-2">
          {revisions.map(rev => (
            <li key={rev.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-white/5 bg-white/5 px-4 py-3 text-xs">
              {rev.actor.startsWith('ai:') ? <Bot size={14} className="shrink-0 text-accent" /> : <UserRound size={14} className="shrink-0 text-ink-muted" />}
              <span className="flex-1 min-w-[10rem]">
                <span className="text-ink">{actorLabel(rev.actor)}</span>
                <span className="text-ink-muted"> changed the {rev.changedFields.map(f => FIELD_LABEL[f] ?? f).join(', ')} · {new Date(rev.createdAt).toLocaleString()}</span>
              </span>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void restore(rev)}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-white/10 px-3 py-2 text-ink-muted hover:text-ink disabled:opacity-40"
              >
                <RotateCcw size={13} /> Restore this version
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
