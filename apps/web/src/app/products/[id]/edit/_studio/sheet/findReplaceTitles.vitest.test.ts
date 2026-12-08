import { describe, expect, it, vi } from 'vitest'
import { titleFindReplace, writeChangesAsOneOperation } from './findReplaceTitles'

describe('the studio\'s title columns for find and replace (Bulk operations DS-5)', () => {
  it('one language: one choice, "Title · IT", with the column\'s limit', () => {
    const titles = titleFindReplace([{ key: 'brand', label: 'Brand' }, { key: 'name', label: 'Title', maxLength: 80, capFrom: 'eBay' }], () => ['name'], 'it')!
    expect(titles.targets).toEqual([{ id: 'title', label: 'Title · IT', colIds: ['name'] }])
    expect(titles.column('name')).toEqual({ label: 'Title · IT', cap: { max: 80, from: 'eBay' } })
  })
  it('languages on screen: the sheet\'s language first, then all of them', () => {
    const titles = titleFindReplace([{ key: 'item_name', label: 'Title' }], () => ['item_name@en', 'item_name@it'], 'it')!
    expect(titles.targets).toEqual([
      { id: 'title', label: 'Title · IT', colIds: ['item_name@it'] },
      { id: 'all', label: 'All languages on screen', colIds: ['item_name@en', 'item_name@it'] },
    ])
    expect(titles.column('item_name@en')).toEqual({ label: 'Title · EN', cap: null })
  })
  it('no title column: no find and replace', () => {
    expect(titleFindReplace([{ key: 'brand', label: 'Brand' }], () => [], 'it')).toBeNull()
    expect(titleFindReplace(null, () => [], 'it')).toBeNull()
  })
})

describe('the changes are written as ONE operation', () => {
  it('through the grid, inside one undo operation', () => {
    const setDataValue = vi.fn()
    const api = { isDestroyed: () => false, getRowNode: (id: string) => (id === 'gone' ? undefined : { setDataValue }) }
    const operation = vi.fn((run: () => void) => run())
    writeChangesAsOneOperation(operation, () => api as never, [
      { rowId: 'a', colId: 'name', before: 'Giacca', after: 'Giubbotto' },
      { rowId: 'gone', colId: 'name', before: 'x', after: 'y' },
      { rowId: 'b', colId: 'name', before: 'Giacca nera', after: 'Giubbotto nera' },
    ])
    expect(operation).toHaveBeenCalledTimes(1)
    expect(setDataValue.mock.calls).toEqual([['name', 'Giubbotto', 'findReplace'], ['name', 'Giubbotto nera', 'findReplace']])
  })
  it('nothing to write: no operation', () => {
    const operation = vi.fn()
    writeChangesAsOneOperation(operation, () => null, [])
    expect(operation).not.toHaveBeenCalled()
  })
})
