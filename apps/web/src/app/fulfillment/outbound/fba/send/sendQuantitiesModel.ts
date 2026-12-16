/**
 * Outbound › FBA — the send window's step 1 "Quantities" (FBA v3 FW-28, board F50FbaSendQuantities). Pure and tested.
 *
 *   strip   Units · Cartons · Weight · Volume · Supply (the draft as the shared `sendSummary` boxes it, and the SKUs'
 *           supply levels)
 *   table   SKU · Supply · Need (forecast) · Amazon says · Send (− n u +, one case a press) · Cartons · Why
 *   why     the waterfall per SKU (forecast × days, season, FBA share, − at Amazon, − on the way, − open plans, = Need,
 *           whole cases) beside its caps (own stock floor), Amazon's restock advice and where the forecast came from
 *   edit    − / + moves one case; a typed number is rounded to whole cases and the row says "You · was 52"
 *
 * The numbers are the server's: GET /api/fulfillment/replenishment/fba (the R-14 send quantity, FB-8 basis) for the
 * need, Amazon's advice and the From warehouse's free units, and the draft read for the cases. The need is the SKU's
 * need with THIS draft's own units given back (the server counts every open draft, this one too), through the shared
 * `fbaNeed` / `fbaWarehouseFree` / `fbaCapReason`, never a copy. Nothing here changes an Amazon FBA quantity: the
 * person only chooses what we send.
 */
import { fbaCapReason } from '@nexus/shared/fba-cap-reason'
import { lineUnits, type FbaPlanCapacity, type FbaPlanView, type FbaSendLine, type FbaSendSku, type FbaSendSummary } from '@nexus/shared/fba-send'
import { fbaNeed, fbaPack, fbaWarehouseFree, fbaTargetDays, type FbaSendSettings } from '@nexus/shared/fba-send-qty'
import type { SupplyLevel, SupplyStatus } from '@nexus/shared/supply-status'

import type { WaterfallStep } from '@/design-system/charts/waterfall'

import type { FbaSkuRow } from '../views/skus/skusModel'
import { STORAGE_WORDS, monthWords } from '../views/today/todayModel'

export const QTY_COPY = {
  capacityUnread: 'The capacity of this month could not be read for this draft.',
  capacitySaving: 'Counted again when the draft is saved.',
  columns: ['SKU', 'Supply', 'Need (forecast)', 'Amazon says', 'Send', 'Cartons', ''] as const,
  why: 'Why',
  caps: 'Caps',
  advice: 'Amazon’s restock advice',
  openForecast: 'Open the forecast',
  capacityNote: 'Amazon has no capacity API: the monthly limits are the stored setting (Settings › FBA), typed from Seller Central.',
  change: 'Change',
  undo: 'Undo',
  next: 'Next: cartons',
  readFailed: 'The forecast numbers could not be read',
} as const

const n0 = (n: number) => Math.round(n).toLocaleString('en-GB')
const n1 = (n: number) => (Math.round(n * 10) / 10).toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/* ── a line's cases ───────────────────────────────────────────────────────────────────────────── */

/** "4 × 24" · "2 × 24 + 4 loose" · "9 loose" · "—". */
export function cartonsWords(line: Pick<FbaSendLine, 'cases' | 'looseUnits'> | undefined): string {
  if (!line) return '—'
  const parts = line.cases.filter((c) => c.cases > 0).map((c) => `${c.cases} × ${c.unitsPerCase}`)
  if (line.looseUnits > 0) parts.push(`${line.looseUnits} loose`)
  return parts.length ? parts.join(' + ') : '—'
}

/** One press of − / +: the SKU's biggest case size, else one unit. */
export function stepOf(sku: Pick<FbaSendSku, 'caseSizes'>): number {
  const sizes = sku.caseSizes.map((c) => c.unitsPerCase).filter((n) => Number.isInteger(n) && n > 0)
  return sizes.length ? Math.max(...sizes) : 1
}

const zero = (productId: string): FbaSendLine => ({ productId, cases: [], looseUnits: 0 })

/** − / + moves one case of the biggest size (loose units kept); a SKU without a case size moves one unit. */
export function steppedLine(line: FbaSendLine | undefined, sku: Pick<FbaSendSku, 'productId' | 'caseSizes'>, dir: 1 | -1): FbaSendLine {
  const l = line ?? zero(sku.productId)
  const step = stepOf(sku)
  if (step === 1) return { ...l, looseUnits: Math.max(0, l.looseUnits + dir) }
  const has = l.cases.find((c) => c.unitsPerCase === step)?.cases ?? 0
  if (dir < 0 && has === 0) return { ...l, looseUnits: Math.max(0, l.looseUnits - step) }
  const cases = [...l.cases.filter((c) => c.unitsPerCase !== step), { unitsPerCase: step, cases: Math.max(0, has + dir) }]
    .filter((c) => c.cases > 0)
    .sort((a, b) => b.unitsPerCase - a.unitsPerCase)
  return { ...l, cases }
}

/**
 * A typed number, rounded to whole cases (F50 edit note): the nearest whole sealed cases free at From; when whole cases
 * cannot come near it (no sealed case free, or too few), the shared case + loose packing. Never more than is free.
 */
export function typedLine(units: number, sku: Pick<FbaSendSku, 'productId' | 'caseSizes' | 'free' | 'freeSealed'>): FbaSendLine {
  const want = Number.isFinite(units) && units > 0 ? Math.floor(units) : 0
  if (want === 0) return zero(sku.productId)
  const cap = Math.max(0, sku.free)
  const step = stepOf(sku)
  const whole = fbaPack({ need: want, cap, freeSealed: sku.freeSealed, packMode: 'CASE_ONLY', rounding: 'NEAREST' })
  if (step > 1 && whole.units > 0 && Math.abs(whole.units - want) < step) return { productId: sku.productId, cases: whole.cases, looseUnits: 0 }
  const packed = fbaPack({ need: want, cap, freeSealed: sku.freeSealed, packMode: 'CASE_AND_LOOSE', rounding: 'UP' })
  return { productId: sku.productId, cases: packed.cases, looseUnits: packed.looseUnits }
}

/* ── one SKU's numbers ────────────────────────────────────────────────────────────────────────── */

/** The SKU's numbers with this draft's own units given back (the server counts every open draft, this one too). */
export interface SkuNeed {
  /** Units this SKU needs at Amazon, this draft left out. */
  need: number
  /** In open plans and the OTHER drafts. */
  others: number
  /** The From warehouse's free units for this send: available − the other drafts from it − the own floor. */
  free: number
  /** The From warehouse's available − the other drafts from it (before the own floor). */
  has: number
  /** Units the other drafts send from it. */
  inDrafts: number
  gross: number
}

/** `savedHere` = this SKU's units saved in this draft when the server counted (they are in its draft numbers). */
export function skuNeed(row: FbaSkuRow, settings: FbaSendSettings, savedHere: number): SkuNeed {
  const mine = Math.max(0, Math.floor(savedHere))
  const others = Math.max(0, row.inOpenPlansOrDrafts - mine)
  const need = fbaNeed({ speed: row.speed, available: row.fbaAvailable, inTransit: row.fbaInTransit, inPlansOrDrafts: others, settings })
  const draftsHere = Math.max(0, (row.inOpenDraftsFromHere ?? 0) - mine)
  const has = Math.max(0, (row.fromAvailable ?? 0) - draftsHere)
  const free = fbaWarehouseFree({ fromAvailable: row.fromAvailable ?? 0, inOpenDraftsFromHere: draftsHere, keepBack: row.keepBack })
  const gross = Math.ceil(Math.round(row.speed * fbaTargetDays(settings) * 1e6) / 1e6)
  return { need, others, free, has, inDrafts: draftsHere, gross }
}

/** "Capped · own floor" / "Capped · own stock" under Send: the own warehouse holds the send below the need. */
export function capTag(n: SkuNeed, row: FbaSkuRow, settings: FbaSendSettings, from: string, units: number): string | null {
  const cap = fbaCapReason({
    need: n.need,
    own: { from, available: row.fromAvailable ?? 0, inOpenDrafts: Math.max(0, (row.fromAvailable ?? 0) - n.has), floorUnits: row.keepBack, floorDays: settings.keepBackDays },
  })
  if (!cap || units < cap.cappedTo) return null
  // The last own limit is the one that binds (stock first, then the floor on what is left).
  const own = [...cap.reasons].reverse().find((r) => r.code === 'OWN_FLOOR' || r.code === 'OWN_STOCK')
  return own ? (own.code === 'OWN_FLOOR' ? 'Capped · own floor' : 'Capped · own stock') : null
}

/* ── the Supply column ────────────────────────────────────────────────────────────────────────── */

/** "FBA 3 d" · "own 9 d" · "both 12 d" · "FBA new" — the cover of the side that set the level. */
export function supplyWords(status: Pick<SupplyStatus, 'where' | 'coverDays'>): string {
  const d = (n: number | null) => (n === null ? null : `${n0(n)} d`)
  const which = status.where.which
  if (which === 'FBA') return `FBA ${d(status.coverDays.fba) ?? 'new'}`
  if (which === 'OWN') return `own ${d(status.coverDays.own) ?? '—'}`
  const both = [status.coverDays.own, status.coverDays.fba].filter((x): x is number => x !== null)
  return `both ${both.length ? `${n0(Math.min(...both))} d` : '—'}`
}

/* ── the rows ─────────────────────────────────────────────────────────────────────────────────── */

export interface QtyRow {
  id: string
  sku: string
  name: string
  imageUrl: string | null
  supply: { level: SupplyLevel; words: string } | null
  /** null = the forecast numbers are not read (or the SKU has none), or its Amazon number was not (`notRead`). */
  need: number | null
  /** Why the SKU's Amazon number cannot be used ("Amazon number not read: two seller SKUs"); null = it can. */
  notRead: string | null
  amazonSays: number | null
  units: number
  step: number
  max: number
  cartons: string
  cap: string | null
  /** At the most it may send (+ held): why, in words ("All 24 free at IT-MAIN"); null when + still works. */
  full: string | null
  /** The units when the window opened, when the person changed them ("You · was 52"). */
  was: number | null
}

/**
 * Why + cannot add (the stepper's max is the units free at From): "All 24 free at IT-MAIN" · "Only 10 free at IT-MAIN"
 * (a saved number above what is free now) · "None free at IT-MAIN"; null while + still adds.
 */
export function fullWords(units: number, free: number, from: string): string | null {
  const f = Math.max(0, Math.floor(free))
  if (units < f) return null
  const at = from ? ` at ${from}` : ''
  if (f === 0) return `None free${at}`
  return units === f ? `All ${n0(f)} free${at}` : `Only ${n0(f)} free${at}`
}

/** The + button's name when it cannot add ("No more free at IT-MAIN"). */
export const noMoreLabel = (from: string): string => `No more free${from ? ` at ${from}` : ''}`

export interface QtyInput {
  skus: readonly FbaSendSku[]
  lines: Readonly<Record<string, FbaSendLine>>
  /** The forecast numbers by product id; null = not read (yet, or failed). */
  facts: ReadonlyMap<string, FbaSkuRow> | null
  settings: FbaSendSettings | null
  /** This draft's saved units per SKU when the forecast numbers were read. */
  savedAtRead: ReadonlyMap<string, number>
  supply: ReadonlyMap<string, SupplyStatus>
  /** The units when the window opened. */
  baseline: ReadonlyMap<string, number>
  from: string
}

export function qtyRows(i: QtyInput): QtyRow[] {
  return i.skus.map((s) => {
    const line = i.lines[s.productId]
    const units = line ? lineUnits(line) : 0
    const row = i.facts?.get(s.productId) ?? null
    const notRead = row?.skip?.code === 'AMAZON_NOT_READ' ? row.skip.words : null
    const n = row && i.settings && !notRead ? skuNeed(row, i.settings, i.savedAtRead.get(s.productId) ?? 0) : null
    const status = i.supply.get(s.productId)
    const was = i.baseline.get(s.productId)
    return {
      id: s.productId,
      sku: s.sku,
      name: s.name,
      imageUrl: row?.thumbnailUrl ?? null,
      supply: status ? { level: status.level, words: supplyWords(status) } : null,
      need: n ? n.need : null,
      notRead,
      amazonSays: row?.amazonSays?.qty ?? null,
      units,
      step: stepOf(s),
      max: Math.max(units, s.free),
      cartons: cartonsWords(line),
      cap: row && n && i.settings ? capTag(n, row, i.settings, i.from, units) : null,
      was: was !== undefined && was !== units ? was : null,
      full: fullWords(units, s.free, i.from),
    }
  })
}

/* ── the strip ────────────────────────────────────────────────────────────────────────────────── */

export interface QtyMetric { id: string; label: string; value: string; hint: string; alert?: boolean }

/** m³ of the boxes the shared rules planned (each box's outside size × how many). */
export function boxesM3(summary: Pick<FbaSendSummary, 'plan'>): number {
  return summary.plan.boxes.reduce((n, b) => n + (b.lengthCm * b.widthCm * b.heightCm * b.quantity) / 1e6, 0)
}

const LEVEL_WORDS: Record<SupplyLevel, string> = { OUT: 'Out', CRITICAL: 'Critical', LOW: 'Low', OK: 'OK', OVER: 'Over' }

/* ── the month's capacity (the server's m³ of the SAVED draft, FB-21) ─────────────────────────── */

/** The units typed now are the ones the server counted the m³ of (else the m³ is of the draft before the last change). */
export const capacityFresh = (saved: FbaPlanView['lines'], units: ReadonlyMap<string, number>): boolean => {
  const before = new Map(saved.filter((l) => l.quantity > 0).map((l) => [l.productId, l.quantity]))
  const now = [...units].filter(([, n]) => n > 0)
  return now.length === before.size && now.every(([id, n]) => before.get(id) === n)
}

/** Volume's hint: "fits December capacity" · "over December capacity" · "capacity not known". */
export function capacityHint(capacity: FbaPlanCapacity | null | undefined, fresh: boolean): string {
  if (!capacity || capacity.fits === null || !capacity.month) return 'capacity not known'
  if (!fresh) return 'capacity: not counted for this change yet'
  return `${capacity.fits ? 'fits' : 'over'} ${monthWords(capacity.month)} capacity`
}

const m3 = (n: number) => (Math.round(n * 10) / 10).toFixed(1)
/** A send's own m³: two decimals under 0.1, so a small send never reads "0.0". */
const m3Send = (n: number) => (n > 0 && n < 0.1 ? n.toFixed(2) : m3(n))

export interface CapacityBar {
  id: string
  /** "Capacity · Apparel (December)". */
  title: string
  max: number
  parts: { atAmazon: number; booked: number; send: number }
  before: string
  /** "0.6 this send" (bold). */
  send: string
  after: string
  over: boolean
}

/**
 * F50's bars, one per storage type the send needs: "9.1 at Amazon · 1.3 booked · 0.6 this send · 3.0 m³ left of 14.0".
 * Left = after this send. A type with a number missing has no bar: its reason is in `capacityNotes`.
 */
export function capacityBars(capacity: FbaPlanCapacity | null | undefined): CapacityBar[] {
  if (!capacity?.month) return []
  const month = monthWords(capacity.month)
  return capacity.types.flatMap((t): CapacityBar[] => {
    if (!t.needM3 || t.limitM3 === null || t.atAmazonM3 === null || t.bookedM3 === null || t.leftM3 === null) return []
    const left = Math.round((t.leftM3 - t.needM3) * 100) / 100
    return [{
      id: t.type, title: `Capacity · ${STORAGE_WORDS[t.type] ?? t.type} (${month})`,
      max: Math.max(t.limitM3, t.atAmazonM3 + t.bookedM3 + t.needM3, 0.01),
      parts: { atAmazon: t.atAmazonM3, booked: t.bookedM3, send: t.needM3 },
      before: [`${m3(t.atAmazonM3)} at Amazon`, t.bookedM3 > 0 ? `${m3(t.bookedM3)} booked` : null].filter(Boolean).join(' · ') + ' · ',
      send: `${m3Send(t.needM3)} this send`,
      after: left < 0 ? ` · ${m3Send(-left)} m³ over ${m3(t.limitM3)}` : ` · ${m3(left)} m³ left of ${m3(t.limitM3)}`,
      over: left < 0,
    }]
  })
}

/** Why a bar is missing, in the server's words. Not known as a whole: its one sentence, never the same reason again per storage type. */
export function capacityNotes(capacity: FbaPlanCapacity | null | undefined): string[] {
  if (!capacity) return [QTY_COPY.capacityUnread]
  if (!capacity.month || capacity.fits === null) return [`${capacity.words.replace(/\.$/, '')}.`]
  const byReason = new Map<string, string[]>()
  for (const t of capacity.types) {
    if (t.needM3 !== null && (t.needM3 <= 0 || t.leftM3 !== null)) continue
    const why = (t.unknown ?? 'no limit typed for this month').replace(/\.$/, '')
    byReason.set(why, [...(byReason.get(why) ?? []), STORAGE_WORDS[t.type] ?? t.type])
  }
  return [...byReason].map(([why, types]) => `${types.join(', ')}: ${why}.`)
}

/** Units · Cartons · Weight · Volume · Supply (board F50's strip). */
export function qtyMetrics(summary: FbaSendSummary | null, rows: readonly QtyRow[], capacity?: { read: FbaPlanCapacity | null | undefined; fresh: boolean }): QtyMetric[] {
  const capped = rows.filter((r) => r.cap).length
  const count = (level: SupplyLevel) => rows.filter((r) => r.supply?.level === level).length
  const risk = (['OUT', 'CRITICAL'] as const).filter((l) => count(l) > 0).map((l) => `${count(l)} ${LEVEL_WORDS[l]}`)
  const low = count('LOW')
  const judged = rows.filter((r) => r.supply).length
  const s = summary
  return [
    { id: 'units', label: 'Units', value: s ? n0(s.units) : '—', hint: [s ? plural(s.skus, 'SKU') : null, capped ? `${capped} capped by own floor` : null].filter(Boolean).join(' · ') },
    {
      id: 'cartons', label: 'Cartons', value: s ? n0(s.boxes) : '—',
      hint: s ? [s.caseBoxes ? `${s.caseBoxes} whole case${s.caseBoxes === 1 ? '' : 's'}` : null, s.mixedBoxes ? `${s.mixedBoxes} mixed` : null].filter(Boolean).join(' + ') : '',
    },
    { id: 'weight', label: 'Weight', value: s ? `${n1(s.weightKg)} kg` : '—', hint: 'est. from case templates' },
    { id: 'volume', label: 'Volume', value: s ? `${(Math.round(boxesM3(s) * 100) / 100).toFixed(2)} m³` : '—', hint: capacityHint(capacity?.read, capacity?.fresh ?? true), alert: !!capacity?.fresh && capacity.read?.fits === false },
    {
      id: 'supply', label: 'Supply', value: judged === 0 ? '—' : risk.length ? risk.join(' · ') : low ? `${low} Low` : 'All OK',
      hint: risk.length && low ? `${low} Low` : '', alert: risk.length > 0,
    },
  ]
}

/* ── the Why panel ────────────────────────────────────────────────────────────────────────────── */

/** "Why 96 · GALE-JKT-GRY-M". */
export const whyTitle = (row: Pick<QtyRow, 'units' | 'sku'>): string => `Why ${n0(row.units)} · ${row.sku}`

/**
 * The waterfall (F50 "Why 96"): forecast × days (out-of-stock days left out), + season, × FBA share, − at Amazon,
 * − on the way, − open plans, = Need, then the whole cases we send. The basis is the server's (FB-8); without one the
 * speed starts it. Draw with the DS Waterfall, good = 'none'.
 */
export function whySteps(row: FbaSkuRow, n: SkuNeed, settings: FbaSendSettings, line: FbaSendLine | undefined, now: number): WaterfallStep[] {
  const days = fbaTargetDays(settings)
  const b = row.basis
  const steps: WaterfallStep[] = []
  if (b && b.method !== 'FORECAST') {
    const base = Math.round(b.trailingDaily * days)
    const oos = b.oosDaysCorrected > 0 ? ` (${b.oosDaysCorrected} out-of-stock day${b.oosDaysCorrected === 1 ? '' : 's'} left out)` : ''
    steps.push({ id: 'forecast', kind: 'start', label: `Forecast · ${days} d × ${n1(b.trailingDaily)} a day${oos}`, amount: base, tone: 'info' })
    const seasoned = Math.round(b.dailyDemand * days)
    if (b.seasonFactor !== 1) {
      steps.push({ id: 'season', kind: 'step', label: `+ Season · ${MONTHS[new Date(now).getUTCMonth()]} × ${b.seasonFactor.toFixed(2)}`, amount: seasoned - base })
    }
    if (b.fbaShare < 1) steps.push({ id: 'share', kind: 'step', label: `× FBA share of sales ${Math.round(b.fbaShare * 100)} % (the rest sells from own stock)`, amount: n.gross - seasoned })
    else if (n.gross !== seasoned) steps.push({ id: 'round', kind: 'step', label: 'Rounded up', amount: n.gross - seasoned })
  } else if (b) {
    const all = Math.round(b.dailyDemand * days)
    steps.push({ id: 'forecast', kind: 'start', label: `Forecast · ${days} d × ${n1(b.dailyDemand)} a day`, amount: all, tone: 'info' })
    if (b.fbaShare < 1) steps.push({ id: 'share', kind: 'step', label: `× FBA share of sales ${Math.round(b.fbaShare * 100)} % (the rest sells from own stock)`, amount: n.gross - all })
    else if (n.gross !== all) steps.push({ id: 'round', kind: 'step', label: 'Rounded up', amount: n.gross - all })
  } else {
    steps.push({ id: 'forecast', kind: 'start', label: `Speed · ${days} d × ${n1(row.speed)} a day`, amount: n.gross, tone: 'info' })
  }
  steps.push({ id: 'fba', kind: 'step', label: '− At Amazon now', amount: row.fbaAvailable ? -row.fbaAvailable : 0 })
  steps.push({ id: 'transit', kind: 'step', label: '− On the way to Amazon', amount: row.fbaInTransit ? -row.fbaInTransit : 0 })
  steps.push({ id: 'plans', kind: 'step', label: '− In open plans', amount: n.others ? -n.others : 0 })
  const running = n.gross - row.fbaAvailable - row.fbaInTransit - n.others
  if (n.need !== running) steps.push({ id: 'floor', kind: 'step', label: 'Never below 0', amount: n.need - running })
  steps.push({ id: 'need', kind: 'total', label: '= Need', amount: n.need, tone: 'info' })
  const units = line ? lineUnits(line) : 0
  const way = units > n.need ? ' (round up)' : units < n.need ? ' (round down)' : ''
  const pack = cartonsWords(line)
  steps.push({ id: 'send', kind: 'start', label: pack === '—' ? '= Send' : `${line && line.looseUnits > 0 ? 'Cases' : 'Whole cases'} · ${pack}${way}`, amount: units, tone: 'good' })
  return steps
}

export interface CapLine { id: string; title: string; text: string; capping: boolean | null }

/** The Capacity cap: the send's m³ per storage type of what was left before it. */
function capacityCap(capacity: FbaPlanCapacity | null | undefined, fresh: boolean): CapLine {
  const line = (text: string, capping: boolean | null): CapLine => ({ id: 'capacity', title: 'Capacity', text, capping })
  if (!capacity || capacity.fits === null) return line(capacityNotes(capacity).join(' ') || `${capacity?.words ?? ''}`, null)
  if (!fresh) return line(QTY_COPY.capacitySaving, null)
  const parts = capacity.types.filter((t) => !!t.needM3 && t.leftM3 !== null).map((t) => `${STORAGE_WORDS[t.type] ?? t.type} ${m3Send(t.needM3!)} m³ of the ${m3(t.leftM3!)} m³ left this month`)
  return line([...(parts.length ? parts : [capacity.words]), capacity.fits ? 'not capping' : 'does not fit'].join(' · '), !capacity.fits)
}

/** "96 of 120 · not capping": the business limit of Auto. A person may send more; Auto then leaves it to a person. */
function skuCap(limit: number | null | undefined, units: number): CapLine {
  const line = (text: string, capping: boolean | null): CapLine => ({ id: 'sku', title: 'Max a SKU', text, capping })
  if (limit === null || limit === undefined) return line('The limit could not be read.', null)
  return line(`${n0(units)} of ${n0(limit)} · ${units > limit ? 'over: Auto leaves it to a person' : 'not capping'}`, units > limit)
}

export interface SendCaps { capacity: FbaPlanCapacity | null | undefined; fresh: boolean; skuUnitsLimit: number | null | undefined }

/** The Caps list: the own stock floor, this month's capacity and the limit a SKU (the server's numbers). */
export function capLines(row: FbaSkuRow, n: SkuNeed, settings: FbaSendSettings, from: string, units: number, caps: SendCaps): CapLine[] {
  const capping = units >= n.free && n.need > n.free
  // The units other drafts send from here are named, so "has 15" never reads as 0.
  return [
    {
      id: 'floor', title: 'Own stock floor', capping,
      text: `${from} has ${n0(row.fromAvailable ?? 0)}${n.inDrafts ? `, ${n0(n.inDrafts)} in other drafts` : ''}, keeps ${n0(row.keepBack)} (${settings.keepBackDays} d of own sales) → ${n0(n.free)} free · ${capping ? 'capping' : 'not capping'}`,
    },
    capacityCap(caps.capacity, caps.fresh),
    skuCap(caps.skuUnitsLimit, units),
  ]
}

const ago = (iso: string, now: number): string => {
  const h = Math.max(0, Math.round((now - Date.parse(iso)) / 3_600_000))
  return h < 1 ? 'less than 1 h ago' : h < 48 ? `${h} h ago` : `${Math.round(h / 24)} d ago`
}

/** "80 units (Restock report IT, read 2 h ago). Shown beside ours; it never sets the number." */
export function adviceWords(row: Pick<FbaSkuRow, 'amazonSays'>, now: number): string {
  const a = row.amazonSays
  if (!a || a.qty === null) return 'No fresh Restock report row for this SKU. Ours never waits for it.'
  const read = Number.isFinite(Date.parse(a.asOf)) ? `, read ${ago(a.asOf, now)}` : ''
  return `${plural(a.qty, 'unit')} (Restock report ${a.market}${read}). Shown beside ours; it never sets the number.`
}

/** Where the speed came from, in the server's own sentence. */
export const forecastWords = (row: Pick<FbaSkuRow, 'basis'>): string | null => (row.basis ? `${row.basis.words}.` : null)

/* ── the change banner ────────────────────────────────────────────────────────────────────────── */

export interface QtyChange { productId: string; sku: string; from: number; to: number; prev: FbaSendLine }

/** "You changed GALE-JKT-BLK-L from 52 to 72" · "Rounded to whole cases (3 × 24). Caps checked again: still inside." */
export function changeWords(c: QtyChange, line: FbaSendLine | undefined, row: QtyRow | undefined, skuUnitsLimit?: number | null): { title: string; text: string } {
  const pack = cartonsWords(line)
  const over = typeof skuUnitsLimit === 'number' && c.to > skuUnitsLimit ? `over ${n0(skuUnitsLimit)} a SKU (Auto leaves it to a person)` : null
  const caps = over ? `Caps checked again: ${over}.` : row?.cap ? `Caps checked again: ${row.cap.toLowerCase()}.` : 'Caps checked again: still inside.'
  return {
    title: `You changed ${c.sku} from ${n0(c.from)} to ${n0(c.to)}`,
    text: `${pack === '—' ? 'Nothing of it goes.' : `Rounded to whole cases (${pack}).`} ${caps}`,
  }
}

/* ── the header line ──────────────────────────────────────────────────────────────────────────── */

const hhmm = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone }).format(Date.parse(iso))

/** "Forecast read 02:00 · FBA stock read 01:40" (the oldest forecast the rows used; the last Amazon FBA stock read). */
export function readAgesWords(rows: readonly FbaSkuRow[], fbaStockAt: string | null, timeZone = 'Europe/Rome'): string {
  const forecasts = rows.map((r) => r.basis?.forecastAt).filter((x): x is string => !!x && Number.isFinite(Date.parse(x))).sort()
  // A part that is not read says so (never hidden): no forecast for these SKUs, or no Amazon FBA stock read yet.
  return [
    forecasts[0] ? `Forecast read ${hhmm(forecasts[0], timeZone)}` : 'No forecast for these SKUs yet',
    fbaStockAt && Number.isFinite(Date.parse(fbaStockAt)) ? `FBA stock read ${hhmm(fbaStockAt, timeZone)}` : 'FBA stock not read yet',
  ].join(' · ')
}

/** GET /api/fulfillment/replenishment/fba for this draft's From and market. */
export const factsUrl = (from: string, market: string): string =>
  `/api/fulfillment/replenishment/fba?from=${encodeURIComponent(from)}&market=${encodeURIComponent(market)}`
