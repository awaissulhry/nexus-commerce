/**
 * The first publish of a family on a place (25 December 2026).
 *
 * 🔴 The photos of a product on the photo plan were worked out from the places where it has a listing row. On a new place there is
 * none, so the review of Publish said "This listing is not one of the product's photo destinations yet. Reload the Media page.", and
 * "Not listed yet → Publish" could never send it. Now the family counts there as if its draft stood there. Nothing is written, and
 * the Media page and the lists still see real rows only.
 *
 * Real PostgreSQL in-process (PGlite). Every name is invented. Run it also with NEXUS_WORKSPACES_ENABLED=1.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client }
})
vi.mock('../listing-events.service.js', () => ({ publishListingEvent: () => undefined }))
vi.mock('../product-event.service.js', () => ({ productEventService: { emit: async () => undefined } }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { applyMediaPlanOps, loadDestinations, mediaLayoutFor, readMediaWorkspace } from './media-plan.service.js'

vi.setConfig({ testTimeout: 60_000 })
const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const id: Record<string, string> = {}
beforeAll(() => scoped(async () => {
  for (const [channel, code, language] of [['EBAY', 'DE', 'de'], ['AMAZON', 'DE', 'de']]) await prisma.marketplace.create({ data: { channel, code, name: code, region: 'EU', currency: 'EUR', language, languages: [language] } as never })
  for (const channel of ['EBAY', 'AMAZON']) id[channel] = (await prisma.channelConnection.create({ data: { channelType: channel, accountLabel: channel, isActive: true, isPrimary: true, externalAccountId: channel, authStatus: 'connected', managedBy: 'oauth', region: 'EU' } as never })).id
  id.root = (await prisma.product.create({ data: { sku: 'NEW', name: 'New', basePrice: 10, isParent: true, variationAxes: ['Taglia'] } as never })).id
  id.size = (await prisma.product.create({ data: { sku: 'NEW-M', name: 'New M', basePrice: 10, parentId: id.root, categoryAttributes: { variations: { Taglia: 'M' } } } as never })).id
  id.photo = (await prisma.productImage.create({ data: { productId: id.root, url: 'https://cdn.example/a.jpg', type: 'MAIN', width: 1600, height: 1600 } as never })).id
  await applyMediaPlanOps(id.root, { address: { layer: 'SHARED' }, ops: [{ op: 'insert', set: 'common', assetIds: [id.photo] }] } as never, null)
}), 120_000)
afterAll(async () => { await state.db?.close() })
const errors = (read: Awaited<ReturnType<typeof mediaLayoutFor>>) => read!.layout.checks.filter((c) => c.severity === 'error').map((c) => c.code)

describe('🔴 the photos of a place where the family is not listed yet', () => {
  it('eBay: the shared photos, in the language of the place, and nothing is written', () => scoped(async () => {
    const read = await mediaLayoutFor({ productId: id.size, channel: 'EBAY', marketplace: 'DE', accountId: id.EBAY })
    expect((read!.layout as unknown as { gallery: string[] }).gallery).toEqual([id.photo])
    // The two checks are about this small family, not about the place: its size has no word in the dictionary and no photo of its own.
    expect([errors(read), read!.destination.languages, read!.destination.listed]).toEqual([['value-unmapped', 'value-without-photos'], ['de'], 0])
    expect(await prisma.channelListing.count()).toBe(0)
  }))
  it('Amazon: each size has its main photo', () => scoped(async () => {
    const read = await mediaLayoutFor({ productId: id.root, channel: 'AMAZON', marketplace: 'DE', accountId: id.AMAZON })
    expect((read!.layout as unknown as { items: Array<{ productId: string; slots: { MAIN?: string } }> }).items.map((i) => [i.productId, i.slots.MAIN])).toEqual([[id.size, id.photo]])
  }))
  it('an account that is not of this business, and an alias without a row, are refused as before', () => scoped(async () => {
    await expect(mediaLayoutFor({ productId: id.root, channel: 'EBAY', marketplace: 'DE', accountId: 'somebody-else' })).rejects.toMatchObject({ statusCode: 409, message: 'This account is not available in this business.' })
    await expect(mediaLayoutFor({ productId: id.root, channel: 'EBAY', marketplace: 'DE', accountId: id.EBAY, aliasKey: 'gone' })).rejects.toMatchObject({ statusCode: 409 })
  }))
  it('the Media page and what compares with today still see real rows only', () => scoped(async () => {
    expect((await loadDestinations([id.root, id.size])).destinations).toEqual([])
    expect((await readMediaWorkspace(id.root)).destinations).toEqual([])
  }))
})
