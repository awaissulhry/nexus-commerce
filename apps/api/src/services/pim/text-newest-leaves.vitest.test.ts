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
    const write = async (title: string) => { await prisma.product.update({ where: { id: l.productId }, data: { name: title } }); await masterContentService.update(l.productId, { title }, { masterAlreadyWritten: true, actor: 'test' }) }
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
