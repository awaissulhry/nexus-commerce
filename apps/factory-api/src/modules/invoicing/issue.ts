import { isSelfInvoiceDocType } from '@nexus/factory-domain/invoicing/self-invoices/self-invoices'
import { dayWords } from '@nexus/factory-domain/accounting/periods'
import { inWords, DomainError, InvalidStateError, NotFoundError, said, saidInOne } from '@nexus/factory-domain/core/errors'
import { type BusinessDate } from '@nexus/factory-domain/core/time'
import { issueStops, type IssueProblem } from '@nexus/factory-domain/invoicing/checks'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { seriesKindsFor, type InvoiceDocType } from '@nexus/factory-domain/invoicing/invoices'
import { INVOICES_ISSUE } from '@nexus/factory-domain/invoicing/permissions'
import type { NumberKind } from '@nexus/factory-domain/numbering/kinds'
import { formatNumber } from '@nexus/factory-domain/numbering/format'
import type { Prisma } from '@nexus/factory-db'
import { command, type CommandCaller, type CommandTools } from '../../core/command'
import { serverClock } from '../../core/time'
import { allocateNumber } from '../../platform/numbering/allocate'
// owr-ov-d1 (BLOCKS D54): the override kit — a blocked customer is a warning passed with a reason.
import { passChecks } from '../../platform/overrides/overrides'
import type { FilesRuntime } from '../../platform/files/service'
import { markMoney } from '@nexus/factory-domain/money/marked'
import { refundDueAfter } from '@nexus/factory-domain/invoicing/credit-note/credit-note'
import { hardLockOn, honourPeriodLocks, periodLockPreview, type DatedWrite } from '../accounting/period-guard'
import type { PeriodLockLine, PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { lockAll, lockMoney } from '../payments/locks'
import { lockInvoicing } from './from-shipment/locks'
import { ordersOfInvoices, settleOrders } from './from-shipment/settlement'
import { creditedInvoiceOf } from './from-shipment/store'
import { reviewIssue, type PartyFacts } from './facts'
import { makeInvoiceFiles } from './invoice-files'
import { invoiceDetail, officeInvoice, readInvoice, readLines, type InvoiceDetail, type InvoiceRow, type Reader } from './store'
import { storedSourceOf, termsJsonOf } from './terms'
// B-W2b-330 (SAL-181): a fee is invoiced once.
import { feesBilledTwice } from '../sales/price-waterfall/fee-invoicing'
// B-W2b-389: the euro rate an invoice in another currency keeps (the rates table).
import { invoiceRateOf, type InvoiceRate } from '../../platform/currency/service'
import { priceHoldsInvoice, refusePriceHolds } from '../sales/order-price/may-invoice'
// B-W2b-392: tax rules as data at the issue.
import { taxDutiesAtIssue } from './tax-codes/apply'
// B-W2b-396: a change fee or a sample round's charge invoiced once; a fee credited against the bulk order when its credit note is issued.
import { chargesBilledTwice, feeCreditsAtIssue } from './from-shipment/fees'
// B-W2b-401: a debit note's and a self-invoice's switch under its lock; the self-invoice issued with its invoice.
import { depthAtIssue, selfInvoiceAtIssue } from './self-invoices/hooks'
import { lookAtIssue } from './paper-facts'
import { paperAtIssue } from './paper-kept'
import { companyDay } from '../../core/zones'

/**
 * Issuing an invoice (B-W1-28 invoice core; A2 SCR-081 "Check and issue"; FIN-057, FIN-061, FIN-085; DPR 633/1972
 * art. 21 c.2: numbers in sequence, without a gap, never twice). Three steps, the first one atomic:
 *
 *   (a) the ISSUE command, on the Invoice (its version bump locks its row): the locks of the DDTs its lines bill
 *       (B-W1-51, from-shipment/locks.ts), the money locks of what it is about (a TD02's deposit request, a TD04's
 *       credited invoice, the TD02s it deducts; payments/locks.ts), the checks before issue
 *       again under them, the number (allocateNumber: the series row locked; a rollback consumes no number), then the
 *       number fields, the seller and buyer as issued (with the VIES proof), the party key and invoice.issued, in one
 *       transaction. The …_money_guards triggers check it all again for every login.
 *   (b) outside any transaction: the FatturaPA XML (it needs the number) and the PDF courtesy copy, put in the store;
 *   (c) the ATTACH command: the two StoredFile rows (FISCAL_ARCHIVE) and xmlFileId/pdfFileId (invoice-files.ts).
 * When (b) or (c) fails the invoice stays ISSUED with its files pending (the answer says so): POST …/files makes them,
 * and the worker's invoicing.files handler does on invoice.issued. Nothing can be sent to SDI without the XML (B-W1-50;
 * the database refuses it too).
 */

/** The series kind that numbers this type for the company: the first kind it has an ACTIVE series of. */
export async function seriesKindFor(db: Reader, companyId: string, docType: InvoiceDocType): Promise<NumberKind | null> {
  for (const kind of seriesKindsFor(docType)) {
    if (await db.numberSeries.findFirst({ where: { companyId, kind, status: 'ACTIVE' }, select: { id: true } })) return kind
  }
  return null
}

const noSeries = (docType: InvoiceDocType): IssueProblem => ({
  code: 'SERIES',
  path: 'numbering',
  ...inWords(`This company has no active ${docType === 'TD02' ? 'deposit invoice or invoice' : docType === 'TD04' ? 'credit note or invoice' : 'invoice'} number series: an admin sets it up under numbering.`, docType === 'TD04' ? 'Questa società non ha ancora i numeri per le note di credito: li mette chi gestisce Sistema, in Numerazione.' : docType === 'TD02' ? 'Questa società non ha ancora i numeri per le fatture di acconto: li mette chi gestisce Sistema, in Numerazione.' : 'Questa società non ha ancora i numeri per le fatture: li mette chi gestisce Sistema, in Numerazione.'),
})

/** A 409 that lists every problem (A2 SCR-081: each check with where to fix it). */
export function refusal(problems: readonly IssueProblem[]): DomainError {
  const first = problems[0]!
  return new DomainError('conflict', problems.length === 1 ? first.message : saidInOne([said(`This invoice cannot be issued yet: ${problems.length} things to fix.`, `Questa fattura non può ancora partire: ci sono ${problems.length} cose da correggere.`), first.message]), problems.map((problem) => ({ path: problem.path, message: problem.message, ...(problem.said ? { words: problem.said } : {}) })))
}

/** B-W2b-389: the missing rate of an invoice in another currency, as an issue problem (none in euro, none when a rate is kept; a company outside Italy keeps one when there is one). */
const rateProblems = (rate: InvoiceRate | null, review: { readonly party: PartyFacts | null }): IssueProblem[] => (rate && !rate.ok && !review.party?.abroad ? [{ code: rate.code, path: rate.path, message: rate.message }] : [])

const yearOf = (date: BusinessDate): number => Number.parseInt(date.slice(0, 4), 10)
const dateValue = (date: BusinessDate): Date => new Date(`${date}T00:00:00.000Z`)

/**
 * The days an issue writes into: today; and for our own document about a supplier's bill (TD16 to TD19) the day that bill came, because its VAT
 * stands in the registers of that month. A month closed for good stays closed: the accountant decides where such a document goes.
 */
async function issueWrites(db: Reader, invoice: Pick<InvoiceRow, 'id' | 'companyId' | 'docType'>, today: BusinessDate): Promise<DatedWrite[]> {
  const base = { companyId: invoice.companyId, path: 'issueDate', record: { type: 'Invoice', id: invoice.id } }
  const writes: DatedWrite[] = [{ ...base, day: today, refused: `the invoice is not issued today (${dayWords(today)})` }]
  if (!isSelfInvoiceDocType(invoice.docType)) return writes
  const own = await db.selfInvoice.findFirst({ where: { invoiceId: invoice.id, status: 'PENDING' }, select: { supplierInvoice: { select: { number: true, receivedOn: true } } } })
  const bill = own?.supplierInvoice
  const came = bill ? (bill.receivedOn.toISOString().slice(0, 10) as BusinessDate) : null
  return bill && came && came !== today ? [...writes, { ...base, day: came, refused: `the document about the bill ${bill.number} that came on ${dayWords(came)} is not issued: its VAT belongs to that month, and your accountant decides` }] : writes
}

/**
 * Inside a command that holds the invoice's row (a version bump, or a draft it made): issues it, dated today in
 * Europe/Rome. Refuses (409) what the checks refuse, with every problem.
 */
export async function issueInCommand(tools: CommandTools, invoiceId: string, periodLockOverride?: PeriodLockOverride, override?: OverrideInput): Promise<{ invoiceId: string; number: string; issueDate: BusinessDate }> {
  const { tx, context, now } = tools
  const invoice = await readInvoice(tx, invoiceId)
  if (!invoice) throw new NotFoundError('Invoice not found.')
  if (invoice.status !== 'DRAFT') throw new InvalidStateError(`The invoice is ${invoice.status} already, number ${invoice.number}.`, `La fattura è già fatta, con il numero ${invoice.number}.`)
  // The lines of a draft cannot change under its row's lock. The DDTs they bill first (B-W1-51: what other invoices bill
  // of them is read under these), then the money locks in the triggers' order (target, then the series): the sums below
  // are read under them.
  const lines = await readLines(tx, invoice.id)
  await lockInvoicing(tx, context, 'ddt', lines.flatMap((line) => (line.ddtId ? [line.ddtId] : [])))
  // B-W2b-330 (SAL-181): the fees it bills (their locks after the DDTs'): one another issued invoice bills is refused.
  const feeProblems = invoice.docType === 'TD01' || invoice.docType === 'TD24' ? [...(await feesBilledTwice(tx, context, invoice.id, lines)), ...(await chargesBilledTwice(tx, context, invoice, lines))] : []
  if (invoice.docType === 'TD02' && invoice.depositRequestId) await lockMoney(tx, context, 'deposit', invoice.depositRequestId)
  if (invoice.docType === 'TD04' && invoice.creditOfId) await lockMoney(tx, context, 'invoice', invoice.creditOfId)
  await lockAll(tx, context, 'invoice', lines.flatMap((line) => (line.depositInvoiceId ? [line.depositInvoiceId] : [])))

  // The company stays where it is until this is done: a change of its country waits, and then counts this invoice.
  await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${invoice.companyId}::uuid FOR SHARE`
  const date = await companyDay(tx, invoice.companyId, now)
  const review = await reviewIssue(tx, invoice, lines, date, now)
  const kind = await seriesKindFor(tx, invoice.companyId, invoice.docType)
  // B-W2a-F1: today inside a HARD period lock of the company is a problem of the issue (409 in words, no number taken),
  // before the database's Invoice_period_lock refuses it.
  const writes = await issueWrites(tx, invoice, date)
  const locked = await hardLockOn(tx, context, writes)
  // B-W2b-389: an invoice in another currency keeps its rate, the rate's day and its total in euro, or waits for a rate.
  const rate = await invoiceRateOf(tx, invoice, date)
  const problems = [...review.problems, ...feeProblems, ...(kind === null ? [noSeries(invoice.docType)] : []), ...(locked ? [{ code: 'PERIOD_LOCKED', path: 'issueDate', message: locked.words }] : []), ...rateProblems(rate, review)]
  // owr-ov-d1 (BLOCKS D54): a blocked customer is a warning (409 override/PARTY_BLOCKED until the person says why); every other
  // problem stops the issue as before, with the warnings listed too.
  const split = issueStops(problems)
  if (split.stops.length > 0 || kind === null || !review.seller || !review.billTo) throw refusal(problems)
  // A draft made before the customer called the price too high waits too (sales/order-price may-invoice); a credit note never does.
  if (invoice.docType === 'TD01' || invoice.docType === 'TD24') refusePriceHolds(await priceHoldsInvoice(tx, lines.flatMap((line) => (line.kind === 'GOODS' && line.salesOrderLineId ? [line.salesOrderLineId] : [])), now))
  await passChecks(tools, split.warnings, override)
  // B-W2a-F8: today inside a SOFT period lock needs the override reason (409 period/SOFT_LOCKED without it; audited with it).
  await honourPeriodLocks(tools, writes, periodLockOverride)
  // B-W2b-392: the tax rules again under the company's switches (FOR SHARE), the declaration of intent used, the stamp duty quarter.
  await taxDutiesAtIssue(tools, invoice, lines, date)
  // B-W2b-401: a debit note or a self-invoice waits for the company's switch (GATE-ACCOUNTANT), read again under its lock.
  await depthAtIssue(tools, invoice)

  // B-W1-51: a credit note on what is paid leaves a refund due (W2b), recorded on the audit row and by invoice.refund_due.
  const credited = invoice.docType === 'TD04' && invoice.creditOfId ? await creditedInvoiceOf(tx, invoice.creditOfId, invoice.id) : null
  const refundDue = credited ? refundDueAfter(credited, invoice.grossTotal) : 0
  const number = await allocateNumber(tools, { companyId: invoice.companyId, kind }, { type: 'Invoice', id: invoice.id, date })
  // B-W2a-54: library terms count from the invoice's date: made again for the day it is issued (terms.ts).
  const source = storedSourceOf(invoice.paymentTerms)
  const terms = source?.kind === 'TERMS' ? await termsJsonOf(tx, invoice.companyId, source, invoice.grossTotal, number.documentDate) : null
  // The look of its paper is kept with it: its own when the draft has one, else its customer's or everybody's of this moment.
  const documentLookId = await lookAtIssue(tx, invoice)
  // And what it says that no other column keeps (the company as it prints itself, its logo, the account): a paper made later is the same.
  const paperKept = await paperAtIssue(tx, invoice, lines, { billTo: review.billTo, paymentTerms: terms ?? invoice.paymentTerms })
  await tx.invoice.update({
    where: { id: invoice.id },
    data: {
      status: 'ISSUED',
      numberSeriesId: number.seriesId,
      number: number.formatted,
      year: yearOf(number.documentDate),
      issueDate: dateValue(number.documentDate),
      issuedAt: now,
      issuedById: context.audience === 'office' ? context.actorId : null,
      seller: review.seller as unknown as Prisma.InputJsonValue,
      billTo: review.billTo as unknown as Prisma.InputJsonValue,
      partyId: invoice.buyerPartyId,
      documentLookId,
      paperKept,
      ...(terms === null ? {} : { paymentTerms: terms }),
      // B-W2b-389: the rate trio of an invoice in another currency (all three; none in euro).
      ...(rate?.ok ? { exchangeRate: rate.exchangeRate, rateDate: dateValue(rate.rateDate), totalEur: rate.totalEur } : {}),
    },
    select: { id: true },
  })
  tools.audit({
    action: 'invoices.issue',
    recordType: 'Invoice',
    recordId: invoice.id,
    companyId: invoice.companyId,
    before: { status: 'DRAFT' },
    after: {
      status: 'ISSUED',
      docType: invoice.docType,
      number: number.formatted,
      issueDate: number.documentDate,
      series: `${kind}/${number.code}`,
      viesCheckId: review.party?.viesProof?.checkId ?? null,
      documentLookId,
      ...(credited ? { creditOfId: credited.id, refundDue: markMoney('price', refundDue) } : {}),
    },
  })
  tools.emit({
    type: 'invoice.issued',
    subject: invoice.id,
    companyId: invoice.companyId,
    payload: { invoiceId: invoice.id, docType: invoice.docType, number: number.formatted, issueDate: number.documentDate, partyId: invoice.buyerPartyId, depositRequestId: invoice.depositRequestId },
  })
  // B-W2b-401 (FIN-095): the self-invoice that names it is issued with it.
  await selfInvoiceAtIssue(tools, invoice)
  if (credited && refundDue > 0) tools.emit({ type: 'invoice.refund_due', subject: invoice.id, companyId: invoice.companyId, payload: { invoiceId: invoice.id, creditOfId: credited.id, partyId: invoice.buyerPartyId } })
  // B-W2b-396 (VI1:02): a credit note of fees named against a bulk order gives their credit now.
  await feeCreditsAtIssue(tools, invoice, lines)
  // B-W1-51: the orders it is about (a new invoice or a credit note unsettles a settled one), announced at the end.
  await settleOrders(tools, await ordersOfInvoices(tx, [invoice.id]))
  return { invoiceId: invoice.id, number: number.formatted, issueDate: number.documentDate }
}

/**
 * The checks before issue now, and the number the series would give next (a preview: the number is taken at issue).
 * B-W2b-22: the month lock over today too, by the issue's own rule — HARD is a PERIOD_LOCKED problem (as at issue); SOFT is
 * the lock line only (`periodLock.needsReason`: the issue goes in with `periodLockOverride.reason`).
 */
export async function issueChecks(caller: CommandCaller, invoiceId: string): Promise<DraftChecks> {
  const invoice = await officeInvoice(caller, invoiceId)
  if (invoice.status !== 'DRAFT') throw new InvalidStateError(`The invoice is ${invoice.status}, number ${invoice.number}: it is issued.`, `La fattura è già fatta, con il numero ${invoice.number}.`)
  return caller.withClient((client) => draftChecks(client, invoice))
}

export interface DraftChecks {
  readonly ready: boolean
  readonly problems: IssueProblem[]
  readonly numberPreview: string | null
  readonly issueDate: string
  readonly periodLock: PeriodLockLine | null
}

/** The same, for a draft read already: on the client, or inside a command (a press checks the draft it just made). */
export async function draftChecks(db: Reader, invoice: InvoiceRow): Promise<DraftChecks> {
  const now = serverClock.now()
  const date = await companyDay(db, invoice.companyId, now)
  const lines = await readLines(db, invoice.id)
  const review = await reviewIssue(db, invoice, lines, date, now)
  const kind = await seriesKindFor(db, invoice.companyId, invoice.docType)
  const locks: PeriodLockLine[] = []
  for (const write of await issueWrites(db, invoice, date)) {
    const lock = await periodLockPreview(db, write)
    if (lock) locks.push(lock)
  }
  const periodLock = locks.find((lock) => lock.level === 'HARD') ?? locks[0] ?? null
  const problems = [...review.problems, ...(kind === null ? [noSeries(invoice.docType)] : []), ...(periodLock?.level === 'HARD' ? [{ code: 'PERIOD_LOCKED', path: 'issueDate', message: periodLock.words }] : []), ...rateProblems(await invoiceRateOf(db, invoice, date), review)]
  // owr-ov-d1 (BLOCKS D54): ready when only warnings are left (a blocked customer: the issue asks why, "Do it anyway…").
  return { ready: issueStops(problems).stops.length === 0, problems, numberPreview: kind ? await numberPreview(db, invoice.companyId, kind, date) : null, issueDate: date, periodLock }
}

/** The next number of the company's series of a kind for the year of `date`, read without a lock (a preview). */
export async function numberPreview(db: Reader, companyId: string, kind: NumberKind, date: BusinessDate): Promise<string | null> {
  const rows = await db.numberSeries.findMany({ where: { companyId, kind, status: 'ACTIVE' }, select: { scopeKey: true, nextValue: true, pattern: true, reset: true }, orderBy: { scopeKey: 'desc' } })
  const year = date.slice(0, 4)
  const row = rows.find((series) => series.reset === 'NEVER' || series.scopeKey === year) ?? rows[0]
  if (!row) return null
  const value = row.reset === 'YEARLY' && row.scopeKey !== year ? 1 : row.nextValue
  return formatNumber(row.pattern, { value, year: yearOf(date) })
}

export interface IssueAnswer {
  readonly invoice: InvoiceDetail
  /** The XML or the PDF is not stored yet: the worker makes them (or POST /invoicing/invoices/:id/files). */
  readonly filesPending: boolean
  readonly filesProblem: string | null
}

/** After an issue: makes the files (b + c); a failure leaves them pending and says why, the issue stands. */
export async function filesAfterIssue(files: FilesRuntime, caller: CommandCaller, invoiceId: string): Promise<{ filesPending: boolean; filesProblem: string | null }> {
  try {
    await makeInvoiceFiles(files, caller, invoiceId)
    return { filesPending: false, filesProblem: null }
  } catch (error) {
    const message = error instanceof DomainError ? error.message : 'The files could not be made now.'
    return { filesPending: true, filesProblem: `The invoice is issued; its papers are not stored yet (${message}) The system makes them shortly, or use "Make the files".` }
  }
}

/**
 * invoices.issue (step-up): issues a draft (a), then makes its files (b, c). The checks run first, without a lock, for
 * a quick 409 with every problem; the command runs them again under its locks.
 */
export async function issueInvoice(files: FilesRuntime, caller: CommandCaller, invoiceId: string, body: { version?: number | undefined; periodLockOverride?: PeriodLockOverride | undefined; /* owr-ov-d1 (BLOCKS D54) */ override?: OverrideInput | undefined }, idempotencyKey: string | undefined, stepUp: () => void): Promise<IssueAnswer> {
  const invoice = await officeInvoice(caller, invoiceId, INVOICES_ISSUE)
  stepUp()
  if (invoice.status === 'DRAFT') {
    const now = serverClock.now()
    const review = await caller.withClient(async (client) => {
      const date = await companyDay(client, invoice.companyId, now)
      const lines = await readLines(client, invoice.id)
      const checked = await reviewIssue(client, invoice, lines, date, now)
      const kind = await seriesKindFor(client, invoice.companyId, invoice.docType)
      return [...checked.problems, ...(kind === null ? [noSeries(invoice.docType)] : []), ...rateProblems(await invoiceRateOf(client, invoice, date), checked)]
    })
    // owr-ov-d1 (BLOCKS D54): the stops answer at once; a warning (a blocked customer) is the command's (passChecks).
    if (issueStops(review).stops.length > 0) throw refusal(review)
  }
  await command(caller, { name: 'invoices.issue', idempotencyKey, input: { invoiceId, ...body }, record: { type: 'Invoice', id: invoice.id, ...(body.version === undefined ? {} : { expectedVersion: body.version }) } }, (tools) => issueInCommand(tools, invoice.id, body.periodLockOverride, body.override))
  const outcome = await filesAfterIssue(files, caller, invoice.id)
  const detail = await caller.withClient(async (client) => invoiceDetail(client, (await readInvoice(client, invoice.id))!))
  return { invoice: detail, ...outcome }
}

