// Is a topic page still up to date? (Phase 11, S5.5.) Worked out when someone looks at the page, never by a background job.
// A page is stale when a note it was built from was edited or is gone from the topic, or when a note in the topic was
// added or edited after the page was written. Editing the page itself never makes it stale (pages are not candidates).
import { selectCandidates, type TopicScope } from './topicPage.js'
import { cloudSafe } from './cloudSafe.js'

export interface StoredTopicPage {
  scopeKey: string
  scope: TopicScope
  sources: Array<{ id: string; title: string; updatedAt: string }>
  generatedAt: string
  leftOut?: number
}

export interface TopicPageStatus {
  stale: boolean
  /** Notes behind the page that were edited since. */
  changed: number
  /** Notes behind the page that are no longer in the topic (deleted, moved, encrypted). */
  removed: number
  /** Notes in the topic that are new or edited since the page was written and are not behind it. */
  added: number
}

/** Reads `structured.topicPage` defensively: anything that is not a usable page gives null. */
export function readTopicPage(structured: unknown): StoredTopicPage | null {
  const tp = (structured as { topicPage?: Partial<StoredTopicPage> } | null)?.topicPage
  if (!tp || typeof tp.scopeKey !== 'string' || !tp.scope || !Array.isArray(tp.sources) || typeof tp.generatedAt !== 'string') return null
  return tp as StoredTopicPage
}

const CHECK_LIMIT = 200

export async function topicPageStatus(page: StoredTopicPage): Promise<TopicPageStatus> {
  const candidates = await selectCandidates(page.scope, CHECK_LIMIT)
  const byId = new Map(candidates.map((c) => [c.id, c]))
  const behind = new Set(page.sources.map((s) => s.id))
  const generatedAt = new Date(page.generatedAt).getTime()
  // A cloud run left private notes out on purpose; they must not make the page look stale.
  const visible = (page.leftOut ?? 0) > 0 ? candidates.filter((c) => cloudSafe(c)) : candidates

  let changed = 0
  let removed = 0
  for (const s of page.sources) {
    const now = byId.get(s.id)
    if (!now) removed += 1
    else if (new Date(now.updatedAt).getTime() > new Date(s.updatedAt).getTime()) changed += 1
  }
  const added = visible.filter((c) => !behind.has(c.id) && new Date(c.updatedAt).getTime() > generatedAt).length
  return { stale: changed + removed + added > 0, changed, removed, added }
}
