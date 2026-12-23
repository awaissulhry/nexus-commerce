import { newId } from '@nexus/factory-domain/core/ids'
import { effectiveMoves } from '@nexus/factory-domain/production/baskets/place'
import type { CommandTx } from '../../../core/command'

/**
 * A part that is split off a basket stands where the basket stands (../bundles/split.ts). The steps it was through are the basket's own reports, read
 * through the flow (../bundles/flow.ts standingWithBasket); what people did by hand is kept on each basket, so the part gets it here:
 *
 *   the moves       every move that counts, as it was made: when, by whom, why and with which words. A basket that was sent back ("Zips") and is
 *                   split then is two baskets that came back. One act stays one act (`groupId`): its Undo takes both on
 *   the route       the steps somebody took out or put in for this basket
 *
 * Written in the split's own command, with the locks it holds.
 */
export async function takeOverPlace(tx: CommandTx, basketId: string, part: { readonly id: string; readonly siteId: string; readonly workOrderId: string }): Promise<void> {
  const own = { siteId: part.siteId, workOrderId: part.workOrderId, bundleId: part.id, clientEventId: null } as const
  const order = [{ serverTime: 'asc' as const }, { id: 'asc' as const }]
  const moves = await tx.basketMove.findMany({
    where: { bundleId: basketId },
    orderBy: order,
    select: { id: true, kind: true, fromOperationId: true, toOperationId: true, undoesId: true, reason: true, note: true, groupId: true, workerId: true, employeeId: true, userId: true, deviceId: true, deviceTime: true, serverTime: true },
  })
  const counted = effectiveMoves(moves)
  if (counted.length > 0) await tx.basketMove.createMany({ data: counted.map(({ id: _, ...move }) => ({ id: newId(), ...own, ...move })) })
  const edits = await tx.basketRouteEdit.findMany({
    where: { bundleId: basketId },
    orderBy: order,
    select: { operationId: true, kind: true, reason: true, note: true, groupId: true, workerId: true, employeeId: true, userId: true, deviceId: true, deviceTime: true, serverTime: true },
  })
  if (edits.length > 0) await tx.basketRouteEdit.createMany({ data: edits.map((edit) => ({ id: newId(), ...own, ...edit })) })
}
