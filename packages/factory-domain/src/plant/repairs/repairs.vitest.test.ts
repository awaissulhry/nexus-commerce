import { describe, expect, it } from 'vitest'
import { actsOf, callWords, doneWords, openAgainRefusal, repairStateOf, takeBackRefusal, type RepairActFacts, type RepairRights } from './rules'

const NOW = new Date('2026-12-22T10:00:00Z')
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000)
const TECHNICIAN: RepairRights = { work: true, triage: true, sign: true, answer: true, close: true }
const facts = (over: Partial<RepairActFacts> = {}): RepairActFacts => ({ state: 'REPORTED', hasJob: false, locked: false, mine: false, goingSince: null, begun: false, doneAt: null, toClose: false, ...over })

describe('where a repair stands', () => {
  it('is said by the report until there is a job, then by the job', () => {
    expect(repairStateOf({ request: { status: 'NEW', onTheWayAt: null }, job: null })).toBe('REPORTED')
    expect(repairStateOf({ request: { status: 'ACKNOWLEDGED', onTheWayAt: NOW }, job: null })).toBe('GOING')
    expect(repairStateOf({ request: { status: 'CLOSED', onTheWayAt: null }, job: null })).toBe('WORKS')
    expect(repairStateOf({ request: { status: 'JOB_MADE', onTheWayAt: null }, job: { status: 'PLANNED', machineAfter: null } })).toBe('REPORTED')
    expect(repairStateOf({ request: null, job: { status: 'IN_PROGRESS', machineAfter: null } })).toBe('GOING')
    expect(repairStateOf({ request: null, job: { status: 'WAITING_PARTS', machineAfter: null } })).toBe('WAITS')
    expect(repairStateOf({ request: null, job: { status: 'CLOSED', machineAfter: 'RUNNING' } })).toBe('WORKS')
    expect(repairStateOf({ request: null, job: { status: 'HANDED_BACK', machineAfter: 'DO_NOT_USE' } })).toBe('STOPPED')
  })
})

describe('the next press', () => {
  it('is one press per state for a technician', () => {
    expect(actsOf(facts(), TECHNICIAN, NOW)[0]).toBe('GO')
    expect(actsOf(facts({ state: 'CALLED' }), TECHNICIAN, NOW)).toEqual(['GO'])
    expect(actsOf(facts({ state: 'GOING', mine: true, goingSince: ago(1) }), TECHNICIAN, NOW)).toEqual(['WORKS', 'WAIT', 'NOT_GOING'])
    expect(actsOf(facts({ state: 'WAITS', hasJob: true }), TECHNICIAN, NOW)).toEqual(['PART_HERE', 'WORKS'])
    expect(actsOf(facts({ state: 'WORKS', hasJob: true, doneAt: ago(60) }), TECHNICIAN, NOW)).toEqual(['OPEN_AGAIN'])
    expect(actsOf(facts({ state: 'WORKS', hasJob: true, doneAt: ago(60), toClose: true }), TECHNICIAN, NOW)).toEqual(['CLOSE', 'OPEN_AGAIN'])
  })

  it('gives nobody a press their role does not hold', () => {
    expect(actsOf(facts(), { ...TECHNICIAN, work: false }, NOW)).toEqual([])
    expect(actsOf(facts({ state: 'CALLED' }), { ...TECHNICIAN, answer: false }, NOW)).toEqual([])
    // Without the right to make a job of a report the finish waits for one who holds it.
    expect(actsOf(facts({ state: 'GOING', goingSince: ago(1) }), { ...TECHNICIAN, triage: false }, NOW)).toEqual([])
  })

  it('never offers "works again" on a machine marked unsafe to one who may not sign it safe', () => {
    expect(actsOf(facts({ state: 'GOING', hasJob: true, locked: true }), { ...TECHNICIAN, sign: false }, NOW)).not.toContain('WORKS')
    expect(actsOf(facts({ state: 'GOING', hasJob: true, locked: true }), TECHNICIAN, NOW)).toContain('WORKS')
  })
})

describe('the ways back', () => {
  it('takes "I go" back any time before the repair began, and for ten minutes after', () => {
    expect(takeBackRefusal({ state: 'GOING', mine: true, goingSince: ago(300), begun: false }, NOW)).toBeNull()
    expect(takeBackRefusal({ state: 'GOING', mine: true, goingSince: ago(9), begun: true }, NOW)).toBeNull()
    expect(takeBackRefusal({ state: 'GOING', mine: true, goingSince: ago(11), begun: true }, NOW)?.code).toBe('REPAIR_TOO_LATE')
    expect(takeBackRefusal({ state: 'GOING', mine: false, goingSince: ago(1), begun: false }, NOW)?.code).toBe('REPAIR_NOT_YOURS')
    expect(takeBackRefusal({ state: 'REPORTED', mine: true, goingSince: null, begun: false }, NOW)?.code).toBe('REPAIR_NOT_NOW')
  })

  it('opens a finished repair again for seven days, never a report closed without a repair', () => {
    expect(openAgainRefusal({ state: 'WORKS', hasJob: true, doneAt: ago(60) }, NOW)).toBeNull()
    expect(openAgainRefusal({ state: 'STOPPED', hasJob: true, doneAt: ago(60) }, NOW)).toBeNull()
    expect(openAgainRefusal({ state: 'WORKS', hasJob: true, doneAt: ago(8 * 24 * 60) }, NOW)?.code).toBe('REPAIR_TOO_LATE')
    expect(openAgainRefusal({ state: 'WORKS', hasJob: false, doneAt: ago(60) }, NOW)?.code).toBe('REPAIR_NO_JOB')
    expect(openAgainRefusal({ state: 'GOING', hasJob: true, doneAt: null }, NOW)?.code).toBe('REPAIR_NOT_NOW')
  })
})

describe('the words the record keeps', () => {
  it('asks nothing of the technician that the press already says', () => {
    expect(doneWords('REPAIRED', '  ')).toBe('Repaired.')
    expect(doneWords('REPAIRED', ' New heating wire ')).toBe('New heating wire')
    expect(doneWords('NOTHING_FOUND', undefined)).toBe('Nothing found, we watch it.')
    expect(doneWords('NOTHING_FOUND', 'Ran it for ten minutes')).toBe('Nothing found: Ran it for ten minutes')
    expect(callWords('Machine', null)).toBe('Called for help: Machine')
    expect(callWords('Machine', ' The needle is bent ')).toBe('The needle is bent')
  })
})
