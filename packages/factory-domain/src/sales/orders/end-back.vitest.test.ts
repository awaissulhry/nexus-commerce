import { describe, expect, it } from 'vitest'
import { cancelBackHeld, cancelBackStops, closeBackHeld, refuseBackHeld } from './end-back'

describe('taking the end of an order back', () => {
  it('a cancel goes back to the step it had; never from another state, never to a step nobody knows', () => {
    for (const from of ['PENDING_APPROVAL', 'CONFIRMED', 'IN_PRODUCTION', 'READY'] as const) expect(cancelBackHeld({ status: 'CANCELLED', from }), from).toBeNull()
    expect(cancelBackHeld({ status: 'CONFIRMED', from: 'CONFIRMED' })?.en).toContain('not cancelled')
    expect(cancelBackHeld({ status: 'CANCELLED', from: null })?.en).toContain('not known')
    expect(cancelBackHeld({ status: 'CANCELLED', from: 'SHIPPED' })).not.toBeNull()
  })
  it('it stops at pieces the cancel took off the floor, and at a deposit given back; each by its record', () => {
    const stops = cancelBackStops({ status: 'CANCELLED', from: 'IN_PRODUCTION', workOrders: [{ id: 'w1', number: 'SEED-WO-1' }], givenBack: [{ id: 'c1', number: 'SEED-NC-1' }, { id: 'c2', number: null }] })
    expect(stops.map((stop) => [stop.type, stop.id])).toEqual([['WorkOrder', 'w1'], ['Invoice', 'c1'], ['Invoice', 'c2']])
    expect(stops[0]!.words.en).toContain('SEED-WO-1')
    expect(stops.every((stop) => stop.words.it !== stop.words.en && stop.first !== undefined)).toBe(true)
    expect(cancelBackStops({ status: 'CANCELLED', from: 'CONFIRMED', workOrders: [], givenBack: [] })).toEqual([])
  })
  it('a close: only what does not close by itself again', () => {
    expect(closeBackHeld({ status: 'CLOSED', from: 'DELIVERED', settled: false })).toBeNull()
    expect(closeBackHeld({ status: 'CLOSED', from: 'DELIVERED', settled: true })?.en).toContain('by itself')
    expect(closeBackHeld({ status: 'CLOSED', from: null, settled: false })).not.toBeNull()
    expect(closeBackHeld({ status: 'DELIVERED', from: 'DELIVERED', settled: false })).not.toBeNull()
  })
  it('a no: only of a refused order', () => {
    expect(refuseBackHeld('REFUSED')).toBeNull()
    expect(refuseBackHeld('SENT')).not.toBeNull()
  })
})
