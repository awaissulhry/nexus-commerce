import { createHash } from 'node:crypto'
import type { Uom } from '@nexus/factory-db'
import { lineDifference } from '@nexus/factory-domain/inventory/receipts/rules'
import { DomainError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { DISCREPANCY_OF, type NotGoodFault } from '@nexus/factory-domain/inventory/deliveries/came'
import { quantityText } from '@nexus/factory-domain/inventory/ledger/moves'
import { INVENTORY_RECEIVE } from '@nexus/factory-domain/inventory/permissions'
import { OWN_UNDO_MINUTES } from '@nexus/factory-domain/inventory/stock-now/acts'
import { Dec, ZERO } from '@nexus/factory-domain/tax/decimal'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { asTenantSystem } from '../../production/bundles/codes'
import { formatQuantity } from '@nexus/factory-domain/documents/format'
import { UNITS } from '@nexus/factory-domain/product/units/units'
import { notGoodWords, planCame, type CameLine } from '../deliveries/came'
import { holdPlaceInCommand, holdPlaceOf, materialPlaces, placeKey } from '../deliveries/places'
import { blockersOf } from '../receipts/read'
import { recordReceiptInCommand, type LinePlace } from '../receipts/record'
import { recordDiscrepancyInCommand } from '../receipts/discrepancies'
import { reverseReceiptInCommand } from '../receipts/reverse'
import { untoldGoesToo } from '../receipts/untold'
import { readItems, readOrderLines, readReceiptMoves, RECEIPT_COLUMNS, countsHides, expectedOf } from '../receipts/store'
import { moveOrderAfterFloorReceipt } from '../receiving/progress'
import { expectedOrder, receiverOf } from '../receiving/read'
import { queueLotLabels, queueTags } from '../receiving/tags'
import { withUndoLeft } from './undo-left'
import { leatherToleranceFor } from '../hides/tolerance'
import { differenceTolerance, receiptTolerancesOf } from '../../purchasing/receiving'

/** "3 pcs", "2,5 m": a quantity as people write it, in the paper's language. */
const amountWords = (quantity: string, uom: Uom, locale: 'it' | 'en'): string =>
  `${formatQuantity(quantity, locale)} ${uom === 'PCS' && locale === 'en' ? 'pcs' : UNITS[uom].dimension === 'ITEM' ? UNITS[uom].name[locale] : UNITS[uom].symbol}`

/**
 * A DELIVERY AT THE DOOR, taken in on a phone (inventory.receive at the device's own site). The numbers are what is still open of the order,
 * so "All is here" is one press; less, or a part that is not good, is a number on the thing. It is the receipt every delivery has
 * (receipts/record.ts: its locks, its rules, never more than the order allows), in the tablet's three steps (../receiving/receive.ts): the
 * floor's command, then the order's move, then the labels.
 *
 *   where it goes   what has a label of its own (a lot, a hide) lies at the door until it is put away by its two scans; what has none is said
 *                   to be at its usual place at once: nobody could scan it later. What waits for a test, and what is not good, goes to the hold place
 *   leather         hides are not measured at the door: so many hides and the area of all, shared out and marked "not measured"
 *   not good        written on the receipt with what is wrong with it, by the server: the office reads it at Deliveries and at the bill
 *   more            than the order allows is not taken in (MORE): the phone keeps the numbers and offers what was ordered
 *   the way back    who took it in, on the same device, a few minutes long, while nothing of it was used: the receipt is reversed as the
 *                   office's own Reverse does it. What was used already is named and nothing goes back
 *
 * The supplier is written to by the office only.
 */

export const deliveryRefused = (code: 'CHANGED' | 'NOT_YOURS' | 'TOO_LATE' | 'USED' | 'NOT_THERE' | 'MORE', words: string, facts: Readonly<Record<string, string>> = {}): DomainError =>
  new DomainError('conflict', words, [{ path: `refusal/${code}`, message: words }, ...Object.entries(facts).map(([key, value]) => ({ path: `facts/${key}`, message: value }))])

/** GET /inventory/warehouse-phone/deliveries/:orderId */
export async function deliveryAtDoor(caller: CommandCaller, orderId: string) {
  const read = await expectedOrder(caller, orderId)
  const lines = read.lines.flatMap((line) => {
    const open = new Dec(line.open)
    if (!open.gt(0)) return []
    const hide = line.item.tracking === 'HIDE'
    // The order's own unit (rolls, metres): what is open of it, in that unit.
    const whole = new Dec(line.expected)
    const inUnit = whole.gt(0) ? new Dec(line.quantity).times(open).dividedBy(whole) : ZERO
    return [
      {
        id: line.id,
        name: line.item.name,
        colour: line.colour?.name ?? null,
        tracking: line.item.tracking,
        uom: hide ? line.item.baseUom : line.uom,
        ordered: quantityText(line.quantity),
        open: quantityText(hide ? open : inUnit),
        hides: hide && line.estimatedHides !== null ? Math.max(1, line.estimatedHides - line.hidesReceived) : null,
        waits: line.holds.length > 0,
      },
    ]
  })
  const days = read.lines.map((line) => line.confirmedDate ?? line.needDate).sort()
  return { order: { id: read.order.id, number: read.order.number, version: read.order.version, supplier: read.order.supplier.name, due: days[0] ?? read.order.requestedDate }, closed: read.refusal !== null || lines.length === 0, lines }
}

export interface TakeInBody {
  readonly version: number
  readonly lines: readonly {
    readonly purchaseOrderLineId: string
    readonly came?: string | undefined
    readonly sum?: { readonly area: string; readonly hides: number } | undefined
    readonly notGood?: { readonly fault: NotGoodFault; readonly quantity: string; readonly word?: string | null | undefined } | undefined
  }[]
}

export const keyFor = (name: string, key: string): string => `${name}.${createHash('sha256').update(key).digest('hex').slice(0, 48)}`

/** POST /inventory/warehouse-phone/deliveries/:orderId */
export async function takeIn(caller: CommandCaller & { readonly log?: { warn(details: object, message: string): void } }, orderId: string, body: TakeInBody, idempotencyKey: string | undefined) {
  const context = receiverOf(caller)
  const facts = await caller.withClient(async (db) => {
    const order = isUuid(orderId) ? await db.purchaseOrder.findUnique({ where: { id: orderId }, select: { id: true, companyId: true, siteId: true, partyId: true } }) : null
    const company = order ? await db.company.findUnique({ where: { id: order.companyId }, select: { locale: true } }) : null
    return { order, locale: company?.locale === 'en' ? ('en' as const) : ('it' as const), hold: order ? await holdPlaceOf(db, order.siteId) : null }
  })
  const { order, locale } = facts
  if (!order || order.siteId !== context.siteId || !can(actorOf(context), INVENTORY_RECEIVE, { companyId: order.companyId, siteId: order.siteId })) throw new NotFoundError('Purchase order not found.')
  // A plant without a hold shelf gets its usual places: a delivery never stops for it. The floor may not make a place, so the system does.
  const needsHold = body.lines.some((line) => line.notGood !== undefined)
  const hold = facts.hold ?? (needsHold ? (await command(asTenantSystem(caller, context), { name: 'inventory.usualPlaces', idempotencyKey: keyFor('hold-place', idempotencyKey ?? newId()), input: { siteId: order.siteId } }, async (tools) => {
    const place = await holdPlaceInCommand(tools, { id: order.siteId, companyId: order.companyId })
    tools.audit({ action: 'inventory.usualPlaces', recordType: 'Location', recordId: place.id, companyId: order.companyId, siteId: order.siteId, after: { code: place.code, workerId: context.actorId } })
    return place
  })).result : null)

  const leather = (await leatherToleranceFor(caller, order.companyId)).percent

  const { result } = await command(caller, { name: 'inventory.takeIn', idempotencyKey, input: { orderId, ...body } }, async (tools) => {
    const { tx } = tools
    const { lines: orderLines, received } = await readOrderLines(tx, order.id)
    const items = await readItems(tx, orderLines.map((line) => line.itemId))
    const colours = new Map((await tx.itemColour.findMany({ where: { id: { in: orderLines.flatMap((line) => (line.itemColourId ? [line.itemColourId] : [])) } }, select: { id: true, name: true } })).map((row) => [row.id, row.name]))
    const nameOf = (line: Pick<(typeof orderLines)[number], 'itemId' | 'itemColourId'>) => [items.get(line.itemId)!.name, line.itemColourId ? colours.get(line.itemColourId) : null].filter(Boolean).join(' ')
    const planned = planCame(body.lines as readonly CameLine[], orderLines, items, locale)
    if (planned.lines.length === 0) throw deliveryRefused('NOT_THERE', 'Nothing came: say how many of at least one thing.')
    // Without a label of its own a thing is at its usual place at once; the rest waits at the door for its two scans.
    const taken = new Set(planned.lines.map((line) => line.purchaseOrderLineId))
    const loose = orderLines.filter((line) => taken.has(line.id) && items.get(line.itemId)!.tracking === 'NONE')
    const usual = await materialPlaces(tx, order.siteId, loose.map((line) => ({ itemId: line.itemId, itemColourId: line.itemColourId, itemKind: items.get(line.itemId)!.kind })))
    const dock = await tx.location.findFirst({ where: { siteId: order.siteId, kind: 'RECEIVING', status: 'ACTIVE', blockedAt: null }, orderBy: { code: 'asc' }, select: { id: true, code: true } })
    const places = new Map<string, LinePlace>()
    for (const line of loose) {
      const place = usual.get(placeKey(line)) ?? dock
      const bad = planned.badQuantity.get(line.id)
      if (place) places.set(line.id, { id: place.id, code: place.code, ...(hold ? { hold } : {}), ...(bad ? { badQuantity: bad } : {}) })
    }
    // A thing without lots has nothing that says why it is on hold: its own line of the receipt does, written with the receipt itself.
    const noted = planned.lines.map((line) => {
      const part = planned.badQuantity.has(line.purchaseOrderLineId) ? planned.bad.find((entry) => entry.line.id === line.purchaseOrderLineId) : undefined
      return part ? { ...line, note: `${notGoodWords(locale, part.fault, part.word)} (${amountWords(part.quantity, part.uom as Uom, locale)})` } : line
    })
    const recorded = await recordReceiptInCommand(tools, { purchaseOrderId: order.id, lines: noted }, `inventory.takeIn:${idempotencyKey}`, { expectedVersion: body.version, heldLocation: hold, places, leather }).catch((error: unknown) => {
      // More than the order allows: the door never decides that, and the phone says so in its own words.
      if (error instanceof DomainError && error.code === 'conflict' && (error.issues ?? []).length > 0 && error.issues!.every((issue) => /^body\/lines\/\d+\/(quantity|differenceReason)$/.test(issue.path))) throw deliveryRefused('MORE', error.message)
      throw error
    })
    // The good part of what has no label: where the books say it lies is where the person puts it.
    const placed = loose.flatMap((line) => {
      const place = places.get(line.id)
      const came = planned.lines.find((entry) => entry.purchaseOrderLineId === line.id)
      const good = new Dec(came?.quantity ?? '0').minus(new Dec(planned.badQuantity.get(line.id) ?? '0'))
      return place && good.gt(0) ? [{ name: nameOf(line), quantity: quantityText(good), uom: line.uom as string, place: place.code }] : []
    })
    const numbered = await tx.lot.findMany({ where: { receiptLine: { receiptId: recorded.receiptId } }, orderBy: { code: 'asc' }, select: { id: true, code: true, receiptLine: { select: { purchaseOrderLineId: true } } } })
    const lyingAt = new Map((numbered.length === 0 ? [] : await tx.stockMove.findMany({ where: { lotId: { in: numbered.map((lot) => lot.id) }, toLocation: { isNot: null } }, select: { lotId: true, toLocation: { select: { code: true } } } })).map((move) => [move.lotId, move.toLocation!.code]))
    const toMark = numbered.flatMap((lot) => {
      const line = orderLines.find((entry) => entry.id === lot.receiptLine?.purchaseOrderLineId)
      return line && items.get(line.itemId)!.tracking === 'LOT' ? [{ name: nameOf(line), code: lot.code, place: lyingAt.get(lot.id) ?? null }] : []
    })
    const onHold = planned.bad.map((part) => ({ name: nameOf(part.line), quantity: part.quantity, uom: part.uom as string, place: hold!.code }))
    // Where the things with a label lie now: at the door, to be put away; or, waiting for a test, at the hold place already.
    const labelled = new Set(planned.lines.map((line) => line.purchaseOrderLineId).filter((id) => !loose.some((line) => line.id === id)))
    const lying = labelled.size === 0 ? [] : await tx.stockMove.findMany({ where: { siteId: order.siteId, receiptLine: { receiptId: recorded.receiptId, purchaseOrderLineId: { in: [...labelled] } }, toLocationId: { not: null } }, select: { toLocationId: true, receiptLine: { select: { purchaseOrderLineId: true } } } })
    const linesAt = (at: (locationId: string) => boolean) => new Set(lying.filter((move) => at(move.toLocationId!)).map((move) => move.receiptLine!.purchaseOrderLineId)).size
    const bad = new Set(planned.bad.map((part) => part.line.id))
    const waiting = new Set(lying.filter((move) => hold !== null && move.toLocationId === hold.id && !bad.has(move.receiptLine!.purchaseOrderLineId!)).map((move) => move.receiptLine!.purchaseOrderLineId)).size
    const after = await readOrderLines(tx, order.id)
    const tolerances = await receiptTolerancesOf(tx, order, after.lines, leather)
    // Missing: of the things of this delivery only, in the order's own unit; what is within the tolerance is not missing.
    const missing = orderLines.flatMap((line) => {
      if (!body.lines.some((entry) => entry.purchaseOrderLineId === line.id)) return []
      const came = after.received.get(line.id) ?? received.get(line.id) ?? ZERO
      const now = after.lines.find((entry) => entry.id === line.id) ?? line
      const expected = expectedOf(now, came)
      const open = lineDifference({ expected, receivedBefore: came, receiving: '0', ...differenceTolerance(tolerances.get(line.id), now.areaTolerancePct) }).complete ? ZERO : expected.minus(came)
      const base = new Dec(line.baseQuantity.toString())
      // Hides an order counts are missing by the hide; else leather is missing by its area.
      const hide = items.get(line.itemId)!.tracking === 'HIDE' && !countsHides(now, came)
      return open.gt(0) && base.gt(0) ? [{ name: nameOf(line), quantity: quantityText(hide ? open : open.times(line.quantity.toString()).dividedBy(base).toDecimalPlaces(3)), uom: (hide ? items.get(line.itemId)!.baseUom : line.uom) as string }] : []
    })
    tools.audit({ action: 'inventory.takeIn', recordType: 'GoodsReceipt', recordId: recorded.receiptId, companyId: order.companyId, siteId: order.siteId, after: { number: recorded.number, purchaseOrderId: order.id, onHold: onHold.length, missing: missing.length } })
    return { receiptId: recorded.receiptId, number: recorded.number, things: planned.lines.length, atDoor: linesAt((id) => id !== hold?.id), waiting: hold && waiting > 0 ? { things: waiting, place: hold.code } : null, onHold, placed, toMark, missing, faults: planned.bad.map((part) => ({ orderLineId: part.line.id, fault: part.fault, word: part.word, quantity: part.quantity, uom: part.uom as string })), undoUntil: toUtcIso(new Date(tools.now.getTime() + OWN_UNDO_MINUTES * 60_000)) }
  })
  // command() refused a floor write without a key before this point. The receipt stands whatever comes now; a resend of the press runs it again.
  const key = idempotencyKey!
  try {
    await moveOrderAfterFloorReceipt(caller, context, { id: result.receiptId, number: result.number, purchaseOrderId: order.id }, key)
  } catch (error) {
    caller.log?.warn({ err: error, receiptId: result.receiptId, purchaseOrderId: order.id }, 'warehouse phone: the order was not moved on')
  }
  let labels: number | null = null
  try {
    const printed = await queueTags(caller, context, result.receiptId, { printerId: undefined, language: locale, requestKey: null })
    labels = printed.printer ? await caller.withClient((db) => db.hide.count({ where: { lot: { receiptLine: { receiptId: result.receiptId } } } })) : null
  } catch (error) {
    caller.log?.warn({ err: error, receiptId: result.receiptId }, 'warehouse phone: the labels were not printed')
  }
  // A roll or a box gets its label too; where none could be sent to the printer, its number is written on it.
  const printed = await queueLotLabels(caller, context, result.receiptId, (error, code) => caller.log?.warn({ err: error, lot: code }, 'warehouse phone: a lot label was refused')).catch((error: unknown) => {
    caller.log?.warn({ err: error, receiptId: result.receiptId }, 'warehouse phone: the lot labels were not printed')
    return new Set<string>()
  })
  if (printed.size > 0) labels = (labels ?? 0) + printed.size
  const { faults, ...rest } = result
  const answer = { ...rest, toMark: rest.toMark.filter((lot) => !printed.has(lot.code)) }
  const written = await writeFaults(asTenantSystem(caller, context), { receiptId: result.receiptId, faults, workerId: context.actorId }, keyFor('take-in-faults', key)).catch((error: unknown) => {
    caller.log?.warn({ err: error, receiptId: result.receiptId }, 'warehouse phone: what is not good was not written on the receipt')
    return false
  })
  return { ...withUndoLeft(answer), faultsWritten: written, labels }
}

/**
 * What is wrong with the bad part, on the receipt, as the office's own press writes it: so it is known whatever becomes of the phone. The
 * floor may not write there, so the system does, and the record names the worker. A resend of the press writes it when it was not.
 */
async function writeFaults(system: CommandCaller, input: { readonly receiptId: string; readonly workerId: string; readonly faults: readonly { readonly orderLineId: string; readonly fault: NotGoodFault; readonly word: string | null; readonly quantity: string; readonly uom: string }[] }, key: string): Promise<boolean> {
  if (input.faults.length === 0) return true
  await command(system, { name: 'inventory.takeInFaults', idempotencyKey: key, input }, async (tools) => {
    await tools.tx.$queryRaw`SELECT id FROM "GoodsReceipt" WHERE id = ${input.receiptId}::uuid FOR UPDATE`
    const receipt = await tools.tx.goodsReceipt.findUniqueOrThrow({ where: { id: input.receiptId }, select: RECEIPT_COLUMNS })
    // Taken back meanwhile: nothing about goods that are not here.
    if (receipt.status !== 'POSTED') return { written: 0 }
    const lines = new Map((await tools.tx.goodsReceiptLine.findMany({ where: { receiptId: receipt.id }, select: { id: true, purchaseOrderLineId: true } })).map((row) => [row.purchaseOrderLineId, row.id]))
    for (const fault of input.faults) await recordDiscrepancyInCommand(tools, receipt, { kind: DISCREPANCY_OF[fault.fault], receiptLineId: lines.get(fault.orderLineId) ?? null, quantity: fault.quantity, uom: fault.uom as Uom, note: fault.word })
    tools.audit({ action: 'inventory.takeInFaults', recordType: 'GoodsReceipt', recordId: receipt.id, companyId: receipt.companyId, siteId: receipt.siteId, after: { number: receipt.number, faults: input.faults.length, workerId: input.workerId } })
    return { written: input.faults.length }
  })
  return true
}

/** POST /inventory/warehouse-phone/deliveries/received/:receiptId/back */
export async function takeDeliveryBack(caller: CommandCaller, receiptId: string, idempotencyKey: string | undefined) {
  const context = receiverOf(caller)
  const now = serverClock.now()
  const seen = await caller.withClient(async (db) => {
    const receipt = isUuid(receiptId) ? await db.goodsReceipt.findUnique({ where: { id: receiptId }, select: { id: true, number: true, companyId: true, siteId: true, status: true, version: true, kind: true, createdAt: true, createdById: true } }) : null
    if (!receipt || receipt.siteId !== context.siteId) return null
    const moves = await readReceiptMoves(db, receipt.id)
    // What a customer gave was written by the system for the worker: the receipt names who took it in.
    const own = receipt.kind === 'CUSTOMER_SUPPLIED' ? receipt.createdById === context.actorId : moves.length > 0 && (await db.stockMove.count({ where: { id: { in: moves.map((move) => move.id) }, deviceId: context.deviceId, createdById: context.actorId } })) === moves.length
    return { receipt, own, blockers: receipt.status === 'POSTED' ? await blockersOf(db, moves) : null }
  })
  if (!seen || !can(actorOf(context), INVENTORY_RECEIVE, { companyId: seen.receipt.companyId, siteId: seen.receipt.siteId })) throw new NotFoundError('Goods receipt not found.')
  const { receipt } = seen
  if (!seen.own) throw deliveryRefused('NOT_YOURS', receipt.kind === 'CUSTOMER_SUPPLIED' ? 'Only who took it in takes it back. The office can do it too.' : 'Only who took it in takes it back, on the same phone. The office can do it too.')
  const input = { receiptId: receipt.id }
  const key = keyFor('take-in-back', idempotencyKey ?? '')
  const run = () =>
    command(asTenantSystem(caller, context), { name: 'inventory.takeInBack', idempotencyKey: key, input }, async (tools) => {
      // One at a time: the receipt's row first, then its state is read again.
      await tools.tx.$queryRaw`SELECT id FROM "GoodsReceipt" WHERE id = ${receipt.id}::uuid FOR UPDATE`
      const still = await tools.tx.goodsReceipt.findUniqueOrThrow({ where: { id: receipt.id }, select: { status: true, version: true } })
      if (still.status !== 'POSTED') throw deliveryRefused('CHANGED', 'It was taken back already, or the office changed it.')
      await tools.tx.goodsReceipt.update({ where: { id: receipt.id }, data: { version: { increment: 1 } }, select: { id: true } })
      const reversed = await reverseReceiptInCommand(tools, receipt.id, { reason: 'Taken back at the door right after the press.', key: `inventory.takeInBack:${key}` })
      // What was written beside it and the supplier never heard goes too, as with both of the office's own ways.
      const { cancelled, told } = await untoldGoesToo(tools, reversed.receipt)
      tools.audit({ action: 'inventory.takeInBack', recordType: 'GoodsReceipt', recordId: receipt.id, companyId: receipt.companyId, siteId: receipt.siteId, after: { number: receipt.number, workerId: context.actorId, deviceId: context.deviceId, cancelled, told: told?.number ?? null } })
      return { receiptId: receipt.id, number: receipt.number, supplierKnows: told?.number ?? null }
    })
  // The same press sent again after its answer was lost: the first answer, also when the minutes are over.
  if (receipt.status !== 'POSTED') return (await run()).result
  if (now.getTime() - receipt.createdAt.getTime() > OWN_UNDO_MINUTES * 60_000) throw deliveryRefused('TOO_LATE', 'Too late to take it back here. The office can do it.')
  if (seen.blockers && seen.blockers.blockers.length > 0) {
    const things = seen.blockers.blockers.map((blocker) => `${blocker.items.map((item) => item.code).join(', ')} (${blocker.where})`).join(' · ')
    throw deliveryRefused('USED', `A part of it was moved or used already: ${things}. Bring that back first, then take the delivery back.`, { things })
  }
  return (await run()).result
}
