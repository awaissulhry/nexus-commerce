import { createElement as h, createRef } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { clearFilter, escapeStep, filterWords, filtersThatAreOn, findFilters, groupColumns, inGroups, wordsAndMore, isFilterKey, type BarFilter, type FilterGroup } from './filterBarModel'
import { FiltersButton, FiltersRow } from './FiltersBar'
import type { FilterBarState } from './useFilterBar'

const GROUPS: FilterGroup[] = [{ id: 'sells', label: 'Where it sells' }, { id: 'money', label: 'Stock and money' }]
const list = (group: string, key: string, label: string, value: string[] = [], options = ['Amazon', 'eBay', 'Shopify']): BarFilter =>
  ({ group, key, label, kind: 'multiselect', value, onChange: () => {}, options: options.map((one) => ({ value: one.toUpperCase(), label: one })) })
const price = (min = '', max = ''): BarFilter => ({ group: 'money', key: 'price', label: 'Price', kind: 'range', unit: '€', min, max, onChange: () => {} })

describe('what a filter says', () => {
  it('nothing picked says "All", or the filter\'s own words', () => {
    expect(filterWords(list('sells', 'c', 'Channel'))).toEqual({ name: 'Channel', on: false, value: 'All', short: 'All', full: 'All' })
    expect(filterWords({ group: 'sells', key: 'm', label: 'Market', kind: 'select', value: '', placeholder: 'Every market', options: [], onChange: () => {} }).value).toBe('Every market')
  })
  it('one or two by name; more say the first and how many, and the whole pick stays readable', () => {
    expect(filterWords(list('sells', 'c', 'Channel', ['EBAY', 'AMAZON'])).value).toBe('eBay, Amazon')
    expect(filterWords(list('sells', 'c', 'Channel', ['EBAY', 'AMAZON', 'SHOPIFY']))).toMatchObject({ on: true, value: 'eBay +2', full: 'eBay, Amazon, Shopify' })
  })
  it('in a narrow field two long names say the first and one more', () => {
    expect(filterWords(list('sells', 'c', 'Channel', ['EBAY', 'AMAZON'])).short).toBe('eBay, Amazon')
    expect(filterWords(list('sells', 'c', 'Channel', ['AMAZON', 'SHOPIFY']))).toMatchObject({ value: 'Amazon, Shopify', short: 'Amazon +1' })
  })
  it('the number of further picks is never what is cut', () => {
    expect(wordsAndMore('Amazon Italy +2')).toEqual(['Amazon Italy', ' +2'])
    expect(wordsAndMore('€50 to €150')).toEqual(['€50 to €150', ''])
  })
  it('a pick that is not in the list still has words', () => {
    expect(filterWords(list('sells', 'v', 'Variation mapping', ['teleport'])).value).toBe('teleport')
  })
  it('a range in money, with one end open, and without a unit', () => {
    expect(filterWords(price('50', '150')).value).toBe('€50 to €150')
    expect(filterWords(price('1200')).value).toBe('from €1,200')
    expect(filterWords(price('', '129,90')).value).toBe('up to €129,90')
    expect(filterWords({ ...price('5', '20'), unit: undefined } as BarFilter).value).toBe('5 to 20')
    expect(filterWords(price()).on).toBe(false)
  })
  it('its cross lets go of the whole pick', () => {
    const onChange = vi.fn()
    clearFilter({ ...list('sells', 'c', 'Channel', ['EBAY']), onChange } as BarFilter)
    expect(onChange).toHaveBeenCalledWith([])
  })
})

describe('the groups', () => {
  const filters = [price('10'), list('sells', 'c', 'Channel', ['EBAY']), list('money', 's', 'Stock'), list('sells', 'm', 'Missing on')]
  it('stand in their own order, whatever the order of the filters; an empty one is not drawn', () => {
    expect(inGroups([...GROUPS, { id: 'later', label: 'Later' }], filters).map((group) => [group.label, group.filters.map((filter) => filter.key)]))
      .toEqual([['Where it sells', ['c', 'm']], ['Stock and money', ['price', 's']]])
  })
  it('the filters that are on follow the same order', () => {
    expect(filtersThatAreOn(GROUPS, filters).map((filter) => filter.key)).toEqual(['c', 'price'])
  })
})

describe('the columns of each group', () => {
  // The Products page: 5 filters and 8, each with a wide one, and 3.
  const products = [[1, 1, 1, 1, 2], [1, 1, 1, 1, 1, 1, 1, 2], [1, 1, 1]]
  it('the fewest rows that fit, all groups about equally high', () => {
    expect(groupColumns(products, 2400)).toEqual([3, 5, 2]) // two rows on a very wide screen
    expect(groupColumns(products, 1830)).toEqual([2, 3, 1]) // three rows on 1920 px
    expect(groupColumns(products, 1190)).toEqual([2, 3, 1]) // and down to 1280 px
    expect(groupColumns(products, 870)).toEqual([1, 2, 1])
  })
  it('without the room for one column each, or when they stand lower under each other, the groups wrap', () => {
    expect(groupColumns(products, 500)).toBeNull()
    expect(groupColumns([[1, 1, 1], [1, 1, 1, 1, 1, 1, 2], [1, 1, 1]], 710)).toBeNull()
    expect(groupColumns([[1], [1], [1], [1], [1], [1]], 1190)).toBeNull()
  })
  it('a wide filter counts for two, and for one where there is one column', () => {
    expect(groupColumns([[1, 2]], 600)).toEqual([3])
    expect(groupColumns([[2]], 200)).toEqual([1])
  })
})

describe('Find a filter', () => {
  const filters = [list('sells', 'f', 'Fulfilment', [], ['FBA', 'FBM']), list('sells', 'v', 'Variation mapping', [], ['Derived']), list('money', 's', 'Stock', [], ['Qualità'])]
  const keys = (query: string) => findFilters(filters, query).map((filter) => filter.key)
  it('finds by any part of the name, in any order, big or small letters', () => {
    expect(keys('')).toEqual(['f', 'v', 's'])
    expect(keys('MAPP var')).toEqual(['v'])
  })
  it('no name has it: the filters that offer it', () => {
    expect(keys('fba')).toEqual(['f'])
    expect(keys('qualita')).toEqual(['s'])
    expect(keys('xyz')).toEqual([])
  })
})

describe('the F key', () => {
  /** A stand-in for an element: `closest` answers for the selectors that name one of `is`. */
  const element = (...is: string[]) => ({ closest(selector: string) { return is.some((one) => selector.includes(one)) ? this : null } })
  const page = element()
  const inside = { contains: () => true, closest: () => null }
  const key = (target: unknown, more: object = {}) => ({ key: 'f', ctrlKey: false, metaKey: false, altKey: false, defaultPrevented: false, target, ...more })
  const works = (target: unknown, more?: object, at: object = {}) => isFilterKey(key(target, more), inside, { onPage: false, modalOpen: false, ...at })
  it('works from the page and from a button of the toolbar, with a big F too', () => {
    expect(works(page, {}, { onPage: true })).toBe(true)
    expect(works(element('[role="button"]'))).toBe(true)
    expect(works(page, { key: 'F' })).toBe(true)
  })
  it('never in a field, a cell, a list or behind a window', () => {
    expect(works(element('textarea'))).toBe(false)
    expect(works(element('.ag-row'))).toBe(false)
    expect(works(element('[role="gridcell"]'))).toBe(false)
    expect(works(element('[role="listbox"]'))).toBe(false)
    expect(works(page, {}, { modalOpen: true })).toBe(false)
  })
  it('leaves Ctrl F, a held key and a key that somebody used alone', () => {
    expect(works(page, { ctrlKey: true })).toBe(false)
    expect(works(page, { repeat: true })).toBe(false)
    expect(works(page, { defaultPrevented: true })).toBe(false)
    expect(works(page, { key: 'g' })).toBe(false)
  })
  it('G then F is the app\'s own way to another page, not the bar', () => {
    expect(works(page, {}, { onPage: true, afterG: true })).toBe(false)
    expect(works(page, {}, { onPage: true, afterG: false })).toBe(true)
  })
})

describe('Escape', () => {
  it('closes the list first, then the bar; in the grid it is the grid\'s own', () => {
    expect(escapeStep({ list: true, open: true, inGrid: false })).toBe('list')
    expect(escapeStep({ list: false, open: true, inGrid: false })).toBe('bar')
    expect(escapeStep({ list: false, open: true, inGrid: true })).toBeNull()
    expect(escapeStep({ list: false, open: false, inGrid: false })).toBeNull()
  })
})

describe('what is drawn', () => {
  const state = (filters: BarFilter[], more: Partial<FilterBarState> = {}): FilterBarState => ({
    groups: GROUPS, filters, on: filtersThatAreOn(GROUPS, filters), open: false, phone: false, id: 'bar', list: null, setList: () => {}, sheet: false, setSheet: () => {}, find: '', setFind: () => {},
    button: createRef<HTMLButtonElement>(), panel: createRef<HTMLElement>(), findBox: createRef<HTMLInputElement>(), toButton: () => {}, toggle: () => {}, close: () => {}, escape: () => false, onClear: () => {}, saveView: undefined, ...more,
  })
  const three = [list('sells', 'c', 'Channel', ['EBAY']), list('sells', 'm', 'Missing on'), list('money', 's', 'Stock', ['EBAY']), price('50', '150')]
  it('closed without a filter: the button alone, no row', () => {
    const bar = state([list('sells', 'c', 'Channel')])
    expect(render(h(FiltersRow, { bar }))).toBe('')
    expect(render(h(FiltersButton, { bar }))).toMatch(/aria-label="Filters"[^>]*aria-expanded="false"/)
  })
  it('closed with filters: only those, each with its cross, and the number on the button', () => {
    const bar = state(three), html = render(h(FiltersRow, { bar }))
    expect(html.match(/aria-label="Remove the filter [^"]+"/g)).toEqual(['aria-label="Remove the filter Channel"', 'aria-label="Remove the filter Stock"', 'aria-label="Remove the filter Price"'])
    expect(html).not.toContain('Missing on')
    expect(html).toContain('Clear all')
    expect(render(h(FiltersButton, { bar }))).toContain('aria-label="Filters, 3 on"')
  })
  it('closed: words of the page stand before the filters, also when none is on', () => {
    expect(render(h(FiltersRow, { bar: state([list('sells', 'c', 'Channel')]), lead: '3 products from Products' }))).toContain('3 products from Products')
  })
  it('open: every filter in a group with a name, the button points at the bar', () => {
    const bar = state(three, { open: true }), html = render(h(FiltersRow, { bar }))
    expect(html).toMatch(/<section id="bar"[^>]*aria-label="Filters"/)
    expect(html).toMatch(/role="group" aria-labelledby="bar-sells"[^>]*><span id="bar-sells"[^>]*>Where it sells/)
    expect(html.match(/aria-haspopup/g)).toHaveLength(4)
    expect(html).toContain('Clear all 3')
    expect(render(h(FiltersButton, { bar }))).toMatch(/aria-expanded="true" aria-controls="bar"/)
  })
  it('25 filters need nothing new', () => {
    const many = Array.from({ length: 25 }, (_, at) => list(at % 2 ? 'sells' : 'money', `f${at}`, `Filter ${at}`))
    expect(render(h(FiltersRow, { bar: state(many, { open: true }) })).match(/aria-haspopup/g)).toHaveLength(25)
  })
  it('a phone: one button with the number, and what the page puts at the end', () => {
    const html = render(h(FiltersRow, { bar: state(three, { phone: true }), phoneEnd: 'Views' }))
    expect(html).toContain('Filters (3)')
    expect(html).toContain('Views')
  })
})
