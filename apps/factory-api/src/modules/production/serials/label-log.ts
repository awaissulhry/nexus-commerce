import { lacksOf } from '@nexus/factory-domain/production/serials/looks'
import { labelledOf, labelledThen, labelsOfBasket, openFailures, splitAsksLabels, type BasketSplit, type LabelNoteKind, type LabelTally, type OfBasket } from '@nexus/factory-domain/production/serials/owed'
import { LABEL_LOG_KINDS, type GarmentTracking, type LabelLogKind } from '@nexus/factory-domain/production/serials/rules'
import type { CommandTools } from '../../../core/command'
import { derivedId } from '../../inventory/unplanned/store'
import { emptiedOf } from './parts'
import type { Reader } from './store'

/**
 * The garment label log (PRD-348: every print and reprint of a garment label, with its reason): the append-only table
 * GarmentLabelPrint (production.prisma; its guards in …_production_garment_labels_guards). An entry is written inside the
 * command that gives the labels (after the serials it names), with its audit row, before any print job is queued; a
 * cell's PRINT entries are the labels its finished garments have. The floor reads and writes its own site's entries,
 * the office every site's (row-level security).
 */

export interface LabelLogDraft {
  readonly id: string
  readonly kind: LabelLogKind | LabelNoteKind
  readonly tracking: GarmentTracking
  readonly companyId: string
  readonly siteId: string
  readonly workOrderId: string
  readonly cellId: string
  readonly quantity: number
  readonly batchNumber: string
  /** BATCH: the basket the labels are for; absent or null: none that is known. */
  readonly bundleId?: string | null
  /** The shipment whose garments were looked at, or that the labels were printed for, or that somebody spoke of. */
  readonly shipmentId?: string | null
  /** SERIAL: the serials printed (given, or printed again). */
  readonly serialIds: readonly string[]
  readonly printerId: string | null
  /** The floor device (null: the office). */
  readonly deviceId: string | null
  /** The office user, or the worker where the site names workers; null at a station site. */
  readonly createdById: string | null
  /** REPRINT, and a note (ELSEWHERE, MISSING): why (required). */
  readonly reason: string | null
}

export interface LabelLogEntry {
  readonly id: string
  readonly kind: LabelLogKind
  readonly tracking: GarmentTracking
  readonly workOrderId: string
  readonly cellId: string
  readonly quantity: number
  readonly batchNumber: string
  readonly serialIds: readonly string[]
  readonly reason: string | null
  readonly printerId: string | null
  readonly deviceId: string | null
  readonly at: Date
  /** FLOOR (printed from a device) or OFFICE: never who. */
  readonly postedBy: 'FLOOR' | 'OFFICE'
}

/** Records one entry inside the printing command, with its audit row. */
export async function recordLabelLog(tools: CommandTools, draft: LabelLogDraft): Promise<void> {
  await tools.tx.garmentLabelPrint.create({
    data: {
      id: draft.id,
      companyId: draft.companyId,
      siteId: draft.siteId,
      workOrderId: draft.workOrderId,
      workOrderSizeId: draft.cellId,
      kind: draft.kind,
      tracking: draft.tracking,
      quantity: draft.quantity,
      batchNumber: draft.batchNumber,
      bundleId: draft.bundleId ?? null,
      shipmentId: draft.shipmentId ?? null,
      serialIds: [...draft.serialIds],
      reason: draft.reason,
      printerId: draft.printerId,
      deviceId: draft.deviceId,
      createdAt: tools.now,
      createdById: draft.createdById,
    },
    select: { id: true },
  })
  tools.audit({
    recordType: 'GarmentLabelPrint',
    recordId: draft.id,
    companyId: draft.companyId,
    siteId: draft.siteId,
    after: { kind: draft.kind, tracking: draft.tracking, workOrderId: draft.workOrderId, workOrderSizeId: draft.cellId, quantity: draft.quantity, batchNumber: draft.batchNumber, ...(draft.bundleId ? { bundleId: draft.bundleId } : {}), ...(draft.shipmentId ? { shipmentId: draft.shipmentId } : {}), serialIds: [...draft.serialIds], printerId: draft.printerId },
    ...(draft.reason ? { reason: draft.reason } : {}),
  })
}

/** The work order's prints and prints again the reader may see, oldest first (inside a command: after the cells' label locks). */
export async function readLabelLog(db: Reader, workOrderId: string): Promise<LabelLogEntry[]> {
  const rows = await db.garmentLabelPrint.findMany({
    where: { workOrderId, kind: { in: [...LABEL_LOG_KINDS] } },
    select: { id: true, kind: true, tracking: true, workOrderId: true, workOrderSizeId: true, quantity: true, batchNumber: true, serialIds: true, reason: true, printerId: true, deviceId: true, createdAt: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind as LabelLogKind,
    tracking: row.tracking,
    workOrderId: row.workOrderId,
    cellId: row.workOrderSizeId,
    quantity: row.quantity,
    batchNumber: row.batchNumber,
    serialIds: row.serialIds ?? [],
    reason: row.reason,
    printerId: row.printerId,
    deviceId: row.deviceId,
    at: row.createdAt,
    postedBy: row.deviceId ? 'FLOOR' : 'OFFICE',
  }))
}

// ---- the garments that have their label -------------------------------------------------------------------------------------------

/** The print jobs of a cell's own labels, as serials/labels queues them. */
export const CELL_JOBS = { recordType: 'WorkOrderSize', labelKind: 'GARMENT' } as const
/** A job that failed and that nobody printed again from the printer's own list. */
export const FAILED_JOB = { status: 'FAILED', reprints: { none: { status: { not: 'FAILED' } } } } as const

/** From when each cell's garments are owed a label (WorkOrderSize.labelsCountedFrom); a cell that is not in it counts every garment. */
export async function countedFrom(db: Reader, cellIds: readonly string[]): Promise<Map<string, Date>> {
  const cells = await db.workOrderSize.findMany({ where: { id: { in: [...cellIds] }, labelsCountedFrom: { not: null } }, select: { id: true, labelsCountedFrom: true } })
  return new Map(cells.map((cell) => [cell.id, cell.labelsCountedFrom!]))
}

/** Per cell counted from a moment: what counts as labelled from the time before it (factory-domain labelledThen). */
async function labelledUntil(db: Reader, since: ReadonlyMap<string, Date>): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  if (since.size === 0) return out
  const latest = new Date(Math.max(...[...since.values()].map((at) => at.getTime())))
  const releases = await db.qualityRelease.findMany({ where: { workOrderSizeId: { in: [...since.keys()] }, releasedAt: { lt: latest } }, select: { workOrderSizeId: true, quantity: true, releasedAt: true, reversals: { select: { quantity: true, reversedAt: true } } } })
  const prints = await db.garmentLabelPrint.findMany({ where: { workOrderSizeId: { in: [...since.keys()] }, kind: 'PRINT', createdAt: { lt: latest } }, select: { workOrderSizeId: true, quantity: true, createdAt: true } })
  for (const [id, from] of since) {
    const own = releases.filter((row) => row.workOrderSizeId === id && row.releasedAt < from)
    const net = (until: Date | null) => own.reduce((sum, row) => sum + row.quantity - row.reversals.reduce((back, entry) => (until === null || entry.reversedAt < until ? back + entry.quantity : back), 0), 0)
    out.set(id, labelledThen({ released: net(null), releasedThen: net(from), printed: prints.filter((row) => row.workOrderSizeId === id && row.createdAt < from).reduce((sum, row) => sum + row.quantity, 0) }))
  }
  return out
}

/** The note that says that a new print paid for a failed job: once for each job, found by its id. */
const failureNoteId = (jobId: string): string => derivedId(`label-job|${jobId}`)
/** The print job of a log entry's labels: found by the entry, so a failure is known to be on that entry's basket. */
export const jobOfEntry = (entryId: string): string => derivedId(`label-print-job|${entryId}`)

/**
 * What a BATCH style's label log and its print jobs say of each cell (factory-domain production/serials/owed). A cell that was there before
 * labels were counted here: its log and its jobs from that moment on, and what stood until then.
 */
export async function labelTallies(db: Reader, cellIds: readonly string[]): Promise<Map<string, LabelTally>> {
  const ids = [...new Set(cellIds)]
  if (ids.length === 0) return new Map()
  const since = await countedFrom(db, ids)
  const counts = (cellId: string, at: Date) => at >= (since.get(cellId) ?? at)
  const then = await labelledUntil(db, since)
  const rows = (await db.garmentLabelPrint.findMany({ where: { workOrderSizeId: { in: ids }, kind: { not: 'LOOKED' } }, select: { id: true, workOrderSizeId: true, kind: true, quantity: true, bundleId: true, shipmentId: true, createdAt: true } })).filter((row) => counts(row.workOrderSizeId, row.createdAt))
  const emptied = await emptiedOf(db, rows.map((row) => row.shipmentId))
  const log = rows.map((row) => (row.shipmentId !== null && emptied.has(row.shipmentId) ? { ...row, shipmentId: null } : row))
  const noted = new Set(log.filter((row) => row.kind === 'MISSING').map((row) => row.id))
  const entryOfJob = new Map(log.map((row) => [jobOfEntry(row.id), row]))
  const jobs = (await db.printJob.findMany({ where: { ...CELL_JOBS, recordId: { in: ids } }, select: { id: true, recordId: true, copies: true, createdAt: true, status: true, reprints: { where: { status: { not: 'FAILED' } }, select: { id: true }, take: 1 } } })).filter((job) => counts(job.recordId, job.createdAt))
  const splits = await splitsOf(db, ids)
  // A failed job that a new print paid for: its labels were missing from its own moment on.
  const paidAt = new Map(jobs.filter((job) => noted.has(failureNoteId(job.id))).map((job) => [failureNoteId(job.id), job.createdAt.getTime()]))
  const failed = jobs.filter((job) => job.status === 'FAILED' && job.reprints.length === 0 && !noted.has(failureNoteId(job.id)))
  return new Map(
    ids.map((id) => {
      const own = log.filter((row) => row.workOrderSizeId === id)
      return [
        id,
        {
          log: own.filter((row) => row.kind !== 'REPRINT').map((row) => ({ at: paidAt.get(row.id) ?? row.createdAt.getTime(), quantity: row.kind === 'MISSING' ? -row.quantity : row.quantity, basketId: row.bundleId, shipmentId: row.shipmentId, said: row.kind === 'ELSEWHERE' || (row.kind === 'MISSING' && !paidAt.has(row.id)) })),
          renewed: own.filter((row) => row.kind === 'REPRINT' || paidAt.has(row.id)).map((row) => ({ at: row.createdAt.getTime(), quantity: row.quantity, basketId: row.bundleId })),
          again: own.filter((row) => row.kind === 'REPRINT').map((row) => ({ at: row.createdAt.getTime(), quantity: row.quantity })),
          failed: failed.filter((job) => job.recordId === id).map((job) => ({ id: job.id, at: job.createdAt.getTime(), quantity: job.copies, basketId: entryOfJob.get(job.id)?.bundleId ?? null, shipmentId: entryOfJob.get(job.id)?.shipmentId ?? null })),
          then: then.get(id) ?? 0,
          splits: splits.get(id) ?? [],
        },
      ]
    }),
  )
}

/** The garments of each cell that went into a basket of their own, and back when that one was voided (production/bundles/split). */
async function splitsOf(db: Reader, cellIds: readonly string[]): Promise<Map<string, BasketSplit[]>> {
  const off = await db.bundle.findMany({ where: { workOrderSizeId: { in: [...cellIds] }, parentBundleId: { not: null } }, select: { id: true, workOrderSizeId: true, parentBundleId: true, quantity: true, labelsTaken: true, createdAt: true, voidedAt: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  if (off.length === 0) return new Map()
  const whole = new Map((await db.bundle.findMany({ where: { id: { in: off.map((basket) => basket.parentBundleId!) } }, select: { id: true, quantity: true } })).map((basket) => [basket.id, basket.quantity]))
  const out = new Map<string, BasketSplit[]>()
  off.forEach((basket, index) => {
    const parentId = basket.parentBundleId!
    // A basket keeps the quantity it was cut with: what is in it is that, less what went off it and was not voided by then.
    const gone = off.slice(0, index + 1).filter((other) => other.parentBundleId === parentId && (other.voidedAt === null || other.voidedAt > basket.createdAt)).reduce((sum, other) => sum + other.quantity, 0)
    const own: BasketSplit[] = [{ at: basket.createdAt.getTime(), from: parentId, to: basket.id, stays: Math.max(0, (whole.get(parentId) ?? 0) - gone), took: basket.labelsTaken }]
    if (basket.voidedAt) own.push({ at: basket.voidedAt.getTime(), from: basket.id, to: parentId, stays: 0 })
    out.set(basket.workOrderSizeId, [...(out.get(basket.workOrderSizeId) ?? []), ...own])
  })
  return out
}

/**
 * Garments go off a basket (production/bundles/split), inside its command: whether somebody has to say how many of them have their label, and
 * between which numbers (factory-domain splitAsksLabels). A style with a serial for each garment knows it by the serial.
 */
export async function labelsAtSplit(db: Reader, basket: { readonly id: string; readonly cellId: string; readonly tracking: GarmentTracking; readonly live: number; readonly quantity: number }) {
  if (basket.tracking !== 'BATCH') return null
  return splitAsksLabels({ live: basket.live, quantity: basket.quantity, labels: labelsOfBasket((await labelTallies(db, [basket.cellId])).get(basket.cellId)!, basket.id) })
}

/** Per cell of a BATCH style: the garments that have their label, printed here or from elsewhere, released or not. */
export async function labelledPerCell(db: Reader, cellIds: readonly string[]): Promise<Map<string, number>> {
  return new Map([...(await labelTallies(db, cellIds))].map(([id, tally]) => [id, labelledOf(tally)]))
}

/** Per cell: what was released, and (less) what was taken back, each with its moment and its basket. */
export async function releaseEvents(db: Reader, cellIds: readonly string[]): Promise<Map<string, OfBasket[]>> {
  const ids = [...new Set(cellIds)]
  const rows = await db.qualityRelease.findMany({ where: { workOrderSizeId: { in: ids } }, select: { workOrderSizeId: true, bundleId: true, quantity: true, releasedAt: true, reversals: { select: { quantity: true, reversedAt: true } } } })
  return new Map(
    ids.map((id) => [
      id,
      rows
        .filter((row) => row.workOrderSizeId === id)
        .flatMap((row) => [{ at: row.releasedAt.getTime(), quantity: row.quantity, basketId: row.bundleId }, ...row.reversals.map((entry) => ({ at: entry.reversedAt.getTime(), quantity: -entry.quantity, basketId: row.bundleId }))]),
    ]),
  )
}

/**
 * The labels of a cell when `press` more of its garments are released (of one basket, or of a lot).
 *
 *   lacks   what these garments lack themselves: the release asks for these, and for no label that another basket was released without
 *   owed    all that is owed then, theirs and the others': a press with a printer prints them together
 *
 * The LABELS check of a release, the basket's press and every page that says what is owed count with this one.
 */
export async function labelsAfter(db: Reader, cellId: string, press: { readonly basketId: string | null; readonly garments: number }): Promise<{ readonly lacks: number; readonly owed: number }> {
  return lacksOf((await labelTallies(db, [cellId])).get(cellId)!, (await releaseEvents(db, [cellId])).get(cellId)!, press)
}

/**
 * Before new labels of a cell are printed (inside the command, the cell's labels locked): each failed job that stands open is paid for by them,
 * and the log says so. The job counts no more, also when somebody sends it again: a failure is never paid twice.
 */
export async function payFailedPrints(tools: CommandTools, draft: Omit<LabelLogDraft, 'id' | 'kind' | 'quantity' | 'reason' | 'serialIds' | 'tracking' | 'bundleId' | 'shipmentId'>): Promise<void> {
  const tally = (await labelTallies(tools.tx, [draft.cellId])).get(draft.cellId)!
  for (const job of openFailures(tally)) await recordLabelLog(tools, { ...draft, id: failureNoteId(job.id), kind: 'MISSING', tracking: 'BATCH', quantity: job.quantity, bundleId: job.basketId, shipmentId: job.shipmentId ?? null, serialIds: [], reason: 'The printer did not print them: they are printed anew.' })
}

// ---- B-W2b-259 (MES-140): labels of a print that did not end on a garment ------------------------------------------------

/**
 * Spoiled and returned labels (B-W2b-218's append-only GarmentLabelSpoil): rows of a print (its company, site and work
 * order), SPOILED with the reason in words or RETURNED. Written inside the command that logs them (compliance/label-artwork
 * reconciliation.ts), each with its audit row; the database keeps a print's spoiled + returned at most its quantity. The
 * floor reads and writes its own site's rows, the office every site's (row-level security).
 */
export interface LabelSpoilDraft {
  readonly id: string
  readonly companyId: string
  readonly siteId: string
  readonly workOrderId: string
  readonly printId: string
  readonly kind: 'SPOILED' | 'RETURNED'
  readonly quantity: number
  readonly reason: string | null
  /** The office user, or the worker where the site names workers; null at a station site. */
  readonly createdById: string | null
}

export interface LabelSpoilEntry {
  readonly id: string
  readonly printId: string
  readonly kind: 'SPOILED' | 'RETURNED'
  readonly quantity: number
  readonly reason: string | null
  readonly at: Date
}

/** Records one row inside the logging command, with its audit row (never who on the floor: the row's createdById says it where the site names workers). */
export async function recordLabelSpoil(tools: CommandTools, draft: LabelSpoilDraft): Promise<void> {
  await tools.tx.garmentLabelSpoil.create({
    data: {
      id: draft.id,
      companyId: draft.companyId,
      siteId: draft.siteId,
      workOrderId: draft.workOrderId,
      printId: draft.printId,
      kind: draft.kind,
      quantity: draft.quantity,
      reason: draft.reason,
      createdAt: tools.now,
      createdById: draft.createdById,
    },
    select: { id: true },
  })
  tools.audit({
    recordType: 'GarmentLabelSpoil',
    recordId: draft.id,
    companyId: draft.companyId,
    siteId: draft.siteId,
    after: { kind: draft.kind, workOrderId: draft.workOrderId, printId: draft.printId, quantity: draft.quantity },
    ...(draft.reason ? { reason: draft.reason } : {}),
  })
}

/** The work order's spoiled and returned labels the reader may see, oldest first. */
export async function readLabelSpoils(db: Reader, workOrderId: string): Promise<LabelSpoilEntry[]> {
  const rows = await db.garmentLabelSpoil.findMany({
    where: { workOrderId },
    select: { id: true, printId: true, kind: true, quantity: true, reason: true, createdAt: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  return rows.map((row) => ({ id: row.id, printId: row.printId, kind: row.kind, quantity: row.quantity, reason: row.reason, at: row.createdAt }))
}
