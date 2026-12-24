import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { shippable } from '@nexus/factory-domain/shipping/shipments'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedPrivacy } from '../../../../../../packages/factory-db/seed/privacy'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seed as seedReturns, type ReturnsSeed } from '../../../../../../packages/factory-db/seed/returns'
import { seed as seedSchedule, type ScheduleSeed } from '../../../../../../packages/factory-db/seed/schedule'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { callerFor } from '../../../core/command'
import { finishedOf } from '../../production/completion/finished'
import { holdOnPacking } from '../../quality/holds/checks'
import { cellCounts } from '../../shipping/cells'
import { cardNumbers } from '../../shipping/shipments/held-back'
import { decideReturn, previewDecisions, type DecisionLine } from './decide'
import { gradeReturn, receiveReturn } from './dock'
import { createReturn } from './rma'

/**
 * "It is ours" (./ours.ts; factory-domain sales/returns/ours): a garment that nobody sold to this customer came back. Where the app says that it is
 * now decides what happens, and the stock never counts one garment twice. The seeds' jacket with numbers: WO-0003 made SEED-SN-0001 (never passed)
 * and SEED-SN-0002 and 0003 (released). Every name and number is made up. Run with `node scripts/factory/run-pg-tests.mjs returns/ours`.
 */
let db: MigratedDatabase
let database: FactoryDatabase
let seeded: ReturnsSeed
let schedule: ScheduleSeed
let holdId = ''
const NS = 'returns-ours-a'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const siteA = seedUuid(NS, 'site:A1')
const P1 = seedUuid(NS, 'party:P1')
const SKU = 'SEED_JKT-03-OURS'
type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await db.admin.query(sql, values)).rows as R[]
/** The seed's facts only, past the guards: never what the test then proves. */
async function force(sql: string, values: unknown[] = []): Promise<void> {
  await admin('SET session_replication_role = replica')
  try {
    await admin(sql, values)
  } finally {
    await admin('SET session_replication_role = DEFAULT')
  }
}
const OFFICE: Permission[] = ['sales.returns.view', 'sales.returns.manage', 'sales.returns.decide', 'sales.returns.receive', 'sales.returns.inspect', 'orders.view', 'shipping.view', 'workorders.view', 'production.finish', 'inventory.stock.view', 'money.price' as Permission]
const actorId = newId()
const officeCaller = (without: readonly Permission[] = []) =>
  callerFor(database, { audience: 'office', tenantId: T, actorId, requestId: newId(), grants: [{ permissions: OFFICE.filter((permission) => !without.includes(permission)), companies: 'all', sites: 'all', parties: 'all' }] })

const cellId = () => seeded.money.shipping.quality.serialCellId
const shipmentId = () => seeded.money.shipping.draftShipmentId
let workOrderId = ''

interface Row {
  readonly returnId: string
  readonly number: string
  readonly version: number
  readonly lineIds: string[]
}
/** A return in the customer's own words, arrived and looked at. */
const arrived = (...pieces: number[]): Promise<Row> => arrivedFrom(P1, ...pieces)
async function arrivedFrom(partyId: string, ...pieces: number[]): Promise<Row> {
  const made = await createReturn(officeCaller(), { companyId: companyA, partyId, siteId: siteA, lines: pieces.map((quantity) => ({ kind: 'FREE', description: 'A jacket we did not order.', quantity, reasonCode: 'WRONG_ITEM' })) } as never)
  const lineIds = made.return.lines.map((line) => line.id as string)
  const received = await receiveReturn(officeCaller(), made.return.id, { version: made.return.version, parcels: 1, parcelCondition: 'INTACT', lines: lineIds.map((lineId, index) => ({ lineId, quantity: pieces[index]! })) })
  const graded = await gradeReturn(officeCaller(), made.return.id, { version: received.return.version, lines: lineIds.map((lineId) => ({ lineId, grade: 'NEW', cause: 'NO_FAULT' })) })
  return { returnId: made.return.id, number: made.return.number, version: graded.return.version, lineIds }
}
const ours = (lineId: string, garment: string, more: Partial<DecisionLine> = {}): DecisionLine => ({ lineId, disposition: 'OURS', goodsOutcome: 'QUARANTINE', garment, toLocationId: holdId, ...more })
/** What the page is told, and that the press says the same: a refusal in the preview is one in the press. */
async function asked(row: Row, line: DecisionLine, without: readonly Permission[] = []) {
  const said = (await previewDecisions(officeCaller(without), row.returnId, { lines: [line] })).lines[0]!
  if (said.ours!.refusal) await expect(decideReturn(officeCaller(without), row.returnId, { version: row.version, lines: [line] })).rejects.toMatchObject({ issues: expect.arrayContaining([expect.objectContaining({ path: `body/lines/0/garment/${said.ours!.refusal}` })]) })
  return { ...said.ours!, number: said.garment?.number ?? null }
}
const take = async (row: Row, line: DecisionLine) => {
  await decideReturn(officeCaller(), row.returnId, { version: row.version, lines: [line] })
  const [kept] = await admin<{ garmentSerial: string | null; garmentBatch: string | null }>('SELECT "garmentSerial", "garmentBatch" FROM "ReturnLine" WHERE id = $1', [line.lineId])
  const moves = await admin<{ reason: string; from: string | null; to: string | null; order: string | null; quantity: number }>(`SELECT reason::text AS reason, "fromLocationId" AS "from", "toLocationId" AS "to", "workOrderId" AS "order", "baseQuantity"::float AS quantity FROM "StockMove" WHERE "idempotencyKey" LIKE $1 ORDER BY id`, [`return-line:${line.lineId}:%`])
  return { ...kept!, moves }
}
/** All pieces of this jacket in the stock's books, and those on the hold place. */
const books = async () => (await admin<{ all: number; held: number }>(`SELECT coalesce(sum(CASE WHEN "toLocationId" IS NULL THEN 0 ELSE "baseQuantity" END - CASE WHEN "fromLocationId" IS NULL THEN 0 ELSE "baseQuantity" END), 0)::float AS all, coalesce(sum(CASE WHEN "toLocationId" = $1 THEN "baseQuantity" ELSE 0 END - CASE WHEN "fromLocationId" = $1 THEN "baseQuantity" ELSE 0 END), 0)::float AS held FROM "StockMove" m JOIN "Item" i ON i.id = m."itemId" JOIN "Variant" v ON v.id = i."variantId" WHERE v.sku = $2`, [holdId, SKU]))[0]!
const ready = () => officeCaller().withClient(async (client) => shippable((await cellCounts(client as never, [cellId()])).get(cellId())!))
const canReport = async () => (await finishedOf(officeCaller(), workOrderId)).finished.cells.find((cell) => cell.cellId === cellId())!.canReport
/** A move of this jacket as the stock's page posts it. */
const move = (reason: string, from: string | null, to: string | null, quantity = 1, siteId = siteA, reversalOfId: string | null = null, of: string | null = null) =>
  force(
    `INSERT INTO "StockMove" SELECT (jsonb_populate_record(NULL::"StockMove", to_jsonb(m) || jsonb_build_object('id', $1::text, 'reason', $2::text, 'siteId', $8::text, 'fromLocationId', $3::text, 'toLocationId', $4::text, 'quantity', $5::int, 'baseQuantity', $5::int, 'workOrderId', NULL, 'returnLineId', NULL, 'returnPartyId', NULL, 'idempotencyKey', $6::text, 'reversalOfId', $9::text, 'garmentSerial', NULL, 'ofMoveId', $10::text, 'createdAt', clock_timestamp()))).* FROM "StockMove" m JOIN "Item" i ON i.id = m."itemId" JOIN "Variant" v ON v.id = i."variantId" WHERE v.sku = $7 ORDER BY m.id DESC LIMIT 1`,
    [newId(), reason, from, to, quantity, `test.move:${newId()}`, SKU, siteId, reversalOfId, of],
  )
/** Quality says that so many are good: from the hold place to the finished goods. */
const good = (quantity = 1) => move('TRANSFER', holdId, schedule.finishedLocationId, quantity)
const mayPack = async (...serials: string[]) => {
  const rows = await admin<{ id: string; serial: string }>(`SELECT id, serial FROM "GarmentSerial" WHERE serial = ANY($1) AND "tenantId" = $2 ORDER BY serial`, [serials, T])
  const said: boolean[] = []
  for (const row of rows) said.push((await officeCaller().withClient((client) => holdOnPacking(client as never, { audience: 'office', tenantId: T, actorId, grants: [] } as never, { shipmentId: newId(), serialIds: [row.id] }))) === null)
  return said
}
const serialIs = (serial: string, status: string, lineId: string | null = null) => force(`UPDATE "GarmentSerial" SET status = $2::"GarmentSerialStatus", "shipmentLineId" = $3, "parcelId" = NULL, "packedAt" = NULL, "packedById" = NULL WHERE serial = $1 AND "tenantId" = $4`, [serial, status, lineId, T])

beforeAll(async () => {
  db = await migratedDatabase('returns_ours')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: NS })
  await seedPrivacy({ db: database, namespace: NS })
  seeded = (await seedReturns({ db: database, namespace: NS })) as ReturnsSeed
  await seedReasons({ db: database, namespace: NS })
  schedule = (await seedSchedule({ db: database, namespace: NS })) as ScheduleSeed
  await admin(`UPDATE "NumberSeries" SET "lastIssuedDate" = NULL WHERE "tenantId" = $1`, [T])
  workOrderId = (await admin<{ id: string }>(`SELECT "workOrderId" AS id FROM "WorkOrderSize" WHERE id = $1`, [cellId()]))[0]!.id
  // The seed gives this jacket no item code, and one of its garments lies in the box of a draft.
  await admin(`INSERT INTO "Variant" (id, "tenantId", "styleId", "colourwayId", size, sku) SELECT $1, w."tenantId", w."styleId", c."colourwayId", c.size, $3 FROM "WorkOrderSize" c JOIN "WorkOrder" w ON w.id = c."workOrderId" WHERE c.id = $2`, [newId(), cellId(), SKU])
  await force(`UPDATE "Shipment" SET status = 'CANCELLED' WHERE id = $1`, [shipmentId()])
  await serialIs('SEED-SN-0002', 'RELEASED')
  await serialIs('SEED-SN-0003', 'RELEASED')
  holdId = (await admin<{ id: string }>(`SELECT id FROM "Location" WHERE "siteId" = $1 AND kind = 'QUARANTINE' AND status = 'ACTIVE' ORDER BY code LIMIT 1`, [siteA]))[0]!.id
}, 300_000)
afterAll(async () => {
  await database?.close()
  await db?.close()
}, 60_000)

describe('which garment it is', () => {
  it('by its number or its code, exactly: "%" and "_" are letters like any other, and small letters are the same', async () => {
    const row = await arrived(1)
    for (const label of ['%', 'SEED_SN_0002', 'SEED-SN-000_', 'SEED-JKT-03-OURS']) expect((await asked(row, ours(row.lineIds[0]!, label))).refusal, label).toBe('UNKNOWN')
    expect(await asked(row, ours(row.lineIds[0]!, ' seed-sn-0002 '))).toMatchObject({ number: 'SEED-SN-0002', refusal: null, asksCounted: false })
    expect((await asked(row, ours(row.lineIds[0]!, SKU))).refusal).toBe('COUNTED')
  })

  it('one number is one garment', async () => {
    const five = await arrived(5)
    expect((await asked(five, ours(five.lineIds[0]!, 'SEED-SN-0002'))).refusal).toBe('ONE_NUMBER')
    const two = await arrived(1, 1)
    const lines = two.lineIds.map((lineId) => ours(lineId, 'SEED-SN-0002'))
    expect((await previewDecisions(officeCaller(), two.returnId, { lines })).lines.map((line) => line.ours!.refusal)).toEqual([null, 'TAKEN'])
    await expect(decideReturn(officeCaller(), two.returnId, { version: two.version, lines })).rejects.toMatchObject({ issues: [expect.objectContaining({ path: 'body/lines/1/garment/TAKEN' })] })
    expect(await books()).toEqual({ all: 0, held: 0 })
  })
})

describe('a released garment', () => {
  it('that nobody reported finished: it comes into quarantine once, waits for Quality, and is not reported again', async () => {
    expect([await ready(), await canReport()]).toEqual([2, 2])
    const row = await arrived(1)
    expect(await asked(row, ours(row.lineIds[0]!, 'SEED-SN-0002'))).toMatchObject({ way: 'NEW', refusal: null })
    expect(await take(row, ours(row.lineIds[0]!, 'SEED-SN-0002'))).toEqual({ garmentSerial: 'SEED-SN-0002', garmentBatch: 'SEED-BT-0003', moves: [{ reason: 'CUSTOMER_RETURN', from: null, to: holdId, order: workOrderId, quantity: 1 }] })
    expect(await books()).toEqual({ all: 1, held: 1 })
    expect([await ready(), await canReport()]).toEqual([1, 1])

    // The same number a second time, and nobody packs it.
    const again = await arrived(1)
    expect(await asked(again, ours(again.lineIds[0]!, 'SEED-SN-0002'))).toMatchObject({ refusal: 'TAKEN', returnNumber: row.number })
    const [serial] = await admin<{ id: string }>(`SELECT id FROM "GarmentSerial" WHERE serial = 'SEED-SN-0002' AND "tenantId" = $1`, [T])
    const context = { audience: 'office', tenantId: T, actorId, grants: [] } as never
    expect(await officeCaller().withClient((client) => holdOnPacking(client as never, context, { shipmentId: newId(), serialIds: [serial!.id] }))).toBe('Garment SEED-SN-0002 came back from a customer, and it or one like it still waits for Quality in quarantine: it is not packed before Quality is done with them.')

    await good()
    expect([await ready(), await canReport()]).toEqual([2, 1])
    expect(await officeCaller().withClient((client) => holdOnPacking(client as never, context, { shipmentId: newId(), serialIds: [serial!.id] }))).toBeNull()
  })

  it('that the stock counts: no new piece, it moves off its shelf', async () => {
    const before = await books()
    const row = await arrived(1)
    expect(await asked(row, ours(row.lineIds[0]!, 'SEED-SN-0002'))).toMatchObject({ way: 'SHELF', refusal: null, from: expect.any(String) })
    expect((await take(row, ours(row.lineIds[0]!, 'SEED-SN-0002'))).moves).toEqual([{ reason: 'TRANSFER', from: schedule.finishedLocationId, to: holdId, order: null, quantity: 1 }])
    expect(await books()).toEqual({ all: before.all, held: 1 })
    expect([await ready(), await canReport()]).toEqual([1, 1])
    await good()
    expect([await ready(), await canReport()]).toEqual([2, 1])
    expect(await books()).toEqual({ all: before.all, held: 0 })
  })

  it('"good" taken back, or second quality, is not "good": its number is still not packed', async () => {
    const row = await arrived(1)
    await take(row, ours(row.lineIds[0]!, 'SEED-SN-0002'))
    await good()
    expect(await mayPack('SEED-SN-0002')).toEqual([true])
    const [word] = await admin<{ id: string }>(`SELECT id FROM "StockMove" WHERE reason = 'TRANSFER' AND "fromLocationId" = $1 ORDER BY "createdAt" DESC LIMIT 1`, [holdId])
    await move('TRANSFER', schedule.finishedLocationId, holdId, 1, siteA, word!.id)
    expect(await mayPack('SEED-SN-0002')).toEqual([false])
    const [shelf] = await admin<{ id: string }>(`SELECT id FROM "Location" WHERE "siteId" = $1 AND kind::text IN ('WAREHOUSE', 'ZONE', 'BIN', 'BULK', 'PICK_FACE') AND status = 'ACTIVE' ORDER BY code LIMIT 1`, [siteA])
    await move('TRANSFER', holdId, shelf!.id)
    expect(await mayPack('SEED-SN-0002')).toEqual([false])
    await move('TRANSFER', shelf!.id, schedule.finishedLocationId)
    expect(await mayPack('SEED-SN-0002')).toEqual([true])
  })

  it('two numbers wait: Quality says how many are good, not which; so neither is packed until none waits any more, and then the good one is', async () => {
    const one = await arrived(1)
    await take(one, ours(one.lineIds[0]!, 'SEED-SN-0002'))
    const two = await arrived(1)
    expect((await take(two, ours(two.lineIds[0]!, 'SEED-SN-0003'))).moves).toMatchObject([{ reason: 'CUSTOMER_RETURN', order: workOrderId }])
    expect([await ready(), ...(await mayPack('SEED-SN-0002', 'SEED-SN-0003'))]).toEqual([0, false, false])
    await good()
    expect([await ready(), ...(await mayPack('SEED-SN-0002', 'SEED-SN-0003'))]).toEqual([1, false, false])
    await move('SCRAP', holdId, null)
    expect([await ready(), ...(await mayPack('SEED-SN-0002', 'SEED-SN-0003'))]).toEqual([1, true, true])
  })

  it('two numbers wait and Quality names the good one: that one is packed at once, the other one waits on; also over the shelf of the second quality', async () => {
    const cameWith = async (lineId: string) => (await admin<{ id: string; garmentSerial: string }>(`SELECT id, "garmentSerial" FROM "StockMove" WHERE "idempotencyKey" = $1`, [`return-line:${lineId}:1`]))[0]!
    const [one, two] = [await arrived(1), await arrived(1)]
    await take(one, ours(one.lineIds[0]!, 'SEED-SN-0002'))
    await take(two, ours(two.lineIds[0]!, 'SEED-SN-0003'))
    const [first, second] = [await cameWith(one.lineIds[0]!), await cameWith(two.lineIds[0]!)]
    expect([first.garmentSerial, second.garmentSerial]).toEqual(['SEED-SN-0002', 'SEED-SN-0003'])
    await move('TRANSFER', holdId, schedule.finishedLocationId, 1, siteA, null, second.id)
    expect([await ready(), ...(await mayPack('SEED-SN-0002', 'SEED-SN-0003'))]).toEqual([1, false, true])
    // Two of second quality; the later one was called good all the same: only that one is free.
    const [shelf] = await admin<{ id: string }>(`SELECT id FROM "Location" WHERE "siteId" = $1 AND kind::text IN ('WAREHOUSE', 'ZONE', 'BIN', 'BULK', 'PICK_FACE') AND status = 'ACTIVE' ORDER BY code LIMIT 1`, [siteA])
    await move('TRANSFER', holdId, shelf!.id, 1, siteA, null, first.id)
    const three = await arrived(1)
    await take(three, ours(three.lineIds[0]!, 'SEED-SN-0003'))
    const third = await cameWith(three.lineIds[0]!)
    await move('TRANSFER', holdId, shelf!.id, 1, siteA, null, third.id)
    expect(await mayPack('SEED-SN-0002', 'SEED-SN-0003')).toEqual([false, false])
    await move('TRANSFER', shelf!.id, schedule.finishedLocationId, 1, siteA, null, third.id)
    expect(await mayPack('SEED-SN-0002', 'SEED-SN-0003')).toEqual([false, true])
    await move('TRANSFER', shelf!.id, schedule.finishedLocationId, 1, siteA, null, first.id)
    expect([await ready(), ...(await mayPack('SEED-SN-0002', 'SEED-SN-0003'))]).toEqual([2, true, true])
    await move('SCRAP', schedule.finishedLocationId, null)
  })

  it('that a count took off here while others lie at another site: the person says if it is one of those', async () => {
    const far = { id: newId() }
    await force(`INSERT INTO "Site" SELECT (jsonb_populate_record(NULL::"Site", to_jsonb(s) || jsonb_build_object('id', $1::text, 'code', 'FAR'))).* FROM "Site" s WHERE s.id = $2`, [far.id, siteA])
    const place = newId()
    await force(`INSERT INTO "Location" SELECT (jsonb_populate_record(NULL::"Location", to_jsonb(l) || jsonb_build_object('id', $1::text, 'siteId', $2::text, 'code', 'FAR-FG'))).* FROM "Location" l WHERE l.id = $3`, [place, far.id, schedule.finishedLocationId])
    await move('ADJUSTMENT', schedule.finishedLocationId, null)
    await move('TRANSFER', null, place, 40, far.id)
    const row = await arrived(1)
    const line = (counted?: boolean) => ours(row.lineIds[0]!, 'SEED-SN-0002', counted === undefined ? {} : { counted })
    expect(await asked(row, line())).toMatchObject({ refusal: 'COUNTED', asksCounted: true, number: 'SEED-SN-0002' })
    expect(await asked(row, line(true))).toMatchObject({ refusal: 'OTHER_SITE' })
    expect(await asked(row, line(false))).toMatchObject({ refusal: null, way: 'NEW' })
    await move('ADJUSTMENT', null, schedule.finishedLocationId)
    await force(`DELETE FROM "StockMove" WHERE "toLocationId" = $1`, [place])
    await force(`DELETE FROM "Location" WHERE id = $1`, [place])
    await force(`DELETE FROM "Site" WHERE id = $1`, [far.id])
  })

  it('that is packed for somebody: out of that box first; the shipment is named to who may see it', async () => {
    const row = await arrived(1)
    const [line] = await admin<{ id: string; number: string }>(`SELECT l.id, s.number FROM "ShipmentLine" l JOIN "Shipment" s ON s.id = l."shipmentId" WHERE s.id = $1`, [shipmentId()])
    await serialIs('SEED-SN-0003', 'RELEASED', line!.id)
    expect(await asked(row, ours(row.lineIds[0]!, 'SEED-SN-0003'))).toMatchObject({ refusal: 'PACKED', shipment: line!.number })
    expect(await asked(row, ours(row.lineIds[0]!, 'SEED-SN-0003'), ['shipping.view'])).toMatchObject({ refusal: 'PACKED', shipment: null })
  })
})

describe('a garment that left', () => {
  it('to them, or to another customer: it is not ours, and nothing moves', async () => {
    const row = await arrived(1)
    const before = await books()
    const [line] = await admin<{ id: string; order: string }>(`SELECT l.id, o.number AS order FROM "ShipmentLine" l JOIN "SalesOrderLine" ol ON ol.id = l."salesOrderLineId" JOIN "SalesOrder" o ON o.id = ol."orderId" WHERE l."shipmentId" = $1`, [shipmentId()])
    await serialIs('SEED-SN-0003', 'SHIPPED', line!.id)
    expect(await asked(row, ours(row.lineIds[0]!, 'SEED-SN-0003'))).toMatchObject({ refusal: 'SOLD_TO_THEM', order: line!.order })
    const [somebody] = await admin<{ id: string }>(`SELECT id FROM "Party" WHERE "tenantId" = $1 AND id <> $2 AND 'CUSTOMER' = ANY(roles::text[]) ORDER BY id LIMIT 1`, [T, P1])
    const other = await arrivedFrom(somebody!.id, 1)
    expect(await asked(other, ours(other.lineIds[0]!, 'SEED-SN-0003'))).toMatchObject({ refusal: 'SOLD_TO_OTHER', order: line!.order })
    expect(await asked(other, ours(other.lineIds[0]!, 'SEED-SN-0003'), ['orders.view'])).toMatchObject({ refusal: 'SOLD_TO_OTHER', order: null })
    expect(await books()).toEqual(before)
  })
})

describe('a garment that was never passed, or whose number is void', () => {
  it('goes into quarantine; only the first counts for its work order, and neither is ready to ship', async () => {
    await serialIs('SEED-SN-0003', 'VOID')
    const before = { ready: await ready(), report: await canReport(), books: await books() }
    const made = await arrived(1)
    expect((await take(made, ours(made.lineIds[0]!, 'SEED-SN-0001'))).moves).toEqual([{ reason: 'CUSTOMER_RETURN', from: null, to: holdId, order: workOrderId, quantity: 1 }])
    // It takes no place of a released one: as many can be reported finished as before.
    expect(await canReport()).toBe(before.report)
    const dead = await arrived(1)
    expect((await take(dead, ours(dead.lineIds[0]!, 'SEED-SN-0003'))).moves).toEqual([{ reason: 'CUSTOMER_RETURN', from: null, to: holdId, order: null, quantity: 1 }])
    expect(await books()).toEqual({ all: before.books.all + 2, held: 2 })
    // A number that Quality settled before does not wait again because another one like it does.
    expect(await mayPack('SEED-SN-0001', 'SEED-SN-0002')).toEqual([false, true])
    expect(await ready()).toBe(before.ready)
  })
})

describe('only a code stands there', () => {
  it('the person says if the stock counts it: yes moves it off the shelf, no brings it in, and nothing is kept as a number', async () => {
    const before = await books()
    const two = await arrived(2)
    expect(await asked(two, ours(two.lineIds[0]!, SKU))).toMatchObject({ refusal: 'COUNTED', asksCounted: true })
    expect(await asked(two, ours(two.lineIds[0]!, SKU, { counted: true }))).toMatchObject({ refusal: 'NOT_ON_SHELF', onShelves: 1 })
    expect(await take(two, ours(two.lineIds[0]!, SKU, { counted: false }))).toEqual({ garmentSerial: null, garmentBatch: null, moves: [{ reason: 'CUSTOMER_RETURN', from: null, to: holdId, order: null, quantity: 2 }] })
    expect(await books()).toEqual({ all: before.all + 2, held: before.held + 2 })
    const one = await arrived(1)
    expect((await take(one, ours(one.lineIds[0]!, SKU, { counted: true }))).moves).toEqual([{ reason: 'TRANSFER', from: schedule.finishedLocationId, to: holdId, order: null, quantity: 1 }])
    expect(await books()).toEqual({ all: before.all + 2, held: before.held + 3 })
  })
})

describe("the card of a basket, which says a size and no number", () => {
  const card = async () => {
    const { leftOut, unknown } = await officeCaller().withClient((client) => cardNumbers(client as never, cellId()))
    return [[...leftOut].sort(), unknown]
  }
  const brought = async (lineId: string) => (await admin<{ id: string }>(`SELECT id FROM "StockMove" WHERE "idempotencyKey" = $1`, [`return-line:${lineId}:1`]))[0]!.id
  const last = async () => (await admin<{ id: string }>(`SELECT id FROM "StockMove" WHERE "idempotencyKey" LIKE 'test.move:%' ORDER BY "createdAt" DESC LIMIT 1`))[0]!.id

  it('leaves out each number that waits or was scrapped, one for one, and stops only for a garment whose number nobody knows', async () => {
    // From here on: none of what the tests before moved.
    await force(`DELETE FROM "StockMove" WHERE "itemId" IN (SELECT i.id FROM "Item" i JOIN "Variant" v ON v.id = i."variantId" WHERE v.sku = $1 AND v."tenantId" = $2)`, [SKU, T])
    await force(`UPDATE "ReturnLine" SET disposition = 'RETURN_UNCHANGED', "garmentSerial" = NULL WHERE disposition = 'OURS' AND "tenantId" = $1`, [T])
    for (const serial of ['SEED-SN-0002', 'SEED-SN-0003']) await serialIs(serial, 'RELEASED')
    expect([await card(), await ready()]).toEqual([[[], null], 2])
    const [two, three] = [await arrived(1), await arrived(1)]
    await take(two, ours(two.lineIds[0]!, 'SEED-SN-0002'))
    await move('SCRAP', holdId, null, 1, siteA, null, await brought(two.lineIds[0]!))
    // The only one was scrapped: nothing waits, and the card works for the others.
    expect([await card(), await ready(), ...(await mayPack('SEED-SN-0002', 'SEED-SN-0003'))]).toEqual([[['SEED-SN-0002'], null], 1, false, true])
    const scrap = await last()
    // One scrapped, another one waits: both stay out.
    await take(three, ours(three.lineIds[0]!, 'SEED-SN-0003'))
    expect([await card(), await ready()]).toEqual([[['SEED-SN-0002', 'SEED-SN-0003'], null], 0])
    // The scrap was a mistake: it waits again.
    await move('SCRAP', null, holdId, 1, siteA, scrap)
    expect([await card(), ...(await mayPack('SEED-SN-0002'))]).toEqual([[['SEED-SN-0002', 'SEED-SN-0003'], null], false])
    // Both are good.
    await good(2)
    expect([await card(), await ready()]).toEqual([[[], null], 2])
    // It comes once more, and that arrival is taken back: the one of before is still the last one, also when a hand puts it back.
    const once = await arrived(1)
    await take(once, ours(once.lineIds[0]!, 'SEED-SN-0002'))
    expect([await card(), await ready()]).toEqual([[['SEED-SN-0002'], null], 1])
    await move('TRANSFER', holdId, schedule.finishedLocationId, 1, siteA, await brought(once.lineIds[0]!))
    expect([await card(), await ready()]).toEqual([[[], null], 2])
    await move('TRANSFER', schedule.finishedLocationId, holdId)
    expect([await card(), await ready()]).toEqual([[['SEED-SN-0002', 'SEED-SN-0003'], 'WAITS'], 1])
    await good()
    expect([await card(), await ready()]).toEqual([[[], null], 2])
    // A parcel from before the numbers were kept: the card stops while its garment waits, and also when it was scrapped without its number.
    await force(`INSERT INTO "StockMove" SELECT (jsonb_populate_record(NULL::"StockMove", to_jsonb(m) || jsonb_build_object('id', $1::text, 'idempotencyKey', $2::text, 'reason', 'ADJUSTMENT', 'returnLineId', NULL, 'returnPartyId', NULL, 'garmentSerial', NULL, 'createdAt', clock_timestamp()))).* FROM "StockMove" m WHERE m."idempotencyKey" = $3`, [newId(), `shipping.carrierReturnHeld:${newId()}:1`, `return-line:${two.lineIds[0]!}:1`])
    expect(await card()).toEqual([[], 'WAITS'])
    await move('SCRAP', holdId, null)
    expect(await card()).toEqual([[], 'SCRAPPED'])
    await move('SCRAP', null, holdId, 1, siteA, await last())
    // That one and a numbered one wait; one is called good, one is scrapped, and nobody said which: the card takes no number that may be the scrapped one.
    const four = await arrived(1)
    await take(four, ours(four.lineIds[0]!, 'SEED-SN-0003'))
    await good()
    await move('SCRAP', holdId, null)
    expect(await card()).toEqual([['SEED-SN-0003'], 'SCRAPPED'])
    await move('SCRAP', null, holdId, 1, siteA, await last())
    await good()
    expect(await card()).toEqual([[], null])
    // One of ours came back under its item code only: its number is released, and nobody knows it.
    const code = await arrived(1)
    await take(code, ours(code.lineIds[0]!, SKU, { counted: false }))
    expect(await card()).toEqual([[], 'WAITS'])
    await good()
    expect(await card()).toEqual([[], null])
  })

  it('a good one put back into quarantine by hand is not ready to ship; scrapped there, it never is again', async () => {
    const before = await ready()
    await move('TRANSFER', schedule.finishedLocationId, holdId)
    expect([await ready(), (await card())[1]]).toEqual([before - 1, 'WAITS'])
    await good()
    expect([await ready(), (await card())[1]]).toEqual([before, null])
    await move('TRANSFER', schedule.finishedLocationId, holdId)
    await move('SCRAP', holdId, null)
    expect(await ready()).toBe(before - 1)
    // Which one it was, nobody said (the one without a number can be it, too): the card takes none, and each garment in the hand is packed by its own number.
    expect((await card())[1]).toBe('SCRAPPED')
    expect([(await card())[0], await mayPack('SEED-SN-0002', 'SEED-SN-0003')]).toEqual([['SEED-SN-0002', 'SEED-SN-0003'], [true, true]])
  })

  it('two work orders made the same size: what a hand took off the shelf and scrapped before holds back nothing that came back later', async () => {
    // Five of them lie on the shelf, and nothing else ever moved.
    const [five] = await admin<{ id: string }>(`SELECT m.id FROM "StockMove" m JOIN "Item" i ON i.id = m."itemId" JOIN "Variant" v ON v.id = i."variantId" WHERE v.sku = $1 AND m."tenantId" = $2 ORDER BY m.id DESC LIMIT 1`, [SKU, T])
    await force(`DELETE FROM "StockMove" WHERE id <> $1 AND "itemId" = (SELECT "itemId" FROM "StockMove" WHERE id = $1)`, [five!.id])
    await force(`UPDATE "StockMove" SET reason = 'OPENING', "fromLocationId" = NULL, "toLocationId" = $2, quantity = 5, "baseQuantity" = 5, "workOrderId" = NULL, "returnLineId" = NULL, "returnPartyId" = NULL, "garmentSerial" = NULL, "ofMoveId" = NULL, "reversalOfId" = NULL, "idempotencyKey" = 'test.open:five' WHERE id = $1`, [five!.id, schedule.finishedLocationId])
    await force(`UPDATE "ReturnLine" SET disposition = 'RETURN_UNCHANGED', "garmentSerial" = NULL WHERE disposition = 'OURS' AND "tenantId" = $1`, [T])
    // Another work order of the same jacket made one of them; it is found broken, put into quarantine by hand, and scrapped.
    const other = { order: newId(), cell: newId() }
    await force(`INSERT INTO "WorkOrder" SELECT (jsonb_populate_record(NULL::"WorkOrder", to_jsonb(w) || jsonb_build_object('id', $1::text, 'number', 'SEED-WO-OTHER', 'batchNumber', 'SEED-BT-OTHER'))).* FROM "WorkOrder" w WHERE w.id = $2`, [other.order, workOrderId])
    await force(`INSERT INTO "WorkOrderSize" SELECT (jsonb_populate_record(NULL::"WorkOrderSize", to_jsonb(c) || jsonb_build_object('id', $1::text, 'workOrderId', $2::text))).* FROM "WorkOrderSize" c WHERE c.id = $3`, [other.cell, other.order, cellId()])
    await move('PRODUCTION_RECEIPT', null, schedule.finishedLocationId)
    await force(`UPDATE "StockMove" SET "workOrderId" = $2 WHERE id = $1`, [await last(), other.order])
    await move('TRANSFER', schedule.finishedLocationId, holdId)
    await move('SCRAP', holdId, null)
    expect([await ready(), await card()]).toEqual([2, [[], null]])
    // Two months later one of ours comes back, and it is good: all of its work order's garments are ready to ship.
    const later = await arrived(1)
    await take(later, ours(later.lineIds[0]!, 'SEED-SN-0002'))
    expect(await ready()).toBe(1)
    await good()
    expect([await ready(), await card(), ...(await mayPack('SEED-SN-0002'))]).toEqual([2, [[], null], true])
    // One that a hand puts there after it can be it: then one less is ready, also when it is scrapped.
    await move('TRANSFER', schedule.finishedLocationId, holdId)
    expect(await ready()).toBe(1)
    await move('SCRAP', holdId, null)
    expect(await ready()).toBe(1)
  })
})
