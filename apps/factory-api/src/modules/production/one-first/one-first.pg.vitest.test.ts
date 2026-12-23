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
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'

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
async function order(status = 'CONFIRMED'): Promise<string> {
  const number = `SO-ONE-${run}-${++copies}`.toUpperCase()
  const salt = number.toLowerCase()
  await admin(`
    CREATE TEMP TABLE o AS SELECT * FROM "SalesOrder" WHERE id = '${sourceId}';
    CREATE TEMP TABLE l AS SELECT * FROM "SalesOrderLine" WHERE "orderId" = (SELECT id FROM o);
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
    expect(before).toMatchObject({ piece: null, open: all, refusal: null, may: { start: true, answer: true } })
    const answer = await started(id)
    const [work, ...others] = await workOf(id)
    expect(others).toEqual([])
    expect(work).toMatchObject({ id: answer.workOrder.id, status: 'RELEASED', pieces: 1 })
    expect(answer.basket.name).toMatch(/^B-/)
    const after = await ok('sales', 'GET', door(id))
    expect(after).toMatchObject({ open: all - 1, piece: { step: 'MAKING', state: 'MAKING', mayTakeBack: true, workOrder: { id: work!.id }, basket: { bundleId: answer.basket.bundleId } } })
    expect(after.refusal.en).toContain('One piece of this order is made first already')
    expect(await admin('SELECT id FROM "OrderPrint" WHERE "salesOrderId" = $1', [id])).toEqual([])
    const sheet = await ok('sales', 'GET', `/production/orders/${id}/print-sheet?firstPieceId=${answer.piece.id}`)
    expect((sheet.cards as Json[]).map((card) => card.bundleId)).toEqual([answer.basket.bundleId])
    // Only one at a time.
    expect(await paths('sales', door(id), await pickOf(id))).toEqual(['refusal/ONE_ALREADY'])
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
    expect((await rowOf(id)).first).toMatchObject({ id: piece.id, step: 'MAKING' })
    await finish(basket.bundleId)
    expect(await rowOf(id)).toMatchObject({ reason: 'FIRST_WAITS', act: 'FIRST', group: 'DO', first: { step: 'WAITS' } })
    // The production manager may not speak for the customer.
    expect((await call('manager', 'POST', `/production/one-first/${piece.id}/answer`, { version: 1, answer: 'SAID_YES' })).statusCode).toBe(403)
    const said = await ok('sales', 'POST', `/production/one-first/${piece.id}/answer`, { version: 1, answer: 'SAID_YES', note: 'Very nice.' })
    expect(await rowOf(id)).toMatchObject({ reason: 'FIRST_YES', act: 'REST', first: { step: 'YES', note: 'Very nice.' } })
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
    expect((await rowOf(id)).first).toBeNull()
    // The order's own papers are the rest's: the first basket's card is not printed twice.
    const sheet = await ok('sales', 'GET', `/production/orders/${id}/print-sheet?printId=${made.json().printId}`)
    expect((sheet.cards as Json[]).map((card) => card.bundleId)).not.toContain(basket.bundleId)
    expect(await paths('sales', `/production/one-first/${piece.id}/answer`, { version: again.piece.version, answer: 'MAKING' })).toEqual(['refusal/STARTED'])
  })

  it('a change says what, in words; the rest without the yes asks a reason, and the history keeps it', async () => {
    const id = await order()
    const { piece, basket } = await started(id)
    await finish(basket.bundleId)
    expect((await call('sales', 'POST', `/production/one-first/${piece.id}/answer`, { version: 1, answer: 'CHANGE' })).statusCode).toBe(400)
    await ok('sales', 'POST', `/production/one-first/${piece.id}/answer`, { version: 1, answer: 'CHANGE', note: 'The logo two centimetres higher.' })
    expect(await rowOf(id)).toMatchObject({ reason: 'FIRST_CHANGE', first: { note: 'The logo two centimetres higher.' } })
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
    const { piece: first } = await started(id)
    await ok('sales', 'POST', `/production/one-first/${first.id}/answer`, { version: 1, answer: 'SAID_YES' })
    const style = await styleOf(id)
    const { was, version } = await change(style)
    // The customer said yes: the order does not take the new version by itself.
    const mine = (await admin<{ v: string }>(`SELECT DISTINCT "styleRevisionId"::text AS v FROM "SalesOrderLine" WHERE "orderId" = $1`, [id])).map((row) => row.v)
    expect([[was.id], [version.id]]).toContainEqual(mine)
    await force(`UPDATE "SalesOrderLine" SET "styleRevisionId" = $2 WHERE "orderId" = $1`, [id, version.id])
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

  it('the first piece is with the customer: the rest is made all the same', async () => {
    const id = await order()
    const all = await piecesOf(id)
    const { piece: first } = await started(id)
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
    const { piece } = await started(id)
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
    expect(await ok('sales', 'GET', door(id))).toMatchObject({ piece: null, open: all, refusal: null })
    expect((await started(id)).piece.id).not.toBe(piece.id)
  })

  it('answered: the answer goes back first; the guard refuses another order’s line, a second open piece and a delete', async () => {
    const id = await order()
    const { piece } = await started(id)
    await ok('sales', 'POST', `/production/one-first/${piece.id}/answer`, { version: 1, answer: 'SAID_YES' })
    expect(await paths('sales', `/production/one-first/${piece.id}/undo`, {})).toEqual(['refusal/ANSWERED'])
    await expect(admin('DELETE FROM "FirstPiece" WHERE id = $1', [piece.id])).rejects.toThrow(/never deleted/)
    await expect(admin('UPDATE "FirstPiece" SET size = $2 WHERE id = $1', [piece.id, 'XX'])).rejects.toThrow(/never changes/)
    const columns = (await admin<{ name: string }>(`SELECT column_name AS name FROM information_schema.columns WHERE table_name = 'FirstPiece' AND column_name NOT IN ('id', 'state', 'version', 'note', 'answeredAt', 'answeredById')`)).map((row) => `"${row.name}"`).join(', ')
    await expect(admin(`INSERT INTO "FirstPiece" (id, ${columns}) SELECT $1, ${columns} FROM "FirstPiece" WHERE id = $2`, [newId(), piece.id])).rejects.toThrow(/FirstPiece_one_open/)
  })
})
