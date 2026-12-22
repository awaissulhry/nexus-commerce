import type { Prisma } from '@nexus/factory-db'
import { PRINT_LABELS } from '@nexus/factory-domain/auth/permissions/catalogue'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { ConflictError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { labelsOwed, owedAmong, owedWhere } from '@nexus/factory-domain/production/serials/owed'
import { PRODUCTION_SERIALS } from '@nexus/factory-domain/production/serials/permissions'
import type { GarmentTracking } from '@nexus/factory-domain/production/serials/rules'
import { PRODUCTION_SCAN } from '@nexus/factory-domain/production/scans/permissions'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import { QUALITY_GARMENTS_RELEASE, QUALITY_INSPECTIONS_VIEW } from '@nexus/factory-domain/quality/final/permissions'
import type { LabelWait } from '@nexus/factory-domain/quality/release/basket'
import { SHIPPING_PACK, SHIPPING_VIEW } from '@nexus/factory-domain/shipping/permissions'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { labelPrintGate } from '../../compliance/gates/at-steps'
import { derivedId } from '../../inventory/unplanned/store'
import { finalWorkOrder, inspectorOf, mayOn } from '../../quality/final/access'
import { releasedPerCell } from '../../quality/final/store'
import { reachesWorkOrder } from '../work-orders/scope'
import { scanWorkOrderLock } from '../scans/store'
import { asTenantSystem, languagesOf, pressPrinter } from './facts'
import { CELL_JOBS, FAILED_JOB, labelledPerCell, recordLabelLog } from './label-log'
import { gatedLabel, namedBy, printInCommand, printLines, reprintSerial } from './labels'
import { labelStopOf, labelWhyOf } from './stop'
import { lockLabelCells, readCells, readHeader, type LabelHeader, type Reader } from './store'

/**
 * Labels still to print (factory-domain production/serials/owed): the garments that were released before their label was on them, or whose
 * label the printer did not print. ONE read for every page: the check of a basket, the order, packing, the shipment.
 *
 *   const { total } = await labelsOwedOn(db, { shipmentId })       the line another module calls before garments go on (`db`: the tenant's view)
 *
 * What a person does about it: the labels are printed now (printOwed), or they have one from elsewhere, with a reason (sayElsewhere, by who
 * may release; takeBackElsewhere undoes it). A garment with its own serial has no label from elsewhere: its label is printed again.
 */
export interface OwedOn {
  readonly orderId?: string | undefined
  readonly workOrderId?: string | undefined
  readonly shipmentId?: string | undefined
  readonly bundleId?: string | undefined
}

/** The label of these garments comes from elsewhere: who said so when, and how many. */
export interface FromElsewhere {
  readonly id: string
  readonly quantity: number
  readonly reason: string
  readonly at: string
}

export interface OwedLine {
  readonly workOrder: { readonly id: string; readonly number: string; readonly status: string; readonly companyId: string; readonly siteId: string; readonly partyId: string | null }
  readonly style: { readonly id: string; readonly code: string; readonly name: string }
  readonly workOrderSizeId: string
  readonly colourway: { readonly code: string; readonly name: string }
  readonly size: string
  readonly tracking: GarmentTracking
  /** The garments asked about that have no label: the shipment's, the basket's, the order's (those still in the house). */
  readonly owed: number
  /** Garments of the cell that left without one. */
  readonly left: number
  /** The printer did not print a label it was sent. */
  readonly printerFailed: boolean
  readonly serials: readonly { readonly id: string; readonly serial: string }[]
  readonly elsewhere: readonly FromElsewhere[]
}

/** The note of a release that says "the label is on the garment already"; the note that takes one back: each once, found by its cause. */
export const noteOfRelease = (releaseId: string): string => derivedId(`label-elsewhere|${releaseId}`)
const takenBackId = (noteId: string): string => derivedId(`label-elsewhere-back|${noteId}`)

const GONE = ['SHIPPED', 'DELIVERED', 'RETURNED'] as const
/** A work order whose garments a page without a subject lists: it is made, or its garments wait in the house. */
const OPEN_WORK = ['RELEASED', 'IN_PROGRESS', 'COMPLETED'] as const

/** The cells asked about, and how many garments of each (null: all that are released). */
async function askedCells(db: Reader, on: OwedOn, companyId: string | null): Promise<Map<string, number | null>> {
  if (on.shipmentId) {
    const lines = await db.shipmentLine.groupBy({ by: ['workOrderSizeId'], where: { shipmentId: on.shipmentId }, _sum: { quantity: true } })
    return new Map(lines.map((line) => [line.workOrderSizeId, line._sum.quantity ?? 0]))
  }
  if (on.bundleId) {
    const bundle = await db.bundle.findUnique({ where: { id: on.bundleId }, select: { workOrderSizeId: true } })
    if (!bundle) return new Map()
    const releases = await db.qualityRelease.findMany({ where: { bundleId: on.bundleId }, select: { quantity: true, reversals: { select: { quantity: true } } } })
    return new Map([[bundle.workOrderSizeId, releases.reduce((sum, row) => sum + row.quantity - row.reversals.reduce((back, entry) => back + entry.quantity, 0), 0)]])
  }
  if (on.workOrderId || on.orderId) {
    const cells = await db.workOrderSize.findMany({ where: on.workOrderId ? { workOrderId: on.workOrderId } : { salesOrderLine: { orderId: on.orderId! } }, select: { id: true } })
    return new Map(cells.map((cell) => [cell.id, null]))
  }
  const released = await db.qualityRelease.groupBy({ by: ['workOrderSizeId'], where: { ...(companyId ? { companyId } : {}), workOrderSize: { workOrder: { status: { in: [...OPEN_WORK] } } } } })
  return new Map(released.map((row) => [row.workOrderSizeId, null]))
}

/** The serials whose newest label did not come out of the printer: SERIAL garments that are released or have left. */
async function serialsWithout(db: Reader, cellIds: readonly string[], where: Prisma.GarmentSerialWhereInput) {
  const failed = await db.printJob.findMany({ where: { recordType: 'GarmentSerial', labelKind: CELL_JOBS.labelKind, ...FAILED_JOB }, select: { recordId: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 2000 })
  const noted = await db.garmentLabelPrint.findMany({ where: { workOrderSizeId: { in: [...cellIds] }, tracking: 'SERIAL', kind: 'MISSING' }, select: { serialIds: true, createdAt: true } })
  const since = new Map<string, number>()
  for (const [id, at] of [...failed.map((job) => [job.recordId, job.createdAt.getTime()] as const), ...noted.flatMap((note) => (note.serialIds ?? []).map((id) => [id, note.createdAt.getTime()] as const))]) since.set(id, Math.max(since.get(id) ?? 0, at))
  if (since.size === 0) return []
  const serials = await db.garmentSerial.findMany({ where: { AND: [{ id: { in: [...since.keys()] }, workOrderSizeId: { in: [...cellIds] }, status: { in: ['RELEASED', 'SHIPPED'] } }, where] }, select: { id: true, serial: true, status: true, workOrderSizeId: true }, orderBy: { serial: 'asc' } })
  const later = await db.printJob.findMany({ where: { recordType: 'GarmentSerial', labelKind: CELL_JOBS.labelKind, recordId: { in: serials.map((serial) => serial.id) }, status: { not: 'FAILED' } }, select: { recordId: true, createdAt: true } })
  return serials.filter((serial) => !later.some((job) => job.recordId === serial.id && job.createdAt.getTime() > since.get(serial.id)!))
}

/** The labels still to print of what is asked, and those that come from elsewhere. `db` reads the tenant (a floor role reads no shipment). */
export async function labelsOwedOn(db: Reader, on: OwedOn, companyId: string | null = null): Promise<{ readonly total: number; readonly lines: OwedLine[] }> {
  const asked = await askedCells(db, on, companyId)
  const cellIds = [...asked.keys()]
  if (cellIds.length === 0) return { total: 0, lines: [] }
  const cells = await db.workOrderSize.findMany({
    where: { id: { in: cellIds } },
    select: { id: true, size: true, colourway: { select: { code: true, name: true } }, workOrder: { select: { id: true, number: true, status: true, companyId: true, siteId: true, partyId: true, style: { select: { id: true, code: true, name: true, garmentTracking: true } } } } },
  })
  const batch = cells.filter((cell) => cell.workOrder.style.garmentTracking === 'BATCH').map((cell) => cell.id)
  const counts = await releasedPerCell(db, batch)
  const labelled = await labelledPerCell(db, batch)
  const gone = await db.shipmentLine.groupBy({ by: ['workOrderSizeId'], where: { workOrderSizeId: { in: batch }, shipment: { status: { in: [...GONE] } } }, _sum: { quantity: true } })
  const failed = await db.printJob.findMany({ where: { ...CELL_JOBS, ...FAILED_JOB, recordId: { in: batch } }, select: { recordId: true }, distinct: ['recordId'] })
  const notes = await db.garmentLabelPrint.findMany({ where: { workOrderSizeId: { in: batch }, kind: { in: ['ELSEWHERE', 'MISSING'] } }, select: { id: true, kind: true, workOrderSizeId: true, quantity: true, reason: true, createdAt: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const backs = new Set(notes.filter((note) => note.kind === 'MISSING').map((note) => note.id))
  const others = cells.filter((cell) => cell.workOrder.style.garmentTracking === 'SERIAL').map((cell) => cell.id)
  const without = others.length === 0 ? [] : await serialsWithout(db, others, on.shipmentId ? { shipmentLine: { shipmentId: on.shipmentId } } : on.bundleId ? { bundleId: on.bundleId } : {})

  const lines = cells.map((cell): OwedLine => {
    const { style, ...workOrder } = cell.workOrder
    const garments = asked.get(cell.id) ?? null
    const base = { workOrder, style: { id: style.id, code: style.code, name: style.name }, workOrderSizeId: cell.id, colourway: cell.colourway, size: cell.size, tracking: style.garmentTracking as GarmentTracking }
    if (style.garmentTracking === 'SERIAL') {
      const own = without.filter((serial) => serial.workOrderSizeId === cell.id)
      const here = own.filter((serial) => serial.status !== 'SHIPPED' || on.shipmentId)
      return { ...base, owed: here.length, left: own.filter((serial) => serial.status === 'SHIPPED').length, printerFailed: own.length > 0, serials: here.map(({ id, serial }) => ({ id, serial })), elsewhere: [] }
    }
    const count = counts.get(cell.id) ?? { released: 0, reversed: 0 }
    const released = count.released - count.reversed
    const has = labelled.get(cell.id) ?? 0
    const where = owedWhere({ released, labelled: has, left: gone.find((row) => row.workOrderSizeId === cell.id)?._sum.quantity ?? 0 })
    return {
      ...base,
      // One shipment, one basket: also what has left already is said of it.
      owed: on.shipmentId ? owedAmong(labelsOwed(released, has), garments ?? 0) : garments === null ? where.here : owedAmong(where.here, garments),
      left: where.left,
      printerFailed: failed.some((job) => job.recordId === cell.id),
      serials: [],
      elsewhere: notes.filter((note) => note.kind === 'ELSEWHERE' && note.workOrderSizeId === cell.id && !backs.has(takenBackId(note.id))).map((note) => ({ id: note.id, quantity: note.quantity, reason: note.reason ?? '', at: toUtcIso(note.createdAt) })),
    }
  })
  const open = lines.filter((line) => line.owed > 0 || line.left > 0 || line.elsewhere.length > 0).sort((a, b) => a.workOrder.number.localeCompare(b.workOrder.number, undefined, { numeric: true }) || a.colourway.code.localeCompare(b.colourway.code) || a.size.localeCompare(b.size, undefined, { numeric: true }))
  return { total: open.reduce((sum, line) => sum + line.owed, 0), lines: open }
}

// ---- the read of a page --------------------------------------------------------------------------------------------------------------

/** Any of these over the work order shows its labels still to print: who checks, prints, packs, ships or follows it, and who works on it on the floor. */
const READS: readonly Permission[] = [QUALITY_GARMENTS_RELEASE, QUALITY_INSPECTIONS_VIEW, PRODUCTION_SERIALS, PRODUCTION_SCAN, SHIPPING_PACK, SHIPPING_VIEW, WORKORDERS_VIEW]
/** Who prints the labels of this work order, or releases its garments, and prints labels at its site. */
const mayPrint = (context: ReturnType<typeof inspectorOf>, workOrder: OwedLine['workOrder']): boolean =>
  mayOn(context, PRINT_LABELS, { companyId: workOrder.companyId, siteId: workOrder.siteId }) && (mayOn(context, QUALITY_GARMENTS_RELEASE, workOrder) || mayOn(context, PRODUCTION_SERIALS, workOrder))

const LATELY_MS = 24 * 3_600_000

/** GET /production/serials/owed. Without a subject: the company's (or the device's site's), and what was said to come from elsewhere today. */
export async function readLabelsOwed(caller: CommandCaller, on: OwedOn & { readonly companyId?: string | undefined }, now: Date) {
  const context = inspectorOf(caller)
  const subjects = [on.orderId, on.workOrderId, on.shipmentId, on.bundleId].filter(Boolean)
  if (subjects.length > 1) throw new ValidationError('Ask about one thing.', [{ path: 'querystring', message: 'One of orderId, workOrderId, shipmentId, bundleId.' }])
  const { lines } = await asTenantSystem(caller).withClient((db: Reader) => labelsOwedOn(db, on, on.companyId ?? null))
  const seen = lines.filter(({ workOrder }) => (context.audience === 'office' || context.siteId === workOrder.siteId) && READS.some((permission) => reachesWorkOrder(actorOf(context), permission, workOrder)))
  const shown = subjects.length > 0 ? seen : seen.map((line) => ({ ...line, left: 0, elsewhere: line.elsewhere.filter((note) => Date.parse(note.at) > now.getTime() - LATELY_MS) })).filter((line) => line.owed > 0 || line.elsewhere.length > 0)
  return {
    total: shown.reduce((sum, line) => sum + line.owed, 0),
    lines: shown.map(({ workOrder, ...line }) => ({
      ...line,
      elsewhere: [...line.elsewhere],
      serials: [...line.serials],
      workOrder: { id: workOrder.id, number: workOrder.number },
      may: { print: mayPrint(context, workOrder) && workOrder.status !== 'CLOSED', elsewhere: line.tracking === 'BATCH' && mayOn(context, QUALITY_GARMENTS_RELEASE, workOrder) },
    })),
  }
}

// ---- print now ------------------------------------------------------------------------------------------------------------------------

export interface OwedWait {
  readonly workOrderSizeId: string
  readonly label: LabelWait
  readonly labelWhy: ReturnType<typeof labelWhyOf>
}

/** The reason of a serial's label printed again because the printer did not print it (the log's own words). */
const PRINTER_DID_NOT = 'The printer did not print it.'

/** The labels a work order's garments are owed, printed now: every cell that prints, and for the others why not. */
export async function printOwed(caller: CommandCaller, body: { readonly workOrderId: string; readonly workOrderSizeId?: string | undefined; readonly printerId?: string | undefined }, idempotencyKey?: string) {
  const header = await caller.withClient((db: Reader) => readHeader(db, body.workOrderId))
  if (!header || !mayPrint(inspectorOf(caller), { ...header, partyId: header.partyId })) throw new NotFoundError('Work order not found.')
  const { lines } = await asTenantSystem(caller).withClient((db: Reader) => labelsOwedOn(db, { workOrderId: header.id }))
  const owed = lines.filter((line) => line.owed > 0 && (body.workOrderSizeId === undefined || line.workOrderSizeId === body.workOrderSizeId))
  const printer = await pressPrinter(caller, header, body.printerId)
  const languages = await languagesOf(caller, await caller.withClient((client) => readCells(client, header.id)))
  const gate = await labelPrintGate(caller, gatedLabel(header), owed.map((line) => line.workOrderSizeId))
  const waits: OwedWait[] = []
  const ready: OwedLine[] = []
  for (const line of owed) {
    const stop = await labelStopOf(caller, header, { cellId: line.workOrderSizeId, tracking: line.tracking, printer: printer.refusal, languages, gate, certificateSaid: false })
    if (stop) waits.push({ workOrderSizeId: line.workOrderSizeId, label: stop.wait, labelWhy: labelWhyOf(stop.refusal.why) })
    else ready.push(line)
  }
  let printed = 0
  let problem = false
  if (printer.printer && ready.some((line) => line.tracking === 'BATCH')) {
    const { result } = await command(caller, { name: 'production.printLabelsOwed', idempotencyKey, input: { ...body } }, async (tools) => {
      await lockCells(tools, header, ready.map((line) => line.workOrderSizeId))
      // Counted again behind the lock: two people who press at once print one set.
      const cells = await owedNow(tools.tx, ready.map((line) => line.workOrderSizeId))
      if (cells.length === 0) return { printed: [] }
      return printInCommand(tools, header.id, { cells, printerId: printer.printer.id }, languages, gate, { bundleId: null })
    })
    const jobs = await printLines(caller, header, printer.printer, result.printed)
    printed += jobs.filter((line) => line.problem === null).reduce((sum, line) => sum + line.count, 0)
    problem ||= jobs.some((line) => line.problem !== null)
  }
  for (const serial of ready.flatMap((line) => line.serials)) {
    const { reprinted } = await reprintSerial(caller, serial.id, { reason: PRINTER_DID_NOT, ...(printer.printer ? { printerId: printer.printer.id } : {}) }, idempotencyKey ? `${idempotencyKey}.${serial.id}` : undefined, { checked: true })
    if (reprinted.problem === null) printed += 1
    else problem = true
  }
  return { printed, problem, waits }
}

async function lockCells(tools: CommandTools, header: LabelHeader, cellIds: readonly string[]): Promise<void> {
  const tenantId = (tools.context as { tenantId: string }).tenantId
  await scanWorkOrderLock(tools.tx, tenantId, header.id)
  await lockLabelCells(tools.tx, tenantId, header.siteId, cellIds)
}

/** Of BATCH cells, the labels they are owed at this moment. */
async function owedNow(db: Reader, cellIds: readonly string[]): Promise<{ workOrderSizeId: string; count: number }[]> {
  const counts = await releasedPerCell(db, cellIds)
  const labelled = await labelledPerCell(db, cellIds)
  return cellIds.flatMap((id) => {
    const count = labelsOwed((counts.get(id)?.released ?? 0) - (counts.get(id)?.reversed ?? 0), labelled.get(id) ?? 0)
    return count > 0 ? [{ workOrderSizeId: id, count }] : []
  })
}

// ---- from elsewhere -------------------------------------------------------------------------------------------------------------------

/** One note in the label log, inside the caller's command (the cell's labels locked): garments with a label from elsewhere, or labels on no garment. */
export async function recordLabelNote(tools: CommandTools, header: LabelHeader, note: { readonly id: string; readonly kind: 'ELSEWHERE' | 'MISSING'; readonly cellId: string; readonly quantity: number; readonly reason: string; readonly tracking?: GarmentTracking; readonly serialIds?: readonly string[] }): Promise<void> {
  await recordLabelLog(tools, {
    id: note.id,
    kind: note.kind,
    tracking: note.tracking ?? 'BATCH',
    companyId: header.companyId,
    siteId: header.siteId,
    workOrderId: header.id,
    cellId: note.cellId,
    quantity: note.quantity,
    batchNumber: header.batchNumber!,
    serialIds: note.serialIds ?? [],
    printerId: null,
    deviceId: tools.context.audience === 'floor' ? tools.context.deviceId : null,
    createdById: await namedBy(tools, header.siteId),
    reason: note.reason,
  })
}

/** "They have one from elsewhere", with the reason: by who may release the garments, signed as a release is. */
export async function sayElsewhere(caller: CommandCaller, body: { readonly workOrderSizeId: string; readonly quantity?: number | undefined; readonly reason: string }, options: { readonly sign: () => void | Promise<void>; readonly idempotencyKey?: string | undefined }) {
  const cell = isUuid(body.workOrderSizeId) ? await caller.withClient((db: Reader) => db.workOrderSize.findUnique({ where: { id: body.workOrderSizeId }, select: { id: true, workOrderId: true } })) : null
  if (!cell) throw new NotFoundError('Work order not found.')
  const header = await finalWorkOrder(caller, cell.workOrderId, QUALITY_GARMENTS_RELEASE)
  const [now] = await caller.withClient((db: Reader) => owedNow(db, [cell.id]))
  if (!now || (body.quantity ?? 1) > now.count) throw nothingOwed(now?.count ?? 0)
  await options.sign()
  const { result } = await command(caller, { name: 'production.labelFromElsewhere', idempotencyKey: options.idempotencyKey, input: { ...body } }, async (tools) => {
    await lockCells(tools, header, [cell.id])
    const [stands] = await owedNow(tools.tx, [cell.id])
    const quantity = body.quantity ?? stands?.count ?? 0
    if (!stands || quantity > stands.count) throw nothingOwed(stands?.count ?? 0)
    const id = newId()
    await recordLabelNote(tools, header, { id, kind: 'ELSEWHERE', cellId: cell.id, quantity, reason: body.reason.trim() })
    return { id, quantity }
  })
  return result
}
const nothingOwed = (count: number): ConflictError => new ConflictError(count === 0 ? 'Every garment of this size has its label.' : `${count} garment(s) of this size have no label: say it of ${count} at most.`)

/** The undo of "from elsewhere": the garments are owed their label again. Nothing is asked: it only makes the rule hold again. */
export async function takeBackElsewhere(caller: CommandCaller, noteId: string, idempotencyKey?: string) {
  const note = isUuid(noteId) ? await caller.withClient((db: Reader) => db.garmentLabelPrint.findFirst({ where: { id: noteId, kind: 'ELSEWHERE' }, select: { workOrderId: true, workOrderSizeId: true, quantity: true } })) : null
  if (!note) throw new NotFoundError('There is no such note.')
  const header = await finalWorkOrder(caller, note.workOrderId, QUALITY_GARMENTS_RELEASE, 'There is no such note.')
  const { result } = await command(caller, { name: 'production.labelFromElsewhereUndo', idempotencyKey, input: { noteId } }, async (tools) => {
    await lockCells(tools, header, [note.workOrderSizeId])
    await takeBackInCommand(tools, header, { id: noteId, cellId: note.workOrderSizeId, quantity: note.quantity })
    return { quantity: note.quantity }
  })
  return result
}

/** Takes a note back once; a note that was taken back already stays so. */
export async function takeBackInCommand(tools: CommandTools, header: LabelHeader, note: { readonly id: string; readonly cellId: string; readonly quantity: number }): Promise<void> {
  const id = takenBackId(note.id)
  if (await tools.tx.garmentLabelPrint.findUnique({ where: { id }, select: { id: true } })) return
  await recordLabelNote(tools, header, { id, kind: 'MISSING', cellId: note.cellId, quantity: note.quantity, reason: 'Taken back: it has no label from elsewhere.' })
}
