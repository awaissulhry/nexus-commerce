import { z } from 'zod'
import { defineContract, id, input, output, overrideField } from '@nexus/factory-domain/core/contracts'
import { SAY_LEFT, SAY_PROTECTION_MAX } from '@nexus/factory-domain/product/styles/say-protection'
import { addSizesBody, createScaleBody, listScalesQuery, reorderSizesBody, scaleRow, scaleStatusBody, scaleView, updateScaleBody, updateSizeBody } from '@nexus/factory-domain/product/sizes/contracts'
import {
  colourwayBody,
  createRevisionBody,
  createStyleBody,
  duplicatedView,
  duplicateOfferQuery,
  duplicateOfferView,
  duplicateStyleBody,
  generatedSkus,
  garmentTrackingBody,
  generateSkusBody,
  colourRow,
  listColoursQuery,
  listStylesQuery,
  revisionView,
  styleRow,
  styleStatusBody,
  styleOrdersView,
  styleView,
  updateColourwayBody,
  updateSkuBody,
  updateStyleBody,
} from '@nexus/factory-domain/product/styles/contracts'

/**
 * The style and size scale routes' contracts (A2 SCR-040, SCR-041, SCR-049): the bodies and answers are
 * factory-domain's product/styles/contracts and product/sizes/contracts. No money here.
 */

const one = { 200: output({ style: styleView }) }
const created = { 201: output({ style: styleView }) }
const style = input({ styleId: id() })
const scaleOne = { 200: output({ scale: scaleView }) }
const scale = input({ scaleId: id() })

export const listStylesContract = defineContract({
  querystring: listStylesQuery,
  response: { 200: output({ styles: z.array(styleRow), nextCursor: z.string().nullable(), count: z.number().int() }) },
})
// s2-lines-tabs (D7): `forCustomer` as the list's (F-CT-S1) — the style as ONE customer's order may take it: without the colours made for another.
export const getStyleContract = defineContract({ params: style, querystring: input({ forCustomer: id().optional() }), response: one })
// owb-pd1 1.1: where the product is used — its open order lines (no money).
export const styleOrdersContract = defineContract({ params: style, response: { 200: styleOrdersView } })
export const createStyleContract = defineContract({ body: createStyleBody, response: created })
export const updateStyleContract = defineContract({ params: style, body: updateStyleBody, response: one })
const styleNamed = { id: id(), code: z.string(), name: z.string() }
/** "Does it protect the rider?", for one product or many: what was said, and what stays open and why. */
export const sayProtectionContract = defineContract({
  body: input({ styleIds: z.array(id()).min(1).max(SAY_PROTECTION_MAX), protects: z.boolean(), override: overrideField().optional() }),
  response: { 200: output({ said: z.array(output({ ...styleNamed, version: z.number().int() })), left: z.array(output({ ...styleNamed, because: z.enum(SAY_LEFT) })) }) },
})
export const sayProtectionBackContract = defineContract({
  body: input({ styles: z.array(input({ id: id(), version: z.number().int().positive() })).min(1).max(SAY_PROTECTION_MAX) }),
  response: { 200: output({ open: z.array(output(styleNamed)), /** The "no" from before stands again, without a reason. */ stands: z.array(output(styleNamed)), kept: z.array(output(styleNamed)) }) },
})
export const styleStatusContract = defineContract({ params: style, body: styleStatusBody, response: one })
export const garmentTrackingContract = defineContract({ params: style, body: garmentTrackingBody, response: one })

export const addColourwayContract = defineContract({ params: style, body: colourwayBody, response: created })
export const updateColourwayContract = defineContract({ params: input({ styleId: id(), colourwayId: id() }), body: updateColourwayBody, response: one })

export const generateSkusContract = defineContract({ params: style, body: generateSkusBody, response: { 200: generatedSkus } })
export const updateSkuContract = defineContract({ params: input({ styleId: id(), skuId: id() }), body: updateSkuBody, response: one })

export const duplicateOfferContract = defineContract({ params: style, querystring: duplicateOfferQuery, response: { 200: output({ offer: duplicateOfferView }) } })
export const duplicateStyleContract = defineContract({ params: style, body: duplicateStyleBody, response: { 201: duplicatedView } })

export const listRevisionsContract = defineContract({ params: style, response: { 200: output({ revisions: z.array(revisionView) }) } })
export const createRevisionContract = defineContract({ params: style, body: createRevisionBody, response: { 201: output({ revision: revisionView }) } })

export const listColoursContract = defineContract({ querystring: listColoursQuery, response: { 200: output({ colours: z.array(colourRow) }) } })

export const listScalesContract = defineContract({
  querystring: listScalesQuery,
  response: { 200: output({ scales: z.array(scaleRow), nextCursor: z.string().nullable(), count: z.number().int() }) },
})
export const getScaleContract = defineContract({ params: scale, response: scaleOne })
export const createScaleContract = defineContract({ body: createScaleBody, response: { 201: output({ scale: scaleView }) } })
export const updateScaleContract = defineContract({ params: scale, body: updateScaleBody, response: scaleOne })
export const addSizesContract = defineContract({ params: scale, body: addSizesBody, response: { 201: output({ scale: scaleView }) } })
export const reorderSizesContract = defineContract({ params: scale, body: reorderSizesBody, response: scaleOne })
export const updateSizeContract = defineContract({ params: input({ scaleId: id(), sizeId: id() }), body: updateSizeBody, response: scaleOne })
export const scaleStatusContract = defineContract({ params: scale, body: scaleStatusBody, response: scaleOne })
