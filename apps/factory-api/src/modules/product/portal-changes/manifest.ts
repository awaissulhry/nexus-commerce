import { defineManifest } from '../../../core/manifest'

/**
 * owr-s4-34 (full list row 12): the customer's own change asks of a product in its portal catalogue — only a style its catalogue offers
 * today (the reach of GET /portal/catalogue/:styleId: any other is the same 404 as a style that does not exist). Reading them is the
 * catalogue's right; asking is the customer's right to ask for changes (portal.salesOrders.ask: the Buyer, the Admin follows), only on the
 * customer's OWN design (the Owner's 3A), never in an office preview — checked in the handler.
 */
export const manifest = defineManifest({
  'GET /portal/catalogue/:styleId/change-asks': { audiences: ['partner'], permission: 'portal.catalogue.view', scope: 'party' },
  'POST /portal/catalogue/:styleId/change-asks': { audiences: ['partner'], permission: 'portal.salesOrders.ask', scope: 'party' },
})
