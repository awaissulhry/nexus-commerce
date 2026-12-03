import { OverrideNeededError, overrideOutcome, type CheckResult, type OverrideInput } from '@nexus/factory-domain/core/overrides'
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
