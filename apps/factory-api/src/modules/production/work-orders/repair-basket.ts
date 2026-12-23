import type { Prisma } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import type { CommandTools } from '../../../core/command'
import { allocateScanIds } from '../../../platform/numbering/scan-ids'

/**
 * A repair on the floor: its one garment lies in ONE basket of its own, made when its work order is released, as "Print and start" makes the baskets of
 * an order. So who sews sees it, scans it and says "Done", and the work order counts its garment as finished by itself. The basket goes through the steps
 * that were chosen for the repair and no others. It is one garment that comes back, never one more of the order: what counts an order's pieces leaves the
 * baskets of repairs out (NOT_A_REPAIR).
 */
export const NOT_A_REPAIR = { workOrder: { is: { kind: { not: 'REPAIR' } } } } as const satisfies Prisma.BundleWhereInput

/** Inside the release's command. A repair that has its basket already gets no second one. */
export async function makeRepairBasket(tools: CommandTools, workOrder: { readonly id: string; readonly siteId: string }): Promise<{ readonly id: string; readonly code: string } | null> {
  const { tx, now } = tools
  const context = tools.context as Parameters<typeof allocateScanIds>[0]['context']
  if ((await tx.bundle.count({ where: { workOrderId: workOrder.id, status: 'ACTIVE' } })) > 0) return null
  const cell = await tx.workOrderSize.findFirstOrThrow({ where: { workOrderId: workOrder.id }, select: { id: true, quantity: true } })
  // The database takes a basket "made at print" only at a site that makes them there; elsewhere it is one made without a cut.
  const atPrint = (await tx.productionSettings.findUnique({ where: { id: workOrder.siteId }, select: { basketsAtPrint: true } }))?.basketsAtPrint ?? false
  const [code] = (await allocateScanIds({ tx, context, now }, 'BUNDLE', 1)).codes
  const basket = { id: newId(), code: code! }
  await tx.bundle.create({
    data: {
      ...basket,
      siteId: workOrder.siteId,
      workOrderId: workOrder.id,
      workOrderSizeId: cell.id,
      quantity: cell.quantity,
      ...(atPrint ? { madeAtPrint: true } : {}),
      createdAt: now,
      updatedAt: now,
      createdById: tools.context.audience === 'office' ? tools.context.actorId : null,
    },
    select: { id: true },
  })
  return basket
}
