import { formatDate } from '@nexus/factory-domain/documents/format'
import { InvalidStateError, ValidationError } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { PAYMENTS_VIEW } from '@nexus/factory-domain/payments/permissions'
import { amountText, receiptMail, type IntentMethod } from '@nexus/factory-domain/payments/online/rules'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { sendEmail } from '../../../platform/email-out/outbound'
import { stillToTell, tellByHand, toldAfterAll } from '../../../platform/tasks/by-hand'
import { whoMayReadPrices } from '../../../platform/portal/tasks/price-sight'
import { defineHandler, type EventHandler } from '../../../platform/outbox/dispatch'
import { closeTasksInCommand, moveDueInCommand, openTaskInCommand, reopenInCommand, tasksOfRecord } from '../../../platform/portal/tasks/store'
import { depositInvoiceAfterPayment, type DepositInvoiceOutcome } from '../deposit-invoice'
import { lockMoney } from '../locks'
import { processPayments, type PaymentsRuntime } from './runtime'
import { readIntent, targetFacts, targetOf, type IntentRow, type Reader } from './store'
import { payInvoiceKey } from './task-source'
import { companyZone, lastMomentOf, companyDay } from '../../../core/zones'

/**
 * What follows an online payment, in the worker (B-W2b-185), each in its own command so none of it can undo the payment:
 *
 *   payments.payInvoiceTask   the PAY_INVOICE request of an issued TD01 / TD24 invoice kept to what is open on it: opened
 *                             when it is issued (due at the end of its first open instalment's day, Europe/Rome), its due
 *                             date moved with the instalments, DONE when nothing is open (any payment: online, a bank
 *                             transfer the office typed, a credit note), opened again when an allocation is taken back,
 *                             left alone once the office cancelled it. On invoice.issued (a TD04: its credited invoice),
 *                             payment.allocated | allocation_reversed (an invoice), payment.overpayment_released,
 *                             invoice.sdi_status_changed (a REJECTED invoice asks nothing until it is sent again)
 *   payments.onlineFinished   on payment_intent.finished:
 *                               FAILED with the provider's id   the provider's intent cancelled (it can never take money
 *                                                               later; a refusal of the provider is only logged)
 *                               SUCCEEDED of a deposit request  the deposit invoice (TD02) when the rule requires one (DPR
 *                                                               633/1972 art. 6 c.4), issued as the office's "deposit
 *                                                               received" does; when its checks refuse (a missing tax
 *                                                               identity, no series) the refusal is audited on the request
 *                                                               and the office issues it (deposit-draft, then issue)
 *                               SUCCEEDED                       the receipt mail to whoever paid (the link's address, the
 *                                                               portal person's), from the office person who sent the link or
 *                                                               issued the document, on the record's thread (FAKE locally);
 *                                                               nobody to write to or to send it as: no mail, a task
 *                                                               for one person (platform/tasks/by-hand.ts), and once the
 *                                                               customer has a contact it goes (payments.onlineReceiptAgain)
 */

const PAY_TASK_EVENTS = ['invoice.issued', 'payment.allocated', 'payment.allocation_reversed', 'payment.overpayment_released', 'invoice.sdi_status_changed'] as const

/** The invoice a pay-task event is about, or null. */
async function invoiceOfEvent(db: Reader, type: string, payload: Record<string, unknown>): Promise<string | null> {
  if (type === 'payment.allocated' || type === 'payment.allocation_reversed') return payload.target === 'INVOICE' && typeof payload.targetId === 'string' ? payload.targetId : null
  if (typeof payload.invoiceId !== 'string') return null
  if (type === 'invoice.issued' && payload.docType === 'TD04') return (await db.invoice.findUnique({ where: { id: payload.invoiceId }, select: { creditOfId: true } }))?.creditOfId ?? null
  if (type === 'invoice.issued' && payload.docType !== 'TD01' && payload.docType !== 'TD24') return null
  return payload.invoiceId
}

type PayTaskMove = 'open' | 'reopen' | 'move' | 'close' | null

async function payTaskMove(db: Reader, invoiceId: string): Promise<{ readonly move: PayTaskMove; readonly facts: Awaited<ReturnType<typeof targetFacts>>; readonly dueAt: Date | null }> {
  const facts = await targetFacts(db, 'INVOICE', invoiceId)
  if (!facts || (facts.docType !== 'TD01' && facts.docType !== 'TD24')) return { move: null, facts, dueAt: null }
  const asks = facts.open > 0 && facts.status !== 'REJECTED'
  const dueAt = facts.dueDate ? lastMomentOf(facts.dueDate, await companyZone(db, facts.companyId)) : null
  const [task] = await tasksOfRecord(db, 'Invoice', invoiceId, { kinds: ['PAY_INVOICE'], sourceKey: payInvoiceKey(invoiceId) })
  if (!asks) return { move: task?.status === 'OPEN' ? 'close' : null, facts, dueAt }
  if (!task) return { move: 'open', facts, dueAt }
  if (task.status === 'DONE') return { move: 'reopen', facts, dueAt }
  if (task.status === 'OPEN' && (task.dueAt?.getTime() ?? null) !== (dueAt?.getTime() ?? null)) return { move: 'move', facts, dueAt }
  return { move: null, facts, dueAt }
}

/** Keeps the invoice's PAY_INVOICE request to what is open on it (see the file's comment). Returns what it did. */
export async function syncPayTask(caller: CommandCaller, invoiceId: string, causationId?: string): Promise<PayTaskMove> {
  const planned = await caller.withClient((db) => payTaskMove(db, invoiceId))
  if (planned.move === null) return null
  const { result } = await command(caller, { name: 'payments.payInvoiceTask', input: { invoiceId }, ...(causationId ? { causationId } : {}) }, async (tools) => {
    // B-W2b-436: the invoice's money lock first. The relay hands a batch's events to the handlers at once, so two events of one
    // invoice (its issue and its send in one command, a send and an allocation) ran two of these side by side on the same
    // request: one answered "This request changed meanwhile" and the worker tried again. Under the lock the second plans after
    // the first has written.
    await lockMoney(tools.tx, tools.context, 'invoice', invoiceId)
    const { move, facts, dueAt } = await payTaskMove(tools.tx, invoiceId)
    const [task] = await tasksOfRecord(tools.tx, 'Invoice', invoiceId, { kinds: ['PAY_INVOICE'], sourceKey: payInvoiceKey(invoiceId) })
    if (move === 'open') await openTaskInCommand(tools, { companyId: facts!.companyId, partyId: facts!.partyId, kind: 'PAY_INVOICE', record: { type: 'Invoice', id: invoiceId, label: facts!.number ?? '' }, sourceKey: payInvoiceKey(invoiceId), dueAt, askedBy: null })
    else if (move === 'reopen' && task) {
      await reopenInCommand(tools, task, false)
      if ((task.dueAt?.getTime() ?? null) !== (dueAt?.getTime() ?? null)) await moveDueInCommand(tools, { ...task, status: 'OPEN', version: task.version + 1 }, dueAt)
    } else if (move === 'move' && task) await moveDueInCommand(tools, task, dueAt)
    else if (move === 'close') await closeTasksInCommand(tools, { recordType: 'Invoice', recordId: invoiceId, kinds: ['PAY_INVOICE'], sourceKey: payInvoiceKey(invoiceId), status: 'DONE', doneById: null })
    tools.audit({ action: 'payments.payInvoiceTask', recordType: 'Invoice', recordId: invoiceId, companyId: facts?.companyId ?? null, after: { move, open: facts ? facts.open > 0 : false, dueAt: dueAt ? toUtcIso(dueAt) : null } })
    return { move }
  })
  return result.move
}

// ---- after an intent finished ----------------------------------------------------------------------------------------

export interface FinishedOutcome {
  readonly cancelledAtProvider: boolean
  readonly depositInvoice: DepositInvoiceOutcome | null
  readonly receipt: 'queued' | 'held' | null
}

/** On payment_intent.finished (see the file's comment). */
export async function afterIntentFinished(caller: CommandCaller, intentId: string, causationId: string, runtime: PaymentsRuntime = processPayments()): Promise<FinishedOutcome> {
  const intent = await caller.withClient((db) => readIntent(db, intentId))
  if (!intent) return { cancelledAtProvider: false, depositInvoice: null, receipt: null }
  if (intent.status === 'FAILED' && intent.providerRef) {
    const done = await runtime.cancelIntent(caller, intent.providerAccountId, intent.providerRef).then(() => true, () => false)
    return { cancelledAtProvider: done, depositInvoice: null, receipt: null }
  }
  if (intent.status !== 'SUCCEEDED' || !intent.paymentId) return { cancelledAtProvider: false, depositInvoice: null, receipt: null }
  const depositInvoice = intent.depositRequestId ? await depositInvoiceOf(caller, intent, causationId) : null
  const receipt = await receiptOf(caller, intent, depositInvoice === 'issued', causationId)
  return { cancelledAtProvider: false, depositInvoice, receipt }
}

/**
 * The TD02 of a deposit paid online, when the rule requires one (see the file's comment). B-W2b-F48: through the one rule
 * of every path a deposit is paid by (../deposit-invoice.ts, shared with an accepted bank line), the office's code making it.
 */
async function depositInvoiceOf(caller: CommandCaller, intent: IntentRow, causationId: string): Promise<FinishedOutcome['depositInvoice']> {
  const paidOn = await caller.withClient((db) => companyDay(db, intent.companyId, intent.finishedAt ?? new Date()))
  return depositInvoiceAfterPayment(caller, { paymentId: intent.paymentId!, depositRequestId: intent.depositRequestId!, paidOn, through: { kind: 'ONLINE', intentId: intent.id } }, causationId)
}

const receiptTaskKeyOf = (intentId: string): string => `online-receipt|${intentId}`
/** How long after the payment the receipt still makes sense by itself: later a person says it, or nobody. */
const RECEIPT_AGAIN_FOR_MS = 14 * 86_400_000

/**
 * A customer got a contact, or one of theirs may see prices now: the receipts that found nobody go. Only while the task that asks a person to tell
 * them is open (platform/tasks/by-hand.ts).
 */
export async function receiptsAgain(caller: CommandCaller, partyId: string, causationId: string): Promise<number> {
  const since = new Date(serverClock.now().getTime() - RECEIPT_AGAIN_FOR_MS)
  const intentIds = await caller.withClient(async (db) => {
    const ids = (await db.paymentIntent.findMany({ where: { partyId, status: 'SUCCEEDED', finishedAt: { gt: since } }, select: { id: true }, orderBy: [{ finishedAt: 'asc' }, { id: 'asc' }] })).map((row) => row.id)
    const open = await stillToTell(db, ids.map(receiptTaskKeyOf))
    return ids.filter((id) => open.has(receiptTaskKeyOf(id)))
  })
  let sent = 0
  for (const intentId of intentIds) {
    const intent = await caller.withClient((db) => readIntent(db, intentId))
    // Taken back or given back meanwhile: nobody is told that their money is here.
    if (!intent?.paymentId || !(await caller.withClient((db) => db.payment.findFirst({ where: { id: intent.paymentId!, status: 'RECEIVED', refunds: { none: { status: { in: ['DUE', 'PAID'] } } } }, select: { id: true } })))) continue
    if ((await receiptOf(caller, intent, false, causationId)) === 'queued') sent++
  }
  return sent
}

/** An online payment was taken back: nobody is asked any more to tell the customer that it came. */
export async function receiptNotDue(caller: CommandCaller, paymentId: string, causationId: string): Promise<void> {
  const intents = await caller.withClient(async (db) => {
    const rows = await db.paymentIntent.findMany({ where: { paymentId }, select: { id: true, companyId: true } })
    const open = await stillToTell(db, rows.map((row) => receiptTaskKeyOf(row.id)))
    return rows.filter((row) => open.has(receiptTaskKeyOf(row.id)))
  })
  for (const intent of intents) {
    await command(caller, { name: 'payments.onlineReceiptNotDue', input: { intentId: intent.id }, causationId }, async (tools) => {
      tools.audit({ action: 'payments.onlineReceiptNotDue', recordType: 'PaymentIntent', recordId: intent.id, companyId: intent.companyId, after: { paymentId, why: 'VOIDED' } })
      await toldAfterAll(tools, receiptTaskKeyOf(intent.id), 'NOT_PAID')
      return { closed: true }
    })
  }
}

/** The receipt mail (see the file's comment). */
async function receiptOf(caller: CommandCaller, intent: IntentRow, depositInvoiceFollows: boolean, causationId: string): Promise<FinishedOutcome['receipt']> {
  const facts = await caller.withClient(async (db) => {
    const link = intent.linkId ? await db.oneOffLink.findUnique({ where: { id: intent.linkId }, select: { email: true, createdById: true } }) : null
    const person = intent.createdById ? await db.user.findUnique({ where: { id: intent.createdById }, select: { email: true, locale: true } }) : null
    const target = await targetFacts(db, targetOf(intent).target, targetOf(intent).targetId)
    const party = await db.party.findUnique({ where: { id: intent.partyId }, select: { language: true } })
    const company = await db.company.findUnique({ where: { id: intent.companyId }, select: { legalName: true, tradeName: true } })
    const payment = intent.paymentId ? await db.payment.findUnique({ where: { id: intent.paymentId }, select: { receivedOn: true, externalRef: true } }) : null
    // Who it is sent as: the office person who sent the link, else who issued the invoice or asked the deposit (active).
    const senderIds = [link?.createdById ?? null, target?.issuedById ?? null, target?.deposit?.createdById ?? null].filter((id): id is string => id !== null)
    const senders = senderIds.length === 0 ? [] : await db.user.findMany({ where: { id: { in: senderIds }, status: 'ACTIVE', audience: 'OFFICE' }, select: { id: true, displayName: true, email: true } })
    const sender = senderIds.map((id) => senders.find((user) => user.id === id)).find((user) => user !== undefined) ?? null
    // The thread: the invoice's; a deposit request's quote, else its order.
    let record: { type: 'Invoice' | 'Quote' | 'SalesOrder'; id: string } | null = intent.invoiceId ? { type: 'Invoice', id: intent.invoiceId } : null
    if (!record && intent.depositRequestId) {
      const request = await db.depositRequest.findUnique({ where: { id: intent.depositRequestId }, select: { quoteVersionId: true, orderId: true } })
      const version = request?.quoteVersionId ? await db.quoteVersion.findUnique({ where: { id: request.quoteVersionId }, select: { quoteId: true } }) : null
      record = version ? { type: 'Quote', id: version.quoteId } : request?.orderId ? { type: 'SalesOrder', id: request.orderId } : null
    }
    // A receipt names the sum: who paid by the link, else by their login, when they read prices.
    const [reader = null] = await whoMayReadPrices(db, intent, [link?.email, person?.email].flatMap((email) => (email ? [{ email }] : [])))
    return { senderIds, about: target?.label ?? null, to: reader?.email ?? null, locale: (person?.locale ?? party?.language) === 'en' ? ('en' as const) : ('it' as const), target, company, payment, sender, record }
  })
  const why = !facts.to ? 'no address' : !facts.sender ? 'nobody to send it as' : !facts.record || !facts.target ? 'no thread' : null
  try {
    if (why) throw new InvalidStateError(why)
    const mail = receiptMail({
      locale: facts.locale,
      what: facts.target!.label[facts.locale],
      // An invoice's and a quote's chat are read by who sees prices; an order's by everybody of the customer.
      amount: facts.record!.type === 'SalesOrder' ? null : amountText(intent.amount, intent.currency),
      method: intent.method as IntentMethod,
      paidOn: facts.payment ? formatDate(facts.payment.receivedOn.toISOString().slice(0, 10), facts.locale) : '',
      reference: facts.payment?.externalRef ?? intent.providerRef ?? intent.id,
      companyName: facts.company?.tradeName ?? facts.company?.legalName ?? '',
      depositInvoiceFollows,
    })
    await command(caller, { name: 'payments.onlineReceipt', idempotencyKey: `online-receipt.${intent.id}`, input: { intentId: intent.id }, causationId }, async (tools: CommandTools) => {
      const sent = await sendEmail(tools, { record: facts.record!, sender: { userId: facts.sender!.id, name: facts.sender!.displayName, email: facts.sender!.email }, to: [facts.to!], showsPrices: facts.record!.type !== 'SalesOrder', subject: mail.subject, body: mail.body, locale: facts.locale })
      tools.audit({ action: 'payments.onlineReceipt', recordType: 'PaymentIntent', recordId: intent.id, companyId: intent.companyId, after: { paymentId: intent.paymentId, outboundId: sent.outbound.id, to: facts.to } })
      await toldAfterAll(tools, receiptTaskKeyOf(intent.id))
      return { outboundId: sent.outbound.id }
    })
    return 'queued'
  } catch (error) {
    if (!(error instanceof ValidationError || error instanceof InvalidStateError)) throw error
    const reason = (error.message === why ? why : `${error.message}${error.issues?.length ? ` ${error.issues.map((issue) => issue.message).join(' ')}` : ''}`).slice(0, 500)
    await command(caller, { name: 'payments.onlineReceiptHeld', idempotencyKey: `online-receipt-held.${intent.id}`, input: { intentId: intent.id }, causationId }, async (tools) => {
      tools.audit({ action: 'payments.onlineReceiptHeld', recordType: 'PaymentIntent', recordId: intent.id, companyId: intent.companyId, after: { paymentId: intent.paymentId, reason } })
      await tellByHand(tools, { key: receiptTaskKeyOf(intent.id), what: why === 'no address' ? 'RECEIPT_NO_ADDRESS' : 'RECEIPT_NOT_SENT', companyId: intent.companyId, partyId: intent.partyId, about: facts.about ? facts.about.it : '', why: why ? null : reason, first: facts.senderIds, permission: PAYMENTS_VIEW })
      return { held: true }
    })
    return 'held'
  }
}

// ---- the worker's handlers -------------------------------------------------------------------------------------------

/** The worker's handlers of paying online (background.ts W2B_185_HANDLERS). */
export function onlinePaymentHandlers(runtime?: () => PaymentsRuntime): EventHandler[] {
  return [
    defineHandler({
      name: 'payments.payInvoiceTask',
      events: [...PAY_TASK_EVENTS],
      async handle(event, tools) {
        const invoiceId = await tools.caller.withClient((db) => invoiceOfEvent(db, event.type, event.payload as Record<string, unknown>))
        if (invoiceId) await syncPayTask(tools.caller, invoiceId, event.eventId)
      },
    }),
    defineHandler({
      name: 'payments.onlineFinished',
      events: ['payment_intent.finished'],
      async handle(event, tools) {
        const { intentId } = event.payload as { intentId: string }
        await afterIntentFinished(tools.caller, intentId, event.eventId, runtime ? runtime() : processPayments())
      },
    }),
    defineHandler({
      name: 'payments.onlineReceiptAgain',
      events: ['party.contacts_changed', 'payment.voided'],
      async handle(event, tools) {
        if (event.type === 'payment.voided') return receiptNotDue(tools.caller, (event.payload as { paymentId: string }).paymentId, event.eventId)
        await receiptsAgain(tools.caller, (event.payload as { partyId: string }).partyId, event.eventId)
      },
    }),
  ]
}
