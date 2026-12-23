import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * owr-s1-21 — S1's last look points (build/scratch/owr-s1/look/r5-left.md, the S1 rows the S1 lead sent): the portal top bar's person
 * name (L1), the office chat info's "People by customer" link (L6), the lock of Your people's "The factory owner decides…" line on a phone
 * (L7), the portal band's back link and status chip (L8), another person's bubble in the panel (L11). CSS pins (no browser in the build;
 * the look copy shows them after the land). L5 (one person, one colour) is pinned in cp/profile/tones-owr-s1-21.vitest.
 */

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const bare = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const ruleOf = (css: string, selector: string) => {
  const at = css.indexOf(`${selector} {`)
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at) + 1)
}

describe('L1 (look r1) — the portal top bar\'s person: the name 16 px in the text colour, the letters in the tone\'s ring', () => {
  const css = bare(read('./portal-shell.css'))
  it('prototype base.css:91-92 `.ptop .tbtn{color:var(--nds-text)}` `.tbtn.person{font-weight:600}`, the portal\'s body size (as the top bar\'s Chat)', () => {
    const rule = ruleOf(css, '.fw-pmenu > .nds-btn')
    expect(rule).toContain('font-weight: var(--nds-font-weight-semibold);')
    expect(rule).toContain('font-size: var(--nds-density-font-body);')
    expect(rule).toContain('color: var(--nds-text);')
  })
  it('the letters: v2.css:67 `.av{border:1px solid var(--t-rule)}` in the emerald tone, inside the 26 px', () => {
    const rule = ruleOf(css, '.fw-pavatar')
    expect(rule).toContain('border: 1px solid var(--fw-person-rule, var(--nds-grid-tone-emerald-rule));') // owr-b-62: the person's own colour
    expect(rule).toContain('box-sizing: border-box;')
  })
})

describe('L6 (look r23) — "People by customer" as the design\'s link button', () => {
  it('prototype base.css:143-144 `.linkbtn`: blue, 600, no underline (underlined on hover), one piece that goes whole to the next line', () => {
    const css = bare(read('../../lib/chat-panel/profile/profile.css'))
    const rule = ruleOf(css, '.fw-cpp-link')
    expect(rule).toContain('display: inline-block;')
    expect(rule).toContain('color: var(--nds-text-link);')
    expect(rule).toContain('font-weight: var(--nds-font-weight-semibold);')
    expect(rule).toContain('text-decoration: none;')
    expect(css).toContain('.fw-cpp-link:hover { text-decoration: underline; }')
    // the link is still the office's ONE door to the page (PeopleList), after the lock note's words
    expect(read('../../lib/chat-panel/profile/view/PeopleList.tsx')).toContain('<a className="fw-cpp-link" href={model.peopleByCustomerHref}>')
  })
})

describe('L7 (look r34, phone) — the lock of "The factory owner decides who works for your brand…"', () => {
  it('prototype portal.js:150 (the lock 13 px on the design\'s page): a 13 px icon IN the line, a space, the words wrapping under it — never a squeezed flex item', () => {
    const css = bare(read('../customer/people/people.css'))
    expect(ruleOf(css, '.fw-ppeople-lock')).toContain('display: block;')
    expect(ruleOf(css, '.fw-ppeople-lock')).not.toContain('display: flex;')
    expect(ruleOf(css, '.fw-ppeople-lock > svg')).toBe('.fw-ppeople-lock > svg {\n  display: inline-block;\n  inline-size: 13px;\n  block-size: 13px;\n  vertical-align: middle;\n}')
    expect(read('../customer/people/view/PeopleView.tsx')).toContain("<Lock size={13} aria-hidden /> <span>{t('people.factory.lock')}</span>")
  })
})

describe('L8 (look r11 r35) — the PORTAL band\'s back link and status chip at the design\'s sizes (portal-shell.css; the DS band untouched)', () => {
  const raw = read('./portal-shell.css')
  const css = bare(raw)
  it('"‹ Orders": base.css:123 `.back` 13 px / 600, gap 4, 4 × 2 around, the 16 px chevron — 67 × 27', () => {
    expect(ruleOf(css, '.fw-pband .nds-detailhdr.dense .back')).toBe('.fw-pband .nds-detailhdr.dense .back {\n  gap: 4px;\n  padding: 4px 2px;\n  font-size: 13px;\n  line-height: 1.45;\n}')
    expect(ruleOf(css, '.fw-pband .nds-detailhdr.dense .back > svg')).toBe('.fw-pband .nds-detailhdr.dense .back > svg {\n  inline-size: 16px;\n  block-size: 16px;\n}')
  })
  it('the life chip: v2.css:70-77 `.chip.line` in the comfortable portal — 26 high, 13 px, 8 / 10 at the sides, the 13 px icon — 106 × 26', () => {
    expect(ruleOf(css, '.fw-pband .fw-pband-meta > .nds-pill.fw-sheet-st')).toBe('.fw-pband .fw-pband-meta > .nds-pill.fw-sheet-st {\n  box-sizing: border-box;\n  min-height: 26px;\n  gap: 6px;\n  padding: 0 10px 0 8px;\n  font-size: 13px;\n}')
    expect(ruleOf(css, '.fw-pband .fw-pband-meta > .nds-pill.fw-sheet-st > svg')).toBe('.fw-pband .fw-pband-meta > .nds-pill.fw-sheet-st > svg {\n  inline-size: 13px;\n  block-size: 13px;\n}')
  })
  it('PC and phone alike: the rules stand before the phone media (one size at every width), and name no fold (band.vitest N-02 counts it)', () => {
    const phoneAt = raw.indexOf('@media (max-width: 719px)')
    expect(raw.indexOf('.fw-pband .nds-detailhdr.dense .back {')).toBeLessThan(phoneAt)
    expect(raw.indexOf('.fw-pband .fw-pband-meta > .nds-pill.fw-sheet-st {')).toBeLessThan(phoneAt)
    // N17 (2026-12-17): the band no longer folds — no fold rule anywhere in the portal's sheet
    expect(raw.match(/is-folded/g)).toBeNull()
    // the band still draws the life chip as the order-cells part (its colours: S2's order-cells.css)
    expect(read('./view/PortalShellView.tsx')).toContain('<StateChip life={band.status.life} note={band.status.note ?? null} stage={band.status.stage ?? null} />')
  })
})

describe('L11 (look cv-C1, r5 r6 r7 r8) — another person\'s bubble IN THE PANEL: the surface with the design\'s 1 px shadow, the name bold', () => {
  const panel = bare(read('../../lib/chat-panel/chat-panel.css'))
  it('v2.css:519 `.wbx{background:var(--nds-surface);box-shadow:0 1px 1px rgb(20 28 38 / .10)}` (the shadow token), notes and floor notes keep their yellow', () => {
    expect(ruleOf(panel, '.fw-cp .fw-rt-msg.is-others:not(.is-note):not(.is-floor) .fw-rt-bub')).toBe('.fw-cp .fw-rt-msg.is-others:not(.is-note):not(.is-floor) .fw-rt-bub {\n  --fw-rt-bub-bg: var(--nds-surface);\n  box-shadow: 0 1px 1px rgb(var(--nds-shadow-rgb) / 0.1);\n}')
  })
  it('v2.css:526 `.wn{font-weight:700;font-size:.9em}` of the door\'s 13.5 / 15 px: 12.15 px in the office, 13.5 px on the portal', () => {
    expect(ruleOf(panel, '.fw-cp .fw-rt-msg.is-others .fw-rt-name')).toBe('.fw-cp .fw-rt-msg.is-others .fw-rt-name {\n  font-size: 12.15px;\n  font-weight: 700;\n}')
    expect(ruleOf(panel, '.fw-cp.is-portal .fw-rt-msg.is-others .fw-rt-name')).toBe('.fw-cp.is-portal .fw-rt-msg.is-others .fw-rt-name {\n  font-size: 13.5px;\n}')
  })
  it('outside the panel nothing moves: card.css keeps its flat bubble (tw- W1.2) and its 500 name', () => {
    const card = bare(read('../../lib/record-thread/card/card.css'))
    expect(card.replace('box-shadow: 0 1px 3px rgb(var(--nds-shadow-rgb) / 0.2);', '')).not.toMatch(/box-shadow/)
    expect(ruleOf(card, '.fw-rt-name')).toContain('font-weight: 500;')
    expect(ruleOf(card, '.fw-rt-bub')).toContain('--fw-rt-bub-bg: var(--nds-surface-raised);')
  })
})

// ---- owr-s1-22 (look r6, r1 light; prototype base.css:91 `.ptop .tbtn{color:var(--nds-text)}`) ----------------------------------------------
describe('owr-s1-22 — the top bar\'s Chat words in the text colour (not pressed)', () => {
  it('the rule names the text colour and leaves the pressed look alone', () => {
    const css = readFileSync(new URL('./portal-shell.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.fw-ptop \.fw-ptop-chat\.nds-btn:not\(\[aria-pressed='true'\]\) \{\s*color: var\(--nds-text\);\s*\}/)
    // owr-s1-23 (look r7 r1): 8 px between the icon and the word, as the design's top-bar buttons (base.css:81).
    expect(css).toMatch(/\.fw-ptop-chat \{\s*position: relative;\s*gap: var\(--nds-space-8\);\s*\}/)
  })
})
