import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { officeWorld, type Json, type OfficeWorld } from './testing/office-world'

/**
 * owr-s2-37b step 1 (look round 6, C-name; prototype sheet.js:79 `custOf(o).name` + `custOf(o).code`, sheet.js:277 the W-14a order
 * block): GET /sales/orders/sheet says each row's customer by its SHORT name too — `party.tradeName` (additive; null when the customer
 * has none, the web then writes `party.name`, the legal name). Run with
 * `node scripts/factory/run-pg-tests.mjs modules/sales/orders/owr-s2-37b-sheet-name`.
 *
 *   SN-1  every row of P1 (an ORDER and a REQUEST) reads party { id, code, name, tradeName }: the trade name as the record holds it,
 *         null when it has none; `name` stays the legal name
 *   SN-2  the brand wall stays the row's: a role limited to P4 reads none of P1's rows and never P1's trade name; a row of its own
 *         carries P4's own name
 */

vi.setConfig({ testTimeout: 180_000 })

let w: OfficeWorld

beforeAll(async () => {
  w = await officeWorld('owr_s237b') // the database label owb_of1_owr_s237b: 17 characters (at most 20)
}, 900_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

const sheet = async (who: Parameters<OfficeWorld['get']>[0], query = '') => {
  const answer = await w.get(who, `/sales/orders/sheet${query}`)
  expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200)
  return { body: answer.body, rows: (answer.json() as { rows: Json[] }).rows }
}

describe('SN-1 the sheet names the customer by its short name too', () => {
  it('party.tradeName is the customer\'s trade name on its ORDER and REQUEST rows; null when it has none; name stays the legal name', async () => {
    const legal = (await w.admin<{ legalName: string; code: string }>('SELECT "legalName", code FROM "Party" WHERE id = $1', [w.ids.p1]))[0]!
    await w.planted([{ sql: `UPDATE "Party" SET "tradeName" = 'Made-up Racing' WHERE id = $1`, values: [w.ids.p1] }])
    const named = await sheet('sales', '?limit=100')
    const order = named.rows.find((row) => row.id === w.ids.so1)!
    const request = named.rows.find((row) => row.id === w.ids.rq1)!
    expect(order.kind).toBe('ORDER')
    expect(request.kind).toBe('REQUEST')
    for (const row of [order, request]) expect(row.party).toEqual({ id: w.ids.p1, code: legal.code, name: legal.legalName, tradeName: 'Made-up Racing' })
    for (const row of named.rows.filter((entry) => (entry.party as { id: string }).id === w.ids.p1)) expect((row.party as { tradeName: string | null }).tradeName).toBe('Made-up Racing')

    await w.planted([{ sql: `UPDATE "Party" SET "tradeName" = NULL WHERE id = $1`, values: [w.ids.p1] }])
    const plain = await sheet('sales', '?limit=100')
    expect(plain.rows.find((row) => row.id === w.ids.so1)!.party).toEqual({ id: w.ids.p1, code: legal.code, name: legal.legalName, tradeName: null })
    expect(plain.rows.find((row) => row.id === w.ids.rq1)!.party).toEqual({ id: w.ids.p1, code: legal.code, name: legal.legalName, tradeName: null })
  })
})

describe('SN-2 the brand wall', () => {
  it('a role limited to P4 reads none of P1\'s rows and never P1\'s trade name; its own rows say P4\'s own', async () => {
    await w.planted([
      { sql: `UPDATE "Party" SET "tradeName" = 'Made-up Racing' WHERE id = $1`, values: [w.ids.p1] },
      { sql: `UPDATE "Party" SET "tradeName" = 'Made-up Riders' WHERE id = $1`, values: [w.ids.p4] },
    ])
    for (const life of ['all', 'drafts', 'incoming', 'withdrawn']) {
      const page = await sheet('onlyP4', `?life=${life}&limit=100`)
      expect(page.body, life).not.toContain('Made-up Racing')
      for (const row of page.rows) expect(row.party, `${life} ${row.kind} ${row.id}`).toMatchObject({ id: w.ids.p4, tradeName: 'Made-up Riders' })
    }
    // a search by P1's trade name finds nothing for the P4 role (the sheet's search reads trade names: partyNamed)
    const searched = await sheet('onlyP4', `?q=${encodeURIComponent('Made-up Racing')}&limit=100`)
    expect(searched.rows).toEqual([])
  })
})
