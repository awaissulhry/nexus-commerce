import { asMoney } from '@nexus/factory-domain/money/marked'
import { decimalText } from '@nexus/factory-domain/product/units/units'
import { cancelImpact, type CancelFacts, type CancelImpact, type ImpactItem } from '@nexus/factory-domain/sales/orders/daily'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { Dec, ZERO } from '@nexus/factory-domain/tax/decimal'
import type { CommandCaller } from '../../../core/command'
import { officeOrder } from './moves'
import { readOrderFacts, type OrderFacts, type OrderRow, type Reader } from './store'
// B-OP-013 (order page plan N2): the cancel's check says what each work order will do, and the extra pieces' outcome is picked there.
import { storedGapLines } from '../../production/work-order-changes/propose'
import { planWorkOrdersOf } from '../../production/work-order-changes/read'
import { paidOnDeposits } from '../../payments/paid-on-deposit'
import { officeContextOf } from './access'
import { plannedChangesOf, workOrderPreviewOf } from './work-order-plan'

/**
 * The cancel's impact check (B-W2a-30; SAL-211; the design's Cancel order dialog "What it leaves behind: leather already
 * cut, stock reserved, open work orders, deposit paid"): the facts read for factory-domain `cancelImpact`, from what
 * followed the order. Read before the dialog (GET …/cancel-check) and again under the order's lock in the cancel itself
 * (moves.ts cancelOrder), so the answer and the refusal always agree. Leather cut is the cut log of its work orders
 * (hides and area, reversals taken off); planning's purchase orders are the open PO lines the latest pegging of its lines
 * counts on. Never a worker's name.
 */

// B-W2b-305: an order waiting for its yes (PENDING_APPROVAL) is open too.
const OPEN_PO = ['DRAFT', 'PENDING_APPROVAL', 'SENT', 'CONFIRMED', 'DECLINED', 'CHANGES_PROPOSED', 'PARTLY_RECEIVED'] as const

export async function readCancelFacts(db: Reader, order: Pick<OrderRow, 'id' | 'status' | 'quoteVersionId'>, facts: OrderFacts): Promise<CancelFacts> {
  const lineIds = facts.lines.map((line) => line.id)
  const workOrderIds = facts.workOrders.map((row) => row.id)
  const cuts = workOrderIds.length > 0 ? await db.cutLog.findMany({ where: { workOrderId: { in: workOrderIds } }, select: { id: true, workOrderId: true, hideId: true, baseAreaUsed: true, reversalOfId: true } }) : []
  const reversed = new Set(cuts.flatMap((row) => (row.reversalOfId ? [row.reversalOfId] : [])))
  const standing = cuts.filter((row) => row.reversalOfId === null && !reversed.has(row.id))
  // gh-s1-cancel-money: the version's requests that name no order yet, as the cancel itself reads them (moves.ts) — a split order never
  // names its sibling's deposits (F5); with what is paid on each (allocations, reversals counted), so one paid in part is named.
  const requests = await db.depositRequest.findMany({ where: { OR: [{ orderId: order.id }, ...(order.quoteVersionId ? [{ quoteVersionId: order.quoteVersionId, orderId: null }] : [])] }, select: { id: true, status: true, amount: true }, orderBy: { id: 'asc' } })
  const paidOn = await paidOnDeposits(db, requests.map((row) => row.id))
  const milestones = await db.salesOrderMilestone.findMany({ where: { orderId: order.id }, select: { id: true, kind: true, status: true, amount: true, depositRequestId: true }, orderBy: { seq: 'asc' } })
  // B-W2a-F2: a before-shipping step's own request is the balance, named as such.
  const balances = new Set(milestones.flatMap((row) => (row.kind === 'BEFORE_SHIPPING' && row.depositRequestId ? [row.depositRequestId] : [])))
  const deposits = requests.map((row) => ({ ...row, stepKind: balances.has(row.id) ? 'BEFORE_SHIPPING' : null, paid: paidOn.get(row.id) ?? 0 }))
  const reservations =
    lineIds.length + workOrderIds.length > 0
      ? await db.reservation.findMany({ where: { status: 'ACTIVE', OR: [...(lineIds.length > 0 ? [{ salesOrderLineId: { in: lineIds } }] : []), ...(workOrderIds.length > 0 ? [{ workOrderId: { in: workOrderIds } }] : [])] }, select: { id: true }, orderBy: { id: 'asc' } })
      : []
  const pegged = lineIds.length > 0 ? await db.requirementPegging.findMany({ where: { salesOrderLineId: { in: lineIds }, supplyKind: 'PURCHASE_ORDER', purchaseOrderLineId: { not: null } }, select: { purchaseOrderLineId: true }, distinct: ['purchaseOrderLineId'] }) : []
  const poLines = pegged.length > 0 ? await db.purchaseOrderLine.findMany({ where: { id: { in: pegged.map((row) => row.purchaseOrderLineId!) } }, select: { purchaseOrderId: true } }) : []
  const purchaseOrders = poLines.length > 0 ? await db.purchaseOrder.findMany({ where: { id: { in: [...new Set(poLines.map((row) => row.purchaseOrderId))] }, status: { in: [...OPEN_PO] } }, select: { id: true, number: true }, orderBy: { number: 'asc' } }) : []
  // gh-s1-cancel-words (F8): the customer's change requests still waiting on it (named in what the cancel leaves behind).
  const changeRequests = await db.orderChangeRequest.findMany({ where: { orderId: order.id, status: { in: ['OPEN', 'COUNTERED'] } }, select: { id: true }, orderBy: { createdAt: 'asc' } })
  // What issued credit notes took off each issued invoice (a draft credit note took nothing yet), as Finance's invoice page counts it.
  const issued = facts.invoices.filter((row) => row.docType !== 'TD04' && row.status !== 'DRAFT').map((row) => row.id)
  const credits = issued.length > 0 ? await db.invoice.findMany({ where: { docType: 'TD04', status: { not: 'DRAFT' }, creditOfId: { in: issued } }, select: { creditOfId: true, grossTotal: true } }) : []
  const grossOf = new Map(credits.length > 0 ? (await db.invoice.findMany({ where: { id: { in: issued } }, select: { id: true, grossTotal: true } })).map((row) => [row.id, row.grossTotal]) : [])
  const creditedInFull = (invoiceId: string): boolean => {
    const own = credits.filter((credit) => credit.creditOfId === invoiceId)
    return own.length > 0 && own.reduce((sum, credit) => sum + credit.grossTotal, 0) >= (grossOf.get(invoiceId) ?? Number.POSITIVE_INFINITY)
  }
  return {
    status: order.status,
    workOrders: facts.workOrders.map((row) => {
      const own = standing.filter((cut) => cut.workOrderId === row.id)
      const area = own.reduce((sum, cut) => sum.plus(new Dec(cut.baseAreaUsed.toString())), ZERO)
      return { id: row.id, number: row.number, status: row.status, cutHides: new Set(own.map((cut) => cut.hideId)).size, cutArea: own.length > 0 ? decimalText(area) : null }
    }),
    shipments: facts.shipments.map((row) => ({ id: row.id, number: row.number, status: row.status })),
    invoices: facts.invoices.map((row) => ({ id: row.id, number: row.number, docType: row.docType, status: row.status, creditedInFull: creditedInFull(row.id) })),
    deposits,
    milestones,
    reservations,
    purchaseOrders: purchaseOrders.map((row) => ({ id: row.id, number: row.number })),
    changeRequests,
  }
}

const itemView = (item: ImpactItem) => ({ code: item.code, message: item.message, refs: item.refs.map((ref) => ({ type: ref.type, id: ref.id, number: ref.number })), amount: asMoney('price', item.amount) })

/** The impact as the API answers it (amounts marked price). */
export const impactView = (impact: CancelImpact) => ({
  cancellable: impact.cancellable,
  blocks: impact.blocks.map(itemView),
  touches: impact.touches.map(itemView),
  leavesBehind: impact.leavesBehind.map(itemView),
})

/**
 * orders.manage: what cancelling the order would stop at, change and leave behind, in words (the design's Cancel order
 * dialog), with the leather cut per work order. Reads only. B-OP-013: and what its work orders will do — each lowered to nothing
 * (never below cut), in the same click or waiting with why, and the pieces already cut whose outcome the cancel may name
 * (`extraOutcome`; none: they stay production's to decide).
 */
export async function cancelCheck(caller: CommandCaller, orderId: string) {
  const context = officeContextOf(caller)
  const order = await officeOrder(caller, orderId, ORDERS_MANAGE)
  return caller.withClient(async (client) => {
    const facts = await readOrderFacts(client, order)
    const cancelFacts = await readCancelFacts(client, order, facts)
    // As the cancel proposes it: every line of the order, the order read as CANCELLED (every line wants none).
    const cancelled = { id: order.id, status: 'CANCELLED' }
    const planned = await plannedChangesOf(client, context.tenantId, cancelled, await storedGapLines(client, cancelled, facts.lines.map((line) => line.id)))
    const workOrders = await workOrderPreviewOf(client, context, order, planned, { requireOutcome: false, outcomeChosen: false, /* owr-s1-s7-2: nothing of a cancelled order ships */ charges: false })
    // A draft is only cancelled with the order and never stands in the way of taking it back; its row names no status to who may not see it.
    const out = await planWorkOrdersOf(client, planned.changes)
    const isDraft = (workOrderId: string | null) => workOrderId === null || out.get(workOrderId)?.status === 'DRAFT'
    return {
      orderId: order.id,
      number: order.number,
      status: order.status,
      version: order.version,
      impact: impactView(cancelImpact(cancelFacts)),
      leatherCut: cancelFacts.workOrders.filter((row) => row.cutHides > 0).map((row) => ({ workOrderId: row.id, number: row.number, hides: row.cutHides, area: row.cutArea })),
      workOrders,
      forGood: workOrders.plan.some((row, at) => row.appliesNow && !isDraft(planned.changes[at]!.workOrderId)),
    }
  })
}
