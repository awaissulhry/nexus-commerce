import { describe, expect, it } from 'vitest'
import { hearersOf, officeHears, type FloorEar, type HeardCall } from './hearers'

const ear = (workerId: string, extra: Partial<FloorEar> = {}): FloorEar => ({ workerId, answers: true, firstAider: false, on: true, rings: false, leader: false, inspector: false, technician: false, teamIds: [], leads: [], ...extra })
const leaderOf = (workerId: string, team: string, extra: Partial<FloorEar> = {}) => ear(workerId, { leader: true, teamIds: [team], leads: [team], ...extra })
const call = (code: string, extra: Partial<HeardCall> = {}): HeardCall => ({ code, kind: 'OTHER', chosen: null, onOrder: false, callerId: 'caller', responderTeamId: null, callerTeamId: 'red', basketTeamId: null, placeTeamIds: [], escalated: false, unanswered: false, ...extra })

const red = leaderOf('red-lead', 'red')
const blue = leaderOf('blue-lead', 'blue')
const green = leaderOf('green-lead', 'green')
const inspector = ear('inspector', { inspector: true })
const technician = ear('technician', { technician: true })
const all = [red, blue, green, inspector, technician]
const off = (one: FloorEar): FloorEar => ({ ...one, on: false })

describe('who hears a call for help', () => {
  it("the leader of the caller's team, and nobody else while they are signed in", () => {
    expect(hearersOf(call('TEAM_LEADER', { kind: 'SUPERVISOR', placeTeamIds: ['blue'] }), all)).toEqual({ at: 'FLOOR', workerIds: ['red-lead'], now: ['red-lead'] })
  })

  it('that leader is away: the leader of the place too, then every leader, then everybody who may answer; the first one keeps it', () => {
    const ask = call('TEAM_LEADER', { kind: 'SUPERVISOR', placeTeamIds: ['blue'] })
    expect(hearersOf(ask, [off(red), blue, green])).toEqual({ at: 'FLOOR', workerIds: ['red-lead', 'blue-lead'], now: ['blue-lead'] })
    expect(hearersOf(ask, [off(red), off(blue), green])).toEqual({ at: 'FLOOR', workerIds: ['red-lead', 'blue-lead', 'green-lead'], now: ['green-lead'] })
    expect(hearersOf(ask, [off(red), off(blue), off(green), inspector])).toEqual({ at: 'FLOOR', workerIds: ['red-lead', 'blue-lead', 'green-lead', 'inspector'], now: ['inspector'] })
    expect(hearersOf(ask, [off(red), off(blue)])).toEqual({ at: 'FLOOR', workerIds: ['red-lead', 'blue-lead'], now: [] })
    expect(hearersOf(ask, [])).toEqual({ at: 'FLOOR', workerIds: [], now: [] })
  })

  it('a phone in a pocket that will ring is somebody for a call that rings there, never for a person hurt, and never for a question', () => {
    const pocket = { ...off(red), rings: true }
    const ask = call('TEAM_LEADER', { kind: 'SUPERVISOR' })
    expect(hearersOf(ask, [pocket, blue])).toEqual({ at: 'FLOOR', workerIds: ['red-lead'], now: ['red-lead'] })
    expect(hearersOf(call('ASK_LOGO', { chosen: 'TEAM_LEADER' }), [pocket, blue])).toEqual({ at: 'FLOOR', workerIds: ['red-lead', 'blue-lead'], now: ['blue-lead'] })
    // Only sleeping phones: everybody who may answer is asked at once, and nobody "has it".
    expect(hearersOf(call('SAFETY'), [pocket, { ...off(technician), rings: true }])).toEqual({ at: 'FLOOR', workerIds: ['red-lead', 'technician'], now: [] })
  })

  it('a person hurt whom nobody answered for half a minute goes to everybody who may answer', () => {
    expect(hearersOf(call('SAFETY'), all).workerIds).toEqual(['red-lead', 'blue-lead', 'green-lead'])
    expect(hearersOf(call('SAFETY', { unanswered: true }), all).workerIds).toEqual(['red-lead', 'blue-lead', 'green-lead', 'inspector', 'technician'])
    expect(hearersOf(call('TEAM_LEADER', { kind: 'SUPERVISOR', unanswered: true }), all).workerIds).toEqual(['red-lead'])
  })

  it('a caller nobody knows, or with no team: the leader of the place, else every leader', () => {
    const unknown = { kind: 'SUPERVISOR' as const, callerId: null, callerTeamId: null }
    expect(hearersOf(call('TEAM_LEADER', { ...unknown, placeTeamIds: ['blue'] }), all).workerIds).toEqual(['blue-lead'])
    expect(hearersOf(call('TEAM_LEADER', unknown), all).workerIds).toEqual(['red-lead', 'blue-lead', 'green-lead'])
  })

  it('the caller never hears their own call: a leader who calls is heard by another one', () => {
    expect(hearersOf(call('TEAM_LEADER', { kind: 'SUPERVISOR', callerId: 'red-lead' }), all)).toEqual({ at: 'FLOOR', workerIds: ['blue-lead', 'green-lead'], now: ['blue-lead', 'green-lead'] })
  })

  it('quality, a machine and maintenance: their own people and a leader; material: a leader', () => {
    expect(hearersOf(call('QUALITY', { kind: 'QUALITY' }), all).workerIds).toEqual(['inspector', 'red-lead'])
    expect(hearersOf(call('DAMAGED', { kind: 'QUALITY', onOrder: true }), all).workerIds).toEqual(['inspector', 'red-lead'])
    expect(hearersOf(call('MACHINE', { kind: 'MACHINE' }), all).workerIds).toEqual(['technician', 'red-lead'])
    expect(hearersOf(call('MAINTENANCE', { kind: 'MAINTENANCE', callerTeamId: null }), all).workerIds).toEqual(['technician', 'red-lead', 'blue-lead', 'green-lead'])
    expect(hearersOf(call('MATERIAL', { kind: 'MATERIAL' }), all).workerIds).toEqual(['red-lead'])
  })

  it('a team the site named answers alone while one of it is signed in; else the leaders hear it as well', () => {
    const helper = ear('helper', { teamIds: ['stores'] })
    const material = call('MATERIAL', { kind: 'MATERIAL', responderTeamId: 'stores' })
    expect(hearersOf(material, [...all, helper])).toEqual({ at: 'FLOOR', workerIds: ['helper'], now: ['helper'] })
    expect(hearersOf(material, [...all, off(helper)])).toEqual({ at: 'FLOOR', workerIds: ['helper', 'red-lead'], now: ['red-lead'] })
    // A kind of the site's own whose team has nobody on the floor.
    expect(hearersOf(call('PEOPLE_OFFICE', { responderTeamId: 'office-team' }), all).workerIds).toEqual(['red-lead'])
  })

  it('a person hurt, and a call nobody came to: every leader at once', () => {
    expect(hearersOf(call('SAFETY'), all).workerIds).toEqual(['red-lead', 'blue-lead', 'green-lead'])
    expect(hearersOf(call('SAFETY'), [off(red), technician]).workerIds).toEqual(['red-lead', 'technician'])
    expect(hearersOf(call('MATERIAL', { kind: 'MATERIAL', escalated: true }), all).workerIds).toEqual(['red-lead', 'blue-lead', 'green-lead'])
  })

  it('a person hurt: the first aiders first, also one whose role answers no call; no other call reaches them for that', () => {
    const aider = ear('aider', { answers: false, firstAider: true })
    expect(hearersOf(call('SAFETY'), [...all, aider])).toEqual({ at: 'FLOOR', workerIds: ['aider', 'red-lead', 'blue-lead', 'green-lead'], now: ['aider', 'red-lead', 'blue-lead', 'green-lead'] })
    // The only one here: somebody has it, so nobody reads that nobody has.
    expect(hearersOf(call('SAFETY'), [off(red), aider]).now).toEqual(['aider'])
    for (const code of ['TEAM_LEADER', 'MATERIAL', 'PAPER']) expect(hearersOf(call(code), [off(red), aider]).workerIds, code).toEqual(['red-lead'])
    // The caller is a first aider: never their own call.
    expect(hearersOf(call('SAFETY', { callerId: 'aider' }), [red, aider]).workerIds).toEqual(['red-lead'])
  })

  it('about a basket: the leader of its team hears it as well', () => {
    expect(hearersOf(call('PAPER', { onOrder: true, basketTeamId: 'blue' }), all).workerIds).toEqual(['red-lead', 'blue-lead'])
  })

  it("an ask of the designer is on the Design desk when it is about a basket; else a leader hears it. A team leader's ask is the office's", () => {
    expect(hearersOf(call('ASK_LOGO', { onOrder: true }), all)).toEqual({ at: 'DESIGN_DESK', workerIds: [], now: [] })
    expect(hearersOf(call('ASK_LOGO', { onOrder: true, chosen: 'TEAM_LEADER' }), all).workerIds).toEqual(['red-lead'])
    expect(hearersOf(call('ASK_LOGO'), all).workerIds).toEqual(['red-lead'])
    expect(hearersOf(call('TEAM_PEOPLE'), all)).toEqual({ at: 'OFFICE', workerIds: [], now: [] })
  })

  it('the ask for a locked basket goes to leaders only: nobody else can answer it', () => {
    expect(hearersOf(call('ASK_ACCESS', { onOrder: true }), [off(red), inspector, technician])).toEqual({ at: 'FLOOR', workerIds: ['red-lead'], now: [] })
  })
})

describe('the bell of the office', () => {
  const nobody = { answers: false, responder: false, keepsCalls: false, safety: false, firstAider: false }
  it('a person hurt rings also for the safety officer and a first aider of the office, with no right to answer; no other call does', () => {
    for (const own of ['safety', 'firstAider'] as const) {
      expect(officeHears(true, { ...nobody, [own]: true }), own).toBe(true)
      expect(officeHears(false, { ...nobody, [own]: true }), own).toBe(false)
    }
    expect(officeHears(true, nobody)).toBe(false)
    for (const own of ['responder', 'keepsCalls'] as const) {
      expect(officeHears(false, { ...nobody, answers: true, [own]: true }), own).toBe(true)
      expect(officeHears(true, { ...nobody, [own]: true }), own).toBe(false)
    }
  })
})
