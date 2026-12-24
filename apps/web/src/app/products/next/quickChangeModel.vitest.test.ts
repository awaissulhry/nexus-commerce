import { describe, expect, it } from 'vitest'
import { selectionWords, statusSentence, statusUndo, tagUndo } from './quickChangeModel'

const row = (id: string, over: Record<string, unknown> = {}) => ({ id, sku: id.toUpperCase(), parentId: null, childCount: 0, coverage: null, ...over }) as never

describe('Undo puts back exactly what the server changed', () => {
  it('a status: one request per old status, never the variations again by a cascade', () => {
    expect(statusUndo([{ id: 'a', from: 'ACTIVE' }, { id: 'b', from: 'DRAFT' }, { id: 'c', from: 'ACTIVE' }, { id: 'd', from: null }])).toEqual([
      { productIds: ['a', 'c'], status: 'ACTIVE', includeChildren: false }, { productIds: ['b'], status: 'DRAFT', includeChildren: false },
    ])
  })
  it('at most 200 products in one request', () => {
    const plan = statusUndo(Array.from({ length: 450 }, (_, i) => ({ id: `p${i}`, from: 'ACTIVE' })))
    expect(plan.map((r) => r.productIds.length)).toEqual([200, 200, 50])
  })
  it('a tag: the other way round, tag by tag', () => {
    const changes = [{ productId: 'a', tagId: 't1' }, { productId: 'b', tagId: 't2' }, { productId: 'c', tagId: 't1' }]
    expect(tagUndo(changes, 'add')).toEqual([
      { productIds: ['a', 'c'], tagIds: ['t1'], mode: 'remove', includeChildren: false }, { productIds: ['b'], tagIds: ['t2'], mode: 'remove', includeChildren: false },
    ])
    expect(tagUndo(changes, 'remove')[0].mode).toBe('add')
  })
})

describe('the words', () => {
  it('one product by its SKU, several by their number, the variations beside them', () => {
    expect(selectionWords([row('a')])).toBe('A')
    expect(selectionWords([row('a', { childCount: 1 })])).toBe('A with 1 variation')
    expect(selectionWords([row('a', { childCount: 12 }), row('b')])).toBe('2 products with 12 variations')
  })
  it('a variation ticked together with its own parent is counted once', () => {
    expect(selectionWords([row('a', { childCount: 3 }), row('a1', { parentId: 'a' })])).toBe('A with 3 variations')
    expect(selectionWords([row('a1', { parentId: 'a' })])).toBe('A1')
  })
  it('a status that was there already changes nothing, and says so', () => {
    expect(statusSentence('A', false, 'DRAFT', 13)).toBe('A is Draft now')
    expect(statusSentence('2 products', true, 'ACTIVE', 0)).toBe('Nothing changed: 2 products are Active already')
  })
})
