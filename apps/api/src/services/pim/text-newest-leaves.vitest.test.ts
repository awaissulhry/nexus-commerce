/**
 * An older text never reaches eBay after a newer one (25 December 2026), as for the price (`price-newest-leaves`).
 *
 * The automatic text rows hold their own text. A title that failed for a moment waited for its retry, the newer title went out, and
 * then the retry brought the old title back. Two locks: the door takes older waiting rows away, and the sender asks once more.
 *
 * Real PostgreSQL in-process (PGlite); only the call to the channel is a stand-in. Run it also with NEXUS_WORKSPACES_ENABLED=1.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client, prisma: state.db.client }
})
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: { connection: null }, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn(async () => null) }))
vi.mock('./publish-review-gate.js', async (original) => ({ ...(await original<object>()), assertListingContentReviewed: vi.fn(async () => undefined) }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { enqueueContentSyncIfEnabled } from '../content-auto-publish.service.js'
import { masterContentService } from '../master-content.service.js'
import { OutboundSyncService } from '../outbound-sync.service.js'
import { planQueueRetryNamed } from '../sync-logs/queue-retry.service.js'
import { recordPublicationRequests, settlePublicationRecords } from './studio-publication-records.js'

vi.setConfig({ testTimeout: 60_000 })
const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const accounts: Record<string, string> = {}
const service = new OutboundSyncService() as any
const channel = { took: [] as Array<Record<string, any>>, down: false }

beforeAll(() => scoped(async () => {
  for (const name of ['EBAY', 'AMAZON']) {
    await prisma.marketplace.create({ data: { channel: name, code: 'IT', name: 'Italy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'] } })
    accounts[name] = (await prisma.channelConnection.create({ data: { channelType: name, accountLabel: `text-${name}`, isActive: true } })).id
  }
  await prisma.marketplace.create({ data: { channel: 'EBAY', code: 'BE', name: 'Belgium', currency: 'EUR', region: 'EU', language: 'fr', languages: ['fr', 'nl'] } })
  const send = async (item: any) => channel.down
    ? { success: false, queueId: item.id, channel: item.targetChannel, status: 'FAILED', message: 'HTTP 503 from the channel', error: 'HTTP 503 from the channel', retryable: true }
    : (channel.took.push(item.payload), { success: true, queueId: item.id, channel: item.targetChannel, status: 'SUCCESS', message: 'ok' })
  vi.spyOn(service, 'syncToEbay').mockImplementation(send)
  vi.spyOn(service, 'syncToAmazon').mockImplementation(send)
}), 120_000)
afterAll(async () => { await state.db?.close() }, 60_000)
beforeEach(() => { channel.took = []; channel.down = false })

async function seed(id: string, name: 'EBAY' | 'AMAZON' = 'EBAY', market = 'IT') {
  await prisma.product.create({ data: { id, sku: id, name: 'Old title', description: 'Old words', basePrice: 20 } })
  return prisma.channelListing.create({ data: { productId: id, channel: name, channelConnectionId: accounts[name], channelMarket: `${name}_${market}`, marketplace: market, region: 'EU',
    listingStatus: 'ACTIVE', isPublished: true, externalListingId: `EXT-${id}`, price: 20, platformAttributes: { _autoPublishContent: true } } as never })
}
const rows = async (channelListingId: string) => (await prisma.outboundSyncQueue.findMany({ where: { channelListingId }, orderBy: { createdAt: 'asc' } }))
  .map((r) => ({ title: (r.payload as any).title, status: r.syncStatus, words: r.errorMessage, code: r.errorCode }))
let clock = 0
/** A row as one of the writers makes it. The first one made is the oldest. */
const row = (l: { id: string; productId: string; channel: string }, payload: object, more: Record<string, unknown> = {}) => prisma.outboundSyncQueue.create({ data: { productId: l.productId, channelListingId: l.id, targetChannel: l.channel,
  syncType: 'FULL_SYNC', syncStatus: 'PENDING', payload, createdAt: new Date(Date.now() - 600_000 + ++clock * 1000), ...more } as never })
const RETRY = { syncStatus: 'FAILED', errorCode: 'RETRY_SCHEDULED', retryCount: 1, nextRetryAt: new Date(Date.now() - 1000) }
async function tick(channelListingId: string) {
  await prisma.outboundSyncQueue.updateMany({ where: { channelListingId }, data: { holdUntil: null } })
  const waits = await prisma.outboundSyncQueue.findMany({ where: { channelListingId, syncStatus: 'FAILED', isDead: false, nextRetryAt: { not: null } } })
  for (const one of waits) await prisma.outboundSyncQueue.update({ where: { id: one.id }, data: { nextRetryAt: new Date(Date.now() - 1000) } })
  await service.processPendingSyncs()
}
const titles = () => channel.took.map((p) => p.title)

describe('the door: a newer text takes away the older ones that wait', () => {
  it('auto publish: the old title fails, the product gets a new title: only the new one leaves', () => scoped(async () => {
    const l = await seed('text-auto')
    await enqueueContentSyncIfEnabled([l.id])
    channel.down = true; await tick(l.id); channel.down = false
    await prisma.product.update({ where: { id: l.productId }, data: { name: 'New title' } })
    await enqueueContentSyncIfEnabled([l.id])
    expect(await rows(l.id)).toMatchObject([{ title: 'Old title', status: 'CANCELLED', words: 'Replaced by a newer text or photo change for this listing' }, { title: 'New title', status: 'PENDING' }])
    await tick(l.id); await tick(l.id)
    expect(titles()).toEqual(['New title'])
  }))

  it('the shared text: two titles while eBay does not answer: the newest one only', () => scoped(async () => {
    const l = await seed('text-shared')
    const write = (title: string) => masterContentService.update(l.productId, { title }, { address: { tier: 'source' }, actor: 'test' })
    await write('First title')
    channel.down = true; await tick(l.id); channel.down = false
    await write('Second title')
    expect(await rows(l.id)).toMatchObject([{ title: 'First title', status: 'CANCELLED' }, { title: 'Second title', status: 'PENDING' }])
    await tick(l.id); await tick(l.id)
    expect(titles()).toEqual(['Second title'])
  }))
})

describe('the sender: a text that is not the newest any more stays here', () => {
  it('the retry after the newer title is skipped, with words', () => scoped(async () => {
    const l = await seed('text-late')
    await row(l, { title: 'Old', description: 'Old words' }, RETRY)
    await row(l, { title: 'New', description: 'New words' }, { syncStatus: 'SUCCESS' })
    await tick(l.id)
    expect(titles()).toEqual([])
    expect(await rows(l.id)).toMatchObject([{ status: 'SKIPPED', code: 'TEXT_REPLACED', words: 'Replaced by a newer text or photo change for this listing' }, { status: 'SUCCESS' }])
  }))

  it('a newer description does not stop an older title, and only the title goes', () => scoped(async () => {
    const l = await seed('text-half')
    await row(l, { title: 'Title', description: 'Old words' }, RETRY)
    await row(l, { title: null, description: 'New words', source: 'AUTOMATION:x' }, { syncStatus: 'SUCCESS' })
    await tick(l.id)
    expect(channel.took).toEqual([{ title: 'Title' }])
  }))

  it('two languages of one market: the French title does not stop the Dutch one', () => scoped(async () => {
    const l = await seed('text-be', 'EBAY', 'BE')
    await row(l, { title: 'Nederlands', language: 'nl', marketplace: 'BE' }, { ...RETRY, syncType: 'CONTENT_UPDATE' })
    await row(l, { title: 'Francais 1', language: 'fr', marketplace: 'BE' }, { ...RETRY, syncType: 'CONTENT_UPDATE' })
    // This one names no language: the first language of the market, French.
    await row(l, { title: 'Francais 2' }, { syncStatus: 'SUCCESS' })
    await tick(l.id)
    expect(titles()).toEqual(['Nederlands'])
  }))

  it('a newer row that carries no text (a bulk "sync" row) hides nothing', () => scoped(async () => {
    const l = await seed('text-none')
    await row(l, { title: 'Title' }, RETRY)
    await row(l, { kind: 'LISTING_SYNC' }, { syncStatus: 'SUCCESS' })
    await tick(l.id)
    expect(titles()).toEqual(['Title'])
  }))

  it('Amazon reads its text again at the send: its rows go as before', () => scoped(async () => {
    const l = await seed('text-amazon', 'AMAZON')
    await row(l, { title: 'Old' }, RETRY)
    await row(l, { title: 'New' }, { syncStatus: 'SUCCESS' })
    await tick(l.id)
    expect(titles()).toEqual(['Old'])
  }))
})

it('"Send again" leaves a replaced title behind, but not one that a newer description stands beside', () => scoped(async () => {
  const l = await seed('text-again')
  const dead = { syncStatus: 'FAILED', isDead: true }
  const old = await row(l, { title: 'Old' }, dead)
  const alone = await row(l, { images: ['https://example.test/1.jpg'] }, dead)
  await row(l, { title: 'New', description: 'New words' }, { syncStatus: 'SUCCESS' })
  expect(await planQueueRetryNamed({ ids: [old.id, alone.id] })).toMatchObject({ goes: [alone.id], stays: [{ id: old.id, reason: 'newer' }] })
}))

describe('Publish of an eBay Inventory listing makes no row: its texts are newer all the same', () => {
  /** What Publish writes for an Inventory listing: the journal stands on the family's main listing, with the ticked fields. */
  let presses = 0
  async function publish(owner: { productId: string }, writes: Array<{ field: string; value: unknown }>, status: 'VERIFIED' | 'FAILED' | null = 'VERIFIED') {
    const context = { reviewId: `press-${++presses}`, userId: null, channel: 'EBAY', marketplace: 'IT', accountId: accounts.EBAY, aliasKey: '' }
    await recordPublicationRequests(context, [{ productId: owner.productId, sku: owner.productId, request: { operation: 'PUT inventory_item_group', groupKey: owner.productId, body: {}, intentVersion: 1, writes: writes.map((w) => ({ field: w.field, value: { state: 'value', value: w.value } })) } }])
    if (status) await prisma.$transaction((tx: any) => settlePublicationRecords(tx, context, { id: context.reviewId, status, message: '', results: [{ sku: owner.productId, status, reference: owner.productId, message: '' }] } as never))
  }
  const inventory = (id: string) => prisma.channelListing.update({ where: { id }, data: { platformAttributes: { _autoPublishContent: true, __offerIds: { EBAY_IT: 'offer-1' } } } })
  const shared = (productId: string, title: string) => masterContentService.update(productId, { title }, { address: { tier: 'source' }, actor: 'test' })
  /** A family on one eBay item: the main listing and two sizes. */
  async function family(id: string) {
    const main = await seed(id)
    await inventory(main.id)
    const sizes = []
    for (const size of ['M', 'L']) {
      const one = await seed(`${id}-${size}`)
      await prisma.product.update({ where: { id: one.productId }, data: { parentId: id } })
      sizes.push(await prisma.channelListing.update({ where: { id: one.id }, data: { externalListingId: `EXT-${id}` } }))
    }
    return { main, sizes }
  }

  it('🔴 the shared title waits for its retry, a person publishes another title: the older one is skipped, with words', () => scoped(async () => {
    const l = await seed('text-press')
    await inventory(l.id)
    await shared(l.productId, 'Older title')
    channel.down = true; await tick(l.id); channel.down = false
    await publish(l, [{ field: 'title', value: 'Newer title' }])
    await tick(l.id)
    expect(titles()).toEqual([])
    expect(await rows(l.id)).toMatchObject([{ title: 'Older title', status: 'SKIPPED', code: 'TEXT_REPLACED', words: 'Replaced by a newer text or photo change for this listing' }])
  }))

  it('🔴 a size of the family: what the press sent for the item stays, and only the rest of its row goes', () => scoped(async () => {
    const { main, sizes: [m, l] } = await family('text-family')
    const photos = (listing: { productId: string }) => ({ title: 'Older title', description: 'Its words', images: [`https://example.test/${listing.productId}-old.jpg`], source: 'CONTENT_AUTO_PUBLISH' })
    await row(m, photos(m)); await row(l, photos(l))
    await publish(main, [{ field: 'title', value: 'Newer title' }, { field: 'pictures', value: ['https://example.test/gallery.jpg'] }, { field: 'variationPictures', value: { axis: 'Size', bySku: { [m.productId]: ['https://example.test/new.jpg'] } } }])
    await tick(m.id); await tick(l.id)
    // Size L got no photo of its own from the press: its own photo still goes.
    expect(channel.took).toEqual([{ description: 'Its words', source: 'CONTENT_AUTO_PUBLISH' }, { description: 'Its words', images: ['https://example.test/text-family-L-old.jpg'], source: 'CONTENT_AUTO_PUBLISH' }])
  }))

  it('nothing is held back by a press that came before, that eBay refused, that sent other fields, or for another item', () => scoped(async () => {
    const [l, other] = [await seed('text-free'), await seed('text-other')]
    await inventory(l.id); await inventory(other.id)
    await publish(l, [{ field: 'title', value: 'Before' }])
    await row(l, { title: 'Now' }, { createdAt: new Date() })
    await publish(l, [{ field: 'title', value: 'Refused' }], 'FAILED')
    await publish(l, [{ field: 'aspect:colour', value: ['Black'] }])
    await publish(other, [{ field: 'title', value: 'Another item' }])
    await tick(l.id)
    expect(titles()).toEqual(['Now'])
  }))

  it('two languages of one market: the press carries the first one, the other language still goes', () => scoped(async () => {
    const l = await seed('text-press-be', 'EBAY', 'BE')
    await inventory(l.id)
    await row(l, { title: 'Nederlands', language: 'nl', marketplace: 'BE' }, { syncType: 'CONTENT_UPDATE' })
    await row(l, { title: 'Francais', language: 'fr', marketplace: 'BE' }, { syncType: 'CONTENT_UPDATE' })
    const context = { reviewId: 'press-be', userId: null, channel: 'EBAY', marketplace: 'BE', accountId: accounts.EBAY, aliasKey: '' }
    await recordPublicationRequests(context, [{ productId: l.productId, sku: l.productId, request: { intentVersion: 1, writes: [{ field: 'title', value: { state: 'value', value: 'Francais 2' } }] } }])
    await tick(l.id)
    expect(titles()).toEqual(['Nederlands'])
  }))

  it('"Send again" leaves it behind too', () => scoped(async () => {
    const l = await seed('text-press-again')
    await inventory(l.id)
    const old = await row(l, { title: 'Old' }, { syncStatus: 'FAILED', isDead: true })
    await publish(l, [{ field: 'title', value: 'New' }])
    expect(await planQueueRetryNamed({ ids: [old.id] })).toMatchObject({ goes: [], stays: [{ id: old.id, reason: 'newer' }] })
  }))
})
