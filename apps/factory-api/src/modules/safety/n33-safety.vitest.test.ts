import { describe, expect, it } from 'vitest'
import { HEALTH_VISIT_FILTERS, INCIDENT_FILTERS, JUDGEMENT_FILTERS, PPE_GAP_FILTERS, PPE_ISSUE_FILTERS, PPE_ITEM_FILTERS, PPE_KIT_FILTERS } from '@nexus/factory-domain/views/filters/lists/plant'
import { askOnlyCaller, askOnlyClient, everyAsk } from '../../platform/list-filters/testing/ask-only'
import { listJudgements } from './health/judgements'
import { listVisits, visitBar } from './health/protected'
import { gapBar, listGaps, listKits, ppeCounts, type PersonGaps } from './ppe/gaps'
import { issueWhere, listIssues } from './ppe/issues'
import { listItems } from './ppe/items'
import { incidentBar, incidentCounts, listIncidents } from './incidents/reads'

/** N33 — the filter bars of the safety lists: each field is a question the database can answer, an unknown one is refused; nothing filters by a person or tells one person's health. */

const ID = '0190f0e2-6666-7000-8000-000000000001'
const OTHER = '0190f0e2-6666-7000-8000-000000000002'
const UNKNOWN = /does not know one of these filters/
const { client } = askOnlyClient()
const as = (...permissions: string[]) => askOnlyCaller(client, permissions)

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
    expect(incidentBar(context, `kind:INJURY;status:OPEN;date:today;machine:${ID}`, 'kind', 'status', 'date')).toEqual({ AND: [{ machineId: { in: [ID] } }] })
    expect(incidentBar(context, 'severity:UNKNOWN,FIRST_AID')).toEqual({ AND: [{ OR: [{ severity: null }, { severity: 'FIRST_AID' }] }] })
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
    const late = JSON.stringify(visitBar(context, 'due:late', '2026-12-17' as never))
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
    const passes = (f: string, view: 'missing' | 'replace' | 'all') => gapBar(context, f, '2026-12-17' as never).passes(view)(entry)
    expect([passes(`ppe:${ID}`, 'missing'), passes(`ppe:${ID}`, 'replace'), passes(`ppe:${ID}`, 'all')]).toEqual([true, false, true])
    expect([passes(`ppe:${OTHER}`, 'missing'), passes(`ppe:${OTHER}`, 'replace')]).toEqual([false, true])
    // The last issue counts on the site's day: half past eleven at night in UTC is the next day in Italy.
    expect(passes('date:today', 'all')).toBe(true)
  })

  it('the words typed on the issues look in the person, the item and the size, each word by itself', () => {
    const where = JSON.stringify(issueWhere(context, { q: 'rossi 42' }).where)
    for (const word of ['rossi', '42']) for (const column of ['lastName', 'employeeCode', 'size', 'code']) expect(where).toContain(`"${column}":{"contains":"${word}"`)
  })
})
