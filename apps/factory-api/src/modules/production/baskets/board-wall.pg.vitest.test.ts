import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { plusDays } from '@nexus/factory-domain/calendars/dates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAndon } from '../../../../../../packages/factory-db/seed/andon'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'

/**
 * owb-fl4 (S5 server B) — the walls of the Baskets board, the chains and From the floor, on the local stack with the app's real
 * routes (a throwaway PostgreSQL 17 database from the migrations: the runtime logins, row-level security and every guard are
 * real) and the factory-db seeds up to the line's signals (plant A1, WO-0001 of customer P1 with its bundles, line L1). Written,
 * not run (Owner rule: checks at the end). Every name is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/production/baskets/board-wall`.
 *
 * Walls: a person limited to another customer never sees P1's baskets (nor their order's From the floor, nor its late answer, nor
 * — owr-s5-29 — its Keep inside);
 * the floor board carries no customer name and no price key; a STATION site's floor board names no worker; "+12" writes exactly
 * one REPORT and the same earnings rows a scan writes.
 */

let h: Harness
let app: FastifyInstance

const ns = 'board-wall'
const idOf = (key: string) => seedUuid(ns, key)
const A = {
  tenant: idOf('tenant'),
  companyA: idOf('company:A'),
  siteA1: idOf('site:A1'),
  lineL1: idOf('site:A1:line:L1'),
  teamA: idOf('people:team:A1:L1-A'),
  p1: idOf('party:P1'),
  p2: idOf('party:P2'),
  operator: idOf('worker:A1:operator'),
  lead: idOf('worker:A1:lead'),
  wo1: idOf('production:work-order:WO-0001'),
  bundle1: idOf('production:bundle:WO-0001:1'),
  bundle2: idOf('production:bundle:WO-0001:2'),
  phone: newId(),
}

const office = (permissions: Permission[], parties: Grant['parties'] = 'all'): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [{ permissions, companies: 'all', sites: 'all', parties }] })
const floorAt = (deviceId: string, actorId: string, permissions: Permission[]): SessionContext => ({
  audience: 'floor',
  tenantId: A.tenant,
  actorId,
  siteId: A.siteA1,
  deviceId,
  grants: [{ permissions, companies: [A.companyA], sites: [A.siteA1], parties: 'all' }],
})
const SESSIONS: Record<string, SessionContext> = {
  everyCustomer: office(['workorders.view', 'orders.manage']),
  onlyP1: office(['workorders.view', 'orders.manage'], [A.p1]),
  // owr-s5-29 step 5: + the rights of Keep inside (files.upload, files.manage), so its brand wall is the order's, not the route's.
  onlyP2: office(['workorders.view', 'orders.manage', 'files.upload', 'files.manage'], [A.p2]),
  lead: floorAt(A.phone, A.lead, ['floor.work', 'floor.lead', 'production.scan']),
  worker: floorAt(A.phone, A.operator, ['floor.work', 'production.scan']),
  // Reads every page that says late: the board, Teams, Production › Overview and Today.
  office: office(['workorders.view', 'orders.view', 'orders.manage', 'home.view']),
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const run = randomBytes(4).toString('hex')
let keys = 0
const freshKey = () => `wall-${run}-${++keys}`
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': freshKey() }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
/** Every key of a JSON value with its path ("columns.baskets.progress.total"; array places left out). */
const pathsOf = (value: unknown, at = ''): string[] =>
  Array.isArray(value) ? value.flatMap((item) => pathsOf(item, at)) : value && typeof value === 'object' ? Object.entries(value).flatMap(([key, item]) => [`${at}${key}`, ...pathsOf(item, `${at}${key}.`)]) : []
/** The one key the contract marks notMoney although its name looks like money (owb-fl10): a card's step count "k of n". */
const STEP_COUNT = /(^|\.)progress\.total$/
const cardsOf = (board: Json): Json[] => [...board.columns.flatMap((column: Json) => column.baskets), ...board.readyToShip, ...board.elsewhere]
const PRICE_KEYS = /price|amount|cost|money|currency|total$/i
/** A test's own clean-up, triggers off (the andon and append-only guards refuse a DELETE; this file's throwaway database is the test's). */
async function tidy(sql: string, params: unknown[]): Promise<void> {
  await admin('BEGIN')
  try {
    await admin("SET LOCAL session_replication_role = 'replica'")
    await admin(sql, params)
    await admin('COMMIT')
  } catch (error) {
    await admin('ROLLBACK')
    throw error
  }
}

beforeAll(async () => {
  h = await startHarness('board_wall')
  await seedCore({ db: h.database, namespace: ns })
  await seedReasons({ db: h.database, namespace: ns })
  await seedAndon({ db: h.database, namespace: ns })
  await seedNumbering({ db: h.database, namespace: ns })
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) =>
    applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }),
  )
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'STATION', 'Leader tablet', 'TABLET', 'ACTIVE', now())`, [A.phone, A.tenant, A.companyA, A.siteA1])
  // WO-0001 runs on line L1 (its chain).
  await admin('UPDATE "WorkOrder" SET "lineId" = $2 WHERE id = $1', [A.wo1, A.lineL1])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('N33: the filter bar of the office board', () => {
  const board = (who: string, f: string) => ok(who, 'GET', `/production/baskets/board?f=${encodeURIComponent(f)}`)
  const idsOf = (answer: Json) => cardsOf(answer).map((card) => card.bundleId as string).sort()

  it('keeps exactly the cards that say it: a customer, a state, a mark; and 400 for a field the board does not know', async () => {
    const all = cardsOf(await ok('everyCustomer', 'GET', '/production/baskets/board'))
    const customerOf = new Map((await admin<{ id: string; party: string }>(`SELECT b.id, o."partyId" AS party FROM "Bundle" b JOIN "WorkOrderSize" s ON s.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = s."salesOrderLineId" JOIN "SalesOrder" o ON o.id = l."orderId"`)).map((row) => [row.id, row.party]))
    expect(idsOf(await board('everyCustomer', `customer:${A.p1}`))).toEqual(all.filter((card) => customerOf.get(card.bundleId) === A.p1).map((card) => card.bundleId).sort())
    expect(idsOf(await board('everyCustomer', 'state:READY')).length).toBeLessThanOrEqual(all.length)
    expect(idsOf(await board('everyCustomer', 'mark:PROBLEM'))).toEqual(all.filter((card) => card.problem).map((card) => card.bundleId).sort())
    expect((await call('everyCustomer', 'GET', '/production/baskets/board?f=worker:X')).statusCode).toBe(400)
  })

  it('BRAND WALL: a person limited to P2 that asks for P1 finds nothing; the floor’s board takes no filter (403)', async () => {
    expect(idsOf(await board('onlyP2', `customer:${A.p1}`))).toEqual([])
    expect((await call('lead', 'GET', '/production/baskets/board?f=mark:LATE')).statusCode).toBe(403)
  })
})

describe('the brand wall on the office board (workorders.view)', () => {
  it('a person limited to P1 sees P1’s baskets with the customer’s name; one limited to P2 sees none of them', async () => {
    const p1 = await ok('onlyP1', 'GET', '/production/baskets/board')
    const ours = cardsOf(p1).filter((card) => card.bundleId === A.bundle1)
    expect(ours).toHaveLength(1)
    expect(ours[0]!.customer.name).toEqual(expect.any(String))
    const p2 = await ok('onlyP2', 'GET', '/production/baskets/board')
    expect(cardsOf(p2).map((card) => card.bundleId)).not.toContain(A.bundle1)
    expect(cardsOf(p2).map((card) => card.bundleId)).not.toContain(A.bundle2)
  })

  it('From the floor and the late answer of P1’s order are not found for a person limited to P2', async () => {
    const order = (await admin<{ orderId: string }>('SELECT l."orderId" FROM "WorkOrderSize" s JOIN "SalesOrderLine" l ON l.id = s."salesOrderLineId" WHERE s."workOrderId" = $1 LIMIT 1', [A.wo1]))[0]
    if (order) {
      expect((await call('onlyP2', 'GET', `/production/baskets/from-the-floor?salesOrderId=${order.orderId}`)).statusCode).toBe(404)
      // owr-s5-29 step 5 (pin moved to the new truth): the read is the design's card — `started`, the customer's photos, no `changes`.
      // owr-s5-32 step 4 (pin moved to the new truth): + `mayDecide` (this reader may Share / Keep inside on THIS order).
      const read = await ok('onlyP1', 'GET', `/production/baskets/from-the-floor?salesOrderId=${order.orderId}`)
      expect(Object.keys(read).sort()).toEqual(['customerPhotos', 'late', 'mayDecide', 'photos', 'started'])
      // Keep inside behind the same wall: a person limited to P2 finds no photo of P1's order (404), whatever its id.
      const fileId = (read.photos as Json[])[0]?.fileId ?? newId()
      expect((await call('onlyP2', 'POST', `/production/baskets/from-the-floor/photos/${fileId}/keep`, { salesOrderId: order.orderId })).statusCode).toBe(404)
      // owr-s5-32 step 2: Share with the customer (the named exception) behind the same wall: 404, whatever its id.
      expect((await call('onlyP2', 'POST', `/production/baskets/from-the-floor/photos/${fileId}/share`, { salesOrderId: order.orderId })).statusCode).toBe(404)
    }
    const late = await ok('lead', 'POST', '/production/baskets/late', { bundleIds: [A.bundle1], days: 2, reason: 'MATERIAL', clientEventId: `late-${run}-0001` }, 201)
    const lateId = late.warnings[0].id
    expect((await call('onlyP2', 'POST', `/production/baskets/late/${lateId}/answer`, { state: 'KEPT' })).statusCode).toBe(404)
    expect((await ok('onlyP1', 'POST', `/production/baskets/late/${lateId}/answer`, { state: 'KEPT' })).late.state).toBe('KEPT')
    // The same answer again is none; a second answer is one; the answer is taken back; the wall stays for each.
    expect((await call('onlyP1', 'POST', `/production/baskets/late/${lateId}/answer`, { state: 'KEPT' })).statusCode).toBe(409)
    expect((await ok('onlyP1', 'POST', `/production/baskets/late/${lateId}/answer`, { state: 'CHANGED' })).late.state).toBe('CHANGED')
    expect((await call('onlyP2', 'POST', `/production/baskets/late/${lateId}/answer`, { state: 'OPEN' })).statusCode).toBe(404)
    expect((await ok('onlyP1', 'POST', `/production/baskets/late/${lateId}/answer`, { state: 'OPEN' })).late).toMatchObject({ state: 'OPEN', answeredAt: null })
  })
})

// owb-fl-lm9 (LM look row 28): the office menu's number on Baskets board — what the reader's board shows in its columns.
describe('the office menu’s Baskets board count (workorders.view)', () => {
  it('counts the baskets of the reader’s board columns (Ready to ship left out), behind the same wall; the floor has no menu (403)', async () => {
    for (const who of ['everyCustomer', 'onlyP1', 'onlyP2']) {
      const board = await ok(who, 'GET', '/production/baskets/board')
      const shown = board.columns.reduce((sum: number, column: Json) => sum + column.baskets.length, 0) + board.elsewhere.length
      expect((await ok(who, 'GET', '/production/baskets/board/count')).count, who).toBe(shown)
    }
    expect((await call('lead', 'GET', '/production/baskets/board/count')).statusCode).toBe(403)
  })
})

describe('the floor board (floor.lead)', () => {
  it('a worker has no Board (403); the leader’s whole-floor board carries the customer’s CODE, no name, no price key', async () => {
    expect((await call('worker', 'GET', '/production/baskets/board?scope=floor')).statusCode).toBe(403)
    const board = await ok('lead', 'GET', '/production/baskets/board?scope=floor')
    const cards = cardsOf(board)
    expect(cards.length).toBeGreaterThan(0)
    for (const card of cards) {
      expect(card.customer.name).toBeNull()
      expect(card.customerCode === null || typeof card.customerCode === 'string').toBe(true)
    }
    // No price key anywhere; a card's progress.total is its step count (a whole number, never below what is done).
    expect(pathsOf(board).filter((path) => PRICE_KEYS.test(path.split('.').at(-1)!) && !STEP_COUNT.test(path))).toEqual([])
    for (const card of cards) expect(Number.isInteger(card.progress.total) && card.progress.total >= card.progress.done).toBe(true)
    expect(board.people).toBeNull()
  })

  it('a STATION site’s floor board names no worker', async () => {
    await admin('UPDATE "ProductionSettings" SET "scanSubject" = \'STATION\' WHERE id = $1', [A.siteA1])
    const board = await ok('lead', 'GET', '/production/baskets/board?scope=floor')
    expect(cardsOf(board).every((card) => card.worker === null)).toBe(true)
    await admin('UPDATE "ProductionSettings" SET "scanSubject" = \'WORKER\' WHERE id = $1', [A.siteA1])
  })
})

describe('"+12" on a chain (settle 10)', () => {
  it('writes exactly ONE REPORT of the cell’s next bundle and the same earnings rows a scan writes', async () => {
    const chain = await ok('lead', 'GET', `/production/chains/${A.lineL1}`)
    const step = chain.steps.find((entry: Json) => entry.workOrderId === A.wo1)
    const lot = chain.lots.find((entry: Json) => entry.workOrderId === A.wo1)
    expect(step && lot).toBeTruthy()
    const before = (await admin<{ n: number }>('SELECT count(*)::int AS n FROM "OperationScan" WHERE "workOrderOperationId" = $1 AND kind = \'REPORT\'', [step.operationId]))[0]!.n
    const clientEventId = `chain-${run}-0001`
    const reported = await call('lead', 'POST', '/production/chains/report', { lineId: A.lineL1, operationId: step.operationId, workOrderSizeId: lot.workOrderSizeId, clientEventId })
    if (reported.statusCode === 409) {
      // Nothing left at that step for that size: the words say so.
      expect(reported.json().error.issues?.[0]?.path).toBe('refusal/NOTHING_LEFT')
      return
    }
    expect(reported.statusCode, reported.body).toBe(201)
    const answer = reported.json()
    const after = (await admin<{ n: number }>('SELECT count(*)::int AS n FROM "OperationScan" WHERE "workOrderOperationId" = $1 AND kind = \'REPORT\'', [step.operationId]))[0]!.n
    expect(after).toBe(before + 1)
    const scan = (await admin('SELECT "bundleId", "goodQuantity", kind::text AS kind FROM "OperationScan" WHERE id = $1', [answer.scan.id]))[0]!
    expect(scan).toMatchObject({ bundleId: answer.bundle.id, goodQuantity: answer.bundle.quantity, kind: 'REPORT' })
    // A resent tap reports nothing again.
    const again = await ok('lead', 'POST', '/production/chains/report', { lineId: A.lineL1, operationId: step.operationId, workOrderSizeId: lot.workOrderSizeId, clientEventId })
    expect(again).toMatchObject({ replayed: true, scan: { id: answer.scan.id } })
    // The earnings of the chain's report are those of an ordinary scan (the same command wrote them).
    const viaChain = (await admin<{ n: number }>('SELECT count(*)::int AS n FROM "EarningsEntry" WHERE "operationScanId" = $1', [answer.scan.id]))[0]!.n
    const ordinary = await admin<{ id: string }>('SELECT s.id FROM "OperationScan" s WHERE s."workOrderId" = $1 AND s.kind = \'REPORT\' AND s.id <> $2 LIMIT 1', [A.wo1, answer.scan.id])
    if (ordinary[0]) {
      const viaScan = (await admin<{ n: number }>('SELECT count(*)::int AS n FROM "EarningsEntry" WHERE "operationScanId" = $1', [ordinary[0].id]))[0]!.n
      expect(viaChain).toBe(viaScan)
    }
  })
})

describe('owb-fl-lm8 — the look\'s fields on the board, the team home and the chain (G6, rows 17, 31)', () => {
  /** WO-0001's facts as SQL reads them: the style's name and bundle 1's part, its order (office number, customer code and name). */
  const facts = async () =>
    (
      await admin<{ label: string | null; orderId: string; number: string; partyId: string; companyId: string; code: string; legalName: string }>(
        `SELECT NULLIF(concat_ws(' · ', NULLIF(trim(st.name), ''), NULLIF(trim(b.part), '')), '') AS label, o.id::text AS "orderId", o.number, o."partyId"::text AS "partyId",
                o."companyId"::text AS "companyId", p.code, p."legalName"
           FROM "Bundle" b JOIN "WorkOrder" w ON w.id = b."workOrderId" JOIN "Style" st ON st.id = w."styleId"
           JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" JOIN "SalesOrder" o ON o.id = l."orderId"
           JOIN "Party" p ON p.id = o."partyId"
          WHERE b.id = $1`,
        [A.bundle1],
      )
    )[0]!

  it('every board card says what the basket is, its pieces and a changed design; the office and the floor alike', async () => {
    const want = await facts()
    for (const session of ['everyCustomer', 'lead']) {
      const board = await ok(session, 'GET', `/production/baskets/board${session === 'lead' ? '?scope=floor' : ''}`)
      const ours = cardsOf(board).find((card) => card.bundleId === A.bundle1)
      expect(ours, `${session} sees bundle 1`).toBeDefined()
      expect(ours).toMatchObject({ label: want.label, flags: { newDesign: false } })
      expect(ours!.pieces === null || Number.isInteger(ours!.pieces)).toBe(true)
      expect(ours!.worker === null || (typeof ours!.worker.name === 'string' && typeof ours!.worker.mine === 'boolean')).toBe(true)
    }
  })

  // owr-ord-fin1 (P/rec.js:71 whereTable): the order page's "Progress by line" finds a line's basket and worker by the card's order line.
  it('every board card names the order line of its cell (salesOrderLineId); the order-scoped read too', async () => {
    const want = await facts()
    const [line] = await admin<{ id: string }>('SELECT c."salesOrderLineId"::text AS id FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" WHERE b.id = $1', [A.bundle1])
    for (const url of ['/production/baskets/board', `/production/baskets/board?salesOrderId=${want.orderId}`]) {
      const ours = cardsOf(await ok('everyCustomer', 'GET', url)).find((card) => card.bundleId === A.bundle1)
      expect(ours?.salesOrderLineId, url).toBe(line!.id)
    }
    const floor = cardsOf(await ok('lead', 'GET', '/production/baskets/board?scope=floor')).find((card) => card.bundleId === A.bundle1)
    expect(floor?.salesOrderLineId).toBe(line!.id)
  })

  it('the team home: each order\'s head (its office number, its promised day), each row\'s label, each For-you line\'s picture; no customer name, no price key', async () => {
    const want = await facts()
    await admin(`INSERT INTO "OrderTeam" (id, "tenantId", "companyId", "partyId", "siteId", "salesOrderId", "teamId", "inCharge", "givenBy") VALUES ($1, $2, $3, $4, $5, $6, $7, true, 'USER')`, [newId(), A.tenant, want.companyId, want.partyId, A.siteA1, want.orderId, A.teamA])
    await admin('BEGIN')
    try {
      await admin("SET LOCAL session_replication_role = 'replica'")
      await admin(`UPDATE "SalesOrder" SET "promiseDate" = '2026-12-01' WHERE id = $1`, [want.orderId])
      await admin('COMMIT')
    } catch (error) {
      await admin('ROLLBACK')
      throw error
    }
    const team = await ok('lead', 'GET', '/production/baskets/team')
    const order = (team.orders as Json[]).find((entry) => entry.salesOrderId === want.orderId)
    expect(order, 'the team holds WO-0001\'s order').toBeDefined()
    expect(order).toMatchObject({ customerCode: want.code, number: want.number, due: '2026-12-01' })
    expect(order!.subject === null || typeof order!.subject === 'string').toBe(true)
    for (const row of order!.baskets as Json[]) {
      expect(Object.keys(row)).toEqual(expect.arrayContaining(['label', 'pieces', 'worker']))
      expect(typeof row.flags.newDesign).toBe('boolean')
    }
    expect((order!.baskets as Json[]).find((row) => row.bundleId === A.bundle1)?.label).toBe(want.label)
    for (const item of team.forYou as Json[]) expect('picture' in item).toBe(true)
    expect(JSON.stringify(team)).not.toContain(want.legalName)
    expect(pathsOf(team).filter((path) => PRICE_KEYS.test(path.split('.').at(-1)!))).toEqual([])
  })

  it('the chain: the line\'s customers by CODE (never a name), its pictures, each lot\'s picture — the floor and the office', async () => {
    const want = await facts()
    for (const session of ['lead', 'everyCustomer']) {
      const chain = await ok(session, 'GET', `/production/chains/${A.lineL1}`)
      expect(chain.customerCodes).toContain(want.code)
      expect(Array.isArray(chain.pictures)).toBe(true)
      for (const lot of chain.lots as Json[]) expect('picture' in lot).toBe(true)
      // owb-fl-lm13 (look row 30): the office's one name is the chain order's `customerName` (asserted in the lm11 block below).
      expect(JSON.stringify(chain.order ? { ...chain, order: { ...chain.order, customerName: null } } : chain)).not.toContain(want.legalName)
    }
  })
})

describe('owb-fl-lm11 — the board card\'s material, the chain\'s quantities and order (look rows 26, 28, 30, 31)', () => {
  /** WO-0001's facts as SQL reads them: bundle 1's cell's colourway, its order (office number, customer code and name, status). */
  const facts = async () =>
    (
      await admin<{ material: string; orderId: string; number: string; code: string; legalName: string; tradeName: string | null; status: string }>(
        `SELECT cw.name AS material, o.id::text AS "orderId", o.number, p.code, p."legalName", p."tradeName", o.status::text AS status
           FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "Colourway" cw ON cw.id = c."colourwayId"
           JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" JOIN "SalesOrder" o ON o.id = l."orderId" JOIN "Party" p ON p.id = o."partyId"
          WHERE b.id = $1`,
        [A.bundle1],
      )
    )[0]!

  it('every board card says what the basket is made of (its cell\'s colourway\'s name) — the office and the floor alike; no price key', async () => {
    const want = await facts()
    for (const session of ['everyCustomer', 'lead']) {
      const board = await ok(session, 'GET', `/production/baskets/board${session === 'lead' ? '?scope=floor' : ''}`)
      const ours = cardsOf(board).find((card) => card.bundleId === A.bundle1)
      expect(ours, `${session} sees bundle 1`).toBeDefined()
      expect(ours!.material).toBe(want.material.trim())
      for (const card of cardsOf(board)) expect(card.material === null || typeof card.material === 'string').toBe(true)
      expect(pathsOf(board).filter((path) => PRICE_KEYS.test(path.split('.').at(-1)!) && !STEP_COUNT.test(path))).toEqual([])
    }
  })

  it('the chain: each lot\'s pieces and one bundle\'s pieces as SQL counts them; the order\'s number, customer CODE, subject, life — never a name', async () => {
    const want = await facts()
    const cells = await admin<{ id: string; quantity: number }>('SELECT id::text AS id, quantity FROM "WorkOrderSize" WHERE "workOrderId" = $1', [A.wo1])
    const sizes = await admin<{ cell: string; quantity: number; n: number }>(
      `SELECT "workOrderSizeId"::text AS cell, quantity, count(*)::int AS n FROM "Bundle" WHERE "workOrderId" = $1 AND status = 'ACTIVE' GROUP BY 1, 2`,
      [A.wo1],
    )
    // One bundle's pieces: the most common ACTIVE size of the cell, a tie the larger (factory-domain bundleSizeOf).
    const usual = (cell: string): number | null => sizes.filter((row) => row.cell === cell).sort((a, b) => b.n - a.n || b.quantity - a.quantity)[0]?.quantity ?? null
    const lines = await admin<{ n: number }>(`SELECT count(DISTINCT coalesce(l."orderId"::text, 'none'))::int AS n FROM "WorkOrder" w JOIN "WorkOrderSize" c ON c."workOrderId" = w.id LEFT JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE w."lineId" = $1 AND w.status IN ('RELEASED', 'IN_PROGRESS', 'ON_HOLD')`, [A.lineL1])
    for (const session of ['lead', 'everyCustomer']) {
      const chain = await ok(session, 'GET', `/production/chains/${A.lineL1}`)
      const ours = (chain.lots as Json[]).filter((lot) => lot.workOrderId === A.wo1)
      expect(ours.length).toBeGreaterThan(0)
      for (const lot of ours) {
        expect(lot.quantity).toBe(cells.find((cell) => cell.id === lot.workOrderSizeId)!.quantity)
        expect(lot.bundleSize).toBe(usual(lot.workOrderSizeId))
      }
      expect(lines[0]!.n, 'every cell of WO-0001 is a line of SEED-SO-0002 (seed/production.ts)').toBe(1)
      expect(chain.order).toMatchObject({ salesOrderId: want.orderId, number: want.number, customerCode: want.code })
      expect(chain.order.subject === null || typeof chain.order.subject === 'string').toBe(true)
      expect(['CONFIRMED', 'IN_PRODUCTION', 'READY_TO_SHIP', 'SHIPPED', 'AT_OUR_WAREHOUSE', 'DELIVERED', 'SENT', 'WITHDRAWN']).toContain(chain.order.life)
      if (want.status === 'IN_PRODUCTION') expect(chain.order.life).toBe('IN_PRODUCTION')
      // owb-fl-lm13 (look row 30): the office reads the customer's name in `order.customerName` only; the floor never a name.
      const name = want.tradeName ?? want.legalName
      const elsewhere = JSON.stringify({ ...chain, order: { ...chain.order, customerName: null } })
      expect(chain.order.customerName).toBe(session === 'lead' ? null : name)
      expect(elsewhere).not.toContain(want.legalName)
      if (want.tradeName) expect(elsewhere).not.toContain(want.tradeName)
      expect(pathsOf(chain).filter((path) => PRICE_KEYS.test(path.split('.').at(-1)!))).toEqual([])
    }
  })

  it('owb-fl-lm13: a person limited to the chain\'s customer reads its name; one limited to another customer reads no order and no name of it', async () => {
    const want = await facts()
    const name = want.tradeName ?? want.legalName
    expect((await ok('onlyP1', 'GET', `/production/chains/${A.lineL1}`)).order).toMatchObject({ salesOrderId: want.orderId, customerCode: want.code, customerName: name })
    const other = await ok('onlyP2', 'GET', `/production/chains/${A.lineL1}`)
    expect(other.order).toBeNull()
    expect((other.lots as Json[]).filter((lot) => lot.workOrderId === A.wo1)).toEqual([])
    for (const word of [want.legalName, want.tradeName, want.code, want.number].filter((part): part is string => Boolean(part))) expect(JSON.stringify(other)).not.toContain(word)
  })

  it('a chain whose lots do not all belong to one order names no order (the head says the line\'s name)', async () => {
    const want = await facts()
    // A second live work order of another order on L1 is many facts to seed; instead one lot's cell leaves its order line for a while.
    const [cell] = await admin<{ id: string; line: string }>('SELECT id::text AS id, "salesOrderLineId"::text AS line FROM "WorkOrderSize" WHERE "workOrderId" = $1 AND "salesOrderLineId" IS NOT NULL LIMIT 1', [A.wo1])
    const count = (await admin<{ n: number }>('SELECT count(*)::int AS n FROM "WorkOrderSize" WHERE "workOrderId" = $1', [A.wo1]))[0]!.n
    expect(Boolean(cell) && count >= 2, 'WO-0001 has several cells of SEED-SO-0002 (seed/production.ts)').toBe(true)
    if (!cell) return
    await admin('BEGIN')
    try {
      await admin("SET LOCAL session_replication_role = 'replica'")
      await admin('UPDATE "WorkOrderSize" SET "salesOrderLineId" = NULL WHERE id = $1', [cell.id])
      await admin('COMMIT')
    } catch (error) {
      await admin('ROLLBACK')
      throw error
    }
    try {
      expect((await ok('everyCustomer', 'GET', `/production/chains/${A.lineL1}`)).order).toBeNull()
    } finally {
      await admin('BEGIN')
      await admin("SET LOCAL session_replication_role = 'replica'")
      await admin('UPDATE "WorkOrderSize" SET "salesOrderLineId" = $2 WHERE id = $1', [cell.id, cell.line])
      await admin('COMMIT')
    }
    // Back on its line: the chain names its order again.
    expect((await ok('everyCustomer', 'GET', `/production/chains/${A.lineL1}`)).order?.salesOrderId).toBe(want.orderId)
  })
})

// ---- owr-s5-14 (look/S5.md W-83, W-19; P/fplus.js fCallCards, P/fsteps.js fAskCards) ---------------------------------------------

describe('owr-s5-14 — the leader\'s For you carries each waiting call, and only the team leader\'s asks', () => {
  const made: string[] = []
  const typeOf = async (code: string) => (await admin<{ id: string }>('SELECT id::text AS id FROM "HelpCallType" WHERE "tenantId" = $1 AND "siteId" = $2 AND code = $3', [A.tenant, A.siteA1, code]))[0]!.id
  /** An open call of the operator on bundle 1 (as the station's command writes it; here by hand, triggers off). */
  async function plant(code: string): Promise<string> {
    const id = newId()
    made.push(id)
    const [station] = await admin<{ id: string }>('SELECT id::text AS id FROM "Station" WHERE "tenantId" = $1 AND "siteId" = $2 ORDER BY id LIMIT 1', [A.tenant, A.siteA1])
    await admin('BEGIN')
    try {
      await admin("SET LOCAL session_replication_role = 'replica'")
      await admin(
        `INSERT INTO "HelpCall" (id, "tenantId", "siteId", "typeId", "stationId", "workerId", "workOrderId", "bundleId", status, "sentAt", version, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'SENT', now() - interval '2 minutes', 1, now(), now())`,
        [id, A.tenant, A.siteA1, await typeOf(code), station!.id, A.operator, A.wo1, A.bundle1],
      )
      await admin('COMMIT')
    } catch (error) {
      await admin('ROLLBACK')
      throw error
    }
    return id
  }
  const setSubject = async (subject: 'WORKER' | 'STATION') => {
    await admin('BEGIN')
    try {
      await admin("SET LOCAL session_replication_role = 'replica'")
      await admin('UPDATE "ProductionSettings" SET "scanSubject" = $2 WHERE id = $1', [A.siteA1, subject])
      await admin('COMMIT')
    } catch (error) {
      await admin('ROLLBACK')
      throw error
    }
  }

  afterAll(async () => {
    if (made.length > 0) await tidy('DELETE FROM "HelpCall" WHERE id = ANY($1::uuid[])', [made])
  })

  it('a problem and the team leader\'s ask carry their call (code, state, minutes, who asked); the designer\'s ask is not the leader\'s', async () => {
    const damaged = await plant('DAMAGED')
    const toPatch = await plant('ASK_TO_PATCH')
    const logo = await plant('ASK_LOGO')
    const team = await ok('lead', 'GET', '/production/baskets/team')
    expect(team.team, 'the lead leads a team (the team home test above gave it WO-0001\'s order)').not.toBeNull()
    const lines = team.forYou as Json[]
    const [operator] = await admin<{ name: string }>('SELECT "displayName" AS name FROM "Worker" WHERE id = $1', [A.operator])
    const problem = lines.find((item) => item.call?.callId === damaged)
    expect(problem).toMatchObject({ kind: 'PROBLEM', bundleId: A.bundle1, call: { typeCode: 'DAMAGED', state: 'SENT', escalated: false, by: operator!.name } })
    expect(Number.isInteger(problem!.call.minutes) && problem!.call.minutes >= 0).toBe(true)
    expect(lines.find((item) => item.call?.callId === toPatch)).toMatchObject({ kind: 'ASK', call: { typeCode: 'ASK_TO_PATCH', state: 'SENT', by: operator!.name } })
    // P/fsteps.js fAskCards = fasksFor('leader'): the designer's ask waits on the Design desk, not in the leader's For you
    expect(lines.find((item) => item.call?.callId === logo)).toBeUndefined()
    for (const item of lines) expect('call' in item).toBe(true)
    for (const item of lines.filter((one) => one.kind === 'HANDOVER')) expect(item.call).toBeNull()
    expect(pathsOf(team).filter((path) => PRICE_KEYS.test(path.split('.').at(-1)!))).toEqual([])
  })

  it('a site that names no worker names nobody on a line (`by` null)', async () => {
    await setSubject('STATION')
    try {
      const team = await ok('lead', 'GET', '/production/baskets/team')
      for (const item of team.forYou as Json[]) if (item.call) expect(item.call.by).toBeNull()
    } finally {
      await setSubject('WORKER')
    }
  })

  it('a solved call leaves the leader\'s For you', async () => {
    const damaged = made[0]!
    await admin('BEGIN')
    try {
      await admin("SET LOCAL session_replication_role = 'replica'")
      await admin(`UPDATE "HelpCall" SET status = 'SOLVED', "solvedAt" = now() WHERE id = $1`, [damaged])
      await admin('COMMIT')
    } catch (error) {
      await admin('ROLLBACK')
      throw error
    }
    const team = await ok('lead', 'GET', '/production/baskets/team')
    expect((team.forYou as Json[]).find((item) => item.call?.callId === damaged)).toBeUndefined()
  })
})

/**
 * owr-s5-19 step 8 (look row W-92; P/fplus.js:109 fnewsList `chg`: the leader's For you starts with "The design changed · B-0405", the
 * basket being in her department with a new design) — written, run at the end (Owner rule). The team leader's home reads only GET
 * /production/baskets/team, whose For you had calls and the handover note; owr-s5-14 put "design changed" in the worker's home only.
 * Now the team's baskets at a step of the phone's department say it too. Walls: no customer name, no price key.
 */
describe('owr-s5-19 step 8 — the leader\'s For you says "The design changed" for her department\'s baskets', () => {
  const session = newId()
  const message = newId()
  const design = 'The design changed: the knee slider is 1 cm lower (made up).'
  const setDepartment = async (departmentId: string | null) => {
    await admin('UPDATE "FloorSession" SET "departmentId" = $2 WHERE id = $1', [session, departmentId])
  }

  beforeAll(async () => {
    let [thread] = await admin<{ id: string }>(`SELECT id::text AS id FROM "Thread" WHERE "tenantId" = $1 AND "recordType" = 'WorkOrder' AND "recordId" = $2`, [A.tenant, A.wo1])
    if (!thread) {
      thread = { id: newId() }
      await admin(`INSERT INTO "Thread" (id, "tenantId", "companyId", "siteId", "recordType", "recordId", "replyToken") VALUES ($1, $2, $3, $4, 'WorkOrder', $5, $6)`, [thread.id, A.tenant, A.companyA, A.siteA1, A.wo1, randomBytes(24).toString('hex')])
    }
    await admin(
      `INSERT INTO "Message" (id, "tenantId", "threadId", direction, audience, channel, "authorKind", "authorName", "bodyText", at, "forFloor") VALUES ($1, $2, $3, 'INTERNAL_NOTE', 'OFFICE', 'APP', 'SYSTEM', NULL, $4, now(), true)`,
      [message, A.tenant, thread.id, design],
    )
    // The leader signed in on the tablet, its session standing in no department yet.
    await admin(
      `INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt") VALUES ($1, $2, $3, $4, $5, $6, now(), now(), now() + interval '1 hour', now() + interval '8 hours')`,
      [session, A.tenant, A.siteA1, A.phone, A.lead, randomBytes(32).toString('hex')],
    )
    await admin('UPDATE "Device" SET "currentSessionId" = $2, "inUseSince" = now() WHERE id = $1', [A.phone, session])
  })

  afterAll(async () => {
    await admin('UPDATE "Device" SET "currentSessionId" = NULL, "inUseSince" = NULL WHERE id = $1', [A.phone])
    await admin('DELETE FROM "FloorSession" WHERE id = $1', [session])
    await tidy('DELETE FROM "Message" WHERE id = $1', [message])
  })

  it('the phone in bundle 1\'s department: a CHANGED_DESIGN line for it, its words without the prefix, its picture key, no call; no name, no price', async () => {
    const before = await ok('lead', 'GET', '/production/baskets/team')
    const row = (before.orders as Json[]).flatMap((order) => order.baskets as Json[]).find((one) => one.bundleId === A.bundle1)
    expect(row, 'the team holds WO-0001\'s order (the team home test above gave it)').toBeDefined()
    const departmentId = row!.step?.department?.id as string | undefined
    expect(departmentId, 'bundle 1 stands at a step of a department').toBeDefined()
    await setDepartment(departmentId!)
    const team = await ok('lead', 'GET', '/production/baskets/team')
    const line = (team.forYou as Json[]).find((item) => item.kind === 'CHANGED_DESIGN' && item.bundleId === A.bundle1)
    // owr-s5-19 step 12: with the note's own id (the phone's "Got it" hides the line; nothing comes back).
    expect(line).toMatchObject({ code: row!.code, words: 'the knee slider is 1 cm lower (made up).', call: null, noteId: message })
    expect('picture' in line!).toBe(true)
    // Every CHANGED_DESIGN line is a basket of this department (none of another one).
    const here = new Set((team.orders as Json[]).flatMap((order) => order.baskets as Json[]).filter((one) => one.step?.department?.id === departmentId).map((one) => one.bundleId))
    for (const item of (team.forYou as Json[]).filter((one) => one.kind === 'CHANGED_DESIGN')) expect(here.has(item.bundleId)).toBe(true)
    const [party] = await admin<{ legalName: string }>(
      `SELECT p."legalName" FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" JOIN "SalesOrder" o ON o.id = l."orderId" JOIN "Party" p ON p.id = o."partyId" WHERE b.id = $1`,
      [A.bundle1],
    )
    if (party) expect(JSON.stringify(team.forYou)).not.toContain(party.legalName)
    expect(pathsOf(team.forYou).filter((path) => PRICE_KEYS.test(path.split('.').at(-1)!))).toEqual([])
  })

  it('the phone in another department, or in none: no CHANGED_DESIGN line for bundle 1 (the worker\'s home\'s rule)', async () => {
    const before = await ok('lead', 'GET', '/production/baskets/team')
    const departmentId = (before.orders as Json[]).flatMap((order) => order.baskets as Json[]).find((one) => one.bundleId === A.bundle1)?.step?.department?.id as string | undefined
    const [other] = await admin<{ id: string }>('SELECT id::text AS id FROM "Department" WHERE "tenantId" = $1 AND id <> $2 AND status = \'ACTIVE\' ORDER BY number LIMIT 1', [A.tenant, departmentId ?? newId()])
    await setDepartment(other!.id)
    const elsewhere = await ok('lead', 'GET', '/production/baskets/team')
    expect((elsewhere.forYou as Json[]).find((item) => item.kind === 'CHANGED_DESIGN' && item.bundleId === A.bundle1)).toBeUndefined()
    await setDepartment(null)
    const none = await ok('lead', 'GET', '/production/baskets/team')
    expect((none.forYou as Json[]).filter((item) => item.kind === 'CHANGED_DESIGN')).toEqual([])
  })
})

/**
 * owr-s5-20 step 12 (look W-118 (2); P/fplus.js fCallCards: one problem per basket) — written, run at the end (Owner rule). Two open
 * problems on ONE basket: the leader's For you shows ONE red card for it, the newest; the asks stay one card each; once the newest is
 * solved, the older one shows.
 */
describe('owr-s5-20 step 12 — the leader\'s For you: one red card per basket, its newest open problem', () => {
  const made: string[] = []
  const typeOf = async (code: string) => (await admin<{ id: string }>('SELECT id::text AS id FROM "HelpCallType" WHERE "tenantId" = $1 AND "siteId" = $2 AND code = $3', [A.tenant, A.siteA1, code]))[0]!.id
  /** An open call of the operator on bundle 1, sent `minutes` ago (by hand, triggers off). */
  async function plant(code: string, minutes: number): Promise<string> {
    const id = newId()
    made.push(id)
    const [station] = await admin<{ id: string }>('SELECT id::text AS id FROM "Station" WHERE "tenantId" = $1 AND "siteId" = $2 ORDER BY id LIMIT 1', [A.tenant, A.siteA1])
    await admin('BEGIN')
    try {
      await admin("SET LOCAL session_replication_role = 'replica'")
      await admin(
        `INSERT INTO "HelpCall" (id, "tenantId", "siteId", "typeId", "stationId", "workerId", "workOrderId", "bundleId", status, "sentAt", version, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'SENT', now() - make_interval(mins => $9), 1, now(), now())`,
        [id, A.tenant, A.siteA1, await typeOf(code), station!.id, A.operator, A.wo1, A.bundle1, minutes],
      )
      await admin('COMMIT')
    } catch (error) {
      await admin('ROLLBACK')
      throw error
    }
    return id
  }

  afterAll(async () => {
    if (made.length > 0) await tidy('DELETE FROM "HelpCall" WHERE id = ANY($1::uuid[])', [made])
  })

  it('two problems on one basket: ONE red card, the newest; an ask on it stays; the newest solved: the older one shows', async () => {
    const older = await plant('DAMAGED', 50)
    const newer = await plant('PAPER', 1)
    const ask = await plant('ASK_TO_PATCH', 30)
    const lines = (await ok('lead', 'GET', '/production/baskets/team')).forYou as Json[]
    const problems = lines.filter((item) => item.kind === 'PROBLEM' && item.bundleId === A.bundle1)
    expect(problems.map((item) => item.call.callId)).toEqual([newer])
    expect(lines.find((item) => item.call?.callId === older)).toBeUndefined()
    expect(lines.find((item) => item.call?.callId === ask)).toMatchObject({ kind: 'ASK' })
    await admin('BEGIN')
    try {
      await admin("SET LOCAL session_replication_role = 'replica'")
      await admin(`UPDATE "HelpCall" SET status = 'SOLVED', "solvedAt" = now() WHERE id = $1`, [newer])
      await admin('COMMIT')
    } catch (error) {
      await admin('ROLLBACK')
      throw error
    }
    const after = ((await ok('lead', 'GET', '/production/baskets/team')).forYou as Json[]).filter((item) => item.kind === 'PROBLEM' && item.bundleId === A.bundle1)
    expect(after.map((item) => item.call.callId)).toEqual([older])
  })
})

// owr-s5-f3 (FLOOR finish plan row 19; S2's walk: 0106 READY / 0111 DELIVERED showed no basket and "No basket yet. Print and start the
// work"; P core.js:218, :227): an ORDER's own read shows the baskets of its finished work, each at Ready to ship with every step done
// and nobody on it; the office board and the floor's board read live work only, as before.
describe('owr-s5-f3 — an order\'s read shows the baskets of its finished work; a board does not', () => {
  it('WO-0001 COMPLETED: the order-scoped read has bundle 1 at Ready to ship (all steps done, no worker); the boards leave it out', async () => {
    const [before] = await admin<{ status: string; orderId: string }>(
      'SELECT w.status::text AS status, l."orderId"::text AS "orderId" FROM "WorkOrder" w JOIN "WorkOrderSize" s ON s."workOrderId" = w.id JOIN "SalesOrderLine" l ON l.id = s."salesOrderLineId" WHERE w.id = $1 LIMIT 1',
      [A.wo1],
    )
    await tidy(`UPDATE "WorkOrder" SET status = 'COMPLETED', "completedAt" = now() WHERE id = $1`, [A.wo1])
    try {
      const order = await ok('everyCustomer', 'GET', `/production/baskets/board?salesOrderId=${before!.orderId}`)
      const ready = (order.readyToShip as Json[]).find((card) => card.bundleId === A.bundle1)
      expect(ready, 'bundle 1 stands at Ready to ship on its order').toBeDefined()
      expect(ready!.progress.done).toBe(ready!.progress.total)
      expect(ready!.worker ?? null).toBeNull()
      // owr-a-f8s: finished work stands at Ready to ship by the finished work — set by no hand, no department next; its quality step says passed only when it was reported.
      expect(ready).toMatchObject({ hand: null, next: null, qualityDone: false, qualitySkipped: null })
      expect(cardsOf(order).filter((card) => card.bundleId === A.bundle1)).toHaveLength(1)

      expect(cardsOf(await ok('everyCustomer', 'GET', '/production/baskets/board')).some((card) => card.bundleId === A.bundle1)).toBe(false)
      expect(cardsOf(await ok('lead', 'GET', '/production/baskets/board?scope=floor')).some((card) => card.bundleId === A.bundle1)).toBe(false)
    } finally {
      await tidy(`UPDATE "WorkOrder" SET status = $2::"WorkOrderStatus", "completedAt" = NULL WHERE id = $1`, [A.wo1, before!.status])
    }
  })

  // owr-s5-f3 (row 20; the lead 12-03 (a)): `workerHidden` — someone on it, the name kept by the site's PERFORMANCE gate (office only).
  it('every card says workerHidden (true only with no name); the floor\'s board hides nobody this way', async () => {
    for (const card of cardsOf(await ok('everyCustomer', 'GET', '/production/baskets/board'))) {
      expect(typeof card.workerHidden, card.bundleId).toBe('boolean')
      if (card.workerHidden) expect(card.worker).toBeNull()
    }
    expect(cardsOf(await ok('lead', 'GET', '/production/baskets/board?scope=floor')).every((card) => card.workerHidden === false)).toBe(true)
  })
})

// owr-a-f8s (F8 row 30, F18 W6 + W16; S5's rule 3): four more facts on every card — additive; the walls above hold for them too.
describe('owr-a-f8s — every card says hand, next, since and qualityDone; the floor board names no office person', () => {
  it('the office and the floor boards carry the four on every card; the floor\'s `hand` is always null; still no price key', async () => {
    for (const who of ['everyCustomer', 'onlyP1', 'lead'] as const) {
      const board = await ok(who, 'GET', who === 'lead' ? '/production/baskets/board?scope=floor' : '/production/baskets/board')
      const cards = cardsOf(board)
      expect(cards.length, who).toBeGreaterThan(0)
      for (const card of cards) {
        expect(Object.keys(card), card.bundleId).toEqual(expect.arrayContaining(['hand', 'next', 'since', 'qualityDone', 'qualitySkipped', 'waitsRelease', 'size']))
        expect(card.qualityDone === null || typeof card.qualityDone === 'boolean').toBe(true)
        if (who === 'lead') {
          expect(card.hand, card.bundleId).toBeNull()
          // who took it past the check: a person's name never reaches the floor
          expect(card.qualitySkipped?.by ?? null, card.bundleId).toBeNull()
        }
      }
      expect(pathsOf(board).filter((path) => PRICE_KEYS.test(path.split('.').at(-1)!) && !STEP_COUNT.test(path))).toEqual([])
    }
  })
})

describe('late is one rule on every page: the promised day is over, or the floor says it will be', () => {
  const day = (days: number) => plusDays(businessDate(new Date()), days)
  let order: { id: string; number: string }
  /** A basket on Ready to ship is finished, so its order's day says nothing of it: an earlier test may have put the second one there. */
  let otherIsReady = false
  const promise = (date: string) => tidy('UPDATE "SalesOrder" SET "promiseDate" = $2::date, status = \'IN_PRODUCTION\' WHERE id = $1', [order.id, date])

  /** What each page says of the order, its work order and its two baskets. */
  const said = async () => {
    const board = await ok('office', 'GET', '/production/baskets/board')
    otherIsReady = (board.readyToShip as Json[]).some((row) => row.bundleId === A.bundle2)
    const cards = cardsOf(board)
    const card = (id: string) => cards.find((row) => row.bundleId === id)!
    const teams = await ok('office', 'GET', `/production/teams/board?siteId=${A.siteA1}`)
    const listed = (teams.columns as Json[]).flatMap((column) => column.orders as Json[]).find((row) => row.orderId === order.id)!
    const overview = await ok('office', 'GET', `/production/overview?siteId=${A.siteA1}&limit=50`)
    const urgent = (overview.mostUrgent.items as Json[]).find((row) => row.id === A.wo1)
    const today = await ok('office', 'GET', '/home/today?kind=ORDER_PROMISE&limit=50')
    const row = JSON.stringify((today.items as Json[]).find((item) => item.record.id === order.id) ?? null)
    return {
      basket: card(A.bundle1).lateBy,
      flag: card(A.bundle1).flags.late,
      other: card(A.bundle2).lateBy,
      team: [listed.late, listed.lateBy],
      work: urgent?.risk ? [urgent.risk.state, urgent.risk.daysLate, urgent.risk.floorSays] : null,
      today: row.includes('The floor says') ? 'floor' : /days? late: it was promised/.test(row) ? 'day' : null,
    }
  }

  beforeAll(async () => {
    order = (await admin<{ id: string; number: string }>(`SELECT o.id, o.number FROM "SalesOrder" o JOIN "SalesOrderLine" l ON l."orderId" = o.id JOIN "WorkOrderSize" s ON s."salesOrderLineId" = l.id JOIN "Bundle" b ON b."workOrderSizeId" = s.id WHERE b.id = $1`, [A.bundle1]))[0]!
    await tidy('DELETE FROM "FloorLateWarning" WHERE "workOrderId" = $1', [A.wo1])
    // The work order still carries an old day; the customer was promised a later one: that one counts.
    await tidy('UPDATE "WorkOrder" SET "dueDate" = $2::date WHERE id = $1', [A.wo1, day(-6)])
    await promise(day(20))
  })

  it('a new promise counts, not the old day of the work order: nobody says late', async () => {
    expect(await said()).toMatchObject({ basket: null, flag: false, other: null, team: [false, null], today: null })
    expect((await said()).work?.[0] ?? 'NOT_URGENT').not.toBe('LATE')
  })

  it('the floor says two days: the basket, its order, its work order and Today say so; the other basket is not late', async () => {
    const told = await ok('lead', 'POST', '/production/baskets/late', { bundleIds: [A.bundle1], days: 2, reason: 'MATERIAL', clientEventId: `late-${run}-rule` }, 201)
    const floor = { why: 'FLOOR_SAYS', days: 2 }
    expect(await said()).toEqual({ basket: floor, flag: true, other: null, team: [true, floor], work: ['LATE', null, 2], today: 'floor' })
    const marked = cardsOf(await ok('office', 'GET', `/production/baskets/board?f=${encodeURIComponent('mark:LATE')}`)).map((card) => card.bundleId)
    expect(marked).toContain(A.bundle1)
    expect(marked).not.toContain(A.bundle2)

    // The day is over: that goes before what the floor says, for every basket still in work.
    await promise(day(-4))
    const over = { why: 'DAY_OVER', days: 4 }
    const after = await said()
    expect(after).toEqual({ basket: over, flag: true, other: otherIsReady ? null : over, team: [true, over], work: ['LATE', 4, null], today: 'day' })

    // "The date holds" answers the floor; it does not make a day that is over good again.
    await ok('office', 'POST', `/production/baskets/late/${told.warnings[0].id}/answer`, { state: 'KEPT' })
    expect(await said()).toEqual(after)
    // The Work orders list behind the overview's number finds it by the same rule.
    expect(((await ok('office', 'GET', '/production/work-orders?late=true&limit=50')).workOrders as Json[]).map((row) => row.id)).toContain(A.wo1)
  })

  it('the list of the work, its count and the record are late on the clock of the plant that makes it: two clocks 26 hours apart', async () => {
    const EAST = 'Pacific/Kiritimati'
    const WEST = 'Etc/GMT+12'
    const clocks = (here: string, elsewhere: string) => tidy('UPDATE "Site" SET timezone = CASE WHEN id = $1::uuid THEN $2 ELSE $3 END WHERE "tenantId" = $4', [A.siteA1, here, elsewhere, A.tenant])
    // The floor's word was answered, so only the day counts: the day it is now in the west, over in the east.
    await promise(businessDate(new Date(), WEST))
    try {
      for (const [here, elsewhere, late] of [[EAST, WEST, true], [WEST, EAST, false]] as const) {
        await clocks(here, elsewhere)
        const rows = (await ok('office', 'GET', '/production/work-orders?late=true&limit=100')).workOrders as Json[]
        expect(rows.map((row) => row.id).includes(A.wo1), here).toBe(late)
        expect((await ok('office', 'GET', '/production/work-orders/counts')).counts.late, here).toBe(rows.length)
        const own = ((await ok('office', 'GET', '/production/work-orders?sort=risk&limit=100')).workOrders as Json[]).find((row) => row.id === A.wo1)!
        expect(own.risk.state === 'LATE', `${here} ${JSON.stringify(own.risk)}`).toBe(late)
      }
    } finally {
      await clocks('Europe/Rome', 'Europe/Rome')
    }
  })
})
