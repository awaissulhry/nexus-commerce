import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { keysIn, MONEY_KEY, officeWorld, type OfficeWorld } from './testing/office-world'

/**
 * owb-of1 step 2 + 3 (order workflow, settle L3: Draft and Sent orders keep /sales/orders/new?draft=<id>, framed with this band):
 * GET /sales/orders/requests/:requestId/band on the office world (./testing/office-world.ts). Written, not run (Owner rule). Run with
 * `node scripts/factory/run-pg-tests.mjs modules/sales/orders/band`.
 *
 *   BA-1  a Sent order: may.confirm true for Sales (orders.manage), false for the designer on it; no price key
 *   BA-2  a line without a product → confirmHeld true and the line named PRODUCT in `open.lines`
 *   BA-3  the designer not on it → 403 "This order is with sales." (owr-s2-1 O16: issue order/notOnIt, no field of it); a party-limited
 *         role of another customer → 404; neither right → 403
 *   BA-4  "Give to the designer" (POST /sales/orders/designer): orders.manage over every order, all or nothing; once per person
 *   BA-6  owr-s2-f1 (finish audit OFFICE-ORDERS rows 1–3): the band's customerOnHold; the order's withDesigner; the ONE press (no
 *         person: the customer's Factory designer; none → 409 in words, nothing written)
 */

vi.setConfig({ testTimeout: 180_000 })

let w: OfficeWorld
const textLine = newId()

beforeAll(async () => {
  w = await officeWorld('band')
  // SEED-RQ-0001 gets a second line in the customer's words, no product picked (as a text order has).
  const line = (await w.admin<{ id: string; seq: number }>(`SELECT id, seq FROM "PortalOrderRequestLine" WHERE "requestId" = $1 ORDER BY seq DESC LIMIT 1`, [w.ids.rq1]))[0]!
  await w.planted([
    {
      sql: `INSERT INTO "PortalOrderRequestLine" SELECT * FROM jsonb_populate_record(NULL::"PortalOrderRequestLine", (SELECT to_jsonb(l) || $2::jsonb FROM "PortalOrderRequestLine" l WHERE l.id = $1))`,
      values: [line.id, JSON.stringify({ id: textLine, seq: line.seq + 1, kind: 'DESCRIBED', styleId: null, colourwayId: null, description: 'Made-up racing jacket, red and white', quantity: 4, sourceOrderLineId: null, version: 1 })],
    },
  ])
}, 900_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

const band = (who: Parameters<OfficeWorld['get']>[0], requestId = w.ids.rq1) => w.get(who, `/sales/orders/requests/${requestId}/band`)

describe('BA-1 the band of a Sent order', () => {
  it('Sales may confirm it; the designer on it reads it and may not; no price key', async () => {
    const read = await band('sales')
    expect(read.statusCode, read.body.slice(0, 300)).toBe(200)
    const answer = read.json()
    // F1 (end run 1): + `people` — the request's followers as faces (owr-s2-1 O14, band.ts: names only; no amount, no price key).
    // owr-s2-fl2 (full list row 7): + `withDesigner` (the sheet's "With the designer", designer-helps.ts designerFollowed).
    // owr-s2-f1 (finish audit row 1): + `customerOnHold` (the Draft / Sent band's "Customer on hold" flag, holds.ts holdsInForce).
    // owr-s1-r5-3: + send (what "Send the design for approval" sends: the request's own picture and its customer's language).
    expect(Object.keys(answer).sort()).toEqual(['customerOnHold', 'id', 'life', 'may', 'number', 'open', 'ours', 'party', 'people', 'picture', 'send', 'subject', 'version', 'withDesigner'])
    expect(JSON.stringify(answer.people)).not.toMatch(/price|amount|total|cost/i)
    expect(answer).toMatchObject({ id: w.ids.rq1, number: 'SEED-RQ-0001', life: 'SENT', party: { id: w.ids.p1, name: 'Seed Racing' }, may: { confirm: true, picture: true } })
    expect([...keysIn(answer)].filter((key) => MONEY_KEY.test(key))).toEqual([])
    // Ours when a person of the office started it: then it waits for us, not for the customer.
    const startedBy = async (userId: string | null) => {
      await w.planted([{ sql: 'UPDATE "PortalOrderRequest" SET "createdById" = $2 WHERE id = $1', values: [w.ids.rq1, userId] }])
      return (await band('sales')).json().ours as boolean
    }
    expect([await startedBy(w.people.designer), await startedBy(null)]).toEqual([true, false])
    await w.planted([{ sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason) VALUES ($1, $2, 'PortalOrderRequest', $3, $4, 'CHOSE')`, values: [newId(), w.tenant, w.ids.rq1, w.people.designer] }])
    const designer = await band('designer')
    expect(designer.statusCode, designer.body.slice(0, 300)).toBe(200)
    expect(designer.json().may).toEqual({ confirm: false, picture: false })
  })
})

describe('BA-2 the one stop that stays (A-5)', () => {
  it('a line without a product holds Confirm and is named PRODUCT', async () => {
    const answer = (await band('sales')).json()
    expect(answer.open.confirmHeld).toBe(true)
    expect(answer.open.lines).toEqual(expect.arrayContaining([expect.objectContaining({ lineId: textLine, what: 'PRODUCT' })]))
    expect(answer.open.count).toBeGreaterThanOrEqual(1)
  })
})

describe('BA-3 the walls', () => {
  it('another customer\'s role and an unknown id get the same 404; a request the designer is not on is "with sales" (403); neither right is 403', async () => {
    for (const [who, id] of [['onlyP4', w.ids.rq1], ['sales', newId()]] as const) {
      const refused = await band(who, id)
      expect(refused.statusCode, `${who} ${refused.body.slice(0, 200)}`).toBe(404)
      expect(refused.body).not.toContain('SEED-RQ')
    }
    // owr-s2-1 O16 (pin moved from 404): the designer of the request's scope reads only that it exists — its issue, no field of it.
    const withSales = await band('designer', w.ids.rq3)
    expect(withSales.statusCode, withSales.body.slice(0, 200)).toBe(403)
    expect(withSales.json().error.issues).toMatchObject([{ path: 'order/notOnIt', message: 'This order is with sales.' }])
    expect(withSales.body).not.toContain('SEED-RQ')
    expect((await band('nobody')).statusCode).toBe(403)
  })
})

describe('BA-4 Give to the designer', () => {
  it('puts the person on every order once; one order not managed refuses all, nothing written', async () => {
    const body = { orderIds: [w.ids.so1, w.ids.so3], userId: w.people.designer }
    const given = await w.post('sales', '/sales/orders/designer', body)
    expect(given.statusCode, given.body.slice(0, 300)).toBe(200)
    expect(given.json()).toEqual({ added: 2 })
    expect((await w.post('sales', '/sales/orders/designer', body)).json()).toEqual({ added: 0 })
    const follows = await w.admin<{ recordId: string; reason: string; createdById: string }>(`SELECT "recordId", reason::text AS reason, "createdById" FROM "RecordFollower" WHERE "tenantId" = $1 AND "recordType" = 'SalesOrder' AND "userId" = $2 ORDER BY "recordId"`, [w.tenant, w.people.designer])
    expect(follows.map((row) => row.recordId).sort()).toEqual([w.ids.so1, w.ids.so3].sort())
    for (const row of follows) expect(row).toMatchObject({ reason: 'ADDED', createdById: w.people.sales })
    expect((await w.admin<{ n: number }>(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "tenantId" = $1 AND action = 'orders.designer.give'`, [w.tenant]))[0]!.n).toBe(4)
    // The designer now reads both orders (on-the-order.ts).
    for (const id of [w.ids.so1, w.ids.so3]) expect((await w.get('designer', `/sales/orders/${id}`)).statusCode).toBe(200)
    // All or nothing: another customer's role sees none of them (404), the designer manages none (its manifest: 403).
    expect((await w.post('onlyP4', '/sales/orders/designer', { orderIds: [w.ids.so2], userId: w.people.priced })).statusCode).toBe(404)
    expect((await w.post('designer', '/sales/orders/designer', { orderIds: [w.ids.so2], userId: w.people.priced })).statusCode).toBe(403)
    expect((await w.admin(`SELECT 1 FROM "RecordFollower" WHERE "tenantId" = $1 AND "userId" = $2`, [w.tenant, w.people.priced])).length).toBe(0)
    // Not an office person: 400 in words.
    const portal = await w.post('sales', '/sales/orders/designer', { orderIds: [w.ids.so2], userId: newId() })
    expect(portal.statusCode).toBe(400)
    expect(portal.json().error.issues[0].path).toBe('body/userId')
  })
})

// owr-s2-fl2 (full list row 7, the Owner's yes 2026-12-02; prototype rec.js:104 People `!o.design`, sheet.js:152 the bulk act on draft and
// sent rows): the band says whether the customer's Factory designer follows the Draft / Sent order; the bulk act takes requestIds too.
describe('BA-5 row 7 — "Give the graphics to the designer" on a Draft or Sent order', () => {
  const slot = (designerId: string | null) => [
    { sql: `UPDATE "PortalSettings" SET "factoryDesignerId" = $2, "factoryDesignerBackupId" = NULL WHERE "partyId" = $1`, values: [w.ids.p1, designerId] },
    { sql: `INSERT INTO "PortalSettings" (id, "tenantId", "partyId", "factoryDesignerId") SELECT $1, $2, $1, $3 WHERE NOT EXISTS (SELECT 1 FROM "PortalSettings" WHERE "partyId" = $1)`, values: [w.ids.p1, w.tenant, designerId] },
  ]

  it('the band: withDesigner only while the customer\'s Factory designer follows it (BA-1 put the designer on SEED-RQ-0001)', async () => {
    await w.planted(slot(null))
    expect((await band('sales')).json().withDesigner).toBe(false)
    await w.planted(slot(w.people.designer))
    expect((await band('sales')).json().withDesigner).toBe(true)
    expect((await band('sales', w.ids.rq2)).json().withDesigner).toBe(false)
  })

  it('the bulk act takes Sent orders: the person on each once (on the order, where it is one already), one audit row each; one not managed refuses all, nothing written', async () => {
    const before = (await w.admin<{ n: number }>(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "tenantId" = $1 AND action = 'orders.designer.give' AND "recordType" = 'PortalOrderRequest'`, [w.tenant]))[0]!.n
    const given = await w.post('sales', '/sales/orders/designer', { requestIds: [w.ids.rq1, w.ids.rq2], userId: w.people.priced })
    expect(given.statusCode, given.body.slice(0, 300)).toBe(200)
    expect(given.json()).toEqual({ added: 2 })
    expect((await w.post('sales', '/sales/orders/designer', { requestIds: [w.ids.rq1, w.ids.rq2], userId: w.people.priced })).json()).toEqual({ added: 0 })
    // The second is an order since: a row on the sent order would open the talk from before it.
    const follows = await w.admin(`SELECT "recordType", "recordId", reason::text AS reason, "createdById" FROM "RecordFollower" WHERE "tenantId" = $1 AND "userId" = $2 AND "recordType" IN ('PortalOrderRequest', 'SalesOrder') ORDER BY "recordType"`, [w.tenant, w.people.priced])
    const [{ made }] = (await w.admin(`SELECT "salesOrderId" AS made FROM "PortalOrderRequest" WHERE id = $1`, [w.ids.rq2])) as [{ made: string }]
    expect(follows).toEqual([
      { recordType: 'PortalOrderRequest', recordId: w.ids.rq1, reason: 'ADDED', createdById: w.people.sales },
      { recordType: 'SalesOrder', recordId: made, reason: 'ADDED', createdById: w.people.sales },
    ])
    expect((await w.admin<{ n: number }>(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "tenantId" = $1 AND action = 'orders.designer.give' AND "recordType" = 'PortalOrderRequest'`, [w.tenant]))[0]!.n).toBe(before + 4)
    // All or nothing: another customer's role sees none (404); an unknown request is the same 404; nothing is written.
    expect((await w.post('onlyP4', '/sales/orders/designer', { requestIds: [w.ids.rq3], userId: w.people.priced })).statusCode).toBe(404)
    const followsOfSo1 = async () => (await w.admin(`SELECT id FROM "RecordFollower" WHERE "tenantId" = $1 AND "recordId" = $2`, [w.tenant, w.ids.so1])).length
    const so1Before = await followsOfSo1()
    expect((await w.post('sales', '/sales/orders/designer', { orderIds: [w.ids.so1], requestIds: [newId()], userId: w.people.priced })).statusCode).toBe(404)
    expect(await followsOfSo1()).toBe(so1Before)
    // Nothing picked: 400 in words.
    expect((await w.post('sales', '/sales/orders/designer', { userId: w.people.priced })).statusCode).toBe(400)
  })
})

// owr-s2-f1 (finish audit OFFICE-ORDERS rows 1, 2, 3; prototype rec.js:81 the band's flags, rec.js:104 + core.js:746 designHelp: ONE press).
describe('BA-6 owr-s2-f1 — Customer on hold, "The designer helps", Give the graphics to the designer in one press', () => {
  const designerOf = (partyId: string, designerId: string | null) => [
    { sql: `UPDATE "PortalSettings" SET "factoryDesignerId" = $2, "factoryDesignerBackupId" = NULL WHERE "partyId" = $1`, values: [partyId, designerId] },
    { sql: `INSERT INTO "PortalSettings" (id, "tenantId", "partyId", "factoryDesignerId") SELECT $1, $2, $1, $3 WHERE NOT EXISTS (SELECT 1 FROM "PortalSettings" WHERE "partyId" = $1)`, values: [partyId, w.tenant, designerId] },
  ]
  const partyOf = async (orderId: string) => (await w.admin<{ partyId: string }>(`SELECT "partyId" FROM "SalesOrder" WHERE id = $1`, [orderId]))[0]!.partyId

  it('the order read says withDesigner while the customer\'s Factory designer, or who the office gave it to, follows it (BA-4 put the designer on SEED-SO-0001)', async () => {
    await w.planted(designerOf(await partyOf(w.ids.so1), w.people.designer))
    expect((await w.get('sales', `/sales/orders/${w.ids.so1}`)).json().order.withDesigner).toBe(true)
    // The office gave it by hand (BA-4): with the designer whether or not they are the customer's own (designer-helps.ts `given`).
    await w.planted(designerOf(await partyOf(w.ids.so1), null))
    expect((await w.get('sales', `/sales/orders/${w.ids.so1}`)).json().order.withDesigner).toBe(true)
  })

  it('ONE press (no person): the order goes to its customer\'s Factory designer; a customer with none refuses in words, nothing written', async () => {
    const party = await partyOf(w.ids.so2)
    const follows = async () => (await w.admin(`SELECT id FROM "RecordFollower" WHERE "tenantId" = $1 AND "recordType" = 'SalesOrder' AND "recordId" = $2`, [w.tenant, w.ids.so2])).length
    await w.planted(designerOf(party, null))
    const before = await follows()
    const none = await w.post('sales', '/sales/orders/designer', { orderIds: [w.ids.so2] })
    expect(none.statusCode, none.body.slice(0, 300)).toBe(409)
    expect(none.json().error.message).toBe('This customer has no factory designer yet. Choose one in the customer’s portal settings, or give the order to a person.')
    expect(await follows()).toBe(before)
    await w.planted(designerOf(party, w.people.designer))
    const given = await w.post('sales', '/sales/orders/designer', { orderIds: [w.ids.so2] })
    expect(given.statusCode, given.body.slice(0, 300)).toBe(200)
    const row = await w.admin<{ reason: string; createdById: string }>(`SELECT reason::text AS reason, "createdById" FROM "RecordFollower" WHERE "tenantId" = $1 AND "recordType" = 'SalesOrder' AND "recordId" = $2 AND "userId" = $3`, [w.tenant, w.ids.so2, w.people.designer])
    expect(row).toEqual([{ reason: 'ADDED', createdById: w.people.sales }])
    const audit = await w.admin<{ after: { userId: string } }>(`SELECT after FROM "AuditLog" WHERE "tenantId" = $1 AND action = 'orders.designer.give' AND "recordId" = $2 ORDER BY at DESC LIMIT 1`, [w.tenant, w.ids.so2])
    expect(audit[0]!.after.userId).toBe(w.people.designer)
    expect((await w.get('sales', `/sales/orders/${w.ids.so2}`)).json().order.withDesigner).toBe(true)
  })

  it('the band of a Sent order says customerOnHold while a hold is in force on its customer (the sheet\'s rule)', async () => {
    expect((await band('sales')).json().customerOnHold).toBe(false)
    const partyId = (await w.admin<{ partyId: string }>(`SELECT "partyId" FROM "PortalOrderRequest" WHERE id = $1`, [w.ids.rq1]))[0]!.partyId
    await w.planted([{ sql: `INSERT INTO "PartyHold" (id, "tenantId", "partyId", "companyId", reason, words, "placedAt") VALUES ($1, $2, $3, NULL, 'OTHER', 'A made-up hold.', now())`, values: [newId(), w.tenant, partyId] }])
    expect((await band('sales')).json().customerOnHold).toBe(true)
  })
})
