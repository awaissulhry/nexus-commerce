import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import { PORTAL_UPLOAD } from '@nexus/factory-domain/auth/partners/permissions'
import { FILES_DELETE, FILES_UPLOAD } from '@nexus/factory-domain/auth/permissions/catalogue'
import { inWords, ConflictError, DomainError, ForbiddenError, InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, type Permission, type ScopedRecord } from '@nexus/factory-domain/core/permissions'
import { mayOpenPriced } from '@nexus/factory-domain/files/priced'
import { seriesRootOf } from '@nexus/factory-domain/files/versions/rules'
import {
  FILE_PUT_BACK_ACTION,
  FILE_REMOVED_ACTION,
  PORTAL_FILE_PUT_BACK_ACTION,
  PORTAL_FILE_REMOVED_ACTION,
  PORTAL_FILE_RENAMED_ACTION,
  PORTAL_FILE_REPLACED_ACTION,
} from '@nexus/factory-domain/sales/order-log/faces'
import type { CustomerFileAct } from '@nexus/factory-domain/sales/orders/change-notes'
import { PORTAL_RETURNS_REQUEST } from '@nexus/factory-domain/sales/portal-returns/permissions'
import { SALES_RETURNS_INSPECT } from '@nexus/factory-domain/sales/returns/permissions'
import { assertTransition } from '@nexus/factory-domain/state/machine'
import { quietText, type QuietLineKey } from '@nexus/factory-domain/threads/quiet-lines'
import { partnerLocaleOf } from '@nexus/factory-domain/threads/partner/rules'
import { portalUploadWords } from '@nexus/factory-domain/threads/partner/uploads'
import { nameInstead } from '../../brand-privacy/facts'
import { command, StaleVersionError, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import type { FileView } from '../../../platform/files/contract'
import { contentWalledFor } from '../../../platform/files/content-wall'
import { isRequestRecord, opensRequestFile } from '../../../platform/files/draft-read' // s2-draft-files
import { completeUpload, contextOf, mayWrite, readOfficeReached, SELECT_FOR, systemCallerOf, tenantOf, viewOf, type OfficeRow } from '../../../platform/files/files'
import { MADE_WORDS, madePapersOf } from '../../../platform/files/made'
import { fileLivePartyId } from '../../../platform/files/record-scope'
import { assertOutsideUploadsOpen, outsideUploadsWords } from '../../../platform/files/multipart/outside'
import { fileMachine, uploadProblems, type FileKind } from '../../../platform/files/rules'
import { SCAN_REASONS } from '../../../platform/files/scan/rules'
import type { FilesRuntime } from '../../../platform/files/service'
import { renameFile } from '../../../platform/files/versions/document'
import { lockSeries, requestNewVersion } from '../../../platform/files/versions/versions'
import { commandOn } from '../../../platform/portal/tasks/clock'
import { partnerUploader } from '../../../platform/threads/partner/service'
import { UPLOAD_ACTION } from '../../../platform/threads/partner/upload-action'
import { writeQuietLine, writeQuietLineAfter } from '../../../platform/threads/quiet-lines'
import { portalReader, type PortalReader } from '../portal-orders/access'
import { familyPlaceOf, familyRecordsOf, isOpenOrder, isOrderFamily, type FamilyPlace } from './family'
import { ASK_FILE_RECORD } from '../line-asks/store'
import { STANDING_PRINT } from '../../production/print-start/standing'
import { caseChangeRefusal, FILE_ACT_REFUSALS, isClosedOrder, isEndedRequest, isRequestFile, isRequestSheet, PHOTO_ADDED_ACTION, PHOTO_ADDED_BY_LINK_ACTION, portalChangeRefusal, portalPutBackRefusal, putBackOffered, type FileActRefusal } from './rules'

/**
 * s3-files (owner round 2026-12-17, Session 3 PR 1, N11 / N31; contract § 1, § 3, § 5) — files like Gmail on an order's family
 * (./family.ts ORDER_FAMILY: an order, its lines, its new-line asks, its Draft/Sent order and that one's lines):
 *
 *   office   POST /files/:fileId/remove {reason?}       the file's document (every version) and its copies in the family REMOVED —
 *                                                       the bytes stay; files.delete over the order (the order's files right)
 *            POST /files/:fileId/put-back              the same document back (AVAILABLE); the same right
 *            (the office's Delete of an order's file — DELETE /files/:id, POST /files/:id/delete-document — removes it the same way)
 *   portal   POST /portal/files/:fileId/remove {reason?}   the customer's OWN file only (its first version came from this customer's portal,
 *            POST /portal/files/:fileId/put-back            followed through a copy's source: at Confirm the request's files are
 *            POST /portal/files/:fileId/rename {version, name}       copied to the order), with portal.upload over the order, never a
 *            POST /portal/files/:fileId/versions {as the office's}   preview; rename and versions as the office's routes, the new
 *            POST /portal/files/:newFileId/complete                  version's bytes confirmed by the last one
 *
 * THE WALLS: a file is found by its id only through its record (./family.ts): another company's or customer's file — and a file the
 * person may not open (not shared with the party, priced without the price grain, walled content) — is "File not found." (404, never
 * 403, never counted). The factory's own file on the customer's order: 403 in words. A file outside the family: 409 in words (it is
 * deleted as before). A fiscal paper or a paper Nexus made is never removed. ./rules.ts: nothing changes from the portal on a closed or
 * cancelled order, from either door on a withdrawn or refused request; a measurement sheet of a Draft / Sent order is changed by neither door here (the draft's own remove deletes it, with its
 * people); the customer puts back only what its own side removed. A new version from the portal is an upload from outside: it waits
 * for the virus scanner as every other one (assertOutsideUploadsOpen).
 *
 * WRITES: one command per act — the files (status, its version), one audit row on the file asked (the act, every file id, the order's
 * place), file.removed / file.put_back. The portal's act runs as the tenant's system over the order's company and the party (the
 * partner role writes no file); in the SAME command (nr-file-acts, A2: portalPersonInCommand) the person's own audit row, written as
 * them (the order log's "File removed" by them) and, when the customer changed a file of a PRINTED, open order (replace, remove, put
 * back), sales_order.customer_file_changed (the change-note writer tells the office and the floor). One quiet chat line per act, in the
 * act's command too, only when the file is shared with the customer (a priced file carries no name).
 */

type Reader = FactoryClient | CommandTx

/** How far a copy's source is followed (as the content wall). */
const MAX_HOPS = 8

type ActLocale = 'en' | 'it'
/** The refusals of an act, for the office (English) and the customer (the person's language). */
export const FILE_ACT_WORDS = Object.freeze({
  notFamily: { en: 'Only the files of an order are removed: this file is deleted instead.', it: 'Si rimuovono solo i file di un ordine: questo file si elimina.' },
  fiscal: { en: 'A fiscal paper is kept by law: it stays on the order.', it: "Un documento fiscale si conserva per legge: resta nell'ordine." },
  made: { en: MADE_WORDS.delete, it: 'Un documento creato da Nexus si sostituisce con una nuova versione, non si rimuove.' },
  alreadyRemoved: { en: 'This file is already removed.', it: 'Questo file è già stato rimosso.' },
  notRemoved: { en: 'This file is not removed: there is nothing to put back.', it: "Questo file non è stato rimosso: non c'è niente da rimettere." },
  notAvailable: { en: 'Only a file that is there can be removed.', it: "Si può rimuovere solo un file che c'è." },
  factoryFile: { en: "This is the factory's file: ask the factory to change it.", it: 'Questo file è della fabbrica: chiedete alla fabbrica di cambiarlo.' },
  preview: { en: 'A preview of the portal changes no file.', it: "Un'anteprima del portale non cambia nessun file." },
} as const)

// ---- the document: its versions and its copies in the family ----------------------------------------------------------------

const keyOf = (row: { readonly recordType: string; readonly recordId: string }): string => `${row.recordType}:${row.recordId}`

/** The file's document (its series' versions, not deleted) and every copy of it inside the family (a copy's source too), each series whole. */
export async function documentOf(db: Reader, file: Pick<OfficeRow, 'id' | 'seriesId'>, family: ReadonlySet<string>): Promise<OfficeRow[]> {
  const rows = new Map<string, OfficeRow>()
  const seen = new Set<string>()
  let roots = [seriesRootOf(file)]
  for (let hop = 0; hop < MAX_HOPS && roots.length > 0; hop++) {
    const fresh = [...new Set(roots)].filter((root) => !seen.has(root))
    for (const root of fresh) seen.add(root)
    if (fresh.length === 0) break
    const members = (await db.storedFile.findMany({ where: { OR: [{ id: { in: fresh } }, { seriesId: { in: fresh } }], status: { not: 'DELETED' } }, select: SELECT_FOR.office })) as OfficeRow[]
    for (const member of members) if (family.has(keyOf(member))) rows.set(member.id, member)
    const ids = members.map((member) => member.id)
    const copies = ids.length === 0 ? [] : await db.storedFile.findMany({ where: { sourceFileId: { in: ids }, status: { not: 'DELETED' } }, select: { id: true, seriesId: true, recordType: true, recordId: true } })
    const sourceIds = members.flatMap((member) => (member.sourceFileId && !rows.has(member.sourceFileId) ? [member.sourceFileId] : []))
    const sources = sourceIds.length === 0 ? [] : await db.storedFile.findMany({ where: { id: { in: sourceIds }, status: { not: 'DELETED' } }, select: { id: true, seriesId: true, recordType: true, recordId: true } })
    roots = [...copies, ...sources].filter((row) => family.has(keyOf(row))).map((row) => seriesRootOf(row))
  }
  return [...rows.values()].sort((a, b) => (a.id < b.id ? -1 : 1))
}

/** Why the document may not be removed (throws in words): a fiscal paper, a paper Nexus made. */
async function refuseRemove(db: Reader, rows: readonly OfficeRow[], locale: ActLocale = 'en'): Promise<void> {
  if (rows.some((row) => row.kind === 'FISCAL_ARCHIVE')) throw new ConflictError(FILE_ACT_WORDS.fiscal[locale])
  if ((await madePapersOf(db, rows.map((row) => row.id))).size > 0) throw new ConflictError(FILE_ACT_WORDS.made[locale])
}

// ---- whose file: the customer's own (its first version came from its portal) or the factory's ---------------------------------

/** The audit actions that name, in `after.fileId`, a file a portal person added (the person's own row). */
const PORTAL_ADD_ACTIONS = ['portalOrders.addFile', 'portalOrdering.addDraftFile', /* s4 (N30): a photo of a return or a complaint, from the portal or by a claim link */ PHOTO_ADDED_ACTION, PHOTO_ADDED_BY_LINK_ACTION] as const

export interface FileOwner {
  readonly side: 'CUSTOMER' | 'FACTORY'
  /** CUSTOMER: the party whose person added it. */
  readonly partyId: string | null
  /** The person who added it (an office user, or a portal person), when known. */
  readonly actorId: string | null
}

/**
 * Who each file is of: its document's first version, followed up through a copy's source (MAX_HOPS), was added by a person of a party's
 * portal or link (that person's own audit row names it) — the CUSTOMER's; else (an office person, the floor, the system) the FACTORY's.
 * Read in the tenant's scope (the partner role reads no creator); a few batched queries for any number of files. `memo`: by series root.
 */
export async function ownersOf(db: Reader, files: readonly Pick<OfficeRow, 'id' | 'seriesId'>[], memo: Map<string, FileOwner> = new Map()): Promise<Map<string, FileOwner>> {
  const out = new Map<string, FileOwner>()
  const rootOfFile = new Map(files.map((file) => [file.id, seriesRootOf(file)]))
  const asked = [...new Set(rootOfFile.values())].filter((root) => !memo.has(root))
  // Each asked root → the origin it leads to (up its copies' sources), hop by hop, one query per hop.
  const originOf = new Map<string, string>(asked.map((root) => [root, root]))
  const rows = new Map<string, { id: string; seriesId: string | null; sourceFileId: string | null; createdById: string | null }>()
  let frontier = [...asked]
  for (let hop = 0; hop < MAX_HOPS && frontier.length > 0; hop++) {
    const wanted = frontier.filter((id) => !rows.has(id))
    for (const row of wanted.length === 0 ? [] : await db.storedFile.findMany({ where: { id: { in: wanted } }, select: { id: true, seriesId: true, sourceFileId: true, createdById: true } })) rows.set(row.id, row)
    const sourceIds = [...new Set(frontier.flatMap((id) => { const source = rows.get(id)?.sourceFileId; return source ? [source] : [] }))]
    const sources = new Map((sourceIds.length === 0 ? [] : await db.storedFile.findMany({ where: { id: { in: sourceIds } }, select: { id: true, seriesId: true } })).map((row) => [row.id, seriesRootOf(row)]))
    const next: string[] = []
    for (const [root, at] of originOf) {
      if (!frontier.includes(at)) continue
      const source = rows.get(at)?.sourceFileId
      const up = source ? sources.get(source) : undefined
      if (up && up !== at) {
        originOf.set(root, up)
        next.push(up)
      }
    }
    frontier = [...new Set(next)]
  }
  const nobody = [...new Set([...originOf.values()].filter((origin) => rows.get(origin)?.createdById === null))]
  const evidence = new Map<string, { actorId: string; partyId: string | null }>()
  for (let at = 0; at < nobody.length; at += 100) {
    const chunk = nobody.slice(at, at + 100)
    // The person's own row ON the file it added (a chat attachment from the portal). Only an adding action counts: a link's download and other
    // rows of a person on a file (an open, a remove) say nothing of who added it.
    const found = await db.auditLog.findMany({
      where: { audience: { in: ['PARTNER', 'LINK'] }, partyId: { not: null }, OR: [{ recordType: 'StoredFile', recordId: { in: chunk }, action: UPLOAD_ACTION }, ...chunk.map((id) => ({ action: { in: [...PORTAL_ADD_ACTIONS] }, after: { path: ['fileId'], equals: id } }))] },
      select: { actorId: true, partyId: true, recordType: true, recordId: true, after: true },
      orderBy: [{ at: 'asc' }, { id: 'asc' }],
    })
    for (const row of found) {
      const named = row.recordType === 'StoredFile' ? row.recordId : (row.after as { fileId?: unknown } | null)?.fileId
      if (typeof named === 'string' && !evidence.has(named)) evidence.set(named, { actorId: row.actorId, partyId: row.partyId })
    }
  }
  for (const [root, origin] of originOf) {
    const row = rows.get(origin)
    const proof = evidence.get(origin)
    memo.set(root, row && row.createdById === null && proof ? { side: 'CUSTOMER', partyId: proof.partyId, actorId: proof.actorId } : { side: 'FACTORY', partyId: null, actorId: row?.createdById ?? null })
  }
  for (const [fileId, root] of rootOfFile) out.set(fileId, memo.get(root) ?? { side: 'FACTORY', partyId: null, actorId: null })
  return out
}

/** Who one file is of (ownersOf). */
export async function ownerOf(db: Reader, file: Pick<OfficeRow, 'id' | 'seriesId'>, memo: Map<string, FileOwner> = new Map()): Promise<FileOwner> {
  return (await ownersOf(db, [file], memo)).get(file.id)!
}

// ---- after the print ---------------------------------------------------------------------------------------------------------

/** The order the customer's change reaches after its print: printed (a FIRST print) and still being made; else null. */
export async function printedOpenOrder(db: Reader, place: FamilyPlace): Promise<string | null> {
  if (!place.orderId || !isOpenOrder(place.orderStatus) || place.recordType === ASK_FILE_RECORD /* s2-lines-tabs: an ask is on no print */) return null
  return (await db.orderPrint.count({ where: { salesOrderId: place.orderId, ...STANDING_PRINT } })) > 0 ? place.orderId : null
}

/** The order line a customer's change names (a line of the order; a request's line: none). */
const orderLineOf = (place: FamilyPlace): string | null => (place.recordType === 'SalesOrderLine' ? place.lineId : null)

// ---- the quiet line ---------------------------------------------------------------------------------------------------------

/** The chat a file's act speaks in: its order's, else its Draft / Sent order's (a draft stays silent: quiet-lines.ts). */
const quietRecordOf = (place: FamilyPlace): { readonly type: 'SalesOrder' | 'PortalOrderRequest'; readonly id: string } | null =>
  (place.recordType === 'SalesOrder' || place.recordType === 'SalesOrderLine' || place.recordType === ASK_FILE_RECORD /* s2-lines-tabs */) && place.orderId ? { type: 'SalesOrder', id: place.orderId } : place.requestId ? { type: 'PortalOrderRequest', id: place.requestId } : null

/** A quiet line's file name: none for a priced file (the web says "a file"). */
const quietName = (file: Pick<OfficeRow, 'originalName' | 'priced'>): Record<string, string> => (file.priced ? {} : { fileName: quietText(file.originalName) })

/** Whether an act on this file speaks in the chat: only a file the customer can open (shared with its party). */
const speaks = (file: Pick<OfficeRow, 'visibility'>): boolean => file.visibility.includes('PARTNER')

// ---- the acts, inside a command ------------------------------------------------------------------------------------------------

export interface ActDone {
  readonly asked: OfficeRow
  readonly fileIds: readonly string[]
}

interface ActArgs {
  readonly fileId: string
  readonly place: FamilyPlace
  /** The audit row's action (the office's own, or the system's half of a portal act). */
  readonly action: string
  readonly reason?: string | null | undefined
  /** The customer's language for a refusal (the portal's acts); absent: the office's English. */
  readonly locale?: ActLocale | undefined
}

/** s4 (N30): the case an act is said on (an order's file: nothing more). */
const caseOf = ({ returnCase }: Pick<FamilyPlace, 'returnCase'>): Record<string, string> => (returnCase ? { caseType: returnCase.kind, caseId: returnCase.id } : {})

/** Remove: the document and its copies in the family, AVAILABLE → REMOVED (the bytes stay). One audit row, file.removed. */
async function removeInCommand(tools: CommandTools, args: ActArgs): Promise<ActDone> {
  const { tx, now } = tools
  const first = (await tx.storedFile.findUniqueOrThrow({ where: { id: args.fileId }, select: SELECT_FOR.office })) as OfficeRow
  await lockSeries(tx, seriesRootOf(first))
  const asked = (await tx.storedFile.findUniqueOrThrow({ where: { id: args.fileId }, select: SELECT_FOR.office })) as OfficeRow
  if (asked.status === 'REMOVED') throw new InvalidStateError(FILE_ACT_WORDS.alreadyRemoved[args.locale ?? 'en'])
  if (asked.status !== 'AVAILABLE') throw new InvalidStateError(FILE_ACT_WORDS.notAvailable[args.locale ?? 'en'])
  const family = await familyRecordsOf(tx, args.place)
  const targets = (await documentOf(tx, asked, family)).filter((row) => row.status === 'AVAILABLE')
  await refuseRemove(tx, targets, args.locale ?? 'en')
  for (const row of targets) {
    assertTransition(fileMachine, row.status, 'REMOVED', { legalHold: row.legalHold, retainUntil: row.retainUntil, now })
    await tx.storedFile.update({ where: { id: row.id }, data: { status: 'REMOVED', updatedAt: now, version: { increment: 1 } }, select: { id: true } })
  }
  const fileIds = targets.map((row) => row.id)
  const reason = args.reason?.trim() ? args.reason.trim().slice(0, 500) : null
  tools.audit({
    action: args.action,
    recordType: 'StoredFile',
    recordId: asked.id,
    companyId: asked.companyId,
    before: { status: 'AVAILABLE' },
    after: { status: 'REMOVED', fileIds, seriesId: seriesRootOf(asked), orderId: args.place.orderId, requestId: args.place.requestId, lineId: args.place.lineId, ...caseOf(args.place) },
    ...(reason ? { reason } : {}),
  })
  tools.emit({ type: 'file.removed', subject: asked.id, companyId: asked.companyId, payload: { fileId: asked.id, recordType: asked.recordType, recordId: asked.recordId, fileIds: fileIds.slice(0, 500), partyId: await fileLivePartyId(tx, tenantOf(tools.context), asked) } })
  return { asked, fileIds }
}

/** Put back: the same document and copies, REMOVED → AVAILABLE (no cap is counted again: the files were there before). */
async function putBackInCommand(tools: CommandTools, args: ActArgs): Promise<ActDone> {
  const { tx, now } = tools
  const first = (await tx.storedFile.findUniqueOrThrow({ where: { id: args.fileId }, select: SELECT_FOR.office })) as OfficeRow
  await lockSeries(tx, seriesRootOf(first))
  const asked = (await tx.storedFile.findUniqueOrThrow({ where: { id: args.fileId }, select: SELECT_FOR.office })) as OfficeRow
  if (asked.status !== 'REMOVED') throw new InvalidStateError(FILE_ACT_WORDS.notRemoved[args.locale ?? 'en'])
  const family = await familyRecordsOf(tx, args.place)
  const targets = (await documentOf(tx, asked, family)).filter((row) => row.status === 'REMOVED')
  for (const row of targets) {
    assertTransition(fileMachine, row.status, 'AVAILABLE', { legalHold: row.legalHold, retainUntil: row.retainUntil, now })
    await tx.storedFile.update({ where: { id: row.id }, data: { status: 'AVAILABLE', updatedAt: now, version: { increment: 1 } }, select: { id: true } })
  }
  const fileIds = targets.map((row) => row.id)
  tools.audit({
    action: args.action,
    recordType: 'StoredFile',
    recordId: asked.id,
    companyId: asked.companyId,
    before: { status: 'REMOVED' },
    after: { status: 'AVAILABLE', fileIds, seriesId: seriesRootOf(asked), orderId: args.place.orderId, requestId: args.place.requestId, lineId: args.place.lineId, ...caseOf(args.place) },
  })
  tools.emit({ type: 'file.put_back', subject: asked.id, companyId: asked.companyId, payload: { fileId: asked.id, recordType: asked.recordType, recordId: asked.recordId, fileIds: fileIds.slice(0, 500), partyId: await fileLivePartyId(tx, tenantOf(tools.context), asked) } })
  return { asked, fileIds }
}

const shownOf = async (tx: CommandTx, fileId: string): Promise<FileView> => viewOf((await tx.storedFile.findUniqueOrThrow({ where: { id: fileId }, select: SELECT_FOR.office })) as OfficeRow)

// ---- the office -----------------------------------------------------------------------------------------------------------------

/** The office's file of the family, reached (the brand wall: readOfficeReached), with the order's files right (files.delete). */
async function officeFamilyFile(caller: CommandCaller, fileId: string): Promise<{ file: OfficeRow; place: FamilyPlace }> {
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new NotFoundError('File not found.')
  const file = await readOfficeReached(caller, fileId)
  const place = await caller.withClient((client) => familyPlaceOf(client, file))
  if (!place) throw new ConflictError(FILE_ACT_WORDS.notFamily.en, FILE_ACT_WORDS.notFamily.it)
  // s4 (N30): a return's photos by the right that adds and orders them (a photo taken out comes back); every other file by files.delete.
  const { returnCase } = place
  mayWrite(caller, returnCase?.kind === 'RETURN' ? SALES_RETURNS_INSPECT : FILES_DELETE, { companyId: place.companyId, floorSiteId: returnCase?.siteId ?? null, partyId: place.partyId })
  const closed = caseChangeRefusal('office', returnCase)
  if (closed) throw new ConflictError(FILE_ACT_REFUSALS[closed].en, FILE_ACT_REFUSALS[closed].it)
  if (isRequestFile(file) && isEndedRequest(place.requestStatus)) throw new ConflictError(FILE_ACT_REFUSALS.ENDED_REQUEST.en, FILE_ACT_REFUSALS.ENDED_REQUEST.it)
  if (isRequestSheet(file)) throw new ConflictError(FILE_ACT_REFUSALS.REQUEST_SHEET.en, FILE_ACT_REFUSALS.REQUEST_SHEET.it)
  return { file, place }
}

/**
 * The files module's own Rename, new version and Restore (platform/files/routes.ts) on a file of a Draft / Sent order withdrawn or not
 * accepted: refused (409 in words), as Remove and Put back. A file out of the person's reach stays "File not found." (404).
 */
export async function refuseEndedRequestFile(caller: CommandCaller, fileId: string): Promise<void> {
  if (!isUuid(fileId) || contextOf(caller).audience !== 'office') return
  const row = await caller.withClient((client) => client.storedFile.findUnique({ where: { id: fileId }, select: { recordType: true, recordId: true } }))
  if (!row || !isRequestFile(row)) return
  const place = await caller.withClient((client) => familyPlaceOf(client, row))
  if (!isEndedRequest(place?.requestStatus ?? null)) return
  await readOfficeReached(caller, fileId)
  throw new ConflictError(FILE_ACT_REFUSALS.ENDED_REQUEST.en, FILE_ACT_REFUSALS.ENDED_REQUEST.it)
}

/**
 * Whether a file is one of the order family's (the office's Delete then removes it: ./routes.ts and platform/files/routes.ts). A
 * request's measurement sheet is not (./rules.ts): its Delete stays the files module's own (body data: gone for good, as before).
 */
export async function isFamilyFile(caller: CommandCaller, fileId: string): Promise<boolean> {
  if (!isUuid(fileId) || contextOf(caller).audience !== 'office') return false
  const row = await caller.withClient((client) => client.storedFile.findUnique({ where: { id: fileId }, select: { recordType: true, recordId: true, category: true } }))
  return row !== null && !isRequestSheet(row) && (await caller.withClient((client) => familyPlaceOf(client, row))) !== null
}

/** The office's quiet line of an act on a file the customer can open (inside the act's command). */
async function officeQuiet(tools: CommandTools, place: FamilyPlace, file: OfficeRow, key: QuietLineKey, args: Record<string, string> = {}): Promise<void> {
  const record = quietRecordOf(place)
  if (!record || !speaks(file)) return
  const context = tools.context
  await writeQuietLine(tools, { record, by: 'FACTORY', actorId: context.audience === 'office' ? context.actorId : null, eventKey: key, eventArgs: { fileId: file.id, ...quietName(file), ...args } })
}

/** POST /files/:fileId/remove (and the office's Delete of an order's file). */
export async function officeRemoveFile(caller: CommandCaller, fileId: string, input: { readonly reason?: string | null | undefined }, idempotencyKey?: string): Promise<{ file: FileView; removed: number }> {
  const { place } = await officeFamilyFile(caller, fileId)
  const { result } = await command(caller, { name: FILE_REMOVED_ACTION, idempotencyKey, input: { fileId, reason: input.reason ?? null } }, async (tools) => {
    const done = await removeInCommand(tools, { fileId, place, action: FILE_REMOVED_ACTION, reason: input.reason })
    await officeQuiet(tools, place, done.asked, 'quiet.fileRemoved')
    return { file: await shownOf(tools.tx, fileId), removed: done.fileIds.length }
  })
  return result
}

/** POST /files/:fileId/put-back */
export async function officePutBackFile(caller: CommandCaller, fileId: string, idempotencyKey?: string): Promise<{ file: FileView }> {
  const { place } = await officeFamilyFile(caller, fileId)
  const { result } = await command(caller, { name: FILE_PUT_BACK_ACTION, idempotencyKey, input: { fileId } }, async (tools) => {
    const done = await putBackInCommand(tools, { fileId, place, action: FILE_PUT_BACK_ACTION })
    await officeQuiet(tools, place, done.asked, 'quiet.filePutBack')
    return { file: await shownOf(tools.tx, fileId) }
  })
  return result
}

/** The office's rename of an order's file: its quiet line, inside renameFile's command (platform/files/routes.ts passes it). */
export async function officeRenameQuiet(tools: CommandTools, made: OfficeRow, old: OfficeRow): Promise<void> {
  const place = await familyPlaceOf(tools.tx, made)
  if (!place) return
  await officeQuiet(tools, place, made, 'quiet.fileRenamed', made.priced ? {} : { from: quietText(old.originalName), to: quietText(made.originalName) })
}

/** The office's new version of an order's file, now there (POST /files/:fileId/complete): its quiet line, as the tenant's system. */
export async function officeReplacedQuiet(request: FastifyRequest, view: FileView): Promise<void> {
  const context = request.factoryContext
  if (!context || context.audience !== 'office' || view.status !== 'AVAILABLE' || (view.versionNo ?? 1) < 2) return
  const system = systemCallerOf(request)(context.tenantId)
  const row = (await system.withClient((client) => client.storedFile.findUnique({ where: { id: view.id }, select: SELECT_FOR.office }))) as OfficeRow | null
  if (!row || !speaks(row)) return
  const place = await system.withClient((client) => familyPlaceOf(client, row))
  const record = place ? quietRecordOf(place) : null
  if (!record) return
  await writeQuietLineAfter(request, context.tenantId, { record, by: 'FACTORY', eventKey: 'quiet.fileReplaced', eventArgs: { fileId: row.id, ...quietName(row) } })
}

// ---- a draft's files (portal-ordering/draft-files.ts): removed, never deleted ------------------------------------------------------

/**
 * A draft's file taken out (either door; the draft's own row and words are the caller's): its document and copies REMOVED as the
 * tenant's system over the draft's company and party (`caller`: draft-files' uploader). `version`: the file's lock, as before.
 */
export async function systemRemoveFile(caller: CommandCaller, fileId: string, input: { readonly version?: number | undefined; readonly reason: string }, idempotencyKey?: string): Promise<{ fileIds: string[] }> {
  const file = (await caller.withClient((client) => client.storedFile.findUnique({ where: { id: fileId }, select: SELECT_FOR.office }))) as OfficeRow | null
  if (!file) throw new NotFoundError('File not found.')
  if (input.version !== undefined && file.version !== input.version) throw new StaleVersionError('StoredFile', file.id, file.version, input.version)
  const place = await caller.withClient((client) => familyPlaceOf(client, file))
  if (!place) throw new ConflictError(FILE_ACT_WORDS.notFamily.en, FILE_ACT_WORDS.notFamily.it)
  const { result } = await command(caller, { name: 'files.removeFromDraft', idempotencyKey, input: { fileId, reason: input.reason } }, async (tools) => {
    const done = await removeInCommand(tools, { fileId, place, action: 'files.removeFromDraft', reason: input.reason })
    return { fileIds: [...done.fileIds] }
  })
  return result
}

/**
 * The files of a discarded draft (its record is gone, so no family is read): each one's versions REMOVED (a draft never sent has no
 * copies), best effort, one command each. A measurement sheet is body data: it is still DELETED (B-CP-075, personal data).
 */
export async function removeOrphanFile(caller: CommandCaller, fileId: string, reason: string): Promise<void> {
  await command(caller, { name: 'files.removeFromDraft', input: { fileId, reason, discarded: true } }, async (tools) => {
    const { tx, now } = tools
    const asked = (await tx.storedFile.findUniqueOrThrow({ where: { id: fileId }, select: SELECT_FOR.office })) as OfficeRow
    const root = seriesRootOf(asked)
    await lockSeries(tx, root)
    const rows = ((await tx.storedFile.findMany({ where: { OR: [{ id: root }, { seriesId: root }], status: 'AVAILABLE' }, select: SELECT_FOR.office })) as OfficeRow[])
    await refuseRemove(tx, rows)
    for (const row of rows) {
      assertTransition(fileMachine, row.status, 'REMOVED', { legalHold: row.legalHold, retainUntil: row.retainUntil, now })
      await tx.storedFile.update({ where: { id: row.id }, data: { status: 'REMOVED', updatedAt: now, version: { increment: 1 } }, select: { id: true } })
    }
    const fileIds = rows.map((row) => row.id)
    tools.audit({ action: 'files.removeFromDraft', recordType: 'StoredFile', recordId: asked.id, companyId: asked.companyId, before: { status: asked.status }, after: { status: 'REMOVED', fileIds, seriesId: root, discarded: true }, reason })
    if (fileIds.length > 0) tools.emit({ type: 'file.removed', subject: asked.id, companyId: asked.companyId, payload: { fileId: asked.id, recordType: asked.recordType, recordId: asked.recordId, fileIds: fileIds.slice(0, 500), partyId: asked.partyId } })
    return null
  })
}

// ---- the portal ---------------------------------------------------------------------------------------------------------------

interface PortalFile {
  readonly reader: PortalReader
  readonly file: OfficeRow
  readonly place: FamilyPlace
  readonly uploader: CommandCaller
  readonly system: CommandCaller
  /** nr-file-acts (A2): the portal person the act is said by (the request's own session) — their row is written as them. */
  readonly person: { readonly actorId: string; readonly partyId: string }
}

/**
 * The customer's OWN file of the family as the person may change it now: found only through its record (another company's or
 * customer's, not shared with the party, priced without the price grain, walled, a draft's for a person who keeps no drafts: "File not
 * found."), never a preview, portal.upload over the order, the customer's own document (else 403 in words), on an order still going (not
 * closed, withdrawn or refused), never a request's measurement sheet (409 in words: ./rules.ts).
 */
async function portalOwnFile(app: FastifyInstance, request: FastifyRequest, fileId: string, status: 'AVAILABLE' | 'REMOVED' | 'PENDING_UPLOAD' | 'ANY_LIVE'): Promise<PortalFile> {
  const reader = portalReader(app, request)
  if (!isUuid(fileId)) throw new NotFoundError('File not found.')
  const partyId = reader.session.partyId
  const system = systemCallerOf(request)(reader.session.tenantId)
  const file = (await system.withClient((client) => client.storedFile.findUnique({ where: { id: fileId }, select: SELECT_FOR.office }))) as OfficeRow | null
  const statusFits = (value: string) => (status === 'ANY_LIVE' ? value === 'AVAILABLE' || value === 'PENDING_UPLOAD' || value === 'QUARANTINED' : value === status)
  if (!file || file.partyId !== partyId || file.companyId !== reader.session.company.id || !file.visibility.includes('PARTNER') || !statusFits(file.status) || !mayOpenPriced(file, reader.seesPrices)) throw new NotFoundError('File not found.')
  const place = await system.withClient((client) => familyPlaceOf(client, file))
  if (!place || place.partyId !== partyId || place.companyId !== file.companyId) throw new NotFoundError('File not found.')
  // s2-draft-files: a draft's file is changed only by who reads that draft (the same 404 as its read by id).
  if (isRequestRecord(file.recordType) && !opensRequestFile(reader.actor, place.requestStatus === null ? null : { status: place.requestStatus, companyId: place.companyId, partyId })) throw new NotFoundError('File not found.')
  if ((await reader.inTenant((client) => contentWalledFor(client, partyId, [file.id]))).has(file.id)) throw new NotFoundError('File not found.')
  if (reader.session.preview) throw new ForbiddenError(FILE_ACT_WORDS.preview[partnerLocaleOf(reader.session.person.locale)])
  // s4 (N30): a case's photos are changed by who asks for returns and sends files, as they are added (portal-returns assertMayUpload).
  const rights: readonly Permission[] = place.returnCase ? [PORTAL_UPLOAD, PORTAL_RETURNS_REQUEST] : [PORTAL_UPLOAD]
  if (rights.some((right) => !can(reader.actor, right, { companyId: place.companyId, partyId }))) {
    const words = inWords(portalUploadWords('NO_UPLOAD', 'en'), portalUploadWords('NO_UPLOAD', 'it'))
    throw new DomainError('forbidden', words.message, [{ path: 'refusal/NO_UPLOAD', ...words }], words.words)
  }
  const owner = await system.withClient((client) => ownerOf(client, file))
  if (owner.side !== 'CUSTOMER' || owner.partyId !== partyId) throw new ForbiddenError(FILE_ACT_WORDS.factoryFile[partnerLocaleOf(reader.session.person.locale)])
  const refusal = portalChangeRefusal(file, place.orderStatus, place.requestStatus) ?? (place.askEnded ? 'ENDED_ASK' : null /* s2-lines-tabs */) ?? caseChangeRefusal('portal', place.returnCase)
  if (refusal) throw refusedInWords(refusal, reader)
  // nr-file-acts (A2): the person of the request's portal session, of the party the act runs for (the uploader's one party).
  const context = request.factoryContext
  if (context?.audience !== 'partner' || context.partyId !== partyId) throw new NotFoundError('File not found.')
  return { reader, file, place, uploader: partnerUploader(request, reader.session.tenantId, place.companyId, partyId), system, person: { actorId: context.actorId, partyId } }
}

/** A refusal of ./rules.ts in the person's language (409). */
const refusedInWords = (refusal: FileActRefusal, reader: PortalReader): InvalidStateError => new InvalidStateError(FILE_ACT_REFUSALS[refusal][partnerLocaleOf(reader.session.person.locale)])

/**
 * nr-file-acts (next round 2026-12-18, A2): the person's own part of a portal act, INSIDE the act's command (the tenant's system,
 * `tools`): the person's own audit row (AuditEntry.as: their audience, id and party — the order log's "File removed" by them, the
 * "File changed after print" chip), after the print the change the office and the floor hear of, and the customer's quiet line (only
 * a file the customer opens — it is its own; a priced file carries no name). One transaction with the act: a stop between them loses
 * nothing any more, and a failure anywhere leaves the file as it was.
 */
async function portalPersonInCommand(tools: CommandTools, own: PortalFile, args: { readonly action: Permission; readonly fileId: string; readonly fileIds: readonly string[]; readonly act: CustomerFileAct | null; readonly reason?: string | null | undefined; readonly more?: Record<string, unknown>; readonly quiet: { readonly file: OfficeRow; readonly key: QuietLineKey; readonly args?: Record<string, string> } }): Promise<void> {
  const printed = args.act ? await printedOpenOrder(tools.tx, own.place) : null
  const reason = args.reason?.trim() ? args.reason.trim().slice(0, 500) : null
  tools.audit({
    action: args.action,
    recordType: 'StoredFile',
    recordId: args.fileId,
    companyId: own.place.companyId,
    after: { fileIds: [...args.fileIds], orderId: own.place.orderId, requestId: own.place.requestId, lineId: own.place.lineId, ...caseOf(own.place), afterPrint: printed !== null, ...(args.act ? { act: args.act } : {}), ...(args.more ?? {}) },
    ...(reason ? { reason } : {}),
    as: { audience: 'PARTNER', actorId: own.person.actorId, partyId: own.person.partyId },
  })
  if (printed !== null && args.act) {
    tools.emit({ type: 'sales_order.customer_file_changed', subject: printed, companyId: own.place.companyId, payload: { orderId: printed, fileId: args.fileId, act: args.act, lineId: orderLineOf(own.place), partyId: own.place.partyId } })
  }
  const record = quietRecordOf(own.place)
  const { file } = args.quiet
  if (record && speaks(file)) await writeQuietLine(tools, { record, by: 'CUSTOMER', actorId: own.person.actorId, eventKey: args.quiet.key, eventArgs: { fileId: file.id, ...quietName(file), ...(args.quiet.args ?? {}) } })
}

/** The file as the portal answers it (the partner's own columns). */
async function portalView(own: PortalFile, fileId: string): Promise<FileView> {
  const row = await own.system.withClient((client) => client.storedFile.findUniqueOrThrow({ where: { id: fileId }, select: SELECT_FOR.partner }))
  return viewOf(row)
}

/** POST /portal/files/:fileId/remove */
export async function portalRemoveFile(app: FastifyInstance, request: FastifyRequest, fileId: string, input: { readonly reason?: string | null | undefined }, idempotencyKey?: string): Promise<{ file: FileView }> {
  const own = await portalOwnFile(app, request, fileId, 'AVAILABLE')
  // nr-file-acts (A2): ONE command on the app's clock — the act as the tenant's system (its row first), then the person's own row, after
  // the print the change, and the quiet line: the act's rows read in the order they were written, and nothing is ever half done.
  await commandOn(app, own.uploader, { name: PORTAL_REMOVE_SYSTEM_ACTION, idempotencyKey, input: { fileId, reason: input.reason ?? null } }, async (tools) => {
    const act = await removeInCommand(tools, { fileId, place: own.place, action: PORTAL_REMOVE_SYSTEM_ACTION, reason: input.reason, locale: partnerLocaleOf(own.reader.session.person.locale) })
    await portalPersonInCommand(tools, own, { action: PORTAL_FILE_REMOVED_ACTION, fileId, fileIds: act.fileIds, act: 'REMOVED', reason: input.reason, quiet: { file: own.file, key: 'quiet.fileRemoved' } })
    return { fileIds: [...act.fileIds] }
  })
  return { file: await portalView(own, fileId) }
}

/** POST /portal/files/:fileId/put-back — only what the customer's own side removed (a file the factory removed: 409 in words). */
export async function portalPutBackFile(app: FastifyInstance, request: FastifyRequest, fileId: string, idempotencyKey?: string): Promise<{ file: FileView }> {
  const own = await portalOwnFile(app, request, fileId, 'REMOVED')
  const removed = await own.system.withClient((client) => removedFactsOf(client, 'portal', own.reader.session.partyId, [own.file]))
  const refusal = portalPutBackRefusal(removed.get(fileId)?.removedBy)
  if (refusal) throw refusedInWords(refusal, own.reader)
  // nr-file-acts (A2): ONE command, as the remove.
  await commandOn(app, own.uploader, { name: 'files.putBackForCustomer', idempotencyKey, input: { fileId } }, async (tools) => {
    const act = await putBackInCommand(tools, { fileId, place: own.place, action: 'files.putBackForCustomer', locale: partnerLocaleOf(own.reader.session.person.locale) })
    await portalPersonInCommand(tools, own, { action: PORTAL_FILE_PUT_BACK_ACTION, fileId, fileIds: act.fileIds, act: 'PUT_BACK', quiet: { file: own.file, key: 'quiet.filePutBack' } })
    return { fileIds: [...act.fileIds] }
  })
  return { file: await portalView(own, fileId) }
}

/** POST /portal/files/:fileId/rename — the office's rename (a new version under the new name), on the customer's own file only. */
export async function portalRenameFile(runtime: FilesRuntime, app: FastifyInstance, request: FastifyRequest, fileId: string, input: { readonly version?: number | undefined; readonly name: string }, idempotencyKey?: string): Promise<{ file: FileView }> {
  const own = await portalOwnFile(app, request, fileId, 'AVAILABLE')
  // nr-file-acts (A2): the person's row and the quiet line inside the rename's own command (its `also`).
  const made = await renameFile(runtime, own.uploader, fileId, { version: input.version ?? own.file.version, name: input.name }, idempotencyKey, {
    commandName: 'files.renameForCustomer',
    also: (tools, row) =>
      portalPersonInCommand(tools, own, {
        action: PORTAL_FILE_RENAMED_ACTION,
        fileId: row.id,
        fileIds: [row.id],
        act: null,
        more: { renamedFrom: fileId },
        quiet: { file: { ...own.file, id: row.id, originalName: row.originalName }, key: 'quiet.fileRenamed', args: own.file.priced ? {} : { from: quietText(own.file.originalName), to: quietText(row.originalName) } },
      }),
  })
  return { file: await portalView(own, made.id) }
}

/** POST /portal/files/:fileId/versions — the office's new version (announced; its bytes go to the store), on the customer's own file. */
export async function portalNewVersion(runtime: FilesRuntime, app: FastifyInstance, request: FastifyRequest, fileId: string, input: { readonly originalName: string; readonly contentType: string; readonly sizeBytes: number; readonly sha256: string }, idempotencyKey?: string) {
  await assertOutsideUploadsOpen(request)
  const own = await portalOwnFile(app, request, fileId, 'AVAILABLE')
  // The sharing stays the current version's (the customer chooses none); the answer: the partner's columns of the new version.
  const made = await requestNewVersion(runtime, own.uploader, fileId, { originalName: input.originalName, contentType: input.contentType, sizeBytes: input.sizeBytes, sha256: input.sha256 }, idempotencyKey, { commandName: 'files.requestVersionForCustomer' })
  return { file: await portalView(own, made.file.id), upload: made.upload }
}

/** POST /portal/files/:newFileId/complete — the new version's bytes arrived: it replaces the file (the person's row, the quiet line, after the print the change). */
export async function portalCompleteVersion(runtime: FilesRuntime, app: FastifyInstance, request: FastifyRequest, newFileId: string, idempotencyKey?: string): Promise<{ file: FileView }> {
  const own = await portalOwnFile(app, request, newFileId, 'ANY_LIVE')
  if ((own.file.versionNo ?? 1) < 2 || own.file.seriesId === null) throw new NotFoundError('File not found.')
  // nr-file-acts (A2): said once, INSIDE the command that confirmed the bytes (completeUpload's `also`): AVAILABLE, or held for its virus
  // scan. A repeated confirm says nothing again; a mismatch replaced nothing.
  await completeUpload(runtime, own.uploader, newFileId, idempotencyKey, {}, {
    also: async (tools, row) => {
      if (row.status !== 'AVAILABLE' && !(row.status === 'QUARANTINED' && row.quarantineReason === SCAN_REASONS.pending)) return
      await portalPersonInCommand(tools, own, { action: PORTAL_FILE_REPLACED_ACTION, fileId: newFileId, fileIds: [newFileId], act: 'REPLACED', more: { seriesId: own.file.seriesId }, quiet: { file: own.file, key: 'quiet.fileReplaced' } })
    },
  })
  return { file: await portalView(own, newFileId) }
}

// ---- what a reader may change on a listed file (contract § 4) ---------------------------------------------------------------------

export interface CanChange {
  readonly rename: boolean
  readonly replace: boolean
  readonly remove: boolean
}

export const NO_CHANGE: CanChange = Object.freeze({ rename: false, replace: false, remove: false })

/** A listed file as the acts read it (any read's own select: these columns). */
export interface ListedFile {
  readonly id: string
  readonly seriesId: string | null
  readonly kind: OfficeRow['kind']
  readonly contentType: string
  readonly sizeBytes: number
  readonly sha256: string
  readonly recordType: string
  readonly recordId: string
  readonly category: OfficeRow['category']
}

/** A version sent in parts, too large to copy: it is renamed by a new upload only. */
const tooLargeToCopy = (file: Pick<OfficeRow, 'kind' | 'contentType' | 'sizeBytes' | 'sha256'>): boolean => uploadProblems({ kind: file.kind as FileKind, contentType: file.contentType, sizeBytes: file.sizeBytes, sha256: file.sha256 }).length > 0

/** The office: rename and replace with files.upload, remove with files.delete over the order; never a fiscal paper, a paper Nexus made or a request's measurement sheet (./rules.ts). */
export async function officeCanChange(db: Reader, actor: Parameters<typeof can>[0], scope: ScopedRecord, files: readonly ListedFile[]): Promise<Map<string, CanChange>> {
  const out = new Map<string, CanChange>()
  if (files.length === 0) return out
  const made = await madePapersOf(db, files.map((file) => file.id))
  const upload = can(actor, FILES_UPLOAD, scope)
  const remove = can(actor, FILES_DELETE, scope)
  for (const file of files) {
    const fixed = file.kind === 'FISCAL_ARCHIVE' || made.has(file.id) || isRequestSheet(file)
    const family = isOrderFamily(file.recordType)
    out.set(file.id, fixed ? NO_CHANGE : { rename: upload && !tooLargeToCopy(file), replace: upload, remove: remove && family })
  }
  return out
}

/**
 * The portal: the customer's own files of the family only, with portal.upload, never a preview, nothing on a closed order and never a
 * request's measurement sheet (./rules.ts); Replace only while uploads from outside are open (it is one). `orderStatus`: the order's
 * (null: a request not confirmed yet).
 */
export async function portalCanChange(db: Reader, who: { readonly preview: boolean; readonly actor: Parameters<typeof can>[0] }, scope: ScopedRecord & { readonly partyId: string }, files: readonly ListedFile[], orderStatus: string | null): Promise<Map<string, CanChange>> {
  const out = new Map<string, CanChange>()
  if (files.length === 0 || isClosedOrder(orderStatus) || who.preview || !can(who.actor, PORTAL_UPLOAD, scope)) return out
  const made = await madePapersOf(db, files.map((file) => file.id))
  const owners = await ownersOf(db, files)
  const replace = (await outsideUploadsWords(db)) === null
  for (const file of files) {
    if (!isOrderFamily(file.recordType) || file.kind === 'FISCAL_ARCHIVE' || made.has(file.id) || portalChangeRefusal(file, orderStatus)) continue
    const owner = owners.get(file.id)
    if (owner?.side === 'CUSTOMER' && owner.partyId === scope.partyId) out.set(file.id, { rename: !tooLargeToCopy(file), replace, remove: true })
  }
  return out
}


// ---- who sent it, who removed it (contract § 4) --------------------------------------------------------------------------------

export interface SenderFace {
  readonly side: 'CUSTOMER' | 'FACTORY'
  readonly name: string
}

/** The portal's name of the factory's side (never a person, never a floor). */
export const THE_FACTORY = 'The factory'

/** Who sent each file, for the portal: the customer's own (its person by name) or "The factory". */
export async function portalSendersOf(db: Reader, partyId: string, files: readonly Pick<OfficeRow, 'id' | 'seriesId'>[]): Promise<Map<string, SenderFace>> {
  const out = new Map<string, SenderFace>()
  const owners = await ownersOf(db, files)
  const names = await namesOf(db, [...owners.values()].flatMap((owner) => (owner.side === 'CUSTOMER' && owner.partyId === partyId && owner.actorId ? [owner.actorId] : [])))
  for (const [id, owner] of owners) out.set(id, owner.side === 'CUSTOMER' && owner.partyId === partyId ? { side: 'CUSTOMER', name: (owner.actorId ? names.get(owner.actorId) : undefined) ?? '' } : { side: 'FACTORY', name: THE_FACTORY })
  return out
}

async function namesOf(db: Reader, userIds: readonly string[]): Promise<Map<string, string>> {
  const ids = [...new Set(userIds)]
  if (ids.length === 0) return new Map()
  return new Map((await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true } })).map((user) => [user.id, user.displayName]))
}

export interface RemovedFacts {
  readonly removedAt: Date
  readonly removedBy: SenderFace
}

/**
 * The audit actions of a remove on the file: the office's, the customer person's own row of a portal act, and that act's system half
 * (the customer's as well: it stands alone when the person's row was never written).
 */
const PORTAL_REMOVE_SYSTEM_ACTION = 'files.removeForCustomer'
const REMOVE_ROWS = [FILE_REMOVED_ACTION, PORTAL_FILE_REMOVED_ACTION, PORTAL_REMOVE_SYSTEM_ACTION] as const
/** A draft's own remove (portal-ordering/draft-files.ts): the person's row on the request, the file in `after.fileId`. */
const DRAFT_REMOVE_ACTION = 'portalOrdering.removeDraftFile'

/**
 * When and by whom each removed file was removed (the newest remove naming it): the office reads the person by name (an office person,
 * the customer's person, or for a designer `instead`: brand-privacy/facts nameInstead); the portal reads its own people by name and the
 * factory as "The factory".
 */
export async function removedFactsOf(db: Reader, door: 'office' | 'portal', viewerPartyId: string | null, files: readonly Pick<OfficeRow, 'id' | 'updatedAt'>[], instead: string | null = null): Promise<Map<string, RemovedFacts>> {
  const out = new Map<string, RemovedFacts>()
  if (files.length === 0) return out
  const ids = files.map((file) => file.id)
  const rows = await db.auditLog.findMany({
    where: {
      OR: [
        { action: { in: [...REMOVE_ROWS] }, recordType: 'StoredFile', OR: [{ recordId: { in: ids } }, ...ids.slice(0, 200).map((id) => ({ after: { path: ['fileIds'], array_contains: [id] } }))] },
        { action: DRAFT_REMOVE_ACTION, recordType: 'PortalOrderRequest', OR: ids.slice(0, 200).map((id) => ({ after: { path: ['fileId'], equals: id } })) },
      ],
    },
    select: { at: true, action: true, audience: true, actorId: true, partyId: true, recordId: true, after: true },
    orderBy: [{ at: 'desc' }, { id: 'desc' }],
    take: 1000,
  })
  const names = await namesOf(db, rows.map((row) => row.actorId))
  for (const file of files) {
    const row = rows.find((entry) => {
      const after = entry.after as { fileId?: unknown; fileIds?: unknown } | null
      return entry.recordId === file.id || after?.fileId === file.id || (Array.isArray(after?.fileIds) && after.fileIds.includes(file.id))
    })
    const customer = row !== undefined && (row.audience === 'PARTNER' || row.audience === 'LINK' || row.action === PORTAL_REMOVE_SYSTEM_ACTION)
    const name = row ? (names.get(row.actorId) ?? '') : ''
    const removedBy: SenderFace = customer
      ? { side: 'CUSTOMER', name: door === 'portal' && row!.partyId !== viewerPartyId ? '' : (instead ?? name) }
      : { side: 'FACTORY', name: door === 'portal' ? THE_FACTORY : name }
    out.set(file.id, { removedAt: row?.at ?? file.updatedAt, removedBy })
  }
  return out
}

// ---- the request twin (portal-ordering/requests.ts: a Draft / Sent order's files) ---------------------------------------------------

export interface FileActsFace {
  readonly from: SenderFace
  readonly canChange: CanChange
}

interface RequestActsReader {
  readonly door: 'portal' | 'office'
  readonly preview: boolean
  readonly actor: Parameters<typeof can>[0]
}
interface RequestOfFiles {
  /** The request itself; none for the lines asked on an order (its `salesOrderId`). */
  readonly id?: string
  readonly companyId: string
  readonly partyId: string
  readonly salesOrderId: string | null
  readonly status: string
}

/** What stands for the customer's people, for an office reader who is a designer (brand-privacy/facts nameInstead); null: their own names. */
const insteadFor = async (db: Reader, who: RequestActsReader, request: RequestOfFiles): Promise<string | null> => {
  const recordId = request.salesOrderId ?? request.id
  return who.door === 'office' && recordId ? nameInstead(db, who.actor, request, recordId) : null
}

/** The status of the order a request became (null: none yet): the routes ask it, and a closed one changes nothing from the portal. */
const orderStatusOf = async (db: Reader, request: RequestOfFiles): Promise<string | null> =>
  request.salesOrderId ? ((await db.salesOrder.findUnique({ where: { id: request.salesOrderId }, select: { status: true } }))?.status ?? null) : null

/**
 * The request read's files (contract § 4, the request twin): who sent each one and what the reader may change on it — the office by its
 * files rights, the portal on its own files only (never a preview). Read in the tenant's scope (`db`: the partner role reads no creator).
 */
export async function requestFileActsOf(db: Reader, who: RequestActsReader, request: RequestOfFiles, files: readonly ListedFile[], orderStatus?: string | null): Promise<Map<string, FileActsFace>> {
  const out = new Map<string, FileActsFace>()
  if (files.length === 0) return out
  const scope = { companyId: request.companyId, partyId: request.partyId }
  const owners = await ownersOf(db, files)
  const names = await namesOf(db, [...owners.values()].flatMap((owner) => (owner.actorId ? [owner.actorId] : [])))
  const instead = await insteadFor(db, who, request)
  const change = isEndedRequest(request.status) ? new Map<string, CanChange>() : who.door === 'office' ? await officeCanChange(db, who.actor, scope, files) : await portalCanChange(db, who, scope, files, orderStatus === undefined ? await orderStatusOf(db, request) : orderStatus)
  for (const file of files) {
    const owner = owners.get(file.id)
    const name = owner?.actorId ? names.get(owner.actorId) : undefined
    const own = owner?.side === 'CUSTOMER' && owner.partyId === scope.partyId
    const from: SenderFace = own ? { side: 'CUSTOMER', name: instead ?? name ?? '' } : { side: 'FACTORY', name: who.door === 'portal' ? THE_FACTORY : (name ?? THE_FACTORY) }
    out.set(file.id, { from, canChange: change.get(file.id) ?? NO_CHANGE })
  }
  return out
}

export interface RemovedFileFace {
  readonly from: SenderFace
  readonly removedAt: Date
  readonly removedBy: SenderFace
  readonly canPutBack: boolean
}

/**
 * The request read's REMOVED files (`removedFiles`; contract § 9): who sent each one, when and by whom it was removed, and whether the
 * reader may put it back (./rules.ts putBackOffered). Read in the tenant's scope, for the rows the reader's own scope and walls let through.
 */
export async function requestRemovedFilesOf(db: Reader, who: RequestActsReader, request: RequestOfFiles, files: readonly (ListedFile & { readonly updatedAt: Date })[]): Promise<Map<string, RemovedFileFace>> {
  const out = new Map<string, RemovedFileFace>()
  if (files.length === 0) return out
  const orderStatus = await orderStatusOf(db, request)
  const acts = await requestFileActsOf(db, who, request, files, orderStatus)
  const facts = await removedFactsOf(db, who.door, who.door === 'portal' ? request.partyId : null, files, await insteadFor(db, who, request))
  for (const file of files) {
    const act = acts.get(file.id)
    const fact = facts.get(file.id)
    if (act && fact) out.set(file.id, { from: act.from, ...fact, canPutBack: putBackOffered({ door: who.door, mayRemove: act.canChange.remove, requestStatus: request.status, orderStatus, removedBy: fact.removedBy }) })
  }
  return out
}
