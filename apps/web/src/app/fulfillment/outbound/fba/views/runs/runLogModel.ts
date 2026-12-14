/**
 * FBA home › Run log (`?view=runs`, spec P2 §B5, board F06FbaRunLog) — the view's words and rules. Framework-free (Node
 * tests).
 *
 * The API logs one run per rule (`GET /api/fba/inbound/automation/runs`); the board shows one row per run time, with a
 * line per rule inside it. So rule runs that started in the same minute, of the same kind, by the same person, are one
 * "batch" here; the batch's address is its first run's id (`&run=<id>`). A batch's numbers are the sum of its rules'.
 * The SKU lines and "Why" come from `GET …/runs/:id` — the snapshot the run stored that day, never today's numbers.
 */
import { fbaSendSettingsOf, type FbaBand, type FbaSendSettings } from '@nexus/shared/fba-send-qty'

import type { DayBarsDay, DayBarsKey } from '@/design-system/charts/day-bars'
import type { RunwayBand } from '@/design-system/charts/runway'
import type { WaterfallStep } from '@/design-system/charts/waterfall'
import type { Tone } from '@/design-system/primitives'
import { fbaLevelTone, fbaLevelWords } from '../fbaLevel'

/* ── reads ───────────────────────────────────────────────────────────────────────────────────── */

export const RUN_READS = {
  /** The list: 90 days (runs are kept 90 days), a page of 100. */
  list: (cursor: string | null) => `/api/fba/inbound/automation/runs?days=90&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
  one: (id: string, cursor: string | null) => `/api/fba/inbound/automation/runs/${encodeURIComponent(id)}?limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
} as const

/** How many list pages the view reads at once (100 runs each) before it offers "Show older runs". */
export const LIST_PAGES = 5

export interface RunCounts {
  looked: number; due: number; proposed: number; skipped: number; capped: number; inDraft: number; belowMin: number; units: number; proposals: number
}
const COUNT_KEYS: (keyof RunCounts)[] = ['looked', 'due', 'proposed', 'skipped', 'capped', 'inDraft', 'belowMin', 'units', 'proposals']
const ZERO: RunCounts = { looked: 0, due: 0, proposed: 0, skipped: 0, capped: 0, inDraft: 0, belowMin: 0, units: 0, proposals: 0 }

export type ProposalStatus = 'PENDING' | 'OBSERVED' | 'APPROVED' | 'SKIPPED' | 'EXPIRED' | string

export interface RunProposal { id: string; status: ProposalStatus; units: number; skus: number | null; fromLocationId: string | null; planId: string | null }

export interface DataAges {
  fbaStockHours: number | null; staleHours: number | null; fbaStockFailed: boolean
  salesOk: boolean | null; salesDay: string | null; amazonAccountOk: boolean | null
}

export interface RunRow {
  id: string; ruleId: string; ruleName: string; market: string | null
  kind: 'SCHEDULED' | 'MANUAL' | string; level: string; runDay: string
  status: 'RUNNING' | 'DONE' | 'SKIPPED' | 'FAILED' | string
  skipReason: string | null; error: string | null
  counts: RunCounts | null; dataAges: DataAges | null
  startedBy: string | null; startedAt: string; finishedAt: string | null; durationMs: number | null
  proposals: RunProposal[]
}

export interface RunList { runs: RunRow[]; next: string | null }

export interface SkuLine {
  id: string; runId: string; productId: string; sku: string; fromLocationId: string | null
  band: FbaBand | null; cover: number | null; need: number | null; ours: number | null
  decision: string; reason: string | null
  inputs: Record<string, unknown> | null; result: Record<string, unknown> | null; steps: string[]
}

export interface RunDetail { run: RunRow; settings: FbaSendSettings | null; skus: SkuLine[]; next: string | null }

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null)
const BANDS: readonly FbaBand[] = ['CRITICAL', 'HIGH', 'REORDER', 'OK']

function readCounts(raw: unknown): RunCounts | null {
  if (!isRecord(raw) || Object.keys(raw).length === 0) return null
  const out = { ...ZERO }
  for (const k of COUNT_KEYS) out[k] = num(raw[k]) ?? 0
  return out
}

function readAges(raw: unknown): DataAges | null {
  if (!isRecord(raw) || Object.keys(raw).length === 0) return null
  return {
    fbaStockHours: num(raw.fbaStockHours), staleHours: num(raw.staleHours), fbaStockFailed: raw.fbaStockFailed === true,
    salesOk: bool(raw.salesOk), salesDay: str(raw.salesDay), amazonAccountOk: bool(raw.amazonAccountOk),
  }
}

function readProposal(raw: unknown): RunProposal | null {
  if (!isRecord(raw) || !str(raw.id)) return null
  return {
    id: String(raw.id), status: str(raw.status) ?? 'PENDING', units: num(raw.units) ?? 0, skus: num(raw.skus),
    fromLocationId: str(raw.fromLocationId), planId: str(raw.planId),
  }
}

export function readRun(raw: unknown): RunRow | null {
  if (!isRecord(raw) || !str(raw.id) || !str(raw.startedAt)) return null
  return {
    id: String(raw.id), ruleId: str(raw.ruleId) ?? '', ruleName: str(raw.ruleName) ?? 'Rule', market: str(raw.market),
    kind: str(raw.kind) ?? 'SCHEDULED', level: str(raw.level) ?? 'OFF', runDay: str(raw.runDay) ?? String(raw.startedAt).slice(0, 10),
    status: str(raw.status) ?? 'DONE', skipReason: str(raw.skipReason), error: str(raw.error),
    counts: readCounts(raw.counts), dataAges: readAges(raw.dataAges),
    startedBy: str(raw.startedBy), startedAt: String(raw.startedAt), finishedAt: str(raw.finishedAt),
    durationMs: num(raw.durationMs) ?? (str(raw.finishedAt) ? Date.parse(String(raw.finishedAt)) - Date.parse(String(raw.startedAt)) : null),
    proposals: Array.isArray(raw.proposals) ? raw.proposals.map(readProposal).filter((p): p is RunProposal => p !== null) : [],
  }
}

/** The API's error words, or a plain line by status. */
export function errorWords(status: number, body: unknown): string {
  const said = isRecord(body) ? str(body.error) : null
  if (said) return said
  if (status === 0) return 'No answer from the server.'
  if (status === 403) return 'You may not see the FBA automation (needs inbound.manage).'
  return `The server answered ${status}.`
}

export type Read<T> = { ok: true; value: T } | { ok: false; message: string }

export function readRunList(status: number, body: unknown): Read<RunList> {
  if (status < 200 || status >= 300 || !isRecord(body) || !Array.isArray(body.runs)) return { ok: false, message: errorWords(status, body) }
  return { ok: true, value: { runs: body.runs.map(readRun).filter((r): r is RunRow => r !== null), next: str(body.next) } }
}

function readSkuLine(raw: unknown, runId: string): SkuLine | null {
  if (!isRecord(raw) || !str(raw.id) || !str(raw.sku)) return null
  const band = str(raw.band)
  return {
    id: String(raw.id), runId, productId: str(raw.productId) ?? '', sku: String(raw.sku), fromLocationId: str(raw.fromLocationId),
    band: band && (BANDS as readonly string[]).includes(band) ? (band as FbaBand) : null,
    cover: num(raw.cover), need: num(raw.need), ours: num(raw.ours), decision: str(raw.decision) ?? 'OK', reason: str(raw.reason),
    inputs: isRecord(raw.inputs) ? raw.inputs : null, result: isRecord(raw.result) ? raw.result : null,
    steps: Array.isArray(raw.steps) ? raw.steps.filter((s): s is string => typeof s === 'string') : [],
  }
}

export function readRunDetail(status: number, body: unknown): Read<RunDetail> {
  if (status < 200 || status >= 300 || !isRecord(body) || !isRecord(body.run)) return { ok: false, message: errorWords(status, body) }
  const run = readRun(body.run)
  if (!run) return { ok: false, message: 'The run could not be read.' }
  const settings = isRecord(body.run.settings) ? fbaSendSettingsOf(body.run.settings as Partial<Record<keyof FbaSendSettings, unknown>>) : null
  const skus = Array.isArray(body.skus) ? body.skus.map((s) => readSkuLine(s, run.id)).filter((s): s is SkuLine => s !== null) : []
  return { ok: true, value: { run, settings, skus, next: str(body.next) } }
}

/* ── time words ──────────────────────────────────────────────────────────────────────────────── */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function partsIn(iso: string, timeZone: string) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const p = Object.fromEntries(f.formatToParts(new Date(iso)).map((x) => [x.type, x.value]))
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), hh: p.hour, mm: p.minute }
}

/** "14 Dec 06:30" in the business's time zone. */
export function runTime(iso: string, timeZone: string): string {
  const p = partsIn(iso, timeZone)
  return `${p.d} ${MONTHS[p.m - 1]} ${p.hh}:${p.mm}`
}

/** "06:30". */
export const clockTime = (iso: string, timeZone: string): string => {
  const p = partsIn(iso, timeZone)
  return `${p.hh}:${p.mm}`
}

/** "14 Dec" from an ISO day ("2026-12-14"). */
export function dayWords(day: string): string {
  const [, m, d] = day.split('-').map(Number)
  return `${d} ${MONTHS[(m || 1) - 1]}`
}

/** Today's ISO day in the time zone. */
export function todayIn(timeZone: string, now: number = Date.now()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now))
}

/** The ISO day `n` days after `day` (n may be negative). */
export function addDay(day: string, n: number): string {
  const t = Date.parse(`${day}T12:00:00Z`) + n * 86_400_000
  return new Date(t).toISOString().slice(0, 10)
}

export function durationWords(ms: number | null): string | null {
  if (ms == null || ms < 0) return null
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)} s`
  if (ms < 120_000) return `${Math.round(ms / 1000)} s`
  return `${Math.round(ms / 60_000)} min`
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/* ── batches (one row per run time) ──────────────────────────────────────────────────────────── */

export type BatchStatus = 'DONE' | 'SKIPPED' | 'FAILED' | 'RUNNING'

export interface RunBatch {
  /** The first run's id: the batch's address (`&run=`). */
  id: string
  runIds: string[]
  runs: RunRow[]
  startedAt: string
  runDay: string
  kind: string
  startedBy: string | null
  status: BatchStatus
  counts: RunCounts
  durationMs: number | null
}

const minuteOf = (iso: string) => iso.slice(0, 16)

/** Runs newest first → batches newest first (same minute, kind and person = one run time). */
export function batchRuns(runs: readonly RunRow[]): RunBatch[] {
  const out: RunBatch[] = []
  const byKey = new Map<string, RunBatch>()
  for (const run of runs) {
    const key = `${minuteOf(run.startedAt)}|${run.runDay}|${run.kind}|${run.startedBy ?? ''}`
    let batch = byKey.get(key)
    if (!batch) {
      batch = { id: run.id, runIds: [], runs: [], startedAt: run.startedAt, runDay: run.runDay, kind: run.kind, startedBy: run.startedBy, status: 'DONE', counts: { ...ZERO }, durationMs: null }
      byKey.set(key, batch)
      out.push(batch)
    }
    batch.runIds.push(run.id)
    batch.runs.push(run)
    if (run.counts) for (const k of COUNT_KEYS) batch.counts[k] += run.counts[k]
    if (run.durationMs != null) batch.durationMs = Math.max(batch.durationMs ?? 0, run.durationMs)
  }
  for (const b of out) b.status = batchStatus(b.runs)
  return out
}

export function batchStatus(runs: readonly Pick<RunRow, 'status'>[]): BatchStatus {
  if (runs.some((r) => r.status === 'FAILED')) return 'FAILED'
  if (runs.some((r) => r.status === 'RUNNING')) return 'RUNNING'
  if (runs.length > 0 && runs.every((r) => r.status === 'SKIPPED')) return 'SKIPPED'
  return 'DONE'
}

export const STATUS_WORDS: Record<BatchStatus, string> = { DONE: 'Done', SKIPPED: 'Skipped', FAILED: 'Failed', RUNNING: 'Running' }
export const STATUS_TONE: Record<BatchStatus, Tone> = { DONE: 'success', SKIPPED: 'warning', FAILED: 'danger', RUNNING: 'info' }

/** "you" for the signed-in person, else the part before "@". */
export function personWords(startedBy: string | null, me: string | null = null): string {
  if (!startedBy) return 'a teammate'
  if (me && startedBy === me) return 'you'
  return startedBy.replace(/^user:/, '').split('@')[0]
}

export function kindWords(b: Pick<RunBatch, 'kind' | 'startedBy'>, me: string | null = null): string {
  return b.kind === 'MANUAL' ? `Manual · ${personWords(b.startedBy, me)}` : 'Scheduled'
}

const unique = (xs: readonly (string | null)[]) => [...new Set(xs.filter((x): x is string => !!x))]

/** The Result column: "204 + 72 u · 2 cards + 1 observe" · the skip reason · the failure. */
export function resultWords(b: Pick<RunBatch, 'runs' | 'status'>): string {
  if (b.status === 'SKIPPED') return unique(b.runs.map((r) => r.skipReason)).join(' · ') || 'Skipped'
  if (b.status === 'FAILED') return unique(b.runs.filter((r) => r.status === 'FAILED').map((r) => r.error)).join(' · ') || 'Failed'
  if (b.status === 'RUNNING') return 'Running now'
  const proposals = b.runs.flatMap((r) => r.proposals)
  const cards = proposals.filter((p) => p.status !== 'OBSERVED')
  const observed = proposals.filter((p) => p.status === 'OBSERVED')
  const parts: string[] = []
  if (cards.length) parts.push(`${cards.map((p) => p.units).join(' + ')} u · ${plural(cards.length, 'card')}`)
  if (observed.length) parts.push(`${observed.length} observe`)
  const skipped = b.runs.filter((r) => r.status === 'SKIPPED').length
  const head = parts.length ? parts.join(' + ') : 'Nothing to send'
  return skipped ? `${head} · ${plural(skipped, 'rule')} skipped` : head
}

export interface RunRowView {
  id: string; when: string; kind: string; status: BatchStatus; statusWords: string; tone: Tone
  /** null when the run stored no counts (a skipped run looked at nothing). */
  counts: RunCounts | null
  result: string
}

export function runRowView(b: RunBatch, timeZone: string, me: string | null = null): RunRowView {
  const anyCounts = b.runs.some((r) => r.counts)
  return {
    id: b.id, when: runTime(b.startedAt, timeZone), kind: kindWords(b, me), status: b.status, statusWords: STATUS_WORDS[b.status], tone: STATUS_TONE[b.status],
    counts: anyCounts ? b.counts : null, result: resultWords(b),
  }
}

/** The batch the address names (any of its runs' ids), else null. */
export const batchOf = (batches: readonly RunBatch[], runId: string | null): RunBatch | null =>
  runId ? batches.find((b) => b.runIds.includes(runId)) ?? null : null

/* ── a run's rule lines ──────────────────────────────────────────────────────────────────────── */

/** A run's level: the FBA views' one word and tone (`../fbaLevel.ts`; Off = warning, the Outbound tone map). */
export const levelOf = (level: string): { words: string; tone: Tone } => ({ words: fbaLevelWords(level), tone: fbaLevelTone(level) })

/** One rule's line inside an open run, in the board's words. */
export function ruleLineWords(run: RunRow): string {
  if (run.status === 'SKIPPED') return `Skipped — ${run.skipReason ?? 'no reason stored'}`
  if (run.status === 'FAILED') return `Failed — ${run.error ?? 'no error stored'}`
  if (run.status === 'RUNNING') return 'Running now'
  const c = run.counts ?? ZERO
  const extra = [
    c.capped ? `${c.capped} capped` : null,
    c.skipped ? `${c.skipped} skipped` : null,
    c.inDraft ? `${c.inDraft} already in a draft` : null,
    c.belowMin ? `${c.belowMin} below the minimum` : null,
  ].filter(Boolean)
  if (c.proposed === 0) return [`Looked at ${plural(c.looked, 'SKU')} · ${c.due ? `${c.due} due, none to send` : 'none due'}`, ...extra].join(' · ')
  if (run.level === 'OBSERVE') return [`would propose ${plural(c.proposed, 'SKU')}, ${c.units} u`, ...extra, 'nothing to approve'].join(' · ')
  return [`${plural(c.proposed, 'SKU')}, ${c.units} u proposed`, ...extra].join(' · ')
}

/** "Took 40 s · FBA stock read 0 h before (limit 26 h) · sales of 12 Dec ✓ · Amazon account ok". */
export function dataWords(run: Pick<RunRow, 'durationMs' | 'dataAges'>): string {
  const parts: string[] = []
  const took = durationWords(run.durationMs)
  if (took) parts.push(`Took ${took}`)
  const a = run.dataAges
  if (a) {
    if (a.fbaStockFailed) parts.push('FBA stock read failed')
    else if (a.fbaStockHours != null) parts.push(`FBA stock read ${a.fbaStockHours} h old${a.staleHours != null ? ` (limit ${a.staleHours} h)` : ''}`)
    if (a.salesOk != null) parts.push(a.salesOk ? `sales${a.salesDay ? ` of ${dayWords(a.salesDay)}` : ''} in` : 'sales missing')
    if (a.amazonAccountOk != null) parts.push(a.amazonAccountOk ? 'Amazon account ok' : 'Amazon account not ok')
  }
  return parts.join(' · ')
}

/* ── SKU lines ───────────────────────────────────────────────────────────────────────────────── */

export const BAND_WORDS: Record<FbaBand, string> = { CRITICAL: 'Critical', HIGH: 'High', REORDER: 'Reorder', OK: 'OK' }
export const BAND_TONE: Record<FbaBand, Tone> = { CRITICAL: 'danger', HIGH: 'warning', REORDER: 'info', OK: 'success' }

export const DECISION_WORDS: Record<string, string> = {
  PROPOSE: 'Proposed', OBSERVE: 'Would propose', OK: 'Not due', SKIP: 'Skipped', IN_DRAFT: 'In a draft', CAPPED: 'Capped', BELOW_MIN: 'Below the minimum',
}
export const DECISION_TONE: Record<string, Tone> = {
  PROPOSE: 'success', OBSERVE: 'info', OK: 'neutral', SKIP: 'warning', IN_DRAFT: 'neutral', CAPPED: 'warning', BELOW_MIN: 'neutral',
}
export const decisionWords = (d: string): string => DECISION_WORDS[d] ?? d

const lastStep = (line: Pick<SkuLine, 'steps'>) => line.steps[line.steps.length - 1] ?? null

/** The "why" in one line: the stored reason, else the run's last maths step. */
export function whyLine(line: Pick<SkuLine, 'reason' | 'steps' | 'decision'>): string {
  const reason = line.reason && !/^band [A-Z]+$/.test(line.reason) ? line.reason : null
  return reason ?? lastStep(line) ?? decisionWords(line.decision)
}

export interface SkuLineView {
  id: string; sku: string; band: string; bandTone: Tone | null; cover: string; ours: string; decided: string; decidedTone: Tone; why: string
}

export function skuLineView(line: SkuLine): SkuLineView {
  return {
    id: line.id, sku: line.sku,
    band: line.band ? BAND_WORDS[line.band] : '—', bandTone: line.band ? BAND_TONE[line.band] : null,
    cover: line.cover == null ? '—' : `${line.cover} d`,
    ours: line.ours == null ? '—' : String(line.ours),
    decided: decisionWords(line.decision), decidedTone: DECISION_TONE[line.decision] ?? 'neutral',
    why: whyLine(line),
  }
}

/* ── Why (the stored snapshot) ───────────────────────────────────────────────────────────────── */

const n = (r: Record<string, unknown> | null, k: string): number => (r ? num(r[k]) ?? 0 : 0)
const fmt = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1))

interface Pack { cases: { unitsPerCase: number; cases: number }[]; looseUnits: number; units: number }
function packOf(r: Record<string, unknown> | null): Pack | null {
  const p = r?.ours
  if (!isRecord(p)) return null
  const cases = Array.isArray(p.cases) ? p.cases.filter(isRecord).map((c) => ({ unitsPerCase: num(c.unitsPerCase) ?? 0, cases: num(c.cases) ?? 0 })).filter((c) => c.cases > 0) : []
  return { cases, looseUnits: num(p.looseUnits) ?? 0, units: num(p.units) ?? 0 }
}

/** "2 × 24", "1 × 6 + 3 loose", "3 loose". */
export function packWords(p: Pack | null): string | null {
  if (!p || p.units <= 0) return null
  const parts = p.cases.map((c) => `${c.cases} × ${c.unitsPerCase}`)
  if (p.looseUnits > 0) parts.push(`${p.looseUnits} loose`)
  return parts.join(' + ') || null
}

const ROUNDING_WORDS: Record<string, string> = { UP: 'round up', DOWN: 'round down', NEAREST: 'round to nearest' }
const LIMIT_WORDS: Record<string, string> = { WAREHOUSE: 'capped by the warehouse', CASES: 'whole cases only' }

export interface WhyView {
  title: string
  sub: string
  settings: FbaSendSettings
  steps: WaterfallStep[]
  maths: string[]
  foot: string
  band: FbaBand | null
  runway: {
    label: string; speed: number; onHand: number; inbound: { day: number; units: number }[]
    send: { units: number; arriveDay: number } | null; targetDays: number; bands: RunwayBand[]; startDate: Date
  }
}

const PROPOSAL_STATUS_WORDS: Record<string, string> = {
  PENDING: 'still pending', OBSERVED: 'watch only', APPROVED: 'approved', SKIPPED: 'skipped', EXPIRED: 'expired',
}

/** The Why panel, built only from what the run stored that day. */
export function whyView(line: SkuLine, run: RunRow, runSettings: FbaSendSettings | null, timeZone: string): WhyView {
  const inputs = line.inputs
  const result = line.result
  const settings = isRecord(inputs?.settings) ? fbaSendSettingsOf(inputs!.settings as Partial<Record<keyof FbaSendSettings, unknown>>) : runSettings ?? fbaSendSettingsOf(null)
  const L = settings.daysToAmazon
  const days = L + settings.safetyDays + settings.targetCoverDays
  const speed = n(result, 'speed') || n(inputs, 'speed')
  const available = n(result, 'fbaAvailable')
  const inTransit = n(result, 'fbaInTransit')
  const planned = n(result, 'inOpenPlansOrDrafts')
  const need = line.need ?? n(result, 'need')
  const pack = packOf(result)
  const ours = line.ours ?? (pack ? pack.units : null)
  const day = dayWords(run.runDay)
  const time = clockTime(run.startedAt, timeZone)
  const from = str(inputs?.from)
  const proposal = run.proposals.find((p) => p.fromLocationId === line.fromLocationId && line.decision === 'PROPOSE') ?? null
  const decided = line.decision === 'PROPOSE'
    ? `proposed in the card ${from ?? 'the warehouse'} → Amazon ${run.market ?? ''}`.trim() + (proposal ? `, ${PROPOSAL_STATUS_WORDS[proposal.status] ?? proposal.status.toLowerCase()}` : '')
    : `${decisionWords(line.decision).toLowerCase()}${line.reason ? ` (${line.reason})` : ''}`

  const wanted = Math.ceil(Math.round(speed * days * 1e6) / 1e6)
  const steps: WaterfallStep[] = [
    { id: 'speed', kind: 'start', label: `Speed ${fmt(speed)} a day × ${days} d`, amount: wanted },
    { id: 'available', kind: 'step', label: '− At Amazon now', amount: -available },
    { id: 'transit', kind: 'step', label: '− On the way to Amazon', amount: -inTransit },
    { id: 'planned', kind: 'step', label: '− In open plans and drafts', amount: -planned },
  ]
  const running = wanted - available - inTransit - planned
  if (need !== running) steps.push({ id: 'floor', kind: 'step', label: 'Never below 0', amount: need - running })
  steps.push({ id: 'need', kind: 'total', label: '= Need', amount: need })
  if (ours != null) {
    const how = [packWords(pack), ROUNDING_WORDS[settings.rounding]].filter(Boolean).join(', ')
    const limit = str(result?.limitedBy)
    if (ours !== need) steps.push({ id: 'pack', kind: 'step', label: limit && ours < need ? (LIMIT_WORDS[limit] ?? limit).replace(/^./, (c) => c.toUpperCase()) : 'Packed into cases', amount: ours - need })
    steps.push({ id: 'ours', kind: 'total', label: `Ours${how ? ` · ${how}` : ''}`, amount: ours })
  }

  const title = ours != null ? `Why ${ours} units on ${day} · ${line.sku}` : `Why no send on ${day} · ${line.sku}`
  const bands: RunwayBand[] = [
    { until: L / 2, tone: 'bad', label: 'Critical' },
    { until: L, tone: 'warn', label: 'High' },
    { until: L + settings.safetyDays, tone: 'neutral', label: 'Reorder' },
    { until: days, tone: 'neutral', label: '' },
    { until: days + 3650, tone: 'good', label: 'Covered' },
  ]
  return {
    title,
    sub: `The numbers the ${time} run used (stored), not today's. Decision: ${decided}.`,
    settings,
    steps,
    maths: line.steps,
    foot: `Stored with the run of ${day} ${time}: these are the numbers the run used, not today's.`,
    band: line.band,
    runway: {
      label: `Runway ${line.sku} on ${day}`,
      speed, onHand: available + inTransit,
      inbound: planned > 0 ? [{ day: L, units: planned }] : [],
      send: ours != null && ours > 0 ? { units: ours, arriveDay: L } : null,
      targetDays: days, bands, startDate: new Date(`${run.runDay}T12:00:00Z`),
    },
  }
}

/* ── the 30 day bars ─────────────────────────────────────────────────────────────────────────── */

export const DAY_KEYS: readonly DayBarsKey[] = [
  { id: 'approved', label: 'Approved', tone: 'good' },
  { id: 'waiting', label: 'Waiting for you', tone: 'cat-1' },
  { id: 'skipped', label: 'Skipped or expired', tone: 'neutral' },
  { id: 'observed', label: 'Observe only', tone: 'seq-3', hatch: true },
  { id: 'runSkipped', label: 'Run skipped', tone: 'bad', hatch: false },
]

interface DayTotals { approved: number; waiting: number; skipped: number; observed: number; runs: number; runSkipped: string[]; failed: number }

function dayTotals(runs: readonly RunRow[]): DayTotals {
  const t: DayTotals = { approved: 0, waiting: 0, skipped: 0, observed: 0, runs: runs.length, runSkipped: [], failed: 0 }
  for (const r of runs) {
    if (r.status === 'SKIPPED') t.runSkipped.push(r.skipReason ?? 'no reason stored')
    if (r.status === 'FAILED') { t.failed += 1; t.runSkipped.push(r.error ?? 'failed') }
    for (const p of r.proposals) {
      if (p.status === 'APPROVED') t.approved += p.units
      else if (p.status === 'PENDING') t.waiting += p.units
      else if (p.status === 'OBSERVED') t.observed += p.units
      else t.skipped += p.units
    }
  }
  return t
}

function dayLabel(day: string, t: DayTotals): string {
  if (t.runs === 0) return `${dayWords(day)}: no run`
  const parts = [
    t.approved ? `${t.approved} u approved` : null,
    t.waiting ? `${t.waiting} u waiting for you` : null,
    t.skipped ? `${t.skipped} u skipped or expired` : null,
    t.observed ? `${t.observed} u observed` : null,
  ].filter(Boolean)
  const skipped = unique(t.runSkipped)
  if (skipped.length) parts.push(`run skipped (${skipped.join('; ')})`)
  return `${dayWords(day)}: ${parts.length ? parts.join(', ') : 'nothing to send'}`
}

/** A day with only a skipped run still shows a short red stub (a share of the busiest day), so it is seen. */
const STUB_SHARE = 0.07

export function dayBars(runs: readonly RunRow[], today: string, span: number): DayBarsDay[] {
  const byDay = new Map<string, RunRow[]>()
  for (const r of runs) byDay.set(r.runDay, [...(byDay.get(r.runDay) ?? []), r])
  const days = Array.from({ length: span }, (_, i) => addDay(today, i - span + 1))
  const totals = days.map((d) => dayTotals(byDay.get(d) ?? []))
  const busiest = Math.max(1, ...totals.map((t) => t.approved + t.waiting + t.skipped + t.observed))
  const stub = Math.max(0.5, Math.round(busiest * STUB_SHARE * 10) / 10)
  return days.map((d, i) => {
    const t = totals[i]
    const runSkipped = t.runSkipped.length > 0 ? stub : 0
    const units = t.approved + t.waiting + t.skipped + t.observed
    return {
      id: d,
      value: units + runSkipped,
      label: dayLabel(d, t),
      parts: { approved: t.approved, waiting: t.waiting, skipped: t.skipped, observed: t.observed, runSkipped },
    }
  })
}

/** "31 runs · 1 skipped · 1 failed · 58 u approved · 17 u skipped or expired · 9 u observed" over the days shown. */
export function daysSummary(runs: readonly RunRow[], from: string): string {
  const shown = runs.filter((r) => r.runDay >= from)
  const batches = batchRuns(shown)
  const t = dayTotals(shown)
  return [
    plural(batches.length, 'run'),
    `${batches.filter((b) => b.status === 'SKIPPED').length} skipped`,
    t.failed ? `${batches.filter((b) => b.status === 'FAILED').length} failed` : null,
    `${t.approved} u approved`,
    t.waiting ? `${t.waiting} u waiting` : null,
    `${t.skipped} u skipped or expired`,
    `${t.observed} u observed`,
  ].filter(Boolean).join(' · ')
}

/** The latest batch of a day (its run time), else null. */
export const batchOfDay = (batches: readonly RunBatch[], day: string): RunBatch | null => batches.find((b) => b.runDay === day) ?? null

/* ── Export CSV (what the view shows, one line per rule run) ─────────────────────────────────── */

const cell = (v: string | number | null) => {
  const s = v == null ? '' : String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export const CSV_COLUMNS = ['Run', 'Kind', 'Rule', 'Market', 'Level', 'Status', 'Looked', 'Due', 'Proposed', 'Skipped', 'Capped', 'In a draft', 'Units', 'Result'] as const

export function runsCsv(batches: readonly RunBatch[], timeZone: string, me: string | null = null): string {
  const lines = [CSV_COLUMNS.join(',')]
  for (const b of batches) {
    for (const r of b.runs) {
      const c = r.counts
      lines.push([
        runTime(r.startedAt, timeZone), kindWords(b, me), r.ruleName, r.market, levelOf(r.level).words, STATUS_WORDS[batchStatus([r])],
        c?.looked ?? null, c?.due ?? null, c?.proposed ?? null, c?.skipped ?? null, c?.capped ?? null, c?.inDraft ?? null, c?.units ?? null,
        ruleLineWords(r),
      ].map(cell).join(','))
    }
  }
  return `${lines.join('\n')}\n`
}

/* ── Run now ─────────────────────────────────────────────────────────────────────────────────── */

export interface RuleRef { id: string; name: string; level: string }

export function rulesOf(raw: readonly unknown[]): RuleRef[] {
  return raw.filter(isRecord).map((r) => ({ id: str(r.id) ?? '', name: str(r.name) ?? 'Rule', level: str(r.level) ?? 'OFF' })).filter((r) => r.id)
}

/** Why Run now is held, else null. */
export function runNowHeld(i: { heldReason: string | null; kill: boolean; rules: readonly RuleRef[] }): string | null {
  if (i.heldReason) return i.heldReason
  if (i.kill) return 'The kill switch is on: nothing runs until it is switched off.'
  if (!i.rules.some((r) => r.level !== 'OFF')) return 'No rule is on: switch a rule to Observe or Propose in Rules.'
  return null
}

export type Notice = { tone: 'success' | 'info' | 'warning' | 'danger'; title: string; description?: string }

/** What a Run now answer says (it is watch only: it never makes a card to approve). */
export function runNowNotice(ruleName: string, status: number, body: unknown): Notice {
  if (status < 200 || status >= 300 || !isRecord(body)) return { tone: 'danger', title: `${ruleName}: nothing ran`, description: errorWords(status, body) }
  const outcome = str(body.status)
  const counts = readCounts(body.counts)
  if (outcome === 'SKIPPED') return { tone: 'warning', title: `${ruleName}: run skipped`, description: str(body.skipReason) ?? undefined }
  if (outcome === 'FAILED') return { tone: 'danger', title: `${ruleName}: run failed`, description: str(body.error) ?? undefined }
  if (outcome === 'OFF') return { tone: 'info', title: `${ruleName} is off: nothing ran` }
  if (outcome === 'DUPLICATE') return { tone: 'info', title: `${ruleName} already ran for this day: nothing new` }
  const would = counts && counts.proposed ? `would propose ${plural(counts.proposed, 'SKU')}, ${counts.units} u` : 'nothing to send'
  return { tone: 'success', title: `${ruleName} ran, watch only`, description: `${would} · nothing to approve. The run is in the log.` }
}

/* ── words ───────────────────────────────────────────────────────────────────────────────────── */

export const RUNS_COPY = {
  daysTitle: 'Last 30 days',
  daysTitlePhone: 'Last 14 days',
  daysLabel: (span: number) => `Units per day by what happened to them, last ${span} days`,
  runsCount: 'Runs · kept 90 days',
  runNow: 'Run now',
  runNowItem: (name: string) => `${name} · watch only`,
  exportCsv: 'Export CSV',
  columns: ['Run', 'Kind', 'Status', 'Looked', 'Due', 'Proposed', 'Skipped', 'Capped', 'In a draft', 'Result'] as const,
  open: (when: string) => `Open the run of ${when}`,
  close: (when: string) => `Close the run of ${when}`,
  openCard: 'Open the card',
  skuIntro: 'Every number of a SKU is stored with the run. Pick a SKU to see why.',
  skuColumns: ['SKU', 'Band', 'Cover', 'Ours', 'Decided', 'Why'] as const,
  whyButton: 'Why',
  whyOf: (sku: string) => `Why: the numbers the run stored for ${sku}`,
  moreLines: 'Show more SKU lines',
  noLines: 'The run stored no SKU lines.',
  older: 'Show older runs',
  emptyTitle: 'No runs in the last 90 days',
  emptyText: 'A rule runs once a day at the set time when it is on (Observe or Propose). Run now runs one rule, watch only.',
  loading: 'Reading the run log…',
  readFailed: 'Could not read the run log',
  refreshFailed: 'Could not refresh the run log',
  retry: 'Try again',
  unreadHeld: 'The run log could not be read: read it again first.',
  linesLoading: 'Reading the run’s SKU lines…',
  skuWindow: 'SKU window',
  waterfall: 'Waterfall',
  whyChart: (ours: number | null, sku: string) => (ours != null ? `Why ${ours} units · ${sku}` : `Why no send · ${sku}`),
  runwayOn: (day: string) => `Runway on ${day}`,
  showMaths: 'Show the maths',
  noSales: 'No Amazon sales stored for this SKU that day: no runway to draw.',
  foot: 'A day bar picks its run. Runs and their stored numbers are kept 90 days.',
  closeWhy: 'Close',
} as const
