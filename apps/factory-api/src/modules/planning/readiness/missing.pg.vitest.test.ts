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
})
