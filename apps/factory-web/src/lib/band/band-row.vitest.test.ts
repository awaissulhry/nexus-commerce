import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * N17 (the Owner, 2026-12-17: "the page header is messy and not aligned … especially when you scroll") — ONE header row for both doors
 * (lib/band/band-row.css): the sub-sidebar button, the title and the actions share one centre line, one gap and one button height per
 * door, and the band keeps its height while the page scrolls. jsdom lays nothing out: the rules are read as text.
 */
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const css = read('./band-row.css').replace(/\/\*[\s\S]*?\*\//g, '')
const ruleOf = (selector: string): string => {
  const at = css.indexOf(`${selector} {`)
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at) + 1)
}

describe('N17 — one header row, both doors', () => {
  it('both shells load the one file', () => {
    expect(read('../../shell/office/view/OfficeShellView.tsx')).toContain("import '../../../lib/band/band-row.css'")
    expect(read('../../portal/shell/view/PortalShellView.tsx')).toContain("import '../../../lib/band/band-row.css'")
  })

  it('one row height, one button height, one gap per door; the padding is (row − button) / 2, so a row of buttons is exactly one row', () => {
    expect(ruleOf('.fw-office-subheader')).toMatch(/--fw-band-h: 48px;\s*--fw-band-btn: 34px;\s*--fw-band-gap: var\(--nds-space-12\);\s*--fw-band-pad: calc\(\(var\(--fw-band-h\) - var\(--fw-band-btn\)\) \/ 2\);/)
    expect(ruleOf('.fw-pband')).toMatch(/--fw-band-h: 60px;\s*--fw-band-btn: 44px;\s*--fw-band-gap: var\(--nds-space-12\);\s*--fw-band-pad: calc\(\(var\(--fw-band-h\) - var\(--fw-band-btn\)\) \/ 2\);/)
  })

  it('the sub-sidebar button sits on the FIRST row: its cell is a grid of band-high rows (the DS centres it on the whole band)', () => {
    const rule = ruleOf('html :is(.fw-office-subheader, .fw-pband) .nds-workspace-subheader-toggle')
    for (const part of ['display: grid;', 'grid-auto-rows: var(--fw-band-h);', 'align-content: start;', 'align-items: center;']) expect(rule, part).toContain(part)
  })

  it('the first row: the band pads by --fw-band-pad, every part of the row is at least a button high, one gap', () => {
    expect(ruleOf('html :is(.fw-office-subheader, .fw-pband) .nds-detailhdr.dense')).toMatch(/min-height: var\(--fw-band-h\);\s*padding-block: var\(--fw-band-pad\);/)
    expect(css).toMatch(/\.nds-detailhdr-title,\s*html :is\(\.fw-office-subheader, \.fw-pband\) \.nds-detailhdr\.dense \.nds-detailhdr-right \{\s*min-height: var\(--fw-band-btn\);\s*column-gap: var\(--fw-band-gap\);/)
    expect(ruleOf('html .fw-office-subheader .fw-rcf-dband')).toMatch(/min-height: var\(--fw-band-h\);\s*padding-block: var\(--fw-band-pad\);/)
    expect(ruleOf('html .fw-office-subheader .fw-rcf-dband::before')).toContain('block-size: var(--fw-band-btn);')
  })

  it("the office band's picture is never higher than a button (prototype 32 px): it cannot push the first row below the button's centre", () => {
    expect(ruleOf('html .fw-office-subheader .fw-rcf-dband .fw-rcf-pic .fw-rpic')).toContain('--fw-rpic-size: 32px;')
  })

  it('no fold anywhere: the portal band keeps its height while the page scrolls', () => {
    const portalCss = read('../../portal/shell/portal-shell.css')
    const portalView = read('../../portal/shell/view/PortalShellView.tsx')
    expect(portalCss).not.toMatch(/is-folded|nds-detailhdr-fold/)
    expect(portalView).not.toMatch(/DETAIL_HEADER_FOLD|onScroll/)
    expect(css).not.toMatch(/height: 32px/)
  })

  it('a phone: the button stands at the top left of the first row in both doors, and that row keeps room for it', () => {
    const phone = css.slice(css.lastIndexOf('@media (max-width: 719px)'))
    expect(phone).toContain('html :is(.fw-office-subheader, .fw-pband) .nds-workspace-subheader:has(.nds-detailhdr.dense, .fw-rcf-dband) > .nds-workspace-subheader-toggle {')
    expect(phone).toContain('position: absolute;')
    expect(phone).toContain('flex: 0 0 calc(var(--nds-secondary-nav-toggle-w) - var(--nds-space-16) - var(--fw-band-gap));')
    // the office no longer keeps its own copy
    expect(read('../../shell/office/office-shell.css')).not.toContain('.nds-workspace-subheader:has(.fw-band-slot) > .nds-workspace-subheader-toggle')
  })
})
