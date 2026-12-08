import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * owr-a-gh-floorparts-a (glitch hunt, S2's visual review VS20–VS23; previewed on the look copy in Italian and Urdu at 390 and 1440):
 * the design system's floor parts at phone width and right to left, as scoped overrides in floor.css (packages/ui is frozen here).
 */

const css = readFileSync(new URL('./floor.css', import.meta.url), 'utf8')
const block = css.slice(css.indexOf('owr-a-gh-floorparts-a'))
const phone = block.slice(block.indexOf('@container nds-floor-frame (max-width: 759.98px)'))

describe('owr-a-gh-floorparts-a — the floor parts at phone width and in Urdu', () => {
  it('VS20: the scan box wraps — input on line 1, the two buttons share line 2, words never break inside', () => {
    expect(phone).toMatch(/\.nds-floor-frame \.nds-floor-scan-field \{\s*flex-wrap: wrap;/)
    expect(phone).toMatch(/\.nds-floor-frame \.nds-floor-scan-input \{\s*flex: 1 1 calc\(100% - var\(--nds-density-icon\) - var\(--nds-space-10\)\);/)
    expect(phone).toMatch(/\.nds-floor-frame \.nds-floor-scan-field > \.nds-floor-btn \{\s*flex: 1 1 0;\s*min-inline-size: min-content;/)
    expect(phone).toMatch(/\.nds-floor-scan-field \.nds-floor-btn-label \{\s*overflow-wrap: normal;/)
  })

  it('VS21: one top-bar row — the start shrinks first, Help keeps its icon (its word stays for a screen reader), the name keeps its own direction', () => {
    expect(phone).toMatch(/\.nds-floor-frame \.nds-floor-header-start \{\s*flex: 1 1 0;/)
    expect(phone).toMatch(/\.nds-floor-header \.nds-floor-help \.nds-floor-btn-label \{\s*position: absolute;[\s\S]*?clip-path: inset\(50%\);/)
    expect(phone).not.toMatch(/\.nds-floor-help \.nds-floor-btn-label \{\s*display: none/)
    expect(block).toMatch(/\.nds-floor-frame \.nds-floor-operator-name \{\s*unicode-bidi: plaintext;/)
  })

  it('VS22 + VS23: the action bar rows 12 px apart; desktop bar buttons at their own width; the PIN ring off the keys', () => {
    expect(phone).toMatch(/\.nds-floor-frame \.nds-floor-actionbar-actions \{\s*row-gap: var\(--nds-space-12\);/)
    expect(block).toMatch(/@container nds-floor-frame \(min-width: 760px\) \{\s*\.nds-floor-frame \.nds-floor-actionbar-actions > \.nds-floor-btn \{\s*flex: 0 1 auto;/)
    expect(block).toMatch(/html\[data-density='floor'\] \.nds-floor-pin-keys:focus-visible \{\s*outline-offset: var\(--nds-space-12\);/)
  })

  it('logical, never physical: the overrides use inline-start/end (Urdu mirrors them)', () => {
    expect(block).not.toMatch(/(?:padding|margin)-(?:left|right)\s*:/)
    expect(block).toMatch(/\.nds-floor-frame \.nds-floor-scan-field \{\s*padding-block: var\(--nds-space-4\);\s*padding-inline: var\(--nds-density-pad-x\) var\(--nds-space-6\);/)
  })
})
