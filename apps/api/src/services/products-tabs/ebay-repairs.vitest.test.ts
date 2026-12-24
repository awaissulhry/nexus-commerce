/** The three repairs of an eBay item, on a real PostgreSQL (PGlite). eBay is stubbed: no network. Every name is invented. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any, trading: vi.fn(), raw: '' }))
vi.mock('@nexus/database', async () => { const { formulaDatabase } = await import('../../test-support/formula-database.js'); state.db = await formulaDatabase(); return { default: state.db.client } })
vi.mock('../../utils/logger.js', () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }))
vi.mock('../listing-push-controls.js', () => ({ readPushControls: async () => [{}] }))
vi.mock('../ebay-auth.service.js', () => ({ ebayAuthService: { getValidToken: async () => 'token' } }))
vi.mock('../ebay-trading-api.service.js', async (original) => ({ ...(await original<object>()), callTradingApi: state.trading }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { repairDo, repairPlan, repairUndo, REPAIRS_OFF } from './ebay-repairs.js'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 })
const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const WHO = { id: null, name: 'Test' } as never, ids: Record<string, string> = {}
const size = (sku: string, value: string, axis = 'Taglia', stock = '<Quantity>43</Quantity><SellingStatus><QuantitySold>40</QuantitySold></SellingStatus>') => `<Variation><SKU>${sku}</SKU><StartPrice currencyID="EUR">20.00</StartPrice>${stock}<VariationSpecifics><NameValueList><Name>${axis}</Name><Value>${value}</Value></NameValueList></VariationSpecifics></Variation>`
const item = (label: string, sizes: string, axis = 'Taglia') => `<GetItemResponse><Item><ItemID>x</ItemID><SKU>${label}</SKU><Variations>${sizes}<VariationSpecificsSet><NameValueList><Name>${axis}</Name><Value>S</Value><Value>M</Value></NameValueList></VariationSpecificsSet></Variations></Item></GetItemResponse>`
const sent = () => state.trading.mock.calls.filter(([call]) => call !== 'GetItem').map(([, xml]) => String(xml))
const links = (itemId: string) => prisma.sharedListingMembership.findMany({ where: { itemId }, select: { sku: true, productId: true, followPool: true, stockBuffer: true }, orderBy: { sku: 'asc' } })
async function shop(name: string, itemId: string, skus: { S: string; M: string }) {
  const parent = await prisma.product.create({ data: { sku: name, name, basePrice: 10, isParent: true } as never }), made: Record<string, string> = {}
  for (const s of ['S', 'M'] as const) {
    made[s] = (await prisma.product.create({ data: { sku: `${name}-${s}`, name: s, basePrice: 10, parentId: parent.id } as never })).id
    await prisma.sharedListingMembership.create({ data: { marketplace: 'IT', itemId, sku: skus[s], productId: made[s], parentSku: name, variationSpecifics: { Taglia: `${name}-${s}` }, status: 'ACTIVE' } as never })
  }
  const listing = await prisma.channelListing.create({ data: { productId: parent.id, channel: 'EBAY', marketplace: 'IT', region: 'IT', channelMarket: 'EBAY_IT', channelConnectionId: ids.acc, aliasKey: '', externalListingId: itemId, listingStatus: 'ACTIVE', isPublished: true } as never })
  return { ...made, listing: listing.id } as { S: string; M: string; listing: string }
}

beforeAll(async () => { await scoped(async () => { ids.acc = (await prisma.channelConnection.create({ data: { channelType: 'EBAY', accountLabel: 'rep', externalAccountId: 'rep', isActive: true, isPrimary: true } as never })).id }) })
afterAll(async () => { vi.unstubAllEnvs(); await state.db?.close() })
beforeEach(() => { vi.unstubAllEnvs(); state.trading.mockReset().mockImplementation(async (call: string) => (call === 'GetItem' ? { ack: 'Success', raw: state.raw, errors: [] } : { ack: 'Success', raw: '<Ack>Success</Ack>', errors: [] })) })

describe('read the true SKUs again', () => {
  it('🔴 shows old → new, saves only in Nexus, keeps the stock settings, and goes back', () => scoped(async () => {
    const f = await shop('RSKU', '901', { S: 'OLD-S', M: 'RSKU-M' })
    await prisma.sharedListingMembership.updateMany({ where: { sku: 'OLD-S' }, data: { followPool: false, stockBuffer: 3 } })
    state.raw = item('ANOTHER', size('TRUE-S', 'RSKU-S') + size('RSKU-M', 'RSKU-M'))
    const plan = await repairPlan(f.listing, 'skus')
    expect([plan.rows, plan.same, plan.stop, plan.held]).toEqual([[{ what: 'RSKU-S', from: 'OLD-S', to: 'TRUE-S', note: null }], 1, null, null])
    expect((await links('901')).map((l) => l.sku)).toEqual(['OLD-S', 'RSKU-M'])
    await expect(repairDo(f.listing, 'skus', 'another look', WHO)).rejects.toThrow('Look again')
    const done = await repairDo(f.listing, 'skus', plan.token, WHO)
    expect(await links('901')).toEqual([{ sku: 'RSKU-M', productId: f.M, followPool: true, stockBuffer: 0 }, { sku: 'TRUE-S', productId: f.S, followPool: false, stockBuffer: 3 }])
    expect((await repairPlan(f.listing, 'skus')).stop).toBe('Nexus knows the right SKU of every size.')
    await prisma.sharedListingMembership.updateMany({ where: { sku: 'TRUE-S' }, data: { stockBuffer: 9 } })
    await repairUndo(done.undo!, WHO)
    // A stock setting somebody made meanwhile stays.
    expect((await links('901')).map((l) => [l.sku, l.followPool, l.stockBuffer])).toEqual([['OLD-S', false, 9], ['RSKU-M', true, 0]])
    expect(sent()).toEqual([])
  }))
  it('🔴 an answer without sizes, or no answer, never empties what Nexus knows', () => scoped(async () => {
    const f = await shop('REMP', '902', { S: 'REMP-S', M: 'REMP-M' })
    state.raw = '<GetItemResponse><Item><ItemID>x</ItemID></Item></GetItemResponse>'
    const plan = await repairPlan(f.listing, 'skus')
    expect(plan.stop).toContain('no sizes'); await expect(repairDo(f.listing, 'skus', plan.token, WHO)).rejects.toThrow('no sizes')
    state.raw = ''
    await expect(repairPlan(f.listing, 'labels')).rejects.toThrow('did not answer')
    expect(await links('902')).toHaveLength(2)
  }))
})

describe('what goes to eBay', () => {
  it('🔴 is off until the switch is on: the look works, sending does not', () => scoped(async () => {
    const f = await shop('ROFF', '903', { S: 'X-S', M: 'ROFF-M' })
    state.raw = item('ROFF', size('X-S', 'ROFF-S') + size('ROFF-M', 'ROFF-M'))
    const plan = await repairPlan(f.listing, 'labels')
    expect([plan.rows, plan.held, plan.stop]).toEqual([[{ what: 'ROFF-S', from: 'X-S', to: 'ROFF-S', note: null }], REPAIRS_OFF, null])
    await expect(repairDo(f.listing, 'labels', plan.token, WHO)).rejects.toThrow('switched off')
    await expect(repairDo(f.listing, 'names', plan.token, WHO)).rejects.toThrow('switched off')
    expect(sent()).toEqual([])
  }))
  it('changes the SKUs there: the sizes, and the item itself; no price and no stock go out', () => scoped(async () => {
    vi.stubEnv('NEXUS_ENABLE_EBAY_REPAIRS', 'true')
    const f = await shop('RLAB', '904', { S: 'X4-S', M: 'RLAB-M' })
    state.raw = item('X4', size('X4-S', 'RLAB-S') + size('RLAB-M', 'RLAB-M'))
    const plan = await repairPlan(f.listing, 'labels')
    expect(plan.rows.map((r) => [r.what, r.from, r.to])).toEqual([['RLAB-S', 'X4-S', 'RLAB-S'], ['The item itself', 'X4', 'RLAB']])
    await repairDo(f.listing, 'labels', plan.token, WHO)
    const xml = sent().join('')
    expect(sent()).toHaveLength(2); expect(xml).toContain('<SKU>RLAB-S</SKU>'); expect(xml).toContain('<SKU>RLAB</SKU>'); expect(xml).not.toMatch(/Quantity|StartPrice/)
    expect((await links('904')).map((l) => l.sku)).toEqual(['RLAB-M', 'RLAB-S'])
  }))
  it('🔴 new names send back what is LEFT, and nothing at all when eBay does not say what was sold', () => scoped(async () => {
    vi.stubEnv('NEXUS_ENABLE_EBAY_REPAIRS', 'true')
    const f = await shop('RNAM', '905', { S: 'RNAM-S', M: 'RNAM-M' })
    state.raw = item('RNAM', size('RNAM-S', 'S', 'Size') + size('RNAM-M', 'M', 'Size', '<Quantity>43</Quantity>'), 'Size')
    const blind = await repairPlan(f.listing, 'names')
    expect(blind.stop).toContain('how many pieces are left of 1 size'); await expect(repairDo(f.listing, 'names', blind.token, WHO)).rejects.toThrow('how many pieces'); expect(sent()).toEqual([])
    state.raw = item('RNAM', size('RNAM-S', 'S', 'Size') + size('RNAM-M', 'M', 'Size'), 'Size')
    const plan = await repairPlan(f.listing, 'names')
    expect(plan.rows).toEqual([{ what: '2 values', from: 'Size', to: 'Taglia', note: null }])
    await repairDo(f.listing, 'names', plan.token, WHO)
    expect(sent()[0]).toContain('<Name>Taglia</Name>'); expect(sent()[0].match(/<Quantity>(\d+)<\/Quantity>/g)).toEqual(['<Quantity>3</Quantity>', '<Quantity>3</Quantity>'])
  }))
})
