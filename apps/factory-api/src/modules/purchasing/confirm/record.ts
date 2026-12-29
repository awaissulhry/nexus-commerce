import { said, inWords, InvalidStateError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { planAnswer, type AnswerMode, type LineAnswerInput } from '@nexus/factory-domain/purchasing/confirm/answer'
import { STATUS_WORDS, type PurchaseOrderStatus } from '@nexus/factory-domain/purchasing/orders'
import { PURCHASING_SEND } from '@nexus/factory-domain/purchasing/permissions'
import type { CommandCaller } from '../../../core/command'
import { revokeConfirmLinks } from '../confirm-links'
import { detailInCommand, onOrder } from '../orders'
import { confirmScheduleAsAsked } from '../po-depth/hooks'
import { closeConfirmTasks } from '../portal-orders/tasks'
import { dayValue, officeContextOf, officeOrder } from '../store'
import type { OrderDetail } from '../views'
import { answerFacts } from './read'
import { companyDay } from '../../../core/zones'

/**
 * owr-ov-f1 — the office records the supplier's confirmation (design/finish-audit-2026-12-03 BLOCKS F15, a BUG: only the
 * supplier's link or portal confirmed, the OFFICE channel existed in the schema and nothing used it). The supplier answered
 * by e-mail, on its own PDF or by phone; purchasing.send over the order. ONE command on the order with the version the
 * buyer read (the supplier's own answer on its link, a cancel or a change that committed meanwhile makes it a 409):
 *
 *   1. only an order waiting for its supplier (SENT) is confirmed; changes the supplier proposed are accepted or refused
 *      on the order instead;
 *   2. the answer checked as the link checks it (factory-domain purchasing/confirm/answer planAnswer): every line as
 *      asked, or line by line as asked or with the supplier's own quantity or date (a line it cannot deliver is cancelled,
 *      a split is the line's delivery schedule, first);
 *   3. every line's confirmed quantity and date, the deliveries of a line confirmed as asked, then the order SENT →
 *      CONFIRMED with channel OFFICE (no link, no person of the supplier: the …_buying_depth_w2b guard), the name of the
 *      person the office heard from, the supplier's reference and note; the order's live confirm links stop working and
 *      the supplier's portal request is done; purchase_order.confirmed (channel OFFICE: the worker writes no note, the
 *      office did it).
 */

export interface RecordConfirmationBody {
  readonly version: number
  readonly mode: AnswerMode
  readonly lines?: readonly LineAnswerInput[] | null | undefined
  /** Who confirmed it at the supplier (the person the office heard from). */
  readonly byName?: string | null | undefined
  readonly supplierRef?: string | null | undefined
  readonly note?: string | null | undefined
}

/** The office's words when the line's own reason is left out (the link asks the supplier for one). */
const OFFICE_REASON = 'As the supplier confirmed it (recorded by the office).'
const MAX_NAME = 200

/** Why the office cannot record the supplier's confirmation now, or null. */
export function recordProblem(status: PurchaseOrderStatus): string | null {
  switch (status) {
    case 'SENT':
      return null
    case 'CHANGES_PROPOSED':
      return said("The supplier proposed changes on its link or in the portal: accept or refuse the supplier's changes instead.", 'Il fornitore ha proposto delle modifiche: accettale o rifiutale.')
    case 'DRAFT':
    case 'PENDING_APPROVAL':
      return said('The order is not sent yet: send it (or mark it as sent outside the app) first.', 'L’ordine non è ancora partito: prima mandalo (o segna che è partito fuori dal programma).')
    default:
      return said(`The order is ${STATUS_WORDS[status]}: only an order waiting for its supplier's answer is confirmed.`, 'Si conferma solo un ordine che aspetta la risposta del fornitore: questo non la aspetta.')
  }
}

/** POST /purchasing/orders/:purchaseOrderId/confirmation (purchasing.send): see the module comment. */
export async function recordConfirmation(caller: CommandCaller, orderId: string, body: RecordConfirmationBody, idempotencyKey?: string): Promise<{ order: OrderDetail }> {
  const context = officeContextOf(caller)
  const order = await officeOrder(caller, orderId, PURCHASING_SEND)
  const byName = body.byName?.trim() ? body.byName.trim() : null
  if (byName !== null && byName.length > MAX_NAME) throw new ValidationError('The name is too long.', [{ path: 'body/byName', ...inWords(`At most ${MAX_NAME} characters.`, `Al massimo ${MAX_NAME} caratteri.`) }], 'Il nome è troppo lungo.')
  // The office records what the supplier said: as asked, or its own quantity or date (a cancel or a schedule comes first).
  const issues: Issue[] = (body.lines ?? []).flatMap((line, index) =>
    line.answer === 'AS_ASKED' || line.answer === 'OTHER' ? [] : [{ path: `body/lines/${index}/answer`, ...inWords('The office records a line as asked, or with its own quantity or date: cancel a line the supplier cannot deliver, or give it its delivery schedule, first.', 'Qui una riga si segna come chiesta, o con un’altra quantità o un’altra data. Se il fornitore non può consegnarla, prima annullala; se la consegna in più volte, prima scrivi le consegne.') }],
  )
  if (issues.length > 0) throw new ValidationError(issues[0]!.message, issues)
  return onOrder(caller, order, { name: 'purchasing.confirmByOffice', idempotencyKey, input: { orderId, ...body }, version: body.version }, async (tools, current) => {
    const problem = recordProblem(current.status as PurchaseOrderStatus)
    if (problem) throw new InvalidStateError(problem)
    const { tx, now } = tools
    const facts = await answerFacts(tx, current.id)
    const lines = (body.lines ?? []).map((line) => (line.answer === 'OTHER' && !line.reason?.trim() ? { ...line, reason: OFFICE_REASON } : line))
    const plan = planAnswer(facts.asked, { mode: body.mode, lines, supplierRef: body.supplierRef, note: body.note }, await companyDay(tx, current.companyId, now))
    for (const line of plan.lines) {
      await tx.purchaseOrderLine.updateMany({
        where: { id: line.lineId, purchaseOrderId: current.id, confirmedQuantity: null },
        data: { confirmedQuantity: line.quantity, confirmedDate: line.date === null ? null : dayValue(line.date), version: { increment: 1 } },
      })
    }
    // B-W2b-296: a line confirmed as asked confirms its deliveries, each on its own day.
    await confirmScheduleAsAsked(tools, current.id, plan.lines.map((line) => line.lineId))
    await tx.purchaseOrder.update({
      where: { id: current.id },
      data: { status: 'CONFIRMED', confirmedAt: now, confirmedVia: 'OFFICE', confirmedByName: byName, supplierRef: plan.supplierRef, confirmNote: plan.note },
      select: { id: true },
    })
    // Its link is not needed any more (answering it would be refused), and the portal's request is answered.
    const revoked = await revokeConfirmLinks(tools, current, context.actorId)
    // Done by nobody of the supplier (the …_portal guard: a partner task is done by a person of its partner, or by no one).
    await closeConfirmTasks(tools, current.id, 'DONE')
    const answered = plan.lines.map((line) => ({ lineId: line.lineId, seq: line.seq, kind: line.kind, quantity: line.quantity, date: line.date, reason: line.reason, changes: [...line.changes] }))
    tools.audit({
      action: 'purchasing.confirmByOffice',
      recordType: 'PurchaseOrder',
      recordId: current.id,
      companyId: current.companyId,
      siteId: current.siteId,
      before: { status: 'SENT' },
      after: { status: 'CONFIRMED', channel: 'OFFICE', byName, supplierRef: plan.supplierRef, note: plan.note, summary: plan.summary, lines: answered, revokedLinkIds: revoked },
    })
    tools.emit({
      type: 'purchase_order.confirmed',
      subject: current.id,
      companyId: current.companyId,
      siteId: current.siteId,
      payload: { purchaseOrderId: current.id, number: current.number, partyId: current.partyId, channel: 'OFFICE', linkId: null, lines: plan.lines.length, proposalAccepted: false },
    })
    return detailInCommand(tools, current.id)
  })
}
