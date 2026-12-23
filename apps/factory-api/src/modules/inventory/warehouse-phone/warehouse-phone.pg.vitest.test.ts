import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { A, PHONE_SESSION, RACK, warehouseWorld, ZIP, type Json, type WarehouseWorld } from './testing/world'
// This file fixes its clock on a day of the seeds' story, so it runs the seeds as written (seed-calendar).
await vi.hoisted(async () => (await import('@nexus/factory-db/testing')).seedsAsWritten())

/**
 * The warehouse on a person's own phone, on the local stack: a throwaway PostgreSQL 17 database from the migrations (row-level security, the
 * floor's column grants and the guards are real), the app's real routes, the world of ./testing/world.
 */

let w: WarehouseWorld
const admin = <T = Json>(sql: string, values: unknown[] = []) => w.admin<T>(sql, values)
const call: WarehouseWorld['call'] = (...args) => w.call(...args)
const ok: WarehouseWorld['ok'] = (...args) => w.ok(...args)
const home: WarehouseWorld['home'] = (...args) => w.home(...args)
const rowOf: WarehouseWorld['rowOf'] = (...args) => w.rowOf(...args)
const adjust: WarehouseWorld['adjust'] = (...args) => w.adjust(...args)
const missingZips: WarehouseWorld['missingZips'] = (...args) => w.missingZips(...args)
const session = () => w.session()

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-16T09:00:00.000Z'), shouldAdvanceTime: true })
  w = await warehouseWorld('warehouse_phone')
}, 900_000)

afterAll(async () => {
  await w?.close()
  vi.useRealTimers()
}, 60_000)

describe('"I am at the warehouse"', { timeout: 120_000 }, () => {
  it('clears the department and the station of before, and a department picked ends it', async () => {
    const [department] = await admin<{ id: string }>(`SELECT id FROM "Department" WHERE "tenantId" = $1 AND "workCentreKind" = 'CUTTING' AND status = 'ACTIVE' LIMIT 1`, [A.tenant])
    expect(department).toBeDefined()
    if (department) {
      await ok('phone', 'POST', '/floor/session/department', { departmentId: department.id }, 200)
      expect(await session()).toMatchObject({ d: department.id, w: false })
    }
    expect(await ok('phone', 'POST', '/floor/session/warehouse', {}, 200)).toEqual({ atWarehouse: true })
    expect(await session()).toEqual({ d: null, s: null, w: true })
    expect(await ok('phone', 'GET', '/floor/session/warehouse')).toEqual({ atWarehouse: true, lastTime: false })
    expect(await ok('second', 'GET', '/floor/session/warehouse')).toEqual({ atWarehouse: false, lastTime: false })
    if (department) {
      await ok('phone', 'POST', '/floor/session/department', { departmentId: department.id }, 200)
      expect(await session()).toMatchObject({ d: department.id, w: false })
      await ok('phone', 'POST', '/floor/session/warehouse', {}, 200)
      expect(await session()).toEqual({ d: null, s: null, w: true })
    }
  })

  it('a new session opens on the warehouse when they stood there last time; that is no place said today: a call for help still asks', async () => {
    await admin(`UPDATE "FloorSession" SET "departmentId" = NULL, "stationId" = NULL, "atWarehouse" = false WHERE id = $1`, [PHONE_SESSION])
    const before = async (hoursAgo: number, warehouse: boolean, departmentId: string | null) => {
      const id = newId()
      await admin(`INSERT INTO "FloorSession" SELECT (jsonb_populate_record(NULL::"FloorSession", to_jsonb(s) || jsonb_build_object('id', $1::text, 'tokenHash', md5($1::text) || md5($1::text), 'startedAt', s."startedAt" - make_interval(hours => $2::int), 'lastSeenAt', s."startedAt" - make_interval(hours => $2::int), 'endedAt', s."startedAt" - make_interval(hours => $2::int), 'endReason', 'SIGNED_OUT', 'atWarehouse', $3::boolean, 'departmentId', $4::text))).* FROM "FloorSession" s WHERE s.id = $5`, [id, hoursAgo, warehouse, departmentId, PHONE_SESSION])
      return id
    }
    const read = () => ok('phone', 'GET', '/floor/session/warehouse')
    expect(await read()).toEqual({ atWarehouse: false, lastTime: false })
    const made = [await before(24, true, null)]
    expect(await read()).toEqual({ atWarehouse: false, lastTime: true })
    // Never written as said: whoever runs to a hurt person asks where they are.
    expect(await session()).toEqual({ d: null, s: null, w: false })
    const { call: hurt } = await ok('phone', 'POST', '/production/calls/station', { code: 'SAFETY', clientEventId: `asks-${w.nextKey()}` }, 201)
    expect((await admin<{ place: string | null }>('SELECT place FROM "HelpCall" WHERE id = $1', [hurt.id]))[0]!.place).toBeNull()
    await ok('phone', 'POST', `/production/calls/station/${hurt.id}/cancel`, {}, 200)
    // They worked in a department after that: the warehouse is not their last place any more.
    const [department] = await admin<{ id: string }>(`SELECT id FROM "Department" WHERE "tenantId" = $1 AND "workCentreKind" = 'CUTTING' AND status = 'ACTIVE' LIMIT 1`, [A.tenant])
    made.push(await before(12, false, department!.id))
    expect(await read()).toEqual({ atWarehouse: false, lastTime: false })
    await admin(`DELETE FROM "FloorSession" WHERE id = ANY($1::uuid[])`, [made])
    await ok('phone', 'POST', '/floor/session/warehouse', {}, 200)
  })

  it('the database never lets the mark stand beside a station', async () => {
    await expect(admin(`UPDATE "FloorSession" SET "stationId" = (SELECT id FROM "Station" WHERE "siteId" = $2 LIMIT 1) WHERE id = $1`, [PHONE_SESSION, A.siteA1])).rejects.toThrow(/FloorSession_one_place/)
  })

  it('a person hurt there: the call goes out at once and says "Warehouse", never the table of before; the call stays where the hurt person is and says where who called went', async () => {
    const [department] = await admin<{ id: string }>(`SELECT id FROM "Department" WHERE "tenantId" = $1 AND "workCentreKind" = 'CUTTING' AND status = 'ACTIVE' LIMIT 1`, [A.tenant])
    await ok('phone', 'POST', '/floor/session/department', { departmentId: department!.id }, 200)
    await ok('phone', 'POST', '/floor/session/warehouse', {}, 200)
    const placeOf = async (id: string) => (await admin<{ place: string | null; elsewhere: boolean; caller: string | null }>('SELECT place, "standsElsewhere" AS elsewhere, "callerPlace" AS caller FROM "HelpCall" WHERE id = $1', [id]))[0]!
    const { call: hurt } = await ok('phone', 'POST', '/production/calls/station', { code: 'SAFETY', clientEventId: `hurt-${w.nextKey()}` }, 201)
    const place = await placeOf(hurt.id)
    expect(place.elsewhere).toBe(true)
    expect(['Warehouse', 'Magazzino']).toContain(place.place)
    await ok('phone', 'POST', '/floor/session/department', { departmentId: department!.id }, 200)
    // Who called may run on for help: whoever comes still goes to the warehouse.
    const away = await placeOf(hurt.id)
    expect(away.place).toBe(place.place)
    expect(away.caller).toEqual(expect.any(String))
    expect(away.caller).not.toBe(place.place)
    await ok('phone', 'POST', '/floor/session/warehouse', {}, 200)
    expect(await placeOf(hurt.id)).toEqual({ place: place.place, elsewhere: true, caller: null })
    await ok('phone', 'POST', `/production/calls/station/${hurt.id}/cancel`, {}, 200)
  })

  it('REFUSED: a shared tablet, a person who gives, receives and moves nothing, the office', async () => {
    expect((await call('tablet', 'POST', '/floor/session/warehouse', {})).statusCode).toBe(403)
    expect((await call('sewer', 'POST', '/floor/session/warehouse', {})).statusCode).toBe(403)
    expect((await call('office', 'POST', '/floor/session/warehouse', {})).statusCode).toBe(403)
  })
})

describe('what now?', { timeout: 120_000 }, () => {
  it('work that waits for material is there by itself, and what is short is said by name', async () => {
    const answer = await home()
    expect(answer.unread).toEqual([])
    expect(rowOf(answer)).toMatchObject({ number: 'SEED-WO-0001', nothingHere: false })
    expect(missingZips(answer)).toMatchObject({ name: 'Seed zip black, 60 cm', quantity: '21.0000', uom: 'PCS' })
  })

  it('stock on a shelf counts as here; the same on hold does not', async () => {
    await adjust(RACK, '12')
    expect(missingZips(await home())).toMatchObject({ quantity: '9.0000' })
    await adjust(A.hold, '30')
    expect(missingZips(await home())).toMatchObject({ quantity: '9.0000' })
    await adjust(RACK, '9')
    expect(missingZips(await home())).toBeUndefined()
  })

  it('given by one scan, sent twice under one key: once; the row then waits for one thing less', async () => {
    const things = rowOf(await home())!.things as number
    const give = { itemId: ZIP, quantity: '21', fromLocationId: RACK }
    const first = await ok('phone', 'POST', `/inventory/picking/work-orders/${A.workOrder}/issue`, give, 201, 'same-scan')
    const again = await ok('phone', 'POST', `/inventory/picking/work-orders/${A.workOrder}/issue`, give, 201, 'same-scan')
    expect(again.issue.id).toBe(first.issue.id)
    expect(rowOf(await home())!.things).toBe(things - 1)
    // Taken back by who did it, on their own phone, while it is fresh; never by somebody else.
    expect([403, 404, 409]).toContain((await call('second', 'POST', `/inventory/now/acts/${first.issue.id}/back`, {})).statusCode)
    await ok('phone', 'POST', `/inventory/now/acts/${first.issue.id}/back`, {}, 200)
    expect(rowOf(await home())!.things).toBe(things)
  })

  it('two people scan the same hide at the same moment: one gives it, the other reads a refusal', async () => {
    const both = await Promise.all(['phone', 'second'].map((who) => call(who, 'POST', `/inventory/picking/work-orders/${A.workOrder}/issue`, { hideId: A.hide2 })))
    expect(both.map((answer) => answer.statusCode).sort(), both.map((answer) => answer.body).join('\n')).toEqual([201, 409])
  })

  it('NO PRICE, NO COST, NO CUSTOMER in the answer', async () => {
    const text = JSON.stringify(await home())
    expect(text).not.toMatch(/cost|price|amount|currency|eur/i)
    const [brand] = await admin<{ legalName: string; tradeName: string | null; code: string | null }>(`SELECT "legalName", "tradeName", code FROM "Party" WHERE id = $1`, [A.brand])
    for (const word of [brand!.legalName, brand!.tradeName, A.brand]) if (word) expect(text).not.toContain(word)
  })

  it('another site and another company see nothing of it; the office has its own page', async () => {
    expect(rowOf(await home('otherSite'))).toBeUndefined()
    expect(rowOf(await home('otherTenant'))).toBeUndefined()
    expect((await call('office', 'GET', '/inventory/warehouse-phone')).statusCode).toBe(403)
  })

  it('a part a person may not do is not there', async () => {
    expect(await home('sewer')).toMatchObject({ give: null, comesIn: null, putAway: null, send: null, count: null, calls: null })
    // Nobody but who gives, receives or moves material reads the calls with their words, also while one is open.
    const [type] = await admin<{ id: string }>(`SELECT id FROM "HelpCallType" WHERE "siteId" = $1 AND kind = 'MATERIAL' LIMIT 1`, [A.siteA1])
    const { call: raised } = await ok('tablet', 'POST', '/production/calls/station', { typeId: type!.id, clientEventId: `wall-${w.nextKey()}`, workOrderId: A.workOrder, note: 'only for the warehouse', reasonCode: 'MATERIAL_SHORT' }, 201)
    expect(JSON.stringify(await home('sewer'))).not.toContain('only for the warehouse')
    expect(JSON.stringify(await home())).toContain('only for the warehouse')
    await ok('tablet', 'POST', `/production/calls/station/${raised.id}/cancel`, {}, 200)
  })
})

describe('a worker waits for material', { timeout: 120_000 }, () => {
  const raise = async (over: Json = {}) => {
    const [row] = await admin<{ id: string }>(`SELECT id FROM "HelpCallType" WHERE "siteId" = $1 AND kind = 'MATERIAL' LIMIT 1`, [A.siteA1])
    return ok('tablet', 'POST', '/production/calls/station', { typeId: row!.id, clientEventId: `call-${w.nextKey()}`, workOrderId: A.workOrder, note: 'zip 60', reasonCode: 'MATERIAL_SHORT', ...over }, 201)
  }

  it('raised on an own phone: the department its sender stands in, by its look, so each phone says it in its own language', async () => {
    const [department] = await admin<{ id: string }>(`SELECT id FROM "Department" WHERE "tenantId" = $1 AND "workCentreKind" = 'CUTTING' AND status = 'ACTIVE' LIMIT 1`, [A.tenant])
    await ok('phone', 'POST', '/floor/session/department', { departmentId: department!.id }, 200)
    const [type] = await admin<{ id: string }>(`SELECT id FROM "HelpCallType" WHERE "siteId" = $1 AND kind = 'MATERIAL' LIMIT 1`, [A.siteA1])
    const { call: raised } = await ok('phone', 'POST', '/production/calls/station', { typeId: type!.id, clientEventId: `own-${w.nextKey()}`, workOrderId: A.workOrder, reasonCode: 'MATERIAL_SHORT' }, 201)
    expect((await home()).calls.find((entry: Json) => entry.id === raised.id).department).toMatchObject({ id: department!.id })
    await ok('phone', 'POST', `/production/calls/station/${raised.id}/cancel`, {}, 200)
  })

  it('is read at the warehouse with the place and the words; when material went there, the row says when', async () => {
    const { call: raised } = await raise()
    const row = (await home()).calls.find((entry: Json) => entry.id === raised.id)
    expect(row).toMatchObject({ words: 'zip 60', reason: 'MATERIAL_SHORT', workOrderId: A.workOrder, givenAt: null, coming: false })
    expect(row.place.length).toBeGreaterThan(0)
    await ok('phone', 'POST', `/inventory/picking/work-orders/${A.workOrder}/issue`, { itemId: ZIP, quantity: '2', fromLocationId: RACK })
    expect((await home()).calls.find((entry: Json) => entry.id === raised.id).givenAt).not.toBeNull()
    // Another site hears nothing of it, and nobody at the warehouse may answer it.
    expect((await home('otherSite')).calls).toEqual([])
    expect((await call('phone', 'POST', `/production/calls/${raised.id}/on-the-way`, {})).statusCode).toBeGreaterThanOrEqual(400)
  })
})

describe('a hide with a hole', { timeout: 120_000 }, () => {
  it('is written on the hide for who cuts it and for the office, once a day; who said it takes it back', async () => {
    const at = `/inventory/warehouse-phone/hides/${A.hide2}/hole`
    const defects = async () => (await w.admin<{ d: string | null }>('SELECT defects AS d FROM "Hide" WHERE id = $1', [A.hide2]))[0]!.d
    const before = await defects()
    const said = await w.ok('phone', 'POST', at, undefined, 200)
    expect(said.defects).toMatch(/(Buco|Hole) \(/)
    expect(await defects()).toBe(said.defects)
    if (before) expect(said.defects).toContain(before)
    // Said twice: one hole.
    expect((await w.ok('phone', 'POST', at, undefined, 200)).defects).toBe(said.defects)
    expect((await w.call('second', 'POST', `${at}/back`)).statusCode).toBe(409)
    expect((await w.ok('phone', 'POST', `${at}/back`, undefined, 200)).defects).toBe(before)
    expect(await defects()).toBe(before)
    // Taken back already: nothing more to take back.
    expect((await w.call('phone', 'POST', `${at}/back`)).statusCode).toBe(409)
    expect((await w.call('sewer', 'POST', at)).statusCode).toBe(403)
    expect((await w.call('otherSite', 'POST', at)).statusCode).toBe(404)
    expect((await w.call('otherTenant', 'POST', at)).statusCode).toBe(404)
  })
})
