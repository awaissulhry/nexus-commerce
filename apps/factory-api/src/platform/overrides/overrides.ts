import type { Issue } from '@nexus/factory-domain/core/errors'
import { onlyOverridable, OverrideNeededError, overrideNeededOf, overrideOutcome, type CheckResult, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { CommandTools } from '../../core/command'

/**
 * owr-b-61 — THE OVERRIDE KIT's server helper (wave 0 of design/finish-audit-2026-12-03/plan-overrides.md; the Owner 2026-12-04:
 * "in manufacturing, everything should be able to be overridden"). Inside the act's command, with its checks (core/overrides.ts):
 *
 *   a hard stop, or a warning the person did not override  → refused as today: 409 `conflict`, each stop in `issues`
 *                                                            (`override/<CODE>` may be passed with a reason, `check/<CODE>` not)
 *   every warning overridden with a reason (≥ 3)           → the act runs; its audit row(s) carry `overridden: { codes, reason }`
 *                                                            (tools.overridden), and the database's business triggers read
 *                                                            the same override (factory_override_allow: transaction-local)
 *
 * Who may override = who may do the act (no new right) unless BLOCKS.md names one: the command checks its right as before. Returns
 * the checks that were overridden (nothing when none was due).
 */
export async function passChecks(tools: Pick<CommandTools, 'tx' | 'overridden'>, checks: readonly CheckResult[], override?: OverrideInput | null): Promise<readonly CheckResult[]> {
  const { refused, overridden } = overrideOutcome(checks, override)
  if (refused.length > 0) throw new OverrideNeededError(refused)
  if (overridden.length === 0) return []
  const codes = overridden.map((check) => check.code)
  const reason = (override?.reason ?? '').trim()
  // The database's business triggers read the same override (transaction-local; a wall / integrity trigger never asks).
  await tools.tx.$queryRaw`SELECT "factory_override_allow"(${codes}::text[], ${reason}) AS ok`
  tools.overridden({ codes, reason })
  return overridden
}

/**
 * owr-s4-ov4a (shared with S2's ov3 / ov5): a plan's problems as the act's refusal — every one `override/<CODE>` (core/overrides
 * planStopIssues) → the kit's 409, so the page's window asks why; else the act's own error, as today (`orElse`).
 */
export const planRefusal = (issues: Issue[], orElse: (issues: Issue[]) => Error): Error => (onlyOverridable(issues) ? overrideNeededOf(issues) : orElse(issues))

/**
 * The stops a plan let pass (planStopIssues dropped them: named in `override` with a reason), among the codes this act may pass:
 * passed in the command now — its audit rows carry `overridden`, the database's business triggers read the same override. A code
 * the plan did not meet passes nothing more (the window sends only the codes it was asked).
 */
export async function passPlanOverrides(tools: Pick<CommandTools, 'tx' | 'overridden'>, override: OverrideInput | null | undefined, passable: ReadonlySet<string>): Promise<readonly CheckResult[]> {
  const codes = (override?.codes ?? []).filter((code) => passable.has(code))
  if (codes.length === 0) return []
  return passChecks(tools, codes.map((code) => ({ code, words: code, overridable: true })), override)
}
