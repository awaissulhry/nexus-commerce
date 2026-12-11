/**
 * Outbound › FBA automation (`/fulfillment/outbound/fba/automation`, plan U12 PR 1; boards F01FbaAutoHome,
 * F01FbaAutoHomePhone, F08FbaStates) — the pure part: the address (`?tab=&band=&market=`), the reads' answers, the tiles,
 * the status card, the rows of the three tabs, the states' banners, the held reasons and the key hints. Framework-free:
 * the tests import it in Node.
 *
 * Today half only (plan D4): rules that make drafts by themselves have no backend yet (R-13), so every rule control is
 * held "Coming later" with the board's reason. What the page shows is live: FBA cover, bands and "Ours" come from
 * `GET /api/fulfillment/replenishment/fba` — the server runs the ONE shared R-14 maths (`@nexus/shared/fba-send-qty`);
 * the band here is that same `fbaBand`, imported, never copied. Drafts come from `GET /api/fba/inbound/plans`, made by a
 * person in a product's Matrix or in FBA shipments. Nothing here writes: no FBA quantity, no draft, no setting.
 */
import { FBA_PLAN_VIEWS, type FbaPlanListView, type FbaPlanView } from '@nexus/shared/fba-send'
import { fbaBand, type FbaBand, type FbaSendQtyResult, type FbaSendSettings } from '@nexus/shared/fba-send-qty'
import type { Tone } from '@/design-system/primitives'

import { planName, type TimeOptions } from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import { whenInSentence, whenWords } from '../../_lib/whenWords'
import { comingLater, needsPermission } from '../../_lib/heldWords'
import { crossLinkHref } from '../../_lib/outboundLinks'
import { outboundHref } from '../../_lib/outboundRoutes'
import { statusTone } from '../../_ui/statusTone'
import { fnskuHref } from '../fbaShipments'

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const DAY_MS = 24 * 60 * 60 * 1000

/* ── the address ──────────────────────────────────────────────────────────────────────────────── */

export const AUTO_TABS = [
  { id: 'rules', label: 'Rules' },
  { id: 'drafts', label: 'Drafts waiting' },
  { id: 'skus', label: 'SKUs to send' },
] as const
export type AutoTab = (typeof AUTO_TABS)[number]['id']

/** The bands a tile filters the SKUs tab by (the board's Critical · High · Reorder point). */
export const BAND_FILTERS = ['critical', 'high', 'reorder'] as const
export type BandFilter = (typeof BAND_FILTERS)[number]
const BAND_OF_FILTER: Record<BandFilter, FbaBand> = { critical: 'CRITICAL', high: 'HIGH', reorder: 'REORDER' }

export interface AutoParams {
  tab: AutoTab
  /** A tile pressed: the SKUs tab shows only that band. */
  band: BandFilter | null
  /** The Amazon market "Amazon says" reads (two letters); null = the server's default (IT). */
  market: string | null
}

const tabOf = (raw: string | null): AutoTab => (AUTO_TABS.some((t) => t.id === raw) ? (raw as AutoTab) : 'rules')
const bandOf = (raw: string | null): BandFilter | null => ((BAND_FILTERS as readonly string[]).includes(raw ?? '') ? (raw as BandFilter) : null)
const marketOf = (raw: string | null): string | null => {
  const m = (raw ?? '').trim().toUpperCase()
  return /^[A-Z]{2}$/.test(m) ? m : null
}

/** An address's state. A band always means the SKUs tab (a saved `?band=high` opens there); anything unknown → default. */
export function parseAutoParams(query: string): AutoParams {
  const q = new URLSearchParams(query)
  const band = bandOf(q.get('band'))
  return { tab: band ? 'skus' : tabOf(q.get('tab')), band, market: marketOf(q.get('market')) }
}

/** The query after a change. Another tab drops the band; a band opens the SKUs tab. Other keys stay. */
export function withAutoParams(current: string, change: Partial<AutoParams>): string {
  const next = new URLSearchParams(current)
  const set = (key: string, value: string | null) => (value ? next.set(key, value) : next.delete(key))
  if (change.tab !== undefined) {
    set('tab', change.tab === 'rules' ? null : change.tab)
    if (change.tab !== 'skus') next.delete('band')
  }
  if (change.band !== undefined) {
    set('band', change.band)
    if (change.band) next.set('tab', 'skus')
  }
  if (change.market !== undefined) set('market', change.market)
  const q = next.toString()
  return q ? `?${q}` : ''
}

/* ── the reads ────────────────────────────────────────────────────────────────────────────────── */

export const READS = {
  /** R-14: every FBA SKU's numbers from the default From warehouse; `market` for "Amazon says". */
  skus: (market: string | null) => `/api/fulfillment/replenishment/fba${market ? `?market=${encodeURIComponent(market)}` : ''}`,
  /** The Restock report's age per market (the status card and the "report old" state). */
  restock: () => '/api/fulfillment/replenishment/fba-restock/status',
} as const

/** One SKU row as `GET /fulfillment/replenishment/fba` sends it (apps/api fba-send-qty.service.ts `FbaSendQtyRow`). */
export interface FbaSkuRow extends FbaSendQtyResult {
  productId: string
  sku: string
  name: string | null
  /** The product's first image (by sort order); null when it has none. */
  thumbnailUrl?: string | null
  amazonSays: { qty: number | null; market: string; daysOfSupply: number | null; asOf: string } | null
  sendQty: number | null
}

export interface FbaSkuAnswer {
  from: { id: string; code: string }
  market: string
  pool: { locationId: string; code: string; markets: string[] }
  settings: FbaSendSettings
  settingsSource: 'BUSINESS' | 'DEFAULTS'
  speedWindowDays: number
  /** The time of the request, NOT when Amazon's FBA stock was read: that is `fbaSync.lastRunAt`. */
  generatedAt: string
  /** The latest Amazon FBA stock read; `readSkuAnswer` always fills it (no run → `NO_FBA_SYNC`). */
  fbaSync?: FbaSync
  truncated: boolean
  rows: FbaSkuRow[]
}

/** The latest Amazon FBA stock read (the business's last 'amazon-inventory-sync' run; apps/api `readFbaSync`). */
export interface FbaSync {
  lastRunAt: string | null
  finishedAt: string | null
  status: 'RUNNING' | 'SUCCESS' | 'FAILED' | null
  /** FAILED, or a run saved SUCCESS whose summary counts errors. */
  failed: boolean
  errorCount: number | null
  fetched: number | null
  errorMessage: string | null
}

/** No run on record (the read is off, or never ran): nothing read, nothing failed. */
export const NO_FBA_SYNC: FbaSync = { lastRunAt: null, finishedAt: null, status: null, failed: false, errorCount: null, fetched: null, errorMessage: null }

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** `fbaSync` as sent; anything unreadable is "not read" (never a made-up time). */
export function readFbaSync(raw: unknown): FbaSync {
  if (!isRecord(raw)) return NO_FBA_SYNC
  const status = raw.status === 'RUNNING' || raw.status === 'SUCCESS' || raw.status === 'FAILED' ? raw.status : null
  return {
    lastRunAt: str(raw.lastRunAt),
    finishedAt: str(raw.finishedAt),
    status,
    failed: raw.failed === true,
    errorCount: num(raw.errorCount),
    fetched: num(raw.fetched),
    errorMessage: str(raw.errorMessage),
  }
}

/** Why the SKU read gave no rows: the server's own refusals (fba-send-qty.service `FbaSendQtyError`) and the rest. */
export type SkuRefusal = 'forbidden' | 'noPool' | 'noFrom' | 'unknownFrom' | 'failed'

export type SkuRead = { ok: true; answer: FbaSkuAnswer } | { ok: false; refusal: SkuRefusal; message: string }

const errorText = (body: unknown, status: number): string =>
  isRecord(body) && typeof body.error === 'string' && body.error.trim() ? body.error : `Nexus answered ${status}.`

const looksLikeRow = (v: unknown): v is FbaSkuRow =>
  isRecord(v) && typeof v.productId === 'string' && typeof v.sku === 'string' && typeof v.fbaAvailable === 'number' && Array.isArray(v.flags)

/** The SKU read's answer: rows that look right, or the refusal in its own words. */
export function readSkuAnswer(status: number, body: unknown): SkuRead {
  if (status >= 200 && status < 300 && isRecord(body) && Array.isArray(body.rows) && isRecord(body.settings) && isRecord(body.pool) && isRecord(body.from)) {
    const pool = body.pool as Record<string, unknown>
    return {
      ok: true,
      answer: {
        ...(body as unknown as FbaSkuAnswer),
        pool: { ...(pool as unknown as FbaSkuAnswer['pool']), markets: Array.isArray(pool.markets) ? pool.markets.filter((m): m is string => typeof m === 'string') : [] },
        fbaSync: readFbaSync(body.fbaSync),
        rows: body.rows.filter(looksLikeRow),
      },
    }
  }
  const code = isRecord(body) && typeof body.code === 'string' ? body.code : ''
  const refusal: SkuRefusal = status === 403 ? 'forbidden'
    : code === 'NO_FBA_POOL' ? 'noPool'
      : code === 'NO_FROM' ? 'noFrom'
        : code === 'UNKNOWN_FROM' ? 'unknownFrom'
          : 'failed'
  return { ok: false, refusal, message: errorText(body, status) }
}

export interface RestockMarket { market: string; lastReadAt: string | null; fresh: boolean }
export interface RestockStatus { staleDays: number; markets: RestockMarket[] }

/** The Restock report's status (`fba-restock.service` getStatusSummary). A refusal or a wrong answer throws its words. */
export function readRestockStatus(status: number, body: unknown): RestockStatus {
  if (status < 200 || status >= 300) throw new Error(errorText(body, status))
  if (!isRecord(body) || !Array.isArray(body.items)) throw new Error('Nexus sent an answer this page cannot read.')
  const markets = body.items.flatMap((raw): RestockMarket[] => {
    if (!isRecord(raw) || typeof raw.marketplaceCode !== 'string') return []
    return [{ market: raw.marketplaceCode, lastReadAt: typeof raw.lastIngestedAt === 'string' ? raw.lastIngestedAt : null, fresh: raw.hasFreshData === true }]
  })
  return { staleDays: typeof body.staleDays === 'number' ? body.staleDays : 7, markets }
}

/* ── the page's words ─────────────────────────────────────────────────────────────────────────── */

export const PAGE_COPY = {
  title: 'FBA automation',
  subtitle: 'Rules that make FBA drafts when stock at Amazon runs low. A person sends every draft to Amazon.',
  tabsLabel: 'FBA automation',
  runNow: 'Run now (dry run)',
  stop: 'Emergency stop',
  newRule: 'New rule',
  dryRun: 'Dry run',
  stopAll: 'Stop all',
  settings: 'FBA settings',
  fbaShipments: 'FBA shipments',
  allDrafts: 'All drafts in FBA shipments',
  stockAtAmazon: 'FBA stock at Amazon',
  review: 'Review',
  openDraft: 'Open draft',
  fnsku: 'FNSKU labels',
} as const

/** The banner above everything (the board's mode banner, Today words): what Nexus does now, what comes later. */
export const TODAY_BANNER = {
  title: 'Coming later: rules that make FBA drafts',
  text: 'Today a person starts every send: they type the quantity in the Send to FBA draft (a product’s Matrix, or New draft in FBA shipments) and read Amazon’s Restock number as advice. The FBA cover, the bands and our send quantity below are live; every rule control is held until the rules are built. Sending to Amazon and confirming the placement stay a person’s steps.',
} as const

/** The held reasons, in the board's words (every Planned control of F01 / F08). */
export const HELD = {
  runNow: comingLater('a dry run needs FBA rules; it will log what a rule would draft and save nothing'),
  stop: comingLater('no FBA rule runs yet, so there is nothing to stop. It will turn the business and every rule OFF; drafts already made stay'),
  level: comingLater('levels come with the rules: OFF, OBSERVE (dry run, log only), PROPOSE (a rule makes a draft). AUTO stays locked until 14 days, 10 real runs and 1 match, the Owner’s switch and Amazon writes on'),
} as const

/** The SKU read's permission (`/api/fulfillment/replenishment` → replenishment.view). */
export const NO_SKU_PERMISSION = needsPermission('View replenishment', 'see FBA cover and what to send')

/* ── tiles ────────────────────────────────────────────────────────────────────────────────────── */

export const BAND_WORDS: Record<FbaBand, string> = { CRITICAL: 'Critical', HIGH: 'High', REORDER: 'Reorder point', OK: 'OK' }
export const BAND_TONE: Record<FbaBand, Tone> = { CRITICAL: 'danger', HIGH: 'warning', REORDER: 'info', OK: 'success' }
/** The tile's dot: the band's tone token. */
export const BAND_ACCENT: Record<BandFilter, string> = { critical: 'var(--nds-danger)', high: 'var(--nds-warning)', reorder: 'var(--nds-info)' }

const days = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)} d`

/** Whole days since `iso`; null when there is no readable time (never NaN on screen). */
export function ageDays(iso: string | null | undefined, now: number): number | null {
  const t = iso ? Date.parse(iso) : NaN
  return Number.isFinite(t) && Number.isFinite(now) ? Math.max(0, Math.floor((now - t) / DAY_MS)) : null
}

/** The band of a row: the shared R-14 `fbaBand` on the server's cover, with the server's settings. */
export const rowBand = (row: Pick<FbaSkuRow, 'fbaCover'>, settings: Pick<FbaSendSettings, 'daysToAmazon' | 'safetyDays'>): FbaBand | null =>
  fbaBand(row.fbaCover, settings)

/** The band tile's hint, from the settings the server used (the board: "cover ≤ 4.5 d"). */
export function bandHint(band: BandFilter, settings: Pick<FbaSendSettings, 'daysToAmazon' | 'safetyDays'> | null): string {
  if (!settings) return band === 'high' ? 'cover up to the days to Amazon' : band === 'critical' ? 'cover up to half the days to Amazon' : 'cover up to the reorder point'
  const L = settings.daysToAmazon
  if (band === 'critical') return `cover ≤ ${days(L / 2)}`
  if (band === 'high') return `cover ≤ ${days(L)}, days to Amazon`
  return `cover ≤ ${days(L + settings.safetyDays)}`
}

export interface BandCounts { critical: number; high: number; reorder: number }

/** The rows at or under the reorder point, per band. */
export function bandCounts(answer: Pick<FbaSkuAnswer, 'rows' | 'settings'>): BandCounts {
  const out: BandCounts = { critical: 0, high: 0, reorder: 0 }
  for (const row of answer.rows) {
    const band = rowBand(row, answer.settings)
    if (band === 'CRITICAL') out.critical += 1
    else if (band === 'HIGH') out.high += 1
    else if (band === 'REORDER') out.reorder += 1
  }
  return out
}

/** "Drafts waiting": the drafts' count (the server's) and their units when every draft is in the read. */
export function draftsHint(drafts: readonly Pick<FbaPlanView, 'units'>[], count: number | null): string {
  if (count === null) return 'not sent to Amazon'
  if (count > drafts.length) return 'not sent to Amazon'
  return `${plural(drafts.reduce((n, d) => n + d.units, 0), 'unit')}, not sent`
}

export const LAST_RUN = { label: 'Last run', value: '—', hint: 'No rule has run: rules come later' } as const

/** The pages under FBA automation (U12 PR 3): a draft's review, the run log, the FBA settings, a new rule. */
const AUTO_PATH = outboundHref('fbaAutomation')
export const draftReviewHref = (planId: string): string => `${AUTO_PATH}/drafts/${encodeURIComponent(planId)}`

/* ── the status card ──────────────────────────────────────────────────────────────────────────── */

export interface StatusItem { label: string; value: string; hint?: string; tone?: Tone }

/** Restock report ages: "IT 2 d · DE 2 d · FR 9 d" (markets the pool serves first; a market never read: "IT: never read"). */
export function restockText(status: RestockStatus | null, poolMarkets: readonly string[], now = Date.now()): string {
  if (!status || status.markets.length === 0) return '—'
  const shown = poolMarkets.length ? status.markets.filter((m) => poolMarkets.includes(m.market)) : status.markets
  const list = shown.length ? shown : status.markets
  return list.map((m) => { const age = ageDays(m.lastReadAt, now); return age === null ? `${m.market}: never read` : `${m.market} ${days(age)}` }).join(' · ')
}

/**
 * The Status card (board F01 "Status", Today half): what the server works with now. Automation and Level are shown Off
 * and locked (no rule exists); the numbers come from the reads, "—" while one has not answered.
 */
export function statusItems(i: {
  answer: FbaSkuAnswer | null
  restock: RestockStatus | null
  heldPlans: HeldCount | null
  opts?: TimeOptions
}): StatusItem[] {
  const { answer, restock, heldPlans } = i
  const s = answer?.settings
  return [
    // The word's tone from the area's one tone map (R4): "Off" is warning (board F01).
    { label: 'Automation', value: 'Off', hint: 'No rule exists yet', tone: statusTone('Off') },
    {
      label: 'FBA settings',
      value: s ? `${s.daysToAmazon} d to Amazon · ${s.safetyDays} d safety · ${s.targetCoverDays} d target` : '—',
      hint: answer ? (answer.settingsSource === 'BUSINESS' ? 'Saved for this business' : 'The defaults: none saved yet') : undefined,
    },
    {
      label: 'From → FBA pool',
      value: answer ? `${answer.from.code} → ${answer.pool.code}` : '—',
      hint: answer?.pool.markets.length ? `Pool markets: ${answer.pool.markets.join(', ')}` : undefined,
    },
    {
      label: 'Sending to Amazon',
      value: heldPlans === null ? '—'
        : heldPlans.count > 0 ? `${heldPlans.partial ? 'At least ' : ''}${plural(heldPlans.count, 'plan')} held`
          : heldPlans.partial ? 'None held in the plans read' : 'No plan held',
      hint: heldPlans?.partial ? `Only the first ${PLAN_PAGE} plans under way were read`
        : heldPlans?.count ? 'Each plan says why in FBA shipments' : undefined,
      tone: heldPlans?.count ? 'warning' : undefined,
    },
    {
      label: 'Restock report',
      value: restockText(restock, answer?.pool.markets ?? [], i.opts?.now),
      hint: restock ? `older than ${restock.staleDays} d: stale` : undefined,
    },
    answer ? stockReadItem(answer.fbaSync, i.opts, fbaNumbersOnRecord(answer.rows)) : { label: STOCK_READ_LABEL, value: '—' },
  ]
}

/* ── the FBA stock read (`fbaSync`) ───────────────────────────────────────────────────────────── */

export const STOCK_READ_LABEL = 'FBA stock read'

/** Why the last read failed: Nexus's saved message, else its error count; always one sentence. */
export function stockReadFailure(sync: FbaSync): string {
  const message = sync.errorMessage?.trim()
  if (message) return /[.!?]$/.test(message) ? message : `${message}.`
  if (sync.errorCount) return `The read ended with ${plural(sync.errorCount, 'error')}.`
  return 'The read failed; Nexus saved no reason.'
}

/**
 * The SKUs whose FBA available or in transit is above 0: numbers Nexus holds for Amazon's FBA stock. They can be there
 * with no read run on record (an import, an older read): then the time of the read is unknown, but "not read" is untrue.
 */
export const fbaNumbersOnRecord = (rows: readonly Pick<FbaSkuRow, 'fbaAvailable' | 'fbaInTransit'>[]): number =>
  rows.filter((r) => r.fbaAvailable > 0 || r.fbaInTransit > 0).length

/**
 * The Status card's "FBA stock read" (board F01 "FBA stock read  Today 05:45"): the last read's start time, a failed
 * read in words. No run on record: "Read time unknown" when FBA numbers are on record (`onRecord` SKUs), else "Not read
 * yet" (never the request's time, never an interval Nexus does not know).
 */
export function stockReadItem(sync: FbaSync | undefined, opts?: TimeOptions, onRecord = 0): StatusItem {
  const s = sync ?? NO_FBA_SYNC
  if (!s.lastRunAt && onRecord > 0) {
    return { label: STOCK_READ_LABEL, value: 'Read time unknown', hint: `Nexus holds FBA numbers for ${plural(onRecord, 'SKU')} but no FBA stock read on record, so it cannot say when they were read` }
  }
  if (!s.lastRunAt) return { label: STOCK_READ_LABEL, value: 'Not read yet', hint: 'Nexus has no read of Amazon’s FBA stock on record' }
  const at = whenWords(s.lastRunAt, opts)
  if (s.failed) return { label: STOCK_READ_LABEL, value: `Failed at ${whenInSentence(s.lastRunAt, opts)}`, hint: stockReadFailure(s), tone: 'danger' }
  if (s.status === 'RUNNING' && !s.finishedAt) return { label: STOCK_READ_LABEL, value: at, hint: 'Reading now' }
  return { label: STOCK_READ_LABEL, value: at }
}

/**
 * The read in a sentence's words: "FBA stock read today 05:45", "FBA stock read failed at today 05:45", "FBA stock not read yet";
 * no run on record but FBA numbers there (`onRecord` > 0): "FBA stock read time unknown".
 */
export function stockReadWords(sync: FbaSync | undefined, opts?: TimeOptions, onRecord = 0): string {
  const s = sync ?? NO_FBA_SYNC
  if (!s.lastRunAt) return onRecord > 0 ? 'FBA stock read time unknown' : 'FBA stock not read yet'
  const at = whenInSentence(s.lastRunAt, opts)
  return s.failed ? `FBA stock read failed at ${at}` : `FBA stock read ${at}`
}

/** A failed read (board F08 "FBA stock read failed at 05:45"): the reason, and that the numbers may be older. */
export function stockReadBanner(sync: FbaSync | undefined, opts?: TimeOptions): StateBanner | null {
  if (!sync?.failed || !sync.lastRunAt) return null
  return {
    tone: 'warning',
    title: `FBA stock read failed at ${whenInSentence(sync.lastRunAt, opts)}`,
    text: `${stockReadFailure(sync)} FBA available and in transit below may be from an earlier read.`,
  }
}

/* ── Drafts waiting ───────────────────────────────────────────────────────────────────────────── */

export interface DraftRow {
  id: string
  name: string
  madeBy: string
  route: string
  skus: number
  units: number
  made: string
  /** The draft's review page (U12 PR 3, board F05). */
  reviewHref: string
  fnskuHref: string
  /** Phone card: "2 SKUs · 7 units". */
  sizeText: string
  /** "12.4 kg" / "—", and "2 lines without a weight" ('' when every line weighs). */
  weight: string
  weightSub: string
  /** "123.40" (no currency: Product stores none) / "—", and "1 line without a cost". */
  cost: string
  costSub: string
}

/** The plan lists' cost column. ONE place: the Owner ruled (12-11) FBA value = "Cost price", with no currency sign. */
export const COST_PRICE_LABEL = 'Cost price'
export const WEIGHT_LABEL = 'Weight'

const linesWithout = (n: number | undefined, what: string): string => (n ? `${plural(n, 'line')} without a ${what}` : '')

/** Σ qty × weight: "12.4 kg"; null (no line weighs) or not sent → "—", never 0. */
export function weightText(kg: number | null | undefined): string {
  if (kg === null || kg === undefined || !Number.isFinite(kg)) return '—'
  return `${kg.toLocaleString('en-GB', { maximumFractionDigits: kg > 0 && kg < 0.01 ? 3 : 2 })} kg`
}

/** Σ qty × cost price, 2 decimals, NO currency sign; null or not sent → "—", never 0. */
export function costText(total: number | null | undefined): string {
  if (total === null || total === undefined || !Number.isFinite(total)) return '—'
  return total.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export function draftRow(plan: FbaPlanView, opts: TimeOptions = {}): DraftRow {
  return {
    id: plan.id,
    name: planName(plan),
    madeBy: plan.source === 'claude' ? 'Made by Claude, for a person to send' : 'Made by a person',
    route: `${plan.from?.code || plan.from?.name || '—'} → ${plan.market ? `Amazon ${plan.market}` : '—'}`,
    skus: plan.skus,
    units: plan.units,
    made: whenWords(plan.createdAt, opts),
    reviewHref: draftReviewHref(plan.id),
    fnskuHref: fnskuHref(plan.id),
    sizeText: `${plural(plan.skus, 'SKU')} · ${plural(plan.units, 'unit')}`,
    weight: weightText(plan.totalWeightKg),
    weightSub: linesWithout(plan.weightMissingLines, 'weight'),
    cost: costText(plan.totalCostPrice),
    costSub: linesWithout(plan.costMissingLines, 'cost'),
  }
}

export const draftsCount = (n: number): string => `${plural(n, 'draft')} in FBA shipments · not sent to Amazon`
export const DRAFTS_FOOT = 'One open draft per business, From warehouse and market.'
export const DRAFTS_EMPTY = {
  title: 'No drafts waiting',
  description: 'Send to FBA… in a product’s Matrix, or New draft in FBA shipments, starts one. A rule will make drafts here later.',
} as const

/* ── SKUs to send ─────────────────────────────────────────────────────────────────────────────── */

export interface SkuRowView {
  id: string
  sku: string
  name: string
  /** The Product cell's first line: the product's title, else its SKU (see `productTitle`). */
  title: string
  /** The product's thumbnail; null → the DS Thumbnail's empty box. */
  image: string | null
  band: FbaBand
  bandWord: string
  tone: Tone
  cover: string
  available: string
  inTransit: string
  open: string
  /** "plan 12 + draft 6"; '' when nothing is planned. */
  openSub: string
  speed: string
  amazonSays: string
  ours: string
  /** Today's run · rule: no rule covers any SKU yet; a skipped SKU says why. */
  result: string
  resultTone: Tone
  resultSub: string
  /** The skip's or flag's full sentence (the result's tip). */
  why: string | null
}

const n0 = (n: number) => n.toLocaleString('en-GB')
const n1 = (n: number) => (Math.round(n * 10) / 10).toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

/**
 * A Product cell's first line (boards F01 / F03 / F04, like MCF and Removals): the product's title, the SKU under it.
 * The FBA SKU read sends the product's name only, no variant of its own, so the title is that name as stored (it
 * carries "· Black · S" only when the name does); no name → the SKU.
 */
export const productTitle = (row: Pick<FbaSkuRow, 'name' | 'sku'>): string => row.name?.trim() || row.sku

export function skuRowView(row: FbaSkuRow, band: FbaBand): SkuRowView {
  const skip = row.skip
  return {
    id: row.productId,
    sku: row.sku,
    name: row.name ?? '',
    title: productTitle(row),
    image: row.thumbnailUrl ?? null,
    band,
    bandWord: BAND_WORDS[band],
    tone: BAND_TONE[band],
    cover: row.fbaCover === null ? '—' : days(row.fbaCover),
    available: n0(row.fbaAvailable),
    inTransit: n0(row.fbaInTransit),
    open: n0(row.inOpenPlansOrDrafts),
    openSub: [row.inOpenPlans ? `plan ${n0(row.inOpenPlans)}` : '', row.inDrafts ? `draft ${n0(row.inDrafts)}` : ''].filter(Boolean).join(' + '),
    speed: n1(row.speed),
    amazonSays: row.amazonSays?.qty != null ? n0(row.amazonSays.qty) : '—',
    ours: skip || !row.ours ? '—' : n0(row.ours.units),
    result: skip ? (skip.code === 'INBOUND_STALE' ? 'Skipped: data stale' : 'Skipped: no case size') : 'No rule',
    resultTone: skip ? 'warning' : 'neutral',
    resultSub: 'Rules come later',
    why: skip?.words ?? (row.flags.length ? row.flags.map((f) => f.words).join(' ') : null),
  }
}

/** The SKUs tab: every SKU at or under the reorder point (or the pressed band's), lowest cover first. */
export function skuRows(answer: Pick<FbaSkuAnswer, 'rows' | 'settings'>, band: BandFilter | null): SkuRowView[] {
  const want = band ? BAND_OF_FILTER[band] : null
  return answer.rows
    .flatMap((row) => {
      const b = rowBand(row, answer.settings)
      if (!b || b === 'OK' || (want && b !== want)) return []
      return [{ row, b }]
    })
    .sort((x, y) => (x.row.fbaCover ?? 0) - (y.row.fbaCover ?? 0) || x.row.sku.localeCompare(y.row.sku))
    .map(({ row, b }) => skuRowView(row, b))
}

export function skusCount(n: number, band: BandFilter | null, settings: FbaSendSettings | null, capped = false): string {
  const skus = capped ? `${countText(n, true)} SKUs` : plural(n, 'SKU')
  if (!band) return `${skus} at or under the reorder point`
  return `${skus} · ${BAND_WORDS[BAND_OF_FILTER[band]]}: ${bandHint(band, settings)}`
}

export const SKUS_FOOT = 'EU pool. Amazon sales a day = Amazon FBA units a day over the speed window, all pool markets.'
export const SKUS_EMPTY = {
  title: 'No SKU at or under the reorder point',
  description: 'Every FBA SKU has more cover at Amazon than the reorder point.',
} as const
export const SKUS_EMPTY_BAND = (band: BandFilter): { title: string; description: string } => ({
  title: `No SKU in ${BAND_WORDS[BAND_OF_FILTER[band]]}`,
  description: 'Press the tile again to see every SKU at or under the reorder point.',
})

/** The SKU read's refusal as the tab's empty state (F08 words). */
export function skuRefusalState(refusal: SkuRefusal, message: string): { title: string; description: string; retry: boolean } {
  switch (refusal) {
    case 'forbidden': return { title: 'You cannot see FBA cover', description: NO_SKU_PERMISSION, retry: false }
    case 'noPool': return { title: 'No Amazon FBA stock location', description: 'This business has no FBA pool yet, so there is no FBA cover to work out. Send a first shipment by hand in FBA shipments.', retry: false }
    case 'noFrom': return { title: 'No default warehouse', description: 'The send quantity needs a From warehouse. Set a default warehouse for this business.', retry: false }
    case 'unknownFrom': return { title: 'The From warehouse is not there', description: message, retry: false }
    default: return { title: 'FBA cover could not be read', description: `${message} Nothing was changed.`, retry: true }
  }
}

/* ── states (board F08, Today half + the read's own) ──────────────────────────────────────────── */

export interface StateBanner { tone: 'info' | 'warning' | 'danger'; title: string; text: string }

const listed = (skus: readonly string[], max = 3): string =>
  skus.length <= max ? skus.join(', ') : `${skus.slice(0, max).join(', ')} and ${skus.length - max} more`

/** SKUs the R-14 maths skipped, one banner per reason (F08 "FBA data old", "SKU without a case size"). */
export function skipBanners(rows: readonly FbaSkuRow[]): StateBanner[] {
  const stale = rows.filter((r) => r.skip?.code === 'INBOUND_STALE').map((r) => r.sku)
  const noCase = rows.filter((r) => r.skip?.code === 'NO_CASE_SIZE').map((r) => r.sku)
  const out: StateBanner[] = []
  if (stale.length) {
    out.push({
      tone: 'warning',
      title: `${stale.length === 1 ? stale[0] : plural(stale.length, 'SKU')} skipped: data stale`,
      text: `Amazon’s FBA in transit numbers of ${listed(stale)} are older than 48 h, so they are not counted and no send quantity is worked out until the next fresh read.`,
    })
  }
  if (noCase.length) {
    out.push({
      tone: 'warning',
      title: `${noCase.length === 1 ? `${noCase[0]} has` : `${plural(noCase.length, 'SKU')} have`} no sealed case free`,
      text: `Case only is set, but ${listed(noCase)} ${noCase.length === 1 ? 'has' : 'have'} no sealed case free at the From warehouse. Add a case size in the product’s packaging, or send loose.`,
    })
  }
  return out
}

/** Markets whose Restock report is old or was never read (F08 "Restock report old"); only the pool's markets. */
export function restockBanner(status: RestockStatus | null, poolMarkets: readonly string[], now = Date.now()): StateBanner | null {
  if (!status) return null
  const mine = status.markets.filter((m) => !poolMarkets.length || poolMarkets.includes(m.market))
  const old = mine.filter((m) => !m.fresh)
  if (!old.length) return null
  const fresh = mine.filter((m) => m.fresh).flatMap((m) => { const age = ageDays(m.lastReadAt, now); return age === null ? [] : [`${m.market} ${days(age)}`] })
  const word = (m: RestockMarket) => { const age = ageDays(m.lastReadAt, now); return age === null ? `${m.market} was never read` : `${m.market} is ${plural(age, 'day')} old` }
  return {
    tone: 'warning',
    title: old.length === 1 ? `Amazon says for ${word(old[0])}` : `Amazon says is old for ${old.map((m) => m.market).join(', ')}`,
    text: `Amazon’s Restock report for ${old.map(word).join(', ')}, so its number is not shown (a report older than ${status.staleDays} days is stale).${fresh.length ? ` ${fresh.join(' and ')} ${fresh.length === 1 ? 'is' : 'are'} fresh.` : ''} The report is read once a day.`,
  }
}

/** The plans under way as read: how many are Held, and whether every plan was read (one page of the list). */
export interface HeldCount { count: number; partial: boolean }
export function heldCount(plans: readonly Pick<FbaPlanView, 'status'>[], more: boolean): HeldCount {
  return { count: plans.filter((p) => p.status === 'HELD').length, partial: more }
}

const HELD_DEFAULT = 'Nexus is not sending it to Amazon now. It goes on by itself when it may.'

/**
 * Plans Held (F08). Held has more than one cause (Amazon writes off, a rate limit, a sign-in to renew): the title names
 * none, each plan says its own in the body. A list read in part says "at least".
 */
export function heldBanner(plans: readonly Pick<FbaPlanView, 'status' | 'message' | 'name' | 'id'>[], partial = false): StateBanner | null {
  const held = plans.filter((p) => p.status === 'HELD')
  if (!held.length) return null
  const n = held.length
  const lines = held.slice(0, 3).map((p) => `${planName(p)}: ${p.message?.trim() || HELD_DEFAULT}`)
  const more = n > 3 ? ` And ${plural(n - 3, 'more plan')}.` : ''
  return {
    tone: 'warning',
    title: `Held: ${partial ? 'at least ' : ''}${n === 1 ? '1 plan waits' : `${plural(n, 'plan')} wait`}`,
    text: `${lines.join(' ')}${more}${partial ? ' Not every plan under way was read.' : ''}`,
  }
}

export const TRUNCATED = 'Only the first 2,000 FBA SKUs are read: the counts are at least these.'

/** One page of each plan list is read (FBA shipments pages the rest). */
export const PLAN_PAGE = 50

/** A count of a read that stopped at its cap: "12+"; else the number. */
export const countText = (n: number, capped: boolean): string => `${n.toLocaleString('en-GB')}${capped ? '+' : ''}`

/** What failed, in the person's words: a refusal names the permission (no retry); anything else can be read again. */
export type ReadName = 'drafts' | 'active' | 'restock' | 'skus'
const READ_WHAT: Record<ReadName, string> = {
  drafts: 'The drafts', active: 'The plans under way', restock: 'The Restock report status', skus: 'FBA cover',
}
export function readFailure(read: ReadName, status: number | null, error: string, hasOld: boolean): { title: string; text: string; retry: boolean } {
  if (status === 403) {
    const text = read === 'drafts' || read === 'active'
      ? needsPermission('Manage inbound', 'see FBA drafts and plans')
      : needsPermission('View replenishment', read === 'restock' ? 'see the Restock report' : 'see FBA cover and what to send')
    return { title: `${READ_WHAT[read]} cannot be shown`, text, retry: false }
  }
  return {
    title: `${READ_WHAT[read]} could not be read${hasOld ? ' again' : ''}`,
    text: `${error}${hasOld ? ' What shows is from the last read.' : ''} Nothing was changed.`,
    retry: true,
  }
}

/** The markets the "Amazon says" select offers: the pool's, and the one the answer is for when it is not one of them. */
export function marketOptions(answer: Pick<FbaSkuAnswer, 'market' | 'pool'>): string[] {
  return [...new Set([...answer.pool.markets, answer.market])]
}

/* ── links and keys ───────────────────────────────────────────────────────────────────────────── */

export const LINKS = {
  fbaShipments: outboundHref('fbaShipments'),
  activePlans: outboundHref('fbaShipments', { view: 'active' }),
  allDrafts: outboundHref('fbaShipments', { view: 'drafts' }),
  stockFba: crossLinkHref('stockFba'),
  restock: crossLinkHref('replenishFba'),
  home: AUTO_PATH,
  settings: `${AUTO_PATH}/settings`,
  newRule: `${AUTO_PATH}/rules/new`,
  runs: `${AUTO_PATH}/runs`,
} as const

/** The FBA plan list's tabs, as the plans read names them. */
export const PLAN_VIEWS: readonly FbaPlanListView[] = FBA_PLAN_VIEWS

export interface KeyHintLine { keyLabel: string; label: string }
export function keyHints(tab: AutoTab): KeyHintLine[] {
  return [
    { keyLabel: 'j', label: 'Next row' },
    { keyLabel: 'k', label: 'Previous row' },
    ...(tab === 'drafts' ? [{ keyLabel: 'Enter', label: 'Review the draft' }] : []),
    ...(tab === 'skus' ? [{ keyLabel: 'Enter', label: 'Explain the numbers' }] : []),
    { keyLabel: '1–3', label: 'Tabs' },
  ]
}

/** Keys 1–3 → the tab; anything else null. */
export const tabForKey = (key: string): AutoTab | null => (key === '1' || key === '2' || key === '3' ? AUTO_TABS[Number(key) - 1].id : null)

export const RULES_COUNT = 'No rules yet · first match wins, top to bottom'
export const RULES_FOOT = 'One target market per rule: the EU pool need is worked out once.'
export const RULES_EMPTY = {
  title: 'No FBA rules',
  description: 'A rule will say which products, from which warehouse, to which Amazon market. New rules start OFF.',
} as const
