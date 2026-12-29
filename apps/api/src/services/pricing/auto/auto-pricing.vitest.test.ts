/**
 * Auto-pricing only suggests: a look writes suggestions with their reason, a person uses one or says no, "Stop all" stops
 * at once, and no rule goes under a floor or over a ceiling. Real PostgreSQL in-process (PGlite), the real price door and
 * the real switch. Every id is invented.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: state.db.client, prisma: state.db.client }
})
vi.mock('../../outbound-enqueue.js', async (importOriginal) => ({ ...await importOriginal<any>(), fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn(async () => null) }))
vi.mock('../../product-event.service.js', () => ({ productEventService: { emit: vi.fn(async () => undefined), emitMany: vi.fn(), emitManyTx: vi.fn() } }))

import prisma from '../../../db.js'
import { runRepricingEvaluatorOnce } from '../../../jobs/repricing-evaluator.job.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'
import { forgetPrices, priceTable } from '../prices/prices-read.js'
import { undoPrices } from '../prices/price-change.js'
import { priceBook } from '../prices/price-book.js'
import { createPricingRule, listPricingRules, refuseEmptyProducts, updatePricingRule } from '../pricing-rule.service.js'
import { autoPage, wouldWish } from './auto-read.js'
import { lookForPrices } from './auto-run.js'
import { changeRule, draftRule, makeRule, noUndone, orderRules, putRuleBack, removeRule, sayNo, setAuto, useSuggestions } from './auto-write.js'
import { copyOldRules } from './old-rules.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const NOW = new Date()
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000)
const accounts: Record<string, string> = {}

beforeAll(() => scoped(async () => {
  for (const [channel, code, currency] of [['AMAZON', 'IT', 'EUR'], ['EBAY', 'IT', 'EUR'], ['EBAY', 'UK', 'GBP']]) await prisma.marketplace.create({ data: { channel, code, name: code, currency, vatRate: 22, region: 'EU', language: 'it', languages: ['it'] } })
  for (const channel of ['AMAZON', 'EBAY']) accounts[channel] = (await prisma.channelConnection.create({ data: { channelType: channel, accountLabel: channel, isActive: true, isPrimary: true } })).id
}), 180_000)
beforeEach(() => scoped(async () => {
  await prisma.repricingRule.deleteMany({}); await prisma.pricingRule.deleteMany({}); await prisma.automationSwitch.deleteMany({}); await prisma.outboundSyncQueue.deleteMany({}); await prisma.buyBoxHistory.deleteMany({}); await prisma.product.deleteMany({}); forgetPrices()
}))
afterEach(() => vi.unstubAllEnvs())
afterAll(async () => { await state.db?.close() }, 60_000)

const product = (id: string, over: Record<string, unknown> = {}) => prisma.product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: 100, costPrice: 20, status: 'ACTIVE', ...over } as never })
const listing = async (productId: string, channel = 'AMAZON', over: Record<string, unknown> = {}) => (await prisma.channelListing.create({ data: { productId, channel, marketplace: 'IT', region: 'IT', channelMarket: `${channel}_IT`, channelConnectionId: accounts[channel], listingStatus: 'ACTIVE', isPublished: true, externalListingId: `X-${productId}`, price: 100, followMasterPrice: true, ...over } as never })).id
const box = (productId: string, ours: boolean, buyBoxPrice: number, lowestCompetitorPrice: number | null = buyBoxPrice, observedAt = ago(10)) => prisma.buyBoxHistory.create({ data: { productId, channel: 'AMAZON', marketplace: 'IT', isOurOffer: ours, buyBoxPrice, lowestCompetitorPrice, observedAt } })
const waiting = async () => (await prisma.repricingDecision.findMany({ where: { state: 'WAITS' }, orderBy: { createdAt: 'asc' } })).map((d) => ({ id: d.id, to: Number(d.newPrice), why: d.reason, on: d.waitsFor }))
const price = async (id: string) => Number((await prisma.channelListing.findUniqueOrThrow({ where: { id } })).price)

describe('a look', () => {
  it('🔴 writes a suggestion with its reason and changes no price, also with NEXUS_REPRICER_LIVE=1', () => scoped(async () => {
    vi.stubEnv('NEXUS_REPRICER_LIVE', '1')
    await product('ap-a'); const l = await listing('ap-a'); await box('ap-a', false, 95)
    await makeRule({ kind: 'win_buy_box' }, 'user-1')
    expect(await runRepricingEvaluatorOnce()).toMatchObject({ mode: 'SUGGESTS', rules: 1, made: 1 })
    expect(await waiting()).toEqual([expect.objectContaining({ to: 94.99, why: 'Another seller asks €95.00', on: l })])
    expect(await price(l)).toBe(100)
    expect(await prisma.outboundSyncQueue.count()).toBe(0)
    // Again: the same one is not written twice. Two at once: still one.
    expect(await lookForPrices()).toMatchObject({ made: 0, same: 1 })
    await Promise.all([lookForPrices(), lookForPrices()])
    expect(await waiting()).toHaveLength(1)
  }))
  it('🔴 never under a floor, typed or worked out; never over the ceiling; not in a sale; not in other money', () => scoped(async () => {
    await product('ap-floor', { minPrice: 96 }); await listing('ap-floor'); await box('ap-floor', false, 95)
    await product('ap-costs', { costPrice: 60 }); await listing('ap-costs'); await box('ap-costs', false, 80)
    // A floor was typed that is lower than the costs: the worked-out one still counts for a rule.
    await product('ap-low-floor', { costPrice: 60, minPrice: 30 }); await listing('ap-low-floor'); await box('ap-low-floor', false, 65)
    await product('ap-ours', { maxPrice: 100.5 }); await listing('ap-ours'); await box('ap-ours', true, 100, null)
    await makeRule({ kind: 'win_buy_box' }, null)
    await makeRule({ kind: 'step_up', params: { amountCents: 200 } }, null)
    await lookForPrices()
    expect(await waiting()).toEqual([expect.objectContaining({ to: 100.5, why: 'The Buy Box is ours' })])
  }))
  it('🔴 the reason goes away: the suggestion goes too; another price of the seller: it changes', () => scoped(async () => {
    await product('ap-gone'); await listing('ap-gone'); await box('ap-gone', false, 95, 95, ago(60))
    await makeRule({ kind: 'win_buy_box' }, null)
    await lookForPrices()
    await box('ap-gone', false, 93, 93, ago(30)); await lookForPrices()
    expect((await waiting()).map((w) => w.to)).toEqual([92.99])
    await box('ap-gone', true, 100, null, ago(5)); await lookForPrices()
    expect(await waiting()).toEqual([])
    expect((await prisma.repricingDecision.findFirstOrThrow()).state).toBe('GONE')
  }))
  it('two rules want one price: the first of the list wins, and the order can be changed', () => scoped(async () => {
    await product('ap-two'); await listing('ap-two'); await box('ap-two', false, 95)
    const a = await makeRule({ kind: 'win_buy_box' }, null)
    const b = await makeRule({ kind: 'beat_lowest', params: { percent: 10 } }, null)
    await lookForPrices(); expect((await waiting())[0].to).toBe(94.99)
    await orderRules([b.id, a.id], null)
    await lookForPrices(); expect((await waiting()).map((w) => w.to)).toEqual([85.5])
  }))
  it('🔴 "only for these products": one colour, one size or all colours of a product, as the window sends it', () => scoped(async () => {
    await product('ap-family', { isParent: true, name: 'Jacket' })
    for (const [colour, size] of [['Black', 'M'], ['Black', 'L'], ['White', 'M']]) {
      const id = `ap-${colour}-${size}`.toLowerCase()
      await product(id, { parentId: 'ap-family', name: 'Jacket', variantAttributes: { Color: colour, Size: size } }); await listing(id); await box(id, false, 95)
    }
    const black = (await priceTable()).rows.find((r) => r.colour === 'Black')!
    expect(black.sizes).toHaveLength(2)
    const looked = async (...productIds: string[]) => {
      const { id } = await makeRule({ kind: 'win_buy_box', productIds }, null)
      const { made } = await lookForPrices()
      const { prices, forWhat } = (await autoPage(true)).rules.find((r) => r.id === id)!
      await prisma.repricingDecision.deleteMany({}); await prisma.repricingRule.deleteMany({})
      return [prices, made, forWhat]
    }
    expect(await looked(black.key)).toEqual([2, 2, 'Jacket · Black'])
    expect(await looked('ap-white-m')).toEqual([1, 1, 'Jacket'])
    expect(await looked('ap-family')).toEqual([3, 3, 'Jacket'])
    // A product that is not there any more never turns into "All products".
    expect(await looked('ap-gone')).toEqual([0, 0, 'Products that are gone'])
  }))
  it('stock: too much goes down once a week; too little before new goods goes up', () => scoped(async () => {
    const wh = await prisma.stockLocation.create({ data: { code: 'WH', name: 'WH', type: 'WAREHOUSE', isActive: true } as never })
    for (const [id, quantity] of [['ap-much', 50], ['ap-none', 0]] as const) { await product(id); await listing(id, 'EBAY'); await prisma.stockLevel.create({ data: { productId: id, locationId: wh.id, quantity, available: quantity } as never }) }
    await makeRule({ kind: 'slow_stock', params: { days: 90, percent: 10, everyDays: 7 } }, null)
    await lookForPrices()
    expect(await waiting()).toEqual([expect.objectContaining({ to: 89.9, why: '50 pieces, none sold in 30 days' })])
    await useSuggestions([(await waiting())[0].id], { by: 'user-1' })
    expect(await lookForPrices()).toMatchObject({ made: 0 })
    expect(await lookForPrices(new Date(NOW.getTime() + 8 * 86_400_000))).toMatchObject({ made: 1 })
  }))
  it('never cheaper than Amazon: other channels, same money', () => scoped(async () => {
    await product('ap-cheap'); await listing('ap-cheap'); const e = await listing('ap-cheap', 'EBAY', { price: 90, followMasterPrice: false, priceOverride: 90 })
    await listing('ap-cheap', 'EBAY', { marketplace: 'UK', channelMarket: 'EBAY_UK', price: 50, followMasterPrice: false, priceOverride: 50, externalListingId: 'X-UK' })
    await makeRule({ kind: 'not_cheaper' }, null)
    await lookForPrices()
    expect(await waiting()).toEqual([expect.objectContaining({ to: 100, on: e, why: 'Amazon asks €100.00' })])
  }))
  it('🔴 "Match Amazon" on a listing is a rule in the list now: it suggests', () => scoped(async () => {
    await product('ap-match'); const l = await listing('ap-match', 'AMAZON', { pricingRule: 'MATCH_AMAZON' }); await box('ap-match', false, 97, 92)
    await lookForPrices()
    expect(await waiting()).toEqual([expect.objectContaining({ to: 91.99, on: l })])
    expect((await autoPage(true)).rules).toEqual([expect.objectContaining({ kind: 'match_amazon', on: true, prices: 1, waits: 1 })])
  }))
  it('🔴 a rule of before (one product, no market) looks at every market of its channel, not at one of them', () => scoped(async () => {
    await product('ap-old'); await listing('ap-old', 'EBAY'); await listing('ap-old', 'EBAY', { marketplace: 'UK', channelMarket: 'EBAY_UK', externalListingId: 'X-2', followMasterPrice: false, priceOverride: 100 }); await listing('ap-old'); await box('ap-old', false, 90, 88)
    await prisma.repricingRule.create({ data: { productId: 'ap-old', channel: 'AMAZON', strategy: 'beat_lowest_by_amount', beatAmount: 1, minPrice: 50, maxPrice: 120 } })
    await lookForPrices()
    expect(await waiting()).toEqual([expect.objectContaining({ to: 87 })])
    expect((await autoPage(true)).rules[0]).toMatchObject({ kind: null, words: '€1.00 under the cheapest seller, from €50.00 to €120.00', forWhat: 'ap-old' })
  }))
})

describe('the answer of a person', () => {
  const one = async (id: string, seller = 95) => { await product(id); const l = await listing(id); await box(id, false, seller, seller, ago(30)); await makeRule({ kind: 'win_buy_box' }, null); await lookForPrices(); return l }
  it('🔴 "Use this price": it goes out like a typed price, once, and Undo takes it back; the same is not asked again', () => scoped(async () => {
    const l = await one('ap-use')
    const [w] = await waiting()
    const used = await useSuggestions([w.id], { by: 'user-1' })
    expect(used).toMatchObject({ saved: 1, changeId: expect.any(String), gone: 0 })
    expect(await price(l)).toBe(94.99)
    expect(await useSuggestions([w.id], { by: 'user-1' })).toMatchObject({ saved: 0, gone: 1 })
    expect(await prisma.outboundSyncQueue.count({ where: { channelListingId: l, syncStatus: 'PENDING' } })).toBe(1)
    await box('ap-use', true, 94.99, 95, ago(0)); forgetPrices()
    const page = await autoPage(true)
    expect(page.waiting).toEqual([])
    expect(page.done).toEqual([expect.objectContaining({ oldCents: 10000, newCents: 9499, changeId: used.changeId, canUndo: true })])
    expect(await undoPrices(used.changeId!, 'user-1', new Date(), [l])).toMatchObject({ back: 1 })
    expect(await price(l)).toBe(100)
    await prisma.buyBoxHistory.deleteMany({ where: { isOurOffer: true } })
    expect(await lookForPrices()).toMatchObject({ made: 0 })
    expect((await autoPage(true)).done[0]).toMatchObject({ outcome: 'TAKEN_BACK', canUndo: false })
  }))
  it('🔴 "No" is not asked again; its Undo lets it wait again', () => scoped(async () => {
    await one('ap-no')
    const [w] = await waiting()
    expect(await sayNo([w.id], 'user-1')).toEqual({ count: 1 })
    expect(await lookForPrices()).toMatchObject({ made: 0 })
    expect(await noUndone([w.id])).toEqual({ count: 1 })
    expect(await waiting()).toHaveLength(1)
  }))
  it('🔴 somebody typed another price meanwhile: the suggestion changes nothing and goes away', () => scoped(async () => {
    const l = await one('ap-late')
    await prisma.channelListing.update({ where: { id: l }, data: { price: 120, priceOverride: 120, followMasterPrice: false } })
    expect(await useSuggestions([(await waiting())[0].id], { by: 'user-1' })).toMatchObject({ saved: 0, refused: [{ no: 'CHANGED' }], gone: 1 })
    expect(await price(l)).toBe(120)
    expect(await waiting()).toEqual([])
  }))
  it('🔴 "Stop all" works at once; "Start again" puts the switch back where it was', () => scoped(async () => {
    await one('ap-stop')
    expect(await setAuto('OFF', 'user-1')).toEqual({ state: 'OFF', gone: 1 })
    expect(await lookForPrices()).toMatchObject({ mode: 'OFF', made: 0 })
    expect((await autoPage(true)).state).toBe('OFF')
    await setAuto('SUGGESTS', 'user-1')
    expect(await prisma.automationSwitch.count()).toBe(0)
    expect(await lookForPrices()).toMatchObject({ mode: 'SUGGESTS', made: 1 })
  }))
})

describe('the rules', () => {
  it('a rule that is off, changed or taken away takes its suggestions with it; Undo brings the rule back', () => scoped(async () => {
    await product('ap-r'); await listing('ap-r'); await box('ap-r', false, 95)
    const { id } = await makeRule({ kind: 'win_buy_box', markets: ['AMAZON:IT'] }, null)
    await lookForPrices(); expect(await waiting()).toHaveLength(1)
    await changeRule(id, { on: false }, null); expect(await waiting()).toHaveLength(0)
    await changeRule(id, { on: true }, null); await lookForPrices(); expect(await waiting()).toHaveLength(1)
    await removeRule(id, null); expect(await waiting()).toHaveLength(0)
    expect((await autoPage(true)).rules).toEqual([])
    await putRuleBack(id, null)
    expect((await autoPage(true)).rules).toEqual([expect.objectContaining({ id, on: true, whereNames: ['Amazon Italy'], forWhat: 'All products', prices: 1 })])
  }))
  it('🔴 "only for these products" with an empty list is refused; all products only when it is said', () => scoped(async () => {
    await product('ap-only'); await product('ap-other')
    const { id } = await makeRule({ kind: 'win_buy_box', productIds: ['ap-only'] }, null)
    const kept = async () => (await prisma.repricingRule.findUniqueOrThrow({ where: { id } })).productIds
    // A window that lost its list, and one that sends no real ids: the rule stays as it was.
    for (const productIds of [[], [''], [null]] as string[][]) await expect(changeRule(id, { kind: 'win_buy_box', productIds }, null)).rejects.toThrow('This rule names no product')
    await expect(makeRule({ kind: 'win_buy_box', productIds: [] }, null)).rejects.toThrow('This rule names no product')
    expect(() => draftRule({ kind: 'win_buy_box', productIds: [] })).toThrow('This rule names no product')
    // Both at once is no answer, and a list that is too long is not cut in silence.
    await expect(changeRule(id, { allProducts: true, productIds: ['ap-other'] }, null)).rejects.toThrow('all products or for some')
    await expect(changeRule(id, { productIds: Array.from({ length: 2001 }, (_, i) => `ap-${i}`) }, null)).rejects.toThrow('2,000')
    expect(await kept()).toEqual(['ap-only'])
    await changeRule(id, { name: 'Boots' }, null); expect(await kept()).toEqual(['ap-only'])
    await changeRule(id, { allProducts: true, productIds: [] }, null); expect(await kept()).toEqual([])
    await changeRule(id, { productIds: ['ap-only', 'ap-gone'] }, null); expect(await kept()).toEqual(['ap-only', 'ap-gone'])
    expect(draftRule({ kind: 'win_buy_box', allProducts: true, productIds: [] }).productIds).toEqual([])
  }))
  it('🔴 a window that is older than the last change of the rule does not write over it', () => scoped(async () => {
    const { id } = await makeRule({ kind: 'slow_stock', params: { days: 90, percent: 2, everyDays: 7 }, name: 'Slow' }, null)
    const row = async () => (await autoPage(true)).rules.find((r) => r.id === id)!
    const { seen } = await row()
    // The place in the list and the switch are not in the window: they do not make it old.
    await makeRule({ kind: 'win_buy_box' }, null); await orderRules([...(await autoPage(true)).rules.map((r) => r.id)].reverse(), null); await changeRule(id, { on: false }, null)
    expect((await row()).seen).toBe(seen)
    const first = await changeRule(id, { params: { days: 90, percent: 5, everyDays: 7 } }, null, new Date(), seen)
    expect(first.seen).toBe((await row()).seen)
    // The second window was opened before that.
    await expect(changeRule(id, { params: { days: 30, percent: 2, everyDays: 7 } }, null, new Date(), seen)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('after you opened it') })
    expect((await row()).params).toMatchObject({ days: 90, percent: 5 })
    // Its Undo counts for what it wrote, and a page from before that says nothing saves as it did.
    await changeRule(id, { params: { days: 90, percent: 2, everyDays: 7 } }, null, new Date(), first.seen); expect((await row()).seen).toBe(seen)
    await changeRule(id, { params: { days: 60, percent: 2, everyDays: 7 } }, null); expect((await row()).params).toMatchObject({ days: 60 })
    // The mark is worked out from the numbers: who may not see them gets none.
    const cost = await makeRule({ kind: 'cost_plus', params: { percent: 100 } }, null)
    expect((await autoPage(false)).rules.find((r) => r.id === cost.id)).not.toHaveProperty('seen')
  }))
  it('🔴 a rule that works with the cost: without the right to see money no number of it, not in the rule, not in the reason', () => scoped(async () => {
    await product('ap-cost', { costPrice: 71.37 }); await listing('ap-cost')
    await makeRule({ kind: 'cost_plus', params: { percent: 80 } }, null)
    await lookForPrices()
    expect(await waiting()).toEqual([expect.objectContaining({ why: 'The cost is €71.37' })])
    const seen = await autoPage(true), plain = await autoPage(false)
    expect(seen.rules[0]).toMatchObject({ params: { percent: 80 } })
    expect(seen.waiting[0].reason).toBe('The cost is €71.37')
    expect(plain.rules[0]).toMatchObject({ words: 'The cost and a share on top', params: {}, costHidden: true })
    expect(plain.waiting[0]).toMatchObject({ reason: 'The cost and the share of the rule', newCents: seen.waiting[0].newCents })
    expect(JSON.stringify(plain)).not.toMatch(/71[.,]37|7137|\b80\b/)
    expect(plain.kinds.filter((k) => k.held).map((k) => k.kind)).toEqual(['keep_margin', 'cost_plus'])
    expect(seen.kinds.some((k) => k.held)).toBe(false)
  }))
  it('look first: how many prices, and what it would say; a rule on the wrong channel is refused', () => scoped(async () => {
    await product('ap-look'); await listing('ap-look'); await box('ap-look', false, 95); await priceBook(new Date(), true)
    expect(await wouldWish(draftRule({ kind: 'beat_lowest', params: { percent: 1 } }))).toMatchObject({ prices: 1, wishes: [{ newCents: 9405 }] })
    expect(() => draftRule({ kind: 'win_buy_box', markets: ['EBAY:IT'] })).toThrow('works on Amazon only')
    expect(await prisma.repricingDecision.count()).toBe(0)
  }))
  it('🔴 the old rules are copied once, OFF, with every setting; the old words still work', () => scoped(async () => {
    await product('ap-copy')
    const old = await prisma.pricingRule.create({ data: { name: 'Cheap', type: 'PERCENTAGE_BELOW', priority: 3, minMarginPercent: 12, parameters: { percentageBelow: 4 }, products: { create: [{ productId: 'ap-copy' }] } } })
    expect(await copyOldRules()).toEqual({ found: 1, copied: 1 })
    expect(await copyOldRules()).toEqual({ found: 0, copied: 0 })
    expect(await prisma.repricingRule.findUniqueOrThrow({ where: { id: old.id } })).toMatchObject({ enabled: false, strategy: 'beat_lowest', productIds: ['ap-copy'], place: 3, params: { percent: 4, leaveAtLeast: 12 } })
    expect(await listPricingRules()).toEqual([expect.objectContaining({ id: old.id, name: 'Cheap', type: 'PERCENTAGE_BELOW', minMarginPercent: '12', parameters: { percentageBelow: 4 }, isActive: false })])
    expect(await updatePricingRule(old.id, { isActive: true, parameters: { percentageBelow: 5 } })).toMatchObject({ isActive: true, parameters: { percentageBelow: 5 } })
    expect((await createPricingRule({ name: 'Plus', type: 'COST_PLUS_MARGIN', parameters: { marginPercent: 80 } })).isActive).toBe(true)
    expect(await prisma.pricingRule.count()).toBe(1)
  }))
  it('🔴 the old routes: a list that names nothing is refused, never "all products"', () => scoped(async () => {
    for (const body of [{ productIds: [] }, { variationIds: [] }, { productIds: [], variationIds: [] }]) expect(() => refuseEmptyProducts(body), JSON.stringify(body)).toThrow('names no product')
    for (const body of [{}, { productIds: ['a'] }, { productIds: [], variationIds: ['v'] }]) expect(() => refuseEmptyProducts(body), JSON.stringify(body)).not.toThrow()
    const before = await prisma.repricingRule.count()
    await expect(createPricingRule({ name: 'Gone', type: 'COST_PLUS_MARGIN', parameters: { marginPercent: 80 }, variationIds: ['gone'] })).rejects.toThrow('does not find these sizes')
    expect(await prisma.repricingRule.count()).toBe(before)
  }))
})
