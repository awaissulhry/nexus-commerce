import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AlertTriangle, Check, Hourglass } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import { KpiTile, KpiTiles } from './KpiTile'

/**
 * owr-b-13 13.3 (look S4 K3) — the design's counter tile (prototype css/v2.css:104-112, :602, :1346, :1389; markup js/sheet.js:233,
 * js/rec.js:174): the icon tile in the tone, the big number, the label UNDER it, a coloured left border. Today S4's price pages draw the
 * DS MetricStrip (packages/ui: a dot and a small label ABOVE the number), so the tile is a factory shared part. Static markup: no DS
 * Modal, no provider, no state.
 */
const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const uncommented = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '')

describe('owr-b-13 13.3 — the KPI tile', () => {
  it('a filter tile is a button: the icon tile (decoration), then the number, then the label under it; pressed when chosen', () => {
    const html = renderToStaticMarkup(createElement(KpiTile, { tone: 'red', icon: createElement(AlertTriangle), value: 1, label: 'Line not equal', onClick: () => {}, pressed: true }))
    expect(html).toMatch(/^<button type="button" class="fw-kpi fw-dept-tone-red" aria-pressed="true"><span class="fw-kpi-ic" aria-hidden="true"><svg[^>]*>[\s\S]*?<\/svg><\/span>/)
    expect(html).toContain('<span class="fw-kpi-body"><span class="fw-kpi-n" style="--fw-kpi-chars:1">1</span><span class="fw-kpi-l">Line not equal</span></span></button>')
    // the number comes BEFORE its words (the DS MetricStrip draws the label above)
    expect(html.indexOf('fw-kpi-n')).toBeLessThan(html.indexOf('fw-kpi-l'))
  })

  it('a tile that only counts is a plain box; a tile that goes somewhere is a link', () => {
    const box = renderToStaticMarkup(createElement(KpiTile, { tone: 'emerald', icon: createElement(Check), value: '€ 12.400', label: 'Your own total' }))
    expect(box).toMatch(/^<div class="fw-kpi fw-dept-tone-emerald">/)
    expect(box).not.toContain('aria-pressed')
    const link = renderToStaticMarkup(createElement(KpiTile, { tone: 'yellow', icon: createElement(Hourglass), value: 3, label: 'Lines not priced yet', href: '/w/demo/finance/prices?tab=open' }))
    const tag = link.match(/^<a [^>]*>/)?.[0] ?? ''
    expect(tag).toContain('class="fw-kpi fw-dept-tone-yellow"')
    expect(tag).toContain('href="/w/demo/finance/prices?tab=open"')
  })

  it('a filter tile not chosen says so; an unpressable one carries no aria-pressed', () => {
    expect(renderToStaticMarkup(createElement(KpiTile, { tone: 'red', icon: createElement(AlertTriangle), value: 0, label: 'Lines not equal', onClick: () => {}, pressed: false }))).toContain('aria-pressed="false"')
    expect(renderToStaticMarkup(createElement(KpiTile, { tone: 'red', icon: createElement(AlertTriangle), value: 0, label: 'x', onClick: () => {} }))).not.toContain('aria-pressed')
  })

  it('the row of tiles; a group with its name when the page gives one', () => {
    const row = renderToStaticMarkup(createElement(KpiTiles, { label: 'Lines', children: createElement(KpiTile, { tone: 'red', icon: createElement(AlertTriangle), value: 2, label: 'Lines not equal' }) }))
    expect(row).toMatch(/^<div class="fw-kpis" role="group" aria-label="Lines"><div class="fw-kpi fw-dept-tone-red">/)
    expect(renderToStaticMarkup(createElement(KpiTiles, { children: 'x' }))).toBe('<div class="fw-kpis">x</div>')
  })

  it('the design’s values, DS tokens only, no raw colour', () => {
    const css = uncommented(source('./kpi-tile.css'))
    expect(css).toMatch(/\.fw-kpis \{[^}]*grid-template-columns: repeat\(auto-fit, minmax\(150px, 1fr\)\);[^}]*gap: var\(--nds-space-12\);/)
    expect(css).toMatch(/@media \(max-width: 719px\) \{\s*\.fw-kpis \{\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/)
    expect(css).toMatch(/\.fw-kpis:has\(> :nth-child\(6\):last-child\) \{\s*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/)
    expect(css).toMatch(/\.fw-kpi \{[^}]*align-items: flex-start;[^}]*gap: var\(--nds-space-12\);[^}]*padding: var\(--nds-space-14\) var\(--nds-space-16\);[^}]*border: 1px solid var\(--nds-border-subtle\);[^}]*border-left: 4px solid var\(--fw-dept-solid, var\(--fw-dept-fg\)\);[^}]*border-radius: var\(--nds-radius-2xl\);[^}]*background: var\(--nds-surface\);/)
    expect(css).toMatch(/\.fw-kpi\[aria-pressed='true'\] \{\s*background: var\(--fw-dept-bg\);\s*border-color: var\(--fw-dept-rule\);/)
    expect(css).toMatch(/\.fw-kpi-ic \{[^}]*width: 40px;[^}]*height: 40px;[^}]*border-radius: 11px;[^}]*background: var\(--fw-dept-bg\);[^}]*color: var\(--fw-dept-icon,/)
    expect(css).toMatch(/\.fw-kpi-ic > svg \{\s*width: 18px;\s*height: 18px;/)
    expect(css).toMatch(/\.fw-kpi-n \{\s*font-size: 26px;\s*font-weight: var\(--nds-font-weight-bold\);\s*line-height: 1;\s*letter-spacing: -0\.02em;/)
    expect(css).toMatch(/\.fw-kpi-l \{\s*margin-top: 3px;\s*color: var\(--nds-text-2\);\s*font-size: var\(--nds-font-size-sm\);\s*font-weight: var\(--nds-font-weight-semibold\);/)
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.fw-kpi \{\s*transition: none;/)
    expect(css.replace(/rgb\(var\(--nds-shadow-rgb\) \/ [0-9.]+\)/g, '')).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/)
  })

  it('gh-b-21 (S2 look V03-P01/P15, V13-P26): the number stays on ONE line ("€" never alone above "32,511") and a long one is drawn smaller in a narrow tile, never past it', () => {
    // the number's length rides on the number (a string or a count); a drawn number (an element) keeps the design's 26 px
    const money = renderToStaticMarkup(createElement(KpiTile, { tone: 'violet', icon: createElement(Check), value: '€ 32,511', label: 'Official total' }))
    expect(money).toContain('<span class="fw-kpi-n" style="--fw-kpi-chars:8">€ 32,511</span>')
    const drawn = renderToStaticMarkup(createElement(KpiTile, { tone: 'violet', icon: createElement(Check), value: createElement('b', null, '7'), label: 'x' }))
    expect(drawn).toContain('<span class="fw-kpi-n"><b>7</b></span>')
    const css = uncommented(source('./kpi-tile.css'))
    // every door (the portal's q-portal.css:54 rule, now everywhere): one line, the size from the body's width and the length, 12–26 px
    expect(css).toMatch(/\.fw-kpi-n \{\s*white-space: nowrap;\s*font-size: clamp\(12px, calc\(100cqi \/ \(var\(--fw-kpi-chars, 1\) \* 0\.58\)\), 26px\);\s*\}/)
    expect(css).not.toMatch(/\.fw-portal \.fw-kpi-n/)
    // the body fills the tile beside the icon, is the size container, and stretches across a tile laid out as a column (it never folds to nothing)
    expect(css).toMatch(/\.fw-kpi-body \{\s*flex: 1 1 0;\s*align-self: stretch;\s*container-type: inline-size;\s*\}/)
    // after the design's 26 px rule, so the clamp wins where container units exist
    expect(css.lastIndexOf('font-size: clamp(')).toBeGreaterThan(css.indexOf('font-size: 26px;'))
  })

  it('every tone the tile takes has its colours and its solid step (lib/department, lib/dept-solid)', () => {
    const tones = uncommented(source('../department/department.css'))
    const solid = uncommented(source('../dept-solid/dept-solid.css'))
    for (const tone of ['slate', 'purple', 'emerald', 'pink', 'orange', 'blue', 'yellow', 'red', 'violet', 'cyan', 'indigo', 'brown', 'lime']) {
      expect(tones, tone).toContain(`.fw-dept-tone-${tone} {\n  --fw-dept-bg: var(--nds-grid-tone-${tone}-bg);`)
      expect(solid, tone).toContain(`.fw-dept-tone-${tone} {\n  --fw-dept-solid:`)
    }
  })
})
