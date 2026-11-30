import { parsePrice } from '../../quotes/model'
import type { Order } from '../api'
import { amendHeld } from '../daily-model'
import type { OrderAbilities, Phrase } from '../model'

/**
 * owr-s2-9w G3 (walk 42; prototype rec.js:355-356 chargeAdd, :381-382 Lines › Charges) — "Add a charge", without a screen: under the
 * charges one row — what the charge is for ("For example: rush fee"), the amount in the order's currency ("€ 0"), "+ Add a charge".
 * The server's WRITTEN contract: walk-gaps-contract.ts addChargeContract (POST /sales/orders/:orderId/charges { version, label, amount };
 * the route is registered by owr-s2-9b, after the CHARGE fee kind's wave).
 *
 *   who      the price grain AND who may change the order now (the server: orders.manage AND the price grain, through the ONE amendment
 *            path; sales without the price right, the designers and the floor see no amount and no row); the amendment's own rule
 *            holds it (amendHeld: closed, cancelled, shipped, a state that takes no change) — then no row
 *   checks   the design's two words: a name ("Type what the charge is for.") and an amount above 0, at most 999 999 ("Type the amount of
 *            the charge: a number above 0. A discount is a lower price on the line.")
 *   live     CHARGE_ROUTE_ON — false while POST …/charges is not on main (owr-s2-9b): the Charges card stays as today (no row, no dead
 *            button, today's "A charge changes from the quote"). The lead flips it to true in the PR that lands after owr-s2-9b.
 */

/** POST /sales/orders/:orderId/charges is on main (owr-s2-9b). While false, nothing of "Add a charge" is drawn. */
export const CHARGE_ROUTE_ON: boolean = false

/** The contract's own limits: the words at most 120 characters (CHARGE_LABEL_MAX); the amount above 0, at most 999 999 (the design's). */
export const CHARGE_LABEL_MAX = 120
export const CHARGE_AMOUNT_MAX = 999_999

export interface ChargeDraft {
  readonly label: string
  readonly amount: string
}

/** What the row sends, or why it waits (the design's words, this page's keys). */
export function chargeBodyOf(draft: ChargeDraft): { readonly label: string; readonly amount: string } | { readonly problem: Phrase } {
  const label = draft.label.trim()
  if (label === '') return { problem: { key: 'owr.charge.problem.label' } }
  if (label.length > CHARGE_LABEL_MAX) return { problem: { key: 'owr.charge.problem.long' } }
  const amount = parsePrice(draft.amount)
  if (amount === null || !(Number(amount) > 0) || Number(amount) > CHARGE_AMOUNT_MAX) return { problem: { key: 'owr.charge.problem.amount' } }
  return { label, amount }
}

/** Whether this reader may add a charge on this order now (the price grain, the amendment's own rule) — and only once the route is live. */
export const mayAddChargeOf = (order: Order, can: OrderAbilities, live: boolean = CHARGE_ROUTE_ON): boolean => live && can.price && amendHeld(order, can) === null

/** The order's currency as its mark ("€"), in the page's language; the code when the language has no mark for it. */
export function currencyMarkOf(currency: string, locale: string): string {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).formatToParts(0).find((part) => part.type === 'currency')?.value ?? currency
  } catch {
    return currency
  }
}

/** The row as Lines › Charges draws it (use-add-charge holds it); null on the model: the route is not live (today's card). */
export interface AddChargeModel {
  /** This reader may add one now (else the card shows the charges only, in the design's words). */
  readonly may: boolean
  readonly draft: ChargeDraft
  /** The row's own check, in this page's words (order-record-flow). */
  readonly problem: Phrase | null
  readonly saving: boolean
}

export interface AddChargeActions {
  readonly onDraft: (patch: Partial<ChargeDraft>) => void
  readonly onAdd: () => void
}
