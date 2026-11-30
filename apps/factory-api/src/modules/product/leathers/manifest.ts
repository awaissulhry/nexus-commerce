import { defineManifest } from '../../../core/manifest'

/**
 * owr-s4-5a (S4 step 1 = C9; design mat.js "Main material"): the leathers a product can be made in — the values of its ONE leather
 * option group. Office only (the floor and the portal read no option table; the portal sees a leather's NAME through its own
 * reads). The read asks product.styles.view; the change asks the same READ right here and the write in the handler: the draft
 * rule (drafts/may-edit.ts: product.styles.manage, or the designer's product.drafts.edit while the newest revision is a DRAFT),
 * over the style's company and brand (`record`).
 */
const view = { audiences: ['office'], permission: 'product.styles.view', scope: 'record' } as const

export const manifest = defineManifest({
  'GET /product/styles/:styleId/leathers': view,
  'PUT /product/styles/:styleId/leathers': view,
})
