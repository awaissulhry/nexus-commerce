import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { chatCards, sayYesInChat } from '../../threads/chat/cards'
import { chatKeyOf } from '../../threads/chat/chat-reader'
import { sendPortalWaiting, undoPortalWaiting, writeToFactory } from '../../threads/chat/portal-waiting'
import { chatCardsContract, listPartnerThreadsContract, partnerWaitingActContract, postPartnerMessageContract, readPartnerThreadContract, sayYesContract, waitingPartnerMessageContract } from '../../threads/partner/contract'
import { listPartnerThreads, postPartnerMessage, readPartnerThread } from '../../threads/partner/service'
// B-TH-027: the person's own read mark.
import { markPartnerReadContract } from '../../threads/partner/contract'
import { markPartnerThreadRead } from '../../threads/partner/service'
import { manifest } from './manifest'
// B-TH-085: the composer attaches files to its record (behind the outside-upload gate and the virus scanner).
import { processFiles } from '../../files/service'
import { announcePartnerFileContract, completePartnerFileContract } from '../../threads/partner/contract'
import { announcePartnerFile, completePartnerFile } from '../../threads/partner/service'
// B-TH-092: the person's own drafts.
import { discardDraftContract, discardRequestDraftContract, getDraftContract, getRequestDraftContract, listPortalDraftsContract, saveDraftContract, saveRequestDraftContract } from '../../threads/contract'
import { discardPartnerDraft, getPartnerDraft, listPartnerDrafts, savePartnerDraft } from '../../threads/drafts'

/**
 * The record thread as the partner sees it (B-W2b-168; COL-059, COL-060; design portal.frame › thread "Ask a question /
 * Messages", portal.customer.home › recent-messages). The work is platform/threads/partner (this folder holds the routes
 * only: the route loader does not look under platform/threads, which has its own routes file).
 *   GET  /portal/threads?from=&limit=                       the party's conversations, newest message first
 *   GET  /portal/threads/:recordType/:recordId?cursor=&limit= the record's shared messages and the composer's state
 *   POST /portal/threads/:recordType/:recordId/messages      a portal post into the record's thread (201)
 *   POST /portal/threads/:recordType/:recordId/files         B-TH-085: a file for the composer, on the record, shared with the party (201)
 *   POST /portal/threads/:recordType/:recordId/files/:fileId/complete   its bytes arrived (with the scanner: held until clean)
 */
export default defineRoutes('portal-threads', manifest, async (app) => {
  app.get('/portal/threads', { schema: listPartnerThreadsContract }, async (request) => listPartnerThreads(request, request.query))

  app.get('/portal/threads/:recordType/:recordId', { schema: readPartnerThreadContract }, async (request) => {
    const { recordType, recordId } = request.params
    return readPartnerThread(request, { type: recordType, id: recordId }, request.query)
  })

  // The ten seconds before the factory reads it: written, taken back, sent when its time is over (the worker does it too).
  app.post('/portal/threads/:recordType/:recordId/messages/waiting', { schema: waitingPartnerMessageContract }, async (request, reply) => reply.code(201).send(await writeToFactory(request, { type: request.params.recordType, id: request.params.recordId }, request.body, idempotencyKeyFrom(request))))
  app.post('/portal/threads/waiting/:waitId/undo', { schema: partnerWaitingActContract }, async (request) => undoPortalWaiting(request, request.params.waitId))
  app.post('/portal/threads/waiting/:waitId/send', { schema: partnerWaitingActContract }, async (request) => sendPortalWaiting(request, request.params.waitId))

  // What waits for the customer's answer in this chat, as cards; "Yes" with one tap (ten seconds with Undo, as a message).
  app.get('/portal/chat/threads/:recordType/:recordId/cards', { schema: chatCardsContract }, async (request) => chatCards(request, chatKeyOf(request.params.recordType, request.params.recordId)))
  app.post('/portal/chat/threads/:recordType/:recordId/cards/yes', { schema: sayYesContract }, async (request, reply) => reply.code(201).send(await sayYesInChat(request, chatKeyOf(request.params.recordType, request.params.recordId), request.body, idempotencyKeyFrom(request))))

  app.post('/portal/threads/:recordType/:recordId/messages', { schema: postPartnerMessageContract }, async (request, reply) => {
    const { recordType, recordId } = request.params
    return reply.code(201).send(await postPartnerMessage(request, { type: recordType, id: recordId }, request.body, idempotencyKeyFrom(request)))
  })

  // ---- B-TH-085
  app.post('/portal/threads/:recordType/:recordId/files', { schema: announcePartnerFileContract }, async (request, reply) => {
    const { recordType, recordId } = request.params
    return reply.code(201).send(await announcePartnerFile(processFiles(), request, { type: recordType, id: recordId }, request.body, idempotencyKeyFrom(request)))
  })
  app.post('/portal/threads/:recordType/:recordId/files/:fileId/complete', { schema: completePartnerFileContract }, async (request) => {
    const { recordType, recordId, fileId } = request.params
    return completePartnerFile(processFiles(), request, { type: recordType, id: recordId }, fileId, idempotencyKeyFrom(request))
  })
  // ---- end B-TH-085

  // ---- B-TH-092
  app.get('/portal/drafts', { schema: listPortalDraftsContract }, async (request) => listPartnerDrafts(request))
  app.get('/portal/drafts/new-request', { schema: getRequestDraftContract }, async (request) => getPartnerDraft(request, null))
  app.put('/portal/drafts/new-request', { schema: saveRequestDraftContract }, async (request) => savePartnerDraft(request, null, request.body, idempotencyKeyFrom(request)))
  app.delete('/portal/drafts/new-request', { schema: discardRequestDraftContract }, async (request) => discardPartnerDraft(request, null, idempotencyKeyFrom(request)))
  app.get('/portal/threads/:recordType/:recordId/draft', { schema: getDraftContract }, async (request) => getPartnerDraft(request, { type: request.params.recordType, id: request.params.recordId }))
  app.put('/portal/threads/:recordType/:recordId/draft', { schema: saveDraftContract }, async (request) => savePartnerDraft(request, { type: request.params.recordType, id: request.params.recordId }, request.body, idempotencyKeyFrom(request)))
  app.delete('/portal/threads/:recordType/:recordId/draft', { schema: discardDraftContract }, async (request) => discardPartnerDraft(request, { type: request.params.recordType, id: request.params.recordId }, idempotencyKeyFrom(request)))
  // ---- end B-TH-092

  // ---- B-TH-027
  app.post('/portal/threads/:recordType/:recordId/read', { schema: markPartnerReadContract }, async (request) => {
    const { recordType, recordId } = request.params
    return markPartnerThreadRead(request, { type: recordType, id: recordId }, request.body, idempotencyKeyFrom(request))
  })
  // ---- end B-TH-027
})
