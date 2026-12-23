import { newId } from '@nexus/factory-domain/core/ids'
import { reworkReturnId } from '@nexus/factory-domain/production/baskets/moves'
import { basketPlace } from '@nexus/factory-domain/production/baskets/place'
import { basketRoute } from '@nexus/factory-domain/production/baskets/route'
import { standingScans } from '@nexus/factory-domain/production/scans/rules'
import { passStepOf } from '@nexus/factory-domain/quality/final/tiles'
import type { CommandTools } from '../../../core/command'
import type { FloorContext, OfficeContext } from '../../../core/context'
import { standingWithBasket } from '../bundles/flow'
import { trackActs, type TrackPrefetch } from '../history/track'
import { lockBundleScans, readBundleScans, readOperations } from '../scans/store'
import { moverOf } from './moves'
import { readEdits, readMoves } from './store'

/**
 * Garments that were found bad at the quality step, or behind it, come back good from their rework: nobody looked at them as they are now. The command
 * that ends the rework puts their basket back at the quality step with the ordinary move "back, to be done again", so everything that knows that move
 * knows this one: what was ticked before counts no more, Quality looks and signs, and Packing takes the basket after it.
 *
 * Nobody undoes this move (./moves.ts undoMoves): it is no choice of a place.
 *
 * Nothing is moved on a route with no quality step that passes baskets, for a fault that was found before that step (its look is still to come), and
 * for a basket that somebody took to an earlier step meanwhile.
 */
export async function mendedToQuality(
  tools: CommandTools,
  context: FloorContext | OfficeContext,
  work: { readonly workOrder: { readonly id: string; readonly companyId: string; readonly siteId: string }; readonly bundleId: string; readonly reworkId: string; readonly foundAtOperationId: string | null; readonly track: TrackPrefetch | undefined },
): Promise<boolean> {
  const { tx, now } = tools
  const { workOrder, bundleId } = work
  await lockBundleScans(tx, context.tenantId, workOrder.siteId, bundleId)
  const operations = await readOperations(tx, workOrder.id)
  const route = basketRoute(operations, (await readEdits(tx, [bundleId])).get(bundleId) ?? [])
  const passStep = passStepOf(route)
  const seqOf = (id: string | null) => route.find((operation) => operation.id === id)?.seq ?? Number.POSITIVE_INFINITY
  // Found outside the route (at a final check of the garment, or at an extra operation, whose number says nothing): looked at once too often rather than never.
  const found = route.find((operation) => operation.id === work.foundAtOperationId)
  if (!passStep || (found && !found.unplanned && found.seq < passStep.seq)) return false
  const moves = (await readMoves(tx, [bundleId])).get(bundleId) ?? []
  const standing = await standingWithBasket(tx, [{ id: bundleId }], new Map([[workOrder.id, operations]]), standingScans(await readBundleScans(tx, bundleId)))
  const place = basketPlace(route, standing, bundleId, moves)
  if (seqOf(place.operationId) < passStep.seq) return false
  const id = newId()
  const groupId = newId()
  const mover = await moverOf(tools, context, workOrder.siteId)
  await tx.basketMove.create({
    data: { id, siteId: workOrder.siteId, workOrderId: workOrder.id, bundleId, fromOperationId: place.operationId, toOperationId: passStep.id, kind: 'BACK', reason: 'REDO', groupId, ...mover, clientEventId: reworkReturnId(work.reworkId), serverTime: now },
    select: { id: true },
  })
  await trackActs(tools, [{ act: 'SENT_BACK', siteId: workOrder.siteId, workOrderId: workOrder.id, bundleId, operationId: place.operationId, toOperationId: passStep.id, by: mover, source: { type: 'BasketMove', id } }], { groupId, prefetch: work.track })
  tools.audit({ action: 'production.baskets.move', recordType: 'BasketMove', recordId: id, companyId: workOrder.companyId, siteId: workOrder.siteId, after: { bundleId, kind: 'BACK', reason: 'REDO', from: place.operationId, to: passStep.id, reworkId: work.reworkId } })
  return true
}
