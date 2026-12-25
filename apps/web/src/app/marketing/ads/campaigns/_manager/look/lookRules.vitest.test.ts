import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { NEAR_COLUMNS, longest, lookLabel, lookPrefs, lookSort, widthFor } from './lookRules'

describe('the lists of Google and Meta', () => {
  it('what is not known stands last in both directions', () => {
    const rows = [{ v: 2 }, { v: null }, { v: 5 }, { v: Number.NaN }], by = (r: { v: number | null }) => r.v
    expect(lookSort(rows, by, 'desc').map(by)).toEqual([5, 2, null, Number.NaN])
    expect(lookSort(rows, by, 'asc').map(by)).toEqual([2, 5, null, Number.NaN])
  })
  it('a short list shows every column; a long one keeps the money on the screen', () => {
    const of = (keys: string[]) => keys.map((key) => ({ key }))
    expect(NEAR_COLUMNS(of(['status', 'cost', 'cpc']))).toEqual(['status', 'cost', 'cpc'])
    expect(NEAR_COLUMNS(of(['status', 'type', 'cost', 'value', 'roas', 'conversions', 'cpa', 'clicks', 'cpc', 'budget']))).toEqual(['status', 'cost', 'value', 'roas', 'conversions', 'clicks', 'budget'])
  })
  it('columns chosen in the older grid go on, and a column that is gone is left out', () => {
    const store = (o: Record<string, unknown>) => ({ getItem: (k: string) => (k in o ? JSON.stringify(o[k]) : null) })
    expect(lookPrefs('k', ['cost', 'clicks'], store({ k: { visibleColumns: ['clicks', 'gone'] } }))).toEqual(['clicks'])
    expect(lookPrefs('k', ['cost', 'clicks'], store({ k: { visibleColumns: ['clicks'] }, 'nexus.ads.look.k': ['cost'] }))).toEqual(['cost'])
    expect(lookPrefs('k', ['cost'], store({}))).toBeNull()
  })
  it('a column has room for its longest cell, and not for more than a long name', () => {
    const two = createElement('span', { className: 'x-status' }, createElement('b', null, 'Limited'), createElement('span', null, 'The shipping cost is missing')), row = createElement('span', null, 'On', ' since ', 'May'), time = createElement(() => null)
    expect([longest('Not read yet'), longest(two), longest(row), longest(time), longest(null)]).toEqual([13, 29, 14, 18, 0])
    expect([widthFor('Status', 6), widthFor('Status', 28), widthFor('Name', 200)]).toEqual([112, 243, 264])
  })
  it('one number has one name', () => { expect([lookLabel({ key: 'cost', label: 'Cost' }), lookLabel({ key: 'spend', label: 'Amount spent' }), lookLabel({ key: 'x', label: 'Own' })]).toEqual(['Spend', 'Spend', 'Own']) })
})
