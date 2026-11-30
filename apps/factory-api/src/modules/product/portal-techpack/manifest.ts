import { defineManifest } from '../../../core/manifest'

/**
 * owr-s4-7s step 5 (round 38 techPortalCard, R75 a, walk 134): the customer's tech packs on the page of its OWN design. Partner
 * sessions only, inside their party. The list asks portal.catalogue.view (the catalogue product page's right); the download asks
 * the right today's brand copies use (S4 lead Q8: portal.samples.view, `/portal/samples/tech-packs/:documentId/download`).
 */
export const manifest = defineManifest({
  'GET /portal/catalogue/:styleId/tech-packs': { audiences: ['partner'], permission: 'portal.catalogue.view', scope: 'party' },
  'POST /portal/catalogue/:styleId/tech-packs/:documentId/download': { audiences: ['partner'], permission: 'portal.samples.view', scope: 'party' },
})
