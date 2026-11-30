import { z } from 'zod'
import { id, input, instant, output } from '../core/contracts'
import { money } from '../money/marked'

/**
 * The agreed prices' routes (lane owr-, S4: owr-s4-1 step 1.4, owr-s4-2), shared by the API (apps/factory-api modules/pricing) and the
 * web. The shape is the S4 server brief's § Shape (owr-s4-server-A.md, FIXED: the web codes against it). Money is a decimal string
 * marked `money.price` (the API's grain filter drops it for a person without the price grain; the routes also answer only a price
 * holder: 403 "Shown to people who see prices."). Ids are uuids.
 */

/** The row key of the agreed prices (R19 a): a product (Style) in a leather (an OptionValue of its MATERIAL group; null: none). */
export const agreedRef = output({ styleId: id(), materialValueId: id().nullable() })
export type AgreedRef = z.output<typeof agreedRef>

/** GET /pricing/agreed/asks?partyId= — one customer's open price asks (the customer page's "Incoming & price asks" › Price asks). */
export const priceAsksQuery = input({
  /** The customer (out of reach or unknown: "Customer not found."). */
  partyId: z.uuid({ error: 'Name the customer.' }),
})
export type PriceAsksQuery = z.output<typeof priceAsksQuery>

/** One open ask: what it is for, at which quantity step, the price the customer wishes (null: "What is your price?"), when. */
export const priceAskView = output({
  id: id(),
  ref: agreedRef,
  /** The product's name. */
  product: z.string(),
  /** The leather's name; null: none named. */
  material: z.string().nullable(),
  /** The quantity step in figures, "1 – 50" or "101+" (the web words it); "" when the ask names no step (every quantity). */
  step: z.string(),
  wish: money.price(z.string().nullable()),
  at: instant(),
})

export const priceAsksView = output({ asks: z.array(priceAskView) })
export type PriceAsksView = z.output<typeof priceAsksView>
