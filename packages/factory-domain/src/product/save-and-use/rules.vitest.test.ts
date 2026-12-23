import { describe, expect, it } from 'vitest'
import { mayTick, STAY_WHYS, versionOn, whyStays, withPartners, type OrderFacts } from './rules'

const order = (over: Partial<OrderFacts> = {}): OrderFacts => ({ over: false, shipped: false, printedRoute: false, routeGone: false, saidYes: false, tick: null, ...over })

describe('who takes a new version', () => {
  it('every order that waits, unless a fact keeps it; no tick changes a fact', () => {
    expect(whyStays(order())).toBeNull()
    expect(whyStays(order({ over: true, shipped: true, tick: true }))).toBe('OVER')
    expect(whyStays(order({ shipped: true, tick: true }))).toBe('SHIPPED')
    expect(whyStays(order({ printedRoute: true, tick: true }))).toBe('PRINTED_ROUTE')
    expect(whyStays(order({ routeGone: true, tick: true }))).toBe('ROUTE_GONE')
    expect(STAY_WHYS.filter(mayTick)).toEqual(['YES', 'LEFT'])
    expect(mayTick(null)).toBe(true)
  })

  it('the customer’s yes keeps it, until a person ticks it; a tick taken off keeps any', () => {
    expect(whyStays(order({ saidYes: true }))).toBe('YES')
    expect(whyStays(order({ saidYes: true, tick: true }))).toBeNull()
    expect(whyStays(order({ saidYes: true, tick: false }))).toBe('YES')
    expect(whyStays(order({ tick: false }))).toBe('LEFT')
  })

  it('orders in one prepared work order stay together, also over another one', () => {
    const stays = withPartners(new Map([['a', 'YES' as const]]), [['c', 'd'], ['b', 'c'], ['a', 'b'], ['x', 'y']])
    expect([...stays]).toEqual(expect.arrayContaining([['a', 'YES'], ['b', 'TOGETHER'], ['c', 'TOGETHER'], ['d', 'TOGETHER']]))
    expect(stays.has('x')).toBe(false)
  })

  it('the version on the day of the yes', () => {
    const day = (n: number) => new Date(Date.UTC(2026, 0, n))
    const versions = [{ revision: 1, usedFrom: day(1) }, { revision: 2, usedFrom: day(10) }, { revision: 3, usedFrom: null }]
    expect(versionOn(versions, day(5))?.revision).toBe(1)
    expect(versionOn(versions, day(10))?.revision).toBe(2)
    expect(versionOn(versions, new Date(0))).toBeNull()
  })
})
