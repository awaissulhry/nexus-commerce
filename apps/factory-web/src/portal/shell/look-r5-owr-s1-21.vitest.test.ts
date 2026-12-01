import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * owr-s1-21 — S1's last look points (build/scratch/owr-s1/look/r5-left.md, the S1 rows): the portal top bar's person name (L1), the
 * office chat info's "People by customer" link (L6), the lock of Your people's "The factory owner decides…" line on a phone (L7). CSS
 * pins (no browser in the build; the look copy shows them after the land).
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
    expect(rule).toContain('border: 1px solid var(--nds-grid-tone-emerald-rule);')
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
  it('prototype portal.js:150 + base.css:62: a 16 px icon IN the line, a space, the words wrapping under it — never a squeezed flex item', () => {
    const css = bare(read('../customer/people/people.css'))
    expect(ruleOf(css, '.fw-ppeople-lock')).toContain('display: block;')
    expect(ruleOf(css, '.fw-ppeople-lock')).not.toContain('display: flex;')
    expect(ruleOf(css, '.fw-ppeople-lock > svg')).toBe('.fw-ppeople-lock > svg {\n  display: inline-block;\n  inline-size: 16px;\n  block-size: 16px;\n  vertical-align: middle;\n}')
    expect(read('../customer/people/view/PeopleView.tsx')).toContain("<Lock size={16} aria-hidden /> <span>{t('people.factory.lock')}</span>")
  })
})
