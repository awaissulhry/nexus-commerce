import { z } from 'zod'
import { BOX_REFUSALS, BOX_STATES } from '@nexus/factory-domain/shipping/box-receipt/rules'
import type { ApiClient } from '../api/client'

/**
 * The boxes of a shipment, received one by one (box labels with a QR; apps/factory-api modules/shipping/box-receipt), for the page
 * `/box/<code>`, the portal order's Shipments tab and the office's shipment record. Two doors with the same answer: the office's and
 * the brand's. The code is the label's: `<shipment number>-<box number>`.
 */

const refusal = z.enum(BOX_REFUSALS).nullable()

export const boxSchema = z.object({
  parcelId: z.string(),
  seq: z.number(),
  /** The code printed on the box: the office's list only (the brand's reads never carry the office's number). */
  code: z.string().optional(),
  pieces: z.number(),
  contents: z.array(
    z.object({
      order: z.string(),
      products: z.array(z.object({ styleCode: z.string(), styleName: z.string(), colour: z.string(), sizes: z.array(z.object({ size: z.string().nullable(), quantity: z.number() })) })),
    }),
  ),
  received: z.object({ at: z.string(), by: z.object({ name: z.string().nullable(), factory: z.boolean() }) }).nullable(),
})
export type Box = z.infer<typeof boxSchema>
export type BoxProduct = Box['contents'][number]['products'][number]

export const boxesSchema = z.object({
  shipmentId: z.string(),
  state: z.enum(BOX_STATES),
  boxes: z.array(boxSchema),
  received: z.number(),
  may: z.object({ receive: z.boolean(), held: refusal, undoHeld: refusal }),
})
export type Boxes = z.infer<typeof boxesSchema>

const company = z.object({ id: z.string(), code: z.string(), name: z.string() })
export const officeBoxSchema = z.object({ number: z.string(), seq: z.number(), company, alsoIn: z.array(company), boxes: boxesSchema })
export type OfficeBox = z.infer<typeof officeBoxSchema>
export const portalBoxSchema = z.object({ number: z.string(), seq: z.number(), orderId: z.string(), boxes: boxesSchema })
export type PortalBox = z.infer<typeof portalBoxSchema>

export type BoxDoor = 'office' | 'portal'

export const fetchOfficeBox = (api: ApiClient, code: string, companyId: string | null): Promise<OfficeBox> => api.get('/shipping/boxes/by-code', { query: { code, ...(companyId ? { companyId } : {}) }, schema: officeBoxSchema })
export const fetchPortalBox = (api: ApiClient, code: string): Promise<PortalBox> => api.get('/portal/boxes/by-code', { query: { code }, schema: portalBoxSchema })

const base = (door: BoxDoor, shipmentId: string): string => `${door === 'office' ? '/shipping' : '/portal'}/shipments/${encodeURIComponent(shipmentId)}/boxes`

export const fetchBoxes = (api: ApiClient, shipmentId: string): Promise<Boxes> => api.get(base('office', shipmentId), { schema: boxesSchema })

/** One box received, one scanned (it marks itself; the one that ends the delivery waits for a press), one taken back, or every box still to come: the answer is the shipment's boxes as they are then. */
export type BoxAct = { readonly kind: 'receive' | 'scan' | 'undo'; readonly parcelId: string } | { readonly kind: 'all' }

export function sendBoxAct(api: ApiClient, door: BoxDoor, shipmentId: string, act: BoxAct, idempotencyKey: string): Promise<Boxes> {
  const path = act.kind === 'all' ? 'received' : `${encodeURIComponent(act.parcelId)}/${act.kind === 'scan' ? 'scanned' : act.kind === 'undo' ? 'received/undo' : 'received'}`
  return api.post(`${base(door, shipmentId)}/${path}`, { body: {}, schema: boxesSchema, idempotencyKey })
}
