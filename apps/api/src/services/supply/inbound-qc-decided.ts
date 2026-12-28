/**
 * N9 — Quality check › Decided: every pass and scrap made after receiving, newest first.
 *
 * Source: InboundQcAction (one row per decision and bucket; A2). Units passed directly at receive are receipts, not QC
 * decisions, and are not listed. Decisions on binned shipments never show. `actor` is a user id since #3161; older rows
 * may hold a label, which is shown as is.
 *
 * IB-6 (additive): `supplierId` filter; each row carries `warehouse` ({ id, code } or null) and `problem` ({ id, status }
 * or null): the Quality problem a scrap filed for the supplier. The action does not store its id, so it is found as the
 * scrap writes it: same line, QUALITY_ISSUE, the same units, reported in the same transaction (within a minute).
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { lineProducts, productOf } from './inbound-line-product.js'
import { SUPPLIER_NAME, deliverySupplier, fromSuppliers } from './inbound-supplier.js'

const DAY_MS = 86_400_000
export const QC_DECIDED_ACTIONS = ['all', 'passed', 'scrapped'] as const
export const QC_DECIDED_FROM = ['HELD', 'FAILED', 'PASSED'] as const
export const QC_DECIDED_DAYS = ['7', '30', '90', 'all'] as const
const ACTION_OF = { passed: 'RELEASE', scrapped: 'SCRAP' } as const

export interface QcDecidedQuery {
  action?: string
  from?: string
  q?: string
  days?: string
  page?: number
  pageSize?: number
  supplierId?: string
}

export async function listQcDecided(query: QcDecidedQuery, now = new Date()) {
  const action = (QC_DECIDED_ACTIONS as readonly string[]).includes(query.action ?? '') ? query.action! : 'all'
  const days = (QC_DECIDED_DAYS as readonly string[]).includes(query.days ?? '') ? query.days! : '30'
  const page = Math.max(1, Math.floor(Number(query.page) || 1))
  const pageSize = Math.min(200, Math.max(1, Math.floor(Number(query.pageSize) || 50)))

  // Every filter but the action: the per-action counts use the same filters.
  const base: Prisma.InboundQcActionWhereInput = { inboundShipmentItem: { inboundShipment: { deletedAt: null } } }
  if (query.supplierId) base.inboundShipmentItem = { inboundShipment: { deletedAt: null, ...fromSuppliers([query.supplierId]) } }
  if (query.from && (QC_DECIDED_FROM as readonly string[]).includes(query.from)) base.fromBucket = query.from
  if (days !== 'all') base.createdAt = { gte: new Date(now.getTime() - Number(days) * DAY_MS) }
  const q = query.q?.trim()
  if (q) {
    base.OR = [
      { reason: { contains: q, mode: 'insensitive' } },
      { inboundShipmentItem: { sku: { contains: q, mode: 'insensitive' } } },
      { inboundShipmentItem: { inboundShipment: { reference: { contains: q, mode: 'insensitive' } } } },
      { inboundShipmentItem: { inboundShipment: { purchaseOrder: { poNumber: { contains: q, mode: 'insensitive' } } } } },
    ]
  }
  const where: Prisma.InboundQcActionWhereInput = action === 'all' ? base : { ...base, action: ACTION_OF[action as 'passed' | 'scrapped'] }

  const [total, rows, byAction] = await Promise.all([
    prisma.inboundQcAction.count({ where }),
    prisma.inboundQcAction.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        inboundShipmentItem: {
          select: {
            id: true, sku: true, productId: true,
            inboundShipment: {
              select: {
                id: true, reference: true, type: true, status: true,
                warehouse: { select: { id: true, code: true } },
                purchaseOrder: { select: { id: true, poNumber: true, supplier: { select: { id: true, name: true } } } },
                supplier: SUPPLIER_NAME,
              },
            },
          },
        },
      },
    }),
    prisma.inboundQcAction.groupBy({ by: ['action'], where: base, _count: { _all: true }, _sum: { quantity: true } }),
  ])

  const userIds = Array.from(new Set(rows.map((r) => r.actor).filter((x): x is string => !!x)))
  const [products, users] = await Promise.all([
    lineProducts(rows.map((r) => r.inboundShipmentItem.productId)),
    userIds.length
      ? prisma.userProfile.findMany({ where: { id: { in: userIds } }, select: { id: true, displayName: true, email: true } })
      : Promise.resolve([] as Array<{ id: string; displayName: string; email: string }>),
  ])
  const nameOf = new Map(users.map((u) => [u.id, u.displayName?.trim() || u.email || u.id]))
  const scraps = rows.filter((r) => r.action === 'SCRAP')
  const scrapped = Array.from(new Set(scraps.map((r) => r.inboundShipmentItemId)))
  const [problems, claims] = scraps.length
    ? await Promise.all([
      prisma.inboundDiscrepancy.findMany({
        where: { reasonCode: 'QUALITY_ISSUE', inboundShipmentItemId: { in: scrapped } },
        select: { id: true, status: true, inboundShipmentItemId: true, quantityImpact: true, reportedAt: true },
      }),
      // Pieces that were claimed before they were scrapped: their claim, no second problem.
      prisma.inboundClaimLine.findMany({ where: { inboundShipmentItemId: { in: scrapped }, scrapped: { gt: 0 }, discrepancy: { status: { not: 'WAIVED' } } }, select: { inboundShipmentItemId: true, discrepancy: { select: { id: true, status: true, reportedAt: true } } } }),
    ])
    : [[], []]
  const problemOf = (r: (typeof rows)[number]) => {
    if (r.action !== 'SCRAP') return null
    const t = r.createdAt.getTime()
    const p = problems
      .filter((x) => x.inboundShipmentItemId === r.inboundShipmentItemId && x.reportedAt.getTime() >= t - 5_000 && x.reportedAt.getTime() <= t + 60_000)
      .sort((a, z) => Math.abs(a.reportedAt.getTime() - t) - Math.abs(z.reportedAt.getTime() - t))[0]
    const earlier = p ?? claims.filter((x) => x.inboundShipmentItemId === r.inboundShipmentItemId && x.discrepancy.reportedAt.getTime() < t).map((x) => x.discrepancy).sort((a, z) => z.reportedAt.getTime() - a.reportedAt.getTime())[0]
    return earlier ? { id: earlier.id, status: earlier.status } : null
  }
  const sumOf = (a: string, field: 'count' | 'units') => {
    const g = byAction.find((x) => x.action === a)
    return field === 'count' ? (g?._count._all ?? 0) : (g?._sum.quantity ?? 0)
  }

  return {
    action, days, page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)),
    counts: { passed: sumOf('RELEASE', 'count'), scrapped: sumOf('SCRAP', 'count'), all: sumOf('RELEASE', 'count') + sumOf('SCRAP', 'count') },
    totals: { passed: sumOf('RELEASE', 'units'), scrapped: sumOf('SCRAP', 'units') },
    items: rows.map((r) => {
      const line = r.inboundShipmentItem
      const s = line.inboundShipment
      return {
        id: r.id,
        action: r.action === 'RELEASE' ? 'passed' : 'scrapped',
        quantity: r.quantity,
        from: r.fromBucket,
        reason: r.reason,
        decidedAt: r.createdAt,
        decidedBy: r.actor ? { id: r.actor, name: nameOf.get(r.actor) ?? r.actor } : null,
        stockMovementId: r.stockMovementId,
        line: { id: line.id, sku: line.sku, product: productOf(products, line.productId) },
        shipment: { id: s.id, reference: s.reference, type: s.type, status: s.status },
        warehouse: s.warehouse ? { id: s.warehouse.id, code: s.warehouse.code } : null,
        problem: problemOf(r),
        purchaseOrder: s.purchaseOrder ? { id: s.purchaseOrder.id, poNumber: s.purchaseOrder.poNumber } : null,
        supplier: deliverySupplier(s),
      }
    }),
  }
}
