import type { FactoryDatabase } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { BOX_PHOTO_KEEP_MONTHS, boxPhotosBefore } from '@nexus/factory-domain/shipping/packing/box-photo'
import { callerFor, type CommandCaller } from '../../../core/command'
import { defineCron, type CronJob } from '../../../core/cron'
import type { Log } from '../../../core/queue'
import { serverClock, type Clock } from '../../../core/time'
import { activeTenants, systemContext } from '../../../platform/outbox/system'
import type { Reader } from '../packages/store'
import { removePhotos } from './photo'

/**
 * The photos packers took of boxes are deleted a year after they were made: each shows a label with a name and an address. Hourly, per tenant in
 * its system scope. Never one on legal hold, retained, or shared with the customer by the office (that one is a paper of the shipment), and never
 * while a complaint, a return or a carrier's problem about the shipment is open.
 */

export const BOX_PHOTOS_JOB = 'shipping.purgeBoxPhotos'
const BATCH = 500

/**
 * Of these shipments, those somebody still argues about: an open complaint about the shipment or an order in it, an open return of such an order,
 * an open problem with the carrier. Their photos are the proof, so they stay until it is closed.
 */
async function argued(db: Reader, shipmentIds: readonly string[]): Promise<Set<string>> {
  const shipments = await db.shipment.findMany({ where: { id: { in: [...shipmentIds] } }, select: { id: true, salesOrderId: true, lines: { select: { salesOrderLineId: true } } } })
  const lineIds = [...new Set(shipments.flatMap((shipment) => shipment.lines.map((line) => line.salesOrderLineId)))]
  const orderOf = new Map((await db.salesOrderLine.findMany({ where: { id: { in: lineIds } }, select: { id: true, orderId: true } })).map((line) => [line.id, line.orderId]))
  const ordersOf = new Map(shipments.map((shipment) => [shipment.id, new Set([shipment.salesOrderId, ...shipment.lines.flatMap((line) => orderOf.get(line.salesOrderLineId) ?? [])])]))
  const orderIds = [...new Set([...ordersOf.values()].flatMap((orders) => [...orders]))]
  const complaints = await db.complaint.findMany({ where: { status: { not: 'CLOSED' }, OR: [{ shipmentId: { in: [...shipmentIds] } }, { salesOrderId: { in: orderIds } }] }, select: { shipmentId: true, salesOrderId: true } })
  const returns = await db.returnAuthorisation.findMany({ where: { status: { notIn: ['CLOSED', 'REJECTED', 'CANCELLED'] }, salesOrderId: { in: orderIds } }, select: { salesOrderId: true } })
  const problems = await db.trackingException.findMany({ where: { resolvedAt: null, shipmentId: { in: [...shipmentIds] } }, select: { shipmentId: true } })
  const byShipment = new Set([...complaints.flatMap((row) => row.shipmentId ?? []), ...problems.map((row) => row.shipmentId)])
  const byOrder = new Set([...complaints, ...returns].flatMap((row) => row.salesOrderId ?? []))
  return new Set([...ordersOf].flatMap(([id, orders]) => (byShipment.has(id) || [...orders].some((order) => byOrder.has(order)) ? [id] : [])))
}

/** One tenant: the photos whose term is over, deleted; how many went and how many stay because somebody still argues about the shipment. */
export async function purgeBoxPhotosOf(caller: CommandCaller, now: Date): Promise<{ readonly deleted: number; readonly kept: number }> {
  let deleted = 0
  let kept = 0
  for (let after: string | null = null; ; ) {
    const { due, held } = await caller.withClient(async (db: Reader) => {
      const rows = await db.storedFile.findMany({
        where: { recordType: 'Shipment', kind: 'PHOTO', status: 'AVAILABLE', floorSiteId: { not: null }, partyId: null, availableAt: { lt: boxPhotosBefore(now) }, legalHold: false, OR: [{ retainUntil: null }, { retainUntil: { lte: now } }], ...(after === null ? {} : { id: { gt: after } }) },
        select: { id: true, companyId: true, recordId: true, status: true, storeAccountId: true, storageKey: true, legalHold: true, retainUntil: true },
        orderBy: { id: 'asc' },
        take: BATCH,
      })
      return { due: rows, held: rows.length === 0 ? new Set<string>() : await argued(db, [...new Set(rows.map((row) => row.recordId))]) }
    })
    if (due.length === 0) return { deleted, kept }
    const free = due.filter((row) => !held.has(row.recordId))
    if (free.length > 0) await removePhotos(caller, free, { reason: `A photo of a packed box is kept ${BOX_PHOTO_KEEP_MONTHS} months` })
    deleted += free.length
    kept += due.length - free.length
    after = due.at(-1)!.id
  }
}

export interface BoxPhotosOptions {
  readonly database: FactoryDatabase
  readonly log: Log
  readonly clock?: Clock
}

/** One tick over every active tenant (the cron's; tests call it directly). */
export async function runPurgeBoxPhotos(options: BoxPhotosOptions): Promise<{ deleted: number; kept: number }> {
  const now = (options.clock ?? serverClock).now()
  const requestId = `purge-box-photos-${newId()}`
  let deleted = 0
  let kept = 0
  for (const tenantId of await activeTenants(options.database)) {
    try {
      const done = await purgeBoxPhotosOf(callerFor(options.database, systemContext(tenantId, requestId)), now)
      deleted += done.deleted
      kept += done.kept
    } catch (error) {
      options.log.error({ err: error, tenantId }, 'the photos of boxes of a tenant could not be purged; tried again next hour')
    }
  }
  if (deleted + kept > 0) options.log.info({ deleted, kept }, 'photos of boxes past their term: deleted, and kept because a complaint, a return or a carrier problem is open')
  return { deleted, kept }
}

/** The scheduler's cron: every hour at minute 43. */
export const purgeBoxPhotosCron = (options: BoxPhotosOptions): CronJob =>
  defineCron({ name: BOX_PHOTOS_JOB, schedule: '43 * * * *', lockTtlMs: 600_000, run: async () => void (await runPurgeBoxPhotos(options)) })
