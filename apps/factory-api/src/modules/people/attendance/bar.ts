import type { Prisma } from '@nexus/factory-db'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import type { EntryStatus, OvertimeClass } from '@nexus/factory-domain/people/overtime/rules'
import { TIMESHEET_STATUSES, stageOf } from '@nexus/factory-domain/people/overtime/timesheets'
import type { AnomalyKind, DayStatus } from '@nexus/factory-domain/people/attendance/rules'
import { ATTENDANCE_DAY_FILTERS, OVERTIME_ENTRY_FILTERS, TIMESHEET_FILTERS } from '@nexus/factory-domain/views/filters/lists/people'
import type { OfficeContext } from '../../../core/context'
import { actorOf } from '../../../core/context'
import { asksOf, choiceOf, dayWhere, filterWhere } from '../../../platform/list-filters/where'
import { dateOf } from '../employees/access'

/**
 * N33 — the filter bars of Attendance (days, overtime worked, timesheets) as questions of the database, beside the site's wall and its
 * legal gate, never in their place. No bar knows a person (Owner answer W1): a team and a line are the finest cut.
 */

/** In a team during these days (today: a list of days; the month: its timesheets). */
const inTeams = (teams: readonly string[], from: BusinessDate, to: BusinessDate): Prisma.EmployeeWhereInput => ({ teamMemberships: { some: { teamId: { in: [...teams] }, since: { lte: dateOf(to) }, OR: [{ until: null }, { until: { gte: dateOf(from) } }] } } })
const onLines = (lines: readonly string[]): Prisma.EmployeeWhereInput => ({ homeLineId: { in: [...lines] } })
const yesNo = <Where>(values: readonly string[], where: (yes: boolean) => Where): { OR: Where[] } => ({ OR: values.map((value) => where(value === 'yes')) })

/** A planned day nobody clocked in, past, with no absence code (`absenceMissing`). */
const uncoded = (today: BusinessDate): Prisma.AttendanceDayWhereInput => ({ plannedStartMinute: { not: null }, firstInAt: null, absenceMinutes: 0, date: { lt: dateOf(today) } })
const absenceWhere = (state: string, today: BusinessDate): Prisma.AttendanceDayWhereInput => (state === 'MISSING' ? uncoded(today) : state === 'CODED' ? { absenceMinutes: { gt: 0 } } : { absenceMinutes: 0, NOT: uncoded(today) })

/** The bar of Days. `people`: the teams and lines alone, for the size of the group a figure speaks about (ANA-075). */
export function daysBar(context: OfficeContext, term: string | undefined, today: BusinessDate) {
  const asks = asksOf(actorOf(context), ATTENDANCE_DAY_FILTERS, term)
  const teams = choiceOf(asks, 'team')
  const lines = choiceOf(asks, 'line')
  return {
    teams,
    lines,
    kinds: choiceOf(asks, 'anomaly') as readonly AnomalyKind[] | undefined,
    people: { AND: [...(teams ? [inTeams(teams, today, today)] : []), ...(lines ? [onLines(lines)] : [])] } satisfies Prisma.EmployeeWhereInput,
    where: filterWhere<typeof ATTENDANCE_DAY_FILTERS, Prisma.AttendanceDayWhereInput>(ATTENDANCE_DAY_FILTERS, asks, {
      date: (ask) => dayWhere<Prisma.AttendanceDayWhereInput>(ask, { today, column: (date) => (date ? { date } : { id: { in: [] } }) }),
      team: ({ values }) => ({ employee: inTeams(values, today, today) }),
      line: ({ values }) => ({ employee: onLines(values) }),
      status: ({ values }) => ({ status: { in: [...values] as DayStatus[] } }),
      anomaly: ({ values }) => ({ anomalies: { some: { kind: { in: [...values] as AnomalyKind[] }, resolvedAt: null } } }),
      absence: ({ values }) => ({ OR: values.map((state) => absenceWhere(state, today)) }),
      manual: ({ values }) => yesNo(values, (manual) => ({ manual })),
    }),
  }
}

/** The bar of Overtime to approve. */
export function overtimeBar(context: OfficeContext, term: string | undefined, today: BusinessDate) {
  const asks = asksOf(actorOf(context), OVERTIME_ENTRY_FILTERS, term)
  const teams = choiceOf(asks, 'team')
  const lines = choiceOf(asks, 'line')
  return {
    people: { AND: [...(teams ? [inTeams(teams, today, today)] : []), ...(lines ? [onLines(lines)] : [])] } satisfies Prisma.EmployeeWhereInput,
    where: filterWhere<typeof OVERTIME_ENTRY_FILTERS, Prisma.OvertimeEntryWhereInput>(OVERTIME_ENTRY_FILTERS, asks, {
      date: (ask) => dayWhere<Prisma.OvertimeEntryWhereInput>(ask, { today, column: (date) => (date ? { date } : { id: { in: [] } }) }),
      team: ({ values }) => ({ employee: inTeams(values, today, today) }),
      line: ({ values }) => ({ employee: onLines(values) }),
      class: ({ values }) => ({ kind: { in: [...values] as OvertimeClass[] } }),
      state: ({ values }) => ({ status: { in: [...values] as EntryStatus[] } }),
      planned: ({ values }) => yesNo(values, (planned) => ({ requestId: planned ? { not: null } : null })),
    }),
  }
}

/** The bar of Timesheets: a team of the month the sheet is of. */
export const timesheetBar = (context: OfficeContext, term: string | undefined, month: { readonly from: BusinessDate; readonly to: BusinessDate }) =>
  filterWhere<typeof TIMESHEET_FILTERS, Prisma.TimesheetApprovalWhereInput>(TIMESHEET_FILTERS, asksOf(actorOf(context), TIMESHEET_FILTERS, term), {
    team: ({ values }) => ({ employee: inTeams(values, month.from, month.to) }),
    line: ({ values }) => ({ employee: onLines(values) }),
    stage: ({ values }) => ({ status: { in: TIMESHEET_STATUSES.filter((status) => values.includes(stageOf(status))) } }),
    returned: ({ values }) => yesNo(values, (returned) => ({ returnedAt: returned ? { not: null } : null })),
  })
