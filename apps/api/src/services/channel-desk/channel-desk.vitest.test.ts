/**
 * Channels — the problems of one account, put together by cause; mute, solved, open again; the repair of a missing field.
 *
 * Real PostgreSQL in-process (PGlite) with the production schema; the queue (Redis) is a fake and no channel is ever called.
 * Every id, name and message is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: state.db.client, prisma: state.db.client }
})
vi.mock('../../lib/queue.js', async () => (await import('../../test-support/fake-queue-module.js')).fakeQueueModule())

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { listErrorGroups } from '../sync-logs/sync-activity.service.js'
import { readFaults, setProblemState } from './faults.js'
import { fixLook, fixSave, problemOf, problemsOf } from './problems.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const MISSING = "'fabric_type' is required but missing."
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000)
let amazon = '', amazon2 = ''
const listing: Record<string, string> = {}
const context = { formulaCascade: false, userId: 'person-1', logger: { warn: () => undefined, error: () => undefined } } as never

const fail = (id: string, over: Record<string, unknown> = {}, minutes = 60) => prisma.outboundSyncQueue.create({
  data: { targetChannel: 'AMAZON', syncType: 'PRICE_UPDATE', syncStatus: 'FAILED', payload: { price: 52.9, oldPrice: 54.9 }, errorCode: '90220', errorMessage: MISSING, channelListingId: id, channelConnectionId: amazon, createdAt: ago(minutes), updatedAt: ago(minutes), ...over } as never })

beforeAll(async () => {
  await scoped(async () => {
    await prisma.marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'Italy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'], marketplaceId: 'MKT-IT' } as never })
    amazon = (await prisma.channelConnection.create({ data: { channelType: 'AMAZON', externalAccountId: 'shop-1', accountLabel: 'Main', isActive: true, isPrimary: true, authStatus: 'connected' } })).id
    amazon2 = (await prisma.channelConnection.create({ data: { channelType: 'AMAZON', externalAccountId: 'shop-2', accountLabel: 'Second', isActive: true, authStatus: 'connected' } })).id
    await prisma.categorySchema.create({ data: { channel: 'AMAZON', marketplace: 'IT', productType: 'COAT', schemaVersion: 'v1', expiresAt: new Date(Date.now() + 86_400_000),
      schemaDefinition: { properties: { fabric_type: { title: 'Fabric type', type: 'array', maxItems: 1, selectors: ['marketplace_id', 'language_tag'], items: { type: 'object', properties: { value: { type: 'string', maxLength: 200 }, language_tag: { type: 'string' }, marketplace_id: { const: 'MKT-IT' } } } } } } } })
    const family = await prisma.product.create({ data: { sku: 'CD', name: 'Test jacket', basePrice: 50, isParent: true, categoryAttributes: { fabric_type: '100% cotone' } } })
    for (const size of ['S', 'M', 'L']) {
      const product = await prisma.product.create({ data: { sku: `CD-${size}`, name: 'Test jacket', basePrice: 50, parentId: family.id, categoryAttributes: { variations: { size } } } })
      listing[size] = (await prisma.channelListing.create({ data: { productId: product.id, channel: 'AMAZON', marketplace: 'IT', region: 'IT', channelMarket: 'AMAZON_IT', listingStatus: 'ACTIVE', isPublished: true, externalListingId: `X-${size}`, channelConnectionId: amazon, platformAttributes: { productType: 'COAT', attributes: {} } } as never })).id
    }
  })
}, 600_000)
afterAll(async () => { await state.db?.close() }, 60_000)

describe('problems by cause', () => {
  it('a failed change and an open message of the channel about the same field are ONE cause and one product', async () => {
    await scoped(async () => {
      await fail(listing.S); await fail(listing.M)
      await prisma.listingIssue.create({ data: { listingId: listing.M, code: '90220', severity: 'ERROR', message: MISSING, attributeNames: ['fabric_type'], fingerprint: '90220:fabric_type' } })
      await prisma.listingIssue.create({ data: { listingId: listing.L, code: '90220', severity: 'ERROR', message: MISSING, attributeNames: ['fabric_type'], fingerprint: '90220:fabric_type' } })
      const { counts, groups } = await problemsOf(amazon)
      expect(counts).toEqual({ open: 1, muted: 0, solved: 0 })
      expect(groups[0]).toMatchObject({ kind: 'MISSING', act: 'fix', total: 3, tone: 'danger', title: '3 products have no “Fabric type” for Amazon Italy', why: 'Amazon asks for it. Nexus has a suggestion for all 3.' })
      expect(groups[0].products).toHaveLength(2)
      expect(groups[0].products[0].change).toEqual({ label: 'Fabric type', from: null, to: '100% cotone', currency: null, note: 'from our field “Fabric type”' })
      expect((await problemsOf(amazon2)).groups).toEqual([])
    })
  })

  it('a change that a newer one has replaced, one that waits, and one that tries again by itself are no problem', async () => {
    await scoped(async () => {
      const code = { errorCode: 'ETIMEDOUT', errorMessage: 'fetch failed' }
      await fail(listing.L, { ...code, syncStatus: 'PENDING' })
      await fail(listing.L, { ...code, syncType: 'QUANTITY_UPDATE', payload: { quantity: 4, oldQuantity: 5 }, nextRetryAt: new Date(Date.now() + 600_000) })
      expect((await readFaults({ accountId: amazon })).map((g) => g.cause.kind)).toEqual(['MISSING'])
      const lost = await fail(listing.S, { ...code, syncType: 'QUANTITY_UPDATE', payload: { quantity: 2, oldQuantity: 3 }, isDead: true })
      const [group] = (await problemsOf(amazon)).groups.filter((g) => g.kind === 'NO_ANSWER')
      expect(group).toMatchObject({ act: 'again', tone: 'warning', sendIds: [lost.id], title: '1 stock number did not arrive: Amazon gave no answer' })
      expect(group.products[0].change).toMatchObject({ label: 'Stock', from: '3', to: '2' })
      await prisma.outboundSyncQueue.create({ data: { targetChannel: 'AMAZON', syncType: 'QUANTITY_UPDATE', syncStatus: 'SUCCESS', payload: { quantity: 2 }, channelListingId: listing.S, channelConnectionId: amazon, syncedAt: new Date() } as never })
      expect((await problemsOf(amazon)).groups.map((g) => g.kind)).toEqual(['MISSING'])
    })
  })

  it('mute hides it until it gets bigger; solved closes it until the fault comes back; both say who, and never stand among the raw errors', async () => {
    await scoped(async () => {
      const [{ key }] = (await problemsOf(amazon)).groups
      expect(await setProblemState({ accountId: amazon, key, to: 'muted' }, null)).toEqual({ was: 'open', products: 3 })
      expect((await problemsOf(amazon)).counts).toEqual({ open: 0, muted: 1, solved: 0 })
      expect((await listErrorGroups({ status: 'ALL' })).items).toEqual([])
      const product = await prisma.product.create({ data: { sku: 'CD-X', name: 'Another jacket', basePrice: 50 } })
      const one = await prisma.channelListing.create({ data: { productId: product.id, channel: 'AMAZON', marketplace: 'IT', region: 'IT', channelMarket: 'AMAZON_IT', listingStatus: 'ACTIVE', externalListingId: 'X-X', channelConnectionId: amazon } as never })
      const more = await fail(one.id)
      expect((await problemsOf(amazon)).counts.open).toBe(1)
      expect((await problemOf(amazon, key))!.products).toHaveLength(4)
      await prisma.outboundSyncQueue.delete({ where: { id: more.id } })

      await setProblemState({ accountId: amazon, key, to: 'solved' }, null)
      expect((await problemsOf(amazon, 'solved')).counts).toEqual({ open: 0, muted: 0, solved: 1 })
      const again = await fail(listing.S, { syncType: 'LISTING_SYNC' }, -1)
      expect((await problemsOf(amazon)).counts.open).toBe(1)
      await prisma.outboundSyncQueue.delete({ where: { id: again.id } })
      expect((await setProblemState({ accountId: amazon, key, to: 'open' }, null)).was).toBe('solved')
      expect((await problemsOf(amazon)).counts).toEqual({ open: 1, muted: 0, solved: 0 })
      await expect(setProblemState({ accountId: amazon, key: 'nothing', to: 'muted' }, null)).rejects.toThrow('gone already')
    })
  })
})

describe('fill in the field for all of them', () => {
  it('shows what we know, saves through the sheet, and sends again only what this field stopped', async () => {
    await scoped(async () => {
      const [{ key }] = (await problemsOf(amazon)).groups
      const look = (await fixLook(amazon, key))!
      expect(look).toMatchObject({ field: 'fabric_type', words: 'Fabric type', place: 'Amazon Italy' })
      expect(look.rows.map((r) => [r.detail, r.value, r.from])).toEqual([['CD-M · M', '100% cotone', 'our field “Fabric type”'], ['CD-S · S', '100% cotone', 'our field “Fabric type”'], ['CD-L · L', '100% cotone', 'our field “Fabric type”']])
      // Each row knows its market: the way to its own sheet when it cannot be filled in here.
      expect(look.rows.map((r) => [r.market, r.held])).toEqual([['IT', null], ['IT', null], ['IT', null]])
      const answer = await fixSave({ accountId: amazon, key, values: look.rows.map((r) => ({ listingId: r.listingId, value: r.listingId === listing.M ? 'Cotone cerato' : r.value })), keep: false }, context)
      expect(answer).toMatchObject({ saved: 3, sent: 2, needPublish: 1, refused: [], kept: 0 })
      const stored = await prisma.channelListing.findUniqueOrThrow({ where: { id: listing.M } })
      expect(stored.overrideData).toEqual({ fabric_type: 'Cotone cerato' })
      expect(await prisma.outboundSyncQueue.count({ where: { errorCode: '90220', syncStatus: 'FAILED' } })).toBe(0)
    })
  })
})

describe('not the same on the channel', () => {
  it('shows what the last comparison found on this account, value beside value, and nothing of another account', async () => {
    await scoped(async () => {
      const { readDifferent } = await import('./different.js')
      const at = new Date().toISOString()
      await prisma.channelDrift.create({ data: { channelListingId: listing.S, channel: 'AMAZON', marketplace: 'IT', driftCount: 2, lastCheckedAt: new Date(at), driftedFields: [{ field: 'quantity', ours: 4, theirs: 7, checkedAt: at }, { field: 'price', ours: 52.9, theirs: 54.9, checkedAt: at }] } as never })
      await prisma.channelDrift.create({ data: { channelListingId: listing.M, channel: 'AMAZON', marketplace: 'IT', driftCount: 0, lastCheckedAt: new Date(at), driftedFields: [] } as never })
      const view = await readDifferent({ id: amazon, channel: 'AMAZON', isMain: true })
      expect(view).toMatchObject({ total: 1, rows: [{ listingId: listing.S, place: 'Amazon Italy', values: [{ label: 'Stock', kind: 'stock', ours: '4', theirs: '7' }, { label: 'Price', kind: 'price', ours: '52.9', theirs: '54.9' }] }] })
      expect(await readDifferent({ id: amazon2, channel: 'AMAZON', isMain: false })).toEqual({ rows: [], total: 0 })
    })
  })
})
