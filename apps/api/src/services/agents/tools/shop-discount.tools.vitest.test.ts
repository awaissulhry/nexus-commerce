/**
 * Round 37 — the discount codes of the Shopify store, through the tools of Claude: from Claude's door over the yes of a person to the store and
 * back. The store is made up and keeps what is put into it (test-support/shop-with-discounts.ts); the database is real SQL (PGlite). The clock
 * stands on 28 December 2026, 11:00 in Italy. Names are made up, and nothing leaves the machine.
 *
 * NEXUS_TEST_KEEP_SHOP_CALLS=<file>: every call to the store is written there, to hold it against Shopify's own description.
 */
import { appendFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { shopWithDiscounts } from '../../../test-support/shop-with-discounts.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

vi.setConfig({ testTimeout: 90_000, hookTimeout: 180_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../../../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, agentPlanQueue: null, addJobSafely: vi.fn(async () => ({ enqueued: false })),
}))
const stores = new Map<string, ReturnType<typeof shopWithDiscounts>>()
vi.mock('../../shopify/admin-client.js', async (original) => ({
  ...(await original<object>()),
  shopifyAdmin: vi.fn(async (accountId: string) => { const store = stores.get(accountId); if (!store) throw new Error(`No store ${accountId}`); return { graphql: store.graphql, domain: `${accountId}.myshopify.com` } }),
}))

import { commitScheduledApproval, decideFleetApproval } from '../../agent-fleet/approval-inbox.service.js'
import type { McpPrincipal } from '../../mcp/mcp-auth.js'
import { runToolForClaude } from '../../mcp/mcp-tool-call.js'
import { forgetPrices } from '../../pricing/prices/prices-read.js'
import { withCode } from '../../shopify/discount-prices.js'
import { looks, momentOf, textOf } from '../../shopify/discounts.service.js'
import { callTool, executeTool, type UserPrincipal } from '../call-tool.js'
import { personLocked } from '../person-locks.js'
import { getTool } from '../tool-registry.js'

const A = LEGACY_WORKSPACE_ID, B = 'test_business_two'
const EVERYTHING = new Set<string>([...Object.values(FEATURES), ...Object.values(FIELDS)])
const NOW = new Date('2026-12-28T10:00:00.000Z')
type Row = Record<string, any>
const names: Record<string, string> = {}
let owner = ''
const business = (id: string) => ({ workspaceId: id, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] })
const inside = <T>(work: () => Promise<T>, id = A) => withWorkspace(business(id), work)
const db = () => database.client as any
const gid = (n: number) => `gid://shopify/Product/${n}`
const shopA = shopWithDiscounts({ name: 'Negozio Prova', language: 'it' }), shopB = shopWithDiscounts({ name: 'Second Store', language: 'en', timezone: 'America/New_York', currency: 'USD' })

const claude = (over: { id?: string; permissions?: Set<string> } = {}): McpPrincipal => ({
  kind: 'user', userId: owner, label: 'owner', permissions: { isOwner: !over.permissions, permissions: over.permissions ?? EVERYTHING }, workspace: business(over.id ?? A), business: { id: over.id ?? A, name: names[over.id ?? A] }, via: 'claude', oauthGrantId: 'grant-shop', scopes: ['nexus.read', 'nexus.write', 'nexus.run'],
}) as unknown as McpPrincipal
const person = (id = A, permissions = EVERYTHING): UserPrincipal => ({ kind: 'user', userId: owner, label: 'owner', permissions: { isOwner: true, permissions }, workspace: business(id), via: 'app' }) as UserPrincipal
/** One call of Claude, as it comes in at the door. */
async function call(tool: string, args: Row, who = claude()): Promise<{ failed: boolean; answer: Row }> {
  const result = await runToolForClaude(who, getTool(tool)!, { ...args, ...(getTool(tool)!.readOnly ? {} : { business: (who as unknown as { business: { name: string } }).business.name }) })
  return { failed: !!result.isError, answer: JSON.parse((result.content as Array<{ text: string }>).map((b) => b.text).join('')) }
}
const read = async (args: Row = {}, who = claude()) => { const { failed, answer } = await call('shop-discounts', args, who); expect(failed, JSON.stringify(answer)).toBe(false); return answer }
const set = (args: Row, who = claude()) => call('set-shop-discount', args, who)
const refusal = async (args: Row, who = claude()): Promise<string> => { const { answer } = await set(args, who); expect(answer.approvalId, JSON.stringify(answer)).toBeUndefined(); return String(answer.error) }
async function asked(args: Row, tool = 'set-shop-discount'): Promise<Row> {
  const { failed, answer } = await call(tool, args)
  expect(failed, JSON.stringify(answer)).toBe(false)
  expect(answer.approvalId, JSON.stringify(answer)).toBeTruthy()
  return answer
}
/** The seconds in which a person can still stop it are over. */
async function commit(approvalId: string): Promise<Row> {
  await inside(() => db().agentApproval.update({ where: { id: approvalId }, data: { executeAfter: new Date(Date.now() - 1000) } }))
  return inside(() => commitScheduledApproval(approvalId)) as Promise<Row>
}
/** The person says yes in Nexus. */
async function approve(approvalId: string): Promise<Row> {
  const parked = await inside(() => decideFleetApproval({ id: approvalId, decision: 'approve', actor: person() }))
  return parked.ok ? commit(approvalId) : (parked as Row)
}
const done = async (args: Row, tool?: string) => { const { approvalId } = await asked(args, tool); const out = await approve(approvalId); expect(out, JSON.stringify(out)).toMatchObject({ ok: true, status: 'executed' }); return approvalId as string }
const undo = async (approvalId: string) => { const answer = await asked({ approvalId }, 'undo-change'); return { answer, out: await approve(answer.approvalId) } }
const noApproval = (on: boolean) => inside(async () => { await db().agentAutonomy.deleteMany({}); if (on) await db().agentAutonomy.create({ data: { claudeNoApprovalAt: new Date(), claudeNoApprovalBy: 'owner' } }) })
const sent = (op: string) => shopA.calls.filter((c) => c.query.includes(`mutation ${op}(`)).map((c) => c.variables.input ?? c.variables)
/** The plain code most tests start with. */
const ESTATE = { action: 'create', code: 'ESTATE10', percent: 10, firstDay: '2027-01-01', lastDay: '2027-01-15', oncePerBuyer: true, timesInTotal: 100, englishMeaning: 'Summer 10' }

beforeAll(async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('nothing may leave the machine') }))
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  looks.waits = [0, 0]
  database = await formulaDatabase()
  const client = db()
  const role = (await client.role.findFirst({ where: { key: 'OWNER' } })) ?? (await client.role.create({ data: { key: 'OWNER', name: 'Owner', description: 'test', isSystem: true, permissions: [] } }))
  await database.db.exec(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ('${B}', 'Second business', 'active', 'test', '${B}', now())`)
  owner = (await client.userProfile.create({ data: { email: `${randomUUID()}@example.test`, status: 'active', displayName: 'owner' } })).id
  await client.userRole.create({ data: { userId: owner, roleId: role.id } })
  for (const id of [A, B]) {
    names[id] = (await client.workspace.findUniqueOrThrow({ where: { id } })).name
    const membership = await client.workspaceMembership.create({ data: { workspaceId: id, userId: owner, status: 'active' } })
    await client.workspaceMemberRole.create({ data: { membershipId: membership.id, roleId: role.id } })
    await inside(async () => {
      await client.accountSettings.create({ data: { businessName: 'Test shop', country: 'IT', timezone: 'Europe/Rome', currency: 'EUR' } })
      await client.marketplace.create({ data: { channel: 'SHOPIFY', code: 'GLOBAL', name: 'Shopify', currency: id === A ? 'EUR' : 'USD', vatRate: 22, region: 'EU', language: 'en', languages: ['en'] } })
      await client.channelConnection.create({ data: { id: `store-${id}`, channelType: 'SHOPIFY', accountLabel: id === A ? 'Store A' : 'Store B', externalAccountId: `gid://shopify/Shop/${id === A ? 1 : 2}`, isActive: true, isPrimary: true, authStatus: 'connected', grantedScopes: ['write_discounts', 'read_products'] } })
    }, id)
  }
  stores.set(`store-${A}`, shopA); stores.set(`store-${B}`, shopB)
  await inside(async () => {
    const product = (id: string, name: string, over: Row = {}) => client.product.create({ data: { id, sku: id.toUpperCase(), name, basePrice: '100.00', costPrice: '40.00', ...over } })
    const listed = (productId: string, shopifyId: number | null, price: string, over: Row = {}) => client.channelListing.create({ data: {
      productId, channel: 'SHOPIFY', marketplace: 'GLOBAL', region: 'GLOBAL', channelMarket: 'SHOPIFY_GLOBAL', channelConnectionId: `store-${A}`, listingStatus: 'ACTIVE', isPublished: true, externalListingId: shopifyId ? String(shopifyId) : null, price, priceOverride: price, followMasterPrice: false, ...over,
    } })
    // A jacket with two sizes: the sizes have no number of their own, they stand under the family.
    await product('jacket', 'Test jacket', { isParent: true })
    for (const size of ['S', 'M']) { await product(`jacket-${size.toLowerCase()}`, 'Test jacket', { parentId: 'jacket', variantAttributes: { Size: size, Color: 'Black' } }); await listed(`jacket-${size.toLowerCase()}`, null, '100.00') }
    await listed('jacket', 11, '100.00')
    // Boots with a floor that a person typed, in a sale that runs: 60 → 48.
    await product('boots', 'Test boots', { basePrice: '60.00', costPrice: '10.00', minPrice: '45.00' })
    const boots = await listed('boots', 31, '48.00')
    await client.priceSale.create({ data: { name: 'Winter', how: 'PERCENT', value: '20', firstDay: new Date('2026-12-20'), lastDay: new Date('2027-01-05'), lines: { create: [{ channelListingId: boots.id, productId: 'boots', sku: 'BOOTS', channel: 'SHOPIFY', marketplace: 'GLOBAL', currency: 'EUR', way: 'SHOPIFY', wasPrice: '60.00', salePrice: '48.00', state: 'ON' }] } } })
    // A wax for 8 euro without a cost, and something that is not in the store.
    await product('wax', 'Test wax', { basePrice: '8.00', costPrice: null }); await listed('wax', 21, '8.00')
    await product('secret', 'Not in the store')
  })
}, 240_000)
afterAll(async () => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); await database?.close() })
beforeEach(async () => {
  const keep = process.env.NEXUS_TEST_KEEP_SHOP_CALLS
  if (keep) for (const c of [...shopA.calls, ...shopB.calls]) appendFileSync(keep, `${JSON.stringify(c)}\n`)
  vi.setSystemTime(NOW); vi.unstubAllEnvs(); forgetPrices()
  vi.stubEnv('NEXUS_ENABLE_SHOPIFY_PUBLISH', '1'); vi.stubEnv('SHOPIFY_PUBLISH_MODE', 'live'); vi.stubEnv('NEXUS_OAUTH_ISSUER', 'https://web.example.test')
  shopA.reset(); shopB.reset()
  shopA.products = [{ id: gid(11), title: 'Giacca Prova' }, { id: gid(31), title: 'Stivali Prova' }, { id: gid(21), title: 'Cera Prova' }]
  shopA.collections = [{ id: 'gid://shopify/Collection/501', title: 'Moto Estate', handle: 'moto-estate', products: [gid(31), gid(21)] }, { id: 'gid://shopify/Collection/502', title: 'Moto', handle: 'moto' }]
  await inside(async () => { await db().agentApproval.deleteMany({}); await db().agentRun.deleteMany({}); await db().agentAutonomy.deleteMany({}); await db().agentTool.deleteMany({}); await db().channelConnection.updateMany({ where: { id: `store-${A}` }, data: { grantedScopes: ['write_discounts', 'read_products'] } }) })
})

describe('shop-discounts: reading', () => {
  it('says each one in a sentence, with its days in the time of the store, its limits and how often it was used', async () => {
    shopA.add({ title: 'TEN', percentage: 0.1, startsAt: '2026-11-30T23:00:00.000Z', endsAt: '2027-01-15T22:59:59.000Z', once: true, usageLimit: 100, used: 12, sales: '480.5', combines: { productDiscounts: false, orderDiscounts: false, shippingDiscounts: true } })
    shopA.add({ title: 'POSTA', type: 'FreeShipping', startsAt: '2027-02-01T09:30:00.000Z', countries: ['IT', 'DE'], subtotal: '50.0', maxShipping: '20.0' })
    shopA.add({ title: 'Two for one', auto: true, type: 'Bxgy', startsAt: '2026-12-01T00:00:00Z', endsAt: '2026-12-10T00:00:00Z' })
    shopA.add({ title: 'JACKETS', amount: { amount: '5.0', each: true }, products: [gid(11), gid(31)], context: 'DiscountCustomerSegments', startsAt: '2026-11-30T23:00:00.000Z' })
    const answer = await read()
    expect(answer).toMatchObject({ store: 'Negozio Prova', currency: 'EUR', timeZone: 'Europe/Rome', total: 4 })
    expect(answer.discounts.map((d: Row) => [d.state, d.says])).toEqual([
      ['works', 'Code JACKETS: €5.00 off each piece of 2 products (Giacca Prova, Stivali Prova), from 1 Dec on, with no last day, only a group of customers.'],
      ['ended', '“Two for one” (by itself, no code): an offer “buy some, get some”, 1 Dec, 01:00 to 10 Dec, 01:00.'],
      ['planned', 'Code POSTA: free shipping to DE, IT, from 1 Feb, 10:30 on, with no last day, for an order from €50.00.'],
      ['works', 'Code TEN: 10 % off everything, 1 Dec to 15 Jan, once per buyer, 100 times in total.'],
    ])
    expect(answer.discounts[3]).toMatchObject({ code: 'TEN', automatic: false, percent: 10, firstDay: '2026-12-01', lastDay: '2027-01-15', used: 12, salesWithIt: 480.5, worksWith: ['free-shipping'], forWhom: 'everyone' })
    expect(answer.discounts[2]).toMatchObject({ onlyShippingUpTo: 20 })
    expect(shopA.changes()).toEqual([])
  })
  it('finds by a word, by state and by kind, and goes on page by page', async () => {
    for (let i = 1; i <= 47; i++) shopA.add({ title: `CODE${i}`, percentage: 0.1 })
    shopA.add({ title: 'Always 5', auto: true, percentage: 0.05 }); shopA.add({ title: 'ESTATE20', percentage: 0.2, endsAt: '2026-12-20T00:00:00Z' })
    const first = await read({ limit: 45 })
    expect(first).toMatchObject({ total: 49, nextCursor: expect.any(String) })
    expect(first.discounts).toHaveLength(45)
    // Never more than 20 in one question to Shopify.
    expect(shopA.calls.filter((c) => c.query.includes('NexusShopDiscounts')).map((c) => c.variables.first)).toEqual([20, 20, 5])
    const rest = await read({ limit: 45, cursor: first.nextCursor })
    expect(rest.discounts.map((d: Row) => d.code)).toEqual(['CODE4', 'CODE3', 'CODE2', 'CODE1'])
    expect(rest.nextCursor).toBeUndefined()
    expect((await read({ search: 'estate' })).discounts.map((d: Row) => d.code)).toEqual(['ESTATE20'])
    expect((await read({ show: 'ended' })).discounts.map((d: Row) => d.code)).toEqual(['ESTATE20'])
    expect((await read({ type: 'automatic' })).discounts.map((d: Row) => d.name)).toEqual(['Always 5'])
    // Nothing of the search language gets through.
    shopA.calls.length = 0
    await read({ search: '") OR status:active -x' })
    expect(shopA.calls.at(-1)!.variables.query).toBe('OR* status* active* x*')
  })
  it('one of them, by its code in small letters: the products with our SKU, and what works together with it', async () => {
    shopA.add({ title: 'JACKETS', percentage: 0.1, products: [gid(11), gid(99)], combines: { productDiscounts: false, orderDiscounts: true, shippingDiscounts: true } })
    shopA.products.push({ id: gid(99), title: 'Only in Shopify' })
    shopA.add({ title: 'POSTA', type: 'FreeShipping', combines: { productDiscounts: true, orderDiscounts: false, shippingDiscounts: false } })
    shopA.add({ title: 'ALL5', percentage: 0.05 }) // allows nothing: not together, although JACKETS would let it
    const { discount } = await read({ discount: 'jackets' })
    expect(discount).toMatchObject({ code: 'JACKETS', products: [{ title: 'Giacca Prova', sku: 'JACKET', shopifyId: '11' }, { title: 'Only in Shopify', sku: null }], worksTogetherWith: ['POSTA'] })
    expect((await read({ discount: discount.discountId })).discount.code).toBe('JACKETS')
    expect((await call('shop-discounts', { discount: 'NOBODY' })).answer.error).toMatch(/no discount “NOBODY”/)
  })
  it('money that a person may not see is not there; no right, no store and no answer are said in words', async () => {
    shopA.add({ title: 'TEN', percentage: 0.1, sales: '480.5' })
    const less = await read({}, claude({ permissions: new Set([...EVERYTHING].filter((p) => p !== FIELDS.financialsRevenueView && p !== FIELDS.financialsView)) }))
    expect(less.discounts[0]).toMatchObject({ code: 'TEN', used: 0 })
    expect(JSON.stringify(less)).not.toContain('480.5')
    expect((await call('shop-discounts', { accountId: `store-${B}` })).answer.error).toMatch(/no such Shopify store/)
    shopA.reads = true
    expect((await call('shop-discounts', {})).answer.error).toMatch(/The store could not be read: .*HTTP 502/)
    await inside(() => db().channelConnection.updateMany({ where: { id: `store-${A}` }, data: { grantedScopes: ['read_products'] } }))
    expect((await call('shop-discounts', {})).answer.error).toMatch(/not given Nexus this right \(read_discounts\)/)
  })
})

describe('a new code', () => {
  it('🔴 the person reads in one sentence what a buyer gets, with real prices; nothing reaches the store before the yes', async () => {
    shopA.add({ title: 'POSTA', type: 'FreeShipping', combines: { productDiscounts: false, orderDiscounts: true, shippingDiscounts: false } })
    shopA.add({ title: 'Always 5', auto: true, percentage: 0.05 })
    const answer = await asked({ ...ESTATE, code: 'ESTATE20', percent: 20, worksWith: ['free-shipping'] })
    expect(answer.status).toBe('waiting_for_approval')
    expect(answer.preview).toMatchObject({
      action: 'create', store: 'Negozio Prova', summary: 'Code ESTATE20: 20 % off everything, 1 Jan to 15 Jan, once per buyer, 100 times in total.', code: 'ESTATE20', gives: '20 % off everything',
      days: { first: '2027-01-01', last: '2027-01-15', timeZone: 'Europe/Rome' },
      changes: { 'New discount code': { to: 'ESTATE20' }, Limits: { to: 'once per buyer, 100 times in total' }, 'Works together with': { to: 'free shipping' }, 'The name means': { to: 'Summer 10' } },
      totals: { productsWithAPrice: 3, worksTogetherWith: 1 },
    })
    expect(answer.preview.examples).toEqual(expect.arrayContaining([
      { product: 'Test jacket, Black', sku: 'JACKET-S', price: '€100.00', withTheCode: '€80.00' },
      // The code comes off the price in the sale.
      { product: 'Test boots', sku: 'BOOTS', price: '€60.00', inTheSale: '€48.00 until 5 Jan', withTheCode: '€38.40' },
      { product: 'Test wax', sku: 'WAX', price: '€8.00', withTheCode: '€6.40' },
    ]))
    // 38.40 is under the typed floor of 45; the wax has no cost.
    expect(answer.preview.leaves).toMatchObject({ underFloor: 1, withoutCost: 1, worst: [{ product: 'Test boots', withCode: '€38.40', floor: '€45.00' }] })
    expect(answer.preview.leaves.words[0]).toBe('With this code 1 product of 3 stands under its floor price.')
    expect(answer.preview.warnings).toEqual([
      'It works together with another discount: a buyer gets both in one order (POSTA).', 'An automatic discount runs in these days (“Always 5”) and does not work together with it: a buyer gets only the better one.', 'Some products are in a sale: the code comes off the sale price.', 'A sale that is asked for in the same plan is not in these prices.',
    ])
    expect(shopA.changes()).toEqual([])
    expect(await approve(answer.approvalId)).toMatchObject({ ok: true, status: 'executed' })
    expect(shopA.changes()).toEqual(['NexusCodeCreate'])
  })
  it('🔴 goes in as Shopify wants it: midnight to 23:59:59 in the time of the store, for everyone, once', async () => {
    await done({ ...ESTATE, minimumSum: 50, worksWith: ['product-discounts', 'free-shipping'] })
    expect(sent('NexusCodeCreate')).toEqual([{
      title: 'ESTATE10', code: 'ESTATE10', context: { all: 'ALL' }, startsAt: '2026-12-31T23:00:00.000Z', endsAt: '2027-01-15T22:59:59.000Z', appliesOncePerCustomer: true, usageLimit: 100,
      combinesWith: { productDiscounts: true, orderDiscounts: false, shippingDiscounts: true }, minimumRequirement: { subtotal: { greaterThanOrEqualToSubtotal: '50.00' } }, customerGets: { value: { percentage: 0.1 }, items: { all: true } },
    }])
    expect((await read({ discount: 'estate10' })).discount).toMatchObject({ state: 'planned', firstDay: '2027-01-01', lastDay: '2027-01-15', minimumSum: 50 })
  })
  it('an amount off named products, an amount off each piece in a collection, free shipping to some countries', async () => {
    await done({ action: 'create', code: 'GIACCA5', amountOff: 5, products: ['JACKET-M', gid(31)], minimumPieces: 2, lastDay: null, englishMeaning: 'Jacket 5' })
    expect(sent('NexusCodeCreate')[0]).toMatchObject({ startsAt: NOW.toISOString(), endsAt: null, usageLimit: null, minimumRequirement: { quantity: { greaterThanOrEqualToQuantity: '2' } }, customerGets: { value: { discountAmount: { amount: '5.00', appliesOnEachItem: false } }, items: { products: { productsToAdd: [gid(11), gid(31)] } } } })
    await done({ action: 'create', code: 'MOTO2', amountOff: 2, onEachPiece: true, collections: ['moto estate'], lastDay: '2027-01-31', englishMeaning: 'Bike 2' })
    expect(sent('NexusCodeCreate')[1]).toMatchObject({ customerGets: { value: { discountAmount: { amount: '2.00', appliesOnEachItem: true } }, items: { collections: { add: ['gid://shopify/Collection/501'] } } } })
    const answer = await asked({ action: 'create', code: 'POSTA', freeShipping: true, countries: ['it', 'UK'], lastDay: '2027-01-31', oncePerBuyer: true, englishMeaning: 'Post' })
    expect(answer.preview).toMatchObject({ gives: 'free shipping to GB, IT', totals: { productsWithAPrice: 3 } })
    expect(answer.preview.leaves).toBeUndefined()
    await approve(answer.approvalId)
    expect(sent('NexusShippingCodeCreate')[0]).toMatchObject({ code: 'POSTA', destination: { countries: { add: ['GB', 'IT'] } } })
  })
  it('a size names its whole product, and the preview says it; a collection counts only its own products', async () => {
    const answer = await asked({ ...ESTATE, products: ['JACKET-M'] })
    expect(answer.preview).toMatchObject({ gives: '10 % off Giacca Prova', totals: { productsWithAPrice: 1 } })
    expect(answer.preview.warnings).toContain('JACKET-M: one size. The code is on the whole product, with all its sizes and colours.')
    const moto = await asked({ ...ESTATE, code: 'MOTO10', collections: ['moto-estate'] })
    expect(moto.preview).toMatchObject({ gives: '10 % off the collection “Moto Estate”', totals: { productsWithAPrice: 2 } })
  })
  it('🔴 is careful: no last day, more than half, no limit, a first day that is over, every country', async () => {
    const answer = await asked({ action: 'create', code: 'WOW', percent: 60, firstDay: '2026-01-05', englishMeaning: 'Wow' })
    expect(answer.preview.summary).toBe('Code WOW: 60 % off everything, from 5 Jan 2026 on, with no last day.')
    expect(answer.preview.warnings.slice(0, 4)).toEqual(['60 % is more than half of the price.', 'It has no last day: it works until somebody ends it.', 'Nothing limits how often it is used: everyone who knows it can use it again and again.', 'Its first day is today or over: it works as soon as this is approved.'])
    expect((await asked({ action: 'create', code: 'POST', freeShipping: true, lastDay: '2027-01-31', englishMeaning: 'Post' })).preview.warnings.join(' ')).toMatch(/free to every country/)
  })
  it('🔴 refuses in words, and nothing is asked of a person', async () => {
    shopA.add({ title: 'ESTATE10', percentage: 0.1 })
    const cases: Array<[Row, RegExp]> = [
      [ESTATE, /has the code ESTATE10 already \(small and capital letters are the same\).*It works now/], [{ ...ESTATE, code: 'estate10' }, /has the code ESTATE10 already/],
      [{ ...ESTATE, code: 'A B' }, /without a space/], [{ ...ESTATE, code: undefined }, /Give the new code/], [{ ...ESTATE, code: 'X1', englishMeaning: undefined }, /The store is in “it”.*englishMeaning/],
      [{ ...ESTATE, code: 'X1', percent: 100 }, /100 % off is a free thing.*person’s own act/], [{ ...ESTATE, code: 'X1', percent: undefined }, /Say one thing that the code gives/], [{ ...ESTATE, code: 'X1', amountOff: 5 }, /Say one thing/], [{ ...ESTATE, code: 'X1', percent: 0.01 }, /at least 0\.1/],
      [{ ...ESTATE, code: 'X1', lastDay: '2026-12-27' }, /last day \(27 Dec, time of the store\) is over already/], [{ ...ESTATE, code: 'X1', lastDay: '2026-12-31' }, /last day is before the first day/],
      [{ ...ESTATE, code: 'X1', minimumSum: 5, minimumPieces: 2 }, /only one of them/], [{ ...ESTATE, code: 'X1', products: ['NOBODY'] }, /no product NOBODY/], [{ ...ESTATE, code: 'X1', products: ['SECRET'] }, /SECRET: not in this store/], [{ ...ESTATE, code: 'X1', products: [gid(77)] }, /no product 77 any more/],
      [{ ...ESTATE, code: 'X1', collections: ['Mot'] }, /no collection “Mot” \(near: Moto Estate, Moto\)/], [{ ...ESTATE, code: 'X1', products: ['WAX'], collections: ['Moto'] }, /one of them/], [{ ...ESTATE, code: 'X1', countries: ['IT'] }, /only be named for free shipping/],
      [{ ...ESTATE, code: 'X1', percent: undefined, amountOff: 5, onEachPiece: true }, /only for named products/], [{ action: 'create', code: 'X1', freeShipping: true, worksWith: ['free-shipping'], englishMeaning: 'x' }, /cannot work together with free shipping/],
      // The wax costs 8 euro: with 10 euro off it would be free.
      [{ ...ESTATE, code: 'X1', percent: undefined, amountOff: 10 }, /one product costs a buyer nothing \(“Test wax” costs €8\.00\).*smallest sum above €10\.00/],
    ]
    for (const [args, words] of cases) expect(await refusal(args), JSON.stringify(args)).toMatch(words)
    expect(await inside(() => db().agentApproval.count())).toBe(0)
    expect(shopA.changes()).toEqual([])
    // From a sum of 20 on the wax alone can no longer be bought with it.
    expect((await asked({ ...ESTATE, code: 'X1', percent: undefined, amountOff: 10, minimumSum: 20 })).preview.gives).toBe('€10.00 off the order, once in an order')
  })
  it('who may not see margins gets the same preview without what is left', async () => {
    const few = new Set([...EVERYTHING].filter((p) => p !== FIELDS.financialsMarginsView && p !== FIELDS.financialsView))
    const { answer } = await set({ ...ESTATE, percent: 20 }, claude({ permissions: few }))
    expect(answer.preview.examples.length).toBeGreaterThan(1)
    expect(answer.preview.leaves).toBeUndefined()
    expect(JSON.stringify(answer)).not.toMatch(/floor|45\.00/)
  })
})

describe('🔴 who says yes', () => {
  it('with “no approval” on every change still waits for a person; only to end a code goes by itself', async () => {
    await noApproval(true)
    shopA.add({ title: 'OLD', percentage: 0.1 }); shopA.add({ title: 'OVER', percentage: 0.1, endsAt: '2026-12-20T00:00:00Z' })
    for (const args of [ESTATE, { action: 'change', discount: 'OLD', percent: 20 }, { action: 'start-again', discount: 'OVER', lastDay: '2027-01-31' }, { action: 'delete', discount: 'OLD' }]) expect((await set(args)).answer, JSON.stringify(args)).toMatchObject({ status: 'waiting_for_approval' })
    const end = (await set({ action: 'end', discount: 'OLD' })).answer
    expect(end.status).toBe('runs_by_rule')
    expect(await commit(end.approvalId)).toMatchObject({ ok: true })
    expect(shopA.changes()).toEqual(['NexusCodeDeactivate'])
    expect(personLocked('set-shop-discount', {})).toBe(true)
  })
  it('one yes makes one code: two runs at once, and two requests for the same code', async () => {
    const one = await asked(ESTATE), two = await asked({ ...ESTATE, percent: 15 })
    const runs = await Promise.all([approve(one.approvalId), approve(two.approvalId), inside(() => commitScheduledApproval(one.approvalId))])
    expect(runs.filter((r: Row) => r.ok && r.status === 'executed')).toHaveLength(1)
    expect([...shopA.discounts.values()].filter((d) => d.code === 'ESTATE10')).toHaveLength(1)
    // Both at the store in the same moment: Shopify takes one, and the other one hears why.
    const { raw } = await callTool(person(), 'set-shop-discount', { ...ESTATE, code: 'GARA' })
    const go = () => executeTool(person(), 'set-shop-discount', { ...ESTATE, code: 'GARA' }, { approvalId: 'yes', approvedPreview: raw.preview, approvedByPerson: true, decidedVia: 'nexus' })
    const out = (await Promise.all([go(), go()])).map((r) => r.raw as Row)
    expect(out.filter((r) => r.ok)).toHaveLength(1)
    expect(out.find((r) => !r.ok)!.error).toMatch(/The code GARA exists already in the store\. Nothing was changed/)
  })
  it('the other business has its own store and never reaches this one', async () => {
    shopA.add({ title: 'OURS', percentage: 0.1 })
    const other = claude({ id: B })
    expect((await read({}, other))).toMatchObject({ store: 'Second Store', discounts: [] })
    expect(await refusal({ action: 'end', discount: 'OURS' }, other)).toMatch(/no discount code “OURS”/)
    expect(await refusal({ action: 'end', discount: 'OURS', accountId: `store-${A}` }, other)).toMatch(/no such Shopify store/)
    // English store, other clock and money: 1 January starts at 05:00 UTC there, and no English meaning is asked for.
    const { answer } = await set({ action: 'create', code: 'TEN', percent: 10, firstDay: '2027-01-01', lastDay: '2027-01-15' }, other)
    expect(answer.preview.days.timeZone).toBe('America/New_York')
    expect(shopA.calls.filter((c) => /mutation/.test(c.query))).toEqual([])
  })
  it('while publishing is off the preview says it, and the run sends nothing', async () => {
    vi.stubEnv('SHOPIFY_PUBLISH_MODE', 'dry-run')
    const answer = await asked(ESTATE)
    expect(answer.preview.warnings[0]).toMatch(/dry run on this server: nothing would be sent/)
    expect(await approve(answer.approvalId)).toMatchObject({ ok: false, error: expect.stringMatching(/nothing would be sent/) })
    expect(shopA.changes()).toEqual([])
  })
})

describe('🔴 no clear answer from Shopify: the store is read, nothing is sent twice', () => {
  const run = async (args: Row, how: Parameters<typeof Object.assign>[1]) => { const { approvalId } = await asked(args); shopA.fault = how; return approve(approvalId) }
  it('it was done all the same: done, with a change that can be put back', async () => {
    for (const how of ['lost-after', 'empty'] as const) {
      const code = `LOST-${how.toUpperCase()}`
      expect(await run({ ...ESTATE, code }, { op: 'NexusCodeCreate', how })).toMatchObject({ ok: true, status: 'executed' })
      expect(shopA.byCode(code)).toBeTruthy()
    }
    expect(shopA.changes()).toEqual(['NexusCodeCreate', 'NexusCodeCreate'])
    expect(await inside(() => db().agentChange.count())).toBeGreaterThanOrEqual(2)
  })
  it('it was not done: said, and nobody is told that it stands there', async () => {
    const out = await run(ESTATE, { op: 'NexusCodeCreate', how: 'lost-before' })
    expect(out).toMatchObject({ ok: false, error: expect.stringMatching(/no clear answer\. The code ESTATE10 is not in the store now\. .*before anybody asks again/) })
    expect(shopA.changes()).toEqual(['NexusCodeCreate'])
  })
  it('the store cannot be read either: not sure', async () => {
    const { raw } = await callTool(person(), 'set-shop-discount', ESTATE)
    const real = shopA.graphql
    const admin = await import('../../shopify/admin-client.js')
    vi.mocked(admin.shopifyAdmin).mockImplementationOnce(async () => ({ domain: 'x', graphql: (async (q: string, v: Record<string, unknown>) => { if (q.includes('mutation NexusCodeCreate')) { shopA.reads = true; shopA.fault = { op: 'NexusCodeCreate', how: 'lost-after' } } return real(q, v) }) as never }))
    const out = await executeTool(person(), 'set-shop-discount', ESTATE, { approvalId: 'yes', approvedPreview: raw.preview, approvedByPerson: true, decidedVia: 'nexus' })
    expect(out.raw).toMatchObject({ ok: false, error: expect.stringMatching(/^Not sure: .*could not be read\. It may have been done\./) })
    expect(shopA.changes()).toEqual(['NexusCodeCreate'])
  })
  it('an end, a change and a delete that got lost are looked at too', async () => {
    shopA.add({ title: 'OLD', percentage: 0.1 })
    expect(await run({ action: 'change', discount: 'OLD', percent: 20 }, { op: 'NexusCodeUpdate', how: 'lost-before' })).toMatchObject({ ok: false, error: expect.stringMatching(/The code OLD is as it was/) })
    expect(await run({ action: 'change', discount: 'OLD', percent: 20 }, { op: 'NexusCodeUpdate', how: 'lost-after' })).toMatchObject({ ok: true })
    expect(await run({ action: 'end', discount: 'OLD' }, { op: 'NexusCodeDeactivate', how: 'lost-before' })).toMatchObject({ ok: false, error: expect.stringMatching(/The code OLD still works/) })
    expect(await run({ action: 'end', discount: 'OLD' }, { op: 'NexusCodeDeactivate', how: 'lost-after' })).toMatchObject({ ok: true })
    expect(await run({ action: 'delete', discount: 'OLD' }, { op: 'NexusCodeDelete', how: 'lost-before' })).toMatchObject({ ok: false, error: expect.stringMatching(/OLD is still in the store/) })
    expect(await run({ action: 'delete', discount: 'OLD' }, { op: 'NexusCodeDelete', how: 'lost-after' })).toMatchObject({ ok: true })
    expect(shopA.byCode('OLD')).toBeNull()
  })
  it('a no of Shopify is passed on, and a right that was not given', async () => {
    expect(await run(ESTATE, { op: 'NexusCodeCreate', how: 'refused' })).toMatchObject({ ok: false, error: expect.stringMatching(/Shopify refused it: Unexpected internal error happened\. Nothing was changed/) })
    expect(await run(ESTATE, { op: 'NexusCodeCreate', how: 'denied' })).toMatchObject({ ok: false, error: expect.stringMatching(/has not given Nexus this right/) })
  })
  it('Shopify took it and kept something else: the answer says what a buyer sees', async () => {
    const { approvalId } = await asked(ESTATE)
    shopA.twist = (d) => { d.usageLimit = null }
    expect(await approve(approvalId)).toMatchObject({ ok: true })
    // Claude hears it when it asks what became of the request.
    expect((await call('approval-status', { approvalId })).answer).toMatchObject({ partlyRun: expect.stringMatching(/not as asked: how often in total/) })
  })
})

describe('changing a code, and back', () => {
  it('only what changes goes to Shopify; the rest stays; undo puts it back', async () => {
    const old = shopA.add({ title: 'TEN', percentage: 0.1, products: [gid(11), gid(31)], subtotal: '50.00', startsAt: '2026-11-30T23:00:00.000Z', endsAt: '2027-01-15T10:30:15.000Z', once: true, used: 3 })
    const answer = await asked({ action: 'change', discount: 'ten', percent: 15, products: ['JACKET', 'WAX'], minimumPieces: 2, lastDay: '2027-01-31' })
    expect(answer.preview.changes).toEqual({
      'TEN: a buyer gets': { from: '10 % off 2 products (Giacca Prova, Stivali Prova)', to: '15 % off 2 products (Giacca Prova, Cera Prova)' }, 'TEN: now also on': { to: 'Cera Prova' }, 'TEN: no longer on': { to: 'Stivali Prova' },
      'TEN: last day': { from: '15 Jan, 11:30', to: '31 Jan' }, 'TEN: for an order from': { from: '€50.00', to: 'any sum' }, 'TEN: from so many pieces on': { from: 'any number', to: '2' },
    })
    expect(answer.preview.summary).toMatch(/^Change the code TEN: a buyer gets 10 % off .* Then: Code TEN: 15 % off/)
    expect(await approve(answer.approvalId)).toMatchObject({ ok: true })
    expect(sent('NexusCodeUpdate')).toEqual([{
      endsAt: '2027-01-31T22:59:59.000Z', minimumRequirement: { subtotal: { greaterThanOrEqualToSubtotal: null }, quantity: { greaterThanOrEqualToQuantity: '2' } },
      customerGets: { value: { percentage: 0.15 }, items: { products: { productsToAdd: [gid(21)], productsToRemove: [gid(31)] } } },
    }])
    const back = await undo(answer.approvalId)
    expect(back.answer.preview.changes['TEN: last day']).toEqual({ from: '31 Jan', to: '15 Jan, 11:30' })
    expect(back.out).toMatchObject({ ok: true })
    // To the second, as it stood.
    expect(shopA.discounts.get(old.n)).toMatchObject({ percentage: 0.1, products: [gid(11), gid(31)], subtotal: '50.00', quantity: null, endsAt: '2027-01-15T10:30:15.000Z', once: true })
  })
  it('from products to everything and back again; from products to collections is a new code', async () => {
    shopA.add({ title: 'TEN', percentage: 0.1, products: [gid(11)] })
    const id = await done({ action: 'change', discount: 'TEN', everything: true })
    expect(sent('NexusCodeUpdate')[0]).toEqual({ customerGets: { items: { all: true } } })
    expect((await undo(id)).out).toMatchObject({ ok: true })
    expect(shopA.byCode('TEN')!.products).toEqual([gid(11)])
    expect(await refusal({ action: 'change', discount: 'TEN', collections: ['Moto'] })).toMatch(/cannot move from products to collections/)
  })
  it('🔴 a yes that is old does not run: somebody changed the code meanwhile', async () => {
    const row = shopA.add({ title: 'TEN', percentage: 0.1 })
    const { approvalId } = await asked({ action: 'change', discount: 'TEN', lastDay: '2027-01-31' })
    row.percentage = 0.4
    expect((await approve(approvalId)).ok).toBe(false)
    expect(shopA.changes()).toEqual([])
    // And an undo does not write over somebody's later change.
    row.percentage = 0.1
    const id = await done({ action: 'change', discount: 'TEN', percent: 20 })
    row.percentage = 0.3
    expect((await call('undo-change', { approvalId: id })).failed).toBe(true)
  })
  it('the days of a code that a person made for nothing can still be changed; to lower a price further cannot; 12.25 % stays 12.25 %', async () => {
    shopA.add({ title: 'FREE', percentage: 1 }); shopA.add({ title: 'TENOFF', amount: { amount: '10.0', each: false } }); shopA.add({ title: 'ODD', percentage: 0.1225, codes: 5 })
    expect((await asked({ action: 'change', discount: 'FREE', lastDay: '2027-01-31' })).preview.gives).toBe('100 % off everything')
    await asked({ action: 'change', discount: 'TENOFF', lastDay: '2027-01-31' })
    expect(await refusal({ action: 'change', discount: 'TENOFF', amountOff: 9 })).toMatch(/costs a buyer nothing/)
    const id = await done({ action: 'change', discount: 'ODD', percent: 7 })
    expect(sent('NexusCodeUpdate')[0]).toEqual({ customerGets: { value: { percentage: 0.07 } } })
    const back = await undo(id)
    expect(back.answer.preview).toMatchObject({ gives: '12.25 % off everything', warnings: expect.arrayContaining(['5 codes belong to this discount: all of them change.']) })
    expect(shopA.byCode('ODD')!.percentage).toBe(0.1225)
  })
  it('says when nothing changes, when it has ended, and what only a person can change', async () => {
    shopA.add({ title: 'TEN', percentage: 0.1, usageLimit: 100, used: 40 }); shopA.add({ title: 'OVER', percentage: 0.1, endsAt: '2026-12-20T00:00:00Z' }); shopA.add({ title: 'Always', auto: true, percentage: 0.05 }); shopA.add({ title: 'DUE', type: 'Bxgy' }); shopA.add({ title: 'VIP', percentage: 0.1, context: 'DiscountCustomers' })
    const cases: Array<[Row, RegExp]> = [
      [{ action: 'change', discount: 'TEN', percent: 10 }, /TEN is like this already/], [{ action: 'change', discount: 'TEN' }, /Say what changes/], [{ action: 'change', discount: 'TEN', code: 'NEW', percent: 5 }, /keeps its name/], [{ action: 'change', percent: 5 }, /Name the code/],
      [{ action: 'change', discount: 'OVER', percent: 5 }, /OVER has ended/], [{ action: 'change', discount: 'DUE', lastDay: '2027-01-31' }, /a person changes it in Shopify/], [{ action: 'change', discount: 'TEN', freeShipping: true }, /cannot turn from free shipping/],
      [{ action: 'change', discount: 'TEN', lastDay: '2026-12-01' }, /over already.*To stop the code, use end/], [{ action: 'end', discount: 'TEN', lastDay: '2027-01-31' }, /end changes nothing else/],
    ]
    for (const [args, words] of cases) expect(await refusal(args), JSON.stringify(args)).toMatch(words)
    const id = String([...shopA.discounts.values()].find((d) => d.auto)!.n)
    expect(await refusal({ action: 'end', discount: id })).toMatch(/“Always” is an automatic discount.*a person changes it in Shopify/)
    expect((await asked({ action: 'change', discount: 'TEN', timesInTotal: 30 })).preview.warnings.join(' ')).toMatch(/used 40 times already: with 30 times in total nobody can use it any more/)
    expect((await asked({ action: 'change', discount: 'VIP', percent: 5 })).preview.warnings.join(' ')).toMatch(/only some named customers: that stays/)
  })
})

describe('end, start again, delete', () => {
  it('🔴 a brake that was asked for ends the code also when somebody changed it meanwhile', async () => {
    const row = shopA.add({ title: 'TEN', percentage: 0.1 })
    const { approvalId } = await asked({ action: 'end', discount: 'TEN' })
    row.percentage = 0.5; row.endsAt = '2027-03-01T00:00:00Z'
    expect(await approve(approvalId)).toMatchObject({ ok: true })
    expect((await read({ discount: 'TEN' })).discount.state).toBe('ended')
  })
  it('ends at once; undo starts it again with the days it had', async () => {
    shopA.add({ title: 'TEN', percentage: 0.1, startsAt: '2026-11-30T23:00:00.000Z', endsAt: '2027-01-15T22:59:59.000Z', used: 7 })
    const id = await done({ action: 'end', discount: 'TEN' })
    expect((await read({ discount: 'TEN' })).discount).toMatchObject({ state: 'ended' })
    expect(await refusal({ action: 'end', discount: 'TEN' })).toMatch(/has ended already/)
    const back = await undo(id)
    expect(back.answer.preview).toMatchObject({ summary: 'Start the code TEN again. Code TEN: 10 % off everything, 1 Dec to 15 Jan.', used: 7 })
    expect(back.out).toMatchObject({ ok: true })
    expect((await read({ discount: 'TEN' })).discount).toMatchObject({ state: 'works', firstDay: '2026-12-01', lastDay: '2027-01-15' })
    expect(shopA.changes()).toEqual(['NexusCodeDeactivate', 'NexusCodeUpdate'])
  })
  it('🔴 a store where the days alone do not bring it back: pressed on, and the last day set once more', async () => {
    shopA.daysBringBack = false
    const row = shopA.add({ title: 'TEN', percentage: 0.1, endsAt: '2026-12-20T00:00:00Z', off: true })
    await done({ action: 'start-again', discount: 'TEN', lastDay: '2027-01-15' })
    expect(shopA.changes()).toEqual(['NexusCodeUpdate', 'NexusCodeActivate', 'NexusCodeUpdate'])
    expect(row).toMatchObject({ off: false, endsAt: '2027-01-15T22:59:59.000Z' })
    // Pressed on, and then the store does not answer: the person must know that it runs without its last day.
    Object.assign(row, { off: true, endsAt: '2026-12-20T00:00:00.000Z' })
    const { approvalId } = await asked({ action: 'start-again', discount: 'TEN', lastDay: '2027-01-20' })
    const real = shopA.graphql, admin = await import('../../shopify/admin-client.js')
    let updates = 0
    vi.mocked(admin.shopifyAdmin).mockImplementation(async () => ({ domain: 'x', graphql: (async (q: string, v: Record<string, unknown>) => { if (q.includes('mutation NexusCodeUpdate') && ++updates === 2) shopA.fault = { op: 'NexusCodeUpdate', how: 'lost-before' }; return real(q, v) }) as never }))
    try { await approve(approvalId); expect((await call('approval-status', { approvalId })).answer).toMatchObject({ partlyRun: expect.stringMatching(/The code TEN works again, but its days are not set/) }) }
    finally { vi.mocked(admin.shopifyAdmin).mockImplementation(async (accountId: string) => ({ graphql: stores.get(accountId)!.graphql, domain: 'x' })) }
  })
  it('start again needs its last day, and nothing else; an offer of an app stays with a person', async () => {
    shopA.add({ title: 'OVER', percentage: 0.1, endsAt: '2026-12-20T00:00:00Z' }); shopA.add({ title: 'APP', type: 'App', endsAt: '2026-12-20T00:00:00Z' }); shopA.add({ title: 'FREE', percentage: 1, endsAt: '2026-12-20T00:00:00Z' }); shopA.add({ title: 'ON', percentage: 0.1 })
    expect(await refusal({ action: 'start-again', discount: 'OVER' })).toMatch(/Say its new last day/)
    expect(await refusal({ action: 'start-again', discount: 'OVER', lastDay: '2026-12-27' })).toMatch(/is over already/)
    expect(await refusal({ action: 'start-again', discount: 'OVER', lastDay: null, percent: 5 })).toMatch(/only sets the days/)
    expect(await refusal({ action: 'start-again', discount: 'APP', lastDay: null })).toMatch(/a person starts it again in Shopify/)
    expect(await refusal({ action: 'start-again', discount: 'FREE', lastDay: null })).toMatch(/100 % off is a free thing/)
    expect(await refusal({ action: 'start-again', discount: 'ON', lastDay: null })).toMatch(/works already/)
  })
  it('“buy some, get some” can be ended here, and started again with its days', async () => {
    shopA.add({ title: 'DUE', type: 'Bxgy', endsAt: '2027-01-15T22:59:59.000Z' })
    const id = await done({ action: 'end', discount: 'DUE' })
    const { out } = await undo(id)
    expect(out, JSON.stringify(out)).toMatchObject({ ok: true })
    expect(sent('NexusBuyGetCodeDays')).toEqual([{ endsAt: '2027-01-15T22:59:59.000Z' }])
  })
  it('undo of a new code deletes it when nobody used it, and ends it when somebody did', async () => {
    const free = await done(ESTATE), used = await done({ ...ESTATE, code: 'USED' })
    const gone = await undo(free)
    expect(gone.answer.preview).toMatchObject({ does: 'delete', summary: expect.stringMatching(/Delete the code ESTATE10 for good.*used by nobody/) })
    expect(shopA.byCode('ESTATE10')).toBeNull()
    shopA.byCode('USED')!.used = 2
    const ended = await undo(used)
    expect(ended.answer.preview).toMatchObject({ does: 'end', summary: expect.stringMatching(/^The code was used 2 times, so it is not deleted\. End the code USED/) })
    expect(ended.out).toMatchObject({ ok: true })
    expect((await read({ discount: 'USED' })).discount.state).toBe('ended')
  })
  it('a deleted code can be made again as it was; one with something only Shopify can set cannot', async () => {
    await done({ ...ESTATE, products: ['JACKET'], minimumPieces: 2, worksWith: ['free-shipping'] })
    const answer = await asked({ action: 'delete', discount: 'ESTATE10' })
    expect(answer.preview.warnings[0]).toMatch(/does not come back/)
    await approve(answer.approvalId)
    expect((await undo(answer.approvalId)).out).toMatchObject({ ok: true })
    expect((await read({ discount: 'ESTATE10' })).discount).toMatchObject({ state: 'planned', percent: 10, minimumPieces: 2, worksWith: ['free-shipping'], firstDay: '2027-01-01', lastDay: '2027-01-15', timesInTotal: 100, oncePerBuyer: true, products: [{ sku: 'JACKET' }] })
    shopA.add({ title: 'VIP', percentage: 0.1, context: 'DiscountCustomers' })
    const vip = await done({ action: 'delete', discount: 'VIP' })
    expect((await call('undo-change', { approvalId: vip })).answer.error).toMatch(/something that only Shopify can set/)
  })
  it('a code goes in one plan with other steps, with one yes', async () => {
    shopA.add({ title: 'OLD', percentage: 0.1 })
    const { answer } = await call('submit-change-plan', { title: 'January', steps: [{ tool: 'set-shop-discount', args: ESTATE }, { tool: 'set-shop-discount', args: { action: 'end', discount: 'OLD' } }] })
    expect(answer, JSON.stringify(answer)).toMatchObject({ status: 'waiting_for_approval' })
  })
})

describe('what a fresh reader broke (30 December 2026)', () => {
  const together = { productDiscounts: true, orderDiscounts: true, shippingDiscounts: true }
  const ALONG = { ...ESTATE, worksWith: ['product-discounts', 'order-discounts', 'free-shipping'] }
  it('🔴 1a: an old automatic discount behind many newer codes is named; when there are too many to look at, that is said', async () => {
    shopA.add({ title: 'Always 20', auto: true, percentage: 0.2, combines: together, startsAt: '2020-01-01T00:00:00Z' })
    shopA.add({ title: 'VECCHIO', percentage: 0.3, combines: together, startsAt: '2020-01-01T00:00:00Z' })
    for (let i = 0; i < 230; i++) shopA.add({ title: `NEW${i}`, percentage: 0.1 })
    const { preview } = await asked(ALONG)
    expect(preview.worksTogetherWith).toEqual(expect.arrayContaining([expect.stringContaining('“Always 20” (by itself, no code): 20 % off everything'), expect.stringContaining('Code VECCHIO: 30 % off everything')]))
    expect(preview.warnings.join(' ')).toMatch(/It works together with 2 other discounts/)
    expect(preview.warnings.join(' ')).not.toMatch(/Not all/)
    for (let i = 0; i < 1000; i++) shopA.add({ title: `MANY${i}`, percentage: 0.1 })
    const many = await asked({ ...ALONG, code: 'X2' })
    expect(many.preview.worksTogetherWith.join()).toContain('Always 20')
    expect(many.preview.warnings.join(' ')).toMatch(/Not all codes were looked at/)
  })
  it('🔴 1b: a discount made between the ask and the yes, or one that gives more since, stops the run and is named; one that went does not', async () => {
    const auto = shopA.add({ title: 'Always 5', auto: true, percentage: 0.05, combines: together })
    const one = await asked(ALONG), two = await asked({ ...ALONG, code: 'X2' }), three = await asked({ ...ALONG, code: 'X3' })
    const late = shopA.add({ title: 'LATE', percentage: 0.5, combines: together })
    expect(await approve(one.approvalId)).toMatchObject({ ok: false, error: expect.stringMatching(/^Not changed: since this was asked, .*works together with it.*Code LATE: 50 % off everything/) })
    shopA.discounts.delete(late.n); auto.percentage = 0.4
    expect(await approve(two.approvalId)).toMatchObject({ ok: false, error: expect.stringMatching(/“Always 5” .*40 % off everything/) })
    shopA.discounts.delete(auto.n)
    expect(shopA.changes()).toEqual([])
    expect(await approve(three.approvalId)).toMatchObject({ ok: true })
  })
  it('🔴 1c: of two codes of one plan that work together only the first is made; a sale of the same plan is not in the prices, and that is said', async () => {
    const { answer } = await call('submit-change-plan', { title: 'January', steps: [{ tool: 'set-shop-discount', args: ALONG }, { tool: 'set-shop-discount', args: { ...ALONG, code: 'POSTA', percent: undefined, freeShipping: true, worksWith: ['order-discounts'], lastDay: '2027-01-31' } }] })
    expect(JSON.stringify(answer)).toContain('A sale that is asked for in the same plan is not in these prices.')
    await approve(answer.approvalId)
    const { runPlan } = await import('../change-plan.service.js')
    await inside(() => runPlan(answer.approvalId))
    const steps: Row[] = await inside(() => db().agentPlanStep.findMany({ where: { approvalId: answer.approvalId }, orderBy: { position: 'asc' } })) as Row[]
    expect(steps.map((s: Row) => s.status)).toEqual(['done', 'failed'])
    expect(steps[1].reason).toMatch(/works together with it.*Code ESTATE10/)
    expect(shopA.byCode('POSTA')).toBeNull()
  })
  it('a discount that is over before the first day, or starts after the last one, is not together with it', async () => {
    shopA.add({ title: 'BEFORE', percentage: 0.1, combines: together, endsAt: '2026-12-30T00:00:00Z' }); shopA.add({ title: 'AFTER', percentage: 0.1, combines: together, startsAt: '2027-02-01T00:00:00Z' })
    expect((await asked(ALONG)).preview.worksTogetherWith).toEqual([])
  })
  it('🔴 2: a percent has two digits after the point: 99.99996 is 100, and 33.33333 goes in and comes back as 33.33', async () => {
    expect(await refusal({ ...ESTATE, percent: 99.99996 })).toMatch(/100 % off is a free thing/)
    await done({ ...ESTATE, percent: 33.33333 })
    expect(sent('NexusCodeCreate')[0].customerGets.value).toEqual({ percentage: 0.3333 })
    expect((await read({ discount: 'ESTATE10' })).discount.percent).toBe(33.33)
    expect(await refusal({ ...ESTATE, code: 'X2', percent: undefined, amountOff: 0.004 })).toMatch(/at least one cent/)
  })
  it('🔴 3: the days are set and Shopify does not press it on: said as it is, with a record', async () => {
    shopA.daysBringBack = false
    shopA.add({ title: 'TEN', percentage: 0.1, endsAt: '2026-12-20T00:00:00Z', off: true })
    const { approvalId } = await asked({ action: 'start-again', discount: 'TEN', lastDay: '2027-01-31' })
    shopA.fault = { op: 'NexusCodeActivate', how: 'refused' }
    await approve(approvalId)
    const told = (await call('approval-status', { approvalId })).answer
    expect(told.partlyRun).toMatch(/The new days of TEN are set \(last day 31 Jan\), but it does not work yet: Shopify refused it: Unexpected internal error/)
    expect(told.partlyRun).not.toMatch(/Nothing was changed/)
    expect(await inside(() => db().agentChange.findFirst({ where: { approvalId } }))).toMatchObject({ after: { lastDay: '2027-01-31' } })
  })
  it('🔴 4: a code on more products than can be read, or on single sizes, put on everything: the preview says that it cannot be undone, and undo refuses', async () => {
    const many = Array.from({ length: 300 }, (_, i) => ({ id: gid(1000 + i), title: `P ${i}` }))
    shopA.products.push(...many)
    shopA.add({ title: 'BIG', percentage: 0.1, products: many.map((p) => p.id) }); shopA.add({ title: 'SIZES', percentage: 0.1, products: [], variants: 2 })
    for (const code of ['BIG', 'SIZES']) {
      const { approvalId, preview } = await asked({ action: 'change', discount: code, everything: true })
      expect(preview.warnings.join(' '), code).toMatch(/cannot be undone here/)
      const out = await approve(approvalId)
      expect(out, JSON.stringify(out)).toMatchObject({ ok: true })
      expect((await call('undo-change', { approvalId })).answer.error, code).toMatch(/A person sets it in Shopify/)
      expect(shopA.byCode(code)!.products, code).toBeNull()
    }
    // Another change of such a code can be undone: the products are not touched.
    shopA.add({ title: 'BIG2', percentage: 0.1, products: many.map((p) => p.id) })
    const id = await done({ action: 'change', discount: 'BIG2', percent: 20 })
    expect((await undo(id)).out).toMatchObject({ ok: true })
    expect(shopA.byCode('BIG2')).toMatchObject({ percentage: 0.1, products: expect.arrayContaining([gid(1299)]) })
  })
  it('🔴 6: with several codes the limit is for each of them, and all of them together are the uses', async () => {
    shopA.add({ title: 'VIP-1', percentage: 0.1, codes: 5, usageLimit: 100, used: 120 })
    expect((await read({ discount: 'VIP-1' })).discount).toMatchObject({ moreCodes: 4, timesInTotal: 100, timesCountFor: 'each code', says: expect.stringMatching(/each of its 5 codes 100 times\.$/) })
    const { preview } = await asked({ action: 'change', discount: 'VIP-1', timesInTotal: 50 })
    expect(preview.changes).toHaveProperty('VIP-1: how often each code')
    expect(preview.summary).toMatch(/each of its 5 codes 50 times/)
    expect(preview.warnings.join(' ')).not.toMatch(/nobody can use it any more/)
  })
  it('🔴 7: the person reads every product and collection of the code, up to 20 names', async () => {
    const many = Array.from({ length: 23 }, (_, i) => ({ id: gid(2000 + i), title: `Name ${i}` }))
    shopA.products.push(...many)
    const { preview } = await asked({ ...ESTATE, products: many.slice(0, 10).map((p) => p.id) })
    expect(preview.changes.Products).toEqual({ to: many.slice(0, 10).map((p) => p.title).join(', ') })
    expect((await asked({ ...ESTATE, products: many.map((p) => p.id) })).preview.changes.Products.to).toMatch(/^Name 0, Name 1, .*Name 19 and 3 more$/)
    expect((await asked({ ...ESTATE, collections: ['Moto', 'Moto Estate'] })).preview.changes.Collections).toEqual({ to: 'Moto, Moto Estate' })
  })
  it('🔴 9: free shipping to named countries and the rest of the world: said, and lost by no change and no undo', async () => {
    const row = shopA.add({ title: 'POSTA', type: 'FreeShipping', countries: ['IT', 'DE'], restOfWorld: true })
    expect((await read({ discount: 'POSTA' })).discount.says).toMatch(/free shipping to DE, IT and the rest of the world/)
    const id = await done({ action: 'change', discount: 'POSTA', countries: ['IT', 'DE', 'FR'] })
    expect(row).toMatchObject({ countries: ['IT', 'DE', 'FR'], restOfWorld: true })
    expect((await undo(id)).out).toMatchObject({ ok: true })
    expect(row).toMatchObject({ countries: ['IT', 'DE'], restOfWorld: true })
    // Every country is named: a seventh one is no "and 1 more".
    expect((await asked({ action: 'change', discount: 'POSTA', countries: ['IT', 'DE', 'FR', 'ES', 'AT', 'BE', 'NL', 'PL'] })).preview.changes['POSTA: a buyer gets'].to).toBe('free shipping to AT, BE, DE, ES, FR, IT, NL, PL and the rest of the world')
    const less = await done({ action: 'change', discount: 'POSTA', restOfWorld: false })
    expect(row.restOfWorld).toBe(false)
    expect((await undo(less)).out).toMatchObject({ ok: true })
    expect(row).toMatchObject({ countries: ['IT', 'DE'], restOfWorld: true })
  })
  it('🔴 10: a high percent that makes something free is refused with its percent', async () => {
    await inside(async () => { await db().channelListing.updateMany({ where: { productId: 'wax' }, data: { price: '0.10', priceOverride: '0.10' } }) }); forgetPrices()
    try { expect(await refusal({ ...ESTATE, percent: 96 })).toMatch(/With 96 % off, one product costs a buyer nothing \(“Test wax” costs €0\.10\).*Take a smaller percent/) }
    finally { await inside(async () => { await db().channelListing.updateMany({ where: { productId: 'wax' }, data: { price: '8.00', priceOverride: '8.00' } }) }) }
  })
})

describe('days and prices, worked out', () => {
  it('🔴 a day stays a day where midnight is missing or comes twice', () => {
    for (const [day, zone] of [['2027-03-14', 'America/Havana'], ['2027-11-06', 'America/Havana'], ['2027-03-28', 'Asia/Beirut'], ['2027-04-30', 'Africa/Cairo'], ['2027-09-05', 'America/Santiago'], ['2027-03-27', 'America/Nuuk'], ['2027-03-28', 'Atlantic/Azores'], ['2027-10-30', 'Atlantic/Azores']]) {
      for (const edge of ['first', 'last'] as const) expect([day, zone, edge, textOf(momentOf(day, zone, edge), zone, edge)]).toEqual([day, zone, edge, day])
    }
  })

  it('a day is a day of the store, on every date of the year, and the text comes back', () => {
    for (const [text, zone, first, last] of [
      ['2027-01-15', 'Europe/Rome', '2027-01-14T23:00:00.000Z', '2027-01-15T22:59:59.000Z'], ['2027-07-15', 'Europe/Rome', '2027-07-14T22:00:00.000Z', '2027-07-15T21:59:59.000Z'],
      // The clock changes that night: the day has 23 and 25 hours.
      ['2027-03-28', 'Europe/Rome', '2027-03-27T23:00:00.000Z', '2027-03-28T21:59:59.000Z'], ['2027-10-31', 'Europe/Rome', '2027-10-30T22:00:00.000Z', '2027-10-31T22:59:59.000Z'], ['2027-01-01', 'America/New_York', '2027-01-01T05:00:00.000Z', '2027-01-02T04:59:59.000Z'],
    ] as const) {
      expect([momentOf(text, zone, 'first').toISOString(), momentOf(text, zone, 'last').toISOString()]).toEqual([first, last])
      expect([textOf(first, zone, 'first'), textOf(last, zone, 'last')]).toEqual([text, text])
    }
    expect(momentOf('2027-07-15 18:30', 'Europe/Rome', 'last').toISOString()).toBe('2027-07-15T16:30:00.000Z')
    expect(textOf('2027-07-15T16:30:05.000Z', 'Europe/Rome', 'first')).toBe('2027-07-15 18:30:05')
  })
  it('the price of one piece in the smallest order that the code allows', () => {
    const s = { percent: null, amountOff: null, onEachPiece: false, freeShipping: false, minimumSum: null, minimumPieces: null, firstDay: null, lastDay: null }
    expect(withCode(9999, { ...s, percent: 10 })).toBe(8999)
    expect(withCode(5000, { ...s, amountOff: 10 })).toBe(4000)
    expect(withCode(5000, { ...s, amountOff: 10, minimumSum: 100 })).toBe(4500) // half of the order
    expect(withCode(5000, { ...s, amountOff: 10, minimumPieces: 2 })).toBe(4500)
    expect(withCode(5000, { ...s, amountOff: 10, onEachPiece: true, minimumSum: 100 })).toBe(4000)
    expect(withCode(5000, { ...s, freeShipping: true })).toBe(5000)
  })
})
