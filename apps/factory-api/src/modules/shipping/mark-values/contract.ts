import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { MARK_OWN_ROWS_MAX } from '@nexus/factory-domain/shipping/packaging/rules'
import { statusSchema } from '../views'

/**
 * The values typed on a shipment for its box label's own rows "Typed on each shipment" (box labels, 2026-12-22, the Owner's
 * decision B). The same answer after a read and a save.
 */
export const markValuesSchema = output({
  shipment: output({ id: id(), number: z.string(), status: statusSchema, version: z.number().int() }),
  /** While the goods are here (DRAFT or PACKED); then the labels are gone with them. */
  editable: z.boolean(),
  /** In label order; empty: the label of this customer has no such row. */
  values: z.array(output({ rowId: z.string(), name: z.string(), /** Null: nothing typed, the row is left off the label. */ value: z.string().nullable() })),
  /** The closed boxes whose label is to be printed (again): POST /shipping/packing/:shipmentId/cartons/marks/print or …/marks/pdf without parcelIds prints them. */
  due: z.array(output({ parcelId: id(), number: z.number().int() })),
  /** What the printer said of each box's last label: it waits there, it is printed, it failed. A box nobody printed is left out. `late`: the door asks about it. */
  prints: z.array(output({ parcelId: id(), state: z.enum(['WAITS', 'PRINTED', 'FAILED']), late: z.boolean() })),
  /** The same of the live delivery note at the paper printer (../ddt/note-print). Null: there is none, or nobody sent it to a printer. */
  note: output({ number: z.string(), state: z.enum(['WAITS', 'PRINTED', 'FAILED']), late: z.boolean() }).nullable(),
})

const params = input({ shipmentId: id() })

export const getMarkValuesContract = defineContract({ params, response: { 200: markValuesSchema } })

export const saveMarkValuesContract = defineContract({
  params,
  body: input({
    version: z.number().int().min(1).optional(),
    /** A row left out keeps its value; null or an empty text takes it away. The length is said in words (markValueProblems). */
    values: z.array(input({ rowId: z.string().max(64), value: z.string().max(400).nullable() })).max(MARK_OWN_ROWS_MAX),
  }),
  response: { 200: markValuesSchema },
})
