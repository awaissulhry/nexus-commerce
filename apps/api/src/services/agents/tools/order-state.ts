/**
 * Where an order stands at the moment Claude writes to its buyer about it (`send-customer-message`, `message-buyers`). Words like "your order leaves one
 * day later" are wrong for an order that is cancelled or paid back, also when the money went back on the channel and the order still says "delivered".
 * `status` is one short word or two for a preview: another one at the run means that the order moved since somebody read it.
 */
import prisma from '../../../db.js'
import { refundableOn } from '../../refunds/refundable.js'

export interface OrderState { status: string; /** Why nothing more happens with it, as the end of a sentence; null = it goes on. */ closed: string | null }

export async function orderStateOf(order: { id: string; status: unknown; cancelledAt: Date | null }): Promise<OrderState> {
  const status = String(order.status)
  if (status === 'CANCELLED') return { status, closed: 'this order is cancelled' }
  if (status === 'REFUNDED') return { status, closed: 'this order is paid back' }
  if (status === 'RETURNED') return { status, closed: 'this order came back' }
  if (order.cancelledAt) return { status: `${status}, cancelled`, closed: 'this order is cancelled' }
  // Asked of the money itself: Nexus's own refunds and the records of the channel, the larger of the two.
  const money = await refundableOn(order.id)
  return money && money.refundedCents > 0 && money.leftCents === 0 ? { status: `${status}, paid back in full`, closed: 'this order is paid back in full' } : { status, closed: null }
}
export async function readOrderState(orderId: string): Promise<OrderState | null> {
  const order = await prisma.order.findFirst({ where: { id: orderId, deletedAt: null }, select: { id: true, status: true, cancelledAt: true } })
  return order && orderStateOf(order)
}
