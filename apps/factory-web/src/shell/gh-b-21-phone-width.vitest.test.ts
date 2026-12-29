import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DocumentSeal } from '@nexus/ui/components/DocumentSeal/index'
import { sealGroups } from '@nexus/ui/components/DocumentSeal/documentSealModel'
import { messagesFor } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { designScreen } from './office/fixtures'
import { OfficeShellView } from './office/view/OfficeShellView'

/**
 * gh-b-21 (glitch hunt 2026-12-07, S2's visual review) — phone width for the window bar and the DS DocumentSeal.
 * VS7: at 390 the full-screen / print bar cut the page's name to "Safe…", "Shi…", "Plann…" while the live notice kept its whole line.
 * The name now has the bar's room first and the notice gives way (two lines, then "…"); on a phone the company chip is its icon.
 * V07-P14: the SHA-256 fingerprint broke inside a group of eight ("…afc0f718 6" / "8efc4e1 …"); it now breaks only between groups.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const uncommented = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '')
const shellCss = uncommented(read('./office/office-shell.css'))
const ruleOf = (css: string, selector: string): string => {
  const at = css.indexOf(`${selector} {`)
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at) + 1)
}

describe('gh-b-21 VS7 — the window bar: the page name first, the live notice second', () => {
  it('the name keeps up to 60 % of the bar, then "…"; the notice gives before it does, and the buttons (Close) never', () => {
    const title = ruleOf(shellCss, '.fw-window-title')
    expect(title).toMatch(/flex: 0 1 auto;\s*max-width: 60%;\s*min-width: 0;/)
    expect(ruleOf(shellCss, '.fw-window-bar:has(.fw-live) .fw-topbar-utility')).toMatch(/flex: 0 8 auto;\s*min-width: 10\.5rem;/)
    expect(ruleOf(shellCss, '.fw-window-bar:not(:has(.fw-live)) .fw-topbar-utility')).toMatch(/flex: 0 0 auto;/)
    expect(title).toContain('text-overflow: ellipsis;')
    expect(title).toContain('white-space: nowrap;')
  })

  it('the live notice gives way: the utility row shrinks, the words wrap to two lines and then end in "…"', () => {
    expect(ruleOf(shellCss, '.fw-window-bar .fw-topbar-utility')).toMatch(/flex: 0 1 auto;\s*min-width: 0;/)
    expect(ruleOf(shellCss, '.fw-window-bar .fw-live')).toMatch(/min-width: 0;\s*white-space: normal;/)
    const word = ruleOf(shellCss, '.fw-window-bar .fw-live-word')
    expect(word).toContain('-webkit-line-clamp: 2;')
    expect(word).toContain('line-clamp: 2;')
    expect(word).toContain('overflow: hidden;')
    // only the window's bar: the office bar's own utility row and notice keep their rules
    expect(shellCss).not.toMatch(/(^|\n)\.fw-live-word \{[^}]*line-clamp/)
  })

  it('on a phone the company chip keeps its size (it no longer grows into the name\'s room) and shows its icon only under 600 px', () => {
    const phone = shellCss.slice(shellCss.indexOf('@media (max-width: 719px)'))
    expect(ruleOf(phone, '.fw-window .fw-topbar-scope')).toMatch(/flex: 0 0 auto;\s*padding-inline: 0;/)
    expect(shellCss).toMatch(/@media \(max-width: 599px\) \{\s*\.fw-window \.fw-switcher-name \{\s*display: none;\s*\}\s*\}/)
  })

  it('the bar reads: Back · the page name · the company chip · the live notice; the chip\'s button still names the company and site', () => {
    const model = designScreen.cases.find((entry) => entry.id === 'window-offline')!.model
    const html = renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'ds-words']) }, createElement(OfficeShellView, { model }, createElement('p', null, 'page'))))
    const bar = html.slice(html.indexOf('<header class="fw-topbar fw-window-bar"'), html.indexOf('</header>'))
    const at = ['fw-window-back', 'fw-window-title', 'fw-topbar-scope', 'fw-live '].map((part) => bar.indexOf(part))
    expect(at.every((index) => index >= 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(bar).toMatch(/<h1 class="fw-window-title">[^<]+<\/h1>/)
    expect(bar).toMatch(/<button type="button" class="nds-btn" aria-label="[^"]+"[^>]*><svg[\s\S]*?<span class="fw-switcher-name">/)
  })

  it('N18 (the Owner, 2026-12-17): the eye stays in the bar on a phone, after the live notice and beside the theme button; no rule hides it', () => {
    const model = designScreen.cases.find((entry) => entry.id === 'window-offline')!.model
    const html = renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'ds-words']) }, createElement(OfficeShellView, { model }, createElement('p', null, 'page'))))
    const bar = html.slice(html.indexOf('<header class="fw-topbar fw-window-bar"'), html.indexOf('</header>'))
    const at = ['fw-live ', 'fw-topbar-money', 'Press for'].map((part) => bar.indexOf(part))
    expect(at.every((index) => index >= 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(shellCss).not.toContain('fw-topbar-money')
  })
})

describe('gh-b-21 V07-P14 — the DS DocumentSeal fingerprint breaks only between its groups of eight', () => {
  it('the factory rule (shell/base.css) lifts the DS\'s break-all on the code, with two classes so it wins whatever the load order', () => {
    const base = uncommented(read('./base.css'))
    expect(ruleOf(base, '.nds-seal .nds-seal-code')).toMatch(/word-break: normal;\s*overflow-wrap: normal;/)
    // why it is needed: the DS still breaks anywhere inside the code (packages/ui untouched)
    const ds = uncommented(read('../../../../packages/ui/src/components/DocumentSeal/documentSeal.css'))
    expect(ruleOf(ds, '.nds-seal-code')).toContain('word-break: break-all;')
  })

  it('the fingerprint is drawn in groups of eight with a space between them (the only places a line may now break)', () => {
    const sha = '829530ef392db1cdc31c8014afc0f71868efc4e14b271ba2aa0cd9e1f00b3c47'
    expect(sealGroups(sha)).toBe('829530ef 392db1cd c31c8014 afc0f718 68efc4e1 4b271ba2 aa0cd9e1 f00b3c47')
    const html = renderToStaticMarkup(createElement(DocumentSeal, { version: 'v2', sha256: sha, sealedAt: '04/11/2026, 10:00', timestampSource: 'Server clock', verify: false }))
    expect(html).toContain('<code class="nds-seal-code"')
    expect(html).toContain('>829530ef 392db1cd c31c8014 afc0f718 68efc4e1 4b271ba2 aa0cd9e1 f00b3c47</code>')
  })
})
