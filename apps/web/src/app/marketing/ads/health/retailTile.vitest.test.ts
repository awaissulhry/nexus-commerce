/**
 * AM-32 — a tile of Health that counts things says what it counts. Titled "Wasted spend (retail)", it once showed a number of
 * campaigns with no unit, so it read as money; the look at stock and buy box has no money in it.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const src = readFileSync(fileURLToPath(new URL('./Health.tsx', import.meta.url)), 'utf8')

describe('the tile of stock and buy box', () => {
  it('is titled for what it looks at, and its number has its unit', () => {
    expect(src).toContain("{ label: 'Stock and buy box', value: health ? (health.holds ? (health.holds.length ? plural(health.holds.length, 'product')")
    expect(src).not.toContain('Wasted spend (retail)')
  })
  it('its sub-line names the two kinds without the word "pause"', () => {
    const tile = src.slice(src.indexOf("label: 'Stock and buy box'"), src.indexOf("label: 'Helpers of Nexus'"))
    expect(tile).toContain('sold out')
    expect(tile).toContain('may have the bids back')
    expect(tile).not.toMatch(/pause/i)
  })
})
