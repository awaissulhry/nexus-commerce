import type { FactoryDatabase } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { callerFor, command, type CommandCaller } from '../../core/command'
import { defineCron, type CronJob } from '../../core/cron'
import type { Log } from '../../core/queue'
import { serverClock, type Clock } from '../../core/time'
import { activeTenants, systemContext } from '../outbox/system'
import { isStorageKey } from './rules'
import { processFiles, type FilesRuntime } from './service'
import { smallKeyOf } from './thumbs/small'

/**
 * A deleted file is gone from the store too: the file itself, the stripped copy of a picture and its small preview
 * (thumbs/strip-copy.ts). The row stays (DELETED, final); its content leaves in two ways:
 *
 *   at once    `removeContent(ids)` after the command that deleted the rows: every delete calls it, or leaves it to the sweep
 *   the sweep  the scheduler's clustered cron `files.sweepDeleted`, once a night, per ACTIVE tenant in its system context:
 *              0. uploads that were announced more than SWEEP.confirmedWithinMs ago and never confirmed are deleted (not those sent in parts, which
 *                 have an end of their own: multipart/expiry.ts). Their bytes may have come: who only sends and never confirms would fill the store;
 *              1. DELETED files whose content was never said to be gone, whoever deleted them, oldest first;
 *              2. removals the store did not do in the last SWEEP.failedDays (the gateway's ledger keeps each one) of an object that no
 *                 file names: a copy made while its file was being deleted. (A copy that was put and never written down, because the
 *                 program stopped between the two, has no such line: no sweep knows it.)
 *
 * That it is gone is one audit row per file, `files.contentRemoved` with the number of objects, so nothing is asked of the store a
 * second time. For a file deleted while it was being uploaded only the sweep says so: the upload may arrive after the delete. A failure is the gateway's ledger row, and it is tried again the next night. Never touched: a file on legal hold or
 * retained, and a file REMOVED from its record (it can be put back). The log says how many, never a name or a key.
 */

export const CONTENT_REMOVED = 'files.contentRemoved'

export const SWEEP = {
  /** Files read and removed together, one command for each part. */
  part: 100,
  /** The most of one tenant in one night: a long backlog takes several. */
  most: 1_000,
  /** Files of one store in a row that keep an object, after which that store is taken for down: its rest waits. Fewer than open the account's circuit. */
  failures: 3,
  /** A delete this fresh is still at work itself, and an upload address lives shorter than this. */
  restMs: 60 * 60_000,
  failedDays: 30,
  confirmedWithinMs: 24 * 60 * 60_000,
} as const

interface Content {
  readonly id: string
  readonly companyId: string | null
  readonly storeAccountId: string
  readonly storageKey: string
  readonly thumbnailKey: string | null
  readonly legalHold: boolean
  readonly retainUntil: Date | null
  /** Null: never confirmed, so its upload may still arrive. */
  readonly availableAt: Date | null
}
const CONTENT = { id: true, companyId: true, storeAccountId: true, storageKey: true, thumbnailKey: true, legalHold: true, retainUntil: true, availableAt: true } as const

/** Every object of a file in the store. A key no upload could have made holds none, and asking the store for it counts as a failed call. */
export const contentKeysOf = (file: Pick<Content, 'storageKey' | 'thumbnailKey'>): string[] =>
  [file.storageKey, ...(file.thumbnailKey ? [file.thumbnailKey, smallKeyOf(file.thumbnailKey)] : [])].filter(isStorageKey)

export interface Removed {
  /** Files whose content is gone now. */
  readonly files: number
  /** Files that keep an object: the next sweep tries again. */
  readonly left: number
}

/** What one run knows of the stores: the keys it asked for, and how many files in a row each store account failed. */
interface Run {
  readonly asked: Set<string>
  readonly failed: Map<string, number>
}
const newRun = (): Run => ({ asked: new Set(), failed: new Map() })

/** Removes these objects of one file or copy. The sweep stops at the first the store does not remove: a store in trouble is not asked three times for one file. */
async function removeKeys(runtime: FilesRuntime, caller: CommandCaller, file: Pick<Content, 'storeAccountId' | 'legalHold' | 'retainUntil'>, keys: readonly string[], now: Date, run: Run, sweep: boolean): Promise<boolean> {
  const before = run.failed.get(file.storeAccountId) ?? 0
  if (before >= SWEEP.failures) return false
  let left = 0
  for (const key of keys) {
    run.asked.add(key)
    await runtime.storage.remove(caller, file.storeAccountId, { key, legalHold: file.legalHold, retainUntil: file.retainUntil }, now).catch(() => left++)
    if (left > 0 && sweep) break
  }
  run.failed.set(file.storeAccountId, left > 0 ? before + 1 : 0)
  return left === 0
}

async function removeRows(runtime: FilesRuntime, caller: CommandCaller, rows: readonly Content[], now: Date, run: Run, sweep: boolean): Promise<Removed> {
  const gone: { readonly row: Content; readonly objects: number }[] = []
  for (const row of rows) {
    const keys = contentKeysOf(row)
    const removed = await removeKeys(runtime, caller, row, keys, now, run, sweep)
    if (removed && (sweep || row.availableAt !== null)) gone.push({ row, objects: keys.length })
  }
  if (gone.length > 0) {
    await command(caller, { name: CONTENT_REMOVED, input: { files: gone.length } }, async ({ audit }) => {
      for (const { row, objects } of gone) audit({ recordType: 'StoredFile', recordId: row.id, companyId: row.companyId, after: { objects } })
      return null
    })
  }
  return { files: gone.length, left: rows.length - gone.length }
}

/**
 * Takes the content of these files out of the store, after the command that deleted them committed. Reads the rows itself: only a DELETED one
 * that is not held loses anything, with the copy that was made until then. Never throws: the rows are DELETED, gone for every
 * caller, and what stays behind is the sweep's.
 */
export async function removeContent(runtime: FilesRuntime, caller: CommandCaller, fileIds: readonly string[], now: Date = runtime.clock.now()): Promise<Removed> {
  try {
    const rows = await caller.withClient((client) => client.storedFile.findMany({ where: { id: { in: [...fileIds] }, status: 'DELETED', legalHold: false, OR: [{ retainUntil: null }, { retainUntil: { lte: now } }] }, select: CONTENT, orderBy: { id: 'asc' } }))
    return await removeRows(runtime, caller, rows, now, newRun(), false)
  } catch {
    return { files: 0, left: fileIds.length }
  }
}

/** Announced long ago and never confirmed; the oldest first. Nobody waits for them, and what must be kept stays. */
const neverConfirmed = (caller: CommandCaller, now: Date) =>
  caller.withClient((client) =>
    client.storedFile.findMany({
      where: { status: 'PENDING_UPLOAD', createdAt: { lt: new Date(now.getTime() - SWEEP.confirmedWithinMs) }, legalHold: false, OR: [{ retainUntil: null }, { retainUntil: { lte: now } }], uploadSessions: { none: { status: 'OPEN' } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: SWEEP.part,
      select: { id: true, companyId: true },
    }),
  )

/** Deletes them in one command (each with its audit row); one that was confirmed at this very moment stays. */
async function giveUp(caller: CommandCaller, rows: readonly { readonly id: string; readonly companyId: string | null }[]): Promise<string[]> {
  const { result } = await command(caller, { name: 'files.neverConfirmed', input: { files: rows.length } }, async ({ tx, audit, now }) => {
    const gone: string[] = []
    for (const row of rows) {
      const { count } = await tx.storedFile.updateMany({ where: { id: row.id, status: 'PENDING_UPLOAD', legalHold: false }, data: { status: 'DELETED', deletedAt: now, version: { increment: 1 } } })
      if (count === 0) continue
      gone.push(row.id)
      audit({ action: 'files.delete', recordType: 'StoredFile', recordId: row.id, companyId: row.companyId, before: { status: 'PENDING_UPLOAD' }, after: { status: 'DELETED' }, reason: 'The upload was announced and never confirmed.' })
    }
    if (gone.length === 0) audit({ recordType: 'StoredFile', recordId: rows[0]!.id, companyId: rows[0]!.companyId, after: { files: 0 } })
    return { gone }
  })
  return result.gone
}

/** DELETED files, not held, whose content was never said to be gone; the next ones after `after`. */
const waiting = (caller: CommandCaller, now: Date, after: string): Promise<Content[]> =>
  caller.withClient(
    (client) => client.$queryRaw<Content[]>`
      SELECT f."id", f."companyId", f."storeAccountId", f."storageKey", f."thumbnailKey", f."legalHold", f."retainUntil", f."availableAt"
        FROM "StoredFile" f
       WHERE f."status" = 'DELETED' AND f."id" > ${after}::uuid AND f."deletedAt" < ${new Date(now.getTime() - SWEEP.restMs)}
         AND NOT f."legalHold" AND (f."retainUntil" IS NULL OR f."retainUntil" <= ${now})
         AND NOT EXISTS (SELECT 1 FROM "AuditLog" a WHERE a."tenantId" = f."tenantId" AND a."recordType" = 'StoredFile' AND a."recordId" = f."id" AND a."action" = ${CONTENT_REMOVED})
       ORDER BY f."id" LIMIT ${SWEEP.part}`,
  )

/** Objects the store did not remove when it was asked, that it has not removed since, and that no file names. */
const nameless = (caller: CommandCaller, now: Date): Promise<{ accountId: string; key: string }[]> =>
  caller.withClient(
    (client) => client.$queryRaw<{ accountId: string; key: string }[]>`
      SELECT DISTINCT c."accountId", c."requestSummary"->>'key' AS "key"
        FROM "IntegrationCall" c
       WHERE c."status" IN ('FAILED', 'TIMED_OUT', 'REFUSED') AND c."operation" = 'files.delete'
         AND c."startedAt" >= ${new Date(now.getTime() - SWEEP.failedDays * 86_400_000)} AND c."startedAt" < ${new Date(now.getTime() - SWEEP.restMs)}
         AND c."requestSummary"->>'key' IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM "IntegrationCall" d WHERE d."tenantId" = c."tenantId" AND d."accountId" = c."accountId" AND d."startedAt" >= c."startedAt"
                            AND d."status" = 'SUCCEEDED' AND d."operation" = 'files.delete' AND d."requestSummary"->>'key' = c."requestSummary"->>'key')
         AND NOT EXISTS (SELECT 1 FROM "StoredFile" f WHERE f."tenantId" = c."tenantId" AND (f."storageKey" = c."requestSummary"->>'key' OR f."thumbnailKey" = c."requestSummary"->>'key'))
       ORDER BY 1, 2 LIMIT ${SWEEP.part}`,
  )

/** The small previews of pictures that are not deleted, in the folders of these keys: a preview is named by its copy only (smallKeyOf). */
async function previewsInUse(caller: CommandCaller, keys: readonly string[]): Promise<Set<string>> {
  if (keys.length === 0) return new Set()
  const folders = [...new Set(keys.map((key) => key.slice(0, key.lastIndexOf('/') + 1)))]
  const rows = await caller.withClient((client) => client.storedFile.findMany({ where: { status: { not: 'DELETED' }, OR: folders.map((folder) => ({ thumbnailKey: { startsWith: folder } })) }, select: { thumbnailKey: true } }))
  return new Set(rows.map((row) => smallKeyOf(row.thumbnailKey!)))
}

export interface SweepOptions {
  readonly database: FactoryDatabase
  readonly log: Log
  readonly clock?: Clock
  readonly files?: FilesRuntime
}

/** One night over every active tenant (the cron's; tests call it directly). */
export async function sweepDeleted(options: SweepOptions): Promise<{ readonly unconfirmed: number; readonly files: number; readonly copies: number; readonly left: number; readonly failed: number }> {
  const now = (options.clock ?? serverClock).now()
  const requestId = `files-sweep-deleted-${newId()}`
  const counts = { unconfirmed: 0, files: 0, copies: 0, left: 0, failed: 0 }
  for (const tenantId of await activeTenants(options.database)) {
    try {
      const runtime = options.files ?? processFiles()
      const caller = callerFor(options.database, systemContext(tenantId, requestId))
      for (let seen = 0; seen < SWEEP.most; ) {
        const rows = await neverConfirmed(caller, now)
        if (rows.length === 0) break
        const ids = await giveUp(caller, rows)
        // Their bytes go at once; that they are gone is said the next night, as for every upload that may still arrive.
        await removeContent(runtime, caller, ids, now)
        counts.unconfirmed += ids.length
        seen += rows.length
        if (ids.length === 0) break
      }
      const run = newRun()
      for (let after = '00000000-0000-0000-0000-000000000000', seen = 0; seen < SWEEP.most; ) {
        const rows = await waiting(caller, now, after)
        if (rows.length === 0) break
        const done = await removeRows(runtime, caller, rows, now, run, true)
        counts.files += done.files
        counts.left += done.left
        seen += rows.length
        after = rows.at(-1)!.id
      }
      const left = await nameless(caller, now)
      const used = await previewsInUse(caller, left.map(({ key }) => key))
      for (const { accountId, key } of left) {
        // A small preview: of a picture in use it stays, of a deleted one it had its turn above.
        if (used.has(key) || run.asked.has(key)) continue
        if (await removeKeys(runtime, caller, { storeAccountId: accountId, legalHold: false, retainUntil: null }, [key], now, run, true)) counts.copies++
        else counts.left++
      }
    } catch (error) {
      counts.failed++
      options.log.error({ err: error, tenantId }, 'the content of deleted files of a tenant could not be swept; tried again the next night')
    }
  }
  if (counts.unconfirmed + counts.files + counts.copies + counts.left > 0) options.log.info({ ...counts }, 'content of deleted files removed from the store; what is left is tried again the next night')
  return counts
}

/** The scheduler's cron: every night at 03:35. */
export const sweepDeletedCron = (options: SweepOptions): CronJob =>
  defineCron({ name: 'files.sweepDeleted', schedule: '35 3 * * *', lockTtlMs: 3_600_000, run: async () => void (await sweepDeleted(options)) })
