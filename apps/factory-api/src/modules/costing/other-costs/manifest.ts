import { defineManifest } from '../../../core/manifest'

/**
 * owb-pd-lm7s: a style's other costs of one piece (the Cost tab's "Other costs" and "Add a cost"). Office only. Read with
 * costing.view, written with costing.sheets.manage, each over the style's company (`record`; the handler checks the style, its
 * brand and the company with can()) and the cost grain (403 in words without it).
 */
const view = { audiences: ['office'], permission: 'costing.view', scope: 'record' } as const
const manage = { audiences: ['office'], permission: 'costing.sheets.manage', scope: 'record' } as const

export const manifest = defineManifest({
  'GET /costing/styles/:styleId/other-costs': view,
  'POST /costing/styles/:styleId/other-costs': manage,
  'PATCH /costing/styles/:styleId/other-costs/:costId': manage,
  'DELETE /costing/styles/:styleId/other-costs/:costId': manage,
})
