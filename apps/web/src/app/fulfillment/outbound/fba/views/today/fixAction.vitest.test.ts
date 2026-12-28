import { describe, expect, it } from 'vitest'
import { fixAction, type TodayCard, type TodayFix } from './todayModel'

const fix = (comesWith: string | null): TodayFix => ({
  id: 'f', kind: 'LATER', words: 'Book the pallet', effect: '', who: 'ROLE', picked: false, insideLimits: null, comesWith,
})
const ctx = { heldReason: null, viewer: null } as never
const card = {} as TodayCard

describe('fixAction — a held (LATER) fix', () => {
  it('no reason from the server: it says that it is not possible here, never when it "comes"', () => {
    expect(fixAction(fix(null), card, ctx)).toEqual({ kind: 'held', reason: '"Book the pallet" is not possible here. Nothing is booked from here.' })
  })
  it('old numbers: the card leads to "Ask Amazon now"', () => {
    expect(fixAction({ ...fix(null), kind: 'OPEN', page: 'FBA_STOCK' }, card, ctx)).toEqual({ kind: 'link', href: '/fulfillment/stock/amazon-fba' })
  })
  it("the server's own sentence (FB-18 pallets off): shown as is", () => {
    const a = fixAction(fix('Pallets are off for this market: partnered pallet carrier not confirmed'), card, ctx)
    expect(a).toEqual({ kind: 'held', reason: 'Pallets are off for this market: partnered pallet carrier not confirmed. Nothing is booked from here.' })
  })
})
