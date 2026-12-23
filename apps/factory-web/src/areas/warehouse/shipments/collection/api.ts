import { z } from 'zod'
import { COLLECTION_PARTS, COLLECTION_REFUSALS } from '@nexus/factory-domain/shipping/collection/rules'
import type { ApiClient } from '../../../../lib/api/client'
import { presignedSchema } from '../../../../record-panels/api'
import { uploadShipmentFile } from '../pod/api'

/**
 * owr-s2-collect (no-stops research § 1 S4, BLOCKS D43 + D43b; apps/factory-api modules/shipping/collection) — the customer's own
 * carrier collects: who collected, the vehicle's plate and the DDT the driver signed. Recorded while the goods wait PACKED (each part
 * may be corrected until they leave); after they left, only a part still missing is filled (the server's fill-only rule and the
 * database's guard). The version is the SHIPMENT's. The driver's name is read inside this one shipment only; no money.
 */

const allowance = z.object({ allowed: z.boolean(), refusal: z.object({ code: z.enum(COLLECTION_REFUSALS), message: z.string() }).nullable() })

export const collectionSchema = z.object({
  shipment: z.object({ id: z.string(), number: z.string(), status: z.string(), version: z.number(), transportBy: z.string(), shippedAt: z.string().nullable(), deliveredAt: z.string().nullable() }),
  /** The customer's own carrier collects (transportBy RECIPIENT). */
  applies: z.boolean(),
  collectedByName: z.string().nullable(),
  vehiclePlate: z.string().nullable(),
  /** The DDT signed by the driver (a file of the shipment). */
  signature: z.object({ id: z.string(), name: z.string(), contentType: z.string(), sizeBytes: z.number() }).nullable(),
  /** What the goods still need before they leave. */
  missing: z.array(z.enum(COLLECTION_PARTS)),
  may: z.object({ record: allowance, leave: allowance }),
})
export type Collection = z.infer<typeof collectionSchema>

/** A record's parts: a field left out stays as it is; null clears it (only before the goods leave). */
export interface CollectionWrite {
  readonly collectedByName?: string | null
  readonly vehiclePlate?: string | null
  readonly signatureFileId?: string | null
}

const base = (shipmentId: string) => `/shipping/shipments/${encodeURIComponent(shipmentId)}/collection`

/** GET …/collection (shipping.view). */
export const readCollection = (api: ApiClient, shipmentId: string): Promise<Collection> => api.get(base(shipmentId), { schema: collectionSchema })

/** PUT …/collection (shipping.manage), at the shipment's version (left out: as it stands now). */
export function recordCollection(api: ApiClient, shipmentId: string, body: CollectionWrite & { readonly version?: number }, idempotencyKey: string): Promise<Collection> {
  return api.request('PUT', base(shipmentId), { body, schema: collectionSchema, idempotencyKey })
}

/** The signed DDT: a presigned GET that lives 60 seconds (shipping.view). */
export const signedDdtLink = (api: ApiClient, shipmentId: string): Promise<{ url: string; headers: Record<string, string> }> =>
  api.get(`${base(shipmentId)}/signature`, { schema: z.object({ fileId: z.string(), name: z.string(), download: presignedSchema }) }).then((answer) => answer.download)

/** The scan or photo of the signed DDT, uploaded as a file of the shipment (office only, files.upload); its id for the PUT. */
export const uploadSignedDdt = (api: ApiClient, shipment: { id: string; companyId: string }, file: File): Promise<string> => uploadShipmentFile(api, shipment, file, 'signed-ddt')
