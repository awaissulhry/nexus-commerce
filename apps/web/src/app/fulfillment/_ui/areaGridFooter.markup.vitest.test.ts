/** AreaGridFooter (ISR v2 Addendum 1): "1–50 of 63" · pager · rows per page 25/50/100/200 · "?", server markup. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AreaGridFooter, rangeWords } from './AreaGridFooter'

const noop = () => {}
const HINTS = [{ keyLabel: '/', label: 'Search' }, { keyLabel: 'j', label: 'Next row' }]

describe('rangeWords', () => {
  it('first–last of total; the last page stops at the total', () => {
    expect(rangeWords(0, 50, 63)).toBe('1–50 of 63')
    expect(rangeWords(50, 50, 63)).toBe('51–63 of 63')
    expect(rangeWords(0, 25, 1204)).toBe('1–25 of 1,204')
  })
  it('nothing matches: "0 of 0"; not read: "—"', () => {
    expect(rangeWords(0, 50, 0)).toBe('0 of 0')
    expect(rangeWords(0, 50, null)).toBe('—')
  })
})

describe('AreaGridFooter', () => {
  const render = (total: number) =>
    renderToStaticMarkup(createElement(AreaGridFooter, { offset: 0, pageSize: 50, total, onPage: noop, onPageSize: noop, hints: HINTS }))

  it('the DS sheet footer: the count, the pager with rows per page, the "?" at the far right', () => {
    const out = render(63)
    expect(out).toContain('nds-grid-sheetfoot')
    expect(out).toContain('1–50 of 63')
    expect(out).toContain('Rows per page')
    expect(out).toContain('aria-label="Show the keyboard shortcuts"')
    expect(out.lastIndexOf('nds-grid-sheet-help')).toBeGreaterThan(out.indexOf('Rows per page'))
  })

  it('one page: the count and the "?", no pager (the DS footer draws pages only when there are several)', () => {
    const out = render(12)
    expect(out).toContain('1–12 of 12')
    expect(out).not.toContain('Rows per page')
    expect(out).toContain('nds-grid-sheet-help')
  })
})
