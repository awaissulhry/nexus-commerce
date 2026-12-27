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

import { dayWords } from '../days-words.js'
import prisma from '../../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'
import { resetSaleWindowColumnCache } from '../../pim/sale-window.js'
import { writeChannelPrices } from '../../pim/channel-price-write.service.js'
import { lowestBefore, lowestIn } from './lowest-price.js'
import { savePrices } from './price-change.js'
import { whyThisPrice } from './price-why.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const d = (day: string) => new Date(`${day}T12:00:00Z`)
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)

describe('the lowest price of a time', () => {
  const [from, to] = [d('2026-11-24'), d('2026-12-24')]
  it('the price at its beginning counts, one from before it does not', () => {
    expect(lowestIn(from, to, 90, [{ at: d('2026-11-01'), cents: 120 }, { at: d('2026-12-05'), cents: 130 }], [])).toBe(120)
  })
  it('a sale in it counts, one that ended before it does not', () => {
    expect(lowestIn(from, to, 100, [], [{ cents: 80, from: d('2026-11-20'), to: d('2026-11-26') }])).toBe(80)
    expect(lowestIn(from, to, 100, [], [{ cents: 80, from: d('2026-11-10'), to: d('2026-11-20') }])).toBe(100)
  })
  it('nothing is known: not known', () => expect(lowestIn(from, to, null, [], [])).toBeNull())
})

describe('why this price', () => {
  let listingId = ''
  beforeAll(async () => {
    await state.db.db.exec('ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceStart" DATE; ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceEnd" DATE;')
    resetSaleWindowColumnCache()
    await scoped(async () => {
      await prisma.marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'Italy', currency: 'EUR', vatRate: 22, region: 'EU', language: 'it', languages: ['it'] } })
      const account = await prisma.channelConnection.create({ data: { channelType: 'AMAZON', accountLabel: 'a', isActive: true } })
      await prisma.product.create({ data: { id: 'wh', sku: 'WH', name: 'Jacket', basePrice: 100, costPrice: 30 } as never })
      listingId = (await prisma.channelListing.create({ data: { productId: 'wh', channel: 'AMAZON', marketplace: 'IT', region: 'IT', channelMarket: 'AMAZON_IT', channelConnectionId: account.id, listingStatus: 'ACTIVE', isPublished: true, externalListingId: 'W', price: 100, followMasterPrice: true } as never })).id
    })
  }, 180_000)
  afterAll(async () => { await state.db?.close() }, 60_000)

  it('the first that is set wins, from the top; what stands behind it is named', () => scoped(async () => {
    expect(await whyThisPrice(listingId, null)).toMatchObject({ sentence: 'Amazon Italy follows the master price: €100.00.', steps: [{ key: 'SALE', state: 'NOT_SET' }, { key: 'OWN', state: 'NOT_SET' }, { key: 'AUTO', state: 'NOT_SET' }, { key: 'MASTER', state: 'WINS', priceCents: 10000 }] })
    await savePrices([{ listingId, priceCents: 9500 }], { by: 'user-1' })
    const own = (await whyThisPrice(listingId, 'user-1'))!
    expect(own.steps.map((s) => `${s.key} ${s.state}`)).toEqual(['SALE NOT_SET', 'OWN WINS', 'AUTO NOT_SET', 'MASTER BEHIND'])
    expect(own.steps[1].words).toMatch(/^Set by you on /)
    expect(own.history.map((x) => x.priceCents)).toEqual([10000, 9500])
    const v = (await prisma.channelListing.findUniqueOrThrow({ where: { id: listingId } })).version
    await writeChannelPrices({ targets: [{ listingId, sale: { value: 80, start: day(-1), end: day(5) }, expectedVersion: v }], actor: 'user-1', source: 'MANUAL_OVERRIDE' })
    const sale = (await whyThisPrice(listingId, 'user-1'))!
    expect(sale.steps.map((s) => `${s.key} ${s.state}`)).toEqual(['SALE WINS', 'OWN BEHIND', 'AUTO NOT_SET', 'MASTER BEHIND'])
    expect(sale.sentence).toBe(`Amazon Italy sells it in a sale at €80.00 until ${dayWords(day(5))}. The normal price is €95.00.`)
    // The sale runs since a moment ago: it is the lowest price from now on, and for a sale that starts next week.
    expect(sale.lowest30Cents).toBe(8000)
    expect((await lowestBefore([{ listingId, productId: 'wh', channel: 'AMAZON', marketplace: 'IT', normalCents: 9500 }], day(20))).get(listingId)).toBe(8000)
  }))
  it('a price that is gone answers nothing', () => scoped(async () => { expect(await whyThisPrice('nothing', null)).toBeNull() }))
})
