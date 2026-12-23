import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { DomainError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import type { OfferInput } from '@nexus/factory-domain/shipping-packages/answers'
import { isPicture, type PackagePicture, type PictureHeader, type PictureLine } from '@nexus/factory-domain/shipping-packages/picture'
import { pieceKey, stageOf, type OfferAnswer, type PackageBox, type PackageLineFacts, type PieceRef, type PieceShare, type PackageSide, type PackageStage, type PackageState, type RefusalCode, type StepKind } from '@nexus/factory-domain/shipping-packages/rules'
import { PACKAGE_REFUSALS, packageRefusalPath, type PackageRefusal } from '@nexus/factory-domain/shipping-packages/words'
import type { ShipmentStatus } from '@nexus/factory-domain/shipping/shipments'
import type { CommandTools, CommandTx } from '../../../core/command'
import { shipToOfDelivery } from '../deliver-to'

/**
 * The reads of packages (factory-db packages.prisma) and the one write of their history. Every read names its columns; a reader takes a
 * command's transaction or a scoped client (row-level security decides what it finds: a portal session only its own party's rows).
 */

export type Reader = FactoryClient | CommandTx
export type Locale = 'en' | 'it'

/** A refusal in words: 409 `refusal/<CODE>`. The office reads English here; its page says its own words by the code. */
export function refused(code: PackageRefusal, locale: Locale = 'en'): never {
  const message = PACKAGE_REFUSALS[code][locale]
  throw new DomainError('conflict', message, [{ path: packageRefusalPath(code), message }])
}

export const dayOf = (value: Date | null): BusinessDate | null => (value ? value.toISOString().slice(0, 10) : null)
export const dateOf = (day: BusinessDate | null): Date | null => (day ? new Date(`${day}T00:00:00.000Z`) : null)

const LINE_SELECT = {
  id: true,
  packageId: true,
  seq: true,
  place: true,
  warehouseShipmentId: true,
  boxPieces: true,
  warehousePartId: true,
  salesOrderLineId: true,
  size: true,
  quantity: true,
  answer: true,
  keeps: true,
  insteadSalesOrderLineId: true,
  insteadSize: true,
  insteadQuantity: true,
  waitUntil: true,
  readyOn: true,
  answeredBy: true,
  offers: { where: { closedAt: null }, orderBy: { seq: 'asc' }, select: { id: true, answer: true, insteadSalesOrderLineId: true, insteadSize: true, insteadQuantity: true, waitUntil: true } },
} as const satisfies Prisma.PackageLineSelect

const PACKAGE_SELECT = {
  id: true,
  companyId: true,
  partyId: true,
  customerSeq: true,
  state: true,
  madeBy: true,
  askedAt: true,
  askedById: true,
  toFrom: true,
  toName: true,
  toLines: true,
  toPostcode: true,
  toCity: true,
  toCountry: true,
  toPhone: true,
  courier: true,
  courierName: true,
  labelFileId: true,
  payer: true,
  transportPrice: true,
  transportCurrency: true,
  wantedOn: true,
  leavesOn: true,
  whenNotReady: true,
  word: true,
  answerWord: true,
  refusalCode: true,
  refusalWords: true,
  answeredAt: true,
  answeredById: true,
  proposalId: true,
  stopAskedAt: true,
  version: true,
  createdAt: true,
  lines: { where: { takenOutAt: null }, orderBy: { seq: 'asc' }, select: LINE_SELECT },
} as const satisfies Prisma.PackageSelect

export type PackageRow = Prisma.PackageGetPayload<{ select: typeof PACKAGE_SELECT }>
export type LineRow = PackageRow['lines'][number]

/** A package in the tenant's scope, or null. */
export async function readPackage(db: Reader, packageId: string): Promise<PackageRow | null> {
  return isUuid(packageId) ? db.package.findUnique({ where: { id: packageId }, select: PACKAGE_SELECT }) : null
}
export async function readPackages(db: Reader, where: Prisma.PackageWhereInput, take: number, orderBy: Prisma.PackageOrderByWithRelationInput[] = [{ askedAt: 'desc' }, { id: 'desc' }]): Promise<PackageRow[]> {
  return db.package.findMany({ where, select: PACKAGE_SELECT, orderBy, take })
}

const insteadOf = (row: { readonly insteadSalesOrderLineId: string | null; readonly insteadSize: string | null; readonly insteadQuantity: number | null }): PieceShare | null =>
  row.insteadSalesOrderLineId !== null && row.insteadSize !== null && row.insteadQuantity !== null ? { salesOrderLineId: row.insteadSalesOrderLineId, size: row.insteadSize, quantity: row.insteadQuantity } : null

export const lineFacts = (line: LineRow): PackageLineFacts & { readonly readyOn: BusinessDate | null } => ({
  id: line.id,
  place: line.place,
  salesOrderLineId: line.salesOrderLineId,
  size: line.size,
  quantity: line.quantity,
  answer: line.answer,
  keeps: line.keeps,
  instead: insteadOf(line),
  waitUntil: dayOf(line.waitUntil),
  // The database holds that an offer is one of the three ways.
  offers: line.offers.map((offer) => ({ id: offer.id, answer: offer.answer as OfferAnswer, instead: insteadOf(offer), waitUntil: dayOf(offer.waitUntil) })),
  readyOn: dayOf(line.readyOn),
})

/** The ship-to a package gives its shipments (a customer who collects may give none: the first order's then). */
export const shipToOfPackage = (pack: Pick<PackageRow, 'toName' | 'toLines' | 'toPostcode' | 'toCity' | 'toCountry' | 'toPhone'>): Record<string, string> | null =>
  pack.toCity.trim() === '' ? null : shipToOfDelivery({ name: pack.toName, lines: pack.toLines, postcode: pack.toPostcode, city: pack.toCity, country: pack.toCountry, phone: pack.toPhone })

/**
 * Where the confirmed package that asks for this shipment in our warehouse wants it; null: none asks, or the customer collects. It wins
 * over the order's address when the shipment is sent on, also on its delivery note. Some pieces of it only (`boxPieces`) say nothing of the rest.
 */
export async function askedAddressOf(db: Reader, shipmentId: string): Promise<Record<string, string> | null> {
  return (await askedAddressesOf(db, [shipmentId])).get(shipmentId) ?? null
}
export async function askedAddressesOf(db: Reader, shipmentIds: readonly string[]): Promise<Map<string, Record<string, string> | null>> {
  if (shipmentIds.length === 0) return new Map()
  const lines = await db.packageLine.findMany({ where: { warehouseShipmentId: { in: [...shipmentIds] }, boxPieces: false, takenOutAt: null, answer: 'KEEP', package: { state: 'CONFIRMED' } }, select: { warehouseShipmentId: true, package: { select: { toName: true, toLines: true, toPostcode: true, toCity: true, toCountry: true, toPhone: true } } } })
  return new Map(lines.map((line) => [line.warehouseShipmentId!, shipToOfPackage(line.package)]))
}

// ---- its shipments ------------------------------------------------------------------------------------------------------------

/** One live shipment of a package (never a cancelled one), with what its stage and its words need. */
export interface BoxRow extends PackageBox {
  readonly shipmentId: string
  readonly number: string
  readonly siteId: string
  readonly salesOrderId: string
  readonly status: ShipmentStatus
  /** When it left for the customer (from our warehouse: when it was sent on); null: it did not. */
  readonly leftAt: Date | null
  /** What it charges for the transport, minor units (money: never shown as it is). */
  readonly freightCharge: number | null
  /** Who has it open to pack it: a user or a worker. */
  readonly packer: { readonly userId: string | null; readonly workerId: string | null; readonly since: Date } | null
  /** Some pieces of a box in our warehouse, that left on their own: with whom. Null: they are still there, or it is a whole shipment. */
  readonly part: { readonly id: string; readonly carrierName: string | null; readonly trackingNumber: string | null; readonly arrivedAt: Date | null } | null
  /** Only some pieces of that shipment. */
  readonly some: boolean
  readonly lines: readonly { readonly id: string; readonly parcelId: string | null; readonly workOrderSizeId: string; readonly salesOrderLineId: string; readonly size: string; readonly quantity: number }[]
}

const BOX_SELECT = {
  id: true,
  number: true,
  siteId: true,
  salesOrderId: true,
  status: true,
  shippedAt: true,
  freightCharge: true,
  packageId: true,
  packerUserId: true,
  packerWorkerId: true,
  packerSince: true,
  lines: { select: { id: true, parcelId: true, workOrderSizeId: true, salesOrderLineId: true, size: true, quantity: true }, orderBy: { id: 'asc' } },
  parcels: { where: { trackingNumber: { not: null }, labelledAt: { not: null } }, select: { id: true }, take: 1 },
  warehouseLeg: { select: { forwardedAt: true } },
} as const satisfies Prisma.ShipmentSelect

/**
 * The live shipments of these packages: those the yes made, and those that lie in our warehouse once the package that asks for them is
 * confirmed (until then they are nobody's): the whole shipment, or some pieces of it, which leave on their own (../warehouse-parts).
 */
export async function boxesOfPackages(db: Reader, packages: readonly PackageRow[]): Promise<Map<string, BoxRow[]>> {
  const out = new Map<string, BoxRow[]>(packages.map((pack) => [pack.id, []]))
  if (packages.length === 0) return out
  const asksFor = new Map<string, string[]>()
  // Some pieces of a box: what of it this package takes. The rest of the box is nobody's here.
  const some: { readonly packageId: string; readonly shipmentId: string; readonly lines: LineRow[] }[] = []
  for (const pack of packages) {
    for (const line of pack.lines) {
      if (line.warehouseShipmentId === null || !line.boxPieces || line.answer === 'LEFT_OUT') continue
      // What left stays gone while a change of the rest waits for the customer.
      if (pack.state !== 'CONFIRMED' && line.warehousePartId === null) continue
      const known = some.find((entry) => entry.packageId === pack.id && entry.shipmentId === line.warehouseShipmentId)
      if (known) known.lines.push(line)
      else some.push({ packageId: pack.id, shipmentId: line.warehouseShipmentId, lines: [line] })
    }
    if (pack.state !== 'CONFIRMED') continue
    for (const line of pack.lines) if (line.warehouseShipmentId !== null && !line.boxPieces && line.answer !== 'LEFT_OUT') asksFor.set(line.warehouseShipmentId, [...new Set([...(asksFor.get(line.warehouseShipmentId) ?? []), pack.id])])
  }
  const rows = await db.shipment.findMany({
    where: { status: { not: 'CANCELLED' }, OR: [{ packageId: { in: packages.map((pack) => pack.id) } }, { id: { in: [...asksFor.keys(), ...some.map((entry) => entry.shipmentId)] } }] },
    select: BOX_SELECT,
    orderBy: { id: 'asc' },
  })
  const partIds = some.flatMap((entry) => entry.lines.flatMap((line) => (line.warehousePartId ? [line.warehousePartId] : [])))
  const parts = new Map((partIds.length === 0 ? [] : await db.shipmentWarehousePart.findMany({ where: { id: { in: [...new Set(partIds)] } }, select: { id: true, sentAt: true, arrivedAt: true, carrierName: true, trackingNumber: true } })).map((part) => [part.id, part]))
  for (const row of rows) {
    for (const entry of some.filter((one) => one.shipmentId === row.id)) {
      const sent = entry.lines.every((line) => line.warehousePartId !== null)
      const part = parts.get(entry.lines[0]!.warehousePartId ?? '') ?? null
      out.get(entry.packageId)?.push({
        shipmentId: row.id,
        number: row.number,
        siteId: row.siteId,
        salesOrderId: row.salesOrderId,
        status: sent && part?.arrivedAt ? 'DELIVERED' : row.status,
        leftAt: sent ? (part?.sentAt ?? null) : null,
        freightCharge: null,
        packer: null,
        place: 'OUR_WAREHOUSE',
        boxed: 0,
        labelled: false,
        sentOn: sent,
        some: true,
        part: sent && part ? { id: part.id, carrierName: part.carrierName, trackingNumber: part.trackingNumber, arrivedAt: part.arrivedAt } : null,
        lines: entry.lines.map((line) => ({ id: line.id, parcelId: null, workOrderSizeId: '', salesOrderLineId: line.salesOrderLineId, size: line.size, quantity: line.quantity })),
      })
    }
    const fromWarehouse = asksFor.get(row.id)
    // Only some pieces of it were asked for: the shipment itself is in no package.
    if (!fromWarehouse && row.packageId === null) continue
    const box: BoxRow = {
      shipmentId: row.id,
      number: row.number,
      siteId: row.siteId,
      salesOrderId: row.salesOrderId,
      status: row.status,
      leftAt: fromWarehouse ? (row.warehouseLeg?.forwardedAt ?? null) : row.shippedAt,
      freightCharge: row.freightCharge,
      packer: row.packerSince === null ? null : { userId: row.packerUserId, workerId: row.packerWorkerId, since: row.packerSince },
      place: fromWarehouse ? 'OUR_WAREHOUSE' : 'FACTORY',
      boxed: row.lines.reduce((sum, line) => sum + (line.parcelId === null ? 0 : line.quantity), 0),
      labelled: row.parcels.length > 0,
      sentOn: (row.warehouseLeg?.forwardedAt ?? null) !== null,
      some: false,
      part: null,
      lines: row.lines,
    }
    for (const packageId of fromWarehouse ?? (row.packageId ? [row.packageId] : [])) out.get(packageId)?.push(box)
  }
  return out
}

/** How many of each piece lie in a box already. */
export function inBoxes(boxes: readonly BoxRow[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const box of boxes) for (const line of box.lines) if (line.parcelId !== null) out.set(pieceKey(line), (out.get(pieceKey(line)) ?? 0) + line.quantity)
  return out
}

export const stageOfPackage = (pack: Pick<PackageRow, 'state'>, boxes: readonly PackageBox[]): PackageStage => stageOf(pack.state, boxes)

/** Single pieces of one box in our warehouse that a package waits for. */
export interface AskedPiece extends PieceRef {
  readonly lineId: string
  readonly packageId: string
  readonly seq: number | null
  readonly state: PackageState
  readonly quantity: number
}
/** A line that asks for single pieces of a box and that nobody answered with a no, while they are still there. */
const STILL_ASKED = { boxPieces: true, warehousePartId: null, takenOutAt: null, package: { state: { in: ['ASKED', 'CHANGED', 'CONFIRMED'] } }, OR: [{ answer: null }, { answer: { not: 'LEFT_OUT' } }] } satisfies Prisma.PackageLineWhereInput
export async function piecesAskedOf(db: Reader, shipmentId: string): Promise<AskedPiece[]> {
  const lines = await db.packageLine.findMany({
    where: { ...STILL_ASKED, warehouseShipmentId: shipmentId },
    select: { id: true, packageId: true, salesOrderLineId: true, size: true, quantity: true, package: { select: { customerSeq: true, state: true } } },
    orderBy: { id: 'asc' },
  })
  return lines.map((line) => ({ lineId: line.id, packageId: line.packageId, seq: line.package.customerSeq, state: line.package.state, salesOrderLineId: line.salesOrderLineId, size: line.size, quantity: line.quantity }))
}

/** How many single pieces of each of these boxes a package waits for (absent: none): such a box does not go whole. */
export async function askedPiecesOf(db: Reader, shipmentIds: readonly string[]): Promise<Map<string, number>> {
  if (shipmentIds.length === 0) return new Map()
  const rows = await db.packageLine.groupBy({ by: ['warehouseShipmentId'], where: { ...STILL_ASKED, warehouseShipmentId: { in: [...new Set(shipmentIds)] } }, _sum: { quantity: true } })
  return new Map(rows.flatMap((row) => (row.warehouseShipmentId ? [[row.warehouseShipmentId, row._sum.quantity ?? 0] as const] : [])))
}

// ---- what is offered beside the first way ----------------------------------------------------------------------------------------

/** Closes every open offer of the package, or of some of its lines: it is answered, or the factory answers anew. */
export async function closeOffers(tools: Pick<CommandTools, 'tx' | 'now'>, packageId: string, lineIds?: readonly string[]): Promise<void> {
  await tools.tx.packageLineOffer.updateMany({ where: { packageId, closedAt: null, ...(lineIds ? { lineId: { in: [...lineIds] } } : {}) }, data: { closedAt: tools.now } })
}

/** The offers of one line, instead of those that stood. */
export async function writeOffers(tools: Pick<CommandTools, 'tx' | 'now'>, pack: Pick<PackageRow, 'id' | 'partyId'>, lineId: string, offers: readonly OfferInput[]): Promise<void> {
  await closeOffers(tools, pack.id, [lineId])
  for (const [index, offer] of offers.entries()) {
    await tools.tx.packageLineOffer.create({
      data: {
        id: newId(),
        partyId: pack.partyId,
        packageId: pack.id,
        lineId,
        seq: index + 1,
        answer: offer.answer,
        insteadSalesOrderLineId: offer.instead?.salesOrderLineId ?? null,
        insteadSize: offer.instead?.size ?? null,
        insteadQuantity: offer.instead?.quantity ?? null,
        waitUntil: dateOf(offer.waitUntil),
      },
      select: { id: true },
    })
  }
}

// ---- what happened ---------------------------------------------------------------------------------------------------------------

const headerOf = (pack: PackageRow): PictureHeader => ({
  state: pack.state,
  to: { from: pack.toFrom, name: pack.toName, lines: pack.toLines, postcode: pack.toPostcode, city: pack.toCity, country: pack.toCountry, phone: pack.toPhone },
  courier: pack.courier,
  courierName: pack.courierName,
  labelFileId: pack.labelFileId,
  payer: pack.payer,
  wantedOn: dayOf(pack.wantedOn),
  leavesOn: dayOf(pack.leavesOn),
  whenNotReady: pack.whenNotReady,
  word: pack.word,
  answerWord: pack.answerWord,
  refusalCode: (pack.refusalCode as RefusalCode | null) ?? null,
  refusalWords: pack.refusalWords,
})

const pictureLineOf = (line: LineRow): PictureLine => ({ ...lineFacts(line), warehouseShipmentId: line.warehouseShipmentId, boxPieces: line.boxPieces, answeredBy: line.answeredBy })

export const pictureOf = (pack: PackageRow): PackagePicture => ({ header: headerOf(pack), lines: pack.lines.map(pictureLineOf) })

export interface StepRow {
  readonly id: string
  readonly seq: number
  readonly kind: StepKind
  readonly side: PackageSide
  readonly fromState: PackageState | null
  readonly toState: PackageState
  readonly byUserId: string | null
  readonly byWorkerId: string | null
  readonly words: string | null
  readonly undoesId: string | null
  readonly picture: PackagePicture | null
  readonly transportPrice: number | null
  readonly at: Date
}

const STEP_SELECT = { id: true, packageId: true, seq: true, kind: true, side: true, fromState: true, toState: true, byUserId: true, byWorkerId: true, words: true, undoesId: true, picture: true, transportPrice: true, at: true } as const satisfies Prisma.PackageStepSelect

/** The steps of these packages, oldest first. */
export async function stepsOf(db: Reader, packageIds: readonly string[]): Promise<Map<string, StepRow[]>> {
  const out = new Map<string, StepRow[]>(packageIds.map((id) => [id, []]))
  if (packageIds.length === 0) return out
  const rows = await db.packageStep.findMany({ where: { packageId: { in: [...packageIds] } }, select: STEP_SELECT, orderBy: [{ packageId: 'asc' }, { seq: 'asc' }] })
  for (const { packageId, picture, ...row } of rows) out.get(packageId)?.push({ ...row, picture: isPicture(picture) ? picture : null })
  return out
}

/**
 * The steps that say how the package stood, as they still count: a proposal of the packing bench is only an idea (its picture is not the
 * package), and a step that was taken back is as if it never was, with the taking back itself. A yes that its giver took back is no
 * agreement: nothing is ever compared with it.
 */
export function standing(steps: readonly StepRow[]): StepRow[] {
  const undone = new Set(steps.flatMap((step) => (step.undoesId === null ? [] : [step.undoesId])))
  return steps.filter((step) => step.kind !== 'PROPOSED' && step.kind !== 'UNDONE' && step.picture !== null && !undone.has(step.id))
}

/**
 * How the package stood when both sides agreed last: the customer's ask, or a yes. "Old" of "old and new side by side", and what a new
 * price, courier or address is compared with.
 */
export const agreedOf = (steps: readonly StepRow[]): StepRow | null => [...standing(steps)].reverse().find((step) => step.toState === 'ASKED' || step.toState === 'CONFIRMED') ?? null

/** Whether the office said who pays the transport of the package as it is asked now: a new ask of the customer asks it again. */
export function payerSaid(steps: readonly StepRow[]): boolean {
  for (const step of [...standing(steps)].reverse()) {
    if (step.picture!.header.payerSaid) return true
    if (step.toState === 'ASKED') return false
  }
  return false
}

/** The package with the header of a step: how its address, courier, payer and price stood then. */
export function asIn(pack: PackageRow, step: StepRow): PackageRow {
  const header = step.picture!.header
  return {
    ...pack,
    toFrom: header.to.from,
    toName: header.to.name,
    toLines: header.to.lines,
    toPostcode: header.to.postcode,
    toCity: header.to.city,
    toCountry: header.to.country,
    toPhone: header.to.phone,
    courier: header.courier,
    courierName: header.courierName,
    labelFileId: header.labelFileId,
    payer: header.payer,
    transportPrice: step.transportPrice,
  }
}

/** Who did an act. */
export interface Actor {
  readonly side: PackageSide
  readonly userId: string | null
  readonly workerId: string | null
}
export const THE_APP: Actor = Object.freeze({ side: 'APP', userId: null, workerId: null })

/**
 * Inside a command, after the change: the step with the picture of how the package stands now, its audit row and its event. Answers the
 * package as it is.
 */
export async function recordStep(
  tools: CommandTools,
  packageId: string,
  step: { readonly kind: StepKind; readonly by: Actor; readonly from: PackageState | null; readonly words?: string | null; readonly undoesId?: string | null; readonly picture?: PackagePicture; readonly payerSaid?: boolean },
): Promise<{ pack: PackageRow; stepId: string }> {
  const pack = (await readPackage(tools.tx, packageId))!
  const last = await tools.tx.packageStep.findFirst({ where: { packageId }, select: { seq: true }, orderBy: { seq: 'desc' } })
  const id = newId()
  await tools.tx.packageStep.create({
    data: {
      id,
      partyId: pack.partyId,
      packageId,
      seq: (last?.seq ?? 0) + 1,
      kind: step.kind,
      side: step.by.side,
      fromState: step.from,
      toState: pack.state,
      byUserId: step.by.userId,
      byWorkerId: step.by.workerId,
      words: step.words?.trim() ? step.words.trim() : null,
      undoesId: step.undoesId ?? null,
      picture: (step.picture ?? (step.payerSaid ? { ...pictureOf(pack), header: { ...headerOf(pack), payerSaid: true } } : pictureOf(pack))) as unknown as Prisma.InputJsonValue,
      transportPrice: pack.transportPrice,
      at: tools.now,
    },
    select: { id: true },
  })
  tools.audit({
    recordType: 'Package',
    recordId: pack.id,
    companyId: pack.companyId,
    ...(step.from === null ? {} : { before: { state: step.from } }),
    after: { step: step.kind, side: step.by.side, state: pack.state, ...(step.by.workerId ? { workerId: step.by.workerId } : {}), lines: pack.lines.length },
  })
  tools.emit({ type: 'package.moved', subject: pack.id, companyId: pack.companyId, payload: { packageId: pack.id, stepId: id, kind: step.kind, side: step.by.side, from: step.from, to: pack.state, partyId: pack.partyId } })
  return { pack, stepId: id }
}

/** One command at a time over a customer's packages: two people never pick the same piece. Taken before any piece is counted. */
export async function lockCustomer(tx: CommandTx, tenantId: string, partyId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.packages', ${tenantId}::uuid, ${partyId}::uuid), 0))`
}

/** The same lock for a command that holds a shipment's row already: tried for about two seconds, so that two never wait for each other. */
export async function tryLockCustomer(tx: CommandTx, tenantId: string, partyId: string): Promise<boolean> {
  for (let tries = 0; tries < 10; tries++) {
    const [row] = await tx.$queryRaw<{ got: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.packages', ${tenantId}::uuid, ${partyId}::uuid), 0)) AS got`
    if (row?.got) return true
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  return false
}
