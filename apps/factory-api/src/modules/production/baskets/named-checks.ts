import { holds, type Grant } from '@nexus/factory-domain/core/permissions'
import { rowOpens } from '@nexus/factory-domain/production/dispatch/hand'
import { QUALITY_GARMENTS_RELEASE, QUALITY_INSPECTIONS_RECORD } from '@nexus/factory-domain/quality/final/permissions'
import { floorGrantsOf, isLiveSession } from '../../../platform/auth/floor/store'
import { identityOf, makerCheck } from '../../quality/final/facts'
import { makersOf } from '../../quality/final/store'
import type { givesToday } from '../dispatch/gives'
import { workerNames, type Reader } from '../scans/store'

/**
 * Need to know at the final check. A basket of a restricted order opens only for the team leader and for who was given it by name today (./read.ts).
 * At its quality step that is somebody of Quality, who is in no list of the leader's team: so the leader reads which of the team's restricted baskets
 * wait for a check that nobody can open, and who of Quality is signed in now to be named. Naming them is the ordinary give of today; nobody gets a
 * right, and the wall asks what it asked before.
 *
 *   waits    the basket stands at its quality step, and nobody who may check and release was given it today; never at a site that names no workers (a give
 *            is refused there, and the final check of the order asks for no name: quality/final/named-only)
 *   people   who may check and release here, signed in now, and made none of its garments (they could not sign it): by name only where the site names
 *            workers, as "Who can do it now" of a release does (quality/final/who-clears)
 */

export interface NamedCheckBasket {
  readonly bundleId: string
  readonly workOrderId: string
  readonly operationId: string | null
  readonly code: string
}

const mayCheck = (grants: readonly Grant[], tenantId: string, siteId: string): boolean => {
  const actor = { audience: 'floor', tenantId, siteId, grants } as const
  return holds(actor, QUALITY_INSPECTIONS_RECORD) && holds(actor, QUALITY_GARMENTS_RELEASE)
}

/** Whether this worker checks and releases garments at the site. */
export async function checksGarments(db: Reader, place: { readonly tenantId: string; readonly companyId: string; readonly siteId: string }, workerId: string): Promise<boolean> {
  const worker = await db.worker.findFirst({ where: { id: workerId, siteId: place.siteId, status: 'ACTIVE' }, select: { id: true, pinMustChange: true } })
  return worker !== null && mayCheck(await floorGrantsOf(db, worker, place), place.tenantId, place.siteId)
}

/** The baskets of these that stand at a quality step. */
export async function atTheCheck(db: Reader, baskets: readonly Pick<NamedCheckBasket, 'bundleId' | 'operationId'>[]): Promise<ReadonlySet<string>> {
  const ids = [...new Set(baskets.flatMap((basket) => (basket.operationId ? [basket.operationId] : [])))]
  if (ids.length === 0) return new Set()
  const steps = new Set((await db.workOrderOperation.findMany({ where: { id: { in: ids }, workCentre: { kind: 'INSPECTION' } }, select: { id: true } })).map((row) => row.id))
  return new Set(baskets.filter((basket) => basket.operationId !== null && steps.has(basket.operationId)).map((basket) => basket.bundleId))
}

export async function namedChecks(
  db: Reader,
  input: { readonly tenantId: string; readonly siteId: string; /** The team's own restricted baskets at their quality step. */ readonly baskets: readonly NamedCheckBasket[]; readonly gives: Awaited<ReturnType<typeof givesToday>>; readonly namesWorkers: boolean; readonly now: Date },
) {
  const { tenantId, siteId, baskets, now } = input
  if (baskets.length === 0 || !input.namesWorkers) return []
  const orders = new Map((await db.workOrder.findMany({ where: { id: { in: [...new Set(baskets.map((basket) => basket.workOrderId))] } }, select: { id: true, number: true, companyId: true } })).map((row) => [row.id, row]))
  const known = new Map<string, boolean>()
  const checks = async (workerId: string, companyId: string): Promise<boolean> => {
    const key = `${companyId}|${workerId}`
    if (!known.has(key)) known.set(key, await checksGarments(db, { tenantId, companyId, siteId }, workerId))
    return known.get(key)!
  }
  const sessions = (await db.floorSession.findMany({ where: { siteId, endedAt: null }, select: { workerId: true, endedAt: true, idleExpiresAt: true, endsAt: true } })).filter((session) => isLiveSession(session, now))
  const signedIn = [...new Set(sessions.map((session) => session.workerId))]
  const names = await workerNames(db, signedIn)
  const free = new Map<string, readonly string[]>()
  const peopleFor = async (order: { readonly id: string; readonly number: string; readonly companyId: string }) => {
    if (!free.has(order.id)) {
      const makers = await makersOf(db, order.id)
      const people: string[] = []
      for (const workerId of signedIn) if ((await checks(workerId, order.companyId)) && !makerCheck(await identityOf(db, { workerId, userId: null }), makers, order.number).made) people.push(workerId)
      free.set(order.id, people)
    }
    return free.get(order.id)!.flatMap((key) => (names.has(key) ? [{ key, name: names.get(key)! }] : []))
  }
  const waiting: { bundleId: string; code: string; people: { key: string; name: string }[] }[] = []
  for (const basket of baskets) {
    const order = orders.get(basket.workOrderId)
    if (!order) continue
    const opened = input.gives.filter((row) => row.workerId !== null && rowOpens(row, basket))
    let named = false
    for (const row of opened) named ||= await checks(row.workerId!, order.companyId)
    if (!named) waiting.push({ bundleId: basket.bundleId, code: basket.code, people: await peopleFor(order) })
  }
  return waiting
}
