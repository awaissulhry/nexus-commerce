import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startFloorDay, WORKER_RIGHTS, type FloorDay, type Json } from '../testing/floor-day-world'

/**
 * The code on a printed design page is its work order's number: a worker's phone reads the baskets made from it, on the app's real routes
 * and a throwaway PostgreSQL (`node scripts/factory/run-pg-tests.mjs modules/production/baskets/of-page`).
 */

let day: FloorDay
let number = ''

beforeAll(async () => {
  day = await startFloorDay('of-page')
  number = (await day.admin<{ number: string }>('SELECT number FROM "WorkOrder" WHERE id = $1', [day.ids.wo1]))[0]!.number
  day.sessions['otherSite'] = { ...day.floorAt(day.ids.phone, day.ids.operator, WORKER_RIGHTS), siteId: '0190f0e2-0000-7000-8000-000000000001' } as never
  day.sessions['noScan'] = day.floorAt(day.ids.phone, day.ids.operator, ['floor.work'])
}, 600_000)

afterAll(async () => day?.close(), 60_000)

const ofPage = (session: string, code: string) => day.ok(session, 'GET', `/production/baskets/of-page?number=${encodeURIComponent(code)}`)
const codesOf = (answer: Json): string[] => (answer.baskets as Json[]).map((row) => row.code)

describe('the baskets of a printed design page', () => {
  it("a worker reads them by the work order's number, in any case and typed without its hyphens; each opens by its code", async () => {
    const one = await day.basket()
    const answer = await ofPage('worker', number)
    expect(answer.number).toBe(number)
    expect(codesOf(answer)).toContain(one.code)
    expect(await ofPage('worker', ` ${number.toLowerCase()} `)).toEqual(answer)
    const live = (await day.admin<{ code: string }>(`SELECT code FROM "Bundle" WHERE "workOrderId" = $1 AND status = 'ACTIVE'`, [day.ids.wo1])).map((row) => row.code)
    for (const code of codesOf(answer)) expect(live).toContain(code)
    expect((await day.ok('worker', 'GET', `/production/baskets/${encodeURIComponent(one.code)}?via=scan`)).basket.code).toBe(one.code)
    // No money and no customer name on the floor.
    expect(JSON.stringify(answer)).not.toMatch(/"(price|unitPrice|amount|cost|margin|total)[A-Za-z]*"\s*:|Seed Customer|Seed Racing/i)

    await day.replica('UPDATE "WorkOrder" SET number = $2 WHERE id = $1', [day.ids.wo1, 'WO-2026-03942'])
    try {
      for (const typed of ['WO-2026-03942', 'wo-2026-03942', 'WO202603942']) expect(codesOf(await ofPage('worker', typed)), typed).toContain(one.code)
    } finally {
      await day.replica('UPDATE "WorkOrder" SET number = $2 WHERE id = $1', [day.ids.wo1, number])
    }
  })

  it("a garment's label carries the batch number of its work order: the same baskets", async () => {
    const one = await day.basket()
    const [before] = await day.admin<{ batch: string | null }>('SELECT "batchNumber" AS batch FROM "WorkOrder" WHERE id = $1', [day.ids.wo1])
    await day.replica('UPDATE "WorkOrder" SET "batchNumber" = $2 WHERE id = $1', [day.ids.wo1, 'BT-2026-04417'])
    try {
      const page = await ofPage('worker', number)
      for (const typed of ['BT-2026-04417', 'bt-2026-04417', 'BT202604417']) expect(await ofPage('worker', typed), typed).toEqual(page)
      expect(codesOf(page)).toContain(one.code)
    } finally {
      await day.replica('UPDATE "WorkOrder" SET "batchNumber" = $2 WHERE id = $1', [day.ids.wo1, before!.batch])
    }
  })

  it("a page of a line with several baskets names its line: only that line's baskets", async () => {
    const one = await day.basket()
    const [line] = await day.admin<{ seq: number }>('SELECT l.seq FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE b.id = $1', [one.id])
    const answer = await ofPage('worker', `${number}-${line!.seq}`)
    expect(answer.number).toBe(`${number}-${line!.seq}`)
    expect(codesOf(answer)).toContain(one.code)
    expect((await ofPage('worker', `${number}-${line!.seq + 7}`)).baskets).toEqual([])
  })

  it('the basket given to the reader today comes first', async () => {
    const [first, second] = [await day.basket(), await day.basket()]
    await day.ok('lead', 'POST', '/production/dispatch/assignments', { workerId: day.ids.operator, bundleIds: [second.id] }, 201)
    const codes = codesOf(await ofPage('worker', number))
    expect(codes[0]).toBe(second.code)
    expect(codes).toContain(first.code)
  })

  it('a restricted order: only the team leader and the person it was given to', async () => {
    const [plain, given] = [await day.basket(), await day.basket()]
    await day.ok('lead', 'POST', '/production/dispatch/assignments', { workerId: day.ids.operator, bundleIds: [given.id] }, 201)
    await day.replica('UPDATE "SalesOrder" SET "floorRestricted" = true, "floorRestrictedAt" = now() WHERE id = $1', [day.ids.orderId])
    try {
      const mine = codesOf(await ofPage('worker', number))
      expect(mine).toContain(given.code)
      expect(mine).not.toContain(plain.code)
      expect(codesOf(await ofPage('lead', number))).toEqual(expect.arrayContaining([plain.code, given.code]))
    } finally {
      await day.replica('UPDATE "SalesOrder" SET "floorRestricted" = false, "floorRestrictedAt" = NULL WHERE id = $1', [day.ids.orderId])
    }
  })

  it('a number of no work order, or of another site: none; without the right to scan: refused', async () => {
    expect((await ofPage('worker', 'WO-2026-99999')).baskets).toEqual([])
    const elsewhere = await day.call('otherSite', 'GET', `/production/baskets/of-page?number=${encodeURIComponent(number)}`)
    expect(elsewhere.statusCode === 200 ? codesOf(elsewhere.json()) : []).toEqual([])
    expect((await day.call('noScan', 'GET', `/production/baskets/of-page?number=${encodeURIComponent(number)}`)).statusCode).toBe(403)
  })
})
