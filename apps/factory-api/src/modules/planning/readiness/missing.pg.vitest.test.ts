import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduction } from '../../../../../../packages/factory-db/seed/production'
import { seed as seedSubcontract } from '../../../../../../packages/factory-db/seed/subcontract'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import type { SiteRow } from '../store'
import { livePlanOf } from './service'
import { missingFor, stockNeedsOf, type MissingAnswer, type MissingRow } from './missing'
// This file fixes its clock on a day of the seeds' story, so it runs the seeds as written (seed-calendar).
await vi.hoisted(async () => (await import('@nexus/factory-db/testing')).seedsAsWritten())

/**
 * What is missing for an order, on the local stack: a throwaway PostgreSQL 17 database from the migrations, read with the runtime login (its
 * row-level security is real), the seeds up to production and the app's real routes for the writes between two reads. The seeds' black
 * leather: SEED-SO-0002 (4 Dec, partly on SEED-WO-0001 with 53.2 ft² given) and SEED-SO-0001 (18 Dec), one hide of 51.8 ft² here, 315 ft² of
 * SEED-PO-0001 confirmed for 13 Nov; its red leather lies nowhere and nobody ordered it. Every name and number is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/planning/readiness/missing`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let site: SiteRow

const NS = 'missing'
const idOf = (key: string) => seedUuid(NS, key)
const A = {
  tenant: idOf('tenant'),
  actor: idOf('actor'),
  companyA: idOf('company:A'),
  siteA1: idOf('site:A1'),
  supplier: idOf('party:P2'),
  lining: idOf('product:item:lining'),
  liningGRY: idOf('product:item-colour:lining:GRY'),
  leather: idOf('product:item:leather'),
  leatherBLK: idOf('product:item-colour:leather:BLK'),
  leatherRED: idOf('product:item-colour:leather:RED'),
  jkt01: idOf('product:style:JKT-01'),
  jkt01Rev: idOf('product:revision:JKT-01:1'),
  hide2: idOf('inventory:hide:H2'),
}
const permissions: Permission[] = ['planning.view', 'inventory.stock.view', 'inventory.reserve', 'inventory.issue', 'inventory.reverse', 'workorders.view']
const SESSION: SessionContext = { audience: 'office', tenantId: A.tenant, actorId: A.actor, grants: [{ permissions, companies: 'all', sites: 'all', parties: 'all' }] }

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const run = randomBytes(4).toString('hex')
let keys = 0
async function post(url: string, payload: unknown, status: number): Promise<Json> {
  const response = await app.inject({ method: 'POST', url, headers: { 'x-test-session': 'me', 'idempotency-key': `missing-${run}-${++keys}` }, payload: payload as object })
  expect(response.statusCode, response.body).toBe(status)
  return response.json() as Json
}
const get = async (url: string): Promise<Json> => {
  const response = await app.inject({ method: 'GET', url, headers: { 'x-test-session': 'me' } })
  expect(response.statusCode, response.body).toBe(200)
  return response.json() as Json
}
const inOffice = <T>(work: Parameters<typeof database.withScope<T>>[1]) => database.withScope({ audience: 'office', tenantId: A.tenant, actorId: A.actor }, work)
const idOfNumber = async (table: 'SalesOrder' | 'WorkOrder', number: string) => (await admin<{ id: string }>(`SELECT id FROM "${table}" WHERE "tenantId" = $1 AND number = $2`, [A.tenant, number]))[0]!.id
const ask = (what: Parameters<typeof missingFor>[2]): Promise<MissingAnswer[]> => inOffice((client) => missingFor(client, site, what))
const of = (answer: MissingAnswer, itemId: string, colourId: string | null): MissingRow => {
  const row = answer.materials.find((entry) => entry.itemId === itemId && entry.itemColourId === colourId)
  expect(row, `the order needs no ${itemId}`).toBeDefined()
  return row!
}
const n = (value: string) => Math.round(Number(value) * 10_000)
/** What always holds: needed = given + there + missing, and missing = on its way + still to order. */
const adds = (row: MissingRow) => {
  expect(n(row.given) + n(row.there) + n(row.missing), JSON.stringify(row)).toBe(n(row.needed))
  expect(n(row.onTheWay) + n(row.toOrder), JSON.stringify(row)).toBe(n(row.missing))
}

let first = ''
let second = ''
let workOrder = ''

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-13T09:00:00.000Z'), shouldAdvanceTime: true })
  db = await migratedDatabase('missing')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: NS })
  await seedProduction({ db: database, namespace: NS })
  await seedNumbering({ db: database, namespace: NS })
  site = await inOffice((client) => client.site.findUniqueOrThrow({ where: { id: A.siteA1 }, select: { id: true, companyId: true, code: true, name: true, kind: true, status: true, timezone: true } }))
  first = await idOfNumber('SalesOrder', 'SEED-SO-0002')
  second = await idOfNumber('SalesOrder', 'SEED-SO-0001')
  workOrder = await idOfNumber('WorkOrder', 'SEED-WO-0001')
  app = await buildApp({ environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET }, { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator(() => SESSION) })
}, 900_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
  vi.useRealTimers()
}, 60_000)

describe('what is missing for an order, from the database', () => {
  it('an order whose garments have no released list of materials says so, never "nothing is missing"', async () => {
    const [answer] = await ask({ orderIds: [second] })
    expect(answer).toMatchObject({ orderId: second, workOrderId: null, planned: false, enough: false, comesOn: null, materials: [] })
    await admin(`UPDATE "Style" SET status = 'ACTIVE' WHERE id = $1`, [A.jkt01])
    await admin(`UPDATE "StyleRevision" SET status = 'RELEASED', "releasedAt" = now(), "releasedById" = $2 WHERE id = $1`, [A.jkt01Rev, A.actor])
    expect((await ask({ orderIds: [second] }))[0]).toMatchObject({ planned: true, enough: false })
  })

  it('one answer for each id asked, in the order asked; an id nobody knows has no numbers', async () => {
    const nobody = newId()
    const answers = await ask({ orderIds: [second, first, nobody], workOrderIds: [workOrder] })
    expect(answers.map((answer) => [answer.orderId, answer.workOrderId])).toEqual([[second, null], [first, null], [nobody, null], [null, workOrder]])
    expect(answers[2]).toMatchObject({ planned: false, enough: false, materials: [] })
    expect(await ask({})).toEqual([])
    for (const answer of answers) for (const row of answer.materials) adds(row)
  })

  it('the earliest order takes what lies here; what was given counts; the supplier’s day is said', async () => {
    const [early, late] = await ask({ orderIds: [first, second] })
    const black = of(early!, A.leather, A.leatherBLK)
    expect(black).toMatchObject({ item: { id: A.leather }, colour: { id: A.leatherBLK }, uom: 'FT2', given: '53.2000', there: '51.8000', free: '0.0000', neededOn: '2026-12-04' })
    expect(black.arrivals[0]).toMatchObject({ purchaseOrderNumber: 'SEED-PO-0001', day: '2026-11-13', draft: false, overdue: false })
    const later = of(late!, A.leather, A.leatherBLK)
    expect(later).toMatchObject({ given: '0.0000', there: '0.0000', neededOn: '2026-12-18' })
    // Together they never count more of the order at the supplier than is open on it.
    expect([black, later].flatMap((row) => row.arrivals).reduce((sum, row) => sum + n(row.quantity), 0)).toBeLessThanOrEqual(n('315'))
    // Red lies nowhere and nobody ordered it: no day can be said for the whole order.
    const red = of(early!, A.leather, A.leatherRED)
    expect(red).toMatchObject({ given: '0.0000', there: '0.0000', onTheWay: '0.0000', comesOn: null, arrivals: [] })
    expect(red.toOrder).toBe(red.missing)
    expect(early).toMatchObject({ enough: false, comesOn: null })
    // What is missing stands first.
    expect(n(early!.materials[0]!.missing)).toBeGreaterThan(0)
  })

  it('the numbers of a material over all orders are the sum of its orders', async () => {
    const live = await inOffice((client) => livePlanOf(client, site))
    const answers = await inOffice(async (client) => {
      const orders = [...new Set(live.plan.netting.flatMap((line) => line.pegging.coverage.map((entry) => entry.part.orderId)))]
      return missingFor(client, site, { orderIds: orders }, live)
    })
    const needs = stockNeedsOf(live)
    expect(needs.size).toBeGreaterThan(2)
    for (const [key, need] of needs) {
      const rows = answers.flatMap((answer) => answer.materials.filter((row) => `${row.itemId}|${row.itemColourId ?? ''}` === key))
      expect(rows.reduce((sum, row) => sum + n(row.missing), 0), key).toBe(n(need.missing))
      expect(rows.reduce((sum, row) => sum + n(row.needed) - n(row.given), 0), key).toBe(n(need.forOrders))
    }
    expect(needs.get(`${A.leather}|${A.leatherBLK}`)!.firstShort).toMatchObject({ orderId: first, orderNumber: 'SEED-SO-0002', day: '2026-12-04' })
  })

  it('sewing thread and what is kept by the metre are short for no order, stop no release and make no kit wait; a number written on them counts them', async () => {
    // A made-up change: the protectors of the garment are sewing thread for a moment.
    const [before] = await ask({ orderIds: [first] })
    const part = before!.materials.find((row) => row.item.kind === 'PROTECTOR')!
    expect(part.uom).toBe('PCS')
    const shorts = async () => JSON.stringify(await get(`/production/work-orders/${workOrder}/release-check`))
    const kit = async () => (await get(`/inventory/kits/${workOrder}`)).kit.lines.all as number
    const lines = await kit()
    await admin('SET session_replication_role = replica')
    const change = (kind: string, certified = false) => admin(`UPDATE "Item" SET kind = $2::"ItemKind", "isPpeComponent" = $3 WHERE id = $1`, [part.item.id, kind, certified])
    const certified = (await admin<{ is: boolean }>(`SELECT "isPpeComponent" AS is FROM "Item" WHERE id = $1`, [part.item.id]))[0]!.is
    try {
      // As it was before its release.
      await admin(`UPDATE "WorkOrder" SET status = 'DRAFT' WHERE id = $1`, [workOrder])
      expect(await shorts()).toContain(part.item.code)
      // Certified (a reflective tape, say) it is counted, whatever it is: safety.
      await change('THREAD', true)
      expect((await ask({ orderIds: [first] }))[0]!.materials.map((row) => row.item.code)).toContain(part.item.code)
      expect(await shorts()).toContain(part.item.code)
      await change('THREAD')
      const [after] = await ask({ orderIds: [first] })
      expect(after!.materials.map((row) => row.item.code)).toEqual(before!.materials.filter((row) => row !== part).map((row) => row.item.code))
      expect(after!.planned).toBe(true)
      // By name, so that nobody reads "nothing is missing" as "there is thread".
      expect([before!.notCounted, after!.notCounted]).toEqual([[], [{ id: part.item.id, name: part.item.name }]])
      const live = await inOffice((client) => livePlanOf(client, site))
      expect([...stockNeedsOf(live).keys()].some((key) => key.startsWith(part.item.id))).toBe(false)
      expect(live.plan.warnings.filter((warning) => warning.itemId === part.item.id)).toEqual([])
      expect(await shorts()).not.toContain(part.item.code)
      expect(await kit()).toBe(lines - 1)
      // "We want 20 always": somebody counts it, so the orders do too.
      await admin(`INSERT INTO "ItemPlanning" (id, "tenantId", "companyId", "siteId", "itemId", method, "minStock", "maxStock") SELECT $1, "tenantId", "companyId", id, $3, 'MIN_MAX', 20, 40 FROM "Site" WHERE id = $2`, [newId(), site.id, part.item.id])
      expect((await ask({ orderIds: [first] }))[0]!.materials.find((row) => row.itemId === part.itemId)).toMatchObject({ needed: part.needed, missing: part.missing })
      expect(await kit()).toBe(lines)
    } finally {
      await admin(`DELETE FROM "ItemPlanning" WHERE "itemId" = $1`, [part.item.id])
      await change('PROTECTOR', certified)
      await admin(`UPDATE "WorkOrder" SET status = 'IN_PROGRESS' WHERE id = $1`, [workOrder])
      await admin('SET session_replication_role = DEFAULT')
    }
  })

  it('a reservation of a minute ago keeps it for that work order; giving it out moves it from "there" to "given", and back', async () => {
    const before = of((await ask({ workOrderIds: [workOrder] }))[0]!, A.leather, A.leatherBLK)
    await post('/inventory/reservations', { siteId: A.siteA1, workOrderId: workOrder, lines: [{ hideId: A.hide2 }] }, 201)
    expect(of((await ask({ workOrderIds: [workOrder] }))[0]!, A.leather, A.leatherBLK)).toMatchObject({ needed: before.needed, given: before.given, there: '51.8000' })
    const { issue } = await post(`/inventory/picking/work-orders/${workOrder}/issue`, { hideId: A.hide2 }, 201)
    const given = of((await ask({ workOrderIds: [workOrder] }))[0]!, A.leather, A.leatherBLK)
    expect(given).toMatchObject({ needed: before.needed, given: '105.0000', there: '0.0000' })
    adds(given)
    await post(`/inventory/picking/moves/${issue.moves[0].id}/reverse`, { note: 'Taken from the wrong shelf.' }, 201)
    // Taken back it is stock again (the reservation is used up for good): the order has it, whichever of its work orders takes it.
    const [back] = await ask({ orderIds: [first] })
    expect(of(back!, A.leather, A.leatherBLK)).toMatchObject({ given: before.given, there: '51.8000' })
    adds(of(back!, A.leather, A.leatherBLK))
  })

  it('a lot that is held is not "there": it is said apart, and the order misses it', async () => {
    const [before] = await ask({ orderIds: [first] })
    const lot = (await admin<{ lotId: string }>(`SELECT "lotId" FROM "Hide" WHERE id = $1`, [A.hide2]))[0]!.lotId
    await admin(`UPDATE "Lot" SET "qualityStatus" = 'BLOCKED', "qualityNote" = 'Made-up fault' WHERE id = $1`, [lot])
    const black = of((await ask({ orderIds: [first] }))[0]!, A.leather, A.leatherBLK)
    expect(black).toMatchObject({ there: '0.0000', free: '0.0000' })
    expect(n(black.onHold)).toBeGreaterThanOrEqual(n('51.8'))
    expect(n(black.missing)).toBe(n(of(before!, A.leather, A.leatherBLK).missing) + n('51.8'))
    adds(black)
  })

  it('what the list of materials leaves out is said, and then nothing is "enough"', async () => {
    const [before] = await ask({ orderIds: [first] })
    expect(before!.leftOut).toEqual([])
    // All it needs lies here, by the plan.
    await admin(`UPDATE "SalesOrderLine" SET "siteId" = $2 WHERE "orderId" = $1`, [first, A.siteA1])
    const full = await inOffice(async (client) => {
      const live = await livePlanOf(client, site)
      const lineId = live.inputs.input.orderLines.find((line) => line.orderId === first)!.orderLineId
      const size = live.inputs.input.workOrderCells.find((cell) => cell.workOrderId === workOrder)!.size
      const covered = { ...live, plan: { ...live.plan, netting: live.plan.netting.map((entry) => ({ ...entry, pegging: { ...entry.pegging, purchases: [], coverage: entry.pegging.coverage.map((one) => ({ ...one, supplies: [{ kind: 'STOCK' as const, quantity: String(Math.max(0, Number(one.part.quantity) - Number(one.part.issued)).toFixed(4)) }] })) } })) } } as unknown as typeof live
      const warned = (warning: Record<string, unknown>) => ({ ...covered, plan: { ...covered.plan, warnings: [...covered.plan.warnings, { message: 'made-up', ...warning }] } }) as unknown as typeof live
      const of = async (plan: typeof live) => (await missingFor(client, site, { orderIds: [first], workOrderIds: [workOrder] }, plan)).map((answer) => ({ planned: answer.planned, enough: answer.enough, leftOut: answer.leftOut.map((entry) => [entry.code, entry.item?.id ?? null, entry.size]) }))
      return {
        none: await of(covered),
        colour: await of(warned({ code: 'COLOURWAY_NOT_IN_BOM', orderLineId: lineId, itemId: A.leather })),
        size: await of(warned({ code: 'SIZE_NOT_IN_BOM', orderLineId: lineId, itemId: A.leather, size })),
        otherSize: await of(warned({ code: 'SIZE_NOT_IN_BOM', orderLineId: lineId, itemId: A.leather, size: 'made-up size' })),
        otherLine: await of(warned({ code: 'NO_RELEASED_BOM', orderLineId: newId() })),
        noDate: await of(warned({ code: 'NO_DATE', orderId: first, orderLineId: lineId })),
      }
    })
    const enough = { planned: true, enough: true, leftOut: [] }
    expect(full.none).toEqual([enough, enough])
    expect(full.colour).toEqual([1, 2].map(() => ({ planned: true, enough: false, leftOut: [['COLOURWAY_NOT_IN_BOM', A.leather, null]] })))
    expect(full.size[1]).toMatchObject({ enough: false })
    // A size this work order does not make is the order's trouble, not its own.
    expect(full.otherSize.map((answer) => answer.enough)).toEqual([false, true])
    expect(full.otherLine).toEqual([enough, enough])
    expect(full.noDate).toEqual([enough, enough])
  })

  describe('what nobody here can take', () => {
    const lining = async () => of((await ask({ workOrderIds: [workOrder] }))[0]!, A.lining, A.liningGRY)
    const raw = async (sql: string, values: unknown[]) => {
      await admin('BEGIN')
      try {
        await admin('SET LOCAL session_replication_role = replica')
        await admin(sql, values)
      } finally {
        await admin('COMMIT')
      }
    }
    const putAt = (locationId: string | null, lotId: string, quantity: string, from: string | null = null, id = newId()) =>
      raw(
        `INSERT INTO "StockMove" SELECT (jsonb_populate_record(NULL::"StockMove", to_jsonb(m) || jsonb_build_object('id', $1::text, 'itemId', $2::text, 'itemColourId', $3::text, 'lotId', $4::text, 'hideId', NULL, 'reason', CASE WHEN $5::text IS NULL THEN 'OPENING' WHEN $6::text IS NULL THEN 'ADJUSTMENT' ELSE 'TRANSFER' END, 'fromLocationId', $5::text, 'toLocationId', $6::text, 'workOrderId', NULL, 'receiptLineId', NULL, 'reversalOfId', NULL, 'quantity', $7::text, 'baseQuantity', $7::text, 'uom', 'M', 'idempotencyKey', $1::text))).* FROM "StockMove" m WHERE m."siteId" = $8::uuid LIMIT 1`,
        [id, A.lining, A.liningGRY, lotId, from, locationId, quantity, A.siteA1],
      )
    const place = async (kind: string, code: string, partyId: string | null = null) => {
      const id = newId()
      await admin(`INSERT INTO "Location" (id, "tenantId", "companyId", "siteId", code, name, kind, "partyId") VALUES ($1, $2, $3, $4, $5, 'Made-up place', $6::"LocationKind", $7)`, [id, A.tenant, site.companyId, A.siteA1, code, kind, partyId])
      return id
    }

    it('another brand’s own goods are in no number of ours', async () => {
      const before = await lining()
      const theirs = newId()
      await admin(`INSERT INTO "Lot" (id, "tenantId", "companyId", "siteId", "itemId", "itemColourId", code, "qualityStatus", "qualityDecidedAt", "receivedAt", "ownerPartyId") VALUES ($1, $2, $3, $4, $5, $6, 'T-THEIRS', 'RELEASED', now(), now(), $7)`, [theirs, A.tenant, site.companyId, A.siteA1, A.lining, A.liningGRY, seedUuid(NS, 'party:P1')])
      await putAt(await place('BIN', 'T-THEIRS'), theirs, '500')
      expect(await lining()).toEqual(before)
      const needs = await inOffice(async (client) => stockNeedsOf(await livePlanOf(client, site)))
      expect(needs.get(`${A.lining}|${A.liningGRY}`)!.free).toBe(before.free)
    })

    it('goods in a van are not there; a kit at the workshop is for its own work order and for nobody else', async () => {
      const before = await lining()
      const [lot] = await admin<{ id: string; at: string }>(`SELECT l.id, m."toLocationId" AS at FROM "Lot" l JOIN "StockMove" m ON m."lotId" = l.id WHERE l.code = 'SEED-LOT-LIN-01' AND m."toLocationId" IS NOT NULL ORDER BY m."createdAt" LIMIT 1`)
      await putAt(await place('TRANSIT', 'T-VAN'), lot!.id, '10', lot!.at)
      const less = await lining()
      expect(n(less.free)).toBe(n(before.free) - n('10'))
      expect(less).toMatchObject({ there: before.there, missing: before.missing })
      // Sent to the workshop: for nobody yet, so nobody finds it free.
      const { locationId, kitLineId, orderId } = await seedSubcontract({ db: database, namespace: NS })
      await putAt(locationId, lot!.id, '12.6', lot!.at)
      expect(n((await lining()).free)).toBe(n(before.free) - n('22.6'))
      // Its kit says for which work: that work has it already, and asks for the rest only.
      await raw(`UPDATE "SubcontractKitLine" SET status = 'SENT', "sentAt" = now(), "lotId" = $2 WHERE id = $1`, [kitLineId, lot!.id])
      await raw(`UPDATE "SubcontractOrder" SET status = 'AT_WORKSHOP', "issuedAt" = now() WHERE id = $1`, [orderId])
      const sent = await lining()
      expect(n(sent.given)).toBe(n(before.given) + n('12.6'))
      expect(sent.missing).toBe(before.missing)
      expect(n(sent.free)).toBe(n(before.free) - n('10'))
      adds(sent)
      // The job is closed and nobody booked what it used: it is not bought a second time.
      await raw(`UPDATE "SubcontractOrder" SET status = 'CLOSED', "closedAt" = now() WHERE id = $1`, [orderId])
      expect(await lining()).toEqual(sent)
      await raw(`UPDATE "SubcontractOrder" SET status = 'AT_WORKSHOP', "closedAt" = NULL WHERE id = $1`, [orderId])

      // A newer job for another work, the same lot at the same workshop. Each has its own there, and only what is still out.
      const [job, kit, otherWork] = [newId(), newId(), newId()]
      await raw(`INSERT INTO "SubcontractOrder" SELECT (jsonb_populate_record(NULL::"SubcontractOrder", to_jsonb(o) || jsonb_build_object('id', $2::text, 'number', 'T-JOB-2', 'workOrderId', $3::text))).* FROM "SubcontractOrder" o WHERE o.id = $1`, [orderId, job, otherWork])
      await raw(`INSERT INTO "SubcontractKitLine" SELECT (jsonb_populate_record(NULL::"SubcontractKitLine", to_jsonb(k) || jsonb_build_object('id', $2::text, 'subcontractOrderId', $3::text, 'quantity', '10', 'baseQuantity', '10', 'sentAt', now() + interval '1 hour'))).* FROM "SubcontractKitLine" k WHERE k.id = $1`, [kitLineId, kit, job])
      await putAt(locationId, lot!.id, '10', lot!.at)
      expect((await lining()).given).toBe(sent.given)
      // It used its 10 and booked them, and it is closed: what lies there is the older job's.
      const booked = (line: string, order: string, work: string, used: string, lost = '0') =>
        raw(`INSERT INTO "SubcontractConsumption" (id, "tenantId", "siteId", "workOrderId", "partyId", "subcontractOrderId", "kitLineId", seq, kind, "usedQuantity", "scrappedQuantity", "reportedAt") SELECT $2, k."tenantId", k."siteId", $4, k."partyId", $3, k.id, 1, 'DECLARED', $5, $6, now() FROM "SubcontractKitLine" k WHERE k.id = $1`, [line, newId(), order, work, used, lost])
      await booked(kit, job, otherWork, '9', '1')
      await putAt(null, lot!.id, '10', locationId)
      await raw(`UPDATE "SubcontractOrder" SET status = 'CLOSED', "closedAt" = now() WHERE id = $1`, [job])
      expect((await lining()).given).toBe(sent.given)
      expect((await lining()).missing).toBe(sent.missing)
      // The other way round: the newer job is this work's and all of it is booked; what an older one of another work left there is not this work's.
      const seen = async () => n((await lining()).given)
      await raw(`UPDATE "SubcontractOrder" SET "workOrderId" = CASE id WHEN $1 THEN $3::uuid ELSE $4::uuid END WHERE id IN ($1, $2)`, [job, orderId, workOrder, otherWork])
      expect(await seen()).toBe(n(before.given))
      await raw(`UPDATE "SubcontractOrder" SET "workOrderId" = CASE id WHEN $1 THEN $3::uuid ELSE $4::uuid END WHERE id IN ($1, $2)`, [job, orderId, otherWork, workOrder])
      expect(await seen()).toBe(n(sent.given))
      // What came back into the house is out no more, booked or not.
      const back = newId()
      await putAt(lot!.at, lot!.id, '2', locationId, back)
      const [receipt] = await admin<{ id: string }>(`SELECT id FROM "SubcontractReceipt" WHERE "subcontractOrderId" = $1 LIMIT 1`, [orderId])
      if (receipt) await raw(`UPDATE "SubcontractReceipt" SET "returnMoveIds" = "returnMoveIds" || $2::uuid WHERE id = $1`, [receipt.id, back])
      else await raw(`INSERT INTO "SubcontractReceipt" (id, "tenantId", "siteId", "workOrderId", "subcontractOrderId", seq, "receivedAt", "returnMoveIds") SELECT $2, o."tenantId", o."siteId", o."workOrderId", o.id, 1, now(), ARRAY[$3]::uuid[] FROM "SubcontractOrder" o WHERE o.id = $1`, [orderId, newId(), back])
      // Ten more lie there of nobody's kit: the older job still has 10.6 out, not 12.6.
      await putAt(locationId, lot!.id, '10', lot!.at)
      expect(await seen()).toBe(n(before.given) + n('10.6'))
    })

    it('what the brand sends itself and has not sent yet is named, so nothing is "enough"', async () => {
      const [cell] = await admin<{ id: string; order: string; bom: string; revision: string }>(`SELECT l.id, l."orderId" AS "order", b.id AS bom, b."revisionId" AS revision FROM "WorkOrderSize" z JOIN "SalesOrderLine" l ON l.id = z."salesOrderLineId" JOIN "WorkOrderMaterial" w ON w."workOrderId" = z."workOrderId" JOIN "BomLine" b ON b.id = w."bomLineId" WHERE z."workOrderId" = $1 LIMIT 1`, [workOrder])
      const row = newId()
      await raw(`INSERT INTO "CustomerMaterial" (id, "tenantId", "companyId", "partyId", "orderId", "orderLineId", "bomRevisionId", "bomLineId", "itemId", "itemColourId", uom, "expectedQuantity", "expectedBySize", "receivedQuantity", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'M', 7, '{}', 3, now())`, [row, A.tenant, site.companyId, seedUuid(NS, 'party:P1'), cell!.order, cell!.id, cell!.revision, cell!.bom, A.lining, A.liningGRY])
      for (const answer of await ask({ orderIds: [cell!.order], workOrderIds: [workOrder] })) expect(answer.leftOut.filter((entry) => entry.code === 'FROM_CUSTOMER')).toEqual([{ code: 'FROM_CUSTOMER', orderLineId: cell!.id, item: { id: A.lining, code: expect.any(String), name: expect.any(String) }, size: null }])
      await raw(`UPDATE "CustomerMaterial" SET "receivedQuantity" = 7 WHERE id = $1`, [row])
      expect((await ask({ workOrderIds: [workOrder] }))[0]!.leftOut).toEqual([])
      await raw(`DELETE FROM "CustomerMaterial" WHERE id = $1`, [row])
    })

    it('the list of materials says what the brand sends, also when nobody planned it; sent back or on hold is not here; "that is all" asks for no more', async () => {
      const [cell] = await admin<{ id: string; order: string; bom: string; revision: string }>(`SELECT l.id, l."orderId" AS "order", b.id AS bom, b."revisionId" AS revision FROM "WorkOrderSize" z JOIN "SalesOrderLine" l ON l.id = z."salesOrderLineId" JOIN "WorkOrderMaterial" w ON w."workOrderId" = z."workOrderId" JOIN "BomLine" b ON b.id = w."bomLineId" WHERE z."workOrderId" = $1 AND b."itemId" = $2 LIMIT 1`, [workOrder, A.lining])
      const brand = seedUuid(NS, 'party:P1')
      const waits = async (what: Parameters<typeof missingFor>[2] = { workOrderIds: [workOrder] }) => (await ask(what)).map((answer) => [answer.enough, [...new Set(answer.leftOut.filter((entry) => entry.code === 'FROM_CUSTOMER').map((entry) => entry.item?.id))]])
      const missing = [[false, [A.lining]]]
      const here = [[expect.any(Boolean), []]]
      expect(await waits()).toEqual(here)
      await raw(`UPDATE "BomLine" SET "customerSuppliedByPartyId" = $3 WHERE "revisionId" = $1 AND "itemId" = $2`, [cell!.revision, A.lining, brand])
      // Two lines of the list ask for it: it is named once.
      expect(await waits()).toEqual(missing)
      await raw(`UPDATE "BomLine" SET "customerSuppliedByPartyId" = NULL WHERE "revisionId" = $1 AND id <> $2`, [cell!.revision, cell!.bom])
      // Nobody planned it, nothing came: the plan has no number for it, and it is said.
      expect(await waits()).toEqual(missing)
      // The work is made here although its line stands at another plant: its customer's part is said all the same.
      const [stood] = await admin<{ site: string | null }>(`SELECT "siteId" AS site FROM "SalesOrderLine" WHERE id = $1`, [cell!.id])
      await raw(`UPDATE "SalesOrderLine" SET "siteId" = $2 WHERE id = $1`, [cell!.id, idOf('site:A2')])
      expect(await waits()).toEqual(missing)
      await raw(`UPDATE "SalesOrderLine" SET "siteId" = $2 WHERE id = $1`, [cell!.id, stood!.site])
      expect(await waits({ orderIds: [cell!.order] })).toEqual(missing)
      const orderLines = await admin<{ id: string; order: string }>(`SELECT DISTINCT l.id, l."orderId" AS "order" FROM "WorkOrderSize" z JOIN "SalesOrderLine" l ON l.id = z."salesOrderLineId" WHERE z."workOrderId" = $1`, [workOrder])
      const set = (values: Json) => raw(`UPDATE "CustomerMaterial" SET "receivedQuantity" = $2, "returnedQuantity" = $3, "saidAllAt" = $4 WHERE "partyId" = $1`, [brand, values.received ?? 0, values.returned ?? 0, values.said ? new Date().toISOString() : null])
      const [colour] = await admin<{ id: string | null }>(`SELECT "itemColourId" AS id FROM "BomLine" WHERE id = $1`, [cell!.bom])
      for (const orderLine of orderLines) await raw(`INSERT INTO "CustomerMaterial" (id, "tenantId", "companyId", "partyId", "orderId", "orderLineId", "bomRevisionId", "bomLineId", "itemId", "itemColourId", uom, "expectedQuantity", "expectedBySize", "receivedQuantity", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'M', 500, '{}', 0, now())`, [newId(), A.tenant, site.companyId, brand, orderLine.order, orderLine.id, cell!.revision, cell!.bom, A.lining, colour!.id ?? A.liningGRY])
      expect(await waits()).toEqual(missing)
      await set({ received: 500 })
      expect(await waits()).toEqual(here)
      await set({ received: 500, returned: 499.9 })
      expect(await waits()).toEqual(missing)
      // The 500 m of theirs that lie here are on hold: they came, and nobody can use them.
      await set({ received: 500 })
      await admin(`UPDATE "Lot" SET "qualityStatus" = 'BLOCKED', "qualityNote" = 'A stain (made-up).', "qualityDecidedAt" = now() WHERE code = 'T-THEIRS'`)
      expect(await waits()).toEqual(missing)
      await admin(`UPDATE "Lot" SET "qualityStatus" = 'RELEASED', "qualityDecidedAt" = now() WHERE code = 'T-THEIRS'`)
      expect(await waits()).toEqual(here)
      // Less came, and a person said that this is all; what goes back after that is missed again.
      await set({ received: 0.5 })
      expect(await waits()).toEqual(missing)
      await set({ received: 0.5, said: true })
      expect(await waits()).toEqual(here)
      await set({ received: 0.5, returned: 0.1, said: true })
      expect(await waits()).toEqual(missing)
      await raw(`DELETE FROM "CustomerMaterial" WHERE "partyId" = $1`, [brand])
      await raw(`UPDATE "BomLine" SET "customerSuppliedByPartyId" = NULL WHERE "revisionId" = $1 AND "itemId" = $2`, [cell!.revision, A.lining])
      expect(await waits()).toEqual(here)
    })

    it('a line that another plant makes is named: this answer knows nothing of it', async () => {
      const lines = await admin<{ id: string; site: string | null }>(`SELECT id, "siteId" AS site FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq`, [first])
      await raw(`UPDATE "SalesOrderLine" SET "siteId" = $2 WHERE id = $1`, [lines[0]!.id, idOf('site:A2')])
      const [answer] = await ask({ orderIds: [first] })
      expect(answer!.leftOut).toContainEqual({ code: 'OTHER_PLANT', orderLineId: lines[0]!.id, item: null, size: null })
      expect(answer).toMatchObject({ enough: false, comesOn: null })
      await raw(`UPDATE "SalesOrderLine" SET "siteId" = $2 WHERE id = $1`, [lines[0]!.id, lines[0]!.site])
      expect((await ask({ orderIds: [first] }))[0]!.leftOut).toEqual([])
    })
  })
})
