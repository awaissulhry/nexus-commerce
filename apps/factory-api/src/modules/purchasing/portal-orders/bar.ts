import type { Prisma } from '@nexus/factory-db'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { BUSINESS_TIME_ZONE, businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import { PURCHASE_ORDER_STATUSES, type PurchaseOrderStatus } from '@nexus/factory-domain/purchasing/orders'
import { supplierStateOf } from '@nexus/factory-domain/purchasing/portal-orders/views'
import { PORTAL_PURCHASE_ORDERS_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal-supplier'
import { rowTest, type Ask } from '@nexus/factory-domain/views/filters/spec'
import { asksOf, dayWhere, filterWhere } from '../../../platform/list-filters/where'

/**
 * N33 F3 — the filter bar of the supplier's purchase orders (GET /portal/purchase-orders?f=). The term narrows the read BEFORE its
 * cut (`portalOrdersWhere`: the state, a sent order's articles, the day sent), and the rows read are kept by the exact test after
 * (`portalOrderKeeps`: the next delivery comes from the lines still waiting for goods, and an order we are changing is matched by
 * the revision the supplier holds, never by the draft's edits). Both stand BEFORE the chips' counts, so the chips, "to confirm",
 * "late" and the chip the list opens with are said of the rows the term keeps. Nothing here is money (Owner answer C2).
 */

/** What the term asks (400: a field the list does not have; 403: a field the person may not use). */
export const portalOrdersAsks = (actor: Actor, term: string | undefined): ReadonlyMap<string, Ask> => asksOf(actor, PORTAL_PURCHASE_ORDERS_FILTERS, term)

/** An order we are changing (a draft of revision 2 or later) or waiting for its yes: the supplier holds the revision before. */
export const UNSENT_STATUSES = ['DRAFT', 'PENDING_APPROVAL'] as const

/** The order statuses that read as these states in the supplier's words (the inverse of `supplierStateOf`). */
export const statusesOfStates = (states: readonly string[]): PurchaseOrderStatus[] => PURCHASE_ORDER_STATUSES.filter((status) => states.includes(supplierStateOf(status)))

/** The term as a where beside the list's own wall: it only narrows. The next delivery is the exact test's (it needs the receipts). */
export const portalOrdersWhere = (asks: ReadonlyMap<string, Ask>, today: BusinessDate): { AND: Prisma.PurchaseOrderWhereInput[] } =>
  filterWhere<typeof PORTAL_PURCHASE_ORDERS_FILTERS, Prisma.PurchaseOrderWhereInput>(PORTAL_PURCHASE_ORDERS_FILTERS, asks, {
    state: (ask) => ({ status: { in: statusesOfStates(ask.values) } }),
    delivery: null,
    // A sent order by its own live lines; an order we are changing by the revision the supplier holds (the exact test reads it).
    material: (ask) => ({ OR: [{ status: { notIn: [...UNSENT_STATUSES] }, lines: { some: { cancelledAt: null, itemId: { in: [...ask.values] } } } }, { status: { in: [...UNSENT_STATUSES] } }] }),
    sent: (ask) => dayWhere<Prisma.PurchaseOrderWhereInput>(ask, { today, column: (sentAt) => (sentAt ? { sentAt } : { sentAt: null }), zone: BUSINESS_TIME_ZONE }),
  })

/** What the bar reads of one order of the list (as the row shows it). */
export interface OrderBarRow {
  readonly status: string
  /** The next day goods are expected (the open lines still waiting), and whether a line is late. */
  readonly nextExpected: BusinessDate | string | null
  readonly late: boolean
  /** The articles of the revision the supplier holds (its live lines). */
  readonly itemIds: readonly string[]
  readonly sentAt: Date | null
}

/** The test of an order: true when it meets every ask. Late is the row's own Late (a line past its day still waiting for goods). */
export const portalOrderKeeps = (asks: ReadonlyMap<string, Ask>, today: BusinessDate): ((row: OrderBarRow) => boolean) =>
  rowTest(
    PORTAL_PURCHASE_ORDERS_FILTERS,
    asks,
    {
      state: (row) => supplierStateOf(row.status),
      delivery: (row) => ({ day: row.nextExpected, open: row.late }),
      material: (row) => row.itemIds,
      sent: (row) => (row.sentAt ? businessDate(row.sentAt) : null),
    },
    today,
  )
