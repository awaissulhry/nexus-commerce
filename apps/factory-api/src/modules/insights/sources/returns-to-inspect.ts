import type { Prisma } from '@nexus/factory-db'
import { scopeWhere } from '@nexus/factory-domain/core/permissions'
import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { returnToInspectWords } from '@nexus/factory-domain/insights/words'
import { customerRefOf } from '@nexus/factory-domain/sales/customer-numbers'
import { SALES_RETURNS_INSPECT, SALES_RETURNS_VIEW } from '@nexus/factory-domain/sales/returns/permissions'
import { capped, SOURCE_LIMIT, type Source } from './common'

/**
 * A customer's goods came back and nobody looked at them yet: one row for each return with pieces that have no grade, for whoever grades them
 * (sales.returns.inspect over its company, site and customer). It opens the return where they are graded, and goes with the last grade.
 */
export const returnsToInspect: Source = async ({ caller, viewer }) => {
  const scope = scopeWhere(viewer.actor, SALES_RETURNS_VIEW, { company: 'companyId', site: 'siteId', party: 'partyId' }) as Prisma.ReturnAuthorisationWhereInput
  const waits = { removedAt: null, receivedQuantity: { gt: 0 }, grade: null } as const satisfies Prisma.ReturnLineWhereInput
  const found = await caller.withClient((db) =>
    db.returnAuthorisation.findMany({
      where: { AND: [scope, { status: 'RECEIVED', lines: { some: waits } }] },
      orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
      take: SOURCE_LIMIT + 1,
      select: { id: true, number: true, customerSeq: true, companyId: true, siteId: true, partyId: true, receivedAt: true, createdAt: true, party: { select: { tradeName: true, legalName: true } }, lines: { where: waits, select: { receivedQuantity: true, receivedAt: true } } },
    }),
  )
  const { rows, complete } = capped(found, SOURCE_LIMIT)
  const candidates: AttentionCandidate[] = rows.map((row) => ({
    kind: 'RETURN_TO_INSPECT',
    state: 'HERE',
    severity: 'MEDIUM',
    record: { type: 'ReturnAuthorisation', id: row.id, label: row.number },
    scope: { companyId: row.companyId, siteId: row.siteId, partyId: row.partyId },
    ...returnToInspectWords({ number: customerRefOf('RETURN', row.customerSeq) ?? row.number, customer: row.party.tradeName ?? row.party.legalName, count: row.lines.reduce((sum, line) => sum + line.receivedQuantity, 0) }),
    due: null,
    since: row.lines.map((line) => line.receivedAt ?? row.receivedAt ?? row.createdAt).reduce((first, at) => (at < first ? at : first)),
    act: [SALES_RETURNS_INSPECT],
  }))
  return { kind: 'RETURN_TO_INSPECT', candidates, complete }
}
