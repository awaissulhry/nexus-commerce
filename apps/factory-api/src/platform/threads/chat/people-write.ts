import type { FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can, type Actor, type ScopedRecord } from '@nexus/factory-domain/core/permissions'
import { eventFor } from '@nexus/factory-domain/events/define'
import { PARTIES_VIEW } from '@nexus/factory-domain/parties/permissions'
import { isChatRecordType, kindOfChat, type ChatKind, type ChatRecordType } from '@nexus/factory-domain/threads/chat/conversations'
import { mayManagePeople } from '@nexus/factory-domain/threads/chat/rules'
import { CHAT_WORDS } from '@nexus/factory-domain/threads/chat/words'
import { events as threadEvents } from '@nexus/factory-domain/threads/events'
import { addedReason } from '@nexus/factory-domain/threads/followers'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { systemCallerOf } from '../../files/files'
import { followInCommand, type FollowedRecord } from '../followers'
import { orderWallHolds } from '../order-wall'
import { openPartnerRecord } from '../partner/service'
import { writeQuietLine } from '../quiet-lines'
import { livePartyOf, mayOnThread, orderMadeOf, type WallScope } from '../records'
import { contextOf, officeRecord } from '../threads'
import { officeGroupOf, pickListIds, portalGroupOf, portalWriterOf, type OpenedGroup } from './groups'
import { officeChatPeople, portalChatPeople, type ChatKeyRef, type ChatPeopleAnswer } from './people'
import { chatRefusal, OFFICE_DOOR, type RefusedDoor } from './refusals'
import { serverClock } from '../../../core/time'
import { designersAmong } from './known-people' // the designer's wall
import { isFloorBridge } from './bridge-walls' // session 5 N23: a chat with the floor is the office's to shape

/**
 * The people of a chat, written (owr- S1 THE CHAT, owr-s1-2 step 2; LF2 plan/S1-contract.md § 3; core.js mayPeople / memberAdd /
 * memberRemove 487, 661-668; D11 line 6; the rules: factory-domain threads/chat/rules mayManagePeople).
 *
 *   POST   /chat/threads/:recordType/:recordId/people            { userId }   add (office)     · + portal twin
 *   DELETE /chat/threads/:recordType/:recordId/people/:userId                 take out (office) · + portal twin
 *
 * For a ChatGroup, a SalesOrder or a PortalOrderRequest (a General has everybody: 409 GENERAL_HAS_EVERYBODY). The chat is opened with its
 * walls first (out of reach: 404 "Chat not found." — the order wall, the group wall, the partner view), then the rights (403), then the
 * person: only from the pick list of the chat's customer — its active portal people + the owner's pool (400 NOT_IN_PICK_LIST: never a
 * person of another customer, never a factory person not given to the brand). Written:
 *
 *   an office person → an order:   a RecordFollower of the order (reason ADDED, the adder named: followInCommand; the order wall's ONE
 *                                  source of "on the order"); out = the follow rows of the order and its request removed (audited,
 *                                  thread.followers_changed, as one's own unfollow)
 *   a portal person → an order:    an OrderPortalPerson row (out: ended, never deleted)
 *   anybody → a group:             a ChatGroupMember row (out: ended, never deleted); the group's maker never goes (409 MAKER_STAYS); a
 *                                  deleted group is not found (owr-s1-l48: the group wall)
 *
 * Each act also writes ONE quiet line (quiet.personAdded / quiet.personTakenOut, args { by, actorId, whom }: the feeds answer `whom` as a
 * face, never as an argument on the portal). Already in (or already out): 200, nothing written. The answer is the chat's ONE people read.
 * The office writes as itself; a portal buyer's acts are written in the tenant's scope AFTER its own checks (the partner role holds no
 * grant on office follow rows and cannot end a group member row), each row and audit row naming the buyer as who did it.
 */

type Reader = FactoryClient | CommandTx

const followerAdded = threadEvents.find((event) => event.type === 'thread.follower_added')!
const followersChanged = threadEvents.find((event) => event.type === 'thread.followers_changed')!
const notFound = (): NotFoundError => new NotFoundError(CHAT_WORDS.CHAT_NOT_FOUND.en, CHAT_WORDS.CHAT_NOT_FOUND.it)

/** A chat opened for a people write: its kind, its scope, its group (a group's) and the pair of an order (its order and requests). */
interface OpenedChat {
  readonly type: ChatRecordType
  readonly id: string
  readonly kind: ChatKind
  readonly scope: WallScope
  readonly partyId: string
  readonly group: OpenedGroup | null
  readonly pair: { readonly orderIds: string[]; readonly requestIds: string[] }
}

/** The order and the requests it came from, or the request and the order it became (both ways, as "on the order"). */
async function pairOf(client: Reader, type: ChatRecordType, id: string): Promise<OpenedChat['pair']> {
  if (type === 'SalesOrder') return { orderIds: [id], requestIds: (await client.portalOrderRequest.findMany({ where: { salesOrderId: id }, select: { id: true } })).map((row) => row.id) }
  if (type === 'PortalOrderRequest') {
    const request = await client.portalOrderRequest.findUnique({ where: { id }, select: { salesOrderId: true } })
    return { orderIds: request?.salesOrderId ? [request.salesOrderId] : [], requestIds: [id] }
  }
  return { orderIds: [], requestIds: [] }
}

/** The office's chat with its walls (404 out of reach); a General only of a customer it views. */
async function officeChatOf(client: Reader, context: OfficeContext, key: ChatKeyRef): Promise<OpenedChat> {
  if (!isChatRecordType(key.type) || !isUuid(key.id)) throw notFound()
  const type: ChatRecordType = key.type
  const actor = actorOf(context)
  const kind = kindOfChat(type)
  if (kind === 'GROUP') {
    const group = await officeGroupOf(client, actor, key.id)
    return { type, id: key.id, kind, scope: group.scope, partyId: group.partyId, group, pair: { orderIds: [], requestIds: [] } }
  }
  let scope: WallScope
  try {
    scope = (await officeRecord(client, { type, id: key.id })).scope
  } catch (error) {
    if (error instanceof NotFoundError) throw notFound()
    throw error
  }
  if (!mayOnThread(actor, THREADS_READ, type, scope) || !scope.partyId) throw notFound()
  if (kind === 'GENERAL') {
    const party = await client.party.findFirst({ where: { id: key.id, roles: { hasSome: ['CUSTOMER', 'BRAND'] } }, select: { id: true } })
    if (!party || !can(actor, PARTIES_VIEW, scope)) throw notFound()
  } else {
    if (!(await orderWallHolds(client, context, { type, id: key.id }, scope))) throw notFound()
    if (type === 'PortalOrderRequest' && (await client.portalOrderRequest.findUnique({ where: { id: key.id }, select: { status: true } }))?.status === 'DRAFT') throw notFound() // a draft has no office chat
  }
  return { type, id: key.id, kind, scope, partyId: scope.partyId, group: null, pair: await pairOf(client, type, key.id) }
}

/** The portal's chat through its partner view (404 out of reach), in the partner scope. */
async function portalChatOf(client: FactoryClient, request: FastifyRequest, key: ChatKeyRef): Promise<OpenedChat> {
  if (!isChatRecordType(key.type) || !isUuid(key.id)) throw notFound()
  const type: ChatRecordType = key.type
  const { caller, reader } = portalWriterOf(request)
  const kind = kindOfChat(type)
  if (kind === 'GROUP') {
    const group = await portalGroupOf(client, caller, reader, key.id)
    return { type, id: key.id, kind, scope: group.scope, partyId: group.partyId, group, pair: { orderIds: [], requestIds: [] } }
  }
  let scope: ScopedRecord
  try {
    scope = (await openPartnerRecord(client, caller, { type, id: key.id }, reader)).scope
  } catch (error) {
    if (error instanceof NotFoundError) throw notFound()
    throw error
  }
  return { type, id: key.id, kind, scope: { companyId: scope.companyId ?? null, siteId: null, partyId: caller.context.partyId }, partyId: caller.context.partyId, group: null, pair: await pairOf(client, type, key.id) }
}

/** The refusals before any write: General has everybody, the rights (a deleted group never opens: the group wall, owr-s1-l48). */
function assertMayWrite(chat: OpenedChat, actor: Actor, you: string, door: RefusedDoor): void {
  if (chat.kind === 'GENERAL') throw chatRefusal('GENERAL_HAS_EVERYBODY', door)
  if (!mayManagePeople(actor, chat.kind, chat.scope, chat.group ? { createdById: chat.group.createdById, deleted: chat.group.deleted } : null, you)) throw new ForbiddenError()
}

const pairWhere = (pair: OpenedChat['pair']) => [
  ...(pair.orderIds.length > 0 ? [{ recordType: 'SalesOrder', recordId: { in: pair.orderIds } }] : []),
  ...(pair.requestIds.length > 0 ? [{ recordType: 'PortalOrderRequest', recordId: { in: pair.requestIds } }] : []),
]

/** The record a write names (its company and site, the live party of its office scope). */
const followedOf = (chat: OpenedChat): FollowedRecord => ({ type: chat.type, id: chat.id, companyId: chat.scope.companyId ?? null, siteId: chat.scope.siteId ?? null, livePartyId: livePartyOf(chat.scope) })

/** ADD, in a command of the office (as itself) or of the tenant's system (a portal buyer's act): true when something was written. */
async function addInCommand(tools: CommandTools, chat: OpenedChat, person: { readonly id: string; readonly audience: 'OFFICE' | 'PARTNER' }, byId: string): Promise<boolean> {
  const { tx, now } = tools
  if (chat.kind === 'GROUP') {
    const open = await tx.chatGroupMember.findFirst({ where: { groupId: chat.id, userId: person.id, endedAt: null }, select: { id: true } })
    if (open) return false
    const id = newId()
    await tx.chatGroupMember.create({ data: { id, groupId: chat.id, partyId: chat.partyId, userId: person.id, addedById: byId, addedAt: now }, select: { id: true } })
    tools.audit({ action: 'threads.chatPeople.add', recordType: 'ChatGroupMember', recordId: id, companyId: chat.scope.companyId ?? null, after: { groupId: chat.id, userId: person.id, byId } })
    return true
  }
  if (person.audience === 'PARTNER') {
    const open = await tx.orderPortalPerson.findFirst({ where: { userId: person.id, endedAt: null, OR: pairWhere(chat.pair) }, select: { id: true } })
    if (open) return false
    const id = newId()
    await tx.orderPortalPerson.create({ data: { id, recordType: chat.type, recordId: chat.id, partyId: chat.partyId, userId: person.id, addedById: byId, addedAt: now }, select: { id: true } })
    tools.audit({ action: 'threads.chatPeople.add', recordType: 'OrderPortalPerson', recordId: id, companyId: chat.scope.companyId ?? null, after: { recordType: chat.type, recordId: chat.id, userId: person.id, byId } })
    return true
  }
  // An office person: the order's follow row (the order wall's one source). Already following the order or its request: in already.
  // A row they made themselves may be no key to the order (modules/sales/orders/on-the-order.ts): the office's is asked for beside it.
  const follows = await tx.recordFollower.findMany({ where: { userId: person.id, partyId: null, OR: pairWhere(chat.pair) }, select: { createdById: true } })
  if (follows.some((row) => row.createdById !== person.id)) return false
  const followed = followedOf(chat)
  const reason = addedReason(person.id, byId)
  const added = await followInCommand(tools, followed, person.id, reason, byId)
  if (added && reason === 'ADDED') tools.emit(eventFor(followerAdded, { subject: chat.id, companyId: followed.companyId, siteId: followed.siteId, payload: { recordType: chat.type, recordId: chat.id, userId: person.id, byId } }))
  return added
}

/** TAKE OUT, in a command as above: true when something was written. The group's maker never goes (refused before). */
async function takeOutInCommand(tools: CommandTools, chat: OpenedChat, person: { readonly id: string; readonly audience: 'OFFICE' | 'PARTNER' }, byId: string): Promise<boolean> {
  const { tx, now } = tools
  if (chat.kind === 'GROUP') {
    const open = await tx.chatGroupMember.findMany({ where: { groupId: chat.id, userId: person.id, endedAt: null }, select: { id: true } })
    for (const row of open) {
      await tx.chatGroupMember.update({ where: { id: row.id }, data: { endedAt: now, endedById: byId }, select: { id: true } })
      tools.audit({ action: 'threads.chatPeople.takeOut', recordType: 'ChatGroupMember', recordId: row.id, companyId: chat.scope.companyId ?? null, before: { ended: false }, after: { ended: true, userId: person.id, byId } })
    }
    return open.length > 0
  }
  const portal = await tx.orderPortalPerson.findMany({ where: { userId: person.id, endedAt: null, OR: pairWhere(chat.pair) }, select: { id: true } })
  for (const row of portal) {
    await tx.orderPortalPerson.update({ where: { id: row.id }, data: { endedAt: now, endedById: byId }, select: { id: true } })
    tools.audit({ action: 'threads.chatPeople.takeOut', recordType: 'OrderPortalPerson', recordId: row.id, companyId: chat.scope.companyId ?? null, before: { ended: false }, after: { ended: true, userId: person.id, byId } })
  }
  const follows = await tx.recordFollower.findMany({ where: { userId: person.id, partyId: null, OR: pairWhere(chat.pair) }, select: { id: true, recordType: true, recordId: true, reason: true, muted: true } })
  for (const row of follows) {
    await tx.recordFollower.delete({ where: { id: row.id } })
    // As one's own unfollow (followers.ts): the audit row names whose follow went; the record's people read again (live).
    tools.audit({ action: 'threads.unfollow', recordType: 'RecordFollower', recordId: row.id, companyId: chat.scope.companyId ?? null, siteId: chat.scope.siteId ?? null, before: { reason: row.reason, muted: row.muted }, after: { following: false, recordType: row.recordType, recordId: row.recordId, userId: person.id, byId } })
    tools.emit(eventFor(followersChanged, { subject: row.recordId, companyId: chat.scope.companyId ?? null, siteId: chat.scope.siteId ?? null, payload: { recordType: row.recordType, recordId: row.recordId, partyId: livePartyOf(chat.scope) } }))
  }
  return portal.length + follows.length > 0
}

/** The person to add or take out, read in the tenant's scope: an office or portal person (unknown: not in the pick list). */
async function personOf(db: Reader, userId: string): Promise<{ id: string; audience: 'OFFICE' | 'PARTNER' } | null> {
  if (!isUuid(userId)) return null
  const user = await db.user.findUnique({ where: { id: userId }, select: { id: true, audience: true } })
  return user ? { id: user.id, audience: user.audience === 'PARTNER' ? 'PARTNER' : 'OFFICE' } : null
}

type Act = 'ADD' | 'TAKE_OUT'

/** The write itself, in ONE command of `writer` (the office as itself, or the tenant's system for a portal buyer), with its quiet line. */
async function writePeople(writer: CommandCaller, act: Act, chat: OpenedChat, person: { readonly id: string; readonly audience: 'OFFICE' | 'PARTNER' }, byId: string, idempotencyKey?: string): Promise<void> {
  await command(writer, { name: act === 'ADD' ? 'threads.chatPeople.add' : 'threads.chatPeople.takeOut', idempotencyKey, input: { recordType: chat.type, recordId: chat.id, userId: person.id, byId } }, async (tools) => {
    const wrote = act === 'ADD' ? await addInCommand(tools, chat, person, byId) : await takeOutInCommand(tools, chat, person, byId)
    if (!wrote) {
      tools.audit({ action: act === 'ADD' ? 'threads.chatPeople.alreadyIn' : 'threads.chatPeople.alreadyOut', recordType: chat.type, recordId: chat.id, companyId: chat.scope.companyId ?? null, after: { userId: person.id, byId } })
      return null
    }
    // ONE quiet line on the chat (a draft request stays silent: writeQuietLine); `by` from who did it (a portal person: the customer).
    await writeQuietLine(tools, { record: { type: chat.type as 'SalesOrder' | 'PortalOrderRequest' | 'ChatGroup', id: chat.id }, eventKey: act === 'ADD' ? 'quiet.personAdded' : 'quiet.personTakenOut', eventArgs: { whom: person.id }, actorId: byId })
    return null
  })
}

/** The checks common to both doors once the chat is open: the maker stays, the person is in the pick list (adds only). */
async function checkedPerson(db: Reader, act: Act, chat: OpenedChat, userId: string, door: RefusedDoor): Promise<{ id: string; audience: 'OFFICE' | 'PARTNER' }> {
  if (act === 'TAKE_OUT' && chat.group && chat.group.createdById === userId) throw chatRefusal('MAKER_STAYS', door)
  const person = await personOf(db, userId)
  if (act === 'ADD' && (!person || !(await pickListIds(db, chat.partyId, door.door)).includes(person.id))) throw chatRefusal('NOT_IN_PICK_LIST', door)
  // The designer's wall: who of our designers works on an order is the office's pick — the customer neither adds nor takes one out.
  if (door.door === 'PORTAL' && person?.audience === 'OFFICE' && (await designersAmong(db, [person.id], { partyId: chat.partyId }, serverClock.now())).size > 0) throw chatRefusal('NOT_IN_PICK_LIST', door)
  if (!person) throw chatRefusal('NOT_IN_PICK_LIST', door)
  return person
}

/** Whose people are changed: a sent order that is an order now has its people on the order (a page read before says the old one). */
const peoplePlaceOf = async (client: Reader, key: ChatKeyRef): Promise<ChatKeyRef> => (await orderMadeOf(client, key)) ?? key

function officeOf(caller: CommandCaller): OfficeContext {
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  return context
}

async function officeAct(caller: CommandCaller, act: Act, asked: ChatKeyRef, userId: string, idempotencyKey?: string): Promise<ChatPeopleAnswer> {
  const context = officeOf(caller)
  const key = await caller.withClient((client) => peoplePlaceOf(client, asked))
  const actor = actorOf(context)
  const { chat, person } = await caller.withClient(async (client) => {
    const opened = await officeChatOf(client, context, key)
    assertMayWrite(opened, actor, context.actorId, OFFICE_DOOR)
    return { chat: opened, person: await checkedPerson(client, act, opened, userId, OFFICE_DOOR) }
  })
  await writePeople(caller, act, chat, person, context.actorId, idempotencyKey)
  return officeChatPeople(caller, key)
}

async function portalAct(request: FastifyRequest, act: Act, asked: ChatKeyRef, userId: string, idempotencyKey?: string): Promise<ChatPeopleAnswer> {
  const { caller, reader } = portalWriterOf(request)
  const door: RefusedDoor = { door: 'PORTAL', locale: caller.session.person.locale }
  const key = await request.withClient((client) => peoplePlaceOf(client, asked))
  const chat = await request.withClient(async (client) => {
    const opened = await portalChatOf(client, request, key)
    assertMayWrite(opened, caller.actor, caller.context.actorId, door)
    return opened
  })
  // Session 5 N23: who is in a chat with the floor is the office's pick (read in the person's tenant scope, after the checks above).
  if (chat.kind === 'GROUP' && (await reader.inTenant((db) => isFloorBridge(db, chat.id)))) throw chatRefusal('BRIDGE_OFFICE_PICKS', door)
  // The person and the pick list in the person's tenant scope (the partner role reads no pool and no office person), after the checks.
  const person = await reader.inTenant((db) => checkedPerson(db, act, chat, userId, door))
  await writePeople(systemCallerOf(request)(caller.context.tenantId), act, chat, person, caller.context.actorId, idempotencyKey)
  return portalChatPeople(request, key)
}

/** POST /chat/threads/:recordType/:recordId/people (office). */
export const officeAddPerson = (caller: CommandCaller, key: ChatKeyRef, userId: string, idempotencyKey?: string): Promise<ChatPeopleAnswer> => officeAct(caller, 'ADD', key, userId, idempotencyKey)
/** DELETE /chat/threads/:recordType/:recordId/people/:userId (office). */
export const officeTakeOutPerson = (caller: CommandCaller, key: ChatKeyRef, userId: string, idempotencyKey?: string): Promise<ChatPeopleAnswer> => officeAct(caller, 'TAKE_OUT', key, userId, idempotencyKey)
/** POST /portal/chat/threads/:recordType/:recordId/people (portal). */
export const portalAddPerson = (request: FastifyRequest, key: ChatKeyRef, userId: string, idempotencyKey?: string): Promise<ChatPeopleAnswer> => portalAct(request, 'ADD', key, userId, idempotencyKey)
/** DELETE /portal/chat/threads/:recordType/:recordId/people/:userId (portal). */
export const portalTakeOutPerson = (request: FastifyRequest, key: ChatKeyRef, userId: string, idempotencyKey?: string): Promise<ChatPeopleAnswer> => portalAct(request, 'TAKE_OUT', key, userId, idempotencyKey)
