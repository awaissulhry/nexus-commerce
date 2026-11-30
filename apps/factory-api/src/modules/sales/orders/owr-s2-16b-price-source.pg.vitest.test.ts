import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { officeWorld, type Json, type OfficeWorld } from './testing/office-world'

/**
 * owr-s2-16b (web B's ask, shared-asks 2026-11-30 12:20; prototype rec.js:68 / :378): GET /sales/orders/:orderId names where each line's
 * unit price came from — `lines[].priceSource` AGREED · HAND, null for the list price — beside the line's material (owr-s2-2), through the
 * app's real routes on a throwaway PostgreSQL 17 database from the migrations (the runtime login: row-level security is real), the office
 * orders world (SEED-SO-0001 is customer P1's). The line's price source is planted with the database's rules off. Every name is made up.
 * Tests WRITTEN, run at the end run (the Owner's rule): `node scripts/factory/run-pg-tests.mjs modules/sales/orders/owr-s2-16b-price-source`.
 *
 *   READ  a price holder (money.price) reads each line's priceSource: AGREED, HAND, or null (the list price)
 *   WALL  the money grain: Sales without the price right never reads the field (nor a unit price) — the serializer drops it; the
 *         designer, not on the order, reads nothing of it; a role limited to customer P4 never reads P1's order (404)
 */

vi.setConfig({ testTimeout: 120_000 })

let w: OfficeWorld
let lineIds: string[] = []

beforeAll(async () => {
  w = await officeWorld('s216bprice') // owr-s2-fx8: the database label owb_of1_<name> holds at most 20 characters ('owr-s2-16b-price-source' made 31)
  lineIds = (await w.admin<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 AND kind <> 'FEE' ORDER BY seq`, [w.ids.so1])).map((row) => row.id)
  // The first line at the customer's agreed price, the second (if the seed has one) typed by hand; the rest stay at the list price.
  // owr-s2-fx8: AGREED carries its agreed unit price, as pricing.ts writes the pair (the CHECK "SalesOrderLine_price_source_check").
  await w.planted([
    { sql: `UPDATE "SalesOrderLine" SET "priceSource" = 'AGREED', "agreedUnitPrice" = "unitPrice" WHERE id = $1`, values: [lineIds[0]] },
    ...(lineIds[1] ? [{ sql: `UPDATE "SalesOrderLine" SET "priceSource" = 'HAND' WHERE id = $1`, values: [lineIds[1]] }] : []),
  ])
}, 900_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

const linesOf = async (who: Parameters<OfficeWorld['get']>[0]) => {
  const answer = await w.get(who, `/sales/orders/${w.ids.so1}`)
  expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200)
  return answer.json().order.lines as Json[] // owr-s2-fx8: the read answers { order } (orders.ts getOrder)
}

describe('owr-s2-16b the line\'s price source on the office order read', () => {
  it('a price holder reads AGREED, HAND, or null (the list price) on each line', async () => {
    expect(lineIds.length).toBeGreaterThan(0)
    const lines = await linesOf('priced')
    const byId = new Map(lines.map((line) => [line.id as string, line]))
    expect(byId.get(lineIds[0]!)!.priceSource).toBe('AGREED')
    if (lineIds[1]) expect(byId.get(lineIds[1])!.priceSource).toBe('HAND')
    for (const id of lineIds.slice(2)) expect(byId.get(id)!.priceSource).toBeNull()
    // owr-s2-2's material still reaches every reader: an object with a name, or null (not decided yet).
    for (const line of lines) expect(line.material === null || typeof line.material.name === 'string').toBe(true)
  })

  it('WALL money grain: Sales without the price right never reads the price source (nor a unit price)', async () => {
    const lines = await linesOf('sales')
    expect(lines.length).toBeGreaterThan(0)
    for (const line of lines) {
      expect(line).not.toHaveProperty('priceSource')
      expect(line).not.toHaveProperty('unitPrice')
    }
    const raw = (await w.get('sales', `/sales/orders/${w.ids.so1}`)).body
    expect(raw).not.toContain('"priceSource"')
  })

  it('WALL brand: a role limited to customer P4 never reads P1\'s order; the designer not on it reads none of its lines', async () => {
    const other = await w.get('onlyP4', `/sales/orders/${w.ids.so1}`)
    expect(other.statusCode).toBe(404)
    expect(other.body).not.toContain('priceSource')
    const designer = await w.get('designer', `/sales/orders/${w.ids.so1}`)
    expect(designer.statusCode).toBe(403)
    expect(designer.body).not.toContain('priceSource')
  })
})
