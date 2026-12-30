import { inBoth, OverrideNeededError, type CheckResult, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import { ALLOCATION_PASSABLE, layMixRefusal, rollCheck, type AllocationRefusal, type AllocationRefusalCode } from '@nexus/factory-domain/production/cutorders/allocation'
import type { FastifyRequest } from 'fastify'
import { inWords, DomainError, ValidationError } from '@nexus/factory-domain/core/errors'
import { can } from '@nexus/factory-domain/core/permissions'
import { leadPinWrong } from '@nexus/factory-domain/production/cutting/checks'
import { PRODUCTION_CUT_OVERRIDE } from '@nexus/factory-domain/production/cutting/permissions'
import { QUALITY_HOLDS_RELEASE } from '@nexus/factory-domain/quality/holds/permissions'
import type { CommandCaller, CommandTools } from '../../../core/command'
import { actorOf, type FloorContext, type OfficeContext } from '../../../core/context'
import { passChecks } from '../../../platform/overrides/overrides'
import { proveLead, type LeadInput } from '../guards/override'
import { workerOf } from './access'

/**
 * owr-ov-c6 (design/finish-audit-2026-12-03 BLOCKS C61, C62; the override kit): a roll's checks for a lay — the office's allocation
 * (./allocate.ts) and the table's spread (../lays/spread.ts) — where a quality concession (LOT_HELD, LOT_NOT_USABLE, ROLL_REJECTED:
 * quality.holds.release) or a lay of two shrinkage groups (MIXED_SHRINKAGE: production.cut.override) is passed with a reason. Every
 * passable refusal met is collected and the checks run again without it, so a later stop (too narrow, too short, another shade) is
 * still met; a refusal nobody passes here refuses as today. `may` says what this person (or the proved lead) holds.
 */
export interface RollMay {
  readonly quality: boolean
  readonly cut: boolean
}

/** The roll's own checks with the refusals this person may pass collected (`passing`); a hard one refused through `refuse`. */
export function checkRoll(
  run: (skip: readonly AllocationRefusalCode[]) => ReturnType<typeof rollCheck>,
  may: RollMay,
  passing: CheckResult[],
  refuse: (refusal: AllocationRefusal) => never,
): ReturnType<typeof rollCheck> {
  const skip: AllocationRefusalCode[] = []
  for (;;) {
    const check = run(skip)
    if (!check.refusal) return check
    const kind = ALLOCATION_PASSABLE[check.refusal.code]
    if (!kind || skip.includes(check.refusal.code)) return refuse(check.refusal)
    const stop: CheckResult = { code: check.refusal.code, ...inBoth(check.refusal.message, check.refusal.it ?? check.refusal.message), overridable: kind === 'QUALITY' ? may.quality : may.cut }
    // Not this person's to pass: it answers at once (`check/<CODE>`), before any later stop.
    if (!stop.overridable) throw new OverrideNeededError([stop])
    skip.push(check.refusal.code)
    passing.push(stop)
  }
}

/** The lay's mix of shades and shrinkage groups, each collected as passable (owr-ov-c6b: a shade mix too; the lay-roll guard reads MIXED_SHADE). */
export function checkMix(rolls: Parameters<typeof layMixRefusal>[0], may: RollMay, passing: CheckResult[], refuse: (refusal: AllocationRefusal) => never): void {
  const skip: AllocationRefusalCode[] = []
  for (;;) {
    const mix = layMixRefusal(rolls, skip)
    if (!mix) return
    if (ALLOCATION_PASSABLE[mix.code] !== 'CUT' || skip.includes(mix.code)) refuse(mix)
    if (!may.cut) throw new OverrideNeededError([{ code: mix.code, ...inBoth(mix.message, mix.it ?? mix.message), overridable: false }])
    skip.push(mix.code)
    passing.push({ code: mix.code, ...inBoth(mix.message, mix.it ?? mix.message), overridable: true })
  }
}

/** Passes what was collected with the kit's reason (409 `override/<CODE>` without it; `check/<CODE>` for what this person may not pass). */
export async function passRolls(tools: Pick<CommandTools, 'tx' | 'overridden'>, passing: readonly CheckResult[], override: OverrideInput | undefined): Promise<void> {
  if (passing.length === 0) return
  const once = [...new Map(passing.map((check) => [check.code, check])).values()]
  await passChecks(tools, once, override)
}

/**
 * What this person may pass (`RollMay`): in the office their own quality.holds.release and production.cut.override; at the table the
 * signed-in person's quality.holds.release (a quality inspector or production manager — no floor role holds it) and the proved lead's
 * production.cut.override (never the cutter's own).
 */
export function mayOfRolls(context: OfficeContext | FloorContext, order: { readonly companyId: string; readonly siteId: string }, lead: { readonly may: boolean } | null): RollMay {
  const scope = { companyId: order.companyId, siteId: order.siteId }
  const quality = can(actorOf(context), QUALITY_HOLDS_RELEASE, scope)
  return { quality, cut: context.audience === 'office' ? can(actorOf(context), PRODUCTION_CUT_OVERRIDE, scope) : lead?.may === true }
}

/** The table's lead, proved before the command (modules/production/guards proveLead); a wrong badge or PIN refuses in words. */
export async function proveTableLead(caller: CommandCaller, lead: LeadInput): Promise<{ readonly workerId: string; readonly may: boolean }> {
  if ((lead.badgeCode === undefined) === (lead.workerId === undefined)) {
    throw new ValidationError('The lead scans their badge or picks their name, then enters their PIN.', [{ path: 'body/lead', ...inWords('Send a badge code or a worker id, not both.', 'Manda il codice del badge o il nome, non tutti e due.') }], 'Il capo squadra scansiona il suo badge o sceglie il suo nome, poi inserisce il suo PIN.')
  }
  const context = workerOf(caller)
  if (context.audience !== 'floor') throw new ValidationError('A lead signs at the table only.', [{ path: 'body/lead', ...inWords('The office passes with its own right.', 'L’ufficio passa con il suo permesso.') }], 'Un capo squadra firma solo al tavolo.')
  const proved = await proveLead(caller as unknown as FastifyRequest, context, lead, PRODUCTION_CUT_OVERRIDE)
  if (!proved) refuseLead()
  return proved!
}

const refuseLead = (): never => {
  const words = leadPinWrong()
  throw new DomainError('conflict', words.message, [{ path: `refusal/${words.code}`, message: words.message }])
}
