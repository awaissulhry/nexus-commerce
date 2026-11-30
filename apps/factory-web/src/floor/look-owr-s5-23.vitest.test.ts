import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { catalogueFor, createTranslator, messagesFor } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { EVERYBODY } from './chat/api'
import { BASKET_ID, CASES } from './chat/fixtures'
import { NO_FIND } from './chat/model'
import { FindBar } from './chat/view/FindBar'
import { FloorChatView, SHARED_NAMESPACES, type FloorChatViewModel } from './chat/view/FloorChatView'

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

describe('step 3 — a basket\'s name in the chat list row, the chat head and a found message\'s row is in the MONO face (S5-2 (5), S5-3)', () => {
  const css = src('./chat/chat.css')
  const page = (view: FloorChatViewModel) => draw(createElement(FloorChatView, { model: view, onAction: () => undefined }), ['floor', 'floor-chat', 'floor-help2', 'floor-machine', 'floor-basket', ...SHARED_NAMESPACES])

  it('ONE rule sets the mono face on the three places (P chat.js:187 `<span class="mono">`); "Floor · everybody" is never one of them', () => {
    expect(css).toContain(".fw-fchat .fw-cp-row[data-chat]:not([data-chat='everybody']) .fw-cp-r1 > b,\n.fw-fchat-conv[data-basket='true'] .fw-cp-htitle,\n.fw-fchat .fw-fchat-bname {\n  font-family: var(--nds-font-mono);\n}")
    // the CSS names the everybody chat's key as the page does
    expect(EVERYBODY).toBe('everybody')
  })

  it('the list: a basket\'s row carries its chat key and its name in the row\'s <b> (the rule\'s subject); everybody\'s row its own key', () => {
    const html = page(CASES.list)
    expect(html).toMatch(new RegExp(`data-chat="${BASKET_ID}"[^>]*>.*?<span class="fw-cp-r1"><b class="fw-cp-ell">B-0405</b>`))
    expect(html).toContain('data-chat="everybody"')
  })

  it('a basket\'s chat: its section says data-basket and the head\'s title is the name; Floor · everybody\'s section does not', () => {
    const basket = page(CASES.chat)
    expect(basket).toContain('<section class="fw-fchat-conv" data-basket="true"')
    expect(basket).toMatch(/class="fw-cp-htitle">B-0405/)
    expect(page(CASES.everybody)).not.toContain('data-basket=')
    expect(page(CASES.list)).not.toContain('data-basket=')
  })

  it('found messages: the basket\'s hit names it in the mono face; the everybody hit and the chats found by name keep the plain face', () => {
    const html = page(CASES.listSearch)
    expect(html).toContain('<b class="fw-cp-ell fw-fchat-bname">B-0405</b>')
    expect(html.match(/fw-fchat-bname/g)).toHaveLength(1)
    expect(html).toContain('<b class="fw-cp-ell">Floor · everybody</b>')
  })
})

describe('step 4 — Steps › Choose: the rows in ONE card, the basket\'s name bold at P\'s 17 px (W-94 (1b))', () => {
  const css = src('./basket/basket.css')
  const view = src('./basket/steps/view/StepsWindowView.tsx')

  it('the card (P `.fwho{gap:0;padding:4px 14px}`) one class above `.fw-bk-card`, whatever the order of the rules', () => {
    expect(css).toContain('.fw-bk-card.fw-bk-who {\n  gap: 0;\n  padding: var(--nds-space-4) var(--nds-space-14);\n}')
    expect(view).toContain('<div className="fw-bk-card fw-bk-who" role="group" aria-label={tb(\'steps.choose\')}>')
  })

  it('a row is a line in the card (P `.fwrow`): no box, a thin line above all but the first, 64 px high, 17 px words', () => {
    expect(css).toContain(
      '.fw-bk-wrow {\n  display: flex;\n  align-items: center;\n  gap: var(--nds-space-12);\n  width: 100%;\n  min-height: 4rem;\n  padding: var(--nds-space-8) 0;\n  border: 0;\n  border-top: 1px solid var(--nds-border-subtle);\n  background: none;\n  color: var(--nds-text);\n  font: inherit;\n  font-size: 17px;\n  cursor: pointer;\n}',
    )
    expect(css).toContain('.fw-bk-wrow:first-child {\n  border-top: 0;\n}')
    expect(css).toContain('@media (max-width: 379.98px) {\n  .fw-bk-wrow {\n    gap: var(--nds-space-10);\n  }\n}')
  })

  it('the chosen row is not framed: only its tick fills (P `.fwrow[aria-pressed="true"] .tk`)', () => {
    expect(css).not.toMatch(/\.fw-bk-wrow\[aria-pressed='true'\] \{/)
    expect(css).toContain(".fw-bk-wrow[aria-pressed='true'] .fw-bk-tk {\n  border-color: var(--nds-primary);\n  background: var(--nds-primary);")
  })

  it('the name takes the row\'s 17 px in the floor\'s basket face: mono and bold (`fw-bk-code`, as P `<b class="mono">`)', () => {
    expect(css).toContain('.fw-bk-code {\n  font-family: var(--nds-font-mono);\n  font-weight: var(--nds-font-weight-bold);\n}')
    expect(view).toContain('<bdi className="fw-bk-code">{name}</bdi>')
    expect(css).not.toMatch(/\.fw-bk-wrow-t[^{]*\{[^}]*font-size/)
  })
})

describe('step 5 — the section headings of the Will be late and Handover note windows at P\'s size (W-90 (h))', () => {
  const basket = src('./basket/basket.css')
  const hand = src('./leader/handover.css')

  it('a floor window\'s section heading is the floor body size (P `.b` in `#modal-root{font-size:var(--d-body)}` = 18 px), semibold', () => {
    expect(basket).toContain('.fw-bk-fs-b {\n  margin: 0;\n  font-size: var(--nds-density-font-body);\n  font-weight: var(--nds-font-weight-semibold);\n}')
    expect(basket).not.toMatch(/\.fw-bk-fs-b \{[^}]*--nds-density-font-label/)
    expect(src('./basket/leader/LateWindow.tsx')).toContain('<p className="fw-bk-fs-b">{tb(\'late.howLate\')}</p>')
    expect(src('./basket/leader/LateWindow.tsx')).toContain('<p className="fw-bk-fs-b">{tb(\'late.why\')}</p>')
  })

  it('Will be late: its parts 14 px apart (P `.mbody{gap:14px}`) and \'Why?\' 14 px more before it (P `style="margin-top:14px"`)', () => {
    expect(basket).toContain('.fw-floor-dialog-body.fw-bk-late {\n  display: grid;\n  gap: var(--nds-space-14);\n}')
    expect(basket).toContain('.fw-bk-late > .fw-bk-fs-b ~ .fw-bk-fs-b {\n  margin-top: var(--nds-space-14);\n}')
    expect(src('./basket/leader/LateWindow.tsx')).toContain('<div className="fw-floor-dialog-body fw-bk-late">')
  })

  it('the handover window\'s heading is the same: 18 px, semibold (it was bold)', () => {
    expect(hand).toContain('.fw-hand-what {\n  margin: 0;\n  font-size: var(--nds-density-font-body);\n  font-weight: var(--nds-font-weight-semibold);\n}')
    expect(src('./leader/view/HandoverWindowView.tsx')).toContain('<p className="fw-hand-what">{t(\'what\')}</p>')
  })
})

describe('step 7 — the room above Will be late\'s note and the handover\'s Save, as the prototype (W-90 (h))', () => {
  it('Will be late: the note 12 px more below the reasons (P `.fq-n` style="margin-top:12px"), over its own margin 0', () => {
    expect(src('./basket/basket.css')).toContain('.fw-bk-late > .fw-bk-steps-note {\n  margin-top: var(--nds-space-12);\n}')
    expect(src('./basket/leader/LateWindow.tsx')).toContain('<p className="fw-bk-steps-note is-start">')
  })

  it('the handover: Save 14 px more below the words (P `.bigbtn.t-purple` style="margin-top:14px")', () => {
    expect(src('./leader/handover.css')).toContain('.nds-floor-btn.fw-hand-save {\n  margin-top: var(--nds-space-14);\n}')
    expect(src('./leader/view/HandoverWindowView.tsx')).toContain('className={`fw-bk-big fw-bk-dept-fill fw-hand-save ${departmentToneClass(\'purple\')}`}')
  })
})
