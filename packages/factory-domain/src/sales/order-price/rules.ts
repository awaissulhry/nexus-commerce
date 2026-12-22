import type { ApprovalStatus } from '../../approvals-out/kinds'
import type { Words } from '../change-requests/rules'
import { samePrice } from '../../pricing/agreed'

/**
 * THE PRICE OF ONE ORDER, from the customer's request to the confirmed order. The person who sees prices sets it; the customer may be asked for
 * its yes. It never holds the order up: an order is confirmed, printed and made whatever its price says. Only the invoice waits for a price.
 *
 *   MISSING    a line has no price yet: whoever sets prices has it
 *   AGREED     every price is one the customer agreed to before (the agreed prices of the year)
 *   SET        priced, and the customer was not asked
 *   WAITS      the customer was asked and has not answered
 *   YES        the customer said yes to these prices
 *   TOO_HIGH   the customer said the price is too high, in its words
 *
 * A yes or a no counts only for the prices that were asked: a price typed later is a new one.
 */
export const ORDER_PRICE_STATES = ['MISSING', 'AGREED', 'SET', 'WAITS', 'YES', 'TOO_HIGH'] as const
export type OrderPriceState = (typeof ORDER_PRICE_STATES)[number]

/** The states somebody of the factory still has something to do for. */
export const PRICE_TO_DO: readonly OrderPriceState[] = Object.freeze(['MISSING', 'TOO_HIGH'])

export interface PricedLine {
  readonly lineId: string
  /** The price of one piece, as a decimal string; null: none yet. */
  readonly price: string | null
  readonly agreed: boolean
}
export interface PriceAsked {
  readonly status: ApprovalStatus
  /** The prices the customer was shown. */
  readonly prices: readonly string[]
}

/** Every price of today was among those asked: the answer speaks of them. */
export const askSpeaksOf = (lines: readonly PricedLine[], asked: Pick<PriceAsked, 'prices'>): boolean => lines.every((line) => line.price !== null && asked.prices.some((price) => samePrice(price, line.price)))

export function orderPriceStateOf(lines: readonly PricedLine[], asked: PriceAsked | null): OrderPriceState {
  if (lines.some((line) => line.price === null)) return 'MISSING'
  if (asked && askSpeaksOf(lines, asked)) {
    if (asked.status === 'OPEN') return 'WAITS'
    if (asked.status === 'APPROVED' || asked.status === 'APPROVED_WITH_CHANGES') return 'YES'
    if (asked.status === 'REFUSED') return 'TOO_HIGH'
  }
  return lines.length > 0 && lines.every((line) => line.agreed) ? 'AGREED' : 'SET'
}

/** The audit row of a price given for an order: each line's price before and now, and the ask that went with it (none: null). */
export const PRICE_GIVEN_ACTION = 'orders.priceGiven'
/** The audit row of a price taken back right after it was given. */
export const PRICE_BACK_ACTION = 'orders.priceBack'

/** What the customer is asked, in its language. The amounts stand beside it and only for who sees prices. */
export const priceQuestion = (locale: 'it' | 'en'): string => (locale === 'it' ? 'Questo è il nostro prezzo per il vostro ordine. Va bene?' : 'This is our price for your order. Is it right for you?')

/** Why an open ask takes no answer any more: the price was typed again. */
export const PRICE_CHANGED_AGAIN: Words = Object.freeze({ it: 'Il prezzo è cambiato di nuovo: vi chiediamo quello nuovo.', en: 'The price changed again: we ask you about the new one.' })
/** Why an ask was taken back by the office. */
export const PRICE_TAKEN_BACK: Words = Object.freeze({ it: 'La fabbrica ha ritirato questo prezzo: non serve una risposta.', en: 'The factory took this price back: no answer is needed.' })

export interface PriceBackFacts {
  /** The customer's answer to the ask that went with the price (none was asked: null). */
  readonly answered: boolean
  /** The prices are still the ones given then. */
  readonly unchanged: boolean
  /** The order is confirmed: a price that was still to come cannot be "to come" again. */
  readonly confirmed: boolean
  readonly hadNone: boolean
}

/** Why a price just given cannot be taken back (null: it can). */
export function priceBackHeld(facts: PriceBackFacts): Words | null {
  if (facts.answered) return { it: 'Il cliente ha già risposto: scrivi un nuovo prezzo.', en: 'The customer has answered already: type a new price.' }
  if (!facts.unchanged) return { it: 'Il prezzo è stato cambiato dopo: scrivi quello giusto.', en: 'The price was changed after that: type the right one.' }
  if (facts.confirmed && facts.hadNone) return { it: 'L’ordine è confermato e un prezzo c’è: scrivi quello giusto.', en: 'The order is confirmed and has a price now: type the right one.' }
  return null
}
