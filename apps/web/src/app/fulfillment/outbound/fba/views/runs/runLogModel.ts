/**
 * FBA home › Run log (`?view=runs`; FBA v3 FW-24, board F38 FbaRunLogV3) — the reads, run times, the CSV, Run now and
 * the stored waterfall (Why). The board's own words (nights in €, sends, the row cells) are `runBoard.ts`. Framework-free
 * (Node tests).
 *
 * The API logs one run per rule (`GET /api/fba/inbound/automation/runs`); the board shows one row per run time, with a
 * line per rule inside it. So rule runs that started in the same minute, of the same kind, by the same person, are one
 * "batch" here; the batch's address is its first run's id (`&run=<id>`). A batch's numbers are the sum of its rules'.
 * The SKU lines and "Why" come from `GET …/runs/:id` — the snapshot the run stored that day, never today's numbers.
 */
import { fbaSendSettingsOf, type FbaBand, type FbaSendSettings } from '@nexus/shared/fba-send-qty'

import type { RunwayBand } from '@/design-system/charts/runway'
import type { WaterfallStep } from '@/design-system/charts/waterfall'
import type { Tone } from '@/design-system/primitives'
import { fbaBandTone, fbaBandWords, fbaRunwayZones, isFbaBand } from '../fbaBand'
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
  /** SKUs a person snoozed; they are in `skipped` too. */
  snoozed: number
}
const COUNT_KEYS: (keyof RunCounts)[] = ['looked', 'due', 'proposed', 'skipped', 'capped', 'inDraft', 'belowMin', 'units', 'proposals', 'snoozed']
const ZERO: RunCounts = { looked: 0, due: 0, proposed: 0, skipped: 0, capped: 0, inDraft: 0, belowMin: 0, units: 0, proposals: 0, snoozed: 0 }

export type ProposalStatus = 'PENDING' | 'OBSERVED' | 'APPROVED' | 'SKIPPED' | 'EXPIRED' | string

/** A send's booking as the run read carries it (FB-17d `sendBookingView`): open and closed void windows, voids included. */
export interface RunBooking {
  planId: string; booked: boolean; bookedBy: 'AUTO' | 'PERSON' | null; person: string | null
  mode: string | null; amountCents: number | null; voidableUntil: string | null
  voided: boolean; refundCents: number | null
}
/** One SKU of a send, with what the run stored about it (null = the line came from an earlier proposal). */
export interface SendLine {
  productId: string; sku: string; name: string | null; imageUrl: string | null
  units: number; skipped: boolean; skipReason: string | null; snapshot: SkuLine | null
}

export interface RunProposal {
  id: string; status: ProposalStatus; units: number; skus: number | null; fromLocationId: string | null; planId: string | null
  /** null = no plan, so nothing booked; undefined = this read does not carry bookings (an older server). */
  booking?: RunBooking | null
  /** The send's SKU lines (the one-run read only). */
  lines?: SendLine[]
}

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
  id: string; runId: string; productId: string; sku: string; name: string | null; imageUrl: string | null; fromLocationId: string | null
  band: FbaBand | null; cover: number | null; need: number | null; ours: number | null
  decision: string; reason: string | null
  inputs: Record<string, unknown> | null; result: Record<string, unknown> | null; steps: string[]
}

export interface RunDetail { run: RunRow; settings: FbaSendSettings | null; skus: SkuLine[]; next: string | null }

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null)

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

function readBooking(raw: unknown): RunBooking | null {
  if (!isRecord(raw) || !str(raw.planId)) return null
  return {
    planId: String(raw.planId), booked: raw.booked === true, bookedBy: raw.bookedBy === 'AUTO' || raw.bookedBy === 'PERSON' ? raw.bookedBy : null,
    person: str(raw.person), mode: str(raw.mode), amountCents: num(raw.amountCents), voidableUntil: str(raw.voidableUntil),
    voided: raw.voided === true, refundCents: num(raw.refundCents),
  }
}

function readSendLine(raw: unknown, runId: string): SendLine | null {
  if (!isRecord(raw) || !str(raw.sku)) return null
  return {
    productId: str(raw.productId) ?? '', sku: String(raw.sku), name: str(raw.name), imageUrl: str(raw.imageUrl),
    units: num(raw.units) ?? 0, skipped: raw.skipped === true, skipReason: str(raw.skipReason), snapshot: readSkuLine(raw.snapshot, runId),
  }
}

function readProposal(raw: unknown, runId: string): RunProposal | null {
  if (!isRecord(raw) || !str(raw.id)) return null
  return {
    id: String(raw.id), status: str(raw.status) ?? 'PENDING', units: num(raw.units) ?? 0, skus: num(raw.skus),
    fromLocationId: str(raw.fromLocationId), planId: str(raw.planId),
    ...('booking' in raw ? { booking: readBooking(raw.booking) } : {}),
    ...(Array.isArray(raw.lines) ? { lines: raw.lines.map((l) => readSendLine(l, runId)).filter((l): l is SendLine => l !== null) } : {}),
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
    proposals: Array.isArray(raw.proposals) ? raw.proposals.map((p) => readProposal(p, String(raw.id))).filter((p): p is RunProposal => p !== null) : [],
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
    id: String(raw.id), runId, productId: str(raw.productId) ?? '', sku: String(raw.sku), name: str(raw.name), imageUrl: str(raw.imageUrl), fromLocationId: str(raw.fromLocationId),
    band: band && isFbaBand(band) ? (band as FbaBand) : null,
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

/** The run's kind in the board's words (F38): Nightly · Low stock · Manual · watch only (Run now never books). */
export const KIND_WORDS: Record<string, string> = { SCHEDULED: 'Nightly', LOW_STOCK: 'Low stock', MANUAL: 'Manual · watch only' }
export const kindWords = (kind: string): string => KIND_WORDS[kind] ?? kind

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
    c.skipped ? `${c.skipped} skipped${c.snoozed ? ` (${c.snoozed} snoozed)` : ''}` : null,
    c.inDraft ? `${c.inDraft} already in a draft` : null,
    c.belowMin ? `${c.belowMin} below the minimum` : null,
  ].filter(Boolean)
  if (c.proposed === 0) return [`Looked at ${plural(c.looked, 'SKU')} · ${c.due ? `${c.due} due, none to send` : 'none due'}`, ...extra].join(' · ')
  if (run.level === 'OBSERVE' || run.level === 'WATCH') return [`would send ${plural(c.proposed, 'SKU')}, ${c.units} u`, ...extra, 'nothing to approve'].join(' · ')
  return [`${plural(c.proposed, 'SKU')}, ${c.units} u in a send`, ...extra].join(' · ')
}

/* ── bands and decisions ───────────────────────────────────────────────────────────────────────────────── */

/** A band's words and tone: the one ladder (`fbaBand.ts`: Critical · Low · OK). */
export const bandView = (band: FbaBand): { words: string; tone: Tone } => ({ words: fbaBandWords(band), tone: fbaBandTone(band) })

export const DECISION_WORDS: Record<string, string> = {
  PROPOSE: 'Proposed', OBSERVE: 'Would propose', OK: 'Not due', SKIP: 'Skipped', IN_DRAFT: 'In a draft', CAPPED: 'Capped', BELOW_MIN: 'Below the minimum',
}
export const decisionWords = (d: string): string => DECISION_WORDS[d] ?? d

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

  const title = ours != null ? `Why ${ours} ${ours === 1 ? 'unit' : 'units'} on ${day} · ${line.sku}` : `Why no send on ${day} · ${line.sku}`
  const bands: RunwayBand[] = fbaRunwayZones(settings)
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

/* ── a night's run time ─────────────────────────────────────────────────────────────────────── */

/** The latest batch of a day (its run time), else null. */
export const batchOfDay = (batches: readonly RunBatch[], day: string): RunBatch | null => batches.find((b) => b.runDay === day) ?? null

/* ── Export CSV (what the view shows, one line per rule run) ─────────────────────────────────── */

const cell = (v: string | number | null) => {
  const s = v == null ? '' : String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export const CSV_COLUMNS = ['Run', 'Kind', 'Rule', 'Market', 'Level', 'Status', 'Looked', 'Due', 'In a send', 'Skipped', 'Capped', 'In a draft', 'Units', 'Result'] as const

export function runsCsv(batches: readonly RunBatch[], timeZone: string): string {
  const lines = [CSV_COLUMNS.join(',')]
  for (const b of batches) {
    for (const r of b.runs) {
      const c = r.counts
      lines.push([
        runTime(r.startedAt, timeZone), kindWords(b.kind), r.ruleName, r.market, levelOf(r.level).words, STATUS_WORDS[batchStatus([r])],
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
  if (!i.rules.some((r) => r.level !== 'OFF')) return 'No rule is on: switch a rule to Watch or Propose in Rules.'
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
  const would = counts && counts.proposed ? `would send ${plural(counts.proposed, 'SKU')}, ${counts.units} u` : 'nothing to send'
  return { tone: 'success', title: `${ruleName} ran, watch only`, description: `${would} · nothing to approve. The run is in the log.` }
}

/* ── words ───────────────────────────────────────────────────────────────────────────────────── */

export const RUNS_COPY = {
  linesFailed: 'The sends and SKUs of this run could not be read.',
  runNowItem: (name: string) => `${name} · watch only`,
  exportCsv: 'Export CSV',
  openCard: 'Open the card',
  noLines: 'The run stored no SKU lines.',
  older: 'Show older runs',
  emptyTitle: 'No runs in the last 90 days',
  emptyText: 'A rule runs once a day at the set time when it is on (Watch or Propose). Run now runs one rule, watch only.',
  loading: 'Reading the run log…',
  readThing: 'the run log',
  unreadHeld: 'The run log could not be read: read it again first.',
  skuWindow: 'SKU window',
  waterfall: 'Waterfall',
  whyChart: (ours: number | null, sku: string) => (ours != null ? `Why ${ours} ${ours === 1 ? 'unit' : 'units'} · ${sku}` : `Why no send · ${sku}`),
  runwayOn: (day: string) => `Runway on ${day}`,
  showMaths: 'Show the maths',
  noSales: 'No Amazon sales stored for this SKU that day: no runway to draw.',
  closeWhy: 'Close',
} as const
