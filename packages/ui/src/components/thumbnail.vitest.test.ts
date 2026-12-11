/** Outbound v2 — Thumbnail `size`: the grid density's box by default, 48 px for `lg` (phone order lines, KIT §T). */
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Package } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import { THUMBNAIL_LG_PX, Thumbnail, emptyThumbLabel, thumbnailBox } from './Thumbnail'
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

describe('thumbnail icon: a placeholder of its own when there is no picture (board O35OrderDetail parcels)', () => {
  it('draws the given icon instead of the image icon; decorative with no alt', () => {
    const parcel = renderToStaticMarkup(h(Thumbnail, { src: null, alt: '', icon: Package, size: 'lg', hoverPreview: false }))
    expect(parcel).toContain('lucide-package')
    expect(parcel).not.toContain('lucide-image')
    expect(parcel).toContain('aria-hidden="true" style="width:48px;height:48px" class="nds-thumb-empty"')
    expect(parcel).not.toContain('No image')
  })
  it('left out, the image icon named "No image" as before; an alt names an own icon', () => {
    const plain = renderToStaticMarkup(h(Thumbnail, { src: null }))
    expect(plain).toContain('lucide-image')
    expect(plain).toContain('role="img" aria-label="No image"')
    expect(emptyThumbLabel('', false)).toEqual({ hidden: false, label: 'No image' })
    expect(emptyThumbLabel('Parcel 1', true)).toEqual({ hidden: false, label: 'Parcel 1' })
    expect(emptyThumbLabel('', true)).toEqual({ hidden: true })
  })
  it('a picture wins over the icon', () => {
    const photo = renderToStaticMarkup(h(Thumbnail, { src: 'https://example.com/a.jpg', alt: 'Jacket', icon: Package }))
    expect(photo).toContain('<img')
    expect(photo).not.toContain('lucide-package')
  })
})
