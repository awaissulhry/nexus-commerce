import type { Prisma } from '@nexus/factory-db'
import { NOT_A_REPAIR } from '../work-orders/repair-basket'
import { can, scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { CUSTOMER_PAUSE_REASON } from '@nexus/factory-domain/production-brand/accept'
import { PRODUCTION_HOLD_LIST } from '@nexus/factory-domain/production/holds/kinds'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import type { CommandTx } from '../../../core/command'
import { reasonWords, type ReasonFact } from '../../../platform/reasons/service'
import { basketFacts, LIVE_WORK, type BasketFact } from '../baskets/board-store'
import { STANDING_PRINT } from '../print-start/standing'
import type { Reader } from '../scans/store'
import { workOrderWhere } from '../work-orders/scope'

/**
 * What Production › Now reads of the orders, the baskets and the holds, inside the reader's own companies, sites and customers (the brand
 * wall: ../work-orders/scope). Read in the tenant's system view after that reach was asked, as the Baskets board is.
 */

/** An order that is not over: confirmed, in work, made, or partly sent. */
export const OPEN_ORDERS = ['CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED'] as const
/** The most orders one read lists, soonest first. */
export const ORDERS_MAX = 500

export interface SiteNow {
  readonly id: string
  readonly companyId: string
  readonly timezone: string | null
}

export async function sitesOf(db: Reader, actor: Actor, siteId: string | undefined): Promise<SiteNow[]> {
  const where = scopeWhere(actor, WORKORDERS_VIEW, { company: 'companyId', site: 'id' }) as Prisma.SiteWhereInput
  return db.site.findMany({ where: { AND: [where, ...(siteId ? [{ id: siteId }] : [])] }, orderBy: [{ code: 'asc' }], select: { id: true, companyId: true, timezone: true } })
}

const ORDER = {
  id: true,
  companyId: true,
  partyId: true,
  number: true,
  status: true,
  promiseDate: true,
  customerRef: true,
  portalOrderRequests: { select: { subject: true }, orderBy: { createdAt: 'asc' }, take: 1 },
  prints: { where: STANDING_PRINT, select: { id: true }, take: 1 },
  orderTeams: { where: { endedAt: null }, orderBy: { inCharge: 'desc' }, select: { team: { select: { id: true, name: true } } } },
  lines: { where: { takenOut: false, kind: { not: 'FEE' } }, orderBy: { seq: 'asc' }, select: { id: true, siteId: true, quantity: true, closedShortQuantity: true, styleId: true, colourwayId: true, style: { select: { name: true } } } },
} as const satisfies Prisma.SalesOrderSelect
export type OrderNow = Prisma.SalesOrderGetPayload<{ select: typeof ORDER }>

/** The open orders made at these sites that the reader reaches (an order with no making site yet stands at every site of its company). */
export async function ordersNow(db: Reader, actor: Actor, sites: readonly SiteNow[]): Promise<{ readonly orders: OrderNow[]; readonly more: boolean }> {
  const siteIds = sites.map((site) => site.id)
  const rows = await db.salesOrder.findMany({
    where: { companyId: { in: [...new Set(sites.map((site) => site.companyId))] }, status: { in: [...OPEN_ORDERS] }, lines: { some: { takenOut: false, kind: { not: 'FEE' }, OR: [{ siteId: { in: siteIds } }, { siteId: null }] } } },
    orderBy: [{ promiseDate: { sort: 'asc', nulls: 'last' } }, { number: 'asc' }],
    take: ORDERS_MAX + 1,
    select: ORDER,
  })
  const reached = rows.slice(0, ORDERS_MAX).filter((order) => sites.some((site) => site.companyId === order.companyId && can(actor, WORKORDERS_VIEW, { companyId: site.companyId, siteId: site.id, partyId: order.partyId })))
  return { orders: reached, more: rows.length > ORDERS_MAX }
}

/** Orders a basket on the floor belongs to that the list above does not hold (further down than its limit, or closed while work is still under way): never lost. */
export async function ordersOfBaskets(db: Reader, orderIds: readonly string[]): Promise<OrderNow[]> {
  return orderIds.length === 0 ? [] : db.salesOrder.findMany({ where: { id: { in: [...orderIds] } }, orderBy: [{ number: 'asc' }], select: ORDER })
}

/** The baskets of work under way, and of finished work whose order has not left: a basket whose garments left is not here. */
export async function basketsNow(db: Reader, actor: Actor, sites: readonly SiteNow[], now: Date): Promise<Awaited<ReturnType<typeof basketFacts>>> {
  const where: Prisma.BundleWhereInput = {
    AND: [
      { siteId: { in: sites.map((site) => site.id) } },
      { workOrder: { is: workOrderWhere(actor, WORKORDERS_VIEW) } },
      { OR: [{ workOrder: { is: { status: { in: [...LIVE_WORK] } } } }, { AND: [NOT_A_REPAIR, { workOrderSize: { is: { salesOrderLine: { is: { order: { is: { status: { in: [...OPEN_ORDERS] } } } } } } } }] }] },
    ],
  }
  const read = await basketFacts(db, where, now, { profiles: true }, true)
  return { ...read, facts: await notLeft(db, read.facts) }
}

/**
 * Without the baskets whose garments left: a cell's sent garments take its ready baskets away, one after the other. When every garment of the
 * cell is gone, all its baskets are, also one that nobody scanned on to the end: a parcel handed over by hand leaves its basket where it was.
 */
async function notLeft(db: Reader, facts: readonly BasketFact[]): Promise<BasketFact[]> {
  const cells = [...new Set(facts.map((fact) => fact.workOrderSizeId))]
  if (cells.length === 0) return [...facts]
  const sent = await db.shipmentLine.groupBy({ by: ['workOrderSizeId'], where: { workOrderSizeId: { in: cells }, shipment: { status: { in: ['SHIPPED', 'DELIVERED'] } } }, _sum: { quantity: true } })
  const leftOf = new Map(sent.map((row) => [row.workOrderSizeId, row._sum.quantity ?? 0]))
  const allOf = new Map<string, number>()
  for (const fact of facts) allOf.set(fact.workOrderSizeId, (allOf.get(fact.workOrderSizeId) ?? 0) + fact.quantity)
  const gone = new Set(cells.filter((cell) => (leftOf.get(cell) ?? 0) > 0 && leftOf.get(cell)! >= allOf.get(cell)!))
  return facts.filter((fact) => {
    if (gone.has(fact.workOrderSizeId)) return false
    const left = fact.ready ? (leftOf.get(fact.workOrderSizeId) ?? 0) : 0
    if (left < fact.quantity) return true
    leftOf.set(fact.workOrderSizeId, left - fact.quantity)
    return false
  })
}

export interface WorkNow {
  readonly id: string
  readonly number: string
  readonly siteId: string
  readonly status: string
  readonly version: number
  /** The orders it makes; none for a repair: a garment that came back is no piece of the order it was sold on. */
  readonly orderIds: readonly string[]
  readonly repair: boolean
}

/** The work under way of these orders, and of the baskets of no order. */
export async function workNow(db: Reader, actor: Actor, sites: readonly SiteNow[], orderIds: readonly string[], workOrderIds: readonly string[]): Promise<WorkNow[]> {
  const rows = await db.workOrder.findMany({
    where: { AND: [workOrderWhere(actor, WORKORDERS_VIEW), { siteId: { in: sites.map((site) => site.id) }, status: { in: [...LIVE_WORK] }, OR: [{ id: { in: [...workOrderIds] } }, { sizes: { some: { salesOrderLine: { is: { orderId: { in: [...orderIds] } } } } } }] }] },
    orderBy: [{ number: 'asc' }],
    select: { id: true, number: true, siteId: true, status: true, version: true, kind: true, sizes: { select: { salesOrderLine: { select: { orderId: true } } } } },
  })
  return rows.map(({ sizes, kind, ...row }) => ({ ...row, repair: kind === 'REPAIR', orderIds: kind === 'REPAIR' ? [] : [...new Set(sizes.flatMap((cell) => (cell.salesOrderLine ? [cell.salesOrderLine.orderId] : [])))] }))
}

export interface BothWords {
  readonly it: string
  readonly en: string
  readonly i18n: Record<string, string>
}
export const wordsOfReason = (code: string, fact: Pick<ReasonFact, 'labelIt' | 'labelEn' | 'labelI18n'> | undefined): BothWords => ({ it: fact?.labelIt ?? code, en: fact?.labelEn ?? code, i18n: { ...(fact?.labelI18n ?? {}) } })

export interface HoldNow {
  readonly workOrderId: string | null
  readonly bundleIds: readonly string[]
  readonly holdId: string
  readonly version: number
  readonly kind: 'PRODUCTION' | 'CUSTOMER' | 'QUALITY'
  readonly words: BothWords
  readonly since: Date
}

export interface HoldReason {
  readonly code: string
  readonly words: BothWords
  readonly needsNote: boolean
}

/** What stands in the way of this work: the plain holds and Quality's, on a work order or on single baskets; and the reasons to pick from. */
export async function holdsNow(db: Reader, workOrderIds: readonly string[], bundleIds: readonly string[]): Promise<{ readonly holds: HoldNow[]; readonly reasons: { readonly order: HoldReason[]; readonly basket: HoldReason[] } }> {
  const plainWords = await reasonWords(db as CommandTx, PRODUCTION_HOLD_LIST)
  const qualityWords = await reasonWords(db as CommandTx, 'HOLD')
  const plain = await db.workOrderHold.findMany({ where: { workOrderId: { in: [...workOrderIds] }, status: 'ACTIVE' }, orderBy: [{ placedAt: 'asc' }, { id: 'asc' }], select: { id: true, workOrderId: true, version: true, kind: true, reasonCode: true, placedAt: true } })
  const quality = await db.qualityHold.findMany({
    where: { status: 'ACTIVE', OR: [{ subjectType: 'WorkOrder', subjectIds: { hasSome: [...workOrderIds] } }, { subjectType: 'Bundle', subjectIds: { hasSome: [...bundleIds] } }] },
    orderBy: [{ placedAt: 'asc' }, { id: 'asc' }],
    select: { id: true, version: true, subjectType: true, subjectIds: true, reasonCode: true, placedAt: true },
  })
  const customer: BothWords = { it: CUSTOMER_PAUSE_REASON.it, en: CUSTOMER_PAUSE_REASON.en, i18n: {} }
  const holds: HoldNow[] = [
    ...plain.map((hold): HoldNow => ({ workOrderId: hold.workOrderId, bundleIds: [], holdId: hold.id, version: hold.version, kind: hold.kind === 'BRAND' ? 'CUSTOMER' : 'PRODUCTION', words: hold.kind === 'BRAND' ? customer : wordsOfReason(hold.reasonCode, plainWords.get(hold.reasonCode)), since: hold.placedAt })),
    ...quality.flatMap((hold): HoldNow[] => {
      const words = wordsOfReason(hold.reasonCode, qualityWords.get(hold.reasonCode))
      const base = { holdId: hold.id, version: hold.version, kind: 'QUALITY' as const, words, since: hold.placedAt }
      return hold.subjectType === 'Bundle' ? [{ ...base, workOrderId: null, bundleIds: hold.subjectIds.filter((id) => bundleIds.includes(id)) }] : hold.subjectIds.filter((id) => workOrderIds.includes(id)).map((workOrderId) => ({ ...base, workOrderId, bundleIds: [] }))
    }),
  ]
  const reasonsOf = (words: ReadonlyMap<string, ReasonFact>): HoldReason[] => [...words.values()].filter((fact) => fact.active).map((fact) => ({ code: fact.code, words: wordsOfReason(fact.code, fact), needsNote: fact.needsDetail }))
  return { holds, reasons: { order: reasonsOf(plainWords), basket: reasonsOf(qualityWords) } }
}
