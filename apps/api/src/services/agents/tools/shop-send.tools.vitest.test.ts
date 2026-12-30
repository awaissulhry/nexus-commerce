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

// The photo plan has its own suite (images/photos-many.service.vitest.test.ts): here only what it is handed.
const photos = vi.hoisted(() => ({ place: null as any, started: [] as any[], refuse: null as string | null, asked: [] as string[] }))
vi.mock('../../images/photos-many.service.js', async (actual) => ({ ...(await actual<object>()),
  planPhotosMany: async (ids: string[]) => ({ missing: [], families: ids.map((id) => ({ id, places: photos.place ? [photos.place] : [] })) }),
  startPhotosMany: async (input: any) => { if (photos.refuse) return { started: [], refused: [{ reason: photos.refuse }] }; photos.started.push(input); return { started: input.families.map((f: any) => f.id), refused: [] } } }))
vi.mock('../../images/media-live.service.js', async (actual) => ({ ...(await actual<object>()), askLiveRead: async (id: string) => { photos.asked.push(id); return { started: true } } }))

import { callTool, type UserPrincipal } from '../call-tool.js'
import { runOrQueueTool } from '../approval-gate.service.js'
import { commitScheduledApproval, scheduleApproval } from '../../agent-fleet/approval-inbox.service.js'
import { applyInformationCells } from '@nexus/shared/shopify-information-editing'
import { informationRegistry } from '@nexus/shared/shopify-information'
import { readInformation } from '../../shopify/information-gateway.js'
import { readLinkedStoreSchema } from '../../shopify/linked-products-gateway.js'
import { getLinkedWorkspace, saveLinkedWorkspace } from '../../shopify/linked-products.service.js'
import { writeContent } from '../../pim/content-write.js'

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
beforeEach(() => { store = at.store = shopWithProducts() })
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
    expect((await look({ product: 'ZAINO' })).data).toMatchObject({ state: 'nothing waits', warnings: ['ZAINO: title stays in Nexus: an AI wrote it and nobody reviewed it. Review it in the product sheet.', 'ZAINO: description stays in Nexus: an AI wrote it and nobody reviewed it. Review it in the product sheet.'] })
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
  it('refuses when somebody changed it in the store since', async () => {
    const p = store.add({ title: 'Cambiato', variants: [{ sku: 'Q-1' }] }), id = await family('CAMBIATO', p)
    await draft(id, [{ field: 'vendor', value: 'Dopo' }])
    const sent = await send({ products: ['CAMBIATO'] })
    p.vendor = 'A person'
    expect((await undo(sent.approvalId)).ok).toBe(false)
    expect(p.vendor).toBe('A person')
  })
})
