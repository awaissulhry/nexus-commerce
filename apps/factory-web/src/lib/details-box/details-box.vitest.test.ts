import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { placeAgain, type Standing } from './details-box'

/** A phone, 844 high. A box that only said "Loading…" (96 high) was placed above its button at 714. */
const box = (extra: Partial<Standing> = {}): Standing => ({ top: 618, height: 520, placed: 96, window: 844, used: false, ...extra })

describe('a details box whose words come after it opened', () => {
  it('is placed again when it became higher, above its button and below it', () => {
    expect(placeAgain(box())).toBe(true)
    expect(placeAgain(box({ top: 300, height: 400 }))).toBe(true)
  })
  it('is placed again when it became lower, so it stands at its button', () => {
    expect(placeAgain(box({ top: 200, height: 96, placed: 520 }))).toBe(true)
  })
  it('stays when its height is the same: other words alone move nothing', () => {
    expect(placeAgain(box({ height: 96.4 }))).toBe(false)
  })
  it('in use it never jumps under the finger, unless it stands out of the window', () => {
    expect(placeAgain(box({ top: 300, height: 400, used: true }))).toBe(false)
    expect(placeAgain(box({ top: 300, height: 536, used: true }))).toBe(false)
    expect(placeAgain(box({ used: true }))).toBe(true)
    expect(placeAgain(box({ top: -40, height: 200, used: true }))).toBe(true)
  })
  it('in use it keeps its limit while it is measured: without it the browser takes what is read back to the first line', () => {
    expect(readFileSync(new URL('./DetailsBoxes.tsx', import.meta.url), 'utf8')).toContain("const room = used ? '' : box.style.getPropertyValue(ROOM)")
  })
  it('for every page: the root layout holds the one part', () => {
    expect(readFileSync(new URL('../../app/layout.tsx', import.meta.url), 'utf8').match(/<DetailsBoxes \/>/g)).toHaveLength(1)
  })
  it('the design system still places an open box when something rolls, and still tells it its room', () => {
    const place = readFileSync(new URL('../../../../../packages/ui/src/components/usePopoverPosition.ts', import.meta.url), 'utf8')
    expect(place).toContain("window.addEventListener('scroll', place, true)")
    expect(place).toContain("'--nds-popover-room'")
    expect(readFileSync(new URL('../../../../../packages/ui/src/components/DetailPopover.tsx', import.meta.url), 'utf8')).toContain('document.body,')
  })
})
