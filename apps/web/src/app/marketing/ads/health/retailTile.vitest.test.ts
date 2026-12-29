/**
 * AM-32 — a tile of Health that counts things says what it counts. Titled "Wasted spend (retail)", it once showed a number of
 * campaigns with no unit, so it read as money; the look at stock and buy box has no money in it.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { AdsTodayHold } from '@nexus/shared/ads-today'
import { holdsWords } from './alert'

const src = readFileSync(fileURLToPath(new URL('./Health.tsx', import.meta.url)), 'utf8')

describe('the tile of stock and buy box', () => {
  it('is titled for what it looks at, and its number has its unit', () => {
    expect(src).toContain("{ label: 'Stock and buy box', value: health ? (health.holds ? (health.holds.length ? plural(health.holds.length, 'product')")
    expect(src).not.toContain('Wasted spend (retail)')
  })
  it('🔴 its sub-line names each kind that is there, and the numbers make the sum of the tile: "2 products", and "0 sold out, 0 may have the bids back" under it was no answer', () => {
    expect(src.slice(src.indexOf("label: 'Stock and buy box'"), src.indexOf("label: 'Helpers of Nexus'"))).toContain('holdsWords(health.holds)')
    const of = (...troubles: AdsTodayHold['trouble'][]) => holdsWords(troubles.map((trouble) => ({ trouble })))
    expect([of('sold_out', 'back', 'sold_out'), of('buy_box', 'old_stock'), of('ends_soon'), of('sizes_gone')]).toEqual(['2 sold out and 1 may have the bids back', '1 without the buy box and 1 with old stock', '1 ending soon', '1 with sizes gone'])
    const all = (['sold_out', 'back', 'ends_soon', 'buy_box', 'sizes_gone', 'old_stock'] as const), words = of(...all)
    expect([...words.matchAll(/\d+/g)].reduce((n, x) => n + Number(x[0]), 0)).toBe(all.length); expect(words).not.toMatch(/pause/i)
  })
})
