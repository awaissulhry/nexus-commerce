/**
 * N7 — the Problems page: every inbound problem in one list, and the page's tiles.
 *
 * Tabs follow the approved board I-34: open = REPORTED · ack = ACKNOWLEDGED · disputed = DISPUTED ·
 * closed = RESOLVED + WAIVED · all. Problems on binned shipments never show. Each row carries the shipment, the PO number,
 * the supplier, the line (SKU + product title, variant and photo) and its age in days.
 * Sort "cost" orders by the signed amount (most short first); a problem with no amount comes last.
 *
 * IB-6 (additive): `status` (one or more codes, comma separated: REPORTED,ACKNOWLEDGED in one read) wins over the tab for
 * the rows; the tab counts keep every other filter. `shipmentId`, `reportedFrom` / `reportedTo` and `closedFrom` /
 * `closedTo` (ISO dates; a plain day "2026-12-14" counts whole, To included). Each row's shipment also carries
 * `exchangeRate`, and the row `reportedByName` (the person's name when `reportedBy` is a user id; else null).
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { lineProducts, productOf } from './inbound-line-product.js'
import { openProblemStake } from './inbound-arrivals-tiles.js'
import { userNames } from './inbound-user-names.js'
import { readProblemSteps } from './inbound-problem-history.js'
import { SUPPLIER_NAME, deliverySupplier, fromSuppliers } from './inbound-supplier.js'

/** The lines of a claim, as a page shows them: "12 pieces of 3 products". */
export const CLAIM_LINE = { select: { inboundShipmentItemId: true, quantity: true, costImpactCents: true, inboundShipmentItem: { select: { sku: true, productId: true } } }, orderBy: { id: 'asc' as const } } as const
export const claimLine = (l: { inboundShipmentItemId: string; quantity: number; costImpactCents: number | null; inboundShipmentItem: { sku: string } }) =>
  ({ itemId: l.inboundShipmentItemId, sku: l.inboundShipmentItem.sku, quantity: l.quantity, costImpactCents: l.costImpactCents })

const DAY_MS = 86_400_000
export const PROBLEM_TABS = ['open', 'ack', 'disputed', 'closed', 'all'] as const
export type ProblemTab = (typeof PROBLEM_TABS)[number]
export const PROBLEM_SORTS = ['age', 'cost', 'qty', 'reported'] as const
export const PROBLEM_STATUSES = ['REPORTED', 'ACKNOWLEDGED', 'DISPUTED', 'RESOLVED', 'WAIVED'] as const
const TAB_STATUSES: Record<Exclude<ProblemTab, 'all'>, string[]> = {
  open: ['REPORTED'], ack: ['ACKNOWLEDGED'], disputed: ['DISPUTED'], closed: ['RESOLVED', 'WAIVED'],
}

export interface ProblemListQuery {
  tab?: string
  reason?: string
  supplierId?: string
  warehouseId?: string
  q?: string
  sort?: string
  page?: number
  pageSize?: number
  /** IB-6: one or more status codes, comma separated. */
  status?: string
  shipmentId?: string
  reportedFrom?: string
  reportedTo?: string
  closedFrom?: string
  closedTo?: string
}

/** The status codes asked for (comma separated); null none; throws on an unknown code. */
export function problemStatusesOf(raw: string | undefined): string[] | null {
  const list = (raw ?? '').split(',').map((x) => x.trim().toUpperCase()).filter(Boolean)
  if (!list.length) return null
  const bad = list.find((x) => !(PROBLEM_STATUSES as readonly string[]).includes(x))
  if (bad) throw new ProblemQueryError(`status must be among ${PROBLEM_STATUSES.join(', ')}`)
  return [...new Set(list)]
}

export class ProblemQueryError extends Error {}

/** A date range filter: From = the day's start (or the instant), To = the end of a plain day (or the instant). */
export function dateRangeOf(name: string, from: string | undefined, to: string | undefined): Prisma.DateTimeNullableFilter | null {
  const day = /^\d{4}-\d{2}-\d{2}$/
  const parse = (v: string, key: string, end: boolean): Date => {
    const t = new Date(day.test(v) ? `${v}T00:00:00.000Z` : v)
    if (Number.isNaN(t.getTime())) throw new ProblemQueryError(`${key} must be a date (YYYY-MM-DD) or an ISO time`)
    return end && day.test(v) ? new Date(t.getTime() + DAY_MS - 1) : t
  }
  const out: Prisma.DateTimeNullableFilter = {}
  if (from?.trim()) out.gte = parse(from.trim(), `${name}From`, false)
  if (to?.trim()) out.lte = parse(to.trim(), `${name}To`, true)
  return out.gte || out.lte ? out : null
}

export async function listProblems(query: ProblemListQuery, now = new Date()) {
  const tab = (PROBLEM_TABS as readonly string[]).includes(query.tab ?? '') ? (query.tab as ProblemTab) : 'open'
  const sort = (PROBLEM_SORTS as readonly string[]).includes(query.sort ?? '') ? query.sort! : 'age'
  const page = Math.max(1, Math.floor(Number(query.page) || 1))
  const pageSize = Math.min(200, Math.max(1, Math.floor(Number(query.pageSize) || 50)))

  // Every filter but the tab: the tab counts use the same filters.
  const shipment: Prisma.InboundShipmentWhereInput = { deletedAt: null, ...(query.supplierId ? fromSuppliers([query.supplierId]) : {}) }
  if (query.warehouseId) shipment.warehouseId = query.warehouseId
  const base: Prisma.InboundDiscrepancyWhereInput = { inboundShipment: shipment }
  if (query.shipmentId) base.inboundShipmentId = query.shipmentId
  const reported = dateRangeOf('reported', query.reportedFrom, query.reportedTo)
  if (reported) base.reportedAt = reported as Prisma.DateTimeFilter
  const closed = dateRangeOf('closed', query.closedFrom, query.closedTo)
  if (closed) base.resolvedAt = closed
  const statuses = problemStatusesOf(query.status)
  if (query.reason && query.reason !== 'all') base.reasonCode = query.reason
  const q = query.q?.trim()
  if (q) {
    base.OR = [
      { description: { contains: q, mode: 'insensitive' } },
      { inboundShipment: { reference: { contains: q, mode: 'insensitive' } } },
      { inboundShipment: { purchaseOrder: { poNumber: { contains: q, mode: 'insensitive' } } } },
      { inboundShipmentItem: { sku: { contains: q, mode: 'insensitive' } } },
      { claimLines: { some: { inboundShipmentItem: { sku: { contains: q, mode: 'insensitive' } } } } },
    ]
  }
  const where: Prisma.InboundDiscrepancyWhereInput = statuses ? { ...base, status: { in: statuses } }
    : tab === 'all' ? base : { ...base, status: { in: TAB_STATUSES[tab] } }
  const orderBy: Prisma.InboundDiscrepancyOrderByWithRelationInput[] =
    sort === 'cost' ? [{ costImpactCents: { sort: 'desc', nulls: 'last' } }, { reportedAt: 'asc' }] :
    sort === 'qty' ? [{ quantityImpact: { sort: 'desc', nulls: 'last' } }, { reportedAt: 'asc' }] :
    sort === 'reported' ? [{ reportedAt: 'desc' }] :
    [{ reportedAt: 'asc' }]

  const [total, rows, byStatus] = await Promise.all([
    prisma.inboundDiscrepancy.count({ where }),
    prisma.inboundDiscrepancy.findMany({
      where,
      orderBy: [...orderBy, { id: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        inboundShipment: {
          select: {
            id: true, reference: true, status: true, type: true, warehouseId: true, currencyCode: true, exchangeRate: true,
            purchaseOrder: { select: { id: true, poNumber: true, supplier: { select: { id: true, name: true } } } },
            supplier: SUPPLIER_NAME,
          },
        },
        inboundShipmentItem: { select: { id: true, sku: true, productId: true } },
        claimLines: CLAIM_LINE,
      },
    }),
    prisma.inboundDiscrepancy.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
  ])

  const counted = new Map(byStatus.map((s) => [s.status, s._count._all]))
  const sum = (statuses: string[]) => statuses.reduce((n, s) => n + (counted.get(s) ?? 0), 0)
  const tabCounts = {
    open: sum(TAB_STATUSES.open), ack: sum(TAB_STATUSES.ack), disputed: sum(TAB_STATUSES.disputed), closed: sum(TAB_STATUSES.closed),
    all: [...counted.values()].reduce((a, b) => a + b, 0),
  }
  const [products, nameOf, steps] = await Promise.all([
    lineProducts(rows.flatMap((r) => [r.inboundShipmentItem?.productId, ...r.claimLines.map((l) => l.inboundShipmentItem.productId)])),
    userNames(rows.map((r) => r.reportedBy)), readProblemSteps(rows.map((r) => r.id)),
  ])

  return {
    tab, sort, page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)), tabCounts,
    items: rows.map((r) => {
      const { inboundShipment: s, inboundShipmentItem: line, claimLines, ...problem } = r
      return {
        ...problem,
        ageDays: Math.floor((now.getTime() - r.reportedAt.getTime()) / DAY_MS),
        reportedByName: r.reportedBy ? nameOf.get(r.reportedBy) ?? null : null,
        shipment: {
          id: s.id, reference: s.reference, status: s.status, type: s.type, warehouseId: s.warehouseId, currencyCode: s.currencyCode,
          exchangeRate: s.exchangeRate == null ? null : String(s.exchangeRate),
        },
        purchaseOrder: s.purchaseOrder ? { id: s.purchaseOrder.id, poNumber: s.purchaseOrder.poNumber } : null,
        supplier: deliverySupplier(s),
        line: line ? { id: line.id, sku: line.sku, product: productOf(products, line.productId) } : null,
        // A claim about several lines (Quality check): each line with its product. A problem of one line keeps `line`.
        lines: line ? [] : claimLines.map((l) => ({ ...claimLine(l), product: productOf(products, l.inboundShipmentItem.productId) })),
        steps: steps.get(r.id) ?? [],
      }
    }),
  }
}

/** The Problems page tiles. */
export async function problemKpis(now = new Date()) {
  const visible: Prisma.InboundDiscrepancyWhereInput = { inboundShipment: { deletedAt: null } }
  const [stake, oldestOpen, disputed, decided30d] = await Promise.all([
    openProblemStake(),
    prisma.inboundDiscrepancy.findFirst({
      where: { ...visible, status: { in: ['REPORTED', 'ACKNOWLEDGED'] } },
      orderBy: { reportedAt: 'asc' },
      select: { reportedAt: true },
    }),
    prisma.inboundDiscrepancy.count({ where: { ...visible, status: 'DISPUTED' } }),
    prisma.inboundDiscrepancy.count({
      where: { ...visible, status: { in: ['RESOLVED', 'WAIVED', 'DISPUTED'] }, resolvedAt: { gte: new Date(now.getTime() - 30 * DAY_MS) } },
    }),
  ])
  return {
    ...stake,
    oldestOpenDays: oldestOpen ? Math.floor((now.getTime() - oldestOpen.reportedAt.getTime()) / DAY_MS) : null,
    disputed,
    decidedLast30d: decided30d,
  }
}
