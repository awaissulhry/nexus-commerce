import { newId } from '@nexus/factory-domain/core/ids'
import { ConflictError, DomainError, InvalidStateError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { isMarkedJson, markMoney } from '@nexus/factory-domain/money/marked'
import { decimalOf, type Uom } from '@nexus/factory-domain/product/units/units'
import { orderGoesAt, orderWaitMs } from '@nexus/factory-domain/purchasing/order-now/order-now'
import { lineAmount, type PurchaseOrderStatus } from '@nexus/factory-domain/purchasing/orders'
import { GOODS_ARE_HERE, GOODS_ARE_HERE_REASON, priceIsKnown, pricedAs } from '@nexus/factory-domain/purchasing/price-after/price-after'
import { z } from 'zod'
import { command, type CommandCaller } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { companyDay, companyZone } from '../../../core/zones'
import { defineHandler, type EventHandler } from '../../../platform/outbox/dispatch'
import { passChecks } from '../../../platform/overrides/overrides'
import { draftLines } from '../from-plan'
import { letItGo, orderBack } from '../order-now/order'
import { refreshTotal, standingCheckOf } from '../orders'
import { asPerson } from '../po-approvals/approved-send'
import { ITEM_COLUMNS, officeContextOf, PARTY_COLUMNS, quantityText, readOrder, unitsOf, type Reader } from '../store'
import { tieGoods } from './goods'
import { assertPrices, whichOf, type Which } from './list'

/**
 * POST /purchasing/price-after: the price of goods that are here (factory-domain purchasing/price-after).
 *
 *   NO_ORDER   ONE command: the receipt locked at the version read; a draft of exactly what came, at the prices typed; the receipt names it; it goes
 *              in some seconds as "here already" (../order-now): nothing is sent, a rule's second yes is asked, and it is RECEIVED with the send
 *   NO_PRICE   ONE command that keeps the prices; the worker writes them on the order's lines when the Undo is over, as the person who typed them
 *
 * Either way ./value.ts gives the goods their value then. POST /purchasing/price-after/back is the Undo.
 */

export interface PriceAfterBody extends Which {
  readonly version: number
  readonly lines: readonly { readonly id: string; readonly unitPrice: string }[]
}

const PRICE_GOING_ACTION = 'purchasing.priceGoing'
const PRICE_BACK_ACTION = 'purchasing.priceTakenBack'

/** Every line once, each with a price above 0: a price left out would say 0 for ever. */
function pricesOf(body: PriceAfterBody, lineIds: readonly string[]): Map<string, string> {
  const issues: Issue[] = []
  const prices = new Map<string, string>()
  body.lines.forEach((line, index) => {
    if (!lineIds.includes(line.id) || prices.has(line.id)) issues.push({ path: `body/lines/${index}/id`, message: 'Not a thing of these goods, or twice.' })
    else if (!priceIsKnown(line.unitPrice)) issues.push({ path: `body/lines/${index}/unitPrice`, message: 'A price above 0.' })
    prices.set(line.id, line.unitPrice)
  })
  if (issues.length === 0 && lineIds.some((id) => !prices.has(id))) issues.push({ path: 'body/lines', message: 'Every thing needs its price.' })
  if (issues.length > 0) throw new ValidationError(issues[0]!.message, issues)
  return prices
}

const headOf = (order: { readonly id: string; readonly number: string; readonly status: string; readonly version: number }) => ({ id: order.id, number: order.number, status: order.status as PurchaseOrderStatus, version: order.version })

async function writeOrder(caller: CommandCaller, receiptId: string, body: PriceAfterBody, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const seen = await caller.withClient((db) => db.goodsReceipt.findUniqueOrThrow({ where: { id: receiptId }, select: { companyId: true, siteId: true, supplierId: true } }))
  assertPrices(context, { companyId: seen.companyId, siteId: seen.siteId, partyId: seen.supplierId }, 'Delivery')
  const { result } = await command(caller, { name: 'purchasing.priceAfter', idempotencyKey, input: { ...body, receiptId } }, async (tools) => {
    const { tx } = tools
    await tx.$queryRaw`SELECT id FROM "GoodsReceipt" WHERE id = ${receiptId}::uuid FOR UPDATE`
    const receipt = await tx.goodsReceipt.findUniqueOrThrow({ where: { id: receiptId }, select: { id: true, number: true, version: true, status: true, kind: true, companyId: true, siteId: true, supplierId: true, purchaseOrderId: true, lines: { orderBy: { seq: 'asc' } } } })
    if (receipt.status !== 'POSTED' || receipt.kind === 'CUSTOMER_SUPPLIED') throw new InvalidStateError(`Receipt ${receipt.number} takes no price.`)
    if (receipt.purchaseOrderId) throw new ConflictError(`The price of receipt ${receipt.number} was written meanwhile: read it again.`)
    if (receipt.version !== body.version) throw new ConflictError(`Receipt ${receipt.number} changed meanwhile: read it again.`)
    const prices = pricesOf(body, receipt.lines.map((line) => line.id))
    const items = new Map((await tx.item.findMany({ where: { id: { in: receipt.lines.map((line) => line.itemId) } }, select: ITEM_COLUMNS })).map((item) => [item.id, item]))
    const today = await companyDay(tx, receipt.companyId, tools.now)
    const place = { companyId: receipt.companyId, siteId: receipt.siteId, partyId: receipt.supplierId }
    const party = await tx.party.findUniqueOrThrow({ where: { id: receipt.supplierId }, select: PARTY_COLUMNS })
    // On hold or blocked: the goods are here and are owed all the same; who may pass a supplier's standing passes it with that reason.
    const standing = standingCheckOf(context, place, party, await companyZone(tx, receipt.companyId))
    if (standing) await passChecks(tools, [standing], { codes: [standing.code], reason: GOODS_ARE_HERE_REASON })
    const { orders, made } = await draftLines(
      tools,
      context,
      receipt.lines.map((line) => {
        const asked = pricedAs({ quantity: quantityText(line.quantity), uom: line.uom as Uom, baseQuantity: quantityText(line.baseQuantity) }, unitsOf(items.get(line.itemId)!))
        return { key: line.id, companyId: receipt.companyId, siteId: receipt.siteId, supplierId: receipt.supplierId, itemId: line.itemId, itemColourId: line.itemColourId, ...asked, needDate: today, unitPrice: prices.get(line.id)!, supplierArticleCode: null, supplierColourCode: null, requirement: null, audit: { receiptId: receipt.id, receiptLineId: line.id } }
      }),
      [{ supplierId: receipt.supplierId, siteId: receipt.siteId, purchaseOrderId: null }],
      'purchasing.orderNow',
      { source: 'OFFICE', ...(standing ? { standingPassed: new Set([receipt.supplierId]) } : {}), header: { requestedDate: today, internalNote: `Written afterwards for the goods of receipt ${receipt.number}.` } },
    )
    const order = orders[0]!
    const lines = new Map((await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: order.id }, select: { id: true, baseQuantity: true } })).map((line) => [line.id, line.baseQuantity]))
    for (const line of receipt.lines) {
      const own = made.find((entry) => entry.key === line.id)!
      if (!lines.get(own.purchaseOrderLineId)!.equals(line.baseQuantity)) throw new ConflictError(`Line ${line.seq} of receipt ${receipt.number} cannot be written on an order as it came: tell the office.`)
    }
    await tieGoods(tools, receipt, order, made.map((entry) => ({ receiptLineId: entry.key, orderLineId: entry.purchaseOrderLineId })))
    const gone = await letItGo(tools, context, order.id, GOODS_ARE_HERE, undefined)
    return { why: 'NO_ORDER' as const, order: gone.order, going: gone.going, pressId: null, waitsForYes: gone.waitsForYes }
  })
  return result
}

async function writePrices(caller: CommandCaller, orderId: string, body: PriceAfterBody, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const seen = await caller.withClient((db) => readOrder(db, orderId))
  if (!seen) throw new NotFoundError('Purchase order not found.')
  assertPrices(context, seen, 'Purchase order')
  const { result } = await command(caller, { name: 'purchasing.priceAfter', idempotencyKey, input: { ...body, purchaseOrderId: orderId } }, async (tools) => {
    await tools.tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${orderId}::uuid FOR UPDATE`
    const order = (await readOrder(tools.tx, orderId))!
    if (order.version !== body.version) throw new ConflictError(`Order ${order.number} changed meanwhile: read it again.`)
    const open = await tools.tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: order.id, unitPrice: 0, cancelledAt: null }, select: { id: true } })
    if (open.length === 0 || ['DRAFT', 'PENDING_APPROVAL', 'CANCELLED'].includes(order.status)) throw new InvalidStateError(`Order ${order.number} waits for no price.`)
    const prices = pricesOf(body, open.map((line) => line.id))
    const pressId = newId()
    tools.audit({ action: PRICE_GOING_ACTION, recordType: 'PurchaseOrder', recordId: order.id, companyId: order.companyId, siteId: order.siteId, after: { pressId, prices: [...prices].map(([lineId, unitPrice]) => ({ lineId, unitPrice: markMoney('cost', unitPrice) })) } })
    tools.emit({ type: 'purchase_order.price_going', subject: order.id, companyId: order.companyId, siteId: order.siteId, payload: { purchaseOrderId: order.id, number: order.number, pressId, askedById: context.actorId } })
    return { why: 'NO_PRICE' as const, order: headOf(order), going: { how: GOODS_ARE_HERE, goesAt: toUtcIso(orderGoesAt(tools.now)) }, pressId, waitsForYes: null }
  })
  return result
}

export async function writePriceAfter(caller: CommandCaller, body: PriceAfterBody, idempotencyKey?: string) {
  const which = await caller.withClient((db) => whichOf(db, body))
  return 'receiptId' in which ? writeOrder(caller, which.receiptId, body, idempotencyKey) : writePrices(caller, which.orderId, body, idempotencyKey)
}

const same = (row: { readonly after: unknown }, pressId: string): boolean => (row.after as { readonly pressId?: unknown } | null)?.pressId === pressId
/** Prices of a press: written already, or taken back. */
async function settledPress(db: Reader, orderId: string, pressId: string): Promise<'WRITTEN' | 'BACK' | null> {
  const rows = await db.auditLog.findMany({ where: { recordType: 'PurchaseOrder', recordId: orderId, action: { in: [PRICE_BACK_ACTION, 'purchasing.priced'] } }, select: { action: true, after: true } })
  const row = rows.find((entry) => same(entry, pressId))
  return row ? (row.action === PRICE_BACK_ACTION ? 'BACK' : 'WRITTEN') : null
}

/** The Undo: the order written afterwards is taken back and the goods wait for their price again; or the typed prices are never written. */
export async function priceBack(caller: CommandCaller, body: { readonly purchaseOrderId: string; readonly pressId?: string | undefined }, idempotencyKey?: string) {
  if (!body.pressId) return { order: (await orderBack(caller, body.purchaseOrderId, { back: 'LIST' }, idempotencyKey)).order }
  const { purchaseOrderId, pressId } = body
  const context = officeContextOf(caller)
  const seen = await caller.withClient((db) => readOrder(db, purchaseOrderId))
  if (!seen) throw new NotFoundError('Purchase order not found.')
  assertPrices(context, seen, 'Purchase order')
  const { result } = await command(caller, { name: 'purchasing.priceBack', idempotencyKey, input: body }, async (tools) => {
    await tools.tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${purchaseOrderId}::uuid FOR UPDATE`
    if ((await settledPress(tools.tx, purchaseOrderId, pressId)) === 'WRITTEN') {
      const words = `The prices of order ${seen.number} are written: what the invoice asks more or less is booked as its difference.`
      throw new DomainError('conflict', words, [{ path: 'refusal/PRICE_WRITTEN', message: words }])
    }
    tools.audit({ action: PRICE_BACK_ACTION, recordType: 'PurchaseOrder', recordId: seen.id, companyId: seen.companyId, siteId: seen.siteId, after: { pressId } })
    return { order: headOf((await readOrder(tools.tx, purchaseOrderId))!) }
  })
  return result
}

const payload = z.object({ purchaseOrderId: z.uuid(), number: z.string(), pressId: z.uuid(), askedById: z.uuid() })

/** The worker's half of NO_PRICE: the typed prices on the order's lines, once, as the person who typed them (their rights as they are now). */
export async function pricesGo(system: CommandCaller, event: { readonly payload: unknown }): Promise<'WRITTEN' | 'SETTLED'> {
  const { purchaseOrderId, pressId, askedById } = payload.parse(event.payload)
  const order = await system.withClient(async (db) => ((await settledPress(db, purchaseOrderId, pressId)) ? null : readOrder(db, purchaseOrderId)))
  if (!order) return 'SETTLED'
  const person = await asPerson(system, askedById, serverClock.now())
  assertPrices(officeContextOf(person), order, 'Purchase order')
  const { result } = await command(person, { name: 'purchasing.priceGoes', idempotencyKey: `price-goes-${pressId}`, input: { purchaseOrderId, pressId } }, async (tools): Promise<{ readonly went: 'WRITTEN' | 'SETTLED' }> => {
    const { tx } = tools
    await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${purchaseOrderId}::uuid FOR UPDATE`
    const nothing = (why: string): { readonly went: 'SETTLED' } => {
      tools.audit({ action: 'purchasing.priceNotWritten', recordType: 'PurchaseOrder', recordId: order.id, companyId: order.companyId, siteId: order.siteId, after: { pressId, why } })
      return { went: 'SETTLED' }
    }
    // Taken back in this very moment: that one won.
    if (await settledPress(tx, purchaseOrderId, pressId)) return nothing('TAKEN_BACK')
    const press = (await tx.auditLog.findMany({ where: { recordType: 'PurchaseOrder', recordId: purchaseOrderId, action: PRICE_GOING_ACTION }, select: { after: true } })).find((row) => same(row, pressId))
    const typed = ((press?.after as { readonly prices?: readonly { readonly lineId: string; readonly unitPrice: unknown }[] } | undefined)?.prices ?? []).map((row) => ({ lineId: row.lineId, unitPrice: isMarkedJson(row.unitPrice) ? String(row.unitPrice.value) : null }))
    const open = await tx.purchaseOrderLine.findMany({ where: { id: { in: typed.map((row) => row.lineId) }, purchaseOrderId, unitPrice: 0, cancelledAt: null }, select: { id: true, quantity: true } })
    // Priced by somebody else in the same seconds, or the lines are gone: what stands stays.
    if (open.length === 0) return nothing('PRICED_ALREADY')
    for (const line of open) {
      const unitPrice = typed.find((row) => row.lineId === line.id)!.unitPrice
      if (unitPrice === null || decimalOf(unitPrice).lte(0)) throw new Error(`price ${pressId} of line ${line.id} is not in the audit`)
      await tx.purchaseOrderLine.update({ where: { id: line.id }, data: { unitPrice, netAmount: lineAmount(quantityText(line.quantity), unitPrice, order.currency), version: { increment: 1 } }, select: { id: true } })
    }
    const netAmount = await refreshTotal(tools, purchaseOrderId)
    await tx.purchaseOrder.update({ where: { id: purchaseOrderId }, data: { version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: 'purchasing.priced', recordType: 'PurchaseOrder', recordId: order.id, companyId: order.companyId, siteId: order.siteId, before: { netAmount: markMoney('cost', order.netAmount) }, after: { pressId, netAmount: markMoney('cost', netAmount), lines: open.length } })
    tools.emit({ type: 'purchase_order.priced', subject: order.id, companyId: order.companyId, siteId: order.siteId, payload: { purchaseOrderId: order.id, number: order.number, lines: open.length } })
    return { went: 'WRITTEN' }
  })
  return result.went
}

export function pricesGoHandler(): EventHandler {
  return defineHandler({
    name: 'purchasing.pricesGo',
    events: ['purchase_order.price_going'],
    delayMs: orderWaitMs,
    async handle(event, { caller }) {
      const wait = orderWaitMs(event, serverClock.now())
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
      await pricesGo(caller, event)
    },
  })
}
