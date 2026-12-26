import { afterEach, describe, expect, it, vi } from 'vitest'
import { heldTop, inTheMiddle, keepTop, middleTop } from './keepTop'

describe('the upper edge of a window that was used', () => {
  it('begins where the window stood: in the middle, and never over the edge of the screen', () => {
    expect(middleTop(301, 900, 20)).toBe(299.5)
    expect(middleTop(880, 900, 20)).toBe(20)
  })
  it('stays when the window gets shorter or a little longer', () => {
    expect(heldTop(200, 300, 900, 20)).toBe(200)
    expect(heldTop(200, 680, 900, 20)).toBe(200)
  })
  it('goes up only as far as the foot needs, and never over the edge of the screen', () => {
    expect(heldTop(200, 738, 900, 20)).toBe(142)
    expect(heldTop(200, 1200, 900, 20)).toBe(20)
  })
  it('goes up while the keyboard of a phone takes the lower half, and comes back after it', () => {
    expect([844, 480, 844].map((screen) => heldTop(222, 400, screen, 20))).toEqual([222, 60, 222])
  })
})

describe('a window with a place of its own', () => {
  afterEach(() => vi.unstubAllGlobals())
  /** The first press on a window of 202 px on a screen of 900 px: what is written on it. Its middle is at 349 px. */
  const pressed = (offsetTop: number, alignSelf = 'auto', inBackdrop = true) => {
    const on: Record<string, () => void> = {}, style: Record<string, string> = {}
    const backdrop = { clientHeight: 900, offsetTop: 0 }
    const dialog = { style, offsetHeight: 202, offsetTop, offsetParent: inBackdrop ? backdrop : null, addEventListener: (e: string, f: () => void) => { on[e] = f }, removeEventListener: () => {} }
    vi.stubGlobal('window', { innerWidth: 1440, addEventListener: () => {}, removeEventListener: () => {} })
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    vi.stubGlobal('getComputedStyle', (e: unknown) => (e === backdrop ? { alignItems: 'center', paddingTop: '20px' } : { position: 'relative', alignSelf, height: '202px' }))
    keepTop(dialog as unknown as HTMLElement, backdrop as unknown as HTMLElement); on.pointerdown!()
    return style
  }
  it('holds a window that stands in the middle', () => {
    expect(pressed(349)).toMatchObject({ alignSelf: 'flex-start', marginTop: '329px' })
    expect(pressed(349, 'auto', false).marginTop).toBe('329px')
  })
  it.each([
    ['the top by `align-self`', 81, 'flex-start'],
    ['the top by auto margins below it (`margin-block: 81px auto`)', 81, 'auto'],
    ['40 px over the middle, by whatever it is', 309, 'auto'],
    ['the foot', 678, 'auto'],
  ])('writes nothing on a window at %s: its button stays under the pointer', (_words, top, alignSelf) => {
    expect(pressed(top, alignSelf)).toEqual({})
  })
  it('counts a whole pixel as the middle, because the layout is rounded', () => {
    expect([348, 349, 350, 347, 351].map((top) => inTheMiddle(top, 202, 900, 20))).toEqual([true, true, true, false, false])
    expect(inTheMiddle(299, 301, 900, 20)).toBe(true)
  })
})
