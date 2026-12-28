/** Rows for the tests of this page: one plain row, and what each test changes in it. */
import type { StoppedRow, WasteRow } from './wasteTypes'

export const DAY = 86_400_000
export const waste = (over: Partial<WasteRow> = {}): WasteRow => ({
  id: 'term:IT|g1|cheap tent', kind: 'TERM', text: 'cheap tent', match: 'BROAD', channel: 'AMAZON', market: 'IT', currency: 'EUR', portfolio: null,
  campaign: { id: 'c1', name: 'Tent broad' }, adGroup: { id: 'g1', name: 'Group 1' }, product: { id: 'p1', name: 'Tent' }, productCount: 1, via: null, state: 'RUNNING',
  owner: { kind: 'NONE', name: '—', id: null }, verb: { action: 'NEGATE_EXACT', where: 'adGroup', held: null },
  test: { met: true, by: null, sentence: '', windowDays: 60, clicksNeeded: 20, spendBarCents: 1500, xCpaBar: 1.5, settledThrough: '2026-12-01' },
  d: { impressions: 900, clicks: 30, orders: 0, spendCents: 2000, salesCents: 0, acosPct: null, cpcCents: 67, xCpa: 2 }, d90: { clicks: 40, orders: 0, spendCents: 2600 }, spark: [1, 2, 3], stockOutDays: 0, waiting: null, skipped: null, stillServesIn: 0, lastChange: null, ...over,
})
export const stopped = (over: Partial<StoppedRow> = {}): StoppedRow => ({
  id: 'neg:n1', kind: 'TERM', text: 'cheap tent', match: 'EXACT', level: 'AD_GROUP', market: 'IT', currency: 'EUR', portfolio: null, campaign: { id: 'c1', name: 'Tent broad' }, adGroup: { id: 'g1', name: 'Group 1' }, product: { id: 'p1', name: 'Tent' },
  owner: { kind: 'PERSON', name: 'You', id: 'u1' }, since: '2026-11-01T10:00:00Z', sinceSource: 'record', keptPaused: null, spendBeforeCents: 3000, state: 'NEGATED', stillServesIn: 0, places: 1,
  actions: { turnOn: { allowed: false, why: 'A negative is not turned on: remove it instead.' }, removeNegative: { allowed: true, why: '' }, release: { allowed: false, why: 'Not kept paused.' } },
  effect: { since: '2026-11-01T10:00:00Z', days: 40, verdict: 'SAVED', beforePerDayCents: 100, afterCents: 200, savedCents: 3500, words: '' }, ...over,
})
