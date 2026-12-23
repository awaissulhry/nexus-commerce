import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
// B-W2b-F44: the rule on a fixed clock.
import { afterEach, vi } from 'vitest'
import { localInstant } from '@nexus/factory-domain/calendars/dates'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { plusDays } from '@nexus/factory-domain/calendars/dates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedCalendar } from '../../../../../../packages/factory-db/seed/calendar'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedPlanningDepth } from '../../../../../../packages/factory-db/seed/planning-depth'
import { seed as seedQuality } from '../../../../../../packages/factory-db/seed/quality'
import { seed as seedSales } from '../../../../../../packages/factory-db/seed/sales'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
// B-W2b-GB29: the options seed (SEED-JKT-05), the promise's queue and the capacity screens' world.
import { seed as seedOptions } from '../../../../../../packages/factory-db/seed/options'
import { capacityWorld } from '../capacity/service'
import { SITE_COLUMNS } from '../store'
import { promiseWorld } from './engine'

/**
 * Promise dates (B-W2b-301; PLN-168, PLN-169, PLN-171, PLN-179) on the local stack with the app's real routes: a throwaway
 * PostgreSQL 17 database from the migrations (the runtime login: row-level security, grants and the
 * …_planning_depth_w2b_guards triggers on PromiseRecord are real), the factory-db seeds up to the planning depth (A1's
 * lanes and calendars, SEED-JKT-02 released with its BOM and routing, SEED-SO-0002 and its work orders, SEED-JKT-02 BLK 52
 * made to stock), the quality seed's certificate of SEED-JKT-02 and the sales seed's quotes. Here: 4 finished BLK 52
 * garments on hand, the certificate narrowed to sizes 50 and 52, a JKT-02 line on the DRAFT quote SEED-Q-0002. Every name
 * and number is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/planning/promise`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const ns = 'promise-a'
const tenant = seedUuid(ns, 'tenant')
const A: Record<string, string> = {}

const VIEW: Permission[] = ['planning.promise.view']
const grant = (permissions: Permission[]): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
const office = (permissions: Permission[]): SessionContext => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant(permissions)] })
const SESSIONS: Record<string, SessionContext> = {
  planner: office([...VIEW, 'planning.promise.manage', 'planning.view', 'orders.view', 'quotes.view']),
  sales: office([...VIEW, 'quotes.view', 'quotes.manage', 'orders.view']),
  // Reads the plan, but not promise dates.
  viewer: office(['planning.view', 'orders.view', 'quotes.view']),
  // Promises at the site, but may not see the order.
  noOrders: office([...VIEW, 'planning.promise.manage']),
  // Reads promises and the order, records nothing.
  reader: office([...VIEW, 'orders.view']),
}

type Json = Record<string, any>
type Method = 'GET' | 'POST'
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const run = randomBytes(4).toString('hex')
let keys = 0
const key = () => `promise-test-${run}-${++keys}`
const call = (session: string, method: Method, url: string, payload?: unknown, idempotencyKey?: string) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, idempotencyKey?: string): Promise<Json> {
  const response = await call(session, method, url, payload, idempotencyKey)
  expect(response.statusCode, response.body).toBe(200)
  return response.json()
}
async function refused(session: string, method: Method, url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json().error
}
const one = async (sql: string, values: unknown[] = []): Promise<string> => (await admin<{ id: string }>(sql, values))[0]!.id
let today = ''

beforeAll(async () => {
  db = await migratedDatabase('planning_promise')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: ns })
  await seedCalendar({ db: database, namespace: ns })
  await seedNumbering({ db: database, namespace: ns })
  await seedPlanningDepth({ db: database, namespace: ns })
  await seedQuality({ db: database, namespace: ns })
  await seedSales({ db: database, namespace: ns })
  A.site = await one(`SELECT id FROM "Site" WHERE code = 'A1'`)
  A.jkt02 = await one(`SELECT id FROM "Style" WHERE code = 'SEED-JKT-02'`)
  A.jkt01 = await one(`SELECT id FROM "Style" WHERE code = 'SEED-JKT-01'`)
  A.blk = await one(`SELECT id FROM "Colourway" WHERE "styleId" = $1 AND code = 'BLK'`, [A.jkt02])
  A.jkt01Blk = await one(`SELECT id FROM "Colourway" WHERE "styleId" = $1 AND code = 'BLK'`, [A.jkt01])
  A.fg = await one(`SELECT id FROM "Location" WHERE kind = 'FINISHED_GOODS' AND "siteId" = $1`, [A.site])
  A.blk52 = await one(`SELECT id FROM "Item" WHERE code = 'SEED-JKT-02-BLK-52'`)
  A.so2 = await one(`SELECT id FROM "SalesOrder" WHERE number = 'SEED-SO-0002'`)
  A.so2Blk = await one(`SELECT l.id FROM "SalesOrderLine" l JOIN "Colourway" c ON c.id = l."colourwayId" WHERE l."orderId" = $1 AND c.code = 'BLK'`, [A.so2])
  A.q2 = await one(`SELECT id FROM "Quote" WHERE number = 'SEED-Q-0002'`)
  const company = await one(`SELECT "companyId" AS id FROM "Site" WHERE id = $1`, [A.site])
  const opening = (await admin<{ createdById: string }>(`SELECT "createdById" FROM "StockMove" WHERE reason = 'OPENING' LIMIT 1`))[0]!
  // 4 finished BLK 52 garments on hand at A1's finished goods (an opening count).
  await admin(
    `INSERT INTO "StockMove" (id, "tenantId", "companyId", "siteId", reason, "itemId", "toLocationId", quantity, uom, "baseQuantity", reference, "idempotencyKey", "occurredAt", "createdById")
     VALUES ($1, $2, $3, $4, 'OPENING', $5, $6, 4, 'PCS', 4, 'Opening count', $7, now() - interval '1 day', $8)`,
    [newId(), tenant, company, A.site, A.blk52, A.fg, `promise-opening-${run}`, opening.createdById],
  )
  // The certificate of SEED-JKT-02 covers sizes 50 and 52 only (PLN-179: 54 is not promised).
  await admin(`UPDATE "CertificateCoverage" SET sizes = ARRAY['50','52'] WHERE "styleId" = $1`, [A.jkt02])
  // A SEED-JKT-02 BLK line on the DRAFT quote SEED-Q-0002 (a copy of its first line), 50/52/54 as that line's.
  const version = await one(`SELECT id FROM "QuoteVersion" WHERE "quoteId" = $1 AND revision = 1`, [A.q2])
  const first = await one(`SELECT id FROM "QuoteLine" WHERE "versionId" = $1 AND seq = 10`, [version])
  A.q2Line = newId()
  await admin(
    `INSERT INTO "QuoteLine" SELECT (jsonb_populate_record(NULL::"QuoteLine", to_jsonb(l) || jsonb_build_object('id', $1::text, 'seq', 30, 'styleId', $2::text, 'colourwayId', $3::text, 'styleRevisionId', NULL))).* FROM "QuoteLine" l WHERE l.id = $4`,
    [A.q2Line, A.jkt02, A.blk, first],
  )
  await admin(`INSERT INTO "QuoteLineSize" (id, "tenantId", "lineId", "partyId", size, quantity, "unitPrice") SELECT gen_random_uuid(), "tenantId", $1, "partyId", size, quantity, "unitPrice" FROM "QuoteLineSize" WHERE "lineId" = $2`, [A.q2Line, first])
  today = businessDate(new Date(), 'Europe/Rome')
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 480_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

const sizeOf = (answer: Json, size: string): Json => (answer.sizes as Json[]).find((entry) => entry.size === size)!

describe('available to promise for stock styles (PLN-168)', { timeout: 120_000 }, () => {
  it('per colourway, size and week: on hand, what work orders and the plan bring, what orders wait for', async () => {
    const answer = await ok('planner', 'GET', `/planning/promise/atp?siteId=${A.site}&styleId=${A.jkt02}&weeks=8`)
    expect(answer).toMatchObject({ site: { id: A.site, code: 'A1' }, today, style: { code: 'SEED-JKT-02', sizes: ['50', '52', '54'] }, stockStyle: true, empty: false })
    expect(answer.weeks).toHaveLength(8)
    const blk = (answer.colourways as Json[]).find((entry) => entry.colourway.code === 'BLK')!
    const blk52 = (blk.sizes as Json[]).find((entry) => entry.size === '52')!
    expect(blk52).toMatchObject({ sku: 'SEED-JKT-02-BLK-52', strategy: 'MAKE_TO_STOCK', onHand: 4 })
    // SEED-SO-0002 waits for BLK 52 (2 garments) and the seeded work orders make them.
    expect(blk52.sources.some((source: Json) => source.kind === 'ORDER_LINE' && source.number.startsWith('SEED-SO-0002'))).toBe(true)
    expect(blk52.sources.some((source: Json) => source.kind === 'WORK_ORDER')).toBe(true)
    const committed = blk52.cells.reduce((sum: number, cell: Json) => sum + cell.committed, 0) + blk52.later.committed
    const receipts = blk52.cells.reduce((sum: number, cell: Json) => sum + cell.receipts, 0) + blk52.later.receipts
    const last = blk52.cells[blk52.cells.length - 1]
    expect(last.cumulative).toBe(4 + receipts - committed - blk52.later.receipts + blk52.later.committed)
    // The look-ahead: what can be promised now never exceeds any later week's cumulative.
    for (const cell of blk52.cells) expect(blk52.availableNow).toBeLessThanOrEqual(Math.max(0, cell.cumulative))
    // The colourway's total adds its sizes up.
    expect(blk.onHand).toBe(4)
    // The stock styles of the site: JKT-02 (made to stock, on hand).
    const styles = await ok('sales', 'GET', `/planning/promise/atp/styles?siteId=${A.site}`)
    expect(styles.styles).toEqual([expect.objectContaining({ code: 'SEED-JKT-02', makeToStock: true, onHand: true })])
  })

  it('refuses a caller without promise dates (the route) and an unknown style', async () => {
    await refused('viewer', 'GET', `/planning/promise/atp?siteId=${A.site}&styleId=${A.jkt02}`, undefined, 403)
    await refused('planner', 'GET', `/planning/promise/atp?siteId=${A.site}&styleId=${newId()}`, undefined, 404)
  })
})

describe('the promise calculator (PLN-169, PLN-171, PLN-179)', { timeout: 120_000 }, () => {
  it('a date per size: stock first for the stock size, made from material and capacity for the others, 54 not certified', async () => {
    const wanted = plusDays(today, 60)
    const { answer, ...where } = await ok('sales', 'POST', '/planning/promise/calculate', {
      siteId: A.site,
      styleId: A.jkt02,
      colourwayId: A.blk,
      sizes: [
        { size: '50', quantity: 2 },
        { size: '52', quantity: 1 },
        { size: '54', quantity: 1 },
      ],
      wantedDate: wanted,
      country: 'IT',
    })
    // The market is the profile of the destination when one names it (none is seeded here: the certificate rule is every market's).
    expect(where).toMatchObject({ site: { code: 'A1' }, today, destination: 'IT' })
    expect(answer).toMatchObject({ key: 'calculator', style: { code: 'SEED-JKT-02' }, colourway: { code: 'BLK' }, revision: { revision: 1, status: 'RELEASED' }, wantedDate: wanted, complete: false })
    // 54: no valid certificate covers it, so it is not promised and nothing is made for it.
    expect(sizeOf(answer, '54')).toMatchObject({ state: 'NOT_CERTIFIED', date: null, toMake: 0, certificate: { state: 'MISSING' } })
    expect(sizeOf(answer, '54').words).toMatch(/^Size 54 is not promised: /)
    // 50: made (material and the routing's lanes); the bridge adds up to its date.
    const s50 = sizeOf(answer, '50')
    expect(s50).toMatchObject({ state: 'MAKE', fromStock: 0, toMake: 2, certificate: { state: 'OK', certificate: 'SEED-CERT-0003' } })
    expect(s50.date > today).toBe(true) // B-W2b-F44: to make, never today (was: >= today)
    expect(s50.bridge.materialDays + s50.bridge.baseDays + s50.bridge.queueDays).toBe(s50.bridge.spanDays)
    expect(s50.bridge.finish).toBe(s50.date)
    // 52 is made to stock: from available to promise when it has one free, else made.
    const s52 = sizeOf(answer, '52')
    expect(['FROM_STOCK', 'STOCK_AND_MAKE', 'MAKE']).toContain(s52.state)
    expect(s52.fromStock + s52.toMake).toBe(1)
    // The routing's steps on A1's lanes, and the words of the date.
    expect(answer.steps.length).toBeGreaterThan(0)
    expect(answer.bridgeWords).toMatch(/^base lead time \d+ days? \+ queue at today's load \d+ days? \+ .+ = \d+ days? → \d{1,2} [A-Z][a-z]{2}/)
    expect(answer.groupsWords).toContain('54 not promised')
    expect(answer.date).toBe([s50.date, s52.date].sort().reverse()[0])
  })

  it('a certificate that ends before the day does not promise the size', async () => {
    // B-W2b-F42 (begin): "made after today" is this test's premise, so it is set here, on any day. It rested on the supply
    // seed's fixed day for SEED-PO-0001 (13 Nov 2026): from that day on, the leather counts as there today (the purchase
    // order's own day, then overdue: from today), the 2 garments fit today's free minutes (base 0 + queue 0 days), and the
    // size is ready TODAY, a day the certificate still covers: rightly promised, so this test failed on every working day
    // (a closed day moved the make to the next open one). Now A1's leather rule adds a day of incoming inspection
    // (ItemPlanning.delayDays): the leather can be used tomorrow at the earliest, whatever the day, the load or the calendar.
    const leatherRule = (await admin<{ id: string; delayDays: number | null }>(`SELECT p.id, p."delayDays" FROM "ItemPlanning" p JOIN "Item" i ON i.id = p."itemId" WHERE p."siteId" = $1 AND i.code = 'SEED-LEA-100' AND p."itemColourId" IS NULL`, [A.site]))[0]!
    // B-W2b-F42 (end)
    // SEED-CERT-0003 suspended; a made-up certificate covers 50 and 52 until today only.
    const seeded = await one(`SELECT "certificateId" AS id FROM "CertificateCoverage" WHERE "styleId" = $1 LIMIT 1`, [A.jkt02])
    const short = newId()
    await admin(`INSERT INTO "Certificate" SELECT (jsonb_populate_record(NULL::"Certificate", to_jsonb(c) || jsonb_build_object('id', $1::text, 'number', 'TEST-CERT-0301', 'validTo', $3::text))).* FROM "Certificate" c WHERE c.id = $2`, [short, seeded, today])
    await admin(`INSERT INTO "CertificateCoverage" SELECT (jsonb_populate_record(NULL::"CertificateCoverage", to_jsonb(v) || jsonb_build_object('id', $1::text, 'certificateId', $2::text))).* FROM "CertificateCoverage" v WHERE v."certificateId" = $3 AND v."styleId" = $4`, [newId(), short, seeded, A.jkt02])
    await admin(`UPDATE "Certificate" SET status = 'SUSPENDED', "statusChangedAt" = now() WHERE id = $1`, [seeded])
    try {
      await admin(`UPDATE "ItemPlanning" SET "delayDays" = 1 WHERE id = $1`, [leatherRule.id]) // B-W2b-F42
      const { answer } = await ok('planner', 'POST', '/planning/promise/calculate', { siteId: A.site, styleId: A.jkt02, colourwayId: A.blk, sizes: [{ size: '50', quantity: 2 }] })
      const s50 = sizeOf(answer, '50')
      // B-W2b-F42: the premise, read from the answer: the leather is there after today, so nothing is made today.
      expect(s50.material.date > today, JSON.stringify(s50.material)).toBe(true)
      // Covered today (nothing refused at first), but made after today: the certificate does not reach its day.
      expect(s50.readyDate > today).toBe(true)
      expect(s50).toMatchObject({ state: 'NOT_CERTIFIED', date: null, toMake: 2, certificate: { state: 'MISSING' } })
    } finally {
      await admin(`UPDATE "ItemPlanning" SET "delayDays" = $2 WHERE id = $1`, [leatherRule.id, leatherRule.delayDays]) // B-W2b-F42
      await admin(`UPDATE "Certificate" SET status = 'VALID', "statusChangedAt" = now() WHERE id = $1`, [seeded])
      await admin(`UPDATE "Certificate" SET status = 'WITHDRAWN', "statusChangedAt" = now() WHERE id = $1`, [short])
    }
  })

  it('refuses a size twice, a size not in the range, a colourway of another style; a style without a released revision says so', async () => {
    const base = { siteId: A.site, styleId: A.jkt02, colourwayId: A.blk }
    expect((await refused('sales', 'POST', '/planning/promise/calculate', { ...base, sizes: [{ size: '50', quantity: 1 }, { size: '50', quantity: 1 }] }, 400)).issues[0].path).toBe('body/sizes/1/size')
    expect((await refused('sales', 'POST', '/planning/promise/calculate', { ...base, sizes: [{ size: '58', quantity: 1 }] }, 400)).issues[0].path).toBe('body/sizes/0/size')
    expect((await refused('sales', 'POST', '/planning/promise/calculate', { ...base, colourwayId: A.jkt01Blk, sizes: [{ size: '50', quantity: 1 }] }, 400)).issues[0].path).toBe('body/colourwayId')
    const { answer } = await ok('sales', 'POST', '/planning/promise/calculate', { siteId: A.site, styleId: A.jkt01, colourwayId: A.jkt01Blk, sizes: [{ size: '50', quantity: 1 }] })
    expect(answer.revision).toBeNull()
    expect(answer.warnings.map((warning: Json) => warning.code)).toContain('NO_RELEASED_BOM')
    await refused('viewer', 'POST', '/planning/promise/calculate', { ...base, sizes: [{ size: '50', quantity: 1 }] }, 403)
  })
})

describe("a quote's suggested dates (PLN-169)", { timeout: 120_000 }, () => {
  it('every line asked at once: dates per size, the delivery schedule they make, the fee skipped, Use on quote for a DRAFT', async () => {
    const answer = await ok('sales', 'GET', `/planning/promise/quotes/${A.q2}`)
    expect(answer.quote).toMatchObject({ id: A.q2, number: 'SEED-Q-0002', revision: 1, status: 'DRAFT' })
    expect(answer.mayUse).toBe(true)
    const line = (answer.lines as Json[]).find((entry) => entry.lineId === A.q2Line)!
    expect(line.answer).toMatchObject({ style: { code: 'SEED-JKT-02' }, colourway: { code: 'BLK' } })
    // The deliveries: one per day, every promised size on it with its pieces.
    const delivered = (line.deliveries as Json[]).flatMap((delivery) => Object.keys(delivery.sizeQuantities ?? {}))
    expect(delivered.sort()).toEqual((line.answer.sizes as Json[]).filter((size) => size.date !== null).map((size) => size.size).sort())
    expect(line.deliveries.every((delivery: Json) => delivery.quantity === Object.values(delivery.sizeQuantities as Record<string, number>).reduce((a, b) => a + b, 0))).toBe(true)
    // The made-to-measure line is asked as one unit of its base size; JKT-01 has no released revision.
    const mtm = (answer.lines as Json[]).find((entry) => entry.answer.madeToMeasure)
    expect(mtm?.answer.sizes).toHaveLength(1)
    expect(answer.promiseDate === null || answer.promiseDate >= today).toBe(true)
    // A reader of plans who may not ask promise dates.
    await refused('viewer', 'GET', `/planning/promise/quotes/${A.q2}`, undefined, 403)
    await refused('planner', 'GET', `/planning/promise/quotes/${newId()}`, undefined, 404)
  })

  it('a made-to-measure line of a product without a size to start from has its date too, as the order’s line has', async () => {
    const fixture = (sql: string) => admin(`BEGIN; SET LOCAL session_replication_role = replica; ${sql}; COMMIT;`)
    const [line] = await admin<{ id: string; style: string; size: string | null; base: string | null; quantity: number }>(`SELECT l.id::text AS id, l."styleId"::text AS style, l."baseSize" AS size, s."baseSize" AS base, l.quantity FROM "QuoteLine" l JOIN "QuoteVersion" v ON v.id = l."versionId" JOIN "Style" s ON s.id = l."styleId" WHERE v."quoteId" = $1 AND l.kind = 'SIZE_GRID' ORDER BY v.revision DESC, l.seq LIMIT 1`, [A.q2])
    try {
      await fixture(`UPDATE "Style" SET "baseSize" = NULL WHERE id = '${line!.style}'; UPDATE "QuoteLine" SET kind = 'MADE_TO_MEASURE', "baseSize" = NULL, quantity = 1 WHERE id = '${line!.id}'`)
      const answer = await ok('sales', 'GET', `/planning/promise/quotes/${A.q2}`)
      expect((answer.skipped as Json[]).map((entry) => entry.lineId)).not.toContain(line!.id)
      expect((answer.lines as Json[]).find((entry) => entry.lineId === line!.id)?.answer.sizes).toHaveLength(1)
    } finally {
      await fixture(`UPDATE "Style" SET "baseSize" = ${line!.base === null ? 'NULL' : `'${line!.base}'`} WHERE id = '${line!.style}'; UPDATE "QuoteLine" SET kind = 'SIZE_GRID', "baseSize" = ${line!.size === null ? 'NULL' : `'${line!.size}'`}, quantity = ${line!.quantity} WHERE id = '${line!.id}'`)
    }
  })
})

describe("an order line's promise per size (PLN-171, PLN-179)", { timeout: 180_000 }, () => {
  it('reads each size: what is open, the work orders making it, the promise sales typed, the plan’s day', async () => {
    const view = await ok('reader', 'GET', `/planning/promise/order-lines/${A.so2Blk}`)
    expect(view).toMatchObject({ order: { id: A.so2, number: 'SEED-SO-0002' }, line: { id: A.so2Blk, colourway: { code: 'BLK' } }, history: [], may: { record: false } })
    expect(view.sizes.map((entry: Json) => entry.size)).toEqual(['50', '52', '54'])
    for (const entry of view.sizes) {
      expect(entry.current).toMatchObject({ source: 'TYPED', date: view.order.promiseDate })
      if (entry.open > 0) expect(entry.workOrders.length + entry.plannedOrders.length + entry.uncovered).toBeGreaterThan(0)
      else expect(entry.state).toBe('SHIPPED')
      // B-W2b-F44: a size still to make is proposed for the next working day at the earliest, never for today.
      if (entry.state === 'MAKE') expect(entry.proposed > today, `${entry.size} ${entry.proposed}`).toBe(true)
    }
    expect(view.sizes.find((entry: Json) => entry.size === '54')).toMatchObject({ state: 'NOT_CERTIFIED', proposed: null })
    await refused('noOrders', 'GET', `/planning/promise/order-lines/${A.so2Blk}`, undefined, 404)
    await refused('viewer', 'GET', `/planning/promise/order-lines/${A.so2Blk}`, undefined, 403)
  })

  it('a made-to-measure line is promised when the certificate covers made to measure, whatever sizes it names; else not', async () => {
    const fixture = (sql: string) => admin(`BEGIN; SET LOCAL session_replication_role = replica; ${sql}; COMMIT;`)
    const [line] = await admin<{ quantity: number; size: string | null }>('SELECT quantity, "baseSize" AS size FROM "SalesOrderLine" WHERE id = $1', [A.so2Blk])
    const covers = await admin<{ id: string; sizes: string[]; allows: boolean }>('SELECT id, sizes, "allowsMadeToMeasure" AS allows FROM "CertificateCoverage" WHERE "styleId" = $1', [A.jkt02])
    const states = async (sizes: string, toMeasure: boolean) => {
      await fixture(`UPDATE "CertificateCoverage" SET sizes = '${sizes}', "allowsMadeToMeasure" = ${toMeasure} WHERE "styleId" = '${A.jkt02}'`)
      return ((await ok('reader', 'GET', `/planning/promise/order-lines/${A.so2Blk}`)).sizes as Json[]).map((entry) => entry.state === 'NOT_CERTIFIED')
    }
    try {
      await fixture(`UPDATE "SalesOrderLine" SET kind = 'MADE_TO_MEASURE', "measurementProfileId" = NULL, "baseSize" = '52', quantity = 1 WHERE id = '${A.so2Blk}'`)
      expect(await states('{50}', true)).toEqual([false])
      expect(await states('{}', false)).toEqual([true])
    } finally {
      await fixture(`UPDATE "SalesOrderLine" SET kind = 'SIZE_GRID', "measurementProfileId" = NULL, "baseSize" = ${line!.size === null ? 'NULL' : `'${line!.size}'`}, quantity = ${line!.quantity} WHERE id = '${A.so2Blk}'`)
      for (const cover of covers) await fixture(`UPDATE "CertificateCoverage" SET sizes = '{${cover.sizes.join(',')}}', "allowsMadeToMeasure" = ${cover.allows} WHERE id = '${cover.id}'`)
    }
  })

  it('records sizes apart: the typed date becomes the FIRST, a size on another day a RE_PROMISE; once only; only certified sizes', async () => {
    const before = await ok('planner', 'GET', `/planning/promise/order-lines/${A.so2Blk}`)
    const typed = before.order.promiseDate as string
    // The sizes still open and covered by a certificate (54 is not: PLN-179).
    const open = (before.sizes as Json[]).filter((entry) => entry.open > 0 && entry.state !== 'NOT_CERTIFIED').map((entry) => entry.size as string)
    expect(open).toContain('52')
    const later = plusDays(typed > today ? typed : today, 7)
    const idempotencyKey = key()
    const body = { sizes: [{ size: '52', date: later }] }
    const first = await ok('planner', 'POST', `/planning/promise/order-lines/${A.so2Blk}`, body, idempotencyKey)
    expect(first.written.map((row: Json) => [row.size, row.promisedDate, row.kind, row.reasonCode, row.backfill])).toEqual([
      [null, typed, 'FIRST', null, true],
      ['52', later, 'RE_PROMISE', 'SIZES_FINISH_APART', false],
    ])
    expect(first.unchanged).toEqual([])
    expect(first.view.sizes.find((entry: Json) => entry.size === '52').current).toMatchObject({ date: later, source: 'RECORD', kind: 'RE_PROMISE', ownSize: true })
    // The other sizes now read the line's FIRST row (the date sales typed).
    for (const entry of first.view.sizes as Json[]) if (entry.size !== '52') expect(entry.current).toMatchObject({ date: typed, source: 'RECORD', kind: 'FIRST', ownSize: false })
    expect(first.view.history).toHaveLength(2)
    // The same request again: the stored answer, nothing written twice.
    const again = await ok('planner', 'POST', `/planning/promise/order-lines/${A.so2Blk}`, body, idempotencyKey)
    expect(again.replayed).toBe(true)
    // The same date without a key: nothing to write.
    expect((await ok('planner', 'POST', `/planning/promise/order-lines/${A.so2Blk}`, body)).written).toEqual([])
    const rows = await admin<{ size: string | null; kind: string; reasonCode: string | null; siteId: string | null; planVersionId: string | null }>(`SELECT size, kind, "reasonCode", "siteId", "planVersionId" FROM "PromiseRecord" WHERE "salesOrderLineId" = $1 ORDER BY "promisedAt", id`, [A.so2Blk])
    expect(rows.map((row) => [row.size, row.kind, row.reasonCode])).toEqual([
      [null, 'FIRST', null],
      ['52', 'RE_PROMISE', 'SIZES_FINISH_APART'],
    ])
    expect(rows[0]!.planVersionId).toBeNull()
    expect(rows[1]!.siteId === null).toBe(rows[1]!.planVersionId === null)
    const events = await admin<{ n: string }>(`SELECT count(*)::text AS n FROM "OutboxEvent" WHERE type = 'order_promise.recorded' AND subject = $1`, [A.so2])
    expect(events[0]!.n).toBe('1')
    // PLN-179: 54 is not covered by a valid certificate: refused in the gate's words, nothing written.
    const error = await refused('planner', 'POST', `/planning/promise/order-lines/${A.so2Blk}`, { sizes: [{ size: '54', date: later }] }, 409)
    expect(error.message).toMatch(/^Only sizes a valid certificate covers through their date are promised: /)
    expect(error.issues[0].path).toBe('body/sizes/0/date')
    // A day before today, a size not on the line; a reader may not record.
    expect((await refused('planner', 'POST', `/planning/promise/order-lines/${A.so2Blk}`, { sizes: [{ size: '52', date: plusDays(today, -1) }] }, 400)).issues[0].path).toBe('body/sizes/0/date')
    expect((await refused('planner', 'POST', `/planning/promise/order-lines/${A.so2Blk}`, { sizes: [{ size: '58', date: later }] }, 400)).issues[0].path).toBe('body/sizes/0/size')
    await refused('reader', 'POST', `/planning/promise/order-lines/${A.so2Blk}`, { sizes: [{ size: '50', date: later }] }, 403)
    // The history is append-only: the database refuses a change of a row.
    await expect(admin(`UPDATE "PromiseRecord" SET "promisedDate" = $2::date WHERE "salesOrderLineId" = $1`, [A.so2Blk, later])).rejects.toThrow()
  })
})

// ---- B-W2b-F44 (begin): a garment still to make is never promised for today; today counts only the minutes left -------------

describe('B-W2b-F44: never today for a garment to make, today only from now, on a fixed clock (Owner 2026-11-13, option A)', { timeout: 300_000 }, () => {
  afterEach(() => {
    vi.useRealTimers()
  })
  const pin = (date: string, time: string) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(localInstant(date, Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)), 'Europe/Rome'))
  }
  const DAYS: [string, string, string][] = [
    ['2026-11-18', 'a Wednesday', '2026-11-19'],
    ['2026-11-13', 'the last working day before a weekend', '2026-11-16'],
    ['2026-12-07', 'the day before an Italian holiday (Immacolata)', '2026-12-09'],
  ]
  for (const [date, label, next] of DAYS) {
    it(`${label}, ${date}: at 09:00 the rest of the day counts, at 17:30 nothing; to make is promised ${next} at the earliest, stock free today`, async () => {
      for (const time of ['09:00', '17:30']) {
        pin(date, time)
        const { answer, today: asked } = await ok('sales', 'POST', '/planning/promise/calculate', { siteId: A.site, styleId: A.jkt02, colourwayId: A.blk, sizes: [{ size: '50', quantity: 2 }, { size: '52', quantity: 1 }] })
        const view = await ok('reader', 'GET', `/planning/promise/order-lines/${A.so2Blk}`)
        vi.useRealTimers()
        const at = `${date} ${time}`
        expect(asked, at).toBe(date)
        // 50 is still to make: never today, the site's next working day at the earliest (the leather is there today).
        const s50 = sizeOf(answer, '50')
        expect(s50, at).toMatchObject({ state: 'MAKE', toMake: 2, date: next, readyDate: next, material: { date } })
        expect(s50.bridge.materialDays + s50.bridge.baseDays + s50.bridge.queueDays, at).toBe(s50.bridge.spanDays)
        expect(s50.bridge.finish, at).toBe(next)
        expect(answer.date, at).toBe(next)
        // 52 is made to stock and one is free: stock already made may still be promised for today.
        expect(sizeOf(answer, '52'), at).toMatchObject({ state: 'FROM_STOCK', fromStock: 1, toMake: 0, date })
        // Today only from now: at 09:00 the cutting starts today; at 17:30 the cutting centre's day is over (08:00-17:00), so
        // no step starts before the next working day.
        if (time === '09:00') expect(answer.steps[0].start, at).toBe(date)
        else expect((answer.steps as Json[]).every((step) => step.start >= next), `${at} ${JSON.stringify(answer.steps)}`).toBe(true)
        // The order line: a size still to make is proposed for the next working day at the earliest; when everything making it
        // finishes today or before (the board's day, a due date passed), exactly then.
        for (const size of view.sizes as Json[]) {
          if (size.state !== 'MAKE') continue
          expect(size.proposed >= next, `${at} size ${size.size} ${size.proposed}`).toBe(true)
          const finishes = (size.workOrders as Json[]).map((row) => (row.finish ?? date) as string)
          if (size.plannedOrders.length === 0 && size.uncovered === 0 && finishes.every((finish) => finish <= date)) expect(size.proposed, `${at} size ${size.size}`).toBe(next)
        }
      }
    })
  }
})
// B-W2b-F44 (end)

// ---- B-W2b-GB29 (begin): options in the material, the queue's DRAFT and planned work, the board's finish, held garments ----

describe('B-W2b-GB29: the open promise gaps (G223, G224)', { timeout: 300_000 }, () => {
  const officeScope = () => ({ audience: 'office' as const, tenantId: tenant, actorId: newId() })
  const siteRow = () => database.withScope(officeScope(), (client) => client.site.findUniqueOrThrow({ where: { id: A.site }, select: SITE_COLUMNS }))

  it("G223: a quote or calculator line's chosen options change its material (the liner's component only with the liner)", async () => {
    const options = await seedOptions({ db: database, namespace: ns })
    // SEED-JKT-05 is a made-up PPE jacket with no certificate yet: here it is a plain garment, so its sizes are made.
    await admin(`UPDATE "Style" SET "ppeCategory" = 'NOT_PPE', "ppeStandard" = NULL, "ppeClass" = NULL WHERE id = $1`, [options.jacketStyleId])
    const colourway = await one(`SELECT id FROM "Colourway" WHERE "styleId" = $1 AND code = 'BLK'`, [options.jacketStyleId])
    const ask = { siteId: A.site, styleId: options.jacketStyleId, colourwayId: colourway, revisionId: options.jacketRevisionId, sizes: [{ size: '52', quantity: 2 }] }
    const materialOf = (answer: Json): string[] => ((sizeOf(answer, '52').material?.arrivals ?? []) as Json[]).map((arrival) => arrival.itemId as string)
    const plain = (await ok('sales', 'POST', '/planning/promise/calculate', ask)).answer
    const lined = (await ok('sales', 'POST', '/planning/promise/calculate', { ...ask, optionValueIds: [options.valueIds.linerYes] })).answer
    expect(sizeOf(plain, '52').state, JSON.stringify(sizeOf(plain, '52'))).not.toBe('NOT_CERTIFIED')
    // The BOM line only with the liner (the removable liner we make, a sub-assembly) counts with the liner chosen, and only then.
    expect(materialOf(lined)).toContain(options.itemIds.linerComponent)
    expect(materialOf(plain)).not.toContain(options.itemIds.linerComponent)
    // The lines for every garment count in both.
    const shell = await one(`SELECT "itemId" AS id FROM "BomLine" WHERE id = $1`, [options.bomLineIds.shell])
    expect(materialOf(plain)).toContain(shell)
    expect(materialOf(lined)).toContain(shell)
  })

  it("G224: the promise's queue counts DRAFT work orders and the plan's planned make orders; the capacity screens do not", async () => {
    const wo2 = await one(`SELECT id FROM "WorkOrder" WHERE number = 'SEED-WO-0002'`)
    const template = await one(`SELECT id FROM "PlannedWorkOrder" WHERE kind = 'MAKE' AND status = 'PLANNED' ORDER BY id LIMIT 1`)
    const planned = newId()
    const due = plusDays(today, 20)
    await admin(
      `INSERT INTO "PlannedWorkOrder" SELECT (jsonb_populate_record(NULL::"PlannedWorkOrder", to_jsonb(p) || jsonb_build_object('id', $1::text, 'styleId', $2::text, 'colourwayId', $3::text, 'styleRevisionId', NULL, 'sizes', '[{"size":"50","quantity":3}]'::jsonb, 'quantity', 3, 'demand', '[]'::jsonb, 'dueDate', $4::text, 'startDate', $5::text, 'lineId', NULL, 'sizeGroup', NULL, 'firm', false, 'firmedAt', NULL, 'firmedById', NULL, 'protectedFields', '{}'::text[], 'protectedById', NULL, 'protectedAt', NULL))).* FROM "PlannedWorkOrder" p WHERE p.id = $6`,
      [planned, A.jkt02, A.blk, due, plusDays(today, 15), template],
    )
    const site = await siteRow()
    const [queue, screen] = await database.withScope(officeScope(), async (client) => [await promiseWorld(client, site, today), await capacityWorld(client, site, { from: today, to: plusDays(today, 90) }, today)])
    // The DRAFT WO-0002 books its sewing where the board placed it; the planned make order books every routing step on its due date.
    expect(queue.parts.some((part) => part.workOrderId === wo2)).toBe(true)
    const plannedParts = queue.parts.filter((part) => part.workOrderId === planned)
    const steps = await admin<{ n: string }>(`SELECT count(*)::text AS n FROM "RoutingOperation" r JOIN "StyleRevision" v ON v.id = r."revisionId" WHERE v."styleId" = $1 AND v.status = 'RELEASED' AND r."supplierId" IS NULL`, [A.jkt02])
    expect(plannedParts.length).toBe(Number(steps[0]!.n))
    expect(plannedParts.every((part) => part.laneKind === 'WORK_CENTRE' && part.pieces === 3 && part.placement.placedBy === 'DUE_DATE' && part.placement.date === due)).toBe(true)
    // Capacity & load stays the released work's (B-W2a-16).
    expect(screen.parts.some((part) => part.workOrderId === wo2 || part.workOrderId === planned)).toBe(false)
  })

  it("G224: available to promise expects a work order's garments at the board's planned finish, not its due date", async () => {
    const wo1 = await one(`SELECT id FROM "WorkOrder" WHERE number = 'SEED-WO-0001'`)
    const finish = (await admin<{ day: string; due: string }>(
      `SELECT to_char((max(s."endAt") - interval '1 millisecond') AT TIME ZONE 'Europe/Rome', 'YYYY-MM-DD') AS day, (SELECT to_char("dueDate", 'YYYY-MM-DD') FROM "WorkOrder" WHERE id = $1) AS due
         FROM "ScheduleSlot" s JOIN "PlanVersion" v ON v.id = s."planVersionId" AND v.kind = 'WORKING' WHERE s."workOrderId" = $1`,
      [wo1],
    ))[0]!
    expect(finish.day).not.toBe(finish.due) // the premise: the board finishes it before its due date
    const answer = await ok('planner', 'GET', `/planning/promise/atp?siteId=${A.site}&styleId=${A.jkt02}&weeks=8`)
    const blk52 = ((answer.colourways as Json[]).find((entry) => entry.colourway.code === 'BLK')!.sizes as Json[]).find((entry) => entry.size === '52')!
    const source = (blk52.sources as Json[]).find((entry) => entry.kind === 'WORK_ORDER' && entry.id === wo1)
    expect(source, JSON.stringify(blk52.sources)).toMatchObject({ date: finish.day })
  })

  it('G224: finished garments under a quality hold are not on hand to promise', async () => {
    const wo1 = await one(`SELECT id FROM "WorkOrder" WHERE number = 'SEED-WO-0001'`)
    const company = await one(`SELECT "companyId" AS id FROM "Site" WHERE id = $1`, [A.site])
    const opening = (await admin<{ createdById: string }>(`SELECT "createdById" FROM "StockMove" WHERE reason = 'OPENING' LIMIT 1`))[0]!
    const onHand = async (): Promise<number> => {
      const answer = await ok('planner', 'GET', `/planning/promise/atp?siteId=${A.site}&styleId=${A.jkt02}&weeks=8`)
      return ((answer.colourways as Json[]).find((entry) => entry.colourway.code === 'BLK')!.sizes as Json[]).find((entry) => entry.size === '52')!.onHand as number
    }
    const before = await onHand()
    // WO-0001 puts 2 finished BLK 52 garments into A1's finished goods: on hand.
    await admin(
      `INSERT INTO "StockMove" (id, "tenantId", "companyId", "siteId", reason, "itemId", "toLocationId", "workOrderId", quantity, uom, "baseQuantity", reference, "idempotencyKey", "occurredAt", "createdById")
       VALUES ($1, $2, $3, $4, 'PRODUCTION_RECEIPT', $5, $6, $7, 2, 'PCS', 2, 'WO-0001 batch', $8, now(), $9)`,
      [newId(), tenant, company, A.site, A.blk52, A.fg, wo1, `promise-receipt-${run}`, opening.createdById],
    )
    expect(await onHand()).toBe(before + 2)
    // A quality hold of WO-0001 keeps its garments from packing: they are no longer promised from stock.
    await admin(
      `INSERT INTO "QualityHold" (id, "tenantId", "companyId", "siteId", number, "subjectType", "subjectIds", "reasonCode", "reasonNote", "placedAt", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, 'WorkOrder', ARRAY[$6::uuid], 'QUALITY_CHECK', 'A stitching fault seen at final inspection.', now(), now(), now())`,
      [newId(), tenant, company, A.site, `TEST-HLD-${run}`, wo1],
    )
    expect(await onHand()).toBe(before)
  })
})
// B-W2b-GB29 (end)
