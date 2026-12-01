// ── Core item types ───────────────────────────────────────────────────────────

export type ItemType =
  | 'note'
  | 'recipe'
  | 'media'
  | 'spec'
  | 'stock'
  | 'password'
  | 'link'
  | 'book'
  | 'place'

export type ItemSource = 'keep' | 'manual' | 'url' | 'youtube' | 'instagram'

export type ItemIntent = 'actionable' | 'reference' | 'idea'

/** User-owned triage level. Unlike `intent` (AI-assigned), re-classifying never changes it. */
export type ItemPriority = 'essential' | 'useful' | 'skip'

export interface Item {
  id: string
  title: string
  type: ItemType
  content: string
  structured: StructuredData
  categories: string[]     // e.g. ['Food', 'Bakery', 'Cakes']
  tags: string[]
  source: ItemSource
  sourceUrl?: string
  embedding?: number[]     // nomic-embed-text vector, stored in pgvector
  createdAt: Date
  updatedAt: Date
  encrypted?: boolean
  reviewed: boolean
  confidence?: number
  intent?: ItemIntent
  priority?: ItemPriority | null
  /** Id of the item this one was derived from (e.g. recipe extracted from a video). */
  derivedFrom?: string | null
  /** `<provider>:<model>` of the AI that produced the current classification, e.g. `gemini:gemini-3.8-flash`. Absent: not AI-classified. */
  extractionModel?: string
  /** Set (on a single-item response) when this item is never sent to a cloud AI, and why. */
  localOnly?: { reason: 'encrypted' | 'password' | 'category' | 'tag' | 'content'; message: string }
  remindAt?: Date | null
  publicToken?: string | null
  shareExpiresAt?: Date | null
}

// ── Structured data per type ──────────────────────────────────────────────────

export type StructuredData =
  | RecipeData
  | MediaData
  | BookData
  | StockData
  | SpecData
  | PlaceData
  | Record<string, unknown>  // note, link, password — freeform

export interface RecipeData {
  ingredients: string[]
  steps: string[]
  servings?: string
  prepTime?: string
  cookTime?: string
  cuisine?: string
  mealType?: string
}

/** Developer knowledge saved from a link or caption (type stays 'link'). */
export type DevKnowledgeKind = 'repo' | 'prompt' | 'skill' | 'explainer' | 'tool'

/** Public facts about a GitHub repository, fetched from the GitHub API (see services/githubApi.ts). */
export interface GithubRepoMeta {
  /** Canonical `owner/repo`, lower-cased. */
  fullName: string
  stars: number
  forks: number
  language?: string
  /** GitHub's own one-line description (not the AI summary). */
  description?: string
  topics: string[]
  /** SPDX id, e.g. "MIT". */
  license?: string
  /** ISO time of the last push — the "is this maintained?" signal. */
  pushedAt?: string
  archived: boolean
  isFork: boolean
  htmlUrl?: string
  homepage?: string
  /** ISO time this was fetched; the UI shows how fresh it is. */
  fetchedAt: string
}

export interface RepoData {
  kind: DevKnowledgeKind
  repoName?: string        // "owner/repo"
  repoUrl?: string
  owner?: string
  creatorHandle?: string   // who posted it (e.g. an Instagram handle), without the leading @
  platform?: 'github' | 'instagram' | 'youtube' | 'web'
  whatItDoes?: string      // plain-English "what it is / what it's for"
  github?: GithubRepoMeta  // stars, language, last push… (when a lookup succeeded)
  promptText?: string      // for kind 'prompt' | 'skill'
  summary?: string
}

/** Structured explanation of a video/page, stored at `item.structured.explanation`. */
export interface ExplanationData {
  summary: string
  keyPoints: string[]
  /** Ordered how-to steps; empty when the source isn't instructional. */
  steps: string[]
  takeaways: string[]
  /** `<provider>:<model>` that produced it. */
  model: string
  generatedAt: string
  /** What the explanation was built from. */
  basis: 'transcript' | 'content' | 'description'
  /** True when the source text was cut (long video / page). */
  truncated: boolean
}

/** Optional per-click provider choice; omitted = the per-task default from Settings. */
export interface ExplainRequest {
  provider?: 'ollama' | 'claude' | 'gemini' | 'openai' | 'groq'
  /** Replace an existing explanation. */
  force?: boolean
}

/** Explaining runs as a background job: poll GET /api/ingest/jobs/:id, then re-read the item. */
export interface ExplainStartResponse {
  jobId: string
}

export interface ExtractRecipeRequest {
  provider?: 'ollama' | 'claude' | 'gemini' | 'openai' | 'groq'
  /** Create another recipe even if one was already extracted from this item. */
  force?: boolean
}

/** Extracting runs as a background job: poll GET /api/ingest/jobs/:id; its details say `found` (with `recipeId`) or not. */
export interface ExtractRecipeStartResponse {
  jobId: string
}

export interface MediaData {
  genre?: string
  year?: number
  director?: string
  cast?: string[]
  rating?: number
  watched?: boolean
  watchStatus?: 'watched' | 'want-to-watch' | 'watching'
  userRating?: number // 1-5
  streamingPlatform?: string
  summary?: string
}

export interface BookData {
  author?: string
  genre?: string
  year?: number
  status?: 'want-to-read' | 'reading' | 'read'
  userRating?: number // 1-5
  highlights?: string[]
  summary?: string
}

export interface PlaceData {
  name: string
  type: 'restaurant' | 'cafe' | 'hotel' | 'attraction' | 'destination' | 'other'
  cuisine?: string
  city?: string
  country?: string
  address?: string
  visitStatus: 'visited' | 'want-to-visit' | 'want-to-revisit'
  userRating?: number // 1-5
  priceRange?: '$' | '$$' | '$$$'
  notes?: string
  mapsUrl?: string
}

export interface StockData {
  ticker: string
  exchange?: string
}

export interface SpecData {
  [key: string]: string | number | boolean
}

export interface LinkSummary {
  url: string
  title: string
  summary: string
}

// ── Category tree ─────────────────────────────────────────────────────────────

export interface Category {
  id: string
  name: string
  parentId: string | null
  itemCount?: number
  children?: Category[]
}

export interface CategoryAnomaly {
  id: string
  name: string
  itemCount: number
  suggestedPath: string[]
  previewItems: Array<{ id: string; title: string; type: string }>
}

export interface RemapCategoryRequest {
  fromRootId: string
  toPath: string[]
}

export interface RemapCategoryResponse {
  remapped: number
}

// ── Tags ──────────────────────────────────────────────────────────────────────

export interface Tag {
  name: string
  itemCount: number
}

// ── Vault ─────────────────────────────────────────────────────────────────────

export interface VaultItem {
  id: string
  type: 'credential' | 'note'
  service: string
  url?: string
  username?: string
  ciphertext: string  // AES-256-GCM encrypted blob (base64)
  iv: string          // initialization vector (base64)
  createdAt: Date
  updatedAt: Date
}

export interface VaultMeta {
  salt: string  // PBKDF2 salt (base64), stored server-side, not secret
}

export interface VaultStatus {
  hasSetup: boolean
  salt?: string
  verifier?: string | null
  verifierIv?: string | null
}

// ── API request/response shapes ───────────────────────────────────────────────

/** A place found inside a note at capture time; the user keeps or drops it, and each kept one becomes its own item. */
export interface PlaceProposal {
  name: string
  type: 'restaurant' | 'cafe' | 'hotel' | 'attraction' | 'destination' | 'other'
  city?: string
  country?: string
  address?: string
  mapsUrl?: string
  /** A short snippet of the note around the name (shown to the user, never sent back). */
  evidence?: string
  confidence: number
}

export interface CreateItemRequest {
  /** Places the user kept from the capture preview (see `PlaceProposal`). */
  places?: PlaceProposal[]
  /** `<provider>:<model>` that found them, recorded on the created items. */
  placesModel?: string
  title?: string
  type?: ItemType
  content: string
  categories?: string[]
  tags?: string[]
  source: ItemSource
  sourceUrl?: string
  structured?: StructuredData
  intent?: ItemIntent
  priority?: ItemPriority | null
  confidence?: number
  /** Omit for the server default; send false for AI-classified captures so they enter the review queue. */
  reviewed?: boolean
}

export interface UpdateItemRequest {
  title?: string
  content?: string
  categories?: string[]
  tags?: string[]
  priority?: ItemPriority | null
  remindAt?: string | null  // ISO datetime string, null to clear
}

export interface IngestUrlRequest {
  url: string
}

export interface SimilarItem {
  id: string
  title: string
  type: ItemType
  similarity: number  // 0–1 cosine similarity
}

export interface IngestUrlResponse {
  preview: Omit<Item, 'id' | 'createdAt' | 'updatedAt' | 'embedding'>
  similarItems: SimilarItem[]
}

export interface SearchRequest {
  query: string
  type?: ItemType
  category?: string
  tag?: string
  limit?: number
}

export interface SearchResult {
  items: Item[]
  total: number
}

export interface ApiError {
  error: string
  details?: unknown
}

export interface HealthResponse {
  status: 'ok'
  service: string
  timestamp: string
}

export interface Insight {
  id: string
  title: string
  description: string
  type: 'event' | 'habit' | 'suggestion' | 'connection'
  icon?: string
  priority: number // 1-5
}

export interface StatsResponse {
  totalItems: number
  aiEnriched: number   // items Ollama has classified (structured != {})
  pendingAI: number    // items still waiting for AI enrichment
  reviewed: number     // items user has confirmed
  unreviewed: number   // items awaiting user review
  itemsByType: Record<ItemType, number>
  totalVaultItems: number
  recentActivity: number
}

// ── Weekly Digest ─────────────────────────────────────────────────────────────

export interface DigestConnection {
  item1: { id: string; title: string; type: string; summary: string }
  item2: { id: string; title: string; type: string; summary: string }
  insight: string
}

/** This week's saves grouped by the user's triage priority. */
export interface DigestPriority {
  counts: { essential: number; useful: number; skip: number; untriaged: number }
  /** Newest first, at most 5 each. */
  essential: Item[]
  useful: Item[]
}

export interface DigestResponse {
  period: string
  recentItems: Item[]
  byPriority: DigestPriority
  weekCount: number
  prevWeekCount: number
  onThisDay: RediscoveryItem | null
  connection: DigestConnection | null
}

// ── NL Filter ─────────────────────────────────────────────────────────────────

export interface ParsedFilter {
  type: ItemType | null
  searchQuery: string
  structuredFilters: Record<string, string>
}

export interface NLFilterResponse {
  items: Item[]
  total: number
  parsedFilter: ParsedFilter
}

// ── Data Provenance ───────────────────────────────────────────────────────────

export interface ItemExtraction {
  id: string
  item_id: string
  model: string
  type: ItemType
  title: string
  summary?: string
  structured: Record<string, unknown>
  categories: string[]
  tags: string[]
  confidence?: number
  intent?: ItemIntent
  applied: boolean
  created_at: string
}

// ── RAG Q&A ───────────────────────────────────────────────────────────────────

export interface AskRequest {
  question: string
}

export interface AskResponse {
  answer: string
  sources: Item[]
  /** false when the notes were found by keyword only (no usable embeddings), so recall may be weaker. */
  semantic?: boolean
  /** false when the library does not answer the question (no notes found, or the model said it does not know). */
  known?: boolean
  /** The recorded gap when `known` is false (see `AskGap`). Absent when recording failed. */
  gapId?: string
}

/** One entry of an item's change history (Phase 11, S4): the values BEFORE a change, for the fields that changed. */
export interface ItemRevision {
  id: string
  itemId: string
  createdAt: string
  /** 'user' | 'ai:<provider:model>' | 'import:<kind>' | 'system' */
  actor: string
  changedFields: Array<'title' | 'type' | 'content' | 'structured' | 'categories' | 'tags'>
  before: Record<string, unknown>
}

/** The user's "about me" and "this week" texts (Phase 11, S3). */
export interface Profile {
  about: string
  now: string
  nowUpdatedAt: string | null
  shareWithCloud: boolean
  /** "this week" is older than 14 days (server-computed). */
  nowStale?: boolean
  max: number
}

/** A question Ask could not answer from the library (Phase 11, S2). */
export type AskGapReason = 'no_sources' | 'low_relevance' | 'model_unknown' | 'user_flagged'
export type AskGapStatus = 'open' | 'maybe_answered' | 'answered' | 'dismissed'
export interface AskGap {
  id: string
  question: string
  reason: AskGapReason
  status: AskGapStatus
  timesAsked: number
  firstAskedAt: string
  lastAskedAt: string
  /** The note that now answers it (set when the user confirms). */
  answeredByItemId: string | null
}

// ── Rediscovery ───────────────────────────────────────────────────────────────

export interface RediscoveryItem {
  type: 'on-this-day' | 'random' | 'forgotten'
  reason: string
  item: Item
}

// ── Entities ──────────────────────────────────────────────────────────────────

export type EntityType = 'person' | 'place' | 'organization' | 'other'

export interface Entity {
  id: string
  name: string
  type: EntityType
  metadata: Record<string, any>
  created_at: string
  updated_at: string
}

/** An entity an item is linked to, with the other items that share it (GET /api/items/:id/entities). */
export interface ConnectedEntity {
  id: string
  name: string
  type: EntityType
  /** Every role this item has for the entity (e.g. ['director', 'cast']). */
  roles: string[]
  /** How many OTHER live, non-encrypted items link to this entity. */
  total: number
  /** Newest first, at most 5. */
  others: Array<{ id: string; title: string; type: ItemType }>
}

export interface ItemEntity {
  item_id: string
  entity_id: string
  role: string
  entity?: Entity // joined info
}
