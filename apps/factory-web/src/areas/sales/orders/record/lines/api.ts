import { z } from 'zod'
import { newIdempotencyKey, type ApiClient } from '../../../../../lib/api/client'
import { askShape } from '../../../../../lib/lines-grid/order/schema'
import type { LineLayout } from '../../../../../lib/order-draft/schema'

/**
 * Session 2 PR 4 — the new lines a customer asked for after Confirm, as the office reads them (apps/factory-api modules/sales/line-asks/office;
 * Confirm and Refuse are their own window's), and the Lines grid's columns kept on the order. No answer holds a price.
 */
const officeAskSchema = z.object({ ...askShape, askedBy: z.string().nullable().optional().catch(undefined) })
export type OfficeLineAsk = z.infer<typeof officeAskSchema>
export const officeAsksSchema = z.object({
  asOf: z.string(),
  orderId: z.string(),
  orderVersion: z.number(),
  /** The reader may confirm and refuse (orders.manage over this order). */
  mayAnswer: z.boolean(),
  asks: z.array(officeAskSchema),
})
export type OfficeAsksRead = z.infer<typeof officeAsksSchema>

const enc = encodeURIComponent
const base = (orderId: string) => `/sales/orders/${enc(orderId)}/line-asks`

export const fetchOfficeAsks = (api: ApiClient, orderId: string, signal?: AbortSignal): Promise<OfficeAsksRead> => api.get(base(orderId), { schema: officeAsksSchema, signal })

/** The grid's columns on this order (null: as they start). */
export const saveOfficeLayout = (api: ApiClient, orderId: string, lineLayout: LineLayout | null) => api.request('PUT', `/sales/orders/${enc(orderId)}/line-layout`, { body: { lineLayout }, schema: z.object({}).passthrough(), idempotencyKey: newIdempotencyKey() })
