/**
 * MCP full control P3 — the bulk operation history, read in one place: the history page (GET
 * /api/bulk-operations/history and /api/bulk-operations/:id/items, bulk-operations.routes.ts) and Claude's
 * `job-history` read call these.
 *
 * The jobs and their items come from BulkActionService (listJobs, listItems); the history adds who ran each job, by
 * name. Moved from the route without a change in behaviour (bulk-history.service.vitest.test.ts holds the route's
 * answers byte for byte). Rollback, retry and cancel are writes and stay in the route.
 */

import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { BulkActionService } from '../bulk-action.service.js'
import { bulkActorNames } from '../bulk-action-actor.js'
import { RESTRICTED_FIELDS } from '../../lib/auth/financial-fields.js'
import { FIELDS } from '@nexus/shared/permissions'

const bulkActionService = new BulkActionService(prisma)

/** The history's filters. `status` also takes 'active' (not finished yet) and 'terminal' (finished in any way). */
export interface BulkHistoryQuery {
  /** 50 by default, held between 1 and 100 (listJobs). */
  limit?: number
  status?: string
  actionType?: string
  /** HIST-2 — several kinds of run (OR). */
  actionTypes?: readonly string[]
  since?: Date
  /** HIST-2 — a run name, or a SKU in the run's items (case ignored). */
  q?: string
  /** HIST-2 — who started the runs (`createdBy` values). */
  createdBy?: readonly string[]
}

/** The newest bulk jobs, each with `createdByName`: who ran it (a person's name, or a label such as "Schedule"). */
export async function bulkHistory(filters: BulkHistoryQuery) {
  return bulkActionService.withActorNames(await bulkActionService.listJobs(filters))
}

/**
 * One job's items in the order they ran, each with its SKU and channel label (null when the product or listing has
 * since been deleted). `limit`: 200 by default, held between 1 and 1000 (listItems).
 */
export async function bulkJobItems(jobId: string, filters: { status?: string; limit?: number }) {
  return bulkActionService.listItems(jobId, filters)
}

/** HIST-2 — who has saved the sheet (the newest 500 saves' people), for Edits' Who filter: id + name. */
export async function sheetSaveActors(): Promise<Array<{ id: string; name: string }>> {
  const rows = await prisma.bulkOperation.findMany({ where: { ...SHEET_SAVE_WHERE, userId: { not: null } }, select: { userId: true }, orderBy: { createdAt: 'desc' }, take: 500 })
  const people = [...new Set(rows.map((r) => r.userId).filter((id): id is string => !!id))]
  const names = await bulkActorNames(prisma, people)
  return people.filter((id) => names.has(id)).map((id) => ({ id, name: names.get(id)! })).sort((a, b) => a.name.localeCompare(b.name))
}

/** HIST-2 — who has started runs (the newest 500 runs' actors), for History's Who filter: id + name. */
export async function bulkHistoryActors(): Promise<Array<{ id: string; name: string }>> {
  const rows = await prisma.bulkActionJob.findMany({
    where: { createdBy: { not: null } },
    select: { createdBy: true },
    orderBy: { createdAt: 'desc' },
    take: 500,
  })
  const ids = [...new Set(rows.map((r) => r.createdBy).filter((id): id is string => !!id))]
  const names = await bulkActorNames(prisma, ids)
  // Only actors with a name: a string a caller typed before 2026-10 is not shown as if it were someone.
  return ids.filter((id) => names.has(id)).map((id) => ({ id, name: names.get(id)! })).sort((a, b) => a.name.localeCompare(b.name))
}

// ── HIST-2 — sheet saves (History › Edits) ────────────────────────────────────────────────────────────────────────────
//
// Every save of the product sheet (the studio's, the bulk page's) is one or more `BulkOperation` rows written by the bulk
// writer (`products/bulk-edit.service.ts`, `bulk-edit-platform-batch.ts`): one per request, `changes` = the cells it
// asked for (`{ id, field, value, target }`), `errors` = the cells it refused. One sheet operation can be several
// requests: the DS batcher posts `${operationId}:${round}:${index}`, the bulk page splits a big price change into
// `${operationId}:p<n>`; each request stamps its own key. So History groups by the id BEFORE the first ':' (lead ruling
// HIST-2) — one line per operation. A row with no operationId (older rows, other callers) is its own line.
//
// What each cell was before and where it landed are on the audit rows the writer adds per saved cell
// (`bulk-edit-receipts.ts`: AuditLog, entityType Product, metadata.bulkOperationId / layer / channel / marketplace,
// `before` only for a shared cell it could read first). A refused cell has no audit row; a channel cell has no `before`.
//
// Which page made the save is `BulkOperation.source` (HIST-2b: the page's sender says so); null shows "—", never a guess.

/** The most lines one page of Edits holds. */
export const SHEET_SAVES_MAX = 100
/** Rows read per round while a page fills (a page stops at the first row of a line it cannot hold). */
const SAVE_ROWS_ROUND = 300

/** The rows that are sheet saves: the bulk writer's (no kind, a final status), never an import, upload or preview. */
const SHEET_SAVE_WHERE = { kind: null, status: { in: ['SUCCESS', 'PARTIAL', 'FAILED'] }, expiresAt: null, uploadFilename: null } satisfies Prisma.BulkOperationWhereInput

/** The line a save row belongs to: its operationId before the first ':', or the row itself when it has none. */
export function saveLineKey(row: { id: string; operationId: string | null }): string {
  return row.operationId ? `op:${row.operationId.split(':')[0]}` : `save:${row.id}`
}

type SaveRow = { id: string; operationId: string | null; userId: string | null; source: string | null; createdAt: Date; status: string; changes: unknown; errors: unknown }
type CellAsked = { id: string; field: string; target?: string }
type CellRefused = { id: string; field: string; error: string }

const cellsOf = (changes: unknown): CellAsked[] => (Array.isArray(changes) ? changes.filter((c): c is CellAsked => !!c && typeof c === 'object' && typeof (c as CellAsked).id === 'string' && typeof (c as CellAsked).field === 'string') : [])
const refusedOf = (errors: unknown): CellRefused[] => (Array.isArray(errors) ? errors.filter((e): e is CellRefused => !!e && typeof e === 'object' && typeof (e as CellRefused).field === 'string') : [])

const CHANNEL_WORDS: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy', WOOCOMMERCE: 'WooCommerce' }
/** "Shared product" · "Amazon · IT" · "Shopify". */
export function saveWhereWords(where: { layer?: unknown; channel?: unknown; marketplace?: unknown } | null): string | null {
  if (!where) return null
  if (where.layer !== 'channel' || typeof where.channel !== 'string') return 'Shared product'
  const ch = CHANNEL_WORDS[where.channel.toUpperCase()] ?? where.channel
  const mk = typeof where.marketplace === 'string' && where.marketplace && where.marketplace !== 'GLOBAL' ? ` · ${where.marketplace}` : ''
  return `${ch}${mk}`
}

export interface SheetSaveLine {
  /** The line's key (the detail read takes it). */
  key: string
  /** When the operation was saved (its first request) and its last request. */
  savedAt: string
  lastAt: string
  userId: string | null
  /** Who saved it: a person's name, or null when the save names nobody (shown as "—"). */
  who: string | null
  /** "Shared product", "Amazon · IT", several joined by ", "; null when no saved cell says where. */
  where: string | null
  products: number
  cells: number
  /** The fields it changed, by their sheet keys, in first-seen order. */
  fields: string[]
  saved: number
  refused: number
  /** The first refusal's reason (the line's note), or null. */
  firstRefusal: string | null
  requests: number
  /** HIST-2b — which page made it: 'studio' | 'bulk-operations'; null when the save did not say (shown "—"). */
  source: string | null
}

function lineOf(key: string, rows: readonly SaveRow[], names: ReadonlyMap<string, string>, whereById: ReadonlyMap<string, string>): SheetSaveLine {
  const asc = [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
  const products = new Set<string>()
  const fields: string[] = []
  let cells = 0
  let refused = 0
  let firstRefusal: string | null = null
  const wheres: string[] = []
  for (const row of asc) {
    const asked = cellsOf(row.changes)
    const no = refusedOf(row.errors)
    for (const c of asked) { products.add(c.id); if (!fields.includes(c.field)) fields.push(c.field) }
    for (const e of no) { if (e.id) products.add(e.id); if (!fields.includes(e.field)) fields.push(e.field) }
    // `changes` holds every cell asked on a refused request, only the stored ones on a saved request.
    const n = row.status === 'FAILED' ? Math.max(asked.length, no.length) : asked.length + no.length
    cells += n
    refused += row.status === 'FAILED' ? n : no.length
    if (!firstRefusal && no[0]?.error) firstRefusal = no[0].error
    const w = whereById.get(row.id)
    if (w && !wheres.includes(w)) wheres.push(w)
  }
  const userId = asc.find((r) => r.userId)?.userId ?? null
  return {
    key,
    savedAt: asc[0].createdAt.toISOString(),
    lastAt: asc[asc.length - 1].createdAt.toISOString(),
    userId,
    who: userId ? names.get(userId) ?? null : null,
    where: wheres.length ? wheres.join(', ') : null,
    products: products.size,
    cells,
    fields,
    saved: Math.max(0, cells - refused),
    refused,
    firstRefusal,
    requests: asc.length,
    source: asc.find((r) => r.source)?.source ?? null,
  }
}

/** Where each save row's cells landed, from the audit rows its saved cells wrote (one indexed read). */
async function whereOfRows(rows: readonly SaveRow[]): Promise<Map<string, string>> {
  const firstProduct = new Map<string, string>()
  for (const row of rows) { const c = cellsOf(row.changes)[0]; if (c && row.status !== 'FAILED') firstProduct.set(row.id, c.id) }
  if (firstProduct.size === 0) return new Map()
  const times = rows.map((r) => r.createdAt.getTime())
  const audits = await prisma.auditLog.findMany({
    where: {
      entityType: 'Product',
      entityId: { in: [...new Set(firstProduct.values())] },
      createdAt: { gte: new Date(Math.min(...times) - 60_000), lte: new Date(Math.max(...times) + 5 * 60_000) },
    },
    select: { metadata: true },
  })
  const out = new Map<string, string>()
  for (const a of audits) {
    const m = (a.metadata ?? {}) as Record<string, unknown>
    const id = typeof m.bulkOperationId === 'string' ? m.bulkOperationId : null
    if (!id || out.has(id) || !firstProduct.has(id)) continue
    const words = saveWhereWords(m)
    if (words) out.set(id, words)
  }
  return out
}

const cursorOf = (row: { createdAt: Date; id: string }) => `${row.createdAt.toISOString()}|${row.id}`
function parseCursor(cursor: string | undefined): { at: Date; id: string } | null {
  if (!cursor) return null
  const [iso, id] = cursor.split('|')
  const at = new Date(iso)
  return id && !Number.isNaN(at.getTime()) ? { at, id } : null
}

/**
 * One page of sheet saves, newest first, one line per operation (`limit` ≤ 100). `nextCursor` reads the next page,
 * null at the end. An operation's requests are written seconds apart and read together; only one interleaved with
 * another save exactly at the page's edge can show its last requests as a second line on the next page.
 */
export async function sheetSaves(input: { limit?: number; cursor?: string; userIds?: readonly string[]; since?: Date }): Promise<{ lines: SheetSaveLine[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(Math.floor(input.limit ?? 50), 1), SHEET_SAVES_MAX)
  let after = parseCursor(input.cursor)
  const byKey = new Map<string, SaveRow[]>()
  let nextCursor: string | null = null
  let lastTaken: SaveRow | null = null
  for (let round = 0; round < 10 && nextCursor === null; round++) {
    const batch = (await prisma.bulkOperation.findMany({
      where: {
        ...SHEET_SAVE_WHERE,
        ...(input.userIds?.length ? { userId: { in: [...input.userIds] } } : {}),
        ...(input.since ? { createdAt: { gte: input.since } } : {}),
        ...(after ? { OR: [{ createdAt: { lt: after.at } }, { createdAt: after.at, id: { lt: after.id } }] } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: SAVE_ROWS_ROUND,
      select: { id: true, operationId: true, userId: true, source: true, createdAt: true, status: true, changes: true, errors: true },
    })) as SaveRow[]
    for (const row of batch) {
      const key = saveLineKey(row)
      if (!byKey.has(key) && byKey.size === limit) { nextCursor = lastTaken ? cursorOf(lastTaken) : null; break }
      const list = byKey.get(key) ?? []
      list.push(row)
      byKey.set(key, list)
      lastTaken = row
    }
    if (nextCursor !== null || batch.length < SAVE_ROWS_ROUND) break
    after = { at: batch[batch.length - 1].createdAt, id: batch[batch.length - 1].id }
  }
  const all = [...byKey.values()].flat()
  const [names, whereById] = await Promise.all([
    bulkActorNames(prisma, all.map((r) => r.userId)),
    whereOfRows(all),
  ])
  return { lines: [...byKey.entries()].map(([key, rows]) => lineOf(key, rows, names, whereById)), nextCursor }
}

export interface SheetSaveCell {
  sku: string | null
  field: string
  /** Before → after; `withheld` (no cost right): neither is shown. `from` is null when the save could not read it first. */
  from: unknown
  to: unknown
  beforeKnown: boolean
  withheld: boolean
  where: string | null
  /** The refusal's reason for a refused cell; null for a saved one. */
  refused: string | null
}

export interface SheetSaveGroup { productId: string; name: string | null; sku: string | null; cells: SheetSaveCell[] }

/**
 * One operation's cells, grouped by product family (a variant under its parent), each before → after. `can` decides
 * which money fields this reader may see (`RESTRICTED_FIELDS`): a cost cell is withheld, never shown, without the right.
 */
export async function sheetSaveDetail(key: string, can: (permission: string) => boolean): Promise<{ line: SheetSaveLine; groups: SheetSaveGroup[]; channelBeforeMissing: boolean } | null> {
  const where = key.startsWith('save:')
    ? { id: key.slice(5) }
    : key.startsWith('op:') ? { OR: [{ operationId: key.slice(3) }, { operationId: { startsWith: `${key.slice(3)}:` } }] } : null
  if (!where) return null
  const rows = (await prisma.bulkOperation.findMany({
    where: { ...SHEET_SAVE_WHERE, ...where },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: 200,
    select: { id: true, operationId: true, userId: true, source: true, createdAt: true, status: true, changes: true, errors: true },
  })) as SaveRow[]
  if (rows.length === 0) return null
  const productIds = [...new Set(rows.flatMap((r) => [...cellsOf(r.changes).map((c) => c.id), ...refusedOf(r.errors).map((e) => e.id).filter(Boolean)]))]
  const times = rows.map((r) => r.createdAt.getTime())
  const [names, audits, products] = await Promise.all([
    bulkActorNames(prisma, rows.map((r) => r.userId)),
    prisma.auditLog.findMany({
      where: {
        entityType: 'Product',
        entityId: { in: productIds },
        createdAt: { gte: new Date(Math.min(...times) - 60_000), lte: new Date(Math.max(...times) + 5 * 60_000) },
      },
      select: { entityId: true, before: true, after: true, metadata: true },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.product.findMany({ where: { id: { in: productIds } }, select: { id: true, sku: true, name: true, parentId: true } }),
  ])
  const ids = new Set(rows.map((r) => r.id))
  const parents = await prisma.product.findMany({
    where: { id: { in: [...new Set(products.map((p) => p.parentId).filter((p): p is string => !!p))] } },
    select: { id: true, sku: true, name: true },
  })
  const productById = new Map(products.map((p) => [p.id, p]))
  const parentById = new Map(parents.map((p) => [p.id, p]))
  const groups = new Map<string, SheetSaveGroup>()
  const groupOf = (productId: string): SheetSaveGroup => {
    const p = productById.get(productId)
    const head = (p?.parentId && parentById.get(p.parentId)) || p
    const gid = head?.id ?? productId
    const g = groups.get(gid) ?? { productId: gid, name: head?.name ?? null, sku: head?.sku ?? null, cells: [] }
    groups.set(gid, g)
    return g
  }
  const sees = (field: string) => { const perm = RESTRICTED_FIELDS[field]; return !perm || can(FIELDS.financialsView) || can(perm) }
  let channelBeforeMissing = false
  const whereById = new Map<string, string>()
  for (const a of audits) {
    const m = (a.metadata ?? {}) as Record<string, unknown>
    const opId = typeof m.bulkOperationId === 'string' ? m.bulkOperationId : null
    if (!opId || !ids.has(opId)) continue
    const before = (a.before ?? null) as { field?: string; value?: unknown } | null
    const after = (a.after ?? null) as { field?: string; value?: unknown } | null
    const field = after?.field ?? before?.field ?? '—'
    const shown = sees(field)
    const words = saveWhereWords(m)
    if (words && !whereById.has(opId)) whereById.set(opId, words)
    if (!before && m.layer === 'channel') channelBeforeMissing = true
    groupOf(a.entityId).cells.push({
      sku: productById.get(a.entityId)?.sku ?? null, field,
      from: shown && before ? before.value ?? null : null, to: shown ? after?.value ?? null : null,
      beforeKnown: !!before, withheld: !shown, where: words, refused: null,
    })
  }
  for (const row of rows) {
    for (const e of refusedOf(row.errors)) {
      if (!e.id) continue
      groupOf(e.id).cells.push({ sku: productById.get(e.id)?.sku ?? null, field: e.field, from: null, to: null, beforeKnown: false, withheld: false, where: null, refused: e.error })
    }
  }
  return { line: lineOf(key, rows, names, whereById), groups: [...groups.values()], channelBeforeMissing }
}
