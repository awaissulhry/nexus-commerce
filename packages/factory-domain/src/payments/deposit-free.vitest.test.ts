import { describe, expect, it } from 'vitest'
import { depositFreePlan, FREE_STOP_WORDS, FREE_STOPS, type FreeFacts } from './deposit-free'

const NONE: FreeFacts = { status: 'PAID', fiscalDocument: 'NONE', hasOrder: true, drafted: false, lies: [{ id: 'a', paymentId: 'p', amount: 500 }], places: [], goods: { open: [0], stillToInvoice: 0 } }
const TD02: FreeFacts = { ...NONE, fiscalDocument: 'TD02', lies: [{ id: 'a', paymentId: 'p', amount: 500 }, { id: 'b', paymentId: 'q', amount: 300 }], places: [{ allocationId: 'a', amount: 100, goes: 'BY_HAND' }, { allocationId: 'b', amount: 300, goes: 'BY_HAND' }] }

describe('money on a deposit that no invoice takes', () => {
  it('one without an invoice of its own: all that lies there; one with: only what its invoices do not say', () => {
    expect(depositFreePlan(NONE)).toEqual({ steps: [{ allocationId: 'a', paymentId: 'p', holds: 500, free: 500 }], amount: 500, stop: null })
    expect(depositFreePlan(TD02)).toEqual({ steps: [{ allocationId: 'a', paymentId: 'p', holds: 500, free: 100 }, { allocationId: 'b', paymentId: 'q', holds: 300, free: 300 }], amount: 400, stop: null })
  })
  it('anything that still takes it comes first', () => {
    const stop = (facts: Partial<FreeFacts>, of: FreeFacts = NONE) => depositFreePlan({ ...of, ...facts }).stop
    expect(stop({ status: 'WAIVED' })).toBe('NOT_OPEN')
    expect(stop({ hasOrder: false })).toBe('NOT_OPEN')
    expect(stop({ drafted: true })).toBe('DRAFT')
    expect(stop({ lies: [] })).toBe('NOTHING')
    expect(stop({ goods: null })).toBe('GOODS_LEFT')
    expect(stop({ goods: { open: [0], stillToInvoice: 1 } })).toBe('GOODS_LEFT')
    expect(stop({ goods: { open: [0], stillToInvoice: 0, refused: true } })).toBe('REFUSED')
    expect(stop({ goods: { open: [1], stillToInvoice: 0 } })).toBe('PLACE_FIRST')
    expect(stop({ places: [] }, TD02)).toBe('NOTHING')
    expect(stop({ places: [...TD02.places, { allocationId: 'b', amount: 1, goes: 'GOODS_INVOICE' }] }, TD02)).toBe('PLACE_FIRST')
    expect(stop({ places: [...TD02.places, { allocationId: 'b', amount: 1, goes: 'OWN_INVOICE' }] }, TD02)).toBe('OWN_INVOICE')
  })
  it('each stop has its words in both languages', () => {
    for (const stop of FREE_STOPS) for (const words of Object.values(FREE_STOP_WORDS[stop])) expect(words.length).toBeGreaterThan(20)
  })
})
