import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render } from '../../lib/record-thread/parts/testing'
import { FinancePageHead } from '../../areas/finance/agreed-prices/FinancePageHead'
import { PageBand } from '../../areas/production/baskets/parts/PageBand'

/**
 * gh-b-22 (glitch hunt 2026-12-07, S2 visual review VS5) — on a phone the pages button of a claimed band row stands out of the row (absolute,
 * top left; owr-b-33) and the record band keeps room for it (record-frame.css `.fw-rcf-dband::before`). A page head drawn in the slot as
 * the DS dense DetailHeader kept none: the button's icon covered "P" of "Prices by customer", "A" of "Agreed prices 2026", the "‹" of
 * "‹ Incoming", "B" of "Baskets board", "Pr" of "Products". Its first row now starts after the button; the rows under it keep the full
 * width; a PC and a band with no button are as they were.
 */

// N17 (2026-12-17): the phone rule moved from office-shell.css to the band row both doors share (lib/band/band-row.css); the row's gap is
// the band's one gap (12 px), so the spacer is 48 − 16 − 12.
const css = readFileSync(new URL('../../lib/band/band-row.css', import.meta.url), 'utf8')
const phone = css.slice(css.lastIndexOf('@media (max-width: 719px)'))
const SPACER = 'html :is(.fw-office-subheader, .fw-pband) .nds-workspace-subheader:has(> .nds-workspace-subheader-toggle) .nds-detailhdr.dense .nds-detailhdr-title::before'

describe('gh-b-22 VS5: the pages button never covers the page head', () => {
  it('on a phone the dense head opens its first row with a spacer: 16 side + 20 + the band’s 12 gap = the button’s 48 px', () => {
    const rule = phone.slice(phone.indexOf(`${SPACER} {`))
    expect(phone).toContain(`${SPACER} {`)
    expect(rule.slice(0, rule.indexOf('}'))).toContain("content: '';")
    expect(rule.slice(0, rule.indexOf('}'))).toContain('flex: 0 0 calc(var(--nds-secondary-nav-toggle-w) - var(--nds-space-16) - var(--fw-band-gap));')
    expect(css).toMatch(/\.nds-detailhdr\.dense \.nds-detailhdr-title,\n[^{]*\.nds-detailhdr-right \{\n  min-height: var\(--fw-band-btn\);\n  column-gap: var\(--fw-band-gap\);/)
    // phone only: the PC's band keeps the button in its own boxed cell
    expect(css.split(SPACER)).toHaveLength(2)
    expect(css.indexOf(SPACER)).toBeGreaterThan(css.lastIndexOf('@media (max-width: 719px)'))
  })

  it('the arithmetic rests on the DS’s own sizes: the button 48, the dense head’s 16 px side, its title row’s 10 px gap; the title row wraps on a phone', () => {
    const tokens = readFileSync(new URL('../../../../../packages/ui/src/styles/tokens.css', import.meta.url), 'utf8')
    const patterns = readFileSync(new URL('../../../../../packages/ui/src/styles/patterns.css', import.meta.url), 'utf8')
    expect(tokens).toContain('--nds-secondary-nav-toggle-w: var(--nds-space-48);')
    expect(tokens).toContain('--nds-space-16: 16px;')
    expect(tokens).toContain('--nds-space-10: 10px;')
    expect(patterns).toMatch(/\.nds-detailhdr\.dense \{[^}]*padding: 0 16px;/)
    expect(patterns).toMatch(/\.nds-detailhdr\.dense \.nds-detailhdr-title \{[^}]*gap: 10px;/)
    expect(patterns).toContain('.nds-workspace-subheader .nds-detailhdr.dense .nds-detailhdr-title { flex: 1 0 100%; flex-wrap: wrap; }')
    // the description takes a row of its own (so it keeps the full width under the button)
    expect(patterns).toContain('.nds-workspace-subheader .nds-detailhdr-meta { flex: 1 0 100%; flex-wrap: wrap; }')
  })

  it('the room is kept only where the button stands out of the row: a band that has the button (a band alone has no button)', () => {
    expect(phone).toContain('.nds-workspace-subheader:has(.nds-detailhdr.dense, .fw-rcf-dband) > .nds-workspace-subheader-toggle {')
    expect(SPACER).toContain('.nds-workspace-subheader:has(> .nds-workspace-subheader-toggle) ')
    // the record band keeps its own spacer (unchanged): both start their first row at 48
    const record = readFileSync(new URL('../../areas/_shared/record-frame/record-frame.css', import.meta.url), 'utf8')
    expect(record).toContain(".fw-office-subheader .fw-band-slot .fw-rcf-dband::before { content: ''; flex: 0 0 26px; }")
  })

  it('the heads the review saw are the DS dense header the spacer reads: Prices by customer / Agreed prices, Baskets board', () => {
    const chain = /<div class="nds-detailhdr dense"><div class="nds-detailhdr-row"><div class="nds-detailhdr-title"><h1 title="([^"]+)">/
    expect(render(createElement(FinancePageHead, { title: 'Prices by customer' }))).toMatch(chain)
    const baskets = render(createElement(PageBand, { title: 'Baskets board', line: 'Tap a basket to move it, give it to a person or print its card.' }))
    expect(baskets).toMatch(chain)
    expect(baskets).toContain('<div class="nds-detailhdr-meta"><span class="fw-bb-band-line">')
    // each draws that header straight into the slot (the spacer's `.fw-band-slot > .nds-detailhdr.dense`)
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
    expect(read('../../areas/finance/agreed-prices/FinancePageHead.tsx')).toContain('createPortal(<DetailHeader dense title={title} status={slot.status} />, slot.element)')
    expect(read('../../areas/production/baskets/parts/PageBand.tsx')).toContain('createPortal(header, slot.element)')
    expect(read('../../areas/products/styles/list/view/StylesListView.tsx')).toContain('createPortal(head, slot.element)')
    expect(read('../../areas/_shared/record-frame/RecordFrame.tsx')).toContain('createPortal(header, slot.element)')
  })
})
