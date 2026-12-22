import { z } from 'zod'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { OrderWarningKind } from '@nexus/factory-domain/sales/warnings/kinds'
import { CUSTOMS_PAPERS_BY } from '@nexus/factory-domain/shipping/customs/makers'
import { TRANSPORT_BY, type TransportBy } from '@nexus/factory-domain/shipping/shipments'
import { PART_REFUSALS } from '@nexus/factory-domain/shipping/warehouse-leg/parts'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'

/** One piece out of our warehouse (apps/factory-api modules/shipping/warehouse-parts). The words of a refusal are the page's own, by its code. */

const held = z.object({ code: z.enum(PART_REFUSALS) }).nullable()
export const addressSchema = z.object({ name: z.string(), line1: z.string(), line2: z.string().nullable(), postalCode: z.string(), city: z.string(), province: z.string().nullable(), country: z.string() })
export type Address = z.infer<typeof addressSchema>

const partSchema = z.object({
  id: z.string(),
  seq: z.number(),
  pieces: z.number(),
  goods: z.array(z.object({ name: z.string(), colour: z.string(), size: z.string(), quantity: z.number(), serials: z.array(z.string()) })),
  to: addressSchema,
  transportBy: z.enum(TRANSPORT_BY),
  carrierName: z.string().nullable(),
  trackingNumber: z.string().nullable(),
  note: z.object({ id: z.string(), number: z.string(), live: z.boolean() }).nullable(),
  sentAt: z.string(),
  takenBackAt: z.string().nullable(),
  back: held,
})
export type SentPart = z.infer<typeof partSchema>

export const piecesSchema = z.object({
  shipment: z.object({ id: z.string(), number: z.string(), version: z.number(), garments: z.number() }),
  warehouse: z.object({ siteId: z.string(), name: z.string(), city: z.string().nullable(), country: z.string() }).nullable(),
  left: z.number(),
  held,
  may: z.boolean(),
  goods: z.array(z.object({ shipmentLineId: z.string(), orderId: z.string(), order: z.string(), styleId: z.string(), name: z.string(), colour: z.string(), size: z.string(), left: z.number(), serials: z.array(z.string()) })),
  note: z.boolean(),
  courier: z.string().nullable().optional(),
  paymentDue: z.boolean(),
  addresses: z.array(addressSchema),
  boxGrams: z.number().nullable(),
  labelFiles: z.array(z.object({ id: z.string(), name: z.string() })),
  customs: z.object({ from: z.string(), by: z.enum(CUSTOMS_PAPERS_BY) }),
  parts: z.array(partSchema),
})
export type Pieces = z.infer<typeof piecesSchema>

const at = (shipmentId: string): string => `/shipping/shipments/${encodeURIComponent(shipmentId)}/warehouse-parts`
const part = (partId: string, what: string): string => `/shipping/warehouse-parts/${encodeURIComponent(partId)}/${what}`

export const readPieces = (api: ApiClient, shipmentId: string, signal?: AbortSignal): Promise<Pieces> => api.get(at(shipmentId), { schema: piecesSchema, signal })

export interface SendBody {
  readonly version: number
  readonly pieces: readonly { readonly shipmentLineId: string; readonly quantity: number; readonly serials?: readonly string[] }[]
  readonly to: { readonly name: string; readonly line1: string; readonly line2?: string | null; readonly postalCode: string; readonly city: string; readonly province?: string | null; readonly country: string }
  readonly transportBy: TransportBy
  readonly carrierName: string | null
  readonly trackingNumber: string | null
  readonly packages: number
  readonly grossWeightKg: string
  readonly labelFileId?: string | null
  readonly overrides?: readonly OrderWarningKind[]
  /** The papers of the law that are not on file, passed with a reason where that may be. */
  readonly override?: OverrideInput
}
const sentSchema = z.object({ partId: z.string(), seq: z.number(), pieces: z.number(), left: z.number(), note: z.string().nullable(), notePrinted: z.boolean(), version: z.number() })
export type Sent = z.infer<typeof sentSchema>
export const sendPieces = (api: ApiClient, shipmentId: string, body: SendBody, key: string): Promise<Sent> => api.post(at(shipmentId), { body, schema: sentSchema, idempotencyKey: key })

export const takePiecesBack = (api: ApiClient, partId: string, reason: string, key: string): Promise<{ pieces: number }> =>
  api.post(part(partId, 'take-back'), { body: { reason }, schema: z.object({ pieces: z.number() }), idempotencyKey: key })

export const setPiecesNumber = (api: ApiClient, partId: string, body: { readonly carrierName: string | null; readonly trackingNumber: string | null }): Promise<unknown> =>
  api.request('PUT', part(partId, 'tracking'), { body, schema: z.object({ shipmentId: z.string() }), idempotencyKey: newIdempotencyKey() })

/** The courier's label and the delivery note of these pieces, as one PDF. */
export const piecesPapers = (api: ApiClient, partId: string): Promise<Uint8Array> => api.bytes(part(partId, 'papers'), { method: 'POST', body: {}, idempotencyKey: newIdempotencyKey() })
