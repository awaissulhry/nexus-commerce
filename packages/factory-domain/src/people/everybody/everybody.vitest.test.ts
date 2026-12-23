import { describe, expect, it } from 'vitest'
import { ROLE_TEMPLATES } from '../../auth/roles/templates'
import { badgeOpensAgain, choosesFirstPin, FIRST_PIN_DAYS, NEW_PIN_DAYS, signsOnFloor } from '../../auth/floor/first-pin'
import { leaverStepsFor } from '../leavers/rules'
import { actOf, addedRefusal, comeBackRefusal, needsOf, stateOf, type FloorFacts, type PersonFacts } from './rules'

const TODAY = '2026-12-22'
const floor = (over: Partial<FloorFacts> = {}): FloorFacts => ({ active: true, hasBadge: true, hasPin: true, pinMustChange: false, locked: false, choosesPin: false, signs: false, everIn: true, ...over })
const person = (over: Partial<PersonFacts> = {}): PersonFacts => ({ today: TODAY, record: { status: 'ACTIVE', startDate: '2025-01-01', lastWorkingDay: null, departments: 1 }, floor: floor(), office: null, ...over })

describe('one word and what is missing', () => {
  it('a worker with a badge, a PIN and a department needs nothing', () => {
    expect(stateOf(person())).toBe('WORKS')
    expect(needsOf(person())).toEqual([])
  })
  it('a fresh badge waits for the first scan; an old one never used needs a new paper', () => {
    const fresh = person({ floor: floor({ hasPin: false, choosesPin: true, everIn: false }) })
    expect([stateOf(fresh), needsOf(fresh)]).toEqual(['NOT_YET_IN', ['NOT_YET_IN']])
    expect(needsOf(person({ floor: floor({ hasPin: false, everIn: false }) }))).toEqual(['BADGE_OLD'])
    // The same badge in the hand of somebody who signs: not too old, the office tells a PIN.
    const signs = person({ floor: floor({ hasPin: false, everIn: false, signs: true }) })
    expect(needsOf(signs)).toEqual(['PIN'])
    expect(actOf(stateOf(signs), needsOf(signs), () => true)).toBe('NEW_PIN')
  })
  it('somebody who worked here all along and gets a new PIN still works', () => {
    expect(stateOf(person({ floor: floor({ hasPin: false, choosesPin: true }) }))).toBe('WORKS')
  })
  it('the most urgent need comes first and gives the button', () => {
    const locked = person({ floor: floor({ locked: true, hasBadge: false }) })
    expect(needsOf(locked)).toEqual(['PIN_LOCKED', 'BADGE'])
    expect(actOf('WORKS', needsOf(locked), () => true)).toBe('NEW_PIN')
    expect(actOf('WORKS', needsOf(locked), (act) => act === 'NEW_BADGE')).toBe('NEW_BADGE')
    expect(actOf('WORKS', needsOf(locked), () => false)).toBeNull()
  })
  it('two halves of a person are said; a person who left needs nothing', () => {
    expect(needsOf(person({ record: null }))).toEqual(['RECORD'])
    expect(needsOf(person({ floor: null }))).toEqual(['SIGN_IN'])
    const left = person({ record: { status: 'LEFT', startDate: '2025-01-01', lastWorkingDay: null, departments: 0 }, floor: floor({ active: false, hasBadge: false }) })
    expect([stateOf(left), needsOf(left)]).toEqual(['LEFT', []])
  })
  it('the office: an invitation that ran out, a pause, a closed login', () => {
    const office = (status: 'INVITED' | 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED', invitationOpen = false) => person({ floor: null, office: { status, invitationOpen } })
    expect(stateOf(office('INVITED', true))).toBe('INVITED')
    expect([stateOf(office('INVITED')), needsOf(office('INVITED'))]).toEqual(['INVITE_OVER', ['INVITE_OVER']])
    expect(stateOf(office('SUSPENDED'))).toBe('PAUSED')
    expect(stateOf(office('DEACTIVATED'))).toBe('CLOSED')
  })
})

describe('the first PIN', () => {
  const now = new Date('2026-12-22T10:00:00Z')
  const ago = (days: number) => new Date(now.getTime() - days * 86_400_000)
  const facts = { workerActive: true, hasPin: false, badgeActive: true, signs: false, badgeIssuedAt: ago(1), pinChangedAt: null }
  it('is chosen with an active badge of the last days, and never when there is a PIN', () => {
    expect(choosesFirstPin(facts, now)).toBe(true)
    expect(choosesFirstPin({ ...facts, hasPin: true }, now)).toBe(false)
    expect(choosesFirstPin({ ...facts, badgeActive: false }, now)).toBe(false)
    expect(choosesFirstPin({ ...facts, workerActive: false }, now)).toBe(false)
    expect(choosesFirstPin({ ...facts, badgeIssuedAt: ago(FIRST_PIN_DAYS) }, now)).toBe(false)
    // A new badge clears the PIN in the same moment: its own days count.
    expect(choosesFirstPin({ ...facts, badgeIssuedAt: ago(10), pinChangedAt: ago(10) }, now)).toBe(true)
  })
  it('after "New PIN" for one day only, and never for a badge nobody used in its own days', () => {
    expect(choosesFirstPin({ ...facts, badgeIssuedAt: ago(300), pinChangedAt: ago(0.9) }, now)).toBe(true)
    expect(choosesFirstPin({ ...facts, badgeIssuedAt: ago(300), pinChangedAt: ago(NEW_PIN_DAYS) }, now)).toBe(false)
    // Also a badge that is still young: the day counts from the press.
    expect(choosesFirstPin({ ...facts, badgeIssuedAt: ago(5), pinChangedAt: ago(2) }, now)).toBe(false)
    expect(badgeOpensAgain({ issuedAt: ago(300), used: true }, now)).toBe(true)
    expect(badgeOpensAgain({ issuedAt: ago(300), used: false }, now)).toBe(false)
    expect(badgeOpensAgain({ issuedAt: ago(3), used: false }, now)).toBe(true)
  })
  it('is never chosen by badge alone by who signs with it: every floor role is on the right side of that line', () => {
    expect(choosesFirstPin({ ...facts, signs: true }, now)).toBe(false)
    const floor = ROLE_TEMPLATES.filter((role) => role.audience === 'floor')
    expect(floor.filter((role) => signsOnFloor([role])).map((role) => role.key).sort()).toEqual(['floor_inspector', 'team_leader', 'technician'])
    expect(floor.filter((role) => !signsOnFloor([role])).map((role) => role.key).sort()).toEqual(['cutting_operator', 'operator'])
    // One such role is enough, whatever stands beside it.
    expect(signsOnFloor([{ permissions: ['floor.work'] }, { permissions: ['plant.signSafe'] }])).toBe(true)
    expect(signsOnFloor([])).toBe(false)
  })
})

describe('leaving, coming back, taking back', () => {
  it('who left and can still sign in to the office needs one thing: that somebody closes it', () => {
    const left = { today: TODAY, record: { status: 'LEFT' as const, startDate: '2026-01-05', lastWorkingDay: null, departments: 1 }, floor: null, office: { status: 'ACTIVE' as const, invitationOpen: false } }
    expect(needsOf(left)).toEqual(['OFFICE_OPEN'])
    expect(actOf('LEFT', ['OFFICE_OPEN'], () => true)).toBe('CLOSE_OFFICE')
    // HR cannot close it: they still have their own button.
    expect(actOf('LEFT', ['OFFICE_OPEN'], (act) => act === 'CAME_BACK')).toBe('CAME_BACK')
    for (const status of ['INVITED', 'SUSPENDED'] as const) expect(needsOf({ ...left, office: { status, invitationOpen: true } })).toEqual(['OFFICE_OPEN'])
    expect(needsOf({ ...left, office: { status: 'DEACTIVATED', invitationOpen: false } })).toEqual([])
    // The last day has passed and the case is still open: the same. On the last day itself they still work.
    const leaving = (lastWorkingDay: string) => needsOf({ ...left, record: { ...left.record, status: 'ACTIVE', lastWorkingDay } })
    expect(leaving('2026-12-21')).toContain('OFFICE_OPEN')
    expect(leaving(TODAY)).not.toContain('OFFICE_OPEN')
  })
  it('only the steps somebody needs, so the leaving closes by itself', () => {
    const has = { floorSignIns: 1, activeBadges: 1, officeAccount: false }
    const kinds = (openWork: boolean) => leaverStepsFor(has, { exitVisit: false, ppeReturn: false, onlyNeeded: { openWork } }, TODAY).map((step) => step.kind)
    // No step for the payroll: its file finds the last day in the staff record, and a step would keep the person "leaving" until the next file.
    expect(kinds(false)).toEqual(['BADGE_OFF', 'SESSIONS_ENDED', 'SHIFTS_CLEARED'])
    expect(kinds(true)).toEqual(['BADGE_OFF', 'SESSIONS_ENDED', 'WORK_HANDED_OVER', 'SHIFTS_CLEARED'])
    // The whole checklist keeps every step.
    expect(leaverStepsFor(has, { exitVisit: false, ppeReturn: false }, TODAY).map((step) => step.kind)).toEqual(['BADGE_OFF', 'SESSIONS_ENDED', 'BADGE_RETURNED', 'WORK_HANDED_OVER', 'SHIFTS_CLEARED', 'PAYROLL_FLAGGED'])
  })
  it('a person comes back after their last day only', () => {
    const facts = { status: 'LEFT' as const, addedByMistake: false, lastDay: '2026-12-20', firstDay: TODAY, latest: '2027-12-22', agency: false, contractEnd: null }
    expect(comeBackRefusal(facts)).toBeNull()
    expect(comeBackRefusal({ ...facts, firstDay: '2026-12-20' })).toBe('TOO_EARLY')
    expect(comeBackRefusal({ ...facts, status: 'ACTIVE' })).toBe('NOT_LEFT')
    expect(comeBackRefusal({ ...facts, addedByMistake: true })).toBe('MISTAKE')
    expect(comeBackRefusal({ ...facts, agency: true })).toBe('AGENCY_END')
  })
  it('an added person is taken back for one day and only while nothing stands on it', () => {
    const now = new Date('2026-12-22T10:00:00Z')
    const facts = { createdAt: new Date('2026-12-22T09:00:00Z'), everIn: false, leaving: false, used: false }
    expect(addedRefusal(facts, now)).toBeNull()
    expect(addedRefusal({ ...facts, everIn: true }, now)).toBe('SIGNED_IN')
    expect(addedRefusal({ ...facts, createdAt: new Date('2026-12-20T09:00:00Z') }, now)).toBe('TOO_LATE')
    expect(addedRefusal({ ...facts, used: true }, now)).toBe('IN_USE')
  })
})
