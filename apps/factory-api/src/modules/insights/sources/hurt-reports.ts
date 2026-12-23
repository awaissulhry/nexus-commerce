import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { hurtReportWords } from '@nexus/factory-domain/insights/words'
import { deadlineWords } from '../../safety/incidents/notices'
import { hurtCallsWaiting } from '../../safety/incidents/hurt-calls'
import type { Source } from './common'
import { BUSINESS_TIME_ZONE } from '@nexus/factory-domain/core/time'

/**
 * A call for a hurt person is closed and has no report (modules/safety/incidents/hurt-calls.ts, the same list and wall as the page of the
 * incidents). Gone when the report is made or somebody said why there is none. Where and when; never who, never a word of the call.
 */
export const hurtReports: Source = async ({ caller }) => {
  const { calls, more } = await hurtCallsWaiting(caller, {})
  const sites = calls.length === 0 ? [] : await caller.withClient((db) => db.site.findMany({ where: { id: { in: [...new Set(calls.map((call) => call.site.id))] } }, select: { id: true, timezone: true } }))
  const zoneOf = new Map(sites.map((site) => [site.id, site.timezone]))
  const candidates: AttentionCandidate[] = calls.map((call) => {
    const place = call.station?.name ?? call.place ?? call.site.name
    return {
      kind: 'HURT_REPORT' as const,
      // Somebody said that it was a mistake: one press answers it, so it does not shout for a report.
      state: call.mistake ? 'CALLED_OFF' : 'WAITS',
      severity: call.mistake ? ('MEDIUM' as const) : ('HIGH' as const),
      record: { type: 'HelpCall', id: call.id, label: place },
      scope: { companyId: call.companyId, siteId: call.site.id, partyId: null },
      ...hurtReportWords({ mistake: call.mistake, place, calledAt: deadlineWords(new Date(call.calledAt), zoneOf.get(call.site.id) ?? BUSINESS_TIME_ZONE) }),
      due: null,
      since: new Date(call.closedAt ?? call.calledAt),
      condition: [call.mistake ? 'CALLED_OFF' : 'WAITS'],
    }
  })
  return { kind: 'HURT_REPORT', candidates, complete: !more }
}
