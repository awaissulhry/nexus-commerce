import { ConflictError, DomainError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { holdReasonInItalian, holdReasonWords } from '@nexus/factory-domain/shipping/cartons/refusals'
import { cartonRefusal, refusalPath, type CartonRefusal, type ScannedPiece } from '@nexus/factory-domain/shipping/cartons/rules'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { SHIPPING_PACK } from '@nexus/factory-domain/shipping/permissions'
import type { CommandCaller, CommandTools, CommandTx } from '../../../core/command'
import { codeOf, nameRefOf } from '../../production/baskets/read'
import { assertMay, shippingContextOf, type ShippingContext } from '../access'
// owr-ov-d (BLOCKS D22): garments beyond their releases move with the shipment's own passed reason.
import { passStoredUnreleased } from '../cells'
import { readShipment, type ShipmentHeader } from '../store'
import { holdInForce, type BenchLine } from './store'
import { skusMeant } from '@nexus/factory-domain/product/sizes/read'

/**
 * The packing bench's shared steps (B-W2b-384): who may work on a shipment, a refusal in words with its code, the hold
 * check, what a scanned code is, and the moves of one garment between a cell's lines and a carton's contents. Every write
 * here runs inside a command on the Shipment (its version bump locks the row; the cell's shipping lock follows).
 */

/** Refuses with the words and the code (`refusal/<CODE>`: the screens word it, floor-sync keeps it as the module's own). */
export function refused(refusal: CartonRefusal): never {
  throw new DomainError('conflict', refusal.message, [{ path: refusalPath(refusal.code), message: refusal.message, ...(refusal.words && { words: refusal.words }) }])
}

/** The shipment the caller may see (`see`) and work on (`permission`): the office's within its grants, a floor device's at its own site. */
export async function benchShipment(caller: CommandCaller, shipmentId: string, see: Permission = SHIPPING_PACK, permission: Permission = SHIPPING_PACK): Promise<{ context: ShippingContext; shipment: ShipmentHeader }> {
  const context = shippingContextOf(caller)
  const shipment = await caller.withClient((client) => readShipment(client, shipmentId))
  assertMay(context, see, permission, shipment)
  return { context, shipment: shipment! }
}

/** Inside the command: nothing goes into a held shipment's cartons (the database refuses it too). */
export async function refuseIfHeld(tx: CommandTx, shipmentId: string): Promise<void> {
  const hold = await holdInForce(tx, shipmentId)
  if (hold) refused(cartonRefusal('ON_HOLD', { reason: holdReasonWords(hold.reason), reasonIt: holdReasonInItalian(hold.reason) }))
}

/** Who did it: the office user or the floor worker. */
export const actorIdOf = (tools: Pick<CommandTools, 'context'>): string | null => (tools.context.audience === 'office' || tools.context.audience === 'floor' ? tools.context.actorId : null)

/** A code as scanned or typed, and its upper-case form (labels print codes in capitals). */
const forms = (code: string): string[] => [...new Set([code.trim(), code.trim().toUpperCase()])]

/** The number on the card of a basket without its "B-" ("0001J2"). */
const BARE_NUMBER = /^[0-9A-Z]{4,8}$/i

/**
 * What a scanned or typed code may mean, the first that is a piece counts: a basket's name typed from its card ("B-0001J2", in small letters
 * too) is its card; its number alone ("0001j2") is the card only where nothing else has that code (a serial, a barcode or a batch wins).
 */
export async function codesOf(caller: CommandCaller, code: string, siteId: string): Promise<readonly string[]> {
  if (nameRefOf(code)) return [await codeOf(caller, code.trim(), siteId)]
  if (!BARE_NUMBER.test(code.trim())) return [code]
  const card = await codeOf(caller, `B-${code.trim()}`, siteId)
  // Its own name back: no basket at this site, or more than one, has the number.
  return nameRefOf(card) ? [code] : [code, card]
}

/** The piece the first of these codes names (see `codesOf`), or null. */
export async function pieceNamed(tx: CommandTx, codes: readonly string[], cellId: string | null, lines: readonly BenchLine[]): Promise<ScannedPiece | null> {
  for (const code of codes) {
    const piece = await pieceOf(tx, code, cellId, lines)
    if (piece) return piece
  }
  return null
}

/**
 * What a scanned code is: a garment serial, a SKU or barcode (GTIN) of the colour × size matrix, the card of a basket, or a
 * batch (or work order) number of a batch label — preferring the work order on this shipment — with the cell the packer chose. Null:
 * nothing of this factory has it.
 */
async function pieceOf(tx: CommandTx, code: string, cellId: string | null, lines: readonly BenchLine[]): Promise<ScannedPiece | null> {
  const codes = forms(code)
  const serial = await tx.garmentSerial.findFirst({
    where: { serial: { in: codes } },
    select: {
      id: true,
      serial: true,
      status: true,
      shipmentLineId: true,
      parcelId: true,
      workOrderSizeId: true,
      bundleId: true,
      workOrderSize: { select: { workOrderId: true, salesOrderLineId: true, size: true, colourway: { select: { id: true, code: true } }, workOrder: { select: { style: { select: { id: true, code: true } } } } } },
    },
  })
  if (serial) {
    return {
      kind: 'SERIAL',
      serialId: serial.id,
      serial: serial.serial,
      cellId: serial.workOrderSizeId,
      styleId: serial.workOrderSize.workOrder.style.id,
      styleCode: serial.workOrderSize.workOrder.style.code,
      colourwayId: serial.workOrderSize.colourway.id,
      colourwayCode: serial.workOrderSize.colourway.code,
      size: serial.workOrderSize.size,
      status: serial.status,
      forOrder: serial.workOrderSize.salesOrderLineId !== null,
      shipmentLineId: serial.shipmentLineId,
      onThisShipment: serial.shipmentLineId !== null && lines.some((line) => line.id === serial.shipmentLineId),
      parcelId: serial.parcelId,
      bundleId: serial.bundleId,
      workOrderId: serial.workOrderSize.workOrderId,
    }
  }
  // The SKU exactly as it is scanned comes first, always; only when nothing has it, the same with its size written as the shop writes it ("…-39-42").
  const select = { size: true, colourway: { select: { id: true, code: true, style: { select: { id: true, code: true } } } } } as const
  const meant = codes.flatMap(skusMeant)
  const variant =
    (await tx.variant.findFirst({ where: { OR: [{ sku: { in: codes } }, { gtin: { in: codes } }] }, select })) ?? (meant.length > 0 ? await tx.variant.findFirst({ where: { sku: { in: meant } }, select }) : null)
  if (variant) {
    return { kind: 'SKU', code: code.trim(), styleId: variant.colourway.style.id, styleCode: variant.colourway.style.code, colourwayId: variant.colourway.id, colourwayCode: variant.colourway.code, size: variant.size }
  }
  const basket = await tx.bundle.findFirst({
    where: { status: { not: 'VOID' }, code: { in: codes } },
    select: { id: true, code: true, quantity: true, workOrderId: true, workOrderSizeId: true, workOrderSize: { select: { size: true, colourway: { select: { id: true, code: true } }, workOrder: { select: { style: { select: { id: true, code: true } } } } } } },
  })
  if (basket) {
    const { size, colourway, workOrder } = basket.workOrderSize
    return { kind: 'BASKET', bundleId: basket.id, code: basket.code, workOrderId: basket.workOrderId, cellId: basket.workOrderSizeId, styleId: workOrder.style.id, styleCode: workOrder.style.code, colourwayId: colourway.id, colourwayCode: colourway.code, size, quantity: basket.quantity }
  }
  const orders = await tx.workOrder.findMany({ where: { OR: [{ batchNumber: { in: codes } }, { number: { in: codes } }] }, select: { id: true }, take: 20 })
  const order = orders.find((entry) => lines.some((line) => line.workOrderId === entry.id)) ?? orders[0]
  return order ? { kind: 'BATCH', code: code.trim(), workOrderId: order.id, cellId: cellId !== null && isUuid(cellId) ? cellId : null } : null
}

/** The carton contents of a line in its carton changed by `by` garments (made, grown, shrunk or removed). */
export async function changeContents(tools: CommandTools, shipment: ShipmentHeader, line: { readonly id: string; readonly parcelId: string; readonly size: string }, by: number): Promise<void> {
  const row = await tools.tx.parcelLine.findFirst({ where: { shipmentLineId: line.id, parcelId: line.parcelId }, select: { id: true, quantity: true } })
  if (!row) {
    if (by < 0) throw new ConflictError('This line has no garment in that carton.', 'Questa riga non ha capi in quella scatola.')
    await tools.tx.parcelLine.create({
      data: { id: newId(), siteId: shipment.siteId, partyId: shipment.partyId, shipmentId: shipment.id, parcelId: line.parcelId, shipmentLineId: line.id, size: line.size, quantity: by, createdById: actorIdOf(tools) },
      select: { id: true },
    })
  } else if (row.quantity + by === 0) {
    await tools.tx.parcelLine.delete({ where: { id: row.id }, select: { id: true } })
  } else {
    await tools.tx.parcelLine.update({ where: { id: row.id }, data: { quantity: row.quantity + by, version: { increment: 1 } }, select: { id: true } })
  }
}

/**
 * `count` garments of `from` (one, unless a basket's card says more) move to `toParcelId` (a carton, or null: loose): the line
 * itself (`whole`), onto the cell's line there (`into`), or as a new line of them. The source shrinks or goes first (the cell's caps are counted over the
 * lines). Answers the line that now holds the garment. Its contents and serial are the caller's. `floorReason`: cells.ts
 * floorUnreleasedReason.
 */
export async function moveGarment(tools: CommandTools, shipment: ShipmentHeader, from: BenchLine, into: BenchLine | null, toParcelId: string | null, whole: boolean, floorReason: string | null, count = 1): Promise<{ readonly id: string; readonly parcelId: string | null; readonly size: string }> {
  if (whole) {
    await tools.tx.shipmentLine.update({ where: { id: from.id }, data: { parcelId: toParcelId, version: { increment: 1 } }, select: { id: true } })
    return { id: from.id, parcelId: toParcelId, size: from.size }
  }
  // owr-ov-d (BLOCKS D22): garments beyond their releases move with the shipment's own passed reason (cells.ts).
  await passStoredUnreleased(tools, shipment.id, from.workOrderSizeId, floorReason)
  if (from.quantity === count) await tools.tx.shipmentLine.delete({ where: { id: from.id }, select: { id: true } })
  else await tools.tx.shipmentLine.update({ where: { id: from.id }, data: { quantity: from.quantity - count, version: { increment: 1 } }, select: { id: true } })
  if (into) {
    await tools.tx.shipmentLine.update({ where: { id: into.id }, data: { quantity: into.quantity + count, version: { increment: 1 } }, select: { id: true } })
    return { id: into.id, parcelId: toParcelId, size: into.size }
  }
  const id = newId()
  await tools.tx.shipmentLine.create({
    data: {
      id,
      siteId: shipment.siteId,
      partyId: shipment.partyId,
      shipmentId: shipment.id,
      parcelId: toParcelId,
      workOrderId: from.workOrderId,
      workOrderSizeId: from.workOrderSizeId,
      salesOrderLineId: from.salesOrderLineId,
      size: from.size,
      quantity: count,
      createdById: actorIdOf(tools),
    },
    select: { id: true },
  })
  return { id, parcelId: toParcelId, size: from.size }
}
