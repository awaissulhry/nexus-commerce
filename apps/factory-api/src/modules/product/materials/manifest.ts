import { defineManifest } from '../../../core/manifest'

/**
 * The material library's routes (A2 SCR-047, SCR-048). Office only: the floor reads the materials it works with through
 * its work orders' frozen specification (later steps), never this library and never a cost. A material belongs to one
 * company or to every company of the tenant, so each handler checks it with can() and filters the list with
 * scopeWhere() (`record`). The standard cost has its own route and permission (product.materials.cost), and the cost
 * grain to send it or see it.
 */
export const manifest = defineManifest({
  'GET /product/materials': { audiences: ['office'], permission: 'product.materials.view', scope: 'record' },
  // Name, code, units and colours for one product the reader sees (./pick): never a price, a supplier or the stock.
  'GET /product/styles/:styleId/material-choices': { audiences: ['office'], permission: 'product.materials.pick', scope: 'record' },
  'GET /product/leather-facts': { audiences: ['office'], permission: 'product.materials.view', scope: 'record' },
  'GET /product/materials/:materialId': { audiences: ['office'], permission: 'product.materials.view', scope: 'record' },
  'POST /product/materials': { audiences: ['office'], permission: 'product.materials.manage', scope: 'record' },
  'PATCH /product/materials/:materialId': { audiences: ['office'], permission: 'product.materials.manage', scope: 'record' },
  'POST /product/materials/:materialId/archive': { audiences: ['office'], permission: 'product.materials.manage', scope: 'record' },
  'POST /product/materials/:materialId/reactivate': { audiences: ['office'], permission: 'product.materials.manage', scope: 'record' },
  'PUT /product/materials/:materialId/standard-cost': { audiences: ['office'], permission: 'product.materials.cost', scope: 'record' },
  // owr-s4-5 C6: the material's own days to come (the Materials row's "Wait, days"), under today's manage right.
  'PUT /product/materials/:materialId/lead-time': { audiences: ['office'], permission: 'product.materials.manage', scope: 'record' },
  'POST /product/materials/:materialId/colours': { audiences: ['office'], permission: 'product.materials.manage', scope: 'record' },
  'PATCH /product/materials/:materialId/colours/:colourId': { audiences: ['office'], permission: 'product.materials.manage', scope: 'record' },
  // B-W2b-328 (SCM-186): a material's colour and size variants, as its colours; the BOM size lines also need product.styles.view
  // (checked in the handler).
  'GET /product/materials/:materialId/variants': { audiences: ['office'], permission: 'product.materials.view', scope: 'record' },
  'POST /product/materials/:materialId/variants': { audiences: ['office'], permission: 'product.materials.manage', scope: 'record' },
  'PATCH /product/materials/:materialId/variants/:variantId': { audiences: ['office'], permission: 'product.materials.manage', scope: 'record' },
  'GET /product/materials/:materialId/variants/bom-sizes': { audiences: ['office'], permission: 'product.materials.view', scope: 'record' },
})
