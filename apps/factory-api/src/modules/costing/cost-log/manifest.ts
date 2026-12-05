import { defineManifest } from '../../../core/manifest'

/**
 * owr-s5-f5 (PRODUCTS row 11; prototype cost.js:84 + :88): a style's last changes of a price or a rate (the Cost tab's "Standard cost,
 * kept"). Office only. Read with costing.view over the style's company and brand (`record`; the handler checks both with can(): another
 * customer's private-label product is not found); the lines only with the cost grain (platform/audit/cost-held seesCostChanges).
 */
const view = { audiences: ['office'], permission: 'costing.view', scope: 'record' } as const

export const manifest = defineManifest({
  'GET /costing/styles/:styleId/cost-log': view,
})
