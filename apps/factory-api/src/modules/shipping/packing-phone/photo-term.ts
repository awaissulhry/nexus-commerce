import type { FactoryDatabase } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { BOX_PHOTO_AFTER_ARGUMENT_MS, BOX_PHOTO_KEEP_MONTHS, boxPhotosBefore } from '@nexus/factory-domain/shipping/packing/box-photo'
import { callerFor, type CommandCaller } from '../../../core/command'
import { defineCron, type CronJob } from '../../../core/cron'
import type { Log } from '../../../core/queue'
import { serverClock, type Clock } from '../../../core/time'
import { CONTENT_REMOVED, removeContent } from '../../../platform/files/gone'
import { madePapersOf } from '../../../platform/files/made'
import { processFiles } from '../../../platform/files/service'
import { activeTenants, systemContext } from '../../../platform/outbox/system'
import type { Reader } from '../packages/store'
import { removePhotos, takenPhotos } from './photo'

/**
 * The photos packers took of boxes are deleted a year after they were made: each shows a label with a name and an address. Hourly, per tenant in
 * its system scope. Only photos the history names as a packer's: a picture the office gave the floor is another one. Never one on legal hold,
 * retained, shared with the customer by the office or used as a proof of delivery (that one is a paper of the shipment), and never while a
 * complaint, a return or a carrier's problem about the shipment is open, nor for 30 days after it ended. A deleted photo whose picture the store
 * did not give up (it was down) is tried again every hour.
 */

export const BOX_PHOTOS_JOB = 'shipping.purgeBoxPhotos'
const BATCH = 500
/** A photo the store did not take away is tried again this long, and the log says it every hour. */
const TRY_AGAIN_MS = 90 * 24 * 60 * 60_000

/**
 * Of these shipments, those somebody still argues about: an open complaint about the shipment or an order in it, an open return of such an order,
 * an open problem with the carrier, or one that ended less than 30 days ago. Their photos are the proof.
 */
async function argued(db: Reader, shipmentIds: readonly string[], now: Date): Promise<Set<string>> {
  const since = new Date(now.getTime() - BOX_PHOTO_AFTER_ARGUMENT_MS)
  const shipments = await db.shipment.findMany({ where: { id: { in: [...shipmentIds] } }, select: { id: true, salesOrderId: true, lines: { select: { salesOrderLineId: true } } } })
  const lineIds = [...new Set(shipments.flatMap((shipment) => shipment.lines.map((line) => line.salesOrderLineId)))]
  const orderOf = new Map((await db.salesOrderLine.findMany({ where: { id: { in: lineIds } }, select: { id: true, orderId: true } })).map((line) => [line.id, line.orderId]))
  const ordersOf = new Map(shipments.map((shipment) => [shipment.id, new Set([shipment.salesOrderId, ...shipment.lines.flatMap((line) => orderOf.get(line.salesOrderLineId) ?? [])])]))
  const orderIds = [...new Set([...ordersOf.values()].flatMap((orders) => [...orders]))]
  const complaints = await db.complaint.findMany({ where: { AND: [{ OR: [{ status: { not: 'CLOSED' } }, { closedAt: { gte: since } }] }, { OR: [{ shipmentId: { in: [...shipmentIds] } }, { salesOrderId: { in: orderIds } }] }] }, select: { shipmentId: true, salesOrderId: true } })
  const returns = await db.returnAuthorisation.findMany({ where: { OR: [{ status: { notIn: ['CLOSED', 'REJECTED', 'CANCELLED'] } }, { closedAt: { gte: since } }], salesOrderId: { in: orderIds } }, select: { salesOrderId: true } })
  const problems = await db.trackingException.findMany({ where: { OR: [{ resolvedAt: null }, { resolvedAt: { gte: since } }], shipmentId: { in: [...shipmentIds] } }, select: { shipmentId: true } })
  const byShipment = new Set([...complaints.flatMap((row) => row.shipmentId ?? []), ...problems.map((row) => row.shipmentId)])
  const byOrder = new Set([...complaints, ...returns].flatMap((row) => row.salesOrderId ?? []))
  return new Set([...ordersOf].flatMap(([id, orders]) => (byShipment.has(id) || [...orders].some((order) => byOrder.has(order)) ? [id] : [])))
}

/** What a photo's removal asks of its row. */
const PHOTO = { id: true, companyId: true, recordId: true, status: true } as const
const OF_A_BOX = { recordType: 'Shipment', kind: 'PHOTO', floorSiteId: { not: null } } as const

export interface PurgedPhotos {
  readonly deleted: number
  /** Past their term, and kept because somebody argues about the shipment. */
  readonly kept: number
  /** Deleted, but the store still holds a picture of it: tried again. */
  readonly inStore: number
}

/** One tenant: the photos whose term is over, deleted. */
export async function purgeBoxPhotosOf(caller: CommandCaller, now: Date): Promise<PurgedPhotos> {
  let deleted = 0
  let kept = 0
  for (let after: string | null = null; ; ) {
    const { rows, free, held } = await caller.withClient(async (db: Reader) => {
      const found = await db.storedFile.findMany({
        where: { ...OF_A_BOX, status: 'AVAILABLE', partyId: null, availableAt: { lt: boxPhotosBefore(now) }, legalHold: false, OR: [{ retainUntil: null }, { retainUntil: { lte: now } }], ...(after === null ? {} : { id: { gt: after } }) },
        select: PHOTO,
        orderBy: { id: 'asc' },
        take: BATCH,
      })
      const shipmentIds = [...new Set(found.map((row) => row.recordId))]
      const taken = await takenPhotos(db, shipmentIds)
      const made = await madePapersOf(db, found.map((row) => row.id))
      const due = found.filter((row) => taken.has(row.id) && !made.has(row.id))
      const talked = due.length === 0 ? new Set<string>() : await argued(db, [...new Set(due.map((row) => row.recordId))], now)
      return { rows: found, free: due.filter((row) => !talked.has(row.recordId)), held: due.filter((row) => talked.has(row.recordId)).length }
    })
    if (rows.length === 0) break
    if (free.length > 0) await removePhotos(caller, free, { reason: `A photo of a packed box is kept ${BOX_PHOTO_KEEP_MONTHS} months` })
    deleted += free.length
    kept += held
    after = rows.at(-1)!.id
  }
  return { deleted, kept, inStore: await tryStoreAgain(caller, now) }
}

/** The deleted photos of boxes that the history does not know to have left the store. */
async function tryStoreAgain(caller: CommandCaller, now: Date): Promise<number> {
  let left = 0
  for (let after: string | null = null; ; ) {
    const { rows, still } = await caller.withClient(async (db: Reader) => {
      const found = await db.storedFile.findMany({ where: { ...OF_A_BOX, status: 'DELETED', deletedAt: { gte: new Date(now.getTime() - TRY_AGAIN_MS) }, ...(after === null ? {} : { id: { gt: after } }) }, select: PHOTO, orderBy: { id: 'asc' }, take: BATCH })
      const taken = await takenPhotos(db, [...new Set(found.map((row) => row.recordId))])
      const gone = new Set((await db.auditLog.findMany({ where: { recordType: 'StoredFile', recordId: { in: found.map((row) => row.id) }, action: CONTENT_REMOVED }, select: { recordId: true } })).map((row) => row.recordId))
      return { rows: found, still: found.filter((row) => taken.has(row.id) && !gone.has(row.id)) }
    })
    if (rows.length === 0) return left
    if (still.length > 0) left += (await removeContent(processFiles(), caller, still.map((row) => row.id))).left
    after = rows.at(-1)!.id
  }
}

export interface BoxPhotosOptions {
  readonly database: FactoryDatabase
  readonly log: Log
  readonly clock?: Clock
}

/** One tick over every active tenant (the cron's; tests call it directly). */
export async function runPurgeBoxPhotos(options: BoxPhotosOptions): Promise<PurgedPhotos> {
  const now = (options.clock ?? serverClock).now()
  const requestId = `purge-box-photos-${newId()}`
  let deleted = 0
  let kept = 0
  let inStore = 0
  for (const tenantId of await activeTenants(options.database)) {
    try {
      const done = await purgeBoxPhotosOf(callerFor(options.database, systemContext(tenantId, requestId)), now)
      deleted += done.deleted
      kept += done.kept
      inStore += done.inStore
    } catch (error) {
      options.log.error({ err: error, tenantId }, 'the photos of boxes of a tenant could not be purged; tried again next hour')
    }
  }
  if (deleted + kept > 0) options.log.info({ deleted, kept }, 'photos of boxes past their term: deleted, and kept because of a complaint, a return or a carrier problem')
  if (inStore > 0) options.log.warn({ inStore }, 'deleted photos of boxes whose picture the store still holds; tried again next hour')
  return { deleted, kept, inStore }
}

/** The scheduler's cron: every hour at minute 43. */
export const purgeBoxPhotosCron = (options: BoxPhotosOptions): CronJob =>
  defineCron({ name: BOX_PHOTOS_JOB, schedule: '43 * * * *', lockTtlMs: 600_000, run: async () => void (await runPurgeBoxPhotos(options)) })
