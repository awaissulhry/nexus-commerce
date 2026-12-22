import type { Prisma } from '@nexus/factory-db'
import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { can, holds, type Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate, businessDayStart, toUtcIso } from '@nexus/factory-domain/core/time'
import { givenBasketsOf, givenRowsOf, personDay } from '@nexus/factory-domain/production/dispatch/hand'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { workerGatesFor } from '../../people/privacy/worker-gate'
import { givenSince, givesToday } from '../dispatch/gives'
import { systemView } from '../scans/access'
import { workerNames, type Reader } from '../scans/store'
import { scanSubjectFor } from '../settings/subject'
import { openWorkOfWorkers } from '../terminal/timing'
import { workOrderWhere } from '../work-orders/scope'
import { orderPictures, rowOf } from './board'
import { basketFacts, basketPlacesOf, ofTeamOrders, onlyTeamBaskets } from './board-store'
import { orderHeadsOf } from './team'
import { toMeasureOf } from './to-measure'

/**
 * S5 N25 (owner round 2026-12-17): GET /production/baskets/hands — who has what, for the office (production.dispatch.view):
 *   ?teamId=    the team's people and every basket they work on or were given today, with the team's own open baskets (what "Give more"
 *               offers) — the person window of Production › Teams
 *   ?bundleId=  the people of the basket's site with their state, and that basket — the basket window's "Give it to"
 * Reads only. The walls: a basket of a customer the reader does not reach is never listed (work-orders/scope workOrderWhere); who works on
 * one is `elsewhere`, never its code. People only where the site names workers and its PERFORMANCE gate is open (as the board's `people`).
 * The floor's own read (./team.ts) is unchanged; the rules of a day (who a give of today hands what) are the domain's, the same for both.
 */
const DISPATCH_VIEW = 'production.dispatch.view' as Permission
/** The people of one site the basket window offers (the board's own limit). */
const PEOPLE_MAX = 200

export interface HandsQuery {
  readonly teamId?: string | undefined
  readonly bundleId?: string | undefined
}

export async function officeHands(caller: CommandCaller, query: HandsQuery) {
  const context = caller.factoryContext
  if (!context || context.audience !== 'office') throw new ForbiddenError()
  const actor = actorOf(context)
  if (!holds(actor, DISPATCH_VIEW)) throw new ForbiddenError()
  const now = serverClock.now()
  const wall: Prisma.BundleWhereInput = { workOrder: { is: workOrderWhere(actor, DISPATCH_VIEW) } }
  return systemView(caller).withClient(async (db) => {
    const about = query.teamId ? await teamAbout(db, query.teamId) : await basketAbout(db, query.bundleId!, wall)
    if (!about || !can(actor, DISPATCH_VIEW, { companyId: about.companyId, siteId: about.siteId })) throw new NotFoundError(query.teamId ? 'Team not found.' : 'Basket not found.')
    const { siteId } = about
    const timezone = (await db.site.findUnique({ where: { id: siteId }, select: { timezone: true } }))?.timezone
    const today = businessDate(now, timezone)
    const dayStart = businessDayStart(today, timezone)
    const answer = { team: about.team, asOf: toUtcIso(now) }

    const named = (await scanSubjectFor(db, siteId)) === 'WORKER' && (await workerGatesFor(db, [siteId])).at(siteId).open
    if (!named) return { ...answer, named, orders: [], people: [], more: false }

    const day = new Date(`${today}T00:00:00.000Z`)
    const members = about.team ? await db.teamMember.findMany({ where: { teamId: about.team.id, since: { lte: day }, OR: [{ until: null }, { until: { gte: day } }] }, orderBy: [{ isLead: 'desc' }, { since: 'asc' }, { id: 'asc' }], select: { employeeId: true } }) : null
    const found = await db.worker.findMany({
      where: { siteId, status: 'ACTIVE', ...(members ? { employeeId: { in: [...new Set(members.map((member) => member.employeeId))] } } : {}) },
      orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
      take: PEOPLE_MAX + 1,
      select: { id: true, employeeId: true, displayName: true },
    })
    const workers = found.slice(0, PEOPLE_MAX)
    const workerIds = workers.map((worker) => worker.id)

    // What each of them has: their open work, and today's gives.
    const openOf = await openWorkOfWorkers(db, siteId, workerIds, now)
    const gives = await givesToday(db, siteId, today)
    const theirs = gives.filter((row) => row.workerId !== null && workerIds.includes(row.workerId))
    const open = [...openOf.values()].flat()
    const reach: Prisma.BundleWhereInput[] = about.team
      ? [
          ofTeamOrders(about.rows),
          { id: { in: [...new Set([...open.map((entry) => entry.bundleId), ...theirs.flatMap((row) => row.bundleIds)])] } },
          { workOrderId: { in: [...new Set(theirs.flatMap((row) => (row.workOrderId && row.bundleIds.length === 0 ? [row.workOrderId] : [])))] } },
        ]
      : [{ id: query.bundleId! }]
    const { facts: reached, more } = await basketFacts(db, { AND: [{ siteId }, wall, { OR: reach }] }, now, { profiles: true })
    const placed = reached.map((fact) => ({ bundleId: fact.bundleId, workOrderId: fact.workOrderId, operationId: fact.ready ? null : fact.operationId }))
    // The team's own baskets and the ones its people have: a split basket of another team that nobody here has leaves the answer.
    const has = new Set([...open.map((entry) => entry.bundleId), ...workerIds.flatMap((workerId) => [...givenBasketsOf(theirs, workerId, placed)])])
    const own = about.team ? new Set((await onlyTeamBaskets(db, about.team.id, about.rows, reached)).map((fact) => fact.bundleId)) : new Set(reached.map((fact) => fact.bundleId))
    const facts = reached.filter((fact) => has.has(fact.bundleId) || own.has(fact.bundleId))

    const givenTo = givenRowsOf(gives, placed.filter((basket) => facts.some((fact) => fact.bundleId === basket.bundleId)))
    const since = await givenSince(db, { siteId, dayStart, given: givenTo })
    const names = await workerNames(db, [...workerIds, ...facts.map((fact) => fact.workerId), ...[...givenTo.values()].map((row) => row.workerId), ...[...since.values()].map((row) => row.byWorkerId)])
    const nameOf = (workerId: string | null) => (workerId ? (names.get(workerId) ?? null) : null)

    const pictures = await orderPictures(caller, db, facts.flatMap((fact) => (fact.salesOrderId ? [{ salesOrderId: fact.salesOrderId, siteId: fact.siteId }] : [])), 'office')
    const heads = await orderHeadsOf(db, facts.flatMap((fact) => (fact.salesOrderId ? [fact.salesOrderId] : [])))
    const measured = await toMeasureOf(db, facts)
    const byOrder = new Map<string | null, (typeof facts)[number][]>()
    for (const fact of facts) if (!fact.ready) byOrder.set(fact.salesOrderId, [...(byOrder.get(fact.salesOrderId) ?? []), fact])
    const orders = [...byOrder.entries()].map(([salesOrderId, baskets]) => {
      const head = salesOrderId ? heads.get(salesOrderId) : undefined
      return {
        salesOrderId,
        customerCode: baskets[0]?.customerCode ?? null,
        picture: salesOrderId ? (pictures.get(salesOrderId) ?? null) : null,
        baskets: baskets.map((fact) => {
          const holder = fact.state === 'WAITING' ? null : nameOf(fact.workerId)
          const give = givenTo.get(fact.bundleId)
          const to = nameOf(give?.workerId ?? null)
          const when = since.get(fact.bundleId)
          return {
            ...rowOf(fact, pictures, holder ? { name: holder, mine: false } : null, measured),
            givenTo: give && to ? { name: to, mine: false, assignmentId: give.id, version: give.version, wholeStep: give.bundleIds.length === 0, at: when ? toUtcIso(when.at) : null, by: nameOf(when?.byWorkerId ?? null) } : null,
          }
        }),
        subject: head?.subject ?? null,
        number: head?.number ?? null,
        due: head?.due ?? null,
      }
    })

    // Signed in on a device today (still or not), and the first sign-in of today.
    const sessions = await db.floorSession.findMany({ where: { siteId, workerId: { in: workerIds }, OR: [{ startedAt: { gte: dayStart } }, { endedAt: null, endsAt: { gt: now } }] }, orderBy: [{ startedAt: 'asc' }, { id: 'asc' }], select: { workerId: true, startedAt: true } })
    const came = new Set(sessions.map((row) => row.workerId))
    const firstIn = new Map<string, Date>()
    for (const row of sessions) if (row.startedAt.getTime() >= dayStart.getTime() && !firstIn.has(row.workerId)) firstIn.set(row.workerId, row.startedAt)

    // Given today, but not a basket of this answer (the basket window names ONE basket; another customer's is never listed): said, no code.
    const listed = new Set(facts.map((fact) => fact.bundleId))
    const handed = await handedOf(db, theirs, workerIds)
    const dayBaskets = facts.map((fact) => ({ bundleId: fact.bundleId, code: fact.code, holderId: fact.state === 'WAITING' ? null : fact.workerId, givenTo: givenTo.get(fact.bundleId)?.workerId ?? null }))
    // The team's people in the team's order (its leader first); a site's by name.
    const placeOf = (employeeId: string | null) => members?.findIndex((member) => member.employeeId === employeeId) ?? 0
    const people = [...workers]
      .sort((a, b) => placeOf(a.employeeId) - placeOf(b.employeeId))
      .map((worker) => {
        const mine = personDay(worker.id, dayBaskets, came.has(worker.id))
        const held = facts.find((fact) => fact.workerId === worker.id && fact.state !== 'WAITING') ?? null
        return {
          key: worker.id,
          employeeId: worker.employeeId,
          name: worker.displayName,
          holds: held ? { bundleId: held.bundleId, code: held.code } : null,
          elsewhere: !held && (openOf.get(worker.id) ?? []).some((entry) => !listed.has(entry.bundleId)),
          working: [...mine.working],
          given: [...mine.given],
          otherGiven: [...(handed.get(worker.id) ?? [])].some((bundleId) => !listed.has(bundleId)),
          signedIn: mine.signedIn,
          signedInAt: firstIn.has(worker.id) ? toUtcIso(firstIn.get(worker.id)!) : null,
        }
      })
    return { ...answer, named, orders, people, more: more || found.length > PEOPLE_MAX }
  })
}

/** Every basket today's gives hand to each of these people now, wherever it is (ids only). */
async function handedOf(db: Reader, gives: Awaited<ReturnType<typeof givesToday>>, workerIds: readonly string[]): Promise<Map<string, Set<string>>> {
  if (gives.length === 0) return new Map()
  const wholeStep = gives.flatMap((row) => (row.workOrderId && row.bundleIds.length === 0 ? [row.workOrderId] : []))
  const bundles = await db.bundle.findMany({ where: { status: 'ACTIVE', OR: [{ id: { in: [...new Set(gives.flatMap((row) => row.bundleIds))] } }, { workOrderId: { in: [...new Set(wholeStep)] } }] }, select: { id: true, workOrderId: true } })
  const places = await basketPlacesOf(db, bundles.map((bundle) => bundle.id))
  const placed = bundles.map((bundle) => ({ bundleId: bundle.id, workOrderId: bundle.workOrderId, operationId: places.get(bundle.id)?.operationId ?? null }))
  return new Map(workerIds.map((workerId) => [workerId, givenBasketsOf(gives, workerId, placed)]))
}

type About = { readonly siteId: string; readonly companyId: string; readonly team: { readonly id: string; readonly name: string } | null; readonly rows: readonly { readonly salesOrderId: string; readonly bundleIds: readonly string[] }[] }

async function teamAbout(db: Reader, teamId: string): Promise<About | null> {
  const team = await db.team.findUnique({ where: { id: teamId }, select: { id: true, name: true, siteId: true, companyId: true } })
  if (!team) return null
  const rows = await db.orderTeam.findMany({ where: { teamId, endedAt: null }, select: { salesOrderId: true, bundleIds: true } })
  return { siteId: team.siteId, companyId: team.companyId, team: { id: team.id, name: team.name }, rows }
}

/** The basket inside the reader's wall, or null (not found: another customer's basket is never said to exist). */
async function basketAbout(db: Reader, bundleId: string, wall: Prisma.BundleWhereInput): Promise<About | null> {
  const bundle = await db.bundle.findFirst({ where: { AND: [{ id: bundleId }, wall] }, select: { siteId: true, workOrder: { select: { companyId: true } } } })
  return bundle ? { siteId: bundle.siteId, companyId: bundle.workOrder.companyId, team: null, rows: [] } : null
}
