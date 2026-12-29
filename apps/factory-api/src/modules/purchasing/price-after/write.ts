import type { Prisma } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import type { CurrencyCode } from '@nexus/factory-domain/core/money'
import { said, inWords, ConflictError, DomainError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { markMoney } from '@nexus/factory-domain/money/marked'
import { decimalOf, type Uom } from '@nexus/factory-domain/product/units/units'
import { orderGoesAt, orderWaitMs } from '@nexus/factory-domain/purchasing/order-now/order-now'
import { lineAmount, type PurchaseOrderStatus } from '@nexus/factory-domain/purchasing/orders'
import { valueText } from '@nexus/factory-domain/purchasing/po-approvals/approvals'
import { GOODS_ARE_HERE, GOODS_ARE_HERE_REASON, priceIsKnown, pricedAs, type NoInvoice } from '@nexus/factory-domain/purchasing/price-after/price-after'
import { z } from 'zod'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { companyDay, companyZone } from '../../../core/zones'
import { defineHandler, type EventHandler } from '../../../platform/outbox/dispatch'
import { askApproval, withdrawPending } from '../../../platform/approvals/engine'
import { passChecks } from '../../../platform/overrides/overrides'
import { draftLines } from '../from-plan'
import { letItGo, orderBack } from '../order-now/order'
import { refreshTotal, standingCheckOf } from '../orders'
import { asPerson } from '../po-approvals/approved-send'
import { wouldAsk } from '../po-approvals/gate'
import { ITEM_COLUMNS, officeContextOf, PARTY_COLUMNS, quantityText, readOrder, unitsOf, type Reader } from '../store'
import { tieGoods } from './goods'
import { assertPrices, WENT, whichOf, type Which } from './list'
import { takeReplacement, type Came } from './replacement'
import { openPress, PRICE_BACK_ACTION, PRICE_GOING_ACTION, PRICE_NOT_WRITTEN_ACTION, PRICE_WAITS_ACTION, PRICE_WRITTEN_ACTION, settledPress, type TypedPrice } from './press'

/**
 * POST /purchasing/price-after: the price of goods that are here (factory-domain purchasing/price-after).
 *
 *   NO_ORDER   ONE command: the receipt locked at the version read; a draft of exactly what came, at the prices typed; the receipt names it; it goes
 *              in some seconds as "here already" (../order-now): nothing is sent, a rule's second yes is asked, and it is RECEIVED with the send
 *   NO_PRICE   ONE command that keeps the prices; the worker writes them on the order's lines when the Undo is over, as the person who typed them;
 *              a rule that asks a second person for an order of that value asks first, and its yes writes them
 *
 * Either way ./value.ts gives the goods their value then. POST /purchasing/price-after/back is the Undo.
 */

export interface PriceAfterBody extends Which {
  readonly version: number
  /** Each thing with its price, or why no invoice comes for it (and which claim it answers). */
  readonly lines: readonly { readonly id: string; readonly unitPrice?: string | undefined; readonly noInvoice?: NoInvoice | undefined; readonly claimId?: string | undefined }[]
}

type Said = Omit<TypedPrice, 'lineId'>

/** Kept beside an order written afterwards: no invoice comes for this line, and why. */
const NO_INVOICE_ACTION = 'purchasing.noInvoice'
/** The office's note on an order that is written after its goods came, in the language of the company. */
const AFTERWARDS = {
  en: (receipt: string) => `Written afterwards for the goods of receipt ${receipt}.`,
  it: (receipt: string) => `Scritto dopo, per la merce del ricevimento ${receipt}.`,
}
/** A line that waits for its price, and one nothing is paid for: it gets a price when an invoice comes after all. */
const STILL_OPEN = { unitPrice: 0, cancelledAt: null } satisfies Prisma.PurchaseOrderLineWhereInput

/** Every line once, each with a price above 0, or with the reason why nothing is paid for it: a price left out would say 0 for ever. `may`: said again if the person wants (goods that are paid after all). */
function pricesOf(body: PriceAfterBody, lineIds: readonly string[], may: readonly string[] = []): Map<string, Said> {
  const issues: Issue[] = []
  const prices = new Map<string, Said>()
  body.lines.forEach((line, index) => {
    if ((!lineIds.includes(line.id) && !may.includes(line.id)) || prices.has(line.id)) issues.push({ path: `body/lines/${index}/id`, ...inWords('Not a thing of these goods, or twice.', 'Una di queste cose non è di questa merce, o c’è due volte.') })
    else if (line.noInvoice !== undefined && line.unitPrice !== undefined) issues.push({ path: `body/lines/${index}/unitPrice`, ...inWords('A price, or why nothing is paid: one of the two.', 'Un prezzo, o perché non si paga niente: uno dei due.') })
    else if (line.noInvoice !== undefined && may.includes(line.id)) issues.push({ path: `body/lines/${index}/noInvoice`, ...inWords('It is said already that nothing is paid for it: it takes a price, or stays.', 'È già scritto che non si paga niente: scrivi un prezzo, o lascialo così.') })
    else if ((line.noInvoice === 'REPLACEMENT') !== (line.claimId !== undefined)) issues.push({ path: `body/lines/${index}/claimId`, ...inWords('New goods name the claim they answer.', 'Se è merce nuova, scegli la contestazione a cui risponde.') })
    else if (line.noInvoice === undefined && !priceIsKnown(line.unitPrice)) issues.push({ path: `body/lines/${index}/unitPrice`, ...inWords('A price above 0.', 'Un prezzo sopra 0.') })
    prices.set(line.id, line.noInvoice === undefined ? { unitPrice: line.unitPrice ?? '' } : { unitPrice: '0', noInvoice: line.noInvoice, claimId: line.claimId ?? null })
  })
  if (issues.length === 0 && lineIds.some((id) => !prices.has(id))) issues.push({ path: 'body/lines', ...inWords('Every thing needs its price.', 'Ogni cosa ha bisogno del suo prezzo.') })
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
    if (receipt.status !== 'POSTED' || receipt.kind === 'CUSTOMER_SUPPLIED') throw new InvalidStateError(`Receipt ${receipt.number} takes no price.`, `Il ricevimento ${receipt.number} non prende un prezzo.`)
    if (receipt.purchaseOrderId) throw new ConflictError(`The price of receipt ${receipt.number} was written meanwhile: read it again.`, `Il prezzo del ricevimento ${receipt.number} è stato scritto nel frattempo: rileggilo.`)
    if (receipt.version !== body.version) throw new ConflictError(`Receipt ${receipt.number} changed meanwhile: read it again.`, `Il ricevimento ${receipt.number} è cambiato nel frattempo: rileggilo.`)
    const prices = pricesOf(body, receipt.lines.map((line) => line.id))
    const items = new Map((await tx.item.findMany({ where: { id: { in: receipt.lines.map((line) => line.itemId) } }, select: ITEM_COLUMNS })).map((item) => [item.id, item]))
    const today = await companyDay(tx, receipt.companyId, tools.now)
    const place = { companyId: receipt.companyId, siteId: receipt.siteId, partyId: receipt.supplierId }
    const party = await tx.party.findUniqueOrThrow({ where: { id: receipt.supplierId }, select: PARTY_COLUMNS })
    // On hold or blocked: the goods are here and are owed all the same; who may pass a supplier's standing passes it with that reason.
    const standing = standingCheckOf(context, place, party, await companyZone(tx, receipt.companyId))
    if (standing) await passChecks(tools, [standing], { codes: [standing.code], reason: GOODS_ARE_HERE_REASON })
    const language = (await tx.company.findUnique({ where: { id: receipt.companyId }, select: { locale: true } }))?.locale === 'en' ? 'en' : 'it'
    const { orders, made } = await draftLines(
      tools,
      context,
      receipt.lines.map((line) => {
        const asked = pricedAs({ quantity: quantityText(line.quantity), uom: line.uom as Uom, baseQuantity: quantityText(line.baseQuantity) }, unitsOf(items.get(line.itemId)!))
        return { key: line.id, companyId: receipt.companyId, siteId: receipt.siteId, supplierId: receipt.supplierId, itemId: line.itemId, itemColourId: line.itemColourId, ...asked, needDate: today, unitPrice: prices.get(line.id)!.unitPrice, supplierArticleCode: null, supplierColourCode: null, requirement: null, audit: { receiptId: receipt.id, receiptLineId: line.id } }
      }),
      [{ supplierId: receipt.supplierId, siteId: receipt.siteId, purchaseOrderId: null }],
      'purchasing.orderNow',
      { source: 'OFFICE', ...(standing ? { standingPassed: new Set([receipt.supplierId]) } : {}), header: { requestedDate: today, internalNote: AFTERWARDS[language](receipt.number) } },
    )
    const order = orders[0]!
    const lines = new Map((await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: order.id }, select: { id: true, baseQuantity: true } })).map((line) => [line.id, line.baseQuantity]))
    for (const line of receipt.lines) {
      const own = made.find((entry) => entry.key === line.id)!
      if (!lines.get(own.purchaseOrderLineId)!.equals(line.baseQuantity)) throw new ConflictError(`Line ${line.seq} of receipt ${receipt.number} cannot be written on an order as it came: tell the office.`, `La riga ${line.seq} del ricevimento ${receipt.number} non si può scrivere in un ordine così com’è arrivata: dillo all’ufficio.`)
    }
    await tieGoods(tools, receipt, order, made.map((entry) => ({ receiptLineId: entry.key, orderLineId: entry.purchaseOrderLineId })))
    for (const line of receipt.lines) {
      const said = prices.get(line.id)!
      if (!said.noInvoice) continue
      const id = made.find((entry) => entry.key === line.id)!.purchaseOrderLineId
      const worth = await worthOf(tools, place, said, { id, itemId: line.itemId, itemColourId: line.itemColourId, quantity: line.baseQuantity.toString(), hides: line.hideCount ?? 0 })
      await tx.purchaseOrderLine.update({ where: { id }, data: { noInvoice: said.noInvoice, worthPerBase: worth, replacesClaimId: said.claimId ?? null, version: { increment: 1 } }, select: { id: true } })
      tools.audit({ action: NO_INVOICE_ACTION, recordType: 'PurchaseOrder', recordId: order.id, companyId: receipt.companyId, siteId: receipt.siteId, after: { lineId: id, noInvoice: said.noInvoice, claimId: said.claimId ?? null, worthPerBase: markMoney('cost', worth) } })
    }
    const gone = await letItGo(tools, context, order.id, GOODS_ARE_HERE, undefined)
    return { why: 'NO_ORDER' as const, order: gone.order, going: { how: GOODS_ARE_HERE as typeof GOODS_ARE_HERE, goesAt: gone.going.goesAt }, pressId: null, waitsForYes: gone.waitsForYes }
  })
  return result
}

const OPEN_LINE = { id: true, noInvoice: true, quantity: true, itemId: true, itemColourId: true, baseQuantity: true, receiptLines: { select: { hideCount: true } } } as const satisfies Prisma.PurchaseOrderLineSelect
const thingOf = (line: Prisma.PurchaseOrderLineGetPayload<{ select: typeof OPEN_LINE }>): Came => ({ id: line.id, itemId: line.itemId, itemColourId: line.itemColourId, quantity: line.baseQuantity.toString(), hides: line.receiptLines.reduce((sum, receipt) => sum + (receipt.hideCount ?? 0), 0) })

/** What goods are worth that nobody pays: a present nothing, new goods for bad ones what those were (./replacement). */
const worthOf = async (tools: CommandTools, scope: { readonly companyId: string; readonly siteId: string; readonly partyId: string }, said: Said, thing: Came): Promise<string> => (said.noInvoice === 'REPLACEMENT' ? takeReplacement(tools, { companyId: scope.companyId, siteId: scope.siteId, partyId: scope.partyId }, said.claimId!, thing) : '0')

async function writePrices(caller: CommandCaller, orderId: string, body: PriceAfterBody, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const seen = await caller.withClient((db) => readOrder(db, orderId))
  if (!seen) throw new NotFoundError('Purchase order not found.', 'L’ordine d’acquisto non si trova.')
  assertPrices(context, seen, 'Purchase order')
  const { result } = await command(caller, { name: 'purchasing.priceAfter', idempotencyKey, input: { ...body, purchaseOrderId: orderId } }, async (tools) => {
    await tools.tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${orderId}::uuid FOR UPDATE`
    const order = (await readOrder(tools.tx, orderId))!
    if (order.version !== body.version) throw new ConflictError(`Order ${order.number} changed meanwhile: read it again.`, `L’ordine ${order.number} è cambiato nel frattempo: rileggilo.`)
    const open = await tools.tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: order.id, ...STILL_OPEN }, select: OPEN_LINE })
    if (open.length === 0 || ['DRAFT', 'PENDING_APPROVAL', 'CANCELLED'].includes(order.status)) throw new InvalidStateError(`Order ${order.number} waits for no price.`, `L’ordine ${order.number} non aspetta un prezzo.`)
    // One press at a time: a second one would ask a second yes for the same goods.
    if (await openPress(tools.tx, order.id)) throw new ConflictError(`The prices of order ${order.number} are typed already: read it again.`, `I prezzi dell’ordine ${order.number} sono già scritti: rileggilo.`)
    const of = (answered: boolean) => open.filter((line) => (line.noInvoice !== null) === answered).map((line) => line.id)
    const prices = pricesOf(body, of(false), of(true))
    const pressId = newId()
    // A claim that waits for none of these goods any more says so now, not after the Undo.
    for (const line of open) {
      const said = prices.get(line.id)
      if (said?.noInvoice === 'REPLACEMENT') await worthOf(tools, order, said, thingOf(line))
    }
    // The rule that would have asked a second person for an order of this value asks now that the value is known; it is said before the Undo is over.
    const asks = await wouldAsk(tools.tx, order.id, context.actorId, tools.now, [...prices].map(([lineId, said]) => ({ lineId, unitPrice: said.unitPrice })))
    if (asks?.namesYou) {
      const words = said('A rule wants a second person to say yes to an order of this value, and it names only you: ask somebody else to write the price, or change the rule.', 'Una regola vuole il sì di una seconda persona per un ordine di questo valore, e dice solo il tuo nome: fai scrivere il prezzo a un altro, o cambia la regola.')
      throw new DomainError('conflict', words, [{ path: 'refusal/NO_APPROVER', message: words }])
    }
    tools.audit({ action: PRICE_GOING_ACTION, recordType: 'PurchaseOrder', recordId: order.id, companyId: order.companyId, siteId: order.siteId, after: { pressId, typed: [...prices].map(([lineId, said]) => ({ lineId, unitPrice: markMoney('cost', said.unitPrice), ...(said.noInvoice ? { noInvoice: said.noInvoice, claimId: said.claimId ?? undefined } : {}) })) } })
    tools.emit({ type: 'purchase_order.price_going', subject: order.id, companyId: order.companyId, siteId: order.siteId, payload: { purchaseOrderId: order.id, number: order.number, pressId, askedById: context.actorId } })
    return { why: 'NO_PRICE' as const, order: headOf(order), going: { how: GOODS_ARE_HERE as typeof GOODS_ARE_HERE, goesAt: toUtcIso(orderGoesAt(tools.now)) }, pressId, waitsForYes: asks ? { approver: asks.approver?.name ?? null } : null }
  })
  return result
}

export async function writePriceAfter(caller: CommandCaller, body: PriceAfterBody, idempotencyKey?: string) {
  const which = await caller.withClient((db) => whichOf(db, body))
  return 'receiptId' in which ? writeOrder(caller, which.receiptId, body, idempotencyKey) : writePrices(caller, which.orderId, body, idempotencyKey)
}

/** The Undo: the order written afterwards is taken back and the goods wait for their price again; or the typed prices are never written. */
export async function priceBack(caller: CommandCaller, body: { readonly purchaseOrderId: string; readonly pressId?: string | undefined }, idempotencyKey?: string) {
  if (!body.pressId) return { order: (await orderBack(caller, body.purchaseOrderId, { back: 'LIST' }, idempotencyKey)).order }
  const { purchaseOrderId, pressId } = body
  const context = officeContextOf(caller)
  const seen = await caller.withClient((db) => readOrder(db, purchaseOrderId))
  if (!seen) throw new NotFoundError('Purchase order not found.', 'L’ordine d’acquisto non si trova.')
  assertPrices(context, seen, 'Purchase order')
  const { result } = await command(caller, { name: 'purchasing.priceBack', idempotencyKey, input: body }, async (tools) => {
    await tools.tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${purchaseOrderId}::uuid FOR UPDATE`
    if ((await settledPress(tools.tx, purchaseOrderId, pressId)) === 'WRITTEN') {
      const words = said(`The prices of order ${seen.number} are written: what the invoice asks more or less is booked as its difference.`, `I prezzi dell’ordine ${seen.number} sono scritti: se la fattura chiede di più o di meno, la differenza si segna da sola.`)
      throw new DomainError('conflict', words, [{ path: 'refusal/PRICE_WRITTEN', message: words }])
    }
    // A request that waits with this press is taken back with it, and says so itself (./press.ts pricesRefused).
    const press = await openPress(tools.tx, purchaseOrderId, pressId)
    const asked = press?.taskId ? await withdrawPending(tools, { kind: 'PURCHASE_ORDER', recordId: seen.id, byId: context.actorId }) : 0
    if (asked === 0) tools.audit({ action: PRICE_BACK_ACTION, recordType: 'PurchaseOrder', recordId: seen.id, companyId: seen.companyId, siteId: seen.siteId, after: { pressId } })
    return { order: headOf((await readOrder(tools.tx, purchaseOrderId))!) }
  })
  return result
}

const payload = z.object({ purchaseOrderId: z.uuid(), number: z.string(), pressId: z.uuid(), askedById: z.uuid(), approvedTaskId: z.uuid().optional() })

/** The order's value once these prices are written. */
async function valueWith(db: Reader, orderId: string, typed: readonly TypedPrice[], currency: CurrencyCode): Promise<number> {
  const lines = await db.purchaseOrderLine.findMany({ where: { purchaseOrderId: orderId, cancelledAt: null }, select: { id: true, quantity: true, netAmount: true } })
  return lines.reduce((sum, line) => {
    const price = typed.find((row) => row.lineId === line.id)
    return sum + (price ? lineAmount(quantityText(line.quantity), price.unitPrice, currency) : line.netAmount)
  }, 0)
}

/**
 * The worker's half of NO_PRICE: the typed prices on the order's lines, once, as the person who typed them (their rights as they are now). A rule that
 * holds for the order's value with them asks its second person first: WAITS; the yes comes back here with its request (./press.ts pricesApproved).
 */
export async function pricesGo(system: CommandCaller, event: { readonly payload: unknown }): Promise<'WRITTEN' | 'WAITS' | 'SETTLED'> {
  const { purchaseOrderId, pressId, askedById, approvedTaskId } = payload.parse(event.payload)
  const order = await system.withClient(async (db) => ((await settledPress(db, purchaseOrderId, pressId)) ? null : readOrder(db, purchaseOrderId)))
  if (!order) return 'SETTLED'
  const notWritten = async (why: 'NO_RIGHT' | 'CLAIM_SETTLED'): Promise<'SETTLED'> => {
    await command(system, { name: 'purchasing.priceNotWritten', idempotencyKey: `price-not-written-${approvedTaskId ?? pressId}`, input: { purchaseOrderId, pressId, why } }, async (tools) => {
      tools.audit({ action: PRICE_NOT_WRITTEN_ACTION, recordType: 'PurchaseOrder', recordId: order.id, companyId: order.companyId, siteId: order.siteId, after: { pressId, why } })
      return { went: 'SETTLED' as const }
    })
    return 'SETTLED'
  }
  const person = await asPerson(system, askedById, serverClock.now())
  try {
    assertPrices(officeContextOf(person), order, 'Purchase order')
  } catch (error) {
    if (!(error instanceof ForbiddenError || error instanceof NotFoundError)) throw error
    // They may not write prices any more: the goods wait for one again, for somebody who may.
    return notWritten('NO_RIGHT')
  }
  const { result } = await command(person, { name: 'purchasing.priceGoes', idempotencyKey: `price-goes-${approvedTaskId ?? pressId}`, input: { purchaseOrderId, pressId } }, async (tools): Promise<{ readonly went: 'WRITTEN' | 'WAITS' | 'SETTLED' }> => {
    const { tx } = tools
    await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${purchaseOrderId}::uuid FOR UPDATE`
    const nothing = (why: string): { readonly went: 'SETTLED' } => {
      tools.audit({ action: PRICE_NOT_WRITTEN_ACTION, recordType: 'PurchaseOrder', recordId: order.id, companyId: order.companyId, siteId: order.siteId, after: { pressId, why } })
      return { went: 'SETTLED' }
    }
    // Taken back in this very moment: that one won.
    const press = await openPress(tx, purchaseOrderId, pressId)
    if (!press) return nothing('TAKEN_BACK')
    // Called back to be changed, or cancelled, while the seconds ran: its lines are typed anew there.
    const now = (await readOrder(tx, purchaseOrderId))!
    if (!(WENT as readonly string[]).includes(now.status)) return nothing('ORDER_CHANGED')
    const { typed } = press
    const open = await tx.purchaseOrderLine.findMany({ where: { id: { in: typed.map((row) => row.lineId) }, purchaseOrderId, ...STILL_OPEN }, select: OPEN_LINE })
    // Priced by somebody else in the same seconds, or the lines are gone: what stands stays.
    if (open.length === 0) return nothing('PRICED_ALREADY')
    if (approvedTaskId) {
      const task = await tx.approvalTask.findUnique({ where: { id: approvedTaskId }, select: { status: true, recordId: true } })
      if (task?.status !== 'APPROVED' || task.recordId !== purchaseOrderId || press.taskId !== approvedTaskId) throw new Error(`price ${pressId} of order ${order.number} comes without its yes`)
    } else {
      const asked = await askApproval(tools, {
        kind: 'PURCHASE_ORDER',
        recordId: purchaseOrderId,
        requester: { userId: askedById },
        changes: [{ field: 'orderValue', from: valueText(now.netAmount, now.currency), to: valueText(await valueWith(tx, purchaseOrderId, typed, now.currency), now.currency), grain: 'cost' }],
        evenIfHeld: true,
      })
      if (asked.asked) {
        tools.audit({ action: PRICE_WAITS_ACTION, recordType: 'PurchaseOrder', recordId: order.id, companyId: order.companyId, siteId: order.siteId, after: { pressId, taskId: asked.taskId } })
        return { went: 'WAITS' }
      }
    }
    for (const line of open) {
      const { unitPrice, noInvoice = null, claimId = null } = typed.find((row) => row.lineId === line.id)!
      if (noInvoice === null && decimalOf(unitPrice).lte(0)) throw new Error(`price ${pressId} of line ${line.id} is not in the audit`)
      const worth = noInvoice === null ? null : await worthOf(tools, order, { unitPrice, noInvoice, claimId }, thingOf(line))
      await tx.purchaseOrderLine.update({ where: { id: line.id }, data: { unitPrice, netAmount: lineAmount(quantityText(line.quantity), unitPrice, order.currency), noInvoice, worthPerBase: worth, replacesClaimId: claimId, version: { increment: 1 } }, select: { id: true } })
    }
    const netAmount = await refreshTotal(tools, purchaseOrderId)
    await tx.purchaseOrder.update({ where: { id: purchaseOrderId }, data: { version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: PRICE_WRITTEN_ACTION, recordType: 'PurchaseOrder', recordId: order.id, companyId: order.companyId, siteId: order.siteId, before: { netAmount: markMoney('cost', order.netAmount) }, after: { pressId, netAmount: markMoney('cost', netAmount), lines: open.length } })
    tools.emit({ type: 'purchase_order.priced', subject: order.id, companyId: order.companyId, siteId: order.siteId, payload: { purchaseOrderId: order.id, number: order.number, lines: open.length } })
    return { went: 'WRITTEN' }
  }).catch((error: unknown) => {
    // The claim was settled, or got its goods otherwise, while this waited: nothing of the press is written, and the goods wait again.
    if (error instanceof DomainError && error.issues?.some((issue) => issue.path === 'refusal/CLAIM_SETTLED')) return { result: { went: 'CLAIM_SETTLED' as const } }
    throw error
  })
  return result.went === 'CLAIM_SETTLED' ? notWritten('CLAIM_SETTLED') : result.went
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
