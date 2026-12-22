import { createHash } from 'node:crypto'
import type { FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { faceOf, hiddenFace, type Face, type FacePerson, type FaceReader } from '@nexus/factory-domain/threads/chat/faces'
import { partyNameOf } from '@nexus/factory-domain/threads/chat/conversations'
// Session 5 (Owner round 2026-12-17, N23): a floor person of a chat with the floor, by the name the office gave them for the brand.
import { floorMemberFace, isFloorFaceKey } from '@nexus/factory-domain/threads/chat/floor-bridge'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { liveAssignment } from '../../auth/roles/access'
import { ROLE_WORDS } from '../../../modules/sales/portal-orders/factory-people'
import { systemCallerOf } from '../../files/files'
import { knownToCustomerOf } from './known-people' // the designer's wall: the pool less the factory's designers

/**
 * The faces of the chat (owr- S1 THE CHAT, owr-s1-1 step 2; THE one face rule: factory-domain threads/chat/faces). The API's half:
 * ONE read of the people asked — their User rows, the portal people's live roles, the owner's pool rows for the portal reader's
 * customer (PartyOfficePerson), whether an office account is a floor worker's only (a Worker linked to it, no live office role: never
 * a face) and, for the office, the customers' names — then the pure rule per person.
 *
 * Read in the TENANT's scope: a portal session's own scope reads no office User row, no role assignment and no pool row, so the
 * portal callers read here only AFTER their own partner check (the partner view, the party), through the person's tenant read
 * (search/partner/session partnerReaderOf `inTenant`), and only for people of rows the portal already reached.
 *
 *   facesOf                   the faces of these people for this reader (a hidden one numbered `factory:<n>`, stable per person)
 *   shownFactoryAuthors       which of these messages' FACTORY writers the portal of a customer may read by name (a USER author with
 *                             an open pool row of that customer); every other factory message is "The factory" (system, nameless,
 *                             a person not given to the customer) — old messages too
 *   shownFactoryAuthorsFor    the same from a portal or link request, in the tenant's system scope after the caller's own read; a
 *                             direct call (no request) cannot open that scope: every factory name stays hidden (fails closed)
 *   floorMemberFacesOf        session 5 N23: the messages a floor person wrote in a chat the office opened with the floor (a bridge,
 *                             chat.prisma ChatFloorBridge), each as that person's face — key `floor:<member row id>`, their SHOWN name
 *                             (the only name the brand reads; never the worker's id, real name or department), role "Factory floor";
 *                             shownFactoryAuthors names them for the bridge's own customer, authorFacesOf keys them
 */

type Reader = FactoryClient | CommandTx

/** The faces of one answer: each person's face (null: none — a floor person, another customer's person on the portal). */
export interface FaceBook {
  of(userId: string): Face | null
  /** A hidden factory face, numbered once per key in this answer (a system or nameless author: its own key). */
  hidden(key: string): Face
  /** Session 5 N23: a floor person of a chat with the floor by their face key (`floor:<member row id>`); null / absent: none here. */
  floor?(key: string): Face | null
}

const unique = (values: readonly (string | null | undefined)[]): string[] => [...new Set(values.filter((value): value is string => typeof value === 'string' && isUuid(value)))]

/** The faces of these people for this reader (see the module's head). `client`: the tenant's scope. */
export async function facesOf(client: Reader, reader: FaceReader, userIds: readonly (string | null | undefined)[], now: Date): Promise<FaceBook> {
  const ids = unique(userIds)
  const users = ids.length === 0 ? [] : await client.user.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true, audience: true, partyId: true } })
  const portalIds = users.filter((user) => user.audience === 'PARTNER').map((user) => user.id)
  const officeIds = users.filter((user) => user.audience !== 'PARTNER').map((user) => user.id)
  // A portal person's role: their live partner role's name (both languages: the template's own name).
  const roles = portalIds.length === 0 ? [] : await client.roleAssignment.findMany({ where: { userId: { in: portalIds }, ...liveAssignment(now), role: { audience: 'PARTNER' } }, select: { userId: true, role: { select: { name: true } } }, orderBy: [{ validFrom: 'asc' }, { id: 'asc' }] })
  // owr-s1-14 (look r18; prototype chat.js:44 `listFace`: "Sales · Factory office"): an office person's role — their first live OFFICE
  // role in S2's role words (the words the portal's factory people read, `ROLE_WORDS`); another role: its own name in both. None: the
  // face rule's "The factory" (FACTORY_ROLE). Read only for the people the reader may name (the portal's own scope read nothing of these).
  const officeRoles = officeIds.length === 0 ? [] : await client.roleAssignment.findMany({ where: { userId: { in: officeIds }, ...liveAssignment(now), role: { audience: 'OFFICE' } }, select: { userId: true, role: { select: { key: true, name: true } } }, orderBy: [{ validFrom: 'asc' }, { id: 'asc' }] })
  // The owner's pool of the portal reader's customer: the only factory names its people read.
  // The designer's wall: a factory designer in it is hidden too, unless the office lets them write to this customer.
  const pooled = reader.door === 'PORTAL' && reader.partyId && officeIds.length > 0 ? await knownToCustomerOf(client, reader.partyId, officeIds, now) : new Set<string>()
  // Never a floor person: a User linked to a floor Worker (Worker.userId) who holds no live office role works on the floor only.
  const linked = officeIds.length === 0 ? [] : unique((await client.worker.findMany({ where: { userId: { in: officeIds }, status: 'ACTIVE' }, select: { userId: true } })).map((worker) => worker.userId))
  const withOffice = new Set(linked.length === 0 ? [] : (await client.roleAssignment.findMany({ where: { userId: { in: linked }, ...liveAssignment(now), role: { audience: 'OFFICE' } }, select: { userId: true } })).map((row) => row.userId))
  const floorOnly = new Set(linked.filter((userId) => !withOffice.has(userId)))
  // A portal person's customer by name: the office, each one's; the portal, its own customer's only (owr-s1-11: "Buyer · Seed Racing" —
  // the reader's own company, never another customer's: a person of another customer has no face at all on the portal).
  const customerIds =
    reader.door === 'OFFICE'
      ? unique(users.filter((user) => user.audience === 'PARTNER').map((user) => user.partyId))
      : reader.partyId && users.some((user) => user.audience === 'PARTNER' && user.partyId === reader.partyId)
        ? unique([reader.partyId])
        : []
  const customerNames = new Map(customerIds.length === 0 ? [] : (await client.party.findMany({ where: { id: { in: customerIds } }, select: { id: true, legalName: true, tradeName: true } })).map((party) => [party.id, partyNameOf(party)] as const))
  const facing: FaceReader = { ...reader, customerNames }
  const numbers = new Map<string, number>()
  const numberOf = (key: string): number => {
    if (!numbers.has(key)) numbers.set(key, numbers.size + 1)
    return numbers.get(key)!
  }
  const faces = new Map<string, Face | null>()
  for (const user of users) {
    const role = roles.find((row) => row.userId === user.id)?.role.name
    const officeRole = officeRoles.find((row) => row.userId === user.id)?.role
    const person: FacePerson = {
      userId: user.id,
      name: user.displayName,
      audience: user.audience === 'PARTNER' ? 'PARTNER' : 'OFFICE',
      partyId: user.partyId,
      role: user.audience === 'PARTNER' ? (role ? { en: role, it: role } : null) : officeRole ? (ROLE_WORDS[officeRole.key] ?? { en: officeRole.name, it: officeRole.name }) : null,
      pooled: pooled.has(user.id),
      floor: floorOnly.has(user.id),
    }
    faces.set(user.id, faceOf(person, facing, (userId) => numberOf(`u:${userId}`)))
  }
  return {
    of: (userId) => faces.get(userId) ?? null,
    hidden: (key) => hiddenFace(numberOf(`k:${key}`), facing),
  }
}

/** The factory messages among these whose writer the portal of `partyId` may read by name (see the module's head). `db`: tenant scope. */
export async function shownFactoryAuthors(db: Reader, partyId: string, messageIds: readonly string[]): Promise<Set<string>> {
  const ids = unique(messageIds)
  if (ids.length === 0) return new Set()
  const rows = await db.message.findMany({ where: { id: { in: ids } }, select: { id: true, authorKind: true, authorId: true, authorName: true } })
  // Session 5 N23: a floor person's post in this customer's own chat with the floor reads by its shown name.
  const floor = rows.some((row) => row.authorKind === 'WORKER') ? await floorMemberFacesOf(db, rows.filter((row) => row.authorKind === 'WORKER').map((row) => row.id), partyId) : new Map<string, Face>()
  const named = rows.filter((row) => row.authorKind === 'USER' && row.authorId !== null && (row.authorName ?? '').trim() !== '')
  const authors = unique(named.map((row) => row.authorId))
  if (authors.length === 0) return new Set(floor.keys())
  const pooled = await knownToCustomerOf(db, partyId, authors)
  return new Set([...named.filter((row) => pooled.has(row.authorId!)).map((row) => row.id), ...floor.keys()])
}

/**
 * Session 5 N23 (Owner round 2026-12-17, Q1 = A): the messages among these that a floor person wrote in a chat the office opened with
 * the floor (a ChatGroup with a ChatFloorBridge), each as that person's face (factory-domain threads/chat/floor-bridge floorMemberFace:
 * key `floor:<member row id>`, the shown name, "Factory floor"). A worker's post is theirs when the bridge has a member row of that worker
 * whose shown name is the name the post was written under (the floor writes it so: floor/write.ts) — an ended row too (what they wrote
 * stays theirs); any other worker message has no face here (the face rule: never a floor person). `partyId`: only that customer's chats
 * (a portal reader's). `db`: the tenant's scope.
 */
export async function floorMemberFacesOf(db: Reader, messageIds: readonly string[], partyId: string | null = null): Promise<Map<string, Face>> {
  const out = new Map<string, Face>()
  const ids = unique(messageIds)
  if (ids.length === 0) return out
  const rows = await db.message.findMany({ where: { id: { in: ids }, authorKind: 'WORKER', authorId: { not: null }, audience: 'PARTNER', ...(partyId ? { partyId } : {}) }, select: { id: true, threadId: true, authorId: true, authorName: true } })
  if (rows.length === 0) return out
  const threads = await db.thread.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.threadId))] }, recordType: 'ChatGroup' }, select: { id: true, recordId: true } })
  const groupOf = new Map(threads.map((thread) => [thread.id, thread.recordId]))
  if (groupOf.size === 0) return out
  const members = await db.chatFloorMember.findMany({ where: { groupId: { in: [...new Set(groupOf.values())] }, workerId: { in: unique(rows.map((row) => row.authorId)) }, ...(partyId ? { partyId } : {}) }, orderBy: [{ addedAt: 'desc' }, { id: 'asc' }], select: { id: true, groupId: true, workerId: true, shownName: true } })
  for (const row of rows) {
    const groupId = groupOf.get(row.threadId)
    const member = groupId ? members.find((one) => one.groupId === groupId && one.workerId === row.authorId && one.shownName === row.authorName) : undefined
    if (member) out.set(row.id, floorMemberFace(member))
  }
  return out
}

/** From a portal or link request (see the module's head): the tenant's system scope after the caller's own read; fails closed. */
export async function shownFactoryAuthorsFor(caller: CommandCaller, tenantId: string, partyId: string, messageIds: readonly string[]): Promise<Set<string>> {
  if (messageIds.length === 0 || !('server' in (caller as object))) return new Set()
  try {
    return await systemCallerOf(caller as unknown as FastifyRequest)(tenantId).withClient((db) => shownFactoryAuthors(db, partyId, messageIds))
  } catch {
    return new Set()
  }
}

/** Session 5 N23: the order a chat with the floor is about: our number, the customer's own reference. */
export interface FloorChatOrder {
  readonly number: string | null
  readonly customerRef: string | null
}

/**
 * Session 5 N23: whether a chat group is a chat the office opened with the floor (a bridge), and its floor people now in it (open member
 * rows), each as their face by the shown name — the chat's people read (people.ts) lists them, never mentionable, never taken out there
 * (the office ends a floor person at DELETE /chat/bridges/:groupId/floor-people/:memberId). `db`: the tenant's scope (the partner role
 * reads no bridge table).
 */
export async function floorPeopleOf(db: Reader, groupId: string): Promise<{ readonly bridge: boolean; readonly faces: Face[]; readonly order: FloorChatOrder | null }> {
  const bridge = await db.chatFloorBridge.findFirst({ where: { groupId }, select: { id: true, salesOrderId: true } })
  if (!bridge) return { bridge: false, faces: [], order: null }
  // The order it is about, for the head's line: its number, and the customer's own reference (the portal says theirs).
  const order = bridge.salesOrderId ? await db.salesOrder.findUnique({ where: { id: bridge.salesOrderId }, select: { number: true, customerRef: true } }) : null
  const members = await db.chatFloorMember.findMany({ where: { groupId, endedAt: null }, orderBy: [{ addedAt: 'asc' }, { id: 'asc' }], select: { id: true, shownName: true } })
  return { bridge: true, faces: members.map((member) => floorMemberFace(member)), order }
}

// ---- owr-s1-2 (the S1 lead's contract change: every message view carries `authorFaceKey`, the key the profile route opens) -----------
/** A message as its writer's face key reads it. `authorId` given: the office's read (else read here, in the tenant's scope). */
export interface AuthoredRow {
  readonly id: string
  readonly authorKind: string
  readonly authorName: string | null
  readonly channel: string
  /** A quiet line (it has no writer: null). */
  readonly quiet?: boolean
  readonly authorId?: string | null
}

/**
 * A portal post's writer is its post's audit row (the post carries no author id): the action partner/service.ts writes (its POST_ACTION —
 * the same words; not imported: partner/service reads this file, and this file is read by threads.ts, so the import would be a load loop).
 */
const PORTAL_POST_ACTION = 'portal.postMessage'

/** A mail sender with no account of ours: the key from the name the mail gave (`c:<16 hex>`: sha256 of it in lower case — the profile route's own). */
export const senderFaceKey = (name: string | null): string => `c:${createHash('sha256').update((name ?? '').toLowerCase(), 'utf8').digest('hex').slice(0, 16)}`

/**
 * Each message's writer as a Face key for this reader — `u:<userId>` named, `factory:<n>` hidden (THE face rule: on the portal a factory
 * person not given to the customer, a nameless writer), `c:<16 hex>` a mail sender with no account, null for a system or quiet line and a
 * floor worker — and the ONE face book that numbered them (one per answer: pass `extraUserIds` for the answer's other faces, a quiet
 * line's `whom`). An office writer by its id, a portal post by who posted it (its audit row: a portal post carries no author id). `db`:
 * the tenant's scope (the portal: after its own read).
 */
export async function authorFacesOf(db: Reader, reader: FaceReader, rows: readonly AuthoredRow[], extraUserIds: readonly string[], now: Date): Promise<{ keys: Map<string, string | null>; book: FaceBook }> {
  // Session 5 N23: a floor person's post in a chat with the floor is keyed `floor:<member row id>` (their shown name's face); the portal
  // reader only in its own customer's chats.
  const workerRows = rows.filter((row) => row.authorKind === 'WORKER' && row.quiet !== true).map((row) => row.id)
  const portalWithout = reader.door === 'PORTAL' && !reader.partyId
  const floorFaces = workerRows.length === 0 || portalWithout ? new Map<string, Face>() : await floorMemberFacesOf(db, workerRows, reader.door === 'PORTAL' ? reader.partyId : null)
  const floorByKey = new Map([...floorFaces.values()].map((face) => [face.key, face] as const))
  const users = rows.filter((row) => row.authorKind === 'USER' && row.quiet !== true)
  const missing = unique(users.filter((row) => row.authorId === undefined).map((row) => row.id))
  const read = missing.length === 0 ? [] : await db.message.findMany({ where: { id: { in: missing } }, select: { id: true, authorId: true } })
  const authorOf = new Map<string, string | null>([...users.filter((row) => row.authorId !== undefined).map((row) => [row.id, row.authorId ?? null] as const), ...read.map((row) => [row.id, row.authorId] as const)])
  const posts = unique(rows.filter((row) => row.authorKind === 'PARTY' && row.channel === 'PORTAL').map((row) => row.id))
  const audits = posts.length === 0 ? [] : await db.auditLog.findMany({ where: { recordType: 'Message', recordId: { in: posts }, action: PORTAL_POST_ACTION }, select: { recordId: true, actorId: true } })
  const posterOf = new Map(audits.map((row) => [row.recordId, row.actorId] as const))
  const people = await facesOf(db, reader, [...authorOf.values(), ...posterOf.values(), ...extraUserIds], now)
  const book: FaceBook = { of: people.of, hidden: people.hidden, floor: (key) => (isFloorFaceKey(key) ? (floorByKey.get(key) ?? null) : null) }
  const keys = new Map<string, string | null>()
  for (const row of rows) {
    if (row.authorKind === 'WORKER' && row.quiet !== true && floorFaces.has(row.id)) keys.set(row.id, floorFaces.get(row.id)!.key) // session 5 N23
    else if (row.quiet === true || row.authorKind === 'SYSTEM' || row.authorKind === 'WORKER') keys.set(row.id, null)
    else if (row.authorKind === 'USER') {
      const authorId = authorOf.get(row.id)
      keys.set(row.id, (authorId ? book.of(authorId)?.key : undefined) ?? book.hidden('nameless').key)
    } else {
      const posterId = posterOf.get(row.id)
      keys.set(row.id, (posterId ? book.of(posterId)?.key : undefined) ?? senderFaceKey(row.authorName))
    }
  }
  return { keys, book }
}

/** From a portal or link request: the same in the tenant's system scope after the caller's own read; a direct call reads nothing (all null). */
export async function authorFacesFor(caller: CommandCaller, tenantId: string, reader: FaceReader, rows: readonly AuthoredRow[], extraUserIds: readonly string[]): Promise<{ keys: Map<string, string | null>; book: FaceBook | null }> {
  if ((rows.length === 0 && extraUserIds.length === 0) || !('server' in (caller as object))) return { keys: new Map(), book: null }
  // Fails closed, as shownFactoryAuthorsFor: no key (null) rather than a name.
  try {
    return await systemCallerOf(caller as unknown as FastifyRequest)(tenantId).withClient((db) => authorFacesOf(db, reader, rows, extraUserIds, new Date()))
  } catch {
    return { keys: new Map(), book: null }
  }
}
// ---- end owr-s1-2
