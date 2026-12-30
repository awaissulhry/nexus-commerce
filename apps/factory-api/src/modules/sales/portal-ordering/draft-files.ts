import type { OverrideInput } from '@nexus/factory-domain/core/overrides' // owr-s2-ov1a
import { PORTAL_UPLOAD } from '@nexus/factory-domain/auth/partners/permissions'
import { FILES_DELETE, FILES_UPLOAD } from '@nexus/factory-domain/auth/permissions/catalogue'
import { OFFICE_DRAFT_WORDS } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { SENT_LINE_CHANGED_ACTION } from '@nexus/factory-domain/sales/order-log/faces' // owr-s5-f1011 (row 39): a Sent order's size file
import { said, DomainError, ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { DRAFT_FILE_CATEGORY, DRAFT_FILE_RECORDS, DRAFT_FILES_MAX, draftFilePartOf, draftFileWords, type DraftFilePart, type MovableDraftFilePart } from '@nexus/factory-domain/sales/portal-ordering/draft-files'
import { InvalidStateError } from '@nexus/factory-domain/core/errors'
import { portalFileKindOf, portalUploadWords } from '@nexus/factory-domain/threads/partner/uploads'
import type { CommandCaller } from '../../../core/command'
import { completeUpload, deleteFile, requestUpload } from '../../../platform/files/files'
import { SCAN_REASONS } from '../../../platform/files/scan/rules'
import { assertOutsideUploadsOpen } from '../../../platform/files/multipart/outside'
import { normaliseContentType } from '../../../platform/files/rules'
import type { FilesRuntime } from '../../../platform/files/service'
import { commandOn } from '../../../platform/portal/tasks/clock'
import { partnerUploader } from '../../../platform/threads/partner/service'
import type { DraftWriter } from './writer' // od-s s.2: the portal's session or the office person
import { discardDraft, draftChanged, draftFileView, ownDraft, requestView } from './requests'
import { editableRequest } from './requests' // owr-s5-f1011 (row 39): a SENT request for the office, as its other Sent line writes
import { DRAFT_FILE_COLUMNS, draftFilesWhere, everyDraftFileWhere, readAllLines, readLines, type RequestRow } from './store'
import { markEdited } from './store' // B-CP-075: who saved the draft
import type { CommandTools } from '../../../core/command'
// od-ts t.6: a file moved between the draft's parts (the "Logo" toggle).
import { StaleVersionError } from '../../../core/command'
import { readRequest } from './store'
import { staleDraftError } from './requests'
import { isOrderPictureType } from '../orders/picture-set' // owr-s1-r5-6: the picture's ONE type rule (an image a browser shows or a PDF)
import { removeOrphanFile, systemRemoveFile } from '../file-acts/acts' // s3-files (N11): a draft's file is removed, not deleted (a sheet is)
import { looksPriced } from '@nexus/factory-domain/files/priced-name' // s3-files (N31): the office's price paper is born priced
import type { Room } from '../../../platform/files/room'

/**
 * B-CP-072 (customer page plan C5, 12 §2 parts 2–4; D14 — O7, the virus scanner's spend, is NOT approved): the files of a draft
 * order in the portal, by whoever keeps the party's drafts (portal.orderDrafts.edit, the route) and holds the upload capability
 * (portal.upload), never an office preview:
 *
 *   POST   /portal/order-requests/:requestId/files                   {part, lineId?, name, type, size, sha256}: the file announced
 *                                                                    and where to PUT its bytes (5 minutes)
 *   POST   /portal/order-requests/:requestId/files/:fileId/complete  its bytes arrived (with the scanner: held until clean)
 *   DELETE /portal/order-requests/:requestId/files/:fileId?version=  the file out of the draft (the file's version)
 *
 * The part says what it is filed as (factory-domain sales/portal-ordering/draft-files): a LOGO as ARTWORK, a REFERENCE with no
 * category, a SHEET as MEASUREMENTS (body data: in the office named and opened only with sales.measurements.view). A file sits on
 * the draft or on ONE of its lines (a line of another draft or of another customer is not found: W-CP-3). At most DRAFT_FILES_MAX
 * of the customer's files on one draft. Only while it is a DRAFT. The outside-upload gate stays EXACTLY as it is
 * (`assertOutsideUploadsOpen`: on staging and production, until ClamAV runs, a 503 that says to send the file by e-mail; the draft
 * read says the same before anything is dropped). The files module writes the row as the tenant's system with files.upload and
 * files.manage over the draft's company and the party only (the partner role writes no file), shared with the party (OFFICE,
 * PARTNER); then, in the person's own scope, the draft's audit row (who of the party added or removed it) and
 * portal_order_request.draft_changed. A discarded draft takes its files with it, a line's taken out too (personal data: sheets).
 * owb- po1.3: a line taken out keeps its files (it is a soft remove: "Put it back" brings them back with it).
 *
 * od-s s.2 (Owner yes 1a): the office uploads onto a customer's draft through its twins under /sales/order-requests/:id/files with
 * files.upload over the draft's company and customer (instead of portal.upload); the outside-upload gate stays the same; the row is
 * the same system write over the draft's company and party.
 *
 * owr-s5-f1011 (plan-S2 F11 row 39, the lead's Q2; prototype sheet.js:99-101 + core.js:744 sizeFile — the office fills a Sent order's
 * sizes): the OFFICE also attaches a LINE's size sheet to a SENT request and takes it out again (announce, complete, remove), with the
 * same rights (orders.manage + files.upload over its company and customer; the outside-upload gate as ever). Anything else on a SENT
 * request — a logo, a reference, a sheet on the order itself, the "Logo" toggle — stays a draft's (409 in words), and the customer's
 * portal keeps DRAFT only. On a SENT request the change is that of its other Sent line writes (requests.ts onEdit): ONE command at the
 * request still SENT, its audit row SENT_LINE_CHANGED_ACTION (the customer's log: "Line changed" by the factory, P logs "Sizes · piece
 * n"), portal_order_request.draft_changed, no "saved by" (the database keeps a sent request's head as it was). A sheet that measures
 * people of the order stays (their roster is frozen once sent: the person guard): 409 in words.
 *
 * owr-s1-r5-6 (no-stops wave 3, S1 row 5; the Owner 12-05 "no stops": the smallest door): the OFFICE also files the order's PICTURE onto a
 * SENT request — a REFERENCE on the request itself whose type may be a picture (../orders/picture-set isOrderPictureType, the picture's
 * ONE rule: an image a browser shows or a PDF) — so "Send the design for approval" has its mockup when the customer sent the order with
 * no image (the band's picture window, "Choose an image or a PDF…", uploads exactly this). The same rights (orders.manage + files.upload
 * over its company and customer), the outside-upload gate, the files module's row and audit, shared with the customer as an office
 * upload onto its draft (OFFICE, PARTNER). The request's own audit row is the draft's (portalOrdering.addDraftFile: no line changed), in
 * ONE command at the request still SENT, no "saved by". Everything else stays as it was: a logo, a reference of another type or on a
 * line, a sheet on the order itself (409 in words); the customer's portal (DRAFT only); a confirmed, refused or withdrawn request;
 * taking a file out of a SENT request (a line's size sheet only).
 */

export interface DraftFileBody {
  readonly part: DraftFilePart
  readonly lineId?: string | null | undefined
  readonly originalName: string
  readonly contentType: string
  readonly sizeBytes: number
  readonly sha256: string
}

/**
 * The draft as the person may change its files now: their party's DRAFT, not a preview, with the upload capability. od-s s.2: the
 * office person with files.upload over the draft's company and customer.
 */
async function filePlace(writer: DraftWriter, requestId: string, sentSheet = false): Promise<RequestRow> {
  if (writer.preview) throw new ForbiddenError('A preview of the portal sends no file.', 'Questa è solo un’anteprima del portale: non manda file.')
  // owr-s5-f1011 (row 39): with `sentSheet` the office reaches a SENT request too (editableRequest; the portal: DRAFT only, as ownDraft).
  const row = sentSheet ? await editableRequest(writer, requestId) : await ownDraft(writer, requestId)
  const scope = { companyId: row.companyId, partyId: row.partyId }
  if (!can(writer.actor, writer.door === 'office' ? FILES_UPLOAD : PORTAL_UPLOAD, scope)) {
    const words = writer.door === 'office' ? said(OFFICE_DRAFT_WORDS.NO_UPLOAD.en, OFFICE_DRAFT_WORDS.NO_UPLOAD.it) : portalUploadWords('NO_UPLOAD', writer.locale)
    throw new DomainError('forbidden', words, [{ path: 'refusal/NO_UPLOAD', message: words }])
  }
  return row
}

/**
 * owr-s5-f1011 (row 39): on a SENT request the office files a LINE's size sheet — owr-s1-r5-6: or the order's picture (`picture`: a
 * reference whose type may be a picture, on the request itself) — and nothing else: a logo, another reference, a sheet on the order
 * itself: 409 in words (the draft's closed files). A draft: anything, as ever. A removal passes no `picture` (a line's size sheet only).
 */
function sentFileOnly(row: RequestRow, file: { readonly sheet: boolean; readonly lineId: string | null; readonly picture?: boolean }): void {
  if (row.status !== 'SENT' || (file.sheet && file.lineId !== null) || (file.picture === true && file.lineId === null)) return
  const words = said(OFFICE_DRAFT_WORDS.FILES_CLOSED.en, OFFICE_DRAFT_WORDS.FILES_CLOSED.it)
  throw new DomainError('conflict', words, [{ path: 'refusal/FILES_CLOSED', message: words }])
}

/** The files module's caller for the draft: the tenant's system over the draft's company and party only (both doors). */
const uploaderOf = (writer: DraftWriter, row: RequestRow, more: Parameters<typeof partnerUploader>[4] = []): CommandCaller => partnerUploader(writer.request, writer.tenantId, row.companyId, row.partyId, more)

/** The draft's file (its own or one of its lines', the party's), or 404 as a wrong id. */
async function draftFile(uploader: CommandCaller, row: RequestRow, fileId: string) {
  if (!isUuid(fileId)) throw new NotFoundError('File not found.', 'Il file non si trova.')
  const lineIds = (await uploader.withClient((client) => readLines(client, [row.id]))).map((line) => line.id)
  const file = await uploader.withClient((client) => client.storedFile.findFirst({ where: { AND: [draftFilesWhere([row.id], lineIds), { id: fileId, partyId: row.partyId }] }, select: DRAFT_FILE_COLUMNS }))
  if (!file) throw new NotFoundError('File not found.', 'Il file non si trova.')
  return { file, lineId: file.recordType === DRAFT_FILE_RECORDS.line ? file.recordId : null }
}

/**
 * The draft's audit row and its live news, in the person's own scope (the files module's rows name the system). B-CP-075: who saved
 * the draft (the draft's version stays: parallel uploads never 409 each other), and `also` what the file's move changes on the draft.
 */
async function recordOnDraft(writer: DraftWriter, row: RequestRow, name: `${string}.${string}`, idempotencyKey: string | undefined, after: Record<string, unknown>, also?: (tools: CommandTools) => Promise<Record<string, unknown>>): Promise<void> {
  const editorId = writer.userId // B-CP-075: the person who saves (a link context has no actor id); od-s s.2: or the office person
  // owr-s5-f1011 (row 39): the office's size sheet on a SENT request is a Sent line write (requests.ts onEdit): its action, the request
  // still SENT inside the command, no "saved by" (the head of a sent request stays as it was: …_owb_wf5_sent_edit_guards).
  // owr-s1-r5-6: the office's picture on the SENT request itself (no line) keeps the draft's action — no line changed.
  const sent = row.status === 'SENT'
  await commandOn(writer.app, writer.request, { name: sent && after.lineId ? SENT_LINE_CHANGED_ACTION : name, idempotencyKey: idempotencyKey ? `${idempotencyKey}:draft` : undefined, input: { requestId: row.id, ...after } }, async (tools) => {
    if (sent && (await readRequest(tools.tx, row.id))?.status !== 'SENT') throw new InvalidStateError(OFFICE_DRAFT_WORDS.NOT_SENT.en, OFFICE_DRAFT_WORDS.NOT_SENT.it)
    const more = also ? await also(tools) : {}
    tools.audit({ recordType: 'PortalOrderRequest', recordId: row.id, companyId: row.companyId, after: { ...after, ...more } })
    if (!sent) await markEdited(tools.tx, row.id, editorId, tools.now) // B-CP-075
    draftChanged(tools, row)
    return null
  })
}

// ---- B-CP-075: a measurement sheet taken out of the draft — the people it measured are "sending later" again (the roster stays).
async function sheetPeopleLater(tools: CommandTools, row: RequestRow, fileId: string): Promise<Record<string, unknown>> {
  const moved = await tools.tx.portalOrderRequestPerson.updateMany({ where: { requestId: row.id, measurementFileId: fileId }, data: { measureBy: 'LATER', measurementFileId: null, version: { increment: 1 } } })
  return moved.count > 0 ? { peopleNowLater: moved.count } : {}
}
// ---- end B-CP-075

/** The files that one draft and its lines hold. */
const roomOf = (row: RequestRow, lines: readonly { readonly id: string }[], writer: DraftWriter): Room => ({
  at: row.id,
  where: { AND: [draftFilesWhere([row.id], lines.map((line) => line.id)), { partyId: row.partyId }] },
  most: DRAFT_FILES_MAX,
  full: () => {
    const words = draftFileWords('TOO_MANY_FILES', writer.locale)
    return new DomainError('conflict', words, [{ path: 'refusal/TOO_MANY_FILES', message: words }])
  },
})

/** POST /portal/order-requests/:requestId/files */
export async function announceDraftFile(files: FilesRuntime, writer: DraftWriter, requestId: string, body: DraftFileBody, idempotencyKey?: string) {
  await assertOutsideUploadsOpen(writer.request)
  const row = await filePlace(writer, requestId, true) // owr-s5-f1011 (row 39)
  const uploader = uploaderOf(writer, row)
  const lines = await uploader.withClient((client) => readLines(client, [row.id]))
  // W-CP-3: a line of this draft only (another draft's, another customer's: not found, as a wrong id).
  const lineId = body.lineId ?? null
  if (lineId !== null && !lines.some((line) => line.id === lineId)) throw new NotFoundError('Line not found.')
  const contentType = normaliseContentType(body.contentType)
  sentFileOnly(row, { sheet: body.part === 'SHEET', lineId, picture: body.part === 'REFERENCE' && isOrderPictureType(contentType) }) // owr-s5-f1011 (row 39), owr-s1-r5-6
  const category = DRAFT_FILE_CATEGORY[body.part]
  const answer = await requestUpload(
    files,
    uploader,
    {
      companyId: row.companyId,
      recordType: lineId === null ? DRAFT_FILE_RECORDS.draft : DRAFT_FILE_RECORDS.line,
      recordId: lineId ?? row.id,
      kind: portalFileKindOf(contentType),
      originalName: body.originalName,
      contentType,
      sizeBytes: body.sizeBytes,
      sha256: body.sha256,
      visibility: ['OFFICE', 'PARTNER'],
      partyId: row.partyId,
      // A sheet through the files module's own tick (its kind checked, never a floor); a logo filed as ARTWORK.
      ...(category === 'MEASUREMENTS' ? { measurementSheet: true } : category === 'ARTWORK' ? { category } : {}),
      // s3-files (N31; contract § 6): the office's upload named like a price paper is born priced (the system writes the row for it).
      ...(writer.door === 'office' && looksPriced(body.originalName) ? { priced: true } : {}),
    },
    idempotencyKey,
    { room: roomOf(row, lines, writer) },
  )
  const file = await uploader.withClient((client) => client.storedFile.findUniqueOrThrow({ where: { id: answer.file.id }, select: DRAFT_FILE_COLUMNS }))
  return { file: draftFileView({ ...file, lineId }), upload: answer.upload }
}

/** POST /portal/order-requests/:requestId/files/:fileId/complete */
export async function completeDraftFile(files: FilesRuntime, writer: DraftWriter, requestId: string, fileId: string, idempotencyKey?: string) {
  const row = await filePlace(writer, requestId, true) // owr-s5-f1011 (row 39)
  const uploader = uploaderOf(writer, row)
  const { file, lineId } = await draftFile(uploader, row, fileId)
  sentFileOnly(row, { sheet: file.category === DRAFT_FILE_CATEGORY.SHEET, lineId, picture: file.category === DRAFT_FILE_CATEGORY.REFERENCE && isOrderPictureType(file.contentType) }) // owr-s5-f1011 (row 39), owr-s1-r5-6
  const lines = await uploader.withClient((client) => readLines(client, [row.id]))
  const arrived = await completeUpload(files, uploader, fileId, idempotencyKey, { room: roomOf(row, lines, writer) })
  await recordOnDraft(writer, row, 'portalOrdering.addDraftFile', idempotencyKey, { fileId, lineId, part: draftFilePartOf(file.category) })
  const done = await uploader.withClient((client) => client.storedFile.findUniqueOrThrow({ where: { id: fileId }, select: DRAFT_FILE_COLUMNS }))
  return { file: { ...draftFileView({ ...done, lineId }), held: arrived.status === 'QUARANTINED' && arrived.quarantineReason === SCAN_REASONS.pending } }
}

/** DELETE /portal/order-requests/:requestId/files/:fileId?version= : the file out of the draft; the draft as the customer reads it. */
export async function removeDraftFile(files: FilesRuntime, writer: DraftWriter, requestId: string, fileId: string, version: number, idempotencyKey?: string) {
  const row = await filePlace(writer, requestId, true) // owr-s5-f1011 (row 39)
  const remover = uploaderOf(writer, row, [FILES_DELETE])
  const { file, lineId } = await draftFile(remover, row, fileId)
  // owr-s5-f1011 (row 39): on a SENT request a line's size sheet only, and never one that measures people of the order (before the
  // file goes: the roster of a sent order is frozen, so its people could not be set back to "later").
  sentFileOnly(row, { sheet: file.category === DRAFT_FILE_CATEGORY.SHEET, lineId })
  if (row.status === 'SENT' && (await writer.scoped((client) => client.portalOrderRequestPerson.count({ where: { requestId: row.id, measurementFileId: fileId } }))) > 0) {
    const words = said(OFFICE_DRAFT_WORDS.SENT_SHEET_PEOPLE.en, OFFICE_DRAFT_WORDS.SENT_SHEET_PEOPLE.it)
    throw new DomainError('conflict', words, [{ path: 'refusal/SENT_SHEET_PEOPLE', message: words }])
  }
  // s3-files (owner round 2026-12-17, N11; contract § 1): taken out = REMOVED (the bytes stay; "Put back" brings it back). Deleted at
  // once, as before: a measurement sheet (body data: never listed as removed, never put back) and a file that is not there (its upload
  // never arrived, or its virus scan holds it: nothing to put back).
  const out = { version, reason: `Taken out of the draft order by ${writer.door === 'office' ? 'the factory' : 'the customer'}.` }
  if (file.category === DRAFT_FILE_CATEGORY.SHEET || file.status !== 'AVAILABLE') await deleteFile(files, remover, fileId, out, idempotencyKey)
  else await systemRemoveFile(remover, fileId, out, idempotencyKey)
  await recordOnDraft(writer, row, 'portalOrdering.removeDraftFile', idempotencyKey, { fileId, lineId, removed: true }, row.status === 'SENT' ? undefined : (tools) => sheetPeopleLater(tools, row, fileId)) // B-CP-075
  return requestView(writer, await editableRequest(writer, requestId)) // owr-s5-f1011: a SENT request for the office (the portal: ownDraft's rule)
}

// ---- od-ts t.6 (the Owner's picture: a "Logo" toggle on each attachment) -----------------------------------------------------
/**
 * PATCH /portal/order-requests/:requestId/files/:fileId and PATCH /sales/order-requests/:requestId/files/:fileId {version, part}: one
 * of the draft's files moves between its logos (filed as ARTWORK) and its references (no category), while the request is a DRAFT —
 * the same rights as that door's file upload (portal: the drafts right + portal.upload; office: orders.manage + files.upload over the
 * draft's company and customer; a file or a draft out of reach is not found). A measurement sheet stays one (409 in words). ONE
 * command as the files' system caller over the draft's company and party (the partner role writes no file): the draft's version
 * checked and moved, the file's category, who saved it, the audit row and portal_order_request.draft_changed. Already in that
 * part: nothing changes (no version move).
 */
export async function moveDraftFile(writer: DraftWriter, requestId: string, fileId: string, body: { readonly version: number; readonly part: MovableDraftFilePart }, idempotencyKey?: string) {
  const row = await filePlace(writer, requestId)
  const mover = uploaderOf(writer, row)
  const { file, lineId } = await draftFile(mover, row, fileId)
  const from = draftFilePartOf(file.category)
  if (from === 'SHEET') {
    const words = writer.door === 'office' ? said(OFFICE_DRAFT_WORDS.SHEET_STAYS.en, OFFICE_DRAFT_WORDS.SHEET_STAYS.it) : draftFileWords('SHEET_STAYS', writer.locale)
    throw new DomainError('conflict', words, [{ path: 'refusal/SHEET_STAYS', message: words }])
  }
  if (from !== body.part) {
    try {
      await commandOn(writer.app, mover, { name: 'portalOrdering.moveDraftFile', idempotencyKey, input: { requestId, fileId, part: body.part, version: body.version }, record: { type: 'PortalOrderRequest', id: row.id, expectedVersion: body.version } }, async (tools) => {
        const current = await readRequest(tools.tx, row.id)
        if (current?.status !== 'DRAFT') throw new InvalidStateError('This request is no longer a draft.', 'Questa richiesta non è più una bozza.')
        await tools.tx.storedFile.update({ where: { id: file.id }, data: { category: DRAFT_FILE_CATEGORY[body.part] }, select: { id: true } })
        await markEdited(tools.tx, row.id, writer.userId, tools.now) // who saved it: the person, not the system
        tools.audit({ recordType: 'PortalOrderRequest', recordId: row.id, companyId: row.companyId, after: { fileId: file.id, lineId, part: body.part, from, by: writer.userId, ...(writer.door === 'office' ? { byOffice: true } : {}) } })
        draftChanged(tools, row)
        return null
      })
    } catch (error) {
      throw error instanceof StaleVersionError ? await staleDraftError(writer, row.id) : error
    }
  }
  return requestView(writer, await ownDraft(writer, requestId))
}
// ---- end od-ts t.6

// ---- a discarded draft takes its files with it ------------------------------------------------------------------------------------

/**
 * The party's files on the draft — its own and every line's (owb- po1.3: a line taken out too), read before they go. s3-files (N11): a
 * replaced version too when it goes on its own — a sheet (body data: every version deleted) or one that is not there; the others go
 * with their version in force (removeOrphanFile takes the whole series).
 */
export async function filesOfDraft(uploader: CommandCaller, row: Pick<RequestRow, 'id' | 'partyId'>): Promise<DroppedFile[]> {
  const lines = (await uploader.withClient((client) => readAllLines(client, [row.id]))).map((line) => line.id)
  return uploader.withClient((client) => client.storedFile.findMany({ where: { AND: [everyDraftFileWhere([row.id], lines), { partyId: row.partyId }, { OR: [{ supersededAt: null }, { category: DRAFT_FILE_CATEGORY.SHEET }, { status: { not: 'AVAILABLE' } }] }] }, select: { id: true, status: true, category: true } }))
}

type DroppedFile = { readonly id: string; readonly status: string; readonly category: string | null }

/**
 * Each file out (best effort, after the draft's own command: one held by a retention stays, logged; it is no draft's any more).
 * s3-files (owner round 2026-12-17, N11; contract § 1): a file that is there is REMOVED (the bytes stay); a measurement sheet (body
 * data, B-CP-075) and an upload that never arrived are still deleted.
 */
export async function removeFilesOfDraft(files: () => FilesRuntime, remover: CommandCaller, dropped: readonly DroppedFile[], failed: (error: unknown, fileId: string) => void = () => undefined): Promise<void> {
  for (const file of dropped) {
    try {
      if (file.status === 'AVAILABLE' && file.category !== DRAFT_FILE_CATEGORY.SHEET) await removeOrphanFile(remover, file.id, 'Its draft order was discarded.')
      else await deleteFile(files(), remover, file.id, { reason: 'Its draft order was discarded.' })
    } catch (error) {
      failed(error, file.id)
    }
  }
}

/**
 * DELETE /portal/order-requests/:requestId — the draft discarded (./requests.ts), then its files (the store asked only when it had
 * some). owb- po2.1 (G1 (e)): a draft taken back (it keeps its number) is withdrawn instead, its lines and files KEPT.
 */
export async function discardDraftWithFiles(files: () => FilesRuntime, writer: DraftWriter, requestId: string, version: number, idempotencyKey?: string, override: OverrideInput | null = null) {
  const row = await ownDraft(writer, requestId)
  if (row.number !== null) return discardDraft(writer, requestId, version, idempotencyKey, override)
  const remover = uploaderOf(writer, row, [FILES_DELETE])
  const doomed = await filesOfDraft(remover, row)
  const answer = await discardDraft(writer, requestId, version, idempotencyKey, override) // owr-s2-ov1a: a 409 (the customer's draft) drops nothing
  await removeFilesOfDraft(files, remover, doomed, (error, fileId) => writer.request.log.warn({ err: error, fileId }, 'a file of a discarded draft order could not be taken out'))
  return answer
}
