import type { Prisma } from '@nexus/factory-db'
import { holds, scopeWhere } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import type { InvoiceDocType } from '@nexus/factory-domain/invoicing/invoices'
import { INVOICES_VIEW } from '@nexus/factory-domain/invoicing/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { whereOf } from '../../sales/orders/orders'
import { invoiceWall } from '../invoices'
import { officeContextOf } from '../store'

/**
 * GET /invoicing/order-papers?q= (invoices.view): "send me the papers of this order", by whatever number the person has in hand: the order's, the
 * customer's own, an invoice's, a delivery note's, or the customer's name. It answers the orders (their papers are GET
 * /sales/orders/:id/files, with that read's own walls) and the invoices of no order. Only orders and invoices the reader's lists hold.
 */
const MAX = 12

export async function findPapers(caller: CommandCaller, query: { readonly q: string; readonly companyId?: string | undefined }) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  const words = { contains: query.q, mode: 'insensitive' as const }
  const company = query.companyId ? { companyId: query.companyId } : {}
  const seesOrders = holds(actor, 'orders.view')
  return caller.withClient(async (db) => {
    const own = whereOf(context, { ...(query.companyId ? { companyId: query.companyId } : {}) }, businessDate(serverClock.now()))
    const select = { id: true, number: true, customerRef: true, companyId: true, party: { select: { id: true, legalName: true, tradeName: true } } } as const satisfies Prisma.SalesOrderSelect
    type Found = { row: Prisma.SalesOrderGetPayload<{ select: typeof select }>; foundBy: 'ORDER' | 'INVOICE' | 'DDT'; found: string | null }
    const found = new Map<string, Found>()
    const keep = (rows: readonly Found['row'][], foundBy: Found['foundBy'], of: (id: string) => string | null) => {
      for (const row of rows) if (!found.has(row.id)) found.set(row.id, { row, foundBy, found: of(row.id) })
    }
    if (seesOrders) keep(await db.salesOrder.findMany({ where: { AND: [own, { OR: [{ number: words }, { customerRef: words }, { party: { OR: [{ legalName: words }, { tradeName: words }, { code: words }] } }] }] }, orderBy: { id: 'desc' }, take: MAX + 1, select }), 'ORDER', () => null)

    const invoices = await db.invoice.findMany({ where: { AND: [invoiceWall(actor), company, { number: words }] }, orderBy: { id: 'desc' }, take: MAX + 1, select: { id: true, number: true, docType: true, companyId: true, issueDate: true, salesOrderId: true, buyer: { select: { id: true, legalName: true, tradeName: true } }, lines: { where: { salesOrderLineId: { not: null } }, select: { salesOrderLine: { select: { orderId: true } } } } } })
    const ordersOf = (invoice: (typeof invoices)[number]): string[] => [...new Set([...(invoice.salesOrderId ? [invoice.salesOrderId] : []), ...invoice.lines.flatMap((line) => (line.salesOrderLine ? [line.salesOrderLine.orderId] : []))])]
    const byInvoice = new Map(invoices.flatMap((invoice) => ordersOf(invoice).map((id) => [id, invoice.number] as const)))
    if (seesOrders && byInvoice.size > 0) keep(await db.salesOrder.findMany({ where: { AND: [own, { id: { in: [...byInvoice.keys()] } }] }, select }), 'INVOICE', (id) => byInvoice.get(id) ?? null)

    const ddts = seesOrders ? await db.ddt.findMany({ where: { AND: [scopeWhere(actor, INVOICES_VIEW, { company: 'companyId', party: 'partyId' }) as Prisma.DdtWhereInput, company, { number: words }] }, orderBy: { id: 'desc' }, take: MAX + 1, select: { number: true, shipment: { select: { lines: { select: { salesOrderLine: { select: { orderId: true } } } } } } } }) : []
    const byDdt = new Map(ddts.flatMap((ddt) => (ddt.shipment?.lines ?? []).flatMap((line) => (line.salesOrderLine ? [[line.salesOrderLine.orderId, ddt.number] as const] : []))))
    if (byDdt.size > 0) keep(await db.salesOrder.findMany({ where: { AND: [own, { id: { in: [...byDdt.keys()] } }] }, select }), 'DDT', (id) => byDdt.get(id) ?? null)

    const orders = [...found.values()]
    const alone = invoices.filter((invoice) => !ordersOf(invoice).some((id) => found.has(id)))
    const name = (party: { legalName: string; tradeName: string | null }): string => party.tradeName?.trim() || party.legalName
    return {
      orders: orders.slice(0, MAX).map(({ row, foundBy, found: number }) => ({ id: row.id, number: row.number, customerRef: row.customerRef, companyId: row.companyId, party: { id: row.party.id, name: name(row.party) }, foundBy, found: number })),
      invoices: alone.slice(0, MAX).map((row) => ({ id: row.id, number: row.number, docType: row.docType as InvoiceDocType, companyId: row.companyId, party: { id: row.buyer.id, name: name(row.buyer) }, issueDate: row.issueDate ? row.issueDate.toISOString().slice(0, 10) : null })),
      more: orders.length > MAX || alone.length > MAX || invoices.length > MAX,
    }
  })
}
