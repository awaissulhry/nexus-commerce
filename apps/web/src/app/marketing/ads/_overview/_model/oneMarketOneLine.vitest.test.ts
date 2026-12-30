/**
 * A market at its month limit is said once. Amazon stops by very low bids, by a pause of Brands and Display, or by both; on eBay the limit
 * holds Nexus and the ads go on. Each is written in another place of the answer, so every page has to know all of them. Made-up numbers.
 */
import { expect, it } from 'vitest'
import type { AdsMonthAnswer, AdsMonthPlan, AdsMonthRow } from '@nexus/shared/ads-month'
import { haltOf, laneTag, lineOf, notFitting } from '../../budget-manager/_model/month'
import { needsOf } from './needs'

const since = '2026-03-20T09:00:00Z', plan: AdsMonthPlan = { id: 'p1', budgetCents: 100_000, pace: false, stop: true, calendar: [] }
const row = (x: Partial<AdsMonthRow>): AdsMonthRow => ({
  id: 'amazon-IT', place: 'amazon-IT', channel: 'AMAZON', market: 'IT', name: 'Italy', currency: 'EUR', tag: null, standing: false, plan, next: plan, last: { spendCents: 90_000, budgetCents: 100_000 },
  settingsLimitCents: null, spendCents: 104_000, dailySpendCents: Array(20).fill(5_200), campaigns: 4, withBudget: 4, withLimit: 1, closed: 0, noWrite: null, stopped: null, goesOn: null, ...x,
})
const low = { stopped: { since, campaigns: 9 } }, ebay = { id: 'ebay-DE', place: 'ebay-DE', channel: 'EBAY', market: 'DE', name: 'Germany', standing: true, plan: { ...plan, pace: null } } as const
const paused = (coming: boolean, more: { asks?: true } = {}) => ({ brands: { on: true, campaigns: 0, paused: { since, backOn: '2026-04-01', campaigns: [{ id: 'a', name: 'Lamp', since, arrived: true, coming, late: false, ...more }] } } })
const said = (r: AdsMonthRow) => {
  const m = { month: '2026-03', days: 31, done: 20, engine: { state: 'on' }, rows: [r] } as unknown as AdsMonthAnswer, l = lineOf(r, {}, m)
  return { over: !l.fits, stops: !!haltOf(r), doesNotFit: notFitting([l]).length > 0, tag: laneTag(l, '2026-03')?.word, needs: needsOf({ month: m }, () => true).map((n) => n.id) }
}

it('🔴 a market that Nexus holds at its limit is never "does not fit" too, whatever holds it', () => {
  for (const [x, tag] of [[low, 'Stopped: very low bids'], [paused(false), 'Stopped: paused'], [{ ...low, ...paused(false) }, 'Stopped: very low bids']] as const)
    expect(said(row(x))).toEqual({ over: true, stops: true, doesNotFit: false, tag, needs: ['stopped-amazon-IT'] })
  expect(said(row({ ...ebay, heldSince: since }))).toEqual({ over: true, stops: false, doesNotFit: false, tag: 'Nexus stopped, the ads go on', needs: [] })
})
it('🔴 "Look" opens a list that this market is in: low bids, or, when nothing else is held, what is paused', () => {
  const look = (x: Partial<AdsMonthRow>) => needsOf({ month: { month: '2026-03', days: 31, done: 20, engine: { state: 'on' }, rows: [row(x)] } as unknown as AdsMonthAnswer }, () => true)[0]!.look
  const list = '/marketing/ads/budget-manager?tab=campaigns&f=low'
  expect([low, { ...low, ...paused(false) }, paused(false)].map(look)).toEqual([list, list, '/marketing/ads/budget-manager?win=paused&market=amazon-IT'])
})
it('🔴 while a person has stopped everything, nothing comes back by itself on the 1st: only after Start, in the words of the Budget Manager', () => {
  const text = (x: Partial<AdsMonthRow>, state: string) => needsOf({ month: { month: '2026-03', days: 31, done: 20, engine: { state }, rows: [row(x)] } as unknown as AdsMonthAnswer }, () => true)[0]!.text
  const start = 'Everything is stopped now, so it comes back only after you press Start, on 1 April or when you raise the budget.'
  for (const [x, words] of [[low, '9 campaigns have very low bids. Nothing is paused.'], [paused(false), '1 campaign is paused.'], [{ ...low, ...paused(false) }, '9 campaigns have very low bids, and 1 is paused.']] as const) {
    expect(text(x, 'stopped')).toBe(`${words} ${start}`); expect(text(x, 'on')).toContain('until 1 April'); expect(text(x, 'on')).not.toContain('Start')
  }
})
it('a market that nothing holds yet, or not any more, or where a campaign only waits for a person, says once that it goes over', () => {
  for (const x of [{}, paused(true), paused(false, { asks: true })]) expect(said(row(x))).toMatchObject({ over: true, stops: false, doesNotFit: true, tag: expect.stringMatching(/^Stops/), needs: ['month-amazon-IT'] })
  // On eBay nothing stops the ads, so the word is by how much, never "Stops".
  expect(said(row(ebay))).toMatchObject({ over: true, stops: false, doesNotFit: true, tag: expect.stringMatching(/ over$/), needs: ['month-ebay-DE'] })
})
