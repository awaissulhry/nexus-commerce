/**
 * Outbound › Ship queue — the "Shipment created" banner (board O02b), pure: a reducer over what happened and a view of
 * what the banner shows. Node tests import it; ShipQueueClient only runs the reads and the purchase it asks for.
 *
 *   reading     the order (its new shipment), then that shipment's rates, are read
 *   offer       the parcel's own rate (the Parcels tab's choice): "Buy label · €x"
 *   buying      the purchase runs: Buy, Dismiss and every Create on the page hold
 *   bought      the server's words; nothing more to buy
 *   unsure      the answer did not say: the order is read again; Buy holds until THAT read is back. Label there →
 *               bought; else the offer again, with the re-read shipment (its new stamp names the next purchase)
 *   refused     nothing bought (price changed, …): the words, and "Open the order" — no second purchase path here
 *   no-rate / failed / held-shipment / other-source   no Buy: the words say why
 *
 * The rate is the one the Parcels tab would buy: the parcel's own service (chosenRateIndex), else the cheapest rate of
 * the parcel's own source. A rate of another source is refused by the server (409 SOURCE_MISMATCH), so it is never offered.
 */
import { chosenRateIndex, labelBody, labelIntent, type ParcelShipment, type Rate } from '../_order/parcelsModel'
import type { Flash } from '../_order/ParcelsTab'
import { rateNames } from './queueModel'

/** A shipment as GET /fulfillment/outbound/orders/:id returns it (what the banner reads). */
export type BannerShipment = Pick<ParcelShipment, 'id' | 'status' | 'carrierCode' | 'serviceCode' | 'serviceName' | 'version' | 'labelPrintedAt' | 'carrierShipmentId' | 'labelUrl' | 'createdAt'>

const LABELLED = ['LABEL_PRINTED', 'SHIPPED', 'IN_TRANSIT', 'DELIVERED']
const hasLabel = (s: BannerShipment) => !!s.labelPrintedAt || !!s.labelUrl || LABELLED.includes(s.status)

/** Newest first; a later one in the list (the API lists them oldest first) wins an equal or missing time. */
function newest<T extends BannerShipment>(list: readonly T[]): T | null {
  const at = (s: T) => { const t = Date.parse(s.createdAt ?? ''); return Number.isFinite(t) ? t : -Infinity }
  let best: T | null = null
  for (const s of list) if (!best || at(s) >= at(best)) best = s
  return best
}

/**
 * The shipment the Create just made: the newest one that is not cancelled, not on hold and has no label, or null.
 * An ON_HOLD one (a shipping rule held it for review) is not offered: it cannot get a label until it is released.
 */
export function createdShipmentOf<T extends BannerShipment>(shipments: readonly T[]): T | null {
  return newest(shipments.filter((s) => s.status !== 'CANCELLED' && s.status !== 'ON_HOLD' && !hasLabel(s)))
}

/** The rate Buy pays: the parcel's own service, else the cheapest of its own source; null when none of its source. */
export function bannerRateOf(shipment: Pick<ParcelShipment, 'carrierCode' | 'serviceCode' | 'serviceName'>, rates: readonly Rate[]): Rate | null {
  const own = chosenRateIndex(shipment, rates)
  if (own.named) return rates[own.index] ?? null
  return rates.find((r) => r.source === shipment.carrierCode) ?? null
}

export type BannerState =
  | { kind: 'reading'; shipment: BannerShipment | null }
  | { kind: 'no-rate' }
  | { kind: 'failed'; why: string }
  | { kind: 'held-shipment' }
  | { kind: 'other-source' }
  | { kind: 'offer'; shipment: BannerShipment; rate: Rate; flash: Flash | null }
  | { kind: 'buying'; shipment: BannerShipment; rate: Rate; flash: Flash | null }
  | { kind: 'unsure'; shipment: BannerShipment; rate: Rate; flash: Flash }
  | { kind: 'bought'; flash: Flash }
  | { kind: 'refused'; flash: Flash }

export type BannerEvent =
  | { type: 'no-carrier' }
  | { type: 'failed'; why: string }
  | { type: 'order-read'; shipments: readonly BannerShipment[] }
  | { type: 'rates-read'; rates: readonly Rate[] }
  | { type: 'buy' }
  | { type: 'buy-answer'; ok: boolean; flash: Flash }
  | { type: 'reread'; shipments: readonly BannerShipment[] }
  | { type: 'reread-failed' }

export const BANNER_START: BannerState = { kind: 'reading', shipment: null }

export function bannerReducer(state: BannerState, event: BannerEvent): BannerState {
  switch (event.type) {
    case 'no-carrier':
      return state.kind === 'reading' ? { kind: 'no-rate' } : state
    case 'failed':
      return state.kind === 'reading' ? { kind: 'failed', why: event.why } : state
    case 'order-read': {
      if (state.kind !== 'reading') return state
      const shipment = createdShipmentOf(event.shipments)
      if (shipment) return { kind: 'reading', shipment }
      const held = event.shipments.some((s) => s.status === 'ON_HOLD' && !hasLabel(s))
      return held ? { kind: 'held-shipment' } : { kind: 'failed', why: 'Its shipment was not found.' }
    }
    case 'rates-read': {
      if (state.kind !== 'reading' || !state.shipment) return state
      if (event.rates.length === 0) return { kind: 'no-rate' }
      const rate = bannerRateOf(state.shipment, event.rates)
      return rate ? { kind: 'offer', shipment: state.shipment, rate, flash: null } : { kind: 'other-source' }
    }
    case 'buy':
      return state.kind === 'offer' ? { kind: 'buying', shipment: state.shipment, rate: state.rate, flash: state.flash } : state
    case 'buy-answer':
      if (state.kind !== 'buying') return state
      if (event.ok) return { kind: 'bought', flash: event.flash }
      if (event.flash.reload) return { kind: 'unsure', shipment: state.shipment, rate: state.rate, flash: event.flash }
      return { kind: 'refused', flash: event.flash }
    case 'reread': {
      if (state.kind !== 'unsure') return state
      const fresh = event.shipments.find((s) => s.id === state.shipment.id)
      if (fresh && hasLabel(fresh)) {
        return { kind: 'bought', flash: { tone: 'success', title: 'Label bought', desc: 'The order was read again: its parcel has a label now. Print it in Shipments.' } }
      }
      if (!fresh || fresh.status === 'CANCELLED' || fresh.status === 'ON_HOLD') {
        return { kind: 'refused', flash: { tone: 'warning', title: 'Nothing to buy here any more', desc: 'The order was read again: its parcel changed. Open the order to see it.' } }
      }
      return { kind: 'offer', shipment: fresh, rate: state.rate, flash: state.flash }
    }
    case 'reread-failed':
      // The same parcel stamp: a press sends the same key, so the server replays the first answer, never a second label.
      return state.kind === 'unsure' ? { kind: 'offer', shipment: state.shipment, rate: state.rate, flash: state.flash } : state
  }
}

/** What Buy sends: the keyed intent, the path and the body, with the price the button shows. */
export function buyRequest(state: BannerState): { intent: string; path: string; body: ReturnType<typeof labelBody> } | null {
  if (state.kind !== 'offer' && state.kind !== 'buying') return null
  const body = labelBody(state.rate)
  return { intent: labelIntent(state.shipment, state.rate, body), path: `/fulfillment/shipments/${encodeURIComponent(state.shipment.id)}/print-label`, body }
}

export const CREATED_NO_RATE = 'No carrier can buy this label yet: connect Sendcloud in'
export const BUYING = 'Buying a label…'

export interface BannerView {
  tone: Flash['tone']
  title: string
  desc: string
  /** The desc ends with a link to Carriers. */
  carriersLink: boolean
  /** Buy label · €x: the price shown is the price sent; `held` = why it cannot run now. */
  buy: { amount: { value: number; currency: string }; held: string | null } | null
  openOrder: boolean
  /** The banner may be closed (never while a purchase runs: its answer must be shown). */
  dismissable: boolean
}

export function bannerView(ref: string, state: BannerState): BannerView {
  const title = `Shipment created for ${ref}`
  const base = { tone: 'success' as const, title, carriersLink: false, buy: null, openOrder: false, dismissable: true }
  switch (state.kind) {
    case 'reading':
      return { ...base, desc: 'Reading the rate for its shipment…' }
    case 'no-rate':
      return { ...base, desc: CREATED_NO_RATE, carriersLink: true }
    case 'failed':
      return { ...base, desc: `Its rate could not be read: ${state.why.trim().replace(/[.!?]*$/, '.')} Compare rates in Shipments.` }
    case 'held-shipment':
      return { ...base, desc: 'Its shipment was put on hold by a shipping rule: no label can be bought until it is released.', openOrder: true }
    case 'other-source':
      return { ...base, desc: 'No rate of its shipment\'s carrier was found: pick a rate in the order.', openOrder: true }
    case 'bought':
    case 'refused':
      return { ...base, tone: state.flash.tone, title: state.flash.title, desc: state.flash.desc ?? '', openOrder: state.kind === 'refused' }
    default: {
      const amount = { value: state.rate.priceEur, currency: state.rate.currencyCode ?? 'EUR' }
      const n = rateNames(state.rate)
      const words = state.flash
        ? { tone: state.flash.tone, title: state.flash.title, desc: state.flash.desc ?? '' }
        : { tone: 'success' as const, title, desc: `Rate for its shipment: ${n.carrier} · ${n.service}. The price is shown before you buy.` }
      const held = state.kind === 'buying' ? BUYING : state.kind === 'unsure' ? 'Reload to check first' : null
      return { ...base, ...words, buy: { amount, held }, openOrder: state.kind === 'unsure', dismissable: state.kind !== 'buying' }
    }
  }
}
