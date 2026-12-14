import { readFileSync } from 'node:fs'
import { createElement as h, type ReactNode } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BarList } from './BarList'
import { barListView } from './barListModel'

/** B-W2b-09 — BarList: bars for categories, the value written, stacked parts, a drill-down; a table to a screen reader. */
const pct = (n: number) => `${n.toFixed(1)} %`
const Link = ({ href, children, ...rest }: { href: string; children?: ReactNode }) => h('a', { href, ...rest }, children)

describe('barListView', () => {
  it('scales to the largest value (or the given end) and leaves unknown values without a bar', () => {
    const view = barListView([{ id: 'a', value: 10 }, { id: 'b', value: 40 }, { id: 'c', value: null }])
    expect(view.bars.map((bar) => [bar.known, bar.width])).toEqual([[true, 25], [true, 100], [false, 0]])
    expect(barListView([{ id: 'a', value: 10 }], { max: 50 }).bars[0]!.width).toBe(20)
  })
  it('draws a loss left of a 0 line', () => {
    const view = barListView([{ id: 'a', value: -10 }, { id: 'b', value: 30 }])
    expect(view.zero).toBe(25)
    expect(view.bars[0]).toMatchObject({ left: 0, width: 25 })
    expect(view.bars[1]).toMatchObject({ left: 25, width: 75 })
  })
  it('splits a stacked bar by its parts in the legend order', () => {
    const view = barListView([{ id: 'r', value: 12, parts: { d60: 4, d30: 8, d90: null } }], { keys: ['d30', 'd60', 'd90'] })
    expect(view.bars[0]!.parts.map((part) => [part.id, part.index])).toEqual([['d30', 0], ['d60', 1]])
  })
})

describe('BarList', () => {
  it('is a table with a caption, the value written, and a drill-down button', () => {
    const html = render(h(BarList, { label: 'Margin by customer', format: pct, active: 'c1', onPick: () => {}, items: [{ id: 'c1', label: 'Rossi Moto', sub: '4 orders', value: 18.2, tone: 'warning' }, { id: 'c2', label: 'Bianchi', value: null }] }))
    expect(html).toContain('<caption class="nds-vh">Margin by customer</caption>')
    expect(html).toContain('18.2 %')
    expect(html).toContain('aria-pressed="true"')
    expect(html).toContain('aria-label="Show Rossi Moto: 18.2 %"')
    expect(html).toContain('aria-label="Show Bianchi: —"')
  })
  it('says a stacked bar’s parts after its value, with the legend', () => {
    const html = render(h(BarList, { label: 'Overdue', format: (n: number) => `€${n}`, keys: [{ id: 'd30', label: '0–30 days' }, { id: 'd60', label: '31–60 days', tone: 'warning' }], items: [{ id: 'r', label: 'Rossi', value: 12400, parts: { d30: 8000, d60: 4400 }, href: '/sales/customers/r' }], linkAs: Link }))
    expect(html).toContain(' (0–30 days: €8000; 31–60 days: €4400)')
    expect(html).toContain('pattern-1')
    expect(html).toContain('href="/sales/customers/r"')
  })
  it('says the empty words', () => {
    expect(render(h(BarList, { label: 'x', format: pct, items: [], labels: { empty: 'Niente da mostrare' } }))).toContain('Niente da mostrare')
  })
})

describe('a name reads whole in two lines (glitch hunt V12-P04#3)', () => {
  it('each name carries its whole words in a title', () => {
    const html = render(h(BarList, { label: 'Area', format: pct, onPick: () => {}, items: [{ id: 'b', label: 'SEED-LEA-110 · no colour', value: 1.3 }] }))
    expect(html).toContain('<span class="nds-barlist-label" title="SEED-LEA-110 · no colour"><button')
  })
  it('the name and its drill-down button take up to two lines, then "…"', () => {
    const css = readFileSync(new URL('./bar-list.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.nds-barlist-label,\s*\.nds-barlist-pick \{[^}]*-webkit-line-clamp: 2;[^}]*overflow: hidden;/)
    expect(css).not.toMatch(/\.nds-barlist-(label|pick) \{[^}]*white-space: nowrap/)
  })
})

describe('series tones cat-1 … cat-6 (D1 data-viz palette)', () => {
  it('a row, a part and a legend swatch take the series class', () => {
    const html = render(h(BarList, { label: 'By carrier', format: pct, keys: [{ id: 'a', label: 'Morning', tone: 'cat-1' }, { id: 'b', label: 'Afternoon', tone: 'cat-2' }], items: [{ id: 'brt', label: 'BRT', value: 10, tone: 'cat-3', parts: { a: 6, b: 4 } }] }))
    expect(html).toContain('nds-barlist-row tone-cat-3')
    expect(html).toContain('nds-barlist-part tone-cat-1')
    expect(html).toContain('nds-barlist-swatch tone-cat-2')
  })
  it('every series tone fills from its --nds-viz-cat role', () => {
    const css = readFileSync(new URL('./bar-list.css', import.meta.url), 'utf8')
    for (let i = 1; i <= 6; i++) expect(css).toContain(`.tone-cat-${i}.nds-barlist-swatch { background-color: var(--nds-viz-cat-${i}); }`)
  })
})

describe('a row with no value (Outbound visual pass, board O30 "Default carrier — not counted")', () => {
  it('says the row\'s own words when given, else the list\'s "—"; the track is a dashed outline', () => {
    const html = render(h(BarList, { label: 'Rules', format: String, items: [
      { id: 'a', label: 'Rule', value: 4 },
      { id: 'def', label: 'Default carrier', value: null, valueText: 'not counted' },
      { id: 'x', label: 'Other', value: null },
    ] }))
    expect(html).toMatch(/is-unknown[^]*not counted/)
    expect(html).toContain('<span class="nds-barlist-value">—</span>')
    const css = readFileSync(new URL('./bar-list.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.nds-barlist-row\.is-unknown \.nds-barlist-track \{[^}]*1px dashed var\(--nds-border\)/)
  })
})
