import type { Prisma } from '@nexus/factory-db'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { command, StaleVersionError, type CommandCaller, type CommandTools } from '../../../core/command'
import { gatewayAccount, GatewayCallFailed, GatewayRefusal } from '../../gateway/gateway'
import { processGateway } from '../../gateway/service'
import type { FileView } from '../contract'
import { tenantOf, viewOf } from '../files' // B-SA-002: tenantOf
import type { FilesRuntime } from '../service'
import { ScannerBrokeError, ScanNotFinishedError, ScannerUnavailableError, type ScanVerdict, type VirusScanner } from './port'
import { turns } from '../opens'
import { retryChange, scansLater, verdictChange, waitsForScan, type ScanStatus } from './rules'
import { supersedeEarlierVersions } from '../versions/supersede'
import { fileLivePartyId } from '../record-scope' // B-SA-002

/**
 * The virus scan of a confirmed upload (PLT-245; B-W2a-42), OUTSIDE any transaction like every store call:
 *
 *   1. the file's row as the caller sees it (office or system: the files platform's own callers);
 *   2. FAILED and held → files.rescan moves it back to PENDING (the person's Try again, audited);
 *   3. its bytes from the store (one gateway call, files.read) → the scanner;
 *   4. files.recordScan: ONE command on the StoredFile (its version is the lock) writes the verdict (rules.ts) with its
 *      audit row, and `file.available` when it became AVAILABLE. A verdict another scan recorded meanwhile wins.
 * The scanner or the store not answering changes nothing: the file stays held (QUARANTINED, PENDING) and the answer
 * says so (`outcome`); the person tries again, or the sweep (sweep.ts) scans it when the scanner is back. Never CLEAN by
 * default. The same when the scan did not finish while a person waited: the sweep gives it more time, and says FAILED when that is not enough.
 */

/** `scanner_broke`: the scanner took this file and ended without an answer. */
export type ScanOutcome = 'scanned' | 'scanner_unavailable' | 'scanner_broke' | 'store_unavailable' | 'not_waiting'

export interface ScanPatience {
  /** The last look: a scan that does not finish in this time is FAILED, and a person decides. Without it the file goes on waiting. */
  readonly lastMs?: number
  /** The scanner is not asked again about this file: it is FAILED, with these words. */
  readonly putAside?: string
}

/** A large file stands in memory while it is scanned, so one of them at a time; a photo waits for nobody. */
const LARGE_SCAN = 25 * 1_048_576
const oneLarge = turns()

/** The files that the scanner took and did not survive, as long as this process lives. */
const endedIt = new Set<string>()

const failed = (scanner: VirusScanner, finding: string): ScanVerdict => ({ verdict: 'FAILED', engine: scanner.kind === 'clamav' ? 'ClamAV' : 'Fake scanner', finding })

async function judge(scanner: VirusScanner, bytes: Buffer, { lastMs, putAside }: ScanPatience): Promise<ScanVerdict> {
  if (putAside) return failed(scanner, putAside)
  try {
    return await scanner.scan(bytes, lastMs)
  } catch (error) {
    if (lastMs !== undefined && error instanceof ScanNotFinishedError) return failed(scanner, error.message)
    throw error
  }
}

const SELECT = {
  id: true,
  companyId: true,
  recordType: true,
  recordId: true,
  kind: true,
  originalName: true,
  contentType: true,
  sizeBytes: true,
  sha256: true,
  storeAccountId: true,
  storageKey: true,
  status: true,
  visibility: true,
  floorSiteId: true,
  partyId: true,
  retainUntil: true,
  legalHold: true,
  quarantineReason: true,
  scanStatus: true,
  scannedAt: true,
  scanEngine: true,
  scanFinding: true,
  availableAt: true,
  deletedAt: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  // B-W2b-160 (COL-046): the version, so a scanned file's view says which version it is.
  versionNo: true,
  supersededAt: true,
  seriesId: true,
  sourceFileId: true,
  // B-CP-014 (fix wave cp-fx8): a scanned file's view says it shows prices, as every other file view does (files.ts SELECT_FOR):
  // with a scanner, the upload's confirm answers through this view, and a file ticked "shows prices" came back without its mark.
  priced: true,
  // B-TH-083 (fix wave cp-fx8): and whether it is a measurement sheet, as every other file view says (files.ts SELECT_FOR CATEGORY).
  category: true,
} as const satisfies Prisma.StoredFileSelect

type ScanRow = Prisma.StoredFileGetPayload<{ select: typeof SELECT }>

const readRow = async (caller: CommandCaller, fileId: string): Promise<ScanRow> => {
  const row = await caller.withClient((client) => client.storedFile.findUnique({ where: { id: fileId }, select: SELECT }))
  if (!row) throw new NotFoundError('File not found.')
  return row
}

const scanned = (row: Pick<ScanRow, 'status' | 'scanStatus' | 'quarantineReason'>) => ({ status: row.status, scanStatus: row.scanStatus as ScanStatus, quarantineReason: row.quarantineReason })

/** A fresh server key: a scan is never a replay of a request (the file's state makes it safe to repeat). */
const scanKey = (fileId: string) => `files-scan.${fileId}.${newId()}`

/** files.rescan: a held FAILED file back to PENDING. */
async function retry(caller: CommandCaller, row: ScanRow): Promise<ScanRow> {
  await command(caller, { name: 'files.rescan', idempotencyKey: scanKey(row.id), input: { fileId: row.id }, record: { type: 'StoredFile', id: row.id, expectedVersion: row.version } }, async ({ tx, audit }) => {
    const current = await tx.storedFile.findUniqueOrThrow({ where: { id: row.id }, select: SELECT })
    if (current.scanStatus !== 'FAILED' || !waitsForScan(scanned(current))) return null
    await tx.storedFile.update({ where: { id: row.id }, data: retryChange(), select: { id: true } })
    audit({ recordType: 'StoredFile', recordId: row.id, companyId: row.companyId, before: { scanStatus: 'FAILED', scanFinding: current.scanFinding }, after: { scanStatus: 'PENDING' } })
    return null
  })
  return readRow(caller, row.id)
}

/** The same bytes hold the same virus: a copy that was made while the file could be opened, or the file sent twice, is held with it. */
async function holdTheSame({ tx, audit, now }: Pick<CommandTools, 'tx' | 'audit' | 'now'>, row: ScanRow, verdict: ScanVerdict): Promise<void> {
  const same = await tx.storedFile.findMany({ where: { sha256: row.sha256, id: { not: row.id }, status: 'AVAILABLE' }, select: SELECT })
  for (const file of same) {
    // The database lets a verdict follow only on a file that waits for one.
    if (file.scanStatus !== 'PENDING') await tx.storedFile.update({ where: { id: file.id }, data: { scanStatus: 'PENDING', scannedAt: null, scanEngine: null, scanFinding: null }, select: { id: true } })
    await tx.storedFile.update({ where: { id: file.id }, data: { ...verdictChange({ ...scanned(file), scanStatus: 'PENDING' }, verdict, now), version: { increment: 1 } }, select: { id: true } })
    audit({ recordType: 'StoredFile', recordId: file.id, companyId: file.companyId, before: { status: file.status, scanStatus: file.scanStatus }, after: { status: 'QUARANTINED', scanStatus: 'INFECTED', sameAs: row.id } })
  }
}

/** The verdict, in one command; a verdict recorded meanwhile (another scan) is kept. */
async function record(caller: CommandCaller, row: ScanRow, verdict: Awaited<ReturnType<VirusScanner['scan']>>): Promise<FileView> {
  try {
    const { result } = await command(
      caller,
      {
        name: 'files.recordScan',
        idempotencyKey: scanKey(row.id),
        input: { fileId: row.id, verdict: verdict.verdict, engine: verdict.engine },
        record: { type: 'StoredFile', id: row.id, expectedVersion: row.version },
      },
      async ({ tx, audit, emit, now, context /* B-SA-002 */ }) => {
        const current = await tx.storedFile.findUniqueOrThrow({ where: { id: row.id }, select: SELECT })
        if (current.scanStatus !== 'PENDING') return viewOf(current)
        const change = verdictChange(scanned(current), verdict, now)
        const after = await tx.storedFile.update({ where: { id: row.id }, data: change, select: SELECT })
        audit({
          recordType: 'StoredFile',
          recordId: row.id,
          companyId: row.companyId,
          before: { status: current.status, scanStatus: current.scanStatus, quarantineReason: current.quarantineReason },
          after: { status: after.status, scanStatus: after.scanStatus, quarantineReason: after.quarantineReason, scanEngine: after.scanEngine, scanFinding: after.scanFinding },
        })
        if (after.scanStatus === 'INFECTED') await holdTheSame({ tx, audit, now }, row, verdict)
        if (after.status === 'AVAILABLE' && current.status !== 'AVAILABLE') {
          emit({ type: 'file.available', subject: row.id, companyId: after.companyId, payload: { fileId: row.id, recordType: after.recordType, recordId: after.recordId, kind: after.kind, partyId: await fileLivePartyId(tx, tenantOf(context), after) /* B-SA-002 */ } })
          // B-W2b-160 (COL-046): a later version made AVAILABLE by its clean scan supersedes the earlier ones in this transaction.
          await supersedeEarlierVersions({ tx, audit, now }, row.id)
        }
        return viewOf(after)
      },
    )
    return result
  } catch (error) {
    if (error instanceof StaleVersionError) return viewOf(await readRow(caller, row.id))
    throw error
  }
}

/**
 * B-W2b-24 (B-W2a-42 gap; B-W2b-03 IntegrationProvider CLAMAV): the tenant's virus-scan account, when it has one — the
 * file's company's, else a tenant-wide one (no company). With one, every scan goes through the gateway (platform/gateway):
 * ONE IntegrationCall ledger row per scan for the tenant (operation `files.scan`; what was asked: the file's id, size and
 * the engine; the answer: the verdict and the engine, never the bytes), its kill switch (a PAUSED or DISABLED account holds
 * the file, as a scanner that does not answer), its circuit and rate limit, and the account's health for the Connections
 * page and the INTEGRATION_FAILING rule. Without one (none is created until the Owner's spend yes: GATE-SPEND) the process
 * scanner is called as before, unledgered.
 */
async function scannerAccountOf(caller: CommandCaller, companyId: string | null): Promise<string | null> {
  const rows = await caller.withClient((client) =>
    client.integrationAccount.findMany({
      where: { provider: 'CLAMAV', OR: [{ companyId: null }, ...(companyId ? [{ companyId }] : [])] },
      select: { id: true, companyId: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 20,
    }),
  )
  return (rows.find((row) => row.companyId !== null) ?? rows[0])?.id ?? null
}

async function ledgeredScan(caller: CommandCaller, accountId: string, scanner: VirusScanner, row: Pick<ScanRow, 'id' | 'sizeBytes'>, bytes: Buffer, patience: ScanPatience): Promise<ScanVerdict> {
  // One attempt: a scan the scanner did not answer stays held, and the person's Try again or the sweep scans it later.
  return processGateway().call(gatewayAccount(caller, accountId), { name: 'files.scan', idempotent: true, maxAttempts: 1, request: { fileId: row.id, sizeBytes: row.sizeBytes, engine: scanner.kind } }, async (call) => {
    const verdict = await judge(scanner, bytes, patience)
    call.answer({ response: { verdict: verdict.verdict, engine: verdict.engine } })
    return verdict
  })
}

/**
 * Scans a file that waits for its scan (PENDING, or FAILED: tried again) and records the verdict. Returns the file as it
 * is now, and what happened.
 */
export async function scanFile(files: FilesRuntime, scanner: VirusScanner, caller: CommandCaller, fileId: string, patience: ScanPatience = {}): Promise<{ file: FileView; outcome: ScanOutcome }> {
  const row = await readRow(caller, fileId)
  const scan = () => scanRow(files, scanner, caller, row, patience)
  return row.sizeBytes > LARGE_SCAN ? oneLarge(scan) : scan()
}

async function scanRow(files: FilesRuntime, scanner: VirusScanner, caller: CommandCaller, asked: ScanRow, patience: ScanPatience): Promise<{ file: FileView; outcome: ScanOutcome }> {
  let row = asked
  if (!waitsForScan(scanned(row)) && !scansLater(scanned(row))) return { file: viewOf(row), outcome: 'not_waiting' }
  // Asked again at the door it would end the scanner again, for everybody: only the sweep still tries, and counts.
  if (patience.lastMs === undefined && endedIt.has(row.id)) return { file: viewOf(row), outcome: 'scanner_broke' }
  if (row.scanStatus === 'FAILED') row = await retry(caller, row)
  if (row.scanStatus !== 'PENDING') return { file: viewOf(row), outcome: 'not_waiting' }
  let bytes: Buffer | null
  try {
    bytes = await files.storage.read(caller, row.storeAccountId, row.storageKey, row.sizeBytes)
  } catch (error) {
    if (error instanceof GatewayRefusal || error instanceof GatewayCallFailed) return { file: viewOf(row), outcome: 'store_unavailable' }
    throw error
  }
  if (!bytes) return { file: viewOf(row), outcome: 'store_unavailable' }
  let verdict: Awaited<ReturnType<VirusScanner['scan']>>
  try {
    const accountId = await scannerAccountOf(caller, row.companyId)
    verdict = accountId === null ? await judge(scanner, bytes, patience) : await ledgeredScan(caller, accountId, scanner, row, bytes, patience)
  } catch (error) {
    if (error instanceof ScannerBrokeError) {
      endedIt.add(row.id)
      return { file: viewOf(row), outcome: 'scanner_broke' }
    }
    if (error instanceof ScannerUnavailableError || error instanceof ScanNotFinishedError || error instanceof GatewayRefusal || error instanceof GatewayCallFailed) return { file: viewOf(row), outcome: 'scanner_unavailable' }
    throw error
  }
  return { file: await record(caller, row, verdict), outcome: 'scanned' }
}
