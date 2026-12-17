import { PEOPLE_VIEW } from '@nexus/factory-domain/people/employees/permissions'
import { PEOPLE_EARNINGS_RECORDS, PEOPLE_EARNINGS_VIEW } from '@nexus/factory-domain/people/earnings/permissions'
import { PEOPLE_PIECERATES_VIEW } from '@nexus/factory-domain/people/piecerates/permissions'
import { PEOPLE_SHIFTS_VIEW } from '@nexus/factory-domain/people/shifts/permissions'
import { PEOPLE_SKILLS_VIEW } from '@nexus/factory-domain/people/skills/permissions'
import { SAFETY_VIEW } from '@nexus/factory-domain/safety/organisation/permissions'
import { EMPLOYEE_FILTERS, HELD_SCAN_FILTERS, INSTRUCTION_FILTERS, LEDGER_FILTERS, OVERTIME_REQUEST_FILTERS, RATE_FILTERS, ROSTER_FILTERS, SKILL_MATRIX_FILTERS, UNLINKED_WORKER_FILTERS } from '@nexus/factory-domain/views/filters/lists/people'
import { officeOf as peopleDoor } from '../../../modules/people/employees/access'
import { employeeWall, unlinkedWall } from '../../../modules/people/employees/employees'
import { ledgerDoor, ledgerWall } from '../../../modules/people/earnings/entries'
import { heldWall } from '../../../modules/people/earnings/held'
import { tableWall } from '../../../modules/people/piecerates/store'
import { overtimeRequestWall } from '../../../modules/people/shifts/overtime'
import { rosterWall } from '../../../modules/people/shifts/roster'
import { matrixWall } from '../../../modules/people/skills/matrix'
import { styleBrandWhere } from '../../../modules/product/styles/store'
import { inSafety } from './plant'
import { choicesOf, companyChoices, filterSource, libraryOperationChoices, lineChoices, machineClassChoices, namedCodes, operationChoices, plainChoices, rowChoices, siteChoices, styleChoices, teamChoices, type ChoicesRead, type FilterSource } from '../source'

/**
 * N33 — the choices of the filter bars of the people pages, each through the list's own door and wall. Never a person's name: a choice
 * is a place, a team, a step or a word of the rows. A page that reads its list whole names its choices itself (the Teams view).
 */
const monthIn = (locale: 'en' | 'it', start: Date): string => new Intl.DateTimeFormat(locale === 'it' ? 'it-IT' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(start)
/** The pay periods of the ledger's entries, the newest first. Few (one a month): read whole, typing searches the month's name. */
const payPeriodChoices: ChoicesRead = async ({ db, actor }, ask) => {
  const needle = ask.q?.toLowerCase()
  const all = (await db.payPeriod.findMany({ where: { entries: { some: ledgerWall(actor) } }, orderBy: [{ periodStart: 'desc' }, { id: 'asc' }], select: { id: true, periodStart: true } })).map((row) => ({ value: row.id, label: monthIn('en', row.periodStart), names: { en: monthIn('en', row.periodStart), it: monthIn('it', row.periodStart) } }))
  return { choices: needle ? all.filter((choice) => ask.picked.includes(choice.value) || Object.values(choice.names).some((name) => name.toLowerCase().includes(needle))) : all, more: false }
}

export const PEOPLE_FILTERS: readonly FilterSource[] = [
  filterSource(EMPLOYEE_FILTERS, peopleDoor, PEOPLE_VIEW, {
    department: plainChoices(async ({ db, actor }) => (await db.employee.findMany({ where: employeeWall(actor), distinct: ['department'], select: { department: true } })).map((row) => row.department)),
    team: teamChoices((actor) => ({ members: { some: { until: null, employee: { is: employeeWall(actor) } } } })),
    line: lineChoices((actor) => ({ homeEmployees: { some: employeeWall(actor) } })),
    role: plainChoices(async ({ db, actor }) => (await db.employee.findMany({ where: employeeWall(actor), distinct: ['jobRole'], select: { jobRole: true } })).map((row) => row.jobRole)),
    company: companyChoices((actor) => ({ sites: { some: { employees: { some: employeeWall(actor) } } } })),
    site: siteChoices((actor) => ({ employees: { some: employeeWall(actor) } })),
  }),
  filterSource(UNLINKED_WORKER_FILTERS, peopleDoor, PEOPLE_VIEW, {
    site: siteChoices((actor) => ({ workers: { some: unlinkedWall(actor) } })),
    language: namedCodes('language', async ({ db, actor }) => (await db.worker.findMany({ where: unlinkedWall(actor), distinct: ['locale'], select: { locale: true } })).map((row) => row.locale)),
  }),
  filterSource(ROSTER_FILTERS, peopleDoor, PEOPLE_SHIFTS_VIEW, {
    line: lineChoices((actor) => ({ OR: [{ homeEmployees: { some: rosterWall(actor) } }, { teams: { some: { members: { some: { until: null, employee: { is: rosterWall(actor) } } } } } }] })),
    team: teamChoices((actor) => ({ members: { some: { until: null, employee: { is: rosterWall(actor) } } } })),
    site: siteChoices((actor) => ({ employees: { some: rosterWall(actor) } })),
  }),
  filterSource(OVERTIME_REQUEST_FILTERS, peopleDoor, PEOPLE_SHIFTS_VIEW, {
    line: lineChoices((actor) => ({ overtimeRequests: { some: overtimeRequestWall(actor) } })),
    site: siteChoices((actor) => ({ overtimeRequests: { some: overtimeRequestWall(actor) } })),
  }),
  filterSource(RATE_FILTERS, peopleDoor, PEOPLE_PIECERATES_VIEW, {
    product: styleChoices((actor) => ({ pieceRateTables: { some: tableWall(actor) } })),
    operation: libraryOperationChoices((actor) => ({ pieceRateEntries: { some: { rateVersion: { is: { table: { is: tableWall(actor) } } } } } })),
    table: ({ db, actor }, ask) =>
      choicesOf(
        ask,
        ({ search, ids }, take) =>
          db.pieceRateTable.findMany({ where: { AND: [tableWall(actor), ids ? { id: { in: [...ids] } } : {}, search ? { OR: [{ code: { contains: search, mode: 'insensitive' } }, { name: { contains: search, mode: 'insensitive' } }] } : {}] }, orderBy: [{ code: 'asc' }, { id: 'asc' }], take, select: { id: true, code: true, name: true } }),
        (row) => `${row.code} · ${row.name}`,
      ),
  }),
  filterSource(LEDGER_FILTERS, ledgerDoor, PEOPLE_EARNINGS_RECORDS, {
    period: payPeriodChoices,
    // A scan's line is its station's, else the tablet's.
    line: lineChoices((actor) => ({ OR: [{ stations: { some: { operationScans: { some: { earningsEntries: { some: ledgerWall(actor) } } } } } }, { devices: { some: { operationScans: { some: { stationId: null, earningsEntries: { some: ledgerWall(actor) } } } } } }] })),
    operation: operationChoices((actor) => ({ scans: { some: { earningsEntries: { some: ledgerWall(actor) } } } })),
    site: siteChoices((actor) => ({ earningsEntries: { some: ledgerWall(actor) } })),
  }),
  filterSource(HELD_SCAN_FILTERS, peopleDoor, PEOPLE_EARNINGS_VIEW, {
    operation: operationChoices((actor) => ({ scans: { some: { heldScans: { some: heldWall(actor) } } } })),
    // The list names no product; its choices keep the brand wall (a customer's private style is theirs).
    product: styleChoices((actor) => ({ AND: [styleBrandWhere(actor, PEOPLE_EARNINGS_VIEW), { workOrders: { some: { scans: { some: { heldScans: { some: heldWall(actor) } } } } } }] })),
    site: siteChoices((actor) => ({ heldScans: { some: heldWall(actor) } })),
  }),
  filterSource(SKILL_MATRIX_FILTERS, peopleDoor, PEOPLE_SKILLS_VIEW, {
    line: lineChoices((actor) => ({ OR: [{ homeEmployees: { some: { AND: [matrixWall(actor), { teamMemberships: { none: { until: null, team: { lineId: { not: null } } } } }] } } }, { teams: { some: { members: { some: { until: null, employee: { is: matrixWall(actor) } } } } } }] })),
    team: teamChoices((actor) => ({ members: { some: { until: null, employee: { is: matrixWall(actor) } } } })),
    skill: rowChoices(async ({ db, actor }) =>
      (await db.skill.findMany({ where: { status: 'ACTIVE', holders: { some: { removedAt: null, employee: { is: matrixWall(actor) } } } }, select: { id: true, name: true, nameI18n: true } })).map((row) => ({ value: row.id, label: row.name, names: (row.nameI18n ?? {}) as Record<string, string> })),
    ),
    machine: machineClassChoices((actor) => ({ authorisations: { some: { revokedAt: null, employee: { is: matrixWall(actor) } } } })),
    site: siteChoices((actor) => ({ employees: { some: matrixWall(actor) } })),
  }),
  filterSource(INSTRUCTION_FILTERS, peopleDoor, SAFETY_VIEW, {
    machine: inSafety((wall) => machineClassChoices((actor) => ({ instructionRecords: { some: wall(actor) } }))),
    site: inSafety((wall) => siteChoices((actor) => ({ instructionRecords: { some: wall(actor) } }))),
  }),
]
