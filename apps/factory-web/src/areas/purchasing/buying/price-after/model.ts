import type { ApiClient } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { parsePrice } from '../../../../lib/typed-price'
import { z } from 'zod'
import { lineAmount } from '@nexus/factory-domain/purchasing/orders'
import { NO_INVOICE, PRICE_AFTER_WHY, type NoInvoice } from '@nexus/factory-domain/purchasing/price-after/price-after'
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
  /** Its prices are typed and wait: for the end of the Undo, or (forYes) for the yes of whom a rule names. */
  typed: z.object({ pressId: z.string(), forYes: z.boolean(), approver: z.string().nullable() }).nullable(),
  /** Beside an invoice: new goods for this claim, for which no invoice was expected. */
  replaces: z.string().nullable(), present: z.boolean().default(false),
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
  lines: z.array(z.object({ id: z.string(), item: z.object({ id: z.string(), code: z.string(), name: z.string(), kind: z.string() }), colour: named.nullable(), quantity: z.string(), uom: z.enum(UOMS), unitPrice: z.string().nullable().default(null), priceFrom: z.enum(['INVOICE', 'AGREED', 'LAST', 'USUAL']).nullable(), replaces: z.object({ claim: z.object({ id: z.string(), number: z.string() }), owed: z.string(), owedUom: z.enum(UOMS), not: z.enum(['MORE', 'NO_WORTH']).nullable(), worth: z.string().nullable().default(null) }).nullable(), stands: z.enum(NO_INVOICE).nullable() })),
})
export type PriceFacts = z.infer<typeof windowSchema>
export const readPriceFacts = (api: ApiClient, of: PriceOf, signal?: AbortSignal): Promise<PriceFacts> => api.get('/purchasing/price-after/window', { query: { ...of }, schema: windowSchema, signal })

/** A thing with its price, or why nothing is paid for it (and the claim whose bad goods it stands for). */
export type Said = { readonly id: string; readonly unitPrice: string } | { readonly id: string; readonly noInvoice: NoInvoice; readonly claimId?: string }
const pressed = z.object({ why: z.enum(PRICE_AFTER_WHY), order, going: z.object({ how: z.literal('HERE'), goesAt: z.string() }), pressId: z.string().nullable(), waitsForYes: z.object({ approver: z.string().nullable() }).nullable() })
export type PricePressed = z.infer<typeof pressed>
export const writePrice = (api: ApiClient, body: PriceOf & { readonly version: number; readonly lines: readonly Said[] }, idempotencyKey: string): Promise<PricePressed> => api.post('/purchasing/price-after', { body, schema: pressed, idempotencyKey })
export const takePriceBack = (api: ApiClient, done: { readonly order: { readonly id: string }; readonly pressId: string | null }, idempotencyKey: string) => api.post('/purchasing/price-after/back', { body: { purchaseOrderId: done.order.id, ...(done.pressId ? { pressId: done.pressId } : {}) }, schema: z.object({ order }), idempotencyKey })

// ---- the window ----
/** The prices as a person types them, by the line's id. */
export type Typed = Readonly<Record<string, string>>
/** A price on record, as typed; one with three decimals gets a fourth, for "2,505" could also be read as two thousand. */
const written = (text: string): string => (text !== '' && parsePrice(text) === null ? `${text}0` : text)
export const typedFrom = (facts: PriceFacts, comma: boolean): Typed =>
  // New goods that stand without an invoice get a price only from the invoice that is here: any other one would be a guess about money nobody asks for.
  Object.fromEntries(facts.lines.map((line) => [line.id, line.stands && line.priceFrom !== 'INVOICE' ? '' : written(priceAsTyped(line.unitPrice, comma))]))

/** What is not paid, by the line's id. New goods for bad ones are known by their claim, so they stand here before anybody presses; an invoice that is here says the opposite. */
export type Unpaid = Readonly<Record<string, NoInvoice | undefined>>
export const unpaidFrom = (facts: PriceFacts, invoice: boolean): Unpaid =>
  Object.fromEntries(facts.lines.flatMap((line) => (!invoice && line.replaces !== null && line.replaces.not === null ? [[line.id, 'REPLACEMENT' as const]] : [])))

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
export function sumOf(line: PriceFacts['lines'][number], typed: Typed, unpaid: Unpaid, currency: string): number | null {
  if (unpaid[line.id]) return 0
  const price = priceTyped(typed[line.id])
  if (price === null) return null
  try {
    return lineAmount(line.quantity, price, currency)
  } catch {
    return null
  }
}
/** What new goods for bad ones are worth in the stock: the old price. */
export const worthOf = (line: PriceFacts['lines'][number], currency: string): number | null => (line.replaces?.worth ? lineAmount(line.quantity, line.replaces.worth, currency) : null)
/** One that stands already is left alone when nothing is typed for it. */
const leftAlone = (line: PriceFacts['lines'][number], typed: Typed): boolean => line.stands !== null && (typed[line.id] ?? '').trim() === ''
/** The things that still need their price: the press waits for all of them. */
export const missing = (facts: PriceFacts, typed: Typed, unpaid: Unpaid): number => {
  const open = facts.lines.filter((line) => !leftAlone(line, typed))
  return open.length === 0 ? facts.lines.length : open.filter((line) => sumOf(line, typed, unpaid, facts.currency) === null).length
}
export const total = (facts: PriceFacts, typed: Typed, unpaid: Unpaid): number => facts.lines.reduce((sum, line) => sum + (sumOf(line, typed, unpaid, facts.currency) ?? 0), 0)
/** What the press sends. */
export const saidOf = (facts: PriceFacts, typed: Typed, unpaid: Unpaid): Said[] =>
  facts.lines.flatMap((line): Said[] => {
    const why = unpaid[line.id]
    if (why === 'REPLACEMENT') return [{ id: line.id, noInvoice: why, claimId: line.replaces!.claim.id }]
    if (why) return [{ id: line.id, noInvoice: why }]
    return leftAlone(line, typed) ? [] : [{ id: line.id, unitPrice: priceTyped(typed[line.id])! }]
  })

/** Why the press did not go: a sentence of the page, or the server's own words for this case. */
export interface PriceRefusal {
  readonly key: string
  readonly params?: Readonly<Record<string, string>>
}

/**
 * Only an answer that names no reason says that somebody was faster. A reason is said as it is: else the person closes the window, opens it and
 * reads the same again.
 */
export function priceRefusal(error: unknown, locale: string): PriceRefusal {
  const said = (word: string): PriceRefusal => ({ key: `price.problem.${word}` })
  if (!isApiError(error) || error.kind === 'unavailable') return said('lost')
  if (error.kind === 'forbidden' || error.kind === 'step_up') return said('forbidden')
  const has = (part: string): boolean => error.issues.some((issue) => String(issue.path).includes(part))
  if (has('refusal/NO_APPROVER')) return said('noApprover')
  if (has('refusal/CLAIM_SETTLED')) return said('claim')
  if (has('company') || has('legal')) return said('letterhead')
  if (error.kind !== 'conflict') return said(error.kind === 'not_found' ? 'changed' : 'other')
  const why = [...new Set(error.issues.flatMap((issue) => (locale === 'it' ? issue.words?.it : issue.words?.en) ?? issue.message ?? []))].join(' ')
  return why === '' ? said('changed') : { ...said('why'), params: { why } }
}
