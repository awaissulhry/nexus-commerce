/**
 * What the page holds, said on <body> (2026-12-24). No DOM here: a few made-up elements and a stand-in observer check the
 * rules; `apps/web/tests/grid-cell-marks.spec.ts` checks the attributes against `:has()` in a browser.
 */
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BODY_HOLDS, mayHold, watchBodyHolds } from './bodyHolds'

/** An element of these tests: classes, children, and the three questions the rules ask of it. */
class El {
  nodeType = 1
  children: El[]
  marks = new Set<string>()
  constructor(public classes: string[] = [], children: El[] = [], private inGrid = false) { this.children = children }
  inside(): El[] { return this.children.flatMap((c) => [c, ...c.inside()]) }
  matches(selector: string) { return selector.split(', ').some((one) => one.split('.').slice(1).every((c) => this.classes.includes(c))) }
  querySelectorAll(selector: string) { return this.inside().filter((e) => e.matches(selector)) }
  querySelector(selector: string) { return this.querySelectorAll(selector)[0] ?? null }
  contains(el: El) { return el === this || this.inside().includes(el) }
  closest(_: string) { return this.inGrid ? this : null }
  hasAttribute(name: string) { return this.marks.has(name) }
  toggleAttribute(name: string, on: boolean) { if (on) this.marks.add(name); else this.marks.delete(name) }
  removeAttribute(name: string) { this.marks.delete(name) }
}
const added = (target: El, ...nodes: unknown[]) => ({ type: 'childList', target, addedNodes: nodes }) as unknown as MutationRecord
const classed = (target: El) => ({ type: 'attributes', target, addedNodes: [] }) as unknown as MutationRecord
const as = (el: El) => el as unknown as HTMLElement

describe('mayHold — which changes are worth a look', () => {
  it('a shell that comes, alone or inside what came', () => {
    expect(mayHold(added(new El(), new El(['h10-shell'])), [])).toBe(true)
    expect(mayHold(added(new El(), new El([], [new El(['nds-theme-responsive'])])), [])).toBe(true)
    expect(mayHold(added(new El(), new El(['card']), { nodeType: 3 }), [])).toBe(false)
  })
  it('nothing that happens in a table', () => {
    expect(mayHold(added(new El([], [], true), new El(['h10-shell'])), [])).toBe(false)
  })
  it('a class that comes on an element, and one that goes from an element that had it', () => {
    const el = new El(['page', 'nds-theme-responsive']), plain = new El(['page'])
    expect(mayHold(classed(el), [])).toBe(true)
    expect(mayHold(classed(plain), [])).toBe(false)
    expect(mayHold(classed(plain), [plain as unknown as Element])).toBe(true)
  })
})

describe('watchBodyHolds — the body says what the page holds', () => {
  let fire: (records: MutationRecord[]) => void = () => {}
  let stopped = 0
  vi.stubGlobal('MutationObserver', class { constructor(cb: typeof fire) { fire = cb } observe() {} disconnect() { stopped++ } })
  afterEach(() => { stopped = 0 })
  const marks = (body: El) => [...body.marks].sort()
  const SHELL = BODY_HOLDS['.h10-shell'], FOLLOWS = BODY_HOLDS['.nds-theme-responsive']

  it('from the start, through a new route and a section that starts and stops following the theme', () => {
    const section = new El(['page', 'nds-theme-responsive']), shell = new El(['h10-shell'], [section]), body = new El([], [shell])
    const stop = watchBodyHolds(as(body))
    expect(marks(body)).toEqual([SHELL, FOLLOWS].sort())
    section.classes = ['page']; fire([classed(section)])
    expect(marks(body)).toEqual([SHELL])
    section.classes = ['page', 'nds-theme-responsive']; fire([classed(section)])
    expect(marks(body)).toEqual([SHELL, FOLLOWS].sort())
    body.children = [new El(['plain'])]; fire([added(body, body.children[0])])
    expect(marks(body)).toEqual([])
    body.children = [shell]; fire([added(body, shell)])
    expect(marks(body)).toEqual([SHELL, FOLLOWS].sort())
    stop()
    expect([marks(body), stopped]).toEqual([[], 1])
  })
  it('an area with a bottom bar, and the same area without one', () => {
    const area = new El(['nds-area-frame', 'has-bottombar']), body = new El([], [area])
    watchBodyHolds(as(body))
    expect(marks(body)).toEqual([BODY_HOLDS['.nds-area-frame.has-bottombar']])
    area.classes = ['nds-area-frame']; fire([classed(area)])
    expect(marks(body)).toEqual([])
  })
  it('two shells: the first that leaves takes nothing away', () => {
    const a = new El(['h10-shell']), b = new El(['h10-shell']), body = new El([], [a, b])
    watchBodyHolds(as(body))
    body.children = [b]; fire([added(body)])
    expect(marks(body)).toEqual([SHELL])
    body.children = []; fire([added(body)])
    expect(marks(body)).toEqual([])
  })
})

describe('the rules read the attributes', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  it.each(['../styles/tokens.css', '../styles/tokens-global.css'])('%s: the dark tokens reach the body of a page that follows the theme', (file) => {
    expect(read(file)).toContain(`.dark, .dark body[${BODY_HOLDS['.nds-theme-responsive']}], .dark body .nds-theme-responsive {`)
    expect(read(file)).not.toContain(':has(')
  })
  it('patterns.css: the Ask AI button rides above an area’s phone bottom bar', () => {
    const css = read('../styles/patterns.css')
    expect(css).toContain(`body[${BODY_HOLDS['.nds-area-frame.has-bottombar']}] .nds-fab { bottom:`)
    expect(css).not.toContain('body:has(')
  })
})
