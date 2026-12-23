import type { FactoryClient } from '@nexus/factory-db'
import { mostAtOnce } from '@nexus/factory-domain/production-brand/board'
import type { CommandTx } from '../../../core/command'

/**
 * What quality let go of each cell: THE one read of a customer's stage, its counts and its quality.
 *
 *   now    the pieces that are let go today: a release less what was taken back of it
 *   most   the most at one time, what the customer reads: a piece taken back to be looked at again stays let go for it
 *
 * A release its own inspector undid at once never was one, in neither.
 */
export async function releasedOfCells(db: FactoryClient | CommandTx, cellIds: readonly string[]): Promise<Map<string, { readonly now: number; readonly most: number }>> {
  const inCells = { workOrderSizeId: { in: [...cellIds] } }
  const given = cellIds.length === 0 ? [] : await db.qualityRelease.findMany({ where: inCells, select: { id: true, workOrderSizeId: true, quantity: true, createdAt: true } })
  const back = given.length === 0 ? [] : await db.qualityReleaseReversal.findMany({ where: inCells, select: { releaseId: true, workOrderSizeId: true, quantity: true, quiet: true, createdAt: true } })
  const undone = new Map<string, number>()
  for (const row of back) if (row.quiet) undone.set(row.releaseId, (undone.get(row.releaseId) ?? 0) + row.quantity)
  return new Map(
    cellIds.map((cellId) => {
      const changes = [
        ...given.filter((row) => row.workOrderSizeId === cellId).map((row) => ({ at: row.createdAt.getTime(), quantity: row.quantity - (undone.get(row.id) ?? 0) })),
        ...back.filter((row) => row.workOrderSizeId === cellId && !row.quiet).map((row) => ({ at: row.createdAt.getTime(), quantity: -row.quantity })),
      ]
      return [cellId, { now: changes.reduce((sum, change) => sum + change.quantity, 0), most: mostAtOnce(changes) }]
    }),
  )
}
