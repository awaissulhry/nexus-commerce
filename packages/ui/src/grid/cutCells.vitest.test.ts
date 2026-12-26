import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { stripEdges } from '../components/tabsScroll'
import { cutsWords, cutText, hasOwnTooltip, tipPlace } from './cutCells'

/**
 * gh-b-19 (glitch hunt 2026-12-07, S2's visual review, shared rows VS1 + VS2): a table wider than its card said nothing
 * (the column under the pinned "More" read "Activ", the last column and the ⋯ were cut at the card's edge, no scrollbar on
 * macOS), and cells cut their words mid-letter with no "…" and no way to read the rest ("16/11/202(", "SEED-SO-000",
 * "Order requests fron"). The rules are pure and held here; the stylesheet and the wiring are read as text (this package
 * tests in Node, with no DOM) — the pixels were checked in a browser on the real NexusGrid, light and dark, 1440 and 390.
 */
const ds = join(__dirname, '..')
const read = (rel: string) => {
  const src = readFileSync(join(ds, rel), 'utf8')
  // A guard that cannot find its subject says NOT MEASURED, never "clean".
  if (!src.trim()) throw new Error(`${rel} is empty — the guard has nothing to check`)
  return src
}
/** The declarations of the first rule whose selector list contains `selector`. */
const ruleOf = (css: string, selector: string): string => {
  const at = css.indexOf(selector)
  if (at < 0) throw new Error(`no rule for ${selector}`)
  const open = css.indexOf('{', at + 1)
  return css.slice(open, css.indexOf('}', open) + 1)
}

const box = (over: Partial<Parameters<typeof cutsWords>[0]> = {}) => ({
  scrollWidth: 100, clientWidth: 100, scrollHeight: 20, clientHeight: 20, overflowX: 'hidden', overflowY: 'hidden', ...over,
})

describe('cutsWords — a box hides part of its words', () => {
  it('wider than it shows, and it clips: cut ("SEED-WO-0001" in an 80 px link)', () => {
    expect(cutsWords(box({ scrollWidth: 112, clientWidth: 80 }))).toBe(true)
  })
  it('taller than it shows, and it clips: cut (a definition clamped to two lines)', () => {
    expect(cutsWords(box({ scrollHeight: 61, clientHeight: 40 }))).toBe(true)
  })
  it('a pixel of rounding is not a cut', () => {
    expect(cutsWords(box({ scrollWidth: 101, clientWidth: 100 }))).toBe(false)
    expect(cutsWords(box({ scrollHeight: 21, clientHeight: 20 }))).toBe(false)
  })
  it('a box that does not clip hides nothing itself (its words spill into a box that does, which is the one that cuts)', () => {
    expect(cutsWords(box({ scrollWidth: 200, clientWidth: 80, overflowX: 'visible', overflowY: 'visible' }))).toBe(false)
  })
  it('a box that fits is not cut', () => {
    expect(cutsWords(box())).toBe(false)
  })
})

describe('cutText — the words shown whole', () => {
  it('one line per line of text, trimmed, no blank line, no line said twice', () => {
    expect(cutText(['  SEED-WO-0001 \n SEED-JKT-02\n\n', 'SEED-WO-0001'])).toBe('SEED-WO-0001\nSEED-JKT-02')
  })
  it('runs of white space read as one space', () => {
    expect(cutText(['Not built yet:   the figures\tcome later'])).toBe('Not built yet: the figures come later')
  })
  it('nothing cut: no words', () => {
    expect(cutText([])).toBe('')
    expect(cutText(['  ', '\n'])).toBe('')
  })
})

describe('hasOwnTooltip — one tooltip per cell (renderers/cellTooltip.ts)', () => {
  it('a column with its own AG tooltip keeps it; the grid adds none', () => {
    expect(hasOwnTooltip({ tooltipField: 'name' })).toBe(true)
    expect(hasOwnTooltip({ tooltipValueGetter: () => 'x' })).toBe(true)
    expect(hasOwnTooltip({ tooltipComponent: 'agTooltipComponent' })).toBe(true)
  })
  it('a column without one (or no column) gets the cut words', () => {
    expect(hasOwnTooltip({})).toBe(false)
    expect(hasOwnTooltip(undefined)).toBe(false)
  })
})

describe('tipPlace — the keyboard bubble sits as the DS Tooltip’s portal bubble does', () => {
  const view = { width: 1440, height: 900 }
  const cell = (left: number, top: number, width = 120, height = 40) => ({ left, right: left + width, top, bottom: top + height, width })
  it('centred above the cell, the arrow under the cell’s centre', () => {
    const place = tipPlace(cell(400, 300), { width: 200, height: 36 }, view)
    expect(place).toEqual({ left: 360, top: 256, arrow: 100, below: false })
  })
  it('kept 8 px inside the window at its edge', () => {
    expect(tipPlace(cell(1380, 300, 60), { width: 200, height: 36 }, view).left).toBe(1232)
    expect(tipPlace(cell(0, 300, 40), { width: 200, height: 36 }, view).left).toBe(8)
  })
  it('under the cell only when there is no room above', () => {
    const place = tipPlace(cell(400, 20), { width: 200, height: 36 }, view)
    expect(place.below).toBe(true)
    expect(place.top).toBe(68)
  })
  it('the same rule as primitives/Tooltip.tsx (8 px pad, 8 px gap, the arrow kept 10 px from the bubble’s ends)', () => {
    const tooltip = read('primitives/Tooltip.tsx')
    expect(tooltip).toContain('const pad = 8, gap = 8')
    expect(tooltip).toContain('arrow: Math.max(10, Math.min(center - left, tip.width - 10))')
  })
})

describe('VS1 — the scroll marks use the tab strip’s rule', () => {
  it('columns beyond an edge mark it; a pixel of rounding does not', () => {
    expect(stripEdges({ scrollLeft: 0, clientWidth: 1000, scrollWidth: 1400 })).toEqual({ start: false, end: true })
    expect(stripEdges({ scrollLeft: 200, clientWidth: 1000, scrollWidth: 1400 })).toEqual({ start: true, end: true })
    expect(stripEdges({ scrollLeft: 400, clientWidth: 1000, scrollWidth: 1400 })).toEqual({ start: true, end: false })
    expect(stripEdges({ scrollLeft: 0, clientWidth: 1000, scrollWidth: 1001 })).toEqual({ start: false, end: false })
  })
  it('useScrollEdges marks the wrapper from AG 36’s scroll box with that rule, and removes the marks when it goes', () => {
    const hook = read('grid/hooks/useScrollEdges.ts')
    expect(hook).toContain("import { stripEdges } from '../../components/tabsScroll'")
    expect(hook).toContain("export const GRID_VIEWPORT = '.ag-grid-viewport'")
    expect(hook).toContain("export const MORE_START = 'data-more-start'")
    expect(hook).toContain("export const MORE_END = 'data-more-end'")
    expect(hook).toMatch(/addEventListener\('scroll', schedule, \{ passive: true \}\)/)
    expect(hook).toContain('wrap.removeAttribute(MORE_START)')
    expect(hook).toContain('wrap.removeAttribute(MORE_END)')
  })
})

describe('NexusGrid wires both, for every grid', () => {
  const grid = read('grid/NexusGrid.tsx')
  it('the scroll marks and the cut words are the engine’s, on its wrapper', () => {
    expect(grid).toContain('const refreshEdges = useScrollEdges(wrapRef)')
    expect(grid).toContain('<CutCells wrapRef={wrapRef} apiRef={apiRef} />')
    // the bubble's state lives in that layer: a keyboard move never re-renders the grid
    expect(grid).not.toContain('useCutCells(')
  })
  it('the pinned parts’ widths are published on the wrapper, and the marks looked at again when they move', () => {
    expect(grid).toContain("wrap.style.setProperty('--nds-grid-pinned-left'")
    expect(grid).toContain("wrap.style.setProperty('--nds-grid-pinned-right'")
    const sync = grid.slice(grid.indexOf('const syncPinnedLeft'), grid.indexOf('const handleDisplayedColumnsChanged'))
    expect(sync).toContain('refreshEdges()')
  })
})

describe('useCutCells — never a second tooltip', () => {
  const hook = read('grid/hooks/useCutCells.tsx')
  it('a column with its own tooltip, a cell with a title or a DS tooltip, and the controls in a cell are left alone', () => {
    expect(hook).toContain('if (hasOwnTooltip(col)) return')
    expect(hook).toContain("const HAS_TIP = '[title], .nds-tooltip, [role=\"tooltip\"]'")
    expect(hook).toMatch(/if \(el !== cell && el\.matches\(CONTROL\)\) return/)
  })
  it('it only ever removes a title it wrote', () => {
    expect(hook).toContain("const OWN_TITLE = 'data-nds-cut-title'")
    expect(hook).toMatch(/if \(cell\?\.hasAttribute\(OWN_TITLE\)\) \{\s*cell\.removeAttribute\('title'\)/)
  })
  it('the bubble is the keyboard’s: a cell the arrows focused, never one a click focused, and the DS tooltip’s own markup', () => {
    expect(hook).toContain("!target.matches('.ag-cell') || !target.matches(':focus-visible')")
    expect(hook).toContain("wrap.addEventListener('pointerdown', onPointer, true)")
    expect(hook).toContain('className="nds-tooltip nds-tooltip--portal nds-ag-cut-tip"')
    expect(hook).toContain('role="tooltip"')
  })
})

describe('grid.css — the fade, the lift and the "…"', () => {
  const css = read('grid/theme/grid.css')
  it('VS1: the marks reach the rules as custom properties every DS grid sets afresh (a grid inside another grid’s row never takes its host’s marks)', () => {
    const base = ruleOf(css, "host's marks. */\n.nds-ag-nexus {")
    for (const decl of ['--nds-grid-more-start: 0;', '--nds-grid-more-end: 0;', '--nds-grid-lift-start: none;', '--nds-grid-lift-end: none;']) expect(base).toContain(decl)
    expect(ruleOf(css, '.nds-ag-nexus[data-more-start] {')).toContain('--nds-grid-more-start: 1;')
    expect(ruleOf(css, '.nds-ag-nexus[data-more-end] {')).toContain('--nds-grid-more-end: 1;')
  })
  it('VS1: the fades sit at the scrolling part’s edges — the pinned parts’ edges, clear of a classic scrollbar — and show only while marked', () => {
    const start = ruleOf(css, '}\n.nds-ag-nexus .ag-root::before {')
    expect(start).toContain('left: var(--nds-grid-edge-start, var(--nds-grid-pinned-left, 0px));')
    expect(start).toContain('opacity: var(--nds-grid-more-start);')
    const end = ruleOf(css, '}\n.nds-ag-nexus .ag-root::after {')
    expect(end).toContain('right: calc(var(--ag-internal-pinned-right-sticky-offset, 0px) + var(--nds-grid-edge-end, var(--nds-grid-pinned-right, 0px)));')
    expect(end).toContain('opacity: var(--nds-grid-more-end);')
    expect(ruleOf(css, '.nds-ag-nexus .ag-root::before,\n.nds-ag-nexus .ag-root::after {')).toContain('pointer-events: none;')
  })
  it('VS1: the fade is the grid’s own ground (light and dark through the token), never a raw colour', () => {
    expect(ruleOf(css, '}\n.nds-ag-nexus .ag-root::before {')).toContain('linear-gradient(to right, var(--nds-grid-bg), transparent)')
    expect(ruleOf(css, '}\n.nds-ag-nexus .ag-root::after {')).toContain('linear-gradient(to left, var(--nds-grid-bg), transparent)')
  })
  it('VS1: a pinned part with columns under it lifts off them; a phone scrolls the pinned parts, so the edges are the viewport’s', () => {
    expect(ruleOf(css, '.nds-ag-nexus[data-more-start] {')).toContain('--nds-grid-lift-start: var(--nds-grid-pinned-shadow);')
    expect(ruleOf(css, '.nds-ag-nexus[data-more-end] {')).toContain('--nds-grid-lift-end: -4px 0 6px -3px rgb(var(--nds-shadow-rgb) / 0.08);')
    expect(ruleOf(css, '}\n.nds-ag-nexus .ag-grid-pinned-left-cells {')).toContain('box-shadow: var(--nds-grid-lift-start);')
    expect(ruleOf(css, '}\n.nds-ag-nexus .ag-grid-pinned-right-cells {')).toContain('box-shadow: var(--nds-grid-lift-end);')
    expect(css).toMatch(/@media \(max-width: 760px\) \{\s*\.nds-ag-nexus \{\s*--nds-grid-edge-start: 0px;\s*--nds-grid-edge-end: 0px;\s*\}\s*\.nds-ag-nexus \.ag-grid-pinned-left-cells,\s*\.nds-ag-nexus \.ag-grid-pinned-right-cells \{\s*box-shadow: none;/)
  })
  it('VS2: a plain value written into the cell is a block again, so AG’s own "…" works', () => {
    const rule = ruleOf(css, '.nds-ag-nexus .ag-cell.ag-cell-value:not(:has(*)) {')
    expect(rule).toContain('display: block;')
    expect(rule).toContain('align-content: center;')
  })
  it('VS2: a renderer’s root is never wider than its cell (the actions cell fits its own column) and a box of plain words ends in "…" — at zero specificity, never in a cell opened for a DS tooltip, never on a control', () => {
    const root = ruleOf(css, ':where(.nds-ag-nexus .ag-cell-value) > :where(:not(.nds-cell-actions)) {')
    expect(root).toContain('min-width: var(--nds-cell-box-min, 0);')
    expect(root).toContain('max-width: var(--nds-cell-box-max, 100%);')
    const words = ruleOf(css, ".nds-ag-nexus .ag-cell-value > * > :not(:has(*), button, input, select, textarea, [role='button'], img, svg)\n) {")
    expect(words).toContain('overflow: var(--nds-cell-words, hidden);')
    expect(words).toContain('text-overflow: var(--nds-cell-words-end, ellipsis);')
    expect(words).not.toContain('white-space')
    const open = ruleOf(css, ':where(.nds-ag-nexus) .ag-cell-value:has(.nds-tooltip) {')
    for (const decl of ['--nds-cell-box-min: auto;', '--nds-cell-box-max: none;', '--nds-cell-words: visible;', '--nds-cell-words-end: clip;']) expect(open).toContain(decl)
  })
  it('a change in one cell never restyles the others: `:has()` stands on the box that changes, never on the cell in front of it (2026-12-25)', () => {
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(rules).not.toMatch(/\.ag-cell(?:-value)?(?::not\()?:has\(\.nds-tooltip\)\)*\s*(?:>|\.ag-)/)
    expect(':where(.nds-ag-nexus .ag-cell-value:not(:has(.nds-tooltip))) > *').toMatch(/\.ag-cell(?:-value)?(?::not\()?:has\(\.nds-tooltip\)\)*\s*(?:>|\.ag-)/)
  })
  it('VS2: a chip of plain words ends in "…" inside its capsule, as the chip’s own truncate draws it', () => {
    const chip = ruleOf(css, '.nds-ag-nexus .ag-cell :is(.nds-pill, .nds-tag):not(:has(*)) {')
    for (const decl of ['display: inline-block;', 'max-width: 100%;', 'overflow: hidden;', 'text-overflow: ellipsis;', 'vertical-align: top;']) expect(chip).toContain(decl)
    expect(read('styles/primitives.css')).toMatch(/\.nds-tag\.is-truncated \{ max-width: 100%; overflow: hidden; text-overflow: ellipsis; vertical-align: top; \}/)
  })
  it('the keyboard bubble shows the cut words line by line and never takes the pointer', () => {
    expect(ruleOf(css, '}\n.nds-ag-cut-tip > .tip {')).toContain('white-space: pre-line;')
    expect(ruleOf(css, '.nds-tooltip.nds-tooltip--portal.nds-ag-cut-tip,')).toContain('pointer-events: none;')
  })
})
