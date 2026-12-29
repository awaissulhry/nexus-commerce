import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { cameInOrderUnit } from '@nexus/factory-domain/inventory/receipts/rules'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { stillToBill } from '@nexus/factory-domain/payables/goods-here/rules'
import { PAYABLES_MANAGE } from '@nexus/factory-domain/payables/permissions'
import { decimalOf, type Uom } from '@nexus/factory-domain/product/units/units'
import { priceIsKnown, pricedAs } from '@nexus/factory-domain/purchasing/price-after/price-after'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { companyZone } from '../../../core/zones'
import { ITEM_COLUMNS, quantityText, unitsOf } from '../../purchasing/store'
import { officeOf } from '../store'

/** An invoice comes within a year of its goods, or somebody looks for it by hand. */
const DAYS = 365
const MOST = 40
/** What a line of a delivery says of how much came, and of its order. */
const CAME = {
  id: true, quantity: true, uom: true, baseQuantity: true, hideCount: true,
  purchaseOrderLine: { select: { id: true, quantity: true, uom: true, baseQuantity: true, unitPrice: true, noInvoice: true, cancelledAt: true } },
} as const

/**
 * GET /payables/goods-here?companyId&supplierId (payables.manage over them): the deliveries of this supplier that no invoice bills yet, the newest
 * first, thing by thing in the unit that is billed; with the price where one is known. What a present or a claim answers for waits for no invoice.
 */
export async function goodsHere(caller: CommandCaller, query: { readonly companyId: string; readonly supplierId: string }) {
  const context = officeOf(caller)
  if (!isUuid(query.supplierId) || !can(actorOf(context), PAYABLES_MANAGE, { companyId: query.companyId, partyId: query.supplierId })) throw new NotFoundError('Supplier not found.')
  return caller.withClient(async (db) => {
    const since = new Date(serverClock.now().getTime() - DAYS * 86_400_000)
    const receipts = await db.goodsReceipt.findMany({
      where: { companyId: query.companyId, supplierId: query.supplierId, status: 'POSTED', kind: { not: 'CUSTOMER_SUPPLIED' }, receivedAt: { gte: since } },
      orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        number: true,
        receivedAt: true,
        purchaseOrder: { select: { id: true, number: true, status: true, currency: true } },
        supplier: { select: { currency: true } },
        lines: {
          orderBy: { seq: 'asc' },
          select: {
            ...CAME, itemId: true, itemColour: { select: { name: true } },
          },
        },
      },
    })
    const items = new Map((await db.item.findMany({ where: { id: { in: [...new Set(receipts.flatMap((receipt) => receipt.lines.map((line) => line.itemId)))] } }, select: ITEM_COLUMNS })).map((item) => [item.id, item]))
    const orderLineIds = [...new Set(receipts.flatMap((receipt) => receipt.lines.flatMap((line) => (line.purchaseOrderLine ? [line.purchaseOrderLine.id] : []))))]
    const bills = await db.supplierInvoiceLine.findMany({ where: { purchaseOrderLineId: { in: orderLineIds }, invoice: { is: { kind: 'INVOICE', status: { not: 'VOIDED' } } } }, select: { purchaseOrderLineId: true, quantity: true } })
    const billed = new Map<string, string>()
    // A line without a quantity bills its order line whole.
    for (const bill of bills) billed.set(bill.purchaseOrderLineId!, bill.quantity === null ? '999999999' : decimalOf(billed.get(bill.purchaseOrderLineId!) ?? '0').plus(bill.quantity.toString()).toFixed(4))
    // What came before that year took its bills first: without it an old bill would be taken off what came now.
    const before = orderLineIds.length === 0 ? [] : await db.goodsReceipt.findMany({
      where: { companyId: query.companyId, supplierId: query.supplierId, status: 'POSTED', receivedAt: { lt: since }, lines: { some: { purchaseOrderLineId: { in: orderLineIds } } } },
      orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
      select: { lines: { where: { purchaseOrderLineId: { in: orderLineIds } }, orderBy: { seq: 'asc' }, select: CAME } },
    })
    const came = [...before, ...receipts].flatMap((receipt) =>
      receipt.lines.flatMap((line) => {
        const ordered = line.purchaseOrderLine
        if (!ordered) return []
        const quantity = cameInOrderUnit(
          { quantity: line.quantity.toString(), uom: line.uom as Uom, baseQuantity: line.baseQuantity.toString(), hideCount: line.hideCount },
          { quantity: ordered.quantity.toString(), uom: ordered.uom as Uom, baseQuantity: ordered.baseQuantity.toString() },
        )
        return [{ id: line.id, orderLineId: ordered.id, quantity: quantity.toFixed(4) }]
      }),
    )
    const open = stillToBill(came, billed)
    const zone = await companyZone(db, query.companyId)
    const deliveries = receipts.map((receipt) => {
      // The seconds of the Undo, or a rule's yes: the price of these goods is being written, so the order does not bill yet.
      const written = receipt.purchaseOrder !== null && !['DRAFT', 'PENDING_APPROVAL', 'CANCELLED'].includes(receipt.purchaseOrder.status)
      const lines = receipt.lines.flatMap((line) => {
        const ordered = line.purchaseOrderLine
        if (ordered && (ordered.noInvoice !== null || ordered.cancelledAt !== null || !open.has(line.id))) return []
        const item = items.get(line.itemId)!
        const asked = ordered ? { quantity: open.get(line.id)!, uom: ordered.uom as Uom } : pricedAs({ quantity: quantityText(line.quantity), uom: line.uom as Uom, baseQuantity: quantityText(line.baseQuantity) }, unitsOf(item))
        const known = ordered !== null && priceIsKnown(ordered.unitPrice)
        return [
          {
            id: line.id,
            orderLineId: known && written ? ordered.id : null,
            priceLineId: known ? null : (ordered?.id ?? line.id),
            thing: { code: item.code, name: item.name, kind: item.kind, colour: line.itemColour?.name ?? null },
            quantity: asked.quantity,
            uom: asked.uom,
            unitPrice: asMoney('cost', known ? ordered.unitPrice.toFixed(6) : null),
          },
        ]
      })
      return {
        receipt: { id: receipt.id, number: receipt.number },
        cameOn: businessDate(receipt.receivedAt, zone),
        order: receipt.purchaseOrder && written ? { id: receipt.purchaseOrder.id, number: receipt.purchaseOrder.number } : null,
        currency: receipt.purchaseOrder?.currency ?? receipt.supplier.currency,
        waitsForPrice: receipt.purchaseOrder === null || written ? lines.some((line) => line.priceLineId !== null) : false,
        lines,
      }
    })
    return { deliveries: deliveries.filter((delivery) => delivery.lines.length > 0).reverse().slice(0, MOST) }
  })
}
