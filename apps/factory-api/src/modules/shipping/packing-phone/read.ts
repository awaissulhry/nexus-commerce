import { packerHolds } from '@nexus/factory-domain/shipping-packages/rules'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { clearedBy } from '@nexus/factory-domain/quality/release/basket'
import { trackingRefusal } from '@nexus/factory-domain/shipping/own-transport/rules'
import { labelCurrent } from '@nexus/factory-domain/shipping/cartons/rules'
import { compareBoxes, courierName, openAgainRefusal, wayOf } from '@nexus/factory-domain/shipping/packing/phone'
import { TYPED_SIZES_SHOWN } from '@nexus/factory-domain/shipping/packaging/typed-sizes'
import { isTestLabel } from '@nexus/factory-domain/shipping/test-mode/rules'
import { SHIPPING_DDT_ISSUE, SHIPPING_MANAGE, SHIPPING_PACK } from '@nexus/factory-domain/shipping/permissions'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { actorOf, type FloorContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { siteDay } from '../../../core/zones'
import { printsByItself } from '../../../platform/print/rules'
import { basketPicturesOf } from '../../production/baskets/pictures'
import { filePictures, linePictureKey, portalLinePictureFiles } from '../../product/images/small-pictures'
import { departmentLooks, hereOfDevice } from '../../production/baskets/store'
import { asTenantSystem } from '../../production/bundles/codes'
import { getBench } from '../cartons/cartons'
import { neverCame, ownLabelJobs } from '../cartons/label-jobs'
import { holdInForce } from '../cartons/store'
import { companyTypedSizes } from '../cartons/typed-sizes'
import type { PackCallers } from '../cells'
import { shippingContextOf } from '../access'
import { askedToMake, lawPapersMissing } from '../papers-needed/full-box'
import { floorPackages } from '../packages/floor'
import type { FloorPackageView } from '../packages/contract'
import { packersOf, type PackerRow, type PackerView } from '../packages/packer'
import { pieceNames } from '../packages/pieces'
import type { Reader } from '../packages/store'
import { shownSize } from '../packages/views'
import { packingDocuments } from '../packing/packing'
import { shipByLookup } from '../queue/promise'
import { readSettings } from '../settings/settings'
import type { PhoneBox, PhoneBoxRow } from './contract'
import { officePeople, type WhoHolds } from './people'
import { baskets, boxPhotos, piecesWithoutCard, pointsOpen } from './baskets'
import { ownLastPhoto } from './photo'

/**
 * The boxes a packer finds on the phone: every shipment at the device's site with garments on it that has not left — one to pack is a
 * DRAFT, one that waits for the driver is PACKED — and one of them whole. The floor's database role reads no customer, no order and no
 * package: these reads run as the tenant's system behind the check of the site, and answer the customer's code, pieces, sizes, the day and
 * the courier only.
 *
 *   the day      a package: the day that was agreed; any other shipment: the first promised day of its garments
 *   not shown    a package the customer is asked about again whose box is not begun (its answer is not final: ../packages/floor)
 *   the paper    what the law wants with the goods and nobody made yet (../documents: the check of the leaving), said BEFORE the weight
 */

/** At most this many boxes are listed: more is said, and a scan of a pack slip opens any. */
const MOST = 40
const SHOWN_PICTURES = 4
const FIRST_FEW = 3
const ASKED = 200

const SHIPMENT = {
  id: true,
  companyId: true,
  siteId: true,
  partyId: true,
  number: true,
  status: true,
  transportBy: true,
  carrierCode: true,
  carrierName: true,
  packageId: true,
  ddtRequired: true,
  manualTrackingNumber: true,
  createdAt: true,
  packerUserId: true,
  packerWorkerId: true,
  packerSince: true,
  lines: { select: { id: true, workOrderId: true, workOrderSizeId: true, salesOrderLineId: true, size: true, quantity: true, parcelId: true } },
  parcels: { select: { id: true, seq: true, trackingNumber: true, carrierParcelId: true, labelledAt: true, cartonNumber: true, cartonCount: true, marksPrintedAt: true, marksCount: true } },
} as const

type ShipmentRow = NonNullable<Awaited<ReturnType<typeof readOne>>>
const readOne = (db: Reader, shipmentId: string) => db.shipment.findUnique({ where: { id: shipmentId }, select: SHIPMENT })

export function floorOf(caller: CommandCaller): FloorContext {
  const context = shippingContextOf(caller)
  if (context.audience !== 'floor') throw new NotFoundError('Not found.', 'Non trovato.')
  return context
}

const mayPack = (context: FloorContext, shipment: { readonly companyId: string; readonly siteId: string }): boolean => shipment.siteId === context.siteId && can(actorOf(context), SHIPPING_PACK, { companyId: shipment.companyId, siteId: shipment.siteId })

/** The shipment of the device's own site the packer may pack; else it is not found. */
export async function phoneShipment(caller: CommandCaller, shipmentId: string): Promise<{ readonly context: FloorContext; readonly system: CommandCaller; readonly shipment: ShipmentRow }> {
  const context = floorOf(caller)
  const system = asTenantSystem(caller, context)
  const shipment = isUuid(shipmentId) ? await system.withClient((db: Reader) => readOne(db, shipmentId)) : null
  if (!shipment || !mayPack(context, shipment)) throw new NotFoundError('Shipment not found.', 'Spedizione non trovata.')
  return { context, system, shipment }
}

/** A piece of the customer's package is not ready and joins this box's shipment later. The one thing that closing a box asks between its steps, never the whole page. */
export async function pieceWaits(caller: CommandCaller, shipmentId: string): Promise<boolean> {
  const { shipment } = await phoneShipment(caller, shipmentId)
  if (shipment.packageId === null) return false
  const { packages } = await floorPackages(caller)
  return packages.some((pack) => pack.shipments.some((box) => box.shipmentId === shipment.id) && pack.lines.some((line) => line.waits > 0))
}

/** A courier's sticker can be scanned: by courier, no label bought for a box, the goods still here. */
const scannable = (shipment: ShipmentRow, liveDdts: number): boolean =>
  (shipment.status === 'DRAFT' || shipment.status === 'PACKED') &&
  trackingRefusal({ status: shipment.status, transportBy: shipment.transportBy, manualTrackingNumber: shipment.manualTrackingNumber, parcels: shipment.parcels.map((parcel) => ({ trackingNumber: parcel.trackingNumber, providerId: parcel.carrierParcelId })), liveDdts }) === null

async function rowsOf(caller: CommandCaller, context: FloorContext, shipments: readonly ShipmentRow[], packages: readonly FloorPackageView[], now: Date): Promise<PhoneBoxRow[]> {
  const system = asTenantSystem(caller, context)
  const packageOf = new Map(packages.flatMap((pack) => pack.shipments.map((box) => [box.shipmentId, pack] as const)))
  const read = await system.withClient(async (db: Reader) => {
    const ids = shipments.map((shipment) => shipment.id)
    const codes = new Map((await db.party.findMany({ where: { id: { in: [...new Set(shipments.map((shipment) => shipment.partyId))] } }, select: { id: true, code: true } })).map((party) => [party.id, party.code]))
    const scanned = new Map((await db.parcelLine.groupBy({ by: ['shipmentLineId'], where: { shipmentId: { in: ids } }, _sum: { quantity: true } })).map((entry) => [entry.shipmentLineId, entry._sum.quantity ?? 0]))
    const promised = await shipByLookup(db, shipments.flatMap((shipment) => (shipment.packageId ? [] : shipment.lines)))
    const packers = await packersOf(db, shipments.map((shipment): PackerRow & { readonly id: string } => ({ id: shipment.id, siteId: shipment.siteId, packer: shipment.packerSince === null || shipment.status !== 'DRAFT' ? null : { userId: shipment.packerUserId, workerId: shipment.packerWorkerId, since: shipment.packerSince } })), { userId: null, workerId: context.actorId }, now)
    const who = await officePeople(db, context.tenantId, now)
    const names = new Map<string, Awaited<ReturnType<typeof pieceNames>>>()
    for (const partyId of new Set(shipments.map((shipment) => shipment.partyId))) names.set(partyId, await pieceNames(db, partyId, shipments.flatMap((shipment) => (shipment.partyId === partyId ? shipment.lines.map((line) => line.salesOrderLineId) : []))))
    const holds = new Map<string, string | null>()
    const papers = new Map<string, PhoneBoxRow['paper']>()
    for (const shipment of shipments) {
      holds.set(shipment.id, (await holdInForce(db as Parameters<typeof holdInForce>[0], shipment.id))?.reason ?? null)
      papers.set(shipment.id, await paperOf(db, shipment, who))
    }
    const closed = shipments.flatMap((shipment) => shipment.parcels.filter((parcel) => parcel.cartonNumber !== null && parcel.marksPrintedAt !== null).map((parcel) => parcel.id))
    const jobs = closed.length === 0 ? [] : await db.printJob.findMany({ where: { recordType: 'Parcel', recordId: { in: closed }, labelKind: 'CARTON' }, select: { recordId: true, status: true, createdAt: true, scanId: true, labelKind: true } })
    return { jobs, codes, scanned, promised, packers: new Map([...packers].map(([row, view]) => [row.id, view])), names, holds, papers, files: await pictureFiles(db, shipments, names) }
  })
  const addresses = await filePictures(system, [...new Map([...read.files.values()].map((file) => [file.id, file])).values()])

  return shipments.map((shipment) => {
    const pack = shipment.packageId ? (packageOf.get(shipment.id) ?? null) : null
    const cells = new Map<string, PhoneBoxRow['contents'][number]>()
    const own = read.names.get(shipment.partyId)!
    for (const line of shipment.lines) {
      const name = own.get(line.salesOrderLineId)
      const before = cells.get(line.workOrderSizeId)
      const file = read.files.get(line.workOrderSizeId)
      const address = file ? addresses.get(file.id) : undefined
      cells.set(line.workOrderSizeId, {
        cellId: line.workOrderSizeId,
        name: name?.styleName ?? '',
        colour: name?.colourName ?? '',
        size: shownSize(name, line.size),
        quantity: (before?.quantity ?? 0) + line.quantity,
        packed: (before?.packed ?? 0) + (read.scanned.get(line.id) ?? 0),
        picture: file && address ? { fileId: file.id, src: address.url, expiresAt: address.expiresAt } : null,
      })
    }
    const contents = [...cells.values()]
    const waits = pack?.lines.filter((line) => line.waits > 0) ?? []
    const packer: PackerView | null = read.packers.get(shipment.id) ?? null
    return {
      shipmentId: shipment.id,
      number: shipment.number,
      status: shipment.status,
      customer: read.codes.get(shipment.partyId) ?? '',
      package: pack ? { id: pack.id, seq: pack.seq } : null,
      courier: courierName({ asked: pack?.courier ?? null, carrierName: shipment.carrierName, carrierCode: shipment.carrierCode }),
      way: pack?.collects ? 'COLLECTS' : wayOf(shipment.transportBy),
      day: pack ? pack.leavesOn : firstDay(shipment, read.promised),
      pieces: contents.reduce((sum, piece) => sum + piece.quantity, 0),
      packed: contents.reduce((sum, piece) => sum + piece.packed, 0),
      boxes: shipment.parcels.length,
      waits: waits.length > 0 ? { quantity: waits.reduce((sum, line) => sum + line.waits, 0), until: latest(waits.flatMap((line) => line.readyOn ?? [])) } : null,
      hold: read.holds.get(shipment.id) ?? null,
      packer: packer ? { ...packer } : null,
      paper: read.papers.get(shipment.id) ?? null,
      labelsDue: shipment.parcels
        .filter((parcel) => parcel.cartonNumber !== null && (!labelCurrent({ id: parcel.id, seq: parcel.seq, cartonNumber: parcel.cartonNumber, cartonCount: parcel.cartonCount, marksPrinted: parcel.marksPrintedAt !== null, labelCount: parcel.marksCount }, shipment.parcels.length) || neverCame(ownLabelJobs(read.jobs, shipment.number), parcel, now)))
        .map((parcel) => parcel.seq)
        .sort((a, b) => a - b),
      contents,
    }
  })
}

const latest = (days: readonly BusinessDate[]): BusinessDate | null => (days.length === 0 ? null : days.reduce((last, day) => (day > last ? day : last)))
const placeOf = (shipment: ShipmentRow) => ({ companyId: shipment.companyId, siteId: shipment.siteId, partyId: shipment.partyId })

/** What the law wants with these goods and is not on file, and who makes it. */
async function paperOf(db: Reader, shipment: ShipmentRow, who: WhoHolds): Promise<PhoneBoxRow['paper']> {
  const papers = await lawPapersMissing(db as CommandTx, shipment.id)
  if (papers.length === 0) return null
  return { missing: [...new Set(papers.map((entry) => entry.paper))], who: who(clearedBy('DOCUMENTS'), placeOf(shipment)), asked: await askedToMake(db as CommandTx, papers) }
}

const FILE = { id: true, contentType: true, originalName: true, storeAccountId: true, thumbnailKey: true, storageKey: true, status: true } as const

/**
 * The picture of each kind of piece: a garment made to measure shows its own design (each one is drawn), any other the picture of its
 * product and colour; what is missing is taken from the other side.
 */
async function pictureFiles(db: Reader, shipments: readonly ShipmentRow[], names: ReadonlyMap<string, Awaited<ReturnType<typeof pieceNames>>>) {
  const out = new Map<string, { readonly id: string; readonly contentType: string; readonly originalName: string; readonly storeAccountId: string; readonly thumbnailKey: string | null; readonly storageKey: string; readonly status: string }>()
  // The design of each piece's own line, else the order's picture: only what the floor of its site has.
  const designs = await basketPicturesOf(db, shipments.flatMap((shipment) => shipment.lines.map((line) => line.workOrderSizeId)), 'floor')
  const wanted = new Map<string, string>()
  for (const shipment of shipments) {
    const own = names.get(shipment.partyId)!
    const lines = shipment.lines.flatMap((line) => (own.get(line.salesOrderLineId) ? [{ ...line, name: own.get(line.salesOrderLineId)! }] : []))
    const products = await portalLinePictureFiles(db, shipment.partyId, lines.map((line) => ({ styleId: line.name.styleId, colourwayId: line.name.colourwayId })))
    for (const line of lines) {
      if (wanted.has(line.workOrderSizeId)) continue
      const drawn = designs.get(line.workOrderSizeId)
      const design = drawn && drawn.of !== 'PRODUCT' ? drawn.fileId : null
      const product = products.get(linePictureKey(line.name))?.id ?? null
      const chosen = line.name.madeToMeasure ? (design ?? product) : (product ?? design)
      if (chosen) wanted.set(line.workOrderSizeId, chosen)
    }
  }
  const files = new Map((wanted.size === 0 ? [] : await db.storedFile.findMany({ where: { id: { in: [...new Set(wanted.values())] } }, select: FILE })).map((file) => [file.id, file]))
  for (const [cellId, fileId] of wanted) if (files.has(fileId)) out.set(cellId, files.get(fileId)!)
  return out
}

/** GET /floor/packing */
export async function phoneHome(caller: CommandCaller, query: { readonly at?: 'home' | undefined } = {}) {
  const context = floorOf(caller)
  const now = serverClock.now()
  const { here, nowhere } = await caller.withClient(async (db: Reader) => {
    const departments = await departmentLooks(db)
    const at = (await hereOfDevice(db, context.deviceId, departments)).departmentId
    // No station is needed to pack. Nobody can say "I stand at packing" where the factory has no such department yet: there the boxes show.
    const packing = departments.filter((department) => department.workCentreKind === 'PACKING')
    return { here: at === null ? packing.length === 0 : packing.some((department) => department.id === at), nowhere: at === null }
  })
  const today = await caller.withClient((db) => siteDay(db, context.siteId, now))
  if (query.at === 'home' && !here && !nowhere) return { today, here, toPack: [], packed: [], waiting: 0, more: false }
  const system = asTenantSystem(caller, context)
  // The first page of a device that stands nowhere asks only for what waits to be packed.
  const first = query.at === 'home' && !here
  const found = await system.withClient(async (db: Reader) => {
    const of = (status: 'DRAFT' | 'PACKED') => db.shipment.findMany({ where: { siteId: context.siteId, status, lines: { some: {} } }, select: SHIPMENT, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: ASKED })
    return { toPack: await of('DRAFT'), packed: first ? [] : await of('PACKED') }
  })
  const mine = [...found.toPack, ...found.packed].filter((shipment) => mayPack(context, shipment))
  const { packages } = mine.some((shipment) => shipment.packageId) ? await floorPackages(caller) : { packages: [] }
  const shown = new Set(packages.flatMap((pack) => pack.shipments.map((box) => box.shipmentId)))
  const listed = await inOrder(system, context, mine.filter((shipment) => shipment.packageId === null || shown.has(shipment.id)), packages, now)
  // The packed ones that wait for a driver never push out what waits to be packed; the count is made before the list is cut.
  const drafts = listed.filter((shipment) => shipment.status === 'DRAFT')
  const packed = listed.filter((shipment) => shipment.status === 'PACKED')
  const rows = await rowsOf(caller, context, [...drafts.slice(0, first ? FIRST_FEW : MOST), ...packed.slice(0, MOST)], packages, now)
  // The list draws a few pictures of each box; the box itself shows every piece.
  const short = (row: PhoneBoxRow): PhoneBoxRow => ({ ...row, contents: row.contents.slice(0, SHOWN_PICTURES) })
  const more = first ? drafts.length > FIRST_FEW : drafts.length > MOST || packed.length > MOST || found.toPack.length === ASKED || found.packed.length === ASKED
  return { today, here, toPack: rows.filter((row) => row.status === 'DRAFT').map(short), packed: rows.filter((row) => row.status === 'PACKED').sort((a, b) => Number(b.labelsDue.length > 0) - Number(a.labelsDue.length > 0)).map(short), waiting: drafts.length, more }
}

/** The boxes as a packer takes them (compareBoxes), known from the little that the order needs: the whole rows are read for the ones that are shown. */
async function inOrder(system: CommandCaller, context: FloorContext, shipments: readonly ShipmentRow[], packages: readonly FloorPackageView[], now: Date): Promise<ShipmentRow[]> {
  if (shipments.length < 2) return [...shipments]
  const leaves = new Map(packages.flatMap((pack) => pack.shipments.map((box) => [box.shipmentId, pack.leavesOn] as const)))
  const { promised, scanned } = await system.withClient(async (db: Reader) => ({
    promised: await shipByLookup(db, shipments.flatMap((shipment) => (shipment.packageId ? [] : shipment.lines))),
    scanned: new Map((await db.parcelLine.groupBy({ by: ['shipmentId'], where: { shipmentId: { in: shipments.map((shipment) => shipment.id) } }, _sum: { quantity: true } })).map((entry) => [entry.shipmentId, entry._sum.quantity ?? 0])),
  }))
  // Only a box with every piece in can wait for nothing but its paper: the papers of the few that are full are read.
  const full = shipments.filter((shipment) => shipment.status === 'DRAFT' && (scanned.get(shipment.id) ?? 0) >= shipment.lines.reduce((sum, line) => sum + line.quantity, 0))
  const waits = new Set<string>()
  await system.withClient(async (db: Reader) => {
    for (const shipment of full) if ((await lawPapersMissing(db as CommandTx, shipment.id)).length > 0) waits.add(shipment.id)
  })
  const today = await system.withClient((db) => siteDay(db, context.siteId, now))
  const dayOf = (shipment: ShipmentRow) => (shipment.packageId ? (leaves.get(shipment.id) ?? null) : firstDay(shipment, promised))
  // One that leaves today keeps its place: somebody has to ask for its paper now.
  const later = (day: BusinessDate | null): boolean => day === null || day > today
  return shipments
    .map((shipment) => ({
      shipment,
      facts: {
        day: dayOf(shipment),
        mine: shipment.status === 'DRAFT' && shipment.packerWorkerId === context.actorId && shipment.packerSince !== null && packerHolds(shipment.packerSince, now),
        packed: scanned.get(shipment.id) ?? 0,
        createdAt: toUtcIso(shipment.createdAt),
        waits: waits.has(shipment.id) && later(dayOf(shipment)),
      },
    }))
    .sort((a, b) => compareBoxes(a.facts, b.facts))
    .map((entry) => entry.shipment)
}

/** The first of the days promised for what is in a shipment. */
function firstDay(shipment: ShipmentRow, promised: Awaited<ReturnType<typeof shipByLookup>>): BusinessDate | null {
  const days = shipment.lines.flatMap((line) => promised(line.salesOrderLineId, line.size) ?? [])
  return days.length === 0 ? null : days.reduce((first, day) => (day < first ? day : first))
}

/** GET /floor/packing/:shipmentId */
export async function phoneBox(callers: PackCallers, shipmentId: string): Promise<PhoneBox> {
  const { caller } = callers
  const { context, system, shipment } = await phoneShipment(caller, shipmentId)
  const now = serverClock.now()
  const today = await caller.withClient((db) => siteDay(db, context.siteId, now))
  const { packages } = shipment.packageId ? await floorPackages(caller) : { packages: [] }
  const [row] = await rowsOf(caller, context, [shipment], packages, now)
  const bench = await getBench(callers, shipment.id)
  const more = await system.withClient(async (db: Reader) => {
    const who = await officePeople(db, context.tenantId, now)
    const documents = await packingDocuments(db as Parameters<typeof packingDocuments>[0], shipment.id)
    const settings = await readSettings(db as Parameters<typeof readSettings>[0], shipment.siteId)
    const known = await baskets(db, shipment)
    const labelled = shipment.parcels.filter((parcel) => parcel.labelledAt !== null)
    return {
      baskets: known,
      noCard: shipment.status === 'DRAFT' ? await piecesWithoutCard(db, shipment, known) : [],
      points: shipment.status === 'DRAFT' && (await pointsOpen(db, shipment)),
      note: { needed: shipment.ddtRequired, number: documents.ddt?.number ?? null, printable: documents.ddt?.fileId != null && settings?.documentPrinterId != null && printsByItself(await db.printer.findUniqueOrThrow({ where: { id: settings.documentPrinterId }, select: { mode: true } })), who: who(SHIPPING_DDT_ISSUE, placeOf(shipment)) },
      sends: who(SHIPPING_MANAGE, placeOf(shipment)),
      courierNumber: { value: shipment.manualTrackingNumber ?? shipment.parcels.find((parcel) => parcel.trackingNumber !== null)?.trackingNumber ?? null, scannable: scannable(shipment, documents.ddt ? 1 : 0) },
      courierLabels: labelled.length === 0 ? null : { boxes: labelled.length, test: labelled.some((parcel) => isTestLabel(parcel.carrierParcelId)), printable: settings?.labelPrinterId != null },
      photos: await boxPhotos(db, shipment),
      lastPhoto: await ownLastPhoto(db, shipment, context.actorId, now),
      typedSizes: (await companyTypedSizes(db as Parameters<typeof companyTypedSizes>[0], shipment.companyId, now)).slice(0, TYPED_SIZES_SHOWN).map(({ lengthCm, widthCm, heightCm }) => ({ lengthCm, widthCm, heightCm })),
      openAgain: openAgainRefusal({ status: shipment.status, closed: true, note: documents.ddt !== null, courierLabel: shipment.parcels.some((parcel) => parcel.trackingNumber !== null || parcel.labelledAt !== null) }),
    }
  })
  return { today, box: { ...row!, ...more }, bench }
}
