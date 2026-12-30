import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { WINDOW_SHEET_BELOW } from './model'

/**
 * owr-b-11 step 11.1 — the design's window frame for every office and portal window (prototype `css/base.css:218-223`, `css/v2.css:413-414`,
 * `css/v2.css:609`, `css/v2.css:848-861`; `js/app.js:64` the window root's density per door), by CSS on the DS Modal (packages/ui read
 * only): the name 17 px, the door's body size, head 16/20, body 18/20, a GREY foot 14/20 with 38 px buttons (44 in the portal), corner
 * 16 + a subtle line + the design's shadow, the scrim blurred 3 px, and on a phone a bottom sheet (corners 18 18 0 0, 92 % high, the
 * buttons stacked, 46 px). The floor keeps its own frame.
 */
const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const uncommented = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '')

interface Rule {
  /** The @media it sits in ('' at the top). */
  readonly at: string
  readonly selector: string
  readonly body: string
}
/** The style rules of a sheet (keyframes left out), each with the @media it sits in. */
function rulesOf(css: string): Rule[] {
  const out: Rule[] = []
  const walk = (chunk: string, at: string): void => {
    let from = 0
    for (;;) {
      const open = chunk.indexOf('{', from)
      if (open < 0) return
      const prelude = chunk.slice(from, open).trim().replace(/\s+/g, ' ')
      let depth = 1
      let end = open + 1
      while (end < chunk.length && depth > 0) {
        if (chunk[end] === '{') depth++
        else if (chunk[end] === '}') depth--
        end++
      }
      const inner = chunk.slice(open + 1, end - 1)
      if (prelude.startsWith('@media')) walk(inner, prelude)
      else if (!prelude.startsWith('@keyframes')) out.push({ at, selector: prelude, body: inner })
      from = end
    }
  }
  walk(uncommented(css), '')
  return out
}

const css = source('./window-frame.css')
const rules = rulesOf(css)
const PAGE = `:where([data-fw-door='office'], [data-fw-door='portal'])`
const PORTAL = `:where([data-fw-door='portal'])`
/** The LOOK: every office / portal window, DetailModal and the table windows too; not the media viewer, the floor, the More sheet. */
const LOOK = ".nds-modal[role='dialog']:where(:not(.full, .fw-floor-dialog, .nds-moresheet), .fw-wsh-full)"
/** The ROOM: as LOOK, less a detail and a table window (the DS's own room). */
const ROOM = ".nds-modal[role='dialog']:where(:not(.full, .detail, .xxl, .fw-floor-dialog, .nds-moresheet), .fw-wsh-full)"
/** The phone SHEET: the dialog under the backdrop, one step heavier than the DS sheet. */
const SHEET = ".nds-modal[role='dialog'][aria-modal='true']:where(:not(.full, .detail, .xxl, .fw-floor-dialog, .nds-moresheet))"
const PHONE = `@media (max-width: ${WINDOW_SHEET_BELOW - 1}px)`
/** owr-b-14 (14.2): THE danger button (the DS's `.nds-btn.danger`), on every office and portal page. */
const DANGER = '.nds-btn.danger'

/** The declarations of the ONE rule with exactly this selector in this @media. */
const ruleOf = (selector: string, at = ''): string => {
  const found = rules.filter((rule) => rule.selector === selector && rule.at === at)
  expect(found, `${at} ${selector}`).toHaveLength(1)
  return found[0]!.body
}

describe('owr-b-11 11.1 — the window frame reaches every office and portal window, never the floor', () => {
  it('the factory Modal loads the frame (both shells load lib/i18n/ds-parts) and passes its props to the DS Modal untouched', () => {
    const parts = source('../i18n/ds-parts.tsx')
    expect(parts).toContain("import '../window-shell/window-frame.css'")
    // owr-b-18 (18.1, pin moved): `width` is the Modal's one new prop
    expect(parts).toContain('export const Modal = ({ icon, tone, title, width, help = true, ...props }: ModalProps) => {') // owr-b-60: a body (the Back-closes hook); help: the app's own Help in the head
    // no sheet, class or size of its own: a floor window opens exactly as it asks — its one class is the design width a window NAMES
    // (owr-b-18, opt-in: without `width` the window's own className passes untouched, window-design-options.vitest.test.ts)
    const modal = parts.slice(parts.indexOf('export const Modal ='), parts.indexOf('export const DetailModal'))
    expect(modal).not.toMatch(/\bsheet\b|size=/)
    expect(modal.match(/className=/g)).toEqual(['className='])
    expect(modal).toContain('className={classWithWidth(props.className, width)}')
    for (const shell of ['../../shell/office/view/OfficeShellView.tsx', '../../portal/shell/view/PortalShellView.tsx']) expect(source(shell), shell).toContain('i18n/ds-parts')
  })

  it('every rule is scoped to the office or the portal page, and every window rule leaves the floor window out by name', () => {
    expect(rules.length).toBeGreaterThan(20)
    for (const rule of rules) {
      expect(rule.selector.startsWith(`${PAGE} `) || rule.selector.startsWith(`${PORTAL} `), rule.selector).toBe(true)
      // a window rule names the floor's window to leave it out — but the one rule of WindowShell's own `full` window (never on the floor)
      if (rule.selector.endsWith(".nds-modal[role='dialog'].fw-wsh-full")) continue
      // owr-b-14 (14.2, pin moved): the danger button's two rules are no window rules — every office and portal danger button (a window's
      // foot, a band, a page); the floor stays out by the page scope alone (no floor page draws the office or portal root, the test below).
      if (rule.selector === `${PAGE} ${DANGER}` || rule.selector === `${PAGE} ${DANGER}:hover:not(:disabled)`) continue
      expect(rule.selector, rule.selector).toContain('.fw-floor-dialog')
    }
  })

  it('the floor keeps its frame: no floor page draws the office or portal root, and floor.css keeps its own window rules', () => {
    const floor = fileURLToPath(new URL('../../floor/', import.meta.url))
    const views: string[] = []
    const walk = (folder: string): void => {
      for (const name of readdirSync(folder)) {
        const path = join(folder, name)
        if (statSync(path).isDirectory()) walk(path)
        else if (/\.tsx$/.test(name) && !/\.test\./.test(name)) views.push(path)
      }
    }
    walk(floor)
    expect(views.length).toBeGreaterThan(20)
    for (const view of views) expect(readFileSync(view, 'utf8'), view).not.toMatch(/className=["'`{][^"'`}]*\bfw-(office|portal)\b(?!-)/)
    const floorCss = uncommented(source('../../floor/floor.css'))
    expect(floorCss).toContain('.nds-modal.fw-floor-dialog .nds-modal-h .t {\n  font-size: 20px;')
    expect(floorCss).toContain('.nds-backdrop.sheet > .nds-modal.fw-floor-dialog > .nds-modal-grab {\n  display: none;')
  })

  it('the selectors stand on what the DS Modal draws: role="dialog" + aria-modal on `.nds-modal`, a direct child of `.nds-backdrop`, the sheet under 720 px', () => {
    const modal = source('../../../../../packages/ui/src/components/Modal.tsx')
    expect(modal).toContain('role="dialog"')
    expect(modal).toContain('aria-modal="true"')
    expect(modal).toMatch(/className=\{\['nds-modal',/)
    expect(modal).toMatch(/className=\{\['nds-backdrop',/)
    expect(source('../../../../../packages/ui/src/components/modalSheet.css')).toContain(PHONE)
  })
})

describe('owr-b-11 11.1 — the design values (file:line in window-frame.css)', () => {
  it('the scrim: the design colour rgb(20 28 38) = the DS shadow colour, at .45, blurred 3 px (base.css:218, v2.css:609)', () => {
    const scrim = ruleOf(`${PAGE} .nds-backdrop:has(> ${LOOK})`)
    expect(scrim).toContain('background: rgb(var(--nds-shadow-rgb) / 0.45);')
    expect(scrim).toContain('-webkit-backdrop-filter: blur(3px);')
    expect(scrim).toContain('backdrop-filter: blur(3px);')
    expect(source('../../../../../packages/ui/src/styles/tokens.css')).toContain('--nds-shadow-rgb: 20 28 38;')
  })

  it('the window: corner 16, a subtle line, the design shadow, the door body size (v2.css:848, v2.css:413)', () => {
    const win = ruleOf(`${PAGE} ${LOOK}`)
    expect(win).toContain('border: 1px solid var(--nds-border-subtle);')
    expect(win).toContain('border-radius: 16px;')
    expect(win).toContain('box-shadow: 0 24px 64px rgb(var(--nds-shadow-rgb) / 0.28), 0 2px 8px rgb(var(--nds-shadow-rgb) / 0.12);')
    expect(win).toContain('font-size: var(--nds-density-font-body);')
    expect(ruleOf(`${PAGE} ${LOOK} > .nds-modal-b`)).toContain('font-size: var(--nds-density-font-body);')
    // the portal's windows read the comfortable density (16 px) from <body>, the office's the standard one (13 px)
    expect(source('../../portal/shell/PortalShell.tsx')).toContain("body.setAttribute('data-density', 'comfortable')")
  })

  it('the head: the name 17 px / 1.25 / -.005em, the line under it 12.5 px · 500 · second colour; 16 / 20, centred, gap 12 (v2.css:849)', () => {
    const name = ruleOf(`${PAGE} ${LOOK} > .nds-modal-h > .nds-modal-hl > .t`)
    expect(name).toContain('font-size: 17px;')
    expect(name).toContain('line-height: 1.25;')
    expect(name).toContain('letter-spacing: -0.005em;')
    const sub = ruleOf(`${PAGE} ${LOOK} > .nds-modal-h > .nds-modal-hl > .sub`)
    expect(sub).toContain('font-size: var(--nds-font-size-sm-plus);')
    expect(sub).toContain('font-weight: var(--nds-font-weight-medium);')
    expect(sub).toContain('color: var(--nds-text-2);')
    const head = ruleOf(`${PAGE} ${ROOM} > .nds-modal-h`)
    expect(head).toContain('padding: 16px 20px;')
    expect(head).toContain('align-items: center;')
    expect(head).toContain('gap: 12px;')
    expect(ruleOf(`${PAGE} ${ROOM} > .nds-modal-h > .nds-modal-hl > .t`)).toContain('margin-top: 0;')
    const close = ruleOf(`${PAGE} ${ROOM} > .nds-modal-h .nds-modal-x`, `@media (min-width: ${WINDOW_SHEET_BELOW}px)`)
    expect(close).toContain('width: 34px;')
    expect(close).toContain('height: 34px;')
    expect(close).toContain('border-radius: 9px;')
  })

  it('the body 18 / 20; the foot GREY, 14 / 20, gap 10, its buttons 38 px · padding 0 16 · corner 9 · 600 · the label size (v2.css:851)', () => {
    expect(ruleOf(`${PAGE} ${ROOM} > .nds-modal-b`)).toContain('padding: 18px 20px;')
    expect(ruleOf(`${PAGE} ${LOOK} > .nds-modal-f`)).toContain('background: var(--nds-surface-raised);')
    const foot = ruleOf(`${PAGE} ${ROOM} > .nds-modal-f`)
    expect(foot).toContain('padding: 14px 20px;')
    expect(foot).toContain('gap: 10px;')
    const buttons = ruleOf(`${PAGE} ${LOOK} > .nds-modal-f .nds-btn`)
    expect(buttons).toContain('min-height: 38px;')
    expect(buttons).toContain('padding: 0 16px;')
    expect(buttons).toContain('border-radius: 9px;')
    expect(buttons).toContain('font-weight: 600;')
    expect(buttons).toContain('font-size: var(--nds-density-font-label);')
    expect(ruleOf(`${PAGE} ${LOOK} > .nds-modal-b:last-child`)).toContain('border-bottom: 0;')
    // WindowShell's body is the design's `.mbody` grid: its parts 14 px apart; its `full` window pads as every window
    const shell = uncommented(source('./window-shell.css'))
    expect(shell).toMatch(/\.fw-wsh-body \{[^}]*gap: var\(--nds-space-14\);/)
    expect(shell).toContain('.nds-modal.full.fw-wsh-full .nds-modal-b { display: block; overflow-y: auto; padding: 18px 20px; }')
    expect(shell).toContain('.nds-modal.full.fw-wsh-full > .nds-modal-h { padding: 16px 20px; }')
  })

  it('the PORTAL foot buttons are 44 px at every width (v2.css:414 outweighs :851 and :860): the last rule, after the phone one', () => {
    const portal = `${PORTAL} ${LOOK} > .nds-modal-f .nds-btn`
    expect(ruleOf(portal)).toContain('min-height: 44px;')
    const last = rules.findIndex((rule) => rule.selector === portal)
    const phone = rules.findIndex((rule) => rule.at === PHONE && rule.selector === `${PAGE} ${ROOM} > .nds-modal-f .nds-btn`)
    expect(phone).toBeGreaterThan(-1)
    expect(last).toBeGreaterThan(phone)
  })

  it('PHONE: a bottom sheet the full width, corners 18 18 0 0, 92 % high, no grab bar, the buttons stacked full width 46 px (v2.css:860)', () => {
    const backdrop = ruleOf(`${PAGE} .nds-backdrop:has(> ${SHEET})`, PHONE)
    expect(backdrop).toContain('align-items: flex-end;')
    expect(backdrop).toContain('padding: 0;')
    const sheet = ruleOf(`${PAGE} .nds-backdrop > ${SHEET}`, PHONE)
    expect(sheet).toContain('width: 100%;')
    expect(sheet).toContain('max-width: none;')
    expect(sheet).toContain('max-height: 92vh;')
    expect(sheet).toContain('border-radius: 18px 18px 0 0;')
    expect(sheet).toContain('border-bottom: 0;')
    expect(ruleOf(`${PAGE} .nds-backdrop.sheet > ${SHEET} > .nds-modal-grab`, PHONE)).toContain('display: none;')
    const foot = ruleOf(`${PAGE} ${ROOM} > .nds-modal-f`, PHONE)
    expect(foot).toContain('flex-direction: column-reverse;')
    expect(foot).toContain('align-items: stretch;')
    const buttons = ruleOf(`${PAGE} ${ROOM} > .nds-modal-f .nds-btn`, PHONE)
    expect(buttons).toContain('width: 100%;')
    expect(buttons).toContain('min-height: 46px;')
    expect(buttons).toContain('justify-content: center;')
    // the entrance: up from 24 px in .2 s (v2.css:861), the window's own in .16 s (v2.css:609); none for less motion
    expect(uncommented(css)).toMatch(/@keyframes fw-win-sheetin \{\s*from \{\s*opacity: 0\.6;\s*transform: translateY\(24px\);/)
    expect(uncommented(css)).toMatch(/@keyframes fw-win-in \{\s*from \{\s*opacity: 0;\s*transform: translateY\(2%\) scale\(0\.985\);/)
    expect(ruleOf(`${PAGE} ${LOOK}`, '@media (prefers-reduced-motion: no-preference)')).toContain('animation: fw-win-in 0.16s ease;')
  })

  it('a detail and a table window keep the DS room, and are a full screen on a phone with no corner and no line', () => {
    expect(ROOM).toContain('.detail, .xxl')
    expect(SHEET).toContain('.detail, .xxl')
    expect(LOOK).not.toContain('.detail')
    const full = ruleOf(`${PAGE} ${LOOK}:is(.detail, .xxl)`, '@media (max-width: 760px)')
    expect(full).toContain('border: 0;')
    expect(full).toContain('border-radius: 0;')
  })

  it('DS tokens only: no hex, no hsl, and every rgb() is the DS shadow colour at a strength', () => {
    const rulesText = uncommented(css)
    expect(rulesText).not.toMatch(/#[0-9a-fA-F]{3,8}\b|hsla?\(|rgba\(/)
    const every = rulesText.match(/rgb\(/g)?.length ?? 0
    const shadow = rulesText.match(/rgb\(var\(--nds-shadow-rgb\) \/ 0\.\d+\)/g)?.length ?? 0
    expect(every).toBe(3)
    expect(shadow).toBe(every)
  })
})

// ---- owr-b-14 (14.2; BASE look B-11 "kit-wide, every danger button"): the design's danger red, white words, light AND dark ----
describe('owr-b-14 14.2 — every office and portal danger button in the design\'s red with white words (v2.css:835, base.css:11/:34)', () => {
  const tokens = source('../../../../../packages/ui/src/styles/tokens.css')
  const primitives = uncommented(source('../../../../../packages/ui/src/styles/primitives.css'))

  it('the button\'s two tokens point at the DS\'s --nds-red-700 (#c0392b, the Owner\'s pick owr-b-15) and --nds-white, on the button, in the office and portal page scope', () => {
    const danger = ruleOf(`${PAGE} ${DANGER}`)
    expect(danger).toContain('--nds-danger-strong: var(--nds-red-700);')
    expect(danger).toContain('--nds-text-inverse: var(--nds-white);')
    // nothing else: the DS rule keeps drawing the fill, the border and the words from these two tokens
    expect(danger.split(';').filter((part) => part.trim()).length).toBe(2)
    expect(primitives).toMatch(/\.nds-btn\.danger \{\s*background: var\(--nds-danger-strong\);\s*border-color: var\(--nds-danger-strong\);\s*color: var\(--nds-text-inverse\);/)
  })

  it('the values are one in BOTH themes: --nds-red-700 = #c0392b (white on it 5.44:1, AA) and the dark scope never changes it; --nds-white = #ffffff', () => {
    expect(tokens).toContain('--nds-red-700: #c0392b;')
    expect(tokens.match(/--nds-red-700:/g)).toHaveLength(1) // one value, light and dark alike
    expect(tokens.match(/--nds-white:/g)).toHaveLength(1)
    expect(tokens).toContain('--nds-white: #ffffff;')
    // the DS's own dark danger (salmon, dark words) is what the button no longer reads
    expect(tokens).toContain('--nds-danger-strong: #f79289;')
  })

  it('hover: the design\'s fill does not change (base.css:132 loses to v2.css:835), so the DS\'s darkening is lifted, one step heavier', () => {
    expect(ruleOf(`${PAGE} ${DANGER}:hover:not(:disabled)`)).toContain('filter: none;')
    expect(primitives).toMatch(/\.nds-btn\.danger:hover \{\s*filter: brightness\(0\.92\);/)
  })

  it('scoped on the button, never re-pointed for the page: the strong red of notices, rules and icons stays the DS\'s', () => {
    const rulesText = uncommented(css)
    expect(rulesText.match(/--nds-danger-strong:/g)).toHaveLength(1)
    for (const rule of rules) if (rule.body.includes('--nds-danger-strong')) expect(rule.selector).toBe(`${PAGE} ${DANGER}`)
    // the floor keeps its own kit: no floor root in the scope
    expect(PAGE).not.toContain('floor')
  })
})

// ---- owr-b-35 (look S2 round 7; shared-asks 2026-12-01 08:55): a window's fields, its field chips and its focus ring as the design ----
describe('owr-b-35 35.2–35.4 — a field in a window: 38 px, its chips 34 px, the design’s blue focus ring (light and dark)', () => {
  const primitives = uncommented(source('../../../../../packages/ui/src/styles/primitives.css'))
  const components = uncommented(source('../../../../../packages/ui/src/styles/components.css'))
  const tokens = source('../../../../../packages/ui/src/styles/tokens.css')
  const ui = (path: string): string => source(`../../../../../packages/ui/src/${path}`)
  const declarations = (body: string): number => body.split(';').filter((part) => part.trim()).length
  const CONTROLS = ':where(.nds-field-w > .nds-field:not(.sm, .xs), .nds-field-w > .nds-field-row > .nds-field:not(.sm, .xs), .nds-field-w > .nds-select:not(.sm, .xs) > select, .nds-field-w > .fw-date > .nds-field:not(.sm, .xs), .nds-field-w > .nds-listbox:not(.sm, .xs) > .nds-listbox-btn)'
  const FIELDS = `${PAGE} :where(${LOOK}) ${CONTROLS}`
  const CHIPS = `${PAGE} :where(${LOOK}) .nds-field-lbl + [role='group'] > .nds-fchip`
  const FOCUSED = ':is(.nds-field:focus-within, .nds-textarea:focus, .nds-select > select:focus-visible, .nds-listbox-btn:focus-visible)'
  const RING = `${PAGE} ${LOOK} ${FOCUSED}`
  const INVALID = `${PAGE} ${LOOK} :is(.nds-field-w.invalid > .nds-field, .nds-field-w.invalid > .nds-field-row > .nds-field):focus-within`
  const DARK = `${PAGE} ${LOOK}.dark ${FOCUSED}`

  it('why: the DS field is its words’ height (7 px above and below, no height of its own), its chip 24 px or 28 px (md)', () => {
    expect(primitives).toMatch(/\.nds-field > input \{[^}]*padding: 7px 11px;/)
    expect(primitives).toMatch(/\.nds-select select \{[^}]*padding: 7px 30px 7px 11px;/)
    expect(components).toMatch(/\.nds-listbox-btn \{[^}]*padding: 7px 11px;/)
    for (const block of [/\.nds-field \{[^}]*\}/, /\.nds-select select \{[^}]*\}/, /\.nds-listbox-btn \{[^}]*\}/]) {
      const found = (primitives + components).match(block)
      expect(found, String(block)).not.toBeNull()
      expect(found![0]).not.toMatch(/(^|[^-])(min-)?height:/)
    }
    expect(primitives).toMatch(/\.nds-fchip \{[^}]*padding: 4px 10px;[^}]*font-size: var\(--nds-font-size-xs-plus\);/)
    expect(primitives).toMatch(/\.nds-fchip\.md \{\s*height: var\(--nds-control-h-sm\);\s*padding: 0 11px;/)
    expect(tokens).toContain('--nds-control-h-sm: 28px;')
    expect(tokens).toContain('--nds-font-size-sm-plus: 12.5px;')
  })

  it('35.2: the control of a DS Field in an office or portal window is 38 px high, at every width (v2.css:1359); never a small field', () => {
    const rule = ruleOf(FIELDS)
    expect(rule).toContain('min-height: 38px;')
    expect(declarations(rule)).toBe(1)
    expect(rules.filter((each) => each.selector === FIELDS)).toHaveLength(1) // no phone rule: the design's 38 holds on a phone too
    expect(CONTROLS.match(/:not\(\.sm, \.xs\)/g)).toHaveLength(5)
    // weight 0 (the page, the window and the controls all in `:where`): a window's own field rule wins at any weight
    expect(FIELDS.startsWith(`${PAGE} :where(`)).toBe(true)
    // the selectors stand on what the DS draws: Field's wrapper and its control as the direct child
    expect(ui('components/Field.tsx')).toContain("<div className={['nds-field-w', errorId ? 'invalid' : '', className].filter(Boolean).join(' ')}>")
    expect(ui('primitives/Input.tsx')).toContain("const cls = ['nds-field', size === 'md' ? '' : size,")
    expect(ui('primitives/Select.tsx')).toContain("<span className={['nds-select', size === 'md' ? '' : size, touch ? 'touch' : ''].filter(Boolean).join(' ')}>")
    // A date is typed (lib/date-field): a text field, with the design system's calendar behind its small button.
    expect(source('../date-field/DateField.tsx')).toContain("<div className={['fw-date', className].filter(Boolean).join(' ')} ref={box}>\n      <Input\n")
    expect(ui('components/DateField.tsx')).toContain("<div className={['nds-datefield', size === 'md' ? '' : size, className].filter(Boolean).join(' ')}")
    expect(ui('components/DateField.tsx')).toContain('className="nds-listbox-btn"')
    expect(ui('components/Listbox.tsx')).toContain("<div className={['nds-listbox', size === 'md' ? '' : size, className].filter(Boolean).join(' ')}")
  })

  it('35.3: a field’s chips in a window are 34 px, 13 px in, 12.5 px words, at every width (v2.css:854, :696); over the DS md chip', () => {
    const rule = ruleOf(CHIPS)
    expect(rule).toContain('height: 34px;')
    expect(rule).toContain('padding: 0 13px;')
    expect(rule).toContain('font-size: var(--nds-font-size-sm-plus);')
    expect(declarations(rule)).toBe(3)
    expect(rules.filter((each) => each.selector === CHIPS)).toHaveLength(1)
    // the hook is the design's `.mfield > span + .chips`: the S2 file windows draw their chips so (label, then the labelled group)
    for (const file of ['../record-thread/files-view/view/AddFileWindow.tsx', '../record-thread/files-view/view/FileDetailsWindow.tsx']) {
      const view = source(file)
      expect(view, file).toMatch(/<span className="nds-field-lbl" id=\{whoId\}>[\s\S]{0,80}<\/span>\s*<div className="fw-of-add-chips" role="group" aria-labelledby=\{whoId\}>[\s\S]{0,120}?<FilterChip /)
    }
    expect(ui('primitives/FilterChip.tsx')).toContain("className={['nds-fchip', size === 'md' ? 'md' : '', className].filter(Boolean).join(' ')}")
  })

  it('35.4: a focused field in a window: 2 px --nds-info, 2 px outside, the edge at rest, no glow; a field with a problem keeps its red edge', () => {
    const ring = ruleOf(RING)
    expect(ring).toContain('border-color: var(--nds-border);')
    expect(ring).toContain('box-shadow: none;')
    expect(ring).toContain('outline: 2px solid var(--nds-info);')
    expect(ring).toContain('outline-offset: 2px;')
    expect(declarations(ring)).toBe(4)
    expect(ruleOf(INVALID)).toContain('border-color: var(--nds-danger);')
    expect(components).toMatch(/\.nds-field-w\.invalid > \.nds-field,\s*\.nds-field-w\.invalid > \.nds-field-row > \.nds-field \{\s*border-color: var\(--nds-danger\);/)
    // why: the DS rings in the text colour, 1 px out, a primary edge and a glow
    expect(primitives).toMatch(/\.nds-field:focus-within \{\s*outline: 2px solid var\(--nds-text\);\s*outline-offset: 1px;\s*border-color: var\(--nds-primary\);\s*box-shadow: var\(--nds-focus-ring\);/)
    expect(primitives).toMatch(/\.nds-select select:focus-visible \{\s*outline: 2px solid var\(--nds-text\);/)
    expect(components).toMatch(/\.nds-listbox-btn:focus-visible \{ outline: 2px solid var\(--nds-text\);/)
  })

  it('35.4: in a DARK window the ring is the light blue (base.css:65); the DS tokens hold both design values', () => {
    const dark = ruleOf(DARK)
    expect(dark).toContain('outline-color: var(--nds-text-link);')
    expect(declarations(dark)).toBe(1)
    expect(tokens).toContain('--nds-blue-600: #1f6fde;')
    expect(tokens).toContain('--nds-info: var(--nds-blue-600);')
    expect(tokens.match(/--nds-info:/g)).toHaveLength(1) // one blue in light and dark
    expect(tokens).toContain('--nds-text-link: #9cc2f3;')
    // a dark window is the DS Modal with `.dark` (lib/opens-dark); the dark tokens resolve on it
    expect(ui('components/Modal.tsx')).toContain("dark ? 'dark' : ''")
  })

  it('office and portal windows only, never the floor’s (its own ring, shell/base.css owr-b-32); the page’s fields keep the DS ring', () => {
    for (const selector of [FIELDS, CHIPS, RING, INVALID, DARK]) {
      expect(selector.startsWith(`${PAGE} `), selector).toBe(true)
      expect(selector, selector).toContain(':not(.full, .fw-floor-dialog, .nds-moresheet)')
    }
    expect(rules.filter((rule) => /outline/.test(rule.body)).map((rule) => rule.selector).sort()).toEqual([DARK, RING].sort())
  })
})
