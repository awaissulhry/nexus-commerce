/** The clocks of a return (return-clock.ts): when each starts, when it ends, and which one ends first. */
import { describe, expect, it } from 'vitest'
import { addBusinessDays, returnClocks, returnDue, type ClockInput } from './return-clock.js'

const day = (d: number, h = 10) => new Date(Date.UTC(2026, 11, d, h)) // December 2026: the 7th is a Monday
const base: ClockInput = { channel: 'SHOPIFY', isFbaReturn: false, goods: 'arrived', money: 'open', toldAt: day(1), receivedAt: day(7), refundDays: 14 }
const codes = (input: Partial<ClockInput>, now = day(8)) => returnClocks({ ...base, ...input }, now).map((c) => c.code)

describe('the 14 days', () => {
  it('🔴 start on the day the buyer told us, not on the day the parcel came', () => {
    expect(returnDue(base, day(8))).toMatchObject({ code: 'law_refund', job: 'refund', startedAt: day(1).toISOString(), at: day(15).toISOString(), daysLeft: 7, state: 'later', why: 'Refund within 14 days after the buyer told us (1 December 2026).' })
    expect(returnDue({ ...base, receivedAt: null, goods: 'requested' }, day(8))?.at).toBe(day(15).toISOString())
  })
  it('🔴 run until the money is paid, whatever the goods do', () => {
    for (const goods of ['in_stock', 'written_off', 'graded', 'none'] as const) expect(codes({ goods })).toContain('law_refund')
    for (const money of ['to_be_paid', 'unknown', 'failed'] as const) expect(codes({ money })).toContain('law_refund')
    for (const money of ['paid', 'none'] as const) expect(codes({ money })).toEqual([])
    expect(codes({ isFbaReturn: true })).toEqual([])
  })
  it('later · soon (3 days) · late; less than one day late is late', () => {
    expect(returnDue(base, day(11))?.state).toBe('later')
    expect(returnDue(base, day(12))).toMatchObject({ state: 'soon', daysLeft: 3 })
    expect(returnDue(base, day(15, 11))).toMatchObject({ state: 'late', daysLeft: -1 })
  })
})

describe('each channel\'s own clock', () => {
  it('Amazon, we ship: 4 calendar days after the parcel arrived, weekends count', () => {
    const due = returnDue({ ...base, channel: 'AMAZON', receivedAt: day(10) }, day(11))
    expect(due).toMatchObject({ code: 'amazon_auto_refund', at: day(14).toISOString(), lateMeans: 'Amazon pays the buyer the full amount, also for worn or damaged goods.' })
    expect(codes({ channel: 'AMAZON', receivedAt: null, goods: 'on_the_way' })).toEqual(['law_refund'])
  })
  it('eBay: 3 working days to answer; 2 working days to refund after arrival; eBay\'s own date wins', () => {
    expect(returnDue({ ...base, channel: 'EBAY', goods: 'requested', receivedAt: null, toldAt: day(10) }, day(10))).toMatchObject({ code: 'ebay_answer', job: 'answer', at: day(15).toISOString() })
    expect(returnDue({ ...base, channel: 'EBAY', toldAt: day(8), receivedAt: day(11) }, day(11))).toMatchObject({ code: 'ebay_refund', at: day(15).toISOString() })
    expect(returnDue({ ...base, channel: 'EBAY', receivedAt: day(11), channelRespondBy: day(13) }, day(11))?.at).toBe(day(13).toISOString())
    expect(codes({ channel: 'EBAY', goods: 'approved', receivedAt: null })).toEqual(['law_refund'])
  })
  it('Etsy: 48 hours to answer', () => {
    expect(returnDue({ ...base, channel: 'ETSY', goods: 'requested', receivedAt: null, toldAt: day(5) }, day(5))).toMatchObject({ code: 'etsy_answer', at: day(7).toISOString() })
  })
  it('working days leave out Saturday and Sunday', () => {
    expect(addBusinessDays(day(11), 1)).toEqual(day(14)) // Friday → Monday
    expect(addBusinessDays(day(12), 2)).toEqual(day(15)) // Saturday → Tuesday
  })
})
