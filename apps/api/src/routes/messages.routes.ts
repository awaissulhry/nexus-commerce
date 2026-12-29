/**
 * Messages — the chats with buyers of every channel. Input, right, status codes; the work is in services/messages/ (no
 * database call here).
 *
 *   GET    /api/messages/threads                  the list, the counts of every place, the week
 *   GET    /api/messages/threads/:id              one chat: messages, write box, order beside it, the text for an AI
 *   GET    /api/messages/counts                   the counts alone (the menu, the band)
 *   POST   /api/messages/for-order/:orderId       the chat of an order, made when there is none
 *   POST   /api/messages/threads/state            read, done, nothing to do, open, snooze, assign, topic, link; or an Undo
 *   POST   /api/messages/threads/:id/messages     Send: leaves 10 seconds later (services/messages/send.service.ts)
 *   POST   /api/messages/messages/:id/undo|again|resolve
 *   PUT, DELETE /api/messages/threads/:id/draft   what stands in the write box
 *   POST   /api/messages/check                    the check line, by the server's rules
 *   POST   /api/messages/threads/:id/writing      "somebody writes here" (a live hint, stored nowhere)
 *   DELETE /api/messages/threads · POST …/restore · …/delete-for-good
 *   GET, PUT /api/messages/size-tables            body sizes of a product, line, family or type
 *   GET    /api/messages/events                   live hints (SSE), ids only
 *   POST   /api/messages/files?threadId=&draftId= one file for the write box; it hangs on the draft (message-files.ts)
 *   GET, DELETE /api/messages/files/:id           a file of either side; take ours off a draft
 *   POST   /api/messages/threads/:id/draft-ai|translate   words of a model for the box (message-ai.service.ts)
 *   POST   /api/messages/threads/:id/size         a person corrects the size card   …/keep-size   one piece for 24 hours
 *
 * Rights (permissions-manifest.ts): messages.view reads, messages.send writes to buyers and changes chats, messages.manage
 * deletes. No answer of a write repeats the words of a message: receipts (lib/command-idempotency.ts) keep answers.
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { FEATURES as F } from '@nexus/shared/permissions'
import { guessLanguage } from '@nexus/shared/message-language'
import { cleanPaste } from '@nexus/shared/message-check'
import { THREAD_SORTS, THREAD_VIEWS } from '@nexus/shared/messages'
import { hasPermission, resolvePermissions } from '../lib/auth/rbac.js'
import { requestUserId, sessionActor } from '../lib/auth/request-permission.js'
import { sseResponseHeaders } from '../lib/sse.js'
import { publishMessageEvent, replayMessageEventsSince, subscribeMessageEvents } from '../services/message-events.service.js'
import { composerForThread } from '../services/messages/composer-read.js'
import { fileStoreProblem } from '../services/messages/file-store.js'
import { attachFile, detachFile, FILE_MAX_BYTES, openFile } from '../services/messages/message-files.js'
import { draftReply, translateOut, translateSoon } from '../services/messages/message-ai.service.js'
import { refuse } from '../services/messages/refusal.js'
import { refreshEbayChatSoon } from '../services/messages/sources/ebay-read.js'
import { refreshMetaChatSoon } from '../services/messages/sources/meta-read.js'
import { answering, bodyOf, idsOf, notReady, pressKey } from '../services/messages/route-answer.js'
import { checkText, deleteDraft, queueSend, resolveMessage, saveDraft, sendAgain, undoSend } from '../services/messages/send.service.js'
import { keepSize, setSizeAnswer } from '../services/messages/size-card.js'
import { listSizeTables, saveSizeTable } from '../services/messages/size-stock.js'
import { deleteForGood, deleteThreads, ensureThreadForOrder, readThreadChange, restoreThreads, setState, undoState } from '../services/messages/thread-store.js'
import { listThreads, threadCounts, threadDetail, weekNumbers } from '../services/messages/thread-read.js'

type Id = { Params: { id: string } }
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null)

/** The one file of a form, at most 10 MB. Without a store nothing is read at all. */
async function uploadedFile(request: FastifyRequest): Promise<{ bytes: Buffer; name: string }> {
  const problem = fileStoreProblem()
  if (problem) refuse('STORAGE_OFF', problem)
  if (!request.isMultipart()) refuse('BAD_INPUT', 'Send one file.')
  const part = await request.file({ limits: { fileSize: FILE_MAX_BYTES, files: 1 } }) ?? refuse('BAD_INPUT', 'Send one file.')
  try {
    return { bytes: await part.toBuffer(), name: part.filename ?? '' }
  } catch (error) {
    if ((error as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') refuse('TOO_BIG')
    throw error
  }
}

/** A second right, for a press that does more than write (the path alone does not show it). Nobody signed in = no. */
async function mayAlso(request: FastifyRequest, right: (typeof F)[keyof typeof F]): Promise<boolean> {
  if (!request.authUser) return false
  return hasPermission(request.__rbacResolved ?? await resolvePermissions(request.authUser), right)
}

const messagesRoutes: FastifyPluginAsync = async (app) => {
  // ── Reads ─────────────────────────────────────────────────────────
  app.get('/messages/threads', async (request, reply) => answering(reply, 'the list', async () => {
    const q = request.query as Record<string, string | undefined>
    const view = THREAD_VIEWS.find((v) => v === (q.view || 'answer')) ?? refuse('BAD_INPUT', 'This place does not exist.')
    const sort = THREAD_SORTS.find((s) => s === (q.sort || (view === 'answer' ? 'urgent' : 'newest'))) ?? refuse('BAD_INPUT', 'This order does not exist.')
    return listThreads({ view, sort, channel: text(q.channel)?.toUpperCase(), market: text(q.market), owner: q.owner === 'me' ? requestUserId(request) : text(q.owner), q: text(q.q), cursor: text(q.cursor) })
  }))

  app.get('/messages/counts', async (_request, reply) => answering(reply, 'the counts', async () => ({ counts: await threadCounts(), week: await weekNumbers() })))

  app.get<Id & { Querystring: { before?: string } }>('/messages/threads/:id', async (request, reply) => answering(reply, 'a chat', async () => {
    const viewer = sessionActor(request) ?? null
    const rights = request.authUser ? request.__rbacResolved ?? await resolvePermissions(request.authUser) : null
    const detail = await threadDetail(request.params.id, { viewer, before: text(request.query.before), canSend: !rights || hasPermission(rights, F.messagesSend) }) ?? refuse('NOT_FOUND')
    // An open chat of eBay, Instagram or Messenger is read again soon after the answer; what comes in reaches the page as a live hint.
    if (detail.thread.channel === 'EBAY') refreshEbayChatSoon(request.params.id)
    if (detail.thread.channel === 'INSTAGRAM' || detail.thread.channel === 'MESSENGER') refreshMetaChatSoon(request.params.id)
    // English lines that are missing (an old message, or the AI did not answer then) come the same way.
    if (detail.thread.kind === 'BUYER' && !detail.thread.purgedAt) translateSoon(detail.messages.filter((m) => m.side === 'buyer' && !m.bodyEn && m.language !== 'en').slice(-10).map((m) => m.id), { opened: true })
    return detail
  }))

  app.post<{ Params: { orderId: string } }>('/messages/for-order/:orderId', async (request, reply) => answering(reply, 'the chat of an order', async () => ({ threadId: await ensureThreadForOrder(request.params.orderId) ?? refuse('NOT_FOUND', 'Order not found') })))

  app.post('/messages/check', async (request, reply) => answering(reply, 'the check', async () => {
    const body = bodyOf(request)
    const threadId = text(body.threadId) ?? refuse('BAD_INPUT')
    const words = typeof body.text === 'string' ? cleanPaste(body.text) : refuse('BAD_INPUT')
    const { composer, proactive } = await composerForThread(threadId)
    return { text: words, issues: checkText({ text: words, route: composer.route, language: composer.language, proactive, keep: composer.keep }), language: guessLanguage(words), length: words.length, max: composer.max }
  }))

  // ── What a person does to chats ───────────────────────────────────
  app.post('/messages/threads/state', async (request, reply) => answering(reply, 'a change of chats', async () => {
    const actor = requestUserId(request)
    const body = bodyOf(request)
    const undo = body.undo as { items?: unknown } | undefined
    if (undo) return undoState((Array.isArray(undo.items) ? undo.items : []).filter((item): item is { id: string; fields: Record<string, unknown> } => typeof (item as { id?: unknown })?.id === 'string' && !!(item as { fields?: unknown }).fields))
    return setState(idsOf(body.ids), readThreadChange(body), actor)
  }))
  app.delete('/messages/threads', async (request, reply) => answering(reply, 'a delete', async () => deleteThreads(idsOf(bodyOf(request).ids).slice(0, 100), requestUserId(request))))
  app.post('/messages/threads/restore', async (request, reply) => answering(reply, 'a restore', async () => restoreThreads(idsOf(bodyOf(request).ids).slice(0, 100), requestUserId(request))))
  app.post('/messages/threads/delete-for-good', async (request, reply) => answering(reply, 'a delete for good', async () => deleteForGood(idsOf(bodyOf(request).ids).slice(0, 100), requestUserId(request))))

  // ── Sending ───────────────────────────────────────────────────────
  app.post<Id>('/messages/threads/:id/messages', async (request, reply) => answering(reply, 'a send', async () => {
    const queued = await queueSend(request.params.id, bodyOf(request), { actor: requestUserId(request), sendKey: pressKey(request), via: 'app', canCancel: await mayAlso(request, F.ordersCancel), canChange: await mayAlso(request, F.ordersEdit) })
    return reply.code(202).send(queued)
  }))
  app.post<Id>('/messages/messages/:id/undo', async (request, reply) => answering(reply, 'an undo', async () => { requestUserId(request); await undoSend(request.params.id); return { ok: true } }))
  app.post<Id>('/messages/messages/:id/again', async (request, reply) => answering(reply, 'a second try', async () => {
    const queued = await sendAgain(request.params.id, { seenMessageId: text(bodyOf(request).seenMessageId) }, { actor: requestUserId(request), sendKey: pressKey(request), via: 'app', canCancel: await mayAlso(request, F.ordersCancel), canChange: await mayAlso(request, F.ordersEdit) })
    return reply.code(202).send(queued)
  }))
  app.post<Id>('/messages/messages/:id/resolve', async (request, reply) => answering(reply, 'a yes or no', async () => {
    const { went } = bodyOf(request)
    if (typeof went !== 'boolean') refuse('BAD_INPUT', 'Say whether it went out: yes or no.')
    await resolveMessage(request.params.id, went as boolean, requestUserId(request))
    return { ok: true }
  }))
  app.put<Id>('/messages/threads/:id/draft', async (request, reply) => answering(reply, 'a draft', async () => saveDraft(request.params.id, bodyOf(request), requestUserId(request))))
  app.delete<Id & { Querystring: { draftId?: string } }>('/messages/threads/:id/draft', async (request, reply) => answering(reply, 'a draft', async () => { await deleteDraft(request.params.id, text(request.query.draftId), requestUserId(request)); return { ok: true } }))
  app.post<Id>('/messages/threads/:id/writing', async (request) => {
    publishMessageEvent({ type: 'message.writing', threadId: request.params.id, userId: requestUserId(request), ts: Date.now() })
    return { ok: true }
  })

  // ── Body sizes ────────────────────────────────────────────────────
  app.get('/messages/size-tables', async (_request, reply) => answering(reply, 'the size tables', async () => ({ tables: await listSizeTables() })))
  app.put('/messages/size-tables', async (request, reply) => answering(reply, 'a size table', async () => ({ table: await saveSizeTable(bodyOf(request), requestUserId(request)) })))

  // ── Comes later: words by the AI, the size card, files ────────────
  // Both answer a text for the box and save nothing. Not in COMMAND_SCOPES: a receipt would keep the words.
  app.post<Id>('/messages/threads/:id/draft-ai', async (request, reply) => answering(reply, 'a draft of the AI', async () => draftReply(request.params.id, requestUserId(request))))
  app.post<Id>('/messages/threads/:id/translate', async (request, reply) => answering(reply, 'a translation', async () => {
    requestUserId(request)
    const body = bodyOf(request)
    return translateOut(request.params.id, { textEn: text(body.textEn), text: text(body.text), language: text(body.language) })
  }))
  // "Not right" on the size card, or a person says which size it is. It changes the card, nothing else.
  app.post<Id>('/messages/threads/:id/size', async (request, reply) => answering(reply, 'a size', async () => { requestUserId(request); await setSizeAnswer(request.params.id, bodyOf(request)); return { ok: true } }))
  // One piece for 24 hours changes what the shops show, so it needs the right of a stock change too.
  app.post<Id>('/messages/threads/:id/keep-size', async (request, reply) => answering(reply, 'keeping a size', async () => {
    const actor = requestUserId(request)
    if (!(await mayAlso(request, F.inventoryAdjust))) refuse('HELD', 'Only a person who may change stock can keep a piece. Ask an owner.')
    return keepSize(request.params.id, bodyOf(request), actor)
  }))
  // One file for the write box of a chat: `?threadId=` (and `draftId=` when the box has a draft). It hangs on the draft.
  app.post<{ Querystring: { threadId?: string; draftId?: string } }>('/messages/files', async (request, reply) => answering(reply, 'adding a file', async () => {
    const actor = requestUserId(request)
    const threadId = text(request.query.threadId) ?? refuse('BAD_INPUT', 'Say which chat the file is for.')
    return attachFile(threadId, await uploadedFile(request), { draftId: text(request.query.draftId), actor })
  }))
  app.delete<Id>('/messages/files/:id', async (request, reply) => answering(reply, 'taking a file off', async () => { requestUserId(request); return detachFile(request.params.id) }))
  // A buyer's file is fetched when it is opened, and never stored; ours comes out of the private store.
  app.get<Id>('/messages/files/:id', async (request, reply) => answering(reply, 'a file', async () => {
    const { body, headers } = await openFile(request.params.id)
    return reply.headers(headers).send(body)
  }))

  // ── Live ──────────────────────────────────────────────────────────
  app.get<{ Querystring: { since?: string } }>('/messages/events', async (request, reply) => {
    reply.raw.writeHead(200, sseResponseHeaders(request.headers.origin as string | undefined))
    reply.raw.write(`event: ping\ndata: ${JSON.stringify({ ts: Date.now(), connected: true })}\n\n`)
    const send = (event: { type: string; ts: number }) => { try { reply.raw.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`) } catch { /* The tab is gone; `close` cleans up. */ } }
    const since = Number(request.query.since)
    if (Number.isFinite(since) && since > 0) for (const event of replayMessageEventsSince(since)) send(event)
    const unsubscribe = subscribeMessageEvents(send)
    const heartbeat = setInterval(() => { try { reply.raw.write(`: heartbeat ${Date.now()}\n\n`) } catch { /* as above */ } }, 25_000)
    request.raw.on('close', () => { clearInterval(heartbeat); unsubscribe() })
    await new Promise(() => {})
  })
}

export default messagesRoutes
