/**
 * Round 37 — `shop-collections` and `set-shop-collection`: through Claude's own door, the request, a person's yes, the run and the undo, on real SQL
 * (PGlite, production schema and policies), with a made-up store that keeps its collections (test-support/shop-with-collections.ts). Two businesses,
 * a store for each. Invented words only; nothing can leave the machine.
 */
import { randomUUID } from 'node:crypto'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { collectionGid, productGid, publicationGid, shopWithCollections } from '../../../test-support/shop-with-collections.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../../../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, agentPlanQueue: null, buyerMessageSendQueue: {}, addJobSafely: vi.fn(async () => ({ enqueued: false })),
}))
const wire = vi.hoisted(() => ({ stores: new Map<string, { graphql: unknown; domain: string }>() }))
vi.mock('../../shopify/admin-client.js', async (original) => ({
  ...(await original<object>()),
  shopifyAdmin: vi.fn(async (accountId: string) => { const store = wire.stores.get(accountId); if (!store) throw new Error(`No store for ${accountId}`); return store }),
}))

import { resolveRequest } from '../../agent-fleet/approval-target.js'
import { commitScheduledApproval, decideFleetApproval } from '../../agent-fleet/approval-inbox.service.js'
import type { McpPrincipal } from '../../mcp/mcp-auth.js'
import { runToolForClaude } from '../../mcp/mcp-tool-call.js'
import { jobPace } from '../../shopify/collections.service.js'
import { executeTool } from '../call-tool.js'
import { runPlan } from '../change-plan.service.js'
import { setNoApproval } from '../claude-trust.service.js'
import { getTool } from '../tool-registry.js'

const OTHER = 'test_business_two'
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any
const as = <T>(workspaceId: string, work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const inside = (work: () => Promise<Any>): Promise<Any> => as(LEGACY_WORKSPACE_ID, work)
const db = () => database.client as Any
const can = new Set<string>([...Object.values(FEATURES), ...Object.values(FIELDS)])
const names: Record<string, string> = {}
let boss = '', accountA = '', accountB = ''
const shop = shopWithCollections({ name: 'Bottega Prova', language: 'it', languages: ['it', 'en', 'de'] })
const theirs = shopWithCollections({ name: 'Other Store', language: 'en' })
const [ONLINE, SOCIAL, POS] = [publicationGid(1), publicationGid(2), publicationGid(3)]

const principal = (over: { business?: string; rights?: ReadonlySet<string>; scopes?: string[] } = {}) => ({
  kind: 'user', userId: boss, label: 'boss', permissions: { isOwner: !over.rights, permissions: over.rights ?? can }, workspace: { workspaceId: over.business ?? LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] },
  business: { id: over.business ?? LEGACY_WORKSPACE_ID, name: names[over.business ?? LEGACY_WORKSPACE_ID] }, via: 'claude', oauthGrantId: 'grant-boss', scopes: over.scopes ?? ['nexus.read', 'nexus.write', 'nexus.run'],
}) as unknown as McpPrincipal
const ask = async (tool: string, args: Record<string, unknown>, who: Parameters<typeof principal>[0] = {}): Promise<Any> => {
  const listed = getTool(tool)!
  const out = await runToolForClaude(principal(who), listed, listed.readOnly ? args : { ...args, business: names[who.business ?? LEGACY_WORKSPACE_ID] })
  return JSON.parse((out.content as { text: string }[])[0].text)
}
const read = async (args: Record<string, unknown> = {}) => { const out = await ask('shop-collections', args); expect(out.error, out.error).toBeUndefined(); return out }
const set = (args: Record<string, unknown>) => ask('set-shop-collection', args)
const row = (id: string) => inside(() => db().agentApproval.findUniqueOrThrow({ where: { id } }))
const windowCloses = async (id: string): Promise<Any> => {
  await inside(() => db().agentApproval.update({ where: { id }, data: { executeAfter: new Date(Date.now() - 1000) } }))
  return inside(() => commitScheduledApproval(id))
}
/** A person says yes, and it runs. */
const yes = async (approvalId: string) => {
  expect(await inside(() => decideFleetApproval({ id: approvalId, decision: 'approve', actor: principal() as never }))).toMatchObject({ ok: true })
  return windowCloses(approvalId)
}
/** Asked for, waits for a person, runs after the yes. */
const doIt = async (args: Record<string, unknown>, tool = 'set-shop-collection') => {
  const asked = await ask(tool, args)
  expect(asked.status, JSON.stringify(asked)).toBe('waiting_for_approval')
  expect(await yes(asked.approvalId)).toMatchObject({ ok: true, status: 'executed' })
  return asked
}
const undo = (approvalId: string) => doIt({ approvalId }, 'undo-change')
/** Run as the gate runs it, for its answer. */
const answer = async (args: Record<string, unknown>) => (await executeTool(principal() as never, 'set-shop-collection', args, {})).raw as Any
const handOf = (title: string) => shop.named(title)!.sources.flatMap((s) => s.selections).map((id) => Number(id.split('/').pop())).sort()
const orderOf = (title: string) => shop.members(shop.named(title)!).map((id) => Number(id.split('/').pop()))

beforeAll(async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('nothing may leave the machine') }))
  process.env.NEXUS_WORKSPACES_ENABLED = '1'
  Object.assign(jobPace, { firstMs: 1, everyMs: 2, endMs: 60 })
  database = await formulaDatabase()
  await database.db.exec(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ('${OTHER}', 'Second business', 'active', 'test', '${OTHER}', now())`)
  const owner = await db().role.create({ data: { key: 'OWNER', name: 'Owner', isSystem: true, permissions: [] } })
  boss = (await db().userProfile.create({ data: { email: `${randomUUID()}@example.test`, status: 'active', displayName: 'Bruna Capo' } })).id
  await db().userRole.create({ data: { userId: boss, roleId: owner.id } })
  for (const workspaceId of [LEGACY_WORKSPACE_ID, OTHER]) {
    const membership = await db().workspaceMembership.create({ data: { workspaceId, userId: boss, status: 'active' } })
    await db().workspaceMemberRole.create({ data: { membershipId: membership.id, roleId: owner.id } })
    names[workspaceId] = (await db().workspace.findUniqueOrThrow({ where: { id: workspaceId } })).name
  }
  const connect = (label: string) => db().channelConnection.create({ data: { channelType: 'SHOPIFY', isActive: true, authStatus: 'connected', accountLabel: label, externalAccountId: label, region: `${label.toLowerCase().replace(' ', '-')}.myshopify.com`, grantedScopes: ['write_products', 'write_publications', 'write_translations'] } })
  const seed = async (prefix: string, accountId: string) => {
    // Four families in the store, one of them with a product for each colour; one that is not in the store.
    for (const [i, sku] of ['JACKET', 'GLOVE', 'BOOT', 'HELMET', 'SHELF', 'MANY'].entries()) {
      const id = `${prefix}-${sku.toLowerCase()}`
      await db().product.create({ data: { id, sku: `${prefix}-${sku}`, name: `${sku} of ${prefix}`, basePrice: '1', isParent: true } })
      if (sku === 'JACKET') await db().product.create({ data: { id: `${id}-m`, sku: `${prefix}-JACKET-M`, name: 'M', basePrice: '1', parentId: id } })
      if (sku === 'HELMET') { for (const n of [4, 5]) await db().shopifyColourProduct.create({ data: { familyId: id, channelConnectionId: accountId, splitAxis: 'color', valueKey: `color:${n}`, state: 'LINKED', shopifyProductId: productGid(n) } }) }
      else if (sku === 'MANY') await db().shopifyColourProduct.createMany({ data: Array.from({ length: 255 }, (_, n) => ({ familyId: id, channelConnectionId: accountId, splitAxis: 'color', valueKey: `color:${n}`, state: 'LINKED', shopifyProductId: productGid(1001 + n) })) })
      else if (sku !== 'SHELF') await db().channelListing.create({ data: { productId: id, channel: 'SHOPIFY', marketplace: 'GLOBAL', region: 'GLOBAL', channelMarket: 'SHOPIFY_GLOBAL', channelConnectionId: accountId, externalListingId: String(i + 1) } })
    }
  }
  await inside(async () => { accountA = (await connect('Store A')).id; await seed('A', accountA) })
  await as(OTHER, async () => { accountB = (await connect('Store B')).id; await seed('B', accountB) })
  wire.stores.set(accountA, { graphql: shop.graphql, domain: 'bottega-prova.example' }).set(accountB, { graphql: theirs.graphql, domain: 'other-store.example' })
}, 180_000)
afterAll(async () => {
  if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED; else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
  vi.unstubAllGlobals(); vi.unstubAllEnvs(); await database?.close()
})
beforeEach(async () => {
  vi.stubEnv('NEXUS_ENABLE_SHOPIFY_PUBLISH', '1'); vi.stubEnv('SHOPIFY_PUBLISH_MODE', 'live'); vi.stubEnv('NEXUS_OAUTH_ISSUER', 'https://web.example.test')
  for (const store of [shop, theirs]) { store.reset(); stock(store) }
  await inside(async () => {
    await db().agentAutonomy.deleteMany({})
    await db().agentApproval.updateMany({ where: { status: { in: ['pending', 'scheduled'] } }, data: { status: 'rejected', decisionVia: null } })
    await setNoApproval({ userId: boss, label: 'boss', canManage: true } as never, { noApproval: true })
  })
})
/** What every store here has: its sales channels and six products. */
function stock(store = shop) {
  store.channels = [{ id: ONLINE, name: 'Online Store', catalog: null }, { id: SOCIAL, name: 'Facebook & Instagram', catalog: { __typename: 'AppCatalog', title: 'Channel Catalog 2' } }, { id: publicationGid(9), name: null, catalog: { __typename: 'MarketCatalog', title: 'Switzerland' } }]
  store.product(1, { title: 'Giacca Uno', tags: ['estate', 'moto'], prices: [120, 140] }); store.product(2, { title: 'Guanto Due', productType: 'Gloves', tags: ['estate'], prices: [40] }); store.product(3, { title: 'Stivale Tre', productType: 'Boots', prices: [90], status: 'DRAFT' })
  store.product(4, { title: 'Casco Nero', productType: 'Helmet', prices: [200] }); store.product(5, { title: 'Casco Rosso', productType: 'Helmet', prices: [210] }); store.product(6, { title: 'Nobody knows me' })
}
const summer = (over: Record<string, unknown> = {}) => shop.add({ title: 'Estate', descriptionHtml: '<p>Per il caldo</p>', hand: [productGid(1), productGid(2), productGid(3)], ...over })

describe('shop-collections', () => {
  it('🔴 lists what the store holds: words, how it is made, how many, how sorted, where buyers see it; a price list for a market is no sales channel', async () => {
    summer({ on: new Map([[ONLINE, null], [publicationGid(9), null], [SOCIAL, '2099-01-01T09:00:00Z']]), image: { url: 'https://cdn.example.test/a.jpg', altText: null } })
    shop.add({ title: 'Caschi', rules: [{ kind: 'ProductType', values: ['Helmet'] }, { kind: 'VariantPrice', relation: 'LESS_THAN', amount: '205.0', currencyCode: 'EUR' }] })
    const out = await read()
    expect(out).toMatchObject({ store: 'Store A', language: 'it', languageName: 'Italian', otherLanguages: ['en', 'de'], salesChannels: ['Online Store', 'Facebook & Instagram'] })
    expect(out.collections).toMatchObject([
      { title: 'Caschi', made: 'by rules', productsComeFrom: 'type is “Helmet” and price is less than 205.00 EUR', products: 1, sortedBy: 'best-selling', seenOn: [] },
      { title: 'Estate', text: 'Per il caldo', made: 'by hand', products: 3, sortedBy: 'by-hand', address: 'https://bottega-prova.example/collections/estate', picture: 'https://cdn.example.test/a.jpg' },
    ])
    expect(out.collections[1].seenOn[0]).toBe('Online Store')
    expect(out.collections[1].seenOn[1]).toMatch(/^Facebook & Instagram \(from 1 January 2099.*10:00, time of the store\)$/)
  })
  it('gives pages of at most 50, looks for words, and says when nothing is there', async () => {
    expect((await read()).note).toBe('The store has no collection.')
    for (let n = 1; n <= 23; n += 1) shop.add({ title: `Serie ${String(n).padStart(2, '0')}` })
    const first = await read({ limit: 12 })
    expect(first.collections).toHaveLength(12)
    const second = await read({ limit: 12, cursor: first.nextCursor })
    expect([...first.collections, ...second.collections].map((c: Any) => c.title)).toEqual([...shop.collections.values()].map((c) => c.title))
    expect(second.nextCursor).toBeUndefined()
    expect((await read({ search: 'serie 07' })).collections.map((c: Any) => c.title)).toEqual(['Serie 07'])
    expect((await read({ search: 'nothing like it' })).note).toContain('No collection fits')
    expect((await ask('shop-collections', { limit: 51 })).error).toBeTruthy()
  })
  it('🔴 one collection whole: products in the order buyers see them with the SKU of Nexus, the other languages, and where it is used', async () => {
    const c = summer({ hand: [productGid(4), productGid(6), productGid(3)], words: new Map([['en', new Map([['title', { value: 'Summer', digest: 'd:Estate' }], ['body_html', { value: '<p>For the heat</p>', digest: 'd:old' }]])]]) })
    shop.menus = [{ title: 'Main menu', items: [{ title: 'Tutto', resourceId: null, items: [{ title: 'Estate', resourceId: c.id, items: [] }] }] }]
    shop.discounts = [{ title: 'ESTATE10', collections: [c.id] }, { title: 'OTHER', collections: [collectionGid(1)] }]
    const out = await read({ collection: 'estate', whereUsed: true })
    expect(out.productsInOrder).toEqual([
      { sku: 'A-HELMET', title: 'Casco Nero', productId: 'a-helmet'.replace('a', 'A'), shopifyId: productGid(4) }, { sku: null, title: 'Nobody knows me', productId: null, shopifyId: productGid(6) },
      { sku: 'A-BOOT', title: 'Stivale Tre', buyersDoNotSeeIt: 'a draft in the store', productId: 'A-boot', shopifyId: productGid(3) },
    ])
    expect(out.inOtherLanguages).toMatchObject([{ language: 'en', title: 'Summer', text: 'For the heat', madeForOlderWords: ['text'] }, { language: 'de', title: null }])
    expect(out.whereUsed).toMatchObject({ menus: ['Main menu'], discounts: ['ESTATE10'] })
    // By its number and its title too; what fits two is never guessed.
    for (const ref of [c.id.split('/').pop()!, 'ESTATE', 'https://bottega-prova.example/collections/estate']) expect((await read({ collection: ref })).collection.title, ref).toBe('Estate')
    shop.add({ title: 'estate' })
    expect((await ask('shop-collections', { collection: 'Estate' })).error).toMatch(/fits 2 collections/)
    expect((await ask('shop-collections', { collection: 'Winter' })).error).toMatch(/no collection “Winter”/)
  })
  it('says in words when Shopify does not answer or gave no right', async () => {
    summer(); shop.readsFail = 'Shopify request failed (HTTP 503).'
    expect((await ask('shop-collections', {})).error).toMatch(/Shopify could not be asked: Shopify request failed/)
    shop.readsFail = 'Access denied for publications field.'
    expect((await ask('shop-collections', {})).error).toMatch(/Shopify has not given Nexus this right/)
  })
})

describe('create', () => {
  const NEW = { action: 'create', title: 'Moto estate', text: 'Tutto per il caldo\n\nLeggero & fresco', products: ['A-GLOVE', 'A-JACKET-M', 'A-HELMET'], englishMeaning: 'Motorcycle summer: everything for the heat, light and fresh' }
  it('🔴 a person decides although the switch is on; then it stands in the store by hand, in the order that was named, on the channel, in the other language', async () => {
    const asked = await set({ ...NEW, seoTitle: 'Moto estate', channels: ['online store'], translations: [{ language: 'EN', title: 'Motorcycle summer', text: 'Light' }] })
    expect(asked).toMatchObject({ status: 'waiting_for_approval', preview: { action: 'create', collection: { id: null, title: 'Moto estate' }, totals: { products: 4, salesChannels: 1 }, englishMeaning: NEW.englishMeaning } })
    expect(asked.preview.summary).toBe('Make the collection “Moto estate” in the store Store A: 4 products chosen by hand, the order set by hand. Buyers see it on Online Store.')
    expect(asked.preview.changes).toMatchObject({
      Title: { from: null, to: 'Moto estate' }, Text: { from: null, to: 'Tutto per il caldo\nLeggero & fresco' }, 'Sales channels': { from: 'none', to: 'Online Store' }, 'Title in English': { from: null, to: 'Motorcycle summer' },
      Products: { from: null, to: '4 products chosen by hand: A-GLOVE (Guanto Due), A-JACKET (Giacca Uno), A-HELMET (Casco Nero), A-HELMET (Casco Rosso)' },
    })
    expect(asked.preview.warnings.join(' ')).toMatch(/In German buyers read the Italian words.*menu/)
    expect(shop.collections.size).toBe(0)
    expect(await yes(asked.approvalId)).toMatchObject({ ok: true, status: 'executed' })
    expect(shop.named('Moto estate')).toMatchObject({ descriptionHtml: '<p>Tutto per il caldo</p><p>Leggero &amp; fresco</p>', sortOrder: 'MANUAL', handle: 'moto-estate', seo: { title: 'Moto estate' } })
    expect(orderOf('Moto estate')).toEqual([2, 1, 4, 5])
    expect([...shop.named('Moto estate')!.on.keys()]).toEqual([ONLINE])
    expect(shop.named('Moto estate')!.words.get('en')!.get('title')!.value).toBe('Motorcycle summer')
    // On a sales channel only when everything else stands.
    expect(shop.changes().at(-1)).toBe('NexusCollectionPublish')
    expect(shop.changes().filter((op) => op === 'NexusCollectionCreate')).toHaveLength(1)
  })
  it('by rules: one plain rule for each word, counted for the person; nobody sees it without a channel', async () => {
    const asked = await set({ action: 'create', title: 'Leggeri', rules: { match: 'any', list: [{ field: 'tag', is: 'is', value: 'Estate' }, { field: 'price', is: 'less-than', value: '45' }] }, englishMeaning: 'Light ones' })
    expect(asked.preview.summary).toContain('products come in by rules (tag is “Estate” or price is less than 45.00 EUR), best selling first. Buyers do not see it yet')
    expect(asked.preview.productsNow).toBe('These rules fit 2 products now: Giacca Uno, Guanto Due. Nexus counted it; Shopify decides.')
    await yes(asked.approvalId)
    expect(shop.of('NexusCollectionCreate')[0].collection.sources).toEqual([{ source: { title: 'Products by rules', targetType: 'PRODUCTS', inclusion: { matchType: 'ANY', conditions: [
      { productTag: { relation: 'TAGGED_WITH', matchType: 'ANY', values: ['Estate'] } }, { variantPrice: { relation: 'LESS_THAN', value: { amount: '45.00', currencyCode: 'EUR' } } },
    ] } } }])
    expect(shop.named('Leggeri')!.on.size).toBe(0)
  })
  it('🔴 refuses in plain words, and nothing reaches the store', async () => {
    summer()
    const cases: Array<[Record<string, unknown>, RegExp]> = [
      [{ ...NEW, title: 'ESTATE' }, /a collection with this title already: “Estate” \(collectionId \d+\)/], [{ ...NEW, englishMeaning: undefined }, /in English too \(englishMeaning\).*Italian/], [{ ...NEW, products: undefined }, /products \(by hand\) or rules/],
      [{ ...NEW, rules: { match: 'all', list: [{ field: 'tag', is: 'is', value: 'x' }] } }, /not both/], [{ ...NEW, products: ['A-NOPE'] }, /This business has no product A-NOPE/], [{ ...NEW, products: ['B-GLOVE'] }, /This business has no product B-GLOVE/],
      [{ ...NEW, products: ['A-SHELF'] }, /Not in this store: A-SHELF/], [{ ...NEW, channels: ['TikTok'] }, /no sales channel “TikTok”. It has: Online Store, Facebook & Instagram/], [{ ...NEW, text: 'Ciao <script>alert(1)</script>' }, /holds “<script>”/],
      [{ ...NEW, text: '<p onclick="x()">Ciao</p>' }, /holds “<p onclick/], [{ ...NEW, text: '<a href="javascript:x">Ciao</a>' }, /holds “<a href/], [{ ...NEW, translations: [{ language: 'fr', title: 'Été' }] }, /cannot read the store in French. Its languages: Italian, English and German/],
      [{ ...NEW, translations: [{ language: 'it', title: 'Altro' }] }, /Italian is the store's own language/], [{ action: 'create', title: 'X', englishMeaning: 'x', rules: { match: 'all', list: [{ field: 'price', is: 'more-than', value: '1.200' }] } }, /“1.200” is not a clear price/],
      [{ action: 'create', title: 'X', englishMeaning: 'x', rules: { match: 'all', list: [{ field: 'tag', is: 'contains', value: 'a' }] } }, /about the tag can only say: is, is-not/], [{ ...NEW, collection: 'Estate' }, /create does not take collection/], [{ ...NEW, text: 'Il nostro margine: 35 %' }, /what we earn/],
    ]
    for (const [args, words] of cases) { const out = await set(args); expect(out.error, JSON.stringify(args)).toMatch(words); expect(out.error).toContain('Nothing was') }
    expect(shop.changes()).toEqual([])
  })
  it('🔴 a product that is not in the store stays out and is named; a draft is named too', async () => {
    const asked = await set({ ...NEW, products: ['A-SHELF', 'A-BOOT'] })
    expect(asked.preview.warnings).toEqual(expect.arrayContaining(['Not in this store, so left out: A-SHELF.', 'Buyers do not see 1 of these products (a draft or archived in the store): A-BOOT (Stivale Tre).']))
    await yes(asked.approvalId)
    expect(handOf('Moto estate')).toEqual([3])
  })
  it('🔴 the answer gets lost after Shopify did it: found again by itself, never made twice', async () => {
    shop.searchKnows = false; shop.fault = { op: 'NexusCollectionCreate', how: 'lost-after' }
    const done = await answer({ ...NEW, channels: ['Online Store'] })
    expect(done, done.error).toMatchObject({ ok: true, data: { title: 'Moto estate', seenOn: ['Online Store'], products: 4 } })
    expect(shop.of('NexusCollectionCreate')).toHaveLength(1)
    expect(shop.collections.size).toBe(1)
  })
  it('🔴 no answer and nothing there: it says that nobody knows and does not send it again', async () => {
    shop.fault = { op: 'NexusCollectionCreate', how: 'lost-before' }
    const done = await answer(NEW)
    expect(done).toMatchObject({ ok: false, error: expect.stringMatching(/Not sure: Shopify gave no clear answer.*Look with shop-collections/) })
    expect(done.error).not.toContain('Nothing was changed')
    expect(shop.of('NexusCollectionCreate')).toHaveLength(1)
    // The record knows only the title: nothing is there to take back, and it says so; were it there after all, the undo finds it.
    const undoable = getTool('set-shop-collection')!.undo!
    expect(await inside(() => undoable.current(done.change))).toMatchObject({ there: false })
    shop.add({ title: 'Moto estate', hand: [] })
    expect(await inside(() => undoable.current(done.change))).toEqual(done.change.after)
    expect(undoable.request(done.change)).toMatchObject({ tool: 'set-shop-collection', args: { action: 'delete', collection: 'Moto estate' } })
  })
  it('🔴 made, but the sales channel is refused: both are said, and the undo takes away what was made', async () => {
    const asked = await set({ ...NEW, channels: ['Online Store'] })
    shop.fault = { op: 'NexusCollectionPublish', how: 'refused' }
    await yes(asked.approvalId)
    expect((await row(asked.approvalId)).reason).toMatch(/partly run — The collection is there \(number \d+\), but not whole\. Done: .*products.*Not done: sales channels\. Shopify refused it: Shopify says no to this\./)
    expect(shop.named('Moto estate')).toBeTruthy()
    await undo(asked.approvalId)
    expect(shop.collections.size).toBe(0)
  })
  it('🔴 made, and then the store cannot be read: the request does not go back to waiting, it says what is there, and the undo works', async () => {
    const asked = await set({ ...NEW, channels: ['Online Store'] })
    shop.fault = { op: 'NexusShopCollections', how: 'throttled' }
    await yes(asked.approvalId)
    expect(await row(asked.approvalId)).toMatchObject({ status: 'executed', reason: expect.stringMatching(/partly run — The collection is there \(number \d+\), but not whole\. Done: .*products.*Not done: .*sales channels\. .*Throttled/) })
    expect((await row(asked.approvalId)).reason).not.toContain('Nothing was changed')
    await undo(asked.approvalId)
    expect(shop.collections.size).toBe(0)
  })
  it('🔴 undo deletes what it made, but not when somebody changed it since', async () => {
    const first = await doIt(NEW)
    await undo(first.approvalId)
    expect(shop.collections.size).toBe(0)
    const second = await doIt(NEW)
    shop.named('Moto estate')!.descriptionHtml = '<p>Somebody wrote this by hand</p>'
    expect((await ask('undo-change', { approvalId: second.approvalId })).error).toContain('Not undone')
    expect(shop.collections.size).toBe(1)
  })
})

describe('change', () => {
  it('🔴 words, sorting and another language, from → to; the undo puts every one of them back', async () => {
    summer({ on: new Map([[ONLINE, null]]), seo: { title: 'Vecchio', description: 'Testo vecchio' }, words: new Map([['de', new Map([['title', { value: 'Sommer', digest: 'd:Estate' }]])]]) })
    const asked = await set({ action: 'change', collection: 'Estate', title: 'Estate calda', text: null, seoTitle: 'Nuovo', sortedBy: 'price-up', translations: [{ language: 'de', title: 'Heißer Sommer' }], englishMeaning: 'Hot summer' })
    expect(asked.preview.summary).toBe('Change the collection “Estate”: title, text, title in search engines, how the products are sorted and words in other languages. Buyers see it at once on Online Store.')
    expect(asked.preview.changes).toEqual({
      Title: { from: 'Estate', to: 'Estate calda' }, Text: { from: 'Per il caldo', to: null }, 'Title in search engines': { from: 'Vecchio', to: 'Nuovo' }, 'Products sorted by': { from: 'the order set by hand', to: 'lowest price first' }, 'Title in German': { from: 'Sommer', to: 'Heißer Sommer' },
    })
    expect(asked.preview.warnings).toEqual(expect.arrayContaining(['In English the words stay as they are: they were made for the old ones.', 'Its web address stays the same: https://bottega-prova.example/collections/estate']))
    await yes(asked.approvalId)
    const now = shop.named('Estate calda')!
    // What nobody asked for stays: the text for search engines.
    expect(now).toMatchObject({ descriptionHtml: '', sortOrder: 'PRICE_ASC', seo: { title: 'Nuovo', description: 'Testo vecchio' }, handle: 'estate' })
    expect(now.words.get('de')!.get('title')!.value).toBe('Heißer Sommer')
    await undo(asked.approvalId)
    expect(shop.named('Estate')).toMatchObject({ descriptionHtml: '<p>Per il caldo</p>', sortOrder: 'MANUAL', seo: { title: 'Vecchio', description: 'Testo vecchio' } })
    expect(shop.named('Estate')!.words.get('de')!.get('title')!.value).toBe('Sommer')
  })
  it('🔴 other rules take the place of the old ones, and come back; a collection by hand or with a rule Nexus cannot write is left to a person', async () => {
    shop.add({ title: 'Caschi', rules: [{ kind: 'ProductType', values: ['Helmet'] }] })
    const asked = await set({ action: 'change', collection: 'Caschi', rules: { match: 'all', list: [{ field: 'type', is: 'is', value: 'Helmet' }, { field: 'price', is: 'more-than', value: '205' }] } })
    expect(asked.preview).toMatchObject({ changes: { 'Products by rules': { from: 'type is “Helmet”', to: 'type is “Helmet” and price is more than 205.00 EUR' } }, productsNow: expect.stringContaining('1 product now: Casco Rosso') })
    await yes(asked.approvalId)
    expect(orderOf('Caschi')).toEqual([5])
    expect(shop.named('Caschi')!.sources[0].conditions).toHaveLength(2)
    await undo(asked.approvalId)
    expect(orderOf('Caschi').sort()).toEqual([4, 5])
    summer(); shop.add({ title: 'Magazzino', rules: [{ kind: 'VariantInventory', relation: 'GREATER_THAN' }] })
    const rules = { match: 'all', list: [{ field: 'tag', is: 'is', value: 'x' }] }
    expect((await set({ action: 'change', collection: 'Estate', rules })).error).toMatch(/takes its products by hand/)
    expect((await set({ action: 'change', collection: 'Magazzino', rules })).error).toMatch(/cannot write back \(a rule about the variant inventory\)/)
    expect((await set({ action: 'change', collection: 'Caschi', sortedBy: 'best-selling' })).error).toMatch(/is like this already/)
  })
  it('🔴 the words of another language go away again, and only one that stands there', async () => {
    summer({ words: new Map([['de', new Map([['title', { value: 'Sommer', digest: 'd:Estate' }]])]]) })
    const asked = await doIt({ action: 'change', collection: 'Estate', translations: [{ language: 'de', title: null }] })
    expect(asked.preview.changes).toEqual({ 'Title in German': { from: 'Sommer', to: null } })
    expect(shop.named('Estate')!.words.get('de')!.size).toBe(0)
    await undo(asked.approvalId)
    expect(shop.named('Estate')!.words.get('de')!.get('title')!.value).toBe('Sommer')
    expect((await set({ action: 'change', collection: 'Estate', translations: [{ language: 'de', text: null }] })).error).toMatch(/is like this already/)
  })
  it('🔴 a price rule whose answer got lost can be undone all the same: the record speaks as the store does', async () => {
    shop.add({ title: 'Caschi', rules: [{ kind: 'ProductType', values: ['Helmet'] }] }); shop.jobSteps = Infinity
    const asked = await set({ action: 'change', collection: 'Caschi', rules: { match: 'all', list: [{ field: 'price', is: 'more-than', value: '45' }] } })
    await yes(asked.approvalId)
    expect((await row(asked.approvalId)).reason).toMatch(/partly run — .*still works on it/)
    shop.jobSteps = 1
    // Shopify finishes later.
    const source = shop.named('Caschi')!.sources[0]
    source.conditions = [{ id: 'x', kind: 'VariantPrice', relation: 'GREATER_THAN', amount: '45.0', currencyCode: 'EUR' }]
    await undo(asked.approvalId)
    expect(source.conditions).toMatchObject([{ kind: 'ProductType', values: ['Helmet'] }])
  })
  it('🔴 somebody changed it between the question and the yes: not run', async () => {
    summer()
    const asked = await set({ action: 'change', collection: 'Estate', text: 'Nuovo testo', englishMeaning: 'New text' })
    shop.named('Estate')!.descriptionHtml = '<p>Changed by hand</p>'
    expect(await inside(() => decideFleetApproval({ id: asked.approvalId, decision: 'approve', actor: principal() as never })).then(async (r: Any) => (r.ok ? windowCloses(asked.approvalId) : r))).toMatchObject({ ok: false })
    expect(shop.named('Estate')!.descriptionHtml).toBe('<p>Changed by hand</p>')
    expect(shop.changes()).toEqual([])
  })
  it('🔴 lost answers: looked at in the store, said as it is, and never sent twice', async () => {
    summer()
    shop.fault = { op: 'NexusCollectionUpdate', how: 'lost-after' }
    expect(await answer({ action: 'change', collection: 'Estate', title: 'Sole', englishMeaning: 'Sun' })).toMatchObject({ ok: true, data: { title: 'Sole' } })
    shop.fault = { op: 'NexusCollectionUpdate', how: 'lost-before' }
    const lost = await answer({ action: 'change', collection: 'Sole', title: 'Luna', englishMeaning: 'Moon' })
    expect(lost).toMatchObject({ ok: false, error: expect.stringMatching(/Not done: title\. Shopify gave no clear answer, and the store does not show the change\. Nexus did not send it again/) })
    expect(shop.of('NexusCollectionUpdate')).toHaveLength(2)
    shop.fault = { op: 'NexusCollectionUpdate', how: 'refused' }
    expect((await answer({ action: 'change', collection: 'Sole', title: 'Luna', englishMeaning: 'Moon' })).error).toBe('Shopify refused it: Shopify says no to this. Nothing was changed.')
    shop.fault = { op: 'NexusCollectionUpdate', how: 'denied' }
    expect((await answer({ action: 'change', collection: 'Sole', title: 'Luna', englishMeaning: 'Moon' })).error).toMatch(/has not given Nexus this right.*Nothing was changed/)
  })
  it('🔴 Shopify says yes and shows something else: that is said, not "done"', async () => {
    summer(); shop.twist = (c) => { c.title = 'Something else' }
    const out = await answer({ action: 'change', collection: 'Estate', title: 'Sole', englishMeaning: 'Sun' })
    expect(out).toMatchObject({ ok: false, error: expect.stringMatching(/Shopify said yes, but the store shows something else for: title/) })
  })
})

describe('products and their order', () => {
  it('🔴 puts in and takes out, waits for the job of Shopify, and the undo gives a product its old place back', async () => {
    summer({ on: new Map([[ONLINE, null]]) }); shop.jobSteps = 3
    const add = await doIt({ action: 'add-products', collection: 'Estate', products: ['A-HELMET', 'A-GLOVE'] })
    expect(add.preview).toMatchObject({ summary: 'Put 2 products into the collection “Estate”. Buyers see it at once on Online Store.', changes: { 'Comes in': { to: 'A-HELMET (Casco Nero), A-HELMET (Casco Rosso)' } } })
    expect(add.preview.warnings).toContain('In it already: A-GLOVE (Guanto Due).')
    expect(handOf('Estate')).toEqual([1, 2, 3, 4, 5])
    await undo(add.approvalId)
    expect(handOf('Estate')).toEqual([1, 2, 3])
    const out = await doIt({ action: 'remove-products', collection: 'Estate', products: ['A-GLOVE'] })
    expect(out.preview.summary).toContain('It stays in the shop.')
    expect(orderOf('Estate')).toEqual([1, 3])
    // Somebody adds a product meanwhile: the undo works all the same and keeps it.
    shop.named('Estate')!.sources[0].selections.push(productGid(6)); shop.named('Estate')!.order.push(productGid(6))
    await undo(out.approvalId)
    expect(orderOf('Estate')).toEqual([1, 2, 3, 6])
    expect((await set({ action: 'add-products', collection: 'Estate', products: ['A-GLOVE'] })).error).toMatch(/This product is in “Estate” already/)
    expect((await set({ action: 'remove-products', collection: 'Estate', products: ['A-HELMET'] })).error).toMatch(/they are not in it/)
  })
  it('🔴 a collection by rules takes no product by hand: the rule is named', async () => {
    shop.add({ title: 'Caschi', rules: [{ kind: 'ProductType', values: ['Helmet'] }] })
    for (const action of ['add-products', 'remove-products']) expect((await set({ action, collection: 'Caschi', products: ['A-GLOVE'] })).error, action).toMatch(/by rules \(type is “Helmet”\).*Change the rules/)
  })
  it('🔴 arrange shows the named ones first and leaves the others as they stand; undo brings the whole order back', async () => {
    summer({ hand: [1, 2, 3, 4, 5, 6].map(productGid) })
    const asked = await doIt({ action: 'arrange', collection: 'Estate', products: ['A-BOOT', 'A-HELMET'] })
    expect(asked.preview.changes).toEqual({ 'First 5 products': { from: '1. Giacca Uno, 2. Guanto Due, 3. Stivale Tre, 4. Casco Nero, 5. Casco Rosso', to: '1. Stivale Tre, 2. Casco Nero, 3. Casco Rosso, 4. Giacca Uno, 5. Guanto Due' } })
    expect(orderOf('Estate')).toEqual([3, 4, 5, 1, 2, 6])
    await undo(asked.approvalId)
    expect(orderOf('Estate')).toEqual([1, 2, 3, 4, 5, 6])
    expect((await set({ action: 'arrange', collection: 'Estate', products: ['A-JACKET', 'A-GLOVE'] })).error).toMatch(/stand first in “Estate” already/)
    // By its number in the store: a product that Nexus does not know.
    await doIt({ action: 'arrange', collection: 'Estate', products: [productGid(6), 'A-GLOVE'] })
    expect(orderOf('Estate')).toEqual([6, 2, 1, 3, 4, 5])
  })
  it('🔴 arrange on a collection that sorts itself: it says so, keeps what buyers saw for the rest, and the undo lets it sort itself again', async () => {
    shop.add({ title: 'Tutti', sortOrder: 'ALPHA_ASC', hand: [1, 2, 3, 4].map(productGid) })
    expect(orderOf('Tutti')).toEqual([4, 1, 2, 3])
    const asked = await doIt({ action: 'arrange', collection: 'Tutti', products: ['A-GLOVE'] })
    expect(asked.preview.warnings[0]).toMatch(/sorted by itself \(title, A to Z\)/)
    expect(asked.preview.changes).toMatchObject({ 'First product': { from: 'title, A to Z', to: '1. Guanto Due' } })
    expect(shop.named('Tutti')!.sortOrder).toBe('MANUAL')
    expect(orderOf('Tutti')).toEqual([2, 4, 1, 3])
    await undo(asked.approvalId)
    expect(shop.named('Tutti')!.sortOrder).toBe('ALPHA_ASC')
  })
  it('🔴 a job without an end: Nexus stops waiting and says that Shopify still works', async () => {
    summer(); shop.jobSteps = Infinity
    const out = await answer({ action: 'add-products', collection: 'Estate', products: ['A-HELMET'] })
    expect(out).toMatchObject({ ok: false, error: expect.stringMatching(/Not done: products\. Shopify took it and still works on it/), change: { after: { parts: { hand: { [productGid(4)]: false } }, unsure: { hand: { [productGid(4)]: true } } } } })
    expect(shop.of('NexusCollectionUpdate')).toHaveLength(1)
  })
})

describe('sales channels', () => {
  it('🔴 publish waits for a person, unpublish follows the switch; each is the undo of the other', async () => {
    const c = summer()
    const on = await doIt({ action: 'publish', collection: 'Estate', channels: ['Online Store', 'facebook and instagram'] })
    expect(on.preview).toMatchObject({ summary: 'Show the collection “Estate” (3 products) to buyers on Online Store and Facebook & Instagram.', changes: { 'Sales channels': { from: 'none', to: 'Online Store, Facebook & Instagram' } }, webAddress: 'https://bottega-prova.example/collections/estate' })
    expect([...c.on.keys()]).toEqual([ONLINE, SOCIAL])
    shop.menus = [{ title: 'Main menu', items: [{ title: 'Estate', resourceId: c.id }] }]
    const off = await set({ action: 'unpublish', collection: 'Estate', channels: ['Online Store'] })
    expect(off).toMatchObject({ status: 'runs_by_rule', preview: { changes: { 'Sales channels': { from: 'Online Store, Facebook & Instagram', to: 'Facebook & Instagram' } } } })
    expect(off.preview.warnings[0]).toMatch(/The menu “Main menu” of the store points at it/)
    expect(await windowCloses(off.approvalId)).toMatchObject({ ok: true })
    expect([...c.on.keys()]).toEqual([SOCIAL])
    // The undo of a brake shows it to buyers again: a person decides.
    await undo(off.approvalId)
    expect([...c.on.keys()].sort()).toEqual([ONLINE, SOCIAL])
    expect((await set({ action: 'publish', collection: 'Estate', channels: ['Online Store'] })).error).toMatch(/is on Online Store already/)
    expect((await set({ action: 'unpublish', collection: 'Estate', channels: ['TikTok'] })).error).toMatch(/no sales channel “TikTok”/)
  })
  it('🔴 a day that was planned comes back with the undo; publish now takes its place', async () => {
    const c = summer({ on: new Map([[ONLINE, '2099-01-01T09:00:00.000Z']]) })
    const off = await set({ action: 'unpublish', collection: 'Estate', channels: ['Online Store'] })
    await windowCloses(off.approvalId)
    expect(c.on.size).toBe(0)
    await undo(off.approvalId)
    expect(c.on.get(ONLINE)).toBe('2099-01-01T09:00:00.000Z')
    await doIt({ action: 'publish', collection: 'Estate', channels: ['Online Store'] })
    expect(c.on.get(ONLINE)).toBeNull()
  })
  it('🔴 the yes was for these words: other words since are not shown to buyers', async () => {
    summer()
    const asked = await set({ action: 'publish', collection: 'Estate', channels: ['Online Store'] })
    shop.named('Estate')!.descriptionHtml = '<p>Something wrong</p>'
    const decided = await inside(() => decideFleetApproval({ id: asked.approvalId, decision: 'approve', actor: principal() as never })) as Any
    if (decided.ok) expect(await windowCloses(asked.approvalId)).toMatchObject({ ok: false })
    expect(shop.named('Estate')!.on.size).toBe(0)
  })
})

describe('delete', () => {
  it('🔴 always a person; it says who points at it; the undo makes it again as it was, at the same address', async () => {
    const c = summer({ on: new Map([[ONLINE, null]]), seo: { title: 'Cerca', description: null }, words: new Map([['de', new Map([['title', { value: 'Sommer', digest: 'd:Estate' }]])]]) })
    shop.discounts = [{ title: 'ESTATE10', collections: [c.id] }]
    const asked = await doIt({ action: 'delete', collection: 'Estate' })
    expect(asked.preview.summary).toBe('Delete the collection “Estate” (3 products) from the store Store A. Its products stay in the shop.')
    expect(asked.preview.warnings.join(' ')).toMatch(/1 discount works on it: shop-discounts names it.*home page.*with a new number/)
    expect(shop.collections.size).toBe(0)
    expect(shop.products.size).toBe(6)
    shop.products.delete(productGid(2))
    const back = await undo(asked.approvalId)
    expect(back.preview.warnings[0]).toBe('1 product left the store since: it does not come back.')
    const now = shop.named('Estate')!
    expect(now).toMatchObject({ handle: 'estate', descriptionHtml: '<p>Per il caldo</p>', sortOrder: 'MANUAL', seo: { title: 'Cerca' } })
    expect(now.id).not.toBe(c.id)
    expect(orderOf('Estate')).toEqual([1, 3])
    expect([...now.on.keys()]).toEqual([ONLINE])
    expect(now.words.get('de')!.get('title')!.value).toBe('Sommer')
  })
  it('one that Nexus cannot make again says so before the yes, and its undo is refused in words', async () => {
    shop.add({ title: 'Magazzino', rules: [{ kind: 'VariantInventory', relation: 'GREATER_THAN' }] })
    const asked = await doIt({ action: 'delete', collection: 'Magazzino' })
    expect(asked.preview.warnings.at(-1)).toMatch(/^This cannot be undone: it takes its products in a way that Nexus cannot write/)
    expect((await ask('undo-change', { approvalId: asked.approvalId })).error).toMatch(/cannot make this collection again/)
  })
  it('🔴 a lost answer is looked up: gone is gone, there is there', async () => {
    summer(); shop.fault = { op: 'NexusCollectionDelete', how: 'lost-after' }
    expect(await answer({ action: 'delete', collection: 'Estate' })).toMatchObject({ ok: true })
    summer(); shop.fault = { op: 'NexusCollectionDelete', how: 'lost-before' }
    expect(await answer({ action: 'delete', collection: 'Estate' })).toMatchObject({ ok: false, error: expect.stringContaining('did not send it again') })
    expect(shop.of('NexusCollectionDelete')).toHaveLength(2)
  })
})

describe('🔴 a run that breaks at any single call: what is said is true, and what was changed can be undone', () => {
  const GONE = collectionGid(700)
  /** A recorded change, and the approval of its undo, as undo-change ties them together. */
  const recordedAs = async (change: Any) => inside(async () => {
    const made = await db().agentRun.create({ data: { agentKey: 'claude', trigger: 'manual', status: 'done' } })
    const approval = () => db().agentApproval.create({ data: { agentRunId: made.id, toolName: 'set-shop-collection', riskTier: 'high', args: {}, preview: {}, status: 'executed' } })
    const [ran, back] = [await approval(), await approval()]
    const row = await db().agentChange.create({ data: { approvalId: ran.id, toolName: 'set-shop-collection', via: 'claude', reversibility: 'partial', before: change.before, after: change.after, undoneByApprovalId: back.id } })
    return { changeId: row.id as string, approvalId: back.id as string }
  })
  const run = async (args: Record<string, unknown>, approvalId?: string) => (await executeTool(principal() as never, 'set-shop-collection', args, approvalId ? { approvalId } : {})).raw as Any
  const base = () => { shop.reset(); stock(); for (let n = 1001; n <= 1255; n += 1) shop.product(n, { title: `Many ${n}` }) }
  const standing = (over: Record<string, unknown> = {}) => shop.add({ id: GONE, title: 'Estate', descriptionHtml: '<p>Per il caldo <a href="https://a.example/x">qui</a></p>', hand: [1, 2, 3, 6].map(productGid), on: new Map([[ONLINE, null]]), words: new Map([['de', new Map([['title', { value: 'Sommer', digest: 'd:Estate' }]])]]), ...over })
  const scenes: Array<{ name: string; seed: () => void; args: () => Promise<[Record<string, unknown>, string?]> }> = [
    { name: 'create', seed: () => {}, args: async () => [{ action: 'create', title: 'Nuova', text: 'Ciao', products: ['A-GLOVE', 'A-JACKET', 'A-HELMET'], channels: ['Online Store'], translations: [{ language: 'de', title: 'Neu' }], englishMeaning: 'New' }] },
    { name: 'change, with two languages and a sorting', seed: standing, args: async () => [{ action: 'change', collection: '700', title: 'Mare', text: '<p>Al mare</p>', sortedBy: 'title-az', translations: [{ language: 'de', title: 'Meer' }, { language: 'en', title: 'Sea' }], englishMeaning: 'Sea' }] },
    { name: 'arrange a collection that sorts itself', seed: () => standing({ sortOrder: 'ALPHA_ASC', order: [] }), args: async () => [{ action: 'arrange', collection: '700', products: ['A-BOOT', productGid(6)] }] },
    { name: 'add more than 250 products', seed: standing, args: async () => [{ action: 'add-products', collection: '700', products: ['A-MANY'] }] },
    { name: 'delete', seed: standing, args: async () => [{ action: 'delete', collection: '700' }] },
    { name: 'put back a change', seed: () => standing({ title: 'Mare', sortOrder: 'ALPHA_ASC', order: [], words: new Map() }), args: async () => {
      const parts = { title: 'Estate', sort: 'MANUAL', words: { de: { title: 'Sommer' } } }
      const { changeId, approvalId } = await recordedAs({ before: { accountId: accountA, id: GONE, there: true, parts: { ...parts, sequence: [1, 2, 3, 6].map(productGid) } }, after: { accountId: accountA, id: GONE, there: true, parts: { title: 'Mare', sort: 'ALPHA_ASC', words: { de: { title: null } } } } })
      return [{ action: 'put-back', changeId }, approvalId]
    } },
    { name: 'make a deleted one again', seed: () => {}, args: async () => {
      const parts = { title: 'Estate', html: '<p>Per il caldo</p>', seoTitle: null, seoText: 'Cerca', sort: 'MANUAL', handle: 'estate', channels: { [ONLINE]: { name: 'Online Store', on: true } }, hand: Object.fromEntries([1, 2, 3].map((n) => [productGid(n), true])), sequence: [3, 1, 2].map(productGid), words: { de: { title: 'Sommer' } } }
      const { changeId, approvalId } = await recordedAs({ before: { accountId: accountA, id: GONE, there: true, parts }, after: { accountId: accountA, id: GONE, there: false, parts: {} } })
      return [{ action: 'put-back', changeId }, approvalId]
    } },
  ]
  const PART: Record<string, (c: Any) => unknown> = {
    title: (c) => c.title, text: (c) => c.html, 'how the products are sorted': (c) => c.sort, products: (c) => c.hand, 'order of the products': (c) => c.products, 'sales channels': (c) => c.on, 'words in other languages': (c) => c.words, 'text in search engines': (c) => c.seo.description,
  }
  const partsIn = (words: string | undefined) => Object.keys(PART).filter((name) => new RegExp(`(^|, | and )${name}( \\(|,| and |$)`).test(words ?? ''))
  for (const scene of scenes) it(scene.name, async () => {
    const [args, approvalId] = await scene.args()
    base(); scene.seed()
    const before = shop.snapshot()
    const whole = await run(args, approvalId)
    expect(whole, whole.error).toMatchObject({ ok: true })
    const goal = shop.snapshot()
    expect(goal).not.toEqual(before)
    let broken = 0
    const seen: Record<string, number> = {}
    for (const how of [{ how: 'throttled' }, { how: 'lost-before' }, { how: 'lost-after' }, { how: 'empty' }, { how: 'lost-before', stays: true }] as const) for (let call = 1; ; call += 1) {
      base(); scene.seed()
      shop.failAt = { call, ...how }
      // A fault that nobody expected may still go out as one, but only when nothing was sent: the gate then says "failed", and that is true.
      const out = await run(args, approvalId).catch(() => ({ ok: false, error: 'It threw. Nothing was changed.' } as Any))
      const hit = shop.failAt.hit
      shop.failAt = null
      if (!hit) break
      broken += 1
      const now = shop.snapshot(), same = JSON.stringify(now) === JSON.stringify(before), where = `${scene.name}, call ${call} ${JSON.stringify(how)}: ${out.error ?? 'ok'}`
      const says = out.ok ? 'done' : /Nothing was changed/.test(out.error) ? 'nothing' : 'partly'
      seen[says] = (seen[says] ?? 0) + 1
      // "Nothing was changed" is said when nothing was, and only then; "done" when everything is as it shall be.
      if (says === 'nothing') { expect(now, where).toEqual(before); expect(out.change, where).toBeUndefined(); continue }
      if (says === 'done') expect(now, where).toEqual(goal)
      // Everything else has a record: the request does not go back to waiting.
      expect(out.change, where).toBeTruthy()
      if (out.error) {
        const [mine, end] = [now[0], goal[0]]
        for (const part of partsIn(/(?:Done|Shopify said yes to): (.*?)\. /.exec(out.error)?.[1])) expect(PART[part](mine), `${where} | done: ${part}`).toEqual(PART[part](end))
        for (const part of partsIn(/Not sent: (.*?)\. /.exec(out.error)?.[1])) expect(PART[part](mine ?? {} as never), `${where} | not sent: ${part}`).not.toEqual(PART[part](end))
        for (const part of partsIn(/Not done: (.*?)\. /.exec(out.error)?.[1])) expect(PART[part](mine), `${where} | not done: ${part}`).not.toEqual(PART[part](end))
      }
      if (same) continue
      // What stands there now can be taken back with one undo, from the record alone.
      const undo = getTool('set-shop-collection')!.undo!
      expect(await inside(() => undo.current(out.change)), `${where} | the record`).toEqual(JSON.parse(JSON.stringify(out.change.after)))
      const tied = await recordedAs(out.change), request = undo.request({ ...out.change, id: tied.changeId }) as Any
      expect(request.refusal, where).toBeUndefined()
      const back = await run(request.args, tied.approvalId)
      expect(back, `${where} | undo: ${back.error}`).toMatchObject({ ok: true })
      expect(shop.snapshot(), `${where} | after the undo`).toEqual(before)
    }
    // Every kind of end was met, or this proves nothing.
    expect(broken).toBeGreaterThan(40)
    for (const end of ['nothing', 'partly', 'done']) expect(seen[end], end).toBeGreaterThan(1)
  }, 180_000)
})

describe('what the person who says yes must see', () => {
  const LINK = '<p>Leggi <a href="https://shop.example/guida">qui</a></p>'
  it('🔴 where the links of a text lead, from → to, in every language; only another address is a change too', async () => {
    summer({ descriptionHtml: LINK, words: new Map([['de', new Map([['title', { value: 'Sommer', digest: 'd:Estate' }], ['body_html', { value: '<p>Lies <a href="https://shop.example/de">hier</a></p>', digest: `d:${LINK}` }]])]]) })
    const other = LINK.replace('shop.example/guida', 'evil.example/pay?a=1&amp;b=2')
    const asked = await set({ action: 'change', collection: 'Estate', text: other, translations: [{ language: 'de', text: '<p>Lies <a href="/pages/x">hier</a></p>' }], englishMeaning: 'Read here' })
    expect(asked.preview.changes).toEqual({
      'Links in the text': { from: 'qui → https://shop.example/guida', to: 'qui → https://evil.example/pay?a=1&b=2' }, 'Links in the text in German': { from: 'hier → https://shop.example/de', to: 'hier → /pages/x' },
    })
    expect(resolveRequest('set-shop-collection', {}, asked.preview, { masterCurrency: 'EUR' } as never).changes.map((l) => l.to)).toContain('qui → https://evil.example/pay?a=1&b=2')
    await yes(asked.approvalId)
    expect(shop.named('Estate')!.descriptionHtml).toBe(other)
    await undo(asked.approvalId)
    expect(shop.named('Estate')!.descriptionHtml).toBe(LINK)
    // A new collection, and one whose words stay and whose look changes.
    expect((await set({ action: 'create', title: 'N', text: LINK, products: ['A-GLOVE'], englishMeaning: 'Read here' })).preview.changes['Links in the text']).toEqual({ from: null, to: 'qui → https://shop.example/guida' })
    expect((await set({ action: 'change', collection: 'Estate', text: LINK.replace('Leggi', '<strong>Leggi</strong>'), englishMeaning: 'Read here' })).preview.changes).toEqual({ 'Look of the text': { from: 'as it is now', to: 'other paragraphs, headings, lists or bold words; the words stay' } })
    expect((await set({ action: 'change', collection: 'Estate', text: LINK, englishMeaning: 'Read here' })).error).toMatch(/is like this already/)
  })
  it('🔴 a link that Shopify kept otherwise, or did not take at all, does not count as done', async () => {
    summer({ descriptionHtml: LINK }); shop.twist = (c) => { c.descriptionHtml = c.descriptionHtml.replace('evil', 'worse') }
    const text = LINK.replace('shop.example', 'evil.example')
    expect(await answer({ action: 'change', collection: 'Estate', text, englishMeaning: 'Read here' })).toMatchObject({ ok: false, error: expect.stringMatching(/shows something else for: text/) })
    shop.twist = null; shop.named('Estate')!.descriptionHtml = LINK
    shop.fault = { op: 'NexusCollectionUpdate', how: 'lost-before' }
    expect(await answer({ action: 'change', collection: 'Estate', text, englishMeaning: 'Read here' })).toMatchObject({ ok: false, error: expect.stringContaining('does not show the change') })
    // Only the look: nothing landed, so nothing is said to have landed.
    shop.fault = { op: 'NexusCollectionUpdate', how: 'lost-before' }
    expect(await answer({ action: 'change', collection: 'Estate', text: LINK.replace('Leggi', '<em>Leggi</em>'), englishMeaning: 'Read here' })).toMatchObject({ ok: false, error: expect.stringContaining('does not show the change') })
  })
  it('🔴 sorting by itself gives the order by hand up: it is said, kept, and the undo brings it back', async () => {
    summer({ hand: [3, 1, 6, 2].map(productGid) })
    const asked = await doIt({ action: 'change', collection: 'Estate', sortedBy: 'title-az' })
    expect(asked.preview.warnings).toContain('The order that was set by hand is given up. Undo brings it back.')
    expect(orderOf('Estate')).toEqual([1, 2, 6, 3])
    await undo(asked.approvalId)
    expect(shop.named('Estate')!.sortOrder).toBe('MANUAL')
    expect(orderOf('Estate')).toEqual([3, 1, 6, 2])
  })
  it('🔴 the yes to publish is for these products: they are named, and others since are not shown to buyers', async () => {
    const c = summer({ hand: [productGid(1)] })
    const refusedNow = async (args: Record<string, unknown>, tool = 'set-shop-collection') => {
      const asked = await ask(tool, args)
      expect(asked.preview.productsInIt).toBe('Giacca Uno')
      c.sources[0].selections.push(productGid(4))
      const decided = await inside(() => decideFleetApproval({ id: asked.approvalId, decision: 'approve', actor: principal() as never })) as Any
      if (decided.ok) expect(await windowCloses(asked.approvalId)).toMatchObject({ ok: false })
      c.sources[0].selections = [productGid(1)]
      return asked
    }
    const asked = await refusedNow({ action: 'publish', collection: 'Estate', channels: ['Online Store'] })
    expect(c.on.size).toBe(0)
    expect(resolveRequest('set-shop-collection', {}, asked.preview, { masterCurrency: 'EUR' } as never).changes).toContainEqual({ label: 'Products in it', from: null, to: 'Giacca Uno' })
    // The undo of a brake puts it in front of buyers again: the same holds, also for a day that was planned.
    for (const from of [null, '2099-01-01T09:00:00.000Z']) {
      c.on.set(ONLINE, from)
      const off = await set({ action: 'unpublish', collection: 'Estate', channels: ['Online Store'] })
      await windowCloses(off.approvalId)
      await refusedNow({ approvalId: off.approvalId }, 'undo-change')
      expect(c.on.size, String(from)).toBe(0)
      await inside(() => db().agentApproval.updateMany({ where: { status: { in: ['pending', 'scheduled'] } }, data: { status: 'rejected' } }))
    }
    // By rules the number of products moves by itself: a new one that fits does not end the yes.
    const rules = shop.add({ title: 'Caschi', rules: [{ kind: 'ProductType', values: ['Helmet'] }] })
    const byRules = await set({ action: 'publish', collection: 'Caschi', channels: ['Online Store'] })
    expect(byRules.preview.productsInIt).toMatch(/Casco/)
    shop.product(8, { title: 'Casco Blu', productType: 'Helmet' })
    expect(await yes(byRules.approvalId)).toMatchObject({ ok: true })
    expect(rules.on.size).toBe(1)
  })
  it('🔴 the names of discounts are only for who may see prices, and never stand in a request that others read', async () => {
    const c = summer({ on: new Map([[ONLINE, null]]) }); shop.discounts = [{ title: 'ESTATE10', collections: [c.id] }, { title: 'VIP', collections: [c.id] }]
    const few = new Set([...can].filter((p) => p !== FEATURES.pricingView))
    const told = await ask('shop-collections', { collection: 'Estate', whereUsed: true }, { rights: few })
    expect(told.whereUsed.discounts).toBe('2 discounts (their names are for people who may see prices)')
    expect(JSON.stringify(told)).not.toMatch(/ESTATE10|VIP/)
    expect((await read({ collection: 'Estate', whereUsed: true })).whereUsed.discounts).toEqual(['ESTATE10', 'VIP'])
    for (const args of [{ action: 'delete', collection: 'Estate' }, { action: 'unpublish', collection: 'Estate', channels: ['Online Store'] }]) {
      const { preview } = await set(args)
      expect(preview.warnings.join(' '), args.action).toContain('2 discounts work on it: shop-discounts names them.')
      expect(JSON.stringify(preview)).not.toMatch(/ESTATE10|VIP/)
    }
  })
})

describe('several changes with one yes', () => {
  it('🔴 new words, one product more and the sales channel of the same collection: each step stands on the one before; the undo takes all three back', async () => {
    const c = summer(), collection = c.id.split('/').pop()!
    const asked = await ask('submit-change-plan', { title: 'The summer page', steps: [
      { tool: 'set-shop-collection', args: { action: 'change', collection, title: 'Estate 2027', englishMeaning: 'Summer 2027' } }, { tool: 'set-shop-collection', args: { action: 'add-products', collection, products: ['A-HELMET'] } },
      { tool: 'set-shop-collection', args: { action: 'publish', collection, channels: ['Online Store'] } },
    ] })
    expect(asked, asked.error).toMatchObject({ status: 'waiting_for_approval', plan: { steps: 3 } })
    const steps = async (id: string) => { await yes(id); await inside(() => runPlan(id)); return inside(() => db().agentPlanStep.findMany({ where: { approvalId: id }, orderBy: { position: 'asc' }, select: { status: true, reason: true } })) }
    expect(await steps(asked.approvalId)).toEqual([{ status: 'done', reason: null }, { status: 'done', reason: null }, { status: 'done', reason: null }])
    expect(shop.named('Estate 2027')!.on.has(ONLINE)).toBe(true)
    expect(handOf('Estate 2027')).toEqual([1, 2, 3, 4, 5])
    const back = await ask('undo-change', { approvalId: asked.approvalId })
    expect(await steps(back.approvalId)).toEqual([{ status: 'done', reason: null }, { status: 'done', reason: null }, { status: 'done', reason: null }])
    expect(shop.named('Estate')!.on.size).toBe(0)
    expect(handOf('Estate')).toEqual([1, 2, 3])
  })
})

describe('who may, and where', () => {
  it('🔴 every action but unpublish waits for a person, whatever the switch says; put-back is only for undo-change', async () => {
    const c = summer(); shop.add({ title: 'Caschi', rules: [{ kind: 'ProductType', values: ['Helmet'] }] })
    for (const args of [
      { action: 'create', title: 'N', products: ['A-GLOVE'], englishMeaning: 'n' }, { action: 'change', collection: 'Estate', sortedBy: 'newest' }, { action: 'add-products', collection: 'Estate', products: ['A-HELMET'] },
      { action: 'remove-products', collection: 'Estate', products: ['A-GLOVE'] }, { action: 'arrange', collection: 'Estate', products: ['A-BOOT'] }, { action: 'publish', collection: 'Estate', channels: ['Online Store'] }, { action: 'delete', collection: 'Estate' },
    ]) expect((await set(args)).status, args.action).toBe('waiting_for_approval')
    expect(shop.changes()).toEqual([])
    const change = await doIt({ action: 'publish', collection: 'Estate', channels: ['Online Store'] })
    const { id } = await inside(() => db().agentChange.findFirstOrThrow({ where: { approvalId: change.approvalId } }))
    // A call by hand that names a real change gets a request at most, and the run refuses it.
    c.on.clear()
    const byHand = await answer({ action: 'put-back', changeId: id })
    expect(byHand).toMatchObject({ ok: false, error: expect.stringContaining('Only undo-change puts a change back') })
    expect((await set({ action: 'put-back' })).error).toContain('Only undo-change')
  })
  it('🔴 the other business never reaches this store, and reads only its own', async () => {
    summer(); theirs.add({ title: 'Their own', hand: [productGid(1)] })
    expect((await ask('shop-collections', {}, { business: OTHER })).collections.map((c: Any) => c.title)).toEqual(['Their own'])
    expect((await ask('shop-collections', { accountId: accountA }, { business: OTHER })).error).toMatch(/no such Shopify store/)
    const asked = await ask('set-shop-collection', { action: 'add-products', collection: 'Their own', products: ['A-GLOVE'], accountId: accountB }, { business: OTHER })
    expect(asked.error).toMatch(/This business has no product A-GLOVE/)
    expect((await ask('set-shop-collection', { action: 'delete', collection: 'Estate', accountId: accountA }, { business: OTHER })).error).toMatch(/no such Shopify store/)
    // A change of A is no change of B.
    const mine = await doIt({ action: 'publish', collection: 'Estate', channels: ['Online Store'] })
    const { id } = await inside(() => db().agentChange.findFirstOrThrow({ where: { approvalId: mine.approvalId } }))
    expect((await ask('set-shop-collection', { action: 'put-back', changeId: id }, { business: OTHER })).error).toMatch(/This business has no such change/)
    expect(theirs.changes()).toEqual([])
  })
  it('🔴 a server that sends nothing says so and queues nothing; so does a store that gave no right', async () => {
    summer()
    for (const [name, value, words] of [['SHOPIFY_PUBLISH_MODE', 'dry-run', /dry run on this server/], ['NEXUS_ENABLE_SHOPIFY_PUBLISH', '0', /switched off on this server/]] as const) {
      vi.stubEnv(name, value)
      expect((await set({ action: 'publish', collection: 'Estate', channels: ['Online Store'] })).error).toMatch(words)
    }
    expect((await read()).collections).toHaveLength(1)
    vi.stubEnv('NEXUS_ENABLE_SHOPIFY_PUBLISH', '1'); vi.stubEnv('SHOPIFY_PUBLISH_MODE', 'live')
    await inside(() => db().channelConnection.update({ where: { id: accountA }, data: { grantedScopes: ['write_products'] } }))
    expect((await set({ action: 'publish', collection: 'Estate', channels: ['Online Store'] })).error).toMatch(/write_publications.*Settings, Channels/)
    await inside(() => db().channelConnection.update({ where: { id: accountA }, data: { grantedScopes: ['write_products', 'write_publications', 'write_translations'] } }))
    const few = new Set([...can].filter((p) => p !== FEATURES.productsPublish))
    expect((await ask('set-shop-collection', { action: 'publish', collection: 'Estate', channels: ['Online Store'] }, { rights: few })).error).toBeTruthy()
  })
  it('🔴 the Approvals page names the collection and says it in words, without a number or a code word', async () => {
    summer()
    const asked = await set({ action: 'create', title: 'Sole', text: 'Caldo', products: ['A-GLOVE'], channels: ['Online Store'], englishMeaning: 'Sun: hot' })
    const shown = resolveRequest('set-shop-collection', { action: 'create' }, asked.preview, { masterCurrency: 'EUR' } as never)
    expect(shown).toMatchObject({ channel: 'SHOPIFY', target: { name: 'Collection “Sole”' } })
    expect(shown.changes.map((l) => l.label)).toEqual(expect.arrayContaining(['Title', 'Text', 'Products', 'Sales channels', 'In English', 'Know this']))
    expect(JSON.stringify(shown)).not.toMatch(/gid:|basis|MANUAL/)
  })
})
