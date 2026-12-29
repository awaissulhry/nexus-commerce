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

// L1 (the look of the next round 2026-12-18, row 3): the supplier's ship notice SEED-ASN-0001 at 720 px — the DS kept the references and
// the chip whole at up to half the title's room, so "Avviso di spedizione SEED-ASN-0001" shrank to "A" (no "…"), and the references broke
// "SEED- / SHIP- / 4410", "SEED-PO- / 0001". From 720 to 1279 px the title keeps 10 em and the identity takes a line of its own when both
// do not fit; the codes in the references stay whole (lib/words keepCodeRefs).
describe('L1 row 3 — the portal band from 720 to 1279 px: the title never shrinks to a letter, the codes stay whole', () => {
  const draw = (model: PortalFrameCaseBuilder, locale: 'it' | 'en') =>
    renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'portal']) }, createElement(designScreen.view, { model })))
  const invoice = designScreen.cases.find((entry) => entry.id === 'record-invoice')!.model
  const notice = (refs: { theirs?: string | null; ours?: string | null }): PortalFrameCaseBuilder => (locale) => {
    const base = invoice(locale)
    const title = locale === 'it' ? 'Avviso di spedizione SEED-ASN-0001' : 'Ship notice SEED-ASN-0001'
    return { ...base, shell: { ...base.shell, band: { ...base.shell.band, title, refs, status: { label: locale === 'it' ? 'In viaggio' : 'In transit', tone: 'info' } } } }
  }
  const pairOf = (html: string) => /<span class="(nds-refpair[^"]*)" data-layout="inline" data-size="sm">/.exec(html)?.[1]

  it('the band’s references: each code keeps its own class (theirs, ours), so the stylesheet keeps it on one line, in both languages', () => {
    for (const locale of ['it', 'en'] as const) {
      const html = draw(notice({ theirs: 'SEED-SHIP-4410', ours: 'SEED-PO-0001' }), locale)
      expect(pairOf(html), locale).toBe('nds-refpair fw-code-theirs fw-code-ours')
      expect(html).toContain('<span class="nds-ref-value"><span>SEED-SHIP-4410</span></span>')
      // the title still carries its code run and the whole title as its hover text
      expect(html).toContain(`<span title="${locale === 'it' ? 'Avviso di spedizione SEED-ASN-0001' : 'Ship notice SEED-ASN-0001'}">`)
    }
    expect(pairOf(draw(notice({ theirs: 'DDT 12 del 10-12', ours: 'SEED-PO-0001' }), 'it'))).toBe('nds-refpair fw-code-ours')
    expect(pairOf(draw(notice({ theirs: 'DDT 12 del 10-12', ours: '#12' }), 'it'))).toBe('nds-refpair')
    expect(readFileSync(new URL('./view/PortalShellView.tsx', import.meta.url), 'utf8')).toContain('className={keepCodeRefs(band.refs)}')
  })

  it('720–1279 px, every band but an order’s: the title keeps 10 em and is read whole (two lines when it must), the identity wraps to its own full line, the buttons stay on the first', () => {
    const at = css.indexOf('@media (min-width: 720px) and (max-width: 1279px) {', css.indexOf('.fw-pband {'))
    expect(at).toBeGreaterThan(-1)
    const block = css.slice(at, css.indexOf('\n}\n', at))
    const rule = (selector: string) => {
      const start = block.indexOf(`${selector} {`)
      expect(start, selector).toBeGreaterThan(-1)
      return block.slice(start, block.indexOf('}', start))
    }
    const band = '.fw-pband:not(.is-two-rows) .nds-detailhdr.dense'
    expect(rule(`${band} .nds-detailhdr-title`)).toMatch(/flex-wrap: wrap;/)
    // the title: 10 em before it may shrink, no wider than its words (the identity follows it), and never behind the DS's "…": a tablet has no pointer
    expect(rule(`${band} .nds-detailhdr-title h1`)).toMatch(/flex: 1 1 10em;\s*max-width: max-content;\s*overflow: visible;\s*white-space: normal;\s*overflow-wrap: break-word;/)
    // the identity may take the title's whole room (the DS's half kept it beside a one-letter title)
    expect(rule(`${band} .nds-detailhdr-meta`)).toMatch(/max-width: 100%;/)
    // the first line is a button high and the buttons stay on it: one centre line (N17)
    expect(rule(`${band} .nds-detailhdr-row`)).toMatch(/align-items: flex-start;/)
    expect(rule(`${band} .nds-detailhdr-title::before`)).toMatch(/content: '';\s*flex: 0 0 0;\s*block-size: var\(--fw-band-btn\);\s*margin-inline-end: calc\(-1 \* var\(--fw-band-gap\)\);/)
    // an order's band keeps its own two rows (its title never cut), the phone its own rules, 1280 px its never-shrinking title
    expect(block).not.toContain('.fw-pband.is-two-rows')
    expect(css).toMatch(/@media \(min-width: 1280px\) \{\s*\.fw-pband \.nds-detailhdr\.dense \.nds-detailhdr-meta \{/)
    // the DS rule this answers: from 720 px the identity keeps its width, up to half the room or all but 180 px of it
    const ds = readFileSync(new URL('../../../../../packages/ui/src/styles/patterns.css', import.meta.url), 'utf8')
    expect(ds).toContain('.nds-detailhdr.dense .nds-detailhdr-meta { flex-shrink: 0; max-width: max(50%, calc(100% - 180px)); }')
    expect(ds).toMatch(/\.nds-detailhdr\.dense \.nds-detailhdr-title h1 \{[^}]*text-overflow: ellipsis;/)
  })
})
