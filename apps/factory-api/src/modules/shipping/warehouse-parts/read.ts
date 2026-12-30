import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { SHIPPING_CUSTOMS_MANAGE } from '@nexus/factory-domain/shipping/customs/permissions'
import { destinationClassOf } from '@nexus/factory-domain/shipping/customs/rules'
import { carrierNameFor } from '@nexus/factory-domain/shipping/labels/labels'
import { postalAddressOf } from '@nexus/factory-domain/shipping/ddt'
import { PART_WORDS, partBackHeld, partHeld, piecesLeft, lineLeft, serialsLeft, type PartLine, type PartRefusalCode } from '@nexus/factory-domain/shipping/warehouse-leg/parts'
import { SHIPPING_DDT_CANCEL, SHIPPING_DDT_ISSUE, SHIPPING_MANAGE, SHIPPING_VIEW } from '@nexus/factory-domain/shipping/permissions'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { assertMay, mayOn, officeContextOf } from '../access'
import { countryOf, leavingFrom, shipToPlace } from '../customs/facts'
import { customsDocumentsOf, seesValuesOf } from '../customs/papers'
import { liveDdtOf } from '../ddt/store'
import { openAskOf, titlesOf } from '../papers-needed/read'
import { orderRefsOfShipment, ordersOfShipment } from '../shipments/orders-of'
import { readShipment, type ShipmentHeader } from '../store'
import { leavingWarningsOf } from '../warehouse-leg/payment'
import { legOf } from '../warehouse-leg/store'
import { carriageOf } from '../packages/settle'
import { piecesAskedOf, readPackages, shipToOfPackage, type AskedPiece } from '../packages/store'
import { openDeliveriesOfOrders } from '../../brand-book/orders'
import { shipToOfDelivery } from '../deliver-to'
import { customerAddressOf } from '../warehouse-leg/way'
import { labelledParts } from './label'
import { askedOfLines, pieceOfLines } from './package'
import { PART_SELECT, partLinesOf, partNumber } from './store'

/** What the window "Send pieces…" and the shipment's page show of one shipment in our warehouse (./contract.ts). */

const text = (value: unknown, key: string): string | null => {
  const found = value !== null && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined
  return typeof found === 'string' && found.trim() !== '' ? found.trim() : null
}
export const addressOf = (value: unknown) => ({ name: text(value, 'name') ?? '', line1: text(value, 'line1') ?? '', line2: text(value, 'line2'), postalCode: text(value, 'postalCode') ?? '', city: text(value, 'city') ?? '', province: text(value, 'province'), country: text(value, 'country') ?? '' })
const held = (code: PartRefusalCode) => ({ code, words: PART_WORDS[code].en })

/** A customer's package that still stands takes this box whole (one that asks for some pieces of it holds only those: ./package.ts). */
export const askedWhole = async (db: CommandTx, shipmentId: string): Promise<boolean> =>
  (await db.packageLine.count({ where: { warehouseShipmentId: shipmentId, boxPieces: false, takenOutAt: null, package: { state: { in: ['ASKED', 'CHANGED', 'CONFIRMED'] } }, OR: [{ answer: null }, { answer: { not: 'LEFT_OUT' } }] } })) > 0

/** Why nothing of the shipment may be sent on its own now (null: something may), and its lines with what left. */
export async function partFactsOf(db: CommandTx, shipment: ShipmentHeader) {
  const leg = await legOf(db, shipment.id)
  const lines = await partLinesOf(db, shipment.id)
  const live = await liveDdtOf(db, shipment.id)
  const left = piecesLeft(lines)
  const refusal = partHeld({ shipmentStatus: shipment.status, leg: leg ? { arrived: leg.arrivedAt !== null, forwarded: leg.forwardedAt !== null } : null, liveNote: live?.reason ?? null, inPackage: await askedWhole(db, shipment.id), left })
  return { leg, lines, left, refusal }
}

/** The addresses a piece may go to: where the customer wants the goods (../warehouse-leg/way.ts), the order's, a person named for one of the orders, then the customer's own, each once and complete. */
async function addressesOf(db: CommandTx, shipment: ShipmentHeader) {
  const order = await db.salesOrder.findUnique({ where: { id: shipment.salesOrderId }, select: { shipTo: true } })
  const party = await db.party.findUnique({ where: { id: shipment.partyId }, select: { legalName: true } })
  const own = await db.partyAddress.findMany({ where: { partyId: shipment.partyId, status: 'ACTIVE' }, select: { name: true, line1: true, line2: true, postalCode: true, city: true, province: true, country: true, isDefaultShipTo: true }, orderBy: [{ isDefaultShipTo: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }] })
  const seen = new Set<string>()
  const people = [...(await openDeliveriesOfOrders(db, await ordersOfShipment(db, shipment))).values()].map(shipToOfDelivery)
  return [await customerAddressOf(db, shipment), order?.shipTo, ...people, ...own]
    .filter((address) => postalAddressOf(address) !== null)
    .map((address) => ({ ...addressOf(address), name: text(address, 'name') ?? party?.legalName ?? '' }))
    .filter((address) => {
      const key = [address.name, address.line1, address.postalCode, address.city].join('|').toLowerCase()
      return seen.has(key) ? false : (seen.add(key), true)
    })
}

/** How many of a line no package asks for: the same piece on two lines is counted once, on the first of them that has room. */
function freeOf(line: PartLine, lines: readonly PartLine[], names: ReadonlyMap<string, string>, asked: readonly AskedPiece[]): number {
  const piece = names.get(line.shipmentLineId)
  let held = askedOfLines(asked).reduce((sum, ask) => sum + (ask.piece === piece ? ask.quantity : 0), 0)
  for (const other of lines) {
    if (names.get(other.shipmentLineId) !== piece) continue
    const takes = Math.min(held, lineLeft(other))
    held -= takes
    if (other.shipmentLineId === line.shipmentLineId) return lineLeft(other) - takes
  }
  return lineLeft(line)
}

/** The packages that wait for pieces of this box and were agreed: which pieces, to whom, with whom. */
async function packagesOf(db: CommandTx, asked: readonly AskedPiece[], lines: readonly PartLine[], names: ReadonlyMap<string, string>) {
  const agreed = [...new Set(asked.filter((ask) => ask.state === 'CONFIRMED').map((ask) => ask.packageId))]
  return (await readPackages(db, { id: { in: agreed } }, 50, [{ askedAt: 'asc' }, { id: 'asc' }])).map((pack) => {
    const wants = new Map<string, number>()
    for (const ask of askedOfLines(asked)) if (ask.packageId === pack.id) wants.set(ask.piece, (wants.get(ask.piece) ?? 0) + ask.quantity)
    const pieces = lines.flatMap((line) => {
      const piece = names.get(line.shipmentLineId) ?? ''
      const quantity = Math.min(wants.get(piece) ?? 0, lineLeft(line))
      if (quantity > 0) wants.set(piece, wants.get(piece)! - quantity)
      return quantity > 0 ? [{ shipmentLineId: line.shipmentLineId, quantity }] : []
    })
    const carriage = carriageOf(pack)
    return {
      id: pack.id,
      seq: pack.customerSeq,
      pieces,
      to: addressOf(shipToOfPackage(pack)),
      /** Null: the factory picks. */
      transportBy: carriage?.transportBy ?? null,
      carrierName: carriage?.carrierName ?? null,
      ownLabel: pack.courier === 'OWN_LABEL' ? { came: pack.labelFileId !== null } : null,
    }
  })
}

/** Who usually takes pieces from there: the courier of this customer's last ones, else the usual one of the warehouse, else of the factory. */
async function usualCourier(db: CommandTx, warehouseSiteId: string, shipment: ShipmentHeader): Promise<string | null> {
  const last = await db.shipmentWarehousePart.findFirst({ where: { warehouseSiteId, partyId: shipment.partyId, transportBy: 'CARRIER', carrierName: { not: null } }, orderBy: [{ sentAt: 'desc' }, { id: 'desc' }], select: { carrierName: true } })
  if (last?.carrierName) return last.carrierName
  for (const id of [warehouseSiteId, shipment.siteId]) {
    const code = (await db.shippingSettings.findUnique({ where: { id }, select: { defaultCarrierCode: true } }))?.defaultCarrierCode
    if (code) return carrierNameFor('CARRIER', code) ?? code
  }
  return null
}

/** What a customs border asks of some pieces on their own way: what is there, and who was asked for the rest. Null: they cross none. */
async function customsOfPart(db: CommandTx, shipment: ShipmentHeader, piece: { readonly number: string; readonly shipTo: unknown; readonly from: string; readonly by: string }) {
  if (destinationClassOf(countryOf(piece.shipTo), piece.from, shipToPlace(piece.shipTo)) !== 'EXPORT') return null
  const made = await customsDocumentsOf(db, shipment, piece.number)
  const invoice = made.find((document) => document.kind === 'COMMERCIAL_INVOICE')
  const postal = [...made].filter((document) => document.kind !== 'COMMERCIAL_INVOICE').sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]
  const ask = invoice ? null : await openAskOf(db, { type: 'Shipment', id: shipment.id }, titlesOf('CUSTOMS_INVOICE', piece.number))
  const asked = ask?.assigneeId ? await db.user.findUnique({ where: { id: ask.assigneeId }, select: { displayName: true } }) : null
  return { invoice: invoice ? { documentId: invoice.id } : null, postalForm: postal ? { documentId: postal.id } : null, postal: piece.by === 'US', asked: ask ? { name: asked?.displayName ?? null, at: toUtcIso(ask.createdAt) } : null }
}

/** GET /shipping/shipments/:shipmentId/warehouse-parts (shipping.view). */
export async function partsOf(caller: CommandCaller, shipmentId: string) {
  const context = officeContextOf(caller)
  return caller.withClient(async (client) => {
    const shipment = isUuid(shipmentId) ? await readShipment(client, shipmentId) : null
    assertMay(context, SHIPPING_VIEW, SHIPPING_VIEW, shipment)
    const { leg, lines, left, refusal } = await partFactsOf(client, shipment!)
    const orders = await orderRefsOfShipment(client, shipment!)
    const goods = await client.shipmentLine.findMany({
      where: { shipmentId: shipment!.id },
      select: { id: true, size: true, salesOrderLine: { select: { orderId: true } }, workOrderSize: { select: { colourway: { select: { name: true } }, workOrder: { select: { style: { select: { id: true, name: true } } } } } } },
      orderBy: { id: 'asc' },
    })
    const goodOf = new Map(goods.map((row) => [row.id, { name: row.workOrderSize.workOrder.style.name, colour: row.workOrderSize.colourway.name, size: row.size }]))
    const parts = await client.shipmentWarehousePart.findMany({
      where: { shipmentId: shipment!.id },
      select: { ...PART_SELECT, lines: { select: { shipmentLineId: true, quantity: true, serials: true }, orderBy: { id: 'asc' } }, ddt: { select: { id: true, number: true, cancellations: { select: { id: true }, take: 1 } } }, packageLines: { select: { package: { select: { id: true, customerSeq: true, courier: true, labelFileId: true } } }, take: 1 } },
      orderBy: { seq: 'desc' },
    })
    const site = leg ? await client.site.findUnique({ where: { id: leg.warehouseSiteId }, select: { id: true, name: true, address: true } }) : null
    const boxes = await client.parcel.findMany({ where: { shipmentId: shipment!.id }, select: { grossWeightKg: true } })
    const manages = mayOn(context, SHIPPING_MANAGE, shipment!)
    const annuls = mayOn(context, SHIPPING_DDT_CANCEL, shipment!)
    const noRight = shipment!.ddtRequired && !mayOn(context, SHIPPING_DDT_ISSUE, shipment!)
    const labels = await client.storedFile.findMany({ where: { recordType: 'Shipment', recordId: shipment!.id, status: 'AVAILABLE', category: 'CUSTOMER_LABEL' }, select: { id: true, originalName: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 20 })
    const asks = refusal === null ? await leavingWarningsOf(client, shipment!, { toOurWarehouse: false }) : []
    const border = await leavingFrom(client, leg?.warehouseSiteId ?? shipment!.siteId)
    const asked = await piecesAskedOf(client, shipment!.id)
    const names = await pieceOfLines(client, shipment!.id)
    const packages = await packagesOf(client, asked, lines, names)
    const labelled = await labelledParts(client, shipment!.id)
    const customsOf = new Map<string, Awaited<ReturnType<typeof customsOfPart>>>()
    for (const part of parts) if (part.takenBackAt === null) customsOf.set(part.id, await customsOfPart(client, shipment!, { number: partNumber(part), shipTo: part.shipTo, ...border }))
    return {
      shipment: { id: shipment!.id, number: shipment!.number, version: shipment!.version, garments: lines.reduce((sum, line) => sum + line.quantity, 0) },
      warehouse: site ? { siteId: site.id, name: site.name, city: text(site.address, 'city'), country: text(site.address, 'country') ?? '' } : null,
      left,
      held: refusal ? held(refusal) : manages && noRight ? held('NOTE_RIGHT') : null,
      may: manages,
      goods: lines.flatMap((line) => {
        const row = goods.find((entry) => entry.id === line.shipmentLineId)
        const order = orders.find((entry) => entry.id === row?.salesOrderLine.orderId)
        return row && lineLeft(line) > 0
          ? [{ shipmentLineId: line.shipmentLineId, orderId: row.salesOrderLine.orderId, order: order?.number ?? '', styleId: row.workOrderSize.workOrder.style.id, ...goodOf.get(row.id)!, left: lineLeft(line), free: freeOf(line, lines, names, asked), serials: serialsLeft(line) }]
          : []
      }),
      packages,
      note: shipment!.ddtRequired,
      courier: leg ? await usualCourier(client, leg.warehouseSiteId, shipment!) : null,
      paymentDue: asks.includes('PAYMENT_DUE_AT_SHIP'),
      leavingAsks: asks,
      addresses: await addressesOf(client, shipment!),
      boxGrams: boxes.length > 0 && boxes.every((box) => box.grossWeightKg !== null) ? boxes.reduce((sum, box) => sum + Math.round(Number(box.grossWeightKg!.mul(1000).toFixed(0))), 0) : null,
      boxes: Math.max(1, boxes.length),
      labelFiles: labels.map((file) => ({ id: file.id, name: file.originalName })),
      customs: { from: border.from, by: border.by, mine: mayOn(context, SHIPPING_CUSTOMS_MANAGE, shipment!) && seesValuesOf(context), sees: seesValuesOf(context) },
      parts: parts.map((part) => {
        const live = part.ddt !== null && part.ddt.cancellations.length === 0
        const back = partBackHeld({ takenBack: part.takenBackAt !== null, arrived: part.arrivedAt !== null }, shipment!.status) ?? (live && !annuls ? 'NOTE_RIGHT' : null)
        return {
          id: part.id,
          seq: part.seq,
          pieces: part.pieces,
          goods: part.lines.map((line) => ({ ...(goodOf.get(line.shipmentLineId) ?? { name: '', colour: '', size: '' }), quantity: line.quantity, serials: [...line.serials] })),
          to: addressOf(part.shipTo),
          transportBy: part.transportBy,
          carrierName: part.carrierName,
          trackingNumber: part.trackingNumber,
          collectedByName: part.collectedByName,
          note: part.ddt ? { id: part.ddt.id, number: part.ddt.number, live } : null,
          sentAt: toUtcIso(part.sentAt),
          arrivedAt: part.arrivedAt ? toUtcIso(part.arrivedAt) : null,
          package: part.packageLines[0] ? { id: part.packageLines[0].package.id, seq: part.packageLines[0].package.customerSeq } : null,
          takenBackAt: part.takenBackAt ? toUtcIso(part.takenBackAt) : null,
          back: back ? held(back) : null,
          customs: customsOf.get(part.id) ?? null,
          labelMissing: part.takenBackAt === null && part.arrivedAt === null && part.labelFileId === null && !(part.packageLines[0]?.package.courier === 'OWN_LABEL' && part.packageLines[0].package.labelFileId !== null) && !labelled.has(part.id),
        }
      }),
    }
  })
}

/** The part in the caller's reach (shipping.view, else not found) with its shipment's scope. */
export async function readPart(caller: CommandCaller, partId: string) {
  const context = officeContextOf(caller)
  const part = isUuid(partId) ? await caller.withClient((client) => client.shipmentWarehousePart.findUnique({ where: { id: partId }, select: PART_SELECT })) : null
  if (!part || !mayOn(context, SHIPPING_VIEW, part)) throw new NotFoundError('Not found.')
  return part
}
