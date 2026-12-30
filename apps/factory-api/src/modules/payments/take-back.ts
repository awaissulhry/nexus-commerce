import type { PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { dayWords } from '@nexus/factory-domain/accounting/periods'
import { DomainError, ForbiddenError, InvalidStateError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { markMoney } from '@nexus/factory-domain/money/marked'
import { PAYMENTS_RECORD, PAYMENTS_VOID } from '@nexus/factory-domain/payments/permissions'
import { answeredBefore, command, type CommandCaller, type CommandTools } from '../../core/command'
import { actorOf } from '../../core/context'
import { honourPeriodLocks } from '../accounting/period-guard'
import { ordersOfInvoices, ordersOfRequests, settleOrders } from '../invoicing/from-shipment/settlement'
import { reopenDepositInCommand } from '../sales/deposits/deposits'
import { lockTakenBack, unaskPaidAheadInCommand } from '../sales/orders/paid-ahead'
import { lockAll, lockMoney } from './locks'
import { recordedByLine, reverseMatch } from './matching/accept'
import { refundedOf } from './refunds'
import { officeContextOf, officePayment, paymentDetail, readPayment, type PaymentDetail } from './store'
import { depositUndoVerdict, reopenEmptyDeposits } from './undo'
import { reverseWriteOffInCommand } from './write-offs/write-offs'

/**
 * POST /payments/:paymentId/take-back { reason }: a payment written down by mistake taken back in one press (payments.void, and
 * payments.record for what it comes off). ONE command: its small differences, then everything it paid, taken back with rows of their own,
 * then the payment voided with the same reason. The invoices are open again and the orders settled again. Nothing is deleted.
 *
 * The payment a line of the bank recorded goes the bank's own way back (its line is to match again). Refused in words:
 *   BANK_LINE       a line of the bank names this payment, which was written down before: that line is taken back first
 *   REFUNDED        part of it was given back, or is to be: that is cancelled first
 *   a deposit       its invoice went or is drafted (a credit note first); a deposit this money had paid in full is asked for again, also when
 *                   the money lies on the invoice of the goods by now
 *   a closed month  the month it came in is closed
 */

export interface TakeBackBody {
  readonly reason: string
  readonly version?: number | undefined
  readonly periodLockOverride?: PeriodLockOverride | undefined
}
export interface TakenBack {
  readonly invoices: { readonly id: string; readonly number: string | null }[]
  readonly depositRequests: string[]
  readonly bankLine: boolean
}

const actorIdOf = (tools: Pick<CommandTools, 'context'>): string | null => (tools.context.audience === 'office' ? tools.context.actorId : null)
const refusal = (code: string, message: string, it?: string) => new DomainError('conflict', message, [{ path: `refusal/${code}`, message }], it === undefined ? undefined : { en: message, it })

export async function takeBackPayment(caller: CommandCaller, paymentId: string, body: TakeBackBody, idempotencyKey?: string): Promise<{ payment: PaymentDetail; takenBack: TakenBack }> {
  const payment = await officePayment(caller, paymentId, PAYMENTS_VOID)
  const context = officeContextOf(caller)
  if (!can(actorOf(context), PAYMENTS_RECORD, { companyId: payment.companyId, partyId: payment.partyId })) throw new ForbiddenError()
  // The same press again after a lost answer: the first answer once more, never "taken back already".
  const byBank = await answeredBefore(caller, 'payments.bank.reverse', idempotencyKey)
  const again = byBank || (await answeredBefore(caller, 'payments.takeBack', idempotencyKey))
  if (payment.status !== 'RECEIVED' && !again) throw new InvalidStateError('This payment is taken back already.', 'Questo pagamento è già annullato.')
  const reason = body.reason.trim()
  // What it pays, as it stands: said in the answer, and the way back the bank's own line takes.
  const before = await caller.withClient(async (db) => {
    const allocations = await db.paymentAllocation.findMany({ where: { paymentId: payment.id }, select: { amount: true, invoiceId: true, depositRequestId: true } })
    const sums = new Map<string, number>()
    for (const row of allocations) {
      const target = (row.invoiceId ?? row.depositRequestId)!
      sums.set(target, (sums.get(target) ?? 0) + row.amount)
    }
    const on = (target: string | null): target is string => target !== null && (again || (sums.get(target) ?? 0) > 0)
    return {
      invoices: await db.invoice.findMany({ where: { id: { in: [...new Set(allocations.map((row) => row.invoiceId).filter(on))] } }, select: { id: true, number: true }, orderBy: { number: 'asc' } }),
      depositRequests: [...new Set(allocations.map((row) => row.depositRequestId).filter(on))].sort(),
      match: await db.bankMatch.findFirst({ where: { paymentId: payment.id, acceptedAt: { not: null }, ...(byBank ? {} : { reversedAt: null }) }, orderBy: { acceptedAt: 'desc' }, select: { id: true, version: true, invoiceIds: true, depositRequestIds: true } }),
    }
  })
  const answer = async (bankLine: boolean) => ({
    payment: await caller.withClient(async (db) => paymentDetail(db, (await readPayment(db, payment.id))!)),
    takenBack: { invoices: before.invoices, depositRequests: before.depositRequests, bankLine },
  })
  const match = before.match
  if (match && (await caller.withClient((db) => recordedByLine(db, { ...match, paymentId: payment.id })))) {
    // (Taken back once, the match is one version on and frozen: the first press named the one before.)
    await reverseMatch(caller, match.id, { version: match.version - (byBank ? 1 : 0), reason, periodLockOverride: body.periodLockOverride }, idempotencyKey)
    return answer(true)
  }
  await command(
    caller,
    { name: 'payments.takeBack', idempotencyKey, input: { paymentId, ...body }, record: { type: 'Payment', id: payment.id, ...(body.version === undefined ? {} : { expectedVersion: body.version }) } },
    (tools) => takeBackInCommand(tools, payment.id, { reason, periodLockOverride: body.periodLockOverride }),
  )
  return answer(false)
}

/** Inside a command on the payment: off everything it paid, then voided. */
async function takeBackInCommand(tools: CommandTools, paymentId: string, input: Pick<TakeBackBody, 'reason' | 'periodLockOverride'>): Promise<{ paymentId: string; reversed: string[] }> {
  const { tx, now } = tools
  const { reason } = input
  await lockMoney(tx, tools.context, 'payment', paymentId)
  const current = (await readPayment(tx, paymentId))!
  if (current.status !== 'RECEIVED') throw new InvalidStateError('This payment is taken back already.', 'Questo pagamento è già annullato.')
  const allocations = await tx.paymentAllocation.findMany({ where: { paymentId }, select: { id: true, amount: true, invoiceId: true, depositRequestId: true, reversalOfId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const reversedIds = new Set(allocations.flatMap((row) => (row.reversalOfId ? [row.reversalOfId] : [])))
  const live = allocations.filter((row) => row.reversalOfId === null && !reversedIds.has(row.id))
  const requestIds = live.flatMap((row) => (row.depositRequestId ? [row.depositRequestId] : []))
  const invoiceIds = live.flatMap((row) => (row.invoiceId ? [row.invoiceId] : []))
  // (Also those its money lay on once: one that is empty now is asked for again. And those an order asks beside the one this money had asked by itself.)
  const asked = await lockTakenBack(tools, paymentId, allocations.flatMap((row) => (row.depositRequestId ? [row.depositRequestId] : [])))
  await lockAll(tx, tools.context, 'invoice', invoiceIds)
  if (await tx.bankMatch.findFirst({ where: { paymentId, acceptedAt: { not: null }, reversedAt: null }, select: { id: true } })) throw refusal('BANK_LINE', 'A line of the bank names this payment: take that line back first, in Bank.', 'Un movimento della banca è collegato a questo pagamento: prima staccalo, in Banca.')
  if ((await refundedOf(tx, paymentId)) > 0) throw refusal('REFUNDED', 'Part of this money was given back, or is to be: cancel that first.', 'Una parte di questi soldi è già restituita, o lo sarà: prima annulla quello.')
  for (const request of await tx.depositRequest.findMany({ where: { id: { in: requestIds } }, select: { id: true, status: true, fiscalDocument: true }, orderBy: { id: 'asc' } })) {
    const verdict = await depositUndoVerdict(tx, request, false, live.filter((row) => row.depositRequestId === request.id).reduce((sum, row) => sum + row.amount, 0))
    if (!verdict.may) throw new DomainError('conflict', verdict.why!.en, [{ path: `refusal/${verdict.code}`, message: verdict.why!.en, words: verdict.why! }], { en: verdict.why!.en, it: verdict.why!.it })
  }
  const receivedOn = current.receivedOn.toISOString().slice(0, 10)
  await honourPeriodLocks(tools, [{ companyId: current.companyId, day: receivedOn, refused: `the payment received on ${dayWords(receivedOn)} (${current.externalRef}) is not taken back`, path: 'body/reason', record: { type: 'Payment', id: paymentId } }], input.periodLockOverride)
  // Its small differences first (they stand on its places), then its places, each with a row of its own.
  for (const writeOff of await tx.paymentWriteOff.findMany({ where: { paymentId, reversalOfId: null, reversals: { none: {} } }, select: { id: true } })) await reverseWriteOffInCommand(tools, writeOff.id, `The payment was taken back: ${reason}`)
  for (const requestId of [...new Set(requestIds)].sort()) await reopenDepositInCommand(tools, requestId, reason)
  const reversed: string[] = []
  for (const allocation of live) {
    const id = newId()
    const target = allocation.invoiceId ? ('INVOICE' as const) : ('DEPOSIT_REQUEST' as const)
    const targetId = (allocation.invoiceId ?? allocation.depositRequestId)!
    await tx.paymentAllocation.create({ data: { id, companyId: current.companyId, partyId: current.partyId, paymentId, invoiceId: allocation.invoiceId, depositRequestId: allocation.depositRequestId, amount: -allocation.amount, reversalOfId: allocation.id, note: reason, createdAt: now, createdById: actorIdOf(tools) }, select: { id: true } })
    tools.audit({ action: 'payments.reverseAllocation', recordType: 'PaymentAllocation', recordId: id, companyId: current.companyId, after: { paymentId, reversalOfId: allocation.id, target, targetId, amount: markMoney('price', -allocation.amount) }, reason })
    tools.emit({ type: 'payment.allocation_reversed', subject: paymentId, companyId: current.companyId, payload: { paymentId, allocationId: id, reversalOfId: allocation.id, target, targetId, partyId: current.partyId } })
    reversed.push(allocation.id)
  }
  await reopenEmptyDeposits(tools, paymentId, reason)
  if (asked) await unaskPaidAheadInCommand(tools, asked, reason)
  await tx.payment.update({ where: { id: paymentId }, data: { status: 'VOIDED', voidedAt: now, voidReason: reason }, select: { id: true } })
  tools.audit({ action: 'payments.void', recordType: 'Payment', recordId: paymentId, companyId: current.companyId, before: { status: 'RECEIVED' }, after: { status: 'VOIDED', reversed }, reason })
  tools.emit({ type: 'payment.voided', subject: paymentId, companyId: current.companyId, payload: { paymentId, partyId: current.partyId } })
  await settleOrders(tools, [...(await ordersOfInvoices(tx, invoiceIds)), ...(await ordersOfRequests(tx, requestIds))])
  return { paymentId, reversed }
}
