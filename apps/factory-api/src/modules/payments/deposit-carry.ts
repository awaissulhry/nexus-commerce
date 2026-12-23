import { ConflictError, DomainError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { markMoney, asMoney } from '@nexus/factory-domain/money/marked'
import { carryNote, depositCarryPlan, type CarryAllocation } from '@nexus/factory-domain/payments/deposit-carry'
import { PAYMENTS_RECORD, PAYMENTS_VIEW } from '@nexus/factory-domain/payments/permissions'
import { command, type CommandCaller, type CommandTools } from '../../core/command'
import { companiesAbroad } from '../invoicing/abroad'
import { ordersOfInvoices, ordersOfRequests, settleOrders } from '../invoicing/from-shipment/settlement'
import { letTheInvoiceAsk } from './deposit-asked'
import { depositPlacesOf, orderInvoicesOpen } from './deposit-waiting'
import { lockAll, lockMoney } from './locks'
import { assertMay, officeContextOf, type Reader } from './store'

/**
 * A deposit paid without a deposit invoice, carried onto its order's invoice (B-W2b-21, Z8:01; B-W2a-61's gap: "a deposit
 * on a NONE request stays on its PAID request: the order's invoice keeps its full open amount (allocation, ageing,
 * reminders)"). The rule is factory-domain payments/deposit-carry; the database holds it (B-W2b-02's carry columns and
 * triggers).
 *
 *   POST /payments/deposit-requests/:depositRequestId/carry   payments.record (can() on the request's company AND customer):
 *        ONE command — the money locks (the request's payments in id order, then the request, then the order's invoices in
 *        id order: the …_money_guards order), its live allocations (not reversed), the order's issued TD01 / TD24 with what
 *        each is open for; then per allocation a reversal (the note says why) and, naming it (carriedFromId), an allocation of
 *        the same payment to each invoice it pays, and one of the rest to the deposit again; the order's settlement announced
 *        at the end. 409 in words when nothing is left to carry or no invoice is open.
 *
 * A person carries it (the office's act, like every allocation; the ladder holds the invoice's reminders until then, and
 * the matcher's open items say what waits: payments/open-items `depositToCarry`). A carry made by mistake onto the wrong
 * invoice of the order is taken back like any allocation (its reversal leaves the money on the payment, placed again by
 * hand): the deposit request stays PAID with its allocations at 0.
 */

const actorIdOf = (tools: Pick<CommandTools, 'context'>): string | null => (tools.context.audience === 'office' ? tools.context.actorId : null)

/** The database's own refusal of a reversal without its carry (the deferred PaymentAllocation_carry_due at commit). */
const isCarryDue = (error: unknown): boolean => {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: unknown; originalMessage?: unknown } } } } | null)?.meta?.driverAdapterError?.cause
  return cause?.originalCode === '23514' && typeof cause.originalMessage === 'string' && cause.originalMessage.includes('carried onto an invoice')
}

/** The request's live allocations (above 0, not reversed), oldest first. */
export async function liveRequestAllocations(db: Reader, depositRequestId: string): Promise<CarryAllocation[]> {
  const rows = await db.paymentAllocation.findMany({ where: { depositRequestId }, select: { id: true, paymentId: true, amount: true, reversalOfId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const reversed = new Set(rows.flatMap((row) => (row.reversalOfId ? [row.reversalOfId] : [])))
  return rows.filter((row) => row.amount > 0 && !reversed.has(row.id)).map((row) => ({ id: row.id, paymentId: row.paymentId, amount: row.amount }))
}

/**
 * What of a deposit may be placed on an invoice of its goods: all of one that never has an invoice of its own (NONE); of one that has
 * (TD02) only the money no invoice of its own is due for, because the goods left or were invoiced before it.
 */
export async function movable(db: Reader, request: { readonly id: string; readonly fiscalDocument: string }): Promise<CarryAllocation[]> {
  const live = await liveRequestAllocations(db, request.id)
  if (request.fiscalDocument === 'NONE') return live
  // A person drafts its invoice: theirs goes, or they delete it.
  if (live.length === 0 || (await db.invoice.count({ where: { depositRequestId: request.id, docType: 'TD02', status: 'DRAFT' } })) > 0) return []
  const free = (await depositPlacesOf(db, request.id)).filter((place) => place.goes !== 'OWN_INVOICE')
  return live.flatMap((row) => {
    const amount = free.reduce((sum, place) => sum + (place.allocationId === row.id ? place.amount : 0), 0)
    return amount > 0 ? [{ ...row, amount, holds: row.amount }] : []
  })
}

export { orderInvoicesOpen }

export interface CarryInput {
  readonly invoiceId?: string | undefined
  readonly note?: string | null | undefined
}

/** payments.record: the PAID NONE deposit's money placed on its order's invoice, in ONE command. */
export async function carryDeposit(caller: CommandCaller, depositRequestId: string, body: CarryInput, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const seen = isUuid(depositRequestId) ? await caller.withClient((client) => client.depositRequest.findUnique({ where: { id: depositRequestId }, select: { id: true, companyId: true, partyId: true } })) : null
  assertMay(context, PAYMENTS_VIEW, PAYMENTS_RECORD, seen, 'Deposit request')
  try {
    const { result } = await command(caller, { name: 'payments.carryDeposit', idempotencyKey, input: { depositRequestId, ...body } }, async (tools) => {
      const outcome = await carryInCommand(tools, depositRequestId, body)
      if (carryRefused(outcome)) throw new DomainError('conflict', outcome.problem, [{ path: body.invoiceId ? 'body/invoiceId' : 'depositRequestId', message: outcome.problem }])
      return outcome
    })
    return result
  } catch (error) {
    if (isCarryDue(error)) throw new ConflictError('The deposit was taken back without being placed on the invoice: nothing was written. Try again.')
    throw error
  }
}

// ---- B-W2b-GB02 (G088): the carry's work, inside a command (a person's carry, or the automatic one), and its preview ------

/** The carry's refusal (its plan's problem in words), as carryInCommand answers it. */
export const carryRefused = (outcome: object): outcome is { readonly problem: string } => typeof (outcome as { problem?: unknown }).problem === 'string'

/** Inside a command: the carry under the money locks (above), or the plan's problem in words (nothing written). */
export async function carryInCommand(tools: CommandTools, depositRequestId: string, body: CarryInput) {
  const { tx } = tools
  // The locks first, in the triggers' order: the payments, the request, the invoices.
  const paymentIds = (await tx.paymentAllocation.findMany({ where: { depositRequestId }, select: { paymentId: true }, distinct: ['paymentId'] })).map((row) => row.paymentId)
  await lockAll(tx, tools.context, 'payment', paymentIds)
  await lockMoney(tx, tools.context, 'deposit', depositRequestId)
  const request = (await tx.depositRequest.findUnique({ where: { id: depositRequestId }, select: { id: true, companyId: true, partyId: true, status: true, fiscalDocument: true, orderId: true, currency: true, order: { select: { number: true } } } }))!
  const candidates = request.orderId ? await orderInvoicesOpen(tx, { companyId: request.companyId, partyId: request.partyId, orderId: request.orderId }) : []
  await lockAll(tx, tools.context, 'invoice', candidates.map((invoice) => invoice.id))
  // Read again under the invoices' locks: what they are open for now.
  const invoices = request.orderId ? await orderInvoicesOpen(tx, { companyId: request.companyId, partyId: request.partyId, orderId: request.orderId }) : []
  const allocations = await movable(tx, request)
  const orderNumber = request.order?.number ?? null
  const plan = depositCarryPlan({ status: request.status, fiscalDocument: request.fiscalDocument, orderId: request.orderId, orderNumber, currency: request.currency }, allocations, invoices, body.invoiceId)
  if (plan.problem) return { problem: plan.problem } as const

  const carried: { paymentId: string; reversalId: string; allocationId: string; invoiceId: string; invoiceNumber: string | null; amount: number }[] = []
  const numberOf = (invoiceId: string) => invoices.find((entry) => entry.id === invoiceId)!.number
  for (const allocation of allocations) {
    const steps = plan.steps.filter((step) => step.allocationId === allocation.id)
    if (steps.length === 0) continue
    const { paymentId } = allocation
    const holds = allocation.holds ?? allocation.amount
    const back = holds - steps.reduce((sum, step) => sum + step.amount, 0)
    const note = carryNote(orderNumber, steps.map((step) => numberOf(step.invoiceId)).join(', '), body.note, request.fiscalDocument)
    const reversalId = newId()
    const placed = { companyId: request.companyId, partyId: request.partyId, paymentId, note, createdAt: tools.now, createdById: actorIdOf(tools) }
    await tx.paymentAllocation.create({ data: { ...placed, id: reversalId, depositRequestId, amount: -holds, reversalOfId: allocation.id }, select: { id: true } })
    tools.emit({ type: 'payment.allocation_reversed', subject: paymentId, companyId: request.companyId, payload: { paymentId, allocationId: reversalId, reversalOfId: allocation.id, target: 'DEPOSIT_REQUEST', targetId: depositRequestId, partyId: request.partyId /* B-SA-004 */ } })
    for (const step of steps) {
      const allocationId = newId()
      await tx.paymentAllocation.create({ data: { ...placed, id: allocationId, invoiceId: step.invoiceId, amount: step.amount, carriedFromId: reversalId }, select: { id: true } })
      tools.audit({
        action: 'payments.carryDeposit',
        recordType: 'PaymentAllocation',
        recordId: allocationId,
        companyId: request.companyId,
        after: { paymentId, depositRequestId, reversalOfId: allocation.id, reversalId, invoiceId: step.invoiceId, invoiceNumber: numberOf(step.invoiceId), orderId: request.orderId, amount: markMoney('price', step.amount) },
        reason: note,
      })
      tools.emit({ type: 'payment.allocated', subject: paymentId, companyId: request.companyId, payload: { paymentId, allocationId, target: 'INVOICE', targetId: step.invoiceId, partyId: request.partyId /* B-SA-004 */ } })
      carried.push({ paymentId, reversalId, allocationId, invoiceId: step.invoiceId, invoiceNumber: numberOf(step.invoiceId), amount: step.amount })
    }
    if (back <= 0) continue
    // The rest stays on the deposit for the next invoice: it is no new money, so no event says it was paid.
    const allocationId = newId()
    await tx.paymentAllocation.create({ data: { ...placed, id: allocationId, depositRequestId, amount: back, carriedFromId: reversalId }, select: { id: true } })
    tools.audit({ action: 'payments.depositRestStays', recordType: 'PaymentAllocation', recordId: allocationId, companyId: request.companyId, after: { paymentId, depositRequestId, reversalId, orderId: request.orderId, amount: markMoney('price', back) }, reason: note })
  }
  const invoiceIds = [...new Set(carried.map((row) => row.invoiceId))].sort()
  tools.emit({ type: 'payment.deposit_carried', subject: depositRequestId, companyId: request.companyId, payload: { depositRequestId, partyId: request.partyId, orderId: request.orderId!, invoiceIds, allocations: carried.length } })
  await letTheInvoiceAsk(tools, [depositRequestId])
  // The order's settlement: the deposit's money now counts on its invoice (BALANCE_DUE is unchanged in sum).
  await settleOrders(tools, [...(await ordersOfRequests(tx, [depositRequestId])), ...(await ordersOfInvoices(tx, invoiceIds))])
  const after = await orderInvoicesOpen(tx, { companyId: request.companyId, partyId: request.partyId, orderId: request.orderId! })
  return {
    depositRequestId,
    orderId: request.orderId!,
    orderNumber,
    amount: asMoney('price', plan.amount),
    stays: asMoney('price', plan.stays),
    carried: carried.map((row) => ({ ...row, amount: asMoney('price', row.amount) })),
    invoices: after.map((invoice) => ({ id: invoice.id, number: invoice.number, openAmount: asMoney('price', invoice.open) })),
  }
}

/**
 * GET /payments/deposit-requests/:depositRequestId/carry?invoiceId (payments.view): what a carry would do now, written
 * nowhere — each live allocation and the invoice it would go onto, the amount, the invoices' open amounts after it; or why
 * it cannot be carried (in words, 200: a normal state, never an error on a read). Read without the locks: the carry reads
 * again under them.
 */
export async function carryPreview(caller: CommandCaller, depositRequestId: string, query: { readonly invoiceId?: string | undefined }) {
  const context = officeContextOf(caller)
  const seen = isUuid(depositRequestId) ? await caller.withClient((client) => client.depositRequest.findUnique({ where: { id: depositRequestId }, select: { id: true, companyId: true, partyId: true } })) : null
  assertMay(context, PAYMENTS_VIEW, PAYMENTS_VIEW, seen, 'Deposit request')
  return caller.withClient(async (db) => {
    const request = (await db.depositRequest.findUnique({ where: { id: depositRequestId }, select: { id: true, companyId: true, partyId: true, status: true, fiscalDocument: true, orderId: true, currency: true, order: { select: { number: true } } } }))!
    const invoices = request.orderId ? await orderInvoicesOpen(db, { companyId: request.companyId, partyId: request.partyId, orderId: request.orderId }) : []
    const allocations = await movable(db, request)
    const orderNumber = request.order?.number ?? null
    const plan = depositCarryPlan({ status: request.status, fiscalDocument: request.fiscalDocument, orderId: request.orderId, orderNumber, currency: request.currency }, allocations, invoices, query.invoiceId)
    const onto = new Map<string, number>()
    for (const step of plan.steps) onto.set(step.invoiceId, (onto.get(step.invoiceId) ?? 0) + step.amount)
    return {
      depositRequestId,
      orderId: request.orderId,
      orderNumber,
      currency: request.currency,
      problem: plan.problem,
      amount: asMoney('price', plan.amount),
      stays: asMoney('price', plan.stays),
      steps: plan.steps.map((step) => ({ allocationId: step.allocationId, paymentId: step.paymentId, invoiceId: step.invoiceId, invoiceNumber: invoices.find((invoice) => invoice.id === step.invoiceId)?.number ?? null, amount: asMoney('price', step.amount) })),
      invoices: invoices.map((invoice) => ({ id: invoice.id, number: invoice.number, openAmount: asMoney('price', invoice.open), openAfter: asMoney('price', invoice.open - (onto.get(invoice.id) ?? 0)) })),
    }
  })
}
// ---- end B-W2b-GB02

/**
 * For the open items, the mails and the ladder: per order, the money its deposits hold that belongs on an invoice of the goods and is not there
 * yet, per request: a PAID deposit without an invoice of its own (NONE), and money that came after the goods left or were invoiced.
 */
export async function depositsToCarry(db: Reader, orderIds: readonly string[]): Promise<Map<string, { depositRequestId: string; amount: number; ownInvoice: boolean }[]>> {
  const out = new Map<string, { depositRequestId: string; amount: number; ownInvoice: boolean }[]>()
  if (orderIds.length === 0) return out
  const requests = await db.depositRequest.findMany({
    where: { orderId: { in: [...new Set(orderIds)] }, status: { in: ['OPEN', 'PAID'] } },
    select: { id: true, orderId: true, fiscalDocument: true, companyId: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  if (requests.length === 0) return out
  // From outside Italy no deposit has an invoice of its own, whatever its request said when it was asked: no step comes for it later.
  const abroad = await companiesAbroad(db, requests.map((request) => request.companyId))
  const ids = requests.map((request) => request.id)
  const sums = await db.paymentAllocation.groupBy({ by: ['depositRequestId'], where: { depositRequestId: { in: ids } }, _sum: { amount: true } })
  const invoiced = await db.invoice.findMany({ where: { depositRequestId: { in: ids }, docType: 'TD02', status: { not: 'DRAFT' } }, select: { depositRequestId: true, grossTotal: true, credits: { where: { docType: 'TD04', status: { not: 'DRAFT' } }, select: { grossTotal: true } } } })
  for (const request of requests) {
    const held = sums.find((entry) => entry.depositRequestId === request.id)?._sum.amount ?? 0
    const asked = request.fiscalDocument === 'TD02'
    const ownInvoice = asked && !abroad.has(request.companyId)
    // Most deposits have their own invoice for all their money: nothing more is read for them.
    if (held <= invoiced.filter((entry) => entry.depositRequestId === request.id).reduce((sum, entry) => sum + entry.grossTotal - entry.credits.reduce((notes, note) => notes + note.grossTotal, 0), 0)) continue
    const amount = asked ? (await movable(db, request)).reduce((sum, row) => sum + row.amount, 0) : held
    if (amount > 0) out.set(request.orderId!, [...(out.get(request.orderId!) ?? []), { depositRequestId: request.id, amount, ownInvoice }])
  }
  return out
}
