import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { CUTTING, route } from '../basket/fixtures'
import { deptOf } from '../basket/model'
import { stepRowsOf } from '../basket/steps/model'
import { StepsBody, type StepsWindowModel } from '../basket/steps/view/StepsWindowView'

/**
 * owr-s5-12 step 3 (look rows W-6 (2) (3), W-93 (2) (3), W-97 (1); P css base `.modal{width:min(var(--mw,560px),…)}`, v2
 * `#modal-root.d-floor .modal{--mw:640px}`, P/fsteps.js:59 `.fnews.t-yellow`) — written, run at the end (Owner rule "checks only at the
 * end"). Every floor window is the design's ONE width on a tablet or a PC (640 px), through floor.css's one rule and one size; no floor
 * window keeps a width of its own; a phone keeps the DS sheet. And "Why does it go back?" is the yellow line with the large department
 * chip (its number in a filled circle).
 */

const FLOOR = fileURLToPath(new URL('../', import.meta.url))
const uncommented = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')

function filesUnder(folder: string, test: (name: string) => boolean): string[] {
  const out: string[] = []
  for (const name of readdirSync(folder)) {
    const path = join(folder, name)
    if (statSync(path).isDirectory()) out.push(...filesUnder(path, test))
    else if (test(name)) out.push(path)
  }
  return out
}

/** Each `<Modal …>` opening tag of a source (its props; `=>` and `>` inside braces are not its end). */
function modalTags(source: string): string[] {
  const tags: string[] = []
  let from = source.indexOf('<Modal')
  while (from >= 0) {
    const next = source[from + '<Modal'.length]
    if (next === ' ' || next === '\n') {
      let depth = 0
      let quote: string | null = null
      let end = from
      for (let at = from + 1; at < source.length; at++) {
        const char = source[at]!
        if (quote) {
          if (char === quote) quote = null
          continue
        }
        if (char === '"' || char === "'" || char === '`') quote = depth === 0 ? char : null
        else if (char === '{') depth++
        else if (char === '}') depth--
        else if (char === '>' && depth === 0) {
          end = at
          break
        }
      }
      tags.push(source.slice(from, end + 1))
    }
    from = source.indexOf('<Modal', from + 1)
  }
  return tags
}

describe('every floor window is the design\'s ONE width on a tablet or a PC (W-6, W-93, W-97)', () => {
  const floorCss = uncommented(readFileSync(join(FLOOR, 'floor.css'), 'utf8'))

  it('floor.css: ONE size (--fw-floor-window = 640 px) and ONE rule from 720 px, every floor window but the xl task windows', () => {
    expect(floorCss).toContain('.fw-floor-dialog {\n  --fw-floor-window: 640px;\n}')
    expect(floorCss).toContain('@media (min-width: 720px) {\n  .nds-modal.fw-floor-dialog:not(.xl) {\n    width: var(--fw-floor-window);\n  }\n}')
    // The phone keeps the DS sheet: the rule starts where the sheet ends (modalSheet.css: max-width 719px).
    expect(floorCss).not.toMatch(/@media \(max-width: 7\d\dpx\) \{\s*\.nds-modal\.fw-floor-dialog[^{]*\{[^}]*width/)
  })

  // owr-s5-19 step 1: moved to the new truth — a rule is a window's width only when the WINDOW (`.nds-modal`) is what it sizes (the
  // last part of its selector); the Close's 48 × 48 rule (`… .nds-modal-x`) sizes a button inside the window, not the window.
  it('no floor CSS gives one window a width of its own (the handover\'s 640 px rule went into the one rule)', () => {
    const sized: string[] = []
    const sizesTheWindow = (selector: string) =>
      selector.split(',').some((one) => {
        const parts = one.trim().split(/[\s>+~]+/).filter(Boolean)
        return /\.nds-modal(?![\w-])/.test(parts[parts.length - 1] ?? '')
      })
    for (const file of filesUnder(FLOOR, (name) => name.endsWith('.css'))) {
      const css = uncommented(readFileSync(file, 'utf8'))
      for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selector = match[1]!.trim()
        if (sizesTheWindow(selector) && /(?:^|[;\s])(?:min-|max-)?width\s*:/.test(match[2]!)) sized.push(selector)
      }
    }
    expect(sized).toEqual(['.nds-modal.fw-floor-dialog:not(.xl)'])
    expect(readFileSync(join(FLOOR, 'leader', 'handover.css'), 'utf8')).not.toContain('fw-hand-win')
  })

  it('every floor window opens as a floor window (`fw-floor-dialog`), so the one rule reaches it; only the full-screen zoom is no window', () => {
    const tags = filesUnder(FLOOR, (name) => name.endsWith('.tsx') && !name.includes('.test.')).flatMap((file) => modalTags(readFileSync(file, 'utf8')).map((tag) => ({ file, tag })))
    expect(tags.length).toBeGreaterThan(30)
    for (const { file, tag } of tags) {
      if (tag.includes('size="full"')) continue
      expect(tag, file).toMatch(/className="fw-floor-dialog(?:\s[^"]*)?"/)
    }
  })

  /**
   * owr-s5-19 step 1 (look rows W-4 (6), W-14 (c), W-76, W-89, W-90, W-91, W-94, W-97, W-98; P v2.css:413 `#modal-root.d-floor .ibtn
   * {width:48px;height:48px}`) — written, run at the end (Owner rule). Every floor window's Close is the floor's 48 × 48 target (the DS
   * Modal's × was 28 × 28 on a PC, 44 × 44 in the phone's sheet), by the floor tier's token, from floor.css only (packages/ui untouched).
   */
  it('owr-s5-19: every floor window\'s Close is 48 × 48 — the floor tier\'s target token, beating the DS sheet\'s 44 px on a phone', () => {
    expect(floorCss).toContain('.nds-backdrop > .nds-modal.fw-floor-dialog > .nds-modal-h .nds-modal-x {\n  width: var(--nds-density-target-min);\n  height: var(--nds-density-target-min);\n}')
    // The floor tier's target is 48 px, and the floor app puts the tier on <html> (a window is portalled to <body>).
    const tokens = readFileSync(join(FLOOR, '..', '..', '..', '..', 'packages', 'ui', 'src', 'styles', 'tokens.css'), 'utf8')
    const floorTier = tokens.slice(tokens.indexOf("[data-density='floor'] {"), tokens.indexOf('}', tokens.indexOf("[data-density='floor'] {")))
    expect(floorTier).toContain('--nds-density-target-min: var(--nds-space-48);')
    expect(readFileSync(join(FLOOR, 'FloorApp.tsx'), 'utf8')).toContain("html.setAttribute('data-density', 'floor')")
    // One class more than the DS sheet's own rule (`.nds-backdrop.sheet > .nds-modal .nds-modal-x`: 4 classes; ours: 5), so the
    // phone's sheet takes 48 too; the rule names no raw size.
    const classes = (selector: string) => (selector.match(/\.[\w-]+/g) ?? []).length
    expect(classes('.nds-backdrop > .nds-modal.fw-floor-dialog > .nds-modal-h .nds-modal-x')).toBeGreaterThan(classes('.nds-backdrop.sheet > .nds-modal .nds-modal-x'))
    const rule = floorCss.slice(floorCss.indexOf('.nds-modal-h .nds-modal-x {'), floorCss.indexOf('}', floorCss.indexOf('.nds-modal-h .nds-modal-x {')))
    expect(rule).not.toMatch(/\d+px/)
    // Every floor window carries `fw-floor-dialog` (the test above), so every Close takes it: Steps, Give to, Problem, the department,
    // Another team for an order, Will be late, Tell the office, the handover.
  })

  it('the windows the look rows named open as floor windows: Give to, Problem, Steps, the handover', () => {
    const named = ['leader/view/GiveWindowView.tsx', 'basket/help/view/HelpWindowView.tsx', 'basket/steps/view/StepsWindowView.tsx', 'leader/view/HandoverWindowView.tsx']
    for (const file of named) {
      const tags = modalTags(readFileSync(join(FLOOR, file), 'utf8'))
      expect(tags.length, file).toBeGreaterThan(0)
      for (const tag of tags) {
        expect(tag, file).toMatch(/className="fw-floor-dialog"/)
        expect(tag, file).not.toContain('size="xl"')
      }
    }
  })
})

describe('"Why does it go back?" — the yellow line, the large department chip (W-6 (3), W-93 (2))', () => {
  const draw = (model: StepsWindowModel) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-basket']) }, createElement(StepsBody, { model, onAction: () => undefined })))
  const cutting = deptOf(CUTTING, 'en')!
  const base: StepsWindowModel = {
    open: true,
    title: 'Steps · B-0405',
    head: null,
    state: 'ready',
    mode: 'why',
    one: { rows: stepRowsOf(route(3), 'en'), offRoute: false },
    many: null,
    leader: true,
    canRoute: true,
    whyTo: { dept: cutting, ready: false, name: 'Cutting' },
    route: null,
    said: null,
    done: [],
    busy: false,
  }

  it('the line is the yellow tone; the step a department chip with its number in a filled circle (no plain bold number)', () => {
    const html = draw(base)
    expect(html).toContain('class="fw-bk-news" data-tone="yellow"')
    expect(html).not.toContain('data-tone="warning"')
    expect(html).toContain('Why does it go back?')
    expect(html).toContain('fw-dept-chip')
    expect(html).toMatch(new RegExp(`class="fw-dept-dot"[^>]*>${cutting.no}<`))
    expect(html).not.toMatch(/<b>\d+<\/b>/)
    for (const words of ['Work again', 'Moved by mistake', 'Other']) expect(html).toContain(words)
  })

  it('back to Ready to ship: the box in the emerald circle and its words', () => {
    const html = draw({ ...base, whyTo: { dept: null, ready: true, name: 'Ready to ship' } })
    expect(html).toContain('fw-dept-tone-emerald')
    expect(html).toMatch(/class="fw-dept-dot"[^>]*><svg[^>]*lucide-package/)
  })

  it('basket.css: the DS yellow tone (fill, edge, the icon\'s solid step), 17 px words, the large chip (32 px, 14 px, a 24 px dot)', () => {
    const css = uncommented(readFileSync(join(FLOOR, 'basket', 'basket.css'), 'utf8'))
    expect(css).toContain(".fw-bk-news[data-tone='yellow'] {\n  border-color: var(--nds-grid-tone-yellow-rule);\n  background: var(--nds-grid-tone-yellow-bg);\n  color: var(--nds-text);\n  font-size: 1.0625rem;\n}")
    expect(css).toContain(".fw-bk-news[data-tone='yellow'] > svg {\n  color: var(--nds-grid-tone-yellow-solid);\n}")
    expect(css).toContain('.fw-bk-news .fw-dept-chip {\n  min-height: 2rem;')
    expect(css).toContain('.fw-bk-news .fw-dept-dot {\n  min-width: 1.5rem;\n  height: 1.5rem;')
  })
})
