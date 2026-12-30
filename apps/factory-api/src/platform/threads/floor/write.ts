import type { OkWord } from '@nexus/factory-domain/threads/chat/oks'
import { oksOf, type OksView } from '../chat/ok-reads'
import { OK_ROW, sayInCommand } from '../chat/oks'
import type { FastifyRequest } from 'fastify'
import { inWords, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { parseInstant, toUtcIso } from '@nexus/factory-domain/core/time'
import { CALL_LIMITS } from '@nexus/factory-domain/production/calls/rules'
import { NO_FACES_REMINDER } from '@nexus/factory-domain/production/floornotes/rules'
import { subjectRefusal } from '@nexus/factory-domain/production/scans/rules'
import { eventFor } from '@nexus/factory-domain/events/define'
import { events as threadEvents } from '@nexus/factory-domain/threads/events'
import { cleanBody } from '@nexus/factory-domain/threads/rules'
import { command, type CommandCaller } from '../../../core/command'
import type { FloorContext } from '../../../core/context'
import { asTenantSystem } from '../../../modules/production/bundles/codes'
// The floor's refusals (409 refusal/<CODE> + the fix), as the help calls give them.
import { refuse } from '../../../modules/production/calls/access'
import { isOpenCallClash, knownPlaceOf, openOrRaiseCallInCommand } from '../../../modules/production/calls/station'
import { siteOf, stationOf, typesOfSite, type SiteRow, type StationRow, type TypeRow } from '../../../modules/production/calls/store'
import { routedStationOf } from '../../../modules/production/calls/routed-station' // owr-s5-ov-c1 (C51)
import { standsAt, whereaboutsOf } from '../../../modules/production/calls/whereabouts'
import { siteUploader } from '../../../modules/production/floornotes/notes'
import { deviceStationOf, readStations, workerNames, type Reader } from '../../../modules/production/scans/store'
import { hasAcknowledgedNotice, scanSubjectFor } from '../../../modules/production/settings/subject'
import { asFloorFile } from '../../files/floor-view' // owr-f1-wall2: the one floor view of a file
import { completeUpload, requestUpload } from '../../files/files'
import { LIVE_FILE_STATUS } from '../../files/live' // s3-files (N11)
import type { FileAudience } from '../../files/rules'
import { processFiles } from '../../files/service'
import { attachmentProblems, ensureThread, floorPriceHeld, writeMessage, type MessageInput } from '../threads'
import { CHAT_NOT_FOUND, chatMessagesWhere, chatPlaceOf, ensureFloorRoom, floorChatCaller, threadOfPlace, type ChatPlace, type RoomRow } from './access'
import { CHAT_ASK_CODE, chatFileKindOf, excerptOf, FLOOR_CHAT_LIMITS, FLOOR_CHAT_REFUSALS, floorChatKeyOf, keyTextOf, type FloorChatKey, type FloorMention } from './rules'
// Session 5 (Owner round 2026-12-17, N24): a team's room, Update / Question, papers.
import { ensureTeamRoom, type FloorTeam, type TeamRoomRow } from './access'
import { CHAT_FILE_KINDS, keptFileName } from './rules'
import type { FloorKind } from '@nexus/factory-domain/threads/chat/floor-chat'
import { floorPaperWaits, floorUploadAudiences } from '@nexus/factory-domain/threads/chat/floor-bridge'
// owr-s5-9: a voice message keeps its length (StoredFile.durationSeconds).
import { keepVoiceLength } from './voice-length'
// Session 5 (Owner round 2026-12-17, N23): the brand wall on a floor person's post in a chat with the brand.
import { otherCustomers } from '../../email-out/mis-send/check'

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
 *                                                     device's `durationSeconds`, whole seconds: ./voice-length.ts). Session 5 N23: in a
 *                                                     chat with the brand a photo and a voice message also go to the brand, at once; a
 *                                                     paper waits for the office (OFFICE + FLOOR until the office shares it)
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
 * Session 5 N23 (Owner round 2026-12-17, Q1 = A) — a chat with the brand the office opened with the floor (`bridge:<groupId>`, only for
 * a worker the office put in it: access.floorBridgeOf): the post goes out AT ONCE to the brand — on the group's thread, a SHARED message
 * (OUTBOUND · PARTNER · APP), written by the worker (authorKind WORKER, authorId the worker) under the name the office gave them for the
 * brand (ChatFloorMember.shownName: never their own name). Refused: words that look like a price (as every floor post), words naming
 * ANOTHER customer of the floor's company (refusal/NAMES_OTHER_CUSTOMER: the brand wall — the floor hears every brand's name; the
 * office's mis-send check email-out/mis-send/check otherCustomers, as replies.ts), the @ (refusal/NO_MENTION_HERE: no floor role here),
 * a closed chat (CHAT_CLOSED: the office closes it at PUT /threads/ChatGroup/:id/status), a member taken out or a group deleted
 * meanwhile (404). Its photos and voice messages are files of the GROUP, shared OFFICE + FLOOR (the device's site) + the brand (PARTNER,
 * the group's party).
 * Session 5 N24 (Owner round 2026-12-17, "a full chat for the team leader"):
 *   a team room   `team:<teamId>` (only for a worker in that team today: access.floorTeamOf) — the post is an office note on the team room's
 *                 thread (INTERNAL_NOTE · APP), as "Floor · everybody"; the room is made in the SAME command the first time (ensureTeamRoom:
 *                 the tenant's system, no person); the @ is refused there (refusal/NO_MENTION_TEAM: the team reads it already; the
 *                 database's Message_floor_mention takes none)
 *   Update / Question  `floorKind` UPDATE or QUESTION on any floor chat post (Message.floorKind; never changed after: the message is
 *                 append-only); a QUESTION waits in the office's list until an office person writes in that chat (waiting-list.ts)
 *   papers        a PDF, a Word or Excel paper, a CSV or a text (an ATTACHMENT file of the chat's record, shared OFFICE + FLOOR at the
 *                 site, never priced) goes with a post as a photo does; no "keep faces out" reminder for a paper
 */

const keyOf = (deviceId: string, clientEventId: string) => `${deviceId}.${clientEventId}`

export interface PostInput {
  readonly clientEventId: string
  readonly text?: string | undefined
  readonly replyToMessageId?: string | undefined
  readonly fileIds?: readonly string[] | undefined
  readonly mention?: FloorMention | undefined
  readonly occurredAt?: string | undefined
  /** Session 5 N24: what the post is (Update · Question); none: a plain message. */
  readonly floorKind?: FloorKind | undefined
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
  /** Its sender stands at no station: the place their phone knew (null: none). Null: they stand at `station`. */
  readonly elsewhere: { readonly place: string | null } | null
  readonly note: string | null
}

/**
 * Where an @ sends its ask: the tablet's station (or the one picked by hand on a phone), the site's active type of the role's code. owr-s5-ov-c1
 * (BLOCKS.md C51): no station of the sender → the site's team leaders' (calls/routed-station routedStationOf, by the basket's own team).
 */
async function askPlaceOf(caller: CommandCaller, context: FloorContext, mention: FloorMention, text: string, bundleId: string): Promise<AskPlace> {
  const place = await whereaboutsOf(caller, context)
  const stationId = standsAt(place) ?? (await routedStationOf(caller, context, { bundleId }))
  const found = await caller.withClient(async (db: Reader) => ({ site: await siteOf(db, context.siteId), station: await stationOf(db, stationId), types: await typesOfSite(db, context.siteId, { active: true }) }))
  if (!found.site) throw new NotFoundError('Site not found.')
  if (!found.station || found.station.siteId !== context.siteId || found.station.status !== 'ACTIVE') throw new NotFoundError('Station not found at this site.')
  const type = found.types.find((entry) => entry.code === CHAT_ASK_CODE[mention])
  if (!type) refuse(FLOOR_CHAT_REFUSALS.NO_ASK_TILE)
  return { site: found.site, station: found.station, type: type!, deviceStationId: place.deviceStationId, elsewhere: place.stationId ? null : { place: await knownPlaceOf(caller, found.station.companyId, place) }, note: text ? excerptOf(text, CALL_LIMITS.note) : null }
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

/**
 * Session 5 N24: a team's room for a file (it must stand before the upload names it): made by the tenant's system caller when nobody
 * wrote there yet (never by the floor role). A post makes it inside its own command.
 */
async function teamRoomForWriting(caller: CommandCaller, context: FloorContext, team: FloorTeam): Promise<TeamRoomRow> {
  if (team.roomId) return { id: team.roomId, companyId: team.companyId, siteId: team.siteId, teamId: team.id }
  const { result } = await command(asTenantSystem(caller, context), { name: 'threads.openTeamRoom', idempotencyKey: keyOf(context.deviceId, `team-room.${team.id}`), input: { teamId: team.id } }, async (tools) => ensureTeamRoom(tools, team, null))
  return result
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
  const bridge = 'bridge' in place ? place.bridge : null // session 5 N23
  const team = 'team' in place ? place.team : null // session 5 N24
  const mention = input.mention ?? null
  if (bridge && mention) refuse(FLOOR_CHAT_REFUSALS.NO_MENTION_HERE)
  if (team && mention) refuse(FLOOR_CHAT_REFUSALS.NO_MENTION_TEAM) // session 5 N24
  const floorKind = input.floorKind ?? null // session 5 N24
  // Session 5 N23: in a chat with the brand the worker writes under the name the office gave them (never their own; no station).
  const author: MessageInput['author'] = bridge ? { kind: 'WORKER', id: context.actorId, name: bridge.shownName } : await authorOf(caller, context)
  const basket = 'basket' in place ? place.basket : null
  const ask = basket && mention ? await askPlaceOf(caller, context, mention, text, basket.id) : null
  const room = 'room' in place ? await roomForWriting(caller, context, place) : null
  const deviceTime = input.occurredAt ? parseInstant(input.occurredAt) : null

  const send = () =>
    command(
      asTenantSystem(caller, context),
      { name: 'threads.postFloorChat', idempotencyKey: keyOf(context.deviceId, input.clientEventId), input: { key: keyTextOf(key), ...input }, ...(deviceTime ? { deviceTime } : {}) },
      async (tools) => {
        const { thread } = room
          ? await ensureThread(tools, { type: 'FloorRoom', id: room.id }, null)
          : bridge
            ? await ensureThread(tools, { type: 'ChatGroup', id: bridge.groupId }, null) // session 5 N23
            : team
              ? await ensureThread(tools, { type: 'TeamRoom', id: (await ensureTeamRoom(tools, team, null)).id }, null) // session 5 N24: the room made here the first time
              : await ensureThread(tools, { type: 'WorkOrder', id: basket!.workOrderId }, null)
        if (bridge) {
          // Session 5 N23: still in it (the office may have taken them out, or deleted the chat, since the check), in this transaction.
          const member = await tools.tx.chatFloorMember.findFirst({ where: { id: bridge.memberId, endedAt: null }, select: { id: true } })
          const group = await tools.tx.chatGroup.findUnique({ where: { id: bridge.groupId }, select: { deletedAt: true } })
          if (!member || !group || group.deletedAt !== null) throw new NotFoundError(CHAT_NOT_FOUND)
        }
        if (thread.status !== 'OPEN') refuse(FLOOR_CHAT_REFUSALS.CHAT_CLOSED)
        // Session 5 N23 (the brand wall): a post that names another customer of the floor's company is never sent to this one.
        if (bridge && text && (await otherCustomers(tools.tx, text, bridge.partyId, bridge.companyId)).length > 0) refuse(FLOOR_CHAT_REFUSALS.NAMES_OTHER_CUSTOMER)
        const waiting = new Set<string>()
        if (fileIds.length > 0) {
          // A photo, a voice message or (session 5 N24) a paper of this chat (its record's), shared with the floor and never priced (a
          // priced file never has the FLOOR mark: files pricedFileProblem; asked again here); then the thread's own file rules.
          const ours = await tools.tx.storedFile.findMany({ where: { id: { in: fileIds }, recordType: thread.recordType, recordId: thread.recordId, status: LIVE_FILE_STATUS, kind: { in: [...CHAT_FILE_KINDS] }, visibility: { has: 'FLOOR' }, priced: false }, select: { id: true, recordType: true, kind: true, visibility: true } })
          if (ours.length !== fileIds.length) refuse(FLOOR_CHAT_REFUSALS.FILE_NOT_HERE)
          // Session 5 N23: in a chat with the brand a photo and a voice message go out with the message (shared with the group's party: the
          // shared message's own file rules); a paper rides on it for the office only (no PARTNER mark: the brand is given nothing of it)
          // until the office shares it — it can show another brand's goods.
          for (const file of ours) if (bridge && floorPaperWaits(file)) waiting.add(file.id)
          const issues = [
            ...(await attachmentProblems(tools.tx, tools.context, thread, fileIds.filter((fileId) => !waiting.has(fileId)), bridge ? 'PARTNER' : 'OFFICE')),
            ...(await attachmentProblems(tools.tx, tools.context, thread, [...waiting], 'OFFICE')),
          ]
          if (issues.length > 0) throw new ValidationError('The message is not valid.', issues, 'Il messaggio non va bene.')
        }
        if (input.replyToMessageId) {
          const quoted = isUuid(input.replyToMessageId) ? await tools.tx.message.count({ where: { AND: [chatMessagesWhere(place, thread.id), { id: input.replyToMessageId }] } }) : 0
          if (quoted === 0) refuse(FLOOR_CHAT_REFUSALS.NOT_THIS_CHAT)
        }
        const message = bridge
          ? // Session 5 N23: a shared message, out at once (the brand's portal and bell; the office's followers).
            await writeMessage(tools, thread, { direction: 'OUTBOUND', channel: 'APP', author, bodyText: text, attachments: fileIds, replyToMessageId: input.replyToMessageId ?? null, floorKind })
          : await writeMessage(tools, thread, {
              direction: 'INTERNAL_NOTE',
              channel: 'APP',
              author,
              bodyText: text,
              attachments: fileIds,
              forFloor: basket !== null,
              basket: basket ? { kind: 'Bundle', id: basket.id } : null,
              floorMention: mention,
              replyToMessageId: input.replyToMessageId ?? null,
              floorKind, // session 5 N24
            })
        const call =
          basket && ask
            ? await openOrRaiseCallInCommand(tools, { context, site: ask.site, station: ask.station, type: ask.type, deviceStationId: ask.deviceStationId, ...(ask.elsewhere ? { elsewhere: ask.elsewhere } : {}), body: { clientEventId: input.clientEventId, workOrderId: basket.workOrderId, bundleId: basket.id, ...(ask.note ? { note: ask.note } : {}) }, occurredAt: null })
            : null
        tools.audit({
          action: 'threads.postFloorChat',
          recordType: thread.recordType,
          recordId: thread.recordId,
          companyId: thread.companyId,
          siteId: thread.siteId,
          after: { messageId: message.id, key: keyTextOf(key), files: fileIds.length, mention, floorKind, askCallId: call?.callId ?? null, askExisting: call?.existing ?? null, deviceId: context.deviceId, workerId: author.kind === 'WORKER' ? context.actorId : null, ...(bridge ? { memberId: bridge.memberId, papersWaiting: waiting.size } : {}) },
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

// ---- a worker's own message, deleted for everyone ---------------------------------------------------------------------------------------

const messageDeleted = threadEvents.find((event) => event.type === 'thread.message_deleted')!

/**
 * POST /floor/chat/:key/messages/:messageId/delete: the message this worker wrote in this chat, taken away for everyone: the line "deleted" stays, and the
 * Owner still reads the words. Only one written under their own name (where the site keeps its workers' names back, a message has no writer to ask: 404,
 * as somebody else's). A second press answers the same and writes nothing.
 */
export async function deleteFloorMessage(caller: CommandCaller, rawKey: string, messageId: string, idempotencyKey?: string): Promise<{ messageId: string }> {
  const { context, place } = await placeOfKey(caller, rawKey)
  await command(asTenantSystem(caller, context), { name: 'threads.messageDeleted', ...(idempotencyKey ? { idempotencyKey: keyOf(context.deviceId, idempotencyKey) } : {}), input: { messageId, for: 'EVERYONE' } }, async (tools) => {
    const thread = await threadOfPlace(tools.tx, place)
    const row = thread && isUuid(messageId) ? await tools.tx.message.findFirst({ where: { AND: [chatMessagesWhere(place, thread.id), { id: messageId, authorKind: 'WORKER', authorId: context.actorId }] }, select: { id: true, threadId: true, audience: true, partyId: true, thread: { select: { recordType: true, recordId: true, companyId: true, siteId: true, partyId: true } } } }) : null
    if (!row) throw new NotFoundError(CHAT_NOT_FOUND)
    const already = await tools.tx.messageErasure.findFirst({ where: { messageId: row.id }, select: { id: true } })
    if (!already) await tools.tx.messageErasure.create({ data: { id: newId(), threadId: row.threadId, messageId: row.id, partyId: row.audience === 'PARTNER' ? row.partyId : null, byWorkerId: context.actorId, at: tools.now }, select: { id: true } })
    tools.audit({ recordType: 'Message', recordId: row.id, companyId: row.thread.companyId, siteId: row.thread.siteId, after: { for: 'EVERYONE', threadId: row.threadId, whose: { kind: 'WORKER' }, workerId: context.actorId, deviceId: context.deviceId, ...(already ? { already: true } : {}) } })
    if (!already) tools.emit(eventFor(messageDeleted, { subject: row.thread.recordId, companyId: row.thread.companyId, siteId: row.thread.siteId, payload: { threadId: row.threadId, messageId: row.id, recordType: row.thread.recordType, recordId: row.thread.recordId, partyId: row.thread.partyId } }))
    return { deleted: true }
  })
  return { messageId }
}

/** POST /floor/chat/:key/messages/:messageId/ok: "OK", "Later", or taken back, under a message of this chat. */
export async function okFloorMessage(caller: CommandCaller, rawKey: string, messageId: string, word: OkWord | null, idempotencyKey?: string): Promise<{ messageId: string; oks: OksView }> {
  const { context, place } = await placeOfKey(caller, rawKey)
  const { result } = await command(asTenantSystem(caller, context), { name: 'threads.messageOk', ...(idempotencyKey ? { idempotencyKey: keyOf(context.deviceId, idempotencyKey) } : {}), input: { messageId, word, workerId: context.actorId } }, async (tools) => {
    const thread = await threadOfPlace(tools.tx, place)
    const row = thread && isUuid(messageId) ? await tools.tx.message.findFirst({ where: { AND: [chatMessagesWhere(place, thread.id), { id: messageId }] }, select: OK_ROW }) : null
    if (!row) throw new NotFoundError(CHAT_NOT_FOUND)
    await sayInCommand(tools, row, { kind: 'WORKER', id: context.actorId, partyId: null }, word)
    return { oks: (await oksOf(tools.tx, [row.id], { id: context.actorId, names: null })).get(row.id) ?? { ok: 0, later: 0, mine: null } }
  })
  return { messageId, oks: result.oks }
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

/**
 * The record a chat's files belong to: the room (made when missing) or the basket's work order; session 5 N23: a chat with the brand's
 * GROUP, its files of the floor's company at the device's site, a photo and a voice message shared with the group's party (`partyId`);
 * session 5 N24: a team's room (made when missing).
 */
async function fileRecordOf(caller: CommandCaller, context: FloorContext, place: ChatPlace): Promise<{ readonly recordType: 'FloorRoom' | 'WorkOrder' | 'ChatGroup' | 'TeamRoom'; readonly recordId: string; readonly companyId: string; readonly siteId: string; readonly partyId?: string }> {
  if ('bridge' in place) return { recordType: 'ChatGroup', recordId: place.bridge.groupId, companyId: place.bridge.companyId, siteId: context.siteId, partyId: place.bridge.partyId }
  if ('team' in place) {
    const room = await teamRoomForWriting(caller, context, place.team)
    return { recordType: 'TeamRoom', recordId: room.id, companyId: room.companyId, siteId: room.siteId }
  }
  if ('room' in place) {
    const room = await roomForWriting(caller, context, place)
    return { recordType: 'FloorRoom', recordId: room.id, companyId: room.companyId, siteId: room.siteId }
  }
  return { recordType: 'WorkOrder', recordId: place.basket.workOrderId, companyId: place.basket.companyId, siteId: place.basket.siteId }
}

// owr-s5-21: the floor chat's file answers (announce, complete) as a floor device may read them — asFloorFile, moved to
// platform/files/floor-view.ts (owr-f1-wall2: one helper for every floor upload route).

/** POST /floor/chat/:key/files: a photo, a voice message or (session 5 N24) a paper of this chat announced, then the presigned PUT. */
export async function announceChatFile(request: FastifyRequest, rawKey: string, body: ChatFileBody, idempotencyKey?: string) {
  const { context, place } = await placeOfKey(request, rawKey)
  const kind = chatFileKindOf(body.contentType)
  if (!kind) refuse(FLOOR_CHAT_REFUSALS.NOT_A_CHAT_FILE)
  if (kind === 'AUDIO' && body.durationSeconds === undefined) {
    throw new ValidationError("Say the voice message's length.", [{ path: 'body/durationSeconds', ...inWords(`Say the voice message's length: at most ${FLOOR_CHAT_LIMITS.voiceSeconds} seconds.`, `Il messaggio vocale dura al massimo ${FLOOR_CHAT_LIMITS.voiceSeconds} secondi.`) }], 'Manca la durata del messaggio vocale: registralo di nuovo.')
  }
  if (kind === 'AUDIO' && body.durationSeconds! > FLOOR_CHAT_LIMITS.voiceSeconds) {
    const refusal = FLOOR_CHAT_REFUSALS.VOICE_TOO_LONG
    throw new ValidationError(refusal.message, [{ path: `refusal/${refusal.code}`, message: refusal.message }, { path: 'fix', message: refusal.fix }])
  }
  const record = await fileRecordOf(request, context, place)
  const uploader = siteUploader(request, context.tenantId, record)
  // Session 5 N23: a photo and a voice message of a chat with the brand are the brand's to see too (its group's party), at once; a paper
  // is born OFFICE + FLOOR and waits for the office (factory-domain threads/chat/floor-bridge floorUploadAudiences: the brand wall).
  const audiences: readonly FileAudience[] = record.partyId ? floorUploadAudiences(kind!) : ['OFFICE', 'FLOOR']
  const toBrand = audiences.includes('PARTNER')
  const answer = await requestUpload(
    processFiles(),
    uploader,
    { companyId: record.companyId, recordType: record.recordType, recordId: record.recordId, kind: kind!, originalName: keptFileName({ kind: kind!, contentType: body.contentType, originalName: body.originalName }, Boolean(record.partyId)), contentType: body.contentType, sizeBytes: body.sizeBytes, sha256: body.sha256, visibility: [...audiences], floorSiteId: record.siteId, ...(toBrand ? { partyId: record.partyId } : {}) },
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
  // Session 5 N24: a paper (ATTACHMENT) of the chat too.
  const file = isUuid(fileId) ? await uploader.withClient((client) => client.storedFile.findFirst({ where: { id: fileId, recordType: record.recordType, recordId: record.recordId, status: LIVE_FILE_STATUS, kind: { in: [...CHAT_FILE_KINDS] }, visibility: { has: 'FLOOR' } }, select: { id: true } })) : null
  if (!file) throw new NotFoundError('File not found.')
  return { file: asFloorFile(await completeUpload(processFiles(), uploader, fileId, idempotencyKey)) }
}
