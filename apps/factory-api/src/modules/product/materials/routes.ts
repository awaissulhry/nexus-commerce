import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { addColour, updateColour } from './colours'
import {
  addColourContract,
  archiveMaterialContract,
  createMaterialContract,
  getMaterialContract,
  leatherFactsContract,
  leadTimeContract,
  listMaterialsContract,
  materialChoicesContract,
  reactivateMaterialContract,
  standardCostContract,
  updateColourContract,
  updateMaterialContract,
} from './contract'
import { leatherFacts } from './leather-facts'
import { manifest } from './manifest'
import { readStyleFor } from '../bom/store'
import { materialChoices } from './pick'
import { createMaterial, getMaterial, listMaterials, moveMaterial, setLeadTime, setStandardCost, updateMaterial } from './materials'
// B-W2b-328 (SCM-186): colour and size variants of one material.
import { addVariants, addVariantsContract, bomSizes, bomSizesContract, listVariants, listVariantsContract, updateVariant, updateVariantContract } from './variants'

/**
 * The material library (product module, B-W1-09; A2 SCR-047 "Materials & trims", SCR-048 "Material record"): leather,
 * textiles, linings, trims, protectors, labels and the parts we make, with their units and conversions, colours, make
 * or buy, tracking, Cr VI settings and standard purchase price. Imports go through platform/imports (importer
 * `product.materials`, ./importer.ts).
 */
export default defineRoutes('product.materials', manifest, async (app) => {
  app.get('/product/materials', { schema: listMaterialsContract }, async (request) => listMaterials(request, request.query))

  app.get('/product/styles/:styleId/material-choices', { schema: materialChoicesContract }, async (request) => materialChoices(request, await readStyleFor(request, request.params.styleId), request.query.q))

  app.get('/product/leather-facts', { schema: leatherFactsContract }, async (request) => leatherFacts(request, request.query))

  app.get('/product/materials/:materialId', { schema: getMaterialContract }, async (request) => ({ material: await getMaterial(request, request.params.materialId) }))

  app.post('/product/materials', { schema: createMaterialContract }, async (request, reply) =>
    reply.code(201).send({ material: await createMaterial(request, request.body, idempotencyKeyFrom(request)) }),
  )

  app.patch('/product/materials/:materialId', { schema: updateMaterialContract }, async (request) => ({
    material: await updateMaterial(request, request.params.materialId, request.body, idempotencyKeyFrom(request)),
  }))

  app.post('/product/materials/:materialId/archive', { schema: archiveMaterialContract }, async (request) => ({
    material: await moveMaterial(request, request.params.materialId, 'ARCHIVED', request.body, idempotencyKeyFrom(request)),
  }))

  app.post('/product/materials/:materialId/reactivate', { schema: reactivateMaterialContract }, async (request) => ({
    material: await moveMaterial(request, request.params.materialId, 'ACTIVE', request.body, idempotencyKeyFrom(request)),
  }))

  app.put('/product/materials/:materialId/standard-cost', { schema: standardCostContract }, async (request) => ({
    material: await setStandardCost(request, request.params.materialId, request.body, idempotencyKeyFrom(request)),
  }))

  // owr-s4-5 C6: the material's own days to come (the Materials row's "Wait, days").
  app.put('/product/materials/:materialId/lead-time', { schema: leadTimeContract }, async (request) => setLeadTime(request, request.params.materialId, request.body, idempotencyKeyFrom(request)))

  app.post('/product/materials/:materialId/colours', { schema: addColourContract }, async (request, reply) =>
    reply.code(201).send({ material: await addColour(request, request.params.materialId, request.body, idempotencyKeyFrom(request)) }),
  )

  app.patch('/product/materials/:materialId/colours/:colourId', { schema: updateColourContract }, async (request) => ({
    material: await updateColour(request, request.params.materialId, request.params.colourId, request.body, idempotencyKeyFrom(request)),
  }))

  // B-W2b-328 (SCM-186): the material's colour and size variants (./variants.ts): a purchase order line, a lot and a BOM size
  // line name one.
  app.get('/product/materials/:materialId/variants', { schema: listVariantsContract }, async (request) => listVariants(request, request.params.materialId, request.query))

  app.post('/product/materials/:materialId/variants', { schema: addVariantsContract }, async (request, reply) => reply.code(201).send(await addVariants(request, request.params.materialId, request.body, idempotencyKeyFrom(request))))

  app.patch('/product/materials/:materialId/variants/:variantId', { schema: updateVariantContract }, async (request) => updateVariant(request, request.params.materialId, request.params.variantId, request.body, idempotencyKeyFrom(request)))

  app.get('/product/materials/:materialId/variants/bom-sizes', { schema: bomSizesContract }, async (request) => bomSizes(request, request.params.materialId))
})
