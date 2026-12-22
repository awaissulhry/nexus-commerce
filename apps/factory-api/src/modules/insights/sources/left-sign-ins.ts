import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { leftSignInWords } from '@nexus/factory-domain/insights/words'
import { loginRights } from '../../people/everybody/access'
import { nameOf } from '../../people/employees/store'
import { officeOf } from '../../people/employees/access'
import { asDay, dayOf, SOURCE_LIMIT, type Source } from './common'

/**
 * Somebody who left, or whose last day has passed, and whose office sign-in still works (invited, active or paused: only a closed one is
 * shut for good). The app closes no office account by itself: whoever may close it finds the person here until it is done, on People ›
 * Everybody, one press. Only for who looks after the sign-ins of every customer, as the page asks it.
 */
export const leftSignIns: Source = async ({ caller, viewer }) => {
  const rights = loginRights(officeOf(caller))
  if (!rights.view || !rights.close) return { kind: 'LEFT_SIGN_IN_OPEN', candidates: [], complete: true }
  const rows = await caller.withClient((db) =>
    db.employee.findMany({
      where: {
        addedByMistakeAt: null,
        user: { audience: 'OFFICE', status: { not: 'DEACTIVATED' } },
        OR: [{ status: 'LEFT' }, { leaverCases: { some: { status: 'OPEN', lastWorkingDay: { lt: asDay(viewer.today) } } } }],
      },
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
      take: SOURCE_LIMIT + 1,
      select: { id: true, companyId: true, siteId: true, firstName: true, lastName: true, endDate: true, updatedAt: true, user: { select: { status: true } }, leaverCases: { where: { status: 'OPEN' }, take: 1, select: { lastWorkingDay: true } } },
    }),
  )
  const candidates: AttentionCandidate[] = rows.slice(0, SOURCE_LIMIT).map((row) => {
    const last = row.leaverCases[0]?.lastWorkingDay ?? row.endDate
    const name = nameOf(row)
    return {
      kind: 'LEFT_SIGN_IN_OPEN' as const,
      state: 'OPEN',
      severity: 'HIGH' as const,
      record: { type: 'Employee', id: row.id, label: name },
      scope: { companyId: row.companyId, siteId: row.siteId, partyId: null },
      ...leftSignInWords({ name, day: last ? dayOf(last) : '-' }),
      due: null,
      since: last ?? row.updatedAt,
      condition: ['OPEN'],
    }
  })
  return { kind: 'LEFT_SIGN_IN_OPEN', candidates, complete: rows.length <= SOURCE_LIMIT }
}
