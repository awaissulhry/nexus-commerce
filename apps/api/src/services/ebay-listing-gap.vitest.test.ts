/**
 * The eBay gap page plans only what can be sent, and counts a family once.
 *
 * 🔴 WHAT THIS GUARDS. "Schedule all 41" took one press, counted every size as a missing listing, made an EMPTY draft for each
 * and said "✓ Scheduled": no title, no price, no category, so every send had to fail.
 *
 * PGlite behind the real service and the real composer of the send. Every SKU and name is invented; nothing is sent.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client, prisma: state.db.client }
})
vi.mock('../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn() }))

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { getEbayListingGap, planEbayListings, scheduleBulkEbayListings } from './ebay-listing-gap.service.js'
import { channelsHash } from './listing-wizard/channels.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const make = (id: string, data: Record<string, unknown> = {}) => prisma.product.create({ data: { id, sku: id, name: `Name ${id}`, basePrice: 10, ...data } as never })
const listing = (productId: string) => prisma.channelListing.create({ data: { productId, channel: 'EBAY', marketplace: 'IT', region: 'IT', channelMarket: 'EBAY_IT', isPublished: true } as never })
const FULL = { attributes: { item_name: 'A title' }, pricing: { basePrice: 49.9 }, productType: { productType: '177104' } }
const draft = (productId: string, body: Record<string, unknown>) => prisma.listingWizard.create({ data: { productId, status: 'DRAFT', channels: [{ platform: 'EBAY', marketplace: 'IT' }], channelsHash: channelsHash([{ platform: 'EBAY', marketplace: 'IT' }]), currentStep: 3, state: body, channelStates: {} } as never })

beforeAll(() => scoped(async () => { for (const channel of ['AMAZON', 'EBAY']) await prisma.marketplace.create({ data: { channel, code: 'IT', name: 'Italy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'] } as never }) }), 180_000)
afterAll(async () => { await state.db?.close() }, 60_000)
beforeEach(() => scoped(async () => {
  await prisma.scheduledWizardPublish.deleteMany(); await prisma.listingWizard.deleteMany(); await prisma.channelListing.deleteMany()
  await prisma.product.deleteMany({ where: { parentId: { not: null } } }); await prisma.product.deleteMany()
}))

describe('the gap', () => {
  it('🔴 a family counts once, has a listing when one of its sizes has one, and the bin does not count', () => scoped(async () => {
    await make('fam', { isParent: true }); for (const s of ['fam-s', 'fam-m', 'fam-l']) await make(s, { parentId: 'fam' })
    await make('sold', { isParent: true }); await make('sold-s', { parentId: 'sold' }); await listing('sold-s')
    await make('single'); await make('binned', { deletedAt: new Date() })
    const gap = await getEbayListingGap('IT')
    expect(gap.products.map((p) => [p.id, p.variationCount])).toEqual([['fam', 3], ['single', 0]])
    expect(gap).toMatchObject({ gap: 2, withEbayListing: 1, totalActive: 3 })
  }))
})

describe('the plan', () => {
  it('🔴 plans nothing that cannot be sent, names what is missing, and makes no empty draft', () => scoped(async () => {
    await make('fam', { isParent: true }); await make('fam-s', { parentId: 'fam' }); await make('half')
    await draft('half', { attributes: { item_name: 'A title' }, pricing: { basePrice: 0 } })
    const plan = await planEbayListings({ marketplace: 'IT', productIds: ['fam', 'fam-s', 'half'] })
    expect(plan.ready).toEqual([])
    expect(plan.notReady.map((l) => [l.sku, l.sizes, l.missing])).toEqual([['fam', 1, ['a title', 'a price', 'an eBay category']], ['half', 0, ['a price', 'an eBay category']]])
    const done = await scheduleBulkEbayListings({ marketplace: 'IT', productIds: ['fam', 'fam-s', 'half'] })
    expect(done).toMatchObject({ totalScheduled: 0, refused: [{ sku: 'fam', reason: 'Its eBay draft lacks a title, a price, an eBay category.' }, { sku: 'half' }] })
    expect([await prisma.scheduledWizardPublish.count(), await prisma.listingWizard.count()]).toEqual([0, 1])
  }))

  it('plans the drafts that are complete, once, and spreads them over the days', () => scoped(async () => {
    for (const id of ['a', 'b', 'c']) { await make(id); await draft(id, FULL) }
    const start = new Date('2027-01-10T09:00:00Z')
    expect(await scheduleBulkEbayListings({ marketplace: 'IT', productIds: ['a', 'b', 'c'], dailyLimit: 2, startDate: start })).toMatchObject({ totalScheduled: 3, refused: [] })
    const rows = await prisma.scheduledWizardPublish.findMany({ orderBy: { scheduledFor: 'asc' } })
    expect(rows.map((r) => (r.scheduledFor.getTime() - start.getTime()) / 60_000)).toEqual([0, 5, 1440])
    // A second press plans nothing twice.
    expect(await scheduleBulkEbayListings({ marketplace: 'IT', productIds: ['a', 'b', 'c'] })).toMatchObject({ totalScheduled: 0, refused: ['a', 'b', 'c'].map((sku) => ({ sku, reason: 'It is planned already.' })) })
    expect(await prisma.scheduledWizardPublish.count()).toBe(3)
  }))
})
