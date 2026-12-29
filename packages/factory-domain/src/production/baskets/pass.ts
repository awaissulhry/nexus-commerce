import { joinedCheck, type CheckResult, type OverrideInput } from '../../core/overrides'
import { OVERRIDE_REASON } from '../../core/overrides'

/**
 * owr-s5-c15-fold — a hold passed on the floor (design/finish-audit-2026-12-03/BLOCKS.md § 2 rows C12, C13, C19; the Owner's override
 * rule of 2026-12-03/04, on the override kit core/overrides.ts). Pure. A person with the pass right lets ONE basket work on under ONE
 * standing hold, or a whole run while its first piece waits, with a reason: a LASTING pass (factory-db HoldPass), so the worker's own
 * acts (Start, Pieces, Done, a tick, a photo, a move) go on without the team leader at every act.
 *
 *   the stops      what stands in the basket's way at its step: a quality hold of the basket or of its work order (QUALITY_HOLD), a
 *                  production hold of its work order (PRODUCTION_HOLD → code WORK_ORDER_ON_HOLD), a first piece of its run not approved
 *                  (FIRST_PIECE → code FIRST_PIECE_PENDING), and a customer's pause (BRAND → code CUSTOMER_PAUSE: never passed, C14)
 *   a pass         names its record: it covers that record only, so a hold placed after it stops the basket again; a QUALITY_HOLD or
 *                  PRODUCTION_HOLD pass is of one basket, a FIRST_PIECE pass of the whole run (no basket)
 *   the act        `passChecksOf`: one CheckResult per code still standing (the words of its records), overridable only for a reader
 *                  holding that kind's right; the kit's passChecks then refuses or passes (apps/factory-api baskets/pass.ts)
 *   work under it  `declarationOf`: the passes that cover the stops, as the kit's override ({ codes, reason }), which every act of work
 *                  declares (its audit row carries `overridden`; the database's triggers ask factory_override_allows of the code)
 */

export const HOLD_PASS_KINDS = ['QUALITY_HOLD', 'PRODUCTION_HOLD', 'FIRST_PIECE'] as const
export type HoldPassKind = (typeof HOLD_PASS_KINDS)[number]

/** The kit's codes (UPPER_SNAKE): the trigger's and the window's key. CUSTOMER_PAUSE is a hard stop (C14, money). */
export const PASS_CODES = Object.freeze({
  QUALITY_HOLD: 'QUALITY_HOLD',
  WORK_ORDER_ON_HOLD: 'WORK_ORDER_ON_HOLD',
  FIRST_PIECE_PENDING: 'FIRST_PIECE_PENDING',
  CUSTOMER_PAUSE: 'CUSTOMER_PAUSE',
} as const)
export type PassCode = (typeof PASS_CODES)[keyof typeof PASS_CODES]

/** The code each kind of pass answers (never CUSTOMER_PAUSE). */
export const CODE_OF_KIND = Object.freeze({
  QUALITY_HOLD: PASS_CODES.QUALITY_HOLD,
  PRODUCTION_HOLD: PASS_CODES.WORK_ORDER_ON_HOLD,
  FIRST_PIECE: PASS_CODES.FIRST_PIECE_PENDING,
} as const) satisfies Readonly<Record<HoldPassKind, PassCode>>
/** A code a pass answers. */
export type PassedCode = (typeof CODE_OF_KIND)[HoldPassKind]

/** The kind of pass a code is passed by (CUSTOMER_PAUSE: none). */
export const KIND_OF_CODE: Readonly<Partial<Record<string, HoldPassKind>>> = Object.freeze({
  [PASS_CODES.QUALITY_HOLD]: 'QUALITY_HOLD',
  [PASS_CODES.WORK_ORDER_ON_HOLD]: 'PRODUCTION_HOLD',
  [PASS_CODES.FIRST_PIECE_PENDING]: 'FIRST_PIECE',
})

/** The reason's limits: the kit's (3 to 500 characters, trimmed); the database's HoldPass guard keeps the same. */
export const PASS_REASON = OVERRIDE_REASON

/**
 * One record standing in the basket's way: its kind (BRAND: a customer's pause, never passed), its id and its words. A work order
 * ON_HOLD with no hold record behind it (recordId null) is a PRODUCTION_HOLD that cannot be passed: nothing names it.
 */
export interface StandingStop {
  readonly kind: HoldPassKind | 'BRAND'
  readonly recordId: string | null
  readonly words: string
  /** The same in Italian, where the stop has it. */
  readonly it?: string | undefined
}

/** Whether a pass can name this stop at all (a customer's pause never; an ON_HOLD without a record neither). */
export const passable = (stop: StandingStop): stop is StandingStop & { readonly kind: HoldPassKind; readonly recordId: string } => stop.kind !== 'BRAND' && stop.recordId !== null

/** A pass as stored (factory-db HoldPass): its kind, the record it names, its basket (null: a first piece's run) and its reason. */
export interface PassRow {
  readonly kind: HoldPassKind
  readonly recordId: string
  readonly bundleId: string | null
  readonly reason: string
}

const covers = (pass: PassRow, stop: StandingStop, bundleId: string): boolean =>
  passable(stop) && pass.kind === stop.kind && pass.recordId === stop.recordId && (pass.kind === 'FIRST_PIECE' ? pass.bundleId === null : pass.bundleId === bundleId)

/** The stops of this basket no pass covers (a BRAND pause is never covered), and the passes that cover the others. */
export function passedStops<Pass extends PassRow>(stops: readonly StandingStop[], passes: readonly Pass[], bundleId: string): { readonly open: StandingStop[]; readonly covering: Pass[] } {
  const open: StandingStop[] = []
  const covering: Pass[] = []
  for (const stop of stops) {
    const pass = passes.find((candidate) => covers(candidate, stop, bundleId))
    if (!pass) open.push(stop)
    else if (!covering.includes(pass)) covering.push(pass)
  }
  return { open, covering }
}

const codeOf = (stop: StandingStop): PassCode => (stop.kind === 'BRAND' ? PASS_CODES.CUSTOMER_PAUSE : CODE_OF_KIND[stop.kind])

/**
 * The pass act's checks: one per code still standing (in the order met; the words of its records, one sentence each), overridable
 * only when the reader may pass that kind (`may`); a customer's pause never.
 */
export function passChecksOf(open: readonly StandingStop[], may: (kind: HoldPassKind) => boolean): CheckResult[] {
  const byCode = new Map<PassCode, { check: CheckResult; seen: Set<string> }>()
  for (const stop of open) {
    const code = codeOf(stop)
    // One stop of the code that may not be passed (by this reader, or by anyone) makes the code a hard stop for this act.
    const check: CheckResult = { code, words: stop.words, ...(stop.it ? { said: { en: stop.words, it: stop.it } } : {}), overridable: passable(stop) && may(stop.kind) }
    const entry = byCode.get(code)
    if (!entry) byCode.set(code, { check, seen: new Set([stop.words]) })
    else {
      entry.check = entry.seen.has(stop.words) ? { ...entry.check, overridable: entry.check.overridable && check.overridable } : joinedCheck(entry.check, check)
      entry.seen.add(stop.words)
    }
  }
  return [...byCode.values()].map((entry) => entry.check)
}

/** Whether the reader may pass at least one stop (else the act is not theirs: 403). */
export function mayPassAny(open: readonly StandingStop[], may: (kind: HoldPassKind) => boolean): boolean {
  return open.some((stop) => passable(stop) && may(stop.kind))
}

/**
 * What an act of work under passes declares (the kit's override): the codes of the passes covering its stops, and their reasons in
 * one line (each once, ' · ' between, at most 500 characters). Null: no pass is needed.
 */
export function declarationOf(covering: readonly PassRow[]): OverrideInput | null {
  if (covering.length === 0) return null
  const codes = [...new Set(covering.map((pass) => CODE_OF_KIND[pass.kind]))].sort()
  const reasons = [...new Set(covering.map((pass) => pass.reason.trim()).filter((reason) => reason !== ''))]
  const joined = reasons.join(' · ')
  return { codes, reason: joined.length > PASS_REASON.max ? `${joined.slice(0, PASS_REASON.max - 1)}…` : joined }
}
