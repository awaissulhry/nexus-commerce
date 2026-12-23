import type { Prisma } from '@nexus/factory-db'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { ownInvoicesDue } from '@nexus/factory-domain/invoicing/deposit'
import { orderVatWords, type OrderVatStand } from '@nexus/factory-domain/invoicing/order-vat'
import { INVOICES_ISSUE, INVOICES_VIEW } from '@nexus/factory-domain/invoicing/permissions'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { PARTIES_VIES, PARTIES_VIEW } from '@nexus/factory-domain/parties/permissions'
import { ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import type { CommandCaller } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { depositPlacesOf } from '../../payments/deposit-waiting'
import { mayOn, officeContextOf, type Reader } from '../store'
import { orderVatOf, type OrderVat } from './facts'

/** An order's VAT as the pages show it: what is wrong with it, the deposits whose money waits for a person's word, and what this reader may do. */
async function viewOf(db: Reader, context: OfficeContext, order: { readonly id: string; readonly number: string; readonly companyId: string; readonly partyId: string }, vat: OrderVat) {
  const scope = { companyId: order.companyId, partyId: order.partyId }
  // The customer's tax number is a part of its record: only for who may see that.
  const number = mayOn(context, PARTIES_VIEW, scope) ? vat.number : null
  const waiting: { depositRequestId: string; amount: ReturnType<typeof asMoney<'price', number>>; currency: string }[] = []
  if (vat.words) {
    for (const request of await db.depositRequest.findMany({ where: { orderId: order.id, fiscalDocument: 'TD02', status: { in: ['OPEN', 'PAID'] }, allocations: { some: {} } }, select: { id: true, currency: true }, orderBy: { id: 'asc' } })) {
      const amount = ownInvoicesDue(await depositPlacesOf(db, request.id)).reduce((sum, money) => sum + money.amount, 0)
      if (amount > 0) waiting.push({ depositRequestId: request.id, amount: asMoney('price', amount), currency: request.currency })
    }
  }
  return {
    order: { id: order.id, number: order.number },
    companyId: order.companyId,
    party: vat.party,
    stand: vat.stand,
    words: vat.words === null || number === vat.number ? vat.words : orderVatWords(vat.stand as Exclude<OrderVatStand, 'AGREES'>, { party: vat.party.name, number }),
    zero: vat.zero,
    number,
    vies: vat.vies,
    waiting,
    may: { check: (vat.stand === 'NOT_CHECKED' || vat.stand === 'NOT_VALID') && mayOn(context, PARTIES_VIES, scope), invoice: waiting.length > 0 && mayOn(context, INVOICES_ISSUE, scope) },
  }
}

/** GET /invoicing/orders/:orderId/vat: whether the VAT the order says still holds (who may see the order). */
export async function readOrderVat(caller: CommandCaller, orderId: string) {
  const context = officeContextOf(caller)
  return caller.withClient(async (db) => {
    const order = isUuid(orderId) ? await db.salesOrder.findUnique({ where: { id: orderId }, select: { id: true, number: true, companyId: true, partyId: true } }) : null
    if (!order || !mayOn(context, ORDERS_VIEW, order)) throw new NotFoundError('Order not found.')
    return viewOf(db, context, order, (await orderVatOf(db, order.id, serverClock.now()))!)
  })
}

const MOST = 100

/** The deposits whose money waits for a person's word on the VAT (the list of what is to do). */
export async function depositsWaitingForVat(db: Reader, context: OfficeContext, company: { readonly companyId?: string }) {
  const where: Prisma.DepositRequestWhereInput = { ...company, fiscalDocument: 'TD02', status: { in: ['OPEN', 'PAID'] }, allocations: { some: { amount: { gt: 0 } } }, order: { lines: { some: { vatNature: { not: null } } } } }
  const requests = await db.depositRequest.findMany({ where, select: { id: true, order: { select: { id: true, number: true, companyId: true, partyId: true } } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 500 })
  const orders = new Map(requests.flatMap((row) => (row.order && mayOn(context, INVOICES_VIEW, row.order) ? [[row.order.id, row.order] as const] : [])))
  const rows: Awaited<ReturnType<typeof viewOf>>[] = []
  for (const order of orders.values()) {
    const vat = await orderVatOf(db, order.id, serverClock.now())
    if (!vat?.words) continue
    const view = await viewOf(db, context, order, vat)
    if (view.waiting.length > 0) rows.push(view)
  }
  return { count: rows.length, rows: rows.slice(0, MOST) }
}
