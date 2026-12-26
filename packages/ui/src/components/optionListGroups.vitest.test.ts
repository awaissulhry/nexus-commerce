/** Options with a `group` (2026-12-24): a heading with one tick for the whole group; a search shows one flat list. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { OptionList, nextGroupSelection, optionSections, type OptionListItem } from './OptionList'

const MARKETS: OptionListItem[] = [
  { value: 'IT', label: 'Italy', group: 'Europe' },
  { value: 'US', label: 'United States', group: 'America' },
  { value: 'DE', label: 'Germany', group: 'Europe' },
]
const html = (props: Partial<Parameters<typeof OptionList>[0]> = {}) =>
  renderToStaticMarkup(createElement(OptionList, { options: MARKETS, value: [], onChange: () => {}, ...props }))

describe('nextGroupSelection', () => {
  it('picks what is missing and keeps the picks of other groups', () => {
    expect(nextGroupSelection(['US', 'DE'], ['IT', 'DE'])).toEqual(['US', 'DE', 'IT'])
  })
  it('takes the group away only when all of it was picked', () => {
    expect(nextGroupSelection(['US', 'IT', 'DE'], ['IT', 'DE'])).toEqual(['US'])
  })
})

describe('optionSections', () => {
  it('a group once, where it first appears', () => {
    expect(optionSections(MARKETS).map((s) => [s.group, s.options.map((o) => o.value)])).toEqual([['Europe', ['IT', 'DE']], ['America', ['US']]])
  })
  it('options without a group stay at their place, side by side', () => {
    const mixed = [{ value: '*', label: 'All' }, { value: 'x', label: 'X' }, ...MARKETS, { value: 'z', label: 'Z' }]
    expect(optionSections(mixed).map((s) => [s.group, s.options.length])).toEqual([[null, 2], ['Europe', 2], ['America', 1], [null, 1]])
  })
})

describe('OptionList with groups', () => {
  it('draws one heading per group, with how many it holds, over its own options', () => {
    const out = html({ value: ['IT', 'DE'] })
    expect(out.match(/role="group"/g)).toHaveLength(2)
    expect(out).toContain('role="group" aria-label="Europe"')
    expect(out).toMatch(/nds-ms-opt group"><input type="checkbox" checked=""\/><span>Europe<span class="nds-ms-count">2<\/span>/)
    expect(out).toMatch(/nds-ms-opt group"><input type="checkbox"\/><span>America/)
    expect(out.indexOf('Italy')).toBeLessThan(out.indexOf('Germany'))
    expect(out.indexOf('Germany')).toBeLessThan(out.indexOf('United States'))
  })
  it('a search shows one flat list: no heading', () => {
    const out = html({ initialQuery: 'ger' })
    expect(out).toContain('Germany')
    expect(out).not.toContain('role="group"')
  })
  it('a list that keeps a minimum has headings without a tick', () => {
    const out = html({ value: ['IT'], minSelected: 1 })
    expect(out).toContain('<div class="nds-ms-opt group"><span>Europe')
    expect(out.match(/type="checkbox"/g)).toHaveLength(3)
  })
  it('no group on any option: the list as it was', () => {
    const plain = MARKETS.map(({ group: _group, ...o }) => o)
    const out = html({ options: plain })
    expect(out).not.toContain('group')
    expect(out).toBe('<div><label class="nds-ms-opt all"><input type="checkbox"/><span>Select all</span></label>'
      + plain.map((o) => `<label class="nds-ms-opt"><input type="checkbox"/><span>${String(o.label)}</span></label>`).join('') + '</div>')
  })
})
