import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { listBandOf, orderBandOf } from '../customer/orders/band'
import { orderRecord, orderWords, PREFIX } from '../customer/orders/design-data'
import { designScreen as recordScreen } from '../customer/orders/record/fixtures'
import { designScreen } from './fixtures'

/**
 * owb-po-lm6b (+ owb-po-lm6c: the pages button is the office's part) — the portal's last look points (look/S1.md rows 0, 1, 4, final round) and the Owner's rule of 2026-11-28 22:14 ("the
 * sub-sidebar isn't supposed to be a vertical bar along the left side … a button just next to the heading, like it's on
 * nexus-commerce"): band buttons with a size, the area's pages from ONE button beside the title, the search's ellipsis, the design's
 * phone band, the Lines card head on one line, no ⋯ on the Home. Run through heavy.sh.
 */

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const draw = (id: string, locale: 'it' | 'en' = 'en') => {
  const entry = designScreen.cases.find((item) => item.id === id)!
  return renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'portal']) }, createElement(designScreen.view, { model: entry.model })))
}
const drawRecord = (id: string, locale: 'en' | 'it' = 'en') => render(createElement(recordScreen.view, { model: recordScreen.cases.find((item) => item.id === id)!.model }), locale)
const FACTS = { ask: { held: null }, cancelHeld: null, reconfirm: null, confirmation: true, pay: null }

describe('item 1 — a band button has a size (S1-webA’s ask): lg for the design’s big buttons, sm otherwise', () => {
  it('Orders’ + New order and the order’s Ask for a change… are lg; the shell draws a button at its size, sm when none', () => {
    expect(listBandOf({ words: orderWords('en'), asOf: null, newOrder: `${PREFIX}/orders/new` }).actions?.[0]).toMatchObject({ id: 'new-order', size: 'lg' })
    const band = orderBandOf({ words: orderWords('en'), record: orderRecord({ status: 'IN_PRODUCTION' }), prefix: PREFIX, facts: FACTS, onAsk: () => undefined })
    expect(band.actions?.find((action) => action.id === 'ask')).toMatchObject({ variant: 'primary', size: 'lg' })
    const shell = read('./view/PortalShellView.tsx')
    expect(shell.match(/size=\{action\.size \?\? 'sm'\}/g)).toHaveLength(2)
    expect(shell).not.toContain("action.variant === 'primary' ? 'lg' : 'sm'")
    expect(read('./frame.tsx')).toContain("size?: 'sm' | 'lg'")
    const request = read('../customer/orders/RequestOrderPage.tsx')
    expect(request).toContain("{ id: 'send', label: t('band.send'), variant: 'primary' as const, size: 'lg' as const,")
    expect(request).toContain("{ id: 'take-back', label: t('band.takeBack'), variant: 'primary' as const, size: 'lg' as const,")
  })
})

// owb-po-lm6c (one part, both doors): the portal mounts the office's part (owb-of-lm23, OfficeShellView) — the DS WorkspaceSubheader,
// never pinned — and its own temporary title-menu button is gone.
describe('Owner rule 22:14 — the area’s pages open from ONE button right before the band’s title, no column at any size', () => {
  it('a page of Orders: the DS subheader (not pinned), its ONE button first in the band, then the title; no own button', () => {
    for (const locale of ['en', 'it'] as const) {
      const html = draw('po4-sub-sidebar', locale)
      expect(html.match(/<div class="nds-workspace-subheader">/g), locale).toHaveLength(1)
      expect(html, locale).not.toContain('nds-workspace-subheader pinned')
      expect(html, locale).not.toContain('nds-drawer-embedded')
      expect(html.indexOf('nds-workspace-subheader-toggle'), locale).toBeLessThan(html.indexOf('</h1>'))
      expect(html, locale).not.toContain('fw-pband-pages')
    }
    const shell = read('./view/PortalShellView.tsx')
    expect(shell.match(/<WorkspaceSubheader\b/g)).toHaveLength(1)
    expect(shell).not.toMatch(/<WorkspaceSubheader\s[^>]*\bpinned\b|useDockedNav|matchMedia|pagesMenu|titleMenu|TEMPORARY/)
    expect(shell).toContain('header={bandHeader}')
    expect(read('./portal-shell.css')).not.toMatch(/fw-ppin|fw-pband-pages/)
  })

  it('Home is one page: no pages button', () => {
    expect(draw('customer')).not.toContain('nds-workspace-subheader')
  })
})

describe('item 3 — the search placeholder ends with the ONE ellipsis character', () => {
  it('"Search your orders… (your PO number works)" in en and it, never three dots', () => {
    for (const locale of ['en', 'it'] as const) {
      const word = (JSON.parse(read(`../../../messages/${locale}/portal.json`)) as { search: { placeholder: string } }).search.placeholder
      expect(word, locale).toContain('…')
      expect(word, locale).not.toContain('...')
    }
  })
})

describe('item 4 — the design’s phone band (+ S1-webA’s ask: an option on the band action)', () => {
  it('the order’s and Orders’ primaries stay in the band on a phone (`phone: band`); any other primary keeps the action bar', () => {
    expect(listBandOf({ words: orderWords('en'), asOf: null, newOrder: `${PREFIX}/orders/new` }).actions?.[0]).toMatchObject({ phone: 'band' })
    const band = orderBandOf({ words: orderWords('en'), record: orderRecord({ status: 'IN_PRODUCTION' }), prefix: PREFIX, facts: FACTS, onAsk: () => undefined })
    expect(band.actions?.find((action) => action.id === 'ask')).toMatchObject({ phone: 'band' })
    expect(read('./frame.tsx')).toContain("phone?: 'band' | 'bar'")
    const shell = read('./view/PortalShellView.tsx')
    expect(shell).toContain("const barred = actions.find((action) => action.variant === 'primary' && (action.phone ?? 'bar') === 'bar') ?? null")
    expect(shell).toContain("<span className={barred ? 'fw-pband-buttons is-barred' : phoneAway ? 'fw-pband-buttons is-phone-away' : 'fw-pband-buttons'}>")
    expect(shell).toMatch(/\{barred \? \(\s*<PortalActionBar/)
    const request = read('../customer/orders/RequestOrderPage.tsx')
    expect(request.match(/size: 'lg' as const, phone: 'band' as const,/g)).toHaveLength(2)
  })

  it('on a phone the band’s buttons step aside only for a barred primary; Chat and People keep their words', () => {
    const phone = read('./portal-shell.css').slice(read('./portal-shell.css').indexOf('@media (max-width: 719px)'))
    expect(phone).not.toMatch(/\.fw-pband-(buttons|thread-words) \{\s*display: none;/)
    expect(phone).toMatch(/\.fw-pband-buttons\.is-barred,[^{}]*\{\s*display: none;/)
    expect(phone).toContain('.fw-pband-actions,\n  .fw-pband-buttons {\n    flex-wrap: wrap;\n    justify-content: flex-start;\n  }')
  })

  // An order can do many things: on a phone its band is one line — what waits, else the page's own button; the chat as its icon; ⋯.
  it('a page of one button (onePhone) hides the rest of the band on a phone only; every other page keeps its words', () => {
    const css = read('./portal-shell.css')
    const phone = css.slice(css.indexOf('@media (max-width: 719px)'))
    expect(css.slice(0, css.indexOf('@media (max-width: 719px)'))).not.toContain('is-one-phone')
    expect(phone).toContain('.fw-pband.is-one-phone .fw-pband-thread-words,')
    expect(phone).toContain('.fw-pband.is-one-phone .fw-pband-actions:has(> .fw-ow-head > .fw-ow-btn) > .fw-pband-buttons,')
    expect(read('./view/PortalShellView.tsx')).toContain("model.band?.onePhone ? 'is-one-phone' : ''")
  })
})

describe('item 5 — the Lines tab is the one lines grid (session 2 PR 4, pin moved); no "Notes on the order" line', () => {
  it('the grid stands, its foot counts the lines; the notes are the grid’s own column', () => {
    const html = drawRecord('lines')
    expect(html).toContain('class="fw-pord-linessheet"')
    expect(textOf(html)).not.toContain('Notes on the order')
    expect(textOf(drawRecord('lines', 'it'))).not.toContain("Note sull'ordine")
  })
})

describe('item 6 (+ owb-po-lm6d) — no ⋯ on the Home, Orders or the order page when it holds nothing of the page', () => {
  it('Home: no ⋯ (its Ask a question alone is the top bar’s Chat); another page keeps it', () => {
    expect(draw('customer')).not.toContain('fw-pmore')
    expect(draw('po4-sub-sidebar')).toContain('fw-pmore')
  })

  it('"Ask a question" is left out beside the band’s own Chat at the same record, and on the Home and Orders (the top bar’s Chat)', () => {
    const shell = read('./view/PortalShellView.tsx')
    expect(shell).toContain('? Boolean(bandChatWords && band.chat && band.chat.type === asked.type && band.chat.id === asked.id)')
    // owr-s1-14 (look r34; prototype portal.js Your people: "Invite a person" alone): Your people as the Home and Orders — no ⋯.
    expect(shell).toContain(": (place?.area.id === 'home' && !place.card) || place?.item?.id === 'orders.list' || (place?.area.id === 'people' && !place.card)")
    expect(shell).toContain('const showMore = moreItems.length > 0')
    // The order page: its Chat opens the order's chat; its ⋯ holds what can be done with the order, never "Ask a question" once more.
    const order = drawRecord('overview')
    expect(order).toContain('fw-pband-thread')
    expect(order).toContain('fw-pmore')
    expect(textOf(order)).not.toContain('Ask a question')
  })
})
