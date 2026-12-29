import { describe, expect, it } from 'vitest'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { BREAKDOWN_FILTERS, CHECK_PLAN_FILTERS, CHECK_RESULT_FILTERS, DIE_FILTERS, MACHINE_FILTERS, REPAIR_JOB_FILTERS } from '@nexus/factory-domain/views/filters/lists/plant'
import { oneDay } from '../../core/today'
import { askOnlyCaller, askOnlyClient, everyAsk } from '../../platform/list-filters/testing/ask-only'
import { dieBar, listDies } from './dies/dies'
import { jobBar, jobCounts, listJobs } from './jobs/jobs'
import { machineBar } from './machines/bar'
import { listMachines, machineCounts } from './machines/machines'
import { machineDepth } from './machines/reads'
import { listPlans, planBar } from './statutory/plans'
import { checkCounts, listResults, resultBar } from './statutory/reads'
import { callBar, listRequests, requestCounts } from './requests/requests'

/** N33 — every way the bars of the maintenance lists can ask is a question the database knows (no database: what it finds is the *.pg tests'). */

const { client } = askOnlyClient()
const ID = '0190f0e2-6666-7000-8000-000000000001'
const caller = askOnlyCaller(client, ['plant.view'])
const context = caller.factoryContext as never
const CLOCK = oneDay('2026-12-29' as BusinessDate)

describe('N33 — Breakdown calls', () => {
  it('the queue, the pages and the tiles answer every field, and refuse an unknown one', async () => {
    for (const f of everyAsk(BREAKDOWN_FILTERS)) {
      expect((await listRequests(caller, { f, open: true, limit: 10 })).requests, f).toEqual([])
      expect((await listRequests(caller, { f, tile: 'DUPLICATES', limit: 10 })).requests, f).toEqual([])
      expect((await listRequests(caller, { f, limit: 10 })).requests, f).toEqual([])
      expect((await requestCounts(caller, { f })).tiles, f).toMatchObject({ UNSAFE: 0, DOWN: 0, WAITING: 0, DUPLICATES: 0 })
    }
    await expect(listRequests(caller, { f: 'reporter:X', limit: 10 })).rejects.toThrow(/does not know one of these filters/)
  })
  it('the Unsafe tile does not ask the bar’s own Unsafe', () => {
    expect(callBar(context, `unsafe:no;machine:${ID}`, CLOCK).where).toEqual({ AND: [{ machineId: { in: [ID] } }, { OR: [{ unsafe: false }] }] })
    expect(callBar(context, `unsafe:no;machine:${ID}`, CLOCK, 'unsafe').where).toEqual({ AND: [{ machineId: { in: [ID] } }] })
  })
})

describe('N33 — Repair jobs', () => {
  it('the list and its tiles answer every field, and refuse an unknown one', async () => {
    for (const f of everyAsk(REPAIR_JOB_FILTERS)) {
      expect((await listJobs(caller, { f, tile: 'UNSAFE', limit: 10 })).jobs, f).toEqual([])
      expect((await jobCounts(caller, { f })).tiles, f).toMatchObject({ OPEN: 0, OVERDUE: 0 })
    }
    await expect(listJobs(caller, { f: 'technician:X', limit: 10 })).rejects.toThrow(/does not know one of these filters/)
  })
  it('late is due before today and still to do; the Overdue tile does not ask the due day', () => {
    expect(JSON.stringify(jobBar(context, 'due:late', CLOCK))).toContain('"status":{"in":["NEW","PLANNED","IN_PROGRESS","WAITING_PARTS"]}')
    expect(jobBar(context, 'due:late;priority:P1', CLOCK, 'due')).toEqual({ AND: [{ priority: { in: ['P1'] } }] })
  })
})

describe('N33 — Machines', () => {
  it('the register and its five tiles answer every field, and refuse an unknown one', async () => {
    for (const f of [...everyAsk(MACHINE_FILTERS), 'ce:no']) {
      expect((await listMachines(caller, { f, q: 'cd', limit: 10 })).machines, f).toEqual([])
      expect(await machineCounts(caller, { f, q: 'cd' }), f).toMatchObject({ inUse: 0, locked: 0 })
      expect((await machineDepth(caller, { f, q: 'cd' })).tiles, f).toEqual({ checksOverdue: 0, noCe: 0 })
    }
    await expect(listMachines(caller, { f: 'cost>=1', limit: 10 })).rejects.toThrow(/does not know one of these filters/)
  })
  it('the next check is the machine’s first one; a tile does not ask the field it sets', async () => {
    const week = JSON.stringify(await machineBar(client as never, context, 'nextCheck>=2026-12-14;nextCheck<=2026-12-20'))
    expect(week).toContain('"some":{"status":"ACTIVE","nextDueOn":{"gte":"2026-12-14')
    expect(week).toContain('"none":{"status":"ACTIVE","nextDueOn":{"lt":"2026-12-14')
    expect(await machineBar(client as never, context, `nextCheck:late;line:${ID}`, 'nextCheck')).toEqual({ AND: [{ station: { is: { lineId: { in: [ID] } } } }] })
    expect(await machineBar(client as never, context, 'ce:no', 'ce')).toEqual({ AND: [] })
  })
})

describe('N33 — Clicking dies', () => {
  it('the register answers every field; a size also finds the dies for every size', async () => {
    for (const f of everyAsk(DIE_FILTERS)) expect((await listDies(caller, { f, limit: 10 })).dies, f).toEqual([])
    expect(dieBar(context, 'size:50')).toEqual({ AND: [{ OR: [{ size: { in: ['50'] } }, { size: null }] }] })
    await expect(listDies(caller, { f: 'cost>=1', limit: 10 })).rejects.toThrow(/does not know one of these filters/)
  })
})

describe('N33 — Statutory checks', () => {
  it('the plans, the register and the three tiles answer every field, and refuse an unknown one', async () => {
    for (const f of everyAsk(CHECK_PLAN_FILTERS)) {
      expect((await listPlans(caller, { f, limit: 10 })).plans, f).toEqual([])
      expect((await checkCounts(caller, { f })).tiles, f).toMatchObject({ OVERDUE: 0, DUE_SOON: 0 })
    }
    for (const f of [...everyAsk(CHECK_RESULT_FILTERS), 'reportMissing:no']) {
      expect((await listResults(caller, { f, limit: 10 })).results, f).toEqual([])
      expect((await checkCounts(caller, { f2: f })).tiles.REPORTS_MISSING, f).toBe(0)
    }
    await expect(listPlans(caller, { f: 'owner:x', limit: 10 })).rejects.toThrow(/does not know one of these filters/)
    await expect(listResults(caller, { f: 'by:x', limit: 10 })).rejects.toThrow(/does not know one of these filters/)
  })
  it('late is a plan in force; a tile does not ask the field it sets', async () => {
    expect(JSON.stringify(planBar(context, 'due:late', CLOCK))).toContain('"status":"ACTIVE"')
    expect(planBar(context, `due:late;machine:${ID}`, CLOCK, 'due')).toEqual({ AND: [{ machineId: { in: [ID] } }] })
    expect(await resultBar(client as never, context, 'reportMissing:yes', {}, 'reportMissing')).toEqual({ AND: [] })
    expect(await resultBar(client as never, context, 'reportMissing:no', {})).toEqual({ AND: [{ OR: [{ id: { notIn: [] } }] }] })
  })
})
