import { z } from 'zod'
import { SHIPMENT_STATUSES } from '@nexus/factory-domain/shipping/shipments'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'

/**
 * The rows of this shipment's box label that are typed on each shipment (the Owner, 2026-12-22, decision B; apps/factory-api
 * modules/shipping/mark-values, shipping.manage), and the closed boxes whose label is to be printed (again).
 */
export const boxLabelSchema = z.object({
  shipment: z.object({ id: z.string(), number: z.string(), status: z.enum(SHIPMENT_STATUSES), version: z.number() }),
  editable: z.boolean(),
  values: z.array(z.object({ rowId: z.string(), name: z.string(), value: z.string().nullable() })),
  due: z.array(z.object({ parcelId: z.string(), number: z.number() })),
  /** What the printer said of each box's last label. */
  prints: z.array(z.object({ parcelId: z.string(), state: z.enum(['WAITS', 'PRINTED', 'FAILED']), /** The door asks about it (absent on an older server). */ late: z.boolean().optional() })).optional(),
  /** The same of the delivery note at the paper printer; null: there is none, or nobody sent it there (absent on an older server). */
  note: z.object({ number: z.string(), state: z.enum(['WAITS', 'PRINTED', 'FAILED']), late: z.boolean().optional() }).nullable().optional(),
})
export type BoxLabel = z.infer<typeof boxLabelSchema>

const address = (shipmentId: string) => `/shipping/shipments/${encodeURIComponent(shipmentId)}/mark-values`
export const readBoxLabel = (api: ApiClient, shipmentId: string): Promise<BoxLabel> => api.get(address(shipmentId), { schema: boxLabelSchema })

/** Only the rows that changed; an empty one is left off the label. */
export const saveBoxLabel = (api: ApiClient, shipmentId: string, values: readonly { readonly rowId: string; readonly value: string | null }[], key: string): Promise<BoxLabel> =>
  api.request('PUT', address(shipmentId), { body: { values }, schema: boxLabelSchema, idempotencyKey: key })

const marks = (shipmentId: string) => `/shipping/packing/${encodeURIComponent(shipmentId)}/cartons/marks`
const jobsSchema = z.object({ jobs: z.array(z.object({ jobId: z.string(), parcelId: z.string() })) })

/** The bench's own print of the labels (shipping.pack, print.labels): on the label printer of the shipment's site. */
export const printLabels = (api: ApiClient, shipmentId: string, parcelIds: readonly string[]): Promise<number> =>
  api.post(`${marks(shipmentId)}/print`, { body: { parcelIds }, schema: jobsSchema, idempotencyKey: newIdempotencyKey() }).then((answer) => answer.jobs.length)

/** The same labels as one PDF, for any printer (shipping.pack). */
export const labelsPdf = (api: ApiClient, shipmentId: string, parcelIds: readonly string[]): Promise<Uint8Array> => api.bytes(`${marks(shipmentId)}/pdf`, { method: 'POST', body: { parcelIds }, idempotencyKey: newIdempotencyKey() })
