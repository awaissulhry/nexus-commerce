import type { Prisma } from '@nexus/factory-db'
import { said, inWords, ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { businessDate, businessDayRange, type BusinessDate } from '@nexus/factory-domain/core/time'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { PAYABLES_VIEW } from '@nexus/factory-domain/payables/permissions'
import { can } from '@nexus/factory-domain/core/permissions'
import { decimalOf, UOMS, type Uom } from '@nexus/factory-domain/product/units/units'
import { paidPerBase } from '@nexus/factory-domain/costing/ppv/rules'
import { inUnit, type PurchaseOrderStatus } from '@nexus/factory-domain/purchasing/orders'
import { newOrderProblem } from '@nexus/factory-domain/purchasing/suppliers-depth/rules'
import { PURCHASING_MANAGE, PURCHASING_SEND } from '@nexus/factory-domain/purchasing/permissions'
import { pairedLines, pricedAs, type PriceAfterWhy } from '@nexus/factory-domain/purchasing/price-after/price-after'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { groupToday, onItsClock } from '../../../core/today'
import { companyZone, companyZones } from '../../../core/zones'
import { orderWall } from '../orders'
import { lastPricesOf, priceOf, type PriceFrom } from '../order-now/window'
import { activeSourcesOf } from '../supplier-items/store'
import { assertMay, ITEM_COLUMNS, mayOn, officeContextOf, PARTY_COLUMNS, quantityText, seesCost, unitsOf, type Reader } from '../store'
import { standingOf } from '../suppliers-depth/store'
import { approverOf } from '../po-approvals/gate'
import { noOrderWhere } from './goods'
import { cameIn } from './month'
import { openPresses } from './press'
import { claimsAnswered, type Answered } from './replacement'

/**
 * GET /purchasing/price-after: goods that are in stock and whose price nobody wrote yet, the newest first (factory-domain purchasing/price-after).
 * GET /purchasing/price-after/window: one of them, line by line, with the price this supplier had agreed, asked last or we usually pay; with an
 * invoice that is here, the invoice's own price.
 */

const PAGE = 100
const FIRST_THINGS = 3
/** How long an invoice may still turn out to be for new goods that came for bad ones. */
const NEW_GOODS_DAYS = 180
/** An order the supplier has: what came of it without a price waits for one. */
export const WENT = ['SENT', 'CONFIRMED', 'CHANGES_PROPOSED', 'PARTLY_RECEIVED', 'RECEIVED', 'CLOSED'] as const satisfies readonly PurchaseOrderStatus[]

/** Who writes a purchase price: buys, sends orders and sees costs. */
export function assertPrices(context: OfficeContext, scope: { readonly companyId: string; readonly siteId: string; readonly partyId: string }, what: string): void {
  assertMay(context, PURCHASING_MANAGE, scope, what)
  assertMay(context, PURCHASING_SEND, scope, what)
  if (!seesCost(context)) throw new ForbiddenError()
}

const THING = { quantity: true, uom: true, item: { select: { name: true, kind: true } }, itemColour: { select: { name: true } } } as const
type Thing = { readonly quantity: { toString(): string }; readonly uom: string; readonly item: { readonly name: string; readonly kind: string }; readonly itemColour: { readonly name: string } | null; readonly hides?: number | null }
const firstOf = (lines: readonly Thing[]) => lines.slice(0, FIRST_THINGS).map((line) => ({ name: line.item.name, kind: line.item.kind, colour: line.itemColour?.name ?? null, quantity: quantityText(line.quantity as never), uom: line.uom as Uom, hides: line.hides ?? null }))

export async function priceAfterList(caller: CommandCaller, query: { readonly companyId?: string | undefined; readonly supplierId?: string | undefined; readonly until?: BusinessDate | undefined }) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  if (!seesCost(context)) throw new ForbiddenError()
  return caller.withClient(async (db) => {
    const place = query.companyId ? { companyId: query.companyId } : {}
    const party = { select: { legalName: true, tradeName: true } }
    // What was in stock at the end of a day: each move on the clock of its company.
    const inStock: Prisma.GoodsReceiptLineWhereInput = query.until === undefined ? {} : cameIn(onItsClock<Prisma.StockMoveWhereInput>(await groupToday(db, serverClock.now()), (_day, zone) => ({ occurredAt: { lt: businessDayRange(query.until!, zone).end } })))
    const until: Prisma.GoodsReceiptWhereInput = query.until === undefined ? {} : { lines: { some: inStock } }
    const receipts = await db.goodsReceipt.findMany({
      where: { AND: [noOrderWhere(actor), place, query.supplierId ? { supplierId: query.supplierId } : {}, until] },
      orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
      take: PAGE + 1,
      select: { id: true, number: true, companyId: true, siteId: true, supplierId: true, receivedAt: true, supplier: party, lines: { orderBy: { seq: 'asc' }, select: { id: true, hideCount: true, ...THING } } },
    })
    const came: Prisma.GoodsReceiptWhereInput = { AND: [{ status: 'POSTED' }, until] }
    // Beside an invoice of one supplier also the goods of the last months that nothing is paid for (a present, new goods for bad ones): this may be their invoice after all.
    const lately = new Date(serverClock.now().getTime() - NEW_GOODS_DAYS * 86_400_000)
    const waits: Prisma.PurchaseOrderLineWhereInput = query.supplierId ? { OR: [{ noInvoice: null }, { noInvoice: { not: null }, receiptLines: { some: { receipt: { is: { receivedAt: { gte: lately } } } } } }] } : { noInvoice: null }
    const noPrice: Prisma.PurchaseOrderLineWhereInput = { unitPrice: 0, ...waits, cancelledAt: null, receiptLines: { some: { ...inStock, receipt: { is: { status: 'POSTED' } } } } }
    const orders = await db.purchaseOrder.findMany({
      where: { AND: [orderWall(actor), place, query.supplierId ? { partyId: query.supplierId } : {}, { status: { in: [...WENT] }, lines: { some: noPrice } }] },
      orderBy: [{ orderDate: 'desc' }, { id: 'desc' }],
      take: PAGE + 1,
      select: {
        id: true, number: true, status: true, version: true, companyId: true, siteId: true, partyId: true, party,
        lines: { where: noPrice, orderBy: { seq: 'asc' }, select: { id: true, estimatedHides: true, noInvoice: true, replacesClaim: { select: { number: true } }, ...THING, receiptLines: { where: { receipt: came }, select: { id: true } } } },
        goodsReceipts: { where: came, orderBy: { receivedAt: 'desc' }, take: 1, select: { id: true, number: true, receivedAt: true } },
      },
    })
    const zoneOf = await companyZones(db)
    const may = (row: { readonly companyId: string; readonly siteId: string }, partyId: string) => mayOn(context, PURCHASING_MANAGE, { ...row, partyId }) && mayOn(context, PURCHASING_SEND, { ...row, partyId })
    // Prices that are typed and wait: for the end of the Undo, or for the yes of the person a rule names.
    const presses = await openPresses(db, orders.map((row) => row.id))
    const tasks = await db.approvalTask.findMany({ where: { id: { in: [...presses.values()].flatMap((press) => (press.taskId ? [press.taskId] : [])) } }, select: { id: true, approverRoleId: true, approverUserId: true } })
    const waitsOf = async (orderId: string) => {
      const press = presses.get(orderId)
      const task = tasks.find((row) => row.id === press?.taskId)
      return press ? { pressId: press.pressId, approver: task ? ((await approverOf(db, task))?.name ?? null) : null, forYes: task !== undefined } : null
    }
    const typedOf = new Map(await Promise.all([...presses.keys()].map(async (orderId) => [orderId, await waitsOf(orderId)] as const)))
    const nameOf = (row: { readonly legalName: string; readonly tradeName: string | null }): string => row.tradeName ?? row.legalName
    const waiting = [
      ...receipts.filter((row) => may(row, row.supplierId)).map((row) => ({
        why: 'NO_ORDER' as PriceAfterWhy, at: row.receivedAt, receipt: { id: row.id, name: row.number }, order: null, companyId: row.companyId, supplier: { id: row.supplierId, name: nameOf(row.supplier) },
        cameOn: businessDate(row.receivedAt, zoneOf(row.companyId)), things: row.lines.length, first: firstOf(row.lines.map((line) => ({ ...line, hides: line.hideCount }))), typed: null, replaces: null as string | null, present: false,
      })),
      ...orders.filter((row) => may(row, row.partyId)).map((row) => ({
        why: 'NO_PRICE' as PriceAfterWhy, at: row.goodsReceipts[0]!.receivedAt, receipt: { id: row.goodsReceipts[0]!.id, name: row.goodsReceipts[0]!.number }, order: { id: row.id, number: row.number, status: row.status as PurchaseOrderStatus, version: row.version },
        companyId: row.companyId, supplier: { id: row.partyId, name: nameOf(row.party) }, cameOn: businessDate(row.goodsReceipts[0]!.receivedAt, zoneOf(row.companyId)), things: row.lines.length,
        first: firstOf(row.lines.map((line) => ({ ...line, hides: line.estimatedHides }))), typed: typedOf.get(row.id) ?? null, replaces: row.lines.every((line) => line.replacesClaim !== null) ? (row.lines[0]?.replacesClaim?.number ?? null) : null,
        present: row.lines.every((line) => line.noInvoice === 'GIFT'),
      })),
    ].sort((a, b) => b.at.getTime() - a.at.getTime())
    return { waiting: waiting.slice(0, PAGE).map(({ at: _at, ...row }) => row), more: waiting.length > PAGE || receipts.length > PAGE || orders.length > PAGE }
  })
}

/** What the supplier's invoice asks per unit for a material: its net amount over its quantity, when the invoice names the material by our name or its own. */
async function invoicePrices(db: Reader, context: OfficeContext, invoiceId: string, scope: { readonly companyId: string; readonly partyId: string }) {
  const invoice = isUuid(invoiceId) ? await db.supplierInvoice.findUnique({ where: { id: invoiceId }, select: { companyId: true, partyId: true, currency: true, lines: { where: { kind: 'GOODS' }, orderBy: { seq: 'asc' }, select: { id: true, description: true, itemCode: true, quantity: true, uom: true, netAmount: true } } } }) : null
  if (!invoice || !can(actorOf(context), PAYABLES_VIEW, { companyId: invoice.companyId, partyId: invoice.partyId })) throw new NotFoundError('Invoice not found.', 'La fattura non si trova.')
  return invoice.companyId === scope.companyId && invoice.partyId === scope.partyId ? invoice : null
}

export interface Which {
  readonly receiptId?: string | undefined
  readonly purchaseOrderId?: string | undefined
}

/** The goods or the order a person means: the receipt when it has no order, else its order. */
export async function whichOf(db: Reader, which: Which): Promise<{ readonly receiptId: string } | { readonly orderId: string }> {
  if ((which.receiptId === undefined) === (which.purchaseOrderId === undefined)) throw new ValidationError('Name the delivery or the order.', [{ path: 'query/receiptId', ...inWords('One of the two.', 'Uno dei due.') }], 'Scegli la consegna o l’ordine.')
  if (which.purchaseOrderId !== undefined) return { orderId: which.purchaseOrderId }
  const receipt = await db.goodsReceipt.findUnique({ where: { id: which.receiptId! }, select: { status: true, kind: true, purchaseOrderId: true } })
  if (!receipt || receipt.status !== 'POSTED' || receipt.kind === 'CUSTOMER_SUPPLIED') throw new NotFoundError('Delivery not found.', 'La consegna non si trova.')
  return receipt.purchaseOrderId ? { orderId: receipt.purchaseOrderId } : { receiptId: which.receiptId! }
}

/** The claim these goods answer, for the window: what is still owed, and what they are worth per unit of the window. */
function replacesView(found: Answered | undefined, quantity: string, baseQuantity: string, owedUom: Uom) {
  if (!found) return null
  const { claim, replaces } = found
  const worth = replaces.fits ? decimalOf(replaces.worthPerBase).times(decimalOf(baseQuantity)).dividedBy(decimalOf(quantity)).toFixed(6) : null
  return { claim, owed: replaces.owed, owedUom, not: replaces.fits ? null : replaces.why, worth: asMoney('cost', worth) }
}

export async function priceAfterWindow(caller: CommandCaller, query: Which & { readonly invoiceId?: string | undefined }) {
  const context = officeContextOf(caller)
  return caller.withClient(async (db) => {
    const which = await whichOf(db, query)
    const receipt = 'receiptId' in which ? await db.goodsReceipt.findUniqueOrThrow({ where: { id: which.receiptId }, select: { id: true, number: true, version: true, companyId: true, siteId: true, supplierId: true, receivedAt: true, lines: { orderBy: { seq: 'asc' } } } }) : null
    const order =
      'orderId' in which
        ? await db.purchaseOrder.findUnique({
            where: { id: which.orderId },
            select: { id: true, number: true, status: true, version: true, companyId: true, siteId: true, partyId: true, currency: true, lines: { where: { unitPrice: 0, cancelledAt: null, ...(query.invoiceId ? {} : { noInvoice: null }) }, orderBy: { seq: 'asc' }, include: { receiptLines: { select: { hideCount: true } }, replacesClaim: { select: { id: true, number: true } } } }, goodsReceipts: { where: { status: 'POSTED' }, orderBy: { receivedAt: 'desc' }, take: 1, select: { receivedAt: true } } },
          })
        : null
    const scope = receipt ? { companyId: receipt.companyId, siteId: receipt.siteId, partyId: receipt.supplierId } : order ? { companyId: order.companyId, siteId: order.siteId, partyId: order.partyId } : null
    if (!scope) throw new NotFoundError('Purchase order not found.', 'L’ordine d’acquisto non si trova.')
    assertPrices(context, scope, receipt ? 'Delivery' : 'Purchase order')
    const party = await db.party.findUniqueOrThrow({ where: { id: scope.partyId }, select: { ...PARTY_COLUMNS, tradeName: true } })
    const currency = order?.currency ?? party.currency
    const rows = receipt ? receipt.lines : order!.lines
    const items = new Map((await db.item.findMany({ where: { id: { in: rows.map((line) => line.itemId) } }, select: ITEM_COLUMNS })).map((item) => [item.id, item]))
    const colours = new Map((await db.itemColour.findMany({ where: { id: { in: rows.flatMap((line) => (line.itemColourId ? [line.itemColourId] : [])) } }, select: { id: true, name: true } })).map((row) => [row.id, row]))
    const sources = await activeSourcesOf(db, [...items.keys()])
    const last = await lastPricesOf(db, scope.partyId, currency, [...items.keys()])
    const invoice = query.invoiceId ? await invoicePrices(db, context, query.invoiceId, scope) : null
    const pairs = invoice && invoice.currency === currency ? pairedLines(invoice.lines.map((entry) => ({ ...entry, quantity: entry.quantity?.toString() ?? null })), rows.map((line) => ({ id: line.id, names: [items.get(line.itemId)!.code, items.get(line.itemId)!.name, items.get(line.itemId)!.supplierArticleCode], colour: line.itemColourId ? (colours.get(line.itemColourId)?.name ?? null) : null, quantity: line.quantity.toString() }))) : new Map<string, string>()
    const things = receipt
      ? receipt.lines.map((line) => ({ id: line.id, itemId: line.itemId, itemColourId: line.itemColourId, quantity: line.baseQuantity.toString(), hides: line.hideCount ?? 0 }))
      : order!.lines.filter((line) => line.noInvoice === null).map((line) => ({ id: line.id, itemId: line.itemId, itemColourId: line.itemColourId, quantity: line.baseQuantity.toString(), hides: line.receiptLines.reduce((sum, came) => sum + (came.hideCount ?? 0), 0) }))
    const answered = await claimsAnswered(db, scope, things)
    const zone = await companyZone(db, scope.companyId)
    const cameAt = receipt?.receivedAt ?? order?.goodsReceipts[0]?.receivedAt ?? null
    return {
      why: (receipt ? 'NO_ORDER' : 'NO_PRICE') as PriceAfterWhy,
      receipt: receipt ? { id: receipt.id, name: receipt.number, version: receipt.version } : null,
      order: order ? { id: order.id, number: order.number, status: order.status as PurchaseOrderStatus, version: order.version } : null,
      companyId: scope.companyId,
      supplier: { id: party.id, name: party.tradeName ?? party.legalName },
      currency,
      cameOn: cameAt ? businessDate(cameAt, zone) : null,
      standing: party.status === 'BLOCKED' ? said(`${party.legalName} is blocked.`, `${party.legalName} è bloccato.`) : newOrderProblem(standingOf(party, zone)),
      lines: rows.map((line) => {
        const item = items.get(line.itemId)!
        const asked = receipt ? pricedAs({ quantity: quantityText(line.quantity), uom: line.uom as Uom, baseQuantity: quantityText(line.baseQuantity) }, unitsOf(item)) : { quantity: quantityText(line.quantity), uom: line.uom as Uom }
        const known: { readonly unitPrice: string | null; readonly from: PriceFrom | 'INVOICE' | null } = priceOf({ companyId: scope.companyId, supplierId: scope.partyId, item, colourId: line.itemColourId, uom: asked.uom, currency, sources, last })
        // The invoice's line of this very thing, when one surely is.
        const theirs = invoice?.lines.find((entry) => entry.id === pairs.get(line.id)) ?? null
        const paid = theirs && theirs.netAmount > 0 && theirs.quantity ? paidPerBase(theirs.netAmount, currency, theirs.quantity.toString()) : null
        const inTheir = theirs?.uom && (UOMS as readonly string[]).includes(theirs.uom) ? (theirs.uom as Uom) : asked.uom
        const said = paid ? inUnit({ quantity: '1', unitPrice: paid }, inTheir, asked.uom, unitsOf(item)) : null
        const price = said ? { unitPrice: said.unitPrice, from: 'INVOICE' as const } : known
        return { id: line.id, item: { id: item.id, code: item.code, name: item.name, kind: item.kind }, colour: line.itemColourId ? (colours.get(line.itemColourId) ?? null) : null, ...asked, unitPrice: asMoney('cost', price.unitPrice), priceFrom: price.from, replaces: replacesView(answered.get(line.id), asked.quantity, line.baseQuantity.toString(), item.baseUom), stands: 'noInvoice' in line ? line.noInvoice : null}
      }),
    }
  })
}
