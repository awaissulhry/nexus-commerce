/**
 * What is still to order of one SKU after the drafts that exist: the one rule. The Replenishment rows, the SKU window,
 * the bulk dialog, By supplier, the next step of every supply page, auto-PO and the draft-PO rule all use this answer.
 *
 * Why: any draft used to count as "already ordered", whatever it held. One draft of 1 unit (with no supplier) hid a
 * need of 22 on every page and stopped auto-PO.
 *
 * - Need: `reorderQuantity` while the SKU needs a reorder. It already holds the supplier's minimum and case pack, and
 *   sent orders and inbounds that land inside the lead time are already taken off: never subtract them again.
 * - Held: units on drafts (DRAFT, REVIEW) that have a supplier. A draft without one can reach nobody: it holds 0.
 * - Covered: the drafts hold at least 90 % of the need (daily sales move the need by a unit or two). "Stock + draft is
 *   above the reorder point" is not the test: with stock exactly at that point a draft of 1 would hide a need of 100.
 * - Raise: a person's press sets the line on the preferred supplier's open DRAFT to the number. A robot never changes a
 *   draft (`leaveDrafts`): it orders the rest on a draft of its own.
 */
import type { SupplyOrderGap } from '@nexus/shared/supply-status'
import type { OpenPurchaseOrderRef } from '../atp.service.js'
import { applyMoqAndCasePack } from '../replenishment-math.service.js'

/** An open purchase order of the SKU. */
export type GapOrder = Pick<OpenPurchaseOrderRef, 'purchaseOrderId' | 'poNumber' | 'status' | 'supplierId' | 'remainingUnits' | 'countsAsSupply'>

export interface OrderGapInput {
  needsReorder: boolean
  reorderQuantity: number
  preferredSupplierId: string | null
  isManufactured: boolean
  moq: number | null
  casePack: number | null
  openOrders: ReadonlyArray<GapOrder>
  /** Units on their way that land after the lead time. They do not lower the need; the next step may wait for them. */
  laterUnits?: number
  /** True for a robot: it never raises a draft. */
  leaveDrafts?: boolean
}

/** At least 90 % of the need. */
const enough = (units: number, need: number): boolean => units * 10 >= need * 9

export function orderGap(input: OrderGapInput): SupplyOrderGap {
  const need = input.needsReorder ? Math.max(0, input.reorderQuantity) : 0
  // The most units first; the PO number settles a tie, so every read names the same draft.
  const drafts = input.openOrders
    .filter((o) => !o.countsAsSupply && o.supplierId !== null && o.remainingUnits > 0)
    .sort((a, b) => b.remainingUnits - a.remainingUnits || a.poNumber.localeCompare(b.poNumber))
  const held = drafts.reduce((sum, o) => sum + o.remainingUnits, 0)
  const covered = need === 0 || enough(held, need)

  // The need itself is the order when no draft holds any of it (a rule's own quantity may be below the minimum).
  const after = (units: number): number =>
    units === 0 ? need : applyMoqAndCasePack({ recommendedQty: need - units, moq: input.moq ?? 1, casePack: input.casePack }).qty

  const small = covered || input.leaveDrafts || input.isManufactured
    ? undefined
    : drafts.find((o) => o.status === 'DRAFT' && o.supplierId === input.preferredSupplierId)
  const raise = small
    ? { poId: small.purchaseOrderId, poNumber: small.poNumber, from: small.remainingUnits, to: after(held - small.remainingUnits) }
    : null

  return {
    need,
    held,
    covered,
    ask: covered ? 0 : raise ? raise.to : after(held),
    raise,
    noSupplier: !covered && !input.isManufactured && input.preferredSupplierId === null,
    draft: drafts[0] ? { poId: drafts[0].purchaseOrderId, poNumber: drafts[0].poNumber } : null,
    arrivalsCover: need === 0 || enough(input.laterUnits ?? 0, need),
  }
}
