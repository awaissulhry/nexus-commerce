import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { gainsCustomer, passKnownContent } from '../../../platform/files/known-content'
import { FILES_UPLOAD } from '@nexus/factory-domain/auth/permissions/catalogue'
import { saidAlways, ConflictError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import { FILE_ASK_ANSWER_ACTION } from '@nexus/factory-domain/sales/order-log/faces'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { readOfficeReached, withRecordParty } from '../../../platform/files/files'
import { isLiveFile } from '../../../platform/files/live' // owr-s3-asks
import { fileLivePartyId, fileRecordScope, reachesFileRecord } from '../../../platform/files/record-scope'
import { normaliseVisibility } from '../../../platform/files/rules' // owr-s2-9b
import { assertTellsCustomer } from '../../../platform/threads/designer-wall' // the designer's wall
import { readsCustomerWords, wallScopeOf } from '../../../platform/threads/records'
import { writeQuietLine } from '../../../platform/threads/quiet-lines' // owr-s2-9b: a file the customer can open now says so in the chat
import { quietText } from '@nexus/factory-domain/threads/quiet-lines' // owr-s2-c6: S1's args, cut to 100 characters
import type { FactoryClient } from '@nexus/factory-db'
import { assertSees, officeContextOf, type OrderScope } from '../orders/access'
import type { FileAskRecord, OfficeFileAskView } from './contract'
import { ASK_NOT_FOUND, LISTED_WHERE, OFFICE_ASK_COLUMNS, officeViewsOf, stateOf, type OfficeAskRow } from './views'
import { companyDay } from '../../../core/zones'

/**
 * owr-s2-2 P10 (R5 P10; prototype files.js:28-29 "Upload for this ask…", 80-85): the office's side of the customer's asks for a file.
 *
 *   GET  /sales/customer-file-asks?recordType&recordId   one order's (or Draft/Sent order's) asks: OPEN and ARRIVED, oldest first
 *   POST /sales/customer-file-asks/:askId/answer         "Upload for this ask": a file of the ask's order, shared with its customer and
 *                                                        available, answers it (ARRIVED) — once
 *   (and GET /sales/orders/:orderId/files `fromCustomer`: the same views, ../orders/order-files.ts)
 *
 * Walls: the order's own wall first — orders.view over its company AND customer, or orders.view.own while on it (../orders/access.ts
 * assertSees, on-the-order.ts: the designer scope); out of reach is "… not found." with the words of an unknown id. The answer needs
 * files.upload over the order (platform/files record-scope); the file must be reached by the person (readOfficeReached: else "File not
 * found."), be one of THIS order's (its record), be shared with THIS customer and be available (the virus scan done); BASE's guard checks
 * it again. owr-s2-9b (lead 14, 2026-11-30 07:13, the narrow rule): a file not shared yet is shared with THE ASK'S customer by this command
 * under files.upload — only the file sent as the answer, only to the party that asked (the record's own party: platform withRecordParty),
 * never an earlier version, never a file shared with another customer; every other share stays the platform's files.manage. ONE command: the ask answered
 * at the version read, an audit row on the ask and one on its order (the ONE log's "File arrived": its file's name for the customer
 * only when it may open the file).
 */

type Reader = FactoryClient | CommandTx

/** The record an ask hangs on, with its scope (companyId, partyId), or null. */
async function recordScopeOf(db: Reader, record: { readonly recordType: string; readonly recordId: string }): Promise<OrderScope | null> {
  if (!isUuid(record.recordId)) return null
  if (record.recordType === 'SalesOrder') return db.salesOrder.findUnique({ where: { id: record.recordId }, select: { companyId: true, partyId: true } })
  if (record.recordType === 'PortalOrderRequest') return db.portalOrderRequest.findUnique({ where: { id: record.recordId }, select: { companyId: true, partyId: true } })
  return null
}

/** The order's wall (orders.view, or orders.view.own while on it): else "<what> not found.". */
async function assertSeesRecord(db: Reader, context: OfficeContext, record: { readonly recordType: string; readonly recordId: string }, what: string): Promise<OrderScope> {
  const scope = await recordScopeOf(db, record)
  return assertSees(db, context, ORDERS_VIEW, scope, record.recordType === 'SalesOrder' ? { salesOrderId: record.recordId } : { requestId: record.recordId }, what)
}

/**
 * The office views of one record's listed asks, for a caller that already passed the record's wall. The designer's wall: what a customer asks
 * for is its words to the office — a factory designer reads none of it until the office lets them write to it (the office asks them for the file).
 */
export async function officeAsksOfRecord(db: Reader, context: OfficeContext, record: { readonly recordType: FileAskRecord; readonly recordId: string }, now: Date): Promise<OfficeFileAskView[]> {
  const at = await recordScopeOf(db, record)
  if (at && !readsCustomerWords(actorOf(context), record.recordType, await wallScopeOf(db, { recordType: record.recordType, recordId: record.recordId, companyId: at.companyId, siteId: null, partyId: at.partyId }))) return []
  const rows: OfficeAskRow[] = await db.customerFileAsk.findMany({ where: LISTED_WHERE(record), select: OFFICE_ASK_COLUMNS, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  return officeViewsOf(db, actorOf(context), context.tenantId, rows, await companyDay(db, at?.companyId, now))
}

/** GET /sales/customer-file-asks?recordType&recordId */
export async function customerAsksOf(caller: CommandCaller, query: { readonly recordType: FileAskRecord; readonly recordId: string }): Promise<{ asks: OfficeFileAskView[] }> {
  const context = officeContextOf(caller)
  return caller.withClient(async (db) => {
    await assertSeesRecord(db, context, query, query.recordType === 'SalesOrder' ? 'Sales order' : 'Order request')
    return { asks: await officeAsksOfRecord(db, context, query, serverClock.now()) }
  })
}

export const FILE_NOT_OF_ORDER = saidAlways('Upload the file on this order first: it answers the ask on this order.', 'Prima carica il file su questo ordine: risponde alla richiesta di questo ordine.')
export const FILE_NOT_SHARED = saidAlways('Share the file with the customer: it answers the customer\'s ask.', 'Condividi il file con il cliente: è la risposta alla sua richiesta.')
/** owr-s2-9b: a file already shared with another customer never answers this one's ask. */
export const FILE_OTHER_CUSTOMER = saidAlways('This file is shared with another customer: upload the file for this ask on this order.', 'Questo file è condiviso con un altro cliente: carica su questo ordine il file per questa richiesta.')
/** owr-s2-9b: an earlier version is never shared more widely (the platform's rule). */
export const FILE_EARLIER_VERSION = saidAlways('This is an earlier version of a file: answer with the current version.', 'Questa è una versione vecchia del file: rispondi con quella di adesso.')
export const FILE_NOT_READY = saidAlways('The file is still being checked. Answer the ask when it is ready.', 'Il file è ancora in controllo. Rispondi quando è pronto.')
/** owr-s3-asks: a file taken out of the order (s3-files, N11) answers no ask. */
export const FILE_REMOVED = saidAlways('This file is removed: put it back first, or send another one.', 'Questo file è stato tolto: prima rimettilo, oppure mandane un altro.')

/** POST /sales/customer-file-asks/:askId/answer { fileId, version } (see the file's head). */
export async function answerCustomerAsk(caller: CommandCaller, askId: string, body: { readonly fileId: string; readonly version: number; readonly override?: OverrideInput | undefined }, idempotencyKey?: string): Promise<{ ask: OfficeFileAskView }> {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  const ask = await caller.withClient(async (db) => {
    const row = isUuid(askId) ? await db.customerFileAsk.findUnique({ where: { id: askId }, select: OFFICE_ASK_COLUMNS }) : null
    if (!row) throw new NotFoundError(ASK_NOT_FOUND)
    // The order's wall, with the ask's own not-found words (an ask of an order out of reach is as unknown as a wrong id).
    await assertSeesRecord(db, context, row, 'File ask')
    if (!reachesFileRecord(actor, FILES_UPLOAD, await fileRecordScope(db, context.tenantId, row), row.companyId)) throw new ForbiddenError('You may not add files to this order.', 'Non puoi aggiungere file a questo ordine.')
    // The designer's wall: the answer shows the file to the customer at once.
    assertTellsCustomer(context, row.recordType, await wallScopeOf(db, { recordType: row.recordType, recordId: row.recordId, companyId: row.companyId, siteId: null, partyId: row.partyId }), 'ONLY_OFFICE_SHARES')
    return row
  })
  const state = stateOf(ask)
  if (state === 'WITHDRAWN') throw new InvalidStateError('The customer cancelled this ask.', 'Il cliente ha annullato questa richiesta.')
  if (state === 'ARRIVED' || state === 'ACCEPTED') throw new InvalidStateError('This ask has its file already.', 'Questa richiesta ha già il suo file.')
  if (state === 'ASKED_AGAIN') throw new InvalidStateError('The customer asked again: answer its next round.', 'Il cliente ha chiesto di nuovo: rispondi alla sua ultima richiesta.') // owr-s2-9b
  if (ask.version !== body.version) throw new ConflictError(`This ask changed since you read it (now version ${ask.version}). Read it again.`, 'Questa richiesta è cambiata nel frattempo: va riletta.')
  // The file: reached by the person (else "File not found."), of THIS order, shared with THIS customer, available.
  const file = await readOfficeReached(caller, body.fileId)
  if (file.recordType !== ask.recordType || file.recordId !== ask.recordId) throw new ValidationError(FILE_NOT_OF_ORDER, [{ path: 'body/fileId', message: FILE_NOT_OF_ORDER }])
  // owr-s2-9b: shared with the ask's customer already, or shared by this answer (files.upload: that file, that customer only).
  if (file.partyId !== null && file.partyId !== ask.partyId) throw new ValidationError(FILE_OTHER_CUSTOMER, [{ path: 'body/fileId', message: FILE_OTHER_CUSTOMER }])
  const shared = file.visibility.includes('PARTNER') && file.partyId === ask.partyId
  if (file.scanStatus === 'INFECTED') throw new InvalidStateError('This file was found infected: upload another one.', 'In questo file c’è un virus: carica un altro file.')
  if (!isLiveFile(file.status)) throw new InvalidStateError(FILE_REMOVED) // owr-s3-asks
  if (file.status !== 'AVAILABLE') throw new InvalidStateError(FILE_NOT_READY)
  if (!shared && file.supersededAt !== null) throw new InvalidStateError(FILE_EARLIER_VERSION)
  // The party a share reaches is the record's own (the brand wall, B-TH-003): the ask's customer, else refused in words.
  const sharing = shared ? null : await withRecordParty(caller, file, { visibility: normaliseVisibility([...file.visibility, 'PARTNER']), companyId: file.companyId, floorSiteId: file.floorSiteId, partyId: ask.partyId }, 'body')
  if (sharing !== null && sharing.partyId !== ask.partyId) throw new ValidationError(FILE_NOT_SHARED, [{ path: 'body/fileId', message: FILE_NOT_SHARED }])
  await command(caller, { name: 'orders.customerFileAsk.answer', idempotencyKey, input: { askId, fileId: body.fileId, version: body.version } }, async (tools) => {
    // owr-s2-9b: the share first (the ask's guard wants the file shared with its customer), at the file's version read; audited as the
    // platform audits a share, with the same live event and quiet line.
    if (sharing !== null) {
      if (gainsCustomer(file, sharing)) await passKnownContent(tools, [file], sharing.partyId, body.override)
      const moved = await tools.tx.storedFile.updateMany({ where: { id: file.id, version: file.version, status: 'AVAILABLE', supersededAt: null }, data: { visibility: [...sharing.visibility], partyId: sharing.partyId, version: { increment: 1 }, updatedAt: tools.now } })
      if (moved.count === 0) throw new ConflictError('The file changed since you chose it. Choose it again.', 'Il file è cambiato dopo che l’hai scelto. Sceglilo di nuovo.')
      tools.audit({ action: 'files.setVisibility', recordType: 'StoredFile', recordId: file.id, companyId: file.companyId, before: { visibility: file.visibility, floorSiteId: file.floorSiteId, partyId: file.partyId }, after: { visibility: [...sharing.visibility], floorSiteId: file.floorSiteId, partyId: sharing.partyId, forAskId: ask.id } })
      tools.emit({ type: 'file.visibility_changed', subject: file.id, companyId: file.companyId, payload: { fileId: file.id, recordType: file.recordType, recordId: file.recordId, audiences: [...sharing.visibility], partyId: await fileLivePartyId(tools.tx, context.tenantId, file) } })
      await writeQuietLine(tools, { record: { type: ask.recordType as 'SalesOrder' | 'PortalOrderRequest', id: ask.recordId }, actorId: context.actorId, eventKey: 'quiet.fileShared', eventArgs: { fileId: file.id, fileName: quietText(file.originalName) } })
    }
    const done = await tools.tx.customerFileAsk.updateMany({
      where: { id: ask.id, version: body.version, answeredAt: null, withdrawnAt: null },
      data: { answeredFileId: file.id, answeredAt: tools.now, answeredById: context.actorId, version: { increment: 1 }, updatedAt: tools.now },
    })
    if (done.count === 0) throw new ConflictError('This ask changed since you read it. Read it again.', 'Questa richiesta è cambiata nel frattempo: va riletta.')
    tools.audit({ action: 'orders.customerFileAsk.answer', recordType: 'CustomerFileAsk', recordId: ask.id, companyId: ask.companyId, before: { state: 'OPEN' }, after: { state: 'ARRIVED', answeredFileId: file.id, answeredAt: toUtcIso(tools.now) } })
    // The ONE log's row on the order: the ask's words, then the file's name (the portal shows the name only when it may open it).
    tools.audit({ action: FILE_ASK_ANSWER_ACTION, recordType: ask.recordType, recordId: ask.recordId, companyId: ask.companyId, after: { askId: ask.id, what: ask.what, fileId: file.id, fileName: file.originalName } })
    // owr-s3-asks (N14 item 4): the customer hears that the file came (platform/portal/notifications rules/answers.ts). Ids only.
    tools.emit({ type: 'customer_file_ask.answered', subject: ask.recordId, companyId: ask.companyId, payload: { askId: ask.id, recordType: ask.recordType, recordId: ask.recordId, partyId: ask.partyId } })
    return null
  })
  const views = await caller.withClient(async (db) => {
    const row = await db.customerFileAsk.findUnique({ where: { id: ask.id }, select: OFFICE_ASK_COLUMNS })
    return row ? officeViewsOf(db, actor, context.tenantId, [row], await companyDay(db, ask.companyId, serverClock.now())) : []
  })
  if (views.length === 0) throw new NotFoundError(ASK_NOT_FOUND)
  return { ask: views[0]! }
}
