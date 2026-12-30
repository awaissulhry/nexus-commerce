import type { FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { inWords, ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { PARTIES_VIEW } from '@nexus/factory-domain/parties/permissions'
import type { GroupIcon, GroupTone } from '@nexus/factory-domain/threads/chat/conversations'
import type { Face, FaceReader } from '@nexus/factory-domain/threads/chat/faces'
import { CHAT_GROUP_RECORD } from '@nexus/factory-domain/threads/chat/group-wall'
import { PORTAL_CHAT_GROUPS_MANAGE, PORTAL_CHAT_GROUPS_START, THREADS_GROUPS_MANAGE, THREADS_GROUPS_MANAGE_OWN } from '@nexus/factory-domain/threads/chat/permissions'
import { cleanGroupName, factoryWrote, groupDeleteAnswer, mayRenameGroup } from '@nexus/factory-domain/threads/chat/rules'
import { CHAT_WORDS } from '@nexus/factory-domain/threads/chat/words'
import { partnerThreadWords } from '@nexus/factory-domain/threads/partner/rules'
import { uniqueIds } from '@nexus/factory-domain/threads/rules'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { CUSTOMER_NOT_FOUND } from '../../../modules/people/by-customer/by-customer'
import { factoryPeopleOf } from '../../../modules/people/by-customer/given'
import { partnerCallerOf, partnerReaderOf, type PartnerCaller } from '../../search/partner/session'
import type { PartnerReader } from '../../search/partner/view'
import { openPartnerRecord } from '../partner/service'
import { groupFactsOf, mayOnThread, type WallScope } from '../records'
import { contextOf, officeRecord } from '../threads'
import { conversationRowOf, officeRowReader, portalRowReader, unreadOf, type ChatRowReader, type ConversationRow } from './conversations'
import { noTakenOutMail } from './deleted'
import { facesOf } from './faces'
import { designersAmong } from './known-people' // the designer's wall
import { chatRefusal, OFFICE_DOOR, type RefusedDoor } from './refusals'
import { isFloorBridge } from './bridge-walls' // session 5 N23: a chat with the floor is the office's to shape

/**
 * Chat groups (owr- S1 THE CHAT, owr-s1-2 step 1; LF2 plan/S1-contract.md § 3; R25; D2 a; the rules: factory-domain threads/chat/rules).
 *
 *   GET    /chat/pick-list?partyId=          office · threads.groups.manageOwn — who may be put in a chat of this customer: its ACTIVE
 *                                            portal people + the owner's pool for it (PartyOfficePerson)
 *   GET    /portal/chat/pick-list            portal · portal.chatGroups.manage — its own people + the pool (never a hidden face)
 *   POST   /chat/groups                      office · threads.groups.manageOwn — a group of a CUSTOMER or BRAND party the reader reaches
 *                                            (the web's Customer select reads today's GET /parties: no new route); the maker is in it,
 *                                            `people` only from the pick list
 *   POST   /portal/chat/groups               portal · portal.chatGroups.manage — the same on its own party; or (owr-s1-c5, finish audit
 *                                            CHAT row 10) portal.chatGroups.start — every customer role: a group of its own party with
 *                                            ONLY its maker (no pick list: any `people` = 400 NOT_IN_PICK_LIST); the route asks
 *                                            threads.read, the handler one of the two rights (else 403)
 *   PATCH  /chat/groups/:groupId (+ portal)  name · tone · icon · picture (a PHOTO of this group, available); who: the owner any, the
 *                                            maker its own; `version`
 *   DELETE /chat/groups/:groupId (+ portal)  a mark (deletedAt, deletedById once): the thread and its messages stay; who: the owner any,
 *                                            the buyer its own group only before the factory wrote in it; `version`
 *
 * Out of reach = 404 "Chat not found." (another customer's group, a group outside D2 a: the group wall inside mayOnThread, the group's
 * partner view on the portal); a customer the office may not reach = 404 "Customer not found.". A deleted group is not found (owr-s1-l48:
 * the group wall); a change racing its delete: 409 GROUP_DELETED. Every act writes one audit row (`threads.chatGroup.create` / `.change` / `.delete`), never a person's words beyond the
 * group's own name. The portal writes in the person's own scope (the partner role makes, renames and marks its party's groups and adds
 * their people; the guards of …_owr_chat_rest_guards hold the same), never in an office preview.
 */

type Reader = FactoryClient | CommandTx

export interface GroupInput {
  readonly name: string
  readonly tone?: GroupTone | undefined
  readonly icon?: GroupIcon | undefined
  readonly people?: readonly string[] | undefined
}
export interface GroupChange {
  readonly version: number
  readonly name?: string | undefined
  readonly tone?: GroupTone | undefined
  readonly icon?: GroupIcon | undefined
  readonly photoFileId?: string | null | undefined
}
export interface GroupAnswer {
  readonly group: { readonly key: { readonly recordType: 'ChatGroup'; readonly recordId: string }; readonly version: number }
  readonly row: ConversationRow | null
}

/** A group as a write reads it: its facts, its scope with the group's facts (the group wall's), its version. */
export interface OpenedGroup {
  readonly id: string
  readonly partyId: string
  readonly companyId: string | null
  readonly createdById: string
  readonly deleted: boolean
  readonly version: number
  readonly scope: WallScope
}

const notFound = (): NotFoundError => new NotFoundError(CHAT_WORDS.CHAT_NOT_FOUND.en, CHAT_WORDS.CHAT_NOT_FOUND.it)
const unique = (values: readonly (string | null | undefined)[]): string[] => [...new Set(values.filter((value): value is string => typeof value === 'string' && isUuid(value)))]

// ---- reading a group and a customer for a write ----------------------------------------------------------------------------------

/** The group as the office reads it: the group wall first (mayOnThread over the resolver's scope), else 404. */
export async function officeGroupOf(client: Reader, actor: Actor, groupId: string): Promise<OpenedGroup> {
  if (!isUuid(groupId)) throw notFound()
  let scope: WallScope
  try {
    scope = (await officeRecord(client, { type: CHAT_GROUP_RECORD, id: groupId })).scope
  } catch (error) {
    if (error instanceof NotFoundError) throw notFound()
    throw error
  }
  if (!mayOnThread(actor, THREADS_READ, CHAT_GROUP_RECORD, scope)) throw notFound()
  return groupRowOf(client, groupId, scope)
}

/** The group as the portal person reads it: its partner view first (the group wall), else 404; in the partner scope. */
export async function portalGroupOf(client: FactoryClient, caller: PartnerCaller, reader: PartnerReader, groupId: string): Promise<OpenedGroup> {
  if (!isUuid(groupId)) throw notFound()
  try {
    await openPartnerRecord(client, caller, { type: CHAT_GROUP_RECORD, id: groupId }, reader)
  } catch (error) {
    if (error instanceof NotFoundError) throw notFound()
    throw error
  }
  const scope = (await groupFactsOf(client, [groupId])).get(groupId)
  if (!scope) throw notFound()
  return groupRowOf(client, groupId, scope)
}

async function groupRowOf(client: Reader, groupId: string, scope: WallScope): Promise<OpenedGroup> {
  const row = await client.chatGroup.findUnique({ where: { id: groupId }, select: { id: true, partyId: true, companyId: true, createdById: true, deletedAt: true, version: true } })
  if (!row) throw notFound()
  return { id: row.id, partyId: row.partyId, companyId: row.companyId, createdById: row.createdById, deleted: row.deletedAt !== null, version: row.version, scope }
}

/** A customer the office may start a group with: a CUSTOMER or BRAND party it views and holds a group right over; else 404. */
// Session 5 N23: exported — a chat with the floor (./bridges.ts) starts on the same customer, with the same rights.
export async function officeCustomerOf(client: Reader, actor: Actor, partyId: string): Promise<{ id: string; companyId: string | null }> {
  if (!isUuid(partyId)) throw new NotFoundError(CUSTOMER_NOT_FOUND)
  const party = await client.party.findFirst({ where: { id: partyId, roles: { hasSome: ['CUSTOMER', 'BRAND'] } }, select: { id: true, companyId: true } })
  const at = party ? { companyId: party.companyId, partyId: party.id } : null
  if (!party || !at || !can(actor, PARTIES_VIEW, at) || !(can(actor, THREADS_GROUPS_MANAGE_OWN, at) || can(actor, THREADS_GROUPS_MANAGE, at))) throw new NotFoundError(CUSTOMER_NOT_FOUND)
  return party
}

/**
 * The people who may be put in a chat of this customer (core.js pickList): its ACTIVE portal people and the owner's pool for it (open
 * PartyOfficePerson rows of ACTIVE office people). Read in the TENANT's scope (the partner role reads no pool and no office person):
 * the portal calls it only after its own check that the party is its own.
 * The designer's wall: `door` PORTAL — the customer never picks a factory designer (the office adds one; they come in with no contact).
 */
export async function pickListIds(db: Reader, partyId: string, door: RefusedDoor['door']): Promise<string[]> {
  const portal = await db.user.findMany({ where: { partyId, audience: 'PARTNER', status: 'ACTIVE' }, orderBy: [{ displayName: 'asc' }, { id: 'asc' }], select: { id: true } })
  const pool = (await factoryPeopleOf(db, partyId)).map((person) => person.userId)
  const designers = door === 'PORTAL' ? await designersAmong(db, pool, { partyId }, serverClock.now()) : new Set<string>()
  return unique([...pool.filter((userId) => !designers.has(userId)), ...portal.map((person) => person.id)])
}

/** The office reader of faces. */
const officeFaceReader = (context: OfficeContext): FaceReader => ({ door: 'OFFICE', userId: context.actorId, partyId: null, companyName: null })
const portalFaceReader = (caller: PartnerCaller): FaceReader => ({ door: 'PORTAL', userId: caller.context.actorId, partyId: caller.context.partyId, companyName: caller.session.company.name })
const portalDoor = (caller: PartnerCaller): RefusedDoor => ({ door: 'PORTAL', locale: caller.session.person.locale })

function officeOf(caller: CommandCaller): OfficeContext {
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  return context
}

/** A portal person who may write (never an office preview of the portal). */
export function portalWriterOf(request: FastifyRequest): { caller: PartnerCaller; reader: PartnerReader } {
  const caller = partnerCallerOf(request)
  if (caller.session.preview) throw new ForbiddenError(partnerThreadWords('PREVIEW', caller.session.person.locale, caller.session.company.name))
  return { caller, reader: partnerReaderOf(request, caller) }
}

// ---- the pick list ---------------------------------------------------------------------------------------------------------------

/** GET /chat/pick-list?partyId= (office). */
export async function officePickList(caller: CommandCaller, partyId: string): Promise<{ people: Face[] }> {
  const context = officeOf(caller)
  const actor = actorOf(context)
  return caller.withClient(async (client) => {
    const party = await officeCustomerOf(client, actor, partyId)
    const ids = await pickListIds(client, party.id, 'OFFICE')
    const book = await facesOf(client, officeFaceReader(context), ids, serverClock.now())
    return { people: ids.flatMap((userId) => book.of(userId) ?? []) }
  })
}

/** GET /portal/chat/pick-list (portal): its own people and the pool — never a hidden face. */
export async function portalPickList(request: FastifyRequest): Promise<{ people: Face[] }> {
  const caller = partnerCallerOf(request)
  const reader = partnerReaderOf(request, caller)
  return reader.inTenant(async (db) => {
    const ids = await pickListIds(db, caller.context.partyId, 'PORTAL')
    const book = await facesOf(db, portalFaceReader(caller), ids, serverClock.now())
    return { people: ids.flatMap((userId) => book.of(userId) ?? []).filter((face) => !face.hidden) }
  })
}

// ---- the answer's row ------------------------------------------------------------------------------------------------------------

/**
 * The group's row for its reader after a write: its thread, its newest message the reader sees, the reader's unread. owr-s1-c4b's rule
 * (as the list): a quiet line may be the last line (it is never unread: unreadOf skips it).
 */
// Session 5 N23: exported — a chat with the floor answers with the same row (./bridges.ts).
export async function groupRow(client: Reader, rowReader: ChatRowReader, groupId: string): Promise<ConversationRow | null> {
  const office = rowReader.door === 'OFFICE'
  const thread = await client.thread.findFirst({ where: { recordType: CHAT_GROUP_RECORD, recordId: groupId }, select: { id: true } })
  const last = thread
    ? await client.message.findFirst({ where: { threadId: thread.id, AND: office ? [] : [{ audience: 'PARTNER' }, noTakenOutMail], hides: { none: { userId: rowReader.userId } } }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { id: true } })
    : null
  const counts = thread ? await unreadOf(client, office ? { userId: rowReader.userId, office, actor: rowReader.actor } : { userId: rowReader.userId, office }, [thread.id]) : new Map()
  return conversationRowOf(client, rowReader, { recordType: CHAT_GROUP_RECORD, recordId: groupId, threadId: thread?.id ?? null, lastMessageId: last?.id ?? null }, counts)
}

export const answerOf = (groupId: string, version: number, row: ConversationRow | null): GroupAnswer => ({ group: { key: { recordType: CHAT_GROUP_RECORD, recordId: groupId }, version }, row })

// ---- New group ---------------------------------------------------------------------------------------------------------------------

/** The people a new group starts with: the maker and the people asked (each from the pick list, else 400 NOT_IN_PICK_LIST). */
export function startingPeople(maker: string, asked: readonly string[] | undefined, picks: ReadonlySet<string>, door: RefusedDoor): string[] {
  const people = uniqueIds(asked).filter((userId) => userId !== maker)
  if (people.some((userId) => !picks.has(userId))) throw chatRefusal('NOT_IN_PICK_LIST', door)
  return [maker, ...people]
}

async function makeGroup(caller: CommandCaller, input: { readonly partyId: string; readonly companyId: string | null; readonly name: string; readonly tone: GroupTone; readonly icon: GroupIcon; readonly people: readonly string[]; readonly makerId: string }, idempotencyKey?: string): Promise<string> {
  const { result } = await command(caller, { name: 'threads.chatGroup.create', idempotencyKey, input: { ...input } }, async (tools) => {
    const id = newId()
    await tools.tx.chatGroup.create({ data: { id, companyId: input.companyId, partyId: input.partyId, name: input.name, tone: input.tone, icon: input.icon, createdById: input.makerId, createdAt: tools.now, updatedAt: tools.now }, select: { id: true } })
    await tools.tx.chatGroupMember.createMany({ data: input.people.map((userId) => ({ id: newId(), groupId: id, partyId: input.partyId, userId, addedById: input.makerId, addedAt: tools.now })) })
    tools.audit({ action: 'threads.chatGroup.create', recordType: 'ChatGroup', recordId: id, companyId: input.companyId, after: { partyId: input.partyId, name: input.name, tone: input.tone, icon: input.icon, people: [...input.people] } })
    return { id }
  })
  return result.id
}

/** POST /chat/groups (office). */
export async function createOfficeGroup(caller: CommandCaller, body: GroupInput & { readonly partyId: string }, idempotencyKey?: string): Promise<GroupAnswer> {
  const context = officeOf(caller)
  const actor = actorOf(context)
  const name = cleanGroupName(body.name)
  if (name === null) throw chatRefusal('GROUP_NAME', OFFICE_DOOR)
  const { party, picks } = await caller.withClient(async (client) => {
    const found = await officeCustomerOf(client, actor, body.partyId)
    return { party: found, picks: new Set(await pickListIds(client, found.id, 'OFFICE')) }
  })
  const people = startingPeople(context.actorId, body.people, picks, OFFICE_DOOR)
  // owr-b-42 (plan row 14; the Owner's end list 12, his yes 2026-12-02): a customer of EVERY company (no company of its own) gives its
  // new group the company of the page it is made on (the office web sends it: x-factory-company), as an order of that customer is
  // one company's — so another company's people do not see it. The maker must hold the group right in THAT company too. No page
  // company (a session with none): no company, as before. The customer's General stays the customer's one line (not touched).
  const companyId = party.companyId ?? context.companyId ?? null
  if (companyId !== party.companyId) {
    const at = { companyId, partyId: party.id }
    if (!(can(actor, THREADS_GROUPS_MANAGE_OWN, at) || can(actor, THREADS_GROUPS_MANAGE, at))) throw new NotFoundError(CUSTOMER_NOT_FOUND)
  }
  const groupId = await makeGroup(caller, { partyId: party.id, companyId, name, tone: body.tone ?? 'blue', icon: body.icon ?? 'users', people, makerId: context.actorId }, idempotencyKey)
  return answerOf(groupId, 1, await caller.withClient((client) => groupRow(client, officeRowReader(context), groupId)))
}

/**
 * POST /portal/chat/groups (portal): a group of its own party, made in the person's own scope. The buyer (portal.chatGroups.manage)
 * picks its people from the pick list; anyone else of the customer (portal.chatGroups.start, owr-s1-c5) starts it alone: no pick
 * list is read, so every asked person is NOT_IN_PICK_LIST. Neither right: 403.
 */
export async function createPortalGroup(request: FastifyRequest, body: GroupInput, idempotencyKey?: string): Promise<GroupAnswer> {
  const { caller, reader } = portalWriterOf(request)
  const door = portalDoor(caller)
  const partyId = caller.context.partyId
  const buyer = can(caller.actor, PORTAL_CHAT_GROUPS_MANAGE, { partyId })
  if (!buyer && !can(caller.actor, PORTAL_CHAT_GROUPS_START, { partyId })) throw new ForbiddenError()
  const name = cleanGroupName(body.name)
  if (name === null) throw chatRefusal('GROUP_NAME', door)
  const party = await request.withClient((client) => client.party.findUnique({ where: { id: partyId }, select: { id: true, companyId: true } }))
  if (!party) throw notFound()
  const picks = new Set(buyer ? await reader.inTenant((db) => pickListIds(db, partyId, 'PORTAL')) : [])
  const people = startingPeople(caller.context.actorId, body.people, picks, door)
  const groupId = await makeGroup(request as unknown as CommandCaller, { partyId, companyId: party.companyId, name, tone: body.tone ?? 'blue', icon: body.icon ?? 'users', people, makerId: caller.context.actorId }, idempotencyKey)
  return answerOf(groupId, 1, await request.withClient((client) => groupRow(client, portalRowReader(request, caller, reader), groupId)))
}

// ---- change a group ------------------------------------------------------------------------------------------------------------

async function changeGroup(caller: CommandCaller, group: OpenedGroup, actor: Actor, you: string, body: GroupChange, door: RefusedDoor, idempotencyKey?: string): Promise<number> {
  if (!mayRenameGroup(actor, group.scope, { createdById: group.createdById, deleted: group.deleted }, you)) throw chatRefusal('NOT_YOUR_GROUP', door)
  if (body.name === undefined && body.tone === undefined && body.icon === undefined && body.photoFileId === undefined) {
    throw new ValidationError('Change at least one thing of the group.', [{ path: 'body', ...inWords('Send a name, a tone, an icon or a picture.', 'Serve un nome, un colore, un’icona o un’immagine.') }], 'Cambia almeno una cosa del gruppo.')
  }
  const name = body.name === undefined ? undefined : cleanGroupName(body.name)
  if (name === null) throw chatRefusal('GROUP_NAME', door)
  if (body.photoFileId) {
    const photoId = body.photoFileId
    const photo = await caller.withClient((client) => client.storedFile.findUnique({ where: { id: photoId }, select: { kind: true, recordType: true, recordId: true, status: true, partyId: true } }))
    if (!photo || photo.kind !== 'PHOTO' || photo.recordType !== CHAT_GROUP_RECORD || photo.recordId !== group.id || photo.status !== 'AVAILABLE' || photo.partyId !== group.partyId) throw chatRefusal('GROUP_PHOTO', door)
  }
  const data = { ...(name !== undefined ? { name } : {}), ...(body.tone !== undefined ? { tone: body.tone } : {}), ...(body.icon !== undefined ? { icon: body.icon } : {}), ...(body.photoFileId !== undefined ? { photoFileId: body.photoFileId } : {}) }
  const { result } = await command(caller, { name: 'threads.chatGroup.change', idempotencyKey, input: { groupId: group.id, ...body }, record: { type: 'ChatGroup', id: group.id, expectedVersion: body.version } }, async (tools) => {
    const before = await tools.tx.chatGroup.findUniqueOrThrow({ where: { id: group.id }, select: { name: true, tone: true, icon: true, photoFileId: true, deletedAt: true } })
    if (before.deletedAt !== null) throw chatRefusal('GROUP_DELETED', door)
    await tools.tx.chatGroup.update({ where: { id: group.id }, data: { ...data, updatedAt: tools.now }, select: { id: true } })
    tools.audit({ action: 'threads.chatGroup.change', recordType: 'ChatGroup', recordId: group.id, companyId: group.companyId, before: { name: before.name, tone: before.tone, icon: before.icon, photoFileId: before.photoFileId }, after: data })
    return { version: tools.record!.version }
  })
  return result.version
}

/** PATCH /chat/groups/:groupId (office). */
export async function changeOfficeGroup(caller: CommandCaller, groupId: string, body: GroupChange, idempotencyKey?: string): Promise<GroupAnswer> {
  const context = officeOf(caller)
  const actor = actorOf(context)
  const group = await caller.withClient((client) => officeGroupOf(client, actor, groupId))
  const version = await changeGroup(caller, group, actor, context.actorId, body, OFFICE_DOOR, idempotencyKey)
  return answerOf(group.id, version, await caller.withClient((client) => groupRow(client, officeRowReader(context), group.id)))
}

/** PATCH /portal/chat/groups/:groupId (portal). */
export async function changePortalGroup(request: FastifyRequest, groupId: string, body: GroupChange, idempotencyKey?: string): Promise<GroupAnswer> {
  const { caller, reader } = portalWriterOf(request)
  const group = await request.withClient((client) => portalGroupOf(client, caller, reader, groupId))
  // Session 5 N23: the name and picture of a chat with the floor are the office's (read in the person's tenant scope, after the check above).
  if (await reader.inTenant((db) => isFloorBridge(db, group.id))) throw chatRefusal('BRIDGE_OFFICE_PICKS', portalDoor(caller))
  const version = await changeGroup(request as unknown as CommandCaller, group, caller.actor, caller.context.actorId, body, portalDoor(caller), idempotencyKey)
  return answerOf(group.id, version, await request.withClient((client) => groupRow(client, portalRowReader(request, caller, reader), group.id)))
}

// ---- delete a group --------------------------------------------------------------------------------------------------------------

/** Whether the factory wrote in the group (core.js mayDelTopic): every message of its thread, read in the TENANT's scope. */
async function factoryWroteIn(db: Reader, groupId: string): Promise<boolean> {
  const thread = await db.thread.findFirst({ where: { recordType: CHAT_GROUP_RECORD, recordId: groupId }, select: { id: true } })
  if (!thread) return false
  const messages = await db.message.findMany({ where: { threadId: thread.id }, select: { direction: true, authorKind: true, eventKey: true, eventArgs: true } })
  return factoryWrote(messages)
}

async function deleteGroup(caller: CommandCaller, group: OpenedGroup, actor: Actor, you: string, version: number, wrote: boolean, door: RefusedDoor, idempotencyKey?: string): Promise<void> {
  const answer = groupDeleteAnswer(actor, group.scope, { createdById: group.createdById, deleted: group.deleted }, you, wrote)
  if (answer !== 'YES') throw chatRefusal(answer, door)
  await command(caller, { name: 'threads.chatGroup.delete', idempotencyKey, input: { groupId: group.id, version }, record: { type: 'ChatGroup', id: group.id, expectedVersion: version } }, async (tools) => {
    await tools.tx.chatGroup.update({ where: { id: group.id }, data: { deletedAt: tools.now, deletedById: you, updatedAt: tools.now }, select: { id: true } })
    // "Group deleted": who and when; its thread and messages stay (a mark, never a removal).
    tools.audit({ action: 'threads.chatGroup.delete', recordType: 'ChatGroup', recordId: group.id, companyId: group.companyId, before: { deleted: false }, after: { deleted: true, deletedById: you } })
    return null
  })
}

/** DELETE /chat/groups/:groupId?version= (office): the owner any group. */
export async function deleteOfficeGroup(caller: CommandCaller, groupId: string, version: number, idempotencyKey?: string): Promise<void> {
  const context = officeOf(caller)
  const actor = actorOf(context)
  const { group, wrote } = await caller.withClient(async (client) => {
    const found = await officeGroupOf(client, actor, groupId)
    return { group: found, wrote: await factoryWroteIn(client, found.id) }
  })
  await deleteGroup(caller, group, actor, context.actorId, version, wrote, OFFICE_DOOR, idempotencyKey)
}

/** DELETE /portal/chat/groups/:groupId?version= (portal): the buyer its own group, before the factory wrote in it. */
export async function deletePortalGroup(request: FastifyRequest, groupId: string, version: number, idempotencyKey?: string): Promise<void> {
  const { caller, reader } = portalWriterOf(request)
  const group = await request.withClient((client) => portalGroupOf(client, caller, reader, groupId))
  // The factory's own notes are not the partner's to read: whether it wrote is read in the person's tenant scope, after the check above.
  const wrote = await reader.inTenant((db) => factoryWroteIn(db, group.id))
  // Session 5 N23: a chat with the floor is never the portal's to delete.
  if (await reader.inTenant((db) => isFloorBridge(db, group.id))) throw chatRefusal('BRIDGE_OFFICE_PICKS', portalDoor(caller))
  await deleteGroup(request as unknown as CommandCaller, group, caller.actor, caller.context.actorId, version, wrote, portalDoor(caller), idempotencyKey)
}
