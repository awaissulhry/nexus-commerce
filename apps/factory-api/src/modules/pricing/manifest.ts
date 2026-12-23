import { defineManifest } from '../../core/manifest'

/**
 * The agreed prices (lane owr-, S4; owr-s4-1, owr-s4-2): the ONE price function's routes. No new permission (BASE-LANDED § 2: the
 * office price pages need pricelists.view AND money.price; lead 68 answer 1: the portal's Yes / Ask = portal.salesOrders.ask + the
 * partner price grain). A manifest names ONE permission; every handler checks the rest itself, per record (can() over the customer:
 * out of reach = "Customer not found.", the brand wall) and the price grain (403 in words: "Shown to people who see prices." /
 * "Prices are not part of your access.").
 *
 *   office reads    pricelists.view (record): the asks (owr-s4-1 step 1.4), the agreed sheets, the Prices read, the red count.
 *   office writes   pricelists.manage (record): the agreed cells, steps, rows, percent and the tick on an asked price.
 *                   orders.manage (record): our price typed on an order line and "Back to the agreed price" (amendments).
 *   portal          portal.salesOrders.view (party): the customer's sheet, its Prices read and red count, and its acts — Yes / Ask /
 *                   a row / a step check portal.salesOrders.ask in the handler; "Take the factory price" checks each writer's
 *                   right (a draft's portal.orderDrafts.edit, a sent request's or an order's portal.salesOrders.ask); the own price
 *                   on a SENT request portal.salesOrders.ask.
 */
const officeRead = { audiences: ['office'], permission: 'pricelists.view', scope: 'record' } as const
const officeWrite = { audiences: ['office'], permission: 'pricelists.manage', scope: 'record' } as const
const officeOrderWrite = { audiences: ['office'], permission: 'orders.manage', scope: 'record' } as const
const portal = { audiences: ['partner'], permission: 'portal.salesOrders.view', scope: 'party' } as const

export const manifest = defineManifest({
  'GET /pricing/agreed/asks': officeRead,
  // owr-s4-2 step 2.1: Finance › Agreed prices.
  'GET /pricing/agreed': officeRead,
  'PUT /pricing/agreed/cells': officeWrite,
  // A new price taken back while it waits; the office's yes to asked prices taken back.
  'POST /pricing/agreed/cells/take-back': officeWrite,
  'POST /pricing/agreed/asks/undo': officeWrite,
  'POST /pricing/agreed/steps': officeWrite,
  'PUT /pricing/agreed/steps/:stepId': officeWrite,
  'DELETE /pricing/agreed/steps/:stepId': officeWrite,
  'POST /pricing/agreed/rows': officeWrite,
  'POST /pricing/agreed/percent': officeWrite,
  'POST /pricing/agreed/asks/accept': officeWrite,
  // owr-s4-2 step 2.2: Orders › Agreed prices in the portal.
  'GET /portal/pricing/agreed': portal,
  'POST /portal/pricing/agreed/yes': portal,
  'POST /portal/pricing/agreed/yes/undo': portal,
  'POST /portal/pricing/agreed/asks/take-back': portal,
  'POST /portal/pricing/agreed/asks': portal,
  'POST /portal/pricing/agreed/rows': portal,
  'POST /portal/pricing/agreed/steps': portal,
  // owr-s4-2 steps 2.3–2.4: the two Prices reads, the ONE red count, the Prices sheet's writes.
  'GET /pricing/prices': officeRead,
  'GET /pricing/prices/not-equal': officeRead,
  'PUT /pricing/prices/lines/:lineId': officeOrderWrite,
  'POST /pricing/prices/lines/:lineId/back': officeOrderWrite,
  'GET /portal/pricing/prices': portal,
  'GET /portal/pricing/prices/not-equal': portal,
  'POST /portal/pricing/prices/take-factory': portal,
  'PUT /portal/pricing/prices/own': portal,
})
