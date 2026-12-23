import { describe, expect, it } from 'vitest'
import { assertTransition } from '../../state/machine'
import { heldGrains } from '../grains/grains'
import { FACTORY_PERMISSIONS, FLOOR_SHARED_PERMISSIONS } from '../permissions/catalogue'
import { audienceProblems, ROLE_TEMPLATES, templateOf, templateProblems } from '../roles/templates'
import { roleProblems } from '../roles/roles'
import { badgeCodeHash, badgeHint, newBadgeCode, normalizeBadgeCode, printedBadgeCode } from './badge'
import { floorGrants, FLOOR_GRAINS } from './grants'
import { hashPassword, verifyPassword } from '../password/password'
import { hashPin, isPinLocked, pinKeyring, pinLockMsAfter, pinLockUntil, pinPepper, pinProblems, PIN_LOCKOUT, randomPin, verifyPin } from './pin'
import { FLOOR_IDLE_ISSUE, FLOOR_SESSION, floorIdleEnded, idleEndAt, idleMinutesOn, idleSlide, idleSlideEveryMs, idleStepMs, sessionEndsAt, sessionState, staysSignedIn, timingProblems, zonedInstant } from './session'
import { badgeStatus, deviceStatus, workerStatus } from './status'

const NOW = new Date('2026-10-28T09:00:00.000Z')
/** A cheaper scrypt for tests that need several hashes. */
const CHEAP = { logN: 12, r: 8, p: 1 }
const SITE = '019a0000-0000-7000-8000-00000000a001'
const COMPANY = '019a0000-0000-7000-8000-00000000c001'

describe('the PIN policy (PLT-058)', () => {
  it('accepts six digits that are not trivial', () => {
    for (const pin of ['482913', '730561', '905218']) expect(pinProblems(pin)).toEqual([])
  })

  it('refuses anything but exactly six digits', () => {
    for (const pin of ['48291', '4829131', '48a913', ' 482913', '', 482913, null]) expect(pinProblems(pin)[0]?.path).toBe('pin')
  })

  it('refuses repeats, runs, mirrors, well-known PINs and the employee number', () => {
    for (const pin of ['000000', '777777', '121212', '123123', '123456', '654321', '012345', '890123', '987654', '123321', '112233', '159753']) {
      expect(pinProblems(pin), pin).not.toEqual([])
    }
    expect(pinProblems('482913', { employeeCode: 'E-482913' })).not.toEqual([])
    expect(pinProblems('482913', { employeeCode: '7' })).toEqual([])
  })

  it('makes random PINs that pass the policy', () => {
    for (let index = 0; index < 50; index++) expect(pinProblems(randomPin())).toEqual([])
  })
})

describe('PIN storage (pepper, then scrypt)', () => {
  const keyring = pinKeyring('a-made-up-pin-pepper-for-tests-0001')
  const other = pinKeyring('another-made-up-pin-pepper-for-tests-02')

  it('stores the pepper id and a salted scrypt hash of the peppered PIN, never the PIN, and checks it', async () => {
    const stored = await hashPin('482913', keyring)
    expect(stored).toMatch(new RegExp(`^\\$pin\\$${keyring.current.id}\\$\\$scrypt\\$ln=15,r=8,p=3\\$`))
    expect(stored).not.toContain('482913')
    expect(await hashPin('482913', keyring)).not.toBe(stored)
    expect((await verifyPin('482913', stored, keyring)).ok).toBe(true)
    expect((await verifyPin('482914', stored, keyring)).ok).toBe(false)
  }, 20_000)

  it('the same PIN with a different pepper does not match', async () => {
    const stored = await hashPin('482913', keyring, CHEAP)
    expect(other.current.id).not.toBe(keyring.current.id)
    expect((await verifyPin('482913', stored, other)).ok).toBe(false)
    // Even a hash relabelled with the other pepper's id opens nothing.
    expect((await verifyPin('482913', stored.replace(keyring.current.id, other.current.id), other)).ok).toBe(false)
  }, 20_000)

  it('a stored hash is never a pepper-less scrypt of the PIN', async () => {
    const stored = await hashPin('482913', keyring, CHEAP)
    const scryptPart = stored.slice(`$pin$${keyring.current.id}$`.length)
    expect(stored.startsWith('$scrypt$')).toBe(false)
    expect((await verifyPassword('482913', scryptPart)).ok).toBe(false)
    // And a plain scrypt hash of the PIN is not accepted as a stored PIN.
    expect((await verifyPin('482913', await hashPassword('482913', CHEAP), keyring)).ok).toBe(false)
  }, 20_000)

  it('rotates: a previous pepper still opens its hashes and asks for a re-hash with the current one', async () => {
    const stored = await hashPin('482913', keyring, CHEAP)
    const rotated = pinKeyring('another-made-up-pin-pepper-for-tests-02', ['a-made-up-pin-pepper-for-tests-0001'])
    expect(await verifyPin('482913', stored, rotated)).toEqual({ ok: true, needsRehash: true })
    expect((await hashPin('482913', rotated, CHEAP)).startsWith(`$pin$${rotated.current.id}$`)).toBe(true)
    expect(pinPepper('a-made-up-pin-pepper-for-tests-0001').id).toBe(keyring.current.id)
  }, 20_000)

  it('answers no for a missing hash or input that is not a PIN, after the same work', async () => {
    expect((await verifyPin('482913', null, keyring)).ok).toBe(false)
    expect((await verifyPin('48291', await hashPin('482913', keyring, CHEAP), keyring)).ok).toBe(false)
    expect((await verifyPin(undefined, undefined, keyring)).ok).toBe(false)
    await expect(hashPin('12345', keyring)).rejects.toThrow(/6 digits/)
    expect(() => pinPepper('short')).toThrow()
  }, 20_000)
})

describe('PIN lockout: five wrong PINs lock the worker, not the device', () => {
  it('locks at the fifth wrong PIN for 5 minutes, then doubles up to an hour', () => {
    expect(PIN_LOCKOUT.maxFailures).toBe(5)
    expect([1, 2, 3, 4].map(pinLockMsAfter)).toEqual([0, 0, 0, 0])
    expect(pinLockMsAfter(5)).toBe(5 * 60_000)
    expect(pinLockMsAfter(6)).toBe(10 * 60_000)
    expect(pinLockMsAfter(20)).toBe(60 * 60_000)
    expect(pinLockUntil(4, NOW)).toBeNull()
    expect(pinLockUntil(5, NOW)).toEqual(new Date(NOW.getTime() + 5 * 60_000))
  })

  it('is locked only before the lock ends', () => {
    expect(isPinLocked({ pinLockedUntil: null }, NOW)).toBe(false)
    expect(isPinLocked({ pinLockedUntil: new Date(NOW.getTime() + 1) }, NOW)).toBe(true)
    expect(isPinLocked({ pinLockedUntil: NOW }, NOW)).toBe(false)
  })
})

describe('badge codes (PLT-019, 128 random bits)', () => {
  it('are 26 Crockford base32 characters, different each time', () => {
    const codes = new Set(Array.from({ length: 200 }, () => newBadgeCode()))
    expect(codes.size).toBe(200)
    for (const code of codes) expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)
    // 128 bits: the last character carries 3 bits followed by two zero bits.
    for (const code of codes) expect('048CGMRW').toContain(code.at(-1))
  })

  it('normalize scanned or typed input, and refuse anything else', () => {
    const code = newBadgeCode()
    expect(normalizeBadgeCode(printedBadgeCode(code))).toBe(code)
    expect(normalizeBadgeCode(code.toLowerCase())).toBe(code)
    expect(normalizeBadgeCode('O'.repeat(26))).toBe('0'.repeat(26))
    expect(normalizeBadgeCode('U'.repeat(26))).toBeNull()
    expect(normalizeBadgeCode('ABC')).toBeNull()
    expect(normalizeBadgeCode(42)).toBeNull()
  })

  it('are stored as a hash of the normalized code; the hint is the last four characters', () => {
    const code = newBadgeCode()
    expect(badgeCodeHash(code)).toMatch(/^[0-9a-f]{64}$/)
    expect(badgeCodeHash(printedBadgeCode(code).toLowerCase())).toBe(badgeCodeHash(code))
    expect(badgeCodeHash(newBadgeCode())).not.toBe(badgeCodeHash(code))
    expect(badgeHint(code)).toBe(code.slice(-4))
    expect(() => badgeCodeHash('nope')).toThrow()
  })
})

describe('floor session times (PLT-060)', () => {
  const rome = { shiftEnds: ['06:00', '14:00', '22:00'], timeZone: 'Europe/Rome' }

  it('ends at the first shift end at least 30 minutes away, in the site time zone', () => {
    // 09:00 UTC = 10:00 in Rome (CET, after the October change) → the 14:00 end (13:00 UTC).
    expect(sessionEndsAt(NOW, rome)).toEqual(new Date('2026-10-28T13:00:00.000Z'))
    // 12:45 UTC = 13:45 in Rome: 14:00 is too close, so 22:00 (21:00 UTC).
    expect(sessionEndsAt(new Date('2026-10-28T12:45:00.000Z'), rome)).toEqual(new Date('2026-10-28T21:00:00.000Z'))
    // 21:40 UTC = 22:40 in Rome → 06:00 next day (05:00 UTC).
    expect(sessionEndsAt(new Date('2026-10-28T21:40:00.000Z'), rome)).toEqual(new Date('2026-10-29T05:00:00.000Z'))
  })

  it('never lasts more than 12 hours, also without shift ends', () => {
    expect(sessionEndsAt(NOW, { shiftEnds: [], timeZone: 'Europe/Rome' })).toEqual(new Date(NOW.getTime() + FLOOR_SESSION.maxMs))
    expect(sessionEndsAt(NOW, { shiftEnds: ['09:30'], timeZone: 'Europe/Rome' })).toEqual(new Date(NOW.getTime() + FLOOR_SESSION.maxMs))
  })

  it('reads wall-clock times across a clock change', () => {
    expect(zonedInstant('2026-07-01', '14:00', 'Europe/Rome')).toEqual(new Date('2026-07-01T12:00:00.000Z'))
    expect(zonedInstant('2026-12-01', '14:00', 'Europe/Rome')).toEqual(new Date('2026-12-01T13:00:00.000Z'))
    expect(() => zonedInstant('2026-12-01', '25:00', 'Europe/Rome')).toThrow()
  })

  it('slides the idle end, never past the session end', () => {
    const endsAt = new Date(NOW.getTime() + 5 * 60_000)
    // Fix round 21 Dec (FR-8): idle + one idle step (60 s from 4 minutes up).
    expect(idleEndAt(NOW, 10, new Date(NOW.getTime() + 60 * 60_000))).toEqual(new Date(NOW.getTime() + 11 * 60_000))
    expect(idleEndAt(NOW, 10, endsAt)).toEqual(endsAt)
  })

  // Fix round 21 Dec (FR-8, R3 #10; P2 § 2): the slack is the idle step min(60 s, idle / 4), never a fixed minute — on a shared
  // tablet the next person must not book as the last one longer than that.
  it('FR-8: the idle step is min(60 s, idle / 4); the slide waits half of it; the end is idle + one step', () => {
    expect([1, 2, 3, 4, 10, 120].map(idleStepMs)).toEqual([15_000, 30_000, 45_000, 60_000, 60_000, 60_000])
    expect([1, 2, 4, 10].map(idleSlideEveryMs)).toEqual([7_500, 15_000, 30_000, 30_000])
    const far = new Date(NOW.getTime() + 60 * 60_000)
    expect(idleEndAt(NOW, 1, far)).toEqual(new Date(NOW.getTime() + 75_000))
    expect(idleEndAt(NOW, 2, far)).toEqual(new Date(NOW.getTime() + 150_000))
    expect(idleEndAt(NOW, 4, far)).toEqual(new Date(NOW.getTime() + 5 * 60_000))
    expect(idleEndAt(NOW, FLOOR_SESSION.maxIdleMinutes, far)).toEqual(far)
  })

  /**
   * FR-8: the three numbers together — the server slides at most every half step to the last move + idle + one step, the screen
   * asks GET /floor/me at most every half step while touched, and signs out `idle` after its last touch. Over many made-up
   * days of touches and requests: (1) the server's end is never more than idle + one step after the last request (the UPPER
   * bound); (2) never at or before last request + idle; (3) never at or before the screen's own sign-out (last touch + idle).
   */
  it('FR-8: a session is never alive longer than idle + one step after its last request, and never ends before the screen', () => {
    // A fixed made-up sequence (Park–Miller), so a failure repeats.
    let seed = 20261221
    const random = () => {
      seed = (seed * 48271) % 2147483647
      return seed / 2147483647
    }
    for (const idle of [1, 2, 3, 4, 10, 30]) {
      const idleMs = idle * 60_000
      const step = idleStepMs(idle)
      const far = new Date(NOW.getTime() + 365 * 24 * 60 * 60_000) // no shift end in the way (400 events of up to 30 minutes)
      // The sign-in: a request at NOW (the server's slide rule, authenticator.ts).
      let lastMove = NOW.getTime()
      let end = idleEndAt(NOW, idle, far).getTime()
      let lastRequest = lastMove
      let lastAsk = Number.NEGATIVE_INFINITY
      let lastTouch = lastMove
      const request = (at: number) => {
        expect(at, `idle ${idle}: a request after the end is a 401`).toBeLessThan(end)
        if (at - lastMove >= idleSlideEveryMs(idle)) {
          lastMove = at
          end = idleEndAt(new Date(at), idle, far).getTime()
        }
        lastRequest = at
      }
      let at = NOW.getTime()
      for (let event = 0; event < 400; event += 1) {
        // A touch or a tap that sends a request, at most just inside the screen's own idle time (the screen would sign out);
        // half of them come quickly (inside one step), so touches that do not ask are tried too.
        at += random() < 0.5 ? Math.floor(random() * step) + 1 : Math.floor(random() * (idleMs - 1)) + 1
        if (random() < 0.3) {
          request(at) // a tap that calls the API (a Start, a Done, a page read)
        } else if (at - lastAsk >= idleSlideEveryMs(idle)) {
          lastAsk = at
          request(at) // the heartbeat: GET /floor/me
        }
        lastTouch = at
        expect(end - lastRequest, `idle ${idle}: upper bound`).toBeLessThanOrEqual(idleMs + step)
        expect(end - lastRequest, `idle ${idle}: lower bound`).toBeGreaterThan(idleMs)
        expect(end, `idle ${idle}: the screen signs out first`).toBeGreaterThan(lastTouch + idleMs)
      }
      expect(sessionState({ endedAt: null, idleExpiresAt: new Date(end), endsAt: far }, new Date(lastRequest + idleMs + step + 1_000))).toBe('idle')
    }
  })

  // FR-8b (review R3): the office raises a site's idle minutes while someone works. The stored end still has the old minutes;
  // the new, longer half step must not keep it there while the screen (which keeps the old minutes until the next sign-in) is
  // touched. Before FR-8b the slide waited the new half step: a 1-minute screen touched 25 s after a move outlived the server.
  it('FR-8b: the slide moves the end at once after the office raised the minutes; with the same minutes it is the FR-8 rule', () => {
    const far = new Date(NOW.getTime() + 24 * 60 * 60_000)
    const at = (ms: number) => new Date(NOW.getTime() + ms)
    // A session moved at NOW on a 1-minute site: its end is NOW + 75 s.
    const moved = { lastSeenAt: NOW, idleExpiresAt: idleEndAt(NOW, 1, far), endsAt: far }
    // The same minutes: the end moves once half a step (7.5 s) passed, to that request + idle + one step.
    for (const since of [0, 1_000, 7_499]) expect(idleSlide(moved, at(since), 1)).toBeNull()
    expect(idleSlide(moved, at(7_500), 1)).toEqual(idleEndAt(at(7_500), 1, far))
    // Raised 1 → 10: 8 s after the move, inside the new 30 s half step, the end moves at once to the new minutes.
    expect(idleSlide(moved, at(8_000), 10)).toEqual(at(8_000 + 10 * 60_000 + 60_000))
    // Lowered 10 → 1: as before — once the new half step passed, the end comes in to the new minutes.
    const ten = { lastSeenAt: NOW, idleExpiresAt: idleEndAt(NOW, 10, far), endsAt: far }
    expect(idleSlide(ten, at(7_499), 1)).toBeNull()
    expect(idleSlide(ten, at(7_500), 1)).toEqual(at(7_500 + 75_000))
    // At the shift end a raise moves nothing (the end is the shift end already).
    const shift = { lastSeenAt: NOW, idleExpiresAt: at(30_000), endsAt: at(30_000) }
    expect(idleSlide(shift, at(8_000), 10)).toBeNull()

    // The review's case: raised a moment after a move; the screen keeps 1 minute and asks every 7.5 s, its last touch 25 s
    // after the move. The server's end now falls after the screen's own sign-out (move + 85 s), not 10 s before it.
    let session = { ...moved }
    for (const ask of [7_500, 15_000, 22_500]) {
      const next = idleSlide(session, at(ask), 10)
      if (next) session = { ...session, lastSeenAt: at(ask), idleExpiresAt: next }
    }
    expect(session.idleExpiresAt.getTime()).toBeGreaterThan(at(25_000 + 60_000).getTime())
  })

  /**
   * FR-8b: the walk of FR-8 with the office raising the minutes half way. The screen keeps its own minutes (and its half step);
   * the server reads the site's minutes now, once the shortest half step passed since its last move (authenticator.ts), and
   * slides by `idleSlide`. The screen must still sign out first, and no request may come after the server's end.
   */
  it('FR-8b: after a raise the screen, keeping its minutes, still signs out before the server ends (a made-up walk)', () => {
    let seed = 20261222
    const random = () => {
      seed = (seed * 48271) % 2147483647
      return seed / 2147483647
    }
    const far = new Date(NOW.getTime() + 365 * 24 * 60 * 60_000)
    for (const [from, to] of [
      [1, 2],
      [1, 10],
      [2, 4],
      [4, 30],
    ] as const) {
      const screenIdle = from * 60_000
      let session = { lastSeenAt: NOW, idleExpiresAt: idleEndAt(NOW, from, far), endsAt: far }
      let minutes: number = from // the site's minutes on the server
      let lastAsk = Number.NEGATIVE_INFINITY
      let at = NOW.getTime()
      const request = (when: number) => {
        expect(when, `${from} → ${to}: a request after the end is a 401`).toBeLessThan(session.idleExpiresAt.getTime())
        if (when - session.lastSeenAt.getTime() < idleSlideEveryMs(FLOOR_SESSION.minIdleMinutes)) return
        const next = idleSlide(session, new Date(when), minutes)
        if (next) session = { ...session, lastSeenAt: new Date(when), idleExpiresAt: next }
      }
      for (let event = 0; event < 300; event += 1) {
        at += random() < 0.5 ? Math.floor(random() * idleStepMs(from)) + 1 : Math.floor(random() * (screenIdle - 1)) + 1
        if (event === 150) minutes = to // the office raises them; the screen keeps its own until the next sign-in
        if (random() < 0.3) {
          request(at) // a tap that calls the API
        } else if (at - lastAsk >= idleSlideEveryMs(from)) {
          lastAsk = at
          request(at) // the heartbeat: GET /floor/me
        }
        expect(session.idleExpiresAt.getTime(), `${from} → ${to}: the screen signs out first`).toBeGreaterThan(at + screenIdle)
      }
    }
  })

  it('FR-8 (F4): a session run out by idle time answers a 401 that says so', () => {
    const error = floorIdleEnded()
    expect(error.code).toBe('unauthenticated')
    expect(error.issues).toEqual([{ path: FLOOR_IDLE_ISSUE, message: error.message }])
    expect(FLOOR_IDLE_ISSUE).toBe('session/IDLE')
  })

  it('says whether a session is live, idle, past its shift end or ended', () => {
    const live = { endedAt: null, idleExpiresAt: new Date(NOW.getTime() + 1), endsAt: new Date(NOW.getTime() + 2) }
    expect(sessionState(live, NOW)).toBe('live')
    expect(sessionState({ ...live, idleExpiresAt: NOW }, NOW)).toBe('idle')
    expect(sessionState({ ...live, endsAt: NOW }, NOW)).toBe('shift_end')
    expect(sessionState({ ...live, endedAt: NOW }, NOW)).toBe('ended')
  })

  it('checks a site setting: idle minutes 1 to 120, shift ends HH:MM once each', () => {
    expect(timingProblems({ idleMinutes: 10, shiftEnds: ['06:00', '14:00'] })).toEqual([])
    expect(timingProblems({ idleMinutes: 0, shiftEnds: [] })[0]?.path).toBe('idleMinutes')
    expect(timingProblems({ idleMinutes: 10, shiftEnds: ['6:00'] })[0]?.path).toBe('shiftEnds/0')
    expect(timingProblems({ idleMinutes: 10, shiftEnds: ['06:00', '06:00'] })[0]?.path).toBe('shiftEnds')
  })
})

describe("a person's own phone", () => {
  const phone = { mode: 'PHONE', personalWorkerId: 'w1', staySignedIn: true }

  it('keeps its one person signed in until the shift ends, 12 hours at most; every other device has the minutes of the site', () => {
    expect(staysSignedIn(phone)).toBe(true)
    expect(idleMinutesOn(phone, 10) * 60_000).toBe(FLOOR_SESSION.maxMs)
    const start = new Date('2026-12-22T07:00:00Z')
    const ends = new Date('2026-12-22T17:00:00Z')
    expect(idleEndAt(start, idleMinutesOn(phone, 10), ends)).toEqual(ends)
    for (const shared of [{ ...phone, mode: 'STATION' }, { ...phone, mode: 'LINE' }, { ...phone, personalWorkerId: null }, { ...phone, staySignedIn: false }]) expect(idleMinutesOn(shared, 10)).toBe(10)
  })
})

describe('the floor machines', () => {
  it('enrols a pending device once, revokes for good', () => {
    assertTransition(deviceStatus, 'PENDING', 'ACTIVE')
    assertTransition(deviceStatus, 'ACTIVE', 'REVOKED')
    expect(() => assertTransition(deviceStatus, 'ACTIVE', 'PENDING')).toThrow()
    expect(() => assertTransition(deviceStatus, 'REVOKED', 'ACTIVE')).toThrow()
    expect(deviceStatus.finals).toEqual(['REVOKED'])
  })

  it('deactivates and reactivates a worker; a revoked or lost badge stays so', () => {
    assertTransition(workerStatus, 'ACTIVE', 'INACTIVE')
    assertTransition(workerStatus, 'INACTIVE', 'ACTIVE')
    assertTransition(badgeStatus, 'ACTIVE', 'LOST')
    expect(() => assertTransition(badgeStatus, 'LOST', 'ACTIVE')).toThrow()
  })
})

describe('floor roles and their grants', () => {
  it('floor templates hold only floor permissions, no money but their own pay (B-W2b-34) and no two-factor; office templates hold no floor permission', () => {
    expect(templateProblems(ROLE_TEMPLATES)).toEqual([])
    const floor = ROLE_TEMPLATES.filter((entry) => entry.audience === 'floor')
    expect(floor.map((entry) => entry.key)).toEqual(['operator', 'cutting_operator', 'floor_inspector', 'team_leader', /* B-W2a-35 */ 'technician'])
    for (const entry of floor) {
      expect(entry.requireMfa).toBe(false)
      // B-W2b-34: the pay grain for the worker's own records (the rates published to them); the technician is not paid by the piece.
      expect(entry.grains).toEqual(entry.key === 'technician' ? [] : ['pay'])
      // floor.* only, and the few office permissions shared with the floor (printing labels at the device's site).
      expect(entry.permissions.every((name) => name.startsWith('floor.') || (FLOOR_SHARED_PERMISSIONS as readonly string[]).includes(name))).toBe(true)
      expect(entry.permissions).toEqual(expect.arrayContaining(['print.labels', 'print.view']))
    }
    for (const entry of ROLE_TEMPLATES.filter((item) => item.audience === 'office')) {
      expect(entry.permissions.some((name) => name.startsWith('floor.')), entry.key).toBe(false)
    }
    // B-W2b-299: inventory.counts.scan (shared with the floor) for the team leader's counts by scan.
    expect(templateOf('team_leader')?.permissions).toEqual(['floor.lead', 'floor.work', 'inventory.counts.scan', 'inventory.issue', /* owr-ov-ffloor */ 'inventory.issue.over', 'inventory.issue.override', 'inventory.locations.view', 'inventory.protectors.record', 'inventory.receive', /* owr-ov-ffloor */ 'inventory.reserve.override', 'inventory.shade.override', 'inventory.substitution.override', 'inventory.transfer', /* pallets between our plants */ 'inventory.transfers.hand', 'plant.report', 'print.labels', 'print.view', /* owb- (R56) */ 'production.baskets.move', 'production.baskets.route', /* owr- D11 line 3 */ 'production.baskets.takeBackOwn', 'production.boards.reason', 'production.boards.view', 'production.bundles', 'production.calls.answer', 'production.calls.view', 'production.cut', 'production.cut.override', 'production.dispatch.handover', 'production.dispatch.manage', 'production.dispatch.view', 'production.extraops.add', /* owr-s5-c15 */ 'production.holds.pass', /* B-W2b-117 */ 'production.recuts', 'production.repair', 'production.rework', 'production.scan', 'production.scan.behalf', 'production.scan.override', 'production.secondary', 'production.serials', /* B-W2b-117 */ 'production.trolleys', 'purchasing.subcontract.kit', 'purchasing.subcontract.receive', /* owr-s5-c15 */ 'quality.firstpiece.override', 'quality.holds.pass', 'quality.inprocess.record', 'quality.inprocess.view', 'quality.inspections.view', /* owr-ov-ffloor */ 'quality.lots.override', 'sales.returns.receive', 'shipping.pack'])
    expect(templateOf('floor_inspector')?.permissions).toEqual(expect.arrayContaining(['quality.inspections.record', 'quality.garments.release']))
    expect(templateOf('floor_inspector')?.permissions).not.toContain('quality.garments.reverse')
    // owr-ov-ffloor (the lead, 2026-12-04): narrow pass rights only — F22's concession for the floor inspector too; never F23's
    // release (quality.holds.release) nor F33's broad manage (inventory.counts.manage) on any floor role.
    expect(templateOf('floor_inspector')?.permissions).toEqual(expect.arrayContaining([/* owr-s5-c15 */ 'quality.holds.pass', 'quality.lots.override']))
    for (const key of ['operator', 'cutting_operator', 'floor_inspector', 'team_leader', 'technician']) {
      expect(templateOf(key)?.permissions, key).not.toContain('quality.holds.release')
      expect(templateOf(key)?.permissions, key).not.toContain('inventory.counts.manage')
    }
    // owr-ov-d (BLOCKS D8): the floor inspector signs the bench's PASS over failed soft checklist items (FLOOR_SHARED_PERMISSIONS);
    // the release overrides (D9, D11) and shipping unreleased goods (D22) stay with the office.
    expect(templateOf('floor_inspector')?.permissions).toContain('quality.inspections.override')
    for (const key of ['operator', 'cutting_operator', 'floor_inspector', 'team_leader', 'technician']) {
      for (const right of ['quality.garments.release.override', 'quality.garments.overs.override', 'shipping.unreleased.override']) expect(templateOf(key)?.permissions, key).not.toContain(right)
    }
    expect(templateOf('admin')?.permissions).toEqual(expect.arrayContaining(['devices.manage', 'devices.revoke', 'workers.manage', 'workers.credentials']))
  })

  it('finds a floor role that names an office permission, a grain other than wages and pay, or two-factor', () => {
    expect(audienceProblems({ audience: 'floor', permissions: ['users.view'], grains: ['cost'], requireMfa: true })).toEqual([
      'a floor role holds only floor permissions, not users.view',
      'a floor role sees at most wages and pay, not cost',
      'a floor role cannot require two-factor',
    ])
    expect(audienceProblems({ audience: 'floor', permissions: ['floor.work'], grains: ['wages'], requireMfa: false })).toEqual([])
    expect(audienceProblems({ audience: 'floor', permissions: ['floor.work'], grains: ['pay'], requireMfa: false })).toEqual([])
    expect(audienceProblems({ audience: 'floor', permissions: ['floor.work', 'print.view', 'print.labels'], grains: [], requireMfa: false })).toEqual([])
    expect(audienceProblems({ audience: 'floor', permissions: ['print.manage', 'print.documents', 'files.read'], grains: [], requireMfa: false })).toEqual([
      'a floor role holds only floor permissions, not print.manage',
      'a floor role holds only floor permissions, not print.documents',
      'a floor role holds only floor permissions, not files.read',
    ])
    expect(audienceProblems({ audience: 'office', permissions: ['floor.work'], grains: [], requireMfa: false })).toEqual(['floor.work is held only by floor roles'])
    expect(roleProblems({ name: 'Copy', requireMfa: false, permissions: ['floor.work'], grains: [] })[0]?.message).toMatch(/only by floor roles/)
    expect(FACTORY_PERMISSIONS.get('floor.work')?.area).toBe('floor')
  })

  it('gives one grant per role over the device company and site, and at most wages and pay', () => {
    const grants = floorGrants(
      [
        { permissions: ['floor.work'], grains: [] },
        { permissions: ['floor.lead', 'money.cost'], grains: ['cost', 'margin', 'price', 'wages'] },
      ],
      { companyId: COMPANY, siteId: SITE },
    )
    expect(grants).toEqual([
      { permissions: ['floor.work'], companies: [COMPANY], sites: [SITE], parties: 'all' },
      { permissions: ['floor.lead', 'money.wages'], companies: [COMPANY], sites: [SITE], parties: 'all' },
    ])
    expect(FLOOR_GRAINS).toEqual(['wages', 'pay'])
    const actor = { audience: 'floor' as const, tenantId: COMPANY, siteId: SITE, grants }
    expect([...heldGrains(actor)]).toEqual(['wages'])
  })

  it('gives nothing while the PIN must change', () => {
    expect(floorGrants([{ permissions: ['floor.work'], grains: [] }], { companyId: COMPANY, siteId: SITE }, { pinMustChange: true })).toEqual([])
  })
})
