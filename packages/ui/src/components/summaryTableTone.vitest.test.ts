import { createElement as h } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { SummaryTable } from './SummaryTable'

/** ISR v2 (board S03): a totals row and a row kept apart. */
describe('SummaryTable row tone', () => {
  it('marks a row with its tone; a plain row has none', () => {
    const html = render(h(SummaryTable, {
      label: 'By location', columns: ['Where', 'On hand'],
      rows: [{ id: 'a', cells: ['IT', '5'] }, { id: 't', cells: ['Own total', '5'], tone: 'total' }, { id: 'f', cells: ['Amazon FBA', '3'], tone: 'muted' }],
    }))
    expect(html).toContain('<tr><td')
    expect(html).toContain('<tr data-tone="total">')
    expect(html).toContain('<tr data-tone="muted">')
  })
})
