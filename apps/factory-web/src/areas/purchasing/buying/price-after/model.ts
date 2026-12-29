import type { ApiClient } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { parsePrice } from '../../../../lib/typed-price'
import { z } from 'zod'
import { lineAmount } from '@nexus/factory-domain/purchasing/orders'
import { PRICE_AFTER_VALUES, PRICE_AFTER_WHY } from '@nexus/factory-domain/purchasing/price-after/price-after'
import { UOMS } from '@nexus/factory-domain/product/units/units'
import { priceAsTyped } from '../model'

/** Goods that are here and whose price nobody wrote yet: the list, the window's facts, the press and its Undo (the server's purchasing/price-after). */
const named = z.object({ id: z.string(), name: z.string() })
const order = z.object({ id: z.string(), number: z.string(), status: z.string(), version: z.number() })
const row = z.object({
  why: z.enum(PRICE_AFTER_WHY),
  receipt: named,
  order: order.nullable(),
  companyId: z.string(),
  supplier: named,
  cameOn: z.string(),
  things: z.number(),
  first: z.array(z.object({ name: z.string(), kind: z.string(), colour: z.string().nullable(), quantity: z.string(), uom: z.enum(UOMS), hides: z.number().nullable() })),
  value: z.enum(PRICE_AFTER_VALUES),
  /** Its prices are typed and wait: for the end of the Undo, or (forYes) for the yes of whom a rule names. */
  typed: z.object({ pressId: z.string(), forYes: z.boolean(), approver: z.string().nullable() }).nullable(),
})
export type PriceWaits = z.infer<typeof row>
const listSchema = z.object({ waiting: z.array(row), more: z.boolean() })
export type PriceList = z.infer<typeof listSchema>
/** `companyId` and `supplierId`: one supplier's only (an invoice looks for its goods). `until`: what came up to a day (a month that is to be closed). */
export interface PricesFrom {
  readonly companyId?: string | undefined
  readonly supplierId?: string | undefined
  readonly until?: string | undefined
}
export const readPriceList = (api: ApiClient, from?: PricesFrom, signal?: AbortSignal): Promise<PriceList> => api.get('/purchasing/price-after', { query: { ...from }, schema: listSchema, signal })

/** One of the two: a delivery (one that has an order leads to that order), or an order. `invoiceId`: the invoice that is here proposes its prices. */
export interface PriceOf {
  readonly receiptId?: string | undefined
  readonly purchaseOrderId?: string | undefined
  readonly invoiceId?: string | undefined
}
const windowSchema = z.object({
  why: z.enum(PRICE_AFTER_WHY),
  receipt: z.object({ id: z.string(), name: z.string(), version: z.number() }).nullable(),
  order: order.nullable(),
  companyId: z.string(),
  supplier: named,
  currency: z.string(),
  cameOn: z.string().nullable(),
  standing: z.string().nullable(),
  lines: z.array(z.object({ id: z.string(), item: z.object({ id: z.string(), code: z.string(), name: z.string(), kind: z.string() }), colour: named.nullable(), quantity: z.string(), uom: z.enum(UOMS), unitPrice: z.string().nullable().default(null), priceFrom: z.enum(['INVOICE', 'AGREED', 'LAST', 'USUAL']).nullable() })),
})
export type PriceFacts = z.infer<typeof windowSchema>
export const readPriceFacts = (api: ApiClient, of: PriceOf, signal?: AbortSignal): Promise<PriceFacts> => api.get('/purchasing/price-after/window', { query: { ...of }, schema: windowSchema, signal })

const pressed = z.object({ why: z.enum(PRICE_AFTER_WHY), order, going: z.object({ how: z.literal('HERE'), goesAt: z.string() }), pressId: z.string().nullable(), waitsForYes: z.object({ approver: z.string().nullable() }).nullable() })
export type PricePressed = z.infer<typeof pressed>
export const writePrice = (api: ApiClient, body: PriceOf & { readonly version: number; readonly lines: readonly { readonly id: string; readonly unitPrice: string }[] }, idempotencyKey: string): Promise<PricePressed> => api.post('/purchasing/price-after', { body, schema: pressed, idempotencyKey })
export const takePriceBack = (api: ApiClient, done: { readonly order: { readonly id: string }; readonly pressId: string | null }, idempotencyKey: string) => api.post('/purchasing/price-after/back', { body: { purchaseOrderId: done.order.id, ...(done.pressId ? { pressId: done.pressId } : {}) }, schema: z.object({ order }), idempotencyKey })

// ---- the window ----
/** The prices as a person types them, by the line's id. */
export type Typed = Readonly<Record<string, string>>
/** A price on record, as typed; one with three decimals gets a fourth, for "2,505" could also be read as two thousand. */
const written = (text: string): string => (text !== '' && parsePrice(text) === null ? `${text}0` : text)
export const typedFrom = (facts: PriceFacts, comma: boolean): Typed => Object.fromEntries(facts.lines.map((line) => [line.id, written(priceAsTyped(line.unitPrice, comma))]))

/** The price as the server takes it; null: nothing, no number, or 0 (a price that is not known is never 0). */
export function priceTyped(text: string | undefined): string | null {
  const price = parsePrice(text ?? '')
  return price !== null && Number(price) > 0 ? price : null
}
/** "1.485": a price with three decimals, or a thousand and more? The window says how to write each. */
export function twoWays(text: string | undefined): { readonly small: string; readonly large: string } | null {
  const typed = (text ?? '').trim()
  return /^[1-9]\d{0,2}[.,]\d{3}$/.test(typed) ? { small: `${typed}0`, large: typed.replace(/[.,]/, '') } : null
}
export function sumOf(line: PriceFacts['lines'][number], typed: Typed, currency: string): number | null {
  const price = priceTyped(typed[line.id])
  if (price === null) return null
  try {
    return lineAmount(line.quantity, price, currency)
  } catch {
    return null
  }
}
/** The things that still need their price: the press waits for all of them. */
export const missing = (facts: PriceFacts, typed: Typed): number => facts.lines.filter((line) => sumOf(line, typed, facts.currency) === null).length
export const total = (facts: PriceFacts, typed: Typed): number => facts.lines.reduce((sum, line) => sum + (sumOf(line, typed, facts.currency) ?? 0), 0)

/** Why the press did not go, in the page's words. */
export function priceRefusal(error: unknown): string {
  if (!isApiError(error) || error.kind === 'unavailable') return 'lost'
  if (error.kind === 'forbidden' || error.kind === 'step_up') return 'forbidden'
  const has = (part: string): boolean => error.issues.some((issue) => String(issue.path).includes(part))
  if (has('refusal/NO_APPROVER')) return 'noApprover'
  if (has('company') || has('legal')) return 'letterhead'
  if (has('partyId')) return 'supplier'
  return error.kind === 'conflict' || error.kind === 'not_found' ? 'changed' : 'other'
}
