import { inBoth, joinedCheck, type CheckResult } from '../../core/overrides'
import { notApprovedWords, notApprovedWordsIt, type RequestHold, type RequestHoldCode } from './requests'

/**
 * owr-ov-f2 — the holds of a Draft PO a person passes with a reason (design/finish-audit-2026-12-03 BLOCKS F1 and F9's draft
 * side; the Owner 2026-12-04: "in manufacturing, everything should be able to be overridden"). The override kit
 * (core/overrides.ts): each one a warning passed with "Do it anyway…" and a reason, kept on the draft's audit rows.
 *
 *   SOURCE_NOT_APPROVED  F1  the supplier is not an approved source of the material (once it has some): drafted anyway
 *                            (a line typed by hand on a PO takes any supplier already). Whoever may draft (purchasing.manage).
 *   SUPPLIER_NOT_ACTIVE  F9  the supplier's party is BLOCKED, or it is on hold, blocked or inactive as a supplier: drafted
 *                            anyway by a holder of purchasing.supplier.override (as the send, owr-ov-f1). An ARCHIVED party, a
 *                            party that is no supplier, an archived material, a request not open or waiting for its yes, and
 *                            a plan a newer one replaced never pass.
 */
export const SOURCE_NOT_APPROVED = 'SOURCE_NOT_APPROVED'
export const SUPPLIER_NOT_ACTIVE = 'SUPPLIER_NOT_ACTIVE'

/** The hold each check stands for: passed, the draft takes the request with it. */
export const HOLD_OF_CHECK: Readonly<Record<string, RequestHoldCode>> = Object.freeze({ [SOURCE_NOT_APPROVED]: 'NOT_APPROVED', [SUPPLIER_NOT_ACTIVE]: 'SUPPLIER_BLOCKED' })

export interface DraftHoldFacts {
  readonly hold: RequestHold | null
  /** The supplier and the material as the hold names them. */
  readonly supplierName: string | null
  readonly materialCode: string
  /** The material has approved sources and the supplier is not one of them (a blocked standing hides it in `hold`). */
  readonly notApproved: boolean
  /** The person holds purchasing.supplier.override over the request's company, site and supplier. */
  readonly supplierOverride: boolean
}

/** May this person pass the request's hold with a reason? (No hold: nothing to pass.) */
export const passableHold = (facts: Pick<DraftHoldFacts, 'hold' | 'supplierOverride'>): boolean =>
  facts.hold !== null && (facts.hold.code === 'NOT_APPROVED' || (facts.hold.code === 'SUPPLIER_BLOCKED' && facts.supplierOverride))

/** The warnings a request's passable hold stands for (none for a hold that stays hard: the draft refuses it as today). */
export function draftChecksOf(facts: DraftHoldFacts): CheckResult[] {
  if (!passableHold(facts)) return []
  const checks: CheckResult[] = []
  if (facts.hold!.code === 'SUPPLIER_BLOCKED') checks.push({ code: SUPPLIER_NOT_ACTIVE, ...inBoth(facts.hold!.message, facts.hold!.words?.it ?? facts.hold!.message), overridable: true })
  if (facts.hold!.code === 'NOT_APPROVED') checks.push({ code: SOURCE_NOT_APPROVED, ...inBoth(facts.hold!.message, facts.hold!.words?.it ?? facts.hold!.message), overridable: true })
  else if (facts.notApproved && facts.supplierName !== null) checks.push({ code: SOURCE_NOT_APPROVED, ...inBoth(notApprovedWords(facts.supplierName, facts.materialCode), notApprovedWordsIt(facts.supplierName, facts.materialCode)), overridable: true })
  return checks
}

/** One warning per code, the words of its requests together (each once): the "Do it anyway…" window lists each code once. */
export function oneCheckPerCode(checks: readonly CheckResult[]): CheckResult[] {
  const byCode = new Map<string, CheckResult>()
  const said = new Set<string>()
  for (const check of checks) {
    const seen = byCode.get(check.code)
    if (said.has(`${check.code} ${check.words}`)) continue
    said.add(`${check.code} ${check.words}`)
    byCode.set(check.code, { ...(seen ? joinedCheck(seen, check) : check), overridable: true })
  }
  return [...byCode.values()]
}

/** The holds the passed checks stand for (what the draft then takes). */
export const passedHolds = (passed: readonly CheckResult[]): RequestHoldCode[] => passed.flatMap((check) => (HOLD_OF_CHECK[check.code] ? [HOLD_OF_CHECK[check.code]!] : []))
