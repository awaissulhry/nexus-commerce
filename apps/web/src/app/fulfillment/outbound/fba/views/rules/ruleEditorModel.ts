/**
 * FBA home › Rules — the rules and the rule window (`?rule=new|<id>`, board F02FbaRuleEditor; spec P2 §B4) — the pure
 * part: a rule as `GET /api/fba/inbound/automation/rules` sends it, the table's words per row, the form the window edits
 * and the body POST (create) / PATCH (change) gets, and the "Test on today's data" answer in words. A new rule starts
 * OFF on the server; the most specific rule (SKU › brand › business) wins when two rules of one market match a SKU.
 * Framework-free (Node tests).
 */
import { isFbaPackMode, isFbaRounding, type FbaPackMode, type FbaRounding } from '@nexus/shared/fba-send-qty'

import type { StatusTone } from '../../../../_ui/statusTone'
import { fbaBandWords } from '../fbaBand'
import { fbaLevelTone } from '../fbaLevel'
import { LEVEL_WORDS, asLevel, targetDays, wholeOf, type Days, type Level } from './settingsModel'

export interface RuleTrigger { reorderPoint: boolean; unitsAtOrBelow: number | null; coverAtOrBelowDays: number | null }
export interface RuleOverrides {
  daysToAmazon?: number; safetyDays?: number; targetCoverDays?: number; keepBackDays?: number
  packMode?: FbaPackMode; rounding?: FbaRounding
}
export interface RuleLastRun {
  id: string; status: string; kind: string; runDay: string; skipReason: string | null
  counts: { looked?: number; due?: number; proposed?: number; units?: number; proposals?: number; skipped?: number } | null
  finishedAt: string | null
}
export interface Rule {
  id: string; name: string; level: Level; scope: 'BUSINESS' | 'BRAND' | 'SKU'; market: string
  fromLocationIds: string[]; from: Array<{ id: string; code: string | null }>
  brands: string[]; productTypes: string[]; productIds: string[]
  trigger: RuleTrigger; overrides: RuleOverrides
  maxUnitsPerSku: number | null; minLineUnits: number | null; minDraftUnits: number | null; note: string | null
  updatedAt: string | null
  lastRun: RuleLastRun | null
}


const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
const numOrNull = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v: unknown) => (typeof v === 'string' ? v : null)

function readTrigger(v: unknown): RuleTrigger {
  const t = isRecord(v) ? v : {}
  return { reorderPoint: t.reorderPoint === true, unitsAtOrBelow: numOrNull(t.unitsAtOrBelow), coverAtOrBelowDays: numOrNull(t.coverAtOrBelowDays) }
}

function readOverrides(v: unknown): RuleOverrides {
  const o = isRecord(v) ? v : {}
  const out: RuleOverrides = {}
  for (const k of ['daysToAmazon', 'safetyDays', 'targetCoverDays', 'keepBackDays'] as const) {
    const n = numOrNull(o[k])
    if (n !== null) out[k] = n
  }
  if (isFbaPackMode(o.packMode)) out.packMode = o.packMode
  if (isFbaRounding(o.rounding)) out.rounding = o.rounding
  return out
}

/** One rule from the server; null when it is not one. */
export function readRule(v: unknown): Rule | null {
  if (!isRecord(v) || typeof v.id !== 'string' || typeof v.name !== 'string') return null
  const scope = v.scope === 'BRAND' || v.scope === 'SKU' ? v.scope : 'BUSINESS'
  const last = isRecord(v.lastRun) ? v.lastRun : null
  return {
    id: v.id, name: v.name, level: asLevel(v.level) ?? 'OFF', scope, market: str(v.market) ?? '',
    fromLocationIds: strs(v.fromLocationIds),
    from: Array.isArray(v.from) ? v.from.filter(isRecord).map((f) => ({ id: String(f.id ?? ''), code: str(f.code) })) : [],
    brands: strs(v.brands), productTypes: strs(v.productTypes), productIds: strs(v.productIds),
    trigger: readTrigger(v.trigger), overrides: readOverrides(v.overrides),
    maxUnitsPerSku: numOrNull(v.maxUnitsPerSku), minLineUnits: numOrNull(v.minLineUnits), minDraftUnits: numOrNull(v.minDraftUnits),
    note: str(v.note), updatedAt: str(v.updatedAt),
    lastRun: last && typeof last.id === 'string' ? {
      id: last.id, status: str(last.status) ?? '', kind: str(last.kind) ?? '', runDay: str(last.runDay) ?? '',
      skipReason: str(last.skipReason), counts: isRecord(last.counts) ? (last.counts as RuleLastRun['counts']) : null, finishedAt: str(last.finishedAt),
    } : null,
  }
}

export const readRules = (v: unknown): Rule[] => (Array.isArray(v) ? v.map(readRule).filter((r): r is Rule => r !== null) : [])

/* ── the table's words (board F02) ──────────────────────────────────────────────────────────── */

/** A level's tone: the Outbound tone map (lead ruling R4: Off = warning), through the FBA views' one level map. */
export const LEVEL_TONE: Record<Level, StatusTone> = { AUTO: fbaLevelTone('AUTO'), PROPOSE: fbaLevelTone('PROPOSE'), OBSERVE: fbaLevelTone('OBSERVE'), OFF: fbaLevelTone('OFF') }

const fromCodes = (r: Rule) => r.from.map((f) => f.code ?? '?').join(', ') || '—'
/** "Amazon DE · from IT-MAIN". */
export const ruleSub = (r: Rule) => `Amazon ${r.market} · from ${fromCodes(r)}`

/** "Every brand" · "Brand GALE" · "Brands GALE, MOSS · type Jacket" · "2 products". */
export function whichSkus(r: Rule): string {
  const types = r.productTypes.length ? ` · type ${r.productTypes.join(', ')}` : ''
  if (r.scope === 'SKU') return `${r.productIds.length} ${r.productIds.length === 1 ? 'product' : 'products'} by name${types}`
  if (r.brands.length === 0) return `Every brand${types}`
  return `${r.brands.length === 1 ? 'Brand' : 'Brands'} ${r.brands.join(', ')}${types}`
}

/** "At the reorder point" · "Cover ≤ 16 d" · "Units ≤ 25" — every condition set, joined by "or". */
export function proposesWhen(t: RuleTrigger): string {
  const parts: string[] = []
  if (t.reorderPoint) parts.push('At the reorder point')
  if (t.coverAtOrBelowDays !== null) parts.push(`Cover ≤ ${t.coverAtOrBelowDays} d`)
  if (t.unitsAtOrBelow !== null) parts.push(`Units ≤ ${t.unitsAtOrBelow}`)
  return parts.length ? parts.join(' or ') : 'At the reorder point'
}

/** The days a rule uses: its own where set, else the business's. */
export function ruleDays(r: Pick<Rule, 'overrides'>, business: Days): Days {
  return {
    daysToAmazon: r.overrides.daysToAmazon ?? business.daysToAmazon,
    safetyDays: r.overrides.safetyDays ?? business.safetyDays,
    targetCoverDays: r.overrides.targetCoverDays ?? business.targetCoverDays,
  }
}

/** Target column: { main: "60 d", sub: "(9 + 7 + 44)" } when the rule changes a day, else { main: "51 d", sub: "(default)" }. */
export function targetWords(r: Pick<Rule, 'overrides'>, business: Days | null): { main: string; sub: string; own: boolean } {
  const own = r.overrides.daysToAmazon !== undefined || r.overrides.safetyDays !== undefined || r.overrides.targetCoverDays !== undefined
  if (!business) return { main: '—', sub: own ? '(own days)' : '(default)', own }
  const d = ruleDays(r, business)
  return own
    ? { main: `${targetDays(d)} d`, sub: `(${d.daysToAmazon} + ${d.safetyDays} + ${d.targetCoverDays})`, own }
    : { main: `${targetDays(d)} d`, sub: '(default)', own }
}

/** The last run in words (a Run now or a Watch rule only logs: "would"): "4 SKUs · 14 u" · "would: 1 SKU · 22 u" · "skipped: …" · "No run yet". */
export function lastRunWords(r: Pick<Rule, 'lastRun' | 'level'>): { text: string; units: number | null; tone: 'neutral' | 'warning' | 'danger' } {
  const run = r.lastRun
  if (!run) return { text: 'No run yet', units: null, tone: 'neutral' }
  if (run.status === 'SKIPPED') return { text: `Skipped: ${run.skipReason ?? 'no reason stored'}`, units: null, tone: 'warning' }
  if (run.status === 'FAILED') return { text: 'Failed', units: null, tone: 'danger' }
  if (run.status === 'RUNNING') return { text: 'Running…', units: null, tone: 'neutral' }
  const skus = run.counts?.proposed ?? 0
  const units = run.counts?.units ?? 0
  if (skus === 0) return { text: `Nothing due · ${run.counts?.looked ?? 0} SKUs looked at`, units: null, tone: 'neutral' }
  const words = `${skus} ${skus === 1 ? 'SKU' : 'SKUs'} · `
  return { text: run.kind === 'MANUAL' || r.level === 'OBSERVE' ? `would: ${words}` : words, units, tone: 'neutral' }
}

/* ── the v3 table's words (board F32: Markets · Send as · Target cover · Min – max a SKU · Carrier · Schedule) ── */

/** "Cartons" (case packs first, then loose units in mixed cartons) or "Units" (every unit loose); the business's when the rule has none. */
export function sendAsWords(r: Pick<Rule, 'overrides'>, businessPack: FbaPackMode | null): string {
  const pack = r.overrides.packMode ?? businessPack
  if (!pack) return '—'
  return pack === 'LOOSE_ONLY' ? 'Units' : 'Cartons'
}

/** "12 – 120": the smallest line the rule sends (0 = no minimum) and the most a SKU (the rule's, else the business limit). */
export function minMaxWords(r: Pick<Rule, 'minLineUnits' | 'maxUnitsPerSku'>, businessSkuUnits: number | null): string {
  const max = r.maxUnitsPerSku ?? businessSkuUnits
  return `${r.minLineUnits ?? 0} – ${max ?? '—'}`
}

/** The partnered carrier every rule keeps (Owner ruling O11: parcels partnered, a pallet always goes to a person). */
export const CARRIER_WORDS = 'Parcel; pallet → a person'

/** "Nightly" · "Nightly + low stock" (the business's low-stock run is on and the rule may propose). */
export function scheduleWords(r: Pick<Rule, 'level'>, lowStockOn: boolean): string {
  return lowStockOn && (r.level === 'PROPOSE' || r.level === 'AUTO') ? 'Nightly + low stock' : 'Nightly'
}

/** "3 rules · one per From warehouse and brand set" — the v3 toolbar count. */
export function rulesCountV3(rules: readonly Rule[]): string {
  if (rules.length === 0) return 'No rules yet'
  return `${rules.length} ${rules.length === 1 ? 'rule' : 'rules'} · one per From warehouse and brand set`
}

/** "IT · every brand" style sub line: "from IT-MAIN". */
export const fromWords = (r: Rule) => `from ${r.from.map((f) => f.code ?? '?').join(', ') || '—'}`

/* ── the form (rule window) ─────────────────────────────────────────────────────────────────── */

export type TriggerKind = 'reorder' | 'cover' | 'units'

export interface RuleForm {
  name: string
  market: string
  fromId: string
  /** A stored second From warehouse, kept as it is (the window edits the first). */
  moreFromIds: string[]
  level: Level
  brands: string[]
  /** A SKU rule's products, kept as they are (the window shows how many). */
  productIds: string[]
  productTypes: string[]
  trigger: TriggerKind
  coverDays: string
  units: string
  daysToAmazon: string
  safetyDays: string
  targetCoverDays: string
  /** '' = the business default. */
  packMode: FbaPackMode | ''
  rounding: FbaRounding | ''
  maxUnitsPerSku: string
  minLineUnits: string
  minDraftUnits: string
  keepBackDays: number | null
}

const t = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n))

export function triggerKindOf(tr: RuleTrigger): TriggerKind {
  if (tr.coverAtOrBelowDays !== null && !tr.reorderPoint) return 'cover'
  if (tr.unitsAtOrBelow !== null && !tr.reorderPoint && tr.coverAtOrBelowDays === null) return 'units'
  return 'reorder'
}

/** The conditions a stored rule has beyond the one the window shows (a rule may hold several): said under the choice. */
export function extraConditions(tr: RuleTrigger): string | null {
  const set = [tr.reorderPoint, tr.coverAtOrBelowDays !== null, tr.unitsAtOrBelow !== null].filter(Boolean).length
  return set > 1 ? `Saved now: ${proposesWhen(tr)}. Saving keeps only the one chosen here.` : null
}

export function newRuleForm(defaults: { market: string; fromId: string }): RuleForm {
  return {
    name: '', market: defaults.market, fromId: defaults.fromId, moreFromIds: [], level: 'OFF', brands: [], productIds: [], productTypes: [],
    trigger: 'reorder', coverDays: '', units: '', daysToAmazon: '', safetyDays: '', targetCoverDays: '',
    packMode: '', rounding: '', maxUnitsPerSku: '', minLineUnits: '', minDraftUnits: '', keepBackDays: null,
  }
}

export function ruleForm(r: Rule): RuleForm {
  return {
    name: r.name, market: r.market, fromId: r.fromLocationIds[0] ?? '', moreFromIds: r.fromLocationIds.slice(1), level: r.level,
    brands: [...r.brands], productIds: [...r.productIds], productTypes: [...r.productTypes],
    trigger: triggerKindOf(r.trigger), coverDays: t(r.trigger.coverAtOrBelowDays), units: t(r.trigger.unitsAtOrBelow),
    daysToAmazon: t(r.overrides.daysToAmazon), safetyDays: t(r.overrides.safetyDays), targetCoverDays: t(r.overrides.targetCoverDays),
    packMode: r.overrides.packMode ?? '', rounding: r.overrides.rounding ?? '',
    maxUnitsPerSku: t(r.maxUnitsPerSku), minLineUnits: t(r.minLineUnits), minDraftUnits: t(r.minDraftUnits),
    keepBackDays: r.overrides.keepBackDays ?? null,
  }
}

/** A number field as the server reads it: empty → null, a whole number → it, else the text (the server says why). */
const field = (text: string): number | string | null => {
  const n = wholeOf(text)
  return n === null ? null : Number.isNaN(n) ? text.trim() : n
}

/** The scope from the form: products named → SKU; brands chosen → BRAND; else the whole business. */
export const scopeOf = (f: Pick<RuleForm, 'productIds' | 'brands'>): Rule['scope'] => (f.productIds.length ? 'SKU' : f.brands.length ? 'BRAND' : 'BUSINESS')

/** The body POST (new) and PATCH (change) get. `level` rides only on PATCH: the server makes a new rule OFF. */
export function ruleBody(f: RuleForm, mode: 'create' | 'update'): Record<string, unknown> {
  const overrides: Record<string, unknown> = {}
  for (const k of ['daysToAmazon', 'safetyDays', 'targetCoverDays'] as const) {
    const v = field(f[k])
    if (v !== null) overrides[k] = v
  }
  if (f.keepBackDays !== null) overrides.keepBackDays = f.keepBackDays
  if (f.packMode) overrides.packMode = f.packMode
  if (f.rounding) overrides.rounding = f.rounding
  const body: Record<string, unknown> = {
    name: f.name.trim(),
    scope: scopeOf(f),
    market: f.market,
    fromLocationIds: [f.fromId, ...f.moreFromIds.filter((id) => id && id !== f.fromId)].filter(Boolean),
    brands: f.brands,
    productTypes: f.productTypes,
    productIds: f.productIds,
    trigger: {
      reorderPoint: f.trigger === 'reorder',
      coverAtOrBelowDays: f.trigger === 'cover' ? field(f.coverDays) ?? '' : null,
      unitsAtOrBelow: f.trigger === 'units' ? field(f.units) ?? '' : null,
    },
    overrides: Object.keys(overrides).length ? overrides : null,
    maxUnitsPerSku: field(f.maxUnitsPerSku),
    minLineUnits: field(f.minLineUnits),
    minDraftUnits: field(f.minDraftUnits),
  }
  if (mode === 'update') body.level = f.level
  return body
}

/** What the person must fill before Save asks the server (the rest the server checks and says). Null when ready. */
export function formGap(f: RuleForm): string | null {
  if (!f.name.trim()) return 'Give the rule a name.'
  if (!f.market) return 'Choose the Amazon market.'
  if (!f.fromId) return 'Choose the From warehouse.'
  if (f.trigger === 'cover' && !f.coverDays.trim()) return 'Type the cover days that start a proposal.'
  if (f.trigger === 'units' && !f.units.trim()) return 'Type the units at Amazon that start a proposal.'
  return null
}

/* ── F34: the target cover as one number ─────────────────────────────────────────────────────── */

/** The rule's target cover (days to Amazon + safety + cover) as typed, from the form's own days or the business's. */
export function targetCoverText(f: Pick<RuleForm, 'daysToAmazon' | 'safetyDays' | 'targetCoverDays'>, business: Days): string {
  if (!f.daysToAmazon.trim() && !f.safetyDays.trim() && !f.targetCoverDays.trim()) return ''
  const pick = (text: string, saved: number) => { const n = wholeOf(text); return n === null || Number.isNaN(n) ? saved : n }
  return String(pick(f.daysToAmazon, business.daysToAmazon) + pick(f.safetyDays, business.safetyDays) + pick(f.targetCoverDays, business.targetCoverDays))
}

/**
 * A typed target cover → the cover days the rule stores (target − days to Amazon − safety); '' = the business default.
 * A target that is not a whole number, or shorter than the lead days, rides as typed (the server says why).
 */
export function coverFromTarget(text: string, f: Pick<RuleForm, 'daysToAmazon' | 'safetyDays'>, business: Days): string {
  const n = wholeOf(text)
  if (n === null) return ''
  if (Number.isNaN(n)) return text.trim()
  const lead = (wholeOf(f.daysToAmazon) ?? business.daysToAmazon) + (wholeOf(f.safetyDays) ?? business.safetyDays)
  return Number.isNaN(lead) ? text.trim() : String(n - lead)
}

/** The markets whose partnered-carrier terms are not ticked: "ES: Seller Central terms not ticked → it runs at Propose until ticked." */
export function termsNote(markets: ReadonlyArray<{ marketplace: string; active: boolean; termsAccepted: boolean }> | null, chosen: string): string | null {
  const m = markets?.find((x) => x.marketplace === chosen)
  if (!m || m.termsAccepted) return null
  return `${chosen}: Seller Central terms not ticked → it runs at Propose until ticked.`
}

/** Why Auto within limits may not be picked for a rule here (the server refuses it too), else null. */
export function ruleAutoHeld(o: { isOwner: boolean; autoSwitch: boolean }): string | null {
  if (!o.autoSwitch) return 'Auto within limits is switched off on this server: a rule at Auto acts as Propose.'
  if (!o.isOwner) return 'Only the Owner sets a rule to Auto within limits.'
  return null
}

/* ── Test on today's data (POST …/rules/:id/test, nothing saved) ────────────────────────────── */

export interface TestSku { sku: string; band: string | null; cover: number | null; ours: number; decision: string; reason: string | null }
export interface TestAnswer {
  status: string
  skipReason: string | null
  counts: { looked: number; proposed: number; units: number }
  skus: TestSku[]
}

export function readTest(body: unknown): TestAnswer | null {
  if (!isRecord(body) || typeof body.status !== 'string') return null
  const c = isRecord(body.counts) ? body.counts : {}
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  return {
    status: body.status,
    skipReason: str(body.skipReason),
    counts: { looked: n(c.looked), proposed: n(c.proposed), units: n(c.units) },
    skus: Array.isArray(body.skus) ? body.skus.filter(isRecord).map((x) => ({
      sku: str(x.sku) ?? '?', band: str(x.band), cover: numOrNull(x.cover), ours: n(x.ours), decision: str(x.decision) ?? '', reason: str(x.reason),
    })) : [],
  }
}

/** The test in the board's words: { head: "2 SKUs · 72 units", text: "to Amazon DE: GALE-JKT-RED-M 48 (Low, 8 d), …" }. */
export function testWords(a: TestAnswer, market: string): { head: string | null; text: string } {
  if (a.status === 'SKIPPED') return { head: null, text: `The run would be skipped: ${a.skipReason ?? 'no reason given'}. Nothing would be proposed.` }
  if (a.status === 'FAILED') return { head: null, text: 'The test failed on the server. Nothing was saved.' }
  const proposed = a.skus.filter((s) => s.ours > 0 && (s.decision === 'PROPOSE' || s.decision === 'OBSERVE' || s.decision === 'CAPPED'))
  if (proposed.length === 0) return { head: null, text: `Would propose nothing: ${a.counts.looked} ${a.counts.looked === 1 ? 'SKU' : 'SKUs'} looked at, none due.` }
  const units = proposed.reduce((n, s) => n + s.ours, 0)
  const lines = proposed.slice(0, 6).map((s) => `${s.sku} ${s.ours}${s.band ? ` (${fbaBandWords(s.band)}${s.cover !== null ? `, ${s.cover} d` : ''})` : ''}`)
  const more = proposed.length > 6 ? `, and ${proposed.length - 6} more` : ''
  const rest = a.counts.looked - proposed.length
  return {
    head: `${proposed.length} ${proposed.length === 1 ? 'SKU' : 'SKUs'} · ${units} units`,
    text: `to Amazon ${market}: ${lines.join(', ')}${more}.${rest > 0 ? ` ${rest} other ${rest === 1 ? 'SKU' : 'SKUs'}: nothing.` : ''}`,
  }
}

export const RULE_COPY = {
  newTitle: 'New rule',
  title: (name: string) => `Rule · ${name}`,
  subtitle: (runAt: string) => `One market, one or two From warehouses. Saved rules run at ${runAt} Rome.`,
  emptyDays: 'Empty field = the business default.',
  testTitle: 'Test on today’s data · nothing saved',
  testIdle: 'Press Test on today’s data: the run’s maths on today’s numbers for the saved rule. Nothing is saved.',
  testNew: 'Save the rule first: the test runs a saved rule on today’s numbers.',
  testDirty: 'The test runs the rule as saved, not your unsaved changes.',
  footNote: 'A new rule starts Off. Most specific filter wins when two rules of one market match a SKU.',
  keys: 'Keys: Enter Open the rule · N New rule',
  levelWords: LEVEL_WORDS,
} as const

/* ── the window's lists: Amazon markets, warehouses, brands ────────────────────────────────── */

export const MARKETS_ROUTE = '/api/marketplaces/grouped'
export const LOCATIONS_ROUTE = '/api/stock/locations'
export const BRANDS_ROUTE = '/api/brand-kits/_meta/brands'

const listOrThrow = (status: number, body: unknown): Record<string, unknown> => {
  if (status < 200 || status >= 300 || !isRecord(body)) throw new Error(isRecord(body) && typeof body.error === 'string' ? body.error : `The server answered ${status}.`)
  return body
}

/** The business's active Amazon markets: [{ code: 'DE', name: 'Amazon Germany' }]. */
export function readMarkets(status: number, body: unknown): Array<{ code: string; name: string }> {
  const b = listOrThrow(status, body)
  const list = Array.isArray(b.AMAZON) ? b.AMAZON : []
  return list.filter(isRecord).filter((m) => m.isActive !== false && typeof m.code === 'string')
    .map((m) => ({ code: String(m.code), name: str(m.name) ?? `Amazon ${String(m.code)}` }))
}

/** Active warehouses (a rule's From; FBA settings' feed list): [{ id, code }]. */
export function readWarehouses(status: number, body: unknown): Array<{ id: string; code: string }> {
  const b = listOrThrow(status, body)
  const list = Array.isArray(b.locations) ? b.locations : []
  return list.filter(isRecord).filter((l) => l.type === 'WAREHOUSE' && l.isActive !== false && typeof l.id === 'string')
    .map((l) => ({ id: String(l.id), code: str(l.code) ?? String(l.id) }))
}

/** The catalogue's brands, with how many products carry each. */
export function readBrands(status: number, body: unknown): Array<{ brand: string; products: number }> {
  const b = listOrThrow(status, body)
  const list = Array.isArray(b.brands) ? b.brands : []
  return list.filter(isRecord).filter((x) => typeof x.brand === 'string')
    .map((x) => ({ brand: String(x.brand), products: typeof x.productCount === 'number' ? x.productCount : 0 }))
}

/** "Matches 23 products today · product type: any" — the brands' product counts (the catalogue's, before the rule's trigger). */
export function matchWords(f: Pick<RuleForm, 'brands' | 'productIds' | 'productTypes'>, brands: ReadonlyArray<{ brand: string; products: number }> | null): string {
  const types = f.productTypes.length ? f.productTypes.join(', ') : 'any'
  if (f.productIds.length) return `${f.productIds.length} ${f.productIds.length === 1 ? 'product' : 'products'} named in the rule · product type: ${types}`
  if (f.brands.length === 0) return `Every brand · product type: ${types}`
  if (!brands) return `Brand ${f.brands.join(', ')} · product type: ${types}`
  const n = f.brands.reduce((sum, b) => sum + (brands.find((x) => x.brand.toLowerCase() === b.toLowerCase())?.products ?? 0), 0)
  return `${n} ${n === 1 ? 'product' : 'products'} in the catalogue · product type: ${types}`
}
