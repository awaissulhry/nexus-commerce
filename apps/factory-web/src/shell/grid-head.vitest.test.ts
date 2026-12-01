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
const SELECTOR = ':where(:root:has(.fw-office), :root:has(.fw-portal)) .nds-ag-wrap .ag-header-cell'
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
    expect(SELECTOR).toContain(':root:has(.fw-office)')
    expect(SELECTOR).toContain(':root:has(.fw-portal)')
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
    expect(rules).not.toContain('ag-header-group-cell')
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
  const KEPT = ['.fw-osh', '.fw-osl', '.fw-so > .fw-list', '.fw-pol', '.fw-prs', '.fw-agr', '.fw-pty > .fw-list', '.fw-bk-room', '.fw-pbc']
  const WHITE = `:where(:root:has(.fw-office), :root:has(.fw-portal)) .nds-ag-wrap:not(:is(${KEPT.join(', ')}) .nds-ag-wrap) .ag-header-row-column`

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
    expect(WHITE).toContain(':root:has(.fw-office)')
    expect(WHITE).toContain(':root:has(.fw-portal)')
    expect(WHITE).not.toContain('floor')
    // each kept root draws ONE grid of the design's sheet kind (its own source names the root)
    const src = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
    expect(src('lib/orders-sheet/view/OrdersSheet.tsx')).toContain('<div className="fw-osh" ref={ref}>')
    expect(src('areas/sales/orders/list/office-sheet/OfficeListView.tsx')).toContain('<div className="fw-osl" ref={ref}>')
    expect(src('portal/customer/orders/view/PortalListView.tsx')).toContain('<div className="fw-pol" ref={ref}>')
    expect(src('lib/prices-sheet/view/PricesSheet.tsx')).toContain('<div className="fw-prs" ref={ref}>')
    expect(src('lib/agreed-grid/view/AgreedGrid.tsx')).toContain('<div className="fw-agr" ref={ref}>')
    expect(src('portal/customer/book/view/CustomersGrid.tsx')).toContain('<div ref={ref} className="fw-bk-room">')
    expect(src('areas/people/by-customer/PeopleByCustomerPage.tsx')).toContain('<div className="fw-pbc">')
  })

  it('DS tokens only: no raw colour in the rule', () => {
    expect(ruleOf(WHITE)).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i)
  })
})
