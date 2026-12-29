import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { privacySeverity } from '@nexus/factory-domain/insights/states'
import { privacyDutyWords } from '@nexus/factory-domain/insights/words'
import { privacyOverview } from '../../../platform/privacy/overview'
import { systemView } from '../../production/scans/access'
import type { Source } from './common'

/**
 * Privacy (B-W1-36): per company, the duties the privacy overview (GET /privacy/overview, "Your privacy duties") reads
 * from the records as not done: the record of processing activities, the public, staff and worker notices, the signed
 * DPIA. Missing the worker notice or the DPIA keeps floor work that records workers off: urgent, as soon as a worker is there. A factory with no
 * worker and no customer yet keeps nobody's data: "Get the factory ready" asks for the same papers, and nothing red stands beside it.
 */

/** PRIVACY_DUTY: one row per company with a duty open. */
export const privacyDuty: Source = async ({ caller, viewer }) => {
  const overview = await privacyOverview(caller, {}, viewer.now)
  const due = overview.companies.filter((entry) => entry.duties.some((duty) => !duty.done))
  // Read as the system: a reader who may not see the workers or the customers must not take them for none.
  const people = due.length === 0 ? null : await systemView(caller).withClient(async (db) => ({
    workers: new Set((await db.site.findMany({ where: { companyId: { in: due.map((entry) => entry.company.id) }, workers: { some: {} } }, select: { companyId: true } })).map((site) => site.companyId)),
    anybody: (await db.worker.findFirst({ select: { id: true } })) !== null || (await db.party.findFirst({ select: { id: true } })) !== null,
  }))
  const open = people?.anybody ? due : []
  const since = await caller.withClient(async (db) =>
    new Map((await db.company.findMany({ where: { id: { in: open.map((entry) => entry.company.id) } }, select: { id: true, createdAt: true } })).map((row) => [row.id, row.createdAt])),
  )
  const candidates: AttentionCandidate[] = open.map((entry) => {
    const duties = entry.duties.filter((duty) => !duty.done).map((duty) => duty.key)
    return {
      kind: 'PRIVACY_DUTY',
      state: 'OPEN',
      severity: privacySeverity(duties, people!.workers.has(entry.company.id)),
      record: { type: 'Company', id: entry.company.id, label: entry.company.code },
      scope: { companyId: entry.company.id, siteId: null, partyId: null },
      ...privacyDutyWords({ company: entry.company.name, duties }),
      due: null,
      since: since.get(entry.company.id) ?? viewer.now,
      condition: duties,
    }
  })
  return { kind: 'PRIVACY_DUTY', candidates, complete: true }
}
