import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedAuth } from '../../../../../../packages/factory-db/seed/auth'
import { seed as seedFiles } from '../../../../../../packages/factory-db/seed/files'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduction } from '../../../../../../packages/factory-db/seed/production'
import { seed as seedRoles } from '../../../../../../packages/factory-db/seed/roles'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { alphaPromise, findMarkers, markersOf, productionTwoBrands, twoBrandIds, twoBrandSessions, type Marker, type ProductionTwoBrands } from '../../production/testing/two-brands'
import { forgetProgress } from '../portal-orders/progress'
import { FINISH_SOURCES } from '@nexus/factory-domain/planning/promise-keep/risk' // F-SA-234b
import { SHARED_WORK_ORDER_WORDS } from './production-read' // B-OP-021
// B-OO-007: after production; the portal stays out of the office read.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { placeOf, waitingOn, type BlockerKind, type BlockerSub } from '@nexus/factory-domain/production-brand/waiting'
// B-OO-008: the real answerer (the threads' owner chain), the live places, the order read's live rule for People.
import { supervisorPeople } from '../../production/testing/two-brands'
import { ORDER_LIVE_EVENTS } from './views'

/**
 * B-SA-031 / B-SA-032 — the office's read of one sales order's production (`GET /sales/orders/:orderId/production`) and its
 * dates alone (`GET /sales/orders/:orderId/milestones`). Sales page plan P2, P3, P4, P16; 13-backend B1, B12; review WP-3. The
 * Owner rule 2026-11-16: "One brand must not be able to see anything related to any other brand. But we, as the production unit,
 * should be able to see it all. And manage it all as well."
 *
 * On the local stack with the app's real routes: a throwaway PostgreSQL 17 database from the migrations (the runtime login), the
 * core, auth, roles, files, production and numbering seeds (Brand Alpha = the seeds' P1) and the production two-brand harness
 * (each brand's DRAFT work order of its own line; Brand Beta's on the threads' SEED-SO-B001 with its open issue; a work order
 * made before the one-customer rule with a cell of each brand). The test adds two more orders of Alpha, SO-A1 (40 pieces) and
 * SO-A2 (60), made by ONE work order of 100 pieces through the real route; a cut order that cuts SO-A1's cell with a cell of
 * Beta's work order; a raise of Alpha's health with an office note; a gate on Alpha's order. Sessions: `office.all` (every
 * customer), `office.p1` / `office.p2` (one customer each) with the production rights, and the Sales template's rights alone
 * (orders.view: no workorders.view, no planning.view) over every customer and over Alpha only. Every name is made up.
 *
 * Run with `node scripts/factory/run-pg-tests.mjs modules/sales/orders/production-read`.
 */

const ns = 'sa031-production-read'
const ids = twoBrandIds(ns)
const PERMISSIONS: Permission[] = ['orders.view', 'workorders.view', 'workorders.manage', 'quality.ncr.view', 'quality.inspections.view', 'planning.promise.view', 'threads.read']
const grant = (permissions: Permission[], parties: Grant['parties']): Grant => ({ permissions, companies: 'all', sites: 'all', parties })
const session = (...grants: Grant[]): SessionContext => ({ audience: 'office', tenantId: ids.tenantId, actorId: newId(), grants })
const SESSIONS: Record<string, SessionContext> = {
  ...twoBrandSessions(ids.tenantId, ids.a, ids.b, PERMISSIONS),
  // The Sales template's reach of production: orders.view alone.
  'sales.all': session(grant(['orders.view'], 'all')),
  'sales.p1': session(grant(['orders.view'], [ids.a])),
}
const B_SESSIONS = new Set(['office.p2'])

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let w: ProductionTwoBrands
let aMarkers: Marker[]
let bMarkers: Marker[]
const alpha = { so1: newId(), so2: newId(), line1: newId(), line2: newId(), workOrderId: '', workOrderNumber: '', cutOrder: newId(), gate: newId() }
const NOTE = 'T-SA031 office note: the leather supplier is two days late'

type Json = Record<string, any>
const seenByB: unknown[] = []
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const lit = (value: string): string => {
  if (!isUuid(value)) throw new Error(`not an id: ${value}`)
  return `'${value}'`
}
async function call(sessionName: string, url: string): Promise<{ status: number; body: Json; raw: string }> {
  const response = await app.inject({ method: 'GET', url, headers: { 'x-test-session': sessionName } })
  const body = response.headers['content-type']?.toString().startsWith('application/json') ? (response.json() as Json) : {}
  if (B_SESSIONS.has(sessionName)) seenByB.push(body)
  return { status: response.statusCode, body, raw: response.body }
}
async function ok(sessionName: string, url: string): Promise<Json> {
  const answer = await call(sessionName, url)
  expect(answer.status, `GET ${url}: ${answer.raw.slice(0, 600)}`).toBe(200)
  return answer.body
}
const production = (orderId: string, parts?: string) => `/sales/orders/${orderId}/production${parts ? `?parts=${parts}` : ''}`
const workOrderOf = (answer: Json, workOrderId: string): Json | undefined => (answer.work.workOrders as Json[]).find((row) => row.id === workOrderId)

beforeAll(async () => {
  forgetProgress()
  db = await migratedDatabase('sa031_prod_read')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  for (const seed of [seedCore, seedAuth, seedRoles, seedFiles]) await seed({ db: database, namespace: ns })
  await seedProduction({ db: database, namespace: ns })
  await seedNumbering({ db: database, namespace: ns })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
  w = await productionTwoBrands({ db, database, app, namespace: ns })
  expect(w.a.partyId).toBe(ids.a)

  // Alpha's SO-A1 (40 pieces: 20 of 50, 20 of 52) and SO-A2 (60 of 54) of our own collection's jacket, made by ONE work order of
  // 100 pieces. A work order holds one cell per colourway and size (production/work-orders cells.ts clashProblems), so the two
  // orders' lines of the one colourway ask different sizes.
  const [harnessLine] = await admin<{ colourwayId: string; companyId: string }>(`SELECT "colourwayId", "companyId" FROM "SalesOrderLine" WHERE id = $1`, [w.a.salesOrderLineId])
  const actorId = seedUuid(ns, 'actor')
  const sizesOf: Readonly<Record<'A1' | 'A2', readonly (readonly [string, number])[]>> = { A1: [['50', 20], ['52', 20]], A2: [['54', 60]] }
  await database.withScope({ audience: 'office', tenantId: ids.tenantId, actorId }, (client) =>
    client.$transaction(async (tx) => {
      for (const [orderId, lineId, tag] of [[alpha.so1, alpha.line1, 'A1'], [alpha.so2, alpha.line2, 'A2']] as const) {
        const pieces = sizesOf[tag].reduce((sum, [, quantity]) => sum + quantity, 0)
        await tx.salesOrder.create({
          data: { id: orderId, companyId: harnessLine!.companyId, partyId: ids.a, number: `T-SA031-SO-${tag}`, customerRef: `T-SA031-PO-${tag}`, status: 'CONFIRMED', orderDate: new Date('2026-11-03T00:00:00.000Z'), taxMode: 'IT_B2B', billTo: { legalName: 'Made-up customer' }, shipTo: { name: 'Made-up workshop' }, promiseDate: new Date(`${alphaPromise()}T00:00:00.000Z`) },
          select: { id: true },
        })
        await tx.salesOrderLine.create({
          data: { id: lineId, companyId: harnessLine!.companyId, orderId, partyId: ids.a, seq: 10, kind: 'SIZE_GRID', styleId: w.styleId, colourwayId: harnessLine!.colourwayId, quantity: pieces, unitPrice: '100.000000', netAmount: pieces * 10_000, vatRatePct: '22.00', vatAmount: pieces * 2_200 },
          select: { id: true },
        })
        await tx.salesOrderLineSize.createMany({ data: sizesOf[tag].map(([size, quantity]) => ({ id: newId(), lineId, partyId: ids.a, size, quantity })) })
      }
    }),
  )
  const made = await app.inject({
    method: 'POST',
    url: '/production/work-orders',
    headers: { 'x-test-session': 'office.all' },
    payload: { siteId: w.siteId, lines: [{ salesOrderLineId: alpha.line1, sizes: [{ size: '50', quantity: 20 }, { size: '52', quantity: 20 }] }, { salesOrderLineId: alpha.line2, sizes: [{ size: '54', quantity: 60 }] }] },
  })
  expect(made.statusCode, made.body).toBe(201)
  ;({ id: alpha.workOrderId, number: alpha.workOrderNumber } = (made.json() as { workOrder: { id: string; number: string } }).workOrder)

  // A cut order that cuts SO-A1's size 50 with one of Beta's cells; Alpha's health raised by a person with an office note; a gate.
  const [cellA1] = await admin<{ id: string }>(`SELECT c.id FROM "WorkOrderSize" c WHERE c."workOrderId" = $1 AND c."salesOrderLineId" = $2 AND c.size = '50'`, [alpha.workOrderId, alpha.line1])
  const [cellB] = await admin<{ id: string }>(`SELECT id FROM "WorkOrderSize" WHERE "workOrderId" = $1 ORDER BY id LIMIT 1`, [w.b.workOrderId])
  const [item] = await admin<{ id: string }>(`SELECT id FROM "Item" WHERE "tenantId" = $1 ORDER BY id LIMIT 1`, [ids.tenantId])
  const today = businessDate(new Date())
  await admin(
    `BEGIN;
     SET LOCAL session_replication_role = replica;
     INSERT INTO "CutOrder" (id, "tenantId", "companyId", "siteId", number, kind, "itemId") VALUES (${lit(alpha.cutOrder)}, ${lit(ids.tenantId)}, ${lit(w.companyId)}, ${lit(w.siteId)}, 'T-SA031-CUT-1', 'FABRIC', ${lit(item!.id)});
     INSERT INTO "CutOrderLine" (id, "tenantId", "siteId", "cutOrderId", seq, "workOrderId", "workOrderSizeId", quantity) VALUES
       (${lit(newId())}, ${lit(ids.tenantId)}, ${lit(w.siteId)}, ${lit(alpha.cutOrder)}, 1, ${lit(alpha.workOrderId)}, ${lit(cellA1!.id)}, 20),
       (${lit(newId())}, ${lit(ids.tenantId)}, ${lit(w.siteId)}, ${lit(alpha.cutOrder)}, 2, ${lit(w.b.workOrderId)}, ${lit(cellB!.id)}, 2);
     UPDATE "BrandOrderProduction" SET health = 'ON_TRACK', "healthSet" = 'AT_RISK', "healthReasonCode" = 'MATERIAL_LATE', "healthNote" = '${NOTE}', "healthSetAt" = now(), "healthSetById" = ${lit(actorId)}, "healthSetUntil" = ('${today}'::date + 7) WHERE "salesOrderId" = ${lit(w.a.salesOrderId)};
     INSERT INTO "OrderGate" (id, "tenantId", "companyId", "partyId", "salesOrderId", kind, "targetDate") VALUES (${lit(alpha.gate)}, ${lit(ids.tenantId)}, ${lit(w.companyId)}, ${lit(ids.a)}, ${lit(w.a.salesOrderId)}, 'PP_SAMPLE', ('${today}'::date + 3));
     COMMIT;`,
  )

  aMarkers = [
    ...(await markersOf(db, ids.a)),
    { label: 'A order', text: w.a.salesOrderId },
    { label: 'A SO-A1', text: alpha.so1 },
    { label: 'A SO-A2', text: alpha.so2 },
    { label: 'A work order', text: alpha.workOrderId },
    { label: 'A work order number', text: alpha.workOrderNumber },
    { label: 'A note', text: NOTE },
  ]
  bMarkers = [...(await markersOf(db, ids.b)), { label: 'B order', text: w.b.salesOrderId }, { label: 'B work order', text: w.b.workOrderId }, { label: 'B work order number', text: w.b.workOrderNumber }]
}, 300_000)

afterAll(async () => {
  forgetProgress()
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('B-SA-031 GET /sales/orders/:orderId/production — the order’s OWN pieces', { timeout: 60_000 }, () => {
  it('counts only the order’s own cells when one work order makes SO-A1 and SO-A2 of Alpha (40 of 100)', async () => {
    const answer = await ok('office.all', production(alpha.so1))
    expect(answer.order).toMatchObject({ id: alpha.so1, number: 'T-SA031-SO-A1', status: 'CONFIRMED' })
    expect(answer.parts).toEqual(['headline', 'lines', 'work', 'dates', 'quality', 'people', 'changes'])
    expect(answer.withheld).toEqual([])
    expect(answer.refreshSeconds).toBe(60)
    // The line: 40 ordered, 40 in work orders — never the work order's 100.
    expect(answer.lines).toHaveLength(1)
    expect(answer.lines[0]).toMatchObject({ lineId: alpha.line1, ordered: 40, inWorkOrders: 40, notInWorkOrders: false, shipped: 0 })
    expect(answer.lines[0].sizes.map((size: Json) => [size.size, size.ordered]).sort()).toEqual([['50', 20], ['52', 20]])
    // The work order with THIS order's share, and the other order of the same customer it also makes, by number.
    const row = workOrderOf(answer, alpha.workOrderId)!
    // A draft: nothing cut or sewn counted yet (null, never a made-up 0); nothing released by quality (0).
    expect(row.own).toEqual({ cells: 2, pieces: 40, cut: null, sewn: null, checked: 0 })
    expect(row.alsoMakes).toEqual({ orders: [{ id: alpha.so2, number: 'T-SA031-SO-A2' }], more: 0 })
    expect(row).toMatchObject({ number: alpha.workOrderNumber, status: 'DRAFT', sharedWithOtherCustomers: false })
    expect(JSON.stringify(answer)).not.toMatch(/"pieces":100\b/)
    // A cut order that also cuts Beta's cell: "cut together with other work" — no other id, number or count.
    expect(row.cutWithOtherWork).toBe(true)
    expect(findMarkers(answer, bMarkers)).toEqual([])
    expect(JSON.stringify(answer)).not.toContain('T-SA031-CUT-1')
    // Every word block carries both languages.
    expect(() => partsWords(answer)).not.toThrow()
    // SO-A2 reads its own 60.
    const other = await ok('office.all', production(alpha.so2, 'lines,work'))
    expect(other.lines[0]).toMatchObject({ ordered: 60, inWorkOrders: 60 })
    expect(workOrderOf(other, alpha.workOrderId)!.own.pieces).toBe(60)
    expect(other).not.toHaveProperty('headline')
  })

  it('headline: the plain stage, counts in work (no names), the health with its raise, who acts next in words, the promise, the urgencies', async () => {
    const answer = await ok('office.all', production(w.a.salesOrderId, 'headline'))
    expect(Object.keys(answer).sort()).toEqual(['asOf', 'headline', 'order', 'parts', 'refreshSeconds', 'withheld'])
    const headline = answer.headline
    expect(headline.stage === null || typeof headline.stage.words.en === 'string').toBe(true)
    expect(headline.inWork).toEqual({ bundles: expect.any(Number), pieces: expect.objectContaining({ cutting: expect.any(Number) }) })
    expect(headline.health).toMatchObject({ code: 'AT_RISK', computed: 'ON_TRACK', raise: { reasonCode: 'MATERIAL_LATE', note: NOTE } })
    expect(typeof headline.waiting.words.en).toBe('string')
    for (const blocker of headline.waiting.blockers) expect(typeof blocker.words.it).toBe('string')
    expect(headline.promise).toMatchObject({ date: alphaPromise(), moves: 0 })
    expect(headline.urgency.officePriority).toMatchObject({ level: 'NORMAL' })
    expect(Array.isArray(headline.holdNotes)).toBe(true)
    // Worker privacy: no person of the floor, no station, no per-person output.
    expect(JSON.stringify(answer)).not.toMatch(/worker|operator|station|displayName/i)
  })

  it('the parts by right: the Sales template reads lines, headline, dates and changes; work, people, the office notes, quality and the forecast are withheld (null), never empty', async () => {
    const answer = await ok('sales.all', production(w.a.salesOrderId))
    expect(answer.withheld).toEqual(['work', 'people', 'headline.notes', 'quality.ncrs', 'quality.final', 'dates.forecast']) // B-PT-018
    expect(answer.work).toBeNull()
    expect(answer.people).toBeNull()
    expect(answer.quality).toEqual({ ncrs: null, final: null }) // B-PT-018: no issues block
    expect(answer.dates.forecast).toBeNull()
    expect(answer.headline.holdNotes).toBeNull()
    // The raise is read (the chip and its reason), never the office's note or who raised it.
    expect(answer.headline.health.raise).toMatchObject({ reasonCode: 'MATERIAL_LATE', note: null, by: null, at: null })
    expect(JSON.stringify(answer)).not.toContain(NOTE)
    // The pieces stay the order's own (like progress=true on the list).
    expect(answer.lines.length).toBeGreaterThan(0)
  })

  it('people: the supervisor, the backup, who answers the customer and the places — a site, a line or a workshop; never an operator, a count or an output', async () => {
    const answer = await ok('office.all', production(w.a.salesOrderId, 'people'))
    const people = answer.people
    expect(Object.keys(people).sort()).toEqual(['answersCustomer', 'backup', 'places', 'supervisor'])
    expect(people.places.length).toBeGreaterThan(0)
    for (const place of people.places) {
      // B-OO-008: + kind (PLANT | WORKSHOP) and since (a workshop's issued day). oo-fx3: the six keys in sorted order ('since' < 'site').
      expect(Object.keys(place).sort()).toEqual(['kind', 'line', 'since', 'site', 'team', 'workshop'])
      if (place.team) expect(Object.keys(place.team).sort()).toEqual(['code', 'name'])
    }
    expect(keysOf(people).filter((key) => /count|output|worker|operator|member/i.test(key))).toEqual([])
  })

  it('changes: the customer’s requests still waiting on the order', async () => {
    const answer = await ok('office.all', production(w.a.salesOrderId, 'changes'))
    expect(Array.isArray(answer.changes.openRequests)).toBe(true)
    for (const request of answer.changes.openRequests) expect(Object.keys(request).sort()).toEqual(['batchId', 'id', 'kind', 'since', 'status'])
  })

  it('refuses an unknown part in words', async () => {
    const answer = await call('office.all', production(w.a.salesOrderId, 'lines,money'))
    expect([answer.status, answer.body.error?.message]).toEqual([400, "Not a part of the order's production."])
  })

  it('the brand wall: a Beta-limited person gets 404 on Alpha’s order, word for word the answer of an unknown id', async () => {
    const unknown = await call('office.p2', production(newId()))
    for (const url of [production(w.a.salesOrderId), production(alpha.so1, 'lines'), production(alpha.so2, 'headline')]) {
      const refused = await call('office.p2', url)
      expect([refused.status, refused.body.error?.message], url).toEqual([404, 'Sales order not found.'])
      expect(refused.body.error?.message).toBe(unknown.body.error?.message)
      expect(unknown.status).toBe(404)
    }
    // Beta's own order reads, and nothing of Alpha is in it (the mixed work order's Alpha cell, Alpha's orders, the cut order).
    const own = await ok('office.p2', production(w.b.salesOrderId))
    expect(findMarkers(own, aMarkers)).toEqual([])
  })
})

/** Every key of an answer, at every depth. */
function keysOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysOf)
  if (value && typeof value === 'object') return Object.entries(value as Json).flatMap(([key, inner]) => [key, ...keysOf(inner)])
  return []
}

/** Every word block of an answer has both languages. */
function partsWords(answer: Json): void {
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(walk)
    if (value && typeof value === 'object') {
      const object = value as Json
      if ('it' in object || 'en' in object) {
        if (typeof object.it !== 'string' || typeof object.en !== 'string') throw new Error(`words without both languages: ${JSON.stringify(object)}`)
      }
      Object.values(object).forEach(walk)
    }
  }
  walk(answer)
}

describe('B-SA-032 work, dates and quality: what is made together with other work lends nothing of another customer', { timeout: 60_000 }, () => {
  it('a work order made before the one-customer rule: shown and marked for an every-customer reader, counted (never named) for an Alpha-limited one — its Alpha cell still counts in the order’s own pieces', async () => {
    const all = await ok('office.all', production(w.a.salesOrderId, 'lines,work'))
    const mixed = workOrderOf(all, w.mixed.workOrderId)!
    expect(mixed).toMatchObject({ number: w.mixed.number, sharedWithOtherCustomers: true })
    // Beta's order is neither named nor counted in "also makes".
    expect(mixed.alsoMakes).toEqual({ orders: [], more: 0 })
    expect(all.work.workOrdersLeftOut).toBe(0)
    expect(findMarkers(all.work, bMarkers)).toEqual([])
    const limited = await ok('office.p1', production(w.a.salesOrderId, 'lines,work,people'))
    expect(workOrderOf(limited, w.mixed.workOrderId)).toBeUndefined()
    expect(limited.work.workOrdersLeftOut).toBe(1)
    expect(JSON.stringify(limited)).not.toContain(w.mixed.workOrderId)
    expect(JSON.stringify(limited)).not.toContain(w.mixed.number)
    // The order's own pieces: Alpha's size 54 cell on the mixed work order counts (2 + 2 + 1 = 5 of the 10 in work orders).
    expect(limited.lines.find((line: Json) => line.lineId === w.a.salesOrderLineId)).toMatchObject({ ordered: 10, inWorkOrders: 5 })
    expect(all.lines.find((line: Json) => line.lineId === w.a.salesOrderLineId)).toMatchObject({ inWorkOrders: 5 })
    expect(findMarkers(limited, bMarkers)).toEqual([])
  })

  // B-OO-010: the gates now carry what this reader may do (Planning's own rule): the Sales template reads each held, by the right it lacks.
  it('dates: the Sales template (no planning.view) reads its order’s gates and milestones, each move held by the right it lacks; the forecast only with planning.promise.view', async () => {
    const answer = await ok('sales.p1', production(w.a.salesOrderId, 'dates'))
    const gate = (answer.dates.gates as Json[]).find((row) => row.id === alpha.gate)
    expect(gate).toMatchObject({ kind: 'PP_SAMPLE', state: 'WAITING', version: expect.any(Number) })
    expect(gate!.actions).toMatchObject({
      pass: { allowed: false, needs: 'planning.milestones.manage' },
      startBefore: { allowed: false, needs: 'planning.milestones.override' },
      edit: { allowed: false, needs: 'planning.milestones.manage' },
      remove: { allowed: false, needs: 'planning.milestones.manage' },
    })
    // B-PT-006: the dates part now carries Planning's own mayAddGate — for the Sales template refused by the right it lacks.
    expect(answer.dates.mayAddGate).toEqual({ allowed: false, needs: 'planning.milestones.manage', refusal: null })
    expect((answer.dates.milestones as Json[]).map((row) => row.kind)).toEqual(expect.arrayContaining(['GATE', 'SHIP']))
    expect(answer.dates.planned).toEqual({ cutStart: null, sewStart: null, finish: null })
    expect(answer.withheld).toEqual(['dates.forecast'])
    expect(answer.dates.forecast).toBeNull()
    const full = await ok('office.all', production(w.a.salesOrderId, 'dates'))
    expect(Array.isArray(full.dates.forecast)).toBe(true)
    expect(full.withheld).toEqual([])
    // F-SA-234b: each line's forecast says what sets its day (the order page's by-line forecast reads it from here).
    for (const row of full.dates.forecast as Json[]) expect(FINISH_SOURCES as readonly unknown[]).toContain(row.source)
  })

  it('GET …/milestones is the dates part alone (orders.view); Beta-limited: 404 as an unknown order', async () => {
    const answer = await ok('sales.all', `/sales/orders/${w.a.salesOrderId}/milestones`)
    expect(Object.keys(answer).sort()).toEqual(['asOf', 'dates', 'order', 'withheld'])
    expect((answer.dates.gates as Json[]).map((row) => row.id)).toContain(alpha.gate)
    const unknown = await call('office.p2', `/sales/orders/${newId()}/milestones`)
    const refused = await call('office.p2', `/sales/orders/${w.a.salesOrderId}/milestones`)
    expect([refused.status, refused.body.error?.message]).toEqual([404, 'Sales order not found.'])
    expect(refused.body.error?.message).toBe(unknown.body.error?.message)
  })

  // B-PT-018: the order's issues left this read (the ONE issues list holds them and their wall: production/issues tests); the
  // quality part keeps its NCRs and final checks behind the wall, and never names another customer.
  it('quality: the order’s own NCRs and final checks behind the wall, no issues block; nothing of the other customer', async () => {
    const answer = await ok('office.p2', production(w.b.salesOrderId, 'quality'))
    expect(Object.keys(answer.quality as Json).sort()).toEqual(['final', 'ncrs'])
    expect(Array.isArray(answer.quality.ncrs)).toBe(true)
    expect(Array.isArray(answer.quality.final)).toBe(true)
    expect(findMarkers(answer, aMarkers)).toEqual([])
    expect(JSON.stringify(answer)).not.toContain(w.production.issue.id)
  })

  it('nothing Beta’s person got names anything of Alpha', () => {
    expect(seenByB.length).toBeGreaterThan(0)
    for (const body of seenByB) expect(findMarkers(body, aMarkers)).toEqual([])
  })
})

// ── B-SA-043 (sales page plan R1; review P6-4): extra pieces told honestly, office only ──
describe('B-SA-043: the order’s lines name the pieces made extra per size (office only)', { timeout: 60_000 }, () => {
  it('a line lowered under what is already cut reads its extra pieces per size, in words', async () => {
    // Alpha's work order in progress, with 20 of SO-A1's size 50 on a cut order; SO-A1 now wants 15 of it (a change after cutting).
    await admin(
      `BEGIN;
       SET LOCAL session_replication_role = replica;
       UPDATE "WorkOrder" SET status = 'IN_PROGRESS', "releasedAt" = now(), "startedAt" = now() WHERE id = ${lit(alpha.workOrderId)};
       UPDATE "SalesOrderLineSize" SET quantity = 15 WHERE "lineId" = ${lit(alpha.line1)} AND size = '50';
       COMMIT;`,
    )
    forgetProgress()
    const answer = await ok('office.all', production(alpha.so1, 'lines'))
    const line = (answer.lines as Json[])[0]!
    expect(line).toMatchObject({ lineId: alpha.line1, madeExtra: 5 })
    expect((line.sizes as Json[]).find((size) => size.size === '50')).toMatchObject({ madeExtra: 5, madeExtraWords: { en: 'Size 50: 5 more than ordered (cut or planned to cut)', it: "Taglia 50: 5 in più dell'ordine (tagliati o da tagliare)" } }) // B-OO-015: the words say what they count (walk follow-up: the size first)
    expect((line.sizes as Json[]).find((size) => size.size === '52')).toMatchObject({ madeExtra: 0, madeExtraWords: null })
  })
})
// ── end B-SA-043 ──

// ── B-OP-021 (order page plan N1; 13-backend §3 B4, B6; review R-11, R-16) ──
/**
 * What the order page acts on in place: each work order with its version, kind, release, priority, its cells of THIS order's lines
 * only and the reader's rights by can() over it — one made before the one-customer rule read-only, in words; the ONE waiting list:
 * each blocker names its record (a work order only for a reader who reaches it) and what a customer request waiting on us is (an
 * open request, a counter-offer agreed or lapsed, a reported problem). The test adds to SO-A1 an open request and two countered ones
 * (the customer agreed to one counter-offer, the other lapsed), and a plain production hold on the mixed work order.
 */
describe('B-OP-021: work orders with version, own cells and rights; the ONE waiting list names each record', { timeout: 60_000 }, () => {
  const ask = { open: newId(), agreed: newId(), lapsed: newId(), counterAgreed: newId(), counterLapsed: newId() }
  const hold = newId()

  beforeAll(async () => {
    SESSIONS['office.release'] = session(grant(['orders.view', 'workorders.view', 'workorders.release', 'workorders.hold'], 'all'))
    const actorId = seedUuid(ns, 'actor')
    const t = lit(ids.tenantId)
    const company = lit(w.companyId)
    const alphaParty = lit(ids.a)
    await admin(
      `BEGIN;
       SET LOCAL session_replication_role = replica;
       INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", status, "answeredAt") VALUES
         (${lit(ask.counterAgreed)}, ${t}, ${company}, 'OrderChangeRequest', ${lit(ask.agreed)}, ${alphaParty}, 'REVISED_ORDER', 'T-OP021 counter-offer (made up)', now() + interval '3 days', 'APPROVED', now() - interval '1 day'),
         (${lit(ask.counterLapsed)}, ${t}, ${company}, 'OrderChangeRequest', ${lit(ask.lapsed)}, ${alphaParty}, 'REVISED_ORDER', 'T-OP021 counter-offer (made up)', now() - interval '1 day', 'EXPIRED', NULL);
       INSERT INTO "OrderChangeRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, status, "createdAt", "counterApprovalId", "counteredAt") VALUES
         (${lit(ask.open)}, ${t}, ${company}, ${alphaParty}, ${lit(alpha.so1)}, 'CHANGE', 'OPEN', now() - interval '3 days', NULL, NULL),
         (${lit(ask.agreed)}, ${t}, ${company}, ${alphaParty}, ${lit(alpha.so1)}, 'CHANGE', 'COUNTERED', now() - interval '6 days', ${lit(ask.counterAgreed)}, now() - interval '5 days'),
         (${lit(ask.lapsed)}, ${t}, ${company}, ${alphaParty}, ${lit(alpha.so1)}, 'CHANGE', 'COUNTERED', now() - interval '6 days', ${lit(ask.counterLapsed)}, now() - interval '5 days');
       INSERT INTO "WorkOrderHold" (id, "tenantId", "companyId", "siteId", "workOrderId", kind, "reasonCode", status, "placedAt", "placedById")
         SELECT ${lit(hold)}, ${t}, "companyId", "siteId", id, 'PRODUCTION', 'OTHER', 'ACTIVE', now() - interval '1 day', ${lit(actorId)} FROM "WorkOrder" WHERE id = ${lit(w.mixed.workOrderId)};
       COMMIT;`,
    )
    forgetProgress()
  }, 180_000)

  it('a work order carries its version, kind, release and priority, and its cells of THIS order only (never SO-A2’s)', async () => {
    const answer = await ok('office.all', production(alpha.so1, 'work'))
    const row = workOrderOf(answer, alpha.workOrderId)!
    const [stored] = await admin<{ version: number; kind: string; priority: number; releasedAt: Date | null }>(`SELECT version, kind::text AS kind, priority, "releasedAt" FROM "WorkOrder" WHERE id = $1`, [alpha.workOrderId])
    expect(row).toMatchObject({ version: stored!.version, kind: stored!.kind, priority: stored!.priority, releasedAt: stored!.releasedAt ? stored!.releasedAt.toISOString() : null })
    const own = await admin<{ id: string; size: string; quantity: number }>(`SELECT id, size, quantity FROM "WorkOrderSize" WHERE "workOrderId" = $1 AND "salesOrderLineId" = $2 ORDER BY size`, [alpha.workOrderId, alpha.line1])
    expect((row.cells as Json[]).map((cell) => [cell.id, cell.size, cell.quantity]).sort()).toEqual(own.map((cell) => [cell.id, cell.size, cell.quantity]).sort())
    for (const cell of row.cells as Json[]) {
      expect(cell.salesOrderLineId).toBe(alpha.line1)
      expect(cell.cut === null || typeof cell.cut === 'number').toBe(true)
    }
    // SO-A2's cell of the same work order (its 54) is never one of SO-A1's.
    expect((row.cells as Json[]).map((cell) => cell.size)).not.toContain('54')
    const other = workOrderOf(await ok('office.all', production(alpha.so2, 'work')), alpha.workOrderId)!
    expect((other.cells as Json[]).map((cell) => [cell.salesOrderLineId, cell.size])).toEqual([[alpha.line2, '54']])
  })

  it('rights by can() over the work order: manage for the manager, release and hold for the release desk, nothing for the Sales template', async () => {
    const manager = workOrderOf(await ok('office.all', production(alpha.so1, 'work')), alpha.workOrderId)!
    expect(manager.rights).toEqual({ manage: true, release: false, hold: false, why: null })
    const desk = workOrderOf(await ok('office.release', production(alpha.so1, 'work')), alpha.workOrderId)!
    expect(desk.rights).toEqual({ manage: false, release: true, hold: true, why: null })
    // A person limited to Alpha reaches Alpha's own work order with the same rights.
    expect(workOrderOf(await ok('office.p1', production(alpha.so1, 'work')), alpha.workOrderId)!.rights).toEqual({ manage: true, release: false, hold: false, why: null })
  })

  it('a work order shared with other customers (R-11) is read-only from the order, in words; it shows only this order’s cells', async () => {
    const answer = await ok('office.all', production(w.a.salesOrderId, 'work'))
    const mixed = workOrderOf(answer, w.mixed.workOrderId)!
    expect(mixed.sharedWithOtherCustomers).toBe(true)
    expect(mixed.rights).toEqual({ manage: false, release: false, hold: false, why: SHARED_WORK_ORDER_WORDS })
    expect(SHARED_WORK_ORDER_WORDS).toEqual({ en: 'Shared with other customers: change it on its page.', it: 'Condiviso con altri clienti: cambialo dalla sua pagina.' })
    expect((mixed.cells as Json[]).length).toBeGreaterThan(0)
    for (const cell of mixed.cells as Json[]) expect(cell.salesOrderLineId).toBe(w.a.salesOrderLineId)
    expect(findMarkers(mixed, bMarkers)).toEqual([])
  })

  it('the ONE waiting list: an open request, an agreed and a lapsed counter-offer wait on us, each naming its request', async () => {
    const { headline } = await ok('office.all', production(alpha.so1, 'headline'))
    const brandRequests = (headline.waiting.blockers as Json[]).filter((blocker) => blocker.kind === 'BRAND_REQUEST')
    expect(brandRequests).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ on: 'US', sub: 'REQUEST', ref: { type: 'OrderChangeRequest', id: ask.open } }),
        expect.objectContaining({ on: 'US', sub: 'COUNTER', ref: { type: 'OrderChangeRequest', id: ask.agreed } }),
        expect.objectContaining({ on: 'US', sub: 'COUNTER', ref: { type: 'OrderChangeRequest', id: ask.lapsed } }),
      ]),
    )
    expect(brandRequests).toHaveLength(3)
    // Every other kind names no sub.
    for (const blocker of headline.waiting.blockers as Json[]) if (blocker.kind !== 'BRAND_REQUEST') expect(blocker.sub).toBeNull()
  })

  it('a gate names its record; a hold names its work order only for a reader who reaches it; a reported problem names the issue', async () => {
    const all = (await ok('office.all', production(w.a.salesOrderId, 'headline'))).headline.waiting.blockers as Json[]
    expect(all).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'GATE', ref: { type: 'OrderGate', id: alpha.gate }, sub: null }), expect.objectContaining({ kind: 'NO_MOVE', on: 'US', ref: { type: 'WorkOrder', id: w.mixed.workOrderId }, sub: null })]))
    // A person limited to Alpha does not reach the mixed work order: the blocker stays (it waits on us), with no door to it.
    const limited = await ok('office.p1', production(w.a.salesOrderId, 'headline'))
    const held = (limited.headline.waiting.blockers as Json[]).filter((blocker) => blocker.kind === 'NO_MOVE')
    expect(held.some((blocker) => blocker.ref === null)).toBe(true)
    for (const blocker of held) expect(blocker.ref?.id).not.toBe(w.mixed.workOrderId)
    expect(JSON.stringify(limited)).not.toContain(w.mixed.workOrderId)
    // The Sales template reads no work order at all: no work order named either.
    const sales = await ok('sales.all', production(w.a.salesOrderId, 'headline'))
    expect((sales.headline.waiting.blockers as Json[]).filter((blocker) => blocker.ref?.type === 'WorkOrder')).toEqual([])
    // Beta's own order: its reported problem names the issue; nothing of Alpha, and no door to the mixed work order.
    const beta = await ok('office.p2', production(w.b.salesOrderId, 'headline'))
    expect(beta.headline.waiting.blockers).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'BRAND_REQUEST', on: 'US', sub: 'PROBLEM', ref: { type: 'ProductionIssue', id: w.production.issue.id, messageId: expect.any(String) /* F-OP-103: the message it was raised with */ } })]))
    expect(findMarkers(beta, aMarkers)).toEqual([])
    expect(JSON.stringify(beta)).not.toContain(w.mixed.workOrderId)
  })

  it('R-16: each line and each of its sizes says what shipped (the edit floor), already in the read', async () => {
    const answer = await ok('office.all', production(alpha.so1, 'lines'))
    for (const line of answer.lines as Json[]) {
      expect(typeof line.shipped).toBe('number')
      for (const size of line.sizes as Json[]) expect(typeof size.shipped).toBe('number')
      expect((line.sizes as Json[]).reduce((sum, size) => sum + size.shipped, 0)).toBe(line.shipped)
    }
  })
})
// ── end B-OP-021 ──

// ── B-OO-007 (order overview plan §6, §5; review F11; N10b) ──
/**
 * Nothing is "now" once production is over: a shipped (ALL_DONE) or cancelled (STOPPED) order reads no health and no hold or date
 * wait — a customer's open problem still waits on us. The test gives Beta's order a health, a gate (a date) and a production hold on
 * its own work order (a hold), then sets its status to SHIPPED and to CANCELLED by hand (the guards off: only the read is under test)
 * and puts it back. The customer's portal reads the keeper's row and its own reader: the office read changes neither (the row is the
 * same before and after; no portal module imports the office read). "Moved N×": an order with no promise gets its first one through
 * the real route (0 moves), then a second (1 move).
 */
describe('B-OO-007: after production no health and no hold or date wait (requests stay); a first promise is not a move', { timeout: 60_000 }, () => {
  const beta = { gate: newId(), hold: newId(), status: '', closedAt: null as Date | null, cancelReason: null as string | null }
  const unpromised = { id: newId(), number: 'T-OO007-SO-P' }
  const keeperRow = async () => (await admin(`SELECT stage::text AS stage, "stageAt", health::text AS health, "waitingOn"::text AS "waitingOn", "waitingSince", version FROM "BrandOrderProduction" WHERE "salesOrderId" = $1`, [w.b.salesOrderId]))[0]
  const setBetaStatus = async (status: string, closedAt: Date | null, cancelReason: string | null) => {
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "SalesOrder" SET status = '${status}', "closedAt" = ${closedAt ? `'${closedAt.toISOString()}'` : 'NULL'}, "cancelReason" = ${cancelReason ? `'${cancelReason.replace(/'/g, "''")}'` : 'NULL'} WHERE id = ${lit(w.b.salesOrderId)}; COMMIT;`)
    forgetProgress()
  }
  const isProblem = (blocker: Json) => blocker.kind === 'BRAND_REQUEST' && blocker.sub === 'PROBLEM' && blocker.ref?.id === w.production.issue.id
  const placeOfRow = (blocker: Json) => placeOf({ kind: blocker.kind as BlockerKind, sub: (blocker.sub ?? null) as BlockerSub | null })

  beforeAll(async () => {
    SESSIONS['office.manage'] = session(grant(['orders.view', 'orders.manage', 'workorders.view'], 'all'))
    const [order] = await admin<{ status: string; closedAt: Date | null; cancelReason: string | null }>(`SELECT status::text AS status, "closedAt", "cancelReason" FROM "SalesOrder" WHERE id = $1`, [w.b.salesOrderId])
    Object.assign(beta, { status: order!.status, closedAt: order!.closedAt, cancelReason: order!.cancelReason })
    await admin(
      `BEGIN;
       SET LOCAL session_replication_role = replica;
       UPDATE "BrandOrderProduction" SET health = 'ON_TRACK' WHERE "salesOrderId" = ${lit(w.b.salesOrderId)};
       INSERT INTO "OrderGate" (id, "tenantId", "companyId", "partyId", "salesOrderId", kind, "targetDate")
         SELECT ${lit(beta.gate)}, "tenantId", "companyId", "partyId", id, 'LAB_PASSED', (current_date + 10) FROM "SalesOrder" WHERE id = ${lit(w.b.salesOrderId)};
       INSERT INTO "WorkOrderHold" (id, "tenantId", "companyId", "siteId", "workOrderId", kind, "reasonCode", status, "placedAt", "placedById")
         SELECT ${lit(beta.hold)}, "tenantId", "companyId", "siteId", id, 'PRODUCTION', 'OTHER', 'ACTIVE', now() - interval '1 day', ${lit(seedUuid(ns, 'actor'))} FROM "WorkOrder" WHERE id = ${lit(w.b.workOrderId)};
       COMMIT;`,
    )
    // An order of Alpha with no promise yet (its first one comes through the route below).
    const [owner] = await admin<{ companyId: string }>(`SELECT "companyId" FROM "SalesOrder" WHERE id = $1`, [alpha.so1])
    await database.withScope({ audience: 'office', tenantId: ids.tenantId, actorId: seedUuid(ns, 'actor') }, (client) =>
      client.salesOrder.create({
        data: { id: unpromised.id, companyId: owner!.companyId, partyId: ids.a, number: unpromised.number, customerRef: 'T-OO007-PO-P', status: 'CONFIRMED', orderDate: new Date('2026-11-03T00:00:00.000Z'), taxMode: 'IT_B2B', billTo: { legalName: 'Made-up customer' }, shipTo: { name: 'Made-up workshop' } },
        select: { id: true },
      }),
    )
    forgetProgress()
  }, 180_000)

  afterAll(async () => {
    if (beta.status) await setBetaStatus(beta.status, beta.closedAt, beta.cancelReason)
  })

  it('while in production Beta’s order reads its health, its hold, its date and the customer’s open problem', async () => {
    const { headline } = await ok('office.all', production(w.b.salesOrderId, 'headline'))
    expect(headline.health).toMatchObject({ code: 'ON_TRACK' })
    const blockers = headline.waiting.blockers as Json[]
    expect(blockers).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'GATE', ref: { type: 'OrderGate', id: beta.gate } }), expect.objectContaining({ kind: 'NO_MOVE', ref: { type: 'WorkOrder', id: w.b.workOrderId } })]))
    expect(blockers.some(isProblem)).toBe(true)
    expect(new Set(blockers.map(placeOfRow))).toEqual(new Set(['HOLD', 'DATE', 'REQUEST']))
  })

  for (const [status, closed] of [['SHIPPED', false], ['CANCELLED', true]] as const) {
    it(`${status}: no health, no hold or date blocker; the customer’s open problem still waits on us; who acts next is the one rule over what still waits`, async () => {
      const before = await keeperRow()
      await setBetaStatus(status, closed ? new Date() : null, closed ? 'Made-up: the customer withdrew the order.' : null)
      const answer = await ok('office.all', production(w.b.salesOrderId, 'headline'))
      expect(answer.order.status).toBe(status)
      const { headline } = answer
      expect(headline.health).toBeNull()
      const blockers = headline.waiting.blockers as Json[]
      for (const blocker of blockers) expect(placeOfRow(blocker), JSON.stringify(blocker)).toBe('REQUEST')
      expect(blockers.find((blocker) => blocker.ref?.id === beta.gate)).toBeUndefined()
      expect(blockers.filter((blocker) => blocker.kind === 'NO_MOVE' || blocker.kind === 'BRAND_PAUSE' || blocker.kind === 'QUALITY_HOLD')).toEqual([])
      expect(blockers.filter(isProblem)).toHaveLength(1)
      const rule = waitingOn(blockers.map((blocker) => ({ kind: blocker.kind as BlockerKind, since: blocker.since ? new Date(blocker.since) : null })))
      expect({ on: headline.waiting.on, since: headline.waiting.since }).toEqual({ on: rule.on, since: rule.since ? rule.since.toISOString() : null })
      expect(headline.waiting.on).toBe(blockers.some((blocker) => blocker.on === 'BRAND') ? 'BRAND' : 'US')
      // The stage the work had reached stays (the office says "work had reached …"); the customer's history row is untouched.
      expect(await keeperRow()).toEqual(before)
      await setBetaStatus(beta.status, beta.closedAt, beta.cancelReason)
    })
  }

  it('the portal does not read the office read: no portal module imports it (production-contract is the office’s, routes.ts)', () => {
    const root = fileURLToPath(new URL('../../..', import.meta.url))
    const sources = (readdirSync(root, { recursive: true }) as string[]).filter((path) => path.endsWith('.ts') && !/\.(vitest\.)?test\.ts$/.test(path))
    const importers = sources.filter((path) => /from\s+'(?:\.\/|[^']*\/orders\/)production-(?:contract|read)'/.test(readFileSync(join(root, path), 'utf8'))).map((path) => path.split('\\').join('/')).sort()
    expect(importers).toContain('modules/sales/orders/routes.ts')
    expect(importers.filter((path) => /portal/.test(path))).toEqual([])
  })

  it('a first promise is not a move: 0 after the first, 1 after the second (the audit keeps both)', async () => {
    const later = (days: number) => businessDate(new Date(Date.now() + days * 86_400_000))
    const [stored] = await admin<{ version: number }>(`SELECT version FROM "SalesOrder" WHERE id = $1`, [unpromised.id])
    const promise = async (version: number, promiseDate: string, reason: string) => {
      const answer = await app.inject({ method: 'PUT', url: `/sales/orders/${unpromised.id}/promise`, headers: { 'x-test-session': 'office.manage' }, payload: { version, promiseDate, reason } })
      expect(answer.statusCode, answer.body).toBe(200)
      return (answer.json() as { order: { version: number } }).order.version
    }
    const none = (await ok('office.all', production(unpromised.id, 'headline'))).headline.promise
    expect(none).toMatchObject({ date: null, first: null, moved: false, moves: 0 })
    const version = await promise(stored!.version, later(30), 'Made-up: the first promise.')
    const firstRead = (await ok('office.all', production(unpromised.id, 'headline'))).headline.promise
    expect(firstRead).toMatchObject({ date: later(30), first: later(30), moved: false, moves: 0, slipDays: 0 })
    await promise(version, later(37), 'Made-up: the lining comes a week late.')
    const secondRead = (await ok('office.all', production(unpromised.id, 'headline'))).headline.promise
    expect(secondRead).toMatchObject({ date: later(37), first: later(30), moved: true, moves: 1, slipDays: 7 })
    const audits = await admin<{ n: string }>(`SELECT count(*)::text AS n FROM "AuditLog" WHERE "recordType" = 'SalesOrder' AND "recordId" = $1 AND action = 'orders.changePromise'`, [unpromised.id])
    expect(audits[0]!.n).toBe('2')
  })
})
// ── end B-OO-007 ──

// ── B-OO-010 (order overview N9; 13-backend §8) ──
/**
 * Each gate of the office read carries its version and what THIS reader may do, as Planning's own read (readWorld) builds them for
 * the same person: a planner may pass a waiting gate and start before it — unless they plan that gate themselves (OWN_GATE); a
 * passed gate is kept (edit PASSED, remove KEPT); the Sales template reads every move held by the permission it lacks. The writes
 * stay Planning's routes. The test adds to SO-A1 a waiting gate of no planner, a waiting gate the planner plans and a passed gate.
 */
describe('B-OO-010: each gate carries its version and what this reader may do (Planning’s own rule)', { timeout: 60_000 }, () => {
  const PLANNER = newId()
  const gate = { plain: newId(), own: newId(), passed: newId() }
  const gatesOf = async (sessionName: string, orderId: string): Promise<Map<string, Json>> => new Map(((await ok(sessionName, production(orderId, 'dates'))).dates.gates as Json[]).map((row) => [row.id as string, row]))
  const allowed = { allowed: true, refusal: null, needs: null }

  beforeAll(async () => {
    SESSIONS.planner = { audience: 'office', tenantId: ids.tenantId, actorId: PLANNER, grants: [grant(['orders.view', 'planning.view', 'planning.milestones.manage', 'planning.milestones.override'], 'all')] }
    const passer = lit(seedUuid(ns, 'actor'))
    await admin(
      `BEGIN;
       SET LOCAL session_replication_role = replica;
       INSERT INTO "OrderGate" (id, "tenantId", "companyId", "partyId", "salesOrderId", kind, "targetDate", "ownerId", "passedAt", "passedById")
         SELECT ${lit(gate.plain)}, "tenantId", "companyId", "partyId", id, 'PP_SAMPLE', (current_date + 4), NULL, NULL, NULL FROM "SalesOrder" WHERE id = ${lit(alpha.so1)};
       INSERT INTO "OrderGate" (id, "tenantId", "companyId", "partyId", "salesOrderId", kind, "targetDate", "ownerId", "passedAt", "passedById")
         SELECT ${lit(gate.own)}, "tenantId", "companyId", "partyId", id, 'SAMPLE_APPROVED', (current_date + 6), ${lit(PLANNER)}, NULL, NULL FROM "SalesOrder" WHERE id = ${lit(alpha.so1)};
       INSERT INTO "OrderGate" (id, "tenantId", "companyId", "partyId", "salesOrderId", kind, "targetDate", "ownerId", "passedAt", "passedById")
         SELECT ${lit(gate.passed)}, "tenantId", "companyId", "partyId", id, 'LAB_PASSED', (current_date - 2), NULL, now() - interval '1 day', ${passer} FROM "SalesOrder" WHERE id = ${lit(alpha.so1)};
       UPDATE "OrderGate" SET version = 3 WHERE id = ${lit(gate.plain)};
       COMMIT;`,
    )
  }, 180_000)

  it('a planner may pass and start before a waiting gate of no planner', async () => {
    const gates = await gatesOf('planner', alpha.so1)
    expect(gates.get(gate.plain)).toMatchObject({ kind: 'PP_SAMPLE', state: 'WAITING', version: 3 })
    expect(gates.get(gate.plain)!.actions).toEqual({ pass: allowed, startBefore: allowed, edit: allowed, remove: allowed })
  })

  it('the Sales template reads each move held: pass, edit and remove need planning.milestones.manage, start before planning.milestones.override', async () => {
    const gates = await gatesOf('sales.all', alpha.so1)
    expect(gates.get(gate.plain)!.actions).toEqual({
      pass: { allowed: false, refusal: null, needs: 'planning.milestones.manage' },
      startBefore: { allowed: false, refusal: null, needs: 'planning.milestones.override' },
      edit: { allowed: false, refusal: null, needs: 'planning.milestones.manage' },
      remove: { allowed: false, refusal: null, needs: 'planning.milestones.manage' },
    })
    // The office read's own rights (workorders.view, …) give no planning move either.
    expect((await gatesOf('office.all', alpha.so1)).get(gate.plain)!.actions.pass).toEqual({ allowed: false, refusal: null, needs: 'planning.milestones.manage' })
  })

  it('the gate’s own planner may not start before it (OWN_GATE), in words; they may still pass it', async () => {
    const own = (await gatesOf('planner', alpha.so1)).get(gate.own)!
    expect(own.actions.startBefore).toMatchObject({ allowed: false, needs: null, refusal: { code: 'OWN_GATE', message: expect.stringContaining('ask a colleague') } })
    expect(own.actions.pass).toEqual(allowed)
  })

  it('a passed gate is kept: edit refused (PASSED), remove refused (KEPT), pass refused (PASSED)', async () => {
    const passed = (await gatesOf('planner', alpha.so1)).get(gate.passed)!
    expect(passed).toMatchObject({ kind: 'LAB_PASSED', state: 'PASSED', via: 'OFFICE' })
    expect(passed.actions.edit).toMatchObject({ allowed: false, needs: null, refusal: { code: 'PASSED' } })
    expect(passed.actions.remove).toMatchObject({ allowed: false, needs: null, refusal: { code: 'KEPT' } })
    expect(passed.actions.pass).toMatchObject({ allowed: false, refusal: { code: 'PASSED' } })
    expect(passed.actions.startBefore).toMatchObject({ allowed: false, refusal: { code: 'PASSED' } })
  })

  it('versions and actions are Planning’s own read for the same person (GET /planning/milestones)', async () => {
    const office = await gatesOf('planner', alpha.so1)
    const planning = (await ok('planner', `/planning/milestones?orderId=${alpha.so1}`)).orders as Json[]
    const order = planning.find((row) => row.id === alpha.so1)!
    expect((order.gates as Json[]).map((row) => row.id).sort()).toEqual([...office.keys()].sort())
    for (const row of order.gates as Json[]) {
      expect({ id: row.id, version: office.get(row.id)!.version, actions: office.get(row.id)!.actions }).toEqual({ id: row.id, version: row.version, actions: row.actions })
    }
    // A write through Planning moves the version both reads show (here by hand: only the reads are under test).
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "OrderGate" SET version = version + 1 WHERE id = ${lit(gate.plain)}; COMMIT;`)
    expect((await gatesOf('planner', alpha.so1)).get(gate.plain)!.version).toBe(4)
  })

  it('the brand wall: a Beta-limited person gets the answer of an unknown id, never Alpha’s gates', async () => {
    const unknown = await call('office.p2', production(newId(), 'dates'))
    const refused = await call('office.p2', production(alpha.so1, 'dates'))
    expect([refused.status, refused.body.error?.message]).toEqual([404, unknown.body.error?.message])
    expect(refused.raw).not.toContain(gate.plain)
  })
})
// ── end B-OO-010 ──

// ── B-OO-008 (order overview N7, N8; review F1, F10) ──
/**
 * People: "Answers the customer" is the conversation's owner by the threads' ONE chain — the thread's own owner (SET), else the
 * order's production supervisor (SUPERVISOR), else the order's maker (MAKER), with the source; nobody at all reads null. Places come
 * from the LIVE work orders only (a closed or cancelled one names none), each a PLANT or an outside WORKSHOP with the day its job was
 * issued. The order read re-reads People on every work order event. The test adds a fresh order of Alpha with no audit row, no
 * thread and no supervisor; the real office people of the supervisor harness; Alpha's default supervisor and the thread's owner
 * through their real routes; a maker's audit row and a workshop's ISSUED job on Alpha's work order by hand (made-up facts).
 */
describe('B-OO-008: the real answerer with its source; places from live work orders, plant or workshop', { timeout: 60_000 }, () => {
  const fresh = { id: newId(), number: 'T-OO008-SO-1' }
  const job = newId()
  let people: Awaited<ReturnType<typeof supervisorPeople>>
  let workshop: { id: string; name: string }
  const put = async (sessionName: string, url: string, payload: Json): Promise<Json> => {
    const answer = await app.inject({ method: 'PUT', url, headers: { 'x-test-session': sessionName, 'idempotency-key': `t-oo008-${newId()}` }, payload })
    expect(answer.statusCode, `PUT ${url}: ${answer.body.slice(0, 600)}`).toBe(200)
    return answer.json() as Json
  }
  /** Alpha's default production supervisor, through its real route (PortalSettings; no row yet: version 0); the same again: nothing sent. */
  const setDefault = async (supervisorId: string | null) => {
    const [row] = await admin<{ version: number; supervisorId: string | null; backupId: string | null }>(`SELECT version, "productionSupervisorId" AS "supervisorId", "productionBackupId" AS "backupId" FROM "PortalSettings" WHERE "partyId" = $1`, [ids.a])
    if ((row?.supervisorId ?? null) === supervisorId) return
    await put('office.brand', `/production/brands/${ids.a}/supervisor`, { supervisorId, backupId: row?.backupId ?? null, version: row?.version ?? 0 })
  }
  const answerer = async (orderId: string) => (await ok('office.all', production(orderId, 'people'))).people.answersCustomer as Json | null
  const placesOf = async (orderId: string) => (await ok('office.all', production(orderId, 'people'))).people.places as Json[]
  const setWorkOrderStatus = (status: string) => admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "WorkOrder" SET status = '${status}' WHERE id = ${lit(alpha.workOrderId)}; COMMIT;`)

  beforeAll(async () => {
    people = await supervisorPeople({ database, namespace: ns }, w)
    // Real office people act (a thread and a settings row name who made them).
    SESSIONS['office.brand'] = { audience: 'office', tenantId: ids.tenantId, actorId: people.backupA, grants: [grant(['production.brand.manage', 'workorders.view', 'orders.view'], 'all')] }
    SESSIONS['office.threads'] = { audience: 'office', tenantId: ids.tenantId, actorId: people.backupA, grants: [grant(['threads.read', 'threads.post', 'orders.view'], 'all')] }
    const [owner] = await admin<{ companyId: string }>(`SELECT "companyId" FROM "SalesOrder" WHERE id = $1`, [alpha.so1])
    await database.withScope({ audience: 'office', tenantId: ids.tenantId, actorId: seedUuid(ns, 'actor') }, (client) =>
      client.salesOrder.create({
        data: { id: fresh.id, companyId: owner!.companyId, partyId: ids.a, number: fresh.number, customerRef: 'T-OO008-PO-1', status: 'CONFIRMED', orderDate: new Date('2026-11-03T00:00:00.000Z'), taxMode: 'IT_B2B', billTo: { legalName: 'Made-up customer' }, shipTo: { name: 'Made-up workshop' } },
        select: { id: true },
      }),
    )
    await setDefault(null)
    // The seeds' workshop (P2, the production seed's subcontractor) and a stock location for its made-up job.
    const [party] = await admin<{ id: string; legalName: string; tradeName: string | null }>(`SELECT id, "legalName", "tradeName" FROM "Party" WHERE id = $1`, [seedUuid(ns, 'party:P2')])
    expect(party, 'the seeds’ workshop P2').toBeDefined()
    workshop = { id: party!.id, name: party!.tradeName ?? party!.legalName }
    const [location] = await admin<{ id: string }>(`SELECT id FROM "Location" WHERE "tenantId" = $1 ORDER BY ("siteId" = $2) DESC, id LIMIT 1`, [ids.tenantId, w.siteId])
    await admin(
      `BEGIN;
       SET LOCAL session_replication_role = replica;
       INSERT INTO "SubcontractOrder" (id, "tenantId", "companyId", "siteId", number, "partyId", "locationId", "workOrderId", status, "orderDate", "issuedAt", "issuedById")
         VALUES (${lit(job)}, ${lit(ids.tenantId)}, ${lit(w.companyId)}, ${lit(w.siteId)}, 'T-OO008-SC-1', ${lit(workshop.id)}, ${lit(location!.id)}, ${lit(alpha.workOrderId)}, 'ISSUED', '2026-11-12', '2026-11-12T09:00:00.000Z', ${lit(seedUuid(ns, 'actor'))});
       COMMIT;`,
    )
  }, 180_000)

  afterAll(async () => {
    await setWorkOrderStatus('DRAFT')
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; DELETE FROM "SubcontractOrder" WHERE id = ${lit(job)}; COMMIT;`)
    await setDefault(null)
  })

  it('nobody: no owner set, no supervisor, no office maker — null (the card’s "—" is then true)', async () => {
    expect(await answerer(fresh.id)).toBeNull()
  })

  it('no owner set and no supervisor: the order’s maker (MAKER), the office person of its first audit row', async () => {
    await admin(`INSERT INTO "AuditLog" (id, "tenantId", audience, "actorId", action, "recordType", "recordId", "requestId", at) VALUES ($1, $2, 'OFFICE', $3, 'orders.make', 'SalesOrder', $4, 't-oo008-maker', now() - interval '1 day')`, [newId(), ids.tenantId, people.noThread, fresh.id])
    expect(await answerer(fresh.id)).toEqual({ id: people.noThread, name: 'T Measurements Only', active: true, source: 'MAKER' })
  })

  it('no owner set: the order’s production supervisor (SUPERVISOR) — here the customer’s default — before the maker', async () => {
    await setDefault(people.supervisorA)
    const read = (await ok('office.all', production(fresh.id, 'people'))).people
    expect(read.supervisor).toMatchObject({ id: people.supervisorA, from: 'BRAND' })
    expect(read.answersCustomer).toEqual({ id: people.supervisorA, name: 'T Supervisor Alpha', active: true, source: 'SUPERVISOR' })
  })

  it('an owner set on the order’s thread (SET) answers first; back to none, the supervisor again', async () => {
    const set = await put('office.threads', `/threads/SalesOrder/${fresh.id}/owner`, { ownerId: people.backupA })
    expect(set.owner).toMatchObject({ id: people.backupA, source: 'SET' })
    expect(await answerer(fresh.id)).toEqual({ id: people.backupA, name: 'T Backup Alpha', active: true, source: 'SET' })
    await put('office.threads', `/threads/SalesOrder/${fresh.id}/owner`, { ownerId: null })
    expect(await answerer(fresh.id)).toMatchObject({ id: people.supervisorA, source: 'SUPERVISOR' })
  })

  it('the answerer is office only: a Beta-limited person gets the unknown id’s answer; no portal module reads it', async () => {
    const unknown = await call('office.p2', production(newId(), 'people'))
    const refused = await call('office.p2', production(fresh.id, 'people'))
    expect([refused.status, refused.body.error?.message]).toEqual([404, unknown.body.error?.message])
    const root = fileURLToPath(new URL('../../..', import.meta.url))
    const sources = (readdirSync(root, { recursive: true }) as string[]).filter((path) => path.endsWith('.ts') && /portal/.test(path) && !/\.(vitest\.)?test\.ts$/.test(path))
    expect(sources.filter((path) => readFileSync(join(root, path), 'utf8').includes('answersCustomer'))).toEqual([])
  })

  it('places: the plant of a live work order (PLANT, no day) and the workshop its job went to (WORKSHOP, since the issued day)', async () => {
    const places = await placesOf(alpha.so1)
    const plant = places.filter((place) => place.kind === 'PLANT')
    expect(plant.length).toBeGreaterThan(0)
    for (const place of plant) expect(place).toMatchObject({ workshop: null, since: null, site: expect.objectContaining({ code: expect.any(String) }) })
    expect(places.filter((place) => place.kind === 'WORKSHOP')).toEqual([{ kind: 'WORKSHOP', site: null, line: null, team: null, workshop: { name: workshop.name }, since: '2026-11-12' }])
  })

  for (const status of ['CLOSED', 'CANCELLED'] as const) {
    it(`places: a ${status.toLowerCase()} work order names no place — neither its plant nor its workshop`, async () => {
      await setWorkOrderStatus(status)
      const places = await placesOf(alpha.so1)
      expect(places.filter((place) => place.workshop?.name === workshop.name)).toEqual([])
      expect(places).toEqual([])
      await setWorkOrderStatus('DRAFT')
      expect((await placesOf(alpha.so1)).length).toBeGreaterThan(0)
    })
  }

  it('live: every work order event re-reads People (where it is made); the owner change emits none (the page re-reads itself)', () => {
    const workOrderEvents = ORDER_LIVE_EVENTS.filter((entry) => entry.type.startsWith('workorder.'))
    expect(workOrderEvents.length).toBeGreaterThan(0)
    for (const entry of workOrderEvents) expect(entry.parts, entry.type).toEqual(expect.arrayContaining(['work', 'headline', 'people']))
    expect(ORDER_LIVE_EVENTS.find((entry) => entry.type.startsWith('thread.owner'))).toBeUndefined()
  })
})
// ── end B-OO-008 ──

// ── B-MS-006 (set the stage by hand; R9, R17) ──
describe('B-MS-006: the office reads who, why and the floor of a stage set by hand; the list carries one stageByHand', { timeout: 60_000 }, () => {
  const owner = seedUuid(ns, 'actor')
  const HAND_NOTE = 'T-MS006 office note: the scanners were down all morning'
  const handOrder = newId()
  const plainOrder = newId()

  beforeAll(async () => {
    // Two more orders of Alpha with one line and no work order (the floor at Preparing): one with a stage set by hand (written as
    // B-MS-005's command writes it — the guard is real: `stage` equals it, the seeds' owner an active office person), one with no
    // production state yet.
    const [harnessLine] = await admin<{ colourwayId: string; companyId: string }>(`SELECT "colourwayId", "companyId" FROM "SalesOrderLine" WHERE id = $1`, [w.a.salesOrderLineId])
    await database.withScope({ audience: 'office', tenantId: ids.tenantId, actorId: owner }, (client) =>
      client.$transaction(async (tx) => {
        for (const [orderId, tag] of [[handOrder, 'HAND'], [plainOrder, 'PLAIN']] as const) {
          const lineId = newId()
          await tx.salesOrder.create({
            data: { id: orderId, companyId: harnessLine!.companyId, partyId: ids.a, number: `T-MS006-SO-${tag}`, customerRef: `T-MS006-PO-${tag}`, status: 'CONFIRMED', orderDate: new Date('2026-11-03T00:00:00.000Z'), taxMode: 'IT_B2B', billTo: { legalName: 'Made-up customer' }, shipTo: { name: 'Made-up workshop' }, promiseDate: new Date(`${alphaPromise()}T00:00:00.000Z`) },
            select: { id: true },
          })
          await tx.salesOrderLine.create({
            data: { id: lineId, companyId: harnessLine!.companyId, orderId, partyId: ids.a, seq: 10, kind: 'SIZE_GRID', styleId: w.styleId, colourwayId: harnessLine!.colourwayId, quantity: 4, unitPrice: '100.000000', netAmount: 40_000, vatRatePct: '22.00', vatAmount: 8_800 },
            select: { id: true },
          })
          await tx.salesOrderLineSize.createMany({ data: [['50', 2], ['52', 2]].map(([size, quantity]) => ({ id: newId(), lineId, partyId: ids.a, size: size as string, quantity: quantity as number })) })
        }
      }),
    )
    await admin(
      `INSERT INTO "BrandOrderProduction" (id, "tenantId", "companyId", "partyId", "salesOrderId", key, stage, "stageAt", "stageSet", "stageSetReason", "stageSetNote", "stageSetAt", "stageSetById")
       SELECT $1, o."tenantId", o."companyId", o."partyId", o.id, 'brand-production:' || o.id, 'SEWING', now(), 'SEWING', 'OUTAGE', $3, now(), $4 FROM "SalesOrder" o WHERE o.id = $2`,
      [newId(), handOrder, HAND_NOTE, owner],
    )
  })

  it('the production unit reads the hand stage: why, the floor’s own stage, when, the office’s note and who; the row’s version', async () => {
    const { headline } = await ok('office.all', production(handOrder, 'headline'))
    expect(headline.stage).toMatchObject({
      code: 'SEWING',
      ahead: 0,
      sewingNotCounted: false,
      byHand: { stage: 'SEWING', reasonCode: 'OUTAGE', floor: { code: 'PREPARING', words: { en: 'Preparing', it: 'In preparazione' } }, at: expect.any(String), note: HAND_NOTE, by: { id: owner, name: 'Seed Owner', active: true } },
      version: 1,
    })
  })

  it('the Sales template (no workorders.view): why, the floor and when — never the note nor who (headline.notes withheld)', async () => {
    const answer = await ok('sales.all', production(handOrder, 'headline'))
    expect(answer.withheld).toContain('headline.notes')
    // B-MS-008 (ms-fx1): the row was written with no tell (no stage marker): never told, nothing waits.
    // B-SC-004: the row was written with no set's audit row: the floor at the set is not known (null).
    expect(answer.headline.stage.byHand).toEqual({ stage: 'SEWING', reasonCode: 'OUTAGE', floor: { code: 'PREPARING', words: { en: 'Preparing', it: 'In preparazione' } }, floorAtSet: null, at: expect.any(String), note: null, by: null, notice: { told: false, waitsUntil: null } })
    expect(JSON.stringify(answer)).not.toContain(HAND_NOTE)
  })

  it('no production state yet: the live stage, no hand stage, version null (a set by hand sends null and makes the row)', async () => {
    const { headline } = await ok('office.all', production(plainOrder, 'headline'))
    expect(headline.stage).toMatchObject({ code: 'PREPARING', since: null, byHand: null, version: null })
  })

  it('the list (and so the Work tab and the file) carries one stageByHand {since}; none for the floor’s own stage', async () => {
    const list = await ok('office.all', `/sales/orders?limit=50&production=true&ids=${handOrder},${plainOrder}`)
    const byId = new Map((list.orders as Json[]).map((row) => [row.id as string, row]))
    expect(byId.get(handOrder)!.production).toMatchObject({ stage: 'SEWING', stageByHand: { since: expect.any(String) } })
    expect(byId.get(plainOrder)!.production).toMatchObject({ stage: null, stageByHand: null })
    expect(JSON.stringify(list)).not.toContain(HAND_NOTE)
  })

  it('the wall: a Beta-limited person gets the unknown id’s answer, never a word of the hand stage', async () => {
    const answer = await call('office.p2', production(handOrder, 'headline'))
    expect(answer.status).toBe(404)
    expect(answer.raw).not.toContain(HAND_NOTE)
    expect(answer.body.error?.message).toBe((await call('office.p2', production(newId(), 'headline'))).body.error?.message)
  })

  it('once it ends (the five columns cleared), the headline and the list read the plain stage again', async () => {
    await admin(`UPDATE "BrandOrderProduction" SET "stageSet" = NULL, "stageSetReason" = NULL, "stageSetNote" = NULL, "stageSetAt" = NULL, "stageSetById" = NULL, version = version + 1 WHERE key = $1`, [`brand-production:${handOrder}`])
    const { headline } = await ok('office.all', production(handOrder, 'headline'))
    expect(headline.stage).toMatchObject({ code: 'SEWING', byHand: null, version: 2 })
    const list = await ok('office.all', `/sales/orders?limit=50&production=true&ids=${handOrder}`)
    expect((list.orders as Json[])[0]!.production.stageByHand).toBeNull()
  })
})
// ── end B-MS-006 ──

// ── B-PT-001 / B-PT-002 / B-PT-003 (order production tab R1–R3) ──
/**
 * The work part says of each work order what the Production list says (its risk by the list's own rule, riskFactsOf), where its
 * pieces are at an outside workshop and when they come back, each cell's sewn and checked pieces, and a made-to-measure row's units
 * by number. A work order shared with other customers keeps no risk and its workshops' names only. The test moves Alpha's work order
 * (due day, status), puts a bar of it on the site's WORKING plan, a job of it and one of the mixed work order at the seeds' workshop,
 * and three made-to-measure work orders of a new order of Alpha — by hand (made-up facts: only the read is under test) — and puts
 * the work order, the bar and the jobs back after.
 */
describe('B-PT-001…003: each work order’s risk and workshop days, sewn and checked per cell, the made-to-measure units by number', { timeout: 60_000 }, () => {
  const day = (offset: number) => businessDate(new Date(Date.now() + offset * 86_400_000))
  const SLOT_NOTE = 'T-PT001 made-up bar'
  const jobs = { alpha: newId(), mixed: newId() }
  const mtm = { order: newId(), lines: [newId(), newId(), newId()], workOrders: [newId(), newId(), newId()] }
  let before: { status: string; dueDate: string | null }
  let workshop: { id: string; name: string }
  const setPromise = async (day: string) => {
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "SalesOrder" SET "promiseDate" = '${day}' WHERE id = ${lit(alpha.so1)}; COMMIT;`)
    forgetProgress()
  }
  const setWorkOrder = async (status: string, due: string | null) => {
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "WorkOrder" SET status = '${status}', "dueDate" = ${due ? `'${due}'` : 'NULL'} WHERE id = ${lit(alpha.workOrderId)}; COMMIT;`)
    forgetProgress()
  }
  const rowOf = async (sessionName = 'office.all') => workOrderOf(await ok(sessionName, production(alpha.so1, 'work')), alpha.workOrderId)!
  const listRisk = async () => ((await ok('office.all', `/production/work-orders?q=${encodeURIComponent(alpha.workOrderNumber)}&limit=10`)).workOrders as Json[]).find((row) => row.id === alpha.workOrderId)!.risk

  beforeAll(async () => {
    const [stored] = await admin<{ status: string; dueDate: Date | null }>(`SELECT status::text AS status, "dueDate" FROM "WorkOrder" WHERE id = $1`, [alpha.workOrderId])
    before = { status: stored!.status, dueDate: stored!.dueDate ? stored!.dueDate.toISOString().slice(0, 10) : null }
    const [party] = await admin<{ id: string; legalName: string; tradeName: string | null }>(`SELECT id, "legalName", "tradeName" FROM "Party" WHERE id = $1`, [seedUuid(ns, 'party:P2')])
    workshop = { id: party!.id, name: party!.tradeName ?? party!.legalName }
    const [location] = await admin<{ id: string }>(`SELECT id FROM "Location" WHERE "tenantId" = $1 ORDER BY ("siteId" = $2) DESC, id LIMIT 1`, [ids.tenantId, w.siteId])
    const t = lit(ids.tenantId)
    const site = lit(w.siteId)
    // A bar of Alpha's work order on every WORKING plan of the site (one made when the seeds have none), ending in 10 days; a job of
    // Alpha's work order (issued 12 Nov, back 4 Dec) and one of the mixed work order at the seeds' workshop.
    await admin(
      `BEGIN;
       SET LOCAL session_replication_role = replica;
       INSERT INTO "PlanVersion" (id, "tenantId", "companyId", "siteId", kind)
         SELECT ${lit(newId())}, ${t}, ${lit(w.companyId)}, ${site}, 'WORKING' WHERE NOT EXISTS (SELECT 1 FROM "PlanVersion" WHERE "siteId" = ${site} AND kind = 'WORKING');
       INSERT INTO "ScheduleSlot" (id, "tenantId", "siteId", "planVersionId", "planKind", "workOrderId", "startAt", "endAt", minutes, note)
         SELECT gen_random_uuid(), ${t}, ${site}, id, 'WORKING', ${lit(alpha.workOrderId)}, '${day(8)}T08:00:00.000Z', '${day(10)}T12:00:00.000Z', 60, '${SLOT_NOTE}' FROM "PlanVersion" WHERE "siteId" = ${site} AND kind = 'WORKING';
       INSERT INTO "SubcontractOrder" (id, "tenantId", "companyId", "siteId", number, "partyId", "locationId", "workOrderId", status, "orderDate", "expectedBackDate", "issuedAt", "issuedById") VALUES
         (${lit(jobs.alpha)}, ${t}, ${lit(w.companyId)}, ${site}, 'T-PT001-SC-1', ${lit(workshop.id)}, ${lit(location!.id)}, ${lit(alpha.workOrderId)}, 'ISSUED', '2026-11-12', '2026-12-04', '2026-11-12T09:00:00.000Z', ${lit(seedUuid(ns, 'actor'))}),
         (${lit(jobs.mixed)}, ${t}, ${lit(w.companyId)}, ${site}, 'T-PT001-SC-2', ${lit(workshop.id)}, ${lit(location!.id)}, ${lit(w.mixed.workOrderId)}, 'ISSUED', '2026-11-12', '2026-12-04', '2026-11-12T09:00:00.000Z', ${lit(seedUuid(ns, 'actor'))});
       COMMIT;`,
    )
    // A new order of Alpha with three one-piece lines, each made by a made-to-measure work order of its own (numbers 10, 9, 11).
    const [harnessLine] = await admin<{ colourwayId: string; companyId: string }>(`SELECT "colourwayId", "companyId" FROM "SalesOrderLine" WHERE id = $1`, [w.a.salesOrderLineId])
    await database.withScope({ audience: 'office', tenantId: ids.tenantId, actorId: seedUuid(ns, 'actor') }, (client) =>
      client.$transaction(async (tx) => {
        await tx.salesOrder.create({
          data: { id: mtm.order, companyId: harnessLine!.companyId, partyId: ids.a, number: 'T-PT003-SO-MTM', customerRef: 'T-PT003-PO-MTM', status: 'CONFIRMED', orderDate: new Date('2026-11-03T00:00:00.000Z'), taxMode: 'IT_B2B', billTo: { legalName: 'Made-up customer' }, shipTo: { name: 'Made-up workshop' }, promiseDate: new Date(`${alphaPromise()}T00:00:00.000Z`) },
          select: { id: true },
        })
        for (const [index, lineId] of mtm.lines.entries()) {
          await tx.salesOrderLine.create({
            data: { id: lineId, companyId: harnessLine!.companyId, orderId: mtm.order, partyId: ids.a, seq: (index + 1) * 10, kind: 'SIZE_GRID', styleId: w.styleId, colourwayId: harnessLine!.colourwayId, quantity: 1, unitPrice: '100.000000', netAmount: 10_000, vatRatePct: '22.00', vatAmount: 2_200 },
            select: { id: true },
          })
          await tx.salesOrderLineSize.create({ data: { id: newId(), lineId, partyId: ids.a, size: '50', quantity: 1 }, select: { id: true } })
        }
      }),
    )
    const numbers = ['T-PT003-MTM-10', 'T-PT003-MTM-9', 'T-PT003-MTM-11']
    await admin(
      `BEGIN;
       SET LOCAL session_replication_role = replica;
       ${mtm.workOrders
         .map(
           (workOrderId, index) =>
             `INSERT INTO "WorkOrder" (id, "tenantId", "companyId", "siteId", number, kind, "styleId", status, "partyId") VALUES (${lit(workOrderId)}, ${t}, ${lit(w.companyId)}, ${site}, '${numbers[index]}', 'MADE_TO_MEASURE', ${lit(w.styleId)}, 'DRAFT', ${lit(ids.a)});
              INSERT INTO "WorkOrderSize" (id, "tenantId", "siteId", "workOrderId", "styleId", "colourwayId", size, quantity, "salesOrderLineId", "partyId") VALUES (${lit(newId())}, ${t}, ${site}, ${lit(workOrderId)}, ${lit(w.styleId)}, ${lit(harnessLine!.colourwayId)}, '50', 1, ${lit(mtm.lines[index]!)}, ${lit(ids.a)});`,
         )
         .join('\n')}
       COMMIT;`,
    )
    forgetProgress()
  }, 180_000)

  afterAll(async () => {
    await setWorkOrder(before.status, before.dueDate)
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; DELETE FROM "ScheduleSlot" WHERE note = '${SLOT_NOTE}'; DELETE FROM "SubcontractOrder" WHERE id IN (${lit(jobs.alpha)}, ${lit(jobs.mixed)}); COMMIT;`)
  })

  it('at risk: open, its bar on the WORKING plan ends after its due day — the same risk the Production list reads', async () => {
    await setWorkOrder('RELEASED', day(5))
    const row = await rowOf()
    expect(row.risk).toEqual({ state: 'AT_RISK', daysLate: null, floorSays: null, plannedEnd: day(10), planAfterDue: true, raised: null, blockedBy: null })
    expect(await listRisk()).toEqual(row.risk)
  })

  it('late: the promised day of its order is over, with the days (the list says the same); its own due day alone is only a risk', async () => {
    await setWorkOrder('RELEASED', day(-3))
    expect((await rowOf()).risk).toMatchObject({ state: 'AT_RISK', daysLate: null, planAfterDue: true })
    await setPromise(day(-3))
    try {
      const row = await rowOf()
      expect(row.risk).toMatchObject({ state: 'LATE', daysLate: 3, floorSays: null, plannedEnd: day(10), planAfterDue: true })
      expect(await listRisk()).toEqual(row.risk)
    } finally {
      await setPromise(alphaPromise())
    }
  })

  it('on hold, due after its bar: blocked by the hold', async () => {
    await setWorkOrder('ON_HOLD', day(20))
    expect((await rowOf()).risk).toEqual({ state: 'BLOCKED', daysLate: null, floorSays: null, plannedEnd: day(10), planAfterDue: false, raised: null, blockedBy: 'HOLD' })
  })

  it('finished: no risk (null); a person limited to Alpha reads the same risk of Alpha’s own work order', async () => {
    await setWorkOrder('RELEASED', day(5))
    expect((await rowOf('office.p1')).risk).toMatchObject({ state: 'AT_RISK', planAfterDue: true })
    await setWorkOrder('COMPLETED', day(5))
    expect((await rowOf()).risk).toBeNull()
    await setWorkOrder('RELEASED', day(5))
  })

  it('a work order shared with other customers: no risk, and its workshops by name only; Alpha’s own: since and back', async () => {
    const answer = await ok('office.all', production(w.a.salesOrderId, 'work'))
    const mixed = workOrderOf(answer, w.mixed.workOrderId)!
    expect(mixed.sharedWithOtherCustomers).toBe(true)
    expect(mixed.risk).toBeNull()
    expect(mixed.workshops).toEqual([{ name: workshop.name, since: null, expectedBack: null }])
    expect((await rowOf()).workshops).toEqual([{ name: workshop.name, since: '2026-11-12', expectedBack: '2026-12-04' }])
    expect(findMarkers(answer.work, bMarkers)).toEqual([])
  })

  it('each cell says sewn and checked from the same counts as the work order’s own share (null: not counted, never a made-up 0)', async () => {
    await setWorkOrder('DRAFT', day(5))
    const row = await rowOf()
    for (const cell of row.cells as Json[]) {
      expect(cell.sewn === null || typeof cell.sewn === 'number').toBe(true)
      expect(cell.checked === null || typeof cell.checked === 'number').toBe(true)
    }
    // A draft: nothing sewn counted (null); the cells add up to the work order's own share.
    expect((row.cells as Json[]).map((cell) => cell.sewn)).toEqual((row.cells as Json[]).map(() => null))
    const sum = (key: 'sewn' | 'checked') => (row.cells as Json[]).reduce<number | null>((total, cell) => (cell[key] === null ? total : (total ?? 0) + (cell[key] as number)), null)
    expect({ sewn: sum('sewn'), checked: sum('checked') }).toEqual({ sewn: row.own.sewn, checked: row.own.checked })
  })

  it('made to measure: one row with its three units oldest first (an office number holds random digits since #3240), each with its line, none more', async () => {
    const answer = await ok('office.all', production(mtm.order, 'work'))
    expect(answer.work.mtm).toHaveLength(1)
    const group = answer.work.mtm[0]
    expect(group).toMatchObject({ units: 3, workOrders: 3, unitsMore: 0 })
    expect(group.unitList).toEqual([
      // Made in the order of their ids (one generator: ids rise), whatever their numbers say.
      { id: mtm.workOrders[0], number: 'T-PT003-MTM-10', status: 'DRAFT', lineSeq: 10 },
      { id: mtm.workOrders[1], number: 'T-PT003-MTM-9', status: 'DRAFT', lineSeq: 20 },
      { id: mtm.workOrders[2], number: 'T-PT003-MTM-11', status: 'DRAFT', lineSeq: 30 },
    ])
    // A unit work order is in the group, never a row of its own; a unit names no rider and no measurement (four keys only).
    expect(answer.work.workOrders).toEqual([])
    for (const unit of group.unitList as Json[]) expect(Object.keys(unit).sort()).toEqual(['id', 'lineSeq', 'number', 'status'])
  })

  it('the wall: a Beta-limited person gets the unknown id’s answer, never Alpha’s risk or workshop', async () => {
    const unknown = await call('office.p2', production(newId(), 'work'))
    const refused = await call('office.p2', production(alpha.so1, 'work'))
    expect([refused.status, refused.body.error?.message]).toEqual([404, unknown.body.error?.message])
    expect(refused.raw).not.toContain(workshop.name)
  })
})
// ── end B-PT-001 / B-PT-002 / B-PT-003 ──

// ── B-PT-004 (order production tab R4) ──
/**
 * Each work order says the spec it is made to, as GET /production/work-orders/:id/spec/versions says it (the domain's newerSpecOf
 * and the change order's decision): the revision in force (CURRENT); a newer one released after it (NEWER_RELEASED, with the newer
 * number and day); a change order's decision for it; a draft revision (NOT_RELEASED). A work order shared with other customers has
 * none. The test moves the style's revisions and pins Alpha's work order by hand (made-up facts: only the read is under test), and
 * puts the pin and the released revision back after.
 */
describe('B-PT-004: each work order’s spec — in force, replaced by a newer one (with a change order’s decision), a draft; shared: none', { timeout: 60_000 }, () => {
  const revisions = { newer: newId(), draft: newId() }
  const eco = { id: newId(), item: newId(), number: 'T-PT004-ECO-1' }
  let pin: string | null = null
  let inForce: { id: string; revision: number }
  let top = 0
  const specOf = async () => workOrderOf(await ok('office.all', production(alpha.so1, 'work')), alpha.workOrderId)!.spec
  const pinTo = (revisionId: string | null) => admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "WorkOrder" SET "styleRevisionId" = ${revisionId ? lit(revisionId) : 'NULL'} WHERE id = ${lit(alpha.workOrderId)}; COMMIT;`)

  beforeAll(async () => {
    const [stored] = await admin<{ styleRevisionId: string | null }>(`SELECT "styleRevisionId" FROM "WorkOrder" WHERE id = $1`, [alpha.workOrderId])
    pin = stored!.styleRevisionId
    const all = await admin<{ id: string; revision: number; status: string }>(`SELECT id, revision, status::text AS status FROM "StyleRevision" WHERE "styleId" = $1 ORDER BY revision`, [w.styleId])
    top = Math.max(0, ...all.map((row) => row.revision))
    const released = all.find((row) => row.status === 'RELEASED')
    if (released) inForce = { id: released.id, revision: released.revision }
    else {
      // No revision in force on the harness's style: one made here (released yesterday).
      inForce = { id: newId(), revision: ++top }
      await admin(`BEGIN; SET LOCAL session_replication_role = replica; INSERT INTO "StyleRevision" (id, "tenantId", "styleId", revision, status, "releasedAt") VALUES (${lit(inForce.id)}, ${lit(ids.tenantId)}, ${lit(w.styleId)}, ${inForce.revision}, 'RELEASED', now() - interval '1 day'); COMMIT;`)
    }
    await pinTo(inForce.id)
  })

  afterAll(async () => {
    await pinTo(pin)
    await admin(
      `BEGIN;
       SET LOCAL session_replication_role = replica;
       DELETE FROM "ChangeOrderItem" WHERE id = ${lit(eco.item)};
       DELETE FROM "ChangeOrder" WHERE id = ${lit(eco.id)};
       UPDATE "StyleRevision" SET status = 'OBSOLETE' WHERE id = ${lit(revisions.newer)};
       UPDATE "StyleRevision" SET status = 'RELEASED' WHERE id = ${lit(inForce.id)};
       COMMIT;`,
    )
  })

  it('made to the revision in force: CURRENT, no newer, no decision', async () => {
    expect(await specOf()).toEqual({ revision: { revision: inForce.revision, status: 'RELEASED' }, state: 'CURRENT', newer: null, decision: null })
  })

  it('a newer revision released on 12 Nov: NEWER_RELEASED with the newer number and day — what …/spec/versions says', async () => {
    top += 1
    await admin(
      `BEGIN;
       SET LOCAL session_replication_role = replica;
       UPDATE "StyleRevision" SET status = 'OBSOLETE' WHERE id = ${lit(inForce.id)};
       INSERT INTO "StyleRevision" (id, "tenantId", "styleId", revision, status, "releasedAt") VALUES (${lit(revisions.newer)}, ${lit(ids.tenantId)}, ${lit(w.styleId)}, ${top}, 'RELEASED', '2026-11-12T10:00:00.000Z');
       COMMIT;`,
    )
    const spec = await specOf()
    expect(spec).toEqual({ revision: { revision: inForce.revision, status: 'OBSOLETE' }, state: 'NEWER_RELEASED', newer: { revision: top, releasedOn: '2026-11-12' }, decision: null })
    // pt-fx3: the route answers { spec: WorkOrderSpecView } (product/versions/routes.ts); its banner is `spec.newer`.
    const versions = (await ok('office.all', `/production/work-orders/${alpha.workOrderId}/spec/versions`)).spec.newer
    expect({ state: spec.state, newer: spec.newer }).toEqual({ state: versions.state, newer: { revision: versions.newer.revision, releasedOn: versions.newer.releasedOn } })
    // The rule's English message is never sent: the screen says the state in its own words.
    expect(JSON.stringify(spec)).not.toContain(versions.message)
  })

  it('a change order decided for it: its disposition and number', async () => {
    const [company] = await admin<{ companyId: string }>(`SELECT "companyId" FROM "WorkOrder" WHERE id = $1`, [alpha.workOrderId])
    await admin(
      `BEGIN;
       SET LOCAL session_replication_role = replica;
       INSERT INTO "ChangeOrder" (id, "tenantId", "companyId", number, "styleId", "fromRevisionId", "toRevisionId", title, reason, status, "authorId", "decidedAt")
         VALUES (${lit(eco.id)}, ${lit(ids.tenantId)}, ${lit(company!.companyId)}, '${eco.number}', ${lit(w.styleId)}, ${lit(inForce.id)}, ${lit(revisions.newer)}, 'Made-up: a longer zip', 'Made-up reason', 'APPROVED', ${lit(seedUuid(ns, 'actor'))}, now());
       INSERT INTO "ChangeOrderItem" (id, "tenantId", "changeOrderId", seq, kind, "workOrderId", disposition) VALUES (${lit(eco.item)}, ${lit(ids.tenantId)}, ${lit(eco.id)}, 1, 'WORK_IN_PROGRESS', ${lit(alpha.workOrderId)}, 'FINISH_OLD');
       COMMIT;`,
    )
    expect(await specOf()).toMatchObject({ state: 'NEWER_RELEASED', decision: { disposition: 'FINISH_OLD', changeOrder: eco.number } })
  })

  it('pinned to a draft revision: NOT_RELEASED (no newer, no decision)', async () => {
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; INSERT INTO "StyleRevision" (id, "tenantId", "styleId", revision, status) VALUES (${lit(revisions.draft)}, ${lit(ids.tenantId)}, ${lit(w.styleId)}, ${top + 1}, 'DRAFT'); COMMIT;`)
    await pinTo(revisions.draft)
    expect(await specOf()).toEqual({ revision: { revision: top + 1, status: 'DRAFT' }, state: 'NOT_RELEASED', newer: null, decision: null })
    await pinTo(inForce.id)
  })

  it('a work order shared with other customers: no spec (null) — no plan or spec detail of shared work', async () => {
    const mixed = workOrderOf(await ok('office.all', production(w.a.salesOrderId, 'work')), w.mixed.workOrderId)!
    expect(mixed.sharedWithOtherCustomers).toBe(true)
    expect(mixed.spec).toBeNull()
  })
})
// ── end B-PT-004 ──

// ── B-PT-005 … B-PT-009 (order production tab R5–R9) ──
/**
 * The dates part says what the order's customer is shown (its sharing level) and carries Planning's own gate fields and mayAddGate
 * (the order page then opens Planning's dialogs unchanged); the headline's health carries the production state's version (Mark at
 * risk… sends it back from this one read); each final check has its id, lot, units inspected and the garments with a defect per
 * class (never the inspector); each NCR its title, cut at 80. The test sets Alpha's sharing level, adds three final checks of
 * Alpha's work order (failed, re-inspected and passed, one open), one of the mixed work order, and an NCR with a long title — by
 * hand (made-up facts: only the read is under test) — and puts the level back after.
 */
describe('B-PT-005…009: the customer’s level, Planning’s gate fields, the health version, final checks with totals, NCR titles', { timeout: 60_000 }, () => {
  const PLANNER = newId()
  const checks = { failed: newId(), passed: newId(), open: newId(), mixed: newId() }
  const ncr = newId()
  const LONG_TITLE = `Made-up: the left sleeve seam opens under load ${'and the binding frays '.repeat(4)}`.trim()
  const DESCRIPTION = 'T-PT009 made-up description, never sent to the order page'
  let level: string | null = null

  beforeAll(async () => {
    SESSIONS['pt.planner'] = { audience: 'office', tenantId: ids.tenantId, actorId: PLANNER, grants: [grant(['orders.view', 'planning.view', 'planning.milestones.manage', 'planning.milestones.override'], 'all')] }
    const [stored] = await admin<{ level: string }>(`SELECT "productionLevel"::text AS level FROM "PortalSettings" WHERE id = $1 AND "partyId" = $1`, [ids.a])
    level = stored?.level ?? null
    const t = lit(ids.tenantId)
    const inspector = lit(seedUuid(ns, 'actor'))
    const check = (id: string, workOrderId: string, number: string, status: string, inspected: number | null, createdAt: string) =>
      `INSERT INTO "Inspection" (id, "tenantId", "companyId", "siteId", "workOrderId", number, "lotSize", "sampleSize", "inspectionLevel", "aqlMajor", "aqlMinor", "acceptMajor", "acceptMinor", status, "inspectorUserId", "decidedAt", "signatureSha256", "computedResult", "inspectedCount", version, "createdAt", "updatedAt")
         SELECT ${lit(id)}, ${t}, "companyId", "siteId", id, '${number}', 100, 32, 'II', 2.5, 4.0, 1, 2, '${status}'::"InspectionStatus", ${status === 'OPEN' ? 'NULL' : inspector}, ${status === 'OPEN' ? 'NULL' : `'${createdAt}'`}, ${status === 'OPEN' ? 'NULL' : `'${'a'.repeat(64)}'`}, ${status === 'OPEN' ? 'NULL' : status === 'PASSED' ? `'PASS'::"InspectionResult"` : `'FAIL'::"InspectionResult"`}, ${inspected === null ? 'NULL' : inspected}, 1, '${createdAt}', '${createdAt}'
         FROM "WorkOrder" WHERE id = ${lit(workOrderId)};`
    const defect = (inspectionId: string, defectClass: string, code: string, quantity: number) =>
      `INSERT INTO "InspectionDefect" (id, "tenantId", "siteId", "workOrderId", "inspectionId", "defectClass", code, quantity)
         SELECT ${lit(newId())}, ${t}, "siteId", "workOrderId", id, '${defectClass}', '${code}', ${quantity} FROM "Inspection" WHERE id = ${lit(inspectionId)};`
    await admin(
      `BEGIN;
       SET LOCAL session_replication_role = replica;
       ${check(checks.failed, alpha.workOrderId, 'T-PT008-INS-1', 'FAILED', 32, '2026-11-18T09:00:00.000Z')}
       ${check(checks.passed, alpha.workOrderId, 'T-PT008-INS-2', 'PASSED', null, '2026-11-19T09:00:00.000Z')}
       ${check(checks.open, alpha.workOrderId, 'T-PT008-INS-3', 'OPEN', 5, '2026-11-20T09:00:00.000Z')}
       ${check(checks.mixed, w.mixed.workOrderId, 'T-PT008-INS-4', 'PASSED', 32, '2026-11-19T10:00:00.000Z')}
       ${defect(checks.failed, 'MAJOR', 'SEAM-OPEN', 2)}
       ${defect(checks.failed, 'MINOR', 'THREAD-END', 1)}
       ${defect(checks.passed, 'MINOR', 'THREAD-END', 1)}
       ${defect(checks.open, 'CRITICAL', 'CE-MISSING', 1)}
       INSERT INTO "Nonconformance" (id, "tenantId", "companyId", "siteId", number, title, description, source, "foundAt", "foundOn", "foundById", "quantityAffected", uom, severity, "workOrderId", stage)
         SELECT ${lit(ncr)}, ${t}, "companyId", "siteId", 'T-PT009-NCR-1', '${LONG_TITLE}', '${DESCRIPTION}', 'INSPECTION', 'FINAL', now(), ${inspector}, 2, 'PCS', 'MAJOR', id, 'OPEN' FROM "WorkOrder" WHERE id = ${lit(alpha.workOrderId)};
       COMMIT;`,
    )
  }, 180_000)

  afterAll(async () => {
    const restore = level === null ? `DELETE FROM "PortalSettings" WHERE id = ${lit(ids.a)};` : `UPDATE "PortalSettings" SET "productionLevel" = '${level}' WHERE id = ${lit(ids.a)};`
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; ${restore} COMMIT;`)
  })

  it('B-PT-005: the customer’s sharing level — its stored one (none stored: STATUS), then GATES once it is set', async () => {
    const beta = await ok('office.p2', production(w.b.salesOrderId, 'dates'))
    const [betaLevel] = await admin<{ level: string }>(`SELECT "productionLevel"::text AS level FROM "PortalSettings" WHERE id = $1 AND "partyId" = $1`, [ids.b])
    expect(beta.dates.customer).toEqual({ level: betaLevel?.level ?? 'STATUS' })
    expect((await ok('office.all', production(alpha.so1, 'dates'))).dates.customer).toEqual({ level: level ?? 'STATUS' })
    await admin(
      `BEGIN; SET LOCAL session_replication_role = replica;
       INSERT INTO "PortalSettings" (id, "tenantId", "partyId", "productionLevel") VALUES (${lit(ids.a)}, ${lit(ids.tenantId)}, ${lit(ids.a)}, 'GATES') ON CONFLICT (id) DO UPDATE SET "productionLevel" = 'GATES';
       COMMIT;`,
    )
    expect((await ok('office.all', production(alpha.so1, 'dates'))).dates.customer).toEqual({ level: 'GATES' })
    // The Sales template reads it too (orders.view: the dates part); Beta's person never reads Alpha's.
    expect((await ok('sales.p1', production(alpha.so1, 'dates'))).dates.customer).toEqual({ level: 'GATES' })
    expect((await call('office.p2', production(alpha.so1, 'dates'))).status).toBe(404)
  })

  it('B-PT-006: each gate carries Planning’s own holds, passed at and by, planner and maker; mayAddGate and waiting are Planning’s', async () => {
    const office = await ok('pt.planner', production(alpha.so1, 'dates'))
    const planning = ((await ok('pt.planner', `/planning/milestones?orderId=${alpha.so1}`)).orders as Json[]).find((row) => row.id === alpha.so1)!
    const pick = (gate: Json) => ({ id: gate.id, holds: gate.holds, passedAt: gate.passedAt, passedBy: gate.passedBy, ownerId: gate.ownerId, makerId: gate.makerId })
    expect((office.dates.gates as Json[]).map(pick).sort((a, b) => a.id.localeCompare(b.id))).toEqual((planning.gates as Json[]).map(pick).sort((a, b) => a.id.localeCompare(b.id)))
    expect(office.dates.mayAddGate).toEqual(planning.mayAddGate)
    expect(office.dates.mayAddGate).toEqual({ allowed: true, needs: null, refusal: null })
    expect(office.dates.waiting).toEqual(planning.waiting)
    // A passed gate names when and the office person who passed it (B-OO-010 passed one by hand as the seeds' owner).
    const passed = (office.dates.gates as Json[]).find((gate) => gate.state === 'PASSED')
    expect(passed).toMatchObject({ passedAt: expect.any(String), passedBy: { id: seedUuid(ns, 'actor'), name: expect.any(String) } })
    for (const gate of office.dates.gates as Json[]) expect(typeof gate.holds).toBe('number')
    // The Sales template: mayAddGate refused by the right it lacks, in Planning's own words.
    expect((await ok('sales.p1', production(alpha.so1, 'dates'))).dates.mayAddGate).toEqual({ allowed: false, needs: 'planning.milestones.manage', refusal: null })
  })

  it('B-PT-007: the headline’s health carries the production state’s version (what Mark at risk… sends back)', async () => {
    const { headline } = await ok('office.all', production(w.a.salesOrderId, 'headline'))
    const [row] = await admin<{ version: number }>(`SELECT version FROM "BrandOrderProduction" WHERE "salesOrderId" = $1`, [w.a.salesOrderId])
    expect(headline.health).toMatchObject({ code: 'AT_RISK', version: row!.version })
    // The health GET of the same order names the same version.
    expect((await ok('office.all', `/production/brand-orders/${w.a.salesOrderId}/health`)).health.version).toBe(row!.version)
  })

  it('B-PT-008: a failed, a re-inspected and an open final check: three rows by id, each with lot, units and the defects per class; never the inspector', async () => {
    const finals = (await ok('office.all', production(alpha.so1, 'quality'))).quality.final as Json[]
    const byId = new Map(finals.map((row) => [row.id as string, row]))
    expect(new Set(finals.map((row) => row.id)).size).toBe(finals.length)
    expect(byId.get(checks.failed)).toEqual({ id: checks.failed, workOrderId: alpha.workOrderId, number: 'T-PT008-INS-1', status: 'FAILED', lotSize: 100, sampleSize: 32, inspectedCount: 32, on: '2026-11-18', defects: { critical: 0, major: 2, minor: 1 }, sharedWorkOrder: false })
    expect(byId.get(checks.passed)).toMatchObject({ number: 'T-PT008-INS-2', status: 'PASSED', inspectedCount: null, defects: { critical: 0, major: 0, minor: 1 }, sharedWorkOrder: false })
    expect(byId.get(checks.open)).toMatchObject({ status: 'OPEN', inspectedCount: 5, defects: null, on: null })
    expect(keysOf(finals).filter((key) => /inspector|worker|operator/i.test(key))).toEqual([])
    // The mixed work order's check: shown to an every-customer reader as shared; a person limited to Alpha does not reach it.
    expect((((await ok('office.all', production(w.a.salesOrderId, 'quality'))).quality.final) as Json[]).find((row) => row.id === checks.mixed)).toMatchObject({ sharedWorkOrder: true })
    expect(JSON.stringify(await ok('office.p1', production(w.a.salesOrderId, 'quality')))).not.toContain(checks.mixed)
  })

  it('B-PT-009: an NCR says its title, cut at 80 with "…"; never its description or who found it', async () => {
    const answer = await ok('office.all', production(alpha.so1, 'quality'))
    const row = (answer.quality.ncrs as Json[]).find((entry) => entry.id === ncr)!
    expect(Array.from(row.title as string)).toHaveLength(80)
    expect(row.title.endsWith('…')).toBe(true)
    expect(LONG_TITLE.startsWith((row.title as string).slice(0, -1))).toBe(true)
    expect(Object.keys(row).sort()).toEqual(['id', 'number', 'severity', 'sharedWorkOrder', 'stage', 'title'])
    expect(JSON.stringify(answer)).not.toContain(DESCRIPTION)
  })
})
// ── end B-PT-005 … B-PT-009 ──

// ── B-PT-011 (order production tab R11) ──
/**
 * The order read's promise history tells the first promise (SET) from a move (MOVED) by the production read's own rule (one
 * isFirstPromise: the headline's "moved N×" counts the same rows), and a lines' move says each line's own day before it — so a move
 * of two lines on different days never reads "— → …". A new order of Alpha with two lines and no promise gets, through the real
 * route, its first promise, a move of line 10 alone, then a move of both lines.
 */
describe('B-PT-011: the promise history says SET or MOVED by one rule, and a lines’ move each line’s day before it', { timeout: 60_000 }, () => {
  const order = { id: newId(), lines: [newId(), newId()] }
  const later = (days: number) => businessDate(new Date(Date.now() + days * 86_400_000))
  let version = 0
  const promise = async (promiseDate: string, lineIds?: string[]) => {
    const answer = await app.inject({ method: 'PUT', url: `/sales/orders/${order.id}/promise`, headers: { 'x-test-session': 'pt.manage' }, payload: { version, promiseDate, reason: 'Made-up: the lining comes later.', ...(lineIds ? { lineIds } : {}) } })
    expect(answer.statusCode, answer.body).toBe(200)
    const body = answer.json() as { order: Json }
    version = body.order.version as number
    return body.order
  }

  beforeAll(async () => {
    SESSIONS['pt.manage'] = session(grant(['orders.view', 'orders.manage', 'workorders.view'], 'all'))
    const [harnessLine] = await admin<{ colourwayId: string; companyId: string }>(`SELECT "colourwayId", "companyId" FROM "SalesOrderLine" WHERE id = $1`, [w.a.salesOrderLineId])
    await database.withScope({ audience: 'office', tenantId: ids.tenantId, actorId: seedUuid(ns, 'actor') }, (client) =>
      client.$transaction(async (tx) => {
        await tx.salesOrder.create({
          data: { id: order.id, companyId: harnessLine!.companyId, partyId: ids.a, number: 'T-PT011-SO-1', customerRef: 'T-PT011-PO-1', status: 'CONFIRMED', orderDate: new Date('2026-11-03T00:00:00.000Z'), taxMode: 'IT_B2B', billTo: { legalName: 'Made-up customer' }, shipTo: { name: 'Made-up workshop' } },
          select: { id: true },
        })
        for (const [index, lineId] of order.lines.entries()) {
          await tx.salesOrderLine.create({
            data: { id: lineId, companyId: harnessLine!.companyId, orderId: order.id, partyId: ids.a, seq: (index + 1) * 10, kind: 'SIZE_GRID', styleId: w.styleId, colourwayId: harnessLine!.colourwayId, quantity: 2, unitPrice: '100.000000', netAmount: 20_000, vatRatePct: '22.00', vatAmount: 4_400 },
            select: { id: true },
          })
          await tx.salesOrderLineSize.create({ data: { id: newId(), lineId, partyId: ids.a, size: '50', quantity: 2 }, select: { id: true } })
        }
      }),
    )
    const [stored] = await admin<{ version: number }>(`SELECT version FROM "SalesOrder" WHERE id = $1`, [order.id])
    version = stored!.version
  }, 180_000)

  it('the first promise: SET, no line days; the headline counts no move', async () => {
    const set = await promise(later(30))
    expect(set.promiseHistory).toEqual([expect.objectContaining({ to: later(30), lineIds: [], kind: 'SET', fromByLine: null })])
    expect((await ok('office.all', production(order.id, 'headline'))).headline.promise).toMatchObject({ moves: 0 })
  })

  it('line 10 moved alone: MOVED, its day before it (the order’s)', async () => {
    const moved = await promise(later(34), [order.lines[0]!])
    expect(moved.promiseHistory[0]).toMatchObject({ to: later(34), lineIds: [order.lines[0]], kind: 'MOVED', fromByLine: [{ lineId: order.lines[0], from: later(30) }] })
    expect(moved.promiseHistory[1]).toMatchObject({ kind: 'SET' })
  })

  it('both lines moved together from different days: each line’s own day before it (never "— → …"); the headline counts two moves', async () => {
    const mixed = await promise(later(40), [...order.lines])
    expect(mixed.promiseHistory[0]).toMatchObject({ to: later(40), from: null, kind: 'MOVED', fromByLine: [{ lineId: order.lines[0], from: later(34) }, { lineId: order.lines[1], from: later(30) }] })
    expect((mixed.promiseHistory as Json[]).map((row) => row.kind)).toEqual(['MOVED', 'MOVED', 'SET'])
    // One rule: the headline's "moved N×" counts the MOVED rows of the same history.
    const { headline } = await ok('office.all', production(order.id, 'headline'))
    expect(headline.promise.moves).toBe((mixed.promiseHistory as Json[]).filter((row) => row.kind === 'MOVED').length)
  })

  it('the wall: a Beta-limited person reads neither the order nor its history (the unknown id’s answer)', async () => {
    const unknown = await call('office.p2', `/sales/orders/${newId()}`)
    const refused = await call('office.p2', `/sales/orders/${order.id}`)
    expect([refused.status, refused.body.error?.message]).toEqual([unknown.status, unknown.body.error?.message])
    expect(refused.raw).not.toContain('T-PT011-SO-1')
  })
})
// ── end B-PT-011 ──

// ── B-OC-002 / B-OC-004 (order changes tab R2, R3b; 13-backend §2; lead settle L11) ──
/**
 * The waiting list names the customer's new yes for a revised order — asked on the order's AMENDMENT — and, once the customer said
 * no to the order's latest revision while the order still waits for the yes, a row waiting on us. Each approval we asked and each
 * open portal task says by when it is due; a portal task what it asks. Two made-up orders: Alpha's T-OC002-SO-A (revisions 1 and 2,
 * waiting for the yes) and Beta's T-OC002-SO-B (its own revision asked). Rows are planted with the database's rules off (only the
 * read is under test); the asks go through the real route in reacceptance.pg.vitest.test.ts (B-OC-001).
 */
describe('B-OC-002 / B-OC-004: the revised order asked of the customer, a revision it said no to, and when each ask is due', { timeout: 60_000 }, () => {
  const orderA = newId()
  const orderB = newId()
  const rev = { a1: newId(), a2: newId(), b1: newId() }
  const ask = { open: newId(), answered: newId(), expired: newId(), beta: newId(), betaOnA: newId(), again: newId() }
  const counter = { request: newId(), approval: newId() }
  const task = newId()
  const due = { ask: new Date(Date.now() + 5 * 86_400_000), counter: new Date(Date.now() + 4 * 86_400_000), task: new Date(Date.now() + 2 * 86_400_000) }
  const t = () => lit(ids.tenantId)
  const blockersOf = async (sessionName: string, orderId: string): Promise<Json[]> => {
    forgetProgress()
    return (await ok(sessionName, production(orderId, 'headline'))).headline.waiting.blockers as Json[]
  }
  const ofRef = (blockers: readonly Json[], id: string) => blockers.find((blocker) => blocker.ref?.id === id)
  /** Statements with the database's rules off (an answer, a status set by hand: only the read is under test). */
  const rulesOff = (statements: string) => admin(`BEGIN; SET LOCAL session_replication_role = replica; ${statements} COMMIT;`)

  beforeAll(async () => {
    const [harnessLine] = await admin<{ colourwayId: string; companyId: string }>(`SELECT "colourwayId", "companyId" FROM "SalesOrderLine" WHERE id = $1`, [w.a.salesOrderLineId])
    await database.withScope({ audience: 'office', tenantId: ids.tenantId, actorId: seedUuid(ns, 'actor') }, (client) =>
      client.$transaction(async (tx) => {
        for (const [orderId, partyId, tag] of [[orderA, ids.a, 'A'], [orderB, ids.b, 'B']] as const) {
          await tx.salesOrder.create({
            data: { id: orderId, companyId: harnessLine!.companyId, partyId, number: `T-OC002-SO-${tag}`, customerRef: `T-OC002-PO-${tag}`, status: 'CONFIRMED', orderDate: new Date('2026-11-03T00:00:00.000Z'), taxMode: 'IT_B2B', billTo: { legalName: 'Made-up customer' }, shipTo: { name: 'Made-up workshop' }, reapprovalNeededAt: new Date() },
            select: { id: true },
          })
          const lineId = newId()
          await tx.salesOrderLine.create({
            data: { id: lineId, companyId: harnessLine!.companyId, orderId, partyId, seq: 10, kind: 'SIZE_GRID', styleId: w.styleId, colourwayId: harnessLine!.colourwayId, quantity: 2, unitPrice: '100.000000', netAmount: 20_000, vatRatePct: '22.00', vatAmount: 4_400 },
            select: { id: true },
          })
          await tx.salesOrderLineSize.create({ data: { id: newId(), lineId, partyId, size: '50', quantity: 2 }, select: { id: true } })
        }
      }),
    )
    const company = lit(harnessLine!.companyId)
    const amendment = (id: string, orderId: string, partyId: string, revision: number) =>
      `(${lit(id)}, ${t()}, ${company}, ${lit(orderId)}, ${lit(partyId)}, ${revision}, 'T-OC002 made-up revision', '{}'::jsonb, '{}'::jsonb, 20000, 22000, 24400, 26840, true, 'T-OC002-request', now() - interval '${4 - revision} days')`
    const revised = (id: string, recordId: string, partyId: string, status: string, createdAgo: string, answered: boolean, dueAt: Date) =>
      `(${lit(id)}, ${t()}, ${company}, 'SalesOrderAmendment', ${lit(recordId)}, ${lit(partyId)}, 'REVISED_ORDER', 'T-OC002 please confirm the revised order (made up)', '${dueAt.toISOString()}', '${status}', ${answered ? `now() - interval '1 hour'` : 'NULL'}, now() - interval '${createdAgo}')`
    await admin(
      `BEGIN;
       SET LOCAL session_replication_role = replica;
       INSERT INTO "SalesOrderAmendment" (id, "tenantId", "companyId", "orderId", "partyId", revision, reason, before, after, "netAmountBefore", "netAmountAfter", "grossAmountBefore", "grossAmountAfter", "reacceptanceNeeded", "requestId", "createdAt") VALUES
         ${amendment(rev.a1, orderA, ids.a, 1)}, ${amendment(rev.a2, orderA, ids.a, 2)}, ${amendment(rev.b1, orderB, ids.b, 1)};
       INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", status, "answeredAt", "createdAt") VALUES
         ${revised(ask.answered, rev.a1, ids.a, 'APPROVED', '3 days', true, due.ask)},
         ${revised(ask.expired, rev.a1, ids.a, 'EXPIRED', '2 days', false, new Date(Date.now() - 86_400_000))},
         ${revised(ask.open, rev.a2, ids.a, 'OPEN', '1 day', false, due.ask)},
         ${revised(ask.beta, rev.b1, ids.b, 'OPEN', '1 day', false, due.ask)},
         ${revised(ask.betaOnA, rev.a2, ids.b, 'OPEN', '2 hours', false, due.ask)},
         (${lit(counter.approval)}, ${t()}, ${company}, 'OrderChangeRequest', ${lit(counter.request)}, ${lit(ids.a)}, 'COUNTER_OFFER', 'T-OC002 counter-offer (made up)', '${due.counter.toISOString()}', 'OPEN', NULL, now() - interval '1 day');
       INSERT INTO "OrderChangeRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, status, "createdAt", "counterApprovalId", "counteredAt") VALUES
         (${lit(counter.request)}, ${t()}, ${company}, ${lit(ids.a)}, ${lit(orderA)}, 'CHANGE', 'COUNTERED', now() - interval '2 days', ${lit(counter.approval)}, now() - interval '1 day');
       INSERT INTO "PartnerTask" (id, "tenantId", "companyId", "partyId", kind, "recordType", "recordId", "recordLabel", "sourceKey", "dueAt", status, "createdAt") VALUES
         (${lit(task)}, ${t()}, ${company}, ${lit(ids.a)}, 'ANSWER_MESSAGE', 'SalesOrder', ${lit(orderA)}, 'T-OC002-SO-A', 'T-OC002:${task}', '${due.task.toISOString()}', 'OPEN', now() - interval '1 day');
       COMMIT;`,
    )
  }, 180_000)

  it('an OPEN revised-order ask on the order’s amendment waits on the customer: one APPROVAL row naming the request, its kind in words, by when it is due', async () => {
    const blockers = await blockersOf('office.all', orderA)
    // owr-s2-f3b (pin moved): the prototype's row 10 words (rec.js:510; the customer-waits read's ACCEPT), no longer "…: Revised order".
    expect(ofRef(blockers, ask.open)).toEqual({ kind: 'APPROVAL', on: 'BRAND', words: { en: 'The changed order waits for the customer to accept it', it: "L'ordine modificato attende l'accettazione del cliente" }, since: expect.any(String), ref: { type: 'ApprovalRequest', id: ask.open }, sub: null, due: due.ask.toISOString(), task: null })
    // A request (Overview's card, the Changes badge, Waiting on {customer}: one list).
    expect(placeOf({ kind: 'APPROVAL' })).toBe('REQUEST')
    // Never the question, never an amount.
    expect(JSON.stringify(blockers)).not.toContain('please confirm the revised order')
    // The Sales template reads it the same (orders.view): the row names no amount for a reader without prices either.
    expect(ofRef(await blockersOf('sales.all', orderA), ask.open)).toMatchObject({ kind: 'APPROVAL', on: 'BRAND', due: due.ask.toISOString() })
  })

  it('answered or expired asks are none; only this order’s own customer’s ask counts — Beta’s revision never on Alpha’s read', async () => {
    const blockers = await blockersOf('office.all', orderA)
    for (const id of [ask.answered, ask.expired, ask.beta, ask.betaOnA]) expect(ofRef(blockers, id), id).toBeUndefined()
    expect(blockers.filter((blocker) => blocker.ref?.type === 'ApprovalRequest').map((blocker) => blocker.ref.id)).toEqual([ask.open])
    // Beta's own order lists Beta's ask; a person limited to Beta reads nothing of Alpha's order (the unknown id's answer).
    expect(ofRef(await blockersOf('office.p2', orderB), ask.beta)).toMatchObject({ kind: 'APPROVAL', on: 'BRAND' })
    const walled = await call('office.p2', production(orderA, 'headline'))
    const unknown = await call('office.p2', production(newId(), 'headline'))
    expect([walled.status, walled.body.error?.message]).toEqual([unknown.status, unknown.body.error?.message])
    expect(walled.raw).not.toContain(ask.open)
  })

  it('B-OC-004: an open counter-offer is due when its approval is; a portal task says its kind, its label and when it is due; every other row: null', async () => {
    const blockers = await blockersOf('office.all', orderA)
    expect(ofRef(blockers, counter.request)).toMatchObject({ kind: 'APPROVAL', on: 'BRAND', ref: { type: 'OrderChangeRequest', id: counter.request }, due: due.counter.toISOString(), task: null })
    expect(ofRef(blockers, task)).toMatchObject({ kind: 'PARTNER_TASK', on: 'BRAND', ref: { type: 'PartnerTask', id: task }, due: due.task.toISOString(), task: { kind: 'ANSWER_MESSAGE', label: 'T-OC002-SO-A' } })
    for (const blocker of blockers) if (blocker.kind !== 'APPROVAL' && blocker.kind !== 'PARTNER_TASK') expect([blocker.due, blocker.task], blocker.kind).toEqual([null, null])
  })

  it('L11: the customer said no to the latest revision while the order still waits for its yes — a row waiting on US naming the amendment, no amount', async () => {
    await rulesOff(`UPDATE "ApprovalRequest" SET status = 'REFUSED', "answeredAt" = now(), answer = 'T-OC002 made up: not at this price.' WHERE id = ${lit(ask.open)};`)
    const blockers = await blockersOf('office.all', orderA)
    expect(ofRef(blockers, ask.open)).toBeUndefined()
    const refused = ofRef(blockers, rev.a2)
    expect(refused).toEqual({ kind: 'REVISION_REFUSED', on: 'US', words: { en: 'The customer said no to revision 2 · decide: restore or change again', it: 'Il cliente ha detto no alla revisione 2 · decidi: ripristina o cambia di nuovo' }, since: expect.any(String), ref: { type: 'SalesOrderAmendment', id: rev.a2 }, sub: null, due: null, task: null })
    // A request: counted with the card's rows, so "Nothing waits" never sits above "They said no".
    expect(placeOf({ kind: 'REVISION_REFUSED' })).toBe('REQUEST')
    // Never their words, never an amount.
    expect(JSON.stringify(blockers)).not.toContain('not at this price')
    // Beta's order never reads it.
    expect(ofRef(await blockersOf('office.p2', orderB), rev.a2)).toBeUndefined()
  })

  it('L11: asked again after the no — the new ask wins (waits on the customer); no wait any more, an older revision or a cancelled order — no row', async () => {
    await rulesOff(
      `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", status, "createdAt") VALUES
         (${lit(ask.again)}, ${t()}, ${lit(w.companyId)}, 'SalesOrderAmendment', ${lit(rev.a2)}, ${lit(ids.a)}, 'REVISED_ORDER', 'T-OC002 asked again (made up)', '${due.ask.toISOString()}', 'OPEN', now());`,
    )
    let blockers = await blockersOf('office.all', orderA)
    expect(ofRef(blockers, rev.a2)).toBeUndefined()
    expect(ofRef(blockers, ask.again)).toMatchObject({ kind: 'APPROVAL', on: 'BRAND' })
    // Refused again: the row is back; once the order no longer waits for the yes it is gone.
    await rulesOff(`UPDATE "ApprovalRequest" SET status = 'REFUSED', "answeredAt" = now() WHERE id = ${lit(ask.again)};`)
    expect(ofRef(await blockersOf('office.all', orderA), rev.a2)).toMatchObject({ kind: 'REVISION_REFUSED' })
    await rulesOff(`UPDATE "SalesOrder" SET status = 'CANCELLED' WHERE id = ${lit(orderA)};`)
    expect(ofRef(await blockersOf('office.all', orderA), rev.a2)).toBeUndefined()
    await rulesOff(`UPDATE "SalesOrder" SET status = 'CONFIRMED', "reapprovalNeededAt" = NULL WHERE id = ${lit(orderA)};`)
    blockers = await blockersOf('office.all', orderA)
    expect(blockers.filter((blocker) => blocker.kind === 'REVISION_REFUSED')).toEqual([])
    // The newest ask on the latest revision decides (withdrawn after the no: nothing to decide yet, it may be asked again), and a no
    // to an older revision never waits: only the latest one is ours to decide.
    await rulesOff(
      `UPDATE "SalesOrder" SET "reapprovalNeededAt" = now() WHERE id = ${lit(orderA)};
       UPDATE "ApprovalRequest" SET status = 'WITHDRAWN', "answeredAt" = NULL, "withdrawnAt" = now() WHERE id = ${lit(ask.again)};
       UPDATE "ApprovalRequest" SET status = 'REFUSED' WHERE id = ${lit(ask.answered)};`,
    )
    blockers = await blockersOf('office.all', orderA)
    expect(blockers.filter((blocker) => blocker.kind === 'REVISION_REFUSED')).toEqual([])
    expect(blockers.filter((blocker) => blocker.ref?.type === 'ApprovalRequest')).toEqual([])
  })
})
// ── end B-OC-002 / B-OC-004 ──
