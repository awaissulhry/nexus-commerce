import type { FactoryDatabase } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { callerFor } from '../../../core/command'
import { defineCron, type CronJob } from '../../../core/cron'
import type { Log } from '../../../core/queue'
import { serverClock, type Clock } from '../../../core/time'
import { activeTenants, asSystem, systemContext } from '../../outbox/system'
import { processFiles, type FilesRuntime } from '../service'
import type { VirusScanner } from './port'
import { SCAN_REASONS } from './rules'
import { scanFile, type ScanOutcome } from './scan'
import { processScanner } from './service'

/**
 * The scan sweep (PLT-245; B-W2a-42): the scheduler's clustered cron `files.scanPending`, every 5 minutes, per ACTIVE
 * tenant in its system context: every upload still held for its scan (QUARANTINED `scan_pending`, scan PENDING) for
 * more than a minute — the scanner or the store did not answer when it was confirmed — is scanned again (scan.ts), at
 * most BATCH per tenant and tick, oldest first. While the scanner is still down the files stay held (nothing changes;
 * one log line). A FAILED scan is not retried here: the scanner could not judge the file, a person decides (Try again,
 * or delete it). Without a scanner (FACTORY_VIRUS_SCAN=off) the tick does nothing.
 *
 * After them, while the scanner answers: what our own people sent while it was silent (AVAILABLE, scan PENDING: rules.ts SCANNED_LATER). These stop nobody, so
 * they are never overdue; one that holds a virus is put into quarantine now.
 *
 * A file that the scanner took and did not survive waits behind all others the next time, and after BREAKS such ends it is FAILED: else one bad file would
 * keep the scanner dead for ever.
 *
 * A file gets more time here than while a person waits; what does not finish in it is FAILED, so one bad file never stands before all others. Files that have
 * waited for an hour make the job fail, in words: Jobs and integrations and Security & health show it, so somebody hears that the scanner is dead.
 */

export interface SweepOptions {
  readonly database: FactoryDatabase
  readonly log: Log
  readonly clock?: Clock
  readonly files?: FilesRuntime
  /** Default: the process's scanner (null: off). */
  readonly scanner?: VirusScanner | null
}

/** `overdue`: the scanner did not answer, and these have waited for longer than OVERDUE_MS. */
export type SweepResult = Readonly<Record<ScanOutcome | 'failed' | 'overdue', number>>

const BATCH = 50
const WAIT_MS = 60_000
const OVERDUE_MS = 60 * 60_000
/** One file's last look: longer than the scanner's own limit for a file and a renewal of its signatures together. */
const LAST_LOOK_MS = 150_000
const BREAKS = 3
const PUT_ASIDE = 'The virus scanner ended each time it read this file.'
/** How often the scanner ended with each file, as long as this process lives. */
const broke = new Map<string, number>()
/** After this no new file begins, so a tick ends before the next one may start. */
const TICK_MS = 80_000

export async function sweepPendingScans(options: SweepOptions): Promise<SweepResult> {
  const counts: Record<ScanOutcome | 'failed' | 'overdue', number> = { scanned: 0, scanner_unavailable: 0, scanner_broke: 0, store_unavailable: 0, not_waiting: 0, failed: 0, overdue: 0 }
  const scanner = options.scanner === undefined ? processScanner() : options.scanner
  if (!scanner) return counts
  const now = (options.clock ?? serverClock).now()
  const began = Date.now()
  const requestId = `files-scan-sweep-${newId()}`
  for (const tenantId of await activeTenants(options.database)) {
    try {
      const waiting = (where: { readonly status: 'QUARANTINED'; readonly quarantineReason: string } | { readonly status: 'AVAILABLE' }) =>
        asSystem(options.database, tenantId, requestId, (client) =>
          client.storedFile.findMany({
            where: { ...where, scanStatus: 'PENDING', updatedAt: { lt: new Date(now.getTime() - WAIT_MS) } },
            select: { id: true, updatedAt: true },
            orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
            take: BATCH,
          }),
        )
      const held = await waiting({ status: 'QUARANTINED', quarantineReason: SCAN_REASONS.pending })
      const pending = [...held, ...(await waiting({ status: 'AVAILABLE' }))].sort((a, b) => (broke.get(a.id) ?? 0) - (broke.get(b.id) ?? 0))
      const caller = callerFor(options.database, systemContext(tenantId, requestId))
      for (const file of pending) {
        if (Date.now() - began > TICK_MS) break
        try {
          const { outcome } = await scanFile(options.files ?? processFiles(), scanner, caller, file.id, { lastMs: LAST_LOOK_MS, ...((broke.get(file.id) ?? 0) >= BREAKS ? { putAside: PUT_ASIDE } : {}) })
          counts[outcome]++
          if (outcome === 'scanner_broke') broke.set(file.id, (broke.get(file.id) ?? 0) + 1)
          else if (outcome !== 'scanner_unavailable' && outcome !== 'store_unavailable') broke.delete(file.id)
          // The scanner is still down: the rest of the tenant's files wait for the next tick.
          if (outcome === 'scanner_unavailable' || outcome === 'scanner_broke') {
            counts.overdue += held.filter((one) => one.updatedAt.getTime() < now.getTime() - OVERDUE_MS).length
            break
          }
        } catch (error) {
          counts.failed++
          options.log.error({ err: error, tenantId, fileId: file.id }, 'a held upload could not be scanned')
        }
      }
    } catch (error) {
      counts.failed++
      options.log.error({ err: error, tenantId }, 'the held uploads of a tenant could not be swept')
    }
  }
  if (counts.scanned + counts.failed + counts.scanner_unavailable + counts.scanner_broke + counts.store_unavailable > 0) options.log.info({ ...counts }, 'held uploads swept')
  if (counts.scanner_unavailable + counts.scanner_broke > 0) options.log.warn({ tenants: counts.scanner_unavailable + counts.scanner_broke }, 'the virus scanner is not answering: uploads stay held')
  return counts
}

/** The scheduler's cron: every 5 minutes. */
export function scanSweepCron(options: SweepOptions): CronJob {
  return defineCron({
    name: 'files.scanPending',
    schedule: '*/5 * * * *',
    lockTtlMs: 240_000,
    async run() {
      const { overdue } = await sweepPendingScans(options)
      if (overdue > 0) throw new Error(`${overdue} file${overdue === 1 ? ' has' : 's have'} waited for the virus scan for more than an hour: the virus scanner does not work.`)
    },
  })
}
