import type { FastifyRequest } from 'fastify'
import { FILES_MANAGE, FILES_UPLOAD } from '@nexus/factory-domain/auth/permissions/catalogue'
import { inWords, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { can, type Grant } from '@nexus/factory-domain/core/permissions'
import { parseInstant } from '@nexus/factory-domain/core/time'
import { FLOOR_NOTE_LIMITS, FLOOR_NOTE_TILES, isClip, NO_FACES_REMINDER, noteProblem, noteText, threadClosedCheck, type FloorNoteTileCode } from '@nexus/factory-domain/production/floornotes/rules'
import { PRODUCTION_SCAN } from '@nexus/factory-domain/production/scans/permissions'
import { subjectRefusal } from '@nexus/factory-domain/production/scans/rules'
import { cleanBody } from '@nexus/factory-domain/threads/rules'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf, SYSTEM_ACTOR_ID, type SystemContext } from '../../../core/context'
import { passChecks } from '../../../platform/overrides/overrides' // owr-ov-c5 (C64)
import { completeUpload, requestUpload } from '../../../platform/files/files'
import { processFiles } from '../../../platform/files/service'
import { attachmentProblems, ensureThread, writeMessage, type MessageInput } from '../../../platform/threads/threads'
import { basketNameOfCode } from '../baskets/name'
// owr-s5-f4 (row 8): the Photo button's note names its step's department (S5's ONE step → department rule).
import { departmentLooks, stepDepartments } from '../baskets/store'
import { asTenantSystem } from '../bundles/codes'
import { floorOf, refuse, scanWorkOrder } from '../scans/access'
import { workStationOf, readOperations, readStations, workerNames, type ScanHeader } from '../scans/store'
import { hasAcknowledgedNotice, scanSubjectFor } from '../settings/subject'
// B-OF-034 (order files tab): a photo that answers an office ask for a file.
import { serverClock } from '../../../core/time'
import { isFloorAddressee } from '@nexus/factory-domain/files/asks'
import { ASK_COLUMNS, auditViewOf, eventIdsOf, eventPlaceOf, writeCheckTask } from '../../sales/file-asks/file-asks'
import { answerableAsk } from './asks'
// owr-s5-25 step 1: whether the site's floor chat is on (its FLOOR_CHAT gate), when a note names a basket.
import { floorChatOn } from '../../../platform/threads/floor/access'
import { asFloorFile, sharedWithFloorAt } from '../../../platform/files/floor-view' // owr-f1-wall2

/**
 * A comment or a photo from the floor (B-W2b-47; MES-101 "Comment and photo", COL-017 "Photo and short video from the
 * floor"; design floor.operation "Photo or comment": "posted to the work order's thread"; factory-domain floornotes/rules).
 *
 *   tiles     what differs (short tiles), the reminder the photo step shows ("Keep faces out of the picture"), the limits
 *   file      a picture or a clip of up to 15 seconds, a PHOTO file of the WorkOrder, announced, PUT, confirmed
 *   note      the tile, the worker's words and the files: an internal message of the work order's thread
 *
 * The tablet's role may write neither files nor threads, so after the floor's own checks (production.scan at the device's
 * site, a work order of that site) the file goes through as the tenant's system caller holding exactly files.upload and
 * files.manage over the work order's company and site (OFFICE + FLOOR, as the dock's photos), and the note in a command of the
 * tenant's system caller, keyed `<device>.<clientEventId>`. The author is the worker where the site names workers (once they
 * acknowledged the notice, as any floor record), else the station: a site that records stations names no person here either.
 * A comment written on the floor is for the floor (`forFloor`, B-W2b-F5): the other stations read it on My work.
 *
 * B-OF-034 (order files tab; 13-backend §2): a note may name the office's ask for a file it answers (`askId`, tile ASKED_FILE "Photo for an
 * ask"). When the ask is one this tablet answers (./asks.ts `answerableAsk`: OPEN, a floor ask of this site and work order, to the
 * worker's team, floor role, or this work order's step) the note's photos go to it in the SAME system command: OPEN → ARRIVED with the
 * note's files, answered by "the floor" (answeredById null: never the worker), the asker's "Check: …" Task, audit
 * files.fileAsk.answer (the note's own audit keeps its worker or station as before), event file_ask.arrived. An ask closed meanwhile
 * (or not this tablet's) is left as it is and the note posts as any note; the answer says so (`ask.answered` false).
 *
 * owr-s5-25 step 1 (look S5-2 (6), S5-3 (8), S5-3b (4); prototype fplus.js:212 fphoto `basket: bid`; lead's pick A): a note that names a
 * basket (`bundleId`) is ABOUT that basket (Message.aboutKind 'Bundle', the basket's id: the floor chat's own link, writeMessage `basket`)
 * when the site's FLOOR_CHAT gate is OPEN as it is written — it then stands in that basket's chat only (never in another basket's chat
 * of the same work order: the need-to-know wall of a restricted order holds), Find names that basket, and My work leaves it out (the
 * basket's chat is its one path, as a basket chat message: dispatch/mywork-messages `aboutKind: null`). With the gate OFF nothing
 * changes: the note carries no basket and the other stations read it on My work, as before. A note with no basket (the work order's
 * own) never carries one: it stays in every basket chat of its work order. Notes written before, or while the gate was off, keep no
 * link (no stored row is rewritten): once the gate opens they stand in every basket chat of their work order, as today.
 *
 * owr-ov-c5 (BLOCKS.md C64; the Owner's override rule of 12-03/04): a work order's thread closed in the office no longer stops the note.
 * The kit's 409 `override/THREAD_CLOSED` asks a reason (floor.work: the person's own act, no PIN); with it the note OPENS the thread
 * again in the same command (audit threads.reopenedByFloorNote, `overridden` on every audit row of the act) and the office is told
 * (event production.floor_thread_reopened; the note itself rings the thread's followers as any note).
 */

const keyOf = (deviceId: string, clientEventId: string) => `${deviceId}.${clientEventId}`

export const noteTiles = () => ({ tiles: FLOOR_NOTE_TILES.map((tile) => ({ code: tile.code, label: tile.label, needsDetail: tile.needsDetail })), reminder: NO_FACES_REMINDER, limits: FLOOR_NOTE_LIMITS })

// owb-fl1: exported — the basket's quality step photo (A/production/baskets/photo.ts) uploads through the same system caller.
export function siteUploader(request: FastifyRequest, tenantId: string, workOrder: Pick<ScanHeader, 'companyId' | 'siteId'>): CommandCaller {
  const view = Object.create(request) as FastifyRequest
  const grant: Grant = { permissions: [FILES_UPLOAD, FILES_MANAGE], companies: [workOrder.companyId], sites: [workOrder.siteId], parties: 'all' }
  const context: SystemContext = Object.freeze({ audience: 'system', tenantId, actorId: SYSTEM_ACTOR_ID, requestId: String(request.id), grants: [grant] })
  view.factoryContext = context
  return view
}

export interface AnnounceInput {
  readonly originalName: string
  readonly contentType: string
  readonly sizeBytes: number
  readonly sha256: string
  readonly durationSeconds?: number | undefined
}

/** POST …/files: a picture or a short clip of the work order, then the presigned PUT; the answer carries the reminder. */
export async function announceFile(request: FastifyRequest, workOrderId: string, body: AnnounceInput, idempotencyKey?: string) {
  const context = floorOf(request)
  const workOrder = await scanWorkOrder(request, workOrderId, PRODUCTION_SCAN)
  const clip = isClip(body.contentType)
  if (clip && (body.durationSeconds === undefined || body.durationSeconds > FLOOR_NOTE_LIMITS.clipSeconds)) {
    throw new ValidationError(`A clip from the floor runs at most ${FLOOR_NOTE_LIMITS.clipSeconds} seconds.`, [{ path: 'body/durationSeconds', ...inWords(`Say the clip's length: at most ${FLOOR_NOTE_LIMITS.clipSeconds} seconds.`, `Di’ quanto dura il video: al massimo ${FLOOR_NOTE_LIMITS.clipSeconds} secondi.`) }], `Un video dal reparto dura al massimo ${FLOOR_NOTE_LIMITS.clipSeconds} secondi.`)
  }
  const { durationSeconds: _length, ...file } = body
  const answer = await requestUpload(
    processFiles(),
    siteUploader(request, context.tenantId, workOrder),
    { ...file, companyId: workOrder.companyId, recordType: 'WorkOrder', recordId: workOrder.id, kind: 'PHOTO', visibility: ['OFFICE', 'FLOOR'], floorSiteId: workOrder.siteId },
    idempotencyKey,
    { clip },
  )
  return { ...answer, reminder: NO_FACES_REMINDER }
}

/** POST …/files/:fileId/complete */
export async function completeFile(request: FastifyRequest, workOrderId: string, fileId: string, idempotencyKey?: string) {
  const context = floorOf(request)
  const workOrder = await scanWorkOrder(request, workOrderId, PRODUCTION_SCAN)
  const uploader = siteUploader(request, context.tenantId, workOrder)
  // owr-f1-wall2: only a file shared with this site's floor (the mark every floor note photo is born with, announceFile above): an
  // office-only file of the work order — available or still pending — is the same "File not found." as an unknown id, never confirmed.
  const file = isUuid(fileId) ? await uploader.withClient((client) => client.storedFile.findFirst({ where: { id: fileId, recordType: 'WorkOrder', recordId: workOrder.id, kind: 'PHOTO', ...sharedWithFloorAt(workOrder.siteId) }, select: { id: true } })) : null
  if (!file) throw new NotFoundError('File not found.', 'File non trovato.')
  // owr-f1-wall2: the floor's view of the file (the system uploader answers with the office's columns).
  return { file: asFloorFile(await completeUpload(processFiles(), uploader, fileId, idempotencyKey)) }
}

export interface NoteInput {
  readonly clientEventId: string
  readonly tileCode: FloorNoteTileCode
  readonly note?: string | undefined
  readonly fileIds?: readonly string[] | undefined
  readonly bundleId?: string | undefined
  readonly workOrderOperationId?: string | undefined
  readonly occurredAt?: string | undefined
  /** B-OF-034: the office's ask for a file this photo answers. */
  readonly askId?: string | undefined
  /** owr-ov-c5 (C64): "Post anyway" on a thread closed in the office — the reason (codes ['THREAD_CLOSED']). */
  readonly override?: OverrideInput | undefined
}

/** POST /production/floor-notes/work-orders/:workOrderId, or the offline queue: the note on the work order's thread. */
export async function postFloorNote(caller: CommandCaller, workOrderId: string, input: NoteInput) {
  const context = floorOf(caller)
  const workOrder = await scanWorkOrder(caller, workOrderId, PRODUCTION_SCAN)
  const note = input.note?.trim() || null
  const fileIds = [...new Set(input.fileIds ?? [])]
  const problem = noteProblem({ tileCode: input.tileCode, note, files: fileIds.length })
  if (problem) throw new ValidationError(problem, [{ path: 'body/note', message: problem }])
  // ---- B-OF-034: an ask is answered with the note's photos (at least one); whether this tablet answers it is read here.
  const askId = input.askId ?? null
  if (askId && fileIds.length === 0) throw new ValidationError('A photo for an ask needs the photo.', [{ path: 'body/fileIds', ...inWords('A photo for an ask needs the photo.', 'Per rispondere con una foto serve la foto.') }])
  const answerable = askId ? await answerableAsk(caller, context, askId, workOrder.id, input.workOrderOperationId ?? null, serverClock.now()) : null
  // ---- end B-OF-034
  const place = await caller.withClient(async (db) => {
    const scanSubject = await scanSubjectFor(db, workOrder.siteId)
    const stationId = await workStationOf(db, context.deviceId)
    const bundle = input.bundleId ? await db.bundle.findFirst({ where: { id: input.bundleId, workOrderId: workOrder.id }, select: { id: true, code: true } }) : null
    const operations = input.workOrderOperationId ? await readOperations(db, workOrder.id) : []
    const operation = input.workOrderOperationId ? (operations.find((entry) => entry.id === input.workOrderOperationId) ?? null) : null
    // owr-s5-f4 (FLOOR finish plan row 8; P fplus.js:212 fphoto "Photo: Patch & print"): the Photo button's note says the step's
    // DEPARTMENT by its ONE short name, as the floor's chips say it (../baskets/store stepDepartments); none: "Photo".
    const department = input.tileCode === 'PHOTO' && operation ? ((await stepDepartments(db, workOrder.id, operations, await departmentLooks(db))).get(operation.id)?.shortName ?? null) : null
    return {
      scanSubject,
      stationId,
      bundle,
      operation,
      department,
      acknowledged: scanSubject === 'WORKER' ? await hasAcknowledgedNotice(db, workOrder.siteId, context.actorId) : false,
      stationCode: stationId ? ((await readStations(db, [stationId])).get(stationId)?.code ?? null) : null,
      name: (await workerNames(db, [context.actorId])).get(context.actorId) ?? null,
    }
  })
  if (input.bundleId && !place.bundle) throw new NotFoundError('Bundle not found on this work order.', 'Su questo ordine di lavoro il fascio non c’è.')
  // owr-s5-25 step 1: the basket's chat holds the note only while the site's floor chat is on (else My work, as before).
  const basket = place.bundle && (await floorChatOn(caller)) ? ({ kind: 'Bundle', id: place.bundle.id } as const) : null
  if (input.workOrderOperationId && !place.operation) throw new NotFoundError('Operation not found on this work order.', 'Su questo ordine di lavoro la fase non c’è.')
  const notNamed = subjectRefusal({ scanSubject: place.scanSubject, workerId: context.actorId, acknowledged: place.acknowledged, stationId: place.stationId })
  if (notNamed) refuse(notNamed)
  const author: MessageInput['author'] = place.scanSubject === 'WORKER' ? { kind: 'WORKER', id: context.actorId, name: place.name } : { kind: 'SYSTEM', id: null, name: place.stationCode }
  // owr-s5-24 step 1 (look S5-3 (5); P names "B-0405"): the note's words name the basket by its NAME ("Other (B-0001J2)"), never its
  // card code; the audit keeps the bundle's id. The photo count (../baskets/photo-count.ts) reads notes by the name, and by the code before.
  // owr-s5-f4 (row 8): the Photo button's note says "Photo: ‹department›" (its basket and step stay in its audit row below).
  const bodyText = cleanBody(noteText({ tileCode: input.tileCode, note, bundleCode: place.bundle ? basketNameOfCode(place.bundle.code) : null, operation: place.operation, department: place.department }))
  const deviceTime = input.occurredAt ? parseInstant(input.occurredAt) : null
  // owr-ov-c5 (C64): who may post on a closed thread with a reason (the floor's own right; the note itself asks production.scan).
  const mayReopen = can(actorOf(context), 'floor.work', { companyId: workOrder.companyId, siteId: workOrder.siteId })
  const { result, replayed } = await command(
    asTenantSystem(caller, context),
    { name: 'production.postFloorNote', idempotencyKey: keyOf(context.deviceId, input.clientEventId), input: { workOrderId: workOrder.id, ...input }, ...(deviceTime ? { deviceTime } : {}) },
    async (tools) => {
      const { thread } = await ensureThread(tools, { type: 'WorkOrder', id: workOrder.id }, null)
      // owr-ov-c5 (C64): a thread closed in the office — passed with the reason (before: "the note cannot be posted"), opened again below.
      const closed = thread.status !== 'OPEN'
      if (closed) await passChecks(tools, [threadClosedCheck(mayReopen)], input.override)
      const issues = await attachmentProblems(tools.tx, tools.context, thread, fileIds, 'OFFICE')
      if (issues.length > 0) throw new ValidationError('The note is not valid.', issues, 'La nota non va bene.')
      const reopened = closed && (await tools.tx.thread.updateMany({ where: { id: thread.id, status: 'CLOSED' }, data: { status: 'OPEN', version: { increment: 1 }, updatedAt: tools.now } })).count > 0
      const message = await writeMessage(tools, thread, { direction: 'INTERNAL_NOTE', channel: 'APP', author, bodyText, attachments: fileIds, forFloor: true, basket })
      if (reopened) {
        tools.audit({ action: 'threads.reopenedByFloorNote', recordType: 'Thread', recordId: thread.id, companyId: thread.companyId, siteId: thread.siteId, before: { status: 'CLOSED' }, after: { status: 'OPEN', by: 'FLOOR', workOrderId: workOrder.id, messageId: message.id } })
        tools.emit({ type: 'production.floor_thread_reopened', subject: workOrder.id, companyId: workOrder.companyId, siteId: workOrder.siteId, payload: { workOrderId: workOrder.id, number: workOrder.number, siteId: workOrder.siteId, partyId: workOrder.partyId, threadId: thread.id, messageId: message.id } })
      }
      tools.audit({ action: 'production.postFloorNote', recordType: 'WorkOrder', recordId: workOrder.id, companyId: workOrder.companyId, siteId: workOrder.siteId, after: { messageId: message.id, tileCode: input.tileCode, bundleId: place.bundle?.id ?? null, operationId: place.operation?.id ?? null, files: fileIds.length, deviceId: context.deviceId, stationId: place.stationId, workerId: place.scanSubject === 'WORKER' ? context.actorId : null, /* B-OF-034 */ askId } })
      // ---- B-OF-034: the photos answer the ask (OPEN → ARRIVED, by the floor), unless it closed meanwhile.
      let ask: { id: string; answered: boolean } | null = askId ? { id: askId, answered: false } : null
      if (askId && answerable) {
        await tools.tx.$queryRaw`SELECT id FROM "FileAsk" WHERE id = ${askId}::uuid FOR UPDATE`
        const row = await tools.tx.fileAsk.findUnique({ where: { id: askId }, select: ASK_COLUMNS })
        if (row && row.status === 'OPEN' && isFloorAddressee(row.addressee) && row.workOrderId === workOrder.id) {
          const checkTaskId = await writeCheckTask(tools, row, null)
          const after = await tools.tx.fileAsk.update({ where: { id: row.id }, data: { status: 'ARRIVED', fileIds, answeredAt: tools.now, answeredById: null, checkTaskId, version: row.version + 1, updatedAt: tools.now }, select: ASK_COLUMNS })
          tools.audit({ action: 'files.fileAsk.answer', recordType: 'FileAsk', recordId: row.id, companyId: row.companyId, siteId: row.siteId, before: auditViewOf(row), after: { ...auditViewOf(after), by: 'FLOOR', messageId: message.id, checkTaskId } })
          tools.emit({ type: 'file_ask.arrived', ...eventPlaceOf(row), payload: eventIdsOf(row, 'ARRIVED') })
          ask = { id: row.id, answered: true }
        }
      }
      // ---- end B-OF-034
      return { messageId: message.id, threadId: thread.id, files: fileIds.length, ask }
    },
  )
  // B-OF-034: a note resent from before asks existed answers no ask.
  return { ...result, ask: result.ask ?? null, replayed }
}
