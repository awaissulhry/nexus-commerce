import { describe, expect, it } from 'vitest'
import { bodyOf, canHow, deadWords, evenParts, ideasOf, missingOf, modesOf, onceHeld, restWords, SYSTEM, type PoolForm } from './pools'

const form = (x: Partial<PoolForm> = {}): PoolForm => ({ name: 'Two', day: '40', how: 'earn', mode: 'WATCH', rest: 60, most: '20', least: '1', parts: {}, ids: ['a', 'b'], ...x })
const amazon = (id: string, currency = 'EUR') => ({ id, channel: 'AMAZON', currency, budgetCents: 1_000 }), ebay = { id: 'e', channel: 'EBAY', currency: 'EUR', budgetCents: 800 }
describe('shared money', () => {
  it('two systems: Amazon alone may run by itself, two shops only by hand', () => {
    expect([SYSTEM(form(), [amazon('a')]), SYSTEM(form(), [amazon('a'), ebay]), SYSTEM(form({ how: 'sell' }), [amazon('a')])]).toEqual(['amazon', 'across', 'across'])
    expect(modesOf('across')).toEqual(['OFF', 'WATCH', 'HAND']); expect(canHow('stock', [ebay])).toMatch(/Amazon/); expect(canHow('stock', [amazon('a')])).toBeNull()
    expect(missingOf(form({ mode: 'AUTO' }), [amazon('a'), ebay])).toEqual([expect.stringMatching(/over two shops/)])
  })
  it('says what is missing, in the order of the page', () => {
    expect(missingOf(form(), [amazon('a'), amazon('b')])).toEqual([]); expect(missingOf(form({ name: ' ', day: '' }), [])).toEqual(['a name', 'two campaigns', 'an amount a day'])
    expect(missingOf(form(), [amazon('a'), amazon('b', 'GBP')])).toEqual(['campaigns with one kind of money']); expect(missingOf(form({ how: 'fixed', parts: { a: 50, b: 20 } }), [amazon('a'), amazon('b')])).toEqual(['parts that make 100% (now 70%)'])
    expect(evenParts(['a', 'b', 'c'])).toEqual({ a: 34, b: 33, c: 33 })
  })
  it('a lowest of its own that was stored stays until a new one is typed for all', () => {
    const stored = new Map([['a', { leastCents: 300, mostCents: 9_000 }]]), f = form({ least: '2' })
    expect(bodyOf(f, [amazon('a'), amazon('b')], 'a:1', stored, false).campaigns).toEqual([{ id: 'a', channel: 'AMAZON', sharePct: 0, leastCents: 300, mostCents: 9_000 }, { id: 'b', channel: 'AMAZON', sharePct: 0, leastCents: 200, mostCents: null }])
    expect(bodyOf(f, [amazon('a')], null, stored, true)).toMatchObject({ dayCents: 4_000, mostPct: 20, campaigns: [{ leastCents: 200 }] })
  })
  it('"once" works only where it really moves money', () => {
    const l = { dead: null, parts: [] }
    expect([onceHeld({ mode: 'AUTO' }, l, null), onceHeld({ mode: 'HAND' }, l, null)]).toEqual([null, null]); expect(onceHeld({ mode: 'WATCH' }, l, null)).toMatch(/only writes a note/); expect(onceHeld({ mode: 'AUTO' }, { dead: 'nothing', parts: [] }, null)).toBe('It would move nothing'); expect(deadWords(l)).toBeNull()
    expect([restWords(45), restWords(180), restWords(1440), restWords(90)]).toEqual(['45 minutes', '3 hours', '1 day', '1 h 30 min'])
  })
  it('an idea: same product and market, one runs out and earns, another hardly uses its money', () => {
    const c = (id: string, x: object = {}) => ({ id, name: id, productId: 'p', product: 'Lumen', market: 'IT', marketName: 'Italy', currency: 'EUR', budgetCents: 1_000, usedPct: 90, empty: false, earns: true, can: true, ...x })
    const all = [c('a', { empty: true, usedPct: 100 }), c('b', { usedPct: 20 }), c('c'), c('x', { productId: 'q', empty: true })]
    expect(ideasOf(all, new Set())).toMatchObject([{ name: 'Lumen Italy, 3 campaigns', empty: 'a', idle: 'b', idlePct: 20, ids: ['a', 'b', 'c'], dayCents: 3_000 }])
    expect(ideasOf(all, new Set(['b', 'c']))).toEqual([]); expect(ideasOf(all.map((x) => ({ ...x, earns: false })), new Set())).toEqual([])
  })
})
