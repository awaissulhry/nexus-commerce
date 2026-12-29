import { describe, expect, it } from 'vitest'
import type { AdsManagerKeywordLine } from '@nexus/shared/ads-manager'
import { gridRowOf, plainWhy, type BidRow } from './bidsModel'
import { ebayKeywordId, ebayKeywordRow, isEbayRow } from './ebayKeywords'
import { keywordShows } from '../address'
import { bidSaid, keeps, mayWords, noSwitchWhy, setterName, SETTER, SHOW_WORDS } from './keywordLines'

const NOW = Date.parse('2026-05-10T12:00:00Z')
const row = (over: Partial<BidRow> = {}) => gridRowOf({
  targetId: 't', text: 'rain jacket', match: 'EXACT', portfolio: null, campaign: { id: 'c', name: 'C' }, adGroup: { id: 'g', name: 'G' }, owner: { kind: 'RULE', name: 'Too expensive', id: 'r' }, market: 'IT', currency: 'EUR',
  bidNow: 72, bidNormal: null, heldLow: false, nightFloor: false, heldBy: null, lastChange: null, changes7d: 0, d7: { clicks: 1, orders: 0 }, auto: 'AUTO', delivery: null, ...over,
}, 'IT')
const none = new Set<string>()

describe('the bid of a row', () => {
  it('is the normal bid; "low now" stands under it while a stop holds it', () => {
    expect(bidSaid(row(), NOW)).toEqual({ bid: '€0.72', state: null, line: null, why: null })
    expect(bidSaid(row({ bidNow: 2, bidNormal: 41, heldLow: true, nightFloor: true }), NOW)).toMatchObject({ bid: '€0.41', state: 'low', line: 'low now: €0.02', why: 'Low for now, by the hourly plan. €0.41 comes back when that ends. A bid you set now waits until then.' })
    // An older answer without the word for it: a normal bid beside it means a stop.
    expect(bidSaid(row({ bidNow: 2, bidNormal: 41, heldLow: undefined }), NOW).state).toBe('low')
  })
  it('the stop is over and the old bid is on its way back: said, with the bid the shop still has', () => {
    expect(bidSaid(row({ bidNow: 2, bidNormal: 41, heldLow: true, goingBack: true }), NOW)).toEqual({ bid: '€0.41', state: 'low', line: 'coming back', why: 'The stop is over. The old bid, €0.41, is coming back now; at the shop it is still €0.02.' })
    // Only a bid that somebody brings back "comes back".
    expect(bidSaid(row({ bidNow: 2, bidNormal: 41, heldLow: true, goingBack: false, bidWaits: false, lowWhy: 'left' }), NOW)).toEqual({ bid: '€0.41', state: 'left', line: 'still low: €0.02', why: '€0.41 did not come back by itself. Open the keyword to send it.' })
    expect(bidSaid(row({ bidNow: 2, bidNormal: 41, heldLow: true, goingBack: false, bidWaits: false, lowWhy: 'brain_stopped' }), NOW)).toMatchObject({ state: 'low', line: 'low now: €0.02', why: 'The Brain put it low for now, and the Brain is stopped. €0.41 comes back when the reason is over, for example when the product is in stock again.' })
  })
  it('🔴 who may not see money reads the same state, without an amount', () => {
    const blind = (over: object) => { const s = bidSaid(row({ bidNow: undefined, bidNormal: undefined, heldLow: true, ...over }), NOW); expect(JSON.stringify(s)).not.toMatch(/\d/); return [s.bid, s.state, s.line, s.why] }
    expect(blind({ lowWhy: 'left' })).toEqual(['—', 'left', 'still low', 'The old bid did not come back by itself.'])
    expect(blind({ lowWhy: 'brain' })).toEqual(['—', 'low', 'low now', 'The Brain put it low for now. The normal bid comes back when the reason is over, for example when the product is in stock again.'])
    expect(blind({ goingBack: true })).toEqual(['—', 'low', 'coming back', 'The stop is over. The old bid is coming back now.'])
    expect(blind({ nightFloor: true })).toEqual(['—', 'low', 'low now', 'Low for now, by the hourly plan. The normal bid comes back when that ends. A bid you set now waits until then.'])
  })
  it('🔴 one that did not come back has a filter of its own; it stays in "Low now"', () => {
    const left = row({ bidNow: 2, bidNormal: 41, heldLow: true, lowWhy: 'left' }), brain = row({ bidNow: 2, bidNormal: 41, heldLow: true, lowWhy: 'brain' })
    expect([left, brain, row()].map((r) => [keeps(r, { who: [], shows: ['low'], match: [] }, none), keeps(r, { who: [], shows: ['left'], match: [] }, none)])).toEqual([[true, true], [true, false], [false, false]])
    expect([SHOW_WORDS.low, SHOW_WORDS.left]).toEqual(['Low now', 'Did not come back']); expect(keywordShows('left,low')).toEqual(['left', 'low'])
  })
  it('an hour that has it higher is not a stop', () => {
    expect(bidSaid(row({ bidNow: 86, bidNormal: 72 }), NOW)).toMatchObject({ bid: '€0.72', state: 'hour', line: 'this hour: €0.86' })
  })
  it('what became of the newest change; low now comes before it', () => {
    const last = { from: 80, to: 72, at: '2026-05-10T11:58:00Z', by: { kind: 'RULE' as const, name: 'x' } }
    expect(bidSaid(row({ delivery: 'sent', lastChange: last }), NOW)).toMatchObject({ state: 'way', why: '€0.80 → €0.72 is on its way to the shop.' })
    expect(bidSaid(row({ delivery: 'waiting' }), NOW).line).toBe('Not sent yet')
    expect(bidSaid(row({ delivery: 'failed' }), NOW).state).toBe('refused')
    expect(bidSaid(row({ delivery: 'live', lastChange: last }), NOW).state).toBe('arrived')
    expect(bidSaid(row({ delivery: 'failed', bidNow: 2, bidNormal: 41, heldLow: true }), NOW).state).toBe('low')
  })
  it('hidden bids stay hidden', () => { expect(bidSaid(row({ bidNow: undefined }), NOW).bid).toBe('—') })
})

describe('who sets it, and the filters', () => {
  it('by its kind, and its name under it', () => {
    expect([SETTER.NONE, SETTER.ENGINE, SETTER.PERSON]).toEqual(['Nobody', 'Goal keeper', 'You'])
    expect([setterName(row()), setterName(row({ owner: { kind: 'BRAIN', name: 'Brain', id: 'brain' } })), setterName(row({ owner: { kind: 'NONE', name: 'Nobody', id: null } }))]).toEqual(['Too expensive', null, null])
    const none = (kind: 'RULE' | 'PLAN' | 'ENGINE' | 'PERSON' | 'NONE') => row({ auto: 'NONE', owner: { kind, name: 'x', id: null } })
    expect([mayWords(row()), mayWords(row({ auto: 'MANUAL' })), mayWords(none('NONE')), mayWords(none('PERSON'))]).toEqual(['Yes', 'Only you', 'No helper', 'Only you'])
    // A rule, a plan or the goal keeper sets it: "No helper" would be a lie, though there is no switch.
    expect([mayWords(none('RULE')), mayWords(none('PLAN')), mayWords(none('ENGINE'))]).toEqual(['Yes', 'Yes', 'Yes'])
    expect(noSwitchWhy(row({ auto: 'NONE', autoWhy: 'The rule "x" sets it', owner: { kind: 'RULE', name: 'x', id: 'r' } }))).toBe('The rule "x" sets it. To keep it for yourself, lock the bids of its campaign.')
  })
  it('says why in the words of the page', () => {
    expect([null, 'An engine sets it: the brain only watches this campaign', 'Live bid writes are off for this campaign: no engine changes its bids', 'You hold this bid (Manual)', 'The bid brain is stopped on this campaign\'s bids (kill switch)'].map(plainWhy))
      .toEqual([null, 'The goal keeper sets it: the Brain only watches this campaign', 'Nexus may not change this campaign, so no helper sets its bids', 'You keep this bid for yourself', 'The Brain is stopped on this campaign\'s bids'])
  })
  it('keeps what fits all of them', () => {
    const f = { who: [], shows: [], match: [] }
    expect(keeps(row(), { ...f, who: ['RULE', 'PLAN'] }, none)).toBe(true)
    expect(keeps(row(), { ...f, who: ['PLAN'] }, none)).toBe(false)
    expect(keeps(row(), { ...f, shows: ['two'] }, new Set(['t']))).toBe(true)
    expect(keeps(row({ changes7d: 2 }), { ...f, shows: ['changed', 'refused'] }, none)).toBe(false)
    expect(keeps(row(), { ...f, match: ['Phrase'] }, none)).toBe(false)
  })
})

describe('an eBay keyword in the same list', () => {
  const line = { level: 'keywords', key: 'ebay:k1', id: 'k1', channel: 'ebay', market: 'IT', place: 'ebay-IT', currency: 'EUR', name: 'boots', match: 'exact', numbers: { spendCents: 420, salesCents: 0, acos: null, roas: null, orders: 0, clicks: 11, views: 90, cpcCents: 38, ctr: null, cvr: null, cpaCents: null, aovCents: null }, notRead: null, status: 'on', access: { mayWrite: 'yes', why: null }, setBy: { kind: 'rule', name: 'Too expensive', id: 'e1', also: [] }, low: null, kind: 'ebay_priority', campaignStatus: 'on', campaign: { id: 'c9', name: 'Boots' }, group: { id: 'g9', name: 'Main' }, bid: { bidCents: 46 }, keptOff: null, targetAcosPct: null } as AdsManagerKeywordLine
  it('has its own id, its rule, no helper to switch, and no idea of a bid', () => {
    const r = ebayKeywordRow(line)
    expect([r.targetId, isEbayRow(r), ebayKeywordId(r), isEbayRow(row())]).toEqual(['ebay:k1', true, 'k1', false])
    expect(r).toMatchObject({ bidNow: 46, auto: 'NONE', ownerHref: '/marketing/ads/rules-automation/bid?rule=ebay%3Ae1&tab=what', suggested: { kind: 'none' }, d7: { clicks: 11, orders: 0, spend: 420 } })
    expect(bidSaid(r, NOW)).toMatchObject({ bid: '€0.46', state: null })
  })
})
