import { sellerAbroadOf } from '../invoicing/abroad'
import type { PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { inWords, DomainError } from '@nexus/factory-domain/core/errors'
import { depositFirstWords, depositInvoiceDecision, depositInvoiceWaitMs, depositMoneyParts, ownInvoicesDue, type DepositFirstHeld } from '@nexus/factory-domain/invoicing/deposit'
import { sameProblems } from '@nexus/factory-domain/invoicing/deposit-waits'
import { INVOICES_ISSUE } from '@nexus/factory-domain/invoicing/permissions'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { PAYMENTS_VIEW } from '@nexus/factory-domain/payments/permissions'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../core/command'
import { serverClock } from '../../core/time'
import { defineHandler, type EventHandler } from '../../platform/outbox/dispatch'
import type { FilesRuntime } from '../../platform/files/service'
import { depositNotInvoiced, readDepositRequest } from '../invoicing/drafts'
import { filesAfterIssue } from '../invoicing/issue'
import { problemRows } from '../invoicing/presses/store'
import { noDepositInvoiceNow } from '../invoicing/order-vat/facts'
import { mayOn } from '../invoicing/store'
import { carryInCommand, carryRefused } from './deposit-carry'
import { depositPlacesOf, goodsInvoicedOf, goodsLeftAt, notOntoOf, waitingDepositsOf } from './deposit-waiting'
import { issueDeposit } from './deposits'
import { heldInvoicesOf } from './deposit-waits'
import { lockAll, lockMoney } from './locks'
import { assertMay, officeContextOf } from './store'

/**
 * The deposit invoice (TD02) of a deposit whose payment's own command did not make it (B-W2b-F48, after B-W2b-436's bug 2;
 * B-W2b-F55; DPR 633/1972 art. 6 c.4: a payment received before the goods leave is invoiced then, for the amount paid). ONE
 * rule for every way a deposit request is paid:
 *
 *   the office      "deposit received" (deposits.ts depositReceived): the TD02 in its own command, at once (step-up)
 *   online          the worker's `payments.onlineFinished` on payment_intent.finished (online/follow-up.ts) → here
 *   a bank line     the worker's `payments.bankDepositInvoice` on bank_match.accepted of a match that recorded its payment
 *                   (accept, a person's own choice or split, Accept all High: each acceptance emits it) → here
 *   every other     B-W2b-F55: the worker's `payments.allocatedDepositInvoice` on payment.allocated to a deposit request
 *                   placed by any other command: a payment typed by hand (POST /payments with allocations:
 *                   `payments.record`; POST /payments/:id/allocations later: `payments.allocate`), the office's "deposit
 *                   received" when it made no TD02 in its command (issueDepositInvoice: false, e.g. a person without
 *                   invoices.issue), an online payment that arrived after its intent had failed or been cancelled (a late
 *                   success: no intent step runs), and any path added later → here
 *
 * They all take the same decision (factory-domain invoicing/deposit `depositInvoiceDecision`: the request's fiscal
 * document, what THIS payment placed on it, its day against the day the order's first goods left) and make the TD02 with
 * the same code (deposits.ts `issueDeposit`: the request's money lock, the series, `insertDepositDraft`, `issueInCommand`).
 * Here, in a command of its own under the request's money lock, so it can never undo the payment: the TD02 of what this
 * payment placed on the request, never more than what the request has paid and not yet invoiced (its issued TD02s less
 * their credit notes, as the office's deposit draft counts). So it is idempotent: a request whose TD02 was made already
 * (by the office, by hand through deposit-draft, by a retry or by the other path) gets no second one, and a request with a
 * DRAFT deposit invoice is left to the person drafting it. When the checks refuse (no tax identity, no series, a locked
 * month) the refusal is audited on the request (…DepositInvoiceHeld), with the codes of what is missing: it stands on the page Invoices, on
 * Today and on the order (deposit-waits.ts), and the sweep asks again every minute, so it is made by itself once that is there.
 *
 * Money a person wrote down, or a line of the bank a person accepted, waits ten minutes before its TD02 takes a number (domain
 * `depositInvoiceWaitMs`): taken back in that time, there is no invoice. Money paid online is no mistake of a hand: at once.
 *
 * The goods were invoiced meanwhile and that invoice did not take this money off (yesterday's bank file read this morning; money that came
 * after they left): no deposit invoice is due any more, or the same money would be invoiced twice. It goes onto the goods' invoice by itself
 * (`depositOntoGoodsInvoice`: the carry of deposit-carry.ts), whole; what fits on no invoice waits for the next one, or for a person.
 *
 * The order says VAT 0 and nothing proves it now (domain invoicing/order-vat: the check of the customer's number is missing, old or not valid):
 * the invoice would have Italian VAT for good, so it is held, stands in what is to do and on the order, and a person checks the number or makes
 * it with one press (`depositInvoiceByPerson`). Checked meanwhile and valid: goods for the EU need no deposit invoice, the money waits for the
 * invoice of the goods.
 *
 * A bank line's acceptance taken back (matching/accept.ts reverseMatch, B-W2b-406's "Take back") follows the office's
 * reversal (payments.ts reverseAllocation): a PAID request whose TD02 went keeps its money; a
 * part payment's is (allocation reversed, payment voided) and the TD02 made for it STAYS ISSUED — an issued invoice never
 * changes or goes (DPR 633/1972 art. 26): a credit note is a person's decision. Until then the kept TD02 counts as
 * invoiced, so a later payment of the same request gets a TD02 only for what passes it (never two for the same money).
 * B-W2b-F55: an allocation taken back by a person (payments.ts reverseAllocation: a part payment only, a PAID request keeps
 * its) and the payment voided after it: the same — its TD02 stays ISSUED, no credit note by itself, a retry makes none.
 */

/** `moved`: the goods were invoiced without this money, so it went onto their invoice instead (and what that one did not take waits for the next). */
export type DepositInvoiceOutcome = 'issued' | 'held' | 'not_required' | 'exists' | 'moved'

/** How the deposit was paid: the intent (online), the accepted bank match, or (B-W2b-F55) an allocation placed by another command (`placedBy`). */
export type PaidThrough = { readonly kind: 'ONLINE'; readonly intentId: string } | { readonly kind: 'BANK'; readonly matchId: string } | { readonly kind: 'ALLOCATION'; readonly allocationId: string; readonly placedBy: string }

export interface DepositPaid {
  readonly paymentId: string
  readonly depositRequestId: string
  /** The day the money was received (the decision's payment day and the TD02's causale). */
  readonly paidOn: string
  readonly through: PaidThrough
}

/** The commands and audit actions of each path (the online ones as B-W2b-185 named them). */
function namesOf(through: PaidThrough, depositRequestId: string): { readonly issued: `payments.${string}`; readonly held: `payments.${string}`; readonly key: string; readonly heldKey: string; readonly input: Record<string, string>; readonly source: Record<string, string> } {
  if (through.kind === 'ONLINE') return { issued: 'payments.onlineDepositInvoice', held: 'payments.onlineDepositInvoiceHeld', key: `online-td02.${through.intentId}`, heldKey: `online-td02-held.${through.intentId}`, input: { intentId: through.intentId, depositRequestId }, source: { intentId: through.intentId } }
  // B-W2b-F55: one allocation (its event) at a time, the command that placed it named.
  if (through.kind === 'ALLOCATION') return { issued: 'payments.allocatedDepositInvoice', held: 'payments.allocatedDepositInvoiceHeld', key: `allocated-td02.${through.allocationId}`, heldKey: `allocated-td02-held.${through.allocationId}`, input: { allocationId: through.allocationId, placedBy: through.placedBy, depositRequestId }, source: { allocationId: through.allocationId, placedBy: through.placedBy } }
  return { issued: 'payments.bankDepositInvoice', held: 'payments.bankDepositInvoiceHeld', key: `bank-td02.${through.matchId}.${depositRequestId}`, heldKey: `bank-td02-held.${through.matchId}.${depositRequestId}`, input: { matchId: through.matchId, depositRequestId }, source: { matchId: through.matchId } }
}

/** The history row of a deposit's invoice made before the invoice of its goods. */
const FIRST = 'payments.depositInvoiceFirst'
/** … and of one a person made with one press, its VAT said (`depositInvoiceByPerson`). */
const BY_PERSON = 'payments.depositInvoiceByPerson'

type Owed = { readonly outcome: 'not_required' | 'exists' | 'onto'; readonly companyId: string } | { readonly outcome: 'owed'; readonly amount: number; readonly companyId: string }

/** What the request is owed in a TD02 for this payment (read again under the request's lock in the command). */
async function owedFor(db: CommandTx, paid: DepositPaid): Promise<Owed | null> {
  const request = await db.depositRequest.findUnique({ where: { id: paid.depositRequestId }, select: { id: true, companyId: true, partyId: true, fiscalDocument: true, fiscalRule: true, orderId: true } })
  if (!request) return null
  // A company outside Italy makes no deposit invoice, whatever its request said when it was asked.
  if (await sellerAbroadOf(db, request.companyId)) return { outcome: 'not_required', companyId: request.companyId }
  const payment = await db.payment.findUnique({ where: { id: paid.paymentId }, select: { status: true, createdAt: true } })
  // What this payment placed on the request, its reversals counted (a taken-back acceptance places nothing).
  const placed = payment?.status === 'RECEIVED' ? ((await db.paymentAllocation.aggregate({ where: { paymentId: paid.paymentId, depositRequestId: request.id }, _sum: { amount: true } }))._sum.amount ?? 0) : 0
  // Goods that left in the minutes this invoice waited were paid before they left: the time the money was written says it, not the end of the wait.
  const left = await goodsLeftAt(db, request.orderId)
  const decision = depositInvoiceDecision({ fiscalDocument: request.fiscalDocument, fiscalRule: request.fiscalRule, paidAmount: placed, paidOn: paid.paidOn, goodsLeftOn: left?.on ?? null, writtenBeforeTheyLeft: left !== null && !!payment && left.at > payment.createdAt })
  if (placed <= 0 || request.fiscalDocument !== 'TD02') return { outcome: 'not_required', companyId: request.companyId }
  // Made already, before the invoice of its goods (depositInvoicesFirst): that much of this payment. (More of it may lie here since.)
  const first = await db.auditLog.findMany({ where: { recordType: 'DepositRequest', recordId: request.id, action: { in: [FIRST, BY_PERSON] }, after: { path: ['paymentId'], equals: paid.paymentId } }, select: { after: true } })
  const firstIds = first.flatMap((row) => ((row.after as { invoiceId?: string } | null)?.invoiceId ? [(row.after as { invoiceId: string }).invoiceId] : []))
  const made = firstIds.length === 0 ? 0 : ((await db.invoice.aggregate({ where: { id: { in: firstIds } }, _sum: { grossTotal: true } }))._sum.grossTotal ?? 0)
  if ((await db.invoice.count({ where: { depositRequestId: request.id, docType: 'TD02', status: 'DRAFT' } })) > 0) return { outcome: 'exists', companyId: request.companyId }
  const { paid: paidOnRequest, invoiced } = await depositNotInvoiced(db, request.id)
  const amount = Math.min(placed - made, paidOnRequest - invoiced)
  if (amount <= 0) return { outcome: 'exists', companyId: request.companyId }
  // An invoice of the goods that did not take this money off stands: it goes onto that one first, never on a second invoice for the same money.
  const parts = depositMoneyParts({ amount, due: decision.required && !(await noDepositInvoiceNow(db, request, serverClock.now())), goods: await goodsInvoicedOf(db, request, await notOntoOf(db, request.id)) })
  if (parts.some((part) => part.goes === 'GOODS_INVOICE')) return { outcome: 'onto', companyId: request.companyId }
  const own = parts.find((part) => part.goes === 'OWN_INVOICE')
  return own ? { outcome: 'owed', amount: own.amount, companyId: request.companyId } : { outcome: 'not_required', companyId: request.companyId }
}

/** The money of a deposit that belongs on the issued invoice of its goods, put there; what could not go is in the deposit's history. */
export async function depositOntoGoodsInvoice(caller: CommandCaller, depositRequestId: string, causationId: string): Promise<'moved' | 'held'> {
  try {
    const { result } = await command(caller, { name: 'payments.depositOntoInvoice', input: { depositRequestId }, causationId }, async (tools) => {
      const outcome = await carryInCommand(tools, depositRequestId, {})
      if (!carryRefused(outcome)) return { moved: true }
      // Asked again and stopped by the same thing: the history has said it.
      const before = await tools.tx.auditLog.findFirst({ where: { recordType: 'DepositRequest', recordId: depositRequestId, action: 'payments.depositOntoInvoiceHeld' }, select: { after: true }, orderBy: [{ at: 'desc' }, { id: 'desc' }] })
      if (before && JSON.stringify((before.after as { problem?: unknown } | null)?.problem) === JSON.stringify(outcome.problem)) throw new SaidAlready()
      tools.audit({ action: 'payments.depositOntoInvoiceHeld', recordType: 'DepositRequest', recordId: depositRequestId, after: { problem: outcome.problem } })
      return { moved: false }
    })
    return result.moved ? 'moved' : 'held'
  } catch (error) {
    if (error instanceof SaidAlready) return 'held'
    throw error
  }
}

/** Nothing is owed any more under the lock: nothing is written. */
class NothingOwed extends Error {}
/** The history says this refusal already: nothing is written. */
class SaidAlready extends Error {}

/** The TD02 of a deposit paid online or through an accepted bank line (see the file's comment). */
export async function depositInvoiceAfterPayment(caller: CommandCaller, paid: DepositPaid, causationId: string): Promise<DepositInvoiceOutcome | null> {
  let plan = await caller.withClient((db) => owedFor(db, paid))
  let moved = false
  if (plan?.outcome === 'onto') {
    if ((await depositOntoGoodsInvoice(caller, paid.depositRequestId, causationId)) === 'held') return 'held'
    // What that invoice did not take may have an invoice of its own to come.
    moved = true
    plan = await caller.withClient((db) => owedFor(db, paid))
  }
  if (!plan) return null
  if (plan.outcome !== 'owed') return moved || plan.outcome === 'onto' ? 'moved' : plan.outcome
  const { companyId } = plan
  const names = namesOf(paid.through, paid.depositRequestId)
  try {
    const { result } = await command(caller, { name: names.issued, idempotencyKey: names.key, input: names.input, causationId }, async (tools) => {
      await lockMoney(tools.tx, tools.context, 'deposit', paid.depositRequestId)
      const now = await owedFor(tools.tx, paid)
      // (Thrown, not answered: an answer is kept under this key, and the deposit would count as invoiced for ever.)
      if (!now || now.outcome !== 'owed') throw new NothingOwed()
      const invoiceId = await issueDeposit(tools, (await readDepositRequest(tools.tx, paid.depositRequestId))!, now.amount, paid.paidOn)
      const number = (await tools.tx.invoice.findUnique({ where: { id: invoiceId }, select: { number: true } }))?.number ?? null
      tools.audit({ action: names.issued, recordType: 'DepositRequest', recordId: paid.depositRequestId, companyId: now.companyId, after: { ...names.source, paymentId: paid.paymentId, invoiceId, number } })
      return { invoiceId }
    })
    return result.invoiceId ? 'issued' : 'exists'
  } catch (error) {
    if (error instanceof NothingOwed) return 'exists'
    if (!(error instanceof DomainError)) throw error
    const problems = problemRows(error.issues ?? [], error.message, error.code.toUpperCase()).map((problem) => ({ ...problem, message: problem.message.slice(0, 500) }))
    // Asked again and stopped by the same thing (the sweep asks every minute): the history has said it.
    const before = await caller.withClient((db) => heldInvoicesOf(db, paid.depositRequestId, [paid.paymentId]))
    if (before.length > 0 && sameProblems(before[0]!.problems, problems)) return 'held'
    const reason = `${error.message}${error.issues && error.issues.length > 1 ? ` ${error.issues.map((issue) => issue.message).join(' ')}` : ''}`.slice(0, 500)
    await command(caller, { name: names.held, idempotencyKey: before.length === 0 ? names.heldKey : `${names.heldKey}.${before.length}`, input: names.source, causationId }, async (tools) => {
      tools.audit({ action: names.held, recordType: 'DepositRequest', recordId: paid.depositRequestId, companyId, after: { ...names.source, paymentId: paid.paymentId, reason, problems } })
      return { held: true }
    })
    return 'held'
  }
}

const firstHeld = (code: DepositFirstHeld, facts?: { readonly minutes?: number; readonly why?: string }): DomainError => {
  const words = depositFirstWords(code, facts)
  return new DomainError('conflict', words.en, [{ path: `refusal/${code}`, message: words.en, words }], { en: words.en, it: words.it })
}

/**
 * Inside the command that makes an invoice of these orders' goods, before it takes the deposits off: money of a deposit that still waits for
 * its own invoice gets it now, so the goods' invoice takes it off. (Paid, shipped and invoiced within the ten minutes is the normal day of
 * "pay before shipping".) By whoever may issue invoices; for anybody else the goods' invoice waits, in words. A refusal of the deposit's
 * invoice refuses the goods' invoice: never one without the other. The worker finds it made when its minutes are over.
 */
export async function depositInvoicesFirst(tools: CommandTools, scope: { readonly companyId: string; readonly partyId: string }, orderIds: readonly string[]): Promise<string[]> {
  const { tx, context, now } = tools
  const seen = (await waitingDepositsOf(tx, orderIds)).filter((deposit) => deposit.companyId === scope.companyId)
  if (seen.length === 0) return []
  await lockAll(tx, context, 'deposit', seen.map((deposit) => deposit.depositRequestId))
  const made: string[] = []
  for (const deposit of (await waitingDepositsOf(tx, orderIds)).filter((row) => row.companyId === scope.companyId)) {
    if (deposit.drafted) throw firstHeld('DEPOSIT_INVOICE_DRAFT')
    if (context.audience !== 'system' && !(context.audience === 'office' && mayOn(context, INVOICES_ISSUE, scope))) {
      throw firstHeld('DEPOSIT_INVOICE_WAITS', { minutes: Math.ceil(Math.max(...deposit.money.map((money) => depositInvoiceWaitMs(money.writtenAt, now))) / 60_000) })
    }
    for (const money of deposit.money) {
      let invoiceId: string
      try {
        invoiceId = await issueDeposit(tools, (await readDepositRequest(tx, deposit.depositRequestId))!, money.amount, money.paidOn)
      } catch (error) {
        if (error instanceof DomainError) throw firstHeld('DEPOSIT_INVOICE_FIRST', { why: error.message })
        throw error
      }
      const number = (await tx.invoice.findUnique({ where: { id: invoiceId }, select: { number: true } }))?.number ?? null
      tools.audit({ action: FIRST, recordType: 'DepositRequest', recordId: deposit.depositRequestId, companyId: deposit.companyId, after: { paymentId: money.paymentId, invoiceId, number } })
      made.push(invoiceId)
    }
  }
  return made
}

/** On bank_match.accepted: the TD02 of each deposit request the acceptance's recorded payment placed money on. */
export async function afterBankAcceptance(caller: CommandCaller, payload: { readonly matchId: string; readonly paymentId: string | null; readonly recorded: boolean }, causationId: string): Promise<Record<string, DepositInvoiceOutcome | null>> {
  // A payment typed by hand (recorded: false) was paid, and invoiced, where it was typed; money out pays no deposit.
  if (!payload.recorded || !payload.paymentId) return {}
  const paymentId = payload.paymentId
  const facts = await caller.withClient(async (db) => {
    const payment = await db.payment.findUnique({ where: { id: paymentId }, select: { status: true, receivedOn: true } })
    const allocations = await db.paymentAllocation.findMany({ where: { paymentId, depositRequestId: { not: null }, reversalOfId: null }, select: { depositRequestId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
    return { payment, requestIds: [...new Set(allocations.map((row) => row.depositRequestId!))] }
  })
  if (facts.payment?.status !== 'RECEIVED') return {}
  const paidOn = facts.payment.receivedOn.toISOString().slice(0, 10)
  const outcomes: Record<string, DepositInvoiceOutcome | null> = {}
  for (const depositRequestId of facts.requestIds) {
    outcomes[depositRequestId] = await depositInvoiceAfterPayment(caller, { paymentId, depositRequestId, paidOn, through: { kind: 'BANK', matchId: payload.matchId } }, causationId)
  }
  return outcomes
}

/** The worker's handler (background.ts W2B_393_HANDLERS, beside the bank's suggestions). */
export function bankDepositInvoiceHandler(): EventHandler {
  return defineHandler({
    name: 'payments.bankDepositInvoice',
    events: ['bank_match.accepted'],
    delayMs: (event, now) => depositInvoiceWaitMs(event.occurredAt, now),
    async handle(event, tools) {
      await afterBankAcceptance(tools.caller, event.payload as { matchId: string; paymentId: string | null; recorded: boolean }, event.eventId)
    },
  })
}

// ---- B-W2b-F55: every other command that places money on a deposit request ------------------------------------------

/**
 * Every deposit request becomes PAID in one place (payments.ts allocateInCommand → markDepositPaid), and each allocation
 * to it emits payment.allocated with the command that placed it (the envelope's `source`). Two kinds have a TD02 step of
 * their own, so this one leaves them: a bank line's acceptance (`payments.bank.*` → bank_match.accepted above) and an online
 * payment its intent finished with (the intent SUCCEEDED naming the payment → `payments.onlineFinished`, which also tells
 * the receipt mail that the TD02 follows). Every other allocation to a deposit request is invoiced here.
 */
export async function hasTd02StepOfItsOwn(db: CommandTx, placedBy: string, paymentId: string): Promise<boolean> {
  if (placedBy.startsWith('payments.bank.')) return true
  return (await db.paymentIntent.count({ where: { paymentId, status: 'SUCCEEDED' } })) > 0
}

/**
 * On payment.allocated: the TD02 of the deposit request it placed money on, by the one rule above (a part for a part, as
 * "deposit received" does; nothing when a TD02 — the office's, one by hand, a retry's — or a DRAFT has it already). null
 * when not a deposit request or when its path has a TD02 step of its own. A voided payment or a taken-back allocation places
 * nothing: no TD02 is made, and one made before stays (a credit note is a person's decision).
 */
export async function afterDepositAllocation(caller: CommandCaller, placed: { readonly paymentId: string; readonly allocationId: string; readonly target: string; readonly targetId: string; readonly placedBy: string }, causationId: string): Promise<DepositInvoiceOutcome | null> {
  if (placed.target !== 'DEPOSIT_REQUEST') return null
  const payment = await caller.withClient(async (db) => ((await hasTd02StepOfItsOwn(db, placed.placedBy, placed.paymentId)) ? null : db.payment.findUnique({ where: { id: placed.paymentId }, select: { receivedOn: true } })))
  if (!payment) return null
  return depositInvoiceAfterPayment(caller, { paymentId: placed.paymentId, depositRequestId: placed.targetId, paidOn: payment.receivedOn.toISOString().slice(0, 10), through: { kind: 'ALLOCATION', allocationId: placed.allocationId, placedBy: placed.placedBy } }, causationId)
}

/** The worker's handler (background.ts W2B_393_HANDLERS, beside the bank's). */
export function allocatedDepositInvoiceHandler(): EventHandler {
  return defineHandler({
    name: 'payments.allocatedDepositInvoice',
    events: ['payment.allocated'],
    // Only the money of a deposit has an invoice of its own: the rest is looked at and left at once.
    delayMs: (event, now) => ((event.payload as { target?: string }).target === 'DEPOSIT_REQUEST' ? depositInvoiceWaitMs(event.occurredAt, now) : 0),
    async handle(event, tools) {
      const payload = event.payload as { paymentId: string; allocationId: string; target: string; targetId: string }
      await afterDepositAllocation(tools.caller, { ...payload, placedBy: event.source }, event.eventId)
    },
  })
}

// ---- a person makes it: its VAT is not the one the order says -----------------------------------------------------------------------

/**
 * POST /payments/deposit-requests/:depositRequestId/invoice (invoices.issue + a fresh code): the invoice of the deposit's money that waits for
 * one, with the VAT of today, although the order says VAT 0 (domain invoicing/order-vat). It never goes by itself then: this press is the
 * person's word, kept with its reason.
 */
export async function depositInvoiceByPerson(files: FilesRuntime, caller: CommandCaller, depositRequestId: string, body: { readonly periodLockOverride?: PeriodLockOverride | undefined }, idempotencyKey: string | undefined, stepUp: () => void) {
  const context = officeContextOf(caller)
  const seen = await caller.withClient((db) => readDepositRequest(db, depositRequestId))
  assertMay(context, PAYMENTS_VIEW, INVOICES_ISSUE, seen ? { companyId: seen.companyId, partyId: seen.partyId } : null, 'Deposit request')
  stepUp()
  const { result } = await command(caller, { name: BY_PERSON, idempotencyKey, input: { depositRequestId, ...body } }, async (tools) => {
    await lockMoney(tools.tx, tools.context, 'deposit', depositRequestId)
    const request = (await readDepositRequest(tools.tx, depositRequestId))!
    if ((await tools.tx.invoice.count({ where: { depositRequestId, docType: 'TD02', status: 'DRAFT' } })) > 0) throw firstHeld('DEPOSIT_INVOICE_DRAFT')
    const due = ownInvoicesDue(await depositPlacesOf(tools.tx, depositRequestId))
    if (due.length === 0) throw new DomainError('conflict', 'No money of this deposit waits for an invoice of its own.', [{ path: 'refusal/NOTHING_WAITS', ...inWords('No money of this deposit waits for an invoice of its own.', 'Di questo acconto non ci sono soldi che aspettano una fattura.') }])
    const invoiceIds: string[] = []
    for (const money of due) {
      const invoiceId = await issueDeposit(tools, request, money.amount, money.paidOn, body.periodLockOverride, { reason: 'Invoiced with the VAT of today: the VAT 0 of the order is not proven.', codes: ['VAT_DIFFERS'] })
      const number = (await tools.tx.invoice.findUnique({ where: { id: invoiceId }, select: { number: true } }))?.number ?? null
      tools.audit({ action: BY_PERSON, recordType: 'DepositRequest', recordId: depositRequestId, companyId: request.companyId, after: { paymentId: money.paymentId, invoiceId, number } })
      invoiceIds.push(invoiceId)
    }
    return { invoiceIds }
  })
  for (const invoiceId of result.invoiceIds) await filesAfterIssue(files, caller, invoiceId)
  const rows = await caller.withClient((db) => db.invoice.findMany({ where: { id: { in: result.invoiceIds } }, select: { id: true, number: true, grossTotal: true, currency: true }, orderBy: { number: 'asc' } }))
  return { invoices: rows.map((row) => ({ id: row.id, number: row.number!, gross: asMoney('price', row.grossTotal), currency: row.currency })) }
}
