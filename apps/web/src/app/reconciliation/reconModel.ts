/**
 * Reconciliation — what a channel holds beside what Nexus knows: states, matches, numbers and answers in words, and what stands in
 * the address. Pure. The codes are the server's (`services/listing-reconciliation.service.ts`).
 */
import { COUNTRY_NAMES } from '../_shared/app-nav'
import { channelWord, reasonWords } from './reconWords'

export type ReconChannel = 'AMAZON' | 'EBAY'
export type ReconState = 'PENDING' | 'CONFIRMED' | 'CONFLICT' | 'IGNORE' | 'CREATE_NEW'
type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

export const CHANNELS: readonly ReconChannel[] = ['AMAZON', 'EBAY']
export const MARKETS = ['IT', 'DE', 'FR', 'ES', 'UK'] as const
export const ALL = 'ALL'
export const PAGE = 100
export const PAGE_SIZES: readonly number[] = [25, 50, 100, 200]
export const marketName = (market: string): string => (market === ALL ? 'All markets' : COUNTRY_NAMES[market] ?? market)
export const placeName = (channel: string, market: string): string => (market === ALL ? channelWord(channel) : `${channelWord(channel)} ${marketName(market)}`)

/** In the order of the work. `empty`: what an empty list of this state says. */
export const STATES: ReadonlyArray<{ id: ReconState; label: string; tone: Tone; empty: string }> = [
  { id: 'PENDING', label: 'To check', tone: 'info', empty: 'Nothing waits for you here' },
  { id: 'CONFIRMED', label: 'Confirmed', tone: 'success', empty: 'Nothing is confirmed yet' },
  { id: 'CONFLICT', label: 'Not right', tone: 'danger', empty: 'Nothing is marked as not right' },
  { id: 'IGNORE', label: 'Ignored', tone: 'neutral', empty: 'Nothing is ignored' },
  { id: 'CREATE_NEW', label: 'New product', tone: 'warning', empty: 'Nothing waits for a new product' },
]
export const stateOf = (id: string) => STATES.find((one) => one.id === id) ?? { id, label: id, tone: 'neutral' as Tone, empty: 'Nothing here' }

// ── The rows ──
export interface ReconRow {
  id: string
  channel: string
  marketplace: string
  externalSku: string
  externalListingId: string | null
  parentAsin: string | null
  title: string | null
  channelPrice: number | string | null
  channelQuantity: number | null
  matchedProductId: string | null
  matchMethod: string | null
  matchConfidence: number | null
  reconciliationStatus: string
  matchedProduct: { id: string; sku: string; name: string } | null
  matchedVariation: { id: string; sku: string; variationAttributes: Record<string, string> | null } | null
  isVariationChild: boolean
}
export interface ReconPage { rows: ReconRow[]; total: number; page: number; pageSize: number; totalPages: number; /** Every page, not only this one. */ highConfidence?: number }

/** How Nexus found the product, and how sure it is: "Same SKU · 100 %". */
export function matchWords(method: string | null, confidence: number | null): { label: string; tone: Tone } {
  if (!method || method === 'UNMATCHED') return { label: 'No product found', tone: 'danger' }
  const how = ({ SKU: 'Same SKU', PARENT_SKU: 'Same SKU, whole product', ASIN: 'Same ASIN', GTIN: 'Same bar code', MANUAL: 'Linked by hand' } as Record<string, string>)[method] ?? method
  const percent = Math.round((confidence ?? 0) * 100)
  return { label: `${how} · ${percent} %`, tone: percent >= 95 ? 'success' : 'warning' }
}
/** The size in words: "Colore: Nero · Taglia: M"; without attributes the SKU. */
export function sizeWords(row: Pick<ReconRow, 'matchedVariation' | 'matchedProduct'>): string {
  const attributes = Object.entries(row.matchedVariation?.variationAttributes ?? {})
  return attributes.length ? attributes.map(([name, value]) => `${name}: ${value}`).join(' · ') : row.matchedProduct?.sku ?? ''
}
/** The price in the money of the market: the United Kingdom counts in pounds (until 25 December 2026 it said €). */
export function priceWords(row: Pick<ReconRow, 'channelPrice' | 'marketplace'>): string {
  if (row.channelPrice === null || row.channelPrice === '' || !Number.isFinite(Number(row.channelPrice))) return 'Not known'
  const currency = ['UK', 'GB'].includes(row.marketplace) ? 'GBP' : row.marketplace === 'US' ? 'USD' : ({ SE: 'SEK', PL: 'PLN', CH: 'CHF' } as Record<string, string>)[row.marketplace] ?? 'EUR'
  return new Intl.NumberFormat('en-IE', { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).format(Number(row.channelPrice))
}
/** Only a waiting row with a product and an id of the channel can be confirmed. Null: it can. */
export function confirmHeld(row: ReconRow): string | null {
  if (!row.matchedProductId) return 'It has no product yet. Link it first.'
  return row.externalListingId ? null : 'The channel sent no listing number for it.'
}

// ── The numbers ──
export interface ReconStats { byStatus: Record<string, number>; byMarket?: Record<string, Record<string, number>>; total: number }
/** One market, or all, from the ONE answer for all markets: the chips of the states and of the markets never disagree. */
export function countsOf(stats: ReconStats | null, market: string): { of: (state: string) => number | null; total: number | null } {
  if (!stats) return { of: () => null, total: null }
  const own = market === ALL ? stats.byStatus : stats.byMarket?.[market] ?? {}
  return { of: (state) => own[state] ?? 0, total: Object.values(own).reduce((sum, n) => sum + n, 0) }
}
/** All, the five markets, and any other market the channel had rows for. The number: rows of the state on the screen. */
export function marketChips(stats: ReconStats | null, state: string): Array<{ market: string; count: number | null }> {
  const others = Object.keys(stats?.byMarket ?? {}).filter((market) => !(MARKETS as readonly string[]).includes(market)).sort()
  return [ALL, ...MARKETS, ...others].map((market) => ({ market, count: countsOf(stats, market).of(state) }))
}

/** All states of a market in one line, for the hint of its chip: "Germany: 12 to check, 100 confirmed, 2 not right". */
export function marketHint(stats: ReconStats | null, market: string): string | undefined {
  const counts = countsOf(stats, market)
  if (counts.total === null) return undefined
  const parts = STATES.flatMap(({ id, label }) => (counts.of(id) ? [`${n(counts.of(id)!)} ${label.toLowerCase()}`] : []))
  return `${marketName(market)}: ${parts.join(', ') || 'nothing found yet'}`
}

// ── The answers of a run ──
export interface RunSummary { marketplace: string; totalDiscovered: number; matched: number; unmatched: number; skipped?: number; durationMs?: number; fetchMethod?: string; enriched?: number }
export interface RunAnswer { summary?: RunSummary; allMarkets?: boolean; markets?: RunSummary[]; totalDiscovered?: number; totalMatched?: number; durationMs?: number; errors?: Array<{ marketplace: string; error: string }> }
export interface Said { tone: Tone; title: string; lines: string[] }
const n = (value: number) => value.toLocaleString('en-GB')

/** One market in one line: "Germany: 120 found, 100 with their product. Read one by one. 14 got new facts from Amazon." */
export function marketLine(one: RunSummary): string {
  const name = marketName(one.marketplace)
  if (one.fetchMethod === 'empty' || one.totalDiscovered === 0) return `${name}: no listing there.`
  return [`${name}: ${n(one.totalDiscovered)} found, ${n(one.matched)} with their product.`, one.skipped ? `${n(one.skipped)} were confirmed before.` : '', one.fetchMethod === 'listings-api' ? 'Read one by one: Amazon sent no list.' : '', one.enriched ? `${n(one.enriched)} got new facts from Amazon.` : ''].filter(Boolean).join(' ')
}
export function runSaid(answer: RunAnswer): Said {
  if (!answer.allMarkets) {
    const one = answer.summary
    if (!one) return { tone: 'danger', title: 'Nexus did not say what it found. Try again.', lines: [] }
    return { tone: 'success', title: marketLine(one), lines: one.unmatched ? [`${n(one.unmatched)} have no product yet: link them or ignore them.`] : [] }
  }
  const errors = answer.errors ?? [], minutes = Math.round((answer.durationMs ?? 0) / 60_000)
  return {
    tone: errors.length ? 'warning' : 'success',
    title: `${n(answer.totalDiscovered ?? 0)} listings found in all markets, ${n(answer.totalMatched ?? 0)} with their product.${minutes ? ` It took ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.` : ''}`,
    lines: [...(answer.markets ?? []).map(marketLine), ...errors.map((one) => `${marketName(one.marketplace)} was not read: ${reasonWords(one.error)}`)],
  }
}
/** A market takes about five minutes, all of them about 25: longer than a browser waits. The server goes on; so this is no failure. */
export const wasCut = (status: number, ownWords: boolean): boolean => status === 0 || status === 502 || status === 503 || status === 504 || (status === 500 && !ownWords)
export const CUT: Said = { tone: 'info', title: 'No answer yet. Reading goes on without this page.', lines: ['One market takes about 5 minutes, all of them about 25. Press “Read again” in some minutes to see what came.'] }

// ── The address ──
export type View = 'found' | 'pull' | 'copy'
export interface Address { view: View; channel: ReconChannel; market: string; state: ReconState; page: number; size: number }
export const PATH = '/reconciliation'
/** Old links (`?channel=EBAY&marketplace=DE`) open what they always opened. */
export function readAddress(q: { get: (name: string) => string | null }): Address {
  const channel = q.get('channel')?.toUpperCase(), market = q.get('marketplace')?.toUpperCase(), state = q.get('state')?.toUpperCase(), view = q.get('view'), page = Number(q.get('page')), size = Number(q.get('size'))
  return {
    view: view === 'pull' || view === 'copy' ? view : 'found',
    channel: channel === 'EBAY' ? 'EBAY' : 'AMAZON',
    market: market && /^[A-Z]{2,3}$/.test(market) ? (market === 'GB' ? 'UK' : market) : ALL,
    state: STATES.some((one) => one.id === state) ? (state as ReconState) : 'PENDING',
    page: Number.isInteger(page) && page > 1 ? page : 1,
    size: PAGE_SIZES.includes(size) ? size : PAGE,
  }
}
export function writeAddress(at: Address): string {
  const q = new URLSearchParams()
  if (at.view !== 'found') q.set('view', at.view)
  if (at.channel !== 'AMAZON') q.set('channel', at.channel)
  if (at.market !== ALL) q.set('marketplace', at.market)
  if (at.state !== 'PENDING') q.set('state', at.state)
  if (at.page > 1) q.set('page', String(at.page))
  if (at.size !== PAGE) q.set('size', String(at.size))
  const text = q.toString()
  return text ? `${PATH}?${text}` : PATH
}

// ── The two jobs ──
export interface PullJob { jobId: string; marketplace: string; status: 'running' | 'done' | 'failed'; progress: number; total: number; pulled: number; skipped: number; failed: number; rows?: unknown[]; fatalError?: string }
export interface PullAllJob { jobId: string; markets: string[]; currentMarket: string | null; status: 'running' | 'done' | 'failed'; perMarket: Record<string, PullJob | null>; fatalError?: string }
export interface CopyJob { jobId: string; sourceMarket: string; targetMarkets: string[]; status: 'running' | 'done' | 'failed'; markets: Record<string, { status: 'pending' | 'running' | 'done' | 'failed'; phase: string; translated: number; total: number; errors: string[] }>; fatalError?: string }
/** One market of a job, as the page draws it. `percent` null: no bar. */
export interface JobLine { market: string; words: string; tone: 'quiet' | 'busy' | 'good' | 'bad'; percent: number | null; more: string[] }

const share = (done: number, total: number) => (total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0)
export function pullLine(market: string, job: PullJob | null, current: string | null = null): JobLine {
  if (!job) return { market, words: current === market ? 'Starting…' : 'Waiting', tone: 'quiet', percent: null, more: [] }
  if (job.status === 'failed') return { market, words: reasonWords(job.fatalError ?? 'It did not work. Try again.'), tone: 'bad', percent: null, more: [] }
  if (job.status === 'running') return { market, words: job.total > 0 ? `${n(job.progress)} of ${n(job.total)} SKUs` : 'Counting the SKUs…', tone: 'busy', percent: share(job.progress, job.total), more: [] }
  return { market, words: `${n(job.pulled)} read`, tone: 'good', percent: null, more: [job.skipped ? `${n(job.skipped)} are not on Amazon ${marketName(market)}` : '', job.failed ? `${n(job.failed)} could not be read` : ''].filter(Boolean) }
}
const STEPS: Record<string, string> = { copy: 'Copying the facts…', text: 'Translating the texts…', enums: 'Translating the fixed values…', sync: 'Saving in Nexus…' }
export function copyLines(job: CopyJob): JobLine[] {
  return Object.entries(job.markets).map(([market, one]) => ({
    market, percent: null, more: [],
    ...(one.status === 'pending' ? { words: 'Waiting', tone: 'quiet' as const } : one.status === 'running' ? { words: STEPS[one.phase] ?? 'Working…', tone: 'busy' as const }
      : one.status === 'done' ? { words: `${n(one.translated)} ${one.translated === 1 ? 'row' : 'rows'} done`, tone: 'good' as const } : { words: reasonWords(one.errors[0] ?? 'It did not work. Try again.'), tone: 'bad' as const }),
  }))
}
/** Why a job cannot start; null: it can. */
export const pullHeld = (type: string): string | null => (type.trim() ? null : 'Choose a product type first.')
export const copyHeld = (type: string, targets: readonly string[]): string | null => pullHeld(type) ?? (targets.length ? null : 'Choose one market or more to copy to.')
/** Text a person pasted into the search that can only be the id of a product. */
export const looksLikeId = (text: string): boolean => /^[a-z0-9_-]{8,40}$/i.test(text.trim())
