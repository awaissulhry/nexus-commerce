import type { Prisma } from '@nexus/factory-db'
import { PRINT_LABELS } from '@nexus/factory-domain/auth/permissions/catalogue'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { ConflictError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { labelledOf, labelsOwed, leftBare, notesTakenBack, openFailures, owedAmong, owedWhere, type At } from '@nexus/factory-domain/production/serials/owed'
import { PRODUCTION_SERIALS } from '@nexus/factory-domain/production/serials/permissions'
import { MAX_BATCH_LABELS, type GarmentTracking } from '@nexus/factory-domain/production/serials/rules'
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
import { reachesWorkOrder } from '../work-orders/scope'
import { scanWorkOrderLock } from '../scans/store'
import { asTenantSystem, languagesOf, pressPrinter } from './facts'
import { CELL_JOBS, countedFrom, FAILED_JOB, labelTallies, recordLabelLog } from './label-log'
import { gatedLabel, namedBy, printInCommand, printLines, reprintSerial, type PrintedLine } from './labels'
import { labelStopOf, labelWhyOf } from './stop'
import { lockLabelCells, readCells, readHeader, readStyle, type LabelHeader, type Reader } from './store'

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
  /** Garments of the cell without one, here or gone: "from elsewhere" is said of these at most. */
  readonly unlabelled: number
  /** The printer did not print a label it was sent. */
  readonly printerFailed: boolean
  readonly serials: readonly { readonly id: string; readonly serial: string }[]
  readonly elsewhere: readonly FromElsewhere[]
}

/** The note of a release that says "the label is on the garment already"; what takes a note back, or goes with garments taken back: each once, found by its cause. */
export const noteOfRelease = (releaseId: string): string => derivedId(`label-elsewhere|${releaseId}`)
const takenBackId = (noteId: string): string => derivedId(`label-elsewhere-back|${noteId}`)
const wentWithId = (reversalId: string, noteId: string): string => derivedId(`label-elsewhere-reversal|${reversalId}|${noteId}`)

/** A shipment whose garments are not in the house: brought back by the carrier and received, they are here again (as shipping/cells counts them). */
const GONE = { status: { in: ['SHIPPED', 'DELIVERED', 'RETURNED'] }, NOT: { status: 'RETURNED', carrierReturnReceivedAt: { not: null } } } satisfies Prisma.ShipmentWhereInput

/** What has left the house of each cell, each time with its moment. */
async function goneOf(db: Reader, cellIds: readonly string[]): Promise<Map<string, At[]>> {
  const rows = await db.shipmentLine.findMany({ where: { workOrderSizeId: { in: [...cellIds] }, shipment: GONE }, select: { workOrderSizeId: true, quantity: true, createdAt: true, shipment: { select: { shippedAt: true } } } })
  const out = new Map<string, At[]>()
  for (const row of rows) out.set(row.workOrderSizeId, [...(out.get(row.workOrderSizeId) ?? []), { at: (row.shipment.shippedAt ?? row.createdAt).getTime(), quantity: row.quantity }])
  return out
}

/** Of BATCH cells: the garments released, labelled and without a label, here and gone (factory-domain owedWhere). */
async function standOf(db: Reader, cellIds: readonly string[], gone: ReadonlyMap<string, readonly At[]>) {
  const ids = [...cellIds]
  const tallies = await labelTallies(db, ids)
  const releases = await db.qualityRelease.findMany({ where: { workOrderSizeId: { in: ids } }, select: { workOrderSizeId: true, quantity: true, releasedAt: true } })
  const reversals = await db.qualityReleaseReversal.findMany({ where: { workOrderSizeId: { in: ids } }, select: { workOrderSizeId: true, quantity: true, reversedAt: true } })
  return new Map(
    ids.map((id) => {
      const tally = tallies.get(id)!
      const released: At[] = [...releases.filter((row) => row.workOrderSizeId === id).map((row) => ({ at: row.releasedAt.getTime(), quantity: row.quantity })), ...reversals.filter((row) => row.workOrderSizeId === id).map((row) => ({ at: row.reversedAt.getTime(), quantity: -row.quantity }))]
      const left = gone.get(id) ?? []
      const sum = (events: readonly At[]) => events.reduce((total, event) => total + event.quantity, 0)
      const net = sum(released)
      const labelled = labelledOf(tally)
      return [id, { ...owedWhere({ released: net, labelled, gone: sum(left), leftBare: leftBare({ tally, released, left }) }), unlabelled: labelsOwed(net, labelled), printerFailed: openFailures(tally).length > 0 }]
    }),
  )
}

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
  // The company's: every size with garments in the house that were released since labels are counted here, also of a work order that was closed.
  const cells = await db.$queryRaw<{ id: string }[]>`
    SELECT c."id"::text AS id
      FROM "WorkOrderSize" c
      JOIN "WorkOrder" w ON w."id" = c."workOrderId"
      JOIN "QualityRelease" r ON r."workOrderSizeId" = c."id"
     WHERE w."status"::text IN ('RELEASED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED')
       AND (${companyId}::uuid IS NULL OR r."companyId" = ${companyId}::uuid)
     GROUP BY c."id"
    HAVING bool_or(c."labelsCountedFrom" IS NULL OR r."releasedAt" >= c."labelsCountedFrom")
       AND sum(r."quantity")
         - coalesce((SELECT sum(v."quantity") FROM "QualityReleaseReversal" v WHERE v."workOrderSizeId" = c."id"), 0)
         - coalesce((SELECT sum(l."quantity") FROM "ShipmentLine" l JOIN "Shipment" s ON s."id" = l."shipmentId" WHERE l."workOrderSizeId" = c."id" AND s."status"::text IN ('SHIPPED', 'DELIVERED', 'RETURNED') AND NOT (s."status"::text = 'RETURNED' AND s."carrierReturnReceivedAt" IS NOT NULL)), 0) > 0`
  return new Map(cells.map((cell) => [cell.id, null]))
}

/** The serials whose newest label did not come out of the printer: SERIAL garments that are released or have left. */
async function serialsWithout(db: Reader, cellIds: readonly string[], counted: ReadonlyMap<string, Date>, where: Prisma.GarmentSerialWhereInput) {
  const failed = await db.printJob.findMany({ where: { recordType: 'GarmentSerial', labelKind: CELL_JOBS.labelKind, ...FAILED_JOB }, select: { recordId: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 2000 })
  const noted = await db.garmentLabelPrint.findMany({ where: { workOrderSizeId: { in: [...cellIds] }, tracking: 'SERIAL', kind: 'MISSING' }, select: { serialIds: true, createdAt: true } })
  const since = new Map<string, number>()
  for (const [id, at] of [...failed.map((job) => [job.recordId, job.createdAt.getTime()] as const), ...noted.flatMap((note) => (note.serialIds ?? []).map((id) => [id, note.createdAt.getTime()] as const))]) since.set(id, Math.max(since.get(id) ?? 0, at))
  if (since.size === 0) return []
  const serials = await db.garmentSerial.findMany({ where: { AND: [{ id: { in: [...since.keys()] }, workOrderSizeId: { in: [...cellIds] }, status: { in: ['RELEASED', 'SHIPPED'] } }, where] }, select: { id: true, serial: true, status: true, workOrderSizeId: true }, orderBy: { serial: 'asc' } })
  const later = await db.printJob.findMany({ where: { recordType: 'GarmentSerial', labelKind: CELL_JOBS.labelKind, recordId: { in: serials.map((serial) => serial.id) }, status: { not: 'FAILED' } }, select: { recordId: true, createdAt: true } })
  return serials.filter((serial) => since.get(serial.id)! >= (counted.get(serial.workOrderSizeId)?.getTime() ?? 0) && !later.some((job) => job.recordId === serial.id && job.createdAt.getTime() > since.get(serial.id)!))
}

/** The notes "from elsewhere" that stand, of each BATCH cell: not taken back, nor gone with garments that were. */
async function elsewhereNotes(db: Reader, cellIds: readonly string[], since: ReadonlyMap<string, Date>): Promise<Map<string, FromElsewhere[]>> {
  const notes = (await db.garmentLabelPrint.findMany({ where: { workOrderSizeId: { in: [...cellIds] }, kind: { in: ['ELSEWHERE', 'MISSING'] } }, select: { id: true, kind: true, workOrderSizeId: true, quantity: true, reason: true, createdAt: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })).filter((note) => note.createdAt >= (since.get(note.workOrderSizeId) ?? note.createdAt))
  const said = notes.filter((note) => note.kind === 'ELSEWHERE')
  if (said.length === 0) return new Map()
  const missing = new Map(notes.filter((note) => note.kind === 'MISSING').map((note) => [note.id, note.quantity]))
  const reversals = await db.qualityReleaseReversal.findMany({ where: { workOrderSizeId: { in: [...new Set(said.map((note) => note.workOrderSizeId))] } }, select: { id: true, workOrderSizeId: true } })
  const out = new Map<string, FromElsewhere[]>()
  for (const note of said) {
    const cellId = note.workOrderSizeId
    const went = reversals.filter((reversal) => reversal.workOrderSizeId === cellId).reduce((sum, reversal) => sum + (missing.get(wentWithId(reversal.id, note.id)) ?? 0), 0)
    const quantity = note.quantity - went - (missing.get(takenBackId(note.id)) ?? 0)
    if (quantity > 0) out.set(cellId, [...(out.get(cellId) ?? []), { id: note.id, quantity, reason: note.reason ?? '', at: toUtcIso(note.createdAt) }])
  }
  return out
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
  const stands = await standOf(db, batch, await goneOf(db, batch))
  const since = await countedFrom(db, cellIds)
  const elsewhere = await elsewhereNotes(db, batch, since)
  const others = cells.filter((cell) => cell.workOrder.style.garmentTracking === 'SERIAL').map((cell) => cell.id)
  const without = others.length === 0 ? [] : await serialsWithout(db, others, since, on.shipmentId ? { shipmentLine: { shipmentId: on.shipmentId } } : on.bundleId ? { bundleId: on.bundleId } : {})

  const lines = cells.map((cell): OwedLine => {
    const { style, ...workOrder } = cell.workOrder
    const garments = asked.get(cell.id) ?? null
    const base = { workOrder, style: { id: style.id, code: style.code, name: style.name }, workOrderSizeId: cell.id, colourway: cell.colourway, size: cell.size, tracking: style.garmentTracking as GarmentTracking }
    if (style.garmentTracking === 'SERIAL') {
      const own = without.filter((serial) => serial.workOrderSizeId === cell.id)
      const here = own.filter((serial) => serial.status !== 'SHIPPED' || on.shipmentId)
      return { ...base, owed: here.length, left: own.filter((serial) => serial.status === 'SHIPPED').length, unlabelled: own.length, printerFailed: own.length > 0, serials: here.map(({ id, serial }) => ({ id, serial })), elsewhere: [] }
    }
    const stand = stands.get(cell.id)!
    return {
      ...base,
      // One shipment, one basket: also what has left already is said of it.
      owed: on.shipmentId ? owedAmong(stand.unlabelled, garments ?? 0) : garments === null ? stand.here : owedAmong(stand.here, garments),
      left: stand.left,
      unlabelled: stand.unlabelled,
      printerFailed: stand.printerFailed,
      serials: [],
      elsewhere: elsewhere.get(cell.id) ?? [],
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
  mayOn(context, PRINT_LABELS, { companyId: workOrder.companyId, siteId: workOrder.siteId }) && ([QUALITY_GARMENTS_RELEASE, PRODUCTION_SERIALS] as const).some((permission) => reaches(context, permission, workOrder))
/** The wall between customers too: a work order without one is only for who reaches every customer. */
const reaches = (context: ReturnType<typeof inspectorOf>, permission: Permission, workOrder: OwedLine['workOrder']): boolean =>
  (context.audience === 'office' || context.siteId === workOrder.siteId) && reachesWorkOrder(actorOf(context), permission, workOrder)

const LATELY_MS = 24 * 3_600_000

/** GET /production/serials/owed. Without a subject: the company's (or the device's site's), and what was said to come from elsewhere today. */
export async function readLabelsOwed(caller: CommandCaller, on: OwedOn & { readonly companyId?: string | undefined }, now: Date) {
  const context = inspectorOf(caller)
  const subjects = [on.orderId, on.workOrderId, on.shipmentId, on.bundleId].filter(Boolean)
  if (subjects.length > 1) throw new ValidationError('Ask about one thing.', [{ path: 'querystring', message: 'One of orderId, workOrderId, shipmentId, bundleId.' }])
  const { lines } = await asTenantSystem(caller).withClient((db: Reader) => labelsOwedOn(db, on, on.companyId ?? null))
  const seen = lines.filter(({ workOrder }) => READS.some((permission) => reaches(context, permission, workOrder)))
  const shown = subjects.length > 0 ? seen : seen.map((line) => ({ ...line, left: 0, elsewhere: line.elsewhere.filter((note) => Date.parse(note.at) > now.getTime() - LATELY_MS) })).filter((line) => line.owed > 0 || line.elsewhere.length > 0)
  return {
    total: shown.reduce((sum, line) => sum + line.owed, 0),
    lines: shown.map(({ workOrder, ...line }) => ({
      ...line,
      elsewhere: [...line.elsewhere],
      serials: [...line.serials],
      workOrder: { id: workOrder.id, number: workOrder.number },
      may: { print: mayPrint(context, workOrder), elsewhere: line.tracking === 'BATCH' && reaches(context, QUALITY_GARMENTS_RELEASE, workOrder) },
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

/**
 * The labels a work order's garments are owed, printed now: every size that prints, and for the others why not. The receipt is opened before
 * anything is counted: the same press again (its answer was lost, the server stopped between the log and the printer) sends the same jobs.
 */
export async function printOwed(caller: CommandCaller, body: { readonly workOrderId: string; readonly workOrderSizeId?: string | undefined; readonly printerId?: string | undefined }, idempotencyKey?: string) {
  const header = await caller.withClient((db: Reader) => readHeader(db, body.workOrderId))
  if (!header || !mayPrint(inspectorOf(caller), header)) throw new NotFoundError('Work order not found.')
  const all = await caller.withClient((client) => readCells(client, header.id))
  const cells = body.workOrderSizeId === undefined ? all : all.filter((cell) => cell.id === body.workOrderSizeId)
  const tracking = (await caller.withClient((client) => readStyle(client, header.styleId)))?.tracking ?? 'BATCH'
  const printer = await pressPrinter(caller, header, body.printerId)
  const languages = await languagesOf(caller, all)
  const gate = await labelPrintGate(caller, gatedLabel(header), cells.map((cell) => cell.id))
  // What has left gets no label any more (the floor's own login sees no shipment).
  const gone = await asTenantSystem(caller).withClient((db: Reader) => goneOf(db, cells.map((cell) => cell.id)))
  // Why a size prints none now: read with the caller's own eyes, before the command opens.
  const stops = new Map<string, OwedWait>()
  for (const cell of cells) {
    const stop = await labelStopOf(caller, header, { cellId: cell.id, tracking, printer: printer.refusal, languages, gate, certificateSaid: false })
    if (stop) stops.set(cell.id, { workOrderSizeId: cell.id, label: stop.wait, labelWhy: labelWhyOf(stop.refusal.why) })
  }
  const { result } = await command(caller, { name: 'production.printLabelsOwed', idempotencyKey, input: { ...body } }, async (tools) => {
    const ids = cells.map((cell) => cell.id)
    await lockCells(tools, header, ids)
    // Counted behind the lock: two people who press at once print one set.
    const work: { printed: PrintedLine[]; waits: OwedWait[]; serials: string[] } = { printed: [], waits: [], serials: [] }
    if (tracking === 'SERIAL') {
      const serials = await serialsWithout(tools.tx, ids, await countedFrom(tools.tx, ids), { status: 'RELEASED' })
      work.waits = [...stops.values()].filter((wait) => serials.some((serial) => serial.workOrderSizeId === wait.workOrderSizeId))
      work.serials = serials.filter((serial) => !stops.has(serial.workOrderSizeId)).map((serial) => serial.id)
    } else {
      const owed = await owedNow(tools.tx, ids, gone)
      const now = owed.filter((cell) => !stops.has(cell.workOrderSizeId))
      work.waits = owed.flatMap((cell) => stops.get(cell.workOrderSizeId) ?? [])
      if (now.length > 0 && printer.printer) {
        work.printed = (await printInCommand(tools, header.id, { cells: now.map((cell) => ({ ...cell, count: Math.min(cell.count, MAX_BATCH_LABELS) })), printerId: printer.printer.id }, languages, gate, { bundleId: null, owed: true })).printed
      }
    }
    // Written also when nothing prints: who pressed, and what every size waited for.
    tools.audit({ recordType: 'WorkOrder', recordId: header.id, companyId: header.companyId, siteId: header.siteId, after: { labelsOwed: { printed: work.printed.map((line) => ({ workOrderSizeId: line.workOrderSizeId, count: line.count })), serials: work.serials, waits: work.waits.map((wait) => ({ workOrderSizeId: wait.workOrderSizeId, label: wait.label })) } } })
    return work
  })
  let printed = 0
  let problem = false
  if (printer.printer && result.printed.length > 0) {
    const jobs = await printLines(caller, header, printer.printer, result.printed)
    printed += jobs.filter((line) => line.problem === null).reduce((sum, line) => sum + line.count, 0)
    problem = jobs.some((line) => line.problem !== null)
  }
  for (const id of result.serials) {
    const { reprinted } = await reprintSerial(caller, id, { reason: PRINTER_DID_NOT, ...(printer.printer ? { printerId: printer.printer.id } : {}) }, idempotencyKey ? `${idempotencyKey}.${id}` : undefined, { checked: true })
    if (reprinted.serials.every((serial) => serial.problem === null)) printed += 1
    else problem = true
  }
  return { printed, problem, waits: result.waits }
}

async function lockCells(tools: CommandTools, header: LabelHeader, cellIds: readonly string[]): Promise<void> {
  const tenantId = (tools.context as { tenantId: string }).tenantId
  await scanWorkOrderLock(tools.tx, tenantId, header.id)
  await lockLabelCells(tools.tx, tenantId, header.siteId, cellIds)
}

/** Of BATCH cells, the garments without a label at this moment; `gone`: only those still in the house. */
async function owedNow(db: Reader, cellIds: readonly string[], gone?: ReadonlyMap<string, readonly At[]>): Promise<{ workOrderSizeId: string; count: number }[]> {
  const stands = await standOf(db, cellIds, gone ?? new Map())
  return cellIds.flatMap((id) => {
    const stand = stands.get(id)!
    const count = gone ? stand.here : stand.unlabelled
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
  const note = isUuid(noteId) ? await caller.withClient((db: Reader) => db.garmentLabelPrint.findFirst({ where: { id: noteId, kind: 'ELSEWHERE' }, select: { workOrderId: true, workOrderSizeId: true } })) : null
  if (!note) throw new NotFoundError('There is no such note.')
  const header = await finalWorkOrder(caller, note.workOrderId, QUALITY_GARMENTS_RELEASE, 'There is no such note.')
  const { result } = await command(caller, { name: 'production.labelFromElsewhereUndo', idempotencyKey, input: { noteId } }, async (tools) => {
    await lockCells(tools, header, [note.workOrderSizeId])
    // What of it stands: it was taken back already, or some of its garments were.
    const stands = (await elsewhereNotes(tools.tx, [note.workOrderSizeId], await countedFrom(tools.tx, [note.workOrderSizeId]))).get(note.workOrderSizeId)?.find((one) => one.id === noteId)
    tools.audit({ recordType: 'WorkOrder', recordId: header.id, companyId: header.companyId, siteId: header.siteId, after: { labelFromElsewhereUndone: { noteId, quantity: stands?.quantity ?? 0 } } })
    if (stands) await recordLabelNote(tools, header, { id: takenBackId(noteId), kind: 'MISSING', cellId: note.workOrderSizeId, quantity: stands.quantity, reason: 'Taken back: it has no label from elsewhere.' })
    return { quantity: stands?.quantity ?? 0 }
  })
  return result
}

/**
 * Released garments were taken back (quality/final: by the office, or the quick undo): what was said of their labels goes with them
 * (factory-domain notesTakenBack). The next garments of that size are asked for theirs. Inside the command, after its reversal row.
 */
export async function takeBackWithGarments(tools: CommandTools, header: LabelHeader, reversal: { readonly id: string; readonly releaseId: string; readonly cellId: string; readonly quantity: number }): Promise<void> {
  // Only the cell's labels: the caller holds the release's locks already.
  await lockLabelCells(tools.tx, (tools.context as { tenantId: string }).tenantId, header.siteId, [reversal.cellId])
  const notes = (await elsewhereNotes(tools.tx, [reversal.cellId], await countedFrom(tools.tx, [reversal.cellId]))).get(reversal.cellId) ?? []
  if (notes.length === 0) return
  const releases = await tools.tx.qualityRelease.findMany({ where: { workOrderSizeId: reversal.cellId }, select: { id: true } })
  const byRelease = new Map(releases.map((release) => [noteOfRelease(release.id), release.id === reversal.releaseId ? ('THIS' as const) : ('OTHER' as const)]))
  for (const note of notesTakenBack(notes.map((one) => ({ ...one, by: byRelease.get(one.id) ?? ('CARD' as const) })), reversal.quantity)) {
    await recordLabelNote(tools, header, { id: wentWithId(reversal.id, note.id), kind: 'MISSING', cellId: reversal.cellId, quantity: note.quantity, reason: 'The garments were taken back after their release.' })
  }
}
