/**
 * Orders › Buyers — who bought, over all channels, and is it safe to ship to them. Types and words both sides share.
 *
 * One buyer = one e-mail address, or several that a person joined by hand (and can take apart again). Nexus only SUGGESTS that
 * two are the same, with its reason. Amazon never says who its buyers are: they are counted, never listed.
 */
import type { Tone } from './messages.js'

export const BUYER_VIEWS = ['all', 'check', 'tax', 'companies', 'comes_back', 'returns_a_lot', 'blocked'] as const
export type BuyerView = (typeof BUYER_VIEWS)[number]
export const BUYER_VIEW_LABELS: Record<BuyerView, string> = { all: 'All', check: 'Check the buyer', tax: 'Tax data missing', companies: 'Companies', comes_back: 'Comes back', returns_a_lot: 'Returns a lot', blocked: 'Blocked' }
export const BUYER_SORTS = ['work', 'last', 'orders', 'spent', 'name'] as const
export type BuyerSort = (typeof BUYER_SORTS)[number]
export const BUYER_SORT_LABELS: Record<BuyerSort, string> = { work: 'Work first', last: 'Last order', orders: 'Most orders', spent: 'Bought the most', name: 'Name, A to Z' }
/** From here on a buyer "returns a lot". */
export const RETURNS_A_LOT = 3

export type BuyerDecision = 'SAFE' | 'CHECK' | 'BLOCKED'
export interface DecisionView { id: BuyerDecision | 'OLD_MARK'; words: string; tone: Tone }

export interface BuyerRow {
  id: string
  name: string | null
  email: string
  country: string | null
  channels: Array<{ id: string; label: string; count: number }>
  orders: number
  /** Euro cents, over the orders we were paid for. */
  spentCents: number
  returns: number
  firstOrderAt: string | null
  lastOrderAt: string | null
  /** "L", the size they bought most; null = nothing with a size. */
  usualSize: string | null
  tags: string[]
  company: boolean
  /** What an invoice still needs; empty = nothing. */
  taxMissing: Array<'partitaIva' | 'invoiceAddress'>
  /** What a person decided, or has to decide; null = nothing to say. */
  decision: DecisionView | null
  /** Why Nexus finds an order of theirs unusual. */
  why: string[]
  /** The one button of the row. */
  verb: { id: 'tax' | 'decide' | 'write'; label: string }
  /** Other addresses a person joined with this one. */
  joined: number
}
export interface BuyersView {
  readAt: string
  rows: BuyerRow[]
  total: number
  page: number
  pageSize: number
  views: Array<{ id: BuyerView; label: string; count: number }>
  /** Buyers who only bought on Amazon: counted, not listed. */
  onAmazon: number
}
export interface BuyerDetail extends BuyerRow {
  readAt: string
  phone: string | null
  tax: { fiscalKind: string | null; partitaIva: string | null; codiceFiscale: string | null; codiceDestinatario: string | null; pecEmail: string | null }
  /** Newest first, at most 50; `orders` counts all. */
  orderList: Array<{ id: string; number: string; channel: string; channelName: string; boughtAt: string | null; total: { amount: number; currency: string }; words: string; tone: Tone; invoice: string | null }>
  /** null = this person may not read the chats. */
  chats: Array<{ id: string; channel: string; words: string; tone: Tone; lastAt: string }> | null
  addresses: Array<{ lines: string[]; country: string | null; orders: number; lastAt: string }>
  notes: Array<{ id: string; text: string; pinned: boolean; by: string | null; at: string }>
  joinedWith: Array<{ id: string; name: string | null; email: string; at: string | null; by: string | null }>
  /** Maybe the same person: a person decides. */
  maybeSame: Array<{ id: string; name: string | null; email: string; why: string }>
}
