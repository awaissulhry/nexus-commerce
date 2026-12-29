import { joinedCheck, type CheckResult } from '../../core/overrides'
import type { CrViStatus } from '../../planning/usable'
import type { LotQualityStatus } from '../stock/overview'

/**
 * owr-ov-f — the stops of picking and issuing a person may pass with a reason (design/finish-audit-2026-12-03 BLOCKS F22, F23,
 * F26, F27, F33; the Owner 2026-12-04: "in manufacturing, everything should be able to be overridden"), pure. The override kit
 * (core/overrides.ts): each one a warning passed with "Do it anyway…" and a reason, kept on the act's audit rows; the database's
 * business triggers read the same codes (factory-db 202612032000_owr_ov_f_overrides_guards). The office passes them with the
 * right each names; owr-ov-ffloor: the floor too, on its sheet (FloorDoItAnyway), the person doing the act holding that right
 * (the team leader; the floor inspector F22 — the lead's narrow pass rights, inventory/overrides FLOW_F_FLOOR_PERMISSIONS).
 *
 *   LOT_QUARANTINE / LOT_BLOCKED  F22 quality.lots.override: a lot in plain quarantine or blocked, used under concession. Never a
 *                                 REJECTED lot, one whose chromium VI result is not a PASS (REACH Annex XVII entry 47), or a
 *                                 PPE part (Reg. (EU) 2016/425): the law.
 *   QUALITY_HOLD                  F23 quality.holds.release: issued under an open quality hold of the lot, the hide or the work
 *                                 order (the hold stays open); a work order ON_HOLD only by a quality hold, from RELEASED or
 *                                 IN_PROGRESS. A production or customer hold never.
 *   LATE_ISSUE                    F26 inventory.issue.override: a late issue to a COMPLETED work order (its cost follows); never
 *                                 CLOSED (it takes no cost entry), CANCELLED or DRAFT.
 *   NOT_IN_WORK_ORDER / OTHER_COLOUR  F27 inventory.substitution.override, at the issue: material the work order does not plan,
 *                                 or another colour of it, issued with the reason (an over-issue of the whole quantity).
 *   NOT_ON_THE_LINE / OTHER_COLOUR    F27, at the substitute's ask (modules/inventory/substitutions): another material that is
 *                                 no alternate of the BOM line, or the line's untracked material in another colour.
 *   LOCATION_BLOCKED              F33 inventory.counts.manage: a move in or out of a blocked place; never a place a count
 *                                 blocks (COUNT), never a frozen count line.
 */
export const LOT_QUARANTINE = 'LOT_QUARANTINE'
export const LOT_BLOCKED = 'LOT_BLOCKED'
export const QUALITY_HOLD = 'QUALITY_HOLD'
export const LATE_ISSUE = 'LATE_ISSUE'
export const NOT_IN_WORK_ORDER = 'NOT_IN_WORK_ORDER'
export const OTHER_COLOUR = 'OTHER_COLOUR'
export const NOT_ON_THE_LINE = 'NOT_ON_THE_LINE'
export const LOCATION_BLOCKED = 'LOCATION_BLOCKED'
/**
 * A material counted without lots has no lot to hold: what of it is not good lies at a hold place (a QUARANTINE place), and the place holds it.
 * Taking it from there to an ordinary place is Quality's word that it is good after all: a warning for a person with quality.lots.release
 * or quality.lots.override, a refusal for everyone else. Giving it out from there is never offered: it is moved first.
 */
export const HOLD_PLACE = 'HOLD_PLACE'
/** A correction, a count or a way back that takes such goods off their hold place: one person alone does not. */
export const holdPlaceAloneWords = (code: string): string => `What lies at ${code} is on hold: one person alone does not take it off there. Quality may; or count the place, and a second person says yes.`
/**
 * A protective garment put among the good garments by hand, from a place outside them: only the place tells a used one, or one of second quality,
 * from a new one. Quality says that it is as good as new: a warning for a person with quality.lots.release or quality.lots.override, a refusal
 * for everyone else.
 */
export const GOOD_GARMENTS = 'GOOD_GARMENTS'
export const goodGarmentsWordsIt = (code: string): string => `${code} tiene i capi buoni, e questo è un capo di protezione che viene da un altro posto: solo la Qualità dice che è come nuovo. Fino ad allora va in un altro posto.`
export const goodGarmentsWords = (code: string): string => `${code} holds the good garments, and this is a protective garment from another place: only Quality says that it is as good as new. Until then it goes to another place.`
/** The same by a correction, a count or a way back. */
export const goodGarmentsAloneWords = (code: string): string => `${code} holds the good garments: one person alone does not add a protective garment there. Quality may; or count the place, and a second person says yes.`
export const holdPlaceWordsIt = (code: string): string => `Ciò che sta in ${code} è fermo: non si consegna, e solo la Qualità dice che è buono.`
export const holdPlaceWords = (code: string): string => `What lies at ${code} is on hold: it is not given out, and only Quality says it is good after all.`
/**
 * owr-ov-ffloor (BLOCKS F28): an over-issue — more than the work order still needs — on the floor, inventory.issue.over (the
 * team leader); the office keeps its own over-issue reason (overIssueReason).
 */
export const OVER_ISSUE = 'OVER_ISSUE'
/**
 * owr-ov-ffloor (BLOCKS F29): a hide of another shade lot than the order holds (SHADE_LOT), or of the out-of-shade group
 * (OUT_OF_SHADE), issued on the floor with inventory.shade.override (the team leader); the office keeps shadeOverrideReason.
 */
export const SHADE_LOT = 'SHADE_LOT'
export const OUT_OF_SHADE = 'OUT_OF_SHADE'
/**
 * owr-ov-ffloor (BLOCKS F30): stock another work order or order line holds, taken on the floor with inventory.reserve.override
 * (the team leader): that reservation is lowered, or released, in the same command (reservations/yield.ts), with the reason.
 */
export const RESERVED_FOR_OTHER = 'RESERVED_FOR_OTHER'

/** What the law reads of a lot. */
export interface LotLawFacts {
  readonly qualityStatus: LotQualityStatus
  readonly requiresCrViTest: boolean
  readonly crViStatus: CrViStatus
}

/** The law that keeps a lot that is not released out of use: chromium VI (its test not passed), a PPE part, or none. */
export type LotLaw = 'CR_VI' | 'PPE' | null

export function lotLawOf(lot: LotLawFacts, ppe: boolean): LotLaw {
  if (lot.requiresCrViTest && lot.crViStatus !== 'PASS') return 'CR_VI'
  return ppe ? 'PPE' : null
}

/** BLOCKS F40: the law in a refusal's words only where it applies (as the database's words). */
export const lawWords = (law: LotLaw): string =>
  law === 'CR_VI' ? ' (REACH Annex XVII entry 47: chromium VI)' : law === 'PPE' ? ' (a PPE part: Reg. (EU) 2016/425)' : ''

export const lawWordsIt = (law: LotLaw): string => (law === 'CR_VI' ? ' (REACH, allegato XVII, voce 47: cromo VI)' : law === 'PPE' ? ' (componente di un DPI: Reg. (UE) 2016/425)' : '')

/** The code a lot that is not released may be used under with a reason, or null when it never may (or is released). */
export function lotConcessionCode(lot: LotLawFacts, ppe: boolean): typeof LOT_QUARANTINE | typeof LOT_BLOCKED | null {
  if (lot.qualityStatus !== 'QUARANTINE' && lot.qualityStatus !== 'BLOCKED') return null
  if (lotLawOf(lot, ppe) !== null) return null
  return lot.qualityStatus === 'QUARANTINE' ? LOT_QUARANTINE : LOT_BLOCKED
}

/** The statuses a work order held by a quality hold was in before it, for an issue or a cut under the hold. */
export const HELD_FROM_OPEN: readonly string[] = Object.freeze(['RELEASED', 'IN_PROGRESS'])

/** A work order ON_HOLD that a quality hold put on hold from RELEASED or IN_PROGRESS (the database passes it with QUALITY_HOLD). */
export const heldByQuality = (workOrder: { readonly holdRecordType: string | null; readonly heldFromStatus: string | null }): boolean =>
  workOrder.holdRecordType === 'QualityHold' && workOrder.heldFromStatus !== null && HELD_FROM_OPEN.includes(workOrder.heldFromStatus)

/** One warning per code, the words of each once (the "Do it anyway…" window lists each code once). */
export function oneCheckPerCode(checks: readonly CheckResult[]): CheckResult[] {
  const byCode = new Map<string, { check: CheckResult; seen: Set<string> }>()
  for (const check of checks) {
    const entry = byCode.get(check.code)
    if (!entry) byCode.set(check.code, { check, seen: new Set([check.words]) })
    else {
      entry.check = entry.seen.has(check.words) ? { ...entry.check, overridable: entry.check.overridable && check.overridable } : joinedCheck(entry.check, check)
      entry.seen.add(check.words)
    }
  }
  return [...byCode.values()].map((entry) => entry.check)
}
