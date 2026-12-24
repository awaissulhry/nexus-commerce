import type { Prisma } from '@nexus/factory-db'
import { scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { INVENTORY_RECEIVE, INVENTORY_STOCK_VIEW } from '@nexus/factory-domain/inventory/permissions'
import type { GOODS_RECEIPT_STATUSES } from '@nexus/factory-domain/inventory/receipts/rules'
import type { PurchaseOrderStatus } from '@nexus/factory-domain/purchasing/orders'
import { EXPECTED_FILTERS, RECEIPT_FILTERS } from '@nexus/factory-domain/views/filters/lists/shipping'
import { asksOf, dayWhere, filterWhere } from '../../../platform/list-filters/where'
import { receivingOrderWhere } from '../../purchasing/receiving'
import { onItsClock, onTheirDay, type GroupToday } from '../../../core/today'

/**
 * N33 — the filter bars of Receipts: the goods receipts and the order lines still to receive, each with its wall. The lists, the tiles,
 * the bars' choices and the Export file read the same ones.
 */

/** owr-s5-gh-walls (S5-01, the brand wall): the supplier is the receipt's party. */
export const receiptsOf = (actor: Actor): Prisma.GoodsReceiptWhereInput => scopeWhere(actor, INVENTORY_STOCK_VIEW, { company: 'companyId', site: 'siteId', party: 'supplierId' }) as Prisma.GoodsReceiptWhereInput

export const receiptBarWhere = (actor: Actor, f: string | undefined, today: GroupToday): Prisma.GoodsReceiptWhereInput =>
  filterWhere<typeof RECEIPT_FILTERS, Prisma.GoodsReceiptWhereInput>(RECEIPT_FILTERS, asksOf(actor, RECEIPT_FILTERS, f), {
    supplier: (ask) => ({ supplierId: { in: [...ask.values] } }),
    status: (ask) => ({ status: { in: [...ask.values] as (typeof GOODS_RECEIPT_STATUSES)[number][] } }),
    purchaseOrder: (ask) => ({ purchaseOrderId: { in: [...ask.values] } }),
    material: (ask) => ({ lines: { some: { itemId: { in: [...ask.values] } } } }),
    site: (ask) => ({ siteId: { in: [...ask.values] } }),
    received: (ask) => onItsClock(today, (day, zone) => dayWhere<Prisma.GoodsReceiptWhereInput>(ask, { today: day, column: (range) => ({ receivedAt: range ?? undefined }), zone })),
  })

/**
 * op-fx10 (the brand wall): the supplier is the order's party, as the purchase orders' own list scopes it (purchasing/orders.ts): an
 * order to a customer who also supplies (customer A) is that customer's — a person limited to other customers never meets it.
 * owr-ov-fmig (BLOCKS F13): a revision being changed (a draft, or waiting for its yes) takes goods too.
 */
export const expectedOrdersOf = (actor: Actor): Prisma.PurchaseOrderWhereInput => ({
  AND: [scopeWhere(actor, INVENTORY_RECEIVE, { company: 'companyId', site: 'siteId', party: 'partyId' }) as Prisma.PurchaseOrderWhereInput, receivingOrderWhere()],
})

/** B-W2a-31: a cancelled or closed-short line is no longer expected. */
export const TO_RECEIVE = { cancelledAt: null, closedShortAt: null } satisfies Prisma.PurchaseOrderLineWhereInput

/** The lines the bar and the search ask for: the search looks at the order, the supplier, the material and its colour. */
export function expectedLineWhere(actor: Actor, query: { readonly f?: string | undefined; readonly q?: string | undefined }, today: GroupToday): Prisma.PurchaseOrderLineWhereInput {
  const has = query.q ? { contains: query.q, mode: 'insensitive' as const } : null
  return {
    AND: [
      TO_RECEIVE,
      has ? { OR: [{ purchaseOrder: { is: { OR: [{ number: has }, { party: { is: { legalName: has } } }] } } }, { item: { is: { OR: [{ code: has }, { name: has }] } } }, { itemColour: { is: { name: has } } }] } : {},
      filterWhere<typeof EXPECTED_FILTERS, Prisma.PurchaseOrderLineWhereInput>(EXPECTED_FILTERS, asksOf(actor, EXPECTED_FILTERS, query.f), {
        supplier: (ask) => ({ partyId: { in: [...ask.values] } }),
        status: (ask) => ({ purchaseOrder: { is: { status: { in: [...ask.values] as PurchaseOrderStatus[] } } } }),
        purchaseOrder: (ask) => ({ purchaseOrderId: { in: [...ask.values] } }),
        material: (ask) => ({ itemId: { in: [...ask.values] } }),
        site: (ask) => ({ siteId: { in: [...ask.values] } }),
        due: (ask) => onTheirDay<Prisma.PurchaseOrderLineWhereInput>(today, (ids) => ({ purchaseOrder: { companyId: { in: ids } } }), (day) => dayWhere<Prisma.PurchaseOrderLineWhereInput>(ask, { today: day, column: (range) => ({ needDate: range ?? undefined }) })),
      }),
    ],
  }
}
