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
 * owr-s1-19 (web F) — the portal band on a phone (S2's ask 2026-11-30 20:45, S2 look round 3 M-114; S1's YES 2026-12-01 01:02): every
 * portal band's acts stand UNDER the title from its START on a phone (prototype css/v2.css:893 `.band .acts{flex-wrap:wrap;
 * justify-content:flex-start;width:100%}`), the portal's buttons stay 44 px (v2.css:971), and the portal band's title is 17 px / 700 at
 * every width (v2.css:98 `.portal .band h1{font-size:17px}`; the DS dense band's is 15 px — BASE's YES 2026-12-01 01:02: set it here).
 * The cause of "+ New order at the RIGHT": in an area of two or more pages the DS WorkspaceSubheader ends a phone band's right side
 * (packages/ui patterns.css), and the DS actions box is only as wide as its buttons. Through heavy.sh only.
 */

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const bare = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const css = bare(read('./portal-shell.css'))
const phoneOf = (text: string) => text.slice(text.indexOf('@media (max-width: 719px) {\n  .fw-pbody'))
/** How many blocks are open at `at` (0: a rule of its own, under no @media). */
const depthAt = (text: string, at: number) => [...text.slice(0, at)].reduce((depth, char) => (char === '{' ? depth + 1 : char === '}' ? depth - 1 : depth), 0)
const shellOf = (): PortalShellViewModel => designScreen.cases.find((item) => item.id === 'customer')!.model('en').shell
const drawShell = (over: Partial<PortalShellViewModel>) =>
  renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'portal']) }, createElement(PortalShellView, { model: { ...shellOf(), ...over } })))

describe('owr-s1-19 — the portal band on a phone (S2 M-114; prototype v2.css:893, :98, :971)', () => {
  it('the title is 17 px / 700 at every width (a rule under no @media); a folded band keeps the DS fold\'s title', () => {
    const rule = '.fw-pband:not(.is-folded) .nds-detailhdr.dense .nds-detailhdr-title h1 {\n  font-size: 17px;\n  font-weight: var(--nds-font-weight-bold);\n}'
    expect(css).toContain(rule)
    expect(depthAt(css, css.indexOf(rule))).toBe(0)
  })

  it('on a phone the right side and the DS actions box start at the left and take the line; the buttons stay 44 px', () => {
    const phone = phoneOf(css)
    expect(phone).toContain('.fw-pband .nds-detailhdr.dense .nds-detailhdr-right {\n    justify-content: flex-start;\n  }')
    expect(phone).toContain('.fw-pband .nds-detailhdr.dense .nds-detailhdr-right > .nds-pagehdr-actions {\n    flex: 1 1 auto;\n    min-width: 0;\n    justify-content: flex-start;\n  }')
    expect(phone).toContain('.fw-pband-actions {\n    width: 100%;\n  }')
    expect(phone).toContain('.fw-pband-actions .nds-btn {\n    min-height: 44px;')
    expect(phone).not.toMatch(/\.fw-pband[^{}]*\.nds-detailhdr-right[^{}]*\{[^}]*justify-content: flex-end/)
    // The cause, pinned: the DS subheader's own phone rule ends the right side (0,2,0); the portal's rule above is 0,3,0 and wins.
    const ds = read('../../../../../packages/ui/src/styles/patterns.css')
    expect(ds).toContain('.nds-workspace-subheader .nds-detailhdr-right { width: 100%; justify-content: flex-end;')
  })

  it('the DOM the rules reach: Orders (two pages) wraps the band in the DS subheader; its "+ New order" sits in right › actions › fw-pband-actions', () => {
    const html = drawShell({
      path: '/orders',
      band: { title: 'Orders', actions: [{ id: 'new', label: 'New order', variant: 'primary', size: 'lg', phone: 'band', onClick: () => undefined }] },
    })
    expect(html).toContain('class="nds-workspace-subheader"')
    expect(html).toMatch(/<div class="nds-detailhdr-right"><div class="nds-pagehdr-actions"><span class="fw-pband-actions">/)
    // `phone: 'band'`: the primary stays in the band (no action bar), so its buttons are not stepped aside.
    expect(html).toContain('<span class="fw-pband-buttons">')
    expect(html).not.toContain('fw-pband-buttons is-barred')
  })
})
