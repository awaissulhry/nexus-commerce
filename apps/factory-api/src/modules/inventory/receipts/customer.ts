import type { Uom } from '@nexus/factory-db'
import { z } from 'zod'
import { businessDate as businessDay, defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { UOMS } from '@nexus/factory-domain/product/units/units'
import { inWords, DomainError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { parseInstant, type BusinessDate } from '@nexus/factory-domain/core/time'
import { INVENTORY_RECEIVE } from '@nexus/factory-domain/inventory/permissions'
import { CUSTOMER_MATERIAL_LIMITS, quantityProblem } from '@nexus/factory-domain/sales/customer-materials/rules'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { lockGoodsOf, planNewLinesInCommand, recountInCommand } from '../../sales/customer-materials/store'
import { officeContextOf } from '../ledger/access'
import { postMoves, type MoveDraft } from '../ledger/post-moves'
import { lotNumber, receiptNumber } from './numbers'
import { companyDay } from '../../../core/zones'

/**
 * Goods a customer sends for its own orders (B-W2b-309; SAL-306; follow-up SO2:01 "received from the customer into stock the
 * customer owns (never valued, bought or used for another order)"): the office records them as a CUSTOMER_SUPPLIED goods
 * receipt (B-W2b-281: no purchase order, no ship notice; the sender a CUSTOMER or BRAND party; LOT-tracked materials), each
 * line one lot owned by the sender (Lot.ownerPartyId), RELEASED as it arrives (the brand's own material), with its RECEIPT
 * move — never valued (the ledger's valuation skips owned lots; the database refuses a value for them) and never matched to a
 * supplier invoice. W1's `inventory.receipt_posted` follows (no purchase order: the put-away task, the search, the incoming
 * checks). What goes back to the customer is a SUPPLIER_RETURN move of its own lot, named after the order it was for.
 * Afterwards the customer's materials on its orders are counted again (modules/sales/customer-materials).
 *
 *   POST /inventory/receipts/customer           inventory.receive over the site: {siteId, partyId, orderId?, locationId,
 *                                               supplierDdtNumber?, supplierDdtDate?, receivedAt?, note?, lines[{itemId,
 *                                               itemColourId?, quantity, uom?, supplierLotRef?}]}
 *   POST /inventory/receipts/customer/returns   inventory.receive over the site: {siteId, partyId, orderId?, note?, lines[{lotId,
 *                                               fromLocationId, quantity}]}
 *
 *   POST /inventory/receipts/customer/all        inventory.receive over a plant of the order: {orderId, all}: "that is all, go on" (all: true)
 *                                               of what the customer still owed for the order, with when and who; all: false takes it back.
 *                                               With goods: `thatIsAll` on the receipt itself, in the same command.
 *
 * HIDE-tracked leather is not received here hide by hide (W1's hide tags and measures are a purchase receipt's): receive it as
 * a LOT-tracked material, or by the purchase route.
 */

export interface CustomerReceiptBody {
  readonly siteId: string
  readonly partyId: string
  readonly orderId?: string | null | undefined
  readonly locationId: string
  readonly supplierDdtNumber?: string | null | undefined
  readonly supplierDdtDate?: BusinessDate | null | undefined
  readonly receivedAt?: string | undefined
  readonly note?: string | null | undefined
  /** Nothing more comes for the order, although less came than was expected. */
  readonly thatIsAll?: boolean | undefined
  readonly lines: readonly { readonly itemId: string; readonly itemColourId?: string | null | undefined; readonly quantity: string; readonly uom?: Uom | undefined; readonly supplierLotRef?: string | null | undefined }[]
}

const blank = (value: string | null | undefined): string | null => (value === null || value === undefined || value.trim() === '' ? null : value.trim())
const invalid = (issues: Issue[]) => new ValidationError(issues.length === 1 ? issues[0]!.message : 'The goods cannot be recorded like this.', issues, issues.length === 1 ? undefined : 'La merce non si può registrare così.')

async function siteScope(caller: CommandCaller, siteId: string) {
  const context = officeContextOf(caller)
  const site = await caller.withClient((client) => client.site.findUnique({ where: { id: siteId }, select: { id: true, companyId: true } }))
  if (!site) throw new NotFoundError('Site not found.')
  if (!can(actorOf(context), INVENTORY_RECEIVE, { companyId: site.companyId, siteId: site.id })) throw new ForbiddenError("Recording the customer's goods at this site needs the right to receive goods.", 'Per registrare la merce del cliente in questo stabilimento serve il permesso di ricevere.')
  return { context, site }
}

async function customerOf(tools: CommandTools, partyId: string, scope: { readonly context: ReturnType<typeof officeContextOf>; readonly site: { readonly id: string; readonly companyId: string } }) {
  const party = await tools.tx.party.findUnique({ where: { id: partyId }, select: { id: true, roles: true, legalName: true } })
  // owr-s5-gh-walls (S5-01, the brand wall): a customer the person's grants do not reach is not found (its name never shown).
  if (!party || !can(actorOf(scope.context), INVENTORY_RECEIVE, { companyId: scope.site.companyId, siteId: scope.site.id, partyId: party.id })) throw new NotFoundError('Customer not found.')
  if (!party.roles.includes('CUSTOMER') && !party.roles.includes('BRAND')) throw new DomainError('validation_failed', `${party.legalName} is not a customer or a brand: goods it sends are bought, not its own.`, [{ path: 'body/partyId', ...inWords('A CUSTOMER or BRAND party.', 'Un cliente o un marchio.') }], { en: `${party.legalName} is not a customer or a brand: goods it sends are bought, not its own.`, it: `${party.legalName} non è un cliente né un marchio: la merce che manda si compra, non resta sua.` })
  return party
}

async function orderOf(tools: CommandTools, input: { readonly orderId: string | null | undefined; readonly partyId: string; readonly companyId: string }) {
  if (!input.orderId) return null
  const order = await tools.tx.salesOrder.findUnique({ where: { id: input.orderId }, select: { id: true, number: true, partyId: true, companyId: true, status: true } })
  if (!order || order.partyId !== input.partyId || order.companyId !== input.companyId) throw new DomainError('validation_failed', "The order is not one of this customer's with this site's company.", [{ path: 'body/orderId', ...inWords("One of the customer's orders.", 'Uno degli ordini del cliente.') }], { en: "The order is not one of this customer's with this site's company.", it: 'L’ordine non è di questo cliente con l’azienda di questo stabilimento.' })
  return order
}

export const lockOrder = (tools: CommandTools, orderId: string) => tools.tx.$queryRaw`SELECT 1 FROM "SalesOrder" WHERE id = ${orderId}::uuid FOR UPDATE`

/**
 * "That is all, go on" of an order's materials that did not come whole (`all`), or taken back: on the rows, with when and who; the row's
 * numbers stay as they are. A material of which nothing came is not ended by it: nobody could make the order without it, so it stays asked.
 * Answers how many it said it of, and how many it left asked. A line that nobody planned yet is planned first, so it counts too.
 * `only`: of these materials alone.
 */
export async function sayAllInCommand(tools: CommandTools, order: { readonly id: string; readonly number: string; readonly companyId: string; readonly partyId: string }, all: boolean, only?: readonly { readonly itemId: string; readonly itemColourId: string | null }[]): Promise<{ readonly said: number; readonly asked: number }> {
  const { tx, now } = tools
  await lockOrder(tools, order.id)
  await lockGoodsOf(tx, order.partyId)
  if (all) await planNewLinesInCommand(tools, order)
  const rows = await tx.customerMaterial.findMany({ where: { orderId: order.id, ...(only ? { OR: only.map(({ itemId, itemColourId }) => ({ itemId, itemColourId })) } : {}) }, select: { id: true, expectedQuantity: true, receivedQuantity: true, saidAllAt: true, uom: true, itemId: true, itemColourId: true }, orderBy: { id: 'asc' } })
  const waits = rows.filter((row) => row.saidAllAt === null && row.receivedQuantity.lt(row.expectedQuantity))
  // Two lines of the order may need one material: what came of it is for both.
  const materialOf = (row: (typeof rows)[number]): string => `${row.itemId}|${row.itemColourId ?? ''}`
  const here = new Set(rows.filter((row) => row.receivedQuantity.gt(0)).map(materialOf))
  const asked = all ? waits.filter((row) => !here.has(materialOf(row))).length : 0
  const open = all ? waits.filter((row) => here.has(materialOf(row))) : rows.filter((row) => row.saidAllAt !== null)
  if (open.length === 0) return { said: 0, asked }
  const actorId = tools.context.audience === 'office' ? tools.context.actorId : null
  await tx.customerMaterial.updateMany({ where: { id: { in: open.map((row) => row.id) } }, data: { saidAllAt: all ? now : null, saidAllById: all ? actorId : null, updatedById: actorId, updatedAt: now, version: { increment: 1 } } })
  tools.audit({
    action: all ? 'inventory.customerSentAll' : 'inventory.customerSendsMore',
    recordType: 'SalesOrder',
    recordId: order.id,
    companyId: order.companyId,
    after: { order: order.number, thatIsAll: all, materials: open.map((row) => ({ id: row.id, itemId: row.itemId, expected: row.expectedQuantity.toFixed(4), received: row.receivedQuantity.toFixed(4), uom: row.uom })) },
  })
  tools.emit({ type: 'customer_material.changed', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, change: all ? 'SAID_ALL' : 'MORE_COMES', rows: open.length, partyId: order.partyId } })
  return { said: open.length, asked }
}

/** POST /inventory/receipts/customer/all */
export async function sayAll(caller: CommandCaller, body: { readonly orderId: string; readonly all: boolean }, idempotencyKey?: string): Promise<{ orderId: string; all: boolean; materials: number }> {
  const actor = actorOf(officeContextOf(caller))
  const order = await caller.withClient(async (client) => {
    const found = await client.salesOrder.findUnique({ where: { id: body.orderId }, select: { id: true, number: true, companyId: true, partyId: true, status: true, lines: { select: { siteId: true } } } })
    if (!found) return null
    // Whoever may take its goods in at a plant that makes it may say so (../deliveries/list `mayReceive`).
    const plants = await client.site.findMany({ where: { companyId: found.companyId, kind: 'PLANT', status: 'ACTIVE' }, select: { id: true } })
    const sites = new Set(found.lines.flatMap((line) => (line.siteId ? [line.siteId] : plants.map((plant) => plant.id))))
    return [...sites].some((siteId) => can(actor, INVENTORY_RECEIVE, { companyId: found.companyId, siteId, partyId: found.partyId })) ? found : null
  })
  if (!order) throw new NotFoundError('Order not found.')
  if (order.status === 'CLOSED' || order.status === 'CANCELLED') throw new InvalidStateError(`${order.number} is ${order.status.toLowerCase()}: nothing is waited for any more.`, `${order.number} ${order.status === 'CANCELLED' ? 'è annullato' : 'è chiuso'}: non si aspetta più nulla.`)
  const { result } = await command(caller, { name: 'inventory.customerSaysAll', idempotencyKey, input: body }, async (tools) => {
    const { said: materials, asked } = await sayAllInCommand(tools, order, body.all)
    if (materials === 0 && asked > 0) {
      const words = `Nothing of what is asked for ${order.number} came yet: it stays asked. If the customer never sends it, change who gives it on the order's list of materials.`
      throw new DomainError('conflict', words, [{ path: 'refusal/NOTHING_CAME', message: words }])
    }
    if (materials === 0) throw new InvalidStateError(body.all ? `Nothing is still to come for ${order.number} from its customer.` : `Nobody said "that is all" for ${order.number}.`, body.all ? `Per ${order.number} dal cliente non deve arrivare più nulla.` : `Nessuno ha detto “è tutto” per ${order.number}.`)
    return { orderId: order.id, all: body.all, materials }
  })
  return result
}

/**
 * The goods of one customer become stock, inside the caller's command: the receipt, one lot of the customer's own for each line, their moves,
 * and the customer's materials counted again. The office's page and the warehouse's phone (../warehouse-phone/customer-goods) both end here.
 */
export async function receiveFromCustomerInCommand(
  tools: CommandTools,
  input: {
    readonly site: { readonly id: string; readonly companyId: string }
    readonly party: { readonly id: string }
    readonly order: { readonly id: string; readonly number: string; readonly companyId: string; readonly partyId: string } | null
    readonly body: CustomerReceiptBody
    readonly receivedAt: Date | null
    /** Who took them in, an office person or a worker. */
    readonly by: { readonly id: string; readonly from: 'OFFICE' | 'FLOOR' }
    readonly key: string | undefined
  },
) {
  const { tx, now } = tools
  const { site, party, order, body, receivedAt, by, key } = input
  const at = receivedAt ?? now
  if (at > now) throw invalid([{ path: 'body/receivedAt', ...inWords('Not in the future.', 'Non nel futuro.') }])
  // Its materials are written on the order: its row first, before the stock, as whoever changes the order takes them.
  if (order) await lockOrder(tools, order.id)
  // Then one delivery of a customer at a time: two for two of its orders share what is counted below.
  await lockGoodsOf(tx, party.id)
  const items = await tx.item.findMany({ where: { id: { in: [...new Set(body.lines.map((line) => line.itemId))] } }, select: { id: true, code: true, tracking: true, baseUom: true } })
  const lineIssues: Issue[] = []
  body.lines.forEach((line, index) => {
    const item = items.find((entry) => entry.id === line.itemId)
    if (!item) lineIssues.push({ path: `body/lines/${index}/itemId`, ...inWords('Material not found.', 'Il materiale non si trova.') })
    else if (item.tracking !== 'LOT' && item.tracking !== 'NONE') lineIssues.push({ path: `body/lines/${index}/itemId`, ...inWords(`${item.code} is ${item.tracking === 'HIDE' ? 'tracked hide by hide' : 'tracked piece by piece'}: a customer's own material is received as lots (the lot carries its owner).`, `${item.code} si tiene ${item.tracking === 'HIDE' ? 'pelle per pelle' : 'pezzo per pezzo'}: il materiale di un cliente si riceve a lotti (il lotto dice di chi è).`) })
  })
  if (lineIssues.length > 0) throw invalid(lineIssues)
  const receiptId = newId()
  const number = await receiptNumber(tools, { companyId: site.companyId, receiptId, date: await companyDay(tx, site.companyId, at) })
  const actorId = by.id
  await tx.goodsReceipt.create({
    data: { id: receiptId, companyId: site.companyId, siteId: site.id, number, supplierId: party.id, purchaseOrderId: null, kind: 'CUSTOMER_SUPPLIED', supplierDdtNumber: blank(body.supplierDdtNumber), supplierDdtDate: body.supplierDdtDate ? new Date(`${body.supplierDdtDate}T00:00:00.000Z`) : null, receivedAt: at, note: blank(body.note), createdAt: now, updatedAt: now, createdById: actorId },
    select: { id: true },
  })
  const drafts: MoveDraft[] = []
  const lotIds: string[] = []
  for (const [index, line] of body.lines.entries()) {
    const item = items.find((entry) => entry.id === line.itemId)!
    const lineId = newId()
    const uom = line.uom ?? item.baseUom
    await tx.goodsReceiptLine.create({ data: { id: lineId, siteId: site.id, receiptId, seq: (index + 1) * 10, purchaseOrderLineId: null, itemId: item.id, itemColourId: line.itemColourId ?? null, quantity: line.quantity, uom, baseQuantity: line.quantity, createdAt: now, updatedAt: now, createdById: actorId }, select: { id: true } })
    const lotId = newId()
    const code = await lotNumber(tools, { companyId: site.companyId, lotId, date: await companyDay(tx, site.companyId, at) })
    await tx.lot.create({
      data: { id: lotId, companyId: site.companyId, siteId: site.id, itemId: item.id, itemColourId: line.itemColourId ?? null, code, ownerPartyId: party.id, supplierLotRef: blank(line.supplierLotRef), receiptLineId: lineId, receivedAt: at, qualityStatus: 'RELEASED', qualityNote: "The customer's own material, received as sent.", qualityDecidedAt: now, qualityDecidedById: actorId, createdAt: now, updatedAt: now, createdById: actorId },
      select: { id: true },
    })
    lotIds.push(lotId)
    drafts.push({ siteId: site.id, reason: 'RECEIPT', itemId: item.id, itemColourId: line.itemColourId ?? null, lotId, toLocationId: body.locationId, receiptLineId: lineId, reference: blank(body.supplierDdtNumber) ?? number, occurredAt: at, quantity: line.quantity, uom, cost: null })
  }
  const moves = await postMoves(tools, drafts, { key: `inventory.receiveFromCustomer:${key ?? receiptId}`, issuePath: (index) => `body/lines/${index}` })
  // The receipt line keeps the base quantity the ledger worked out (a unit the item converts).
  for (const [index, move] of moves.entries()) if (move.baseQuantity !== body.lines[index]!.quantity) await tx.goodsReceiptLine.update({ where: { id: move.receiptLineId! }, data: { baseQuantity: move.baseQuantity }, select: { id: true } })
  await tx.goodsReceipt.update({ where: { id: receiptId }, data: { status: 'POSTED', postedAt: now, postedById: actorId }, select: { id: true } })
  tools.audit({
    action: 'inventory.receiveFromCustomer',
    recordType: 'GoodsReceipt',
    recordId: receiptId,
    companyId: site.companyId,
    siteId: site.id,
    after: { number, status: 'POSTED', kind: 'CUSTOMER_SUPPLIED', partyId: party.id, orderId: order?.id ?? null, locationId: body.locationId, lines: body.lines.map((line, index) => ({ seq: (index + 1) * 10, itemId: line.itemId, quantity: line.quantity, uom: line.uom ?? null })), lotIds },
  })
  tools.emit({
    type: 'inventory.receipt_posted',
    subject: receiptId,
    companyId: site.companyId,
    siteId: site.id,
    payload: { receiptId, number, purchaseOrderId: null, purchaseOrderStatus: null, lotIds, quarantinedLotIds: [], hides: 0, moveIds: moves.map((move) => move.id), postedBy: by.from },
  })
  // The customer's materials: the named order planned (a line added since then counts too), then every row of these materials counted.
  if (order) await planNewLinesInCommand(tools, order)
  const counted = await recountInCommand(tools, party.id, body.lines.map((line) => ({ itemId: line.itemId, itemColourId: line.itemColourId ?? null })), order ? { orderId: order.id, brings: moves } : undefined)
  for (const changed of counted.orders) tools.emit({ type: 'customer_material.changed', subject: changed.id, companyId: changed.companyId, payload: { orderId: changed.id, number: changed.number, change: 'RECOUNTED', rows: changed.rows, partyId: changed.partyId /* B-SA-001: the order row's own */ } })
  if (order && body.thatIsAll) await sayAllInCommand(tools, order, true)
  return { receiptId, number, lotIds }
}

/** POST /inventory/receipts/customer */
export async function recordCustomerReceipt(caller: CommandCaller, body: CustomerReceiptBody, idempotencyKey?: string) {
  const { context, site } = await siteScope(caller, body.siteId)
  const issues: Issue[] = []
  if (body.lines.length === 0 || body.lines.length > CUSTOMER_MATERIAL_LIMITS.receiptLines) issues.push({ path: 'body/lines', ...inWords(`1 to ${CUSTOMER_MATERIAL_LIMITS.receiptLines} lines.`, `Da 1 a ${CUSTOMER_MATERIAL_LIMITS.receiptLines} righe.`) })
  body.lines.forEach((line, index) => {
    const problem = quantityProblem(line.quantity, `body/lines/${index}/quantity`)
    if (problem) issues.push(problem)
  })
  const receivedAt = body.receivedAt ? parseInstant(body.receivedAt) : null
  if (body.receivedAt && !receivedAt) issues.push({ path: 'body/receivedAt', ...inWords('An instant (ISO 8601 with a zone).', 'Un momento con il suo fuso orario.') })
  if (issues.length > 0) throw invalid(issues)
  const { result } = await command(caller, { name: 'inventory.receiveFromCustomer', idempotencyKey, input: body }, async (tools) => {
    const party = await customerOf(tools, body.partyId, { context, site })
    const order = await orderOf(tools, { orderId: body.orderId, partyId: party.id, companyId: site.companyId })
    return receiveFromCustomerInCommand(tools, { site, party, order, body, receivedAt, by: { id: context.actorId, from: 'OFFICE' }, key: idempotencyKey })
  })
  return customerReceiptView(caller, result.receiptId)
}

export async function customerReceiptView(caller: CommandCaller, receiptId: string) {
  return caller.withClient(async (client) => {
    const receipt = await client.goodsReceipt.findUniqueOrThrow({ where: { id: receiptId }, select: { id: true, number: true, kind: true, status: true, siteId: true, companyId: true, supplierId: true, supplierDdtNumber: true, receivedAt: true } })
    const lines = await client.goodsReceiptLine.findMany({ where: { receiptId }, orderBy: { seq: 'asc' }, select: { id: true, seq: true, itemId: true, itemColourId: true, quantity: true, uom: true, baseQuantity: true } })
    const lots = await client.lot.findMany({ where: { receiptLineId: { in: lines.map((line) => line.id) } }, select: { id: true, code: true, receiptLineId: true, ownerPartyId: true } })
    return {
      receipt: {
        id: receipt.id,
        number: receipt.number,
        kind: receipt.kind,
        status: receipt.status,
        siteId: receipt.siteId,
        partyId: receipt.supplierId,
        supplierDdtNumber: receipt.supplierDdtNumber,
        receivedAt: receipt.receivedAt.toISOString(),
        lines: lines.map((line) => {
          const lot = lots.find((entry) => entry.receiptLineId === line.id)
          return { id: line.id, seq: line.seq, itemId: line.itemId, itemColourId: line.itemColourId, quantity: new Dec(line.quantity.toString()).toFixed(4), uom: line.uom, baseQuantity: new Dec(line.baseQuantity.toString()).toFixed(4), lotId: lot?.id ?? null, lotCode: lot?.code ?? null, ownerPartyId: lot?.ownerPartyId ?? null }
        }),
      },
    }
  })
}

export interface CustomerReturnBody {
  readonly siteId: string
  readonly partyId: string
  readonly orderId?: string | null | undefined
  readonly note?: string | null | undefined
  readonly lines: readonly { readonly lotId: string; readonly fromLocationId: string; readonly quantity: string }[]
}

/** POST /inventory/receipts/customer/returns */
export async function returnToCustomer(caller: CommandCaller, body: CustomerReturnBody, idempotencyKey?: string) {
  const { context, site } = await siteScope(caller, body.siteId)
  const issues: Issue[] = []
  if (body.lines.length === 0 || body.lines.length > CUSTOMER_MATERIAL_LIMITS.returnLines) issues.push({ path: 'body/lines', ...inWords(`1 to ${CUSTOMER_MATERIAL_LIMITS.returnLines} lines.`, `Da 1 a ${CUSTOMER_MATERIAL_LIMITS.returnLines} righe.`) })
  body.lines.forEach((line, index) => {
    const problem = quantityProblem(line.quantity, `body/lines/${index}/quantity`)
    if (problem) issues.push(problem)
  })
  if (issues.length > 0) throw invalid(issues)
  const { result } = await command(caller, { name: 'inventory.returnToCustomer', idempotencyKey, input: body }, async (tools) => {
    const party = await customerOf(tools, body.partyId, { context, site })
    const order = await orderOf(tools, { orderId: body.orderId, partyId: party.id, companyId: site.companyId })
    if (order) await lockOrder(tools, order.id)
    await lockGoodsOf(tools.tx, party.id)
    const lots = await tools.tx.lot.findMany({ where: { id: { in: body.lines.map((line) => line.lotId) } }, select: { id: true, code: true, itemId: true, itemColourId: true, siteId: true, ownerPartyId: true } })
    const lineIssues: Issue[] = []
    body.lines.forEach((line, index) => {
      const lot = lots.find((entry) => entry.id === line.lotId)
      // Another customer's own lot is not said: it answers as a lot nobody knows.
      if (!lot || lot.siteId !== site.id || (lot.ownerPartyId !== null && lot.ownerPartyId !== party.id)) lineIssues.push({ path: `body/lines/${index}/lotId`, ...inWords(`Choose a lot of ${party.legalName}'s own material at this site.`, `Scegli un lotto del materiale di ${party.legalName} in questo stabilimento.`) })
      else if (lot.ownerPartyId !== party.id) lineIssues.push({ path: `body/lines/${index}/lotId`, ...inWords(`Lot ${lot.code} is not ${party.legalName}'s own material: only its own lots go back to it.`, `Il lotto ${lot.code} non è materiale di ${party.legalName}: gli tornano solo i suoi lotti.`) })
    })
    if (lineIssues.length > 0) throw invalid(lineIssues)
    const reference = order?.number ?? null
    const drafts: MoveDraft[] = body.lines.map((line) => {
      const lot = lots.find((entry) => entry.id === line.lotId)!
      return { siteId: site.id, reason: 'SUPPLIER_RETURN', itemId: lot.itemId, itemColourId: lot.itemColourId, lotId: lot.id, fromLocationId: line.fromLocationId, quantity: line.quantity, reference, note: blank(body.note), cost: null }
    })
    const moves = await postMoves(tools, drafts, { key: `inventory.returnToCustomer:${idempotencyKey ?? newId()}`, issuePath: (index) => `body/lines/${index}` })
    tools.audit({ action: 'inventory.returnToCustomer', recordType: 'Party', recordId: party.id, companyId: site.companyId, siteId: site.id, after: { orderId: order?.id ?? null, moves: moves.map((move) => ({ id: move.id, lotId: move.lotId, quantity: move.quantity, uom: move.uom })) }, ...(blank(body.note) ? { reason: blank(body.note)! } : {}) })
    const counted = await recountInCommand(tools, party.id, lots.map((lot) => ({ itemId: lot.itemId, itemColourId: lot.itemColourId })))
    for (const changed of counted.orders) tools.emit({ type: 'customer_material.changed', subject: changed.id, companyId: changed.companyId, payload: { orderId: changed.id, number: changed.number, change: 'RECOUNTED', rows: changed.rows, partyId: changed.partyId /* B-SA-001: the order row's own */ } })
    return { moveIds: moves.map((move) => move.id) }
  })
  return { moveIds: result.moveIds }
}

// ---- contracts (B-W2b-309: kept beside the commands, W1's contract.ts unchanged) --------------------------------------------

const uom = z.enum(UOMS)
const text = (max: number) => z.string().trim().max(max)

export const recordCustomerReceiptContract = defineContract({
  body: input({
    siteId: id(),
    partyId: id(),
    orderId: id().nullish(),
    locationId: id(),
    supplierDdtNumber: text(60).nullish(),
    supplierDdtDate: businessDay().nullish(),
    receivedAt: instant().optional(),
    note: text(2000).nullish(),
    thatIsAll: z.boolean().optional(),
    lines: z.array(input({ itemId: id(), itemColourId: id().nullish(), quantity: z.string().trim().min(1).max(20), uom: uom.optional(), supplierLotRef: text(80).nullish() })).min(1).max(CUSTOMER_MATERIAL_LIMITS.receiptLines),
  }),
  response: {
    201: output({
      receipt: output({
        id: id(),
        number: z.string(),
        kind: z.string(),
        status: z.string(),
        siteId: id(),
        partyId: id(),
        supplierDdtNumber: z.string().nullable(),
        receivedAt: instant(),
        lines: z.array(output({ id: id(), seq: z.number().int(), itemId: id(), itemColourId: id().nullable(), quantity: z.string(), uom: z.string(), baseQuantity: z.string(), lotId: id().nullable(), lotCode: z.string().nullable(), ownerPartyId: id().nullable() })),
      }),
    }),
  },
})

export const sayAllContract = defineContract({ body: input({ orderId: id(), all: z.boolean() }), response: { 200: output({ orderId: id(), all: z.boolean(), materials: z.number().int() }) } })

export const returnToCustomerContract = defineContract({
  body: input({
    siteId: id(),
    partyId: id(),
    orderId: id().nullish(),
    note: text(2000).nullish(),
    lines: z.array(input({ lotId: id(), fromLocationId: id(), quantity: z.string().trim().min(1).max(20) })).min(1).max(CUSTOMER_MATERIAL_LIMITS.returnLines),
  }),
  response: { 201: output({ moveIds: z.array(id()) }) },
})
