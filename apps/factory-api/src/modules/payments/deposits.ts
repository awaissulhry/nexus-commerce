import type { PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { inWords, DomainError, ForbiddenError, InvalidStateError } from '@nexus/factory-domain/core/errors'
import { depositInvoiceDecision, depositRuleNow, type DepositInvoiceDecision } from '@nexus/factory-domain/invoicing/deposit'
import { INVOICES_ISSUE } from '@nexus/factory-domain/invoicing/permissions'
import type { PaymentMethod } from '@nexus/factory-domain/payments/payments'
import { PAYMENTS_RECORD, PAYMENTS_VIEW } from '@nexus/factory-domain/payments/permissions'
import { answeredBefore, command, type CommandCaller, type CommandTools, type CommandTx } from '../../core/command'
import { serverClock } from '../../core/time'
import type { FilesRuntime } from '../../platform/files/service'
import { insertDepositDraft, readDepositRequest } from '../invoicing/drafts'
import { sellerAbroadOf } from '../invoicing/abroad'
import { partyFacts } from '../invoicing/facts'
import { filesAfterIssue, issueInCommand, refusal, seriesKindFor } from '../invoicing/issue'
import { invoiceDetail, readInvoice, type InvoiceDetail } from '../invoicing/store'
import { lockMoney } from './locks'
import { settleOrders } from '../invoicing/from-shipment/settlement'
import { allocateInCommand, checkPayment, insertPayment, recordingCommand } from './payments'
import { assertMay, mayOn, officeContextOf, paymentDetail, readPayment, type PaymentDetail } from './store'
import { orderVatOf, type OrderVat } from '../invoicing/order-vat/facts'
import { goodsInvoicedOf, goodsLeftAt } from './deposit-waiting'
import { paidOnDeposit } from './paid-on-deposit'
import { companyDay } from '../../core/zones'

/**
 * "Deposit received" (B-W1-28; FIN-066, FIN-121; Q12: an acconto paid by bank transfer; A2 SCR-082 "Record a payment"
 * with "Issue the deposit invoice (TD02) now"; stage 06b-deposit): ONE command records the transfer, allocates it to the
 * deposit request (never more than the request still asks: the rest of a larger transfer stays unallocated), marks the
 * request PAID when it is covered, and, when the rule requires one (DPR 633/1972 art. 6 c.4: paid before the goods
 * ship, and the request's fiscal document is TD02), makes the TD02 for the amount allocated and issues it. Lock order:
 * the payment, then the request (allocate BEFORE issuing), then the series (allocateNumber). After the commit the TD02's
 * XML and PDF are made (invoicing/issue filesAfterIssue): a failure there leaves the TD02 ISSUED with its files pending.
 *
 * Issuing needs invoices.issue and a fresh step-up (A1 §3.10), asked only when a TD02 will be issued. The checks before
 * issue run first (a blocked customer, a missing VIES proof…): when they fail, nothing is recorded and the answer says
 * what to fix, or to record the payment without the deposit invoice (`issueDepositInvoice: false`).
 * B-W2b-F55: recorded without it, the TD02 still follows by the one rule of every path (deposit-invoice.ts): the worker's
 * `payments.allocatedDepositInvoice` issues it right after, and only a refusal of its checks (audited on the request) leaves
 * it to the office (POST /invoicing/invoices/deposit-draft, then issue).
 */

export interface DepositReceivedInput {
  readonly depositRequestId: string
  readonly amount?: number | undefined
  readonly receivedOn: string
  readonly notTheSame?: boolean | undefined
  readonly externalRef?: string | null | undefined
  /** B-W2b-F7: BANK_TRANSFER only (absent: the same); a card or SEPA debit payment is refused in words (checkPayment). */
  readonly method?: PaymentMethod | undefined
  readonly internalNote?: string | null | undefined
  /** Default true: issue the TD02 now when the rule requires one. */
  readonly issueDepositInvoice?: boolean | undefined
  /** B-W2a-F8: the reason the payment (and its TD02) go into a SOFT-locked month anyway. */
  readonly periodLockOverride?: PeriodLockOverride | undefined
}

export interface DepositReceivedAnswer {
  readonly payment: PaymentDetail
  readonly depositRequest: { readonly id: string; readonly status: string }
  readonly depositInvoice: {
    readonly required: boolean
    readonly reason: string
    /** The rule of B-W1-05 for this customer today, beside the request's own decision. */
    readonly ruleNow: string | null
    readonly invoice: InvoiceDetail | null
    readonly filesPending: boolean
    readonly filesProblem: string | null
  }
}

/** An invoice whose VAT would not be the one the order says is not made by itself: the money is written down, a person decides (deposit-invoice.ts). */
const vatDecision = (decision: DepositInvoiceDecision, vat: OrderVat | null): DepositInvoiceDecision & { readonly held?: boolean } => (decision.required && vat?.words ? { ...decision, reason: vat.words.en, held: true } : decision)

/** The day the order's first goods left (a shipment SHIPPED or later), or null. */
const goodsLeftOn = async (db: CommandTx, orderId: string | null): Promise<string | null> => (await goodsLeftAt(db, orderId))?.on ?? null

export async function depositReceived(files: FilesRuntime, caller: CommandCaller, body: DepositReceivedInput, idempotencyKey: string | undefined, stepUp: () => void): Promise<DepositReceivedAnswer> {
  const context = officeContextOf(caller)
  const request = await caller.withClient((client) => readDepositRequest(client, body.depositRequestId))
  assertMay(context, PAYMENTS_VIEW, PAYMENTS_RECORD, request ? { companyId: request.companyId, partyId: request.partyId } : null, 'Deposit request')
  const seller = await caller.withClient((client) => sellerAbroadOf(client, request!.companyId))
  // A company outside Italy makes no deposit invoice, whatever its request said when it was asked.
  const current = seller ? { ...request!, fiscalDocument: 'NONE' as const, fiscalRule: 'COMPANY_OUTSIDE_ITALY' } : request!
  // The same press after a lost answer gets the first answer again, not "it is paid".
  const again = await answeredBefore(caller, 'payments.depositReceived', idempotencyKey)
  if (current.status !== 'OPEN' && !again) throw new InvalidStateError(`The deposit request is ${current.status}: a payment goes to an OPEN request.`, 'Questa richiesta di acconto non aspetta più soldi: un pagamento va su una richiesta aperta.')
  const checked = await checkPayment(caller, { companyId: current.companyId, partyId: current.partyId, amount: body.amount, currency: current.currency, receivedOn: body.receivedOn, externalRef: body.externalRef, method: body.method, notTheSame: body.notTheSame, internalNote: body.internalNote }, again)

  // The plan, without a lock: what the payment will pay on the request, and whether a TD02 follows.
  const plan = await caller.withClient(async (client) => {
    const allocated = await paidOnDeposit(client, current.id)
    const paidAmount = Math.min(checked.amount, Math.max(0, current.amount - allocated))
    const decision = depositInvoiceDecision({ fiscalDocument: current.fiscalDocument, fiscalRule: current.fiscalRule, paidAmount, paidOn: checked.receivedOn, goodsLeftOn: await goodsLeftOn(client, current.orderId), goods: await goodsInvoicedOf(client, current) })
    const facts = await partyFacts(client, current.partyId, await companyDay(client, current.companyId, serverClock.now()), serverClock.now(), current.companyId)
    const ruleNow = facts?.profile ? depositRuleNow(facts.profile) : null
    const vat = current.orderId ? await orderVatOf(client, current.orderId, serverClock.now(), facts) : null
    return { paidAmount, decision: vatDecision(decision, vat), ruleNow: ruleNow ? `${ruleNow.documentType ?? 'NONE'}${ruleNow.ruleId ? ` (${ruleNow.ruleId})` : ''}: ${ruleNow.reason}` : null }
  })
  if (plan.paidAmount <= 0 && !again) throw new DomainError('conflict', 'The deposit request asks for nothing more: its payments cover it.', undefined, { en: 'The deposit request asks for nothing more: its payments cover it.', it: 'L’acconto è già pagato tutto: non aspetta altri soldi.' })
  const issuing = plan.decision.required && plan.decision.held !== true && body.issueDepositInvoice !== false
  if (issuing) {
    if (!mayOn(context, INVOICES_ISSUE, { companyId: current.companyId, partyId: current.partyId })) {
      // B-W2b-F55: without it the TD02 follows by itself right after (deposit-invoice.ts); the words say so.
      // B-W2b-F51: the right in words, never its code.
      throw new ForbiddenError('Issuing the deposit invoice now needs the right to issue invoices: record the payment without it (issueDepositInvoice: false) and the deposit invoice follows by itself right after.', 'Per fare ora la fattura di acconto ti serve il permesso di fare fatture. Scrivi il pagamento senza la fattura: arriva da sola subito dopo.')
    }
    stepUp()
  }

  const outcome = await recordingCommand(() =>
    command(caller, { name: 'payments.depositReceived', idempotencyKey, input: body }, async (tools) => {
      const payment = await insertPayment(tools, checked, body.periodLockOverride)
      // Allocate BEFORE issuing: the payment's lock, then the request's (allocateInCommand), then the series.
      const [allocation] = await allocateInCommand(tools, payment, [{ depositRequestId: current.id }], 'body/allocations', { settle: false })
      const decision: DepositInvoiceDecision & { readonly held?: boolean } = vatDecision(depositInvoiceDecision({ fiscalDocument: current.fiscalDocument, fiscalRule: current.fiscalRule, paidAmount: allocation?.amount ?? 0, paidOn: checked.receivedOn, goodsLeftOn: await goodsLeftOn(tools.tx, current.orderId), goods: await goodsInvoicedOf(tools.tx, current) }), current.orderId ? await orderVatOf(tools.tx, current.orderId, tools.now) : null)
      let invoiceId: string | null = null
      if (decision.required && decision.held !== true && body.issueDepositInvoice !== false) invoiceId = await issueDeposit(tools, current, decision.amount, checked.receivedOn, body.periodLockOverride)
      const status = (await tools.tx.depositRequest.findUnique({ where: { id: current.id }, select: { status: true } }))!.status
      // B-W1-51: the order's settlement, announced at the end (after the TD02's series).
      await settleOrders(tools, current.orderId ? [current.orderId] : [])
      return { paymentId: payment.id, invoiceId, required: decision.required, reason: decision.reason, status }
    }),
  )
  const result = outcome.result
  const made = result.invoiceId ? await filesAfterIssue(files, caller, result.invoiceId) : { filesPending: false, filesProblem: null }
  return caller.withClient(async (client) => ({
    payment: await paymentDetail(client, (await readPayment(client, result.paymentId))!),
    depositRequest: { id: current.id, status: result.status },
    depositInvoice: {
      required: result.required,
      reason: result.reason,
      ruleNow: plan.ruleNow,
      invoice: result.invoiceId ? await invoiceDetail(client, (await readInvoice(client, result.invoiceId))!) : null,
      ...made,
    },
  }))
}

/**
 * Inside the deposit command, the request's lock held: the TD02 draft of the amount paid, issued (or 409 with its problems).
 * B-W2b-F48: also the worker's, for a deposit paid online or through an accepted bank line (deposit-invoice.ts): one code
 * makes every TD02 of a payment.
 */
export async function issueDeposit(tools: CommandTools, request: NonNullable<Awaited<ReturnType<typeof readDepositRequest>>>, amount: number, paidOn: string, periodLockOverride?: PeriodLockOverride, override?: OverrideInput): Promise<string> {
  await lockMoney(tools.tx, tools.context, 'deposit', request.id)
  if ((await seriesKindFor(tools.tx, request.companyId, 'TD02')) === null) {
    throw refusal([{ code: 'SERIES', path: 'numbering', ...inWords('This company has no active deposit invoice or invoice number series: an admin sets it up under numbering.', 'Questa società non ha ancora i numeri per le fatture di acconto: li mette chi gestisce Sistema, in Numerazione.') }])
  }
  const invoiceId = await insertDepositDraft(tools, request, amount, paidOn)
  await issueInCommand(tools, invoiceId, periodLockOverride, override)
  return invoiceId
}
