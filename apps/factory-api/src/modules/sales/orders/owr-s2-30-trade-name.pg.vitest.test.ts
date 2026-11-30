import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { officeWorld, type OfficeWorld } from './testing/office-world'

/**
 * owr-s2-30 step 9 (BASE's final look B-4; prototype rec.js:80 `ref: custOf(o).name`): GET /sales/orders/:orderId says the customer's SHORT
 * name too — `party.tradeName` (additive; null when the customer has none, the band then says the legal name). Run with
 * `node scripts/factory/run-pg-tests.mjs modules/sales/orders/owr-s2-30-trade-name`.
 *
 *   TN-1  the order read: party { code, legalName, tradeName } — the trade name as the customer's record holds it, null when it has none
 *   TN-2  the wall stays: another customer's role still reads nothing of the order (404)
 */

vi.setConfig({ testTimeout: 180_000 })

let w: OfficeWorld

beforeAll(async () => {
  w = await officeWorld('owr_s230') // the database label owb_of1_owr_s230: 16 characters (at most 20)
}, 900_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

describe('TN-1 the order read names the customer by its short name too', () => {
  it('party.tradeName is the customer\'s trade name; null when it has none; the legal name stays', async () => {
    const legal = (await w.admin<{ legalName: string; code: string }>('SELECT "legalName", code FROM "Party" WHERE id = $1', [w.ids.p1]))[0]!
    await w.planted([{ sql: `UPDATE "Party" SET "tradeName" = 'Made-up Racing' WHERE id = $1`, values: [w.ids.p1] }])
    const named = await w.get('sales', `/sales/orders/${w.ids.so1}`)
    expect(named.statusCode, named.body.slice(0, 300)).toBe(200)
    expect(named.json().order.party).toEqual({ code: legal.code, legalName: legal.legalName, tradeName: 'Made-up Racing' })
    await w.planted([{ sql: `UPDATE "Party" SET "tradeName" = NULL WHERE id = $1`, values: [w.ids.p1] }])
    const plain = await w.get('sales', `/sales/orders/${w.ids.so1}`)
    expect(plain.statusCode).toBe(200)
    expect(plain.json().order.party).toEqual({ code: legal.code, legalName: legal.legalName, tradeName: null })
  })
})

describe('TN-2 the wall', () => {
  it('another customer\'s role reads nothing of the order, its customer\'s names among it', async () => {
    const other = await w.get('onlyP4', `/sales/orders/${w.ids.so1}`)
    expect(other.statusCode).toBe(404)
    expect(other.body).not.toContain('Made-up Racing')
  })
})
