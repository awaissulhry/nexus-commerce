import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { followHints, moved } from './follow'

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

/** A made-up page: hints that are children of the body, and the buttons that name them. */
function page() {
  const frames: (() => void)[] = []
  let born: () => void = () => undefined
  vi.stubGlobal('requestAnimationFrame', (step: () => void) => frames.push(step))
  vi.stubGlobal('cancelAnimationFrame', () => void frames.splice(0))
  vi.stubGlobal('CSS', { escape: (id: string) => id })
  vi.stubGlobal('MutationObserver', class { constructor(look: () => void) { born = look } observe() {} disconnect() { born = () => undefined } })
  const spot = { left: 100, top: 200, width: 30 }
  const said: string[] = []
  const hint = { matches: () => true, querySelector: () => ({ id: 'tip-1' }), dispatchEvent: (event: Event) => said.push(event.type) }
  const children: unknown[] = []
  const doc = { body: { children }, querySelector: (selector: string) => (selector === '[aria-describedby~="tip-1"]' ? { getBoundingClientRect: () => ({ ...spot }) } : null) } as unknown as Document
  return { doc, spot, said, frames, open: () => (children.push(hint), born()), close: () => (children.splice(0), born()), frame: () => frames.splice(0).forEach((step) => step()) }
}

describe('an open hint stays at its button', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('moved is a whole pixel to a side, up or down, or another width; the first look is no move', () => {
    const at = { left: 10, top: 10, width: 20 }
    expect(moved(null, at)).toBe(false)
    expect(moved(at, { ...at, top: 10.4 })).toBe(false)
    expect(moved(at, { ...at, top: 48 })).toBe(true)
    expect(moved(at, { ...at, left: 12 })).toBe(true)
    expect(moved(at, { ...at, width: 40 })).toBe(true)
  })

  it('is placed again when rows come in above; nothing runs while no hint is open', () => {
    const p = page()
    const stop = followHints(p.doc)
    expect(p.frames).toHaveLength(0)
    p.open()
    p.frame()
    p.frame()
    expect(p.said).toEqual([])
    p.spot.top += 38
    p.frame()
    expect(p.said).toEqual(['scroll'])
    p.frame()
    expect(p.said).toEqual(['scroll'])
    // A part above that opens softly: less than a pixel a frame, and it adds up.
    for (let i = 0; i < 10; i++) {
      p.spot.top += 0.4
      p.frame()
    }
    expect(p.said.length).toBeGreaterThanOrEqual(3)
    p.close()
    p.frame()
    expect(p.frames).toHaveLength(0)
    stop()
  })

  it('stands on every page, and an old hint goes when a window or a drawer opens over it', () => {
    expect(read('../../app/layout.tsx')).toContain('<HintFollows />')
    // The design system still places an open hint anew at a scroll, and makes what lies under a window inert.
    expect(read('../../../../../packages/ui/src/primitives/Tooltip.tsx')).toContain("window.addEventListener('scroll', place, true)")
    expect(read('../../../../../packages/ui/src/components/Modal.tsx')).toContain('element.inert = element !== top')
    expect(read('../../shell/base.css')).toMatch(/:is\(\.nds-tooltip--portal, \.h10-tip\)\[inert\],\s*:is\(\.nds-tooltip--portal, \.h10-tip\):has\(~ \.nds-drawer-bd, ~ \* \.nds-drawer-bd\) \{\s*display: none;/)
  })
})
