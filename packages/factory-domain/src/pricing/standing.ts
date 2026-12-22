import type { AgreedState } from './agreed'
import { samePrice } from './agreed'

/**
 * The price that counts (pure). A new price waits for the customer's yes; until they say it, the price they said yes to before counts, on
 * every screen and in every draft. It is kept beside the new one with that yes (what, when, who) and goes away with the new yes. Typed
 * again, or the new price taken back: the old yes is the price once more, with its own day and person.
 */

export interface Yes {
  readonly price: string
  readonly at: Date
  readonly byId: string
}
export interface StoredAgreed {
  readonly unitPrice: string
  readonly state: AgreedState
  readonly agreedAt: Date | null
  readonly agreedById: string | null
  /** The yes that counts while a new price waits. */
  readonly standing: Yes | null
}

/** What prices an order today: the yes that stands, else the price itself (an offer prices too when nothing was agreed before). */
export const countingPrice = (row: { readonly unitPrice: string; readonly state: AgreedState; readonly standingPrice?: string | null }): { readonly unitPrice: string; readonly state: AgreedState } =>
  row.state === 'OFFER' && row.standingPrice ? { unitPrice: row.standingPrice, state: 'AGREED' } : { unitPrice: row.unitPrice, state: row.state }

/** The stored price after a typed one (`state`: what the typed price is by itself, an offer or agreed now by this person). */
export function afterTyped(stored: StoredAgreed, typed: { readonly price: string; readonly state: AgreedState }, yes: { readonly at: Date; readonly byId: string }): StoredAgreed {
  if (typed.state === 'AGREED') return { unitPrice: typed.price, state: 'AGREED', agreedAt: yes.at, agreedById: yes.byId, standing: null }
  const before: Yes | null = stored.state === 'AGREED' ? { price: stored.unitPrice, at: stored.agreedAt!, byId: stored.agreedById! } : stored.standing
  if (before && samePrice(before.price, typed.price)) return backTo(before)
  return { unitPrice: typed.price, state: 'OFFER', agreedAt: null, agreedById: null, standing: before }
}

/** The new price taken back: the yes from before is the price again. */
export const backTo = (yes: Yes): StoredAgreed => ({ unitPrice: yes.price, state: 'AGREED', agreedAt: yes.at, agreedById: yes.byId, standing: null })
