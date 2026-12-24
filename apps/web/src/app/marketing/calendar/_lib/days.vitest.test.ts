import { describe, expect, it } from 'vitest'
import type { Entry } from './answers'
import { byDay, fit, monthOn, movedTo, place, progress, rowsOf, weeksOf } from './days'

const entry = (id: string, from: string, until: string | null = null, over: Partial<Entry> = {}): Entry => ({ id, kind: 'sale', from, until, text: id, title: id, detail: '', owner: null, lock: null, tone: null, facts: [], source: null, ...over })

describe('the board', () => {
  it('weeks start on Monday and hold the whole month', () => {
    expect(weeksOf('2027-01-15')).toEqual(['2026-12-28', '2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25'])
    expect(weeksOf('2027-02-01')).toEqual(['2027-02-01', '2027-02-08', '2027-02-15', '2027-02-22'])
    expect([monthOn('2027-01-31', 1), monthOn('2027-01-31', -1)]).toEqual(['2027-02-01', '2026-12-01'])
  })
  it('🔴 a long date is ONE bar that keeps its line; short ones fill the lines under it', () => {
    const placed = place([entry('note', '2027-01-05'), entry('sale', '2026-12-28', '2027-01-15'), entry('ads', '2027-01-05', '2027-01-17')], '2027-01-04', 7)
    expect(placed.map((p) => [p.entry.id, p.lane, p.start, p.span, p.before, p.after])).toEqual([['sale', 0, 0, 7, true, true], ['ads', 1, 1, 6, false, true], ['note', 2, 1, 1, false, false]])
  })
  it('🔴 what does not fit is counted, never hidden without a word (it showed 3 and dropped the rest)', () => {
    const many = Array.from({ length: 6 }, (_, i) => entry(`d${i}`, '2027-01-05'))
    const { shown, hidden } = fit(place(many, '2027-01-04', 7), 4)
    expect([shown.length, hidden]).toEqual([3, [0, 3, 0, 0, 0, 0, 0]])
    expect(fit(place(many.slice(0, 4), '2027-01-04', 7), 4)).toMatchObject({ hidden: [0, 0, 0, 0, 0, 0, 0] })
  })
  it('14 days: words are not cut, and what is late stands on today', () => {
    const rows = rowsOf([entry('Late: PO-1', '2027-01-01', null, { tone: 'late' }), entry('A long name of a sale', '2027-01-08'), entry('b', '2027-01-09')], 'sale', '2027-01-07', '2027-01-07', 66)
    expect(rows.map((r) => [r.entry.id, r.lane, r.start, r.span, r.late])).toEqual([['Late: PO-1', 0, 0, 2, true], ['A long name of a sale', 1, 1, 3, false], ['b', 0, 2, 1, false]])
  })
})

describe('words and the list', () => {
  it('where we stand in a date', () => {
    const sale = entry('s', '2027-01-05', '2027-01-31')
    expect([progress(sale, '2027-01-07', '2027-01-07'), progress(sale, '2027-01-31', '2027-01-07'), progress(entry('n', '2027-01-08'), '2027-01-08', '2027-01-07'), progress(entry('n', '2027-01-04'), '2027-01-04', '2027-01-07')]).toEqual(['day 3 of 27', 'last day', 'tomorrow', '3 days ago'])
  })
  it('🔴 a date that runs already and one that is late are in the list, on its first day, the late one first', () => {
    const list = byDay([entry('runs', '2027-01-01', '2027-01-20'), entry('late', '2026-12-28', null, { tone: 'late' }), entry('later', '2027-01-09'), entry('gone', '2027-01-02')], '2027-01-07', '2027-02-20')
    expect(list.map((d) => [d.day, d.entries.map((e) => e.id)])).toEqual([['2027-01-07', ['late', 'runs']], ['2027-01-09', ['later']]])
  })
  it('a drag keeps the length', () => {
    expect(movedTo(entry('s', '2027-02-08', '2027-02-14'), -3)).toEqual({ from: '2027-02-05', until: '2027-02-11' })
  })
})
