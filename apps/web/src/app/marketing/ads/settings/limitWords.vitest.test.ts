/** Ads settings › Limits in words. Every name and number is made up. */
import { describe, expect, it } from 'vitest'
import type { AdsLimitRow, AdsOlderLook, AdsOlderMove } from '@nexus/shared/ads-settings'
import { bidOf, gateWord, inOrder, lifts, lineSays, moveLine, olderOf, plainLines, raiseName, shownOf, stillHolds, tabOf, takenOver, takeOverSays, tooFast, whereWrong } from './limitWords'
import { EDITABLE } from '../rules-automation/control-room/strategy/strategyWords'

const row = (over: Partial<AdsLimitRow> = {}): AdsLimitRow => ({ id: 'IT', market: 'IT', currency: 'EUR', level: 'MARKET', scopeId: 'IT', name: 'IT', imageUrl: null, version: 1, updatedAt: null, updatedBy: null, stage: null, targetAcosPct: { value: 28, from: null }, minBidCents: { value: 5, from: null }, maxBidCents: { value: 150, from: null }, maxChangePct: null, older: null, month: null, gone: null, ...over })
describe('the numbers of a line', () => {
  it('its own, or from the line over it, or none', () => {
    expect([shownOf(row(), 'target'), shownOf(row({ maxBidCents: { value: 150, from: 'IT' } }), 'hi'), shownOf(row(), 'step')]).toEqual([{ words: '28%', under: null, own: true }, { words: '€1.50', under: 'from Italy', own: false }, { words: 'Not set', under: null, own: false }])
  })
  it('two highest bids: the lower one holds and is the one that is shown', () => {
    expect([bidOf(row({ older: { maxBidCents: 120 } }), 'hi'), bidOf(row({ older: { maxBidCents: 200 } }), 'hi'), shownOf(row({ older: { maxBidCents: 120 } }), 'hi').under]).toEqual([{ value: 120, from: null, old: true }, { value: 150, from: null, old: false }, 'from the old limits'])
  })
  it('money a person may not see is hidden, not "not set"', () => { const { maxBidCents: _, ...hidden } = row(); expect(shownOf(hidden as AdsLimitRow, 'hi').words).toBe('Hidden') })
})
describe('the table', () => {
  it('each market first, then its categories and products', () => {
    const rows = [row({ id: 'p', level: 'PRODUCT' }), row({ id: 'DE', market: 'DE' }), row(), row({ id: 'c', level: 'CATEGORY' })]
    expect(inOrder({ markets: [{ code: 'IT', currency: 'EUR', write: true }, { code: 'DE', currency: 'EUR', write: true }], rows }).map((r) => r.id)).toEqual(['IT', 'c', 'p', 'DE'])
    expect([lineSays(row({ level: 'PRODUCT' })), lineSays(row({ gone: 'x' }))]).toEqual(['Product, only in Italy', 'It is gone: these numbers hold nothing'])
  })
  it('money that goes faster than the days', () => { expect([tooFast(50, 100, 10, 30), tooFast(35, 100, 10, 30), tooFast(5, 0, 1, 30)]).toEqual([true, false, false]) })
  it('the words of the server in short', () => { expect([gateWord('spend_ceiling'), gateWord('new_one'), raiseName({ grain: 'PORTFOLIO', label: 'the Lamps portfolio', scopeId: 'x' }), raiseName({ grain: 'MARKET', label: 'the IT market', scopeId: 'IT' })]).toEqual(['Budgets up in a day', 'A limit', 'Lamps', 'Italy']) })
})

it('🔴 a number that is not right is named, with the part of the window where it stands: for every field', () => {
  expect([whereWrong('maxBidCents'), whereWrong('harvest'), whereWrong('stop'), tabOf('reviewEveryDays'), tabOf('claudeAutonomy')]).toEqual(['“Highest bid” in Money and bids is not right', '“Make a search a keyword” in Harvest and block is not right', '“Bid while stopped” in Stops is not right', 'stop', 'claude'])
  expect(EDITABLE.filter((f) => whereWrong(f) === 'One number is not right')).toEqual([])
})
describe('the older limit of a market, taken over', () => {
  const same: AdsOlderLook['plain'] = [{ side: 'min', fromCents: 30, toCents: 30, up: false }, { side: 'max', fromCents: 90, toCents: 90, up: false }], low: AdsOlderMove = { campaignId: 'c1', campaign: 'Lamp low', side: 'min', fromCents: 5, toCents: 30, up: true, by: 'campaign', name: null }, folder: AdsOlderMove = { campaignId: 'c2', campaign: 'Lamp wide', side: 'max', fromCents: 150, toCents: 90, up: false, by: 'portfolio', name: 'Lamps' }
  const look = (over: Partial<AdsOlderLook> = {}): AdsOlderLook => ({ plain: same, moves: [], total: 0, up: 0, ...over })
  it('writes the stricter one of each side, which is the one that holds', () => {
    expect([takenOver({ min: null, max: null }, { min: 30, max: 90 }), takenOver({ min: 10, max: 200 }, { min: 30, max: 90 }), takenOver({ min: 40, max: 80 }, { min: 30, max: 90 }), takenOver({ min: 5, max: null }, { min: null, max: 90 })]).toEqual([{ min: 30, max: 90 }, { min: 30, max: 90 }, { min: 40, max: 80 }, { min: 5, max: 90 }])
    expect([olderOf(row()), olderOf(row({ older: { minBidCents: null, maxBidCents: null } })), olderOf(row({ older: { minBidCents: null, maxBidCents: 90 } }))]).toEqual([null, null, { min: null, max: 90 }])
  })
  it('🔴 "nothing changes for your ads" only when it is true; else how many, and that bids can go higher', () => {
    expect(takeOverSays(look())).toMatch(/nothing changes for your ads/)
    const two = takeOverSays(look({ moves: [low, folder], total: 2, up: 1 })), one = takeOverSays(look({ moves: [low], total: 1, up: 1 }))
    expect([two, one, takeOverSays(look({ moves: [folder], total: 1, up: 0 }))].some((t) => /nothing changes/.test(t))).toBe(false)
    expect(two).toContain('changes something for 2 campaigns with a limit of their own: in 1 of them bids can go higher.'); expect(one).toContain('changes something for 1 campaign with a limit of its own: in it bids can go higher.')
    expect(takeOverSays(look({ plain: [{ side: 'max', fromCents: 90, toCents: 200, up: true }] }))).not.toMatch(/nothing changes/)
  })
  it('🔴 is read against the limit that holds: 0.90 to 2.00 is more, and an empty number leaves no limit', () => {
    expect(plainLines(look({ plain: [{ side: 'max', fromCents: 90, toCents: 200, up: true }, { side: 'min', fromCents: 30, toCents: null, up: false }] }), 'EUR')).toEqual([{ id: 'old:max', what: 'Highest bid', now: '€0.90', next: '€2.00', more: true }, { id: 'old:min', what: 'Lowest bid', now: '€0.30', next: 'No limit is left', more: false }])
    expect(plainLines(look(), 'EUR').map((l) => l.more)).toEqual([null, null])
    expect([lifts(look()), lifts(look({ up: 1, total: 1, moves: [low] })), lifts(look({ plain: [{ side: 'max', fromCents: 90, toCents: null, up: true }] })), lifts(look({ total: 1, moves: [folder] }))]).toEqual([false, true, true, false])
  })
  it('names whose limit it is, and what holds there after it', () => {
    expect([moveLine(low, 'EUR'), moveLine(folder, 'GBP')]).toMatchObject([{ campaign: 'Lamp low', own: 'Its own limit', what: 'Lowest bid', now: '€0.05', next: '€0.30', more: true }, { own: 'Portfolio “Lamps”', what: 'Highest bid', now: '£1.50', next: '£0.90', more: false }])
  })
  it('left where it is, it goes on holding beside a wider number, and that is said', () => {
    expect(stillHolds({ min: null, max: 90 }, { min: null, max: 200 }, 'EUR')).toMatch(/goes on holding: highest bid €0\.90\./); expect([stillHolds({ min: null, max: 90 }, { min: null, max: 80 }, 'EUR'), stillHolds(null, { min: 1, max: 2 }, 'EUR')]).toEqual([null, null])
  })
})
