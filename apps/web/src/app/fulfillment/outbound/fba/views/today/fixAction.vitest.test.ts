import { describe, expect, it } from 'vitest'
import { fixAction, type TodayCard, type TodayFix } from './todayModel'

const fix = (comesWith: string | null): TodayFix => ({
  id: 'f', kind: 'LATER', words: 'Book the pallet', effect: '', who: 'ROLE', picked: false, insideLimits: null, comesWith,
})
const ctx = { heldReason: null, viewer: null } as never
const card = {} as TodayCard

describe('fixAction — a held (LATER) fix', () => {
  it('a build step: "Coming later (FB-x)" + not built yet', () => {
    expect(fixAction(fix('FB-18'), card, ctx)).toMatchObject({ kind: 'held', reason: expect.stringMatching(/\(FB-18\): "Book the pallet" is not built yet\./) })
  })
  it("the server's own sentence (FB-18 pallets off): shown as is, never \"not built yet\"", () => {
    const a = fixAction(fix('Pallets are off for this market: partnered pallet carrier not confirmed'), card, ctx)
    expect(a).toEqual({ kind: 'held', reason: 'Pallets are off for this market: partnered pallet carrier not confirmed. Nothing is booked from here.' })
  })
})
