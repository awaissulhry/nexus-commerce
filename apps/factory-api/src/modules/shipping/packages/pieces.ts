import { paperLanguageOf } from '@nexus/factory-domain/documents/model'
import { productNamesIn, type ReaderLocale, everyNameOf } from '../../../platform/portal/product-name'
import type { Prisma } from '@nexus/factory-db'
import { JOIN_ORDER_STATUSES } from '@nexus/factory-domain/shipping/shipments'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { kindOfGarment, type OwnPiece } from '@nexus/factory-domain/shipping-packages/proposals'
import { heldPieces, OPEN_PACKAGE_STATES, pieceKey, type PackageState, type PieceRef } from '@nexus/factory-domain/shipping-packages/rules'
import { shippable } from '@nexus/factory-domain/shipping/shipments'
import { activeHoldsOf } from '../../quality/holds/checks'
import { cellCounts } from '../cells'
import { readBackorders } from '../shipments/backorder'
import { shipByLookup } from '../queue/promise'
import { boxesOfPackages, lineFacts, readPackages, type BoxRow, type PackageRow, type Reader } from './store'

/**
 * The pieces of ONE customer in one company, for its list "Ready to send", for the checks of an ask, and for what the app proposes. The
 * wall: every read starts from the customer; no function here takes "all customers", so no caller can make the mistake.
 *
 * A piece is a size of a line of an open order. Of what is still to ship (the backorder: shipments/backorder.ts, one rule for all readers):
 *
 *   ready     quality released it and does not hold it again, no shipment holds it, and no package asked for it before
 *   soon      it is not ready; the promised day of its line and size says when
 *   packing   the factory has it on a shipment that nobody asked for as a package: "The factory is packing it already"
 *
 * A piece that an open package asks for is held by it, whether it is ready or not: it is in no second package. Packages take what is ready
 * in the order they were asked.
 */

/** What a piece is, as the order says it. */
export interface PieceOf extends PieceRef {
  readonly orderId: string
  readonly orderNumber: string
  readonly orderSeq: number | null
  readonly orderRef: string | null
  readonly lineSeq: number
  readonly styleId: string
  readonly styleName: string
  /** What the delivery's papers call it, where its reader knows it by another name. */
  readonly paperName: string | null
  readonly styleCode: string
  /** What kind of garment it is; null: nobody said (only the same product is of its kind). */
  readonly kind: string | null
  readonly colourwayId: string
  readonly colourName: string
  /** The product's sizes in their order. */
  readonly range: readonly string[]
  /** One garment for one rider; `size` is then the size it is graded from and is shown to nobody as "size L". */
  readonly madeToMeasure: boolean
  /** The size in the customer's own words, when it typed one. */
  readonly sizeText: string | null
}

export interface PieceRow extends PieceOf {
  readonly ordered: number
  /** Still to ship: not left, not on a shipment. */
  readonly open: number
  readonly ready: number
  readonly soon: number
  /** On shipments nobody asked for as a package. */
  readonly packing: number
  /** The promised day of what is not ready; null: none promised. */
  readonly readyOn: BusinessDate | null
  /** Released or not, asked for by these open packages and on no shipment yet. */
  readonly promised: readonly { readonly packageId: string; readonly seq: number | null; readonly quantity: number }[]
  /** In which open packages, and how many that have not left. */
  readonly inPackages: readonly { readonly packageId: string; readonly seq: number | null; readonly quantity: number }[]
}

export interface CustomerPieces {
  readonly rows: readonly PieceRow[]
  readonly byKey: ReadonlyMap<string, PieceRow>
  /** The open packages, the first asked first, with their live shipments. */
  readonly packages: readonly PackageRow[]
  readonly boxes: ReadonlyMap<string, readonly BoxRow[]>
  /** What of a package's own pieces is ready for it now: its shipments' and, in the order of asking, the released ones. */
  readyFor(packageId: string, piece: PieceRef): number
}

/** At most this many open packages of one customer are read (each holds pieces). */
const MAX_OPEN = 500

/**
 * The packages that hold pieces: waiting for an answer, or confirmed with something that has not left (a shipment still here, none made yet,
 * a piece that waits, goods in our warehouse not sent on). A package that left stays confirmed for ever and holds nothing.
 */
const STILL_HOLDS: Prisma.PackageWhereInput = {
  OR: [
    { state: { in: OPEN_PACKAGE_STATES.filter((state) => state !== 'CONFIRMED') } },
    {
      state: 'CONFIRMED',
      OR: [
        { shipments: { some: { status: { in: ['DRAFT', 'PACKED'] } } } },
        { shipments: { none: { status: { not: 'CANCELLED' } } }, lines: { some: { takenOutAt: null, place: 'FACTORY' } } },
        { lines: { some: { takenOutAt: null, answer: 'WAIT_UNTIL' } } },
        { lines: { some: { takenOutAt: null, place: 'OUR_WAREHOUSE', boxPieces: true, warehousePartId: null, answer: { not: 'LEFT_OUT' } } } },
        { lines: { some: { takenOutAt: null, place: 'OUR_WAREHOUSE', boxPieces: false, warehouseShipment: { status: 'SHIPPED', warehouseLeg: { is: { forwardedAt: null } } } } } },
      ],
    },
  ],
}

const LINE = {
  id: true,
  orderId: true,
  seq: true,
  kind: true,
  styleId: true,
  colourwayId: true,
  sizeText: true,
  style: { select: { code: true, name: true, nameI18n: true, productType: true, productTypeProfileId: true, sizes: true } },
  colourway: { select: { name: true } },
} as const

type NamedLine = { readonly id: string; readonly orderId: string; readonly styleId: string; readonly style: { readonly name: string } }
/**
 * What the delivery note calls each line's product: what is printed on it once it is issued, whatever the product is called today; before that, the
 * name it will be printed with, in the language of the line's ORDER (shipping/ddt).
 */
async function papersNameOf(db: Reader, lines: readonly NamedLine[], languageOf: (orderId: string) => ReaderLocale): Promise<(line: NamedLine) => string> {
  const styleIds = [...new Set(lines.map((line) => line.styleId))]
  const names = { it: await productNamesIn(db, styleIds, 'it'), en: await productNamesIn(db, styleIds, 'en') }
  const all = await everyNameOf(db, styleIds)
  const issued = await db.ddt.findMany({ where: { shipment: { is: { lines: { some: { salesOrderLineId: { in: lines.map((line) => line.id) } } } } }, cancellations: { none: {} } }, select: { lines: true }, orderBy: [{ issuedAt: 'asc' }, { id: 'asc' }] })
  const printed = new Map<string, string>()
  for (const paper of issued) for (const entry of Array.isArray(paper.lines) ? (paper.lines as { salesOrderLineId?: unknown; description?: unknown }[]) : []) if (typeof entry?.salesOrderLineId === 'string' && typeof entry.description === 'string') printed.set(entry.salesOrderLineId, entry.description)
  return (line) => {
    const words = printed.get(line.id)
    // The printed words begin with the product's name: the longest of its names they begin with, else what stands before the first comma.
    if (words !== undefined) return [...(all.get(line.styleId) ?? [line.style.name])].filter((name) => words.startsWith(name)).sort((a, b) => b.length - a.length)[0] ?? words.split(', ')[0]!.trim()
    return names[languageOf(line.orderId)].get(line.styleId) ?? line.style.name
  }
}

/** What these order lines are, whatever state their order is in (a package's lines keep their names when the order ends). */
export async function pieceNames(db: Reader, partyId: string, lineIds: readonly string[], /** a customer reads it: the product in their language */ locale?: ReaderLocale): Promise<Map<string, Omit<PieceOf, 'size'>>> {
  const ids = [...new Set(lineIds)]
  if (ids.length === 0) return new Map()
  const lines = await db.salesOrderLine.findMany({ where: { id: { in: ids }, partyId }, select: LINE })
  const orders = new Map((await db.salesOrder.findMany({ where: { id: { in: [...new Set(lines.map((line) => line.orderId))] } }, select: { id: true, number: true, customerSeq: true, customerRef: true, language: true } })).map((order) => [order.id, order]))
  const names = locale ? await productNamesIn(db, [...new Set(lines.map((line) => line.styleId))], locale) : null
  const onPapers = locale ? await papersNameOf(db, lines, (orderId) => paperLanguageOf(orders.get(orderId)?.language)) : null
  return new Map(
    lines.map((line) => {
      const order = orders.get(line.orderId)
      const styleName = names?.get(line.styleId) ?? line.style.name
      const printed = onPapers?.(line) ?? null
      return [
        line.id,
        {
          salesOrderLineId: line.id,
          orderId: line.orderId,
          orderNumber: order?.number ?? '',
          orderSeq: order?.customerSeq ?? null,
          orderRef: order?.customerRef?.trim() || null,
          lineSeq: line.seq,
          styleId: line.styleId,
          styleName,
          paperName: printed === styleName ? null : printed,
          styleCode: line.style.code,
          kind: kindOfGarment(line.style),
          colourwayId: line.colourwayId,
          colourName: line.colourway.name,
          range: line.style.sizes,
          madeToMeasure: line.kind === 'MADE_TO_MEASURE',
          sizeText: line.sizeText?.trim() || null,
        },
      ]
    }),
  )
}

/**
 * How many released pieces of each cell quality holds again (its work order, or one garment by its serial): the packing table would refuse
 * them, so they are not ready. Only the cells that have some.
 */
export async function heldByQuality(db: Reader, cells: readonly { readonly id: string; readonly workOrderId: string }[]): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  if (cells.length === 0) return out
  const orders = new Set((await activeHoldsOf(db, 'WorkOrder', cells.map((cell) => cell.workOrderId))).flatMap((hold) => hold.subjectIds))
  const whole = cells.filter((cell) => orders.has(cell.workOrderId))
  for (const [id, count] of await cellCounts(db, whole.map((cell) => cell.id))) if (shippable(count) > 0) out.set(id, shippable(count))
  const single = cells.filter((cell) => !orders.has(cell.workOrderId))
  const serials = single.length > 0 ? await db.garmentSerial.findMany({ where: { workOrderSizeId: { in: single.map((cell) => cell.id) }, status: 'RELEASED', shipmentLineId: null }, select: { id: true, workOrderSizeId: true } }) : []
  const held = new Set((await activeHoldsOf(db, 'GarmentSerial', serials.map((serial) => serial.id))).flatMap((hold) => hold.subjectIds))
  for (const serial of serials) if (held.has(serial.id)) out.set(serial.workOrderSizeId, (out.get(serial.workOrderSizeId) ?? 0) + 1)
  return out
}

/**
 * Every piece of the customer's open orders in the company, with what is free of it and who holds the rest. `packageId`: this package counts
 * whatever its shipments say: while its pieces are laid anew it can have none that is still here.
 */
export async function customerPieces(db: Reader, place: { readonly companyId: string; readonly partyId: string; readonly packageId?: string }): Promise<CustomerPieces> {
  const orders = await db.salesOrder.findMany({ where: { companyId: place.companyId, partyId: place.partyId, status: { in: [...JOIN_ORDER_STATUSES] } }, select: { id: true } })
  const packages = await readPackages(db, { companyId: place.companyId, partyId: place.partyId, OR: [STILL_HOLDS, ...(place.packageId ? [{ id: place.packageId }] : [])] }, MAX_OPEN, [{ askedAt: 'asc' }, { id: 'asc' }])
  const boxes = await boxesOfPackages(db, packages)
  const back = await readBackorders(db, orders.map((order) => order.id), null)
  const sized = [...back.values()].flat()
  const names = await pieceNames(db, place.partyId, sized.map((line) => line.lineId))
  const keys = sized.flatMap((line) => line.sizes.map((size) => ({ salesOrderLineId: line.lineId, size: size.size })))
  const promised = await shipByLookup(db, keys)
  const cells = sized.length > 0 ? await db.workOrderSize.findMany({ where: { salesOrderLineId: { in: sized.map((line) => line.lineId) }, partyId: place.partyId, workOrder: { kind: { not: 'REPAIR' } } }, select: { id: true, workOrderId: true, salesOrderLineId: true, size: true } }) : []
  const quality = new Map<string, number>()
  for (const [cellId, quantity] of await heldByQuality(db, cells)) {
    const cell = cells.find((entry) => entry.id === cellId)!
    const key = pieceKey({ salesOrderLineId: cell.salesOrderLineId!, size: cell.size })
    quality.set(key, (quality.get(key) ?? 0) + quantity)
  }

  // What each open package holds beside its shipments, the first asked first; and what of a piece lies on packages' shipments.
  const onBoxes = new Map<string, number>()
  const beside = new Map<string, { packageId: string; seq: number | null; quantity: number }[]>()
  const inPackages = new Map<string, { packageId: string; seq: number | null; quantity: number }[]>()
  const boxed = new Map<string, Map<string, number>>()
  for (const pack of packages) {
    const own = new Map<string, number>()
    const gone = new Map<string, number>()
    for (const box of boxes.get(pack.id) ?? []) {
      if (box.place !== 'FACTORY') continue
      for (const line of box.lines) {
        const key = pieceKey(line)
        own.set(key, (own.get(key) ?? 0) + line.quantity)
        if (box.status === 'DRAFT' || box.status === 'PACKED') onBoxes.set(key, (onBoxes.get(key) ?? 0) + line.quantity)
        else gone.set(key, (gone.get(key) ?? 0) + line.quantity)
      }
    }
    boxed.set(pack.id, own)
    for (const [key, piece] of heldPieces(pack.state as PackageState, pack.lines.map(lineFacts))) {
      const waits = Math.max(0, piece.quantity - (own.get(key) ?? 0))
      if (waits > 0) beside.set(key, [...(beside.get(key) ?? []), { packageId: pack.id, seq: pack.customerSeq, quantity: waits }])
      const here = piece.quantity - (gone.get(key) ?? 0)
      if (here > 0) inPackages.set(key, [...(inPackages.get(key) ?? []), { packageId: pack.id, seq: pack.customerSeq, quantity: here }])
    }
  }

  const releasedOf = new Map<string, number>()
  const rows: PieceRow[] = []
  for (const line of sized) {
    const name = names.get(line.lineId)
    if (!name) continue
    for (const size of line.sizes) {
      const piece = { salesOrderLineId: line.lineId, size: size.size }
      const key = pieceKey(piece)
      const held = (beside.get(key) ?? []).reduce((sum, entry) => sum + entry.quantity, 0)
      const released = Math.max(0, size.readyNow - (quality.get(key) ?? 0))
      const ready = Math.max(0, released - held)
      releasedOf.set(key, released)
      rows.push({
        ...name,
        size: size.size,
        ordered: size.ordered,
        open: size.backorder,
        ready,
        soon: Math.max(0, size.backorder - held - ready),
        packing: Math.max(0, size.open - (onBoxes.get(key) ?? 0)),
        readyOn: promised(line.lineId, size.size),
        promised: beside.get(key) ?? [],
        inPackages: inPackages.get(key) ?? [],
      })
    }
  }
  rows.sort((a, b) => (a.orderSeq ?? 0) - (b.orderSeq ?? 0) || a.lineSeq - b.lineSeq || placeIn(a) - placeIn(b) || a.size.localeCompare(b.size, undefined, { numeric: true }))
  return {
    rows,
    byKey: new Map(rows.map((row) => [pieceKey(row), row])),
    packages,
    boxes,
    readyFor(packageId, piece) {
      const key = pieceKey(piece)
      let left = releasedOf.get(key) ?? 0
      for (const entry of beside.get(key) ?? []) {
        if (entry.packageId === packageId) return (boxed.get(packageId)?.get(key) ?? 0) + Math.min(left, entry.quantity)
        left = Math.max(0, left - entry.quantity)
      }
      // Nothing of it waits beside its shipments: all it asked of this piece lies on them.
      return boxed.get(packageId)?.get(key) ?? 0
    },
  }
}

const placeIn = (row: PieceRow): number => {
  const place = row.range.indexOf(row.size)
  return place === -1 ? row.range.length : place
}

/** The free pieces of the customer as the proposals read them. */
export const freePieces = (pieces: CustomerPieces): OwnPiece[] =>
  pieces.rows.map((row) => ({ salesOrderLineId: row.salesOrderLineId, size: row.size, styleId: row.styleId, colourwayId: row.colourwayId, kind: row.kind, madeToMeasure: row.madeToMeasure, ready: row.ready }))

// ---- goods in our warehouses ---------------------------------------------------------------------------------------------------------

/** Pieces of a box that a package asks for and that are still there. */
export interface AskedOfBox {
  readonly packageId: string
  readonly seq: number | null
  readonly quantity: number
}
/** A shipment of the customer that lies in one of our warehouses: it goes on whole, or some pieces of it on their own. */
export interface WarehouseBox {
  readonly shipmentId: string
  readonly placeName: string
  readonly placeCity: string | null
  readonly since: Date
  readonly labelSent: boolean
  /** The package that asks for the whole of it. */
  readonly inPackage: { readonly packageId: string; readonly seq: number | null } | null
  /** Pieces of it left on their own: it never goes whole again. */
  readonly partsLeft: boolean
  /** What is still there, and which packages ask for how much of it. */
  readonly lines: readonly (PieceRef & { readonly quantity: number; readonly asked: readonly AskedOfBox[] })[]
}

/** How many of a line are free for `own` (a package that is being changed; null: a new one). */
export const freeInBox = (box: WarehouseBox, line: WarehouseBox['lines'][number], own: string | null = null): number =>
  box.inPackage && box.inPackage.packageId !== own ? 0 : Math.max(0, line.quantity - line.asked.filter((entry) => entry.packageId !== own).reduce((sum, entry) => sum + entry.quantity, 0))
/** What both doors say of one line of a box: how many may go on their own, and what other packages take of it. */
export const boxShareOf = (box: WarehouseBox, line: WarehouseBox['lines'][number], own: string | null = null) => ({
  salesOrderLineId: line.salesOrderLineId,
  sizeKey: line.size,
  free: freeInBox(box, line, own),
  asked: line.asked.filter((entry) => entry.packageId !== own).map((entry) => ({ id: entry.packageId, seq: entry.seq, quantity: entry.quantity })),
})
/** Whether the whole box is free for `own`: nothing of it left, and no other package asks for any of it. */
export const wholeIsFree = (box: WarehouseBox, own: string | null = null): boolean => !box.partsLeft && box.lines.every((line) => freeInBox(box, line, own) === line.quantity)

const cityOf = (address: unknown): string | null => {
  const city = address !== null && typeof address === 'object' ? (address as Record<string, unknown>).city : null
  return typeof city === 'string' && city.trim() !== '' ? city.trim() : null
}

/** The customer's shipments that arrived at a warehouse of ours and were not sent on, with what is still there of each. */
export async function warehouseBoxes(db: Reader, place: { readonly companyId: string; readonly partyId: string }, packages: readonly PackageRow[], only?: readonly string[]): Promise<WarehouseBox[]> {
  const legs = await db.shipmentWarehouseLeg.findMany({
    where: { companyId: place.companyId, partyId: place.partyId, arrivedAt: { not: null }, forwardedAt: null, shipment: { status: 'SHIPPED', ...(only ? { id: { in: [...only] } } : {}) } },
    select: { shipmentId: true, warehouseSiteId: true, arrivedAt: true, customerLabelFileId: true, shipment: { select: { lines: { select: { salesOrderLineId: true, size: true, quantity: true, warehousePartLines: { where: { part: { takenBackAt: null } }, select: { quantity: true } } }, orderBy: { id: 'asc' } } } } },
    orderBy: [{ arrivedAt: 'asc' }, { shipmentId: 'asc' }],
  })
  if (legs.length === 0) return []
  const sites = new Map((await db.site.findMany({ where: { id: { in: [...new Set(legs.map((leg) => leg.warehouseSiteId))] } }, select: { id: true, name: true, address: true } })).map((site) => [site.id, site]))
  const whole = new Map<string, { packageId: string; seq: number | null }>()
  const some = new Map<string, AskedOfBox[]>()
  for (const pack of packages)
    for (const line of pack.lines) {
      if (line.warehouseShipmentId === null || line.answer === 'LEFT_OUT' || line.warehousePartId !== null) continue
      if (!line.boxPieces) whole.set(line.warehouseShipmentId, { packageId: pack.id, seq: pack.customerSeq })
      else {
        const key = `${line.warehouseShipmentId}|${pieceKey(line)}`
        some.set(key, [...(some.get(key) ?? []), { packageId: pack.id, seq: pack.customerSeq, quantity: line.quantity }])
      }
    }
  return legs.flatMap((leg) => {
    const site = sites.get(leg.warehouseSiteId)
    const lines = new Map<string, PieceRef & { quantity: number; asked: readonly AskedOfBox[] }>()
    let partsLeft = false
    for (const line of leg.shipment.lines) {
      const key = pieceKey(line)
      const gone = line.warehousePartLines.reduce((sum, part) => sum + part.quantity, 0)
      partsLeft ||= gone > 0
      if (line.quantity - gone <= 0) continue
      lines.set(key, { salesOrderLineId: line.salesOrderLineId, size: line.size, quantity: (lines.get(key)?.quantity ?? 0) + line.quantity - gone, asked: some.get(`${leg.shipmentId}|${key}`) ?? [] })
    }
    if (lines.size === 0) return []
    return [{ shipmentId: leg.shipmentId, placeName: site?.name ?? '', placeCity: cityOf(site?.address), since: leg.arrivedAt!, labelSent: leg.customerLabelFileId !== null, inPackage: whole.get(leg.shipmentId) ?? null, partsLeft, lines: [...lines.values()] }]
  })
}

/**
 * Which pieces open packages ask for that lie on no shipment yet, by piece: the list Ready to ship says "1 of them is promised to Package 7",
 * so nobody sends it with something else by mistake.
 */
export async function promisedPieces(db: Reader, places: readonly { readonly companyId: string; readonly partyId: string }[]): Promise<Map<string, PieceRow['promised']>> {
  const out = new Map<string, PieceRow['promised']>()
  const asking = await db.package.findMany({ where: { AND: [{ OR: places.map(({ companyId, partyId }) => ({ companyId, partyId })) }, STILL_HOLDS] }, select: { companyId: true, partyId: true }, distinct: ['companyId', 'partyId'] })
  for (const place of asking) for (const row of (await customerPieces(db, place)).rows) if (row.promised.length > 0) out.set(pieceKey(row), row.promised)
  return out
}
