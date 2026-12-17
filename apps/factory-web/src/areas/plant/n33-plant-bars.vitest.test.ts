import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../lib/api/client'
import { asked } from '../../list-frame/filters/testing/asked'
import { jobTiles, listJobs, listMachines, listRequests, machineTiles, requestTiles } from './_shared/api'
import { JOBS_BAR, jobsAddressOf, jobsAddressText, jobsQuery, machinesAddressOf, machinesAddressText, MACHINES_BAR, machinesQuery, needOn, pressNeed, REQUESTS_BAR, requestsAddressOf, requestsAddressText, requestsQuery } from './_shared/model'
import { readDepth } from './machines/depth/api'
import { listDies } from './machines/dies/api'
import { DIES_BAR, diesAddressOf, diesQuery } from './machines/dies/model'
import { listJudgements, listVisits } from './health/api'
import { addressOf as healthAddressOf, addressTerms as healthAddressTerms, DUE_BAR, JUDGEMENTS_BAR, visitQueryOf } from './health/model'
import { readCounts as readPpeCounts, readGaps, readIssues, readItems, readKits } from './ppe/api'
import { addressOf as ppeAddressOf, addressText as ppeAddressText, CATALOGUE_BAR, countsUnder, ISSUES_BAR, withAddress as withPpe } from './ppe/model'
import { readCounts as readIncidentCounts, readIncidents } from './incidents/api'
import { addressOf as incidentsAddressOf, addressTerms as incidentsAddressTerms, INCIDENTS_BAR, listQueryOf } from './incidents/model'
import { readCounts, readPlans, readResults } from './preventive/api'
import { CHIPS } from './preventive/_demo/fixtures'
import { CALENDAR_BAR, chipsUnder, PLANS_BAR, preventiveAddressOf, preventiveAddressText, REGISTER_BAR, tileActive, tileChange, withAddress } from './preventive/model'
import { listDeepRequests } from './requests/depth/api'

/** N33 — the filter bars of the plant and safety pages: the address, the tiles beside the bar, what is asked of the API. Never a person as a filter (W1). */

const M = '0190f0e2-6666-7000-8000-000000000011'
const S = '0190f0e2-6666-7000-8000-000000000012'
const S2 = '0190f0e2-6666-7000-8000-000000000013'

describe('N33 — every list asks the API with the bar’s term', () => {
  const READS: Record<string, (api: ApiClient) => Promise<unknown>> = {
    'breakdown calls': (api) => listDeepRequests(api, { f: 'machine:x' }),
    'breakdown calls, print': (api) => listRequests(api, { f: 'machine:x' }),
    'breakdown calls, tiles': (api) => requestTiles(api, null, 'machine:x'),
    'repair jobs': (api) => listJobs(api, { f: 'machine:x' }),
    'repair jobs, tiles': (api) => jobTiles(api, null, 'machine:x'),
    machines: (api) => listMachines(api, { f: 'machine:x' }),
    'machines, status tiles': (api) => machineTiles(api, null, { f: 'machine:x' }),
    'machines, checks and CE tiles': (api) => readDepth(api, null, [], { f: 'machine:x' }),
    'clicking dies': (api) => listDies(api, { f: 'machine:x' }),
    'check plans': (api) => readPlans(api, { siteId: null, f: 'machine:x' }),
    'check register': (api) => readResults(api, { siteId: null, f: 'machine:x' }),
    'checks, tiles': (api) => readCounts(api, null, { plans: 'machine:x' }),
    incidents: (api) => readIncidents(api, { siteId: null, rows: null, status: null, q: null, f: 'machine:x' }, null),
    'fitness judgements': (api) => listJudgements(api, null, 'current', 'machine:x'),
    'protection, gaps': (api) => readGaps(api, { siteId: null, view: 'missing', f: 'machine:x' }),
    'protection, issues': (api) => readIssues(api, { siteId: null, view: 'all', f: 'machine:x' }),
    'protection, kits': (api) => readKits(api, null, 'machine:x'),
    'protection, catalogue': (api) => readItems(api, { status: 'all', f: 'machine:x' }),
    'protection, tiles': (api) => readPpeCounts(api, null, { of: 'gaps', f: 'machine:x' }),
    'incidents, tiles': (api) => readIncidentCounts(api, null, { f: 'machine:x' }),
  }
  it.each(Object.entries(READS))('%s', async (_, read) => {
    expect((await asked(read)).query).toMatchObject({ f: 'machine:x' })
  })
})

describe('N33 — Breakdown calls', () => {
  const at = (text: string) => requestsAddressOf(new URLSearchParams(text))

  it('one site stays the address’s own (the locks read it); the bar goes to the API beside the saved row', () => {
    const address = { ...at('view=all'), ...REQUESTS_BAR.change(at('view=all'), `machine:${M};site:${S}`) }
    expect(address).toMatchObject({ view: 'all', tile: null, siteId: S, f: `machine:${M}` })
    expect(at(requestsAddressText(address).slice(1))).toEqual(address)
    expect(requestsQuery(address)).toEqual({ siteId: S, f: `machine:${M}` })
    expect(REQUESTS_BAR.term(address)).toBe(`machine:${M};site:${S}`)
    expect(REQUESTS_BAR.change(address, `site:${S},${S2}`)).toMatchObject({ siteId: null, f: `site:${S},${S2}` })
  })

  it('New is its tile; a done status looks in every call; a tile takes the status out of the bar', () => {
    expect(REQUESTS_BAR.term(at('tile=NEW'))).toBe('status:NEW')
    expect(REQUESTS_BAR.change(at(''), 'status:NEW')).toMatchObject({ tile: 'NEW', f: '' })
    expect(REQUESTS_BAR.change(at('tile=DOWN'), 'status:ACKNOWLEDGED')).toMatchObject({ f: 'status:ACKNOWLEDGED' })
    expect(REQUESTS_BAR.change(at('tile=DOWN'), 'status:ACKNOWLEDGED')).not.toHaveProperty('tile')
    expect(REQUESTS_BAR.change(at('tile=DOWN'), 'status:CLOSED,MERGED')).toMatchObject({ tile: null, view: 'all', f: 'status:CLOSED,MERGED' })
    expect(REQUESTS_BAR.view({ ...at('view=all'), f: 'status:CLOSED,MERGED;unsafe:yes' }, 'WAITING')).toMatchObject({ tile: 'WAITING', f: 'unsafe:yes' })
    expect(REQUESTS_BAR.counts({ ...at('tile=NEW'), f: 'unsafe:yes' })).toBe('unsafe:yes')
  })

  it('the Unsafe tile speaks about Unsafe: the last pick wins', () => {
    expect(REQUESTS_BAR.view({ ...at(''), f: 'unsafe:no' }, 'UNSAFE')).toMatchObject({ tile: 'UNSAFE', f: '' })
    expect(REQUESTS_BAR.change(at('tile=UNSAFE'), 'unsafe:no')).toMatchObject({ tile: null, view: 'open', f: 'unsafe:no' })
  })

  it('Clear opens the list as it opens', () => {
    expect(REQUESTS_BAR.change({ ...at(`site=${S}`), f: 'unsafe:yes' }, '')).toMatchObject({ siteId: null, f: '' })
  })
})

describe('N33 — Repair jobs', () => {
  const at = (text: string) => jobsAddressOf(new URLSearchParams(text))

  it('one machine stays the address’s own (a new job starts with it); the board keeps the bar', () => {
    const here = at(`mode=board&machine=${M}`)
    expect(JOBS_BAR.term(here)).toBe(`machine:${M}`)
    const address = { ...here, ...JOBS_BAR.change(here, `machine:${M};priority:P1,P2`) }
    expect(address).toMatchObject({ mode: 'board', machineId: M, f: 'priority:P1,P2' })
    expect(at(jobsAddressText(address).slice(1))).toEqual(address)
    expect(jobsQuery(address)).toEqual({ open: true, siteId: null, machineId: M, f: 'priority:P1,P2' })
  })

  it('a status a saved row never holds looks in every job; Overdue speaks about the due day', () => {
    expect(JOBS_BAR.term(at('view=waiting'))).toBe('status:WAITING_PARTS')
    expect(JOBS_BAR.change(at('view=mine'), 'status:PLANNED')).toMatchObject({ f: 'status:PLANNED' })
    expect(JOBS_BAR.change(at('view=mine'), 'status:PLANNED')).not.toHaveProperty('view')
    expect(JOBS_BAR.change(at('view=mine'), 'status:CLOSED')).toMatchObject({ view: 'all', f: 'status:CLOSED' })
    expect(JOBS_BAR.change(at('view=overdue'), 'due:this-week')).toMatchObject({ view: 'open', f: 'due:this-week' })
    expect(JOBS_BAR.view({ ...at(''), f: 'due:this-week;kind:SAFETY' }, 'overdue')).toMatchObject({ view: 'overdue', f: 'kind:SAFETY' })
  })
})

describe('N33 — Machines', () => {
  const at = (text: string) => ({ ...machinesAddressOf(new URLSearchParams(text)), need: (new URLSearchParams(text).get('need') as 'ce' | 'checks' | null) ?? null })

  it('a status tile is the bar’s Status; one site and one type stay the address’s own', () => {
    expect(MACHINES_BAR.term(at(`view=down&class=${M}`))).toBe(`machineType:${M};status:DOWN`)
    expect(MACHINES_BAR.change(at(''), `status:RETIRED;site:${S}`)).toMatchObject({ view: 'retired', siteId: S, f: '' })
    const address = { ...at(''), ...MACHINES_BAR.change(at(''), 'status:DOWN,RUNNING;ce:no') }
    expect(address).toMatchObject({ view: 'all', f: 'status:DOWN,RUNNING;ce:no' })
    expect(at(machinesAddressText(address).slice(1))).toEqual(address)
    expect(MACHINES_BAR.counts(address)).toBe('ce:no')
    expect(machinesQuery({ ...at('q=cd'), f: 'ce:no' })).toEqual({ siteId: null, classId: null, q: 'cd', f: 'ce:no' })
  })

  it('an older link of the two depth tiles shows in the bar, beside the other filters it used to drop', () => {
    const old = at(`need=checks&class=${M}`)
    expect(MACHINES_BAR.term(old)).toBe(`machineType:${M};nextCheck:late`)
    expect([needOn(old, 'checks'), needOn(old, 'ce'), needOn(at('need=ce'), 'ce')]).toEqual([true, false, true])
    expect(MACHINES_BAR.change(old, `machineType:${M}`)).toMatchObject({ need: null, classId: M, f: '' })
  })

  it('a depth tile sets its field over the machines in use; pressed again it goes', () => {
    const here = { ...at('view=down'), f: `line:${S}` }
    const on = { ...here, ...pressNeed(here, 'ce') }
    expect(on).toMatchObject({ view: 'inUse', f: `line:${S};ce:no` })
    expect(needOn(on, 'ce')).toBe(true)
    expect({ ...on, ...pressNeed(on, 'ce') }).toMatchObject({ view: 'inUse', f: `line:${S}` })
    expect(needOn({ ...at(''), f: 'nextCheck:late,this-week' }, 'checks')).toBe(false)
  })
})

describe('N33 — Clicking dies', () => {
  const at = (text: string) => diesAddressOf(new URLSearchParams(text))
  it('has an address term of its own; worn or damaged holds two conditions', () => {
    expect(at('f=ce:no&f2=size:50').f).toBe('size:50')
    expect(DIES_BAR.term(at('drows=retired'))).toBe('condition:RETIRED')
    expect(DIES_BAR.change(at('drows=worn'), 'condition:WORN')).toEqual({ siteId: null, f: 'condition:WORN' })
    expect(DIES_BAR.change(at('drows=worn'), 'condition:GOOD')).toMatchObject({ rows: 'all', f: 'condition:GOOD' })
    expect(diesQuery({ ...at(''), f: `product:${M}`, siteId: S })).toMatchObject({ siteId: S, f: `product:${M}` })
  })
})

describe('N33 — Statutory checks', () => {
  const at = (text: string) => preventiveAddressOf(new URLSearchParams(text))

  it('three bars in one address; the older terms show in their own bar, and go when it changes', () => {
    const old = at('due=DUE_SOON&missing=1&outcome=FAILED')
    expect([PLANS_BAR.term(old), REGISTER_BAR.term(old), CALENDAR_BAR.term(old)]).toEqual(['due:next-30-days', 'outcome:FAILED;reportMissing:yes', ''])
    const next = withAddress(old, REGISTER_BAR.change(old, `machine:${M}`))
    expect(next).toMatchObject({ due: 'DUE_SOON', missing: false, outcome: null, f: '', f2: `machine:${M}` })
    expect(at(preventiveAddressText(next).slice(1))).toEqual(next)
  })

  it('a tile sets its field beside the rest of its bar, over the active plans', () => {
    const here = withAddress(at('ended=1'), { f: `machine:${M};due:late` })
    expect(tileActive('OVERDUE', here)).toBe(false)
    expect(tileActive('OVERDUE', { ...here, ended: false })).toBe(true)
    expect(tileChange('DUE_SOON', here)).toMatchObject({ ended: false, f: `machine:${M};due:next-30-days` })
    const missing = withAddress(here, tileChange('REPORTS_MISSING', here))
    expect(missing).toMatchObject({ f: here.f, f2: 'reportMissing:yes' })
    expect(tileActive('REPORTS_MISSING', missing)).toBe(true)
  })

  it('the calendar filters its own checks, in both views', () => {
    const done = chipsUnder(CHIPS, 'kind:DONE', '2026-11-03')
    expect(done.length).toBeGreaterThan(0)
    expect(done.every((chip) => chip.kind === 'DONE')).toBe(true)
    expect(chipsUnder(CHIPS, `machine:${CHIPS[0]!.machine.id};state:OVERDUE,DUE_SOON`, '2026-11-03').every((chip) => chip.machine.id === CHIPS[0]!.machine.id && chip.state !== 'DONE')).toBe(true)
    expect(chipsUnder(CHIPS, '', '2026-11-03')).toHaveLength(CHIPS.length)
  })
})

describe('N33 — Incidents', () => {
  const at = (text: string) => incidentsAddressOf(new URLSearchParams(text))
  it('one status is its own row of the menu; older links of the kind and the days are in the bar', () => {
    expect(INCIDENTS_BAR.term(at('rows=INJURY&status=CLOSED&from=2026-10-01'))).toBe('kind:INJURY;date>=2026-10-01;status:CLOSED')
    expect(INCIDENTS_BAR.change(at(''), 'status:CANCELLED;severity:UNKNOWN')).toEqual({ view: 'cancelled', f: 'severity:UNKNOWN' })
    expect(INCIDENTS_BAR.change(at('rows=INAIL_DUE'), 'status:OPEN')).toEqual({ f: 'status:OPEN' })
    expect(INCIDENTS_BAR.change(at('rows=INAIL_DUE'), 'status:CANCELLED,OPEN')).toMatchObject({ view: 'all' })
    expect(at('rows=INAIL_DUE&status=OPEN')).toMatchObject({ view: 'inail', f: 'status:OPEN' })
    const address = { ...at('q=12'), view: 'all' as const, f: `machine:${M}` }
    expect(at(incidentsAddressTerms(address).slice(1))).toEqual(address)
    expect(listQueryOf(address, null)).toEqual({ siteId: null, rows: null, status: 'ALL', q: '12', f: `machine:${M}` })
  })
})

describe('N33 — Health visits and judgements', () => {
  const at = (text: string) => healthAddressOf(new URLSearchParams(text))
  it('the due list is a recorded read: the term goes in the body of its POST, never in an address', async () => {
    const { path, query, body } = await asked((api) => listVisits(api, { siteId: null, status: 'open', f: 'due:late' }))
    expect([path, query]).toEqual(['/safety/health/visits/list', {}])
    expect(body).toMatchObject({ status: 'open', f: 'due:late' })
  })
  it('two bars in one address; a done status and a judgement’s state are their saved rows', () => {
    const address = { ...at(''), ...DUE_BAR.change(at(''), 'status:DONE;type:PERIODIC'), ...JUDGEMENTS_BAR.change(at(''), 'state:EXPIRED;expiry:late') }
    expect(address).toMatchObject({ status: 'done', f: 'type:PERIODIC', jstate: 'EXPIRED', f2: 'expiry:late' })
    expect(at(healthAddressTerms(address).slice(1))).toEqual(address)
    expect(visitQueryOf(address, null)).toEqual({ siteId: null, status: 'done', f: 'type:PERIODIC' })
    expect(JUDGEMENTS_BAR.change(address, 'state:EXPIRED,EXPIRING')).toEqual({ jstate: 'all', f2: 'state:EXPIRED,EXPIRING' })
    expect(DUE_BAR.change(at(''), 'status:BOOKED')).toEqual({ status: 'all', f: 'status:BOOKED' })
  })
})

describe('N33 — Protection, four lists on one page', () => {
  const at = (text: string) => ppeAddressOf(new URLSearchParams(text))
  it('an older role, item and window show in the bar of their own list; the next list starts without them', () => {
    expect(at(`role=${S}`)).toMatchObject({ view: 'gaps', f: `role:${S}` })
    expect(at(`view=issues&ppe=${M}&from=2026-10-01&to=2026-10-31&person=p1`)).toMatchObject({ f: `ppe:${M};date>=2026-10-01;date<=2026-10-31`, person: 'p1' })
    expect(withPpe(at(`role=${S}&q=rossi`), { view: 'kits' })).toMatchObject({ view: 'kits', f: '', q: '' })
    const address = at(`view=issues&signed=voided&f=reason:LOST`)
    expect(at(ppeAddressText(address).slice(1))).toEqual(address)
  })
  it('receipts not signed, voided lines and archived items are saved rows of their bar', () => {
    expect(ISSUES_BAR.change(at('view=issues'), 'signed:VOIDED;reason:LOST')).toEqual({ signed: 'voided', f: 'reason:LOST' })
    expect(ISSUES_BAR.change(at('view=issues'), 'signed:SIGNED_PIN')).toEqual({ signed: 'all', f: 'signed:SIGNED_PIN' })
    expect(CATALOGUE_BAR.change(at('view=catalogue'), 'status:ARCHIVED')).toEqual({ status: 'ARCHIVED', f: '' })
    expect(CATALOGUE_BAR.change(at('view=catalogue&status=ARCHIVED'), '')).toEqual({ status: 'ACTIVE', f: '' })
  })
  it('the tiles count under the list on screen, never under their own rows', () => {
    expect(countsUnder(at('show=replace&q=rossi'))).toEqual({ of: 'gaps', f: undefined, q: 'rossi' })
    expect(countsUnder(at(`show=replace&f=ppe:${M}`))).toEqual({ of: 'gaps', f: `ppe:${M}`, q: '' })
    expect(countsUnder(at('view=issues&signed=voided&f=reason:LOST'))).toEqual({ of: 'issues', f: 'reason:LOST', q: '', employeeId: null })
    expect(countsUnder(at('view=kits'))).toBeNull()
  })
})
