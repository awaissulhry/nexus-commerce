/**
 * Refunds that were paid back before Nexus could prove it, and that have no credit note number.
 *
 * Until December 2026 a refund that a person had to pay on Amazon or Etsy made its return REFUNDED at once, with no proof and no
 * number. Today such a refund waits as "to be paid" (CHANNEL_MANUAL) until it is proven. So a refund that still waits while its
 * return says REFUNDED is one of the old ones. When a proof closes it (settle-refund.service.ts) it gets the true day, but no number
 * by itself: a number of today for money of months ago would stand in the wrong period. The accountant decides; this is their list.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'

/** On the proof of such a refund (`RefundAttempt.rawResponse`). */
export const PAID_BEFORE = 'paidBefore'
/** Read with the return locked, before the proof is written. */
export const wasCalledPaid = (ret: { refundStatus: string }): boolean => ret.refundStatus === 'REFUNDED'

export interface RefundPaidBefore {
  refundId: string
  returnId: string
  rmaNumber: string | null
  orderId: string | null
  orderNumber: string | null
  channel: string
  market: string | null
  /** The day the money went, by the proof. */
  paidAt: Date
  /** What a person wrote when they paid it. */
  amountCents: number
  currencyCode: string
  /** What Amazon's money record says; it can be without the VAT. Null: another proof closed it. */
  amazonCents: number | null
}

/** "Paid back before, without a number": they leave the list when a person takes the number (credit-note.service.ts). Oldest first. */
export async function refundsPaidBefore(span?: { from: Date; to: Date }): Promise<RefundPaidBefore[]> {
  const rows = await prisma.refund.findMany({
    where: {
      channelStatus: 'POSTED', kind: 'CASH', creditNote: null, attempts: { some: { rawResponse: { path: [PAID_BEFORE], equals: true } } },
      ...(span ? { channelPostedAt: { gte: span.from, lt: span.to } } : {}),
    },
    orderBy: [{ channelPostedAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true, returnId: true, channel: true, amountCents: true, currencyCode: true, channelPostedAt: true, createdAt: true, attempts: { select: { rawResponse: true } },
      return: { select: { rmaNumber: true, marketplace: true, orderId: true, order: { select: { channelOrderId: true, marketplace: true } } } },
    },
  })
  return rows.map((r) => {
    const proof = r.attempts.map((a) => a.rawResponse as Prisma.JsonObject | null).find((p) => p?.[PAID_BEFORE] === true)
    const amazon = Math.abs(Number(proof?.amazonAmount ?? Number.NaN))
    return {
      refundId: r.id, returnId: r.returnId, rmaNumber: r.return.rmaNumber, orderId: r.return.orderId, orderNumber: r.return.order?.channelOrderId ?? null, channel: r.channel, market: r.return.order?.marketplace ?? r.return.marketplace,
      paidAt: r.channelPostedAt ?? r.createdAt, amountCents: r.amountCents, currencyCode: r.currencyCode, amazonCents: Number.isFinite(amazon) ? Math.round(amazon * 100) : null,
    }
  })
}
