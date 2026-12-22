import { defineManifest } from '../../../core/manifest'

/**
 * The price of one order (office only). Where it stands: whoever reads the order. The window, the press, its way back and the cards: orders.manage,
 * and the handler asks the price right over the order's company and customer on top (no right of its own).
 */
const manage = { audiences: ['office'], permission: 'orders.manage', scope: 'record' } as const

export const manifest = defineManifest({
  'GET /sales/order-price/waiting': manage,
  // Said before the goods leave: who sees the shipment reads that a price is missing and who sets it, never an amount.
  'GET /sales/order-price/shipment/:shipmentId': { audiences: ['office'], permission: 'shipping.view', scope: 'record' },
  'GET /sales/order-price/:kind/:recordId/state': { audiences: ['office'], permission: 'orders.view', scope: 'record' },
  'GET /sales/order-price/:kind/:recordId': manage,
  'PUT /sales/order-price/:kind/:recordId': manage,
  'POST /sales/order-price/:kind/:recordId/take-back': manage,
  'POST /sales/order-price/:kind/:recordId/agreed': manage,
  'POST /sales/order-price/:kind/:recordId/agreed/take-back': manage,
})
