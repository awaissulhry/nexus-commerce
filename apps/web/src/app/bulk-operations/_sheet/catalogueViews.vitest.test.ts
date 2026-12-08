import { describe, expect, it } from 'vitest'
import { DEFAULT_COLUMN_KEYS, columnsToRead, defaultView, sameColumns, unreadHiddenColumns } from './catalogueViews'

describe('the built-in Default view', () => {
  it('shows the plan\'s columns, then Readiness', () => {
    expect(defaultView('progress:scope')).toEqual({
      id: 'default', label: 'Default',
      columnKeys: ['name', 'status', 'basePrice', 'minPrice', 'maxPrice', 'costPrice', 'stock_own', 'stock_fba', 'brand', 'progress:scope'],
    })
  })
})

describe('columnsToRead: only the columns on screen, never every column', () => {
  it('a new sheet reads the Default view\'s columns only', () => {
    expect(columnsToRead([], [])).toEqual([...DEFAULT_COLUMN_KEYS])
  })
  it('a hidden column turned on is read, in board order', () => {
    expect(columnsToRead([...DEFAULT_COLUMN_KEYS], ['name', 'ean', 'minMargin'])).toEqual(['name', 'status', 'basePrice', 'minPrice', 'maxPrice', 'costPrice', 'minMargin', 'stock_own', 'stock_fba', 'brand', 'ean'])
  })
  it('a hidden column taken off stays read; a key the page does not offer is never asked', () => {
    const read = columnsToRead([], ['gtin'])
    expect(columnsToRead(read, ['name'])).toEqual(read)
    expect(columnsToRead([], ['variation_theme', 'item_name'])).toEqual([...DEFAULT_COLUMN_KEYS])
  })
  it('sameColumns compares the keys, not the arrays', () => {
    expect(sameColumns(columnsToRead([], []), columnsToRead([], []))).toBe(true)
    expect(sameColumns(['a'], ['a', 'b'])).toBe(false)
  })
})

describe('unreadHiddenColumns: Customise offers the hidden columns before they are read', () => {
  it('one read-only entry per hidden column the read has not sent', () => {
    const stubs = unreadHiddenColumns([{ key: 'name' }, { key: 'gtin' }], [])
    expect(stubs.map((c) => [c.key, c.label, c.editable, c.defaultVisible])).toEqual([
      ['minMargin', 'Min margin %', false, false], ['lowStockThreshold', 'Low stock alert', false, false], ['ean', 'EAN', false, false],
    ])
  })
  it('a column withheld for want of a right is not offered', () => {
    expect(unreadHiddenColumns([], [{ key: 'minMargin' }]).map((c) => c.key)).not.toContain('minMargin')
  })
})
