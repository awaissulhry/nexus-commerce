import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { BENCH_PROBLEMS } from '@nexus/factory-domain/shipping/cartons/rules'
import { PACKAGING_KINDS, PALLET_KINDS } from '@nexus/factory-domain/shipping/packaging/rules'
import { PRINT_JOB_STATUSES } from '../../../platform/print/rules'
import { statusSchema } from '../views'

/**
 * The packing bench's cartons (B-W2b-384; LOG-007, LOG-003, LOG-010, LOG-013; design floor.pack, warehouse.shipments
 * "Cartons", "Carton 2 of 3"). No party, no address, no money: what the floor and the office both read. Weights are
 * kilograms (4 decimals), sizes centimetres (2 decimals), as decimal strings. A refusal is a 409 whose issue path names
 * its code (`refusal/<CODE>`, factory-domain shipping/cartons/rules CARTON_REFUSALS).
 */

const version = z.number().int().min(1).optional()
const code = z.string().trim().min(1).max(64)

const contentSchema = output({
  id: id(),
  shipmentLineId: id(),
  cellId: id(),
  styleId: id(),
  styleCode: z.string(),
  styleName: z.string(),
  colourwayId: id(),
  colourwayCode: z.string(),
  colourwayName: z.string(),
  size: z.string(),
  quantity: z.number().int(),
  workOrderNumber: z.string(),
  /** The lot of the garments (PPE Reg. art. 13): their work order's batch number. */
  batchNumber: z.string().nullable(),
  originCountry: z.string().nullable(),
  serials: z.array(output({ id: id(), serial: z.string(), packedAt: instant().nullable() })),
})

export const benchSchema = output({
  /** On the floor: its order is only for named people, and this person is not named: what the garment is and whose is left out (quality/final/named-answer.ts). */
  onlyNamed: z.boolean().optional(),
  shipment: output({ id: id(), number: z.string(), status: statusSchema, version: z.number().int(), companyId: id(), siteId: id() }),
  /** The hold in force (its reason; the floor never reads the words), or null. */
  hold: output({ reason: z.string(), placedAt: instant() }).nullable(),
  /** Ordered against packed per style, colour and size. */
  grid: z.array(
    output({
      styleId: id(),
      styleCode: z.string(),
      styleName: z.string(),
      colourwayId: id(),
      colourwayCode: z.string(),
      colourwayName: z.string(),
      serialTracked: z.boolean(),
      batchNumbers: z.array(z.string()),
      sizes: z.array(output({ size: z.string(), cellIds: z.array(id()), ordered: z.number().int(), packed: z.number().int() })),
    }),
  ),
  cartons: z.array(
    output({
      id: id(),
      version: z.number().int(),
      seq: z.number().int(),
      closed: z.boolean(),
      cartonNumber: z.number().int().nullable(),
      cartonCount: z.number().int().nullable(),
      marksPrintedAt: instant().nullable(),
      /** Closed, numbered for its place and the shipment's count, its marks printed since. */
      marksCurrent: z.boolean(),
      /** A label of it was printed at some time (so an outdated one is printed again), on a printer or as a PDF. */
      marksPrintedBefore: z.boolean(),
      /** The print job of the label that is good now: sent is not printed yet. Null: none (never printed, out of date, or a PDF). */
      marksJob: output({ id: id(), status: z.enum(PRINT_JOB_STATUSES), /** How old it is, by the server's clock: a phone's may be minutes off. */ ageMs: z.number().int() }).nullable(),
      /** An older label of it is at the printer already and nobody said that it came out: it may still come, beside the good one. */
      oldLabelMayCome: z.boolean(),
      /** The good one comes after it out of the same printer: the last one is right. Else nobody knows which comes last. */
      oldLabelFirst: z.boolean(),
      labelled: z.boolean(),
      packagingType: output({ id: id(), name: z.string(), kind: z.enum(PACKAGING_KINDS) }).nullable(),
      grossWeightKg: z.string().nullable(),
      /** The gross weight less the packaging's tare. */
      netWeightKg: z.string().nullable(),
      lengthCm: z.string().nullable(),
      widthCm: z.string().nullable(),
      heightCm: z.string().nullable(),
      garments: z.number().int(),
      contents: z.array(contentSchema),
    }),
  ),
  /** The carton a scan without one goes into (null: the next scan opens a new one). */
  openCartonId: id().nullable(),
  /** What a carton may be packed in (in use; never the cost). */
  packagingTypes: z.array(
    output({
      id: id(),
      name: z.string(),
      kind: z.enum(PACKAGING_KINDS),
      innerLengthCm: z.string().nullable(),
      innerWidthCm: z.string().nullable(),
      innerHeightCm: z.string().nullable(),
      tareKg: z.string().nullable(),
      maxWeightKg: z.string().nullable(),
      palletKind: z.enum(PALLET_KINDS).nullable(),
    }),
  ),
  /** Every garment on it is released by quality; false: some are beyond their release (SHIP_UNRELEASED). */
  allReleased: z.boolean(),
  /** The default packaging for the open carton's garments (or the next ones to scan). */
  suggestedPackagingTypeId: id().nullable(),
  /** What the bench still has to do (NOT_SCANNED, CARTON_OPEN, MARKS_NOT_PRINTED). */
  problems: z.array(z.enum(BENCH_PROBLEMS)),
})

const shipmentParams = input({ shipmentId: id() })
const cartonParams = input({ shipmentId: id(), parcelId: id() })

export const benchContract = defineContract({ params: shipmentParams, response: { 200: benchSchema } })

export const scanContract = defineContract({
  params: shipmentParams,
  body: input({
    version,
    /** The basket's card, the serial, SKU, barcode or batch label as scanned. */
    code,
    /** The cell chosen on the size grid (a batch label names no size). */
    cellId: id().optional(),
    /** The carton; default the open carton, else a new one. */
    parcelId: id().optional(),
    /** When the tablet scanned it (a queued scan; believed when it is not ahead of the server nor too old). */
    occurredAt: instant().optional(),
  }),
  response: {
    200: output({
      /** `quantity`: how many garments went in with it (a basket's card: all of the basket the shipment needs), `basket`: the card's code. */
      scan: output({ kind: z.enum(['SERIAL', 'SKU', 'BATCH', 'BASKET']), cellId: id(), parcelId: id(), cartonSeq: z.number().int(), shipmentLineId: id(), serialId: id().nullable(), newCarton: z.boolean(), quantity: z.number().int(), basket: z.string().nullable() }),
      bench: benchSchema,
    }),
  },
})

export const takeOutContract = defineContract({
  params: cartonParams,
  body: input({ version, code, cellId: id().optional() }),
  response: { 200: output({ takenOut: output({ parcelId: id(), cartonSeq: z.number().int(), cellId: id(), serialId: id().nullable(), quantity: z.number().int(), reopened: z.boolean() }), bench: benchSchema }) },
})

const copies = z.number().int().min(1).max(10).optional()

const centimetres = z.string().trim().min(1).max(16)
export const boxSize = input({ lengthCm: centimetres, widthCm: centimetres, heightCm: centimetres })

export const closeContract = defineContract({
  params: cartonParams,
  body: input({
    version,
    /** Default: the carton's own, else the default for its garments. */
    packagingTypeId: id().optional(),
    /** The box is none of the company's box types: its own size, typed. Not together with a type. */
    size: boxSize.optional(),
    grossWeightKg: z.string().trim().max(24).optional(),
    /** Print its marks after closing it (default yes). */
    print: z.boolean().optional(),
    printerId: id().optional(),
    copies,
  }),
  response: {
    200: output({
      /** `packagingTypeId` null: a box of no type (its own size, or none said by a company that has no box types yet). */
      closed: output({ parcelId: id(), cartonNumber: z.number().int(), cartonCount: z.number().int(), packagingTypeId: id().nullable(), garments: z.number().int(), warnings: z.array(z.enum(['OVERWEIGHT'])) }),
      marks: output({ printed: z.boolean(), jobIds: z.array(id()), problem: output({ code: z.string(), message: z.string() }).nullable() }),
      bench: benchSchema,
    }),
  },
})

const parcelIds = z.array(id()).min(1).max(99).optional()

export const printMarksContract = defineContract({
  params: shipmentParams,
  body: input({ parcelIds, printerId: id().optional(), copies }),
  response: { 201: output({ jobs: z.array(output({ jobId: id(), parcelId: id() })) }) },
})

export const marksPdfContract = defineContract({ params: shipmentParams, body: input({ parcelIds, copies }), response: {} })
