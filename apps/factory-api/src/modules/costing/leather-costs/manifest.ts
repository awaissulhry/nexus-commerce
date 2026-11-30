import { defineManifest } from '../../../core/manifest'

/**
 * owr-s4-5a (S4 step 1.3 = C9; design cost.js "the cost in <leather>", chips "The material of the cost sheet"): a product's cost per
 * leather. Office only (A1 §2.6: the floor, partner and link sessions never see a cost). The handler checks costing.view over the
 * style's company and brand (another customer's product is not found), then the cost grain (403 in words otherwise).
 */
export const manifest = defineManifest({
  'GET /costing/styles/:styleId/leather-costs': { audiences: ['office'], permission: 'costing.view', scope: 'record' },
})
