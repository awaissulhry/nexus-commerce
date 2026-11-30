import { defineManifest } from '../../../core/manifest'

/**
 * owr-s4-14b item 14 (SP-22 / SP-23; design prod.js:114-131): a product's "What changed" on Versions & changes. Office only (the
 * floor has no product page; the customer's portal has no history). Read with product.styles.view over the style's company and
 * brand (`record`; the handler reads the style as readStyle does, so brand B's product is the same 404 as an unknown one). The asks'
 * lines need product.changes.view (its own wall), the cost lines costing.view and the cost grain — both checked in the handler.
 */
export const manifest = defineManifest({
  'GET /product/styles/:styleId/history': { audiences: ['office'], permission: 'product.styles.view', scope: 'record' },
})
