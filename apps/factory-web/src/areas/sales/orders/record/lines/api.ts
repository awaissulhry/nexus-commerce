import { z } from 'zod'
import { newIdempotencyKey, type ApiClient } from '../../../../../lib/api/client'
import { askShape } from '../../../../../lib/lines-grid/order/schema'
import type { LineLayout } from '../../../../../lib/order-draft/schema'

/**
 * Session 2 PR 4 — the new lines a customer asked for after Confirm, as the office reads them (apps/factory-api modules/sales/line-asks/office):
 * the list and a refusal (the Confirm is its own window); and the Lines grid's columns kept on the order. No answer holds a price.
 */
const officeAskSchema = z.object({ ...askShape, askedBy: z.string().nullable().optional().catch(undefined) })
export type OfficeLineAsk = z.infer<typeof officeAskSchema>
export const officeAsksSchema = z.object({
  asOf: z.string(),
  orderId: z.string(),
  orderVersion: z.number(),
  /** The reader may confirm and refuse (orders.manage over this order). */
  mayAnswer: z.boolean(),
  mayMakeProducts: z.boolean(),
  waiting: z.number(),
  asks: z.array(officeAskSchema),
})
export type OfficeAsksRead = z.infer<typeof officeAsksSchema>

const enc = encodeURIComponent
const base = (orderId: string) => `/sales/orders/${enc(orderId)}/line-asks`

export const fetchOfficeAsks = (api: ApiClient, orderId: string, signal?: AbortSignal): Promise<OfficeAsksRead> => api.get(base(orderId), { schema: officeAsksSchema, signal })
export const refuseAsk = (api: ApiClient, orderId: string, ask: { readonly id: string; readonly version: number }, reason: string): Promise<OfficeAsksRead> =>
  api.post(`${base(orderId)}/${enc(ask.id)}/refuse`, { body: { version: ask.version, reason }, schema: officeAsksSchema, idempotencyKey: newIdempotencyKey() })

/** The grid's columns on this order (null: as they start). */
export const saveOfficeLayout = (api: ApiClient, orderId: string, lineLayout: LineLayout | null) => api.request('PUT', `/sales/orders/${enc(orderId)}/line-layout`, { body: { lineLayout }, schema: z.object({}).passthrough(), idempotencyKey: newIdempotencyKey() })
