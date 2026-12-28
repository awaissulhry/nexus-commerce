import { describe, expect, it } from 'vitest'
import type { TodaySales } from '@nexus/shared/today'
import { bestDay, changeWords, DAYS_SHOWN, happenedLines, nextDays, saleNumbers, shownParts, type CalendarEntry } from './words'

const sales = (over: Partial<TodaySales> = {}): TodaySales => ({
  readAt: '2027-01-07T08:10:00Z', timeZone: 'Europe/Rome', today: { sales: 41_260, orders: 4 }, yesterday: { sales: 231_840, orders: 21 }, month: { sales: 1_487_210, orders: 133 }, before: { today: 31_700, yesterday: 210_000, month: 1_550_000 },
  profit: null, seesMoney: true, withoutCost: 0, days: Array.from({ length: 14 }, (_, i) => ({ day: `2027-01-${String(i - 6).padStart(2, '0')}`, sales: i * 100, orders: i })).map((d, i) => (i < 7 ? { ...d, day: `2026-12-${25 + i}` } : d)), ...over,
})

describe('sales', () => {
  it('each number stands against the same time before, and says against what', () => {
    const [today, yesterday, month] = saleNumbers(sales(), '09:10')
    expect([today.value, today.orders, today.delta!.words, today.delta!.up]).toEqual(['€412.60', '4 orders', '+30.2 % on last Thu, 09:10', true])
    expect(yesterday.delta!.words).toBe('+10.4 % on last Wed')
    expect([month.name, month.delta!.words, month.delta!.up, month.delta!.short]).toEqual(['January', '−4.1 % on 1–7 Dec', false, '−4 % on Dec'])
  })
  it('🔴 nothing to compare with is no "+100 %", and a big change fits the phone', () => {
    const [today, yesterday] = saleNumbers(sales({ before: { today: 0, yesterday: 50_000, month: 1 } }), '09:10')
    expect([today.delta, yesterday.delta!.short]).toEqual([null, '+363 %'])
  })
  it('the best day, or nothing', () => { expect([bestDay(sales().days), bestDay([{ day: '2027-01-01', sales: 0, orders: 0 }])]).toEqual(['Best day: Thu 7 Jan, €13.00', null]) })
})

describe('the next seven days', () => {
  const entry = (id: string, from: string, over: Partial<CalendarEntry> = {}): CalendarEntry => ({ id, kind: 'arrive', from, until: null, text: id, title: `Title ${id}`, detail: `Detail ${id}`, owner: { label: 'Open', href: `/${id}` }, tone: null, ...over })
  it('🔴 late first, then what begins; what runs since last week is no news; the same work of one day is one line', () => {
    const { lines, more } = nextDays({ today: '2027-01-07', failed: [], needs: [{ id: 'late', when: '3 deliveries are late', what: '40 pieces', button: { label: 'Open', href: '/late' }, tone: 'danger' }],
      entries: [entry('running', '2027-01-01', { kind: 'sale', until: '2027-01-20' }), entry('old', '2027-01-02', { tone: 'late' }), entry('a', '2027-01-07', { kind: 'order' }), entry('b', '2027-01-07', { kind: 'order' }), entry('c', '2027-01-12'), entry('far', '2027-01-14')] })
    expect(lines.map((l) => [l.when, l.words])).toEqual([['Late', '3 deliveries are late'], ['Today', 'Title a, and 1 more'], ['Tue 12 Jan', 'Title c']])
    expect(more).toBe(0)
  })
  it('🔴 a reminder of yesterday that nobody did stands on top, as red as in the Calendar; one of today does not stand twice', () => {
    const need = (id: string, when: string, tone: 'danger' | 'warning') => ({ id, when, what: 'Since Wednesday 6 January', button: { label: 'Open' }, tone })
    const { lines } = nextDays({ today: '2027-01-07', failed: [], needs: [need('reminder-own:1', 'Call the tax office', 'danger'), need('reminder-own:2', 'Order boxes', 'warning')],
      entries: [entry('own:1', '2027-01-06', { kind: 'reminder', tone: 'late' }), entry('own:2', '2027-01-07', { kind: 'reminder' })] })
    expect(lines.map((l) => [l.when, l.words, l.late])).toEqual([['Late', 'Call the tax office', true], ['Today', 'Title own:2', false]])
  })
  it('a full week says how many more', () => {
    const { lines, more } = nextDays({ today: '2027-01-07', failed: [], needs: [], entries: Array.from({ length: 9 }, (_, i) => entry(`e${i}`, '2027-01-08', { kind: `k${i}` })) })
    expect([lines.length, more]).toEqual([DAYS_SHOWN, 9 - DAYS_SHOWN])
  })
})

it('a change in words', () => {
  const row = { id: '1', kind: 'prices', at: '', title: 'Glove', detail: 'SKU', href: null, who: { kind: 'person', name: 'You' }, undo: {} }
  expect(changeWords({ ...row, changes: [{ label: 'Price', from: '€10', to: '€12' }, { label: 'x', from: null, to: null }] })).toBe('Price: €10 → €12 and 1 more')
  expect([changeWords({ ...row, changes: [{ label: 'Deleted', from: null, to: null }] }), changeWords({ ...row, changes: [] })]).toEqual(['Deleted', 'SKU'])
})
it('🔴 one step for many sizes is one line; another person, or an hour later, is another', () => {
  const row = (id: string, at: string, who = 'You') => ({ id, kind: 'prices', at: `2027-01-07T${at}:00Z`, title: `Glove ${id}`, detail: '', href: `/${id}`, who: { kind: 'person', name: who }, undo: {}, changes: [{ label: 'Price', from: '20', to: '19', currency: 'EUR' }] })
  const lines = happenedLines([row('a', '10:05'), row('b', '10:04'), row('c', '10:03'), row('d', '10:02', 'Nexus'), row('e', '08:00', 'Nexus')])
  expect(lines.map((l) => [l.title, l.words, l.who, l.href])).toEqual([['Glove a and 2 more', 'Price, 3 times', 'You', '/settings/history'], ['Glove d', 'Price: €20.00 → €19.00', 'Nexus', '/d'], ['Glove e', 'Price: €20.00 → €19.00', 'Nexus', '/e']])
})
it('the parts as the person set them; a part that is new to Nexus shows', () => {
  expect(shownParts(null)).toEqual(['needs', 'sales', 'channels', 'week', 'happened'])
  expect(shownParts({ order: ['week', 'needs'], hidden: ['sales'] })).toEqual(['week', 'needs', 'channels', 'happened'])
})
