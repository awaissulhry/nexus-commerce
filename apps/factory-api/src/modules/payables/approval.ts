import { claimsLeftOff } from '@nexus/factory-domain/payables/to-pay/claims'
import { needsSecondApproval } from '@nexus/factory-domain/payables/proposal/approvals'
import { payableOf } from '@nexus/factory-domain/payables/proposal/rules'
import { dayWords } from '@nexus/factory-domain/accounting/periods'
import { formatDateIt } from '@nexus/factory-domain/invoicing/fatturapa/format'
import { inWords, isDomainError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { PAYABLES_APPROVE, PAYABLES_DIFFERENCES_ACCEPT, PAYABLES_MANAGE, PAYABLES_PAY } from '@nexus/factory-domain/payables/permissions'
import { actionProblems, approvalProblems, isOwnWork, type InvoiceSource, type InvoiceStatus } from '@nexus/factory-domain/payables/rules'
import { ownReference } from '@nexus/factory-domain/payments/payments'
import { cleanBody } from '@nexus/factory-domain/threads/rules'
import { answeredBefore, command, type CommandCaller, type CommandTools } from '../../core/command'
import { serverClock } from '../../core/time'
import { honourPeriodLocks } from '../accounting/period-guard'
import type { PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { acceptMoneyOut } from '../payments/matching/accept'
import { isAloneFor } from '../../platform/approvals/alone'
import { followInCommand } from '../../platform/threads/followers'
import { ensureThread, mentionProblems, writeMessage } from '../../platform/threads/threads'
import { detailInCommand, RefusedError } from './invoices'
import { rematchInCommand } from './matching'
// B-W2b-299 (SCM-293): the receiver of the goods never approves their invoice nor accepts its differences.
import { receiverRefusals } from './matching'
import { keptByApprovedList, openCreditsOf, outOfDraftLists, takeCreditsOff, transferOf, refreshDraftLines, lockCredits } from './pay-with'
import { tieByItself } from './to-pay/claim-tie'
import { askedOf, claimsBeside, lockClaims, settleWithKept, takeClaimsOff } from './to-pay/claims'
import { sdiRuleRefusals } from './settings'
// B-W2b-403 (FIN-142): above the amount, two people approve.
import { dualApprovalInCommand, type DualOutcome } from './approve'
import { invoiceInCommand, invoiceRecord, officeInvoice, officeOf, readLines, readMatches, RECORD, type InvoiceRow } from './store'
import { bankSaysOf } from './to-pay/bank-says'
import { lockSupplierInvoices, paidWithLine, payWithLines } from './to-pay/paid-by-bank'
import { approvalFactsOf, newSupplierRefusals } from './to-pay/who-says-yes'
import type { DetailView } from './views'
import { withUnit } from '@nexus/factory-domain/product/units/words'
import { companyDay } from '../../core/zones'
import { isContradicted } from './from-file/beside'
import { TAX_OFFICE_OTHER } from '@nexus/factory-domain/payables/from-file/same'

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
  const { result } = await command(caller, { name: 'payables.approve', idempotencyKey, input: { invoiceId, ...input }, record: invoiceRecord(invoiceId, input.version) }, async (tools) => {
    const invoice = await invoiceInCommand(tools.tx, invoiceId)
    // B-W2b-21 (Z8:03): the payables settings' rule for what SDI delivered (LISTED approvers, not the buyer) after the four eyes.
    const problems = [...approvalProblems(await approvalFactsOf(tools.tx, invoice), context.actorId), ...(await sdiRuleRefusals(tools.tx, invoice, context.actorId)), ...(await receiverRefusals(tools.tx, invoice, context.actorId, 'APPROVE')), ...(await newSupplierRefusals(tools.tx, invoice, context.actorId, tools.now, input.knowsSupplier === true))]
    // Alone in the company (approvals/alone): what they did themselves stops them no more, and one yes is all there can be. The record says so.
    const own = problems.some(isOwnWork)
    const two = invoice.kind === 'INVOICE' && needsSecondApproval(invoice.grossTotal, invoice.currency)
    const alone = (own || two) && (await isAloneFor(tools.tx, { companyId: invoice.companyId, personId: context.actorId, permission: PAYABLES_APPROVE }))
    const stops = alone ? problems.filter((problem) => !isOwnWork(problem)) : problems
    if (stops.length > 0) throw new RefusedError(stops)
    // B-W2b-403 (FIN-142): the first of two yeses leaves the invoice to approve (approve.ts); the second approves it.
    const dualApproval = alone && two ? ({ step: 'SINGLE', firstById: null } as const) : await dualApprovalInCommand(tools, invoice, context.actorId)
    if (dualApproval.step === 'FIRST') return { invoice: await detailInCommand(tools, invoiceId), dualApproval }
    const note = input.note?.trim() || null
    await tools.tx.supplierInvoice.update({ where: { id: invoiceId }, data: { status: 'APPROVED', approvedAt: tools.now, approvedById: context.actorId, approvedAlone: alone, approvalNote: note }, select: { id: true } })
    tools.audit({ action: 'payables.approve', recordType: RECORD, recordId: invoiceId, companyId: invoice.companyId, before: { status: invoice.status }, after: { status: 'APPROVED', ...(alone ? { alone: true } : {}), matchStatus: invoice.matchStatus, ...(input.knowsSupplier ? { knowsSupplier: true } : {}), note } })
    tools.emit({ type: 'supplier_invoice.approved', subject: invoiceId, companyId: invoice.companyId, payload: { supplierInvoiceId: invoiceId, partyId: invoice.partyId, status: 'APPROVED', matchStatus: invoice.matchStatus } })
    // Supplier, order and sum are those of one claim: it is for that one, and nobody has to say so.
    await tieByItself(tools, invoiceId)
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
      if (dualApproval.step === 'FIRST') results.push({ id: item.id, approved: false, status: invoice.status, version: invoice.version, refusals: [{ code: 'SECOND_APPROVAL', ...inWords('Approved once: a second person approves totals above the amount.', 'Un sì c’è già: sopra questa somma ne serve un altro, di un’altra persona.') }] })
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
  const { result } = await command(caller, { name: 'payables.withdrawApproval', idempotencyKey, input: { invoiceId, ...input }, record: invoiceRecord(invoiceId, input.version) }, async (tools) => {
    const invoice = await invoiceInCommand(tools.tx, invoiceId)
    if (invoice.status !== 'APPROVED') throw new RefusedError([{ code: 'NOT_APPROVED', ...inWords('Only an approved invoice not paid yet has its approval withdrawn.', 'Si riprende il sì solo di una fattura che ne ha uno e non è ancora pagata.') }])
    await keptByApprovedList(tools.tx, invoice)
    await tools.tx.supplierInvoice.update({ where: { id: invoiceId }, data: { status: 'RECEIVED', approvedAt: null, approvedById: null, approvedAlone: false, approvalNote: null }, select: { id: true } })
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
  /** The bank moved so much for this invoice alone: what goes out for it is that, to the cent. */
  readonly bankMoved?: number | null | undefined
  readonly periodLockOverride?: PeriodLockOverride | undefined
}

/** Inside the command: an approved invoice is paid. */
export async function paidInCommand(tools: CommandTools, invoice: InvoiceRow, input: PayFacts, bankLineId?: string): Promise<void> {
  if (invoice.status !== 'APPROVED') throw new RefusedError([{ code: 'NOT_APPROVED', ...inWords(`Invoice ${invoice.number} is ${invoice.status.toLowerCase()}: an invoice is paid once approved.`, `La fattura ${invoice.number} non ha ancora il sì, o è già chiusa: si paga solo dopo il sì.`) }])
  // A movement of the bank is a fact, and is written; everything a person says stops while the tax office contradicts the file it came from.
  if (bankLineId === undefined && (await isContradicted(tools.tx, invoice))) throw new RefusedError([{ code: 'TAX_OFFICE_OTHER', message: TAX_OFFICE_OTHER }])
  // Every door that says "paid" comes through here. A credit note is no debt: said paid, it would come off nothing any more, and we would pay too much.
  if (invoice.kind === 'CREDIT_NOTE' && input.moneyBack !== true) throw new RefusedError([{ code: 'CREDIT_NOTE_NOT_PAID', ...inWords(`${invoice.number} is a credit note. A credit note is not paid: it comes off what we pay.`, `${invoice.number} è una nota di credito: non si paga, si detrae da quello che paghiamo.`) }])
  if (invoice.kind !== 'CREDIT_NOTE' && input.moneyBack === true) throw new RefusedError([{ code: 'NOT_A_CREDIT_NOTE', ...inWords(`${invoice.number} is an invoice: a supplier sends money back for a credit note.`, `${invoice.number} è una fattura: il fornitore restituisce soldi solo per una nota di credito.`) }])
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
  if (typeof input.bankMoved === 'number') {
    const off = creditNotes.length === 0 ? [] : await tools.tx.supplierInvoice.findMany({ where: { id: { in: creditNotes } }, select: { grossTotal: true, withholdingAmount: true } })
    const out = payableOf(invoice) - off.reduce((sum, credit) => sum + Math.abs(payableOf(credit)), 0) - claims.reduce((sum, claim) => sum + claim.amount, 0)
    if (out !== input.bankMoved) throw new RefusedError([{ code: 'BANK_LINE_CHANGED', ...inWords(`What is taken off invoice ${invoice.number} changed meanwhile: look again.`, `Quello che si detrae dalla fattura ${invoice.number} è cambiato proprio ora: guarda di nuovo.`) }])
  }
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
  if (input.paidOn > (await caller.withClient((client) => companyDay(client, seen.companyId, now())))) throw new ValidationError('The payment is dated in the future.', [{ path: 'body/paidOn', ...inWords('Record a payment once the transfer left the bank.', 'Scrivi il pagamento quando il bonifico è partito.') }], 'Il giorno del pagamento deve ancora venire.')
  // Without the bank's words the payment gets a reference of its own, as money that comes in does.
  const paymentRef = input.paymentRef?.trim() || ownReference(invoiceId)
  const { result } = await command(caller, { name: 'payables.pay', idempotencyKey, input: { invoiceId, ...input }, record: invoiceRecord(invoiceId, input.version) }, async (tools) => {
    const invoice = await invoiceInCommand(tools.tx, invoiceId)
    if (input.paidOn < invoice.issueDate.toISOString().slice(0, 10)) throw new ValidationError('The payment is dated before the invoice.', [{ path: 'body/paidOn', ...inWords('Paid before it was issued.', 'È prima del giorno della fattura.') }], 'Il pagamento ha un giorno prima della fattura.')
    if (invoice.status === 'APPROVED' && input.bankOther !== true) await notPaidByBank(tools, invoice, input.paidOn)
    await paidInCommand(tools, invoice, { paidOn: input.paidOn, paymentRef, whole: input.whole === true, lessClaims: input.lessClaims, moneyBack: input.moneyBack, periodLockOverride: input.periodLockOverride })
    return { invoice: await detailInCommand(tools, invoiceId) }
  })
  return result
}

/** The bank has a payment for it already: it is not paid a second time without a word. The day of a movement a person accepted is that payment. */
async function notPaidByBank(tools: Pick<CommandTools, 'tx'>, invoice: InvoiceRow, paidOn: string): Promise<void> {
  const says = (await bankSaysOf(tools.tx, [invoice])).get(invoice.id)
  if (says && !(says.accepted && says.day === paidOn)) throw new RefusedError([{ code: 'BANK_SAYS_PAID', ...inWords(`The bank has a payment for invoice ${invoice.number} already, of ${dayWords(says.day)}: say that it is this one, or that you paid another one.`, `La banca ha già un pagamento per la fattura ${invoice.number}, del ${formatDateIt(says.day)}: di’ che è questo, o che ne hai fatto un altro.`) }])
}

/** The claims that make the bank's amount right: what goes out for the invoice less exactly their sum. */
async function leftOffBy(tools: Pick<CommandTools, 'tx'>, invoice: InvoiceRow, amount: number): Promise<string[]> {
  const asks = (await askedOf(tools.tx, [invoice])).get(invoice.id)!
  return claimsLeftOff(asks.transfer - amount, (await claimsBeside(tools.tx, [invoice])).get(invoice.id) ?? []).sort()
}

/**
 * payables.pay and payments.bank.match (POST /payables/invoices/:invoiceId/pay-from-bank): "Yes, it is this one". The movement out of the bank
 * and the invoice it paid, in one press: the day and the words are the bank's, never today's. A movement before the invoice's own day (paid
 * ahead) is written on that day. Its way back takes both back (./to-pay/pay.ts with `bankLine`).
 */
export async function payFromBank(caller: CommandCaller, invoiceId: string, input: { readonly version: number; readonly matchId: string; /** The bank paid it less these claims, to the cent. */ readonly lessClaims?: readonly string[] | undefined; readonly periodLockOverride?: PeriodLockOverride | undefined }, idempotencyKey?: string): Promise<{ invoice: DetailView }> {
  const { context } = await officeInvoice(caller, invoiceId, PAYABLES_PAY)
  const { result } = await command(caller, { name: 'payables.payFromBank', idempotencyKey, input: { invoiceId, ...input }, record: invoiceRecord(invoiceId, input.version) }, async (tools) => {
    const invoice = await invoiceInCommand(tools.tx, invoiceId)
    const read = async () => {
      const says = (await bankSaysOf(tools.tx, [invoice])).get(invoice.id)
      if (!says || says.matchId !== input.matchId) throw new RefusedError([{ code: 'BANK_LINE_CHANGED', ...inWords(`What the bank says of invoice ${invoice.number} changed meanwhile: look again.`, `Quello che la banca dice della fattura ${invoice.number} è cambiato proprio ora: guarda di nuovo.`) }])
      return says
    }
    // The other invoices of the transfer, then the credit notes of all of them; read again once they are held: a yes may have come meanwhile.
    const others = (await read()).together.map((other) => other.id)
    await lockSupplierInvoices(tools, others)
    for (const id of [invoiceId, ...others].sort()) await lockCredits(tools, id)
    const says = await read()
    // Another amount: right only when it is exactly less the claims this person says it is less.
    const lessClaims = [...new Set(input.lessClaims ?? [])].sort()
    await lockClaims(tools, lessClaims)
    const left = says.fits === null && says.together.length === 0 && lessClaims.length > 0 ? await leftOffBy(tools, invoice, says.amount) : []
    if (says.fits === null ? left.length === 0 || left.join() !== lessClaims.join() : lessClaims.length > 0) throw new RefusedError([{ code: 'BANK_AMOUNT', ...inWords(`The bank paid another amount than invoice ${invoice.number} asks: look at the two in Bank.`, `La banca ha pagato una somma diversa da quella della fattura ${invoice.number}: guarda le due in Banca.`) }])
    const line = await acceptMoneyOut(tools, context, says.matchId)
    await paidInCommand(tools, invoice, { ...paidWithLine(invoice, says), whole: says.whole, lessClaims, bankMoved: says.together.length === 0 ? says.amount : null, periodLockOverride: input.periodLockOverride }, says.lineId)
    // One transfer for several: the others are paid with it, those that can be.
    await payWithLines(tools, context, others, line, input.periodLockOverride)
    return { invoice: await detailInCommand(tools, invoiceId) }
  })
  return result
}

/** payables.differences.accept: a difference outside the tolerance accepted in words (the buyer's "yes, that was agreed"). */
export async function acceptDifference(caller: CommandCaller, invoiceId: string, matchId: string, input: { readonly version: number; readonly note: string }, idempotencyKey?: string): Promise<{ invoice: DetailView }> {
  const { context, invoice: seen } = await officeInvoice(caller, invoiceId, PAYABLES_DIFFERENCES_ACCEPT)
  const held = actionProblems({ number: seen.number, status: seen.status as InvoiceStatus, source: seen.source as InvoiceSource }).map
  if (held) throw new RefusedError([{ code: 'NOT_OPEN', message: held }])
  const { result } = await command(caller, { name: 'payables.acceptDifference', idempotencyKey, input: { invoiceId, matchId, ...input }, record: invoiceRecord(invoiceId, input.version) }, async (tools) => {
    const invoice = await invoiceInCommand(tools.tx, invoiceId)
    const match = isUuid(matchId) ? await tools.tx.supplierInvoiceMatch.findUnique({ where: { id: matchId }, select: { id: true, invoiceId: true, withinTolerance: true, acceptedAt: true, invoiceLineId: true } }) : null
    if (!match || match.invoiceId !== invoiceId) throw new NotFoundError('Match not found.')
    if (match.withinTolerance) throw new RefusedError([{ code: 'WITHIN_TOLERANCE', ...inWords('This line matches within the tolerance: there is nothing to accept.', 'Questa riga è entro la tolleranza: non c’è niente da accettare.') }])
    if (match.acceptedAt !== null) throw new RefusedError([{ code: 'ACCEPTED', ...inWords('This difference was accepted already.', 'Questa differenza è già accettata.') }])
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
  const { result } = await command(caller, { name: 'payables.sendToBuyer', idempotencyKey, input: { invoiceId, ...input }, record: invoiceRecord(invoiceId, input.version) }, async (tools) => {
    const { tx } = tools
    const invoice = await invoiceInCommand(tx, invoiceId)
    const lines = await readLines(tx, invoiceId)
    const outside = (await readMatches(tx, invoiceId)).filter((row) => !row.withinTolerance)
    if (outside.length === 0) throw new RefusedError([{ code: 'NO_DIFFERENCES', ...inWords('Every matched line is within the tolerance: there is nothing to send to the buyer.', 'Tutte le righe sono entro la tolleranza: non c’è niente da mandare a chi ha comprato.') }])
    const orderLines = await tx.purchaseOrderLine.findMany({ where: { id: { in: outside.map((row) => row.purchaseOrderLineId).filter((value): value is string => value !== null) } }, select: { id: true, seq: true, uom: true, purchaseOrder: { select: { id: true, number: true, sentById: true, createdById: true } } } })
    const subcontracts = await tx.subcontractOrder.findMany({ where: { id: { in: outside.map((row) => row.subcontractOrderId).filter((value): value is string => value !== null) } }, select: { id: true, number: true, issuedById: true, createdById: true } })
    const said = outside.map((row) => {
      const line = lines.find((entry) => entry.id === row.invoiceLineId)!
      const order = orderLines.find((entry) => entry.id === row.purchaseOrderLineId)
      const subcontract = subcontracts.find((entry) => entry.id === row.subcontractOrderId)
      const where = order ? `${order.purchaseOrder.number} line ${order.seq}` : subcontract ? subcontract.number : 'its order'
      const quantity = row.invoicedQuantity.equals(row.receivedQuantity) ? '' : `, invoiced ${row.invoicedQuantity.toString()} against ${order ? withUnit(row.receivedQuantity.toString(), order.uom, 'en') : `${row.receivedQuantity.toString()} pieces`} received and not billed yet`
      const price = row.invoicedUnitPrice.greaterThan(row.orderedUnitPrice) ? ', at a price above the order’s' : ''
      return `Line ${line.seq} (${line.description.slice(0, 80)}) on ${where}${quantity}${price}${row.acceptedAt ? ' (accepted)' : ''}.`
    })
    const candidates = [...new Set([...orderLines.map((entry) => entry.purchaseOrder.sentById ?? entry.purchaseOrder.createdById), ...subcontracts.map((entry) => entry.issuedById ?? entry.createdById)].filter((value): value is string => value !== null && value !== context.actorId))]
    const { thread } = await ensureThread(tools, { type: RECORD, id: invoiceId }, context.actorId)
    if (thread.status !== 'OPEN') throw new RefusedError([{ code: 'THREAD_CLOSED', ...inWords("The invoice's thread is closed; reopen it to send the differences.", 'La conversazione della fattura è chiusa: riaprila per mandare le differenze.') }])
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
