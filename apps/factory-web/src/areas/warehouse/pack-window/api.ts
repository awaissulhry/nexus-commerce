import { z } from 'zod'
import { ORDER_WARNING_KINDS } from '@nexus/factory-domain/sales/warnings/kinds'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { FINISH_NOTES, FINISH_TRANSPORTS, type FinishTransport } from '@nexus/factory-domain/shipping/finish/rules'
import { SHIPMENT_STATUSES } from '@nexus/factory-domain/shipping/shipments'
import type { OrderWarningKind } from '@nexus/factory-domain/sales/warnings/kinds'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import { presignedSchema } from '../../../record-panels/api'
import { putToStore, sha256Hex } from '../../../record-panels/store'
import { papersSchema } from '../papers-needed/api'
import type { NewShipmentBody } from '../shipments/api'

/** The end of the packing, the office's door (apps/factory-api modules/shipping/finish and packages/packer.ts). The page reads only what it uses. */

const ref = z.object({ id: z.string(), number: z.string(), status: z.enum(SHIPMENT_STATUSES), version: z.number() })
const packer = z.object({ name: z.string().nullable(), hidden: z.boolean(), mine: z.boolean(), since: z.string() }).nullable()

export const packSchema = z.object({
  shipment: ref.extend({ packageId: z.string().nullable() }).nullable(),
  companyId: z.string().optional(),
  customer: z.object({ id: z.string(), name: z.string() }),
  orders: z.array(z.object({ id: z.string(), number: z.string() })),
  to: z.object({ name: z.string(), lines: z.string(), postcode: z.string(), city: z.string(), country: z.string() }),
  warehouse: z.string().nullable(),
  warehouses: z.array(z.object({ siteId: z.string(), name: z.string() })),
  pieces: z.array(z.object({ cellId: z.string(), name: z.string(), colour: z.string(), size: z.string(), order: z.string(), quantity: z.number(), released: z.number(), picture: z.object({ url: z.string(), expiresAt: z.string() }).nullable() })),
  boxes: z.array(z.object({ parcelId: z.string(), seq: z.number(), grossWeightKg: z.string().nullable(), contents: z.array(z.object({ cellId: z.string(), quantity: z.number() })) })),
  numbers: z.array(z.object({ cellId: z.string(), label: z.string(), missing: z.number(), free: z.array(z.string()) })),
  transport: z.object({ kind: z.enum(FINISH_TRANSPORTS), courierCode: z.string().nullable(), courierName: z.string().nullable(), trackingNumber: z.string().nullable() }),
  couriers: z.array(z.object({ code: z.string().nullable(), name: z.string() })),
  labelFiles: z.array(z.object({ id: z.string(), name: z.string() })),
  note: z.object({ state: z.enum(FINISH_NOTES), number: z.string().nullable() }),
  invoiceTravels: z.boolean().optional(),
  notPaid: z.array(z.string()),
  /** All that is asked when it leaves with this press (absent on an older server: the payment only). */
  leavingAsks: z.array(z.enum(ORDER_WARNING_KINDS)).optional(),
  papers: papersSchema.optional(),
  packer,
  hold: z.string().nullable(),
  printers: z.object({ labels: z.boolean(), papers: z.boolean() }),
  may: z.object({ transport: z.boolean(), leave: z.boolean(), note: z.boolean() }),
})
export type PackFacts = z.infer<typeof packSchema>

const printed = { printed: z.boolean(), problem: z.string().nullable() }
export const finishedSchema = z.object({
  shipment: ref,
  boxes: z.array(z.object({ parcelId: z.string(), seq: z.number(), of: z.number() })),
  /** `there`: each box has its label already, by the printer's word or by what was said at the door; `boxIds`: the boxes whose label it sent (both absent on an older server). */
  labels: z.object({ ...printed, due: z.boolean(), there: z.boolean().optional(), /** The boxes whose new label goes over an old one. */ over: z.array(z.number()).optional(), boxIds: z.array(z.string()).optional(), /** The boxes whose label a paper must still bring. */ toPaper: z.array(z.string()).optional(), /** Goods that left: their label was sent just before, with no word of the printer yet. */ coming: z.array(z.string()).optional() }),
  note: z.object({ ...printed, state: z.enum(FINISH_NOTES), id: z.string().nullable(), number: z.string().nullable() }),
  left: z.boolean(),
  /** LABEL: a box was opened again, and leaves once its new label is on it. `no`: who said no to the yes over the credit limit, and why (absent on an older server). */
  waits: z.object({ for: z.enum(['CREDIT', 'LABEL']).optional(), asked: z.boolean(), no: z.object({ en: z.string(), it: z.string() }).nullable().optional() }).nullable().optional(),
})
export type Finished = z.infer<typeof finishedSchema>

export interface FinishInput {
  readonly boxes?: readonly { readonly parcelId?: string; readonly contents?: readonly { readonly cellId: string; readonly quantity: number }[]; readonly grossWeightKg?: string }[]
  readonly serials?: readonly string[]
  readonly transport?: { readonly kind: FinishTransport; readonly courierCode?: string | null; readonly courierName?: string | null; readonly trackingNumber?: string | null }
  readonly leaves?: boolean
  /** The customer fetches it with this press: who took it. */
  readonly collectedBy?: { readonly name: string; readonly plate?: string }
  /** Its note says another day than today: annulled and made again with this press. */
  readonly newNote?: boolean
  readonly takeOver?: boolean
  readonly overrides?: readonly OrderWarningKind[]
  readonly override?: OverrideInput
}

const at = (shipmentId: string, what: string): string => `/shipping/packing/${encodeURIComponent(shipmentId)}/${what}`

export const readPack = (api: ApiClient, shipmentId: string, signal?: AbortSignal): Promise<PackFacts> => api.get(at(shipmentId, 'finish'), { schema: packSchema, signal })
/** What a shipment of these pieces would be; nothing is made. */
export const readNewPack = (api: ApiClient, create: NewShipmentBody): Promise<PackFacts> => api.post('/shipping/finish/look', { body: { create }, schema: packSchema, idempotencyKey: newIdempotencyKey() })

export const finishPack = (api: ApiClient, shipmentId: string, version: number, body: FinishInput, key: string): Promise<Finished> => api.post(at(shipmentId, 'finish'), { body: { version, ...body }, schema: finishedSchema, idempotencyKey: key })
export const finishNewPack = (api: ApiClient, create: NewShipmentBody, body: FinishInput, key: string): Promise<Finished> => api.post('/shipping/finish', { body: { create, ...body }, schema: finishedSchema, idempotencyKey: key })

const takenBackSchema = z.object({ shipment: ref, note: z.string().nullable(), labelsVoided: z.number() })
export type TakenBack = z.infer<typeof takenBackSchema>
/** `withShipment`: the press made it, so it goes too. */
export const takeBackPack = (api: ApiClient, shipmentId: string, body: { readonly reason?: string; readonly withShipment?: boolean }, key: string): Promise<TakenBack> => api.post(at(shipmentId, 'take-back'), { body, schema: takenBackSchema, idempotencyKey: key })

/** The courier's own label, the box labels and the delivery note of one or more shipments, as one PDF. `labels`: false, without the box labels; a list, those of these boxes alone: every other one has its label. */
export const papersOf = (api: ApiClient, shipmentIds: readonly string[], { labels = true }: { readonly labels?: boolean | readonly string[] } = {}): Promise<Uint8Array> => {
  const some = typeof labels === 'boolean' ? (labels ? {} : { labels: false }) : labels.length > 0 ? { labelsOf: labels } : { labels: false }
  return api.bytes(at(shipmentIds[0]!, 'papers'), { method: 'POST', body: { ...(shipmentIds.length > 1 ? { and: shipmentIds.slice(1) } : {}), ...some }, idempotencyKey: newIdempotencyKey() })
}

/** The label file of a courier: announced, sent to the store, confirmed. The answer: the file. */
export async function addLabelFile(api: ApiClient, shipmentId: string, file: File): Promise<string> {
  const bytes = await file.arrayBuffer()
  const { fileId, upload } = await api.post(at(shipmentId, 'label-file'), {
    body: { originalName: file.name, contentType: file.type || 'application/pdf', sizeBytes: bytes.byteLength, sha256: await sha256Hex(bytes) },
    schema: z.object({ fileId: z.string(), upload: presignedSchema }),
    idempotencyKey: newIdempotencyKey(),
  })
  await putToStore(upload, bytes)
  await api.post(at(shipmentId, `label-file/${encodeURIComponent(fileId)}/complete`), { body: {}, schema: z.object({ labelFiles: z.array(z.object({ id: z.string() })) }), idempotencyKey: newIdempotencyKey() })
  return fileId
}

// ---- one packer for one box ----
const packerSchema = z.object({ packer })
const door = (shipmentId: string, what: 'open' | 'leave'): string => `/shipping/packer/${encodeURIComponent(shipmentId)}/${what}`
export const openBox = (api: ApiClient, shipmentId: string, takeOver: boolean): Promise<z.infer<typeof packerSchema>> => api.post(door(shipmentId, 'open'), { body: { takeOver }, schema: packerSchema, idempotencyKey: newIdempotencyKey() })
export const leaveBox = (api: ApiClient, shipmentId: string): Promise<z.infer<typeof packerSchema>> => api.post(door(shipmentId, 'leave'), { body: {}, schema: packerSchema, idempotencyKey: newIdempotencyKey() })
