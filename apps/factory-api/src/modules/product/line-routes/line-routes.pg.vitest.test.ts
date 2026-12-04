import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import type { Redis } from 'ioredis'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { LINE_ROUTE_REFUSALS, ROUTE_AFTER_PRINT_WORDS } from '@nexus/factory-domain/product/routing/line-route-contracts'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedProduct } from '../../../../../../packages/factory-db/seed/product'
import { seed as seedTwoBrands, type TwoBrandsSeed } from '../../../../../../packages/factory-db/seed/two-brands'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { localFileStore } from '../../../adapters/local-files/local'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { createFilesRuntime, processFiles, useFiles } from '../../../platform/files/service'
import { smallKeyOf } from '../../../platform/files/thumbs/small'
import { createGateway } from '../../../platform/gateway/gateway'
import { useGateway } from '../../../platform/gateway/service'
import { testRedis, type TestRedis } from '../../../platform/outbox/testing'
import { createSecretsService } from '../../../platform/secrets/envelope'
import { localKeyProvider } from '../../../platform/secrets/local'
import { lineRouteFacts } from './facts'

/**
 * owb-pd2 2.4 on the local stack with the app's real routes: the route of each order line. The two-brands seed's SEED-SO-B001 (Seed
 * Brand Two, line 10: SEED-JKT-B2 revision 1 RELEASED, its routing cut, sew, inspect, pack) with a model route of that revision
 * planted past the freeze guard. Sales picks the model; only the production manager makes an exception (sales: 403 in words); every
 * change is refused once the basket cards are printed (409 FROZEN); a person limited to P1 never finds the order. Every name is made
 * up. owb-pd-lm11s: each line's product picture (its small preview, presigned through the local file store and the gateway: the local
 * Redis) and "Changed on the floor" (a basket's route edit). Run with `node scripts/factory/run-pg-tests.mjs product/line-routes`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let brands: TwoBrandsSeed
let redis: TestRedis
let connection: Redis
let localRoot: string

const NS = 'owb-pd2-line-routes'
const seedId = (key: string): string => seedUuid(NS, key)
const tenant = seedId('tenant')
const department = (number: number): string => seedId(`product:department:${number}`)
const modelId = newId()

const grant = (permissions: readonly Permission[], parties: Grant['parties'] = 'all'): Grant => ({ permissions: [...permissions], companies: 'all', sites: 'all', parties })
const SESSIONS: Record<string, () => SessionContext> = {
  // Real office users (the auth seed's member and owner): the line route row names who picked and who made the exception.
  sales: () => ({ audience: 'office', tenantId: tenant, actorId: seedId('user:member'), grants: [grant(['orders.view', 'orders.manage'])] }),
  manager: () => ({ audience: 'office', tenantId: tenant, actorId: seedId('actor'), grants: [grant(['orders.view', 'product.routing.view', 'product.routing.manage'])] }),
  onlyP1: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant(['orders.view', 'orders.manage'], [seedId('party:P1')])] }),
  // owr-s4-ec (BLOCKS E23): who prints and starts the work passes a change after the print with a reason.
  printer: () => ({ audience: 'office', tenantId: tenant, actorId: seedId('user:member'), grants: [grant(['orders.view', 'orders.manage', 'production.print.start'])] }),
  managerPrinter: () => ({ audience: 'office', tenantId: tenant, actorId: seedId('actor'), grants: [grant(['orders.view', 'product.routing.view', 'product.routing.manage', 'production.print.start'])] }),
  // owb-pd-lm11s: reads the order and its files (a picture needs files.read over the file's company).
  reader: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant(['orders.view', 'files.read'])] }),
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const call = (session: string, method: 'GET' | 'PUT' | 'DELETE', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'PUT' | 'DELETE', url: string, payload?: unknown): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(200)
  return response.json()
}
const refusalOf = (body: Json): string | null => {
  const issue = (body.error?.issues ?? []).find((entry: Json) => String(entry.path).startsWith('refusal/'))
  return issue ? String(issue.path).slice('refusal/'.length) : null
}
const orderUrl = (): string => `/sales/orders/${brands.second.salesOrderId}`
const lineUrl = (): string => `${orderUrl()}/lines/${brands.salesOrderLineId}`
const lineOf = async (session = 'sales'): Promise<Json> => (await ok(session, 'GET', `${orderUrl()}/line-routes`)).lines.find((line: Json) => line.lineId === brands.salesOrderLineId)

beforeAll(async () => {
  db = await migratedDatabase('owb_pd2_line_routes')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: NS })
  await seedProduct({ db: database, namespace: NS })
  brands = await seedTwoBrands({ db: database, namespace: NS })
  const revisionId = (await admin<{ id: string }>(`SELECT id FROM "StyleRevision" WHERE "styleId" = $1 AND status = 'RELEASED'`, [brands.styleId]))[0]!.id
  const operationOf = async (number: number): Promise<string> => (await admin<{ id: string }>(`SELECT id FROM "Operation" WHERE "departmentId" = $1 AND "departmentDefault"`, [department(number)]))[0]!.id
  const [cut, patch, sew, pack] = [await operationOf(2), await operationOf(3), await operationOf(4), await operationOf(6)]
  // A model route of the released revision: test data written past the freeze guard.
  await admin(`DO $$ BEGIN
    SET LOCAL session_replication_role = replica;
    INSERT INTO "StyleRoute" (id, "tenantId", "styleId", "revisionId", "companyId", name, kind, "partyId", seq, version, "createdAt", "updatedAt")
      VALUES ('${modelId}', '${tenant}', '${brands.styleId}', '${revisionId}', NULL, 'Patched model', 'MODEL', NULL, 1, 1, now(), now());
    INSERT INTO "StyleRouteStep" (id, "tenantId", "revisionId", "routeId", seq, "departmentId", "operationId", minutes, "createdAt", "updatedAt")
      VALUES ('${newId()}', '${tenant}', '${revisionId}', '${modelId}', 10, '${department(2)}', '${cut}', NULL, now(), now()),
             ('${newId()}', '${tenant}', '${revisionId}', '${modelId}', 20, '${department(3)}', '${patch}', 6, now(), now()),
             ('${newId()}', '${tenant}', '${revisionId}', '${modelId}', 30, '${department(4)}', '${sew}', NULL, now(), now()),
             ('${newId()}', '${tenant}', '${revisionId}', '${modelId}', 40, '${department(6)}', '${pack}', NULL, now(), now());
  END $$`)
  // owb-pd-lm11s: the files runtime, so a small preview is presigned (the gateway writes its ledger row; the local store).
  redis = testRedis()
  connection = redis.connect()
  localRoot = mkdtempSync(join(tmpdir(), 'factory-line-routes-test-'))
  const secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
  const gateway = createGateway({ environment: 'test', redis: connection, prefix: redis.prefix, secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } })
  useGateway(gateway)
  useFiles(createFilesRuntime({ gateway, local: localFileStore({ root: localRoot, environment: 'test' }) }))
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    {
      database,
      routesRoot: fileURLToPath(new URL('../../..', import.meta.url)),
      authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null),
    },
  )
}, 180_000)

afterAll(async () => {
  useFiles(undefined)
  useGateway(undefined)
  await app?.close()
  await redis?.cleanup()
  await database?.close()
  await db?.close()
  if (localRoot) rmSync(localRoot, { recursive: true, force: true })
}, 60_000)

describe('the route of each order line (owb-pd2 2.4)', () => {
  it('reads the product route, the model sales may pick, and who may do what', async () => {
    const answer = await ok('sales', 'GET', `${orderUrl()}/line-routes`)
    expect(answer).toMatchObject({ frozen: false, may: { pick: true, exception: false } })
    const line = answer.lines.find((entry: Json) => entry.lineId === brands.salesOrderLineId)
    expect(line).toMatchObject({ source: 'REVISION', routeName: null, pickedRouteId: null, exception: null, version: null, choices: [{ routeId: modelId, name: 'Patched model' }] })
    expect(line.steps.map((step: Json) => step.number)).toEqual([2, 4, 5, 6])
    // The ONE read S2, S3 and S5 use answers the same.
    const facts = await database.withScope({ audience: 'office', tenantId: tenant, actorId: seedId('actor') }, (client) => lineRouteFacts(client, brands.second.salesOrderId))
    expect(facts.find((entry) => entry.lineId === brands.salesOrderLineId)?.route.source).toBe('REVISION')
  })

  it('keeps the brand wall: a person limited to another customer never finds the order (404)', async () => {
    expect((await call('onlyP1', 'GET', `${orderUrl()}/line-routes`)).statusCode).toBe(404)
  })

  it('shows each line’s product picture (its small preview, never the original) and a basket the floor changed (owb-pd-lm11s)', async () => {
    expect(await lineOf('reader')).toMatchObject({ picture: null, floorChanged: false })
    // SEED-JKT-B2's main picture: a copy of the seed's bench photo, with its small preview made (as the strip job leaves it).
    const photo = seedId('files:floor:A1')
    const source = (await admin<{ storageKey: string; storeAccountId: string }>(`SELECT "storageKey", "storeAccountId" FROM "StoredFile" WHERE id = $1`, [photo]))[0]!
    const fileId = newId()
    const thumbnailKey = source.storageKey.replace(/[0-9a-f-]{36}$/, newId())
    await admin(`DO $$ BEGIN
      SET LOCAL session_replication_role = replica;
      CREATE TEMP TABLE f AS SELECT * FROM "StoredFile" WHERE id = '${photo}';
      UPDATE f SET id = '${fileId}', "storageKey" = '${source.storageKey.replace(/[0-9a-f-]{36}$/, newId())}', "thumbnailKey" = '${thumbnailKey}', "exifStrippedAt" = now();
      INSERT INTO "StoredFile" SELECT * FROM f;
      DROP TABLE f;
      INSERT INTO "StyleImage" (id, "tenantId", "styleId", "fileId", kind, seq, "isMain", version, "createdAt", "updatedAt")
        VALUES ('${newId()}', '${tenant}', '${brands.styleId}', '${fileId}', 'PHOTO', 1, true, 1, now(), now());
    END $$`)
    const small = Buffer.from('made-up small preview bytes')
    const caller = callerFor(database, { audience: 'office', tenantId: tenant, actorId: newId(), grants: [], requestId: newId() })
    await processFiles().storage.put(caller, source.storeAccountId, { key: smallKeyOf(thumbnailKey), contentType: 'image/jpeg', body: small, sha256: createHash('sha256').update(small).digest('hex') })
    // A basket of the line, and the floor skipped one of its steps (S5's table, written past its guards: test data).
    const [cell] = await admin<{ id: string; siteId: string; workOrderId: string }>(`SELECT id, "siteId", "workOrderId" FROM "WorkOrderSize" WHERE "salesOrderLineId" = $1 ORDER BY id LIMIT 1`, [brands.salesOrderLineId])
    const [step] = await admin<{ id: string }>(`SELECT id FROM "WorkOrderOperation" WHERE "workOrderId" = $1 ORDER BY id LIMIT 1`, [cell!.workOrderId])
    const basket = newId()
    await admin(`DO $$ BEGIN
      SET LOCAL session_replication_role = replica;
      INSERT INTO "Bundle" (id, "tenantId", "siteId", "workOrderId", "workOrderSizeId", code, quantity, "createdAt", "updatedAt")
        VALUES ('${basket}', '${tenant}', '${cell!.siteId}', '${cell!.workOrderId}', '${cell!.id}', 'LM11-B1', 2, now(), now());
      INSERT INTO "BasketRouteEdit" (id, "tenantId", "siteId", "workOrderId", "bundleId", "operationId", kind, reason, "groupId", "serverTime")
        VALUES ('${newId()}', '${tenant}', '${cell!.siteId}', '${cell!.workOrderId}', '${basket}', '${step!.id}', 'SKIP', 'NOT_NEEDED', '${newId()}', now());
    END $$`)

    const line = await lineOf('reader')
    expect(line.floorChanged).toBe(true)
    // owr-s5-f2 (FLOOR finish audit row 6; P fsteps.js:197): what changed — the basket, its route now (the skipped step left out), why;
    // no worker named on this test edit (no workerId), so none to hide either.
    expect(line.floorChange).toMatchObject({ baskets: [{ name: 'LM11-B1' }], why: 'NOT_NEEDED', by: null, byHidden: false })
    expect(Array.isArray(line.floorChange.baskets[0].steps)).toBe(true)
    expect(line.picture).toEqual({ fileId, url: expect.any(String) })
    // The address serves the SMALL preview's bytes, never the original's.
    const fetched = await app.inject({ method: 'GET', url: line.picture.url })
    expect(fetched.statusCode).toBe(200)
    expect(fetched.rawPayload.equals(small)).toBe(true)
    // Without files.read: the flag, never the picture.
    expect(await lineOf('sales')).toMatchObject({ picture: null, floorChanged: true })
    // Another customer's person still never finds the order.
    expect((await call('onlyP1', 'GET', `${orderUrl()}/line-routes`)).statusCode).toBe(404)
  })

  it('lets sales pick the model; the line then follows it', async () => {
    await ok('sales', 'PUT', `${lineUrl()}/route`, { routeId: modelId })
    const line = await lineOf()
    expect(line).toMatchObject({ source: 'MODEL', routeName: 'Patched model', pickedRouteId: modelId, version: 1 })
    expect(line.steps.map((step: Json) => [step.number, step.minutes])).toEqual([
      [2, null],
      [3, '6'],
      [4, null],
      [6, null],
    ])
    // Not a model of this product: refused.
    const wrong = await call('sales', 'PUT', `${lineUrl()}/route`, { version: 1, routeId: newId() })
    expect(wrong.statusCode).toBe(400)
    expect(refusalOf(wrong.json())).toBe('NOT_A_MODEL')
  })

  it('refuses sales an exception, in words (403); the production manager makes one and takes it back', async () => {
    const sales = await call('sales', 'PUT', `${lineUrl()}/route-exception`, { version: 1, steps: [{ departmentId: department(2) }, { departmentId: department(6) }], reason: 'The customer sends the patches sewn.' })
    expect(sales.statusCode).toBe(403)
    expect(refusalOf(sales.json())).toBe('ONLY_PRODUCTION_MANAGER')
    expect(sales.json().error.message).toBe(LINE_ROUTE_REFUSALS.ONLY_PRODUCTION_MANAGER.en)
    const made = await ok('manager', 'PUT', `${lineUrl()}/route-exception`, { version: 1, steps: [{ departmentId: department(2) }, { departmentId: department(4) }, { departmentId: department(6) }], reason: 'The customer sends the patches sewn.' })
    const line = made.lines.find((entry: Json) => entry.lineId === brands.salesOrderLineId)
    expect(line).toMatchObject({ source: 'EXCEPTION', routeName: null, exception: { reason: 'The customer sends the patches sewn.' }, version: 2 })
    expect(line.steps.map((step: Json) => step.number)).toEqual([2, 4, 6])
    const back = await ok('manager', 'DELETE', `${lineUrl()}/route-exception?version=2`)
    expect(back.lines.find((entry: Json) => entry.lineId === brands.salesOrderLineId)).toMatchObject({ source: 'MODEL', exception: null, version: 3 })
    // The audit rows are the order's, internal.
    const actions = await admin<{ action: string }>(`SELECT action FROM "AuditLog" WHERE "recordType" = 'SalesOrder' AND "recordId" = $1 AND action LIKE 'order.line.route%'`, [brands.second.salesOrderId])
    expect(new Set(actions.map((row) => row.action))).toEqual(new Set(['order.line.routePicked', 'order.line.routeException']))
  })

  it('refuses every change once the basket cards are printed (409, in words) — owr-s4-ec (BLOCKS E23): override/ROUTE_AFTER_PRINT', async () => {
    await admin(`DO $$ BEGIN
      SET LOCAL session_replication_role = replica;
      INSERT INTO "OrderPrint" (id, "tenantId", "companyId", "partyId", "salesOrderId", kind, pages, cards, "createdAt")
        VALUES ('${newId()}', '${tenant}', '${seedId('company:A')}', '${brands.second.partyId}', '${brands.second.salesOrderId}', 'FIRST', '[]'::jsonb, '[]'::jsonb, now());
    END $$`)
    const answer = await ok('sales', 'GET', `${orderUrl()}/line-routes`)
    expect(answer).toMatchObject({ frozen: true, may: { pick: false, exception: false, anyway: false } })
    const frozen = await call('sales', 'PUT', `${lineUrl()}/route`, { version: 3, routeId: null })
    expect(frozen.statusCode).toBe(409)
    expect(frozen.json().error.issues.map((issue: Json) => issue.path)).toEqual(['override/ROUTE_AFTER_PRINT'])
    expect(frozen.json().error.issues[0].message).toBe(ROUTE_AFTER_PRINT_WORDS.en)
    expect((await call('manager', 'PUT', `${lineUrl()}/route-exception`, { version: 3, steps: [{ departmentId: department(2) }, { departmentId: department(6) }], reason: 'Late.' })).statusCode).toBe(409)
  })

  it('owr-s4-ec (BLOCKS E23): after the print, who prints and starts the work changes it with a reason (then Print again); others are refused', async () => {
    const anyway = { reason: 'The customer asked for the normal route (made up).', codes: ['ROUTE_AFTER_PRINT'] }
    expect((await ok('printer', 'GET', `${orderUrl()}/line-routes`)).may).toEqual({ pick: true, exception: false, anyway: true })
    expect((await ok('managerPrinter', 'GET', `${orderUrl()}/line-routes`)).may).toEqual({ pick: false, exception: true, anyway: true })
    // Without the print right: 403 in words; a short reason: 400.
    const sales = await call('sales', 'PUT', `${lineUrl()}/route`, { version: 3, routeId: null, override: anyway })
    expect(sales.statusCode).toBe(403)
    expect(sales.json().error.message).toBe('Changing a route after the print needs the right to print and start the work.')
    expect((await call('printer', 'PUT', `${lineUrl()}/route`, { version: 3, routeId: null, override: { reason: 'no', codes: ['ROUTE_AFTER_PRINT'] } })).statusCode).toBe(400)
    // The pick: back to the normal route, the audit row says it was passed and why.
    const picked = await ok('printer', 'PUT', `${lineUrl()}/route`, { version: 3, routeId: null, override: anyway })
    expect(picked.lines.find((entry: Json) => entry.lineId === brands.salesOrderLineId)).toMatchObject({ pickedRouteId: null, version: 4 })
    const [row] = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordType" = 'SalesOrder' AND "recordId" = $1 AND action = 'order.line.routePicked' ORDER BY at DESC LIMIT 1`, [brands.second.salesOrderId])
    expect(row!.after).toMatchObject({ lineId: brands.salesOrderLineId, routeId: null, overridden: { codes: ['ROUTE_AFTER_PRINT'], reason: anyway.reason } })
    // The production manager's exception and "Back to the normal route": each with a reason; the DELETE without one stays refused.
    const steps = [{ departmentId: department(2) }, { departmentId: department(6) }]
    expect((await call('manager', 'PUT', `${lineUrl()}/route-exception`, { version: 4, steps, reason: 'Late.', override: anyway })).statusCode).toBe(403)
    const made = await ok('managerPrinter', 'PUT', `${lineUrl()}/route-exception`, { version: 4, steps, reason: 'The patches come sewn (made up).', override: anyway })
    expect(made.lines.find((entry: Json) => entry.lineId === brands.salesOrderLineId)).toMatchObject({ source: 'EXCEPTION', version: 5 })
    const bare = await call('managerPrinter', 'DELETE', `${lineUrl()}/route-exception?version=5`)
    expect(bare.statusCode).toBe(409)
    expect(bare.json().error.issues.map((issue: Json) => issue.path)).toEqual(['override/ROUTE_AFTER_PRINT'])
    const back = await ok('managerPrinter', 'DELETE', `${lineUrl()}/route-exception?version=5&overrideReason=${encodeURIComponent('Back as printed (made up).')}`)
    expect(back.lines.find((entry: Json) => entry.lineId === brands.salesOrderLineId)).toMatchObject({ source: 'REVISION', exception: null, version: 6 })
  })
})
