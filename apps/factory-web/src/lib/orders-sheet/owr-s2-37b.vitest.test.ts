import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../i18n/messages'
import { I18nProvider } from '../i18n/provider'
import { SheetFilterTabs } from './view/OrdersSheet'

/**
 * owr-s2-37b step 3 (look round 6, S2-23a phone; prototype v2.css:426-427 `.tabrow{display:flex;align-items:flex-end;gap:12px}`
 * `.tabrow .tabs{flex:1;border-bottom:0;min-width:0}` `.viewsw{margin-bottom:6px;flex:none}`, base.css:177 `.tabs{overflow-x:auto}`):
 * the tab row is ONE row at every width — on a phone the tabs scroll sideways in their own room and the door's "Sheet · List" stays at
 * their right (the office List on a phone; was a row of its own under the tabs).
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const rule = (css: string, selector: string): string => {
  const at = css.indexOf(`${selector} {`)
  expect(at, selector).toBeGreaterThanOrEqual(0)
  return css.slice(at, css.indexOf('}', at))
}

describe('the tab row: tabs and the view switch in ONE row', () => {
  const css = read('./orders-sheet.css')

  it('the row never wraps; the tabs take the room left and scroll in it; the switch keeps its width at the right', () => {
    const row = rule(css, '.fw-osh-tabrow')
    expect(row).toMatch(/display:\s*flex/)
    expect(row).not.toMatch(/flex-wrap:\s*wrap/)
    expect(row).toMatch(/gap:\s*var\(--nds-space-12\)/)
    // gh-s1-visual (V03-P22): the tabs sit in the design system's scroll strip (its fade + arrow); the strip takes the room left.
    const tabs = rule(css, '.fw-osh-tabrow > .nds-tabs-scroller')
    expect(tabs).toMatch(/flex:\s*1 1 0;/)
    expect(tabs).toMatch(/min-width:\s*0/)
    expect(tabs).not.toContain('20rem')
    expect(rule(css, '.fw-osh-tabrow .nds-tabs.scrollable')).toMatch(/overflow-x:\s*auto/)
    const view = rule(css, '.fw-osh-switch')
    expect(view).toMatch(/flex:\s*none/)
    expect(view).toMatch(/margin-left:\s*auto/)
  })

  it('the switch is drawn beside the tabs, inside the same row (after them), only when the door hands one', () => {
    const filters = { items: [{ id: 'all', words: 'All', count: 10 }, { id: 'drafts', words: 'Drafts', count: 0 }], active: 'all', onPick: () => undefined }
    const draw = (end: boolean) =>
      renderToStaticMarkup(
        createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['orders-sheet']) }, createElement(SheetFilterTabs, { filters, ...(end ? { filtersEnd: createElement('span', { className: 'probe-switch', children: 'Sheet · List' }) } : {}) })),
      )
    const html = draw(true)
    expect(html.startsWith('<div class="fw-osh-tabrow">')).toBe(true)
    expect(html).toContain('<span class="fw-osh-switch"><span class="probe-switch">Sheet · List</span></span></div>')
    expect(html.indexOf('nds-tabs')).toBeLessThan(html.indexOf('fw-osh-switch'))
    expect(draw(false)).not.toContain('fw-osh-switch')
  })
})
