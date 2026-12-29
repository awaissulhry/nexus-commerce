/**
 * ISR v2 RE-5 — Plan › What-if (boards R11, R11b), pure.
 *
 * Reads (fulfillment.routes.ts W5.3): GET …/replenishment/scenarios (each with its last run's counters) ·
 * GET …/scenarios/:id/runs?limit=3 (the run picker) · GET …/scenarios/:id/runs/:runId (one run's output).
 * Writes: POST …/scenarios (create) · PATCH …/scenarios/:id (RP-4d: typed params + expectedUpdatedAt → 409
 * STALE_SCENARIO) · POST …/scenarios/:id/run · DELETE …/scenarios/:id. A scenario never changes a real suggestion, PO
 * or rule (scenario-planner.service.ts).
 *
 * Three kinds, each with its own fields in the form (no JSON, RE-1 #9):
 *   PROMOTIONAL_UPLIFT    "Demand change"  upliftPct (−100 … 10000 %)
 *   LEAD_TIME_DISRUPTION  "Supplier delay" extraDays (0 … 365) · supplierId (optional: every supplier)
 *   SUPPLIER_SWAP         "Supplier swap"  targetSupplierId
 * and for all: fromDate / toDate (RP-4c: the planner keeps to them), skuFilter (SKUs, a trailing * = prefix), brandFilter (brands; '' = no brand), horizon.
 */
import { HIDDEN_WORD, isHidden } from '../../../_shared/hidden/hiddenMoney'
import { csvLines, dayRange, euros, plural, signedEuros, signedUnits, whenWords } from './planWords'

export const KINDS = ['PROMOTIONAL_UPLIFT', 'LEAD_TIME_DISRUPTION', 'SUPPLIER_SWAP'] as const
export type ScenarioKind = (typeof KINDS)[number]
export const KIND_WORDS: Record<ScenarioKind, string> = {
  PROMOTIONAL_UPLIFT: 'Demand change', LEAD_TIME_DISRUPTION: 'Supplier delay', SUPPLIER_SWAP: 'Supplier swap',
}
export const isKind = (k: unknown): k is ScenarioKind => (KINDS as readonly unknown[]).includes(k)
export const kindWords = (k: string) => (isKind(k) ? KIND_WORDS[k] : k)

export interface ScenarioParams {
  fromDate?: string
  toDate?: string
  skuFilter?: string[]
  /** Brand names; '' = the SKUs without a brand. */
  brandFilter?: string[]
  upliftPct?: number
  extraDays?: number
  supplierId?: string
  targetSupplierId?: string
}

export interface RunSummary {
  id: string
  /** Which scenario it belongs to: the list on the screen is for a moment the one of the scenario before. */
  scenarioId?: string
  status: string
  recsAffected: number
  totalUnitsDelta: number
  /** No key: this person may not see what things cost us. */
  totalCostDeltaCents?: number
  /** SKUs whose cost nobody knows: they are missing in the cost. */
  costNotKnown?: number
  startedAt: string
  finishedAt?: string | null
  durationMs?: number | null
  errorMessage?: string | null
}

export interface Scenario {
  id: string
  name: string
  description: string | null
  kind: string
  params: unknown
  horizonDays: number
  isSaved: boolean
  createdAt: string
  updatedAt: string
  runs?: RunSummary[]
}

export interface RecOutput {
  id: string
  sku: string
  baselineQty: number
  scenarioQty: number
  deltaQty: number
  /** No key: this person may not see what things cost us. null: nobody knows it. */
  baselineCostCents?: number | null
  scenarioCostCents?: number | null
  deltaCostCents?: number | null
  note?: string
}

export interface RunOutput {
  summary: { recsAffected: number; totalUnitsDelta: number; totalCostDeltaCents?: number; stockoutCount: number }
  recommendations: RecOutput[]
  warnings: string[]
}

export interface RunDetail extends RunSummary { output?: RunOutput | null }

export interface Supplier { id: string; name: string }

/** Params as stored (JSON) → typed; anything else dropped. */
export function paramsOf(raw: unknown): ScenarioParams {
  const p = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const out: ScenarioParams = {}
  if (typeof p.fromDate === 'string') out.fromDate = p.fromDate.slice(0, 10)
  if (typeof p.toDate === 'string') out.toDate = p.toDate.slice(0, 10)
  if (Array.isArray(p.skuFilter)) out.skuFilter = p.skuFilter.filter((s): s is string => typeof s === 'string')
  if (Array.isArray(p.brandFilter)) out.brandFilter = p.brandFilter.filter((b): b is string => typeof b === 'string')
  if (typeof p.upliftPct === 'number') out.upliftPct = p.upliftPct
  if (typeof p.extraDays === 'number') out.extraDays = p.extraDays
  if (typeof p.supplierId === 'string') out.supplierId = p.supplierId
  if (typeof p.targetSupplierId === 'string') out.targetSupplierId = p.targetSupplierId
  return out
}

const supplierName = (id: string | undefined, suppliers: readonly Supplier[]) =>
  id ? suppliers.find(s => s.id === id)?.name ?? 'a supplier no longer listed' : null

const skuWords = (f: string[] | undefined) => (f?.length ? f.slice(0, 3).join(', ') + (f.length > 3 ? ` +${f.length - 3}` : '') : null)

export const NO_BRAND = 'No brand'
/** "GALE", "GALE, No brand", "GALE, ALPINE +2"; null = every brand. */
export const brandWords = (f: readonly string[] | undefined): string | null =>
  f?.length ? f.slice(0, 2).map(b => b || NO_BRAND).join(', ') + (f.length > 2 ? ` +${f.length - 2}` : '') : null

/** The list's second line under the name (R11): "+40 % sales · GALE-*", "+15 d lead time · Shenzhen Ridewear Co.". */
export function scenarioLine(s: Scenario, suppliers: readonly Supplier[]): string {
  const p = paramsOf(s.params)
  const skus = [brandWords(p.brandFilter), skuWords(p.skuFilter)].filter(Boolean).join(', only ') || null
  switch (s.kind) {
    case 'PROMOTIONAL_UPLIFT': {
      const pct = p.upliftPct ?? 0
      return [`${pct >= 0 ? '+' : '−'}${Math.abs(pct)} % sales`, skus ?? 'every SKU'].join(' · ')
    }
    case 'LEAD_TIME_DISRUPTION':
      return [`+${p.extraDays ?? 0} d lead time`, supplierName(p.supplierId, suppliers) ?? 'every supplier', ...(skus ? [skus] : [])].join(' · ')
    case 'SUPPLIER_SWAP':
      return `${skus ?? 'every SKU'} → ${supplierName(p.targetSupplierId, suppliers) ?? 'no supplier chosen'}`
    default:
      return s.description ?? ''
  }
}

/** The Dates column: the window, else "Next 90 days" (no window = the whole planning window of each SKU). */
export function scenarioDates(s: Scenario): string {
  const p = paramsOf(s.params)
  if (!p.fromDate && !p.toDate) return `Next ${s.horizonDays} days`
  return dayRange(p.fromDate, p.toDate, { year: true })
}

export const lastRun = (s: Scenario): RunSummary | null => s.runs?.[0] ?? null

/** "Not run yet", "Ran today 08:40", "Failed 10 Dec 09:12". */
export function lastRunWords(run: RunSummary | null, now?: Date): string {
  if (!run) return 'Not run yet'
  return `${run.status === 'FAILED' ? 'Failed' : 'Ran'} ${whenWords(run.startedAt, now)}`
}

/** "18 SKUs · +412 u · +€14,210"; a failed or missing run → "—". */
export function resultWords(run: RunSummary | null): string {
  if (!run || run.status === 'FAILED') return '—'
  const missing = run.costNotKnown ?? 0
  const cost = isHidden(run.totalCostDeltaCents) ? 'cost hidden' : missing && !run.totalCostDeltaCents ? 'cost not known' : `${signedEuros(run.totalCostDeltaCents)}${missing ? `, ${missing} without a cost` : ''}`
  return `${plural(run.recsAffected, 'SKU', 'SKUs')} · ${signedUnits(run.totalUnitsDelta)} u · ${cost}`
}

// ── The list's toolbar ──────────────────────────────────────────────────────────────────────────────────────────────

export type ScenarioView = 'all' | 'saved'
export const VIEW_WORDS: Record<ScenarioView, string> = { all: 'All scenarios', saved: 'Saved scenarios' }

export function filterScenarios(list: readonly Scenario[], q: string, kinds: readonly string[], view: ScenarioView): Scenario[] {
  const needle = q.trim().toLowerCase()
  return list.filter(s =>
    (view === 'all' || s.isSaved)
    && (!kinds.length || kinds.includes(s.kind))
    && (!needle || s.name.toLowerCase().includes(needle) || (s.description ?? '').toLowerCase().includes(needle)))
}

/** The scenario the result card opens on: the one asked for, else the last one run, else the first. */
export function pickScenario(list: readonly Scenario[], wanted: string | null): Scenario | null {
  if (wanted) {
    const w = list.find(s => s.id === wanted)
    if (w) return w
  }
  const ran = list.filter(s => lastRun(s)).sort((a, b) => lastRun(b)!.startedAt.localeCompare(lastRun(a)!.startedAt))
  return ran[0] ?? list[0] ?? null
}

export const NOT_KNOWN = 'Not known'
/** A cost in a cell: "€1,159", or that nobody knows it. */
export const costWords = (cents: number | null): string => (cents === null ? NOT_KNOWN : euros(cents))
/** A cell of a file: whole euros, "Hidden", or "Not known". */
const wholeEuros = (cents: number | null | undefined) => (cents === undefined ? HIDDEN_WORD : cents === null ? NOT_KNOWN : Math.round(cents / 100))
/** The cost of these pieces. A run of before wrote 0 where nobody knew the cost. */
const known = (cents: number | null | undefined, qty: number): number | null | undefined => (cents === 0 && qty > 0 ? null : cents)

export function scenariosCsv(list: readonly Scenario[], suppliers: readonly Supplier[]): string {
  return csvLines([
    ['Scenario', 'What changes', 'Kind', 'Dates', 'Last run', 'SKUs affected', 'Units vs real', 'Cost vs real (EUR)'],
    ...list.map(s => {
      const r = lastRun(s)
      return [s.name, scenarioLine(s, suppliers), kindWords(s.kind), scenarioDates(s), lastRunWords(r), r?.recsAffected ?? '', r?.totalUnitsDelta ?? '', r ? wholeEuros(r.totalCostDeltaCents) : '']
    }),
  ])
}

// ── The result (one run) ────────────────────────────────────────────────────────────────────────────────────────────

export const isStockoutNote = (note: string | undefined) => !!note && /stockout|run out/i.test(note)

export interface ResultSummary {
  affected: number
  unitsDelta: number
  baseUnits: number
  scenarioUnits: number
  costDeltaCents?: number
  baseCostCents?: number
  scenarioCostCents?: number
  /** SKUs that are missing in the costs: nobody knows theirs. */
  costNotKnown: number
  skus: number
  runOut: RecOutput[]
}

/** The rows with "not known" where a run of before says 0. */
const rowsOf = (o: RunOutput): RecOutput[] => (o.recommendations ?? []).map(r => ({ ...r, baselineCostCents: known(r.baselineCostCents, r.baselineQty), scenarioCostCents: known(r.scenarioCostCents, r.scenarioQty) }))

export function resultSummary(o: RunOutput): ResultSummary {
  const recs = rowsOf(o), whole = recs.filter(r => r.baselineCostCents !== null && r.scenarioCostCents !== null)
  const sum = (f: (r: RecOutput) => number) => recs.reduce((a, r) => a + f(r), 0)
  // Both sums hold the same SKUs: one that is known on one side only would look like a saving, or like a loss.
  const cost = (f: (r: RecOutput) => number | null | undefined) => (isHidden(o.summary.totalCostDeltaCents) || recs.some(r => isHidden(f(r))) ? undefined : whole.reduce((a, r) => a + (f(r) ?? 0), 0))
  return {
    affected: o.summary.recsAffected,
    unitsDelta: o.summary.totalUnitsDelta,
    baseUnits: sum(r => r.baselineQty),
    scenarioUnits: sum(r => r.scenarioQty),
    costDeltaCents: o.summary.totalCostDeltaCents,
    baseCostCents: cost(r => r.baselineCostCents),
    scenarioCostCents: cost(r => r.scenarioCostCents),
    costNotKnown: recs.length - whole.length,
    skus: recs.length,
    runOut: recs.filter(r => isStockoutNote(r.note)),
  }
}

/** The tile "Cost vs real" for a person who may see it: the change, and from what to what; the SKUs without a cost are counted, never taken as €0. */
export function costSum(sum: ResultSummary): { value: string; hint: string } {
  const missing = sum.costNotKnown
  if (missing && missing === sum.skus) return { value: NOT_KNOWN, hint: `the cost of ${plural(missing, 'SKU', 'SKUs')} is not known` }
  return { value: signedEuros(sum.costDeltaCents), hint: `${euros(sum.baseCostCents)} → ${euros(sum.scenarioCostCents)}${missing ? `, without ${plural(missing, 'SKU', 'SKUs')} whose cost is not known` : ''}` }
}

/** The SKUs the scenario changes, biggest change in money first (in pieces, when the money is hidden); then the ones that run out though unchanged. */
export function changedRows(o: RunOutput): RecOutput[] {
  return rowsOf(o)
    .filter(r => r.deltaQty !== 0 || (r.deltaCostCents ?? 0) !== 0 || (r.deltaCostCents === null && r.scenarioCostCents !== null) || isStockoutNote(r.note))
    .sort((a, b) => Math.abs(b.deltaCostCents ?? b.deltaQty) - Math.abs(a.deltaCostCents ?? a.deltaQty) || a.sku.localeCompare(b.sku))
}

/** "GALE-JKT-BLK-M, -L" style list of the SKUs that run out (first 3 + "and N more"). */
export function runOutWords(list: readonly RecOutput[]): string {
  if (!list.length) return 'none run out'
  const first = list.slice(0, 3).map(r => r.sku).join(', ')
  return list.length > 3 ? `${first} and ${list.length - 3} more` : first
}

/** The Note cell: the planner's own words, in the page's words ("would stockout — only 12d cover, new LT 45d"). */
export function noteWords(r: RecOutput): string {
  if (!r.note) return r.deltaQty === 0 ? 'no change' : ''
  const m = /would stockout — only (\d+)d cover, new LT (\d+)d/.exec(r.note)
  if (m) return `Runs out: ${m[1]} d of cover, new lead time ${m[2]} d`
  return r.note
}

export function resultCsv(rows: readonly RecOutput[]): string {
  return csvLines([
    ['SKU', 'Real qty', 'Scenario qty', 'Change', 'Real cost (EUR)', 'Scenario cost (EUR)', 'Note'],
    ...rows.map(r => [r.sku, r.baselineQty, r.scenarioQty, r.deltaQty, wholeEuros(r.baselineCostCents), wholeEuros(r.scenarioCostCents), noteWords(r)]),
  ])
}

/** The run picker's words: "Today 08:40", "11 Dec 17:02". */
export function runPickWords(run: RunSummary, now?: Date): string {
  const w = whenWords(run.startedAt, now)
  return w.charAt(0).toUpperCase() + w.slice(1)
}

/** What the card says while a run is going: "Running "Shenzhen delay +15 days" · 214 SKUs · about 20 s." */
export function runningWords(name: string, skuCount: number | null): string {
  return `Running "${name}"${skuCount != null ? ` · ${plural(skuCount, 'SKU', 'SKUs')}` : ''}. You can leave; it finishes in the background.`
}

// ── The form (R11 "Edit / New scenario") ────────────────────────────────────────────────────────────────────────────

export const HORIZON_DAYS = [30, 60, 90, 180, 365] as const

export interface ScenarioForm {
  name: string
  kind: ScenarioKind
  /** Text in the fields, so a half-typed number is kept as typed. */
  upliftPct: string
  extraDays: string
  supplierId: string
  targetSupplierId: string
  fromDate: string
  toDate: string
  /** SKUs, comma or space separated; a trailing * matches a prefix. Empty = every SKU. */
  skus: string
  /** Brand names, '' = no brand. Empty = every brand. */
  brands: string[]
  horizonDays: number
  note: string
}

export function emptyForm(kind: ScenarioKind = 'PROMOTIONAL_UPLIFT'): ScenarioForm {
  return { name: '', kind, upliftPct: '', extraDays: '', supplierId: '', targetSupplierId: '', fromDate: '', toDate: '', skus: '', brands: [], horizonDays: 90, note: '' }
}

export function formOf(s: Scenario): ScenarioForm {
  const p = paramsOf(s.params)
  return {
    name: s.name,
    kind: isKind(s.kind) ? s.kind : 'PROMOTIONAL_UPLIFT',
    upliftPct: p.upliftPct != null ? String(p.upliftPct) : '',
    extraDays: p.extraDays != null ? String(p.extraDays) : '',
    supplierId: p.supplierId ?? '',
    targetSupplierId: p.targetSupplierId ?? '',
    fromDate: p.fromDate ?? '',
    toDate: p.toDate ?? '',
    skus: (p.skuFilter ?? []).join(', '),
    brands: p.brandFilter ?? [],
    horizonDays: s.horizonDays,
    note: s.description ?? '',
  }
}

export const skuList = (text: string): string[] => [...new Set(text.split(/[\s,;]+/).map(t => t.trim()).filter(Boolean))]

export type FormErrors = Partial<Record<'name' | 'upliftPct' | 'extraDays' | 'targetSupplierId' | 'toDate' | 'skus', string>>

const num = (t: string) => (t.trim() === '' ? NaN : Number(t.trim().replace(/^\+/, '')))

/** The form's errors, in the server's limits (scenario-edit.service.ts), before anything is sent. */
export function formErrors(f: ScenarioForm): FormErrors {
  const e: FormErrors = {}
  if (!f.name.trim()) e.name = 'Give the scenario a name.'
  else if (f.name.trim().length > 200) e.name = 'At most 200 characters.'
  if (f.kind === 'PROMOTIONAL_UPLIFT') {
    const v = num(f.upliftPct)
    if (!Number.isFinite(v) || v < -100 || v > 10000) e.upliftPct = 'A change from −100 to 10000 %.'
  }
  if (f.kind === 'LEAD_TIME_DISRUPTION') {
    const v = num(f.extraDays)
    if (!Number.isInteger(v) || v < 0 || v > 365) e.extraDays = 'Whole days from 0 to 365.'
  }
  if (f.kind === 'SUPPLIER_SWAP' && !f.targetSupplierId) e.targetSupplierId = 'Pick the supplier to swap to.'
  if (f.fromDate && f.toDate && f.toDate < f.fromDate) e.toDate = 'The end is before the start.'
  if (skuList(f.skus).length > 500) e.skus = 'At most 500 SKUs.'
  return e
}

/** The params of the form's kind, typed (only the kind's own keys). */
export function paramsOfForm(f: ScenarioForm): ScenarioParams {
  const p: ScenarioParams = {}
  if (f.fromDate) p.fromDate = f.fromDate
  if (f.toDate) p.toDate = f.toDate
  const skus = skuList(f.skus)
  if (skus.length) p.skuFilter = skus
  if (f.brands.length) p.brandFilter = [...f.brands]
  if (f.kind === 'PROMOTIONAL_UPLIFT') p.upliftPct = num(f.upliftPct)
  if (f.kind === 'LEAD_TIME_DISRUPTION') {
    p.extraDays = num(f.extraDays)
    if (f.supplierId) p.supplierId = f.supplierId
  }
  if (f.kind === 'SUPPLIER_SWAP') p.targetSupplierId = f.targetSupplierId
  return p
}

/** POST …/scenarios. A scenario made in the form is saved. */
export function createBody(f: ScenarioForm) {
  return {
    name: f.name.trim(), kind: f.kind, description: f.note.trim() || undefined, params: paramsOfForm(f), horizonDays: f.horizonDays, isSaved: true,
  }
}

const PARAM_KEYS: Record<ScenarioKind, readonly (keyof ScenarioParams)[]> = {
  PROMOTIONAL_UPLIFT: ['fromDate', 'toDate', 'skuFilter', 'brandFilter', 'upliftPct'],
  LEAD_TIME_DISRUPTION: ['fromDate', 'toDate', 'skuFilter', 'brandFilter', 'extraDays', 'supplierId'],
  SUPPLIER_SWAP: ['fromDate', 'toDate', 'skuFilter', 'brandFilter', 'targetSupplierId'],
}

/** The brands to pick from, and a brand of the scenario that no product has any more: it stays in the list, so that a save does not lose it. */
export function brandOptions(brands: ReadonlyArray<{ name: string; skus: number }>, picked: readonly string[]): Array<{ value: string; label: string }> {
  return [
    ...brands.map(b => ({ value: b.name, label: `${b.name || NO_BRAND} (${b.skus})` })),
    ...picked.filter(p => !brands.some(b => b.name === p)).map(p => ({ value: p, label: `${p || NO_BRAND} (0)` })),
  ]
}

/**
 * PATCH …/scenarios/:id: the fields, typed params of the scenario's kind (a cleared field is sent as null, which
 * removes it), and `expectedUpdatedAt` so a newer save answers 409 instead of being overwritten.
 */
export function patchBody(f: ScenarioForm, s: Scenario) {
  const next = paramsOfForm(f)
  const kind = isKind(s.kind) ? s.kind : f.kind
  const params: Record<string, unknown> = {}
  for (const k of PARAM_KEYS[kind]) params[k] = next[k] ?? null
  return {
    name: f.name.trim(), description: f.note.trim() || null, horizonDays: f.horizonDays, params, expectedUpdatedAt: s.updatedAt,
  }
}
