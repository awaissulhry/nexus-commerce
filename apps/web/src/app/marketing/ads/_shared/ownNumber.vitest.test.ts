import { expect, it } from 'vitest'
import { limitsFrom } from './leaves'
import { goalsClosed, isTicked, isWithoutTax, losingWords, ownStop, tickOf } from './ownNumber'

const f = (o: object = {}) => ({ market: 'IT', acos: '33', sure: '', ...o }), stop = (o: object, was?: string) => ownStop(f(o), [5, 100], was)?.words ?? null
it('only the number with the tax is there: no goal can be counted', () => { expect(isWithoutTax(limitsFrom(52, undefined))).toBe(true); expect(isWithoutTax(limitsFrom(52, { withTax: 52, withoutTax: 42, held: 'off' }))).toBe(false); expect(isWithoutTax(null)).toBe(false) })
it('the goals are closed with the reason: no tax on record, nothing left, or less than the page can save', () => {
  const at = (withoutTax: number) => limitsFrom(20, { withTax: 20, withoutTax, held: 'off' }); expect([goalsClosed(limitsFrom(52, undefined)), goalsClosed(at(0)), goalsClosed(at(3.4), { least: 5 }), goalsClosed(at(3.4)), goalsClosed(at(5), { least: 5 }), goalsClosed(null), goalsClosed(limitsFrom(52, undefined), { markets: 2 })]).toEqual(['The tax of this market is not known, so Nexus cannot say what an ad may cost', 'A sale leaves nothing for ads here, so there is no goal to pick', 'A sale leaves only 3.4% for ads here, and the lowest goal is 5%', null, null, null, 'The tax of one of these markets is not known, so Nexus cannot say what an ad may cost'])
})
it('it names who loses money, with the amounts; many are counted', () => {
  const l = (id: string, taxCents = 18_033) => ({ id, soldCents: 100_000, costsCents: 120_000, taxCents }), say = (...x: Parameters<typeof losingWords>[0]) => losingWords(x, (id) => ({ IT: 'Italy' })[id] ?? id, (c) => `€${Math.round(c / 100)}`)
  expect(say(l('IT'))).toEqual(['Italy loses money: €1200 of costs and €180 of tax, on sales of €1000.']); expect(say(l('IT', 0))[0]).toBe('Italy loses money: €1200 of costs, on sales of €1000.'); expect(say(l('a'), l('b'), l('c'), l('d'))[2]).toBe('2 more lose money too.'); expect(say(l('a'), l('b'), l('c'))[2]).toBe('1 more loses money too.'); expect(say()).toEqual([])
  expect(say({ id: 'IT' })).toEqual(['Italy loses money.']); expect(say({ id: 'IT', costsCents: 120_000, taxCents: 18_033 })).toEqual(['Italy loses money.'])
})
it('it needs a number, inside its limits, and the tick', () => { expect([stop({ acos: '' }), stop({ acos: 'x' }), stop({ acos: '4' }), stop({ acos: '101' }), stop({}), stop({ sure: tickOf(f()) })]).toEqual(['Type a number of your own', 'Your own number is from 5 to 100', 'Your own number is from 5 to 100', 'Your own number is from 5 to 100', 'Tick the box first', null]) })
it('🔴 a tick counts for that number in that market: another number or another market asks again', () => { const sure = tickOf(f()); expect([isTicked(f({ sure })), isTicked(f({ sure, acos: '34' })), isTicked(f({ sure, market: 'DE' })), isTicked(f({ sure: '', acos: '' }))]).toEqual([true, false, false, false]) })
it('the number that a goal holds already stays without a tick; an empty one does not', () => { expect([stop({}, '33'), stop({ acos: '40' }, '33'), stop({ acos: '' }, '33')]).toEqual([null, 'Tick the box first', 'Type a number of your own']) })
