/**
 * What a cell holds, as attributes (2026-12-24). The marks replace `:has()` in grid.css, so they must mean exactly what
 * those selectors meant — for any content, and after any change to it. Checked here against the definitions themselves on
 * many made-up trees; `apps/web/tests/grid-cell-marks.spec.ts` checks the same in a browser on real grids.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PLAIN, STICKY, TICKS, TICK_COLUMNS, TIP, SKELETON, markContent, putMark, type MarkElement } from './cellMarks'

/** The few lines of DOM the marks read and write. */
class Box implements MarkElement {
  children: Box[] = []
  parent: Box | null = null
  attributes = new Set<string>()
  writes = 0
  constructor(readonly localName: string, private classes: string[] = [], children: Box[] = []) { children.forEach((c) => this.add(c)) }
  classList = { contains: (name: string) => this.classes.includes(name) }
  get firstElementChild(): Box | null { return this.children[0] ?? null }
  get nextElementSibling(): Box | null { return this.parent ? this.parent.children[this.parent.children.indexOf(this) + 1] ?? null : null }
  hasAttribute(name: string) { return this.attributes.has(name) }
  setAttribute(name: string) { this.writes++; this.attributes.add(name) }
  removeAttribute(name: string) { this.writes++; this.attributes.delete(name) }
  add(child: Box) { child.parent = this; this.children.push(child); return this }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = null }
  /** Everything inside, in document order. */
  inside(): Box[] { return this.children.flatMap((c) => [c, ...c.inside()]) }
  /** Everything inside that the marks speak about: an icon counts, its parts do not. */
  boxes(): Box[] { return this.localName === 'svg' ? [] : this.children.flatMap((c) => [c, ...c.boxes()]) }
}
const cell = (...children: Box[]) => new Box('div', ['ag-cell'], children)
const span = (cls = '', ...children: Box[]) => new Box('span', cls ? cls.split(' ') : [], children)

/** What the replaced selectors said: `:not(:has(*))` and `:has(.nds-tooltip)`. */
function expectTrue(root: Box) {
  for (const el of [root, ...root.boxes()]) {
    expect(el.hasAttribute(PLAIN)).toBe(el.children.length === 0)
    expect(el.hasAttribute(TIP)).toBe(el.inside().some((x) => x.classList.contains('nds-tooltip')))
  }
}

describe('markContent — the marks mean what `:has()` meant', () => {
  it('a value written straight into the cell is plain', () => {
    const c = cell()
    expect(markContent(c)).toBe(false)
    expect([...c.attributes]).toEqual([PLAIN])
  })
  it('a chip of words is plain, the cell around it is not', () => {
    const chip = span('nds-pill success'), c = cell(chip)
    markContent(c)
    expect([...chip.attributes]).toEqual([PLAIN])
    expect([...c.attributes]).toEqual([])
  })
  it('a DS tooltip opens every box around it up to the cell, and not the boxes beside it', () => {
    const tip = span('nds-tooltip', span('tip')), value = span('ag-cell-value', tip), beside = span('nds-cell-sub'), c = cell(value, beside)
    expect(markContent(c)).toBe(true)
    expect(c.hasAttribute(TIP) && value.hasAttribute(TIP)).toBe(true)
    expect(tip.hasAttribute(TIP) || beside.hasAttribute(TIP)).toBe(false)
  })
  it('an icon is not plain, and its own parts stay as they are', () => {
    const path = new Box('path'), icon = new Box('svg', [], [path]), c = cell(icon)
    markContent(c)
    expect(icon.hasAttribute(PLAIN)).toBe(false)
    expect(path.attributes.size).toBe(0)
  })
  it('content that changes changes the marks: words become a chip with an icon, and words again', () => {
    const value = span(), c = cell(value)
    markContent(c)
    const icon = new Box('svg', [], [new Box('path')]), tip = span('nds-tooltip', span('tip'))
    value.add(icon).add(tip)
    markContent(c); expectTrue(c)
    icon.remove(); tip.remove()
    markContent(c); expectTrue(c)
    expect(value.hasAttribute(PLAIN)).toBe(true)
    value.remove()
    markContent(c); expectTrue(c)
  })
  it('400 made-up cells, each changed five times, always carry what the selectors would say', () => {
    let seed = 7
    const next = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n
    const grow = (depth: number): Box => {
      const kind = next(8)
      const box = kind === 0 ? new Box('svg', [], [new Box('path')]) : span(kind === 1 ? 'nds-tooltip' : kind === 2 ? 'nds-pill' : '')
      if (kind && depth) for (let i = next(4); i > 0; i--) box.add(grow(depth - 1))
      return box
    }
    for (let i = 0; i < 400; i++) {
      const c = cell()
      for (let change = 0; change < 5; change++) {
        const all = [c, ...c.boxes()].filter((b) => b.localName !== 'svg'), at = all[next(all.length)]
        if (at !== c && next(3) === 0) at.remove()
        else at.add(grow(3))
        markContent(c)
        expectTrue(c)
      }
    }
  })
})

describe('putMark — a mark is written only when it changes', () => {
  it('looking again at a cell that did not change writes nothing (an attribute written is style work)', () => {
    const c = cell(span('nds-tooltip', span('tip')), span())
    markContent(c)
    const all = [c, ...c.boxes()], before = all.reduce((n, b) => n + b.writes, 0)
    markContent(c)
    expect(all.reduce((n, b) => n + b.writes, 0)).toBe(before)
  })
  it('puts and takes away', () => {
    const b = span()
    putMark(b, PLAIN, true); expect(b.hasAttribute(PLAIN)).toBe(true)
    putMark(b, PLAIN, false); expect(b.hasAttribute(PLAIN)).toBe(false)
  })
})

describe('wired in the engine, and read by the stylesheet', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
  const css = read('./theme/grid.css').replace(/\/\*[\s\S]*?\*\//g, '')
  it('every NexusGrid keeps the marks on its own wrapper', () => {
    expect(read('./NexusGrid.tsx')).toContain('useCellMarks(wrapRef)')
  })
  it('the hook looks before the paint, at elements that come and go, in the whole grid', () => {
    const hook = read('./hooks/useCellMarks.ts')
    expect(hook).toContain('useLayoutEffect(')
    expect(hook).toContain('observer.observe(wrap, { childList: true, subtree: true })')
  })
  it('each mark the grid writes has a rule, and each rule’s column is one the grid names', () => {
    for (const mark of [PLAIN, TIP, STICKY, SKELETON, TICKS]) expect(css).toContain(`[${mark}`)
    for (const id of TICK_COLUMNS) expect(css).toContain(`[${TICKS}='${id}']`)
  })
})
