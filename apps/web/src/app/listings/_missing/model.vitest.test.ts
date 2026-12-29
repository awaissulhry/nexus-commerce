import { describe, expect, it } from 'vitest'
import { asksWords, fromTo, inJob, keptTyped, missThatFit, missWords, rulesOf, shown, studioAt, type GapRow, type MissId, type ReadyCheck } from './model'

const row = (id: string, ...miss: MissId[]): GapRow => ({ id, name: `Product ${id}`, sku: `T-${id}`, colours: 'Blue', photo: null, sizes: 3, productIds: [id], sold: 0, soldAt: null, note: null, priceCents: 100, keepCents: null, here: 1, amazon: 0, miss: miss.map((m) => ({ id: m, label: m })), also: [] })
const check = (ok: boolean): ReadyCheck => ({ id: 'text', label: 'Text', ok, words: '' })

describe('Not listed yet', () => {
  it('🔴 every product stands on exactly one card', () => {
    const rows = [row('a'), row('b', 'text'), row('c', 'category'), row('d', 'stock'), row('e', 'text', 'category'), row('f', 'code'), row('g', 'photo', 'stock')]
    const jobs = ['ready', 'text', 'category', 'more', 'stock'] as const
    expect(rows.map((r) => jobs.filter((j) => inJob(r, j)).join())).toEqual(['ready', 'text', 'category', 'stock', 'more', 'more', 'more'])
    expect(shown(rows, 'more', 't-f').map((r) => r.id)).toEqual(['f'])
  })
  it('a text that nobody read is asked, not called missing; the rules are downloaded in Field mapping', () => {
    expect([missWords({ id: 'review', label: 'Read the German text' }, 'Fern'), missWords({ id: 'asked', label: 'Condition' }, 'Fern')]).toEqual(['Read the German text: Fern', 'Condition is missing for Fern'])
    expect(rulesOf({ channel: 'EBAY', market: 'DE' })).toBe('/channels/mapping?channel=EBAY&market=DE')
    expect(inJob(row('h', 'review'), 'more')).toBe(true)
    expect([fromTo([2, 6, 3]), fromTo([2, 2]), fromTo([1])]).toEqual(['2 to 6 things', '2 things', '1 thing'])
    // 🔴 No chip runs out of its column: three short ones stand, of long ones the first, and there is always one.
    const fits = (...labels: string[]) => missThatFit(labels.map((label) => ({ id: 'fact', label })))
    expect([fits('Photo', 'Price', 'Size'), fits('Category', 'Photo', '12 bar codes', 'Size'), fits('Water resistance level', 'Fabric type', 'Size'), fits('A name of a fact that is much too long for the column')]).toEqual([3, 2, 1, 1])
  })
  it('says what a place asks, and opens the studio on that place', () => {
    expect([asksWords('eBay', [check(true), check(false)]), asksWords('eBay', [check(true)]), asksWords('eBay', [check(true), check(false), check(false)])]).toEqual(['eBay asks for 2 things: 1 is there, 1 is missing.', 'eBay asks for 1 things: all are there.', 'eBay asks for 3 things: 1 is there, 2 are missing.'])
    expect(studioAt('p1', { channel: 'EBAY', market: 'DE', accountId: 'acc' })).toBe('/products/p1/edit/studio?tab=sheet&scope=EBAY&market=DE&account=acc')
  })
  it('🔴 after the AI put facts in, what the person typed stays, and what stands there now wins over an empty box', () => {
    const fact = (field: string, value: string) => ({ field, label: field, options: null, value, from: null })
    expect(keptTyped([fact('a', ''), fact('b', 'Pelle'), fact('c', 'x')], { a: 'mine', b: '  ', gone: 'y' })).toEqual({ a: 'mine', b: 'Pelle', c: 'x' })
  })
})
