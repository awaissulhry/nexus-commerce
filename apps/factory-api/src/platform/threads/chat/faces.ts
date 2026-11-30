import type { FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { faceOf, hiddenFace, type Face, type FacePerson, type FaceReader } from '@nexus/factory-domain/threads/chat/faces'
import { partyNameOf } from '@nexus/factory-domain/threads/chat/conversations'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { liveAssignment } from '../../auth/roles/access'
import { systemCallerOf } from '../../files/files'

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
 */

type Reader = FactoryClient | CommandTx

/** The faces of one answer: each person's face (null: none — a floor person, another customer's person on the portal). */
export interface FaceBook {
  of(userId: string): Face | null
  /** A hidden factory face, numbered once per key in this answer (a system or nameless author: its own key). */
  hidden(key: string): Face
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
  // The owner's pool of the portal reader's customer: the only factory names its people read.
  const pooled = new Set(reader.door === 'PORTAL' && reader.partyId && officeIds.length > 0 ? (await client.partyOfficePerson.findMany({ where: { partyId: reader.partyId, userId: { in: officeIds }, endedAt: null }, select: { userId: true } })).map((row) => row.userId) : [])
  // Never a floor person: a User linked to a floor Worker (Worker.userId) who holds no live office role works on the floor only.
  const linked = officeIds.length === 0 ? [] : unique((await client.worker.findMany({ where: { userId: { in: officeIds }, status: 'ACTIVE' }, select: { userId: true } })).map((worker) => worker.userId))
  const withOffice = new Set(linked.length === 0 ? [] : (await client.roleAssignment.findMany({ where: { userId: { in: linked }, ...liveAssignment(now), role: { audience: 'OFFICE' } }, select: { userId: true } })).map((row) => row.userId))
  const floorOnly = new Set(linked.filter((userId) => !withOffice.has(userId)))
  // The office: a portal person's customer by name.
  const customerIds = reader.door === 'OFFICE' ? unique(users.filter((user) => user.audience === 'PARTNER').map((user) => user.partyId)) : []
  const customerNames = new Map(customerIds.length === 0 ? [] : (await client.party.findMany({ where: { id: { in: customerIds } }, select: { id: true, legalName: true, tradeName: true } })).map((party) => [party.id, partyNameOf(party)] as const))
  const facing: FaceReader = reader.door === 'OFFICE' ? { ...reader, customerNames } : reader
  const numbers = new Map<string, number>()
  const numberOf = (key: string): number => {
    if (!numbers.has(key)) numbers.set(key, numbers.size + 1)
    return numbers.get(key)!
  }
  const faces = new Map<string, Face | null>()
  for (const user of users) {
    const role = roles.find((row) => row.userId === user.id)?.role.name
    const person: FacePerson = {
      userId: user.id,
      name: user.displayName,
      audience: user.audience === 'PARTNER' ? 'PARTNER' : 'OFFICE',
      partyId: user.partyId,
      role: user.audience === 'PARTNER' ? (role ? { en: role, it: role } : null) : null,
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
  const named = rows.filter((row) => row.authorKind === 'USER' && row.authorId !== null && (row.authorName ?? '').trim() !== '')
  const authors = unique(named.map((row) => row.authorId))
  if (authors.length === 0) return new Set()
  const pooled = new Set((await db.partyOfficePerson.findMany({ where: { partyId, userId: { in: authors }, endedAt: null }, select: { userId: true } })).map((row) => row.userId))
  return new Set(named.filter((row) => pooled.has(row.authorId!)).map((row) => row.id))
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
