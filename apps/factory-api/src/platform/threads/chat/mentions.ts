import type { FastifyRequest } from 'fastify'
import { ValidationError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { eventFor } from '@nexus/factory-domain/events/define'
import { events as threadEvents } from '@nexus/factory-domain/threads/events'
import { chatS3Words, type ChatDoor } from '@nexus/factory-domain/threads/chat/s3-words'
import { uniqueIds } from '@nexus/factory-domain/threads/rules'
import type { FactoryClient } from '@nexus/factory-db'
import type { CommandCaller, CommandTools, CommandTx } from '../../../core/command'
import { personReads } from '../followers'
import { wallScopeOf, type WallScope } from '../records'
import type { FaceView } from './s3-contract'
import { isChatRecordType } from './s3-contract'
import { chatPeopleOf, chatReaderOf, facesOf, hiddenFace, inTenant, openChat, type ChatReader } from './stand-ins'

/**
 * owr-s1-3 s3.2 — @ mentions in the SHARED chat (LF2 plan.md § 1 group 2; S1-contract § 4 "Mentions"; the prototype's composer @,
 * chat.js): a reply of ours that the customer reads (POST /threads/:type/:id/replies) and a portal post (POST /portal/threads/:type/
 * :id/messages) may name people, `mentions: uuid[]` (≤ 20). The office's internal notes keep their own mentions (MessageMention, the
 * Message guard "only an internal note mentions people" stays as it is: D4 a): a shared message's are ChatMention rows.
 *
 *   the check   each id must be `mentionable` in the chat's people read (server A's `chatPeople`; ./stand-ins chatPeopleOf until
 *               owr-s1-1 lands): a person of the chat, not the writer, and never a hidden face — on the portal an office person not
 *               given to the brand is "The factory", never offered, never told. Anyone else (another customer's person, an office
 *               person outside a group, a made-up id) → 400 refusal/MENTION_NOT_IN_CHAT ("Not in the list? Add the person first.")
 *               and NOTHING is posted: a mention never opens a chat to a person outside it.
 *   the write   one ChatMention per person in the post's own command (partyId = the message's when shared — the guard's rule), and
 *               `thread.user_mentioned` for each OFFICE person who may read the chat (the bell, as office notes do); a portal person
 *               gets the @ badge only (the chat list's `mentioned`; no portal bell or mail: the lead's open question 1).
 *   the answer  the office's messageView.mentions (user ids, the office's), the portal's partnerMessageView.mentions (faces of that
 *               chat only, through the face rule: a hidden face never carries an id).
 */

const [, userMentioned] = threadEvents

/** 400 refusal/MENTION_NOT_IN_CHAT in the door's words; nothing was written. */
export function mentionNotInChat(door: ChatDoor, locale: string | null | undefined, index: number): ValidationError {
  const words = chatS3Words('MENTION_NOT_IN_CHAT', door, locale)
  return new ValidationError(words, [{ path: 'refusal/MENTION_NOT_IN_CHAT', message: words }, { path: `body/mentions/${index}`, message: words }])
}

/**
 * What is wrong with the people a shared post names (throws the refusal; returns the checked ids). The chat is opened as the writer
 * reads it first (its walls); a record that is no chat names nobody.
 */
export async function chatMentionProblems(request: CommandCaller | FastifyRequest, record: { readonly type: string; readonly id: string }, userIds: readonly string[] | undefined): Promise<string[]> {
  const ids = uniqueIds(userIds)
  if (ids.length === 0) return []
  const reader = chatReaderOf(request)
  const locale = reader.door === 'portal' ? reader.caller.session.person.locale : 'en'
  if (!isChatRecordType(record.type)) throw mentionNotInChat(reader.door, locale, 0)
  const opened = await openChat(reader, { type: record.type, id: record.id })
  const { mentionable } = await chatPeopleOf(reader, opened.key, opened.partyId)
  const outside = ids.findIndex((id) => !mentionable.has(id))
  if (outside >= 0) throw mentionNotInChat(reader.door, locale, outside)
  return ids
}

/**
 * The office people among the named who may read the chat (their live roles, the walls of its thread: personReads → mayOnThread with
 * the thread's own scope, A's group wall included once it lands). Read in the tenant's scope BEFORE a portal post's command (the
 * partner role reads no role assignment); the bell goes to these only.
 */
export async function belledOf(request: CommandCaller | FastifyRequest, record: { readonly type: string; readonly id: string }, userIds: readonly string[], now: Date): Promise<string[]> {
  if (userIds.length === 0) return []
  const reader = chatReaderOf(request)
  return inTenant(reader, async (client) => {
    const thread = await client.thread.findFirst({ where: { recordType: record.type, recordId: record.id }, select: { id: true, recordType: true, recordId: true, companyId: true, siteId: true, partyId: true } })
    if (!thread) return []
    return belledIn(client, reader.door === 'office' ? reader.context.tenantId : reader.caller.context.tenantId, userIds, await wallScopeOf(client, thread), record.type, now)
  })
}

/** The ACTIVE office people among these who may read a thread of this scope (their live roles): a portal person is never belled. */
export async function belledIn(client: FactoryClient | CommandTx, tenantId: string, userIds: readonly string[], scope: WallScope, recordType: string, now: Date): Promise<string[]> {
  if (userIds.length === 0) return []
  const office = await client.user.findMany({ where: { id: { in: [...userIds] }, audience: 'OFFICE', status: 'ACTIVE' }, select: { id: true } })
  const told: string[] = []
  for (const person of office) if (await personReads(client, tenantId, person.id, scope, now, recordType)) told.push(person.id)
  return told
}

/**
 * Inside the post's command: one ChatMention per named person (checked first: chatMentionProblems), and the bell event for the office
 * people `belled` names (belledOf). The writer is never named by themselves (the check leaves them out).
 */
export async function writeChatMentions(
  tools: Pick<CommandTools, 'tx' | 'now' | 'emit'>,
  message: { readonly id: string; readonly threadId: string; readonly partyId: string | null; readonly recordType: string; readonly recordId: string; readonly companyId: string | null; readonly siteId: string | null; readonly authorId: string | null },
  userIds: readonly string[],
  belled: readonly string[],
): Promise<void> {
  if (userIds.length === 0) return
  await tools.tx.chatMention.createMany({ data: userIds.map((userId) => ({ id: newId(), threadId: message.threadId, messageId: message.id, partyId: message.partyId, userId, createdAt: tools.now })) })
  const where = { subject: message.recordId, companyId: message.companyId, siteId: message.siteId }
  for (const userId of belled) {
    if (!userIds.includes(userId)) continue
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

/** The portal's faces of the people each message names: that chat's faces only; a hidden face never carries an id. */
export async function portalMentionFacesOf(reader: ChatReader, named: ReadonlyMap<string, readonly string[]>): Promise<Map<string, FaceView[]>> {
  const out = new Map<string, FaceView[]>()
  const ids = [...new Set([...named.values()].flat())]
  if (ids.length === 0) return out
  const faces = await facesOf(reader, ids)
  const company = reader.door === 'portal' ? reader.caller.session.company.name : null
  for (const [messageId, userIds] of named) out.set(messageId, userIds.map((id) => faces.get(id) ?? hiddenFace(company)))
  return out
}
