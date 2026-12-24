import { describe, expect, it } from 'vitest'

import { HEADER_FIT_LIMIT, headerFitWidth, openingWidth, untouchedWidths } from './headerWidth'

/** Text widths measured in the browser (11.5px bold); the header adds 52px of padding and menu button. */
const MEASURED: Array<[string, number]> = [['Shared product', 86.7], ['Amazon · IT', 66.5], ['Min margin %', 77], ['Low stock alert', 85], ['Dimension unit', 84], ['Description', 65], ['Weight unit', 64], ['eBay · IT · Rivano Outlet', 132.8]]

describe('a column opens at least as wide as its name', () => {
  it.each(MEASURED)('%s fits, without waste', (label, text) => {
    expect(headerFitWidth(label)).toBeGreaterThanOrEqual(Math.ceil(text + 52))
    expect(headerFitWidth(label)).toBeLessThanOrEqual(text + 52 + 12)
  })

  it('a very long name stops at the limit', () => {
    expect(headerFitWidth('Purchasable offer · Value with tax · Purchasable offer · Minimum seller allowed price')).toBe(HEADER_FIT_LIMIT)
  })

  it('keeps a wider server width, and opens written text wide enough to read', () => {
    expect(openingWidth({ label: 'Title', width: 380, kind: 'text' }, 150)).toBe(380)
    expect(openingWidth({ label: 'Base price', width: 100, kind: 'number' }, 150)).toBeGreaterThan(100)
    expect(openingWidth({ label: 'Description', width: 110, kind: 'longtext' }, 240)).toBe(240)
    expect(openingWidth({ label: 'Bullet points', width: 110, kind: 'text', shape: 'list' }, 150)).toBe(220)
    expect(openingWidth({ label: 'Brand', kind: 'text' }, 150)).toBe(150)
  })
})

describe('a stored width that nobody chose', () => {
  const columns = [{ key: 'description', width: 110 }, { key: 'brand', width: 160 }, { key: 'progress:EBAY:IT', width: 199 }]
  const opening = (id: string) => ({ description: 240, brand: 160, 'progress:EBAY:IT': 199 }[id])
  it('gives way to the width the name needs', () => {
    expect(untouchedWidths([{ colId: 'description', width: 110 }, { colId: 'brand', width: 160 }, { colId: 'progress:EBAY:IT', width: 152 }], columns, opening))
      .toEqual([{ colId: 'description', width: 240 }, { colId: 'progress:EBAY:IT', width: 199 }])
  })
  it('a width the person dragged stays, narrower or wider', () => {
    expect(untouchedWidths([{ colId: 'description', width: 90 }, { colId: 'progress:EBAY:IT', width: 120 }, { colId: 'brand', width: 400 }], columns, opening)).toEqual([])
  })
})
