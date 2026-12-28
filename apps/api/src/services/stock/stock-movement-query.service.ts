/**
 * W2-6 — the movement ledger with filters and cursor paging (GET /api/stock/movements).
 * docs/fulfillment-redesign/stock/plan.md §4 row W2-6.
 *
 * The old answer stays: `{ movements, count }`, newest first, the raw StockMovement rows, default 100 and at most 500,
 * and the old filters productId / variationId / warehouseId (legacy column OR the location's warehouse). Added:
 *
 *   locationId      one location (the movement's own location)
 *   reason          one reason or several, comma separated (StockMovementReason names)
 *   from, to        calendar days YYYY-MM-DD in the operator's zone, both inclusive
 *   q               SKU or product name contains (case ignored)
 *   document        every line of one document, by the `document.key` a row carries (movement-document.ts)
 *   actor           who did it: one or several `actor` values as stored, comma separated; `-` = nobody is written there; `amazon` =
 *                   every change at an Amazon FBA location (the page writes "Amazon" there, whoever read it). The others leave
 *                   Amazon FBA out, so a filter shows exactly the rows that name that person
 *   cursor          the `nextCursor` of the previous page
 *
 * Each row also carries `product` ({ id, sku, name, thumbnailUrl }) and `location` ({ id, code, name, type }) so a list can show
 * them without another call; `nextCursor` is null on the last page. Reads only.
 * Each row also carries `referenceLabel` and `actorName` (movement-names.ts): what a screen shows instead of an id.
 * Each row also carries `lot` ({ id, lotNumber, expiresAt }: the movement's own lot, or for a receive the lot it
 * created) and `bin` ({ id, code }), each null when there is none.
 * Each row also carries `document` ({ key, others }: its transfer, receipt, count, import, order …, and how many other
 * lines that document has), null when the movement stands alone.
 * The first page (no cursor) also carries `total`: every row the filters match. `count` stays the page length.
 * `exportStockMovements` writes the same filtered rows as CSV (GET /api/stock/movements/export.csv).
 * `stockMovementDays` adds up what came in and went out per day of the last 14 days for the same filters, from and to left out
 * (GET /api/stock/movements/days). `stockMovementPeople` lists who made movements, for the By filter (GET …/movements/people).
 */
import { StockMovementReason, type Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { spreadsheetSafe } from '../pim/listing-readiness-export.service.js'
import { buildCsv } from '../stock-import-export.js'
import { lastDays, listOf } from './day-counts.js'
import { documentWhere, withMovementDocuments } from './movement-document.js'
import { withMovementNames } from './movement-names.js'
import { PRODUCT_PHOTO, photoUrl } from './product-photo.js'
import { dayBounds, pageSize, StockQueryError } from './stock-as-of.service.js'

const REASONS = new Set<string>(Object.values(StockMovementReason))
/** How many products a text search may match; a wider search should be narrowed. */
const SEARCH_CAP = 500
/** What a movement row says about its lot. */
const LOT_SELECT = { id: true, lotNumber: true, expiresAt: true } as const

const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim().length > 0 ? v.trim() : undefined)

/** A `createdAt|id` keyset cursor (base64url); also the holds list's (stock-read.service.ts listStockReservations). */
export function decodeCursor(value: string): { at: Date; id: string } {
  const raw = Buffer.from(value, 'base64url').toString('utf8')
  const cut = raw.indexOf('|')
  const at = new Date(raw.slice(0, cut))
  if (cut < 1 || Number.isNaN(at.getTime())) throw new StockQueryError('cursor is not valid')
  return { at, id: raw.slice(cut + 1) }
}
export const encodeCursor = (at: Date, id: string) => Buffer.from(`${at.toISOString()}|${id}`, 'utf8').toString('base64url')

/**
 * The list's filters as one where (no cursor): productId, variationId, warehouseId, locationId, reason[s], from/to, q.
 * `null` when the text search matches no product, so nothing can match. Throws StockQueryError on a bad filter.
 */
export async function movementWhere(query: Record<string, unknown>): Promise<Prisma.StockMovementWhereInput[] | null> {
  const and: Prisma.StockMovementWhereInput[] = []

  const productId = text(query.productId)
  const variationId = text(query.variationId)
  const warehouseId = text(query.warehouseId)
  const locationId = text(query.locationId)
  if (productId) and.push({ productId })
  if (variationId) and.push({ variationId })
  if (warehouseId) and.push({ OR: [{ warehouseId }, { location: { warehouseId } }] })
  if (locationId) and.push({ locationId })

  const reasonText = text(query.reason) ?? text(query.reasons)
  if (reasonText) {
    const reasons = reasonText.split(',').map((r) => r.trim()).filter(Boolean)
    const unknown = reasons.filter((r) => !REASONS.has(r))
    if (unknown.length) throw new StockQueryError(`unknown reason: ${unknown.join(', ')}`)
    and.push({ reason: { in: reasons as StockMovementReason[] } })
  }

  if (query.from != null && query.from !== '') and.push({ createdAt: { gte: dayBounds(query.from, 'from').start } })
  if (query.to != null && query.to !== '') and.push({ createdAt: { lt: dayBounds(query.to, 'to').end } })

  const document = text(query.document)
  if (document) {
    const where = documentWhere(document)
    if (!where) throw new StockQueryError('document is not valid')
    and.push(where)
  }

  const actors = listOf(query.actor)
  if (actors.length) and.push(byWhere(actors))

  const q = text(query.q)
  if (q) {
    const matched = await prisma.product.findMany({
      where: { OR: [{ sku: { contains: q, mode: 'insensitive' } }, { name: { contains: q, mode: 'insensitive' } }] },
      select: { id: true },
      take: SEARCH_CAP,
    })
    if (matched.length === 0) return null
    and.push({ productId: { in: matched.map((p: { id: string }) => p.id) } })
  }
  return and
}

/** Every change at an Amazon FBA location reads "Amazon"; nobody written there reads "-". */
const BY_AMAZON = 'amazon', BY_NOBODY = '-'
const NOT_AMAZON: Prisma.StockMovementWhereInput = { OR: [{ locationId: null }, { location: { type: { not: 'AMAZON_FBA' } } }] }

function byWhere(actors: readonly string[]): Prisma.StockMovementWhereInput {
  const named = actors.filter((a) => a !== BY_AMAZON && a !== BY_NOBODY)
  const own: Prisma.StockMovementWhereInput[] = [
    ...(named.length ? [{ actor: { in: named } }] : []),
    ...(actors.includes(BY_NOBODY) ? [{ actor: null }] : []),
  ]
  return { OR: [
    ...(own.length ? [{ AND: [NOT_AMAZON, { OR: own }] }] : []),
    ...(actors.includes(BY_AMAZON) ? [{ location: { type: 'AMAZON_FBA' as const } }] : []),
  ] }
}

/** Newest first, then by id: the keyset the cursor walks. */
const MOVEMENT_ORDER: Prisma.StockMovementOrderByWithRelationInput[] = [{ createdAt: 'desc' }, { id: 'desc' }]
/** Rows after (older than) a cursor position. */
const after = (at: Date, id: string): Prisma.StockMovementWhereInput => ({ OR: [{ createdAt: { lt: at } }, { createdAt: at, id: { lt: id } }] })
const whereOf = (and: Prisma.StockMovementWhereInput[]): Prisma.StockMovementWhereInput => (and.length ? { AND: and } : {})

export async function listStockMovementsPage(query: Record<string, unknown>) {
  const limit = pageSize(query.limit, 100, 500)
  const cursor = text(query.cursor)
  const filters = await movementWhere(query)
  // `total` (every row the filters match) only on the first page; `count` stays the page length.
  if (filters === null) return { movements: [], count: 0, ...(cursor ? {} : { total: 0 }), nextCursor: null }

  const and = [...filters]
  if (cursor) {
    const c = decodeCursor(cursor)
    and.push(after(c.at, c.id))
  }

  const [rows, total] = await Promise.all([
    readMovementRows(whereOf(and), limit + 1),
    cursor ? Promise.resolve(undefined) : prisma.stockMovement.count({ where: whereOf(filters) }),
  ])
  const more = rows.length > limit
  const movements = await withMovementDocuments(await withMovementNames(rows.slice(0, limit)))
  const last = movements[movements.length - 1]
  return {
    movements,
    count: movements.length,
    ...(total === undefined ? {} : { total }),
    nextCursor: more && last ? encodeCursor(last.createdAt, last.id) : null,
  }
}

/** Up to `take` movements in the list's order, each with its product, location, lot (own or created) and bin. */
async function readMovementRows(where: Prisma.StockMovementWhereInput, take: number): Promise<any[]> {
  const rows = await prisma.stockMovement.findMany({
    where,
    orderBy: MOVEMENT_ORDER,
    take,
    include: {
      location: { select: { id: true, code: true, name: true, type: true } },
      lot: { select: LOT_SELECT },
      bin: { select: { id: true, code: true } },
      // A receive does not set lotId: the lot points back at the movement that created it.
      lotsOriginated: { select: LOT_SELECT, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 1 },
    },
  })
  const ids = [...new Set(rows.map((m: { productId: string }) => m.productId))]
  const products = ids.length
    ? await prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, sku: true, name: true, ...PRODUCT_PHOTO } })
    : []
  const productById = new Map(products.map((p) => [p.id, { id: p.id, sku: p.sku, name: p.name, thumbnailUrl: photoUrl(p) }]))
  return rows.map(({ lotsOriginated, ...m }: any) => ({
    ...m,
    lot: m.lot ?? lotsOriginated?.[0] ?? null,
    bin: m.bin ?? null,
    product: productById.get(m.productId) ?? null,
  }))
}

/* ── The chart and the By filter ─────────────────────────────────────── */

/** Units in and out of our own warehouses per day (holds change nothing, so they add 0). A transfer is out at one and in at the other. */
export async function stockMovementDays(query: Record<string, unknown>, now: Date = new Date()): Promise<{ days: Array<{ day: string; in: number; out: number }> }> {
  const days = lastDays(now)
  const filters = await movementWhere({ ...query, from: null, to: null })
  const rows = filters === null ? [] : await prisma.stockMovement.findMany({
    where: { AND: [...filters, { createdAt: { gte: days.start } }, { change: { not: 0 } }, { location: { type: 'WAREHOUSE' } }] },
    select: { createdAt: true, change: true },
  })
  for (const r of rows) days.add(r.createdAt, r.change > 0 ? { in: r.change } : { out: -r.change })
  return { days: days.list((sum) => ({ in: sum.in ?? 0, out: sum.out ?? 0 })) }
}

/** Who made movements away from Amazon FBA: each stored `actor` once with the person's name when it is one; null = nobody is written there. */
export async function stockMovementPeople(): Promise<{ people: Array<{ actor: string | null; actorName: string | null }>; amazon: boolean }> {
  const [actors, amazon] = await Promise.all([
    prisma.stockMovement.groupBy({ by: ['actor'], where: NOT_AMAZON }),
    prisma.stockMovement.findFirst({ where: { location: { type: 'AMAZON_FBA' } }, select: { id: true } }),
  ])
  const named = await withMovementNames(actors.map((a: { actor: string | null }) => ({ actor: a.actor })))
  return { people: named.map((p) => ({ actor: p.actor, actorName: p.actorName })), amazon: amazon !== null }
}

/* ── CSV export (GET /api/stock/movements/export.csv) ─────────────────────────────────────── */

/** The most movements one export may hold; above it the request is refused with the count. */
export const MOVEMENTS_EXPORT_MAX_ROWS = 50_000
/** Rows read per round (the list's largest page). */
const EXPORT_CHUNK = 500

const EXPORT_HEADERS = [
  'Date', 'SKU', 'Product', 'Location', 'Reason', 'Change', 'Before', 'After', 'Lot', 'Lot expiry', 'Bin',
  'Reference type', 'Reference id', 'Order', 'Shipment', 'Return', 'Actor', 'Notes',
]

/** Too many movements: refused (400) before any row is read, with the count. */
export class MovementsExportTooLarge extends StockQueryError {
  constructor(readonly count: number, max: number) {
    super(`${count.toLocaleString('en')} movements match; at most ${max.toLocaleString('en')} can be exported at once. Narrow the filters first.`)
  }
}

const iso = (d: Date | string | null | undefined) => (d == null ? '' : new Date(d).toISOString())

/**
 * Every movement the list's filters match (cursor and limit ignored), in the list's order, as CSV: a UTF-8 byte-order
 * mark (Excel), dates in ISO UTC, each cell through `spreadsheetSafe`. `actor` is written as stored.
 */
export async function exportStockMovements(
  query: Record<string, unknown>,
  options: { maxRows?: number } = {},
): Promise<{ filename: string; contentType: string; data: string; rows: number }> {
  const max = options.maxRows ?? MOVEMENTS_EXPORT_MAX_ROWS
  const filters = await movementWhere(query)
  const rows: unknown[][] = []
  if (filters !== null) {
    const count = await prisma.stockMovement.count({ where: whereOf(filters) })
    if (count > max) throw new MovementsExportTooLarge(count, max)
    let last: { createdAt: Date; id: string } | undefined
    for (;;) {
      const chunk = await readMovementRows(whereOf(last ? [...filters, after(last.createdAt, last.id)] : filters), EXPORT_CHUNK)
      for (const m of chunk) {
        rows.push([
          iso(m.createdAt), m.product?.sku ?? '', m.product?.name ?? '', m.location?.code ?? '', m.reason, m.change,
          m.quantityBefore ?? '', m.balanceAfter, m.lot?.lotNumber ?? '', iso(m.lot?.expiresAt), m.bin?.code ?? '',
          m.referenceType ?? '', m.referenceId ?? '', m.orderId ?? '', m.shipmentId ?? '', m.returnId ?? '',
          m.actor ?? '', m.notes ?? '',
        ].map(spreadsheetSafe))
      }
      if (chunk.length < EXPORT_CHUNK) break
      last = chunk[chunk.length - 1]
    }
  }
  return {
    filename: `stock-movements-${new Date().toISOString().slice(0, 10)}.csv`,
    contentType: 'text/csv; charset=utf-8',
    // The byte-order mark makes Excel read the file as UTF-8.
    data: `﻿${buildCsv(EXPORT_HEADERS, rows)}`,
    rows: rows.length,
  }
}
