import { expect, it } from 'vitest'
import { marketStops } from './marketWords'

const look = { market: 'DE', name: 'Amazon Germany', on: true, live: 2, openOrders: 1, openReturns: 0, held: null, offSince: null }

it('🔴 off: a market where buyers can still buy warns first, with the number', () => {
  const words = marketStops(look)
  expect(words.warning).toMatchObject({ title: 'Buyers can still buy there', text: expect.stringContaining('2 listings stay on sale on Amazon Germany. You will not see their orders here.') })
  expect(Object.fromEntries(words.lines)['Open now']).toBe('1 open order stays in Nexus, but news of it does not come any more.')
  expect(marketStops({ ...look, live: 0, openOrders: 0 })).toMatchObject({ warning: null, lines: expect.arrayContaining([['Open now', 'Nothing.']]) })
})
it('on: says that orders of the time between can be missing', () => {
  const words = marketStops({ ...look, on: false, offSince: '2026-12-12T10:00:00.000Z' })
  expect(words.lines[1][1]).toContain('It is off since 12 Dec')
})
