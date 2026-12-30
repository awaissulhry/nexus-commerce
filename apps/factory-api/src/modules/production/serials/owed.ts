import type { Prisma } from '@nexus/factory-db'
import { PRINT_LABELS } from '@nexus/factory-domain/auth/permissions/catalogue'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { inWords, ConflictError, DomainError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { basketsOfLook, type OnBasket } from '@nexus/factory-domain/production/serials/looks'
import { bareInBoxes, labelledReleased, labelsOwed, notesTakenBack, openFailures, type LabelNoteKind, type LabelTally, owedOnShipment, releasedAsTheyLeft, standingOf, type Standing } from '@nexus/factory-domain/production/serials/owed'
import { PRODUCTION_SERIALS } from '@nexus/factory-domain/production/serials/permissions'
import { MAX_BATCH_LABELS, type GarmentTracking } from '@nexus/factory-domain/production/serials/rules'
import { PRODUCTION_SCAN } from '@nexus/factory-domain/production/scans/permissions'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import { QUALITY_GARMENTS_RELEASE, QUALITY_INSPECTIONS_RECORD, QUALITY_INSPECTIONS_VIEW } from '@nexus/factory-domain/quality/final/permissions'
import type { LabelWait } from '@nexus/factory-domain/quality/release/basket'
import { SHIPPING_PACK, SHIPPING_VIEW } from '@nexus/factory-domain/shipping/permissions'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { labelPrintGate } from '../../compliance/gates/at-steps'
import { derivedId } from '../../inventory/unplanned/store'
import { finalWorkOrder, inspectorOf, mayOn } from '../../quality/final/access'
import { holdOnLabels } from '../../quality/holds/checks'
import { reachesWorkOrder } from '../work-orders/scope'
import { scanWorkOrderLock } from '../scans/store'
import { asTenantSystem, dpiOf, forWhomOf, pressPrinter } from './facts'
import { CELL_JOBS, countedFrom, FAILED_JOB, labelTallies, recordLabelLog, releaseEvents } from './label-log'
import { gatedLabel, namedBy, pdfOf, printInCommand, printLines, reprintCellLabels, reprintSerial, type PrintedLine, once } from './labels'
import { batchLooks, lookedBackId, lookedBy, saidOf, serialLooks, toLookAt, type LookSubject, type SaidLook, type SerialLook } from './looks'
import { labelStopOf, labelWhyOf } from './stop'
import { emptiedOf, GONE, onShipment, partsOf, type Left, type OnShipment } from './parts'
import { lockLabelCells, readCells, readHeader, readStyle, type LabelHeader, type Reader } from './store'

/**
 * Labels still to print (factory-domain production/serials/owed): the garments that were released before their label was on them, or whose
 * label the printer did not print. ONE read for every page: the check of a basket, the order, packing, the shipment.
 *
 *   const { total } = await labelsOwedOn(db, { shipmentId })       the line another module calls before garments go on (`db`: the tenant's view)
 *
 * What a person does about it: the labels are printed now (printOwed), or they have one from elsewhere, with a reason (sayElsewhere, by who
 * may release; takeBackElsewhere undoes it). Garments that went without had no label to look at: once it is there, one press says that it is on
 * and good (sayLookedAt, for the garments of a size, a basket or a shipment). A garment with its own serial has no label from elsewhere: its label is printed again.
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
  /** Garments of the size that were released without their label, have it now, and nobody looked at it yet. */
  readonly toLook: number
  /** Of garments with a number of their own: which ones. */
  readonly looks: readonly { readonly id: string; readonly serial: string }[]
  /** What was said to be on and good, press by press, and by whom. */
  readonly looked: readonly LookedPress[]
}

export interface LookedPress extends SaidLook {
  readonly quantity: number
}

/** The note of a release that says "the label is on the garment already"; what takes a note back, or goes with garments taken back: each once, found by its cause. */
export const noteOfRelease = (releaseId: string): string => derivedId(`label-elsewhere|${releaseId}`)
const takenBackId = (noteId: string): string => derivedId(`label-elsewhere-back|${noteId}`)
/** A word said of garments of several baskets: one note for each, found from the first one. */
const partOfNote = (noteId: string, index: number): string => derivedId(`label-elsewhere-part|${noteId}|${index}`)
const MOST_PARTS = 60
const wentWithId = (reversalId: string, noteId: string): string => derivedId(`label-elsewhere-reversal|${reversalId}|${noteId}`)


/** What has left the house of each cell. The floor's own login sees no shipment, so it is read through the tenant's view, before a command. */
const leftOf = (db: Reader, cellIds: readonly string[]): Promise<Left> => partsOf(db, cellIds, GONE)

/**
 * Of BATCH cells: how each stands (factory-domain standingOf). `leaves`: a shipment that is about to leave, and what is packed beside it: its
 * garments are asked for their label also where they go before their release.
 */
async function standOf(db: Reader, cellIds: readonly string[], left: Left, leaves: Left = new Map()): Promise<Map<string, Stand>> {
  const ids = [...cellIds]
  const tallies = await labelTallies(db, ids)
  const events = await releaseEvents(db, ids)
  return new Map(
    ids.map((id) => {
      const tally = tallies.get(id)!
      const leavings = left.get(id) ?? []
      const released = releasedAsTheyLeft(events.get(id)!, [...leavings, ...(leaves.get(id) ?? [])])
      const sum = (parts: readonly { readonly quantity: number }[]) => parts.reduce((total, part) => total + part.quantity, 0)
      const net = sum(released)
      return [id, { ...standingOf({ tally, released, leavings }), tally, unlabelled: labelsOwed(net, labelledReleased(tally, released)), printerFailed: openFailures(tally).length > 0 }]
    }),
  )
}
/** How a cell stands, with its labels. */
interface Stand extends Standing {
  readonly tally: LabelTally
  /** Without a label, here or gone. */
  readonly unlabelled: number
  readonly printerFailed: boolean
}

/** The cells asked about. */
async function askedCells(db: Reader, on: OwedOn, companyId: string | null): Promise<string[]> {
  if (on.shipmentId) return (await db.shipmentLine.findMany({ where: { shipmentId: on.shipmentId }, distinct: ['workOrderSizeId'], select: { workOrderSizeId: true } })).map((line) => line.workOrderSizeId)
  if (on.bundleId) return (await db.bundle.findMany({ where: { id: on.bundleId }, select: { workOrderSizeId: true } })).map((basket) => basket.workOrderSizeId)
  if (on.workOrderId || on.orderId) return (await db.workOrderSize.findMany({ where: on.workOrderId ? { workOrderId: on.workOrderId } : { salesOrderLine: { orderId: on.orderId! } }, select: { id: true } })).map((cell) => cell.id)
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
  return cells.map((cell) => cell.id)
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
  // Made as a PDF: no job stands for it, its entry in the label log does.
  const asPdf = await db.garmentLabelPrint.findMany({ where: { workOrderSizeId: { in: [...cellIds] }, tracking: 'SERIAL', kind: { in: ['PRINT', 'REPRINT'] }, printerId: null, serialIds: { hasSome: serials.map((serial) => serial.id) } }, select: { serialIds: true, createdAt: true } })
  const printed = [...later.map((job) => ({ ids: [job.recordId], at: job.createdAt.getTime() })), ...asPdf.map((entry) => ({ ids: entry.serialIds ?? [], at: entry.createdAt.getTime() }))]
  return serials.filter((serial) => since.get(serial.id)! >= (counted.get(serial.workOrderSizeId)?.getTime() ?? 0) && !printed.some(({ ids, at }) => ids.includes(serial.id) && at > since.get(serial.id)!))
}

interface Note extends FromElsewhere {
  readonly bundleId: string | null
  readonly shipmentId: string | null
}
/** The notes "from elsewhere" that stand, of each BATCH cell: not taken back, nor gone with garments that were. */
async function elsewhereNotes(db: Reader, cellIds: readonly string[], since: ReadonlyMap<string, Date>): Promise<Map<string, Note[]>> {
  const notes = (await db.garmentLabelPrint.findMany({ where: { workOrderSizeId: { in: [...cellIds] }, kind: { in: ['ELSEWHERE', 'MISSING'] } }, select: { id: true, kind: true, workOrderSizeId: true, bundleId: true, shipmentId: true, quantity: true, reason: true, createdAt: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })).filter((note) => note.createdAt >= (since.get(note.workOrderSizeId) ?? note.createdAt))
  const said = notes.filter((note) => note.kind === 'ELSEWHERE')
  if (said.length === 0) return new Map()
  const missing = new Map(notes.filter((note) => note.kind === 'MISSING').map((note) => [note.id, note.quantity]))
  const reversals = await db.qualityReleaseReversal.findMany({ where: { workOrderSizeId: { in: [...new Set(said.map((note) => note.workOrderSizeId))] } }, select: { id: true, workOrderSizeId: true } })
  const emptied = await emptiedOf(db, said.map((note) => note.shipmentId))
  const out = new Map<string, Note[]>()
  for (const note of said) {
    const cellId = note.workOrderSizeId
    const went = reversals.filter((reversal) => reversal.workOrderSizeId === cellId).reduce((sum, reversal) => sum + (missing.get(wentWithId(reversal.id, note.id)) ?? 0), 0)
    const quantity = note.quantity - went - (missing.get(takenBackId(note.id)) ?? 0)
    if (quantity > 0) out.set(cellId, [...(out.get(cellId) ?? []), { id: note.id, quantity, reason: note.reason ?? '', at: toUtcIso(note.createdAt), bundleId: note.bundleId, shipmentId: note.shipmentId !== null && emptied.has(note.shipmentId) ? null : note.shipmentId }])
  }
  return out
}
/** The notes of one press, together: the first one with the others that belong to it. */
function pressOf(notes: readonly Note[], first: Note): Note[] {
  const parts = notes.length < 2 ? new Set<string>() : new Set(Array.from({ length: MOST_PARTS }, (_, index) => partOfNote(first.id, index + 1)))
  return [first, ...notes.filter((note) => parts.has(note.id))]
}
/** As a person said them: one line for one press, also when its garments are of several baskets. */
function asSaid(notes: readonly Note[]): FromElsewhere[] {
  const presses = notes.map((note) => pressOf(notes, note))
  const inside = new Set(presses.flatMap((press) => press.slice(1).map((note) => note.id)))
  return presses.flatMap((press) => (inside.has(press[0]!.id) ? [] : [{ ...press[0]!, quantity: press.reduce((sum, note) => sum + note.quantity, 0) }]))
}

/** The labels still to print of what is asked, and those that come from elsewhere. `db` reads the tenant (a floor role reads no shipment). */
export async function labelsOwedOn(db: Reader, on: OwedOn, companyId: string | null = null): Promise<{ readonly total: number; readonly lines: OwedLine[] }> {
  const cellIds = await askedCells(db, on, companyId)
  if (cellIds.length === 0) return { total: 0, lines: [] }
  const cells = await db.workOrderSize.findMany({
    // A garment that came back to be mended has its label: the work order of a repair owes none.
    where: { id: { in: cellIds }, workOrder: { is: { kind: { not: 'REPAIR' } } } },
    select: { id: true, size: true, colourway: { select: { code: true, name: true } }, workOrder: { select: { id: true, number: true, status: true, companyId: true, siteId: true, partyId: true, style: { select: { id: true, code: true, name: true, garmentTracking: true } } } } },
  })
  const batch = cells.filter((cell) => cell.workOrder.style.garmentTracking === 'BATCH').map((cell) => cell.id)
  const left = await leftOf(db, batch)
  const shipment = on.shipmentId ? await onShipment(db, batch, on.shipmentId, left) : null
  const stands = await standOf(db, batch, left, shipment?.leaves)
  const since = await countedFrom(db, cellIds)
  const elsewhere = await elsewhereNotes(db, batch, since)
  const looks = await batchLooks(db, batch, { left, since, tallies: new Map([...stands].map(([id, stand]) => [id, stand.tally])), notes: elsewhere })
  const others = cells.filter((cell) => cell.workOrder.style.garmentTracking === 'SERIAL').map((cell) => cell.id)
  const without = others.length === 0 ? [] : await serialsWithout(db, others, since, on.shipmentId ? { shipmentLine: { shipmentId: on.shipmentId } } : on.bundleId ? { bundleId: on.bundleId } : {})

  const numbered = await serialLooks(db, others, since, new Set(without.map((serial) => serial.id)), on.shipmentId ? { shipmentLine: { shipmentId: on.shipmentId } } : on.bundleId ? { bundleId: on.bundleId } : {})

  const lines = cells.map((cell): OwedLine => {
    const { style, ...workOrder } = cell.workOrder
    const base = { workOrder, style: { id: style.id, code: style.code, name: style.name }, workOrderSizeId: cell.id, colourway: cell.colourway, size: cell.size, tracking: style.garmentTracking as GarmentTracking }
    if (style.garmentTracking === 'SERIAL') {
      const own = without.filter((serial) => serial.workOrderSizeId === cell.id)
      const here = own.filter((serial) => serial.status !== 'SHIPPED' || on.shipmentId)
      return { ...base, owed: here.length, left: own.filter((serial) => serial.status === 'SHIPPED').length, unlabelled: own.length, printerFailed: own.length > 0, serials: here.map(({ id, serial }) => ({ id, serial })), elsewhere: [], ...serialsSaid(numbered.filter((look) => look.workOrderSizeId === cell.id)) }
    }
    const stand = stands.get(cell.id)!
    const subject = { basketId: on.bundleId, shipment }
    const owed = owedOf(cell.id, stand, subject)
    return {
      ...base,
      owed,
      left: stand.left,
      unlabelled: stand.unlabelled,
      printerFailed: stand.printerFailed,
      serials: [],
      elsewhere: asSaid(elsewhere.get(cell.id) ?? []),
      // One label that is missing does not hide the others: both numbers are said.
      toLook: toLookAt(cell.id, looks.get(cell.id)!, subject, { ...stand, owed }).count,
      looks: [],
      looked: pressesOf(saidOf(looks.get(cell.id)!, { ...subject, cellId: cell.id })),
    }
  })
  const open = lines.filter((line) => line.owed > 0 || line.left > 0 || line.elsewhere.length > 0 || line.toLook > 0 || line.looked.length > 0).sort((a, b) => a.workOrder.number.localeCompare(b.workOrder.number, undefined, { numeric: true }) || a.colourway.code.localeCompare(b.colourway.code) || a.size.localeCompare(b.size, undefined, { numeric: true }))
  return { total: open.reduce((sum, line) => sum + line.owed, 0), lines: open }
}

/** Of these garments: how many have no label. A shipment and a basket answer for their own garments, not for others of that size. */
const owedOf = (cellId: string, stand: Stand, { basketId, shipment }: LookSubject): number =>
  shipment
    ? owedOnShipment(stand, { id: shipment.id, gone: shipment.gone, ...shipment.own(cellId) })
    : basketId === undefined
      ? stand.here
      : owedOnShipment(stand, { id: '', gone: false, boxes: new Map([[basketId, Number.MAX_SAFE_INTEGER]]), rest: 0 })
/** On which baskets those garments are: a word about them, or a label for them, is on these. */
function bareBaskets(cellId: string, stand: Stand, { basketId, shipment }: LookSubject): OnBasket[] {
  if (basketId !== undefined) return [{ basketId, most: Number.MAX_SAFE_INTEGER }]
  const gone = (shipmentId: string): OnBasket[] => [...stand.bareOn(shipmentId)].flatMap(([id, most]) => (id === null ? [] : [{ basketId: id, most }]))
  if (shipment) return [...bareInBoxes(stand, { ...shipment, ...shipment.own(cellId) })].map(([id, most]) => ({ basketId: id, most }))
  return [...stand.baskets.map((id) => ({ basketId: id, most: stand.lacks(id) })), ...[...stand.leftOn.keys()].flatMap(gone)]
}
const serialsSaid = (looks: readonly SerialLook[]): Pick<OwedLine, 'toLook' | 'looks' | 'looked'> => {
  const open = looks.filter((look) => look.said === null).map(({ id, serial }) => ({ id, serial }))
  return { toLook: open.length, looks: open, looked: pressesOf(looks.flatMap((look) => (look.said ? [{ ...look.said, quantity: 1 }] : []))) }
}
/** The same press, said once. */
function pressesOf(looks: readonly LookedPress[]): LookedPress[] {
  const presses = new Map<number, LookedPress>()
  for (const { at, byId, onDevice, quantity } of looks) presses.set(at.getTime(), { at, byId, onDevice, quantity: (presses.get(at.getTime())?.quantity ?? 0) + quantity })
  return [...presses.values()]
}

// ---- the read of a page --------------------------------------------------------------------------------------------------------------

/** Any of these over the work order shows its labels still to print: who checks, prints, packs, ships or follows it, and who works on it on the floor. */
const READS: readonly Permission[] = [QUALITY_GARMENTS_RELEASE, QUALITY_INSPECTIONS_VIEW, PRODUCTION_SERIALS, PRODUCTION_SCAN, SHIPPING_PACK, SHIPPING_VIEW, WORKORDERS_VIEW]
/** Who prints the labels of this work order, or releases its garments, and prints labels at its site. */
export const mayPrint = (context: ReturnType<typeof inspectorOf>, workOrder: OwedLine['workOrder']): boolean =>
  mayOn(context, PRINT_LABELS, { companyId: workOrder.companyId, siteId: workOrder.siteId }) && ([QUALITY_GARMENTS_RELEASE, PRODUCTION_SERIALS] as const).some((permission) => reaches(context, permission, workOrder))
/** The wall between customers too: a work order without one is only for who reaches every customer. */
const reaches = (context: ReturnType<typeof inspectorOf>, permission: Permission, workOrder: OwedLine['workOrder']): boolean =>
  (context.audience === 'office' || context.siteId === workOrder.siteId) && reachesWorkOrder(actorOf(context), permission, workOrder)

/** Who looks at the garments, puts the labels on, releases them, or has them in the hands before they leave. */
const mayLook = (context: ReturnType<typeof inspectorOf>, workOrder: OwedLine['workOrder']): boolean => ([QUALITY_INSPECTIONS_RECORD, QUALITY_GARMENTS_RELEASE, PRODUCTION_SERIALS, SHIPPING_PACK] as const).some((permission) => reaches(context, permission, workOrder))

const LATELY_MS = 24 * 3_600_000

/** GET /production/serials/owed. Without a subject: the company's (or the device's site's), and what was said to come from elsewhere today. */
export async function readLabelsOwed(caller: CommandCaller, on: OwedOn & { readonly companyId?: string | undefined }, now: Date) {
  const context = inspectorOf(caller)
  const subjects = [on.orderId, on.workOrderId, on.shipmentId, on.bundleId].filter(Boolean)
  if (subjects.length > 1) throw new ValidationError('Ask about one thing.', [{ path: 'querystring', ...inWords('One of orderId, workOrderId, shipmentId, bundleId.', 'Uno solo fra ordine, ordine di lavoro, spedizione e cesto.') }], 'Chiedi di una cosa sola.')
  const { lines } = await asTenantSystem(caller).withClient((db: Reader) => labelsOwedOn(db, on, on.companyId ?? null))
  const lately = ({ at }: { readonly at: string | Date }) => new Date(at).getTime() > now.getTime() - LATELY_MS
  // "On and good" is said for a day, with its way back; then the label is simply there.
  const seen = lines.filter(({ workOrder }) => READS.some((permission) => reaches(context, permission, workOrder))).map((line) => ({ ...line, looked: line.looked.filter(lately) })).filter((line) => line.owed > 0 || line.left > 0 || line.elsewhere.length > 0 || line.toLook > 0 || line.looked.length > 0)
  const shown = subjects.length > 0 ? seen : seen.map((line) => ({ ...line, left: 0, elsewhere: line.elsewhere.filter(lately) })).filter((line) => line.owed > 0 || line.elsewhere.length > 0 || line.toLook > 0 || line.looked.length > 0)
  // The office reads who said it; on the floor a person sees which ones are their own.
  const presses = shown.flatMap((line) => line.looked.map((look) => ({ ...look, siteId: line.workOrder.siteId })))
  const nameOf = context.audience === 'office' && presses.length > 0 ? await caller.withClient((db: Reader) => lookedBy(db, presses)) : null
  return {
    total: shown.reduce((sum, line) => sum + line.owed, 0),
    toLook: shown.reduce((sum, line) => sum + line.toLook, 0),
    lines: shown.map(({ workOrder, ...line }) => ({
      ...line,
      elsewhere: line.elsewhere.map(({ id, quantity, reason, at }) => ({ id, quantity, reason, at })),
      serials: [...line.serials],
      looks: [...line.looks],
      looked: line.looked.map((look) => ({ at: toUtcIso(look.at), quantity: look.quantity, by: nameOf?.({ ...look, siteId: workOrder.siteId }) ?? null, mine: look.byId !== null && look.byId === context.actorId })),
      workOrder: { id: workOrder.id, number: workOrder.number },
      may: { print: mayPrint(context, workOrder), elsewhere: line.tracking === 'BATCH' && reaches(context, QUALITY_GARMENTS_RELEASE, workOrder), look: mayLook(context, workOrder) },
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
export async function printOwed(caller: CommandCaller, body: { readonly workOrderId: string; readonly workOrderSizeId?: string | undefined; /** Only what one shipment lacks, also of garments that go before their release. */ readonly shipmentId?: string | undefined; readonly printerId?: string | undefined }, idempotencyKey?: string) {
  const header = await caller.withClient((db: Reader) => readHeader(db, body.workOrderId))
  if (!header || !mayPrint(inspectorOf(caller), header)) throw new NotFoundError('Work order not found.')
  const all = await caller.withClient((client) => readCells(client, header.id))
  const cells = body.workOrderSizeId === undefined ? all : all.filter((cell) => cell.id === body.workOrderSizeId)
  const tracking = (await caller.withClient((client) => readStyle(client, header.styleId)))?.tracking ?? 'BATCH'
  const printer = await pressPrinter(caller, header, body.printerId)
  const forWhom = await forWhomOf(caller, header, all)
  const gate = await labelPrintGate(caller, gatedLabel(header), cells.map((cell) => cell.id))
  // What has left gets no label any more (the floor's own login sees no shipment).
  const gone = await asTenantSystem(caller).withClient((db: Reader) => leftOf(db, cells.map((cell) => cell.id)))
  const shipment = body.shipmentId ? await asTenantSystem(caller).withClient((db: Reader) => onShipment(db, cells.map((cell) => cell.id), body.shipmentId!, gone)) : null
  // Why a size prints none now: read with the caller's own eyes, before the command opens.
  const stops = new Map<string, OwedWait>()
  for (const cell of cells) {
    const stop = await labelStopOf(caller, header, { cellId: cell.id, tracking, printer: printer.refusal, dpi: dpiOf(printer.printer), forWhom, gate, certificateSaid: false })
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
      const owed = await owedNow(tools.tx, ids, gone, shipment)
      const now = owed.filter((cell) => !stops.has(cell.workOrderSizeId))
      work.waits = owed.flatMap((cell) => stops.get(cell.workOrderSizeId) ?? [])
      if (now.length > 0 && printer.printer) {
        work.printed = (await printInCommand(tools, header.id, { cells: now.map((cell) => ({ workOrderSizeId: cell.workOrderSizeId, count: Math.min(cell.count, MAX_BATCH_LABELS) })), printerId: printer.printer.id ?? undefined }, forWhom, gate, { bundleId: null, owed: true, ...(shipment ? { shipmentId: shipment.id, [shipment.gone ? 'bare' : 'leaves']: (cellId: string) => owed.find((cell) => cell.workOrderSizeId === cellId)!.bare } : {}) })).printed
      }
    }
    // Written also when nothing prints: who pressed, and what every size waited for.
    tools.audit({ recordType: 'WorkOrder', recordId: header.id, companyId: header.companyId, siteId: header.siteId, after: { labelsOwed: { printed: work.printed.map((line) => ({ workOrderSizeId: line.workOrderSizeId, count: line.count })), serials: work.serials, waits: work.waits.map((wait) => ({ workOrderSizeId: wait.workOrderSizeId, label: wait.label })) } } })
    return work
  })
  let printed = 0
  let problem = false
  let saysOnce = false
  const pdf: string[] = []
  if (printer.printer && result.printed.length > 0) {
    const jobs = await printLines(caller, header, printer.printer, result.printed)
    printed += jobs.filter((line) => line.problem === null).reduce((sum, line) => sum + line.count, 0)
    problem = jobs.some((line) => line.problem !== null)
    saysOnce = jobs.some((line) => line.saysOnce === true)
    pdf.push(...pdfOf(printer.printer, jobs))
  }
  for (const id of result.serials) {
    const { reprinted, pdf: file } = await reprintSerial(caller, id, { reason: PRINTER_DID_NOT, ...(printer.printer?.id ? { printerId: printer.printer.id } : {}) }, idempotencyKey ? `${idempotencyKey}.${id}` : undefined, { checked: true })
    if (reprinted.serials.every((serial) => serial.problem === null)) printed += 1
    else problem = true
    saysOnce ||= reprinted.saysOnce === true
    pdf.push(...file)
  }
  return { printed, problem, ...once(saysOnce), waits: result.waits, pdf }
}

async function lockCells(tools: CommandTools, header: LabelHeader, cellIds: readonly string[]): Promise<void> {
  const tenantId = (tools.context as { tenantId: string }).tenantId
  await scanWorkOrderLock(tools.tx, tenantId, header.id)
  await lockLabelCells(tools.tx, tenantId, header.siteId, cellIds)
}

/** Of BATCH cells, the garments without a label at this moment; `gone`: only those still in the house; `shipment`: only those on it. */
async function owedNow(db: Reader, cellIds: readonly string[], gone?: Left, shipment: OnShipment | null = null): Promise<{ workOrderSizeId: string; count: number; /** Of a shipment: by basket. */ bare: ReadonlyMap<string, number> }[]> {
  const stands = await standOf(db, cellIds, gone ?? new Map(), shipment?.leaves)
  return cellIds.flatMap((id) => {
    const stand = stands.get(id)!
    const count = shipment ? owedOnShipment(stand, { id: shipment.id, gone: shipment.gone, ...shipment.own(id) }) : gone ? stand.here : stand.unlabelled
    return count > 0 ? [{ workOrderSizeId: id, count, bare: shipment ? bareInBoxes(stand, { ...shipment, ...shipment.own(id) }) : new Map() }] : []
  })
}

// ---- from elsewhere -------------------------------------------------------------------------------------------------------------------

/** One note in the label log, inside the caller's command (the cell's labels locked): garments with a label from elsewhere, labels on no garment, or labels looked at. */
export async function recordLabelNote(tools: CommandTools, header: LabelHeader, note: { readonly id: string; readonly kind: LabelNoteKind; readonly cellId: string; readonly quantity: number; /** Of a SERIAL style: the garments it speaks of. */ readonly serialIds?: readonly string[] | undefined; /** The shipment it was said of. */ readonly shipmentId?: string | null; readonly reason: string; /** The basket it is said of; null: of the size. */ readonly bundleId: string | null }): Promise<void> {
  await recordLabelLog(tools, {
    id: note.id,
    kind: note.kind,
    tracking: note.serialIds ? 'SERIAL' : 'BATCH',
    companyId: header.companyId,
    siteId: header.siteId,
    workOrderId: header.id,
    cellId: note.cellId,
    quantity: note.quantity,
    batchNumber: header.batchNumber!,
    bundleId: note.bundleId,
    shipmentId: note.shipmentId ?? null,
    serialIds: [...(note.serialIds ?? [])],
    printerId: null,
    deviceId: tools.context.audience === 'floor' ? tools.context.deviceId : null,
    createdById: await namedBy(tools, header.siteId),
    reason: note.reason,
  })
}

/** "They have one from elsewhere", with the reason: by who may release the garments, signed as a release is. */
export async function sayElsewhere(caller: CommandCaller, body: { readonly workOrderSizeId: string; /** The one basket, or the one shipment, it is said of; left out: garments of the size. */ readonly bundleId?: string | undefined; readonly shipmentId?: string | undefined; readonly quantity?: number | undefined; readonly reason: string }, options: { readonly sign: () => void | Promise<void>; readonly idempotencyKey?: string | undefined }) {
  const cell = isUuid(body.workOrderSizeId) ? await caller.withClient((db: Reader) => db.workOrderSize.findUnique({ where: { id: body.workOrderSizeId }, select: { id: true, workOrderId: true } })) : null
  if (!cell) throw new NotFoundError('Work order not found.')
  const header = await finalWorkOrder(caller, cell.workOrderId, QUALITY_GARMENTS_RELEASE)
  const system = asTenantSystem(caller)
  const left = await system.withClient((db: Reader) => leftOf(db, [cell.id]))
  const shipment = body.shipmentId ? await system.withClient((db: Reader) => onShipment(db, [cell.id], body.shipmentId!, left)) : null
  const count = (db: Reader) => (shipment ? owedNow(db, [cell.id], left, shipment) : owedNow(db, [cell.id]))
  const [now] = await caller.withClient(count)
  if (!now || (body.quantity ?? 1) > now.count) throw nothingOwed(now?.count ?? 0)
  await options.sign()
  const { result } = await command(caller, { name: 'production.labelFromElsewhere', idempotencyKey: options.idempotencyKey, input: { ...body } }, async (tools) => {
    await lockCells(tools, header, [cell.id])
    const [stands] = await count(tools.tx)
    const quantity = body.quantity ?? stands?.count ?? 0
    if (!stands || quantity > stands.count) throw nothingOwed(stands?.count ?? 0)
    const id = newId()
    // Written on the baskets, as a look is: the door asks each box for its own.
    const stand = (await standOf(tools.tx, [cell.id], left, shipment?.leaves)).get(cell.id)!
    const parts = basketsOfLook(quantity, bareBaskets(cell.id, stand, { basketId: body.bundleId, shipment }))
    const notes = parts.length > MOST_PARTS + 1 ? [{ basketId: null, quantity }] : parts
    for (const [index, part] of notes.entries()) await recordLabelNote(tools, header, { id: index === 0 ? id : partOfNote(id, index), kind: 'ELSEWHERE', cellId: cell.id, quantity: part.quantity, reason: body.reason.trim(), bundleId: part.basketId, shipmentId: shipment?.id ?? null })
    return { id, quantity }
  })
  return result
}
const nothingOwed = (count: number): ConflictError => new ConflictError(count === 0 ? 'Every garment of this size has its label.' : `${count} garment(s) of this size have no label: say it of ${count} at most.`, count === 0 ? 'Tutti i capi di questa taglia hanno la loro etichetta.' : `${count} capi di questa taglia non hanno l’etichetta: puoi segnarne al massimo ${count}.`)

/** The undo of "from elsewhere": the garments are owed their label again. Nothing is asked: it only makes the rule hold again. */
export async function takeBackElsewhere(caller: CommandCaller, noteId: string, idempotencyKey?: string) {
  const note = isUuid(noteId) ? await caller.withClient((db: Reader) => db.garmentLabelPrint.findFirst({ where: { id: noteId, kind: 'ELSEWHERE' }, select: { workOrderId: true, workOrderSizeId: true } })) : null
  if (!note) throw new NotFoundError('There is no such note.')
  const header = await finalWorkOrder(caller, note.workOrderId, QUALITY_GARMENTS_RELEASE, 'There is no such note.')
  const { result } = await command(caller, { name: 'production.labelFromElsewhereUndo', idempotencyKey, input: { noteId } }, async (tools) => {
    await lockCells(tools, header, [note.workOrderSizeId])
    // What of it stands: it was taken back already, or some of its garments were.
    const notes = (await elsewhereNotes(tools.tx, [note.workOrderSizeId], await countedFrom(tools.tx, [note.workOrderSizeId]))).get(note.workOrderSizeId) ?? []
    const parts = new Set([noteId, ...Array.from({ length: MOST_PARTS }, (_, index) => partOfNote(noteId, index + 1))])
    const stands = notes.filter((one) => parts.has(one.id))
    const quantity = stands.reduce((sum, one) => sum + one.quantity, 0)
    tools.audit({ recordType: 'WorkOrder', recordId: header.id, companyId: header.companyId, siteId: header.siteId, after: { labelFromElsewhereUndone: { noteId, quantity } } })
    for (const one of stands) await recordLabelNote(tools, header, { id: takenBackId(one.id), kind: 'MISSING', cellId: note.workOrderSizeId, quantity: one.quantity, reason: 'Taken back: it has no label from elsewhere.', bundleId: one.bundleId, shipmentId: one.shipmentId })
    return { quantity }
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
  const releases = await tools.tx.qualityRelease.findMany({ where: { workOrderSizeId: reversal.cellId }, select: { id: true, bundleId: true } })
  const byRelease = new Map(releases.map((release) => [noteOfRelease(release.id), release.id === reversal.releaseId ? ('THIS' as const) : ('OTHER' as const)]))
  // What was said of the basket these garments are of goes first (it comes last here), then what names none, then the others.
  const basketId = releases.find((release) => release.id === reversal.releaseId)?.bundleId ?? null
  const near = (note: Note) => (note.bundleId === null ? 1 : note.bundleId === basketId ? 2 : 0)
  for (const note of notesTakenBack([...notes].sort((a, b) => near(a) - near(b)).map((one) => ({ ...one, by: byRelease.get(one.id) ?? ('CARD' as const) })), reversal.quantity)) {
    await recordLabelNote(tools, header, { id: wentWithId(reversal.id, note.id), kind: 'MISSING', cellId: reversal.cellId, quantity: note.quantity, reason: 'The garments were taken back after their release.', bundleId: notes.find((one) => one.id === note.id)?.bundleId ?? null, shipmentId: notes.find((one) => one.id === note.id)?.shipmentId ?? null })
  }
}

// ---- the label is on and good --------------------------------------------------------------------------------------------------------

const IS_ON = 'The label is on the garment and good.'
/** Inside the command, the cell's labels locked: what somebody can look at now of these garments. `left`, `shipment`: read before it (the floor's login sees no shipment). */
async function openLooks(db: Reader, cellId: string, left: Left, subject: LookSubject) {
  const stand = (await standOf(db, [cellId], left, subject.shipment?.leaves)).get(cellId)!
  const since = await countedFrom(db, [cellId])
  const looks = await batchLooks(db, [cellId], { left, since, tallies: new Map([[cellId, stand.tally]]), notes: await elsewhereNotes(db, [cellId], since) })
  return toLookAt(cellId, looks.get(cellId)!, subject, { ...stand, owed: owedOf(cellId, stand, subject) })
}
/** What was said at that moment is taken back: those labels are looked at again. */
async function takeBackLooks(tools: CommandTools, header: LabelHeader, cellId: string, at: number): Promise<number> {
  const since = await countedFrom(tools.tx, [cellId])
  const looks = (await batchLooks(tools.tx, [cellId], { left: new Map(), since, tallies: await labelTallies(tools.tx, [cellId]), notes: new Map() })).get(cellId)!
  const rows = looks.rows.filter((row) => row.at.getTime() === at)
  for (const row of rows) await recordLabelNote(tools, header, { id: lookedBackId(row.id), kind: 'LOOKED', cellId, quantity: row.quantity, reason: 'Taken back: the label is looked at again.', bundleId: row.basketId, shipmentId: row.shipmentId })
  return rows.reduce((sum, row) => sum + row.quantity, 0)
}
async function takeBackNumbers(tools: CommandTools, header: LabelHeader, cellId: string, at: number, numbers: Prisma.GarmentSerialWhereInput): Promise<number> {
  const looks = (await looksOfNumbers(tools.tx, cellId, numbers)).filter((look) => look.said?.at.getTime() === at)
  for (const entryId of new Set(looks.map((look) => look.said!.entryId))) {
    const serialIds = looks.filter((look) => look.said!.entryId === entryId).map((look) => look.id)
    await recordLabelNote(tools, header, { id: lookedBackId(entryId), kind: 'LOOKED', cellId, quantity: serialIds.length, serialIds, reason: 'Taken back: the label is looked at again.', bundleId: null })
  }
  return looks.length
}
/** Quality holds the order: nothing is said of its labels until the hold is lifted (the log's own rule). */
async function notHeld(tools: CommandTools, workOrderId: string): Promise<void> {
  const held = await holdOnLabels(tools.tx, tools.context, { workOrderId })
  if (held) throw new DomainError('conflict', held, [{ path: 'refusal/WORK_ORDER_NOT_OPEN', message: held }])
}

async function lookCell(caller: CommandCaller, cellId: string): Promise<LabelHeader> {
  const cell = isUuid(cellId) ? await caller.withClient((db: Reader) => db.workOrderSize.findUnique({ where: { id: cellId }, select: { workOrderId: true } })) : null
  const header = cell && (await caller.withClient((db: Reader) => readHeader(db, cell.workOrderId)))
  if (!header || !mayLook(inspectorOf(caller), header)) throw new NotFoundError('Work order not found.')
  return header
}

/**
 * "The label is on and good": one press for the garments that stood on the card, of the size or of one basket, that went without their label and
 * have it now. The count of the card comes with it: another one means that something happened since, and nobody signs what they did not see. No
 * code: it is a look, as a tick is.
 */
export async function sayLookedAt(caller: CommandCaller, body: { readonly workOrderSizeId: string; readonly bundleId?: string | undefined; readonly shipmentId?: string | undefined; readonly quantity: number }, idempotencyKey?: string) {
  const header = await lookCell(caller, body.workOrderSizeId)
  const system = asTenantSystem(caller)
  const left = await system.withClient((db: Reader) => leftOf(db, [body.workOrderSizeId]))
  const shipment = body.shipmentId ? await system.withClient((db: Reader) => onShipment(db, [body.workOrderSizeId], body.shipmentId!, left)) : null
  const numbers = await numbersOf(caller, header, body)
  const { result } = await command(caller, { name: 'production.labelLookedAt', idempotencyKey, input: { ...body } }, async (tools) => {
    await lockCells(tools, header, [body.workOrderSizeId])
    await notHeld(tools, header.id)
    if (numbers) {
      const open = (await looksOfNumbers(tools.tx, body.workOrderSizeId, numbers)).filter((look) => look.said === null)
      if (open.length !== body.quantity) throw notAsShown(open.length, body.quantity)
      await recordLabelNote(tools, header, { id: newId(), kind: 'LOOKED', cellId: body.workOrderSizeId, quantity: open.length, serialIds: open.map((look) => look.id), reason: IS_ON, bundleId: null })
      return { quantity: open.length, at: toUtcIso(tools.now) }
    }
    const { count: quantity, baskets } = await openLooks(tools.tx, body.workOrderSizeId, left, { basketId: body.bundleId, shipment })
    if (quantity !== body.quantity) throw notAsShown(quantity, body.quantity)
    for (const entry of basketsOfLook(quantity, baskets)) await recordLabelNote(tools, header, { id: newId(), kind: 'LOOKED', cellId: body.workOrderSizeId, quantity: entry.quantity, reason: IS_ON, bundleId: entry.basketId, shipmentId: shipment?.id ?? null })
    return { quantity, at: toUtcIso(tools.now) }
  })
  return result
}

const notAsShown = (now: number, shown: number): ConflictError => new ConflictError(now === 0 ? 'No label of these garments is to be looked at now.' : `${now} garment(s) are to be looked at now, not ${shown}: look at the list again.`, now === 0 ? 'Adesso non c’è nessuna etichetta di questi capi da guardare.' : `I capi da guardare adesso sono ${now}, non ${shown}: riguarda l’elenco.`)

/** Of a style with a number for every garment: the ones that are asked about, read through the tenant's view (the floor's login sees no shipment). null: a style without. */
async function numbersOf(caller: CommandCaller, header: LabelHeader, on: { readonly workOrderSizeId: string; readonly bundleId?: string | undefined; readonly shipmentId?: string | undefined }): Promise<Prisma.GarmentSerialWhereInput | null> {
  if ((await caller.withClient((db: Reader) => readStyle(db, header.styleId)))?.tracking !== 'SERIAL') return null
  if (!on.shipmentId) return on.bundleId ? { bundleId: on.bundleId } : {}
  const rows = await asTenantSystem(caller).withClient((db: Reader) => db.garmentSerial.findMany({ where: { workOrderSizeId: on.workOrderSizeId, shipmentLine: { shipmentId: on.shipmentId! } }, select: { id: true } }))
  return { id: { in: rows.map((row) => row.id) } }
}
async function looksOfNumbers(db: Reader, cellId: string, where: Prisma.GarmentSerialWhereInput): Promise<SerialLook[]> {
  const since = await countedFrom(db, [cellId])
  return serialLooks(db, [cellId], since, new Set((await serialsWithout(db, [cellId], since, {})).map((serial) => serial.id)), where)
}

/**
 * "Not good": the label is printed again, with the reason, and is looked at when it is there. At most as many as stood on the card; of garments
 * with a number of their own, the ones that are named.
 */
export async function printNotGood(caller: CommandCaller, body: { readonly workOrderSizeId: string; readonly bundleId?: string | undefined; readonly shipmentId?: string | undefined; readonly quantity: number; readonly serialIds?: readonly string[] | undefined; readonly reason: string; readonly printerId?: string | undefined }, idempotencyKey?: string): Promise<{ printed: number; problem: boolean; waits: OwedWait[]; /** The prints to fetch as one PDF. */ pdf: string[] }> {
  const header = await lookCell(caller, body.workOrderSizeId)
  if (!mayPrint(inspectorOf(caller), header)) throw new NotFoundError('Work order not found.')
  const { bundleId, shipmentId } = body
  const { lines } = await asTenantSystem(caller).withClient((db: Reader) => labelsOwedOn(db, shipmentId ? { shipmentId } : bundleId ? { bundleId } : { workOrderId: header.id }))
  const line = lines.find((one) => one.workOrderSizeId === body.workOrderSizeId)
  const named = [...new Set(body.serialIds ?? [])]
  if (!line || body.quantity > line.toLook || named.some((id) => !line.looks.some((look) => look.id === id))) throw notAsShown(line?.toLook ?? 0, body.quantity)
  if (line.tracking === 'SERIAL' && named.length !== body.quantity) throw new ValidationError('Say which garment.', [{ path: 'body/serialIds', ...inWords('Name the garments whose label is not good.', 'Indica i capi con l’etichetta che non va bene.') }], 'Indica quale capo.')
  const printer = await pressPrinter(caller, header, body.printerId)
  const stop = await labelStopOf(caller, header, { cellId: body.workOrderSizeId, tracking: line.tracking, printer: printer.refusal, dpi: dpiOf(printer.printer), certificateSaid: false })
  if (stop || !printer.printer) return { printed: 0, problem: !stop, waits: stop ? [{ workOrderSizeId: body.workOrderSizeId, label: stop.wait, labelWhy: labelWhyOf(stop.refusal.why) }] : [], pdf: [] }
  const to = { reason: body.reason, ...(printer.printer.id ? { printerId: printer.printer.id } : {}) }
  if (line.tracking === 'BATCH') {
    const { reprinted, pdf } = await reprintCellLabels(caller, header.id, { workOrderSizeId: body.workOrderSizeId, count: body.quantity, ...to }, idempotencyKey, { checked: true, bundleId })
    return { printed: reprinted.problem === null ? reprinted.count : 0, problem: reprinted.problem !== null, ...once(reprinted.saysOnce === true), waits: [], pdf }
  }
  let printed = 0
  let saysOnce = false
  const pdf: string[] = []
  for (const id of named) {
    const again = await reprintSerial(caller, id, to, idempotencyKey ? `${idempotencyKey}.${id}` : undefined, { checked: true })
    if (again.reprinted.serials.every((serial) => serial.problem === null)) printed += 1
    saysOnce ||= again.reprinted.saysOnce === true
    pdf.push(...again.pdf)
  }
  return { printed, problem: printed < named.length, ...once(saysOnce), waits: [], pdf }
}

/** The undo of it, for what was said at that moment. */
export async function takeBackLookedAt(caller: CommandCaller, body: { readonly workOrderSizeId: string; readonly at: string }, idempotencyKey?: string) {
  const header = await lookCell(caller, body.workOrderSizeId)
  const numbers = await numbersOf(caller, header, { workOrderSizeId: body.workOrderSizeId })
  const { result } = await command(caller, { name: 'production.labelLookedAtUndo', idempotencyKey, input: { ...body } }, async (tools) => {
    await lockCells(tools, header, [body.workOrderSizeId])
    await notHeld(tools, header.id)
    const quantity = numbers ? await takeBackNumbers(tools, header, body.workOrderSizeId, Date.parse(body.at), numbers) : await takeBackLooks(tools, header, body.workOrderSizeId, Date.parse(body.at))
    tools.audit({ recordType: 'WorkOrder', recordId: header.id, companyId: header.companyId, siteId: header.siteId, after: { labelLookedAtUndone: { workOrderSizeId: body.workOrderSizeId, at: body.at, quantity } } })
    return { quantity }
  })
  return result
}
