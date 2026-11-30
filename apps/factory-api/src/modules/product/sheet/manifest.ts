import { defineManifest } from '../../../core/manifest'

/**
 * owr-s4-5 step 3 (S4 lead answer 6: the portal sheet route and its button are S4's) — the product sheet as a PDF, never a price.
 * The office reads it with product.styles.view over the style (its brand too); the customer's portal session with
 * portal.catalogue.view, only for a style its catalogue offers today (the reach of GET /portal/catalogue/:styleId/sizes: any other
 * style is the same 404). The floor gets no route.
 */
export const manifest = defineManifest({
  'GET /product/styles/:styleId/sheet.pdf': { audiences: ['office'], permission: 'product.styles.view', scope: 'record' },
  'GET /portal/catalogue/:styleId/sheet.pdf': { audiences: ['partner'], permission: 'portal.catalogue.view', scope: 'party' },
})
