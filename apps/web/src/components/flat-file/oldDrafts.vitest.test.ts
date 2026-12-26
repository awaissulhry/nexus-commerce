/** Unsaved rows from before the business stood in their name: offered, shown old → new, put in by hand or thrown away. */
import { describe, expect, it } from 'vitest'
import type { BaseRow } from './FlatFileGrid.types'
import { compareOld, forgetOld, oldAmazonDraft, oldEbayDraft, putIn } from './oldDrafts'

const row = (over: Record<string, unknown>) => ({ _rowId: String(over.sku ?? over.item_sku ?? 'r'), ...over }) as BaseRow
function memory(first: Record<string, unknown> = {}): Storage {
  const kept = new Map(Object.entries(first).map(([k, v]) => [k, JSON.stringify(v)]))
  return { get length() { return kept.size }, key: (i) => [...kept.keys()][i] ?? null, getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v), removeItem: (k) => void kept.delete(k), clear: () => kept.clear() }
}
const names = (store: Storage) => Array.from({ length: store.length }, (_, i) => store.key(i))

describe('finding them', () => {
  it('eBay: only rows somebody typed in, with the day', () => {
    const store = memory({ 'ff-ebay-draft-IT': { v: 1, savedAt: 7, rows: [row({ sku: 'A', title: 'x', _dirty: true }), row({ sku: 'B', title: 'y' }), row({ sku: '', _isNew: true })] } })
    expect(oldEbayDraft('IT', null, store)).toEqual({ names: ['ff-ebay-draft-IT'], savedAt: 7, rows: [row({ sku: 'A', title: 'x', _dirty: true })] })
    expect(oldEbayDraft('DE', null, store)).toBeNull()
    expect(oldEbayDraft('IT', 'fam', store)).toBeNull()
  })

  it('Amazon: the sheet of this type and of a mixed one; not of another market, type or family; the day is not known', () => {
    const typed = (sku: string) => [row({ item_sku: sku, item_name: 'x', _dirty: true })]
    const store = memory({ 'ff-rows-IT-JACKET': typed('A'), 'ff-rows-IT-JACKET+PANTS': typed('B'), 'ff-rows-IT-JACKET-family-f1': typed('C'), 'ff-rows-DE-JACKET': typed('D'), 'ff-rows-IT-PANTS': typed('E') })
    const draft = oldAmazonDraft('it', 'jacket', null, store)
    expect(draft?.rows.map((one) => one.item_sku)).toEqual(['A', 'B'])
    expect(draft?.savedAt).toBeNull()
    expect(oldAmazonDraft('IT', 'JACKET', 'f1', store)?.rows.map((one) => one.item_sku)).toEqual(['C'])
  })

  it('Amazon: a sheet nobody typed in goes without a word, and no old row replaces a whole listing', () => {
    const store = memory({ 'ff-rows-IT-JACKET': [row({ item_sku: 'A', item_name: 'x' })], 'ff-opmigr1-ff-rows-IT-JACKET': 1, 'ff-rows-IT-BAG': [row({ item_sku: 'B', record_action: 'full_update', _dirty: true })] })
    expect(oldAmazonDraft('IT', 'JACKET', null, store)).toBeNull()
    expect(names(store)).toEqual(['ff-rows-IT-BAG'])
    expect(oldAmazonDraft('IT', 'BAG', null, store)?.rows[0].record_action).toBe('partial_update')
  })

  it('broken text is no draft', () => {
    const store = memory(); store.setItem('ff-ebay-draft-IT', '{oops'); store.setItem('ff-rows-IT-JACKET', '"text"')
    expect(oldEbayDraft('IT', null, store)).toBeNull()
    expect(oldAmazonDraft('IT', 'JACKET', null, store)).toBeNull()
  })
})

const sheet = [row({ _rowId: 's1', sku: 'A', title: 'today', price: 10, qty: 3 }), row({ _rowId: 's2', sku: 'B', title: 'same' })]
const old = [row({ _rowId: 'o1', sku: 'A', title: 'typed', price: 12, qty: 99, brand: '', _dirty: true }), row({ _rowId: 'o2', sku: 'B', title: 'same', _dirty: true }), row({ _rowId: 'o3', sku: 'STRANGER', title: 'other shop', _dirty: true })]
const skip = new Set(['qty'])

describe('looking at them', () => {
  it('shows old → new for each cell that differs, says which SKU this business has not, and leaves out what is the same', () => {
    const rows = compareOld(old, sheet, 'sku', skip)
    expect(rows.map((one) => [one.sku, one.here?._rowId ?? null, one.cells])).toEqual([
      ['A', 's1', [{ id: 'title', now: 'today', then: 'typed' }, { id: 'price', now: '10', then: '12' }]],
      ['STRANGER', null, [{ id: 'title', now: '', then: 'other shop' }]],
    ])
  })

  it('puts only the chosen rows in, as unsaved edits; what the server says and an empty old cell change nothing', () => {
    const [a, stranger] = compareOld(old, sheet, 'sku', skip)
    expect(putIn(sheet, [a], skip)).toEqual([{ _rowId: 's1', sku: 'A', title: 'typed', price: 12, qty: 3, _dirty: true }, sheet[1]])
    const added = putIn(sheet, [stranger], skip)
    expect(added.slice(0, 2)).toEqual(sheet)
    expect(added[2]).toMatchObject({ sku: 'STRANGER', title: 'other shop', _isNew: true, _dirty: true })
    expect(added[2]._rowId).not.toBe('o3')
  })
})

describe('letting them go', () => {
  it('takes the rows that were put in; the others stay for the business they are of', () => {
    const store = memory({ 'ff-ebay-draft-IT': { v: 1, savedAt: 7, rows: old } })
    const draft = oldEbayDraft('IT', null, store)!
    forgetOld(draft, compareOld(draft.rows, sheet, 'sku', skip).slice(0, 1), store)
    expect(oldEbayDraft('IT', null, store)).toMatchObject({ savedAt: 7, rows: [{ sku: 'B' }, { sku: 'STRANGER' }] })
    forgetOld(draft, null, store)
    expect(names(store)).toEqual([])
  })
})
