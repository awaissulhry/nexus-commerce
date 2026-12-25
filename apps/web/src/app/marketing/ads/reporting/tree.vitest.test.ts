/** The Explorer: every line adds up to the line over it, and what nobody tells is said. Every name and number is made up. */
import { describe, expect, it } from 'vitest'
import type { AdsManagerAdLine, AdsManagerCampaignLine, AdsManagerProductLine } from '@nexus/shared/ads-manager'
import { acosOf, foundOf, leavesOf, productsOf, restOf, treeOf, type Held } from './tree'

const c = (key: string, over: { channel?: string; market?: string | null; products?: string[]; spend?: number; sales?: number; currency?: string; portfolio?: string }): AdsManagerCampaignLine => ({
  level: 'campaigns', key, id: key, name: `Campaign ${key}`, channel: over.channel ?? 'AMAZON', market: over.market === undefined ? 'IT' : over.market, place: 'x', currency: over.currency ?? 'EUR', notRead: null, status: 'on', kind: 'sp_manual',
  portfolio: over.portfolio ? { id: over.portfolio, name: over.portfolio } : null, products: { count: over.products?.length ?? 1, first: (over.products ?? ['boot']).map((id) => ({ id, name: `The ${id}` })) },
  numbers: { spendCents: over.spend ?? 100, salesCents: over.sales ?? 400, orders: 2, clicks: 10, views: 100 },
}) as unknown as AdsManagerCampaignLine
const products = productsOf([{ id: 'boot', imageUrl: null, profit: [{ currency: 'EUR', losesOverPct: 40 }] }] as unknown as AdsManagerProductLine[])
const lines = [c('a', {}), c('b', { channel: 'EBAY', market: 'DE', spend: 60 }), c('m', { products: ['boot', 'glove'], spend: 40, sales: 0 }), c('uk', { market: 'UK', currency: 'GBP', spend: 500, products: ['glove'] })]
const tree = (open: string[] = [], inside = new Map<string, Held>(), by: 'product' | 'market' = 'product') => treeOf({ lines, by, open: new Set(open), inside, products, all: 'EUR' })

describe('the tree', () => {
  it('a campaign with several products stands in a line of its own, never under one of them', () => {
    expect(tree().map((n) => [n.name, n.sub, n.share, n.mixed])).toEqual([['The boot', '2 campaigns', 80, true], ['More than one product', '1 campaign', 20, false], ['The glove', '1 campaign', null, false]])
  })
  it('two channels have no ACoS together; two currencies are two sums', () => {
    const [boot] = tree(); expect(boot!.mixed).toBe(true)
    const uk = tree([], new Map(), 'market').find((n) => n.name === 'United Kingdom')!
    expect([uk.sum.money[0]!.currency, uk.share]).toEqual(['GBP', null])
  })
  it('what the ads earned: the part of a sale that is left, less the ads; not said when a cost is not known', () => {
    expect(tree().map((n) => n.sum.money[0]!.earned)).toEqual([2 * 160 - 160, null, null])
  })
  it('opens down to the campaign, and the open line leads to the same campaigns in the Ad Manager', () => {
    const rows = tree(['product:boot', 'product:boot/channel:AMAZON', 'product:boot/channel:AMAZON/market:IT'])
    expect(rows.slice(0, 5).map((n) => [n.level, n.kind, n.name])).toEqual([[0, 'group', 'The boot'], [1, 'group', 'Amazon'], [2, 'group', 'Italy'], [3, 'campaign', 'Campaign a'], [1, 'group', 'eBay']])
    expect(rows[2]!.filter).toEqual({ product: 'boot', chs: 'amazon', mks: 'IT' })
  })
  it('in a campaign the lines and what is not told are together the campaign', () => {
    const path = 'product:boot/channel:AMAZON/market:IT', open = ['product:boot', 'product:boot/channel:AMAZON', path, `${path}/a`]
    const leaf = { id: 's', name: 'Size S', sub: 'B-S', currency: 'EUR', numbers: { spendCents: 70, salesCents: 400, orders: 2, clicks: 7, views: 90 } as never }
    const rows = tree(open, new Map([['a', { state: 'read', leaves: [leaf], more: 0 }]])).filter((n) => n.level === 4)
    expect(rows.map((n) => [n.kind, n.name, n.sum.money[0]!.spend])).toEqual([['leaf', 'Size S', 70], ['rest', 'Not told by Amazon', 30]])
    expect(tree(open).filter((n) => n.level === 4).map((n) => n.name)).toEqual(['Reading…'])
  })
})
describe('a search', () => {
  it('finds campaigns by their own words, in a plain list, as a part of all the money', () => {
    const found = foundOf(lines, 'glove')
    expect(treeOf({ lines: found, whole: lines, by: null, open: new Set(), inside: new Map(), products, all: 'EUR' }).map((n) => [n.id, n.level, n.kind, n.share])).toEqual([['found/uk', 0, 'campaign', null], ['found/m', 0, 'campaign', 20]])
  })
})
describe('the lines in a campaign', () => {
  it('one product with two ads is one line; a line without a number is none', () => {
    const ad = (key: string, id: string, spend: number) => ({ level: 'ads', key, name: key, product: { id, name: id, imageUrl: null }, sku: `S-${id}`, currency: 'EUR', notRead: null, losesOverPct: 30, numbers: { spendCents: spend, salesCents: 0, orders: 0, clicks: 1, views: 5 } }) as unknown as AdsManagerAdLine
    expect(leavesOf([ad('1', 'red', 20), ad('2', 'red', 30), { ...ad('3', 'blue', 0), numbers: { spendCents: 0, salesCents: 0, clicks: 0 } } as AdsManagerAdLine]).map((l) => [l.name, l.numbers.spendCents, l.numbers.clicks])).toEqual([['red', 50, 2]])
  })
  it('a cent of rounding is no line', () => {
    expect(restOf(lines[0]!, [{ id: '1', name: '', sub: '', currency: 'EUR', numbers: { spendCents: 99, salesCents: 400, orders: 2, clicks: 10, views: 100 } as never }])).toBeNull()
  })
  it('no sale is no ACoS', () => { expect(acosOf({ money: [{ currency: 'EUR', spend: 5, sales: 0, earned: null }], orders: 0, clicks: 0, views: 0 })).toBeNull() })
})
