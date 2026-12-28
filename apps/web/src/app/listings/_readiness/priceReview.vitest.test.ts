import { expect, it } from 'vitest'
import type { PriceCheck } from '@/app/pricing/_lib/answers'
import { priceReview } from './priceReview'

const line = (over: Partial<PriceCheck>): PriceCheck => ({ listingId: 'a', sku: 'S-1', size: null, where: 'Amazon UK', currency: 'GBP', nowCents: 9000, nextCents: 3900, keepNow: 100, keepNext: 50, marginNow: 30, marginNext: 9, floorCents: 4000, ceilingCents: null, ok: true, ...over })
const limit = line({ limitsAsk: true, ask: '£39.00 is under your floor of €50.00, that is £40.00 today. Write it all the same?' })

it('a floor in other money says its own reason, not "less than 15 %"', () => {
  expect(priceReview([limit], 3900, 'GBP').warning).toBe('£39.00 is under your floor of €50.00, that is £40.00 today.')
  expect(priceReview([limit, line({})], 3900, 'GBP').warning).toBe('1 of them is under your floor or over your ceiling, worked out with the rate of today.')
  expect(priceReview([line({ ask: 'You keep £0.50 (9 %). Under 15 %. Send it?' })], 3900, 'GBP').warning).toBe('It leaves 9 %: less than 15 %.')
})
