import { z } from 'zod'
import type { ApiClient } from '../../../../lib/api/client'
import { seg, taskProblemOf, type TaskOutcome } from '../../shared/task-api'

/**
 * What stands in the boxes of a shipment (apps/factory-api modules/shipping/cartons, the bench): the size grid ordered against packed, the
 * boxes with their contents, the open one, the packaging to choose and the suggested one, the hold in force, what packing still needs —
 * and the labels made as a PDF here. Every answer is checked against its shape. Never money, a customer or an address.
 */

const instant = z.string()
const PACKAGING_KINDS = ['CARTON', 'BOX', 'PALLET', 'POLYBAG', 'HANGER'] as const
export const BENCH_PROBLEMS = ['NOT_SCANNED', 'SERIALS_NOT_IN_CARTONS', 'CARTON_OPEN', 'MARKS_NOT_PRINTED'] as const
export type BenchProblem = (typeof BENCH_PROBLEMS)[number]

const contentSchema = z.object({
  id: z.string(),
  shipmentLineId: z.string(),
  cellId: z.string(),
  styleCode: z.string(),
  styleName: z.string(),
  colourwayCode: z.string(),
  colourwayName: z.string(),
  size: z.string(),
  quantity: z.number(),
  workOrderNumber: z.string(),
  batchNumber: z.string().nullable(),
  serials: z.array(z.object({ id: z.string(), serial: z.string(), packedAt: instant.nullable() })),
})
export type BenchContent = z.infer<typeof contentSchema>

const cartonSchema = z.object({
  id: z.string(),
  version: z.number(),
  seq: z.number(),
  closed: z.boolean(),
  cartonNumber: z.number().nullable(),
  cartonCount: z.number().nullable(),
  marksPrintedAt: instant.nullable(),
  marksCurrent: z.boolean(),
  /** A label of it was printed at some time (so an outdated one is printed again). */
  marksPrintedBefore: z.boolean(),
  /** The print job of the label that is good now: sent is not printed yet. Null: none, or a PDF. */
  marksJob: z.object({ id: z.string(), status: z.enum(['QUEUED', 'SENT', 'PRINTED', 'FAILED']), ageMs: z.number() }).nullable(),
  /** Its old label is at the printer already: it may still come out. */
  oldLabelMayCome: z.boolean(),
  oldLabelFirst: z.boolean(),
  labelled: z.boolean(),
  packagingType: z.object({ id: z.string(), name: z.string(), kind: z.enum(PACKAGING_KINDS) }).nullable(),
  grossWeightKg: z.string().nullable(),
  netWeightKg: z.string().nullable(),
  garments: z.number(),
  contents: z.array(contentSchema),
})
export type BenchCarton = z.infer<typeof cartonSchema>

const packagingSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(PACKAGING_KINDS),
  innerLengthCm: z.string().nullable(),
  innerWidthCm: z.string().nullable(),
  innerHeightCm: z.string().nullable(),
  tareKg: z.string().nullable(),
  maxWeightKg: z.string().nullable(),
})
export type BenchPackaging = z.infer<typeof packagingSchema>

export const benchSchema = z.object({
  shipment: z.object({ id: z.string(), number: z.string(), status: z.string(), version: z.number() }),
  hold: z.object({ reason: z.string(), placedAt: instant }).nullable(),
  grid: z.array(
    z.object({
      styleCode: z.string(),
      styleName: z.string(),
      colourwayCode: z.string(),
      colourwayName: z.string(),
      serialTracked: z.boolean(),
      batchNumbers: z.array(z.string()),
      sizes: z.array(z.object({ size: z.string(), cellIds: z.array(z.string()), ordered: z.number(), packed: z.number() })),
    }),
  ),
  cartons: z.array(cartonSchema),
  /** False: garments on it are not all released by quality. */
  allReleased: z.boolean(),
  openCartonId: z.string().nullable(),
  packagingTypes: z.array(packagingSchema),
  suggestedPackagingTypeId: z.string().nullable(),
  problems: z.array(z.enum(BENCH_PROBLEMS)),
})
export type Bench = z.infer<typeof benchSchema>

const base = (shipmentId: string) => `/shipping/packing/${seg(shipmentId)}`

/** The same marks as one PDF, made here (recorded as printed): its bytes, or the problem. */
export async function marksPdf(api: ApiClient, shipmentId: string, parcelIds: readonly string[], key: string): Promise<TaskOutcome<Uint8Array>> {
  try {
    await api.get('/auth/csrf')
    return { ok: true, value: await api.bytes(`${base(shipmentId)}/cartons/marks/pdf`, { method: 'POST', body: { parcelIds }, idempotencyKey: key }) }
  } catch (error) {
    return { ok: false, problem: taskProblemOf(error) }
  }
}
