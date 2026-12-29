import { expect, it } from 'vitest'
import { ALL_PRIORITY_FEES, ebayMarketStoppedWords, ebayStoppedWords, monthSpent, roseWords } from './ads-ebay-stop'

it('the reason of the month limit in words, and only that reason', () => {
  expect(['spend ceiling breached for EBAY_DE', 'spend ceiling breached for EBAY_GB (£1,012.40 ≥ £1,000.00)', 'spend ceiling breached', 'Stopped with Stop all', null].map(monthSpent)).toEqual(['the money of the month for eBay Germany is used up', 'the money of the month for eBay United Kingdom is used up', 'the money of the month is used up', null, null])
})
it('a limit that is reached because Nexus counts more fees than before says so, and no other one', () => {
  const both = [`spend ceiling breached for EBAY_DE: ${ALL_PRIORITY_FEES}`, `spend ceiling breached for EBAY_DE (€30.00 ≥ €25.00): ${ALL_PRIORITY_FEES}`]
  for (const reason of both) { expect(monthSpent(reason)).toBe('the money of the month for eBay Germany is used up. Nexus now counts all fees of Priority, so the sum rose'); expect(roseWords(reason)).toBe(' Nexus now counts all fees of Priority, so the sum rose.') }
  expect(['spend ceiling breached for EBAY_DE', 'Stopped with Stop all', null].map(roseWords)).toEqual(['', '', ''])
})
it('each stop says why, and where it starts again', () => {
  expect(ebayStoppedWords('spend ceiling breached for EBAY_IT')).toBe('eBay ads automation stopped itself: the money of the month for eBay Italy is used up. Raise its limit in the eBay rules, then start it there')
  expect(ebayStoppedWords('Stopped with Stop all')).toContain('Start it again in the Control room first')
  expect(ebayStoppedWords('eBay stopped in the Control room')).toBe('eBay ads automation was stopped in the Control room. Start it again there first')
  for (const none of ['no reason recorded', 'operator halt', '', null, undefined]) expect(ebayStoppedWords(none)).toContain('nobody wrote down why')
  expect(ebayStoppedWords('Fair in town')).toContain('The reason: “Fair in town”'); expect(ebayStoppedWords('x_1=2', () => '')).toContain('no plain words')
  expect(ebayMarketStoppedWords('EBAY_ES')).toBe('All ads of eBay Spain are stopped by the switch of this market')
})
