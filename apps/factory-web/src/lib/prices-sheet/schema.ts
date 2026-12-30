import { z } from 'zod'
import { browserAddress } from '../api/browser-address'

/**
 * owr-s4-4 — the two Prices reads, as server A writes them (build/briefs/owr-s4-server-A.md § "Shape", FIXED): orders × lines over the
 * DRAFT and SENT requests and the orders (not withdrawn, not cancelled). Every money figure is a decimal string worked out on the server
 * in Decimal (`money.price`; a person without the price grain never gets this answer). The portal reads its own party; the office the
 * customers it reaches (`partyId` optional). Both doors draw the same sheet.
 */

const moneyText = z.string()

export const priceLineSchema = z.object({
  lineId: z.string(),
  seq: z.number(),
  product: z.string(),
  material: z.string().nullable(),
  pieces: z.number(),
  /** The customer's own price: request `brandUnitPrice` / order `OrderBrandPrice`; `editable` says if this person may type it now. */
  own: z.object({ price: moneyText.nullable(), total: moneyText.nullable(), editable: z.boolean(), why: z.string().nullable(), version: z.number().nullable() }),
  /**
   * The factory's price: DRAFT / SENT = the live agreed-or-list price; ORDER = the line's price and its source. `agreed` = the live agreed
   * price ("Back to the agreed price (€ n)"); `step` = the quantity step in words. `version` (owr-s4-2's final Shape): the ORDER line's own
   * version, the one the office's typed price and "Back" are checked at (409 when stale); null on a DRAFT / SENT line.
   */
  factory: z.object({
    price: moneyText.nullable(),
    total: moneyText.nullable(),
    source: z.enum(['AGREED', 'OFFER', 'HAND', 'LIST']).nullable(),
    agreed: moneyText.nullable(),
    step: z.string().nullable(),
    version: z.number().nullable(),
  }),
  equal: z.enum(['EQUAL', 'NOT_EQUAL']).nullable(),
  /** Own − factory, for one piece (signed); null when either price is missing. */
  diff: moneyText.nullable(),
  /**
   * owr-s4-4 (the line rows as the design — prototype sheetIdentity's 30 px picture, sheetCell 'where'; owr-s4-2's final Shape): the line's
   * small picture (the portal sheet's own picture read, as a browser address; null: none) and where its order's work stands
   * (`BrandOrderProduction.stage`: PREPARING · CUTTING · SEWING · QUALITY · READY; null on a DRAFT / SENT line or unknown).
   */
  picture: z.object({ url: z.string().transform(browserAddress) }).nullable(),
  /** owr-s4-f2b (PRODUCTS row 16; prototype sheet.js:128): an order line's mockup file — the picture opens it in the file viewer. */
  mockup: z.object({ fileId: z.string(), name: z.string() }).nullable().optional(),
  // owr-s4-f6 (row 17): + the line's slowest basket's department (null: none in work) and, at the office, its problem flag.
  where: z.object({ stage: z.string().nullable(), department: z.number().int().nullable().optional(), problem: z.boolean().optional() }).nullable(),
})
export type PriceLine = z.infer<typeof priceLineSchema>

export const priceOrderSchema = z.object({
  kind: z.enum(['DRAFT', 'SENT', 'ORDER']),
  id: z.string(),
  number: z.string(),
  /**
   * owr-s4-16 (look S4 P7; the server's contract, factory-domain pricing/contracts.ts `yourNumber`, S2's owr-s2-22 shape): the customer's
   * own number of the row at the portal — "Your order 7" in both languages (a SENT request's, given at its first Send; an order's). Null on
   * a DRAFT (D7) and at the office door. Optional, `.catch`: an older answer says "Your order" as before.
   */
  yourNumber: z.object({ seq: z.number(), words: z.object({ it: z.string(), en: z.string() }) }).nullable().optional().catch(undefined),
  /** The office door: a private customer pays this VAT (percent) on top of each of our prices; null or absent: nothing to say. */
  vatOnTop: z.string().nullable().optional(),
  subject: z.string(),
  life: z.string(),
  /** The request's or the order's own version (a draft's own price is a draft command at it). */
  version: z.number(),
  customer: z.object({ id: z.string(), code: z.string(), name: z.string() }).nullable(),
  picture: z.object({ fileId: z.string(), url: z.string() }).nullable(),
  /**
   * owr-s4-20d (look S4 K17, P1 / P8; prototype js/sheet.js:127 `deptBar(o)`; the server's contract, factory-domain pricing/contracts.ts
   * `departments`): an ORDER row's department bar — its route's departments in order, each DONE, NOW or TO_COME (numbers only: the web
   * names them, lib/department). null: a DRAFT / SENT row, no route, or walled (a "Status" customer; the office outside the production
   * wall). Optional, `.catch`: an older answer (or a broken one) still reads — no bar.
   */
  departments: z.array(z.object({ no: z.number(), state: z.enum(['DONE', 'NOW', 'TO_COME']) })).nullable().optional().catch(undefined),
  /**
   * owr-s4-23 (S2's yes 2026-12-01; the server's contract, factory-domain pricing/contracts.ts `mayDiscard`): at the OFFICE door, on a DRAFT
   * row — whether this person may delete the draft by S2's office discard rule (orders.manage on its customer AND an office person started
   * it). Absent: the portal door, any other row, an older answer (or a broken one): the office then shows no bin.
   */
  mayDiscard: z.boolean().optional().catch(undefined),
  lines: z.array(priceLineSchema),
  /** The order's figures (Decimal on the server): pieces, both totals, how many lines were compared / are not equal / not priced, own − factory. */
  totals: z.object({ pieces: z.number(), own: moneyText.nullable(), factory: moneyText.nullable(), compared: z.number(), unequal: z.number(), open: z.number(), diff: moneyText }),
})
export type PriceOrder = z.infer<typeof priceOrderSchema>

export const pricesReadSchema = z.object({
  currency: z.literal('EUR'),
  orders: z.array(priceOrderSchema),
  kpis: z.object({ notEqual: z.number(), notPriced: z.number(), equal: z.number(), ownTotal: moneyText, officialTotal: moneyText }),
  tabs: z.object({ all: z.number(), neq: z.number(), open: z.number(), eq: z.number() }),
  lastChange: z.string().nullable(),
  /** N33, the office: more orders wait than one read holds. */
  cut: z.boolean().optional(),
})
export type PricesRead = z.infer<typeof pricesReadSchema>

/** A typed price's answer: the line as it is now (its `picture` is null: no picture on writes — the page reads again anyway). */
export const priceLineAnswerSchema = z.object({ line: priceLineSchema })

/** The ONE red count (owr-s4-2 `notEqualCount`): the lines whose own price is not the factory's (the menu rows' number). */
export const notEqualSchema = z.object({ notEqual: z.number() })
