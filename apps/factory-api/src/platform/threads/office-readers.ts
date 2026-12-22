import type { FactoryClient } from '@nexus/factory-db'
import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { sessionGrants } from '@nexus/factory-domain/auth/roles/roles'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import type { CommandTx } from '../../core/command'
import type { OfficeContext } from '../../core/context'
import { heldRolesOf } from '../auth/roles/access'
import { contactsInForce } from './designer/contacts'
import { orderWallHolds } from './order-wall'
import { mayOnThread, readsCustomerWords, type WallScope } from './records'
import { MAX_MENTIONABLE, officeRecord, type RecordRef } from './threads'

/**
 * The active office people who read a record's conversation now, by their live roles (two-factor taken as proved: they prove it to open
 * it), with what they are to it: whether they follow the record — an order: or the sent order it came from — and whether they read the
 * words the customer and the office share there (the designer's wall: a factory designer does not). Read in the tenant's scope, inside a
 * command or a system read; the caller picks who of them is told. Oldest follow first, then by name.
 */

type Reader = FactoryClient | CommandTx

export interface OfficeReader {
  readonly id: string
  readonly name: string
  readonly actor: Actor
  readonly follows: boolean
  readonly readsCustomer: boolean
}

export async function officeReadersOf(client: Reader, tenantId: string, record: RecordRef, now: Date): Promise<{ readonly scope: WallScope; readonly people: OfficeReader[] }> {
  const { scope } = await officeRecord(client, record)
  const users = await client.user.findMany({ where: { status: 'ACTIVE', audience: 'OFFICE' }, orderBy: [{ displayName: 'asc' }, { id: 'asc' }], take: MAX_MENTIONABLE, select: { id: true, displayName: true } })
  const requests = record.type === 'SalesOrder' ? await client.portalOrderRequest.findMany({ where: { salesOrderId: record.id }, select: { id: true } }) : []
  const follows = await client.recordFollower.findMany({
    where: { partyId: null, OR: [{ recordType: record.type, recordId: record.id }, ...(requests.length > 0 ? [{ recordType: 'PortalOrderRequest', recordId: { in: requests.map((row) => row.id) } }] : [])] },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { userId: true },
  })
  const order = new Map([...new Set(follows.map((row) => row.userId))].map((userId, index) => [userId, index] as const))
  const held = await heldRolesOf(client, users.map((user) => user.id), now)
  const people: OfficeReader[] = []
  for (const user of users) {
    const grants = sessionGrants({ requireMfa: false }, held.get(user.id) ?? [], true)
    const contacts = await contactsInForce(client, user.id, grants, now) // the designer's wall (no read for anybody but a designer)
    const actor: Actor = { audience: 'office', tenantId, userId: user.id, grants, ...contacts }
    if (!mayOnThread(actor, THREADS_READ, record.type, scope)) continue
    const person: OfficeContext = { audience: 'office', tenantId, actorId: user.id, grants, requestId: `readers:${user.id}`, ...contacts }
    if (!(await orderWallHolds(client, person, record, scope))) continue
    people.push({ id: user.id, name: user.displayName, actor, follows: order.has(user.id), readsCustomer: readsCustomerWords(actor, record.type, scope) })
  }
  people.sort((a, b) => (order.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (order.get(b.id) ?? Number.MAX_SAFE_INTEGER))
  return { scope, people }
}
