import { businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import type { Department } from '../../../../../lib/department/model'
import type { DeptLook } from '../../routing/route/model'
import type { Words } from '../now/model'
import type { CostingSettings, CreateRate, RateRow, SaveSettings, SettingsRow } from './api'

/**
 * owb-pd5b step 5.4 (S4; design plan § 5zh; prototype cost.js costRates, crFields, crLim, costModal, costRatesSave) — the factory's rates,
 * ONE window for every product, its pure side: the cost of one minute in each department (the department's own rate wins over its
 * kind's), the planned efficiency (owb-pd-lm6: ONE for the whole factory, as the prototype), the overhead in force, and the company
 * switch "One person may keep a cost" (only for the person who may change the costing settings: costing.rates.manage; owr-s4-6 C8: its
 * door is Products › Settings › Costing now, the same write). owr-s4-6 C10: each leather's "% more than <reference>", read only. What
 * is sent: only what changed. No React, no API.
 */

export const RATES_RIGHT = 'costing.rates.manage'

/** The fields change (and the switch shows) only for the person who may change the costing settings today. */
export const mayChangeRates = (can: (permission: string) => boolean): boolean => can(RATES_RIGHT)

export interface DeptRate {
  readonly departmentId: string
  readonly dept: Department
  readonly kind: string | null
  /** The department's own rate in force. */
  readonly own: RateRow | null
  /** Its kind's rate in force (the fallback). */
  readonly kindRate: RateRow | null
  /** Which one the cost sheet uses today. */
  readonly from: 'DEPARTMENT' | 'KIND' | 'NONE'
}

const inForce = (rate: RateRow) => rate.inForce && rate.status === 'ACTIVE'
/** Of two rates in force for the same thing, the company's own wins over the tenant-wide one. */
const best = (rates: readonly RateRow[]): RateRow | null => rates.find((rate) => rate.companyId !== null) ?? rates[0] ?? null

/** One row per open department, in the factory's order: its own rate, its kind's, and which one counts. */
export function deptRatesOf(looks: readonly DeptLook[], rates: readonly RateRow[]): DeptRate[] {
  return looks
    .filter((look) => !look.closed)
    .map((look): DeptRate => {
      const own = best(rates.filter((rate) => inForce(rate) && rate.departmentId === look.id))
      const kindRate = look.kind ? best(rates.filter((rate) => inForce(rate) && !rate.departmentId && rate.workCentreKind === look.kind)) : null
      return { departmentId: look.id, dept: look.dept, kind: look.kind, own, kindRate, from: own ? 'DEPARTMENT' : kindRate ? 'KIND' : 'NONE' }
    })
}

/**
 * owb-pd-lm6 (LOOK MATCH, prototype costModal): what the window holds — ONE € field per department (it opens with the cost of one
 * minute the department counts with today), ONE planned efficiency for the whole factory (it opens with the one every department
 * has; '' when they differ: each keeps its own until a number is typed), the overhead, the switch and its reason.
 */
export interface RatesDraft {
  readonly cpm: Readonly<Record<string, string>>
  readonly eff: string
  readonly overhead: string
  readonly oneKeeper: boolean
  readonly reason: string
}

const DECIMAL = /^\d{1,6}(?:\.\d{1,6})?$/
const norm = (text: string): string => text.trim().replace(',', '.')
export const CPM_MAX = 5
export const EFF_MIN = 20
export const EFF_MAX = 100
export const OVERHEAD_MAX = 300

/** The rate a department counts with today: its own, else its kind's (null: none). */
export const rateInUse = (row: DeptRate): RateRow | null => row.own ?? row.kindRate

/** A saved figure as the field shows it ("0.0800" → "0.08"); '' when unknown. */
const shown = (value: string | null | undefined): string => (value === null || value === undefined || value === '' ? '' : String(Number(value)))

/**
 * The planned efficiency today. The server keeps it on each rate (a department's or its kind's), the prototype has ONE for the whole
 * factory: one number when every department with a rate counts with the same, else the lowest and the highest.
 */
export function effToday(rows: readonly DeptRate[]): { readonly same: string | null; readonly low: number | null; readonly high: number | null } {
  // owr-b-82: an efficiency not in the reader's role is no number (never NaN, never 100).
  const values = rows.map(rateInUse).flatMap((rate) => (rate && rate.plannedEfficiencyPct !== undefined ? [Number(rate.plannedEfficiencyPct)] : []))
  if (values.length === 0) return { same: null, low: null, high: null }
  const low = Math.min(...values)
  const high = Math.max(...values)
  return { same: low === high ? String(low) : null, low, high }
}

/**
 * owr-b-82 (money wall): the planned efficiency divides the cost per minute — cost information the server leaves out for a reader without
 * the cost grain. True: a department counts with a rate whose efficiency is not in this reader's role (the window then shows no
 * efficiency and writes no rate: neither its cost per minute nor its efficiency is known to this reader).
 */
export const effHiddenOf = (rows: readonly DeptRate[]): boolean => rows.some((row) => {
  const rate = rateInUse(row)
  return rate !== null && rate.plannedEfficiencyPct === undefined
})

/** The overhead row in force (the company's own, else the tenant-wide one), and the company's switch (its OWN row only: none → off). */
export function settingsInForce(settings: CostingSettings): { readonly row: SettingsRow | null; readonly oneKeeper: boolean } {
  const rows = [settings.settings.company, settings.settings.tenant]
  const row = rows.find((entry) => entry !== null && entry.id === settings.settings.inForce) ?? null
  const oneKeeper = settings.settings.company?.oneKeeperAllowed ?? false
  return { row, oneKeeper }
}

/**
 * owr-b-81 (money wall): the overhead percent is cost information — the server leaves it out for a reader without the cost grain. True:
 * a row is in force and its percent is not in this reader's role (the window then shows no overhead and sends none; never "0 %", never
 * "no overhead").
 */
export function overheadHiddenOf(settings: CostingSettings): boolean {
  const { row } = settingsInForce(settings)
  return row !== null && row.overheadPct === undefined
}

/**
 * owr-b-81: the switch's write sends the company's own overhead back as it is; without the cost grain that percent is not known, so the
 * switch cannot be saved honestly (a company row that follows the whole factory's overhead sends 0 and stays savable).
 */
export const keeperBlindOf = (settings: CostingSettings): boolean => {
  const own = settings.settings.company
  return own !== null && own.overheadFromTenant !== true && own.overheadPct === undefined
}

/** The draft the window opens with: each department's cost of one minute today, the efficiency, the overhead and the switch as they are. */
export function draftOf(settings: CostingSettings, rows: readonly DeptRate[] = []): RatesDraft {
  const { row, oneKeeper } = settingsInForce(settings)
  const cpm: Record<string, string> = {}
  for (const entry of rows) cpm[entry.departmentId] = shown(rateInUse(entry)?.costPerMinute)
  // owr-b-81: an overhead not in the reader's role opens empty (never "NaN", never 0).
  return { cpm, eff: effToday(rows).same ?? '', overhead: shown(row?.overheadPct), oneKeeper, reason: '' }
}

/** Every field the window refuses, in words (the field's own; the cursor goes to the first). The prototype's limits (crLim). */
export function draftProblems(rows: readonly DeptRate[], draft: RatesDraft): Readonly<Record<string, Words>> {
  const problems: Record<string, Words> = {}
  for (const row of rows) {
    const cpm = norm(draft.cpm[row.departmentId] ?? '')
    // Empty: allowed only for a department with no rate known yet (it stays without one).
    if (cpm === '' ? rateInUse(row)?.costPerMinute != null : !DECIMAL.test(cpm) || Number(cpm) <= 0 || Number(cpm) > CPM_MAX) problems[`cpm.${row.departmentId}`] = { key: 'rates.bad.cpm', params: { max: CPM_MAX } }
  }
  const eff = norm(draft.eff)
  // Empty: allowed only while the departments differ (each keeps its own).
  if (eff === '' ? effToday(rows).same !== null : !DECIMAL.test(eff) || Number(eff) < EFF_MIN || Number(eff) > EFF_MAX) problems.eff = { key: 'rates.bad.eff', params: { min: EFF_MIN, max: EFF_MAX } }
  const overhead = norm(draft.overhead)
  if (overhead !== '' && (!DECIMAL.test(overhead) || Number(overhead) > OVERHEAD_MAX)) problems.overhead = { key: 'rates.bad.overhead', params: { max: OVERHEAD_MAX } }
  // owr-s4-6 (C8): no reason here — the window holds no switch now (Products › Settings › Costing does; keeperHeldOf).
  return problems
}

/**
 * FR-13 (fix round 2026-12-21, R4 F5 — money): the first day of a new rate is TODAY on the factory's business clock (Europe/Rome, as the
 * API's own "in force" day, costing/rates.ts `today()`), never the UTC day: between 00:00 and 01:00 Rome (02:00 in summer) the UTC day is
 * still yesterday, and a rate typed then started a day early (and could clash with yesterday's rate: "day taken").
 */
export const rateDayOf = (now: Date = new Date()): BusinessDate => businessDate(now)

export type RateWrite = { readonly kind: 'create'; readonly body: CreateRate } | { readonly kind: 'update'; readonly rate: RateRow; readonly body: { costPerMinute: string; plannedEfficiencyPct: string } } | { readonly kind: 'settings'; readonly body: SaveSettings }

/** The switch is a company's (owb-pd8b, pd3 as landed): without a company (the whole factory) it is not shown and never sent. */
export const keeperShown = (companyId: string | null): boolean => companyId !== null

/**
 * What Save sends — only what changed. A department whose cost of one minute or efficiency changed: its own rate is corrected (PATCH,
 * its version); one that follows its kind (or has none) gets its own rate from today (POST with `departmentId`). The factory's ONE
 * efficiency goes on the rate of every department (the server keeps it per rate: the nearest honest thing to the prototype's one
 * number). The overhead goes on the row in force (none: the company's own, made with it).
 * owb-pd8b (pd3 as landed): the switch goes on the COMPANY's own row, with its reason — in the overhead's write when that row is the
 * company's own, else in a write of its own: the company's row as it is (its version; one that follows the whole factory's overhead
 * keeps following it, with 0), or, none yet, a new row that follows the whole factory's overhead (`overheadFromTenant: true`, 0) —
 * so keeping the switch never changes the overhead.
 */
export function writesOf(rows: readonly DeptRate[], draft: RatesDraft, settings: CostingSettings, companyId: string | null, today: string): RateWrite[] {
  const writes: RateWrite[] = []
  // owr-b-82: an efficiency not in the reader's role is never written over blind (nor 100 in its place) — no rate write at all.
  for (const row of effHiddenOf(rows) ? [] : rows) {
    const inUse = rateInUse(row)
    const cpm = norm(draft.cpm[row.departmentId] ?? '') || inUse?.costPerMinute || ''
    const eff = norm(draft.eff) || inUse?.plannedEfficiencyPct || '100'
    if (!cpm) continue
    const same = inUse !== null && inUse.costPerMinute !== undefined && Number(cpm) === Number(inUse.costPerMinute) && Number(eff) === Number(inUse.plannedEfficiencyPct)
    if (same) continue
    if (row.own) writes.push({ kind: 'update', rate: row.own, body: { costPerMinute: cpm, plannedEfficiencyPct: eff } })
    else if (row.kind) writes.push({ kind: 'create', body: { companyId, workCentreKind: row.kind, departmentId: row.departmentId, costPerMinute: cpm, plannedEfficiencyPct: eff, validFrom: today } })
  }
  const { row, oneKeeper } = settingsInForce(settings)
  const own = settings.settings.company
  const overhead = norm(draft.overhead)
  // owr-b-81: an overhead not in the reader's role is never written over blind.
  const overheadChanged = overhead !== '' && !overheadHiddenOf(settings) && (row === null || Number(overhead) !== Number(row.overheadPct))
  const keeperChanged = keeperShown(companyId) && draft.oneKeeper !== oneKeeper
  const keeper = keeperChanged ? { oneKeeperAllowed: draft.oneKeeper, reason: draft.reason.trim() } : {}
  // The overhead's write lands on the company's own row: when it is the row in force, or when none is (a new company row).
  const overheadOnOwn = overheadChanged && companyId !== null && (row === null || (own !== null && row.id === own.id))
  if (overheadChanged) {
    writes.push({ kind: 'settings', body: { companyId: row ? row.companyId : companyId, overheadPct: overhead, ...(row ? { version: row.version } : {}), ...(overheadOnOwn ? keeper : {}) } })
  }
  // owr-b-81: the company's own overhead not in the reader's role cannot be sent back as it is — no write (keeperHeldOf says why).
  const ownOverhead = own === null || own.overheadFromTenant ? '0' : own.overheadPct
  if (keeperChanged && !overheadOnOwn && companyId !== null && ownOverhead !== undefined) {
    writes.push({
      kind: 'settings',
      body: own
        ? { companyId, overheadPct: ownOverhead, ...(own.overheadFromTenant ? { overheadFromTenant: true } : {}), version: own.version, ...keeper }
        : { companyId, overheadPct: '0', overheadFromTenant: true, ...keeper },
    })
  }
  return writes
}

/**
 * owr-s4-14c (look round 2 SP-13; prototype js/cost.js:110 a solid "Save the rates", :131 `sayBad`, :133): ONLY a write running holds
 * Save — the button stays solid; what a press does is `ratesPressOf`'s. (Was: a refused field or nothing changed held it, faded.)
 */
export function ratesHeldOf(_problems: Readonly<Record<string, Words>>, _writes: readonly RateWrite[], busy: boolean): Words | null {
  return busy ? { key: 'rates.held.busy' } : null
}

/**
 * What a press of "Save the rates" does (prototype js/cost.js costRatesSave): a refused field → it says why (the first field's words;
 * "Nothing is saved yet") and saves nothing · nothing changed → the window closes with "No rate changed. The rates stay as they are."
 * · else → it saves what changed.
 */
export function ratesPressOf(problems: Readonly<Record<string, Words>>, writes: readonly RateWrite[]): { readonly kind: 'refused'; readonly words: Words } | { readonly kind: 'same' } | { readonly kind: 'save' } {
  const first = Object.values(problems)[0]
  if (first) return { kind: 'refused', words: first }
  if (writes.length === 0) return { kind: 'same' }
  return { kind: 'save' }
}

// ---- owr-s4-6 (C8): the switch from Products › Settings › Costing — the same settings write as the window's ----------------------

/**
 * What the settings card's switch sends: the window's own rule (writesOf) with nothing else typed — the company's own row with the
 * switch and its reason, the overhead as it is (a row that follows the whole factory's overhead keeps following it). Empty: nothing
 * changed, or no company (the switch is a company's).
 */
export function keeperWrites(settings: CostingSettings, companyId: string | null, on: boolean, reason: string): RateWrite[] {
  return writesOf([], { cpm: {}, eff: '', overhead: '', oneKeeper: on, reason }, settings, companyId, '')
}

/** Why the switch's Save waits (a key of `products-settings`), or null: it saves. */
export function keeperHeldOf(settings: CostingSettings, on: boolean, reason: string, busy: boolean): string | null {
  if (busy) return 'costing.keeper.held.busy'
  if (on === settingsInForce(settings).oneKeeper) return 'costing.keeper.held.same'
  // owr-b-81: the write must send the company's own overhead back, and its percent is not in this reader's role.
  if (keeperBlindOf(settings)) return 'costing.keeper.held.hidden'
  if (!reason.trim()) return 'costing.keeper.held.reason'
  return null
}

// ---- owr-s4-6 (C10; prototype cost.js:100, 109): "<leather>, % more than <reference>", read only ------------------------------------

const SCALE = 6
/** A decimal string as a whole number of millionths (exact, never a float); null: not a plain decimal. */
function millionths(text: string): bigint | null {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text.trim())
  if (!match) return null
  return BigInt(match[1]!) * 10n ** BigInt(SCALE) + BigInt((match[2] ?? '').slice(0, SCALE).padEnd(SCALE, '0'))
}

/** (price ÷ reference − 1) × 100, rounded half away from zero to a whole percent, worked out exactly; null: a price is not known. */
export function percentMore(price: string | null | undefined, reference: string | null | undefined): number | null {
  const a = price ? millionths(price) : null
  const b = reference ? millionths(reference) : null
  if (a === null || b === null || b === 0n) return null
  const times = (a - b) * 100n
  const whole = times / b
  const rest = times % b
  const away = (rest < 0n ? -rest : rest) * 2n >= b ? (times < 0n ? -1n : 1n) : 0n
  return Number(whole + away)
}

export interface LeatherPercent {
  readonly id: string
  readonly name: string
  /** Whole percent more (negative: less) than the reference; null: a price is not known. */
  readonly pct: number | null
}

/**
 * Every leather against the reference — the product's main leather (S4 lead answer 5: it is 0 %), from the leathers' own prices per
 * unit (the material's standard cost, the cost grain). Without a reference (Products › Settings: no product) the rows carry no %.
 * owr-s4-20b (look round 4 SP-13 a): the reference is the ONE main-material rule's leather (now/route-lines referenceLeatherOf): its
 * row by its material, else by its name (the rule says names); a reference that is not on the window's list keeps its name (the label
 * "<leather>, % more than <reference>") and the % is not known ("No price yet") — never "no main leather" for a product that has one.
 */
export function leatherPercentsOf(leathers: readonly { readonly id: string; readonly name: string; readonly standardCost?: string | null }[], reference: { readonly itemId: string | null; readonly name: string } | null | undefined): { readonly reference: string | null; readonly rows: readonly LeatherPercent[] } {
  const own = reference ? (leathers.find((leather) => reference.itemId !== null && leather.id === reference.itemId) ?? leathers.find((leather) => leather.name.trim() === reference.name.trim()) ?? null) : null
  const rows = leathers.filter((leather) => leather !== own).map((leather) => ({ id: leather.id, name: leather.name, pct: own ? percentMore(leather.standardCost, own.standardCost) : null }))
  return { reference: own?.name ?? reference?.name ?? null, rows }
}
