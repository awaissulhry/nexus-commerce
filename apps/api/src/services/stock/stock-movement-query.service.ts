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
 *   cursor          the `nextCursor` of the previous page
 *
 * Each row also carries `product` ({ id, sku, name }) and `location` ({ id, code, name, type }) so a list can show
 * them without another call; `nextCursor` is null on the last page. Reads only.
 * Each row also carries `lot` ({ id, lotNumber, expiresAt }: the movement's own lot, or for a receive the lot it
 * created) and `bin` ({ id, code }), each null when there is none.
 */
import { StockMovementReason, type Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { dayBounds, pageSize, StockQueryError } from './stock-as-of.service.js'

const REASONS = new Set<string>(Object.values(StockMovementReason))
/** How many products a text search may match; a wider search should be narrowed. */
const SEARCH_CAP = 500
/** What a movement row says about its lot. */
const LOT_SELECT = { id: true, lotNumber: true, expiresAt: true } as const

const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim().length > 0 ? v.trim() : undefined)

function decodeCursor(value: string): { at: Date; id: string } {
  const raw = Buffer.from(value, 'base64url').toString('utf8')
  const cut = raw.indexOf('|')
  const at = new Date(raw.slice(0, cut))
  if (cut < 1 || Number.isNaN(at.getTime())) throw new StockQueryError('cursor is not valid')
  return { at, id: raw.slice(cut + 1) }
}
const encodeCursor = (at: Date, id: string) => Buffer.from(`${at.toISOString()}|${id}`, 'utf8').toString('base64url')

export async function listStockMovementsPage(query: Record<string, unknown>) {
  const limit = pageSize(query.limit, 100, 500)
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

  const q = text(query.q)
  if (q) {
    const matched = await prisma.product.findMany({
      where: { OR: [{ sku: { contains: q, mode: 'insensitive' } }, { name: { contains: q, mode: 'insensitive' } }] },
      select: { id: true },
      take: SEARCH_CAP,
    })
    if (matched.length === 0) return { movements: [], count: 0, nextCursor: null }
    and.push({ productId: { in: matched.map((p: { id: string }) => p.id) } })
  }

  const cursor = text(query.cursor)
  if (cursor) {
    const c = decodeCursor(cursor)
    and.push({ OR: [{ createdAt: { lt: c.at } }, { createdAt: c.at, id: { lt: c.id } }] })
  }

  const rows = await prisma.stockMovement.findMany({
    where: and.length ? { AND: and } : {},
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    include: {
      location: { select: { id: true, code: true, name: true, type: true } },
      lot: { select: LOT_SELECT },
      bin: { select: { id: true, code: true } },
      // A receive does not set lotId: the lot points back at the movement that created it.
      lotsOriginated: { select: LOT_SELECT, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 1 },
    },
  })
  const more = rows.length > limit
  const page = rows.slice(0, limit)
  const ids = [...new Set(page.map((m: { productId: string }) => m.productId))]
  const products = ids.length
    ? await prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, sku: true, name: true } })
    : []
  const productById = new Map(products.map((p: { id: string; sku: string; name: string }) => [p.id, p]))
  const movements = page.map(({ lotsOriginated, ...m }: any) => ({
    ...m,
    lot: m.lot ?? lotsOriginated?.[0] ?? null,
    bin: m.bin ?? null,
    product: productById.get(m.productId) ?? null,
  }))
  const last = page[page.length - 1]
  return { movements, count: movements.length, nextCursor: more && last ? encodeCursor(last.createdAt, last.id) : null }
}
