import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * owr-s1-4 step 4.5 — the look, an exact replica (design § 5d, § 5e, § 5t; prototype css v2.css :487-583, :618-622, :671-673, :976-980):
 * the 12 measured points pinned in the panel's css, DS tokens only (no raw colour: `var(--nds-…)`, `rgb(var(--nds-shadow-rgb) / a)`,
 * `color-mix` of tokens), logical properties only (RTL-safe for the floor door).
 */
const css = readFileSync(new URL('./chat-panel.css', import.meta.url), 'utf8')
const bare = css.replace(/\/\*[\s\S]*?\*\//g, '')
// owr-s1-10b: a rule is found where its own selector list starts (the file's start, or after `}` / `{`), never as the tail of a
// grouped list (`.fw-cp.is-over,\n.fw-cp.is-phone {` is not the rule `.fw-cp.is-phone {`), so each pin reads the rule it names.
const escaped = (text: string) => text.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&')
const rule = (selector: string) => {
  const found = new RegExp(`(?:^|[{}])\\s*(${escaped(selector)} \\{)`).exec(bare)
  expect(found, selector).not.toBeNull()
  const at = found!.index + found![0].length - found![1]!.length
  return bare.slice(at, bare.indexOf('}', at))
}

describe('the 12 measured points', () => {
  it('1 the panel: surface, a start border, a soft start shadow, 13.5 px (portal 15), 400 by default', () => {
    const panel = rule('.fw-cp')
    expect(panel).toContain('background: var(--nds-surface)')
    expect(panel).toContain('border-inline-start: 1px solid var(--nds-border)')
    expect(panel).toContain('box-shadow: -8px 0 24px rgb(var(--nds-shadow-rgb) / 0.06)')
    expect(panel).toContain('font-size: 13.5px')
    expect(panel).toContain('var(--fw-cp-w, 400px)')
    expect(rule('.fw-cp.is-portal')).toContain('font-size: 15px')
  })
  it('2 over the page and on a phone: fixed under the top bar, the pop shadow; one layer UNDER the windows, to the bottom edge', () => {
    const over = rule('.fw-cp.is-over,\n.fw-cp.is-phone')
    expect(over).toContain('position: fixed')
    expect(over).toContain('box-shadow: var(--nds-shadow-pop)')
    // owr-s1-10 (look r28, r32; moved pin): the drawer layer (1410) put the panel OVER the DS window backdrop (1400) — the phone's
    // "Delete this message?" sheet lay under the panel (only Cancel peeked out). Now one step under the windows, over the page.
    expect(over).toContain('z-index: calc(var(--nds-z-overlay) - 1)')
    expect(over).not.toContain('--nds-z-drawer')
    // owr-s1-10 (item 2, look r3 – r33 phone; moved pin): to the bottom edge — the composer at the screen's bottom, over the bottom bar.
    expect(over).toContain('inset-block-end: 0;')
    expect(bare).not.toContain('--fw-cp-bottom')
    expect(rule('.fw-cp.is-phone')).toContain('inline-size: 100%')
  })
  it('2b owr-s1-10: the panel no longer measures the bottom bar (it covers it while open)', () => {
    const panel = readFileSync(new URL('./view/ChatPanel.tsx', import.meta.url), 'utf8')
    expect(panel).not.toContain('nds-bottombar')
    expect(panel).not.toContain('--fw-cp-bottom')
    expect(panel).toContain("element.style.setProperty('--fw-cp-top'")
  })
  it('3 the head: min-height 56, padding 8 / 10, a subtle bottom border; title 1.05 em bold, sub .86 em text-2; buttons 32', () => {
    const head = rule('.fw-cp-head')
    expect(head).toContain('min-block-size: 56px')
    expect(head).toContain('padding: 8px 10px')
    expect(head).toContain('border-block-end: 1px solid var(--nds-border-subtle)')
    expect(rule('.fw-cp-htitle')).toContain('font-size: 1.05em')
    expect(rule('.fw-cp-hsub')).toContain('font-size: 0.86em')
    expect(rule('.fw-cp-head .nds-btn,\n.fw-cp-hbtn')).toContain('block-size: 32px')
  })
  it('4 "Show": the cap word 11 px 700 upper case .04 em min 48', () => {
    const cap = rule('.fw-cp-cap')
    for (const bit of ['font-size: 11px', 'font-weight: 700', 'text-transform: uppercase', 'letter-spacing: 0.04em', 'min-inline-size: 48px']) expect(cap).toContain(bit)
  })
  it('5 the tabs: 28 high, radius 15, 12.5 px 600; selected = primary-soft + primary border; the row scrolls sideways', () => {
    const tab = rule('.fw-cp-tab')
    for (const bit of ['block-size: 28px', 'border-radius: 15px', 'font-size: 12.5px', 'font-weight: 600']) expect(tab).toContain(bit)
    expect(rule(".fw-cp-tab[aria-selected='true']")).toContain('background: var(--nds-primary-soft)')
    expect(rule('.fw-cp-tabs')).toContain('overflow-x: auto')
  })
  it('6 rows: padding 11 / 12, gap 10, a subtle bottom border, hover surface-hover', () => {
    const row = rule('.fw-cp-row')
    expect(row).toContain('padding: 11px 12px')
    expect(row).toContain('gap: 10px')
    expect(rule('.fw-cp-row:hover')).toContain('var(--nds-surface-hover)')
  })
  it('7 the picture 40 round', () => {
    const pic = rule('.fw-cp-pic')
    expect(pic).toContain('inline-size: 40px')
    expect(pic).toContain('border-radius: 50%')
  })
  it('8 the time 11.5 px; unread: success text, bold', () => {
    expect(rule('.fw-cp-time')).toContain('font-size: 11.5px')
    expect(rule('.fw-cp-time.is-on')).toContain('color: var(--nds-success-text)')
  })
  it('9 the preview .92 em text-2, its icons 13 px', () => {
    expect(rule('.fw-cp-prev')).toContain('font-size: 0.92em')
    expect(rule('.fw-cp-prev svg')).toContain('inline-size: 13px')
  })
  it('10 the unread pill: 20 high, success, inverse text 11 px 800', () => {
    const pill = rule('.fw-cp-un')
    for (const bit of ['block-size: 20px', 'background: var(--nds-success)', 'color: var(--nds-text-inverse)', 'font-size: 11px', 'font-weight: 800']) expect(pill).toContain(bit)
  })
  it('11 the feed: the quiet dot pattern on surface-sunken (18 px grid, text at 6 %)', () => {
    const feed = rule('.fw-cp .fw-rt-feed')
    expect(feed).toContain('background-color: var(--nds-surface-sunken)')
    expect(feed).toContain('color-mix(in srgb, var(--nds-text) 6%, transparent) 1px')
    expect(feed).toContain('background-size: 18px 18px')
  })
  it('12 the edge: 9 px on the start side, a 3 × 44 grip (border-strong .55), primary on hover / focus / drag; col-resize', () => {
    expect(rule('.fw-cp-edge')).toContain('inline-size: 9px')
    expect(rule('.fw-cp-edge')).toContain('inset-inline-start: -4px')
    const grip = rule('.fw-cp-edge::after')
    expect(grip).toContain('inline-size: 3px')
    expect(grip).toContain('block-size: 44px')
    expect(grip).toContain('opacity: 0.55')
    expect(bare).toContain('body.fw-cp-resizing .fw-cp-edge::after')
    expect(rule('body.fw-cp-resizing')).toContain('cursor: col-resize')
  })
  it('12b owr-s1-10 (look r12): the focused edge draws the design\'s focus line, its full height (base.css:64-65: info blue; dark #9cc2f3)', () => {
    const focus = rule('.fw-cp-edge:focus-visible')
    expect(focus).toContain('outline: 2px solid var(--nds-info)')
    expect(focus).toContain('outline-offset: 2px')
    expect(rule('.dark .fw-cp-edge:focus-visible')).toContain('outline-color: var(--nds-text-link)')
  })
})

describe('owr-s1-10 — a visible keyboard ring on every part of the panel that does not ring itself', () => {
  it('no outline in `--nds-focus-ring` (a box-shadow value: it drew nothing); the DS ring — the primary outline + the soft focus shadow', () => {
    expect(bare).not.toMatch(/outline:[^;]*--nds-focus-ring/)
    for (const selector of ['button.fw-cp-headb:focus-visible,\n.fw-cp-row:focus-visible,\n.fw-cp-tab:focus-visible', '.fw-rt-avb:focus-visible,\n.fw-rt-name-btn:focus-visible']) {
      const ring = rule(selector)
      expect(ring, selector).toContain('outline: 2px solid var(--nds-primary)')
      expect(ring, selector).toContain('box-shadow: var(--nds-focus-ring)')
    }
    expect(rule('button.fw-cp-headb:focus-visible,\n.fw-cp-row:focus-visible,\n.fw-cp-tab:focus-visible')).toContain('outline-offset: -2px')
  })
})

describe('tokens only, logical properties only', () => {
  it('no raw colour (hex, rgb() without the shadow token, hsl)', () => {
    expect(bare).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(bare).not.toMatch(/hsla?\(/)
    // owr-s1-10b: the call is read whole, its nested `var(…)` included (`[^)]*` stopped at the token's own bracket).
    const calls = bare.match(/rgba?\((?:[^()]|\([^()]*\))*\)/g) ?? []
    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) expect(call).toMatch(/^rgb\(var\(--nds-shadow-rgb\) \/ [0-9.]+\)$/)
  })
  it('no physical side (left / right / margin-left …): the floor door is RTL-safe', () => {
    expect(bare).not.toMatch(/(?<![-\w])(left|right)\s*:/)
    expect(bare).not.toMatch(/(margin|padding|border)-(left|right)\b/)
  })
})

describe('owr-s1-26: All of <customer> in the panel', () => {
  it("draws the panel's ONE head — its old head box is no padded row of its own (th8-dock: 549 px in a 399 px card, ⋮ and × off the screen)", () => {
    const box = rule('.fw-rth.fw-aoc-head.is-panel')
    expect(box).toContain('display: block')
    expect(box).toContain('min-block-size: 0')
    expect(box).toContain('padding: 0')
    expect(box).toContain('border: 0')
  })
})
