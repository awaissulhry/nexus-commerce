/**
 * Orders — what the pages Needs you, All orders, Buyers and the order window read from the API (services/orders/*). Types and
 * the few words both sides share; the reasons and their buttons live in order-needs.ts.
 */
import type { Need, NeedKind, OrderState } from './order-needs.js'
import type { Tone } from './messages.js'

export interface OrderLine { id: string; sku: string; productId: string | null; name: string; size: string | null; colour: string | null; quantity: number; image: string | null }
export interface ShipByView { at: string; /** "today 17:00", "2 days late". */ words: string; tone: Tone }
/** One order in a list. Money of the shop (cost, profit) is never here: `MoneyRow` holds it, for those who may see it. */
export interface OrderRow {
  id: string
  number: string
  channel: string
  channelName: string
  /** "IT", "UK"; null = the channel names none (eBay). */
  market: string | null
  /** Where the parcel goes. */
  country: string | null
  buyer: string | null
  /** Bought at; null = the channel did not say. */
  boughtAt: string | null
  shipBy: ShipByView | null
  state: OrderState
  stateWords: string
  stateTone: Tone
  ships: 'US' | 'AMAZON'
  /** The first lines; `moreLines` = how many are not here. */
  lines: OrderLine[]
  moreLines: number
  pieces: number
  total: { amount: number; currency: string }
  tags: Array<{ id: string; name: string; colour: string | null }>
  /** The reason it needs somebody; null = nothing stops it. */
  need: Need | null
  /** Its other reasons, for the small "+2". */
  also: NeedKind[]
}

export interface TopBar {
  /** Parcels that must leave today, late ones with them. */
  today: number
  late: number
  /** Orders in the ship queue whose goods are here: they can get a label now. null = the stock could not be read. */
  canGo: { count: number; orderIds: string[] } | null
}
export interface NeedsYouView {
  readAt: string
  /** Orders that wait for a person: the number in the menu. */
  count: number
  /** Orders that wait for the buyer, the channel or a time. */
  others: number
  chips: Array<{ id: string; label: string; count: number }>
  rows: OrderRow[]
  /** More rows than one answer holds. */
  more: number
  top: TopBar
  /** What could not be read now, in words ("stock"); empty = everything. */
  notRead: string[]
}
