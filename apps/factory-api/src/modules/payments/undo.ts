import type { PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { dayWords } from '@nexus/factory-domain/accounting/periods'
import { inWords, DomainError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { markMoney } from '@nexus/factory-domain/money/marked'
import { voidProblems } from '@nexus/factory-domain/payments/payments'
import { PAYMENTS_RECORD, PAYMENTS_VOID } from '@nexus/factory-domain/payments/permissions'
import { depositInvoiceHolds, undoVerdictOf, type UndoFacts } from '@nexus/factory-domain/sales/orders/money-plan'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../core/command'
import { actorOf } from '../../core/context'
import { honourPeriodLocks } from '../accounting/period-guard'
import { ordersOfInvoices, settleOrders } from '../invoicing/from-shipment/settlement'
import { reopenDepositInCommand } from '../sales/deposits/deposits'
import { lockTakenBack, unaskPaidAheadInCommand } from '../sales/orders/paid-ahead'
import { lockAll, lockMoney } from './locks'
import { letTheInvoiceAsk } from './deposit-asked'
import { paidOnDeposits } from './paid-on-deposit'
import { refundedOf } from './refunds'
import { allocatedOf, officeContextOf, officePayment, paymentDetail, readPayment, type PaymentDetail } from './store'

/**
 * B-OM-017 (order money tab, lead L5): undo a payment on a deposit request — POST /payments/:paymentId/undo { depositRequestId,
 * reason, version?, periodLockOverride? }, payments.record (and payments.void when the payment pays nothing after). ONE command:
 * the payment's money lock, then the request's, then those of the invoices its money moved onto (reverseAllocation's order); every live
 * allocation of the payment on THIS request, and every part of it that was moved from here onto an invoice, reversed (append-only rows, the
 * reason in their note): it was this deposit's money, wherever it lies now; when the payment then pays nothing, voided with the same reason (the
 * void's checks: nothing refunded, the month's HARD lock refused, a SOFT one with an override reason); the request's order settled
 * again at the end. A request it had paid in full is asked for again; one the payment had asked for by itself (money paid ahead) is not
 * asked at all, as when it is taken back in Money or in Bank. Held in words (the plan read's verdict, factory-domain money-plan
 * `undoVerdictOf`): a deposit invoice (TD02) of the request issued and not credited in full ("a credit note first, in Finance"),
 * its draft, a write-off standing on the payment. Never deleted: reversed and voided rows stay. Audit payments.undoDepositPayment.
 */

export interface UndoPaymentBody {
  readonly depositRequestId: string
  readonly reason: string
  /** The payment's version as read (an edit-conflict guard). */
  readonly version?: number | undefined
  readonly periodLockOverride?: PeriodLockOverride | undefined
}

const actorIdOf = (tools: Pick<CommandTools, 'context'>): string | null => (tools.context.audience === 'office' ? tools.context.actorId : null)

/**
 * Whether `taking` of the money on a deposit request may come off it now, and why not (the plan read's verdict; the month's lock is the void's
 * own refusal): what stays must still cover its issued deposit invoices.
 */
export async function depositUndoVerdict(tx: CommandTx, request: { readonly id: string } & UndoFacts['request'], writeOffStanding: boolean, taking: number) {
  const paid = (await tx.paymentAllocation.aggregate({ where: { depositRequestId: request.id }, _sum: { amount: true } }))._sum.amount ?? 0
  const td02s = await tx.invoice.findMany({ where: { docType: 'TD02', depositRequestId: request.id }, select: { id: true, status: true, grossTotal: true } })
  const issued = td02s.filter((row) => row.status !== 'DRAFT' && row.status !== 'REJECTED')
  const credited = issued.length > 0 ? ((await tx.invoice.aggregate({ where: { docType: 'TD04', status: { not: 'DRAFT' }, creditOfId: { in: issued.map((row) => row.id) } }, _sum: { grossTotal: true } }))._sum.grossTotal ?? 0) : 0
  return undoVerdictOf({
    mayAct: true,
    request: { status: request.status, fiscalDocument: request.fiscalDocument },
    depositInvoiceIssued: depositInvoiceHolds({ paid, taking, invoiced: issued.reduce((sum, row) => sum + row.grossTotal, 0) - credited }),
    depositInvoiceDraft: td02s.some((row) => row.status === 'DRAFT'),
    writeOffStanding,
    hardLocked: false,
  })
}

/**
 * The deposits this payment had paid once, its money being off: one that is not paid in full any more is asked for again, for what is missing;
 * or by the invoice of its goods alone, once they are all invoiced.
 */
export async function reopenEmptyDeposits(tools: CommandTools, paymentId: string, reason: string): Promise<void> {
  const { tx } = tools
  const once = [...new Set((await tx.paymentAllocation.findMany({ where: { paymentId, depositRequestId: { not: null } }, select: { depositRequestId: true } })).map((row) => row.depositRequestId!))].sort()
  const paid = await paidOnDeposits(tx, once)
  for (const requestId of once) {
    const asks = (await tx.depositRequest.findUnique({ where: { id: requestId }, select: { amount: true } }))?.amount ?? 0
    if ((paid.get(requestId) ?? 0) < asks) await reopenDepositInCommand(tools, requestId, reason)
  }
  await letTheInvoiceAsk(tools, once)
}

/** POST /payments/:paymentId/undo. */
export async function undoDepositPayment(caller: CommandCaller, paymentId: string, body: UndoPaymentBody, idempotencyKey?: string): Promise<{ payment: PaymentDetail; undone: { depositRequestId: string; reversed: string[]; voided: boolean } }> {
  const payment = await officePayment(caller, paymentId, PAYMENTS_RECORD)
  const context = officeContextOf(caller)
  const reason = body.reason.trim()
  if (reason.length < 3 || reason.length > 500) throw new ValidationError('Say why the payment is undone.', [{ path: 'body/reason', ...inWords('Say why (3 to 500 characters): it stays on the reversed rows.', 'Scrivi perché (da 3 a 500 caratteri): resta sulle righe annullate.') }], 'Scrivi perché annulli il pagamento.')
  const { result } = await command(
    caller,
    { name: 'payments.undoDepositPayment', idempotencyKey, input: { paymentId, ...body }, record: { type: 'Payment', id: payment.id, ...(body.version === undefined ? {} : { expectedVersion: body.version }) } },
    async (tools) => {
      const { tx, now } = tools
      await lockMoney(tx, tools.context, 'payment', payment.id)
      if (!isUuid(body.depositRequestId)) throw new NotFoundError('Deposit request not found on this payment.')
      // With what its order asks beside it, when this payment had asked for it by itself.
      const asked = await lockTakenBack(tools, payment.id, [body.depositRequestId])
      const current = (await readPayment(tx, payment.id))!
      if (current.status !== 'RECEIVED') throw new InvalidStateError('This payment is voided already: there is nothing to undo.', 'Questo pagamento è già annullato: non c’è niente da annullare.')
      const request = await tx.depositRequest.findUnique({ where: { id: body.depositRequestId }, select: { id: true, status: true, fiscalDocument: true, orderId: true, partyId: true } })
      if (!request || request.partyId !== current.partyId) throw new NotFoundError('Deposit request not found on this payment.')
      const allocations = await tx.paymentAllocation.findMany({ where: { paymentId: current.id }, select: { id: true, amount: true, invoiceId: true, depositRequestId: true, reversalOfId: true, carriedFrom: { select: { depositRequestId: true } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
      const reversedIds = new Set(allocations.flatMap((row) => (row.reversalOfId ? [row.reversalOfId] : [])))
      const live = allocations.filter((row) => row.reversalOfId === null && !reversedIds.has(row.id) && (row.depositRequestId === request.id || (row.invoiceId !== null && row.carriedFrom?.depositRequestId === request.id)))
      if (live.length === 0) throw new InvalidStateError('This payment places nothing on this deposit request: there is nothing to undo.', 'Questo pagamento non ha soldi su questa richiesta di acconto: non c’è niente da annullare.')
      // Held in words, as the plan read says it (its verdict; the HARD month lock is the void's own refusal below).
      const standing = await tx.paymentWriteOff.findFirst({ where: { paymentId: current.id, reversalOfId: null, reversals: { none: {} } }, select: { id: true } })
      const invoiceIds = [...new Set(live.flatMap((row) => (row.invoiceId ? [row.invoiceId] : [])))].sort()
      await lockAll(tx, tools.context, 'invoice', invoiceIds)
      const verdict = await depositUndoVerdict(tx, request, standing !== null, live.reduce((sum, row) => sum + (row.depositRequestId ? row.amount : 0), 0))
      if (!verdict.may) throw new DomainError('conflict', verdict.why!.en, [{ path: `undo/${verdict.code}`, ...inWords(verdict.why!.en, verdict.why!.it) }], { en: verdict.why!.en, it: verdict.why!.it })
      // Said paid in full by this money: asked for again, before its money comes off.
      await reopenDepositInCommand(tools, request.id, reason)
      // Its places reversed, on the request and on the invoices it moved onto (append-only rows).
      const reversed: string[] = []
      for (const allocation of live) {
        const id = newId()
        const target = allocation.invoiceId ? ('INVOICE' as const) : ('DEPOSIT_REQUEST' as const)
        const targetId = allocation.invoiceId ?? request.id
        await tx.paymentAllocation.create({ data: { id, companyId: current.companyId, partyId: current.partyId, paymentId: current.id, invoiceId: allocation.invoiceId, depositRequestId: allocation.depositRequestId, amount: -allocation.amount, reversalOfId: allocation.id, note: reason, createdAt: now, createdById: actorIdOf(tools) }, select: { id: true } })
        tools.audit({ action: 'payments.reverseAllocation', recordType: 'PaymentAllocation', recordId: id, companyId: current.companyId, after: { paymentId: current.id, reversalOfId: allocation.id, target, targetId, amount: markMoney('price', -allocation.amount) }, reason })
        tools.emit({ type: 'payment.allocation_reversed', subject: current.id, companyId: current.companyId, payload: { paymentId: current.id, allocationId: id, reversalOfId: allocation.id, target, targetId, partyId: current.partyId } })
        reversed.push(allocation.id)
      }
      // Once all goods are invoiced their invoice asks for it, not the deposit as well.
      await letTheInvoiceAsk(tools, [request.id])
      if (asked?.requestId === request.id) await unaskPaidAheadInCommand(tools, asked, reason)
      // A payment that pays nothing now is voided with the same reason (the rest of one that pays more stays on it, in Finance).
      let voided = false
      if ((await allocatedOf(tx, current.id)) === 0) {
        if (!can(actorOf(context), PAYMENTS_VOID, { companyId: current.companyId, partyId: current.partyId })) throw new ForbiddenError('The payment would pay nothing after: voiding it needs the right to void payments.', 'Poi il pagamento non pagherebbe più niente: per annullarlo ti serve il permesso di annullare i pagamenti.')
        const problems = voidProblems({ status: current.status, allocated: 0, refunded: await refundedOf(tx, current.id) })
        if (problems.length > 0) throw new InvalidStateError(problems.join(' '))
        const receivedOn = current.receivedOn.toISOString().slice(0, 10)
        await honourPeriodLocks(tools, [{ companyId: current.companyId, day: receivedOn, refused: `the payment received on ${dayWords(receivedOn)} (bank reference ${current.externalRef}) is not voided`, path: 'paymentId', record: { type: 'Payment', id: current.id } }], body.periodLockOverride)
        await tx.payment.update({ where: { id: current.id }, data: { status: 'VOIDED', voidedAt: now, voidReason: reason }, select: { id: true } })
        tools.audit({ action: 'payments.void', recordType: 'Payment', recordId: current.id, companyId: current.companyId, before: { status: 'RECEIVED' }, after: { status: 'VOIDED' }, reason })
        tools.emit({ type: 'payment.voided', subject: current.id, companyId: current.companyId, payload: { paymentId: current.id, partyId: current.partyId } })
        voided = true
      }
      const undone = live.reduce((sum, row) => sum + row.amount, 0)
      tools.audit({ action: 'payments.undoDepositPayment', recordType: 'Payment', recordId: current.id, companyId: current.companyId, before: { status: 'RECEIVED', depositRequestId: request.id }, after: { depositRequestId: request.id, reversed, amount: markMoney('price', undone), voided }, reason })
      // Taking money back unsettles a settled order: announced at the end (its 'order' lock last).
      await settleOrders(tools, [...new Set([...(request.orderId ? [request.orderId] : []), ...(await ordersOfInvoices(tx, invoiceIds))])])
      return { reversed, voided }
    },
  )
  return { payment: await caller.withClient(async (client) => paymentDetail(client, (await readPayment(client, payment.id))!)), undone: { depositRequestId: body.depositRequestId, reversed: result.reversed, voided: result.voided } }
}
