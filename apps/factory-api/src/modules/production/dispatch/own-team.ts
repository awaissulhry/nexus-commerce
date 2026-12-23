import type { CheckResult } from '@nexus/factory-domain/core/overrides'
import { ownTeamOf, rowOpens } from '@nexus/factory-domain/production/dispatch/hand'
import type { CommandCaller } from '../../../core/command'
import type { FloorContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { basketPlacesOf } from '../baskets/board-store'
import { atTheCheck, checksOf, qualitySteps } from '../baskets/named-checks'
import { basketScopesOf, basketTeamsOf } from '../baskets/store'
import { leaderTeam } from '../baskets/team'
import { systemView } from '../scans/access'
import type { Reader } from '../scans/store'
import { refuse, type DispatchContext } from './access'
import { dayColumn } from './store'
import { giveDaysOf, givesToday, todayAt } from './gives'

/**
 * S5 N25 — the "own team" check of a hand act (G8; session-5 plan.md § 2 N25 "the server checks own team: another team's basket = warning
 * + reason ("Do it anyway…"); another team's RESTRICTED order = refused"; factory-domain production/dispatch/hand ownTeamOf). Today the
 * floor's lists alone kept a team leader to their own team: an API call could give ANY basket of the site, a restricted one too, to
 * ANY worker of the site, which then opened it for them. Now every hand act of a team leader ON THE FLOOR (give, reassign, take back,
 * a whole order, Start for, Done for; the one Undo is its giver's own, ./order-give.ts) reads here, BEFORE its command, through the tenant's system view (the floor role reads
 * no team, no order):
 *   - the team the caller leads today at the device's site (baskets/team leaderTeam);
 *   - each basket's teams (baskets/store basketTeamsOf: the basket read's one rule) and its order's floor restriction;
 *   - whether the caller was given the basket today (a restricted basket given to the leader is inside their need to know);
 *   - whether the person the act is for is in the caller's team today, or in another one (TeamMember); not asked of somebody who checks and
 *     releases, for baskets that stand at their final check, nor for the whole quality step given to who does its checks (Quality is nobody's team).
 * A step given while no basket stands there yet is judged on all baskets of its work order: another team's restricted order stays refused.
 * A restricted basket of another team refuses at once (409 `refusal/RESTRICTED_OTHER_TEAM`); the warnings come back for the act's
 * command to pass with its other checks in ONE go (platform/overrides passChecks: the audit rows carry `overridden`). The office has
 * no team of its own: none for it (its rights and the brand wall check it, as before).
 */

/** A step of a work order given whole. */
export interface WholeStep {
  readonly workOrderId: string
  readonly operationId: string
}

export interface OwnTeamInput {
  /** The baskets the act touches. */
  readonly bundleIds: readonly string[]
  /** Whole-step acts (no basket named): the work order and step of each; the open baskets standing there are the act's. */
  readonly wholeSteps?: readonly WholeStep[] | undefined
  /** The person the act is for (a give, a start or a done for); null: none (a take back). */
  readonly personId: string | null
}

/** The teams a worker is in today (the open TeamMember rows of their employee; none: an employee-less worker). */
async function teamsOfPerson(db: Reader, workerId: string, day: Date): Promise<string[]> {
  const worker = await db.worker.findUnique({ where: { id: workerId }, select: { employeeId: true } })
  if (!worker?.employeeId) return []
  return (await db.teamMember.findMany({ where: { employeeId: worker.employeeId, since: { lte: day }, OR: [{ until: null }, { until: { gte: day } }] }, select: { teamId: true } })).map((row) => row.teamId)
}

async function checksOnly(db: Reader, floor: FloorContext, baskets: readonly { readonly bundleId: string; readonly operationId: string | null }[], personId: string): Promise<boolean> {
  if ((await atTheCheck(db, baskets)).size !== baskets.length) return false
  const site = await db.site.findUnique({ where: { id: floor.siteId }, select: { companyId: true } })
  return site !== null && (await checksOf(db, { tenantId: floor.tenantId, companyId: site.companyId, siteId: floor.siteId }, personId)).final
}

/** Baskets past their check are given for packing only, and who packs is of no team of its own. */
async function packsHere(db: Reader, floor: FloorContext, personId: string): Promise<boolean> {
  const site = await db.site.findUnique({ where: { id: floor.siteId }, select: { companyId: true } })
  return site !== null && (await checksOf(db, { tenantId: floor.tenantId, companyId: site.companyId, siteId: floor.siteId }, personId)).packs
}

/** Whether every step given whole is a quality step, and the person does the checks there or on the line. */
async function stepsForChecks(db: Reader, floor: FloorContext, steps: readonly WholeStep[], personId: string): Promise<boolean> {
  const ids = [...new Set(steps.map((step) => step.operationId))]
  if (ids.length === 0 || (await qualitySteps(db, ids)).size !== ids.length) return false
  const site = await db.site.findUnique({ where: { id: floor.siteId }, select: { companyId: true } })
  if (site === null) return false
  const does = await checksOf(db, { tenantId: floor.tenantId, companyId: site.companyId, siteId: floor.siteId }, personId)
  return does.final || does.inLine
}

/** The own-team warnings of a floor team leader's hand act (see the file's head); refuses another team's restricted basket. */
export async function ownTeamChecks(caller: CommandCaller, context: DispatchContext, input: OwnTeamInput): Promise<readonly CheckResult[]> {
  if (context.audience !== 'floor') return []
  const floor: FloorContext = context
  const now = serverClock.now()
  const outcome = await systemView(caller).withClient(async (db: Reader) => {
    const team = await leaderTeam(db, floor, now)
    const today = await todayAt(db, floor.siteId, now)
    const named = [...new Set(input.bundleIds)]
    const steps = input.wholeSteps ?? []
    const whole = steps.length > 0 ? (await db.bundle.findMany({ where: { workOrderId: { in: [...new Set(steps.map((step) => step.workOrderId))] }, status: 'ACTIVE' }, select: { id: true } })).map((row) => row.id) : []
    const ids = [...new Set([...named, ...whole])]
    const bundles = ids.length === 0 ? [] : await db.bundle.findMany({ where: { id: { in: ids } }, select: { id: true, workOrderId: true, workOrderSizeId: true } })
    const places = await basketPlacesOf(db, bundles.map((bundle) => bundle.id))
    // A whole-step act touches the baskets standing at that step now.
    const standing = bundles.filter((bundle) => named.includes(bundle.id) || steps.some((step) => step.workOrderId === bundle.workOrderId && places.get(bundle.id)?.operationId === step.operationId))
    // None stands there yet: the work order's own baskets say whose it is.
    const touched = standing.length > 0 ? standing : bundles
    const scopes = await basketScopesOf(db, touched)
    const mine = await givesToday(db, floor.siteId, await giveDaysOf(db, floor.siteId, now), floor.actorId)
    const baskets = touched.map((bundle) => {
      const scope = scopes.get(bundle.id)
      const placed = { bundleId: bundle.id, workOrderId: bundle.workOrderId, operationId: places.get(bundle.id)?.operationId ?? null }
      return { bundleId: bundle.id, teams: scope ? basketTeamsOf(scope.teams, bundle.id) : [], restricted: scope?.restricted ?? false, givenToCaller: mine.some((row) => rowOpens(row, placed)) }
    })
    // The leader giving themself work is never another team's person.
    const theirTeams = input.personId === null || input.personId === floor.actorId ? [] : await teamsOfPerson(db, input.personId, dayColumn(today))
    // The final check is nobody's team's (baskets/read.ts): naming who checks, for baskets that stand at their check, is no loan from another team.
    const forCheck =
      input.personId !== null &&
      theirTeams.length > 0 &&
      (named.length === 0
        ? await stepsForChecks(db, floor, steps, input.personId)
        : touched.length > 0 && touched.every((bundle) => { const place = places.get(bundle.id); return place !== undefined && (place.past || place.operationId === null) })
          ? await packsHere(db, floor, input.personId)
          : touched.length > 0 && (await checksOnly(db, floor, touched.map((bundle) => ({ bundleId: bundle.id, operationId: places.get(bundle.id)?.operationId ?? null })), input.personId)))
    const person = input.personId === null || input.personId === floor.actorId || forCheck ? null : { inTeam: team !== null && theirTeams.includes(team.id), inOtherTeam: theirTeams.some((id) => id !== team?.id) }
    return ownTeamOf({ leaderTeamId: team?.id ?? null, baskets, person })
  })
  if (outcome.refusal) refuse(outcome.refusal)
  return outcome.checks
}
