import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { BROUGHT_MAIL_MAX_BYTES } from '@nexus/factory-domain/threads/brought-mail'
import { idempotencyKeyFrom } from '../../core/command'
import { invoicesOfMail, lookAtMail, putMailIn, putWordsIn } from './brought-mail'
import { invoicesOfMailContract, lookAtMailContract, putMailInContract, putWordsInContract } from './contract'
import { defineRoutes } from '../../core/manifest'
import { serverClock } from '../../core/time'
import { addFollowerContract, followersContract, mentionablePeopleContract, postNoteContract, readThreadContract, setMyFollowContract, setStatusContract, timelineContract } from './contract'
import { addFollower, listFollowers, setMyFollow } from './followers'
import { manifest } from './manifest'
import { mentionablePeople, postNote, readThread, setThreadStatus } from './threads'
import { readTimeline } from './timeline'
// B-TH-027: each person's own read mark.
import { markReadContract, markUnreadContract, unreadContract } from './contract'
import { markThreadRead, markThreadUnread, unreadCounts } from './reads'
// B-TH-028: who answers the conversation.
import { setOwnerContract } from './contract'
import { setThreadOwner } from './owner'
// B-TH-044: a reply the record's party reads in its portal (no mail).
import { discardUploadContract, filesLookContract, postReplyContract, waitingActContract, waitingReplyContract } from './contract'
import { processFiles } from '../files/service'
import { uniqueIds } from '@nexus/factory-domain/threads/rules'
import { lookAtFiles, postPortalReply } from './replies'
import { discardUpload } from './chat/unused-upload'
// B-TH-047: conversations waiting on us across records.
import { waitingContract } from './contract'
import { listWaiting } from './waiting-list'
// B-TH-076: one summary row for any record.
import { recordSummaryContract } from './contract'
import { readRecordSummary } from './summary'
// B-TH-091: pins.
import { pinContract, pinRequestNoteContract, pinsContract, unpinContract } from './contract'
import { listPins, pinMessage, pinRequestNote, unpinMessage } from './pins'
// B-TH-092: drafts on the server.
import { discardDraftContract, getDraftContract, listDraftsContract, saveDraftContract } from './contract'
import { discardOfficeDraft, getOfficeDraft, listOfficeDrafts, saveOfficeDraft } from './drafts'
// B-TH-093: Done as a work state.
import { setDoneContract } from './contract'
import { setThreadDone } from './work-state'
// owr-s1-1 (S1 THE CHAT): every chat the reader may read, the top-bar count.
import { chatCountContract, chatPeopleContract, conversationsContract } from './chat/contract'
import { officeChatPeople, portalChatPeople } from './chat/people'
// owr-s1-2 (S1 THE CHAT): groups.
import { changeGroupContract, createOfficeGroupContract, createPortalGroupContract, deleteGroupContract, officePickListContract, portalPickListContract } from './chat/contract'
import { changeOfficeGroup, changePortalGroup, createOfficeGroup, createPortalGroup, deleteOfficeGroup, deletePortalGroup, officePickList, portalPickList } from './chat/groups'
import { addPersonContract, takeOutPersonContract } from './chat/contract'
import { officeAddPerson, officeTakeOutPerson, portalAddPerson, portalTakeOutPerson } from './chat/people-write'
import { deleteMessageContract } from './chat/contract'
import { deleteOfficeMessage, deletePortalMessage } from './chat/deletions'
import { okOfficeMessage, okPortalMessage } from './chat/oks'
import { okMessageContract } from './chat/oks-contract'
import { officeChatCount, officeConversations, portalChatCount, portalConversations } from './chat/conversations'
// ---- owr-s1-3 (S1 the chat, server B): search, voice messages, small previews, profiles, "For the floor".
import { chatInfoContract, chatMediaContract, floorNoteContract, personProfileContract, searchContract, thumbnailsContract, voiceContract } from './chat/contract'
import { postFloorNote } from './chat/floor'
import { chatInfo, chatMedia, personProfile } from './chat/profile'
import { searchChats } from './chat/search'
import { chatThumbnails } from './chat/thumbnails'
import { announceVoice } from './chat/voice'
import { sendWaiting, undoWaiting, writeToCustomer } from './chat/waiting'
// ---- end owr-s1-3
// ---- session 5 (Owner round 2026-12-17, N23): a chat the office opens with a brand and its team leaders.
import { addFloorPeopleContract, endFloorPersonContract, floorPickListContract, hideBridgeFileContract, openBridgeContract, readBridgeContract, setBridgeStatusContract, showBridgeFileContract } from './chat/bridge-contract'
import { hideBridgeFile, showBridgeFile } from './chat/bridge-files'
import { addFloorPeople, endFloorPerson, floorPickList, openBridge, readBridge, setBridgeStatus } from './chat/bridges'
// ---- end session 5
// ---- session 5 (Owner round 2026-12-17, N24): the office opens the rooms the floor reads; the floor's questions that wait.
import { floorRoomsContract, openFloorRoomContract } from './chat/floor-rooms-contract'
import { listFloorRooms, openFloorRoom } from './chat/floor-rooms'
import { floorQuestionsContract } from './contract'
import { listFloorQuestions } from './waiting-list'
// ---- end session 5 N24
// ---- the designer's wall.
import { contactsContract, declinePassContract, handOverContract, movePassContract, openContactsContract, passesContract, sendPassContract, setContactContract, showContract, stopContactsContract, undoContactContract } from './designer/contract'
import { contactsHere, openContacts, setContact, stopContacts, undoContact } from './designer/office-contacts'
import { declinePass, handOver, passesHere, sendPass, showToDesigner, takeBackPass, undoPass } from './designer/passes'

/**
 * Record threads and the record timeline (platform part; plan A1 §2.3, §3.7; features COL-001, COL-002, COL-003): read
 * a record's thread, write an internal note, list who a note may mention, close or reopen the thread, read the record's
 * timeline. Mail sent to the record's party and its replies enter the same thread in the email steps, through
 * `ensureThread` and `writeMessage`.
 */
export default defineRoutes('threads', manifest, async (app) => {
  app.get('/threads/:recordType/:recordId', { schema: readThreadContract }, async (request) => {
    const { recordType, recordId } = request.params
    return readThread(request, { type: recordType, id: recordId }, request.query)
  })

  // ---- B-TH-047
  app.get('/threads/waiting', { schema: waitingContract }, async (request) => listWaiting(request, request.query))
  // ---- end B-TH-047
  // ---- session 5 N24: the floor's questions no office person answered yet.
  app.get('/threads/floor-questions', { schema: floorQuestionsContract }, async (request) => listFloorQuestions(request, request.query))

  // ---- B-TH-076
  app.get('/records/:recordType/:recordId/summary', { schema: recordSummaryContract }, async (request) => readRecordSummary(request, { type: request.params.recordType, id: request.params.recordId }))
  // ---- end B-TH-076

  // ---- B-TH-091
  app.get('/threads/:recordType/:recordId/pins', { schema: pinsContract }, async (request) => listPins(request, { type: request.params.recordType, id: request.params.recordId }))
  app.put('/threads/:recordType/:recordId/pins/:messageId', { schema: pinContract }, async (request) => pinMessage(request, { type: request.params.recordType, id: request.params.recordId }, request.params.messageId, idempotencyKeyFrom(request)))
  app.delete('/threads/:recordType/:recordId/pins/:messageId', { schema: unpinContract }, async (request) => unpinMessage(request, { type: request.params.recordType, id: request.params.recordId }, request.params.messageId, idempotencyKeyFrom(request)))
  app.post('/threads/Inquiry/:recordId/pins/note', { schema: pinRequestNoteContract }, async (request, reply) => reply.code(201).send(await pinRequestNote(request, { type: 'Inquiry', id: request.params.recordId }, idempotencyKeyFrom(request))))
  // ---- end B-TH-091

  // ---- B-TH-092
  app.get('/threads/drafts', { schema: listDraftsContract }, async (request) => listOfficeDrafts(request, request.query))
  app.get('/threads/:recordType/:recordId/draft', { schema: getDraftContract }, async (request) => getOfficeDraft(request, { type: request.params.recordType, id: request.params.recordId }))
  app.put('/threads/:recordType/:recordId/draft', { schema: saveDraftContract }, async (request) => saveOfficeDraft(request, { type: request.params.recordType, id: request.params.recordId }, request.body, idempotencyKeyFrom(request)))
  app.delete('/threads/:recordType/:recordId/draft', { schema: discardDraftContract }, async (request) => discardOfficeDraft(request, { type: request.params.recordType, id: request.params.recordId }, idempotencyKeyFrom(request)))
  // ---- end B-TH-092

  // ---- B-TH-093
  app.put('/threads/:recordType/:recordId/done', { schema: setDoneContract }, async (request) => setThreadDone(request, { type: request.params.recordType, id: request.params.recordId }, request.body, idempotencyKeyFrom(request)))
  // ---- end B-TH-093

  // ---- B-TH-027
  // B-OP-061: `readable` asked, each row says whether its thread is readable to the reader.
  app.post('/threads/unread', { schema: unreadContract }, async (request) => unreadCounts(request, request.body.records.map((record) => ({ type: record.recordType, id: record.recordId })), { readable: request.body.readable === true }))
  app.post('/threads/:recordType/:recordId/read', { schema: markReadContract }, async (request) => markThreadRead(request, { type: request.params.recordType, id: request.params.recordId }, request.body, idempotencyKeyFrom(request)))
  app.post('/threads/:recordType/:recordId/unread', { schema: markUnreadContract }, async (request) => markThreadUnread(request, { type: request.params.recordType, id: request.params.recordId }, request.body, idempotencyKeyFrom(request)))
  // ---- end B-TH-027
  // ---- B-TH-028
  app.put('/threads/:recordType/:recordId/owner', { schema: setOwnerContract }, async (request) => setThreadOwner(request, { type: request.params.recordType, id: request.params.recordId }, request.body, idempotencyKeyFrom(request)))
  // ---- end B-TH-028

  app.get('/threads/:recordType/:recordId/timeline', { schema: timelineContract }, async (request) => {
    const { recordType, recordId } = request.params
    return readTimeline(request, { type: recordType, id: recordId }, request.query)
  })

  app.post('/threads/:recordType/:recordId/notes', { schema: postNoteContract }, async (request, reply) => {
    const { recordType, recordId } = request.params
    return reply.code(201).send(await postNote(request, { type: recordType, id: recordId }, request.body, idempotencyKeyFrom(request)))
  })

  // ---- B-TH-044
  app.post('/threads/:recordType/:recordId/replies', { schema: postReplyContract }, async (request, reply) => reply.code(201).send(await postPortalReply(request, { type: request.params.recordType, id: request.params.recordId }, request.body, idempotencyKeyFrom(request))))
  // ---- end B-TH-044
  // The ten seconds before the customer reads it: written, taken back, sent when its time is over (the worker does it too).
  app.post('/threads/uploads/:fileId/discard', { schema: discardUploadContract }, async (request) => discardUpload(processFiles(), request, request.params.fileId, idempotencyKeyFrom(request)))
  app.get('/threads/:recordType/:recordId/replies/files', { schema: filesLookContract }, async (request) => lookAtFiles(request, { type: request.params.recordType, id: request.params.recordId }, uniqueIds(request.query.ids.split(',')).slice(0, 20)))
  app.post('/threads/:recordType/:recordId/replies/waiting', { schema: waitingReplyContract }, async (request, reply) => reply.code(201).send(await writeToCustomer(request, { type: request.params.recordType, id: request.params.recordId }, request.body, idempotencyKeyFrom(request))))
  app.post('/threads/waiting/:waitId/undo', { schema: waitingActContract }, async (request) => undoWaiting(request, request.params.waitId, idempotencyKeyFrom(request)))
  app.post('/threads/waiting/:waitId/send', { schema: waitingActContract }, async (request) => sendWaiting(request, request.params.waitId))

  // "They wrote a mail…": the words as JSON; a dropped file as its bytes, in a scope of its own.
  app.post('/threads/:recordType/:recordId/mails', { schema: putWordsInContract }, async (request, reply) => reply.code(201).send(await putWordsIn(request, { type: request.params.recordType, id: request.params.recordId }, request.body, idempotencyKeyFrom(request))))
  await app.register(async (instance) => {
    // Named like every other one: the walls' test finds a route by it (production/testing/two-brands.ts).
    const app = instance.withTypeProvider<ZodTypeProvider>()
    app.removeAllContentTypeParsers()
    app.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: BROUGHT_MAIL_MAX_BYTES }, (_request, body, done) => done(null, body))
    const bytesOf = (body: unknown): Buffer => (Buffer.isBuffer(body) ? body : Buffer.alloc(0))
    app.post('/threads/:recordType/:recordId/mails/read', { schema: lookAtMailContract, bodyLimit: BROUGHT_MAIL_MAX_BYTES }, async (request) => lookAtMail(request, { type: request.params.recordType, id: request.params.recordId }, bytesOf(request.body)))
    app.post('/threads/:recordType/:recordId/mails/invoices', { schema: invoicesOfMailContract, bodyLimit: BROUGHT_MAIL_MAX_BYTES }, async (request) => invoicesOfMail(request, { type: request.params.recordType, id: request.params.recordId }, bytesOf(request.body)))
    app.post('/threads/:recordType/:recordId/mails/file', { schema: putMailInContract, bodyLimit: BROUGHT_MAIL_MAX_BYTES }, async (request, reply) =>
      reply.code(201).send(await putMailIn(request, { type: request.params.recordType, id: request.params.recordId }, bytesOf(request.body), { ...request.query, sure: request.query.sure === 'true', priced: request.query.priced?.split(',') }, idempotencyKeyFrom(request))),
    )
  })

  app.get('/threads/:recordType/:recordId/people', { schema: mentionablePeopleContract }, async (request) => {
    const { recordType, recordId } = request.params
    return { people: await mentionablePeople(request, { type: recordType, id: recordId }, serverClock.now()) }
  })

  app.put('/threads/:recordType/:recordId/status', { schema: setStatusContract }, async (request) => {
    const { recordType, recordId } = request.params
    return { thread: await setThreadStatus(request, { type: recordType, id: recordId }, request.body, idempotencyKeyFrom(request)) }
  })

  // B-W2a-20 (COL-011): the record's followers, my own follow, adding a colleague.
  app.get('/threads/:recordType/:recordId/followers', { schema: followersContract }, async (request) => {
    const { recordType, recordId } = request.params
    return listFollowers(request, { type: recordType, id: recordId })
  })

  app.put('/threads/:recordType/:recordId/followers/me', { schema: setMyFollowContract }, async (request) => {
    const { recordType, recordId } = request.params
    return setMyFollow(request, { type: recordType, id: recordId }, request.body, idempotencyKeyFrom(request))
  })

  app.post('/threads/:recordType/:recordId/followers', { schema: addFollowerContract }, async (request) => {
    const { recordType, recordId } = request.params
    return addFollower(request, { type: recordType, id: recordId }, request.body, idempotencyKeyFrom(request))
  })

  // ---- owr-s1-1 (S1 THE CHAT, server A)
  app.get('/chat/conversations', { schema: conversationsContract }, async (request) => officeConversations(request, request.query))
  app.get('/chat/count', { schema: chatCountContract }, async (request) => officeChatCount(request))
  app.get('/portal/chat/conversations', { schema: conversationsContract }, async (request) => portalConversations(request, request.query))
  app.get('/portal/chat/count', { schema: chatCountContract }, async (request) => portalChatCount(request))
  app.get('/chat/threads/:recordType/:recordId/people', { schema: chatPeopleContract }, async (request) => officeChatPeople(request, { type: request.params.recordType, id: request.params.recordId }))
  app.get('/portal/chat/threads/:recordType/:recordId/people', { schema: chatPeopleContract }, async (request) => portalChatPeople(request, { type: request.params.recordType, id: request.params.recordId }))
  // ---- end owr-s1-1

  // ---- owr-s1-2 (S1 THE CHAT, server A)
  app.get('/chat/pick-list', { schema: officePickListContract }, async (request) => officePickList(request, request.query.partyId))
  app.get('/portal/chat/pick-list', { schema: portalPickListContract }, async (request) => portalPickList(request))
  app.post('/chat/groups', { schema: createOfficeGroupContract }, async (request, reply) => reply.code(201).send(await createOfficeGroup(request, request.body, idempotencyKeyFrom(request))))
  app.post('/portal/chat/groups', { schema: createPortalGroupContract }, async (request, reply) => reply.code(201).send(await createPortalGroup(request, request.body, idempotencyKeyFrom(request))))
  app.patch('/chat/groups/:groupId', { schema: changeGroupContract }, async (request) => changeOfficeGroup(request, request.params.groupId, request.body, idempotencyKeyFrom(request)))
  app.patch('/portal/chat/groups/:groupId', { schema: changeGroupContract }, async (request) => changePortalGroup(request, request.params.groupId, request.body, idempotencyKeyFrom(request)))
  app.delete('/chat/groups/:groupId', { schema: deleteGroupContract }, async (request, reply) => {
    await deleteOfficeGroup(request, request.params.groupId, request.query.version, idempotencyKeyFrom(request))
    return reply.code(204).send(null)
  })
  app.delete('/portal/chat/groups/:groupId', { schema: deleteGroupContract }, async (request, reply) => {
    await deletePortalGroup(request, request.params.groupId, request.query.version, idempotencyKeyFrom(request))
    return reply.code(204).send(null)
  })
  app.post('/chat/threads/:recordType/:recordId/people', { schema: addPersonContract }, async (request) => officeAddPerson(request, { type: request.params.recordType, id: request.params.recordId }, request.body.userId, idempotencyKeyFrom(request)))
  app.delete('/chat/threads/:recordType/:recordId/people/:userId', { schema: takeOutPersonContract }, async (request) => officeTakeOutPerson(request, { type: request.params.recordType, id: request.params.recordId }, request.params.userId, idempotencyKeyFrom(request)))
  app.post('/portal/chat/threads/:recordType/:recordId/people', { schema: addPersonContract }, async (request) => portalAddPerson(request, { type: request.params.recordType, id: request.params.recordId }, request.body.userId, idempotencyKeyFrom(request)))
  app.delete('/portal/chat/threads/:recordType/:recordId/people/:userId', { schema: takeOutPersonContract }, async (request) => portalTakeOutPerson(request, { type: request.params.recordType, id: request.params.recordId }, request.params.userId, idempotencyKeyFrom(request)))
  // One tap under a message: "OK", "Later", or taken back.
  app.post('/chat/messages/:messageId/ok', { schema: okMessageContract }, async (request) => okOfficeMessage(request, request.params.messageId, request.body.word, idempotencyKeyFrom(request)))
  app.post('/portal/chat/messages/:messageId/ok', { schema: okMessageContract }, async (request) => okPortalMessage(request, request.params.messageId, request.body.word, idempotencyKeyFrom(request)))
  app.post('/chat/messages/:messageId/delete', { schema: deleteMessageContract }, async (request) => deleteOfficeMessage(request, request.params.messageId, request.body.for, idempotencyKeyFrom(request)))
  app.post('/portal/chat/messages/:messageId/delete', { schema: deleteMessageContract }, async (request) => deletePortalMessage(request, request.params.messageId, request.body.for, idempotencyKeyFrom(request)))
  // ---- end owr-s1-2
  // ---- session 5 (N23): a chat with the floor (chat/bridges.ts).
  app.get('/chat/floor-pick-list', { schema: floorPickListContract }, async (request) => floorPickList(request, request.query.partyId))
  app.post('/chat/bridges', { schema: openBridgeContract }, async (request, reply) => reply.code(201).send(await openBridge(request, request.body, idempotencyKeyFrom(request))))
  app.get('/chat/bridges/:groupId', { schema: readBridgeContract }, async (request) => readBridge(request, request.params.groupId))
  app.put('/chat/bridges/:groupId/status', { schema: setBridgeStatusContract }, async (request) => ({ thread: await setBridgeStatus(request, request.params.groupId, request.body, idempotencyKeyFrom(request)) }))
  app.post('/chat/bridges/:groupId/floor-people', { schema: addFloorPeopleContract }, async (request) => addFloorPeople(request, request.params.groupId, request.body, idempotencyKeyFrom(request)))
  app.delete('/chat/bridges/:groupId/floor-people/:memberId', { schema: endFloorPersonContract }, async (request) => endFloorPerson(request, request.params.groupId, request.params.memberId, idempotencyKeyFrom(request)))
  app.post('/chat/bridges/:groupId/files/:fileId/show', { schema: showBridgeFileContract }, async (request) => ({ file: await showBridgeFile(request, request.params.groupId, request.params.fileId, request.body, idempotencyKeyFrom(request)) }))
  app.post('/chat/bridges/:groupId/files/:fileId/hide', { schema: hideBridgeFileContract }, async (request) => ({ file: await hideBridgeFile(request, request.params.groupId, request.params.fileId, request.body, idempotencyKeyFrom(request)) })) // next round PR-11
  // ---- end session 5
  // ---- session 5 N24: "Floor · everybody" and the team rooms in the office's chat panel (chat/floor-rooms.ts).
  app.get('/chat/floor-rooms', { schema: floorRoomsContract }, async (request) => listFloorRooms(request, request.query))
  app.post('/chat/floor-rooms', { schema: openFloorRoomContract }, async (request, reply) => {
    const answer = await openFloorRoom(request, request.body, idempotencyKeyFrom(request))
    return reply.code(answer.created ? 201 : 200).send(answer)
  })
  // ---- end session 5 N24
  // ---- owr-s1-3 (S1-contract § 4): search across chats, the office's voice messages, small previews, profiles, "For the floor".
  app.get('/chat/search', { schema: searchContract }, async (request) => searchChats(request, request.query))
  app.get('/portal/chat/search', { schema: searchContract }, async (request) => searchChats(request, request.query))
  app.post('/chat/threads/:recordType/:recordId/voice', { schema: voiceContract }, async (request, reply) => reply.code(201).send(await announceVoice(request, { type: request.params.recordType, id: request.params.recordId }, request.body, idempotencyKeyFrom(request))))
  app.post('/chat/thumbnails', { schema: thumbnailsContract }, async (request) => chatThumbnails(request, request.body))
  app.post('/portal/chat/thumbnails', { schema: thumbnailsContract }, async (request) => chatThumbnails(request, request.body))
  app.get('/chat/threads/:recordType/:recordId/info', { schema: chatInfoContract }, async (request) => chatInfo(request, { type: request.params.recordType, id: request.params.recordId }))
  app.get('/portal/chat/threads/:recordType/:recordId/info', { schema: chatInfoContract }, async (request) => chatInfo(request, { type: request.params.recordType, id: request.params.recordId }))
  app.get('/chat/threads/:recordType/:recordId/media', { schema: chatMediaContract }, async (request) => chatMedia(request, { type: request.params.recordType, id: request.params.recordId }, request.query))
  app.get('/portal/chat/threads/:recordType/:recordId/media', { schema: chatMediaContract }, async (request) => chatMedia(request, { type: request.params.recordType, id: request.params.recordId }, request.query))
  app.get('/chat/people/:personKey', { schema: personProfileContract }, async (request) => personProfile(request, request.params.personKey))
  app.get('/portal/chat/people/:personKey', { schema: personProfileContract }, async (request) => personProfile(request, request.params.personKey))
  app.post('/chat/threads/SalesOrder/:recordId/floor-notes', { schema: floorNoteContract }, async (request, reply) => reply.code(201).send(await postFloorNote(request, request.params.recordId, request.body, idempotencyKeyFrom(request))))
  // ---- end owr-s1-3
  // ---- the designer's wall: the contact of a factory designer with a customer (./designer/office-contacts.ts), and what goes through the
  // office between them (./designer/passes.ts).
  app.get('/designer-contacts', { schema: contactsContract }, async (request) => contactsHere(request, request.query))
  app.get('/designer-contacts/open', { schema: openContactsContract }, async (request) => openContacts(request))
  app.put('/designer-contacts', { schema: setContactContract }, async (request) => setContact(request, request.body, idempotencyKeyFrom(request)))
  app.post('/designer-contacts/stop', { schema: stopContactsContract }, async (request) => stopContacts(request, request.body, idempotencyKeyFrom(request)))
  app.post('/designer-contacts/acts/:actId/undo', { schema: undoContactContract }, async (request) => undoContact(request, request.params.actId, idempotencyKeyFrom(request)))
  app.get('/threads/:recordType/:recordId/designer-passes', { schema: passesContract }, async (request) => passesHere(request, { type: request.params.recordType, id: request.params.recordId }))
  app.post('/threads/:recordType/:recordId/designer-passes', { schema: handOverContract }, async (request, reply) => reply.code(201).send(await handOver(request, { type: request.params.recordType, id: request.params.recordId }, request.body, idempotencyKeyFrom(request))))
  app.post('/threads/:recordType/:recordId/designer-passes/show', { schema: showContract }, async (request, reply) => reply.code(201).send(await showToDesigner(request, { type: request.params.recordType, id: request.params.recordId }, request.body, idempotencyKeyFrom(request))))
  app.post('/designer-passes/:passId/send', { schema: sendPassContract }, async (request) => sendPass(request, request.params.passId, request.body))
  app.post('/designer-passes/:passId/decline', { schema: declinePassContract }, async (request) => declinePass(request, request.params.passId, request.body, idempotencyKeyFrom(request)))
  app.post('/designer-passes/:passId/take-back', { schema: movePassContract }, async (request) => takeBackPass(request, request.params.passId, request.body.version, idempotencyKeyFrom(request)))
  app.post('/designer-passes/:passId/undo', { schema: movePassContract }, async (request) => undoPass(request, request.params.passId, request.body.version, idempotencyKeyFrom(request)))
  // ---- end the designer's wall
})
