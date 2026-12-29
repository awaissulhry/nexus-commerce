import { countedPrices, linesAsCounted, orderAsCounted } from '../order-price/counted'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { DomainError, ForbiddenError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { type BusinessDate } from '@nexus/factory-domain/core/time'
import { asMoney, markMoney } from '@nexus/factory-domain/money/marked'
import { neverBilledPartsOf, orderMoneyPartsOf, shareOf } from '@nexus/factory-domain/sales/orders/later-columns'
import { coverageOf, isInvoiceStep } from '@nexus/factory-domain/sales/orders/money-plan'
import { PORTAL_PAYMENTS_NOTIFY } from '@nexus/factory-domain/sales/portal-orders/permissions'
import { orderTransferReference, PAID_WORDS } from '@nexus/factory-domain/payments/online/paid-notices'
import { companyBankDetails, transferReferencesOf } from '../deposits/deposits'
import { addsUpOf, MONEY_WORDS, noticeProblem, REST_STEP_ID, stepStateOf, type AddsUpKey, type NoticeRefusal, type PlanState, type PlanStepKind } from '@nexus/factory-domain/sales/portal-orders/money'
import { partnerLocaleOf } from '@nexus/factory-domain/threads/partner/rules'
import { appClock, commandOn } from '../../../platform/portal/tasks/clock'
import { paidOnDeposits } from '../../payments/paid-on-deposit'
import { orderMoneyFactsOf } from '../orders/later-columns'
import { paymentTermsOf } from '../../invoicing/facts'
import { lockPaidNotices } from '../../payments/online/paid-notices'
import { orderPrivacy } from '../../brand-privacy/portal' // N22 (session 6)
import { transportToCome, type TransportToCome } from '../orders/transport'
import { partnerOrder, portalReader, type PortalReader } from './access'
import { dayOrNull, readDeposits, type PortalOrderRow } from './store'
import { companyDay } from '../../../core/zones'

/**
 * The customer's Money tab of its order (owb- order workflow, S1 po2.2; design § 5m; the S1 Shape "MONEY"):
 *
 *   GET  /portal/sales-orders/:orderId/money             totals (order, invoiced, paid, still to pay), how it adds up, the payment plan
 *                                                         (its milestones, else its deposit requests, and the rest) with each step's
 *                                                         state and what was paid on it, the invoices and credit notes of the order
 *                                                         (the customer's own fiscal documents: numbers shown), its "I paid" notices
 *   POST /portal/sales-orders/:orderId/payment-notices   "I paid: tell the factory…" — a notice on the base's PaymentNotice (OPEN):
 *                                                         it changes NOTHING owed; the office records the payment or dismisses it
 *
 * Money only with the price grain (403 without: the Designer and the Viewer never — owb-b7: both read the orders, neither a price). Every figure
 * is the office's ONE rule (orderMoneyFactsOf + orderMoneyPartsOf, as the order record's `stillToPay`): never a second money rule.
 * The partner read finds the order first (another customer's: 404); the money rows the partner role cannot read (milestones, credit
 * notes' sums) are read in the tenant's scope for this one order only. No cost, no margin, no office person, no office series.
 */

type Locale = 'it' | 'en'
const said = (key: NoticeRefusal, locale: Locale): string => MONEY_WORDS[key][locale]

interface PlanStep {
  readonly id: string
  readonly kind: PlanStepKind
  readonly percent: number | null
  readonly amount: number
  readonly due: BusinessDate | null
  readonly state: PlanState
  readonly paid: number
  /** What a notice on it names. */
  readonly source: { readonly depositRequestId: string | null; readonly milestoneId: string | null }
}

interface MoneyFacts {
  readonly currency: string
  readonly totals: { readonly order: number; readonly invoiced: number; readonly paid: number; readonly stillToPay: number }
  /** The order total is without VAT, or not yet with all of it: VAT is added later. */
  readonly vatLater: boolean
  /** The transport no invoice asks yet (sales/orders/transport). */
  readonly transport: TransportToCome | null
  /** owb-po-lms1: how many payments were recorded on the order (its invoices and deposit requests; a reversed one not). */
  readonly payments: number
  readonly addsUp: { readonly key: AddsUpKey; readonly amount: number }[]
  readonly plan: PlanStep[]
  readonly invoices: { readonly id: string; readonly kind: 'INVOICE' | 'DEPOSIT_INVOICE' | 'CREDIT_NOTE'; readonly number: string; readonly date: string; readonly amount: number; readonly open: number; readonly documentId: string | null }[]
}

const day = (value: Date | null): BusinessDate | null => (value === null ? null : dayOrNull(value))
/** A share percentage as the answer shows it (a Decimal(7,4) as a number with at most 2 decimals; never a money figure). */
const percentOf = (value: { toFixed(digits: number): string } | null): number | null => (value === null ? null : Number(value.toFixed(2)))

/** The order's money, read once (see the module's head): the ONE rule's parts, the plan, the documents. */
async function moneyFactsOf(request: FastifyRequest, reader: PortalReader, found: PortalOrderRow, today: BusinessDate): Promise<MoneyFacts> {
  // At the prices the customer knows, while our own second person has not said yes to a new one.
  const counted = (await reader.inTenant((client) => countedPrices(client, [found.id]))).get(found.id) ?? null
  const order = orderAsCounted(found, counted)
  const deposits = await request.withClient((client) => readDeposits(client, order.id))
  const read = await reader.inTenant(async (client) => {
    const lines = linesAsCounted(await client.salesOrderLine.findMany({ where: { orderId: order.id }, select: { id: true, orderId: true, kind: true, quantity: true, closedShortQuantity: true, feeCreditedAt: true, netAmount: true, vatAmount: true } }), counted)
    const facts = await orderMoneyFactsOf(client, [order.id], lines)
    const orderFacts = facts.factsOf({ id: order.id, grossAmount: order.grossAmount })
    const parts = orderMoneyPartsOf({ ...orderFacts, ...(order.status === 'CANCELLED' ? { status: 'CANCELLED' as const } : {}) })
    // Next round (Q1 = A, the words are the number): the credited charges' part of what is never billed, by the same rule on the same lines.
    const neverBilledFees = neverBilledPartsOf(orderFacts.lines).fees
    const shares = facts.invoicesOf(order.id)
    const ids = shares.map((share) => share.id)
    const invoices = ids.length > 0 ? await client.invoice.findMany({ where: { id: { in: ids } }, select: { id: true, number: true, issueDate: true, grossTotal: true, pdfFileId: true, paymentTerms: true }, orderBy: [{ issueDate: 'asc' }, { id: 'asc' }] }) : []
    const ordersOn = await ordersOnInvoices(client, order.partyId, ids)
    const milestones = await client.salesOrderMilestone.findMany({ where: { orderId: order.id, status: { in: ['OPEN', 'PAID'] } }, select: { id: true, seq: true, kind: true, sharePct: true, amount: true, dueDate: true, depositRequestId: true, status: true }, orderBy: { seq: 'asc' } })
    const requestIds = [...new Set([...deposits.map((row) => row.id), ...milestones.flatMap((row) => (row.depositRequestId ? [row.depositRequestId] : []))])]
    // PR-22 (video helper 12-21): the order's ISSUED deposit invoices (TD02 on its deposit requests; a draft is never the customer's) — the
    // Files tab lists them under Invoices, so Money's "Invoices & credit notes" never says "No invoice yet" beside one. Not goods: the ONE
    // rule's Invoiced stays the goods' bills.
    const depositInvoices = requestIds.length > 0 ? await client.invoice.findMany({ where: { docType: 'TD02', status: { not: 'DRAFT' }, depositRequestId: { in: requestIds } }, select: { id: true, number: true, issueDate: true, grossTotal: true, pdfFileId: true, depositRequestId: true }, orderBy: [{ issueDate: 'asc' }, { id: 'asc' }] }) : []
    // FR-13 (fix round 2026-12-21, R2 #9): the credit notes of this order's goods invoices AND of its deposit invoices (as the office's
    // settlement reads them) — only documents of this order are credited here, so another order's credit note never shows.
    const credited = [...ids, ...depositInvoices.map((row) => row.id)]
    const credits = credited.length > 0 ? await client.invoice.findMany({ where: { docType: 'TD04', status: { not: 'DRAFT' }, creditOfId: { in: credited } }, select: { id: true, number: true, issueDate: true, grossTotal: true, pdfFileId: true, creditOfId: true }, orderBy: [{ issueDate: 'asc' }, { id: 'asc' }] }) : []
    // owb-po-lms1: the recorded payments placed on its invoices or deposit requests (a reversed placing and its reversal: none).
    const placings = ids.length + requestIds.length > 0 ? await client.paymentAllocation.findMany({ where: { OR: [...(ids.length > 0 ? [{ invoiceId: { in: ids } }] : []), ...(requestIds.length > 0 ? [{ depositRequestId: { in: requestIds } }] : [])] }, select: { id: true, paymentId: true, reversalOfId: true } }) : []
    const reversed = new Set(placings.flatMap((row) => (row.reversalOfId ? [row.reversalOfId] : [])))
    const payments = new Set(placings.filter((row) => row.reversalOfId === null && !reversed.has(row.id)).map((row) => row.paymentId)).size
    // owr-s1-money: what the goods' invoices paid (less refunds, plus written off) — the office's ONE rule for the on-invoice steps (schedule.ts).
    const goodsMoney = facts.goodsMoneyOf(order.id, parts)
    return { vat: facts.vatOf(order.id), charged: facts.chargedOf(order.id), transport: await transportToCome(client, order), lines, parts, neverBilledFees, shares, invoices, ordersOn, depositInvoices, credits, milestones, payments, goodsMoney, placed: await paidOnDeposits(client, requestIds) }
  })
  const { parts } = read
  const goods = read.lines.filter((line) => line.kind !== 'FEE')
  const fees = read.lines.filter((line) => line.kind === 'FEE')
  const sum = <T>(rows: readonly T[], value: (row: T) => number) => rows.reduce((total, row) => total + value(row), 0)
  // owr-s1-money (P rec.js:620-630 payPlan: the rest "on the invoice" is asked once the goods are invoiced): an ON_DELIVERY / ON_INVOICE
  // step is ASKED from the order's first goods invoice on — due now, LATE after its day (its own, else that invoice's terms' first
  // instalment day, as Finance's open items); what the goods' invoices paid is given out to those steps in seq order (money-plan coverageOf,
  // the office's ONE rule: the order's schedule and To collect read the same).
  const firstInvoice = read.invoices[0] ?? null
  const coverage = coverageOf(
    read.milestones.map((row) => ({ id: row.id, seq: row.seq, kind: row.kind, status: row.status, amount: row.amount, dueDate: day(row.dueDate), paidSoFar: null })),
    read.goodsMoney,
  )
  const steps: PlanStep[] =
    read.milestones.length > 0
      ? read.milestones.map((row) => {
          const onGoods = isInvoiceStep(row.kind)
          const asked = onGoods && firstInvoice !== null
          const paid = row.status === 'PAID' ? row.amount : onGoods ? (coverage.get(row.id) ?? 0) : Math.min(row.amount, row.depositRequestId ? (read.placed.get(row.depositRequestId) ?? 0) : 0)
          const kind: PlanStepKind = row.kind === 'DEPOSIT' ? 'DEPOSIT' : 'MILESTONE'
          const due = day(row.dueDate) ?? (asked && firstInvoice !== null ? invoiceDueOf(firstInvoice) : null)
          return { id: row.id, kind, percent: percentOf(row.sharePct), amount: row.amount, due, paid, state: stepStateOf({ amount: row.amount, paid, due, settled: row.status === 'PAID', dueWithoutDay: kind === 'DEPOSIT' || asked, asked }, today), source: { depositRequestId: row.depositRequestId, milestoneId: row.id } }
        })
      : deposits
          .filter((row) => row.status === 'OPEN' || row.status === 'PAID')
          .map((row) => {
            const paid = row.status === 'PAID' ? row.amount : Math.min(row.amount, read.placed.get(row.id) ?? 0)
            const due = day(row.dueDate)
            return { id: row.id, kind: 'DEPOSIT' as const, percent: null, amount: row.amount, due, paid, state: stepStateOf({ amount: row.amount, paid, due, settled: row.status === 'PAID', dueWithoutDay: true }, today), source: { depositRequestId: row.id, milestoneId: null } }
          })
  // The rest: what the steps do not cover of what is owed (the order less what is never billed and credited), and what was paid on it.
  // An order without tax details: its own total is net, its invoices add the VAT.
  // What the invoices ask beside its lines (transport, a change's fee) is owed too.
  const orderTotal = order.grossAmount + read.vat.invoiced + read.charged.gross
  const owed = Math.max(0, orderTotal - parts.neverBilled - parts.credited)
  const restAmount = Math.max(0, owed - sum(steps, (step) => step.amount))
  const restPaid = Math.min(restAmount, Math.max(0, parts.paid - sum(steps, (step) => step.paid)))
  // It is asked by the invoices still open, from the first of their days (one without a day asks now): the same day the customer reads on
  // the invoice itself. What no invoice asks yet is due with the next one, also when an earlier one was paid.
  const shareById = new Map(read.shares.map((share) => [share.id, share]))
  const openOf = (row: { readonly id: string; readonly grossTotal: number }): number => {
    const share = shareById.get(row.id)
    return share ? Math.max(0, row.grossTotal - share.placedInAll - share.creditedGross - (share.writtenOff ?? 0)) : 0
  }
  const asking = read.invoices.filter((row) => openOf(row) > 0).map(invoiceDueOf)
  const restDue = asking.includes(null) ? null : ((asking as BusinessDate[]).sort()[0] ?? null)
  const restState: PlanState =
    asking.length > 0 ? stepStateOf({ amount: restAmount, paid: restPaid, due: restDue, settled: false, dueWithoutDay: true, asked: true }, today) : restPaid >= restAmount ? 'PAID' : 'LATER'
  const plan = restAmount > 0 ? [...steps, { id: REST_STEP_ID, kind: 'REST' as const, percent: null, amount: restAmount, due: restDue, paid: restPaid, state: restState, source: { depositRequestId: null, milestoneId: null } }] : steps
  return {
    currency: order.currency,
    vatLater: read.vat.later,
    transport: read.transport,
    totals: { order: orderTotal, invoiced: sum(read.shares, (share) => shareOf(share.grossTotal, share.part, share.whole)), paid: parts.paid, stillToPay: parts.balance },
    payments: read.payments,
    // Next round 2026-12-18 (A4): + the pieces closed short (never billed), the write-offs and what was paid too much — the ONE rule's
    // parts (domain addsUpOf), so the sum comes to still to pay (it said total − credit notes − paid, and did not add up).
    addsUp: addsUpOf({
      lines: sum(goods, (line) => line.netAmount),
      charges: sum(fees, (line) => line.netAmount) + read.charged.net,
      vat: sum(read.lines, (line) => line.vatAmount) + read.vat.invoiced + read.charged.gross - read.charged.net,
      orderTotal,
      neverBilled: parts.neverBilled,
      neverBilledFees: read.neverBilledFees, // next round Q1 = A: "Cancelled charges", its own row
      credited: parts.credited,
      paid: parts.paid,
      writtenOff: parts.writtenOff,
    }),
    plan,
    invoices: [
      // PR-22: a deposit invoice is paid through its deposit request — open is what that request still waits for. FR-13 (R2 #9): less what
      // its own credit notes took off (as a goods invoice's open is less its creditedGross).
      ...read.depositInvoices.map((row) => {
        const credited = sum(read.credits.filter((credit) => credit.creditOfId === row.id), (credit) => credit.grossTotal)
        const paid = row.depositRequestId ? (read.placed.get(row.depositRequestId) ?? 0) : 0
        return { id: row.id, kind: 'DEPOSIT_INVOICE' as const, number: row.number ?? '', date: day(row.issueDate) ?? '', amount: row.grossTotal, open: Math.max(0, row.grossTotal - paid - credited), documentId: row.pdfFileId }
      }),
      ...read.invoices.map((row) => ({ id: row.id, kind: 'INVOICE' as const, number: row.number ?? '', date: day(row.issueDate) ?? '', amount: row.grossTotal, open: openOf(row), documentId: row.pdfFileId, orders: Math.max(1, read.ordersOn.get(row.id) ?? 1) })),
      ...read.credits.map((row) => ({ id: row.id, kind: 'CREDIT_NOTE' as const, number: row.number ?? '', date: day(row.issueDate) ?? '', amount: row.grossTotal, open: 0, documentId: row.pdfFileId })),
    ],
  }
}

/** How many of the party's own orders each invoice bills: one bill for two orders shows its whole sum on both, so the page says it. */
async function ordersOnInvoices(client: Parameters<typeof transportToCome>[0], partyId: string, invoiceIds: readonly string[]): Promise<Map<string, number>> {
  if (invoiceIds.length === 0) return new Map()
  const billed = await client.invoiceLine.findMany({ where: { invoiceId: { in: [...invoiceIds] }, salesOrderLineId: { not: null } }, select: { invoiceId: true, salesOrderLineId: true } })
  const lines = await client.salesOrderLine.findMany({ where: { id: { in: [...new Set(billed.flatMap((row) => (row.salesOrderLineId ? [row.salesOrderLineId] : [])))] }, order: { partyId } }, select: { id: true, orderId: true } })
  const orderOf = new Map(lines.map((line) => [line.id, line.orderId]))
  const on = new Map<string, Set<string>>()
  for (const row of billed) {
    const orderId = row.salesOrderLineId ? orderOf.get(row.salesOrderLineId) : undefined
    if (orderId) on.set(row.invoiceId, (on.get(row.invoiceId) ?? new Set()).add(orderId))
  }
  return new Map([...on].map(([id, orders]) => [id, orders.size]))
}

/** owr-s1-money: an invoice's due day as Finance's open items read it (payments/open-items.ts): its terms' first instalment with a day. */
function invoiceDueOf(invoice: { readonly paymentTerms: unknown }): BusinessDate | null {
  const due = paymentTermsOf(invoice.paymentTerms)?.installments.find((installment) => typeof installment.dueDate === 'string')?.dueDate ?? null
  return due !== null && /^\d{4}-\d{2}-\d{2}$/.test(due) ? (due as BusinessDate) : null
}

/** The money read's own reader: the price grain, else 403 in words (owb-b7: the Viewer and the Designer read the orders, refused here). */
function moneyReader(app: FastifyInstance, request: FastifyRequest): { readonly reader: PortalReader; readonly locale: Locale } {
  const reader = portalReader(app, request)
  const locale = partnerLocaleOf(reader.session.person.locale)
  if (!reader.seesPrices) throw new ForbiddenError(said('NO_PRICES', locale))
  return { reader, locale }
}

const noticeView = (row: { readonly id: string; readonly depositRequestId: string | null; readonly milestoneId: string | null; readonly amount: number; readonly paidOn: Date; readonly state: string }) => ({
  id: row.id,
  stepId: row.milestoneId ?? row.depositRequestId,
  amount: asMoney('price', row.amount),
  paidOn: row.paidOn.toISOString().slice(0, 10),
  state: row.state as 'OPEN' | 'RECORDED' | 'DISMISSED',
})

/**
 * GET /portal/sales-orders/:orderId/money (see the module's head). N22 (session 6): also a designer the brand's Admin shared this order's
 * prices with; the papers stay with the price grain (no document id: a file shown with prices asks the grain itself).
 */
export async function orderMoney(app: FastifyInstance, request: FastifyRequest, orderId: string, now: Date) {
  const reader = portalReader(app, request)
  const { seesPrices } = await orderPrivacy(request, reader, { salesOrderId: orderId })
  if (!seesPrices) throw new ForbiddenError(said('NO_PRICES', partnerLocaleOf(reader.session.person.locale)))
  const order = await partnerOrder(request, reader, orderId)
  const today = await reader.inTenant((client) => companyDay(client, order.companyId, now))
  const money = await moneyFactsOf(request, reader, order, today)
  const notices = await request.withClient((client) => client.paymentNotice.findMany({ where: { salesOrderId: order.id, state: { not: 'TAKEN_BACK' } }, select: { id: true, depositRequestId: true, milestoneId: true, amount: true, paidOn: true, state: true }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] }))
  // End check (walk T10): a RECORDED notice keeps its step "told" while the step is not paid (recording books no payment; the office
  // records the payment itself), as the order's waits read it (sales/orders/waits.ts): Money does not offer "I paid" for it again.
  const unpaid = new Set(money.plan.filter((step) => step.state !== 'PAID' && step.id !== REST_STEP_ID).map((step) => step.id))
  const open = new Set(notices.filter((row) => row.state === 'OPEN' || (row.state === 'RECORDED' && unpaid.has(row.milestoneId ?? row.depositRequestId ?? REST_STEP_ID))).map((row) => row.milestoneId ?? row.depositRequestId ?? REST_STEP_ID))
  const notify = !reader.session.preview && can(reader.actor, PORTAL_PAYMENTS_NOTIFY, { companyId: reader.session.company.id, partyId: reader.session.partyId }) && money.totals.stillToPay > 0
  // What the transfer pays: the open invoices by their number, the deposits asked for by their one text (as on their page and in their mail).
  const asked = money.plan.flatMap((step) => (step.state !== 'PAID' && step.source.depositRequestId !== null ? [step.source.depositRequestId] : []))
  const texts = await reader.inTenant((client) => transferReferencesOf(client, asked))
  const openPapers = [...money.invoices.flatMap((row) => (row.kind === 'INVOICE' && row.open > 0 && row.number !== '' ? [row.number] : [])), ...asked.flatMap((id) => texts.get(id) ?? [])]
  return {
    currency: money.currency,
    totals: { order: asMoney('price', money.totals.order), invoiced: asMoney('price', money.totals.invoiced), paid: asMoney('price', money.totals.paid), stillToPay: asMoney('price', money.totals.stillToPay), payments: money.payments /* owb-po-lms1: a count */ },
    vatLater: money.vatLater,
    transport: money.transport && { amount: asMoney('price', money.transport.amount), per: money.transport.per },
    addsUp: money.addsUp.map((entry) => ({ key: entry.key, amount: asMoney('price', entry.amount) })),
    plan: money.plan.map((step) => ({ id: step.id, kind: step.kind, percent: step.percent, amount: asMoney('price', step.amount), due: step.due, state: step.state, paid: asMoney('price', step.paid), noticeOpen: open.has(step.id) })),
    invoices: money.invoices.map((row) => ({ ...row, amount: asMoney('price', row.amount), open: asMoney('price', row.open), documentId: reader.seesPrices ? row.documentId : null /* N22 */ })),
    notices: notices.map(noticeView),
    may: { notify },
    // Where to pay by bank transfer: the company's account (the partner role reads none) and the words for the transfer.
    pay: money.totals.stillToPay > 0 ? { bank: await reader.inTenant((client) => companyBankDetails(client, order.companyId)), reference: orderTransferReference(order, openPapers, partnerLocaleOf(reader.session.person.locale)) } : null,
  }
}

export interface NoticeBody {
  readonly stepId: string | null
  /** Absent when the caller holds no price grain (the marked input strips it): refused as AMOUNT. */
  readonly amount?: number | undefined
  readonly paidOn: BusinessDate
  readonly method?: string | undefined
  readonly note?: string | undefined
  readonly fileId?: string | undefined
}

/**
 * POST /portal/sales-orders/:orderId/payment-notices (portal.payments.notify: the Buyer, Finance, the Admin; the price grain). A notice, OPEN,
 * on the order (a step of its plan, or none: the rest); 409 when the order has nothing still to pay; 400 an amount above it, a day
 * ahead, a step of another order, a receipt the customer did not send. The event `payment_notice.sent` (ids) tells the office.
 */
export async function sendPaymentNotice(app: FastifyInstance, request: FastifyRequest, orderId: string, body: NoticeBody, idempotencyKey?: string) {
  const { reader, locale } = moneyReader(app, request)
  if (reader.session.preview) throw new ForbiddenError('A preview of the portal sends nothing.', 'Questa è solo un’anteprima del portale: non manda niente.')
  const order = await partnerOrder(request, reader, orderId)
  const today = await reader.inTenant((client) => companyDay(client, order.companyId, appClock(app).now()))
  const money = await moneyFactsOf(request, reader, order, today)
  const amount = body.amount ?? 0
  const problem = noticeProblem({ amount, stillToPay: money.totals.stillToPay, paidOn: body.paidOn, today })
  if (problem === 'NOTHING_TO_PAY') throw new DomainError('conflict', said(problem, locale), [{ path: 'refusal/NOTHING_TO_PAY', message: said(problem, locale) }])
  if (problem) throw new ValidationError(said(problem, locale), [{ path: problem === 'FUTURE' ? 'body/paidOn' : 'body/amount', message: said(problem, locale) }])
  const step = body.stepId === null ? null : money.plan.find((entry) => entry.id === body.stepId && entry.id !== REST_STEP_ID)
  if (body.stepId !== null && !step) throw new ValidationError(said('STEP', locale), [{ path: 'body/stepId', message: said('STEP', locale) }])
  if (body.fileId !== undefined) {
    const fileId = body.fileId
    const file = isUuid(fileId) ? await request.withClient((client) => client.storedFile.findFirst({ where: { id: fileId, partyId: reader.session.partyId, status: 'AVAILABLE' }, select: { id: true } })) : null
    if (!file) throw new ValidationError(said('FILE', locale), [{ path: 'body/fileId', message: said('FILE', locale) }])
  }
  const id = newId()
  const { result } = await commandOn(app, request, { name: 'portalOrders.paymentNotice', idempotencyKey, input: { orderId, ...body } }, async (tools) => {
    // Told once: the same step, or the rest, that waits for the factory's answer already (from here or from the page "To pay") is not told again.
    await lockPaidNotices(tools.tx, reader.session.partyId)
    const target = { depositRequestId: step?.source.depositRequestId ?? null, milestoneId: step?.source.milestoneId ?? null }
    if (await tools.tx.paymentNotice.findFirst({ where: { partyId: reader.session.partyId, salesOrderId: order.id, invoiceId: null, ...target, state: 'OPEN' }, select: { id: true } })) throw new DomainError('conflict', PAID_WORDS.TOLD[locale], [{ path: 'refusal/TOLD', message: PAID_WORDS.TOLD[locale] }])
    const row = await tools.tx.paymentNotice.create({
      data: {
        id,
        companyId: order.companyId,
        partyId: reader.session.partyId,
        salesOrderId: order.id,
        ...target,
        amount,
        currency: order.currency,
        paidOn: new Date(`${body.paidOn}T00:00:00.000Z`),
        method: body.method?.trim() || null,
        note: body.note?.trim() || null,
        fileId: body.fileId ?? null,
        createdById: reader.session.userId,
        createdAt: tools.now,
        updatedAt: tools.now,
      },
      select: { id: true, depositRequestId: true, milestoneId: true, amount: true, paidOn: true, state: true },
    })
    tools.audit({ action: 'portalOrders.paymentNotice', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { noticeId: id, stepId: body.stepId, amount: markMoney('price', amount), paidOn: body.paidOn, byPartner: true } })
    tools.emit({ type: 'payment_notice.sent', subject: order.id, companyId: order.companyId, payload: { noticeId: id, salesOrderId: order.id, partyId: reader.session.partyId } })
    return { ...row, paidOn: body.paidOn } // F1: a command answers plain JSON (the day as its string, never a Date)
  })
  return noticeView({ ...result, paidOn: new Date(`${result.paidOn}T00:00:00.000Z`) })
}

