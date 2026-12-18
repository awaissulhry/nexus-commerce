import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { designScreen } from './fixtures'
import type { PortalFrameCaseBuilder } from './view/PortalFrameCase'

/**
 * owr-s1-7 step 7.5 (the re-shoot finding of 2026-11-30, walks 40 and 109; prototype v2.css:1373 `@container dev (max-width:719px){
 * .band{position:static} }`): on a phone (under 720 px) the portal band scrolls away with the page — no sticky, no fixed position;
 * from 720 px it keeps today's sticky place under the top bar (the prototype's base.css:115). Written, not run (Owner rule).
 */

const css = readFileSync(new URL('./portal-shell.css', import.meta.url), 'utf8')

/** The body of the first `@media (max-width: 719px)` block (the phone's rules). */
function phoneBlock(): string {
  const start = css.indexOf('@media (max-width: 719px) {')
  expect(start).toBeGreaterThan(-1)
  let depth = 0
  for (let at = css.indexOf('{', start); at < css.length; at += 1) {
    if (css[at] === '{') depth += 1
    else if (css[at] === '}') {
      depth -= 1
      if (depth === 0) return css.slice(start, at + 1)
    }
  }
  return ''
}

describe('owr-s1-7 step 7.5 — the portal band on the phone', () => {
  it('under 720 px the band is static: it scrolls away with the page (never sticky, never fixed)', () => {
    const phone = phoneBlock()
    expect(phone).toMatch(/\.fw-pband \{\s*position: static;\s*\}/)
    expect(phone).not.toMatch(/\.fw-pband \{[^}]*position: (sticky|fixed)/)
  })
  it('from 720 px the band keeps its sticky place (today’s, the prototype’s PC)', () => {
    expect(css).toMatch(/\.fw-pband \{\s*position: sticky;\s*top: 0;/)
  })
})

// PR-5 E3 (next round 2026-12-18, R4 item 3): on a phone the band's title wraps (pp-fx7, below), and "Avviso di spedizione ASN-2026-0014"
// broke as "ASN-2026-" / "0014". The shell draws every band title through lib/words keepCodes: the code is one run (`.fw-code`, nowrap).
describe('PR-5 E3 — a code in the band title stays whole on the phone', () => {
  const draw = (model: PortalFrameCaseBuilder, locale: 'it' | 'en') =>
    renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'portal']) }, createElement(designScreen.view, { model })))
  const titleOf = (html: string) => /<div class="nds-detailhdr-title">[^]*?<h1([^>]*)>([^]*?)<\/h1>/.exec(html)
  const invoice = designScreen.cases.find((entry) => entry.id === 'record-invoice')!.model
  const titled = (title: string): PortalFrameCaseBuilder => (locale) => {
    const base = invoice(locale)
    return { ...base, shell: { ...base.shell, band: { ...base.shell.band, title } } }
  }

  it('the ship notice’s title: the code in one span, the words the same letter for letter, the whole title as the hover text', () => {
    for (const locale of ['it', 'en'] as const) {
      for (const title of ['Avviso di spedizione ASN-2026-0014', "Modifica l'avviso ASN-2026-0014", 'Change ship notice ASN-2026-0014']) {
        const found = titleOf(draw(titled(title), locale))
        expect(found, `${locale} ${title}`).not.toBeNull()
        const inner = found![2]!
        expect(inner, title).toContain('<span class="fw-code">ASN-2026-0014</span>')
        expect(inner.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'"), title).toBe(title)
        expect(inner, title).toMatch(/^<span title="[^"]+">/)
      }
    }
  })

  it('a design case’s own code title (the invoice FT-2026-0311) too; a title without a code stays plain text with the DS hover text', () => {
    expect(titleOf(draw(invoice, 'it'))![2]).toMatch(/<span class="fw-code">FT-2026-0311<\/span><\/span>$/)
    const plain = titleOf(draw(titled('Le vostre persone'), 'it'))!
    expect(plain[2]).toBe('Le vostre persone')
    expect(plain[1]).toBe(' title="Le vostre persone"')
  })

  it('the phone rule still lets the title wrap between words (pp-fx7): the code span is what keeps the number whole', () => {
    const phone = phoneBlock()
    expect(phone).toMatch(/\.fw-pband \.nds-detailhdr\.dense \.nds-detailhdr-title h1 \{\s*overflow: visible;\s*text-overflow: clip;\s*white-space: normal;/)
    expect(readFileSync(new URL('./view/PortalShellView.tsx', import.meta.url), 'utf8')).toContain('title={keepCodes(title, { hover: true })}')
  })
})
