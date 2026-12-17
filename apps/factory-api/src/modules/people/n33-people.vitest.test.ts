import { describe, expect, it } from 'vitest'
import { COURSE_TYPES } from '@nexus/factory-domain/safety/training/rules'
import { ATTENDANCE_DAY_FILTERS, COURSE_FILTERS, EMPLOYEE_FILTERS, HELD_SCAN_FILTERS, INSTRUCTION_FILTERS, LEDGER_FILTERS, OVERTIME_ENTRY_FILTERS, OVERTIME_REQUEST_FILTERS, PAYROLL_FILE_FILTERS, RATE_FILTERS, RATE_VALUES, type RateFacts, ROSTER_FILTERS, SKILL_MATRIX_FILTERS, TIMESHEET_FILTERS, UNLINKED_WORKER_FILTERS } from '@nexus/factory-domain/views/filters/lists/people'
import { askOnlyCaller, askOnlyClient, everyAsk } from '../../platform/list-filters/testing/ask-only'
import { earningsLedger } from '../../platform/exports/sources/earnings-ledger'
import { readTerm, rowTest } from '@nexus/factory-domain/views/filters/spec'
import { exportsBar as payrollBar } from './payroll/exports'
import { ledger, ledgerDoor } from './earnings/entries'
import { listHeld } from './earnings/held'
import { daysBar, overtimeBar, timesheetBar } from './attendance/bar'
import { employeeCounts, listEmployees, unlinkedWorkers } from './employees/employees'
import { listRequests as listOvertimeRequests, stageWhere } from './shifts/overtime'
import { readRoster } from './shifts/roster'
import { skillsMatrix } from './skills/matrix'
import { listInstruction } from '../safety/records/instruction'
import { listCourses } from '../safety/training/courses'

/** N33 — every way the bars of the people lists can ask is a question the database knows (no database: what it finds is the *.pg tests'). */

const { client } = askOnlyClient()
const ID = '0190f0e2-6666-7000-8000-000000000001'

describe('N33 — Employees', () => {
  const caller = askOnlyCaller(client, ['people.view'])
  it('the list and its tiles answer every field, and refuse an unknown one', async () => {
    for (const f of everyAsk(EMPLOYEE_FILTERS)) {
      expect((await listEmployees(caller, { f, rows: 'ALL', limit: 10 })).employees, f).toEqual([])
      expect((await employeeCounts(caller, { f, q: 'a' })).tiles.ACTIVE, f).toBe(0)
    }
    await expect(listEmployees(caller, { f: 'person:X', limit: 10 })).rejects.toThrow(/does not know one of these filters/)
  })
  it('the floor workers with no record have a bar of their own', async () => {
    for (const f of everyAsk(UNLINKED_WORKER_FILTERS)) {
      expect((await unlinkedWorkers(caller, { f })).workers, f).toEqual([])
      expect((await employeeCounts(caller, { f3: f })).tiles.UNLINKED_WORKERS, f).toBe(0)
    }
  })
})

describe('N33 — Attendance', () => {
  const context = askOnlyCaller(client, ['people.attendance.view']).factoryContext as never
  it('days, overtime and timesheets answer every field', async () => {
    const month = { from: '2026-12-01', to: '2026-12-31' } as never
    for (const f of everyAsk(ATTENDANCE_DAY_FILTERS)) {
      const bar = daysBar(context, f, '2026-12-17' as never)
      await expect(client.attendanceDay.findMany({ where: bar.where }), f).resolves.toEqual([])
      await expect(client.employee.count({ where: bar.people }), f).resolves.toBe(0)
    }
    for (const f of everyAsk(OVERTIME_ENTRY_FILTERS)) {
      const bar = overtimeBar(context, f, '2026-12-17' as never)
      await expect(client.overtimeEntry.findMany({ where: bar.where }), f).resolves.toEqual([])
    }
    for (const f of everyAsk(TIMESHEET_FILTERS)) await expect(client.timesheetApproval.findMany({ where: timesheetBar(context, f, month) }), f).resolves.toEqual([])
  })
  it('the stage of a timesheet is its status; a group is its teams and lines', () => {
    expect(timesheetBar(context, 'stage:LEAD,DONE', { from: '2026-12-01', to: '2026-12-31' } as never)).toEqual({ AND: [{ status: { in: ['PENDING', 'APPROVED'] } }] })
    expect(daysBar(context, 'status:OPEN', '2026-12-17' as never).people).toEqual({ AND: [] })
    expect(daysBar(context, 'anomaly:NO_BREAK', '2026-12-17' as never).kinds).toEqual(['NO_BREAK'])
    expect(() => daysBar(context, 'person:X', '2026-12-17' as never)).toThrow(/does not know one of these filters/)
  })
})

describe('N33 — Shifts', () => {
  const caller = askOnlyCaller(client, ['people.shifts.view'])
  it('the roster and the overtime requests answer every field', async () => {
    for (const f of everyAsk(ROSTER_FILTERS)) expect((await readRoster(caller, { from: '2026-12-14', to: '2026-12-20', f } as never)).rows, f).toEqual([])
    for (const f of everyAsk(OVERTIME_REQUEST_FILTERS)) expect((await listOvertimeRequests(caller, { f })).requests, f).toEqual([])
    await expect(readRoster(caller, { from: '2026-12-14', to: '2026-12-20', f: 'person:X' } as never)).rejects.toThrow(/does not know one of these filters/)
  })
  it('a request reads Agreed once somebody said yes, so Asked is the one nobody said yes to', () => {
    expect(stageWhere('ASKED')).toEqual({ status: 'ASKED', agreements: { none: { answer: 'AGREED' } } })
    expect(stageWhere('AGREED')).toEqual({ OR: [{ status: 'AGREED' }, { status: 'ASKED', agreements: { some: { answer: 'AGREED' } } }] })
    expect(stageWhere('DONE')).toEqual({ status: 'DONE' })
  })
})

describe('N33 — Skills & training', () => {
  const caller = askOnlyCaller(client, ['people.skills.view', 'safety.view'])
  it('the matrix, the courses and the instruction register answer every field', async () => {
    for (const f of everyAsk(SKILL_MATRIX_FILTERS)) expect((await skillsMatrix(caller, { f })).rows, f).toEqual([])
    for (const f of everyAsk(COURSE_FILTERS)) expect((await listCourses(caller, { f, status: 'all' })).courses, f).toEqual([])
    for (const f of everyAsk(INSTRUCTION_FILTERS)) expect((await listInstruction(caller, { f })).entries, f).toEqual([])
    await expect(skillsMatrix(caller, { f: 'person:X' })).rejects.toThrow(/does not know one of these filters/)
    await expect(listInstruction(caller, { f: 'person:X' })).rejects.toThrow(/does not know one of these filters/)
  })
  it('the types of course are the domain’s', () => {
    expect(COURSE_FILTERS.fields.find((field) => field.key === 'type')).toMatchObject({ values: COURSE_TYPES })
  })
})

describe('N33 — Payroll files', () => {
  it('the bar answers every field in the language of the database; no person and no amount', async () => {
    const ask = (f: string) => payrollBar(client, { tenantId: ID, userId: ID, audience: 'office', grants: [] } as never, ID, f)
    for (const f of everyAsk(PAYROLL_FILE_FILTERS)) expect(await client.payrollExport.findMany({ where: await ask(f) }), f).toEqual([])
    expect(JSON.stringify(await ask('year:2025,2024'))).toContain('2024-12-31')
    expect(await client.payrollExport.findMany({ where: await ask('year:abc') })).toEqual([])
    await expect(ask('person:X')).rejects.toThrow(/does not know one of these filters/)
  })
})

describe('N33 — Piece rates', () => {
  const caller = askOnlyCaller(client, ['people.piecerates.view', 'people.earnings.view', 'people.earnings.records', 'money.pay'])
  it('the ledger and the held scans answer every field; neither knows a person', async () => {
    for (const f of everyAsk(LEDGER_FILTERS)) expect((await ledger(caller, { f })).entries, f).toEqual([])
    for (const f of everyAsk(HELD_SCAN_FILTERS)) expect(await listHeld(caller, { f }), f).toMatchObject({ held: [], complete: true })
    for (const f of ['person:X', 'worker:X', 'amount>=1']) {
      await expect(ledger(caller, { f }), f).rejects.toThrow(/does not know one of these filters/)
      await expect(listHeld(caller, { f }), f).rejects.toThrow(/does not know one of these filters/)
    }
  })
  it('the ledger and its choices need the pay grain', async () => {
    const without = askOnlyCaller(client, ['people.earnings.records'])
    await expect(ledger(without, {})).rejects.toThrow(/pay grain/)
    expect(() => ledgerDoor(without)).toThrow(/pay grain/)
  })
  it('the file of the ledger follows the bar and the older links, and refuses a filter it does not know', () => {
    const asked = (text: string) => earningsLedger.query(new URLSearchParams(text))
    expect(asked(`ledgerKind=SCAN&ledgerLine=${ID}&site=${ID}`)).toEqual({ siteId: ID, f: `line:${ID};kind:SCAN` })
    expect(asked('f=status:DRAFT&f2=date:this-month&ledgerKind=BONUS')).toEqual({ siteId: undefined, f: 'date:this-month;kind:BONUS' })
    expect(() => asked('f2=person:X')).toThrow(/cannot follow this list/)
  })
  it('a rate is asked by its product, step, table, state and first day', () => {
    const OTHER = ID.replace(/1$/, '2')
    const row = { table: { id: ID }, style: null, rate: { operation: { id: ID } }, version: { state: 'DRAFT', effectiveFrom: '2026-12-20' } }
    const passes = (term: string) => rowTest<typeof RATE_FILTERS, RateFacts>(RATE_FILTERS, readTerm(RATE_FILTERS, term, () => true).asks, RATE_VALUES, '2026-12-17')(row)
    expect([`operation:${ID}`, `table:${ID}`, 'status:DRAFT,CONFIRMED', 'effective:next-30-days'].map(passes)).toEqual([true, true, true, true])
    expect([`product:${ID}`, `table:${OTHER}`, `operation:${OTHER}`, 'status:CONFIRMED', 'effective:today'].map(passes)).toEqual([false, false, false, false, false])
  })
})
