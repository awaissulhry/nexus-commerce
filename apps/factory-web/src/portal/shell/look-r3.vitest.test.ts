import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { designScreen } from './fixtures'
import type { PortalShellViewModel } from './view/PortalShellView'
import { PortalShellView } from './view/PortalShellView'

/**
 * owr-s1-17 (web E; the S1 look round r3, LF2/look/S1.md + build/scratch/owr-s1/look/r3-fixlist.md) — the portal frame's points: the
 * order band in TWO rows (r35, r11, r12; fix list F36 F37 F38), the phone bar without task counts (cv-P1, F8), the top bar's parts (r1,
 * F2–F7) and the reader's own face in the top bar's colour everywhere (F1). Through heavy.sh only.
 */

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const bare = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const css = bare(read('./portal-shell.css'))
const phoneOf = (text: string) => text.slice(text.indexOf('@media (max-width: 719px) {\n  .fw-pbody'))
const shellOf = (): PortalShellViewModel => designScreen.cases.find((item) => item.id === 'customer')!.model('en').shell
const drawShell = (over: Partial<PortalShellViewModel>) =>
  renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'portal']) }, createElement(PortalShellView, { model: { ...shellOf(), ...over } })))
const ORDER_BAND = {
  band: {
    title: 'Your order 14 · Race suits 2027',
    back: { href: '/p/SEED-C1/orders', label: 'Orders' },
    status: { label: 'Confirmed', tone: 'success' as const },
    chat: { type: 'SalesOrder', id: '00000000-0000-7000-8000-000000000107', label: 'Your order 14' },
    actions: [{ id: 'ask', label: 'Ask for a change…', variant: 'primary' as const, size: 'lg' as const, phone: 'band' as const, onClick: () => undefined }],
  },
  chat: { count: 2, open: false, here: 1 },
}

describe('r35 — the portal ORDER band in two rows (prototype ui.js:164-168 bandHTML, rec.js:77 orderBand, v2.css:951-952)', () => {
  it('the band that opens its order\'s chat is marked two rows; a band without the order\'s Chat keeps one row', () => {
    const order = drawShell(ORDER_BAND)
    // N17 (2026-12-17): no fold class any more — the band keeps its height while the page scrolls.
    expect(order).toMatch(/<div class="fw-pband is-two-rows">/)
    expect(order).toContain('Chat · 1 new')
    const home = drawShell({})
    expect(home).toMatch(/<div class="fw-pband">/)
    expect(home).not.toContain('is-two-rows')
    expect(read('./view/PortalShellView.tsx')).toContain('const twoRows = bandChatWords !== null')
  })
  it('from 720 px (N17, 2026-12-17): ONE row when it fits; the buttons go to a second row at the right end only when the title would be cut; never folded', () => {
    const at = css.indexOf('@media (min-width: 720px) {\n  .fw-pband.is-two-rows')
    expect(at).toBeGreaterThan(-1)
    const block = css.slice(at, css.indexOf('\n}\n', at))
    // the band's height and padding are the shared band row's (lib/band/band-row.css): no height of its own here
    expect(block).not.toContain('height: auto;')
    expect(block).toContain('.fw-pband.is-two-rows .nds-detailhdr.dense .nds-detailhdr-row {\n    flex-wrap: wrap;\n    row-gap: var(--nds-space-6);\n  }')
    // the title takes its own width (at most the row's) and never gives way: the buttons wrap first
    expect(block).toContain('.fw-pband.is-two-rows .nds-detailhdr.dense .nds-detailhdr-title {\n    flex: 0 0 auto;\n    max-width: 100%;')
    expect(block).toMatch(/\.fw-pband\.is-two-rows \.nds-detailhdr\.dense \.nds-detailhdr-title h1 \{[^}]*white-space: normal;/)
    expect(block).toContain('.fw-pband.is-two-rows .nds-detailhdr-right {\n    flex: 0 1 auto;\n    margin-left: auto;\n    justify-content: flex-end;')
    expect(block).toContain('.fw-pband.is-two-rows .fw-pband-actions {\n    flex-wrap: wrap;\n    justify-content: flex-end;')
  })
  it('F38: the band\'s Chat, the people and Messages are the design\'s 44 px buttons with 14 px words (prototype v2.css:971, base.css:131)', () => {
    expect(css).toContain('.fw-pband-actions .nds-btn {\n  min-height: 44px;\n}')
    expect(css).toContain('.fw-pband-actions .nds-btn.sm,\n.fw-pband-actions .fw-cpp-pbtn {\n  padding-inline: var(--nds-space-16);\n  font-size: var(--nds-font-size-md-minus);\n}')
  })
})

describe('cv-P1 — the phone bar draws no task count (prototype ui.js:172 `bottomBar`: four tabs, no count)', () => {
  it('the bottom bar gets no count; the rail none either (owr-s1-7)', () => {
    const view = read('./view/PortalShellView.tsx')
    const bar = view.slice(view.indexOf('<BottomBar'), view.indexOf('/>', view.indexOf('<BottomBar')))
    expect(bar).not.toContain('count={')
    expect(view).not.toContain('badgeOf(model.badges')
    const html = drawShell({})
    expect(html).not.toContain('class="nds-bottombar-badge')
  })
})

describe('r1 — the top bar as the design (prototype base.css:83-92, v2.css:487-491, :617, :827-829)', () => {
  it('the logo, the line and the customer are ONE left part as wide as the right one, the search in the middle (at most 560 px)', () => {
    const html = drawShell({})
    expect(html).toMatch(/<div class="fw-ptop-left"><a [^>]*class="fw-ptop-brand"[\s\S]*?<span class="fw-ptop-sep" aria-hidden="true"><\/span><span class="fw-ptop-party"/)
    expect(css).toContain('.fw-ptop-left {\n  flex: 1 1 0;\n  min-width: max-content;')
    expect(css).toContain('.fw-ptop-search {\n  flex: 0 1 560px;\n  max-width: 560px;')
    expect(css).toContain('.fw-ptop-utility {\n  flex: 1 1 0;\n  min-width: max-content;\n  display: flex;\n  align-items: center;\n  justify-content: flex-end;')
    // On a tablet the names of the company and the customer give, never the buttons: the last one signs out.
    expect(css).toContain('@media (min-width: 720px) and (max-width: 1279px) {\n  .fw-ptop-left {\n    flex: 0 1 auto;\n    min-width: 0;\n  }')
    expect(css).toMatch(/\.fw-ptop-search \{\s*flex: 1 1 228px;\s*\}\s*\.fw-ptop-utility \{\s*flex: 0 0 auto;\s*\}/)
  })
  it('Chat as tall as the person (36), 12 px at each side, the portal\'s 16 px semibold words; the person button 36 high', () => {
    // over the DS small button's own rule (`.nds-btn.sm`, 0,2,0): 0,3,0. ds-controls PR-C (H-C E1): the 36 is the bar's ONE size,
    // `--fw-ptop-btn` (the eye and the bell are the DS ToolbarButton's 36 px `lg`: top-bar-one-size.vitest.test.ts).
    expect(css).toMatch(/\.fw-ptop \{\s*--fw-ptop-btn: 36px;/)
    expect(css).toContain('.fw-ptop .fw-ptop-chat.nds-btn {\n  height: var(--fw-ptop-btn);\n  min-height: var(--fw-ptop-btn);\n  padding: 0 var(--nds-space-12);\n  border-radius: var(--nds-radius-lg);\n  font-size: var(--nds-density-font-body);\n  font-weight: var(--nds-font-weight-semibold);\n}')
    expect(css).toMatch(/\.fw-pmenu > \.nds-btn \{\s*height: var\(--fw-ptop-btn\);\s*min-height: var\(--fw-ptop-btn\);\s*gap: var\(--nds-space-8\);\s*padding: 0 var\(--nds-space-12\);/)
  })
  it('a phone: the round letters with no box around them, the customer in the second text colour 10 px after the tile', () => {
    const phone = phoneOf(css)
    expect(phone).toContain('.fw-pmenu > .nds-btn {\n    padding: 0 var(--nds-space-4);\n    border-color: transparent;\n    background: transparent;')
    expect(phone).toContain('.fw-ptop-party {\n    max-width: 16ch;\n  }')
    expect(phone).not.toMatch(/\.fw-ptop-party \{[^}]*color: var\(--nds-text\);/)
    expect(css).toContain('.fw-ptop-left {\n  flex: 1 1 0;\n  min-width: max-content;\n  display: flex;\n  align-items: center;\n  gap: var(--nds-space-10);')
  })
})

describe('F1 — one person, one colour: the reader\'s own face is the top bar\'s colour everywhere (the S1 lead\'s settle)', () => {
  it('the portal re-points the own tone to the top bar\'s emerald, on the whole page (a window drawn outside the frame too)', () => {
    // owr-b-62 (FINISH row 4): the person's OWN colour (lib/people-picture/person-tone.css) for both; emerald only without it
    expect(css).toContain(`:root[data-fw-door='portal'] .fw-rt-tone-own {\n  --fw-rt-tone-bg: var(--fw-person-bg, var(--nds-grid-tone-emerald-bg));\n  --fw-rt-tone-fg: var(--fw-person-fg, var(--nds-grid-tone-emerald-fg));\n  --fw-rt-tone-rule: var(--fw-person-rule, var(--nds-grid-tone-emerald-rule));\n}`)
    expect(css).toMatch(/\.fw-pavatar \{[^}]*background: var\(--fw-person-bg, var\(--nds-grid-tone-emerald-bg\)\);\s*color: var\(--fw-person-fg, var\(--nds-grid-tone-emerald-fg\)\);/)
  })
  it('the office default is the office top bar\'s blue (shell/office/office-shell.css .fw-avatar)', () => {
    const parts = bare(read('../../lib/record-thread/parts/parts.css'))
    expect(parts).toContain('--fw-rt-tone-bg: var(--fw-person-bg, var(--nds-grid-tone-blue-bg));\n  --fw-rt-tone-fg: var(--fw-person-fg, var(--nds-grid-tone-blue-fg));\n  --fw-rt-tone-rule: var(--fw-person-rule, var(--nds-grid-tone-blue-rule));\n}') // owr-b-62: the person's own colour
    expect(bare(read('../../shell/office/office-shell.css'))).toMatch(/\.fw-avatar \{[^}]*background: var\(--fw-person-bg, var\(--nds-grid-tone-blue-bg\)\);/)
  })
})
