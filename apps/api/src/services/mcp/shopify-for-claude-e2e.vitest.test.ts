/**
 * Round 37 — Claude does the work of the Shopify store, end to end: the MCP SDK's own client over HTTP → the real /mcp route with the API's own
 * hooks and the real OAuth tokens → the real tools → real SQL (PGlite, production schema and policies), with two businesses and a made-up
 * store for each, that keeps what it is told (test-support/shop-with-*.ts). Only the calls to Shopify and to the review app are made up.
 *
 * What it proves:
 *   · every tool of the round is offered, and says itself what it is
 *   · with "Claude's changes need no approval" ON nothing a buyer sees goes into the store without a person; a brake does
 *   · one yes runs once, also when it is pressed twice; a no runs never
 *   · one plan with a text, a sale, a collection and a code: one yes, and the store holds all of it
 *   · the store of business A never hears of business B, and B reads and changes nothing of A
 *   · a read-only connection asks for nothing; a store that is held on this server hears nothing
 *   · where somebody lives is in no record when the request is over
 * Invented data only. Days are counted from the day of the run; no line of it holds a date.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import cookie from '@fastify/cookie'
import { generateSecret, generateSync } from 'otplib'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { shopWithCollections } from '../../test-support/shop-with-collections.js'
import { shopWithDiscounts } from '../../test-support/shop-with-discounts.js'
import { shopWithProducts, type StoreProduct } from '../../test-support/shop-with-products.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

vi.setConfig({ testTimeout: 90_000, hookTimeout: 180_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, agentPlanQueue: null, buyerMessageSendQueue: {},
  addJobSafely: vi.fn(async () => ({ enqueued: false })),
}))
vi.mock('../product-read-cache.service.js', async (original) => ({ ...(await original<object>()), productReadCacheService: { refresh: vi.fn(), refreshMany: vi.fn(), refreshInTransaction: vi.fn() } }))
vi.mock('../pim/readiness-index.service.js', async () => (await import('../../test-support/readiness-module-mock.js')).readinessModuleMock(vi.fn()))
vi.mock('../outbound-enqueue.js', async (original) => ({ ...(await original<object>()), fireOutboundJobs: vi.fn(async () => undefined) }))

/** The one store of a business: its products, its codes and its collections, behind one door, as Shopify is. */
function madeUpStore(name: string) {
  const parts = { products: shopWithProducts(), discounts: shopWithDiscounts({ name, language: 'it' }), collections: shopWithCollections({ name, language: 'it', languages: ['it', 'en'] }) }
  const calls: Array<{ op: string; change: boolean }> = []
  const graphql = async (query: string, variables: Record<string, unknown> = {}) => {
    const op = /(?:query|mutation)\s+(\w+)/.exec(query)?.[1] ?? '?'
    calls.push({ op, change: /^\s*mutation\b/.test(query) })
    for (const part of [parts.discounts, parts.collections]) {
      try { return await part.graphql(query, variables) } catch (error) { if (!/The made-up store does not know/.test(String(error))) throw error }
    }
    return parts.products.graphql(query, variables)
  }
  return { ...parts, calls, changes: () => calls.filter((one) => one.change).map((one) => one.op), graphql }
}
const at = vi.hoisted(() => ({ stores: new Map<string, { graphql: (query: string, variables?: Record<string, unknown>) => Promise<unknown> }>() }))
vi.mock('../shopify/admin-client.js', async (original) => ({
  ...(await original<object>()),
  shopifyAdmin: async (accountId: string) => { const store = at.stores.get(accountId); if (!store) throw new Error('no such store'); return { graphql: store.graphql, domain: `${accountId}.myshopify.com` } },
  shopifyAdminReader: async (accountId: string) => { const store = at.stores.get(accountId); if (!store) throw new Error('no such store'); return { domain: `${accountId}.myshopify.com`, grantedScopes: [], read: async (query: string, variables?: Record<string, unknown>) => ({ data: await store.graphql(query, variables), errors: [], cost: null }) } },
}))

import { Client, InsufficientScopeError, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { __test as cryptoTest } from '../../lib/crypto.js'
import { __stepUpTest } from '../../lib/auth/step-up.js'
import { generateToken } from '../../lib/auth/tokens.js'
import { financialFilterHook } from '../../lib/auth/field-filter.js'
import { rbacHook } from '../../lib/auth/rbac-hook.js'
import { workspaceHook } from '../../lib/workspace-hook.js'
import mcpRoutes from '../../routes/mcp.routes.js'
import { commitScheduledApproval, decideFleetApproval, runApprovalMaintenance } from '../agent-fleet/approval-inbox.service.js'
import { queueDetail } from '../agent-fleet/approval-queue.service.js'
import { setNoApproval } from '../agents/claude-trust.service.js'
import type { UserPrincipal } from '../agents/call-tool.js'
import { getTool } from '../agents/tool-registry.js'
import { __toolRateTest } from '../agents/tool-rate.js'
import { registerClient } from '../oauth/oauth-clients.js'
import { consent, exchangeCode } from '../oauth/oauth-server.js'
import outboundSyncService from '../outbound-sync.service.js'
import { forgetPrices } from '../pricing/prices/prices-read.js'
import { tickSales } from '../pricing/sales/sale-write.js'
import { connectReviewApp } from '../reviews/review-app-connection.service.js'
import { __resetShopifyPublishGateForTests } from '../shopify-publish-gate.service.js'
import { __mcpRateTest } from './mcp-rate.js'

type Row = Record<string, any>
const A = LEGACY_WORKSPACE_ID, B = 'claude_shopify_bravo'
const API = 'https://api.example.test', CALLBACK = 'https://claude.ai/api/mcp/auth_callback'
const ALL = [...Object.values(FEATURES), ...Object.values(FIELDS)] as string[]
const READS = ['shopify-changes', 'price-sales', 'shop-discounts', 'shop-collections']
const CHANGES = ['send-shopify-changes', 'set-price-sale', 'set-shop-discount', 'set-shop-collection', 'set-order-address', 'reply-to-review']
const HOME = { name: 'Nora Neumann', street: 'Neuweg 22', postalCode: '80331', city: 'Newburg', phone: '+49 89 5550002' }

let app: FastifyInstance
let url = '', secret = '', person = ''
const names: Record<string, string> = { [A]: '', [B]: 'Bravo shop business' }
const tokens: Record<string, string> = { a: '', aReadOnly: '', b: '' }
const store: Record<string, ReturnType<typeof madeUpStore>> = {}
const shop: Record<string, string> = {}
const wire = { reviews: [] as string[] }
let n = 0
const db = () => database.client
const as = <T>(workspaceId: string, work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: person, membershipId: null, roleKeys: ['OWNER'] }, work)
const owner = (workspaceId = A) => ({ kind: 'user', userId: person, label: 'Olga Owner', permissions: { isOwner: true, permissions: new Set(ALL) }, workspace: { workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, via: 'app' }) as unknown as UserPrincipal
/** A day of the store, so many days from now. */
const day = (from: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date(Date.now() + from * 86_400_000))

/** Sign in and swap the code, as Claude does. */
async function connect(name: string, scopes: string[], workspaceId: string): Promise<string> {
  const client = String((await registerClient({ client_name: name, redirect_uris: [CALLBACK] })).client_id), pkce = generateToken(32)
  const { redirectTo } = await consent({
    userId: person, decision: 'approve', workspaceId, scopes, code: generateSync({ secret }),
    params: { response_type: 'code', client_id: client, redirect_uri: CALLBACK, code_challenge: createHash('sha256').update(pkce).digest('base64url'), code_challenge_method: 'S256', state: 's', scope: 'nexus.read nexus.write nexus.run', resource: `${API}/mcp` },
  })
  __stepUpTest.reset()
  return (await exchangeCode({ grant_type: 'authorization_code', code: new URL(redirectTo).searchParams.get('code') ?? undefined, code_verifier: pkce, client_id: client, redirect_uri: CALLBACK })).access_token
}
async function claude<T>(token: string, work: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ name: 'shopify-e2e', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { authProvider: { token: async () => token }, onInsufficientScope: 'throw' }))
  try { return await work(client) } finally { await client.close() }
}
/** One tools/call over the wire, and what Claude gets. */
async function call(name: string, args: Row = {}, workspaceId = A): Promise<{ isError: boolean; answer: Row; said: string }> {
  forgetPrices()
  const change = getTool(name)?.readOnly !== true
  const result = await claude(workspaceId === A ? tokens.a : tokens.b, (client) => client.callTool({ name, arguments: { ...args, ...(change ? { business: names[workspaceId] } : {}) } })) as { isError?: boolean; content: Array<{ text: string }> }
  return { isError: !!result.isError, answer: JSON.parse(result.content[0].text), said: result.content[0].text }
}
const read = async (name: string, args: Row = {}, workspaceId = A) => { const out = await call(name, args, workspaceId); expect(out.isError, out.said).toBe(false); return out }
/** Claude asks; the request stands. */
const ask = async (name: string, args: Row, workspaceId = A) => { const out = await call(name, args, workspaceId); expect(out.isError, out.said).toBe(false); expect(out.answer.approvalId, out.said).toBeTruthy(); return out.answer }
/** The stop window is over: what the sweep then does. */
const windowCloses = async (id: string, workspaceId = A) => {
  await as(workspaceId, () => db().agentApproval.update({ where: { id }, data: { executeAfter: new Date(Date.now() - 1000) } }))
  forgetPrices()
  return as(workspaceId, () => commitScheduledApproval(id))
}
/** A person says yes on the Approvals page, and it runs. */
const yes = async (id: string, workspaceId = A) => {
  const said = await as(workspaceId, () => decideFleetApproval({ id, decision: 'approve', actor: owner(workspaceId) }))
  expect(said.ok, said.error).toBe(true)
  const out = await windowCloses(id, workspaceId)
  // A plan is run by the sweep when there is no worker.
  if (out.status === 'executing') await as(workspaceId, () => runApprovalMaintenance())
  return out
}
const done = async (name: string, args: Row, workspaceId = A) => { const { approvalId } = await ask(name, args, workspaceId); const out = await yes(approvalId, workspaceId); expect(out, out.error).toMatchObject({ ok: true }); return approvalId as string }
const switchTo = (on: boolean, workspaceId = A) => as(workspaceId, () => setNoApproval({ userId: person, label: 'Olga Owner', canManage: true }, { noApproval: on }))
/** Everything that is kept about the calls and requests of a business, as one text. */
const kept = (workspaceId = A) => as(workspaceId, async () => JSON.stringify([
  await db().agentRun.findMany({}), await db().agentApproval.findMany({}), await db().agentPlanStep.findMany({}), await db().agentChange.findMany({}), await db().agentExemplar.findMany({}), await db().agentControlAudit.findMany({}), await db().auditLog.findMany({}), await db().eventOutbox.findMany({}),
]))

/** A product that is in the store of this business, with its family in Nexus, linked size by size. */
async function family(sku: string, title: string, workspaceId = A): Promise<{ id: string; product: StoreProduct }> {
  const own = store[workspaceId]
  const product = own.products.add({ title, id: `gid://shopify/Product/${8_000_000 + ++n}`, variants: [{ sku: `${sku}-M`, title: 'M' }, { sku: `${sku}-L`, title: 'L' }] })
  own.discounts.products.push({ id: product.id, title })
  own.collections.product(Number(product.id.split('/').at(-1)), { title, prices: [100] })
  const number = product.id.split('/').at(-1)
  const id = await as(workspaceId, async () => {
    const main = await db().product.create({ data: { sku, name: title, basePrice: '100.00', isParent: true } })
    const row = (productId: string, extra: Row) => db().channelListing.create({ data: { productId, channel: 'SHOPIFY', marketplace: 'GLOBAL', region: 'GLOBAL', channelMarket: 'SHOPIFY_GLOBAL', channelConnectionId: shop[workspaceId], aliasKey: '', listingStatus: 'ACTIVE', isPublished: true, externalListingId: number, price: 100, followMasterPrice: true, ...extra } as never })
    await row(main.id, { platformAttributes: { shopifyProductId: number } })
    for (const variant of product.variants) {
      const child = await db().product.create({ data: { sku: variant.sku, name: `${title} ${variant.title}`, basePrice: '100.00', costPrice: 20, totalStock: 7, parentId: main.id } as never })
      await row(child.id, { platformAttributes: { shopifyProductId: number, variantId: variant.id.split('/').at(-1), inventoryItemId: variant.id.split('/').at(-1), inventoryLocationId: 'gid://shopify/Location/1' } })
    }
    return main.id
  })
  return { id, product }
}
const order = (workspaceId = A) => as(workspaceId, () => db().order.create({ data: { channel: 'SHOPIFY', channelOrderId: `#T-${++n}`, status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '100.00', customerName: 'Tina Altmann', customerEmail: `tina-${n}@example.test`, shippingAddress: { name: 'Tina Altmann', address1: 'Altgasse 77', city: 'Oldstadt', zip: '10115', country_code: 'DE' }, fulfillmentMethod: 'OWN', channelConnectionId: shop[workspaceId] } as never }))
const review = (workspaceId = A) => as(workspaceId, () => db().review.create({ data: { channel: 'SHOPIFY', ingestSource: 'JUDGEME_API', externalReviewId: `7700${++n}`, rating: 2, body: 'Arrived late', authorName: 'Secret Buyer', postedAt: new Date(Date.now() - 86_400_000) } as never }))

beforeAll(async () => {
  vi.stubGlobal('fetch', vi.fn((real: typeof fetch) => async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const to = String(input instanceof Request ? input.url : input)
    if (to.startsWith('http://127.0.0.1')) return real(input, init)
    if (to.startsWith('https://api.judge.me/')) { wire.reviews.push(String(init?.body)); return new Response('{}', { status: 200 }) }
    throw new Error('nothing may leave the machine')
  })(globalThis.fetch))
  database = await formulaDatabase()
  for (const [name, value] of Object.entries({
    NEXUS_MCP_ENABLED: '1', NEXUS_WORKSPACES_ENABLED: '1', NEXUS_MCP_WORKSPACES: undefined, NEXUS_OAUTH_ISSUER: 'https://web.example.test', NEXUS_OAUTH_API_ORIGIN: API, NEXUS_RBAC_MODE: 'enforce', NEXUS_AI_KILL_SWITCH: '',
    NEXUS_CREDENTIAL_ENC_KEY: randomBytes(32).toString('base64'), NEXUS_KMS_KEY_ID: undefined, NEXUS_ENABLE_SHOPIFY_PUBLISH: 'true', SHOPIFY_PUBLISH_MODE: 'live',
  })) vi.stubEnv(name, value as string)
  cryptoTest.resetKeyCache()
  secret = generateSecret()
  const role = await db().role.create({ data: { key: `E2E_${randomUUID().slice(0, 8)}`, name: 'E2E', description: 'test', isSystem: false, permissions: ALL } })
  person = (await db().userProfile.create({ data: { email: `${randomUUID()}@example.test`, status: 'active', displayName: 'Olga Owner', twoFactorEnabledAt: new Date(), twoFactorSecret: secret } })).id
  await db().workspace.create({ data: { id: B, name: names[B], createdByUserId: person, creationKey: randomUUID() } })
  names[A] = (await db().workspace.findUniqueOrThrow({ where: { id: A } })).name
  for (const workspaceId of [A, B]) {
    const member = await db().workspaceMembership.create({ data: { workspaceId, userId: person, status: 'active' } })
    await db().workspaceMemberRole.create({ data: { membershipId: member.id, roleId: role.id } })
    await as(workspaceId, async () => {
      shop[workspaceId] = (await db().channelConnection.create({ data: { channelType: 'SHOPIFY', accountLabel: workspaceId === A ? 'Store Alfa' : 'Store Bravo', isActive: true, isPrimary: true, authStatus: 'connected', externalAccountId: `SHOP-${workspaceId}`, region: `${workspaceId === A ? 'alfa' : 'bravo'}.myshopify.com` } as never })).id
      await db().marketplace.deleteMany({ where: { channel: 'SHOPIFY', code: 'GLOBAL' } })
      await db().marketplace.create({ data: { channel: 'SHOPIFY', code: 'GLOBAL', name: 'Shopify', region: 'GLOBAL', currency: 'EUR', vatRate: 22, language: 'it', languages: ['it', 'en'] } as never })
      expect((await connectReviewApp('JUDGEME', { shopDomain: `${workspaceId === A ? 'alfa' : 'bravo'}.myshopify.com`, apiToken: 'test-token-0123456789' }, 'test')).ok).toBe(true)
    })
  }
  tokens.a = await connect('Claude', ['nexus.read', 'nexus.write', 'nexus.run'], A)
  tokens.aReadOnly = await connect('Claude Code', ['nexus.read'], A)
  tokens.b = await connect('Claude', ['nexus.read', 'nexus.write', 'nexus.run'], B)
  app = Fastify()
  await app.register(cookie)
  app.addHook('preHandler', workspaceHook)
  app.addHook('preHandler', rbacHook)
  app.addHook('preSerialization', financialFilterHook)
  await app.register(mcpRoutes)
  await app.listen({ port: 0, host: '127.0.0.1' })
  url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}/mcp`
}, 180_000)
beforeEach(async () => {
  __toolRateTest.reset(); __mcpRateTest.reset(); __resetShopifyPublishGateForTests()
  vi.stubEnv('NEXUS_ENABLE_SHOPIFY_PUBLISH', 'true')
  wire.reviews.length = 0
  for (const workspaceId of [A, B]) {
    store[workspaceId] = madeUpStore(workspaceId === A ? 'Store Alfa' : 'Store Bravo')
    at.stores.set(shop[workspaceId], store[workspaceId])
    store[workspaceId].collections.channels = [{ id: 'gid://shopify/Publication/1', name: 'Online Store', catalog: null }, { id: 'gid://shopify/Publication/2', name: 'Shop', catalog: null }]
    await as(workspaceId, async () => {
      await db().agentRun.deleteMany({}); await db().agentExemplar.deleteMany({}); await db().agentAutonomy.deleteMany({}); await db().agentTool.deleteMany({}); await db().agentControlAudit.deleteMany({})
      await db().priceSale.deleteMany({}); await db().outboundSyncQueue.deleteMany({}); await db().priceChangeEvent.deleteMany({}); await db().channelListing.deleteMany({}); await db().product.deleteMany({})
    })
  }
})
afterAll(async () => { await app?.close(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); await database?.close() }, 30_000)

/** Nexus reads the list of the store's fields when it is first asked for them; until it is there a draft is refused in words. */
const fieldsKnown = (product: string, workspaceId = A) => vi.waitFor(async () => { const { said, isError } = await call('shopify-content', { product }, workspaceId); expect(isError, said).toBe(false); expect(said).not.toContain('no copy of this store') }, { timeout: 20_000, interval: 250 })

/** One request of each kind that changes what a buyer sees, or where goods go. */
async function everyChange(workspaceId = A): Promise<Array<[string, Row]>> {
  const jacket = await family('T-JACKET', 'Giacca Prova', workspaceId), glove = await family('T-GLOVE', 'Guanto Prova', workspaceId)
  await fieldsKnown(jacket.id, workspaceId)
  await done('set-shopify-content', { product: jacket.id, fields: { vendor: 'Nuova Marca' }, englishMeaning: { vendor: 'New brand' } }, workspaceId)
  store[workspaceId].collections.add({ title: 'Estate', hand: [glove.product.id] })
  store[workspaceId].discounts.add({ title: 'TEN', percentage: 0.1 })
  return [
    ['send-shopify-changes', { products: [jacket.id], inEnglish: 'New brand' }],
    ['set-price-sale', { action: 'make', name: 'Week', how: 'percent', value: 20, firstDay: day(0), lastDay: day(5), products: ['T-JACKET'], where: ['SHOPIFY:GLOBAL'] }],
    ['set-shop-discount', { action: 'create', code: 'ESTATE10', percent: 10, lastDay: day(9), oncePerBuyer: true, englishMeaning: 'SUMMER10' }],
    ['set-shop-discount', { action: 'delete', discount: 'TEN' }],
    ['set-shop-collection', { action: 'create', title: 'Giacche', products: ['T-JACKET'], channels: ['Online Store'], englishMeaning: 'Jackets' }],
    ['set-shop-collection', { action: 'delete', collection: 'Estate' }],
    ['set-order-address', { orderId: (await order(workspaceId)).id, address: HOME }],
    ['reply-to-review', { reviewId: (await review(workspaceId)).id, body: 'Grazie, ci dispiace per il ritardo.', english: 'Thank you, we are sorry for the delay.' }],
  ]
}

describe('what Claude is told', () => {
  it('every tool of the store is offered: the reads read, the changes name their business', async () => {
    const tools = await claude(tokens.a, async (client) => (await client.listTools()).tools)
    const of = (name: string) => tools.find((tool) => tool.name === name)
    for (const name of READS) expect(of(name), name).toMatchObject({ annotations: { readOnlyHint: true } })
    for (const name of CHANGES) expect(of(name), name).toMatchObject({ annotations: { readOnlyHint: false, destructiveHint: true }, inputSchema: { required: expect.arrayContaining(['business']) } })
    // Whoever reads only these words knows that a person decides.
    for (const name of CHANGES) expect(of(name)!.description, name).toMatch(/person/)
  })
})

describe('🔴 "Claude\'s changes need no approval" is on', () => {
  it('nothing that a buyer sees, and no parcel, goes without a person: each request waits and says why, and the store hears no change', async () => {
    const asks = await everyChange()
    await switchTo(true)
    const before = store[A].changes().length
    for (const [name, args] of asks) {
      const answer = await ask(name, args)
      expect(answer.status, `${name} ${args.action ?? ''}`).toBe('waiting_for_approval')
      expect(answer.trust?.why, `${name} ${args.action ?? ''}`).toMatch(/waits for a person/)
      expect(answer.preview.summary, name).toEqual(expect.any(String))
      // The page shows it in words, before a person says yes.
      const card = await as(A, () => queueDetail(answer.approvalId, owner()))
      expect(card!.summary, name).toEqual(expect.any(String))
      expect(card!.allChanges.length, name).toBeGreaterThan(0)
      expect(JSON.stringify([card!.summary, card!.allChanges, card!.target?.name]), name).not.toMatch(/gid:\/\/|NEXUS_|undefined|\[object/)
    }
    await as(A, () => runApprovalMaintenance())
    expect(store[A].changes().slice(before)).toEqual([])
    expect(wire.reviews).toEqual([])
    expect(await as(A, () => db().agentApproval.count({ where: { status: 'pending' } }))).toBe(asks.length)
  })

  it('a brake goes at once with the switch: a sale ends, a code ends, a collection leaves a sales channel', async () => {
    await family('T-JACKET', 'Giacca Prova')
    await done('set-price-sale', { action: 'make', name: 'Week', how: 'percent', value: 20, firstDay: day(0), lastDay: day(5), products: ['T-JACKET'], where: ['SHOPIFY:GLOBAL'] })
    const [sale] = await as(A, () => db().priceSale.findMany({})) as Row[]
    store[A].discounts.add({ title: 'TEN', percentage: 0.1 })
    const summer = store[A].collections.add({ title: 'Estate', hand: [], on: new Map([['gid://shopify/Publication/1', null], ['gid://shopify/Publication/2', null]]) })
    await switchTo(true)
    for (const [name, args] of [
      ['set-price-sale', { action: 'end', saleId: sale.id }], ['set-shop-discount', { action: 'end', discount: 'TEN' }], ['set-shop-collection', { action: 'unpublish', collection: 'Estate', channels: ['Shop'] }],
    ] as Array<[string, Row]>) {
      const answer = await ask(name, args)
      expect(answer, `${name}: ${JSON.stringify(answer.trust)}`).toMatchObject({ status: 'runs_by_rule', trust: { noApproval: true } })
      const out = await windowCloses(answer.approvalId)
      expect(out, `${name}: ${out.error}`).toMatchObject({ ok: true })
    }
    expect(await read('shop-discounts', { discount: 'TEN' }).then(({ said }) => said)).toMatch(/ended/i)
    expect([...summer.on.keys()]).toEqual(['gid://shopify/Publication/1'])
    expect((await read('price-sales', { when: 'running' })).said).not.toContain('"Week"')
  })
})

describe('one yes', () => {
  it('🔴 runs once, also when two processes run it at the same moment; a no runs never', async () => {
    const asks = (await everyChange()).filter(([name]) => name !== 'set-order-address')
    for (const [name, args] of asks) {
      const [{ approvalId }, before] = [await ask(name, args), { store: store[A].changes().length, reviews: wire.reviews.length }]
      expect((await as(A, () => decideFleetApproval({ id: approvalId, decision: 'approve', actor: owner() }))).ok).toBe(true)
      const ends = await Promise.all([windowCloses(approvalId), windowCloses(approvalId)])
      expect(ends.filter((end) => end.ok), `${name} ${args.action ?? ''}: ${ends.map((end) => end.error).join(' | ')}`).toHaveLength(1)
      const told = await read('approval-status', { approvalId })
      expect(told.answer.status, name).toBe('executed')
      // A sale goes into the store by the clock; everything else is there now.
      if (name === 'reply-to-review') expect(wire.reviews.length - before.reviews).toBe(1)
      else if (name !== 'set-price-sale') expect(store[A].changes().length, name).toBeGreaterThan(before.store)
      const after = store[A].changes().length
      expect((await windowCloses(approvalId)).ok).toBe(false)
      expect(store[A].changes().length, `${name} again`).toBe(after)
    }
    expect(store[A].discounts.byCode('ESTATE10')).toMatchObject({ percentage: 0.1, once: true })
    expect(store[A].discounts.byCode('TEN')).toBeNull()
    expect([store[A].collections.named('Giacche')?.title, store[A].collections.named('Estate')]).toEqual(['Giacche', null])
    expect([...store[A].products.products.values()].find((p) => p.title === 'Giacca Prova')!.vendor).toBe('Nuova Marca')

    const { approvalId } = await ask('set-shop-discount', { action: 'create', code: 'NIENTE', percent: 5, lastDay: day(3), englishMeaning: 'NOTHING' })
    expect((await as(A, () => decideFleetApproval({ id: approvalId, decision: 'reject', actor: owner() }))).ok).toBe(true)
    await as(A, () => runApprovalMaintenance())
    expect(store[A].discounts.byCode('NIENTE')).toBeNull()
  })

  it('🔴 one plan with a text, a sale, a collection and a code: one yes; the store holds them, and undo asks for one plan back', async () => {
    const { id, product } = await family('T-JACKET', 'Giacca Prova')
    await fieldsKnown(id)
    await switchTo(true)
    const answer = await ask('submit-change-plan', { title: 'The winter shop', steps: [
      { tool: 'set-shopify-content', args: { product: id, fields: { vendor: 'Nuova Marca' }, englishMeaning: { vendor: 'New brand' } } },
      { tool: 'set-price-sale', args: { action: 'make', name: 'Winter', how: 'percent', value: 20, firstDay: day(0), lastDay: day(5), products: ['T-JACKET'], where: ['SHOPIFY:GLOBAL'] } },
      { tool: 'set-shop-collection', args: { action: 'create', title: 'Inverno', products: ['T-JACKET'], channels: ['Online Store'], englishMeaning: 'Winter' } },
      { tool: 'set-shop-discount', args: { action: 'create', code: 'INVERNO5', percent: 5, lastDay: day(5), englishMeaning: 'WINTER5' } },
    ] })
    expect(answer).toMatchObject({ status: 'waiting_for_approval', plan: { steps: 4 }, trust: { why: expect.stringMatching(/waits for a person/) } })
    expect(store[A].changes()).toEqual([])
    const out = await yes(answer.approvalId)
    expect(out, out.error).toMatchObject({ ok: true })
    const { answer: told } = await read('approval-status', { approvalId: answer.approvalId })
    expect(told.plan.list.map((step: Row) => [step.tool, step.status, step.reason])).toEqual(['set-shopify-content', 'set-price-sale', 'set-shop-collection', 'set-shop-discount'].map((tool) => [tool, 'done', null]))
    expect(store[A].collections.named('Inverno')!.on.has('gid://shopify/Publication/1')).toBe(true)
    expect(store[A].discounts.byCode('INVERNO5')).toMatchObject({ percentage: 0.05 })
    // Undo is one plan too, the newest change first, and a person decides it. Here they say no.
    const back = await ask('undo-change', { approvalId: answer.approvalId })
    expect(back).toMatchObject({ status: 'waiting_for_approval', plan: { steps: 4 } })
    expect(back.preview.steps.map((step: Row) => step.tool)).toEqual(['set-shop-discount', 'set-shop-collection', 'set-price-sale', 'set-shopify-content'])
    expect((await as(A, () => decideFleetApproval({ id: back.approvalId, decision: 'reject', actor: owner() }))).ok).toBe(true)
    expect(store[A].discounts.byCode('INVERNO5')).not.toBeNull()
    // The clock and the sender carry the sale: nobody is at a page.
    await as(A, async () => { await tickSales(new Date()); await db().outboundSyncQueue.updateMany({ data: { holdUntil: null } as never }); await outboundSyncService.processPendingSyncs() })
    expect(product.variants.map((v) => [v.price, v.compareAtPrice])).toEqual([['80.00', '100.00'], ['80.00', '100.00']])
    // The text is a draft until it is sent: that is a request of its own, and it is read back.
    expect(product.vendor).not.toBe('Nuova Marca')
    expect((await read('shopify-changes', { product: 'T-JACKET' })).said).toContain('Nuova Marca')
    await done('send-shopify-changes', { products: ['T-JACKET'], inEnglish: 'New brand' })
    expect(product.vendor).toBe('Nuova Marca')
  })
})

describe('🔴 two businesses', () => {
  it('B reads its own store and nothing of A; what it asks for with the names of A is refused; the store of A hears nothing', async () => {
    await everyChange(A)
    const secretOnes = ['Giacca Prova', 'T-JACKET', 'TEN', 'Estate', 'Nuova Marca']
    const mine = await family('B-BOOT', 'Stivale Bravo', B)
    store[B].discounts.add({ title: 'BRAVO5', percentage: 0.05 }); store[B].collections.add({ title: 'Bravo sale', hand: [mine.product.id] })
    const [theirSale] = await as(A, () => db().priceSale.findMany({})) as Row[]
    const theirOrder = await order(A), theirReview = await review(A)
    const heard = store[A].calls.length
    for (const name of READS) { const { said } = await read(name, {}, B); for (const word of secretOnes) expect(said, `${name}: ${word}`).not.toContain(word) }
    expect((await read('shop-discounts', {}, B)).said).toContain('BRAVO5')
    expect((await read('shop-collections', {}, B)).said).toContain('Bravo sale')
    for (const [name, args] of [
      ['shopify-changes', { product: 'T-JACKET' }], ['shopify-changes', { accountId: shop[A] }], ['shop-discounts', { accountId: shop[A] }], ['shop-discounts', { discount: 'TEN' }], ['shop-collections', { accountId: shop[A] }], ['shop-collections', { collection: 'Estate' }],
      ['send-shopify-changes', { products: ['T-JACKET'] }], ['send-shopify-changes', { products: ['B-BOOT'], accountId: shop[A] }],
      ['set-price-sale', { action: 'make', name: 'X', how: 'percent', value: 10, firstDay: day(0), lastDay: day(2), products: ['T-JACKET'], where: ['SHOPIFY:GLOBAL'] }], ...(theirSale ? [['set-price-sale', { action: 'end', saleId: theirSale.id }]] : []),
      ['set-shop-discount', { action: 'end', discount: 'TEN' }], ['set-shop-discount', { action: 'create', code: 'X5', percent: 5, lastDay: day(2), englishMeaning: 'x', accountId: shop[A] }],
      ['set-shop-collection', { action: 'delete', collection: 'Estate' }], ['set-shop-collection', { action: 'create', title: 'X', products: ['T-JACKET'], englishMeaning: 'x' }], ['set-shop-collection', { action: 'create', title: 'X', products: ['B-BOOT'], englishMeaning: 'x', accountId: shop[A] }],
      ['set-order-address', { orderId: theirOrder.id, address: HOME }], ['reply-to-review', { reviewId: theirReview.id, body: 'Thank you' }],
    ] as Array<[string, Row]>) {
      const out = await call(name, args, B)
      expect(out.isError, `${name} ${JSON.stringify(args)}: ${out.said}`).toBe(true)
      for (const word of ['Giacca Prova', 'Nuova Marca', 'Store Alfa', 'Altmann', 'Arrived late']) expect(out.said, `${name}: ${word}`).not.toContain(word)
    }
    expect(store[A].calls.slice(heard)).toEqual([])
    expect(await as(B, () => db().agentApproval.count({}))).toBe(0)
    // The name of the other business is no way in either.
    const other = await claude(tokens.b, (client) => client.callTool({ name: 'set-shop-discount', arguments: { action: 'end', discount: 'TEN', business: names[A] } })) as { isError?: boolean; content: Array<{ text: string }> }
    expect([other.isError, other.content[0].text]).toEqual([true, expect.stringContaining('This connection works in')])
    expect(store[A].calls.slice(heard)).toEqual([])
  })
})

describe('who may, and when nothing may leave', () => {
  it('a connection that only reads: the reads answer, every change is refused at the door', async () => {
    const asks = await everyChange()
    const before = { store: store[A].changes().length, requests: await as(A, () => db().agentApproval.count({})) }
    await claude(tokens.aReadOnly, async (client) => {
      for (const name of READS) expect((await client.callTool({ name, arguments: {} })).isError ?? false, name).toBe(false)
      for (const [name, args] of asks) await expect(client.callTool({ name, arguments: { ...args, business: names[A] } }), name).rejects.toThrow(InsufficientScopeError)
    })
    expect(store[A].changes()).toHaveLength(before.store)
    expect(await as(A, () => db().agentApproval.count({}))).toBe(before.requests)
  })

  it('the store is held on this server: the tools say so in words, and nothing is sent, also not by a yes from before', async () => {
    const asks = (await everyChange()).filter(([name]) => ['send-shopify-changes', 'set-shop-discount', 'set-shop-collection'].includes(name))
    const { approvalId } = await ask('set-shop-discount', { action: 'create', code: 'PRIMA', percent: 5, lastDay: day(3), englishMeaning: 'BEFORE' })
    const before = store[A].changes().length
    vi.stubEnv('NEXUS_ENABLE_SHOPIFY_PUBLISH', 'false'); __resetShopifyPublishGateForTests()
    for (const [name, args] of asks) {
      const out = await call(name, args)
      const words = out.isError ? out.answer.error : JSON.stringify(out.answer.preview)
      expect(words, name).toMatch(/switched off on this server|dry run|nothing (?:would be|is) sent/i)
      expect(words, name).not.toMatch(/NEXUS_/)
    }
    expect((await yes(approvalId)).ok).toBe(false)
    expect(store[A].changes()).toHaveLength(before)
    expect(store[A].discounts.byCode('PRIMA')).toBeNull()
  })
})

describe('where somebody lives', () => {
  it('🔴 in a plan beside a code: asked, approved, saved in the order, and then in no record; Claude reads that it ran, not where to', async () => {
    const one = await order()
    const answer = await ask('submit-change-plan', { title: `Order ${one.channelOrderId} to Nora Neumann, Neuweg 22`, steps: [{ tool: 'set-order-address', args: { orderId: one.id, address: HOME } }, { tool: 'set-shop-discount', args: { action: 'create', code: 'SCUSA5', percent: 5, lastDay: day(5), englishMeaning: 'SORRY5' } }] })
    const out = await yes(answer.approvalId)
    expect(out, out.error).toMatchObject({ ok: true })
    const told = await read('approval-status', { approvalId: answer.approvalId })
    expect(told.answer.plan.list.map((step: Row) => [step.status, step.reason])).toEqual([['done', null], ['done', null]])
    expect(((await as(A, () => db().order.findUniqueOrThrow({ where: { id: one.id } }))) as Row).shippingAddressOverride).toMatchObject({ addressLine1: 'Neuweg 22', city: 'Newburg' })
    const records = await kept()
    for (const part of ['Neumann', 'Neuweg', '80331', 'Newburg', '5550002', 'Altmann', 'Altgasse', 'Oldstadt', '10115']) { expect(records, part).not.toContain(part); expect(told.said, part).not.toContain(part) }
    // Undo through the wire: back to the address of the shop, and a person decides.
    const { approvalId, status } = await ask('undo-change', { approvalId: answer.approvalId })
    expect(status).toBe('waiting_for_approval')
    expect((await yes(approvalId)).ok).toBe(true)
    expect(((await as(A, () => db().order.findUniqueOrThrow({ where: { id: one.id } }))) as Row).shippingAddressOverride).toBeNull()
  })
})
