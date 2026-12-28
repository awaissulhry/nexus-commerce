/** What eBay did not do of a yes or of a "Take back" stands beside "Done". Words as the server writes them (services/marketing/ebay-take-back.ts). */
import { expect, it } from 'vitest'
import { leftWords } from './leftOut'

it('🔴 the part that was left out is found, and nothing is made up', () => {
  expect(leftWords('enrolled 2/3 listing(s) (live). 1 not started: it still has its ended ad in this campaign')).toBe('1 not started: it still has its ended ad in this campaign')
  expect(leftWords('enrolled 1/3 listing(s) (live). 1 not started: it still has its ended ad in this campaign — see campaign for per-item blocks')).toBe('1 not started: it still has its ended ad in this campaign')
  expect(leftWords('2/2 rate(s) restored; 1 changed since and was not put back — discovery HALTED')).toBe('1 changed since and was not put back')
  expect([leftWords('rate restored to 12%'), leftWords('re-promoted'), leftWords(null), leftWords(undefined)]).toEqual([null, null, null, null])
})
