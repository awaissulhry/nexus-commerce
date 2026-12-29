import { expect, it } from 'vitest'
import { marketStops } from './marketWords'

const look = { market: 'DE', name: 'Amazon Germany', on: true, live: 2, openOrders: 1, openReturns: 0, held: null, offSince: null, readsSince: null }

it('🔴 off: a market where buyers can still buy warns first, with the number', () => {
  const words = marketStops(look)
  expect(words.warning).toMatchObject({ title: 'Buyers can still buy there', text: expect.stringContaining('2 listings stay on sale on Amazon Germany. You will not see their orders here.') })
  expect(Object.fromEntries(words.lines)['Open now']).toBe('1 open order stays in Nexus, but news of it does not come any more.')
  expect(marketStops({ ...look, live: 0, openOrders: 0 })).toMatchObject({ warning: null, lines: expect.arrayContaining([['Open now', 'Nothing.']]) })
})
it('🔴 on: says since when the orders are read too, and which ones a person has to look for', () => {
  const between = (offSince: string | null, readsSince: string) => marketStops({ ...look, on: false, offSince, readsSince }).lines[1][1]
  expect(between('2026-12-12T10:00:00.000Z', '2026-12-12T10:00:00.000Z')).toBe('Orders since 12 Dec 2026 are read too, with the next reading.')
  expect(between('2026-10-03T10:00:00.000Z', '2026-11-25T10:00:00.000Z')).toBe('Orders since 25 Nov 2026 are read too, with the next reading. It is off since 3 Oct 2026: look for the older ones in Seller Central.')
  expect(between(null, '2026-11-25T10:00:00.000Z')).toContain('does not know since when')
})
