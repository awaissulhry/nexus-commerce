import { declarationOf, type PassRow } from '@nexus/factory-domain/production/baskets/pass'
import type { CommandTools } from '../../../core/command'
import { passChecks } from '../../../platform/overrides/overrides'

/**
 * owr-s5-c15-fold (design/finish-audit-2026-12-03/BLOCKS.md § 2 rows C12, C13, C19): an act of work on a passed basket — a report, a
 * start, pieces, a tick, a photo, a move — DECLARES the passes that let it go on, through the override kit (platform/overrides
 * passChecks): the database's hold rules (…_production_floor_overrides_guards) ask the same codes (factory_override_allows), and every
 * audit row of the act carries `overridden: { codes, reason }` with the pass's own reason. Nothing to declare: nothing happens.
 *
 * Whoever passed the hold proved who they are then: the worker who goes on under it passes no stop, and is asked no PIN on their own phone
 * (platform/overrides asks it only with the command's context).
 */
export async function declarePasses(tools: Pick<CommandTools, 'tx' | 'overridden'>, covering: readonly PassRow[]): Promise<void> {
  const declared = declarationOf(covering)
  if (!declared) return
  await passChecks({ tx: tools.tx, overridden: tools.overridden }, declared.codes.map((code) => ({ code, words: 'Passed for this basket with a reason.', overridable: true })), declared)
}
