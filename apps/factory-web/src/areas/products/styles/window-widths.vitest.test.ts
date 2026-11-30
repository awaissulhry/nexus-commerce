import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { WINDOW_WIDTHS } from '../../../lib/window-shell/model'

/**
 * owr-s4-17 (BASE owr-b-18 18.1 / 18.3) — S4's windows at the design's widths (prototype `css/base.css:219` `.modal{width:min(var(--mw,560px),…)}`
 * and each window's `--mw`), on the opt-in `width` of the window frame (lib/window-shell; the factory Modal of lib/i18n/ds-parts):
 * 520 `.paymodal` (v2.css:852) · 860 `.wide` (v2.css:408) · 980 `.rbmodal` (v2.css:993) · the default 560 = the DS md. Pins and Logos: the
 * design's foot is Close (primary) alone (techpack.js:189 / :206) → no way-out button (`leave={false}`), Close as the act.
 * The DS dialog draws only in a browser: the windows are read from their source, between the frame's tag and its first child.
 * owr-s4-20 (main b52628356f red): "no DS size" = no `size=` PROP line of the frame (one prop a line); the act's own icon
 * `<Check size={14} />` inside `act={…}` is not the frame's size.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
/** The frame's own props: from its opening tag to the end of that tag (the first line that is only `>`). */
const frameOf = (source: string, tag: string) => {
  const from = source.indexOf(`<${tag}`)
  expect(from, tag).toBeGreaterThan(-1)
  return source.slice(from, source.indexOf('\n    >\n', from))
}

describe('owr-s4-17 — S4 windows at the design\'s widths', () => {
  it('the widths S4 names are the frame\'s own list', () => {
    for (const width of [520, 860, 980] as const) expect(WINDOW_WIDTHS).toContain(width)
  })

  it('A new product: 520 (prototype prod.js:156 `modal paymodal`), not the DS md 560', () => {
    const view = read('./list/view/StylesListView.tsx')
    const frame = frameOf(view.slice(view.indexOf('function NewStyleDialog(')), 'Modal')
    expect(frame).toContain('width={520}')
    expect(frame).not.toMatch(/^\s+size=/m)
  })

  it('A new design (the portal): 520 (prototype prod.js:156 `modal paymodal`), no DS size', () => {
    const frame = frameOf(read('../../../portal/customer/catalogue/view/NewDesignWindow.tsx'), 'WindowShell')
    expect(frame).toContain('width={520}')
    expect(frame).not.toMatch(/^\s+size=/m)
  })

  it('The factory\'s rates: 860 (prototype cost.js:104 `modal wide`), not the DS xl 920', () => {
    const frame = frameOf(read('./cost/rates/view/RatesWindow.tsx'), 'WindowShell')
    expect(frame).toContain('width={860}')
    expect(frame).not.toMatch(/^\s+size=/m)
  })

  it('Route builder: 980 (prototype prod.js:324 `rbmodal`), not the DS xl 920', () => {
    const frame = frameOf(read('./routing/builder/view/RouteBuilder.tsx'), 'WindowShell')
    expect(frame).toContain('width={980}')
    expect(frame).not.toMatch(/^\s+size=/m)
  })

  it('Pins on the picture: 860 (techpack.js:181 `modal wide`), the pink pin tile, Close (primary) alone (techpack.js:189)', () => {
    const source = read('./record/gallery/view/PinsWindow.tsx')
    const frame = frameOf(source, 'WindowShell')
    expect(frame).toContain('width={860}')
    expect(frame).not.toMatch(/^\s+size=/m)
    expect(frame).toContain('icon={MapPin}')
    expect(frame).toContain('tone="pink"')
    expect(frame).toContain('leave={false}')
    expect(frame).toContain("act={{ words: t('pins.close'), onAct: close }}")
    // every way out saves the words being typed in (Close, Escape, the ×, the backdrop: ONE `close`)
    expect(frame).toContain('onClose={close}')
    expect(source).not.toContain("from '../../../../../../lib/i18n/ds-parts'")
  })

  it('Logos and artwork: 860 (techpack.js:201 `modal wide`), the violet tag tile, Close (primary) alone (techpack.js:206)', () => {
    const source = read('./techpack/view/LogosWindow.tsx')
    const frame = frameOf(source, 'WindowShell')
    expect(frame).toContain('width={860}')
    expect(frame).not.toMatch(/^\s+size=/m)
    expect(frame).toContain('icon={TagIcon}')
    expect(frame).toContain('tone="violet"')
    expect(frame).toContain('leave={false}')
    expect(frame).toContain("act={{ words: t('techpack.face.logos.close'), onAct: close }}")
    // the act leaves the field being typed in first: its blur saves the words (⌘ Enter loses none)
    expect(source).toContain('if (document.activeElement instanceof HTMLElement) document.activeElement.blur()')
    expect(source).not.toContain("from '../../../../../lib/i18n/ds-parts'")
  })

  it('The two prices are not equal: the design\'s default 560 = the DS md (sheet.js:271-274 `modalShell` with no `wide`), never sm 440', () => {
    const frame = frameOf(read('../../../lib/prices-sheet/view/EqualWindow.tsx'), 'Modal')
    expect(frame).toContain('size="md"')
    expect(frame).not.toContain('size="sm"')
    expect(frame).not.toContain('width=')
  })
})
