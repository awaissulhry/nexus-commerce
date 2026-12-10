import { describe, expect, it } from 'vitest'
import { lineRest, lineSub, lineTitle, orderLineWords } from './orderLineModel'

const gale = { sku: 'GALE-M-BLK', title: 'GALE jacket', variant: 'Black / M', qty: 2, image: 'https://img/gale.jpg' }

describe('orderLineModel', () => {
  it('one line: its title; sub "SKU × qty · variant"', () => {
    expect(orderLineWords([gale])).toEqual({
      title: 'GALE jacket', firstTitle: 'GALE jacket', sub: 'GALE-M-BLK × 2 · Black / M', more: 0, image: 'https://img/gale.jpg',
    })
  })

  it('more lines: the first title + " +n more"', () => {
    const w = orderLineWords([gale, { sku: 'B', title: 'Boots', qty: 1 }, { sku: 'C', title: 'Gloves', qty: 1 }])
    expect(w.title).toBe('GALE jacket +2 more')
    expect(w.firstTitle).toBe('GALE jacket')
    expect(w.more).toBe(2)
  })

  it('no variant → "SKU × qty"; no title → the SKU; no image → null', () => {
    const plain = { sku: 'X-1', title: null, qty: 1 }
    expect(lineSub(plain)).toBe('X-1 × 1')
    expect(lineRest({ ...plain, variant: ' ' })).toBe('× 1')
    expect(lineTitle(plain)).toBe('X-1')
    expect(orderLineWords([plain])).toMatchObject({ title: 'X-1', image: null })
  })

  it('no line → a dash', () => {
    expect(orderLineWords([])).toEqual({ title: '—', firstTitle: '—', sub: '', more: 0, image: null })
  })
})
