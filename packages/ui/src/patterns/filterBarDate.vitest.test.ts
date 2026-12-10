import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FilterBar, dateWords, filterSummary, filtersOn, type FilterDimension } from './FilterBar'

/** 2026-12-10 — Outbound v2 tracking (board O23): the `date` kind, "Queued from" … "to" as two one-day fields. */

const noop = () => {}
const window = (from: string, to: string): FilterDimension[] => [
  { key: 'from', label: 'Queued from', kind: 'date', value: from, onChange: noop, max: to },
  { key: 'to', label: 'to', kind: 'date', value: to, onChange: noop, min: from },
]
const render = (dims: FilterDimension[]) =>
  renderToStaticMarkup(createElement(FilterBar, { layout: 'inline', dimensions: dims, activeCount: filtersOn(dims), onClear: noop }))
const labelIdOf = (html: string, words: string) => html.match(new RegExp(`<span class="flbl" id="([^"]+)">${words}</span>`))?.[1]

describe('a date field', () => {
  it('counts when it holds a day, and says the day in the summary', () => {
    expect(filtersOn(window('', ''))).toBe(0)
    expect(filtersOn(window('2026-12-01', ''))).toBe(1)
    expect(filtersOn(window('2026-12-01', '2026-12-09'))).toBe(2)
    expect(filterSummary(window('2026-12-01', ''))).toBe('Queued from: 1 Dec 2026')
    expect(filterSummary(window('2026-12-01', '2026-12-09'))).toBe('Queued from: 1 Dec 2026 · to: 9 Dec 2026')
  })

  it('dateWords: an ISO day as words; anything else as it is', () => {
    expect(dateWords('2026-01-31')).toBe('31 Jan 2026')
    expect(dateWords('soon')).toBe('soon')
  })

  it('is the board\'s small DS field with a native date box, named by its label', () => {
    const html = render(window('2026-12-01', ''))
    const id = labelIdOf(html, 'Queued from')
    expect(id).toBeTruthy()
    expect(html).toContain(`<span class="nds-field sm"><input type="date" aria-labelledby="${id}" value="2026-12-01"/></span>`)
    expect(labelIdOf(html, 'to')).toBeTruthy()
  })

  it('keeps the window in order: "from" takes nothing after "to", "to" nothing before "from"', () => {
    const html = render(window('2026-12-01', '2026-12-09'))
    expect(html).toMatch(/type="date" aria-labelledby="[^"]+" max="2026-12-09" value="2026-12-01"/)
    expect(html).toMatch(/type="date" aria-labelledby="[^"]+" min="2026-12-01" value="2026-12-09"/)
  })
})
