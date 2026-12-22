import type { Issue } from '@nexus/factory-domain/core/errors'
import { onlyOverridable, OverrideNeededError, overriddenNoteOf, overrideNeededOf, overrideOutcome, TICKED_WORDS, type CheckResult, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { CommandTools } from '../../core/command'
import { pinOnOwnPhone } from '../auth/floor/own-phone-pin'

/**
 * owr-b-61 — THE OVERRIDE KIT's server helper (wave 0 of design/finish-audit-2026-12-03/plan-overrides.md; the Owner 2026-12-04:
 * "in manufacturing, everything should be able to be overridden"). Inside the act's command, with its checks (core/overrides.ts):
 *
 *   a hard stop, or a warning the person did not override  → refused as today: 409 `conflict`, each stop in `issues`
 *                                                            (`override/<CODE>` may be passed with a reason, `check/<CODE>` not)
 *   every warning overridden with a reason (≥ 3)           → the act runs; its audit row(s) carry `overridden: { codes, reason }`
 *                                                            (tools.overridden), and the database's business triggers read
 *                                                            the same override (factory_override_allow: transaction-local)
 *   a stop a tick passes (OVERRIDE_TICK_CODES), no words   → the act runs too; the note names it in `ticked`, so the history says
 *                                                            which stops were ticked and which had words
 *
 * Who may override = who may do the act (no new right) unless BLOCKS.md names one: the command checks its right as before. On a
 * person's own phone, which keeps them signed in for a whole shift, "do it anyway" asks their PIN (auth/floor/own-phone-pin.ts). Returns
 * the checks that were overridden (nothing when none was due).
 */
export type OverrideTools = Pick<CommandTools, 'tx' | 'overridden'> & Partial<Pick<CommandTools, 'context' | 'now'>>
export async function passChecks(tools: OverrideTools, checks: readonly CheckResult[], override?: OverrideInput | null): Promise<readonly CheckResult[]> {
  const { refused, overridden } = overrideOutcome(checks, override)
  if (refused.length > 0) throw new OverrideNeededError(refused)
  if (overridden.length === 0) return []
  await pinOnOwnPhone(tools)
  const note = overriddenNoteOf(overridden.map((check) => check.code), override)
  // The database's business triggers read the same override (transaction-local; a wall / integrity trigger never asks). They want
  // words: a tick alone tells them so.
  await tools.tx.$queryRaw`SELECT "factory_override_allow"(${[...note.codes]}::text[], ${note.reason || TICKED_WORDS}) AS ok`
  tools.overridden(note)
  return overridden
}

/**
 * owr-s4-ov4a (shared with S2's ov3 / ov5): a plan's problems as the act's refusal — every one `override/<CODE>` (core/overrides
 * planStopIssues) → the kit's 409, so the page's window asks why; else the act's own error, as today (`orElse`).
 */
export const planRefusal = (issues: Issue[], orElse: (issues: Issue[]) => Error): Error => (onlyOverridable(issues) ? overrideNeededOf(issues) : orElse(issues))

/**
 * The stops a plan let pass (planStopIssues dropped them: named in `override`, with a reason or a tick), among the codes this act may pass:
 * passed in the command now — its audit rows carry `overridden`, the database's business triggers read the same override. A code
 * the plan did not meet passes nothing more (the window sends only the codes it was asked).
 */
export async function passPlanOverrides(tools: OverrideTools, override: OverrideInput | null | undefined, passable: ReadonlySet<string>): Promise<readonly CheckResult[]> {
  const codes = (override?.codes ?? []).filter((code) => passable.has(code))
  if (codes.length === 0) return []
  return passChecks(tools, codes.map((code) => ({ code, words: code, overridable: true })), override)
}
