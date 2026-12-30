import { z } from 'zod'
import { id, input, instant, output } from '../../core/contracts'
import { money, notMoney } from '../../money/marked'
import { ORDER_PRICE_STATES, PRICE_FROM, PRICE_HOLDS } from './rules'

/** The price of one order (./rules.ts), as the API answers it and the pages read it. `REQUEST`: before the Confirm; `ORDER`: after it. */
export const orderPriceRecord = z.enum(['REQUEST', 'ORDER'])
export const orderPriceParams = input({ kind: orderPriceRecord, recordId: id() })
export type OrderPriceKind = z.infer<typeof orderPriceRecord>

/** Where it stands, for everybody who reads the order: never an amount, and the customer's words only for who sees prices. */
export const orderPriceStateView = output({
  state: z.enum(ORDER_PRICE_STATES),
  /** How many lines have no price yet. */
  missing: z.number().int(),
  /** Where its prices come from, in one word (MIXED: not all from the same place); null: no line. Never an amount. */
  from: notMoney(z.enum([...PRICE_FROM, 'MIXED']).nullable()),
  /** Who sets it (names, two at most), while it is missing or too high. */
  who: z.array(z.string()),
  /** This person sets it. */
  mine: z.boolean(),
  /** The second person of the factory a rule asks about this price: not answered yet, or a no; null: nobody, or their yes is there. The customer is asked after it. */
  second: z.enum(['WAITS', 'NO']).nullable(),
  /** When the customer was asked, or answered. */
  at: instant().nullable(),
  /** Why the customer finds it too high. */
  words: money.price(z.string().nullable()),
})
export type OrderPriceStateView = z.output<typeof orderPriceStateView>

export const orderPriceLine = output({
  lineId: id(),
  version: z.number().int(),
  what: z.string(),
  material: z.string().nullable(),
  pieces: z.number().int(),
  price: money.price(z.string().nullable()),
  /** Its sizes, when some of them has a price of its own (an offer's): the sum is theirs. One price typed for the line is the price of every size. */
  bySize: z.array(output({ size: z.string(), pieces: z.number().int(), price: money.price(z.string()) })).nullable(),
  /** Its price may be typed now: once the goods left, only a line that has none yet. */
  open: notMoney(z.boolean()),
  /** Our price list for it, when it has one: said beside the field, never filled in. */
  listed: money.price(z.string().nullable()),
  agreed: notMoney(z.boolean()),
  /** Where its price comes from (./rules.ts PRICE_FROM). */
  from: notMoney(z.enum(PRICE_FROM)),
  /** The agreed price of the year can be kept for it: its product and its material are known. */
  keepable: notMoney(z.boolean()),
  styleId: id().nullable(),
  materialValueId: id().nullable(),
})
export type OrderPriceLine = z.output<typeof orderPriceLine>

/** The window "Set the price". */
export const orderPriceView = output({
  kind: orderPriceRecord,
  recordId: id(),
  number: z.string().nullable(),
  subject: z.string(),
  companyId: id(),
  partyId: id(),
  customer: z.string(),
  currency: z.string(),
  /** Each price without VAT, as it is typed. */
  lines: z.array(orderPriceLine),
  /** A private customer pays this VAT (percent) on top of each; null: a business. */
  vatOnTop: notMoney(z.string().nullable()),
  state: orderPriceStateView,
  /** Somebody of the customer reads prices in the portal and is asked there; false: nobody does, the yes is asked by hand. */
  heard: z.boolean(),
  /** The prices may still be typed. */
  open: z.boolean(),
  /** Why the invoice waits for the customer (never for a missing price: `state` says that one); null: it does not. */
  invoiceWaits: notMoney(z.enum(PRICE_HOLDS).nullable()),
  /** "They said yes elsewhere", as it was written down; null: it was not. */
  agreedElsewhere: output({ id: id(), by: z.string().nullable(), at: instant(), words: money.price(z.string()) }).nullable(),
})
export type OrderPriceView = z.output<typeof orderPriceView>

export const setOrderPriceBody = input({
  lines: z.array(input({ lineId: id(), version: z.number().int().min(1), price: money.price(z.string().trim().regex(/^\d{1,6}(\.\d{1,6})?$/)) })).min(1).max(200),
  /** "The customer must say yes": it is asked on its Home; the order goes on meanwhile. */
  ask: notMoney(z.boolean()),
  /** Why a line costs nothing: asked once a price of 0 is typed (it is invoiced at 0). */
  freeReason: notMoney(z.string().trim().min(3).max(300)).optional(),
})
export type SetOrderPriceBody = z.infer<typeof setOrderPriceBody>

export const setOrderPriceAnswer = output({
  view: orderPriceView,
  /** The audit row that a take-back names. */
  givenId: id().nullable(),
  /** Undo may be offered. */
  undo: z.boolean(),
})
export type SetOrderPriceAnswer = z.output<typeof setOrderPriceAnswer>

/** "They said yes elsewhere": how, in a few words. */
export const priceAgreedBody = input({ reason: notMoney(z.string().trim().min(3).max(300)) })
export const priceAgreedAnswer = output({ view: orderPriceView, agreedId: id() })

/** The lines of a shipment whose price is still to come, by order: said before the goods leave. It stops nobody; without a price nothing is invoiced. */
export const shipmentPriceView = output({
  orders: z.array(
    output({
      orderId: id(),
      number: z.string(),
      missing: z.number().int(),
      /** This person sets it; else who does (names, two at most). */
      mine: z.boolean(),
      who: z.array(z.string()),
    }),
  ),
})
export type ShipmentPriceView = z.output<typeof shipmentPriceView>

/** An order that needs a price, or a new one: the cards of who sets prices. */
export const orderPriceWaiting = output({
  kind: orderPriceRecord,
  recordId: id(),
  number: z.string().nullable(),
  subject: z.string(),
  customer: z.string(),
  pieces: z.number().int(),
  /** `NOT_AGREED`: the goods left, its invoice waits for the customer's yes (too high, or no answer). */
  state: z.enum(['MISSING', 'TOO_HIGH', 'NOT_AGREED']),
  /** The goods left and it still has no price: nothing can be invoiced. */
  left: z.boolean(),
  since: instant(),
})
export type OrderPriceWaiting = z.output<typeof orderPriceWaiting>
