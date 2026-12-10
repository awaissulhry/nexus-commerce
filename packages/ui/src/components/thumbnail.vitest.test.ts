/** Outbound v2 — Thumbnail `size`: the grid density's box by default, 48 px for `lg` (phone order lines, KIT §T). */
import { describe, expect, it } from 'vitest'
import { THUMBNAIL_LG_PX, thumbnailBox } from './Thumbnail'
import { gridDensity } from '../tokens/grid'

describe('thumbnail size', () => {
  it('grid follows the density, unchanged', () => {
    expect(thumbnailBox('grid', 'compact')).toEqual({ px: gridDensity.compact.thumb, iconPx: 12 })
    expect(thumbnailBox('grid', 'cozy')).toEqual({ px: gridDensity.cozy.thumb, iconPx: 14 })
    expect(thumbnailBox('grid', 'spacious')).toEqual({ px: gridDensity.spacious.thumb, iconPx: 18 })
  })
  it('lg is 48 px at every density', () => {
    expect(THUMBNAIL_LG_PX).toBe(48)
    for (const d of ['compact', 'cozy', 'spacious'] as const) expect(thumbnailBox('lg', d)).toEqual({ px: 48, iconPx: 18 })
  })
})
