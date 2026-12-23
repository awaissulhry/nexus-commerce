import type { Prisma } from '@nexus/factory-db'
import { scopeWhere } from '@nexus/factory-domain/core/permissions'
import { BUSINESS_TIME_ZONE, businessDate } from '@nexus/factory-domain/core/time'
import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { returnRequestWords } from '@nexus/factory-domain/insights/words'
import { SALES_RETURNS_VIEW } from '@nexus/factory-domain/sales/returns/permissions'
import { expectedPieces } from '@nexus/factory-domain/sales/returns/rules'
import { capped, partyNames, SOURCE_LIMIT, type Source } from './common'

/**
 * Returns customers asked for (from the portal or a claim link) that nobody answered yet: until our yes or no, for who answers the returns of
 * that customer (sales.returns.manage: insights/attention's act). The row opens the return, where Authorise and Reject are. Oldest first; one
 * asked before today (the company's own day) is urgent: the customer reads "we answer within two working days", and sends nothing before.
 */
export const returnRequests: Source = async ({ caller, viewer }) => {
  const scope = scopeWhere(viewer.actor, SALES_RETURNS_VIEW, { company: 'companyId', party: 'partyId' }) as Prisma.ReturnAuthorisationWhereInput
  return caller.withClient(async (db) => {
    const found = await db.returnAuthorisation.findMany({
      where: { AND: [scope, { status: 'REQUESTED' }] },
      orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
      take: SOURCE_LIMIT + 1,
      select: { id: true, number: true, companyId: true, partyId: true, requestedAt: true, lines: { where: { removedAt: null }, select: { quantity: true, outcomeWanted: true } } },
    })
    const { rows, complete } = capped(found, SOURCE_LIMIT)
    const names = await partyNames(db, rows.map((row) => row.partyId))
    const companyIds = [...new Set(rows.map((row) => row.companyId))]
    const zones = new Map(companyIds.length > 0 ? (await db.company.findMany({ where: { id: { in: companyIds } }, select: { id: true, timezone: true } })).map((company) => [company.id, company.timezone]) : [])
    const candidates = rows.map((row): AttentionCandidate => {
      const zone = zones.get(row.companyId) ?? BUSINESS_TIME_ZONE
      return {
        kind: 'RETURN_REQUEST',
        state: 'WAITING_DECISION',
        severity: businessDate(row.requestedAt, zone) < businessDate(viewer.now, zone) ? 'HIGH' : 'MEDIUM',
        record: { type: 'ReturnAuthorisation', id: row.id, label: row.number },
        scope: { companyId: row.companyId, siteId: null, partyId: row.partyId },
        ...returnRequestWords({ number: row.number, customer: names.get(row.partyId) ?? 'a customer', pieces: row.lines.reduce((sum, line) => sum + expectedPieces(line), 0) }),
        due: null,
        since: row.requestedAt,
        notBy: [],
      }
    })
    return { kind: 'RETURN_REQUEST', candidates, complete }
  })
}
