import { isMoneyPaper, MONEY_PAPERS } from '@nexus/factory-domain/files/priced'
import { randomUUID } from 'node:crypto'
import type { FactoryClient } from '@nexus/factory-db'
import { ConflictError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import type { InboundAttachment, SkipReason } from '@nexus/factory-domain/email-in/rules'
import type { CommandCaller, CommandTools, CommandTx } from '../../core/command'
import type { FilesRuntime } from '../files/service'
import { storageKeyFor, type FileAudience } from '../files/rules'
import { pricedInCommand, tenantOf } from '../files/files' // B-SA-002
import type { ParsedMail } from './parse'
import { fileLivePartyId } from '../files/record-scope' // B-SA-002
import { ScannerBrokeError, ScanNotFinishedError, ScannerUnavailableError } from '../files/scan/port'
import { SCANNED_LATER } from '../files/scan/rules'
import { processScanner } from '../files/scan/service'
import { scannerWorks } from '../files/scan/watch'

/**
 * The attachments of received mail as record files (COL-025: "Attachments are stored as files on the record
 * (deduplicated)"; COL-050: who sees them). Their bytes are put in the tenant's file store by the worker or the route,
 * before any transaction (gateway op files.put), and recorded as AVAILABLE StoredFile rows inside the command that
 * decides where the mail goes, so the files, the thread message and the mail's place are one change:
 *   - a mail that joined a thread: files of the thread's RECORD, shared with the thread's party (PARTNER: the party sent
 *     them, its portal shows them with its message), never with a floor or a link;
 *   - a mail that waits (TRIAGE, HELD): files of the InboundEmail, office only, until a person assigns or releases it;
 *     then they are copied onto the record (StoredFile's record never changes: copy = read + put + a new row).
 * A file of the record with the same content (SHA-256) and name is reused, not stored twice.
 *
 * They come from outside, and nobody chose to let them in: the virus scanner looks at the bytes before they are stored (lookAt). One with a virus is not
 * kept, and the mail comes in all the same, with the file's name and why it is missing. While no scanner works they are kept as before, and the sweep looks
 * at them when it is back (files/scan/sweep.ts).
 */

/** A kept attachment whose bytes are in the store. */
export type StoredPart = Extract<InboundAttachment, { kept: true }>

/** The record a mail's files go to, and with whom they are shared. */
export interface FileHome {
  readonly recordType: string
  readonly recordId: string
  readonly companyId: string | null
  /** The thread's party: the files are shared with it (PARTNER). Null: office only. */
  readonly partyId: string | null
}

/**
 * The tenant's file store for a company's files: its R2 account that is not DISABLED, the company's own before the
 * tenant-wide one (as platform/files chooses). None, or two at one level, is a set-up problem (409).
 */
export async function storeAccountFor(client: FactoryClient | CommandTx, companyId: string | null): Promise<string> {
  const accounts = await client.integrationAccount.findMany({
    where: { provider: 'R2', status: { not: 'DISABLED' }, OR: [{ companyId: null }, ...(companyId ? [{ companyId }] : [])] },
    select: { id: true, companyId: true },
    orderBy: { id: 'asc' },
  })
  const own = accounts.filter((account) => companyId !== null && account.companyId === companyId)
  const chosen = own.length > 0 ? own : accounts.filter((account) => account.companyId === null)
  if (chosen.length !== 1) throw new ConflictError(chosen.length === 0 ? 'Files are not set up: this tenant has no file store (an R2 account).' : 'This tenant has more than one file store for these files.', 'L’archivio dei file non è ancora pronto: chiedi a chi gestisce il sistema.')
  return chosen[0]!.id
}

export type Looked =
  | { readonly keep: false; readonly reason: SkipReason }
  /** `scannedBy`: who found nothing in it; null: nobody looked, for the scanner is `away`, or did not finish (`slow`: it loads a new list, or the file is hard). */
  | { readonly keep: true; readonly scannedBy: string | null; readonly why: 'away' | 'slow' | null }

const NOBODY_LOOKED: Looked = { keep: true, scannedBy: null, why: 'away' }
/** The scanner may only have been stopped: that long until it is asked about the same file once more. */
const ONCE_MORE_MS = 5_000

/**
 * What the virus scanner says of an attachment that has just been read. A mail is read once, and nobody can send its file again with a press: so a file is
 * only left out for what the file is, never because the scanner was stopped at that moment. When it ends with the file in its hands it is asked once more;
 * only a second end is the file's own doing. When it is not there any more, the file is kept and the sweep looks at it.
 */
export async function lookAt(body: Buffer, patienceMs?: number, onceMoreMs: number = ONCE_MORE_MS): Promise<Looked> {
  const scanner = processScanner()
  if (!scanner || !scannerWorks()) return NOBODY_LOOKED
  for (let ends = 0; ; ) {
    try {
      const { verdict, engine } = await scanner.scan(body, patienceMs)
      return verdict === 'CLEAN' ? { keep: true, scannedBy: engine, why: null } : { keep: false, reason: verdict === 'INFECTED' ? 'virus' : 'not_checked' }
    } catch (error) {
      if (error instanceof ScannerBrokeError) {
        if (++ends > 1) return { keep: false, reason: 'not_checked' }
        await new Promise((done) => setTimeout(done, onceMoreMs))
      } else if (error instanceof ScanNotFinishedError) return { keep: true, scannedBy: null, why: 'slow' }
      else if (error instanceof ScannerUnavailableError) return NOBODY_LOOKED
      else throw error
    }
  }
}

/** Puts bytes in the store under a new random key (one files.put gateway call); answers the stored part. */
export async function putPart(
  files: FilesRuntime,
  caller: CommandCaller,
  where: { readonly tenantId: string; readonly companyId: string | null; readonly storeAccountId: string },
  part: { readonly name: string; readonly contentType: string; readonly body: Buffer; readonly sha256: string; readonly scannedBy?: string | null },
): Promise<StoredPart> {
  const storageKey = storageKeyFor({ tenantId: where.tenantId, companyId: where.companyId, kind: 'ATTACHMENT', now: files.clock.now(), random: randomUUID() })
  await files.storage.put(caller, where.storeAccountId, { key: storageKey, contentType: part.contentType, body: part.body, sha256: part.sha256 })
  return { kept: true, name: part.name, contentType: part.contentType, sizeBytes: part.body.length, sha256: part.sha256, storeAccountId: where.storeAccountId, storageKey, fileId: null, scannedBy: part.scannedBy ?? null }
}

/** The scanner's time for a file that comes after one which it did not finish. */
const AFTER_A_SLOW_ONE_MS = 5_000

/** The files of one mail, in its order: the scanner looks at each before it goes to the store; one it finds bad is only listed, with why. */
export async function keepParts(
  files: FilesRuntime,
  caller: CommandCaller,
  where: { readonly tenantId: string; readonly companyId: string | null; readonly storeAccountId: string | null },
  parts: ParsedMail['parts'],
): Promise<InboundAttachment[]> {
  const out: InboundAttachment[] = []
  let away = false
  let slow = 0
  for (const entry of parts) {
    if (!entry.kept) {
      out.push({ kept: false, ...entry.part })
      continue
    }
    // While the scanner is away or loads a new list, every file would wait its whole time: then the rest are kept for the sweep. One slow file is not
    // enough for that: whoever sends it could bring another one in behind it.
    const seen: Looked = away || slow > 1 ? { keep: true, scannedBy: null, why: null } : await lookAt(entry.part.body, slow > 0 ? AFTER_A_SLOW_ONE_MS : undefined)
    if (!seen.keep) {
      const { name, contentType, body } = entry.part
      out.push({ kept: false, name, contentType, sizeBytes: body.length, reason: seen.reason })
      continue
    }
    away ||= seen.why === 'away'
    if (seen.why === 'slow') slow++
    out.push(await putPart(files, caller, { tenantId: where.tenantId, companyId: where.companyId, storeAccountId: where.storeAccountId! }, { ...entry.part, scannedBy: seen.scannedBy }))
  }
  return out
}

/** The new file says who looked at it, or that somebody still has to (files/scan/rules.ts SCANNED_LATER). */
async function sayScanned(tx: CommandTx, id: string, scannedBy: string | null, now: Date): Promise<void> {
  if (!scannedBy && !processScanner()) return
  await tx.storedFile.update({ where: { id }, data: SCANNED_LATER, select: { id: true } })
  if (scannedBy) await tx.storedFile.update({ where: { id }, data: { scanStatus: 'CLEAN', scannedAt: now, scanEngine: scannedBy }, select: { id: true } })
}

const NO_CONTENT: ReadonlySet<string> = new Set()

/** Our own paper with prices that comes back with their mail is that paper still, whatever its name is now: only who sees prices opens it. */
async function showsOurPrices(tx: CommandTx, sha256: string): Promise<boolean> {
  const where = { sha256, OR: [{ priced: true }, { recordType: { in: Object.keys(MONEY_PAPERS) } }] }
  return (await tx.storedFile.findMany({ where, select: { priced: true, recordType: true, kind: true }, take: 100 })).some((file) => file.priced || isMoneyPaper(file))
}

/**
 * Records stored parts as AVAILABLE ATTACHMENT files of `home`, inside the command; answers the file id of each part, in
 * order (a file of the record with the same SHA-256, name and sharing is reused: two parts may answer one id). Each new
 * file has its audit row and file.available. `priced`: the content (SHA-256) of the parts that somebody said show prices.
 */
export async function recordFiles(tools: Pick<CommandTools, 'tx' | 'context' | 'now' | 'audit' | 'emit'>, home: FileHome, parts: readonly StoredPart[], priced: ReadonlySet<string> = NO_CONTENT): Promise<string[]> {
  const { tx, now } = tools
  const visibility: FileAudience[] = home.partyId ? ['OFFICE', 'PARTNER'] : ['OFFICE']
  const ids: string[] = []
  for (const part of parts) {
    const same = await tx.storedFile.findFirst({
      where: { recordType: home.recordType, recordId: home.recordId, sha256: part.sha256, originalName: part.name, status: 'AVAILABLE', partyId: home.partyId },
      select: { id: true },
    })
    if (same) {
      // The person said that it shows prices: the one that lies here already says it too from now on.
      if (priced.has(part.sha256)) await pricedInCommand(tools, same.id)
      ids.push(same.id)
      continue
    }
    const id = newId()
    await tx.storedFile.create({
      data: {
        id,
        companyId: home.companyId,
        recordType: home.recordType,
        recordId: home.recordId,
        kind: 'ATTACHMENT',
        originalName: part.name,
        contentType: part.contentType,
        sizeBytes: part.sizeBytes,
        sha256: part.sha256,
        storeAccountId: part.storeAccountId,
        storageKey: part.storageKey,
        status: 'AVAILABLE',
        availableAt: now,
        visibility,
        partyId: home.partyId,
        createdAt: now,
        updatedAt: now,
        // Whoever of us sorted the mail, or put it in by hand: its files came from them (a supplier never reads the name that a customer gave a file).
        createdById: null,
        ...(priced.has(part.sha256) || (await showsOurPrices(tx, part.sha256)) ? { priced: true } : {}),
      },
      select: { id: true },
    })
    await sayScanned(tx, id, part.scannedBy ?? null, now)
    tools.audit({
      action: 'emailIn.storeAttachment',
      recordType: 'StoredFile',
      recordId: id,
      companyId: home.companyId,
      after: { recordType: home.recordType, recordId: home.recordId, kind: 'ATTACHMENT', originalName: part.name, contentType: part.contentType, sizeBytes: part.sizeBytes, sha256: part.sha256, status: 'AVAILABLE', ...(priced.has(part.sha256) ? { showsPrices: 'said' } : {}), visibility, partyId: home.partyId },
    })
    // B-SA-002: the record's customer for the office's live wall (the file record's own, as the office's file reads judge it).
    tools.emit({ type: 'file.available', subject: id, companyId: home.companyId, payload: { fileId: id, recordType: home.recordType, recordId: home.recordId, kind: 'ATTACHMENT', partyId: await fileLivePartyId(tx, tenantOf(tools.context), home) } })
    ids.push(id)
  }
  return ids
}
