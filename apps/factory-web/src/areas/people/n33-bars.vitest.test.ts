import { describe, expect, it } from 'vitest'
import { EMPLOYEE_FILTERS } from '@nexus/factory-domain/views/filters/lists/people'
import type { ApiClient } from '../../lib/api/client'
import { asked } from '../../list-frame/filters/testing/asked'
import { employeeCounts, listEmployees, unlinkedWorkers } from './_shared/api'
import { readCounts as dayCounts, readDays, readEntries, readEntryCounts, readTimesheets } from './attendance/api'
import { OPERATIONS, QUEUE } from './efficiency/fixtures'
import { efficiencyAddressOf, efficiencyAddressText, OPERATIONS_BAR, operationsUnder, printAddress, REVIEW_BAR, reviewUnder } from './efficiency/model'
import { shownUnder } from './by-customer/model'
import { listExports } from './payroll/api'
import { EXPORTS_BAR, exportYears, payrollAddressOf, payrollHref } from './payroll/model'
import { readHeld, readLedger, readRates } from './piecerates/api'
import { listRequests, readRoster } from './shifts/api'
import { getMatrix } from './skills/api'
import { listCourses, listInstruction } from './skills/training/api'
import { EMPLOYEE_BAR, employeeCountsQuery, employeesAddressOf, employeesAddressText, employeesQuery, filteredBy, MISSING_CODES, TEAM_BAR, teamsUnder } from './_shared/model'
import { TEAMS } from './_shared/fixtures'
import { HELD_BAR, LEDGER_BAR, pieceAddressOf, pieceAddressText, RATES_BAR } from './piecerates/model'
import { SKILLS_BAR, skillsAddressOf, skillsAddressText } from './skills/model'
import { DEMO_REQUIREMENTS } from './skills/training/_demo'
import { COURSES_BAR, ENTRIES_BAR, needRowsOf, needsUnder, trainingAddressOf, trainingAddressText } from './skills/training/model'
import { oneLine, REQUESTS_BAR, ROSTER_BAR, shiftsAddressOf, shiftsAddressText } from './shifts/model'

/** N33 — the filter bars of the people pages: the address, the tiles beside the bar, what is asked of the API. Never a person as a filter (W1). */

const L = '0190f0e2-6666-7000-8000-000000000011'
const T = '0190f0e2-6666-7000-8000-000000000012'

describe('N33 — every list asks the API with the bar’s term', () => {
  const days = { siteId: 's', from: '2026-12-01', to: '2026-12-31', f: 'line:x' }
  const READS: Record<string, (api: ApiClient) => Promise<unknown>> = {
    employees: (api) => listEmployees(api, { f: 'line:x' }),
    'employees, tiles': (api) => employeeCounts(api, null, { f: 'line:x' }),
    'workers with no record': (api) => unlinkedWorkers(api, null, 'line:x'),
    days: (api) => readDays(api, days),
    'days, tiles': (api) => dayCounts(api, days),
    overtime: (api) => readEntries(api, days),
    'overtime, tiles': (api) => readEntryCounts(api, days),
    timesheets: (api) => readTimesheets(api, { siteId: 's', month: '2026-12', f: 'line:x' }),
    roster: (api) => readRoster(api, days),
    'overtime asked': (api) => listRequests(api, { f: 'line:x' }),
    skills: (api) => getMatrix(api, { f: 'line:x' }),
    courses: (api) => listCourses(api, { f: 'line:x' }),
    instruction: (api) => listInstruction(api, { f: 'line:x' }),
    rates: (api) => readRates(api, 's', 'CURRENT', { f: 'line:x' }),
    ledger: (api) => readLedger(api, { siteId: 's', f: 'line:x' }),
    'payroll files': (api) => listExports(api, { companyId: 'c', f: 'line:x' }),
    'held scans': (api) => readHeld(api, { siteId: 's', f: 'line:x' }),
  }
  it.each(Object.entries(READS))('%s', async (_, read) => {
    expect((await asked(read)).query).toMatchObject({ f: 'line:x' })
  })
})

describe('N33 — Employees', () => {
  const at = (text: string) => employeesAddressOf(new URLSearchParams(text))

  it('several values stay in the address and go to the API; the tiles count under them', () => {
    const address = { ...at('q=ross'), ...EMPLOYEE_BAR.change(at('q=ross'), 'department:Cutting,Sewing;contract:PART_TIME') }
    expect(at(employeesAddressText(address).slice(1))).toEqual(address)
    expect(employeesQuery(address, null)).toEqual({ q: 'ross', f: 'department:Cutting,Sewing;contract:PART_TIME' })
    expect(employeeCountsQuery(address)).toEqual({ q: 'ross', f: 'department:Cutting,Sewing;contract:PART_TIME' })
  })

  it('one status is its own row choice, several look in everybody; a tile and a status never fight', () => {
    expect(EMPLOYEE_BAR.term(at('rows=LEFT'))).toBe('status:LEFT')
    expect(EMPLOYEE_BAR.change(at(''), 'status:LEFT')).toMatchObject({ rows: 'LEFT', tile: null, f: '' })
    expect(EMPLOYEE_BAR.change(at('tile=LEAVING'), 'status:STARTING,LEFT')).toMatchObject({ rows: 'ALL', tile: null, f: 'status:STARTING,LEFT' })
    const picked = { ...at(''), rows: 'ALL' as const, f: 'team:' + T + ';status:STARTING,LEFT' }
    expect(EMPLOYEE_BAR.tile(picked, 'STARTING')).toEqual({ rows: 'ACTIVE', tile: 'STARTING', f: `team:${T}` })
    expect(employeeCountsQuery(picked)).toEqual({ f: `team:${T}` })
    expect(EMPLOYEE_BAR.change(picked, `team:${T}`)).toMatchObject({ rows: 'ACTIVE' })
  })

  it('My team and Agency workers speak about the team and the type: the last pick wins', () => {
    expect(EMPLOYEE_BAR.rows({ ...at(''), f: `team:${T};role:Sewer` }, 'MY_TEAM')).toMatchObject({ rows: 'MY_TEAM', f: 'role:Sewer' })
    expect(EMPLOYEE_BAR.change(at('rows=AGENCY'), 'kind:EMPLOYEE')).toMatchObject({ rows: 'ACTIVE', f: 'kind:EMPLOYEE' })
    expect(EMPLOYEE_BAR.change(at('rows=AGENCY'), 'status:LEFT;role:Sewer')).toMatchObject({ rows: 'LEFT', f: 'role:Sewer' })
  })

  it('the notice "no employee code" opens exactly the people it counts', () => {
    expect(employeesQuery({ ...at('q=x&tile=LEAVING&f=role:Sewer'), ...MISSING_CODES }, null)).toEqual({ rows: 'MISSING_DATA', f: 'kind:EMPLOYEE,EXTERNAL' })
  })

  it('an older link of one line or one team shows in the Teams view’s bar, and a change leaves no older term', () => {
    const address = { ...at(`view=teams&line=${L}`), teamId: null as string | null }
    expect(TEAM_BAR.term(address)).toBe(`line:${L}`)
    expect(TEAM_BAR.change(address, `line:${L},${T}`)).toEqual({ lineId: null, teamId: null, f2: `line:${L},${T}` })
    const line = TEAMS.find((team) => team.line)!.line!.id
    expect(teamsUnder(TEAMS, '')).toHaveLength(TEAMS.length)
    expect(TEAMS.filter((team) => team.line?.id === line).length).toBeGreaterThan(0)
  })

  it('a printed list says its filters in words', () => {
    expect(filteredBy(EMPLOYEE_FILTERS, `team:${T};contract:FULL_TIME,PART_TIME`, (field) => field.toUpperCase(), (_, value) => value.toLowerCase())).toBe('TEAM; CONTRACT: full_time, part_time')
  })
})

describe('N33 — Shifts', () => {
  const at = (text: string) => shiftsAddressOf(new URLSearchParams(text))

  it('an older ?line=&team= shows in the sheet’s bar and the requests’, and a change of one keeps the other', () => {
    const old = at(`line=${L}&team=${T}`)
    expect(ROSTER_BAR.term(old)).toBe(`line:${L};team:${T}`)
    expect(REQUESTS_BAR.term(old)).toBe(`line:${L}`)
    expect(ROSTER_BAR.change(old, '')).toEqual({ lineId: null, teamId: null, f: '', f2: `line:${L}` })
    expect(REQUESTS_BAR.change(old, 'stage:ASKED,AGREED')).toEqual({ lineId: null, teamId: null, f: `line:${L};team:${T}`, f2: 'stage:ASKED,AGREED' })
    const both = { ...old, ...ROSTER_BAR.change(old, `line:${L},${T}`) }
    expect(at(shiftsAddressText(both).slice(1))).toEqual(both)
  })

  it('Request overtime starts with the sheet’s line only when it shows one', () => {
    expect(oneLine(`line:${L}`)).toBe(L)
    expect(oneLine(`line:${L},${T}`)).toBeNull()
    expect(oneLine('')).toBeNull()
  })
})

describe('N33 — Skills & training', () => {
  const can = { view: true, matrix: true }
  const lens = (text: string) => trainingAddressOf(new URLSearchParams(text), can)

  it('the matrix: an older ?line=&team= shows in the bar, and the first change takes it out of the address', () => {
    const old = skillsAddressOf(new URLSearchParams(`line=${L}&team=${T}&tile=TRAINEES`))
    expect(SKILLS_BAR.term(old)).toBe(`line:${L};team:${T}`)
    const next = { ...old, ...SKILLS_BAR.change(old, `line:${L}`) }
    expect(skillsAddressText(next)).toBe(`?tile=TRAINEES&f=line%3A${L}`)
  })

  it('the catalogue opens with its active courses; a state picked in the bar is the older ?status=', () => {
    expect(COURSES_BAR.term(lens('view=courses'))).toBe('')
    expect(COURSES_BAR.term(lens('view=courses&status=ARCHIVED'))).toBe('status:ARCHIVED')
    expect(COURSES_BAR.change(lens('view=courses'), 'status:ARCHIVED')).toEqual({ status: 'ARCHIVED', f2: '' })
    expect(COURSES_BAR.change(lens('view=courses'), 'status:ACTIVE,ARCHIVED')).toEqual({ status: 'all', f2: 'status:ACTIVE,ARCHIVED' })
    expect(COURSES_BAR.change(lens('view=courses&status=ARCHIVED'), '')).toEqual({ status: 'ACTIVE', f2: '' })
  })

  it('the register: Waiting, Signed and Voided are the older ?entries=; a lens never takes the matrix’s filter away', () => {
    const address = lens(`view=instruction&entries=unsigned&f=line:${L}`)
    expect(ENTRIES_BAR.term(address)).toBe('state:unsigned')
    expect(ENTRIES_BAR.change(address, 'state:signed;machine:m1')).toEqual({ entries: 'signed', f2: 'machine:m1' })
    const kept = trainingAddressText({ ...address, ...ENTRIES_BAR.change(address, '') }, new URLSearchParams(`f=line:${L}&view=instruction&entries=unsigned`), 'matrix')
    expect(new URLSearchParams(kept.slice(1)).get('f')).toBe(`line:${L}`)
  })

  it('who needs what: a row shows when some of its courses is so', () => {
    const rows = needRowsOf(DEMO_REQUIREMENTS, 'en')
    expect(needsUnder(rows, '')).toEqual(rows)
    expect(needsUnder(rows, 'kind:class').every((row) => row.kind === 'class')).toBe(true)
    expect(needsUnder(rows, 'state:OVERDUE')).toEqual(rows.filter((row) => row.overdue > 0))
    const course = rows.find((row) => row.courses.length > 0)!.courses[0]!.courseId
    expect(needsUnder(rows, `course:${course}`)).toEqual(rows.filter((row) => row.courses.some((line) => line.courseId === course)))
  })
})

describe('N33 — Payroll files and Efficiency', () => {
  it('a payroll link of one year shows in the bar, and the first change leaves only the bar', () => {
    const address = payrollAddressOf(new URLSearchParams('year=2025'))
    expect(EXPORTS_BAR.term(address)).toBe('year:2025')
    expect(payrollHref('/w/D', EXPORTS_BAR.change(address, 'year:2024,2025;sent:no'))).toBe('/w/D/people/payroll?f=year%3A2024%2C2025%3Bsent%3Ano')
    expect(exportYears('2026-12-17', ['2019'])).toEqual(['2026', '2025', '2024', '2023', '2022', '2019'])
  })

  it('operations: one product stays `?style=`, several go to the bar; a row of too few people is found as such', () => {
    const [operations, queue] = [OPERATIONS.operations, QUEUE.queue]
    const old = efficiencyAddressOf(new URLSearchParams(`style=${T}&day=2026-12-01`))
    expect(OPERATIONS_BAR.term(old)).toBe(`product:${T}`)
    expect(efficiencyAddressText({ ...old, ...OPERATIONS_BAR.change(old, `product:${L},${T};state:REVIEW`) })).toBe(`?day=2026-12-01&f=${encodeURIComponent(`product:${L},${T};state:REVIEW`)}`)
    expect(printAddress('/w/D', { ...old, f: 'state:REVIEW', f2: 'reason:SENT' })).toBe('/w/D/people/efficiency/print')
    const few = operations.filter((row) => row.tooFew)
    expect(few.length).toBeGreaterThan(0)
    expect(operationsUnder(operations, 'state:TOO_FEW_PEOPLE')).toEqual(few)
    expect(operationsUnder(operations, '')).toHaveLength(operations.length)
    expect(REVIEW_BAR.change(old, 'reason:SENT')).toEqual({ f2: 'reason:SENT' })
    expect(reviewUnder(queue, 'reason:SENT', '2026-12-17')).toEqual(queue.filter((row) => row.reason === 'SENT'))
  })
})

describe('N33 — People by customer', () => {
  const person = (userId: string, kind: 'SALES' | 'DESIGNER' | null) => ({ userId, name: userId, roleWords: '', extra: [], kind })
  const read = { people: [person('a', 'SALES'), person('b', 'DESIGNER'), person('c', null)], customers: [{ partyId: L, code: 'C1', name: 'One' }, { partyId: T, code: 'C2', name: 'Two' }], given: [{ partyId: L, userId: 'a', since: '', byName: '' }, { partyId: L, userId: 'c', since: '', byName: '' }], may: { write: true } }
  const shown = (term: string) => [shownUnder(read, term).people.map((row) => row.userId).join(''), shownUnder(read, term).customers.map((row) => row.code).join(' ')]
  it('a customer picks its column and keeps everybody, so a person can be given to it', () => {
    expect(shown('')).toEqual(['abc', 'C1 C2'])
    expect(shown(`customer:${T}`)).toEqual(['abc', 'C2'])
  })
  it('the kind of work and "works for nobody" pick the people, over every customer', () => {
    expect(shown('work:OTHER,SALES')).toEqual(['ac', 'C1 C2'])
    expect(shown(`nobody:yes;customer:${T}`)).toEqual(['b', 'C2'])
    expect(shown('nobody:no')).toEqual(['ac', 'C1 C2'])
  })
})

describe('N33 — Piece rates', () => {
  const at = (text: string) => pieceAddressOf(new URLSearchParams(text))

  it('rates: a state "In force and to come" never shows opens every version', () => {
    expect(RATES_BAR.change(at(''), 'status:CONFIRMED')).toEqual({ f: 'status:CONFIRMED' })
    expect(RATES_BAR.change(at(''), 'status:SUPERSEDED')).toEqual({ f: 'status:SUPERSEDED', allVersions: true })
    // Clear: back to how the list opens.
    expect(RATES_BAR.change(at('rates=all&f=status:SUPERSEDED'), '')).toEqual({ f: '', allVersions: false })
    expect(RATES_BAR.change(at('rates=all&f=status:CONFIRMED'), '')).toEqual({ f: '' })
  })

  it('the ledger: the older period, line and source show in its bar and leave with its first change', () => {
    const old = at(`ledgerPeriod=${T}&ledgerLine=${L}&ledgerKind=SCAN&site=s1`)
    expect(LEDGER_BAR.term(old)).toBe(`period:${T};line:${L};kind:SCAN`)
    const next = { ...old, ...LEDGER_BAR.change(old, `line:${L};date:this-month`) }
    expect(next).toMatchObject({ ledgerPeriod: null, ledgerLine: null, ledgerKind: null, site: 's1', f2: `line:${L};date:this-month` })
    expect(pieceAddressOf(new URLSearchParams(pieceAddressText(next).slice(1)))).toEqual(next)
  })

  it('the three lists keep their own term', () => {
    const address = at('f=status:DRAFT&f2=kind:SCAN&f3=reason:ON_BREAK')
    expect([RATES_BAR.term(address), LEDGER_BAR.term(address), HELD_BAR.term(address)]).toEqual(['status:DRAFT', 'kind:SCAN', 'reason:ON_BREAK'])
    expect(HELD_BAR.change(address, '')).toEqual({ f3: '' })
  })
})
