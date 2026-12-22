import type { FactoryClient } from '@nexus/factory-db'
import { sessionGrants } from '@nexus/factory-domain/auth/roles/roles'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, type Actor, type ScopedRecord } from '@nexus/factory-domain/core/permissions'
import { ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import { officeFirstName } from '@nexus/factory-domain/threads/chat/floor-chat'
import { contactStepFor, designsSomewhere, knownToCustomer } from '@nexus/factory-domain/threads/designer/contact'
import type { CommandTx } from '../../../core/command'
import { heldRolesOf } from '../../auth/roles/access'
import { contactsOf } from '../designer/contacts'

/**
 * Which of our people a customer may know by name (the designer's wall, factory-domain threads/designer/contact): the office people the
 * owner gave to the customer (its open pool, PartyOfficePerson), less the factory's designers — unless the office lets one write to
 * them. Asked wherever a portal reads a name of ours: the faces of the chat, who wrote a message, the pick list, "Factory people for your
 * brand", the portal's search. A designer the office lets write is known without being in the pool: the contact names them. The office's own reads of the pool (modules/people/by-customer) keep everybody.
 *
 * Read in the TENANT's scope, after the caller's own check that the customer is the reader's: the partner role reads no role.
 */

type Reader = FactoryClient | CommandTx

/** The people were read in their tenant's own scope: the pure rule only wants to hear that there is one. */
const IN_ITS_TENANT = 'its-own'

const unique = (values: readonly string[]): string[] => [...new Set(values.filter((value) => isUuid(value)))]

/** Of these office people, the factory's designers as this customer meets them (their live roles; a person who also sees every order here is none). */
export async function designersAmong(db: Reader, userIds: readonly string[], at: ScopedRecord, now: Date): Promise<Set<string>> {
  const ids = unique(userIds)
  if (ids.length === 0) return new Set()
  const held = await heldRolesOf(db, ids, now)
  return new Set(
    ids.filter((userId) => {
      const actor: Actor = { audience: 'office', tenantId: IN_ITS_TENANT, userId, grants: sessionGrants({ requireMfa: false }, held.get(userId) ?? [], true) }
      return designsSomewhere(actor) && !can(actor, ORDERS_VIEW, at)
    }),
  )
}

/** The office people this customer may know by name (see the head); `among`: only these. */
export async function knownToCustomerOf(db: Reader, partyId: string, among: readonly string[] | null = null, now: Date = new Date()): Promise<Set<string>> {
  const asked = among === null ? null : unique(among)
  if (asked !== null && asked.length === 0) return new Set()
  const pool = unique((await db.partyOfficePerson.findMany({ where: { partyId, endedAt: null, ...(asked === null ? {} : { userId: { in: asked } }) }, select: { userId: true } })).map((row) => row.userId))
  const designers = await designersAmong(db, asked ?? pool, { partyId }, now)
  const writes = await writingWith(db, [...designers], partyId, now)
  return new Set([...pool.filter((userId) => knownToCustomer({ designer: designers.has(userId) })), ...writes])
}

/** The first names of the designers who write with the customer on this order (or sent order) now: given it by the office, and let write. */
export async function writersOn(db: Reader, at: { readonly type: 'SalesOrder' | 'PortalOrderRequest'; readonly id: string }, partyId: string, now: Date): Promise<string[]> {
  const pair = await db.portalOrderRequest.findMany({ where: at.type === 'SalesOrder' ? { salesOrderId: at.id } : { id: at.id }, select: { id: true, salesOrderId: true } })
  const ids = unique([at.id, ...pair.flatMap((row) => (row.salesOrderId ? [row.id, row.salesOrderId] : [row.id]))])
  const given = unique((await db.recordFollower.findMany({ where: { recordType: { in: ['SalesOrder', 'PortalOrderRequest'] }, recordId: { in: ids }, partyId: null }, select: { userId: true } })).map((row) => row.userId))
  const contacts = await contactsOf(db, given, now, partyId)
  const writers = given.filter((userId) => contactStepFor({ contacts: contacts.get(userId) ?? [] }, partyId, at.id) === 'WRITE')
  if (writers.length === 0) return []
  return (await db.user.findMany({ where: { id: { in: writers }, status: 'ACTIVE' }, orderBy: [{ displayName: 'asc' }, { id: 'asc' }], select: { displayName: true } })).flatMap((user) => officeFirstName(user.displayName) ?? [])
}

/** Of these designers, the ones the office lets write to this customer now, on any of its orders: the customer knows them by name. */
export async function writingWith(db: Reader, designerIds: readonly string[], partyId: string, now: Date): Promise<Set<string>> {
  const contacts = await contactsOf(db, designerIds, now, partyId)
  return new Set(designerIds.filter((userId) => contacts.get(userId)?.some((contact) => contact.step === 'WRITE')))
}
