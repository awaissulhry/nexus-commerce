import { grainPermission } from '../../auth/grains/grains'
import type { Permission } from '../../core/permissions'
import { WORKORDERS_MANAGE, WORKORDERS_RELEASE } from '../../production/work-orders/permissions'
import { ORDERS_MANAGE } from '../orders/permissions'
import type { EstimateStatus } from '../repairs-depth/rules'
import { SALES_REPAIRS_CHECK, SALES_REPAIRS_MANAGE, SALES_REPAIRS_RECEIVE, SALES_REPAIRS_SHIP } from './permissions'
import type { RepairStage, SafetyState } from './rules'

/**
 * WHOSE TURN IS IT WITH A REPAIR: the one act of ours that brings the garment on, and the right it takes. The page's big button and the rows of
 * Today ask here, so nobody has to find a repair by chance. Null: nobody of ours acts now — the garment is on its way to us, the customer has the
 * estimate, the floor is sewing, the work order is on hold (Today has a row of its own for that), or the repair is over.
 *
 *   RECEIVE     the floor works on it already, and nobody said that the garment came
 *   ESTIMATE    the garment is here, nobody agreed on the work yet
 *   DECLINED    the customer said no to the price: send it back, or make a new estimate
 *   MAKE_ORDER  the work is agreed (said on a return, asked by a fitting, approved; or more work was found after the repair): no work order yet
 *   RELEASE     the work order is a draft: nobody on the floor sees it
 *   START       the work order is on the floor, and the repair does not say so
 *   COMPLETE    the floor finished every piece: the work order is completed (and moves the repair)
 *   FINISH      the work order is done, and the repair does not say so
 *   CHECK       repaired: its safety check is not signed since
 *   FAILED      it failed the check: back into repair, or scrap
 *   SEND        ready to go back to its customer
 */
export const REPAIR_TURNS = ['RECEIVE', 'ESTIMATE', 'DECLINED', 'MAKE_ORDER', 'RELEASE', 'START', 'COMPLETE', 'FINISH', 'CHECK', 'FAILED', 'SEND'] as const
export type RepairTurn = (typeof REPAIR_TURNS)[number]

export interface RepairTurnFacts {
  readonly stage: RepairStage
  /** Its work order that is not cancelled. */
  readonly workOrder: { readonly status: string; /** The floor finished every piece of it. */ readonly finished?: boolean | undefined } | null
  readonly safety: SafetyState
  /** "We repair it" was said on its return, or a fitting asked for it: nobody waits for an estimate unless one was begun. */
  readonly agreed: boolean
  /** The newest estimate that is not withdrawn. */
  readonly estimate: EstimateStatus | null
  /** Back in repair after it was repaired, and no work order was made for that round yet (reworkWaitsFor). */
  readonly rework: boolean
}

const ON_FLOOR: readonly string[] = ['RELEASED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED']
const DONE: readonly string[] = ['COMPLETED', 'CLOSED']

const orderTurn = (workOrder: RepairTurnFacts['workOrder']): RepairTurn | null => {
  if (!workOrder) return 'MAKE_ORDER'
  if (workOrder.status === 'DRAFT') return 'RELEASE'
  return ON_FLOOR.includes(workOrder.status) ? 'START' : null
}

export function repairTurnOf(facts: RepairTurnFacts): RepairTurn | null {
  switch (facts.stage) {
    case 'AWAITING_GOODS':
      return facts.workOrder && ON_FLOOR.includes(facts.workOrder.status) && facts.workOrder.status !== 'RELEASED' ? 'RECEIVE' : null
    case 'RECEIVED':
      if (facts.estimate === 'DECLINED') return 'DECLINED'
      if (facts.estimate === 'SENT') return null
      if (facts.workOrder) return orderTurn(facts.workOrder)
      return facts.estimate === 'ACCEPTED' || (facts.agreed && facts.estimate === null) ? 'MAKE_ORDER' : 'ESTIMATE'
    case 'ESTIMATED':
      return facts.estimate === 'DECLINED' ? 'DECLINED' : facts.estimate === 'DRAFT' ? 'ESTIMATE' : null
    case 'APPROVED':
      return orderTurn(facts.workOrder)
    case 'IN_REPAIR':
      if (!facts.workOrder) return 'MAKE_ORDER'
      if (facts.workOrder.status === 'DRAFT') return 'RELEASE'
      if (!DONE.includes(facts.workOrder.status)) return facts.workOrder.finished && facts.workOrder.status === 'IN_PROGRESS' ? 'COMPLETE' : null
      return facts.rework ? 'MAKE_ORDER' : 'FINISH'
    case 'REPAIRED':
      return facts.safety === 'FAILED' ? 'FAILED' : facts.safety === 'NOT_CHECKED' || facts.safety === 'OUTDATED' ? 'CHECK' : 'SEND'
    default:
      return null
  }
}

/** Back in repair since `backAt`: the work order it names is still the one of the work before. */
export const reworkWaitsFor = (round: boolean, orderMadeAt: Date | null, backAt: Date | null): boolean => round && (orderMadeAt === null || backAt === null || orderMadeAt.getTime() < backAt.getTime())

/** A work order moves its repair by itself, some seconds after it began or was done. */
const FOLLOWS_WITHIN_MS = 2 * 60_000

/**
 * Whether anybody is called to the turn. A repair that is behind its work order is moved by the work order; only one that stayed behind (the garment
 * was not here yet, the customer had not answered) needs a person. One whose work order is only released waits for the floor.
 */
export function turnCalls(turn: RepairTurn, order: { readonly status: string; readonly changedAt: Date } | null, now: Date): boolean {
  if (turn !== 'START' && turn !== 'FINISH') return true
  return order !== null && order.status !== 'RELEASED' && now.getTime() - order.changedAt.getTime() > FOLLOWS_WITHIN_MS
}

/** The rights the act takes, ALL of them: a row stands only with who can finish it. The estimate is a price; an answer to it is Sales' talk. */
export const REPAIR_TURN_RIGHTS: Readonly<Record<RepairTurn, readonly Permission[]>> = Object.freeze({
  // Who takes goods in and sends them out: the warehouse.
  RECEIVE: [SALES_REPAIRS_RECEIVE, SALES_REPAIRS_SHIP],
  ESTIMATE: [SALES_REPAIRS_MANAGE, grainPermission('price')],
  DECLINED: [SALES_REPAIRS_MANAGE, ORDERS_MANAGE],
  MAKE_ORDER: [WORKORDERS_MANAGE],
  RELEASE: [WORKORDERS_RELEASE],
  COMPLETE: [WORKORDERS_MANAGE],
  START: [WORKORDERS_MANAGE, SALES_REPAIRS_MANAGE],
  FINISH: [WORKORDERS_MANAGE, SALES_REPAIRS_MANAGE],
  CHECK: [SALES_REPAIRS_CHECK],
  FAILED: [SALES_REPAIRS_MANAGE, WORKORDERS_MANAGE],
  SEND: [SALES_REPAIRS_SHIP],
})
