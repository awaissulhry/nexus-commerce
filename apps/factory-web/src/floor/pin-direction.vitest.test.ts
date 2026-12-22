import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/** Seen on the tablet in Urdu: the pad stood as 3 2 1. A PIN is typed by habit, so the keys keep the order of every phone. */
describe('the number pad in a language that reads from right to left', () => {
  it('keeps 1 2 3 from left to right, for every pad of the floor', () => {
    const css = readFileSync(fileURLToPath(new URL('./floor.css', import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css).toMatch(/\.nds-floor-pin-dots,\s*\.nds-floor-pin-keys\s*\{\s*direction:\s*ltr;/)
    // The names of the design system's parts: renamed there, this file would do nothing any more.
    const pad = readFileSync(fileURLToPath(new URL('../../../../packages/ui/src/floor/PinPad.tsx', import.meta.url)), 'utf8')
    for (const name of ['nds-floor-pin-dots', 'nds-floor-pin-keys']) expect(pad).toContain(name)
    const quantity = readFileSync(fileURLToPath(new URL('../../../../packages/ui/src/floor/QuantityPad/QuantityPad.tsx', import.meta.url)), 'utf8')
    // The quantity pad lays its keys on the same grid.
    expect(quantity).toContain('nds-floor-pin-keys')
    // The delete key is not turned round any more: it takes the last digit, on the right.
    expect(css).not.toMatch(/\.lucide-delete/)
  })
})
