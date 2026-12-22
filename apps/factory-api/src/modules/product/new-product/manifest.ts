import { defineManifest } from '../../../core/manifest'

/**
 * A new product in one press. The office only. Making and filling ask the READ right here, which every maker holds; each command asks the write
 * itself (../drafts/may-edit: product.styles.manage, or the designer's product.drafts.edit on a draft), the release and the certificate their
 * own right. Undo asks who may archive a product, or the person who made it, while it was never ordered (./undo.ts). Each product is checked with can(), its customer too (`record`).
 */
export const manifest = defineManifest({
  'GET /product/new-product': { audiences: ['office'], permission: 'product.styles.view', scope: 'record' },
  'POST /product/new-product': { audiences: ['office'], permission: 'product.styles.view', scope: 'record' },
  'POST /product/new-product/:styleId/fill': { audiences: ['office'], permission: 'product.styles.view', scope: 'record' },
  'POST /product/new-product/:styleId/undo': { audiences: ['office'], permission: 'product.styles.view', scope: 'record' },
  'GET /product/new-product/:styleId/open': { audiences: ['office'], permission: 'product.styles.view', scope: 'record' },
  'POST /product/new-product/:styleId/ask': { audiences: ['office'], permission: 'tasks.manage', scope: 'record' },
})
