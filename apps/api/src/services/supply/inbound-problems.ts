/**
 * N7 — the Problems page: every inbound problem in one list, and the page's tiles.
 *
 * Tabs follow the approved board I-34: open = REPORTED · ack = ACKNOWLEDGED · disputed = DISPUTED ·
 * closed = RESOLVED + WAIVED · all. Problems on binned shipments never show. Each row carries the shipment, the PO number,
 * the supplier, the line (SKU + product title, variant and photo) and its age in days.
 * Sort "cost" orders by the signed amount (most short first); a problem with no amount comes last.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { lineProducts, productOf } from './inbound-line-product.js'
import { openProblemStake } from './inbound-arrivals-tiles.js'

const DAY_MS = 86_400_000
export const PROBLEM_TABS = ['open', 'ack', 'disputed', 'closed', 'all'] as const
export type ProblemTab = (typeof PROBLEM_TABS)[number]
export const PROBLEM_SORTS = ['age', 'cost', 'qty', 'reported'] as const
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
}

export async function listProblems(query: ProblemListQuery, now = new Date()) {
  const tab = (PROBLEM_TABS as readonly string[]).includes(query.tab ?? '') ? (query.tab as ProblemTab) : 'open'
  const sort = (PROBLEM_SORTS as readonly string[]).includes(query.sort ?? '') ? query.sort! : 'age'
  const page = Math.max(1, Math.floor(Number(query.page) || 1))
  const pageSize = Math.min(200, Math.max(1, Math.floor(Number(query.pageSize) || 50)))

  // Every filter but the tab: the tab counts use the same filters.
  const shipment: Prisma.InboundShipmentWhereInput = { deletedAt: null }
  if (query.warehouseId) shipment.warehouseId = query.warehouseId
  if (query.supplierId) shipment.purchaseOrder = { supplierId: query.supplierId }
  const base: Prisma.InboundDiscrepancyWhereInput = { inboundShipment: shipment }
  if (query.reason && query.reason !== 'all') base.reasonCode = query.reason
  const q = query.q?.trim()
  if (q) {
    base.OR = [
      { description: { contains: q, mode: 'insensitive' } },
      { inboundShipment: { reference: { contains: q, mode: 'insensitive' } } },
      { inboundShipment: { purchaseOrder: { poNumber: { contains: q, mode: 'insensitive' } } } },
      { inboundShipmentItem: { sku: { contains: q, mode: 'insensitive' } } },
    ]
  }
  const where: Prisma.InboundDiscrepancyWhereInput = tab === 'all' ? base : { ...base, status: { in: TAB_STATUSES[tab] } }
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
            id: true, reference: true, status: true, type: true, warehouseId: true, currencyCode: true,
            purchaseOrder: { select: { id: true, poNumber: true, supplier: { select: { id: true, name: true } } } },
          },
        },
        inboundShipmentItem: { select: { id: true, sku: true, productId: true } },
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
  const products = await lineProducts(rows.map((r) => r.inboundShipmentItem?.productId))

  return {
    tab, sort, page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)), tabCounts,
    items: rows.map((r) => {
      const { inboundShipment: s, inboundShipmentItem: line, ...problem } = r
      return {
        ...problem,
        ageDays: Math.floor((now.getTime() - r.reportedAt.getTime()) / DAY_MS),
        shipment: { id: s.id, reference: s.reference, status: s.status, type: s.type, warehouseId: s.warehouseId, currencyCode: s.currencyCode },
        purchaseOrder: s.purchaseOrder ? { id: s.purchaseOrder.id, poNumber: s.purchaseOrder.poNumber } : null,
        supplier: s.purchaseOrder?.supplier ?? null,
        line: line ? { id: line.id, sku: line.sku, product: productOf(products, line.productId) } : null,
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
