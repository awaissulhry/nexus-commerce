/**
 * Replenishment › Rules: what holds for ALL automation rules of replenishment of one business (`ReplenishmentAutomationState`).
 *
 *   readCeiling()          OFF | PROPOSE | AUTO, the most any rule may do. No row = AUTO: each rule does what its own level says.
 *                          The evaluator reads it at each run (services/automation-rule.service.ts); a rule never does more.
 *   readAutomationState()  the ceiling, the rules that act by themselves (now, and with the ceiling at AUTO), and the last stop
 *   saveCeiling()          a person changes it. Raising names the rules that would act by themselves then: the list the person saw
 *                          must still be the list, else nothing is saved (409)
 *   stopRules()            the emergency stop: switches the rules off and keeps which ones, in one transaction
 *   startAgain()           switches on the ticked ones of exactly those rules, at the level they have, and ends the stop
 *
 * It only lowers what a rule does by itself. A rule's own level is set where it always was (automation-levels.ts).
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { resolveAutonomy, type AutonomyLevel } from '../advertising/ads-autonomy.js'
import { auditLogService } from '../audit-log.service.js'
import { userNames } from '../supply/inbound-user-names.js'

export const CEILINGS = ['OFF', 'PROPOSE', 'AUTO'] as const
export type Ceiling = (typeof CEILINGS)[number]
const DOMAIN = 'replenishment'
const isCeiling = (v: unknown): v is Ceiling => (CEILINGS as readonly unknown[]).includes(v)
/** A word the column does not know (a newer release wrote it) holds the rules back, it never lets them act. */
const ceilingOf = (stored: string | null | undefined): Ceiling => (stored == null ? 'AUTO' : isCeiling(stored) ? stored : 'PROPOSE')

export class AutomationStateError extends Error {
  constructor(readonly statusCode: 400 | 409, readonly code: string, message: string) { super(message) }
}

export async function readCeiling(): Promise<Ceiling> {
  return ceilingOf((await prisma.replenishmentAutomationState.findFirst({ select: { ceiling: true } }))?.ceiling)
}

/** What a rule does at most under this ceiling. OBSERVE and OFF of the rule itself are lower already. Pure. */
export function underCeiling(level: AutonomyLevel, ceiling: Ceiling): AutonomyLevel {
  if (ceiling === 'OFF') return 'OFF'
  return ceiling === 'PROPOSE' && level === 'AUTO' ? 'PROPOSE' : level
}

const RULE = { id: true, name: true, enabled: true, dryRun: true, autonomyLevel: true } as const
type RuleRow = Prisma.AutomationRuleGetPayload<{ select: typeof RULE }>
/** The level a rule has when it is switched on. */
const ownLevel = (r: RuleRow): AutonomyLevel => resolveAutonomy({ ...r, enabled: true })
export interface NamedRule { id: string; name: string; level: AutonomyLevel }
const named = (r: RuleRow): NamedRule => ({ id: r.id, name: r.name, level: ownLevel(r) })

export interface AutomationStateView {
  ceiling: Ceiling
  /** The rules that act by themselves when the ceiling is AUTO: switched on and at AUTO. */
  actAtAuto: NamedRule[]
  /** How many rules are switched on. */
  on: number
  /** The last emergency stop, while a rule it switched off is still off and nobody decided. */
  stopped: { at: string; by: string | null; rules: NamedRule[] } | null
}

export async function readAutomationState(): Promise<AutomationStateView> {
  const [state, rules] = await Promise.all([
    prisma.replenishmentAutomationState.findFirst(),
    prisma.automationRule.findMany({ where: { domain: DOMAIN }, select: RULE, orderBy: { name: 'asc' } }),
  ])
  const on = rules.filter((r) => r.enabled)
  const off = new Set(state?.stoppedRuleIds ?? [])
  const still = rules.filter((r) => !r.enabled && off.has(r.id))
  return {
    ceiling: ceilingOf(state?.ceiling),
    actAtAuto: on.map(named).filter((r) => r.level === 'AUTO'),
    on: on.length,
    stopped: state?.stoppedAt && still.length ? { at: state.stoppedAt.toISOString(), by: state.stoppedBy ? ((await userNames([state.stoppedBy])).get(state.stoppedBy) ?? null) : null, rules: still.map(named) } : null,
  }
}

const audit = (actor: string | null, action: string, before: unknown, after: unknown) =>
  auditLogService.write({ userId: actor, entityType: 'Automation', entityId: `rules:${DOMAIN}`, action, before: before as object, after: after as object })

/** The one row of the business, made when it is missing, and locked until the transaction ends. */
async function lockState(tx: Prisma.TransactionClient) {
  const where = { workspaceId: workspaceIdForQuery() }
  return tx.replenishmentAutomationState.upsert({ where, create: where, update: { updatedAt: new Date() } })
}

/**
 * `from` = the ceiling the person saw. `acts` = the ids of the rules the page named as acting by themselves after a raise to AUTO.
 */
export async function saveCeiling(input: { to: unknown; from: unknown; acts?: unknown }, actor: string | null): Promise<AutomationStateView> {
  const { to, from } = input
  if (!isCeiling(to) || !isCeiling(from)) throw new AutomationStateError(400, 'BAD_CEILING', 'The level is Off, Propose or Auto.')
  const before = await prisma.$transaction(async (tx) => {
    const row = await lockState(tx)
    const now = ceilingOf(row.ceiling)
    if (now !== from) throw new AutomationStateError(409, 'STALE_CEILING', 'Somebody changed the level of all rules after you opened this page. Nothing was changed: look at it again.')
    if (to === 'AUTO' && now !== 'AUTO') {
      const acting = (await tx.automationRule.findMany({ where: { domain: DOMAIN, enabled: true }, select: RULE })).map(named).filter((r) => r.level === 'AUTO').map((r) => r.id).sort()
      const seen = Array.isArray(input.acts) ? [...new Set(input.acts.map(String))].sort() : null
      if (!seen || seen.join() !== acting.join()) throw new AutomationStateError(409, 'STALE_RULES', 'The rules that would act by themselves are not the ones you saw. Nothing was changed: look at the list again.')
    }
    await tx.replenishmentAutomationState.update({ where: { id: row.id }, data: { ceiling: to, updatedBy: actor } })
    return now
  })
  if (before !== to) await audit(actor, 'rules-ceiling', { ceiling: before }, { ceiling: to })
  return readAutomationState()
}

/** Switches the rules off (all that are on, or only `ruleIds`) and keeps which: a second stop adds to the first one's list. */
export async function stopRules(actor: string | null, ruleIds?: readonly string[]): Promise<Array<{ id: string; name: string; domain: string }>> {
  return prisma.$transaction(async (tx) => {
    const row = await lockState(tx)
    const on = await tx.automationRule.findMany({ where: { domain: DOMAIN, enabled: true, ...(ruleIds ? { id: { in: [...ruleIds] } } : {}) }, select: { id: true, name: true, domain: true }, orderBy: { name: 'asc' } })
    if (!on.length) return on
    await tx.automationRule.updateMany({ where: { id: { in: on.map((r) => r.id) } }, data: { enabled: false } })
    // Rules of an earlier stop that a person switched on since are in `on` again, or on purpose off: the list keeps those still off.
    const earlier = row.stoppedRuleIds.length ? await tx.automationRule.findMany({ where: { id: { in: row.stoppedRuleIds }, enabled: false }, select: { id: true } }) : []
    await tx.replenishmentAutomationState.update({ where: { id: row.id }, data: { stoppedAt: new Date(), stoppedBy: actor, stoppedRuleIds: [...new Set([...earlier.map((r) => r.id), ...on.map((r) => r.id)])] } })
    return on
  })
}

/**
 * Start again after a stop: `on` = the ticked rules with the level the person saw, `stoppedAt` = the stop they saw. The rest stay
 * off, and the stop is over. No rule outside that stop is switched on here.
 */
export async function startAgain(input: { stoppedAt: unknown; on: unknown }, actor: string | null): Promise<{ started: number; state: AutomationStateView }> {
  const picks = Array.isArray(input.on) ? (input.on as Array<{ id?: unknown; level?: unknown } | null>).map((x) => ({ id: String(x?.id ?? ''), level: String(x?.level ?? '') })) : null
  if (!picks) throw new AutomationStateError(400, 'BAD_RULES', 'Say which rules to switch on.')
  const started = await prisma.$transaction(async (tx) => {
    const row = await lockState(tx)
    if (!row.stoppedAt || row.stoppedAt.toISOString() !== input.stoppedAt) throw new AutomationStateError(409, 'STALE_STOP', 'This stop is over, or there is a newer one. Nothing was switched on: look at the page again.')
    const rules = new Map((await tx.automationRule.findMany({ where: { domain: DOMAIN, id: { in: row.stoppedRuleIds } }, select: RULE })).map((r) => [r.id, r]))
    for (const p of picks) {
      const r = rules.get(p.id)
      if (!r) throw new AutomationStateError(409, 'STALE_RULES', 'One of these rules is gone, or the stop did not switch it off. Nothing was switched on: look at the list again.')
      if (ownLevel(r) !== p.level) throw new AutomationStateError(409, 'STALE_RULES', `Somebody changed "${r.name}" since you opened this list. Nothing was switched on: look at the list again.`)
    }
    const { count } = await tx.automationRule.updateMany({ where: { domain: DOMAIN, id: { in: picks.map((p) => p.id) }, enabled: false }, data: { enabled: true } })
    await tx.replenishmentAutomationState.update({ where: { id: row.id }, data: { stoppedAt: null, stoppedBy: null, stoppedRuleIds: [] } })
    return count
  })
  await audit(actor, 'rules-start-again', { stoppedAt: input.stoppedAt }, { ruleIds: picks.map((p) => p.id) })
  return { started, state: await readAutomationState() }
}
