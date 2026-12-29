import type { CheckResult } from '../../core/overrides'
import { answerCheck, knownOf } from './protection'
import type { PpeCategory } from './rules'

/**
 * "Does it protect the rider?", said for one product or for many in one press. Yes: it stays kept as category II, and its standard, class
 * and certificate are asked where they are needed. No: it is not protective. Once a piece of it was ordered, made or sold (what came from the
 * shop was), and in any case for all that is not surely harmless (./protects-by-name), "no" is a declaration (./protection): the right for the declarations of conformity, and a
 * reason that is kept.
 */

/** Products of one press at most. */
export const SAY_PROTECTION_MAX = 200

export interface SayRow {
  readonly id: string
  readonly name: string
  readonly productType: string
  readonly description?: string | null
  readonly nameI18n?: unknown
  readonly ppeCategory: PpeCategory
  readonly protectionSaid: boolean
  /** "No" was said without a reason, and it can protect (./protection `sureOfNo`): it is answered once more. */
  readonly unsureNo?: boolean
  /** Not archived. */
  readonly open: boolean
  /** This person may edit it. */
  readonly mayEdit: boolean
  /** This person holds the right for the declarations of its company. */
  readonly mayDeclare: boolean
  /** A piece of it was ordered, made or sold, here or in the shop it came from. */
  readonly outThere: boolean
  /** It is out there only because it came from the shop. */
  readonly fromShop?: boolean
}

/** Why a product keeps waiting: somebody said it already · it is archived · this person may not edit it · "no" is a declaration, and this person keeps none. */
export const SAY_LEFT = ['SAID', 'ARCHIVED', 'EDIT', 'DECLARATIONS'] as const
export type SayLeft = (typeof SAY_LEFT)[number]

export interface SayPlan<Row extends SayRow> {
  readonly say: readonly Row[]
  readonly left: readonly { readonly row: Row; readonly because: SayLeft }[]
  /** What waits for a reason, or what stops all of it. */
  readonly check: CheckResult | null
}

export function sayPlan<Row extends SayRow>(rows: readonly Row[], protects: boolean): SayPlan<Row> {
  const declares = (row: Row): boolean => !protects && (row.outThere || knownOf(row) !== 'HARMLESS')
  const because = (row: Row): SayLeft | null =>
    row.protectionSaid && row.unsureNo !== true ? 'SAID' : !row.open ? 'ARCHIVED' : !row.mayEdit ? 'EDIT' : declares(row) && !row.mayDeclare ? 'DECLARATIONS' : null
  const left = rows.flatMap((row) => {
    const why = because(row)
    return why ? [{ row, because: why }] : []
  })
  const say = rows.filter((row) => because(row) === null)
  const held = left.filter((entry) => entry.because === 'DECLARATIONS').map((entry) => entry.row)
  const check = (rows: readonly Row[], mayDeclare: boolean): CheckResult =>
    // What usually protects is named first, whoever ticked it among the others and wherever it came from.
    answerCheck({
      usual: rows.filter((row) => knownOf(row) === 'PROTECTS').map((row) => row.name),
      unsure: rows.filter((row) => knownOf(row) === 'UNSURE').map((row) => row.name),
      out: rows.filter((row) => knownOf(row) === 'HARMLESS' && row.outThere && row.fromShop !== true).map((row) => row.name),
      shop: rows.filter((row) => knownOf(row) === 'HARMLESS' && row.fromShop === true).map((row) => row.name),
      lost: 'ALL',
      mayDeclare,
    })
  const asked = say.filter(declares)
  // Nothing of it goes on, and only for want of the right for the declarations: said as that stop, not as an answer that did nothing.
  return { say, left, check: say.length === 0 && held.length > 0 ? check(held, false) : asked.length > 0 ? check(asked, true) : null }
}

/**
 * "Undo" of an answer to a "no" that was said before without a reason. A second "no": the first one stands again, without its reason. A "yes": never
 * back to "not protective" by an undo, so the question is open.
 */
export const beforeAgain = (now: PpeCategory): { readonly ppeCategory: PpeCategory; readonly protectionSaid: boolean } =>
  now === 'NOT_PPE' ? { ppeCategory: 'NOT_PPE', protectionSaid: true } : { ppeCategory: 'CATEGORY_II', protectionSaid: false }

/** "Undo": the answer goes, the question is open again, as it was. A "yes" to a product already in work does not go back to "not protective": that is said, with a reason. */
export const maySayBack = (now: { readonly ppeCategory: PpeCategory; readonly ppeStandard: string | null; readonly ppeClass: string | null }, before: PpeCategory): boolean =>
  now.ppeStandard === null && now.ppeClass === null && (now.ppeCategory === 'NOT_PPE' ? before === 'NOT_PPE' || before === 'CATEGORY_II' : now.ppeCategory === 'CATEGORY_II' && before === 'CATEGORY_II')
