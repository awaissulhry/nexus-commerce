import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'

/** This message is the mail an order, or a new link to it, went out with: the request to confirm the order says it already. */
export async function isOrdersOwnMail(db: Pick<FactoryClient | CommandTx, 'emailOutbound' | 'auditLog'>, orderId: string, messageId: string): Promise<boolean> {
  const mail = await db.emailOutbound.findFirst({ where: { messageId }, select: { id: true } })
  if (!mail) return false
  const sent = await db.auditLog.findFirst({
    where: { action: { in: ['purchasing.send', 'purchasing.sendLink'] }, recordType: 'PurchaseOrder', recordId: orderId, after: { path: ['outboundId'], equals: mail.id } },
    select: { id: true },
  })
  return sent !== null
}
