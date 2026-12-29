import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { shiftInside } from './use-inside-screen'

/** A cell's box of choices near the right edge of a tablet: it stands inside the screen, and the page never moves to show it. */
describe('a cell’s box of choices stays on the screen', () => {
  it('goes back by what is outside, with 8 px of air; never past the near edge; to the left and up alike', () => {
    expect(shiftInside({ from: 546, to: 846 }, 768)).toBe(86)
    expect(shiftInside({ from: 300, to: 600 }, 768)).toBe(0)
    expect(shiftInside({ from: 20, to: 420 }, 390)).toBe(12)
    const source = readFileSync(new URL('./use-inside-screen.ts', import.meta.url), 'utf8')
    expect(source).toContain('box.style.left =')
    expect(source).toContain('box.style.top =')
  })

  it('both boxes use it, and their field takes the focus without moving the page', () => {
    for (const file of ['ChipsCellEditor', 'ListCellEditor']) {
      const source = readFileSync(new URL(`./view/${file}.tsx`, import.meta.url), 'utf8')
      expect(source, file).toContain('useInsideScreen(box)')
      expect(source, file).toContain('if (!inSheet) input.current?.focus({ preventScroll: true })')
    }
  })

  it('on a phone the key Enter closes the sheet once: it does not press the button that gets the focus back', () => {
    for (const file of ['ChipsCellEditor', 'ListCellEditor']) {
      const source = readFileSync(new URL(`./view/${file}.tsx`, import.meta.url), 'utf8')
      expect(source.replace(/\s+/g, ' '), file).toMatch(/if \(inSheet && event\.key === 'Enter'\) \{ \/\/ [^{}]*event\.preventDefault\(\) stopEditing\?\.\(\) \}/)
    }
  })
})
