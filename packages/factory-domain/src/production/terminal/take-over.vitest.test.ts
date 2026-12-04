import { describe, expect, it } from 'vitest'
import { CLIENT_SCAN_ID } from '../scans/rules'
import {
  leadsBasketTeam,
  NO_TAKE_OVER,
  openStretchOf,
  stretchesOf,
  TAKE_OVER_REASON,
  takeOverClientId,
  TAKE_OVER_OTHER_TEAM,
  TAKE_OVER_RUNNING,
  takeOverAnywayOf,
  takeOverNoticeRefusal,
  takeOverOf,
  takeOverWords,
  timingRefusal,
  timingViewOf,
  type TakeOverFacts,
  type TimingKind,
  type TimingRow,
  type TimingSubject,
} from './rules'

/**
 * owr-s5-41 (full list plan row 5, the Owner's yes of 2026-12-02; design walk 6, look W-6 `otherpaused`): a team leader takes over a
 * basket another worker PAUSED — the START's leader branch (rules.ts takeOverOf, timingRefusal). The paused stretch is closed by a
 * HAND_BACK of its own worker (no pieces; the time kept, never deleted), the leader's own START opens the next one. A RUNNING basket stays
 * refused; another team's leader, a basket of no team, a worker who leads nothing and a site of stations: as today. Made-up ids and
 * times. Written, not run (Owner rule: the checks at the end).
 */

const T0 = new Date('2026-12-02T08:00:00.000Z')
const min = (n: number) => new Date(T0.getTime() + n * 60_000)
const OMAR = 'worker-omar'
const TILDE = 'worker-tilde'
const SEW1 = 'station-sew-1'
const TEAM = 'team-line-1'
const OTHER_TEAM = 'team-line-2'
let serial = 0
const row = (kind: string, minute: number, extra: Partial<TimingRow> = {}): TimingRow => ({
  id: `scan-${String(++serial).padStart(4, '0')}`,
  kind,
  correctsId: null,
  goodQuantity: 0,
  scrapQuantity: 0,
  reworkQuantity: 0,
  pauseReasonCode: kind === 'PAUSE' ? 'NO_REASON' : null,
  workerId: OMAR,
  stationId: SEW1,
  deviceId: 'phone-omar',
  deviceTime: null,
  serverTime: min(minute),
  ...extra,
})
const place = { bundleCode: 'B-0405', operation: { seq: 20, name: 'Sew' } }
const tilde = { workerId: TILDE, stationId: null }
const leader: TakeOverFacts = { lead: true, leaderTeamId: TEAM, basketTeamId: TEAM }
/** Omar started at 0 and paused at 10 (another worker's PAUSED basket). */
const pausedByOmar = () => [row('START', 0), row('PAUSE', 10)]
const startBy = (rows: TimingRow[], takeOver: TakeOverFacts | undefined, scanSubject: 'WORKER' | 'STATION' = 'WORKER', subject: TimingSubject = tilde) =>
  timingRefusal('START', { rows, subject, place, scanSubject, takeOver })

describe('the leader branch: who may take over', () => {
  it('the team leader of the basket\'s team on another worker\'s PAUSED basket: the START may (no refusal), the stretch taken is Omar\'s', () => {
    const rows = pausedByOmar()
    expect(startBy(rows, leader)).toBeNull()
    const taken = takeOverOf({ rows, subject: tilde, scanSubject: 'WORKER', takeOver: leader })
    expect(taken).not.toBeNull()
    expect(taken).toMatchObject({ workerId: OMAR, open: 'PAUSED', startedBy: rows[0]!.id })
    expect(leadsBasketTeam(leader)).toBe(true)
  })

  it('a paused basket at clock-out (the system\'s pause) is paused too: the leader may take it over', () => {
    const rows = [row('START', 0), row('PAUSE', 10, { pauseReasonCode: 'CLOCK_OUT' })]
    expect(startBy(rows, leader)).toBeNull()
  })

  // owr-s5-ov-c3 (pin moved; C20): a RUNNING basket is no longer refused for a team leader — a warning passed with a reason (below).
  it('a RUNNING basket: no reason-free take over (takeOverOf), but the START is not refused — TAKE_OVER_RUNNING, passed with a reason', () => {
    expect(startBy([row('START', 0)], leader)).toBeNull()
    expect(takeOverOf({ rows: [row('START', 0)], subject: tilde, scanSubject: 'WORKER', takeOver: leader })).toBeNull()
    const anyway = takeOverAnywayOf({ rows: [row('START', 0)], subject: tilde, place, scanSubject: 'WORKER', takeOver: leader })!
    expect(anyway.stretch).toMatchObject({ workerId: OMAR, open: 'RUNNING' })
    expect(anyway.checks.map((check) => [check.code, check.overridable])).toEqual([[TAKE_OVER_RUNNING, true]])
    expect(JSON.stringify(anyway.checks)).not.toContain(OMAR)
    // Resumed again after a pause: running, the same warning.
    expect(takeOverAnywayOf({ rows: [row('START', 0), row('PAUSE', 5), row('RESUME', 8)], subject: tilde, place, scanSubject: 'WORKER', takeOver: leader })?.checks.map((check) => check.code)).toEqual([TAKE_OVER_RUNNING])
  })

  // owr-s5-ov-c3 (pin moved; C20): any team leader of the site — another team's leader passes TAKE_OVER_OTHER_TEAM with a reason.
  it('the leader of ANOTHER team: not refused — TAKE_OVER_OTHER_TEAM (and TAKE_OVER_RUNNING on running work)', () => {
    const other: TakeOverFacts = { lead: true, leaderTeamId: OTHER_TEAM, basketTeamId: TEAM }
    expect(startBy(pausedByOmar(), other)).toBeNull()
    expect(takeOverOf({ rows: pausedByOmar(), subject: tilde, scanSubject: 'WORKER', takeOver: other })).toBeNull()
    expect(takeOverAnywayOf({ rows: pausedByOmar(), subject: tilde, place, scanSubject: 'WORKER', takeOver: other })?.checks.map((check) => check.code)).toEqual([TAKE_OVER_OTHER_TEAM])
    expect(takeOverAnywayOf({ rows: [row('START', 0)], subject: tilde, place, scanSubject: 'WORKER', takeOver: other })?.checks.map((check) => check.code)).toEqual([TAKE_OVER_OTHER_TEAM, TAKE_OVER_RUNNING])
  })

  // owr-s5-ov-c3 (pin moved; C20): a basket of no team, a leader of no team today — TAKE_OVER_OTHER_TEAM with a reason.
  it('a basket of no team, or a team leader who leads no team today: TAKE_OVER_OTHER_TEAM', () => {
    for (const facts of [{ lead: true, leaderTeamId: TEAM, basketTeamId: null }, { lead: true, leaderTeamId: null, basketTeamId: TEAM }, { lead: true, leaderTeamId: null, basketTeamId: null }]) {
      expect(startBy(pausedByOmar(), facts)).toBeNull()
      expect(takeOverAnywayOf({ rows: pausedByOmar(), subject: tilde, place, scanSubject: 'WORKER', takeOver: facts })?.checks.map((check) => check.code)).toEqual([TAKE_OVER_OTHER_TEAM])
    }
    expect(leadsBasketTeam({ lead: true, leaderTeamId: null, basketTeamId: null })).toBe(false)
    // The leader of its own team on PAUSED work: no warning at all (as before).
    expect(takeOverAnywayOf({ rows: pausedByOmar(), subject: tilde, place, scanSubject: 'WORKER', takeOver: leader })?.checks).toEqual([])
  })

  it('KEEP (main 12-04): a RESTRICTED order\'s basket outside the leader\'s need to know stays refused, paused or running, with or without a reason', () => {
    const outside: TakeOverFacts = { lead: true, leaderTeamId: OTHER_TEAM, basketTeamId: TEAM, restrictedToThem: true }
    for (const rows of [pausedByOmar(), [row('START', 0)]]) {
      const refused = startBy(rows, outside)!
      expect(refused.code).toBe('OPEN_BY_OTHER')
      expect(refused.message).toContain('Only the team leader of its own team takes it over.')
      expect(refused.fix).toBe('Ask the team leader of its team.')
      expect(takeOverAnywayOf({ rows, subject: tilde, place, scanSubject: 'WORKER', takeOver: outside })).toBeNull()
    }
    // Its own team's leader is in the need to know: as before.
    expect(startBy(pausedByOmar(), { ...leader, restrictedToThem: true })).toBeNull()
    expect(takeOverOf({ rows: pausedByOmar(), subject: tilde, scanSubject: 'WORKER', takeOver: { ...leader, restrictedToThem: true } })).not.toBeNull()
  })

  it('the take over\'s receipt says whose time was closed', () => {
    expect(takeOverWords(place)).toBe('B-0405 at Op 20 is yours now: the paused time is closed and kept.')
    expect(takeOverWords(place, true)).toBe('B-0405 at Op 20 is yours now: their time is closed and kept.')
  })

  it('not a team leader (a worker of the same team): refused exactly as today', () => {
    const today = startBy(pausedByOmar(), undefined)!
    const worker = startBy(pausedByOmar(), { lead: false, leaderTeamId: TEAM, basketTeamId: TEAM })!
    const none = startBy(pausedByOmar(), NO_TAKE_OVER)!
    for (const refused of [worker, none]) {
      expect(refused).toEqual(today)
    }
    expect(today.code).toBe('OPEN_BY_OTHER')
    expect(today.message).toBe('Another person works on it (your team leader can see who): bundle B-0405 at Op 20 Sew is paused.')
    expect(today.fix).toBe('Wait until it is handed back or pieces so far are reported, or ask your team leader.')
  })

  it('a site of stations names no worker: the rule stays as today, the leader\'s right changes nothing', () => {
    const station = { workerId: null, stationId: 'station-sew-2' }
    const rows = [row('START', 0, { workerId: null }), row('PAUSE', 10, { workerId: null })]
    const refused = startBy(rows, leader, 'STATION', station)!
    expect(refused.code).toBe('OPEN_BY_OTHER')
    expect(refused.message).toMatch(/^Another station works on it/)
    expect(takeOverOf({ rows, subject: station, scanSubject: 'STATION', takeOver: leader })).toBeNull()
  })

  it('the leader\'s own paused basket is resumed, not taken over (PAUSED_RESUME as today); nothing open is a plain START', () => {
    const own = [row('START', 0, { workerId: TILDE }), row('PAUSE', 10, { workerId: TILDE })]
    expect(startBy(own, leader)?.code).toBe('PAUSED_RESUME')
    expect(takeOverOf({ rows: own, subject: tilde, scanSubject: 'WORKER', takeOver: leader })).toBeNull()
    expect(startBy([], leader)).toBeNull()
    expect(takeOverOf({ rows: [], subject: tilde, scanSubject: 'WORKER', takeOver: leader })).toBeNull()
    // Handed back already: nothing open, a plain START.
    expect(takeOverOf({ rows: [...pausedByOmar(), row('HAND_BACK', 12)], subject: tilde, scanSubject: 'WORKER', takeOver: leader })).toBeNull()
  })

  it('only a START takes over: Pause, Resume, Hand back and Pieces so far of another\'s work stay refused as today', () => {
    const actions: readonly TimingKind[] = ['RESUME', 'HAND_BACK', 'PARTIAL']
    for (const action of actions) {
      expect(timingRefusal(action, { rows: pausedByOmar(), subject: tilde, place, scanSubject: 'WORKER', takeOver: leader })?.code, action).toBe('OPEN_BY_OTHER')
    }
    expect(timingRefusal('PAUSE', { rows: pausedByOmar(), subject: tilde, place, scanSubject: 'WORKER', takeOver: leader })?.code).toBe('OPEN_BY_OTHER')
  })

  it('the paused worker who has not acknowledged the notice in force: refused in words, never a name', () => {
    const refused = takeOverNoticeRefusal(place)
    expect(refused.code).toBe('OPEN_BY_OTHER')
    expect(refused.final).toBe(false)
    expect(refused.message).toContain('Another person paused bundle B-0405 at Op 20 Sew')
    expect(refused.message).not.toContain(OMAR)
  })
})

describe('what the take over leaves: the time closed, never deleted (the pay read)', () => {
  it('Omar\'s stretch closes at the take over with its own HAND_BACK; his minutes end at the pause; Tilde\'s stretch runs from the take over', () => {
    const rows = [row('START', 0), row('PAUSE', 10), row('HAND_BACK', 30), row('START', 30, { workerId: TILDE, deviceId: 'phone-tilde' })]
    const [omar, tildes] = stretchesOf(rows)
    expect(omar).toMatchObject({ workerId: OMAR, open: null, secondsClosed: 10 * 60, closedBy: { scanId: rows[2]!.id, kind: 'HAND_BACK', at: min(30) } })
    // The pause from 10 to the take over is a pause, not work: it ends at the take over.
    expect(omar!.pauses).toEqual([{ scanId: rows[1]!.id, code: 'NO_REASON', at: min(10), to: min(30), seconds: 20 * 60 }])
    expect(tildes).toMatchObject({ workerId: TILDE, open: 'RUNNING', startedAt: min(30) })
    expect(openStretchOf(stretchesOf(rows))?.workerId).toBe(TILDE)
    // Omar reads it as not his any more (the existing read): someone works on it, nothing for him to do.
    expect(timingViewOf(rows, { workerId: OMAR, stationId: SEW1 })).toMatchObject({ state: 'RUNNING', mine: false, actions: [] })
    expect(timingViewOf(rows, tilde)).toMatchObject({ state: 'RUNNING', mine: true, actions: ['PAUSE', 'PARTIAL', 'HAND_BACK'] })
  })

  it('Omar\'s pieces so far stay his: the take over writes none (a HAND_BACK carries no pieces)', () => {
    const rows = [row('START', 0), row('PARTIAL', 5, { goodQuantity: 3 }), row('START', 6), row('PAUSE', 9), row('HAND_BACK', 20), row('START', 20, { workerId: TILDE })]
    expect(rows.filter((one) => one.kind === 'PARTIAL').map((one) => [one.workerId, one.goodQuantity])).toEqual([[OMAR, 3]])
    expect(stretchesOf(rows).map((stretch) => [stretch.workerId, stretch.closedBy?.kind ?? null])).toEqual([
      [OMAR, 'PARTIAL'],
      [OMAR, 'HAND_BACK'],
      [TILDE, null],
    ])
  })

  it('the closing row\'s client id is a device\'s id (the scans\' rule) and names its START; the receipt names nobody', () => {
    const startId = '01938f2a-7b4c-7d10-8a2b-3c4d5e6f7a8b'
    expect(takeOverClientId(startId)).toBe(`take-over:${startId}`)
    expect(CLIENT_SCAN_ID.test(takeOverClientId(startId))).toBe(true)
    expect(takeOverWords(place)).toBe('B-0405 at Op 20 is yours now: the paused time is closed and kept.')
    expect(TAKE_OVER_REASON).toBe('Taken over by the team leader.')
  })
})
