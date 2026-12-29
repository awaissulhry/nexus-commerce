import { expect, it } from 'vitest'
import { monthSpent } from '@nexus/shared/ads-ebay-stop'
import { heldMarkets, heldOf, heldSays, heldShort, heldTitle, heldToo, newInMonth, stillStopped } from './ebayMonth'

const of = (marketplace: string, mtdCents: number, capCents: number) => ({ marketplace, mtdCents, capCents })
it('names the markets that their limit holds now, as the server says it, and only those', () => {
  // Under the limit again by a few cents it still holds; over it, and not looked at yet, it does not hold yet.
  expect(heldMarkets([{ ...of('EBAY_IT', 990, 1000), halted: true }, { ...of('EBAY_DE', 1000, 1000), halted: false }, { ...of('EBAY_GB', 2000, 1000), halted: true }])).toBe('Italy and United Kingdom')
  // An answer of the version before does not say it.
  expect(heldMarkets([of('EBAY_IT', 1200, 1000), of('EBAY_DE', 1000, 1000), of('EBAY_FR', 999, 1000), of('EBAY_ES', 5, 0)])).toBe('Italy and Germany')
  expect(heldMarkets([{ marketplace: 'EBAY_FR', pct: 100 }, { marketplace: 'EBAY_ES', pct: 99.9 }])).toBe('France') // who may not see costs
  for (const none of [[], null, undefined, [of('EBAY_GB', 1, 2)]]) { expect(heldMarkets(none)).toBeNull(); expect(heldOf(none)).toEqual([]) }
})
it('the words of a page: what stands still, what goes on, and when it starts again', () => {
  const at = new Date('2031-12-28T10:00:00Z')
  expect([heldTitle('Italy', 1), heldSays(1, false, at)]).toEqual(['eBay Italy is stopped by its month limit', 'Nexus changes nothing there, and you cannot either. The ads go on, and a market under its limit goes on too. It starts again by itself on 1 January, or when you raise the limit.'])
  expect([heldTitle('Italy and Germany', 2), heldSays(2, false, at)]).toEqual(['eBay Italy and Germany are stopped by their month limits', 'Nexus changes nothing there, and you cannot either. The ads go on, and a market under its limit goes on too. They start again by themselves on 1 January, or when you raise the limit.'])
  expect([[], ['Italy'], ['Italy', 'Germany', 'United Kingdom']].map(heldShort)).toEqual([null, 'Italy stopped', '3 markets stopped'])
  expect([heldToo('Italy', 1), heldToo('Italy and Germany', 2)]).toEqual(['Italy waits: it reached its month limit', 'Italy and Germany wait: they reached their month limits'])
  // A person has stopped all of eBay too: nothing "goes on" there, and the 1st alone starts nothing.
  expect([heldSays(1, true, at), heldSays(2, true, at)]).toEqual(['The ads go on. eBay is stopped by a person too: after you start it again, this market still waits until 1 January, or until you raise the limit.', 'The ads go on. eBay is stopped by a person too: after you start it again, these markets still wait until 1 January, or until you raise the limit.'])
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
