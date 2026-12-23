import { unreleasedBasketsOf } from '../../production/baskets/order-check'
import type { Reader } from '../../production/scans/store'

/**
 * "This basket waits for its final inspection": the ONE answer of every screen. A product with a sampling plan (or an order whose whole-order check
 * is under way) is not checked with the points on the basket's page but on the inspection's own page, a lot at a time: its baskets come to the
 * quality step and wait there. Garments that went past that step with no check are counted (`past`). An order with neither is left out.
 */
export interface WaitingBasket {
  readonly bundleId: string
  readonly code: string
  readonly workOrderId: string
  readonly workOrderSizeId: string
  readonly passStepId: string
  /** The garments of it that are there. */
  readonly garments: number
  /** It had passed the quality step before and came back: those garments are counted as finished already. */
  readonly cameBack: boolean
}

export interface WaitingOrder {
  readonly workOrderId: string
  /** Its baskets at the quality step, the oldest first. */
  readonly baskets: readonly WaitingBasket[]
  /** Garments that passed the quality step with no inspection that looked at them. */
  readonly past: number
}

/** What of these work orders waits for a final inspection on its own page: its baskets at the quality step, and what went past it unchecked. */
export async function waitForInspection(db: Reader, workOrderIds: readonly string[]): Promise<WaitingOrder[]> {
  const rows = (await unreleasedBasketsOf(db, workOrderIds)).filter((row) => row.check.why !== 'PASSED_CHECK')
  if (rows.length === 0) return []
  const here = rows.flatMap((row) => (row.past || row.operationId === null ? [] : [{ ...row, passStepId: row.operationId }]))
  const done = await db.operationScan.findMany({ where: { bundleId: { in: here.map((row) => row.bundleId) }, workOrderOperationId: { in: [...new Set(here.map((row) => row.passStepId))] }, kind: 'REPORT' }, select: { bundleId: true } })
  return [...new Set(rows.map((row) => row.workOrderId))].map((workOrderId) => ({
    workOrderId,
    baskets: here
      .filter((row) => row.workOrderId === workOrderId)
      .map(({ bundleId, code, workOrderSizeId, passStepId, garments }) => ({ bundleId, code, workOrderId, workOrderSizeId, passStepId, garments, cameBack: done.some((scan) => scan.bundleId === bundleId) })),
    past: rows.filter((row) => row.workOrderId === workOrderId && row.past).reduce((sum, row) => sum + row.garments, 0),
  }))
}
