import type { Prisma } from '@nexus/factory-db'
import { dayWords } from '@nexus/factory-domain/accounting/periods'
import { said, inWords, ConflictError, DomainError, InvalidStateError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { isBusinessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { markMoney, asMoney } from '@nexus/factory-domain/money/marked'
import { bankReferenceProblem, manualMethodRefusal, isOwnReference, normaliseBankReference, ownReference, openOnDeposit, openOnInvoice, PAYMENT_REFUSALS, planAllocations, voidProblems, type AllocationAsk, type AllocationTarget, type PaymentMethod, type PaymentStatus } from '@nexus/factory-domain/payments/payments'
import { PAYMENTS_RECORD, PAYMENTS_VIEW, PAYMENTS_VOID } from '@nexus/factory-domain/payments/permissions'
import { PAYMENTS_WRITE_OFF } from '@nexus/factory-domain/payments/write-offs/permissions'
import { answeredBefore, command, type CommandCaller, type CommandTools } from '../../core/command'
import { sellerAbroadOf } from '../invoicing/abroad'
import { actorOf } from '../../core/context'
import { serverClock } from '../../core/time'
import { ordersOfInvoices, ordersOfRequests, settleOrders } from '../invoicing/from-shipment/settlement'
import { honourPeriodLocks } from '../accounting/period-guard'
import type { PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { partyNameOf } from '@nexus/factory-domain/threads/chat/conversations'
import { markDepositPaid } from '../sales/deposits/deposits'
import { askPaidAheadInCommand } from '../sales/orders/paid-ahead'
import { followDepositInCommand } from '../sales/orders/schedule'
import { lockAll, lockMoney, tenantOf } from './locks'
import { answerNoticeWith } from './notices'
import { refundedOf } from './refunds'
import { overpaymentsWrittenOff, overpaymentWrittenOff, underpaymentWrittenOff } from './write-offs/sums'
import { closeShortInCommand } from './write-offs/write-offs'
import { PAYMENT_FILTERS } from '@nexus/factory-domain/views/filters/lists/finance' // N33
import { asksOf, dayWhere, filterWhere, numberRange } from '../../platform/list-filters/where' // N33
import { allocatedOf, assertMay, officeContextOf, officePayment, paymentDetail, placedOn, readPayment, targetLabels, type PaymentDetail, type PaymentRow, type Reader } from './store'
import { paidOnDeposit } from './paid-on-deposit'
import { depositUndoVerdict } from './undo'
import { companyDay } from '../../core/zones'
import { groupToday, onItsDay, type GroupToday } from '../../core/today'

/**
 * Payments received (B-W1-28; FIN-121, FIN-122; Q12: bank transfers; A2 SCR-082): record a transfer (its bank reference
 * unique in the company: a transfer counts once), allocate it to deposit requests and issued TD01/TD24 invoices (B-W2b-GB02:
 * and TD05 debit notes) (never
 * past what it has left, nor past what a target is open for: the rest stays unallocated, on account), take an
 * allocation back (a reversal row: the ledger is append-only), void a payment typed by mistake once nothing is
 * allocated. A deposit request whose allocations cover it becomes PAID in the same command (markDepositPaid, sales/deposits).
 *
 * Locks (payments/locks.ts, the …_money_guards triggers' order): the payment (a new row, or command()'s version bump on
 * it, then its money lock), then its targets in id order (deposit requests, then invoices); every sum is read under them.
 */

const blankToNull = (value: string | null | undefined): string | null => (value === undefined || value === null || value.trim() === '' ? null : value.trim())
const dateValue = (day: string): Date => new Date(`${day}T00:00:00.000Z`)
const actorIdOf = (tools: Pick<CommandTools, 'context'>): string | null => (tools.context.audience === 'office' ? tools.context.actorId : null)
export const isUniqueViolation = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === 'P2002'

export interface AllocationInput {
  readonly depositRequestId?: string | undefined
  readonly invoiceId?: string | undefined
  /** Minor units; absent: as much as fits. */
  readonly amount?: number | undefined
}

/** One allocation written, for the answer and the events. */
export interface Allocated {
  readonly allocationId: string
  readonly target: AllocationTarget
  readonly targetId: string
  readonly amount: number
}

const requestLabel = (number: string | null) => (number ? `deposit request of order ${number}` : 'deposit request')

/**
 * Inside a command that holds the payment (a new row, or its version bump): allocates it to the targets, in order,
 * under the payment's lock and the targets' (sorted). Refuses (409, every problem) a target of another company or party,
 * not open, in another currency, or an amount that passes a cap; an ask without an amount takes what fits. A deposit
 * request it covers becomes PAID. Returns the allocations written.
 */
export async function allocateInCommand(tools: CommandTools, payment: Pick<PaymentRow, 'id' | 'companyId' | 'partyId' | 'currency' | 'amount' | 'status'>, asks: readonly AllocationInput[], path = 'body/allocations', options: { readonly settle?: boolean } = {}): Promise<Allocated[]> {
  const { tx, context } = tools
  if (asks.length === 0) return []
  if (payment.status !== 'RECEIVED') throw new InvalidStateError(`The payment is ${payment.status}; it pays nothing.`, 'Questo pagamento è annullato: non paga niente.')
  const issues: Issue[] = []
  asks.forEach((ask, index) => {
    if ((ask.depositRequestId === undefined) === (ask.invoiceId === undefined)) issues.push({ path: `${path}/${index}`, ...inWords('Name one deposit request or one invoice.', 'Scegli una richiesta di acconto, o una fattura.') })
  })
  if (issues.length > 0) throw new ValidationError(issues[0]!.message, issues)
  await lockMoney(tx, context, 'payment', payment.id)
  await lockAll(tx, context, 'deposit', asks.flatMap((ask) => (ask.depositRequestId ? [ask.depositRequestId] : [])))
  await lockAll(tx, context, 'invoice', asks.flatMap((ask) => (ask.invoiceId ? [ask.invoiceId] : [])))

  const planned: AllocationAsk[] = []
  const requests = new Map<string, { amount: number; orderId: string | null }>()
  for (const [index, ask] of asks.entries()) {
    const at = `${path}/${index}`
    if (ask.depositRequestId !== undefined) {
      const request = isUuid(ask.depositRequestId) ? await tx.depositRequest.findUnique({ where: { id: ask.depositRequestId }, select: { id: true, companyId: true, partyId: true, status: true, currency: true, amount: true, orderId: true, order: { select: { number: true } } } }) : null
      if (!request || request.companyId !== payment.companyId || request.partyId !== payment.partyId) {
        issues.push({ path: `${at}/depositRequestId`, ...inWords("Not a deposit request of this payment's customer and company.", 'Questa richiesta di acconto non è del cliente e della società del pagamento.') })
        continue
      }
      const label = requestLabel(request.order?.number ?? null)
      if (request.status !== 'OPEN') issues.push({ path: `${at}/depositRequestId`, ...inWords(`The ${label} is ${request.status}: payments go to an OPEN request.`, 'Questa richiesta di acconto non aspetta più soldi: un pagamento va su una richiesta aperta.') })
      else if (request.currency !== payment.currency) issues.push({ path: `${at}/depositRequestId`, ...inWords(`The ${label} is in ${request.currency}, the payment in ${payment.currency}.`, `Questa richiesta di acconto è in ${request.currency}, il pagamento in ${payment.currency}.`) })
      else {
        const allocated = await paidOnDeposit(tx, request.id)
        requests.set(request.id, { amount: request.amount, orderId: request.orderId })
        planned.push({ target: 'DEPOSIT_REQUEST', targetId: request.id, open: openOnDeposit(request.amount, allocated), amount: ask.amount, path: at, label })
      }
      continue
    }
    const invoice = isUuid(ask.invoiceId!) ? await tx.invoice.findUnique({ where: { id: ask.invoiceId! }, select: { id: true, companyId: true, buyerPartyId: true, status: true, docType: true, number: true, currency: true, grossTotal: true } }) : null
    if (!invoice || invoice.companyId !== payment.companyId || invoice.buyerPartyId !== payment.partyId) {
      issues.push({ path: `${at}/invoiceId`, ...inWords("Not an invoice of this payment's customer and company.", 'Questa fattura non è del cliente e della società del pagamento.') })
      continue
    }
    const label = `invoice ${invoice.number ?? '(draft)'}`
    if (invoice.status === 'DRAFT') issues.push({ path: `${at}/invoiceId`, ...inWords(`The ${label} is a draft: a payment goes to an issued invoice.`, 'Questa fattura è una bozza: un pagamento va su una fattura fatta.') })
    // B-W2b-GB02 (G150): a debit note (TD05) is paid like an invoice; a self-invoice (TD16-TD20) is never the customer's.
    else if (invoice.docType !== 'TD01' && invoice.docType !== 'TD24' && invoice.docType !== 'TD05') {
      issues.push({ path: `${at}/invoiceId`, message: invoice.docType === 'TD02' ? said(`The ${label} is a deposit invoice: it is paid through its deposit request.`, 'Questa è una fattura di acconto: si paga con la sua richiesta di acconto.') : invoice.docType === 'TD04' ? said(`The ${label} is a credit note: it is not paid.`, 'Questa è una nota di credito: non si paga.') : said(`The ${label} is a self-invoice of a purchase: it is not paid by a customer.`, 'Questa è un’autofattura di un acquisto: un cliente non la paga.') })
    } else if (invoice.currency !== payment.currency) issues.push({ path: `${at}/invoiceId`, ...inWords(`The ${label} is in ${invoice.currency}, the payment in ${payment.currency}.`, `Questa fattura è in ${invoice.currency}, il pagamento in ${payment.currency}.`) })
    else {
      const credited = (await tx.invoice.aggregate({ where: { creditOfId: invoice.id, docType: 'TD04', status: { not: 'DRAFT' } }, _sum: { grossTotal: true } }))._sum.grossTotal ?? 0
      const allocated = (await tx.paymentAllocation.aggregate({ where: { invoiceId: invoice.id }, _sum: { amount: true } }))._sum.amount ?? 0
      // B-W2b-393: a small difference written off on the invoice (UNDERPAYMENT) is closed, as the database's cap counts it.
      planned.push({ target: 'INVOICE', targetId: invoice.id, open: openOnInvoice(invoice.grossTotal, credited, allocated + (await underpaymentWrittenOff(tx, invoice.id))), amount: ask.amount, path: at, label })
    }
  }
  if (issues.length > 0) throw new DomainError('conflict', issues.length === 1 ? issues[0]!.message : 'These allocations cannot be made.', issues, issues.length === 1 ? undefined : { en: 'These allocations cannot be made.', it: 'Questi soldi non possono andare così: correggi i punti segnati.' })
  // B-W2a-61: a live refund of the payment's unplaced part (its credit balance) holds that money too.
  // B-W2b-393: and what an OVERPAYMENT write-off keeps.
  const unallocated = payment.amount - (await allocatedOf(tx, payment.id)) - (await refundedOf(tx, payment.id)) - (await overpaymentWrittenOff(tx, payment.id))
  const plan = planAllocations(unallocated, planned, payment.currency)
  if (plan.issues.length > 0) throw new DomainError('conflict', plan.issues.length === 1 ? plan.issues[0]!.message : 'These allocations cannot be made.', plan.issues, plan.issues.length === 1 ? undefined : { en: 'These allocations cannot be made.', it: 'Questi soldi non possono andare così: correggi i punti segnati.' })

  const written: Allocated[] = []
  for (const allocation of plan.allocations) {
    const id = newId()
    await tx.paymentAllocation.create({
      data: {
        id,
        companyId: payment.companyId,
        partyId: payment.partyId,
        paymentId: payment.id,
        ...(allocation.target === 'INVOICE' ? { invoiceId: allocation.targetId } : { depositRequestId: allocation.targetId }),
        amount: allocation.amount,
        createdAt: tools.now,
        createdById: actorIdOf(tools),
      },
      select: { id: true },
    })
    tools.audit({ action: 'payments.allocate', recordType: 'PaymentAllocation', recordId: id, companyId: payment.companyId, after: { paymentId: payment.id, target: allocation.target, targetId: allocation.targetId, amount: markMoney('price', allocation.amount) } })
    tools.emit({ type: 'payment.allocated', subject: payment.id, companyId: payment.companyId, payload: { paymentId: payment.id, allocationId: id, target: allocation.target, targetId: allocation.targetId, partyId: payment.partyId /* B-SA-004 */ } })
    written.push({ allocationId: id, ...allocation })
  }
  for (const [requestId, request] of requests) {
    const allocated = await paidOnDeposit(tx, requestId)
    if (allocated >= request.amount) await markDepositPaid(tools, { id: requestId, companyId: payment.companyId, partyId: payment.partyId, orderId: request.orderId })
  }
  // B-W1-51: the orders these targets are about may become settled (the balance paid), announced at the end. A caller that
  // does more after the allocation (deposits.ts issues the TD02 first) announces them itself, at its own end.
  if (options.settle !== false) {
    await settleOrders(tools, [
      ...(await ordersOfInvoices(tx, written.flatMap((allocation) => (allocation.target === 'INVOICE' ? [allocation.targetId] : [])))),
      ...(await ordersOfRequests(tx, written.flatMap((allocation) => (allocation.target === 'DEPOSIT_REQUEST' ? [allocation.targetId] : [])))),
    ])
  }
  return written
}

// ---- record -----------------------------------------------------------------------------------------------------------

export interface RecordPaymentInput {
  readonly companyId: string
  readonly partyId: string
  readonly amount?: number | undefined
  readonly currency?: string | undefined
  readonly receivedOn: string
  /** The bank's words of the transfer (CRO / TRN); absent: cash, or the words are not at hand. The payment then gets a reference of its own. */
  readonly externalRef?: string | null | undefined
  /** BANK_TRANSFER (absent: the same), CASH or BY_HAND; B-W2b-F7: CARD and SEPA_DEBIT come from a payment intent, refused here in words. */
  readonly method?: PaymentMethod | undefined
  /** Without the bank's words: this is other money than the payment of the same customer, day and amount that is booked already. */
  readonly notTheSame?: boolean | undefined
  readonly internalNote?: string | null | undefined
  readonly allocations?: readonly AllocationInput[] | undefined
  /** The customer's "I paid" this money answers. */
  readonly noticeId?: string | undefined
  /** The bank kept the little that is missing: the invoices this money goes on are closed with it, within the company's limit. */
  readonly closeShort?: boolean | undefined
  /** Paid ahead for an order that asked for no deposit. */
  readonly forOrder?: { readonly orderId: string; readonly amount?: number | undefined } | undefined
  /** B-W2a-F8: the reason a payment dated inside a SOFT-locked month goes in anyway. */
  readonly periodLockOverride?: PeriodLockOverride | undefined
}

export interface CheckedPayment {
  /** The payment's id, when its own reference is made of it. */
  readonly id?: string
  readonly companyId: string
  readonly partyId: string
  readonly amount: number
  readonly currency: string
  readonly receivedOn: string
  readonly externalRef: string
  readonly method: PaymentMethod
  readonly internalNote: string | null
  /** Written without the bank's words and not said to be other money: the same money is asked about once more under its lock. */
  readonly askSame?: boolean
}

/**
 * The facts of a payment to record, checked (400 / 404 / 409 for a reference counted already). B-W2b-F7: a card or SEPA debit payment
 * comes only from a succeeded payment intent (B-W2b-185), so typed by hand it is refused in words before anything else (400, issue
 * `body/method/PROVIDER_ONLY`). Money without the bank's words (cash, or a transfer whose words are not at hand) is held to its customer, day
 * and amount instead: the same three booked already is asked about first (409, `body/externalRef/SAME_MONEY`), so two people who book one
 * envelope book it once.
 */
export async function checkPayment(caller: CommandCaller, body: Omit<RecordPaymentInput, 'allocations'>, again = false): Promise<CheckedPayment> {
  const method = body.method ?? 'BANK_TRANSFER'
  const refusal = manualMethodRefusal(method)
  if (refusal) throw new ValidationError(PAYMENT_REFUSALS[refusal], [{ path: `body/method/${refusal}`, message: PAYMENT_REFUSALS[refusal] }])
  const issues: Issue[] = []
  if (body.amount === undefined) issues.push({ path: 'body/amount', ...inWords('Send the amount received.', 'Scrivi quanto è arrivato.') })
  else if (!Number.isSafeInteger(body.amount) || body.amount <= 0) issues.push({ path: 'body/amount', ...inWords('An amount above 0, in minor units (cents).', 'Scrivi una somma sopra lo zero.') })
  const bankWords = normaliseBankReference(body.externalRef)
  const referenceProblem = bankWords === null ? null : bankReferenceProblem(bankWords)
  if (referenceProblem) issues.push({ path: 'body/externalRef', message: referenceProblem })
  const today = await caller.withClient((client) => companyDay(client, body.companyId, serverClock.now()))
  if (!isBusinessDate(body.receivedOn)) issues.push({ path: 'body/receivedOn', ...inWords('Expected the value date, YYYY-MM-DD.', 'Scrivi il giorno in cui sono arrivati.') })
  else if (body.receivedOn > today) issues.push({ path: 'body/receivedOn', ...inWords('The money arrived on a day that has not come yet: check the value date.', 'Questo giorno deve ancora venire: controlla quando sono arrivati i soldi.') })
  if (issues.length > 0) throw new ValidationError(issues[0]!.message, issues)
  const id = newId()
  const externalRef = bankWords ?? ownReference(id)
  return caller.withClient(async (client) => {
    const [company, party] = [await client.company.findUnique({ where: { id: body.companyId }, select: { id: true, currency: true } }), await client.party.findUnique({ where: { id: body.partyId }, select: { id: true, companyId: true } })]
    if (!company) throw new NotFoundError('Company not found.')
    if (!party || (party.companyId !== null && party.companyId !== company.id)) throw new NotFoundError('Customer not found.')
    const currency = body.currency ?? company.currency
    // A company outside Italy is paid in the money of its invoices.
    if (currency !== 'EUR' && !(await sellerAbroadOf(client, company.id))) throw new ValidationError('Payments are recorded in euro (W1).', [{ path: 'body/currency', ...inWords('Expected EUR.', 'Serve EUR.') }], 'Per ora i pagamenti si scrivono in euro.')
    // `again`: the same press after a lost answer; what is booked already is its own money.
    if (again) return { id, companyId: company.id, partyId: party.id, amount: body.amount!, currency, receivedOn: body.receivedOn, externalRef, method, internalNote: blankToNull(body.internalNote) }
    if (bankWords !== null) await refuseCountedReference(client, company.id, externalRef)
    else if (!body.notTheSame) await refuseSameMoney(client, { companyId: company.id, partyId: party.id, amount: body.amount!, currency, receivedOn: body.receivedOn })
    return { id, companyId: company.id, partyId: party.id, amount: body.amount!, currency, receivedOn: body.receivedOn, externalRef, method, internalNote: blankToNull(body.internalNote), askSame: bankWords === null && !body.notTheSame }
  })
}

/** A bank reference already recorded in the company: 409 saying when (A2 SCR-082: "This reference was recorded on 3 Nov"). */
async function refuseCountedReference(db: Reader, companyId: string, externalRef: string): Promise<void> {
  const existing = await db.payment.findFirst({ where: { companyId, externalRef }, select: { id: true, receivedOn: true, createdAt: true } })
  if (existing) {
    // B-W2b-F35: the company's day it was recorded on (a person reads it), not its UTC day.
    const on = await companyDay(db, companyId, existing.createdAt)
    throw new DomainError('conflict', `This bank reference was recorded on ${on} (payment ${existing.id}, received ${existing.receivedOn.toISOString().slice(0, 10)}): a transfer is counted once.`, [{ path: 'body/externalRef', ...inWords('Recorded already.', 'C’è già.') }], { en: `This bank reference was recorded on ${on} (payment ${existing.id}, received ${existing.receivedOn.toISOString().slice(0, 10)}): a transfer is counted once.`, it: `Queste parole della banca ci sono già dal ${on} (pagamento ${existing.id}, arrivato il ${existing.receivedOn.toISOString().slice(0, 10)}): un bonifico si conta una volta sola.` })
  }
}

/** Money without the bank's words that looks like money booked already: asked about, never taken for granted. */
async function refuseSameMoney(db: Reader, money: { readonly companyId: string; readonly partyId: string; readonly amount: number; readonly currency: string; readonly receivedOn: string }): Promise<void> {
  const same = await db.payment.findFirst({ where: { companyId: money.companyId, partyId: money.partyId, amount: money.amount, currency: money.currency, receivedOn: dateValue(money.receivedOn), status: 'RECEIVED' }, select: { id: true, externalRef: true } })
  if (same) throw new DomainError('conflict', `Money of this customer, this day and this amount is booked already (${same.externalRef}).`, [{ path: 'body/externalRef/SAME_MONEY', ...inWords(`Booked already: ${same.externalRef}.`, `C’è già: ${same.externalRef}.`) }], { en: `Money of this customer, this day and this amount is booked already (${same.externalRef}).`, it: `Soldi di questo cliente, di questo giorno e di questa somma ci sono già (${same.externalRef}).` })
}

/** Inside a command: the Payment row RECEIVED, audited, with its event. */
export async function insertPayment(tools: CommandTools, payment: CheckedPayment, periodLockOverride?: PeriodLockOverride | null): Promise<PaymentRow> {
  const id = payment.id ?? newId()
  // B-W2a-F1/F8: a day inside a HARD period lock is refused in words (409) before the database's Payment_period_lock; inside a SOFT one it needs the override reason.
  await honourPeriodLocks(tools, [
    { companyId: payment.companyId, day: payment.receivedOn, refused: `the payment received on ${dayWords(payment.receivedOn)} (${isOwnReference(payment.externalRef) ? payment.externalRef : `bank reference ${payment.externalRef}`}) is not recorded`, path: 'body/receivedOn', record: { type: 'Payment', id } },
  ], periodLockOverride)
  if (payment.askSame) {
    // Two people with one envelope in the same second: the second waits here, then reads the first one's payment.
    await tools.tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.money.same', ${tenantOf(tools.context)}::uuid, ${payment.companyId}::uuid, ${payment.partyId}::uuid, ${payment.receivedOn}::text, ${payment.amount}::text), 0))`
    await refuseSameMoney(tools.tx, payment)
  }
  await tools.tx.payment.create({
    data: { id, companyId: payment.companyId, partyId: payment.partyId, method: payment.method, amount: payment.amount, currency: payment.currency, receivedOn: dateValue(payment.receivedOn), externalRef: payment.externalRef, internalNote: payment.internalNote, createdAt: tools.now, updatedAt: tools.now, createdById: actorIdOf(tools) },
    select: { id: true },
  })
  tools.audit({ action: 'payments.record', recordType: 'Payment', recordId: id, companyId: payment.companyId, after: { partyId: payment.partyId, method: payment.method, amount: markMoney('price', payment.amount), currency: payment.currency, receivedOn: payment.receivedOn, externalRef: payment.externalRef } })
  tools.emit({ type: 'payment.recorded', subject: id, companyId: payment.companyId, payload: { paymentId: id, partyId: payment.partyId, method: payment.method } })
  return (await readPayment(tools.tx, id))!
}

/** A unique key the payment hit (the same reference recorded meanwhile): 409. */
export async function recordingCommand<Result>(work: () => Promise<Result>): Promise<Result> {
  try {
    return await work()
  } catch (error) {
    if (isUniqueViolation(error)) throw new ConflictError('This bank reference was just recorded by someone else: a transfer is counted once.', 'Qualcun altro ha appena scritto queste parole della banca: un bonifico si conta una volta sola.')
    throw error
  }
}

/** payments.record: records a bank transfer received, and allocates it when asked, in one command. */
export async function recordPayment(caller: CommandCaller, body: RecordPaymentInput, idempotencyKey?: string): Promise<{ payment: PaymentDetail }> {
  const context = officeContextOf(caller)
  assertMay(context, PAYMENTS_VIEW, PAYMENTS_RECORD, { companyId: body.companyId, partyId: body.partyId }, 'Customer')
  if (body.closeShort) assertMay(context, PAYMENTS_VIEW, PAYMENTS_WRITE_OFF, { companyId: body.companyId, partyId: body.partyId }, 'Customer')
  const checked = await checkPayment(caller, body, await answeredBefore(caller, 'payments.record', idempotencyKey))
  return recordingCommand(async () => {
    const { result } = await command(caller, { name: 'payments.record', idempotencyKey, input: body }, async (tools) => {
      const payment = await insertPayment(tools, checked, body.periodLockOverride)
      const asks = [...(body.allocations ?? [])]
      let ahead: string | null = null
      if (body.forOrder) {
        const alsoOn = { requests: asks.flatMap((ask) => ask.depositRequestId ?? []), invoices: asks.flatMap((ask) => ask.invoiceId ?? []) }
        const { orderId, amount } = body.forOrder
        ahead = await askPaidAheadInCommand(tools, actorOf(context), { orderId, amount: amount!, paymentId: payment.id, companyId: payment.companyId, partyId: payment.partyId, currency: payment.currency, alsoOn })
        asks.push({ depositRequestId: ahead, amount: amount! })
      }
      const placed = await allocateInCommand(tools, payment, asks, 'body/allocations', { settle: false })
      // Asked and paid in one press: the order says it paid at once.
      if (ahead) await followDepositInCommand(tools, ahead)
      if (body.closeShort) await closeShortInCommand(tools, payment, placed)
      await settleOrders(tools, [
        ...(await ordersOfInvoices(tools.tx, placed.flatMap((row) => (row.target === 'INVOICE' ? [row.targetId] : [])))),
        ...(await ordersOfRequests(tools.tx, placed.flatMap((row) => (row.target === 'DEPOSIT_REQUEST' ? [row.targetId] : [])))),
      ])
      await answerNoticeWith(tools, payment, body.noticeId)
      return { payment: await paymentDetail(tools.tx, (await readPayment(tools.tx, payment.id))!) }
    })
    return result
  })
}

// ---- read -------------------------------------------------------------------------------------------------------------

export async function getPayment(caller: CommandCaller, paymentId: string): Promise<{ payment: PaymentDetail }> {
  const payment = await officePayment(caller, paymentId)
  return { payment: await caller.withClient((client) => paymentDetail(client, payment)) }
}

export interface ListPaymentsQuery {
  readonly companyId?: string | undefined
  readonly partyId?: string | undefined
  readonly status?: 'RECEIVED' | 'VOIDED' | undefined
  /** B-W2b-F7: one method. */
  readonly method?: PaymentMethod | undefined
  readonly from?: string | undefined
  readonly to?: string | undefined
  /** N33: the filter bar's term (factory-domain views/filters, PAYMENT_FILTERS). */
  readonly f?: string | undefined
  readonly cursor?: string | undefined
  readonly limit: number
}

// ---- N33: the filter bar
/** The payments this person's list holds (the choices of the bar are read through it too). */
export const paymentWall = (actor: Actor): Prisma.PaymentWhereInput => scopeWhere(actor, PAYMENTS_VIEW, { company: 'companyId', party: 'partyId' }) as Prisma.PaymentWhereInput
const barWhere = (actor: Actor, term: string | undefined, today: GroupToday): Prisma.PaymentWhereInput =>
  filterWhere<typeof PAYMENT_FILTERS, Prisma.PaymentWhereInput>(PAYMENT_FILTERS, asksOf(actor, PAYMENT_FILTERS, term), {
    customer: ({ values }) => ({ partyId: { in: [...values] } }),
    received: (ask) => onItsDay(today, (day) => dayWhere<Prisma.PaymentWhereInput>(ask, { today: day, column: (receivedOn) => (receivedOn ? { receivedOn } : { id: { in: [] } }) })),
    reference: ({ values }) => ({ id: { in: [...values] } }),
    method: ({ values }) => ({ method: { in: [...values] as PaymentMethod[] } }),
    status: ({ values }) => ({ status: { in: [...values] as PaymentStatus[] } }),
    amount: (ask) => ({ amount: numberRange(ask) }),
  })
// ---- end N33

/** The payments the caller may see (its companies and parties), newest first. */
export async function listPayments(caller: CommandCaller, query: ListPaymentsQuery) {
  const context = officeContextOf(caller)
  const today = await caller.withClient((client) => groupToday(client, serverClock.now()))
  const where: Prisma.PaymentWhereInput = {
    AND: [
      paymentWall(actorOf(context)),
      barWhere(actorOf(context), query.f, today), // N33
      query.companyId ? { companyId: query.companyId } : {},
      query.partyId ? { partyId: query.partyId } : {},
      query.status ? { status: query.status } : {},
      query.method ? { method: query.method } : {},
      query.from ? { receivedOn: { gte: dateValue(query.from) } } : {},
      query.to ? { receivedOn: { lte: dateValue(query.to) } } : {},
      query.cursor ? { id: { lt: query.cursor } } : {},
    ],
  }
  const rows = await caller.withClient((client) =>
    client.payment.findMany({
      where,
      orderBy: { id: 'desc' },
      take: query.limit + 1,
      select: { id: true, companyId: true, partyId: true, method: true, amount: true, currency: true, receivedOn: true, externalRef: true, status: true, createdAt: true, party: { select: { legalName: true, tradeName: true } }, allocations: { select: { amount: true, invoiceId: true, depositRequestId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
    }),
  )
  const page = rows.slice(0, query.limit)
  const labels = await caller.withClient((client) => targetLabels(client, page.flatMap((row) => row.allocations)))
  // B-W2a-61: what live refunds take of each payment's unplaced part.
  const refunds = page.length === 0 ? [] : await caller.withClient((client) => client.refund.groupBy({ by: ['paymentId'], where: { paymentId: { in: page.map((row) => row.id) }, status: { in: ['DUE', 'PAID'] } }, _sum: { amount: true } }))
  // B-W2b-393: what OVERPAYMENT write-offs keep of each payment's unplaced part.
  const writtenOff = await caller.withClient((client) => overpaymentsWrittenOff(client, page.map((row) => row.id)))
  return {
    payments: page.map((row) => {
      const allocated = row.allocations.reduce((sum, allocation) => sum + allocation.amount, 0)
      const refunded = refunds.find((entry) => entry.paymentId === row.id)?._sum.amount ?? 0
      return {
        id: row.id,
        companyId: row.companyId,
        partyId: row.partyId,
        partyName: partyNameOf(row.party),
        method: row.method,
        amount: asMoney('price', row.amount),
        allocated: asMoney('price', allocated),
        unallocated: asMoney('price', row.status === 'VOIDED' ? 0 : row.amount - allocated - refunded - (writtenOff.get(row.id) ?? 0)),
        refunded: asMoney('price', refunded),
        currency: row.currency,
        receivedOn: row.receivedOn.toISOString().slice(0, 10),
        externalRef: row.externalRef,
        status: row.status,
        placedOn: placedOn(row.allocations, labels),
        createdAt: toUtcIso(row.createdAt),
      }
    }),
    nextCursor: rows.length > query.limit ? page[page.length - 1]!.id : null,
  }
}

// ---- allocate, reverse, void ------------------------------------------------------------------------------------------

/** payments.record: allocates more of a payment (the version read guards it). */
export async function allocatePayment(caller: CommandCaller, paymentId: string, body: { version?: number | undefined; allocations: readonly AllocationInput[] }, idempotencyKey?: string): Promise<{ payment: PaymentDetail }> {
  const payment = await officePayment(caller, paymentId, PAYMENTS_RECORD)
  const { result } = await command(caller, { name: 'payments.allocate', idempotencyKey, input: { paymentId, ...body }, record: { type: 'Payment', id: payment.id, ...(body.version === undefined ? {} : { expectedVersion: body.version }) } }, async (tools) => {
    const current = (await readPayment(tools.tx, payment.id))!
    await allocateInCommand(tools, current, body.allocations)
    return { payment: await paymentDetail(tools.tx, (await readPayment(tools.tx, payment.id))!) }
  })
  return result
}

/** payments.record: takes an allocation back with a reversal row (why, in the note). A PAID deposit request keeps its. */
export async function reverseAllocation(caller: CommandCaller, paymentId: string, allocationId: string, body: { note: string }, idempotencyKey?: string): Promise<{ payment: PaymentDetail }> {
  const payment = await officePayment(caller, paymentId, PAYMENTS_RECORD)
  const note = blankToNull(body.note)
  if (!note) throw new ValidationError('Say why the allocation is taken back.', [{ path: 'body/note', message: 'Required.' }], 'Scrivi perché togli questi soldi da lì.')
  const { result } = await command(caller, { name: 'payments.reverseAllocation', idempotencyKey, input: { paymentId, allocationId, note }, record: { type: 'Payment', id: payment.id } }, async (tools) => {
    const original = isUuid(allocationId) ? await tools.tx.paymentAllocation.findFirst({ where: { id: allocationId, paymentId: payment.id }, select: { id: true, amount: true, invoiceId: true, depositRequestId: true, reversalOfId: true, carriedFrom: { select: { depositRequestId: true } } } }) : null
    if (!original) throw new NotFoundError('Allocation not found.')
    await lockMoney(tools.tx, tools.context, 'payment', payment.id)
    // Money of a deposit that moved onto this invoice: one step back puts it on the deposit again.
    const from = original.invoiceId ? (original.carriedFrom?.depositRequestId ?? null) : null
    if (from) await lockMoney(tools.tx, tools.context, 'deposit', from)
    if (original.invoiceId) await lockMoney(tools.tx, tools.context, 'invoice', original.invoiceId)
    else await lockMoney(tools.tx, tools.context, 'deposit', original.depositRequestId!)
    if (original.reversalOfId) throw new InvalidStateError('This row is a reversal itself; it is not taken back.', 'Questa riga è già un annullamento: non si annulla.')
    if (await tools.tx.paymentAllocation.findFirst({ where: { reversalOfId: original.id }, select: { id: true } })) throw new InvalidStateError('This allocation is taken back already.', 'È già tolto.')
    if (original.depositRequestId) {
      const request = await tools.tx.depositRequest.findUnique({ where: { id: original.depositRequestId }, select: { status: true, fiscalDocument: true, orderId: true } })
      // B-W2b-21: a PAID deposit that issues no deposit invoice moves onto its order's invoice only by the carry (it reverses and places in one command).
      if (request?.status === 'PAID' && request.fiscalDocument === 'NONE' && request.orderId) throw new InvalidStateError("The deposit request is PAID with this payment and issues no deposit invoice: carry it onto the order's invoice (POST /payments/deposit-requests/:id/carry) instead of taking it back.", 'L’acconto è pagato con questi soldi e non ha una fattura sua: mettilo sulla fattura dell’ordine, invece di toglierlo.')
      if (request?.status === 'PAID') throw new InvalidStateError('The deposit request is PAID with this payment: its allocations stay (a refund is a credit note and a refund, W2).', 'L’acconto è pagato con questi soldi, e restano lì. Per restituirli servono una nota di credito e un rimborso.')
      // A part of it that its own invoice says stays too: a credit note first.
      const verdict = request ? await depositUndoVerdict(tools.tx, { id: original.depositRequestId, status: request.status, fiscalDocument: request.fiscalDocument }, false, original.amount) : null
      if (verdict && !verdict.may) throw new DomainError('conflict', verdict.why!.en, [{ path: `refusal/${verdict.code}`, message: verdict.why!.en, words: verdict.why! }], { en: verdict.why!.en, it: verdict.why!.it })
    }
    const id = newId()
    await tools.tx.paymentAllocation.create({
      data: { id, companyId: payment.companyId, partyId: payment.partyId, paymentId: payment.id, invoiceId: original.invoiceId, depositRequestId: original.depositRequestId, amount: -original.amount, reversalOfId: original.id, note, createdAt: tools.now, createdById: actorIdOf(tools) },
      select: { id: true },
    })
    const deposit = from ? await tools.tx.depositRequest.findUnique({ where: { id: from }, select: { id: true, status: true } }) : null
    if (deposit && (deposit.status === 'OPEN' || deposit.status === 'PAID')) {
      // The customer paid it on the deposit: it lies there again, for the right invoice. Naming this reversal keeps it off this one (deposit-waiting notOntoOf).
      const backId = newId()
      await tools.tx.paymentAllocation.create({
        data: { id: backId, companyId: payment.companyId, partyId: payment.partyId, paymentId: payment.id, depositRequestId: deposit.id, amount: original.amount, carriedFromId: id, note, createdAt: tools.now, createdById: actorIdOf(tools) },
        select: { id: true },
      })
      tools.audit({ action: 'payments.backOnDeposit', recordType: 'PaymentAllocation', recordId: backId, companyId: payment.companyId, after: { paymentId: payment.id, depositRequestId: deposit.id, reversalId: id, notOntoInvoiceId: original.invoiceId, amount: markMoney('price', original.amount) }, reason: note })
    }
    // B-W1-51: taking money back unsettles a settled order (order.unsettled), announced at the end.
    await settleOrders(tools, original.invoiceId ? await ordersOfInvoices(tools.tx, [original.invoiceId]) : await ordersOfRequests(tools.tx, [original.depositRequestId!]))
    const target: AllocationTarget = original.invoiceId ? 'INVOICE' : 'DEPOSIT_REQUEST'
    const targetId = (original.invoiceId ?? original.depositRequestId)!
    tools.audit({ action: 'payments.reverseAllocation', recordType: 'PaymentAllocation', recordId: id, companyId: payment.companyId, after: { paymentId: payment.id, reversalOfId: original.id, target, targetId, amount: markMoney('price', -original.amount) }, reason: note })
    tools.emit({ type: 'payment.allocation_reversed', subject: payment.id, companyId: payment.companyId, payload: { paymentId: payment.id, allocationId: id, reversalOfId: original.id, target, targetId, partyId: payment.partyId /* B-SA-004 */ } })
    return { payment: await paymentDetail(tools.tx, (await readPayment(tools.tx, payment.id))!) }
  })
  return result
}

/** payments.void: voids a payment typed by mistake, once its allocations add up to 0 (reverse them first). */
export async function voidPayment(caller: CommandCaller, paymentId: string, body: { version?: number | undefined; reason: string; periodLockOverride?: PeriodLockOverride | undefined }, idempotencyKey?: string): Promise<{ payment: PaymentDetail }> {
  const payment = await officePayment(caller, paymentId, PAYMENTS_VOID)
  const reason = blankToNull(body.reason)
  if (!reason) throw new ValidationError('Say why the payment is voided.', [{ path: 'body/reason', message: 'Required.' }], 'Scrivi perché annulli il pagamento.')
  const { result } = await command(caller, { name: 'payments.void', idempotencyKey, input: { paymentId, ...body }, record: { type: 'Payment', id: payment.id, ...(body.version === undefined ? {} : { expectedVersion: body.version }) } }, async (tools) => {
    await lockMoney(tools.tx, tools.context, 'payment', payment.id)
    const current = (await readPayment(tools.tx, payment.id))!
    const problems = voidProblems({ status: current.status, allocated: await allocatedOf(tools.tx, current.id), refunded: await refundedOf(tools.tx, current.id) })
    if (problems.length > 0) throw new InvalidStateError(problems.join(' '))
    // B-W2a-F1/F8: a payment received inside a HARD period lock is not voided: 409 in words before the database's; inside a SOFT one it needs the override reason.
    const receivedOn = current.receivedOn.toISOString().slice(0, 10)
    await honourPeriodLocks(tools, [{ companyId: current.companyId, day: receivedOn, refused: `the payment received on ${dayWords(receivedOn)} (bank reference ${current.externalRef}) is not voided`, path: 'paymentId', record: { type: 'Payment', id: current.id } }], body.periodLockOverride)
    await tools.tx.payment.update({ where: { id: current.id }, data: { status: 'VOIDED', voidedAt: tools.now, voidReason: reason }, select: { id: true } })
    tools.audit({ recordType: 'Payment', recordId: current.id, companyId: current.companyId, before: { status: 'RECEIVED' }, after: { status: 'VOIDED' }, reason })
    tools.emit({ type: 'payment.voided', subject: current.id, companyId: current.companyId, payload: { paymentId: current.id, partyId: current.partyId /* B-SA-004 */ } })
    return { payment: await paymentDetail(tools.tx, (await readPayment(tools.tx, current.id))!) }
  })
  return result
}
