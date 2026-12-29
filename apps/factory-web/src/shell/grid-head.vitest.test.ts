import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * owr-b-17 17.2 (look BASE B-27; S4 SP-1) — no column dividers in a grid's header row, as the design's tables draw none (prototype
 * css/v2.css:888 `table.lt2 th` and css/base.css:183 `.tbl th`: a line under the header, none between its cells). The DS grid's theme
 * draws a 2 px mark between header cells (AG's `--ag-header-column-border`); the office and the portal set it to none on the header
 * cell. jsdom draws no AG header and resolves no `:has()`: the rule is read as text, beside the DS theme it answers.
 */
const css = readFileSync(new URL('./base.css', import.meta.url), 'utf8')
const ds = (path: string): string => readFileSync(new URL(`../../../../packages/ui/src/${path}`, import.meta.url), 'utf8')
const SELECTOR = `:where([data-fw-door='office'], [data-fw-door='portal']) .nds-ag-wrap .ag-header-cell`
/** The kit file without its comments (the comments name the DS rules they answer). */
const rules = css.replace(/\/\*[\s\S]*?\*\//g, '')

/** The declarations of the rule whose selector is exactly `selector`. */
const ruleOf = (selector: string): string | null => {
  const at = css.indexOf(`${selector} {`)
  if (at < 0) return null
  return css.slice(at, css.indexOf('}', at))
}

describe('owr-b-17 17.2 — the grid header draws no column dividers', () => {
  it('why: the DS theme draws the header partition as AG’s header column border, and turns the resize handle’s own mark off', () => {
    const theme = ds('grid/theme/theme.ts')
    expect(theme).toContain("headerColumnBorder: { style: 'solid', width: 'var(--nds-grid-partition-w)', color: 'var(--nds-grid-partition)' },")
    expect(theme).toContain('headerColumnResizeHandleWidth: 0,')
    expect(theme).toContain('...HEADER_COLUMN_PARTITION,')
  })

  it('ONE rule in the root kit file, on the DS grid’s header cell: the header column border is none — and nothing else', () => {
    const rule = ruleOf(SELECTOR)
    expect(rule).not.toBeNull()
    expect(rule).toContain('--ag-header-column-border: none;')
    expect(rule!.match(/^\s+[-\w]+:/gm)).toHaveLength(1)
  })

  it('the office and the portal, never the floor (its own kit)', () => {
    expect(SELECTOR).toContain("[data-fw-door='office']")
    expect(SELECTOR).toContain("[data-fw-door='portal']")
    expect(SELECTOR).not.toContain('floor')
  })

  it('kept: the resize handle — the DS’s accent bar under the pointer and while dragging stays, the kit file never touches the handle', () => {
    expect(ds('grid/theme/grid.css')).toMatch(
      /\.nds-ag-wrap \.ag-header-cell-resize:hover,\s*\.nds-ag-wrap \.ag-header-cell-resize:active \{\s*--ag-header-column-resize-handle-width: var\(--nds-grid-partition-w\);\s*--ag-header-column-resize-handle-color: var\(--nds-grid-accent\);/,
    )
    expect(rules).not.toContain('ag-header-cell-resize')
    expect(rules).not.toContain('--ag-header-column-resize-handle')
    // the partition's own width token stays: the handle's bar is drawn with it
    expect(rules).not.toContain('--nds-grid-partition-w:')
  })

  it('kept: the column-group strip’s partitions (only a list that names column groups has the strip; the design’s strip draws its line)', () => {
    expect(SELECTOR).not.toContain('ag-header-group-cell')
    // owr-b-35 (35.1, pin moved): kit-wide the strip keeps the DS's partitions; ONLY the orders sheet (`.fw-osh`, below) draws its
    // strip's lines as the design's sheet — every rule of the kit file that names a group cell is that sheet's
    const groupRules = rules.split('}').filter((rule) => rule.includes('ag-header-group-cell'))
    expect(groupRules.length).toBeGreaterThan(0)
    for (const rule of groupRules) for (const selector of rule.slice(0, rule.indexOf('{')).split(',')) expect(selector.trim().startsWith('.fw-osh '), selector).toBe(true)
    expect(ds('grid/theme/grid.css')).toMatch(/\.nds-ag-nexus \.ag-header-group-cell \{\s*--ag-header-column-border-height: 100%;/)
  })

  it('DS tokens only: no raw colour in the rule', () => {
    expect(ruleOf(SELECTOR)).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i)
  })
})

/**
 * owr-b-32 32.8 (look S4 SP-1; shared-asks 2026-11-30 21:17 (b)) — a list's header row is white, as the design's lists draw it (prototype
 * css/v2.css:888 `table.lt2 th`, no background of its own); the DS grid paints it on the raised surface (#f7f9fb). The grids the design
 * draws as a sheet or an order grid keep the raised head (v2.css:437 `.sheet thead th`, v2.css:121 `.ogrid th`), named by their roots.
 */
describe('owr-b-32 32.8 — a list’s header row takes the grid’s own ground, no grey band', () => {
  const KEPT = ['.fw-osh', '.fw-osl', '.fw-so > .fw-list', '.fw-pol', '.fw-prs', '.fw-agr', '.fw-pty > .fw-list', '.fw-book-room', '.fw-pbc']
  const WHITE = `:where([data-fw-door='office'], [data-fw-door='portal']) .nds-ag-wrap:not(:is(${KEPT.join(', ')}) .nds-ag-wrap) .ag-header-row-column`

  it('why: the DS theme paints the header on --nds-grid-header-bg = the raised surface (#f7f9fb); the grid’s own ground is the surface', () => {
    expect(ds('grid/theme/theme.ts')).toContain("headerBackgroundColor: 'var(--nds-grid-header-bg)',")
    expect(ds('grid/theme/theme.ts')).toContain("backgroundColor: 'var(--nds-grid-bg)',")
    const tokens = ds('styles/tokens.css')
    expect(tokens).toContain('--nds-grid-header-bg: var(--nds-surface-raised);')
    expect(tokens).toContain('--nds-grid-bg: var(--nds-surface);')
  })

  it('ONE rule beside 17.2, on the column-header row: AG’s header background is the grid’s ground — and nothing else', () => {
    const rule = ruleOf(WHITE)
    expect(rule).not.toBeNull()
    expect(rule).toContain('--ag-header-background-color: var(--nds-grid-bg);')
    expect(rule!.match(/^\s+[-\w]+:/gm)).toHaveLength(1)
    expect(css.indexOf(WHITE)).toBeGreaterThan(css.indexOf(SELECTOR))
  })

  it('kept: the design’s sheets and order grids (raised head), the column-group strip and the filter row; the office and the portal only', () => {
    for (const root of KEPT) expect(WHITE, root).toContain(root)
    expect(WHITE).not.toContain('ag-header-row-group')
    expect(WHITE).not.toContain('ag-header-row-filter')
    expect(WHITE).toContain("[data-fw-door='office']")
    expect(WHITE).toContain("[data-fw-door='portal']")
    expect(WHITE).not.toContain('floor')
    // each kept root draws ONE grid of the design's sheet kind (its own source names the root)
    const src = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
    expect(src('lib/orders-sheet/view/OrdersSheet.tsx')).toContain('<div className="fw-osh" ref={ref}>')
    expect(src('areas/sales/orders/list/office-sheet/OfficeListView.tsx')).toContain('<div className="fw-osl" ref={ref}>')
    expect(src('portal/customer/orders/view/PortalListView.tsx')).toContain('<div className="fw-pol" ref={ref}>')
    expect(src('lib/prices-sheet/view/PricesSheet.tsx')).toContain('<div className="fw-prs" ref={ref}>')
    expect(src('lib/agreed-grid/view/AgreedGrid.tsx')).toContain("<div className={phone ? 'fw-agr is-phone' : 'fw-agr'} ref={ref}>")
    expect(src('portal/customer/book/view/CustomersGrid.tsx')).toContain('<div ref={ref} className="fw-book-room">')
    expect(src('areas/people/by-customer/PeopleByCustomerPage.tsx')).toContain('<div className="fw-pbc">')
  })

  it('DS tokens only: no raw colour in the rule', () => {
    expect(ruleOf(WHITE)).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i)
  })
})

/**
 * owr-b-35 35.1 (look S2 round 7 S2-4 + S2-1; shared-asks 2026-12-01 08:55) — the orders sheet's lines as the design's sheet (prototype
 * css/v2.css:436-441): a 1 px subtle line after every cell (body, totals, heads, strip), the order column's 1 px `--nds-border` edge
 * through every row + its 4 px lift, a 2 px line in the band's solid tone under each band, the heads' words in the text colour. One
 * part for both doors (lib/orders-sheet, root `.fw-osh`). Read as text (jsdom draws no AG header).
 */
describe('owr-b-35 35.1 — the orders sheet draws the design’s lines (office S2-4 + portal S2-1)', () => {
  const block = (selector: string): string | null => {
    const at = rules.indexOf(`${selector} {`)
    if (at < 0) return null
    return rules.slice(at, rules.indexOf('}', at))
  }
  const theme = ds('grid/theme/theme.ts')
  const tokens = ds('styles/tokens.css')

  it('why: the DS grid draws no column line, 2 px strip partitions and grey-700 head words; the kit removed the head marks (17.2)', () => {
    expect(theme).toContain('columnBorder: false,')
    expect(theme).toContain("headerTextColor: 'var(--nds-grid-header-fg)',")
    expect(tokens).toContain('--nds-grid-header-fg: var(--nds-text-strong);')
    expect(tokens).toContain('--nds-text-strong: var(--nds-grey-700);')
    expect(tokens).toContain('--nds-grid-partition-w: 2px;')
    expect(ruleOf(SELECTOR)).toContain('--ag-header-column-border: none;')
  })

  it('a 1 px subtle line after every cell, head and band (full height); the order column’s edge 1 px --nds-border (v2.css:436, :441)', () => {
    const root = block('.fw-osh .nds-ag-wrap .ag-root-wrapper')
    expect(root).not.toBeNull()
    expect(root).toContain('--ag-column-border: 1px solid var(--nds-border-subtle);')
    expect(root).toContain('--ag-pinned-column-border: 1px solid var(--nds-border);')
    const heads = block('.fw-osh .nds-ag-wrap .ag-header-cell,\n.fw-osh .nds-ag-wrap .ag-header-group-cell')
    expect(heads).not.toBeNull()
    expect(heads).toContain('--ag-header-column-border: 1px solid var(--nds-border-subtle);')
    expect(heads).toContain('--ag-header-column-border-height: 100%;')
    const edge = block('.fw-osh .nds-ag-wrap .ag-header-cell.ag-header-cell-last-left-pinned,\n.fw-osh .nds-ag-wrap .ag-grid-pinned-left-cells .ag-header-group-cell')
    expect(edge).not.toBeNull()
    expect(edge).toContain('--ag-header-column-border: 1px solid var(--nds-border);')
    // one step heavier than 17.2's kit-wide `none` (0,2,0) and the DS's strip height (0,2,0): the sheet's rules win at any load order
    expect(rules.indexOf('.fw-osh .nds-ag-wrap .ag-header-cell,')).toBeGreaterThan(rules.indexOf(SELECTOR))
    expect(block('.fw-osh .nds-ag-wrap .ag-grid-pinned-left-cells')).toContain('box-shadow: 4px 0 6px -3px rgb(var(--nds-shadow-rgb) / 0.1);')
    expect(tokens).toContain('--nds-shadow-rgb: 20 28 38;')
  })

  it('the strip: a 2 px line in the band’s solid tone under each band, --nds-border without a tone (v2.css:438; sheet.js:56)', () => {
    expect(block('.fw-osh .nds-ag-wrap .ag-header-row-group .ag-header-group-cell')).toContain('box-shadow: inset 0 -2px 0 var(--fw-osh-band-solid, var(--nds-border));')
    // every tone the sheet's bands wear (the order column's band is slate) points at the DS's solid step = the design's --t-solid
    const sheet = readFileSync(new URL('../lib/orders-sheet/rows.ts', import.meta.url), 'utf8')
    const map = /export const GROUP_TONE[^=]*= Object\.freeze\(\{([^}]*)\}\)/.exec(sheet)
    expect(map).not.toBeNull()
    const tones = new Set(['slate', ...[...map![1]!.matchAll(/'([a-z]+)'/g)].map((found) => found[1]!)])
    expect([...tones].sort()).toEqual(['blue', 'orange', 'pink', 'slate'])
    for (const tone of tones) {
      expect(block(`.fw-osh .nds-ag-head-tone--${tone}`), tone).toContain(`--fw-osh-band-solid: var(--nds-grid-tone-${tone}-solid);`)
      expect(tokens.match(new RegExp(`--nds-grid-tone-${tone}-solid: #[0-9a-f]{6};`, 'g')), tone).toHaveLength(2)
    }
    // the design's four solids, one value in light and dark (v2.css:6-9; never restated in dark, v2.css:17-20)
    expect(tokens).toContain('--nds-grid-tone-slate-solid: #475569;')
    expect(tokens).toContain('--nds-grid-tone-blue-solid: #1d4ed8;')
    expect(tokens).toContain('--nds-grid-tone-orange-solid: #c2410c;')
    expect(tokens).toContain('--nds-grid-tone-pink-solid: #be185d;')
  })

  it('the heads’ words in the text colour, on this sheet only (v2.css:437); the raised head kept (32.8)', () => {
    const wrap = block('.fw-osh .nds-ag-wrap')
    expect(wrap).not.toBeNull()
    expect(wrap).toContain('--nds-grid-header-fg: var(--nds-text);')
    expect(rules.match(/--nds-grid-header-fg:/g)).toHaveLength(1)
    expect(rules).toContain('.nds-ag-wrap:not(:is(.fw-osh, ')
  })

  it('the sheet’s root is the ONE orders sheet of both doors; DS tokens only (the lift is the DS shadow colour)', () => {
    const view = readFileSync(new URL('../lib/orders-sheet/view/OrdersSheet.tsx', import.meta.url), 'utf8')
    expect(view).toContain('<div className="fw-osh" ref={ref}>')
    for (const door of ['../areas/sales/orders/list/office-sheet/OfficeSheetPage.tsx', '../portal/customer/orders/OrdersPage.tsx']) expect(readFileSync(new URL(door, import.meta.url), 'utf8'), door).toContain('<OrdersSheet')
    const sheetRules = rules.split('}').filter((rule) => rule.trim().startsWith('.fw-osh '))
    // the words, the cell lines, the head lines, the order column's edge, its lift, the strip's line, its four tones
    expect(sheetRules.length).toBe(10)
    for (const rule of sheetRules) expect(rule.replace('rgb(var(--nds-shadow-rgb) / 0.1)', ''), rule).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i)
  })
})
