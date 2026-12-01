import { retrieveItems, type RetrieveOptions, type RetrieveResult } from './retrievalService.js'
import { aiChat } from './ai.js'
import { allCloudSafe } from './cloudSafe.js'
import { saysNotKnown } from './askEvalMarking.js'
import type { Item, AskResponse } from '../../../shared/types.js'

export const RAG_SYSTEM_PROMPT = `You are Memex AI, a helpful personal knowledge assistant. 
Use the provided notes and items (the Context) to answer the user's question.

Rules:
1. Answer strictly based on the Context. If the information isn't there, say you don't know.
2. Include citations in the format [1], [2] at the end of relevant sentences.
3. Be concise but thorough.
4. If multiple sources conflict, mention both.
5. Do not invent facts or mention things outside your provided Context.`

/** Replaceable parts of Ask. Production passes nothing; the evaluation harness (`askEval.ts`) swaps in a deterministic
 *  retriever and a stub model so the whole pipeline can be scored without a database or an AI. */
export interface AskDeps {
  retrieve?: (opts: RetrieveOptions) => Promise<RetrieveResult>
  chat?: (prompt: string, system: string, opts: { task: 'ask'; cloudSafe: boolean; profile?: boolean }) => Promise<string>
}

/** The prompt Ask sends: numbered context blocks (title + the first 1000 characters), then the question. */
export function buildAskPrompt(question: string, sources: Item[]): string {
  const contextBlock = sources
    .map((s, i) => `[${i + 1}] Title: ${s.title}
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
  const { items: sources, semantic } = await retrieve({ query: question, limit: 10, requireVector: true })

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
  const answer = await chat(prompt, RAG_SYSTEM_PROMPT, {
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
