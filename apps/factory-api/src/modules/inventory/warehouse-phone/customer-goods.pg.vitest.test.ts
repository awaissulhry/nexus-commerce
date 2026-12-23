import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { A, warehouseWorld, type Json, type WarehouseWorld } from './testing/world'
// This file fixes its clock on a day of the seeds' story, so it runs the seeds as written (seed-calendar).
await vi.hoisted(async () => (await import('@nexus/factory-db/testing')).seedsAsWritten())

/** What a customer gives for its own order, taken in on the warehouse's phone: the real routes on a throwaway PostgreSQL 17 database. */

let w: WarehouseWorld
let order: { id: string; number: string }
let customer: { legal: string; trade: string | null }
const at = (id = order.id) => `/inventory/warehouse-phone/customer-goods/${id}`
const read = (session = 'phone') => w.ok(session, 'GET', at())
const row = async (session = 'phone') => ((await w.home(session)).comesIn.customers as Json[]).find((entry) => entry.id === order.id)
const back = (receiptId: string, session = 'phone') => w.call(session, 'POST', `/inventory/warehouse-phone/deliveries/received/${receiptId}/back`, {})
const refusal = (response: { json(): Json }) => ((response.json().error.issues ?? []) as Json[]).map((issue) => issue.path)
const received = async () => Number((await w.admin<{ q: string }>(`SELECT sum("receivedQuantity")::text AS q FROM "CustomerMaterial" WHERE "orderId" = $1`, [order.id]))[0]!.q)

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-24T09:00:00.000Z'), shouldAdvanceTime: true })
  w = await warehouseWorld('warehouse_customer', { customers: true })
  const [found] = await w.admin<{ id: string; number: string; legal: string; trade: string | null }>(
    `SELECT o.id, o.number, p."legalName" AS legal, p."tradeName" AS trade FROM "CustomerMaterial" m JOIN "SalesOrder" o ON o.id = m."orderId" JOIN "Party" p ON p.id = o."partyId" WHERE m."tenantId" = $1 AND m."receivedQuantity" = 0 AND o.status IN ('CONFIRMED', 'IN_PRODUCTION') LIMIT 1`,
    [A.tenant],
  )
  order = found!
  customer = found!
}, 900_000)

afterAll(async () => {
  await w?.close()
  vi.useRealTimers()
}, 60_000)

describe("a customer's own material", { timeout: 120_000 }, () => {
  it('stands on the list by the number of its order; the name of the customer is nowhere', async () => {
    expect(await row()).toMatchObject({ number: order.number, things: 1 })
    const said = JSON.stringify([(await w.home()).comesIn, await read()])
    for (const name of [customer.legal, customer.trade]) if (name) expect(said).not.toContain(name)
    expect(said).not.toContain(A.brand)
  })

  it('a thing we keep without lots can come in as theirs; leather kept hide by hide is named for the office', async () => {
    const [thing] = await w.admin<{ id: string; tracking: string }>(`SELECT id, tracking::text AS tracking FROM "Item" WHERE id IN (SELECT "itemId" FROM "CustomerMaterial" WHERE "orderId" = $1)`, [order.id])
    expect(thing!.tracking).toBe('NONE')
    await w.admin(`UPDATE "Item" SET tracking = 'HIDE' WHERE id = $1`, [thing!.id])
    const page = await read()
    expect(page.lines).toEqual([])
    expect(page.forOffice).toHaveLength(1)
    // A thing kept piece by piece neither: the receipt would refuse it.
    await w.admin(`UPDATE "Item" SET tracking = 'SERIAL' WHERE id = $1`, [thing!.id])
    expect(await read()).toMatchObject({ lines: [], forOffice: [expect.any(String)] })
    // From here on it is what it was: kept without lots.
    await w.admin(`UPDATE "Item" SET tracking = 'NONE' WHERE id = $1`, [thing!.id])
    expect(await read()).toMatchObject({ forOffice: [], lines: [expect.objectContaining({ open: expect.any(String) })] })
  })

  it('their lot gets its label, also when we keep the thing without lots: its number is what is scanned when it is given', async () => {
    await w.admin(
      `INSERT INTO "Printer" (id, "tenantId", "companyId", "siteId", code, name, kind, relay, "relayTarget", dpi, "labelWidthMm", "labelHeightMm") VALUES (gen_random_uuid(), $1, $2, $3, 'LBL-W', 'Made-up tag printer', 'LABEL_ZPL', 'FAKE', 'made-up-printer:9100', 203, 100, 100)`,
      [A.tenant, A.companyA, A.siteA1],
    )
    try {
      const page = await read()
      const taken = await w.ok('printing', 'POST', at(), { version: page.order.version, lines: [{ id: page.lines[0].id, came: '1' }] }, 201, 'their-label')
      expect(taken).toMatchObject({ labels: 1, toMark: [], undoSeconds: expect.any(Number) })
      expect((await back(taken.receiptId, 'printing')).statusCode).toBe(200)
    } finally {
      await w.admin(`UPDATE "Printer" SET status = 'ARCHIVED' WHERE code = 'LBL-W'`)
    }
  })

  it('a part of it comes: a lot of the customer’s own at the door, and the rest is still waited for; sent twice it came once', async () => {
    const page = await read()
    const [line] = page.lines as Json[]
    const all = Number(line!.open)
    const body = { version: page.order.version, lines: [{ id: line!.id, came: String(all - 2) }] }
    const answer = await w.ok('phone', 'POST', at(), body, 201, 'customer-part')
    expect(answer).toMatchObject({ things: 1, atDoor: 1, onHold: [], missing: [{ quantity: '2.0000' }], toMark: [{ code: expect.any(String), place: expect.any(String) }] })
    for (const name of [customer.legal, customer.trade]) if (name) expect(JSON.stringify(answer)).not.toContain(name)
    expect((await w.ok('phone', 'POST', at(), body, 201, 'customer-part')).receiptId).toBe(answer.receiptId)
    const [lot] = await w.admin<{ owner: string; place: string; by: string }>(
      `SELECT l."ownerPartyId" AS owner, m."toLocationId" AS place, g."postedById" AS by FROM "Lot" l JOIN "GoodsReceiptLine" r ON r.id = l."receiptLineId" JOIN "GoodsReceipt" g ON g.id = r."receiptId" JOIN "StockMove" m ON m."receiptLineId" = r.id WHERE g.id = $1`,
      [answer.receiptId],
    )
    expect(lot).toMatchObject({ owner: A.brand, place: A.dock, by: A.operator })
    expect(await received()).toBe(all - 2)
    expect((await read()).lines[0].open).toBe('2.0000')
    // The page as it was read before: somebody was there already, so nothing comes in twice.
    const late = await w.call('second', 'POST', at(), body)
    expect([late.statusCode, refusal(late)]).toEqual([409, ['refusal/CHANGED']])

    // Only who took it in takes it back; then all of it is waited for again.
    expect(refusal(await back(answer.receiptId, 'second'))).toEqual(['refusal/NOT_YOURS'])
    expect((await back(answer.receiptId)).statusCode).toBe(200)
    expect(await received()).toBe(0)
    expect(Number((await read()).lines[0].open)).toBe(all)
  })

  it('two orders of one customer for the same thing: the box for the newer one comes in once, and the older one still waits', async () => {
    const [older] = await w.admin<{ id: string; number: string }>(
      `SELECT o.id, o.number FROM "CustomerMaterial" m JOIN "SalesOrder" o ON o.id = m."orderId" WHERE o.id <> $1 AND m."partyId" = $2 AND m."itemId" IN (SELECT "itemId" FROM "CustomerMaterial" WHERE "orderId" = $1) LIMIT 1`,
      [order.id, A.brand],
    )
    // Set up with the rules off: the older one is open too.
    await w.admin('BEGIN')
    await w.admin("SET LOCAL session_replication_role = 'replica'")
    await w.admin(`UPDATE "SalesOrder" SET status = 'CONFIRMED', "createdAt" = (SELECT "createdAt" - interval '1 day' FROM "SalesOrder" WHERE id = $2) WHERE id = $1`, [older!.id, order.id])
    await w.admin('COMMIT')
    const open = async (id: string) => Number(((await w.ok('phone', 'GET', at(id))).lines as Json[])[0]?.open ?? 0)
    const [mine, theirs] = [await open(order.id), await open(older!.id)]
    expect(theirs).toBeGreaterThan(0)
    const page = await read()
    const id = page.lines[0].id as string
    // The same thing named twice in one press is added up before it is weighed.
    const twice = await w.call('phone', 'POST', at(), { version: page.order.version, lines: [{ id, came: String(mine) }, { id, came: String(mine) }] })
    expect([twice.statusCode, refusal(twice)]).toEqual([409, ['refusal/MORE']])
    const body = { version: page.order.version, lines: [{ id, came: String(mine) }] }
    const both = await Promise.all(['phone', 'second'].map((who, index) => w.call(who, 'POST', at(), body, `two-orders-${index}`)))
    expect(both.map((answer) => answer.statusCode).sort(), both.map((answer) => answer.body).join('\n')).toEqual([201, 409])
    expect([await open(order.id), await open(older!.id)]).toEqual([0, theirs])
    expect(((await w.home()).comesIn.customers as Json[]).map((entry) => entry.id)).toEqual([older!.id])
    // The answer was lost, and the office said "that is all" meanwhile: the same press still finds its answer.
    const won = both.findIndex((answer) => answer.statusCode === 201)
    await w.admin(`UPDATE "CustomerMaterial" SET "saidAllAt" = now(), "saidAllById" = $2, version = version + 1 WHERE "orderId" = $1`, [order.id, A.operator])
    const again = await w.call(['phone', 'second'][won]!, 'POST', at(), body, `two-orders-${won}`)
    expect([again.statusCode, again.json().receiptId]).toEqual([201, both[won]!.json().receiptId])
    await w.admin(`UPDATE "CustomerMaterial" SET "saidAllAt" = NULL, "saidAllById" = NULL, version = version + 1 WHERE "orderId" = $1`, [order.id])
    expect((await back(both[won]!.json().receiptId, ['phone', 'second'][won])).statusCode).toBe(200)
    expect([await open(order.id), await open(older!.id)]).toEqual([mine, theirs])
  })

  it('two press at once: it comes in once; and never more than was agreed', async () => {
    const page = await read()
    const line = page.lines[0] as Json
    const more = await w.call('phone', 'POST', at(), { version: page.order.version, lines: [{ id: line.id, came: String(Number(line.open) + 1) }] })
    expect([more.statusCode, refusal(more)]).toEqual([409, ['refusal/MORE']])
    const body = { version: page.order.version, lines: [{ id: line.id, came: String(Number(line.open)) }] }
    const both = await Promise.all(['phone', 'second'].map((who) => w.call(who, 'POST', at(), body)))
    expect(both.map((answer) => answer.statusCode).sort(), both.map((answer) => answer.body).join('\n')).toEqual([201, 409])
    expect(await received()).toBe(Number(line.open))
    expect(await row()).toBeUndefined()
    expect((await read()).closed).toBe(true)
  })

  it('only who takes goods in, at the plant of the order', async () => {
    expect((await w.call('sewer', 'GET', at())).statusCode).toBe(403)
    expect((await w.call('otherSite', 'GET', at())).statusCode).toBe(404)
    expect((await w.call('otherTenant', 'GET', at())).statusCode).toBe(404)
  })
})
