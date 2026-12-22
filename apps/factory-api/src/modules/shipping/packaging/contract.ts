import { z } from 'zod'
import { currency, defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { money } from '@nexus/factory-domain/money/marked'
import { MARK_LANGUAGE, MARK_LOGOS_MAX, MARK_ROWS_MAX, PACKAGING_KINDS, PALLET_KINDS, SHIPPING_MARK_FIELDS } from '@nexus/factory-domain/shipping/packaging/rules'

/**
 * Packaging and carton marks (B-W2b-384; LOG-008, LOG-013; design warehouse.shipping "Packaging"). Sizes are centimetres
 * (2 decimals), weights kilograms (4 decimals), the cost per unit a decimal of its currency (6 decimals), as decimal
 * strings; a field left out of a change stays, null clears it. The cost is money.cost: dropped from the answer without the
 * grain, refused in a request without it.
 */

const version = z.number().int().min(1).optional()
const centimetres = z.string().trim().max(16)
const kilograms = z.string().trim().max(24)
const name = z.string().max(200)
const active = z.boolean().optional()

const typeSchema = output({
  id: id(),
  companyId: id(),
  kind: z.enum(PACKAGING_KINDS),
  name: z.string(),
  innerLengthCm: z.string().nullable(),
  innerWidthCm: z.string().nullable(),
  innerHeightCm: z.string().nullable(),
  tareKg: z.string().nullable(),
  maxWeightKg: z.string().nullable(),
  palletKind: z.enum(PALLET_KINDS).nullable(),
  /** What one unit costs us (FIN-011), or null: not recorded. */
  cost: money.cost(output({ perUnit: z.string(), currency: z.string() }).nullable()),
  active: z.boolean(),
  version: z.number().int(),
  updatedAt: instant(),
})

const typeFields = {
  innerLengthCm: centimetres.nullable().optional(),
  innerWidthCm: centimetres.nullable().optional(),
  innerHeightCm: centimetres.nullable().optional(),
  tareKg: kilograms.nullable().optional(),
  maxWeightKg: kilograms.nullable().optional(),
  palletKind: z.enum(PALLET_KINDS).nullable().optional(),
  cost: money.cost(input({ perUnit: z.string().trim().max(32), currency: currency() }).nullable()),
  active,
}

export const listTypesContract = defineContract({
  querystring: input({ companyId: id().optional(), kind: z.enum(PACKAGING_KINDS).optional(), active: z.enum(['true', 'false']).transform((value) => value === 'true').optional() }),
  response: { 200: output({ types: z.array(typeSchema) }) },
})

/** The sizes packers typed for boxes that are no box type of the company yet, the newest first: the office keeps one as a type. */
export const typedSizesContract = defineContract({
  querystring: input({ companyId: id() }),
  response: { 200: output({ sizes: z.array(output({ lengthCm: z.string(), widthCm: z.string(), heightCm: z.string(), boxes: z.number().int(), lastAt: instant() })) }) },
})

export const createTypeContract = defineContract({
  body: input({ companyId: id(), kind: z.enum(PACKAGING_KINDS), name, ...typeFields }),
  response: { 201: output({ type: typeSchema }) },
})

export const changeTypeContract = defineContract({
  params: input({ typeId: id() }),
  body: input({ version, name: name.optional(), ...typeFields }),
  response: { 200: output({ type: typeSchema }) },
})

const named = output({ code: z.string(), name: z.string() })

const defaultSchema = output({
  id: id(),
  companyId: id(),
  kind: z.enum(PACKAGING_KINDS),
  packagingTypeId: id(),
  packagingTypeName: z.string(),
  styleId: id().nullable(),
  style: named.nullable(),
  sizeScaleId: id().nullable(),
  sizeScale: named.nullable(),
  fromSize: z.string().nullable(),
  toSize: z.string().nullable(),
  /** owb-pd-f5: a CARTON default's garments per carton (1 to 10 000; the live cost's carton share); null: not said. */
  garmentsPerCarton: z.number().int().nullable(),
  active: z.boolean(),
  version: z.number().int(),
  updatedAt: instant(),
})

const sizeCode = z.string().trim().max(20)
/** owb-pd-f5: how many garments one carton holds (a CARTON default only). */
const garmentsPerCarton = z.number().int().min(1).max(10000).nullable().optional()

export const listDefaultsContract = defineContract({
  querystring: input({ companyId: id().optional(), styleId: id().optional(), active: z.enum(['true', 'false']).transform((value) => value === 'true').optional() }),
  response: { 200: output({ defaults: z.array(defaultSchema) }) },
})

export const createDefaultContract = defineContract({
  body: input({
    companyId: id(),
    packagingTypeId: id(),
    /** The style (its size run over the style's own scale), or none: every style of the scale's run. */
    styleId: id().nullable().optional(),
    sizeScaleId: id().nullable().optional(),
    fromSize: sizeCode.nullable().optional(),
    toSize: sizeCode.nullable().optional(),
    garmentsPerCarton, // owb-pd-f5
  }),
  response: { 201: output({ default: defaultSchema }) },
})

export const changeDefaultContract = defineContract({
  params: input({ defaultId: id() }),
  body: input({ version, packagingTypeId: id().optional(), active, garmentsPerCarton /* owb-pd-f5 */ }),
  response: { 200: output({ default: defaultSchema }) },
})

/** Box labels: a row as answered: a mark field, or a row of the Owner's own (a fixed text, or a value typed on each shipment). */
const rowSchema = z.discriminatedUnion('kind', [
  output({ id: z.string(), kind: z.literal('FIELD'), field: z.enum(SHIPPING_MARK_FIELDS), on: z.boolean(), name: z.string().nullable(), big: z.boolean() }),
  output({ id: z.string(), kind: z.literal('OWN'), on: z.boolean(), name: z.string(), text: z.string().nullable(), perShipment: z.boolean(), big: z.boolean() }),
])

const templateSchema = output({
  id: id(),
  companyId: id(),
  /** The customer or brand; null: the company's default. */
  partyId: id().nullable(),
  party: output({ code: z.string(), legalName: z.string() }).nullable(),
  /** The fields that print, in order: those of its rows that are on. */
  fields: z.array(z.enum(SHIPPING_MARK_FIELDS)),
  /** The label's rows, in order (a template kept before the rows existed: its fields, all on). */
  rows: z.array(rowSchema),
  /** 0 to 2, the left one first. */
  logos: z.array(output({ fileId: id(), name: z.string() })),
  /** The QR code and the box code at the foot. */
  showCode: z.boolean(),
  language: z.string(),
  active: z.boolean(),
  version: z.number().int(),
  updatedAt: instant(),
})

const fields = z.array(z.enum(SHIPPING_MARK_FIELDS)).min(1).max(SHIPPING_MARK_FIELDS.length)
/** The lengths and the row rules are said in words by factory-domain shipping/packaging/rules markTemplateProblems. */
const words = z.string().max(400)
const rows = z
  .array(
    z.discriminatedUnion('kind', [
      // A row without an id gets one (a field's: its name).
      input({ id: z.string().max(64).optional(), kind: z.literal('FIELD'), field: z.enum(SHIPPING_MARK_FIELDS), on: z.boolean(), name: words.nullable(), big: z.boolean() }),
      input({ id: z.string().max(64).optional(), kind: z.literal('OWN'), on: z.boolean(), name: words, text: words.nullable(), perShipment: z.boolean(), big: z.boolean() }),
    ]),
  )
  .max(MARK_ROWS_MAX)
const logos = z.array(input({ fileId: id() })).max(MARK_LOGOS_MAX)
/** The label's own parts; `fields` alone (as before the rows) stands for those rows, all on; never both. */
const label = { fields: fields.optional(), rows: rows.optional(), logos: logos.optional(), showCode: z.boolean().optional() }
const language = z.string().regex(MARK_LANGUAGE, 'Expected a language of two lower-case letters (ISO 639-1).')

export const listTemplatesContract = defineContract({
  querystring: input({ companyId: id().optional(), partyId: id().optional(), active: z.enum(['true', 'false']).transform((value) => value === 'true').optional() }),
  response: { 200: output({ templates: z.array(templateSchema) }) },
})

export const createTemplateContract = defineContract({
  body: input({ companyId: id(), partyId: id().nullable().optional(), ...label, language }),
  response: { 201: output({ template: templateSchema }) },
})

/** Box labels: a template as the screen holds it (saved or not) → its label as a PDF, with invented facts. */
export const testLabelContract = defineContract({
  body: input({ companyId: id(), partyId: id().nullable().optional(), ...label, language }),
  response: {},
})

export const changeTemplateContract = defineContract({
  params: input({ templateId: id() }),
  body: input({ version, ...label, language: language.optional(), active }),
  response: { 200: output({ template: templateSchema }) },
})
