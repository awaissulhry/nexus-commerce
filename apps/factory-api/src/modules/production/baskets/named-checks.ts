import type { Prisma } from '@nexus/factory-db'
import { holds, type Grant } from '@nexus/factory-domain/core/permissions'
import { QUALITY_GARMENTS_RELEASE, QUALITY_INSPECTIONS_RECORD } from '@nexus/factory-domain/quality/final/permissions'
import { QUALITY_INPROCESS_RECORD } from '@nexus/factory-domain/quality/inprocess/permissions'
import { SHIPPING_PACK } from '@nexus/factory-domain/shipping/permissions'
import { floorGrantsOf, isLiveSession } from '../../../platform/auth/floor/store'
import { identityOf, makerCheck } from '../../quality/final/facts'
import { makersOf } from '../../quality/final/store'
import type { givesToday } from '../dispatch/gives'
import { workerNames, type Reader } from '../scans/store'
import { madeAlone } from '../../quality/final/alone'

/**
 * Need to know at Quality's checks. A basket of a restricted order opens only for the team leader and for who was given it by name today (./read.ts), and so
 * do the checks on it, on the line and at the end (quality/final/named-only). Who does them is of Quality, in no list of the leader's team: so the leader
 * reads which of the team's restricted orders have nobody named for today, and who of Quality is signed in now.
 *
 * Naming them is an ordinary give of today, of the order's QUALITY STEP: one name covers the checks on the line, the baskets that stand at that step or
 * come to it later in the day, and the release after it. It takes no basket from who works on it, and nobody gets a right.
 *
 *   CHECK    a basket waits at its quality step (or its release does), and nobody who may check and release may open it
 *   IN_LINE  nothing of the customer's order waits there yet, and nobody who does the checks on the line is named for it: one row, only while somebody of Quality is here to be named.
 *            It stands before the first basket too (uncutOf): the cutting is checked before there are tickets; the row has the work order's number then
 *   away     who was named is not signed in now, and somebody else of Quality is: the row comes back, to name them too
 *   people   who may do it, signed in now, and made none of the garments (they could not sign them). Never at a site that names no workers (a give to a
 *            person is refused there, and the checks ask for no name)
 */

export interface NamedCheckBasket {
  readonly bundleId: string
  readonly workOrderId: string
  readonly salesOrderId: string | null
  readonly operationId: string | null
  readonly code: string
  /** Nothing is cut yet: `bundleId` and `code` are the work order's. */
  readonly uncut?: true
}

/**
 * A restricted order that no team has: any leader of the site may name who checks it. Its status says nothing here: one that is partly shipped has work left,
 * and one that was delivered can have a garment back that is mended (a work order of its own). Who reads this asks for work orders in work.
 */
export const RESTRICTED_WITHOUT_TEAM = { floorRestricted: true, status: { not: 'CANCELLED' }, orderTeams: { none: { endedAt: null } } } satisfies Prisma.SalesOrderWhereInput

interface Checks {
  /** Checks and releases garments. */
  readonly final: boolean
  /** Does the checks on the line, and leads no team (a leader has their own orders). */
  readonly inLine: boolean
  /** Packs, and leads no team. */
  readonly packs: boolean
}
const NONE: Checks = { final: false, inLine: false, packs: false }

/** What this worker may check at the site. */
export async function checksOf(db: Reader, place: { readonly tenantId: string; readonly companyId: string; readonly siteId: string }, workerId: string): Promise<Checks> {
  const worker = await db.worker.findFirst({ where: { id: workerId, siteId: place.siteId, status: 'ACTIVE' }, select: { id: true, pinMustChange: true } })
  if (worker === null) return NONE
  const grants: readonly Grant[] = await floorGrantsOf(db, worker, place)
  const actor = { audience: 'floor', tenantId: place.tenantId, siteId: place.siteId, grants } as const
  return {
    final: holds(actor, QUALITY_INSPECTIONS_RECORD) && holds(actor, QUALITY_GARMENTS_RELEASE),
    inLine: holds(actor, QUALITY_INPROCESS_RECORD) && !holds(actor, 'floor.lead'),
    packs: holds(actor, SHIPPING_PACK) && !holds(actor, 'floor.lead'),
  }
}

/** The baskets of these that stand at a quality step. */
export async function atTheCheck(db: Reader, baskets: readonly Pick<NamedCheckBasket, 'bundleId' | 'operationId'>[]): Promise<ReadonlySet<string>> {
  const steps = await qualitySteps(db, [...new Set(baskets.flatMap((basket) => (basket.operationId ? [basket.operationId] : [])))])
  return new Set(baskets.filter((basket) => basket.operationId !== null && steps.has(basket.operationId)).map((basket) => basket.bundleId))
}

/** Of these steps, those that are a quality step. */
export async function qualitySteps(db: Reader, operationIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (operationIds.length === 0) return new Set()
  return new Set((await db.workOrderOperation.findMany({ where: { id: { in: [...operationIds] }, workCentre: { kind: 'INSPECTION' } }, select: { id: true } })).map((row) => row.id))
}

/** The team's restricted orders that nothing is cut of yet, each work order in the place of a basket. */
export async function uncutOf(db: Reader, team: { readonly siteId: string; readonly teamId: string }): Promise<NamedCheckBasket[]> {
  const has = (await db.orderTeam.findMany({ where: { siteId: team.siteId, teamId: team.teamId, endedAt: null }, select: { salesOrderId: true } })).map((row) => row.salesOrderId)
  const orders = (await db.salesOrder.findMany({ where: { OR: [{ id: { in: has }, floorRestricted: true }, RESTRICTED_WITHOUT_TEAM] }, select: { id: true } })).map((order) => order.id)
  if (orders.length === 0) return []
  const cells = await db.workOrderSize.findMany({ where: { salesOrderLine: { is: { orderId: { in: orders } } }, workOrder: { is: { siteId: team.siteId, status: { in: ['RELEASED', 'IN_PROGRESS', 'ON_HOLD'] } } } }, select: { workOrderId: true, workOrder: { select: { number: true } }, salesOrderLine: { select: { orderId: true } } }, orderBy: { workOrderId: 'asc' } })
  const cut = new Set(cells.length === 0 ? [] : (await db.bundle.findMany({ where: { workOrderId: { in: [...new Set(cells.map((cell) => cell.workOrderId))] }, status: 'ACTIVE' }, distinct: ['workOrderId'], select: { workOrderId: true } })).map((bundle) => bundle.workOrderId))
  const out = new Map<string, NamedCheckBasket>()
  for (const cell of cells) if (!cut.has(cell.workOrderId)) out.set(`${cell.workOrderId}|${cell.salesOrderLine?.orderId}`, { bundleId: cell.workOrderId, workOrderId: cell.workOrderId, salesOrderId: cell.salesOrderLine?.orderId ?? null, operationId: null, code: cell.workOrder.number, uncut: true })
  return [...out.values()]
}

export async function namedChecks(
  db: Reader,
  input: {
    readonly tenantId: string
    readonly siteId: string
    /** The team's own restricted baskets in work, and which of them wait for the final check or its release. */
    readonly baskets: readonly NamedCheckBasket[]
    readonly checkHere: ReadonlySet<string>
    readonly gives: Awaited<ReturnType<typeof givesToday>>
    readonly namesWorkers: boolean
    readonly now: Date
  },
) {
  const { tenantId, siteId, now } = input
  if (input.baskets.length === 0 || !input.namesWorkers) return []
  const orders = await db.workOrder.findMany({ where: { id: { in: [...new Set(input.baskets.map((basket) => basket.workOrderId))] } }, select: { id: true, number: true, companyId: true } })
  const steps = await db.workOrderOperation.findMany({ where: { workOrderId: { in: orders.map((order) => order.id) }, workCentre: { kind: 'INSPECTION' } }, select: { id: true, workOrderId: true }, orderBy: { seq: 'asc' } })
  const known = new Map<string, Checks>()
  const checks = async (workerId: string, companyId: string): Promise<Checks> => {
    const key = `${companyId}|${workerId}`
    if (!known.has(key)) known.set(key, await checksOf(db, { tenantId, companyId, siteId }, workerId))
    return known.get(key)!
  }
  const sessions = (await db.floorSession.findMany({ where: { siteId, endedAt: null }, select: { workerId: true, endedAt: true, idleExpiresAt: true, endsAt: true } })).filter((session) => isLiveSession(session, now))
  const signedIn = [...new Set(sessions.map((session) => session.workerId))]
  const names = await workerNames(db, signedIn)
  const waiting: { kind: 'CHECK' | 'IN_LINE'; bundleId: string; code: string; uncut?: true; away?: true; operationId: string; people: { key: string; name: string }[] }[] = []
  const peopleOf = async (order: (typeof orders)[number], right: keyof Checks) => {
    const makers = await makersOf(db, order.id)
    const people: { key: string; name: string }[] = []
    for (const key of signedIn) {
      if (!(await checks(key, order.companyId))[right] || !names.has(key)) continue
      const identity = await identityOf(db, { workerId: key, userId: null })
      if (!makerCheck(identity, makers, order.number).made || (await madeAlone(db, { identity, workOrderIds: [order.id], permission: QUALITY_INSPECTIONS_RECORD }))) people.push({ key, name: names.get(key)! })
    }
    return people
  }
  // A customer's order can be made in several work orders: a name for one of them covers the checks on the line of all.
  const inLine = new Map<string, { named: boolean; here: boolean; readonly order: (typeof orders)[number]; readonly basket: NamedCheckBasket; readonly step: string }>()
  for (const order of orders) {
    const baskets = input.baskets.filter((basket) => basket.workOrderId === order.id)
    const own = steps.filter((step) => step.workOrderId === order.id).map((step) => step.id)
    const last = own.at(-1)
    if (last === undefined) continue
    // A basket of another order in the same work order names nobody for this one.
    const rows = input.gives.filter((row) => row.workerId !== null && row.workOrderId === order.id && (row.bundleIds.length === 0 || baskets.some((basket) => row.bundleIds.includes(basket.bundleId))))
    let first: NamedCheckBasket | undefined
    let gone: NamedCheckBasket | undefined
    for (const basket of baskets.filter((one) => input.checkHere.has(one.bundleId))) {
      let [named, here] = [false, false]
      // As the basket's own page asks (./read.ts): of two quality steps, the give of the other one does not open it.
      const at = basket.operationId !== null && own.includes(basket.operationId) ? basket.operationId : last
      for (const row of rows) {
        const opens = row.bundleIds.length === 0 ? row.workOrderOperationId === at : row.bundleIds.includes(basket.bundleId)
        if (!opens || !(await checks(row.workerId!, order.companyId)).final) continue
        named = true
        here ||= signedIn.includes(row.workerId!)
      }
      if (!named) first ??= basket
      else if (!here) gone ??= basket
    }
    // The step it stands at when that is a quality step, else the work order's last one.
    const asked = first ?? gone
    let asks = first !== undefined // its own row asks
    if (asked) {
      const people = await peopleOf(order, 'final')
      // Who was named is not signed in any more: asked again only while somebody else is here to be named. A name stays a name: they still open it.
      if (first || people.length > 0) {
        waiting.push({ kind: 'CHECK', bundleId: asked.bundleId, code: asked.code, ...(first ? {} : { away: true as const }), operationId: asked.operationId && own.includes(asked.operationId) ? asked.operationId : last, people })
        asks = true
      }
    }
    let [named, here] = [false, asks]
    for (const row of rows) {
      const does = await checks(row.workerId!, order.companyId)
      if (!does.inLine && !does.final) continue
      named = true
      here ||= signedIn.includes(row.workerId!)
    }
    for (const basket of baskets) {
      if (basket.salesOrderId === null) continue // a restriction is an order's
      const known = inLine.get(basket.salesOrderId)
      if (known) [known.named, known.here] = [known.named || named, known.here || here]
      else inLine.set(basket.salesOrderId, { named, here, order, basket, step: last })
    }
  }
  for (const { named, here, order, basket, step } of inLine.values()) {
    if (here) continue
    const people = await peopleOf(order, 'inLine')
    if (people.length > 0) waiting.push({ kind: 'IN_LINE', bundleId: basket.bundleId, code: basket.code, ...(basket.uncut ? { uncut: true as const } : {}), ...(named ? { away: true as const } : {}), operationId: step, people })
  }
  return waiting.sort((a, b) => Number(a.kind === 'IN_LINE') - Number(b.kind === 'IN_LINE'))
}
