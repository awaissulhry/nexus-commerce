/**
 * A press over many listings: each listing is its own unit (25 December 2026).
 *
 * 🔴 One price of fifty that the database did not take threw the whole part away: the prices before it were saved and on their way,
 * and the page said "No price was changed", without Undo. Now the door names the broken one and goes on. And
 * 🔴 "Follow master" (or a typed price on another page) put the full price back on a Shopify listing while a sale of Nexus ran there.
 *
 * Real PostgreSQL in-process (PGlite). Every name is invented. Run it also with NEXUS_WORKSPACES_ENABLED=1.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client, prisma: state.db.client }
})
vi.mock('../outbound-enqueue.js', () => ({ fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: { connection: null }, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn(async () => null) }))
vi.mock('../product-event.service.js', () => ({ productEventService: { emit: vi.fn(async () => undefined), emitMany: vi.fn(async () => undefined), emitManyTx: vi.fn(async () => undefined) } }))
vi.mock('../product-read-cache.service.js', () => ({ productReadCacheService: { refreshMany: vi.fn(async () => undefined) } }))

import prisma from '../../db.js'
import { inDatabaseTransaction } from '../../lib/database-context.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { BROKEN_PRICE, sendHeldPrices, writeChannelPrices, type PriceWriteTarget } from './channel-price-write.service.js'
import { keepRecord, writeEachPrice } from './price-write-each.js'

vi.setConfig({ testTimeout: 60_000 })
const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const accounts: Record<string, string> = {}
beforeAll(async () => {
  await scoped(async () => {
    for (const [channel, code] of [['AMAZON', 'IT'], ['SHOPIFY', 'GLOBAL'], ['EBAY', 'DE']]) {
      await prisma.marketplace.create({ data: { channel, code, name: code, currency: 'EUR', region: 'EU', language: 'it', languages: ['it'] } })
      accounts[channel] = (await prisma.channelConnection.create({ data: { channelType: channel, accountLabel: `each-${channel}`, isActive: true } })).id
    }
  })
}, 120_000)
afterAll(async () => { await state.db?.close() }, 60_000)

/** A product at 100 and one listing that follows it, or has its own price. */
async function seed(id: string, over: Record<string, unknown> = {}, channel = 'AMAZON', market = 'IT') {
  await prisma.product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: 100 } })
  return (await prisma.channelListing.create({ data: { productId: id, channel, channelConnectionId: accounts[channel], channelMarket: `${channel}_${market}`, marketplace: market, region: 'EU',
    listingStatus: 'ACTIVE', isPublished: true, externalListingId: `EXT-${id}`, price: 100, followMasterPrice: true, ...over } as never })).id
}
const press = { actor: 'test', source: 'MANUAL_OVERRIDE' as const, reason: 'test' }
const to = (listingId: string, price: number): PriceWriteTarget => ({ listingId, price, unguardedReason: 'listings-bulk-action' })
const at = async (id: string) => { const l = await prisma.channelListing.findUniqueOrThrow({ where: { id } }); return { price: Number(l.price), follows: l.followMasterPrice } }
const waiting = async (id: string) => (await prisma.outboundSyncQueue.findMany({ where: { channelListingId: id, syncType: 'PRICE_UPDATE', syncStatus: 'PENDING' } })).map((r) => (r.payload as { price: number }).price)
/** The database says no to these listings while `work` runs. */
async function refusing<T>(ids: string[], work: () => Promise<T>): Promise<T> {
  await state.db.db.exec(`CREATE FUNCTION no_more() RETURNS trigger AS $$ BEGIN IF NEW.id IN (${ids.map((id) => `'${id}'`).join(',')}) THEN RAISE EXCEPTION 'broken'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql; CREATE TRIGGER no_more BEFORE UPDATE ON "ChannelListing" FOR EACH ROW EXECUTE FUNCTION no_more();`)
  try { return await work() } finally { await state.db.db.exec('DROP TRIGGER no_more ON "ChannelListing"; DROP FUNCTION no_more();') }
}

describe('🔴 many prices in one press', () => {
  it('the broken one is named and as it was; the others are saved, once, and go out', () => scoped(async () => {
    const ids = [await seed('ea-a'), await seed('ea-b'), await seed('ea-c')]
    const { results, applied, refused } = await refusing([ids[1]], () => writeChannelPrices({ ...press, targets: ids.map((id) => to(id, 90)) }))
    expect(results.map((r) => [r.outcome, r.broken ?? false, r.reason])).toEqual([['applied', false, undefined], ['refused', true, BROKEN_PRICE], ['applied', false, undefined]])
    expect([applied, refused]).toEqual([2, 1])
    expect(await Promise.all(ids.map(at))).toEqual([{ price: 90, follows: false }, { price: 100, follows: true }, { price: 90, follows: false }])
    expect(await Promise.all(ids.map(waiting))).toEqual([[90], [], [90]])
    // "Try again" on the one that is left.
    expect((await writeChannelPrices({ ...press, targets: [to(ids[1], 90)] })).applied).toBe(1)
  }))
  it('one price alone throws, and is named when the press asks for it; inside a transaction of the caller it always throws', () => scoped(async () => {
    const id = await seed('ea-one'), other = await seed('ea-two')
    await refusing([id], async () => {
      await expect(writeChannelPrices({ ...press, targets: [to(id, 90)] })).rejects.toThrow()
      expect((await writeChannelPrices({ ...press, nameBroken: true, targets: [to(id, 90)] })).results).toMatchObject([{ outcome: 'refused', broken: true }])
      await expect(inDatabaseTransaction(prisma, () => writeChannelPrices({ ...press, targets: [to(other, 90), to(id, 90)] }))).rejects.toThrow()
    })
    expect(await at(other)).toEqual({ price: 100, follows: true })
  }))
  it('a database that is away: five broken ones, and the rest is named without a try', () => scoped(async () => {
    const ids: string[] = []
    for (let i = 0; i < 8; i++) ids.push(await seed(`ea-away-${i}`))
    // The last one would work, and is not asked any more.
    const { results } = await refusing(ids.slice(0, 7), () => writeChannelPrices({ ...press, targets: ids.map((id) => to(id, 90)) }))
    expect(results.map((r) => r.broken)).toEqual(ids.map(() => true))
    expect(await at(ids[7])).toEqual({ price: 100, follows: true })
  }))
  it('a press in parts: each part is written down before the next one begins', () => scoped(async () => {
    const ids: string[] = []
    for (let i = 0; i < 12; i++) ids.push(await seed(`ea-part-${i}`))
    const notes: Array<[number, number]> = []
    const all = await refusing([ids[3]], () => writeEachPrice(ids.map((id) => to(id, 80)), press, async (results) => { notes.push([results.filter((r) => r.outcome === 'applied').length, (await Promise.all(ids.map(at))).filter((l) => l.price === 80).length]) }))
    expect(notes).toEqual([[9, 9], [2, 11]])
    expect(all.filter((r) => r.broken).map((r) => r.listingId)).toEqual([ids[3]])
  }))
  it('the record for Undo is tried again, and says when it could not be kept', () => scoped(async () => {
    const row = { entityType: 'PriceChange', entityId: 'ea-record', action: 'set-prices' }
    await state.db.db.exec(`CREATE SEQUENCE no_seq; CREATE FUNCTION no_note() RETURNS trigger AS $$ BEGIN IF nextval('no_seq') = 1 THEN RAISE EXCEPTION 'busy'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql SECURITY DEFINER; CREATE TRIGGER no_note BEFORE INSERT ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION no_note();`)
    try { expect(await keepRecord(row)).toBe(true) } finally { await state.db.db.exec('DROP TRIGGER no_note ON "AuditLog"; DROP FUNCTION no_note(); DROP SEQUENCE no_seq;') }
    expect(await prisma.auditLog.count({ where: { entityId: 'ea-record' } })).toBe(1)
  }))
})

describe('🔴 a listing that has ended', () => {
  it('keeps the price in Nexus and says so; it goes out once when the listing is listed again', () => scoped(async () => {
    const id = await seed('ea-ended', { listingStatus: 'ENDED' }, 'EBAY', 'DE')
    const { results: [r] } = await writeChannelPrices({ ...press, targets: [to(id, 90)] })
    expect(r).toMatchObject({ outcome: 'applied', queueId: null, notSent: 'The price 90.00 is saved in Nexus. Nothing was sent: this listing has ended. It is sent when the listing is listed again.' })
    expect([await at(id), await waiting(id)]).toEqual([{ price: 90, follows: false }, []])
    expect(await sendHeldPrices({ listingIds: [id], actor: 'test', cause: 'publish' })).toMatchObject({ sent: [], stillHeld: [id] })
    await prisma.channelListing.update({ where: { id }, data: { listingStatus: 'ACTIVE' } })
    expect(await sendHeldPrices({ listingIds: [id], actor: 'test', cause: 'publish' })).toMatchObject({ sent: [id] })
    expect(await waiting(id)).toEqual([90])
    // Asked to send it once more while it has ended: a no with the reason, never "sent".
    await prisma.channelListing.update({ where: { id }, data: { listingStatus: 'ENDED' } })
    expect((await writeChannelPrices({ ...press, targets: [{ listingId: id, resend: true, unguardedReason: 'pricing-push' }] })).results[0]).toMatchObject({ outcome: 'refused', reason: expect.stringContaining('this listing has ended') })
  }))
})

describe('🔴 a sale of Nexus runs on Shopify', () => {
  /** The shop has the sale price 80; the old one was 100 and followed the master. */
  async function inSale(id: string, line = 'ON') {
    const listingId = await seed(id, { price: 80, priceOverride: 80, followMasterPrice: false, platformAttributes: { compareAtPrice: 100 } }, 'SHOPIFY', 'GLOBAL')
    const sale = await prisma.priceSale.create({ data: { name: id, how: 'PERCENT', value: 20, firstDay: new Date('2026-12-24'), lastDay: new Date('2026-12-28'), lines: { create: [{ channelListingId: listingId, productId: id, sku: id, channel: 'SHOPIFY', marketplace: 'GLOBAL', currency: 'EUR', way: 'SHOPIFY', wasPrice: 100, salePrice: 80, state: line }] } } as never })
    return { listingId, saleId: sale.id }
  }
  it('no other price takes the sale price away: it is refused with the way to the sale, and nothing goes out', () => scoped(async () => {
    const { listingId, saleId } = await inSale('ea-sale')
    for (const change of [{ follow: true }, { price: 95 }, { price: null }]) {
      const { results: [r] } = await writeChannelPrices({ ...press, targets: [{ listingId, ...change, unguardedReason: 'listings-bulk-action' } as PriceWriteTarget] })
      expect(r, JSON.stringify(change)).toMatchObject({ outcome: 'refused', reason: 'A sale runs here until 28 Dec. End the sale first.', saleId })
    }
    expect([await at(listingId), await waiting(listingId)]).toEqual([{ price: 80, follows: false }, []])
    // The same price typed once more changes nothing, so nothing is refused.
    expect((await writeChannelPrices({ ...press, targets: [to(listingId, 80)] })).results[0].outcome).toBe('noop')
  }))
  it('the sale itself and an Undo pass; after the sale everybody passes', () => scoped(async () => {
    const { listingId } = await inSale('ea-sale-end')
    expect((await writeChannelPrices({ ...press, targets: [{ listingId, follow: true, compareAt: null, unguardedReason: 'price-sale' }] })).results[0]).toMatchObject({ outcome: 'applied' })
    expect([await at(listingId), await waiting(listingId)]).toEqual([{ price: 100, follows: true }, [100]])
    const over = await inSale('ea-sale-over', 'ENDED')
    expect((await writeChannelPrices({ ...press, targets: [{ listingId: over.listingId, follow: true, unguardedReason: 'listings-bulk-action' }] })).results[0].outcome).toBe('applied')
  }))
})
