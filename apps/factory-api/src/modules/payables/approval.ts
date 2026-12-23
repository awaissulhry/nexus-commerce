import { dayWords } from '@nexus/factory-domain/accounting/periods'
import { ForbiddenError, isDomainError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { PAYABLES_APPROVE, PAYABLES_DIFFERENCES_ACCEPT, PAYABLES_MANAGE, PAYABLES_PAY } from '@nexus/factory-domain/payables/permissions'
import { payableOf } from '@nexus/factory-domain/payables/proposal/rules'
import { actionProblems, approvalProblems, type InvoiceSource, type InvoiceStatus } from '@nexus/factory-domain/payables/rules'
import { PURCHASING_CLAIMS_MANAGE } from '@nexus/factory-domain/purchasing/claims/permissions'
import { ownReference } from '@nexus/factory-domain/payments/payments'
import { cleanBody } from '@nexus/factory-domain/threads/rules'
import { answeredBefore, command, type CommandCaller, type CommandTools } from '../../core/command'
import { actorOf } from '../../core/context'
import { serverClock } from '../../core/time'
import { honourPeriodLocks } from '../accounting/period-guard'
import type { PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { acceptMoneyOut } from '../payments/matching/accept'
import { closeClaimInCommand } from '../purchasing/claims/claims'
import { followInCommand } from '../../platform/threads/followers'
import { ensureThread, mentionProblems, writeMessage } from '../../platform/threads/threads'
import { detailInCommand, RefusedError } from './invoices'
import { rematchInCommand } from './matching'
// B-W2b-299 (SCM-293): the receiver of the goods never approves their invoice nor accepts its differences.
import { receiverRefusals } from './matching'
import { keptByApprovedList, openCreditsOf, outOfDraftLists, takeCreditsOff, transferOf, refreshDraftLines, lockCredits } from './pay-with'
import { lockClaims, settleWithKept, takeClaimsOff } from './to-pay/claims'
import { sdiRuleRefusals } from './settings'
// B-W2b-403 (FIN-142): above the amount, two people approve.
import { dualApprovalInCommand, type DualOutcome } from './approve'
import { invoiceInCommand, officeInvoice, officeOf, readLines, readMatches, RECORD, type InvoiceRow } from './store'
import { bankSaysOf } from './to-pay/bank-says'
import { approvalFactsOf, newSupplierRefusals } from './to-pay/who-says-yes'
import type { DetailView } from './views'

/**
 * Approval and payment of supplier invoices (B-W2a-62; FIN-137; design finance.payables, record tabs Match ("Accept
 * difference with reason", "Send to buyer") and Approval ("You entered this invoice, so someone else approves it";
 * Approve · Reject with reason), the grid's bulk approve "separation of duties respected per row"). Office only; each
 * write is ONE command on the invoice. Separation of duties (four eyes, the lead's stricter rule of B-W2a-F7): the person
 * who registered an invoice (the …_money_w2a_guards hold this part too), mapped or matched one of its lines, or accepted
 * one of its differences never approves it (store.ts preparationOf); an invoice SDI delivered was registered by nobody of
 * the office, so its mapping and acceptances decide.
 */

const now = (): Date => serverClock.now()

/** payables.approve: approved for payment, once matched and every difference accepted, never by who prepared it. */
export async function approveInvoice(caller: CommandCaller, invoiceId: string, input: { readonly version: number; readonly note?: string | null | undefined; /** The first invoice of a supplier they added themself, and nobody else may say yes: they know them. */ readonly knowsSupplier?: boolean | undefined }, idempotencyKey?: string): Promise<{ invoice: DetailView; dualApproval: DualOutcome }> {
  const { context } = await officeInvoice(caller, invoiceId, PAYABLES_APPROVE)
  const { result } = await command(caller, { name: 'payables.approve', idempotencyKey, input: { invoiceId, ...input }, record: { type: 'SupplierInvoice', id: invoiceId, expectedVersion: input.version } }, async (tools) => {
    const invoice = await invoiceInCommand(tools.tx, invoiceId)
    // B-W2b-21 (Z8:03): the payables settings' rule for what SDI delivered (LISTED approvers, not the buyer) after the four eyes.
    const problems = [...approvalProblems(await approvalFactsOf(tools.tx, invoice), context.actorId), ...(await sdiRuleRefusals(tools.tx, invoice, context.actorId)), ...(await receiverRefusals(tools.tx, invoice, context.actorId, 'APPROVE')), ...(await newSupplierRefusals(tools.tx, invoice, context.actorId, tools.now, input.knowsSupplier === true))]
    if (problems.length > 0) throw new RefusedError(problems)
    // B-W2b-403 (FIN-142): the first of two yeses leaves the invoice to approve (approve.ts); the second approves it.
    const dualApproval = await dualApprovalInCommand(tools, invoice, context.actorId)
    if (dualApproval.step === 'FIRST') return { invoice: await detailInCommand(tools, invoiceId), dualApproval }
    const note = input.note?.trim() || null
    await tools.tx.supplierInvoice.update({ where: { id: invoiceId }, data: { status: 'APPROVED', approvedAt: tools.now, approvedById: context.actorId, approvalNote: note }, select: { id: true } })
    tools.audit({ action: 'payables.approve', recordType: RECORD, recordId: invoiceId, companyId: invoice.companyId, before: { status: invoice.status }, after: { status: 'APPROVED', matchStatus: invoice.matchStatus, ...(input.knowsSupplier ? { knowsSupplier: true } : {}), note } })
    tools.emit({ type: 'supplier_invoice.approved', subject: invoiceId, companyId: invoice.companyId, payload: { supplierInvoiceId: invoiceId, partyId: invoice.partyId, status: 'APPROVED', matchStatus: invoice.matchStatus } })
    // The sum of its claim was kept back when the invoice was paid: it is settled with that payment, and comes off no other.
    await settleWithKept(tools, invoiceId)
    if (invoice.kind === 'CREDIT_NOTE') await refreshDraftLines(tools, creditedOf(invoice))
    return { invoice: await detailInCommand(tools, invoiceId), dualApproval }
  })
  return result
}

/**
 * payables.approve: several invoices at once (the grid's bulk approve): each is its own command and its own key, and
 * each answers approved or why not, in words (an invoice the person registered is refused, the others go on).
 */
export async function approveMany(caller: CommandCaller, input: { readonly items: readonly { readonly id: string; readonly version: number }[]; readonly note?: string | null | undefined }, idempotencyKey?: string) {
  officeOf(caller)
  const results: { id: string; approved: boolean; status: InvoiceStatus | null; version: number | null; refusals: { code: string; message: string }[] }[] = []
  for (const [index, item] of input.items.entries()) {
    try {
      const { invoice, dualApproval } = await approveInvoice(caller, item.id, { version: item.version, note: input.note }, idempotencyKey ? `${idempotencyKey}:${index}` : undefined)
      // B-W2b-403: a first yes of two is not approved yet: it says so, the row keeps its new version.
      if (dualApproval.step === 'FIRST') results.push({ id: item.id, approved: false, status: invoice.status, version: invoice.version, refusals: [{ code: 'SECOND_APPROVAL', message: 'Approved once: a second person approves totals above the amount.' }] })
      else results.push({ id: item.id, approved: true, status: invoice.status, version: invoice.version, refusals: [] })
    } catch (error) {
      if (!isDomainError(error)) throw error
      const refusals = error instanceof RefusedError ? error.issues.map((issue) => ({ code: issue.path.replace(/^refusal\//, ''), message: issue.message })) : [{ code: error.code.toUpperCase(), message: error.message }]
      results.push({ id: item.id, approved: false, status: null, version: null, refusals })
    }
  }
  return { results, approved: results.filter((row) => row.approved).length, refused: results.filter((row) => !row.approved).length }
}

/** The invoice a credit note names, for the draft payment lists that hold it. */
const creditedOf = (credit: { readonly creditOfId: string | null; readonly companyId: string }) => (credit.creditOfId ? { id: credit.creditOfId, companyId: credit.companyId } : null)

/** payables.approve: the approval withdrawn before payment (back to received), with a reason. */
export async function withdrawApproval(caller: CommandCaller, invoiceId: string, input: { readonly version: number; readonly reason: string }, idempotencyKey?: string): Promise<{ invoice: DetailView }> {
  const { invoice: seen } = await officeInvoice(caller, invoiceId, PAYABLES_APPROVE)
  const held = actionProblems({ number: seen.number, status: seen.status as InvoiceStatus, source: seen.source as InvoiceSource }).withdraw
  if (held) throw new RefusedError([{ code: 'NOT_APPROVED', message: held }])
  const { result } = await command(caller, { name: 'payables.withdrawApproval', idempotencyKey, input: { invoiceId, ...input }, record: { type: 'SupplierInvoice', id: invoiceId, expectedVersion: input.version } }, async (tools) => {
    const invoice = await invoiceInCommand(tools.tx, invoiceId)
    if (invoice.status !== 'APPROVED') throw new RefusedError([{ code: 'NOT_APPROVED', message: 'Only an approved invoice not paid yet has its approval withdrawn.' }])
    await keptByApprovedList(tools.tx, invoice)
    await tools.tx.supplierInvoice.update({ where: { id: invoiceId }, data: { status: 'RECEIVED', approvedAt: null, approvedById: null, approvalNote: null }, select: { id: true } })
    if (invoice.kind === 'CREDIT_NOTE') await refreshDraftLines(tools, creditedOf(invoice))
    tools.audit({ action: 'payables.withdrawApproval', recordType: RECORD, recordId: invoiceId, companyId: invoice.companyId, reason: input.reason.trim(), before: { status: 'APPROVED', approvedById: invoice.approvedById }, after: { status: 'RECEIVED' } })
    tools.emit({ type: 'supplier_invoice.approval_withdrawn', subject: invoiceId, companyId: invoice.companyId, payload: { supplierInvoiceId: invoiceId, partyId: invoice.partyId, status: 'RECEIVED', matchStatus: invoice.matchStatus } })
    return { invoice: await detailInCommand(tools, invoiceId) }
  })
  return result
}

interface PayFacts {
  readonly paidOn: string
  readonly paymentRef: string
  readonly whole: boolean
  /** Claims the supplier said yes to, whose sum is kept back now. */
  readonly lessClaims?: readonly string[] | undefined
  /** A credit note only: the supplier sent its money back, so it comes off no payment of ours. */
  readonly moneyBack?: boolean | undefined
  readonly periodLockOverride?: PeriodLockOverride | undefined
}

/** Inside the command: an approved invoice is paid. */
export async function paidInCommand(tools: CommandTools, invoice: InvoiceRow, input: PayFacts, bankLineId?: string): Promise<void> {
  if (invoice.status !== 'APPROVED') throw new RefusedError([{ code: 'NOT_APPROVED', message: `Invoice ${invoice.number} is ${invoice.status.toLowerCase()}: an invoice is paid once approved.` }])
  // Every door that says "paid" comes through here. A credit note is no debt: said paid, it would come off nothing any more, and we would pay too much.
  if (invoice.kind === 'CREDIT_NOTE' && input.moneyBack !== true) throw new RefusedError([{ code: 'CREDIT_NOTE_NOT_PAID', message: `${invoice.number} is a credit note. A credit note is not paid: it comes off what we pay.` }])
  if (invoice.kind !== 'CREDIT_NOTE' && input.moneyBack === true) throw new RefusedError([{ code: 'NOT_A_CREDIT_NOTE', message: `${invoice.number} is an invoice: a supplier sends money back for a credit note.` }])
  // Its credit notes, then the claims, then the lists: nobody settles, ties or takes back one of them until this press is through.
  if (invoice.kind === 'INVOICE') await lockCredits(tools, invoice.id)
  await lockClaims(tools, (input.lessClaims ?? []).filter(isUuid))
  await honourPeriodLocks(tools, [{ companyId: invoice.companyId, day: input.paidOn, refused: `the payment of supplier invoice ${invoice.number} on ${dayWords(input.paidOn)} is not recorded`, path: 'body/paidOn', record: { type: RECORD, id: invoice.id } }], input.periodLockOverride)
  await keptByApprovedList(tools.tx, invoice)
  await outOfDraftLists(tools, invoice)
  const goesOut = input.whole ? payableOf(invoice) : transferOf(invoice, (await openCreditsOf(tools.tx, [invoice.id])).get(invoice.id) ?? [])
  // The claims first: a credit note of theirs that names no claim is still open now, and stops it (settled just below, nobody would see it).
  const claims = await takeClaimsOff(tools, invoice, input.lessClaims ?? [], goesOut)
  const creditNotes = await takeCreditsOff(tools, invoice, { paidOn: input.paidOn, paymentRef: input.paymentRef, whole: input.whole, left: bankLineId !== undefined })
  await tools.tx.supplierInvoice.update({ where: { id: invoice.id }, data: { status: 'PAID', paidOn: new Date(`${input.paidOn}T00:00:00.000Z`), paymentRef: input.paymentRef }, select: { id: true } })
  // A credit note settled alone (the money came back) comes off no payment any more.
  if (invoice.kind === 'CREDIT_NOTE') await refreshDraftLines(tools, creditedOf(invoice))
  tools.audit({ action: 'payables.pay', recordType: RECORD, recordId: invoice.id, companyId: invoice.companyId, before: { status: 'APPROVED' }, after: { step: invoice.version, status: 'PAID', paidOn: input.paidOn, paymentRef: input.paymentRef, ...(claims.length > 0 ? { keptBackFor: claims.map((claim) => claim.number) } : {}), ...(creditNotes.length > 0 ? { creditNotes } : {}), ...(input.whole ? { whole: true } : {}), ...(input.moneyBack ? { moneyBack: true } : {}), ...(bankLineId ? { bankLineId } : {}) } })
  tools.emit({ type: 'supplier_invoice.paid', subject: invoice.id, companyId: invoice.companyId, payload: { supplierInvoiceId: invoice.id, partyId: invoice.partyId, status: 'PAID', matchStatus: invoice.matchStatus, paidOn: input.paidOn } })
}

/** payables.pay: the payment recorded (the day the transfer left the bank and its reference); the proposal is W2b. */
export async function payInvoice(caller: CommandCaller, invoiceId: string, input: { readonly version: number; readonly paidOn: string; readonly paymentRef?: string | null | undefined; /** Paid as it is: what is still open of its credit notes stays open. */ readonly whole?: boolean | undefined; /** The bank has a payment for it already, and this is another one. */ readonly bankOther?: boolean | undefined; /** Paid less these claims of broken goods the supplier said yes to. */ readonly lessClaims?: readonly string[] | undefined; /** A credit note: the supplier sent its money back. */ readonly moneyBack?: boolean | undefined; readonly periodLockOverride?: PeriodLockOverride | undefined }, idempotencyKey?: string): Promise<{ invoice: DetailView }> {
  const { invoice: seen } = await officeInvoice(caller, invoiceId, PAYABLES_PAY)
  const held = actionProblems({ number: seen.number, status: seen.status as InvoiceStatus, source: seen.source as InvoiceSource }).pay
  if (held && !(await answeredBefore(caller, 'payables.pay', idempotencyKey))) throw new RefusedError([{ code: 'NOT_APPROVED', message: held }])
  if (input.paidOn > businessDate(now())) throw new ValidationError('The payment is dated in the future.', [{ path: 'body/paidOn', message: 'Record a payment once the transfer left the bank.' }])
  // Without the bank's words the payment gets a reference of its own, as money that comes in does.
  const paymentRef = input.paymentRef?.trim() || ownReference(invoiceId)
  const { result } = await command(caller, { name: 'payables.pay', idempotencyKey, input: { invoiceId, ...input }, record: { type: 'SupplierInvoice', id: invoiceId, expectedVersion: input.version } }, async (tools) => {
    const invoice = await invoiceInCommand(tools.tx, invoiceId)
    if (input.paidOn < invoice.issueDate.toISOString().slice(0, 10)) throw new ValidationError('The payment is dated before the invoice.', [{ path: 'body/paidOn', message: 'Paid before it was issued.' }])
    if (invoice.status === 'APPROVED' && input.bankOther !== true) await notPaidByBank(tools, invoice, input.paidOn)
    await paidInCommand(tools, invoice, { paidOn: input.paidOn, paymentRef, whole: input.whole === true, lessClaims: input.lessClaims, moneyBack: input.moneyBack, periodLockOverride: input.periodLockOverride })
    return { invoice: await detailInCommand(tools, invoiceId) }
  })
  return result
}

/** The bank has a payment for it already: it is not paid a second time without a word. The day of a movement a person accepted is that payment. */
async function notPaidByBank(tools: Pick<CommandTools, 'tx'>, invoice: InvoiceRow, paidOn: string): Promise<void> {
  const says = (await bankSaysOf(tools.tx, [invoice])).get(invoice.id)
  if (says && !(says.accepted && says.day === paidOn)) throw new RefusedError([{ code: 'BANK_SAYS_PAID', message: `The bank has a payment for invoice ${invoice.number} already, of ${dayWords(says.day)}: say that it is this one, or that you paid another one.` }])
}

/**
 * payables.pay and payments.bank.match (POST /payables/invoices/:invoiceId/pay-from-bank): "Yes, it is this one". The movement out of the bank
 * and the invoice it paid, in one press: the day and the words are the bank's, never today's. A movement before the invoice's own day (paid
 * ahead) is written on that day. Its way back takes both back (./to-pay/pay.ts with `bankLine`).
 */
export async function payFromBank(caller: CommandCaller, invoiceId: string, input: { readonly version: number; readonly matchId: string; readonly periodLockOverride?: PeriodLockOverride | undefined }, idempotencyKey?: string): Promise<{ invoice: DetailView }> {
  const { context } = await officeInvoice(caller, invoiceId, PAYABLES_PAY)
  const { result } = await command(caller, { name: 'payables.payFromBank', idempotencyKey, input: { invoiceId, ...input }, record: { type: 'SupplierInvoice', id: invoiceId, expectedVersion: input.version } }, async (tools) => {
    const invoice = await invoiceInCommand(tools.tx, invoiceId)
    const says = (await bankSaysOf(tools.tx, [invoice])).get(invoice.id)
    if (!says || says.matchId !== input.matchId) throw new RefusedError([{ code: 'BANK_LINE_CHANGED', message: `What the bank says of invoice ${invoice.number} changed meanwhile: look again.` }])
    if (says.fits === null) throw new RefusedError([{ code: 'BANK_AMOUNT', message: `The bank paid another amount than invoice ${invoice.number} asks: look at the two in Bank.` }])
    await acceptMoneyOut(tools, context, says.matchId)
    const issued = invoice.issueDate.toISOString().slice(0, 10)
    await paidInCommand(tools, invoice, { paidOn: says.day < issued ? issued : says.day, paymentRef: says.reference?.trim() || ownReference(invoiceId), whole: says.amount === payableOf(invoice), periodLockOverride: input.periodLockOverride }, says.lineId)
    return { invoice: await detailInCommand(tools, invoiceId) }
  })
  return result
}

/** payables.differences.accept: a difference outside the tolerance accepted in words (the buyer's "yes, that was agreed"). */
export async function acceptDifference(caller: CommandCaller, invoiceId: string, matchId: string, input: { readonly version: number; readonly note: string }, idempotencyKey?: string): Promise<{ invoice: DetailView }> {
  const { context, invoice: seen } = await officeInvoice(caller, invoiceId, PAYABLES_DIFFERENCES_ACCEPT)
  const held = actionProblems({ number: seen.number, status: seen.status as InvoiceStatus, source: seen.source as InvoiceSource }).map
  if (held) throw new RefusedError([{ code: 'NOT_OPEN', message: held }])
  const { result } = await command(caller, { name: 'payables.acceptDifference', idempotencyKey, input: { invoiceId, matchId, ...input }, record: { type: 'SupplierInvoice', id: invoiceId, expectedVersion: input.version } }, async (tools) => {
    const invoice = await invoiceInCommand(tools.tx, invoiceId)
    const match = isUuid(matchId) ? await tools.tx.supplierInvoiceMatch.findUnique({ where: { id: matchId }, select: { id: true, invoiceId: true, withinTolerance: true, acceptedAt: true, invoiceLineId: true } }) : null
    if (!match || match.invoiceId !== invoiceId) throw new NotFoundError('Match not found.')
    if (match.withinTolerance) throw new RefusedError([{ code: 'WITHIN_TOLERANCE', message: 'This line matches within the tolerance: there is nothing to accept.' }])
    if (match.acceptedAt !== null) throw new RefusedError([{ code: 'ACCEPTED', message: 'This difference was accepted already.' }])
    // B-W2b-299 (SCM-293)
    const received = await receiverRefusals(tools.tx, invoice, context.actorId, 'ACCEPT')
    if (received.length > 0) throw new RefusedError(received)
    await tools.tx.supplierInvoiceMatch.update({ where: { id: matchId }, data: { acceptedAt: tools.now, acceptedById: context.actorId, acceptNote: input.note.trim(), version: { increment: 1 } }, select: { id: true } })
    // An accepted wait for goods (paying ahead of the delivery) turns WAITING_GOODS into DIFFERENCES.
    const outcome = await rematchInCommand(tools, invoiceId)
    tools.audit({ action: 'payables.acceptDifference', recordType: RECORD, recordId: invoiceId, companyId: invoice.companyId, reason: input.note.trim(), after: { matchId, invoiceLineId: match.invoiceLineId, matchStatus: outcome.matchStatus } })
    tools.emit({ type: 'supplier_invoice.difference_accepted', subject: invoiceId, companyId: invoice.companyId, payload: { supplierInvoiceId: invoiceId, partyId: invoice.partyId, status: invoice.status, matchStatus: outcome.matchStatus, matchId } })
    return { invoice: await detailInCommand(tools, invoiceId) }
  })
  return result
}

/**
 * payables.manage: the differences sent to the buyer ("Differences go to the buyer before payment"): an internal note on
 * the invoice's thread that names each line outside the tolerance (no price: a note has no money grain) and mentions
 * the buyers who sent the orders, who then follow the invoice. A buyer who cannot read the invoice is not mentioned (the
 * answer names them).
 */
export async function sendToBuyer(caller: CommandCaller, invoiceId: string, input: { readonly version: number; readonly message?: string | null | undefined }, idempotencyKey?: string) {
  const { context } = await officeInvoice(caller, invoiceId, PAYABLES_MANAGE)
  const { result } = await command(caller, { name: 'payables.sendToBuyer', idempotencyKey, input: { invoiceId, ...input }, record: { type: 'SupplierInvoice', id: invoiceId, expectedVersion: input.version } }, async (tools) => {
    const { tx } = tools
    const invoice = await invoiceInCommand(tx, invoiceId)
    const lines = await readLines(tx, invoiceId)
    const outside = (await readMatches(tx, invoiceId)).filter((row) => !row.withinTolerance)
    if (outside.length === 0) throw new RefusedError([{ code: 'NO_DIFFERENCES', message: 'Every matched line is within the tolerance: there is nothing to send to the buyer.' }])
    const orderLines = await tx.purchaseOrderLine.findMany({ where: { id: { in: outside.map((row) => row.purchaseOrderLineId).filter((value): value is string => value !== null) } }, select: { id: true, seq: true, uom: true, purchaseOrder: { select: { id: true, number: true, sentById: true, createdById: true } } } })
    const subcontracts = await tx.subcontractOrder.findMany({ where: { id: { in: outside.map((row) => row.subcontractOrderId).filter((value): value is string => value !== null) } }, select: { id: true, number: true, issuedById: true, createdById: true } })
    const said = outside.map((row) => {
      const line = lines.find((entry) => entry.id === row.invoiceLineId)!
      const order = orderLines.find((entry) => entry.id === row.purchaseOrderLineId)
      const subcontract = subcontracts.find((entry) => entry.id === row.subcontractOrderId)
      const where = order ? `${order.purchaseOrder.number} line ${order.seq}` : subcontract ? subcontract.number : 'its order'
      const quantity = row.invoicedQuantity.equals(row.receivedQuantity) ? '' : `, invoiced ${row.invoicedQuantity.toString()} against ${row.receivedQuantity.toString()} ${order?.uom ?? 'pieces'} received and not billed yet`
      const price = row.invoicedUnitPrice.greaterThan(row.orderedUnitPrice) ? ', at a price above the order’s' : ''
      return `Line ${line.seq} (${line.description.slice(0, 80)}) on ${where}${quantity}${price}${row.acceptedAt ? ' (accepted)' : ''}.`
    })
    const candidates = [...new Set([...orderLines.map((entry) => entry.purchaseOrder.sentById ?? entry.purchaseOrder.createdById), ...subcontracts.map((entry) => entry.issuedById ?? entry.createdById)].filter((value): value is string => value !== null && value !== context.actorId))]
    const { thread } = await ensureThread(tools, { type: RECORD, id: invoiceId }, context.actorId)
    if (thread.status !== 'OPEN') throw new RefusedError([{ code: 'THREAD_CLOSED', message: "The invoice's thread is closed; reopen it to send the differences." }])
    const problems = await mentionProblems(tx, context, thread, candidates, tools.now)
    const unreachable = new Set(problems.map((issue) => candidates[Number.parseInt(issue.path.split('/').pop()!, 10)]!))
    const mentions = candidates.filter((id) => !unreachable.has(id))
    const author = await tx.user.findUnique({ where: { id: context.actorId }, select: { displayName: true } })
    const body = cleanBody(
      [`Supplier invoice ${invoice.number}: ${outside.length === 1 ? 'a difference' : `${outside.length} differences`} with the order${outside.length === 1 ? '' : 's'} to check before payment.`, ...said, input.message?.trim() ? `\n${input.message.trim()}` : '']
        .filter((part) => part !== '')
        .join('\n'),
    )
    await writeMessage(tools, thread, { direction: 'INTERNAL_NOTE', channel: 'APP', author: { kind: 'USER', id: context.actorId, name: author?.displayName ?? null }, bodyText: body, mentions })
    for (const userId of mentions) await followInCommand(tools, { type: RECORD, id: invoiceId, companyId: invoice.companyId, siteId: null }, userId, 'MENTIONED', context.actorId)
    tools.audit({ action: 'payables.sendToBuyer', recordType: RECORD, recordId: invoiceId, companyId: invoice.companyId, after: { differences: outside.length, mentioned: mentions, notReached: [...unreachable] } })
    tools.emit({ type: 'supplier_invoice.sent_to_buyer', subject: invoiceId, companyId: invoice.companyId, payload: { supplierInvoiceId: invoiceId, partyId: invoice.partyId, status: invoice.status, matchStatus: invoice.matchStatus, mentioned: mentions.length } })
    return { invoice: await detailInCommand(tools, invoiceId), mentioned: mentions, notReached: [...unreachable] }
  })
  return result
}

/**
 * payables.manage + purchasing.claims.manage: the supplier's credit note settles a supplier claim (B-W2a-44's hook
 * closeClaimInCommand): the claim of the same supplier and company, accepted for a credit, is closed in the same command
 * with the credit note named in its note. A CREDIT_NOTE only, not voided.
 *
 * B-W2b-21 (Z8:07): the credit note names the claim it settles (SupplierInvoice.claimId + claimSiteId, set once; the claim's
 * `credit.matched` reads them). A claim for a credit closed before the credit note arrived (closed by hand) is matched
 * only: it stays closed (supplier_invoice.claim_matched). A credit note that names a claim already is refused in words.
 */
export async function settleClaim(caller: CommandCaller, invoiceId: string, input: { readonly version: number; readonly claimId: string }, idempotencyKey?: string) {
  const { context, invoice: seen } = await officeInvoice(caller, invoiceId, PAYABLES_MANAGE)
  if (seen.kind !== 'CREDIT_NOTE') throw new RefusedError([{ code: 'NOT_A_CREDIT_NOTE', message: 'A claim is settled by the supplier’s credit note: this is an invoice.' }])
  if (seen.status === 'VOIDED') throw new RefusedError([{ code: 'VOIDED', message: 'A voided credit note settles nothing.' }])
  const claim = isUuid(input.claimId) ? await caller.withClient((client) => client.supplierClaim.findUnique({ where: { id: input.claimId }, select: { id: true, number: true, companyId: true, siteId: true, partyId: true, status: true, remedy: true } })) : null
  if (!claim || !can(actorOf(context), 'purchasing.view', { companyId: claim.companyId, siteId: claim.siteId, partyId: claim.partyId })) throw new NotFoundError('Supplier claim not found.')
  if (!can(actorOf(context), PURCHASING_CLAIMS_MANAGE, { companyId: claim.companyId, siteId: claim.siteId, partyId: claim.partyId })) throw new ForbiddenError()
  if (claim.partyId !== seen.partyId || claim.companyId !== seen.companyId) throw new RefusedError([{ code: 'OTHER_SUPPLIER', message: `Claim ${claim.number} is of another supplier or company.` }])
  if (seen.claimId !== null) throw new RefusedError([{ code: 'CLAIM_NAMED', message: seen.claimId === claim.id ? `This credit note settles claim ${claim.number} already.` : 'This credit note settles another claim already: a credit note names the claim it settles once.' }])
  const closedBefore = claim.status === 'CLOSED' && claim.remedy === 'CREDIT'
  if (!closedBefore && (claim.status !== 'ACCEPTED' || claim.remedy !== 'CREDIT')) throw new RefusedError([{ code: 'NOT_ACCEPTED_FOR_CREDIT', message: `Claim ${claim.number} is ${claim.status.toLowerCase()}${claim.remedy ? ` for a ${claim.remedy.toLowerCase()}` : ''}: a credit note settles a claim the supplier accepted for a credit.` }])
  const { result } = await command(caller, { name: 'payables.settleClaim', idempotencyKey, input: { invoiceId, ...input }, record: { type: 'SupplierInvoice', id: invoiceId, expectedVersion: input.version } }, async (tools) => {
    const invoice = await invoiceInCommand(tools.tx, invoiceId)
    if (invoice.claimId !== null) throw new RefusedError([{ code: 'CLAIM_NAMED', message: 'This credit note settles a claim already: a credit note names the claim it settles once.' }])
    await lockClaims(tools, [claim.id])
    if (!closedBefore) await closeClaimInCommand(tools, claim.id, `Credit note ${invoice.number} of ${dayWords(invoice.issueDate.toISOString().slice(0, 10))} settles it.`)
    await tools.tx.supplierInvoice.update({ where: { id: invoiceId }, data: { claimId: claim.id, claimSiteId: claim.siteId }, select: { id: true } })
    tools.audit({ action: 'payables.settleClaim', recordType: RECORD, recordId: invoiceId, companyId: invoice.companyId, after: { supplierClaimId: claim.id, claimNumber: claim.number, claimClosed: !closedBefore } })
    const payload = { supplierInvoiceId: invoiceId, partyId: invoice.partyId, status: invoice.status, matchStatus: invoice.matchStatus, supplierClaimId: claim.id }
    if (closedBefore) tools.emit({ type: 'supplier_invoice.claim_matched', subject: invoiceId, companyId: invoice.companyId, payload })
    else tools.emit({ type: 'supplier_invoice.claim_settled', subject: invoiceId, companyId: invoice.companyId, payload })
    await settleWithKept(tools, invoiceId)
    return { invoice: await detailInCommand(tools, invoiceId), claim: { id: claim.id, number: claim.number, status: 'CLOSED' as const }, claimClosed: !closedBefore }
  })
  return result
}
