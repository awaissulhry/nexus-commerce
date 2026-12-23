import { boxesNamedFor, type ReaderLocale } from '../../../platform/portal/product-name'
import { businessDate, toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { addressLine, afterPicks, waysOf } from '@nexus/factory-domain/shipping-packages/answers'
import { differenceOf, type PictureHeader } from '@nexus/factory-domain/shipping-packages/picture'
import { daysAfter, isSameKind, isSamePiece, SOON_DAYS, type Proposal } from '@nexus/factory-domain/shipping-packages/proposals'
import { benchPieces, boxStage, customerMay, isPacked, keptOf, leavingDay, officeMay, pieceKey, sendsNow, stillAhead, stillHere, STAGE_PLACE, waitsFor, type PackageLineFacts, type PayerChoice, type PieceRef, type PieceShare, type RefusalCode } from '@nexus/factory-domain/shipping-packages/rules'
import { unbilledOf, type PackageRule } from '@nexus/factory-domain/shipping-packages/transport'
import { REFUSAL_WORDS, type PackageWarning } from '@nexus/factory-domain/shipping-packages/words'
import { trackingPageOf } from '@nexus/factory-domain/shipping/labels/tracking'
import { SHOWN_SHIPMENT_STATUSES } from '@nexus/factory-domain/sales/portal-orders/shipments'
import { workerGatesFor } from '../../people/privacy/worker-gate'
import { customerNumberOfParcel, customerUrlOfParcel } from '../../sales/portal-orders/shipments'
import type { LinePicture } from '../../sales/portal-orders/line-pictures'
import type { CustomerPicture, MadeFor } from './made-for'
import { boxesOf, officeBoxesOf, type BoxesView, type BoxReader, type BoxShipment, type OfficeBoxesView } from '../box-receipt/store'
import { twinNamesOf } from '../twin-names'
import { UNPAID_AT_LEAVING } from '../warehouse-leg/payment'
import type { FloorPackageView, OfficePackageView, PortalPackageView } from './contract'
import { packersOf, type PackerView } from './packer'
import { customerPieces, pieceNames, type CustomerPieces, type PieceOf } from './pieces'
import { freeFor, orderAfter, outlookOf, type LineOutlook } from './propose'
import { lastPayerOf, payerOpenOf, ruleOf } from './rule'
import { agreedOf, boxesOfPackages, dayOf, inBoxes, lineFacts, standing, stageOfPackage, stepsOf, type BoxRow, type PackageRow, type Reader, type StepRow } from './store'

/**
 * The three faces of a package. Each is made from the same facts, read once for a list: the package, its shipments, its steps, the
 * customer's pieces. What a reader may not have is never put in: the customer reads its own numbers and only the people it was given, the
 * floor a code and sizes, a designer without the addresses "hidden".
 */

export interface PackageFacts {
  readonly pack: PackageRow
  readonly boxes: readonly BoxRow[]
  readonly steps: readonly StepRow[]
  readonly outlooks: readonly LineOutlook[]
  readonly pieces: CustomerPieces
  readonly rule: PackageRule
  readonly today: BusinessDate
}

/** The facts of these packages; the customer's pieces are read once per customer and company. */
export async function factsOf(db: Reader, packs: readonly PackageRow[], now: Date, options: { readonly where?: boolean } = {}): Promise<Map<string, PackageFacts>> {
  const boxes = await boxesOfPackages(db, packs)
  const steps = await stepsOf(db, packs.map((pack) => pack.id))
  const pieces = new Map<string, CustomerPieces>()
  const rules = new Map<string, PackageRule>()
  const out = new Map<string, PackageFacts>()
  const today = businessDate(now)
  for (const pack of packs) {
    const place = `${pack.companyId}|${pack.partyId}`
    if (!pieces.has(place)) {
      pieces.set(place, await customerPieces(db, { companyId: pack.companyId, partyId: pack.partyId }))
      rules.set(place, await ruleOf(db, pack.companyId, pack.partyId))
    }
    const own = pieces.get(place)!
    const rule = rules.get(place)!
    // A package that is over needs no outlook: its pieces left, or are free again.
    const open = pack.state === 'ASKED' || pack.state === 'CHANGED' || (pack.state === 'CONFIRMED' && pack.lines.some((line) => waitsFor(lineFacts(line)) > 0))
    out.set(pack.id, { pack, boxes: boxes.get(pack.id) ?? [], steps: steps.get(pack.id) ?? [], outlooks: open ? await outlookOf(db, pack, own, rule, today, options) : [], pieces: own, rule, today })
  }
  return out
}

/** Every order line these packages name, asked or instead, and those of the pieces a proposal names. */
export const lineIdsOf = (facts: Iterable<PackageFacts>): string[] => [
  ...new Set(
    [...facts].flatMap((fact) => [
      ...fact.pack.lines.flatMap((line) => [line.salesOrderLineId, ...(line.insteadSalesOrderLineId ? [line.insteadSalesOrderLineId] : [])]),
      ...fact.pack.lines.flatMap((line) => line.offers.flatMap((offer) => (offer.insteadSalesOrderLineId ? [offer.insteadSalesOrderLineId] : []))),
      ...fact.outlooks.flatMap((outlook) => outlook.proposals.flatMap((proposal) => (proposal.instead ? [proposal.instead.salesOrderLineId] : []))),
      ...fact.steps.flatMap((step) => (step.picture ? step.picture.lines.flatMap((line) => [line.salesOrderLineId, ...(line.instead ? [line.instead.salesOrderLineId] : [])]) : [])),
    ]),
  ),
]

export const shownSize = (name: Pick<PieceOf, 'madeToMeasure' | 'sizeText'> | undefined, size: string): string | null => (name?.madeToMeasure ? null : (name?.sizeText ?? (size === '' ? null : size)))

/** `picture`: the small picture of the line's product, where the reader's door shows one (office). */
export type Names = ReadonlyMap<string, Omit<PieceOf, 'size'> & { readonly picture?: PiecePicture | null }>
/** A piece's picture for the office, the one the customer sees. `fileId`: its own line has a design, which keeps it apart from another line of the product. */
interface PiecePicture extends NonNullable<LinePicture> {
  readonly fileId?: string
}
const addressOf = (to: PictureHeader['to']) => ({ from: to.from, name: to.name, lines: to.lines, postcode: to.postcode, city: to.city, country: to.country, phone: to.phone })
const ownAddress = (pack: PackageRow) => (pack.toCity === '' && pack.toName === '' ? null : { from: pack.toFrom, name: pack.toName, lines: pack.toLines, postcode: pack.toPostcode, city: pack.toCity, country: pack.toCountry, phone: pack.toPhone })
const transportView = (payer: PackageRow['payer'], price: number | null, currency: string | null, decided = true) => ({ payer, price: asMoney('price', payer === 'CUSTOMER' ? price : 0), currency: currency ?? 'EUR', decided })
const total = (shares: readonly { readonly quantity: number }[]): number => shares.reduce((sum, share) => sum + share.quantity, 0)
const goesOf = (line: PackageLineFacts): number => total(sendsNow(line))
/** Ready pieces of a line whose outlook nobody needs: all of them where they go, none where the package holds none any more. */
const readyOf = (pack: Pick<PackageRow, 'state'>, line: PackageLineFacts): number => (pack.state === 'REFUSED' || pack.state === 'TAKEN_BACK' ? 0 : line.quantity)

// ---- the customer ------------------------------------------------------------------------------------------------------------------------

export interface PortalFacts {
  readonly names: Names
  /** The picture of a piece, by its order line: its own design first (./made-for.ts). */
  readonly pictures: ReadonlyMap<string, CustomerPicture>
  /** The lines made to measure, and for whom. */
  readonly madeFor: ReadonlyMap<string, MadeFor>
  /** The packages that wait for our answer while nobody chose who pays their transport (./rule.ts). */
  readonly payerOpen: ReadonlySet<string>
  readonly seesAddress: boolean
  /** The names this customer may read: its own people, and the people of the factory it was given. */
  readonly people: ReadonlyMap<string, string>
  readonly ownPeople: ReadonlySet<string>
  readonly maySend: boolean
  readonly shipments: ReadonlyMap<string, PortalShipment>
  readonly currency: string
}

export interface PortalShipment {
  readonly row: BoxShipment & { readonly carrierName: string | null; readonly packedAt: Date | null; readonly shippedAt: Date | null; readonly expectedDeliveryAt: Date | null }
  readonly tracking: { number: string; url: string | null }[]
  readonly boxes: BoxesView | null
}

const PARCEL = { shipmentId: true, trackingNumber: true, carrierParcelId: true, trackingUrl: true, manualTrackingNumber: true, manualTrackingUrl: true } as const

/** The shipments of a customer as its pages show them: the courier, the numbers it may read, the boxes. Read after the partner's own read found them. */
export async function portalShipments(db: Reader, shipmentIds: readonly string[], partyId: string, reader: BoxReader, locale: ReaderLocale): Promise<Map<string, PortalShipment>> {
  if (shipmentIds.length === 0) return new Map()
  const rows = await db.shipment.findMany({
    where: { id: { in: [...shipmentIds] }, partyId },
    select: { id: true, companyId: true, siteId: true, partyId: true, status: true, deliveredAt: true, number: true, salesOrderId: true, carrierName: true, packedAt: true, shippedAt: true, expectedDeliveryAt: true, manualTrackingNumber: true, manualTrackingUrl: true },
  })
  const parcels = await db.parcel.findMany({ where: { shipmentId: { in: rows.map((row) => row.id) } }, select: PARCEL, orderBy: [{ shipmentId: 'asc' }, { seq: 'asc' }] })
  // A box is the customer's to see from the moment it is packed.
  const shown = rows.filter((row) => SHOWN_SHIPMENT_STATUSES.includes(row.status))
  const boxes = await boxesNamedFor(db, await boxesOf(db, shown, reader), locale)
  return new Map(
    rows.map((row) => {
      const own = parcels.filter((parcel) => parcel.shipmentId === row.id).flatMap((parcel) => {
        const number = customerNumberOfParcel(parcel)
        return number === null ? [] : [{ number, url: trackingPageOf(customerUrlOfParcel(parcel)) }]
      })
      const typed = row.manualTrackingNumber ? [{ number: row.manualTrackingNumber, url: trackingPageOf(row.manualTrackingUrl) }] : []
      const view = boxes.get(row.id) ?? null
      return [row.id, { row, tracking: [...typed, ...own], boxes: view && view.boxes.length > 0 ? view : null }]
    }),
  )
}

const orderOf = (name: Omit<PieceOf, 'size'> | undefined) => ({ id: name?.orderId ?? '', seq: name?.orderSeq ?? null, ref: name?.orderRef ?? null })

type PieceFacts = Pick<PortalFacts, 'names' | 'pictures' | 'madeFor'>

export function portalPieceView(facts: PieceFacts, piece: PieceRef) {
  const name = facts.names.get(piece.salesOrderLineId)
  const picture = facts.pictures.get(piece.salesOrderLineId)
  // Made to measure: the size it is graded from is the factory's own, the customer never ordered it.
  const made = facts.madeFor.get(piece.salesOrderLineId)
  return { order: orderOf(name), name: name?.styleName ?? '', paperName: name?.paperName ?? null, colour: name?.colourName ?? '', size: made ? null : shownSize(name, piece.size), person: made?.person ?? null, picture: picture ? { url: picture.url, expiresAt: picture.expiresAt } : null }
}
const portalShareView = (facts: PieceFacts, share: PieceShare) => ({ piece: portalPieceView(facts, share), quantity: share.quantity })

/** The orders these pieces are of, each once, by the customer's own numbers. */
export function portalOrders(names: Names, pieces: readonly PieceRef[]) {
  const seen = new Map<string, ReturnType<typeof orderOf>>()
  for (const piece of pieces) {
    const order = orderOf(names.get(piece.salesOrderLineId))
    if (order.id !== '') seen.set(order.id, order)
  }
  return [...seen.values()].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))
}

export function portalView(fact: PackageFacts, own: PortalFacts): PortalPackageView {
  const { pack, boxes, steps, today } = fact
  // The customer never reads a day that is over as one to come.
  const ahead = (day: BusinessDate | null) => stillAhead(day, today)
  const stage = stageOfPackage(pack, boxes)
  const packed = isPacked(boxes)
  const lines = pack.lines.map((line) => ({ ...lineFacts(line), warehouseShipmentId: line.warehouseShipmentId, boxPieces: line.boxPieces }))
  const outlook = new Map(fact.outlooks.map((entry) => [entry.line.id, entry]))
  const may = customerMay(stage, packed)
  const agreed = pack.state === 'CHANGED' ? agreedOf(steps) : null
  const was = agreed?.picture?.header ?? null
  const currency = pack.transportCurrency ?? own.currency
  const to = ownAddress(pack)
  const changed = [
    ...(was && (was.courier !== pack.courier || was.courierName !== pack.courierName) ? (['COURIER'] as const) : []),
    ...(was && was.wantedOn !== null && pack.leavesOn !== null && dayOf(pack.leavesOn)! > was.wantedOn ? (['DAY'] as const) : []),
    ...(was && agreed && pack.payer === 'CUSTOMER' && (was.payer !== 'CUSTOMER' || agreed.transportPrice !== pack.transportPrice) ? (['PRICE'] as const) : []),
    ...(was && to && addressLine(was.to) !== addressLine(to) ? (['ADDRESS'] as const) : []),
  ]
  const nameOf = (userId: string | null): string | null => (userId === null ? null : (own.people.get(userId) ?? null))
  const takenBack = new Set(steps.flatMap((step) => (step.kind === 'UNDONE' && step.side !== 'CUSTOMER' && step.undoesId !== null ? [step.undoesId] : [])))
  const all = lines.flatMap((line) => [line, ...(line.instead ? [line.instead] : [])])
  return {
    id: pack.id,
    version: pack.version,
    seq: pack.customerSeq,
    state: pack.state,
    stage,
    place: STAGE_PLACE[stage],
    madeBy: pack.madeBy,
    askedAt: toUtcIso(pack.askedAt),
    to: to === null ? null : own.seesAddress ? to : { hidden: true },
    courier: { kind: pack.courier, name: pack.courierName },
    labelSent: pack.labelFileId !== null,
    transport: transportView(pack.payer, pack.transportPrice, currency, !own.payerOpen.has(pack.id)),
    wantedOn: dayOf(pack.wantedOn),
    leavesOn: pack.state === 'CONFIRMED' || pack.state === 'CHANGED' ? ahead(leavingDay({ lines, leavesOn: dayOf(pack.leavesOn), wantedOn: dayOf(pack.wantedOn) })) : null,
    whenNotReady: pack.whenNotReady,
    word: pack.word,
    answer: pack.answeredAt && pack.state !== 'ASKED' ? { words: pack.answerWord, by: nameOf(pack.answeredById), at: toUtcIso(pack.answeredAt) } : null,
    refusal: refusalView(pack),
    pieces: pack.state === 'CONFIRMED' || pack.state === 'CHANGED' ? lines.reduce((sum, line) => sum + goesOf(line) + waitsFor(line), 0) : total(lines),
    orders: portalOrders(own.names, all),
    lines: lines.map((line) => {
      const seen = outlook.get(line.id)
      return {
        id: line.id,
        place: line.place,
        boxId: line.warehouseShipmentId,
        boxPieces: line.boxPieces,
        salesOrderLineId: line.salesOrderLineId,
        sizeKey: line.size,
        piece: portalPieceView(own, line),
        quantity: line.quantity,
        ready: seen ? seen.ready : readyOf(pack, line),
        readyOn: seen && seen.missing > 0 ? (ahead(line.readyOn) ?? ahead(seen.readyOn)) : null,
        answer: line.answer,
        goes: goesOf(line),
        waits: waitsFor(line),
        waitUntil: ahead(line.waitUntil),
        instead: line.instead ? portalShareView(own, line.instead) : null,
        ways: pack.state === 'CHANGED' ? waysView(own, pack, lines, line) : [],
      }
    }),
    change:
      pack.state === 'CHANGED'
        ? {
            things: lines.filter((line) => line.answer !== null && line.answer !== 'KEEP' && line.answer !== 'SAME_PIECE').length + changed.length,
            before: {
              courier: was ? { kind: was.courier, name: was.courierName } : null,
              wantedOn: was?.wantedOn ?? null,
              transport: was && agreed ? transportView(was.payer, agreed.transportPrice, currency) : null,
              to: was && changed.includes('ADDRESS') ? (own.seesAddress ? addressOf(was.to) : { hidden: true }) : null,
            },
            changed: [...changed],
          }
        : null,
    shipments: boxes.map((box) => {
      const shipment = own.shipments.get(box.shipmentId)
      const at = boxStage(box)
      return {
        shipmentId: box.shipmentId,
        stage: at,
        place: box.place,
        // Some pieces of a box travel on their own: with their own courier, and they left when they left our warehouse.
        carrierName: box.some ? (box.part?.carrierName ?? null) : (shipment?.row.carrierName ?? null),
        tracking: box.some ? (box.part?.trackingNumber ? [{ number: box.part.trackingNumber, url: null }] : []) : (shipment?.tracking ?? []),
        expectedOn: !box.some && at === 'ON_THE_WAY' && shipment?.row.expectedDeliveryAt ? toUtcIso(shipment.row.expectedDeliveryAt) : null,
        // They lay packed in our warehouse before anybody asked for them: that day is not this package's.
        packedAt: box.some || at === 'WAITS' || !shipment?.row.packedAt ? null : toUtcIso(shipment.row.packedAt),
        leftAt: box.some ? (box.leftAt ? toUtcIso(box.leftAt) : null) : at === 'WAITS' || at === 'PACKING' || !shipment?.row.shippedAt ? null : toUtcIso(shipment.row.shippedAt),
        arrivedAt: box.part?.arrivedAt ? toUtcIso(box.part.arrivedAt) : at === 'ARRIVED' && shipment?.row.deliveredAt ? toUtcIso(shipment.row.deliveredAt) : null,
        pieces: total(box.lines),
        boxes: box.some ? null : (shipment?.boxes ?? null),
      }
    }),
    stopAsked: pack.stopAskedAt !== null,
    // The bench's proposals are not the customer's to read, nor an answer the factory took back at once: it was never told of it.
    steps: steps
      .filter((step) => step.kind !== 'PROPOSED' && step.kind !== 'PROPOSAL_NO' && !(step.kind === 'UNDONE' && step.side !== 'CUSTOMER') && !takenBack.has(step.id))
      .map((step) => ({ id: step.id, kind: step.kind, side: step.side === 'FLOOR' ? ('OFFICE' as const) : step.side, to: step.toState, at: toUtcIso(step.at), by: nameOf(step.byUserId), mine: step.byUserId !== null && own.ownPeople.has(step.byUserId) })),
    may: own.maySend ? { ...may } : { change: false, takeBack: false, answer: false, stop: false, sendAgain: false },
  }
}

/** The ways offered for a line, each with what becomes of the whole package when it is picked and the other lines stay as offered. */
function waysView(own: PortalFacts, pack: PackageRow, lines: readonly PackageLineFacts[], line: PackageLineFacts): PortalPackageView['lines'][number]['ways'] {
  const lacking = line.quantity - (line.keeps ?? 0)
  return waysOf(line).map((way) => {
    const after = afterPicks(lines, [{ lineId: line.id, offerId: way.id }]) ?? lines
    const day = line.answer === 'WAIT_UNTIL' && way.answer !== 'WAIT_UNTIL' ? null : dayOf(pack.leavesOn)
    return { id: way.id, answer: way.answer, instead: way.instead ? portalShareView(own, way.instead) : null, waitUntil: way.waitUntil, pieces: way.instead?.quantity ?? lacking, goesNow: after.reduce((sum, entry) => sum + goesOf(entry), 0), leavesOn: leavingDay({ lines: after, leavesOn: day, wantedOn: dayOf(pack.wantedOn) }) }
  })
}

function refusalView(pack: PackageRow) {
  if (pack.state !== 'REFUSED' || pack.refusalCode === null) return null
  return { code: pack.refusalCode as RefusalCode, words: pack.refusalWords }
}
/** The reason of a no in the reader's language: the office's own words, else the ready ones. */
export const refusalSentence = (code: string | null, words: string | null, locale: 'en' | 'it'): string => words?.trim() || (code !== null && Object.hasOwn(REFUSAL_WORDS, code) ? REFUSAL_WORDS[code as RefusalCode][locale] : '')

// ---- the office --------------------------------------------------------------------------------------------------------------------------------

export interface OfficeFacts {
  readonly names: Names
  /** Whose line it is: a picture is read for its customer. */
  readonly partyOfLine: ReadonlyMap<string, string>
  readonly parties: ReadonlyMap<string, { readonly id: string; readonly code: string; readonly name: string }>
  readonly users: ReadonlyMap<string, string>
  readonly workers: { nameOf(workerId: string | null, siteId: string | null): { readonly name: string | null; readonly hidden: boolean } }
  readonly labels: ReadonlyMap<string, string>
  readonly unpaid: ReadonlySet<string>
  readonly countries: ReadonlyMap<string, string | null>
  readonly sites: ReadonlyMap<string, readonly string[]>
  readonly boxes: ReadonlyMap<string, OfficeBoxesView>
  readonly packers: ReadonlyMap<BoxRow, PackerView>
  readonly mayAnswer: (pack: PackageRow) => boolean
  /** The packages nobody said who pays the transport of, with what the office said last for that customer. */
  readonly payerAsk: ReadonlyMap<string, { readonly last: PayerChoice | null }>
  readonly today: BusinessDate
}

export async function officeFacts(db: Reader, facts: ReadonlyMap<string, PackageFacts>, mayAnswer: (pack: PackageRow) => boolean, mayReceive: Extract<BoxReader, { door: 'office' }>['mayReceive'], me: string, now: Date, extraLines: readonly string[] = []): Promise<OfficeFacts> {
  const packs = [...facts.values()].map((fact) => fact.pack)
  const partyIds = [...new Set(packs.map((pack) => pack.partyId))]
  const names = new Map<string, Omit<PieceOf, 'size'>>()
  const ids = [...lineIdsOf(facts.values()), ...extraLines]
  const partyOfLine = new Map<string, string>()
  for (const partyId of partyIds)
    for (const [key, name] of await pieceNames(db, partyId, ids)) {
      names.set(key, name)
      partyOfLine.set(key, partyId)
    }
  const twins = await twinNamesOf(db, partyIds)
  const parties = new Map((await db.party.findMany({ where: { id: { in: partyIds } }, select: { id: true, code: true, legalName: true, tradeName: true } })).map((party) => [party.id, { id: party.id, code: party.code, name: twins.get(party.id) ?? (party.tradeName?.trim() || party.legalName) }]))
  const steps = [...facts.values()].flatMap((fact) => fact.steps)
  const userIds = [...new Set([...packs.flatMap((pack) => [pack.askedById, pack.answeredById]), ...steps.map((step) => step.byUserId)].filter((id): id is string => id !== null))]
  const users = new Map((userIds.length > 0 ? await db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, displayName: true } }) : []).map((user) => [user.id, user.displayName]))
  // Who worked at the bench is named only where the site may name its workers.
  const siteIds = [...new Set([...facts.values()].flatMap((fact) => fact.boxes.map((box) => box.siteId)))]
  const gates = await workerGatesFor(db, siteIds)
  const workerIds = [...new Set(steps.flatMap((step) => (step.byWorkerId ? [step.byWorkerId] : [])))]
  const workerNames = new Map((workerIds.length > 0 ? await db.worker.findMany({ where: { id: { in: workerIds } }, select: { id: true, displayName: true } }) : []).map((worker) => [worker.id, worker.displayName]))
  const labelIds = packs.flatMap((pack) => (pack.labelFileId ? [pack.labelFileId] : []))
  const labels = new Map((labelIds.length > 0 ? await db.storedFile.findMany({ where: { id: { in: labelIds } }, select: { id: true, originalName: true } }) : []).map((file) => [file.id, file.originalName]))
  const orderIds = [...new Set([...names.values()].map((name) => name.orderId))]
  const unpaid = new Set((orderIds.length > 0 ? await db.salesOrderMilestone.findMany({ where: { orderId: { in: orderIds }, ...UNPAID_AT_LEAVING }, select: { orderId: true } }) : []).map((step) => step.orderId))
  const countries = new Map((orderIds.length > 0 ? await db.salesOrder.findMany({ where: { id: { in: orderIds } }, select: { id: true, shipTo: true } }) : []).map((order) => [order.id, countryOf(order.shipTo)]))
  const cells = ids.length > 0 ? await db.workOrderSize.findMany({ where: { salesOrderLineId: { in: ids } }, select: { salesOrderLineId: true, siteId: true } }) : []
  const sites = new Map<string, string[]>()
  for (const cell of cells) if (cell.salesOrderLineId) sites.set(cell.salesOrderLineId, [...new Set([...(sites.get(cell.salesOrderLineId) ?? []), cell.siteId])])
  const shipmentIds = [...facts.values()].flatMap((fact) => fact.boxes.filter((box) => box.boxed > 0 || box.status !== 'DRAFT').map((box) => box.shipmentId))
  const rows = shipmentIds.length > 0 ? await db.shipment.findMany({ where: { id: { in: shipmentIds } }, select: { id: true, companyId: true, siteId: true, partyId: true, status: true, deliveredAt: true, number: true, salesOrderId: true } }) : []
  const boxes = new Map<string, OfficeBoxesView>()
  for (const row of rows) boxes.set(row.id, await officeBoxesOf(db, row, { door: 'office', mayReceive }))
  return {
    names,
    partyOfLine,
    parties,
    users,
    workers: { nameOf: (workerId, siteId) => (workerId === null ? { name: null, hidden: false } : { name: gates.at(siteId).name(workerId, workerNames), hidden: !gates.at(siteId).open }) },
    labels,
    unpaid,
    countries,
    sites,
    boxes,
    packers: await packersOf(db, [...facts.values()].flatMap((fact) => fact.boxes), { userId: me, workerId: null }, now),
    mayAnswer,
    payerAsk: await payerAsks(db, [...facts.values()]),
    today: businessDate(now),
  }
}

async function payerAsks(db: Reader, facts: readonly PackageFacts[]): Promise<ReadonlyMap<string, { readonly last: PayerChoice | null }>> {
  const asks = new Map<string, { readonly last: PayerChoice | null }>()
  const places = new Map(facts.map(({ pack }) => [`${pack.companyId}|${pack.partyId}`, { companyId: pack.companyId, partyId: pack.partyId }]))
  for (const place of places.values()) {
    const open = await payerOpenOf(db, place, facts.filter(({ pack }) => pack.companyId === place.companyId && pack.partyId === place.partyId))
    if (open.size === 0) continue
    const last = await lastPayerOf(db, place)
    for (const id of open) asks.set(id, { last })
  }
  return asks
}

const countryOf = (address: unknown): string | null => {
  const country = address !== null && typeof address === 'object' ? (address as Record<string, unknown>).country : null
  return typeof country === 'string' && country.trim() !== '' ? country.trim().toUpperCase() : null
}

export function officePieceView(names: Names, piece: PieceRef) {
  const name = names.get(piece.salesOrderLineId)
  const picture = name?.picture ?? null
  return {
    salesOrderLineId: piece.salesOrderLineId,
    sizeKey: piece.size,
    order: { id: name?.orderId ?? '', number: name?.orderNumber ?? '' },
    styleId: name?.styleId ?? '',
    colourwayId: name?.colourwayId ?? '',
    name: name?.styleName ?? '',
    code: name?.styleCode ?? '',
    colour: name?.colourName ?? '',
    size: shownSize(name, piece.size),
    madeToMeasure: name?.madeToMeasure ?? false,
    picture: picture?.small ? { ...picture.small, fileId: picture.fileId ?? null } : null,
  }
}
export const officeShareView = (names: Names, share: PieceShare) => ({ piece: officePieceView(names, share), quantity: share.quantity })

export function officeView(fact: PackageFacts, own: OfficeFacts): OfficePackageView {
  const { pack, boxes, steps, outlooks, pieces, rule } = fact
  const stage = stageOfPackage(pack, boxes)
  const packed = isPacked(boxes)
  const outlook = new Map(outlooks.map((entry) => [entry.line.id, entry]))
  const lines = pack.lines.map((line) => ({ ...lineFacts(line), warehouseShipmentId: line.warehouseShipmentId, boxPieces: line.boxPieces }))
  const siteId = boxes[0]?.siteId ?? null
  const personOf = (userId: string | null) => (userId === null ? null : { id: userId, name: own.users.get(userId) ?? '' })
  const byOf = (step: StepRow) => (step.byWorkerId ? own.workers.nameOf(step.byWorkerId, siteId) : { name: step.byUserId ? (own.users.get(step.byUserId) ?? null) : null, hidden: false })
  const party = own.parties.get(pack.partyId) ?? { id: pack.partyId, code: '', name: '' }
  const open = pack.state === 'ASKED' || pack.state === 'CHANGED'
  const answerView = (line: Pick<PackageLineFacts, 'answer' | 'keeps' | 'instead' | 'waitUntil'>) => ({ answer: line.answer!, keeps: line.keeps ?? 0, instead: line.instead ? officeShareView(own.names, line.instead) : null, waitUntil: line.waitUntil })
  const proposal = pack.proposalId ? (steps.find((step) => step.id === pack.proposalId) ?? null) : null
  const ready = lines.reduce((sum, line) => sum + (outlook.get(line.id)?.ready ?? readyOf(pack, line)), 0)
  const may = own.mayAnswer(pack) ? officeMay(stage, packed, stillHere(boxes)) : { yes: false, change: false, no: false, takeBack: false, openAgain: false }
  return {
    id: pack.id,
    version: pack.version,
    seq: pack.customerSeq,
    companyId: pack.companyId,
    party,
    state: pack.state,
    stage,
    place: STAGE_PLACE[stage],
    madeBy: pack.madeBy,
    askedAt: toUtcIso(pack.askedAt),
    askedBy: personOf(pack.askedById),
    to: ownAddress(pack),
    courier: { kind: pack.courier, name: pack.courierName },
    label: pack.labelFileId ? { fileId: pack.labelFileId, name: own.labels.get(pack.labelFileId) ?? '' } : null,
    transport: transportView(pack.payer, pack.transportPrice, pack.transportCurrency, !own.payerAsk.has(pack.id)),
    payerAsk: may.yes ? (own.payerAsk.get(pack.id) ?? null) : null,
    wantedOn: dayOf(pack.wantedOn),
    leavesOn: pack.state === 'CONFIRMED' || pack.state === 'CHANGED' ? leavingDay({ lines, leavesOn: dayOf(pack.leavesOn), wantedOn: dayOf(pack.wantedOn) }) : null,
    whenNotReady: pack.whenNotReady,
    justTell: rule.justTell,
    word: pack.word,
    answer: pack.answeredAt ? { words: pack.answerWord, by: personOf(pack.answeredById), at: toUtcIso(pack.answeredAt) } : null,
    refusal: refusalView(pack),
    pieces: { asked: total(lines), ready },
    unbilled: asMoney('price', unbilledOf(pack, boxes, lines)),
    orders: officeOrders(own.names, lines.flatMap((line) => [line, ...(line.instead ? [line.instead] : [])])),
    lines: lines.map((line) => {
      const seen = outlook.get(line.id)
      return {
        id: line.id,
        place: line.place,
        boxId: line.warehouseShipmentId,
        boxPieces: line.boxPieces,
        piece: officePieceView(own.names, line),
        quantity: line.quantity,
        ready: seen ? seen.ready : readyOf(pack, line),
        readyOn: seen && seen.missing > 0 ? seen.readyOn : null,
        where: seen?.where ? { en: seen.where.nameI18n.en ?? seen.where.name, it: seen.where.nameI18n.it ?? seen.where.name } : null,
        answered: line.answer === null ? null : { ...answerView(line), offers: line.offers.map((offer) => ({ answer: offer.answer, instead: offer.instead ? officeShareView(own.names, offer.instead) : null, waitUntil: offer.waitUntil })) },
        proposals: (seen?.proposals ?? []).map((entry) => proposalView(own.names, pieces, entry)),
      }
    }),
    warnings: open ? warningsOf(fact, own, lines) : [],
    main: pack.state !== 'ASKED' ? null : mainAct(outlooks),
    shipments: boxes.map((box) => ({ shipmentId: box.shipmentId, number: box.number, status: box.status, place: box.place, some: box.some, partId: box.part?.id ?? null, stage: boxStage(box), pieces: total(box.lines), boxed: box.boxed, packer: box.status === 'DRAFT' ? (own.packers.get(box) ?? null) : null, boxes: own.boxes.get(box.shipmentId) ?? null })),
    proposal: proposal?.picture
      ? { stepId: proposal.id, ...(({ name, hidden }) => ({ by: name, byHidden: hidden }))(byOf(proposal)), words: proposal.words, at: toUtcIso(proposal.at), lines: proposal.picture.lines.filter((line) => line.answeredBy === 'FLOOR' && line.answer !== null && changedByBench(line, lines)).map((line) => ({ lineId: line.id, ...answerView(line) })) }
      : null,
    news: pack.state === 'ASKED' ? newsOf(own.names, steps) : null,
    stopAskedAt: pack.stopAskedAt ? toUtcIso(pack.stopAskedAt) : null,
    steps: steps.map((step) => ({ id: step.id, kind: step.kind, side: step.side, to: step.toState, at: toUtcIso(step.at), ...(({ name, hidden }) => ({ by: name, byHidden: hidden }))(byOf(step)), words: step.words })),
    may: { ...may },
  }
}

/**
 * The same package for a factory designer (platform/threads/designer-wall: what the customer and the office say to each other is not theirs
 * to read). Left out, unannounced: the words of both sides, the customer's people by name, who receives the package and the phone, and the
 * customer's own label (it says all of that). What the bench says to the office, the pieces, the days and the place stay.
 */
export function withoutCustomerWords(view: OfficePackageView): OfficePackageView {
  return {
    ...view,
    askedBy: null,
    to: view.to === null ? null : { ...view.to, name: '', phone: null },
    label: null,
    word: null,
    answer: view.answer === null ? null : { ...view.answer, words: null },
    refusal: view.refusal === null ? null : { ...view.refusal, words: null },
    news: view.news === null ? null : { ...view.news, fields: view.news.fields.filter((field) => field !== 'WORD') },
    steps: view.steps.map((step) => ({ ...step, by: step.side === 'CUSTOMER' ? null : step.by, words: step.kind === 'PROPOSED' ? step.words : null })),
  }
}

const changedByBench = (line: { readonly id: string; readonly answer: unknown; readonly instead: unknown }, now: readonly PackageLineFacts[]): boolean => {
  const was = now.find((entry) => entry.id === line.id)
  return was === undefined || was.answer !== line.answer || JSON.stringify(was.instead) !== JSON.stringify(line.instead)
}

const officeOrders = (names: Names, pieces: readonly PieceRef[]) => {
  const seen = new Map<string, string>()
  for (const piece of pieces) {
    const name = names.get(piece.salesOrderLineId)
    if (name) seen.set(name.orderId, name.orderNumber)
  }
  return [...seen].map(([id, number]) => ({ id, number })).sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }))
}

const proposalView = (names: Names, pieces: CustomerPieces, proposal: Proposal) => ({
  kind: proposal.kind,
  answer: proposal.answer,
  keeps: proposal.keeps,
  instead: proposal.instead ? officeShareView(names, proposal.instead) : null,
  waitUntil: proposal.waitUntil,
  needsCustomer: proposal.needsCustomer,
  after: proposal.instead ? orderAfter(pieces, proposal.instead, proposal.instead.quantity) : null,
})

/** What the main button of the card does with the app's own picks. */
function mainAct(outlooks: readonly LineOutlook[]): 'YES' | 'YES_WITH' | 'SEND_CHANGE' | 'PICK' {
  const missing = outlooks.filter((outlook) => outlook.missing > 0)
  if (missing.length === 0) return 'YES'
  if (missing.some((outlook) => outlook.proposals.length === 0)) return 'PICK'
  return missing.some((outlook) => outlook.proposals[0]!.needsCustomer) ? 'SEND_CHANGE' : 'YES_WITH'
}

/** What the customer changed since the factory last looked: its newest ask beside the ask before it. */
function newsOf(names: Names, steps: readonly StepRow[]) {
  const asks = standing(steps).filter((step) => step.kind === 'ASKED' && step.side === 'CUSTOMER')
  const last = asks.at(-1)
  const before = asks.at(-2)
  if (!last || !before || steps.at(-1)?.id !== last.id) return null
  const difference = differenceOf(before.picture!, last.picture!)
  return { added: difference.added.map((line) => line.id), gone: difference.gone.map((line) => officeShareView(names, line)), fields: [...difference.fields] }
}

function warningsOf(fact: PackageFacts, own: OfficeFacts, lines: readonly PackageLineFacts[]) {
  const { pack, rule, outlooks, pieces } = fact
  const out: { code: PackageWarning; order: { id: string; number: string } | null; value: string | null }[] = []
  const orders = officeOrders(own.names, lines)
  for (const order of orders) if (own.unpaid.has(order.id)) out.push({ code: 'NOT_PAID', order, value: null })
  const country = pack.toCountry?.trim().toUpperCase() ?? null
  if (country && country.length === 2) for (const order of orders) {
    const theirs = own.countries.get(order.id) ?? null
    if (theirs !== null && theirs.length === 2 && theirs !== country) out.push({ code: 'OTHER_COUNTRY', order, value: theirs })
  }
  for (const outlook of outlooks) {
    const best = outlook.proposals[0]
    if (!best?.instead) continue
    const from = pieces.byKey.get(pieceKey(best.instead))
    // Pieces that order was to have within days go somewhere else.
    if (from?.readyOn && daysAfter(from.readyOn, own.today) <= SOON_DAYS) out.push({ code: 'ORDER_LATE', order: { id: from.orderId, number: from.orderNumber }, value: from.readyOn })
  }
  const factory = lines.filter((line) => line.place === 'FACTORY')
  const sites = new Set(factory.flatMap((line) => (own.sites.get(line.salesOrderLineId) ?? []).slice(0, 1)))
  const warehouse = new Set(pack.lines.flatMap((line) => (line.warehouseShipmentId ? [line.warehouseShipmentId] : [])))
  if (sites.size + warehouse.size > 1) out.push({ code: 'SEVERAL_BOXES', order: null, value: String(sites.size + warehouse.size) })
  if (pack.courier === 'COURIER' && !rule.couriers.some((name) => name.toLowerCase() === pack.courierName?.toLowerCase())) out.push({ code: 'COURIER_NOT_ON_LIST', order: null, value: pack.courierName })
  if (pack.payer === 'CUSTOMER' && pack.transportPrice === null) out.push({ code: 'NO_TRANSPORT_PRICE', order: null, value: null })
  if (pack.courier === 'OWN_LABEL' && pack.labelFileId === null) out.push({ code: 'NO_LABEL_YET', order: null, value: null })
  return out
}

/** "Another piece…": the customer's other free pieces for each line that misses one. */
export const othersView = (fact: PackageFacts, own: OfficeFacts) =>
  fact.outlooks
    .filter((outlook) => outlook.missing > 0)
    .map((outlook) => {
      const asked = fact.pieces.byKey.get(pieceKey(outlook.line))
      return { lineId: outlook.line.id, pieces: outlook.others.map((piece) => ({ piece: officePieceView(own.names, piece), ready: piece.ready, same: asked !== undefined && isSamePiece(asked, piece), after: orderAfter(fact.pieces, piece, Math.min(piece.ready, outlook.missing)) })) }
    })

// ---- the floor ------------------------------------------------------------------------------------------------------------------------------------

/** The packing bench: a customer code, the pieces, the courier's name. Never a name, an address, an order or a price. */
export function floorView(fact: PackageFacts, names: Names, customer: string, siteId: string, packers: ReadonlyMap<BoxRow, PackerView>): FloorPackageView {
  const { pack, boxes, outlooks, steps } = fact
  const lines = pack.lines.filter((line) => line.place === 'FACTORY').map(lineFacts)
  const outlook = new Map(outlooks.map((entry) => [entry.line.id, entry]))
  const free = freeFor(pack, fact.pieces).filter((piece) => !piece.madeToMeasure)
  const boxed = inBoxes(boxes)
  const pieceView = (piece: PieceRef) => {
    const name = names.get(piece.salesOrderLineId)
    return { salesOrderLineId: piece.salesOrderLineId, sizeKey: piece.size, styleId: name?.styleId ?? '', colourwayId: name?.colourwayId ?? '', name: name?.styleName ?? '', colour: name?.colourName ?? '', size: shownSize(name, piece.size) }
  }
  // While an answer is open nothing else is asked.
  const asked = pack.state === 'CHANGED' ? ('CUSTOMER' as const) : pack.proposalId !== null ? ('OFFICE' as const) : null
  const otherOf = (line: PackageLineFacts): FloorPackageView['lines'][number]['other'] => {
    // What waits was agreed: the row says until when, and nobody asks again.
    const quantity = asked !== null || line.answer === 'WAIT_UNTIL' ? 0 : benchPieces(line, boxed)
    if (quantity === 0) return null
    const wanted = fact.pieces.byKey.get(pieceKey(line))
    const canLeaveOut = lines.some((other) => (other.id === line.id ? keptOf(line) > quantity : goesOf(other) + waitsFor(other) > 0))
    const enough = wanted && !wanted.madeToMeasure ? free.filter((piece) => piece.ready >= quantity && pieceKey(piece) !== pieceKey(line) && isSameKind(wanted, piece)) : []
    const same = enough.find((piece) => isSamePiece(wanted!, piece))
    const pieces = enough.filter((piece) => !isSamePiece(wanted!, piece) && piece.size === line.size).slice(0, 6)
    return same || pieces.length > 0 || canLeaveOut ? { quantity, same: same ? pieceView(same) : null, pieces: pieces.map(pieceView), canLeaveOut } : null
  }
  const last = steps.at(-1) ?? null
  // What lies in boxes is shared out over the lines, the first line first.
  const left = new Map(boxed)
  return {
    id: pack.id,
    version: pack.version,
    seq: pack.customerSeq,
    customer,
    courier: pack.courierName,
    collects: pack.courier === 'COLLECTS',
    leavesOn: leavingDay({ lines, leavesOn: dayOf(pack.leavesOn), wantedOn: dayOf(pack.wantedOn) }),
    pieces: lines.reduce((sum, line) => sum + goesOf(line) + waitsFor(line), 0),
    shipments: boxes.filter((box) => box.siteId === siteId && box.place === 'FACTORY').map((box) => ({ shipmentId: box.shipmentId, stage: boxStage(box), pieces: total(box.lines), boxed: box.boxed, packer: box.status === 'DRAFT' ? (packers.get(box) ?? null) : null })),
    lines: lines.map((line) => {
      const waits = waitsFor(line)
      const seen = outlook.get(line.id)
      return {
        id: line.id,
        piece: pieceView(line),
        sends: sendsNow(line).map((share) => {
          const inBox = Math.min(left.get(pieceKey(share)) ?? 0, share.quantity)
          left.set(pieceKey(share), (left.get(pieceKey(share)) ?? 0) - inBox)
          return { piece: pieceView(share), quantity: share.quantity, boxed: inBox }
        }),
        waits,
        readyOn: waits > 0 ? (line.waitUntil ?? seen?.readyOn ?? null) : null,
        where: waits > 0 && seen?.where ? { en: seen.where.nameI18n.en ?? seen.where.name, it: seen.where.nameI18n.it ?? seen.where.name } : null,
        other: otherOf(line),
      }
    }),
    asked,
    lastStep: last ? { id: last.id, kind: last.kind, at: toUtcIso(last.at), floor: last.side === 'FLOOR' } : null,
  }
}
