/**
 * Outbound › Shipments on a phone (≤ 760 px, board O18LabelToBuyPhone) — the cards' pure logic:
 *
 *   cardCarrierLine   the card's grey line: "Sendcloud · GLS Business Parcel 0-2 kg · <tracking> · rate €6.20"
 *   cardAction        the card's one button: Buy label · € / Enter tracking / Mark shipped once a manual parcel has its number
 *                     (Label to buy), Mark shipped (Label printed), Open (every other tab)
 *   cardsShown        the first 5 cards, then "Show n more"
 *   phoneBulkTabs     the tabs whose ticked cards have a bulk button (Select is drawn only there)
 *   tickedWords       the select-all box ticks the cards on the screen; the words beside it say how to take the others too
 *   CARD_SORT_CHOICES the cards' own sort control (board: "Newest first / Oldest first"); cardSortOf / shipSortOf map it
 *                     to and from the page's one sort (`?sort=`), so the server's order stays the only order
 */
import type { CardSort } from '@/design-system/grid/card-list'
import { moneyWords } from '../../../_lib/money'
import { lineTitle, type OrderLineItem } from '../../_lib/orderLineModel'
import { type RateRead, type ShipRow, type ShipRowView, type ShipSort, type ShipTab } from './shipmentsModel'

/**
 * A phone card's item line (boards O18LabelToBuyPhone, O34EndOfDayPhone): title "XAVIA Summer Gloves · Red · S", sub
 * "XAVIA-GLV-RED-S" + "× 1" (+ " · +n more" for the other lines). null for no line.
 */
export function cardLineWords(lines: readonly OrderLineItem[]): { title: string; sku: string; qty: string; more: number; image: string | null } | null {
  const first = lines[0]
  if (!first) return null
  const variant = first.variant?.trim()
  return { title: [lineTitle(first), variant].filter(Boolean).join(' · '), sku: first.sku, qty: `× ${first.qty}`, more: lines.length - 1, image: first.image ?? null }
}

/** The board shows five cards, then "Show n more". */
export const PHONE_FIRST = 5

/**
 * The card's grey line (board `carrierLine`): carrier · service · the parcel's tracking number when it has one (never the
 * sheet's "—" or "No label"), and on Label to buy the rate read for it.
 */
export function cardCarrierLine(view: Pick<ShipRowView, 'carrier' | 'service'>, tracking: string | null | undefined, tab: ShipTab, rate?: RateRead): string {
  const parts = [view.carrier, view.service].filter(Boolean)
  if (tracking) parts.push(tracking)
  if (tab === 'label_to_buy' && rate?.state === 'read') parts.push(`rate ${moneyWords(rate.rate.priceEur)}`)
  return parts.join(' · ')
}

export type CardAction = 'buy' | 'track' | 'ship' | 'open' | null

/** A manual parcel with its number typed (stored, or saved a moment ago) needs no label: it only has to leave. */
export const hasTypedTracking = (row: Pick<ShipRow, 'trackingNumber'>, savedNow: boolean): boolean => savedNow || !!row.trackingNumber?.trim()

/** The card's button (board `aBuy` · `aTrack` · `aShip` · `aOther`). */
export function cardAction(row: Pick<ShipRow, 'carrierCode' | 'orderId' | 'trackingNumber'>, tab: ShipTab, tracked: boolean): CardAction {
  if (tab === 'label_to_buy') return row.carrierCode === 'MANUAL' ? (hasTypedTracking(row, tracked) ? 'ship' : 'track') : 'buy'
  if (tab === 'label_printed') return 'ship'
  return row.orderId ? 'open' : null
}

/** How many of the loaded cards show, and the "Show n more" words (null when every card shows). */
export function cardsShown(loaded: number, all: boolean): { take: number; more: string | null } {
  if (all || loaded <= PHONE_FIRST) return { take: loaded, more: null }
  return { take: PHONE_FIRST, more: `Show ${loaded - PHONE_FIRST} more` }
}

/**
 * The words beside the select-all box. It ticks only the cards on the screen (25 December 2026, as the box in a desktop head does):
 * a label is bought for a card that a person saw. With all of them ticked and more behind "Show n more", the words say so.
 */
export const tickedWords = (ticked: number, onScreen: number, loaded: number): string =>
  `${ticked} selected${ticked > 0 && ticked >= onScreen && loaded > onScreen ? '. Show more to take more' : ''}`

/** Ticked cards have a bulk button on these tabs; In transit and Delivered have none, so no Select there. */
export const phoneBulkTabs = (tab: ShipTab): boolean => tab !== 'in_transit' && tab !== 'delivered'

/**
 * The cards' sort control (board O18LabelToBuyPhone): exactly "Newest first / Oldest first". The value names the sheet's
 * created column (`date`); the order itself is the server's (`?sort=`), the same one the desktop Filters' Sort sets.
 */
const NEWEST: CardSort = { colId: 'date', dir: 'desc' }
const OLDEST: CardSort = { colId: 'date', dir: 'asc' }
export const CARD_SORT_CHOICES: ReadonlyArray<{ sort: CardSort; label: string }> = [
  { sort: NEWEST, label: 'Newest first' },
  { sort: OLDEST, label: 'Oldest first' },
]
export const cardSortOf = (sort: ShipSort): CardSort => (sort === 'oldest' ? OLDEST : NEWEST)
export const shipSortOf = (sort: CardSort | null): ShipSort => (sort?.colId === 'date' && sort.dir === 'asc' ? 'oldest' : 'newest')
