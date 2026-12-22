import { givenBasketsOf } from '@nexus/factory-domain/production/dispatch/hand'
import { businessDate, businessDayStart } from '@nexus/factory-domain/core/time'
import type { Stretch } from '@nexus/factory-domain/production/terminal/rules'
import type { BasketFact } from '../baskets/board-store'
import { basketNameOfCode } from '../baskets/name'
import { openWorkOfWorkers } from '../terminal/timing'
import type { Reader } from '../scans/store'
import type { HandsNow } from './hands'

/**
 * The people of these sites as "Give them to" lists them: what each has in hand now and was given today, the departments they can work in,
 * their teams of today. Asked only for sites that show names in the office (the caller's gate); a basket outside the reader's customers is
 * never named, only that they work elsewhere. What a person HAS, never how much they did.
 */
export interface PersonNow {
  readonly workerId: string
  readonly siteId: string
  readonly employeeId: string | null
  readonly name: string
  readonly departmentIds: string[]
  readonly teams: string[]
  readonly teamIds: string[]
  /** The baskets they have open now: since when, and whether they paused it. */
  readonly works: { readonly bundleId: string; readonly name: string; readonly since: Date; readonly paused: boolean }[]
  /** The baskets given to them today that they have not opened. */
  readonly given: { readonly bundleId: string; readonly name: string }[]
  readonly elsewhere: boolean
  readonly signedIn: boolean
}

/** The most people of one site a list names. */
export const PEOPLE_MAX = 200

/** Since when they have it as it is now: worked on since its start, or paused since its last pause. */
const sinceOf = (stretch: Stretch): Date => (stretch.open === 'PAUSED' ? (stretch.pauses.at(-1)?.at ?? stretch.startedAt) : stretch.startedAt)

export async function peopleNow(db: Reader, sites: readonly { readonly id: string; readonly timezone: string | null }[], facts: readonly BasketFact[], hands: HandsNow, now: Date): Promise<PersonNow[]> {
  const out: PersonNow[] = []
  for (const site of sites) {
    const zone = site.timezone ?? undefined
    const today = businessDate(now, zone)
    const day = new Date(`${today}T00:00:00.000Z`)
    const workers = await db.worker.findMany({ where: { siteId: site.id, status: 'ACTIVE' }, orderBy: [{ displayName: 'asc' }, { id: 'asc' }], take: PEOPLE_MAX, select: { id: true, employeeId: true, displayName: true } })
    if (workers.length === 0) continue
    const workerIds = workers.map((worker) => worker.id)
    const employeeIds = workers.flatMap((worker) => (worker.employeeId ? [worker.employeeId] : []))
    const openOf = await openWorkOfWorkers(db, site.id, workerIds, now)
    const departments = await db.employeeDepartment.findMany({ where: { employeeId: { in: employeeIds }, until: null }, select: { employeeId: true, departmentId: true } })
    const members = await db.teamMember.findMany({ where: { employeeId: { in: employeeIds }, siteId: site.id, since: { lte: day }, OR: [{ until: null }, { until: { gte: day } }], team: { status: 'ACTIVE' } }, select: { employeeId: true, team: { select: { id: true, name: true } } } })
    const sessions = new Set((await db.floorSession.findMany({ where: { siteId: site.id, workerId: { in: workerIds }, OR: [{ startedAt: { gte: businessDayStart(today, zone) } }, { endedAt: null, endsAt: { gt: now } }] }, select: { workerId: true } })).map((row) => row.workerId))
    const own = facts.filter((fact) => fact.siteId === site.id && !fact.ready)
    const placed = own.map((fact) => ({ bundleId: fact.bundleId, workOrderId: fact.workOrderId, operationId: fact.operationId }))
    const codeOf = new Map(own.map((fact) => [fact.bundleId, basketNameOfCode(fact.code)]))
    const gives = hands.gives.filter((row) => row.siteId === site.id)
    for (const worker of workers) {
      const stretches = new Map((openOf.get(worker.id) ?? []).map((entry) => [entry.bundleId, entry.stretch]))
      const open = [...stretches.keys()]
      const given = [...givenBasketsOf(gives, worker.id, placed)].filter((bundleId) => !open.includes(bundleId))
      out.push({
        workerId: worker.id,
        siteId: site.id,
        employeeId: worker.employeeId,
        name: worker.displayName,
        departmentIds: [...new Set(departments.filter((row) => row.employeeId === worker.employeeId).map((row) => row.departmentId))],
        teams: [...new Set(members.filter((row) => row.employeeId === worker.employeeId).map((row) => row.team.name))],
        teamIds: [...new Set(members.filter((row) => row.employeeId === worker.employeeId).map((row) => row.team.id))],
        works: open.flatMap((bundleId) => (codeOf.has(bundleId) ? [{ bundleId, name: codeOf.get(bundleId)!, since: sinceOf(stretches.get(bundleId)!), paused: stretches.get(bundleId)!.open === 'PAUSED' }] : [])),
        given: given.map((bundleId) => ({ bundleId, name: codeOf.get(bundleId)! })),
        elsewhere: open.some((bundleId) => !codeOf.has(bundleId)),
        signedIn: sessions.has(worker.id),
      })
    }
  }
  return out
}
