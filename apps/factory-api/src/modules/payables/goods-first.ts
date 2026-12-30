import { pairedLines } from '@nexus/factory-domain/purchasing/price-after/price-after'
import { command, type CommandCaller } from '../../core/command'
import { rematchInCommand } from './matching'
import { lockInvoiceRow } from './store'

/**
 * An invoice that was here before the order of its goods: they had come without one, or without a price. Once their price is written, the open
 * invoices of that supplier look for them again, and a line that surely bills one of them is put on its order line (purchasing/price-after pairedLines:
 * by our name or code or the supplier's number, one line and one thing). So the match is made by itself; anything less sure waits for a person, as a
 * line without an order always did. Goods no invoice comes for (a present, new goods for bad ones) are never matched by themselves. The system maps, no person: nobody is kept from approving the invoice by it.
 */
export async function invoicesFindGoods(system: CommandCaller, receiptId: string, causationId: string): Promise<number> {
  const facts = await system.withClient(async (db) => {
    const lines = await db.goodsReceiptLine.findMany({
      where: { receiptId, purchaseOrderLine: { is: { cancelledAt: null, noInvoice: null, supplierInvoiceLines: { none: { invoice: { is: { status: { not: 'VOIDED' }, kind: 'INVOICE' } } } } } } },
      select: { purchaseOrderLine: { select: { id: true, siteId: true, quantity: true, supplierArticleCode: true, item: { select: { code: true, name: true, supplierArticleCode: true } }, itemColour: { select: { name: true } }, purchaseOrder: { select: { companyId: true, partyId: true, currency: true } } } } },
    })
    const order = lines[0]?.purchaseOrderLine?.purchaseOrder
    if (!order) return null
    const invoices = await db.supplierInvoice.findMany({
      where: { companyId: order.companyId, partyId: order.partyId, currency: order.currency, kind: 'INVOICE', status: { in: ['RECEIVED', 'DISPUTED'] }, lines: { some: { kind: 'GOODS', purchaseOrderLineId: null, subcontractOrderId: null } } },
      orderBy: [{ receivedOn: 'asc' }, { id: 'asc' }],
      take: 50,
      select: { id: true, companyId: true, partyId: true, lines: { where: { kind: 'GOODS', purchaseOrderLineId: null, subcontractOrderId: null }, orderBy: { seq: 'asc' }, select: { id: true, itemCode: true, description: true, quantity: true } } },
    })
    return { goods: lines.map((line) => line.purchaseOrderLine!), invoices }
  })
  if (!facts) return 0
  let goods = facts.goods.map((line) => ({ id: line.id, siteId: line.siteId, names: [line.item.code, line.item.name, line.item.supplierArticleCode, line.supplierArticleCode], colour: line.itemColour?.name ?? null, quantity: line.quantity.toString() }))
  let mapped = 0
  for (const invoice of facts.invoices) {
    const pairs = pairedLines(invoice.lines.map((line) => ({ ...line, quantity: line.quantity?.toString() ?? null })), goods)
    if (pairs.size === 0) continue
    const { result } = await command(system, { name: 'payables.goodsFound', idempotencyKey: `goods-found:${causationId}:${invoice.id}`, input: { invoiceId: invoice.id, receiptId }, causationId }, async (tools) => {
      await lockInvoiceRow(tools.tx, invoice.id)
      const now = await tools.tx.supplierInvoice.findUniqueOrThrow({ where: { id: invoice.id }, select: { status: true } })
      let count = 0
      if (now.status === 'RECEIVED' || now.status === 'DISPUTED') {
        for (const [orderLineId, lineId] of pairs) {
          // Put on another order by a person in this moment: theirs stands.
          const { count: put } = await tools.tx.supplierInvoiceLine.updateMany({ where: { id: lineId, purchaseOrderLineId: null, subcontractOrderId: null }, data: { purchaseOrderLineId: orderLineId, siteId: goods.find((line) => line.id === orderLineId)!.siteId, version: { increment: 1 } } })
          count += put
        }
      }
      const outcome = await rematchInCommand(tools, invoice.id, { bySystem: true })
      tools.audit({ action: 'payables.goodsFound', recordType: 'SupplierInvoice', recordId: invoice.id, companyId: invoice.companyId, after: { receiptId, lines: [...pairs].map(([purchaseOrderLineId, lineId]) => ({ lineId, purchaseOrderLineId })), mapped: count, matchStatus: outcome.matchStatus } })
      if (count > 0) tools.emit({ type: 'supplier_invoice.changed', subject: invoice.id, companyId: invoice.companyId, payload: { supplierInvoiceId: invoice.id, partyId: invoice.partyId, status: now.status, matchStatus: outcome.matchStatus, fields: ['mapping'] } })
      return { mapped: count }
    })
    mapped += result.mapped
    // A thing is billed once: the next invoice looks for what is left.
    goods = goods.filter((line) => !pairs.has(line.id))
  }
  return mapped
}
