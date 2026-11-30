import { describe, expect, it } from 'vitest'
import { UNDO_WINDOW_MS } from '@nexus/factory-domain/production/scans/rules'
import { TAKE_BACK_REFUSALS, takeBackRefusal, type TakeBackFacts } from './take-back'

/**
 * owr-s5-2 step 2 — the rule of taking back a give nobody held (./take-back.ts; design § 5zg "3. Undo", P/fsteps.js undoLast `l.give`):
 * only the floor device that made the give, only while nobody changed its row, only inside the Undo time (written, run at the end:
 * the Owner's rule). Every id is made up.
 */

const PHONE = '0190a000-0000-7000-8000-00000000d001'
const OTHER_PHONE = '0190a000-0000-7000-8000-00000000d002'
const GIVEN = new Date('2026-11-30T09:00:00.000Z')
const later = (ms: number) => new Date(GIVEN.getTime() + ms)

const facts = (over: Partial<TakeBackFacts> = {}): TakeBackFacts => ({
  row: { version: 1 },
  sentVersion: 1,
  give: { audience: 'FLOOR', deviceId: PHONE, at: GIVEN },
  deviceId: PHONE,
  now: later(30_000),
  ...over,
})

describe('owr-s5-2 — taking back a give nobody held', () => {
  it('the device that gave it, right after, the row unchanged: taken back', () => {
    expect(takeBackRefusal(facts())).toBeNull()
    expect(takeBackRefusal(facts({ now: later(UNDO_WINDOW_MS) }))).toBeNull()
  })

  it('WALL: another phone\'s give, the office\'s give, or no give at all is not yours', () => {
    expect(takeBackRefusal(facts({ deviceId: OTHER_PHONE }))).toBe(TAKE_BACK_REFUSALS.NOT_YOURS)
    expect(takeBackRefusal(facts({ give: { audience: 'OFFICE', deviceId: null, at: GIVEN } }))).toBe(TAKE_BACK_REFUSALS.NOT_YOURS)
    expect(takeBackRefusal(facts({ give: null }))).toBe(TAKE_BACK_REFUSALS.NOT_YOURS)
  })

  it('WALL: after the Undo time it stays (too late)', () => {
    expect(takeBackRefusal(facts({ now: later(UNDO_WINDOW_MS + 1) }))).toBe(TAKE_BACK_REFUSALS.TOO_LATE)
  })

  it('a row changed since the give (a reassign, a move), or gone, stays as it is', () => {
    expect(takeBackRefusal(facts({ row: { version: 2 } }))).toBe(TAKE_BACK_REFUSALS.CHANGED)
    expect(takeBackRefusal(facts({ row: { version: 2 }, sentVersion: 2 }))).toBe(TAKE_BACK_REFUSALS.CHANGED)
    expect(takeBackRefusal(facts({ sentVersion: 2 }))).toBe(TAKE_BACK_REFUSALS.CHANGED)
    expect(takeBackRefusal(facts({ row: null }))).toBe(TAKE_BACK_REFUSALS.CHANGED)
  })

  it('"not yours" is said before anything else: another phone learns nothing of the row', () => {
    expect(takeBackRefusal(facts({ deviceId: OTHER_PHONE, row: null, now: later(UNDO_WINDOW_MS * 10) }))).toBe(TAKE_BACK_REFUSALS.NOT_YOURS)
  })

  it('each refusal says what happened and the one thing to do, never a person', () => {
    for (const refusal of Object.values(TAKE_BACK_REFUSALS)) {
      expect(refusal.message.length).toBeGreaterThan(0)
      expect(refusal.fix.length).toBeGreaterThan(0)
    }
    expect(TAKE_BACK_REFUSALS.TOO_LATE.message).toContain(`${UNDO_WINDOW_MS / 60_000} minutes`)
  })
})
