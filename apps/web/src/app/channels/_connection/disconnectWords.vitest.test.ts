import { expect, it } from 'vitest'
import { listingsStop, radiusOf } from './disconnectWords'

/** The answer of the server as it is (`GET /api/accounts/:id/blast-radius`; its shape is held by `accounts-disconnect.vitest.test.ts` of the API). */
const answer = { success: true, accountId: 'a1', channel: 'AMAZON', isPrimary: true, counts: { listings: 1253, variantListings: 0, memberships: 2, orders: 310, policies: 1, campaigns: 0 }, total: 1566 }

it('🔴 1,004 live listings are never "no listing", in the window before a dangerous press', () => {
  expect(listingsStop(radiusOf(answer)!, 1004, 'Amazon')).toBe('1,004 listings stay online on Amazon, but get no new stock and prices. You can sell too much.')
  expect(listingsStop(radiusOf(answer)!, null, 'Amazon')).toContain('1,253 listings stay online')
})
it('an account with none on sale, and one without any, say so; an answer without numbers is "not known", never "none"', () => {
  expect(listingsStop(radiusOf(answer)!, 0, 'Amazon')).toBe('1,253 listings stand on this account in Nexus. None is on sale there now.')
  expect(listingsStop({ ...answer.counts, listings: 0 }, 0, 'Amazon')).toBe('No listing stands on this account.')
  expect([radiusOf(null), radiusOf({ ...answer.counts } as never), radiusOf({ counts: {} } as never)]).toEqual([null, null, null])
})
