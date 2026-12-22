import type { Prisma } from '@nexus/factory-db'
import { scopeWhere } from '@nexus/factory-domain/core/permissions'
import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { designerWaitsWords } from '@nexus/factory-domain/insights/words'
import { ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import { capped, partyNames, SOURCE_LIMIT, type Source } from './common'

/**
 * What a factory designer handed over for a customer and waits for one press of the office (the designer's wall: platform/threads/designer/passes):
 * words for the customer, a finished design, the wish to write. A row for whoever may pass it on (threads.groups.manageOwn over the order's company
 * and customer: insights/attention's act) and sees the order; it opens the order at its chat, where the card stands. Oldest first. A designer
 * sees no orders whole (orders.view), so never a row; the row says who and for whom, never the words.
 */
export const designerWaits: Source = async ({ caller, viewer }) => {
  const scope = scopeWhere(viewer.actor, ORDERS_VIEW, { company: 'companyId', party: 'partyId' })
  return caller.withClient(async (db) => {
    const waiting = await db.designerPass.findMany({ where: { state: 'WAITS' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: SOURCE_LIMIT + 1, select: { id: true, kind: true, userId: true, partyId: true, recordType: true, recordId: true, createdAt: true } })
    const { rows, complete } = capped(waiting, SOURCE_LIMIT)
    if (rows.length === 0) return { kind: 'DESIGNER_WAITS', candidates: [], complete }
    const idsOf = (type: string) => rows.filter((row) => row.recordType === type).map((row) => row.recordId)
    const [orders, requests, people, names] = [
      await db.salesOrder.findMany({ where: { AND: [scope as Prisma.SalesOrderWhereInput, { id: { in: idsOf('SalesOrder') } }] }, select: { id: true, number: true, companyId: true, partyId: true } }),
      await db.portalOrderRequest.findMany({ where: { AND: [scope as Prisma.PortalOrderRequestWhereInput, { id: { in: idsOf('PortalOrderRequest') } }] }, select: { id: true, number: true, companyId: true, partyId: true } }),
      await db.user.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.userId))] } }, select: { id: true, displayName: true } }),
      await partyNames(db, [...new Set(rows.map((row) => row.partyId))]),
    ]
    const recordOf = new Map([...orders, ...requests].map((record) => [record.id, record]))
    const nameOf = new Map(people.map((person) => [person.id, person.displayName]))
    const candidates: AttentionCandidate[] = rows.flatMap((row) => {
      const record = recordOf.get(row.recordId)
      if (!record || row.kind === 'SHOWN') return []
      const label = record.number ?? 'New order'
      return [
        {
          kind: 'DESIGNER_WAITS' as const,
          state: row.kind,
          severity: 'MEDIUM' as const,
          record: { type: row.recordType, id: record.id, label },
          scope: { companyId: record.companyId, siteId: null, partyId: record.partyId },
          ...designerWaitsWords({ what: row.kind, name: nameOf.get(row.userId) ?? '', customer: names.get(record.partyId) ?? '', number: label }),
          due: null,
          since: row.createdAt,
          notBy: [row.userId],
          // One row per thing: a designer may hand over two on one order.
          subKey: row.id,
        },
      ]
    })
    return { kind: 'DESIGNER_WAITS', candidates, complete }
  })
}
