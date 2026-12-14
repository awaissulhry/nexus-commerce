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
  FBA_SKIP_WORDS, type FbaBand, type FbaPackMode, type FbaRounding, type FbaSendQtyResult, type FbaSendSettings,
} from '@nexus/shared/fba-send-qty'
import type { Tone } from '@/design-system/primitives'

import { whenWords } from '../../../_lib/whenWords'
import { needsPermission } from '../../../_lib/heldWords'
import { crossLinkHref } from '../../../_lib/outboundLinks'
import { FBA_HOME } from '../../../_lib/fbaLegacyRedirect'

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
const n0 = (n: number) => Math.round(n).toLocaleString('en-GB')
const n1 = (n: number) => (Math.round(n * 10) / 10).toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? v as Record<string, unknown> : {})
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

/* ── the address ──────────────────────────────────────────────────────────────────────────────── */

export const BAND_KEYS = ['critical', 'high', 'reorder', 'ok'] as const
export type BandKey = (typeof BAND_KEYS)[number]
export const DECISION_KEYS = ['proposed', 'observed', 'in-draft', 'ok', 'skipped', 'capped', 'too-small', 'none'] as const
export type DecisionKey = (typeof DECISION_KEYS)[number]

export interface SkusParams {
  /** The search box: SKU or name. */
  q: string
  band: BandKey | null
  /** The market "Amazon says" and the pool read for (two letters); null = the server's default. */
  market: string | null
  /** The Rule filter: a rule id, or 'none' (no rule covers the SKU). */
  rule: string | null
  decision: DecisionKey | null
  /** The SKU window; the old address `?calc=` is read the same. */
  sku: string | null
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
export const SKU_KEYS = { q: 'q', band: 'band', market: 'market', rule: 'srule', decision: 'decision', sku: 'sku' } as const

export function parseSkusParams(query: string): SkusParams {
  const p = new URLSearchParams(query)
  const sku = (p.get('sku') ?? p.get('calc') ?? '').trim()
  return {
    q: (p.get('q') ?? '').trim(),
    band: oneOf(BAND_KEYS, p.get('band')),
    market: marketOf(p.get('market')),
    rule: (p.get('srule') ?? '').trim() || null,
    decision: oneOf(DECISION_KEYS, p.get('decision')),
    sku: sku || null,
  }
}

/** A change as address keys for `ctx.setParams` (null drops a key). Opening or closing the window drops the old `calc`. */
export function skusChange(change: Partial<SkusParams>): Record<string, string | null> {
  const out: Record<string, string | null> = {}
  for (const [k, v] of Object.entries(change) as [keyof SkusParams, string | null | undefined][]) {
    if (v === undefined) continue
    out[SKU_KEYS[k]] = typeof v === 'string' ? v.trim() || null : null
  }
  if (change.sku !== undefined) out.calc = null
  return out
}

/** The SKU window of one SKU (the old FBA automation page's Explain links here). */
export const skuWindowHref = (sku: string, market?: string | null): string => {
  const m = marketOf(market ?? null)
  return `${FBA_HOME}?view=skus&sku=${encodeURIComponent(sku)}${m ? `&market=${m}` : ''}`
}

/** The market to read: the asked one only while the pool is not known or serves it. */
export const marketToRead = (asked: string | null, poolMarkets: readonly string[] | null): string | null =>
  asked && (!poolMarkets || poolMarkets.includes(asked)) ? asked : null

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

const BANDS: readonly FbaBand[] = ['CRITICAL', 'HIGH', 'REORDER', 'OK']
const bandOf = (v: unknown): FbaBand | null => (BANDS as readonly unknown[]).includes(v) ? v as FbaBand : null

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

/** `GET …/skus/:id/history` → the lines, newest first; null when the answer is not one. */
export function readHistory(status: number, body: unknown): RunLine[] | null {
  if (status !== 200 || !Array.isArray(obj(body).history)) return null
  return arr(obj(body).history).flatMap((s) => lineOf(s, { id: null, ruleId: null, runDay: null }) ?? []).reverse()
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
  stripTitle: 'Cover at Amazon, every FBA SKU',
  note: 'Today’s numbers from the one calculator. Case sizes are edited on the product; levels and days live in Rules. A row opens the SKU window.',
  search: 'Search a SKU',
  exportCsv: 'Export CSV',
  clear: 'Clear',
  market: 'Market',
  rule: 'Rule',
  decision: 'Decision',
  open: 'Open the SKU window',
  fbaStock: 'FBA stock',
  product: 'Product',
  replenishment: 'Replenishment',
  close: 'Close',
  openProposal: 'Open the proposal',
  editRule: 'Edit the rule',
  makeRule: 'Make a rule',
  showMaths: 'Show the maths',
  lastRuns: 'Last runs (stored numbers)',
  versus: 'Amazon says vs ours',
  versusNote: 'Amazon’s Restock number is advice; it is never used in our maths.',
  rulesFailed: 'Rules and last runs could not be read',
} as const

export const BAND_WORDS: Record<FbaBand, string> = { CRITICAL: 'Critical', HIGH: 'High', REORDER: 'Reorder', OK: 'OK' }
export const BAND_PILL: Record<FbaBand, Tone> = { CRITICAL: 'danger', HIGH: 'warning', REORDER: 'info', OK: 'neutral' }
const BAND_KEY: Record<FbaBand, BandKey> = { CRITICAL: 'critical', HIGH: 'high', REORDER: 'reorder', OK: 'ok' }
const BAND_ORDER: Record<string, number> = { CRITICAL: 0, HIGH: 1, REORDER: 2, OK: 3 }

const PACK_WORDS: Record<FbaPackMode, string> = { CASE_AND_LOOSE: 'Case + loose', CASE_ONLY: 'Case only', LOOSE_ONLY: 'Loose only' }
const ROUND_WORDS: Record<FbaRounding, string> = { UP: 'round up', DOWN: 'round down', NEAREST: 'round to nearest' }

/** "IT · every brand" / "DE · GALE" / "IT · this SKU". */
export function ruleWords(rule: Pick<AutoRule, 'market' | 'scope' | 'brands'>): string {
  const what = rule.scope === 'BRAND' ? rule.brands.join(', ') || 'brands' : rule.scope === 'SKU' ? 'this SKU' : 'every brand'
  return `${rule.market} · ${what}`
}

/** The rule's line in the window: "Case only, round up · target 51 d (default) · max 240 a SKU". */
export function ruleLine(rule: AutoRule, base: FbaSendSettings): string {
  const s = { ...base, ...rule.overrides }
  const own = ['daysToAmazon', 'safetyDays', 'targetCoverDays'].some((k) => rule.overrides[k as keyof FbaSendSettings] !== undefined)
  const days = s.daysToAmazon + s.safetyDays + s.targetCoverDays
  return [
    `${PACK_WORDS[s.packMode] ?? s.packMode}, ${ROUND_WORDS[s.rounding] ?? s.rounding}`,
    `target ${days} d (${own ? 'this rule' : 'default'})`,
    rule.maxUnitsPerSku !== null ? `max ${n0(rule.maxUnitsPerSku)} a SKU` : 'no max a SKU',
    `level ${rule.level === 'OBSERVE' ? 'Watch' : rule.level === 'PROPOSE' ? 'Propose' : 'Off'}`,
  ].join(' · ')
}

/** A stored decision in words: the grid's short pill, and the window's longer one. */
export function decisionWords(line: Pick<RunLine, 'decision' | 'ours' | 'reason' | 'band' | 'cover'>, opts: { inDrafts?: number; pending?: boolean; long?: boolean } = {}): { key: DecisionKey; text: string; tone: Tone } {
  const ours = line.ours !== null ? ` ${n0(line.ours)}` : ''
  switch (line.decision) {
    case 'PROPOSE': return { key: 'proposed', text: opts.long ? `Proposed${ours}${opts.pending ? ' · pending' : ''}` : `Proposed${ours}`, tone: 'info' }
    case 'OBSERVE': return { key: 'observed', text: opts.long ? `Observed${ours} (watch only)` : `Observed${ours}`, tone: 'neutral' }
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
  proposed: 'Proposed', observed: 'Observed', 'in-draft': 'In a draft', ok: 'OK', skipped: 'Skipped', capped: 'Capped', 'too-small': 'Too small', none: 'No run yet',
}

export interface FlagPill { key: string; label: string; tone: Tone; words: string }

/** The row's flags and skips as pills: short words on the pill, the stored words (`FBA_FLAG_WORDS`, `FBA_SKIP_WORDS`) as its title. */
export function flagPills(row: FbaSkuRow, fromCode: string): FlagPill[] {
  const out: FlagPill[] = []
  if (row.skip?.code === 'INBOUND_STALE') out.push({ key: 'INBOUND_STALE', label: 'Inbound old', tone: 'warning', words: row.skip.words || FBA_SKIP_WORDS.INBOUND_STALE })
  if (row.skip?.code === 'NO_CASE_SIZE') out.push({ key: 'NO_CASE_SIZE', label: 'No case size', tone: 'warning', words: row.skip.words || FBA_SKIP_WORDS.NO_CASE_SIZE })
  if (!row.skip && row.limitedBy === 'WAREHOUSE') {
    out.push({ key: 'WAREHOUSE', label: `Capped · ${n0(row.warehouseFree)} free`, tone: 'warning', words: `Capped by ${fromCode} free stock: ${n0(row.warehouseFree)} may leave, the need is ${n0(row.need)}` })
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

/** The bands by days of cover, from the settings the server used (`fbaBand`: Critical ≤ L/2, High ≤ L, Reorder ≤ L + SD). */
export function runwayBands(s: Pick<FbaSendSettings, 'daysToAmazon' | 'safetyDays'>): RunwayBandSpec[] {
  const L = s.daysToAmazon
  return [
    { until: Math.max(1, Math.round(L / 2)), tone: 'bad', label: 'Critical' },
    { until: Math.max(1, L), tone: 'warn', label: 'High' },
    { until: Math.max(1, L + s.safetyDays), tone: 'neutral', label: 'Reorder' },
    { until: 100_000, tone: 'good', label: 'Covered' },
  ]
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
  coverDays: number | null
  need: string
  ours: string
  /** "4 × 24" / "22 loose" / ''. */
  pack: string
  amazonSays: string
  ruleId: string | null
  ruleText: string
  decisionKey: DecisionKey
  decisionText: string
  decisionTone: Tone
  decisionWhy: string | null
  flags: FlagPill[]
  runway: RunwaySpec | null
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

export interface AutoRead { rules: AutoRule[]; lines: RunLine[] }

export function skuRow(row: FbaSkuRow, answer: Pick<FbaSkuAnswer, 'settings' | 'market' | 'from'>, auto: AutoRead | null): SkuRowView {
  const band = row.band ?? null
  const rule = auto ? ruleOf(row.productId, answer.market, auto.rules, auto.lines) : null
  const line = auto ? lastLineOf(row.productId, rule, auto.lines) : null
  const decision = line ? decisionWords(line, { inDrafts: row.inDrafts }) : { key: 'none' as const, text: auto ? 'No run yet' : '—', tone: 'neutral' as Tone }
  const skipped = !!row.skip
  return {
    id: row.productId,
    productId: row.productId,
    sku: row.sku,
    title: productTitle(row),
    name: row.name ?? '',
    image: row.thumbnailUrl ?? null,
    market: answer.market,
    band,
    bandKey: band ? BAND_KEY[band] : null,
    bandText: band ? BAND_WORDS[band] : '—',
    bandTone: band ? BAND_PILL[band] : 'neutral',
    cover: row.fbaCover === null ? '—' : `${n0(row.fbaCover)} d`,
    coverDays: row.fbaCover,
    need: skipped ? '—' : n0(row.need),
    ours: !skipped && row.ours && row.ours.units > 0 ? n0(row.ours.units) : '—',
    pack: skipped ? '' : packText(row.ours),
    amazonSays: row.amazonSays?.qty != null ? n0(row.amazonSays.qty) : 'no advice',
    ruleId: rule?.id ?? null,
    ruleText: rule ? ruleWords(rule) : auto ? 'No rule' : '—',
    decisionKey: decision.key,
    decisionText: decision.text,
    decisionTone: decision.tone,
    decisionWhy: line ? [`Run ${line.runDay}`, line.reason].filter(Boolean).join(': ') : null,
    flags: flagPills(row, answer.from.code),
    runway: runwaySpec(row, answer.settings, answer.from.code),
  }
}

/** Every row, sorted by rule, then band (worst first), then cover, then SKU. */
export function skuRows(answer: Pick<FbaSkuAnswer, 'rows' | 'settings' | 'market' | 'from'>, auto: AutoRead | null): SkuRowView[] {
  return answer.rows.map((r) => skuRow(r, answer, auto)).sort((a, b) =>
    (a.ruleId ? 0 : 1) - (b.ruleId ? 0 : 1)
    || a.ruleText.localeCompare(b.ruleText)
    || (BAND_ORDER[a.band ?? ''] ?? 9) - (BAND_ORDER[b.band ?? ''] ?? 9)
    || (a.coverDays ?? Infinity) - (b.coverDays ?? Infinity)
    || a.sku.localeCompare(b.sku))
}

/** The rows the filters keep. */
export function filterRows(rows: readonly SkuRowView[], p: Pick<SkusParams, 'q' | 'band' | 'rule' | 'decision'>): SkuRowView[] {
  const want = p.q.trim().toLowerCase()
  return rows.filter((r) => (!want || `${r.sku} ${r.name}`.toLowerCase().includes(want))
    && (!p.band || r.bandKey === p.band)
    && (!p.rule || (p.rule === 'none' ? r.ruleId === null : r.ruleId === p.rule))
    && (!p.decision || r.decisionKey === p.decision))
}

/* ── the band strip ───────────────────────────────────────────────────────────────────────────── */

export interface BandSegment { id: BandKey; label: string; value: number; tone: 'bad' | 'warn' | 'cat-1' | 'neutral' }

export function bandSegments(rows: readonly Pick<SkuRowView, 'bandKey'>[]): BandSegment[] {
  const count = (k: BandKey) => rows.filter((r) => r.bandKey === k).length
  return [
    { id: 'critical', label: 'Critical', value: count('critical'), tone: 'bad' },
    { id: 'high', label: 'High', value: count('high'), tone: 'warn' },
    { id: 'reorder', label: 'Reorder', value: count('reorder'), tone: 'cat-1' },
    { id: 'ok', label: 'OK', value: count('ok'), tone: 'neutral' },
  ]
}

/** "5 SKUs · 2 below the reorder point". */
export function stripSummary(rows: readonly Pick<SkuRowView, 'bandKey'>[]): { count: string; below: string | null } {
  const below = rows.filter((r) => r.bandKey === 'critical' || r.bandKey === 'high' || r.bandKey === 'reorder').length
  return { count: plural(rows.length, 'SKU'), below: below ? `${n0(below)} below the reorder point` : null }
}

export const countText = (n: number): string => `${plural(n, 'FBA SKU')} · live numbers`
export const footText = (shown: number, total: number, truncated = false): string =>
  `${n0(shown)} of ${plural(total, 'SKU')} · sorted by rule, then band${truncated ? ' · only the first 2,000 FBA SKUs are read' : ''}`

export const SKUS_EMPTY = { title: 'No FBA SKU', description: 'No product of this business is sold through FBA yet.' } as const
export const SKUS_NO_MATCH = { title: 'No SKU matches', description: 'Nothing matches the search and filters. Clear them to see every FBA SKU.' } as const

/* ── the CSV (Export CSV: the rows as filtered, built here, nothing sent) ─────────────────────── */

const CSV_HEAD = ['SKU', 'Name', 'Market', 'Band', 'Cover', 'Need', 'Ours', 'Pack', 'Amazon says', 'Rule', 'Last run', 'Flag']
/** A text cell a spreadsheet would run as a formula gets a leading ' (CSV injection); quotes where needed. */
const cell = (v: string): string => {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
  return /[",\n\r;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}
const csvCell = (v: string): string => (/^[\d,]+(\.\d+)?$/.test(v) ? v.replace(/,/g, '') : cell(v))

export function skusCsv(rows: readonly SkuRowView[]): string {
  const lines = rows.map((r) => [r.sku, r.name, r.market, r.bandText, r.cover.replace(/ d$/, ''), r.need, r.ours, r.pack, r.amazonSays, r.ruleText, r.decisionText, r.flags.map((f) => f.label).join('; ')].map(csvCell).join(','))
  return [CSV_HEAD.join(','), ...lines].join('\n')
}
export const csvName = (now = new Date()): string => `fba-skus-${now.toISOString().slice(0, 10)}.csv`

/* ── the SKU window (F04) ─────────────────────────────────────────────────────────────────────── */

export interface WaterfallSpec { id: string; kind: 'start' | 'step' | 'total'; label: string; amount: number }

export interface WindowView {
  sku: string
  productId: string
  title: string
  subtitle: string
  bandText: string
  bandTone: Tone
  band: FbaBand | null
  cover: string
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
  links: { fbaStock: string; product: string; replenishment: string }
}

export function windowView(row: FbaSkuRow, answer: Pick<FbaSkuAnswer, 'settings' | 'market' | 'from' | 'pool' | 'speedWindowDays' | 'generatedAt'>, auto: AutoRead | null, timeZone?: string): WindowView {
  const s = answer.settings
  const r = row as FbaSkuRow & Record<string, unknown>
  const v = row.speed
  const a = row.fbaAvailable
  const t = row.fbaInTransit
  const open = row.inOpenPlansOrDrafts
  const total = s.daysToAmazon + s.safetyDays + s.targetCoverDays
  const target = Math.ceil(Math.round(v * total * 1e6) / 1e6)
  const ours = !row.skip && row.ours ? row.ours.units : null
  const pack = packText(row.ours)
  const rule = auto ? ruleOf(row.productId, answer.market, auto.rules, auto.lines) : null
  const band = row.band ?? null
  const amazonIn = num(r.amazonInTransit)
  const marked = num(r.markedShipped)
  const fromAvailable = num(r.fromAvailable)
  const draftsHere = num(r.inOpenDraftsFromHere)
  const perDay = num(r.ownChannelsPerDay)

  let waterfall: WaterfallSpec[] | null = null
  if (v > 0 && !row.skip) {
    waterfall = [
      { id: 'target', kind: 'start', label: `Speed ${n1(v)} a day × ${total} d`, amount: target },
      { id: 'fba', kind: 'step', label: '− At Amazon now', amount: -a },
      { id: 'transit', kind: 'step', label: '− On the way to Amazon', amount: -t },
      { id: 'plans', kind: 'step', label: '− In open plans and drafts', amount: -open },
    ]
    const running = target - a - t - open
    if (row.need !== running) waterfall.push({ id: 'floor', kind: 'step', label: 'Nothing below 0', amount: row.need - running })
    waterfall.push({ id: 'need', kind: 'total', label: '= Need', amount: row.need })
    if (ours !== null && ours > 0) {
      if (ours !== row.need) {
        waterfall.push({
          id: 'pack', kind: 'step', amount: ours - row.need,
          label: row.limitedBy === 'WAREHOUSE' ? `− Capped by ${answer.from.code} free stock` : row.limitedBy === 'CASES' ? '− Whole cases only' : `Packed, ${ROUND_WORDS[s.rounding] ?? 'rounded'}`,
        })
      }
      waterfall.push({ id: 'ours', kind: 'total', label: `Ours · ${pack}${row.limitedBy ? '' : `, ${ROUND_WORDS[s.rounding] ?? ''}`}`, amount: ours })
    }
  }

  const amazon = row.amazonSays?.qty ?? null
  const versusWords = `Ours ${ours !== null && ours > 0 ? n0(ours) : row.skip ? '— (skipped)' : '0'} · ${amazon !== null ? `Amazon says ${n0(amazon)}` : 'Amazon gives no advice'}`
  const asOf = row.amazonSays?.asOf ? whenWords(row.amazonSays.asOf, { timeZone }) : null

  return {
    sku: row.sku,
    productId: row.productId,
    title: `${productTitle(row)} · ${row.sku}`,
    subtitle: `Amazon ${answer.market} pool · from ${answer.from.code} · ${rule ? `rule ${ruleWords(rule)}` : 'no rule'}`,
    bandText: band ? BAND_WORDS[band] : 'No band',
    bandTone: band ? BAND_PILL[band] : 'neutral',
    band,
    cover: row.fbaCover === null ? 'No cover' : `Cover ${n0(row.fbaCover)} d`,
    runwayTitle: `Runway · days of stock at Amazon ${answer.market}`,
    runway: runwaySpec(row, s, answer.from.code),
    runwayEmpty: row.skip ? `Skipped: ${row.skip.words}` : 'No Amazon sales in the speed window, so there is no runway to draw.',
    whyTitle: ours !== null && ours > 0 ? `Why ${n0(ours)} units · ${row.sku}` : `Why nothing to send · ${row.sku}`,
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
    rule: rule ? { id: rule.id, heading: `This SKU’s rule · ${ruleWords(rule)}`, line: ruleLine(rule, s) } : null,
    noRule: auto ? `No rule covers this SKU in ${answer.market}: the daily run does not look at it.` : 'The rules could not be read.',
    links: { fbaStock: crossLinkHref('stockFba'), product: crossLinkHref('product', row.productId), replenishment: crossLinkHref('replenishFba') },
  }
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

/** The open proposal that holds this SKU (its newest), for "Open the proposal". */
export const pendingFor = (productId: string, pending: readonly PendingProposal[]): PendingProposal | null =>
  pending.find((p) => p.productIds.includes(productId)) ?? null

export const proposalHref = (id: string): string => `${FBA_HOME}?view=proposals&proposal=${encodeURIComponent(id)}`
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
