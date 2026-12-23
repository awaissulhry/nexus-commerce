import type { ApprovalStatus } from '../../approvals-out/kinds'
import type { Words } from '../change-requests/rules'
import { samePrice } from '../../pricing/agreed'
import { Dec } from '../../tax/decimal'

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

/**
 * WHERE THE PRICE OF A LINE COMES FROM: one answer, before and after the Confirm. The order's card, Today, the Confirm window, the price window and
 * the deposit all ask it; no page works it out again.
 *
 *   AGREED   from the prices of the year with this customer
 *   OFFER    our offer for the year, and the customer has not said yes to it yet: a price of ours, never an agreed one
 *   LIST     from our price list
 *   HAND     typed for this order
 *   COLOUR   every colour of the product has a price of its own: it comes with the colour that is picked
 *   NONE     nobody knows it yet: who sets prices does
 */
export const PRICE_FROM = ['AGREED', 'OFFER', 'LIST', 'HAND', 'COLOUR', 'NONE'] as const
export type PriceFrom = (typeof PRICE_FROM)[number]

/** A line whose colour is not picked yet, from the price of each colour it may have: one price for all is its price; else it comes with the colour. */
export function priceOfColours(prices: readonly ({ readonly price: string; readonly from: 'AGREED' | 'OFFER' | 'LIST' } | null)[]): { readonly price: string | null; readonly from: PriceFrom } {
  const known = prices.filter((entry) => entry !== null)
  if (known.length === 0 || known.length < prices.length) return { price: null, from: 'NONE' }
  return known.every((entry) => samePrice(entry.price, known[0]!.price)) ? { price: known[0]!.price, from: (['LIST', 'OFFER'] as const).find((from) => known.some((entry) => entry.from === from)) ?? 'AGREED' } : { price: null, from: 'COLOUR' }
}

/** The whole order in one word: where all its prices come from, or MIXED; null: it has no line. */
export function orderPriceFrom(lines: readonly { readonly from: PriceFrom }[]): PriceFrom | 'MIXED' | null {
  const all = new Set(lines.map((line) => line.from))
  return all.size === 0 ? null : all.has('NONE') ? 'NONE' : all.size === 1 ? [...all][0]! : 'MIXED'
}

export interface PricedLine {
  readonly lineId: string
  /** The price of one piece, as a decimal string; null: none yet. */
  readonly price: string | null
  readonly agreed: boolean
  /** Where its price comes from; absent: read from the two facts above. */
  readonly from?: PriceFrom
  /** Its sizes, when some of them has a price of its own. */
  readonly bySize?: readonly SizePrice[] | null
}
export interface SizePrice {
  readonly size: string
  readonly pieces: number
  readonly price: string
}
/** What the customer pays for the line, as the invoice counts it: each size at its own price, else every piece at the line's. */
export const lineSumOf = (line: { readonly price: string; readonly pieces: number; readonly bySize?: readonly SizePrice[] | null }): string =>
  (line.bySize ? line.bySize.reduce((sum, size) => sum.plus(new Dec(size.price).times(size.pieces)), new Dec(0)) : new Dec(line.price).times(line.pieces)).toFixed()
export interface AskedLine {
  readonly lineId: string
  readonly price: string
  readonly bySize?: readonly SizePrice[] | null
}
export interface PriceAsked {
  readonly status: ApprovalStatus
  /** The prices the customer was shown, each at its line of today. */
  readonly lines: readonly AskedLine[]
}

/** Every line has today the very price it was asked at, line by line: the answer speaks of them. A line taken out since changes nothing. */
export const askSpeaksOf = (lines: readonly PricedLine[], asked: Pick<PriceAsked, 'lines'>): boolean =>
  lines.every((line) => line.price !== null && asked.lines.some((shown) => shown.lineId === line.lineId && samePrice(shown.price, line.price) && sameSizes(shown.bySize ?? null, line.bySize ?? null)))
const sameSizes = (a: readonly SizePrice[] | null, b: readonly SizePrice[] | null): boolean =>
  a === null || b === null ? a === b : a.length === b.length && a.every((size) => b.some((other) => other.size === size.size && samePrice(other.price, size.price)))

/** `byHand`: the prices the customer said yes to elsewhere (by phone, by mail), as somebody of the factory wrote down after its last answer. */
export function orderPriceStateOf(lines: readonly PricedLine[], asked: PriceAsked | null, byHand: readonly AskedLine[] | null = null): OrderPriceState {
  // A price that comes with the colour is known to the price list: nobody has to set it.
  if (lines.some((line) => line.price === null && line.from !== 'COLOUR')) return 'MISSING'
  if (byHand && askSpeaksOf(lines, { lines: byHand })) return 'YES'
  if (asked && askSpeaksOf(lines, asked)) {
    if (asked.status === 'OPEN') return 'WAITS'
    if (asked.status === 'APPROVED' || asked.status === 'APPROVED_WITH_CHANGES') return 'YES'
    if (asked.status === 'REFUSED') return 'TOO_HIGH'
  }
  return lines.length > 0 && lines.every((line) => line.agreed) ? 'AGREED' : 'SET'
}

/**
 * MAY THIS LINE BE INVOICED, as far as its price goes; null: yes. Asked by the invoice, and shown on the order before.
 *
 *   TO_FOLLOW    it has no price yet: never invoiced before it has one
 *   TOO_HIGH     the customer said no to a price of this line, and this one is more than it ever took: every next price waits, a lower one too
 *   NO_ANSWER    the customer was asked about this price (or a lower one) and has not answered
 *   WENT_UP      the price went up on the order, here or as a change of its lines, and the customer was not asked
 *   YES_WAITS    a rule asks a second person of the factory about the price of this order, and their yes is not there yet
 *   YES_NO       the second person said no: another price, or their yes, lets it go
 *
 * TOO_HIGH, NO_ANSWER and WENT_UP end with the customer's yes, a new price it says yes to, or the words of who sets prices that they agreed elsewhere. A price
 * the customer simply never spoke about (the price list's, the first one) is invoiced as ever.
 */
export const PRICE_HOLDS = ['TO_FOLLOW', 'TOO_HIGH', 'NO_ANSWER', 'WENT_UP', 'YES_WAITS', 'YES_NO'] as const
export type PriceHold = (typeof PRICE_HOLDS)[number]

/**
 * One price of the line in the past, newest first: given in the price window, or with a change of the order that the customer was asked to accept,
 * or was not. One that was taken back is left out.
 */
export interface GivenOnce {
  readonly before: string | null
  readonly price: string
  readonly said: 'NOT_ASKED' | 'NO_ANSWER' | 'YES' | 'NO'
}

export function priceHoldOf(line: PricedLine, given: readonly GivenOnce[], byHand: AskedLine | null): PriceHold | null {
  if (line.price === null) return 'TO_FOLLOW'
  if (line.agreed || (byHand && askSpeaksOf([line], { lines: [byHand] }))) return null
  const now = new Dec(line.price)
  /** The most the customer is known to accept: its last yes, else the price before the first change (null: it never read one). */
  let known: string | null = null
  let refused = false
  for (const row of given) {
    if (row.said === 'YES') {
      known = row.price
      break
    }
    if (row.said === 'NO') refused = true
    else if (row.said === 'NO_ANSWER' && !refused && now.greaterThanOrEqualTo(row.price)) return 'NO_ANSWER'
    known = row.before
  }
  if (refused) return known === null || now.greaterThan(known) ? 'TOO_HIGH' : null
  return known !== null && now.greaterThan(known) ? 'WENT_UP' : null
}

/**
 * The price of the line the customer knows, whatever was typed since: its last yes, else the one before the first change of it. Null: it never read
 * one. Nothing was ever said about it: the price it has.
 */
export function knownPriceOf(line: PricedLine, given: readonly GivenOnce[], byHand: AskedLine | null): string | null {
  if (line.price === null || line.agreed || (byHand && askSpeaksOf([line], { lines: [byHand] }))) return line.price
  let known: string | null = line.price
  for (const row of given) {
    if (row.said === 'YES') return row.price
    known = row.before
  }
  return known
}

/** Why the invoice waits, said with the customer's name. */
export const priceHoldWords = (hold: PriceHold, customer: string): Words =>
  hold === 'TO_FOLLOW'
    ? { en: 'It has no price yet.', it: 'Non ha ancora un prezzo.' }
    : hold === 'WENT_UP'
      ? { en: `The price went up and ${customer} was not asked.`, it: `Il prezzo è salito e ${customer} non è stato sentito.` }
      : hold === 'YES_WAITS'
        ? { en: 'A second person was asked about the price of this order and has not answered yet.', it: 'Una seconda persona deve dire sì al prezzo di questo ordine e non ha ancora risposto.' }
      : hold === 'YES_NO'
        ? { en: 'A second person said no to the price of this order.', it: 'Una seconda persona ha detto no al prezzo di questo ordine.' }
      : { en: `${customer} did not say yes to this price.`, it: `${customer} non ha detto sì a questo prezzo.` }

/** The audit row "the customer said yes elsewhere": who, when, the words and the prices they speak of; and the one that takes it back. */
export const PRICE_AGREED_ACTION = 'orders.priceAgreed'
export const PRICE_AGREED_BACK_ACTION = 'orders.priceAgreedBack'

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
