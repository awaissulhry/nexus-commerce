import { z } from 'zod'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { AddressRead } from '@nexus/factory-domain/parties/address-approval'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { askShape } from '../../../../lib/lines-grid/order/schema'
import { closeProductSchema, otherKindSchema } from './api'
import type { LineTarget, NewProductBody } from './model'

/**
 * Session 2 PR 4 — the new lines a customer asked for after Confirm, as the office's Lines tab and their Confirm window read and answer
 * them (apps/factory-api modules/sales/line-asks/office). No answer holds a price; the Confirm takes one, from a person with the price right.
 */
const pair = z.object({ it: z.string(), en: z.string() })
const newLineSchema = z.object({
  ...askShape,
  askedBy: z.string().nullable().optional().catch(undefined),
  /** The size its line is made in when the one asked is none of the product's: the words stay on the line. */
  madeAs: z.object({ size: z.string(), words: z.string() }).nullable().optional().catch(undefined),
  /** The delivery address the customer added for it: a yes to the line is the yes to it. */
  newAddress: z.object({ id: z.string(), version: z.number().int(), words: z.string() }).nullable().optional(),
  productKind: otherKindSchema.optional(),
  close: z.array(closeProductSchema),
})
export type NewLine = z.infer<typeof newLineSchema>
const listShape = {
  orderId: z.string(),
  /** The reader may confirm and refuse (orders.manage over this order). */
  mayAnswer: z.boolean(),
  /** The reader may make a product or add a colour (product.styles.manage). */
  mayMakeProducts: z.boolean(),
  asks: z.array(newLineSchema),
}
const listSchema = z.object(listShape)
export type NewLinesRead = z.infer<typeof listSchema>
const confirmedSchema = z.object({
  ...listShape,
  confirmed: z.object({ lines: z.array(z.object({ askId: z.string(), lineId: z.string() })), warnings: z.array(pair), askedCustomer: z.boolean() }),
})
export type NewLinesConfirmed = z.infer<typeof confirmedSchema>

export interface NewLineBody extends LineTarget {
  askId: string
  version: number
  size?: string
  pieces?: number
  unitPrice?: string
}
export interface NewLinesBody {
  asks: NewLineBody[]
  newProducts?: NewProductBody[]
  override?: OverrideInput
  /** The new delivery addresses the window showed, each at the version it showed. */
  addressesRead?: AddressRead[]
}

const base = (orderId: string): string => `/sales/orders/${encodeURIComponent(orderId)}/line-asks`

export const readNewLines = (api: ApiClient, orderId: string, signal?: AbortSignal): Promise<NewLinesRead> => api.get(base(orderId), { schema: listSchema, signal })
export const confirmNewLines = (api: ApiClient, orderId: string, body: NewLinesBody): Promise<NewLinesConfirmed> => api.post(`${base(orderId)}/confirm`, { body, schema: confirmedSchema, idempotencyKey: newIdempotencyKey() })
export const refuseNewLine = (api: ApiClient, orderId: string, ask: Pick<NewLine, 'id' | 'version'>, reason: string): Promise<NewLinesRead> =>
  api.post(`${base(orderId)}/${encodeURIComponent(ask.id)}/refuse`, { body: { version: ask.version, reason }, schema: listSchema, idempotencyKey: newIdempotencyKey() })
