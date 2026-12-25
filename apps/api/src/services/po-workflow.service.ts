/**
 * R.7 — PO approval workflow service.
 *
 * State machine:
 *   DRAFT ──► REVIEW ──► APPROVED ──► SUBMITTED ──► ACKNOWLEDGED
 *      │        │           │             │
 *      └─► CANCELLED ◄──────┴─────────────┘
 *
 * Forward-only. The only backward path is to CANCELLED, allowed
 * from DRAFT/REVIEW/APPROVED but NOT from SUBMITTED+ — once the
 * supplier has the PO, you don't "cancel" without contacting them.
 *
 * Auto-advance: when BrandSettings.requireApprovalForPo=false,
 * 'submit-for-review' collapses DRAFT → REVIEW → APPROVED in one
 * transaction. Audit timestamps captured for both transitions so
 * the trail stays symmetric.
 *
 * Existing PurchaseOrderStatus enum values that pre-date R.7
 * (CONFIRMED / PARTIAL / RECEIVED) are downstream of ACKNOWLEDGED
 * and out of scope for this state machine — the inbound flow drives
 * those (a PO becomes PARTIAL when its first inbound shipment lands).
 */

import prisma from '../db.js'
import type { PurchaseOrderStatus } from '@prisma/client'
import { readYesCheck } from './buying/approval-limit.js'
import { BuyingError } from './buying/buying-error.js'
import { assertPriced, shownTotal } from './buying/line-price.js'
import { assertDayAhead } from './buying/wish-day.js'

export type WorkflowTransition =
  | 'submit-for-review'
  | 'approve'
  | 'send'
  | 'acknowledge'
  | 'cancel'

export type NextStatusResult =
  | { ok: true; next: PurchaseOrderStatus; autoAdvanced: PurchaseOrderStatus[] }
  | { ok: false; reason: string }

const TRANSITIONS_BY_CURRENT: Partial<
  Record<PurchaseOrderStatus, Partial<Record<WorkflowTransition, PurchaseOrderStatus>>>
> = {
  DRAFT: {
    'submit-for-review': 'REVIEW',
    cancel: 'CANCELLED',
  },
  REVIEW: {
    approve: 'APPROVED',
    cancel: 'CANCELLED',
  },
  APPROVED: {
    send: 'SUBMITTED',
    cancel: 'CANCELLED',
  },
  SUBMITTED: {
    acknowledge: 'ACKNOWLEDGED',
    // No cancel — once sent, must contact supplier (out of scope).
  },
  ACKNOWLEDGED: {
    // Terminal for this state machine. Receive flow takes over.
  },
  CONFIRMED: {
    // Legacy alias of ACKNOWLEDGED. No transitions out via R.7.
  },
}

/**
 * Pure function: given a current status + transition + config,
 * return the next legal status (or a reason for rejection).
 *
 * Auto-advance rule: when requireApproval=false, a successful
 * 'submit-for-review' collapses through REVIEW into APPROVED.
 * Caller persists timestamps for both intermediate states.
 */
export function nextStatus(args: {
  current: PurchaseOrderStatus
  transition: WorkflowTransition
  requireApproval: boolean
}): NextStatusResult {
  const allowed = TRANSITIONS_BY_CURRENT[args.current]
  const next = allowed?.[args.transition]
  if (!next) {
    return {
      ok: false,
      reason: `Transition '${args.transition}' not allowed from status '${args.current}'`,
    }
  }

  // Auto-advance: REVIEW collapses to APPROVED when no human gate.
  if (next === 'REVIEW' && !args.requireApproval) {
    return { ok: true, next: 'APPROVED', autoAdvanced: ['REVIEW'] }
  }

  return { ok: true, next, autoAdvanced: [] }
}

/**
 * Persist the transition. Captures audit timestamps + user ids
 * for the new status (and any auto-advanced intermediate states).
 * Idempotent: calling 'send' on an already-SUBMITTED PO returns
 * the current state without re-stamping timestamps.
 */
export async function transitionPo(args: {
  poId: string
  transition: WorkflowTransition
  userId?: string | null
  cancelReason?: string | null
}): Promise<{
  poId: string
  poNumber: string
  fromStatus: PurchaseOrderStatus
  toStatus: PurchaseOrderStatus
  autoAdvanced: PurchaseOrderStatus[]
  // PO.9 — populated only on the APPROVED → SUBMITTED edge.
  supplierEmail?: import('./po-supplier-email.service.js').PoSupplierEmailResult
  // PO-Plus.2 — populated only when submit-for-review stops at REVIEW.
  approverEmail?: import('./po-approver-email.service.js').PoApproverEmailResult
}> {
  const po = await prisma.purchaseOrder.findUnique({
    where: { id: args.poId },
    // PO.7 — read totalCents alongside status so the value-based
    // approval ladder can decide whether to auto-advance.
    select: { id: true, poNumber: true, status: true, version: true, totalCents: true, currencyCode: true, deletedAt: true, expectedDeliveryDate: true, items: { select: { sku: true, quantityOrdered: true, unitCostCents: true, freeOfCharge: true } } },
  })
  if (!po) throw new Error(`PO not found: ${args.poId}`)
  // An order in the bin goes nowhere (2026-12-24): it was sent to the supplier while nobody could see it any more.
  if (po.deletedAt) throw new Error(`Transition '${args.transition}' not allowed: ${po.poNumber} is in the bin. Restore it first.`)

  // Idempotency: target-status-already-current short-circuits.
  const targetByTransition: Record<WorkflowTransition, PurchaseOrderStatus[]> = {
    'submit-for-review': ['REVIEW', 'APPROVED'], // either, depending on auto-advance
    approve: ['APPROVED'],
    send: ['SUBMITTED'],
    acknowledge: ['ACKNOWLEDGED'],
    cancel: ['CANCELLED'],
  }
  if (targetByTransition[args.transition].includes(po.status)) {
    return {
      poId: po.id,
      poNumber: po.poNumber,
      fromStatus: po.status,
      toStatus: po.status,
      autoAdvanced: [],
    }
  }

  // Forward only with a price on every line (buying/line-price.ts) and a day that is still ahead (buying/wish-day.ts): this is the door of the old pages, the robots and Claude.
  const forward = args.transition === 'submit-for-review' || args.transition === 'approve' || args.transition === 'send'
  if (forward) { assertPriced(po.poNumber, po.items); assertDayAhead(po.poNumber, po.expectedDeliveryDate) }

  // PO.7 — value-based ladder: "always ask" OR a total above the limit stops at REVIEW. The limit is in euro.
  const { needsYes: requireApproval } = await readYesCheck(prisma as never, { totalCents: shownTotal(po.totalCents, po.items), currencyCode: po.currencyCode })

  const result = nextStatus({
    current: po.status,
    transition: args.transition,
    requireApproval,
  })
  if (result.ok === false) throw new Error(result.reason)

  const now = new Date()
  const data: any = { status: result.next }

  // Timestamp + user fields per transition. Auto-advanced
  // intermediate states get stamped too so the audit doesn't show
  // gaps between DRAFT and APPROVED.
  if (args.transition === 'submit-for-review') {
    data.reviewedAt = now
    data.reviewedByUserId = args.userId ?? null
    if (result.autoAdvanced.includes('REVIEW')) {
      // Auto-advanced through REVIEW → APPROVED; stamp APPROVED too.
      data.approvedAt = now
      data.approvedByUserId = args.userId ?? null
    }
  } else if (args.transition === 'approve') {
    data.approvedAt = now
    data.approvedByUserId = args.userId ?? null
  } else if (args.transition === 'send') {
    data.submittedAt = now
    data.submittedByUserId = args.userId ?? null
  } else if (args.transition === 'acknowledge') {
    data.acknowledgedAt = now
  } else if (args.transition === 'cancel') {
    data.cancelledAt = now
    data.cancelledReason = args.cancelReason ?? 'no reason given'
  }

  // MCP full control 08 S9 — a compare-and-set on the status read above (and the version moves): two transitions of
  // one PO at the same moment cannot both land. Before, both read APPROVED, both wrote SUBMITTED and both e-mailed the
  // supplier; a send and a cancel could both "succeed". The loser finds the PO already where it wanted it (the same
  // idempotent answer as above) or is told it moved on.
  // Inbound A3 — in the same transaction, a send makes the PO's units Expected on Inbound (ensureExpectedShipment):
  // either both land or neither does. (A sent PO is not cancelled here; the supplier's decline link does that.)
  const { ensureExpectedShipment, retireExpectedShipments } = await import('./supply/inbound-shipment.service.js')
  const { claimed, expected, retired } = await prisma.$transaction(async (tx) => {
    const claimed = await tx.purchaseOrder.updateMany({
      // The version too on the way forward: the limit and the prices were read above, and lines saved meanwhile are other lines.
      where: { id: po.id, status: po.status, ...(forward ? { version: po.version } : {}) },
      data: { ...data, version: { increment: 1 } },
    })
    if (claimed.count === 0) return { claimed, expected: null, retired: [] as string[] }
    const expected = result.next === 'SUBMITTED' ? await ensureExpectedShipment(tx, po.id) : null
    // A cancelled order delivers nothing: a delivery somebody already planned for it no longer counts as on the way.
    const retired = result.next === 'CANCELLED' ? await retireExpectedShipments(tx, po.id, { bin: false }) : []
    return { claimed, expected, retired }
  })
  if (claimed.count === 0) {
    const now = await prisma.purchaseOrder.findUnique({ where: { id: po.id }, select: { status: true } })
    if (now && targetByTransition[args.transition].includes(now.status)) {
      return { poId: po.id, poNumber: po.poNumber, fromStatus: now.status, toStatus: now.status, autoAdvanced: [] }
    }
    if (now?.status === po.status) throw new BuyingError('CHANGED', `${po.poNumber} was changed at the same moment. Look at it again, then press once more.`)
    throw new Error(`Transition '${args.transition}' not allowed: the PO moved on to ${now?.status ?? 'another status'} meanwhile`)
  }
  const updated = await prisma.purchaseOrder.findUniqueOrThrow({
    where: { id: po.id },
    select: { id: true, poNumber: true, status: true },
  })
  if (retired.length) {
    const { publishInboundEvent } = await import('./inbound-events.service.js')
    for (const shipmentId of retired) publishInboundEvent({ type: 'inbound.cancelled', shipmentId, ts: Date.now() })
  }
  if (expected?.shipmentId) {
    const { publishInboundEvent } = await import('./inbound-events.service.js')
    publishInboundEvent(expected.created
      ? { type: 'inbound.created', shipmentId: expected.shipmentId, ts: Date.now() }
      : { type: 'inbound.updated', shipmentId: expected.shipmentId, reason: 'po-sent', ts: Date.now() })
  }

  // PO.9 — when the operator hits 'send' (APPROVED → SUBMITTED), mint
  // a fresh supplier ack token + email the supplier. The result is
  // attached to the response so the route can surface delivery state
  // to the operator (dryRun / sent / failed). PDF render + delivery
  // failures don't roll back the status transition — the operator
  // can re-send from the detail page if needed.
  let supplierEmail: import('./po-supplier-email.service.js').PoSupplierEmailResult | undefined
  if (args.transition === 'send' && updated.status === 'SUBMITTED') {
    try {
      const { sendPoToSupplier } = await import('./po-supplier-email.service.js')
      supplierEmail = await sendPoToSupplier(po.id, { actor: args.userId })
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn(
        `[po-workflow] supplier email failed for ${updated.poNumber}:`,
        err,
      )
      supplierEmail = {
        ok: false,
        token: '',
        ackUrl: '',
        emailDelivery: {
          sent: false,
          dryRun: false,
          error: err instanceof Error ? err.message : String(err),
        },
      }
    }
  }

  // PO-Plus.2 — when 'submit-for-review' lands at REVIEW (i.e. did
  // NOT auto-advance to APPROVED), notify the approver email. This is
  // the close-out of the PO.7 ladder: the value threshold trips,
  // the PO stops at REVIEW, and now an approver gets a tokenized
  // one-click URL in their inbox.
  let approverEmail: import('./po-approver-email.service.js').PoApproverEmailResult | undefined
  if (
    args.transition === 'submit-for-review' &&
    updated.status === 'REVIEW'
  ) {
    try {
      const { notifyApprover } = await import('./po-approver-email.service.js')
      approverEmail = await notifyApprover(po.id)
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn(
        `[po-workflow] approver notification failed for ${updated.poNumber}:`,
        err,
      )
      approverEmail = {
        ok: false,
        token: '',
        approveUrl: '',
        emailDelivery: {
          sent: false,
          dryRun: false,
          error: err instanceof Error ? err.message : String(err),
        },
      }
    }
  }

  return {
    poId: updated.id,
    poNumber: updated.poNumber,
    fromStatus: po.status,
    toStatus: updated.status,
    autoAdvanced: result.autoAdvanced,
    supplierEmail,
    approverEmail,
  }
}

/**
 * Read-side helper: chronological list of transition timestamps for
 * a PO. Powers the audit endpoint.
 */
export async function getPoAuditTrail(poId: string): Promise<Array<{
  status: PurchaseOrderStatus
  at: Date
  userId: string | null
  reason?: string | null
}>> {
  const po = await prisma.purchaseOrder.findUnique({
    where: { id: poId },
    select: {
      createdAt: true,
      reviewedAt: true,
      reviewedByUserId: true,
      approvedAt: true,
      approvedByUserId: true,
      submittedAt: true,
      submittedByUserId: true,
      acknowledgedAt: true,
      cancelledAt: true,
      cancelledReason: true,
    },
  })
  if (!po) return []

  const trail: Array<{ status: PurchaseOrderStatus; at: Date; userId: string | null; reason?: string | null }> = []
  trail.push({ status: 'DRAFT', at: po.createdAt, userId: null })
  if (po.reviewedAt) trail.push({ status: 'REVIEW', at: po.reviewedAt, userId: po.reviewedByUserId ?? null })
  if (po.approvedAt) trail.push({ status: 'APPROVED', at: po.approvedAt, userId: po.approvedByUserId ?? null })
  if (po.submittedAt) trail.push({ status: 'SUBMITTED', at: po.submittedAt, userId: po.submittedByUserId ?? null })
  if (po.acknowledgedAt) trail.push({ status: 'ACKNOWLEDGED', at: po.acknowledgedAt, userId: null })
  if (po.cancelledAt) trail.push({ status: 'CANCELLED', at: po.cancelledAt, userId: null, reason: po.cancelledReason ?? null })
  trail.sort((a, b) => a.at.getTime() - b.at.getTime())
  return trail
}
