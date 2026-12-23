import { isLiveSession } from '../../../platform/auth/floor/store'
import type { givesToday } from '../dispatch/gives'
import { workerNames, type Reader } from '../scans/store'
import { basketPlacesOf } from './board-store'
import { checksOf } from './named-checks'

/**
 * Need to know at Packing. The box of a restricted order stands in the list of who packs without its picture, its customer and its words, until they are
 * named for that order today (quality/final/named-only). They are in no list the leader names people from, and a basket that is ready stands at no step: so
 * the leader reads which open boxes have nobody named to pack them, and who packs and is signed in now.
 *
 * Naming them is a give of today of ONE of the order's baskets that are past their check, by name: at the packing step the ordinary give; a ready one
 * stands at no step, and is given for packing alone (dispatch/assignments.ts packingStepOf). Nobody who works on it loses it, and nobody gets a right. The row stands only while somebody can be named: the box can be packed without its words.
 */

/** The last step of a work order: what a give for packing names, as a ready basket has none left. */
export async function lastStepOf(db: Reader, workOrderId: string): Promise<string | null> {
  return (await db.workOrderOperation.findFirst({ where: { workOrderId }, orderBy: [{ seq: 'desc' }, { id: 'desc' }], select: { id: true } }))?.id ?? null
}

/** The steps after the check, and the last one: a give of these is one to who packs, never the give of who made the basket. */
async function packingStepsOf(db: Reader, workOrderId: string): Promise<readonly string[]> {
  const steps = await db.workOrderOperation.findMany({ where: { workOrderId }, orderBy: [{ seq: 'asc' }, { id: 'asc' }], select: { id: true, workCentre: { select: { kind: true } } } })
  const check = steps.map((step) => step.workCentre.kind).lastIndexOf('INSPECTION')
  return (check >= 0 && check < steps.length - 1 ? steps.slice(check + 1) : steps.slice(-1)).map((step) => step.id)
}

export async function namedPackers(
  db: Reader,
  input: { readonly tenantId: string; readonly siteId: string; readonly teamId: string; readonly gives: Awaited<ReturnType<typeof givesToday>>; readonly namesWorkers: boolean; readonly now: Date },
) {
  const { tenantId, siteId, now } = input
  if (!input.namesWorkers) return []
  const lines = await db.shipmentLine.findMany({
    where: { siteId, shipment: { is: { status: 'DRAFT' } }, salesOrderLine: { is: { order: { is: { floorRestricted: true, OR: [{ orderTeams: { some: { teamId: input.teamId, endedAt: null } } }, { orderTeams: { none: { endedAt: null } } }] } } } } },
    select: { workOrderId: true, salesOrderLine: { select: { orderId: true } }, workOrderSize: { select: { workOrder: { select: { companyId: true } } } } },
    orderBy: { id: 'asc' },
  })
  const orders = new Map<string, { readonly companyId: string; readonly workOrderIds: Set<string> }>()
  for (const line of lines) {
    const known = orders.get(line.salesOrderLine.orderId) ?? { companyId: line.workOrderSize.workOrder.companyId, workOrderIds: new Set<string>() }
    known.workOrderIds.add(line.workOrderId)
    orders.set(line.salesOrderLine.orderId, known)
  }
  if (orders.size === 0) return []
  const sessions = (await db.floorSession.findMany({ where: { siteId, endedAt: null }, select: { workerId: true, endedAt: true, idleExpiresAt: true, endsAt: true } })).filter((session) => isLiveSession(session, now))
  const signedIn = [...new Set(sessions.map((session) => session.workerId))]
  const names = await workerNames(db, signedIn)
  const waiting: { kind: 'PACK'; bundleId: string; code: string; people: { key: string; name: string }[] }[] = []
  for (const [orderId, { companyId, workOrderIds }] of orders) {
    const baskets = await db.bundle.findMany({ where: { workOrderId: { in: [...workOrderIds] }, status: 'ACTIVE', workOrderSize: { is: { salesOrderLine: { is: { orderId } } } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, code: true, workOrderId: true } })
    // Only one past its check, at the packing step or ready: a give of a basket still in work would take it from who works on it.
    const places = await basketPlacesOf(db, baskets.map((one) => one.id))
    const basket = baskets.find((one) => places.has(one.id) && (places.get(one.id)!.past || places.get(one.id)!.operationId === null))
    if (!basket) continue
    const packingSteps = await packingStepsOf(db, basket.workOrderId)
    // Of this order: a work order can make for two, and a basket of the other one names nobody here (quality/final/named-only).
    const own = new Set(baskets.map((one) => one.id))
    const rows = input.gives.filter((row) => row.workerId !== null && row.workOrderId !== null && workOrderIds.has(row.workOrderId) && (row.bundleIds.length === 0 || row.bundleIds.some((id) => own.has(id))))
    let named = false
    for (const row of rows) {
      if (row.workOrderOperationId === null || !packingSteps.includes(row.workOrderOperationId) || !row.bundleIds.includes(basket.id) || !signedIn.includes(row.workerId!)) continue
      const does = await checksOf(db, { tenantId, companyId, siteId }, row.workerId!)
      named ||= does.packs && !does.final
    }
    if (named) continue
    const people: { key: string; name: string }[] = []
    // Who works on this order today sees the box already.
    for (const key of signedIn) if (names.has(key) && !rows.some((row) => row.workerId === key) && (await checksOf(db, { tenantId, companyId, siteId }, key)).packs) people.push({ key, name: names.get(key)! })
    if (people.length > 0) waiting.push({ kind: 'PACK', bundleId: basket.id, code: basket.code, people })
  }
  return waiting
}
