import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

/** Beside a long sentence an icon was squeezed to a few pixels: one rule for the whole app, weak enough that any style of a part wins over it. */
it('an icon keeps its size in a row; the rule has no weight of its own', () => {
  const css = readFileSync(new URL('./base.css', import.meta.url), 'utf8')
  expect(css).toMatch(/:where\(svg\.lucide\) \{\s*flex-shrink: 0;\s*\}/)
})
