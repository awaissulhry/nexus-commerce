import { describe, expect, it } from 'vitest'
import { CHEMICAL_FILTERS, HEALTH_VISIT_FILTERS, INCIDENT_FILTERS, JUDGEMENT_FILTERS, PPE_GAP_FILTERS, PPE_ISSUE_FILTERS, PPE_ITEM_FILTERS, PPE_KIT_FILTERS, RISK_ASSESSMENT_FILTERS, RISK_MEASURE_FILTERS, ROLE_SHEET_FILTERS, SAFETY_CALENDAR_FILTERS } from '@nexus/factory-domain/views/filters/lists/plant'
import { askOnlyCaller, askOnlyClient, everyAsk } from '../../platform/list-filters/testing/ask-only'
import { listJudgements } from './health/judgements'
import { listVisits, visitBar } from './health/protected'
import { gapBar, listGaps, listKits, ppeCounts, type PersonGaps } from './ppe/gaps'
import { issueWhere, listIssues } from './ppe/issues'
import { listItems } from './ppe/items'
import { chemicalBar, chemicalCounts, listChemicals } from './chemicals/reads'
import { calendarCounts, calendarUnder } from './calendar/calendar'
import { useSources } from './calendar/registry'
import { defineCalendarSource, type SourceItem } from './calendar/source'
import { riskCounts } from './risk/assessments'
import { listMeasures, measureBar } from './risk/measures'
import { listSheets, sheetWhere } from './rolesheets/sheets'
import { incidentBar, incidentCounts, listIncidents } from './incidents/reads'
import { oneDay } from '../../core/today'

/** N33 — the filter bars of the safety lists: each field is a question the database can answer, an unknown one is refused; nothing filters by a person or tells one person's health. */

/** One day at every plant and company, as most of the day. */
const DAY = { sites: oneDay('2026-12-17' as never), companies: oneDay('2026-12-17' as never) }
const ID = '0190f0e2-6666-7000-8000-000000000001'
const OTHER = '0190f0e2-6666-7000-8000-000000000002'
const UNKNOWN = /does not know one of these filters/
const { client } = askOnlyClient()
const as = (...permissions: `${string}.${string}`[]) => askOnlyCaller(client, permissions)

describe('N33 — Incidents', () => {
  const caller = as('safety.incidents.view')
  const context = caller.factoryContext as never

  it('the list and its tiles answer every field, and refuse a person or an injury', async () => {
    for (const f of [...everyAsk(INCIDENT_FILTERS), 'severity:UNKNOWN,LOST_DAYS']) {
      expect((await listIncidents(caller, { f, q: '12' })).incidents, f).toEqual([])
      expect((await incidentCounts(caller, { f, q: '12' })).tiles, f).toMatchObject({ openIncidents: 0, hazardsOpen: 0 })
    }
    for (const f of [`employee:${ID}`, 'injury:CUT', 'inail:DUE']) await expect(listIncidents(caller, { f })).rejects.toThrow(UNKNOWN)
  })
  it('a tile does not ask the fields it sets; a severity nobody assessed is found', () => {
    expect(incidentBar(context, `kind:INJURY;status:OPEN;date:today;machine:${ID}`, DAY.sites, 'kind', 'status', 'date')).toEqual({ AND: [{ machineId: { in: [ID] } }] })
    expect(incidentBar(context, 'severity:UNKNOWN,FIRST_AID', DAY.sites)).toEqual({ AND: [{ OR: [{ severity: null }, { severity: 'FIRST_AID' }] }] })
  })
})

describe('N33 — Health visits and judgements', () => {
  const caller = as('safety.health.view')
  const context = caller.factoryContext as never

  it('both lists answer every field, and refuse a person, a role, an outcome, a limit', async () => {
    for (const f of everyAsk(HEALTH_VISIT_FILTERS)) expect(await listVisits(caller, { f }), f).toMatchObject({ visits: [], recorded: false })
    for (const f of everyAsk(JUDGEMENT_FILTERS)) expect((await listJudgements(caller, { f })).judgements, f).toEqual([])
    for (const f of [`employee:${ID}`, `role:${ID}`, 'absence>=60']) await expect(listVisits(caller, { f })).rejects.toThrow(UNKNOWN)
    for (const f of ['outcome:UNFIT', 'limits:x', `site:${ID}`]) await expect(listJudgements(caller, { f })).rejects.toThrow(UNKNOWN)
  })
  it('late counts from the booked day, else the due day, and only an open visit', () => {
    const late = JSON.stringify(visitBar(context, 'due:late', DAY as never))
    expect(late).toContain('{"OR":[{"bookedOn":{"lte":"2026-12-16')
    expect(late).toContain('{"bookedOn":null,"dueOn":{"lte":"2026-12-16')
    expect(late).toContain('"status":{"in":["DUE","BOOKED"]}')
  })
})

describe('N33 — Protection', () => {
  const caller = as('safety.view')
  const context = caller.factoryContext as never

  it('the four lists and the tiles answer every field, and refuse a person', async () => {
    for (const f of everyAsk(PPE_GAP_FILTERS)) {
      for (const view of ['missing', 'replace', 'all'] as const) expect((await listGaps(caller, { f, view })).people, f).toEqual([])
      expect(await ppeCounts(caller, { f, of: 'gaps' }), f).toMatchObject({ peopleMissingKit: 0 })
    }
    for (const f of everyAsk(PPE_ISSUE_FILTERS)) {
      expect((await listIssues(caller, { f, q: 'rossi 42' })).issues, f).toEqual([])
      expect(await ppeCounts(caller, { f, of: 'issues' }), f).toMatchObject({ receiptsNotSigned: 0 })
    }
    for (const f of everyAsk(PPE_KIT_FILTERS)) expect((await listKits(caller, { f })).roles, f).toEqual([])
    for (const f of everyAsk(PPE_ITEM_FILTERS)) expect((await listItems(caller, { f })).items, f).toEqual([])
    for (const f of [`employee:${ID}`, `person:${ID}`]) {
      await expect(listGaps(caller, { f })).rejects.toThrow(UNKNOWN)
      await expect(listIssues(caller, { f })).rejects.toThrow(UNKNOWN)
    }
  })

  it('an item follows the rows on screen: missing it, past its life, or in the kit', () => {
    const line = (ppeItemId: string, missing: number, replace: number) => ({ ppeItemId, missing, replace })
    const entry = { person: { roleSheetId: null, siteId: ID }, lines: [line(ID, 1, 0), line(OTHER, 0, 2)], missing: 1, replace: 2, lastIssueAt: new Date('2026-12-16T23:30:00Z') } as unknown as PersonGaps
    const passes = (f: string, view: 'missing' | 'replace' | 'all') => gapBar(context, f, DAY.sites).passes(view)(entry)
    expect([passes(`ppe:${ID}`, 'missing'), passes(`ppe:${ID}`, 'replace'), passes(`ppe:${ID}`, 'all')]).toEqual([true, false, true])
    expect([passes(`ppe:${OTHER}`, 'missing'), passes(`ppe:${OTHER}`, 'replace')]).toEqual([false, true])
    // The last issue counts on the site's day: half past eleven at night in UTC is the next day in Italy.
    expect(passes('date:today', 'all')).toBe(true)
  })

  it('the words typed on the issues look in the person, the item and the size, each word by itself', () => {
    const where = JSON.stringify(issueWhere(context, { q: 'rossi 42' }, DAY.sites).where)
    for (const word of ['rossi', '42']) for (const column of ['lastName', 'employeeCode', 'size', 'code']) expect(where).toContain(`"${column}":{"contains":"${word}"`)
  })
})

describe('N33 — Risk', () => {
  const caller = as('safety.view')
  const context = caller.factoryContext as never

  it('the plan, the role sheets and the tiles answer every field, and refuse a person', async () => {
    for (const f of everyAsk(RISK_MEASURE_FILTERS)) expect((await listMeasures(caller, { f, view: 'all' })).measures, f).toEqual([])
    for (const f of everyAsk(ROLE_SHEET_FILTERS)) expect((await listSheets(caller, { f, q: 'ta' })).roleSheets, f).toEqual([])
    for (const f of everyAsk(RISK_ASSESSMENT_FILTERS)) expect(await riskCounts(caller, { f }), f).toMatchObject({ reviewsDue: 0, signaturesMissing: 0 })
    await expect(listMeasures(caller, { f: `owner:${ID}` })).rejects.toThrow(UNKNOWN)
    await expect(riskCounts(caller, { f2: `owner:${ID}` })).rejects.toThrow(UNKNOWN)
  })
  it('a tile leaves out the fields it sets and keeps the others', () => {
    expect(measureBar(context, 'status:DONE;due:late;source:DVR', DAY as never, 'status', 'due')).toEqual({ AND: [{ source: { in: ['DVR'] } }] })
    expect(sheetWhere(context, { f: 'missing:KIT,TRAINING' }, DAY as never)).toEqual({ AND: [{ AND: [{ OR: [{ kitLines: { none: {} } }, { requirements: { none: {} } }] }] }] })
  })
})

describe('N33 — Chemicals', () => {
  const caller = as('safety.view')
  const context = caller.factoryContext as never
  const COMPANIES = [{ id: ID, locale: 'it' }]

  it('the register and its tiles answer every field, and refuse an unknown one', async () => {
    for (const f of everyAsk(CHEMICAL_FILTERS)) {
      expect(await listChemicals(caller, { f, q: 'colla', status: 'all' }), f).toMatchObject({ chemicals: [], complete: true })
      expect(await chemicalCounts(caller, { f, q: 'colla' }), f).toEqual({ active: 0, withoutSds: 0, toRequest: 0, cabinets: 0 })
    }
    await expect(listChemicals(caller, { f: `role:${ID}` })).rejects.toThrow(UNKNOWN)
  })
  it('a sheet in another language is asked of the database, company by company', () => {
    expect(chemicalBar(context, 'sheet:MISSING,OTHER_LANGUAGE;cabinet:cab-1', COMPANIES, DAY as never)).toEqual({
      AND: [{ OR: [{ dataSheets: { none: { status: 'CURRENT' } } }, { OR: [{ companyId: ID, dataSheets: { some: { status: 'CURRENT' }, none: { status: 'CURRENT', language: 'it' } } }] }] }, { cabinetCode: { in: ['CAB-1'] } }],
    })
    expect(chemicalBar(context, 'sheet:OK;status:ARCHIVED', COMPANIES, DAY as never, 'sheet', 'status')).toEqual({ AND: [] })
  })
})

describe('N33 — Safety calendar', () => {
  const caller = as('safety.view')
  const context = caller.factoryContext as never

  it('the tiles count under the bar, answer every field, and refuse an owner (a person)', async () => {
    const item = (kind: string, dueOn: string) => ({ key: `${kind}:${dueOn}`, kind, dueOn, siteId: null, done: false }) as unknown as SourceItem
    useSources([defineCalendarSource({ kind: 'DEADLINE', read: async () => [item('DEADLINE', '2026-12-01'), item('DEADLINE', '2026-12-20'), item('MACHINE_CHECK', '2026-12-02')] })])
    const now = new Date('2026-12-17T10:00:00Z')
    expect(await calendarCounts(caller, {}, now)).toMatchObject({ overdue: 2, dueSoon: 1, failed: [] })
    expect(await calendarCounts(caller, { f: 'kind:DEADLINE;state:DONE' }, now)).toMatchObject({ overdue: 1, dueSoon: 1 })
    for (const f of everyAsk(SAFETY_CALENDAR_FILTERS)) expect(await calendarCounts(caller, { f }, now), f).toMatchObject({ failed: [] })
    await expect(calendarCounts(caller, { f: `owner:${ID}` })).rejects.toThrow(UNKNOWN)
    useSources(undefined)
  })
  it('the export and the tiles keep the items of the bar; a tile leaves out the state it sets', () => {
    const items = [
      { kind: 'DEADLINE', state: 'OVERDUE' as const, dueOn: '2026-12-01', siteId: ID },
      { kind: 'MACHINE_CHECK', state: 'DUE_SOON' as const, dueOn: '2026-12-20', siteId: null },
    ]
    expect(calendarUnder(context, items, 'state:OVERDUE', DAY as never)).toEqual([items[0]])
    expect(calendarUnder(context, items, 'state:OVERDUE;kind:MACHINE_CHECK', DAY as never, 'state')).toEqual([items[1]])
  })
})
