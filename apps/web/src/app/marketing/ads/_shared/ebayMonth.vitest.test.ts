import { expect, it } from 'vitest'
import { monthSpent } from '@nexus/shared/ads-ebay-stop'
import { newInMonth, spentMarkets, stillStopped } from './ebayMonth'

const of = (marketplace: string, mtdCents: number, capCents: number) => ({ marketplace, mtdCents, capCents })
it('names the markets that are at or over their limit, and only those', () => {
  expect(spentMarkets([of('EBAY_IT', 1200, 1000), of('EBAY_DE', 1000, 1000), of('EBAY_FR', 999, 1000), of('EBAY_ES', 5, 0)])).toBe('Italy and Germany')
  expect(spentMarkets([{ marketplace: 'EBAY_FR', pct: 100 }, { marketplace: 'EBAY_ES', pct: 99.9 }])).toBe('France') // who may not see costs
  for (const none of [[], null, undefined, [of('EBAY_GB', 1, 2)]]) expect(spentMarkets(none)).toBeNull()
})
it('the reason of the server in words, and only that reason', () => {
  expect(['spend ceiling breached for EBAY_DE', 'spend ceiling breached for EBAY_IT (€1,012.40 ≥ €1,000.00)', 'spend ceiling breached', 'Stopped with Stop all', null].map(monthSpent)).toEqual(['the money of the month for eBay Germany is used up', 'the money of the month for eBay Italy is used up', 'the money of the month is used up', null, null])
})
it('says why the sum of the month is higher than it was: each market with its own money, and nothing when nothing is new', () => {
  const money = (m: string) => (m === 'EBAY_GB' ? 'GBP' : 'EUR')
  expect(newInMonth([{ marketplace: 'EBAY_IT', newCents: 1200 }, { marketplace: 'EBAY_DE', newCents: 0 }, { marketplace: 'EBAY_GB', newCents: 305 }], money)).toBe('Nexus now counts all fees of Priority. Not in the sum before: €12 in Italy and £3.05 in United Kingdom.')
  for (const none of [[], null, undefined, [of('EBAY_IT', 5, 9)], [{ marketplace: 'EBAY_IT', pct: 90 }]]) expect(newInMonth(none, money)).toBeNull()
  expect(stillStopped({ halted: true, haltReason: 'spend ceiling breached for EBAY_IT: all fees of Priority count now' })).toBe('It stopped itself again at once: the money of the month for eBay Italy is used up. Nexus now counts all fees of Priority, so the sum rose. Raise its limit in the eBay rules, then start it there')
})
it('an answer that says "stopped" is never "started"', () => {
  expect(stillStopped({ halted: true, haltReason: 'spend ceiling breached for EBAY_GB' })).toBe('It stopped itself again at once: the money of the month for eBay United Kingdom is used up. Raise its limit in the eBay rules, then start it there')
  expect(stillStopped({ halted: true, haltReason: null })).toBe('It is still stopped. Read the page again')
  for (const runs of [{ halted: false }, {}, null, undefined]) expect(stillStopped(runs)).toBeNull()
})
