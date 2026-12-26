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
  /** The first press on a window of 202 px on a screen of 900 px. */
  const pressed = (alignSelf: string) => {
    const on: Record<string, () => void> = {}, style: Record<string, string> = {}
    const dialog = { style, offsetHeight: 202, addEventListener: (e: string, f: () => void) => { on[e] = f }, removeEventListener: () => {} }, backdrop = { clientHeight: 900 }
    vi.stubGlobal('window', { innerWidth: 1440, addEventListener: () => {}, removeEventListener: () => {} })
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    vi.stubGlobal('getComputedStyle', (e: unknown) => (e === backdrop ? { alignItems: 'center', paddingTop: '20px' } : { position: 'relative', alignSelf, height: '202px' }))
    keepTop(dialog as unknown as HTMLElement, backdrop as unknown as HTMLElement); on.pointerdown!()
    return style
  }
  it('stays there at the first press: the button is not taken away from under the pointer', () => {
    expect(pressed('flex-start').marginTop).toBeUndefined(); expect(pressed('auto').marginTop).toBe('329px')
    expect(['auto', 'normal', 'center', 'flex-start', 'start', 'flex-end'].map(inTheMiddle)).toEqual([true, true, true, false, false, false])
  })
})
