import { describe, expect, it } from 'vitest'
import { copiedWords, inParts, selectionWords, serverWords, statusSentence, statusUndo, tagUndo, tagsSentence } from './quickChangeModel'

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
  it('🔴 a copy: what it is, and that a size alone stands without a family now', () => {
    expect(copiedWords('A-S', [{ sku: 'A-S-COPY-1' }], 1)).toBe('Copied A-S. The copy is a draft without a family: A-S-COPY-1.')
    expect(copiedWords('A', [{ sku: 'A-COPY-1' }], 0)).toBe('Copied A. The copy is a draft: A-COPY-1.')
    expect(copiedWords('A with 2 variations', [{ sku: 'A-COPY-1' }, { sku: 'x' }, { sku: 'y' }], 0)).toBe('Copied A with 2 variations. The 3 copies are drafts: A-COPY-1 is the first.')
    expect(copiedWords('2 products', [{ sku: 'x' }, { sku: 'y' }], 2)).toBe('Copied 2 products. The 2 copies are drafts without a family.')
    expect(copiedWords('2 products', [{ sku: 'A-COPY-1' }, { sku: 'x' }], 1)).toBe('Copied 2 products. The 2 copies are drafts: A-COPY-1 is the first. 1 of them is a size without a family.')
  })
  it('🔴 the words of a database never reach a person; a reason that Nexus gives does', () => {
    const raw = 'Transaction API error: Unable to start a transaction in the given time.'
    expect(serverWords(500, raw)).toBe('Nexus could not do that now. Look whether something has changed, then try again.')
    expect(serverWords(null, undefined)).toContain('Nexus did not answer')
    expect(serverWords(400, 'That is 201 products with all sizes. Nexus copies up to 200 at once: take fewer.')).toContain('201 products')
    expect(serverWords(403, undefined)).toBe('You do not have permission for this.')
  })
  it('a status that was there already changes nothing, and says so', () => {
    expect(statusSentence('A', false, 'DRAFT', 13)).toBe('A is Draft now')
    expect(statusSentence('2 products', true, 'ACTIVE', 0)).toBe('Nothing changed: 2 products are Active already')
  })
})

describe('more products than one request takes', () => {
  const ids = Array.from({ length: 450 }, (_, i) => `p${i}`)
  it('go in parts and count as one change', async () => {
    const sent: number[] = []
    const answer = await inParts(ids, async (part) => { sent.push(part.length); return { ok: true, updated: part.length, changes: part.map((id) => ({ id, from: 'DRAFT' })) } as { ok: boolean; updated: number; changes: unknown[]; errors?: [] } })
    expect(sent).toEqual([200, 200, 50])
    expect(answer).toMatchObject({ ok: true, updated: 450 })
    expect(answer.changes).toHaveLength(450)
  })
  it('🔴 families are counted with their sizes: 1,000 in one request, or the server takes none of them', async () => {
    const parts: string[][] = []
    await inParts(['a', 'b', 'c', 'd'], async (ids) => { parts.push(ids); return {} }, (id) => ({ a: 400, b: 600, c: 1, d: 2_000 })[id]!)
    expect(parts).toEqual([['a', 'b'], ['c'], ['d']])
  })
  it('a part that fails stops there: what was done stands, the rest is named', async () => {
    let n = 0
    const answer = await inParts(ids, async (part): Promise<{ changed: number; errors?: Array<{ id: string; error: string }> }> => { n += 1; if (n === 2) throw new Error('No answer'); return { changed: part.length } })
    expect(n).toBe(2)
    expect(answer.changed).toBe(200)
    expect(answer.errors).toHaveLength(250)
    expect(answer.errors![0]).toEqual({ id: 'p200', error: 'No answer' })
  })
  it('nothing was done when the first part fails', async () => {
    await expect(inParts(ids, async (): Promise<{ errors?: [] }> => { throw new Error('No answer') })).rejects.toThrow('No answer')
  })
})

it('the tag window says what really changed', () => {
  expect(tagsSentence({ add: [{ productId: 'a', tagId: 't1' }, { productId: 'b', tagId: 't1' }], remove: [{ productId: 'a', tagId: 't2' }] })).toBe('1 tag on, 1 tag off · 2 products and variations')
  expect(tagsSentence({ add: [{ productId: 'a', tagId: 't1' }], remove: [] })).toBe('1 tag on · 1 product')
  expect(tagsSentence({ add: [], remove: [] })).toBe('Nothing changed: the tags are there already')
})
