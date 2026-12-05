import type { Department } from '../../../../../lib/department/model'
import type { DeptLook } from '../../routing/route/model'
import { rateInUse, type DeptRate } from '../rates/model'
import type { LeathersView } from '../../api'
import { overheadWordsOf, type OverheadFacts, type Words } from './model'

/**
 * owr-s4-14c (look round 2 SP-13, SP-15; prototype js/cost.js:61 the Work lines `flag t-<tone>`, :89-90 the rates card's answer, :100 the
 * leathers' reference) — the Cost tab's route facts, pure: each step's department (a LABOUR line of the live cost names its routing step:
 * `sourceRecordType` RoutingOperation, `sourceRecordId` its id; the revision's routing says that step's department), the reference
 * leather of the rates window, and the rates card's one sentence (the cost of one minute on THIS route, the efficiency, the overhead).
 * No React, no API.
 */

/** A routing step as the record reads it (RoutingView.steps): its id and its department (null: done outside, or none of that number). */
export interface RouteStepRef {
  readonly id: string
  readonly department: { readonly id: string; readonly number: number } | null
}

/** Each routing step's department, by the step's id: the department of its id, else of its number; a step with none is left out. */
export function stepDepartmentsOf(steps: readonly RouteStepRef[], looks: readonly DeptLook[]): ReadonlyMap<string, Department> {
  const map = new Map<string, Department>()
  for (const step of steps) {
    if (!step.department) continue
    const look = looks.find((entry) => entry.id === step.department!.id) ?? looks.find((entry) => entry.dept.no === step.department!.number)
    if (look) map.set(step.id, look.dept)
  }
  return map
}

/** The department of a line of the live cost: a LABOUR line costed by its routing step; null: another line (a piece rate, a material …). */
export function lineDepartmentOf(line: { readonly category: string; readonly sourceRecordType: string | null; readonly sourceRecordId: string | null }, steps: ReadonlyMap<string, Department>): Department | null {
  if (line.category !== 'LABOUR' || line.sourceRecordType !== 'RoutingOperation' || !line.sourceRecordId) return null
  return steps.get(line.sourceRecordId) ?? null
}

/**
 * owr-s4-15c (look round 3 SP-15 c; prototype js/cost.js:61 `W.map(…)`, W = the route's steps in their order): the Work lines in the
 * route's order — a LABOUR line costed by its routing step takes its step's place in the route; a line of no step (a piece rate) after
 * them, each group in the order it came (was: by amount, the biggest first).
 */
export function inRouteOrder<Line extends { readonly sourceRecordType: string | null; readonly sourceRecordId: string | null }>(lines: readonly Line[], stepIds: readonly string[]): Line[] {
  const at = new Map(stepIds.map((stepId, index) => [stepId, index]))
  const place = (line: Line): number => (line.sourceRecordType === 'RoutingOperation' && line.sourceRecordId !== null ? (at.get(line.sourceRecordId) ?? stepIds.length) : stepIds.length)
  return lines
    .map((line, index) => ({ line, index }))
    .sort((a, b) => place(a.line) - place(b.line) || a.index - b.index)
    .map((entry) => entry.line)
}

/** owr-s4-20b: the reference leather of the rates window — its material (null: not known here, the window finds it by name) and name. */
export interface ReferenceLeather {
  readonly itemId: string | null
  readonly name: string
}

/**
 * The reference leather of the rates window (owr-s4-6 C10, S4 lead answer 5: the product's main leather, 0 %). owr-s4-20b (look round 4
 * SP-13 a, bug; prototype js/cost.js:98 `ref`, :109 "<leather> against <ref>"): THE main material by the ONE rule of owr-s4-15b — the
 * leathers read's `mainMaterial` (factory-domain product/sheet/paper mainMaterialNamesOf: the product's leathers, else the main line's
 * material, else the leather lines), the one the Overview, the sheet, the release gate and the Tech pack read — its first name. Was a
 * second rule (the cost in each leather's `main`, else a main line of kind LEATHER) that missed JKT-01 and JKT-02 (their leather line is
 * not marked main), so the window said "no main leather yet" while their Materials tabs showed it pressed.
 * Its material: the leather row of that name (rule 1), else the material list's line of that name (rules 2, 3) — a line of another kind
 * is no leather (null: the product has no main leather); not on the list read here: the window finds the leather by its name.
 * undefined: the leathers read is not there (yet) — nothing is said; null: no main leather.
 */
export function referenceLeatherOf(leathers: Pick<LeathersView, 'mainMaterial' | 'leathers'> | null | undefined, lines: readonly { readonly item: { readonly id: string; readonly name: string; readonly kind: string } }[]): ReferenceLeather | null | undefined {
  if (!leathers) return undefined
  const name = leathers.mainMaterial.map((entry) => entry.trim()).find((entry) => entry !== '')
  if (!name) return null
  const row = leathers.leathers.find((entry) => entry.name.trim() === name)
  if (row) return { itemId: row.itemId, name }
  const line = lines.find((entry) => entry.item.name.trim() === name)
  if (line) return line.item.kind === 'LEATHER' ? { itemId: line.item.id, name } : null
  return { itemId: null, name }
}

/**
 * "The factory's rates" card's ONE sentence (prototype cost.js:90): "One minute costs **€ 0.04 to € 0.08** on this route · efficiency
 * **70 %** · overhead **60 %** on the work." — the cost of one minute of the route's departments (each its own rate, else its kind's),
 * their planned efficiency (one, or the lowest and the highest), the overhead. Words of `products-cost` (`ratesCard.*`); `money` writes
 * an amount. Null: nothing to say (no route step with a department).
 * owr-s4-15c (look round 3 SP-15 b): the overhead is the one the live cost counts (now/model overheadOf — the SAME read as the sheet's
 * Overhead line), never the costing settings' percent alone (it said "no overhead" while an overhead rule charged 25 %). `undefined`:
 * the live cost is not read — the sentence says nothing of the overhead (never a made-up figure); null: no overhead line.
 */
export function routeRatesWordsOf(input: { readonly routeDepartments: readonly string[]; readonly rows: readonly DeptRate[]; readonly overhead?: OverheadFacts | null }, money: (amount: string) => string): Words[] | null {
  const ids = new Set(input.routeDepartments)
  if (ids.size === 0) return null
  const rates = input.rows.filter((row) => ids.has(row.departmentId)).map(rateInUse)
  const cpms = rates.flatMap((rate) => (rate && rate.costPerMinute !== undefined ? [Number(rate.costPerMinute)] : []))
  // owr-b-82 (money wall): an efficiency not in the reader's role is left out of the sentence (never NaN, never 100).
  const effs = rates.flatMap((rate) => (rate && rate.plannedEfficiencyPct !== undefined ? [Number(rate.plannedEfficiencyPct)] : []))
  const words: Words[] = []
  if (cpms.length === 0) words.push({ key: 'ratesCard.cpmNone' })
  else {
    const low = Math.min(...cpms)
    const high = Math.max(...cpms)
    words.push(low === high ? { key: 'ratesCard.cpmOne', params: { amount: money(String(low)) } } : { key: 'ratesCard.cpmRange', params: { low: money(String(low)), high: money(String(high)) } })
  }
  if (effs.length > 0) {
    const low = Math.min(...effs)
    const high = Math.max(...effs)
    words.push(low === high ? { key: 'ratesCard.eff', params: { pct: low } } : { key: 'ratesCard.effRange', params: { low, high } })
  }
  if (input.overhead !== undefined) words.push(overheadWordsOf(input.overhead, 'card', money))
  return words
}
