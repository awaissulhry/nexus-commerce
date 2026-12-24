import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { FREE, heldFor, SAME_PLACE, type Press, type Standing } from './same-place'

/** Two different acts at one place, one right after the other: the second is not pressed by the same hand's second press. */
const DONE: Press = { x: 110, y: 717, at: 1_000, name: 'Done 4 Stitching' }
const undo = (over: Partial<Standing> = {}): Standing => ({ name: 'Undo', left: 76, top: 709, right: 201, bottom: 765, acts: true, ...over })

describe('what stands where the last press was', () => {
  it('"Done", then "Undo" at the same place: held for three seconds, then free', () => {
    expect(heldFor(DONE, undo(), 1_050)).toBeGreaterThan(0)
    expect(heldFor(DONE, undo(), 2_500)).toBe(1_500)
    expect(heldFor(DONE, undo(), 3_999)).toBe(1)
    expect(heldFor(DONE, undo(), 4_000)).toBe(0)
  })

  it('outside the places where acts are done only a double tap is held (a card opened, then what stands under it)', () => {
    expect(heldFor(DONE, undo({ acts: false }), 1_000 + SAME_PLACE.bounceMs - 1)).toBe(1)
    expect(heldFor(DONE, undo({ acts: false }), 1_000 + SAME_PLACE.bounceMs)).toBe(0)
  })

  it('a window closed, then a big button pressed elsewhere on it: meant, and pressed; near the last tap it is the second tap of the same hand', () => {
    const wide = undo({ name: 'Step 2 of 4', left: 16, top: 640, right: 374, bottom: 780, acts: false })
    expect(heldFor(DONE, wide, 1_200, null, { x: 250, y: 700 })).toBe(0)
    expect(heldFor(DONE, wide, 1_200, null, { x: 130, y: 725 })).toBeGreaterThan(0)
    // Where acts are done the whole button waits, wherever it is pressed.
    expect(heldFor(DONE, { ...wide, acts: true }, 1_200, null, { x: 250, y: 700 })).toBeGreaterThan(0)
  })

  it('the second tap some pixels beside the first: held up to a finger’s margin, unless that button stood there already', () => {
    const tile = undo({ name: 'Quality', left: 116, top: 600, right: 220, bottom: 700, acts: false })
    expect(heldFor(DONE, tile, 1_200, null, { x: 118, y: 699 })).toBeGreaterThan(0)
    expect(heldFor(DONE, { ...tile, stood: true }, 1_200, null, { x: 118, y: 699 })).toBe(0)
    expect(heldFor(DONE, { ...tile, bottom: DONE.y - SAME_PLACE.reachPx - 1 }, 1_200, null, { x: 118, y: 690 })).toBe(0)
    // Pressed far from the last tap it is meant, also where acts are done.
    expect(heldFor(DONE, { ...tile, right: 390, acts: true }, 1_200, null, { x: 300, y: 650 })).toBe(0)
  })

  it('the same act again, and an act at another place, are never held', () => {
    expect(heldFor({ ...DONE, name: 'Next' }, undo({ name: 'Next' }), 1_050)).toBe(0)
    expect(heldFor(DONE, undo({ left: 209, right: 346 }), 1_050)).toBe(0)
    expect(heldFor(null, undo(), 1_050)).toBe(0)
  })

  it('a hand that keeps pressing does not get through when the time is over: it is free after a short quiet', () => {
    expect(heldFor(DONE, undo(), 4_100, 3_800)).toBe(600)
    expect(heldFor(DONE, undo(), 4_700, 3_800)).toBe(0)
  })
})

it('the number, the red button for a person hurt and Help are never held, and every Help of the frame carries its mark', () => {
  expect(FREE.split(', ')).toEqual(['a[href^="tel:"]', '[data-hurt-button]', '[data-help]', '.nds-floor-help'])
  const text = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
  for (const path of ['./view/WindowHelp.tsx', './view/PhoneBars.tsx', './view/FloorFrameView.tsx']) expect(text(path), path).toContain('data-help="true"')
  expect(text('../../../../../packages/ui/src/floor/FloorHelpButton.tsx')).toContain('className="nds-floor-help"')
  const guard = text('./same-place.ts')
  expect(guard.match(/!act\.matches\(FREE\)/g)).toHaveLength(2)
})
