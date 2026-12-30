/**
 * Round 37 — shopify-changes and send-shopify-changes, through the doors a person and Claude use (the approval gate, the Approvals commit), on
 * PostgreSQL with the production schema (PGlite), with the REAL senders of the product sheet and a made-up store that keeps state
 * (test-support/shop-with-products.ts). Only the calls to Shopify are made up.
 */
import { randomUUID } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { FEATURES as F, FIELDS } from '@nexus/shared/permissions'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { shopWithProducts, type ShopWithProducts, type StoreProduct } from '../../../test-support/shop-with-products.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../../../lib/queue.js', () => ({ outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn(async () => ({ enqueued: false })) }))
vi.mock('../../product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(), refreshMany: vi.fn(), refreshInTransaction: vi.fn() } }))
vi.mock('../../pim/readiness-index.service.js', async () => (await import('../../../test-support/readiness-module-mock.js')).readinessModuleMock(vi.fn()))
const at = vi.hoisted(() => ({ store: null as any }))
vi.mock('../../shopify/admin-client.js', async (actual) => ({ ...(await actual<typeof import('../../shopify/admin-client.js')>()), shopifyAdmin: async () => ({ graphql: at.store.graphql, domain: 'test.myshopify.com' }) }))

// The moment from which own texts go: before every save of this suite, but for a test of older texts (`longAgo`).
const began = vi.hoisted(() => ({ at: new Date(0) }))
vi.mock('../../shopify/own-text-since.js', () => ({ get OWN_TEXT_SINCE() { return began.at } }))
// The photo plan has its own suite (images/photos-many.service.vitest.test.ts): here only what it is handed.
const photos = vi.hoisted(() => ({ place: null as any, started: [] as any[], refuse: null as string | null, asked: [] as string[] }))
vi.mock('../../images/photos-many.service.js', async (actual) => ({ ...(await actual<object>()),
  planPhotosMany: async (ids: string[]) => ({ missing: [], families: ids.map((id) => ({ id, places: photos.place ? [photos.place] : [] })) }),
  startPhotosMany: async (input: any) => { if (photos.refuse) return { started: [], refused: [{ reason: photos.refuse }] }; photos.started.push(input); return { started: input.families.map((f: any) => f.id), refused: [] } } }))
vi.mock('../../images/media-live.service.js', async (actual) => ({ ...(await actual<object>()), askLiveRead: async (id: string) => { photos.asked.push(id); return { started: true } } }))

import { callTool, type UserPrincipal } from '../call-tool.js'
import { runOrQueueTool } from '../approval-gate.service.js'
import { commitScheduledApproval, scheduleApproval } from '../../agent-fleet/approval-inbox.service.js'
import { queueDetail } from '../../agent-fleet/approval-queue.service.js'
import { lockedByPreview } from '../person-locks.js'
import { applyInformationCells } from '@nexus/shared/shopify-information-editing'
import { informationRegistry } from '@nexus/shared/shopify-information'
import { readInformation } from '../../shopify/information-gateway.js'
import { configureLinkedAutomation, runLinkedAutomation } from '../../shopify/linked-automation.service.js'
import { readLinkedFields, readLinkedStoreSchema } from '../../shopify/linked-products-gateway.js'
import { beginLinkedSync, getLinkedWorkspace, importLinkedFamily, previewLinkedWorkspace, saveLinkedWorkspace } from '../../shopify/linked-products.service.js'
import { writeContent } from '../../pim/content-write.js'
import { struckNotThereYet } from '../../pim/newest-price.js'

const A = LEGACY_WORKSPACE_ID
const business = { workspaceId: A, actorUserId: null, membershipId: null, roleKeys: [] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const EVERYTHING = new Set<string>([...Object.values(F), ...Object.values(FIELDS)])
let approverId = '', shopId = ''
const person = (permissions: Set<string> = EVERYTHING): UserPrincipal => ({ kind: 'user', userId: approverId, label: 'Shop approver', permissions: { isOwner: false, permissions }, workspace: business, via: 'claude' })
type Data = Record<string, any>
const db = () => database.client
let store: ShopWithProducts
const scope = () => ({ accountId: shopId, market: 'GLOBAL' })

async function ask(args: Data, tool = 'send-shopify-changes', who = person()) {
  const run = await inside(() => db().agentRun.create({ data: { agentKey: 'claude', trigger: 'manual', status: 'running', userId: approverId, via: 'claude' } }))
  return inside(() => runOrQueueTool(tool, args, who, run.id, { forceAsk: true })) as Promise<{ ok: boolean; mode?: string; approvalId?: string; preview?: Data; error?: string }>
}
async function yes(approvalId: string) {
  const parked = await inside(() => scheduleApproval({ id: approvalId, actor: { ...person(), via: 'app' } }))
  expect(parked, parked.error).toMatchObject({ ok: true, status: 'scheduled' })
  await inside(() => db().agentApproval.update({ where: { id: approvalId }, data: { executeAfter: new Date(Date.now() - 1000) } }))
  return inside(() => commitScheduledApproval(approvalId)) as Promise<{ ok: boolean; status?: string; error?: string; partly?: true }>
}
async function send(args: Data) { const asked = await ask(args); expect(asked, asked.error).toMatchObject({ ok: true, mode: 'queued' }); return { ...(await yes(asked.approvalId!)), approvalId: asked.approvalId!, preview: asked.preview! } }
const look = async (args: Data = {}, who = person()) => (await inside(() => callTool(who, 'shopify-changes', args))).visible as { ok: boolean; error?: string; data?: Data }
const preview = async (args: Data, who = person()) => (await inside(() => callTool(who, 'send-shopify-changes', args))).visible as { ok: boolean; error?: string; preview?: Data }
const changeOf = (approvalId: string) => inside(() => db().agentChange.findFirst({ where: { approvalId } }))

/** A product of the store with its family in Nexus, linked size by size. */
async function family(sku: string, product: StoreProduct, options: { paused?: boolean; sizes?: string[] } = {}): Promise<string> {
  return inside(async () => {
    const main = await db().product.create({ data: { sku, name: product.title, basePrice: '100.00', isParent: true } })
    const row = (productId: string, extra: Data) => db().channelListing.create({ data: { productId, channel: 'SHOPIFY', marketplace: 'GLOBAL', region: 'GLOBAL', channelMarket: 'SHOPIFY_GLOBAL', channelConnectionId: shopId, aliasKey: '', listingStatus: 'ACTIVE', isPublished: true, externalListingId: product.id.split('/').at(-1), syncPaused: options.paused ?? false, ...extra } as never })
    await row(main.id, {})
    for (const variant of product.variants) {
      const child = await db().product.create({ data: { sku: variant.sku, name: `${product.title} ${variant.title}`, basePrice: '100.00', parentId: main.id } })
      await row(child.id, { platformAttributes: { shopifyProductId: product.id.split('/').at(-1), variantId: variant.id.split('/').at(-1) } })
    }
    return main.id
  })
}
/** Cells saved into the draft of the product sheet, with the editor's own command. `value` as the sheet writes it. */
async function draft(productId: string, cells: Array<{ field: string; value: string | null; sku?: string; locale?: string }>) {
  await inside(async () => {
    const schema = await readLinkedStoreSchema(store.graphql), workspace = await getLinkedWorkspace(productId, scope()), registry = informationRegistry(schema)
    let next = workspace.draft
    for (const cell of cells) {
      const { rows } = await readInformation(store.graphql, workspace.suggestedProductIds, schema, cell.locale)
      const row = rows.find((r) => (cell.sku ? r.values.sku === cell.sku : r.kind === 'PRODUCT'))!, field = registry.find((f) => f.id === cell.field)!
      next = applyInformationCells(next, [{ row, field, value: cell.value }], rows, false)
    }
    await saveLinkedWorkspace(productId, scope(), { draft: next, expectedRevision: workspace.revision }, approverId)
  })
}
/** The listing's own title or description, as the product sheet and set-listing-content write it. */
const ownText = (productId: string, values: Data, language = 'it', state: 'reviewed' | 'draft' = 'reviewed') => inside(() => writeContent({ productId, label: 'Title', values, state, userId: approverId, address: { tier: 'pin', language, coordinate: { channel: 'SHOPIFY', market: 'GLOBAL', accountId: shopId } } } as never))
/** Everything saved until now was saved before own texts went to the store. */
const longAgo = async () => { await new Promise((resolve) => setTimeout(resolve, 20)); began.at = new Date(); await new Promise((resolve) => setTimeout(resolve, 20)) }
const field = (p: StoreProduct, key: string) => p.metafields.find((m) => m.key === key)?.value ?? null
const on = (p: StoreProduct) => [...p.publications.keys()].map((id) => store.publications.find((x) => x.id === id)!.name).sort()

beforeAll(async () => {
  database = await formulaDatabase()
  vi.stubEnv('NEXUS_AI_KILL_SWITCH', '')
  vi.stubEnv('NEXUS_ENABLE_SHOPIFY_PUBLISH', 'true')
  vi.stubEnv('SHOPIFY_PUBLISH_MODE', 'live')
  const role = await db().role.create({ data: { key: `SHOP_EDITOR_${randomUUID().slice(0, 8)}`, name: 'Editor', description: 'test', isSystem: false, permissions: [...EVERYTHING] } })
  approverId = (await db().userProfile.create({ data: { email: `${randomUUID()}@example.test`, status: 'active', displayName: 'Shop approver' } })).id
  await db().userRole.create({ data: { userId: approverId, roleId: role.id } })
  const membership = await db().workspaceMembership.create({ data: { workspaceId: A, userId: approverId, status: 'active' } })
  await db().workspaceMemberRole.create({ data: { membershipId: membership.id, roleId: role.id } })
  await inside(async () => {
    shopId = (await db().channelConnection.create({ data: { channelType: 'SHOPIFY', accountLabel: 'Test store', isActive: true, isPrimary: true, externalAccountId: 'SHOP-37A', region: 'test.myshopify.com' } as never })).id
    await db().marketplace.deleteMany({ where: { channel: 'SHOPIFY', code: 'GLOBAL' } })
    await db().marketplace.create({ data: { channel: 'SHOPIFY', code: 'GLOBAL', name: 'Shopify', region: 'GLOBAL', currency: 'EUR', language: 'it', languages: ['it', 'en'] } as never })
  })
}, 180_000)
beforeEach(() => { store = at.store = shopWithProducts(); began.at = new Date(0) })
// Every call that the real senders made, for a check against Shopify's own description of its API (outside the repository).
afterEach(() => { const file = process.env.NEXUS_SHOP_CALLS_FILE; if (file) appendFileSync(file, store.calls.map(({ query, variables }) => `${JSON.stringify({ query, variables })}\n`).join('')) })
afterAll(async () => { vi.unstubAllEnvs(); await database.close() })

describe('one product', () => {
  it('shows what waits line by line, sends exactly that after a yes, and reads it back', async () => {
    const p = store.add({ title: 'Giacca Alpina', descriptionHtml: '<p>Vecchia</p>', tags: ['moto'], variants: [{ sku: 'A-M' }, { sku: 'A-L' }], metafields: [{ namespace: 'custom', key: 'waterproof', type: 'boolean', value: 'false' }] })
    const id = await family('ALPINA', p)
    await draft(id, [{ field: 'metafield:PRODUCT:custom.waterproof', value: 'true' }, { field: 'metafield:PRODUCT:custom.care', value: 'Lavare a mano' }, { field: 'tags', value: '["moto","pioggia"]' }, { field: 'compareAtPrice', value: '129.00', sku: 'A-M' }])
    await ownText(id, { title: 'Giacca Alpina Pro' })
    const seen = await look({ product: 'A-M' })
    expect(seen, seen.error).toMatchObject({ ok: true })
    expect(seen.data).toMatchObject({ store: 'Test store', state: 'waits to be sent', product: { sku: 'ALPINA', productsInTheStore: 1 } })
    expect(seen.data!.changes).toEqual(expect.arrayContaining([
      { what: 'Title', language: 'it', from: 'Giacca Alpina', to: 'Giacca Alpina Pro' }, { what: 'Waterproof', from: 'No', to: 'Yes' }, { what: 'Care', language: 'it', from: null, to: 'Lavare a mano' },
      { what: 'Tags', language: 'it', from: 'moto', to: 'moto, pioggia' }, { of: 'A-M', what: 'Compare-at price', from: null, to: '129.00' },
    ]))
    expect(seen.data!.changes).toHaveLength(5)
    expect(store.writes()).toEqual([])
    const out = await send({ products: ['ALPINA'], inEnglish: 'Alpina jacket Pro; wash by hand; tags moto, rain' })
    expect(out, out.error).toMatchObject({ ok: true, status: 'executed' })
    expect(p).toMatchObject({ title: 'Giacca Alpina Pro', tags: ['moto', 'pioggia'], descriptionHtml: '<p>Vecchia</p>' })
    expect([field(p, 'waterproof'), field(p, 'care'), p.variants[0].compareAtPrice, p.variants[1].compareAtPrice]).toEqual(['true', 'Lavare a mano', '129.00', null])
    expect((await look({ product: 'ALPINA' })).data).toMatchObject({ state: 'nothing waits', changes: [] })
  })

  it('waits for a person, also while the changes of Claude need no approval; look-again does not', async () => {
    const { personLocked } = await import('../person-locks.js')
    for (const args of [{}, { action: 'send' }, { action: 'resume' }, { action: 'put-back' }, { action: 'anything' }]) expect(personLocked('send-shopify-changes', args), JSON.stringify(args)).toBe(true)
    expect(personLocked('send-shopify-changes', { action: 'look-again' })).toBe(false)
  })

  it('the preview says in one sentence what goes where and who sees it, and every line from → to', async () => {
    const p = store.add({ title: 'Guanto', variants: [{ sku: 'G-1' }] }), id = await family('GUANTO', p)
    await draft(id, [{ field: 'seo.title', value: 'Guanto moto' }])
    const refused = await preview({ products: ['GUANTO'] })
    expect(refused.error).toBe('inEnglish is needed: say in English what the new Italian texts say (SEO title (Italian)), for the person who says yes. Nothing was queued.')
    const { preview: seen } = await preview({ products: ['GUANTO'], inEnglish: 'Motorcycle glove' })
    expect(seen).toMatchObject({ action: 'send', summary: 'Sends 1 change of GUANTO to the Shopify store Test store: SEO title. Buyers see them at once.', changes: { 'SEO title (Italian)': { from: null, to: 'Guanto moto' } }, inEnglish: 'Motorcycle glove', totals: { products: 1, changes: 1 } })
    p.status = 'DRAFT'
    expect((await preview({ products: ['GUANTO'], inEnglish: 'x' })).preview!.summary).toMatch(/The product is not active in the store: buyers do not see them yet\.$/)
  })

  it('refuses when the draft or the store moved after the yes, and sends nothing', async () => {
    const p = store.add({ title: 'Casco', variants: [{ sku: 'C-1' }] }), id = await family('CASCO', p)
    await draft(id, [{ field: 'vendor', value: 'Nuova marca' }])
    const asked = await ask({ products: ['CASCO'] })
    await draft(id, [{ field: 'productType', value: 'Casco' }])
    const moved = await yes(asked.approvalId!)
    expect(moved.ok).toBe(false)
    expect(moved.error).toMatch(/revision changed|changed since/)
    // The store moved: the draft stands on an older value, and only a fresh look helps.
    const again = await ask({ products: ['CASCO'] })
    p.vendor = 'Somebody else'
    expect((await yes(again.approvalId!)).ok).toBe(false)
    expect(store.writes()).toEqual([])
    expect((await look({ product: 'CASCO' })).data).toMatchObject({ state: 'waits, and cannot go now', next: expect.stringContaining('look-again') })
    expect((await send({ products: ['CASCO'], action: 'look-again' })).ok).toBe(true)
    expect(store.writes()).toEqual([])
    const out = await send({ products: ['CASCO'] })
    expect(out, out.error).toMatchObject({ ok: true })
    expect(p).toMatchObject({ vendor: 'Nuova marca', productType: 'Casco' })
  })

  it('a stock number that moves the row of the listing does not stop a send that was approved', async () => {
    const p = store.add({ title: 'Stivale', variants: [{ sku: 'S-1' }] }), id = await family('STIVALE', p)
    await draft(id, [{ field: 'vendor', value: 'Marca' }, { field: 'productType', value: 'Stivale' }])
    const bump = () => inside(() => db().channelListing.updateMany({ where: { productId: id }, data: { version: { increment: 1 } } }))
    const asked = await ask({ products: ['STIVALE'] })
    await bump()
    let left = 3
    store.between = async (name) => { if (name === 'NexusInformationProductUpdate' && left-- > 0) await bump() }
    const out = await yes(asked.approvalId!)
    expect(out, out.error).toMatchObject({ ok: true })
    expect(p).toMatchObject({ vendor: 'Marca', productType: 'Stivale' })
    // Each field was written once: after the row moved the store is read first.
    expect(store.writes().filter((n) => n === 'NexusInformationProductUpdate')).toHaveLength(2)
  })

  it('an answer that never came: the true state in words, nothing sent twice, and resume finishes it', async () => {
    const p = store.add({ title: 'Pantalone', variants: [{ sku: 'P-1' }] }), id = await family('PANTALONE', p)
    await draft(id, [{ field: 'vendor', value: 'Uno' }, { field: 'productType', value: 'Due' }, { field: 'handle', value: 'tre' }])
    let updates = 0
    store.fail = (name) => (name === 'NexusInformationProductUpdate' && ++updates === 2 ? 'lost' : null)
    const out = await send({ products: ['PANTALONE'] })
    expect(out).toMatchObject({ ok: true, partly: true })
    expect(out.error).toMatch(/PANTALONE: 1 of 3 changes are in the store and were read back\. It stopped: .*HTTP 502.*Nobody knows whether the change after them arrived.*Ask again with action resume\./)
    expect(p).toMatchObject({ vendor: 'Uno', productType: 'Due', handle: 'pantalone' })
    expect(updates).toBe(2)
    store.fail = null
    expect((await look({ product: 'PANTALONE' })).data).toMatchObject({ state: 'a send stopped half way', halfSent: expect.stringMatching(/^1 of 3 changes are in the store\. It stopped:/), next: expect.stringContaining('action resume') })
    expect((await look()).data!.products).toEqual(expect.arrayContaining([expect.objectContaining({ sku: 'PANTALONE', halfSent: expect.stringContaining('1 of 3') })]))
    expect((await preview({ products: ['PANTALONE'] })).error).toBe('PANTALONE: a send of it stopped half way (1 of 3): use action resume first. Nothing was queued.')
    const rest = await send({ products: ['PANTALONE'], action: 'resume' })
    expect(rest, rest.error).toMatchObject({ ok: true })
    expect(rest.preview.summary).toBe('Goes on with a send that stopped half way: PANTALONE to the Shopify store Test store (1 of 3 are there): Vendor, Product type and URL handle. Buyers see them at once.'.replace(' and URL', ', URL'))
    expect(p.handle).toBe('tre')
    // The second one had arrived: resume read it and wrote only the third.
    expect(store.writes().filter((n) => n === 'NexusInformationProductUpdate')).toHaveLength(3)
  })

  it('Shopify says no: its own words, the draft stays, nothing is called sent', async () => {
    const p = store.add({ title: 'Cintura', variants: [{ sku: 'B-1' }] }), id = await family('CINTURA', p)
    await draft(id, [{ field: 'vendor', value: 'Altra' }])
    store.fail = (name) => (name === 'NexusInformationProductUpdate' ? 'refused' : null)
    const out = await send({ products: ['CINTURA'] })
    expect(out).toMatchObject({ ok: true, partly: true })
    expect(out.error).toMatch(/0 of 1 changes are in the store.*The store does not take this value.*action look-again first/)
    expect(p.vendor).toBe('Test brand')
    // The draft can be changed again after a fresh look.
    await expect(draft(id, [{ field: 'vendor', value: 'Terza' }])).rejects.toThrow(/Resume the pending synchronization/)
    store.fail = (name) => (name === 'NexusInformationProductUpdate' ? 'denied' : null)
    expect((await send({ products: ['CINTURA'], action: 'resume' })).error).toMatch(/Access denied/)
    store.fail = null
    expect((await send({ products: ['CINTURA'], action: 'look-again' })).ok).toBe(true)
    await draft(id, [{ field: 'vendor', value: 'Terza' }])
    expect((await send({ products: ['CINTURA'] })).partly).toBeUndefined()
    expect(p.vendor).toBe('Terza')
  })

  it('a paused listing: metafields still go, everything else waits and says how to let it go', async () => {
    const p = store.add({ title: 'Tuta', variants: [{ sku: 'T-1' }] }), id = await family('TUTA', p, { paused: true })
    await draft(id, [{ field: 'metafield:PRODUCT:custom.waterproof', value: 'true' }])
    await ownText(id, { title: 'Tuta nuova' })
    const seen = (await look({ product: 'TUTA' })).data!
    expect(seen).toMatchObject({ state: 'waits to be sent', changes: [{ what: 'Waterproof', from: null, to: 'Yes' }], warnings: ['The title or description of this listing waits: its sync is paused.'] })
    expect((await send({ products: ['TUTA'] })).ok).toBe(true)
    expect([field(p, 'waterproof'), p.title]).toEqual(['true', 'Tuta'])
    await draft(id, [{ field: 'vendor', value: 'Altra' }])
    expect((await look({ product: 'TUTA' })).data).toMatchObject({ state: 'waits, and cannot go now', stopped: expect.stringMatching(/paused.*set-listing-stock with resume-sync/i) })
    expect((await preview({ products: ['TUTA'] })).error).toMatch(/^TUTA: .*paused/i)
  })

  it('the listing’s own title: only a text written for this listing, only when the store has another one, never one that nobody reviewed', async () => {
    const p = store.add({ title: 'Zaino', descriptionHtml: '<p>Comodo &amp; leggero</p>', variants: [{ sku: 'Z-1' }] }), id = await family('ZAINO', p)
    // The shared text is another one, and so are the columns of an old import: neither is a text of this listing.
    await inside(() => db().product.update({ where: { id }, data: { name: 'Shared title', description: 'Shared description' } }))
    await inside(() => db().channelListing.updateMany({ where: { productId: id }, data: { title: 'Old import', titleOverride: 'Old import', followMasterTitle: false } as never }))
    expect((await look({ product: 'ZAINO' })).data).toMatchObject({ state: 'nothing waits' })
    // The same description in another spelling is the same description.
    await ownText(id, { description: '<p>Comodo & leggero</p>' })
    expect((await look({ product: 'ZAINO' })).data).toMatchObject({ state: 'nothing waits' })
    await ownText(id, { title: 'Zaino da moto', description: '<p>Comodo & <b>impermeabile</b></p>' })
    expect((await look({ product: 'ZAINO' })).data!.changes.map((c: Data) => c.what)).toEqual(['Title', 'Description'])
    // An AI text that nobody reviewed stays, and says why.
    await inside(() => db().channelListingTranslation.updateMany({ where: { channelListing: { productId: id } }, data: { source: 'ai', reviewedAt: null } }))
    expect((await look({ product: 'ZAINO' })).data).toMatchObject({ state: 'nothing waits', warnings: ['2 titles and descriptions (ZAINO: title, ZAINO: description) stay in Nexus: an AI wrote it and nobody reviewed it. Review it in the product sheet.'] })
    await inside(() => db().channelListingTranslation.updateMany({ where: { channelListing: { productId: id } }, data: { source: 'manual', reviewedAt: new Date() } }))
    // Shopify keeps a description in its own spelling and takes markup out: that is an arrival, not a fault.
    store.spells = (html) => html.replace(/ & /g, ' &amp; ').replace(/<\/?b>/g, '')
    const out = await send({ products: ['ZAINO'], inEnglish: 'Motorcycle backpack' })
    expect(out, out.error).toMatchObject({ ok: true })
    expect(p).toMatchObject({ title: 'Zaino da moto', descriptionHtml: '<p>Comodo &amp; impermeabile</p>' })
  })

  it('a title in another language goes when its source stands, and waits one send when the source changes too', async () => {
    const p = store.add({ title: 'Gilet', variants: [{ sku: 'V-1' }] }), id = await family('GILET', p)
    await ownText(id, { title: 'Vest' }, 'en')
    expect((await look({ product: 'GILET' })).data!.changes).toEqual([{ what: 'Title', language: 'en', from: null, to: 'Vest' }])
    await ownText(id, { title: 'Gilet nuovo' })
    const both = (await look({ product: 'GILET' })).data!
    expect(both.changes).toEqual([{ what: 'Title', language: 'it', from: 'Gilet', to: 'Gilet nuovo' }])
    expect(both.warnings).toEqual(['GILET: title (English) goes with the next send: a translation belongs to the text that is in the store, and that one changes now.'])
    expect((await send({ products: ['GILET'], inEnglish: 'New vest' })).ok).toBe(true)
    expect((await send({ products: ['GILET'] })).ok).toBe(true)
    expect(p).toMatchObject({ title: 'Gilet nuovo', translations: { en: { title: 'Vest' } } })
  })

  it('a title that somebody changed in the store after Nexus sent it is not written over by the next send of something else', async () => {
    const p = store.add({ title: 'Marsupio', variants: [{ sku: 'N-1' }] }), id = await family('MARSUPIO', p)
    await ownText(id, { title: 'Marsupio Pro' })
    expect((await send({ products: ['MARSUPIO'], inEnglish: 'Pro' })).ok).toBe(true)
    p.title = 'Marsupio, changed by a person'
    await draft(id, [{ field: 'vendor', value: 'Nuova' }])
    const seen = (await look({ product: 'MARSUPIO' })).data!
    expect(seen.changes).toEqual([{ what: 'Vendor', from: 'Test brand', to: 'Nuova' }])
    expect(seen.warnings).toEqual(['MARSUPIO: title: somebody changed it in the store after Nexus sent it. The store keeps its text. To send the one of Nexus again, change it in Nexus first.'])
    expect((await look()).data!.products.find((x: Data) => x.sku === 'MARSUPIO')).toMatchObject({ fields: 1, titleAndDescription: 0 })
    expect((await send({ products: ['MARSUPIO'] })).ok).toBe(true)
    expect(p).toMatchObject({ title: 'Marsupio, changed by a person', vendor: 'Nuova' })
    await ownText(id, { title: 'Marsupio Nuovo' })
    expect((await look({ product: 'MARSUPIO' })).data!.changes).toEqual([{ what: 'Title', language: 'it', from: 'Marsupio, changed by a person', to: 'Marsupio Nuovo' }])
  })

  it('a text that stood in Nexus before own texts went to the store goes nowhere by itself, whatever else of its row is saved, until it is changed', async () => {
    const p = store.add({ title: 'Zaino', descriptionHtml: '<p>Comodo</p>', variants: [{ sku: 'OL-1' }] }), id = await family('OLDTEXT', p)
    await ownText(id, { title: 'Zaino', description: '<p>Comodo</p>' }); await longAgo()
    p.title = 'Zaino moto 2027 (typed in Shopify)'; p.descriptionHtml = '<p>Comodo, nuovo testo scritto in Shopify</p>'
    await draft(id, [{ field: 'vendor', value: 'Nuova' }])
    const seen = (await look({ product: 'OLDTEXT' })).data!
    expect(seen.changes).toEqual([{ what: 'Vendor', from: 'Test brand', to: 'Nuova' }])
    expect(seen.warnings).toEqual(['2 titles and descriptions (OLDTEXT: title, OLDTEXT: description): saved in Nexus before 30 December 2026; the store has others. To send one, save it again in Nexus with a change.'])
    // The press of the page is the same review.
    const { plan } = await inside(() => previewLinkedWorkspace(id, scope()))
    expect(plan.nativeEdits!.map((e) => e.field)).toEqual(['vendor'])
    expect((await send({ products: ['OLDTEXT'] })).ok).toBe(true)
    expect(p).toMatchObject({ title: 'Zaino moto 2027 (typed in Shopify)', descriptionHtml: '<p>Comodo, nuovo testo scritto in Shopify</p>', vendor: 'Nuova' })
    expect((await look()).data!.products.some((x: Data) => x.sku === 'OLDTEXT')).toBe(false)
    // Title and description stand in one row: a new description takes the old title with it nowhere.
    await ownText(id, { description: '<p>Comodo e leggero</p>' })
    expect((await look({ product: 'OLDTEXT' })).data).toMatchObject({ changes: [{ what: 'Description', to: 'Comodo e leggero' }], warnings: ['OLDTEXT: title: saved in Nexus before 30 December 2026; the store has another one. To send it, save it again in Nexus with a change.'] })
    // Another title, and an undo that puts the old one back: it is the old one again.
    await ownText(id, { title: 'Zaino X' })
    expect((await look({ product: 'OLDTEXT' })).data!.changes).toHaveLength(2)
    await ownText(id, { title: 'Zaino' })
    expect((await look({ product: 'OLDTEXT' })).data!.changes.map((c: Data) => c.what)).toEqual(['Description'])
    await ownText(id, { title: 'Zaino moto' })
    expect((await send({ products: ['OLDTEXT'], inEnglish: 'Backpack' })).ok).toBe(true)
    expect(p).toMatchObject({ title: 'Zaino moto', descriptionHtml: '<p>Comodo e leggero</p>' })
  })
  it('the store’s own words that an import recorded are the store’s: a later change there is not written over; changed in Nexus, the text goes', async () => {
    const p = store.add({ title: 'Casco', variants: [{ sku: 'IM-1' }] }), id = await family('IMPORTED', p)
    await inside(() => writeContent({ productId: id, label: 'Import', values: { title: 'Casco' }, state: 'reviewed', fromChannel: true, address: { tier: 'pin', language: 'it', coordinate: { channel: 'SHOPIFY', market: 'GLOBAL', accountId: shopId } } } as never))
    expect((await look({ product: 'IMPORTED' })).data!.warnings).toBeUndefined()
    p.title = 'Casco 2027'
    await draft(id, [{ field: 'vendor', value: 'Nuova' }])
    expect((await look({ product: 'IMPORTED' })).data).toMatchObject({ changes: [{ what: 'Vendor' }], warnings: ['IMPORTED: title: Nexus read it from the store, and the store has another one now. The store keeps its text. To send the one of Nexus, save it again in Nexus with a change.'] })
    expect((await send({ products: ['IMPORTED'] })).ok).toBe(true)
    expect(p.title).toBe('Casco 2027')
    await ownText(id, { title: 'Casco integrale' })
    expect((await send({ products: ['IMPORTED'], inEnglish: 'Helmet' })).ok).toBe(true)
    // Back to the first words, after Nexus sent others: somebody wants them there now.
    await ownText(id, { title: 'Casco' })
    expect((await look({ product: 'IMPORTED' })).data!.changes).toEqual([{ what: 'Title', language: 'it', from: 'Casco integrale', to: 'Casco' }])
  })
  it('a text that the store had already when Nexus sent something is written down like a sent one', async () => {
    const p = store.add({ title: 'Uguale', variants: [{ sku: 'EQ-1' }] }), id = await family('EQUAL', p)
    await ownText(id, { title: 'Uguale' }); await ownText(id, { title: 'Same' }, 'en'); p.translations.en = { title: 'Same' }
    await draft(id, [{ field: 'vendor', value: 'Prima' }])
    expect((await send({ products: ['EQUAL'] })).ok).toBe(true)
    p.title = 'Another'; p.translations.en = { title: 'Another in English' }
    await draft(id, [{ field: 'vendor', value: 'Seconda' }])
    expect((await look({ product: 'EQUAL' })).data!.changes.map((c: Data) => c.what)).toEqual(['Vendor'])
  })
  it('a family of many colours says once why its texts wait', async () => {
    const colours = Array.from({ length: 12 }, (_, i) => store.add({ title: `Tuta ${i}`, descriptionHtml: '<p>Vecchia</p>', variants: [{ sku: `MC-${String(i).padStart(2, '0')}` }] }))
    const id = await family('MANYCOLOURS', { ...colours[0], variants: colours.flatMap((c) => c.variants) } as StoreProduct)
    await inside(async () => {
      await db().channelListing.updateMany({ where: { productId: id }, data: { externalListingId: null } })
      for (const colour of colours) {
        const size = await db().product.findFirstOrThrow({ where: { sku: colour.variants[0].sku } })
        await db().channelListing.updateMany({ where: { productId: size.id }, data: { externalListingId: colour.id.split('/').at(-1), platformAttributes: { shopifyProductId: colour.id.split('/').at(-1), variantId: colour.variants[0].id.split('/').at(-1) } } })
        await writeContent({ productId: size.id, label: 'Text', values: { title: 'Prima', description: '<p>Prima</p>' }, state: 'reviewed', address: { tier: 'pin', language: 'it', coordinate: { channel: 'SHOPIFY', market: 'GLOBAL', accountId: shopId } } } as never)
      }
    })
    await longAgo()
    expect((await look({ product: 'MANYCOLOURS' })).data!.warnings).toEqual(['24 titles and descriptions (MC-00: title, MC-00: description, MC-01: title and 21 more): saved in Nexus before 30 December 2026; the store has others. To send one, save it again in Nexus with a change.'])
  })
  it('Shopify takes markup out of a description that Nexus sent: nobody changed it, so nothing is said; another link is a change', async () => {
    const p = store.add({ title: 'Guanto', descriptionHtml: '<p>Vecchio</p>', variants: [{ sku: 'MK-1' }] }), id = await family('MARKUPOUT', p)
    store.spells = (html) => html.replace(/ (class|style|onclick)="[^"]*"/g, '').replace(/<\/?span>/g, '')
    await ownText(id, { description: '<div class="x"><p style="color:red" onclick="go()">Nuovo <span>testo</span></p><a href="https://a.example/1">qui</a></div>' })
    expect((await send({ products: ['MARKUPOUT'], inEnglish: 'New text' })).ok).toBe(true)
    const after = (await look({ product: 'MARKUPOUT' })).data!
    expect(after).toMatchObject({ state: 'nothing waits', changes: [] })
    expect(after.warnings).toBeUndefined()
    p.descriptionHtml = p.descriptionHtml.replace('a.example/1', 'b.example/9')
    expect((await look({ product: 'MARKUPOUT' })).data!.warnings).toEqual([expect.stringMatching(/^MARKUPOUT: description: somebody changed it in the store after Nexus sent it/)])
  })
  it('an own title that waits does not hold up the automation of the family, which never sends it; a cell of the draft does', async () => {
    const metafields = (value: string) => [{ namespace: 'custom', key: 'care', type: 'multi_line_text_field', value }]
    const p = store.add({ title: 'Uno', variants: [{ sku: 'FA-1' }], metafields: metafields('Lavare a mano') }), q = store.add({ title: 'Due', variants: [{ sku: 'FA-2' }], metafields: metafields('Altro') }), id = await family('AUTOFAMILY', p)
    const linked = async (extra: Data = {}) => inside(async () => {
      const [first, second] = [await importLinkedFamily(store.graphql, p.id, null), await importLinkedFamily(store.graphql, q.id, null)], now = await getLinkedWorkspace(id, scope())
      const baseline = await readLinkedFields(store.graphql, [p.id, q.id].map((ownerId) => ({ ownerId, namespace: 'custom', key: 'care' })))
      return saveLinkedWorkspace(id, scope(), { expectedRevision: now.revision, draft: { ...first, members: [...first.members, ...second.members], sharedFields: [{ namespace: 'custom', key: 'care', sourceProductId: p.id, excludedProductIds: [], baseline }], ...extra } }, approverId)
    })
    const enable = async () => { const { workspace, plan } = await inside(() => previewLinkedWorkspace(id, scope())); return { plan, on: inside(() => configureLinkedAutomation(id, scope(), { mode: 'AUTOMATIC', expectedRevision: workspace.revision, planRevision: plan.revision })) } }
    await linked(); await ownText(id, { title: 'Un altro titolo' })
    const { plan, on: enabled } = await enable()
    // What the page showed holds the title too, and its revision is the one that counts.
    expect(plan.nativeEdits!.map((e) => e.field)).toEqual(['title'])
    expect((await enabled).automation).toMatchObject({ mode: 'AUTOMATIC' })
    expect((await inside(() => runLinkedAutomation(id, scope()))).automation).toMatchObject({ status: 'VERIFIED' })
    expect([field(q, 'care'), p.title]).toEqual(['Lavare a mano', 'Uno'])
    await draft(id, [{ field: 'vendor', value: 'Nuova' }])
    await expect((await enable()).on).rejects.toThrow('Review and synchronize saved cell and gallery changes manually before enabling automation.')
  })

  it('sales channels stand by name, and are added and taken off exactly', async () => {
    const p = store.add({ title: 'Sella', on: ['Online Store', 'Shop'], variants: [{ sku: 'X-1' }] }), id = await family('SELLA', p)
    await draft(id, [{ field: 'salesChannels', value: JSON.stringify([{ publicationId: store.publications[0].id, publishDate: null }, { publicationId: store.publications[2].id, publishDate: null }]) }])
    expect((await look({ product: 'SELLA' })).data!.changes).toEqual([{ what: 'Sales channels', from: 'Online Store, Shop', to: 'Online Store, Facebook & Instagram' }])
    expect((await send({ products: ['SELLA'] })).ok).toBe(true)
    expect(on(p)).toEqual(['Facebook & Instagram', 'Online Store'])
  })

  it('photos: how many come and go, whose photo goes with them, and the text of a photo that changes everywhere', async () => {
    const p = store.add({ title: 'Borsa', photos: ['uno', 'due', 'tre'], variants: [{ sku: 'BO-1' }] }), id = await family('BORSA', p), [one, two, three] = p.media
    p.variants[0].media = [three]
    await inside(async () => {
      const workspace = await getLinkedWorkspace(id, scope()), { rows } = await readInformation(store.graphql, [p.id], await readLinkedStoreSchema(store.graphql))
      const row = rows[0]
      await saveLinkedWorkspace(id, scope(), { expectedRevision: workspace.revision, draft: { ...workspace.draft, informationOnly: true, members: [{ id: p.id, title: p.title, handle: p.handle, image: null }],
        mediaEdits: [{ productId: p.id, ownerLabel: p.title, value: row.media.map((m) => m.id), nextValue: [two, one], membershipChanged: true, added: [], altEdits: [{ id: one, value: 'uno', nextValue: 'Borsa rossa' }], sharedAltConfirmed: true }] } }, approverId)
    })
    const seen = (await look({ product: 'BORSA' })).data!
    expect(seen.changes).toEqual([{ what: 'Photos', from: '3 photos', to: '2 photos (1 taken off, another order)', also: 'These sizes lose their own photo: BO-1' }, { what: 'Text of a photo', language: 'it', from: 'uno', to: 'Borsa rossa', also: expect.stringContaining('everywhere the store uses this photo') }])
    // Who may send but not touch photos cannot ask for it.
    const noPhotos = new Set([...EVERYTHING].filter((right) => right !== F.productsImagesEdit))
    expect((await preview({ products: ['BORSA'], inEnglish: 'Red bag' }, person(noPhotos))).error).toBe('BORSA: the person who asks may not change photos. Nothing was queued.')
    const out = await send({ products: ['BORSA'], inEnglish: 'Red bag' })
    expect(out, out.error).toMatchObject({ ok: true })
    expect([p.media, store.files.get(one)!.alt]).toEqual([[two, one], 'Borsa rossa'])
    expect((await inside(() => callTool(person(), 'undo-change', { approvalId: out.approvalId }))).visible).toMatchObject({ ok: false, error: expect.stringContaining('Photos are not put back from here') })
  })

  it('a price outside the limits of the product does not go; a cost is never shown', async () => {
    const p = store.add({ title: 'Paraschiena', variants: [{ sku: 'K-1' }] }), id = await family('PARASCHIENA', p)
    await inside(() => db().product.updateMany({ where: { sku: 'K-1' }, data: { minPrice: 80 } }))
    await draft(id, [{ field: 'cost', value: '33.33', sku: 'K-1' }])
    const seen = await look({ product: 'K-1' })
    expect(seen.data!.changes).toEqual([{ of: 'K-1', what: 'Cost', from: null, to: 'another cost (it is not shown here: see the product sheet)' }])
    expect(JSON.stringify(seen)).not.toContain('33.33')
    await draft(id, [{ field: 'price', value: '50.00', sku: 'K-1' }])
    expect((await look({ product: 'K-1' })).data).toMatchObject({ state: 'waits, and cannot go now', stopped: expect.stringMatching(/80/) })
    expect((await ask({ products: ['K-1'] })).ok).toBe(false)
  })

  it('says what another way takes: sizes the store does not have, a product that Nexus made', async () => {
    const p = store.add({ title: 'Collare', variants: [{ sku: 'CO-1' }] }), id = await family('COLLARE', p)
    await inside(async () => {
      await db().product.create({ data: { sku: 'CO-2', name: 'Collare 2', basePrice: '10.00', parentId: id } })
      const row = await db().channelListing.findFirstOrThrow({ where: { productId: id } })
      await db().channelListing.update({ where: { id: row.id }, data: { platformAttributes: { _nexusContentPublish: { productId: p.id, status: 'VERIFIED' } } } })
    })
    expect((await look({ product: 'COLLARE' })).data!.anotherWay).toEqual([expect.stringMatching(/^Sizes that the store does not have yet: CO-2\. A person adds them/), expect.stringMatching(/^Nexus made this product\..*a person sends the whole product again/)])
  })

  it('answers in words when the product is not there, not in the store, or the server is switched off', async () => {
    await inside(() => db().product.create({ data: { sku: 'NOT-IN-STORE', name: 'Nuovo', basePrice: '10.00' } }))
    expect((await look({ product: 'NOBODY' })).error).toBe('NOBODY: Nexus has no such product.')
    expect((await preview({ products: ['NOT-IN-STORE'] })).error).toBe('NOT-IN-STORE: it is not in this store yet: publish-listing makes it there. Nothing was queued.')
    vi.stubEnv('NEXUS_ENABLE_SHOPIFY_PUBLISH', 'false')
    try { expect((await preview({ products: ['NOT-IN-STORE'] })).error).toBe('Shopify publishing is switched off on this server: nothing would be sent. Nothing was queued.') } finally { vi.stubEnv('NEXUS_ENABLE_SHOPIFY_PUBLISH', 'true') }
  })
})

/** The card of the Approvals page, as the person who decides reads it: every line, cut where the page cuts it. */
const card = async (approvalId: string) => ((await inside(() => queueDetail(approvalId, { ...person(), via: 'app' } as never))) as unknown as { allChanges: Array<{ label: string; from: string | null; to: string | null }> }).allChanges

describe('what the one who says yes must read (the fresh reader, 30 December)', () => {
  it('one product with 24 prices: every price stands on the card, equal ones together, before any text', async () => {
    const sizes = Array.from({ length: 24 }, (_, i) => ({ sku: `HP-${i + 1}` })), p = store.add({ title: 'Many', variants: sizes }), id = await family('MANY-PRICES', p)
    await draft(id, [{ field: 'seo.title', value: 'Titolo' }, ...sizes.map((v, i) => ({ field: 'price', value: i === 23 ? '1.00' : '99.00', sku: v.sku }))])
    const asked = await ask({ products: ['MANY-PRICES'], inEnglish: 'Title' }), lines = await card(asked.approvalId!)
    expect(lines.slice(0, 3)).toEqual([
      { label: 'Price in 23 places', from: '100.00', to: `99.00 for ${sizes.slice(0, 23).map((v) => v.sku).join(', ')}` }, { label: 'HP-24: Price', from: '100.00', to: '1.00' }, { label: 'SEO title (Italian)', from: null, to: 'Titolo' },
    ])
  })
  it('several products: a price, a status and a sales channel have their own lines, whatever long texts stand beside them; a cut text says how long it is and names what is left out', async () => {
    const q = store.add({ title: 'Quilt', descriptionHtml: '<p>Old</p>', on: ['Online Store'], variants: [{ sku: 'QU-1' }] }), id = await family('QUILT', q), r = store.add({ title: 'Other', variants: [{ sku: 'QU-2' }] }), other = await family('QUILT-2', r)
    await ownText(id, { title: 'A title that is long '.repeat(6).trim(), description: `<p>${'Words and words. '.repeat(200)}</p>` })
    await ownText(id, { title: 'An English title that is long '.repeat(6).trim(), description: `<p>${'English words. '.repeat(20)}</p>` }, 'en')
    await draft(id, [{ field: 'metafield:PRODUCT:custom.care', value: 'Wash '.repeat(60) }, { field: 'seo.title', value: 'Seo title '.repeat(20) }, { field: 'seo.description', value: 'Seo words '.repeat(40) }, { field: 'vendor', value: 'Brand '.repeat(20) }, { field: 'tags', value: JSON.stringify(Array.from({ length: 30 }, (_, i) => `Tag number ${i}`)) }, { field: 'productType', value: 'Type '.repeat(20) }, { field: 'price', value: '1.00', sku: 'QU-1' }, { field: 'inventoryPolicy', value: 'CONTINUE', sku: 'QU-1' }, { field: 'status', value: 'DRAFT' }, { field: 'salesChannels', value: '[]' }])
    await draft(other, [{ field: 'vendor', value: 'V' }])
    const asked = await ask({ products: ['QUILT', 'QUILT-2'], inEnglish: 'x' }), lines = await card(asked.approvalId!)
    expect(lines).toEqual(expect.arrayContaining([{ label: 'QUILT · QU-1: Price', from: '100.00', to: '1.00' }, { label: 'QUILT · QU-1: Continue selling when out of stock', from: expect.any(String), to: expect.any(String) }, { label: 'QUILT · Shopify status', from: 'Active', to: 'Draft' }, { label: 'QUILT · Sales channels', from: 'Online Store', to: 'none' }, { label: 'QUILT-2 · Other', from: null, to: 'Vendor: Test brand → V' }]))
    const text = lines.find((l) => l.label === 'QUILT · Quilt')!.to!
    expect(text).toMatch(/shortened here, 3399 signs in all/)
    expect(text).toMatch(/Not shown here: .*Product type/)
    expect(text.endsWith('…')).toBe(false)
    // The person is told how much of a long text the card shows, also for one product.
    const alone = (await card((await ask({ products: ['QUILT'], inEnglish: 'x' })).approvalId!)).find((l) => l.label === 'Description (Italian)')!
    expect(alone.to).toMatch(/\(shortened here, 3399 signs in all\)$/)
  })
  it('more lines that must be read than one card holds: refused, and says what to do', async () => {
    const names: string[] = []
    for (let n = 0; n < 3; n++) {
      const sizes = Array.from({ length: 25 }, (_, i) => ({ sku: `TM-${n}-${i}` })), p = store.add({ title: `Too many ${n}`, variants: sizes }), id = await family(`TOO-MANY-${n}`, p)
      await draft(id, sizes.map((v, i) => ({ field: 'price', value: `${50 + i}.00`, sku: v.sku })))
      names.push(`TOO-MANY-${n}`)
    }
    expect((await preview({ products: names })).error).toBe('75 lines about prices, status, stock, sales channels, links or photos must all be read, and one request holds 60. Ask for fewer products. Nothing was queued.')
    expect((await preview({ products: names.slice(0, 2) })).ok).toBe(true)
  })
  it('a long text that changes far down shows the place where it changes', async () => {
    const same = 'Parole uguali. '.repeat(200), p = store.add({ title: 'Lungo', descriptionHtml: `<p>${same}Vecchio finale.</p>`, variants: [{ sku: 'LU-1' }] }), id = await family('LUNGO', p)
    await ownText(id, { description: `<p>${same}Nuovo finale.</p>` })
    const line = (await card((await ask({ products: ['LUNGO'], inEnglish: 'New end' })).approvalId!))[0]
    expect([line.from, line.to]).toEqual([expect.stringContaining('Vecchio finale.'), expect.stringContaining('Nuovo finale.')])
    // A sign of two halves (an emoji) at the cut: the database takes no half one.
    await ownText(id, { description: `<p>a${'\u{1F600}'.repeat(1500)}</p>` })
    const faces = await ask({ products: ['LUNGO'], inEnglish: 'Faces' })
    expect(faces, faces.error).toMatchObject({ ok: true })
    expect((await card(faces.approvalId!))[0].to).toMatch(/^a(\u{1F600})+ … \(shortened here, 3001 signs in all\)$/u)
  })

  it('a new link and a picture of another shop in a description are on the card, with their address, also when the words stay the same', async () => {
    const p = store.add({ title: 'Jacket', descriptionHtml: '<p>Warm jacket. See the size guide.</p>', variants: [{ sku: 'MU-1' }] }), id = await family('MARKUP', p)
    await ownText(id, { description: '<p>Warm jacket. See the <a href="https://other-shop.example/buy?a=1&amp;b=2">size guide</a>.</p><img src="https://other-shop.example/x.png" alt="Table"><iframe src="https://video.example/1"></iframe><p onclick="go()"></p><script>steal()</script>' })
    const asked = await ask({ products: ['MARKUP'] })
    expect(asked, asked.error).toMatchObject({ ok: true })
    expect(await card(asked.approvalId!)).toEqual([
      { label: 'Link in Description (Italian)', from: null, to: '“size guide”: https://other-shop.example/buy?a=1&b=2' }, { label: 'Picture in Description (Italian)', from: null, to: 'https://other-shop.example/x.png (“Table”)' },
      { label: 'Embedded part in Description (Italian)', from: null, to: 'a frame: https://video.example/1' }, { label: 'Embedded part in Description (Italian) (2)', from: null, to: 'code that runs on a p: go()' }, { label: 'Embedded part in Description (Italian) (3)', from: null, to: 'a script: steal()' },
      { label: 'Description (Italian)', from: 'Warm jacket. See the size guide.', to: 'The same words: the links, pictures or embedded parts that change have their own lines' },
    ])
    expect((await look({ product: 'MARKUP' })).data!.changes[0]).toEqual({ what: 'Link in Description', language: 'it', from: null, to: '“size guide”: https://other-shop.example/buy?a=1&b=2' })
  })
  it('a link that goes somewhere else, a picture that goes, a layout that alone changes; in a translation and in a rich text too', async () => {
    store = at.store = shopWithProducts({ definitions: [{ ownerType: 'PRODUCT', namespace: 'custom', key: 'story', name: 'Story', type: 'rich_text_field' }] })
    const rich = (url: string) => JSON.stringify({ type: 'root', children: [{ type: 'paragraph', children: [{ type: 'text', value: 'Leggi ' }, { type: 'link', url, title: null, children: [{ type: 'text', value: 'qui' }] }] }] })
    const p = store.add({ title: 'Link', descriptionHtml: '<p>Vedi <a href="https://a.example/1">la guida</a></p><img src="https://a.example/old.png">', variants: [{ sku: 'LK-1' }], metafields: [{ namespace: 'custom', key: 'story', type: 'rich_text_field', value: rich('https://a.example/storia') }] }), id = await family('LINKS', p)
    await ownText(id, { description: '<p>See the guide</p>' }, 'en')
    expect((await send({ products: ['LINKS'] })).ok).toBe(true)
    await ownText(id, { description: '<p>See <a href="https://b.example/en">the guide</a></p>' }, 'en')
    await draft(id, [{ field: 'metafield:PRODUCT:custom.story', value: rich('https://b.example/storia') }])
    expect(await card((await ask({ products: ['LINKS'] })).approvalId!)).toEqual(expect.arrayContaining([
      { label: 'Link in Story (Italian)', from: '“qui”: https://a.example/storia', to: '“qui”: https://b.example/storia' }, { label: 'Link in Description (English)', from: null, to: '“the guide”: https://b.example/en' },
    ]))
    await ownText(id, { description: '<h2>Vedi <a href="https://b.example/1">la guida</a></h2>' })
    expect(await card((await ask({ products: ['LINKS'] })).approvalId!)).toEqual(expect.arrayContaining([
      { label: 'Link in Description (Italian)', from: '“la guida”: https://a.example/1', to: '“la guida”: https://b.example/1' }, { label: 'Picture in Description (Italian)', from: 'https://a.example/old.png', to: null },
    ]))
    await ownText(id, { description: '<h2>Vedi <a href="https://a.example/1">la guida</a></h2><img src="https://a.example/old.png">' })
    expect((await card((await ask({ products: ['LINKS'] })).approvalId!)).find((l) => l.label === 'Description (Italian)')).toEqual({ label: 'Description (Italian)', from: 'Vedi la guida', to: 'The same words, links and pictures: only the layout changes' })
  })

  it('a price does not go into a running sale of Nexus: not from Claude, not from the product page, and not when the sale begins in between', async () => {
    const p = store.add({ title: 'Boots', variants: [{ sku: 'SA-1' }, { sku: 'SA-2' }] }), id = await family('SALEBOOT', p)
    const size = async (sku: string) => { const product = await inside(() => db().product.findFirstOrThrow({ where: { sku } })); return { product, listing: await inside(() => db().channelListing.findFirstOrThrow({ where: { productId: product.id } })) } }
    const { product, listing } = await size('SA-1')
    const sale = (state: string) => inside(() => db().priceSale.create({ data: { name: 'S', how: 'PERCENT', value: 20, firstDay: new Date('2026-12-29'), lastDay: new Date('2027-01-05'), lines: { create: [{ channelListingId: listing.id, productId: product.id, sku: 'SA-1', channel: 'SHOPIFY', marketplace: 'GLOBAL', currency: 'EUR', way: 'SHOPIFY', wasPrice: 100, salePrice: 80, state, startedAt: new Date() }] } } as never }))
    await draft(id, [{ field: 'price', value: '90.00', sku: 'SA-1' }, { field: 'vendor', value: 'Nuova' }])
    // Approved while no sale ran; it began in between.
    const early = await ask({ products: ['SALEBOOT'] })
    const { id: saleId } = await sale('ON')
    expect(await yes(early.approvalId!)).toMatchObject({ ok: false, error: expect.stringMatching(/SA-1: A sale runs here until 5 Jan\. End the sale first/) })
    expect((await preview({ products: ['SALEBOOT'] })).error).toBe('SALEBOOT: SA-1: A sale runs here until 5 Jan. End the sale first. Nothing was queued.')
    expect((await look({ product: 'SALEBOOT' })).data).toMatchObject({ state: 'waits, and cannot go now', stopped: expect.stringContaining('A sale runs here until 5 Jan') })
    // The page: its review says it, and its press is refused.
    const { workspace, plan } = await inside(() => previewLinkedWorkspace(id, scope()))
    expect(plan.warnings).toContain('SA-1: A sale runs here until 5 Jan. End the sale first.')
    await expect(inside(() => beginLinkedSync(id, scope(), { expectedRevision: workspace.revision, planRevision: plan.revision }))).rejects.toThrow('SA-1: A sale runs here until 5 Jan. End the sale first.')
    // An undo that would put an old price into the sale is refused before anybody is asked, and leaves no draft behind.
    await inside(() => db().priceSale.delete({ where: { id: saleId } }))
    const gone = await send({ products: ['SALEBOOT'] })
    expect(gone, gone.error).toMatchObject({ ok: true })
    const third = await sale('ON')
    expect((await preview({ action: 'put-back', changeId: (await changeOf(gone.approvalId))!.id })).error).toMatch(/SA-1: A sale runs here until 5 Jan\. End the sale first/)
    expect((await look({ product: 'SALEBOOT' })).data).toMatchObject({ state: 'nothing waits' })
    await inside(() => db().priceSale.delete({ where: { id: third.id } }))
    // The crossed-out price is the sale's too; the other size has no sale.
    await draft(id, [{ field: 'compareAtPrice', value: '150.00', sku: 'SA-1' }])
    const second = await sale('ON')
    expect((await preview({ products: ['SALEBOOT'] })).error).toMatch(/A sale runs here/)
    await draft(id, [{ field: 'compareAtPrice', value: null, sku: 'SA-1' }, { field: 'vendor', value: 'Terza' }, { field: 'price', value: '95.00', sku: 'SA-2' }])
    // A sale that begins while the send works: the price that has not gone yet stays.
    await inside(() => db().priceSale.delete({ where: { id: second.id } }))
    const other = await size('SA-2')
    let begun = false
    store.between = async (name) => { if (name === 'NexusInformationProductUpdate' && !begun) { begun = true; await inside(() => db().priceSale.create({ data: { name: 'S2', how: 'PERCENT', value: 20, firstDay: new Date('2026-12-29'), lastDay: null, lines: { create: [{ channelListingId: other.listing.id, productId: other.product.id, sku: 'SA-2', channel: 'SHOPIFY', marketplace: 'GLOBAL', currency: 'EUR', way: 'SHOPIFY', wasPrice: 100, salePrice: 80, state: 'ON', startedAt: new Date() }] } } as never })) } }
    const out = await send({ products: ['SALEBOOT'] })
    expect([p.variants[0].price, p.variants[1].price]).toEqual(['90.00', '100.00'])
    expect(out).toMatchObject({ ok: true, partly: true, error: expect.stringMatching(/SA-2: A sale runs here\. End the sale first/) })
    expect(p.vendor).toBe('Terza')
    // It stands half now, and going on meets the same sale: said before anybody is asked. look-again closes the half send, and says so.
    expect((await preview({ products: ['SALEBOOT'], action: 'resume' })).error).toMatch(/SA-2: A sale runs here/)
    expect((await preview({ products: ['SALEBOOT'], action: 'look-again' })).preview).toMatchObject({ warnings: ['SALEBOOT: the send that stopped half way (1 of 2) is closed. What is not in the store yet waits again as a change.'] })
  })

  it('a crossed-out price that arrived is written down on its size, as the price door does: the end of an old sale that the store refused wipes it no more', async () => {
    const p = store.add({ title: 'Barrato', variants: [{ sku: 'XO-1' }, { sku: 'XO-2' }] }), id = await family('CROSSED', p)
    const size = async (sku: string) => inside(() => db().channelListing.findFirstOrThrow({ where: { product: { sku } } })) as Promise<any>, one = await size('XO-1'), two = await size('XO-2')
    // The end of a sale took the crossed-out price away, and Shopify refused that: the next normal price would carry it.
    await inside(async () => {
      await db().channelListing.update({ where: { id: one.id }, data: { platformAttributes: { ...one.platformAttributes, compareAtPrice: null, shopifyCompareAtPrice: 90 } } })
      await db().outboundSyncQueue.create({ data: { productId: one.productId, channelListingId: one.id, targetChannel: 'SHOPIFY', syncType: 'PRICE_UPDATE', syncStatus: 'FAILED', payload: { price: 100, compareAtPrice: null } } as never })
    })
    expect(await inside(() => struckNotThereYet(db() as never, [one.id]))).toEqual(new Map([[one.id, null]]))
    await draft(id, [{ field: 'compareAtPrice', value: '150.00', sku: 'XO-1' }, { field: 'price', value: '99.00', sku: 'XO-2' }])
    expect((await send({ products: ['CROSSED'] })).ok).toBe(true)
    expect(p.variants[0].compareAtPrice).toBe('150.00')
    expect((await size('XO-1')).platformAttributes).toMatchObject({ compareAtPrice: 150, variantId: one.platformAttributes.variantId })
    expect((await size('XO-1')).platformAttributes).not.toHaveProperty('shopifyCompareAtPrice')
    expect(await inside(() => struckNotThereYet(db() as never, [one.id]))).toEqual(new Map())
    // A price alone is not written down there: only its own door knows whether the listing follows the shared one.
    expect((await size('XO-2')).platformAttributes).toEqual(two.platformAttributes)
    expect(await size('XO-2')).toMatchObject({ price: two.price, priceOverride: two.priceOverride })
    await draft(id, [{ field: 'compareAtPrice', value: null, sku: 'XO-1' }])
    expect((await send({ products: ['CROSSED'] })).ok).toBe(true)
    expect((await size('XO-1')).platformAttributes.compareAtPrice).toBeNull()
  })
  it('look-again says that it switches the automation of the family off, and waits for a person then', async () => {
    const p = store.add({ title: 'Auto', variants: [{ sku: 'AU-1' }] }), id = await family('AUTOX', p)
    await draft(id, [{ field: 'vendor', value: 'V' }])
    const mode = async () => ((await inside(() => db().channelListing.findFirstOrThrow({ where: { productId: id } }))) as any).platformAttributes._nexusLinkedAutomation?.mode
    const quiet = (await preview({ products: ['AUTOX'], action: 'look-again' })).preview!
    expect(quiet).toMatchObject({ automation: [] })
    expect(lockedByPreview(quiet)).toBeNull()
    const early = await ask({ products: ['AUTOX'], action: 'look-again' })
    const row = await inside(() => db().channelListing.findFirstOrThrow({ where: { productId: id } })) as any
    await inside(() => db().channelListing.update({ where: { id: row.id }, data: { platformAttributes: { ...row.platformAttributes, _nexusLinkedAutomation: { mode: 'AUTOMATIC', status: 'VERIFIED', message: 'x' } } } }))
    // Asked while the automation was off, and nobody read that it goes off: it does not run.
    expect((await yes(early.approvalId!)).ok).toBe(false)
    expect(await mode()).toBe('AUTOMATIC')
    const asked = await ask({ products: ['AUTOX'], action: 'look-again' })
    expect(asked.preview).toMatchObject({ automation: ['AUTOX'], warnings: ['AUTOX: this switches off the automation of the product family (it sends its links and shared fields to the store by itself). It stays off until a person starts it again on the product.'] })
    expect(lockedByPreview(asked.preview)).toMatch(/switches off the automation of AUTOX/)
    const out = await yes(asked.approvalId!) as { ok: boolean; result?: Data }
    expect(out).toMatchObject({ ok: true, result: { products: [expect.stringMatching(/^AUTOX: .*Its automation is off now: a person starts it again on the product/)] } })
    expect(await mode()).toBe('PAUSED')
    // The way back of a field saves a draft, which switches it off too: the person reads it.
    const sent = await send({ products: ['AUTOX'] })
    const again = await inside(() => db().channelListing.findFirstOrThrow({ where: { productId: id } })) as any
    await inside(() => db().channelListing.update({ where: { id: again.id }, data: { platformAttributes: { ...again.platformAttributes, _nexusLinkedAutomation: { mode: 'AUTOMATIC', status: 'VERIFIED', message: 'x' } } } }))
    expect((await preview({ action: 'put-back', changeId: (await changeOf(sent.approvalId))!.id })).preview).toMatchObject({ warnings: [expect.stringMatching(/^AUTOX: this switches off the automation of the product family/)] })
  })
})

describe('photos of the photo plan, and a family that is several products in the store', () => {
  const place = (extra: Data = {}) => ({ key: 'SHOPIFY-PLACE', group: `SHOPIFY|GLOBAL|${shopId}`, channel: 'SHOPIFY', name: 'Shopify', account: null, mark: null, now: { photos: 3, first: null }, after: { photos: 5, first: null }, changed: 2, readAt: null, reading: false, seen: 'seen-1', state: 'GO', why: null, ask: null, note: null, ...extra })
  const planned = (id: string) => inside(() => db().productMediaPlan.create({ data: { productId: id, layer: 'SHARED', plan: {} } as never }))
  afterEach(() => { photos.place = null; photos.started.length = 0; photos.refuse = null; photos.asked.length = 0 })

  it('hands exactly the photos that were shown to the worker of "Send only the photos", once for one request', async () => {
    const p = store.add({ title: 'Foto', variants: [{ sku: 'F-1' }] }), id = await family('FOTO', p)
    await planned(id)
    photos.place = place()
    await draft(id, [{ field: 'vendor', value: 'Nuova' }])
    expect((await look({ product: 'FOTO' })).data!.changes).toEqual([{ what: 'Vendor', from: 'Test brand', to: 'Nuova' }, { what: 'Photos', from: '3', to: '5, as the photo plan has them (2 changes)' }])
    const asked = await ask({ products: ['FOTO'] })
    // Other photos are on sale now than the person saw: nothing goes.
    photos.place = place({ seen: 'seen-2' })
    expect((await yes(asked.approvalId!)).ok).toBe(false)
    expect([photos.started, store.writes()]).toEqual([[], []])
    photos.place = place()
    const out = await send({ products: ['FOTO'] })
    expect(out, out.error).toMatchObject({ ok: true })
    expect(photos.started).toEqual([{ press: out.approvalId, families: [{ id, places: [{ key: 'SHOPIFY-PLACE', seen: 'seen-1' }] }] }])
    expect(p.vendor).toBe('Nuova')
  })
  it('photos that cannot go are said, and the fields go all the same; a place nobody looked at is looked at now', async () => {
    const p = store.add({ title: 'Foto due', variants: [{ sku: 'F-2' }] }), id = await family('FOTO-2', p)
    await planned(id)
    photos.place = place({ state: 'LOOK', seen: null, why: 'Nexus has not looked at the photos there yet' })
    expect((await look({ product: 'FOTO-2' })).data).toMatchObject({ state: 'nothing waits', photoPlan: { inTheStore: 3, after: 5, why: 'Nexus has not looked at the photos there yet' } })
    expect(photos.asked).toEqual([id])
    expect((await preview({ products: ['FOTO-2'] })).error).toBe('FOTO-2: nothing of it waits (photos: Nexus has not looked at the photos there yet). Nothing was queued.')
    photos.place = place(); photos.refuse = 'The photos changed since you looked. Look again, then send.'
    await draft(id, [{ field: 'vendor', value: 'Nuova' }])
    const out = await send({ products: ['FOTO-2'] })
    expect(out).toMatchObject({ ok: true, partly: true, error: 'FOTO-2: the change is in the store and was read back. Its photos did not go: The photos changed since you looked. Look again, then send.' })
  })

  it('each colour is a product of its own: its lines name it, and its title comes from the size that owns it', async () => {
    const red = store.add({ title: 'Tuta rossa', variants: [{ sku: 'TR-S' }, { sku: 'TR-M' }] }), blue = store.add({ title: 'Tuta blu', variants: [{ sku: 'TB-S' }] })
    const id = await inside(async () => {
      const main = await db().product.create({ data: { sku: 'COLORI', name: 'Tuta', basePrice: '100.00', isParent: true } })
      for (const product of [red, blue]) for (const variant of product.variants) {
        const child = await db().product.create({ data: { sku: variant.sku, name: variant.sku, basePrice: '100.00', parentId: main.id } })
        await db().channelListing.create({ data: { productId: child.id, channel: 'SHOPIFY', marketplace: 'GLOBAL', region: 'GLOBAL', channelMarket: 'SHOPIFY_GLOBAL', channelConnectionId: shopId, aliasKey: '', listingStatus: 'ACTIVE', isPublished: true, externalListingId: product.id.split('/').at(-1), platformAttributes: { shopifyProductId: product.id.split('/').at(-1), variantId: variant.id.split('/').at(-1) } } as never })
      }
      return main.id
    })
    const childOf = async (sku: string) => (await inside(() => db().product.findFirstOrThrow({ where: { sku } }))).id
    await ownText(await childOf('TB-S'), { title: 'Tuta blu notte' })
    // The size that does not own the product's texts keeps a text that goes nowhere: the sheet shows the owner's.
    await ownText(await childOf('TR-S'), { title: 'Nobody sees this' })
    await draft(id, [{ field: 'barcode', value: '123', sku: 'TR-S' }])
    const seen = (await look({ product: 'TR-M' })).data!
    expect(seen.product).toMatchObject({ sku: 'COLORI', productsInTheStore: 2 })
    expect(seen.changes).toEqual([{ of: 'Tuta blu', what: 'Title', language: 'it', from: 'Tuta blu', to: 'Tuta blu notte' }, { of: 'TR-S', what: 'Barcode', from: null, to: '123' }])
    const out = await send({ products: ['COLORI'], inEnglish: 'Night blue suit' })
    expect(out, out.error).toMatchObject({ ok: true })
    expect([red.title, blue.title, red.variants[0].barcode, red.variants[1].barcode]).toEqual(['Tuta rossa', 'Tuta blu notte', '123', ''])
  })
})

describe('several products, and the list', () => {
  it('one request, one line each: what cannot go stays out and says why; one that moved does not stop the others', async () => {
    const [a, b, c] = ['Uno', 'Due', 'Tre'].map((title) => store.add({ title, variants: [{ sku: `M-${title}` }] }))
    const ids = [await family('MANY-A', a), await family('MANY-B', b), await family('MANY-C', c)]
    for (const id of ids.slice(0, 2)) await draft(id, [{ field: 'vendor', value: 'Nuova' }])
    const asked = await ask({ products: ['MANY-A', 'MANY-B', 'MANY-C', 'NOBODY'] })
    expect(asked.preview).toMatchObject({ summary: 'Sends 2 changes of 2 products to the Shopify store Test store: Vendor. 2 products stay out. Buyers see them at once.', totals: { products: 2, changes: 2, staysOut: 2 } })
    expect(asked.preview!.changes).toEqual({ 'MANY-A · Uno': { from: null, to: 'Vendor: Test brand → Nuova' }, 'MANY-B · Due': { from: null, to: 'Vendor: Test brand → Nuova' }, 'NOBODY (stays out)': { from: null, to: 'Nexus has no such product' }, 'MANY-C (stays out)': { from: null, to: 'nothing of it waits' } })
    b.vendor = 'Somebody else'
    // Something waits for the third one now, too: nobody said yes to it.
    await draft(ids[2], [{ field: 'vendor', value: 'Nuova' }])
    const out = await yes(asked.approvalId!)
    expect(out).toMatchObject({ ok: true, partly: true })
    expect(out.error).toMatch(/MANY-B: .*This value changed in Shopify.*MANY-A: the change is in the store and was read back/)
    expect([a.vendor, b.vendor, c.vendor]).toEqual(['Nuova', 'Somebody else', 'Test brand'])
  })

  it('of several, one whose draft got another change after the yes does not go: nobody read that one', async () => {
    const [a, b] = ['Quattro', 'Cinque'].map((title) => store.add({ title, variants: [{ sku: `M-${title}` }] })), ids = [await family('MANY-D', a), await family('MANY-E', b)]
    for (const id of ids) await draft(id, [{ field: 'vendor', value: 'Nuova' }])
    const asked = await ask({ products: ['MANY-D', 'MANY-E'] })
    await draft(ids[1], [{ field: 'status', value: 'DRAFT' }])
    const out = await yes(asked.approvalId!)
    expect(out).toMatchObject({ ok: true, partly: true, error: 'MANY-E: it changed since you approved it (in Nexus or in the store). Ask again to see it as it is now. MANY-D: the change is in the store and was read back.' })
    expect([a.vendor, b.vendor, b.status]).toEqual(['Nuova', 'Test brand', 'ACTIVE'])
  })

  it('the list: every product that waits, how much, since when; a title only while the store has another one; fifty at once', async () => {
    const waits = store.add({ title: 'Lista', variants: [{ sku: 'L-1' }] }), same = store.add({ title: 'Uguale', variants: [{ sku: 'L-2' }] })
    const a = await family('LIST-A', waits), b = await family('LIST-B', same)
    await draft(a, [{ field: 'vendor', value: 'Nuova' }, { field: 'tags', value: '["x"]' }])
    await ownText(a, { title: 'Lista nuova' })
    await ownText(b, { title: 'Uguale' })
    const all: Data[] = []
    let cursor: string | undefined
    do { const { data, error } = await look(cursor ? { cursor } : {}); expect(error).toBeUndefined(); expect(data!.products.length).toBeLessThanOrEqual(50); all.push(...data!.products); cursor = data!.nextCursor } while (cursor)
    expect(all.find((p) => p.sku === 'LIST-A')).toMatchObject({ name: 'Lista', fields: 2, titleAndDescription: 1, photos: 0, since: expect.any(String) })
    expect(all.some((p) => p.sku === 'LIST-B')).toBe(false)
    expect(store.writes()).toEqual([])
    expect(new Set(all.map((p) => p.productId)).size).toBe(all.length)
  })
})

describe('the way back', () => {
  const undo = async (approvalId: string) => { const run = await inside(() => db().agentRun.create({ data: { agentKey: 'claude', trigger: 'manual', status: 'running', userId: approverId, via: 'claude' } })); return inside(() => runOrQueueTool('undo-change', { approvalId }, person(), run.id, { forceAsk: true })) as Promise<{ ok: boolean; approvalId?: string; preview?: Data; error?: string }> }
  it('puts the old fields and texts back with a new send, and only those; not when something else waits or somebody changed it since', async () => {
    const p = store.add({ title: 'Tornare', vendor: 'Prima', on: ['Online Store'], variants: [{ sku: 'R-1' }], metafields: [{ namespace: 'custom', key: 'care', type: 'multi_line_text_field', value: 'Prima' }] }), id = await family('TORNARE', p)
    await draft(id, [{ field: 'vendor', value: 'Dopo' }, { field: 'metafield:PRODUCT:custom.care', value: 'Dopo' }, { field: 'metafield:PRODUCT:custom.waterproof', value: 'true' }, { field: 'salesChannels', value: JSON.stringify(store.publications.slice(0, 2).map((x) => ({ publicationId: x.id, publishDate: null }))) }])
    await ownText(id, { title: 'Titolo dopo' })
    const sent = await send({ products: ['TORNARE'], inEnglish: 'After' })
    expect(sent, sent.error).toMatchObject({ ok: true })
    expect([p.title, p.vendor, field(p, 'care'), field(p, 'waterproof'), on(p)]).toEqual(['Titolo dopo', 'Dopo', 'Dopo', 'true', ['Online Store', 'Shop']])
    // A request written by hand is no undo.
    const change = (await changeOf(sent.approvalId))!
    expect((await ask({ action: 'put-back', changeId: change.id })).error).toBeUndefined()
    await draft(id, [{ field: 'productType', value: 'Altro' }])
    expect((await undo(sent.approvalId)).error).toMatch(/other changes wait for it now/)
    await draft(id, [{ field: 'productType', value: '' }])
    const asked = await undo(sent.approvalId)
    expect(asked, asked.error).toMatchObject({ ok: true })
    expect(asked.preview).toMatchObject({ action: 'put-back', summary: expect.stringMatching(/^Puts the old values back: TORNARE to the Shopify store/), changes: { 'Title (Italian)': { from: 'Titolo dopo', to: 'Tornare' }, Vendor: { from: 'Dopo', to: 'Prima' }, 'Sales channels': { from: 'Online Store, Shop', to: 'Online Store' } } })
    const back = await yes(asked.approvalId!)
    expect(back, back.error).toMatchObject({ ok: true })
    expect([p.title, p.vendor, field(p, 'care'), field(p, 'waterproof'), on(p)]).toEqual(['Tornare', 'Prima', 'Prima', null, ['Online Store']])
    // Nexus and the store say the same again: nothing waits, the old title is the listing's own text now.
    expect((await look({ product: 'TORNARE' })).data).toMatchObject({ state: 'nothing waits' })
    expect((await undo(sent.approvalId)).ok).toBe(false)
  })
  it('refuses when somebody laid the description out anew since, although the words are the same; Shopify’s own spelling is no such change', async () => {
    const p = store.add({ title: 'Glove', descriptionHtml: '<p>Old words</p>', variants: [{ sku: 'UN-1' }] }), id = await family('UNDOX', p)
    // The store takes a class out and spells the sign its own way.
    store.spells = (html) => html.replace(/ class="[^"]*"/g, '').replace(/ & /g, ' &amp; ')
    await ownText(id, { description: '<p class="x">New & words</p>' })
    const sent = await send({ products: ['UNDOX'], inEnglish: 'New words' })
    expect([sent.ok, p.descriptionHtml]).toEqual([true, '<p>New &amp; words</p>'])
    const back = { action: 'put-back', changeId: (await changeOf(sent.approvalId))!.id }
    expect(await preview(back)).toMatchObject({ ok: true, preview: { changes: { 'Description (Italian)': { from: 'New & words', to: 'Old words' } } } })
    const asked = await undo(sent.approvalId)
    expect(asked, asked.error).toMatchObject({ ok: true })
    // Somebody lays it out anew and adds a table: before the undo is asked, and after it was asked.
    p.descriptionHtml = '<h2>New &amp; words</h2><img src="https://cdn.example.test/table.png">'
    expect((await preview(back)).error).toMatch(/UNDOX: somebody changed it in the store since/)
    expect((await yes(asked.approvalId!)).ok).toBe(false)
    expect(p.descriptionHtml).toContain('table.png')
  })
  it('refuses when somebody changed it in the store since', async () => {
    const p = store.add({ title: 'Cambiato', variants: [{ sku: 'Q-1' }] }), id = await family('CAMBIATO', p)
    await draft(id, [{ field: 'vendor', value: 'Dopo' }])
    const sent = await send({ products: ['CAMBIATO'] })
    p.vendor = 'A person'
    expect((await undo(sent.approvalId)).ok).toBe(false)
    expect(p.vendor).toBe('A person')
  })
})
