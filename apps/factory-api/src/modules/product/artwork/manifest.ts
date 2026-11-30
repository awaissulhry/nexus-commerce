import { defineManifest } from '../../../core/manifest'

/**
 * owr-s4-7s step 2 (round 38 "Logos and artwork"): a product's logo rows. Office only (StyleArtwork: the floor and the partner
 * role read none). Every route asks the READ right here (product.styles.view, which every writer holds too); the writes ask in the
 * handler (S4 lead Q2): product.styles.manage or the designer's product.drafts.edit, at ANY revision status (R72 a: logo rows
 * change at any time), never on an archived product; over the style's company and brand (`record`).
 */
const view = { audiences: ['office'], permission: 'product.styles.view', scope: 'record' } as const

export const manifest = defineManifest({
  'GET /product/styles/:styleId/artwork': view,
  'POST /product/styles/:styleId/artwork': view,
  'PATCH /product/styles/:styleId/artwork/:artworkId': view,
  'POST /product/styles/:styleId/artwork/:artworkId/take-out': view,
  'POST /product/styles/:styleId/artwork/:artworkId/put-back': view,
})
