import { retrieveItems, type RetrieveOptions, type RetrieveResult } from './retrievalService.js'
import { aiChat } from './ai.js'
import { allCloudSafe } from './cloudSafe.js'
import { saysNotKnown } from './askEvalMarking.js'
import { readTopicPage, topicPageStatus } from './topicPageStatus.js'
import logger from '../lib/logger.js'
import type { Item, AskResponse } from '../../../shared/types.js'

export const RAG_SYSTEM_PROMPT = `You are Memex AI, a helpful personal knowledge assistant. 
Use the provided notes and items (the Context) to answer the user's question.

Rules:
1. Answer strictly based on the Context. If the information isn't there, say you don't know.
2. Include citations in the format [1], [2] at the end of relevant sentences.
3. Be concise but thorough.
4. If multiple sources conflict, mention both.
5. Do not invent facts or mention things outside your provided Context.`

/** Added to the system prompt only when a topic-page summary is in the context. */
export const SUMMARY_RULE = `
6. Items labelled "Summary (AI-written, not a note)" are pointers written by an AI from the notes. Prefer the notes themselves, and never cite a summary on its own for a specific fact.`

/** The most topic pages Ask puts in one context. */
export const MAX_SUMMARIES = 2

export const isTopicPage = (item: Item): boolean => !!readTopicPage(item.structured)

/**
 * Which retrieved items Ask may use (Phase 11, S5.7). An ordinary item always. A topic page only when the user approved it
 * AND the notes behind it have not changed since (an unapproved or stale page is invisible to Ask); failure to check means no.
 * Originals come first, then at most two summaries, so a summary can never push a real note out of the context.
 */
export async function usableSources(
  items: Item[],
  pageUsable: (item: Item) => Promise<boolean> = defaultPageUsable,
): Promise<Item[]> {
  const originals = items.filter((i) => !isTopicPage(i))
  const pages: Item[] = []
  for (const page of items.filter(isTopicPage)) {
    if (pages.length >= MAX_SUMMARIES) break
    if (await pageUsable(page).catch(() => false)) pages.push(page)
  }
  return [...originals, ...pages]
}

async function defaultPageUsable(item: Item): Promise<boolean> {
  const page = readTopicPage(item.structured)
  if (!page || !item.reviewed) return false
  try {
    return !(await topicPageStatus(page)).stale
  } catch (err) {
    logger.warn({ err }, 'Could not check whether a topic page is up to date; leaving it out of Ask')
    return false
  }
}

/** Replaceable parts of Ask. Production passes nothing; the evaluation harness (`askEval.ts`) swaps in a deterministic
 *  retriever and a stub model so the whole pipeline can be scored without a database or an AI. */
export interface AskDeps {
  retrieve?: (opts: RetrieveOptions) => Promise<RetrieveResult>
  chat?: (prompt: string, system: string, opts: { task: 'ask'; cloudSafe: boolean; profile?: boolean }) => Promise<string>
  /** Decides whether a topic page may be used as a source. Production checks approval and staleness. */
  pageUsable?: (item: Item) => Promise<boolean>
}

/** The prompt Ask sends: numbered context blocks (title + the first 1000 characters), then the question. */
export function buildAskPrompt(question: string, sources: Item[]): string {
  const contextBlock = sources
    .map((s, i) => `[${i + 1}] Title: ${isTopicPage(s) ? 'Summary (AI-written, not a note): ' : ''}${s.title}
Content: ${s.content.slice(0, 1000)}
---`)
    .join('\n\n')
  return `Context:\n${contextBlock}\n\nQuestion: ${question}\n\nAnswer:`
}

export async function askKnowledge(question: string, deps: AskDeps = {}): Promise<AskResponse> {
  const retrieve = deps.retrieve ?? retrieveItems
  const chat =
    deps.chat ??
    ((prompt: string, system: string, opts: { task: 'ask'; cloudSafe: boolean; profile?: boolean }) =>
      aiChat(prompt, system, undefined, undefined, undefined, opts))

  // 1. Retrieve relevant context: top 10 by hybrid vector + full-text rank, keyword-only when no vectors can be used
  const retrieved = await retrieve({ query: question, limit: 10, requireVector: true })
  const semantic = retrieved.semantic
  const sources = await usableSources(retrieved.items, deps.pageUsable)

  if (sources.length === 0) {
    return {
      answer: "I couldn't find any relevant notes in your library to answer this question.",
      sources: [],
      semantic,
      known: false,
    }
  }

  // 2. Construct context for LLM
  const prompt = buildAskPrompt(question, sources)

  // 3. Generate synthesized answer
  // Uses the configured provider/model; stays on local Ollama if any retrieved source is private.
  const answer = await chat(prompt, sources.some(isTopicPage) ? RAG_SYSTEM_PROMPT + SUMMARY_RULE : RAG_SYSTEM_PROMPT, {
    task: 'ask',
    cloudSafe: allCloudSafe(sources),
    profile: true,
  })

  // The model is told to say it does not know; the phrase check is what turns that into a flag the app can act on.
  return {
    answer,
    sources,
    semantic,
    known: !saysNotKnown(answer),
  }
}
