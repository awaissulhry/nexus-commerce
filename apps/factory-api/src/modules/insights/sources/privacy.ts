import type { AttentionCandidate, Viewer } from '@nexus/factory-domain/insights/attention'
import { privacySeverity } from '@nexus/factory-domain/insights/states'
import { privacyDutyWords, privacyRequestsWords } from '@nexus/factory-domain/insights/words'
import { businessDate } from '@nexus/factory-domain/core/time'
import { PRIVACY_REQUESTS_MANAGE } from '@nexus/factory-domain/privacy/retention/permissions'
import { clockOf, OPEN_REQUEST_STATUSES } from '@nexus/factory-domain/privacy/retention/requests'
import type { CommandCaller } from '../../../core/command'
import { privacyOverview } from '../../../platform/privacy/overview'
import { holds } from '@nexus/factory-domain/core/permissions'
import { SOURCE_LIMIT, type Source } from './common'

/**
 * Privacy (B-W1-36): per company, the duties the privacy overview (GET /privacy/overview, "Your privacy duties") reads
 * from the records as not done: the record of processing activities, the public, staff and worker notices, the signed
 * DPIA. Missing the worker notice or the DPIA keeps floor work that records workers off: urgent.
 */

/** PRIVACY_DUTY: one row per company with a duty open. */
export const privacyDuty: Source = async ({ caller, viewer }) => {
  const overview = await privacyOverview(caller, {}, viewer.now)
  const open = overview.companies.filter((entry) => entry.duties.some((duty) => !duty.done))
  const since = await caller.withClient(async (db) =>
    new Map((await db.company.findMany({ where: { id: { in: open.map((entry) => entry.company.id) } }, select: { id: true, createdAt: true } })).map((row) => [row.id, row.createdAt])),
  )
  const candidates: AttentionCandidate[] = open.map((entry) => {
    const duties = entry.duties.filter((duty) => !duty.done).map((duty) => duty.key)
    return {
      kind: 'PRIVACY_DUTY',
      state: 'OPEN',
      severity: privacySeverity(duties),
      record: { type: 'Company', id: entry.company.id, label: entry.company.code },
      scope: { companyId: entry.company.id, siteId: null, partyId: null },
      ...privacyDutyWords({ company: entry.company.name, duties }),
      due: null,
      since: since.get(entry.company.id) ?? viewer.now,
      condition: duties,
    }
  })
  return { kind: 'PRIVACY_DUTY', candidates: [...candidates, ...(await requestsToAnswer(caller, viewer))], complete: true }
}

/** The time the law gives runs out in so many days: early enough to answer, late enough to be no noise. */
const SOON_DAYS = 7

/** What people asked about their own data (their data, a correction, to be forgotten) and nobody answered: one row per company, from a week before the time is over. */
async function requestsToAnswer(caller: CommandCaller, viewer: Viewer): Promise<AttentionCandidate[]> {
  if (!holds(viewer.actor, PRIVACY_REQUESTS_MANAGE)) return []
  const open = await caller.withClient((db) =>
    db.dataRequest.findMany({ where: { status: { in: [...OPEN_REQUEST_STATUSES] } }, orderBy: [{ dueAt: 'asc' }, { id: 'asc' }], take: SOURCE_LIMIT, select: { id: true, companyId: true, status: true, dueAt: true, extendedDueAt: true, receivedAt: true, company: { select: { code: true, legalName: true, tradeName: true } } } }),
  )
  const companies = new Map<string, { readonly row: (typeof open)[number]; readonly late: boolean; readonly dueAt: Date }[]>()
  for (const row of open) {
    const { dueAt, overdue } = clockOf(row, viewer.now)
    if (!overdue && dueAt.getTime() - viewer.now.getTime() > SOON_DAYS * 86_400_000) continue
    companies.set(row.companyId, [...(companies.get(row.companyId) ?? []), { row, late: overdue, dueAt }])
  }
  return [...companies].map(([companyId, asked]) => {
    const late = asked.filter((entry) => entry.late).length
    const first = asked.reduce((soonest, entry) => (entry.dueAt < soonest.dueAt ? entry : soonest))
    const { company } = first.row
    return {
      kind: 'PRIVACY_DUTY',
      state: 'REQUESTS',
      severity: late > 0 ? 'HIGH' : 'MEDIUM',
      record: { type: 'Company', id: companyId, label: company.code },
      scope: { companyId, siteId: null, partyId: null },
      act: [PRIVACY_REQUESTS_MANAGE],
      ...privacyRequestsWords({ company: company.tradeName ?? company.legalName, late, soon: asked.length, dueDate: businessDate(first.dueAt) }),
      due: businessDate(first.dueAt),
      since: asked.reduce((oldest, entry) => (entry.row.receivedAt < oldest ? entry.row.receivedAt : oldest), first.row.receivedAt),
      subKey: 'requests',
      condition: asked.map((entry) => entry.row.id).sort(),
    }
  })
}
