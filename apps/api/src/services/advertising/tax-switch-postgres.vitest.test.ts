/**
 * The switches of tax-switch.service.ts on a PostgreSQL with several connections and the row policies of production:
 *
 *   race       many people press in the same moment: one press, one line in the log, no error, also when nothing was ever saved there
 *   business   a second business has its own switch: its press works, and the switch of the first one stays
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('./ads-cache.js', async (original) => ({ ...await original<object>(), flushAdsCache: async () => undefined }))
import { pressTaxSwitch, readTaxSwitch, taxLook } from './tax-switch.service.js'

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
})
