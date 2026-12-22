import { toUtcIso } from '@nexus/factory-domain/core/time'
import { events as emailEvents } from '@nexus/factory-domain/email/events'
import type { Prisma } from '@nexus/factory-db'
import { command, type CommandCaller } from '../../../core/command'
import { defineHandler, type EventHandler } from '../../../platform/outbox/dispatch'

/**
 * "The confirmation was sent" is said when its mail is queued (confirmation.ts), and with the factory's own mailbox that mail may wait
 * for days, or never go. The worker's handler `sales.confirmationMail` of email.status_changed keeps the order true:
 *
 *   the mail did not go, was stopped, or came back   the order goes back to what it said before that sending ("not sent", or the last
 *                                                    sending that did go), so its page asks for the sending again
 *   the same mail went after all ("Send again")      the order says "sent" again, from when it went
 *
 * A mail nobody is sure about (it may have arrived) changes nothing: a person decides. ONE command as the tenant's system, audited; a
 * repeated event changes nothing.
 */

const [, statusChanged] = emailEvents
const NOT_GONE: ReadonlySet<string> = new Set(['FAILED', 'WITHDRAWN', 'BOUNCED'])
type Said = { readonly confirmationSentAt?: string | null; readonly confirmationVersion?: number | null }

export async function confirmationMailChanged(caller: CommandCaller, orderId: string, outboundId: string): Promise<'TAKEN_BACK' | 'SENT' | null> {
  const seen = await caller.withClient((client) => factsOf(client, orderId, outboundId))
  if (!seen || changeOf(seen) === null) return null
  const { result } = await command(caller, { name: 'orders.confirmationMail', input: { orderId, outboundId } }, async (tools) => {
    await tools.tx.$queryRaw`SELECT id FROM "SalesOrder" WHERE id = ${orderId}::uuid FOR UPDATE`
    const facts = await factsOf(tools.tx, orderId, outboundId)
    const change = facts && changeOf(facts)
    if (!facts || !change) {
      tools.audit({ action: 'orders.confirmationMail', recordType: 'SalesOrder', recordId: orderId, after: { outboundId, unchanged: true } })
      return { change: null }
    }
    await tools.tx.salesOrder.update({ where: { id: orderId }, data: { confirmationSentAt: change.at, confirmationVersion: change.version, updatedAt: tools.now, version: { increment: 1 } }, select: { id: true } })
    tools.audit({
      action: 'orders.confirmationMail',
      recordType: 'SalesOrder',
      recordId: orderId,
      companyId: facts.order.companyId,
      before: { confirmationSentAt: iso(facts.order.confirmationSentAt), confirmationVersion: facts.order.confirmationVersion },
      after: { confirmationSentAt: iso(change.at), confirmationVersion: change.version, mail: facts.mail.status },
    })
    return { change: change.kind }
  })
  return result.change
}

const iso = (at: Date | null): string | null => (at ? toUtcIso(at) : null)

/** The order, the mail, and what the sending wrote down: null when this mail carried no confirmation (a word on the order's thread). */
async function factsOf(client: Prisma.TransactionClient, orderId: string, outboundId: string) {
  const sending = await client.auditLog.findFirst({ where: { recordType: 'SalesOrder', recordId: orderId, action: 'orders.sendConfirmation', after: { path: ['outboundId'], equals: outboundId } }, select: { before: true, after: true } })
  if (!sending) return null
  const order = await client.salesOrder.findUnique({ where: { id: orderId }, select: { companyId: true, confirmationSentAt: true, confirmationVersion: true } })
  const mail = await client.emailOutbound.findUnique({ where: { id: outboundId }, select: { status: true, failureCode: true, queuedAt: true, sentAt: true } })
  return order && mail ? { order, mail, before: (sending.before ?? {}) as Said, after: (sending.after ?? {}) as Said } : null
}

function changeOf({ order, mail, before, after }: NonNullable<Awaited<ReturnType<typeof factsOf>>>): { readonly kind: 'TAKEN_BACK' | 'SENT'; readonly at: Date | null; readonly version: number | null } | null {
  const carried = order.confirmationSentAt?.getTime() === mail.queuedAt.getTime()
  if (NOT_GONE.has(mail.status) && mail.failureCode !== 'NOT_SURE' && carried) {
    const at = before.confirmationSentAt ? new Date(before.confirmationSentAt) : null
    return { kind: 'TAKEN_BACK', at, version: at ? (before.confirmationVersion ?? null) : null }
  }
  // Sent again and gone: unless a newer sending says more already.
  const newer = order.confirmationSentAt !== null && order.confirmationSentAt.getTime() >= mail.queuedAt.getTime()
  const version = after.confirmationVersion ?? null
  return mail.status === 'SENT' && mail.sentAt && !newer && version !== null && version >= (order.confirmationVersion ?? 0) ? { kind: 'SENT', at: mail.sentAt, version } : null
}

export const CONFIRMATION_MAIL_HANDLER = 'sales.confirmationMail'

export function confirmationMailHandler(): EventHandler {
  return defineHandler({
    name: CONFIRMATION_MAIL_HANDLER,
    events: [statusChanged.type],
    async handle(event, tools) {
      const { outboundId, recordType, recordId, status } = statusChanged.payload.parse(event.payload)
      if (recordType === 'SalesOrder' && recordId && (NOT_GONE.has(status) || status === 'SENT')) await confirmationMailChanged(tools.caller, recordId, outboundId)
    },
  })
}
