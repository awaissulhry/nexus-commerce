/**
 * The switches of tax-switch.service.ts on a PostgreSQL with several connections and the row policies of production:
 *
 *   race       many people press in the same moment: one press, one line in the log, no error, also when nothing was ever saved there
 *   writers    the nightly run read the switch before the press and writes its limits after it: at the end the limits of the press stand;
 *              two runs that both see a listing for the first time: one makes its row, the other one writes into it
 *   rate       a tax rate changes and several runs take it over at once: one line in the log, and all limits count with the new one
 *   business   a second business has its own switch: its press works, and the switch of the first one stays
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
const hold = vi.hoisted(() => ({ at: null as { reached: () => void; go: Promise<void> } | null }))
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return {
    default: new Proxy({}, {
      get: (_t, property) => {
        const real = Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property)
        // The first read behind the switch waits here, when a test asks for it.
        return property === 'ebayAdsDailyPerformance' && hold.at ? { groupBy: async () => { const at = hold.at!; hold.at = null; at.reached(); await at.go; return [] } } : real
      },
    }),
  }
})
vi.mock('./ads-cache.js', async (original) => ({ ...await original<object>(), flushAdsCache: async () => undefined }))
import prisma from '../../db.js'
import { rebuildEbayListingEconomics } from '../ads-core/ebay-margin.js'
import { followTaxRates, pressTaxSwitch, readTaxSwitch, taxLook } from './tax-switch.service.js'

const FIRST = LEGACY_WORKSPACE_ID, SECOND = 'business_two'
const inside = <T>(workspaceId: string, work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const lines = async (workspaceId: string, shop: string) => Number((await database.pool.query(`SELECT count(*) AS n FROM "AdvertisingActionLog" WHERE "workspaceId" = $1 AND "actionType" = 'set_tax_out' AND "entityId" = $2`, [workspaceId, shop])).rows[0].n)

describe.skipIf(!concurrentDatabaseUrl())('the switches on real PostgreSQL', () => {
  beforeAll(async () => {
    database = await concurrentDatabase({ maxConnections: 12 })
    await database.pool.query(`INSERT INTO "Workspace" (id, name, status, "isLegacy", "createdByUserId", "creationKey", "updatedAt") VALUES ($1, 'Second business', 'active', false, 'test', 'second', CURRENT_TIMESTAMP)`, [SECOND])
  }, 100_000)
  afterAll(async () => { await database?.close() }, 60_000)

  it.each(['AMAZON', 'EBAY'] as const)('%s: pressed by five at once, where nothing was saved before: one press, one line', async (shop) => {
    await inside(FIRST, async () => {
      const { seen } = await taxLook(shop, 'on')
      const on = await Promise.all([1, 2, 3, 4, 5].map((n) => pressTaxSwitch(shop, { on: true, seen }, `user:${n}`)))
      expect(on.filter((r) => r.ok && r.changed)).toHaveLength(1)
      expect(await lines(FIRST, shop)).toBe(1)
      const back = await taxLook(shop, 'off'), off = await Promise.all([1, 2, 3].map((n) => pressTaxSwitch(shop, { on: false, seen: back.seen, understood: true }, `user:${n}`)))
      expect(off.filter((r) => r.ok && r.changed)).toHaveLength(1)
      expect(await lines(FIRST, shop)).toBe(2)
    })
  })

  it.each(['AMAZON', 'EBAY'] as const)('%s: a second business has a switch of its own', async (shop) => {
    const press = (business: string, on: boolean) => inside(business, async () => pressTaxSwitch(shop, { on, seen: (await taxLook(shop, on ? 'on' : 'off')).seen, understood: true }, 'user:1'))
    const isOn = (business: string) => inside(business, async () => (await readTaxSwitch(shop)).on)
    const before = await lines(FIRST, shop)
    expect(await press(SECOND, true)).toMatchObject({ ok: true, changed: true, switch: { on: true } })
    expect([await isOn(FIRST), await isOn(SECOND)]).toEqual([false, true])
    expect([await lines(FIRST, shop), await lines(SECOND, shop)]).toEqual([before, 1])
    expect(await press(FIRST, true)).toMatchObject({ changed: true })
    expect(await press(SECOND, false)).toMatchObject({ changed: true, switch: { on: false } })
    expect([await isOn(FIRST), await isOn(SECOND)]).toEqual([true, false])
  })

  it('🔴 the nightly run that started before the press does not leave its old limits behind it; the same for "off"', async () => {
    await inside(FIRST, async () => {
      await prisma.marketplace.create({ data: { channel: 'EBAY', code: 'IT', name: 'eBay IT', region: 'EU', currency: 'EUR', language: 'it', marketplaceId: 'EBAY_IT', vatRate: '22.00', taxInclusive: true } as never })
      const { id } = await prisma.product.create({ data: { sku: 'TEST-LAMP', name: 'lamp', basePrice: 122, costPrice: '40.00' } as never, select: { id: true } })
      await prisma.ebayListingIndex.create({ data: { marketplace: 'IT', itemId: 'lamp', title: 'lamp', price: '122.00', currency: 'EUR', quantity: 5, productIds: [id] } as never })
      const account = await prisma.channelConnection.create({ data: { channelType: 'EBAY', isActive: true, isPrimary: true, accountLabel: 'Test', externalAccountId: 'TEST' } as never, select: { id: true } })
      await prisma.ebayCampaign.create({ data: { channelConnectionId: account.id, marketplace: 'EBAY_IT', externalCampaignId: 'E1', name: 'c', fundingStrategy: 'STANDARD', fundingModel: 'COST_PER_SALE', status: 'RUNNING', startDate: new Date() } as never })
      const limit = async () => Number((await prisma.ebayListingEconomics.findFirstOrThrow({ where: { itemId: 'lamp' } })).breakEvenAdRatePct), press = async (on: boolean) => pressTaxSwitch('EBAY', { on, seen: (await taxLook('EBAY', on ? 'on' : 'off')).seen, understood: true }, 'user:1')
      if ((await readTaxSwitch('EBAY')).on) await press(false)
      // The first look at a listing: another run has made its row and is not done yet. This one waits for it, then writes into it.
      await prisma.ebayListingEconomics.deleteMany({}); const other = await database.pool.connect()
      try {
        await other.query('BEGIN')
        await other.query(`INSERT INTO "EbayListingEconomics" (id, "workspaceId", marketplace, "itemId", "breakEvenAdRatePct") VALUES ('other', $1, 'IT', 'lamp', 1)`, [FIRST])
        const mine = rebuildEbayListingEconomics(), ended = mine.then(() => 'done', (e: Error) => e.message)
        await vi.waitFor(async () => expect((await database.pool.query(`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%EbayListingEconomics%'`)).rowCount).toBe(1), { timeout: 20_000 })
        await other.query('COMMIT'); expect(await ended).toBe('done')
      } finally { other.release() }
      expect(await limit()).toBe(55.43); expect(await prisma.ebayListingEconomics.count({ where: { itemId: 'lamp' } })).toBe(1)
      await rebuildEbayListingEconomics(); expect(await limit()).toBe(55.43)
      for (const [on, then] of [[true, 37.39], [false, 55.43]] as const) {
        let release = () => {}; const reached = new Promise<void>((r) => { hold.at = { reached: r, go: new Promise<void>((go) => { release = go }) } })
        const nightly = rebuildEbayListingEconomics(); await reached
        expect(await press(on)).toMatchObject({ ok: true, changed: true }); expect(await limit()).toBe(then)
        release(); await nightly; expect(await limit()).toBe(then)
      }
      // A person sets another tax rate for the country, and three runs see it in the same moment.
      expect(await press(true)).toMatchObject({ changed: true }); await prisma.vatRate.create({ data: { country: 'IT', area: '', ratePercent: 25, fromDay: new Date('2026-01-01'), setBy: 'ann' } as never })
      expect((await Promise.all([followTaxRates(), followTaxRates(), rebuildEbayListingEconomics().then(() => 0)])).reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(1)
      expect(await limit()).toBe(35.43); expect(await prisma.advertisingActionLog.count({ where: { actionType: 'tax_rate_moved' } })).toBe(1)
    })
  }, 60_000)
})
