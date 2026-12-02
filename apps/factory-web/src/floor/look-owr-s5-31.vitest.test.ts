import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * owr-s5-31 — look10's S5 differences (look/S5.md rows "re-shot 12-02 on 8b00ea2046": S5-19, W-84, F7, W-89; the prototype measured on
 * :8765): the order's "From the floor" card's small ones (step 3) and the floor's faces left over (step 4). Each rule is S5's host rule;
 * the shared face (lib/people-picture), the section kit (lib/record-sections) and packages/ui are never edited. CSS read as text, as
 * look-owr-s5-28 does. Written, run at the end (Owner rule "checks only at the end").
 */

const src = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
/** A rule's body as written in a sheet (the text between `selector {` and its `}`): the FIRST rule of that selector. */
const ruleOf = (css: string, selector: string): string => {
  const at = css.indexOf(`${selector} {`)
  expect(at, selector).toBeGreaterThan(-1)
  return css.slice(at + selector.length + 2, css.indexOf('}', at))
}

describe('step 3 — the order\'s From the floor card: the small ones (S5-19 (4)–(7))', () => {
  const css = src('../areas/production/baskets/baskets.css')
  const view = src('../areas/production/baskets/parts/from-the-floor/FromTheFloorView.tsx')

  it('(4) a photo\'s small line 12.5 px (P `.fph-t small{font-size:12.5px}`) — the photo\'s only; a warning\'s small line keeps 11', () => {
    expect(ruleOf(css, '.fw-ff-pht > .fw-ff-small')).toContain('font-size: var(--nds-font-size-sm-plus);')
    expect(ruleOf(css, '.fw-ff-small')).toContain('font-size: var(--nds-font-size-xs);')
    expect(view).toContain('<span className="fw-ff-pht">')
    expect(view).toContain('<small className="fw-ff-small">')
  })

  it('(4) the times "26/11 07:55" (P fmtT): the web\'s shared formatDayTime, in the warning\'s and the photo\'s line — no second formatter', () => {
    expect(view).toContain("import { formatDayTime } from '../../../../../lib/i18n/format'")
    expect(view).toContain('formatDayTime(late.at, { locale })')
    expect(view).toContain('formatDayTime(photo.at, { locale })')
    expect(view).not.toContain('formatDateTime')
    expect(src('../lib/i18n/format.ts')).toContain('/** `28/10 14:05` — a recent moment in a list, without the year')
  })

  it('(5) the picture\'s corner 12 (P measured 12)', () => {
    const pic = ruleOf(css, '.fw-ff-pic')
    expect(pic).toContain('border-radius: var(--nds-radius-2xl);')
    expect(pic).not.toContain('var(--nds-radius-lg)')
    expect(pic).toContain('width: 56px;')
  })

  it('(6) the row buttons 30 high on a PC and 44 on a phone (P `.btn.sm` 30, `.recpage .btn.sm` 44 under 719): the DS sm + the control height md', () => {
    expect(ruleOf(css, '.fw-ff-acts .nds-btn')).toContain('min-height: var(--nds-control-h-md);')
    expect(css).toContain('@container pt (max-width: 719px) {\n  .fw-ff-acts .nds-btn {\n    min-height: 44px;\n  }\n}')
    // the buttons stay the DS sm (P's 12.5 px, 11 px in); no hand height on the button itself
    expect(view.match(/<Button size="sm" variant="(primary|secondary)" heldReason=\{held\}/g)?.length).toBeGreaterThanOrEqual(4)
    // the tab root is the kit's size container `pt` (lib/record-sections, read only)
    expect(src('../lib/record-sections/record-sections.css')).toContain('.fw-pt { container: pt / inline-size;')
  })

  it('(7) the photos stand 17 px under the late rows: the kit\'s gap 12 + 5 (P `.fphgrid{margin-top:10px}`, measured 17)', () => {
    expect(ruleOf(css, '.fw-ff-rows + .fw-ff-grid')).toContain('margin-top: var(--nds-space-5);')
    expect(src('../lib/record-sections/record-sections.css')).toContain('.fw-pt-body { display: flex; flex-direction: column; gap: var(--nds-space-12); min-width: 0; }')
  })

  it('tokens only: no raw colour in the card\'s rules', () => {
    const block = css.slice(css.indexOf('/* ── From the floor'), css.indexOf('/* ── owb-fl-lm4'))
    expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i)
  })
})
