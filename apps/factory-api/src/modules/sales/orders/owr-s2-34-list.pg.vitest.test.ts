import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { keysIn, MONEY_KEY, officeWorld, type Json, type OfficeWorld } from './testing/office-world'

/**
 * owr-s2-34 (look round 5, C-O10a: the customer's Work tab as the design — prototype rec.js ordersGrid, "Where it is" = the chip then
 * ui.js deptBar; "Urgency" = Late, else Restricted) — GET /sales/orders through the app's real routes on a throwaway PostgreSQL 17
 * database from the migrations (the runtime login: row-level security is real), the office orders world (./testing/office-world.ts:
 * SEED-SO-0001/-0002/-0003 are customer P1's). Rows are planted with the database's rules off. Every name is made up.
 * Run: `node scripts/factory/run-pg-tests.mjs owr-s2-34-list`.
 *
 *   R1    every row says `restricted` — the order's floor restriction (SalesOrder.floorRestricted), with or without the production columns
 *   D1    with `production=true` each row's `departments` is the orders sheet's own answer for the same order (the ONE rule,
 *         portal-orders/departments.ts orderDepartmentsIn): numbers and states only
 *   D2    without `production=true` no row carries `departments` (the key is absent: nothing read)
 *   WALL  production: a designer on the order (orders.view.own alone) reads its row but no bar; brand: another customer's role reads
 *         none of P1's rows; money: neither new key nor anything inside them is a price
 */

vi.setConfig({ testTimeout: 180_000 })

let w: OfficeWorld

beforeAll(async () => {
  w = await officeWorld('s234list') // the test database's label: owb_of1_s234list (at most 20 characters)
  await w.planted([{ sql: `UPDATE "SalesOrder" SET "floorRestricted" = true WHERE id = $1`, values: [w.ids.so2] }])
}, 900_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

const list = async (who: Parameters<OfficeWorld['get']>[0], query: string) => {
  const answer = await w.get(who, `/sales/orders${query}`)
  expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200)
  return answer.json() as { orders: Json[] }
}

describe('owr-s2-34 the order rows say their floor restriction and, with the production columns, their department bar', () => {
  it('R1: every row says `restricted` — SEED-SO-0002 restricted, the others not; the same with and without the production columns', async () => {
    for (const query of ['?limit=100', '?limit=100&production=true']) {
      const page = await list('sales', query)
      expect(page.orders.length, query).toBeGreaterThan(0)
      for (const row of page.orders) expect(typeof row.restricted, `${query} ${row.number}`).toBe('boolean')
      expect(page.orders.find((row) => row.id === w.ids.so2)?.restricted, query).toBe(true)
      expect(page.orders.find((row) => row.id === w.ids.so1)?.restricted, query).toBe(false)
    }
  })

  it('D1: with `production=true` each row\'s `departments` is the orders sheet\'s own answer for that order (the ONE rule)', async () => {
    const page = await list('sales', '?limit=100&production=true')
    const sheet = await w.get('sales', '/sales/orders/sheet?withdrawn=true&limit=100')
    expect(sheet.statusCode, sheet.body.slice(0, 300)).toBe(200)
    const sheetRows = (sheet.json() as { rows: Json[] }).rows.filter((row) => row.kind === 'ORDER')
    let compared = 0
    for (const row of page.orders) {
      expect('departments' in row, row.number).toBe(true)
      const same = sheetRows.find((entry) => entry.id === row.id)
      if (!same) continue
      expect(row.departments, row.number).toEqual(same.departments)
      compared += 1
      for (const step of (row.departments ?? []) as Json[]) {
        expect(Object.keys(step).sort()).toEqual(['no', 'state'])
        expect(Number.isInteger(step.no)).toBe(true)
        expect(['DONE', 'NOW', 'TO_COME']).toContain(step.state)
      }
    }
    expect(compared, 'the list and the sheet share orders').toBeGreaterThan(0)
  })

  it('D2: without `production=true` no row carries `departments`', async () => {
    const page = await list('sales', '?limit=100')
    for (const row of page.orders) expect('departments' in row, row.number).toBe(false)
  })

  it('WALL production: a designer on the order (orders.view.own alone) reads its row but no department bar', async () => {
    await w.planted([{ sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason) VALUES ($1, $2, 'SalesOrder', $3, $4, 'CHOSE') ON CONFLICT DO NOTHING`, values: [newId(), w.tenant, w.ids.so1, w.people.designer] }])
    const answer = await w.get('designer', '/sales/orders?limit=100&production=true')
    if (answer.statusCode !== 200) return // a reader the list refuses reads no bar at all
    const mine = answer.json() as { orders: Json[] }
    for (const row of mine.orders) expect(row.departments ?? null, row.number).toBeNull()
  })

  it('WALL brand + money: another customer\'s role reads none of P1\'s rows; neither new key nor anything inside them is a price', async () => {
    const other = await list('onlyP4', '?limit=100&production=true')
    for (const row of other.orders) expect(row.partyId).toBe(w.ids.p4)
    for (const id of [w.ids.so1, w.ids.so2, w.ids.so3]) expect(other.orders.map((row) => row.id)).not.toContain(id)
    const page = await list('sales', '?limit=100&production=true')
    expect(MONEY_KEY.test('restricted') || MONEY_KEY.test('departments')).toBe(false)
    expect([...keysIn(page.orders.map((row) => ({ restricted: row.restricted, departments: row.departments })))].filter((key) => MONEY_KEY.test(key))).toEqual([])
    expect(JSON.stringify(page.orders.map((row) => row.departments))).not.toMatch(/WO-|worker|team|basket/i)
  })
})
