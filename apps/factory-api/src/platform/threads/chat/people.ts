import { ACCOUNT_RIGHTS, accountKindOf } from '@nexus/factory-domain/threads/chat/account'
import type { FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, type Actor, type ActorContact, type ScopedRecord } from '@nexus/factory-domain/core/permissions'
import { isChatRecordType, kindOfChat, type ChatKind, type ChatRecordType } from '@nexus/factory-domain/threads/chat/conversations'
import { lettersOf, toneOf, type Face, type FaceReader } from '@nexus/factory-domain/threads/chat/faces'
import { PORTAL_CHAT_GROUPS_MANAGE, PORTAL_ORDER_PEOPLE_MANAGE, THREADS_GROUPS_MANAGE, THREADS_GROUPS_MANAGE_OWN } from '@nexus/factory-domain/threads/chat/permissions'
import { CHAT_WORDS } from '@nexus/factory-domain/threads/chat/words'
import { contactStepFor, type ContactStep } from '@nexus/factory-domain/threads/designer/contact'
import { contactsOf } from '../designer/contacts'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { factoryPeopleOf } from '../../../modules/people/by-customer/given'
import { kindsOfSession, partnerCallerOf, partnerReaderOf } from '../../search/partner/session'
import { partnerViewOf, viewFits } from '../../search/partner/views'
import { orderWallHolds } from '../order-wall'
import { designerStepOf, mayOnThread, type WallScope } from '../records'
import { contextOf, officeRecord } from '../threads'
import { facesOf, type FaceBook } from './faces'
import { designersAmong, knownToCustomerOf } from './known-people' // the designer's wall
import { floorPeopleOf, type FloorChatOrder } from './faces' // session 5 N23: the floor people of a chat with the floor

/**
 * THE one people read of a chat (owr- S1 THE CHAT, owr-s1-1 step 4; LF2 plan/S1-contract.md § 2; _owr-s1-common settled 6: "the
 * People button IS the chat's members read" — the office band's faces and the portal order band's People button read it too).
 *
 *   GET /chat/threads/:recordType/:recordId/people          office
 *   GET /portal/chat/threads/:recordType/:recordId/people   portal
 *
 *   ORDER    the office people who follow the order AND the request it came from (RecordFollower rows that name no party: office
 *            people only; both ways, as the order wall's "on the order") + its portal people (open OrderPortalPerson rows of the
 *            order or its request)
 *   GROUP    the group's open ChatGroupMember rows; `madeIt` the group's maker
 *   GENERAL  the customer's ACTIVE portal people + the owner's pool for that customer (open PartyOfficePerson rows): `everybody`,
 *            and nobody is added to it (`may.addPeople` false)
 *
 * Out of reach = 404 "Chat not found." (never 403): an unknown id or type, another customer's chat, a group outside D2 (a), an order
 * behind the order wall (#2209), a draft for the office. The office checks its walls first (mayOnThread with the group wall, the
 * order wall, parties.view for a General); the portal opens the record through its partner view first (the group's view keeps the
 * group wall), and reads the office's follow rows and the pool only after, in the person's tenant scope (the partner role reads
 * neither). Faces by THE one face rule (./faces.ts): on the portal a factory person not given to the customer is hidden ("The
 * factory": no id, never mentionable), never a floor person, never another customer's person. Who may add or take out people
 * (owr-s1-2 writes them): the office — the owner (threads.groups.manage) on any group and order, sales (threads.groups.manageOwn) on
 * orders and on a group it made; the portal — portal.chatGroups.manage on its party's groups, portal.orderPeople.manage on its
 * orders; never on a deleted group, never in General; the maker of a group is never taken out.
 * Session 5 N23 (Owner round 2026-12-17, Q1 = A): a group the office opened with the floor (a bridge) lists its floor people too, each by
 * the shown name the office gave them (faces.floorPeopleOf: key `floor:<member row id>`, "Factory floor", no account: never mentionable,
 * never taken out here); on the portal nobody is added or taken out of it (the office picks: BRIDGE_OFFICE_PICKS).
 */

type Reader = FactoryClient | CommandTx

/** `contact` (the office only, and only a factory designer): what they have with this chat's customer — at WRITE they read what the customer reads. */
export type ChatPerson = Face & { madeIt: boolean; mentionable: boolean; mayTakeOut: boolean; contact?: ContactStep }
export interface ChatPeopleAnswer {
  readonly kind: ChatKind
  readonly people: ChatPerson[]
  readonly everybody: boolean
  readonly may: { readonly addPeople: boolean }
  /**
   * Session 5 N23 (screens): the chat is one the office opened with the floor; the order it is about — on the office its number, on the
   * portal the customer's own reference (else the number). Absent: any other chat.
   */
  readonly floorChat?: { readonly orderRef: string | null }
}

export interface ChatKeyRef {
  readonly type: string
  readonly id: string
}

const notFound = (): NotFoundError => new NotFoundError(CHAT_WORDS.CHAT_NOT_FOUND.en, CHAT_WORDS.CHAT_NOT_FOUND.it)
const unique = (values: readonly (string | null | undefined)[]): string[] => [...new Set(values.filter((value): value is string => typeof value === 'string' && isUuid(value)))]

/** An order's pair: the order and the requests it came from, or the request and the order it became (both ways). */
async function orderPairOf(client: Reader, type: ChatRecordType, id: string): Promise<{ orderIds: string[]; requestIds: string[] }> {
  if (type === 'SalesOrder') {
    const requests = await client.portalOrderRequest.findMany({ where: { salesOrderId: id }, select: { id: true } })
    return { orderIds: [id], requestIds: requests.map((request) => request.id) }
  }
  const request = await client.portalOrderRequest.findUnique({ where: { id }, select: { salesOrderId: true } })
  return { orderIds: unique([request?.salesOrderId]), requestIds: [id] }
}

const pairWhere = (pair: { orderIds: string[]; requestIds: string[] }) => [
  ...(pair.orderIds.length > 0 ? [{ recordType: 'SalesOrder', recordId: { in: pair.orderIds } }] : []),
  ...(pair.requestIds.length > 0 ? [{ recordType: 'PortalOrderRequest', recordId: { in: pair.requestIds } }] : []),
]

/**
 * Whose rows a chat's people are: the pair's; and of the talk before an order (../talk-before.ts), which is there to read, only its own. Who was put on
 * the order later does not read that talk, and nobody is added to it or taken out of it: that is done on the order.
 */
const isTalkBefore = (type: ChatRecordType, pair: { readonly orderIds: readonly string[] }): boolean => type === 'PortalOrderRequest' && pair.orderIds.length > 0
async function rowsOfChat(client: Reader, type: ChatRecordType, id: string): Promise<{ readonly pair: { orderIds: string[]; requestIds: string[] }; readonly toRead: boolean }> {
  const pair = await orderPairOf(client, type, id)
  const toRead = isTalkBefore(type, pair)
  return { pair: toRead ? { ...pair, orderIds: [] } : pair, toRead }
}

/** The office follow rows of an order's pair: office people only (a row naming a party is a portal member's). */
async function officeFollowersOf(client: Reader, pair: { orderIds: string[]; requestIds: string[] }): Promise<string[]> {
  const where = pairWhere(pair)
  if (where.length === 0) return []
  return unique((await client.recordFollower.findMany({ where: { partyId: null, OR: where }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { userId: true } })).map((row) => row.userId))
}

/** The open portal people of an order's pair. */
async function orderPortalPeopleOf(client: Reader, pair: { orderIds: string[]; requestIds: string[] }): Promise<string[]> {
  const where = pairWhere(pair)
  if (where.length === 0) return []
  return unique((await client.orderPortalPerson.findMany({ where: { endedAt: null, OR: where }, orderBy: [{ addedAt: 'asc' }, { id: 'asc' }], select: { userId: true } })).map((row) => row.userId))
}

/** The people somebody put into this chat (an order's followers and portal people, a group's members, a customer's general one). In the tenant's scope. */
export async function chatPeopleIdsOf(client: Reader, type: ChatRecordType, id: string): Promise<string[]> {
  if (type === 'ChatGroup') return unique((await client.chatGroupMember.findMany({ where: { groupId: id, endedAt: null }, select: { userId: true } })).map((row) => row.userId))
  if (type === 'Party') {
    const portal = await client.user.findMany({ where: { partyId: id, audience: 'PARTNER', status: 'ACTIVE' }, select: { id: true } })
    return unique([...portal.map((row) => row.id), ...(await factoryPeopleOf(client, id)).map((person) => person.userId)])
  }
  const { pair } = await rowsOfChat(client, type, id)
  return unique([...(await officeFollowersOf(client, pair)), ...(await orderPortalPeopleOf(client, pair))])
}

/** The answer from the people's ids (in order, once each), the faces book and the rights. */
function answerOf(kind: ChatKind, userIds: readonly string[], book: FaceBook, options: { readonly makerId: string | null; readonly addPeople: boolean }): ChatPeopleAnswer {
  const people: ChatPerson[] = []
  const seen = new Set<string>()
  for (const userId of userIds) {
    const face = book.of(userId)
    if (!face || seen.has(face.key)) continue
    seen.add(face.key)
    const madeIt = options.makerId !== null && face.userId === options.makerId
    people.push({ ...face, madeIt, mentionable: !face.you && !face.hidden, mayTakeOut: options.addPeople && kind !== 'GENERAL' && !madeIt && !face.hidden })
  }
  // The maker first, then the factory's people, then the customer's, each by name (a hidden face last of the factory's).
  const rank = (person: ChatPerson) => (person.madeIt ? 0 : person.side === 'FACTORY' ? 1 : 2)
  people.sort((a, b) => rank(a) - rank(b) || (a.name ?? '￿').localeCompare(b.name ?? '￿') || a.key.localeCompare(b.key))
  return { kind, people, everybody: kind === 'GENERAL', may: { addPeople: kind !== 'GENERAL' && options.addPeople } }
}

/** Session 5 N23: a bridge's answer — its floor people after the factory's office people (never mentionable, never taken out here). */
function withFloorPeople(answer: ChatPeopleAnswer, floor: { readonly faces: readonly Face[]; readonly order: FloorChatOrder | null }, portal: boolean): ChatPeopleAnswer {
  const people = portal ? answer.people.map((person) => ({ ...person, mayTakeOut: false })) : [...answer.people]
  const floorPeople: ChatPerson[] = floor.faces.map((face) => ({ ...face, madeIt: false, mentionable: false, mayTakeOut: false }))
  const firstCustomer = people.findIndex((person) => person.side === 'CUSTOMER')
  people.splice(firstCustomer === -1 ? people.length : firstCustomer, 0, ...floorPeople)
  const orderRef = (portal ? floor.order?.customerRef?.trim() : null) || floor.order?.number || null
  return { ...answer, people, may: { addPeople: portal ? false : answer.may.addPeople }, floorChat: { orderRef } }
}

/** The designer's wall, the office's read: each factory designer of the chat with the contact they have with its customer (a message the customer reads never names one who does not read it). */
async function withContacts(client: Reader, answer: ChatPeopleAnswer, scope: WallScope, now: Date): Promise<ChatPeopleAnswer> {
  const partyId = scope.partyId
  const designers = await designersAmong(client, answer.people.flatMap((person) => (person.side === 'FACTORY' && person.userId ? [person.userId] : [])), scope, now)
  if (designers.size === 0) return answer
  // A step stands on an order (or its sent order) alone: in a group they stand at none.
  const contacts = partyId && scope.wallOrderId ? await contactsOf(client, [...designers], now, partyId) : new Map<string, ActorContact[]>()
  const stepOf = (userId: string): ContactStep => (scope.wallOrderId ? contactStepFor({ contacts: contacts.get(userId) ?? [] }, partyId, scope.wallOrderId) : 'NONE')
  return {
    ...answer,
    people: answer.people.map((person): ChatPerson => {
      if (!person.userId || !designers.has(person.userId)) return person
      const contact = stepOf(person.userId)
      return { ...person, contact, ...(contact === 'WRITE' ? {} : { mentionable: false }) }
    }),
  }
}

/** To a designer without a contact to write (`step`; null: no designer) the people of the customer are the customer: one face, by its name. */
function asCustomer(answer: ChatPeopleAnswer, step: ContactStep | null): ChatPeopleAnswer {
  const first = step === null || step === 'WRITE' ? undefined : answer.people.find((person) => person.side === 'CUSTOMER')
  if (!first) return answer
  const name = first.company ?? ''
  const customer: ChatPerson = { key: 'customer', userId: null, name, side: 'CUSTOMER', role: null, company: first.company, letters: lettersOf(name), tone: toneOf(name), hidden: false, you: false, madeIt: false, mentionable: false, mayTakeOut: false }
  return { ...answer, people: answer.people.flatMap((person) => (person === first ? [customer] : person.side === 'CUSTOMER' ? [] : [person])) }
}

/** The office may add people here: the owner any group and order; sales the orders and a group it made; never a deleted group. */
function officeMayAdd(actor: Actor, userId: string, kind: ChatKind, scope: ScopedRecord, group: { readonly createdById: string; readonly deleted: boolean } | null): boolean {
  if (kind === 'GENERAL') return false
  if (can(actor, THREADS_GROUPS_MANAGE, scope)) return kind === 'ORDER' || group?.deleted === false
  if (!can(actor, THREADS_GROUPS_MANAGE_OWN, scope)) return false
  return kind === 'ORDER' || (group !== null && !group.deleted && group.createdById === userId)
}

/** GET /chat/threads/:recordType/:recordId/people (office): the walls first, then the people (see the module's head). */
export async function officeChatPeople(caller: CommandCaller, key: ChatKeyRef): Promise<ChatPeopleAnswer> {
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  if (!isChatRecordType(key.type) || !isUuid(key.id)) throw notFound()
  const type: ChatRecordType = key.type
  const office = context as OfficeContext
  const actor = actorOf(office)
  const kind = kindOfChat(type)
  const now = serverClock.now()
  return caller.withClient(async (client) => {
    let scope: WallScope
    try {
      scope = (await officeRecord(client, { type, id: key.id })).scope
    } catch (error) {
      if (error instanceof NotFoundError) throw notFound()
      throw error
    }
    if (!mayOnThread(actor, THREADS_READ, type, scope)) throw notFound()
    const reader: FaceReader = { door: 'OFFICE', userId: office.actorId, partyId: null, companyName: null }
    if (kind === 'ORDER') {
      if (!(await orderWallHolds(client, office, { type, id: key.id }, scope))) throw notFound()
      if (type === 'PortalOrderRequest' && (await client.portalOrderRequest.findUnique({ where: { id: key.id }, select: { status: true } }))?.status === 'DRAFT') throw notFound() // a draft has no office chat
      const { pair, toRead } = await rowsOfChat(client, type, key.id)
      // The designer's wall: a designer without a contact to write reads who of the office is here; the customer's people are the customer.
      const step = designerStepOf(actor, type, scope)
      const ids = [...(await officeFollowersOf(client, pair)), ...(step === null || step === 'WRITE' ? await orderPortalPeopleOf(client, pair) : [])]
      return withContacts(client, asCustomer(answerOf(kind, ids, await facesOf(client, reader, ids, now), { makerId: null, addPeople: !toRead && officeMayAdd(actor, office.actorId, kind, scope, null) }), step), scope, now)
    }
    if (kind === 'GROUP') {
      const group = await client.chatGroup.findUnique({ where: { id: key.id }, select: { createdById: true, deletedAt: true } })
      if (!group) throw notFound()
      const ids = unique((await client.chatGroupMember.findMany({ where: { groupId: key.id, endedAt: null }, orderBy: [{ addedAt: 'asc' }, { id: 'asc' }], select: { userId: true } })).map((row) => row.userId))
      const step = designerStepOf(actor, type, scope)
      const named = answerOf(kind, ids, await facesOf(client, reader, ids, now), { makerId: group.createdById, addPeople: officeMayAdd(actor, office.actorId, kind, scope, { createdById: group.createdById, deleted: group.deletedAt !== null }) })
      const answer = await withContacts(client, asCustomer(named, step), scope, now)
      const floor = await floorPeopleOf(client, key.id) // session 5 N23
      return floor.bridge ? withFloorPeople(answer, floor, false) : answer
    }
    // GENERAL: a customer or brand the reader may view; an adviser, a supplier or a workshop: who works with it (threads/chat/account).
    const party = await client.party.findFirst({ where: { id: key.id }, select: { id: true, roles: true } })
    const account = party ? accountKindOf(party.roles) : null
    if (!party || !account || !can(actor, ACCOUNT_RIGHTS[account], scope)) throw notFound()
    const portalPeople = (await client.user.findMany({ where: { partyId: key.id, audience: 'PARTNER', status: 'ACTIVE' }, orderBy: [{ displayName: 'asc' }, { id: 'asc' }], select: { id: true } })).map((row) => row.id)
    const given = (await factoryPeopleOf(client, key.id)).map((person) => person.userId)
    const designers = await designersAmong(client, given, scope, now) // the designer's wall: none in the general conversation
    const pool = given.filter((userId) => !designers.has(userId))
    const ids = [...pool, ...portalPeople]
    return answerOf(kind, ids, await facesOf(client, reader, ids, now), { makerId: null, addPeople: false })
  })
}

/** GET /portal/chat/threads/:recordType/:recordId/people (portal): its partner view first, then the people (see the module's head). */
export async function portalChatPeople(request: FastifyRequest, key: ChatKeyRef): Promise<ChatPeopleAnswer> {
  const caller = partnerCallerOf(request)
  if (!isChatRecordType(key.type) || !isUuid(key.id)) throw notFound()
  const type: ChatRecordType = key.type
  const reader = partnerReaderOf(request, caller)
  const partyId = caller.context.partyId
  const kind = kindOfChat(type)
  const now = serverClock.now()
  // In the partner scope: the record through its partner view for this person, and the rows the partner role reads (its party's).
  const opened = await request.withClient(async (client) => {
    const view = partnerViewOf(type)
    const kinds = await kindsOfSession(client, caller)
    if (!view || !viewFits(view, kinds)) return null
    const [record] = await view.read(client, [key.id], reader)
    const scope: ScopedRecord = { companyId: record?.companyId ?? null, partyId }
    if (!record || !can(caller.actor, THREADS_READ, scope)) return null
    if (kind === 'ORDER') {
      const { pair, toRead } = await rowsOfChat(client, type, key.id)
      return { scope, pair, toRead, portalIds: await orderPortalPeopleOf(client, pair), group: null }
    }
    if (kind === 'GROUP') {
      const group = await client.chatGroup.findUnique({ where: { id: key.id }, select: { createdById: true, deletedAt: true } })
      if (!group) return null
      const portalIds = unique((await client.chatGroupMember.findMany({ where: { groupId: key.id, endedAt: null }, orderBy: [{ addedAt: 'asc' }, { id: 'asc' }], select: { userId: true } })).map((row) => row.userId))
      return { scope, pair: null, toRead: false, portalIds, group }
    }
    const portalIds = (await client.user.findMany({ where: { partyId, audience: 'PARTNER', status: 'ACTIVE' }, orderBy: [{ displayName: 'asc' }, { id: 'asc' }], select: { id: true } })).map((row) => row.id)
    return { scope, pair: null, toRead: false, portalIds, group: null }
  })
  if (!opened) throw notFound()
  const facing: FaceReader = { door: 'PORTAL', userId: caller.context.actorId, partyId, companyName: caller.session.company.name }
  // In the person's tenant scope, after the partner read: the office's follow rows, the pool, the faces.
  return reader.inTenant(async (db) => {
    if (kind === 'ORDER') {
      const ids = [...(opened.pair ? await officeFollowersOf(db, opened.pair) : []), ...opened.portalIds]
      return answerOf(kind, ids, await facesOf(db, facing, ids, now), { makerId: null, addPeople: !opened.toRead && can(caller.actor, PORTAL_ORDER_PEOPLE_MANAGE, opened.scope) })
    }
    if (kind === 'GROUP') {
      const group = opened.group!
      const answer = answerOf(kind, opened.portalIds, await facesOf(db, facing, opened.portalIds, now), { makerId: group.createdById, addPeople: group.deletedAt === null && can(caller.actor, PORTAL_CHAT_GROUPS_MANAGE, opened.scope) })
      const floor = await floorPeopleOf(db, key.id) // session 5 N23: in the tenant's scope (the partner role reads no bridge table)
      return floor.bridge ? withFloorPeople(answer, floor, true) : answer
    }
    // The designer's wall: a factory designer is not in the general conversation, so not one of its people.
    const known = await knownToCustomerOf(db, partyId, null, now)
    const ids = [...(await factoryPeopleOf(db, partyId)).map((person) => person.userId).filter((userId) => known.has(userId)), ...opened.portalIds]
    return answerOf(kind, ids, await facesOf(db, facing, ids, now), { makerId: null, addPeople: false })
  })
}
