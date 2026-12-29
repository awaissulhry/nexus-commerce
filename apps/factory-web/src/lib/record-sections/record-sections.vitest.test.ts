import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { headButtonsOf as officeHeadButtonsOf, HEAD_BUTTONS_MAX as OFFICE_HEAD_BUTTONS_MAX } from '../../areas/sales/orders/record/production/layout'
import { HEAD_BUTTONS_MAX, headButtonsOf } from './model'
import { render } from '../record-thread/parts/testing' // owb-of-lm25: the head drawn on the server, as the design index draws it
import { Section } from './Kit'

/**
 * owb-b5 (w5.1; design plan § 5i "ONE section kit") — the section kit MOVED from areas/sales/orders/record/view/production/Kit.tsx to
 * lib/record-sections, never copied: every reader imports it from here, areas/** holds no second kit, the kit imports no office or
 * portal code (the boundary guard does not check src/lib, so this pin does, as lib/order-cells' does), and its rules moved verbatim
 * from production.css to record-sections.css (same class names: the office pages stay byte-equal; the lead's DOM diff proves it).
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const read = (path: string): string => readFileSync(join(SRC, path), 'utf8')
const posix = (path: string): string => path.split(sep).join('/')
const OLD_KIT = 'areas/sales/orders/record/view/production/Kit'
const NEW_KIT = 'lib/record-sections/Kit'
const OFF_LIMITS = ['areas', 'portal', 'app', 'floor', 'links', 'shell/office', 'shell/nav', 'shell/switcher', 'shell/palette', 'shell/portal', 'shell/links']

function filesOf(folder: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(folder)) {
    const path = join(folder, name)
    if (statSync(path).isDirectory()) {
      if (name !== 'node_modules' && !name.startsWith('.next')) out.push(...filesOf(path))
    } else if (/\.(ts|tsx|css)$/.test(name)) out.push(path)
  }
  return out
}
const isTest = (file: string): boolean => /\.vitest\.test\.ts$/.test(file)

/** Every module a file names: `import … from '…'`, `import '…'`, `export … from '…'`, `import('…')`, css `@import '…'`. */
const specifiersOf = (source: string): string[] => [...source.matchAll(/(?:\bfrom\s+|\bimport\s+|\bimport\(\s*|@import\s+)['"]([^'"]+)['"]/g)].map((match) => match[1]!)
const targetOf = (file: string, specifier: string): string => posix(relative(SRC, resolve(dirname(file), specifier)))

describe('owb-b5 w5.1: ONE section kit, in lib/record-sections', () => {
  const kit = read('lib/record-sections/Kit.tsx')

  it('the kit and its one rule live here, unchanged: Section, CountsAsOf, InfoTip, PartReading, PartFailed, Quiet, useUnitWords; three head buttons', () => {
    for (const part of ['Section', 'CountsAsOf', 'InfoTip', 'PartReading', 'PartFailed', 'Quiet', 'useUnitWords']) expect(kit, part).toContain(`export function ${part}(`)
    expect(kit).toContain('<section id={id} className="fw-pt-sec fw-so-anchor" aria-labelledby={headId}>')
    expect(kit).toContain("import './record-sections.css'")
    expect(HEAD_BUTTONS_MAX).toBe(3)
    expect(headButtonsOf(['a', 'b', 'c', 'd'])).toEqual({ shown: ['a', 'b', 'c'], more: ['d'] })
    // The office's layout re-exports the same function (its readers and its test keep their import).
    expect(officeHeadButtonsOf).toBe(headButtonsOf)
    expect(OFFICE_HEAD_BUTTONS_MAX).toBe(HEAD_BUTTONS_MAX)
  })

  it('areas/** holds no second kit: no Kit.tsx, no second section root, none of its parts defined again', () => {
    const copies: string[] = []
    for (const file of filesOf(join(SRC, 'areas'))) {
      if (isTest(file)) continue
      const path = posix(relative(SRC, file))
      if (/(^|\/)Kit\.tsx$/.test(path)) copies.push(`${path}: a Kit.tsx`)
      if (!/\.tsx?$/.test(path)) continue
      const text = readFileSync(file, 'utf8')
      if (text.includes('className="fw-pt-sec')) copies.push(`${path}: the kit's section root`)
      for (const part of ['CountsAsOf', 'InfoTip', 'PartReading', 'useUnitWords']) if (text.includes(`export function ${part}(`)) copies.push(`${path}: ${part}`)
    }
    expect(copies).toEqual([])
  })

  it('every reader imports the kit from lib/record-sections (no import of the old place is left; a counting pin: 41 readers at the move)', () => {
    const old: string[] = []
    const readers: string[] = []
    for (const file of filesOf(SRC)) {
      if (isTest(file) || !/\.tsx?$/.test(file)) continue
      for (const specifier of specifiersOf(readFileSync(file, 'utf8'))) {
        if (!specifier.startsWith('.')) continue
        const target = targetOf(file, specifier)
        if (target === OLD_KIT) old.push(posix(relative(SRC, file)))
        if (target === NEW_KIT) readers.push(posix(relative(SRC, file)))
      }
    }
    expect(old).toEqual([])
    expect(readers.length).toBeGreaterThanOrEqual(41)
    for (const reader of ['areas/sales/orders/record/view/FilesTab.tsx', 'areas/sales/orders/record/changes/view/WaitingSection.tsx', 'areas/sales/orders/record/money/view/TotalsSection.tsx', 'areas/sales/orders/record/shipments/view/ShipmentsSection.tsx', 'areas/sales/orders/record/view/production/NowSection.tsx', 'areas/sales/customers/record/view/terms/HoldSection.tsx']) expect(readers, reader).toContain(reader)
  })

  it('the kit imports no office or portal code (type-only and css imports too; packages are fine)', () => {
    const crossings: string[] = []
    for (const file of filesOf(join(SRC, 'lib/record-sections'))) {
      if (isTest(file)) continue
      for (const specifier of specifiersOf(readFileSync(file, 'utf8'))) {
        if (!specifier.startsWith('.')) continue
        const target = targetOf(file, specifier)
        if (OFF_LIMITS.some((root) => target === root || target.startsWith(`${root}/`))) crossings.push(`${posix(relative(SRC, file))} → ${specifier}`)
      }
    }
    expect(crossings).toEqual([])
  })

  it('the rules moved verbatim: record-sections.css holds the kit\'s, production.css keeps only the Production tab\'s own', () => {
    const shared = read('lib/record-sections/record-sections.css')
    const tab = read('areas/sales/orders/record/view/production/production.css')
    const moved = [
      '.fw-pt { container: pt / inline-size; display: flex; flex-direction: column; gap: var(--nds-space-16); min-width: 0; }',
      '.fw-pt-sec { container: sec / inline-size; min-width: 0; scroll-margin-top: var(--nds-space-4); }',
      '.fw-pt-head-r { display: flex; align-items: center; gap: var(--nds-space-6); flex-wrap: wrap; justify-content: flex-end; margin-left: auto; }',
      '.fw-pt-quiet { margin: 0; font-size: var(--nds-font-size-sm); color: var(--nds-text-muted); display: flex; align-items: center; gap: var(--nds-space-6); }',
      '.fw-pt-h3-sp { flex: 1; }',
      '.fw-pt-table { width: 100%; border-collapse: collapse; font-size: var(--nds-font-size-sm); }',
      '.fw-pt .nds-tooltip:not(:hover):not(:focus-within) > .tip { display: none; }',
      '.fw-pt-pairs > .fw-pt-sec > .nds-card { flex: 1 1 auto; }',
    ]
    for (const rule of moved) {
      expect(shared, rule).toContain(rule)
      expect(tab, rule).not.toContain(rule)
    }
    for (const selector of ['.fw-pt-blk {', '.fw-pt-h3 {', '.fw-pt-link {', '.fw-pt-pairs {', '.fw-pt-head {', '.fw-pt-table td {']) expect(tab, selector).not.toContain(`\n${selector}`)
    // The tab's own rules stay in its sheet (Production now, Work orders, the steps, the containers they query).
    for (const own of ['.fw-pt-now {', '.fw-pt-wo {', '.fw-pt-step {', '.fw-pt-cd > .fw-pt-blk { border-top: 0; padding-top: 0; }', '.fw-pt-segs {']) expect(tab, own).toContain(own)
    // The room, never the viewport; tokens only.
    expect(shared).not.toMatch(/@media/)
    expect(shared.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/)
  })

  it('the cascade keeps its order: the kit\'s rules load before the Production tab\'s and before the receipt window\'s', () => {
    const productionTab = read('areas/sales/orders/record/view/ProductionTab.tsx')
    expect(productionTab.indexOf("import './production/production.css'")).toBeGreaterThan(productionTab.indexOf("from './production/NowSection'"))
    const receipt = read('areas/sales/orders/record/view/production/ReceiptDialog.tsx')
    expect(receipt.indexOf("import './receipt.css'")).toBeGreaterThan(receipt.indexOf("lib/record-sections/Kit'"))
  })
})

/**
 * owb-of-lm25 (LOOK MATCH; asks S3 20:33/20:36, S4 20:26/20:3x) — a MARKED section head as the prototype draws it (rec.js sec(),
 * v2.css:917 `.s2h{flex-wrap:wrap}` and V1-20 `.s2h > .s2info{position:absolute;top:0;right:0}`): the title keeps all its words at
 * every width, the buttons sit at its right while they fit and else wrap under it, and the ⓘ stays in the head's top right corner —
 * also at phone width, where it used to wrap to a second row with the buttons. The head without a mark stays as it was.
 */
describe('owb-of-lm25: a marked head keeps its whole title and its ⓘ in the top right corner', () => {
  const icon = createElement('svg', { 'aria-hidden': true })
  const button = createElement('button', { type: 'button', className: 'nds-btn sm', key: 'b' }, 'Change the team…')
  /** The head's markup: from the head to the answer line (a marked head's first line under it) or the section's body. */
  const headOf = (html: string): string => {
    const from = html.indexOf('<div class="fw-pt-head')
    const answer = html.indexOf('<p class="fw-pt-answer', from)
    return html.slice(from, answer > 0 ? answer : html.indexOf('BODY', from))
  }

  it('markup: tile · title · count, then the buttons\' side, then the ⓘ as the head\'s own last part (out of the buttons\' side)', () => {
    const html = render(createElement(Section, { id: 'team', title: 'Team', icon, tone: 'violet', count: 1, answer: 'Team Tilde.', buttons: [button], info: createElement('p', null, 'Who makes it.'), children: 'BODY' }))
    const head = headOf(html)
    const at = (part: string): number => head.indexOf(part)
    expect(at('<div class="fw-pt-head is-marked">')).toBe(0)
    expect(at('fw-sec-tile')).toBeLessThan(at('<h2 class="fw-pt-h2"'))
    expect(at('<h2 class="fw-pt-h2"')).toBeLessThan(at('<span class="fw-sec-n">1</span>'))
    expect(at('<span class="fw-sec-n">1</span>')).toBeLessThan(at('<div class="fw-pt-head-r">'))
    expect(at('<div class="fw-pt-head-r">')).toBeLessThan(at('Change the team…'))
    expect(at('Change the team…')).toBeLessThan(at('<span class="fw-pt-head-i">'))
    expect(head.slice(at('<span class="fw-pt-head-i">'))).toMatch(/^<span class="fw-pt-head-i"><button[^>]*class="nds-detailpop-trigger nds-btn icon"[^>]*aria-label="About Team"/)
    // the buttons' side holds no ⓘ
    const side = head.slice(at('<div class="fw-pt-head-r">'), at('<span class="fw-pt-head-i">'))
    expect(side).not.toContain('nds-detailpop-trigger')
  })

  it('a marked head with only its ⓘ draws no empty buttons\' side; with no ⓘ, no corner part', () => {
    const infoOnly = headOf(render(createElement(Section, { id: 'materials', title: 'Materials', icon, info: createElement('p', null, 'x'), children: 'BODY' })))
    expect(infoOnly).not.toContain('fw-pt-head-r')
    expect(infoOnly).toContain('<span class="fw-pt-head-i">')
    const buttonsOnly = headOf(render(createElement(Section, { id: 'route', title: 'Route of each line', icon, buttons: [button], children: 'BODY' })))
    expect(buttonsOnly).toContain('<div class="fw-pt-head-r">')
    expect(buttonsOnly).not.toContain('fw-pt-head-i')
  })

  it('the head without a mark stays as it was: answer under the title, the ⓘ inside the buttons\' side, no corner part', () => {
    const html = render(createElement(Section, { id: 'now', title: 'Production now', answer: 'On track.', buttons: [button], info: createElement('p', null, 'x'), children: 'BODY' }))
    expect(html).toContain('<div class="fw-pt-head"><div class="fw-pt-head-t"><h2 class="fw-pt-h2" id="fw-pt-h-now">Production now</h2><p class="fw-pt-answer">On track.</p></div><div class="fw-pt-head-r">')
    expect(html).toMatch(/<div class="fw-pt-head-r"><button type="button" class="nds-btn sm">Change the team…<\/button><button[^>]*class="nds-detailpop-trigger nds-btn icon"/)
    expect(html).not.toContain('fw-pt-head-i')
    expect(html).not.toContain('is-marked')
  })

  it('the rules: the ⓘ in the corner (V1-20) with its room kept; the buttons wrap under the title; the title is never cut; unmarked rules untouched', () => {
    const css = read('lib/record-sections/record-sections.css')
    expect(css).toContain('.fw-pt-head.is-marked:has(> .fw-pt-head-i) { position: relative; padding-right: calc(var(--nds-control-h-md) + var(--nds-space-8)); }')
    expect(css).toContain('.fw-pt-head-i { position: absolute; top: 15px; right: 0; translate: 0 -50%; display: inline-flex; }')
    expect(css).toContain('.fw-pt-head.is-marked { align-items: center; flex-wrap: wrap; }')
    expect(css).toContain('.fw-pt-head.is-marked .fw-pt-head-r { flex: 0 1 auto; justify-content: flex-start; margin-left: 0; }')
    // a phone or a page column of ≤ 653 px (prototype q-order.css § 13, V2-30): the buttons under the title on every card, the whole
    // width (under the ⓘ's column too); the ⓘ stays on the title line
    const phone = css.slice(css.indexOf('@container pt (max-width: 619px) {'))
    expect(phone.slice(0, phone.indexOf('\n}'))).toBe(
      [
        '@container pt (max-width: 619px) {',
        '  .fw-pt-head.is-marked:has(> .fw-pt-head-i) { padding-right: var(--nds-space-48); }',
        '  .fw-pt-head.is-marked .fw-pt-head-r { flex: 1 0 100%; justify-content: flex-start; }',
        '  .fw-pt-head.is-marked:has(> .fw-pt-head-i) > .fw-pt-head-r { margin-right: calc(-1 * var(--nds-space-48)); }',
        '  /* …only the ⋯: it stands beside the ⓘ, never alone on a line of its own */',
        '  .fw-pt-head.is-marked .fw-pt-head-r:not(:has(> :not(.nds-menu-wrap))) { flex: none; margin: 0 0 0 auto; }',
        '  .fw-pt-head.is-marked:has(> .fw-pt-head-r > .nds-menu-wrap:only-child) { flex-wrap: nowrap; }',
      ].join('\n'),
    )
    // …and it comes after the all-width rule it narrows (same weight: the later one wins)
    expect(css.indexOf('@container pt (max-width: 619px) {')).toBeGreaterThan(css.indexOf('.fw-pt-head.is-marked .fw-pt-head-r { flex: 0 1 auto;'))
    // never the old squeeze: no nowrap marked head, no ellipsis on its title, no full-row buttons' side for a marked head
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(rules).not.toMatch(/\.fw-pt-head\.is-marked \{[^}]*nowrap/)
    expect(rules).not.toMatch(/\.fw-pt-h2[^{]*\{[^}]*(ellipsis|nowrap)/)
    expect(rules).not.toMatch(/\.fw-pt-head\.is-marked[^{]*\.fw-pt-head-r \{[^}]*1 1 100%/)
    // the head without a mark keeps today's rules
    expect(css).toContain('.fw-pt-head-r { display: flex; align-items: center; gap: var(--nds-space-6); flex-wrap: wrap; justify-content: flex-end; margin-left: auto; }')
    expect(css).toContain('  .fw-pt-head-r { flex: 1 1 100%; justify-content: flex-start; margin-left: 0; }')
  })
})

/**
 * owr-b-11 step 11.2 (look S3 C-11) — the marked section's answer as the design's `.s2a` (prototype `css/v2.css:882`): no size of its own,
 * so the page's body size (`base.css:69` `.app{font-size:var(--d-body)}`: the office 13 px, the portal 16 px = the DS density token of
 * the page), normal weight, the first text colour, line 1.45; a section with no body is `.sec2.quiet` (`js/rec.js:12`): its answer in the
 * second colour. Only the answer: the head, its count and its ⓘ stay as they were.
 */
describe('owr-b-11 11.2: the section answer is the design’s size', () => {
  const icon = createElement('svg', { 'aria-hidden': true })

  it('the rule: the page’s body size (the DS density token), normal weight, the text colour, line 1.45; quiet = the second colour', () => {
    const css = read('lib/record-sections/record-sections.css')
    expect(css).toContain('.fw-pt-answer.is-lead { color: var(--nds-text); font-size: var(--nds-density-font-body); font-weight: var(--nds-font-weight-normal); line-height: 1.45; overflow-wrap: anywhere; }')
    expect(css).toContain('.fw-pt-answer.is-lead.is-quiet { color: var(--nds-text-2); }')
    // the token is the design's --d-body per door: 13 px in the office (standard), 16 px in the portal (comfortable)
    const tokens = readFileSync(join(SRC, '../../../packages/ui/src/styles/tokens.css'), 'utf8')
    expect(tokens).toMatch(/:root, \[data-density='standard'\] \{[^}]*--nds-density-font-body: var\(--nds-font-size-base\);/)
    expect(tokens).toMatch(/\[data-density='comfortable'\] \{[^}]*--nds-density-font-body: 16px;/)
    expect(tokens).toContain('--nds-font-size-base: 13px;')
  })

  it('a section with a body: the plain answer; with nothing under it: the quiet one', () => {
    const full = render(createElement(Section, { id: 'stands', title: 'Where it stands', icon, tone: 'emerald', answer: '1 order in work.', children: createElement('div', null, 'BODY') }))
    expect(full).toContain('<p class="fw-pt-answer is-lead">1 order in work.</p>')
    const empty = render(createElement(Section, { id: 'orders', title: 'Orders', icon, tone: 'orange', answer: 'No order yet.', children: null }))
    expect(empty).toContain('<p class="fw-pt-answer is-lead is-quiet">No order yet.</p>')
  })

  it('only the answer changed: the head’s title, the count chip, the ⓘ corner and the unmarked answer keep their rules', () => {
    const css = read('lib/record-sections/record-sections.css')
    expect(css).toContain('.fw-pt-h2 { margin: 0; font-size: var(--nds-font-size-md); font-weight: var(--nds-font-weight-bold); color: var(--nds-text-strong); }')
    expect(css).toContain('.fw-pt-answer { margin: 0; font-size: var(--nds-font-size-sm); color: var(--nds-text-2); max-width: 1000px; }')
    expect(css).toContain('.fw-pt-head-i { position: absolute; top: 15px; right: 0; translate: 0 -50%; display: inline-flex; }')
    // owr-s2-kit (pin moved to the design, look10/11 S5-19): the count chip is the design's 11.5 px (v2.css:881 `.s2n`)
    expect(css).toMatch(/\.fw-sec-n \{[^}]*font-size: var\(--nds-font-size-xs-plus\);/)
  })
})

// owr-s2-kit (the lead's shared kit job; S5's look10/11 S5-19/21/22 measured the kit against the prototype): the design's card head —
// title 14.5 px in the text colour, the tile's corner 9 px and its mark in the tone's solid step, the count 11.5 px with a 10 px corner,
// the ⓘ a 28 px ghost square (14 px glyph; 44 px on a phone), and the office flag 11.5 px.
describe('owr-s2-kit: the section kit and the office flag as the prototype (v2.css:78, :880-881; base.css:139-141; q-order.css:77)', () => {
  const css = read('lib/record-sections/record-sections.css')
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '')
  it('the title: 14.5 px in the text colour on a marked head; the unmarked head keeps its rule', () => {
    expect(rules).toContain('.fw-pt-head-t.is-marked .fw-pt-h2 { font-size: 14.5px; color: var(--nds-text); }')
    expect(rules).toContain('.fw-pt-h2 { margin: 0; font-size: var(--nds-font-size-md); font-weight: var(--nds-font-weight-bold); color: var(--nds-text-strong); }')
  })
  it('the tile: corner 9 px, the mark in the tone’s solid step — every tone names its DS solid token', () => {
    expect(rules).toMatch(/\.fw-sec-tile \{[^}]*border-radius: 9px;[^}]*color: var\(--fw-sec-solid, var\(--fw-sec-fg\)\);/)
    const tones = [...rules.matchAll(/\.fw-sec-tone-([a-z]+) \{([^}]*)\}/g)]
    expect(tones.length).toBeGreaterThanOrEqual(13)
    for (const [, tone, body] of tones) expect(body, tone).toContain(`--fw-sec-solid: var(--nds-grid-tone-${tone}-solid);`)
  })
  // glitch hunt gh-b-26 (VS14): the solid step is the light one in dark too (slate 1.96:1 on its dark tile) → the tone's own dark words.
  it('dark: the tile’s mark takes the tone’s words (≥ 9:1), every tone names its DS words token; light keeps the solid', () => {
    expect(rules).toContain('.dark .fw-sec-tile { color: var(--fw-sec-fg); }')
    for (const [, tone, body] of rules.matchAll(/\.fw-sec-tone-([a-z]+) \{([^}]*)\}/g)) expect(body, tone).toContain(`--fw-sec-fg: var(--nds-grid-tone-${tone}-fg);`)
    expect(rules.indexOf('.dark .fw-sec-tile {')).toBeGreaterThan(rules.indexOf('.fw-sec-tile {'))
  })
  it('the count: 11.5 px, 700, a 10 px corner, 19 px line', () => {
    expect(rules).toMatch(/\.fw-sec-n \{[^}]*border-radius: 10px;[^}]*font-size: var\(--nds-font-size-xs-plus\);[^}]*line-height: 19px;/)
  })
  it('the ⓘ: a 28 px ghost square with a 14 px glyph; 44 px on a phone, after the pinned phone block', () => {
    expect(rules).toContain('.fw-pt-head-i .nds-detailpop-trigger.nds-btn { width: 28px; height: 28px; justify-content: center; border-radius: 7px; }')
    expect(rules).toContain('.fw-pt-head-i .nds-detailpop-trigger.nds-btn > svg { width: 14px; height: 14px; }')
    const phone = rules.lastIndexOf('@container pt (max-width: 619px) {')
    expect(rules.slice(phone)).toMatch(/^@container pt \(max-width: 619px\) \{\n {2}\.fw-pt-head-i \.nds-detailpop-trigger\.nds-btn \{ width: 44px; height: 44px; \}\n\}/)
  })
  it('a section with no `pt` around it is that room itself: no page draws it without its narrow form', () => {
    const own = /\.fw-pt-sec:not\(:is\(([^)]*)\) \*\) \{ container-name: sec pt; \}/.exec(rules)
    expect(own).not.toBeNull()
    expect(rules.indexOf('.fw-pt-sec { container: sec / inline-size;')).toBeLessThan(own!.index)
    // Every other box of the web that is a `pt` stands in the list, and nothing else does.
    const rooms = filesOf(SRC)
      .filter((file) => file.endsWith('.css'))
      .flatMap((file) => [...readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{[^{}]*\bcontainer(?:-name)?:\s*([^;}/]*)/g)])
      .filter(([, selector, names]) => names!.trim().split(/\s+/).includes('pt') && !selector!.includes('.fw-pt-sec'))
      .map(([, selector]) => selector!.trim())
    expect(own![1]!.split(', ').sort()).toEqual(rooms.sort())
  })
  it('the office flag: 11.5 px, 700 (v2.css:78 `.flag`)', () => {
    const flag = read('lib/orders-sheet/view/office-cards.css').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(flag).toMatch(/\.fw-oc-flag \{[^}]*font-size: var\(--nds-font-size-xs-plus\);\s*font-weight: var\(--nds-font-weight-bold\);/)
  })
})
