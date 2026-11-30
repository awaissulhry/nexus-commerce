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
   * price ("Back to the agreed price (€ n)"); `step` = the quantity step in words. `version` (owr-s4-4 asks server A): the version an
   * office price write on an ORDER line is made at; absent until the server sends it.
   */
  factory: z.object({
    price: moneyText.nullable(),
    total: moneyText.nullable(),
    source: z.enum(['AGREED', 'OFFER', 'HAND', 'LIST']).nullable(),
    agreed: moneyText.nullable(),
    step: z.string().nullable(),
    version: z.number().nullable().optional(),
  }),
  equal: z.enum(['EQUAL', 'NOT_EQUAL']).nullable(),
  /** Own − factory, for one piece (signed); null when either price is missing. */
  diff: moneyText.nullable(),
  /**
   * owr-s4-4 (S4 lead: the line rows as the design — prototype sheetIdentity's 30 px picture, sheetCell 'where'; asked of server A): the
   * line's small picture (the draft / sheet reads' `picture.small` shape, as a browser address) and where its work stands (the production
   * stage of its slowest basket; null: not started). Absent from an answer that does not send them yet: the row draws the empty picture and "—".
   */
  picture: z.object({ url: z.string().transform(browserAddress) }).nullable().optional().catch(undefined),
  where: z.object({ stage: z.string().nullable() }).nullable().optional().catch(undefined),
})
export type PriceLine = z.infer<typeof priceLineSchema>

export const priceOrderSchema = z.object({
  kind: z.enum(['DRAFT', 'SENT', 'ORDER']),
  id: z.string(),
  number: z.string(),
  subject: z.string(),
  life: z.string(),
  customer: z.object({ id: z.string(), code: z.string(), name: z.string() }).nullable(),
  picture: z.object({ fileId: z.string(), url: z.string() }).nullable(),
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
})
export type PricesRead = z.infer<typeof pricesReadSchema>

/** A typed price's answer: the line as it is now. */
export const priceLineAnswerSchema = z.object({ line: priceLineSchema })
