import { DomainError } from '@nexus/factory-domain/core/errors'
import { openSizes } from '@nexus/factory-domain/production/work-orders/cells'
import { piecesToFollow } from '@nexus/factory-domain/sales/orders/sizes-to-follow'
import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTools, CommandTx } from '../../../core/command'
import { clearDraftMaterials, readOrderLines, removeDraftOperations } from '../../production/work-orders/store'

/** An order in one of these states can still print pieces. */
export const PRINTS_YET = ['PENDING_APPROVAL', 'CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED'] as const
/** A work order in one of these states is prepared, not started: its version may still change. */
const BEFORE_START = [{ status: 'DRAFT' as const }, { status: 'ON_HOLD' as const, heldFromStatus: 'DRAFT' as const }]

type Reader = FactoryClient | CommandTx

/** The lines of a product with pieces nobody printed yet, on these versions (left out: on any). */
export async function linesToPrint(db: Reader, styleId: string, revisionIds?: readonly string[]) {
  const lines = await db.salesOrderLine.findMany({
    where: { styleId, takenOut: false, order: { status: { in: [...PRINTS_YET] } }, ...(revisionIds ? { styleRevisionId: { in: [...revisionIds] } } : {}) },
    select: { id: true, orderId: true, companyId: true, partyId: true, closedShortQuantity: true, quantity: true },
  })
  const facts = await readOrderLines(db as CommandTx, lines.map((line) => line.id))
  return lines.filter((line) => {
    const fact = facts.get(line.id)
    if (!fact || (line.closedShortQuantity !== null && line.closedShortQuantity >= line.quantity)) return false
    return openSizes(fact).some((size) => size.open > 0) || piecesToFollow(fact) > 0
  })
}

interface VersionRef {
  readonly id: string
  readonly revision: number
}

/**
 * Every new print takes the version in use. An order line keeps the number of the version that was in use when it was made, and a print of an
 * old version is refused; so when a version takes over, the lines that still have pieces to print move on to it in the same press. What is in
 * work keeps the version it was printed with: the work order holds its own. A route that sales picked for the line goes on to the route of the
 * same name in the new version; where that one is gone, the line stays as it is and the print asks. Answers the orders that moved.
 */
export async function takeNewVersion(tools: CommandTools, styleId: string, from: VersionRef, to: VersionRef): Promise<string[]> {
  const { tx } = tools
  const orders = new Set<string>()
  const move = async (line: { readonly id: string; readonly orderId: string; readonly companyId: string }, route: Picked): Promise<void> => {
    await moveLine(tools, line.id, to.id, route)
    orders.add(line.orderId)
    tools.audit({ recordType: 'SalesOrder', recordId: line.orderId, companyId: line.companyId, before: { lineId: line.id, productVersion: from.revision }, after: { lineId: line.id, productVersion: to.revision } })
  }

  // Work orders that are prepared and not started: they and their lines, but not one that the planning board or a question holds.
  const prepared = await tx.workOrder.findMany({ where: { styleId, styleRevisionId: from.id, kind: { notIn: ['REPAIR', 'SAMPLE'] }, OR: BEFORE_START }, select: { id: true, number: true, siteId: true, companyId: true, sizes: { select: { salesOrderLineId: true } } } })
  for (const workOrder of prepared) {
    const lines = await tx.salesOrderLine.findMany({ where: { id: { in: workOrder.sizes.flatMap((cell) => (cell.salesOrderLineId ? [cell.salesOrderLineId] : [])) } }, select: { id: true, orderId: true, companyId: true } })
    const routes = await Promise.all(lines.map((line) => pickedRoute(tx, line.id, to.id)))
    if (routes.includes('GONE')) continue
    try {
      await removeDraftOperations(tx, workOrder, { doing: 'The new version', then: 'save again', published: 'keep the version it has' })
    } catch (error) {
      if (error instanceof DomainError) continue
      throw error
    }
    await clearDraftMaterials(tx, workOrder.id)
    await tx.workOrder.update({ where: { id: workOrder.id }, data: { styleRevisionId: to.id, version: { increment: 1 }, updatedAt: tools.now }, select: { id: true } })
    tools.audit({ recordType: 'WorkOrder', recordId: workOrder.id, companyId: workOrder.companyId, siteId: workOrder.siteId, before: { styleRevisionId: from.id }, after: { styleRevisionId: to.id } })
    for (const [index, line] of lines.entries()) await move(line, routes[index] as Picked)
  }

  for (const line of await linesToPrint(tx, styleId, [from.id])) {
    const route = await pickedRoute(tx, line.id, to.id)
    if (route !== 'GONE') await move(line, route)
  }
  return [...orders]
}

type Picked = { readonly rowId: string; readonly routeId: string } | null

/** The route picked for the line, as the new version has it; null: none picked; GONE: the new version has none of that name. */
async function pickedRoute(tx: CommandTx, lineId: string, toId: string): Promise<Picked | 'GONE'> {
  const picked = await tx.salesOrderLineRoute.findFirst({ where: { salesOrderLineId: lineId, styleRouteId: { not: null } }, select: { id: true, styleRoute: { select: { name: true, kind: true, partyId: true } } } })
  if (!picked?.styleRoute) return null
  const next = await tx.styleRoute.findFirst({ where: { revisionId: toId, name: picked.styleRoute.name, kind: picked.styleRoute.kind, partyId: picked.styleRoute.partyId }, select: { id: true } })
  return next ? { rowId: picked.id, routeId: next.id } : 'GONE'
}

async function moveLine({ tx, now }: CommandTools, lineId: string, toId: string, route: Picked): Promise<void> {
  await tx.salesOrderLine.update({ where: { id: lineId }, data: { styleRevisionId: toId, updatedAt: now }, select: { id: true } })
  if (route) await tx.salesOrderLineRoute.update({ where: { id: route.rowId }, data: { styleRouteId: route.routeId, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
}
