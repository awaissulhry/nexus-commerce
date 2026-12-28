import { expect, it } from 'vitest'
import { automationsMoved } from './moved'

it('the list and its views lead to the page that has them now; one rule and the cost limits stay', () => {
  expect(automationsMoved({})).toEqual({ to: '/marketing/ads/rules-automation/control-room', asked: {} }); expect(automationsMoved({ view: 'ledger', market: 'IT' })).toEqual({ to: '/marketing/ads/changelog', asked: { market: 'IT' } }); expect(automationsMoved({ view: 'queue' })!.to).toBe('/marketing/ads/suggestions')
  expect(automationsMoved({ rule: 'r1' })).toBeNull(); expect(automationsMoved({ view: 'limits' })).toBeNull(); expect(automationsMoved({ rule: 'r1', view: 'ledger' })).toBeNull()
})
