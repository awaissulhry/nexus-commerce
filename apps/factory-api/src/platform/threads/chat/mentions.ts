import type { FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { sessionGrants } from '@nexus/factory-domain/auth/roles/roles'
import { ValidationError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { eventFor } from '@nexus/factory-domain/events/define'
import { events as threadEvents } from '@nexus/factory-domain/threads/events'
import { isChatRecordType } from '@nexus/factory-domain/threads/chat/conversations'
import type { Face } from '@nexus/factory-domain/threads/chat/faces'
import { chatDoorWords, type ChatDoor } from '@nexus/factory-domain/threads/chat/words'
import { uniqueIds } from '@nexus/factory-domain/threads/rules'
import type { CommandCaller, CommandTools, CommandTx } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { heldRoles } from '../../auth/roles/access'
import { contactsInForce } from '../designer/contacts' // the designer's wall
import { ORDER_THREAD_TYPES, orderWallHolds } from '../order-wall'
import { mayOnThread, readsCustomerWords, wallScopeOf, type WallScope } from '../records'
import { chatReaderOf, facesFor, factoryFace, localeOf, type ChatReader } from './chat-reader'
import { officeChatPeople, portalChatPeople } from './people'

/**
 * owr-s1-3 s3.2 — @ mentions in the SHARED chat (LF2 plan.md § 1 group 2; S1-contract § 4 "Mentions"; the prototype's composer @): a reply
 * of ours that the customer reads (POST /threads/:type/:id/replies) and a portal post (POST /portal/threads/:type/:id/messages) may name
 * people, `mentions: uuid[]` (≤ 20). The office's internal notes keep their own mentions (MessageMention; the Message guard "only an
 * internal note mentions people" stays as it is: D4 a): a shared message's are ChatMention rows.
 *
 *   the check   each id must be `mentionable` in THE people read of the chat (server A's officeChatPeople / portalChatPeople: its walls
 *               first — 404 "Chat not found." — then a person of the chat, never the writer, never a hidden face: on the portal an
 *               office person not given to the brand is "The factory", never offered, never named). Anyone else (another customer's
 *               person, an office person outside a group, a made-up id) → 400 refusal/MENTION_NOT_IN_CHAT ("Not in the list? Add the
 *               person first.") and NOTHING is written: a mention never opens a chat to a person outside it.
 *   the plan    who of the named gets a ChatMention row and who the bell (mentionPlanIn, read with each OFFICE person's live roles):
 *               on an ORDER's chat (a SalesOrder, a PortalOrderRequest) an office person who may not read the order — threads.read over
 *               it AND the order wall (#2209: orders.view, or orders.view.own while on the order) — gets neither the row nor the bell
 *               (the S1 lead, 2026-11-30: the wall decides; the mention itself is refused only by "not in the chat"); on another chat an
 *               office person gets the row, and the bell only while they read the chat. A portal person gets the row (the @ badge)
 *               only: no portal bell or mail.
 *   the write   the rows in the post's own command (partyId = the message's when shared — the guard's rule), `thread.user_mentioned` for
 *               each belled office person (as office notes do; the portal post's event names its poster as the author: the bell reads
 *               "<person> mentioned you").
 *   the answer  the office's messageView.mentions (the user ids written), the portal's partnerMessageView.mentions (faces of that chat
 *               only, through the face rule: a hidden face never carries an id).
 */

const [, userMentioned] = threadEvents

/** 400 refusal/MENTION_NOT_IN_CHAT in the door's words; nothing was written. */
export function mentionNotInChat(door: ChatDoor, locale: string | null | undefined, index: number): ValidationError {
  const words = chatDoorWords('MENTION_NOT_IN_CHAT', door, locale)
  return new ValidationError(words, [{ path: 'refusal/MENTION_NOT_IN_CHAT', message: words }, { path: `body/mentions/${index}`, message: words }])
}

/**
 * What is wrong with the people a shared post names (throws the refusal; returns the checked ids): the chat opened through THE people
 * read (its walls), each id one it offers. A record that is no chat names nobody.
 */
export async function chatMentionProblems(request: CommandCaller | FastifyRequest, record: { readonly type: string; readonly id: string }, userIds: readonly string[] | undefined): Promise<string[]> {
  const ids = uniqueIds(userIds)
  if (ids.length === 0) return []
  const reader = chatReaderOf(request)
  if (!isChatRecordType(record.type)) throw mentionNotInChat(reader.door, localeOf(reader), 0)
  const people = reader.door === 'office' ? await officeChatPeople(reader.caller, record) : await portalChatPeople(reader.request, record)
  const mentionable = new Set(people.people.flatMap((person) => (person.mentionable && person.userId ? [person.userId] : [])))
  const outside = ids.findIndex((id) => !mentionable.has(id))
  if (outside >= 0) throw mentionNotInChat(reader.door, localeOf(reader), outside)
  return ids
}

/** Who of the named gets a ChatMention row (`written`) and who the bell (`belled`): see the file's head. */
export interface MentionPlan {
  readonly written: string[]
  readonly belled: string[]
}

/** The plan in a client of the tenant's scope (an office command's, or the person's tenant read): each OFFICE person's live roles. */
export async function mentionPlanIn(client: FactoryClient | CommandTx, tenantId: string, userIds: readonly string[], record: { readonly type: string; readonly id: string }, scope: WallScope, now: Date): Promise<MentionPlan> {
  if (userIds.length === 0) return { written: [], belled: [] }
  const users = new Map((await client.user.findMany({ where: { id: { in: [...userIds] } }, select: { id: true, audience: true, status: true } })).map((user) => [user.id, user] as const))
  const order = ORDER_THREAD_TYPES.has(record.type)
  const written: string[] = []
  const belled: string[] = []
  for (const userId of userIds) {
    const user = users.get(userId)
    if (!user) continue
    if (user.audience !== 'OFFICE') {
      written.push(userId) // a portal person of the chat: the @ badge, never a bell
      continue
    }
    // Their grants as a signed-in session would hold them (two-factor taken as proved), with their id (A's group wall).
    const grants = sessionGrants({ requireMfa: false }, await heldRoles(client, userId, now), true)
    const contacts = await contactsInForce(client, userId, grants, now) // the designer's wall
    const actor: Actor = { audience: 'office', tenantId, userId, grants, ...contacts }
    const reads = mayOnThread(actor, THREADS_READ, record.type, scope)
    // The designer's wall: a shared message is the customer's conversation; a designer who does not read it gets neither row nor bell.
    if (!readsCustomerWords(actor, record.type, scope)) continue
    // #2209 per person: the order wall as their own session would meet it (orders.view, or orders.view.own while on the order).
    const person: OfficeContext = { audience: 'office', tenantId, actorId: userId, grants, requestId: `mention:${userId}`, ...contacts }
    const wall = !order || (await orderWallHolds(client, person, record, scope))
    if (order && !(reads && wall)) continue // the order wall decides: neither the row nor the bell
    written.push(userId)
    if (reads && wall && user.status === 'ACTIVE') belled.push(userId)
  }
  return { written, belled }
}

/**
 * The plan for a portal post, read in the person's tenant scope BEFORE the post's command (the partner role reads no role assignment),
 * with the thread's own scope (its wall party, A's group facts). The thread exists by then (made first by the post).
 */
export async function mentionPlanFor(request: CommandCaller | FastifyRequest, record: { readonly type: string; readonly id: string }, userIds: readonly string[], now: Date): Promise<MentionPlan> {
  if (userIds.length === 0) return { written: [], belled: [] }
  const reader = chatReaderOf(request)
  if (reader.door !== 'portal') return { written: [], belled: [] }
  return reader.reader.inTenant(async (client) => {
    const thread = await client.thread.findFirst({ where: { recordType: record.type, recordId: record.id }, select: { id: true, recordType: true, recordId: true, companyId: true, siteId: true, partyId: true } })
    if (!thread) return { written: [], belled: [] }
    return mentionPlanIn(client, reader.caller.context.tenantId, userIds, record, await wallScopeOf(client, thread), now)
  })
}

/** Inside the post's command: one ChatMention per person the plan writes, the bell event for each person the plan bells. */
export async function writeChatMentions(
  tools: Pick<CommandTools, 'tx' | 'now' | 'emit'>,
  message: { readonly id: string; readonly threadId: string; readonly partyId: string | null; readonly recordType: string; readonly recordId: string; readonly companyId: string | null; readonly siteId: string | null; readonly authorId: string | null },
  plan: MentionPlan,
): Promise<void> {
  if (plan.written.length === 0) return
  await tools.tx.chatMention.createMany({ data: plan.written.map((userId) => ({ id: newId(), threadId: message.threadId, messageId: message.id, partyId: message.partyId, userId, createdAt: tools.now })) })
  const where = { subject: message.recordId, companyId: message.companyId, siteId: message.siteId }
  for (const userId of plan.belled) {
    if (!plan.written.includes(userId) || userId === message.authorId) continue
    tools.emit(eventFor(userMentioned, { ...where, payload: { threadId: message.threadId, messageId: message.id, recordType: message.recordType, recordId: message.recordId, userId, authorId: message.authorId } }))
  }
}

/** The people each message names in a shared chat (ChatMention rows, read in the reader's own scope: the portal's own party's). */
export async function chatMentionIdsOf(client: FactoryClient | CommandTx, messageIds: readonly string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  if (messageIds.length === 0) return out
  for (const row of await client.chatMention.findMany({ where: { messageId: { in: [...messageIds] } }, select: { messageId: true, userId: true } })) out.set(row.messageId, [...(out.get(row.messageId) ?? []), row.userId])
  return out
}

/** The portal's faces of the people each message names (THE face rule): that chat's faces only; a hidden face never carries an id. */
export async function portalMentionFacesOf(reader: ChatReader, named: ReadonlyMap<string, readonly string[]>): Promise<Map<string, Face[]>> {
  const out = new Map<string, Face[]>()
  const ids = [...new Set([...named.values()].flat())]
  if (ids.length === 0) return out
  const book = await facesFor(reader, ids)
  for (const [messageId, userIds] of named) out.set(messageId, userIds.map((id) => book.of(id) ?? factoryFace(reader)))
  return out
}
