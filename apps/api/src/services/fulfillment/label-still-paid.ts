/**
 * A cancelled order whose label is still paid (06-5): the carrier did not take the label back, or nobody asked. Until 25 December
 * 2026 only a log line knew it: the parcel was "Cancelled", stood in no list, and "Void label" was refused.
 *
 * Now the parcel says so (`heldReason` begins with LABEL_STILL_PAID; no other cancelled parcel has these words), stands under
 * Shipments › Exceptions until a person settled it, can be voided there, and the owners hear it once.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'

export const LABEL_STILL_PAID = 'Cancelled, the label is still paid'
/** Part of its reason when the carrier gave no answer: the money can still come back. */
export const NOBODY_KNOWS_YET = 'did not answer, so nobody knows if the label is void'
export const stillPaidWhere = { status: 'CANCELLED' as const, heldReason: { startsWith: LABEL_STILL_PAID } }
/** Its opposite, written out: a NOT would be "unknown" for an empty reason. */
export const notStillPaidWhere = { OR: [{ status: { not: 'CANCELLED' as const } }, { heldReason: null }, { NOT: { heldReason: { startsWith: LABEL_STILL_PAID } } }] }
export const isStillPaid = (row: { status: string; heldReason?: string | null }): boolean => row.status === 'CANCELLED' && !!row.heldReason?.startsWith(LABEL_STILL_PAID)

/** A label that nobody took back. `costCents` null = the price is not known: do not show 0. */
export interface PaidLabel { shipmentId: string; carrier: string; tracking: string | null; costCents: number | null; why: string }

/** What a parcel must hold to have a label at a carrier. */
export const hasCarrierLabel = (row: { labelUrl?: string | null; sendcloudParcelId?: string | null; carrierShipmentId?: string | null }): boolean => !!(row.labelUrl || row.sendcloudParcelId || row.carrierShipmentId)

/** Writes it on the cancelled parcels and tells the owners, once for each order. Never throws: a cancel goes on without it. */
export async function sayStillPaid(orderId: string, labels: readonly PaidLabel[], db: Pick<Prisma.TransactionClient, 'order' | 'shipment'> = prisma): Promise<void> {
  if (!labels.length) return
  try {
    for (const label of labels) {
      await db.shipment.updateMany({ where: { id: label.shipmentId, status: 'CANCELLED' }, data: { heldReason: `${LABEL_STILL_PAID}: ${label.why.replace(/[.!?\s]+$/, '')}.`, version: { increment: 1 } } })
    }
    const order = await db.order.findUnique({ where: { id: orderId }, select: { channelOrderId: true, workspaceId: true } })
    const { raiseChannelAlertInTx } = await import('../cx/channel-alerts.service.js')
    await raiseChannelAlertInTx(prisma, {
      kind: 'order-cancelled-label-paid', severity: 'danger',
      title: `Order ${order?.channelOrderId ?? ''} is cancelled: do not send its parcel`.replace('  ', ' '),
      body: `${labels.length === 1 ? 'Its label is' : `Its ${labels.length} labels are`} still paid. Take the parcel off the table, then void the label under Shipments › Exceptions. ${labels.map((l) => l.why).filter((why, i, all) => all.indexOf(why) === i).join(' ')}`.trim(),
      entityType: 'Order', entityId: orderId, href: '/fulfillment/outbound/shipments?tab=exceptions',
      meta: { shipmentIds: labels.map((l) => l.shipmentId) },
    }, { workspaceId: order?.workspaceId, actorUserId: null, occurrenceId: `cancelled-label-paid:${labels.map((l) => l.shipmentId).sort().join(',')}` })
  } catch (error) {
    logger.error('[label-still-paid] a paid label of a cancelled order could not be told', { orderId, labels, error: error instanceof Error ? error.message : String(error) })
  }
}
