/**
 * Outbound › FBA — the send window's step 7, Ship & track (FBA v3 FW-34, boards F56 FbaSendShipTrack + F56 phone). Pure
 * and tested.
 *
 *   partnered  Amazon's carrier gives the tracking per box: nobody types it (FB-1 fixed the server; the old window still
 *              asked for it). A person still confirms that the boxes left: the confirm moves our stock, and the Owner's rule
 *              is that Amazon's status never does (fba-status-poll.job.ts).
 *   own        one tracking number per box, pasted or scanned here; Confirm waits until every box has one.
 *   states     a shipment says Amazon's own word (In transit, Delivered, …) once it left; before that a box says only
 *              whether it has a number. Carrier events per box are not in the read (NEED F), so no box says more than that.
 *   hold       one hold per plan on the units not shipped yet; it ends when the shipment is confirmed (the units leave).
 */
import { fbaIsPartnered, type FbaPlanView, type FbaShipmentView } from '@nexus/shared/fba-send'

import { dayText, pickupText } from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import { shortDay } from '../fbaBoardModel'
import { isAmazonCancelled } from '../fbaShipments'
import { dayRangeWords } from './sendTransportModel'

const TIME_ZONE = 'Europe/Rome'
const HOLD_DAYS = 45
const DAY = 86_400_000
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
const time = (at: number, timeZone: string) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone }).format(at)

export const SHIP_COPY = {
  printBoxes: 'Print box labels',
  scan: 'Scan tracking',
  paste: 'Paste or scan',
  partneredNothing: 'Partnered: nothing to confirm or type',
  partneredType: 'Partnered: tracking comes from Amazon, nobody types it',
  /** The server's own sentence (ship.service.ts): without boxes it refuses the confirm. */
  noBoxes: 'Amazon has not given this shipment\'s boxes yet: wait for the labels.',
} as const

export type ShipTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'
export interface ShipBoxRow {
  boxId: string
  /** The box's number over the whole plan, as the Boxes section and the labels count it. */
  n: number
  tracking: string | null
  state: { words: string; tone: ShipTone }
}
export interface ShipCard {
  id: string
  shipment: FbaShipmentView
  partnered: boolean
  /** "MXP5 · FBA15K2XQ7RM · UPS partnered · 8 boxes". */
  title: string
  fc: string
  state: { words: string; tone: ShipTone }
  tracked: number
  total: number
  trackedWords: string
  /** Own carrier: Amazon's delivery window, and the boxes that still need a number (the phone's line). */
  note: string | null
  missing: string | null
  /** Why its confirm is held: boxes without a number, or no boxes from Amazon yet. */
  held: string | null
  hold: { used: number; rest: number; before: string; left: string; after: string; tone: 'seq-3' | 'bad' } | null
  trackingColumn: string
  rows: ShipBoxRow[]
  open: boolean
  ahead: boolean
}

const AMAZON_WORDS: Readonly<Record<string, { words: string; tone: ShipTone }>> = {
  SHIPPED: { words: 'Shipped', tone: 'info' },
  IN_TRANSIT: { words: 'In transit', tone: 'info' },
  DELIVERED: { words: 'Delivered', tone: 'info' },
  CHECKED_IN: { words: 'Checked in', tone: 'info' },
  RECEIVING: { words: 'Receiving', tone: 'info' },
  CLOSED: { words: 'Closed', tone: 'success' },
  ERROR: { words: 'Error at Amazon', tone: 'danger' },
}

/** A typed or scanned number as the server keeps it: no spaces at the ends; an empty one is none. */
const typedOf = (typed: Readonly<Record<string, string>>, boxId: string) => (typed[boxId] ?? '').trim() || null

/** "6", "6 and 7", "6, 7 and 8"; past five: "5 boxes". */
function boxNumbers(ns: readonly number[]): string {
  if (ns.length > 5) return `${ns.length} boxes need tracking`
  const list = ns.length > 1 ? `${ns.slice(0, -1).join(', ')} and ${ns[ns.length - 1]}` : String(ns[0])
  return `${ns.length === 1 ? 'Box' : 'Boxes'} ${list} ${ns.length === 1 ? 'needs' : 'need'} tracking`
}

/** The shipments of the step, the one Amazon is ahead on first, then the ones still here, then the ones that left. */
export function shipCards(plan: FbaPlanView, typed: Readonly<Record<string, Readonly<Record<string, string>>>>, now: number, timeZone = TIME_ZONE): ShipCard[] {
  let n = 0
  const from = plan.from?.code || plan.from?.name || 'the warehouse'
  const cards = plan.shipments.map((s): ShipCard | null => {
    const first = n
    n += s.boxes.length
    if (isAmazonCancelled(s)) return null
    const partnered = fbaIsPartnered(s.transport)
    const carrier = s.transport?.own?.carrierName ?? s.transport?.carrierName ?? s.transport?.carrierCode ?? null
    const open = !s.shippedAt
    const ahead = plan.amazonAhead?.shipmentId === s.id
    const known = new Map((s.tracking?.boxes ?? []).map((b) => [b.boxId, b.trackingId]))
    const draft = typed[s.id] ?? {}
    const amazon = AMAZON_WORDS[(s.amazonStatus ?? s.status ?? '').toUpperCase()] ?? null
    const left = open ? null : amazon ?? { words: 'Shipped', tone: 'info' as const }
    const rows = s.boxes.map((b, i): ShipBoxRow => {
      const tracking = known.get(b.boxId) ?? (open && !partnered ? typedOf(draft, b.boxId) : null)
      return {
        boxId: b.boxId, n: first + i + 1, tracking,
        state: left ?? (tracking ? { words: 'Has tracking', tone: 'neutral' } : partnered ? { words: 'Waits for Amazon', tone: 'neutral' } : { words: 'No tracking', tone: 'warning' }),
      }
    })
    const tracked = rows.filter((r) => r.tracking).length
    const total = rows.length
    const missing = open && !partnered ? rows.filter((r) => !r.tracking).map((r) => r.n) : []
    const window = !partnered ? s.transport?.deliveryWindow ?? null : null
    const ends = open && plan.holdEndsAt ? Date.parse(plan.holdEndsAt) : null
    const days = ends === null ? null : Math.max(0, Math.round((ends - now) / DAY))
    return {
      id: s.id, shipment: s, partnered, fc: s.destinationFc || s.shipmentConfirmationId, open, ahead,
      title: [s.destinationFc || null, s.shipmentConfirmationId, [carrier, partnered ? 'partnered' : s.transport ? 'own carrier' : null].filter(Boolean).join(' ') || null, plural(total, 'box', 'boxes')].filter(Boolean).join(' · '),
      state: left ?? { words: 'Ready to ship', tone: ahead || missing.length ? 'warning' : 'info' },
      tracked, total,
      trackedWords: `${tracked} of ${total} boxes have tracking${tracked && s.tracking?.source === 'AMAZON' ? ' · nobody typed it' : partnered && !tracked ? ' · Amazon gives it' : ''}`,
      note: [
        s.transport?.own?.pickupOn ? `Your carrier picks up ${dayText(s.transport.own.pickupOn)}.` : s.transport?.pickup ? `Pick-up ${pickupText(s.transport.pickup, timeZone)}.` : null,
        window ? `Amazon's delivery window ${dayRangeWords(window.start, window.end, timeZone)}.` : null,
      ].filter(Boolean).join(' ') || null,
      missing: missing.length ? boxNumbers(missing) : null,
      held: total === 0 ? SHIP_COPY.noBoxes : missing.length ? boxNumbers(missing) : null,
      hold: days === null ? null : days === 0
        ? { used: HOLD_DAYS, rest: 0, before: `The hold on ${plural(s.units, 'unit')} at ${from} ended: they are free again`, left: '', after: '', tone: 'bad' }
        : { used: Math.max(0, HOLD_DAYS - days), rest: Math.min(HOLD_DAYS, days), before: `Hold on ${plural(s.units, 'unit')} at ${from} · `, left: `${days} d`, after: ' left · released when you confirm it shipped', tone: days <= 3 ? 'bad' : 'seq-3' },
      trackingColumn: `${carrier ?? 'Carrier'} tracking${partnered ? ' (from Amazon)' : ''}`,
      rows,
    }
  }).filter((c): c is ShipCard => c !== null)
  const rank = (c: ShipCard) => (c.ahead ? 0 : c.open ? 1 : 2)
  return cards.sort((a, b) => rank(a) - rank(b))
}

/** The shipments whose confirm is shown: every one still here. One that cannot be confirmed yet says why (`held`). */
export const confirmable = (plan: Pick<FbaPlanView, 'status'>, cards: readonly ShipCard[]): ShipCard[] =>
  plan.status === 'READY_TO_SHIP' ? cards.filter((c) => c.open) : []

/** The footer's confirm (F56 "Confirm LEJ1 shipped") for the one shipment still here; with several each card has its own. */
export function confirmShip(plan: Pick<FbaPlanView, 'status'>, cards: readonly ShipCard[]): { card: ShipCard; label: string; held: string | null } | null {
  const open = confirmable(plan, cards)
  return open.length === 1 ? { card: open[0], label: confirmLabel(open[0]), held: open[0].held } : null
}
export const confirmLabel = (card: Pick<ShipCard, 'fc'>): string => `Confirm ${card.fc} shipped`

/** The words beside Print box labels (F56). */
export function footerNote(cards: readonly ShipCard[]): string | null {
  if (!cards.length || !cards.every((c) => c.partnered)) return null
  return cards.some((c) => c.open) ? SHIP_COPY.partneredType : SHIP_COPY.partneredNothing
}

/** "Now · on the way" · "Now · ready to ship · own carrier". */
export function shipTitle(plan: Pick<FbaPlanView, 'status'>, cards: readonly ShipCard[]): string {
  if (plan.status === 'SHIPPED') return 'Now · on the way'
  return cards.length && cards.every((c) => !c.partnered) ? 'Now · ready to ship · own carrier' : 'Now · ready to ship'
}

/** "Amazon's status read 10:30" — right of the title; the poll's own time, never a promise of the next one. */
export function checkedWords(plan: Pick<FbaPlanView, 'shipments'>, now: number, timeZone = TIME_ZONE): string | null {
  const at = plan.shipments.map((s) => (s.amazonStatusAt ? Date.parse(s.amazonStatusAt) : NaN)).filter(Number.isFinite).sort((a, b) => b - a)[0]
  if (at === undefined) return null
  const day = shortDay(at, now, timeZone)
  return `Amazon's status read ${day === shortDay(now, now, timeZone) ? '' : `${day} `}${time(at, timeZone)}`
}

/** What already left (F56's rows under the cards), newest first. */
export function shipEvents(plan: FbaPlanView, now: number, timeZone = TIME_ZONE): Array<{ key: string; at: string; title: string; detail: string }> {
  const from = plan.from?.code || plan.from?.name || 'the warehouse'
  return plan.shipments.filter((s) => s.shippedAt && !isAmazonCancelled(s))
    .sort((a, b) => b.shippedAt!.localeCompare(a.shippedAt!))
    .map((s) => ({
      key: s.id,
      at: `${shortDay(Date.parse(s.shippedAt!), now, timeZone)} ${time(Date.parse(s.shippedAt!), timeZone)}`,
      title: `${s.destinationFc || s.shipmentConfirmationId} marked shipped · ${plural(s.boxes.length, 'box', 'boxes')}`,
      detail: `Own stock moved: ${plural(s.units, 'unit')} left ${from}. The hold became a shipment.`,
    }))
}

/** A scanned number goes to the next box without one; null = every box has one, or the number is already used. */
export function nextScan(card: ShipCard, typed: Readonly<Record<string, string>>, code: string): { typed: Record<string, string>; n: number } | { refused: string } {
  const value = code.trim()
  if (card.rows.some((r) => r.boxId === value)) return { refused: 'That is Amazon\'s box label. Scan the carrier\'s label.' }
  const used = card.rows.find((r) => r.tracking === value)
  if (used) return { refused: `Box ${used.n} already has ${value}` }
  const row = card.rows.find((r) => !r.tracking)
  if (!row) return { refused: 'Every box has tracking' }
  return { typed: { ...typed, [row.boxId]: value }, n: row.n }
}
