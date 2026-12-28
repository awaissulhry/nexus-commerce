/** "Copy to other markets" and two accounts of one channel. The sheets are stand-ins for each account; every name is invented. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const shop = vi.hoisted(() => ({
  /** What each account's sheet says: `EBAY:IT:second` → material. */
  material: {} as Record<string, string>,
  saved: [] as Array<{ account: string; market: string; value: unknown }>,
  listings: [] as Array<{ channel: string; market: string; accountId: string | null; status: string }>,
}))
vi.mock('../../db.js', () => { const db = {
  $transaction: async (work: (tx: unknown) => unknown) => work(db),
  channelListing: { findMany: async () => [] },
  marketplace: { findMany: async () => [
    { channel: 'EBAY', code: 'IT', name: 'eBay Italy', currency: 'EUR', languages: ['it'], language: 'it', isParticipating: false },
    { channel: 'EBAY', code: 'DE', name: 'eBay Germany', currency: 'EUR', languages: ['de'], language: 'de', isParticipating: false },
  ] },
  channelConnection: { findMany: async () => [
    { id: 'first', channelType: 'EBAY', isPrimary: true, displayName: 'test_shop_one' },
    { id: 'second', channelType: 'EBAY', isPrimary: false, displayName: 'test_shop_two' },
  ] },
  auditLog: { create: async () => ({ id: 'line' }) },
}; return { default: db } })
vi.mock('../content/content-ai.js', async (original) => ({ ...(await original<object>()), contentAiProblem: async () => null }))
vi.mock('./units.js', () => ({ readUnits: async () => [{ kind: 'loose', id: 'p', name: 'Jacket', sizes: [], listings: shop.listings }] }))
vi.mock('../pim/draft-listing.service.js', () => ({ ensureDraftListingsInTransaction: async () => [{ id: 'l', productId: 'p', version: 1, created: false }] }))
vi.mock('../pim/studio-sheet.service.js', () => ({ getStudioSheet: async ({ channel, market, accountId }: { channel: string; market: string; accountId: string }) => ({
  columns: [{ key: 'material', label: 'Material', group: 'Product Details' }],
  rows: [{ id: 'p', parentId: null, values: { material: { value: shop.material[`${channel}:${market}:${accountId}`] ?? null, pinned: true, writeField: 'attr_material', writeTarget: 'channelListing' } } }],
}) }))
vi.mock('./save-edits.js', () => ({ saveEdits: async ({ changes, marketplaceContexts: [at] }: { changes: Array<{ value: unknown }>; marketplaceContexts: Array<{ accountId: string; marketplace: string }> }) => { for (const c of changes) shop.saved.push({ account: at.accountId, market: at.marketplace, value: c.value }); return {} } }))
vi.mock('./readiness-once.js', () => ({ rebuildOnce: async (_id: string, _at: unknown, work: () => Promise<unknown>) => work() }))
vi.mock('./texts-read.js', () => ({ forgetTexts: () => undefined }))
import { copyDo, copyPlan } from './copy-markets.js'
import { readSpots } from './places.js'

const who = { id: 'person-1', name: 'Test person' } as never
beforeEach(() => { shop.saved.length = 0; shop.listings = []; shop.material = { 'EBAY:IT:first': 'Tessuto', 'EBAY:IT:second': 'Nylon' } })

describe('Copy to other markets, two accounts of one channel', () => {
  it('🔴 copies the facts of the account the person stands on, and names it', async () => {
    const plan = await copyPlan('p', { from: 'EBAY:IT', account: 'second', to: ['EBAY:DE'], facts: ['material'], onlyEmpty: false })
    expect(plan.from).toMatchObject({ name: 'eBay Italy', account: 'test_shop_two' })
    expect(plan.items.map((i) => i.from)).toEqual(['Nylon'])
  })
  it('without an account it is the first one, as before', async () => {
    const plan = await copyPlan('p', { from: 'EBAY:IT', to: ['EBAY:DE'], facts: ['material'], onlyEmpty: false })
    expect([plan.from.account, plan.items[0].from]).toEqual(['test_shop_one', 'Tessuto'])
  })
  it('🔴 every place says its account; another account is a place only where the person stands on it or the product is on sale', async () => {
    const places = async (account: string) => (await copyPlan('p', { from: 'EBAY:IT', account, to: [], onlyEmpty: true })).places.map((p) => [p.spot, p.account, p.listed])
    expect(await places('second')).toEqual([['EBAY:IT', 'test_shop_one', false], ['EBAY:DE', 'test_shop_one', false], ['EBAY:DE@second', 'test_shop_two', false]])
    expect((await places('first')).map(([spot]) => spot)).toEqual(['EBAY:DE'])
    shop.listings = [{ channel: 'EBAY', market: 'IT', accountId: 'second', status: 'ACTIVE' }]
    expect(await places('first')).toEqual([['EBAY:IT@second', 'test_shop_two', true], ['EBAY:DE', 'test_shop_one', false]])
  })
  it('🔴 saves on the account of the place, not on the first one', async () => {
    await copyDo('p', [{ spot: 'EBAY:DE@second', fact: 'material', productIds: ['p'], value: 'Nylon', was: '' }], who)
    expect(shop.saved).toEqual([{ account: 'second', market: 'DE', value: 'Nylon' }])
  })
  it('an account that is gone is said, and the first one is not taken in its place', async () => {
    await expect(copyPlan('p', { from: 'EBAY:IT', account: 'gone', to: [], onlyEmpty: true })).rejects.toThrow('This account is not connected any more.')
  })
  it('every other page still sees one place for each market', async () => {
    expect((await readSpots()).map((s) => [s.key, s.accountId])).toEqual([['EBAY:IT', 'first'], ['EBAY:DE', 'first']])
  })
})
