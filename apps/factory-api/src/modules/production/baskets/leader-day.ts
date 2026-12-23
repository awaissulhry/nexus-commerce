import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import type { LateState } from '@nexus/factory-domain/production/baskets/signals'
import { kindKey, mayBeLate, momentOf, proposeTeamShares, shiftLeft, type LeaderShift, type TeamHand, type TeamShare, type TeamWaiting } from '@nexus/factory-domain/production/baskets/leader-day'
import { qualificationCheck } from '../../people/skills/check'
import { holdsNow } from '../now/facts'
import type { Reader } from '../scans/store'
import { basketFacts, type BasketFact, type BoardDepartment } from './board-store'

/**
 * The team leader's day, a part of GET /production/baskets/team (./team.ts; the rules: factory-domain production/baskets/leader-day):
 *
 *   moment, shift   START · MIDDLE · END of the shift the leader is in: the team's line's calendar, else the site's; a day whose calendar
 *                   names no shift counts from 8:00 to 18:00 at the site
 *                   A night shift is ONE day, the day it began: who came before midnight is here, what was given stays given (./work-day.ts)
 *   here, missing   who signed in on a device today, of the team (a number); where the site names nobody: who is signed in now
 *   plan            the team's own baskets for today: promised for today or before and not finished, and the ones finished today
 *                   Of who did not come nothing more is said: no reason, and not that one is known
 *   shares          who could take the baskets that wait and nobody has: a proposal, never a give. Left out: a basket on hold, and one
 *                   with an open problem (it cannot be worked on), and a restricted order of no team or another one (need to know)
 *                   A restricted basket at its quality step is left out too: somebody of Quality is named for it (./named-checks.ts)
 *   offers          the baskets of ONE person, proposed to the others: somebody who is missing today, or goes home. All of the people who
 *                   are not here are proposed together, so two of them never fill the same hands
 *   mayBeLate       the team's baskets that are late or may be, each with why and the departments that still follow
 *   answers         what the office answered to "Will be late" on a basket of the team in the last two days
 *
 * A name and a person's basket stand only where the site names workers: elsewhere there is no proposal at all. No number of one person
 * leaves here (how many baskets somebody has only orders the proposal). No money, no customer.
 */

/** How long an answer of the office stays on the leader's page (each phone hides it once it was seen there). */
const ANSWER_MS = 2 * 86_400_000
/** How far back "did this product before" looks, and the most rows it reads. */
const DID = Object.freeze({ ms: 180 * 86_400_000, rows: 2_000 })
/** The most baskets of one person, or of all who are missing, that are offered at once (the give's own limit). */
const OFFERS = 50
/** The most skill checks of one read; past them the proposal stands as it is, and the give itself asks. */
const CHECKS = 40

export interface LeaderDayInput {
  readonly team: { readonly id: string; readonly lineId: string | null }
  readonly siteId: string
  readonly timezone: string | null
  readonly today: BusinessDate
  /** The work day: the day the shift began (./work-day.ts), and from when on it counts. */
  readonly workDay: BusinessDate
  readonly dayStart: Date
  readonly shift: LeaderShift | null
  readonly now: Date
  readonly leaderId: string
  readonly deviceId: string
  /** The team's own baskets; `nobodys`: the ones of orders no team has (they are shared out from here too). */
  readonly own: readonly BasketFact[]
  /** The team's restricted baskets that stand at their quality step: a team mate is no proposal for them (./named-checks.ts). */
  readonly namedOnly: ReadonlySet<string>
  readonly nobodys: readonly BasketFact[]
  readonly departments: readonly BoardDepartment[]
  /** The orders of the team (its open rows), as a Bundle scope. */
  readonly ofTeam: Parameters<typeof basketFacts>[1]
  /** The basket is out on a give of today, to this worker. */
  readonly givenTo: ReadonlyMap<string, { readonly workerId: string | null }>
  readonly workers: readonly { readonly id: string; readonly employeeId: string | null }[]
  /** The workers who signed in today; null: the site names nobody. */
  readonly cameToday: ReadonlySet<string> | null
  readonly signedInNow: ReadonlySet<string>
  /** The leader's own number of missing people today; null: not set. */
  readonly missingSet: number | null
}

/** The products each of these people did before, with the department (kindKey). */
async function didBefore(db: Reader, input: LeaderDayInput, styleIds: readonly string[]): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>()
  if (styleIds.length === 0 || input.workers.length === 0) return out
  const rows = await db.operationScan.findMany({
    where: { siteId: input.siteId, workerId: { in: input.workers.map((worker) => worker.id) }, kind: 'REPORT', serverTime: { gte: new Date(input.now.getTime() - DID.ms) }, workOrder: { is: { styleId: { in: [...styleIds] } } } },
    distinct: ['workerId', 'workOrderOperationId'],
    orderBy: [{ serverTime: 'desc' }, { id: 'desc' }],
    take: DID.rows,
    select: { workerId: true, workOrderOperationId: true, workOrder: { select: { styleId: true } } },
  })
  const steps = await db.workOrderOperation.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.workOrderOperationId))] } }, select: { id: true, routingOperation: { select: { departmentId: true } }, libraryOperation: { select: { departmentId: true } } } })
  const departmentOf = new Map(steps.map((step) => [step.id, step.routingOperation?.departmentId ?? step.libraryOperation?.departmentId ?? null]))
  for (const row of rows) {
    if (!row.workerId) continue
    out.set(row.workerId, (out.get(row.workerId) ?? new Set()).add(kindKey(row.workOrder.styleId, departmentOf.get(row.workOrderOperationId) ?? null)))
  }
  return out
}

/** Who has a basket now: the person who works on it (or paused it), else the one it was given to today. */
const holderOf = (fact: BasketFact, input: LeaderDayInput): string | null => (fact.state !== 'WAITING' ? fact.workerId : null) ?? input.givenTo.get(fact.bundleId)?.workerId ?? null

/** A person as the team's list names them everywhere: by their `key`. */
const keyed = ({ bundleId, workerId, unfit }: TeamShare) => ({ bundleId, key: workerId, unfit })

async function proposals(db: Reader, input: LeaderDayInput, facts: readonly BasketFact[]) {
  const mates = new Set(input.workers.map((worker) => worker.id))
  const { holds } = await holdsNow(db, [...new Set(facts.map((fact) => fact.workOrderId))], facts.map((fact) => fact.bundleId))
  const held = new Set(holds.flatMap((hold) => (hold.workOrderId ? [hold.workOrderId] : hold.bundleIds)))
  // Need to know: a restricted order is offered only inside its own team; one no team has yet is not offered at all.
  const known = (fact: BasketFact) => !fact.restricted || fact.teams.some((one) => one.id === input.team.id)
  const workable = facts.filter((fact) => known(fact) && !fact.ready && !fact.onHold && !held.has(fact.bundleId) && !held.has(fact.workOrderId))
  const free = workable.filter((fact) => fact.state === 'WAITING' && fact.problem === null && !input.givenTo.has(fact.bundleId) && !input.namedOnly.has(fact.bundleId))
  const theirs = workable.filter((fact) => mates.has(holderOf(fact, input) ?? ''))
  // Where the site names nobody there is no proposal; that baskets wait is said all the same.
  if (!input.cameToday || (free.length === 0 && theirs.length === 0)) return { shares: [], waits: free.length, offers: [] }
  const came = input.cameToday

  const styleOf = new Map((await db.workOrder.findMany({ where: { id: { in: [...new Set([...free, ...theirs].map((fact) => fact.workOrderId))] } }, select: { id: true, styleId: true } })).map((row) => [row.id, row.styleId]))
  const did = await didBefore(db, input, [...new Set([...styleOf.values()].filter((id): id is string => id !== null))])
  const employees = input.workers.flatMap((worker) => (worker.employeeId ? [worker.employeeId] : []))
  const departments = await db.employeeDepartment.findMany({ where: { employeeId: { in: employees }, until: null }, select: { employeeId: true, departmentId: true } })
  // Who is not set up for a step, asked only of who is proposed for it: the rule's own check, so "Give all" rarely has to ask for a reason.
  const checked = new Set<string>()
  const notFor = new Map<string, Set<string>>()
  const checkedShares = async (leaves: ReadonlySet<string>, waiting: readonly TeamWaiting[], limit?: number) => {
    for (;;) {
      const shares = proposeTeamShares(hands(leaves), waiting, limit)
      const pairs = shares.flatMap((share) => {
        const operationId = waiting.find((basket) => basket.bundleId === share.bundleId)?.operationId
        return share.workerId && operationId && !checked.has(`${share.workerId}|${operationId}`) ? [{ workerId: share.workerId, operationId }] : []
      })
      if (pairs.length === 0 || checked.size >= CHECKS) return shares
      for (const { workerId, operationId } of pairs) {
        if (checked.has(`${workerId}|${operationId}`)) continue
        checked.add(`${workerId}|${operationId}`)
        const { decision } = await qualificationCheck(db, { workerId, workOrderOperationId: operationId }, { names: 'DISPLAY', now: input.now })
        if (decision !== 'ALLOW') notFor.set(workerId, (notFor.get(workerId) ?? new Set()).add(operationId))
      }
    }
  }
  const hands = (leaves: ReadonlySet<string>): TeamHand[] =>
    input.workers.map((worker) => ({
      workerId: worker.id,
      here: came.has(worker.id) && !leaves.has(worker.id),
      self: worker.id === input.leaderId,
      departmentIds: departments.filter((row) => row.employeeId === worker.employeeId).map((row) => row.departmentId),
      has: theirs.filter((fact) => holderOf(fact, input) === worker.id).length,
      did: did.get(worker.id) ?? new Set<string>(),
      notFor: notFor.get(worker.id) ?? new Set<string>(),
    }))
  const waiting = (fact: BasketFact): TeamWaiting => ({ bundleId: fact.bundleId, first: fact.first, late: fact.lateBy, due: fact.promised, since: fact.since ? toUtcIso(fact.since) : null, departmentId: fact.department?.id ?? null, styleId: styleOf.get(fact.workOrderId) ?? null, operationId: fact.operationId })

  // First what waits: it is what the leader shares out each day.
  const shares = await checkedShares(new Set(), free.map(waiting))
  const away = new Set(input.workers.filter((worker) => !came.has(worker.id)).map((worker) => worker.id))
  const offer = (from: ReadonlySet<string>) => checkedShares(from, theirs.filter((fact) => from.has(holderOf(fact, input)!)).map(waiting), OFFERS)
  const offered = await offer(away)
  for (const worker of input.workers) if (!away.has(worker.id)) offered.push(...(await offer(new Set([worker.id]))))
  const fromOf = new Map(theirs.map((fact) => [fact.bundleId, holderOf(fact, input)!]))
  return {
    shares: shares.map(keyed),
    waits: free.length,
    offers: input.workers.flatMap((worker) => {
      const shares = offered.filter((share) => fromOf.get(share.bundleId) === worker.id)
      return shares.length > 0 ? [{ key: worker.id, away: away.has(worker.id), shares: shares.map(keyed) }] : []
    }),
  }
}

/** The team's own baskets of work that was completed today: the day's list keeps them, though live work no longer does. */
async function completedToday(db: Reader, input: LeaderDayInput): Promise<number> {
  const { facts } = await basketFacts(db, { AND: [input.ofTeam, { workOrder: { is: { status: { in: ['COMPLETED', 'CLOSED'] }, completedAt: { gte: input.dayStart } } } }] }, input.now, {}, true)
  return facts.filter((fact) => fact.finishedAt !== null && fact.finishedAt.getTime() >= input.dayStart.getTime() && (fact.teams.length === 0 || fact.teams.some((team) => team.id === input.team.id))).length
}

const LATE = { id: true, workOrderId: true, bundleId: true, days: true, reason: true, state: true, answeredAt: true, createdAt: true, workerId: true, deviceId: true } as const

const lookOf = (department: BoardDepartment) => ({ id: department.id, number: department.number, name: department.name, shortName: department.shortName, tone: department.tone, icon: department.icon, nameI18n: department.nameI18n })

export async function leaderDay(db: Reader, input: LeaderDayInput) {
  const { shift } = input
  const facts = [...input.own, ...input.nobodys]
  const here = input.cameToday ? input.workers.filter((worker) => input.cameToday!.has(worker.id)).length : input.workers.filter((worker) => input.signedInNow.has(worker.id)).length

  const done = input.own.filter((fact) => fact.finishedAt !== null && fact.finishedAt.getTime() >= input.dayStart.getTime()).length + (await completedToday(db, input))
  const open = input.own.filter((fact) => !fact.ready && fact.promised !== null && fact.promised <= input.workDay).length

  // Newest first: a warning told again after an answer stands before that answer.
  const warnings = facts.length === 0 ? [] : await db.floorLateWarning.findMany({ where: { siteId: input.siteId, workOrderId: { in: [...new Set(facts.map((fact) => fact.workOrderId))] }, OR: [{ state: 'OPEN' }, { answeredAt: { gte: new Date(input.now.getTime() - ANSWER_MS) } }] }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: LATE })
  const warningOf = (fact: BasketFact) => warnings.find((row) => row.workOrderId === fact.workOrderId && (row.bundleId === null || row.bundleId === fact.bundleId)) ?? null
  const told = (fact: BasketFact) => {
    const warning = warningOf(fact)
    return warning !== null && (warning.state === 'OPEN' || (warning.answeredAt !== null && warning.answeredAt.getTime() >= input.dayStart.getTime()))
  }
  const newest = new Map(facts.map((fact) => [warningOf(fact)?.id ?? '', fact] as const).reverse())

  const looks = new Map(input.departments.map((department) => [department.id, department]))
  const left = shiftLeft(shift, input.now)
  const late = input.own.flatMap((fact) => {
    const ahead = fact.route.filter((step) => step.state !== 'DONE' && step.state !== 'SKIPPED')
    const why = fact.ready ? null : mayBeLate({ late: fact.lateBy, promised: fact.promised, today: input.today, stepsLeft: ahead.length, left, told: told(fact) })
    if (!why) return []
    const then = [...new Set(ahead.map((step) => step.departmentId).filter((id): id is string => id !== null && id !== fact.department?.id))]
    return [{ bundleId: fact.bundleId, why, first: fact.first, days: fact.lateBy?.days ?? 0, due: fact.promised, then: then.flatMap((id) => (looks.has(id) ? [lookOf(looks.get(id)!)] : [])) }]
  })
  late.sort((a, b) => Number(b.why === 'DAY_OVER') - Number(a.why === 'DAY_OVER') || b.days - a.days || ((a.due ?? '') < (b.due ?? '') ? -1 : (a.due ?? '') > (b.due ?? '') ? 1 : 0) || (a.bundleId < b.bundleId ? -1 : 1))

  return {
    moment: momentOf(shift, input.now),
    shift: shift ? { start: toUtcIso(shift.start), end: toUtcIso(shift.end) } : null,
    today: input.today,
    here,
    missing: input.missingSet ?? input.workers.length - here,
    plan: { done, open },
    ...(await proposals(db, input, facts)),
    mayBeLate: late.map(({ bundleId, why, then }) => ({ bundleId, why, then })),
    late: warnings.flatMap((warning) => {
      const fact = newest.get(warning.id)
      if (!fact) return []
      return [{ id: warning.id, bundleId: fact.bundleId, whole: warning.bundleId === null, code: fact.code, days: warning.days, reason: warning.reason, state: warning.state as LateState, mine: warning.workerId !== null ? warning.workerId === input.leaderId : warning.deviceId === input.deviceId, day: fact.promised, toldAt: toUtcIso(warning.createdAt), answeredAt: warning.answeredAt ? toUtcIso(warning.answeredAt) : null }]
    }),
  }
}
export type LeaderDay = Awaited<ReturnType<typeof leaderDay>>
