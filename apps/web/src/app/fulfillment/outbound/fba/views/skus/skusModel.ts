/**
 * FBA home › SKUs view (`?view=skus`, `&band=`, `&sku=` the SKU window; visual pass spec P2 §B3, boards F03FbaSkuSettings,
 * F04FbaCalculator) — the pure part: the address, the reads, the rows (band, cover, runway, need, Ours, Amazon says, rule,
 * last run, flag), the band strip, the window's numbers. Framework-free: the tests import it in Node.
 *
 * Reads (GET only; nothing here writes, least of all an FBA quantity):
 *   [Q]  /api/fulfillment/replenishment/fba              every FBA SKU's numbers, live (the shared `fbaSendQty`)
 *   [R]  /api/fba/inbound/automation/rules               the rules (market, scope, overrides, last run)
 *   [RL] /api/fba/inbound/automation/runs/:id            the SKU lines of each rule's last run (rule + last run columns)
 *   [H]  /api/fba/inbound/automation/skus/:id/history    the window's last runs (stored numbers)
 *   [P]  /api/fba/inbound/automation/proposals?status=PENDING   which open proposal holds the SKU ("Open the proposal")
 * Amazon's Restock number is advice only ("Amazon says"); it is never used in the maths.
 */
import {
  FBA_SKIP_WORDS, fbaRuleSettings, fbaSendQty, fbaTargetDays, type FbaBand, type FbaNotRead, type FbaPackMode, type FbaRounding,
  type FbaSendQtyResult, type FbaSendSettings,
} from '@nexus/shared/fba-send-qty'
import type { CaseCount } from '@nexus/shared/stock-cases'
import type { Tone } from '@/design-system/primitives'

import { whenWords } from '../../../../_lib/whenWords'
import { needsPermission } from '../../../../_lib/heldWords'
import { crossLinkHref } from '../../../../_area/links'
import { FBA_HOME } from '../../../_lib/fbaLegacyRedirect'
import { needPress } from '../../send/fromNeed'
import { SUPPLY_LEVEL_WORDS, type SupplyLevel } from '@nexus/shared/supply-status'
import { fbaBandLevel, fbaBandRank, fbaBandTone, fbaBandWords, fbaRunwayZones, fbaSupplyLevel, isFbaBand } from '../fbaBand'
import { fbaLevelTone, fbaLevelWords } from '../fbaLevel'
import { needWaterfall, type NeedWaterfallStep } from '../fbaWaterfall'
import {
  advice, casePack, forecastFacts, forecastHead, lastNight, minMaxText, parseSupplyLevel, parseWindowTab, runwayLine, sealedCasesText, sendLine, supplyKey,
  type AdviceView, type CasePackView, type SendLineView, type WindowTab,
} from './skusV3'

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
const n0 = (n: number) => Math.round(n).toLocaleString('en-GB')
const n1 = (n: number) => (Math.round(n * 10) / 10).toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? v as Record<string, unknown> : {})
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

/* ── the address ──────────────────────────────────────────────────────────────────────────────── */

/** The band filter (`&band=`): the one ladder (`fbaBand.ts`); Low = the server's HIGH and REORDER. */
export const BAND_KEYS = ['critical', 'low', 'ok'] as const
export type BandKey = (typeof BAND_KEYS)[number]
export const DECISION_KEYS = ['proposed', 'observed', 'in-draft', 'ok', 'skipped', 'capped', 'too-small', 'none'] as const
export type DecisionKey = (typeof DECISION_KEYS)[number]

/** The SKU window's Supply story tab (FW-14, board X13: `&tab=supply`); v3 (F40) adds Forecast, Case pack and Runs. */
export const SUPPLY_TAB = 'supply'
export type SkuWindowTab = Exclude<WindowTab, 'overview'>

export interface SkusParams {
  /** The search box: SKU or name. */
  q: string
  /** The old band filter (`&band=`, Proposals' strip); v3 reads it as the Supply filter of the same level. */
  band: BandKey | null
  /** The Supply filter (F39 strip and chip, `&supply=`): the SKU's level at Amazon. */
  supply: SupplyLevel | null
  /** The market "Amazon says" and the pool read for (two letters); null = the server's default. */
  market: string | null
  /** The Rule filter: a rule id, or 'none' (no rule covers the SKU). */
  rule: string | null
  decision: DecisionKey | null
  /** The SKU window; the old address `?calc=` is read the same. */
  sku: string | null
  /** '1' = only the SKUs whose Amazon number was not read (with a rule or not). */
  unread: '1' | null
  /** The SKU window's tab: null = Overview; 'supply' = the Supply story (FW-14, X13); F40 forecast · case · runs. */
  tab: SkuWindowTab | null
}

const marketOf = (raw: string | null): string | null => {
  const m = (raw ?? '').trim().toUpperCase()
  return /^[A-Z]{2}$/.test(m) ? m : null
}
const oneOf = <T extends string>(list: readonly T[], raw: string | null): T | null => {
  const v = (raw ?? '').trim().toLowerCase()
  return (list as readonly string[]).includes(v) ? v as T : null
}

/** The address keys this view owns (`rule` is the Rules view's window, so the Rule filter is `srule`). */
export const SKU_KEYS = { q: 'q', band: 'band', supply: 'supply', market: 'market', rule: 'srule', decision: 'decision', sku: 'sku', unread: 'unread', tab: 'tab' } as const

export function parseSkusParams(query: string): SkusParams {
  const p = new URLSearchParams(query)
  const sku = (p.get('sku') ?? p.get('calc') ?? '').trim()
  // An address saved before the one ladder (`band=high|reorder`) opens Low.
  const band = oneOf(BAND_KEYS, /^\s*(high|reorder)\s*$/i.test(p.get('band') ?? '') ? 'low' : p.get('band'))
  return {
    q: (p.get('q') ?? '').trim(),
    band,
    supply: parseSupplyLevel(p.get('supply')) ?? parseSupplyLevel(band),
    market: marketOf(p.get('market')),
    rule: (p.get('srule') ?? '').trim() || null,
    decision: oneOf(DECISION_KEYS, p.get('decision')),
    sku: sku || null,
    unread: p.get('unread') === '1' ? '1' : null,
    // Only with a window open (the plan window's own `tab` lives beside `plan=`).
    tab: sku ? parseWindowTab(p.get('tab')) : null,
  }
}

/**
 * A change as address keys for `ctx.setParams` (null drops a key). Opening or closing the window drops the old `calc`,
 * and the window's tab unless the change names one (▲ / ▼ pass the tab on).
 */
export function skusChange(change: Partial<SkusParams>): Record<string, string | null> {
  const out: Record<string, string | null> = {}
  for (const [k, v] of Object.entries(change) as [keyof SkusParams, string | null | undefined][]) {
    if (v === undefined) continue
    out[SKU_KEYS[k]] = typeof v === 'string' ? (k === 'supply' ? supplyKey(v as SupplyLevel) : v.trim()) || null : null
  }
  // The Supply filter replaces the old band filter it was read from.
  if (change.supply !== undefined) out.band = null
  if (change.sku !== undefined) {
    out.calc = null
    if (change.tab === undefined) out.tab = null
  }
  return out
}

/** The SKU window of one SKU (the old FBA automation page's Explain links here). */
export const skuWindowHref = (sku: string, market?: string | null): string => {
  const m = marketOf(market ?? null)
  return `${FBA_HOME}?view=skus&sku=${encodeURIComponent(sku)}${m ? `&market=${m}` : ''}`
}

/** The Supply story of one SKU: its window on that tab (a capped proposal line links here, X12). */
export const supplyStoryHref = (sku: string, market?: string | null): string => `${skuWindowHref(sku, market)}&tab=${SUPPLY_TAB}`

/**
 * The markets to read: the asked one; else every market a rule names (A–Z), so a SKU a proposal is about is in the list
 * whatever its market; else the server's default (null) when no rule is read.
 */
export function marketsToRead(asked: string | null, rules: readonly Pick<AutoRule, 'market'>[] | null): (string | null)[] {
  if (asked) return [asked]
  const named = [...new Set((rules ?? []).map((r) => marketOf(r.market)).filter((m): m is string => !!m))].sort()
  return named.length ? named : [null]
}

/**
 * The window's row of a SKU read in several markets: the asked market's; else the one whose rule runs; else the first.
 * Null when no read has the SKU.
 */
export function windowRow<A extends Pick<FbaSkuAnswer, 'market' | 'rows'>>(sku: string, answers: readonly A[], rows: readonly Pick<SkuRowView, 'sku' | 'market' | 'inRun'>[], market: string | null): { row: FbaSkuRow; answer: A } | null {
  const has = answers.filter((a) => a.rows.some((r) => r.sku === sku))
  if (has.length === 0) return null
  const running = rows.find((r) => r.sku === sku && r.inRun)?.market
  const pick = has.find((a) => a.market === market) ?? has.find((a) => a.market === running) ?? has[0]
  return { row: pick.rows.find((r) => r.sku === sku)!, answer: pick }
}

/* ── the reads ────────────────────────────────────────────────────────────────────────────────── */

/** One SKU row as `GET /fulfillment/replenishment/fba` sends it (apps/api fba-send-qty.service.ts `FbaSendQtyRow`). */
export interface FbaSkuRow extends FbaSendQtyResult {
  productId: string
  sku: string
  name: string | null
  thumbnailUrl?: string | null
  /** Amazon's Restock advice; never used in the maths. */
  amazonSays: { qty: number | null; market: string; daysOfSupply: number | null; asOf: string } | null
  sendQty: number | null
  /** The inputs the server read (apps/api `FbaSendQtyRow`); a row without them keeps the server's numbers. */
  amazonInTransit?: number
  markedShipped?: number
  fromAvailable?: number
  fromFreeSealed?: CaseCount[]
  inOpenDraftsFromHere?: number
  ownChannelsPerDay?: number
}

export interface FbaSkuAnswer {
  from: { id: string; code: string }
  market: string
  pool: { locationId: string; code: string; markets: string[] }
  settings: FbaSendSettings
  settingsSource: 'BUSINESS' | 'DEFAULTS'
  speedWindowDays: number
  generatedAt: string
  truncated: boolean
  rows: FbaSkuRow[]
}

/** Why [Q] gave no rows: the server's own refusals (fba-send-qty.service `FbaSendQtyError`) and the rest. */
export type SkuRefusal = 'forbidden' | 'noPool' | 'noFrom' | 'unknownFrom' | 'failed'
export type SkuRead = { ok: true; answer: FbaSkuAnswer } | { ok: false; refusal: SkuRefusal; message: string }

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const looksLikeRow = (v: unknown): v is FbaSkuRow =>
  isRecord(v) && typeof v.productId === 'string' && typeof v.sku === 'string' && typeof v.fbaAvailable === 'number' && Array.isArray(v.flags) && Array.isArray(v.steps)

/** [Q]'s answer: rows that look right, or the refusal in its own words. */
export function readSkuAnswer(status: number, body: unknown): SkuRead {
  if (status >= 200 && status < 300 && isRecord(body) && Array.isArray(body.rows) && isRecord(body.settings) && isRecord(body.pool) && isRecord(body.from)) {
    const pool = body.pool
    return {
      ok: true,
      answer: {
        ...(body as unknown as FbaSkuAnswer),
        pool: { ...(pool as unknown as FbaSkuAnswer['pool']), markets: arr(pool.markets).filter((m): m is string => typeof m === 'string') },
        rows: body.rows.filter(looksLikeRow),
      },
    }
  }
  const code = isRecord(body) && typeof body.code === 'string' ? body.code : ''
  const refusal: SkuRefusal = status === 403 ? 'forbidden' : code === 'NO_FBA_POOL' ? 'noPool' : code === 'NO_FROM' ? 'noFrom' : code === 'UNKNOWN_FROM' ? 'unknownFrom' : 'failed'
  const message = isRecord(body) && typeof body.error === 'string' && body.error.trim() ? body.error : `Nexus answered ${status}.`
  return { ok: false, refusal, message }
}

/** [Q]'s refusal as the list's empty state. */
export function skuRefusalState(refusal: SkuRefusal, message: string): { title: string; description: string; retry: boolean } {
  switch (refusal) {
    case 'forbidden': return { title: 'You cannot see FBA cover', description: needsPermission('View replenishment', 'see FBA cover and what to send'), retry: false }
    case 'noPool': return { title: 'No Amazon FBA stock location', description: 'This business has no FBA pool yet, so there is no FBA cover to work out. Send a first shipment by hand in FBA shipments.', retry: false }
    case 'noFrom': return { title: 'No default warehouse', description: 'The send quantity needs a From warehouse. Set a default warehouse for this business.', retry: false }
    case 'unknownFrom': return { title: 'The From warehouse is not there', description: message, retry: false }
    default: return { title: 'FBA cover could not be read', description: `${message} Nothing was changed.`, retry: true }
  }
}

/** The product's title, else its SKU. */
export const productTitle = (row: Pick<FbaSkuRow, 'name' | 'sku'>): string => row.name?.trim() || row.sku

const AUTOMATION_READS = '/api/fba/inbound/automation'
export const READS = {
  skus: (market: string | null) => `/api/fulfillment/replenishment/fba${market ? `?market=${encodeURIComponent(market)}` : ''}`,
  // A read (GET); the keyed POST (a new rule) lives in the Rules view (command-key contract).
  rules: () => `${AUTOMATION_READS}/rules`,
  run: (id: string) => `/api/fba/inbound/automation/runs/${encodeURIComponent(id)}?limit=500`,
  history: (productId: string) => `/api/fba/inbound/automation/skus/${encodeURIComponent(productId)}/history?days=60`,
  pending: () => '/api/fba/inbound/automation/proposals?status=PENDING&limit=100',
} as const

export interface AutoRule {
  id: string
  name: string
  level: string
  scope: string
  market: string
  brands: string[]
  productIds: string[]
  overrides: Partial<FbaSendSettings>
  maxUnitsPerSku: number | null
  createdAt: string
  lastRunId: string | null
}

/** `GET …/automation/rules` → the rules; null when the answer is not one. */
export function readRules(status: number, body: unknown): AutoRule[] | null {
  if (status !== 200) return null
  const list = obj(body).rules
  if (!Array.isArray(list)) return null
  return list.flatMap((raw): AutoRule[] => {
    const r = obj(raw)
    const id = str(r.id)
    if (!id) return []
    return [{
      id,
      name: str(r.name) ?? id,
      level: str(r.level) ?? 'OFF',
      scope: str(r.scope) ?? 'BUSINESS',
      market: str(r.market) ?? '',
      brands: arr(r.brands).filter((b): b is string => typeof b === 'string'),
      productIds: arr(r.productIds).filter((b): b is string => typeof b === 'string'),
      overrides: obj(r.overrides) as Partial<FbaSendSettings>,
      maxUnitsPerSku: num(r.maxUnitsPerSku),
      createdAt: str(r.createdAt) ?? '',
      lastRunId: str(obj(r.lastRun).id),
    }]
  })
}

/** One SKU's line of a run, as stored ([RL] and [H]). */
export interface RunLine {
  id: string
  productId: string
  runId: string
  ruleId: string
  runDay: string
  band: FbaBand | null
  cover: number | null
  need: number | null
  ours: number | null
  decision: string
  reason: string | null
}

const bandOf = (v: unknown): FbaBand | null => (isFbaBand(v) ? v : null)

function lineOf(raw: unknown, run: { id: string | null; ruleId: string | null; runDay: string | null }): RunLine | null {
  const s = obj(raw)
  const productId = str(s.productId)
  const runId = str(s.runId) ?? run.id
  const ruleId = str(s.ruleId) ?? run.ruleId
  const runDay = str(s.runDay) ?? run.runDay
  if (!productId || !runId || !ruleId || !runDay) return null
  return {
    id: str(s.id) ?? `${runId}:${productId}`, productId, runId, ruleId, runDay, band: bandOf(s.band), cover: num(s.cover), need: num(s.need),
    ours: num(s.ours), decision: str(s.decision) ?? 'OK', reason: str(s.reason),
  }
}

/** `GET …/runs/:id` → its SKU lines. */
export function readRunLines(status: number, body: unknown): RunLine[] {
  if (status !== 200) return []
  const run = obj(obj(body).run)
  const head = { id: str(run.id), ruleId: str(run.ruleId), runDay: str(run.runDay) }
  return arr(obj(body).skus).flatMap((s) => lineOf(s, head) ?? [])
}

/**
 * `GET …/skus/:id/history` → the lines, newest first; null when the answer is not one. The server names the product once,
 * at the top (`{ productId, history: [...] }`), not on each line: a line takes it from there.
 */
export function readHistory(status: number, body: unknown): RunLine[] | null {
  if (status !== 200 || !Array.isArray(obj(body).history)) return null
  const productId = str(obj(body).productId)
  return arr(obj(body).history).flatMap((raw) => {
    const line = obj(raw)
    return lineOf(line.productId === undefined && productId ? { ...line, productId } : line, { id: null, ruleId: null, runDay: null }) ?? []
  }).reverse()
}

export interface PendingProposal { id: string; runId: string | null; productIds: string[] }

/** `GET …/proposals?status=PENDING` → the open cards and their SKUs (lines a person took out do not count). */
export function readPending(status: number, body: unknown): PendingProposal[] {
  if (status !== 200) return []
  return arr(obj(body).proposals).flatMap((raw): PendingProposal[] => {
    const p = obj(raw)
    const id = str(p.id)
    if (!id) return []
    const productIds = arr(p.lines).flatMap((l) => { const o = obj(l); return o.skipped === true ? [] : str(o.productId) ?? [] })
    return [{ id, runId: str(p.runId), productIds }]
  })
}

/* ── words ────────────────────────────────────────────────────────────────────────────────────── */

export const COPY = {
  search: 'Search a SKU',
  clear: 'Clear',
  market: 'Market',
  rule: 'Rule',
  open: 'Open the SKU window',
  close: 'Close',
  editRule: 'Edit the rule',
  makeRule: 'Make a rule',
  showMaths: 'Show the maths',
  lastRuns: 'Last runs (stored numbers)',
  versus: 'Amazon restock advice vs ours',
  rulesFailed: 'Rules and last runs could not be read',
} as const

/** The band filter's key of a server band (HIGH and REORDER → low). */
const bandKeyOf = (band: FbaBand): BandKey => fbaBandLevel(band).toLowerCase() as BandKey

const PACK_WORDS: Record<FbaPackMode, string> = { CASE_AND_LOOSE: 'Case + loose', CASE_ONLY: 'Case only', LOOSE_ONLY: 'Loose only' }
const ROUND_WORDS: Record<FbaRounding, string> = { UP: 'round up', DOWN: 'round down', NEAREST: 'round to nearest' }

/** A rule by its own name, as Rules and Proposals say it ("AIREON vest L → Amazon IT"). */
export const ruleWords = (rule: Pick<AutoRule, 'name'>): string => rule.name

/** The numbers a SKU under this rule works with: the business's with the rule's own laid over (the run's one source). */
export const settingsFor = (rule: Pick<AutoRule, 'overrides'> | null, base: FbaSendSettings): FbaSendSettings =>
  rule ? fbaRuleSettings(base, rule.overrides) : base

/** True when the rule changes any number of the maths (then the SKU's numbers are worked out again with them). */
export const ownNumbers = (rule: Pick<AutoRule, 'overrides'> | null): boolean => !!rule && Object.keys(rule.overrides ?? {}).length > 0

/** The rule's line in the window: "Case only, round up · target 51 d (default) · max 240 a SKU · level Watch". */
export function ruleLine(rule: AutoRule, base: FbaSendSettings): string {
  const s = settingsFor(rule, base)
  const own = ['daysToAmazon', 'safetyDays', 'targetCoverDays'].some((k) => rule.overrides[k as keyof FbaSendSettings] !== undefined)
  return [
    `${PACK_WORDS[s.packMode] ?? s.packMode}, ${ROUND_WORDS[s.rounding] ?? s.rounding}`,
    `target ${fbaTargetDays(s)} d (${own ? 'this rule' : 'default'})`,
    rule.maxUnitsPerSku !== null ? `max ${n0(rule.maxUnitsPerSku)} a SKU` : 'no max a SKU',
    `level ${fbaLevelWords(rule.level)}`,
  ].join(' · ')
}

/**
 * The row worked out again with a rule's numbers (the shared `fbaSendQty`, the run's calculator), from the inputs the
 * server sent. A row without its inputs (an older server) keeps the server's numbers.
 */
export function withSettings(row: FbaSkuRow, settings: FbaSendSettings): FbaSkuRow {
  if (row.fromAvailable === undefined || row.inOpenDraftsFromHere === undefined || row.ownChannelsPerDay === undefined) return row
  const result = fbaSendQty({
    fbaAvailable: row.fbaAvailable,
    amazonInTransit: row.amazonInTransit ?? row.fbaInTransit,
    amazonInTransitStale: row.fbaInTransitStale,
    amazonNotRead: row.amazonNotRead ?? null,
    markedShipped: row.markedShipped ?? 0,
    inOpenPlans: row.inOpenPlans,
    inDrafts: row.inDrafts,
    speed: row.speed,
    ownChannelsPerDay: row.ownChannelsPerDay,
    fromAvailable: row.fromAvailable,
    inOpenDraftsFromHere: row.inOpenDraftsFromHere,
    freeSealed: row.fromFreeSealed ?? [],
    soldFbaAndFbm: row.flags.some((f) => f.code === 'SOLD_FBA_AND_FBM'),
    settings,
  })
  return { ...row, ...result, sendQty: result.ours?.units ?? null }
}

/** The level pill of a rule: one word, one tone (the Outbound tone map). */
export const levelPill = (level: string): { text: string; tone: Tone } => ({ text: fbaLevelWords(level), tone: fbaLevelTone(level) })

/** A stored decision in words: the grid's short pill, and the window's longer one. */
export function decisionWords(line: Pick<RunLine, 'decision' | 'ours' | 'reason' | 'band' | 'cover'>, opts: { inDrafts?: number; pending?: boolean; long?: boolean } = {}): { key: DecisionKey; text: string; tone: Tone } {
  const ours = line.ours !== null ? ` ${n0(line.ours)}` : ''
  switch (line.decision) {
    case 'PROPOSE': return { key: 'proposed', text: opts.long ? `Proposed${ours}${opts.pending ? ' · pending' : ''}` : `Proposed${ours}`, tone: 'info' }
    case 'OBSERVE': return { key: 'observed', text: opts.long ? `Watched${ours} (watch only)` : `Watched${ours}`, tone: 'neutral' }
    case 'IN_DRAFT': return { key: 'in-draft', text: opts.inDrafts ? `In a draft (${n0(opts.inDrafts)})` : 'In a draft', tone: 'neutral' }
    case 'SKIP': return { key: 'skipped', text: opts.long && line.reason ? `Skipped: ${line.reason}` : 'Skipped', tone: 'warning' }
    case 'CAPPED': return { key: 'capped', text: opts.long && line.reason ? `Capped${ours}: ${line.reason}` : `Capped${ours}`, tone: 'warning' }
    case 'BELOW_MIN': return { key: 'too-small', text: opts.long && line.reason ? line.reason : 'Too small · waits', tone: 'neutral' }
    default: {
      const nothing = /nothing is needed/i.test(line.reason ?? '')
      const noSales = line.band === null && line.cover === null
      return { key: 'ok', text: noSales ? 'OK · no sales' : nothing ? 'OK · nothing needed' : 'OK · not due', tone: 'success' }
    }
  }
}

export const DECISION_FILTER_WORDS: Record<DecisionKey, string> = {
  proposed: 'Proposed', observed: 'Watched', 'in-draft': 'In a draft', ok: 'OK', skipped: 'Skipped', capped: 'Capped', 'too-small': 'Too small', none: 'No run yet',
}

export interface FlagPill { key: string; label: string; tone: Tone; words: string }

/** The pill of a number the last Amazon read did not give; the full reason is the row's skip words. */
const NOT_READ_LABEL: Record<FbaNotRead, string> = {
  TWO_SKUS: 'Not read · 2 seller SKUs', PART: 'Only a part · 2 seller SKUs', SHARED_SKU: 'Not read · SKU on 2 products', NOT_SAVED: 'Not read · not saved', INBOUND_NOT_SAVED: 'On the way not read',
}

/** The row's flags and skips as pills: short words on the pill, the stored words (`FBA_FLAG_WORDS`, `FBA_SKIP_WORDS`) as its title. */
export function flagPills(row: FbaSkuRow, fromCode: string): FlagPill[] {
  const out: FlagPill[] = []
  if (row.skip?.code === 'AMAZON_NOT_READ') out.push({ key: 'AMAZON_NOT_READ', label: NOT_READ_LABEL[row.amazonNotRead ?? 'NOT_SAVED'] ?? 'Amazon not read', tone: 'danger', words: row.skip.words })
  if (row.skip?.code === 'INBOUND_STALE') out.push({ key: 'INBOUND_STALE', label: 'Inbound old', tone: 'warning', words: row.skip.words || FBA_SKIP_WORDS.INBOUND_STALE })
  if (row.skip?.code === 'NO_CASE_SIZE') out.push({ key: 'NO_CASE_SIZE', label: 'No case size', tone: 'warning', words: row.skip.words || FBA_SKIP_WORDS.NO_CASE_SIZE })
  if (!row.skip && row.limitedBy === 'WAREHOUSE') {
    // X11: nothing free at all reads as what it is, "Capped · own stock 0" (the send waits for own stock).
    out.push({ key: 'WAREHOUSE', label: row.warehouseFree > 0 ? `Capped · ${n0(row.warehouseFree)} free` : 'Capped · own stock 0', tone: 'warning', words: `Capped by ${fromCode} free stock: ${n0(row.warehouseFree)} may leave, the need is ${n0(row.need)}` })
  }
  if (!row.skip && row.limitedBy === 'CASES') out.push({ key: 'CASES', label: 'Whole cases only', tone: 'warning', words: 'No whole case fits what may leave the warehouse' })
  for (const f of row.flags) {
    if (f.code === 'NO_AMAZON_SALES') out.push({ key: f.code, label: 'No Amazon sales', tone: 'warning', words: f.words })
    else if (f.code === 'SOLD_FBA_AND_FBM') out.push({ key: f.code, label: 'FBA + FBM', tone: 'warning', words: f.words })
  }
  return out
}

/* ── the runway ───────────────────────────────────────────────────────────────────────────────── */

export interface RunwayBandSpec { until: number; tone: 'bad' | 'warn' | 'neutral' | 'good'; label: string }

/** The zones by days of cover, from the settings the server used: the one ladder (`fbaRunwayZones`: Critical · Low · OK). */
export function runwayBands(s: Pick<FbaSendSettings, 'daysToAmazon' | 'safetyDays'>): RunwayBandSpec[] {
  return fbaRunwayZones(s, true)
}

export interface RunwaySpec {
  label: string
  speed: number
  onHand: number
  inbound: { day: number; units: number }[]
  send: { units: number; arriveDay: number } | null
  cap: { units: number; reason: string } | null
  targetDays: number
  bands: RunwayBandSpec[]
}

/**
 * The runway of a row: FBA available + in transit on hand today; what is in open plans and drafts lands with the send
 * (days to Amazon); the send is Ours (the need when the warehouse caps it, the cap being what may leave). Null when there
 * is nothing to draw (no Amazon sales, or the SKU is skipped).
 */
export function runwaySpec(row: FbaSkuRow, s: FbaSendSettings, fromCode: string): RunwaySpec | null {
  if (!row.speed || row.skip) return null
  const L = s.daysToAmazon
  const ours = row.ours?.units ?? 0
  const capped = row.limitedBy === 'WAREHOUSE' && row.need > ours
  return {
    label: `Runway ${row.sku}`,
    speed: row.speed,
    onHand: row.fbaAvailable + row.fbaInTransit,
    inbound: row.inOpenPlansOrDrafts > 0 ? [{ day: L, units: row.inOpenPlansOrDrafts }] : [],
    send: ours > 0 || capped ? { units: capped ? row.need : ours, arriveDay: L } : null,
    cap: capped ? { units: ours, reason: `${fromCode} free stock` } : null,
    targetDays: L + s.safetyDays + s.targetCoverDays,
    bands: runwayBands(s),
  }
}

/* ── the rows ─────────────────────────────────────────────────────────────────────────────────── */

export interface SkuRowView {
  id: string
  productId: string
  sku: string
  title: string
  name: string
  image: string | null
  market: string
  band: FbaBand | null
  bandKey: BandKey | null
  bandText: string
  bandTone: Tone
  cover: string
  /** The cover at THIS row's Amazon market, for the Supply cell: "6 d", "0", "12 u" (no sales). */
  marketCover: string
  coverDays: number | null
  need: string
  ours: string
  /** "4 × 24" / "22 loose" / ''. */
  pack: string
  amazonSays: string
  ruleId: string | null
  ruleText: string
  /** The SKU is in a rule that runs (not Off): the band strip counts it, as the run's bands do. */
  inRun: boolean
  /** The rule's own numbers worked the row out (not the business's). */
  ruleNumbers: boolean
  decisionKey: DecisionKey
  decisionText: string
  decisionTone: Tone
  decisionWhy: string | null
  flags: FlagPill[]
  runway: RunwaySpec | null
  /** v3 (F39): the SKU's level at Amazon (the strip, the Supply filter); null with no Amazon sales. */
  supplyLevel: SupplyLevel | null
  sendLine: SendLineView
  /** Units a send made now takes (the business's own numbers, as the draft uses them), and units in drafts already. */
  sendNow: number
  inDrafts: number
  casePack: CasePackView
  /** "12 – 120": the smallest send and the most units a SKU. */
  minMax: string
  advice: AdviceView
  /** Last night (v3 words). */
  lastNightText: string
  lastNightTone: Tone
}

export const packText = (ours: FbaSkuRow['ours']): string => {
  if (!ours || ours.units <= 0) return ''
  const parts = ours.cases.filter((c) => c.cases > 0).map((c) => `${c.cases} × ${c.unitsPerCase}`)
  if (ours.looseUnits > 0) parts.push(`${n0(ours.looseUnits)} loose`)
  return parts.join(' + ')
}

/** The rule of a SKU in this market: a SKU rule naming it; else the rule of its newest stored line here; else the market's every-brand rule. */
export function ruleOf(productId: string, market: string, rules: readonly AutoRule[], lines: readonly RunLine[]): AutoRule | null {
  const here = rules.filter((r) => r.market === market)
  const older = (a: AutoRule, b: AutoRule) => a.createdAt.localeCompare(b.createdAt)
  const bySku = here.filter((r) => r.scope === 'SKU' && r.productIds.includes(productId)).sort(older)[0]
  if (bySku) return bySku
  const ids = new Set(here.map((r) => r.id))
  const last = lines.filter((l) => l.productId === productId && ids.has(l.ruleId)).sort((a, b) => b.runDay.localeCompare(a.runDay))[0]
  if (last) return here.find((r) => r.id === last.ruleId) ?? null
  return here.filter((r) => r.scope === 'BUSINESS' && r.brands.length === 0 && r.productIds.length === 0).sort(older)[0] ?? null
}

/** The newest stored line of a SKU under a rule (else under any rule of the market). */
export function lastLineOf(productId: string, rule: AutoRule | null, lines: readonly RunLine[]): RunLine | null {
  const mine = lines.filter((l) => l.productId === productId && (!rule || l.ruleId === rule.id))
  return mine.sort((a, b) => b.runDay.localeCompare(a.runDay))[0] ?? null
}

export interface AutoRead {
  rules: AutoRule[]
  lines: RunLine[]
  /** The business's units a SKU (GET /api/fba/inbound/settings: fbaAutoMinUnits, fbaAutoMaxUnitsPerSku); a rule's max wins. */
  unitLimits?: { min: number | null; max: number | null }
}

/** The row id: a SKU is read once per market (each market has its own rule). */
export const rowId = (market: string, productId: string): string => `${market}:${productId}`

export function skuRow(serverRow: FbaSkuRow, answer: Pick<FbaSkuAnswer, 'settings' | 'market' | 'from'>, auto: AutoRead | null): SkuRowView {
  const rule = auto ? ruleOf(serverRow.productId, answer.market, auto.rules, auto.lines) : null
  const settings = settingsFor(rule, answer.settings)
  const ruleNumbers = ownNumbers(rule)
  const row = ruleNumbers ? withSettings(serverRow, settings) : serverRow
  const band = row.band ?? null
  const line = auto ? lastLineOf(row.productId, rule, auto.lines) : null
  const decision = line ? decisionWords(line, { inDrafts: row.inDrafts }) : { key: 'none' as const, text: auto ? 'No run yet' : '—', tone: 'neutral' as Tone }
  const skipped = !!row.skip
  return {
    id: rowId(answer.market, row.productId),
    productId: row.productId,
    sku: row.sku,
    title: productTitle(row),
    name: row.name ?? '',
    image: row.thumbnailUrl ?? null,
    market: answer.market,
    band,
    bandKey: band ? bandKeyOf(band) : null,
    bandText: band ? fbaBandWords(band) : NO_BAND,
    bandTone: band ? fbaBandTone(band) : 'neutral',
    cover: row.fbaCover === null ? '—' : `${n0(row.fbaCover)} d`,
    marketCover: row.fbaAvailable <= 0 ? '0' : row.fbaCover === null ? `${n0(row.fbaAvailable)} u` : `${n0(row.fbaCover)} d`,
    coverDays: row.fbaCover,
    need: skipped ? '—' : n0(row.need),
    ours: !skipped && row.ours && row.ours.units > 0 ? n0(row.ours.units) : '—',
    pack: skipped ? '' : packText(row.ours),
    amazonSays: row.amazonSays?.qty != null ? n0(row.amazonSays.qty) : 'no advice',
    ruleId: rule?.id ?? null,
    ruleText: rule ? ruleWords(rule) : auto ? 'No rule' : '—',
    inRun: !!rule && rule.level !== 'OFF',
    ruleNumbers,
    decisionKey: decision.key,
    decisionText: decision.text,
    decisionTone: decision.tone,
    decisionWhy: line ? [`Run ${line.runDay}`, line.reason].filter(Boolean).join(': ') : null,
    flags: flagPills(row, answer.from.code),
    runway: runwaySpec(row, settings, answer.from.code),
    supplyLevel: fbaSupplyLevel(row),
    sendLine: sendLine(row, settings),
    sendNow: !serverRow.skip && serverRow.ours ? serverRow.ours.units : 0,
    inDrafts: serverRow.inDrafts,
    casePack: casePack(row, settings),
    minMax: minMaxText(auto?.unitLimits?.min ?? null, rule?.maxUnitsPerSku ?? auto?.unitLimits?.max ?? null),
    advice: advice(row, answer.market),
    ...(() => { const n = lastNight(line, row, !!auto); return { lastNightText: n.text, lastNightTone: n.tone } })(),
  }
}

/** A SKU with no Amazon sales has no band: one word on the grid, the card and the window. */
export const NO_BAND = 'No band'

/** Every row of every market read, sorted by rule, then band (worst first), then cover, then SKU. */
type SkuAnswerPart = Pick<FbaSkuAnswer, 'rows' | 'settings' | 'market' | 'from'>
export function skuRows(answers: SkuAnswerPart | readonly SkuAnswerPart[], auto: AutoRead | null): SkuRowView[] {
  const list: readonly SkuAnswerPart[] = Array.isArray(answers) ? answers : [answers as SkuAnswerPart]
  return list.flatMap((answer) => answer.rows.map((r: FbaSkuRow) => skuRow(r, answer, auto))).sort((a, b) =>
    (a.ruleId ? 0 : 1) - (b.ruleId ? 0 : 1)
    || a.ruleText.localeCompare(b.ruleText)
    || fbaBandRank(a.band) - fbaBandRank(b.band)
    || (a.coverDays ?? Infinity) - (b.coverDays ?? Infinity)
    || a.sku.localeCompare(b.sku))
}

/** The last Amazon read gave this SKU no number to trust. */
export const notRead = (r: Pick<SkuRowView, 'flags'>): boolean => notReadWords(r) !== null
/** Why, in the row's own words; null = its number was read. */
export const notReadWords = (r: Pick<SkuRowView, 'flags'>): string | null => r.flags.find((f) => f.key === 'AMAZON_NOT_READ')?.words ?? null
/** The line over the list: how many SKUs, and what that means. */
export const notReadTitle = (n: number): string => `The Amazon number of ${plural(n, 'SKU')} could not be used`
/** The list's count while it shows only them: a SKU has one row a market. */
export const notReadCount = (rows: number): string => `${plural(rows, 'row')} · one a market`
export const NOT_READ_TEXT = 'Nexus sends nothing for them by itself. Each row says why.'

/**
 * The rows the filters keep. v3 (F39) lists the SKUs in a rule (`inRuleOnly`, once the rules are read); the Rule chip's
 * "No rule" shows the others.
 */
export function filterRows(rows: readonly SkuRowView[], p: Pick<SkusParams, 'q' | 'supply' | 'rule' | 'decision'> & { unread?: SkusParams['unread'] }, inRuleOnly = false): SkuRowView[] {
  const want = p.q.trim().toLowerCase()
  return rows.filter((r) => (!want || `${r.sku} ${r.name}`.toLowerCase().includes(want))
    && (!p.supply || r.supplyLevel === p.supply)
    && (p.rule ? (p.rule === 'none' ? r.ruleId === null : r.ruleId === p.rule) : (!inRuleOnly || !!p.unread || r.ruleId !== null))
    && (!p.unread || notRead(r))
    && (!p.decision || r.decisionKey === p.decision))
}

/** The rows' one button: the draft of the SKUs that need units (one send goes to one market), or the open draft they are
 *  in; null = nothing to send. */
export function skusPress(
  rows: readonly Pick<SkuRowView, 'productId' | 'market' | 'sendNow' | 'inDrafts'>[], from: string | null,
  sends: ReadonlyArray<{ status: string; market: string | null; from: string | null; units: number }>,
): { label: string; shown: number | null; market: string; productIds: string[]; held: string | null } | null {
  const need = rows.filter((r) => r.sendNow > 0)
  const go = need.length ? need : rows.filter((r) => r.inDrafts > 0)
  if (go.length === 0) return null
  const market = go[0].market
  const productIds = go.map((r) => r.productId)
  if (go.some((r) => r.market !== market)) return { label: 'Send to Amazon', shown: null, market, productIds, held: 'Pick one market first: one send goes to one market.' }
  const lines = go.filter((r) => r.inDrafts > 0).map((r) => ({ productId: r.productId }))
  const drafts = sends.filter((x) => x.status === 'DRAFT' && x.market === market && x.from === from).map((x) => ({ units: x.units, lines }))
  return { ...needPress({ units: go.reduce((n, r) => n + r.sendNow, 0), productIds }, drafts), market, productIds, held: null }
}

/* ── the strip and the count (v3: the ladder itself is `skusV3.ts`) ───────────────────────────── */

/** The rows the v3 strip counts: every SKU in a rule that runs (the run's bands on Proposals count the same set). */
export const stripRows = <T extends Pick<SkuRowView, 'inRun'>>(rows: readonly T[]): T[] => rows.filter((r) => r.inRun)

export const countText = (n: number, inRule = true): string => (inRule ? `${plural(n, 'SKU')} in a rule` : `${plural(n, 'FBA SKU')} · live numbers`)

/** `?unread=1` (an old link) when the last read names no listed SKU. */
export const SKUS_NONE_UNREAD = { title: 'No SKU to check', description: 'The last Amazon read names no SKU in this list.' } as const
export const SKUS_EMPTY = { title: 'No FBA SKU', description: 'No product of this business is sold through FBA yet.' } as const
export const SKUS_NO_MATCH = { title: 'No SKU matches', description: 'Nothing matches the search and filters. Clear them to see every SKU in a rule.' } as const

/* ── the CSV (Export CSV: the rows as filtered, built here, nothing sent) ─────────────────────── */

const CSV_HEAD = ['SKU', 'Name', 'Market', 'Supply', 'Cover', 'Need', 'Ours', 'Pack', 'Case pack', 'Min – max', 'Amazon says', 'Rule', 'Last night', 'Flag']
/** A text cell a spreadsheet would run as a formula gets a leading ' (CSV injection); quotes where needed. */
const cell = (v: string): string => {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
  return /[",\n\r;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}
const csvCell = (v: string): string => (/^[\d,]+(\.\d+)?$/.test(v) ? v.replace(/,/g, '') : cell(v))

export function skusCsv(rows: readonly SkuRowView[]): string {
  const lines = rows.map((r) => [
    r.sku, r.name, r.market, r.supplyLevel ? SUPPLY_LEVEL_WORDS[r.supplyLevel] : notRead(r) ? 'Not known' : NO_BAND, r.cover.replace(/ d$/, ''), r.need, r.ours, r.pack, r.casePack.text, r.minMax,
    r.amazonSays, r.ruleText, r.lastNightText, r.flags.map((f) => f.label).join('; '),
  ].map(csvCell).join(','))
  return [CSV_HEAD.join(','), ...lines].join('\n')
}
export const csvName = (now = new Date()): string => `fba-skus-${now.toISOString().slice(0, 10)}.csv`

/* ── the SKU window (F04) ─────────────────────────────────────────────────────────────────────── */

export type WaterfallSpec = NeedWaterfallStep

export interface WindowView {
  sku: string
  productId: string
  title: string
  subtitle: string
  runwayTitle: string
  runway: RunwaySpec | null
  /** Why nothing is drawn (no sales, skipped). */
  runwayEmpty: string
  whyTitle: string
  waterfall: WaterfallSpec[] | null
  /** Why there is no waterfall. */
  whyEmpty: string
  maths: string[]
  mathsNote: string
  versus: { ours: number | null; amazon: number | null; words: string }
  facts: { label: string; value: string }[]
  rule: { id: string; heading: string; line: string } | null
  noRule: string
  /** The M card's lane names (X13): "Own · IT-MAIN", "Amazon · IT + DE". */
  supplyLanes: { own: string; fba: string }
  /** v3 (F40): Forecast · Out-of-stock days · Season · FBA share · Target · Stored. */
  forecast: { label: string; value: string }[]
  /** v3 (F40): "Day 9, 23 Dec: 0 left now · 96 + 30 land · cover after the send 51 d"; null with nothing drawn. */
  runwayLine: (today: Date) => string | null
  /** v3 (F40): the Case pack card. */
  casePack: { units: string; sealed: string; source: string; fromCode: string; productHref: string }
  /** v3 (F40): "Restock report 14 Dec 04:00. Advice only; never used in our maths." */
  adviceNote: string
}

export function windowView(serverRow: FbaSkuRow, answer: Pick<FbaSkuAnswer, 'settings' | 'market' | 'from' | 'pool' | 'speedWindowDays' | 'generatedAt'>, auto: AutoRead | null, timeZone?: string): WindowView {
  const rule = auto ? ruleOf(serverRow.productId, answer.market, auto.rules, auto.lines) : null
  // The maths of the rule the window names: one source of the target days (`fbaRuleSettings`, the run's own).
  const s = settingsFor(rule, answer.settings)
  const row = ownNumbers(rule) ? withSettings(serverRow, s) : serverRow
  const r = row as FbaSkuRow & Record<string, unknown>
  const v = row.speed
  const a = row.fbaAvailable
  const t = row.fbaInTransit
  const open = row.inOpenPlansOrDrafts
  const ours = !row.skip && row.ours ? row.ours.units : null
  const pack = packText(row.ours)
  const amazonIn = num(r.amazonInTransit)
  const marked = num(r.markedShipped)
  const fromAvailable = num(r.fromAvailable)
  const draftsHere = num(r.inOpenDraftsFromHere)
  const perDay = num(r.ownChannelsPerDay)

  const waterfall: WaterfallSpec[] | null = v > 0 && !row.skip
    ? needWaterfall({
        speed: v, targetDays: fbaTargetDays(s), available: a, inTransit: t, plans: open, need: row.need, ours, pack,
        rounding: s.rounding, limitedBy: row.limitedBy, fromCode: answer.from.code, forecast: forecastHead(row),
      })
    : null
  const stored = auto ? lastLineOf(row.productId, rule, auto.lines) : null
  const pk = casePack({ ...row, fromFreeSealed: row.fromFreeSealed }, s)

  const amazon = row.amazonSays?.qty ?? null
  const versusWords = `Ours ${ours !== null && ours > 0 ? n0(ours) : row.skip ? '— (skipped)' : '0'} · ${amazon !== null ? `Amazon says ${n0(amazon)}` : 'Amazon gives no advice'}`
  const asOf = row.amazonSays?.asOf ? whenWords(row.amazonSays.asOf, { timeZone }) : null

  return {
    sku: row.sku,
    productId: row.productId,
    title: `${productTitle(row)} · ${row.sku}`,
    subtitle: `Amazon ${answer.market} · from ${answer.from.code} · ${rule ? `rule ${ruleWords(rule)} · ${fbaLevelWords(rule.level)}` : 'no rule'}`,
    runwayTitle: `Runway · days of stock at Amazon ${answer.market}`,
    runway: runwaySpec(row, s, answer.from.code),
    runwayEmpty: row.skip ? `Skipped: ${row.skip.words}` : 'No Amazon sales in the speed window, so there is no runway to draw.',
    whyTitle: ours !== null && ours > 0 ? `Why ${n0(ours)} ${ours === 1 ? 'unit' : 'units'} · forecast send line` : 'Why nothing to send · forecast send line',
    waterfall,
    whyEmpty: row.skip ? `Skipped: ${row.skip.words}` : 'No Amazon sales in the speed window: no cover and no need.',
    maths: row.steps,
    mathsNote: `Today’s numbers, worked out ${whenWords(answer.generatedAt, { timeZone })}. What each run used is stored under Last runs.`,
    versus: { ours: ours !== null && ours > 0 ? ours : null, amazon, words: versusWords },
    facts: [
      { label: 'Speed', value: v ? `${n1(v)} a day on Amazon ${answer.pool.markets.join(', ') || answer.market} (${answer.speedWindowDays} d)` : `No Amazon sales (${answer.speedWindowDays} d)` },
      { label: 'At Amazon', value: `${n0(a)} available` },
      { label: 'On the way', value: amazonIn !== null && marked !== null ? `${n0(t)} · Amazon ${n0(amazonIn)}, marked shipped ${n0(marked)}${row.fbaInTransitStale ? ' (Amazon’s rows older than 48 h not counted)' : ''}` : n0(t) },
      { label: 'In open plans and drafts', value: open ? `${n0(open)} · ${[row.inOpenPlans ? `${n0(row.inOpenPlans)} in plans` : '', row.inDrafts ? `${n0(row.inDrafts)} in drafts` : ''].filter(Boolean).join(' + ')}` : '0' },
      {
        label: `${answer.from.code} free`,
        value: fromAvailable !== null && draftsHere !== null
          ? `${n0(row.warehouseFree)} = ${n0(fromAvailable)} − ${n0(draftsHere)} in drafts − ${n0(row.keepBack)} kept back${perDay !== null ? ` (${n1(perDay)} a day × ${s.keepBackDays} d)` : ''}`
          : n0(row.warehouseFree),
      },
      { label: 'Amazon says', value: amazon !== null ? `${n0(amazon)} · Restock report ${asOf}` : 'No advice from Amazon' },
    ],
    rule: rule ? { id: rule.id, heading: `This SKU’s rule · ${ruleWords(rule)}`, line: ruleLine(rule, answer.settings) } : null,
    noRule: auto ? `No rule covers this SKU in ${answer.market}: the daily run does not look at it.` : 'The rules could not be read.',
    supplyLanes: { own: `Own · ${answer.from.code}`, fba: `Amazon · ${answer.pool.markets.join(' + ') || answer.market}` },
    forecast: forecastFacts({ row, market: answer.market, speedWindowDays: answer.speedWindowDays, settings: s, generatedAt: answer.generatedAt, stored: stored ? dayWords(stored.runDay) : null }),
    runwayLine: (today: Date) => runwayLine(row, s, today),
    casePack: {
      units: pk.text,
      sealed: sealedCasesText(row.fromFreeSealed) ?? 'none free',
      // NEED FW-25-a: where the case size came from (the PO received) is not in the FBA read.
      source: pk.kind === 'units' ? `the case size ${answer.from.code} counts` : '—',
      fromCode: answer.from.code,
      productHref: crossLinkHref('product', row.productId),
    },
    adviceNote: `${asOf ? `Restock report ${asOf}. ` : 'No Restock report row. '}Advice only; never used in our maths.`,
  }
}

/** GET /api/fba/case-packs?productIds=: the case the send plans with (its own read: the FBA numbers do not carry it). */
export const casePackRoute = (productId: string) => `/api/fba/case-packs?productIds=${encodeURIComponent(productId)}`
export interface CaseFacts { lengthCm: number | null; widthCm: number | null; heightCm: number | null; weightKg: number | null; weightVerifiedAt: string | null }
export function readCaseFacts(status: number, body: unknown): { case: CaseFacts | null } {
  const packs = (body as { casePacks?: Array<{ template?: CaseFacts | null }> } | null)?.casePacks
  if (status < 200 || status >= 300 || !Array.isArray(packs)) throw new Error('The case could not be read')
  return { case: packs[0]?.template ?? null }
}
/** "40 × 30 × 25 cm · 12 kg, weighed"; what is missing is named, never guessed. */
export function caseWords(read: { data: { case: CaseFacts | null } | null; error: string | null }): string {
  if (!read.data) return read.error ? 'Could not be read' : 'Reading…'
  const c = read.data.case
  if (!c) return 'No case saved on the product'
  const size = c.lengthCm && c.widthCm && c.heightCm ? `${c.lengthCm} × ${c.widthCm} × ${c.heightCm} cm` : 'no size saved'
  return `${size} · ${c.weightKg ? `${c.weightKg} kg${c.weightVerifiedAt ? ', weighed' : ', not weighed'}` : 'no weight saved'}`
}

export interface LastRunRow { id: string; run: string; band: FbaBand | null; cover: string; need: string; ours: string; decision: string; tone: Tone }

const dayWords = (day: string): string => {
  const d = new Date(`${day}T12:00:00Z`)
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : day
}

/** The window's last ten runs of this SKU (newest first), as stored; a pending proposal from the run says "pending". */
export function lastRuns(history: readonly RunLine[], pending: readonly PendingProposal[], inDrafts = 0): LastRunRow[] {
  return history.slice(0, 10).map((l) => {
    const open = pending.some((p) => p.runId === l.runId && p.productIds.includes(l.productId))
    const d = decisionWords(l, { long: true, pending: open, inDrafts })
    return {
      id: l.id, run: dayWords(l.runDay), band: l.band, cover: l.cover === null ? '—' : `${n0(l.cover)} d`,
      need: l.need === null ? '—' : n0(l.need), ours: l.ours === null ? '—' : n0(l.ours), decision: d.text, tone: d.tone,
    }
  })
}

export const ruleHref = (id: string): string => `${FBA_HOME}?view=rules&rule=${encodeURIComponent(id)}`
export const NEW_RULE_HREF = `${FBA_HOME}?view=rules&rule=new`

/** The unknown SKU's words. */
export const unknownSku = (sku: string): string => `No FBA SKU “${sku}” in this read. It may not be sold through FBA, or its SKU changed.`

/* ── keys ─────────────────────────────────────────────────────────────────────────────────────── */

export interface KeyHintLine { keyLabel: string; label: string }
export const KEY_HINTS: readonly KeyHintLine[] = [
  { keyLabel: '/', label: 'Search' },
  { keyLabel: 'j', label: 'Next row' },
  { keyLabel: 'k', label: 'Previous row' },
  { keyLabel: 'Enter', label: COPY.open },
  { keyLabel: 'Esc', label: 'Close the window' },
]
