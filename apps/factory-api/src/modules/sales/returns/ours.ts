import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { protects } from '@nexus/factory-domain/product/styles/rules'
import { ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import { oursAnswer, oursWords, type NumberFacts, type OursAnswer, type OursRefusal } from '@nexus/factory-domain/sales/returns/ours'
import { SALES_RETURNS_DECIDE, SALES_RETURNS_VIEW } from '@nexus/factory-domain/sales/returns/permissions'
import { SHIPPING_VIEW } from '@nexus/factory-domain/shipping/permissions'
import type { CommandTx } from '../../../core/command'
import { finishedPlaces, readSkus, skuKey, type SkuRow } from '../../inventory/finished/post'
import { placesWithArea } from '../../inventory/locations-depth/areas'
import { readBalances } from '../../inventory/ledger/post-moves'
import { locatedKeyOf } from '@nexus/factory-domain/inventory/ledger/moves'
import { reachesStyleBrand } from '../../product/styles/store'
import { lockCells } from '../../shipping/cells'
import { heldMovesOf, heldRows, waitingNumbers } from '../../shipping/shipments/held-back'
import { finishedInStockByCell } from '../../shipping/shipments/stock'
import type { Reader } from './store'
import { skusMeant } from '@nexus/factory-domain/product/sizes/read'

/**
 * "It is ours" (factory-domain sales/returns/ours): WHICH GARMENT IS IT, by what stands on its label (its own number, or its item code or barcode),
 * AND WHERE DOES THE APP SAY THAT IT IS NOW. A garment of a brand the person does not reach, or of another company, is as unknown as a wrong number.
 * An order, a shipment and a return are named only to who may see them.
 */
export interface OursGarment {
  readonly style: { readonly id: string; readonly code: string; readonly name: string; readonly ppe: boolean }
  readonly colourway: { readonly id: string; readonly code: string; readonly name: string }
  readonly size: string
  /** Null: this colour and size has no item code yet, so the stock cannot take it. */
  readonly sku: SkuRow | null
  /** Its own number and batch; null: only a code was named. */
  readonly number: string | null
  readonly batch: string | null
  readonly workOrderId: string | null
  /** Where its pieces lie in the finished goods of the site of the return, the fullest shelf first. */
  readonly shelves: readonly { readonly id: string; readonly code: string; readonly pieces: number }[]
}

export interface Ours {
  readonly garment: OursGarment | null
  readonly answer: OursAnswer
  readonly words: string | null
  readonly names: { readonly order: string | null; readonly shipment: string | null; readonly returnNumber: string | null; readonly onShelves: number }
}

const NAMELESS = { order: null, shipment: null, returnNumber: null, onShelves: 0 } as const
export const refusedOurs = (refusal: OursRefusal, label = ''): Ours => ({ garment: null, answer: { way: null, refusal, forWorkOrder: false }, words: oursWords(refusal, { ...NAMELESS, label, pieces: 1 }), names: NAMELESS })

/** What was typed, exactly: numbers and codes are written in capitals, and "_" and "%" are letters like any other. */
const formsOf = (label: string): string[] => [...new Set([label.trim(), label.trim().toUpperCase()])]

const SERIAL = {
  id: true,
  serial: true,
  status: true,
  siteId: true,
  workOrderId: true,
  workOrderSizeId: true,
  workOrderSize: { select: { styleId: true, colourwayId: true, size: true, salesOrderLineId: true, workOrder: { select: { batchNumber: true } } } },
  shipmentLine: { select: { shipment: { select: { number: true, companyId: true, siteId: true, partyId: true } }, salesOrderLine: { select: { order: { select: { number: true, companyId: true, partyId: true } } } } } },
} as const

/** In a command, before anything is asked: these numbers and their sizes stand still, so that two people cannot take the same garment back. */
export async function lockNumbers(tx: CommandTx, tenantId: string, labels: readonly string[]): Promise<void> {
  const forms = labels.flatMap(formsOf)
  if (forms.length === 0) return
  const serials = await tx.garmentSerial.findMany({ where: { serial: { in: forms } }, select: { id: true, workOrderSizeId: true } })
  if (serials.length === 0) return
  await lockCells(tx, tenantId, serials.map((serial) => serial.workOrderSizeId))
  await tx.$queryRaw`SELECT 1 FROM "GarmentSerial" WHERE id = ANY(${serials.map((serial) => serial.id)}::uuid[]) ORDER BY id FOR UPDATE`
}

export interface OursAsk {
  readonly rma: { readonly id: string; readonly companyId: string; readonly siteId: string; readonly partyId: string }
  readonly label: string
  readonly pieces: number
  readonly counted: boolean | null
}

export async function oursOf(db: Reader, actor: Actor, ask: OursAsk): Promise<Ours> {
  const forms = formsOf(ask.label)
  if (forms[0] === '') return refusedOurs('WHICH')
  const label = ask.label.trim()
  const serial = (await db.garmentSerial.findMany({ where: { serial: { in: forms } }, select: SERIAL }))[0] ?? null
  // The SKU exactly as it is typed comes first, always; only when nothing has it, the same with its size written as the shop writes it ("…-39-42").
  const select = { styleId: true, colourwayId: true, size: true } as const
  const meant = forms.flatMap(skusMeant)
  const cell =
    serial?.workOrderSize ??
    (await db.variant.findFirst({ where: { OR: [{ sku: { in: forms } }, { gtin: { in: forms } }] }, select })) ??
    (meant.length > 0 ? await db.variant.findFirst({ where: { sku: { in: meant } }, select }) : null)
  if (!cell || !(await reachesStyleBrand(db, actor, SALES_RETURNS_DECIDE, cell.styleId))) return refusedOurs('UNKNOWN', label)
  const style = await db.style.findUnique({ where: { id: cell.styleId }, select: { id: true, code: true, name: true, ppeCategory: true, protectionSaid: true, companyId: true } })
  const colourway = await db.colourway.findUnique({ where: { id: cell.colourwayId }, select: { id: true, code: true, name: true } })
  if (!style || !colourway || (style.companyId !== null && style.companyId !== ask.rma.companyId)) return refusedOurs('UNKNOWN', label)

  const sku = (await readSkus(db, style.id, [cell])).get(skuKey(cell.colourwayId, cell.size)) ?? null
  const shelves = sku?.itemId ? await shelvesOf(db, ask.rma.siteId, sku.itemId) : []
  const onShelves = shelves.reduce((sum, shelf) => sum + shelf.pieces, 0)
  const garment: OursGarment = {
    style: { id: style.id, code: style.code, name: style.name, ppe: protects(style) },
    colourway,
    size: cell.size,
    sku,
    number: serial?.serial ?? null,
    batch: serial?.workOrderSize.workOrder.batchNumber ?? null,
    // A move names a work order of its own site only.
    workOrderId: serial?.siteId === ask.rma.siteId ? serial.workOrderId : null,
    shelves,
  }

  let byNumber: NumberFacts | null = null
  if (serial) {
    const shipment = serial.shipmentLine?.shipment ?? null
    const order = serial.shipmentLine?.salesOrderLine.order ?? null
    const waits = (await waitingNumbers(db, { id: serial.id }))[0] ?? null
    const before = waits?.returnLineId ? await db.returnLine.findUnique({ where: { id: waits.returnLineId }, select: { rma: { select: { number: true, companyId: true, siteId: true, partyId: true } } } }) : null
    byNumber = {
      number: serial.serial,
      state: serial.status,
      sample: serial.workOrderSize.salesOrderLineId === null,
      sent: serial.status === 'SHIPPED' && shipment ? { toThem: shipment.partyId === ask.rma.partyId, order: order && can(actor, ORDERS_VIEW, { companyId: order.companyId, partyId: order.partyId }) ? order.number : null } : null,
      packed: serial.status === 'RELEASED' && shipment ? { shipment: can(actor, SHIPPING_VIEW, { companyId: shipment.companyId, siteId: shipment.siteId, partyId: shipment.partyId }) ? shipment.number : null } : null,
      waits: waits ? { returnNumber: before && can(actor, SALES_RETURNS_VIEW, { companyId: before.rma.companyId, siteId: before.rma.siteId, partyId: before.rma.partyId }) ? before.rma.number : null } : null,
      inStock: serial.status === 'RELEASED' && (await inStockOfCell(db, serial, sku?.itemId ?? null)) > 0,
    }
  }
  const elsewhere = byNumber?.inStock && onShelves === 0 && sku?.itemId ? await piecesElsewhere(db, ask.rma, sku.itemId) : 0
  const answer = oursAnswer({ pieces: ask.pieces, byNumber, counted: ask.counted, onShelves, elsewhere, hasItemCode: sku !== null })
  const names = { order: byNumber?.sent?.order ?? null, shipment: byNumber?.packed?.shipment ?? null, returnNumber: byNumber?.waits?.returnNumber ?? null, onShelves }
  return { garment, answer, words: answer.refusal ? oursWords(answer.refusal, { ...names, label, pieces: ask.pieces }) : null, names }
}

/** The garments of this number's size that its work order has among the finished goods, without those that wait in quarantine since. */
async function inStockOfCell(db: Reader, serial: { readonly workOrderId: string; readonly workOrderSizeId: string; readonly workOrderSize: { readonly styleId: string; readonly colourwayId: string; readonly size: string } }, itemId: string | null): Promise<number> {
  if (!itemId) return 0
  const cell = { cellId: serial.workOrderSizeId, workOrderId: serial.workOrderId, ...serial.workOrderSize }
  const counted = (await finishedInStockByCell(db, [cell])).get(serial.workOrderSizeId) ?? 0
  const waiting = new Set((await heldRows(db, { workOrderSizeId: serial.workOrderSizeId })).map((entry) => entry.returnLineId))
  const offTheShelf = (await heldMovesOf(db, [itemId])).filter((move) => move.workOrderId === null && move.returnLineId !== null && waiting.has(move.returnLineId))
  return counted - offTheShelf.reduce((sum, move) => sum + move.held, 0)
}

async function shelvesOf(db: Reader, siteId: string, itemId: string): Promise<OursGarment['shelves']> {
  const places = (await finishedPlaces(db, siteId)).filter((place) => place.status === 'ACTIVE')
  return piecesAt(db, places.map((place) => ({ ...place, siteId })), itemId)
}

async function piecesElsewhere(db: Reader, rma: OursAsk['rma'], itemId: string): Promise<number> {
  const places = (await placesWithArea(db, { companyId: rma.companyId, siteId: { not: rma.siteId } })).filter((place) => place.area.finished)
  return (await piecesAt(db, places, itemId)).reduce((sum, shelf) => sum + shelf.pieces, 0)
}

async function piecesAt(db: Reader, places: readonly { readonly id: string; readonly code: string; readonly siteId: string }[], itemId: string): Promise<OursGarment['shelves']> {
  if (places.length === 0) return []
  const keyOf = (place: { readonly id: string; readonly siteId: string }) => ({ siteId: place.siteId, locationId: place.id, itemId, itemColourId: null, lotId: null, hideId: null })
  const balances = await readBalances(db as CommandTx, places.map(keyOf))
  return places
    .map((place) => ({ id: place.id, code: place.code, pieces: Math.floor(balances.get(locatedKeyOf(keyOf(place)))?.toNumber() ?? 0) }))
    .filter((shelf) => shelf.pieces > 0)
    .sort((a, b) => b.pieces - a.pieces || a.code.localeCompare(b.code))
}
