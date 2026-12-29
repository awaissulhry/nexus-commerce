import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { followHints, moved } from './follow'
import { putAway, watchStill } from './still'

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
  const doc = { addEventListener: () => undefined, removeEventListener: () => undefined, body: { children }, querySelector: (selector: string) => (selector === '[aria-describedby~="tip-1"]' ? { getBoundingClientRect: () => ({ ...spot }) } : null) } as unknown as Document
  return { doc, spot, said, frames, open: () => (children.push(hint), born()), close: () => (children.splice(0), born()), frame: () => frames.splice(0).forEach((step) => step()) }
}

describe('a hint opens when the mouse comes to its button, never when the button comes to the mouse', () => {
  const mouse = () => {
    const heard: Record<string, (event: unknown) => void> = {}
    const still = watchStill({ addEventListener: (name: string, look: (event: unknown) => void) => void (heard[name] = look), removeEventListener: (name: string) => void delete heard[name] } as unknown as Document)
    return { still, heard, say: (name: string, x: number, y: number, pointerType = 'mouse') => heard[name]!({ pointerType, screenX: x, screenY: y }) }
  }

  it('after a press a window opens under the mouse: its button came; the first real move ends that', () => {
    const m = mouse()
    m.say('pointerover', 10, 10)
    m.say('pointermove', 50, 60)
    m.say('pointerdown', 50, 60)
    m.say('pointerup', 50, 60)
    expect(m.still.came()).toBe(false)
    m.say('pointerover', 50, 60)
    expect(m.still.came()).toBe(true)
    // The browser says a move also when only the page moved: the same place is no move.
    m.say('pointermove', 50, 60)
    expect(m.still.came()).toBe(true)
    m.say('pointermove', 51, 60)
    expect(m.still.came()).toBe(false)
  })

  it('a mouse that comes, also in one jump, and a finger: as ever', () => {
    const m = mouse()
    m.say('pointerover', 400, 300)
    expect(m.still.came()).toBe(false)
    m.say('pointerover', 20, 30)
    expect(m.still.came()).toBe(false)
    m.say('pointerover', 20, 30, 'touch')
    expect(m.still.came()).toBe(false)
    m.still.stop()
    expect(Object.keys(m.heard)).toEqual([])
  })

  it('is put away in the design system\'s own way, and nothing around it hears a drag; the keyboard\'s hint stays', () => {
    vi.stubGlobal('Event', class { constructor(readonly type: string, readonly init?: object) {} })
    const said: { type: string; init?: object }[] = []
    const button = (keyboard: boolean) => ({ matches: () => keyboard, querySelector: () => null, dispatchEvent: (event: { type: string }) => said.push(event) }) as unknown as HTMLElement
    expect(putAway(button(true))).toBe(false)
    expect(putAway(button(false))).toBe(true)
    expect(said).toEqual([expect.objectContaining({ type: 'dragstart' })])
    expect(said[0]!.init).toBeUndefined()
    vi.unstubAllGlobals()
    const tooltip = read('../../../../../packages/ui/src/primitives/Tooltip.tsx')
    expect(tooltip).toContain("onDragStartCapture={() => send('dismiss')}")
    expect(tooltip).toContain("send('pointer-move')")
    // Born under a mouse that lies still, or while somebody types.
    const follow = read('./follow.ts')
    expect(follow).toContain('if (still.came()) for (const { hint, button } of openHints(page)) if (!spots.has(hint)) putAway(button)')
    expect(follow).toContain("page.addEventListener('input', typed, true)")
  })
})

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
