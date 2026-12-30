import { z } from 'zod'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'

/** The price of one order (the API's sales/order-price): where it stands, the window, the press, its way back, and the cards. An amount is absent without the price right. */
export type PriceKind = 'REQUEST' | 'ORDER'
export interface PriceOf {
  readonly kind: PriceKind
  readonly recordId: string
}

const stateSchema = z.object({
  state: z.enum(['MISSING', 'AGREED', 'SET', 'WAITS', 'YES', 'TOO_HIGH']),
  missing: z.number().int(),
  /** Where its prices come from, in one word; absent: an older read. */
  from: z.enum(['AGREED', 'OFFER', 'LIST', 'HAND', 'COLOUR', 'NONE', 'MIXED']).nullable().optional(),
  who: z.array(z.string()),
  mine: z.boolean(),
  /** A second person of ours is asked about this price first: no answer yet, or a no; absent: an older read. */
  second: z.enum(['WAITS', 'NO']).nullable().optional(),
  at: z.string().nullable(),
  words: z.string().nullable().optional(),
})
export type PriceState = z.infer<typeof stateSchema>

const viewSchema = z.object({
  kind: z.enum(['REQUEST', 'ORDER']),
  recordId: z.string(),
  number: z.string().nullable(),
  subject: z.string(),
  companyId: z.string(),
  partyId: z.string(),
  customer: z.string(),
  currency: z.string(),
  /** A private customer pays this VAT (percent) on top of each price here; null: a business; absent: an older read. */
  vatOnTop: z.string().nullable().optional(),
  lines: z.array(
    z.object({
      lineId: z.string(),
      version: z.number().int(),
      what: z.string(),
      material: z.string().nullable(),
      pieces: z.number().int(),
      price: z.string().nullable(),
      bySize: z.array(z.object({ size: z.string(), pieces: z.number().int(), price: z.string() })).nullable(),
      open: z.boolean(),
      listed: z.string().nullable(),
      agreed: z.boolean(),
      from: z.enum(['AGREED', 'OFFER', 'LIST', 'HAND', 'COLOUR', 'NONE']).optional(),
      keepable: z.boolean(),
      styleId: z.string().nullable(),
      materialValueId: z.string().nullable(),
    }),
  ),
  state: stateSchema,
  heard: z.boolean(),
  open: z.boolean(),
  invoiceWaits: z.enum(['TO_FOLLOW', 'TOO_HIGH', 'NO_ANSWER', 'WENT_UP', 'YES_WAITS', 'YES_NO']).nullable(),
  agreedElsewhere: z.object({ id: z.string(), by: z.string().nullable(), at: z.string(), words: z.string() }).nullable(),
})
export type PriceView = z.infer<typeof viewSchema>
export type PriceLine = PriceView['lines'][number]

const at = (of: PriceOf): string => `/sales/order-price/${of.kind}/${encodeURIComponent(of.recordId)}`
export const readPriceState = (api: ApiClient, of: PriceOf, signal?: AbortSignal): Promise<PriceState> => api.get(`${at(of)}/state`, { schema: stateSchema, signal })
export const readPrice = (api: ApiClient, of: PriceOf, signal?: AbortSignal): Promise<PriceView> => api.get(at(of), { schema: viewSchema, signal })

const setSchema = z.object({ view: viewSchema, givenId: z.string().nullable(), undo: z.boolean() })
export type PriceSet = z.infer<typeof setSchema>
export interface PriceBody {
  readonly lines: readonly { readonly lineId: string; readonly version: number; readonly price: string }[]
  readonly ask: boolean
  readonly freeReason?: string
}
export const setPrice = (api: ApiClient, of: PriceOf, body: PriceBody, idempotencyKey: string = newIdempotencyKey()): Promise<PriceSet> => api.request('PUT', at(of), { body, schema: setSchema, idempotencyKey })
export const takePriceBack = (api: ApiClient, of: PriceOf, givenId: string, idempotencyKey: string): Promise<unknown> => api.post(`${at(of)}/take-back`, { body: { givenId }, schema: z.object({ view: viewSchema }), idempotencyKey })

const agreedSchema = z.object({ view: viewSchema, agreedId: z.string() })
/** "They said yes elsewhere", with how; and its way back. */
export const agreePrice = (api: ApiClient, of: PriceOf, reason: string, idempotencyKey: string = newIdempotencyKey()): Promise<z.infer<typeof agreedSchema>> => api.post(`${at(of)}/agreed`, { body: { reason }, schema: agreedSchema, idempotencyKey })
export const takeAgreedBack = (api: ApiClient, of: PriceOf, agreedId: string, idempotencyKey: string): Promise<unknown> => api.post(`${at(of)}/agreed/take-back`, { body: { agreedId }, schema: z.object({ view: viewSchema }), idempotencyKey })

const waitingSchema = z.object({
  rows: z.array(z.object({ kind: z.enum(['REQUEST', 'ORDER']), recordId: z.string(), number: z.string().nullable(), subject: z.string(), customer: z.string(), pieces: z.number().int(), state: z.enum(['MISSING', 'TOO_HIGH', 'NOT_AGREED']), left: z.boolean(), since: z.string() })),
})
export type PriceWaiting = z.infer<typeof waitingSchema>['rows'][number]
export const readPricesWaiting = async (api: ApiClient, signal?: AbortSignal): Promise<readonly PriceWaiting[]> => (await api.get('/sales/order-price/waiting', { schema: waitingSchema, signal })).rows

const shipmentSchema = z.object({ orders: z.array(z.object({ orderId: z.string(), number: z.string(), missing: z.number().int(), mine: z.boolean(), who: z.array(z.string()) })) })
export type ShipmentPrice = z.infer<typeof shipmentSchema>
/** The goods of a shipment that would leave without a price (who sees the shipment reads it; never an amount). */
export const readShipmentPrice = (api: ApiClient, shipmentId: string, signal?: AbortSignal): Promise<ShipmentPrice> => api.get(`/sales/order-price/shipment/${encodeURIComponent(shipmentId)}`, { schema: shipmentSchema, signal })
