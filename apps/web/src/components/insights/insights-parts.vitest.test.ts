/**
 * "Buyers in numbers" and "Forecast" stand beside the four Insights tabs: their numbers are written the same way, and a cell
 * that a page draws itself is drawn, never turned into "[object Object]" (seen on 25 December 2026 in all 25 rows of Top customers).
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TableWithSparkline, type TableColumn } from './charts/TableWithSparkline'
import { formatCurrency, formatCurrencyCompact, formatDelta, formatNum, formatPct } from './format'

interface Row { id: string; name: string; orders: number; spent: number | null; change: number | null }
const COLUMNS: TableColumn<Row>[] = [
  { key: 'name', label: 'Customer', accessor: (r) => createElement('b', { title: r.name }, r.name), format: 'text' },
  { key: 'plain', label: 'Mail', accessor: (r) => `${r.id}@example.test` },
  { key: 'orders', label: 'Orders', accessor: (r) => r.orders, format: 'number' },
  { key: 'spent', label: 'Spent', accessor: (r) => r.spent, format: 'currency' },
  { key: 'change', label: 'Change', accessor: (r) => r.change, format: 'delta' },
  { key: 'none', label: 'Nothing', accessor: () => null },
  { key: 'both', label: 'Two', accessor: (r) => [createElement('i', { key: 'a' }, r.name), ' and more'] },
]
const draw = (row: Row) => renderToStaticMarkup(createElement(TableWithSparkline<Row>, { rows: [row], columns: COLUMNS, rowKey: (r) => r.id }))

describe('the table of the old Insights pages', () => {
  const page = draw({ id: 'b1', name: 'Anna Prova', orders: 19541, spent: 2818.4, change: -12.34 })
  it('draws what the page drew itself', () => {
    expect(page).not.toContain('[object Object]')
    expect(page).toContain('<b title="Anna Prova">Anna Prova</b>')
    expect(page).toContain('<i>Anna Prova</i> and more')
  })
  it('writes plain words as words, and nothing for nothing', () => {
    expect(page).toContain('b1@example.test')
    expect(page).not.toContain('null')
  })
  it('writes its numbers as the four tabs do', () => {
    expect(page).toContain('19,541')
    expect(page).toContain('€2,818')
    expect(page).toContain('−12.3 %')
  })
})

describe('one way to write a number in Insights', () => {
  it('money: the sign first, a comma for thousands', () => {
    expect(formatCurrency(19541, 'EUR')).toBe('€19,541')
    expect(formatCurrency(7205, 'EUR')).toBe('€7,205')
    expect(formatCurrency(-7205, 'EUR')).toBe('−€7,205')
    expect(formatCurrency(1200, 'GBP')).toBe('£1,200')
    expect(formatCurrencyCompact(19541, 'EUR')).toBe('€19.5K')
  })
  it('what nobody knows is not 0', () => {
    expect(formatCurrency(null, 'EUR')).toBe('Not known')
    expect(formatCurrency(0, 'EUR')).toBe('€0')
  })
  it('counts and shares', () => {
    expect(formatNum(22138)).toBe('22,138')
    expect(formatPct(98.3)).toBe('98.3 %')
    expect(formatPct(0)).toBe('0.0 %')
    expect(formatPct(null)).toBe('—')
    expect(formatDelta(12.34)).toEqual({ label: '+12.3 %', sign: '+' })
    expect(formatDelta(-12.34)).toEqual({ label: '−12.3 %', sign: '' })
    expect(formatDelta(0.2)).toEqual({ label: 'same', sign: '' })
  })
})
