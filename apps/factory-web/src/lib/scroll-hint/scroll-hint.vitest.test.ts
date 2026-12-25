import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../i18n/provider'
import { EDGE_WIDTH_PX, MORE_RIGHT_PX, NO_EDGE, hasMoreRight, moreRight, oneViewStep, sameEdge } from './model'
import { ScrollHint } from './ScrollHint'
import { scrollHintWordsFor } from './words'

/**
 * owr-b-13 13.4 (look S4 K6) — the design's sideways-scroll hint (prototype js/app.js:323-326 `sheetEdge`, css/v2.css:1380-1383
 * `.sheetmore`): a soft edge and a round "›" on the right of a grid or strip, only while there is more to the right; the "›" scrolls one
 * view. Static markup (no DS Modal; the effects that measure do not run on the server) + the pure rules + the CSS as text.
 */
const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const uncommented = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '')
const draw = (props: Parameters<typeof ScrollHint>[0], locale: 'en' | 'it' = 'en'): string =>
  renderToStaticMarkup(createElement(I18nProvider, { locale, messages: {}, children: createElement(ScrollHint, props) }))

describe('owr-b-13 13.4 — the scroll hint', () => {
  it('wraps the children in its own scroll box, then the edge (decoration) and the "›" button with its name; nothing shown before a measure', () => {
    const html = draw({ children: createElement('table', null, createElement('tbody')) })
    expect(html).toMatch(/^<div class="fw-shint" data-more="false"><div class="fw-shint-scroll"><table><tbody><\/tbody><\/table><\/div>/)
    expect(html).toMatch(/<span class="fw-shint-edge" aria-hidden="true" style="[^"]*"><\/span>/)
    expect(html).toMatch(/<button type="button" class="fw-shint-more" aria-label="See more on the right" style="[^"]*"><span aria-hidden="true">›<\/span><\/button><\/div>$/)
  })

  it('with `scroller` the children are not wrapped: the hint reads the element the selector names', () => {
    const html = draw({ scroller: '.ag-center-cols-viewport', className: 'fw-x', children: createElement('div', { className: 'grid' }) })
    expect(html).toMatch(/^<div class="fw-shint fw-x" data-more="false"><div class="grid"><\/div><span class="fw-shint-edge"/)
    expect(html).not.toContain('fw-shint-scroll')
  })

  it('its name in en and it; a page may give its own', () => {
    expect(draw({ children: 'x' }, 'it')).toContain('aria-label="Vedi altro a destra"')
    expect(draw({ children: 'x', label: 'More sizes' })).toContain('aria-label="More sizes"')
    expect(scrollHintWordsFor('en', 'office')('more')).toBe('See more on the right')
    expect(scrollHintWordsFor('it', 'outside')('more')).toBe('Vedi altro a destra')
    const en = JSON.parse(source('../../../messages/en/scroll-hint.json')) as Record<string, string>
    const it = JSON.parse(source('../../../messages/it/scroll-hint.json')) as Record<string, string>
    expect(Object.keys(it)).toEqual(Object.keys(en))
  })

  it('shows while more than the design’s 6 px are out of sight on the right (js/app.js:324)', () => {
    expect(MORE_RIGHT_PX).toBe(6)
    expect(hasMoreRight({ scrollWidth: 1000, clientWidth: 600, scrollLeft: 0 })).toBe(true)
    expect(hasMoreRight({ scrollWidth: 1000, clientWidth: 600, scrollLeft: 393 })).toBe(true)
    expect(hasMoreRight({ scrollWidth: 1000, clientWidth: 600, scrollLeft: 394 })).toBe(false)
    expect(hasMoreRight({ scrollWidth: 600, clientWidth: 600, scrollLeft: 0 })).toBe(false)
  })

  it('"›" scrolls one view less the 30 px edge (the covered column stays in sight); never less than the edge', () => {
    expect(EDGE_WIDTH_PX).toBe(30)
    expect(oneViewStep(390)).toBe(360)
    expect(oneViewStep(20)).toBe(30)
    expect(sameEdge(NO_EDGE, { on: false, top: 0, height: 0 })).toBe(true)
    expect(sameEdge(NO_EDGE, { on: true, top: 0, height: 0 })).toBe(false)
    // A grid whose buttons stand still at the right end: the "›" stands on the line before them, never on a button.
    expect(sameEdge(NO_EDGE, { on: false, top: 0, height: 0, held: 56 })).toBe(false)
    expect([moreRight(), moreRight(0), moreRight(56)]).toEqual([0, 0, 40])
    // One press goes on by what is in sight between the two ends that stand still, never past a column and never back.
    expect([oneViewStep(1000), oneViewStep(1000, 256 + 56), oneViewStep(300, 400)]).toEqual([970, 658, 30])
  })

  it('the view measures on scroll inside, on a resize of the window, the box or its content, and moves smooth unless reduced motion', () => {
    const view = source('./ScrollHint.tsx')
    expect(view).toContain("root.addEventListener('scroll', onChange, { capture: true, passive: true })")
    expect(view).toContain("window.addEventListener('resize', onChange)")
    expect(view).toContain('new ResizeObserver(onChange)')
    // A grid's scroll box may be drawn later than the hint around it: it is watched from the moment it is there.
    expect(view).toContain('born?.observe(root, { childList: true, subtree: true })')
    expect(view).toContain("window.matchMedia('(prefers-reduced-motion: reduce)').matches")
    expect(view).toContain("box.scrollBy({ left: oneViewStep(box.clientWidth, heldLeft(box) + heldRight(box)), behavior: still ? 'auto' : 'smooth' })")
    expect(view).not.toMatch(/from '@nexus\/ui\/components'/)
  })

  it('the design’s edge and circle; hidden (out of the Tab order) while nothing is more; reduced motion; DS tokens only', () => {
    const css = uncommented(source('./scroll-hint.css'))
    expect(css).toMatch(/\.fw-shint \{\s*position: relative;/)
    expect(css).toMatch(/\.fw-shint-edge \{[^}]*position: absolute;[^}]*right: 0;[^}]*z-index: 6;[^}]*width: 30px;[^}]*border-radius: 0 0 var\(--nds-radius-2xl\) 0;[^}]*background: linear-gradient\(to left, rgb\(var\(--nds-shadow-rgb\) \/ 0\.14\), transparent\);[^}]*opacity: 0;[^}]*pointer-events: none;[^}]*transition: opacity 0\.15s ease;/)
    expect(css).toMatch(/\.dark \.fw-shint-edge \{\s*background: linear-gradient\(to left, rgb\(var\(--nds-shadow-rgb\) \/ 0\.4\), transparent\);/)
    expect(css).toMatch(/\.fw-shint\[data-more='true'\] \.fw-shint-edge \{\s*opacity: 1;/)
    expect(css).toMatch(/\.fw-shint-more \{[^}]*width: 32px;[^}]*height: 32px;[^}]*opacity: 0;[^}]*visibility: hidden;/)
    expect(css).toMatch(/\.fw-shint\[data-more='true'\] \.fw-shint-more \{\s*opacity: 1;\s*visibility: visible;/)
    expect(css).toMatch(/\.fw-shint-more > span \{[^}]*width: 22px;[^}]*height: 22px;[^}]*background: var\(--nds-surface\);[^}]*color: var\(--nds-text\);[^}]*box-shadow: 0 1px 4px rgb\(var\(--nds-shadow-rgb\) \/ 0\.28\);[^}]*font-size: 16px;[^}]*font-weight: var\(--nds-font-weight-bold\);/)
    expect(css).toMatch(/\.fw-shint-more:focus-visible > span \{\s*outline: 2px solid var\(--nds-primary\);/)
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[^}]*\.fw-shint-edge,[^}]*\{\s*transition: none;/)
    expect(css.replace(/rgb\(var\(--nds-shadow-rgb\) \/ [0-9.]+\)/g, '')).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/)
  })
})
