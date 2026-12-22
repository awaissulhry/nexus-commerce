import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { render } from '../../lib/record-thread/parts/testing'
import { designScreen as orderScreen } from '../customer/orders/record/fixtures'
import { designScreen } from './fixtures'
import { phoneBarOf, portalNavFor } from './nav/portal-nav'
import { initialsOf } from '../../lib/initials/initials' // owr-b-3: moved to the shared lib (both doors)

/**
 * owb-po-lm5 — the portal shell as the prototype draws it (LM.md; look/S1.md row 0; design `ui.js portalShell()`, `railHTML('portal')`,
 * `bottomBar('portal', …)`, css `base.css .brand`): the teal accent, the top bar (logo tile · company · thin line · customer; Chat with
 * its word and a red badge · the bell with a red badge · the letters + the name), the search words, the phone's four tabs with no More
 * (its places in the person menu), the legal foot on one line, the band's Chat · People · ONE primary with its icon. Run through heavy.sh.
 */

const draw = (id: string, locale: 'it' | 'en' = 'en') => {
  const entry = designScreen.cases.find((item) => item.id === id)!
  return renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'portal']) }, createElement(designScreen.view, { model: entry.model })))
}
const css = readFileSync(new URL('./portal-shell.css', import.meta.url), 'utf8')
const CUSTOMER = { can: () => true, kinds: ['CUSTOMER'] as const, prices: true }

describe('owb-po-lm5 — the top bar', () => {
  it('a square logo tile with the company’s first letter, the company’s name, a thin line, the customer — never "portal"', () => {
    const html = draw('customer')
    expect(html).toMatch(/<span class="fw-ptop-mark" aria-hidden="true">[A-Z]<\/span><span class="fw-ptop-name">[^<]+<\/span>/)
    expect(html).toContain('class="fw-ptop-sep"')
    expect(html.indexOf('fw-ptop-sep')).toBeLessThan(html.indexOf('fw-ptop-party'))
    expect(html).not.toMatch(/fw-ptop-name">[^<]* portal</)
  })

  it('Chat WITH its word and a red count badge; a PLAIN bell (owr-s1-4); the letters avatar and the name, no person icon, no chevron', () => {
    const html = draw('customer')
    expect(html).toMatch(/class="[^"]*fw-ptop-chat[^"]*"[^>]*>.*?<span class="fw-ptop-chat-words">Chat<\/span><span class="fw-ptop-badge" aria-hidden="true">2<\/span>/)
    // owr-s1-4 (moved pin; design: the red count is Chat's): no badge on the bell; its name keeps the unread count in words.
    const bell = html.slice(html.indexOf('fw-ptop-bell'), html.indexOf('</span>', html.indexOf('fw-ptop-bell')))
    expect(bell).not.toContain('nds-tbtn-badge')
    expect(css).not.toContain('.fw-ptop-bell .nds-tbtn-badge')
    expect(css).toMatch(/\.fw-ptop-badge \{[^}]*background: var\(--nds-danger\);/)
    expect(html).toMatch(/<span class="fw-pavatar" aria-hidden="true">[A-Z]{1,2}<\/span><span class="fw-pmenu-name">/)
    // N1 (the Owner, 2026-12-17: the bell's pop-up "is off the page on the top side"): the bar's hints are the DS portal ones
    // (measured, below the bell at the top edge), so no inline hint sits above the bar.
    const bar = html.slice(html.indexOf('<header'), html.indexOf('</header>'))
    expect(bar).not.toContain('role="tooltip"')
    expect(bar).toContain('fw-ptop-bell')
    expect(initialsOf('Bianca Brand')).toBe('BB')
    expect(initialsOf('  dario  ')).toBe('D')
  })

  it('N18 (the Owner, 2026-12-17): the eye that hides every amount, before Chat, for a person who sees prices only; the phone keeps it', () => {
    const html = draw('customer')
    const bar = html.slice(html.indexOf('<header'), html.indexOf('</header>'))
    expect(bar).toMatch(/<button type="button" aria-label="Hide amounts" aria-pressed="false" class="nds-tbtn lg fw-ptop-money">/)
    expect(bar.indexOf('fw-ptop-money')).toBeLessThan(bar.indexOf('fw-ptop-chat'))
    expect(bar.indexOf('fw-ptop-chat')).toBeLessThan(bar.indexOf('fw-ptop-bell'))
    expect(draw('customer', 'it')).toContain('aria-label="Nascondi gli importi"')
    expect(draw('supplier')).not.toContain('fw-ptop-money')
    expect(css).not.toContain('fw-ptop-money') // no phone rule hides it: logo · customer · eye · Chat · bell · letters fits 390
  })

  it('the search says "Search your orders… (your PO number works)" (it: voi)', () => {
    expect(draw('customer')).toContain('Search your orders… (your PO number works)')
    expect(draw('customer', 'it')).toContain('Cercate i vostri ordini…')
  })
})

describe('owb-po-lm5 — the teal accent (design `.app.portal.brand`), DS tokens only', () => {
  it('the portal’s primary is teal while it is shown — the rail’s active tile, the primary buttons, the logo tile', () => {
    expect(css).toMatch(/:root:has\(\.fw-portal\) \{\s*--nds-primary: color-mix\(in srgb, var\(--nds-cyan-700\), var\(--nds-green-700\)\);/)
    expect(css).toMatch(/\.dark:has\(\.fw-portal\) \{\s*--nds-primary:/)
    expect(css).toMatch(/\.fw-ptop-mark \{[^}]*background: var\(--nds-primary\);/)
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i)
  })
})

describe('owb-po-lm5 — the phone: four tabs, no More; More’s places in the person menu', () => {
  it('the bar keeps Home · Orders · New order · Account; Products, People and Documents move to the person menu', () => {
    const nav = portalNavFor(CUSTOMER)
    const { bar, moved } = phoneBarOf(nav)
    expect(bar.areas.map((area) => area.id)).toEqual(['home', 'orders', 'account'])
    expect(bar.areas.find((area) => area.id === 'orders')!.sections!.flatMap((section) => section.items).some((item) => item.phone === 'more')).toBe(false)
    expect(moved.map((place) => place.id)).toEqual(expect.arrayContaining(['products', 'people', 'documents']))
    // Nothing is lost: every area of the rail is a tab or a moved place.
    for (const area of nav.areas) expect(bar.areas.some((entry) => entry.id === area.id) || moved.some((place) => place.id === area.id), area.id).toBe(true)
    const shell = readFileSync(new URL('./PortalShell.tsx', import.meta.url), 'utf8')
    expect(shell).toContain('const phonePlaces = useMemo(() => (phone ? phoneBarOf(nav).moved : []), [phone, nav])')
    const view = readFileSync(new URL('./view/PortalShellView.tsx', import.meta.url), 'utf8')
    expect(view).toContain('nav={phoneBar}')
    expect(view).toContain("...(places.length > 0 ? [...places, { id: 'sep-places', separator: true }] : []),")
  })

  it('the phone’s top bar: the logo tile and the customer, Chat’s icon and badge, the bell, the letters — no search icon (owr-s1-4)', () => {
    const phone = css.slice(css.indexOf('@media (max-width: 719px) {'))
    expect(phone).toMatch(/\.fw-ptop-name,\s*\.fw-ptop-sep,\s*\.fw-ptop-chat-words,\s*\.fw-pmenu-name,/)
    // owr-s1-4 (moved pin): the compact search button went ("/" still opens search).
    expect(draw('customer')).not.toContain('fw-ptop-search-compact')
    expect(css).not.toContain('fw-ptop-search-compact')
  })
})

describe('owb-po-lm5 — the legal foot on one line (kept on purpose: law)', () => {
  it('the company block parted by "·", the two links at its end, all in ONE line that may wrap', () => {
    const html = draw('customer')
    expect(html).toMatch(/<footer class="fw-pfoot"><p class="fw-pfoot-line"><span class="fw-pfoot-name">/)
    expect(html.indexOf('fw-pfoot-links')).toBeGreaterThan(html.indexOf('fw-pfoot-part'))
    expect(css).toMatch(/\.fw-pfoot-part::before \{\s*content: ' · ';/)
  })

  // L1 (the look of the next round 2026-12-18, found on the way): at 360 and 390 px in Italian "Condizioni del portale" ran past the
  // screen on every portal page — the two links were one unbreakable line after the company block.
  it('L1: on a phone the two links take a line of their own from its start and wrap between them, in Italian and English', () => {
    const phone = css.slice(css.indexOf('@media (max-width: 719px) {'))
    const links = phone.slice(phone.indexOf('  .fw-pfoot-links {'), phone.indexOf('}', phone.indexOf('  .fw-pfoot-links {')))
    expect(links).toMatch(/display: flex;\s*flex-wrap: wrap;\s*column-gap: var\(--nds-space-16\);\s*margin-left: 0;\s*white-space: normal;/)
    expect(phone).toMatch(/\.fw-pfoot-links a \+ a \{\s*margin-left: 0;\s*\}/)
    // a PC keeps today's line: the links at the company block's end, 16 px apart
    const pc = css.slice(0, css.indexOf('@media (max-width: 719px) {'))
    expect(pc).toMatch(/\.fw-pfoot-links \{\s*margin-left: var\(--nds-space-16\);\s*white-space: nowrap;\s*\}/)
    // the words the rule is for, and the markup it reads: the two links are the span's own children
    for (const [locale, terms] of [['it', 'Condizioni del portale'], ['en', 'Portal terms']] as const) {
      const html = draw('customer', locale)
      expect(html, locale).toMatch(new RegExp(`<span class="fw-pfoot-links" role="navigation"[^>]*><a [^>]*>[^<]+</a><a [^>]*>${terms}</a></span>`))
    }
  })
})

describe('owb-po-lm5 — the band: Chat · People · the ONE primary with its icon', () => {
  it('on an order: the band’s Chat before "Ask for a change…", whose swap icon comes before its words', () => {
    const html = render(createElement(orderScreen.view, { model: orderScreen.cases.find((item) => item.id === 'overview')!.model }), 'en')
    const actions = html.slice(html.indexOf('fw-pband-actions'))
    expect(actions.indexOf('fw-pband-thread')).toBeGreaterThanOrEqual(0)
    expect(actions.indexOf('fw-pband-thread')).toBeLessThan(actions.indexOf('Ask for a change…'))
    expect(actions.slice(0, actions.indexOf('Ask for a change…'))).toMatch(/<svg[^>]*lucide-arrow-left-right[^>]*>(?:(?!<\/button>).)*$/s)
    const view = readFileSync(new URL('./view/PortalShellView.tsx', import.meta.url), 'utf8')
    expect(view.indexOf('{bandChatWords ? (')).toBeLessThan(view.indexOf('{band.people ? ('))
    // owb-po-lm6b: the buttons' span says whether its primary moved to the phone's action bar (`is-barred`).
    expect(view.indexOf('{band.people ? (')).toBeLessThan(view.indexOf("<span className={barred ? 'fw-pband-buttons is-barred' : phoneAway ? 'fw-pband-buttons is-phone-away' : 'fw-pband-buttons'}>"))
  })
})
