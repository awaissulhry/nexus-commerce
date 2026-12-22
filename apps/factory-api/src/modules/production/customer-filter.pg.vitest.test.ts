import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import { EVERY_PARTY_WORDS, type Permission } from '@nexus/factory-domain/core/permissions'
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedAuth } from '../../../../../packages/factory-db/seed/auth'
import { seed as seedCutting, type CuttingSeed } from '../../../../../packages/factory-db/seed/cutting'
import { seed as seedFiles } from '../../../../../packages/factory-db/seed/files'
import { seed as seedInstructions, type InstructionsSeed } from '../../../../../packages/factory-db/seed/instructions'
import { seed as seedNumbering } from '../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduction } from '../../../../../packages/factory-db/seed/production'
import { seed as seedRoles } from '../../../../../packages/factory-db/seed/roles'
import { buildApp } from '../../core/app'
import { testAuthenticator, type SessionContext } from '../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { findMarkers, markersOf, productionTwoBrands, twoBrandIds, twoBrandSessions, type Marker, type ProductionTwoBrands } from './testing/two-brands'

/**
 * F-PR-02 (production plan §2 and §5; 06-tree A.0 "One customer filter … its options are the customers in the person's scope
 * only", A.5 "Customer column on Cutting, Bundles, Scrap, Work instructions; customer code on Dispatch"; the wall tests PW-02
 * and PW-06 on what the screens read). Owner rule 2026-11-16: "One brand must not be able to see anything related to any other
 * brand. But we, as the production unit, should be able to see it all. And manage it all as well."
 *
 * On the local stack with the app's real routes: a throwaway PostgreSQL 17 database from the migrations (the runtime login),
 * the core, auth, roles, files, production, numbering, cutting-room and instructions seeds (brand A = the seeds' P1), the
 * production two-brand harness (brand B's work order and a mixed one made before the rule) and, written by the test's admin
 * pool, a cut order of A's and B's cells and one of B's alone (copies of the seeds' rows). Sessions `office.all` (every
 * customer), `office.p1` / `office.p2` (one customer each), and `office.thin` (Work orders only, every customer).
 *
 *   - GET /production/customers?view=<page>: each page's options are the customers of the work orders the reader reaches with
 *     that page's permission (Work instructions also the brands of the styles), never another one; `everyCustomer` says
 *     whether the page's mixed views open.
 *   - Every list row the screens draw names its customer: cuts, cut orders (+ the record), bundles (the code only), scrap and
 *     rework, second quality, work instructions (the style's brand); Production reports narrow their style × size tables.
 *
 * Every answer B's person got is scanned for A's names, codes, numbers and ids. Every name and number is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/production/customer-filter`.
 */

const ns = 'fpr02-customer-filter'
const ids = twoBrandIds(ns)
const PERMISSIONS: Permission[] = [
  'workorders.view',
  // The harness makes each brand's draft through the real route.
  'workorders.manage',
  'production.cutting.view',
  'production.bundles.view',
  'production.scrap.view',
  'production.calls.view',
  'production.instructions.view',
  'production.reports.view',
  'production.dispatch.view',
]
const SESSIONS: Record<string, SessionContext> = {
  ...twoBrandSessions(ids.tenantId, ids.a, ids.b, PERMISSIONS),
  'office.thin': { audience: 'office', tenantId: ids.tenantId, actorId: newId(), grants: [{ permissions: ['workorders.view'], companies: 'all', sites: 'all', parties: 'all' }] },
}
const VIEWS = ['floor', 'work-orders', 'cutting', 'bundles', 'scrap', 'calls', 'instructions', 'reports', 'dispatch'] as const

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let w: ProductionTwoBrands
let cutting: CuttingSeed
let instructions: InstructionsSeed
let aMarkers: Marker[]
const made = { cutOrderMixed: newId(), cutOrderB: newId() }
const party = { a: { code: '', name: '' }, b: { code: '', name: '' } }

type Json = Record<string, any>
const seenByB: { readonly url: string; readonly body: unknown }[] = []
async function call(session: string, url: string): Promise<{ status: number; body: Json; raw: string }> {
  const response = await app.inject({ method: 'GET', url, headers: { 'x-test-session': session } })
  const body = response.headers['content-type']?.toString().startsWith('application/json') ? (response.json() as Json) : {}
  if (session === 'office.p2') seenByB.push({ url, body })
  return { status: response.statusCode, body, raw: response.body }
}
async function ok(session: string, url: string): Promise<Json> {
  const answer = await call(session, url)
  expect(answer.status, `GET ${url}: ${answer.raw}`).toBe(200)
  return answer.body
}
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
/** A work order's one customer as the rows must name it (null: none). */
async function partyOfWorkOrder(workOrderId: string): Promise<string | null> {
  return (await admin<{ partyId: string | null }>(`SELECT "partyId" FROM "WorkOrder" WHERE id = $1`, [workOrderId]))[0]!.partyId
}

beforeAll(async () => {
  db = await migratedDatabase('fpr02_customers')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  for (const seed of [seedCore, seedAuth, seedRoles, seedFiles]) await seed({ db: database, namespace: ns })
  await seedProduction({ db: database, namespace: ns })
  await seedNumbering({ db: database, namespace: ns })
  cutting = await seedCutting({ db: database, namespace: ns })
  instructions = await seedInstructions({ db: database, namespace: ns })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
  w = await productionTwoBrands({ db, database, app, namespace: ns })
  expect(w.a.partyId).toBe(ids.a)
  for (const [key, id] of [['a', w.a.partyId], ['b', w.b.partyId]] as const) {
    const row = (await admin<{ code: string; legalName: string; tradeName: string | null }>(`SELECT code, "legalName", "tradeName" FROM "Party" WHERE id = $1`, [id]))[0]!
    party[key] = { code: row.code, name: row.tradeName ?? row.legalName }
  }
  // A cut order of A's and B's cells and one of B's alone: copies of A's planned SEED-CO-0003 and its line (B's cell: size 50).
  const [cellB] = await admin<{ id: string }>(`SELECT id FROM "WorkOrderSize" WHERE "workOrderId" = $1 AND size = '50'`, [w.b.workOrderId])
  const v = { coM: made.cutOrderMixed, coB: made.cutOrderB, co3: cutting.cutOrderIds.planned, line3: cutting.lineIds.planned, b: w.b.workOrderId, cellB: cellB!.id }
  const q = (text: string) => text.replace(/@(\w+)/g, (_match, key: keyof typeof v) => `'${v[key]}'`)
  await admin(
    q(`BEGIN;
     SET LOCAL session_replication_role = replica;
     INSERT INTO "CutOrder" SELECT (jsonb_populate_record(NULL::"CutOrder", to_jsonb(o) || jsonb_build_object('id', @coM::text, 'number', 'T-FPR02-CO-MIX'))).* FROM "CutOrder" o WHERE o.id = @co3;
     INSERT INTO "CutOrder" SELECT (jsonb_populate_record(NULL::"CutOrder", to_jsonb(o) || jsonb_build_object('id', @coB::text, 'number', 'T-FPR02-CO-B'))).* FROM "CutOrder" o WHERE o.id = @co3;
     INSERT INTO "CutOrderLine" SELECT (jsonb_populate_record(NULL::"CutOrderLine", to_jsonb(l) || jsonb_build_object('id', gen_random_uuid(), 'cutOrderId', @coM::text))).* FROM "CutOrderLine" l WHERE l.id = @line3;
     INSERT INTO "CutOrderLine" SELECT (jsonb_populate_record(NULL::"CutOrderLine", to_jsonb(l) || jsonb_build_object('id', gen_random_uuid(), 'cutOrderId', @coM::text, 'seq', 20, 'workOrderId', @b::text, 'workOrderSizeId', @cellB::text))).* FROM "CutOrderLine" l WHERE l.id = @line3;
     INSERT INTO "CutOrderLine" SELECT (jsonb_populate_record(NULL::"CutOrderLine", to_jsonb(l) || jsonb_build_object('id', gen_random_uuid(), 'cutOrderId', @coB::text, 'workOrderId', @b::text, 'workOrderSizeId', @cellB::text))).* FROM "CutOrderLine" l WHERE l.id = @line3;
     COMMIT;`),
  )
  // A help call on A's work order and one on B's (the seed has none on a work order): the calls' customer choices and the
  // Help calls list then have rows of both customers to keep apart. A made-up type and station of the work orders' site.
  // One open call per station and type: a station of each.
  const call = { type: newId(), a: { id: newId(), station: newId() }, b: { id: newId(), station: newId() } }
  await admin(`INSERT INTO "HelpCallType" (id, "tenantId", "companyId", "siteId", code, kind) VALUES ($1, $2, $3, $4, 'N33-CALL', 'QUALITY')`, [call.type, w.tenantId, w.companyId, w.siteId])
  for (const [one, workOrderId, code] of [[call.a, w.a.workOrderId, 'N33-ST-A'], [call.b, w.b.workOrderId, 'N33-ST-B']] as const) {
    await admin(
      `INSERT INTO "Station" (id, "tenantId", "companyId", "siteId", "workCentreId", code, name)
       SELECT $1, $2, $3, $4, wc.id, $5, 'Made-up station' FROM "WorkCentre" wc WHERE wc."siteId" = $4 ORDER BY wc.id LIMIT 1`,
      [one.station, w.tenantId, w.companyId, w.siteId, code],
    )
    await admin(
      `INSERT INTO "HelpCall" (id, "tenantId", "siteId", "typeId", "stationId", "workOrderId", status, "sentAt", version, "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, $6, 'SENT', now() - interval '10 minutes', 1, now(), now())`,
      [one.id, w.tenantId, w.siteId, call.type, one.station, workOrderId],
    )
  }
  aMarkers = [...(await markersOf(db, w.a.partyId)), { label: 'mixed work order', text: w.mixed.number }, { label: 'mixed work order', text: w.mixed.workOrderId }]
}, 300_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('GET /production/customers: the filter’s options (PW-02, PW-06)', { timeout: 60_000 }, () => {
  it('the production unit gets every customer in production on each page; a person limited to B gets B only, never A', async () => {
    for (const view of VIEWS) {
      const all = await ok('office.all', `/production/customers?view=${view}`)
      expect(all.everyCustomer, view).toBe(true)
      expect((all.customers as Json[]).map((row) => row.id), view).toEqual(expect.arrayContaining([w.a.partyId, w.b.partyId]))
      expect((all.customers as Json[]).find((row) => row.id === w.a.partyId), view).toEqual({ id: w.a.partyId, code: party.a.code, name: party.a.name })
      const b = await ok('office.p2', `/production/customers?view=${view}`)
      expect(b, view).toEqual({ customers: [{ id: w.b.partyId, code: party.b.code, name: party.b.name }], everyCustomer: false })
      const a = await ok('office.p1', `/production/customers?view=${view}`)
      expect((a.customers as Json[]).map((row) => row.id), view).toEqual([w.a.partyId])
      expect(a.everyCustomer, view).toBe(false)
    }
  })

  it('each page asks for its own permission; an unknown page is refused in words', async () => {
    expect((await ok('office.thin', '/production/customers?view=floor')).everyCustomer).toBe(true)
    for (const view of ['cutting', 'bundles', 'scrap', 'calls', 'instructions', 'reports', 'dispatch']) expect((await call('office.thin', `/production/customers?view=${view}`)).status, view).toBe(403)
    expect((await call('office.all', '/production/customers?view=sales')).status).toBe(400)
    expect((await call('office.all', '/production/customers')).status).toBe(400)
  })
})

describe('the rows the screens draw name their customer', { timeout: 60_000 }, () => {
  it('Cutting: each work order’s cut names its customer; the filter keeps one customer’s', async () => {
    const cuts = (await ok('office.all', '/production/cutting/cuts?view=all&limit=200')).cuts as Json[]
    expect(cuts.length).toBeGreaterThan(0)
    for (const row of cuts) {
      const partyId = await partyOfWorkOrder(row.workOrder.id)
      expect(row.customer?.id ?? null, row.workOrder.number).toBe(partyId)
      if (partyId === w.a.partyId) expect(row.customer).toEqual({ id: w.a.partyId, code: party.a.code, name: party.a.name })
    }
    const ofB = (await ok('office.all', `/production/cutting/cuts?view=all&limit=200&partyId=${w.b.partyId}`)).cuts as Json[]
    expect(ofB.filter((row) => row.customer?.id !== w.b.partyId)).toEqual([])
    expect(((await ok('office.p2', '/production/cutting/cuts?view=all&limit=200')).cuts as Json[]).filter((row) => row.customer?.id !== w.b.partyId)).toEqual([])
  })

  it('cut orders name every customer of their cells (list and record); a mixed one stays the production unit’s', async () => {
    const rows = async (session: string, query = '') => (await ok(session, `/production/cut-orders?view=all&limit=200${query}`)).rows as Json[]
    const all = await rows('office.all')
    const names = [party.a, party.b].sort((x, y) => x.name.localeCompare(y.name)).map((entry) => entry.name)
    expect((all.find((row) => row.id === made.cutOrderMixed)?.customers as Json[]).map((row) => row.name)).toEqual(names)
    expect(all.find((row) => row.id === made.cutOrderB)?.customers).toEqual([{ id: w.b.partyId, code: party.b.code, name: party.b.name }])
    expect(all.find((row) => row.id === cutting.cutOrderIds.planned)?.customers).toEqual([{ id: w.a.partyId, code: party.a.code, name: party.a.name }])
    expect(((await ok('office.all', `/production/cut-orders/${made.cutOrderMixed}`)).cutOrder.customers as Json[]).map((row) => row.id).sort()).toEqual([w.a.partyId, w.b.partyId].sort())
    // B's person: B's own cut order with B only; the mixed one is not theirs (B-PR-04b) and nothing names A.
    const ofB = await rows('office.p2')
    expect(ofB.map((row) => row.id)).toContain(made.cutOrderB)
    expect(ofB.map((row) => row.id)).not.toContain(made.cutOrderMixed)
    expect(ofB.flatMap((row) => row.customers as Json[]).filter((row) => row.id !== w.b.partyId)).toEqual([])
    expect((await ok('office.p2', `/production/cut-orders/${made.cutOrderB}`)).cutOrder.customers).toEqual([{ id: w.b.partyId, code: party.b.code, name: party.b.name }])
  })

  it('Bundles: each bundle carries its customer’s CODE, never the name', async () => {
    const bundles = (await ok('office.all', '/production/bundles?limit=200')).bundles as Json[]
    expect(bundles.length).toBeGreaterThan(0)
    for (const row of bundles) {
      const partyId = await partyOfWorkOrder(row.workOrder.id)
      expect(row.customerCode, row.code).toBe(partyId === w.a.partyId ? party.a.code : partyId === w.b.partyId ? party.b.code : null)
      expect(row).not.toHaveProperty('customer')
    }
    expect(JSON.stringify(bundles)).not.toContain(party.a.name)
    expect(((await ok('office.p2', '/production/bundles?limit=200')).bundles as Json[]).filter((row) => row.customerCode !== party.b.code)).toEqual([])
  })

  it('Scrap & rework: each row names its work order’s customer', async () => {
    const rows = (await ok('office.all', '/production/scrap?limit=500')).rows as Json[]
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect(row.customer?.id ?? null, row.id).toBe(await partyOfWorkOrder(row.workOrder.id))
    expect(((await ok('office.all', `/production/scrap?limit=500&partyId=${w.b.partyId}`)).rows as Json[]).filter((row) => row.customer?.id !== w.b.partyId)).toEqual([])
    for (const row of (await ok('office.all', '/production/downgrades?limit=500')).downgrades as Json[]) expect(row.customer?.id ?? null).toBe(await partyOfWorkOrder(row.workOrder.id))
  })

  it('Work instructions: a private label names its customer, our own and every-style ones none; the filter keeps one customer’s', async () => {
    const listed = async (session: string, query = '') => (await ok(session, `/production/instructions${query}`)).instructions as Json[]
    const brand = (await admin<{ brandPartyId: string | null }>(`SELECT s."brandPartyId" FROM "WorkInstruction" i JOIN "Style" s ON s.id = i."styleId" WHERE i.id = $1`, [instructions.instructionIds.revision]))[0]!.brandPartyId
    expect(brand).toBe(w.a.partyId)
    const all = await listed('office.all')
    expect(all.find((row) => row.id === instructions.instructionIds.revision)?.customer).toEqual({ id: w.a.partyId, code: party.a.code, name: party.a.name })
    expect(all.find((row) => row.id === instructions.instructionIds.sewing)?.customer).toBeNull()
    expect((await listed('office.all', `?partyId=${w.a.partyId}`)).map((row) => row.id)).toEqual([instructions.instructionIds.revision])
    expect(await listed('office.all', `?partyId=${w.b.partyId}`)).toEqual([])
    expect(await listed('office.p2', `?partyId=${w.a.partyId}`)).toEqual([])
    expect((await listed('office.p2')).filter((row) => row.customer !== null)).toEqual([])
  })

  it('Production reports: the customer filter narrows the style × size tables only; a person limited to B reads the words', async () => {
    const day = async (query = '') => (await ok('office.all', `/production/reports/daily${query}`)) as Json
    const whole = await day()
    const ofA = await day(`?partyId=${w.a.partyId}`)
    const ofB = await day(`?partyId=${w.b.partyId}`)
    // The lanes' own figures stay the line's; A made everything the seeds scanned, B nothing yet.
    const figures = (answer: Json) => (answer.lanes as Json[]).map((lane) => [lane.id, lane.good, lane.scrap, lane.rework, lane.efficiencyPct])
    expect(figures(ofB)).toEqual(figures(whole))
    expect((ofB.lanes as Json[]).flatMap((lane) => lane.rows)).toEqual([])
    expect((ofA.lanes as Json[]).map((lane) => lane.rows)).toEqual((whole.lanes as Json[]).map((lane) => lane.rows))
    expect(ofA.totals).toEqual(whole.totals)
    const refused = await call('office.p2', `/production/reports/daily?partyId=${w.b.partyId}`)
    expect([refused.status, refused.body.error?.message]).toEqual([403, EVERY_PARTY_WORDS.en])
  })

  it('Dispatch: a person limited to B is told the board needs every customer (the floor screens keep the code)', async () => {
    const refused = await call('office.p2', `/production/dispatch/board?siteId=${w.siteId}`)
    expect([refused.status, refused.body.error?.message]).toEqual([403, EVERY_PARTY_WORDS.en])
  })
})

describe('N33: the filter bars above the lists (`?f=`) and their choices keep the wall', { timeout: 60_000 }, () => {
  /** The choices of one field, as a person reads them. */
  const choices = async (session: string, list: string, field: string) => (await ok(session, `/list-filters/${list}/${field}`)).choices as Json[]
  const f = (term: string) => `f=${encodeURIComponent(term)}`

  it('the customer choices: each person’s own customers, by code without Customers: view; B never learns that A exists', async () => {
    for (const list of ['production.cutting', 'production.bundles', 'production.calls', 'production.scrap', 'production.instructions']) {
      expect((await choices('office.all', list, 'customer')).map((row) => row.value), list).toEqual(expect.arrayContaining([w.a.partyId]))
      expect((await choices('office.p2', list, 'customer')).filter((row) => row.value !== w.b.partyId), list).toEqual([])
      expect((await call('office.thin', `/list-filters/${list}/customer`)).status, list).toBe(403)
    }
  })

  it('Cutting: the state is asked of every cut, a kind or a state of the other model gives none of its rows, and a filter of A’s gives B nothing', async () => {
    const cuts = async (session: string, term: string) => (await ok(session, `/production/cutting/cuts?view=all&limit=200&${f(term)}`)).cuts as Json[]
    const orders = async (session: string, term: string) => (await ok(session, `/production/cut-orders?view=all&limit=200&${f(term)}`)).rows as Json[]
    const all = (await ok('office.all', '/production/cutting/cuts?view=all&limit=200')).cuts as Json[]
    for (const state of ['WAITING', 'CUTTING', 'CUT', 'HELD']) expect((await cuts('office.all', `state:${state}`)).map((row) => row.workOrder.id), state).toEqual(all.filter((row) => row.state === state).map((row) => row.workOrder.id))
    expect(await cuts('office.all', 'kind:FABRIC')).toEqual([])
    expect(await orders('office.all', 'state:HELD')).toEqual([])
    expect((await orders('office.all', 'state:WAITING')).filter((row) => !['PLANNED', 'RELEASED'].includes(row.status))).toEqual([])
    expect(await cuts('office.p2', `customer:${w.a.partyId}`)).toEqual([])
    expect(await orders('office.p2', `customer:${w.a.partyId}`)).toEqual([])
    expect((await call('office.all', `/production/cutting/cuts?${f('nothing:X')}`)).status).toBe(400)
  })

  it('Bundles: the worked-out place and "no scan past the limit" are asked of every bundle, and an order or a size of A’s gives B nothing', async () => {
    const bundles = async (session: string, term: string) => (await ok(session, `/production/bundles?limit=200&${f(term)}`)).bundles as Json[]
    const all = (await ok('office.all', '/production/bundles?limit=200')).bundles as Json[]
    for (const place of new Set(all.map((row) => row.place))) expect((await bundles('office.all', `place:${place}`)).map((row) => row.id), place).toEqual(all.filter((row) => row.place === place).map((row) => row.id))
    expect((await bundles('office.all', 'stuck:true')).map((row) => row.id)).toEqual(all.filter((row) => row.stuck.stuck).map((row) => row.id))
    const ofA = all.find((row) => row.customerCode === party.a.code)!
    expect((await bundles('office.all', `order:${ofA.workOrder.id}`)).every((row) => row.workOrder.id === ofA.workOrder.id)).toBe(true)
    expect(await bundles('office.p2', `order:${ofA.workOrder.id}`)).toEqual([])
    expect((await choices('office.p2', 'production.bundles', 'order')).map((row) => row.value)).not.toContain(ofA.workOrder.id)
    // The tiles count the rows of the bar, and of the search.
    const tiles = await ok('office.all', `/production/bundles/tiles?${f(`order:${ofA.workOrder.id}`)}`)
    expect(tiles.active).toBeLessThanOrEqual((await ok('office.all', '/production/bundles/tiles')).active)
    expect((await ok('office.all', `/production/bundles/tiles?q=${ofA.code}`)).active).toBeLessThanOrEqual(1)
    expect((await ok('office.all', '/production/bundles/tiles?q=NO-SUCH-TICKET')).active).toBe(0)
    // The customer filter finds what the Customer column says, the cells' customer on a work order that names none too.
    const named = new Map((await choices('office.all', 'production.bundles', 'customer')).map((row) => [row.label, row.value]))
    for (const code of new Set(all.flatMap((row) => (row.customerCode ? [row.customerCode] : [])))) {
      const own = all.filter((row) => row.customerCode === code).map((row) => row.id)
      expect((await bundles('office.all', `customer:${named.get(code)}`)).map((row) => row.id), code).toEqual(own)
      expect(((await ok('office.all', `/production/bundles?limit=200&partyId=${named.get(code)}`)).bundles as Json[]).map((row) => row.id), code).toEqual(own)
    }
    // One bundle a page: every match once, and the last page says it is the last.
    const live = all.find((row) => row.status === 'ACTIVE')!
    const paged: string[] = []
    let cursor: string | null = null
    do {
      const page: Json = await ok('office.all', `/production/bundles?limit=1&status=ACTIVE&place=${live.place}${cursor ? `&cursor=${cursor}` : ''}`)
      expect(page.bundles).toHaveLength(1)
      paged.push(page.bundles[0].id)
      cursor = page.nextCursor
    } while (cursor)
    expect(paged).toEqual(all.filter((row) => row.status === 'ACTIVE' && row.place === live.place).map((row) => row.id))
  })

  it('Help calls: the search and the bar ask every call the person reaches; a call on A’s work order is never B’s', async () => {
    const calls = async (session: string, query: string) => (await ok(session, `/production/calls?view=all&limit=200${query}`)).calls as Json[]
    const all = await calls('office.all', '')
    for (const row of all.slice(0, 3)) {
      expect((await calls('office.all', `&q=${encodeURIComponent(row.station.code)}`)).map((entry) => entry.id), row.station.code).toContain(row.id)
      expect((await calls('office.all', `&${f(`station:${row.station.id};type:${row.type.code}`)}`)).map((entry) => entry.id)).toContain(row.id)
      expect(await calls('office.all', `&${f(`station:${newId()}`)}`)).toEqual([])
    }
    // The tiles count under the search too: a tile's number is what its press shows.
    for (const code of new Set(all.slice(0, 5).map((row) => row.station.code as string))) {
      const q = `q=${encodeURIComponent(code)}`
      const { tiles } = await ok('office.all', `/production/calls/counts?${q}`)
      expect(tiles.OPEN, code).toBe(((await ok('office.all', `/production/calls?view=open&tile=OPEN&limit=200&${q}`)).calls as Json[]).length)
      expect(tiles.ANSWERED_TODAY, code).toBe((await calls('office.all', `&tile=ANSWERED_TODAY&${q}`)).length)
    }
    expect(await calls('office.p2', `&${f(`customer:${w.a.partyId}`)}`)).toEqual([])
    const mine = new Set((await calls('office.p2', '')).map((row) => row.station.id))
    expect((await choices('office.p2', 'production.calls', 'station')).filter((row) => !mine.has(row.value))).toEqual([])
  })

  it('Scrap & rework: the kind, the reason, a tile and the search are asked of every source before the cut, and the tiles count the same rows', async () => {
    const rows = async (session: string, query: string, limit = 500) => (await ok(session, `/production/scrap?limit=${limit}${query}`)).rows as Json[]
    const all = await rows('office.all', '')
    for (const kind of ['SCRAP', 'REWORK']) expect((await rows('office.all', `&${f(`kind:${kind}`)}`)).map((row) => row.id), kind).toEqual(all.filter((row) => row.kind === kind).map((row) => row.id))
    expect(await rows('office.all', `&${f('kind:SECOND')}`)).toEqual([])
    for (const code of new Set(all.map((row) => row.reasonCode as string))) {
      const of = all.filter((row) => row.reasonCode === code).map((row) => row.id)
      expect((await rows('office.all', `&${f(`reason:${code}`)}`)).map((row) => row.id), code).toEqual(of)
      // The oldest of them is found although the list is cut at one row.
      expect((await rows('office.all', `&${f(`reason:${code}`)}`, 1)).map((row) => row.id), code).toEqual(of.slice(0, 1))
    }
    for (const row of all.slice(0, 5)) expect((await rows('office.all', `&q=${encodeURIComponent(row.workOrder.number)}`)).map((entry) => entry.id), row.workOrder.number).toContain(row.id)
    const open = await rows('office.all', '&view=rework')
    expect(open.every((row) => row.kind === 'REWORK' && ['OPEN', 'IN_PROGRESS'].includes(row.status))).toBe(true)
    expect((await ok('office.all', '/production/scrap')).tiles.reworkOpen).toBe(open.length)
    // The tiles count under the search too: a tile's number is what its press shows.
    for (const number of new Set(all.slice(0, 5).map((row) => row.workOrder.number as string))) {
      const q = `&q=${encodeURIComponent(number)}`
      const { tiles } = await ok('office.all', `/production/scrap?limit=500${q}`)
      expect(tiles.reworkOpen, number).toBe((await rows('office.all', `&view=rework${q}`)).length)
      expect(tiles.scrapToday, number).toBe((await rows('office.all', `&view=today${q}`)).reduce((sum, row) => sum + row.pieces, 0))
    }
    expect(Object.values((await ok('office.all', '/production/scrap?q=NO-SUCH-THING')).tiles).every((count) => count === 0)).toBe(true)
    expect((await ok('office.all', '/production/downgrades?q=NO-SUCH-THING')).garments).toEqual({ today: 0, period: 0 })
    const seconds = (await ok('office.all', '/production/downgrades')).downgrades as Json[]
    expect((await ok('office.all', `/production/downgrades?${f('kind:SECOND')}`)).downgrades).toEqual(seconds)
    expect((await ok('office.all', `/production/downgrades?${f('kind:SCRAP')}`)).downgrades).toEqual([])
    // The wall: A's customer, its work order's number or its reasons say nothing to B's person.
    expect(await rows('office.p2', `&${f(`customer:${w.a.partyId}`)}`)).toEqual([])
    const ofB = new Set((await rows('office.p2', '')).map((row) => row.reasonCode))
    expect((await choices('office.p2', 'production.scrap', 'reason')).filter((row) => !ofB.has(row.value))).toEqual([])
  })

  it('Work instructions: one state each, the tiles count the whole list under the search, and A’s private label is never a choice of B’s person', async () => {
    const answer = (session: string, query = '') => ok(session, `/production/instructions${query}`)
    const all = (await answer('office.all')).instructions as Json[]
    const state = (row: Json) => (row.status === 'ARCHIVED' ? 'ARCHIVED' : row.draft ? 'DRAFT' : row.current ? 'IN_FORCE' : 'NONE')
    for (const value of ['IN_FORCE', 'DRAFT', 'NONE', 'ARCHIVED']) expect(((await answer('office.all', `?${f(`status:${value}`)}`)).instructions as Json[]).map((row) => row.id), value).toEqual(all.filter((row) => state(row) === value).map((row) => row.id))
    const active = all.filter((row) => row.status === 'ACTIVE')
    const missing = active.filter((row) => (row.current?.missingLanguages.length ?? 0) > 0).map((row) => row.id)
    expect(((await answer('office.all', '?view=missing')).instructions as Json[]).map((row) => row.id)).toEqual(missing)
    // The tiles say the same whatever the rows show (the archived ones counted nothing while the active ones were read).
    const counts = { active: active.length, archived: all.length - active.length, drafts: active.filter((row) => row.draft).length, missing: missing.length, unpublished: active.filter((row) => !row.current).length }
    for (const query of ['', '?status=ACTIVE', '?view=missing', `?${f('status:ARCHIVED')}`]) expect((await answer('office.all', query)).counts, query).toEqual(counts)
    // Under the search a tile's number is what its press shows.
    expect((await answer('office.all', '?q=no-such-words')).counts).toEqual({ active: 0, archived: 0, drafts: 0, missing: 0, unpublished: 0 })
    expect((await answer('office.all', `?q=${encodeURIComponent(active[0]!.number)}`)).counts).toMatchObject({ active: ((await answer('office.all', `?status=ACTIVE&q=${encodeURIComponent(active[0]!.number)}`)).instructions as Json[]).length })
    const label = all.find((row) => row.id === instructions.instructionIds.revision)!
    expect(((await answer('office.all', `?${f(`product:${label.style.id}`)}`)).instructions as Json[]).map((row) => row.id)).toContain(label.id)
    expect((await answer('office.p2', `?${f(`product:${label.style.id}`)}`)).instructions).toEqual([])
    expect((await choices('office.p2', 'production.instructions', 'product')).map((row) => row.value)).not.toContain(label.style.id)
  })
  // N33 (more lists)
})

describe('what B’s person was answered (T00 scan)', () => {
  it('no answer B’s person got names A: not its names, code, orders, references, work orders or ids', () => {
    expect(seenByB.length).toBeGreaterThan(15)
    const found = seenByB.flatMap((entry) => findMarkers(entry.body, aMarkers).map((marker) => `${entry.url} → ${marker}`))
    expect(found).toEqual([])
  })
})
