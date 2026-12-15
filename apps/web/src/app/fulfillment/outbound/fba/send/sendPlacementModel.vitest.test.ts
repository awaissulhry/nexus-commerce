import { describe, expect, it } from 'vitest'

import type { FbaPlanCosts, FbaPlanDecision, FbaPlanView } from '@nexus/shared/fba-send'

import { askAgainAsk, askAgainHeld, autoDecision, autoPicked, autoStopped, limitLines, runStoppedPick, runStoppedTitle, stoppedNote } from './sendPlacementModel'

/** FBA v3 FW-31 — the send window's Placement step, with the numbers of board F53 (IT restock 12-15). */

const can = { edit: false, send: false, discard: false, choose: true, newOptions: false, retry: false, cancel: true }
const NOW = Date.parse('2026-12-14T11:00:00Z')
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
  it('live while the plan waits for a pick; options that still stand are asked about once', () => {
    const ended = { ...can, choose: false, newOptions: true, askAgain: true }
    expect(askAgainHeld({ status: 'WAITING_FOR_CHOICE', can: ended })).toBeNull()
    expect(askAgainHeld({ status: 'WAITING_FOR_CHOICE', can: { ...can, askAgain: true } })).toBeNull()
    expect(askAgainHeld({ status: 'PLACING', can })).toBe('There are no placement options to ask again for')
    expect(askAgainAsk({ can: ended, options }, when)).toBeNull()
    expect(askAgainAsk({ can: { ...can, askAgain: true }, options }, when)!.subtitle).toBe('The 2 options you see now go away (they stand until 15 Dec 07:56).')
  })
})

describe('Auto within limits picked (F53 third state)', () => {
  const base = { status: 'CONFIRMING', confirmedBy: 'auto:dec1', confirmedAt: '2026-12-14T01:12:00Z', options, choice: { placementOptionId: 'a' } as FbaPlanView['choice'], costs } as const

  it('names the option, the time, the € and the fee', () => {
    expect(autoPicked(base, { now: NOW, timeZone: 'Europe/Rome' })).toEqual({
      title: 'Option A picked by Nexus at 02:12 · €231.40, no fee',
      text: 'Auto within limits picked it: every limit held. Amazon is confirming it now.',
    })
  })

  it('a person\'s pick, or another step, says nothing', () => {
    expect(autoPicked({ ...base, confirmedBy: 'user-1' }, { now: NOW })).toBeNull()
    expect(autoPicked({ ...base, status: 'WAITING_FOR_CHOICE' }, { now: NOW })).toBeNull()
  })
})

describe('what the run decided (F53 second state, FB-21 plan.decision)', () => {
  const check = (code: string, pass: boolean | null, value: number | null, limit: number | null, words: string) => ({ code, pass, value, limit, words })
  const decision = (over: Partial<FbaPlanDecision> = {}): FbaPlanDecision => ({
    id: 'd1', level: 'AUTO', verdict: 'STOP', decidedAt: '2026-12-14T10:12:00Z', decidedBy: 'AUTO', decidedByName: null,
    checks: [
      check('EUR_PER_SEND', true, 23140, 25000, '€231.40 within €250.00 a send'), check('UNITS_PER_SKU', true, 96, 120, 'largest SKU 96 u within 120 a SKU'),
      check('AMAZON_FEE', false, 960, 0, 'Amazon fee €9.60 above €0 stops (fixed)'), check('CAPACITY', null, null, null, 'Capacity left this month not known yet'),
    ], ...over,
  })
  const fee = (id: string, placementFees: number) => ({ placementOptionId: id, shipments: 1, placementFees, placementDiscounts: 0, carrierCheapest: 200, total: 200 + placementFees, perUnit: 1, ownCarrierShipments: 0, expiresAt: null, cheapest: false, fewestShipments: false })
  const plan = (d: FbaPlanDecision | null, fees = [9.6, 38.4], over: Record<string, unknown> = {}) => ({
    status: 'WAITING_FOR_CHOICE', confirmedBy: null, options, can, shipments: [], decision: d, costs: { ...costs, options: [fee('a', fees[0]), fee('b', fees[1])] }, ...over,
  }) as unknown as FbaPlanView

  it('every option has a fee: the board\'s words, the time on the rail, the limits with their numbers', () => {
    expect(autoStopped(plan(decision()))!.title).toBe('Stopped for a person: every option Amazon gave has a fee')
    expect(stoppedNote(plan(decision()), NOW, 'Europe/Rome')).toBe('stopped 11:12 by the run')
    expect(stoppedNote(plan(decision()), NOW + 86_400_000)).toBe('stopped 14 Dec 11:12 by the run')
    expect(limitLines(decision()).map((l) => [l.label, l.value, l.state])).toEqual([
      ['€ per send', '€231.40 of €250', 'held'], ['Units a SKU', '96 u of 120 u', 'held'],
      ['Fee €0', 'Amazon fee €9.60 above €0 stops (fixed)', 'stopped'], ['Capacity', 'Capacity left this month not known yet', 'unknown'],
    ])
  })
  it('one option without a fee, or another limit: the limit in the server\'s words', () => {
    expect(autoStopped(plan(decision(), [0, 38.4]))!.title).toBe('Stopped for a person: Amazon fee €9.60 above €0 stops (fixed)')
    const open = decision({ verdict: 'NEEDS_PERSON', checks: [check('CAPACITY', null, null, null, 'Capacity left this month not known yet')] })
    expect(autoStopped(plan(open))).toEqual({ title: 'Stopped for a person: Capacity left this month not known yet', text: 'Pick an option to send it yourself.' })
  })
  it('FB-23: a person stopped the run: who and when; no name = "A person"', () => {
    const runStopped = { at: '2026-12-14T10:12:00Z', byName: 'Anna Rossi' }
    expect(runStoppedPick({ status: 'WAITING_FOR_CHOICE', runStopped }, NOW)).toEqual({
      title: 'Anna Rossi stopped the run for this plan · 11:12', text: 'Nothing is booked, and the run does not take this plan again. Pick an option to send it yourself.',
    })
    expect(runStoppedTitle({ runStopped: { ...runStopped, byName: null } }, NOW + 86_400_000)).toBe('A person stopped the run for this plan · 14 Dec 11:12')
    expect([runStoppedPick({ status: 'FAILED', runStopped }, NOW), runStoppedPick({ status: 'WAITING_FOR_CHOICE' }, NOW)]).toEqual([null, null])
  })
  it('says nothing for a person\'s booking, another level, older options, a later step or no decision', () => {
    for (const d of [null, decision({ decidedBy: 'PERSON' }), decision({ level: 'PROPOSE' }), decision({ checks: [] }), decision({ decidedAt: '2026-12-14T01:12:00Z' })]) {
      expect([autoDecision(plan(d)), autoStopped(plan(d)), stoppedNote(plan(d), NOW)]).toEqual([null, null, null])
    }
    expect(autoDecision(plan(decision(), undefined, { status: 'READY_TO_SHIP' }))).toBeNull()
    // Auto is confirming: every limit it held is shown, nothing stopped.
    const passed = plan(decision({ verdict: 'PASS' }), undefined, { status: 'CONFIRMING', confirmedBy: 'auto:d1' })
    expect([autoDecision(passed)?.id, autoStopped(passed)]).toEqual(['d1', null])
  })
})
