/**
 * Outbound › FBA — the send window's step 5, Transport (FBA v3 FW-32, board F54FbaSendTransport). Pure and tested.
 *
 * The server picks the placement and the carriers in ONE write (POST …/plans/:id/choice: Amazon's confirmPlacementOption,
 * confirmDeliveryWindowOptions and confirmTransportationOptions run together at CONFIRMING). So the window holds the two
 * steps apart, as it holds a draft's Cartons and Pack & weigh: "Pick option A" on Placement moves the window to Transport
 * (nothing is sent); Transport's "Book UPS · €231.40" is the one confirm, a DS Modal naming the €, and the only write.
 *
 *   pick     WAITING_FOR_CHOICE, the person on Transport: one card per kind of carrier Amazon quoted for the picked
 *            option — Amazon partnered parcel, Amazon partnered pallet, own carrier (with Amazon's delivery window). A
 *            kind is offered when EVERY shipment of the option has one; its € is Σ Amazon's quotes (never added for an
 *            own carrier; a price the person typed is shown as theirs). The cheapest partnered card says so.
 *   booked   Amazon accepted the carriers (confirmTransportationOptions SUCCESS in the step log) for a partnered booking
 *            whose void window is open and no shipment is marked Shipped: the window stays on Transport with the €, the
 *            void deadline (Amazon's voidableUntil, read from the quote, NEVER assumed) and Void now, until "Next: labels".
 *   booking  CONFIRMING after Auto within limits picked (confirmedBy 'auto:…'): Nexus is booking; the void-window rule.
 *
 * Nothing here books, voids or changes an Amazon FBA quantity.
 */
import { FBA_AUTO_STOPPED, fbaAutoStopped, type FbaPlacementOption, type FbaPlanView, type FbaTransportOption } from '@nexus/shared/fba-send'

import { moneyWords } from '../../../_lib/money'
import { cheapestPicks } from '../fbaPlanNowModel'
import { dayText, fcOf, ownTyped, pickupText, withTransport, type ChoicePicks } from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'

const TIME_ZONE = 'Europe/Rome'
const PARTNERED = 'AMAZON_PARTNERED_CARRIER'
const PARCEL = 'GROUND_SMALL_PARCEL'
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
const time = (iso: string, timeZone = TIME_ZONE) =>
  new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone }).format(Date.parse(iso))
const dayMonth = (iso: string, timeZone = TIME_ZONE) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone }).format(Date.parse(iso))
const dayOf = (iso: string, timeZone = TIME_ZONE) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(Date.parse(iso))

/** "18–24 Dec", "30 Dec–3 Jan". */
export function dayRangeWords(start: string, end: string, timeZone = TIME_ZONE): string {
  const a = dayMonth(start, timeZone)
  const b = dayMonth(end, timeZone)
  const [ad, am] = a.split(' ')
  const [bd, bm] = b.split(' ')
  return am === bm ? `${ad}–${bd} ${bm}` : `${a}–${b}`
}

/** "14:12" today, else "15 Dec 10:12". */
export function deadlineWords(iso: string, now: number, timeZone = TIME_ZONE): string {
  return dayOf(iso, timeZone) === dayOf(new Date(now).toISOString(), timeZone) ? time(iso, timeZone) : `${dayMonth(iso, timeZone)} ${time(iso, timeZone)}`
}

export const TRANSPORT_COPY = {
  next: 'Next: labels',
  back: 'Back',
  stopRun: 'Stop the run for this plan',
  ownOptional: 'Amazon is not told any of this. Nexus keeps it with the shipment and counts the price in the costs.',
  autoRule: 'The 02:00 run books a partnered parcel by itself only when a working day starts inside its 24 h void window (no Saturday or holiday-eve bookings: those wait for the morning). Pallets always wait for a person until the first live pallet plan.',
  chargedAs: 'Inbound Transportation Fee (settlement)',
} as const

/* ── pick: the carrier cards ──────────────────────────────────────────────────────────────────── */

export type CarrierKind = 'parcel' | 'pallet' | 'own'
export const CARRIER_KINDS: readonly CarrierKind[] = ['parcel', 'pallet', 'own']

export const kindOf = (t: Pick<FbaTransportOption, 'shippingSolution' | 'shippingMode'>): CarrierKind =>
  t.shippingSolution !== PARTNERED ? 'own' : t.shippingMode === PARCEL ? 'parcel' : 'pallet'

export type CarrierIcon = 'check' | 'clock' | 'calendar' | 'edit' | 'ban' | 'info'
export interface CarrierLine { icon: CarrierIcon; words: string }
export interface CarrierCard {
  kind: CarrierKind
  /** "Amazon partnered · UPS parcel" · "Amazon partnered · pallet (Kuehne-Nagel)" · "Own carrier". */
  title: string
  /** "€231.40"; "—" when Amazon gave none for this kind or Nexus does not know the price (own carrier). */
  price: string
  cents: number | null
  pill: { words: string; tone: 'success' | 'warning' | 'info' } | null
  lines: CarrierLine[]
  /** Every shipment of the option has this kind: the card can be picked. */
  offered: boolean
  /** Why it cannot be picked (not offered), said on the card. */
  why: string | null
  /** The carriers this card books, per shipment (null when not offered). */
  picks: ChoicePicks | null
  /** "UPS", "Kuehne-Nagel", or null when Amazon named none. */
  carrier: string | null
}

const cents = (amount: number) => Math.round(amount * 100)

/** The picks a kind books: the person's carrier of that kind where they chose one, else Amazon's cheapest quote of it. */
function picksOfKind(option: FbaPlacementOption, current: ChoicePicks, kind: CarrierKind): ChoicePicks | null {
  let picks: ChoicePicks = current
  for (const s of option.shipments) {
    const ofKind = s.transport.filter((t) => kindOf(t) === kind)
    if (!ofKind.length) return null
    const mine = ofKind.find((t) => t.transportationOptionId === current[s.shipmentId]?.transportationOptionId)
    if (mine) continue
    const best = [...ofKind].sort((a, b) => (a.quote ? a.quote.cost.amount : Infinity) - (b.quote ? b.quote.cost.amount : Infinity))[0]
    picks = withTransport(picks, option, s.shipmentId, best.transportationOptionId)
  }
  return picks
}

const chosenOf = (option: FbaPlacementOption, picks: ChoicePicks) => option.shipments.map((s) => ({
  shipment: s,
  transport: s.transport.find((t) => t.transportationOptionId === picks[s.shipmentId]?.transportationOptionId) ?? null,
  windowId: picks[s.shipmentId]?.deliveryWindowOptionId ?? null,
  own: ownTyped(option, picks[s.shipmentId]).own,
}))

/** The kind the picks book now (the selected card), or null when the shipments mix kinds. */
export function pickedKind(option: FbaPlacementOption, picks: ChoicePicks): CarrierKind | null {
  const kinds = new Set(chosenOf(option, picks).map((c) => (c.transport ? kindOf(c.transport) : null)))
  if (kinds.size !== 1) return null
  return [...kinds][0]
}

/** The picks the window starts Transport with: the cheapest partnered parcel per shipment (F54: UPS is picked). */
export const startPicks = (option: FbaPlacementOption): ChoicePicks => cheapestPicks(option)

/** The three cards of F54 for the picked option. `market` IT adds the honest pallet words ("Not confirmed for Italy"). */
export function carrierCards(plan: Pick<FbaPlanView, 'market' | 'options' | 'costs'> & Partial<Pick<FbaPlanView, 'readyToShipOn'>>, option: FbaPlacementOption, picks: ChoicePicks, opts: { timeZone?: string } = {}): CarrierCard[] {
  const tz = opts.timeZone ?? TIME_ZONE
  const readAt = plan.options?.readAt ?? null
  const italy = (plan.market ?? '').toUpperCase() === 'IT'
  const cards = CARRIER_KINDS.map((kind): CarrierCard => {
    const p = picksOfKind(option, picks, kind)
    const chosen = p ? chosenOf(option, p) : []
    const names = [...new Set(chosen.map((c) => c.transport?.carrierName || c.transport?.carrierCode).filter((n): n is string => !!n))]
    const carrier = names.join(' + ') || null
    const quotes = chosen.map((c) => c.transport?.quote ?? null)
    const currency = quotes[0]?.cost.currency ?? plan.costs?.currency ?? 'EUR'
    const priced = kind !== 'own' && p !== null && quotes.every((q) => q && q.cost.currency === currency)
    const sum = priced ? quotes.reduce((n, q) => n + cents(q!.cost.amount), 0) : null
    const perFc = priced ? `${chosen.map((c) => `${fcOf(c.shipment)} ${moneyWords(c.transport!.quote!.cost.amount, currency)}`).join(' · ')}${readAt ? ` (Amazon's quote, ${time(readAt, tz)})` : ' (Amazon\'s quote)'}` : null
    const base = { kind, cents: sum, price: sum === null ? '—' : moneyWords(sum / 100, currency), offered: p !== null, picks: p, carrier, pill: null, why: null }
    if (kind === 'parcel') {
      if (!p) return { ...base, title: 'Amazon partnered · parcel', lines: [{ icon: 'ban', words: 'Amazon gave no partnered parcel option for this plan.' }], why: 'Amazon gave no partnered parcel option for this plan.' }
      return {
        ...base, title: `Amazon partnered · ${carrier ? `${carrier} parcel` : 'parcel'}`,
        lines: [
          ...(perFc ? [{ icon: 'check' as const, words: perFc }] : []),
          pickupLine(chosen, plan.readyToShipOn ?? null, tz),
          { icon: 'check', words: 'Tracking comes from Amazon: nobody types it' },
          { icon: 'check', words: 'Lost or damaged: Amazon pays the replacement value' },
          { icon: 'clock', words: 'Void within 24 h of booking, then final' },
        ],
      }
    }
    if (kind === 'pallet') {
      if (!p) {
        const words = 'Amazon gave no pallet option for this plan.'
        return {
          ...base, title: 'Amazon partnered · pallet (Kuehne-Nagel)', why: words,
          pill: italy ? { words: 'Not confirmed for Italy', tone: 'warning' } : null,
          lines: [
            { icon: 'info', words },
            ...(italy ? [{ icon: 'info' as const, words: 'Kuehne-Nagel is in Amazon\'s EU terms with collection in Italy, but it is not confirmed for Italy: the first live plan checks it.' }] : []),
            { icon: 'clock', words: 'If offered: void within 1 h of booking' },
          ],
        }
      }
      return {
        ...base, title: `Amazon partnered · pallet${carrier ? ` (${carrier})` : ''}`,
        lines: [...(perFc ? [{ icon: 'check' as const, words: perFc }] : []), pickupLine(chosen, plan.readyToShipOn ?? null, tz), { icon: 'clock', words: 'Void within 1 h of booking, then final' }],
      }
    }
    if (!p) return { ...base, title: 'Own carrier', lines: [{ icon: 'ban', words: 'Amazon gave no own-carrier option for this plan.' }], why: 'Amazon gave no own-carrier option for this plan.' }
    const mine = [...new Set(chosen.map((c) => c.own?.carrierName || c.transport?.carrierName || c.transport?.carrierCode).filter((n): n is string => !!n))].join(' + ') || null
    // The typed prices, once every shipment has one (an own carrier is never booked or charged through Amazon).
    const typed = chosen.length > 0 && chosen.every((c) => c.own && c.own.priceCents !== null) ? chosen.reduce((n, c) => n + c.own!.priceCents!, 0) : null
    const days = [...new Set(chosen.map((c) => c.own?.pickupOn).filter((d): d is string => !!d))].sort()
    return { ...base, carrier: mine, price: typed === null ? '—' : moneyWords(typed / 100, chosen[0].own!.currency), title: `Own carrier${mine ? ` · ${mine}` : ''}`, lines: [
      ...(typed !== null ? [{ icon: 'edit' as const, words: 'The price you typed; your carrier bills you' }] : []),
      ...(days.length ? [{ icon: 'calendar' as const, words: `Pick-up ${days.map(dayText).join(', ')}` }] : []),
      ...windowLines(option, p, tz), { icon: 'edit', words: 'Tracking per box: typed when you mark it shipped' }, { icon: 'check', words: 'Lost in transit: your claim with the carrier' }] }
  })
  // F54 "Cheapest partnered": the partnered card with the lower € when there is a choice of one.
  const partnered = cards.filter((c) => c.kind !== 'own' && c.offered && c.cents !== null).sort((a, b) => a.cents! - b.cents!)
  if (partnered[0]) partnered[0].pill = { words: 'Cheapest partnered', tone: 'success' }
  return cards
}

/** When Amazon's carrier takes the boxes (per FC when they differ), or that Amazon named no time. */
function pickupLine(chosen: ReturnType<typeof chosenOf>, readyOn: string | null, tz: string): CarrierLine {
  const rows = chosen.filter((c) => c.transport?.pickup).map((c) => ({ fc: fcOf(c.shipment), words: pickupText(c.transport!.pickup!, tz) }))
  if (!rows.length) return { icon: 'calendar', words: `Amazon gives no pick-up time${readyOn ? `; the boxes are ready from ${dayText(readyOn)}` : ''}` }
  const same = rows.length === chosen.length && new Set(rows.map((r) => r.words)).size === 1
  return { icon: 'calendar', words: `Amazon's carrier picks up ${same ? rows[0].words : rows.map((r) => `${r.fc} ${r.words}`).join(', ')}` }
}

/** "Amazon's delivery window 18–24 Dec · confirm it by 15 Dec 10:00" (per FC when the shipments differ). */
function windowLines(option: FbaPlacementOption, picks: ChoicePicks, tz: string): CarrierLine[] {
  const rows = chosenOf(option, picks).map((c) => ({ fc: fcOf(c.shipment), w: c.shipment.deliveryWindows.find((x) => x.deliveryWindowOptionId === c.windowId) ?? null }))
  const known = rows.filter((r) => r.w)
  if (!known.length) return [{ icon: 'calendar', words: 'Amazon gave no delivery window yet' }]
  const ranges = known.map((r) => dayRangeWords(r.w!.start, r.w!.end, tz))
  const same = new Set(ranges).size === 1
  const by = known.map((r) => r.w!.validUntil).filter((v): v is string => !!v).sort()[0] ?? null
  const range = same ? ranges[0] : known.map((r, i) => `${r.fc} ${ranges[i]}`).join(', ')
  return [{ icon: 'calendar', words: `Amazon's delivery window ${range}${by ? ` · confirm it by ${dayMonth(by, tz)} ${time(by, tz)}` : ''}` }]
}

/** "2 shipments · 15 boxes · 180.1 kg" (right of the Now title). Boxes and kg are Amazon's weighed boxes. */
export function transportLine(plan: Pick<FbaPlanView, 'shipments'>, option: FbaPlacementOption): string {
  const boxes = plan.shipments.reduce((n, s) => n + s.boxes.length, 0)
  const kgs = plan.shipments.flatMap((s) => s.boxes.map((b) => b.weightKg)).filter((k): k is number => typeof k === 'number')
  const kg = kgs.length ? kgs.reduce((n, k) => n + k, 0) : null
  return [
    plural(option.shipments.length, 'shipment'),
    boxes ? plural(boxes, 'box', 'boxes') : null,
    kg !== null ? `${kg.toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kg` : null,
  ].filter(Boolean).join(' · ')
}

/** The footer's primary and the ask's words for the selected card: "Book UPS · €231.40". */
export function bookWords(card: CarrierCard): { label: string; title: string; partnered: boolean } {
  const who = card.kind === 'own' ? (card.carrier ?? 'own carrier') : card.kind === 'pallet' ? 'pallet' : (card.carrier ?? 'partnered parcel')
  return {
    label: card.cents !== null ? `Book ${who} · ${card.price}` : `Book ${who}`,
    title: card.cents !== null ? `Book ${who} for ${card.price}?` : `Book ${who}?`,
    partnered: card.kind !== 'own',
  }
}

/** Why this person cannot book this option: Amazon takes a fee, and only the Owner accepts one. `isOwner` null = not read
 *  yet: nothing is held here, the server says it. */
export const ownerFeeHeld = (plan: Pick<FbaPlanView, 'ownerFees'>, placementOptionId: string | null | undefined, isOwner: boolean | null): string | null =>
  isOwner === false && placementOptionId ? plan.ownerFees?.[placementOptionId] ?? null : null

/** The words under the cards for the selected card (F54: what booking spends, and how long it can be voided). */
export function transportNote(card: CarrierCard | null): string | null {
  if (!card) return null
  if (card.kind === 'parcel') return `Booking spends money: ${card.carrier ?? 'the carrier'} charges Amazon's quote; you can void it for 24 h.`
  if (card.kind === 'pallet') return `Booking spends money: ${card.carrier ?? 'the carrier'} charges Amazon's quote; you can void it for 1 h.`
  return 'Booking confirms Amazon\'s delivery window; your carrier bills you, not Amazon.'
}

/* ── booked: the void window ──────────────────────────────────────────────────────────────────── */

export interface TransportBooked {
  mode: 'PARCEL' | 'PALLET'
  carrier: string | null
  amount: string | null
  amountCents: number | null
  bookedAt: string
  voidableUntil: string
  /** Under an hour left (red). */
  urgent: boolean
  /** Share of the window used, 0…1 (the bar). */
  used: number
  /** "UPS booked · €231.40" / "Pallet booked · €164.00" — the countdown follows in the view. */
  title: string
  text: string
  /** "Void window · UPS parcel" / "Void window · pallet (1 h)". */
  meter: string
  /** "Booked 10:12 · void until" + bold "15 Dec 10:12". */
  meterWords: string
  until: string
  /** Shipment rows (parcel): "Shipment MXP5" → "FBA15K2XQ7RM · 8 boxes · €121.60". */
  items: Array<{ label: string; value: string }>
}

/** FAILED too: a send that stopped after Amazon booked it (the labels, or an answer that came late) can still be voided. */
const BOOKED_STATUSES = new Set(['CONFIRMING', 'LABELS', 'READY_TO_SHIP', 'FAILED'])

/**
 * The booking the window shows on Transport, or null. Mirrors the server's `bookingOf` (booking.service.ts): booked =
 * Amazon accepted the carriers; € = Σ the chosen partnered quotes; the deadline is the quotes' voidableUntil — a quote
 * that names none means no void here (null).
 */
export function transportBooked(plan: FbaPlanView, now: number, opts: { timeZone?: string } = {}): TransportBooked | null {
  const tz = opts.timeZone ?? TIME_ZONE
  if (!BOOKED_STATUSES.has(plan.status)) return null
  if (plan.shipments.some((s) => s.shippedAt)) return null
  const done = [...plan.steps].reverse().find((e) => e.call === 'confirmTransportationOptions' && e.result === 'SUCCESS')
  if (!done) return null
  const choice = plan.choice
  const placement = choice ? plan.options?.placements.find((p) => p.placementOptionId === choice.placementOptionId) : undefined
  if (!choice || !placement) return null
  const chosen = choice.shipments.map((pick) => {
    const shipment = placement.shipments.find((s) => s.shipmentId === pick.shipmentId)
    return { shipment, transport: shipment?.transport.find((t) => t.transportationOptionId === pick.transportationOptionId) ?? null }
  })
  if (!chosen.length || chosen.some((c) => !c.transport || c.transport.shippingSolution !== PARTNERED || !c.transport.quote?.voidableUntil)) return null
  const voidableUntil = chosen.map((c) => c.transport!.quote!.voidableUntil!).sort()[0]
  if (Date.parse(voidableUntil) <= now) return null
  const currency = chosen[0].transport!.quote!.cost.currency
  const sameMoney = chosen.every((c) => c.transport!.quote!.cost.currency === currency)
  const amountCents = sameMoney ? chosen.reduce((n, c) => n + cents(c.transport!.quote!.cost.amount), 0) : null
  const amount = amountCents !== null ? moneyWords(amountCents / 100, currency) : null
  const pallet = chosen.some((c) => kindOf(c.transport!) === 'pallet')
  const carrier = [...new Set(chosen.map((c) => c.transport!.carrierName || c.transport!.carrierCode).filter((n): n is string => !!n))].join(' + ') || null
  const bookedAt = done.finishedAt ?? done.startedAt
  const left = Date.parse(voidableUntil) - now
  const until = deadlineWords(voidableUntil, Date.parse(bookedAt), tz)
  const items: TransportBooked['items'] = []
  if (!pallet) {
    for (const c of chosen) {
      const s = plan.shipments.find((x) => x.amazonShipmentId === c.shipment?.shipmentId) ?? null
      const fc = c.shipment ? fcOf(c.shipment) : s?.destinationFc ?? '—'
      const boxes = s?.boxes.length ?? 0
      items.push({ label: `Shipment ${fc}`, value: [s?.shipmentConfirmationId ?? null, boxes ? plural(boxes, 'box', 'boxes') : null, moneyWords(c.transport!.quote!.cost.amount, c.transport!.quote!.cost.currency)].filter(Boolean).join(' · ') })
    }
    // Never a login or an id (FW-30's rule): Auto by name, a person by the display name; no name in Nexus = the time alone.
    // The same moment as the meter's "Booked 10:12": when Amazon confirmed it, not when the press was made.
    const at = `${dayMonth(bookedAt, tz)} ${time(bookedAt, tz)}`
    const by = plan.confirmedBy?.startsWith('auto:') ? 'Auto within limits' : plan.transport?.bookedByName ?? null
    items.push({ label: 'Booked by', value: [by, at].filter(Boolean).join(' · ') })
    items.push({ label: 'Charged as', value: TRANSPORT_COPY.chargedAs })
  }
  // FW-32 (3): the pick-up Amazon named, and the quote Amazon booked (its id, for a case with Amazon).
  const pick = pickupLine(chosen.flatMap((c) => (c.shipment ? [{ shipment: c.shipment, transport: c.transport, windowId: null, own: null }] : [])), plan.readyToShipOn ?? null, tz)
  items.push({ label: 'Pick-up', value: pick.words.replace(/^Amazon's carrier picks up /, '') })
  items.push({ label: chosen.length > 1 ? 'Amazon quote ids' : 'Amazon quote id', value: chosen.map((c) => c.transport!.transportationOptionId).join(' · ') })
  return {
    mode: pallet ? 'PALLET' : 'PARCEL', carrier, amount, amountCents, bookedAt, voidableUntil,
    urgent: left < 3_600_000,
    used: voidUsed(bookedAt, voidableUntil, now, pallet ? 'PALLET' : 'PARCEL'),
    title: pallet ? `Pallet booked${amount ? ` · ${amount}` : ''}` : `${carrier ?? 'Partnered carrier'} booked${amount ? ` · ${amount}` : ''}`,
    // The server's void cancels the plan at Amazon (cancelInboundPlan): it does not go back to Transport.
    text: pallet
      ? 'A pallet can be voided for only 1 hour. The run never books a pallet by itself.'
      : `Voiding gives the money back and cancels the plan at Amazon. After ${deadlineWords(voidableUntil, now, tz)} the charge is final; you can still cancel the plan, but Amazon charges the carrier.`,
    meter: pallet ? 'Void window · pallet (1 h)' : `Void window · ${carrier ?? 'partnered'} parcel`,
    meterWords: `Booked ${time(bookedAt, tz)} · void until `,
    until,
    items,
  }
}

/** Amazon's void window (F37 legend): parcel 24 h, pallet 1 h — only to place the bar's start when the booked time
 *  cannot be (the deadline itself is always Amazon's voidableUntil). */
const VOID_HOURS = { PARCEL: 24, PALLET: 1 } as const

/**
 * The share of the void window used now, 0…1 (the bar's fill): (now − start) / (voidableUntil − start). start = the
 * booked time; when that is not before now and before the deadline (a clock or record that cannot be), the window's
 * length before the deadline.
 */
export function voidUsed(bookedAt: string | null, voidableUntil: string, now: number, mode: 'PARCEL' | 'PALLET'): number {
  const end = Date.parse(voidableUntil)
  const booked = bookedAt ? Date.parse(bookedAt) : NaN
  const start = Number.isFinite(booked) && booked <= now && booked < end ? booked : end - VOID_HOURS[mode] * 3_600_000
  return Math.min(1, Math.max(0, (now - start) / Math.max(1, end - start)))
}

/** "Void 23 h 30 m" for the header's second pill (F54). */
export function voidPillWords(voidableUntil: string, now: number): string {
  const minutes = Math.max(0, Math.floor((Date.parse(voidableUntil) - now) / 60_000))
  const h = Math.floor(minutes / 60)
  return h ? `Void ${h} h ${minutes % 60} m` : `Void ${minutes} m`
}

/** Auto within limits is booking (F54 fifth state): CONFIRMING with Auto's confirmedBy. */
export const autoBooking = (plan: Pick<FbaPlanView, 'status' | 'confirmedBy'>): boolean =>
  plan.status === 'CONFIRMING' && !!plan.confirmedBy?.startsWith('auto:')

/** A person stopped the run after Amazon had the placement: what stands, and the € the Book ask names. */
export function stoppedBooking(plan: FbaPlanView): { title: string; text: string; book: { label: string; title: string } } | null {
  if (!fbaAutoStopped(plan)) return null
  const option = plan.options?.placements.find((p) => p.placementOptionId === plan.choice?.placementOptionId)
  const chosen = (plan.choice?.shipments ?? []).map((pick) => option?.shipments.find((x) => x.shipmentId === pick.shipmentId)?.transport.find((t) => t.transportationOptionId === pick.transportationOptionId) ?? null)
  const quotes = chosen.map((t) => t?.quote?.cost ?? null)
  const carrier = [...new Set(chosen.map((t) => t?.carrierName || t?.carrierCode).filter((n): n is string => !!n))].join(' + ') || 'the carrier'
  const known = quotes.length > 0 && quotes.every((q) => q && q.currency === quotes[0]!.currency)
  const price = known ? moneyWords(quotes.reduce((n, q) => n + cents(q!.amount), 0) / 100, quotes[0]!.currency) : null
  const said = (plan.message ?? '').slice(FBA_AUTO_STOPPED.length).replace(/^:\s*/, '')
  return {
    title: FBA_AUTO_STOPPED,
    text: said ? `${said}.` : 'No carrier is booked.',
    book: { label: price ? `Book ${carrier} · ${price}` : `Book ${carrier}`, title: price ? `Book ${carrier} for ${price}?` : `Book ${carrier}?` },
  }
}
