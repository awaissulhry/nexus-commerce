import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { shiftInside } from './use-inside-screen'

/** A cell's box of choices near the right edge of a tablet: it stands inside the screen, and the page never moves to show it. */
describe('a cell’s box of choices stays on the screen', () => {
  it('goes to the left by what is outside, with 8 px of air; never past the left edge', () => {
    expect(shiftInside({ left: 546, right: 846 }, 768)).toBe(86)
    expect(shiftInside({ left: 300, right: 600 }, 768)).toBe(0)
    expect(shiftInside({ left: 20, right: 420 }, 390)).toBe(12)
  })

  it('both boxes use it, and their field takes the focus without moving the page', () => {
    for (const file of ['ChipsCellEditor', 'ListCellEditor']) {
      const source = readFileSync(new URL(`./view/${file}.tsx`, import.meta.url), 'utf8')
      expect(source, file).toContain('useInsideScreen(box)')
      expect(source, file).toContain('if (!inSheet) input.current?.focus({ preventScroll: true })')
    }
  })
})
