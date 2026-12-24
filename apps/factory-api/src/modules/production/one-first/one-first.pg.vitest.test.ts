import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedShipping } from '../../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { actorOf, completeContext, testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { ruleContext } from '../../../platform/notifications/fan-out'
import { systemContext } from '../../../platform/outbox/system'
import { orderWaitsOf, type WaitsReader } from '../../sales/orders/waits'
import { orderFirstPiece } from '../../sales/portal-orders/first-piece'
import { FIRST_PIECE_RULES } from './notices'

/**
 * "Make one first" through the app's real routes on a throwaway PostgreSQL 17 (the runtime login, row-level security, the work order guards and
 * FirstPiece's own guard are real), on the shipping seed and made-up copies of SEED-SO-0002, confirmed and not started. Every name is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs modules/production/one-first`.
 *
 *   one piece     its own work order of one piece, released, with its basket; the order is not printed, its other pieces stay to make
 *   the answer    Sales writes the customer's yes, or what they want changed; it can be taken back until the rest is started
 *   the rest      one press makes exactly what is left; without the yes it asks a reason
 *   the way back  while nobody worked on it
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const ns = 'one-first'
const idOf = (key: string) => seedUuid(ns, key)
const A = { tenant: idOf('tenant'), siteA1: idOf('site:A1'), p2: idOf('party:P2') }
const permissionsOf = (key: string): readonly Permission[] => ROLE_TEMPLATES.find((role) => role.key === key && role.audience === 'office')!.permissions
const office = (permissions: readonly Permission[], parties: Grant['parties'] = 'all'): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [{ permissions: [...permissions], companies: 'all', sites: 'all', parties }] })
const SESSIONS: Record<string, SessionContext> = {
  sales: office(permissionsOf('sales')),
  manager: office(permissionsOf('production_manager')),
  designer: office(permissionsOf('designer')),
  onlyP2: office([...new Set([...permissionsOf('sales'), ...permissionsOf('production_manager')])], [A.p2]),
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
async function force(sql: string, values: unknown[] = []): Promise<void> {
  await admin('SET session_replication_role = replica')
  try {
    await admin(sql, values)
  } finally {
    await admin('SET session_replication_role = DEFAULT')
  }
}
const run = randomBytes(4).toString('hex')
let keys = 0
const freshKey = () => `of-${run}-${String(++keys).padStart(4, '0')}`
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown, key = freshKey()) => app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': key }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200, key?: string): Promise<Json> {
  const response = await call(session, method, url, payload, key)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
async function paths(session: string, url: string, payload: unknown, status = 409): Promise<string[]> {
  const response = await call(session, 'POST', url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return ((response.json() as Json).error.issues as { path: string }[]).map((issue) => issue.path)
}

const v4 = (expression: string, salt: string): string => {
  const hash = `md5(${expression}::text || '${salt}')`
  return `(substr(${hash}, 1, 8) || '-' || substr(${hash}, 9, 4) || '-4' || substr(${hash}, 14, 3) || '-8' || substr(${hash}, 18, 3) || '-' || substr(${hash}, 21, 12))::uuid`
}
let copies = 0
/** SEED-SO-0002 copied, confirmed, no work order yet; the shipping seed shows its product is ready to make. */
async function order(status = 'CONFIRMED', { whole = false }: { /** All its colours; left out: its first line alone. */ readonly whole?: boolean } = {}): Promise<string> {
  const number = `SO-ONE-${run}-${++copies}`.toUpperCase()
  const salt = number.toLowerCase()
  await admin(`
    CREATE TEMP TABLE o AS SELECT * FROM "SalesOrder" WHERE id = '${sourceId}';
    CREATE TEMP TABLE l AS SELECT * FROM "SalesOrderLine" WHERE "orderId" = (SELECT id FROM o);
    ${whole ? '' : 'DELETE FROM l WHERE seq > (SELECT min(seq) FROM l);'}
    CREATE TEMP TABLE s AS SELECT * FROM "SalesOrderLineSize" WHERE "lineId" IN (SELECT id FROM l);
    UPDATE s SET id = ${v4('id', salt)}, "lineId" = ${v4('"lineId"', salt)};
    UPDATE l SET id = ${v4('id', salt)}, "orderId" = ${v4('"orderId"', salt)}, "quoteLineId" = NULL, "styleRevisionId" = (SELECT r.id FROM "StyleRevision" r WHERE r."styleId" = l."styleId" AND r.status = 'RELEASED');
    UPDATE o SET id = ${v4('id', salt)}, number = '${number}', "quoteVersionId" = NULL, "customerRef" = '${number}-PO', "customerSeq" = NULL, status = '${status}';
    INSERT INTO "SalesOrder" SELECT * FROM o;
    INSERT INTO "SalesOrderLine" SELECT * FROM l;
    INSERT INTO "SalesOrderLineSize" SELECT * FROM s;
    DROP TABLE o, l, s;`)
  return (await admin<{ id: string }>(`SELECT id::text AS id FROM "SalesOrder" WHERE "tenantId" = $1 AND number = $2`, [A.tenant, number]))[0]!.id
}
let sourceId = ''
const piecesOf = async (id: string) => (await admin<{ n: number }>(`SELECT coalesce(sum(s.quantity), 0)::int AS n FROM "SalesOrderLineSize" s JOIN "SalesOrderLine" l ON l.id = s."lineId" WHERE l."orderId" = $1`, [id]))[0]!.n
const workOf = (id: string) => admin<{ id: string; number: string; status: string; pieces: number }>(`SELECT w.id::text AS id, w.number, w.status::text AS status, sum(c.quantity)::int AS pieces FROM "WorkOrder" w JOIN "WorkOrderSize" c ON c."workOrderId" = w.id JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE l."orderId" = $1 GROUP BY w.id ORDER BY w.number`, [id])
const door = (id: string) => `/production/orders/${id}/one-first`
const pickOf = async (id: string): Promise<Json> => {
  const { lines } = await ok('sales', 'GET', door(id))
  const line = (lines as Json[]).find((one) => (one.sizes as Json[]).length > 0)!
  return { salesOrderLineId: line.salesOrderLineId, size: line.sizes[0].size }
}
/** The one piece, passing what may be passed (a material short in the seed's stock). */
const started = async (id: string): Promise<Json> => {
  const pick = await pickOf(id)
  const first = await call('sales', 'POST', door(id), pick)
  if (first.statusCode === 201) return first.json()
  const codes = ((first.json() as Json).error.issues as { path: string }[]).map((issue) => issue.path)
  expect(codes.every((path) => path.startsWith('override/')), first.body).toBe(true)
  return ok('sales', 'POST', door(id), { ...pick, override: { reason: 'Made-up: one piece to show', codes: codes.map((path) => path.slice('override/'.length)) } }, 201)
}
/** Its basket is through: the hand move to Ready to ship. */
const finish = async (bundleId: string) => ok('manager', 'POST', '/production/baskets/move', { bundleIds: [bundleId], toOperationId: null, kind: 'FORWARD', clientEventId: freshKey(), override: { reason: 'Made-up: it is finished', codes: ['PACK_FIRST'] } }, 201)
/** What its customer reads of it on their order. */
const told = (id: string) => database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, (client) => orderFirstPiece(client, id))
const rowOf = async (id: string): Promise<Json> => ((await ok('manager', 'GET', '/production/now')).rows as Json[]).find((row) => row.orderId === id)!

beforeAll(async () => {
  db = await migratedDatabase('one_first')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: ns })
  sourceId = (await seedShipping({ db: database, namespace: ns })).quality.production.salesOrderId
  await force(`UPDATE "ProductionSettings" SET "basketsAtPrint" = true WHERE id = $1`, [A.siteA1])
  app = await buildApp({ environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET }, { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null), logger: false })
}, 600_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('one piece', () => {
  it('its own work order of one piece, released, with its basket and papers; the order is not printed and the rest stays to make', async () => {
    const id = await order()
    const all = await piecesOf(id)
    const before = await ok('sales', 'GET', door(id))
    expect(before).toMatchObject({ piece: null, pieces: [], lines: [{ speaksFor: all }], refusal: null, may: { start: true, answer: true } })
    const answer = await started(id)
    const [work, ...others] = await workOf(id)
    expect(others).toEqual([])
    expect(work).toMatchObject({ id: answer.workOrder.id, status: 'RELEASED', pieces: 1 })
    expect(answer.basket.name).toMatch(/^B-/)
    const after = await ok('sales', 'GET', door(id))
    expect(after).toMatchObject({ lines: [], piece: { another: { lines: [{ speaksFor: all - 1 }] }, step: 'MAKING', state: 'MAKING', mayTakeBack: true, workOrder: { id: work!.id }, basket: { bundleId: answer.basket.bundleId } } })
    expect(after.refusal.en).toContain('One piece of this product in this colour is made first already')
    expect(await admin('SELECT id FROM "OrderPrint" WHERE "salesOrderId" = $1', [id])).toEqual([])
    const sheet = await ok('sales', 'GET', `/production/orders/${id}/print-sheet?firstPieceId=${answer.piece.id}`)
    expect((sheet.cards as Json[]).map((card) => card.bundleId)).toEqual([answer.basket.bundleId])
    // Only one at a time.
    const [own] = after.piece.another.lines as Json[]
    expect(await paths('sales', door(id), { salesOrderLineId: own!.salesOrderLineId, size: own!.sizes[0].size })).toEqual(['refusal/ONE_ALREADY'])
  })

  it('a lost answer sent again is the same piece', async () => {
    const id = await order()
    const pick = await pickOf(id)
    const asked = await call('sales', 'POST', door(id), pick)
    const override = asked.statusCode === 201 ? undefined : { reason: 'Made-up: one to show', codes: ((asked.json() as Json).error.issues as { path: string }[]).map((issue) => issue.path.slice('override/'.length)) }
    if (!override) return
    const key = freshKey()
    const first = await ok('sales', 'POST', door(id), { ...pick, override }, 201, key)
    expect((await ok('sales', 'POST', door(id), { ...pick, override }, 201, key)).piece.id).toBe(first.piece.id)
    expect(await workOf(id)).toHaveLength(1)
  })

  it('not of an order that waits for a yes, not of a size it does not have', async () => {
    const waits = await order('PENDING_APPROVAL')
    const line = (await admin<{ id: string }>(`SELECT id::text AS id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1`, [waits]))[0]!.id
    expect(await paths('sales', door(waits), { salesOrderLineId: line, size: '50' })).toEqual(['refusal/NOT_CONFIRMED'])
    const id = await order()
    expect(await paths('sales', door(id), { ...(await pickOf(id)), size: 'NOPE' })).toEqual(['refusal/NOTHING_OPEN'])
    expect(await workOf(id)).toEqual([])
  })

  it('WALLS: another customer’s person finds nothing; a designer may not; no amount in any answer', async () => {
    const id = await order()
    const pick = await pickOf(id)
    expect((await call('onlyP2', 'GET', door(id))).statusCode).toBe(404)
    expect((await call('onlyP2', 'POST', door(id), pick)).statusCode).toBe(404)
    expect((await call('onlyP2', 'POST', `/production/orders/${id}/make-the-rest`, {})).statusCode).toBe(404)
    expect((await call('designer', 'POST', door(id), pick)).statusCode).toBe(403)
    const answer = await started(id)
    expect((await call('onlyP2', 'POST', `/production/one-first/${answer.piece.id}/answer`, { version: 1, answer: 'SAID_YES' })).statusCode).toBe(404)
    expect((await call('onlyP2', 'POST', `/production/one-first/${answer.piece.id}/undo`, {})).statusCode).toBe(404)
    expect((await call('onlyP2', 'GET', `/production/orders/${id}/print-sheet?firstPieceId=${answer.piece.id}`)).statusCode).toBe(404)
    expect(JSON.stringify(await ok('manager', 'GET', door(id)))).not.toMatch(/price|amount|cost|margin/i)
  })
})

describe('the customer’s answer, then the rest', () => {
  it('made: it waits; Sales writes yes; one press makes exactly what is left', async () => {
    const id = await order()
    const all = await piecesOf(id)
    const { piece, basket } = await started(id)
    expect((await rowOf(id)).firsts).toMatchObject([{ id: piece.id, step: 'MAKING' }])
    await finish(basket.bundleId)
    expect(await rowOf(id)).toMatchObject({ reason: 'FIRST_WAITS', act: 'FIRST', group: 'DO', firsts: [{ step: 'WAITS' }] })
    // The production manager may not speak for the customer.
    expect((await call('manager', 'POST', `/production/one-first/${piece.id}/answer`, { version: 1, answer: 'SAID_YES' })).statusCode).toBe(403)
    const said = await ok('sales', 'POST', `/production/one-first/${piece.id}/answer`, { version: 1, answer: 'SAID_YES', note: 'Very nice.' })
    expect(await rowOf(id)).toMatchObject({ reason: 'FIRST_YES', act: 'REST', firsts: [{ step: 'YES', note: 'Very nice.' }] })
    // Taken back and said again: until the rest is started.
    const back = await ok('sales', 'POST', `/production/one-first/${piece.id}/answer`, { version: said.piece.version, answer: 'MAKING' })
    expect((await rowOf(id)).reason).toBe('FIRST_WAITS')
    const again = await ok('sales', 'POST', `/production/one-first/${piece.id}/answer`, { version: back.piece.version, answer: 'SAID_YES' })

    const rest = `/production/orders/${id}/make-the-rest`
    let made = await call('manager', 'POST', rest, {})
    if (made.statusCode === 409) made = await call('manager', 'POST', rest, { materialReason: 'Made-up: it comes tomorrow' })
    expect(made.statusCode, made.body).toBe(200)
    const work = await workOf(id)
    expect(work.reduce((sum, row) => sum + row.pieces, 0)).toBe(all)
    expect(work.every((row) => row.status === 'RELEASED' || row.status === 'IN_PROGRESS')).toBe(true)
    expect(made.json().baskets).toBe(all - 1)
    expect((await rowOf(id)).firsts).toEqual([])
    // The order's own papers are the rest's: the first basket's card is not printed twice.
    const sheet = await ok('sales', 'GET', `/production/orders/${id}/print-sheet?printId=${made.json().printId}`)
    expect((sheet.cards as Json[]).map((card) => card.bundleId)).not.toContain(basket.bundleId)
    expect(await paths('sales', `/production/one-first/${piece.id}/answer`, { version: again.piece.version, answer: 'MAKING' })).toEqual(['refusal/STARTED'])
  })

  it('its customer reads on their order that one is made first and that their word is asked, never the words written down of it; nothing once the rest is started', async () => {
    const officer: WaitsReader = { side: 'OFFICE', seesMoney: () => true, seesApprovals: () => true, setsPrice: () => true, seesProblems: () => true, hearsLabels: () => true, readsCustomer: () => true, hearsFloor: null, isTaskForReader: () => true, partyId: null }
    const waits = (id: string, reader: Partial<WaitsReader> = {}) =>
      database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) => {
        const { forYou, onOther } = (await orderWaitsOf(client, { ...officer, ...reader }, { orderIds: [id] })).get(id)!
        return [forYou, onOther].map((rows) => rows.filter((row) => row.kind === 'FIRST_PIECE').map((row) => row.door.id))
      })
    const id = await order()
    expect(await told(id)).toBeNull()
    const { piece, basket } = await started(id)
    const { salesOrderLineId: lineId } = (await ok('sales', 'GET', door(id))).piece as Json
    expect(await told(id)).toEqual({ step: 'MAKING', lineId, whole: true })
    expect(await waits(id)).toEqual([[], []])
    await finish(basket.bundleId)
    expect(await told(id)).toEqual({ step: 'WAITS', lineId, whole: true })
    // Their word is one of the things that wait: for them, when they may say it; the office reads whom it waits for.
    expect(await waits(id)).toEqual([[], [piece.id]])
    expect(await waits(id, { side: 'PORTAL' })).toEqual([[piece.id], []])
    expect(await waits(id, { side: 'PORTAL', seesApprovals: () => false })).toEqual([[], []])
    const change = await ok('sales', 'POST', `/production/one-first/${piece.id}/answer`, { version: 1, answer: 'CHANGE', note: 'The logo two centimetres higher.' })
    expect(await told(id)).toEqual({ step: 'CHANGE', lineId, whole: true })
    expect(await waits(id, { side: 'PORTAL' })).toEqual([[], []])
    await ok('sales', 'POST', `/production/one-first/${piece.id}/answer`, { version: change.piece.version, answer: 'SAID_YES' })
    expect(await told(id)).toEqual({ step: 'YES', lineId, whole: true })
    const made = await call('manager', 'POST', `/production/orders/${id}/make-the-rest`, { materialReason: 'Made-up: it comes tomorrow' })
    expect(made.statusCode, made.body).toBe(200)
    expect(await told(id)).toBeNull()
    // Of one colour of the order only; the piece that waits for their word is said before the one that has it.
    const two = await order('CONFIRMED', { whole: true })
    const first = await started(two)
    expect(await told(two)).toMatchObject({ step: 'MAKING', whole: false })
    const second = await started(two)
    await finish(second.basket.bundleId)
    const lineOf = ((await ok('sales', 'GET', door(two))).pieces as Json[]).find((one) => one.id === second.piece.id)!.salesOrderLineId
    expect(await told(two)).toEqual({ step: 'WAITS', lineId: lineOf, whole: false })
    // Its work was cancelled: nobody makes it any more, and nothing is said of it.
    for (const one of [first, second]) await force(`UPDATE "WorkOrder" SET status = 'CANCELLED', "cancelledAt" = now(), "cancelReason" = 'Made-up' WHERE id = $1`, [one.workOrder.id])
    expect(await told(two)).toBeNull()
  })

  it('a change says what, in words; the rest without the yes asks a reason, and the history keeps it', async () => {
    const id = await order()
    const { piece, basket } = await started(id)
    await finish(basket.bundleId)
    expect((await call('sales', 'POST', `/production/one-first/${piece.id}/answer`, { version: 1, answer: 'CHANGE' })).statusCode).toBe(400)
    await ok('sales', 'POST', `/production/one-first/${piece.id}/answer`, { version: 1, answer: 'CHANGE', note: 'The logo two centimetres higher.' })
    expect(await rowOf(id)).toMatchObject({ reason: 'FIRST_CHANGE', firsts: [{ note: 'The logo two centimetres higher.' }] })
    const rest = `/production/orders/${id}/make-the-rest`
    // Every stop at once, each one the person may pass: the short material too.
    const stops = [...new Set(await paths('manager', rest, {}))]
    expect(stops).toContain('override/REST_WITHOUT_YES')
    expect(stops.every((path) => path.startsWith('override/'))).toBe(true)
    const made = await call('manager', 'POST', rest, { override: { reason: 'Made-up: they said go on by phone', codes: stops.map((path) => path.slice('override/'.length)) } })
    expect(made.statusCode, made.body).toBe(200)
    const [kept] = await admin(`SELECT after FROM "AuditLog" WHERE "recordType" = 'FirstPiece' AND "recordId" = $1 AND after ? 'restWithoutYes' ORDER BY at DESC LIMIT 1`, [piece.id])
    expect(kept!.after.overridden).toMatchObject({ codes: expect.arrayContaining(['REST_WITHOUT_YES']), reason: 'Made-up: they said go on by phone' })
  })
})

describe('the series waits for the yes, by every door', () => {
  const printUrl = (id: string) => `/production/orders/${id}/print-and-start`
  const codesOf = (response: { readonly body: string }): string[] => ((JSON.parse(response.body) as Json).error.issues as { path: string }[]).map((issue) => issue.path.split('/').at(-1)!)
  /** Every stop the server names, passed with one reason. */
  async function anyway(session: string, url: string, reason: string, first: Json = {}): Promise<Json> {
    let codes: string[] = []
    for (let tries = 0; tries < 4; tries += 1) {
      const response = await call(session, 'POST', url, { ...first, ...(codes.length > 0 ? { materialReason: reason, override: { reason, codes } } : {}) })
      if (response.statusCode < 300) return response.json()
      expect(response.statusCode, response.body).toBe(409)
      expect(response.body).not.toMatch(/problem\/(WORK_ORDERS|REVISION)/)
      codes = [...new Set([...codes, ...codesOf(response)])]
    }
    throw new Error(`Still refused: ${codes.join(', ')}`)
  }
  const piece = async (id: string) => (await ok('sales', 'GET', door(id))).piece as Json
  const styleOf = async (id: string) => (await admin<{ style: string }>(`SELECT DISTINCT "styleId"::text AS style FROM "SalesOrderLine" WHERE "orderId" = $1`, [id]))[0]!.style
  /** The product changes: one more of its first material with one amount. */
  async function change(style: string): Promise<{ was: Json; version: Json }> {
    const [now] = await admin<{ id: string; version: number }>(`SELECT id::text AS id, version FROM "StyleRevision" WHERE "styleId" = $1 AND status = 'RELEASED'`, [style])
    const { bom } = await ok('manager', 'GET', `/product/styles/${style}/revisions/${now!.id}/bom`)
    const line = (bom.lines as Json[]).find((one) => !one.sizeDependent)!
    return (await ok('manager', 'POST', `/product/styles/${style}/save-and-use`, { revisionId: now!.id, version: now!.version, materials: { change: [{ lineId: line.id, qty: String(Number(line.qty) + 1) }] } })) as { was: Json; version: Json }
  }

  it('the Print window of the order says it and asks; with a reason it goes on, and both histories keep it', async () => {
    const id = await order()
    const { piece: first } = await started(id)
    const preview = await ok('sales', 'GET', `/production/orders/${id}/print-start`)
    expect(preview.overrideCodes).toContain('REST_WITHOUT_YES')
    expect((preview.problems as Json[]).find((problem) => problem.code === 'REST_WITHOUT_YES')).toMatchObject({ class: 'WARN', said: { en: 'The customer did not say yes to the first piece yet.' } })
    const refused = await call('sales', 'POST', printUrl(id), {})
    expect(refused.statusCode, refused.body).toBe(409)
    expect(codesOf(refused)).toContain('REST_WITHOUT_YES')
    expect(await workOf(id)).toHaveLength(1)
    await anyway('sales', printUrl(id), 'Made-up: they said yes by phone')
    for (const [type, record] of [['FirstPiece', first.id], ['SalesOrder', id]] as const) {
      const rows = await admin(`SELECT after FROM "AuditLog" WHERE "recordType" = $1 AND "recordId" = $2 AND after->'overridden'->'codes' ? 'REST_WITHOUT_YES'`, [type, record])
      expect(rows.length, type).toBeGreaterThan(0)
      expect(rows[0]!.after.overridden.reason).toBe('Made-up: they said yes by phone')
    }
  })

  it('a work order made and released by hand asks too', async () => {
    const id = await order()
    await started(id)
    const [line] = await admin<{ id: string }>(`SELECT id::text AS id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1`, [id])
    const made = await ok('manager', 'POST', '/production/work-orders', { siteId: A.siteA1, lines: [{ salesOrderLineId: line!.id }] }, 201)
    const url = `/production/work-orders/${made.workOrder.id}/release`
    const materialOverride = { reason: 'Made-up: it comes tomorrow' }
    const refused = await call('manager', 'POST', url, { version: made.workOrder.version, materialOverride })
    expect(refused.statusCode, refused.body).toBe(409)
    expect(codesOf(refused)).toContain('REST_WITHOUT_YES')
    await ok('manager', 'POST', url, { version: made.workOrder.version, materialOverride, override: { reason: 'Made-up: they said go on by phone', codes: codesOf(refused) } })
  })

  it('a refused print leaves nothing in the history of the piece', async () => {
    const id = await order()
    const { piece: first } = await started(id)
    const rows = () => admin(`SELECT id FROM "AuditLog" WHERE "recordType" = 'FirstPiece' AND "recordId" = $1`, [first.id])
    const before = (await rows()).length
    await force(`UPDATE "SalesOrder" SET status = 'CANCELLED' WHERE id = $1`, [id])
    expect((await call('manager', 'POST', `/production/orders/${id}/make-the-rest`, { override: { reason: 'Made-up: go on', codes: ['REST_WITHOUT_YES'] } })).statusCode).toBe(409)
    expect(await rows()).toHaveLength(before)
  })

  it('the yes is for the version they saw: another one asks again and says what changed; back to the same content, the yes counts again', async () => {
    const id = await order()
    const { piece: first, basket } = await started(id)
    await finish(basket.bundleId)
    await ok('sales', 'POST', `/production/one-first/${first.id}/answer`, { version: 1, answer: 'SAID_YES' })
    const style = await styleOf(id)
    const { was, version } = await change(style)
    // The customer said yes: the order does not take the new version by itself.
    const mine = (await admin<{ v: string }>(`SELECT DISTINCT "styleRevisionId"::text AS v FROM "SalesOrderLine" WHERE "orderId" = $1`, [id])).map((row) => row.v)
    expect([[was.id], [version.id]]).toContainEqual(mine)
    await force(`UPDATE "SalesOrderLine" SET "styleRevisionId" = $2 WHERE "orderId" = $1`, [id, version.id])
    // They read that it was changed since, never that the rest is made.
    expect(await told(id)).toMatchObject({ step: 'CHANGED' })
    const rest = `/production/orders/${id}/make-the-rest`
    const asked = await call('manager', 'POST', rest, {})
    expect(asked.statusCode, asked.body).toBe(409)
    expect(asked.body).toContain('override/REST_WITHOUT_YES')
    expect(asked.body).toContain(`The customer said yes to version ${was.revision}. This is version ${version.revision}`)
    // The version before is in use again: what they saw.
    await ok('manager', 'POST', `/product/styles/${style}/revisions/${was.id}/use-again`, {})
    const again = await call('manager', 'POST', rest, {})
    expect(again.body).not.toContain('REST_WITHOUT_YES')
  })

  it('the piece left the house though nobody scanned its basket to the end: it is made, it stands nowhere any more, and its answer can be written', async () => {
    const id = await order()
    const { piece: first, workOrder } = await started(id)
    expect((await rowOf(id)).firsts[0].step).toBe('MAKING')
    const shipment = newId()
    await force(`INSERT INTO "Shipment" SELECT (jsonb_populate_record(NULL::"Shipment", to_jsonb(s) || jsonb_build_object('id', $1::text, 'number', $2::text, 'status', 'SHIPPED', 'salesOrderId', $3::text))).* FROM "Shipment" s LIMIT 1`, [shipment, `SH-ONE-${run}`, id])
    await force(`INSERT INTO "ShipmentLine" SELECT (jsonb_populate_record(NULL::"ShipmentLine", to_jsonb(l) || jsonb_build_object('id', $1::text, 'shipmentId', $2::text, 'quantity', 1, 'workOrderSizeId', c.id, 'workOrderId', c."workOrderId", 'siteId', c."siteId", 'tenantId', c."tenantId"))).* FROM "ShipmentLine" l, "WorkOrderSize" c WHERE c."workOrderId" = $3 LIMIT 1`, [newId(), shipment, workOrder.id])
    await force(`UPDATE "SalesOrder" SET status = 'PARTLY_SHIPPED' WHERE id = $1`, [id])
    expect(await rowOf(id)).toMatchObject({ reason: 'FIRST_WAITS', baskets: [], firsts: [{ step: 'WAITS' }] })
    expect(await told(id)).toMatchObject({ step: 'WAITS' }) // it is with them: now they can say it
    // Nobody left it out of the order: the customer has it.
    expect((await piece(id)).another.counts).toBe('WITH_CUSTOMER')
    await ok('sales', 'POST', `/production/one-first/${first.id}/answer`, { version: 1, answer: 'SAID_YES' })
    expect((await piece(id)).step).toBe('YES')
  })

  it('they wanted a change and the piece itself was changed: the yes asks once which piece they saw, and then the rest says nothing about it', async () => {
    const id = await order()
    const { piece: first, basket } = await started(id)
    await finish(basket.bundleId)
    const answer = `/production/one-first/${first.id}/answer`
    await ok('sales', 'POST', answer, { version: 1, answer: 'CHANGE', note: 'Another lining.' })
    const { was, version } = await change(await styleOf(id))
    // The order takes the change along: they said no yes.
    expect((await admin<{ v: string }>(`SELECT DISTINCT "styleRevisionId"::text AS v FROM "SalesOrderLine" WHERE "orderId" = $1`, [id])).map((row) => row.v)).toEqual([version.id])
    expect((await piece(id)).ask.en).toContain(`The order takes version ${version.revision} now.`)
    expect((await rowOf(id)).firsts[0].ask.it).toContain(`versione ${version.revision}`)
    expect(await paths('sales', answer, { version: 2, answer: 'SAID_YES' })).toEqual(['refusal/WHICH_PIECE'])
    const rest = `/production/orders/${id}/make-the-rest`
    // A yes to the piece as it was made: the order takes another version, so the rest still asks.
    await ok('sales', 'POST', answer, { version: 2, answer: 'SAID_YES', changed: false })
    expect((await piece(id)).other.en).toContain(`said yes to version ${was.revision}`)
    expect((await call('manager', 'POST', rest, {})).body).toContain('REST_WITHOUT_YES')
    // The piece was changed too: the yes is for the version the order takes.
    await ok('sales', 'POST', answer, { version: 3, answer: 'SAID_YES', changed: true })
    expect(await piece(id)).toMatchObject({ step: 'YES', other: null, ask: null })
    expect((await call('manager', 'POST', rest, {})).body).not.toContain('REST_WITHOUT_YES')
    await anyway('manager', rest, 'Made-up: it comes tomorrow')
    expect(await admin(`SELECT id FROM "AuditLog" WHERE "recordType" = 'FirstPiece' AND "recordId" = $1 AND after ? 'restWithoutYes'`, [first.id])).toHaveLength(0)
  })

  it('the first piece is with the customer: the rest is made all the same', async () => {
    const id = await order()
    const all = await piecesOf(id)
    const { piece: first, basket } = await started(id)
    await finish(basket.bundleId)
    await ok('sales', 'POST', `/production/one-first/${first.id}/answer`, { version: 1, answer: 'SAID_YES' })
    await force(`UPDATE "SalesOrder" SET status = 'PARTLY_SHIPPED' WHERE id = $1`, [id])
    expect((await piece(id)).step).toBe('YES')
    expect((await ok('sales', 'GET', `/production/orders/${id}/print-start`)).state).toBe('READY')
    await anyway('manager', `/production/orders/${id}/make-the-rest`, 'Made-up: it comes tomorrow')
    expect((await workOf(id)).reduce((sum, row) => sum + row.pieces, 0)).toBe(all)
    // Printed once: a part-shipped order is not started twice.
    expect(await paths('sales', printUrl(id), {})).toEqual(['refusal/PRINTED'])
  })
})

describe('a wish of the customer that nobody settled, by every door that starts work', () => {
  const codesOf = (response: { readonly body: string }): string[] => ((JSON.parse(response.body) as Json).error.issues as { path: string }[]).map((issue) => issue.path)
  const asks = async (order: string, kind: string): Promise<string> => {
    const id = newId()
    await force(`INSERT INTO "OrderChangeRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, status) SELECT $1, "tenantId", "companyId", "partyId", id, $3::text::"OrderChangeRequestKind", 'OPEN' FROM "SalesOrder" WHERE id = $2`, [id, order, kind])
    return id
  }
  const settled = (request: string) => force(`UPDATE "OrderChangeRequest" SET status = 'REFUSED' WHERE id = $1`, [request])
  const REASON = 'Made-up: they take it all the same, said by phone'
  const kept = async (recordType: string, recordId: string) => (await admin(`SELECT after FROM "AuditLog" WHERE "recordType" = $1 AND "recordId" = $2 AND after->'overridden'->'codes' ? 'CUSTOMER_ASKS'`, [recordType, recordId])).map((row) => row.after.overridden.reason)

  it('"Make one first" asks: nothing is made without words, and the history keeps them', async () => {
    const id = await order()
    const pick = await pickOf(id)
    await asks(id, 'CANCEL')
    const no = await call('sales', 'POST', door(id), pick)
    expect(no.statusCode, no.body).toBe(409)
    expect(codesOf(no)).toContain('override/CUSTOMER_ASKS')
    expect(no.body).toContain('The customer asks to cancel')
    // A tick is not enough for it.
    const codes = codesOf(no).map((path) => path.slice('override/'.length))
    expect((await call('sales', 'POST', door(id), { ...pick, override: { reason: '', codes, ticked: codes } })).statusCode).toBe(400)
    expect(await workOf(id)).toEqual([])
    const { piece } = await ok('sales', 'POST', door(id), { ...pick, override: { reason: REASON, codes } }, 201)
    expect(await kept('FirstPiece', piece.id)).toEqual([REASON])
  })

  it('"Make the rest" asks', async () => {
    const id = await order()
    const { piece, basket } = await started(id)
    await finish(basket.bundleId)
    await ok('sales', 'POST', `/production/one-first/${piece.id}/answer`, { version: 1, answer: 'SAID_YES' })
    const wish = await asks(id, 'CANCEL')
    const rest = `/production/orders/${id}/make-the-rest`
    const no = await call('manager', 'POST', rest, {})
    expect(no.statusCode, no.body).toBe(409)
    expect(codesOf(no)).toContain('override/CUSTOMER_ASKS')
    expect(await workOf(id)).toHaveLength(1)
    // Answered: nothing asks any more.
    await settled(wish)
    expect((await call('manager', 'POST', rest, {})).body).not.toContain('CUSTOMER_ASKS')
  })

  it('a work order released by hand asks, one of two orders by its number, and also among many at once', async () => {
    const [id, other] = [await order(), await order()]
    const lineOf = async (one: string) => (await admin<{ id: string }>(`SELECT id::text AS id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1`, [one]))[0]!.id
    const number = (await admin<{ number: string }>(`SELECT number FROM "SalesOrder" WHERE id = $1`, [id]))[0]!.number
    const both = await call('manager', 'POST', '/production/work-orders', { siteId: A.siteA1, lines: [{ salesOrderLineId: await lineOf(id) }, { salesOrderLineId: await lineOf(other) }] })
    // Two orders of one size: one work order makes them only where the product allows it. Else each has its own.
    const { workOrder } = both.statusCode === 201 ? both.json() : await ok('manager', 'POST', '/production/work-orders', { siteId: A.siteA1, lines: [{ salesOrderLineId: await lineOf(id) }] }, 201)
    await asks(id, 'CANCEL')
    const url = `/production/work-orders/${workOrder.id}/release`
    const materialOverride = { reason: 'Made-up: it comes tomorrow' }
    const no = await call('manager', 'POST', url, { version: workOrder.version, materialOverride })
    expect(no.statusCode, no.body).toBe(409)
    expect(codesOf(no)).toContain('override/CUSTOMER_ASKS')
    expect(no.body.includes(`${number}: The customer asks to cancel`)).toBe(both.statusCode === 201)
    expect((await workOf(id)).map((row) => row.status)).toEqual(['DRAFT'])
    // Many at once: the preview says it before anybody presses, with the way on; the press releases nothing and says the same.
    const listKey = 'production.work-orders.release'
    const preview = (await ok('manager', 'POST', '/views/bulk/preview', { listKey, ids: [workOrder.id], changes: { status: 'RELEASED' } })).rows[0] as Json
    expect(preview.refusal, JSON.stringify(preview)).toMatchObject({ code: 'held' })
    expect(JSON.stringify(preview.refusal.said)).toContain('The customer asks to cancel')
    expect(JSON.stringify(preview.refusal.said)).toContain('Il cliente chiede di annullare')
    const pressed = await ok('manager', 'POST', '/views/bulk/apply', { listKey, rows: [{ id: workOrder.id, version: preview.version, changes: { status: 'RELEASED' } }] })
    expect(pressed.results[0], JSON.stringify(pressed)).toMatchObject({ ok: false, refusal: { code: 'held' } })
    expect(JSON.stringify(pressed.results[0].refusal)).toContain('The customer asks to cancel')
    expect((await workOf(id)).map((row) => row.status)).toEqual(['DRAFT'])
    await ok('manager', 'POST', url, { version: workOrder.version, materialOverride, override: { reason: REASON, codes: codesOf(no).map((path) => path.slice('override/'.length)) } })
    expect((await kept('WorkOrder', workOrder.id)).length).toBeGreaterThan(0)
  })

  it('a design the customer has not approved yet: "Make one first", a release by hand and many at once ask it too', async () => {
    const id = await order()
    const pick = await pickOf(id)
    const [so] = await admin<{ companyId: string; partyId: string }>(`SELECT "companyId", "partyId" FROM "SalesOrder" WHERE id = $1`, [id])
    await force(
      `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", status) VALUES ($1, $2, $3, 'SalesOrder', $4, $5, 'ARTWORK', 'Test: is this design right?', now() + interval '3 days', 'OPEN')`,
      [newId(), A.tenant, so!.companyId, id, so!.partyId],
    )
    const words = { en: 'The customer has not approved the design yet.', it: 'Il cliente non ha ancora approvato la grafica.' }
    const no = await call('sales', 'POST', door(id), pick)
    expect(no.statusCode, no.body).toBe(409)
    expect(codesOf(no)).toContain('override/DESIGN_WAITS')
    expect(no.body).toContain(words.en)
    expect(await workOf(id)).toEqual([])

    const [line] = await admin<{ id: string }>(`SELECT id::text AS id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1`, [id])
    const { workOrder } = await ok('manager', 'POST', '/production/work-orders', { siteId: A.siteA1, lines: [{ salesOrderLineId: line!.id }] }, 201)
    const byHand = await call('manager', 'POST', `/production/work-orders/${workOrder.id}/release`, { version: workOrder.version, materialOverride: { reason: 'Made-up: it comes tomorrow' } })
    expect(byHand.statusCode, byHand.body).toBe(409)
    expect(codesOf(byHand)).toContain('override/DESIGN_WAITS')
    const preview = (await ok('manager', 'POST', '/views/bulk/preview', { listKey: 'production.work-orders.release', ids: [workOrder.id], changes: { status: 'RELEASED' } })).rows[0] as Json
    expect(JSON.stringify(preview.refusal.said)).toContain(words.it)
  })

  it('a closed line: no first piece of it, and no other customer reads why', async () => {
    const id = await order()
    const pick = await pickOf(id)
    await force(`UPDATE "SalesOrderLine" SET "closedShortQuantity" = quantity, "closedShortAt" = now(), "closedShortById" = $2, "closeShortReason" = 'Test: they do not want it' WHERE "orderId" = $1`, [id, newId()])
    const no = await call('sales', 'POST', door(id), pick)
    expect(no.statusCode, no.body).toBe(409)
    expect(codesOf(no)).toEqual(['refusal/NOTHING_OPEN'])
    expect(await workOf(id)).toEqual([])
  })
})

/** The lines of an order with their colour and their pieces. */
const linesOf = (id: string) => admin<{ id: string; colour: string; pieces: number }>(`SELECT l.id::text AS id, l."colourwayId"::text AS colour, (SELECT sum(s.quantity)::int FROM "SalesOrderLineSize" s WHERE s."lineId" = l.id) AS pieces FROM "SalesOrderLine" l WHERE l."orderId" = $1 ORDER BY l.seq`, [id])

describe('an order in several colours: a first piece speaks for its own', () => {
  const madeOf = async (lineIds: readonly string[]) => (await admin<{ n: number }>(`SELECT coalesce(sum(c.quantity), 0)::int AS n FROM "WorkOrderSize" c JOIN "WorkOrder" w ON w.id = c."workOrderId" WHERE c."salesOrderLineId" = ANY($1::uuid[]) AND w.status NOT IN ('CANCELLED', 'DRAFT')`, [lineIds]))[0]!.n
  /** Passes what the seed's stock is short of, and nothing else. */
  async function go(url: string, body: Json = {}, may: readonly string[] = ['MATERIAL']): Promise<Json> {
    const first = await call('sales', 'POST', url, body)
    if (first.statusCode < 300) return first.json()
    // What waits for its yes is a line to read, never one to pass.
    const codes = [...new Set(((first.json() as Json).error.issues as { path: string }[]).map((issue) => issue.path.split('/').at(-1)!))].filter((code) => code !== 'FIRST_YES_WAITS')
    expect(codes.filter((code) => !may.includes(code)), first.body).toEqual([])
    const words = { reason: 'Made-up: it comes tomorrow' }
    return ok('sales', 'POST', url, { ...body, ...(url.endsWith('print-and-start') ? { materialReason: words.reason } : {}), override: { ...words, codes } })
  }

  it('the others start with the print, it says what waits; the yes then starts exactly the rest, though the order is printed', async () => {
    const id = await order('CONFIRMED', { whole: true })
    const lines = await linesOf(id)
    const { piece, basket } = await started(id)
    const read = await ok('sales', 'GET', door(id))
    const mine = lines.filter((line) => line.colour === lines.find((one) => one.id === read.piece.salesOrderLineId)!.colour)
    const others = lines.filter((line) => !mine.includes(line))
    expect(others.length).toBeGreaterThan(0)
    const count = (some: typeof lines) => some.reduce((sum, line) => sum + line.pieces, 0)
    // One of another colour can be made first too.
    expect(read).toMatchObject({ refusal: null, pieces: [{ id: piece.id }] })
    expect((read.lines as Json[]).map((line) => line.salesOrderLineId).sort()).toEqual(others.map((line) => line.id).sort())
    await finish(basket.bundleId)
    expect(await rowOf(id)).toMatchObject({ others: count(others), firsts: [{ id: piece.id, step: 'WAITS' }] })

    // The window says which pieces do not start; it asks nothing about them.
    const preview = await ok('sales', 'GET', `/production/orders/${id}/print-start`)
    expect(preview.overrideCodes).not.toContain('REST_WITHOUT_YES')
    expect((preview.problems as Json[]).filter((problem) => problem.code === 'FIRST_YES_WAITS').map((problem) => problem.params.count).reduce((sum, some) => sum + some, 0)).toBe(count(mine) - 1)
    expect((preview.baskets.lines as Json[]).map((line) => line.salesOrderLineId).sort()).toEqual(others.map((line) => line.id).sort())
    const print = await go(`/production/orders/${id}/print-and-start`)
    expect([await madeOf(others.map((line) => line.id)), await madeOf(mine.map((line) => line.id))]).toEqual([count(others), 1])
    expect(await rowOf(id)).toMatchObject({ others: 0, firsts: [{ id: piece.id, step: 'WAITS' }] })
    // The order's window is done; what waits is asked for by its own press only.
    expect(await paths('sales', `/production/orders/${id}/print-and-start`, {})).toEqual(['refusal/PRINTED'])
    expect(await paths('sales', `/production/orders/${id}/make-the-rest`, { override: { reason: 'Made-up: it comes tomorrow', codes: ['MATERIAL'] } })).toEqual(['override/REST_WITHOUT_YES'])

    await ok('sales', 'POST', `/production/one-first/${piece.id}/answer`, { version: 1, answer: 'SAID_YES' })
    const rest = await go(`/production/orders/${id}/make-the-rest`)
    expect(await madeOf(mine.map((line) => line.id))).toBe(count(mine))
    expect(rest.baskets).toBe(count(mine) - 1)
    expect((await rowOf(id)).firsts).toEqual([])
    // Each part has its own papers.
    const cards = async (printId: string) => ((await ok('sales', 'GET', `/production/orders/${id}/print-sheet?printId=${printId}`)).cards as Json[]).length
    expect([await cards(print.printId), await cards(rest.printId)]).toEqual([count(others), count(mine) - 1])
    expect(await paths('sales', `/production/orders/${id}/make-the-rest`, {})).toEqual(['refusal/PRINTED'])
  })

  it('two first pieces, one yes: only its own rest starts; the other goes on waiting; without its yes it starts with a reason', async () => {
    const id = await order('CONFIRMED', { whole: true })
    const lines = await linesOf(id)
    const one = await started(id)
    const two = await started(id)
    const pieces = (await ok('sales', 'GET', door(id))).pieces as Json[]
    expect(new Set(pieces.map((piece) => piece.id))).toEqual(new Set([one.piece.id, two.piece.id]))
    for (const { basket } of [one, two]) await finish(basket.bundleId)
    const lineOf = (pieceId: string) => pieces.find((piece) => piece.id === pieceId)!.salesOrderLineId as string
    const same = (lineId: string) => lines.filter((line) => line.colour === lines.find((other) => other.id === lineId)!.colour).map((line) => line.id)
    await ok('sales', 'POST', `/production/one-first/${two.piece.id}/answer`, { version: 1, answer: 'SAID_YES' })
    expect((await rowOf(id)).firsts.map((first: Json) => [first.id, first.step])).toEqual([[one.piece.id, 'WAITS'], [two.piece.id, 'YES']])
    await go(`/production/orders/${id}/make-the-rest`)
    expect(await madeOf(same(lineOf(one.piece.id)))).toBe(1)
    expect((await rowOf(id)).firsts.map((first: Json) => first.id)).toEqual([one.piece.id])
    await go(`/production/orders/${id}/make-the-rest`, { withoutYes: true }, ['MATERIAL', 'REST_WITHOUT_YES'])
    expect((await rowOf(id)).firsts).toEqual([])
    expect((await workOf(id)).reduce((sum, row) => sum + row.pieces, 0)).toBe(await piecesOf(id))
  })

  it('one colour is started and the first piece of the other left the house: a new version reaches what waits, with its picked way; what was started keeps its own', async () => {
    const id = await order('CONFIRMED', { whole: true })
    const lines = await linesOf(id)
    const { piece, basket } = await started(id)
    await finish(basket.bundleId)
    const [waits] = await admin<{ line: string; style: string; colour: string; version: string }>(`SELECT l.id::text AS line, l."styleId"::text AS style, l."colourwayId"::text AS colour, l."styleRevisionId"::text AS version FROM "SalesOrderLine" l JOIN "FirstPiece" f ON f."salesOrderLineId" = l.id WHERE f.id = $1`, [piece.id])
    const mine = lines.filter((line) => line.colour === waits!.colour).map((line) => line.id)
    const others = lines.filter((line) => line.colour !== waits!.colour).map((line) => line.id)
    const versionsOf = async (ids: readonly string[]) => (await admin<{ v: string }>(`SELECT DISTINCT "styleRevisionId"::text AS v FROM "SalesOrderLine" WHERE id = ANY($1::uuid[])`, [ids])).map((row) => row.v)
    // Sales picked a way of the product for the line that waits.
    const way = newId()
    await force(`INSERT INTO "StyleRoute" ("id", "tenantId", "companyId", "styleId", "revisionId", "name", "kind", "seq", "updatedAt") SELECT $1, "tenantId", "companyId", id, $3, 'Made-up way', 'MODEL', 1, now() FROM "Style" WHERE id = $2`, [way, waits!.style, waits!.version])
    await force(`INSERT INTO "SalesOrderLineRoute" ("id", "tenantId", "companyId", "partyId", "salesOrderId", "salesOrderLineId", "styleRouteId", "pickedAt", "updatedAt") SELECT $2, "tenantId", "companyId", "partyId", "orderId", id, $3, now(), now() FROM "SalesOrderLine" WHERE id = $1`, [mine[0], newId(), way])
    await go(`/production/orders/${id}/print-and-start`)
    await force(`UPDATE "SalesOrder" SET status = 'PARTLY_SHIPPED' WHERE id = $1`, [id])

    const url = `/product/styles/${waits!.style}`
    const [used] = await admin<{ id: string; version: number }>(`SELECT id::text AS id, version FROM "StyleRevision" WHERE "styleId" = $1 AND status = 'RELEASED'`, [waits!.style])
    const material = ((await ok('manager', 'GET', `${url}/revisions/${used!.id}/bom`)).bom.lines as Json[]).find((line) => !line.sizeDependent)!
    const answer = await ok('manager', 'POST', `${url}/save-and-use`, { revisionId: used!.id, version: used!.version, materials: { change: [{ lineId: material.id, qty: String(Number(material.qty) + 1) }] } })
    expect((answer.ordersStayed as Json[]).find((one) => one.id === id)).toBeUndefined()
    expect(await versionsOf(mine)).toEqual([answer.version.id])
    expect(await versionsOf(others)).toEqual([used!.id])
    // Its way is the one of the same name, of the new version.
    expect(await admin(`SELECT r."revisionId"::text AS v, r.name FROM "SalesOrderLineRoute" p JOIN "StyleRoute" r ON r.id = p."styleRouteId" WHERE p."salesOrderLineId" = $1`, [mine[0]])).toEqual([{ v: answer.version.id, name: 'Made-up way' }])
    // The database holds the same line: what was started takes no other version, also when somebody asks it directly.
    await expect(admin(`UPDATE "SalesOrderLine" SET "styleRevisionId" = $2 WHERE id = $1`, [others[0], answer.version.id])).rejects.toThrow(/its lines change only/)
    await expect(admin(`UPDATE "SalesOrderLine" SET "description" = 'Made-up' WHERE id = $1`, [mine[0]])).rejects.toThrow(/its lines change only/)

    await go(`/production/orders/${id}/make-the-rest`, { withoutYes: true }, ['MATERIAL', 'REST_WITHOUT_YES'])
    expect((await admin<{ v: string }>(`SELECT DISTINCT w."styleRevisionId"::text AS v FROM "WorkOrder" w JOIN "WorkOrderSize" c ON c."workOrderId" = w.id WHERE c."salesOrderLineId" = ANY($1::uuid[]) AND w.id <> (SELECT "workOrderId" FROM "FirstPiece" WHERE id = $2)`, [mine, piece.id])).map((row) => row.v)).toEqual([answer.version.id])
    await expect(admin(`UPDATE "SalesOrderLine" SET "styleRevisionId" = $2 WHERE id = $1`, [mine[0], used!.id])).rejects.toThrow(/its lines change only/)
  })

  it('"Take back the print": the first piece is no part of it, started or not; one press takes back one print, the last one or its own', async () => {
    const id = await order('CONFIRMED', { whole: true })
    const back = `/production/orders/${id}/print-start/take-back`
    const { piece, basket } = await started(id)
    const firstWork = (await admin<{ w: string }>(`SELECT "workOrderId"::text AS w FROM "FirstPiece" WHERE id = $1`, [piece.id]))[0]!.w
    const floor = async () => (await admin<{ id: string; status: string; baskets: number }>(`SELECT DISTINCT w.id::text AS id, w.status::text AS status, (SELECT count(*)::int FROM "Bundle" b WHERE b."workOrderId" = w.id AND b.status = 'ACTIVE') AS baskets FROM "WorkOrder" w JOIN "WorkOrderSize" c ON c."workOrderId" = w.id JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE l."orderId" = $1 AND w.status <> 'CANCELLED'`, [id]))
    const stateOf = async () => (await admin<{ status: string }>(`SELECT status::text AS status FROM "SalesOrder" WHERE id = $1`, [id]))[0]!.status
    await force(`UPDATE "SalesOrder" SET status = 'IN_PRODUCTION' WHERE id = $1`, [id]) // the worker does it when a work order is released; none runs here

    // Nobody touched the first piece yet: it stays all the same, and so does the order's step.
    const wrong = await go(`/production/orders/${id}/print-and-start`)
    expect((await floor()).length).toBeGreaterThan(1)
    expect(await ok('sales', 'POST', back, { printId: wrong.printId })).toMatchObject({ baskets: wrong.baskets })
    expect(await floor()).toEqual([{ id: firstWork, status: 'RELEASED', baskets: 1 }])
    expect(await stateOf()).toBe('IN_PRODUCTION')
    expect((await ok('sales', 'GET', door(id))).pieces).toMatchObject([{ id: piece.id, mayTakeBack: true }])

    // The piece is through its steps: it does not stand in the way of the other colour's print either.
    await finish(basket.bundleId)
    const black = await go(`/production/orders/${id}/print-and-start`)
    expect(await paths('sales', `/production/one-first/${piece.id}/undo`, {})).toEqual(['refusal/PRINTED'])
    expect((await ok('sales', 'GET', door(id))).pieces).toMatchObject([{ id: piece.id, mayTakeBack: false }])
    await ok('sales', 'POST', `/production/one-first/${piece.id}/answer`, { version: 1, answer: 'SAID_YES' })
    const white = await go(`/production/orders/${id}/make-the-rest`)
    const all = (await floor()).length

    // The last press, by its own name: the other colour goes on, the order is printed, and the rest can be made again.
    expect(await ok('sales', 'POST', back, { printId: white.printId })).toMatchObject({ baskets: white.baskets })
    expect((await floor()).length).toBeLessThan(all)
    expect((await call('sales', 'GET', `/production/orders/${id}/print-sheet?printId=${black.printId}`)).statusCode).toBe(200)
    expect((await call('sales', 'GET', `/production/orders/${id}/print-sheet?printId=${white.printId}`)).statusCode).toBe(404)
    expect(await paths('sales', `/production/orders/${id}/print-and-start`, {})).toEqual(['refusal/PRINTED'])
    expect((await ok('sales', 'GET', door(id))).pieces).toMatchObject([{ id: piece.id, step: 'YES' }])
    expect((await call('sales', 'POST', back, { printId: white.printId })).statusCode).toBe(409)
    const again = await go(`/production/orders/${id}/make-the-rest`)

    // By the order's own "Take back…": the last one first, then the one before; then nothing of a print stands, and the piece is still there.
    const acts = async () => ((await ok('sales', 'GET', `/sales/orders/${id}/take-backs`)).acts as Json[]).filter((act) => act.kind === 'PRINT').length
    expect(await acts()).toBe(1)
    expect(await ok('sales', 'POST', back, {})).toMatchObject({ baskets: again.baskets })
    expect(await acts()).toBe(1)
    expect(await ok('sales', 'POST', back, {})).toMatchObject({ baskets: black.baskets })
    expect(await acts()).toBe(0)
    expect((await floor()).map((row) => row.id)).toEqual([firstWork])
    expect(await stateOf()).toBe('IN_PRODUCTION')
    // The confirm does not go back over a piece that is made.
    const confirm = await call('sales', 'POST', `/sales/orders/${id}/confirm/take-back`, { reason: 'Made-up: they do not want it' })
    expect([confirm.statusCode, ((confirm.json() as Json).error.issues as Json[]).map((issue) => issue.path)]).toEqual([409, [`stands/WorkOrder/${firstWork}`]])
  })

  it('the other colour was printed, the one that waited was released by hand since: "Take back the print" takes back what it started, and nothing else', async () => {
    const id = await order('CONFIRMED', { whole: true })
    const lines = await linesOf(id)
    const { piece, basket } = await started(id)
    await finish(basket.bundleId)
    const print = await go(`/production/orders/${id}/print-and-start`)
    const [own] = await admin<{ line: string; colour: string }>(`SELECT l.id::text AS line, l."colourwayId"::text AS colour FROM "FirstPiece" f JOIN "SalesOrderLine" l ON l.id = f."salesOrderLineId" WHERE f.id = $1`, [piece.id])
    const waits = lines.filter((line) => line.colour === own!.colour)
    const { workOrder } = await ok('manager', 'POST', '/production/work-orders', { lines: [{ salesOrderLineId: own!.line }] }, 201)
    const url = `/production/work-orders/${workOrder.id}/release`
    const body = { version: workOrder.version, materialOverride: { reason: 'Made-up: the rest comes tomorrow' } }
    const asked = await call('manager', 'POST', url, body)
    if (asked.statusCode !== 200) await ok('manager', 'POST', url, { ...body, override: { reason: 'Made-up: they said yes by phone', codes: ((asked.json() as Json).error.issues as Json[]).map((issue) => String(issue.path).slice('override/'.length)) } })
    // The order's list says which part goes back; one press, without naming the print.
    const [act] = ((await ok('sales', 'GET', `/sales/orders/${id}/take-backs`)).acts as Json[]).filter((one) => one.kind === 'PRINT')
    expect(act).toMatchObject({ print: { id: print.printId, of: [expect.stringContaining(' · ')] }, door: { stands: [] } })
    expect(await ok('sales', 'POST', `/production/orders/${id}/print-start/take-back`, {})).toMatchObject({ baskets: print.baskets })
    const alive = await admin<{ id: string; line: string }>(`SELECT DISTINCT w.id::text AS id, c."salesOrderLineId"::text AS line FROM "WorkOrder" w JOIN "WorkOrderSize" c ON c."workOrderId" = w.id JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE l."orderId" = $1 AND w.status NOT IN ('CANCELLED', 'DRAFT')`, [id])
    expect(alive.map((row) => row.id)).toContain(workOrder.id)
    expect(alive.every((row) => waits.some((line) => line.id === row.line))).toBe(true)
  })

  it('the confirm takes back every print of the order, when nothing of it was started', async () => {
    const id = await order('CONFIRMED', { whole: true })
    const { piece, basket } = await started(id)
    await finish(basket.bundleId)
    await go(`/production/orders/${id}/print-and-start`)
    await ok('sales', 'POST', `/production/one-first/${piece.id}/answer`, { version: 1, answer: 'SAID_YES' })
    await go(`/production/orders/${id}/make-the-rest`)
    // The piece itself was cancelled: only prints are left.
    await force(`UPDATE "WorkOrder" SET status = 'CANCELLED', "cancelledAt" = now(), "cancelReason" = 'Made-up' WHERE id = (SELECT "workOrderId" FROM "FirstPiece" WHERE id = $1)`, [piece.id])
    expect(await ok('sales', 'POST', `/sales/orders/${id}/confirm/take-back`, { reason: 'Made-up: they do not want it' })).toMatchObject({ printTakenBack: true })
    expect(await admin(`SELECT count(*)::int AS n FROM "OrderPrint" p WHERE p."salesOrderId" = $1 AND p.kind = 'FIRST' AND NOT EXISTS (SELECT 1 FROM "OrderPrint" b WHERE b."takesBackId" = p.id)`, [id])).toEqual([{ n: 0 }])
    expect((await workOf(id)).filter((row) => row.status !== 'CANCELLED')).toEqual([])
  })

  it('printed, and the other piece of the colour that waits was taken back: one can be made first again', async () => {
    const id = await order('CONFIRMED', { whole: true })
    const one = await started(id)
    await finish(one.basket.bundleId)
    await ok('sales', 'POST', `/production/one-first/${one.piece.id}/answer`, { version: 1, answer: 'CHANGE', note: 'Made-up: a longer zip' })
    const read = (await ok('sales', 'GET', door(id))).pieces[0] as Json
    const other = (read.another.lines as Json[]).flatMap((line) => (line.sizes as Json[]).map((size) => ({ salesOrderLineId: line.salesOrderLineId, size: size.size, open: size.open }))).find((one) => one.open > 0)!
    const body = { salesOrderLineId: other.salesOrderLineId, size: other.size, another: { pieceId: one.piece.id, old: 'COUNTS' } }
    const first = await call('sales', 'POST', door(id), body)
    const two = first.statusCode === 201 ? (first.json() as Json) : await ok('sales', 'POST', door(id), { ...body, override: { reason: 'Made-up: one more', codes: ((first.json() as Json).error.issues as Json[]).map((issue) => String(issue.path).slice('override/'.length)) } }, 201)
    await ok('sales', 'POST', `/production/one-first/${two.piece.id}/undo`, {})
    await go(`/production/orders/${id}/print-and-start`)
    const now = await ok('sales', 'GET', door(id))
    expect(now.refusal).toBeNull()
    expect((now.lines as Json[]).length).toBeGreaterThan(0)
    expect((await started(id)).piece.id).not.toBe(two.piece.id)
  })
})

describe('one prepared work order that makes two orders', () => {
  const cellOf = async (id: string, not: string | null = null) => (await admin<{ line: string; size: string; quantity: number }>(`SELECT s."lineId"::text AS line, s.size, s.quantity FROM "SalesOrderLineSize" s JOIN "SalesOrderLine" l ON l.id = s."lineId" WHERE l."orderId" = $1 AND s.quantity > 0 AND s.size IS DISTINCT FROM $2 ORDER BY l.seq, s.id LIMIT 1`, [id, not]))[0]!
  const made = (id: string) => admin<{ id: string; status: string; size: string; quantity: number; from: string | null }>(`SELECT w.id::text AS id, w.status::text AS status, c.size, c.quantity, w."splitFromId"::text AS "from" FROM "WorkOrder" w JOIN "WorkOrderSize" c ON c."workOrderId" = w.id JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE l."orderId" = $1 AND w.status <> 'CANCELLED' ORDER BY w.number, c.size`, [id])
  /** One draft for a size of each, as the plan makes it; the other order's customer has a wish that nobody answered. */
  async function shared(mine: string, other: string, wish = true): Promise<{ draft: string; number: string; otherCell: Json }> {
    const own = await cellOf(mine)
    const theirs = await cellOf(other, own.size)
    const { workOrder } = await ok('manager', 'POST', '/production/work-orders', { lines: [own, theirs].map((cell) => ({ salesOrderLineId: cell.line, sizes: [{ size: cell.size, quantity: cell.quantity }] })) }, 201)
    if (wish) await force(`INSERT INTO "OrderChangeRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, status) SELECT $2, "tenantId", "companyId", "partyId", id, 'CANCEL', 'OPEN' FROM "SalesOrder" WHERE id = $1`, [other, newId()])
    return { draft: workOrder.id, number: workOrder.number, otherCell: theirs }
  }
  const untouched = async (other: string, draft: string, cell: Json) => {
    expect(await made(other)).toEqual([{ id: draft, status: 'DRAFT', size: cell.size, quantity: cell.quantity, from: null }])
    expect(await admin(`SELECT o.status::text AS status, (SELECT count(*)::int FROM "OrderPrint" p WHERE p."salesOrderId" = o.id) AS prints, (SELECT count(*)::int FROM "Bundle" b WHERE b."workOrderId" = $2) AS baskets FROM "SalesOrder" o WHERE o.id = $1`, [other, draft])).toEqual([{ status: 'CONFIRMED', prints: 0, baskets: 0 }])
  }
  const go = async (session: string, url: string, body: Json = {}): Promise<Json> => {
    const first = await call(session, 'POST', url, body)
    if (first.statusCode < 300) return first.json()
    const codes = [...new Set(((first.json() as Json).error.issues as { path: string }[]).map((issue) => issue.path.split('/').at(-1)!))]
    // The wish of the other order is no question of this one.
    expect(codes, first.body).not.toContain('CUSTOMER_ASKS')
    const words = 'Made-up: it comes tomorrow'
    return ok(session, 'POST', url, { ...body, ...(url.endsWith('print-and-start') ? { materialReason: words } : {}), override: { reason: words, codes } })
  }

  it('"Print and start" starts its own order only: the other one stays prepared as it was, and both histories say it', async () => {
    const [mine, other] = [await order(), await order()]
    const { draft, number, otherCell } = await shared(mine, other)
    const all = await piecesOf(mine)
    // The window says it before the press. Looking writes nothing: the draft is whole.
    expect((await ok('sales', 'GET', `/production/orders/${mine}/print-start`)).dividedFrom).toEqual([number])
    expect((await made(mine)).map((row) => row.id)).toEqual([draft])

    const print = await go('sales', `/production/orders/${mine}/print-and-start`)
    await untouched(other, draft, otherCell)
    const started = await made(mine)
    expect(started.every((row) => row.status === 'RELEASED' && row.id !== draft)).toBe(true)
    expect(started.reduce((sum, row) => sum + row.quantity, 0)).toBe(all)
    expect(started.filter((row) => row.from === draft)).toHaveLength(1)
    const [kept] = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE action = 'production.printAndStart' AND "recordId" = $1`, [mine])
    expect(kept!.after.divided).toHaveLength(1)
    expect(await admin(`SELECT 1 AS one FROM "AuditLog" WHERE "recordType" = 'WorkOrder' AND "recordId" = $1 AND after ? 'splitTo'`, [draft])).toHaveLength(1)
    // Its own print asks its own wish; and the first one goes back without touching it.
    expect(await paths('sales', `/production/orders/${other}/print-and-start`, {})).toContain('problem/CUSTOMER_ASKS')
    expect(await ok('sales', 'POST', `/production/orders/${mine}/print-start/take-back`, { printId: print.printId })).toMatchObject({ baskets: print.baskets })
    await untouched(other, draft, otherCell)
  })

  it('on hold: no print starts any of it, and it is not divided', async () => {
    const [mine, other] = [await order(), await order()]
    const { draft, otherCell } = await shared(mine, other)
    await force(`UPDATE "WorkOrder" SET status = 'ON_HOLD', "heldFromStatus" = 'DRAFT', "heldAt" = now(), "holdReason" = 'Made-up: the customer asked to wait' WHERE id = $1`, [draft])
    const before = await made(mine)
    const url = `/production/orders/${mine}/print-and-start`
    const first = await call('sales', 'POST', url, {})
    expect(first.statusCode, first.body).toBe(409)
    const codes = [...new Set(((first.json() as Json).error.issues as { path: string }[]).map((issue) => issue.path.split('/').at(-1)!))]
    expect(codes).toContain('HOLDS')
    // Nor with a reason for everything it says.
    expect((await call('sales', 'POST', url, { materialReason: 'Made-up: now', override: { reason: 'Made-up: now', codes } })).statusCode).toBe(409)
    expect(await made(mine)).toEqual(before)
    expect(await made(other)).toEqual([{ id: draft, status: 'ON_HOLD', size: otherCell.size, quantity: otherCell.quantity, from: null }])
  })

  it('two people print the two orders at the same moment: both start, each piece once, and no work order makes both', async () => {
    const [mine, other] = [await order(), await order()]
    await shared(mine, other, false)
    const all = [await piecesOf(mine), await piecesOf(other)]
    await Promise.all([mine, other].map((id) => go('sales', `/production/orders/${id}/print-and-start`)))
    const [own, theirs] = [await made(mine), await made(other)]
    expect([...own, ...theirs].every((row) => row.status === 'RELEASED')).toBe(true)
    expect([own, theirs].map((rows) => rows.reduce((sum, row) => sum + row.quantity, 0))).toEqual(all)
    expect(own.filter((row) => theirs.some((one) => one.id === row.id))).toEqual([])
  })

  it('"Make the rest" the same', async () => {
    const [mine, other] = [await order(), await order()]
    const { piece, basket } = await started(mine)
    await finish(basket.bundleId)
    await ok('sales', 'POST', `/production/one-first/${piece.id}/answer`, { version: 1, answer: 'SAID_YES' })
    const [open] = await admin<{ line: string; size: string; quantity: number }>(`SELECT s."lineId"::text AS line, s.size, s.quantity FROM "SalesOrderLineSize" s JOIN "SalesOrderLine" l ON l.id = s."lineId" WHERE l."orderId" = $1 AND s.size <> (SELECT size FROM "FirstPiece" WHERE id = $2) ORDER BY s.id LIMIT 1`, [mine, piece.id])
    const theirs = await cellOf(other, open!.size)
    const { workOrder } = await ok('manager', 'POST', '/production/work-orders', { lines: [open!, theirs].map((cell) => ({ salesOrderLineId: cell.line, sizes: [{ size: cell.size, quantity: cell.quantity }] })) }, 201)
    await go('sales', `/production/orders/${mine}/make-the-rest`)
    await untouched(other, workOrder.id, theirs)
    expect((await made(mine)).reduce((sum, row) => sum + row.quantity, 0)).toBe(await piecesOf(mine))
  })
})

describe('who hears what the customer says', () => {
  const WHO = ['sales', 'manager', 'designer', 'onlyP2'] as const
  const idOfSession = (name: string) => (SESSIONS[name] as { actorId: string }).actorId
  const [rule] = FIRST_PIECE_RULES
  /** The rule on the events the app wrote, asked for these four people. */
  const heard = async (payload: Json) =>
    callerFor(database, systemContext(A.tenant, `one-first-${newId()}`)).withClient((client) =>
      client.$transaction(async (tx) => {
        const context = { ...ruleContext(tx, A.tenant, new Date()), people: async () => WHO.map(idOfSession), reader: async (userId: string) => ({ actor: actorOf(completeContext(SESSIONS[WHO.find((name) => idOfSession(name) === userId)!]!, newId())) }) as never }
        return { drafts: await rule!.drafts(context, payload), settles: await rule!.settles!(context, payload) }
      }),
    )
  const events = async (id: string) => (await admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE type = 'production.first_piece_answered' AND payload->>'salesOrderId' = $1 ORDER BY "occurredAt", id`, [id])).map((row) => row.payload)

  it('who prints the rest, never who wrote it, never another customer’s person; an answer taken back takes the notice away', async () => {
    const id = await order()
    const { piece, basket } = await started(id)
    await finish(basket.bundleId)
    await ok('sales', 'POST', `/production/one-first/${piece.id}/answer`, { version: 1, answer: 'SAID_YES' })
    const [yes] = await events(id)
    expect(yes).toMatchObject({ firstPieceId: piece.id, answer: 'SAID_YES' })
    const { drafts, settles } = await heard(yes!)
    expect(drafts.map((draft) => [draft.userId, draft.messageKey, draft.anchor, draft.record.id])).toEqual([[idOfSession('manager'), 'notifications.production.firstYes', `first:${piece.id}`, id]])
    expect(settles).toEqual([])
    const [draft] = drafts
    await force(`INSERT INTO "Notification" (id, "tenantId", "userId", "companyId", category, "eventType", "eventId", "recordType", "recordId", "recordLabel", anchor, "messageKey", params, "createdAt") VALUES ($1, $2, $3, $4, 'ASSIGNMENT', 'production.first_piece_answered', $5, 'SalesOrder', $6, 'SO', $7, $8, $9, now())`, [newId(), A.tenant, draft!.userId, draft!.companyId, newId(), id, draft!.anchor, draft!.messageKey, JSON.stringify(draft!.params)])
    // Its own notice stays; the next answer takes it away.
    expect((await heard(yes!)).settles).toEqual([])
    await ok('sales', 'POST', `/production/one-first/${piece.id}/answer`, { version: 2, answer: 'MAKING' })
    const after = await heard((await events(id)).at(-1)!)
    expect([after.drafts, after.settles.length]).toEqual([[], 1])
  })
})

describe('another first piece in place of the one that is there', () => {
  /** Another one, passing what may be passed. */
  async function another(id: string, body: Json): Promise<Json> {
    const first = await call('sales', 'POST', door(id), body)
    if (first.statusCode === 201) return first.json()
    const codes = ((first.json() as Json).error.issues as { path: string }[]).map((issue) => issue.path)
    expect(codes.every((path) => path.startsWith('override/')), first.body).toBe(true)
    return ok('sales', 'POST', door(id), { ...body, override: { reason: 'Made-up: another one to show', codes: codes.map((path) => path.slice('override/'.length)) } }, 201)
  }

  it('after a change: the old one leaves the order with its work, the new one takes its place, and the count of the order is whole', async () => {
    const id = await order()
    const all = await piecesOf(id)
    const { piece: first, workOrder, basket } = await started(id)
    const pick = { salesOrderLineId: (await ok('sales', 'GET', door(id))).piece.salesOrderLineId, size: (await ok('sales', 'GET', door(id))).piece.size }
    await finish(basket.bundleId)
    await ok('sales', 'POST', `/production/one-first/${first.id}/answer`, { version: 1, answer: 'CHANGE', note: 'Another leather.' })
    // Without saying so, one of the line is made first already.
    expect(await paths('sales', door(id), pick)).toEqual(['refusal/ONE_ALREADY'])
    expect((await ok('sales', 'GET', door(id))).piece.another).toMatchObject({ may: true, counts: null })
    const next = await another(id, { ...pick, another: { pieceId: first.id, old: 'OUT' } })
    expect(next.piece.id).not.toBe(first.id)
    const work = await workOf(id)
    expect(work.find((row) => row.id === workOrder.id)).toMatchObject({ status: 'CANCELLED' })
    expect(work.filter((row) => row.status !== 'CANCELLED').map((row) => row.pieces)).toEqual([1])
    const [old] = await admin(`SELECT state::text AS state, note FROM "FirstPiece" WHERE id = $1`, [first.id])
    expect(old).toEqual({ state: 'REPLACED', note: 'Another leather.' })
    // It is over: no answer, no way out of it, and the order knows only the new one.
    expect(await paths('sales', `/production/one-first/${first.id}/answer`, { version: 3, answer: 'MAKING' })).toEqual(['refusal/REPLACED'])
    await expect(admin(`UPDATE "FirstPiece" SET state = 'MAKING', note = NULL, "answeredAt" = NULL, "answeredById" = NULL WHERE id = $1`, [first.id])).rejects.toThrow(/it is final/)
    const now = await ok('sales', 'GET', door(id))
    expect(now.piece).toMatchObject({ id: next.piece.id, step: 'MAKING' })
    expect(now.piece.another.lines[0].speaksFor).toBe(all - 1)
  })

  it('a change on the black one still asks when the red one has its yes: each product and colour is asked for its own', async () => {
    const id = await order('CONFIRMED', { whole: true })
    const black = await started(id)
    const first = (await ok('sales', 'GET', door(id))).pieces.find((piece: Json) => piece.id === black.piece.id) as Json
    await finish(black.basket.bundleId)
    await ok('sales', 'POST', `/production/one-first/${black.piece.id}/answer`, { version: 1, answer: 'CHANGE', note: 'A softer lining.' })
    const instead = await another(id, { salesOrderLineId: first.salesOrderLineId, size: first.size, another: { pieceId: black.piece.id, old: 'OUT' } })
    await ok('sales', 'POST', `/production/one-first/${instead.piece.id}/undo`, {})
    // Now one of the other colour is made first, and they say yes to it.
    const offer = await ok('sales', 'GET', door(id))
    const colours = new Map((await linesOf(id)).map((line) => [line.id, line.colour]))
    const other = [...colours].find(([lineId, colour]) => colour !== colours.get(first.salesOrderLineId) && (offer.lines as Json[]).some((line) => line.salesOrderLineId === lineId))![0]
    const made = await another(id, { salesOrderLineId: other, size: (offer.lines as Json[]).find((line) => line.salesOrderLineId === other)!.sizes[0].size })
    await finish((await admin<{ id: string }>('SELECT b.id::text AS id FROM "Bundle" b JOIN "FirstPiece" f ON f."workOrderId" = b."workOrderId" WHERE f.id = $1', [made.piece.id]))[0]!.id)
    await ok('sales', 'POST', `/production/one-first/${made.piece.id}/answer`, { version: 1, answer: 'SAID_YES' })
    const preview = await ok('sales', 'GET', `/production/orders/${id}/print-start`)
    const waits = (preview.problems as Json[]).filter((problem) => problem.code === 'FIRST_YES_WAITS' || problem.code === 'REST_WITHOUT_YES')
    expect(waits.length).toBeGreaterThan(0)
    expect((preview.baskets.lines as Json[]).map((line) => colours.get(line.salesOrderLineId))).not.toContain(colours.get(first.salesOrderLineId))
  })

  it('another one that is taken back again gives nobody a yes: what they said still asks at the print; the rest started, a piece is not taken back', async () => {
    const id = await order()
    const { piece: first, basket } = await started(id)
    const { salesOrderLineId, size } = (await ok('sales', 'GET', door(id))).piece as Json
    await finish(basket.bundleId)
    await ok('sales', 'POST', `/production/one-first/${first.id}/answer`, { version: 1, answer: 'CHANGE', note: 'Another leather.' })
    const next = await another(id, { salesOrderLineId, size, another: { pieceId: first.id, old: 'OUT' } })
    await ok('sales', 'POST', `/production/one-first/${next.piece.id}/undo`, {})
    const preview = await ok('sales', 'GET', `/production/orders/${id}/print-start`)
    expect((preview.problems as Json[]).find((problem) => problem.code === 'REST_WITHOUT_YES')).toMatchObject({ said: { en: expect.stringContaining('“Another leather.”'), it: expect.stringContaining('“Another leather.”') } })
    const refused = await call('sales', 'POST', `/production/orders/${id}/print-and-start`, {})
    expect(refused.statusCode, refused.body).toBe(409)
    expect(refused.body).toContain('REST_WITHOUT_YES')
    // One is made first again, and everything is started without a yes, on purpose: that piece stays.
    const third = await started(id)
    const url = `/production/orders/${id}/make-the-rest`
    const codes = (await paths('manager', url, {})).map((path) => path.slice('override/'.length))
    await ok('manager', 'POST', url, { override: { reason: 'Made-up: they said go on by phone', codes } })
    expect(await paths('sales', `/production/one-first/${third.piece.id}/undo`, {})).toEqual(['refusal/STARTED'])
  })

  it('a piece whose work is closed counts as one of the order; one whose work was cancelled is lost, and its place is free', async () => {
    const id = await order()
    const all = await piecesOf(id)
    const { piece: first, workOrder } = await started(id)
    const { salesOrderLineId, size } = (await ok('sales', 'GET', door(id))).piece as Json
    await force(`UPDATE "WorkOrder" SET status = 'COMPLETED', "startedAt" = now(), "completedAt" = now() WHERE id = $1`, [workOrder.id])
    expect((await ok('sales', 'GET', door(id))).piece.another.counts).toBe('WORK_OVER')
    expect(await paths('sales', door(id), { salesOrderLineId, size, another: { pieceId: first.id, old: 'OUT' } })).toEqual(['refusal/WORK_OVER'])
    // Another size of it, when nothing else is left in this one.
    const open = ((await ok('sales', 'GET', door(id))).piece.another.lines as Json[]).find((line) => line.salesOrderLineId === salesOrderLineId)!.sizes.find((one: Json) => one.open > 0)!.size as string
    const next = await another(id, { salesOrderLineId, size: open, another: { pieceId: first.id, old: 'COUNTS' } })
    expect((await ok('sales', 'GET', door(id))).piece.another.lines[0].speaksFor).toBe(all - 2)
    await force(`UPDATE "WorkOrder" SET status = 'CANCELLED', "cancelledAt" = now(), "cancelReason" = 'Made-up: it is ruined' WHERE id = $1`, [next.workOrder.id])
    expect((await rowOf(id)).firsts[0]).toMatchObject({ lost: true })
    const third = await another(id, { salesOrderLineId, size: open, another: { pieceId: next.piece.id, old: 'OUT' } })
    expect((await ok('sales', 'GET', door(id)))).toMatchObject({ piece: { id: third.piece.id, lost: false, another: { lines: [{ speaksFor: all - 2 }] } } })
  })
})

describe('the way back', () => {
  it('nobody worked on it: its work order is cancelled, the order is as it was, and another one can be made first', async () => {
    const id = await order()
    const all = await piecesOf(id)
    const { piece, workOrder } = await started(id)
    const key = freshKey()
    await ok('sales', 'POST', `/production/one-first/${piece.id}/undo`, {}, 200, key)
    await ok('sales', 'POST', `/production/one-first/${piece.id}/undo`, {}, 200, key)
    expect((await workOf(id)).find((row) => row.id === workOrder.id)!.status).toBe('CANCELLED')
    expect(await ok('sales', 'GET', door(id))).toMatchObject({ piece: null, pieces: [], lines: [{ speaksFor: all }], refusal: null })
    expect((await started(id)).piece.id).not.toBe(piece.id)
  })

  it('answered: the answer goes back first; the guard refuses another order’s line, a second open piece and a delete', async () => {
    const id = await order()
    const { piece } = await started(id)
    // Said before it is made: only with a reason.
    expect(await paths('sales', `/production/one-first/${piece.id}/answer`, { version: 1, answer: 'SAID_YES' })).toEqual(['override/FIRST_NOT_MADE'])
    await ok('sales', 'POST', `/production/one-first/${piece.id}/answer`, { version: 1, answer: 'SAID_YES', override: { reason: 'Made-up: they saw a picture', codes: ['FIRST_NOT_MADE'] } })
    expect(await paths('sales', `/production/one-first/${piece.id}/undo`, {})).toEqual(['refusal/ANSWERED'])
    await expect(admin('DELETE FROM "FirstPiece" WHERE id = $1', [piece.id])).rejects.toThrow(/never deleted/)
    await expect(admin('UPDATE "FirstPiece" SET size = $2 WHERE id = $1', [piece.id, 'XX'])).rejects.toThrow(/never changes/)
    const columns = (await admin<{ name: string }>(`SELECT column_name AS name FROM information_schema.columns WHERE table_name = 'FirstPiece' AND column_name NOT IN ('id', 'state', 'version', 'note', 'answeredAt', 'answeredById', 'styleId', 'styleRevisionId')`)).map((row) => `"${row.name}"`).join(', ')
    // The version of a yes stands with a yes only, and it is one of the product of its line.
    await expect(admin(`UPDATE "FirstPiece" SET "styleRevisionId" = (SELECT id FROM "StyleRevision" LIMIT 1) WHERE id = $1`, [piece.id])).rejects.toThrow(/names the version of its yes/)
    await expect(admin(`UPDATE "FirstPiece" SET ("styleId", "styleRevisionId") = (SELECT r."styleId", r.id FROM "StyleRevision" r WHERE r."styleId" NOT IN (SELECT l."styleId" FROM "SalesOrderLine" l WHERE l.id = "FirstPiece"."salesOrderLineId") LIMIT 1) WHERE id = $1`, [piece.id])).rejects.toThrow(/one of the product of its line/)
    await expect(admin(`INSERT INTO "FirstPiece" (id, ${columns}) SELECT $1, ${columns} FROM "FirstPiece" WHERE id = $2`, [newId(), piece.id])).rejects.toThrow(/FirstPiece_one_open/)
  })
})
