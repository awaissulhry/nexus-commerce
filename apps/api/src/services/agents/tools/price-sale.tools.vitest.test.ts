/**
 * Claude and the sales (price-sales, set-price-sale) — on real SQL (PGlite, production schema and policies), through Claude's own door
 * (runToolForClaude), the Approvals page's functions and the commit; the clock and the sender carry the price into a made-up Shopify store that keeps
 * it (test-support/shop-variants.ts). The heart of it:
 *
 *   A BUYER NEVER SEES ANOTHER PRICE BEFORE A PERSON SAID YES, also while "Claude's changes need no approval" is on; ending a sale may go by itself.
 *   What was shown is what runs: a price that moved since refuses the run. After the sale and after an undo the store is as it was.
 *
 * The clock is set: 1 March 2027, noon in Rome. Two approvals at the same moment: sales/sale-race-postgres.vitest.test.ts. Invented data only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { queueDetail } from '../../agent-fleet/approval-queue.service.js'
import { MasterPriceService } from '../../master-price.service.js'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { shopVariants } from '../../../test-support/shop-variants.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

vi.setConfig({ testTimeout: 90_000, hookTimeout: 180_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../../../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, agentPlanQueue: null, buyerMessageSendQueue: {}, addJobSafely: vi.fn(async () => ({ enqueued: false })),
}))
const { shop, client } = shopVariants()
vi.mock('../../shopify/admin-client.js', async (original) => ({ ...await original<object>(), shopifyAdmin: () => client.shopifyAdmin(), shopifyAdminReader: () => client.shopifyAdminReader() }))
vi.mock('../../outbound-enqueue.js', async (original) => ({ ...await original<object>(), fireOutboundJobs: vi.fn(async () => undefined) }))

import { commitScheduledApproval, decideFleetApproval } from '../../agent-fleet/approval-inbox.service.js'
import { resolveRequest } from '../../agent-fleet/approval-target.js'
import type { McpPrincipal } from '../../mcp/mcp-auth.js'
import { runToolForClaude } from '../../mcp/mcp-tool-call.js'
import outboundSyncService from '../../outbound-sync.service.js'
import { resetSaleWindowColumnCache } from '../../pim/sale-window.js'
import { forgetPrices } from '../../pricing/prices/prices-read.js'
import { tickSales } from '../../pricing/sales/sale-write.js'
import { __resetShopifyPublishGateForTests } from '../../shopify-publish-gate.service.js'
import { callTool, type UserPrincipal } from '../call-tool.js'
import { getTool } from '../tool-registry.js'

type Row = Record<string, any>
const A = LEGACY_WORKSPACE_ID
const business = { workspaceId: A, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client
const NOW = new Date('2027-03-01T12:00:00+01:00')
const rome = (day: string, time: string) => new Date(`${day}T${time}:00+01:00`)
const EVERYTHING = new Set<string>([...Object.values(FEATURES), ...Object.values(FIELDS)])
const NO_MONEY = new Set([...EVERYTHING].filter((right) => !right.startsWith('financials.')))
const people = { owner: '', helper: '' }
const accounts: Row = {}
let nameA = '', n = 100

const claude = (permissions = EVERYTHING, isOwner = true): McpPrincipal => ({
  kind: 'user', userId: people.owner, label: 'owner', permissions: { isOwner, permissions }, workspace: business, business: { id: A, name: nameA }, via: 'claude', oauthGrantId: 'grant-sale', scopes: ['nexus.read', 'nexus.write', 'nexus.run'],
}) as unknown as McpPrincipal
const person = (permissions = EVERYTHING, isOwner = true): UserPrincipal => ({ kind: 'user', userId: people.owner, label: 'owner', permissions: { isOwner, permissions }, workspace: business, via: 'app' })
async function call(tool: string, args: Row, who = claude()): Promise<{ failed: boolean; answer: Row }> {
  forgetPrices()
  const result = await runToolForClaude(who, getTool(tool)!, { ...args, ...(getTool(tool)!.readOnly ? {} : { business: nameA }) })
  return { failed: !!result.isError, answer: JSON.parse((result.content as Array<{ text: string }>).map((b) => b.text).join('')) }
}
const refusedWith = async (args: Row, words: RegExp) => { const { failed, answer } = await call('set-price-sale', args); expect(failed, JSON.stringify(answer)).toBe(true); expect(answer.error).toMatch(words); expect(answer.error).toMatch(/Nothing was queued\.$/) }
const read = async (args: Row = {}, who = claude()) => { const { failed, answer } = await call('price-sales', args, who); expect(failed, JSON.stringify(answer)).toBe(false); return answer }
async function asked(args: Row, tool = 'set-price-sale'): Promise<Row> {
  const { failed, answer } = await call(tool, args)
  expect(failed, JSON.stringify(answer)).toBe(false)
  expect(answer.approvalId, JSON.stringify(answer)).toBeTruthy()
  return answer
}
async function commit(approvalId: string): Promise<Row> {
  await inside(() => db().agentApproval.update({ where: { id: approvalId }, data: { executeAfter: new Date(Date.now() - 1000) } }))
  forgetPrices()
  return inside(() => commitScheduledApproval(approvalId)) as Promise<Row>
}
async function approve(approvalId: string): Promise<Row> {
  const parked = await inside(() => decideFleetApproval({ id: approvalId, decision: 'approve', actor: person() }))
  return parked.ok ? commit(approvalId) : (parked as Row)
}
/** Every line of the card on the Approvals page, as the person who decides reads it. */
const card = async (approvalId: string) => JSON.stringify(((await inside(() => queueDetail(approvalId, person() as never))) as unknown as { allChanges: Row[] }).allChanges)
const master = (productId: string, price: number) => inside(() => new MasterPriceService(db() as never).update(productId, price, { actor: 'person' } as never))
const changeOf = (approvalId: string) => inside(() => db().agentChange.findFirstOrThrow({ where: { approvalId } })) as Promise<Row>
/** Claude asks, a person says yes, it runs. Answers the sale. */
async function done(args: Row, tool = 'set-price-sale'): Promise<{ approvalId: string; saleId: string; change: Row }> {
  const { approvalId } = await asked(args, tool), out = await approve(approvalId)
  expect(out, JSON.stringify(out)).toMatchObject({ ok: true, status: 'executed' })
  const change = await inside(() => db().agentChange.findFirst({ where: { approvalId } })) as Row | null
  return { approvalId, saleId: change?.after?.saleId, change: change! }
}
const undo = async (change: Row) => done({ changeId: change.id }, 'undo-change')
const noApproval = (on: boolean) => inside(async () => { await db().agentAutonomy.deleteMany({}); if (on) await db().agentAutonomy.create({ data: { claudeNoApprovalAt: new Date(), claudeNoApprovalBy: 'owner' } as never }) })
/** The clock of Nexus, then the sender: nobody is at a page. */
const clock = (at: Date) => inside(async () => { vi.setSystemTime(at); await tickSales(at); vi.setSystemTime(new Date(at.getTime() + 31_000)); await outboundSyncService.processPendingSyncs() })

async function sells(sku: string, over: Row = {}, store: [string, string | null] = ['100.00', null]) {
  const ids = shop.add(++n, sku, ...store)
  return inside(async () => {
    const product = await db().product.create({ data: { sku, name: `${sku} jacket`, basePrice: 100, costPrice: 20, totalStock: 7, ...over } as never })
    const listing = await db().channelListing.create({ data: { productId: product.id, channel: 'SHOPIFY', marketplace: 'GLOBAL', region: 'GLOBAL', channelMarket: 'SHOPIFY_GLOBAL', channelConnectionId: accounts.SHOPIFY, listingStatus: 'ACTIVE', isPublished: true, externalListingId: ids.shopifyProductId, price: 100, followMasterPrice: true, platformAttributes: ids } as never })
    return { productId: product.id, listingId: listing.id }
  })
}
const elsewhere = (productId: string, channel: string, marketplace: string, over: Row = {}) => inside(() => db().channelListing.create({ data: { productId, channel, marketplace, region: marketplace, channelMarket: `${channel}_${marketplace}`, channelConnectionId: accounts[channel], listingStatus: 'ACTIVE', isPublished: true, externalListingId: `ITEM-${++n}`, price: 100, followMasterPrice: true, ...over } as never }))
const march = { action: 'make', name: 'March', how: 'percent', value: 20, firstDay: '2027-03-03', lastDay: '2027-03-05', where: ['SHOPIFY:GLOBAL'] }

beforeAll(async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('nothing may leave the machine') }))
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  database = await formulaDatabase()
  const client = database.client
  await database.db.exec('ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceStart" DATE; ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceEnd" DATE;')
  resetSaleWindowColumnCache()
  const role = (await client.role.findFirst({ where: { key: 'OWNER' } })) ?? (await client.role.create({ data: { key: 'OWNER', name: 'Owner', description: 'test', isSystem: true, permissions: [] } }))
  const user = await client.userProfile.create({ data: { email: `${randomUUID()}@example.test`, status: 'active', displayName: 'owner' } })
  people.owner = user.id
  await client.userRole.create({ data: { userId: user.id, roleId: role.id } })
  const membership = await client.workspaceMembership.create({ data: { workspaceId: A, userId: user.id, status: 'active' } })
  await client.workspaceMemberRole.create({ data: { membershipId: membership.id, roleId: role.id } })
  nameA = (await client.workspace.findUniqueOrThrow({ where: { id: A } })).name
  await inside(async () => {
    for (const [channel, code, currency] of [['SHOPIFY', 'GLOBAL', 'EUR'], ['AMAZON', 'IT', 'EUR'], ['AMAZON', 'UK', 'GBP'], ['EBAY', 'IT', 'EUR'], ['ETSY', 'GLOBAL', 'EUR']]) await db().marketplace.create({ data: { channel, code, name: code === 'IT' ? 'Italy' : code, currency, vatRate: 22, region: 'EU', language: 'en', languages: ['en'] } as never })
    await db().fxRate.create({ data: { fromCurrency: 'EUR', toCurrency: 'GBP', rate: 0.8, asOf: new Date('2027-02-28') } as never })
    for (const channel of ['SHOPIFY', 'AMAZON', 'EBAY', 'ETSY']) accounts[channel] = (await db().channelConnection.create({ data: { channelType: channel, accountLabel: channel, isActive: true, isPrimary: true } as never })).id
  })
}, 180_000)
afterAll(async () => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); await database?.close() })
beforeEach(async () => {
  vi.setSystemTime(NOW)
  vi.unstubAllEnvs()
  vi.stubEnv('NEXUS_OAUTH_ISSUER', 'https://web.example.test'); vi.stubEnv('NEXUS_ENABLE_SHOPIFY_PUBLISH', 'true'); vi.stubEnv('SHOPIFY_PUBLISH_MODE', 'live'); vi.stubEnv('NEXUS_EBAY_MARKDOWN_LIVE', '1')
  shop.reset(); __resetShopifyPublishGateForTests()
  await inside(async () => {
    await db().agentChange.deleteMany({}); await db().agentApproval.deleteMany({}); await db().agentRun.deleteMany({}); await db().agentAutonomy.deleteMany({}); await db().agentTool.deleteMany({})
    await db().priceSale.deleteMany({}); await db().outboundSyncQueue.deleteMany({}); await db().priceChangeEvent.deleteMany({}); await db().channelListing.deleteMany({}); await db().product.deleteMany({})
  })
})

describe('🔴 a sale from the ask to the store and back', () => {
  it('Claude asks, a person says yes, the clock puts it in and takes it back; undo of nothing is needed', async () => {
    await sells('T-JKT-M'); await sells('T-JKT-L', {}, ['100.00', '130.00'])
    const answer = await asked({ ...march, products: ['T-JKT-M', 'T-JKT-L'] })
    expect(answer.preview).toMatchObject({
      action: 'make', summary: 'Makes the sale “March”: 20 % off, 2 prices of 2 products on Shopify, 3 Mar to 5 Mar.',
      changes: { 'T-JKT-M on Shopify': { from: '€100.00', to: '€80.00 beside €100.00 crossed out (20 % off)' }, 'T-JKT-L on Shopify': { from: '€100.00' } }, totals: { prices: 2, products: 2, stayOut: 0 },
      warnings: ['The store has a crossed-out price of its own: T-JKT-L €130.00. During the sale buyers see the one of the sale; after it the old one is back.'],
      youKeep: expect.arrayContaining([expect.stringMatching(/^T-JKT-M on Shopify: €\d+\.\d\d \(\d+(\.\d)? %\)$/)]),
      places: [{ where: 'Shopify', prices: 2, how: expect.stringMatching(/Nobody has to be at a page/) }], days: { first: '2027-03-03', last: '2027-03-05', clock: expect.stringContaining('Europe/Rome') },
    })
    expect(answer.preview).not.toHaveProperty('staysOut')
    expect(await inside(() => db().priceSale.count())).toBe(0)
    expect(await approve(answer.approvalId)).toMatchObject({ ok: true, status: 'executed' })
    expect(await inside(() => db().priceSale.findFirstOrThrow({}))).toMatchObject({ name: 'March', source: 'CLAUDE', createdBy: people.owner, endedAt: null })
    const planned = (await read({ when: 'planned' })).sales[0]
    expect(planned).toMatchObject({ kind: 'sale', name: 'March', when: 'planned', gives: '20 % off', prices: '€80.00 (before €100.00; lowest of the 30 days before €100.00)', days: 'begins in 2 days', where: ['Shopify'], canDo: ['end', 'change', 'move'] })

    await clock(rome('2027-03-02', '23:55'))
    expect([shop.buyerSees('T-JKT-M'), shop.buyerSees('T-JKT-L')]).toEqual(['100.00', '100.00 (was 130.00)'])
    await clock(rome('2027-03-03', '00:05'))
    expect([shop.buyerSees('T-JKT-M'), shop.buyerSees('T-JKT-L')]).toEqual(['80.00 (was 100.00)', '80.00 (was 100.00)'])
    const detail = await read({ saleId: planned.saleId })
    expect(detail).toMatchObject({ pricesInIt: 2, sale: { when: 'running', days: 'day 1 of 3', canDo: ['end', 'change', 'move'] }, lines: [{ sku: 'T-JKT-L' }, { sku: 'T-JKT-M', before: '€100.00', salePrice: '€80.00', lowestOf30DaysBefore: '€100.00', state: 'on', buyersSeeInTheStore: '€80.00 beside €100.00 crossed out' }].sort() })
    expect(detail.lines[0]).not.toHaveProperty('notAsInNexus')
    await clock(rome('2027-03-06', '00:05'))
    expect([shop.buyerSees('T-JKT-M'), shop.buyerSees('T-JKT-L')]).toEqual(['100.00', '100.00 (was 130.00)'])
    expect((await read()).sales[0]).toMatchObject({ when: 'ended', state: 'Every price is back', canDo: ['make (a new sale with new days)'] })
  })

  it('"end" and its undo: the store is back at once, and on sale again after the yes', async () => {
    await sells('T-END')
    const { saleId } = await done({ ...march, firstDay: '2027-03-01', products: ['T-END'] })
    await clock(rome('2027-03-01', '12:10'))
    expect(shop.buyerSees('T-END')).toBe('80.00 (was 100.00)')
    const end = await asked({ action: 'end', saleId })
    expect(end.preview).toMatchObject({ summary: 'Ends sale “March” now: 1 price goes back.', changes: { 'T-END on Shopify': { from: '€80.00 beside €100.00 crossed out', to: '€100.00' } } })
    expect(await approve(end.approvalId)).toMatchObject({ ok: true })
    await clock(rome('2027-03-01', '12:20'))
    expect(shop.buyerSees('T-END')).toBe('100.00')
    expect((await read()).sales[0]).toMatchObject({ when: 'ended', canDo: ['start-again'] })
    const again = await asked({ changeId: (await changeOf(end.approvalId)).id }, 'undo-change')
    expect(again.preview).toMatchObject({ action: 'start-again', summary: 'Starts the sale “March” again, with the prices it had: 1 price of 1 product on Shopify, until 5 Mar.' })
    expect(await approve(again.approvalId)).toMatchObject({ ok: true })
    await clock(rome('2027-03-01', '12:30'))
    expect(shop.buyerSees('T-END')).toBe('80.00 (was 100.00)')
    // And the undo of the making ends it.
    await undo(await changeOf(again.approvalId))
    await clock(rome('2027-03-01', '12:40'))
    expect(shop.buyerSees('T-END')).toBe('100.00')
    // Another sale took the price since (buyers paid 80 today, so it must be lower): the old one does not come back beside it.
    await done({ ...march, name: 'Other', value: 30, products: ['T-END'] })
    await refusedWith({ action: 'start-again', saleId }, /T-END: Already in "Other" until 5 Mar\. Make a new sale for the others\./)
  })

  it('somebody changed the price in the store itself during the sale: the answer says what buyers really see', async () => {
    await sells('T-TOUCHED')
    const { saleId } = await done({ ...march, firstDay: '2027-03-01', products: ['T-TOUCHED'] })
    await clock(rome('2027-03-01', '12:10'))
    ;[...shop.variants.values()][0].price = '85.00'
    expect((await read({ saleId })).lines).toEqual([expect.objectContaining({ salePrice: '€80.00', buyersSeeInTheStore: '€85.00 beside €100.00 crossed out', notAsInNexus: 'Nexus has €80.00' })])
  })
})

describe('🔴 who must say yes', () => {
  it('with "no approval" on: a new, a changed, a moved and a restarted sale wait for a person; an end runs by itself', async () => {
    await sells('T-LOCK')
    await noApproval(true)
    const make = await asked({ ...march, products: ['T-LOCK'] })
    const waits = async (approvalId: string) => { const row = await inside(() => db().agentApproval.findUniqueOrThrow({ where: { id: approvalId } })); return row.status === 'pending' && row.executeAfter === null }
    expect(await waits(make.approvalId)).toBe(true)
    expect(await inside(() => db().priceSale.count())).toBe(0)
    expect(await approve(make.approvalId)).toMatchObject({ ok: true })
    const { id: saleId } = await inside(() => db().priceSale.findFirstOrThrow({}))
    for (const args of [{ action: 'change', saleId, value: 30 }, { action: 'move', saleId, lastDay: '2027-03-09' }]) expect(await waits((await asked(args)).approvalId), JSON.stringify(args)).toBe(true)
    const end = await asked({ action: 'end', saleId })
    expect(await inside(() => db().agentApproval.findUniqueOrThrow({ where: { id: end.approvalId } }))).toMatchObject({ decisionVia: 'no-approval' })
    expect(await commit(end.approvalId)).toMatchObject({ ok: true, status: 'executed' })
    expect(await waits((await asked({ action: 'start-again', saleId })).approvalId)).toBe(true)
  })

  it('a person without the right to change prices is offered the reading only, and reads what they may not do', async () => {
    await sells('T-READ'); await done({ ...march, products: ['T-READ'] })
    const reader = claude(new Set([FEATURES.aiRun, FEATURES.pricingView]), false)
    const answer = await read({}, reader)
    expect(answer).toMatchObject({ note: expect.stringContaining('the right to change prices'), sales: [{ name: 'March' }] })
    expect(answer.sales[0]).not.toHaveProperty('canDo')
    expect(answer.sales[0]).not.toHaveProperty('lowestMargin')
    expect(JSON.stringify(await call('set-price-sale', { ...march, products: ['T-READ'] }, reader).catch((error: Error) => error.message))).toMatch(/pricing\.edit/)
  })
})

describe('what stays out, and prices that are too low', () => {
  it('🔴 under all costs and 15 %: it goes only when the ask says so, and stands first; who may not see money reads no cost, margin or floor', async () => {
    await sells('T-GOOD'); await sells('T-LOW', { costPrice: 62 }); await sells('T-WALL', { minPrice: 90 })
    const args = { ...march, products: ['T-GOOD', 'T-LOW', 'T-WALL'] }
    const { answer: without } = await call('set-price-sale', args)
    expect(Object.keys(without.preview.changes)).toEqual(['T-GOOD on Shopify'])
    expect(without.preview.staysOut).toEqual(expect.arrayContaining([
      { price: 'T-LOW on Shopify', why: 'This price does not cover all costs and 15 %. It goes only with alsoUnderFloor: true.' }, { price: 'T-WALL on Shopify', why: 'It is under the lowest price of this product.' },
    ]))
    expect(without.preview.lowInDetail).toEqual(expect.arrayContaining([expect.stringMatching(/^T-LOW on Shopify: You (keep|lose) €/), expect.stringMatching(/^T-WALL on Shopify: Under the floor of €90\.00 €90\.00 would do\.$/)]))
    const { answer: withLow } = await call('set-price-sale', { ...args, alsoUnderFloor: true })
    expect(withLow.preview.warnings[0]).toBe('1 price goes out under a floor or at a loss: T-LOW on Shopify: This price does not cover all costs and 15 %.')
    expect(Object.keys(withLow.preview.changes)).toEqual(expect.arrayContaining(['T-GOOD on Shopify', 'T-LOW on Shopify']))
    expect(withLow.preview.staysOut).toHaveLength(1)

    const plain = (await inside(() => callTool(person(NO_MONEY, false), 'set-price-sale', { ...args, alsoUnderFloor: true }))).visible.preview as Row
    expect(plain).not.toHaveProperty('youKeep'); expect(plain).not.toHaveProperty('lowInDetail')
    expect(plain.warnings[0]).toContain('does not cover all costs')
    expect(JSON.stringify(plain)).not.toMatch(/€90|You keep|You lose|€62/)
    // The list, too: that a running sale is under its floor is told by its cost.
    await done({ ...args, firstDay: '2027-03-01', products: ['T-LOW'], alsoUnderFloor: true })
    expect((await read()).sales[0]).toMatchObject({ state: 'Live on 1', underTheFloor: 'You said yes to this on 1 Mar', lowestMargin: expect.stringMatching(/^-?\d+(\.\d)? % \(T-LOW jacket, Shopify\)$/) })
    const less = (await read({}, claude(NO_MONEY, false))).sales[0]
    expect(less).toMatchObject({ state: 'Live on 1', prices: expect.stringContaining('€80.00') })
    expect(less).not.toHaveProperty('underTheFloor'); expect(less).not.toHaveProperty('lowestMargin')
    // The person who decides reads the low price first.
    expect(resolveRequest('set-price-sale', {}, withLow.preview, { masterCurrency: 'EUR' }).changes[0]).toEqual({ label: 'Know this', from: null, to: withLow.preview.warnings[0] })
  })

  it('🔴 not lower than the last 30 days is no sale (EU rule); nothing left is refused with the reasons', async () => {
    const { productId } = await sells('T-EU')
    await inside(() => db().priceChangeEvent.createMany({ data: [[12, 100, 75], [9, 75, 100]].map(([days, oldPrice, newPrice]) => ({ productId, sku: 'T-EU', channel: 'SHOPIFY', marketplace: 'GLOBAL', oldPrice, newPrice, currency: 'EUR', source: 'MANUAL_OVERRIDE', reason: 'test', changedAt: new Date(NOW.getTime() - days * 86_400_000) })) as never }))
    await refusedWith({ ...march, products: ['T-EU'] }, /No price would be in this sale\. T-EU on Shopify: Not lower than the last 30 days: €75\.00/)
    const { answer } = await call('set-price-sale', { ...march, value: 40, products: ['T-EU'] })
    expect(answer.preview.changes['T-EU on Shopify'].to).toBe('€60.00 beside €75.00 crossed out (20 % off)')
    expect(answer.preview.warnings).toContain('Buyers read less than 40 % off for T-EU (20 %): it was cheaper in the 30 days before, and by the EU rule that is the old price they may read.')
  })

  it('many places: each one its own way, by hand is said, other money stays out, an own price for one product', async () => {
    const { productId } = await sells('T-MANY'); await sells('T-OWN')
    await elsewhere(productId, 'AMAZON', 'IT'); await elsewhere(productId, 'AMAZON', 'UK', { price: 90, priceOverride: 90, followMasterPrice: false }); await elsewhere(productId, 'ETSY', 'GLOBAL')
    const args = { ...march, how: 'amount', value: 10, currency: 'EUR', products: ['T-MANY', 'T-OWN'], where: ['SHOPIFY', 'AMAZON', 'ETSY:GLOBAL'], ownPrices: [{ product: 'T-OWN', price: 79.9 }] }
    const { answer } = await call('set-price-sale', args)
    expect(answer.preview.changes).toMatchObject({ 'T-MANY on Shopify': { to: '€90.00 beside €100.00 crossed out (10 % off)' }, 'T-MANY on Amazon Italy': { to: '€90.00 (10 % off)' }, 'T-OWN on Shopify': { to: '€79.90 beside €100.00 crossed out (20 % off)' } })
    expect(answer.preview.staysOut).toEqual([{ price: 'T-MANY on Amazon UK', why: 'Sells in GBP, not in EUR' }])
    expect(answer.preview.warnings).toContain('Etsy: no app can make a sale there. Nexus only reminds you, and a person does it by hand.')
    expect(answer.preview.places.map((p: Row) => p.where)).toEqual(['Amazon Italy', 'Shopify', 'Etsy'])
    await inside(() => db().product.create({ data: { sku: 'T-NOWHERE', name: 'nowhere', basePrice: 10 } as never }))
    expect((await call('set-price-sale', { ...args, products: ['T-OWN', 'T-NOWHERE'] })).answer.preview.warnings).toEqual(['1 price was typed one by one: T-OWN on Shopify €79.90.', 'T-NOWHERE: no price at these places, so not in the sale.'])
    await refusedWith({ ...args, currency: undefined }, /sell in EUR and GBP\. Say the currency of the amount/)
  })

  it('what cannot be understood is refused in plain words', async () => {
    await sells('T-ASK')
    const args = { ...march, products: ['T-ASK'] }
    await refusedWith({ ...args, products: ['T-ASK', 'NO-SUCH'] }, /This business has no product “NO-SUCH”/)
    await refusedWith({ ...args, where: ['EBAY:DE'] }, /Nothing of this business sells at “EBAY:DE”\. It sells at: SHOPIFY:GLOBAL \(Shopify\)/)
    await refusedWith({ ...args, firstDay: '2027-02-27' }, /A sale cannot begin before today/)
    await refusedWith({ ...args, lastDay: '2027-03-02' }, /last day must not be before the first/)
    await refusedWith({ ...args, how: 'price', value: 9.999 }, /at most two decimals/)
    await refusedWith({ ...args, value: undefined }, /Say how much/)
    await refusedWith({ ...args, saleId: 'x' }, /A new sale has no id yet/)
    await refusedWith({ action: 'end', saleId: 'no-such-sale' }, /There is no such sale any more/)
    await refusedWith({ action: 'end' }, /Say which sale/)
  })

  it('the store is switched off, shows another price, or keeps another clock: said before the yes', async () => {
    await sells('T-STORE', {}, ['95.00', null])
    shop.timezone = 'America/New_York'
    const { answer } = await call('set-price-sale', { ...march, products: ['T-STORE'] })
    expect(answer.preview.warnings).toEqual(['The store has other prices than Nexus: T-STORE shows €95.00, Nexus has €100.00. After the sale the price of Nexus goes in.', 'The clock of the store is America/New_York. The days of this sale go by Europe/Rome, the clock of the business.'])
    vi.stubEnv('NEXUS_ENABLE_SHOPIFY_PUBLISH', '')
    expect((await call('set-price-sale', { ...march, products: ['T-STORE'] })).answer.preview.warnings).toEqual([expect.stringMatching(/switched off on this server.*no buyer of the store would see it/)])
  })
})

describe('🔴 the card never hides a price that matters', () => {
  it('25 prices: the typed one, the one under its floor and the one more than half off stand first, by name', async () => {
    const skus = Array.from({ length: 25 }, (_, i) => `Z${String(i + 1).padStart(2, '0')}`)
    for (const sku of skus) await sells(sku, sku === 'Z24' ? { costPrice: 62 } : {})
    const a = await asked({ ...march, products: skus, ownPrices: [{ product: 'Z25', price: 1 }, { product: 'Z23', price: 77 }], alsoUnderFloor: true })
    expect(Object.keys(a.preview.changes).slice(0, 3).sort()).toEqual(['Z23 on Shopify', 'Z24 on Shopify', 'Z25 on Shopify'])
    expect(a.preview).toMatchObject({ morePrices: 5, changes: { 'Z25 on Shopify': { from: '€100.00', to: '€1.00 beside €100.00 crossed out (99 % off)' } } })
    expect(a.preview.warnings).toEqual(expect.arrayContaining([expect.stringMatching(/^2 prices go out under a floor or at a loss: .*Z24 on Shopify/), '1 price is more than half off: Z25 on Shopify €1.00. Check that this is meant.', '2 prices were typed one by one: Z23 on Shopify €77.00, Z25 on Shopify €1.00.']))
    const page = await card(a.approvalId)
    for (const words of ['Z25 on Shopify', '€1.00', 'Z24 on Shopify', 'Z23 on Shopify', '€77.00']) expect(page, words).toContain(words)
  })
  it('60 % off for 30 products: all of them are named, none is behind “more”', async () => {
    const skus = Array.from({ length: 30 }, (_, i) => `H${String(i + 1).padStart(2, '0')}`)
    for (const sku of skus) await sells(sku)
    const a = await asked({ ...march, value: 60, products: skus })
    expect(a.preview).not.toHaveProperty('morePrices')
    const page = await card(a.approvalId)
    for (const sku of skus) expect(page, sku).toContain(sku)
    expect(a.preview.warnings[0]).toMatch(/^30 prices are more than half off: H01 on Shopify €40\.00/)
    // Other days for the same sale: a price that the percent makes is not called typed.
    expect(await approve(a.approvalId)).toMatchObject({ ok: true })
    const { id } = await inside(() => db().priceSale.findFirstOrThrow({}))
    expect((await asked({ action: 'move', saleId: id, lastDay: '2027-03-08' })).preview.warnings.join(' ')).not.toMatch(/typed/)
  })
})

describe('🔴 “end” and “put-back” say and do what buyers will really see', () => {
  it('the master price fell during the sale: “end” shows the price that comes, and the list says that the sale is dearer now', async () => {
    const { productId } = await sells('T-FELL')
    const { saleId } = await done({ ...march, firstDay: '2027-03-01', products: ['T-FELL'] })
    await clock(rome('2027-03-01', '12:10'))
    await master(productId, 70)
    expect((await read()).sales[0].lookAt).toEqual(['T-FELL on Shopify: The price without the sale is €70.00 now: buyers pay more in the sale. End it, or change the price.'])
    const end = await asked({ action: 'end', saleId })
    expect(end.preview.changes).toEqual({ 'T-FELL on Shopify': { from: '€80.00 beside €100.00 crossed out', to: '€70.00' } })
    expect(await approve(end.approvalId)).toMatchObject({ ok: true })
    await clock(rome('2027-03-01', '12:20'))
    expect(shop.buyerSees('T-FELL')).toBe('70.00')
  })
  it('“put-back” with the switch on, while another sale has the price: it says so, and buyers keep the other sale', async () => {
    await sells('T-HELD', {}, ['100.00', '130.00'])
    const a = await done({ ...march, name: 'Old', firstDay: '2027-03-01', products: ['T-HELD'] })
    await clock(rome('2027-03-01', '12:10'))
    await done({ action: 'end', saleId: a.saleId })
    shop.trouble = () => { throw new Error('Shopify request failed (HTTP 402).') }
    await clock(rome('2027-03-01', '12:20'))
    await inside(() => db().outboundSyncQueue.updateMany({ where: { syncStatus: 'FAILED' }, data: { isDead: true, nextRetryAt: null } }))
    await clock(rome('2027-03-01', '12:25'))
    shop.trouble = null; __resetShopifyPublishGateForTests()
    const b = await done({ ...march, name: 'New', value: 40, firstDay: '2027-03-01', lastDay: '2027-03-10', products: ['T-HELD'] })
    vi.setSystemTime(rome('2027-03-01', '12:40')); await inside(() => outboundSyncService.processPendingSyncs())
    expect(shop.buyerSees('T-HELD')).toBe('60.00 (was 100.00)')
    await noApproval(true)
    const back = await asked({ action: 'put-back', saleId: a.saleId })
    expect(back.preview).toMatchObject({ changes: { 'T-HELD on Shopify': { from: 'the price of the sale “New”', to: 'stays: “New” has this price now' } }, summary: expect.stringMatching(/Another sale has it now, so nothing is sent/) })
    expect(await commit(back.approvalId)).toMatchObject({ ok: true, status: 'executed' })
    await clock(rome('2027-03-01', '12:50'))
    expect(shop.buyerSees('T-HELD')).toBe('60.00 (was 100.00)')
    expect((await read({ saleId: b.saleId })).sale.state).toBe('Live on 1')
    expect((await read({ saleId: a.saleId })).sale.canDo).not.toContain('put-back')
  })
})

describe('🔴 the neighbour that would put a sale where no buyer sees it', () => {
  it('set-listing-price refuses a sale price on Shopify and names the right tool; on Amazon it goes', async () => {
    const { productId } = await sells('T-NEXT'); await elsewhere(productId, 'AMAZON', 'IT')
    const sale = (coordinateKey: string) => call('set-listing-price', { productId, action: 'sale', sale: { price: 80, start: '2027-03-03', end: '2027-03-05' }, targets: [{ rowId: productId, coordinateKey }] })
    const shopify = await sale('SHOPIFY:GLOBAL')
    expect(shopify.failed).toBe(true)
    expect(shopify.answer.error).toMatch(/Only Amazon takes a sale price with days\. For this place use set-price-sale/)
    expect((await sale('AMAZON:IT')).answer.approvalId).toBeTruthy()
  })
})

describe('🔴 what was shown is what runs', () => {
  it('a price that moved after the yes refuses the run, and nothing is written; stock that moved does not', async () => {
    const { listingId, productId } = await sells('T-STALE')
    const first = await asked({ ...march, products: ['T-STALE'] })
    await inside(() => db().product.update({ where: { id: productId }, data: { totalStock: 1, costPrice: 21 } }))
    await inside(() => db().channelListing.update({ where: { id: listingId }, data: { version: { increment: 3 } } }))
    expect(await approve(first.approvalId)).toMatchObject({ ok: true })
    await done({ action: 'end', saleId: (await inside(() => db().priceSale.findFirstOrThrow({}))).id })
    const second = await asked({ ...march, products: ['T-STALE'] })
    await inside(() => db().channelListing.update({ where: { id: listingId }, data: { price: 90, priceOverride: 90, followMasterPrice: false } }))
    expect(await approve(second.approvalId)).not.toMatchObject({ status: 'executed' })
    expect(await inside(() => db().priceSale.count({ where: { endedAt: null } }))).toBe(0)
  })
  it('two requests for the same prices: the second one finds them taken', async () => {
    await sells('T-TWICE')
    const [one, two] = [await asked({ ...march, products: ['T-TWICE'] }), await asked({ ...march, name: 'March again', products: ['T-TWICE'] })]
    expect(await approve(one.approvalId)).toMatchObject({ ok: true })
    expect(await approve(two.approvalId)).not.toMatchObject({ status: 'executed' })
    expect(await inside(() => db().priceSale.count())).toBe(1)
    await refusedWith({ ...march, products: ['T-TWICE'] }, /Already in "March" until 5 Mar/)
  })
})

describe('change and move', () => {
  it('a sale that waits: another percent, more products, and undo puts every price back as it was', async () => {
    await sells('T-CH-A'); await sells('T-CH-B')
    const { saleId } = await done({ ...march, products: ['T-CH-A'], ownPrices: [{ product: 'T-CH-A', price: 77 }] })
    const prices = () => inside(async () => (await db().priceSaleLine.findMany({ where: { saleId }, orderBy: { sku: 'asc' } })).map((l) => `${l.sku} ${Number(l.salePrice)}`))
    const change = await asked({ action: 'change', saleId, value: 30, lastDay: '2027-03-07', products: ['T-CH-A', 'T-CH-B'] })
    expect(change.preview).toMatchObject({
      summary: 'Changes the sale “March”, which has not begun: 30 % off, 2 prices of 2 products on Shopify, 3 Mar to 7 Mar.',
      changes: { 'What it gives': { from: '20 % off', to: '30 % off' }, 'Last day': { from: '5 Mar', to: '7 Mar' }, Products: { from: '1 size' }, 'T-CH-A on Shopify': { from: '€100.00', to: '€70.00 beside €100.00 crossed out (30 % off)' } },
    })
    expect(await approve(change.approvalId)).toMatchObject({ ok: true })
    expect(await prices()).toEqual(['T-CH-A 70', 'T-CH-B 70'])
    const back = await undo(await changeOf(change.approvalId))
    expect(await prices()).toEqual(['T-CH-A 77'])
    expect(await inside(() => db().priceSale.findUniqueOrThrow({ where: { id: back.saleId } }))).toMatchObject({ id: saleId, name: 'March', lastDay: new Date('2027-03-05') })
    // Words written by hand cannot bring an undo in.
    await refusedWith({ action: 'change', saleId, changeId: 'made-up' }, /This business has no such change/)
  })

  it('other days keep every price; a sale that runs moves only its last day, and the store keeps the sale until then', async () => {
    await sells('T-MV')
    const { saleId } = await done({ ...march, products: ['T-MV'], ownPrices: [{ product: 'T-MV', price: 77 }] })
    const move = await done({ action: 'move', saleId, firstDay: '2027-03-02', lastDay: '2027-03-04' })
    await clock(rome('2027-03-02', '00:05'))
    expect(shop.buyerSees('T-MV')).toBe('77.00 (was 100.00)')
    await refusedWith({ action: 'change', saleId, value: 30 }, /This sale runs\. Its last day and its name can change/)
    await refusedWith({ action: 'move', saleId, value: 30, lastDay: '2027-03-09' }, /“move” takes no value/)
    const longer = await asked({ action: 'move', saleId, lastDay: '2027-03-06' })
    expect(longer.preview).toMatchObject({ summary: 'The sale “March” runs now. It runs longer: until 6 Mar. Its prices stay.', changes: { 'Last day': { from: '4 Mar', to: '6 Mar' } } })
    expect(await approve(longer.approvalId)).toMatchObject({ ok: true })
    await clock(rome('2027-03-05', '00:05'))
    expect(shop.buyerSees('T-MV')).toBe('77.00 (was 100.00)')
    await clock(rome('2027-03-07', '00:05'))
    expect(shop.buyerSees('T-MV')).toBe('100.00')
    // Its first day is over: the old days do not come back, and the answer says why.
    expect((await call('undo-change', { changeId: move.change.id })).answer.error).toMatch(/changed since|has ended|There is no such sale|waits or runs/i)
  })
})

describe('put-back, and what is no sale of its own', () => {
  it('🔴 the store refused the old price: the list says it, "put-back" sends it once more, and buyers have it', async () => {
    await sells('T-BACK')
    const { saleId } = await done({ ...march, firstDay: '2027-03-01', products: ['T-BACK'] })
    await clock(rome('2027-03-01', '12:10'))
    await done({ action: 'end', saleId })
    shop.trouble = () => { throw new Error('Shopify request failed (HTTP 402). The store is locked.') }
    vi.setSystemTime(rome('2027-03-01', '12:20'))
    await inside(async () => { await outboundSyncService.processPendingSyncs(); await db().outboundSyncQueue.updateMany({ where: { syncStatus: 'FAILED' }, data: { isDead: true, nextRetryAt: null } }) })
    await clock(rome('2027-03-01', '12:25'))
    expect(shop.buyerSees('T-BACK')).toBe('80.00 (was 100.00)')
    expect((await read()).sales[0]).toMatchObject({ state: '1 price not back', canDo: ['put-back'], lookAt: [expect.stringContaining('The store is locked')] })
    await refusedWith({ action: 'end', saleId }, /Use put-back/)
    shop.trouble = null; __resetShopifyPublishGateForTests()
    const back = await asked({ action: 'put-back', saleId })
    expect(back.preview).toMatchObject({ summary: 'The sale “March” is over, and 1 price is not back. Sends the old price once more.', changes: { 'T-BACK on Shopify': { to: '€100.00' } } })
    expect(await approve(back.approvalId)).toMatchObject({ ok: true })
    await clock(rome('2027-03-01', '12:35'))
    expect(shop.buyerSees('T-BACK')).toBe('100.00')
    await refusedWith({ action: 'put-back', saleId }, /There is nothing to put back/)
  })

  it('a new master price on a later day for three sizes: in the list, taken back as one, and planned again by undo', async () => {
    const family = await inside(() => db().product.create({ data: { sku: 'T-PL', name: 'T-PL jacket', basePrice: 100, isParent: true } as never }))
    const sizes = []
    for (const size of ['S', 'M', 'L']) sizes.push(await sells(`T-PL-${size}`, { parentId: family.id, variantAttributes: { Size: size } }))
    await inside(() => db().scheduledProductChange.createMany({ data: sizes.map((s) => ({ productId: s.productId, kind: 'PRICE', payload: { basePrice: 110 }, scheduledFor: rome('2027-03-10', '00:00') })) as never }))
    const rows = (await read({ when: 'planned' })).sales
    expect(rows).toEqual([expect.objectContaining({ kind: 'a new master price on a later day', gives: 'new master price: €100.00 → €110.00', sizes: 3, canDo: ['end', 'schedule-price-change for another price or day'] })])
    const { saleId } = rows[0], end = await done({ action: 'end', saleId })
    const waiting = () => inside(() => db().scheduledProductChange.count({ where: { status: 'PENDING' } }))
    expect(await waiting()).toBe(0)
    await undo(end.change)
    expect(await waiting()).toBe(3)
  })

  it('a sale typed on an Amazon listing: ended like the others, and undo starts it again', async () => {
    const { productId } = await sells('T-TYPED')
    const listing = await elsewhere(productId, 'AMAZON', 'IT', { salePrice: 70 })
    await inside(() => db().$executeRawUnsafe(`UPDATE "ChannelListing" SET "salePriceStart" = '2027-02-27', "salePriceEnd" = '2027-03-20' WHERE id = '${listing.id}'`))
    const row = (await read({ search: 't-typed' })).sales[0]
    expect(row).toMatchObject({ kind: 'a sale typed on the product', prices: '€70.00 (before €100.00)', canDo: ['end'] })
    const end = await done({ action: 'end', saleId: row.saleId })
    const price = async () => Number((await inside(() => db().channelListing.findUniqueOrThrow({ where: { id: listing.id } }))).salePrice)
    expect(await price()).toBe(0)
    await undo(end.change)
    expect(await price()).toBe(70)
  })
})
