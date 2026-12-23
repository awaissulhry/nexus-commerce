import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { announceContract, completeContract, floorAsksContract, noteContract, tilesContract } from './contract'
import { manifest } from './manifest'
import { onlyForNamedPeople } from '../../quality/final/named-answer'
import { announceFile, completeFile, noteTiles, postFloorNote } from './notes'
import { floorAsks } from './asks' // B-OF-034
// owb-fl3 (S5 server B): Tell the office and the Me page.
import { myDayContract, profileContract, suggestionContract, suggestionVoiceCompleteContract, suggestionVoiceContract } from './contract'
import { myDay, myProfile } from './profile'
import { announceSuggestionVoice, completeSuggestionVoice, tellOffice } from './suggestions'
// owr-s5-1 (lane owr-, S5): the floor chat (platform/threads/floor).
import { floorChatDeleteContract, floorChatFileCompleteContract, floorChatFileContract, floorChatListContract, floorChatMessagesContract, floorChatPostContract, floorChatSearchContract, floorChatStateContract } from '../../../platform/threads/floor/contract'
import { floorChatOn } from '../../../platform/threads/floor/access'
import { floorChatList, floorChatMessages, floorChatSearch } from '../../../platform/threads/floor/read'
import { okFloorMessageContract } from '../../../platform/threads/chat/oks-contract'
import { announceChatFile, completeChatFile, deleteFloorMessage, okFloorMessage, postFloorChat } from '../../../platform/threads/floor/write'

/**
 * A comment or a photo from the floor (B-W2b-47; MES-101, COL-017): the tiles and the reminder, a file announced and
 * confirmed, the note on the work order's thread (201 posted; 200 a resend of its clientEventId). Offline the note queues as
 * production.floorNote.post; a picture goes up when the network is back, before the note is sent.
 */
export default defineRoutes('production.floornotes', manifest, async (app) => {
  // Need to know: an ask reaches a whole team, or a role.
  onlyForNamedPeople(app, '/production/floor-notes/asks')
  app.get('/production/floor-notes/tiles', { schema: tilesContract }, async () => noteTiles())

  // B-OF-034: the office's open asks for files this tablet answers (a photo with `askId` answers one).
  app.get('/production/floor-notes/asks', { schema: floorAsksContract }, async (request) => floorAsks(request))

  app.post('/production/floor-notes/work-orders/:workOrderId/files', { schema: announceContract }, async (request, reply) => reply.code(201).send(await announceFile(request, request.params.workOrderId, request.body, idempotencyKeyFrom(request))))

  app.post('/production/floor-notes/work-orders/:workOrderId/files/:fileId/complete', { schema: completeContract }, async (request) => completeFile(request, request.params.workOrderId, request.params.fileId, idempotencyKeyFrom(request)))

  app.post('/production/floor-notes/work-orders/:workOrderId', { schema: noteContract }, async (request, reply) => {
    const { replayed, ...answer } = await postFloorNote(request, request.params.workOrderId, request.body)
    return reply.code(replayed ? 200 : 201).send(answer)
  })

  // ---- owb-fl3 (S5 server B): Tell the office (./suggestions.ts) and the Me page (./profile.ts) ----
  app.post('/floor/suggestions/files', { schema: suggestionVoiceContract }, async (request, reply) => reply.code(201).send(await announceSuggestionVoice(request, request.body, idempotencyKeyFrom(request))))

  app.post('/floor/suggestions/files/:fileId/complete', { schema: suggestionVoiceCompleteContract }, async (request) => completeSuggestionVoice(request, request.params.fileId, idempotencyKeyFrom(request)))

  app.post('/floor/suggestions', { schema: suggestionContract }, async (request, reply) => {
    const answer = await tellOffice(request, request.body, idempotencyKeyFrom(request))
    return reply.code(answer.replayed ? 200 : 201).send(answer)
  })

  app.get('/floor/me/profile', { schema: profileContract }, async (request) => myProfile(request))

  // owb-fl-lm8: My day's three numbers (counts only, no money, no PIN).
  app.get('/floor/me/day', { schema: myDayContract }, async (request) => myDay(request))

  // ---- owr-s5-1 (lane owr-, S5): the floor chat — its state (never refused), the list, a chat's messages, a message, a photo or voice ----
  app.get('/floor/chat/state', { schema: floorChatStateContract }, async (request) => ({ on: await floorChatOn(request) }))

  app.get('/floor/chat', { schema: floorChatListContract }, async (request) => floorChatList(request))

  // owr-s5-8: `?before=` reads the page just before a message of this chat (the older messages), `?after=` what came since.
  app.get('/floor/chat/:key/messages', { schema: floorChatMessagesContract }, async (request) => floorChatMessages(request, request.params.key, request.query))

  app.post('/floor/chat/:key/messages', { schema: floorChatPostContract }, async (request, reply) => {
    const answer = await postFloorChat(request, request.params.key, request.body)
    const { replayed, ...rest } = answer
    return reply.code(replayed ? 200 : 201).send(rest)
  })

  // A worker's own message, taken away for everyone.
  app.post('/floor/chat/:key/messages/:messageId/ok', { schema: okFloorMessageContract }, async (request) => okFloorMessage(request, request.params.key, request.params.messageId, request.body.word, idempotencyKeyFrom(request)))
  app.post('/floor/chat/:key/messages/:messageId/delete', { schema: floorChatDeleteContract }, async (request) => deleteFloorMessage(request, request.params.key, request.params.messageId, idempotencyKeyFrom(request)))

  app.post('/floor/chat/:key/files', { schema: floorChatFileContract }, async (request, reply) => reply.code(201).send(await announceChatFile(request, request.params.key, request.body, idempotencyKeyFrom(request))))

  app.post('/floor/chat/:key/files/:fileId/complete', { schema: floorChatFileCompleteContract }, async (request) => completeChatFile(request, request.params.key, request.params.fileId, idempotencyKeyFrom(request)))
  // ---- end owr-s5-1 ----

  // owr-s5-7 step 3 (prototype chat.js:93-104, :198, :204): search across the floor chats, or in one (`key`).
  app.get('/floor/chat/search', { schema: floorChatSearchContract }, async (request) => floorChatSearch(request, request.query))
})
