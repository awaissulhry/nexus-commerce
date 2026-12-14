/**
 * Outbound › FBA — the plan window's "Now" part (visual pass P2 §A4; board F09FbaPlanWindow + Phone, F08 states).
 * Pure and tested: which Now the plan's step shows, and its words.
 *
 *   pick       WAITING_FOR_CHOICE: one card per placement option. Cards carry the total, € a unit, a badge (Cheapest /
 *              Fewest shipments) and one cost bar. The bars share one scale: the dearest option fills it. Under the bar
 *              come the fees in words and one row per fulfilment centre. The countdown runs to Amazon's expiry.
 *   ready      READY_TO_SHIP: Amazon-ahead flag, the hold bar, boxes tracked, one tile per box (kg of 23, tracking,
 *              longest side of 63.5 cm).
 *   way        SHIPPED: on the way — nothing is "short" yet and no check-in is dated (audit V MUST).
 *   receiving  AT_AMAZON / CLOSED with Amazon's receiving: received vs sent per SKU.
 *   other      every other step: the plan card (banners for Held / Failed stay).
 *
 * Costs come from the server (`plan.costs`, one maths for web, list and Claude); nothing here adds money up.
 */
import { AMAZON_EU_BOX } from '@nexus/shared/stock-cases'
import type { FbaPlacementOption, FbaPlanView, FbaShipmentView } from '@nexus/shared/fba-send'

import { moneyWords } from '../../_lib/money'
import { fbaPlanCard } from '@nexus/shared/fba-plan-card'
import type { MilestoneStep } from '@/design-system/components/MilestoneTracker'

import { defaultPicks, withTransport, type ChoicePicks } from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import { phaseOf, railSteps, shortDay } from './fbaBoardModel'
import { isAmazonCancelled } from './fbaShipments'

export type NowKind = 'pick' | 'ready' | 'way' | 'receiving' | 'other'

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`

export function nowKind(plan: FbaPlanView): NowKind {
  if (plan.status === 'WAITING_FOR_CHOICE') return 'pick'
  if (plan.status === 'READY_TO_SHIP') return 'ready'
  if (plan.status === 'SHIPPED') return 'way'
  if (['AT_AMAZON', 'CLOSED'].includes(plan.status) && plan.receiving && plan.receiving.lines.length > 0) return 'receiving'
  return 'other'
}

const fcsOf = (plan: FbaPlanView) => [...new Set(plan.shipments.map((s) => s.destinationFc).filter((f): f is string => !!f))]

/** "Now · pick where it goes" · "Now · ready to ship · MXP5" · "Now · at Amazon · DTM2" · "Now · on the way · FCO1". */
export function nowTitle(plan: FbaPlanView): string {
  const fcs = fcsOf(plan).join(', ')
  const at = (words: string) => (fcs ? `Now · ${words} · ${fcs}` : `Now · ${words}`)
  switch (plan.status) {
    case 'WAITING_FOR_CHOICE': return 'Now · pick where it goes'
    case 'READY_TO_SHIP': return at('ready to ship')
    case 'SHIPPED': return at('on the way')
    case 'AT_AMAZON': return at('at Amazon')
    case 'CLOSED': return at('closed')
    default: return 'Now'
  }
}

/** The header's line under the name (board F09): "IT-MAIN → Amazon IT · 4 SKUs · 214 units · 9 boxes". */
export function windowLine(plan: FbaPlanView): string {
  const boxes = plan.shipments.reduce((n, s) => n + s.boxes.length, 0)
  const fcs = fcsOf(plan)
  return [
    `${plan.from?.code || plan.from?.name || '—'} → Amazon ${plan.market ?? '—'}`,
    plan.status === 'READY_TO_SHIP' || plan.status === 'SHIPPED' || plan.status === 'AT_AMAZON' || plan.status === 'CLOSED' ? (fcs.join(', ') || null) : null,
    plan.status === 'READY_TO_SHIP' || plan.status === 'AT_AMAZON' ? (boxes ? plural(boxes, 'box', 'boxes') : null) : plural(plan.skus, 'SKU'),
    plural(plan.units, 'unit'),
    plan.status === 'WAITING_FOR_CHOICE' && boxes ? plural(boxes, 'box', 'boxes') : null,
  ].filter(Boolean).join(' · ')
}

/* ── pick: the placement options ──────────────────────────────────────────────────────────────── */

export interface OptionRow { fc: string; words: string; amount: string }
export interface OptionCard {
  id: string
  /** "Option A". */
  name: string
  badge: { words: string; tone: 'success' | 'info' } | null
  total: string
  perUnit: string | null
  /** "2 shipments · MXP5 + FCO1". */
  where: string
  /** The bar's parts, money (null = not known: the bar leaves it out). */
  parts: { carrier: number; placement: number; packing: number }
  totalValue: number | null
  /** "Placement €0.00 · carrier €172.20 · packing €12.00". */
  fees: string
  rows: OptionRow[]
  /** "Pick option A · €184.20". */
  pickLabel: string
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'

export function optionCards(plan: FbaPlanView): OptionCard[] {
  const offered = (plan.options?.placements ?? []).filter((p) => p.status !== 'EXPIRED')
  const costs = plan.costs
  const cur = costs?.currency ?? 'EUR'
  const money = (n: number | null | undefined) => signedMoney(n, cur)
  return offered.map((option, i) => {
    const c = costs?.options.find((o) => o.placementOptionId === option.placementOptionId) ?? null
    const letter = LETTERS[i] ?? String(i + 1)
    const fcs = option.shipments.map((s) => s.destinationFc ?? '—')
    const placement = c && c.placementFees !== null ? c.placementFees - (c.placementDiscounts ?? 0) : null
    const packing = costs?.packing ?? null
    const rows: OptionRow[] = option.shipments.map((s) => {
      const quoted = s.transport.filter((t) => t.quote).sort((a, b) => a.quote!.cost.amount - b.quote!.cost.amount)
      const best = quoted[0] ?? s.transport[0] ?? null
      const carrier = best ? best.carrierName ?? best.carrierCode ?? (best.shippingSolution === 'USE_YOUR_OWN_CARRIER' ? 'Own carrier' : 'Carrier') : 'No carrier yet'
      return { fc: s.destinationFc ?? '—', words: carrier, amount: best?.quote ? moneyWords(best.quote.cost.amount, best.quote.cost.currency || cur) : '—' }
    })
    const total = c?.total ?? null
    return {
      id: option.placementOptionId,
      name: `Option ${letter}`,
      badge: c?.cheapest ? { words: 'Cheapest', tone: 'success' } : c?.fewestShipments ? { words: 'Fewest shipments', tone: 'info' } : null,
      total: money(total),
      perUnit: c?.perUnit != null ? `${money(c.perUnit)} a unit` : null,
      where: `${plural(option.shipments.length, 'shipment')} · ${fcs.join(' + ')}`,
      parts: { carrier: c?.carrierCheapest ?? 0, placement: Math.max(0, placement ?? 0), packing: packing ?? 0 },
      totalValue: total,
      fees: [`Placement ${money(placement)}`, `carrier ${money(c?.carrierCheapest)}`, packing !== null ? `packing ${money(packing)}` : null].filter(Boolean).join(' · '),
      rows,
      pickLabel: total !== null ? `Pick option ${letter} · ${money(total)}` : `Pick option ${letter}`,
    }
  })
}

/** Money with a real minus ("− €4.80", U+2212), as every other difference on the page. */
export function signedMoney(n: number | null | undefined, currency: string): string {
  const words = moneyWords(n ?? null, currency)
  return words.startsWith('-') ? `− ${words.slice(1)}` : words
}

/**
 * The carriers a pick starts with: per shipment the cheapest QUOTED one — the carrier the option's total counts
 * (`costs.carrierCheapest`) — else the first own-carrier option, and the earliest window when it needs one. So
 * "Pick option B · €37.80" buys what it says (audit V MUST: the default was "Own carrier" under a partnered price).
 */
export function cheapestPicks(option: FbaPlacementOption): ChoicePicks {
  let picks = defaultPicks(option)
  for (const shipment of option.shipments) {
    const quoted = shipment.transport.filter((t) => t.quote).sort((a, b) => a.quote!.cost.amount - b.quote!.cost.amount)
    if (quoted[0]) picks = withTransport(picks, option, shipment.shipmentId, quoted[0].transportationOptionId)
  }
  return picks
}

/** The pick button: with the card's price only while the carriers are the ones that price counts; else no price. */
export function pickButtonLabel(plan: FbaPlanView, option: FbaPlacementOption, picks: ChoicePicks): string {
  const card = optionCards(plan).find((c) => c.id === option.placementOptionId)
  if (!card) return 'Confirm with Amazon'
  const counted = cheapestPicks(option)
  const same = option.shipments.every((s) => picks[s.shipmentId]?.transportationOptionId === counted[s.shipmentId]?.transportationOptionId)
  return same ? card.pickLabel : `Pick ${card.name.replace(/^Option/, 'option')}`
}

/** The shared scale: the dearest option fills its bar. */
export const optionsMax = (cards: readonly OptionCard[]): number =>
  Math.max(1, ...cards.map((c) => c.parts.carrier + c.parts.placement + c.parts.packing))

/** The words under the cards: where the fees come from and what a pick starts. */
export function pickNote(plan: FbaPlanView, readAt: string | null, when: (iso: string) => string): string {
  const cur = plan.costs?.currency ?? 'EUR'
  // Mid-sentence: "read yesterday 08:17", not "read Yesterday".
  const read = readAt ? `Amazon's fees in ${cur}, read ${when(readAt).replace(/^(Today|Yesterday|Tomorrow)\b/, (w) => w.toLowerCase())}. ` : ''
  return `${read}Picking one confirms it at Amazon and holds ${plural(plan.units, 'unit')} at ${plan.from?.code || plan.from?.name || 'the warehouse'}. The other options lapse.`
}

/* ── ready: the boxes ─────────────────────────────────────────────────────────────────────────── */

export interface BoxTile {
  id: string
  name: string
  tracked: boolean
  trackingId: string | null
  kg: number | null
  /** "21.4 of 23 kg". */
  kgWords: string
  kgTone: 'good' | 'warn' | 'bad'
  /** "1Z 8A4… · longest side 58 cm (limit 63.5)". */
  line: string
  tooLong: boolean
}

const KG_WARN = 21

export function boxTiles(shipment: FbaShipmentView): BoxTile[] {
  const tracking = new Map((shipment.tracking?.boxes ?? []).map((b) => [b.boxId, b.trackingId]))
  return shipment.boxes.map((box, i) => {
    const kg = box.weightKg ?? null
    const longest = Math.max(box.lengthCm ?? 0, box.widthCm ?? 0, box.heightCm ?? 0) || null
    const trackingId = tracking.get(box.boxId) ?? null
    return {
      id: box.boxId,
      name: `Box ${i + 1}`,
      tracked: !!trackingId,
      trackingId,
      kg,
      kgWords: kg === null ? `Weight not set (limit ${AMAZON_EU_BOX.maxKg} kg)` : `${kg.toLocaleString('en-GB', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} of ${AMAZON_EU_BOX.maxKg} kg`,
      kgTone: kg === null ? 'warn' : kg > AMAZON_EU_BOX.maxKg ? 'bad' : kg > KG_WARN ? 'warn' : 'good',
      line: [trackingId ?? 'add tracking', longest ? `longest side ${longest} cm (limit ${AMAZON_EU_BOX.maxSideCm})` : null].filter(Boolean).join(' · '),
      tooLong: longest !== null && longest > AMAZON_EU_BOX.maxSideCm,
    }
  })
}

/** The shipments the Now part shows: the ones not shipped yet, Amazon-ahead's first (all of them when every one left). */
export function nowShipments(plan: FbaPlanView): FbaShipmentView[] {
  const ahead = plan.amazonAhead?.shipmentId
  const open = plan.shipments.filter((s) => !s.shippedAt && s.status !== 'CANCELLED')
  const list = open.length ? open : plan.shipments
  return [...list].sort((a, b) => (a.id === ahead ? -1 : b.id === ahead ? 1 : 0))
}

/** "Shipment FBA15K2XQ7RM · UPS pick-up 16–19 Dec" (right of the Now title). */
export function shipmentWords(s: FbaShipmentView, day: (iso: string) => string): string {
  const carrier = s.transport?.carrierName ?? s.transport?.carrierCode ?? null
  const window = s.transport?.deliveryWindow ? `${day(s.transport.deliveryWindow.start)}–${day(s.transport.deliveryWindow.end)}` : null
  return [s.shipmentConfirmationId ? `Shipment ${s.shipmentConfirmationId}` : null, carrier ? `${carrier}${window ? ` pick-up ${window}` : ''}` : null].filter(Boolean).join(' · ')
}

/* ── receiving: received vs sent ──────────────────────────────────────────────────────────────── */

export interface ReceivedRow { id: string; sku: string; sent: number; received: number; diff: string; tone: 'good' | 'short' | 'over' }

export function receivedRows(plan: FbaPlanView): ReceivedRow[] {
  return (plan.receiving?.lines ?? []).map((l) => ({
    id: l.productId,
    sku: l.sku,
    sent: l.sent,
    received: l.received,
    diff: l.diff === 0 ? '0' : l.diff > 0 ? `+ ${l.diff}` : `− ${-l.diff}`,
    tone: l.diff === 0 ? 'good' : l.diff > 0 ? 'over' : 'short',
  }))
}

/** "290 of 320 received · 2 SKUs short (− 32) · 1 SKU over (+ 2)". */
export function receivedSummary(plan: FbaPlanView): { bold: string; after: string } | null {
  const r = plan.receiving
  if (!r) return null
  const short = r.lines.filter((l) => l.diff < 0)
  const over = r.lines.filter((l) => l.diff > 0)
  const parts = [`of ${r.sent.toLocaleString('en-GB')} received`]
  if (short.length) parts.push(`${plural(short.length, 'SKU')} short (− ${r.missing})`)
  if (over.length) parts.push(`${plural(over.length, 'SKU')} over (+ ${r.extra})`)
  return { bold: r.received.toLocaleString('en-GB'), after: ` ${parts.join(' · ')}` }
}

export const RECEIVING_NOTE = 'Amazon counts for up to 25 days after check-in. Short units can be claimed in Amazon’s Reconcile page once receiving closes; we never change FBA numbers here.'

/** Reconcile is offered once Amazon's numbers are final, or while units are missing. */
export const showReconcile = (plan: FbaPlanView): boolean => !!plan.receiving && (plan.receiving.closedShort || plan.receiving.missing > 0)

/** The rail's step index the Now part belongs to (for the window's full rail). */
export const nowPhase = (plan: FbaPlanView): number => phaseOf(plan)

/* ── the window's rail: the board's seven steps, with what happened under each (board F09) ──────── */

export function windowRail(plan: FbaPlanView, opts: { now: number; timeZone?: string }): MilestoneStep[] {
  const day = (iso: string | null | undefined) => (iso ? shortDay(Date.parse(iso), opts.now, opts.timeZone) : null)
  const phase = phaseOf(plan)
  const shipped = plan.shipments.map((s) => s.shippedAt).filter((x): x is string => !!x).sort()[0] ?? null
  const carrier = plan.shipments.map((s) => s.transport?.carrierName).find(Boolean) ?? null
  const checkedIn = checkedInAt(plan)
  const picked = plan.costs && plan.costs.basis !== 'NONE' && plan.costs.total !== null ? `Picked · ${moneyWords(plan.costs.total, plan.costs.currency ?? 'EUR')}` : 'Picked'
  const notes: Array<string | null> = [
    `Made ${day(plan.createdAt)}`,
    phase > 1 ? (plan.options ? `Amazon gave ${plural(plan.options.placements.length, 'option')}` : 'Amazon planned') : null,
    phase > 2 ? picked : phase === 2 ? 'You pick one' : null,
    phase > 3 ? (shipped ? `Packed ${day(shipped)}` : 'Packed') : phase === 3 ? 'Boxes packed' : null,
    phase > 4 || (phase === 4 && shipped) ? [shipped ? `Shipped ${day(shipped)}` : 'Shipped', carrier].filter(Boolean).join(' · ') : null,
    phase >= 5 && checkedIn ? `Checked in ${day(checkedIn)}` : null,
    plan.status === 'CLOSED' && plan.receiving?.syncedAt ? `Closed ${day(plan.receiving.syncedAt)}` : null,
  ]
  // A done step's words take the place of its state word (board F09: "Draft · Made 12 Dec"); the current step keeps
  // its age and says what it waits for.
  return railSteps(plan, opts).map((step, i) => (!notes[i] ? step : step.state === 'done' ? { ...step, date: notes[i]! } : { ...step, note: notes[i]! }))
}

/** When Amazon first counted a unit of the plan (`receivingSince`, the earliest line receipt) — never `amazonStatusAt`,
 *  which the status poll rewrites on every read. Null when nothing was received. */
export function checkedInAt(plan: FbaPlanView): string | null {
  return plan.shipments.map((s) => s.receivingSince ?? null).filter((x): x is string => !!x).sort()[0] ?? null
}

/** Shipments of a still-open or closed plan that Amazon cancelled (honest states, board F08: a Closed plan with one is not
 *  "all closed"). */
export function cancelledShipments(plan: FbaPlanView): FbaShipmentView[] {
  if (plan.status === 'CANCELLED') return []
  return plan.shipments.filter(isAmazonCancelled)
}

/** "Amazon cancelled the BLQ1 shipment (12 units). It is not in the received numbers." — null when none. */
export function cancelledShipmentWords(plan: FbaPlanView): string | null {
  const gone = cancelledShipments(plan)
  if (!gone.length) return null
  const names = gone.map((s) => s.destinationFc || s.shipmentConfirmationId || 'one').join(', ')
  const units = gone.reduce((n, s) => n + s.units, 0)
  return `Amazon cancelled the ${names} ${gone.length === 1 ? 'shipment' : 'shipments'} (${plural(units, 'unit')}). ${gone.length === 1 ? 'It is' : 'They are'} not in the received numbers.`
}

/* ── way: SHIPPED, nothing at Amazon yet ──────────────────────────────────────────────────────── */

/** "Shipped 12 Dec · UPS · 2 boxes. Amazon has not checked anything in yet." */
export function wayWords(plan: FbaPlanView, day: (iso: string) => string): string {
  const shipped = plan.shipments.map((s) => s.shippedAt).filter((x): x is string => !!x).sort()[0] ?? null
  const carrier = plan.shipments.map((s) => s.transport?.carrierName ?? s.transport?.carrierCode).find(Boolean) ?? null
  const boxes = plan.shipments.reduce((n, s) => n + s.boxes.length, 0)
  const head = [shipped ? `Shipped ${day(shipped)}` : 'Shipped', carrier, boxes ? plural(boxes, 'box', 'boxes') : null].filter(Boolean).join(' · ')
  const got = plan.receiving?.received ?? 0
  return got > 0
    ? `${head}. Amazon has counted ${plural(got, 'unit')} of ${plan.receiving!.sent.toLocaleString('en-GB')} so far.`
    : `${head}. Amazon has not checked anything in yet.`
}

/* ── cancelled (board F08 "Cancelled at Amazon"): who cancelled it, and what it did not do ─────────── */

export function cancelledWords(plan: FbaPlanView, opts: { now: number; timeZone?: string }): { title: string; text: string } | null {
  if (plan.status !== 'CANCELLED') return null
  const day = (iso: string | null | undefined) => (iso ? shortDay(Date.parse(iso), opts.now, opts.timeZone) : null)
  const from = plan.from?.code || plan.from?.name || 'the warehouse'
  const byAmazon = fbaPlanCard(plan, opts.now).cancelledBy === 'amazon' // the shared card's rule (one source)
  if (byAmazon) {
    const at = day(plan.shipments.map((s) => s.amazonStatusAt).filter((x): x is string => !!x).sort().pop())
    return {
      title: at ? `Amazon cancelled ${plan.shipments.length === 1 ? 'this shipment' : 'these shipments'} on ${at}` : 'Amazon cancelled this plan',
      text: `Nothing was shipped. The hold on ${plural(plan.units, 'unit')} at ${from} was released.`,
    }
  }
  const at = day(plan.cancelledAt)
  return {
    title: at ? `You cancelled this plan on ${at}` : 'This plan was cancelled',
    text: plan.confirmedAt ? `The hold on ${plural(plan.units, 'unit')} at ${from} was released. Amazon may charge a partnered-carrier cancel outside its void window.` : 'It was cancelled before it was confirmed. Nothing was charged.',
  }
}
