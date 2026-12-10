import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { SuggestField, suggestListShown } from './SuggestField'

/** 2026-12-10 — Outbound v2 scan box (boards O01/O02): a search box whose matches open below it. */

const noop = () => {}

describe('suggestListShown', () => {
  it('shows while there are words and matches, or an empty text to say', () => {
    expect(suggestListShown('', [1], 'none')).toBe(false)
    expect(suggestListShown('  ', [1], null)).toBe(false)
    expect(suggestListShown('13-', [1], null)).toBe(true)
    expect(suggestListShown('13-', [], 'No order or SKU matches yet')).toBe(true)
    expect(suggestListShown('13-', [], null)).toBe(false)
    expect(suggestListShown('13-', [1], null, false)).toBe(false)
  })
})

describe('SuggestField markup', () => {
  it('is a DS small field with its icon, named, and a closed combobox while empty', () => {
    const html = renderToStaticMarkup(createElement(SuggestField, {
      value: '', onChange: noop, items: [], ariaLabel: 'Scan or type an order number', placeholder: 'Scan order', leadingIcon: createElement('i'),
    }))
    expect(html).toContain('<span class="nds-suggest">')
    expect(html).toContain('class="nds-field sm nds-suggest-field"')
    expect(html).toContain('<span class="lead"><i></i></span>')
    expect(html).toMatch(/<input[^>]*type="search"[^>]*role="combobox"[^>]*aria-label="Scan or type an order number"[^>]*aria-autocomplete="list"[^>]*aria-expanded="false"/)
    expect(html).not.toContain('aria-controls')
    expect(html).toContain('placeholder="Scan order"')
  })
  it('has an empty polite status in the page while closed (the note is said there when the list shows)', () => {
    const html = renderToStaticMarkup(createElement(SuggestField, { value: '', onChange: noop, items: [], ariaLabel: 'Scan', note: 'No order or SKU matches yet' }))
    expect(html).toContain('<span class="nds-suggest-status" role="status" aria-live="polite"></span>')
  })
})
