import type { FactoryDatabase } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { callerFor, command, type CommandCaller } from '../../../core/command'
import { defineCron, type CronJob } from '../../../core/cron'
import type { Log } from '../../../core/queue'
import { serverClock, type Clock } from '../../../core/time'
import { processFiles, type FilesRuntime } from '../../files/service'
import { activeTenants, systemContext, tenantOf } from '../../outbox/system'

/**
 * B-W2b-GF1 (G274; GDPR art. 5(1)(e)): a person's data package is deleted on its date. The package (requests/package.ts) is
 * made with `StoredFile.deleteAfter` = PACKAGE_KEEP_DAYS after it was made; the scheduler's clustered cron
 * `privacy.purgePackages` (hourly at minute 41), per ACTIVE tenant in its system scope, DELETEs every package whose day came —
 * never one on legal hold or retained (the database refuses it too) — in ONE command with one audit row per file, then removes
 * its object from the store (best effort: a row DELETED is gone for every caller, an object left behind is removed again by the
 * store's own sweep). The request keeps its record of what was sent (the audit row of PACKAGE_READY: sections, files, checksum);
 * a download after the day answers PACKAGE_DELETED in words, and an open request may collect again.
 */

export const PURGE_PACKAGES_JOB = 'privacy.purgePackages'
export const PURGE_PACKAGES_SCHEDULE = '41 * * * *'

const BATCH = 500
const FILE_COLUMNS = { id: true, companyId: true, recordId: true, status: true, storeAccountId: true, storageKey: true, retainUntil: true, deleteAfter: true } as const

export interface PurgePackagesOptions {
  readonly database: FactoryDatabase
  readonly log: Log
  readonly clock?: Clock
  /** The file store (tests); by default the process's. */
  readonly files?: FilesRuntime
}

/** One tenant: the packages whose day came, deleted (the cron's work; tests call it). */
export async function purgePackagesOf(caller: CommandCaller, files: FilesRuntime | null, now: Date): Promise<number> {
  const due = await caller.withClient((db) =>
    db.storedFile.findMany({
      where: { recordType: 'DataRequest', deleteAfter: { lte: now }, status: { not: 'DELETED' }, legalHold: false, OR: [{ retainUntil: null }, { retainUntil: { lte: now } }] },
      select: FILE_COLUMNS,
      orderBy: { id: 'asc' },
      take: BATCH,
    }),
  )
  if (due.length === 0) return 0
  await command(caller, { name: 'privacy.purgePackages', input: { at: toUtcIso(now), files: due.length } }, async ({ tx, audit, now: at }) => {
    for (const row of due) {
      await tx.storedFile.update({ where: { id: row.id }, data: { status: 'DELETED', deletedAt: at }, select: { id: true } })
      audit({ action: 'files.delete', recordType: 'StoredFile', recordId: row.id, companyId: row.companyId, before: { status: row.status }, after: { status: 'DELETED', requestId: row.recordId }, reason: "A person's data package: its delete date came (GDPR art. 5(1)(e))." })
    }
    return null
  })
  if (files) {
    for (const row of due) {
      // The row is DELETED: an object left behind is invisible, removed again by a later sweep.
      await files.storage.remove(caller, row.storeAccountId, { key: row.storageKey, legalHold: false, retainUntil: row.retainUntil }, now).catch(() => undefined)
    }
  }
  return due.length
}

/** The mark of a file whose object left the store (an audit row of the file): it is not asked again. */
const OBJECT_REMOVED = 'privacy.hurtCallFilesRemoved'
const FILES_PAGE = 200

/**
 * The photos and voice notes of the calls for a hurt person whose health was erased (../retention/rules/hurt-calls.ts): the rows are DELETED
 * by the sweep, this takes the objects out of the store. All of them, page by page, however long ago; one that left the store is marked and
 * never asked again; one the store did not give up is logged and asked again next hour, and holds up no other. How many left.
 */
export async function removeHurtCallFiles(caller: CommandCaller, files: FilesRuntime, now: Date, log?: Pick<Log, 'error'>): Promise<number> {
  let removed = 0
  let after: string | null = null
  do {
    const page: { readonly due: readonly { id: string; companyId: string | null; recordId: string; storeAccountId: string; storageKey: string; thumbnailKey: string | null }[]; readonly next: string | null } = await caller.withClient(async (db) => {
      const found = await db.storedFile.findMany({
        where: { recordType: 'HelpCall', status: 'DELETED', ...(after === null ? {} : { id: { gt: after } }) },
        select: { id: true, companyId: true, recordId: true, storeAccountId: true, storageKey: true, thumbnailKey: true },
        orderBy: { id: 'asc' },
        take: FILES_PAGE,
      })
      const erased = new Set((await db.helpCall.findMany({ where: { id: { in: [...new Set(found.map((row) => row.recordId))] }, healthErasedAt: { not: null } }, select: { id: true } })).map((row) => row.id))
      const gone = new Set((await db.auditLog.findMany({ where: { recordType: 'StoredFile', recordId: { in: found.map((row) => row.id) }, action: OBJECT_REMOVED }, select: { recordId: true } })).map((row) => row.recordId))
      return { due: found.filter((row) => erased.has(row.recordId) && !gone.has(row.id)), next: found.length === FILES_PAGE ? found.at(-1)!.id : null }
    })
    const left: typeof page.due[number][] = []
    for (const row of page.due) {
      try {
        for (const key of [row.storageKey, row.thumbnailKey]) if (key) await files.storage.remove(caller, row.storeAccountId, { key, legalHold: false, retainUntil: null }, now)
        left.push(row)
      } catch (error) {
        log?.error({ err: error, tenantId: tenantOf(caller), fileId: row.id }, 'a file of an erased call for a hurt person is still in the store; asked again next hour')
      }
    }
    if (left.length > 0) {
      await command(caller, { name: OBJECT_REMOVED, input: { at: toUtcIso(now), files: left.length } }, async ({ audit }) => {
        for (const row of left) audit({ action: OBJECT_REMOVED, recordType: 'StoredFile', recordId: row.id, companyId: row.companyId, after: { object: 'removed' } })
        return null
      })
    }
    removed += left.length
    after = page.next
  } while (after !== null)
  return removed
}

/** One tick over every active tenant (the cron's; tests call it directly). */
export async function runPurgePackages(options: PurgePackagesOptions): Promise<{ deleted: number }> {
  const now = (options.clock ?? serverClock).now()
  const requestId = `purge-packages-${newId()}`
  let files: FilesRuntime | null = options.files ?? null
  if (!files) {
    try {
      files = processFiles()
    } catch {
      files = null
    }
  }
  let deleted = 0
  for (const tenantId of await activeTenants(options.database)) {
    const caller = callerFor(options.database, systemContext(tenantId, requestId))
    try {
      deleted += await purgePackagesOf(caller, files, now)
      if (files) await removeHurtCallFiles(caller, files, now, options.log)
    } catch (error) {
      options.log.error({ err: error, tenantId }, 'the data packages of a tenant could not be purged; tried again next hour')
    }
  }
  if (deleted > 0) options.log.info({ deleted }, 'data packages purged on their date')
  return { deleted }
}

/** The scheduler's cron: every hour at minute 41. */
export function purgePackagesCron(options: PurgePackagesOptions): CronJob {
  return defineCron({
    name: PURGE_PACKAGES_JOB,
    schedule: PURGE_PACKAGES_SCHEDULE,
    lockTtlMs: 600_000,
    async run() {
      await runPurgePackages(options)
    },
  })
}
