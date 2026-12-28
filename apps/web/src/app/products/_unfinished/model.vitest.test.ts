import { describe, expect, it } from 'vitest'
import { codeProblem, deletedWords, deletes, inJob, kindWord, onSaleAsk, shownRows, without, type FactId, type UnfinishedPage, type UnfinishedRow } from './model'

const row = (id: string, miss: FactId[], more: Partial<UnfinishedRow> = {}): UnfinishedRow => ({ id, kind: 'family', name: `Product ${id}`, sku: `T-${id}`, photo: null, colours: ['Blue'], sizes: 2, ids: [id], drafts: [id], miss, percent: 0, noCode: [], noPrice: 0, live: [], madeAt: '', madeBy: null, madeByMe: false, brand: null, type: null, costCents: null, suggest: {}, wizard: null, ...more })
const page = (rows: UnfinishedRow[], started: UnfinishedRow[] = []): UnfinishedPage => ({ rows, started, brand: null, brands: [], types: [], currency: 'EUR', keep: null, at: '' })
const ids = (rows: UnfinishedRow[]) => rows.map((r) => r.id).join('')

describe('Not finished', () => {
  it('🔴 every row stands on exactly one card, so the five numbers add up to the list', () => {
    const rows = [row('a', []), row('b', ['text']), row('c', ['code']), row('d', ['photo']), row('e', ['text', 'price']), row('f', ['brand'])]
    const jobs = ['ready', 'text', 'code', 'photo', 'more'] as const
    expect(rows.map((r) => jobs.filter((j) => inJob(r, j)).length)).toEqual([1, 1, 1, 1, 1, 1])
    expect(jobs.map((j) => ids(rows.filter((r) => inJob(r, j))))).toEqual(['a', 'b', 'c', 'd', 'ef'])
  })
  it('started listings of active products show only when a person asks for them', () => {
    const wizard = { id: 'w', step: 3, at: '' }, p = page([row('a', ['text']), row('b', [], { wizard })], [row('z', [], { wizard })])
    expect([ids(shownRows(p, { job: null, chip: null, q: '' })), ids(shownRows(p, { job: null, chip: 'started', q: '' })), ids(shownRows(p, { job: null, chip: null, q: 't-a' }))]).toEqual(['ab', 'bz', 'a'])
  })
  it('a saved fact leaves the row at once', () => { expect(without(row('a', ['text', 'code']), 'code')).toMatchObject({ miss: ['text'], percent: 86 }) })
  it('🔴 a bar code is counted: a wrong last number is said before anything is saved', () => {
    expect([codeProblem(''), codeProblem('4006381 333931'), codeProblem('4006381333932'), codeProblem('40063')]).toEqual([null, null, 'The last number does not fit. Look at the code again.', '5 numbers. A bar code has 13 (or 8, 12, 14).'])
    expect([codeProblem('96385074'), codeProblem('036000291452')]).toEqual([null, null])
  })
  it('🔴 Delete never takes a finished size that shares its name with a draft; a family goes by its main product', () => {
    const loose = row('m', [], { kind: 'loose', ids: ['m', 'l'], drafts: ['l'] }), family = row('f', [], { ids: ['f', 'f1', 'f2'], drafts: ['f', 'f1'] })
    expect([deletes(loose), deletes(family)]).toEqual([['l'], ['f']])
    expect(deletedWords([loose])).toBe('1 size of Product m in “Deleted”. 1 finished size stays.')
    expect(deletedWords([family])).toBe('Product f is in “Deleted”.')
    expect(deletedWords([loose, family])).toBe('2 products in “Deleted”. 1 finished size stays.')
  })
  it('Delete for many names the products that are on sale, and can leave them out', () => {
    const live = [{ channel: 'AMAZON', market: 'IT' }, { channel: 'SHOPIFY', market: 'GLOBAL' }], asked = onSaleAsk([row('a', []), row('b', [], { live }), row('c', [])])
    expect(asked.lines).toEqual([{ id: 'b', name: 'Product b', why: 'On sale on Amazon IT, Shopify' }])
    expect([ids(asked.rest), asked.note.startsWith('One is on sale.'), ids(onSaleAsk([row('b', [], { live })]).rest)]).toEqual(['ac', true, ''])
  })
  it('says a kind in words', () => { expect(kindWord('PROTECTIVE_GEAR')).toBe('Protective gear') })
})
