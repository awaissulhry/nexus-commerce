import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * On a phone the menu lies over the last 57 px of every page of the office and the portal, and in the portal the page's own act over that. A bar that
 * sticks to the foot of the screen stands over both: `bottom: calc(var(--fw-foot-bar, 0px) + env(safe-area-inset-bottom))`, in the portal with
 * `var(--fw-foot-act, 0px)`. With `bottom: 0` its button is half covered until the end of the page, and with a number of its own it is wrong as soon as
 * the menu changes. A window, and a page without the menu, set the measures to 0 (base.css), so the same line is right everywhere.
 */
const SRC = fileURLToPath(new URL('../', import.meta.url))
const MEASURE = 'var(--fw-foot-bar'

/** Where there is no menu under it, and why. A new bar at the foot of a page never belongs here. */
const OTHER_FOOT: Readonly<Record<string, string>> = {
  'areas/production/calls/alarm/hurt-screen.css .fw-hurt-rest': 'the alarm takes the whole screen, over the menu',
  'areas/production/now/now.css .fw-pn-foot': 'from 1024 px: the foot of a panel that scrolls by itself (narrower, the same bar has the measure)',
  'box/box.css .fw-boxpage-foot': 'the page behind the code of a box: no menu',
  'lib/chat-panel/chat-panel.css .fw-cp.is-over, .fw-cp.is-phone': 'the open chat lies over the menu',
  'lib/chat-panel/delete/delete.css .fw-cp-toast': 'said in the open chat, which lies over the menu',
  'lib/lines-grid/lines-grid.css .fw-lg-listpanel': 'the last row of a list that scrolls by itself',
}

interface Rule { readonly file: string; readonly selector: string; readonly position: string | null; readonly bottom: string | null }

/** The rules of a stylesheet, those inside an @media or @container too. */
function rulesOf(file: string, css: string): Rule[] {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, '')
  return [...plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, head, body]) => {
    const last = (name: string): string | null => [...body!.matchAll(new RegExp(`(?:^|;|\\s)${name}\\s*:\\s*([^;]+)`, 'g'))].at(-1)?.[1]?.trim() ?? null
    const inset = last('inset')?.split(/\s+(?![^(]*\))/) ?? null
    // `inset: 0` is a whole screen, not a bar; `inset: auto …` stands at the foot.
    return { file, selector: head!.trim().replace(/\s+/g, ' '), position: last('position'), bottom: last('bottom') ?? last('inset-block-end') ?? (inset && inset[0] === 'auto' ? (inset[2] ?? inset[0])! : null) }
  })
}

const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).map((file) => file.replaceAll('\\', '/')).filter((file) => file.endsWith('.css') && !file.startsWith('floor/')) // the floor's frame ends over its own bar
const rules = files.flatMap((file) => rulesOf(file, readFileSync(`${SRC}${file}`, 'utf8')))
const sticks = (rule: Rule): boolean => /^(sticky|fixed)$/.test(rule.position ?? '') || rules.some((other) => other.file === rule.file && other.selector === rule.selector && /^(sticky|fixed)$/.test(other.position ?? ''))
const atFoot = rules.filter((rule) => rule.bottom !== null && rule.bottom !== 'auto' && sticks(rule))
const allowed = (rule: Rule): boolean => Object.keys(OTHER_FOOT).some((key) => `${rule.file} ${rule.selector}`.startsWith(key))

describe('a bar at the foot of a page stands over the phone\'s menu', () => {
  it('every one takes the shell\'s measure', () => {
    expect(atFoot.length).toBeGreaterThan(15)
    expect(atFoot.filter((rule) => !rule.bottom!.includes(MEASURE) && !allowed(rule)).map((rule) => `${rule.file}: ${rule.selector} { bottom: ${rule.bottom} }`)).toEqual([])
  })

  it('no exception is left over', () => {
    expect(Object.keys(OTHER_FOOT).filter((key) => !atFoot.some((rule) => `${rule.file} ${rule.selector}`.startsWith(key) && !rule.bottom!.includes(MEASURE)))).toEqual([])
  })

  it('the measure is the menu\'s own height, the bar with Save has it on every page, and a window has none', () => {
    const of = (selector: string) => rules.filter((rule) => rule.file === 'shell/base.css' && rule.selector.includes(selector))
    const base = readFileSync(`${SRC}shell/base.css`, 'utf8')
    expect(base).toContain('--fw-foot-bar: calc(var(--nds-space-48) + var(--nds-space-8) + 1px);')
    expect(readFileSync(new URL('../../../../packages/ui/src/patterns/PortalActionBar/portalActionBar.css', import.meta.url), 'utf8')).toContain('bottom: calc(var(--nds-space-48) + var(--nds-space-8) + 1px + env(safe-area-inset-bottom));')
    expect(of('.nds-actionbar.nds-actionbar')[0]?.bottom).toContain(MEASURE)
    // The field one types in comes to stand over them, also when the keyboard takes half the screen.
    expect(base).toMatch(/scroll-padding-block-end: calc\(var\(--fw-foot-bar, 0px\) \+ var\(--fw-foot-act, 0px\) \+ 10rem/)
    expect(base).toMatch(/\.nds-modal,\s*\.nds-drawer,\s*\.fw-window \{\s*--fw-foot-bar: 0px;\s*--fw-foot-act: 0px;/)
  })
})
