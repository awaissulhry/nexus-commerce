import type { FactoryClient, Prisma } from '@nexus/factory-db'
import type { ActorContact, Grant } from '@nexus/factory-domain/core/permissions'
import { businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import { designsSomewhere } from '@nexus/factory-domain/threads/designer/contact'
import type { CommandTx } from '../../../core/command'

/**
 * The contacts of a factory designer with customers, in force now (DesignerContact: open, and its last day not over), as the designer's wall
 * reads them (factory-domain threads/designer/contact contactStepFor). Loaded with the session of a designer, on every request, so a stop
 * works at once; for an actor built from live roles (who is told, who the customer may know) by whoever builds it. Nobody else costs a read.
 *
 * A contact on a sent order goes on with the order made from it, and one on an order covers the sent order it came from: both ids are named.
 */

type Reader = FactoryClient | CommandTx

export const DAY_OF = (now: Date): BusinessDate => businessDate(now)
const dayStart = (day: BusinessDate): Date => new Date(`${day}T00:00:00.000Z`)

/** Open, and not past its last day. */
export const inForceWhere = (now: Date): Prisma.DesignerContactWhereInput => ({ endedAt: null, OR: [{ untilDay: null }, { untilDay: { gte: dayStart(DAY_OF(now)) } }] })

interface Row {
  readonly userId: string
  readonly partyId: string
  readonly step: 'NONE' | 'PASS' | 'WRITE'
  readonly recordType: string | null
  readonly recordId: string | null
}

/** The contacts of these rows by person, each order with the sent orders it came from (and the other way round). */
async function byPerson(db: Reader, rows: readonly Row[]): Promise<Map<string, ActorContact[]>> {
  const orderIds = rows.flatMap((row) => (row.recordType === 'SalesOrder' && row.recordId ? [row.recordId] : []))
  const requestIds = rows.flatMap((row) => (row.recordType === 'PortalOrderRequest' && row.recordId ? [row.recordId] : []))
  const links = orderIds.length + requestIds.length === 0 ? [] : await db.portalOrderRequest.findMany({ where: { OR: [{ id: { in: requestIds } }, { salesOrderId: { in: orderIds } }] }, select: { id: true, salesOrderId: true } })
  const recordsOf = (row: Row): string[] | null => {
    if (row.recordId === null) return null
    if (row.recordType === 'SalesOrder') return [row.recordId, ...links.filter((link) => link.salesOrderId === row.recordId).map((link) => link.id)]
    const order = links.find((link) => link.id === row.recordId)?.salesOrderId
    return order ? [row.recordId, order] : [row.recordId]
  }
  const out = new Map<string, ActorContact[]>()
  for (const row of rows) out.set(row.userId, [...(out.get(row.userId) ?? []), { partyId: row.partyId, records: recordsOf(row), step: row.step }])
  return out
}

const SELECT = { userId: true, partyId: true, step: true, recordType: true, recordId: true } as const

/** The contacts in force of these people (all of them, or with one customer), by person. */
export async function contactsOf(db: Reader, userIds: readonly string[], now: Date, partyId?: string): Promise<Map<string, ActorContact[]>> {
  if (userIds.length === 0) return new Map()
  // The newest first: an order that has both its own contact and its sent order's reads the one the office picked last.
  return byPerson(db, await db.designerContact.findMany({ where: { AND: [inForceWhere(now), { userId: { in: [...userIds] }, ...(partyId ? { partyId } : {}) }] }, select: SELECT, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }))
}

/** What a session of this person carries of them: nothing, and no read, for anybody but a factory designer. */
export async function contactsInForce(db: Reader, userId: string, grants: readonly Grant[], now: Date): Promise<{ readonly contacts?: readonly ActorContact[] }> {
  if (!designsSomewhere({ audience: 'office', grants })) return {}
  const contacts = (await contactsOf(db, [userId], now)).get(userId)
  return contacts ? { contacts } : {}
}
