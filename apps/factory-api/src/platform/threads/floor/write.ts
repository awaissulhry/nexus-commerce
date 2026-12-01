import type { FastifyRequest } from 'fastify'
import { NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { parseInstant, toUtcIso } from '@nexus/factory-domain/core/time'
import { noStationRefusal } from '@nexus/factory-domain/production/baskets/signals'
import { CALL_LIMITS, CALL_REFUSALS } from '@nexus/factory-domain/production/calls/rules'
import { NO_FACES_REMINDER } from '@nexus/factory-domain/production/floornotes/rules'
import { subjectRefusal } from '@nexus/factory-domain/production/scans/rules'
import { cleanBody } from '@nexus/factory-domain/threads/rules'
import { command, type CommandCaller } from '../../../core/command'
import type { FloorContext } from '../../../core/context'
import { asTenantSystem } from '../../../modules/production/bundles/codes'
// The floor's refusals (409 refusal/<CODE> + the fix), as the help calls give them.
import { refuse } from '../../../modules/production/calls/access'
import { isOpenCallClash, openOrRaiseCallInCommand } from '../../../modules/production/calls/station'
import { callPlaceOf, siteOf, stationOf, typesOfSite, type SiteRow, type StationRow, type TypeRow } from '../../../modules/production/calls/store'
import { siteUploader } from '../../../modules/production/floornotes/notes'
import { deviceStationOf, readStations, workerNames, type Reader } from '../../../modules/production/scans/store'
import { hasAcknowledgedNotice, scanSubjectFor } from '../../../modules/production/settings/subject'
import type { FileView } from '../../files/contract'
import { completeUpload, requestUpload } from '../../files/files'
import { processFiles } from '../../files/service'
import { attachmentProblems, ensureThread, floorPriceHeld, writeMessage, type MessageInput } from '../threads'
import { CHAT_NOT_FOUND, chatMessagesWhere, chatPlaceOf, ensureFloorRoom, floorChatCaller, type ChatPlace, type RoomRow } from './access'
import { CHAT_ASK_CODE, chatFileKindOf, excerptOf, FLOOR_CHAT_LIMITS, FLOOR_CHAT_REFUSALS, floorChatKeyOf, keyTextOf, type FloorChatKey, type FloorMention } from './rules'
// owr-s5-9: a voice message keeps its length (StoredFile.durationSeconds).
import { keepVoiceLength } from './voice-length'

/**
 * The floor chat's writes (owr-s5-1; design plan.md § 5d row 5, walks 16, 29; prototype core.js chatPost, chat.js chatComposer):
 *
 *   POST /floor/chat/:key/messages                    words (≤ 1000), a quote (a message of THIS chat), photos and voice messages
 *                                                     sent before (files of this chat), the @ role; `clientEventId`: a resent
 *                                                     message is made once (keyed `<device>.<clientEventId>`)
 *   POST /floor/chat/:key/files (+ /:fileId/complete) a photo (image/…) or a voice message (audio/…, ≤ 2 minutes) of this chat, the
 *                                                     floor's file path (the help calls' and floor notes' pattern): announced, PUT,
 *                                                     confirmed; shared OFFICE + FLOOR at the site; a photo's answer carries "Keep
 *                                                     faces out of the picture." owr-s5-9: a voice message keeps its length (the
 *                                                     device's `durationSeconds`, whole seconds: ./voice-length.ts)
 *
 * Where it goes: "Floor · everybody" → the site's room's thread (FloorRoom; the room is made here when the office has not made it);
 * a basket → its WORK ORDER's thread, an office note for the floor (forFloor) about the basket (Message.aboutKind 'Bundle'), so the
 * office reads it in the order's chat as "For the floor · B-…" (S1, the floor notes' read) and the customer never.
 * Who writes it: the floor notes' rule — the worker where the site names workers (once they acknowledged the notice), else the
 * station (its code, never a person); a message is never a person's id on the floor's read.
 * The @ (Message.floorMention): on a basket's chat it ALSO sends today's ask in the SAME command — a help call of CHAT_ASK_CODE at
 * the station of the device's department pick (calls/station raiseCallInCommand: one path; the answer comes back as today's call
 * answer); the station's open call of that code answers it (`ask.existing`), never a second. On "Floor · everybody" it is the chip
 * only: no basket, so no call (the designer's desk and the leader's home list only a basket's or a work order's ask).
 * The floor role writes neither threads nor files: after these checks the writes go through as the tenant's system caller (the
 * floor notes' pattern). Words that look like a price are refused (refusal/FLOOR_PRICE): the floor never reads a price.
 */

const keyOf = (deviceId: string, clientEventId: string) => `${deviceId}.${clientEventId}`

export interface PostInput {
  readonly clientEventId: string
  readonly text?: string | undefined
  readonly replyToMessageId?: string | undefined
  readonly fileIds?: readonly string[] | undefined
  readonly mention?: FloorMention | undefined
  readonly occurredAt?: string | undefined
}

export interface PostAnswer {
  readonly key: string
  readonly messageId: string
  readonly at: string
  /** The ask the @ sent on a basket's chat (`existing`: the station's open call of that code); null: no @, or "everybody". */
  readonly ask: { readonly callId: string; readonly existing: boolean } | null
  readonly replayed: boolean
}

interface AskPlace {
  readonly site: SiteRow
  readonly station: StationRow
  readonly type: TypeRow
  readonly deviceStationId: string | null
  readonly note: string | null
}

/** Where an @ sends its ask: the station of the device's department pick, the site's active type of the role's code. */
async function askPlaceOf(caller: CommandCaller, context: FloorContext, mention: FloorMention, text: string): Promise<AskPlace> {
  const place = await caller.withClient((db: Reader) => callPlaceOf(db, context))
  if (!place.stationId) refuse(noStationRefusal(place, CALL_REFUSALS.NO_STATION))
  const found = await caller.withClient(async (db: Reader) => ({ site: await siteOf(db, context.siteId), station: await stationOf(db, place.stationId!), types: await typesOfSite(db, context.siteId, { active: true }) }))
  if (!found.site) throw new NotFoundError('Site not found.')
  if (!found.station || found.station.siteId !== context.siteId || found.station.status !== 'ACTIVE') throw new NotFoundError('Station not found at this site.')
  const type = found.types.find((entry) => entry.code === CHAT_ASK_CODE[mention])
  if (!type) refuse(FLOOR_CHAT_REFUSALS.NO_ASK_TILE)
  return { site: found.site, station: found.station, type: type!, deviceStationId: place.deviceStationId, note: text ? excerptOf(text, CALL_LIMITS.note) : null }
}

/** Who writes from this device (the floor notes' rule), or the refusal of a site that names workers before the notice is read. */
async function authorOf(caller: CommandCaller, context: FloorContext): Promise<MessageInput['author']> {
  const who = await caller.withClient(async (db: Reader) => {
    const scanSubject = await scanSubjectFor(db, context.siteId)
    const stationId = await deviceStationOf(db, context.deviceId)
    return {
      scanSubject,
      stationId,
      acknowledged: scanSubject === 'WORKER' ? await hasAcknowledgedNotice(db, context.siteId, context.actorId) : false,
      stationCode: stationId ? ((await readStations(db, [stationId])).get(stationId)?.code ?? null) : null,
      name: (await workerNames(db, [context.actorId])).get(context.actorId) ?? null,
    }
  })
  const notNamed = subjectRefusal({ scanSubject: who.scanSubject, workerId: context.actorId, acknowledged: who.acknowledged, stationId: who.stationId })
  if (notNamed) refuse(notNamed)
  return who.scanSubject === 'WORKER' ? { kind: 'WORKER', id: context.actorId, name: who.name } : { kind: 'SYSTEM', id: null, name: who.stationCode }
}

/** The chat's key and place, after the gate (an unknown key reads as an unknown chat). */
async function placeOfKey(caller: CommandCaller, rawKey: string): Promise<{ readonly context: FloorContext; readonly key: FloorChatKey; readonly place: ChatPlace }> {
  const context = await floorChatCaller(caller)
  const key = floorChatKeyOf(rawKey)
  if (!key) throw new NotFoundError(CHAT_NOT_FOUND)
  return { context, key, place: await chatPlaceOf(caller, context, key) }
}

/** The site's room for a write: made by the tenant's system caller when the office has not made it yet (never by the floor role). */
async function roomForWriting(caller: CommandCaller, context: FloorContext, place: Extract<ChatPlace, { room: RoomRow | null }>): Promise<RoomRow> {
  if (place.room) return place.room
  const site = await caller.withClient((db: Reader) => siteOf(db, context.siteId))
  if (!site) throw new NotFoundError('Site not found.')
  const { result } = await command(asTenantSystem(caller, context), { name: 'threads.openFloorRoom', idempotencyKey: keyOf(context.deviceId, `floor-room.${context.siteId}`), input: { siteId: context.siteId } }, async (tools) => ensureFloorRoom(tools, { companyId: site.companyId, siteId: site.id }, null))
  return result
}

/** POST /floor/chat/:key/messages. */
export async function postFloorChat(caller: CommandCaller, rawKey: string, input: PostInput): Promise<PostAnswer> {
  const { context, key, place } = await placeOfKey(caller, rawKey)
  const text = cleanBody(input.text ?? '')
  const fileIds = [...new Set(input.fileIds ?? [])]
  if (!text && fileIds.length === 0) refuse(FLOOR_CHAT_REFUSALS.EMPTY)
  if (text) {
    const held = floorPriceHeld(text)
    if (held) throw held
  }
  const author = await authorOf(caller, context)
  const mention = input.mention ?? null
  const basket = 'basket' in place ? place.basket : null
  const ask = basket && mention ? await askPlaceOf(caller, context, mention, text) : null
  const room = 'room' in place ? await roomForWriting(caller, context, place) : null
  const deviceTime = input.occurredAt ? parseInstant(input.occurredAt) : null

  const send = () =>
    command(
      asTenantSystem(caller, context),
      { name: 'threads.postFloorChat', idempotencyKey: keyOf(context.deviceId, input.clientEventId), input: { key: keyTextOf(key), ...input }, ...(deviceTime ? { deviceTime } : {}) },
      async (tools) => {
        const { thread } = room ? await ensureThread(tools, { type: 'FloorRoom', id: room.id }, null) : await ensureThread(tools, { type: 'WorkOrder', id: basket!.workOrderId }, null)
        if (thread.status !== 'OPEN') refuse(FLOOR_CHAT_REFUSALS.CHAT_CLOSED)
        if (fileIds.length > 0) {
          // A photo or a voice message of this chat (its record's), shared with the floor; then the thread's own file rules.
          const ours = await tools.tx.storedFile.count({ where: { id: { in: fileIds }, recordType: thread.recordType, recordId: thread.recordId, kind: { in: ['PHOTO', 'AUDIO'] }, visibility: { has: 'FLOOR' } } })
          if (ours !== fileIds.length) refuse(FLOOR_CHAT_REFUSALS.FILE_NOT_HERE)
          const issues = await attachmentProblems(tools.tx, tools.context, thread, fileIds, 'OFFICE')
          if (issues.length > 0) throw new ValidationError('The message is not valid.', issues)
        }
        if (input.replyToMessageId) {
          const quoted = isUuid(input.replyToMessageId) ? await tools.tx.message.count({ where: { AND: [chatMessagesWhere(place, thread.id), { id: input.replyToMessageId }] } }) : 0
          if (quoted === 0) refuse(FLOOR_CHAT_REFUSALS.NOT_THIS_CHAT)
        }
        const message = await writeMessage(tools, thread, {
          direction: 'INTERNAL_NOTE',
          channel: 'APP',
          author,
          bodyText: text,
          attachments: fileIds,
          forFloor: basket !== null,
          basket: basket ? { kind: 'Bundle', id: basket.id } : null,
          floorMention: mention,
          replyToMessageId: input.replyToMessageId ?? null,
        })
        const call =
          basket && ask
            ? await openOrRaiseCallInCommand(tools, { context, site: ask.site, station: ask.station, type: ask.type, deviceStationId: ask.deviceStationId, body: { clientEventId: input.clientEventId, workOrderId: basket.workOrderId, bundleId: basket.id, ...(ask.note ? { note: ask.note } : {}) }, occurredAt: null })
            : null
        tools.audit({
          action: 'threads.postFloorChat',
          recordType: thread.recordType,
          recordId: thread.recordId,
          companyId: thread.companyId,
          siteId: thread.siteId,
          after: { messageId: message.id, key: keyTextOf(key), files: fileIds.length, mention, askCallId: call?.callId ?? null, askExisting: call?.existing ?? null, deviceId: context.deviceId, workerId: author.kind === 'WORKER' ? context.actorId : null },
        })
        return { key: keyTextOf(key), messageId: message.id, at: toUtcIso(tools.now), ask: call }
      },
    )
  try {
    const { result, replayed } = await send()
    return { ...result, replayed }
  } catch (error) {
    // Two asks of the same code at one station at the same moment: the other one's call stands; this message answers with it.
    if (!isOpenCallClash(error)) throw error
    const { result, replayed } = await send()
    return { ...result, replayed }
  }
}

// ---- photo and voice --------------------------------------------------------------------------------------------------------------

export interface ChatFileBody {
  readonly originalName: string
  readonly contentType: string
  readonly sizeBytes: number
  readonly sha256: string
  /** A voice message's length, by the device: checked here (≤ 2 minutes) and, owr-s5-9, kept in whole seconds on its file. */
  readonly durationSeconds?: number | undefined
}

/** The record a chat's files belong to: the room (made when missing) or the basket's work order. */
async function fileRecordOf(caller: CommandCaller, context: FloorContext, place: ChatPlace): Promise<{ readonly recordType: 'FloorRoom' | 'WorkOrder'; readonly recordId: string; readonly companyId: string; readonly siteId: string }> {
  if ('room' in place) {
    const room = await roomForWriting(caller, context, place)
    return { recordType: 'FloorRoom', recordId: room.id, companyId: room.companyId, siteId: room.siteId }
  }
  return { recordType: 'WorkOrder', recordId: place.basket.workOrderId, companyId: place.basket.companyId, siteId: place.basket.siteId }
}

/**
 * owr-s5-21: the floor chat's file answers (announce, complete) as a floor device may read them. The upload runs through the site's
 * SYSTEM uploader (floornotes siteUploader), so the files platform answers with the OFFICE's columns: a floor device gets none of the
 * columns the floor role may not read (files.ts SELECT_FOR.floor leaves out partyId, legalHold, scanEngine, scanFinding, seriesId,
 * sourceFileId) and no price-named key (the `priced` lock flag: a floor chat file is the floor's own upload, never priced) — the floor
 * chat's walls: no price key and no person id in any answer (floor-chat.pg). All of them are optional in fileView: the contract holds.
 */
const NOT_FOR_THE_FLOOR: readonly string[] = ['partyId', 'legalHold', 'scanEngine', 'scanFinding', 'seriesId', 'sourceFileId', 'priced']
const asFloorFile = (file: FileView): FileView => Object.fromEntries(Object.entries(file).filter(([key]) => !NOT_FOR_THE_FLOOR.includes(key))) as FileView

/** POST /floor/chat/:key/files: a photo or a voice message of this chat announced, then the presigned PUT. */
export async function announceChatFile(request: FastifyRequest, rawKey: string, body: ChatFileBody, idempotencyKey?: string) {
  const { context, place } = await placeOfKey(request, rawKey)
  const kind = chatFileKindOf(body.contentType)
  if (!kind) refuse(FLOOR_CHAT_REFUSALS.NOT_A_CHAT_FILE)
  if (kind === 'AUDIO' && body.durationSeconds === undefined) {
    throw new ValidationError("Say the voice message's length.", [{ path: 'body/durationSeconds', message: `Say the voice message's length: at most ${FLOOR_CHAT_LIMITS.voiceSeconds} seconds.` }])
  }
  if (kind === 'AUDIO' && body.durationSeconds! > FLOOR_CHAT_LIMITS.voiceSeconds) {
    const refusal = FLOOR_CHAT_REFUSALS.VOICE_TOO_LONG
    throw new ValidationError(refusal.message, [{ path: `refusal/${refusal.code}`, message: refusal.message }, { path: 'fix', message: refusal.fix }])
  }
  const record = await fileRecordOf(request, context, place)
  const uploader = siteUploader(request, context.tenantId, record)
  const answer = await requestUpload(
    processFiles(),
    uploader,
    { companyId: record.companyId, recordType: record.recordType, recordId: record.recordId, kind: kind!, originalName: body.originalName, contentType: body.contentType, sizeBytes: body.sizeBytes, sha256: body.sha256, visibility: ['OFFICE', 'FLOOR'], floorSiteId: record.siteId },
    idempotencyKey,
  )
  // owr-s5-9 (design chat.js:90 "Voice · 0:06"): a voice message keeps its length; a photo never takes one.
  if (kind === 'AUDIO') await keepVoiceLength(uploader, answer.file, body.durationSeconds, idempotencyKey)
  return { ...answer, file: asFloorFile(answer.file), reminder: kind === 'PHOTO' ? NO_FACES_REMINDER : null }
}

/** POST /floor/chat/:key/files/:fileId/complete: the announced file of this chat, confirmed. */
export async function completeChatFile(request: FastifyRequest, rawKey: string, fileId: string, idempotencyKey?: string) {
  const { context, place } = await placeOfKey(request, rawKey)
  const record = await fileRecordOf(request, context, place)
  const uploader = siteUploader(request, context.tenantId, record)
  // owr-f1-wall: only a file shared with the floor, as the post and the read take (a floor upload is born OFFICE + FLOOR). An office-only
  // file of the same chat — available or still pending — is the same "File not found." as an unknown id: never named, never confirmed.
  const file = isUuid(fileId) ? await uploader.withClient((client) => client.storedFile.findFirst({ where: { id: fileId, recordType: record.recordType, recordId: record.recordId, kind: { in: ['PHOTO', 'AUDIO'] }, visibility: { has: 'FLOOR' } }, select: { id: true } })) : null
  if (!file) throw new NotFoundError('File not found.')
  return { file: asFloorFile(await completeUpload(processFiles(), uploader, fileId, idempotencyKey)) }
}
