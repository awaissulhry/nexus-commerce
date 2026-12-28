/**
 * ISR v2 ST-13 — Stock sync main page (boards S13, S13a, S13P, S13s): every pure rule of the page. No React: the tests
 * import it in Node.
 *
 * The words of the old page are kept word for word: the mode vocabulary, the help texts and the action words live in
 * `../sync-control/sync-control-shared.ts` and are imported from there.
 *
 *   filterListingRows / sortListingRows   the Listings view, the same filter and order as GET /sync-control/listings,
 *                                         plus Lane (the server has no lane filter)
 *   channelCards                          one card per channel: accounts, rows by mode, markets, hold, new-listing default
 *   heldBanners                           one banner per held channel policy (Etsy-style)
 *   numbersTiles                          the 8 old tiles with their tooltips
 *   actionTargets                         a Listings-view selection → the action's listings and shared variants
 *   readAnswer                            what POST /sync-control/actions answered, in one of its known forms
 *   productTickWords / listingTickWords   the bulk bar's first line
 */
import {
  INACTIVE_ROW, MODE_LABEL, actionCounts, actionLabel, listingTarget,
  type Mode, type ProductMaster, type Row, type SyncVariant,
} from '../sync-control/sync-control-shared'
import { whenWords, type WhenOptions } from '../../_lib/whenWords'
import type { SyncParams } from './syncParams'

export type { Mode, ProductMaster, Row, SyncVariant }

// ── The reads ──

export interface SyncPolicy {
  id?: string
  channel: string
  marketplace: string
  pushesPaused: boolean
  newListingDefaultMode: string
  channelConnectionId?: string | null
  sourceLocationCodes?: string[]
  updatedAt?: string
}

export interface SyncAuditRow {
  id: string
  createdAt: string
  actor: string
  scopeType: string
  scopeName: string | null
  field: string
  before?: unknown
  after?: unknown
  /** Why (a held policy's words, an end time's) — the History's "Why / source". */
  reason?: string | null
}

export interface SyncLocation {
  code: string
  name: string
  type: string
  isActive: boolean
  syncRoutes: string[]
  servesMarketplaces: string[]
  stockUnits: number
}

/** One channel's way out (absent from an older API). */
export interface PushStatus {
  channel: string
  /** The publish switch the server asks before each write: live · dry-run · sandbox · gated (off). */
  mode: string
  /** The newest stock number that arrived there; null = none in the last 30 days (older ones are not kept). */
  lastSentAt: string | null
  /** Stock numbers that failed in the last 24 hours and still wait. */
  failed24h: number
}

export interface SyncOverview {
  summary: {
    rows: number
    listings: number
    shared: number
    products: number
    byMode: Record<string, number>
    routedLocations: number
    policies: number
  }
  markets?: string[]
  locations: SyncLocation[]
  /** Every policy row (incl. the rows that only carry a market's "Sells from" list). */
  policies: SyncPolicy[]
  /** The real policies (SK-2e): holds and new-listing defaults. */
  policyRows?: SyncPolicy[]
  sellsFrom?: Array<{ channel: string; marketplace: string; sourceLocationCodes: string[] }>
  audit: SyncAuditRow[]
  pushes?: PushStatus[]
  uploadVsPool?: Array<{ id: string; createdAt: string; channel: string; errorMessage: string; resolutionStatus: string; productId?: string | null; productSku?: string | null; name?: string | null; imageUrl?: string | null; variant?: string | null }>
}

export interface ListingsPage { total: number; page: number; pageSize: number; rows: Row[] }
export interface ProductsPage { total: number; page: number; pageSize: number; products: ProductMaster[] }

// ── Words ──

export const CHANNEL_ORDER = ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY'] as const
const CHANNEL_WORD: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy', WOOCOMMERCE: 'WooCommerce' }
export const channelWord = (c: string): string => CHANNEL_WORD[c.toUpperCase()] ?? c

/** The order modes are counted in, everywhere on the page (the board's bars and words). */
export const MODE_ORDER: readonly Mode[] = ['FOLLOW', 'PINNED', 'PAUSED', 'PAUSED_POLICY', 'EXCLUDED', 'FBA', 'UNCOUNTED', 'CLOSED']

/** The tone of a mode's part in a bar (`var(--nds-<tone>)`), never the only carrier: the words say it too. */
export const MODE_BAR_TONE: Record<Mode, 'success' | 'primary' | 'warning' | 'danger' | 'neutral' | 'muted'> = {
  FOLLOW: 'success', PINNED: 'primary', PAUSED: 'warning', PAUSED_POLICY: 'warning', EXCLUDED: 'danger',
  FBA: 'neutral', UNCOUNTED: 'muted', CLOSED: 'warning',
}

/** "Follow 70 · Pinned 2 · FBA 18" — the modes with a count, in MODE_ORDER. */
export function modeParts(byMode: Partial<Record<string, number>>): Array<{ mode: Mode; label: string; value: number }> {
  return MODE_ORDER.filter((m) => (byMode[m] ?? 0) > 0).map((m) => ({ mode: m, label: MODE_LABEL[m], value: byMode[m] ?? 0 }))
}

export function modeWords(byMode: Partial<Record<string, number>>): string {
  return modeParts(byMode).map((p) => `${p.label} ${p.value}`).join(' · ')
}

/** A market's name on this page: EBAY_IT → IT. */
export const marketCode = (m: string): string => m.toUpperCase().replace(/^EBAY_/, '')

const ORDER_MARKETS = ['IT', 'DE', 'FR', 'ES', 'NL', 'BE', 'GB', 'UK', 'PL', 'SE', 'IE']
function marketRank(m: string): number {
  const i = ORDER_MARKETS.indexOf(m)
  if (i >= 0) return i
  return m === 'GLOBAL' || m === 'DEFAULT' ? 1000 : 500
}
export const sortMarkets = (ms: Iterable<string>): string[] =>
  [...new Set(ms)].sort((a, b) => marketRank(a) - marketRank(b) || a.localeCompare(b))

// ── The Listings view (same filter + order as GET /sync-control/listings, plus Lane) ──

export const listingRowKey = (r: Row): string => `${r.lane}|${r.channel}|${r.marketplace}|${r.sku}|${r.itemId ?? ''}|${r.channelConnectionId ?? ''}|${r.aliasKey ?? ''}`

export const hasDrift = (r: Pick<Row, 'intendedQty' | 'liveQty' | 'mode'>): boolean =>
  r.mode !== 'FBA' && r.intendedQty != null && r.liveQty != null && r.intendedQty !== r.liveQty

/** FBA (Amazon owns the number) and Inactive (selling paused) rows are never ticked. */
export const rowTickable = (r: Pick<Row, 'mode'>): boolean => r.mode !== 'FBA' && r.mode !== 'CLOSED'

export const ROW_NOT_TICKABLE = `Not selectable: Amazon-managed (FBA), or ${INACTIVE_ROW}`

export function filterListingRows(rows: readonly Row[], f: Pick<SyncParams, 'channels' | 'markets' | 'modes' | 'lanes' | 'q' | 'drift'>): Row[] {
  const chans = f.channels.map((c) => c.toUpperCase())
  const mkts = f.markets.map((m) => m.toUpperCase())
  const modes = f.modes.map((m) => m.toUpperCase())
  const needle = f.q.trim().toLowerCase()
  return rows.filter((r) =>
    (!chans.length || chans.includes(r.channel)) &&
    (!mkts.length || mkts.includes(marketCode(r.marketplace))) &&
    (!modes.length || modes.includes(r.mode)) &&
    (!f.lanes.length || f.lanes.includes(r.lane)) &&
    (!needle || r.sku.toLowerCase().includes(needle)) &&
    (!f.drift || (r.intendedQty != null && r.liveQty != null && r.intendedQty !== r.liveQty)))
}

export function sortListingRows(rows: readonly Row[]): Row[] {
  return [...rows].sort((a, b) => a.sku.localeCompare(b.sku) || a.channel.localeCompare(b.channel) || a.marketplace.localeCompare(b.marketplace))
}

/** The Market chips: the markets the rows are on, IT/DE/FR/ES first, GLOBAL last (the old `marketFilterOptions`). */

// ── Channel cards (S13) ──

export interface ChannelCard {
  channel: string
  label: string
  /** Distinct accounts the channel's rows sit on (rows without an account count as one). */
  accounts: number
  rows: number
  byMode: Record<string, number>
  markets: Array<{ code: string; held: boolean; newHeld: boolean }>
  /** A channel-wide policy (every market, every account) holds the stock sync. */
  held: SyncPolicy | null
  /** Some market or account of the channel is held (not the whole channel). */
  partlyHeld: boolean
  /** New listings, in words: "follow", "held", or "follow · DE: held". */
  newListings: string
  note: string | null
}

const isAllMarkets = (p: SyncPolicy) => p.marketplace === '*' || p.marketplace === ''

export function channelCards(rows: readonly Row[], policies: readonly SyncPolicy[]): ChannelCard[] {
  const channels = [...new Set([...rows.map((r) => r.channel), ...policies.map((p) => p.channel)])]
    .filter((c) => (CHANNEL_ORDER as readonly string[]).includes(c))
    .sort((a, b) => CHANNEL_ORDER.indexOf(a as never) - CHANNEL_ORDER.indexOf(b as never))
  return channels.map((channel) => {
    const mine = rows.filter((r) => r.channel === channel)
    const pols = policies.filter((p) => p.channel === channel)
    const byMode: Record<string, number> = {}
    for (const r of mine) byMode[r.mode] = (byMode[r.mode] ?? 0) + 1
    const accounts = new Set(mine.map((r) => r.channelConnectionId ?? '')).size
    const held = pols.find((p) => p.pushesPaused && isAllMarkets(p) && !p.channelConnectionId) ?? null
    const heldMarket = (m: string) => !!held || pols.some((p) => p.pushesPaused && !p.channelConnectionId && marketCode(p.marketplace) === m)
    const allNewHeld = pols.some((p) => isAllMarkets(p) && !p.channelConnectionId && p.newListingDefaultMode === 'PAUSED')
    const newHeldMarket = (m: string) => allNewHeld || pols.some((p) => !p.channelConnectionId && marketCode(p.marketplace) === m && p.newListingDefaultMode === 'PAUSED')
    const marketCodes = sortMarkets([...mine.map((r) => marketCode(r.marketplace)), ...pols.filter((p) => !isAllMarkets(p)).map((p) => marketCode(p.marketplace))])
    const markets = marketCodes.map((code) => ({ code, held: heldMarket(code), newHeld: newHeldMarket(code) }))
    const exceptions = markets.filter((m) => m.newHeld).map((m) => `${m.code}: held`)
    const accountNewHeld = pols.some((p) => p.channelConnectionId && p.newListingDefaultMode === 'PAUSED')
    const newListings = allNewHeld
      ? 'held'
      : [exceptions.length ? `follow · ${exceptions.join(' · ')}` : 'follow', accountNewHeld ? 'one account: held' : ''].filter(Boolean).join(' · ')
    const partlyHeld = !held && pols.some((p) => p.pushesPaused)
    const note = channel === 'AMAZON' && markets.some((m) => EU_MARKETS.has(m.code)) ? 'EU markets share one quantity per SKU.' : null
    return { channel, label: channelWord(channel), accounts, rows: mine.length, byMode, markets, held, partlyHeld, newListings, note }
  })
}

const EU_MARKETS = new Set(['IT', 'DE', 'FR', 'ES', 'NL', 'BE', 'PL', 'SE', 'IE'])

type Said = { words: string; tone: 'success' | 'warning' | 'neutral'; help: string }
const PUBLISH_SAID: Record<string, Said> = {
  live: { words: 'Publish: live', tone: 'success', help: 'Nexus may write to this channel: when a stock number changes, it is sent.' },
  'dry-run': { words: 'Publish: dry run', tone: 'warning', help: 'Nexus does every step but the last one: no stock number reaches this channel.' },
  sandbox: { words: 'Publish: test site', tone: 'warning', help: 'Nexus writes to the test site of this channel: no buyer sees it.' },
  gated: { words: 'Publish: off', tone: 'warning', help: 'Publishing to this channel is switched off on the server: no stock number is sent.' },
}

/** Live, a dry run, the test site or off; a word this page does not know is shown as it is. */
export function publishSaid(p: PushStatus | undefined): Said {
  if (!p) return { words: 'Publish: …', tone: 'neutral', help: 'Reading if this channel is live.' }
  return PUBLISH_SAID[p.mode] ?? { words: `Publish: ${p.mode}`, tone: 'neutral', help: '' }
}

/** "Sending" only when a number can arrive: on a dry run nothing is sent, whatever the policies say. */
export function sendingWords(p: PushStatus | undefined, partlyHeld: boolean): string {
  if (p && p.mode !== 'live') return 'Nothing is sent'
  return partlyHeld ? 'Sending · part held' : 'Sending'
}

/** The last stock number that arrived, and what failed: "Today 09:20" + "2 failed in 24 h". */
export function lastPushWords(p: PushStatus | undefined, when: WhenOptions = {}): { last: string; failed: string; bad: boolean } {
  if (!p) return { last: '…', failed: '', bad: false }
  return {
    last: p.lastSentAt ? whenWords(p.lastSentAt, when) : 'None in 30 days',
    failed: p.failed24h ? `${p.failed24h.toLocaleString('en-GB')} failed in 24 h` : 'none failed in 24 h',
    bad: p.failed24h > 0,
  }
}

// ── Held banners (Etsy-style, one per held policy) ──

export interface HeldBanner {
  key: string
  policy: SyncPolicy
  /** "Etsy (all markets)", "eBay DE", "Amazon IT · one account". */
  scope: string
  /** The rows the hold covers now (rows in mode Sync held (policy) on that channel/market). */
  rows: number
  /** Who held it and when, from the history (null when the last 50 changes do not say). */
  heldBy: { actor: string; at: string } | null
}

export function policyScopeWords(p: Pick<SyncPolicy, 'channel' | 'marketplace' | 'channelConnectionId'>): string {
  const where = isAllMarkets(p as SyncPolicy) ? `${channelWord(p.channel)} (all markets)` : `${channelWord(p.channel)} ${marketCode(p.marketplace)}`
  return p.channelConnectionId ? `${where} · one account` : where
}

/** The audit's name for a policy: `ETSY:*`, `EBAY:DE@<account>` (sync-control-actions.service setSyncPolicy). */
export const policyAuditName = (p: Pick<SyncPolicy, 'channel' | 'marketplace' | 'channelConnectionId'>): string =>
  `${p.channel}:${p.marketplace}${p.channelConnectionId ? `@${p.channelConnectionId}` : ''}`

export function heldBanners(policies: readonly SyncPolicy[], rows: readonly Row[], audit: readonly SyncAuditRow[]): HeldBanner[] {
  return policies.filter((p) => p.pushesPaused).map((p) => {
    const covered = rows.filter((r) => r.channel === p.channel && r.mode === 'PAUSED_POLICY' &&
      (isAllMarkets(p) || marketCode(r.marketplace) === marketCode(p.marketplace)) &&
      (!p.channelConnectionId || r.channelConnectionId === p.channelConnectionId)).length
    const name = policyAuditName(p)
    const last = audit.find((a) => a.scopeType === 'POLICY' && a.scopeName === name && a.field === 'pushesPaused' &&
      !!a.after && typeof a.after === 'object' && (a.after as { pushesPaused?: unknown }).pushesPaused === true)
    return { key: name, policy: p, scope: policyScopeWords(p), rows: covered, heldBy: last ? { actor: last.actor, at: last.createdAt } : null }
  })
}

// ── Numbers (the 8 old tiles, words kept) ──

export interface NumberTile { key: string; label: string; value: number | null; help: string }

export function numbersTiles(s: SyncOverview['summary'] | null | undefined): NumberTile[] {
  const m = s?.byMode ?? {}
  return [
    { key: 'skus', label: 'Listed SKUs', value: s?.products ?? null, help: 'Distinct SKUs that have at least one listing (variants included). The Products view groups these into real products.' },
    { key: 'rows', label: 'Rows', value: s?.rows ?? null, help: 'Every controllable listing row: each listing per channel and market, plus each shared eBay variant.' },
    { key: 'follow', label: 'Follow', value: s ? m.FOLLOW ?? 0 : null, help: 'Listings whose quantity follows the shared stock pool automatically.' },
    { key: 'pinned', label: 'Pinned', value: s ? m.PINNED ?? 0 : null, help: 'Listings held at a fixed manual quantity — the pool never moves them.' },
    { key: 'held', label: 'Sync held', value: s ? (m.PAUSED ?? 0) + (m.PAUSED_POLICY ?? 0) + (m.EXCLUDED ?? 0) : null, help: 'Listings whose stock sync is held right now: held one by one, held by a channel policy, or excluded shared variants. They keep selling; no quantity is sent.' },
    { key: 'fba', label: 'FBA (excluded)', value: s ? m.FBA ?? 0 : null, help: 'Amazon-managed (FBA) listings. Amazon owns the quantity — Sync Control never writes them.' },
    { key: 'routed', label: 'Routed locations', value: s?.routedLocations ?? null, help: 'Warehouse locations restricted to specific channels/markets. 0 means every location feeds everywhere.' },
    { key: 'policies', label: 'Policies', value: s?.policies ?? null, help: 'Rules for a whole channel or market: what is held, and how new listings start.' },
  ]
}

// ── Actions ──

const LISTING_ACTIONS = ['FOLLOW', 'PIN', 'PAUSE', 'RESUME', 'ZERO_PIN', 'BUFFER']
/** The actions that send a number: the API leaves every Amazon-managed listing alone (any FBA signal counts). */
const NUMBER_ACTIONS = ['FOLLOW', 'PIN', 'ZERO_PIN', 'BUFFER']
const SHARED_ACTIONS = ['EXCLUDE', 'INCLUDE', 'BUFFER', 'PIN', 'FOLLOW'] // PIN/FOLLOW: shared stock step 3

export interface ActionTargets {
  listings: ReturnType<typeof listingTarget>[]
  memberships: Array<{ itemId: string | undefined; marketplace: string; sku: string }>
  /** Listing rows and shared rows the action names (for the confirm's words). */
  listingCount: number
  sharedCount: number
  /** Of `listingCount`: rows the API will leave alone because Amazon manages the product's units. */
  amazonManaged: number
  /** Every row left to Amazon: FBA rows and `amazonManaged`. */
  fbaSkipped: number
}

/** The old page's split (SyncControlClient runAction): which ticked rows an action can write, in the API's shape. */
export function actionTargets(rows: readonly Row[], action: string): ActionTargets {
  const listings = rows.filter((r) => r.lane === 'LISTING' && r.mode !== 'FBA' && r.mode !== 'CLOSED' && r.productId)
  const shared = rows.filter((r) => r.lane === 'SHARED')
  const l = LISTING_ACTIONS.includes(action) ? listings : []
  const m = SHARED_ACTIONS.includes(action) ? shared : []
  const amazon = NUMBER_ACTIONS.includes(action) ? l.filter((r) => r.amazonManaged).length : 0
  return {
    listings: l.map(listingTarget),
    memberships: m.map((r) => ({ itemId: r.itemId, marketplace: r.marketplace, sku: r.sku })),
    listingCount: l.length,
    sharedCount: m.length,
    amazonManaged: amazon,
    fbaSkipped: rows.filter((r) => r.mode === 'FBA').length + amazon,
  }
}

const many = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`
/** The confirm's sentence for a Listings-view action (the old words). */
export function listingConfirmWords(action: string, t: ActionTargets): { title: string; description: string } {
  return {
    title: `${actionLabel(action)} — ${many(t.listingCount + t.sharedCount, 'row')}`,
    description:
      `${many(t.listingCount - t.amazonManaged, 'listing')}${t.sharedCount ? ` + ${many(t.sharedCount, 'shared variant')}` : ''}` +
      (t.fbaSkipped ? ` · ${many(t.fbaSkipped, 'FBA row')} skipped (Amazon-managed)` : '') +
      (action === 'ZERO_PIN' ? ' · pushes quantity 0 NOW and pins there (undo with Set Follow)' : '') +
      (action === 'PAUSE' ? ' · freezes current quantities; nothing pushes until Release stock sync' : ''),
  }
}

/** The confirm's sentence for a Products-view action: it acts only on the rows the filters show (the old words). */
export function productConfirmWords(action: string, products: number, f: Pick<SyncParams, 'channels' | 'markets' | 'modes' | 'drift'>, variants = 0, amazonRows = 0): { title: string; description: string } {
  const scopeBits = [
    f.channels.length ? `channel ${f.channels.join('/')}` : '',
    f.markets.length ? `market ${f.markets.join('/')}` : '',
    f.modes.length ? `mode ${f.modes.join('/')}` : '',
    f.drift ? 'drifted rows only (evaluated at apply time — drift moves as syncs converge)' : '',
  ].filter(Boolean)
  return {
    title: `${actionLabel(action)} — ${tickNoun(products, variants)}`,
    description:
      `Applies to every non-FBA listing across ${tickNoun(products, variants)}` +
      (scopeBits.length ? ` matching your filters (${scopeBits.join(', ')}) — other markets/listings stay untouched.` : ` (all channels + markets).`) +
      ` FBA stays Amazon-managed${amazonRows > 0 && NUMBER_ACTIONS.includes(action) ? ` (${many(amazonRows, 'row')} skipped)` : ''}, and an Inactive listing (selling paused) gets no quantity.` +
      (action === 'ZERO_PIN' ? ' · pushes quantity 0 NOW and pins there.' : '') +
      (action === 'PAUSE' ? ' · freezes current quantities; nothing pushes until Release stock sync.' : ''),
  }
}

/** A group's action covers the canonical master and its folded duplicate copies (SCD.3). */
export function expandMasterIds(selected: readonly string[], products: readonly ProductMaster[]): string[] {
  return [...new Set(selected.flatMap((id) => [id, ...(products.find((p) => p.masterId === id)?.memberMasterIds ?? [])]))]
}

/** "2 products" · "3 variants" · "1 product and 2 variants". */
export function tickNoun(products: number, variants: number): string {
  const p = `${products} ${products === 1 ? 'product' : 'products'}`
  const v = `${variants} ${variants === 1 ? 'variant' : 'variants'}`
  return variants === 0 ? p : products === 0 ? v : `${p} and ${v}`
}

// ── Ticks of the Products view: a product or one of its variants ──

export const productTick = (masterId: string): string => `m:${masterId}`
export const variantTick = (masterId: string, variantId: string): string => `v:${masterId}:${variantId}`

export interface ProductTicks { products: string[]; variants: Array<{ masterId: string; id: string }> }

/** What the ticks mean: a ticked product covers its variants, so a variant ticked under it counts once. */
export function readProductTicks(keys: Iterable<string>): ProductTicks {
  const all = [...keys]
  const products = all.filter((k) => k.startsWith('m:')).map((k) => k.slice(2))
  const whole = new Set(products)
  const variants = all.filter((k) => k.startsWith('v:')).map((k) => {
    const [, masterId = '', ...id] = k.split(':')
    return { masterId, id: id.join(':') }
  }).filter((v) => !whole.has(v.masterId))
  return { products, variants }
}

/** The ids an action sends (`masterIds`): the ticked products with their folded copies, and the single variants. */
export const tickedIds = (t: ProductTicks, products: readonly ProductMaster[]): string[] =>
  [...new Set([...expandMasterIds(t.products, products), ...t.variants.map((v) => v.id)])]

/** How many listings the ticks cover, each once. */
export function tickedListings(t: ProductTicks, products: readonly ProductMaster[]): number {
  const byId = new Map(products.map((p) => [p.masterId, p]))
  return t.products.reduce((n, id) => n + (byId.get(id)?.listingCount ?? 0), 0)
    + t.variants.reduce((n, v) => n + (byId.get(v.masterId)?.variants.find((x) => x.id === v.id)?.listingCount ?? 0), 0)
}

/** How many of the ticked listings Follow, Pin, Zero & Pin and Buffer leave to Amazon. */
export function tickedAmazonRows(t: ProductTicks, products: readonly ProductMaster[]): number {
  const byId = new Map(products.map((p) => [p.masterId, p]))
  return t.products.reduce((n, id) => n + (byId.get(id)?.amazonRows ?? 0), 0)
    + t.variants.reduce((n, v) => n + (byId.get(v.masterId)?.variants.find((x) => x.id === v.id)?.amazonRows ?? 0), 0)
}

export interface EuPreview { sku: string; addedMarkets: string[] }

/** Every answer POST /sync-control/actions gives, read once. */
export type ActionAnswer =
  | { kind: 'ok'; notice: string }
  | { kind: 'partial'; sentence: string }
  | { kind: 'ebayZero'; sentence: string }
  | { kind: 'euExpand'; sentence: string; preview: EuPreview[]; addedRows: number }
  | { kind: 'allInactive'; sentence: string }
  | { kind: 'offerMoved'; sentence: string }
  | { kind: 'tooMany'; sentence: string }
  | { kind: 'conflict'; sentence: string }
  | { kind: 'failed'; sentence: string }

interface ActionBody {
  error?: unknown; message?: unknown; code?: unknown; euExpandRequired?: unknown; preview?: unknown; addedRowCount?: unknown
  updated?: number; unchanged?: number; skippedFba?: number; skippedInactive?: number; notCounted?: number; euExpanded?: number; scopedOut?: number; recascadeQueued?: number
}

export function readAnswer(action: string, status: number, raw: unknown): ActionAnswer {
  const b = (raw && typeof raw === 'object' ? raw : {}) as ActionBody
  const words = typeof b.error === 'string' ? b.error : typeof b.message === 'string' ? b.message : `HTTP ${status}`
  if (status === 409 && b.code === 'EBAY_ZERO_REFUSED') return { kind: 'ebayZero', sentence: words }
  if (status === 409 && b.euExpandRequired) {
    const preview = Array.isArray(b.preview) ? (b.preview as EuPreview[]).filter((p) => p && typeof p.sku === 'string') : []
    return { kind: 'euExpand', sentence: words, preview, addedRows: typeof b.addedRowCount === 'number' ? b.addedRowCount : 0 }
  }
  if (status >= 200 && status < 300) {
    if (typeof b.error === 'string' && b.error) return { kind: 'partial', sentence: `${actionLabel(action)} PARTIAL — ${b.error}` }
    return { kind: 'ok', notice: `${actionLabel(action)}: updated ${b.updated ?? 0}${actionCounts(b)}` }
  }
  if (status === 400 && words.startsWith('Every listing chosen is Inactive')) return { kind: 'allInactive', sentence: words }
  if (status === 400 && words.startsWith('Close offer and Reopen offer')) return { kind: 'offerMoved', sentence: words }
  if (status === 400 && /^max \d+ targets per call$/.test(words)) return { kind: 'tooMany', sentence: words }
  if (status === 409) return { kind: 'conflict', sentence: words }
  return { kind: 'failed', sentence: `${actionLabel(action)} failed: ${words}` }
}

// ── The bulk bar's first line ──

export function listingTickWords(n: number): string {
  return `${n} ${n === 1 ? 'listing' : 'listings'} ticked · kept across pages`
}

/**
 * "2 products ticked · 14 of their 40 listings shown by the filters". `shown`: the listings the filters show (what the
 * action covers); `all`: every listing of those products (null when not read: the words leave it out).
 */
export function productTickWords(products: number, shown: number, all: number | null, variants = 0): string {
  const head = `${tickNoun(products, variants)} ticked`
  if (all == null || all === shown) return `${head} · ${shown} ${shown === 1 ? 'listing' : 'listings'}${all == null ? ' shown by the filters' : ''}`
  return `${head} · ${shown} of their ${all} listings shown by the filters`
}

/** A product with only FBA listings has nothing to act on. */
export const productTickable = (m: Pick<ProductMaster, 'rollup'>): boolean =>
  !(m.rollup.listings > 0 && (m.rollup.modeCounts.FBA ?? 0) === m.rollup.listings)

/** The product page's listings, each with its variant's name and photo (this read sends those once, on the variants). */
export function withVariantFaces(master: Pick<ProductMaster, 'children' | 'variants'> | null | undefined): Row[] {
  const faces = new Map((master?.variants ?? []).map((v) => [v.id, v]))
  return (master?.children ?? []).map((r) => {
    const face = r.productId ? faces.get(r.productId) : undefined
    return face ? { ...r, name: face.name, imageUrl: face.imageUrl, variant: face.variant } : r
  })
}

/** A listing's product in words: its name and variant, else the SKU. */
export const listingName = (r: Pick<Row, 'name' | 'variant' | 'sku'>): string => [r.name || r.sku, r.variant].filter(Boolean).join(' · ')

/** A variant takes a tick when an action can name it alone and it has a listing to act on. */
export const variantTickable = (v: SyncVariant): boolean => v.actionable && productTickable(v)

/** Intended or Live of a product or a variant: the server's sum; null when every listing is Amazon-managed (FBA). */
export const syncTotal = (m: Pick<ProductMaster, 'rollup' | 'intendedTotal' | 'liveTotal'>, of: 'intendedTotal' | 'liveTotal'): number | null =>
  productTickable(m) ? m[of] : null

/** The name of a line under a product: its variant words, else its name. */
export const variantName = (v: Pick<SyncVariant, 'own' | 'variant' | 'name'>): string =>
  (v.own ? 'The product’s own listings' : v.variant || v.name)

/** "pool 0 · 23 in stock / 8" — the In stock cell. */
export const inStockWords = (m: Pick<ProductMaster, 'poolTotal' | 'variantsInStock' | 'variantCount'>): string =>
  `pool ${m.poolTotal} · ${m.variantsInStock} in stock / ${m.variantCount}`

/** The Family choices: the families of the loaded products, A–Z by name. */
export function familyOptions(products: readonly ProductMaster[]): Array<{ value: string; label: string }> {
  const byCode = new Map<string, string>()
  for (const p of products) if (p.family) byCode.set(p.family.code, p.family.label)
  return [...byCode.entries()].sort((a, b) => a[1].localeCompare(b[1])).map(([value, label]) => ({ value, label }))
}

/** Tab counts: Routes & policies = policies; Drift = rows whose live number differs from the intended one. */
export function driftCount(rows: readonly Row[]): number {
  return rows.filter(hasDrift).length
}

export const EU_CONFIRM_TITLE = 'This covers ALL Amazon EU markets'
