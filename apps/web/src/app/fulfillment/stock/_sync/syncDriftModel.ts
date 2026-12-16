/**
 * ISR v2 ST-15 — Drift (board S19b), as pure functions. No React: the tests import it in Node.
 *
 *   Channel reports   what a channel said its number is (ChannelStockEvent). Apply stays HELD (Owner ruling O8): no
 *                     channel number changes Nexus stock from this page. Amazon and eBay rows say why the server refuses
 *                     anyway (the old refusal sentences); Ignore asks for a reason (kept in the audit).
 *   Pool drift        listings that publish more than their pool can back (read only, a link to fix it)
 *   Your upload vs pool   the read-backs that found a marketplace number apart from the pool (last 24 h, the old card)
 */
import type { Tone } from '@/design-system/primitives'
import { channelWord, marketCode } from './syncModel'
import type { DriftPart, DriftStatus } from './syncParams'

export interface ChannelEvent {
  id: string
  channel: string
  sku: string
  productId: string | null
  locationId: string | null
  channelReportedQty: number
  localQtyAtObservation: number
  drift: number
  status: 'PENDING' | 'AUTO_APPLIED' | 'REVIEW_NEEDED' | 'APPLIED' | 'IGNORED'
  resolution: string | null
  createdAt: string
  product: { id: string; sku: string; name: string; imageUrl?: string | null; variant?: string | null } | null
}

export interface PoolDriftRow {
  productId: string
  sku: string
  name: string | null
  imageUrl?: string | null
  variant?: string | null
  channel: string
  marketplace: string
  fulfillmentMethod: 'FBA' | 'FBM'
  pool: 'FBA' | 'FBM_WAREHOUSE'
  isMcf: boolean
  publishedQty: number
  availableToPublish: number
  drift: number
}
export interface PoolDriftAnswer { rows: PoolDriftRow[]; scanned: number; oversold: number; truncated: boolean }

export const DRIFT_STATUS_WORDS: Record<DriftStatus, string> = {
  OPEN: 'Open', REVIEW_NEEDED: 'Review needed', PENDING: 'Pending', AUTO_APPLIED: 'Auto-applied', APPLIED: 'Applied', IGNORED: 'Ignored', ALL: 'All',
}
export const EVENT_TONE: Record<ChannelEvent['status'], Tone> = {
  PENDING: 'info', REVIEW_NEEDED: 'warning', AUTO_APPLIED: 'neutral', APPLIED: 'success', IGNORED: 'neutral',
}
/** An open report (Pending or Review needed) may still be ignored. */
export const isOpenEvent = (e: Pick<ChannelEvent, 'status'>): boolean => e.status === 'PENDING' || e.status === 'REVIEW_NEEDED'

export const PART_WORDS: Record<DriftPart, string> = { channel: 'Channel reports', pool: 'Pool drift', upload: 'Your upload vs pool' }

/** Owner ruling O8: a channel report's Apply stays held — drawn, never wired. */
export const APPLY_HELD = 'Held: no channel number changes Nexus stock from here (Owner ruling). Count the stock in Stock, or Ignore this with a reason.'

/** Why Apply could not run anyway (the server's refusals, in the board's short words); null = only the hold. */
export function refusalWords(e: Pick<ChannelEvent, 'channel' | 'productId'>): string | null {
  if (e.channel === 'AMAZON') return 'Only the FBA inventory sync writes FBA stock.'
  if (e.channel === 'EBAY') return 'An eBay number never changes Nexus stock.'
  if (!e.productId) return 'Unmapped SKU: map the SKU first.'
  return null
}

/** "+7" / "-2" / "0", and "over 5" past the old page's line (it turned rose there). */
export const signed = (n: number): string => (n > 0 ? `+${n}` : String(n))
export const bigDrift = (n: number): boolean => Math.abs(n) > 5

/**
 * The reports under the page's Channel filter, search (SKU or product name) and `?productId=` (one product's reports;
 * GET /stock/channel-events takes no product, so it filters here, over the reports read).
 */
export function filterEvents(events: readonly ChannelEvent[], f: { channels: readonly string[]; q: string; productId?: string }): ChannelEvent[] {
  const q = f.q.trim().toLowerCase()
  const pid = f.productId?.trim() ?? ''
  return events.filter((e) => (!f.channels.length || f.channels.includes(e.channel)) &&
    (!pid || e.productId === pid || e.product?.id === pid) &&
    (!q || e.sku.toLowerCase().includes(q) || (e.product?.name ?? '').toLowerCase().includes(q) || (e.product?.sku ?? '').toLowerCase().includes(q)))
}

/** The removable product chip's words: "Product: Vest 1 · SKU-1" from a report of it, else "Product: <id>". */
export function productChipWords(events: readonly ChannelEvent[], productId: string): string {
  const hit = events.find((e) => e.product?.id === productId || e.productId === productId)
  if (hit?.product) return `Product: ${hit.product.name} · ${hit.product.sku}`
  return `Product: ${hit?.sku ?? productId}`
}

/** Newest first. */
export const sortEvents = (events: readonly ChannelEvent[]): ChannelEvent[] => [...events].sort((a, b) => b.createdAt.localeCompare(a.createdAt))

/** "AIREON-VEST-YEL-M · eBay · reported 9, local 15" — the Ignore dialog's subtitle. */
export const ignoreSubtitle = (e: ChannelEvent): string => `${e.sku} · ${channelWord(e.channel)} · reported ${e.channelReportedQty}, local ${e.localQtyAtObservation}`

// ── Pool drift ──

/** "Shopify", "eBay IT · MCF". */
export function poolWhere(r: Pick<PoolDriftRow, 'channel' | 'marketplace' | 'isMcf'>): string {
  const m = marketCode(r.marketplace)
  return `${channelWord(r.channel)}${m && m !== 'GLOBAL' ? ` ${m}` : ''}${r.isMcf ? ' · MCF' : ''}`
}

/** What the pool is: own warehouses, or FBA sellable less the MCF holds. */
export const poolWords = (r: Pick<PoolDriftRow, 'pool'>): string => (r.pool === 'FBA' ? 'FBA pool = FBA sellable − MCF holds' : 'FBM pool = own available')

/** Where to fix it: the eBay tab for eBay, the Matrix otherwise (the old page's links). */
export const fixWords = (r: Pick<PoolDriftRow, 'channel'>): string => (r.channel === 'EBAY' ? 'Fix on the eBay tab' : 'Fix in Matrix')

/** The pool rows under the product filter (SKU or name). */
export function filterPool(rows: readonly PoolDriftRow[], text: string): PoolDriftRow[] {
  const q = text.trim().toLowerCase()
  return q ? rows.filter((r) => r.sku.toLowerCase().includes(q) || (r.name ?? '').toLowerCase().includes(q)) : [...rows]
}

/** The truncation line (the API stops after a bounded scan). */
export const truncatedWords = (scanned: number): string => `Showing the first ${scanned} listings scanned; the rest were not read.`
