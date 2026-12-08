import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, seedHappened, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedPrivacy } from '../../../../../../packages/factory-db/seed/privacy'
import { seed as seedProduction, type ProductionSeed } from '../../../../../../packages/factory-db/seed/production'
import { seed as seedSchedule, type ScheduleSeed } from '../../../../../../packages/factory-db/seed/schedule'
import { seed as seedScrap, type ScrapSeed } from '../../../../../../packages/factory-db/seed/scrap'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'

/**
 * The seed's floor scrap report with its open recut (BASE follow-up, gh-base-seed-follow; packages/factory-db seed/scrap.ts), through
 * the app's real routes on a throwaway PostgreSQL 17 database from the migrations (the runtime login: row-level security and the
 * guards are real), seeded up to privacy (the signed DPIA: the floor is ready), production, numbering (the CUT_TICKET series), the
 * schedule (its own open recut, with no scan) and the scrap seed, twice (it is idempotent). The Owner's walk, step by step:
 * Production › Scrap & rework lists the scrap row of SEED-BN-0003 with "Recut 1 · open" and no ticket; "Make the recut ticket" from
 * the bundle's own lot makes it; the cutting table starts and finishes it, and the recut is DONE. Every name and number is made up.
 * Run with
 * `node scripts/factory/run-pg-tests.mjs modules/production/scrap/seed-scrap-recut`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let production: ProductionSeed
let schedule: ScheduleSeed
let scrap: ScrapSeed

const ns = 'seed-scrap-recut'
let tenantId = ''
let operatorId = ''
let deviceId = ''
let companyA = ''
let siteA = ''
const grant = (permissions: Permission[]): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
const MANAGE: Permission[] = ['workorders.view', 'production.scrap', 'production.scrap.view', 'production.cutting.view', 'production.recuts', 'production.cut', 'print.view', 'print.labels']
const CUTTER: Permission[] = ['floor.work', 'production.cut', 'production.bundles', 'production.scan', 'print.view', 'print.labels']
const SESSIONS: Record<string, () => SessionContext> = {
  manager: () => ({ audience: 'office', tenantId, actorId: newId(), grants: [grant(MANAGE)] }),
  cutter: () => ({ audience: 'floor', tenantId, actorId: operatorId, siteId: siteA, deviceId, grants: [{ ...grant(CUTTER), companies: [companyA], sites: [siteA] }] }),
}

type Json = Record<string, any>
type Method = 'GET' | 'POST'
const run = randomBytes(4).toString('hex')
let keys = 0
const call = (session: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'POST' ? { 'idempotency-key': `t-${run}-${++keys}` } : {}) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const scrapRow = async (): Promise<Json> => {
  const rows = (await ok('manager', 'GET', '/production/scrap?limit=500')).rows as Json[]
  const row = rows.find((entry) => entry.source.type === 'SCAN' && entry.source.id === scrap.scanId)
  expect(row, 'the scrap row of SEED-BN-0003').toBeDefined()
  return row!
}

beforeAll(async () => {
  db = await migratedDatabase('seed_scrap_recut')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  const core = await seedCore({ db: database, namespace: ns })
  tenantId = core.tenantId
  // The privacy seed's signed DPIA: the floor is ready, so the cutting table may scan (assertFloorReady).
  await seedPrivacy({ db: database, namespace: ns })
  production = await seedProduction({ db: database, namespace: ns })
  await seedNumbering({ db: database, namespace: ns })
  schedule = await seedSchedule({ db: database, namespace: ns })
  scrap = await seedScrap({ db: database, namespace: ns })
  // Idempotent: a second run writes nothing and answers the same ids.
  expect(await seedScrap({ db: database, namespace: ns })).toEqual(scrap)
  operatorId = production.operatorId
  deviceId = production.deviceId
  const site = core.sites.find((entry) => entry.code === 'A1')!
  siteA = site.id
  companyA = site.companyId
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null) },
  )
}, 300_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('the seed’s floor scrap report and its open recut (the Owner can walk the recut door)', { timeout: 60_000 }, () => {
  it('written once, as the floor and the office write them: a report that scrapped a piece, an open recut that names it', async () => {
    const [scan] = await admin(`SELECT kind::text, "goodQuantity", "scrapQuantity", "scrapReason", "bundleId"::text, "workOrderOperationId"::text, "serverTime" FROM "OperationScan" WHERE id = $1`, [scrap.scanId])
    expect(scan).toMatchObject({ kind: 'REPORT', goodQuantity: 0, scrapQuantity: 1, scrapReason: 'TEAR', bundleId: scrap.bundleId, workOrderOperationId: production.operationIds.sew })
    // What happened stays as written, never after the run day (owr-b-89).
    expect((scan!.serverTime as Date).toISOString()).toBe(seedHappened('2026-12-03T09:15:00.000Z').toISOString())
    expect((scan!.serverTime as Date).getTime()).toBeLessThanOrEqual(Date.now())
    const [request] = await admin(`SELECT kind::text, status::text, quantity, part, "sourceScanId"::text, "recutTicketId", "workOrderSizeId"::text FROM "ReplacementRequest" WHERE id = $1`, [scrap.replacementRequestId])
    expect(request).toEqual({ kind: 'RECUT', status: 'OPEN', quantity: 1, part: 'Outer shell', sourceScanId: scrap.scanId, recutTicketId: null, workOrderSizeId: production.cellIds['BLK-54'] })
    expect(await admin(`SELECT 1 FROM "ScrapApproval" WHERE "scanId" = $1`, [scrap.scanId])).toEqual([])
  })

  it('Scrap & rework lists the row with its open recut and no ticket; the tile counts it', async () => {
    const row = await scrapRow()
    expect(row).toMatchObject({
      kind: 'SCRAP',
      workOrder: { id: production.workOrderId, number: 'SEED-WO-0001' },
      bundle: { id: scrap.bundleId, code: 'SEED-BN-0003' },
      operation: { seq: 20 },
      cell: { colourwayCode: 'BLK', size: '54' },
      pieces: 1,
      reasonCode: 'TEAR',
      approval: null,
      replacements: [{ id: scrap.replacementRequestId, kind: 'RECUT', status: 'OPEN', quantity: 1, ticket: null }],
    })
    // The leather it held: the cut's hide and lot.
    expect(row.materials).toEqual([expect.objectContaining({ lotCode: 'SEED-LOT-LEA-01', hideCode: 'SEED-HIDE-0001' })])
    // Two open recuts at A1: the schedule seed's (it names no scan, so it is on no row) and this one.
    const tiles = (await ok('manager', 'GET', '/production/scrap')).tiles as Json
    expect(tiles.recutsToCut).toBe(2)
    expect(schedule.replacementRequestId).not.toBe(scrap.replacementRequestId)
  })

  it('"Make the recut ticket" from the bundle’s own lot, then the cutting table cuts it: the recut is DONE', async () => {
    const options = await ok('manager', 'GET', `/production/recut-tickets/options?bundleId=${scrap.bundleId}`)
    expect(options).toMatchObject({ bundle: { code: 'SEED-BN-0003', live: 1 }, refusal: null })
    expect(options.parts).toContain('Outer shell')
    expect(options.replacements.map((entry: Json) => entry.id)).toContain(scrap.replacementRequestId)
    const ownLot = (options.shadeLots as Json[]).find((lot) => lot.code === 'SEED-LOT-LEA-01')
    expect(ownLot, 'the bundle’s own lot').toBeDefined()
    const made = await ok('manager', 'POST', '/production/recut-tickets', { replacementId: scrap.replacementRequestId, lotId: ownLot!.id, reason: 'From the recut list' }, 201)
    expect(made.ticket).toMatchObject({ part: 'Outer shell', quantity: 1, status: 'OPEN', replacement: { id: scrap.replacementRequestId, status: 'OPEN' } })
    expect((await scrapRow()).replacements).toEqual([expect.objectContaining({ id: scrap.replacementRequestId, status: 'OPEN', ticket: { id: made.ticket.id, number: made.ticket.number } })])

    await ok('cutter', 'POST', '/production/recut-tickets/start', { code: made.ticket.code })
    const done = await ok('cutter', 'POST', '/production/recut-tickets/finish', { code: made.ticket.code })
    expect(done.ticket.status).toBe('DONE')
    const [request] = await admin(`SELECT status::text, "recutTicketId"::text, "doneAt" FROM "ReplacementRequest" WHERE id = $1`, [scrap.replacementRequestId])
    expect(request).toMatchObject({ status: 'DONE', recutTicketId: made.ticket.id })
    expect(request!.doneAt).not.toBeNull()
    expect((await scrapRow()).replacements).toEqual([expect.objectContaining({ id: scrap.replacementRequestId, status: 'DONE' })])
  })
})
