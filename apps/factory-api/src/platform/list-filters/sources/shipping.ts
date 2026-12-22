import type { Prisma } from '@nexus/factory-db'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { SHIPPING_VIEW } from '@nexus/factory-domain/shipping/permissions'
import { INVENTORY_RECEIVE, INVENTORY_STOCK_VIEW } from '@nexus/factory-domain/inventory/permissions'
import { EXPECTED_FILTERS, PICKING_FILTERS, READY_FILTERS, RECEIPT_FILTERS, SHIPMENT_FILTERS, TRANSFER_FILTERS } from '@nexus/factory-domain/views/filters/lists/shipping'
import { officeContextOf as stockDoor, wholeWarehouseDoor } from '../../../modules/inventory/ledger/access'
import { expectedOrdersOf, receiptsOf, TO_RECEIVE } from '../../../modules/inventory/receipts/filters'
import { pickedOrdersOf } from '../../../modules/inventory/issue/filters'
import { transfersOf } from '../../../modules/inventory/transfers/filters'
import { workOrderWhere } from '../../../modules/production/work-orders/scope'
import { officeContextOf as shippingDoor } from '../../../modules/shipping/access'
import { carrierChoices, shipmentsOf } from '../../../modules/shipping/shipments/filters'
import { filterSource, materialChoices, orderChoices, partyChoices, purchaseOrderChoices, siteChoices, styleChoices, type FilterSource } from '../source'

/** The open orders with garments quality released (Ready to ship), through the work orders the shipping list's right reaches. */
const readyOf = (actor: Actor): Prisma.SalesOrderWhereInput => ({
  status: { notIn: ['CANCELLED', 'CLOSED'] },
  lines: { some: { closedShortQuantity: null, workOrderSizes: { some: { qualityReleases: { some: {} }, workOrder: { is: { AND: [workOrderWhere(actor, SHIPPING_VIEW), { kind: { not: 'REPAIR' } }] } } } } } },
})
/** The orders a shipment goes out for (its first order: the same customer's). */
const shippedTo = (actor: Actor): Prisma.SalesOrderWhereInput => ({ shipments: { some: shipmentsOf(actor) } })
const shippedOrders = (actor: Actor): Prisma.SalesOrderWhereInput => ({ OR: [{ shipments: { some: shipmentsOf(actor) } }, { lines: { some: { shipmentLines: { some: { shipment: { is: shipmentsOf(actor) } } } } } }] })

/** N33 — the choices of the filter bars of receiving, picking, transfers and shipping, each through the list's own door and wall. */
export const SHIPPING_FILTERS: readonly FilterSource[] = [
  // The list names no customer: the bar says the name only with the right to see customers, else the code, as Production's customer box.
  filterSource(PICKING_FILTERS, stockDoor, INVENTORY_STOCK_VIEW, {
    customer: partyChoices((actor) => ({ workOrders: { some: pickedOrdersOf(actor) } })),
    product: styleChoices((actor) => ({ workOrders: { some: pickedOrdersOf(actor) } })),
    site: siteChoices((actor) => ({ workOrders: { some: pickedOrdersOf(actor) } })),
  }),
  filterSource(TRANSFER_FILTERS, wholeWarehouseDoor(INVENTORY_STOCK_VIEW), INVENTORY_STOCK_VIEW, {
    from: siteChoices((actor) => ({ transfersSent: { some: transfersOf(actor) } })),
    to: siteChoices((actor) => ({ transfersReceived: { some: transfersOf(actor) } })),
    material: materialChoices((actor) => ({ transferLines: { some: { transfer: { is: transfersOf(actor) } } } })),
  }),
  // Receipts and the expected lines say the supplier's name to everybody who reads them.
  filterSource(RECEIPT_FILTERS, stockDoor, INVENTORY_STOCK_VIEW, {
    supplier: partyChoices((actor) => ({ goodsReceipts: { some: receiptsOf(actor) } }), 'shown'),
    purchaseOrder: purchaseOrderChoices((actor) => ({ goodsReceipts: { some: receiptsOf(actor) } })),
    material: materialChoices((actor) => ({ goodsReceiptLines: { some: { receipt: { is: receiptsOf(actor) } } } })),
    site: siteChoices((actor) => ({ goodsReceipts: { some: receiptsOf(actor) } })),
  }),
  filterSource(EXPECTED_FILTERS, stockDoor, INVENTORY_RECEIVE, {
    supplier: partyChoices((actor) => ({ purchaseOrders: { some: { AND: [expectedOrdersOf(actor), { lines: { some: TO_RECEIVE } }] } } }), 'shown'),
    purchaseOrder: purchaseOrderChoices((actor) => ({ AND: [expectedOrdersOf(actor), { lines: { some: TO_RECEIVE } }] })),
    material: materialChoices((actor) => ({ purchaseOrderLines: { some: { AND: [TO_RECEIVE, { purchaseOrder: { is: expectedOrdersOf(actor) } }] } } })),
    site: siteChoices((actor) => ({ purchaseOrders: { some: { AND: [expectedOrdersOf(actor), { lines: { some: TO_RECEIVE } }] } } })),
  }),
  filterSource(SHIPMENT_FILTERS, shippingDoor, SHIPPING_VIEW, {
    // The list says the customer's name to everybody who reads it (shipping.view, its own customers).
    customer: partyChoices((actor) => ({ salesOrders: { some: shippedTo(actor) } }), 'shown'),
    carrier: carrierChoices(shipmentsOf),
    order: orderChoices(shippedOrders),
    site: siteChoices((actor) => ({ shipments: { some: shipmentsOf(actor) } })),
  }),
  filterSource(READY_FILTERS, shippingDoor, SHIPPING_VIEW, {
    customer: partyChoices((actor) => ({ salesOrders: { some: { OR: [shippedTo(actor), readyOf(actor)] } } }), 'shown'),
    order: orderChoices((actor) => ({ OR: [shippedOrders(actor), readyOf(actor)] })),
    carrier: carrierChoices(shipmentsOf),
    site: siteChoices((actor) => ({ OR: [{ shipments: { some: shipmentsOf(actor) } }, { workOrders: { some: { AND: [workOrderWhere(actor, SHIPPING_VIEW), { sizes: { some: { qualityReleases: { some: {} } } } }] } } }] })),
  }),
]
