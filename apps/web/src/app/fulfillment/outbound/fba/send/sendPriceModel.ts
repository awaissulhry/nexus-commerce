/**
 * Outbound › FBA — the send window's price (Easy Send slice 4). Pure and tested.
 *
 * One card and one press: the carrier, where it goes, Amazon's fee, the whole price, until when it can be cancelled. The
 * first choice is the rule Auto uses (`fbaBookingPick`: parcels before pallets, no Amazon fee first, then the cheapest),
 * so the window and the run never disagree. The price on the button is `fbaChoicePrice`, the same maths the server checks
 * the booking with, and it is sent with the press (`shownPrice`): at another price nothing is booked.
 *
 * No price button: Amazon offers no carrier, only pallets (a person picks one on purpose), a fee without an amount, or
 * prices that ended.
 */
import { fbaBookingPick } from '@nexus/shared/fba-booking'
import type { FbaAgreedPrice, FbaPlacementOption, FbaPlanView } from '@nexus/shared/fba-send'

import { bookingOf, bookingPrice, choiceHeld, fcOf, offeredPlacements, type ChoicePicks } from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import { moneyWords } from '../../../_lib/money'
import { whenWords } from '../../../_lib/whenWords'
import { cheapestPicks } from '../fbaPlanNowModel'

const TIME_ZONE = 'Europe/Rome'
const PARTNERED = 'AMAZON_PARTNERED_CARRIER'

export interface SendChoice { option: FbaPlacementOption; picks: ChoicePicks }

export const PRICE_CARD_COPY = {
  change: 'Change',
  changeDone: 'Hide the other options',
  ownCarrier: 'Use my own carrier',
  pallet: 'See the pallet',
  ownerOnly: 'Only the Owner accepts an Amazon fee',
} as const

/** What the window shows first; when Amazon offers no carrier of its own, the first option with what it has. */
export function startChoice(plan: FbaPlanView, now: number): SendChoice | null {
  const offered = offeredPlacements(plan)
  const pick = fbaBookingPick(plan.options, null, new Date(now).toISOString())
  // The packing fee is the same on every option, so it never changes which one is first.
  const option = offered.find((o) => o.placementOptionId === pick.placementOptionId) ?? offered[0]
  if (!option) return null
  if (!pick.found || !pick.choice || option.placementOptionId !== pick.placementOptionId) return { option, picks: cheapestPicks(option) }
  return {
    option,
    picks: Object.fromEntries(pick.choice.shipments.map((s) => [s.shipmentId, { transportationOptionId: s.transportationOptionId, deliveryWindowOptionId: s.deliveryWindowOptionId ?? null }])),
  }
}

export interface PriceNow {
  /** book = the button books; own / pallet = the person chooses it first; ended = ask Amazon again; none = no clear price. */
  state: 'book' | 'own' | 'pallet' | 'ended' | 'none'
  /** "UPS parcel · 1 shipment to MXP5". */
  title: string
  /** "€23.40": the carrier and Amazon's fees; null = Amazon charges nothing (your own carrier), or no price. */
  price: string | null
  /** "No Amazon fee" / "Amazon fee €4.00". */
  fee: string | null
  /** "Book · €23.40"; null = no price button. */
  label: string | null
  held: string | null
  shownPrice: FbaAgreedPrice | null
  /** "Can be cancelled for free until Wed 23 Dec 10:00"; null = your own carrier. */
  cancel: string | null
  /** What the press does, said above it. */
  before: string | null
  warning: { title: string; text: string } | null
}

const list = (names: readonly string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? '')
const ends = (iso: string | null | undefined, now: number) => !!iso && Date.parse(iso) <= now

/** Amazon's prices for this choice ended (the options, the option, or every partnered quote of a shipment). */
function pricesEnded(plan: Pick<FbaPlanView, 'options'>, option: FbaPlacementOption | null, now: number): boolean {
  const all = plan.options?.placements ?? []
  if (ends(plan.options?.expiresAt, now)) return true
  if (all.length > 0 && all.every((o) => o.status === 'EXPIRED' || ends(o.expiresAt, now))) return true
  return !!option && (ends(option.expiresAt, now) || option.shipments.some((s) => {
    const quotes = s.transport.filter((t) => t.shippingSolution === PARTNERED && t.quote)
    return quotes.length > 0 && quotes.every((t) => ends(t.quote!.expiresAt, now))
  }))
}

/**
 * The card and the button for a choice. `person` = somebody chose it under "Change": only then a pallet or an own carrier
 * has a button.
 */
export function priceNow(plan: FbaPlanView, option: FbaPlacementOption | null, picks: ChoicePicks, opts: { now: number; isOwner: boolean | null; person: boolean }): PriceNow {
  const nowIso = new Date(opts.now).toISOString()
  const pick = fbaBookingPick(plan.options, null, nowIso)
  const none = (state: PriceNow['state'], title: string, text: string): PriceNow => ({ state, title: '', price: null, fee: null, label: null, held: null, shownPrice: null, cancel: null, before: null, warning: { title, text } })

  if (pricesEnded(plan, option, opts.now)) return none('ended', 'Amazon’s prices have expired', 'Nothing was booked and the boxes are kept: ask again for new prices.')
  if (!option) return none('none', 'Amazon gave no option', 'Ask Amazon again.')
  if (!opts.person && !pick.found) return none('own', 'Amazon offers no carrier for this send', `${pick.words}. You can send it with your own carrier, or ask Amazon again.`)
  if (!opts.person && pick.mode === 'PALLET') return none('pallet', 'Amazon offers only pallets', 'A person chooses a pallet: open it to see its price. It can be cancelled for only 1 hour.')

  const read = bookingOf(plan, option, picks, nowIso)
  if (read.ok === false) return none('none', 'No clear price', `${read.words}. Nothing can be booked at this price.`)
  const { price } = read
  const money = (cents: number) => moneyWords(cents / 100, price.currency)
  const fee = Math.max(0, price.feeCents)
  const fcs = option.shipments.map(fcOf)
  const how = price.partnered ? `${price.carrier ?? 'Amazon’s carrier'} ${price.mode === 'PALLET' ? 'pallet' : 'parcel'}` : 'Your own carrier'
  const until = price.voidableUntil ? whenWords(price.voidableUntil, { timeZone: TIME_ZONE, now: opts.now }) : null
  const whole = bookingPrice(price)
  const total = whole ? money(price.totalCents) : null
  return {
    state: 'book',
    title: `${how} · ${price.shipments === 1 ? '1 shipment' : `${price.shipments} shipments`} to ${list(fcs)}`,
    price: total,
    fee: fee > 0 ? `Amazon fee ${money(fee)}` : 'No Amazon fee',
    label: `${price.partnered ? 'Book' : 'Book own carrier'}${whole ? ` · ${whole}` : ''}`,
    held: fee > 0 && opts.isOwner === false ? PRICE_CARD_COPY.ownerOnly : choiceHeld(option, picks),
    shownPrice: { carrierCents: price.carrierCents, feeCents: price.feeCents, currency: price.currency },
    cancel: !price.partnered ? null : until ? `Can be cancelled for free until ${until}` : 'Amazon names no time to cancel it for free',
    before: !price.partnered
      ? `${fee > 0 ? `Amazon charges its fee of ${money(fee)}` : 'Amazon charges nothing'}: your carrier bills you.`
      : `Costs ${total ?? money(0)}. ${until ? `You can cancel it for free until ${until}.` : 'Amazon names no time to cancel it for free.'}`,
    warning: !opts.person && fee > 0
      ? { title: 'Every option has an Amazon fee', text: `The cheapest: ${price.carrier ?? 'Amazon’s carrier'} ${money(price.carrierCents)} + fee ${money(fee)}. Only the Owner accepts it.` }
      : null,
  }
}
