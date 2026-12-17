import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * gh-c visual review 12-07 (lead 43): V13-P27 My production — two marks in the Stage cell wrapped to a fifth line the stacked row
 * cannot hold. A source pin: the one-line marks. (V13-P29, the old returns table's widths, went with that table: s4 N28.)
 */
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('V13-P27: the production Stage cell keeps four lines', () => {
  it('its marks stay on one line, each shortening with its full words on hover', () => {
    expect(read('../production/production.css')).toMatch(/\.fw-pprod-stack > \.fw-pprod-marks \{\s*flex-wrap: nowrap;\s*overflow: hidden;\s*\}/)
    expect(read('../production/view/ProductionListView.tsx')).toContain("truncate title={mark[locale]}>")
  })
})
