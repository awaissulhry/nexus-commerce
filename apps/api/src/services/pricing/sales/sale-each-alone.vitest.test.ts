/**
 * New sale and End sale over many prices: each price is its own unit (25 December 2026).
 *
 * 🔴 One price that the database did not take threw the whole "New sale" away: the page said that it failed, while the shop had the
 * sale price already and the line of the sale did not know it. "End sale" broke the same way, and the struck-through price stayed at
 * the shop. Now the broken one is named, the others go on, and a second press finishes what is left.
 *
 * Real PostgreSQL in-process (PGlite), the real price door. Every name is invented. Run it also with NEXUS_WORKSPACES_ENABLED=1.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: state.db.client, prisma: state.db.client }
})
vi.mock('../../outbound-enqueue.js', async (importOriginal) => ({ ...await importOriginal<any>(), fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn(async () => null) }))
vi.mock('../../product-event.service.js', () => ({ productEventService: { emit: vi.fn(async () => undefined), emitMany: vi.fn(), emitManyTx: vi.fn() } }))

import prisma from '../../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'
import { resetSaleWindowColumnCache } from '../../pim/sale-window.js'
import type { SaleAsk } from './sale-plan.js'
import { endSale, makeSale, putBack } from './sale-write.js'

vi.setConfig({ testTimeout: 60_000 })
const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const day = (n: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date(Date.now() + n * 86_400_000))
const accounts: Record<string, string> = {}
beforeAll(async () => {
  await state.db.db.exec('ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceStart" DATE; ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceEnd" DATE;')
  resetSaleWindowColumnCache()
  await scoped(async () => {
    for (const [channel, code] of [['AMAZON', 'IT'], ['SHOPIFY', 'GLOBAL']]) {
      await prisma.marketplace.create({ data: { channel, code, name: code, currency: 'EUR', region: 'EU', language: 'it', languages: ['it'] } as never })
      accounts[channel] = (await prisma.channelConnection.create({ data: { channelType: channel, accountLabel: channel, isActive: true, isPrimary: true } })).id
    }
  })
}, 180_000)
afterAll(async () => { await state.db?.close() }, 60_000)

async function make(id: string, channel = 'SHOPIFY') {
  await prisma.product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: 100, costPrice: 20, images: { create: [{ url: 'https://photos.test/a.jpg', type: 'MAIN' }] } } as never })
  const market = channel === 'SHOPIFY' ? 'GLOBAL' : 'IT'
  return (await prisma.channelListing.create({ data: { productId: id, channel, marketplace: market, region: 'IT', channelMarket: `${channel}_${market}`, channelConnectionId: accounts[channel], listingStatus: 'ACTIVE', isPublished: true, externalListingId: `ITEM-${id}`, price: 100, followMasterPrice: true } as never })).id
}
const ask = (productIds: string[], where = 'SHOPIFY:GLOBAL'): SaleAsk => ({ name: 'Winter', how: 'PERCENT', value: 20, endsIn90: false, firstDay: day(0), lastDay: day(5), productIds, where: [where] })
const at = async (id: string) => { const l = await prisma.channelListing.findUniqueOrThrow({ where: { id } }); return { price: Number(l.price), follows: l.followMasterPrice, struck: (l.platformAttributes as { compareAtPrice?: number | null } | null)?.compareAtPrice ?? null } }
/** What waits for the shop: the price and the struck-through price of each row. */
const waiting = async (id: string) => (await prisma.outboundSyncQueue.findMany({ where: { channelListingId: id, syncType: 'PRICE_UPDATE', syncStatus: 'PENDING' } })).map((r) => { const p = r.payload as { price?: number; compareAtPrice?: number | null }; return [p.price, p.compareAtPrice] })
const lines = async (saleId: string) => (await prisma.priceSaleLine.findMany({ where: { saleId }, orderBy: { sku: 'asc' } })).map((l) => [l.state, l.words])
/** The database says no while `work` runs. */
async function refusing<T>(table: string, when: string, work: () => Promise<T>): Promise<T> {
  await state.db.db.exec(`CREATE FUNCTION no_more() RETURNS trigger AS $$ BEGIN IF ${when} THEN RAISE EXCEPTION 'broken'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql; CREATE TRIGGER no_more BEFORE UPDATE ON "${table}" FOR EACH ROW EXECUTE FUNCTION no_more();`)
  try { return await work() } finally { await state.db.db.exec(`DROP TRIGGER no_more ON "${table}"; DROP FUNCTION no_more();`) }
}
const WORDS = expect.stringMatching(/could not be saved/)

describe('🔴 one price of a sale breaks', () => {
  it('New sale: the others are in the sale, the broken one is named and keeps its price', () => scoped(async () => {
    const ids = [await make('se-a'), await make('se-b'), await make('se-c')]
    const answer = await refusing('ChannelListing', `NEW.id = '${ids[1]}'`, () => makeSale(ask(['se-a', 'se-b', 'se-c']), { by: 'user-1' }))
    expect(answer).toMatchObject({ count: 2, refused: [{ sku: 'SE-B', words: WORDS }] })
    expect(await lines(answer.saleId!)).toEqual([['ON', null], ['REFUSED', WORDS], ['ON', null]])
    expect(await Promise.all(ids.map(at))).toEqual([{ price: 80, follows: false, struck: 100 }, { price: 100, follows: true, struck: null }, { price: 80, follows: false, struck: 100 }])
  }))
  it.each([['SHOPIFY', 'SHOPIFY:GLOBAL'], ['AMAZON', 'AMAZON:IT']])('a sale of one price on %s: named too, never an error without words', (channel, where) => scoped(async () => {
    const id = await make(`se-one-${channel.toLowerCase()}`, channel)
    const answer = await refusing('ChannelListing', `NEW.id = '${id}'`, () => makeSale(ask([`se-one-${channel.toLowerCase()}`], where), { by: 'user-1' }))
    expect(answer).toMatchObject({ count: 0, refused: [{ words: WORDS }] })
    expect((await lines(answer.saleId!))[0][0]).toBe('REFUSED')
  }))
  it('End sale: the broken one says so and stays open; "Put it back" gives it the old price, once', () => scoped(async () => {
    const ids = [await make('se-end-a'), await make('se-end-b')]
    const { saleId } = await makeSale(ask(['se-end-a', 'se-end-b']), { by: 'user-1' })
    const end = await refusing('ChannelListing', `NEW.id = '${ids[0]}'`, () => endSale(saleId!, 'user-1'))
    expect(end).toMatchObject({ ended: false, failed: [{ sku: 'SE-END-A', words: WORDS }] })
    expect((await lines(saleId!)).map(([state]) => state)).toEqual(['NOT_BACK', 'ENDED'])
    expect(await putBack(saleId!, 'user-1')).toMatchObject({ ended: true, failed: [] })
    for (const id of ids) expect([await at(id), await waiting(id)]).toEqual([{ price: 100, follows: true, struck: null }, [[100, null]]])
  }))
  it('🔴 the server stopped after the price and before the line: the second End leaves the old price, no struck-through price, one row, and no false words', () => scoped(async () => {
    const id = await make('se-stop')
    const { saleId } = await makeSale(ask(['se-stop']), { by: 'user-1' })
    expect(await at(id)).toEqual({ price: 80, follows: false, struck: 100 })
    await refusing('PriceSaleLine', `NEW.state = 'ENDED'`, () => expect(endSale(saleId!, 'user-1')).rejects.toThrow())
    expect(await endSale(saleId!, 'user-1')).toMatchObject({ ended: true, failed: [] })
    expect([await at(id), await waiting(id)]).toEqual([{ price: 100, follows: true, struck: null }, [[100, null]]])
    expect(await lines(saleId!)).toEqual([['ENDED', null]])
  }))
  it('🔴 somebody handed the price to the master during the sale: End takes the struck-through price away and sends the master price', () => scoped(async () => {
    const id = await make('se-master')
    const { saleId } = await makeSale(ask(['se-master']), { by: 'user-1' })
    await prisma.channelListing.update({ where: { id }, data: { price: 100, priceOverride: null, followMasterPrice: true, version: { increment: 1 } } })
    expect(await endSale(saleId!, 'user-1')).toMatchObject({ ended: true, failed: [] })
    expect([await at(id), await waiting(id)]).toEqual([{ price: 100, follows: true, struck: null }, [[100, null]]])
  }))
})
