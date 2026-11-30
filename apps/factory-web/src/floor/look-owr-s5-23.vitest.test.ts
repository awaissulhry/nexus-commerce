import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { catalogueFor, createTranslator, messagesFor } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { NO_FIND } from './chat/model'
import { FindBar } from './chat/view/FindBar'

/**
 * owr-s5-23 — the floor's look round 4 leftovers (look/S5.md rows named per block). Written, run at the end (Owner rule "checks only at
 * the end"). Made-up codes and names only.
 */

const src = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const draw = (element: ReactElement, namespaces: readonly string[] = ['floor', 'floor-basket', 'floor-chat']) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', [...namespaces]) }, element))
const chatT = createTranslator('en', catalogueFor('en', 'floor-chat', 'office'))

describe('step 1 — the 834 tablet\'s tab row: all SIX tabs whole on one line (S5-10 (1), S5-11 (1))', () => {
  const phone = src('./frame/phone.css')

  it('a tab is P\'s size: 17 px words and a 24 px icon (P v2.css:278-279), not the floor tier\'s 18 px / 28 px — still 56 px high', () => {
    expect(phone).toMatch(/\.fw-ftabs \.fw-ftab \{\n {2}flex: none;\n {2}min-height: 56px;\n {2}padding: 0 var\(--nds-space-20\);\n {2}border-width: 2px;\n {2}font-size: 17px;/)
    expect(phone).toContain('.fw-ftabs .fw-ftab .nds-floor-icon {\n  width: 24px;\n  height: 24px;\n}')
  })

  it('the row stands 16 px in from the frame\'s edge (P `.fl-nav{padding:10px 16px 0}`), one class above the DS banner\'s rule', () => {
    expect(phone).toContain('@container nds-floor-frame (min-width: 760px) {\n  .fw-floor-phone > .nds-floor-frame-banner {\n    padding: var(--nds-space-10) var(--nds-space-16) 0;\n  }\n}')
  })

  it('owr-s5-20 step 6\'s one row stays: no wrap, its own scroll, under 900 px gap 6 and padding 0 12 (P q-floor.css:33-34)', () => {
    expect(phone).toContain('.fw-ftabs {\n  display: flex;\n  flex-wrap: nowrap;\n  overflow-x: auto;')
    expect(phone).toContain('@container nds-floor-frame (max-width: 899.98px) {\n  .fw-ftabs {\n    gap: var(--nds-space-6);\n  }\n  .fw-ftabs .fw-ftab {\n    gap: var(--nds-space-8);\n    padding: 0 var(--nds-space-12);')
  })

  it('a phone-wide frame keeps no tab row (no sideways scroll at 360 / 390 / 430: the bottom bar instead)', () => {
    expect(phone).toMatch(/@container nds-floor-frame \(max-width: 759\.98px\) \{\n {2}\.fw-ftabs \{\n {4}display: none;/)
  })
})

describe('step 2 — the floor chat\'s Find box shows ONE × while a word is typed (S5-3b (2), S5-2)', () => {
  const css = src('./chat/chat.css')

  it('the browser\'s own clear of a search box is hidden (its own rule); the box keeps its search role', () => {
    expect(css).toContain('.fw-fchat .nds-field.fw-fchat-q > input::-webkit-search-cancel-button {\n  -webkit-appearance: none;\n  appearance: none;\n  display: none;\n}')
    // its own rule: never in a list with another selector a browser could refuse
    expect(css).not.toMatch(/,\s*\n?\.fw-fchat \.nds-field\.fw-fchat-q > input::-webkit-search-cancel-button/)
    expect(draw(createElement(FindBar, { query: NO_FIND, writers: [], t: chatT, onFind: () => undefined }))).toContain('type="search"')
  })

  it('typed: the bar\'s ONE × "Clear the search"; nothing typed and nothing picked: no ×', () => {
    const typed = draw(createElement(FindBar, { query: { ...NO_FIND, q: 'late' }, writers: [], t: chatT, onFind: () => undefined }))
    expect(typed.match(/fw-fchat-x/g)).toHaveLength(1)
    expect(typed.match(/lucide-x(?![\w-])/g)).toHaveLength(1)
    expect(draw(createElement(FindBar, { query: NO_FIND, writers: [], t: chatT, onFind: () => undefined }))).not.toContain('fw-fchat-x')
  })
})
