import { describe, expect, it } from 'vitest'
import { EVENT_CATALOGUE } from '@nexus/factory-domain/events/catalogue'
import { HOME_LIVE_TYPES, homeReadsAgainOn } from './live'

/**
 * owr-s5-2 step 1 (plan.md § 1 "Floor": live Do this first · Will be late) — the phone's basket home reads its lists again on a team
 * leader's signal, and on nothing else of the stream (written, run at the end: the Owner's rule).
 */
describe('owr-s5-2 — the basket home reads again on Do this first and Will be late', () => {
  it('reads again on these signals only', () => {
    expect(homeReadsAgainOn('production.basket_flag_changed')).toBe(true)
    expect(homeReadsAgainOn('production.basket_late_told')).toBe(true)
    // owr-s5-ov-c4-web (pin moved; C41): the quality inspector's send back is read again on too (the team leader is told).
    expect(homeReadsAgainOn('production.basket_sent_back')).toBe(true)
    // A new design of baskets already printed: the phone shows it, and says so.
    expect(homeReadsAgainOn('production.design_on_floor_changed')).toBe(true)
    // S5 N25 (pin moved): and when a basket was given to this person or taken back ("Given to you" stands first).
    expect(homeReadsAgainOn('dispatch.assignment_changed')).toBe(true)
    for (const type of ['production.scan_recorded', 'help_call.raised', 'production.basket', '']) expect(homeReadsAgainOn(type), type).toBe(false)
  })

  it('each type is a declared event the floor receives (floor.work), so the phone is told at all', () => {
    for (const type of HOME_LIVE_TYPES) {
      const definition = EVENT_CATALOGUE.get(type, 1)
      expect(definition.live?.floor, type).toBe('floor.work')
    }
  })
})
