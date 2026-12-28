/**
 * Outbound › Removals, as pure functions (no React: the tests import it in Node). READ ONLY: which removal orders Amazon has, how
 * far each one is, its parcels, and what our own warehouse received of them (GET /api/fulfillment/fba/removals). Nexus never asks
 * Amazon to take pieces out: a removal is made in Seller Central. The one press of the page expects a parcel in Inbound: a draft
 * there, no stock.
 *
 *   ?view=open|done ?q= ?type=RETURN|DISPOSE ?arrive=1 ?page= ?pageSize=   the list (filtered and paged by the server)
 *   ?removal=<id>                                                          the window of one removal
 */
import type { Tone } from '@/design-system/primitives'
import { dayWords, whenInSentence, whenWords, type WhenOptions } from '../../../_lib/whenWords'
import { CARRIER_TRACKING } from '../../../inbound/_arrivals/arrivalsModel'
import type { OrderLineItem } from '../../_lib/orderLineModel'

export const REMOVALS_READ = '/api/fulfillment/fba/removals'
export const REMOVALS_TITLE = 'Removals'
export const REMOVALS_SUBTITLE = 'Pieces that leave Amazon FBA: back to us, or disposed of by Amazon'
export const SELLER_CENTRAL = 'https://sellercentral-europe.amazon.com'
/** The way in: the page has no button that makes one. */
export const MADE_THERE = 'A removal is made in Seller Central: on the FBA inventory page, tick the SKUs and choose “Create removal order”.'

/* ── the address ─────────────────────────────────────────────────────────────────────────────────── */

export type RemovalsView = 'open' | 'done'
export type RemovalType = 'RETURN' | 'DISPOSE'
export const REMOVAL_PAGE_SIZES = [25, 50, 100, 200] as const
export const DEFAULT_PAGE_SIZE = 50
export interface RemovalsParams { view: RemovalsView; q: string; type: RemovalType | null; arrive: boolean; page: number; pageSize: number; removal: string | null }

const whole = (raw: string | null, fallback: number) => { const n = Number(raw); return Number.isInteger(n) && n > 0 ? n : fallback }

export function parseRemovals(search: string): RemovalsParams {
  const p = new URLSearchParams(search)
  const type = (p.get('type') ?? '').toUpperCase()
  const size = whole(p.get('pageSize'), DEFAULT_PAGE_SIZE)
  return {
    view: p.get('view') === 'done' ? 'done' : 'open', q: (p.get('q') ?? '').trim(), type: type === 'RETURN' || type === 'DISPOSE' ? type : null, arrive: p.get('arrive') === '1',
    page: whole(p.get('page'), 1), pageSize: (REMOVAL_PAGE_SIZES as readonly number[]).includes(size) ? size : DEFAULT_PAGE_SIZE, removal: p.get('removal')?.trim() || null,
  }
}

const OWN = ['view', 'q', 'type', 'arrive', 'page', 'pageSize', 'removal'] as const
/** "?…" with the defaults left out; other keys of the address stay. */
export function removalsSearch(s: RemovalsParams, keep = ''): string {
  const p = new URLSearchParams(keep)
  for (const key of OWN) p.delete(key)
  if (s.view === 'done') p.set('view', 'done')
  if (s.q) p.set('q', s.q)
  if (s.type) p.set('type', s.type)
  if (s.arrive) p.set('arrive', '1')
  if (s.page > 1) p.set('page', String(s.page))
  if (s.pageSize !== DEFAULT_PAGE_SIZE) p.set('pageSize', String(s.pageSize))
  if (s.removal) p.set('removal', s.removal)
  const out = p.toString()
  return out ? `?${out}` : ''
}

/** The read of the list: the window is not in it. */
export const listUrl = (s: RemovalsParams) => `${REMOVALS_READ}${removalsSearch({ ...s, removal: null })}`
export const filtersOn = (s: Pick<RemovalsParams, 'q' | 'type' | 'arrive'>): number => (s.q ? 1 : 0) + (s.type ? 1 : 0) + (s.arrive ? 1 : 0)

export const REMOVALS_TABS: ReadonlyArray<{ id: RemovalsView; label: string; key: string }> = [{ id: 'open', label: 'Open', key: '1' }, { id: 'done', label: 'Done', key: '2' }]
export const REMOVALS_KEY_HINTS = [{ keyLabel: '/', label: 'Search' }, { keyLabel: '1–2', label: 'Tabs' }, { keyLabel: '↑ ↓', label: 'Move' }, { keyLabel: 'Enter', label: 'Open the removal' }] as const
export const TYPE_WORDS: Record<RemovalType, string> = { RETURN: 'Back to us', DISPOSE: 'Amazon disposes' }

/* ── the answer (apps/api services/fba-removal/read.service.ts) ──────────────────────────────────── */

export interface RemovalLine {
  sku: string; fnsku: string | null; productId: string | null; productSku: string | null; name: string | null; imageUrl: string | null; variant: string | null
  asked: number; sellable: number; unsellable: number; shipped: number; disposed: number; cancelled: number; inProcess: number
}
export interface RemovalParcel {
  id: string; carrier: string | null; tracking: string | null; shippedAt: string | null; pieces: number
  lines: Array<{ sku: string; condition: 'SELLABLE' | 'UNSELLABLE'; qty: number }>
  arrival: { id: string; status: string; expected: number; received: number } | null
}
export interface Removal {
  id: string; orderId: string; type: RemovalType; status: string; statusWords: string; askedAt: string | null; readAt: string | null; account: string | null
  total: { asked: number; shipped: number; disposed: number; cancelled: number; inProcess: number }
  received: number; lines: RemovalLine[]; parcels: RemovalParcel[]
  /** Only there for who may see fees; null = Amazon named none. */
  fee?: { cents: number; currency: string } | null
}
export interface RemovalsRead {
  on: boolean | null; lastReadAt: string | null; problem: { at: string; words: string } | null; running: boolean
  otherKinds: Array<{ word: string; orders: number }>
}
export interface RemovalsAnswer { read: RemovalsRead; connected: boolean; counts: Record<RemovalsView, number>; rows: Removal[]; total: number; page: number; pageSize: number }

/* ── how the list stands ─────────────────────────────────────────────────────────────────────────── */

/** One sentence: where the list comes from and how old it is. Off, and nothing was ever read: said plainly. */
export function readWords(a: Pick<RemovalsAnswer, 'read' | 'connected'>, opts: WhenOptions = {}): string {
  const { on, lastReadAt, running } = a.read
  if (!a.connected && !lastReadAt) return 'No Amazon account is connected, so there is nothing to read.'
  if (running) return 'Nexus is reading the list from Amazon now.'
  if (on === false) {
    return lastReadAt ? `The nightly read is off: the list is as Amazon gave it ${whenInSentence(lastReadAt, opts)}.` : 'Nexus does not read removals from Amazon: the nightly read is off on the server.'
  }
  if (!lastReadAt) return on ? 'Nexus reads this list from Amazon every night. The first one is not here yet.' : 'This list was never read from Amazon.'
  return `Read from Amazon ${whenInSentence(lastReadAt, opts)}${on ? ' · every night' : ''}.`
}

/** The last try brought nothing, or not everything. */
export function problemWords(read: RemovalsRead, opts: WhenOptions = {}): { title: string; text: string } | null {
  if (!read.problem) return null
  return { title: `Amazon did not give the whole list ${whenInSentence(read.problem.at, opts)}`, text: `${read.lastReadAt ? 'You see what came before. ' : ''}Nexus asks again tonight. Amazon’s answer: ${read.problem.words}` }
}

const n = (v: number) => v.toLocaleString('en-GB')
const plural = (count: number, one: string, many = `${one}s`) => `${n(count)} ${count === 1 ? one : many}`

/** Amazon lists removals of a kind this page has no row for. */
export function otherKindsWords(kinds: RemovalsRead['otherKinds']): string | null {
  if (!kinds.length) return null
  const total = kinds.reduce((sum, k) => sum + k.orders, 0)
  return `Amazon also lists ${plural(total, 'removal')} of another kind (${kinds.map((k) => k.word).join(', ')}). ${total === 1 ? 'It is' : 'They are'} only in Seller Central.`
}

export function emptyWords(a: Pick<RemovalsAnswer, 'read' | 'connected' | 'counts'>, s: RemovalsParams): { title: string; text: string } {
  if (filtersOn(s)) return { title: 'No removal matches', text: 'Clear the filters to see every removal in this tab.' }
  if (!a.read.lastReadAt) return { title: 'No removals to show', text: a.read.on === false || !a.connected ? 'You find them in Seller Central.' : 'They come with the first read from Amazon.' }
  return s.view === 'open' ? { title: 'No open removal', text: 'Amazon has finished every removal.' } : { title: 'Nothing finished yet', text: 'Completed and cancelled removals stand here.' }
}

/* ── a row ───────────────────────────────────────────────────────────────────────────────────────── */

const TONES: Record<string, Tone> = { PENDING: 'warning', SENT: 'neutral', SENDING: 'neutral', IN_PROGRESS: 'info', COMPLETED: 'success', CANCELLED: 'neutral', REJECTED: 'danger', FAILED: 'danger' }
export const statusTone = (status: string): Tone => TONES[status] ?? 'neutral'

/** Amazon's SKU leads; our product's name, photo and size when Nexus knows it. */
export const lineItems = (r: Pick<Removal, 'lines'>): OrderLineItem[] => r.lines.map((l) => ({ sku: l.sku, title: l.name, variant: l.variant, qty: l.asked, image: l.imageUrl }))

/** Parcels on their way back to us that Inbound does not expect. */
export const notExpected = (r: Pick<Removal, 'type' | 'parcels'>): number => (r.type === 'RETURN' ? r.parcels.filter((p) => !p.arrival).length : 0)

/** "2 parcels", and under it what is to do or the carrier. */
export function parcelCell(r: Pick<Removal, 'type' | 'parcels'>): { words: string; sub: string | null; todo: boolean } {
  if (r.type === 'DISPOSE') return { words: '—', sub: null, todo: false }
  if (!r.parcels.length) return { words: 'None yet', sub: null, todo: false }
  const open = notExpected(r)
  const words = plural(r.parcels.length, 'parcel')
  if (open) return { words, sub: r.parcels.length === 1 ? 'not in Inbound' : `${n(open)} not in Inbound`, todo: true }
  return { words, sub: [...new Set(r.parcels.map((p) => p.carrier).filter(Boolean))].join(', ') || 'in Inbound', todo: false }
}

/** "2 of 4": what our warehouse received of what Amazon shipped back; "—" for pieces that do not come back. */
export const receivedWords = (r: Pick<Removal, 'type' | 'received' | 'total'>): string => (r.type === 'DISPOSE' || !r.total.shipped ? '—' : `${n(r.received)} of ${n(r.total.shipped)}`)

/** The carrier's page for a number, when Nexus knows the carrier. "UPS_GROUND" is UPS. */
export function trackingHref(p: Pick<RemovalParcel, 'carrier' | 'tracking'>): string | null {
  if (!p.tracking) return null
  const words = (p.carrier ?? '').toUpperCase().split(/[^A-Z]+/)
  const known = Object.keys(CARRIER_TRACKING).find((code) => words.includes(code))
  return known ? CARRIER_TRACKING[known]!.url(p.tracking) : null
}

/** "3 pieces · shipped Fri 18 Dec". */
export function parcelWords(p: RemovalParcel, opts: WhenOptions = {}): string {
  return [plural(p.pieces, 'piece'), p.shippedAt ? `shipped ${dayWords(p.shippedAt, opts)}` : null].filter(Boolean).join(' · ')
}

/** "BAG-1 × 3 (1 not sellable), CAP-2 × 1": a SKU once, whatever its pieces are like. */
export function parcelSkus(p: Pick<RemovalParcel, 'lines'>): string {
  const skus = new Map<string, { all: number; bad: number }>()
  for (const l of p.lines) {
    const x = skus.get(l.sku) ?? { all: 0, bad: 0 }
    skus.set(l.sku, { all: x.all + l.qty, bad: x.bad + (l.condition === 'UNSELLABLE' ? l.qty : 0) })
  }
  return [...skus].map(([sku, x]) => `${sku} × ${n(x.all)}${x.bad ? ` (${n(x.bad)} not sellable)` : ''}`).join(', ')
}

export const askedWords = (r: Pick<Removal, 'askedAt'>, opts: WhenOptions = {}): string => (r.askedAt ? dayWords(r.askedAt, opts) : 'Day not known')
export const readWordsOf = (r: Pick<Removal, 'readAt'>, opts: WhenOptions = {}): string => (r.readAt ? whenWords(r.readAt, opts) : '—')

/* ── one press: expect a parcel in Inbound ───────────────────────────────────────────────────────── */

export interface ExpectResult { shipmentId: string; made: boolean }
export const readExpect = (body: unknown): ExpectResult | null => {
  const b = body as ExpectResult | null
  return b && typeof b === 'object' && typeof b.shipmentId === 'string' ? { shipmentId: b.shipmentId, made: b.made === true } : null
}

/* ── the CSV: exactly the rows on the page, one line per removal ─────────────────────────────────── */

export function removalsCsv(rows: readonly Removal[], opts: WhenOptions = {}): Array<{ header: string; value: (r: Removal) => string | number }> {
  const several = rows.some((r) => r.account), fees = rows.some((r) => r.fee !== undefined)
  return [
    { header: 'Removal', value: (r) => r.orderId },
    ...(several ? [{ header: 'Account', value: (r: Removal) => r.account ?? '' }] : []),
    { header: 'Asked for on', value: (r) => (r.askedAt ? askedWords(r, opts) : '') },
    { header: 'What', value: (r) => TYPE_WORDS[r.type] },
    { header: 'State', value: (r) => r.statusWords },
    { header: 'SKUs', value: (r) => r.lines.map((l) => `${l.sku} × ${l.asked}`).join(', ') },
    { header: 'Asked', value: (r) => r.total.asked }, { header: 'Shipped', value: (r) => r.total.shipped },
    { header: 'Disposed of', value: (r) => r.total.disposed }, { header: 'Cancelled', value: (r) => r.total.cancelled },
    { header: 'Parcels', value: (r) => r.parcels.map((p) => [p.carrier, p.tracking].filter(Boolean).join(' ') || 'no number').join(', ') },
    { header: 'Received by us', value: (r) => (r.type === 'DISPOSE' ? '' : r.received) },
    ...(fees ? [{ header: 'Fee', value: (r: Removal) => (r.fee ? (r.fee.cents / 100).toFixed(2) : '') }, { header: 'Currency', value: (r: Removal) => r.fee?.currency ?? '' }] : []),
  ]
}
