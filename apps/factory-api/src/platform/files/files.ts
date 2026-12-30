import { createHash, randomUUID } from 'node:crypto'
import type { FastifyRequest } from 'fastify'
import type { FactoryClient, FileCategory, Prisma } from '@nexus/factory-db'
import { FILES_DELETE, FILES_MANAGE, FILES_READ, FILES_UPLOAD } from '@nexus/factory-domain/auth/permissions/catalogue'
import { saidAlways, inWords, ConflictError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can, scopeWhere, type Permission, type ScopeColumns, type ScopedRecord } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { doesNotOpenWords } from '@nexus/factory-domain/files/opens'
import { assertTransition } from '@nexus/factory-domain/state/machine'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../core/command'
import { opensCallFiles } from './call-files'
import { LIVE_FILE_STATUS } from './live' // s3-files (N11)
import { looksPriced } from '@nexus/factory-domain/files/priced-name' // s3-files (N31)
import { actorOf, type RequestContext } from '../../core/context'
import { ApiError } from '../../core/errors'
import { GatewayCallFailed, GatewayRefusal } from '../gateway/gateway'
import { systemContext } from '../outbox/system'
import { resolveRecord } from '../threads/records' // B-TH-003 (B-TH-029's record read: ./record-scope.ts)
import { holdsFile, passedFile } from '../threads/designer-wall' // the designer's wall
import { ownOrderHolds } from '../threads/order-wall'
import { designsSomewhere } from '@nexus/factory-domain/threads/designer/contact'
import { mayOnThread } from '../threads/records' // owr-s1-2: the group wall on a group's files for a portal reader too
import { CHAT_GROUP_RECORD } from '@nexus/factory-domain/threads/chat/group-wall' // owr-s1-2
import { writeQuietLine } from '../threads/quiet-lines' // owb- (F1): a file shared with the customer speaks one quiet line
import { quietText } from '@nexus/factory-domain/threads/quiet-lines' // owr-s2-c6: S1's args, cut to 100 characters
import { gainsCustomer, passKnownContent } from './known-content'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { removeContent } from './gone'
import type { FileView } from './contract'
import type { PresignedRequest, StoredObject } from './port'
import { askRoomForArrived, askRoomForNew, isFull, NoRoomError } from './room'
import { bytesToLookAt, doesNotOpen, fileOpens, turns } from './opens'
import {
  attachmentDisposition,
  audienceSees,
  cleanFileName,
  DOWNLOAD_URL_SECONDS,
  fileMachine,
  isStorageKey,
  normaliseContentType,
  normaliseVisibility,
  retentionFor,
  sharingProblems,
  storageKeyFor,
  UPLOAD_URL_SECONDS,
  uploadProblems,
  type FileAudience,
  type FileKind,
  type QuarantineReason,
  type Sharing,
  type Viewer,
  deleteBlockers,
} from './rules'
import { assertGenericPath, readsThroughModule, type UploadPath } from './owned'
import type { FilesRuntime } from './service'
import { RetainedFileError, type StoreReadOptions } from './store'
import { heldForScan, SCANNED_LATER, waitsForScan } from './scan/rules'
import { scanFile } from './scan/scan'
import { processScanner, scannerForUpload } from './scan/service'
// B-W2b-160 (COL-046, COL-052, COL-058): versions, large uploads in parts, the stripped copy outside the office.
import { refuseLargeUploadConfirm } from './multipart/guard'
import { keyShownTo } from './thumbs/outside'
// B-W2b-F56: a file whose bytes are missing from the store (404 in words, never an outage).
import { MissingFileError } from './missing'
import { sharingNarrows, supersedeEarlierVersions } from './versions/supersede'
// B-PR-44: a file's record read through its own resolver, its parent's, its work order's or its party (fail closed for limited people).
import { opensMailFiles } from '../email-in/whose'
import { opensSheetOf } from '../imports/jobs'
import { PRICE_LIST_PDF_RECORD } from '@nexus/factory-domain/prices-followups/price-list-pdf'
import { opensPriceListVersion, shutListPdfs } from '../../modules/sales/pricelists/store'
import { shutTechPackCopies, TECH_PACK_RECORD } from '../../modules/product/techpack/copies'
import { fileRecordScope, OWN_WALL_RECORDS, reachesFileRecord, type FileRecordScope } from './record-scope'
import { opensPackageFiles, PACKAGE_RECORD } from './package-files'
import { fileLivePartyId } from './record-scope' // B-SA-002
import { fileRecordParty } from './record-scope' // B-OF-014 (c): a line's file is shared through its order's customer
import { EVERY_PARTY_MARKER } from '../../modules/quality/wall' // B-OF-014 (c)
import { MADE_WORDS, madePapersOf, onPapers } from './made' // B-OF-012 (order files tab): papers Nexus made are never deleted, born-priced stay priced
// B-TH-083: measurement sheets are body data (the tick at upload, the permission that opens them, each opening recorded).
import { isMeasurementSheet, MEASUREMENT_SHEET_CATEGORY, MEASUREMENT_SHEET_PERMISSION, measurementSheetProblem } from '@nexus/factory-domain/files/measurements'
// fix-wall-1: a portal or link reader is never shown a file whose content is another customer's (an old copy of a mixed lot's photo).
import { MAX_COPY_HOPS, outsidePartyOf, plainFloorNames, tenantSystemOf, walledForOutside } from './content-wall'
import { filesOfWaitingMails, unsentPortalFiles } from '../threads/chat/unsent-files'
import { questionFileOnlyNarrows, questionFileStays } from './question-files'
import { draftRecordsWalledFor, isRequestRecord } from './draft-read' // s2-draft-files: a draft's files follow the draft's read right
// B-CP-014 (the money wall D6): a priced file opens only for someone who sees prices.
import { mayOpenPriced, opensMoneyPaper, PRICED_LOCK, pricedFileProblem, pricedUnmarkHeld, seesPrices, type PricedLock } from '@nexus/factory-domain/files/priced'
import { markMoney } from '@nexus/factory-domain/money/marked'

/**
 * Files on R2 (plan A1 §3.6; features COL-045, COL-050, PLT-011; PLAN §2.8), the flow:
 *
 *   upload     POST /files: the kind's content types and size limit, the sharing (beyond the office it also needs
 *              files.manage), the retention (a fiscal archive file: ten years at least) → files.requestUpload writes
 *              the row PENDING_UPLOAD under a new random key
 *              → a presigned PUT (5 minutes; type, size and SHA-256 signed) from the tenant's file store
 *   confirm    POST /files/:id/complete: the store's HEAD; size, type and SHA-256 as announced → AVAILABLE (and the
 *              event file.available), anything else → QUARANTINED with the reason; not there yet → 409, still pending
 *   download   the audience check (COL-050: office always; a floor device, a portal or a link only what is shared with
 *              it, row-level security first) and can(files.read) → a presigned GET (60 seconds, as an attachment).
 *              Floor, portal and link callers presign as their tenant's system context: the gateway calls for office
 *              and system callers only
 *   delete     refused while on legal hold or before the retention date (the state machine's guard, the database's
 *              trigger) → DELETED, then the file, its stripped copy and its small preview are removed from the store (gone.ts)
 *   share      files.setVisibility; retention and legal hold: files.setRetention (the date only moves later)
 *   generated  storeGeneratedFile: bytes the API made itself (a rendered document) are written to the store first,
 *              then recorded AVAILABLE in one command (the module that made them names it and checked its permission)
 *   owned      a record type whose files its module owns (owned.ts: ComplianceDocument; a Certificate's CERTIFICATE
 *              files) is uploaded and confirmed only through that module's route: the generic routes answer 409
 *
 * Every write goes through command() with its audit row; no store call runs inside a transaction.
 */

const COMMON = {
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
  retainUntil: true,
  quarantineReason: true,
  scanStatus: true,
  scannedAt: true,
  availableAt: true,
  deletedAt: true,
  version: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.StoredFileSelect

/** B-TH-083: what the file is evidence of (MEASUREMENTS keeps it behind sales.measurements.view); every role reads it. */
const CATEGORY = { category: true } as const satisfies Prisma.StoredFileSelect

/** B-W2b-160: the version and the stripped copy, which every role reads (the floor and partner roles too). */
const DEPTH = { versionNo: true, supersededAt: true, thumbnailKey: true } as const satisfies Prisma.StoredFileSelect

/** B-CP-014: the file shows prices (a lock flag every role reads: B-CP-005 decision 13; the lock itself is the API's). */
const PRICED = { priced: true } as const satisfies Prisma.StoredFileSelect

/** What each audience's role may read (its hidden columns left out: a forgotten one would fail loudly). */
export const SELECT_FOR = {
  office: { ...COMMON, ...DEPTH, ...CATEGORY, ...PRICED, /* the designer's wall: whose file */ createdById: true, floorSiteId: true, partyId: true, legalHold: true, scanEngine: true, scanFinding: true, seriesId: true, sourceFileId: true },
  floor: { ...COMMON, ...DEPTH, ...CATEGORY, ...PRICED, floorSiteId: true },
  partner: { ...COMMON, ...DEPTH, ...CATEGORY, ...PRICED, partyId: true, seriesId: true },
} as const satisfies Record<string, Prisma.StoredFileSelect>

export type Row = Prisma.StoredFileGetPayload<{ select: typeof COMMON }> & { createdById?: string | null; floorSiteId?: string | null; partyId?: string | null; legalHold?: boolean; scanEngine?: string | null; scanFinding?: string | null } & DepthColumns
/** B-W2b-160: the depth columns, read by the selects above (a module's own select may leave them out). */
type DepthColumns = { versionNo?: number; supersededAt?: Date | null; thumbnailKey?: string | null; seriesId?: string | null; sourceFileId?: string | null; category?: FileCategory | null; /* B-CP-014 */ priced?: boolean }
export type OfficeRow = Prisma.StoredFileGetPayload<{ select: (typeof SELECT_FOR)['office'] }>

const selectFor = (context: RequestContext): Prisma.StoredFileSelect =>
  context.audience === 'floor' ? SELECT_FOR.floor : context.audience === 'partner' || context.audience === 'link' ? SELECT_FOR.partner : SELECT_FOR.office
const iso = (date: Date | null): string | null => (date === null ? null : toUtcIso(date))

export function viewOf(row: Row): FileView {
  return {
    id: row.id,
    companyId: row.companyId,
    recordType: row.recordType,
    recordId: row.recordId,
    kind: row.kind,
    originalName: row.originalName,
    contentType: row.contentType,
    sizeBytes: row.sizeBytes,
    sha256: row.sha256,
    status: row.status,
    visibility: row.visibility,
    ...('floorSiteId' in row ? { floorSiteId: row.floorSiteId ?? null } : {}),
    ...('partyId' in row ? { partyId: row.partyId ?? null } : {}),
    retainUntil: iso(row.retainUntil),
    ...('legalHold' in row ? { legalHold: row.legalHold } : {}),
    quarantineReason: row.quarantineReason as QuarantineReason | null,
    scanStatus: row.scanStatus,
    scannedAt: iso(row.scannedAt),
    ...('scanEngine' in row ? { scanEngine: row.scanEngine ?? null } : {}),
    ...('scanFinding' in row ? { scanFinding: row.scanFinding ?? null } : {}),
    availableAt: iso(row.availableAt),
    deletedAt: iso(row.deletedAt),
    version: row.version,
    createdAt: toUtcIso(row.createdAt),
    updatedAt: toUtcIso(row.updatedAt),
    // B-W2b-160 (COL-046): the version (the series is hidden from the floor, the source of a copy from outside).
    ...(row.versionNo === undefined ? {} : { versionNo: row.versionNo, supersededAt: iso(row.supersededAt ?? null) }),
    ...('seriesId' in row ? { seriesId: row.seriesId ?? null } : {}),
    ...('sourceFileId' in row ? { sourceFileId: row.sourceFileId ?? null } : {}),
    // B-TH-083: the file's category (a module's select may leave it out).
    ...('category' in row ? { category: row.category ?? null } : {}),
    // B-CP-014: it shows prices (only people who see prices open it).
    ...('priced' in row ? { priced: row.priced === true } : {}),
  }
}

/** What an audit row records of a file (its content and sharing; never the storage key). */
export const audited = (row: OfficeRow) => ({
  recordType: row.recordType,
  recordId: row.recordId,
  kind: row.kind,
  originalName: row.originalName,
  contentType: row.contentType,
  sizeBytes: row.sizeBytes,
  sha256: row.sha256,
  status: row.status,
  visibility: row.visibility,
  floorSiteId: row.floorSiteId,
  partyId: row.partyId,
  retainUntil: iso(row.retainUntil),
  legalHold: row.legalHold,
})

export function contextOf(caller: CommandCaller): RequestContext {
  if (!caller.factoryContext) throw new ApiError('unauthenticated')
  return caller.factoryContext
}

/** The caller's tenant (every audience of these routes has one). */
export function tenantOf(context: RequestContext): string {
  if (context.audience === 'platform') throw new ApiError('internal_error', 'Files belong to a tenant; the platform audience has none.')
  return context.tenantId
}

export function viewerOf(context: RequestContext): Viewer {
  switch (context.audience) {
    case 'office':
    case 'system':
      return { audience: context.audience }
    case 'floor':
      return { audience: 'floor', siteId: context.siteId }
    case 'partner':
      return { audience: 'partner', partyId: context.partyId }
    case 'link':
      return { audience: 'link', partyId: context.partyId, record: context.record }
    default:
      return { audience: 'platform' }
  }
}

/** The scope can() checks a file against: its company, and the site or party the caller sees it through. */
export function scopeOf(context: RequestContext, row: Row): ScopedRecord {
  if (context.audience === 'floor') return { companyId: row.companyId, siteId: row.floorSiteId ?? null }
  if (context.audience === 'partner' || context.audience === 'link') return { companyId: row.companyId, partyId: row.partyId ?? null }
  return { companyId: row.companyId }
}

/** A write needs the permission for the file's company and for the site and party it is shared with. */
export function mayWrite(caller: CommandCaller, permission: Permission, sharing: Pick<Sharing, 'companyId' | 'floorSiteId' | 'partyId'>): void {
  if (!can(actorOf(contextOf(caller)), permission, { companyId: sharing.companyId, siteId: sharing.floorSiteId, partyId: sharing.partyId })) throw new ForbiddenError()
}

async function readRow(caller: CommandCaller, fileId: string): Promise<Row> {
  const context = contextOf(caller)
  if (!isUuid(fileId)) throw new NotFoundError('File not found.')
  const row = (await caller.withClient((client) => client.storedFile.findUnique({ where: { id: fileId }, select: selectFor(context) }))) as Row | null
  if (!row) throw new NotFoundError('File not found.')
  return row
}

/** The file as the caller may see it: anything it may not see (another audience's, out of its scope) is not found. */
export async function readVisible(caller: CommandCaller, fileId: string, path: UploadPath = {}): Promise<Row> {
  const context = contextOf(caller)
  const row = await readRow(caller, fileId)
  const office = context.audience === 'office'
  // B-W2b-48: a record type read through its module: its module asked its own permission instead of files.read.
  const throughModule = readsThroughModule(row.recordType)
  if (throughModule && !path.viaModule) throw new NotFoundError('File not found.')
  if (!audienceSees(viewerOf(context), row) || (!office && row.status !== 'AVAILABLE') || (!throughModule && !can(actorOf(context), FILES_READ, scopeOf(context, row)))) {
    throw new NotFoundError('File not found.')
  }
  // B-TH-029: and its record's own scope (the same 404: a file of a record out of reach is as unknown as a wrong id).
  if (office && !throughModule && !(await officeReachesRecord(caller, row))) throw new NotFoundError('File not found.')
  // The photos and voice notes of a closed call for a person who is hurt: safety and the caller only (the same 404).
  if (!(await opensCallFiles(caller, context, row))) throw new NotFoundError('File not found.')
  // owr-s1-2 (D2 a): a chat group's file outside the office only for the group's people and the customer's buyer (the same 404).
  if (!office && !(await outsideReachesGroupFile(caller, row))) throw new NotFoundError('File not found.')
  // s2-draft-files: a draft's file outside the office only for who reads that draft (the same 404).
  if (!office && !(await outsideReachesDraftFile(caller, row))) throw new NotFoundError('File not found.')
  // B-TH-083: a measurement sheet opens only with sales.measurements.view (the same 404 for everyone else in the office).
  if (isMeasurementSheet(row) && !(await opensMeasurementSheets(caller, row))) throw new NotFoundError('File not found.')
  // fix-wall-1: by id (the file, its download, preview and versions) the same 404 as a wrong id for a walled file outside the office.
  if (!office && (await walledForOutside(caller, [row.id])).has(row.id)) throw new NotFoundError('File not found.')
  // What somebody of the customer has not sent yet opens for its writer alone, by its id too (the same 404).
  if ((office || context.audience === 'partner') && row.visibility.includes('PARTNER')) {
    const tenant = office ? caller : tenantSystemOf(caller, context.tenantId)
    if (!tenant || (await tenant.withClient((client) => unsentPortalFiles(client, [row.id], office ? null : context.actorId))).size > 0) throw new NotFoundError('File not found.')
    // A mail of ours in its ten seconds shows nothing yet.
    if (!office && (await tenant.withClient((client) => filesOfWaitingMails(client, [row.id]))).size > 0) throw new NotFoundError('File not found.')
  }
  // B-CP-014: a priced file opens only for someone who sees prices (any audience: a portal or link through its own capped grain,
  // never the floor) — the file, its download, preview, versions and history answer the same 404 as a wrong id.
  if (!mayOpenPriced(row, seesPricesOf(context))) throw new NotFoundError('File not found.')
  // The files of a record that is money ask what its page asks (a cost is no price, and old files carry no mark).
  if (!path.askedByPage && !opensMoneyPaper(actorOf(context), row)) throw new NotFoundError('File not found.')
  return asOutsideNames(caller, context, row)
}

/** Session 5 N23 (the brand wall): a file a floor person sent in a chat with the brand, for a reader outside the office: its plain name. */
async function asOutsideNames(caller: CommandCaller, context: RequestContext, row: Row): Promise<Row> {
  if (outsidePartyOf(context) === null) return row
  return (await caller.withClient((client) => plainFloorNames(client, [row])))[0]!
}

// ---- B-CP-014 (customer page plan, the money wall D6, L1, L6; review B1): the priced-file lock ------------------------------
/** The caller sees prices (factory-domain files/priced: the session's price grain, capped by its audience). */
export const seesPricesOf = (context: RequestContext): boolean => seesPrices(actorOf(context))
// ---- end B-CP-014

// ---- B-TH-029 (threads plan TH-2, WALL-G13, wall test T26): an office file read checks its record's own scope ---------------
/**
 * The brand wall inside the office (Owner rule 2026-11-16): for an office person a file was checked by its company only, so a
 * person limited to some customers (RoleAssignment.partyIds) or sites opened any record's file by id. Now an office read — the
 * file by id, its download, preview, versions and history, and a record's file list — also asks files.read over the RECORD's
 * own scope (company, site and party from its thread resolver, platform/threads/records.ts) and the record type's thread gate
 * (a person's records: users.view, workers.view …), exactly as threads do (mayOnThread). A person without a customer or site limit
 * (the default: the factory sees it all) reads what they read before; a site-limited person no longer reads the files of another
 * site's records.
 * B-PR-44 (Decision 17: a customer limit covers customer records): a record type the resolver does not know is read through
 * ./record-scope.ts — a line through its order or quote, a work order's record through its customer, any table naming its
 * party through that party; a customer-carrying record whose customer cannot be read opens only for every-customer readers.
 */
// The designer's wall (platform/threads/designer-wall holdsFile): a file named with its `kind` and `visibility` that is the customer's
// words (a voice note, a file of its general conversation) is as unknown to a factory designer as a wrong id.
export async function officeReachesRecord(caller: CommandCaller, record: { readonly recordType: string; readonly recordId: string; readonly companyId?: string | null; readonly id?: string } & Partial<WordsFile>): Promise<boolean> {
  const context = contextOf(caller)
  if (context.audience !== 'office') return true
  // The PDF of a price list: its company here, and its own wall below (who sees that list).
  const found: FileRecordScope = OWN_WALL_RECORDS.has(record.recordType) ? { kind: 'none' } : await caller.withClient((client) => fileRecordScope(client, context.tenantId, record))
  if (OWN_SHEETS.has(record.recordType) ? !(await opensOwnSheet(caller, context, record, found)) : !reachesFileRecord(actorOf(context), FILES_READ, found, record.companyId ?? null)) return false
  // The files of a received mail: for who reads the mail, or the request made from it.
  if (record.recordType === 'InboundEmail' && !(await caller.withClient((client) => opensMailFiles(client, actorOf(context), record)))) return false
  // The PDF of a price list: for who sees that list, as it prices now.
  if (record.recordType === PRICE_LIST_PDF_RECORD && !(await opensPriceListVersion(caller, record.recordId, record.id))) return false
  // The factory's own copy of a tech pack names suppliers and workshops: not for who does not read the library of materials.
  if (record.recordType === TECH_PACK_RECORD && record.id !== undefined && (await shutTechPackCopies(caller, record.recordId, [record.id])).size > 0) return false
  // The label a customer sends for its package names who receives it: for the people who plan or pack shipments, nobody else (a designer of
  // the factory reads files too).
  if (record.recordType === PACKAGE_RECORD && !(await opensPackageFiles(caller, actorOf(context), record.recordId))) return false
  // An order's files open to a factory designer only while they are on it (its thread, its page and its files are one thing).
  if (found.kind === 'record' && designsSomewhere(actorOf(context)) && !(await caller.withClient(async (client) => ownOrderHolds(client, context, await orderOfFile(client, record), found.scope)))) return false
  if (record.kind === undefined || record.visibility === undefined || found.kind !== 'record' || !holdsFile(actorOf(context), found.recordType, found.scope, { kind: record.kind, visibility: record.visibility, createdById: record.createdById ?? null })) return true
  // A word of the customer the office passed on to this designer brings its own file.
  const { id: fileId } = record
  return fileId !== undefined && (await caller.withClient((client) => passedFile(client, context.actorId, fileId)))
}
/** A sheet one person sent in or asked for themselves: theirs, whoever's rows it holds. What they asked for holds what THEY may see: nobody else's. */
const OWN_SHEETS: ReadonlySet<string> = new Set(['ImportJob', 'ExportJob'])
async function opensOwnSheet(caller: CommandCaller, context: RequestContext, record: { readonly recordType: string; readonly recordId: string; readonly companyId?: string | null; readonly id?: string } & Partial<WordsFile>, found: FileRecordScope): Promise<boolean> {
  const actor = actorOf(context)
  const isMine = (userId: string | null | undefined) => actor.userId !== undefined && userId === actor.userId
  const reaches = () => reachesFileRecord(actor, FILES_READ, found, record.companyId ?? null)
  if (record.recordType === 'ExportJob') {
    const job = isUuid(record.recordId) ? await caller.withClient((client) => client.exportJob.findUnique({ where: { id: record.recordId }, select: { requestedById: true } })) : null
    return isMine(job?.requestedById)
  }
  // The sheet of an import says what the import says: it opens to who sees that import (its own wall: platform/imports/who.ts).
  const opens = await opensSheetOf(caller, record.recordId)
  if (opens !== null) return opens
  // No such import yet: its sheet is being announced (a file with no id), or lies there for the one who sent it.
  return (record.id === undefined ? record.kind !== undefined : isMine(record.createdById)) || reaches()
}
/** The record a file stands on; a line's file is its order's. */
async function orderOfFile(client: FactoryClient, record: { readonly recordType: string; readonly recordId: string }): Promise<{ readonly type: string; readonly id: string }> {
  const line = record.recordType === 'SalesOrderLine' && isUuid(record.recordId) ? await client.salesOrderLine.findUnique({ where: { id: record.recordId }, select: { orderId: true } }) : null
  return line ? { type: 'SalesOrder', id: line.orderId } : { type: record.recordType, id: record.recordId }
}
/** What the wall asks of a file. */
interface WordsFile {
  readonly kind: string
  readonly visibility: readonly string[]
  readonly createdById?: string | null
}
// ---- end B-TH-029

// ---- owr-s1-2 (S1 THE CHAT, D2 a; the risk owr-s1-1 named, approved by the S1 lead): the GROUP WALL on a chat group's files for a
// reader outside the office. The partner role reads every file shared with its party, so a portal person of the customer who is not
// one of the group's people (and not its buyer: portal.chatGroups.manage) would list or open a group's file. Now: the threads' own
// mayOnThread over the group's resolver scope (its open members, read in the reader's scope) with files.read — the same rule as the
// group's thread; a link or the floor never opens a group. The office keeps officeReachesRecord (the same wall, through the record
// scope); the system acting for the tenant (a portal upload's own steps) runs its own checks.
async function outsideReachesGroupFile(caller: CommandCaller, record: { readonly recordType: string; readonly recordId: string }): Promise<boolean> {
  const context = contextOf(caller)
  if (context.audience === 'office' || context.audience === 'system' || record.recordType !== CHAT_GROUP_RECORD) return true
  const scope = await caller.withClient((client) => resolveRecord(client, CHAT_GROUP_RECORD, record.recordId))
  return scope !== null && mayOnThread(actorOf(context), FILES_READ, CHAT_GROUP_RECORD, scope)
}
// ---- end owr-s1-2

// ---- s2-draft-files (owner round 2026-12-17, session 2 PR 4): a draft's files follow the draft's read right (./draft-read.ts) ----------
/**
 * A file of an order request or of its line, for a reader outside the office: while the request is a DRAFT only who reads that draft. The
 * request is read as the tenant's system (the floor's role reads none); a caller that cannot be read so is shown none (fail closed). The
 * office keeps officeReachesRecord; the system acting for the tenant (a portal upload's own steps) runs its own checks.
 */
async function outsideReachesDraftFile(caller: CommandCaller, record: { readonly recordType: string; readonly recordId: string }): Promise<boolean> {
  const context = contextOf(caller)
  if (context.audience === 'office' || context.audience === 'system' || !isRequestRecord(record.recordType)) return true
  const system = context.audience === 'platform' ? null : tenantSystemOf(caller, context.tenantId)
  if (!system) return false
  return (await system.withClient((client) => draftRecordsWalledFor(client, actorOf(context), [record]))).size === 0
}
// ---- end s2-draft-files

// ---- B-TH-083 (threads plan TH-7, N11; walls W25 / W26, tests T25 / T26): measurement sheets are body data ----------------------
/**
 * A customer's measurement sheet (StoredFile.category MEASUREMENTS, filed by the tick at upload) opens in the office only for
 * people holding sales.measurements.view over its RECORD's scope (company, site and customer from the thread resolver; a type no
 * resolver knows keeps the file's company) — the production manager holds it on purpose, finance does not. For everyone else
 * in the office the file is not found by id (404, as a wrong id), and a record's list shows it LOCKED (`locked: MEASUREMENTS`,
 * no name, no checksum: "Measurement sheet — you cannot open it"; counted, never dropped). A portal or a link reads only its
 * own party's sheets (row-level security and the record-party guard), a floor never (the database refuses FLOOR on a sheet);
 * the system reads them for its own work. Each opening (download, preview) writes one audit row `files.measurementSheetOpened`.
 */
export async function opensMeasurementSheets(caller: CommandCaller, record: { readonly recordType: string; readonly recordId: string; readonly companyId: string | null }): Promise<boolean> {
  const context = contextOf(caller)
  if (context.audience !== 'office') return true
  // As threads read a record (its gate and its wall party: B-PR-08a part 2); B-PR-44: any other type through ./record-scope.ts.
  const found = await caller.withClient((client) => fileRecordScope(client, context.tenantId, record))
  return reachesFileRecord(actorOf(context), MEASUREMENT_SHEET_PERMISSION, found, record.companyId)
}

/**
 * A locked file as a reader who may not open it sees it: what it is and where, never its name, checksum or content. B-CP-014: the
 * lock it names — MEASUREMENTS (a sheet without sales.measurements.view) or PRICED (a priced file without the price grain); a
 * copy's origin loses its name too. Every attach and link path refuses the id it still carries.
 */
export const lockedView = (view: FileView, lock: typeof MEASUREMENT_SHEET_CATEGORY | PricedLock = MEASUREMENT_SHEET_CATEGORY): FileView => ({
  ...view,
  originalName: '',
  sha256: '',
  locked: lock,
  ...(view.origin ? { origin: { ...view.origin, originalName: '' } } : {}),
})

/** One audit row per opening of a sheet (download or preview), by whoever opened it (office, portal, link). */
export async function recordSheetOpening(caller: CommandCaller, row: Pick<Row, 'id' | 'companyId' | 'recordType' | 'recordId' | 'category'>, how: 'download' | 'preview'): Promise<void> {
  if (!isMeasurementSheet(row)) return
  const context = contextOf(caller)
  if (context.audience === 'system' || context.audience === 'platform') return
  await command(caller, { name: 'files.measurementSheetOpened', idempotencyKey: `sheet-open:${randomUUID()}`, input: { fileId: row.id, how } }, async ({ audit }) => {
    audit({ action: 'files.measurementSheetOpened', recordType: 'StoredFile', recordId: row.id, companyId: row.companyId, after: { recordType: row.recordType, recordId: row.recordId, how } })
    return null
  })
}
// ---- end B-TH-083

export const readOffice = async (caller: CommandCaller, fileId: string): Promise<OfficeRow> => (await readRow(caller, fileId)) as OfficeRow

/**
 * B-PR-44: a file an office person CHANGES by id (share, retention, delete, tag, mark up, a new version, a restore) is first one
 * of a record they reach (./record-scope.ts), the same 404 as a read: a person limited to customer B never touches customer A's
 * file. The system and modules' own callers are not asked (they checked their record).
 */
export async function readOfficeReached(caller: CommandCaller, fileId: string): Promise<OfficeRow> {
  const row = await readOffice(caller, fileId)
  if (contextOf(caller).audience === 'office' && !(await officeReachesRecord(caller, row))) throw new NotFoundError('File not found.')
  // B-CP-014: a priced file is changed by id (shared, kept, deleted, tagged, marked up, a new version, a restore) only by someone
  // who sees prices: for anyone else it is as unknown as a wrong id (the system and modules' own callers see prices).
  if (!mayOpenPriced(row, seesPricesOf(contextOf(caller))) || !opensMoneyPaper(actorOf(contextOf(caller)), row)) throw new NotFoundError('File not found.')
  return row
}

/** A store call's failure for the caller: the store is not reachable now (503), a retained object (409). */
export async function storeCall<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof RetainedFileError) throw new ConflictError(error.message)
    if (error instanceof GatewayRefusal || error instanceof GatewayCallFailed) {
      throw new ApiError('not_ready', 'The file store is not available right now; nothing was changed in it. Try again shortly.')
    }
    throw error
  }
}

// ── B-W2b-F56 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
export { MISSING_FILE_WORDS, MissingFileError } from './missing'

/**
 * A stored file's bytes, for a read that serves them (a picture, a PDF): the store not answering is 503 and worth a retry
 * (storeCall); no object under the key is MissingFileError (404), never a 503. Server-side work that must tell a missing
 * object apart in its own words (an import, the scan, a copy) reads `storage.read` and its null itself.
 */
export async function readStoredFile(
  runtime: Pick<FilesRuntime, 'storage'>,
  caller: CommandCaller,
  file: { readonly storeAccountId: string; readonly storageKey: string },
  maxBytes: number,
  options?: StoreReadOptions,
): Promise<Buffer> {
  let bytes: Buffer | null
  try {
    bytes = await runtime.storage.read(caller, file.storeAccountId, file.storageKey, maxBytes, options)
  } catch (error) {
    // The store's account paused, rate-limited or not answering: 503 in words, worth a retry.
    if (error instanceof GatewayRefusal || error instanceof GatewayCallFailed) throw new ApiError('not_ready', 'The file store does not answer now. Try again in a moment.')
    throw error
  }
  if (!bytes) throw new MissingFileError()
  return bytes
}
// ── end B-W2b-F56 ─────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The tenant's file store: its R2 account (any mode) that is not DISABLED, the company's own before the tenant-wide
 * one. None, or two at the same level, is a set-up problem (409).
 */
export async function storeAccountOf(caller: CommandCaller, companyId: string | null): Promise<string> {
  const accounts = await caller.withClient((client) =>
    client.integrationAccount.findMany({
      where: { provider: 'R2', status: { not: 'DISABLED' }, OR: [{ companyId: null }, ...(companyId ? [{ companyId }] : [])] },
      select: { id: true, companyId: true },
      orderBy: { id: 'asc' },
    }),
  )
  const own = accounts.filter((account) => companyId !== null && account.companyId === companyId)
  const chosen = own.length > 0 ? own : accounts.filter((account) => account.companyId === null)
  if (chosen.length === 0) throw new ConflictError('Files are not set up: this tenant has no file store (an R2 account).', 'L’archivio dei file non è ancora pronto: chiedi a chi gestisce il sistema.')
  if (chosen.length > 1) throw new ConflictError('This tenant has more than one file store for these files; disable the ones not in use.', 'Per questi file ci sono più archivi: spegni quelli che non si usano.')
  return chosen[0]!.id
}

export async function checkSite(tx: Pick<FactoryClient, 'site'>, sharing: Sharing): Promise<void> {
  if (sharing.floorSiteId === null) return
  const site = await tx.site.findFirst({ where: { id: sharing.floorSiteId, companyId: sharing.companyId ?? undefined }, select: { id: true } })
  if (!site) throw new ValidationError('The site is not one of the file\'s company.', [{ path: 'body/floorSiteId', ...inWords('Expected a site of the file\'s company.', 'Scegli uno stabilimento della società del file.') }], 'Lo stabilimento non è della società del file.')
}

export const presignedView = (request: PresignedRequest) => ({ method: request.method, url: request.url, headers: { ...request.headers }, expiresAt: toUtcIso(request.expiresAt) })

export interface UploadRequest {
  /** A person's yes to a file the factory has already (./known-content.ts): asked when the file is born shared with a customer. */
  readonly override?: OverrideInput | undefined
  readonly companyId?: string | null | undefined
  readonly recordType: string
  readonly recordId: string
  readonly kind: FileKind
  readonly originalName: string
  readonly contentType: string
  readonly sizeBytes: number
  readonly sha256: string
  readonly visibility?: readonly FileAudience[] | undefined
  readonly floorSiteId?: string | null | undefined
  readonly partyId?: string | null | undefined
  readonly retainUntil?: string | null | undefined
  /** B-W2b-14: what the file is (StoredFile.category, a tag: DDT_PHOTO, CLAIM_PHOTO …), set by the module that uploads it. */
  readonly category?: FileCategory | null | undefined
  /** B-TH-083: "This is a measurement sheet" — filed as MEASUREMENTS (body data: opened only with sales.measurements.view). */
  readonly measurementSheet?: boolean | undefined
  /** B-CP-014: "This file shows prices" — then only people who see prices open it (never shared with a floor). */
  readonly priced?: boolean | undefined
}

// ---- B-TH-003 (threads plan TH-0, WALL-G02; T25): a file is shared only with its record's party ---------------------------

/** The office's words for a share outside that does not reach the record's own party (only the office shares files). */
export const RECORD_PARTY_WORDS = Object.freeze({
  noParty: saidAlways("This record has no customer or supplier: its files are not shared with a portal or a link. Share the file from the customer's or supplier's own record.", 'Questa scheda non ha un cliente o un fornitore: i suoi file non si condividono con un portale o un link. Condividi il file dalla scheda del cliente o del fornitore.'),
  otherParty: saidAlways("A file is shared only with its record's own customer or supplier, never with another one.", 'Un file si condivide solo con il cliente o il fornitore della sua scheda, mai con un altro.'),
})

/**
 * B-TH-003 (the brand wall, Owner rule 2026-11-16: "one brand must not be able to see anything related to any other brand"):
 * the party a file shared with a portal or a link reaches is its RECORD's — the customer, supplier or subcontractor the
 * record's thread resolver names (platform/threads/records.ts, read in the caller's office scope), never one a request names.
 * Shared outside without a party, the record's is taken; another party, or a record with none (or of a type no resolver
 * knows), is refused in words (400, `body/partyId`). A sharing with the office or the floor only is returned as it is.
 */
export async function withRecordParty(caller: CommandCaller, record: { readonly recordType: string; readonly recordId: string }, sharing: Sharing, at = 'body'): Promise<Sharing> {
  if (!sharing.visibility.includes('PARTNER') && !sharing.visibility.includes('LINK')) return sharing
  const scope = await caller.withClient((client) => resolveRecord(client, record.recordType, record.recordId))
  // ---- B-OF-014 (c) (order files tab): a record the threads resolver does not know (an order LINE) is shared through the customer its
  // files are read under (record-scope.ts: a line → its order's customer); before, "Who can see…" failed on every line file.
  const fallback = scope
    ? null
    : await caller.withClient(async (client) => {
        const party = fileRecordParty(await fileRecordScope(client, tenantOf(contextOf(caller)), record))
        return party === EVERY_PARTY_MARKER ? null : party
      })
  // ---- end B-OF-014 (c)
  const own = scope?.partyId ?? fallback ?? null
  const refused = (message: string) => new ValidationError(message, [{ path: `${at}/partyId`, message }])
  if (own === null) throw refused(RECORD_PARTY_WORDS.noParty)
  if (sharing.partyId !== null && sharing.partyId !== own) throw refused(RECORD_PARTY_WORDS.otherParty)
  return { ...sharing, partyId: own }
}
// ---- end B-TH-003

/**
 * files.requestUpload, then the presigned PUT. A repeat with the same Idempotency-Key gets the same file, freshly
 * presigned. A record type whose files its module owns (owned.ts) is refused unless that module calls with `viaModule`.
 */
export async function requestUpload(runtime: FilesRuntime, caller: CommandCaller, input: UploadRequest, idempotencyKey?: string, path: UploadPath = {}) {
  assertGenericPath(input.recordType, input.kind, path)
  const now = runtime.clock.now()
  const contentType = normaliseContentType(input.contentType)
  const originalName = cleanFileName(input.originalName)
  // s3-files (owner round 2026-12-17, N31; contract § 6): an OFFICE upload whose name looks like a price paper is born priced — the
  // Files screens no longer ask — and so leaves the floor's sharing (the floor never sees money).
  const pricedByName = contextOf(caller).audience === 'office' && looksPriced(input.originalName)
  // Only a price read from the NAME alone takes the floor off quietly: a person who ticked "priced" AND shared with a floor is told
  // in words (B-CP-014's refusal below), never silently changed.
  const floorOffQuietly = pricedByName && input.priced !== true
  const asked: Sharing = {
    visibility: normaliseVisibility(floorOffQuietly ? input.visibility?.filter((audience) => audience !== 'FLOOR') : input.visibility),
    companyId: input.companyId ?? null,
    floorSiteId: floorOffQuietly ? null : (input.floorSiteId ?? null),
    partyId: input.partyId ?? null,
  }
  // ---- B-OF-014 (order files tab; F5-B15, F5-B1): through the generic route an office person adds a file only to a record they reach
  // (the record's own scope: the same not-found as an unknown one), and never a fiscal paper to an order or a line (Finance and the
  // warehouse make those, through their own modules).
  if (path.generic && contextOf(caller).audience === 'office') {
    if (!(await officeReachesRecord(caller, input))) throw new NotFoundError('Record not found.')
    if (input.kind === 'FISCAL_ARCHIVE' && (input.recordType === 'SalesOrder' || input.recordType === 'SalesOrderLine')) {
      throw new ValidationError('Fiscal papers are made by Finance and the warehouse, not added to an order.', [{ path: 'body/kind', ...inWords('Pick a document, an attachment or a photo.', 'Scegli un documento, un allegato o una foto.') }], 'I documenti fiscali li fanno Amministrazione e magazzino: non si aggiungono a un ordine.')
    }
  }
  // ---- end B-OF-014
  // B-TH-003: through the generic route a portal or link share reaches the record's own party only.
  const sharing: Sharing = path.generic ? await withRecordParty(caller, input, asked) : asked
  questionFileStays({ recordType: input.recordType, visibility: sharing.visibility })
  const retention = retentionFor(input.kind, input.retainUntil ? new Date(input.retainUntil) : null, now)
  // B-TH-083: the tick files it as a measurement sheet (a document, an attachment or a photo of one; never for a floor).
  const category: FileCategory | null = input.measurementSheet ? MEASUREMENT_SHEET_CATEGORY : (input.category ?? null)
  const sheetProblem = category === MEASUREMENT_SHEET_CATEGORY ? measurementSheetProblem({ kind: input.kind, visibility: sharing.visibility }) : null
  // B-CP-014: the tick "This file shows prices" (a priced file never goes to a floor). s3-files: or its name (above).
  const priced = input.priced === true || pricedByName
  const pricedProblem = pricedFileProblem({ priced, visibility: sharing.visibility })
  const problems: Issue[] = [
    ...uploadProblems({ kind: input.kind, contentType, sizeBytes: input.sizeBytes, sha256: input.sha256, clip: path.clip }),
    ...(originalName === null ? [{ path: 'body/originalName', ...inWords('The file needs a name.', 'Il file ha bisogno di un nome.') }] : []),
    ...sharingProblems(sharing),
    ...retention.problems,
    ...(sheetProblem ? [{ path: 'body/measurementSheet', message: sheetProblem }] : []),
    ...(pricedProblem ? [{ path: 'body/priced', message: pricedProblem }] : []), // B-CP-014
  ]
  if (problems.length > 0) throw new ValidationError('The upload is not valid.', problems, 'Il file da caricare non va bene.')
  mayWrite(caller, FILES_UPLOAD, sharing)
  // Sharing with a floor, a portal or links is files.manage, at upload as afterwards (COL-050).
  if (sharing.visibility.length > 1) mayWrite(caller, FILES_MANAGE, sharing)
  const storeAccountId = await storeAccountOf(caller, sharing.companyId)

  const { result } = await command(caller, { name: 'files.requestUpload', idempotencyKey, input }, async (tools) => {
    const { tx, audit, now: at, context } = tools
    if (sharing.companyId !== null && !(await tx.company.findUnique({ where: { id: sharing.companyId }, select: { id: true } }))) {
      throw new NotFoundError('Company not found.')
    }
    await checkSite(tx, sharing)
    if (path.room) await askRoomForNew(tx, path.room, at)
    const id = newId()
    if (gainsCustomer(null, sharing)) await passKnownContent(tools, [{ id, sha256: input.sha256, companyId: sharing.companyId }], sharing.partyId, input.override)
    const storageKey = storageKeyFor({ tenantId: tenantOf(context), companyId: sharing.companyId, kind: input.kind, now: at, random: randomUUID() })
    const row = await tx.storedFile.create({
      data: {
        id,
        companyId: sharing.companyId,
        recordType: input.recordType,
        recordId: input.recordId,
        kind: input.kind,
        originalName: originalName!,
        contentType,
        sizeBytes: input.sizeBytes,
        sha256: input.sha256,
        storeAccountId,
        storageKey,
        visibility: sharing.visibility as FileAudience[],
        floorSiteId: sharing.floorSiteId,
        partyId: sharing.partyId,
        retainUntil: retention.retainUntil,
        ...(category ? { category } : {}),
        ...(priced ? { priced: true } : {}), // B-CP-014
        createdAt: at,
        updatedAt: at,
        createdById: context.audience === 'office' ? context.actorId : null,
      },
      select: SELECT_FOR.office,
    })
    audit({ recordType: 'StoredFile', recordId: id, companyId: sharing.companyId, after: { ...audited(row), ...(category ? { category } : {}), ...(priced ? { priced: markMoney('price', true) } : {}) /* B-CP-014 */ } })
    return { file: viewOf(row), storageKey }
  })
  const upload = await storeCall(() =>
    runtime.storage.presignUpload(caller, storeAccountId, {
      key: result.storageKey,
      contentType,
      sizeBytes: input.sizeBytes,
      sha256: input.sha256,
      expiresInSeconds: UPLOAD_URL_SECONDS,
      now: runtime.clock.now(),
    }),
  )
  return { file: result.file, upload: presignedView(upload) }
}

/** A file the API made itself: a rendered document (platform/documents), never bytes from a request. */
export interface GeneratedFile {
  readonly companyId: string | null
  readonly recordType: string
  readonly recordId: string
  readonly kind: FileKind
  readonly originalName: string
  readonly contentType: string
  readonly body: Uint8Array
  readonly visibility?: readonly FileAudience[] | undefined
  readonly floorSiteId?: string | null | undefined
  readonly partyId?: string | null | undefined
  /** Default: none, or ten years for the fiscal archive (retentionFor). */
  readonly retainUntil?: Date | null | undefined
  /**
   * B-CP-015: the document shows our prices (documents/model pricedDocument; a priced generator says it): born priced, opened only by
   * people who see prices, never shared with a floor. Default false.
   */
  readonly priced?: boolean | undefined
}

export interface GeneratedFileOptions {
  /** The command that makes the file (`documents.render`): its audit action and idempotency scope. Default files.storeGenerated. */
  readonly commandName?: Permission
  readonly idempotencyKey?: string | undefined
  /** What the audit row records beside the file: the document's type, number, layout and language. Plain JSON, no money. */
  readonly details?: Readonly<Record<string, string | number | boolean | null>>
}

/**
 * A generated file whose bytes are in the store and whose row is not written yet (putGeneratedFile → recordGeneratedFile).
 * Plain data: the row's content, sharing and retention as checked before the put.
 */
export interface PreparedGeneratedFile {
  readonly companyId: string | null
  readonly recordType: string
  readonly recordId: string
  readonly kind: FileKind
  readonly originalName: string
  readonly contentType: string
  readonly sizeBytes: number
  readonly sha256: string
  readonly visibility: readonly FileAudience[]
  readonly floorSiteId: string | null
  readonly partyId: string | null
  readonly retainUntil: Date | null
  readonly storeAccountId: string
  readonly storageKey: string
  /** B-W2b-160 (FV1:01): the file a copy was made from (prepareFileCopy); absent for a document the API made. */
  readonly sourceFileId?: string
  /** B-CP-014: it shows prices — born with its document (GeneratedFile.priced), or carried from the file a copy was made from. */
  readonly priced?: boolean
}

/**
 * The first half of storing a generated file, OUTSIDE any transaction: the file's rules (type, size, name, sharing,
 * retention), the tenant's store, a new random key, and the bytes put there (one gateway call, files.put). Nothing is
 * written to the database: recordGeneratedFile does that inside the caller's command. When that command never runs or
 * fails, the object stays behind with no row naming it: never listed, never downloadable, removed by a later sweep.
 */
export async function putGeneratedFile(runtime: FilesRuntime, caller: CommandCaller, file: GeneratedFile): Promise<PreparedGeneratedFile> {
  const context = contextOf(caller)
  if (context.audience !== 'office' && context.audience !== 'system') throw new ForbiddenError()
  const now = runtime.clock.now()
  const body = Buffer.from(file.body.buffer, file.body.byteOffset, file.body.byteLength)
  const sha256 = createHash('sha256').update(body).digest('hex')
  const contentType = normaliseContentType(file.contentType)
  const originalName = cleanFileName(file.originalName)
  const sharing: Sharing = {
    visibility: normaliseVisibility(file.visibility),
    companyId: file.companyId,
    floorSiteId: file.floorSiteId ?? null,
    partyId: file.partyId ?? null,
  }
  const retention = retentionFor(file.kind, file.retainUntil ?? null, now)
  // B-CP-014: a priced document is never shared with a floor.
  const pricedProblem = pricedFileProblem({ priced: file.priced === true, visibility: sharing.visibility })
  const problems: Issue[] = [
    ...uploadProblems({ kind: file.kind, contentType, sizeBytes: body.length, sha256 }),
    ...(originalName === null ? [{ path: 'body/originalName', ...inWords('The file needs a name.', 'Il file ha bisogno di un nome.') }] : []),
    ...sharingProblems(sharing),
    ...retention.problems,
    ...(pricedProblem ? [{ path: 'body/priced', message: pricedProblem }] : []),
  ]
  if (problems.length > 0) throw new ValidationError('The generated file is not valid.', problems, 'Il file creato non va bene.')
  const storeAccountId = await storeAccountOf(caller, sharing.companyId)
  const storageKey = storageKeyFor({ tenantId: tenantOf(context), companyId: sharing.companyId, kind: file.kind, now, random: randomUUID() })
  await storeCall(() => runtime.storage.put(caller, storeAccountId, { key: storageKey, contentType, body, sha256 }))
  return {
    companyId: sharing.companyId,
    recordType: file.recordType,
    recordId: file.recordId,
    kind: file.kind,
    originalName: originalName!,
    contentType,
    sizeBytes: body.length,
    sha256,
    visibility: sharing.visibility,
    floorSiteId: sharing.floorSiteId,
    partyId: sharing.partyId,
    retainUntil: retention.retainUntil,
    storeAccountId,
    storageKey,
    ...(file.priced === true ? { priced: true } : {}), // B-CP-014
  }
}

/**
 * The second half, INSIDE the caller's command (the module's own command, e.g. the one that names the file on its
 * record): the StoredFile row AVAILABLE (the …_files_guards trigger lets a generated document be born AVAILABLE), its
 * audit row and the event file.available, in the caller's transaction. A rollback leaves no row.
 */
export async function recordGeneratedFile(
  tools: Pick<CommandTools, 'tx' | 'audit' | 'emit' | 'now' | 'context'>,
  prepared: PreparedGeneratedFile,
  // B-TH-024: `category`, a carried copy keeps its source's (StoredFile.category, set with the row).
  options: { readonly action?: Permission; readonly details?: GeneratedFileOptions['details']; readonly category?: FileCategory | null } = {},
): Promise<FileView> {
  const { tx, now: at, context: inside } = tools
  const sharing: Sharing = { visibility: [...prepared.visibility], companyId: prepared.companyId, floorSiteId: prepared.floorSiteId, partyId: prepared.partyId }
  if (sharing.companyId !== null && !(await tx.company.findUnique({ where: { id: sharing.companyId }, select: { id: true } }))) {
    throw new NotFoundError('Company not found.')
  }
  await checkSite(tx, sharing)
  const id = newId()
  const row = await tx.storedFile.create({
    data: {
      id,
      companyId: prepared.companyId,
      recordType: prepared.recordType,
      recordId: prepared.recordId,
      kind: prepared.kind,
      originalName: prepared.originalName,
      contentType: prepared.contentType,
      sizeBytes: prepared.sizeBytes,
      sha256: prepared.sha256,
      storeAccountId: prepared.storeAccountId,
      storageKey: prepared.storageKey,
      status: 'AVAILABLE',
      availableAt: at,
      visibility: [...prepared.visibility] as FileAudience[],
      floorSiteId: prepared.floorSiteId,
      partyId: prepared.partyId,
      retainUntil: prepared.retainUntil,
      // B-W2b-160 (FV1:01): a copy names its source; the database checks the bytes match and the source is AVAILABLE.
      ...(prepared.sourceFileId ? { sourceFileId: prepared.sourceFileId } : {}),
      ...(options.category ? { category: options.category } : {}),
      // B-CP-014: born priced (a priced document), or carried from the file a copy was made from.
      ...(prepared.priced === true ? { priced: true } : {}),
      createdAt: at,
      updatedAt: at,
      createdById: inside.audience === 'office' ? inside.actorId : null,
    },
    select: SELECT_FOR.office,
  })
  tools.audit({ ...(options.action ? { action: options.action } : {}), recordType: 'StoredFile', recordId: id, companyId: prepared.companyId, after: { ...audited(row), ...(options.details ?? {}), ...(row.priced ? { priced: markMoney('price', true) } : {}) /* B-CP-014 */ } })
  // B-SA-002: the record's customer for the office's live wall (read here, from the record).
  tools.emit({ type: 'file.available', subject: id, companyId: row.companyId, payload: { fileId: id, recordType: row.recordType, recordId: row.recordId, kind: row.kind, partyId: await fileLivePartyId(tx, tenantOf(inside), row) } })
  return viewOf(row)
}

/**
 * Stores a file the API made itself (A1 §3.9: "stored in R2 with its hash, linked to the record"): the bytes go to the
 * tenant's store first (putGeneratedFile: one gateway call, files.put, under a new random key), then ONE command records
 * the file AVAILABLE with its audit row and the event file.available (recordGeneratedFile). The caller is an office
 * session or a tenant's system context and has checked its own permission for the record (quotes.send, ddt.issue,
 * documents.view for a preview…): no files.* permission is asked, as for every document the system makes. Sharing and
 * retention follow the upload's rules. A module that names the file on its own record in the same transaction calls the
 * two halves itself (invoicing: the invoice's XML and PDF).
 */
export async function storeGeneratedFile(runtime: FilesRuntime, caller: CommandCaller, file: GeneratedFile, options: GeneratedFileOptions = {}): Promise<FileView> {
  const prepared = await putGeneratedFile(runtime, caller, file)
  const input = {
    companyId: prepared.companyId,
    recordType: prepared.recordType,
    recordId: prepared.recordId,
    kind: prepared.kind,
    originalName: prepared.originalName,
    contentType: prepared.contentType,
    sizeBytes: prepared.sizeBytes,
    sha256: prepared.sha256,
    visibility: prepared.visibility,
    floorSiteId: prepared.floorSiteId,
    partyId: prepared.partyId,
    priced: prepared.priced === true, // B-CP-014
    details: options.details ?? null,
  }
  const { result } = await command(caller, { name: options.commandName ?? 'files.storeGenerated', idempotencyKey: options.idempotencyKey, input }, (tools) =>
    recordGeneratedFile(tools, prepared, options.details ? { details: options.details } : {}),
  )
  return result
}

/** Where a copy of a file goes: another record, maybe another kind, with its own sharing and retention. */
export interface FileCopyTarget {
  readonly companyId: string | null
  readonly recordType: string
  readonly recordId: string
  /** Default: the source's kind (a fiscal archive copy for a party is a DOCUMENT). */
  readonly kind?: FileKind | undefined
  /** Default: the source's name. */
  readonly originalName?: string | undefined
  readonly visibility?: readonly FileAudience[] | undefined
  readonly floorSiteId?: string | null | undefined
  readonly partyId?: string | null | undefined
  readonly retainUntil?: Date | null | undefined
}

/**
 * The first half of copying a stored file onto another record, OUTSIDE any transaction, like putGeneratedFile (B-W1-49:
 * a style's signed DoC, OFFICE only because it serves every customer, copied onto a shipment and shared with that
 * shipment's party; the copy is the evidence of what travelled). The source must be AVAILABLE; its bytes are read from
 * the store (files.read), checked against its SHA-256 and put under a new key (files.put) with the target's rules
 * (kind, sharing, retention). recordGeneratedFile then records the copy inside the caller's command. The caller is an
 * office session or a tenant's system context and has checked its own permission for both records: no files.*
 * permission is asked, as for generated files.
 */
export async function prepareFileCopy(runtime: FilesRuntime, caller: CommandCaller, sourceFileId: string, target: FileCopyTarget): Promise<PreparedGeneratedFile & { readonly sourceFileId: string }> {
  const context = contextOf(caller)
  if (context.audience !== 'office' && context.audience !== 'system') throw new ForbiddenError()
  const source = await readOffice(caller, sourceFileId)
  if (source.status !== 'AVAILABLE') throw new InvalidStateError(`This file is ${source.status}; only an available file is copied.`, 'Questo file non è disponibile: si copia solo un file disponibile.')
  const body = await storeCall(() => runtime.storage.read(caller, source.storeAccountId, source.storageKey, source.sizeBytes))
  if (!body) throw new ConflictError('The file is missing from the file store; nothing was copied.', 'Il file non è più nell’archivio: non è stato copiato niente.')
  if (createHash('sha256').update(body).digest('hex') !== source.sha256) throw new ConflictError('The stored file does not match its SHA-256; nothing was copied.', 'Il file salvato non corrisponde all’originale: non è stato copiato niente.')
  // Session 5 N23 (the brand wall): a copy of a floor person's file out of a chat with the brand starts with its plain name — on the new
  // record nothing says where it came from to a portal reader; the office still reads the own name as the copy's origin.
  const originalName = target.originalName ?? (await caller.withClient((client) => plainFloorNames(client, [source])))[0]!.originalName
  const prepared = await putGeneratedFile(runtime, caller, {
    companyId: target.companyId,
    recordType: target.recordType,
    recordId: target.recordId,
    kind: target.kind ?? source.kind,
    originalName,
    contentType: source.contentType,
    body,
    visibility: target.visibility,
    floorSiteId: target.floorSiteId,
    partyId: target.partyId,
    retainUntil: target.retainUntil,
    // B-CP-014: a copy of a priced file is priced (Use on, a restored version, a module's copy: the same bytes show the same prices).
    priced: source.priced === true,
  })
  return { ...prepared, sourceFileId: source.id }
}

/** Why a stored object is not the file that was announced, or null when it is. */
function mismatchOf(file: OfficeRow, object: StoredObject): QuarantineReason | null {
  if (object.sizeBytes !== file.sizeBytes) return 'size_mismatch'
  if (normaliseContentType(object.contentType ?? '') !== file.contentType) return 'type_mismatch'
  if (object.sha256 !== file.sha256) return 'checksum_mismatch'
  return null
}

/** Why a refused upload went: it is not what it says it is. Asked again, the same is said. */
export const UNREADABLE = 'type_mismatch' satisfies QuarantineReason

/**
 * A large one is held in memory while it is looked at, so one of them at a time; a photo is judged by its beginning and waits for nobody. Whoever stood in
 * that row for too long (many at once, a slow store) is taken unasked.
 */
const LARGE_LOOK = 1_048_576
const PATIENCE_MS = 20_000
const oneLarge = turns()

/** Whether what arrived can be opened (./opens.ts). A store that does not answer now, or gives less than it was asked for, keeps no file from arriving: it is taken unasked. */
export async function arrivedOpens(runtime: FilesRuntime, caller: CommandCaller, file: OfficeRow): Promise<boolean> {
  const first = bytesToLookAt(file.contentType, file.sizeBytes)
  if (first === null) return true
  const asked = Date.now()
  const look = async (): Promise<boolean> => {
    if (Date.now() - asked > PATIENCE_MS) return true
    const bytes = await runtime.storage.read(caller, file.storeAccountId, file.storageKey, file.sizeBytes, { first, glance: true }).catch(() => null)
    return !bytes || bytes.length < first || fileOpens(file.contentType, bytes, file.sizeBytes)
  }
  return first > LARGE_LOOK ? oneLarge(look) : look()
}

/**
 * nr-file-acts (next round 2026-12-18, A2): what a module adds INSIDE the confirm's own command, as renameFile's `also` — the portal's
 * new version of a customer's own file writes the person's row, after the print the change, and the quiet line in the same
 * transaction. It runs only in the command that confirmed the bytes, with the file as that command left it (AVAILABLE, or QUARANTINED:
 * held for its virus scan, or a mismatch); a repeated confirm and a scan run later never call it.
 */
export interface CompleteOptions {
  readonly also?: (tools: CommandTools, row: OfficeRow) => Promise<void>
}

/**
 * files.completeUpload: the store's HEAD decides AVAILABLE or QUARANTINED. Confirming an AVAILABLE file again changes
 * nothing. A file of a record type its module owns (owned.ts) is confirmed only by that module (`viaModule`).
 * A picture or a PDF that nobody could open is refused in words and goes at once (./opens.ts, refuseUpload).
 */
export async function completeUpload(runtime: FilesRuntime, caller: CommandCaller, fileId: string, idempotencyKey?: string, path: UploadPath = {}, options: CompleteOptions = {}): Promise<FileView> {
  const before = await readOffice(caller, fileId)
  mayWrite(caller, FILES_UPLOAD, { companyId: before.companyId, floorSiteId: null, partyId: null })
  assertGenericPath(before.recordType, before.kind, path)
  if (before.status === 'AVAILABLE') return viewOf(before)
  // Refused below, and asked again because that answer never arrived.
  if ((before.status === 'DELETED' || before.status === 'QUARANTINED') && before.quarantineReason === UNREADABLE && doesNotOpenWords(before.contentType)) throw doesNotOpen(before.contentType)
  // It went for want of room: the same is said while there is none.
  const { room } = path
  if (before.status === 'DELETED' && room && (await caller.withClient((client) => isFull(client, room, fileId)))) throw room.full()
  // B-W2a-42 (PLT-245): a file held for its virus scan is scanned again (the person's Try again).
  const again = processScanner()
  if (again && waitsForScan(before)) return (await scanFile(runtime, again, caller, fileId)).file
  if (before.status !== 'PENDING_UPLOAD') throw new InvalidStateError(`This file is ${before.status}; only a pending upload is confirmed.`, 'Questo file non aspetta più di essere caricato.')
  // B-W2b-160 (COL-052): a large upload in parts is completed through its own session (the store joins the parts first).
  await refuseLargeUploadConfirm(caller, fileId)
  const object = await storeCall(() => runtime.storage.head(caller, before.storeAccountId, before.storageKey))
  if (!object) throw new ConflictError('The upload has not arrived yet: send the file to its upload URL, then confirm it.', 'Il file non è ancora arrivato: finisci di caricarlo, poi conferma.')
  const reason = mismatchOf(before, object)
  if (reason === null && !(await arrivedOpens(runtime, caller, before))) {
    await refuseUpload(runtime, caller, fileId, doesNotOpenWords(before.contentType)!.en, path)
    throw doesNotOpen(before.contentType)
  }
  const scanner = scannerForUpload(before)

  const { result } = await command(
    caller,
    { name: 'files.completeUpload', idempotencyKey, input: { fileId }, record: { type: 'StoredFile', id: fileId, expectedVersion: before.version } },
    async (tools) => {
      const { tx, audit, emit, now, context: inside /* B-SA-002 */ } = tools
      const current = await tx.storedFile.findUniqueOrThrow({ where: { id: fileId }, select: SELECT_FOR.office })
      if (path.room) await askRoomForArrived(tx, path.room, fileId)
      // With a scanner, a matching upload waits QUARANTINED (`scan_pending`) until its scan says CLEAN (B-W2a-42).
      const to = reason === null && !scanner ? 'AVAILABLE' : 'QUARANTINED'
      assertTransition(fileMachine, current.status, to, { legalHold: current.legalHold, retainUntil: current.retainUntil, now })
      const change = await tx.storedFile.update({
        where: { id: fileId },
        data: reason !== null ? { status: to, quarantineReason: reason } : scanner ? heldForScan() : { status: to, availableAt: now },
        select: SELECT_FOR.office,
      })
      const row = again && !scanner && reason === null ? await tx.storedFile.update({ where: { id: fileId }, data: SCANNED_LATER, select: SELECT_FOR.office }) : change
      audit({ recordType: 'StoredFile', recordId: fileId, companyId: row.companyId, before: { status: current.status }, after: { status: row.status, quarantineReason: row.quarantineReason, ...(scanner ? { scanStatus: row.scanStatus } : {}) } })
      if (row.status === 'AVAILABLE') {
        emit({ type: 'file.available', subject: fileId, companyId: row.companyId, payload: { fileId, recordType: row.recordType, recordId: row.recordId, kind: row.kind, partyId: await fileLivePartyId(tx, tenantOf(inside), row) /* B-SA-002 */ } })
        // B-W2b-160 (COL-046): a later version that became AVAILABLE supersedes the earlier ones in this transaction.
        await supersedeEarlierVersions({ tx, audit, now }, fileId)
      }
      if (options.also) await options.also(tools, row) // nr-file-acts (A2)
      return viewOf(row)
    },
  ).catch(async (error: unknown) => {
    if (!(error instanceof NoRoomError)) throw error
    await refuseUpload(runtime, caller, fileId, error.said.message, path, null)
    throw error.said
  })
  if (scanner && reason === null) return (await scanFile(runtime, scanner, caller, fileId)).file
  return result
}

export interface Callers {
  /** The caller (its scope reads the file). */
  readonly caller: CommandCaller
  /** The caller's tenant acting as the system, for the store call of a floor, portal or link caller. */
  readonly system: (tenantId: string) => CommandCaller
}

/** The request acting as its tenant's system context (as the inbound route does): same database, office role, RLS forced. */
export function systemCallerOf(request: FastifyRequest): (tenantId: string) => CommandCaller {
  return (tenantId) => {
    const view = Object.create(request) as FastifyRequest
    view.factoryContext = systemContext(tenantId, String(request.id))
    return view
  }
}

/** A presigned GET for a file the caller may see (A1 §3.6: 60 seconds, always an attachment). */
export async function downloadFile(runtime: FilesRuntime, callers: Callers, fileId: string, path: UploadPath & { /** A module that shows what was taken back to the office opens it (its own page, its own right). */ readonly takenBack?: boolean } = {}) {
  const context = contextOf(callers.caller)
  const row = await readVisible(callers.caller, fileId, path)
  if (row.status !== 'AVAILABLE' && !(path.takenBack && row.status === 'REMOVED' && context.audience === 'office')) throw new InvalidStateError(`This file is ${row.status}; only an available file can be downloaded.`, 'Questo file non è disponibile: non si può scaricare.')
  // B-TH-083: a measurement sheet's opening is recorded (who, when, how).
  await recordSheetOpening(callers.caller, row, 'download')
  const storeCaller = context.audience === 'office' ? callers.caller : callers.system(tenantOf(context))
  // B-W2b-160 (COL-058): a portal or a link gets a picture only as its stripped copy (no EXIF, no position).
  const key = await keyShownTo(runtime, context, storeCaller, row)
  // B-W2b-F56: a key no upload could have made holds no bytes: missing (404), never a store call that fails as an outage.
  if (!isStorageKey(key)) throw new MissingFileError()
  const download = await storeCall(() =>
    runtime.storage.presignDownload(storeCaller, row.storeAccountId, {
      key,
      contentType: row.contentType,
      disposition: attachmentDisposition(row.originalName),
      expiresInSeconds: DOWNLOAD_URL_SECONDS,
      now: runtime.clock.now(),
    }),
  )
  return presignedView(download)
}

export async function getFile(caller: CommandCaller, fileId: string): Promise<FileView> {
  return viewOf(await readVisible(caller, fileId))
}

const AUDIENCE_FLAG: Partial<Record<RequestContext['audience'], FileAudience>> = { floor: 'FLOOR', partner: 'PARTNER', link: 'LINK' }

/** A record's files the caller may see, newest first (office: every one not deleted; others: the available ones shared with them). */
export async function listFiles(caller: CommandCaller, record: { readonly recordType: string; readonly recordId: string }): Promise<FileView[]> {
  const context = contextOf(caller)
  if (context.audience === 'link' && (context.record.type !== record.recordType || context.record.id !== record.recordId)) return []
  if (readsThroughModule(record.recordType)) return []
  // B-TH-029: an office list asks the record's own scope first (a record out of reach lists nothing).
  if (!(await officeReachesRecord(caller, record))) return []
  // A closed call for a person who is hurt: its files are for safety and the caller (else nothing).
  if (!(await opensCallFiles(caller, context, record))) return []
  // owr-s1-2 (D2 a): a chat group's files outside the office only for the group's people and the customer's buyer (else nothing).
  if (!(await outsideReachesGroupFile(caller, record))) return []
  // s2-draft-files: a draft's files outside the office only for who reads that draft (else nothing).
  if (!(await outsideReachesDraftFile(caller, record))) return []
  const columns: ScopeColumns = {
    company: { field: 'companyId', nullable: true },
    ...(context.audience === 'floor' ? { site: 'floorSiteId' } : {}),
    ...(context.audience === 'partner' || context.audience === 'link' ? { party: 'partyId' } : {}),
  }
  const flag = AUDIENCE_FLAG[context.audience]
  const where: Prisma.StoredFileWhereInput = {
    AND: [
      scopeWhere(actorOf(context), FILES_READ, columns) as Prisma.StoredFileWhereInput,
      { recordType: record.recordType, recordId: record.recordId },
      // s3-files (N11): a removed file is out of every record's list, as a deleted one (the order's ?removed=true read shows it).
      flag ? { visibility: { has: flag }, status: 'AVAILABLE' } : { status: LIVE_FILE_STATUS },
    ],
  }
  const listed = (await caller.withClient((client) =>
    client.storedFile.findMany({ where, select: selectFor(context), orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 500 }),
  )) as Row[]
  // fix-wall-1: outside the office a file whose content is another customer's is left out, uncounted (none for the office).
  const walled = await walledForOutside(caller, listed.map((row) => row.id))
  // The designer's wall: a customer's voice notes (and the files of its general conversation) are its words: left out, unannounced.
  const words = context.audience === 'office' && listed.some((row) => row.kind === 'AUDIO' || record.recordType === 'Party') ? await caller.withClient((client) => fileRecordScope(client, context.tenantId, record)) : null
  // A customer's message that has not gone: its files are nobody's but its writer's yet, for the office and for a colleague of theirs.
  const asTenant = context.audience === 'office' ? caller : context.audience === 'partner' ? tenantSystemOf(caller, context.tenantId) : null
  const shared = listed.filter((row) => row.visibility.includes('PARTNER')).map((row) => row.id)
  const waits = asTenant && shared.length > 0 ? await asTenant.withClient(async (client) => new Set([...(await unsentPortalFiles(client, shared)), ...(context.audience === 'partner' ? await filesOfWaitingMails(client, shared) : [])])) : new Set<string>()
  const shut = context.audience === 'office' && record.recordType === PRICE_LIST_PDF_RECORD ? await shutListPdfs(caller, record.recordId, listed.map((row) => row.id)) : record.recordType === TECH_PACK_RECORD ? await shutTechPackCopies(caller, record.recordId, listed.map((row) => row.id)) : new Set<string>()
  const open = listed.filter((row) => !walled.has(row.id) && !waits.has(row.id) && !shut.has(row.id) && !(words?.kind === 'record' && holdsFile(actorOf(context), words.recordType, words.scope, { kind: row.kind, visibility: row.visibility, createdById: row.createdById ?? null })))
  // Session 5 N23: outside the office a floor person's file of a chat with the brand has its plain name.
  const rows = outsidePartyOf(context) === null ? open : await caller.withClient((client) => plainFloorNames(client, open))
  // B-TH-083: an office reader without sales.measurements.view sees a record's sheets locked (counted, never named).
  const opens = !rows.some(isMeasurementSheet) || (await opensMeasurementSheets(caller, { ...record, companyId: rows[0]?.companyId ?? null }))
  // B-CP-014: a reader who does not see prices sees a record's priced files locked (counted, never named, no checksum).
  const sees = seesPricesOf(context)
  const views = rows
    .filter((row) => audienceSees(viewerOf(context), row))
    .map((row) => (!mayOpenPriced(row, sees) || !opensMoneyPaper(actorOf(context), row) ? lockedView(viewOf(row), PRICED_LOCK) : isMeasurementSheet(row) && !opens ? lockedView(viewOf(row)) : viewOf(row)))
  // B-TH-024: the office sees where a copy came from (the source's record, name and version), when it may open that record.
  // B-CP-014: a locked row keeps its origin's name empty too.
  if (context.audience !== 'office') return views
  return (await withOrigins(caller, views)).map((view) => (view.locked && view.origin ? { ...view, origin: { ...view.origin, originalName: '' } } : view))
}

/** B-TH-024: each copy's origin — its source file's record, name and version — for the office (null: its record out of reach). */
async function withOrigins(caller: CommandCaller, views: readonly FileView[]): Promise<FileView[]> {
  const sourceIds = [...new Set(views.flatMap((view) => (view.sourceFileId ? [view.sourceFileId] : [])))]
  if (sourceIds.length === 0) return [...views]
  const sources = await caller.withClient((client) => client.storedFile.findMany({ where: { id: { in: sourceIds } }, select: { id: true, recordType: true, recordId: true, kind: true, createdById: true, originalName: true, versionNo: true, companyId: true, category: true, priced: true /* B-CP-014 */ } }))
  const reachable = new Map<string, (typeof sources)[number]>()
  const sees = seesPricesOf(contextOf(caller)) // B-CP-014
  for (const source of sources) {
    if (!(await officeReachesRecord(caller, source))) continue
    // B-TH-083: a sheet's name is not shown to a reader who may not open it. B-CP-014: nor a priced source's to one who sees no prices.
    reachable.set(source.id, !mayOpenPriced(source, sees) || !opensMoneyPaper(actorOf(contextOf(caller)), source) || (isMeasurementSheet(source) && !(await opensMeasurementSheets(caller, source))) ? { ...source, originalName: '' } : source)
  }
  return views.map((view) => {
    if (!view.sourceFileId) return view
    const source = reachable.get(view.sourceFileId)
    return { ...view, origin: source ? { fileId: source.id, recordType: source.recordType, recordId: source.recordId, originalName: source.originalName, versionNo: source.versionNo } : null }
  })
}

/**
 * An upload that arrived and is of no use: a module looked into it and says no in words. It goes in the same request (its row DELETED with why, its bytes
 * out of the store), so it is not asked again and stands nowhere as held. One that the law keeps from its first day (a fiscal copy) cannot go: it is held,
 * never available, with the same reason. Only before its confirmation, by whoever may upload it.
 */
export async function refuseUpload(runtime: FilesRuntime, caller: CommandCaller, fileId: string, reason: string, path: UploadPath = {}, why: QuarantineReason | null = UNREADABLE): Promise<void> {
  const before = await readOffice(caller, fileId)
  mayWrite(caller, FILES_UPLOAD, { companyId: before.companyId, floorSiteId: null, partyId: null })
  assertGenericPath(before.recordType, before.kind, path)
  // Refused, or confirmed, by another ask of the same moment: there is nothing left to do.
  if (before.status !== 'PENDING_UPLOAD') return
  await command(caller, { name: 'files.refuseUpload', input: { fileId, reason }, record: { type: 'StoredFile', id: fileId, expectedVersion: before.version } }, async ({ tx, audit, now }) => {
    const current = await tx.storedFile.findUniqueOrThrow({ where: { id: fileId }, select: SELECT_FOR.office })
    const to = deleteBlockers(current, now).length > 0 ? 'QUARANTINED' : 'DELETED'
    assertTransition(fileMachine, current.status, to, { legalHold: current.legalHold, retainUntil: current.retainUntil, now })
    await tx.storedFile.update({ where: { id: fileId }, data: { status: to, ...(to === 'DELETED' ? { deletedAt: now, quarantineReason: why } : { quarantineReason: why ?? UNREADABLE }) }, select: { id: true } })
    audit({ ...(to === 'DELETED' ? { action: 'files.delete' } : {}), recordType: 'StoredFile', recordId: fileId, companyId: current.companyId, before: { status: current.status }, after: { status: to, quarantineReason: why }, reason })
    return { gone: to === 'DELETED' }
  }).then(
    ({ result }) => (result.gone ? removeContent(runtime, caller, [fileId]) : undefined),
    (error: unknown) => {
      if (!(error instanceof ConflictError)) throw error
    },
  )
}

/** files.delete: refused while retained or on legal hold; then its content, copies included, is removed from the store (gone.ts; what fails, the nightly sweep). */
export async function deleteFile(runtime: FilesRuntime, caller: CommandCaller, fileId: string, input: { version?: number | undefined; reason?: string | undefined }, idempotencyKey?: string) {
  const before = await readOfficeReached(caller, fileId) // B-PR-44
  mayWrite(caller, FILES_DELETE, { companyId: before.companyId, floorSiteId: null, partyId: null })
  questionFileStays(before)
  assertTransition(fileMachine, before.status, 'DELETED', { legalHold: before.legalHold, retainUntil: before.retainUntil, now: runtime.clock.now() })
  // B-OF-012: a paper Nexus made (a generated document, an invoice's file, a proof of delivery, a return label) is never removed.
  if ((await caller.withClient((client) => madePapersOf(client, [fileId]))).size > 0) throw new ConflictError(MADE_WORDS.delete)
  // A picture papers were made with stays: a look is used again, a paper is made later.
  if (await caller.withClient((client) => onPapers(client, before))) throw new ConflictError(MADE_WORDS.picture)
  const { result } = await command(
    caller,
    { name: 'files.delete', idempotencyKey, input: { fileId, ...input }, record: { type: 'StoredFile', id: fileId, expectedVersion: input.version } },
    async ({ tx, audit, emit, now, context }) => {
      const current = await tx.storedFile.findUniqueOrThrow({ where: { id: fileId }, select: SELECT_FOR.office })
      assertTransition(fileMachine, current.status, 'DELETED', { legalHold: current.legalHold, retainUntil: current.retainUntil, now })
      const row = await tx.storedFile.update({ where: { id: fileId }, data: { status: 'DELETED', deletedAt: now }, select: SELECT_FOR.office })
      audit({ recordType: 'StoredFile', recordId: fileId, companyId: row.companyId, before: { status: current.status }, after: { status: 'DELETED' }, ...(input.reason ? { reason: input.reason } : {}) })
      // B-OF-015: every screen that reads the record's files re-reads them.
      emit({ type: 'file.removed', subject: fileId, companyId: row.companyId, payload: { fileId, recordType: row.recordType, recordId: row.recordId, fileIds: [fileId], partyId: await fileLivePartyId(tx, tenantOf(context), row) } })
      return viewOf(row)
    },
  )
  await removeContent(runtime, caller, [fileId])
  return result
}

/**
 * Keeps files at least until `retainUntil`, inside the caller's own command (a module that must keep a record's files:
 * compliance keeps a registered certificate's PDF, Reg. (EU) 2016/425 art. 8(3)). The caller checked its own
 * permission for the record; no files.* permission is asked, as for generated files. A file already kept longer, or
 * deleted, is left as it is: the date only moves later (the …_files_guards trigger refuses anything else). One audit
 * row per changed file, as files.setRetention writes it. Returns the files it changed.
 */
export async function retainFilesInCommand(tools: Pick<CommandTools, 'tx' | 'audit'>, fileIds: readonly string[], retainUntil: Date, reason: string): Promise<string[]> {
  const rows = await tools.tx.storedFile.findMany({ where: { id: { in: [...fileIds] }, status: { not: 'DELETED' } }, select: { id: true, companyId: true, retainUntil: true, legalHold: true }, orderBy: { id: 'asc' } })
  const changed: string[] = []
  for (const row of rows) {
    if (row.retainUntil !== null && row.retainUntil >= retainUntil) continue
    await tools.tx.storedFile.update({ where: { id: row.id }, data: { retainUntil, version: { increment: 1 } }, select: { id: true } })
    tools.audit({
      action: 'files.setRetention',
      recordType: 'StoredFile',
      recordId: row.id,
      companyId: row.companyId,
      before: { legalHold: row.legalHold, retainUntil: iso(row.retainUntil) },
      after: { legalHold: row.legalHold, retainUntil: iso(retainUntil) },
      reason,
    })
    changed.push(row.id)
  }
  return changed
}

/** files.setVisibility: who sees the file (COL-050). The caller needs files.manage for the new site and party too. */
export async function setVisibility(
  caller: CommandCaller,
  fileId: string,
  input: { visibility: readonly FileAudience[]; floorSiteId?: string | null | undefined; partyId?: string | null | undefined; version: number; override?: OverrideInput | undefined },
  idempotencyKey?: string,
): Promise<FileView> {
  const before = await readOfficeReached(caller, fileId) // B-PR-44
  // B-TH-003: a portal or link share reaches the file's record's own party only.
  const sharing: Sharing = await withRecordParty(caller, before, {
    visibility: normaliseVisibility(input.visibility),
    companyId: before.companyId,
    floorSiteId: input.floorSiteId ?? null,
    partyId: input.partyId ?? null,
  })
  mayWrite(caller, FILES_MANAGE, { companyId: before.companyId, floorSiteId: null, partyId: null })
  mayWrite(caller, FILES_MANAGE, sharing)
  questionFileOnlyNarrows(before, sharing.visibility)
  return writeSharing(caller, before, sharing, { name: 'files.setVisibility', input: { fileId, ...input }, version: input.version, idempotencyKey, override: input.override })
}

/**
 * The one write of a file's sharing (session 5 N23: shared with a chat with the floor, threads/chat/bridge-files.ts, which has its own
 * right): the caller asked who may, read the file (`before`) and worked out `sharing`. The file's own rules, one audit row
 * files.setVisibility by whoever pressed it, file.visibility_changed.
 */
export async function writeSharing(
  caller: CommandCaller,
  before: OfficeRow,
  sharing: Sharing,
  spec: { readonly name: Permission; readonly input: unknown; readonly version: number; readonly idempotencyKey: string | undefined; /** The person's yes to a file the factory has already. */ readonly override?: OverrideInput | undefined },
): Promise<FileView> {
  const fileId = before.id
  if (before.status === 'DELETED') throw new InvalidStateError('This file is deleted.', 'Questo file è eliminato.')
  if (before.status === 'PENDING_UPLOAD') throw new InvalidStateError('This file has not arrived yet: share it when it is here.', 'Questo file non è ancora arrivato: condividilo quando c’è.')
  if (before.status === 'REMOVED') throw new InvalidStateError('This file is removed: put it back first.', 'Questo file è stato tolto: prima rimettilo.') // s3-files (N11)
  // B-W2b-160 (COL-046): a superseded version is read-only: its sharing may only narrow (the database holds the same rule).
  if (before.supersededAt !== null && !sharingNarrows(before, sharing)) {
    throw new InvalidStateError('This is an earlier version: it is never shared more widely. Share the current version instead.', 'Questa è una versione vecchia: non si condivide con altri. Condividi quella di adesso.')
  }
  // B-CP-014: a priced file is never shared with a floor.
  const pricedProblem = pricedFileProblem({ priced: before.priced, visibility: sharing.visibility })
  const problems = [...sharingProblems(sharing), ...(pricedProblem ? [{ path: 'body/visibility', message: pricedProblem }] : [])]
  if (problems.length > 0) throw new ValidationError('The sharing is not valid.', problems, 'La condivisione non va bene.')
  const { result } = await command(
    caller,
    { name: spec.name, idempotencyKey: spec.idempotencyKey, input: spec.input, record: { type: 'StoredFile', id: fileId, expectedVersion: spec.version } },
    async (tools) => {
      const { tx, audit, emit, context } = tools
      await checkSite(tx, sharing)
      if (gainsCustomer(before, sharing)) await passKnownContent(tools, [before], sharing.partyId, spec.override)
      const row = await tx.storedFile.update({
        where: { id: fileId },
        data: { visibility: sharing.visibility as FileAudience[], floorSiteId: sharing.floorSiteId, partyId: sharing.partyId },
        select: SELECT_FOR.office,
      })
      audit({
        action: 'files.setVisibility',
        recordType: 'StoredFile',
        recordId: fileId,
        companyId: row.companyId,
        before: { visibility: before.visibility, floorSiteId: before.floorSiteId, partyId: before.partyId },
        after: { visibility: row.visibility, floorSiteId: row.floorSiteId, partyId: row.partyId },
      })
      // B-OF-015: shared or taken back — every screen that reads the record's files re-reads them (no name).
      emit({ type: 'file.visibility_changed', subject: fileId, companyId: row.companyId, payload: { fileId, recordType: row.recordType, recordId: row.recordId, audiences: [...row.visibility], partyId: await fileLivePartyId(tx, tenantOf(context), row) } })
      // owb- (F1, S2's ask 13:40; design § 5zi F quiet lines): a file of an order (or of a Sent order) that the customer can open now
      // writes ONE quiet line in that order's chat — only when it GAINS the customer; an office-only, priced or floor-only change says nothing.
      if (isQuietFileRecord(row.recordType) && !before.visibility.includes('PARTNER') && row.visibility.includes('PARTNER')) {
        await writeQuietLine(tools, { record: { type: row.recordType, id: row.recordId }, actorId: context.audience === 'office' ? context.actorId : null, eventKey: 'quiet.fileShared', eventArgs: { fileId, fileName: quietText(row.originalName) } }) // owr-s2-c6: P files.js:85 "added a file: X"
      }
      return viewOf(row)
    },
  )
  return result
}

/** owb- (F1): the records whose shared files speak a quiet line (platform/threads/quiet-lines.ts): an order, a Draft or Sent order (a draft stays silent there). */
const isQuietFileRecord = (recordType: string): recordType is 'SalesOrder' | 'PortalOrderRequest' => recordType === 'SalesOrder' || recordType === 'PortalOrderRequest'

/** files.setRetention: the legal hold on or off, and the retention date (only ever later). */
export async function setRetention(
  runtime: FilesRuntime,
  caller: CommandCaller,
  fileId: string,
  input: { legalHold?: boolean | undefined; retainUntil?: string | undefined; reason: string; version: number },
  idempotencyKey?: string,
): Promise<FileView> {
  const before = await readOfficeReached(caller, fileId) // B-PR-44
  mayWrite(caller, FILES_MANAGE, { companyId: before.companyId, floorSiteId: null, partyId: null })
  if (before.status === 'DELETED') throw new InvalidStateError('This file is deleted.', 'Questo file è eliminato.')
  if (input.legalHold === undefined && input.retainUntil === undefined) {
    throw new ValidationError('Nothing to change.', [{ path: 'body', ...inWords('Send legalHold, retainUntil or both.', 'Scegli il blocco legale, la data di conservazione o tutti e due.') }], 'Non c’è niente da cambiare.')
  }
  const retainUntil = input.retainUntil === undefined ? undefined : new Date(input.retainUntil)
  if (retainUntil !== undefined && (retainUntil <= runtime.clock.now() || (before.retainUntil !== null && retainUntil < before.retainUntil))) {
    throw new ValidationError('The retention date only moves later.', [
      { path: 'body/retainUntil', ...inWords(before.retainUntil ? `Expected ${toUtcIso(before.retainUntil)} or later.` : 'Expected a date in the future.', before.retainUntil ? `Scegli ${toUtcIso(before.retainUntil)} o più tardi.` : 'Scegli una data futura.') },
    ], 'La data di conservazione si sposta solo in avanti.')
  }
  const { result } = await command(
    caller,
    { name: 'files.setRetention', idempotencyKey, input: { fileId, ...input }, record: { type: 'StoredFile', id: fileId, expectedVersion: input.version } },
    async ({ tx, audit }) => {
      const row = await tx.storedFile.update({
        where: { id: fileId },
        data: { ...(input.legalHold === undefined ? {} : { legalHold: input.legalHold }), ...(retainUntil === undefined ? {} : { retainUntil }) },
        select: SELECT_FOR.office,
      })
      audit({
        recordType: 'StoredFile',
        recordId: fileId,
        companyId: row.companyId,
        before: { legalHold: before.legalHold, retainUntil: iso(before.retainUntil) },
        after: { legalHold: row.legalHold, retainUntil: iso(row.retainUntil) },
        reason: input.reason,
      })
      return viewOf(row)
    },
  )
  return result
}

// ---- B-CP-014 (customer page plan, the money wall D6; review B1): mark a file as showing prices, or take the mark off -----------
/** The most files one mark reaches (a series and its copies; far more than any document has). */
export const PRICED_REACH_MAX = 500

const REACH = { id: true, companyId: true, priced: true, seriesId: true, /* B-OF-013 */ visibility: true, floorSiteId: true } as const satisfies Prisma.StoredFileSelect
type Reached = Prisma.StoredFileGetPayload<{ select: typeof REACH }>

/**
 * The files a mark reaches, inside its command: every version of the series (the first one, `root`, and the later ones, deleted
 * and superseded ones too: the database lets each take the flag) and, when MARKING, the copies made of any of them and their own
 * versions, up to MAX_COPY_HOPS copies down (the same bytes show the same prices). Taking the mark off reaches the series only:
 * a copy on another record keeps its lock until someone who sees prices takes it off there.
 */
async function pricedReachOf(tx: Pick<CommandTx, 'storedFile'>, root: string, marking: boolean): Promise<Reached[]> {
  const found = new Map<string, Reached>()
  for (const row of await tx.storedFile.findMany({ where: { OR: [{ id: root }, { seriesId: root }] }, select: REACH })) found.set(row.id, row)
  let frontier = marking ? [...found.keys()] : []
  for (let hop = 0; hop < MAX_COPY_HOPS && frontier.length > 0 && found.size < PRICED_REACH_MAX; hop++) {
    const copies = await tx.storedFile.findMany({ where: { sourceFileId: { in: frontier } }, select: REACH })
    const roots = [...new Set(copies.map((copy) => copy.seriesId ?? copy.id))]
    const versions = roots.length === 0 ? [] : await tx.storedFile.findMany({ where: { OR: [{ id: { in: roots } }, { seriesId: { in: roots } }] }, select: REACH })
    frontier = []
    for (const row of [...copies, ...versions]) {
      if (found.has(row.id)) continue
      found.set(row.id, row)
      frontier.push(row.id)
    }
  }
  return [...found.values()].slice(0, PRICED_REACH_MAX)
}

/**
 * "This file shows prices" said of a file that lies here already, inside another command (the same file came again with a mail, and the person ticked it):
 * what the mark of `setPriced` does, to every version and copy, off every floor, with an audit row for each and one event.
 */
export async function pricedInCommand(tools: Pick<CommandTools, 'tx' | 'audit' | 'emit' | 'context'>, fileId: string): Promise<void> {
  const { tx, audit, emit } = tools
  const file = await tx.storedFile.findUniqueOrThrow({ where: { id: fileId }, select: { id: true, companyId: true, recordType: true, recordId: true, seriesId: true, priced: true } })
  if (file.priced) return
  const changed: string[] = []
  for (const other of await pricedReachOf(tx, file.seriesId ?? file.id, true)) {
    const floorless = other.visibility.includes('FLOOR') ? { visibility: other.visibility.filter((audience) => audience !== 'FLOOR'), floorSiteId: null } : null
    if (other.priced && floorless === null) continue
    await tx.storedFile.update({ where: { id: other.id }, data: { priced: true, ...(floorless ?? {}), version: { increment: 1 } }, select: { id: true } })
    audit({ action: 'files.setPriced', recordType: 'StoredFile', recordId: other.id, companyId: other.companyId, before: { priced: markMoney('price', other.priced), ...(floorless ? { visibility: other.visibility, floorSiteId: other.floorSiteId } : {}) }, after: { priced: markMoney('price', true), byFileId: fileId, ...(floorless ?? {}) } })
    changed.push(other.id)
  }
  emit({ type: 'file.priced_changed', subject: fileId, companyId: file.companyId, payload: { fileId, recordType: file.recordType, recordId: file.recordId, priced: true, fileIds: changed.slice(0, PRICED_REACH_MAX), partyId: await fileLivePartyId(tx, tenantOf(tools.context), file) } })
}

/**
 * POST /files/:fileId/priced {priced, version}: "Mark as priced" — anyone in the office who reaches the file's record (files.read
 * over it, the record's own scope as every change by id) marks it; only someone who sees prices takes the mark off (403 in
 * words: then everyone who reaches the record opens it). A person who does not see prices never learns more of a priced file than
 * its lock (its view answers locked, a mark asked again changes nothing). The mark reaches every version of the series and, when
 * marking, its copies (pricedReachOf): one audit row per file, the event file.priced_changed (the record's file panel and search).
 */
export async function setPriced(caller: CommandCaller, fileId: string, input: { readonly priced: boolean; readonly version: number }, idempotencyKey?: string): Promise<FileView> {
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new NotFoundError('File not found.')
  const before = await readOffice(caller, fileId)
  if (!(await officeReachesRecord(caller, before)) || !can(actorOf(context), FILES_READ, { companyId: before.companyId })) throw new NotFoundError('File not found.')
  const sees = seesPricesOf(context)
  if (!input.priced && !sees) throw pricedUnmarkHeld()
  // The answer from the file's view (plain JSON: a command never returns a Date), locked as every list locks it.
  const shown = async (view: FileView): Promise<FileView> =>
    !mayOpenPriced(view, sees) || !opensMoneyPaper(actorOf(context), view) ? lockedView(view, PRICED_LOCK) : isMeasurementSheet(view) && !(await opensMeasurementSheets(caller, view)) ? lockedView(view) : view
  if (before.priced === input.priced) return shown(viewOf(before))
  // ---- B-OF-012: a document that shows our prices by its kind (a priced generated document, an invoice's file) never loses the mark.
  if (!input.priced) {
    const root = before.seriesId ?? before.id
    const born = await caller.withClient(async (client) => madePapersOf(client, (await client.storedFile.findMany({ where: { OR: [{ id: root }, { seriesId: root }] }, select: { id: true } })).map((row) => row.id)))
    if ([...born.values()].some((fact) => fact.bornPriced)) throw new ConflictError(MADE_WORDS.unmark)
  }
  // ---- end B-OF-012
  const { result } = await command(
    caller,
    { name: 'files.setPriced', idempotencyKey, input: { fileId, ...input }, record: { type: 'StoredFile', id: fileId, expectedVersion: input.version } },
    async ({ tx, audit, emit, context: inside }) => {
      const reached = await pricedReachOf(tx, before.seriesId ?? before.id, input.priced)
      const changed: string[] = []
      // ---- B-OF-013: marking priced takes the floor off every file it reaches (a priced file never goes to a floor), in this command.
      const offTheFloor = (row: { readonly visibility: readonly string[] }) => (input.priced && row.visibility.includes('FLOOR') ? { visibility: row.visibility.filter((audience) => audience !== 'FLOOR') as FileAudience[], floorSiteId: null } : null)
      for (const other of reached) {
        const floorless = other.id === fileId ? null : offTheFloor(other)
        if (other.id === fileId || (other.priced === input.priced && floorless === null)) continue
        await tx.storedFile.update({ where: { id: other.id }, data: { priced: input.priced, ...(floorless ?? {}), version: { increment: 1 } }, select: { id: true } })
        audit({ action: 'files.setPriced', recordType: 'StoredFile', recordId: other.id, companyId: other.companyId, before: { priced: markMoney('price', other.priced), ...(floorless ? { visibility: other.visibility, floorSiteId: other.floorSiteId } : {}) }, after: { priced: markMoney('price', input.priced), byFileId: fileId, ...(floorless ? { visibility: floorless.visibility, floorSiteId: null } : {}) } })
        changed.push(other.id)
      }
      const own = reached.find((other) => other.id === fileId)
      const ownFloorless = own ? offTheFloor(own) : null
      const row = await tx.storedFile.update({ where: { id: fileId }, data: { priced: input.priced, ...(ownFloorless ?? {}) }, select: SELECT_FOR.office })
      // ---- end B-OF-013
      audit({ recordType: 'StoredFile', recordId: fileId, companyId: row.companyId, before: { priced: markMoney('price', before.priced), ...(ownFloorless ? { visibility: before.visibility, floorSiteId: before.floorSiteId } : {}) }, after: { priced: markMoney('price', row.priced), alsoFileIds: changed, ...(ownFloorless ? { visibility: row.visibility, floorSiteId: null } : {}) } })
      emit({
        type: 'file.priced_changed',
        subject: fileId,
        companyId: row.companyId,
        payload: { fileId, recordType: row.recordType, recordId: row.recordId, priced: row.priced, fileIds: [fileId, ...changed].slice(0, PRICED_REACH_MAX), partyId: await fileLivePartyId(tx, tenantOf(inside), row) },
      })
      return viewOf(row)
    },
  )
  return shown(result)
}
// ---- end B-CP-014
