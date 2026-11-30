import { describe, expect, it } from 'vitest'
import { requestYourNumber } from './your-number'

/** owr-s2-22: a portal order request's "Your order n" — the ONE rule of every read (pure). */
const yours = (seq: number) => ({ seq, words: { en: `Your order ${seq}`, it: `Il vostro ordine ${seq}` } })

describe('requestYourNumber (owr-s2-22)', () => {
  it('a DRAFT has none (D7), even one taken back that keeps its number in the database', () => {
    expect(requestYourNumber({ status: 'DRAFT', customerSeq: null })).toBeNull()
    expect(requestYourNumber({ status: 'DRAFT', customerSeq: 7 })).toBeNull()
    expect(requestYourNumber({ status: 'DRAFT', customerSeq: 7 }, 7)).toBeNull()
  })

  it('a sent or decided request: its own number, given at its first Send', () => {
    for (const status of ['SENT', 'REFUSED', 'WITHDRAWN', 'ACCEPTED']) expect(requestYourNumber({ status, customerSeq: 7 }), status).toEqual(yours(7))
  })

  it('once it became an order: the order’s own number wins (one order never reads two numbers)', () => {
    expect(requestYourNumber({ status: 'ACCEPTED', customerSeq: 7 }, 7)).toEqual(yours(7))
    expect(requestYourNumber({ status: 'ACCEPTED', customerSeq: 7 }, 9)).toEqual(yours(9))
    expect(requestYourNumber({ status: 'ACCEPTED', customerSeq: null }, 9)).toEqual(yours(9))
  })

  it('a request sent before the number existed and never numbered: none; never an office series', () => {
    expect(requestYourNumber({ status: 'SENT', customerSeq: null })).toBeNull()
    expect(requestYourNumber({ status: 'SENT', customerSeq: null }, null)).toBeNull()
    expect(JSON.stringify(requestYourNumber({ status: 'SENT', customerSeq: 12 }))).not.toMatch(/\b(SO|RQ|SH)-\d/)
  })
})
