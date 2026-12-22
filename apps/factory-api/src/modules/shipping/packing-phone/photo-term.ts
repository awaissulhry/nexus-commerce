import type { FactoryDatabase } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { BOX_PHOTO_KEEP_MONTHS, boxPhotosBefore } from '@nexus/factory-domain/shipping/packing/box-photo'
import { callerFor, type CommandCaller } from '../../../core/command'
import { defineCron, type CronJob } from '../../../core/cron'
import type { Log } from '../../../core/queue'
import { serverClock, type Clock } from '../../../core/time'
import { activeTenants, systemContext } from '../../../platform/outbox/system'
import { removePhotos } from './photo'

/**
 * The photos packers took of boxes are deleted a year after they were made: each shows a label with a name and an address. Hourly, per tenant in
 * its system scope. Never one on legal hold, retained, or shared with the customer by the office: that one is a paper of the shipment.
 */

export const BOX_PHOTOS_JOB = 'shipping.purgeBoxPhotos'
const BATCH = 500

export async function purgeBoxPhotosOf(caller: CommandCaller, now: Date): Promise<number> {
  const due = await caller.withClient((db) =>
    db.storedFile.findMany({
      where: { recordType: 'Shipment', kind: 'PHOTO', status: 'AVAILABLE', floorSiteId: { not: null }, partyId: null, availableAt: { lt: boxPhotosBefore(now) }, legalHold: false, OR: [{ retainUntil: null }, { retainUntil: { lte: now } }] },
      select: { id: true, companyId: true, status: true, storeAccountId: true, storageKey: true, legalHold: true, retainUntil: true },
      orderBy: { id: 'asc' },
      take: BATCH,
    }),
  )
  if (due.length > 0) await removePhotos(caller, due, { reason: `A photo of a packed box is kept ${BOX_PHOTO_KEEP_MONTHS} months` })
  return due.length
}

export interface BoxPhotosOptions {
  readonly database: FactoryDatabase
  readonly log: Log
  readonly clock?: Clock
}

/** One tick over every active tenant (the cron's; tests call it directly). */
export async function runPurgeBoxPhotos(options: BoxPhotosOptions): Promise<{ deleted: number }> {
  const now = (options.clock ?? serverClock).now()
  const requestId = `purge-box-photos-${newId()}`
  let deleted = 0
  for (const tenantId of await activeTenants(options.database)) {
    try {
      deleted += await purgeBoxPhotosOf(callerFor(options.database, systemContext(tenantId, requestId)), now)
    } catch (error) {
      options.log.error({ err: error, tenantId }, 'the photos of boxes of a tenant could not be purged; tried again next hour')
    }
  }
  if (deleted > 0) options.log.info({ deleted }, 'photos of boxes purged after their term')
  return { deleted }
}

/** The scheduler's cron: every hour at minute 43. */
export const purgeBoxPhotosCron = (options: BoxPhotosOptions): CronJob =>
  defineCron({ name: BOX_PHOTOS_JOB, schedule: '43 * * * *', lockTtlMs: 600_000, run: async () => void (await runPurgeBoxPhotos(options)) })
