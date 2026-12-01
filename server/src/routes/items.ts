import { Router } from 'express'
import { z } from 'zod'
import pLimit from 'p-limit'
import rateLimit from 'express-rate-limit'
import AdmZip from 'adm-zip'
import { randomBytes } from 'crypto'
import { pool } from '../db/client.js'
import {
  fetchItem,
  setItemCategories,
  setItemTags,
  ITEM_SELECT_SQL,
  CLOUD_SAFE_COLS,
  rowToItem,
} from '../db/helpers.js'
import { classify, mapToCategories } from '../services/classifier.js'
import { cloudSafe, cloudSafeReason, describePrivacyReason, type CloudSafeItem } from '../services/cloudSafe.js'
import {
  ITEM_LIST_SELECT_SQL,
  applyClassificationResult,
  buildItemQuery,
  listItems,
  enrichItems,
  reprocessBulkItems,
  type ItemRow,
} from '../services/itemService.js'
import { trackRevision, aiActor, listRevisions, restoreRevision } from '../services/itemRevisions.js'
import { embedAndStoreItem, clearEmbeddingSkip, activeEmbeddingId } from '../services/embeddingService.js'
import { extractAndLinkEntities } from '../services/entityService.js'
import { queueRecipeExtraction } from '../services/autoRecipe.js'
import { MAX_NOTE_PLACES, createNotePlaces, planNotePlaces, toRawPlaces } from '../services/notePlaces.js'
import { stripHtml, verifyPlaces } from '../services/placeMining.js'
import { generateDigest } from '../services/digestService.js'
import { scrapeUrl } from '../services/scraper.js'
import { aiChat } from '../services/ai.js'
import { runExplainJob } from '../services/explainJob.js'
import { runExtractRecipeJob } from '../services/extractRecipeJob.js'
import { anotherAiJobRunning, createAiJob, EXPLAIN_JOB_KIND, EXTRACT_RECIPE_JOB_KIND, AI_JOB_BUSY_MESSAGE } from '../services/actionJobs.js'
import { describeActionError, actionErrorBody } from '../services/actionErrors.js'
import { fetchGithubRepo, GithubLookupError } from '../services/githubApi.js'
import { repoSlugFromStructured, parseGithubRepoUrl } from '../services/githubRepo.js'
import type { Item, ItemType, ItemSource, ItemIntent, ConnectedEntity } from '../../../shared/types.js'
import logger from '../lib/logger.js'

const router = Router()

// ── Zod schemas ───────────────────────────────────────────────────────────────

const ITEM_TYPES = ['note', 'recipe', 'media', 'spec', 'stock', 'password', 'link', 'book', 'place'] as const
const ITEM_SOURCES = ['keep', 'manual', 'url', 'youtube', 'instagram'] as const

const ITEM_INTENTS = ['actionable', 'reference', 'idea'] as const
const ITEM_PRIORITIES = ['essential', 'useful', 'skip'] as const

const createItemSchema = z.object({
  title: z.string().min(1).max(500).optional(),
  type: z.enum(ITEM_TYPES).optional(),
  content: z.string().min(1),
  categories: z.array(z.string()).optional(),
  tags: z.array(z.string()).optional(),
  source: z.enum(ITEM_SOURCES),
  sourceUrl: z.string().url().optional(),
  encrypted: z.boolean().optional(),
  structured: z.record(z.string(), z.unknown()).optional(),
  intent: z.enum(ITEM_INTENTS).optional(),
  priority: z.enum(ITEM_PRIORITIES).nullable().optional(),
  confidence: z.number().min(0).max(100).optional(),
  reviewed: z.boolean().optional(),
  /** Places the user kept from the capture preview; each becomes its own item linked to this note. */
  places: z.array(z.object({
    name: z.string().min(1).max(100),
    type: z.enum(['restaurant', 'cafe', 'hotel', 'attraction', 'destination', 'other']),
    city: z.string().max(100).optional(),
    country: z.string().max(100).optional(),
    address: z.string().max(300).optional(),
    mapsUrl: z.string().url().max(500).optional(),
    confidence: z.number().min(0).max(100),
  })).max(MAX_NOTE_PLACES).optional(),
  placesModel: z.string().max(100).optional(),
})

const updateItemSchema = z.object({
  title: z.string().min(1).max(500).optional(),
  content: z.string().min(1).optional(),
  categories: z.array(z.string()).optional(),
  tags: z.array(z.string()).optional(),
  structured: z.record(z.string(), z.unknown()).optional(),
  deleted: z.boolean().optional(),
  reviewed: z.boolean().optional(),
  confidence: z.number().nullable().optional(),
  remindAt: z.string().datetime().nullable().optional(),
  intent: z.enum(ITEM_INTENTS).optional(),
  priority: z.enum(ITEM_PRIORITIES).nullable().optional(),
})

const listQuerySchema = z.object({
  type: z.enum(ITEM_TYPES).optional(),
  category: z.string().optional(),
  tag: z.string().optional(),
  q: z.string().optional(),
  deleted: z.coerce.boolean().default(false),
  unreviewed: z.coerce.boolean().default(false),
  reviewed: z.coerce.boolean().optional(),
  pendingEnrichment: z.coerce.boolean().default(false),
  enriched: z.coerce.boolean().default(false),
  hasReminder: z.coerce.boolean().default(false),
  maxConfidence: z.coerce.number().int().min(0).max(100).optional(),
  priority: z.enum([...ITEM_PRIORITIES, 'none']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
})

// ── GET /api/items ────────────────────────────────────────────────────────────

router.get('/', async (req, res) => {
  const parsed = listQuerySchema.safeParse(req.query)
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid query parameters', details: parsed.error.flatten() })
    return
  }

  try {
    const result = await listItems(parsed.data)
    res.json({
      items: result.items,
      total: result.total,
      limit: parsed.data.limit,
      offset: parsed.data.offset,
    })
  } catch (err) {
    logger.error(err, 'GET /api/items error')
    res.status(500).json({ error: 'Failed to fetch items' })
  }
})

// ── POST /api/items ───────────────────────────────────────────────────────────

router.post('/', async (req, res) => {
  const parsed = createItemSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request body', details: parsed.error.flatten() })
    return
  }

  const body = parsed.data
  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    // Auto-classify if no type/title provided
    let type = body.type
    let title = body.title
    let categories = body.categories ?? []
    let tags = body.tags ?? []
    let structured = body.structured ?? {}
    let intent = body.intent
    let confidence = body.confidence
    // An explicit flag wins: AI-classified previews are sent with reviewed=false so they land in the
    // review queue. Without one, supplying both type and title means the user chose them themselves.
    let reviewed = body.reviewed ?? !!(body.type && body.title)

    if (!type || !title) {
      const classification = await classify(body.content)
      type = type ?? classification.type
      title = title ?? classification.title
      tags = tags.length > 0 ? tags : classification.tags
      structured = Object.keys(structured).length > 0 ? structured : classification.structured
      intent = intent ?? classification.intent
      confidence = confidence ?? classification.confidence

      if (categories.length === 0) {
        categories =
          classification.categories.length > 0
            ? classification.categories
            : mapToCategories(type, structured)
      }
      reviewed = false // AI did the heavy lifting, user should review
    }

    const insertResult = await client.query<{ id: string }>(
      `INSERT INTO items (title, type, content, structured, source, source_url, encrypted, reviewed, intent, priority, confidence)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING id`,
      [
        title ?? 'Untitled',
        type ?? 'note',
        body.content,
        JSON.stringify(structured),
        body.source,
        body.sourceUrl ?? null,
        body.encrypted ?? false,
        reviewed,
        intent ?? null,
        body.priority ?? null,
        confidence ?? null,
      ],
    )

    const itemId = insertResult.rows[0].id

    if (categories.length > 0) {
      await setItemCategories(client, itemId, categories)
    }
    if (tags.length > 0) {
      await setItemTags(client, itemId, tags)
    }

    // Places the user kept from the preview become their own items. The names are checked against the note again
    // (the client is not trusted to invent places) and against the Places table (a double submit creates nothing).
    let newPlaces: Item[] = []
    if (body.places && body.places.length > 0) {
      const named = (structured as { name?: unknown }).name
      const verified = verifyPlaces(`${title ?? ''}\n${stripHtml(body.content)}`, toRawPlaces(body.places)).places
      const fresh = await planNotePlaces(client, verified, {
        title: title ?? 'Untitled', id: itemId, ...(typeof named === 'string' ? { name: named } : {}),
      })
      newPlaces = await createNotePlaces(client, itemId, fresh, body.placesModel)
    }

    await client.query('COMMIT')

    // Best effort, after the commit (autocommit): a failed link must never undo the save.
    await extractAndLinkEntities(client, itemId, type ?? 'note', structured)

    const item = await fetchItem(client, itemId)

    if (item) {
      void embedAndStoreItem(item)
      // A saved recipe video (or a Food link) has its recipe extracted in the background; the saved item is not touched
      // beyond a status note, and the Extract recipe button still works for anything this skips.
      void queueRecipeExtraction(item).catch(() => {})
    }

    for (const placeItem of newPlaces) {
      await extractAndLinkEntities(client, placeItem.id, placeItem.type, placeItem.structured)
      void embedAndStoreItem(placeItem)
    }

    res.status(201).json(item)
  } catch (err) {
    await client.query('ROLLBACK')
    logger.error(err, 'POST /api/items error')
    res.status(500).json({ error: 'Failed to create item' })
  } finally {
    client.release()
  }
})

// ... (stats, related, versions, single-fetch routes) ...

// ── PUT /api/items/review-all ────────────────────────────────────────────────

router.put('/review-all', async (req, res) => {
  try {
    const { rowCount } = await pool.query(
      `UPDATE items 
       SET reviewed = TRUE, updated_at = NOW() 
       WHERE reviewed = FALSE 
         AND deleted_at IS NULL 
         AND source = 'keep'
         AND structured != '{}'::jsonb`
    )
    res.json({ count: rowCount })
  } catch (err) {
    logger.error(err, 'PUT /api/items/review-all error')
    res.status(500).json({ error: 'Failed to review items' })
  }
})

import { generateInsights } from '../services/insightService.js'
import { getRediscoveryItems } from '../services/rediscoveryService.js'

// ── GET /api/items/insights ──────────────────────────────────────────────────

router.get('/insights', async (_req, res) => {
  try {
    const insights = await generateInsights()
    res.json(insights)
  } catch (err) {
    logger.error(err, 'GET /api/items/insights error')
    res.status(500).json({ error: 'Failed to generate insights' })
  }
})

// ── GET /api/items/rediscover ────────────────────────────────────────────────

router.get('/rediscover', async (_req, res) => {
  try {
    const items = await getRediscoveryItems()
    res.json(items)
  } catch (err) {
    logger.error(err, 'GET /api/items/rediscover error')
    res.status(500).json({ error: 'Failed to fetch rediscovery items' })
  }
})

// ── GET /api/items/stats ───────────────────────────────────────────────────────

// Re-queue all unclassified Keep items through Ollama
router.post('/enrich', async (_req, res) => {
  try {
    const result = await enrichItems()
    res.json(result)
  } catch (err) {
    logger.error(err, 'POST /api/items/enrich error')
    res.status(500).json({ error: 'Failed to enrich items' })
  }
})

// Items from Keep that still have empty structured data = not yet AI-classified
router.get('/enrichment', async (_req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT
        COUNT(*) FILTER (WHERE structured = '{}'::jsonb) AS pending,
        COUNT(*) AS total
      FROM items
      WHERE source = 'keep' AND deleted_at IS NULL
    `)
    res.json({
      pending: parseInt(rows[0].pending, 10),
      total:   parseInt(rows[0].total,   10),
    })
  } catch (err) {
    logger.error(err, 'GET /api/items/enrichment error')
    res.status(500).json({ error: 'Failed to fetch enrichment status' })
  }
})

router.get('/stats', async (_req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT
        COUNT(*)                                                           AS total,
        COUNT(*) FILTER (WHERE structured != '{}'::jsonb)                 AS ai_enriched,
        COUNT(*) FILTER (WHERE structured  = '{}'::jsonb)                 AS pending_ai,
        COUNT(*) FILTER (WHERE reviewed = TRUE)                           AS reviewed,
        COUNT(*) FILTER (WHERE reviewed = FALSE)                          AS unreviewed,
        COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '24 hours') AS recent
      FROM items WHERE deleted_at IS NULL
    `)
    const typeResult = await pool.query('SELECT type, COUNT(*) FROM items WHERE deleted_at IS NULL GROUP BY type')
    const vaultResult = await pool.query('SELECT COUNT(*) FROM vault_items')

    const itemsByType: Record<string, number> = {}
    typeResult.rows.forEach(r => itemsByType[r.type] = parseInt(r.count, 10))

    res.json({
      totalItems:      parseInt(rows[0].total,       10),
      aiEnriched:      parseInt(rows[0].ai_enriched, 10),
      pendingAI:       parseInt(rows[0].pending_ai,  10),
      reviewed:        parseInt(rows[0].reviewed,    10),
      unreviewed:      parseInt(rows[0].unreviewed,  10),
      itemsByType,
      totalVaultItems: parseInt(vaultResult.rows[0].count, 10),
      recentActivity:  parseInt(rows[0].recent,      10),
    })
  } catch (err) {
    logger.error(err, 'GET /api/items/stats error')
    res.status(500).json({ error: 'Failed to fetch stats' })
  }
})

// ── GET /api/items/digest — weekly digest ────────────────────────────────────
// NOTE: must be registered before the parametric '/:id' route below, otherwise
// Express matches '/:id' with id="digest" and fails on the UUID lookup.

router.get('/digest', async (_req, res) => {
  try {
    const digest = await generateDigest()
    res.json(digest)
  } catch (err) {
    logger.error(err, 'GET /api/items/digest error')
    res.status(500).json({ error: 'Failed to generate digest' })
  }
})

// ── POST /api/items/reprocess-bulk — re-classify already-enriched items ──────
// Same logic as /enrich but targets structured != '{}'. Applies to unreviewed,
// logs to history-only for reviewed. Returns immediately, processes in background.

router.post('/reprocess-bulk', async (req, res) => {
  try {
    const filterAll = (req.body as Record<string, unknown>)?.filter === 'all'
    const result = await reprocessBulkItems(filterAll)
    res.json(result)
  } catch (err) {
    logger.error(err, 'POST /api/items/reprocess-bulk error')
    res.status(500).json({ error: 'Failed to reprocess items' })
  }
})

// ── PUT /api/items/bulk/priority — triage many items at once ──────────────────

const MAX_BULK_PRIORITY = 500
const bulkPrioritySchema = z.object({
  ids: z.array(z.guid()).min(1).max(MAX_BULK_PRIORITY),
  priority: z.enum(ITEM_PRIORITIES).nullable(),
})

router.put('/bulk/priority', async (req, res) => {
  const parsed = bulkPrioritySchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request body', details: parsed.error.flatten() })
    return
  }
  const { ids, priority } = parsed.data
  try {
    const { rowCount } = await pool.query(
      'UPDATE items SET priority = $1 WHERE id = ANY($2::uuid[]) AND deleted_at IS NULL',
      [priority, [...new Set(ids)]],
    )
    res.json({ count: rowCount })
  } catch (err) {
    logger.error(err, 'PUT /api/items/bulk/priority error')
    res.status(500).json({ error: 'Failed to update priority' })
  }
})

// ── DELETE /api/items/bulk (soft delete) ───────────────────────────────────────

router.delete('/bulk', async (req, res) => {
  const { ids } = req.body
  if (!Array.isArray(ids) || ids.length === 0) {
    res.status(400).json({ error: 'IDs array required' })
    return
  }
  try {
    const { rowCount } = await pool.query(
      'UPDATE items SET deleted_at = NOW() WHERE id = ANY($1) AND deleted_at IS NULL',
      [ids]
    )
    res.json({ count: rowCount })
  } catch (err) {
    logger.error(err, 'DELETE /api/items/bulk error')
    res.status(500).json({ error: 'Failed to delete items' })
  }
})

// ── POST /api/items/nl-filter — natural-language query → structured filter → items ──

import { parseNLFilter, SAFE_FIELDS } from '../services/nlFilterService.js'

router.post('/nl-filter', async (req, res) => {
  const { query } = req.body
  if (!query || typeof query !== 'string') {
    return res.status(400).json({ error: 'query is required' })
  }

  try {
    const parsedFilter = await parseNLFilter(query)

    const conditions: string[] = ['i.deleted_at IS NULL']
    const params: unknown[] = []
    let p = 1

    if (parsedFilter.type) {
      conditions.push(`i.type = $${p++}`)
      params.push(parsedFilter.type)
    }

    if (parsedFilter.searchQuery) {
      conditions.push(`(i.title ILIKE $${p} OR i.content ILIKE $${p})`)
      params.push(`%${parsedFilter.searchQuery}%`)
      p++
    }

    for (const [field, value] of Object.entries(parsedFilter.structuredFilters)) {
      if (!SAFE_FIELDS.has(field)) continue  // explicit route-level guard
      const fi = p++
      const vi = p++
      conditions.push(`jsonb_extract_path_text(i.structured, $${fi}) ILIKE $${vi}`)
      params.push(field)
      params.push(`%${value}%`)
    }

    const where = conditions.join(' AND ')

    const { rows: countRows } = await pool.query<{ total: string }>(
      `SELECT COUNT(*) AS total FROM items i WHERE ${where}`,
      params,
    )
    const total = parseInt(countRows[0].total, 10)

    const listSql = buildItemQuery({
      where,
      orderBy: 'i.created_at DESC',
      limit: '50'
    })
    const { rows } = await pool.query<ItemRow>(
      listSql,
      params,
    )

    res.json({ items: rows.map(rowToItem), total, parsedFilter })
  } catch (err) {
    logger.error(err, 'POST /api/items/nl-filter error')
    res.status(500).json({ error: 'NL filter failed' })
  }
})

// ── GET /api/items/reminders/due — items whose reminder has fired ─────────────

router.get('/reminders/due', async (_req, res) => {
  try {
    const sql = buildItemQuery({
      where: 'i.deleted_at IS NULL AND i.remind_at IS NOT NULL AND i.remind_at <= NOW()',
      orderBy: 'i.remind_at ASC'
    })
    const { rows } = await pool.query<ItemRow>(sql)
    res.json(rows.map(rowToItem))
  } catch (err) {
    logger.error(err, 'GET /api/items/reminders/due error')
    res.status(500).json({ error: 'Failed to fetch due reminders' })
  }
})

// ── GET /api/items/export/obsidian — ZIP of Markdown files with YAML frontmatter ──

function sanitizeFilename(title: string): string {
  return title
    .replace(/[/\\:*?"<>|]/g, '-')   // replace filesystem-unsafe chars
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100) || 'Untitled'
}

function toYamlValue(val: unknown, indent = ''): string {
  if (val === null || val === undefined) return '~'
  if (typeof val === 'boolean') return val ? 'true' : 'false'
  if (typeof val === 'number') return String(val)
  if (Array.isArray(val)) {
    if (val.length === 0) return '[]'
    return '\n' + val.map(v => `${indent}  - ${toYamlValue(v)}`).join('\n')
  }
  if (typeof val === 'object') {
    const lines = Object.entries(val as Record<string, unknown>)
      .filter(([, v]) => v !== null && v !== undefined)
      .map(([k, v]) => `${indent}  ${k}: ${toYamlValue(v, indent + '  ')}`)
    return lines.length ? '\n' + lines.join('\n') : '{}'
  }
  const str = String(val)
  // Quote if contains colon+space, leading special chars, or newlines
  if (/:\s|^[{[\-#*&!|>'"@`]|[\n\r]/.test(str)) {
    return `"${str.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`
  }
  return str
}

function itemToMarkdown(item: Record<string, unknown>): string {
  const structured = (item.structured as Record<string, unknown>) ?? {}
  const categories = (item.categories as string[]) ?? []
  const tags = (item.tags as string[]) ?? []

  const frontmatter: Record<string, unknown> = {
    title: item.title,
    type: item.type,
    source: item.source,
    ...(item.sourceUrl ? { sourceUrl: item.sourceUrl } : {}),
    created: item.createdAt,
    reviewed: item.reviewed,
    ...(item.confidence != null ? { confidence: item.confidence } : {}),
    ...(categories.length ? { categories } : {}),
    ...(tags.length ? { tags } : {}),
    // Flatten structured fields (exclude 'summary' — it goes in the body)
    ...Object.fromEntries(
      Object.entries(structured)
        .filter(([k]) => k !== 'summary')
        .filter(([, v]) => v !== null && v !== undefined && v !== '')
    ),
  }

  const yamlLines = Object.entries(frontmatter)
    .filter(([, v]) => v !== null && v !== undefined)
    .map(([k, v]) => `${k}: ${toYamlValue(v)}`)
    .join('\n')

  const summary = structured.summary ? `> ${structured.summary}\n\n` : ''
  const content = typeof item.content === 'string' ? item.content : ''

  return `---\n${yamlLines}\n---\n\n${summary}${content}`
}

router.get('/export/obsidian', async (_req, res) => {
  try {
    const sql = buildItemQuery({
      where: 'i.deleted_at IS NULL AND i.encrypted = FALSE',
      orderBy: 'i.created_at DESC'
    })
    const { rows } = await pool.query<ItemRow>(sql)

    const zip = new AdmZip()
    const usedFilenames = new Map<string, number>()

    for (const row of rows) {
      const item = {
        id: row.id,
        title: row.title,
        type: row.type,
        content: row.content,
        structured: row.structured,
        source: row.source,
        sourceUrl: row.source_url,
        reviewed: row.reviewed,
        confidence: row.confidence,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        categories: row.categories ?? [],
        tags: row.tags ?? [],
      }

      const baseName = sanitizeFilename(item.title)

      // Deduplicate filenames by appending a counter
      const count = usedFilenames.get(baseName) ?? 0
      usedFilenames.set(baseName, count + 1)
      const filename = count === 0 ? `${baseName}.md` : `${baseName} (${count}).md`

      const markdown = itemToMarkdown(item)
      zip.addFile(filename, Buffer.from(markdown, 'utf8'))
    }

    const zipBuffer = zip.toBuffer()
    const date = new Date().toISOString().split('T')[0]

    res.setHeader('Content-Type', 'application/zip')
    res.setHeader('Content-Disposition', `attachment; filename="memex-obsidian-${date}.zip"`)
    res.setHeader('Content-Length', zipBuffer.length)
    res.send(zipBuffer)

    logger.info(`[Export] Obsidian vault: ${rows.length} items → ${zipBuffer.length} bytes`)
  } catch (err) {
    logger.error(err, 'GET /api/items/export/obsidian error')
    res.status(500).json({ error: 'Export failed' })
  }
})

// ── GET /api/items/:id/related ───────────────────────────────────────────────

router.get('/:id/related', async (req, res) => {
  try {
    // Only vectors from the active embedding model are comparable; a vector from another model gives no related items.
    const activeModel = activeEmbeddingId()
    const { rows: itemRows } = await pool.query('SELECT embedding, embedding_model FROM items WHERE id = $1 AND deleted_at IS NULL', [req.params.id])
    if (itemRows.length === 0 || !itemRows[0].embedding) return res.json([])
    if (itemRows[0].embedding_model && itemRows[0].embedding_model !== activeModel) return res.json([])
    const embedding = itemRows[0].embedding
    const sql = buildItemQuery({
      where: 'i.id != $1 AND i.deleted_at IS NULL AND i.embedding IS NOT NULL AND i.embedding_model = $3',
      orderBy: 'i.embedding <=> $2::vector',
      limit: '5'
    })
    const { rows } = await pool.query<ItemRow>(sql, [req.params.id, JSON.stringify(embedding), activeModel])
    res.json(rows.map(rowToItem))
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch related items' })
  }
})

// ── GET /api/items/:id/entities — linked entities and the other items that share them ──

const CONNECTED_OTHERS_LIMIT = 5

router.get('/:id/entities', async (req, res) => {
  try {
    const { rows: links } = await pool.query<{ id: string; name: string; type: ConnectedEntity['type']; role: string | null }>(
      `SELECT e.id, e.name, e.type, ie.role
       FROM item_entities ie
       JOIN entities e ON e.id = ie.entity_id
       JOIN items i ON i.id = ie.item_id AND i.deleted_at IS NULL AND i.encrypted = false
       WHERE ie.item_id = $1
       ORDER BY e.name`,
      [req.params.id],
    )
    if (links.length === 0) {
      res.json([])
      return
    }

    const byId = new Map<string, ConnectedEntity>()
    for (const l of links) {
      const existing = byId.get(l.id)
      if (existing) {
        if (l.role && !existing.roles.includes(l.role)) existing.roles.push(l.role)
      } else {
        byId.set(l.id, { id: l.id, name: l.name, type: l.type, roles: l.role ? [l.role] : [], total: 0, others: [] })
      }
    }

    // Other items per entity: distinct (an item can link one entity under several roles), live and
    // not encrypted, newest first. `total` counts them all; `others` is capped.
    const { rows: shared } = await pool.query<{ entity_id: string; id: string; title: string; type: ItemType; total: string }>(
      `SELECT entity_id, id, title, type, total FROM (
         SELECT x.entity_id, i.id, i.title, i.type,
                COUNT(*) OVER (PARTITION BY x.entity_id) AS total,
                ROW_NUMBER() OVER (PARTITION BY x.entity_id ORDER BY i.created_at DESC) AS rn
         FROM (SELECT DISTINCT entity_id, item_id FROM item_entities
               WHERE entity_id = ANY($1::uuid[]) AND item_id <> $2) x
         JOIN items i ON i.id = x.item_id AND i.deleted_at IS NULL AND i.encrypted = false
       ) ranked
       WHERE rn <= $3
       ORDER BY entity_id, rn`,
      [[...byId.keys()], req.params.id, CONNECTED_OTHERS_LIMIT],
    )
    for (const s of shared) {
      const ent = byId.get(s.entity_id)
      if (!ent) continue
      ent.total = parseInt(s.total, 10)
      ent.others.push({ id: s.id, title: s.title, type: s.type })
    }

    // Entities that connect to other items first, then by name.
    res.json([...byId.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)))
  } catch (err) {
    logger.error(err, 'GET /api/items/:id/entities error')
    res.status(500).json({ error: 'Failed to fetch connected entities' })
  }
})

// ── GET /api/items/:id/derived — items extracted from this one (e.g. recipes from a video) ──

router.get('/:id/derived', async (req, res) => {
  try {
    const sql = buildItemQuery({
      where: 'i.derived_from = $1 AND i.deleted_at IS NULL',
      orderBy: 'i.created_at DESC',
      limit: '20',
    })
    const { rows } = await pool.query<ItemRow>(sql, [req.params.id])
    res.json(rows.map(rowToItem))
  } catch (err) {
    logger.error(err, 'GET /api/items/:id/derived error')
    res.status(500).json({ error: 'Failed to fetch derived items' })
  }
})

// ── GET /api/items/:id/extractions ───────────────────────────────────────────

router.get('/:id/extractions', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, model, type, title, summary, structured, categories, tags, confidence, applied, created_at
       FROM item_extractions
       WHERE item_id = $1
       ORDER BY created_at DESC`,
      [req.params.id]
    )
    res.json(rows)
  } catch (err) {
    logger.error(err, 'GET /api/items/:id/extractions error')
    res.status(500).json({ error: 'Failed to fetch extraction history' })
  }
})

// ── POST /api/items/:id/apply-extraction/:extractionId ───────────────────────

router.post('/:id/apply-extraction/:extractionId', async (req, res) => {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    // Load extraction
    const { rows: extRows } = await client.query(
      `SELECT * FROM item_extractions WHERE id = $1 AND item_id = $2`,
      [req.params.extractionId, req.params.id]
    )
    if (extRows.length === 0) {
      await client.query('ROLLBACK')
      res.status(404).json({ error: 'Extraction not found' })
      return
    }
    const ext = extRows[0]

    // Apply to item (a tracked change: the user can go back)
    await trackRevision(client, req.params.id, aiActor(ext.model), async () => {
    await client.query(
      `UPDATE items
       SET type=$1, title=$2, structured=$3, extraction_model=$4, confidence=$5, updated_at=NOW()
       WHERE id=$6`,
      [ext.type, ext.title, JSON.stringify(ext.structured), ext.model, ext.confidence, req.params.id]
    )
    if (ext.tags?.length > 0) await setItemTags(client, req.params.id, ext.tags)
    if (ext.categories?.length > 0) await setItemCategories(client, req.params.id, ext.categories)
    await extractAndLinkEntities(client, req.params.id, ext.type, ext.structured)
    })

    // Update applied flags
    await client.query('UPDATE item_extractions SET applied = FALSE WHERE item_id = $1', [req.params.id])
    await client.query('UPDATE item_extractions SET applied = TRUE  WHERE id = $1', [req.params.extractionId])

    await client.query('COMMIT')

    const updated = await fetchItem(client, req.params.id)
    res.json(updated)
  } catch (err) {
    await client.query('ROLLBACK')
    logger.error(err, 'POST /api/items/:id/apply-extraction error')
    res.status(500).json({ error: 'Failed to apply extraction' })
  } finally {
    client.release()
  }
})

// ── POST /api/items/:id/re-classify — add a new extraction without applying ───

const reClassifyBody = z.object({ provider: z.enum(['ollama', 'claude', 'gemini', 'openai', 'groq']).optional() })

router.post('/:id/re-classify', async (req, res) => {
  const body = reClassifyBody.safeParse(req.body ?? {})
  if (!body.success) {
    res.status(400).json({ error: 'provider must be one of: ollama, claude, gemini, openai, groq' })
    return
  }
  // An explicit provider ("Redo with...") is a user choice: if it cannot be honoured (no key, no consent, a private item)
  // the request fails with the reason instead of quietly being answered by another model.
  const provider = body.data.provider
  try {
    const { rows: itemRows } = await pool.query<{ title: string; content: string } & CloudSafeItem>(
      `SELECT i.title, i.content, ${CLOUD_SAFE_COLS} FROM items i WHERE i.id=$1 AND i.deleted_at IS NULL`,
      [req.params.id]
    )
    if (itemRows.length === 0) {
      res.status(404).json({ error: 'Item not found' })
      return
    }
    const { title, content } = itemRows[0]
    const text = [title, content].filter(t => t?.trim()).join('\n\n')

    const result = await classify(text, { cloudSafe: cloudSafe(itemRows[0]), ...(provider ? { provider } : {}) })
    if (!result.title || result.title === 'Untitled') {
      result.title = title || content.split('\n')[0]?.slice(0, 80) || 'Untitled'
    }

    const structuredWithSummary = { ...result.structured, summary: result.summary }

    const { rows: extRows } = await pool.query<{ id: string }>(
      `INSERT INTO item_extractions
         (item_id, model, type, title, summary, structured, categories, tags, confidence, applied, intent)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,FALSE,$10)
       RETURNING id`,
      [req.params.id, result.model ?? 'unknown', result.type, result.title, result.summary,
       JSON.stringify(structuredWithSummary), result.categories, result.tags, result.confidence,
       result.intent ?? null]
    )

    const { rows: newExt } = await pool.query(
      `SELECT id, item_id, model, type, title, summary, structured, categories, tags, confidence, applied, intent, created_at
       FROM item_extractions WHERE id=$1`,
      [extRows[0].id]
    )

    res.status(201).json(newExt[0])
  } catch (err) {
    const known = describeActionError(err)
    if (known) {
      res.status(known.status).json(actionErrorBody(known))
      return
    }
    logger.error(err, 'POST /api/items/:id/re-classify error')
    res.status(500).json({ error: 'Re-classification failed' })
  }
})

// ── GET /api/items/:id/versions ───────────────────────────────────────────────

router.get('/:id/versions', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT id, title, content, created_at as "createdAt" FROM item_versions WHERE item_id = $1 ORDER BY created_at DESC', [req.params.id])
    res.json(rows)
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch versions' })
  }
})

// ── POST /api/items/:id/share — generate a public share token ────────────────

router.post('/:id/share', async (req, res) => {
  try {
    const token = randomBytes(20).toString('hex')
    const { rowCount, rows } = await pool.query<{ share_expires_at: Date }>(
      `UPDATE items
          SET public_token = $1, share_expires_at = NOW() + INTERVAL '7 days'
        WHERE id = $2 AND deleted_at IS NULL
        RETURNING share_expires_at`,
      [token, req.params.id],
    )
    if (rowCount === 0) return res.status(404).json({ error: 'Item not found' })
    res.json({ token, expiresAt: rows[0].share_expires_at })
  } catch (err) {
    logger.error(err, 'POST /api/items/:id/share error')
    res.status(500).json({ error: 'Failed to generate share token' })
  }
})

// ── DELETE /api/items/:id/share — revoke sharing ──────────────────────────────

router.delete('/:id/share', async (req, res) => {
  try {
    const { rowCount } = await pool.query(
      'UPDATE items SET public_token = NULL, share_expires_at = NULL WHERE id = $1 AND deleted_at IS NULL',
      [req.params.id],
    )
    if (rowCount === 0) return res.status(404).json({ error: 'Item not found' })
    res.status(204).send()
  } catch (err) {
    logger.error(err, 'DELETE /api/items/:id/share error')
    res.status(500).json({ error: 'Failed to revoke sharing' })
  }
})

// ── POST /api/items/:id/summarize-links ──────────────────────────────────────
// Extracts all URLs from the note's HTML content, fetches each via Jina,
// summarises with Ollama, and persists the results in structured.linkSummaries.
// Idempotent: if linkSummaries already exists the saved result is returned as-is.

function extractUrlsFromContent(html: string): string[] {
  const seen = new Set<string>()
  // href attributes from TipTap anchor nodes
  for (const m of html.matchAll(/href="(https?:\/\/[^"]+)"/g)) seen.add(m[1])
  // bare URLs in plain text (common in Google Keep notes)
  for (const m of html.matchAll(/https?:\/\/[^\s<>"')\]]+/g)) seen.add(m[0])
  return [...seen].slice(0, 5)
}

router.post('/:id/summarize-links', async (req, res) => {
  const client = await pool.connect()
  try {
    const item = await fetchItem(client, req.params.id)
    if (!item) { res.status(404).json({ error: 'Item not found' }); return }

    const structured = item.structured as Record<string, unknown>
    if (structured.linkSummaries) { res.json(item); return }

    const urls = extractUrlsFromContent(item.content)
    if (urls.length === 0) {
      res.status(400).json({ error: 'No URLs found in note content' })
      return
    }

    const limit = pLimit(3)
    const linkSummaries = await Promise.all(
      urls.map(url => limit(async () => {
        try {
          const scraped = await scrapeUrl(url)
          const summary = await aiChat(
            `Summarize the following webpage in 2-3 sentences:\n\nTitle: ${scraped.title}\n\n${scraped.content.slice(0, 3000)}`,
            'You are a concise summarizer. Return only the summary text, no preamble or labels.',
            undefined, undefined, undefined,
            { task: 'summarize_links', cloudSafe: cloudSafe(item) }
          )
          return { url, title: scraped.title, summary: summary.trim() }
        } catch {
          return { url, title: url, summary: 'Could not fetch content for this URL.' }
        }
      }))
    )

    await pool.query(
      'UPDATE items SET structured = $1, updated_at = NOW() WHERE id = $2',
      [JSON.stringify({ ...structured, linkSummaries }), req.params.id]
    )

    const updated = await fetchItem(client, req.params.id)
    res.json(updated)
  } catch (err) {
    logger.error(err, 'POST /api/items/:id/summarize-links error')
    res.status(500).json({ error: 'Failed to summarize links' })
  } finally {
    client.release()
  }
})

// ── On-demand AI actions: explain / extract recipe ────────────────────────────
// Both run only when the user clicks. They honour cloudSafe + Strict Local Mode via aiChat(), and a
// per-click `provider` is refused (not downgraded) if it can't be used.

const aiActionLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: Number(process.env.AI_ACTION_RATE_LIMIT_MAX ?? 10),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many AI requests. Slow down.' },
})

const aiActionSchema = z.object({
  provider: z.enum(['ollama', 'claude', 'gemini', 'openai', 'groq']).optional(),
  force: z.boolean().optional(),
})

interface ActionItemRow extends CloudSafeItem {
  id: string
  title: string
  content: string
  source: ItemSource
  source_url: string | null
  structured: Record<string, unknown> | null
}

async function loadActionItem(id: string): Promise<ActionItemRow | null> {
  const { rows } = await pool.query<ActionItemRow>(
    `SELECT i.id, i.title, i.content, i.source, i.source_url, i.structured, ${CLOUD_SAFE_COLS}
     FROM items i WHERE i.id = $1 AND i.deleted_at IS NULL`,
    [id],
  )
  return rows[0] ?? null
}

/** Maps service/provider failures to a status; returns false if the error isn't one we know. */
function sendActionError(res: import('express').Response, err: unknown): boolean {
  const info = describeActionError(err)
  if (!info) return false
  res.status(info.status).json(actionErrorBody(info))
  return true
}

// ── POST /api/items/:id/explain — starts a background job; the explanation is saved on the item ────
// Returns 202 { jobId } at once. Poll GET /api/ingest/jobs/:id (progress, then completed/failed); the explanation
// ends up in item.structured.explanation whether or not anyone is watching.

router.post('/:id/explain', aiActionLimiter, async (req, res) => {
  const body = aiActionSchema.safeParse(req.body ?? {})
  if (!body.success) {
    res.status(400).json({ error: 'Invalid request body', details: body.error.flatten() })
    return
  }
  try {
    const row = await loadActionItem(String(req.params.id))
    if (!row) { res.status(404).json({ error: 'Item not found' }); return }
    if (row.encrypted) { res.status(400).json({ error: 'Encrypted items cannot be explained' }); return }
    if (row.structured?.explanation && !body.data.force) {
      res.status(409).json({ error: 'This item already has an explanation', existing: true })
      return
    }

    // One AI job at a time: a local model runs them one after another anyway, and two at once just makes both slower.
    if (await anotherAiJobRunning()) {
      res.status(409).json({ error: AI_JOB_BUSY_MESSAGE, running: true })
      return
    }

    const jobId = await createAiJob(EXPLAIN_JOB_KIND, row.id)

    // Fire and forget: the runner records its own success or failure on the job.
    void runExplainJob({
      jobId,
      itemId: row.id,
      title: row.title,
      content: row.content,
      sourceUrl: row.source_url,
      provider: body.data.provider,
      cloudSafe: cloudSafe(row),
    })

    res.status(202).json({ jobId })
  } catch (err) {
    if (sendActionError(res, err)) return
    logger.error(err, 'POST /api/items/:id/explain error')
    res.status(500).json({ error: 'Failed to explain item' })
  }
})

// ── POST /api/items/:id/extract-recipe — starts a background job that creates a NEW linked recipe item ────
// Returns 202 { jobId } at once. Poll GET /api/ingest/jobs/:id; when it completes, details say `found` (with
// `recipeId` and `confidence`) or not (with `reason`). The source item is never modified.

router.post('/:id/extract-recipe', aiActionLimiter, async (req, res) => {
  const body = aiActionSchema.safeParse(req.body ?? {})
  if (!body.success) {
    res.status(400).json({ error: 'Invalid request body', details: body.error.flatten() })
    return
  }
  try {
    const row = await loadActionItem(String(req.params.id))
    if (!row) { res.status(404).json({ error: 'Item not found' }); return }
    if (row.encrypted) { res.status(400).json({ error: 'Encrypted items cannot be processed' }); return }

    if (!body.data.force) {
      const { rows: existing } = await pool.query<{ id: string }>(
        `SELECT id FROM items WHERE derived_from = $1 AND type = 'recipe' AND deleted_at IS NULL LIMIT 1`,
        [row.id],
      )
      if (existing[0]) {
        res.status(409).json({ error: 'A recipe was already extracted from this item', existingId: existing[0].id })
        return
      }
    }

    if (await anotherAiJobRunning()) {
      res.status(409).json({ error: AI_JOB_BUSY_MESSAGE, running: true })
      return
    }

    const jobId = await createAiJob(EXTRACT_RECIPE_JOB_KIND, row.id)

    // Fire and forget: the runner records its own success, "nothing found" or failure on the job.
    void runExtractRecipeJob({
      jobId,
      itemId: row.id,
      title: row.title,
      content: row.content,
      sourceUrl: row.source_url,
      source: row.source,
      provider: body.data.provider,
      cloudSafe: cloudSafe(row),
    })

    res.status(202).json({ jobId })
  } catch (err) {
    if (sendActionError(res, err)) return
    logger.error(err, 'POST /api/items/:id/extract-recipe error')
    res.status(500).json({ error: 'Failed to extract recipe' })
  }
})

// ── POST /api/items/:id/github — refresh stars / language / last push from the GitHub API ──────────
// Synchronous (one small request). Always asks GitHub afresh; never in Strict Local Mode. Saved on
// item.structured.github. Errors carry a message the UI can show as is.

const githubLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: Number(process.env.GITHUB_REFRESH_RATE_LIMIT_MAX ?? 20),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many refreshes. Slow down.' },
})

const GITHUB_STATUS: Record<GithubLookupError['kind'], number> = {
  invalid: 422, blocked: 409, not_found: 404, rate_limited: 429, unavailable: 502,
}

router.post('/:id/github', githubLimiter, async (req, res) => {
  try {
    const { rows } = await pool.query<{ id: string; encrypted: boolean; source_url: string | null; structured: Record<string, unknown> | null }>(
      'SELECT id, encrypted, source_url, structured FROM items WHERE id = $1 AND deleted_at IS NULL',
      [String(req.params.id)],
    )
    const row = rows[0]
    if (!row) { res.status(404).json({ error: 'Item not found' }); return }
    if (row.encrypted) { res.status(400).json({ error: 'Encrypted items cannot be processed' }); return }

    const fromUrl = row.source_url ? parseGithubRepoUrl(row.source_url) : null
    const slug = repoSlugFromStructured(row.structured ?? {}) ?? (fromUrl ? `${fromUrl.owner}/${fromUrl.repo}`.toLowerCase() : undefined)
    if (!slug) { res.status(422).json({ error: 'This item is not a GitHub repository.' }); return }

    let github
    try {
      github = await fetchGithubRepo(slug, { fresh: true })
    } catch (err) {
      if (err instanceof GithubLookupError) {
        res.status(GITHUB_STATUS[err.kind]).json({ error: err.message, kind: err.kind, ...(err.resetAt ? { resetAt: err.resetAt } : {}) })
        return
      }
      throw err
    }

    await pool.query(
      `UPDATE items
         SET structured = jsonb_set(COALESCE(structured, '{}'::jsonb), '{github}', $1::jsonb), updated_at = NOW()
       WHERE id = $2 AND deleted_at IS NULL`,
      [JSON.stringify(github), row.id],
    )
    const client = await pool.connect()
    try {
      res.json({ item: await fetchItem(client, row.id), github })
    } finally {
      client.release()
    }
  } catch (err) {
    logger.error(err, 'POST /api/items/:id/github error')
    res.status(500).json({ error: 'Failed to refresh GitHub info' })
  }
})

// ── GET /api/items/:id ────────────────────────────────────────────────────────

router.get('/:id', async (req, res) => {
  const client = await pool.connect()
  try {
    const item = await fetchItem(client, req.params.id)
    if (!item) return res.status(404).json({ error: 'Item not found' })
    // Say when this item never leaves the machine, and why (the same rule every cloud call applies).
    const reason = cloudSafeReason({ type: item.type, encrypted: item.encrypted, categories: item.categories, tags: item.tags, title: item.title, content: item.content })
    res.json(reason ? { ...item, localOnly: { reason, message: describePrivacyReason(reason) } } : item)
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch item' })
  } finally {
    client.release()
  }
})

// ── History (Phase 11, S4) ────────────────────────────────────────────────────

const REVISION_ID = z.guid()

router.get('/:id/history', async (req, res) => {
  const id = z.guid().safeParse(req.params.id)
  if (!id.success) return res.status(400).json({ error: 'Invalid id' })
  const client = await pool.connect()
  try {
    res.json(await listRevisions(client, id.data))
  } catch (err) {
    logger.error(err, 'GET /api/items/:id/history error')
    res.status(500).json({ error: 'Failed to load the history' })
  } finally {
    client.release()
  }
})

router.post('/:id/history/:revId/restore', async (req, res) => {
  const id = z.guid().safeParse(req.params.id)
  const revId = REVISION_ID.safeParse(req.params.revId)
  if (!id.success || !revId.success) return res.status(400).json({ error: 'Invalid id' })
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const out = await restoreRevision(client, id.data, revId.data)
    if (!out.ok) {
      await client.query('ROLLBACK')
      return res.status(out.status).json({ error: out.error })
    }
    await client.query('COMMIT')
    void embedAndStoreItem(out.item) // the text may have changed: embed it again (failure-soft)
    res.json(out.item)
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined)
    logger.error(err, 'POST /api/items/:id/history/:revId/restore error')
    res.status(500).json({ error: 'Failed to restore' })
  } finally {
    client.release()
  }
})

// ── PUT /api/items/:id ────────────────────────────────────────────────────────

router.put('/:id', async (req, res) => {
  const parsed = updateItemSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request body', details: parsed.error.flatten() })
    return
  }

  const { title, content, categories, tags, structured, deleted, reviewed, confidence, remindAt, intent, priority } = parsed.data
  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    const { rows } = await client.query<{ id: string }>(
      'SELECT id FROM items WHERE id = $1',
      [req.params.id],
    )
    if (rows.length === 0) {
      await client.query('ROLLBACK')
      res.status(404).json({ error: 'Item not found' })
      return
    }

    await trackRevision(client, req.params.id, 'user', async () => {
    const updates: string[] = []
    const params: unknown[] = []
    let p = 1

    if (title !== undefined) { updates.push(`title = $${p++}`); params.push(title) }
    if (content !== undefined) { updates.push(`content = $${p++}`); params.push(content) }
    if (structured !== undefined) { updates.push(`structured = $${p++}`); params.push(JSON.stringify(structured)) }
    if (reviewed !== undefined) { updates.push(`reviewed = $${p++}`); params.push(reviewed) }
    if (confidence !== undefined) { updates.push(`confidence = $${p++}`); params.push(confidence) }
    if (intent !== undefined) { updates.push(`intent = $${p++}`); params.push(intent) }
    if (priority !== undefined) { updates.push(`priority = $${p++}`); params.push(priority) }
    if (remindAt !== undefined) { updates.push(`remind_at = $${p++}`); params.push(remindAt ?? null) }
    if (deleted === false) { updates.push(`deleted_at = NULL`) }

    if (updates.length > 0) {
      updates.push(`updated_at = NOW()`)
      params.push(req.params.id)
      await client.query(
        `UPDATE items SET ${updates.join(', ')} WHERE id = $${p}`,
        params,
      )
    }

    if (categories !== undefined) {
      await setItemCategories(client, req.params.id, categories)
    }
    if (tags !== undefined) {
      await setItemTags(client, req.params.id, tags)
    }

    // Update entity graph links if structured data changed
    if (structured !== undefined) {
       const updated = await fetchItem(client, req.params.id);
       if (updated) {
          await extractAndLinkEntities(client, req.params.id, updated.type, updated.structured);
       }
    }
    })

    await client.query('COMMIT')

    const item = await fetchItem(client, req.params.id)

    if (content !== undefined && item) {
      void embedAndStoreItem(item)
    } else if ((tags !== undefined || categories !== undefined) && item) {
      // Tags/categories can decide whether an item may be sent to a cloud embedding model: let a skipped item be re-checked.
      void clearEmbeddingSkip(item.id)
    }

    res.json(item)
  } catch (err) {
    await client.query('ROLLBACK')
    logger.error(err, 'PUT /api/items/:id error')
    res.status(500).json({ error: 'Failed to update item' })
  } finally {
    client.release()
  }
})

// ── DELETE /api/items/:id (soft delete) ───────────────────────────────────────

router.delete('/:id', async (req, res) => {
  try {
    const { rowCount } = await pool.query(
      'UPDATE items SET deleted_at = NOW() WHERE id = $1 AND deleted_at IS NULL',
      [req.params.id],
    )
    if (rowCount === 0) {
      res.status(404).json({ error: 'Item not found' })
      return
    }
    res.status(204).send()
  } catch (err) {
    logger.error(err, 'DELETE /api/items/:id error')
    res.status(500).json({ error: 'Failed to delete item' })
  }
})

export default router
