import { can, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { PRODUCT_BOM_MANAGE, PRODUCT_BOM_RELEASE } from '@nexus/factory-domain/product/bom/permissions'
import { PRODUCT_ROUTING_MANAGE } from '@nexus/factory-domain/product/routing/permissions'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import { ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { contextOf, readStyleFor } from '../bom/store'
import { mayDesign } from '../drafts/may-edit'
import { mayWrite } from '../materials/store'
import type { WhoView } from './contract'
import { linesToPrint, planOrders } from './orders'
import { mayTick } from '@nexus/factory-domain/product/save-and-use/rules'
import type { CommandTx } from '../../../core/command'

/** Who sees an order's work or the order itself. */
export const maySeeOrder = (actor: Actor, order: { readonly companyId: string; readonly partyId: string }): boolean => [WORKORDERS_VIEW, ORDERS_VIEW].some((right) => can(actor, right as Permission, { companyId: order.companyId, partyId: order.partyId }))

/** The orders a card names; the rest is a count. */
const NAMED = 3
const IN_WORK = [{ status: { in: ['RELEASED' as const, 'IN_PROGRESS' as const] } }, { status: 'ON_HOLD' as const, heldFromStatus: { not: 'DRAFT' as const } }]

/**
 * GET /product/styles/:styleId/who-gets-it — before the press: which orders keep the version they were printed with, and which take the one
 * that is in use when they are printed. Only orders the person may see, in the names and in the counts.
 */
export async function whoGetsIt(caller: CommandCaller, styleId: string): Promise<WhoView> {
  const context = contextOf(caller)
  const actor = actorOf(context)
  const style = await readStyleFor(caller, styleId)
  return caller.withClient(async (db) => {
    const working = await db.workOrder.findMany({ where: { styleId, kind: { notIn: ['REPAIR', 'SAMPLE'] }, OR: IN_WORK }, select: { id: true, sizes: { select: { salesOrderLineId: true } } } })
    // The one piece that is made first is no order in work: its order still waits, and stands with those.
    const firsts = new Set(working.length === 0 ? [] : (await db.firstPiece.findMany({ where: { workOrderId: { in: working.map((workOrder) => workOrder.id) }, state: { not: 'TAKEN_BACK' } }, select: { workOrderId: true } })).map((piece) => piece.workOrderId))
    const lineIds = [...new Set(working.filter((workOrder) => !firsts.has(workOrder.id)).flatMap((workOrder) => workOrder.sizes.flatMap((cell) => (cell.salesOrderLineId ? [cell.salesOrderLineId] : []))))]
    const inWork = lineIds.length === 0 ? [] : (await db.salesOrderLine.findMany({ where: { id: { in: lineIds } }, select: { orderId: true } })).map((line) => line.orderId)
    const inUse = await db.styleRevision.findFirst({ where: { styleId, status: 'RELEASED' }, select: { id: true, revision: true } })
    // What stands on an older version is named on its own, with the way to take the one in use.
    const older = inUse ? (await planOrders(db as unknown as CommandTx, styleId, inUse)).orders : []
    const next = (await linesToPrint(db, styleId)).map((line) => line.orderId).filter((id) => !older.some((order) => order.id === id))
    const orders = await db.salesOrder.findMany({ where: { id: { in: [...new Set([...inWork, ...next])] } }, select: { id: true, number: true, companyId: true, partyId: true }, orderBy: [{ number: 'desc' }] })
    const seen = orders.filter((order) => maySeeOrder(actor, order))
    const named = (ids: readonly string[]) => {
      const mine = seen.filter((order) => ids.includes(order.id))
      return { count: mine.length, first: mine.slice(0, NAMED).map((order) => ({ id: order.id, number: order.number })) }
    }
    return {
      inWork: named(inWork),
      next: named(next),
      older: older.filter((order) => maySeeOrder(actor, order)).map((order) => ({ id: order.id, number: order.number, version: order.version, yesTo: order.yesTo, why: order.why, mayTake: mayTick(order.why) })),
      may: {
        use: mayWrite(actor, PRODUCT_BOM_RELEASE, style.companyId),
        materials: mayWrite(actor, PRODUCT_BOM_MANAGE, style.companyId) || mayDesign(context, style.companyId),
        route: mayWrite(actor, PRODUCT_ROUTING_MANAGE, style.companyId),
      },
    }
  })
}
