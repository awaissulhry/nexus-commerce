import { describe, expect, it } from 'vitest'
import type { AdsRoomHelper, AdsRoomNextLine } from '@nexus/shared/ads-room'
import { atWords, lookRows, notesOf, together, whatWords, whoWords } from './next'

const now = '2026-05-13T12:20:00.000Z', tz = 'Europe/Rome', l = (o: Partial<AdsRoomNextLine> = {}): AdsRoomNextLine => ({ id: 'x', at: '2026-05-13T16:00:00.000Z', kind: 'plan', job: 'hours', name: 'Evenings', to: 'Own top', change: null, n: 5, low: false, until: null, back: false, noCap: false, href: '/x', ...o })
describe('one line', () => {
  it('what was paused at a month limit comes back on the 1st', () => { const l = { kind: 'limit', name: 'Month limit', n: 2, back: true, job: 'budgets' } as unknown as AdsRoomNextLine; expect([whatWords(l), whatWords({ ...l, n: 1 }), whoWords(l)]).toEqual(['Paused at the month limit: 2 campaigns come back', 'Paused at the month limit: 1 campaign comes back', 'Budgets']) })
  it('its hour is the hour of the plan', () => { expect(atWords(l().at, now, tz)).toBe('18:00'); expect(atWords('2026-05-13T23:00:00.000Z', now, tz)).toBe('Tomorrow 01:00') })
  it('says what begins, what comes back, and what a budget becomes', () => expect([l(), l({ back: true, to: 'Rest' }), l({ to: null }), l({ kind: 'budget', name: 'Sale', change: { how: 'incPct', value: 50 } }), l({ kind: 'budget', name: 'Sale', back: true }), l({ kind: 'budget', name: 'Sale' }), l({ kind: 'rules', n: 1 })].map(whatWords)).toEqual(['Evenings: Own top begins', 'Evenings: the old bids come back, Rest', 'Evenings: nothing is held any more', 'Sale: 50% more budget', 'Sale: the old budgets come back', 'Sale: another budget', '1 rule looks']))
  it('warns about a level without a highest price, and says until when bids are low', () => { expect(notesOf(l({ noCap: true }), now, tz)).toEqual([{ words: 'No highest click price', tone: 'warning' }]); expect(notesOf(l({ low: true, until: '2026-05-14T04:00:00.000Z' }), now, tz)[0]!.words).toBe('Low until tomorrow 06:00') })
  it('many plans that do the same at the same hour are one line', () => expect(together([l({ id: 'a' }), l({ id: 'b', name: 'Nights', n: 3, noCap: true }), l({ id: 'c', to: 'Rest' })]).map((x) => [x.name, x.n, x.noCap])).toEqual([['2 plans', 8, true], ['Evenings', 5, false]]))
})
it('who looks when: those that may change ads first, and why the others may not', () => {
  const h = (id: string, o: Partial<AdsRoomHelper> = {}) => ({ id, name: id, key: null, kind: 'rule', channel: 'amazon', step: 'AUTO', onlyTells: false, switchedAt: 'rule', closed: null, ...o }) as AdsRoomHelper, look = (id: string, fires: number) => ({ id, every: 'x', fires, next: null })
  const rows = lookRows([h('guard', { switchedAt: 'fixed' }), h('ask', { step: 'ASK' }), h('auto'), h('held'), h('tells', { onlyTells: true }), h('no-looks')], ['guard', 'ask', 'auto', 'held', 'tells'].map((x) => look(x, 96)), (x) => (x.id === 'held' ? { step: 'ASK', held: 'dial_ask' } : { step: x.step, held: null }))
  expect(rows.map((r) => [r.h.id, r.answer, r.why])).toEqual([['auto', 'Yes', null], ['guard', 'No', 'It only guards'], ['tells', 'No', 'It only tells you'], ['ask', 'After your yes', 'It is on Ask me'], ['held', 'After your yes', 'Now it asks: Amazon is on Ask me']])
})
