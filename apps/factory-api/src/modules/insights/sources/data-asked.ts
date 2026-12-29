import type { Prisma } from '@nexus/factory-db'
import { scopeWhere } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { SOON_DAYS, type AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { dataAskedWords } from '@nexus/factory-domain/insights/words'
import { PRIVACY_REQUESTS_MANAGE } from '@nexus/factory-domain/privacy/retention/permissions'
import { clockOf, OPEN_REQUEST_STATUSES } from '@nexus/factory-domain/privacy/retention/requests'
import { capped, SOURCE_LIMIT, type Source } from './common'

/**
 * DATA_ASKED: what people asked about their own data (their data, a correction, to be forgotten) and nobody answered: one row per company, from
 * a week before the time the law gives is over until it is answered. How many, never who. The longer time that was given in writing counts.
 */
export const dataAsked: Source = async ({ caller, viewer }) => {
  const { rows, complete } = capped(
    await caller.withClient((db) =>
      db.dataRequest.findMany({
        where: { AND: [scopeWhere(viewer.actor, PRIVACY_REQUESTS_MANAGE, { company: 'companyId' }) as Prisma.DataRequestWhereInput, { status: { in: [...OPEN_REQUEST_STATUSES] } }] },
        orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
        take: SOURCE_LIMIT + 1,
        select: { id: true, companyId: true, status: true, dueAt: true, extendedDueAt: true, receivedAt: true, company: { select: { code: true, legalName: true, tradeName: true } } },
      }),
    ),
    SOURCE_LIMIT,
  )
  const near = rows.map((row) => ({ row, ...clockOf(row, viewer.now) })).filter(({ dueAt, overdue }) => overdue || dueAt.getTime() - viewer.now.getTime() <= SOON_DAYS * 86_400_000)
  const companies = new Map<string, typeof near>()
  for (const asked of near) companies.set(asked.row.companyId, [...(companies.get(asked.row.companyId) ?? []), asked])
  const candidates = [...companies].map(([companyId, all]): AttentionCandidate => {
    const asked = [...all].sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime())
    const late = asked.filter((entry) => entry.overdue).length
    const { company } = asked[0]!.row
    const next = asked[late] ?? asked[0]!
    return {
      kind: 'DATA_ASKED',
      state: late > 0 ? 'LATE' : 'SOON',
      severity: late > 0 ? 'HIGH' : 'MEDIUM',
      record: { type: 'Company', id: companyId, label: company.code },
      scope: { companyId, siteId: null, partyId: null },
      ...dataAskedWords({ company: company.tradeName ?? company.legalName, late, soon: asked.length - late, dueDate: businessDate(next.dueAt, viewer.days.zone(companyId)) }),
      due: businessDate(asked[0]!.dueAt, viewer.days.zone(companyId)),
      since: new Date(Math.min(...asked.map((entry) => entry.row.receivedAt.getTime()))),
      // One more whose time is over is another row than the one somebody looked at.
      condition: [`late:${late}`, ...asked.map((entry) => entry.row.id).sort()],
    }
  })
  return { kind: 'DATA_ASKED', candidates, complete }
}
