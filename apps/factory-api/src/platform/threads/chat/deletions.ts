import { removeContent } from '../../files/gone'
import { processFiles } from '../../files/service'
import { takeFilesOut } from '../brought-files'
import type { FastifyRequest } from 'fastify'
import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { eventFor } from '@nexus/factory-domain/events/define'
import { messageDeleteAnswer, type DeleteFor } from '@nexus/factory-domain/threads/chat/rules'
import { CHAT_WORDS, MAILED_WORDS, type ChatWords } from '@nexus/factory-domain/threads/chat/words'
import { events as threadEvents } from '@nexus/factory-domain/threads/events'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { orderWallHolds } from '../order-wall'
import { minePosts, openPartnerRecord } from '../partner/service'
import { livePartyOf, mayOnThread, wallScopeOf, type WallScope } from '../records'
import { contextOf } from '../threads'
import { portalWriterOf } from './groups'
import { chatRefusal, OFFICE_DOOR, type RefusedDoor } from './refusals'

/**
 * "Delete for everyone" and "Delete for me" (owr- S1 THE CHAT, owr-s1-2 step 3; R18, D1 a; core.js mayDelMe / mayDelAll 473-474, the
 * lead's settle; LF2 plan/S1-contract.md § 1 "Message reads change", § 3):
 *
 *   POST /chat/messages/:messageId/delete          office · everybody: their own message for everyone · the Owner (threads.erased.read): any
 *                                                  message, for me or for everyone
 *   POST /portal/chat/messages/:messageId/delete   portal · everybody: their own message for everyone · the customer's buyer
 *                                                  (portal.chatGroups.manage): also any message it reads for me
 *   the floor deletes its own by its own route (../floor/write.ts deleteFloorMessage)
 *
 *   body { for: 'EVERYONE' | 'ME' } → { messageId, for, mailed, words }: `mailed` true for an OUTBOUND e-mail (it went out — "The email was
 *   sent already."); it is deleted here anyway. EVERYONE writes ONE MessageErasure (the text stays in the database: D1 a), ME ONE
 *   MessageHide (the reader's alone); a second call answers 200 the same and writes nothing. A quiet or system line is never deleted (409
 *   SYSTEM_LINE); the buyer deleting another's message for everyone: 403 DELETE_OWN_ONLY; a message out of reach (another customer's, an
 *   office note for the portal, a thread behind its walls): 404. Each act writes one audit row naming WHOSE message, never its text; a
 *   delete for everyone emits `thread.message_deleted` (ids only: the open screens read the thread again).
 *
 *   deletionsOf(client, reader, messageIds)        THE one read of what was deleted — for everyone (`erased`: when, by whom) and for the
 *                                                  reader (`hidden`) — that every read masks with (the thread, the timeline, quotes,
 *                                                  pins, lists, mail quotes; owr-s1-3's search and media too). Read in the caller's own
 *                                                  scope: a portal session reads only its party's marks.
 */

const messageDeleted = threadEvents.find((event) => event.type === 'thread.message_deleted')!
const notFound = (): NotFoundError => new NotFoundError(CHAT_WORDS.CHAT_NOT_FOUND.en, CHAT_WORDS.CHAT_NOT_FOUND.it)

// The read side (deletionsOf, notHiddenFor, maskedMessage) lives in ./deleted.ts — free of the write side's imports, so every read
// (threads.ts, the portal, pins, the timeline, the lists) imports it without a loop; exported here too under the brief's name.
export { deletionsOf, maskedMessage, NO_DELETIONS, notHiddenFor, type Deletions } from './deleted'

/** The answer of a delete. */
export interface DeleteAnswer {
  readonly messageId: string
  readonly for: DeleteFor
  readonly mailed: boolean
  readonly words: ChatWords | null
}

/** A message as a delete reads it (its thread's place for the walls). */
interface DeletedRow {
  readonly id: string
  readonly threadId: string
  readonly direction: string
  readonly channel: string
  readonly audience: 'OFFICE' | 'PARTNER'
  readonly authorKind: string
  readonly authorId: string | null
  readonly broughtById?: string | null
  readonly eventKey: string | null
  readonly partyId: string | null
  readonly thread: { readonly recordType: string; readonly recordId: string; readonly companyId: string | null; readonly siteId: string | null; readonly partyId: string | null }
}

/** The delete, in ONE command of the caller's own scope: the mark once (a second call writes nothing), its audit row, the event. */
async function deleteInCommand(caller: CommandCaller, row: DeletedRow, deleteFor: DeleteFor, byId: string, door: 'OFFICE' | 'PORTAL', scope: WallScope, idempotencyKey?: string): Promise<DeleteAnswer> {
  const mailed = row.channel === 'EMAIL' && row.direction === 'OUTBOUND'
  const { result } = await command<{ readonly files: readonly string[] } | null>(caller, { name: deleteFor === 'EVERYONE' ? 'threads.messageDeleted' : 'threads.messageHidden', idempotencyKey, input: { messageId: row.id, for: deleteFor } }, async (tools) => {
    const shared = row.audience === 'PARTNER' ? row.partyId : null
    if (deleteFor === 'EVERYONE') {
      const done = await tools.tx.messageErasure.findFirst({ where: { messageId: row.id }, select: { id: true } })
      if (done) {
        tools.audit({ action: 'threads.messageDeleted', recordType: 'Message', recordId: row.id, companyId: row.thread.companyId, siteId: row.thread.siteId, after: { for: 'EVERYONE', already: true } })
        return null
      }
      await tools.tx.messageErasure.create({ data: { id: newId(), threadId: row.threadId, messageId: row.id, partyId: shared, byId, at: tools.now }, select: { id: true } })
      // "Message deleted for everyone": whose message (its kind and, in the office, its writer), never its words.
      tools.audit({ action: 'threads.messageDeleted', recordType: 'Message', recordId: row.id, companyId: row.thread.companyId, siteId: row.thread.siteId, after: { for: 'EVERYONE', threadId: row.threadId, whose: { kind: row.authorKind, ...(door === 'OFFICE' ? { id: row.authorId } : {}) }, mailed, byId } })
      tools.emit(eventFor(messageDeleted, { subject: row.thread.recordId, companyId: row.thread.companyId, siteId: row.thread.siteId, payload: { threadId: row.threadId, messageId: row.id, recordType: row.thread.recordType, recordId: row.thread.recordId, partyId: livePartyOf(scope) } }))
      // A mail put in by hand takes its files with it (../brought-files.ts).
      return { files: await takeFilesOut(tools, row) }
    }
    const done = await tools.tx.messageHide.findFirst({ where: { messageId: row.id, userId: byId }, select: { id: true } })
    if (done) {
      tools.audit({ action: 'threads.messageHidden', recordType: 'Message', recordId: row.id, companyId: row.thread.companyId, siteId: row.thread.siteId, after: { for: 'ME', already: true } })
      return null
    }
    await tools.tx.messageHide.create({ data: { id: newId(), threadId: row.threadId, messageId: row.id, userId: byId, partyId: door === 'PORTAL' ? row.thread.partyId : null, at: tools.now }, select: { id: true } })
    tools.audit({ action: 'threads.messageHidden', recordType: 'Message', recordId: row.id, companyId: row.thread.companyId, siteId: row.thread.siteId, after: { for: 'ME', threadId: row.threadId } })
    return null
  })
  if (result && result.files.length > 0) await removeContent(processFiles(), caller, result.files)
  return { messageId: row.id, for: deleteFor, mailed, words: mailed ? MAILED_WORDS : null }
}

function refuse(answer: ReturnType<typeof messageDeleteAnswer>, door: RefusedDoor): void {
  if (answer === 'YES') return
  if (answer === 'NO_RIGHT') throw new ForbiddenError()
  throw chatRefusal(answer, door)
}

const THREAD_PLACE = { select: { recordType: true, recordId: true, companyId: true, siteId: true, partyId: true } } as const

/** POST /chat/messages/:messageId/delete (office): one's own message for everyone; the Owner any message it reads, for itself or for everyone. */
export async function deleteOfficeMessage(caller: CommandCaller, messageId: string, deleteFor: DeleteFor, idempotencyKey?: string): Promise<DeleteAnswer> {
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  const office = context as OfficeContext
  const actor = actorOf(office)
  if (!isUuid(messageId)) throw notFound()
  const { row, scope } = await caller.withClient(async (client) => {
    const found = await client.message.findUnique({ where: { id: messageId }, select: { id: true, threadId: true, direction: true, channel: true, audience: true, authorKind: true, authorId: true, broughtById: true, eventKey: true, partyId: true, thread: THREAD_PLACE } })
    if (!found) throw notFound()
    const wall = await wallScopeOf(client, found.thread)
    if (!mayOnThread(actor, THREADS_READ, found.thread.recordType, wall) || !(await orderWallHolds(client, office, { type: found.thread.recordType, id: found.thread.recordId }, wall))) throw notFound()
    return { row: found as DeletedRow, scope: wall }
  })
  // Whoever put a mail of the customer in by hand takes it away again, as their own word.
  refuse(messageDeleteAnswer(actor, scope, row, row.authorId === office.actorId || row.broughtById === office.actorId, deleteFor), OFFICE_DOOR)
  return deleteInCommand(caller, row, deleteFor, office.actorId, 'OFFICE', scope, idempotencyKey)
}

/** POST /portal/chat/messages/:messageId/delete (portal): one's own message for everyone; the customer's buyer also any it reads for itself. */
export async function deletePortalMessage(request: FastifyRequest, messageId: string, deleteFor: DeleteFor, idempotencyKey?: string): Promise<DeleteAnswer> {
  const { caller, reader } = portalWriterOf(request)
  const door: RefusedDoor = { door: 'PORTAL', locale: caller.session.person.locale }
  if (!isUuid(messageId)) throw notFound()
  // In the partner scope: only a message shared with the party (row-level security; never an office note), on a record its portal opens.
  const { row, scope } = await request.withClient(async (client) => {
    const found = await client.message.findUnique({ where: { id: messageId }, select: { id: true, threadId: true, direction: true, channel: true, audience: true, authorKind: true, eventKey: true, partyId: true, thread: THREAD_PLACE } })
    if (!found || found.audience !== 'PARTNER') throw notFound()
    try {
      await openPartnerRecord(client, caller, { type: found.thread.recordType, id: found.thread.recordId }, reader)
    } catch (error) {
      if (error instanceof NotFoundError) throw notFound()
      throw error
    }
    return { row: { ...found, authorId: null } as DeletedRow, scope: { companyId: found.thread.companyId, siteId: null, partyId: caller.context.partyId } as WallScope }
  })
  // Its own post: the person's own audit row of the post (the partner role reads no author id).
  const mine = (await minePosts(request, caller, [row])).has(row.id)
  refuse(messageDeleteAnswer(caller.actor, scope, row, mine, deleteFor), door)
  return deleteInCommand(request as unknown as CommandCaller, row, deleteFor, caller.context.actorId, 'PORTAL', scope, idempotencyKey)
}
