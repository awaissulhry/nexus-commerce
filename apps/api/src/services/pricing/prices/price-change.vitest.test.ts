/**
 * Pricing › Prices, the write: check, save, Undo. Real PostgreSQL in-process (PGlite), the real price door; no channel.
 * Every id and amount is invented.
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
import { askMany, checkPrices, savePrices, sendAgain, undoPrices } from './price-change.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
let account = ''
beforeAll(() => scoped(async () => {
  await state.db.db.exec('ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceStart" DATE; ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceEnd" DATE;')
  for (const [code, currency, vatRate] of [['IT', 'EUR', 22], ['DE', 'EUR', 19], ['UK', 'GBP', 20]] as const) await prisma.marketplace.create({ data: { channel: 'AMAZON', code, name: code, currency, vatRate, region: 'EU', language: 'en', languages: ['en'] } })
  await prisma.fxRate.create({ data: { fromCurrency: 'EUR', toCurrency: 'GBP', rate: 0.8, asOf: new Date('2026-12-01') } })
  account = (await prisma.channelConnection.create({ data: { channelType: 'AMAZON', accountLabel: 'a', isActive: true, isPrimary: true } })).id
}), 180_000)
afterAll(async () => { await state.db?.close() }, 60_000)

const product = (id: string, over: Record<string, unknown> = {}) => prisma.product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: 100, costPrice: 40, ...over } as never })
const listing = async (productId: string, marketplace: string, over: Record<string, unknown> = {}) => (await prisma.channelListing.create({ data: {
  productId, channel: 'AMAZON', marketplace, region: marketplace, channelMarket: `AMAZON_${marketplace}`, channelConnectionId: account, listingStatus: 'ACTIVE', isPublished: true, externalListingId: `X-${productId}-${marketplace}`,
  price: 100, followMasterPrice: true, ...over,
} as never })).id
const now = async (id: string) => { const l = await prisma.channelListing.findUniqueOrThrow({ where: { id } }); return { price: Number(l.price), follow: l.followMasterPrice } }
const waiting = async (channelListingId: string) => (await prisma.outboundSyncQueue.findMany({ where: { channelListingId, syncStatus: 'PENDING' } })).map((q) => (q.payload as any).price)
const own = (price: number) => ({ followMasterPrice: false, price, priceOverride: price })
const who = { by: 'user-1' }

describe('the check', () => {
  it('says what is left now and then, and a price that would do under the floor', () => scoped(async () => {
    await product('pc-a')
    await product('pc-a-wall', { minMargin: 20 })
    const id = await listing('pc-a', 'IT', own(100))
    const wall = await listing('pc-a-wall', 'IT', own(100))
    const [good, low] = [(await checkPrices([{ listingId: id, priceCents: 9000 }]))[0], (await checkPrices([{ listingId: wall, priceCents: 6500 }]))[0]]
    expect(good).toMatchObject({ ok: true, nowCents: 10000, nextCents: 9000, currency: 'EUR', where: 'Amazon Italy' })
    expect(good.keepNext!).toBeLessThan(good.keepNow!)
    expect(low).toMatchObject({ ok: false, no: 'FLOOR', useCents: low.floorCents })
    expect(low.words).toMatch(/^€65\.00 leaves .* % \(.*\)\. This product must leave 20 %: the lowest price here is €/)
    expect((await checkPrices([{ listingId: wall, priceCents: low.useCents! }]))[0].ok).toBe(true)
  }))
  it('no cost: the profit is not known, and the price can still be set', () => scoped(async () => {
    await product('pc-nocost', { costPrice: null })
    expect((await checkPrices([{ listingId: await listing('pc-nocost', 'IT'), priceCents: 9000 }]))[0]).toMatchObject({ ok: true, keepNext: null, marginNext: null, floorCents: null })
  }))
  it('the ceiling, 0, half a cent, another currency, a price that is gone', () => scoped(async () => {
    await product('pc-no', { maxPrice: 120 })
    const [it_, uk] = [await listing('pc-no', 'IT'), await listing('pc-no', 'UK', own(90))]
    const no = async (listingId: string, priceCents: number | null, currency?: string) => (await checkPrices([{ listingId, priceCents, currency }]))[0].no
    expect([await no(it_, 12100), await no(it_, 0), await no(it_, 99.5), await no(uk, 9500, 'EUR'), await no(uk, null), await no('nothing', 100)]).toEqual(['CEILING', 'ZERO', 'ZERO', 'CURRENCY', 'CURRENCY', 'GONE'])
    // The ceiling of 120 € is 96 £ with the rate of the day (0.8).
    expect([await no(uk, 9600), await no(uk, 9700)]).toEqual([undefined, undefined])
    expect((await checkPrices([{ listingId: uk, priceCents: 9700 }]))[0]).toMatchObject({ ok: true, limitsAsk: true, useCents: 9600, ask: '£97.00 is over your ceiling of €120.00, that is £96.00 today. Write it all the same?' })
  }))
})

describe('🔴 the floor a person typed is a wall, and no yes to a loss', () => {
  it('a floor under the costs: at a loss it asks once, over the costs it goes, under the floor it never goes', () => scoped(async () => {
    await product('pc-under', { minPrice: 30, costPrice: 60 })
    const id = await listing('pc-under', 'IT')
    const ask = (priceCents: number, yes?: ['LOW']) => savePrices([{ listingId: id, priceCents }], { ...who, ...(yes ? { yes } : {}) })
    expect(await ask(7000)).toMatchObject({ saved: 0, question: { kind: 'LOW', words: expect.stringMatching(/^You lose €\d+\.\d\d for each piece\. Send it\?$/) } })
    expect(await waiting(id)).toEqual([])
    expect(await ask(2900, ['LOW'])).toMatchObject({ saved: 0, refused: [{ no: 'FLOOR', useCents: 3000 }] })
    expect(await ask(7000, ['LOW'])).toMatchObject({ saved: 1 })
  }))
  it('the smallest margin of the product is a wall too: the higher of the two counts', () => scoped(async () => {
    await product('pc-both', { minPrice: 30, minMargin: 40, costPrice: 40 })
    const [line] = await checkPrices([{ listingId: await listing('pc-both', 'IT'), priceCents: 8000 }])
    expect(line).toMatchObject({ ok: false, no: 'FLOOR', words: expect.stringContaining('This product must leave 40 %') })
    expect(line.floorCents!).toBeGreaterThan(8000)
  }))
  it('a floor in euro asks once in pounds, with the rate of the day; without a rate it asks too', () => scoped(async () => {
    await product('pc-pounds', { minPrice: 50, costPrice: 5 })
    const uk = await listing('pc-pounds', 'UK', own(90))
    const words = '£39.00 is under your floor of €50.00, that is £40.00 today. Write it all the same?'
    expect((await checkPrices([{ listingId: uk, priceCents: 3900 }]))[0]).toMatchObject({ ok: true, limitsAsk: true, floorCents: 4000, useCents: 4000, ask: words, plain: words })
    expect(await savePrices([{ listingId: uk, priceCents: 3900 }], who)).toMatchObject({ saved: 0, question: { kind: 'LOW', words } })
    expect(await waiting(uk)).toEqual([])
    // One yes is enough: the door does not ask a second time. Undo puts 90 back, and back again under the floor without a question.
    const saved = await savePrices([{ listingId: uk, priceCents: 3900 }], { ...who, yes: ['LOW'] })
    expect([saved.saved, await now(uk)]).toEqual([1, { price: 39, follow: false }])
    const later = await savePrices([{ listingId: uk, priceCents: 9000 }], who)
    expect(await undoPrices(later.changeId!, 'user-1')).toMatchObject({ back: 1, left: [] })
    expect(await now(uk)).toEqual({ price: 39, follow: false })
    expect((await checkPrices([{ listingId: uk, priceCents: 4100 }]))[0]).toMatchObject({ ok: true })
    await prisma.marketplace.create({ data: { channel: 'AMAZON', code: 'SE', name: 'SE', currency: 'SEK', vatRate: 25, region: 'EU', language: 'en', languages: ['en'] } })
    const se = await listing('pc-pounds', 'SE', own(900))
    expect(await savePrices([{ listingId: se, priceCents: 50000 }], who)).toMatchObject({ saved: 0, question: { kind: 'LOW', words: 'Nexus knows no rate for SEK today, so it cannot look at the floor of this product, €50.00. Send 500.00 SEK?' } })
  }))
})

describe('a typed floor in other money, beside the other reasons', () => {
  it('the smallest margin of the product stays a wall under it; what is lost stands first, and is left out of `plain`', () => scoped(async () => {
    await product('pc-p-margin', { minPrice: 80, minMargin: 20, costPrice: 30 })
    const uk = await listing('pc-p-margin', 'UK', own(90))
    const at = async (priceCents: number) => (await checkPrices([{ listingId: uk, priceCents }]))[0]
    const wall = await at(3000)
    expect(wall).toMatchObject({ ok: false, no: 'FLOOR', words: expect.stringContaining('This product must leave 20 %') })
    // The wall itself, and everything up to the typed floor (80 € is £64.00), is asked.
    expect(await at(wall.useCents!)).toMatchObject({ ok: true, limitsAsk: true, useCents: 6400 })
    expect((await at(6400)).ask).toBeUndefined()
    await product('pc-p-loss', { minPrice: 80, costPrice: 60 })
    const loss = (await checkPrices([{ listingId: await listing('pc-p-loss', 'UK', own(90)), priceCents: 5000 }]))[0]
    expect(loss.ask).toMatch(/^You lose £\d+\.\d\d for each piece\. £50\.00 is under your floor of €80\.00, that is £64\.00 today\. Write it all the same\?$/)
    expect(loss.plain).toBe('£50.00 is under your floor of €80.00, that is £64.00 today. Write it all the same?')
  }))
  it('many prices: one question that names both reasons, also for a person who may not see money', () => {
    const line = (over: object) => ({ currency: 'GBP', ask: 'x', ...over }), limit = line({ limitsAsk: true, plain: 'p' })
    expect([askMany([limit, limit]), askMany([limit, line({}), line({})]), askMany([limit, line({})], false), askMany([line({}), line({})]), askMany([line({ noRate: true }), line({ noRate: true })])]).toEqual([
      '2 prices are under your floor or over your ceiling, worked out with the rate of today. Write them all the same?',
      '2 prices leave less than 15 %. 1 price is under your floor or over your ceiling, worked out with the rate of today. Write them all the same?',
      '1 price does not cover all costs and 15 %. 1 price is under your floor or over your ceiling, worked out with the rate of today. Write them all the same?',
      '2 prices leave less than 15 %. Send them?', 'Nexus knows no rate for GBP today, so it cannot look at the floor of 2 prices. Send them?'])
  })
})

describe('save and Undo', () => {
  it('🔴 one price of many cannot be written: the others are saved, written down, and Undo takes them back', () => scoped(async () => {
    const all: string[] = []
    for (const n of ['a', 'b', 'c']) { await product(`pc-broken-${n}`); all.push(await listing(`pc-broken-${n}`, 'IT')) }
    // The database says no to one of them.
    await state.db.db.exec(`CREATE FUNCTION no_b() RETURNS trigger AS $$ BEGIN IF NEW.id = '${all[1]}' THEN RAISE EXCEPTION 'broken'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql; CREATE TRIGGER no_b BEFORE UPDATE ON "ChannelListing" FOR EACH ROW EXECUTE FUNCTION no_b();`)
    try {
      const answer = await savePrices(all.map((listingId) => ({ listingId, priceCents: 9500 })), who)
      expect(answer).toMatchObject({ saved: 2, refused: [{ listingId: all[1], words: 'This price could not be saved. Try it again on its own.' }] })
      expect((await Promise.all(all.map(now))).map((l) => l.price)).toEqual([95, 100, 95])
      expect(await undoPrices(answer.changeId!, 'user-1')).toMatchObject({ back: 2, left: [] })
      expect(await Promise.all([all[0], all[2]].map(waiting))).toEqual([[100], [100]])
    } finally { await state.db.db.exec('DROP TRIGGER no_b ON "ChannelListing"; DROP FUNCTION no_b();') }
    // A number the database cannot hold is a no, not a fault.
    expect((await checkPrices([{ listingId: all[0], priceCents: 10_000_000_000 }]))[0]).toMatchObject({ ok: false, no: 'CEILING', words: 'The highest price Nexus can hold is €99999999.99.' })
  }))
  it('🔴 saves an own price, sends once, and Undo gives the master price back', () => scoped(async () => {
    await product('pc-s')
    const id = await listing('pc-s', 'IT')
    const saved = await savePrices([{ listingId: id, priceCents: 9500, seenCents: 10000 }], who)
    expect(saved).toMatchObject({ saved: 1, refused: [], held: [] })
    expect(await now(id)).toEqual({ price: 95, follow: false })
    expect(await waiting(id)).toEqual([95])
    expect(await undoPrices(saved.changeId!, 'user-1')).toMatchObject({ back: 1, left: [] })
    expect(await now(id)).toEqual({ price: 100, follow: true })
    expect(await waiting(id)).toEqual([100])
    expect(await undoPrices(saved.changeId!, 'user-1')).toMatchObject({ back: 0, already: true })
  }))
  it('🔴 a follower in pounds gets its own pounds back, and follows again', () => scoped(async () => {
    await product('pc-uk')
    const id = await listing('pc-uk', 'UK', { price: 88 })
    const saved = await savePrices([{ listingId: id, priceCents: 9100 }], who)
    expect(await now(id)).toEqual({ price: 91, follow: false })
    await undoPrices(saved.changeId!, 'user-1')
    expect(await now(id)).toEqual({ price: 88, follow: true })
  }))
  it('🔴 Undo leaves a price that somebody changed afterwards, and names it', () => scoped(async () => {
    await product('pc-later')
    const [a, b] = [await listing('pc-later', 'IT'), await listing('pc-later', 'DE')]
    const saved = await savePrices([{ listingId: a, priceCents: 9500 }, { listingId: b, priceCents: 9600 }], who)
    await savePrices([{ listingId: b, priceCents: 9900 }], { by: 'user-2' })
    expect(await undoPrices(saved.changeId!, 'user-1')).toMatchObject({ back: 1, left: [{ listingId: b, words: 'It is €99.00 now: somebody changed it after you.' }] })
    expect([await now(a), await now(b)]).toEqual([{ price: 100, follow: true }, { price: 99, follow: false }])
  }))
  it('🔴 "Match Amazon" gets the price back that it held, and follows again: the new one never leaves', () => scoped(async () => {
    await product('pc-match')
    const id = await listing('pc-match', 'IT', { price: 88, pricingRule: 'MATCH_AMAZON' })
    const saved = await savePrices([{ listingId: id, priceCents: 9100 }], who)
    expect(await undoPrices(saved.changeId!, 'user-1')).toMatchObject({ back: 1, left: [] })
    expect(await now(id)).toEqual({ price: 88, follow: true })
    expect(await waiting(id)).toEqual([88])
  }))
  it('🔴 a sale that began since stands in the way of an old price under it, and is named', () => scoped(async () => {
    await product('pc-sale-since')
    const id = await listing('pc-sale-since', 'IT', own(90))
    const saved = await savePrices([{ listingId: id, priceCents: 12000 }], who)
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
    await prisma.channelListing.update({ where: { id }, data: { salePrice: 95 } })
    await prisma.$executeRaw`UPDATE "ChannelListing" SET "salePriceStart" = ${day(-2)}::date, "salePriceEnd" = ${day(5)}::date WHERE id = ${id}`
    expect(await undoPrices(saved.changeId!, 'user-1')).toMatchObject({ back: 0, left: [{ listingId: id, words: 'A sale at €95.00 runs here. The normal price must stay above it.' }] })
    expect((await now(id)).price).toBe(120)
  }))
  it('🔴 a listing without a price before is not given the master price by an Undo', () => scoped(async () => {
    await product('pc-empty')
    const id = await listing('pc-empty', 'IT', { price: null, followMasterPrice: false })
    const saved = await savePrices([{ listingId: id, priceCents: 9100 }], who)
    expect(await undoPrices(saved.changeId!, 'user-1')).toMatchObject({ back: 0, left: [{ words: 'It had no price before this change.' }] })
    expect(await now(id)).toEqual({ price: 91, follow: false })
  }))
  it('a change in parts is one change: one Undo takes all of it back', () => scoped(async () => {
    const ids: string[] = []
    for (const n of [1, 2, 3]) { await product(`pc-part${n}`); ids.push(await listing(`pc-part${n}`, 'IT')) }
    for (const part of [ids.slice(0, 2), ids.slice(2)]) await savePrices(part.map((listingId) => ({ listingId, priceCents: 9700 })), { ...who, changeId: 'job-1' })
    expect(await undoPrices('job-1', 'user-1', new Date(), [ids[0]])).toMatchObject({ back: 1, left: [] })
    expect(await undoPrices('job-1', 'user-1')).toMatchObject({ back: 2, left: [] })
    expect(await Promise.all(ids.map(now))).toEqual(ids.map(() => ({ price: 100, follow: true })))
  }))
  it('🔴 somebody was faster: nothing is written over', () => scoped(async () => {
    await product('pc-race')
    const id = await listing('pc-race', 'IT', own(97))
    expect(await savePrices([{ listingId: id, priceCents: 9500, seenCents: 10000 }], who)).toMatchObject({ saved: 0, refused: [{ no: 'CHANGED', words: 'Somebody changed it to €97.00 a moment ago.' }] })
    expect((await now(id)).price).toBe(97)
  }))
  it('🔴 many at once: the good ones go, the others are named; more than 50 is asked first', () => scoped(async () => {
    const ids: string[] = []
    for (let i = 0; i < 51; i++) { await product(`pc-m${i}`, i === 0 ? { minPrice: 99 } : {}); ids.push(await listing(`pc-m${i}`, 'IT')) }
    const few = await savePrices(ids.slice(0, 3).map((listingId) => ({ listingId, priceCents: 9700 })), who)
    expect(few).toMatchObject({ saved: 2, refused: [{ listingId: ids[0], no: 'FLOOR' }] })
    const all = ids.slice(1).map((listingId) => ({ listingId, priceCents: 9800 }))
    all.push({ listingId: await listing('pc-m1', 'DE'), priceCents: 9800 })
    expect(await savePrices(all, who)).toMatchObject({ saved: 0, question: { kind: 'MANY', words: 'This changes 51 prices.' } })
    expect((await now(ids[5])).price).toBe(100)
    expect((await savePrices(all, { ...who, yes: ['MANY'] })).saved).toBe(51)
  }), 60_000)
  it('🔴 a lost comma is asked about before it goes to a buyer', () => scoped(async () => {
    await product('pc-comma')
    const id = await listing('pc-comma', 'IT')
    expect(await savePrices([{ listingId: id, priceCents: 959000 }], who)).toMatchObject({ saved: 0, question: { kind: 'COMMA', words: expect.stringContaining('€100.00 → €9590.00') } })
    expect(await waiting(id)).toEqual([])
  }))
  it('🔴 under the floor Nexus works out by itself: asked once, and with the yes it goes; the change log keeps the yes', () => scoped(async () => {
    await product('pc-old', { costPrice: 60 })
    const id = await listing('pc-old', 'IT')
    const first = await savePrices([{ listingId: id, priceCents: 9000 }], who)
    expect(first).toMatchObject({ saved: 0, question: { kind: 'LOW', words: expect.stringMatching(/^You (keep €\d+\.\d\d \(\d+(\.\d)? %\)\. Under 15 %|lose €\d+\.\d\d for each piece)\. Send it\?$/) } })
    expect(await waiting(id)).toEqual([])
    const loss = await savePrices([{ listingId: id, priceCents: 7000 }], who)
    expect(loss.question!.words).toMatch(/^You lose €\d+\.\d\d for each piece\. Send it\?$/)
    const yes = await savePrices([{ listingId: id, priceCents: 7000 }], { ...who, yes: ['LOW'] })
    expect(yes).toMatchObject({ saved: 1, refused: [] })
    expect(await waiting(id)).toEqual([70])
    const log = await prisma.auditLog.findFirstOrThrow({ where: { entityId: yes.changeId! } })
    expect(log.metadata).toMatchObject({ saidYesTo: ['LOW'], under: [{ sku: 'PC-OLD', words: loss.question!.words }] })
  }))
  it('🔴 among many, such prices are left out and named; the others go', () => scoped(async () => {
    await product('pc-mix', { costPrice: 60 })
    await product('pc-mix2')
    const [low, good] = [await listing('pc-mix', 'IT'), await listing('pc-mix2', 'IT')]
    const answer = await savePrices([{ listingId: low, priceCents: 7000 }, { listingId: good, priceCents: 9500 }], who)
    expect(answer).toMatchObject({ saved: 1, low: [{ listingId: low, ask: expect.stringContaining('You lose') }] })
    expect((await now(low)).price).toBe(100)
  }))
  it('the same price again changes nothing: a follower stays a follower', () => scoped(async () => {
    await product('pc-same')
    const id = await listing('pc-same', 'IT')
    expect(await savePrices([{ listingId: id, priceCents: 10000 }], who)).toMatchObject({ saved: 0, same: 1, changeId: null })
    expect(await now(id)).toEqual({ price: 100, follow: true })
  }))
  it('a paused listing keeps the price in Nexus and says so; send again is refused with the reason', () => scoped(async () => {
    await product('pc-pause')
    const id = await listing('pc-pause', 'IT', { syncPaused: true })
    expect(await savePrices([{ listingId: id, priceCents: 9500 }], who)).toMatchObject({ saved: 1, held: [{ listingId: id, words: expect.stringContaining('paused') }] })
    expect(await sendAgain([id], 'user-1')).toMatchObject({ sent: 0, refused: [{ listingId: id, words: expect.stringContaining('paused') }] })
  }))
})
