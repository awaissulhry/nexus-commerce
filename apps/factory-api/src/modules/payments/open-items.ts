import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { businessDate } from '@nexus/factory-domain/core/time'
import { PAYMENTS_VIEW } from '@nexus/factory-domain/payments/permissions'
import { openOnDeposit, openOnInvoice } from '@nexus/factory-domain/payments/payments'
import { PAYMENTS_WRITE_OFF } from '@nexus/factory-domain/payments/write-offs/permissions'
import { suggestOldestFirst, unplacedOf } from '@nexus/factory-domain/payments/refunds'
import { asMoney, type Money } from '@nexus/factory-domain/money/marked'
import { depositCode } from '@nexus/factory-domain/sales/deposits/deposits'
import type { CommandCaller } from '../../core/command'
import { paymentTermsOf } from '../invoicing/facts'
import { balancesOf, unplacedPayments } from './credit-balance'
import { serverClock } from '../../core/time'
import { depositsToCarry } from './deposit-money'
import { noDepositInvoiceNow, orderVatOf } from '../invoicing/order-vat/facts'
import { goodsLeftAt, orderInvoicesOpen } from './deposit-waiting'
import { refundedOf } from './refunds'
import { paidOnDeposits } from './paid-on-deposit'
import { actorOf } from '../../core/context'
import { aheadOrdersOf } from '../sales/orders/paid-ahead'
import { allocatedOf, assertMay, mayOn, officeContextOf } from './store'
import { overpaymentWrittenOff, toleranceOf, underpaymentsWrittenOff } from './write-offs/sums'
import { companyZone } from '../../core/zones'

/**
 * A customer's open items in one company, oldest first (A2 SCR-082 "Record a payment", step 2; FIN-121): the OPEN
 * deposit requests and the issued TD01/TD24 invoices that still ask money, each with what is still open — the cap an
 * allocation may reach (the same sums allocateInCommand reads under its locks; this read takes none, the write checks
 * again). A TD02 is paid through its deposit request, a TD04 asks nothing: neither is listed.
 *
 * B-W2a-61 (FIN-122, one payment to many invoices; design finance.payments rec allocation "Where this money goes"):
 *   stepKind         a deposit request says which step of the order's payment schedule it is: DEPOSIT, or B-W2a-F2's
 *                    BEFORE_SHIPPING balance (its own request and TD02); null for a request no step names
 *   paymentId|amount the matcher's "Suggest": what is left of that payment (its unplaced part) or of that amount is spread
 *                    over the items oldest first (`suggestedAmount`); `left.afterSuggestion` stays on the payment — the
 *                    customer's credit balance. Saving the allocation is W1's POST /payments(/:id/allocations) with the
 *                    targets and amounts shown (one payment, many invoices, in one command)
 *   creditBalance    what the customer's RECEIVED payments hold unplaced, per currency (a refund of it, or an allocation)
 *   noInvoiceDeposit an invoice of an order whose deposit was paid on a request that issues no TD02 (NONE: an EU business
 *                    with a VIES proof): what that deposit still holds (null: nothing, or carried already)
 *
 * B-W2b-21 (Z8:01): such a deposit is carried onto the order's invoice in one command (POST
 * /payments/deposit-requests/:id/carry, deposit-carry.ts): `depositToCarry` names the requests whose money waits (the
 * screen's "Carry the deposit"), `carriedDepositAmount` what carried deposits place on the invoice (inside its paid part).
 */

/** A DATE column's day (Prisma reads it as UTC midnight). An instant's day is its Rome day: `businessDate` (B-W2b-F35). */
const day = (value: Date): string => value.toISOString().slice(0, 10)

export async function openItems(caller: CommandCaller, query: { companyId: string; partyId: string; paymentId?: string | undefined; amount?: number | undefined }) {
  const context = officeContextOf(caller)
  assertMay(context, PAYMENTS_VIEW, PAYMENTS_VIEW, { companyId: query.companyId, partyId: query.partyId }, 'Customer')
  return caller.withClient(async (client) => {
    const zone = await companyZone(client, query.companyId)
    const requests = await client.depositRequest.findMany({
      where: { companyId: query.companyId, partyId: query.partyId, status: 'OPEN' },
      select: { id: true, currency: true, amount: true, dueDate: true, createdAt: true, orderId: true, fiscalDocument: true, oldNumber: true, oldDate: true, order: { select: { number: true } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    })
    const invoices = await client.invoice.findMany({
      // B-W2b-GB02 (G150): + TD05, a debit note the customer pays.
      where: { companyId: query.companyId, buyerPartyId: query.partyId, docType: { in: ['TD01', 'TD24', 'TD05'] }, status: { not: 'DRAFT' } },
      select: { id: true, number: true, docType: true, issueDate: true, currency: true, grossTotal: true, paymentTerms: true, salesOrderId: true, salesOrder: { select: { number: true } } },
      orderBy: [{ issueDate: 'asc' }, { number: 'asc' }],
    })
    const requestIds = requests.map((request) => request.id)
    const invoiceIds = invoices.map((invoice) => invoice.id)
    const paidRequests = await paidOnDeposits(client, requestIds)
    const paidInvoices = invoiceIds.length === 0 ? [] : await client.paymentAllocation.groupBy({ by: ['invoiceId'], where: { invoiceId: { in: invoiceIds } }, _sum: { amount: true } })
    const credited = invoiceIds.length === 0 ? [] : await client.invoice.groupBy({ by: ['creditOfId'], where: { creditOfId: { in: invoiceIds }, docType: 'TD04', status: { not: 'DRAFT' } }, _sum: { grossTotal: true } })
    // B-W2b-393: a small difference written off on an invoice (UNDERPAYMENT) is no longer open.
    const writtenOff = await underpaymentsWrittenOff(client, invoiceIds)
    // B-W2a-61: the step of the payment schedule each request is, and the NONE deposits paid on the invoices' orders.
    const steps = requestIds.length === 0 ? [] : await client.salesOrderMilestone.findMany({ where: { depositRequestId: { in: requestIds } }, select: { depositRequestId: true, kind: true } })
    const orderIds = [...new Set(invoices.flatMap((invoice) => (invoice.salesOrderId ? [invoice.salesOrderId] : [])))]
    // B-W2b-21: what PAID NONE deposits of the invoices' orders still hold (not carried yet), and what carries place on each invoice.
    const toCarry = await depositsToCarry(client, orderIds)
    // A deposit asked for whose goods left or are invoiced already: its money goes onto their invoice, no invoice of its own is made.
    const goods = new Map<string, { goodsLeftOn: string | null; goodsInvoice: string | null; ownInvoice: 'BY_ITSELF' | 'NOT_NEEDED' | 'VAT_FIRST' }>()
    const now = serverClock.now()
    const noneNow = requests.some((request) => request.fiscalDocument === 'TD02') && (await noDepositInvoiceNow(client, query, now))
    for (const request of requests) {
      if (request.fiscalDocument !== 'TD02' || !request.orderId || goods.has(request.id)) continue
      const onto = (await orderInvoicesOpen(client, { companyId: query.companyId, partyId: query.partyId, orderId: request.orderId })).find((invoice) => invoice.currency === request.currency && invoice.open > 0)
      goods.set(request.id, { goodsLeftOn: (await goodsLeftAt(client, request.orderId))?.on ?? null, goodsInvoice: onto?.number ?? null, ownInvoice: noneNow ? 'NOT_NEEDED' : (await orderVatOf(client, request.orderId, now))?.words ? 'VAT_FIRST' : 'BY_ITSELF' })
    }
    const carriedRows = invoiceIds.length === 0 ? [] : await client.paymentAllocation.findMany({ where: { invoiceId: { in: invoiceIds }, carriedFromId: { not: null } }, select: { id: true, invoiceId: true, amount: true } })
    const carriedBack = carriedRows.length === 0 ? [] : await client.paymentAllocation.findMany({ where: { reversalOfId: { in: carriedRows.map((row) => row.id) } }, select: { reversalOfId: true } })
    const carriedOn = (invoiceId: string): number => carriedRows.filter((row) => row.invoiceId === invoiceId && !carriedBack.some((back) => back.reversalOfId === row.id)).reduce((sum, row) => sum + row.amount, 0)
    const noInvoiceDepositOf = (orderId: string | null): number | null => {
      const own = orderId ? (toCarry.get(orderId) ?? []) : []
      return own.length === 0 ? null : own.reduce((sum, entry) => sum + entry.amount, 0)
    }

    const items = [
      ...requests.map((request) => {
        const kind = steps.find((step) => step.depositRequestId === request.id)?.kind
        return {
          target: 'DEPOSIT_REQUEST' as const,
          id: request.id,
          // An invoice of before the first day here (./from-before) goes by its own number and day.
          number: request.oldNumber,
          code: request.oldNumber === null ? depositCode(request.id) : (null as string | null),
          fromBefore: request.oldNumber !== null,
          docType: null,
          fiscalDocument: request.fiscalDocument,
          stepKind: kind === 'DEPOSIT' || kind === 'BEFORE_SHIPPING' ? kind : null,
          orderId: request.orderId,
          orderNumber: request.order?.number ?? null,
          date: request.oldDate ? day(request.oldDate) : businessDate(request.createdAt, zone),
          dueDate: day(request.dueDate),
          currency: request.currency,
          amount: request.amount,
          open: openOnDeposit(request.amount, paidRequests.get(request.id) ?? 0),
          noInvoiceDeposit: null as number | null,
          depositToCarry: [] as { depositRequestId: string; amount: number }[],
          goodsLeftOn: goods.get(request.id)?.goodsLeftOn ?? null,
          goodsInvoice: goods.get(request.id)?.goodsInvoice ?? null,
          ownInvoice: request.fiscalDocument === 'NONE' ? ('NOT_NEEDED' as const) : (goods.get(request.id)?.ownInvoice ?? ('BY_ITSELF' as const)),
          carriedDeposit: 0,
        }
      }),
      ...invoices.map((invoice) => ({
        target: 'INVOICE' as const,
        id: invoice.id,
        number: invoice.number,
        code: null,
        fromBefore: false,
        docType: invoice.docType,
        fiscalDocument: null,
        stepKind: null,
        orderId: invoice.salesOrderId,
        orderNumber: invoice.salesOrder?.number ?? null,
        date: invoice.issueDate ? day(invoice.issueDate) : '',
        dueDate: paymentTermsOf(invoice.paymentTerms)?.installments.find((installment) => typeof installment.dueDate === 'string')?.dueDate ?? null,
        currency: invoice.currency,
        amount: invoice.grossTotal,
        open: openOnInvoice(invoice.grossTotal, credited.find((entry) => entry.creditOfId === invoice.id)?._sum.grossTotal ?? 0, (paidInvoices.find((entry) => entry.invoiceId === invoice.id)?._sum.amount ?? 0) + (writtenOff.get(invoice.id) ?? 0)),
        noInvoiceDeposit: noInvoiceDepositOf(invoice.salesOrderId),
        goodsLeftOn: null,
        goodsInvoice: null,
        ownInvoice: null,
        depositToCarry: invoice.salesOrderId ? (toCarry.get(invoice.salesOrderId) ?? []) : [],
        carriedDeposit: carriedOn(invoice.id),
      })),
    ]
      .filter((item) => item.open > 0)
      .sort((a, b) => a.date.localeCompare(b.date) || a.target.localeCompare(b.target) || a.id.localeCompare(b.id))

    // The matcher's "Suggest": what is left of the payment (or of the amount typed) placed oldest first.
    let left: number | null = null
    if (query.paymentId !== undefined) {
      const payment = isUuid(query.paymentId) ? await client.payment.findUnique({ where: { id: query.paymentId }, select: { id: true, companyId: true, partyId: true, status: true, amount: true } }) : null
      if (!payment || payment.companyId !== query.companyId || payment.partyId !== query.partyId) throw new NotFoundError("Not a payment of this customer and company.")
      // B-W2b-393: what an OVERPAYMENT write-off keeps is not left to place.
      left = unplacedOf({ status: payment.status, amount: payment.amount, allocated: await allocatedOf(client, payment.id), refunded: (await refundedOf(client, payment.id)) + (await overpaymentWrittenOff(client, payment.id)) })
    } else if (query.amount !== undefined) left = query.amount
    const suggestion = left === null ? null : suggestOldestFirst(left, items.map((item) => ({ id: item.id, open: item.open })))
    const balances = balancesOf(await unplacedPayments(client, { companyId: query.companyId, partyId: query.partyId }))

    const takes = await aheadOrdersOf(client, actorOf(context), { companyId: query.companyId, partyId: query.partyId }, now)
    const noneAhead = takes.length > 0 && (noneNow || (await noDepositInvoiceNow(client, query, now)))
    const ahead: (Omit<(typeof takes)[number], 'upTo'> & { upTo: Money<'price', number>; ownInvoice: 'BY_ITSELF' | 'NOT_NEEDED' | 'VAT_FIRST' })[] = []
    for (const order of takes) ahead.push({ ...order, upTo: asMoney('price', order.upTo), ownInvoice: noneAhead ? 'NOT_NEEDED' : (await orderVatOf(client, order.id, now))?.words ? 'VAT_FIRST' : 'BY_ITSELF' })

    return {
      items: items.map(({ open, amount, noInvoiceDeposit, depositToCarry, carriedDeposit, ...item }) => ({
        ...item,
        amount: asMoney('price', amount),
        openAmount: asMoney('price', open),
        ...(suggestion ? { suggestedAmount: asMoney('price', suggestion.suggested.get(item.id) ?? 0) } : {}),
        noInvoiceDepositAmount: asMoney('price', noInvoiceDeposit),
        depositToCarry: depositToCarry.map((entry) => ({ depositRequestId: entry.depositRequestId, amount: asMoney('price', entry.amount) })),
        carriedDepositAmount: asMoney('price', carriedDeposit),
      })),
      left: suggestion ? { amount: asMoney('price', left!), afterSuggestion: asMoney('price', suggestion.left) } : null,
      creditBalance: balances.map((entry) => ({ currency: entry.currency, amount: asMoney('price', entry.amount) })),
      orders: ahead,
      closeWithin: asMoney('price', mayOn(context, PAYMENTS_WRITE_OFF, { companyId: query.companyId, partyId: query.partyId }) ? (await toleranceOf(client, query.companyId)).amount : null),
    }
  })
}
