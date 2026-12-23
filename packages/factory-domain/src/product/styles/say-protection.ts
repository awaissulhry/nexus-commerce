import type { CheckResult } from '../../core/overrides'
import { protectionCheck, PROTECTION_GOES } from './protection'
import type { PpeCategory } from './rules'

/**
 * "Does it protect the rider?", said for one product or for many in one press. Yes: it stays kept as category II, and its standard, class
 * and certificate are asked where they are needed. No: it is not protective. Once a piece of it was ordered, made or sold, "no" is a
 * declaration (./protection): the right for the declarations of conformity, and a reason that is kept.
 */

/** Products of one press at most. */
export const SAY_PROTECTION_MAX = 200

export interface SayRow {
  readonly id: string
  readonly name: string
  readonly ppeCategory: PpeCategory
  readonly protectionSaid: boolean
  /** Not archived. */
  readonly open: boolean
  /** This person may edit it. */
  readonly mayEdit: boolean
  /** This person holds the right for the declarations of its company. */
  readonly mayDeclare: boolean
  /** A piece of it was ordered, made or sold. */
  readonly outThere: boolean
}

/** Why a product keeps waiting: somebody said it already · it is archived · this person may not edit it · a piece is out there, and this person keeps no declarations. */
export const SAY_LEFT = ['SAID', 'ARCHIVED', 'EDIT', 'DECLARATIONS'] as const
export type SayLeft = (typeof SAY_LEFT)[number]

export interface SayPlan<Row extends SayRow> {
  readonly say: readonly Row[]
  readonly left: readonly { readonly row: Row; readonly because: SayLeft }[]
  /** What waits for a reason, or what stops all of it. */
  readonly check: CheckResult | null
}

const NAMED = 3
const listed = (names: readonly string[], more: (count: number) => string): string => (names.length <= NAMED ? names.join(', ') : `${names.slice(0, NAMED).join(', ')} ${more(names.length - NAMED)}`)

function outThereCheck(names: readonly string[]): CheckResult {
  const en = `Pieces are ordered, made or sold already: ${listed(names, (count) => `and ${count} more`)}. From now on none of them counts as protective: not in a return, not in the warehouse, not after an accident. Write how you know it.`
  const it = `Ci sono già capi ordinati, fatti o venduti: ${listed(names, (count) => `e altri ${count}`)}. Da ora nessuno di loro vale come protettivo: né in un reso, né in magazzino, né dopo un incidente. Scrivi come lo sai.`
  return { code: PROTECTION_GOES, words: en, said: { en, it }, overridable: true }
}

export function sayPlan<Row extends SayRow>(rows: readonly Row[], protects: boolean): SayPlan<Row> {
  const because = (row: Row): SayLeft | null =>
    row.protectionSaid ? 'SAID' : !row.open ? 'ARCHIVED' : !row.mayEdit ? 'EDIT' : !protects && row.outThere && !row.mayDeclare ? 'DECLARATIONS' : null
  const left = rows.flatMap((row) => {
    const why = because(row)
    return why ? [{ row, because: why }] : []
  })
  const say = rows.filter((row) => because(row) === null)
  const out = protects ? [] : say.filter((row) => row.outThere)
  // Nothing of it goes on, and only for want of the right for the declarations: said as that stop, not as an answer that did nothing.
  const stopped = say.length === 0 && left.some((entry) => entry.because === 'DECLARATIONS')
  return { say, left, check: stopped ? protectionCheck('ALL', false) : out.length > 0 ? outThereCheck(out.map((row) => row.name)) : null }
}

/** "Undo": the answer goes, the question is open again, as it was. A "yes" to a product already in work does not go back to "not protective": that is said, with a reason. */
export const maySayBack = (now: { readonly ppeCategory: PpeCategory; readonly ppeStandard: string | null; readonly ppeClass: string | null }, before: PpeCategory): boolean =>
  now.ppeStandard === null && now.ppeClass === null && (now.ppeCategory === 'NOT_PPE' ? before === 'NOT_PPE' || before === 'CATEGORY_II' : now.ppeCategory === 'CATEGORY_II' && before === 'CATEGORY_II')
