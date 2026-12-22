import { isUuid } from '@nexus/factory-domain/core/ids'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import type { CommandTools } from '../../core/command'

/**
 * A customer's "I paid" answered by the money itself: whoever writes down the money that came in answers the note in the same command.
 * The note named by the caller; else the ONE open note of the same customer that says exactly this amount (two or none: nothing is
 * guessed, and a person answers them on the order). A note somebody answered meanwhile stays as it is: it is answered once.
 */
export async function answerNoticeWith(tools: CommandTools, payment: { readonly id: string; readonly companyId: string; readonly partyId: string; readonly amount: number; readonly currency: string }, noticeId?: string): Promise<string | null> {
  if (tools.context.audience !== 'office') return null
  const { tx } = tools
  if (noticeId !== undefined) {
    const named = isUuid(noticeId) ? await tx.paymentNotice.findFirst({ where: { id: noticeId, companyId: payment.companyId, partyId: payment.partyId }, select: { id: true } }) : null
    if (!named) throw new NotFoundError('Payment notice not found.')
  }
  const found = noticeId ?? (await onlyNoteOf(tools, payment))
  if (!found) return null
  const [row] = await tx.$queryRaw<{ state: string; salesOrderId: string }[]>`SELECT state::text AS state, "salesOrderId"::text AS "salesOrderId" FROM "PaymentNotice" WHERE id = ${found}::uuid FOR UPDATE`
  if (!row || row.state !== 'OPEN') return null
  await tx.paymentNotice.update({ where: { id: found }, data: { state: 'RECORDED', answeredAt: tools.now, answeredById: tools.context.actorId, version: { increment: 1 } }, select: { id: true } })
  tools.audit({ action: 'orders.paymentNotice.answer', recordType: 'SalesOrder', recordId: row.salesOrderId, companyId: payment.companyId, before: { noticeId: found, state: 'OPEN' }, after: { noticeId: found, state: 'RECORDED', paymentId: payment.id } })
  tools.emit({ type: 'payment_notice.answered', subject: row.salesOrderId, companyId: payment.companyId, payload: { noticeId: found, salesOrderId: row.salesOrderId, partyId: payment.partyId, answer: 'RECORDED' } })
  return found
}

async function onlyNoteOf(tools: CommandTools, payment: { readonly companyId: string; readonly partyId: string; readonly amount: number; readonly currency: string }): Promise<string | null> {
  const open = await tools.tx.paymentNotice.findMany({ where: { companyId: payment.companyId, partyId: payment.partyId, amount: payment.amount, currency: payment.currency, state: 'OPEN' }, select: { id: true }, take: 2 })
  return open.length === 1 ? open[0]!.id : null
}
