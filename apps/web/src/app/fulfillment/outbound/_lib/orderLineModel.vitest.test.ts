import { describe, expect, it } from 'vitest'
import { lineRest, lineSub, lineTitle, moreWords, orderLineWords } from './orderLineModel'

const gale = { sku: 'GALE-M-BLK', title: 'GALE jacket', variant: 'Black / M', qty: 2, image: 'https://img/gale.jpg' }

describe('orderLineModel', () => {
  it('list form (default): one line → its title; sub "SKU · variant · × qty"', () => {
    expect(orderLineWords([gale])).toEqual({
      title: 'GALE jacket', firstTitle: 'GALE jacket', sub: 'GALE-M-BLK · Black / M · × 2', more: 0, image: 'https://img/gale.jpg',
    })
  })

  it('list form: more lines → the title alone; " · +n more" ends the sub-line', () => {
    const w = orderLineWords([gale, { sku: 'B', title: 'Boots', qty: 1 }, { sku: 'C', title: 'Gloves', qty: 1 }])
    expect(w.title).toBe('GALE jacket')
    expect(w.sub).toBe('GALE-M-BLK · Black / M · × 2 · +2 more')
    expect(w.more).toBe(2)
    expect(moreWords(0)).toBe('')
  })

  it('queue form: the first title + " +n more"; sub "SKU × qty · variant"', () => {
    const w = orderLineWords([gale, { sku: 'B', title: 'Boots', qty: 1 }, { sku: 'C', title: 'Gloves', qty: 1 }], 'queue')
    expect(w.title).toBe('GALE jacket +2 more')
    expect(w.firstTitle).toBe('GALE jacket')
    expect(w.sub).toBe('GALE-M-BLK × 2 · Black / M')
  })

  it('no variant → "SKU · × qty" / "SKU × qty"; no title → the SKU; no image → null', () => {
    const plain = { sku: 'X-1', title: null, qty: 1 }
    expect(lineSub(plain)).toBe('X-1 · × 1')
    expect(lineSub(plain, 'queue')).toBe('X-1 × 1')
    expect(lineRest({ ...plain, variant: ' ' })).toBe(' · × 1')
    expect(lineRest({ ...plain, variant: ' ' }, 'queue')).toBe('× 1')
    expect(lineTitle(plain)).toBe('X-1')
    expect(orderLineWords([plain])).toMatchObject({ title: 'X-1', image: null })
  })

  it('no line → a dash', () => {
    expect(orderLineWords([])).toEqual({ title: '—', firstTitle: '—', sub: '', more: 0, image: null })
  })
})
