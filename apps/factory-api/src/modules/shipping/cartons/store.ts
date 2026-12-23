import type { Prisma } from '@nexus/factory-db'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { benchProblems, labelCurrent, labelPrintable, marksCurrent, openCarton, renumbered, sizeGrid, type CartonLine, type CartonParcel } from '@nexus/factory-domain/shipping/cartons/rules'
import { bestDefault, netWeightKg, PARCEL_PACKAGING_KINDS, type LiveDefault } from '@nexus/factory-domain/shipping/packaging/rules'
import type { CommandTools, CommandTx } from '../../../core/command'
import { serverClock } from '../../../core/time'
import type { MarkContent } from '@nexus/factory-domain/shipping/cartons/marks'
import type { ShipmentStatus } from '@nexus/factory-domain/shipping/shipments'
import { allReleased, tenantOf, type PackCallers } from '../cells'
import type { ShipmentHeader } from '../store'
import { mayComeOut, ownLabelJobs } from './label-jobs'

/**
 * The packing bench's reads (B-W2b-384; LOG-007, LOG-003, LOG-010): a shipment's lines with what is scanned of each, its
 * parcels with their packaging, number and marks, and their contents with the serials in them. Read in the command's
 * transaction or a scoped client (row-level security decides what it finds: a floor device its own site's, without the
 * packaging's cost). No party, no address, no money: the floor reads all of it.
 */

const LINE_SELECT = {
  id: true,
  parcelId: true,
  workOrderId: true,
  workOrderSizeId: true,
  salesOrderLineId: true,
  size: true,
  quantity: true,
  workOrderSize: {
    select: {
      colourway: { select: { id: true, code: true, name: true } },
      workOrder: { select: { number: true, batchNumber: true, style: { select: { id: true, code: true, name: true, garmentTracking: true, sizeScaleId: true, originCountry: true, sizes: true } } } },
    },
  },
  serials: { select: { id: true, serial: true, parcelId: true, packedAt: true }, orderBy: { serial: 'asc' } },
} as const satisfies Prisma.ShipmentLineSelect

const PARCEL_SELECT = {
  id: true,
  seq: true,
  version: true,
  grossWeightKg: true,
  lengthCm: true,
  widthCm: true,
  heightCm: true,
  trackingNumber: true,
  labelledAt: true,
  packagingTypeId: true,
  cartonNumber: true,
  cartonCount: true,
  marksPrintedAt: true,
  marksCount: true,
} as const satisfies Prisma.ParcelSelect

const CONTENT_SELECT = { id: true, parcelId: true, shipmentLineId: true, size: true, quantity: true } as const satisfies Prisma.ParcelLineSelect

/** What the floor reads of a packaging type (never its cost). */
const TYPE_SELECT = { id: true, name: true, kind: true, innerLengthCm: true, innerWidthCm: true, innerHeightCm: true, tareKg: true, maxWeightKg: true, palletKind: true, active: true } as const satisfies Prisma.PackagingTypeSelect

export type BenchLine = Prisma.ShipmentLineGetPayload<{ select: typeof LINE_SELECT }>
export type BenchParcel = Prisma.ParcelGetPayload<{ select: typeof PARCEL_SELECT }>
export type BenchContent = Prisma.ParcelLineGetPayload<{ select: typeof CONTENT_SELECT }>
export type BenchType = Prisma.PackagingTypeGetPayload<{ select: typeof TYPE_SELECT }>

export interface Bench {
  readonly lines: BenchLine[]
  readonly parcels: BenchParcel[]
  readonly contents: BenchContent[]
}

/** How often a bench is read again when somebody else's write landed in the middle of it. */
const READ_TURNS = 4

/**
 * A shipment's lines (style, colour, size order), parcels (by place) and carton contents, as they stood at ONE moment. They are three questions
 * to the database, and outside a command a scan of a colleague may land between two of them: a content whose line is not in the answer. Every
 * write of a shipment raises its version, so the same version before and after says that nothing came between.
 */
export async function readBench(db: CommandTx, shipmentId: string): Promise<Bench> {
  const versionOf = async () => (await db.shipment.findUnique({ where: { id: shipmentId }, select: { version: true } }))?.version ?? null
  let before = await versionOf()
  for (let turn = 1; ; turn += 1) {
    const bench = await readParts(db, shipmentId)
    const after = await versionOf()
    if (after === before) return bench
    // Still moving after the last turn: what fits together is answered, the page reads again on the live change.
    if (turn === READ_TURNS) return { ...bench, contents: bench.contents.filter((content) => bench.lines.some((line) => line.id === content.shipmentLineId)) }
    before = after
  }
}

async function readParts(db: CommandTx, shipmentId: string): Promise<Bench> {
  // One query after another: a transaction's client has one connection.
  const lines = await db.shipmentLine.findMany({ where: { shipmentId }, select: LINE_SELECT, orderBy: { id: 'asc' } })
  const parcels = await db.parcel.findMany({ where: { shipmentId }, select: PARCEL_SELECT, orderBy: { seq: 'asc' } })
  const contents = await db.parcelLine.findMany({ where: { shipmentId }, select: CONTENT_SELECT, orderBy: { id: 'asc' } })
  lines.sort(
    (a, b) =>
      a.workOrderSize.workOrder.style.code.localeCompare(b.workOrderSize.workOrder.style.code) ||
      a.workOrderSize.colourway.code.localeCompare(b.workOrderSize.colourway.code) ||
      a.size.localeCompare(b.size, undefined, { numeric: true }) ||
      (a.parcelId ?? '').localeCompare(b.parcelId ?? '') ||
      a.id.localeCompare(b.id),
  )
  return { lines, parcels, contents }
}

/** The garments of a line scanned into its carton (its contents). */
export const scannedOf = (bench: Bench, lineId: string): number => bench.contents.filter((content) => content.shipmentLineId === lineId).reduce((sum, content) => sum + content.quantity, 0)

export const cartonLinesOf = (bench: Bench): CartonLine[] =>
  bench.lines.map((line) => ({
    id: line.id,
    cellId: line.workOrderSizeId,
    workOrderId: line.workOrderId,
    styleId: line.workOrderSize.workOrder.style.id,
    styleCode: line.workOrderSize.workOrder.style.code,
    colourwayId: line.workOrderSize.colourway.id,
    colourwayCode: line.workOrderSize.colourway.code,
    size: line.size,
    quantity: line.quantity,
    parcelId: line.parcelId,
    scanned: scannedOf(bench, line.id),
    serialIds: line.serials.map((serial) => serial.id),
    serialsInCarton: line.serials.filter((serial) => serial.parcelId !== null && serial.parcelId === line.parcelId).length,
    serialTracked: line.workOrderSize.workOrder.style.garmentTracking === 'SERIAL',
  }))

/**
 * The same lines as the office counts them: a garment that lies in a box is packed. A box the bench has begun to scan keeps the bench's count,
 * until each of its garments is scanned.
 */
export function placedLines(lines: readonly CartonLine[]): CartonLine[] {
  const begun = new Set(lines.flatMap((line) => (line.scanned > 0 && line.parcelId !== null ? [line.parcelId] : [])))
  return lines.map((line) => (line.parcelId === null || begun.has(line.parcelId) ? line : { ...line, scanned: line.quantity, serialsInCarton: line.serialIds.length }))
}

export const cartonParcelsOf = (bench: Bench): CartonParcel[] =>
  bench.parcels.map((parcel) => ({ id: parcel.id, seq: parcel.seq, closed: parcel.cartonNumber !== null, labelled: parcel.trackingNumber !== null || parcel.labelledAt !== null }))

export const numberedOf = (parcel: BenchParcel) => ({ id: parcel.id, seq: parcel.seq, cartonNumber: parcel.cartonNumber, cartonCount: parcel.cartonCount, marksPrinted: parcel.marksPrintedAt !== null, labelCount: parcel.marksCount })

/** What is in a box for its label: the garments placed in it, scanned at the bench or not (a closed box's are all scanned). */
export function labelContentsOf(bench: Bench, parcelId: string): (MarkContent & { readonly lineId: string; readonly salesOrderLineId: string })[] {
  return bench.lines
    .filter((line) => line.parcelId === parcelId)
    .map((line) => {
      const { style, batchNumber } = line.workOrderSize.workOrder
      const { colourway } = line.workOrderSize
      return { lineId: line.id, salesOrderLineId: line.salesOrderLineId, styleCode: style.code, styleName: style.name, colourwayCode: colourway.code, colourwayName: colourway.name, size: line.size, quantity: line.quantity, batchNumber, originCountry: style.originCountry, range: style.sizes }
    })
}

/** Whether a box's label prints now (factory-domain labelPrintable, with what is placed and scanned in it). */
export function labelPrints(bench: Bench, parcel: BenchParcel, asked: { readonly status: string; readonly office: boolean }): boolean {
  const garments = bench.lines.filter((line) => line.parcelId === parcel.id).reduce((sum, line) => sum + line.quantity, 0)
  const scanned = bench.contents.filter((content) => content.parcelId === parcel.id).reduce((sum, content) => sum + content.quantity, 0)
  return labelPrintable({ cartonNumber: parcel.cartonNumber, garments, scanned }, { status: asked.status as ShipmentStatus, office: asked.office })
}

/** The boxes whose label is to be printed: it prints now, and none printed says what the box is now. */
export const labelsDue = (bench: Bench, asked: { readonly status: string; readonly office: boolean }): BenchParcel[] =>
  bench.parcels.filter((parcel) => labelPrints(bench, parcel, asked) && !labelCurrent(numberedOf(parcel), bench.parcels.length))

/**
 * Inside a command that changes something the label of a box WITHOUT a number shows (its contents, its place, the count): a label
 * printed of it in the DRAFT is due again. `parcelIds`: only these boxes (none given: all of the shipment). A numbered box is not
 * touched: its own rules say when it is due. What moves outside the box (the ship-to, the sender, the customer's label) makes the
 * labels of closed boxes due too: ../mark-values/store.ts movedLabelsDue.
 */
export async function draftLabelsDue(tx: CommandTx, where: { readonly shipmentId: string; readonly parcelIds?: readonly (string | null)[] }): Promise<void> {
  const boxes: Prisma.ParcelWhereInput = { shipmentId: where.shipmentId, ...(where.parcelIds ? { id: { in: where.parcelIds.filter((id) => id !== null) } } : {}) }
  await tx.parcel.updateMany({ where: { ...boxes, cartonNumber: null, marksPrintedAt: { not: null } }, data: { marksPrintedAt: null, version: { increment: 1 } } })
}

/**
 * Inside the command that marks the shipment packed: a box with goods that was never closed at the bench (the office packed it) takes
 * its place and the count, so that it is found by its code and printed again like any other. A label printed in the DRAFT and still
 * true (draftLabelsDue clears the others) says the same place and count: it stays good.
 */
export async function numberPackedBoxes(tools: Pick<CommandTools, 'tx'>, shipmentId: string): Promise<string[]> {
  const bench = await readBench(tools.tx, shipmentId)
  const unnumbered = bench.parcels.filter((parcel) => parcel.cartonNumber === null && bench.lines.some((line) => line.parcelId === parcel.id))
  for (const parcel of unnumbered) {
    await tools.tx.parcel.update({ where: { id: parcel.id }, data: { cartonNumber: parcel.seq, cartonCount: bench.parcels.length, version: { increment: 1 } }, select: { id: true } })
  }
  return unnumbered.map((parcel) => parcel.id)
}

/** Inside the command that unpacks it: a box not wholly scanned is open again, so the bench scans into it and the office changes it. Its label, while true, stays good. */
export async function reopenUnscannedBoxes(tools: Pick<CommandTools, 'tx'>, shipmentId: string): Promise<string[]> {
  const bench = await readBench(tools.tx, shipmentId)
  const open = bench.parcels.filter((parcel) => parcel.cartonNumber !== null && bench.lines.some((line) => line.parcelId === parcel.id && scannedOf(bench, line.id) < line.quantity))
  for (const parcel of open) {
    const current = marksCurrent(numberedOf(parcel), bench.parcels.length)
    await tools.tx.parcel.update({ where: { id: parcel.id }, data: { cartonNumber: null, cartonCount: null, ...(current ? {} : { marksPrintedAt: null }), version: { increment: 1 } }, select: { id: true } })
  }
  return open.map((parcel) => parcel.id)
}

/**
 * Inside a command on the DRAFT shipment, after the office moved garments between boxes or changed how many a line has. The scans
 * follow the lines: one of a box its line has left goes (the garment is scanned again where it lies now), and no line keeps more
 * scans than garments. Then each touched box with a number: still wholly scanned, it stays closed and its label is due again; empty
 * or with a garment not scanned, it is open again. One without a number: its label printed in the DRAFT is due. Answers the numbered
 * boxes changed.
 */
export async function settleBoxes(tools: Pick<CommandTools, 'tx'>, shipmentId: string, touched: readonly (string | null)[]): Promise<{ labelsDue: string[]; reopened: string[] }> {
  const { tx } = tools
  const before = await readBench(tx, shipmentId)
  for (const line of before.lines) {
    for (const content of before.contents.filter((entry) => entry.shipmentLineId === line.id)) {
      if (content.parcelId !== line.parcelId) await tx.parcelLine.delete({ where: { id: content.id }, select: { id: true } })
      else if (content.quantity > line.quantity) await tx.parcelLine.update({ where: { id: content.id }, data: { quantity: line.quantity, version: { increment: 1 } }, select: { id: true } })
    }
    for (const serial of line.serials.filter((entry) => entry.parcelId !== null && entry.parcelId !== line.parcelId)) {
      await tx.garmentSerial.update({ where: { id: serial.id }, data: { parcelId: null, packedAt: null, packedById: null, version: { increment: 1 } }, select: { id: true } })
    }
  }
  await draftLabelsDue(tx, { shipmentId, parcelIds: touched })
  const bench = await readBench(tx, shipmentId)
  const changed = { labelsDue: [] as string[], reopened: [] as string[] }
  for (const parcel of bench.parcels.filter((entry) => entry.cartonNumber !== null && touched.includes(entry.id))) {
    const lines = bench.lines.filter((line) => line.parcelId === parcel.id)
    const whole = lines.length > 0 && lines.every((line) => scannedOf(bench, line.id) === line.quantity)
    await tx.parcel.update({ where: { id: parcel.id }, data: { ...(whole ? {} : { cartonNumber: null, cartonCount: null }), marksPrintedAt: null, version: { increment: 1 } }, select: { id: true } })
    changed[whole ? 'labelsDue' : 'reopened'].push(parcel.id)
  }
  await settleBaskets(tx, shipmentId)
  return changed
}

/**
 * After garments left a carton in another way than by their basket's card or label (one of a batch by its SKU, a line moved or shrunk in
 * the office): a carton never lists more garments of a cell in baskets than were scanned into it. The baskets scanned last go first.
 */
export async function settleBaskets(tx: CommandTx, shipmentId: string): Promise<void> {
  const rows = await tx.parcelBasket.findMany({ where: { shipmentId }, select: { id: true, parcelId: true, workOrderSizeId: true, quantity: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })
  if (rows.length === 0) return
  const { lines, contents } = await readBench(tx, shipmentId)
  const cellOf = new Map(lines.map((line) => [line.id, line.workOrderSizeId]))
  const inside = (parcelId: string, cellId: string) => contents.filter((content) => content.parcelId === parcelId && cellOf.get(content.shipmentLineId) === cellId).reduce((sum, content) => sum + content.quantity, 0)
  const listed = new Map<string, number>()
  const keyOf = (row: (typeof rows)[number]) => `${row.parcelId}|${row.workOrderSizeId}`
  for (const row of rows) listed.set(keyOf(row), (listed.get(keyOf(row)) ?? 0) + row.quantity)
  for (const row of rows) {
    const count = listed.get(keyOf(row))!
    if (count <= inside(row.parcelId, row.workOrderSizeId)) continue
    await tx.parcelBasket.delete({ where: { id: row.id }, select: { id: true } })
    listed.set(keyOf(row), count - row.quantity)
  }
}

/** The hold in force on the shipment (the oldest), its reason only (the floor never reads the words). */
export async function holdInForce(db: CommandTx, shipmentId: string): Promise<{ reason: string; placedAt: Date } | null> {
  return db.shipmentHold.findFirst({ where: { shipmentId, releasedAt: null }, select: { reason: true, placedAt: true }, orderBy: [{ placedAt: 'asc' }, { id: 'asc' }] })
}

/**
 * Inside a command on the shipment: the closed cartons whose "n of N" no longer fits (a carton added or removed) take
 * their place and the new count; marks that say another number or another count are to be printed again.
 */
export async function renumberCartons(tools: Pick<CommandTools, 'tx'>, shipmentId: string): Promise<string[]> {
  const parcels = await tools.tx.parcel.findMany({ where: { shipmentId }, select: PARCEL_SELECT, orderBy: { seq: 'asc' } })
  const moves = renumbered(parcels.map(numberedOf))
  for (const move of moves) {
    await tools.tx.parcel.update({ where: { id: move.id }, data: { cartonNumber: move.cartonNumber, cartonCount: move.cartonCount, ...(move.labelStays ? {} : { marksPrintedAt: null }), version: { increment: 1 } }, select: { id: true } })
  }
  return moves.map((move) => move.id)
}

/** The live packaging defaults of a company, each run as positions of its scale's sizes. */
export async function liveDefaults(db: CommandTx, companyId: string): Promise<LiveDefault[]> {
  const rows = await db.packagingDefault.findMany({ where: { companyId, active: true }, select: { id: true, packagingTypeId: true, kind: true, styleId: true, sizeScaleId: true, fromSize: true, toSize: true, garmentsPerCarton: true /* owb-pd-f5 */ }, orderBy: { id: 'asc' } })
  const scales = [...new Set(rows.flatMap((row) => (row.sizeScaleId && row.fromSize ? [row.sizeScaleId] : [])))]
  const sizes = scales.length === 0 ? [] : await db.size.findMany({ where: { scaleId: { in: scales } }, select: { scaleId: true, code: true, seq: true } })
  const seqOf = (scaleId: string | null, code: string | null) => (scaleId && code ? (sizes.find((size) => size.scaleId === scaleId && size.code === code)?.seq ?? null) : null)
  return rows.map((row) => ({ id: row.id, packagingTypeId: row.packagingTypeId, kind: row.kind, styleId: row.styleId, sizeScaleId: row.sizeScaleId, fromSeq: seqOf(row.sizeScaleId, row.fromSize), toSeq: seqOf(row.sizeScaleId, row.toSize), garmentsPerCarton: row.garmentsPerCarton }))
}

/** The default carton type of a line's garments (style and size), or null. */
export async function defaultCartonFor(db: CommandTx, companyId: string, line: BenchLine | undefined, defaults?: LiveDefault[]): Promise<string | null> {
  if (!line) return null
  const style = line.workOrderSize.workOrder.style
  const live = defaults ?? (await liveDefaults(db, companyId))
  const size = await db.size.findFirst({ where: { scaleId: style.sizeScaleId, code: line.size }, select: { seq: true } })
  for (const kind of PARCEL_PACKAGING_KINDS) {
    const found = bestDefault(live, kind, { styleId: style.id, sizeScaleId: style.sizeScaleId, sizeSeq: size?.seq ?? null })
    if (found) return found.packagingTypeId
  }
  return null
}

const decimal = (value: Prisma.Decimal | null, places: number): string | null => (value === null ? null : value.toFixed(places))

/** A carton's contents record (LOG-010): style, colour, size, quantity, batch, serials (with when they were packed). */
export function contentsOf(bench: Bench, parcelId: string) {
  return bench.contents
    .filter((content) => content.parcelId === parcelId)
    .map((content) => contentOf(bench.lines.find((entry) => entry.id === content.shipmentLineId)!, { id: content.id, size: content.size, quantity: content.quantity }, (serial) => serial.parcelId === parcelId))
}

/** What the office put into a box, without the bench: the garments placed in it (its label says the same). */
export function placedIn(bench: Bench, parcelId: string) {
  return bench.lines.filter((line) => line.parcelId === parcelId).map((line) => contentOf(line, { id: line.id, size: line.size, quantity: line.quantity }, (serial) => serial.parcelId === null || serial.parcelId === parcelId))
}

function contentOf(line: BenchLine, own: { readonly id: string; readonly size: string; readonly quantity: number }, here: (serial: BenchLine['serials'][number]) => boolean) {
  const { style, number, batchNumber } = line.workOrderSize.workOrder
  const { colourway } = line.workOrderSize
  return {
    id: own.id,
    shipmentLineId: line.id,
    cellId: line.workOrderSizeId,
    styleId: style.id,
    styleCode: style.code,
    styleName: style.name,
    colourwayId: colourway.id,
    colourwayCode: colourway.code,
    colourwayName: colourway.name,
    size: own.size,
    quantity: own.quantity,
    workOrderNumber: number,
    batchNumber,
    originCountry: style.originCountry,
    serials: line.serials.filter(here).map((serial) => ({ id: serial.id, serial: serial.serial, packedAt: serial.packedAt ? toUtcIso(serial.packedAt) : null })),
  }
}

/**
 * The boxes of the shipment whose label was made as a PDF at some time. No printer, so no print job: only the shipment's history has
 * it, which the floor's database role does not read. Read as the tenant's system, before a command, and only which boxes; the caller
 * has checked that the reader may see this shipment.
 */
export async function pdfPrintedBoxes({ caller, system }: PackCallers, shipmentId: string): Promise<ReadonlySet<string>> {
  const rows = await system(tenantOf(caller.factoryContext!)).withClient((client) => client.auditLog.findMany({ where: { recordType: 'Shipment', recordId: shipmentId, action: 'shipping.marksPdf' }, select: { after: true } }))
  return new Set(rows.flatMap((row) => ((row.after as { cartons?: readonly { parcelId: string }[] } | null)?.cartons ?? []).map((carton) => carton.parcelId)))
}

/**
 * What the bench and the office's Cartons read of a shipment: the size grid (ordered against packed), the cartons with
 * their contents, the open carton, the packaging to choose from (no cost) and the suggested one, the hold in force (its
 * reason), what packing still needs. The bench counts what was scanned; `placed` (the office): what lies in a box, whoever put it there.
 */
export async function benchView(db: CommandTx, shipment: ShipmentHeader, pdfPrinted: ReadonlySet<string>, options: { readonly placed?: boolean } = {}) {
  const bench = await readBench(db, shipment.id)
  const scanned = cartonLinesOf(bench)
  const lines = options.placed ? placedLines(scanned) : scanned
  const parcels = cartonParcelsOf(bench)
  const hold = await holdInForce(db, shipment.id)
  const types = await db.packagingType.findMany({ where: { companyId: shipment.companyId, kind: { in: [...PARCEL_PACKAGING_KINDS] } }, select: TYPE_SELECT, orderBy: [{ name: 'asc' }, { id: 'asc' }] })
  const typeOf = (id: string | null) => (id === null ? null : (types.find((type) => type.id === id) ?? null))
  const open = openCarton(parcels)
  const forSuggestion = open ? bench.lines.find((line) => line.parcelId === open.id) : bench.lines.find((line) => line.quantity > scannedOf(bench, line.id))
  const count = bench.parcels.length
  // marksPrintedAt goes when a label is out of date; its print job stays, and the PDF's audit row (pdfPrinted).
  const jobs = ownLabelJobs(
    await db.printJob.findMany({
      where: { recordType: 'Parcel', recordId: { in: bench.parcels.map((parcel) => parcel.id) }, labelKind: 'CARTON' },
      select: { id: true, recordId: true, printerId: true, status: true, createdAt: true, scanId: true, labelKind: true, lastError: true, sentAt: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    }),
    shipment.number,
  )
  const now = serverClock.now().getTime()
  // A label that came out, or may: not one that failed or was taken back in time.
  const goodJobs = (parcel: BenchParcel) => jobs.filter((job) => job.recordId === parcel.id && (job.status !== 'FAILED' || mayComeOut(job)))
  // The job that prints the label that is good now: made with it or after it (a reprint). A PDF has none.
  const jobOf = (parcel: BenchParcel) => {
    const job = parcel.marksPrintedAt === null ? undefined : jobs.find((entry) => entry.recordId === parcel.id && entry.createdAt >= parcel.marksPrintedAt!)
    return job ? { id: job.id, status: job.status, ageMs: Math.max(0, now - job.createdAt.getTime()) } : null
  }
  const twoMayCome = await olderLabelsOf(db, bench.parcels, jobs, now)
  const nameOf = (line: CartonLine) => bench.lines.find((entry) => entry.id === line.id)!
  return {
    shipment: { id: shipment.id, number: shipment.number, status: shipment.status, version: shipment.version, companyId: shipment.companyId, siteId: shipment.siteId },
    hold: hold ? { reason: hold.reason, placedAt: toUtcIso(hold.placedAt) } : null,
    grid: sizeGrid(lines).map((row) => {
      const first = nameOf(lines.find((line) => line.styleId === row.styleId && line.colourwayId === row.colourwayId)!)
      const style = first.workOrderSize.workOrder.style
      const batches = [...new Set(bench.lines.filter((line) => line.workOrderSize.workOrder.style.id === row.styleId && line.workOrderSize.colourway.id === row.colourwayId).flatMap((line) => (line.workOrderSize.workOrder.batchNumber ? [line.workOrderSize.workOrder.batchNumber] : [])))]
      return { ...row, sizes: row.sizes.map((size) => ({ ...size, cellIds: [...size.cellIds] })), styleCode: style.code, styleName: style.name, colourwayCode: first.workOrderSize.colourway.code, colourwayName: first.workOrderSize.colourway.name, batchNumbers: batches }
    }),
    cartons: bench.parcels.map((parcel) => {
      const type = typeOf(parcel.packagingTypeId)
      const scans = contentsOf(bench, parcel.id)
      const contents = options.placed && scans.length === 0 ? placedIn(bench, parcel.id) : scans
      const gross = decimal(parcel.grossWeightKg, 4)
      return {
        id: parcel.id,
        version: parcel.version,
        seq: parcel.seq,
        closed: parcel.cartonNumber !== null,
        cartonNumber: parcel.cartonNumber,
        cartonCount: parcel.cartonCount,
        marksPrintedAt: parcel.marksPrintedAt ? toUtcIso(parcel.marksPrintedAt) : null,
        marksCurrent: marksCurrent(numberedOf(parcel), count),
        marksPrintedBefore: parcel.marksPrintedAt !== null || goodJobs(parcel).length > 0 || pdfPrinted.has(parcel.id),
        marksJob: jobOf(parcel),
        oldLabelMayCome: parcel.marksPrintedAt === null ? goodJobs(parcel).slice(0, 1).some(mayComeOut) : twoMayCome.has(parcel.id),
        oldLabelFirst: twoMayCome.get(parcel.id) === 'FIRST',
        labelled: parcel.trackingNumber !== null || parcel.labelledAt !== null,
        packagingType: type ? { id: type.id, name: type.name, kind: type.kind } : null,
        grossWeightKg: gross,
        netWeightKg: netWeightKg(gross, decimal(type?.tareKg ?? null, 4)),
        lengthCm: decimal(parcel.lengthCm, 2),
        widthCm: decimal(parcel.widthCm, 2),
        heightCm: decimal(parcel.heightCm, 2),
        garments: contents.reduce((sum, content) => sum + content.quantity, 0),
        contents,
      }
    }),
    allReleased: await allReleased(db, bench.lines.map((line) => line.workOrderSizeId)),
    openCartonId: open?.id ?? null,
    packagingTypes: types
      .filter((type) => type.active)
      .map((type) => ({
        id: type.id,
        name: type.name,
        kind: type.kind,
        innerLengthCm: decimal(type.innerLengthCm, 2),
        innerWidthCm: decimal(type.innerWidthCm, 2),
        innerHeightCm: decimal(type.innerHeightCm, 2),
        tareKg: decimal(type.tareKg, 4),
        maxWeightKg: decimal(type.maxWeightKg, 4),
        palletKind: type.palletKind,
      })),
    suggestedPackagingTypeId: await defaultCartonFor(db, shipment.companyId, forSuggestion),
    problems: benchProblems(
      lines,
      bench.parcels.map((parcel) => ({ ...numberedOf(parcel), hasContents: bench.contents.some((content) => content.parcelId === parcel.id) })),
      shipment.status,
    ),
  }
}

/** How long an older label is said to be on its way: a relay that never answers must not say it for ever. */
const OLDER_LABEL_MS = 24 * 60 * 60 * 1000

/**
 * The boxes whose good label is made while an older one is at the printer with no answer, and says something else (another weight). `FIRST`: both
 * are at ONE printer, so the old one comes out first and the last one is right. `APART`: the good one did not print, is a PDF or is at another
 * printer. Then its turn says nothing: the old one is thrown away.
 */
async function olderLabelsOf(db: CommandTx, parcels: readonly BenchParcel[], jobs: readonly { readonly id: string; readonly recordId: string; readonly printerId: string; readonly status: string; readonly lastError: string | null; readonly sentAt: Date | null; readonly createdAt: Date }[], now: number): Promise<ReadonlyMap<string, 'FIRST' | 'APART'>> {
  const pairs = parcels.flatMap((parcel) => {
    if (parcel.marksPrintedAt === null) return []
    const own = jobs.filter((job) => job.recordId === parcel.id)
    const older = own.filter((job) => job.createdAt < parcel.marksPrintedAt! && mayComeOut(job) && now - job.sentAt!.getTime() < OLDER_LABEL_MS)
    return older.length === 0 ? [] : [{ parcelId: parcel.id, good: own.find((job) => job.createdAt >= parcel.marksPrintedAt!) ?? null, older }]
  })
  if (pairs.length === 0) return new Map()
  const ids = pairs.flatMap((pair) => [...pair.older, ...(pair.good ? [pair.good] : [])].map((job) => job.id))
  const printed = new Map((await db.printJob.findMany({ where: { id: { in: ids } }, select: { id: true, zpl: true } })).map((job) => [job.id, job.zpl]))
  const first = ({ good, older }: (typeof pairs)[number]) => good !== null && good.status !== 'FAILED' && older.every((job) => job.printerId === good.printerId)
  return new Map(pairs.filter(({ good, older }) => good === null || older.some((job) => printed.get(job.id) !== printed.get(good.id))).map((pair) => [pair.parcelId, first(pair) ? 'FIRST' : 'APART']))
}

export type BenchView = Awaited<ReturnType<typeof benchView>>
