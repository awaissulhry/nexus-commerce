import { said } from '@nexus/factory-domain/core/errors'
import type { Prisma } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { explodeExact } from '@nexus/factory-domain/product/bom-structure/explode'
import { apportion, expectedRows, leftOf, rowKey, shareReceived, type CountRow, type LineNeeds, type NeedPerPiece } from '@nexus/factory-domain/sales/customer-materials/rules'
import { Dec, type Decimal } from '@nexus/factory-domain/tax/decimal'
import type { CommandTools } from '../../../core/command'
import { readExplosion } from '../../product/bom/explode'
import type { Reader } from '../orders/store'

/**
 * Customer-owned materials on the order (B-W2b-309; SAL-306; follow-up SO2:01): the rows (factory-db CustomerMaterial,
 * B-W2b-281) and how the module keeps them. The rules are factory-domain sales/customer-materials.
 *
 *   plan     `planInCommand`: per goods line of the order, its revision (the line's, else the style's newest RELEASED one)
 *            walked by B-W2b-223's explosion in each size and its colourway, with the options chosen on the line; every
 *            customer-supplied BOM line the ORDER'S customer supplies (BomLine.customerSuppliedByPartyId) gives a row: what
 *            the line's sizes need of it. Rows missing are made, rows whose expectation moved are changed, rows the BOM no
 *            longer asks are removed while nothing was received, used or returned of them (the database refuses otherwise).
 *   recount  `recountInCommand`: received, used and returned of every row of the customer for the materials named, from the
 *            moves of the customer's own lots (Lot.ownerPartyId): received = what came in (RECEIPT, OPENING) net of
 *            reversals, used = issued to work orders net of returns to stock (shared among the rows of the lines each work
 *            order makes, by what each expects), returned = SUPPLIER_RETURN moves back to the customer (to the order the move
 *            names by its number, else the newest row); received: what a delivery brought for an order stays
 *            that order's (its audit row names the order), the rest is shared oldest order first (rules `shareReceived`).
 *   taken out  (R6) a line closed whole needs nothing more: its rows stay with nothing expected, and expect again once it is put back.
 */

export const MATERIAL_COLUMNS = {
  id: true,
  companyId: true,
  partyId: true,
  orderId: true,
  orderLineId: true,
  bomRevisionId: true,
  bomLineId: true,
  itemId: true,
  itemColourId: true,
  uom: true,
  expectedQuantity: true,
  expectedBySize: true,
  receivedQuantity: true,
  usedQuantity: true,
  returnedQuantity: true,
  saidAllAt: true,
  note: true,
  updatedById: true,
  version: true,
  updatedAt: true,
} as const satisfies Prisma.CustomerMaterialSelect
export type MaterialRow = Prisma.CustomerMaterialGetPayload<{ select: typeof MATERIAL_COLUMNS }>

const q = (value: { toString(): string }): string => new Dec(value.toString()).toFixed(4)
const actorOf = (tools: Pick<CommandTools, 'context'>): string | null => (tools.context.audience === 'office' ? tools.context.actorId : null)

interface OrderLike {
  readonly id: string
  readonly companyId: string
  readonly partyId: string
}

/**
 * One at a time over what a customer gave: a delivery, its way back, goods sent back and a count of them share the same goods among all of the
 * customer's orders, so two in the same second must see each other. Taken after an order's row and before any stock.
 */
export const lockGoodsOf = (tx: Pick<CommandTools['tx'], '$executeRaw'>, partyId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.customer-goods', ${partyId}::uuid), 0))`

/** What the order's goods lines need of the materials its customer supplies (one row per line, BOM line and colour). */
export async function expectedOfOrder(db: Reader, order: OrderLike, lineIds?: readonly string[]) {
  const all = await db.salesOrderLine.findMany({
    where: { orderId: order.id, kind: { in: ['SIZE_GRID', 'MADE_TO_MEASURE'] }, ...(lineIds ? { id: { in: [...lineIds] } } : {}) },
    select: { id: true, seq: true, kind: true, styleId: true, styleRevisionId: true, colourwayId: true, baseSize: true, quantity: true, closedShortQuantity: true, sizes: { select: { size: true, quantity: true } } },
    orderBy: [{ seq: 'asc' }, { id: 'asc' }],
  })
  // R6: a line taken out needs nothing.
  const takenOut = all.filter((line) => (line.closedShortQuantity ?? 0) >= line.quantity).map((line) => line.id)
  const lines = all.filter((line) => !takenOut.includes(line.id))
  if (lines.length === 0) return { rows: [], problems: [] as string[], unread: [] as string[], takenOut }
  const styleIds = [...new Set(lines.filter((line) => line.styleRevisionId === null).map((line) => line.styleId))]
  const revisions = styleIds.length === 0 ? [] : await db.styleRevision.findMany({ where: { styleId: { in: styleIds } }, select: { id: true, styleId: true, revision: true, status: true }, orderBy: [{ revision: 'desc' }, { id: 'asc' }] })
  const releasedOf = new Map<string, string>()
  for (const revision of revisions) if (revision.status === 'RELEASED' && !releasedOf.has(revision.styleId)) releasedOf.set(revision.styleId, revision.id)
  // No released revision yet (a brand's style still being developed): its newest revision, said so.
  const newestOf = new Map<string, { id: string; revision: number }>()
  for (const revision of revisions) if (!newestOf.has(revision.styleId)) newestOf.set(revision.styleId, { id: revision.id, revision: revision.revision })
  const colourways = new Map((await db.colourway.findMany({ where: { id: { in: [...new Set(lines.map((line) => line.colourwayId))] } }, select: { id: true, code: true } })).map((row) => [row.id, row.code]))
  const options = await db.salesOrderLineOption.findMany({ where: { lineId: { in: lines.map((line) => line.id) } }, select: { lineId: true, valueId: true } })
  const explosions = new Map<string, Awaited<ReturnType<typeof readExplosion>>>()
  const problems: string[] = []
  const unread: string[] = []
  const needs: LineNeeds[] = []
  for (const line of lines) {
    const newest = newestOf.get(line.styleId)
    const revisionId = line.styleRevisionId ?? releasedOf.get(line.styleId) ?? newest?.id ?? null
    if (revisionId === null) {
      problems.push(said(`Line ${line.seq}: its style has no version, so its BOM is not read.`, `Riga ${line.seq}: il suo prodotto non ha una versione, quindi la distinta non si legge.`))
      unread.push(line.id)
      continue
    }
    if (line.styleRevisionId === null && !releasedOf.has(line.styleId) && newest) problems.push(said(`Line ${line.seq}: read from version ${newest.revision}, not released yet.`, `Riga ${line.seq}: letta dalla versione ${newest.revision}, non ancora rilasciata.`))
    if (!explosions.has(revisionId)) explosions.set(revisionId, await readExplosion(db, revisionId))
    const read = explosions.get(revisionId)
    if (!read) {
      problems.push(said(`Line ${line.seq}: its version cannot be read.`, `Riga ${line.seq}: la sua versione non si può leggere.`))
      unread.push(line.id)
      continue
    }
    const input = { top: read.top, revisions: read.revisions, unitsOf: (itemId: string) => read.materials.get(itemId)?.units, codeOf: (itemId: string) => read.materials.get(itemId)?.code ?? '?', options: new Set(options.filter((option) => option.lineId === line.id).map((option) => option.valueId)) }
    // A made-to-measure unit: one piece of its base size (as planning reads it); its row keeps no sizes.
    const sizes = line.kind === 'MADE_TO_MEASURE' ? [{ size: line.baseSize ?? '', pieces: 1 }] : line.sizes.map((size) => ({ size: size.size, pieces: size.quantity }))
    const needsBySize = new Map<string, NeedPerPiece[]>()
    for (const { size } of sizes) {
      const exact = explodeExact(input, { size, colourwayId: line.colourwayId, colourwayCode: colourways.get(line.colourwayId) ?? '' })
      needsBySize.set(
        size,
        exact.materials.filter((row) => row.customerSupplied).map((row) => ({ bomRevisionId: row.revisionId, bomLineId: row.lineId, itemId: row.itemId, itemColourId: row.itemColourId, uom: row.uom, perPiece: row.quantity.toFixed() })),
      )
    }
    needs.push({ orderLineId: line.id, sizes, needsBySize })
  }
  // Only the lines this customer supplies (a brand's material on another customer's order is not modelled: B-W2b-281's gap).
  const bomLineIds = [...new Set(needs.flatMap((line) => [...line.needsBySize.values()].flat().map((need) => need.bomLineId)))]
  const supplier = new Map((bomLineIds.length === 0 ? [] : await db.bomLine.findMany({ where: { id: { in: bomLineIds } }, select: { id: true, customerSuppliedByPartyId: true } })).map((row) => [row.id, row.customerSuppliedByPartyId]))
  const own = needs.map((line) => ({ ...line, needsBySize: new Map([...line.needsBySize.entries()].map(([size, list]) => [size, list.filter((need) => supplier.get(need.bomLineId) === order.partyId)])) }))
  const madeToMeasure = new Set(lines.filter((line) => line.kind === 'MADE_TO_MEASURE').map((line) => line.id))
  const rows = expectedRows(own).map((row) => (madeToMeasure.has(row.orderLineId) ? { ...row, expectedBySize: {} } : row))
  return { rows, problems, unread, takenOut }
}

/** Makes, changes and removes the order's rows to what its lines need (all lines, or the ones named). Returns what moved. */
export async function planInCommand(tools: CommandTools, order: OrderLike, lineIds?: readonly string[]): Promise<{ made: number; changed: number; removed: number; kept: number; problems: string[] }> {
  const { tx, now } = tools
  const { rows, problems, unread, takenOut } = await expectedOfOrder(tx, order, lineIds)
  // A line whose BOM could not be read keeps its rows as they are (never removed for want of a reading).
  const unreadable = new Set(unread)
  const existing = await tx.customerMaterial.findMany({ where: { orderId: order.id, ...(lineIds ? { orderLineId: { in: [...lineIds] } } : {}) }, select: MATERIAL_COLUMNS })
  const byKey = new Map(existing.map((row) => [rowKey(row), row]))
  const wanted = new Set(rows.map((row) => rowKey(row)))
  let made = 0
  let changed = 0
  let removed = 0
  let kept = 0
  for (const row of rows) {
    const known = byKey.get(rowKey(row))
    if (!known) {
      await tx.customerMaterial.create({
        data: { id: newId(), companyId: order.companyId, partyId: order.partyId, orderId: order.id, orderLineId: row.orderLineId, bomRevisionId: row.bomRevisionId, bomLineId: row.bomLineId, itemId: row.itemId, itemColourId: row.itemColourId, uom: row.uom as MaterialRow['uom'], expectedQuantity: row.expectedQuantity, expectedBySize: row.expectedBySize, updatedById: actorOf(tools), createdAt: now, updatedAt: now, createdById: actorOf(tools) },
        select: { id: true },
      })
      made += 1
      continue
    }
    const same = q(known.expectedQuantity) === row.expectedQuantity && JSON.stringify(known.expectedBySize ?? {}) === JSON.stringify(row.expectedBySize)
    if (same) continue
    // More is needed than when somebody said "that is all": it is asked again.
    const again = known.saidAllAt !== null && new Dec(row.expectedQuantity).gt(known.expectedQuantity.toString()) ? { saidAllAt: null, saidAllById: null } : {}
    await tx.customerMaterial.update({ where: { id: known.id }, data: { ...again, expectedQuantity: row.expectedQuantity, expectedBySize: row.expectedBySize, updatedById: actorOf(tools), updatedAt: now, version: { increment: 1 } }, select: { id: true } })
    changed += 1
  }
  for (const row of existing) {
    if (wanted.has(rowKey(row)) || unreadable.has(row.orderLineId)) continue
    if (takenOut.includes(row.orderLineId) || new Dec(row.receivedQuantity.toString()).gt(0) || new Dec(row.usedQuantity.toString()).gt(0) || new Dec(row.returnedQuantity.toString()).gt(0)) {
      // Something came, was used or went back (R6: or its line was taken out): the row stays with nothing expected.
      if (new Dec(row.expectedQuantity.toString()).gt(0)) await tx.customerMaterial.update({ where: { id: row.id }, data: { expectedQuantity: '0', expectedBySize: {}, updatedById: actorOf(tools), updatedAt: now, version: { increment: 1 } }, select: { id: true } })
      kept += 1
      continue
    }
    await tx.customerMaterial.delete({ where: { id: row.id }, select: { id: true } })
    removed += 1
  }
  return { made, changed, removed, kept, problems }
}

/** The lines of the order that keep no row: never planned, or added since then (a line without anything of the customer's among them). */
export async function linesNotPlanned(db: Reader, orderId: string): Promise<string[]> {
  const kept = new Set((await db.customerMaterial.findMany({ where: { orderId }, select: { orderLineId: true } })).map((row) => row.orderLineId))
  return (await db.salesOrderLine.findMany({ where: { orderId, takenOut: false }, select: { id: true }, orderBy: [{ seq: 'asc' }, { id: 'asc' }] })).flatMap((line) => (kept.has(line.id) ? [] : [line.id]))
}

/** Plans those lines alone: what stands stays as it is. */
export async function planNewLinesInCommand(tools: CommandTools, order: OrderLike): Promise<void> {
  const lineIds = await linesNotPlanned(tools.tx, order.id)
  if (lineIds.length > 0) await planInCommand(tools, order, lineIds)
}

// ---- the recount ------------------------------------------------------------------------------------------------------------

const key = (itemId: string, itemColourId: string | null): string => `${itemId}|${itemColourId ?? '-'}`

/** Signed base quantity of a move: + into stock (a location to go to and none it came from), − out of it. */
function intoStock(move: { readonly fromLocationId: string | null; readonly toLocationId: string | null; readonly baseQuantity: { toString(): string } }): Decimal {
  const value = new Dec(move.baseQuantity.toString())
  if (move.toLocationId && !move.fromLocationId) return value
  if (move.fromLocationId && !move.toLocationId) return value.negated()
  return new Dec(0)
}

/** The customer's order each lot came for: its delivery names it in its audit row alone (a tablet reads no audit: nothing is known then). */
async function ordersTheyCameFor(tools: CommandTools, lots: readonly { readonly id: string; readonly receiptLineId: string | null }[]): Promise<ReadonlyMap<string, string>> {
  const lineIds = lots.flatMap((lot) => (lot.receiptLineId ? [lot.receiptLineId] : []))
  if (lineIds.length === 0 || tools.context.audience === 'floor') return new Map()
  const receiptOf = new Map((await tools.tx.goodsReceiptLine.findMany({ where: { id: { in: lineIds } }, select: { id: true, receiptId: true } })).map((line) => [line.id, line.receiptId]))
  const came = await tools.tx.auditLog.findMany({ where: { recordType: 'GoodsReceipt', recordId: { in: [...new Set(receiptOf.values())] }, action: 'inventory.receiveFromCustomer' }, select: { recordId: true, after: true } })
  const orderOf = new Map(came.flatMap((row) => (typeof (row.after as { orderId?: unknown } | null)?.orderId === 'string' ? [[row.recordId, (row.after as { orderId: string }).orderId] as const] : [])))
  return new Map(lots.flatMap((lot) => {
    const orderId = lot.receiptLineId ? orderOf.get(receiptOf.get(lot.receiptLineId) ?? '') : undefined
    return orderId ? [[lot.id, orderId] as const] : []
  }))
}

/**
 * Received, used and returned of every row of the customer for the materials named (item|colour keys; none: every material
 * of its rows), from the moves of its own lots. Returns the rows that changed.
 */
// B-SA-001: each order changed names its customer, read from the order row (its customer_material.changed carries it).
export async function recountInCommand(
  tools: CommandTools,
  partyId: string,
  materials?: readonly { readonly itemId: string; readonly itemColourId: string | null }[],
  /** The delivery of this moment names an order (its audit row is not written yet): what it brings is that order's, also after "that is all". */
  named?: { readonly orderId: string; readonly brings: readonly { readonly itemId: string; readonly itemColourId: string | null; readonly baseQuantity: string }[] },
): Promise<{ changed: number; orders: { id: string; number: string; companyId: string; partyId: string; rows: number }[] }> {
  const { tx, now } = tools
  await lockGoodsOf(tx, partyId)
  const itemIds = materials ? [...new Set(materials.map((entry) => entry.itemId))] : undefined
  const rows = await tx.customerMaterial.findMany({
    where: { partyId, ...(itemIds ? { itemId: { in: itemIds } } : {}) },
    select: { ...MATERIAL_COLUMNS, order: { select: { number: true, createdAt: true, companyId: true, /* B-SA-001 */ partyId: true } }, orderLine: { select: { seq: true } } },
    orderBy: [{ order: { createdAt: 'asc' } }, { orderId: 'asc' }, { orderLine: { seq: 'asc' } }, { id: 'asc' }],
  })
  if (rows.length === 0) return { changed: 0, orders: [] }
  const wantedKeys = materials ? new Set(materials.map((entry) => key(entry.itemId, entry.itemColourId))) : null
  const lots = await tx.lot.findMany({ where: { ownerPartyId: partyId, itemId: { in: [...new Set(rows.map((row) => row.itemId))] } }, select: { id: true, itemId: true, itemColourId: true, receiptLineId: true } })
  const lotKey = new Map(lots.map((lot) => [lot.id, key(lot.itemId, lot.itemColourId)]))
  const moves = lots.length === 0 ? [] : await tx.stockMove.findMany({ where: { lotId: { in: lots.map((lot) => lot.id) } }, select: { lotId: true, reason: true, fromLocationId: true, toLocationId: true, baseQuantity: true, workOrderId: true, reference: true } })
  const received = new Map<string, Decimal>()
  /** What came for an order, by order and material: this moment's delivery, and every one before it that is not taken back. */
  const cameFor = new Map<string, Decimal>()
  const forOrder = await ordersTheyCameFor(tools, lots)
  const usedByWorkOrder = new Map<string, Decimal>()
  const returnedBy = new Map<string, Decimal>()
  const add = (map: Map<string, Decimal>, at: string, value: Decimal) => map.set(at, (map.get(at) ?? new Dec(0)).plus(value))
  for (const move of moves) {
    const material = lotKey.get(move.lotId!)!
    if (move.reason === 'RECEIPT' || move.reason === 'OPENING') {
      add(received, material, intoStock(move))
      const orderId = forOrder.get(move.lotId!)
      if (orderId) add(cameFor, `${orderId}|${material}`, intoStock(move))
    }
    else if (move.workOrderId && (move.reason === 'ISSUE' || move.reason === 'RETURN' || move.reason === 'REMNANT')) add(usedByWorkOrder, `${move.workOrderId}|${material}`, intoStock(move).negated())
    else if (move.reason === 'SUPPLIER_RETURN') add(returnedBy, `${move.reference ?? ''}|${material}`, intoStock(move).negated())
  }
  // Used: per work order and material, shared among the rows of the lines its cells make (by what each expects).
  const used = new Map<string, Decimal>()
  const workOrderIds = [...new Set([...usedByWorkOrder.keys()].map((entry) => entry.split('|')[0]!))]
  const cells = workOrderIds.length === 0 ? [] : await tx.workOrderSize.findMany({ where: { workOrderId: { in: workOrderIds } }, select: { workOrderId: true, salesOrderLineId: true } })
  for (const [entry, total] of usedByWorkOrder) {
    const [workOrderId, itemId, colour] = entry.split('|') as [string, string, string]
    const lineIds = new Set(cells.filter((cell) => cell.workOrderId === workOrderId && cell.salesOrderLineId).map((cell) => cell.salesOrderLineId!))
    const sharing = rows.filter((row) => lineIds.has(row.orderLineId) && row.itemId === itemId && (row.itemColourId ?? '-') === colour)
    if (sharing.length === 0 || total.lte(0)) continue
    for (const [rowId, part] of apportion(total.toFixed(4), sharing.map((row) => ({ id: row.id, weight: q(row.expectedQuantity) })))) add(used, rowId, new Dec(part))
  }
  // Returned: to the order the move names by its number, else the newest row of the material.
  const returned = new Map<string, Decimal>()
  for (const [entry, total] of returnedBy) {
    if (total.lte(0)) continue
    const [reference, itemId, colour] = entry.split('|') as [string, string, string]
    const ofMaterial = rows.filter((row) => row.itemId === itemId && (row.itemColourId ?? '-') === colour)
    const named = ofMaterial.filter((row) => row.order.number === reference)
    const target = named.length > 0 ? named : ofMaterial.slice(-1)
    for (const [rowId, part] of apportion(total.toFixed(4), target.map((row) => ({ id: row.id, weight: q(row.expectedQuantity) })))) add(returned, rowId, new Dec(part))
  }
  const brings = new Map<string, Decimal>()
  for (const move of named?.brings ?? []) add(brings, key(move.itemId, move.itemColourId), new Dec(move.baseQuantity))
  for (const [material, value] of brings) add(cameFor, `${named!.orderId}|${material}`, value)
  /** What a row keeps before an older order gets anything: what came for its order, or, once it ended, what it had and what comes for it now. */
  const keepsOf = (row: (typeof rows)[number]): { keeps: string; ended?: boolean } => {
    const at = `${row.orderId}|${key(row.itemId, row.itemColourId)}`
    if (!row.saidAllAt) {
      const own = Dec.max(0, Dec.min(cameFor.get(at) ?? new Dec(0), new Dec(row.expectedQuantity.toString())))
      cameFor.set(at, (cameFor.get(at) ?? new Dec(0)).minus(own))
      return { keeps: own.toFixed(4) }
    }
    const had = new Dec(row.receivedQuantity.toString())
    const left = row.orderId === named?.orderId ? (brings.get(key(row.itemId, row.itemColourId)) ?? new Dec(0)) : new Dec(0)
    const more = Dec.max(0, Dec.min(left, new Dec(row.expectedQuantity.toString()).minus(had)))
    if (more.gt(0)) brings.set(key(row.itemId, row.itemColourId), left.minus(more))
    return { keeps: had.plus(more).toFixed(4), ended: true }
  }
  const counted: CountRow[] = rows.map((row) => ({ id: row.id, itemId: row.itemId, itemColourId: row.itemColourId, expected: q(row.expectedQuantity), used: (used.get(row.id) ?? new Dec(0)).toFixed(4), returned: (returned.get(row.id) ?? new Dec(0)).toFixed(4), ...keepsOf(row) }))
  const totals = new Map([...received.entries()].map(([material, value]) => [material, (value.lt(0) ? new Dec(0) : value).toFixed(4)]))
  const shared = shareReceived(counted, totals)
  let changedRows = 0
  const orders = new Map<string, { id: string; number: string; companyId: string; partyId: string; rows: number }>()
  for (const row of rows) {
    if (wantedKeys && !wantedKeys.has(key(row.itemId, row.itemColourId))) continue
    const next = { receivedQuantity: shared.received.get(row.id) ?? '0.0000', usedQuantity: counted.find((entry) => entry.id === row.id)!.used, returnedQuantity: counted.find((entry) => entry.id === row.id)!.returned }
    if (q(row.receivedQuantity) === next.receivedQuantity && q(row.usedQuantity) === next.usedQuantity && q(row.returnedQuantity) === next.returnedQuantity) continue
    // Less is here than when somebody said "that is all" (its delivery was taken back): it is asked again.
    const again = row.saidAllAt !== null && new Dec(next.receivedQuantity).lt(row.receivedQuantity.toString()) ? { saidAllAt: null, saidAllById: null } : {}
    await tx.customerMaterial.update({ where: { id: row.id }, data: { ...next, ...again, updatedById: actorOf(tools), updatedAt: now, version: { increment: 1 } }, select: { id: true } })
    changedRows += 1
    const entry = orders.get(row.orderId) ?? { id: row.orderId, number: row.order.number, companyId: row.order.companyId, partyId: row.order.partyId /* B-SA-001 */, rows: 0 }
    entry.rows += 1
    orders.set(row.orderId, entry)
  }
  return { changed: changedRows, orders: [...orders.values()] }
}

/** A row as the order's tab reads it (base unit, 4 decimals; no money: customer-owned stock is never valued). */
export function materialView(row: MaterialRow, names: { readonly items: ReadonlyMap<string, { code: string; name: string }>; readonly colours: ReadonlyMap<string, { code: string; name: string | null }> }) {
  const received = q(row.receivedQuantity)
  const used = q(row.usedQuantity)
  const returned = q(row.returnedQuantity)
  return {
    id: row.id,
    orderLineId: row.orderLineId,
    bomRevisionId: row.bomRevisionId,
    bomLineId: row.bomLineId,
    item: { id: row.itemId, code: names.items.get(row.itemId)?.code ?? '?', name: names.items.get(row.itemId)?.name ?? '' },
    colour: row.itemColourId ? { id: row.itemColourId, code: names.colours.get(row.itemColourId)?.code ?? '?', name: names.colours.get(row.itemColourId)?.name ?? null } : null,
    uom: row.uom,
    expected: q(row.expectedQuantity),
    expectedBySize: row.expectedBySize as Record<string, string>,
    received,
    used,
    returned,
    left: leftOf({ received, used, returned }),
    note: row.note,
    version: row.version,
  }
}
