import { ABSENCE_STATES } from '../../../people/attendance/absences'
import { ANOMALY_KINDS, DAY_STATUSES } from '../../../people/attendance/rules'
import { EARNINGS_KINDS, HOLD_REASONS } from '../../../people/earnings/rules'
import { EMPLOYEE_CONTRACTS, EMPLOYEE_KINDS, LIFECYCLES } from '../../../people/employees/rules'
import { ENTRY_STATUSES, OVERTIME_CLASSES } from '../../../people/overtime/rules'
import { TIMESHEET_STAGES } from '../../../people/overtime/timesheets'
import type { VersionState } from '../../../people/piecerates/rates'
import { OVERTIME_STATUSES } from '../../../people/shifts/rules'
import { listFilters, PAST, type RowValues } from '../spec'

/**
 * N33 — the filter bars of the people pages. No field is a person, and none tells one person's hours, pay or health (Statuto dei
 * Lavoratori art. 4; the Owner's answer W1, in the code as `refusePersonKeys`). Where a row IS a person (the staff list, the skills)
 * the search finds a name; the bar does not.
 */

const YES_NO = ['yes', 'no'] as const

/** Where the floor worker notice of a person's sign-in stands, as the Notice column says it. */
export const NOTICE_STATES = ['MISSING', 'ACKNOWLEDGED', 'NONE_IN_FORCE'] as const

/** Employees. `department` and `role` are the words of the record; `line` is the home line; `start` is the first day, also one ahead. */
export const EMPLOYEE_FILTERS = listFilters({
  list: 'people.employees',
  fields: [
    { key: 'department', kind: 'choice', codes: true },
    { key: 'team', kind: 'choice' },
    { key: 'line', kind: 'choice' },
    { key: 'role', kind: 'choice', codes: true },
    { key: 'kind', kind: 'choice', values: EMPLOYEE_KINDS },
    { key: 'contract', kind: 'choice', values: EMPLOYEE_CONTRACTS },
    { key: 'status', kind: 'choice', values: LIFECYCLES },
    { key: 'company', kind: 'choice' },
    { key: 'site', kind: 'choice' },
    { key: 'start', kind: 'day', words: ['today', 'this-week', 'next-30-days', 'last-30-days'] },
    { key: 'notice', kind: 'choice', values: NOTICE_STATES },
  ],
})

/** The floor workers with no employee record. */
export const UNLINKED_WORKER_FILTERS = listFilters({
  list: 'people.employees.unlinked',
  fields: [
    { key: 'site', kind: 'choice' },
    { key: 'language', kind: 'choice', codes: true },
    { key: 'added', kind: 'day', words: PAST },
  ],
})

/** The Teams view: its cards and its members, by their team. The page reads every team, so it names the choices itself. */
export const TEAM_FILTERS = listFilters({
  list: 'people.employees.teams',
  fields: [
    { key: 'team', kind: 'choice' },
    { key: 'line', kind: 'choice' },
    { key: 'site', kind: 'choice' },
  ],
})
export const TEAM_VALUES: RowValues<typeof TEAM_FILTERS, { readonly id: string; readonly line: { readonly id: string } | null; readonly site: { readonly id: string } }> = {
  team: (team) => team.id,
  line: (team) => team.line?.id,
  site: (team) => team.site.id,
}

/**
 * Attendance days of one site and month (both have their own control: each site has its own legal text). `team` is today's, `line` the
 * home line; the page reads the site's teams and lines whole and names them itself. No person, no minutes (W1).
 */
export const ATTENDANCE_DAY_FILTERS = listFilters({
  list: 'people.attendance',
  fields: [
    { key: 'date', kind: 'day', words: PAST },
    { key: 'team', kind: 'choice' },
    { key: 'line', kind: 'choice' },
    { key: 'status', kind: 'choice', values: DAY_STATUSES },
    { key: 'anomaly', kind: 'choice', values: ANOMALY_KINDS },
    { key: 'absence', kind: 'choice', values: ABSENCE_STATES },
    { key: 'manual', kind: 'choice', values: YES_NO },
  ],
})

/** Overtime worked, to approve. `planned`: it came from a planned request. */
export const OVERTIME_ENTRY_FILTERS = listFilters({
  list: 'people.attendance.overtime',
  fields: [
    { key: 'date', kind: 'day', words: PAST },
    { key: 'team', kind: 'choice' },
    { key: 'line', kind: 'choice' },
    { key: 'class', kind: 'choice', values: OVERTIME_CLASSES },
    { key: 'state', kind: 'choice', values: ENTRY_STATUSES },
    { key: 'planned', kind: 'choice', values: YES_NO },
  ],
})

/** The roster sheet. `line`: the home line or the team's, as the sheet groups it. Its days stay a control of their own. */
export const ROSTER_FILTERS = listFilters({
  list: 'people.shifts.roster',
  fields: [
    { key: 'line', kind: 'choice' },
    { key: 'team', kind: 'choice' },
    { key: 'site', kind: 'choice' },
  ],
})

/** Overtime asked for a day, also one ahead. `stage` as the list says it: a request reads Agreed once somebody said yes. */
export const OVERTIME_REQUEST_FILTERS = listFilters({
  list: 'people.shifts',
  fields: [
    { key: 'date', kind: 'day', words: ['today', 'tomorrow', 'this-week', 'next-week', 'next-30-days', 'last-week'] },
    { key: 'line', kind: 'choice' },
    { key: 'stage', kind: 'choice', values: OVERTIME_STATUSES },
    { key: 'site', kind: 'choice' },
  ],
})

/** The skills matrix. `line`: the team's line, else the home line, as a row shows it. `skill`: they hold a level of it; `machine`: they are authorised on the type. */
export const SKILL_MATRIX_FILTERS = listFilters({
  list: 'people.skills',
  fields: [
    { key: 'line', kind: 'choice' },
    { key: 'team', kind: 'choice' },
    { key: 'skill', kind: 'choice' },
    { key: 'machine', kind: 'choice' },
    { key: 'site', kind: 'choice' },
  ],
})

/** Piece rates: the rates of the tables of one site (the top bar's). `product`: the style its table is for. No rate in it: an amount is never a filter here. */
export const RATE_FILTERS = listFilters({
  list: 'people.piecerates',
  fields: [
    { key: 'product', kind: 'choice' },
    { key: 'operation', kind: 'choice' },
    { key: 'table', kind: 'choice' },
    { key: 'status', kind: 'choice', values: ['DRAFT', 'PROVISIONAL', 'CONFIRMED', 'SUPERSEDED', 'CANCELLED'] as const satisfies readonly VersionState[] },
    { key: 'effective', kind: 'day', words: ['today', 'this-week', 'this-month', 'next-30-days', 'last-30-days'] },
  ],
})
export interface RateFacts {
  readonly table: { readonly id: string }
  readonly style: { readonly id: string } | null
  readonly rate: { readonly operation: { readonly id: string } }
  readonly version: { readonly state: string; readonly effectiveFrom: string }
}
export const RATE_VALUES: RowValues<typeof RATE_FILTERS, RateFacts> = {
  product: (row) => row.style?.id,
  operation: (row) => row.rate.operation.id,
  table: (row) => row.table.id,
  status: (row) => row.version.state,
  effective: (row) => row.version.effectiveFrom,
}

/** The earnings ledger. It names nobody, and neither does the bar (W1). `operation`: the step's code. */
export const LEDGER_FILTERS = listFilters({
  list: 'people.piecerates.ledger',
  fields: [
    { key: 'period', kind: 'choice' },
    { key: 'date', kind: 'day', words: PAST },
    { key: 'line', kind: 'choice' },
    { key: 'operation', kind: 'choice', codes: true },
    { key: 'kind', kind: 'choice', values: EARNINGS_KINDS },
    { key: 'site', kind: 'choice' },
  ],
})

/** Held scans: who it was opens inside one record, with the right. `date`: when the work was scanned. */
export const HELD_SCAN_FILTERS = listFilters({
  list: 'people.piecerates.held',
  fields: [
    { key: 'date', kind: 'day', words: PAST },
    { key: 'operation', kind: 'choice', codes: true },
    { key: 'product', kind: 'choice' },
    { key: 'reason', kind: 'choice', values: HOLD_REASONS },
    { key: 'site', kind: 'choice' },
  ],
})

/** Payroll files: the company's own (the top bar's). `year`: of the month it pays; `sent`: a secure link went out by e-mail. No amount, no person. */
export const PAYROLL_FILE_FILTERS = listFilters({
  list: 'people.payroll',
  fields: [
    { key: 'year', kind: 'choice', codes: true },
    { key: 'status', kind: 'choice', values: ['DRAFT', 'EXPORTED', 'CANCELLED'] },
    { key: 'sent', kind: 'choice', values: YES_NO },
    { key: 'layout', kind: 'choice' },
  ],
})

/**
 * Efficiency: planned against actual by operation, and the standards to review. The page reads both whole, so the browser picks. Never a
 * person; a row with too few people stays a row that says so (its figures hidden), and the bar has no figure as a filter.
 */
export const EFFICIENCY_OPERATION_FILTERS = listFilters({
  list: 'people.efficiency.operations',
  fields: [
    { key: 'product', kind: 'choice' },
    { key: 'operation', kind: 'choice' },
    { key: 'state', kind: 'choice', values: ['REVIEW', 'WITHIN', 'TOO_FEW_BUNDLES', 'TOO_FEW_PEOPLE'] },
  ],
})
export const STANDARD_REVIEW_FILTERS = listFilters({
  list: 'people.efficiency.review',
  fields: [
    { key: 'product', kind: 'choice' },
    { key: 'operation', kind: 'choice' },
    { key: 'reason', kind: 'choice', values: ['OFF_STANDARD', 'INVESTIGATING', 'SENT'] },
    { key: 'since', kind: 'day', words: PAST },
  ],
})

/**
 * People by customer: rows are office people, columns are customers. `work` and `nobody` pick the people; `customer` picks the COLUMNS, so
 * everybody stays and can be given to it. The page reads all of it (its right reaches every customer), so the browser picks.
 */
export const PEOPLE_BY_CUSTOMER_FILTERS = listFilters({
  list: 'people.by-customer',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'work', kind: 'choice', values: ['SALES', 'DESIGNER', 'OTHER'] },
    { key: 'nobody', kind: 'choice', values: YES_NO },
  ],
})

/** The types of safety course (the same list as safety/training/rules, whose file reaches node:crypto and never enters the browser). */
const COURSE_TYPES = ['GENERAL', 'SPECIFIC_LOW', 'SPECIFIC_MEDIUM', 'SPECIFIC_HIGH', 'SUPERVISOR', 'MANAGER', 'RLS', 'FIRST_AID', 'FIRE', 'FORKLIFT', 'OTHER'] as const

/** The course catalogue. */
export const COURSE_FILTERS = listFilters({
  list: 'people.skills.courses',
  fields: [
    { key: 'type', kind: 'choice', values: COURSE_TYPES },
    { key: 'inPerson', kind: 'choice', values: YES_NO },
    { key: 'status', kind: 'choice', values: ['ACTIVE', 'ARCHIVED'] },
  ],
})

/** Who needs what: roles and machine types with their counts (no name). `state`: some course of the row is so. The page reads every row and names the courses itself. */
export const TRAINING_NEED_FILTERS = listFilters({
  list: 'people.skills.needs',
  fields: [
    { key: 'kind', kind: 'choice', values: ['role', 'class'] },
    { key: 'course', kind: 'choice' },
    { key: 'state', kind: 'choice', values: ['OVERDUE', 'DUE', 'MET'] },
  ],
})

/** The instruction register (art. 37 c.5). A row names the person; the bar does not. */
export const INSTRUCTION_FILTERS = listFilters({
  list: 'people.skills.instruction',
  fields: [
    { key: 'date', kind: 'day', words: PAST },
    { key: 'state', kind: 'choice', values: ['unsigned', 'signed', 'voided'] },
    { key: 'machine', kind: 'choice' },
    { key: 'site', kind: 'choice' },
  ],
})

/** A month's timesheets. `stage`: whose turn it is; `returned`: sent back. */
export const TIMESHEET_FILTERS = listFilters({
  list: 'people.attendance.timesheets',
  fields: [
    { key: 'team', kind: 'choice' },
    { key: 'line', kind: 'choice' },
    { key: 'stage', kind: 'choice', values: TIMESHEET_STAGES },
    { key: 'returned', kind: 'choice', values: YES_NO },
  ],
})
