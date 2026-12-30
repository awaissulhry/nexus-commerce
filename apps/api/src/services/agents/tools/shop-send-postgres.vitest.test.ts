/**
 * send-shopify-changes on a REAL multi-connection PostgreSQL: two approvals carried out at the same moment, the product page that synchronizes beside
 * one, and a crowd of stock numbers that move the very row the send stands on. Still: EACH CHANGE IS WRITTEN TO THE STORE ONCE, every answer
 * says what is true, and nothing of business B is ever read or sent by business A.
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway PostgreSQL); SKIPS without it. Listed in SUITES of scripts/run-real-postgres-tests.mjs.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { FEATURES as F } from '@nexus/shared/permissions'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../../test-support/concurrent-database.js'
import { shopWithProducts, type ShopWithProducts, type StoreProduct } from '../../../test-support/shop-with-products.js'
import { withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 })
vi.mock('../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../lib/database-context.js')
  let wrapped: Record<string, unknown> | null = null
  return { default: new Proxy({} as Record<string, unknown>, { get: (_t, property) => (wrapped ??= contextualDatabase(database.client as never) as unknown as Record<string, unknown>)[property as string] }) }
})
vi.mock('../../../lib/queue.js', () => ({ outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn(async () => ({ enqueued: false })) }))
// One made-up store for each connected account: a call that reached the wrong one is seen.
const at = vi.hoisted(() => ({ stores: new Map<string, any>() }))
vi.mock('../../shopify/admin-client.js', async (actual) => ({ ...(await actual<typeof import('../../shopify/admin-client.js')>()), shopifyAdmin: async (accountId: string) => ({ graphql: at.stores.get(accountId)!.graphql, domain: 'test.myshopify.com' }) }))

import { applyInformationCells } from '@nexus/shared/shopify-information-editing'
import { informationRegistry } from '@nexus/shared/shopify-information'
import { readInformation } from '../../shopify/information-gateway.js'
import { readLinkedStoreSchema } from '../../shopify/linked-products-gateway.js'
import { advanceLinkedSync, beginLinkedSync, getLinkedWorkspace, previewLinkedWorkspace, saveLinkedWorkspace } from '../../shopify/linked-products.service.js'
import { callTool, executeTool, type UserPrincipal } from '../call-tool.js'

type Data = Record<string, any>
const A = 'nexus_legacy_workspace', B = 'ws-shop-send-b'
const business = (workspaceId: string) => ({ workspaceId, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] })
const inside = <T>(work: () => Promise<T>, workspaceId = A) => withWorkspace(business(workspaceId), work)
const owner = (workspaceId = A): UserPrincipal => ({ kind: 'user', userId: 'test-owner', label: 'Owner', permissions: { isOwner: true, permissions: new Set([F.productsPublish]) }, workspace: business(workspaceId), via: 'claude' })
const db = () => database.client
const NAME = 'send-shopify-changes'
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED

describe.skipIf(!concurrentDatabaseUrl())(`Claude sends to the Shopify store, two at once (needs ${CONCURRENT_PG_ENV})`, () => {
  const shops = { [A]: '', [B]: '' }
  let store: ShopWithProducts
  const scope = (workspaceId = A) => ({ accountId: shops[workspaceId], market: 'GLOBAL' })
  async function family(sku: string, product: StoreProduct, workspaceId = A) {
    return inside(async () => {
      const main = await db().product.create({ data: { sku, name: product.title, basePrice: '100.00', isParent: true } as never })
      const row = (productId: string, extra: Data) => db().channelListing.create({ data: { productId, channel: 'SHOPIFY', marketplace: 'GLOBAL', region: 'GLOBAL', channelMarket: 'SHOPIFY_GLOBAL', channelConnectionId: shops[workspaceId], aliasKey: '', listingStatus: 'ACTIVE', isPublished: true, externalListingId: product.id.split('/').at(-1), ...extra } as never })
      await row(main.id, {})
      const child = await db().product.create({ data: { sku: `${sku}-S`, name: `${product.title} S`, basePrice: '100.00', parentId: main.id } as never })
      await row(child.id, { platformAttributes: { shopifyProductId: product.id.split('/').at(-1), variantId: product.variants[0].id.split('/').at(-1) } })
      return main.id
    }, workspaceId)
  }
  const draft = (productId: string, values: Record<string, string>, workspaceId = A) => inside(async () => {
    const { graphql } = at.stores.get(shops[workspaceId]) as ShopWithProducts, schema = await readLinkedStoreSchema(graphql), workspace = await getLinkedWorkspace(productId, scope(workspaceId)), registry = informationRegistry(schema)
    const { rows } = await readInformation(graphql, workspace.suggestedProductIds, schema)
    const next = applyInformationCells(workspace.draft, Object.entries(values).map(([field, value]) => ({ row: rows[0], field: registry.find((f) => f.id === field)!, value })), rows, false)
    await saveLinkedWorkspace(productId, scope(workspaceId), { draft: next, expectedRevision: workspace.revision }, null)
  }, workspaceId)
  const FIELDS = { vendor: 'New brand', productType: 'New type', handle: 'new-handle', tags: '["one","two"]', 'metafield:PRODUCT:custom.waterproof': 'true' }
  const asked = async (products: string[], workspaceId = A) => { const { visible } = await inside(() => callTool(owner(workspaceId), NAME, { products, inEnglish: 'x' }), workspaceId) as { visible: { ok: boolean; preview?: Data; error?: string } }; expect(visible, visible.error).toMatchObject({ ok: true }); return visible.preview! }
  const run = (preview: Data, products: string[], approvalId: string) => inside(() => executeTool(owner(), NAME, { products, inEnglish: 'x' }, { approvalId, approvedPreview: preview, via: 'claude', approvedByPerson: true })).then((out) => out.raw as { ok: boolean; error?: string; data?: Data })
  /** Each field of the draft as it was written to the store: name → how many times. */
  const written = () => { const out: Record<string, number> = {}; for (const c of store.calls) if (c.name === 'NexusInformationProductUpdate') for (const key of Object.keys(c.variables.product).filter((k) => k !== 'id' && k !== 'redirectNewHandle')) out[key] = (out[key] ?? 0) + 1; else if (c.name === 'NexusLinkedSet') out.metafields = (out.metafields ?? 0) + 1; return out }
  const ONCE = { vendor: 1, productType: 1, handle: 1, tags: 1, metafields: 1 }
  const there = { vendor: 'New brand', productType: 'New type', handle: 'new-handle', tags: ['one', 'two'] }

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    vi.stubEnv('NEXUS_ENABLE_SHOPIFY_PUBLISH', 'true'); vi.stubEnv('SHOPIFY_PUBLISH_MODE', 'live')
    database = await concurrentDatabase({ maxConnections: 24 })
    await database.pool.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, now())`, [B])
    for (const workspaceId of [A, B]) await inside(async () => {
      shops[workspaceId] = (await db().channelConnection.create({ data: { channelType: 'SHOPIFY', accountLabel: `Store ${workspaceId === A ? 'A' : 'B'}`, isActive: true, isPrimary: true, externalAccountId: `SHOP-37A-${workspaceId}`, region: `${workspaceId === A ? 'a' : 'b'}.myshopify.com` } as never })).id
      if (!(await db().marketplace.count({ where: { channel: 'SHOPIFY', code: 'GLOBAL' } }))) await db().marketplace.create({ data: { channel: 'SHOPIFY', code: 'GLOBAL', name: 'Shopify', region: 'GLOBAL', currency: 'EUR', language: 'it', languages: ['it', 'en'] } as never })
    }, workspaceId)
  }, 180_000)
  beforeEach(() => { for (const id of [shops[A], shops[B]]) at.stores.set(id, shopWithProducts()); store = at.stores.get(shops[A]); store.between = () => new Promise((done) => { setTimeout(done, 3 + Math.random() * 12) }) })
  afterAll(async () => { vi.unstubAllEnvs(); if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED; else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore; await database?.close() })

  it('two approvals of the same changes at the same moment: each change once, and both answers are true', async () => {
    for (let round = 0; round < 4; round++) {
      store.calls.length = 0
      const p = store.add({ title: `Race ${round}`, variants: [{ sku: `RACE-${round}-S` }] }), sku = `RACE-${round}`, id = await family(sku, p)
      await draft(id, { ...FIELDS, handle: `new-handle-${round}` })
      const preview = await asked([sku]), outs = await Promise.all([run(preview, [sku], `one-${round}`), run(preview, [sku], `two-${round}`)])
      expect(written(), JSON.stringify(outs.map((o) => o.error))).toEqual(ONCE)
      expect(p).toMatchObject({ ...there, handle: `new-handle-${round}` })
      expect(outs.filter((o) => o.ok)).toHaveLength(1)
      const other = outs.find((o) => !o.ok)!
      expect(other.error).toMatch(/sent from another place at this moment|somebody sends it at this moment|somebody sent these changes a moment ago|nothing of it waits|changed since you approved it|a send of it stopped half way|stands half/)
    }
  })

  it('the product page synchronizes at the same moment: each change once', async () => {
    for (let round = 0; round < 4; round++) {
      store.calls.length = 0
      const p = store.add({ title: `Sheet ${round}`, variants: [{ sku: `PAGE-${round}-S` }] }), sku = `PAGE-${round}`, id = await family(sku, p)
      await draft(id, { ...FIELDS, handle: `page-${round}` })
      // What ShopifySheetReview.tsx does: review, synchronize with the two revisions, then advance until it says VERIFIED.
      const page = async () => {
        const { workspace, plan } = await inside(() => previewLinkedWorkspace(id, scope()))
        let saved = await inside(() => beginLinkedSync(id, scope(), { expectedRevision: workspace.revision, planRevision: plan.revision }, 'MANUAL', null))
        for (let steps = 0; saved.operation && saved.operation.status !== 'VERIFIED' && steps < 40; steps++) saved = await inside(() => advanceLinkedSync(id, scope(), saved.operation!.id, false, null))
        return saved.operation?.status
      }
      const preview = await asked([sku]), [tool] = await Promise.all([run(preview, [sku], `page-${round}`), page().catch((error: Error) => error.message)])
      expect(written(), tool.error).toEqual(ONCE)
      expect(p).toMatchObject({ ...there, handle: `page-${round}` })
      if (!tool.ok) expect(tool.error).not.toMatch(/Nobody knows/)
    }
  })

  it('stock numbers move the row of the listing all the time: the send goes on by itself, and still writes each change once', async () => {
    for (let round = 0; round < 3; round++) {
      store.calls.length = 0
      const p = store.add({ title: `Stock ${round}`, variants: [{ sku: `STOCK-${round}-S` }] }), sku = `STOCK-${round}`, id = await family(sku, p)
      await draft(id, { ...FIELDS, handle: `stocked-${round}` })
      const preview = await asked([sku])
      let on = true
      // Now and then before the first write; about sixteen times a second while the send works.
      const crowd = (async () => { while (on) { await inside(() => db().channelListing.updateMany({ where: { productId: id }, data: { quantity: Math.floor(Math.random() * 50), version: { increment: 1 } } })).catch(() => undefined); await new Promise((done) => setTimeout(done, store.writes().length ? 60 : 400)) } })()
      const out = await run(preview, [sku], `stock-${round}`)
      on = false; await crowd
      if (!out.ok) { expect(out.error).toMatch(/again and again at this moment/); expect(store.writes()).toEqual([]); continue }
      expect(p).toMatchObject({ ...there, handle: `stocked-${round}` })
      expect(written()).toEqual(ONCE)
    }
  })

  it('two businesses with the same SKU: neither the list, the preview nor a run of A touches B', async () => {
    const mine = store.add({ title: 'Mine', variants: [{ sku: 'SAME-S' }] }), storeB = at.stores.get(shops[B]) as ShopWithProducts, theirs = storeB.add({ title: 'Theirs', variants: [{ sku: 'SAME-S' }] })
    const a = await family('SAME', mine), b = await family('SAME', theirs, B)
    await draft(a, { vendor: 'A brand' }); await draft(b, { vendor: 'B brand' }, B)
    storeB.calls.length = 0
    const list = (await inside(() => callTool(owner(), 'shopify-changes', {}))).visible as { data: Data }
    expect(list.data.products.map((x: Data) => x.productId)).toContain(a)
    expect(list.data.products.map((x: Data) => x.productId)).not.toContain(b)
    expect((await inside(() => callTool(owner(), 'shopify-changes', { product: b }))).visible).toMatchObject({ ok: false, error: `${b}: Nexus has no such product.` })
    expect((await inside(() => callTool(owner(), NAME, { products: [b] }))).visible).toMatchObject({ ok: false })
    expect((await inside(() => callTool(owner(), NAME, { products: ['SAME'], accountId: shops[B] }))).visible).toMatchObject({ ok: false, error: expect.stringMatching(/no such Shopify store/) })
    expect(await run(await asked(['SAME']), ['SAME'], 'same')).toMatchObject({ ok: true })
    expect([mine.vendor, theirs.vendor]).toEqual(['A brand', 'Test brand'])
    expect(storeB.calls).toEqual([])
  })
})
