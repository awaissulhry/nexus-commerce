import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase, seedDay } from '@nexus/factory-db/testing' // B-W2b-F53: + the seeds' calendar
import { newId } from '@nexus/factory-domain/core/ids'
import { EVERY_PARTY_WORDS, type Grant, type Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { addDays } from '@nexus/factory-domain/planning/buy'
import { needWeekOf } from '@nexus/factory-domain/purchasing/requests/requests' // B-W2b-F53
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedPlanning } from '../../../../../../packages/factory-db/seed/planning'
import { seed as seedSourcing } from '../../../../../../packages/factory-db/seed/sourcing'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'

/**
 * Requests to buy (B-W2a-10; SCM-034, SCM-036) on the local stack, with the app's real routes: a throwaway PostgreSQL 17
 * database from the migrations (the runtime login: row-level security, the grants and the triggers are real), the
 * factory-db seeds up to planning and sourcing: the supply seed's run 1 of plant A1 (black leather and the protectors
 * ORDERED on PO1, the lining set aside, the red leather OPEN and made a firm planned order of 4 hides from P2 by 16 Nov),
 * A1's reorder point for the protectors (24, a lot of 48, 7 days) and min/max for the grey lining (50 to 300 m), PO2's
 * draft of 10 protectors, P2's approved source for the black leather. Sessions from the test authenticator. Every name,
 * number and price is made up. Run with `node scripts/factory/run-pg-tests.mjs purchasing/requests`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const ns = { a: 'requests-a', b: 'requests-b' } as const
const idOf = (key: string) => seedUuid(ns.a, key)
const A = {
  tenant: idOf('tenant'),
  companyA: idOf('company:A'),
  companyB: idOf('company:B'),
  siteA1: idOf('site:A1'),
  brand: idOf('party:P1'),
  supplier: idOf('party:P2'),
  protector: idOf('product:item:protector'),
  leather: idOf('product:item:leather'),
  leatherRED: idOf('product:item-colour:leather:RED'),
  redLine: idOf('supply:run:1:2'),
  protectorRule: idOf('planning:item:A1:protector'),
  po2: `00000000${idOf('supply:PO2').slice(8)}`,
}

const BUY: Permission[] = ['purchasing.view', 'purchasing.manage', 'money.cost']
const grant = (permissions: Permission[], companies: Grant['companies'] = 'all', parties: Grant['parties'] = 'all'): Grant => ({ permissions, companies, sites: 'all', parties })
/** One actor per office session name, so a repeated Idempotency-Key is the same caller's. */
const ACTORS = new Map<string, string>()
const office = (tenantId: string, grants: Grant[], name = 'buyer'): SessionContext => ({ audience: 'office', tenantId, actorId: ACTORS.get(name) ?? (ACTORS.set(name, newId()), ACTORS.get(name)!), grants })
const SESSIONS: Record<string, () => SessionContext> = {
  buyer: () => office(A.tenant, [grant(BUY)]),
  buyer2: () => office(A.tenant, [grant(BUY)], 'buyer2'),
  planner: () => office(A.tenant, [grant(['purchasing.view', 'planning.view'])]),
  companyB: () => office(A.tenant, [grant(BUY, [A.companyB])]),
  brandOnly: () => office(A.tenant, [grant(BUY, 'all', [A.brand])]),
  /** gh-c WS-PU-1: kept to the supplier P2 (its orders and its rows), never every customer. */
  supplierOnly: () => office(A.tenant, [grant(BUY, 'all', [A.supplier])], 'supplierOnly'),
  otherTenant: () => office(seedUuid(ns.b, 'tenant'), [grant(BUY)]),
  floor: () => ({ audience: 'floor', tenantId: A.tenant, actorId: newId(), siteId: A.siteA1, deviceId: newId(), grants: [grant(['floor.work', ...BUY], [A.companyA])] }),
  partner: () => ({ audience: 'partner', tenantId: A.tenant, actorId: newId(), partyId: A.supplier, grants: [grant(['purchasing.view'], 'all', [A.supplier])] }),
}

type Json = Record<string, any>
type Method = 'GET' | 'POST'
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const run = randomBytes(4).toString('hex')
let keys = 0
const key = () => `requests-test-${run}-${++keys}`
const call = (session: string, method: Method, url: string, payload?: unknown, idempotencyKey = method === 'GET' ? undefined : key()) =>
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
const queue = async (session = 'buyer', query = '') => (await ok(session, 'GET', `/purchasing/requests${query}`)).requests as Json[]
const today = () => businessDate(new Date())

beforeAll(async () => {
  db = await migratedDatabase('requests')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  for (const namespace of [ns.a, ns.b]) await seedCore({ db: database, namespace })
  await seedPlanning({ db: database, namespace: ns.a }) // production, inventory, supply and sales come with it
  await seedSourcing({ db: database, namespace: ns.a })
  await seedNumbering({ db: database, namespace: ns.a })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null) },
  )
}, 240_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

let red: Json
let protector: Json

describe('the queue (SCM-034)', () => {
  it("lists the plan's open line: the firm planned order as fixed (4 hides from P2 by 16 Nov), its day to order by, price and netting", async () => {
    const open = await queue()
    expect(open.map((request) => request.id)).toEqual([`plan:${A.redLine}`])
    red = open[0]!
    expect(red).toMatchObject({
      kind: 'PLAN',
      refId: A.redLine,
      status: 'OPEN',
      siteId: A.siteA1,
      site: { code: 'A1' },
      item: { code: 'SEED-LEA-100' },
      colour: { code: 'RED' },
      needDate: seedDay('2026-11-16'),
      // B-W2b-F53: the firm need (16 Nov as written) is the seeds' future: its week and its day to order by move with it (P2's
      // calendar closes only in August 2026, so nothing is skipped).
      needWeek: needWeekOf(seedDay('2026-11-16')),
      // 16 Nov − 2 safety days (A1's leather) − 14 days (the leather's lead time from its default supplier).
      orderBy: { date: addDays(seedDay('2026-11-16'), -16), leadTimeDays: 14, closedDaysSkipped: 0 },
      quantity: '4.0000',
      uom: 'HIDE',
      baseQuantity: '210.0000',
      estimatedHides: 4,
      quantityFrom: 'FIRM',
      supplier: { id: A.supplier, code: 'SEED-S1' },
      supplierFrom: 'FIRM',
      // P2's source holds for the black leather only: the red one has none (any supplier).
      sourceId: null,
      approvedSuppliers: 0,
      supplierArticleCode: 'SEED-ART-100',
      supplierColourCode: 'S-002',
      currency: 'EUR',
      // The material's standard purchase price, 4.20 a ft² × 52.5.
      unitPrice: '220.500000',
      expectedAmount: 88_200,
      hold: null,
      plan: { runStatus: 'DONE', firm: true, why: 'Need 202.16 − usable 0 − on order 0 = short 202.16 ft²', orders: [{ number: 'SEED-SO-0001' }], purchaseOrder: null },
      reorder: null,
    })
    // Every status: the two ORDERED lines of run 1 (on PO1); the lining set aside has nothing to buy.
    const all = await queue('buyer', '?status=ALL')
    expect(all.map((request) => [request.item.code, request.colour?.code ?? null, request.status])).toEqual(
      expect.arrayContaining([
        ['SEED-LEA-100', 'BLK', 'CONVERTED'],
        ['SEED-PRO-300', null, 'CONVERTED'],
        ['SEED-LEA-100', 'RED', 'OPEN'],
      ]),
    )
    expect(all.find((request) => request.colour?.code === 'BLK')).toMatchObject({ hold: { code: 'NOT_OPEN' }, plan: { purchaseOrder: { number: 'SEED-PO-0001' } }, warnings: [] })
  })

  it('a reorder point that asks for an order: the protectors once the draft PO2 is cancelled (position 24 = the reorder point)', async () => {
    const detail = await ok('buyer', 'GET', `/purchasing/requests/reorder/${A.protectorRule}`)
    expect(detail.request).toMatchObject({ kind: 'REORDER', hold: { code: 'NOT_NEEDED' }, reorder: { position: '34.0000', onOrder: '34.0000', level: '24.0000', triggered: false } })
    expect(detail.onOrder.map((line: Json) => line.number).sort()).toEqual(['SEED-PO-0001', 'SEED-PO-0002'])

    const po2 = (await ok('buyer', 'GET', `/purchasing/orders/${A.po2}`)).order
    await ok('buyer', 'POST', `/purchasing/orders/${A.po2}/cancel`, { version: po2.version, reason: 'The brand ships its protectors itself' })
    const open = await queue()
    protector = open.find((request) => request.kind === 'REORDER')!
    expect(protector).toMatchObject({
      id: `reorder:${A.protectorRule}`,
      status: 'OPEN',
      item: { code: 'SEED-PRO-300' },
      // Ordered today, needed when the goods can come: A1's 7 days.
      orderBy: { date: today(), leadTimeDays: 7, passed: false },
      needDate: addDays(today(), 7),
      quantity: '48.0000',
      uom: 'PCS',
      quantityFrom: 'ITEM',
      rounding: [{ rule: 'LOT_SIZE', quantity: '48.0000' }],
      supplier: { id: A.supplier },
      supplierFrom: 'DEFAULT',
      supplierArticleCode: 'SEED-ART-300',
      unitPrice: '6.500000',
      expectedAmount: 31_200,
      hold: null,
      reorder: { method: 'REORDER_POINT', position: '24.0000', usable: '0.0000', onOrder: '24.0000', reserved: '0.0000', level: '24.0000', triggered: true, quantity: '48.0000' },
    })
    expect(protector.reorder.why).toBe('Stock 24 pcs (usable 0 + on order 24 − reserved 0) is at or below the reorder point 24: order 48 pcs.')
    expect((await ok('buyer', 'GET', '/purchasing/requests/counts')).open).toBe(2)
    expect((await queue('buyer', '?kind=REORDER')).map((request) => request.id)).toEqual([protector.id])
    expect((await queue('buyer', '?q=so-0001')).map((request) => request.id)).toEqual([red.id])
  })

  it('what no order counts is said beside the queue, by name, and once what an earlier plan still asked of it', async () => {
    const said = (session = 'buyer') => ok(session, 'GET', '/purchasing/requests/not-counted')
    expect(await said()).toEqual({ things: [], stopped: [] })
    const [part] = await admin<{ id: string; name: string; kind: string; certified: boolean }>(`SELECT id, name, kind::text AS kind, "isPpeComponent" AS certified FROM "Item" WHERE "tenantId" = $1 AND code = 'SEED-PRO-300'`, [A.tenant])
    const change = async (kind: string, certified: boolean) => {
      await admin('SET session_replication_role = replica')
      await admin(`UPDATE "Item" SET kind = $2::"ItemKind", "isPpeComponent" = $3 WHERE id = $1`, [part!.id, kind, certified])
      if (!certified) await admin(`UPDATE "ItemPlanning" SET method = 'ORDERS', "safetyStock" = NULL WHERE "itemId" = $1`, [part!.id])
      await admin('SET session_replication_role = DEFAULT')
    }
    const rules = await admin<{ id: string; method: string; safety: string | null }>(`SELECT id, method::text AS method, "safetyStock"::text AS safety FROM "ItemPlanning" WHERE "itemId" = $1`, [part!.id])
    // An earlier plan of yesterday asked for 12 of it; the newest one does not.
    const [newest] = await admin<{ id: string }>(`SELECT id FROM "PlanningRun" WHERE "siteId" = $1 AND status = 'DONE'`, [A.siteA1])
    const earlier = newId()
    await admin('SET session_replication_role = replica')
    await admin(`INSERT INTO "PlanningRun" SELECT (jsonb_populate_record(NULL::"PlanningRun", to_jsonb(r) || jsonb_build_object('id', $2::text, 'status', 'SUPERSEDED', 'finishedAt', now() - interval '1 day'))).* FROM "PlanningRun" r WHERE r.id = $1`, [newest!.id, earlier])
    await admin(
      `INSERT INTO "MaterialRequirement" SELECT (jsonb_populate_record(NULL::"MaterialRequirement", to_jsonb(m) || jsonb_build_object('id', $2::text, 'runId', $3::text, 'itemId', $4::text, 'itemColourId', NULL, 'action', 'BUY', 'decision', 'OPEN', 'suggestedQuantity', 12, 'suggestedUom', 'PCS'))).* FROM "MaterialRequirement" m WHERE m."runId" = $1 LIMIT 1`,
      [newest!.id, newId(), earlier, part!.id],
    )
    await admin('SET session_replication_role = DEFAULT')
    try {
      await change('THREAD', false)
      expect(await said()).toEqual({ things: [{ id: part!.id, name: part!.name }], stopped: [{ id: part!.id, name: part!.name, quantity: '12.0000', uom: 'PCS' }] })
      // Hundreds of zips by the piece stand before it by name: they are counted, so they are not read, and the thread is still said.
      await admin('SET session_replication_role = replica')
      await admin(`INSERT INTO "Item" SELECT (jsonb_populate_record(NULL::"Item", to_jsonb(i) || jsonb_build_object('id', gen_random_uuid(), 'code', 'T-ZIP-' || n, 'name', 'A zip ' || n, 'kind', 'TRIM'))).* FROM "Item" i, generate_series(1, 501) n WHERE i.id = $1`, [part!.id])
      await admin(`INSERT INTO "BomLine" SELECT (jsonb_populate_record(NULL::"BomLine", to_jsonb(b) || jsonb_build_object('id', gen_random_uuid(), 'itemId', z.id, 'seq', 1000 + z.n))).* FROM (SELECT b.* FROM "BomLine" b JOIN "StyleRevision" r ON r.id = b."revisionId" WHERE b."itemId" = $1 AND r.status = 'RELEASED' LIMIT 1) b, (SELECT id, substr(code, 7)::int AS n FROM "Item" WHERE code LIKE 'T-ZIP-%') z`, [part!.id])
      await admin('SET session_replication_role = DEFAULT')
      expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "BomLine" b JOIN "Item" i ON i.id = b."itemId" WHERE i.code LIKE 'T-ZIP-%'`))[0]!.n).toBe(501)
      expect((await said()).things).toEqual([{ id: part!.id, name: part!.name }])
      // Who does not reach every customer reads nothing of it.
      expect(await said('supplierOnly')).toEqual({ things: [], stopped: [] })
      expect(await said('companyB')).toEqual({ things: [], stopped: [] })
      // A week later the plan of then is history.
      await admin('SET session_replication_role = replica')
      await admin(`UPDATE "PlanningRun" SET "finishedAt" = now() - interval '8 days' WHERE id = $1`, [earlier])
      await admin('SET session_replication_role = DEFAULT')
      expect((await said()).stopped).toEqual([])
    } finally {
      await change(part!.kind, part!.certified)
      await admin('SET session_replication_role = replica')
      for (const rule of rules) await admin(`UPDATE "ItemPlanning" SET method = $2::"ItemPlanningMethod", "safetyStock" = $3::numeric WHERE id = $1`, [rule.id, rule.method, rule.safety])
      await admin(`DELETE FROM "MaterialRequirement" WHERE "runId" = $1`, [earlier])
      await admin(`DELETE FROM "BomLine" WHERE "itemId" IN (SELECT id FROM "Item" WHERE code LIKE 'T-ZIP-%')`)
      await admin(`DELETE FROM "Item" WHERE code LIKE 'T-ZIP-%'`)
      await admin(`DELETE FROM "PlanningRun" WHERE id = $1`, [earlier])
      await admin('SET session_replication_role = DEFAULT')
    }
  })

  it('N33: the filter bar — the queue and its tiles under it, a group over the whole queue, its choices from the rows the person sees', async () => {
    const ids = async (query: string) => (await queue('buyer', query)).map((request) => request.id)
    expect(await ids('?f=source:REORDER')).toEqual([protector.id])
    expect((await ids(`?f=supplier:${A.supplier}`)).sort()).toEqual([red.id, protector.id].sort())
    expect(await ids(`?f=${encodeURIComponent(`source:PLAN;material:${protector.item.id}`)}`)).toEqual([])
    expect((await ok('buyer', 'GET', '/purchasing/requests/counts?f=source:PLAN')).open).toBe(1)
    expect((await ok('buyer', 'GET', '/purchasing/requests/counts?q=so-0001')).open).toBe(1)
    expect((await ok('buyer', 'GET', '/purchasing/requests?group=supplier&limit=1')).groups).toEqual({ [A.supplier]: 2 })
    expect((await call('buyer', 'GET', '/purchasing/requests?f=nothing:1')).statusCode).toBe(400)
    const suppliers = async (session: string) => ((await ok(session, 'GET', '/list-filters/purchasing.requests/supplier')).choices as Json[]).map((choice) => choice.value)
    expect(await suppliers('buyer')).toContain(A.supplier)
    expect(await suppliers('brandOnly')).toEqual([])
    expect(await suppliers('companyB')).toEqual([])
  })

  it('the planner sees the queue without prices; another company, tenant or a role kept to other suppliers does not; the floor and partners have no route', async () => {
    const planned = await queue('planner')
    expect(planned.map((request) => request.id).sort()).toEqual([red.id, protector.id].sort())
    for (const request of planned) {
      expect(request).not.toHaveProperty('unitPrice')
      expect(request).not.toHaveProperty('expectedAmount')
    }
    expect(await queue('companyB')).toEqual([])
    expect(await queue('brandOnly')).toEqual([])
    expect((await call('otherTenant', 'GET', `/purchasing/requests/plan/${A.redLine}`)).statusCode).toBe(404)
    expect((await call('companyB', 'GET', `/purchasing/requests/plan/${A.redLine}`)).statusCode).toBe(404)
    for (const session of ['floor', 'partner']) {
      expect((await call(session, 'GET', '/purchasing/requests')).statusCode, session).toBe(403)
      expect((await call(session, 'POST', '/purchasing/requests/convert', { requests: [{ kind: 'PLAN', id: A.redLine, version: red.version }] })).statusCode, session).toBe(403)
    }
  })
})

// gh-c wall sweep (lead 43, 12-07; WS-PU-1, WS-PU-10): the plan's line names every customer's orders (plan.orders, plan.workOrders).
// A role kept to the supplier P2 listed it (its supplier is P2) and could draft it. Now a line of the plan is read and bought only
// with every party — 403 in the every-party words, which name no one — while the rest of the queue (a reorder row of P2) stays.
describe('gh-c WS-PU-1 / WS-PU-10: the plan mixes customers — a role kept to some parties neither reads nor buys its lines', () => {
  it('the queue keeps the reorder row but no plan line; the plan line, its preview, its conversion and its draft answer 403 in the every-party words', async () => {
    const kept = await queue('supplierOnly', '?status=ALL')
    expect(kept.filter((request) => request.kind === 'PLAN')).toEqual([])
    expect(kept.some((request) => request.kind === 'REORDER')).toBe(true)
    expect(JSON.stringify(kept)).not.toContain('SEED-SO-')
    const refusedInWords = async (method: Method, url: string, payload?: unknown) => {
      const response = await call('supplierOnly', method, url, payload)
      expect(response.statusCode, response.body).toBe(403)
      expect(response.json().error.message).toBe(EVERY_PARTY_WORDS.en)
    }
    await refusedInWords('GET', `/purchasing/requests/plan/${A.redLine}`)
    const asked = { requests: [{ kind: 'PLAN', id: A.redLine, version: red.version }] }
    await refusedInWords('POST', '/purchasing/requests/preview', asked)
    await refusedInWords('POST', '/purchasing/requests/convert', asked)
    await refusedInWords('POST', '/purchasing/from-plan', { lines: [{ id: A.redLine, version: red.version }] })
    expect(await admin(`SELECT decision::text AS decision, "purchaseOrderLineId" FROM "MaterialRequirement" WHERE id = $1`, [A.redLine])).toEqual([{ decision: 'OPEN', purchaseOrderLineId: null }])
    // The every-party buyer reads it as before.
    expect((await ok('buyer', 'GET', `/purchasing/requests/plan/${A.redLine}`)).request).toMatchObject({ kind: 'PLAN', refId: A.redLine })
  })
})

describe('Draft POs for n (SCM-036)', () => {
  const both = () => [
    { kind: 'PLAN', id: A.redLine, version: red.version },
    { kind: 'REORDER', id: A.protectorRule, version: protector.version },
  ]

  it('previews one card for P2 at A1: a new draft (none is open), both lines with their prices; nothing is written', async () => {
    const orders = (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "PurchaseOrder"`))[0]!.n
    const preview = await ok('buyer', 'POST', '/purchasing/requests/preview', { requests: both() })
    expect(preview.held).toEqual([])
    expect(preview.cards).toEqual([
      expect.objectContaining({
        siteId: A.siteA1,
        supplier: expect.objectContaining({ id: A.supplier }),
        currency: 'EUR',
        into: 'NEW',
        draft: null,
        openDraft: null,
        mayDraft: true,
        expectedAmount: 88_200 + 31_200,
        lines: [expect.objectContaining({ requestId: red.id, quantity: '4.0000', uom: 'HIDE', unitPrice: '220.500000' }), expect.objectContaining({ requestId: protector.id, quantity: '48.0000', uom: 'PCS' })],
      }),
    ])
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "PurchaseOrder"`))[0]!.n).toBe(orders)
    const planner = await ok('planner', 'POST', '/purchasing/requests/preview', { requests: both() })
    expect(planner.cards[0]).toMatchObject({ mayDraft: false })
    expect(planner.cards[0]).not.toHaveProperty('expectedAmount')
  })

  it('drafts both into ONE new purchase order in one command: the plan line ORDERED, the reorder row gone from the queue; a repeat answers the same', async () => {
    // The seed's run decided its lines on a fixed day: "drafted today" counts them only on that day.
    const before = (await ok('buyer', 'GET', '/purchasing/requests/counts')).convertedToday as number
    const idempotencyKey = key()
    const converted = await ok('buyer', 'POST', '/purchasing/requests/convert', { requests: both() }, idempotencyKey)
    expect(converted.orders).toHaveLength(1)
    const [order] = converted.orders
    expect(order).toMatchObject({ created: true, siteId: A.siteA1, supplierId: A.supplier, lineCount: 2 })
    expect(converted.lines.map((line: Json) => line.requestId)).toEqual([red.id, protector.id])
    expect(await ok('buyer', 'POST', '/purchasing/requests/convert', { requests: both() }, idempotencyKey)).toEqual(converted)

    const detail = (await ok('buyer', 'GET', `/purchasing/orders/${order.id}`)).order
    expect(detail).toMatchObject({ status: 'DRAFT', partyId: A.supplier, netAmount: 88_200 + 31_200 })
    expect(detail.lines.map((line: Json) => [line.quantity, line.uom, line.unitPrice, line.needDate])).toEqual([
      ['4.0000', 'HIDE', '220.500000', seedDay('2026-11-16')],
      ['48.0000', 'PCS', '6.500000', addDays(today(), 7)],
    ])
    expect(detail.lines[0].plan).toEqual([expect.objectContaining({ requirementId: A.redLine, decision: 'ORDERED' })])

    expect(await queue()).toEqual([])
    const now = await ok('buyer', 'GET', `/purchasing/requests/plan/${A.redLine}`)
    expect(now.request).toMatchObject({ status: 'CONVERTED', plan: { purchaseOrder: { id: order.id, status: 'DRAFT' } } })
    expect((await ok('buyer', 'GET', `/purchasing/requests/reorder/${A.protectorRule}`)).request.reorder).toMatchObject({ position: '72.0000', triggered: false })
    expect((await ok('buyer', 'GET', '/purchasing/requests/counts')).convertedToday).toBe(before + 1)

    const events = (await admin<{ type: string }>(`SELECT type FROM "OutboxEvent" WHERE subject = $1 ORDER BY "occurredAt", id`, [order.id])).map((row) => row.type)
    expect(events).toEqual(['purchase_order.created', 'purchase_order.lines_changed', 'purchase_requests.converted'])
    const audit = await admin<{ action: string; after: Json }>(`SELECT action, after FROM "AuditLog" WHERE action = 'purchasing.convertRequests' AND "recordType" = 'PurchaseOrderLine' ORDER BY at, id`)
    expect(audit.map((row) => [row.after.kind, row.after.requestId])).toEqual([
      ['PLAN', red.id],
      ['REORDER', protector.id],
    ])
  })

  it('refuses in words: the same requests again, a stale version, a party that is not a supplier, a caller without purchasing.manage', async () => {
    const latest = (await ok('buyer', 'GET', `/purchasing/requests/plan/${A.redLine}`)).request
    expect((await refused('buyer', 'POST', '/purchasing/requests/convert', { requests: [{ kind: 'PLAN', id: A.redLine, version: latest.version }] }, 409)).message).toBe('It is on a purchase order already.')
    expect((await refused('buyer', 'POST', '/purchasing/requests/convert', { requests: [{ kind: 'REORDER', id: A.protectorRule, version: protector.version }] }, 409)).message).toBe(
      'The stock is above its reorder level now (the reorder point, or the minimum): nothing to buy.',
    )
    // The reorder point raised: it asks again; an older version is refused.
    await admin(`UPDATE "ItemPlanning" SET "reorderPoint" = 100, version = version + 1 WHERE id = $1`, [A.protectorRule])
    expect((await refused('buyer', 'POST', '/purchasing/requests/convert', { requests: [{ kind: 'REORDER', id: A.protectorRule, version: protector.version }] }, 409)).message).toMatch(/changed since it was read/)
    const brand = await refused('buyer', 'POST', '/purchasing/requests/convert', { requests: [{ kind: 'REORDER', id: A.protectorRule, version: protector.version + 1, supplierId: A.brand }] }, 400)
    expect(brand.issues).toMatchObject([{ path: 'body/requests/0/supplierId', message: 'Seed Racing is not a supplier: pick an approved source.' }])
    expect((await call('planner', 'POST', '/purchasing/requests/convert', { requests: [{ kind: 'REORDER', id: A.protectorRule, version: protector.version + 1 }] })).statusCode).toBe(403)
    expect((await refused('buyer', 'POST', '/purchasing/requests/convert', { requests: [{ kind: 'PLAN', id: A.redLine, version: 1 }, { kind: 'PLAN', id: A.redLine, version: 1 }] }, 400)).message).toBe('A request is listed twice.')
    expect((await refused('buyer', 'POST', '/purchasing/requests/convert', { requests: [{ kind: 'PLAN', id: newId(), version: 1 }] }, 404)).message).toBe('Request not found.')
  })

  it('two buyers converting the same reorder row at once: one drafts, the other finds it covered', async () => {
    const request = { kind: 'REORDER', id: A.protectorRule, version: protector.version + 1 }
    const answers = await Promise.all(['buyer', 'buyer2'].map((session) => call(session, 'POST', '/purchasing/requests/convert', { requests: [request], into: [{ supplierId: A.supplier, purchaseOrderId: null }] })))
    expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 409])
    const lost = answers.find((answer) => answer.statusCode === 409)!.json().error
    expect(lost.message).toBe('The stock is above its reorder level now (the reorder point, or the minimum): nothing to buy.')
    const won = answers.find((answer) => answer.statusCode === 200)!.json()
    expect(won.orders[0]).toMatchObject({ created: true, lineCount: 1 })
  })
})
