/**
 * Stock › Amazon FBA — the words and rules of its other tabs and of "Ask Amazon now", as pure functions (Node tests).
 *
 *   GET  /api/stock/fba-read      how the 15-minute read stands, and when a person may ask again
 *   GET  /api/stock/fba-compare   FBA vs Nexus: the SKUs that Amazon counts differently from what we sent
 *   GET  /api/stock/fba-centres   where the pieces lie at Amazon, how long, and which of them it cannot sell
 *
 * Everything here is read from Amazon or from our own sends; nothing changes an FBA number.
 */
import { clockWords, dayWords, whenInSentence, type WhenOptions } from '../../_lib/whenWords'
import { COMPARE_STATES, n, plural, type CompareState, type FbaParams } from './fbaModel'

/* ── "Ask Amazon now" ────────────────────────────────────────────────────────────────────────────── */

export interface ReadNow {
  configured: boolean
  on: boolean | null
  running: boolean
  last: { at: string; byPerson: boolean; problem: string | null } | null
  askedAt: string | null
  askAgainAt: string | null
}

/** Why the press waits, or null: it may be pressed. */
export function askHeld(r: ReadNow | null, o: { mayAsk: boolean; sending: boolean }, opts: WhenOptions = {}): string | null {
  if (!o.mayAsk) return 'You need the Adjust inventory permission to ask Amazon now.'
  if (!r) return 'Reading how the last read went…'
  if (!r.configured) return 'No Amazon account is connected that can be read.'
  if (o.sending || r.running) return 'Nexus is asking Amazon right now.'
  if (r.askedAt && r.askAgainAt) return `Amazon was asked at ${clockWords(r.askedAt, opts)}. You can ask again from ${clockWords(r.askAgainAt, opts)}.`
  return null
}

/** The head of the read line once Nexus knows its last read; null = it does not (the line then says the last change). */
export function lastReadWords(r: ReadNow | null, opts: WhenOptions = {}): string | null {
  if (!r) return null
  if (r.running) return 'Asking Amazon for its numbers now…'
  if (!r.last) return null
  const when = whenInSentence(r.last.at, opts)
  if (r.last.problem) return `The last read ${when} brought nothing: ${r.last.problem.replace(/\.$/, '')}`
  return `Read from Amazon ${when}${r.last.byPerson ? ', asked by a person' : ''}`
}

/* ── how a nightly read stands ───────────────────────────────────────────────────────────────────── */

export interface NightRead { on: boolean | null; lastReadAt: string | null; problem: { at: string; words: string } | null; running: boolean }

/** `what`: "Amazon’s own book"; `has`: rows of it are on the page. One sentence, never a wall. */
export function nightWords(r: NightRead, what: string, has: boolean, opts: WhenOptions = {}): string {
  if (r.on === false) return has && r.lastReadAt ? `${what}: as it was ${whenInSentence(r.lastReadAt, opts)}. The nightly read is off on the server.` : `${what} is not read: the nightly read is off on the server.`
  if (r.running) return `${what} is being read now.`
  if (!r.lastReadAt) return r.problem ? `Amazon did not give it ${whenInSentence(r.problem.at, opts)}: ${r.problem.words}` : r.on ? `${what} comes with the first nightly read.` : `${what} was never read.`
  return `${what}, read ${whenInSentence(r.lastReadAt, opts)}${r.problem ? `. A part was missing: ${r.problem.words}` : ''}`
}

/* ── FBA vs Nexus ────────────────────────────────────────────────────────────────────────────────── */

export interface CompareShipment { id: string; planId: string | null; number: string; centre: string; sent: number; expected: number | null; received: number; closed: boolean; claim: { status: string; words: string } | null }
export interface CompareBook { lost: number; found: number; damaged: number; disposed: number; noReason: number }
export interface CompareRow {
  productId: string | null; sku: string; name: string | null; variant: string | null; imageUrl: string | null
  sent: number; expected: number | null; received: number; missing: number; counting: number; more: number
  shipments: CompareShipment[]
  book: CompareBook | null
}
export interface CompareAnswer {
  sends: { days: number; skus: number; shipments: number; notRead: number }
  book: NightRead & { from: string | null; to: string | null }
  counts: Record<CompareState, number>
  rows: CompareRow[]
  total: number; page: number; pageSize: number
}

export const STATE_WORDS: Record<CompareState, string> = { missing: 'Missing', counting: 'Still counting', more: 'More than we sent', book: 'Lost at Amazon' }

/** The read of the tab: only what this tab filters by. */
export function compareUrl(s: Pick<FbaParams, 'q' | 'state' | 'page' | 'pageSize'>): string {
  const p = new URLSearchParams()
  if (s.q) p.set('q', s.q)
  if (s.state) p.set('state', s.state)
  if (s.page > 1) p.set('page', String(s.page))
  p.set('pageSize', String(s.pageSize))
  return `/api/stock/fba-compare?${p.toString()}`
}

/** "Compared: 12 shipments of the last 365 days with 40 SKUs. Amazon has not counted 2 more shipments." */
export function sendsWords(a: CompareAnswer): string {
  const { days, skus, shipments, notRead } = a.sends
  const way = notRead ? ` Amazon has not counted ${plural(notRead, shipments ? 'more shipment' : 'shipment')}.` : ''
  if (!shipments) return `Amazon has received none of our shipments in the last ${days} days.${way}`
  return `Compared: ${plural(shipments, 'shipment')} of the last ${days} days with ${plural(skus, 'SKU')}.${way}`
}

export function bookWords(a: CompareAnswer, opts: WhenOptions = {}): string {
  const { from, to } = a.book
  const span = from && to ? ` It covers ${dayWords(from, opts)} to ${dayWords(to, opts)}.` : ''
  return `${nightWords(a.book, 'Amazon’s own book of lost and found pieces', !!to, opts).replace(/\.$/, '')}.${span}`
}

/** The difference in words, the worst first: "3 missing", "2 still counted", "1 more". */
export function differenceParts(r: Pick<CompareRow, 'missing' | 'counting' | 'more'>): Array<{ words: string; tone: 'danger' | 'info' | 'warning' }> {
  return [
    ...(r.missing ? [{ words: `${n(r.missing)} missing`, tone: 'danger' as const }] : []),
    ...(r.counting ? [{ words: `${n(r.counting)} still counting`, tone: 'info' as const }] : []),
    ...(r.more ? [{ words: `${n(r.more)} more`, tone: 'warning' as const }] : []),
  ]
}

/** "lost 3, found 1" and what else the book says: "damaged 2, −1 without a reason". */
export function bookParts(b: CompareBook | null): string[] {
  if (!b) return []
  return [b.lost ? `lost ${n(b.lost)}` : null, b.found ? `found ${n(b.found)}` : null, b.damaged ? `damaged ${n(b.damaged)}` : null, b.noReason ? `${b.noReason > 0 ? '+' : '−'}${n(Math.abs(b.noReason))} without a reason` : null].filter((x): x is string => !!x)
}
export const bookCell = (b: CompareBook | null): string | null => bookParts(b).join(', ') || null

/** "FBA15A · MXP5 · 7 of 10". */
export const shipmentWords = (s: CompareShipment): string => `${s.number} · ${s.centre || 'centre not named'} · ${n(s.received)} of ${n(s.sent)}`
/** What to do with it: the claim's state, or why nothing is to do yet. */
export const shipmentState = (s: CompareShipment): string => (s.claim ? `Claim: ${s.claim.words.toLowerCase()}` : s.received >= s.sent ? 'more arrived than we sent' : s.closed ? 'Amazon has closed it, no claim made' : 'Amazon still counts')

export function compareEmpty(a: CompareAnswer, s: Pick<FbaParams, 'q' | 'state'>): { title: string; text: string } {
  if (s.q || s.state) return { title: 'No SKU matches', text: 'Clear the filters to see every difference.' }
  return a.sends.shipments ? { title: 'No difference', text: 'Amazon received every piece we sent.' } : { title: 'Nothing to compare', text: 'This list fills when Amazon has received a shipment.' }
}

export function compareCsv(): Array<{ header: string; value: (r: CompareRow) => string | number }> {
  return [
    { header: 'SKU', value: (r) => r.sku }, { header: 'Product', value: (r) => r.name ?? '' }, { header: 'Variant', value: (r) => r.variant ?? '' },
    { header: 'We sent', value: (r) => r.sent }, { header: 'Amazon expected', value: (r) => r.expected ?? '' }, { header: 'Amazon received', value: (r) => r.received },
    { header: 'Missing', value: (r) => r.missing }, { header: 'Still counting', value: (r) => r.counting }, { header: 'More', value: (r) => r.more },
    { header: 'Shipments', value: (r) => r.shipments.map((s) => `${shipmentWords(s)}, ${shipmentState(s)}`).join('; ') },
    { header: 'Amazon’s own book', value: (r) => bookCell(r.book) ?? '' },
  ]
}

/** The chip's options with their counts. */
export const stateOptions = (counts: CompareAnswer['counts'] | null) => [{ value: '', label: 'Every difference' }, ...COMPARE_STATES.map((x) => ({ value: x, label: STATE_WORDS[x], ...(counts ? { count: counts[x] } : {}) }))]

/* ── per centre · aged · unfulfillable ───────────────────────────────────────────────────────────── */

interface Piece { sku: string; productId: string | null; name: string | null; variant: string | null; imageUrl: string | null }
export interface CentresAnswer {
  read: NightRead
  day: string | null
  centres: Array<{ centre: string; skus: number; sellable: number; cannotSell: number; inTransit: number }>
  cannotSell: Array<Piece & { centre: string; condition: string; pieces: number }>
  agedAt: string | null
  aged: Array<Piece & { marketplaceId: string; days181to270: number; days271to365: number; days365plus: number }>
}

/** "120 to sell · 3 cannot be sold · 4 between centres". */
export function centreWords(c: CentresAnswer['centres'][number]): string {
  return [`${n(c.sellable)} to sell`, c.cannotSell ? `${n(c.cannotSell)} cannot be sold` : null, c.inTransit ? `${n(c.inTransit)} between centres` : null].filter(Boolean).join(' · ')
}
/** "181–270 days: 2 · 271–365: 1 · over a year: 3". */
export function agedWords(a: CentresAnswer['aged'][number]): string {
  return [a.days181to270 ? `181–270 days: ${n(a.days181to270)}` : null, a.days271to365 ? `271–365 days: ${n(a.days271to365)}` : null, a.days365plus ? `over a year: ${n(a.days365plus)}` : null].filter(Boolean).join(' · ')
}

export type CentresPart = 'centres' | 'aged' | 'unfulfillable'
/** The line under a tab's heading: how old its list is, or in one sentence why it is empty. */
export function centresNote(a: CentresAnswer, part: CentresPart, opts: WhenOptions = {}): string {
  if (part === 'aged') {
    return a.agedAt ? `Pieces that lie at Amazon for more than 180 days, per market, as Amazon counted them ${whenInSentence(a.agedAt, opts)}. The same pieces can stand under several markets.` : nightWords(a.read, 'How long pieces lie at Amazon', false, opts)
  }
  const what = part === 'centres' ? 'Where our pieces lie at Amazon' : 'What Amazon cannot sell'
  return a.day ? `${what}, at the end of ${dayWords(a.day, opts)}.${a.read.on === false ? ' The nightly read is off on the server.' : ''}` : nightWords(a.read, what, false, opts)
}
