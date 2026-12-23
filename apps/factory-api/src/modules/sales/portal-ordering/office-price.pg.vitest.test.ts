import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { officeWorld, type OfficeWorld } from '../orders/testing/office-world'

/**
 * The office's draft says the price that its Confirm takes, with the price list it stands in: also of a product this customer is not offered yet (still
 * drawn). Who reads no prices gets neither.
 */
vi.setConfig({ testTimeout: 120_000 })

let w: OfficeWorld
type Json = Record<string, any>
beforeAll(async () => {
  w = await officeWorld('officeprice')
}, 900_000)
afterAll(async () => {
  await w?.close()
}, 60_000)

const linesOf = async (who: 'priced' | 'sales'): Promise<Json[]> => {
  const read = await w.get(who, `/sales/order-requests/${w.ids.rq1}/draft`)
  expect(read.statusCode, read.body.slice(0, 300)).toBe(200)
  return (read.json().request.lines as Json[]).filter((line) => line.kind === 'CATALOGUE')
}

describe('the price on a draft in the office', () => {
  it('a list price with the name of its list; the same when the product is not offered yet', async () => {
    const [offered] = await linesOf('priced')
    expect(offered).toMatchObject({ priceNow: '420.00', priceSource: 'LIST', priceList: 'Seed Customer One list' })
    await w.planted([{ sql: `UPDATE "Style" SET status = 'DRAFT' WHERE id = $1`, values: [offered!.style.id] }])
    const drawn = (await linesOf('priced')).find((line) => line.id === offered!.id)!
    expect({ price: drawn.priceNow, source: drawn.priceSource, list: drawn.priceList }).toEqual({ price: '420.00', source: 'LIST', list: 'Seed Customer One list' })
  })

  it('MONEY: who reads no prices gets no price, no source and no list', async () => {
    const lines = await linesOf('sales')
    expect(lines.length).toBeGreaterThan(0)
    for (const line of lines) for (const key of ['priceNow', 'priceSource', 'priceList']) expect(line).not.toHaveProperty(key)
  })
})
