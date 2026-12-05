import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { officeWorld, type Json, type OfficeWorld } from './testing/office-world'

/**
 * owr-a-f15b (F15 W10; prototype rec.js:61 `lineLabel` "Race suit 1", sheet.js:97): the office order read's lines and the office sheet's
 * piece lines say the line's style KIND too — `style.productType` / `product.productType` (additive; the same Style row as the code and
 * the name, so no new reach). Run with `node scripts/factory/run-pg-tests.mjs modules/sales/orders/owr-a-f15b-product-type`.
 *
 *   PT-1  GET /sales/orders/:id as Sales (the Sales template's order rights, no price grain): every line's style { code, name,
 *         productType } — the Style row's own kind, read at every read (a changed kind is said at once)
 *   PT-2  GET /sales/orders/sheet as Sales: the piece lines of an ORDER row and of a REQUEST row carry product.productType, the Style
 *         row's own; a request line in words (no style) stays product null
 *   PT-3  the wall stays: another customer's role reads nothing of the order and none of P1's rows, so none of their kinds
 */

vi.setConfig({ testTimeout: 180_000 })

let w: OfficeWorld

beforeAll(async () => {
  w = await officeWorld('owr_af15b') // the database label owb_of1_owr_af15b: 17 characters (at most 20)
}, 900_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

const kinds = async (): Promise<Map<string, string>> => new Map((await w.admin<{ id: string; productType: string }>('SELECT id, "productType"::text AS "productType" FROM "Style" WHERE "tenantId" = $1', [w.tenant])).map((row) => [row.id, row.productType]))

const sheet = async (who: Parameters<OfficeWorld['get']>[0], query: string) => {
  const answer = await w.get(who, `/sales/orders/sheet${query}`)
  expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200)
  return (answer.json() as { rows: Json[] }).rows
}

describe('PT-1 the order read says each line\'s kind', () => {
  it('every line\'s style carries the Style row\'s productType, for a Sales reader; a changed kind is read at once', async () => {
    const answer = await w.get('sales', `/sales/orders/${w.ids.so1}`)
    expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200)
    const lines = answer.json().order.lines as Json[]
    expect(lines.length).toBeGreaterThan(0)
    const of = await kinds()
    for (const line of lines) {
      expect(line.style, `line ${line.seq}`).toEqual({ code: expect.any(String), name: expect.any(String), productType: of.get(line.styleId) })
      expect(['JACKET', 'TROUSERS', 'SUIT', 'GLOVES', 'VEST', 'OTHER']).toContain(line.style.productType)
    }
    const first = lines[0]!
    const was = of.get(first.styleId)!
    const now = was === 'SUIT' ? 'GLOVES' : 'SUIT'
    await w.planted([{ sql: `UPDATE "Style" SET "productType" = $2::"ProductType" WHERE id = $1`, values: [first.styleId, now] }])
    try {
      const again = await w.get('sales', `/sales/orders/${w.ids.so1}`)
      expect(again.statusCode).toBe(200)
      expect((again.json().order.lines as Json[]).find((line) => line.id === first.id)!.style.productType).toBe(now)
    } finally {
      await w.planted([{ sql: `UPDATE "Style" SET "productType" = $2::"ProductType" WHERE id = $1`, values: [first.styleId, was] }])
    }
  })
})

describe('PT-2 the sheet says each piece line\'s kind', () => {
  it('an ORDER row\'s and a REQUEST row\'s piece lines carry product.productType; a line in words stays product null', async () => {
    const of = await kinds()
    const rows = [...(await sheet('sales', '?limit=100')), ...(await sheet('sales', '?life=drafts&limit=100'))]
    const order = rows.find((row) => row.id === w.ids.so1)!
    expect(order.kind).toBe('ORDER')
    const lines = rows.flatMap((row) => (row.lines as Json[]).map((line) => ({ row: row.kind as string, line })))
    const named = lines.filter(({ line }) => line.product !== null)
    expect(named.some(({ row }) => row === 'ORDER')).toBe(true)
    expect(named.some(({ row }) => row === 'REQUEST')).toBe(true)
    for (const { row, line } of named) expect(line.product, `${row} ${line.id}`).toEqual({ styleId: line.product.styleId, code: expect.any(String), name: expect.any(String), productType: of.get(line.product.styleId) })
    // the office's own draft of P1: one row in words, no style (seed/portal-sales.ts OD t.4) — nothing to name a kind by
    const words = lines.filter(({ line }) => line.product === null)
    expect(words.length).toBeGreaterThan(0)
    for (const { line } of words) expect(line).not.toHaveProperty('product.productType')
  })
})

describe('PT-3 the wall', () => {
  it('a role limited to P4 reads nothing of P1\'s order and none of P1\'s sheet rows', async () => {
    const other = await w.get('onlyP4', `/sales/orders/${w.ids.so1}`)
    expect(other.statusCode).toBe(404)
    expect(other.body).not.toContain('productType')
    for (const query of ['?limit=100', '?life=drafts&limit=100']) for (const row of await sheet('onlyP4', query)) expect((row.party as { id: string }).id, `${query} ${row.id}`).toBe(w.ids.p4)
  })
})
