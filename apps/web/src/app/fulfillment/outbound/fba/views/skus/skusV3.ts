/**
 * FBA v3 FW-25 — the SKUs list and SKU window v3 (boards design/fba-v3/F39FbaSkusV3, F40FbaSkuWindowV3), the pure part
 * the v3 columns and window add to `skusModel.ts`. Framework-free: Node tests import it.
 *
 *   strip        "Supply status at Amazon, every SKU in a rule" — the one ladder (Out · Critical · Low · OK · Over) from
 *                the FBA numbers (`fbaSupplyLevel`, the band's own days); a part is the list's Supply filter (`&supply=`)
 *   Send line    grey = at Amazon, on the way and in open plans · blue = ours · tick = the target cover in units
 *   Case pack    units a case (from the case sizes the server read); "No case pack" when the SKU is skipped for it
 *   Min – max    the business's smallest send a SKU and the rule's (else the business's) most units a SKU
 *   Amazon restock advice   ours (blue) against Amazon's number (tick); advice only, never in our maths
 *   Last night   the stored decision of the SKU's last run, in v3 words
 *
 * Read only: nothing here writes, least of all an Amazon FBA quantity.
 */
import { SUPPLY_LEVELS, SUPPLY_OVER_DAYS, type SupplyLevel } from '@nexus/shared/supply-status'
import { fbaTargetDays, type FbaSendSettings } from '@nexus/shared/fba-send-qty'
import type { Tone } from '@/design-system/primitives'

import { FBA_HOME } from '../../../_lib/fbaLegacyRedirect'
import type { FbaSkuRow, RunLine } from './skusModel'

const n0 = (n: number) => Math.round(n).toLocaleString('en-GB')
const n1 = (n: number) => (Math.round(n * 10) / 10).toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const n2 = (n: number) => (Math.round(n * 100) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`

/* ── the strip (F39: "Supply status at Amazon, every SKU in a rule") ────────────────────────── */

export const STRIP_COPY = {
  title: 'Supply status at Amazon, every SKU in a rule',
  titleAll: 'Supply status at Amazon, every FBA SKU',
  note: 'Send line: grey = at Amazon and on the way, blue = ours, tick = target cover in units. Amazon’s Restock advice sits beside ours; it is never used in our maths. Case packs are edited on the product.',
} as const

/** The address value of a level (`&supply=critical`). */
export const supplyKey = (level: SupplyLevel): string => level.toLowerCase()
export function parseSupplyLevel(raw: string | null): SupplyLevel | null {
  const v = (raw ?? '').trim().toUpperCase()
  return (SUPPLY_LEVELS as readonly string[]).includes(v) ? v as SupplyLevel : null
}

/** SKUs per level (a SKU with no level — no Amazon sales — is not counted). */
export function supplyCounts(rows: readonly { supplyLevel: SupplyLevel | null }[]): Record<SupplyLevel, number> {
  const out = Object.fromEntries(SUPPLY_LEVELS.map((l) => [l, 0])) as Record<SupplyLevel, number>
  for (const r of rows) if (r.supplyLevel) out[r.supplyLevel] += 1
  return out
}

/** "42 rows, one a market · 2 not known" · "5 out or critical" (null when none). These parts and the ladder's levels add up to the rows. */
export function supplySummary(rows: readonly { supplyLevel: SupplyLevel | null; flags?: readonly { key: string }[] }[]): { count: string; atRisk: string | null } {
  const c = supplyCounts(rows)
  const risk = c.OUT + c.CRITICAL
  const unread = rows.filter((r) => !r.supplyLevel && r.flags?.some((f) => f.key === 'AMAZON_NOT_READ')).length
  const none = rows.filter((r) => !r.supplyLevel).length - unread
  return { count: `${plural(rows.length, 'row')}, one a market${none ? ` · ${n0(none)} with no Amazon sales` : ''}${unread ? ` · ${n0(unread)} not known` : ''}`, atRisk: risk > 0 ? `${n0(risk)} out or critical` : null }
}

/* ── the send line (F39 "Send line · forecast") ─────────────────────────────────────────────── */

export interface SendLineView {
  /** At Amazon + on the way + in open plans and drafts (grey). */
  atAmazon: number
  /** Ours (blue). */
  send: number
  /** The target cover in units (the tick): ceil(speed × target days). */
  target: number
  max: number
  /** "need 95 →", then the bold number, then "floor". */
  lead: string
  bold: string | null
  tail: string | null
  aria: string
}

/** The target in units: speed × the target days of the settings the numbers used. */
export const targetUnits = (speed: number, s: FbaSendSettings): number => (speed > 0 ? Math.ceil(Math.round(speed * fbaTargetDays(s) * 1e6) / 1e6) : 0)

export function sendLine(row: FbaSkuRow, s: FbaSendSettings): SendLineView {
  const atAmazon = row.fbaAvailable + row.fbaInTransit + row.inOpenPlansOrDrafts
  const send = !row.skip && row.ours ? row.ours.units : 0
  const target = targetUnits(row.speed, s)
  const max = Math.max(atAmazon + send, target, 1) * 1.1
  let lead: string
  let bold: string | null = null
  let tail: string | null = null
  // No need on a number Amazon did not give: the row's flag says why.
  if (row.skip?.code === 'AMAZON_NOT_READ') lead = 'need not known'
  else if (!(row.speed > 0)) lead = 'no Amazon sales'
  else if (row.skip) { lead = `need ${n0(row.need)} →`; bold = '—' }
  else if (row.need === 0 && row.fbaCover !== null && row.fbaCover > SUPPLY_OVER_DAYS) lead = 'over target'
  else if (row.limitedBy === 'WAREHOUSE' && send === 0) {
    if (row.warehouseFree <= 0) lead = 'own stock 0'
    else { lead = `need ${n0(row.need)} →`; bold = '0' }
  } else if (row.need === 0 && send === 0) lead = 'need 0'
  else {
    lead = `need ${n0(row.need)} →`
    bold = n0(send)
    tail = row.limitedBy === 'WAREHOUSE' ? 'floor' : row.limitedBy === 'CASES' ? 'whole cases' : null
  }
  return { atAmazon, send, target, max, lead, bold, tail, aria: `${row.sku}: ${n0(atAmazon)} at Amazon and on the way, send ${n0(send)}, target ${n0(target)}` }
}

/* ── the case pack (F39 "Case pack · u, cm, kg"; F40 Case pack card) ────────────────────────── */

export type CasePackView =
  | { kind: 'none'; text: string }
  | { kind: 'loose'; text: string }
  | { kind: 'units'; units: number; text: string }
  | { kind: 'unknown'; text: string }

/**
 * Units a case: the case size the send packs (Ours' biggest), else the biggest free sealed case at the From warehouse.
 * The case's cm and kg are not in the FBA read (NEED FW-25-a): the cell says the units only.
 */
export function casePack(row: Pick<FbaSkuRow, 'skip' | 'ours'> & { fromFreeSealed?: FbaSkuRow['fromFreeSealed'] }, s: Pick<FbaSendSettings, 'packMode'>): CasePackView {
  if (row.skip?.code === 'NO_CASE_SIZE') return { kind: 'none', text: 'No case pack' }
  if (s.packMode === 'LOOSE_ONLY') return { kind: 'loose', text: '— loose' }
  const sizes = [...(row.ours?.cases ?? []), ...(row.fromFreeSealed ?? [])].map((c) => c.unitsPerCase).filter((u) => Number.isInteger(u) && u > 0)
  if (!sizes.length) return { kind: 'unknown', text: '—' }
  const units = Math.max(...sizes)
  return { kind: 'units', units, text: n0(units) }
}

/** "6 (144 u)": the free sealed cases at the From warehouse; null when none is read. */
export function sealedCasesText(sealed: FbaSkuRow['fromFreeSealed']): string | null {
  const list = (sealed ?? []).filter((c) => c.cases > 0 && c.unitsPerCase > 0)
  if (!list.length) return null
  const cases = list.reduce((a, c) => a + c.cases, 0)
  const units = list.reduce((a, c) => a + c.cases * c.unitsPerCase, 0)
  return `${n0(cases)} (${n0(units)} u)`
}

/* ── min – max units a SKU ──────────────────────────────────────────────────────────────────── */

/** "12 – 120"; "0 – 120" with no smallest send; "—" with neither. */
export function minMaxText(min: number | null, max: number | null): string {
  if (min === null && max === null) return '—'
  return `${n0(min ?? 0)} – ${max === null ? '—' : n0(max)}`
}

/* ── Amazon restock advice vs ours ──────────────────────────────────────────────────────────── */

export type AdviceView =
  | { kind: 'none'; text: string }
  | { kind: 'meter'; ours: number; amazon: number; max: number; oursText: string; amazonText: string; aria: string }

export function advice(row: Pick<FbaSkuRow, 'sku' | 'skip' | 'ours' | 'amazonSays'>, market: string): AdviceView {
  const amazon = row.amazonSays?.qty ?? null
  if (amazon === null) return { kind: 'none', text: `no advice (${market})` }
  const ours = !row.skip && row.ours ? row.ours.units : 0
  return {
    kind: 'meter', ours, amazon, max: Math.max(ours, amazon, 1) * 1.2, oursText: n0(ours), amazonText: n0(amazon),
    aria: `${row.sku}: ours ${n0(ours)}, Amazon says ${n0(amazon)}`,
  }
}

/* ── Last night (the stored decision in v3 words) ───────────────────────────────────────────── */

export interface LastNightView { text: string; tone: Tone }

/**
 * The last run's decision as F39 says it. "Booked by Auto" and "Stopped · € / fee" need the run line to carry the send's
 * booking and the limit that stopped it (NEED FW-25-c): until then a proposed line says "Proposed n".
 */
export function lastNight(line: Pick<RunLine, 'decision' | 'ours' | 'reason' | 'band' | 'cover'> | null, row: Pick<FbaSkuRow, 'skip' | 'warehouseFree' | 'fbaCover' | 'speed'>, rulesRead: boolean): LastNightView {
  if (!line) return { text: rulesRead ? 'No run yet' : '—', tone: 'neutral' }
  const ours = line.ours !== null ? ` ${n0(line.ours)}` : ''
  switch (line.decision) {
    case 'PROPOSE': return { text: `Proposed${ours}`, tone: 'info' }
    case 'OBSERVE': return { text: `Watched${ours}`, tone: 'neutral' }
    case 'IN_DRAFT': return { text: 'In a draft', tone: 'neutral' }
    case 'SKIP': return row.skip?.code === 'NO_CASE_SIZE' || /case/i.test(line.reason ?? '') ? { text: 'Stopped · case', tone: 'warning' } : { text: 'Skipped', tone: 'warning' }
    case 'CAPPED': return row.warehouseFree <= 0 || line.ours === 0 ? { text: 'Nothing to send', tone: 'danger' } : { text: 'Capped · own floor', tone: 'info' }
    case 'BELOW_MIN': return { text: 'Too small · waits', tone: 'neutral' }
    default:
      if (!(row.speed > 0)) return { text: 'OK · no sales', tone: 'success' }
      if (row.fbaCover !== null && row.fbaCover > SUPPLY_OVER_DAYS) return { text: 'Over · not sent', tone: 'info' }
      return { text: 'OK · not due', tone: 'success' }
  }
}

/* ── the SKU window v3 (F40) ────────────────────────────────────────────────────────────────── */

/** The window's tabs (`&tab=`): Overview (no key) · Forecast · Case pack · Supply story (`supply`, FW-14) · Runs. */
export const WINDOW_TAB_IDS = ['overview', 'forecast', 'case', 'supply', 'runs'] as const
export type WindowTab = (typeof WINDOW_TAB_IDS)[number]
export const parseWindowTab = (raw: string | null): Exclude<WindowTab, 'overview'> | null => {
  const v = (raw ?? '').trim().toLowerCase()
  return v !== 'overview' && (WINDOW_TAB_IDS as readonly string[]).includes(v) ? v as Exclude<WindowTab, 'overview'> : null
}
export function windowTabs(runs: number | null): { id: WindowTab; label: string; count?: number }[] {
  return [
    { id: 'overview', label: 'Overview' },
    { id: 'forecast', label: 'Forecast' },
    { id: 'case', label: 'Case pack' },
    { id: 'supply', label: 'Supply story' },
    { id: 'runs', label: 'Runs', ...(runs !== null ? { count: runs } : {}) },
  ]
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/**
 * The forecast facts under the waterfall (F40): Forecast · Out-of-stock days · Season · FBA share · Target · Stored, from
 * the speed's basis the server sent (FB-8). The out-of-stock DATES are not in the read (NEED FW-25-b): only the count.
 */
export function forecastFacts(o: {
  row: Pick<FbaSkuRow, 'speed' | 'basis'>
  market: string
  speedWindowDays: number
  settings: FbaSendSettings
  generatedAt: string
  stored: string | null
}): { label: string; value: string }[] {
  const b = o.row.basis
  const s = o.settings
  const target = { label: 'Target', value: `${fbaTargetDays(s)} d = ${s.daysToAmazon} + ${s.safetyDays} + ${s.targetCoverDays}` }
  const stored = { label: 'Stored', value: o.stored ? `run of ${o.stored}` : 'not yet run: today’s numbers' }
  if (!b) {
    return [
      { label: 'Forecast', value: o.row.speed > 0 ? `${n1(o.row.speed)} a day · Amazon ${o.market}, last ${o.speedWindowDays} d` : `No Amazon sales (${o.speedWindowDays} d)` },
      { label: 'Out-of-stock days', value: 'not read' },
      { label: 'Season', value: 'none' },
      { label: 'FBA share', value: 'not read' },
      target, stored,
    ]
  }
  const month = MONTHS[new Date(o.generatedAt).getUTCMonth()] ?? ''
  const share = Math.round(b.fbaShare * 100)
  return [
    { label: 'Forecast', value: b.method === 'FORECAST' ? `${n1(b.dailyDemand)} a day · forecast${b.forecastAt ? ` of ${b.forecastAt.slice(0, 10)}` : ''}` : `${n1(b.trailingDaily)} a day · Amazon ${o.market}, last ${b.windowDays} d` },
    { label: 'Out-of-stock days', value: b.oosDaysCorrected > 0 ? `${n0(b.oosDaysCorrected)} removed` : 'none removed' },
    { label: 'Season', value: b.seasonFactor !== 1 ? `${month} × ${n2(b.seasonFactor)} → ${n1(b.dailyDemand)} a day` : 'none' },
    { label: 'FBA share', value: b.fbaShareFrom === 'ORDERS' ? `${share} % of ${o.market} sales (FBM ${100 - share} %)` : 'all Amazon sales (no FBM orders read)' },
    target, stored,
  ]
}

/** The waterfall's forecast head (F40): the Amazon demand a day and the FBA share, when the basis has an FBM part. */
export function forecastHead(row: Pick<FbaSkuRow, 'basis'>): { daily: number; fbaShare: number } | null {
  const b = row.basis
  return b && b.fbaShare < 1 && b.dailyDemand > 0 ? { daily: b.dailyDemand, fbaShare: b.fbaShare } : null
}

/**
 * The runway's line under the chart (F40): "Day 9, 23 Dec: 0 left now · 96 + 30 land · cover after the send 51 d".
 * Null when nothing is drawn (no sales).
 */
export function runwayLine(row: Pick<FbaSkuRow, 'speed' | 'fbaAvailable' | 'fbaInTransit' | 'inOpenPlansOrDrafts' | 'skip' | 'ours'>, s: Pick<FbaSendSettings, 'daysToAmazon'>, today: Date): string | null {
  if (!(row.speed > 0)) return null
  const L = s.daysToAmazon
  const day = new Date(today.getTime() + L * 86_400_000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
  const left = Math.max(0, Math.floor(row.fbaAvailable + row.fbaInTransit - row.speed * L))
  const send = !row.skip && row.ours ? row.ours.units : 0
  const lands = send + row.inOpenPlansOrDrafts
  const after = Math.floor((left + lands) / row.speed)
  const landWords = row.inOpenPlansOrDrafts > 0 ? `${n0(send)} + ${n0(row.inOpenPlansOrDrafts)} land` : `${n0(send)} land${send === 1 ? 's' : ''}`
  return `Day ${L}, ${day}: ${n0(left)} left now · ${landWords} · cover after the send ${n0(after)} d`
}

/* ── the window's main button (F40 footer) ──────────────────────────────────────────────────── */

export interface SkuProposalRef { id: string; status: string; planId: string | null; exception: boolean; decidedBy: string | null; productIds: string[]; runDay: string | null }

/** `card` = an open card holds the SKU: it is decided there, so the window offers no send beside it. */
export interface SkuWindowAction { card: boolean; label: string; href: string }
/**
 * The footer's one primary step for this SKU: an open card stopped by a limit → its exception window (`?exception=`,
 * FW-22); an open card → the proposal; else the newest send the run made of it (`?plan=`) → "Open the booked send".
 */
export function windowAction(productId: string, refs: readonly SkuProposalRef[], query: string): SkuWindowAction | null {
  const mine = refs.filter((r) => r.productIds.includes(productId))
  const open = mine.find((r) => r.status === 'PENDING')
  if (open?.exception) {
    const next = new URLSearchParams(query)
    next.set('exception', open.id)
    return { card: true, label: 'Open the exception', href: `${FBA_HOME}?${next.toString()}` }
  }
  if (open) return { card: true, label: 'Open the proposal', href: `${FBA_HOME}?view=proposals&proposal=${encodeURIComponent(open.id)}` }
  const sent = mine.filter((r) => r.status === 'APPROVED' && r.planId).sort((a, b) => (b.runDay ?? '').localeCompare(a.runDay ?? ''))[0]
  if (sent?.planId) return { card: false, label: /auto/i.test(sent.decidedBy ?? '') ? 'Open the booked send' : 'Open the send', href: `${FBA_HOME}?view=shipments&plan=${encodeURIComponent(sent.planId)}` }
  return null
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)

/** `GET …/proposals?status=…` → the cards' ids, status, plan, exception and SKUs (lines a person took out do not count). */
export function readProposalRefs(status: number, body: unknown): SkuProposalRef[] {
  if (status !== 200 || !isRecord(body) || !Array.isArray(body.proposals)) return []
  return body.proposals.flatMap((raw): SkuProposalRef[] => {
    if (!isRecord(raw)) return []
    const id = str(raw.id)
    if (!id) return []
    const productIds = (Array.isArray(raw.lines) ? raw.lines : []).flatMap((l) => (isRecord(l) && l.skipped !== true && str(l.productId) ? [l.productId as string] : []))
    const exception = !!str(raw.exceptionCode) || (Array.isArray(raw.exceptions) && raw.exceptions.length > 0)
    return [{ id, status: str(raw.status) ?? 'PENDING', planId: str(raw.planId), exception, decidedBy: str(raw.decidedBy), productIds, runDay: str(raw.runDay) }]
  })
}
