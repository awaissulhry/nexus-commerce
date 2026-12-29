import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Publish on a day with the REAL review and the REAL sender of the studio, for Amazon: the product, its category schema and its listings
 * stand in a database (PGlite); only Amazon itself is a stand-in, which says what it holds and counts what it gets.
 *
 * What this shows and no other test does: a review made again days later is the same when nobody changed the product, although the stock
 * was sold and synchronised in between. If it were not, every plan would end in a question.
 */
const amazon = vi.hoisted(() => ({ db: null as any, holds: new Map<string, Record<string, unknown>>(), reads: 0, feeds: [] as any[] }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  amazon.db = await formulaDatabase()
  return { default: amazon.db.client }
})
vi.mock('../outbound-enqueue.js', () => ({ fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn(), publicationBatchQueue: { add: async () => undefined } }))
vi.mock('../listing-events.service.js', () => ({ publishListingEvent: () => {} }))
vi.mock('../amazon-publish-gate.service.js', async original => ({ ...await original<object>(), getAmazonPublishMode: () => 'live' }))
vi.mock('../../clients/amazon-sp-api.client.js', async original => ({ ...await original<object>(), AmazonSpApiClient: class {
  async getListingsItem({ sku }: { sku: string }) {
    amazon.reads += 1
    const attributes = amazon.holds.get(sku)
    if (!attributes) return { success: true, sku, asin: null, status: null }
    return { success: true, sku, asin: 'B0WIRING01', status: 'BUYABLE', rawResponse: { sku, summaries: [{ marketplaceId: 'APJ6JRA9NG5V4', productType: 'COAT', status: ['BUYABLE'] }], attributes } }
  }
  async validateListing() { return { available: true, ok: true } }
} }))
vi.mock('../../lib/amazon-sp-client.js', async original => ({ ...await original<object>(), getAmazonRegion: async () => 'eu',
  getAmazonSpClient: async () => ({ callAPI: async ({ operation, body }: any) => operation === 'createFeedDocument' ? { feedDocumentId: 'doc', url: 'https://feed.test/doc' } : (amazon.feeds.at(-1).created = body, { feedId: `feed-${amazon.feeds.length}` }) }) }))
vi.stubGlobal('fetch', vi.fn(async (url: unknown, init: any) => {
  if (String(url) !== 'https://feed.test/doc') throw new Error(`network refused in a test: ${String(url)}`)
  amazon.feeds.push(JSON.parse(init.body))
  return { ok: true, status: 200 }
}))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { runPublicationBatch } from '../pim/publication-batch.processor.js'
import { reviewPublishPlan } from '../pim/publish-plan.js'
import { previewStudioPublicationSelection } from '../pim/studio-publication.service.js'
import { planPublish, type PlanView } from './plans.service.js'
import { runPlannedPublishTick } from './run.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const MP = 'APJ6JRA9NG5V4'
const one = (extra: Record<string, unknown>) => ({ type: 'array', maxItems: 1, selectors: ['marketplace_id'], items: { type: 'object', properties: { value: { type: 'string', ...extra }, marketplace_id: { const: MP } } } })
const WHEN = { day: new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date(Date.now() + 5 * 86_400_000)), time: '08:00', zone: 'Europe/Rome' }
let account = '', anna = '', warehouse = '', counter = 0

beforeAll(() => scoped(async () => {
  await prisma.marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'Italy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'], marketplaceId: MP } as never })
  account = (await prisma.channelConnection.create({ data: { channelType: 'AMAZON', accountLabel: 'wiring', isActive: true, externalAccountId: 'SELLER', authStatus: 'connected', managedBy: 'oauth', region: 'EU' } as never })).id
  warehouse = (await prisma.stockLocation.create({ data: { code: 'WH', name: 'Warehouse', type: 'WAREHOUSE', syncRoutes: ['AMAZON:IT'], servesMarketplaces: ['IT'] } as never })).id
  await prisma.categorySchema.create({ data: { channel: 'AMAZON', marketplace: 'IT', productType: 'COAT', schemaVersion: 'v1', expiresAt: new Date(Date.now() + 86_400_000), schemaDefinition: { properties: {
    item_name: { type: 'array', selectors: ['marketplace_id', 'language_tag'], items: { type: 'object', properties: { value: { type: 'string', maxLength: 200 }, marketplace_id: { const: MP }, language_tag: { enum: ['it_IT'] } } } }, color: one({ maxLength: 50 }), material: one({ enum: ['Mesh', 'Leather'] }) } } } })
  const role = await prisma.role.create({ data: { key: 'OWNER', name: 'Owner', permissions: [] } })
  anna = (await prisma.userProfile.create({ data: { displayName: 'Anna', email: 'anna@real-review.test' } })).id
  const membership = await prisma.workspaceMembership.create({ data: { workspaceId: LEGACY_WORKSPACE_ID, userId: anna, status: 'active' } })
  await prisma.workspaceMemberRole.create({ data: { membershipId: membership.id, roleId: role.id } }); await prisma.userRole.create({ data: { userId: anna, roleId: role.id } })
  process.env.ENABLE_QUEUE_WORKERS = '1'
}), 60_000)
beforeEach(() => { amazon.feeds.length = 0; amazon.reads = 0 })
afterAll(async () => { delete process.env.ENABLE_QUEUE_WORKERS; vi.unstubAllGlobals(); await amazon.db?.close() })

const scope = () => ({ channel: 'AMAZON', marketplace: 'IT', accountId: account })
async function product(live: boolean) {
  const sku = `REAL-${++counter}`
  const id = (await prisma.product.create({ data: { sku, name: 'Giacca nuova', basePrice: 49.9, productType: 'COAT', fulfillmentMethod: 'FBM', totalStock: 9 } as never })).id
  await prisma.stockLevel.create({ data: { productId: id, locationId: warehouse, quantity: 9, reserved: 0, available: 9 } })
  await prisma.productImage.create({ data: { productId: id, url: `https://photos.test/${sku}.jpg`, type: 'MAIN', sortOrder: 0, width: 2000, height: 2000 } as never })
  const listing = (await prisma.channelListing.create({ data: { productId: id, channel: 'AMAZON', marketplace: 'IT', channelMarket: 'AMAZON_IT', region: 'EU', channelConnectionId: account, price: 49.9, quantity: 9, fulfillmentMethod: 'FBM',
    ...(live ? { externalListingId: 'B0WIRING01', listingStatus: 'ACTIVE', isPublished: true } : { listingStatus: 'DRAFT', isPublished: false, sellingTarget: 'ACTIVE', sellingTargetAt: new Date() }), overrideData: { color: 'Nero', material: 'Mesh' } } as never })).id
  if (live) amazon.holds.set(sku, { item_name: [{ value: 'Giacca vecchia', marketplace_id: MP, language_tag: 'it_IT' }], color: [{ value: 'Nero', marketplace_id: MP }], material: [{ value: 'Mesh', marketplace_id: MP }] })
  return { id, sku, listing }
}
async function planned(id: string): Promise<PlanView> {
  const review = (await reviewPublishPlan(id, { destinations: [scope()] }, { userId: anna })).destinations[0]
  expect(review.error).toBeNull()
  expect(review.review?.issues.filter(issue => issue.severity === 'error')).toEqual([])
  const ticks = review.review!.changes!.filter(change => change.selectedByDefault).map(change => change.id)
  expect(ticks.length).toBeGreaterThan(0)
  const { token } = await previewStudioPublicationSelection(id, review.review!.id!, { selectedIds: ticks }, anna)
  return (await planPublish({ ...WHEN, plan: { productId: id, destinations: [{ scope: scope(), reviewId: review.review!.id, selectionToken: token }], lifecycle: [] } }, anna)).plans[0]
}
/** Five days of a shop: pieces are sold, the stock is synchronised, prices are looked at, every row is written again. */
const daysPass = async (p: { id: string; listing: string }) => {
  await prisma.product.update({ where: { id: p.id }, data: { totalStock: 4 } }); await prisma.stockLevel.updateMany({ where: { productId: p.id }, data: { quantity: 4, available: 4 } })
  await prisma.channelListing.update({ where: { id: p.listing }, data: { quantity: 4, lastSyncedAt: new Date(), lastSyncStatus: 'SUCCESS', version: { increment: 1 } } as never })
}
const at = (plan: PlanView, minutes = 0) => new Date(Date.parse(plan.goesAt) + minutes * 60_000)

describe('the real review and the real sender', () => {
  it('a new title for a listing that sells: days later it is the same review, it goes to Amazon once, and only the title goes', () => scoped(async () => {
    const p = await product(true), plan = await planned(p.id)
    await daysPass(p)
    expect(await runPlannedPublishTick({ now: () => at(plan) })).toMatchObject({ due: 1, sent: 1, asked: 0, again: 0 })
    expect(amazon.feeds).toEqual([])
    const { batchId } = (await prisma.plannedPublish.findUnique({ where: { id: plan.id } }))!
    expect(await runPublicationBatch(batchId!, { now: () => at(plan, 1) })).toMatchObject({ claimed: true, submitted: 1, notSent: 0 })
    expect(amazon.feeds).toHaveLength(1)
    expect(amazon.feeds[0].messages).toEqual([expect.objectContaining({ sku: p.sku, operationType: 'PATCH', patches: [expect.objectContaining({ op: 'replace', path: '/attributes/item_name', value: [expect.objectContaining({ value: 'Giacca nuova' })] })] })])
    // A second look and a second run of the same batch send nothing more.
    await runPlannedPublishTick({ now: () => at(plan, 5) }); await runPublicationBatch(batchId!, { now: () => at(plan, 6) })
    expect(amazon.feeds).toHaveLength(1)
  }))
  it('the title was changed in Nexus, or on Amazon: nothing reaches Amazon and the reason names both values', () => scoped(async () => {
    const p = await product(true), plan = await planned(p.id)
    await prisma.product.update({ where: { id: p.id }, data: { name: 'Giacca ancora diversa' } })
    expect(await runPlannedPublishTick({ now: () => at(plan) })).toMatchObject({ sent: 0, asked: 1 })
    expect((await prisma.plannedPublish.findUnique({ where: { id: plan.id } }))!.askWhy).toEqual(expect.arrayContaining([expect.stringMatching(/was changed in Nexus \(it was .*Giacca nuova.*, it is .*Giacca ancora diversa.* now\)/)]))
    const q = await product(true), other = await planned(q.id)
    amazon.holds.set(q.sku, { ...amazon.holds.get(q.sku), item_name: [{ value: 'Cambiata su Amazon', marketplace_id: MP, language_tag: 'it_IT' }] })
    expect(await runPlannedPublishTick({ now: () => at(other) })).toMatchObject({ sent: 0, asked: 1 })
    expect((await prisma.plannedPublish.findUnique({ where: { id: other.id } }))!.askWhy).toEqual(expect.arrayContaining([expect.stringContaining('Cambiata su Amazon')]))
    expect(amazon.feeds).toEqual([])
  }))
  it('a new listing goes live on its day with the stock of that hour; another price than the planned one asks', () => scoped(async () => {
    const p = await product(false), plan = await planned(p.id)
    await daysPass(p)
    expect(await runPlannedPublishTick({ now: () => at(plan) })).toMatchObject({ sent: 1, asked: 0, again: 0 })
    const { batchId } = (await prisma.plannedPublish.findUnique({ where: { id: plan.id } }))!
    await runPublicationBatch(batchId!, { now: () => at(plan, 1) })
    expect(amazon.feeds).toHaveLength(1)
    expect(amazon.feeds[0].messages[0]).toMatchObject({ sku: p.sku, operationType: 'UPDATE', attributes: { fulfillment_availability: [expect.objectContaining({ quantity: 4 })] } })
    const q = await product(false), other = await planned(q.id)
    await prisma.product.update({ where: { id: q.id }, data: { basePrice: 19.9 } }); await prisma.channelListing.update({ where: { id: q.listing }, data: { price: 19.9 } })
    expect(await runPlannedPublishTick({ now: () => at(other) })).toMatchObject({ sent: 0, asked: 1 })
    expect(amazon.feeds).toHaveLength(1)
  }))
})
