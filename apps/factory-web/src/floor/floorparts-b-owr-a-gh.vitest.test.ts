import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * owr-a-gh-floorparts-b (glitch hunt, S2's visual review VS23, V15-P19, V15-P33; previewed on the look copy in Urdu): list gaps, tiles
 * at phone width, the count column, the note's gap and the banner's width, as scoped overrides in floor.css.
 */

const css = readFileSync(new URL('./floor.css', import.meta.url), 'utf8')
const block = css.slice(css.indexOf('owr-a-gh-floorparts-b'))

describe('owr-a-gh-floorparts-b', () => {
  it('lists of pressable rows take the floor gap; tile labels start at the top; a two-column grid is one column on a phone', () => {
    expect(block).toMatch(/\.nds-floor-frame \.nds-floor-list:has\(> li > \.is-pressable\) \{\s*gap: var\(--nds-density-gap\);/)
    expect(block).toMatch(/\.nds-floor-tiles\[data-columns\] \.nds-floor-tile-label \{\s*align-self: start;/)
    expect(block).toMatch(/@container nds-floor-frame \(max-width: 479\.98px\) \{[\s\S]*?\.nds-floor-frame \.nds-floor-tiles\[data-columns='2'\] \{\s*grid-template-columns: minmax\(0, 1fr\);/)
    expect(readFileSync(new URL('./tasks/fabriccut/view/FabricCutView.tsx', import.meta.url), 'utf8')).toContain("<FloorTileGrid label={t('start.more')} columns={2}>")
  })

  it('the count column is as narrow as it can be; the page note keeps a gap; the banner keeps to the page column', () => {
    expect(block).toMatch(/\.nds-floor-frame \.nds-floor-row \{\s*grid-template-columns: auto minmax\(0, 1fr\) min-content;/)
    expect(block).toMatch(/\.fw-floor-job > \.fw-floor-notice \{\s*margin-block-end: var\(--nds-density-gap\);/)
    expect(block).toMatch(/> \.nds-floor-frame-banner > \* \{\s*max-inline-size: 1100px;\s*margin-inline: auto;/)
    expect(block).not.toMatch(/(?:padding|margin)-(?:left|right)\s*:/)
  })
})
