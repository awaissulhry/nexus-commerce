import { describe, expect, it } from 'vitest'

import type { FbaPlanCosts, FbaPlanView } from '@nexus/shared/fba-send'

import { askAgainHeld, autoPicked } from './sendPlacementModel'

/** FBA v3 FW-31 — the send window's Placement step, with the numbers of board F53 (IT restock 12-15). */

const can = { edit: false, send: false, discard: false, choose: true, newOptions: false, retry: false, cancel: true }
const when = () => '15 Dec 07:56'
const options = {
  readAt: '2026-12-14T09:42:00Z', expiresAt: '2026-12-15T06:56:00Z',
  placements: [
    { placementOptionId: 'a', status: 'OFFERED', expiresAt: null, fees: [], discounts: [], shipments: [] },
    { placementOptionId: 'b', status: 'OFFERED', expiresAt: null, fees: [], discounts: [], shipments: [] },
  ],
}
const costs: FbaPlanCosts = {
  currency: 'EUR', mixedCurrency: false, basis: 'CHOICE', packing: null, placementFees: 0, placementDiscounts: 0, carrier: 231.4, total: 231.4,
  units: 217, perUnit: 1.07, ownCarrier: false, options: [],
}

describe('Ask Amazon again (F53 footer)', () => {
  it('live once the options ended; while they stand it is held with why', () => {
    expect(askAgainHeld({ status: 'WAITING_FOR_CHOICE', can: { ...can, choose: false, newOptions: true }, options }, when)).toBeNull()
    expect(askAgainHeld({ status: 'WAITING_FOR_CHOICE', can, options }, when)).toBe('Coming later: new options while these stand (they end 15 Dec 07:56)')
    expect(askAgainHeld({ status: 'PLACING', can, options: null }, when)).toBe('There are no placement options to ask again for')
  })
})

describe('Auto within limits picked (F53 third state)', () => {
  const base = { status: 'CONFIRMING', confirmedBy: 'auto:dec1', confirmedAt: '2026-12-14T01:12:00Z', options, choice: { placementOptionId: 'a' } as FbaPlanView['choice'], costs } as const

  it('names the option, the time, the € and the fee', () => {
    expect(autoPicked(base, { timeZone: 'Europe/Rome' })).toEqual({
      title: 'Option A picked by Nexus at 02:12 · €231.40, no fee',
      text: 'Auto within limits picked it: every limit held. Amazon is confirming it now.',
    })
  })

  it('a person\'s pick, or another step, says nothing', () => {
    expect(autoPicked({ ...base, confirmedBy: 'user-1' })).toBeNull()
    expect(autoPicked({ ...base, status: 'WAITING_FOR_CHOICE' })).toBeNull()
  })
})
