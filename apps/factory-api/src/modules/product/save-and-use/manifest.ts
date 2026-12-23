import { defineManifest } from '../../../core/manifest'

/**
 * A change of a product in one press. The office only. The routes ask the READ right; each command asks the write itself: the materials' or
 * the route's right (or a designer's, on a version nobody uses yet), and product.bom.release to put it into use. Each product is checked with
 * can(), its customer too (`record`).
 */
export const manifest = defineManifest({
  'POST /product/styles/:styleId/save-and-use/look': { audiences: ['office'], permission: 'product.bom.view', scope: 'record' },
  'POST /product/styles/:styleId/save-and-use': { audiences: ['office'], permission: 'product.bom.view', scope: 'record' },
  'POST /product/styles/:styleId/revisions/:revisionId/use-again': { audiences: ['office'], permission: 'product.bom.release', scope: 'record' },
  'POST /product/styles/:styleId/take-version': { audiences: ['office'], permission: 'product.bom.release', scope: 'record' },
  'GET /product/styles/:styleId/who-gets-it': { audiences: ['office'], permission: 'product.bom.view', scope: 'record' },
})
