import { DomainError, type Issue } from './errors'

/**
 * owr-b-61 — THE OVERRIDE KIT (wave 0 of design/finish-audit-2026-12-03/plan-overrides.md). The Owner, 2026-12-04: "in manufacturing,
 * everything should be able to be overridden." A business check is a WARNING the person may pass with "Do it anyway…" and a reason;
 * a hard stop stays only for the walls, money / database integrity and rights (and the four eyes he kept).
 *
 *   a check          { code, words, overridable }: `code` is stable (UPPER_SNAKE: the trigger's and the window's key), `words` the
 *                    sentence the person reads (as today's refusal), `overridable` false for a hard stop
 *   the input        `override: { reason (≥ 3 characters), codes[] }` on the command (contracts.ts `overrideField`)
 *   the answer       without an override (or a code not named, or a hard stop): 409 `conflict` as today, its `issues` listing each
 *                    stop — `override/<CODE>` may be passed, `check/<CODE>` may not; with one: the act runs and its audit row carries
 *                    `overridden: { codes, reason }` (apps/factory-api platform/overrides `passChecks`)
 *
 * Who may override = who may do the act (no new right), unless BLOCKS.md names one. Pure.
 */
export interface CheckResult {
  /** Stable, UPPER_SNAKE (`ORDER_NO_PRICE`): the database trigger's and the window's key. */
  readonly code: string
  /** What the person reads: the refusal's sentence as today. */
  readonly words: string
  /** false: a hard stop (a wall, money / database integrity, a right, the four eyes) — never passed. */
  readonly overridable: boolean
}

export interface OverrideInput {
  readonly reason: string
  readonly codes: readonly string[]
}

/** What the act's audit row carries. */
export interface OverriddenNote {
  readonly codes: readonly string[]
  readonly reason: string
}

export const OVERRIDE_CODE = /^[A-Z][A-Z0-9_]{1,63}$/
export const OVERRIDE_REASON = Object.freeze({ min: 3, max: 500 })
export const OVERRIDE_CODES_MAX = 20
/** The issue paths of a refusal: a stop that may be passed, and one that may not. */
export const OVERRIDE_ISSUE = 'override/'
export const CHECK_ISSUE = 'check/'

/** The checks of an act, sorted: what refuses it (a hard stop, or a warning not overridden) and what was overridden. */
export function overrideOutcome(checks: readonly CheckResult[], override: OverrideInput | null | undefined): { readonly refused: readonly CheckResult[]; readonly overridden: readonly CheckResult[] } {
  const reason = override?.reason.trim() ?? ''
  const named = new Set(reason.length >= OVERRIDE_REASON.min ? (override?.codes ?? []) : [])
  const refused: CheckResult[] = []
  const overridden: CheckResult[] = []
  for (const check of checks) (check.overridable && named.has(check.code) ? overridden : refused).push(check)
  return { refused, overridden }
}

/** The issues of a refusal: each stop with its path (`override/<CODE>` may be passed, `check/<CODE>` may not) and its words. */
export function overrideIssues(refused: readonly CheckResult[]): Issue[] {
  return refused.map((check) => ({ path: `${check.overridable ? OVERRIDE_ISSUE : CHECK_ISSUE}${check.code}`, message: check.words }))
}

/**
 * The refusal: 409 `conflict` as today, with every stop listed (the first one's words as the message). A page offers "Do it
 * anyway…" only when every issue may be passed.
 */
export class OverrideNeededError extends DomainError {
  override name = 'OverrideNeededError'
  constructor(refused: readonly CheckResult[]) {
    super('conflict', refused[0]?.words ?? 'This needs a reason to go ahead.', overrideIssues(refused))
  }
}

// ---- a plan's stops (owr-s4-ov4a; shared with S2's ov3 / ov5) ------------------------------------------------------------------

/**
 * A command that plans first (no tools yet: a preview reads the same plan) keeps the kit's stops among its problems: a stop not
 * passed is `override/<CODE>` (`check/<CODE>` when it may not be passed) in its words; a stop the override passes is dropped — the
 * command passes it after the plan (apps/factory-api platform/overrides passPlanOverrides), so its audit row carries `overridden`.
 */
export const planStopIssues = (checks: readonly CheckResult[], override: OverrideInput | null | undefined): Issue[] => overrideIssues(overrideOutcome(checks, override).refused)

/** Every problem of a plan may be passed with a reason (each `override/<CODE>`): the act answers the kit's 409, never a 400. */
export const onlyOverridable = (issues: readonly Issue[]): boolean => issues.length > 0 && issues.every((issue) => issue.path.startsWith(OVERRIDE_ISSUE) && issue.path.length > OVERRIDE_ISSUE.length)

/** Those problems as the kit's refusal (the page's window asks why for every code). */
export const overrideNeededOf = (issues: readonly Issue[]): OverrideNeededError =>
  new OverrideNeededError(issues.map((issue) => ({ code: issue.path.slice(OVERRIDE_ISSUE.length), words: issue.message, overridable: true })))
