import type { Department } from '../../../../../lib/department/model'
import type { DeptLook } from '../../routing/route/model'
import { rateInUse, settingsInForce, type DeptRate } from '../rates/model'
import type { CostingSettings } from '../rates/api'
import type { LeatherCosts } from './api'
import type { Words } from './model'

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
 * The reference leather of the rates window (owr-s4-6 C10, S4 lead answer 5): the product's main leather as the cost in each leather
 * names it (`main`), else the main line of the material list when it is a leather (the record's read), else none.
 */
export function referenceLeatherOf(costs: LeatherCosts | null, mainLineLeather: string | null): string | null {
  return costs?.leathers.find((row) => row.main && row.itemId)?.itemId ?? mainLineLeather
}

/**
 * "The factory's rates" card's ONE sentence (prototype cost.js:90): "One minute costs **€ 0.04 to € 0.08** on this route · efficiency
 * **70 %** · overhead **60 %** on the materials and the work." — the cost of one minute of the route's departments (each its own rate,
 * else its kind's), their planned efficiency (one, or the lowest and the highest), the overhead in force. Words of `products-cost`
 * (`ratesCard.*`); `money` writes an amount. Null: nothing to say (no route step with a department).
 */
export function routeRatesWordsOf(input: { readonly routeDepartments: readonly string[]; readonly rows: readonly DeptRate[]; readonly settings: CostingSettings | null }, money: (amount: string) => string): Words[] | null {
  const ids = new Set(input.routeDepartments)
  if (ids.size === 0) return null
  const rates = input.rows.filter((row) => ids.has(row.departmentId)).map(rateInUse)
  const cpms = rates.flatMap((rate) => (rate && rate.costPerMinute !== undefined ? [Number(rate.costPerMinute)] : []))
  const effs = rates.flatMap((rate) => (rate ? [Number(rate.plannedEfficiencyPct)] : []))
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
  const row = input.settings ? settingsInForce(input.settings).row : null
  words.push(row && Number(row.overheadPct) > 0 ? { key: 'ratesCard.overhead', params: { pct: Number(row.overheadPct) } } : { key: 'ratesCard.noOverhead' })
  return words
}
