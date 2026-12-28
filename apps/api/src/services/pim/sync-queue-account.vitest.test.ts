/**
 * "Needs attention" on a channel: the updates of THIS account and market that did not reach the channel. The account was
 * asked of the row's payload, where no writer puts it, so the page said "nothing" on every channel while updates had
 * failed. It is the row's own column. In-process PostgreSQL with the generated schema; every id is invented.
 */
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

vi.setConfig({ testTimeout: 60_000 })
const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client }
})
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, adsSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn() }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { getProductSyncQueue } from './sync-queue.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const ids: Record<string, string> = {}
const minutes = (ago: number) => new Date(Date.now() - ago * 60_000)

beforeAll(() => scoped(async () => {
  for (const code of ['IT', 'DE']) await prisma.marketplace.create({ data: { channel: 'EBAY', code, name: code, currency: 'EUR', region: 'EU', language: 'it', languages: ['it'] } as never })
  for (const key of ['a', 'b']) ids[key] = (await prisma.channelConnection.create({ data: { channelType: 'EBAY', accountLabel: key, isActive: true, isPrimary: key === 'a', externalAccountId: `FAKE-${key}` } as never })).id
  ids.parent = (await prisma.product.create({ data: { sku: 'SQ', name: 'sq', basePrice: 10, isParent: true } as never })).id
  ids.child = (await prisma.product.create({ data: { sku: 'SQ-1', name: 'sq 1', basePrice: 10, parentId: ids.parent } as never })).id
  const listing = async (key: string, marketplace: string, account: string) => { ids[key] = (await prisma.channelListing.create({ data: { productId: ids.child, channel: 'EBAY', marketplace, region: 'EU', channelMarket: `EBAY_${marketplace}`, channelConnectionId: account, aliasKey: '' } as never })).id }
  await listing('itA', 'IT', ids.a); await listing('itB', 'IT', ids.b); await listing('deA', 'DE', ids.a)
  const row = (listingKey: string, account: string, ago: number, more: Record<string, unknown> = {}) => prisma.outboundSyncQueue.create({ data: {
    productId: ids.child, channelListingId: ids[listingKey], channelConnectionId: account, targetChannel: 'EBAY', targetRegion: 'EU', syncType: 'PRICE_UPDATE', syncStatus: 'FAILED', isDead: true,
    errorMessage: '400 invalid price', payload: { price: 1 }, createdAt: minutes(ago), ...more } as never })
  await row('itA', ids.a, 30, { errorCode: 'mine' })
  await row('itB', ids.b, 30, { errorCode: 'other-account' })
  await row('deA', ids.a, 30, { errorCode: 'other-market' })
  // A stock update that failed, and a newer one that went out.
  await row('itA', ids.a, 90, { errorCode: 'replaced', syncType: 'QUANTITY_UPDATE', payload: { quantity: 1 } })
  await row('itA', ids.a, 60, { syncType: 'QUANTITY_UPDATE', payload: { quantity: 2 }, syncStatus: 'SUCCESS', isDead: false, errorMessage: null })
}), 120_000)
afterAll(async () => { await state.db?.close?.() }, 60_000)

const read = (more: Record<string, unknown>) => scoped(() => getProductSyncQueue({ productId: ids.parent, filter: 'dead', limit: 200, ...more } as never))

it('counts the failed updates of this account and market, whatever region the row names', async () => {
  const page = await read({ channel: 'EBAY', marketplace: 'IT', accountId: ids.a })
  expect(page.rows.map(r => r.errorCode).sort()).toEqual(['mine', 'replaced'])
  expect(page.counts).toEqual({ all: 3, dead: 2, retrying: 0, stuck: 0 })
  expect(page.rows[0]).toMatchObject({ sku: 'SQ-1', marketplace: 'IT', accountId: ids.a, aliasResolved: true })
  expect((await read({ channel: 'EBAY', marketplace: 'IT', accountId: ids.b })).rows.map(r => r.errorCode)).toEqual(['other-account'])
})

it('a failed update that a newer one replaced says so: nothing is lost', async () => {
  const page = await read({ channel: 'EBAY', marketplace: 'IT', accountId: ids.a })
  expect(Object.fromEntries(page.rows.map(r => [r.errorCode, r.replaced]))).toEqual({ mine: false, replaced: true })
})

it('without a channel: every update of the family, each with its market', async () => {
  const page = await read({})
  expect(page.rows.map(r => [r.errorCode, r.marketplace]).sort()).toEqual([['mine', 'IT'], ['other-account', 'IT'], ['other-market', 'DE'], ['replaced', 'IT']])
})
