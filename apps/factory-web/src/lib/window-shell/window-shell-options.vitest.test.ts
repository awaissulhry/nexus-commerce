import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../i18n/locales'
import { CATALOGUE } from '../i18n/messages'
import { WINDOW_SHEET_BELOW, WINDOW_TONES, windowFootOf } from './model'
import { WINDOW_SHELL_NS, windowWordsFor } from './words'

/**
 * owb-of-lm6 (LOOK MATCH; prototype ui.js modalShell + M_ICON; asks S1-webA lm2 and S3-lm2) — the window frame's optional parts:
 * `size: 'full'` (owr-b-35: the design's New order window, 18 px from each edge, at most 1320 wide; its body still scrolling), a
 * minimise button in the head (`onMinimise`),
 * the act's icon (`act.icon`), the way out's own words (`leave`, "Save and close"), the head's icon tile in a tone (`icon` + `tone`),
 * and on a phone the foot stacks (the act full width on top, the way out under it) — for every window. A window that passes none of
 * the new props draws as before (the foot's parts and words unchanged).
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const uncommented = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '')

describe('owb-of-lm6: the new options are optional — the foot of a window that passes none is today\'s', () => {
  it('the parts and the way out stay: Cancel + the act last; Close alone', () => {
    expect(windowFootOf({ acts: true, more: false })).toEqual({ leave: 'cancel', parts: ['grow', 'leave', 'act'] })
    expect(windowFootOf({ acts: false, more: false })).toEqual({ leave: 'close', parts: ['grow', 'leave'] })
    const view = source('./view/WindowShell.tsx')
    expect(view).toContain('{leave ?? t(foot.leave)}')
    expect(view).toContain("icon = Info, tone = 'slate', onMinimise, leave, children }: WindowShellProps")
  })
})

describe('owb-of-lm6: size full, the head\'s tile, minimise, the act\'s icon', () => {
  it('size full is the DS `full` with the window\'s own class: the design\'s New order window, the body keeps its padding and scrolls', () => {
    const view = source('./view/WindowShell.tsx')
    expect(view).toContain("readonly size?: 'md' | 'lg' | 'xl' | 'full'")
    expect(view).toContain("className={size === 'full' ? 'fw-wsh fw-wsh-full' : 'fw-wsh'}")
    const css = uncommented(source('./window-shell.css'))
    // owr-b-35 (35.5, pin moved; prototype css/v2.css:1250 `.cmp.open{…top:…18px;bottom:18px}`, :1291 `width:min(1320px,calc(100vw -
    // 36px))`): 18 px from the top and the bottom, at most 1320 wide — 1320 × 864 at 18 px on a 1440 × 900 screen (was 60 px at each edge)
    expect(css).toMatch(/\.nds-modal\.full\.fw-wsh-full \{[^}]*width: min\(1320px, calc\(100vw - 36px\)\);[^}]*max-width: none;[^}]*height: calc\(100vh - 36px\);[^}]*max-height: calc\(100vh - 36px\);/)
    expect(css).not.toContain('120px')
    expect(css).toMatch(/\.nds-modal\.full\.fw-wsh-full \.nds-modal-b \{[^}]*overflow-y: auto;/)
    // the one `full` window is the New order window (lib/order-draft DraftWindow; its Sent face is `lg`)
    expect(source('../order-draft/view/DraftWindow.tsx')).toContain("size={sent ? 'lg' : 'full'}")
  })
  it('the head\'s icon tile sits left of the name in one of the ten DS group tones (light and dark); no raw colour', () => {
    expect(WINDOW_TONES).toEqual(['slate', 'blue', 'emerald', 'yellow', 'orange', 'red', 'violet', 'pink', 'cyan', 'purple'])
    // owr-b-10: ONE tile part — the factory Modal draws it (lib/i18n/ds-parts → view/WindowTitle); the frame passes its icon and tone.
    const view = source('./view/WindowShell.tsx')
    expect(view).toContain('<Modal open={open} onClose={onClose} icon={icon} tone={tone} title={title} subtitle={subtitle}')
    expect(view).not.toContain('fw-wsh-tile')
    expect(source('./view/WindowTitle.tsx')).toContain('<span className={`fw-wtile fw-dept-tone-${tone}`} aria-hidden="true">')
    const css = uncommented(source('./window-shell.css'))
    expect(css).not.toMatch(/fw-wsh-tile|fw-wsh-tone-/)
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/)
  })
  it('minimise is a quiet head button with its own name (absent: none); the act draws its icon before its words', () => {
    const view = source('./view/WindowShell.tsx')
    expect(view).toContain('const headActions = onMinimise ? (')
    expect(view).toContain("aria-label={t('minimise')}")
    expect(view).toContain('headerActions={headActions}')
    expect(view).toContain('{act.icon ? (')
  })
})

describe('owb-of-lm6: on a phone the foot stacks — every window', () => {
  it('under the sheet width: the act full width on top, the way out under it, the gap gone', () => {
    const css = uncommented(source('./window-shell.css'))
    const phone = css.slice(css.indexOf(`@media (max-width: ${WINDOW_SHEET_BELOW - 1}px)`))
    expect(phone).toMatch(/\.nds-modal\.fw-wsh > \.nds-modal-f \{ flex-direction: column-reverse; align-items: stretch; \}/)
    expect(phone).toMatch(/\.nds-modal\.fw-wsh > \.nds-modal-f > \.grow \{ display: none; \}/)
    expect(phone).toContain('width: 100%;')
  })
})

describe('owb-of-lm24: a full window fills the whole phone screen', () => {
  it('under the sheet width the DS backdrop keeps no 20 px gap around a full window (only around it: no other window changes)', () => {
    const css = uncommented(source('./window-shell.css'))
    const phone = css.slice(css.indexOf(`@media (max-width: ${WINDOW_SHEET_BELOW - 1}px)`))
    expect(phone).toContain('.nds-backdrop:has(> .nds-modal.fw-wsh-full) { padding: 0; }')
    expect(phone).toMatch(/\.nds-modal\.full\.fw-wsh-full \{ width: 100vw; height: 100vh; max-height: 100vh; border-radius: 0; \}/)
    // owr-b-35 (35.5, pin moved): outside the phone width the backdrop pads ONLY a full window, 18 px (the design's 18 px from each edge,
    // v2.css:1250 / :1291) — from the sheet width up, so the phone rule above stays the only one under it; no other window changes.
    const pc = `@media (min-width: ${WINDOW_SHEET_BELOW}px) {\n  .nds-backdrop:has(> .nds-modal.fw-wsh-full) { padding: 18px; }\n}`
    const before = css.slice(0, css.indexOf(`@media (max-width: ${WINDOW_SHEET_BELOW - 1}px)`))
    expect(before).toContain(pc)
    expect(before.replace(pc, '')).not.toContain('.nds-backdrop')
    expect(css.match(/\.nds-backdrop/g)).toHaveLength(2)
    // The class the rule reaches is the one the frame puts on the DS Modal's dialog (a direct child of the backdrop).
    expect(source('./view/WindowShell.tsx')).toContain("className={size === 'full' ? 'fw-wsh fw-wsh-full' : 'fw-wsh'}")
  })
})

describe('owb-of-lm6: the frame\'s new word', () => {
  it('Minimise in every language, read straight from the catalogue', () => {
    for (const locale of LOCALES) expect(CATALOGUE[locale][WINDOW_SHELL_NS]?.['minimise'], locale).toBeTruthy()
    expect(windowWordsFor('en', 'office')('minimise')).toBe('Minimise')
  })
})
