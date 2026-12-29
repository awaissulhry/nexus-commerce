import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import type { Redis } from 'ioredis'
import { PDFDocument } from 'pdf-lib'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import { floorCustomer } from '@nexus/factory-domain/production/floor-customer'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedAndon } from '../../../../../../packages/factory-db/seed/andon'
import { seed as seedShipping, type ShippingSeed } from '../../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { localFileStore } from '../../../adapters/local-files/local'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { storeGeneratedFile } from '../../../platform/files/files'
import { createFilesRuntime, processFiles, useFiles } from '../../../platform/files/service'
import { createGateway } from '../../../platform/gateway/gateway'
import { systemContext } from '../../../platform/outbox/system'
import { testRedis, type TestRedis } from '../../../platform/outbox/testing'
import { createSecretsService } from '../../../platform/secrets/envelope'
import { localKeyProvider } from '../../../platform/secrets/local'

/** What happens while a page is being cut (a case sets it): the cut itself is the real one. */
const between = vi.hoisted(() => ({ run: null as (() => Promise<void>) | null }))
vi.mock('./cut-page', async (original) => {
  const real = await original<typeof import('./cut-page')>()
  return { ...real, cutPage: async (...args: Parameters<typeof real.cutPage>) => { await between.run?.(); return real.cutPage(...args) } }
})

/**
 * "Print and start the work" and "Print again" (owb- order workflow, S3 ss2 steps 2.2 + 2.3; settles L1, L6, L7, L8) on the local
 * stack with the app's real routes: a throwaway PostgreSQL 17 database from the migrations (the runtime login: row-level security,
 * the work order and bundle guards, OrderPrint's append-only and check triggers are real), the factory-db shipping seed (its
 * released WO-0001 shows the style is ready to make), three made-up copies of SEED-SO-0002 for the same customer (made-up facts,
 * as consolidate.pg's copies): SO-PRINT-ON (site A1, which the seed turns baskets at print ON), SO-PRINT-OFF (its lines at a
 * second plant with the switch off) and SO-PRINT-DEPOSIT (a deposit asked and not paid: owr-s2-f15dep, it never stops the print); the andon seed's floor call types (PAPER, the
 * call "Print again" solves). Every name and number is made up.
 * WRITTEN, NOT RUN (Owner rule: tests at the end). Run with `node scripts/factory/run-pg-tests.mjs print-start`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let redis: TestRedis
let connection: Redis
let localRoot: string
let seedA: ShippingSeed

const ns = 'print-start'
const idOf = (key: string) => seedUuid(ns, key)
const A = { tenant: idOf('tenant'), companyA: idOf('company:A'), siteA1: idOf('site:A1'), customer: idOf('party:P1') }
const PLANT2 = newId()

const grant = (permissions: Permission[]): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
const office = (grants: Grant[]): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants })
const fromTemplate = (key: string): Permission[] => {
  const template = templateOf(key)!
  return [...template.permissions, ...template.grains.map((grain) => grainPermission(grain) as Permission)]
}
const SESSIONS: Record<string, SessionContext> = {
  // The real Sales template: production.print.start, never workorders.manage nor workorders.release.
  sales: office([grant(fromTemplate('sales'))]),
  designer: office([grant(fromTemplate('designer'))]),
  planner: office([grant(['workorders.view', 'workorders.manage', 'workorders.release', 'orders.view'])]),
  // Starts the work and answers no customer.
  printer: office([grant(['home.view', 'orders.view', 'production.print.start'])]),
  buyer: office([grant(['home.view', 'purchasing.view', 'purchasing.manage', 'inventory.stock.view', 'inventory.adjust'])]),
  labels: office([grant(['compliance.certificates.view', 'compliance.labels.manage', 'product.styles.view'])]),
}

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PUT'
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
async function force(sql: string, values: unknown[] = []): Promise<void> {
  await admin('SET session_replication_role = replica')
  try {
    await admin(sql, values)
  } finally {
    await admin('SET session_replication_role = DEFAULT')
  }
}
const call = (session: string, method: Method, url: string, payload?: unknown) => app.inject({ method, url, headers: { 'x-test-session': session }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
async function refused(session: string, method: Method, url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json().error
}

const v4 = (expression: string, salt: string): string => {
  const hash = `md5(${expression}::text || '${salt}')`
  return `(substr(${hash}, 1, 8) || '-' || substr(${hash}, 9, 4) || '-4' || substr(${hash}, 14, 3) || '-8' || substr(${hash}, 18, 3) || '-' || substr(${hash}, 21, 12))::uuid`
}
/** SEED-SO-0002 copied as `number` (its lines and sizes too), CONFIRMED, no work order yet. */
const copyOrderSql = (sourceId: string, number: string): string => {
  const salt = number.toLowerCase()
  return `
    CREATE TEMP TABLE o AS SELECT * FROM "SalesOrder" WHERE id = '${sourceId}';
    CREATE TEMP TABLE l AS SELECT * FROM "SalesOrderLine" WHERE "orderId" = (SELECT id FROM o);
    CREATE TEMP TABLE s AS SELECT * FROM "SalesOrderLineSize" WHERE "lineId" IN (SELECT id FROM l);
    UPDATE s SET id = ${v4('id', salt)}, "lineId" = ${v4('"lineId"', salt)};
    UPDATE l SET id = ${v4('id', salt)}, "orderId" = ${v4('"orderId"', salt)}, "quoteLineId" = NULL;
    UPDATE o SET id = ${v4('id', salt)}, number = '${number}', "quoteVersionId" = NULL, "customerRef" = '${number}-PO', "customerSeq" = NULL, status = 'CONFIRMED';
    INSERT INTO "SalesOrder" SELECT * FROM o;
    INSERT INTO "SalesOrderLine" SELECT * FROM l;
    INSERT INTO "SalesOrderLineSize" SELECT * FROM s;
    DROP TABLE o, l, s;`
}
const orderId = async (number: string) => (await admin<{ id: string }>(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND number = $2`, [A.tenant, number]))[0]!.id
const piecesOf = async (id: string) => (await admin<{ n: number }>(`SELECT coalesce(sum(s.quantity), 0)::int AS n FROM "SalesOrderLineSize" s JOIN "SalesOrderLine" l ON l.id = s."lineId" WHERE l."orderId" = $1`, [id]))[0]!.n
const workOrdersOf = (id: string) => admin<{ id: string; number: string; status: string }>(`SELECT DISTINCT w.id, w.number, w.status::text AS status FROM "WorkOrder" w JOIN "WorkOrderSize" c ON c."workOrderId" = w.id JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE l."orderId" = $1 ORDER BY w.number`, [id])
const basketsOf = (id: string) => admin<{ id: string; code: string; madeAtPrint: boolean; cutLogIds: string[]; quantity: number }>(`SELECT b.id, b.code, b."madeAtPrint", b."cutLogIds"::text[] AS "cutLogIds", b.quantity FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE l."orderId" = $1 ORDER BY b.code`, [id])
// Filled in order by the cases below (each case reads only the ids an earlier case set).
const ids = {} as { deposit: string; off: string; on: string; print: string; honest: string; follow: string /* owr-s2-ov2b */; label: string }

beforeAll(async () => {
  db = await migratedDatabase('print_start')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: ns })
  seedA = await seedShipping({ db: database, namespace: ns })
  // The floor's call types (owb-b1: PAPER "Page lost or damaged" on every seeded site), for Print again's solved PAPER call.
  await seedAndon({ db: database, namespace: ns })
  const so2 = seedA.quality.production.salesOrderId
  for (const number of ['SO-PRINT-ON', 'SO-PRINT-OFF', 'SO-PRINT-DEPOSIT', 'SO-PRINT-HONEST', 'SO-PRINT-FOLLOW', 'SO-PRINT-LABEL']) await admin(copyOrderSql(so2, number))
  ids.on = await orderId('SO-PRINT-ON')
  ids.off = await orderId('SO-PRINT-OFF')
  ids.deposit = await orderId('SO-PRINT-DEPOSIT')
  ids.label = await orderId('SO-PRINT-LABEL')
  // Site A1 makes its baskets at print (the base seed turns it on there; set again here, made-up fact).
  await force(`UPDATE "ProductionSettings" SET "basketsAtPrint" = true WHERE id = $1`, [A.siteA1])
  // A second plant of company A with the switch off (a copy of site A1's row: its work centres and settings), for SO-PRINT-OFF.
  await force(`INSERT INTO "Site" SELECT * FROM jsonb_populate_record(NULL::"Site", (SELECT to_jsonb(s) || jsonb_build_object('id', $1::uuid, 'code', 'SEED-A2', 'name', 'Seed plant A2') FROM "Site" s WHERE id = $2))`, [PLANT2, A.siteA1])
  await force(`INSERT INTO "WorkCentre" SELECT (jsonb_populate_record(NULL::"WorkCentre", to_jsonb(x) || jsonb_build_object('id', ${v4('x.id', 'a2')}, 'siteId', $1::uuid))).* FROM "WorkCentre" x WHERE x."siteId" = $2`, [PLANT2, A.siteA1])
  await force(`INSERT INTO "ProductionSettings" SELECT * FROM jsonb_populate_record(NULL::"ProductionSettings", (SELECT to_jsonb(p) || jsonb_build_object('id', $1::uuid, 'siteId', $1::uuid, 'basketsAtPrint', false) FROM "ProductionSettings" p WHERE id = $2)) ON CONFLICT DO NOTHING`, [PLANT2, A.siteA1])
  await force(`UPDATE "SalesOrderLine" SET "siteId" = $2 WHERE "orderId" = $1`, [ids.off, PLANT2])
  // SO-PRINT-DEPOSIT asks a deposit that is not paid (owr-s2-f15dep, the Owner's word 2026-12-03: production never waits for it).
  await force(`UPDATE "SalesOrder" SET "depositRequired" = true WHERE id = $1`, [ids.deposit])
  // owr-s3-27: SO-PRINT-HONEST asks a deposit that is not paid AND 200 pieces a size (no stock covers its materials: MATERIAL short).
  // owr-s2-f15dep: only the material speaks; the open deposit is no problem of the print.
  ids.honest = await orderId('SO-PRINT-HONEST')
  // owr-s2-ov2b (BLOCKS A11, A13): SO-PRINT-FOLLOW's first line asks 5 pieces more than its size rows — their sizes still to follow.
  ids.follow = await orderId('SO-PRINT-FOLLOW')
  await force(`UPDATE "SalesOrderLine" SET quantity = quantity + 5 WHERE id = (SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 AND kind = 'SIZE_GRID' ORDER BY seq LIMIT 1)`, [ids.follow])
  await force(`UPDATE "SalesOrder" SET "depositRequired" = true WHERE id = $1`, [ids.honest])
  await force(`UPDATE "SalesOrderLineSize" SET quantity = 200 WHERE quantity > 0 AND "lineId" IN (SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1)`, [ids.honest])
  if ((await admin(`SELECT 1 FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2'`, [A.tenant])).length === 0) {
    await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), A.tenant])
  }
  redis = testRedis()
  connection = redis.connect()
  localRoot = mkdtempSync(join(tmpdir(), 'factory-print-start-test-'))
  const secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
  const gateway = createGateway({ environment: 'test', redis: connection, prefix: redis.prefix, secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } })
  useFiles(createFilesRuntime({ gateway, local: localFileStore({ root: localRoot, environment: 'test' }) }))
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null), logger: false },
  )
}, 180_000)

afterAll(async () => {
  useFiles(undefined)
  await app?.close()
  await redis?.cleanup()
  await database?.close()
  await db?.close()
  if (localRoot) rmSync(localRoot, { recursive: true, force: true })
}, 60_000)

const start = (id: string) => `/production/orders/${id}/print-and-start`
const versionOf = async (id: string) => (await admin<{ version: number }>(`SELECT version FROM "SalesOrder" WHERE id = $1`, [id]))[0]!.version

describe('2.2 who may print and start', () => {
  it('the designer has no such right (403); another customer’s order answers as unknown', async () => {
    expect((await call('designer', 'GET', `/production/orders/${ids.on}/print-start`)).statusCode).toBe(403)
    expect((await call('designer', 'POST', start(ids.on), { version: await versionOf(ids.on) })).statusCode).toBe(403)
    expect((await refused('sales', 'GET', `/production/orders/${newId()}/print-start`, undefined, 404)).message).toBe('Sales order not found.')
  })
})

describe('2.2 the preview: what it would do', () => {
  it('READY, the work orders still to make, the baskets where the site makes them at print', async () => {
    const preview = await ok('sales', 'GET', `/production/orders/${ids.on}/print-start`)
    expect(preview).toMatchObject({ orderId: ids.on, state: 'READY', printedAt: null, basketsAtPrint: true })
    expect((preview.workOrders as Json[]).every((row) => row.workOrderId === null && row.number === null)).toBe(true)
    expect(preview.baskets.count).toBe(await piecesOf(ids.on))
    expect(JSON.stringify(preview)).not.toMatch(/legalName|price|amount/i)
  })

  it('names the teams the order was given to, the one in charge first; none given: an empty list; one taken off is not named', async () => {
    const teamsNow = async () => (await ok('sales', 'GET', `/production/orders/${ids.on}/print-start`)).teams
    expect(await teamsNow()).toEqual([])
    const [order] = await admin<{ tenantId: string; companyId: string; partyId: string }>(`SELECT "tenantId", "companyId", "partyId" FROM "SalesOrder" WHERE id = $1`, [ids.on])
    for (const [index, name] of ['Made-up team A', 'Made-up team B', 'Made-up team C'].entries()) {
      const teamId = newId()
      await force(`INSERT INTO "Team" (id, "tenantId", "companyId", "siteId", code, name, "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, now())`, [teamId, order!.tenantId, order!.companyId, A.siteA1, `MU-${index}`, name])
      await force(`INSERT INTO "OrderTeam" (id, "tenantId", "companyId", "partyId", "siteId", "salesOrderId", "teamId", "inCharge", "endedAt") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`, [newId(), order!.tenantId, order!.companyId, order!.partyId, A.siteA1, ids.on, teamId, index === 1, index === 2 ? new Date() : null])
    }
    expect(await teamsNow()).toEqual([{ name: 'Made-up team B', inCharge: true }, { name: 'Made-up team A', inCharge: false }])
    await force(`DELETE FROM "OrderTeam" WHERE "salesOrderId" = $1`, [ids.on])
    await force(`DELETE FROM "Team" WHERE code LIKE 'MU-%'`)
  })

  it('owb-ss-lm2a: the sample card says the customer CODE (never the name) and the due day; the design waits while its newest approval is OPEN', async () => {
    const preview = await ok('sales', 'GET', `/production/orders/${ids.off}/print-start`)
    const [order] = await admin<{ companyId: string; partyId: string; due: string | null }>(`SELECT "companyId", "partyId", to_char(coalesce("promiseDate", "requestedDate"), 'YYYY-MM-DD') AS due FROM "SalesOrder" WHERE id = $1`, [ids.off])
    const [party] = await admin<{ code: string; name: string }>(`SELECT code, "legalName" AS name FROM "Party" WHERE id = $1`, [order!.partyId])
    expect(preview.card).toEqual({ customerCode: floorCustomer([party!]) ?? '', dueDate: order!.due, floorLanguages: expect.any(Array) })
    expect(JSON.stringify(preview.card)).not.toContain(party!.name)
    expect(preview.designWaits).toBe(false)
    for (const page of preview.pages as Json[]) {
      expect(page).toHaveProperty('measurement')
      expect(page.contentType === null || /^(application\/pdf|image\/)/.test(page.contentType)).toBe(true)
    }
    // An ARTWORK approval asked on the order and not answered yet: the window warns (it never stops the print).
    const approvalId = newId()
    await force(
      `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", status) VALUES ($1, $2, $3, 'SalesOrder', $4, $5, 'ARTWORK', 'Test: is this design right?', now() + interval '3 days', 'OPEN')`,
      [approvalId, A.tenant, order!.companyId, ids.off, order!.partyId],
    )
    try {
      expect((await ok('sales', 'GET', `/production/orders/${ids.off}/print-start`)).designWaits).toBe(true)
      await force(`UPDATE "ApprovalRequest" SET status = 'APPROVED' WHERE id = $1`, [approvalId])
      expect(await ok('sales', 'GET', `/production/orders/${ids.off}/print-start`)).toMatchObject({ designWaits: false, designBefore: false })
      // The yes, and then another picture on the order: the window says that the yes was for the picture before.
      await force(`UPDATE "SalesOrder" SET "pictureFileId" = $2, "pictureSetAt" = now() + interval '1 minute' WHERE id = $1`, [ids.off, newId()])
      expect(await ok('sales', 'GET', `/production/orders/${ids.off}/print-start`)).toMatchObject({ designWaits: false, designBefore: true })
    } finally {
      await force(`DELETE FROM "ApprovalRequest" WHERE id = $1`, [approvalId])
      await force(`UPDATE "SalesOrder" SET "pictureFileId" = NULL, "pictureSetAt" = NULL WHERE id = $1`, [ids.off])
    }
  })
})

describe('owr-s3-27 — the preview names every refusal the press will give, before the press (one rule: printChecksInCommand)', () => {
  type Problem = { code: string; class: string; workOrderNumber: string | null; words: string }
  /** The press's 409 issues as (code, words): `problem/<CODE>`, the message without its "WO-…: " work order prefix. */
  const pressed = (issues: Json[]) => issues.filter((issue) => String(issue.path).startsWith('problem/')).map((issue) => ({ code: String(issue.path).slice('problem/'.length), words: String(issue.message).replace(/^[^:]*?-\d+: /, '') }))
  const said = (problems: Problem[]) => problems.map((problem) => ({ code: problem.code, words: problem.words }))
  const byWords = (a: { code: string; words: string }, b: { code: string; words: string }) => a.code.localeCompare(b.code) || a.words.localeCompare(b.words)

  it('an order with an open deposit and short materials: the preview lists EXACTLY the press\'s problems, in its words — the material, never the deposit (owr-s2-f15dep)', async () => {
    const before = await admin<{ next: string }>(`SELECT sum("nextValue")::text AS next FROM "NumberSeries" WHERE kind = 'WORK_ORDER'`)
    const preview = await ok('sales', 'GET', `/production/orders/${ids.honest}/print-start`)
    expect(preview.state).toBe('READY') // not printed yet …
    expect(preview.needsMaterialReason).toBe(true) // … and the press asks a reason for the material
    const listed = said(preview.problems as Problem[]).sort(byWords)
    expect(listed.map((problem) => problem.code)).not.toContain('DEPOSIT')
    expect(listed.map((problem) => problem.code)).toContain('MATERIAL')
    // the work orders the print would make have no number yet: their problems name none
    expect((preview.problems as Problem[]).every((problem) => problem.workOrderNumber === null)).toBe(true)
    // the dry run kept nothing: no work order, no number taken, no audit row, no event
    expect(await workOrdersOf(ids.honest)).toEqual([])
    expect(await admin<{ next: string }>(`SELECT sum("nextValue")::text AS next FROM "NumberSeries" WHERE kind = 'WORK_ORDER'`)).toEqual(before)
    expect(await admin(`SELECT 1 FROM "AuditLog" WHERE action = 'production.printStartPreview'`)).toEqual([])
    // the press without a reason for the material answers the same list
    const without = await refused('sales', 'POST', start(ids.honest), { version: await versionOf(ids.honest) }, 409)
    expect(pressed(without.issues).sort(byWords)).toEqual(listed)
    expect(await workOrdersOf(ids.honest)).toEqual([])
  })

  it('what of the material is missing, by name: needed, there, the lines it is for; no money, no supplier; nothing is written', async () => {
    const before = await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "AuditLog"`)
    const read = await ok('sales', 'GET', `/production/orders/${ids.honest}/print-start/materials`)
    expect(read).toMatchObject({ orderId: ids.honest, planned: true })
    expect(read.missing.length).toBeGreaterThan(0)
    const seqs = (await admin<{ seq: number }>(`SELECT seq FROM "SalesOrderLine" WHERE "orderId" = $1`, [ids.honest])).map((row) => row.seq)
    for (const row of read.missing as Json[]) {
      expect(row.name, JSON.stringify(row)).toBeTruthy()
      expect(Number(row.missing)).toBeGreaterThan(0)
      expect(Number(row.needed)).toBeCloseTo(Number(row.there) + Number(row.missing), 3)
      expect(row.lines.length, JSON.stringify(row)).toBeGreaterThan(0)
      expect(seqs).toEqual(expect.arrayContaining(row.lines))
    }
    expect(read.notCounted).toEqual([])
    expect(read.leathers).toEqual([])
    expect(JSON.stringify(read)).not.toMatch(/price|amount|cost|supplier/i)
    expect((await call('designer', 'GET', `/production/orders/${ids.honest}/print-start/materials`)).statusCode).toBe(403)
    expect(await admin(`SELECT count(*)::int AS n FROM "AuditLog"`)).toEqual(before)
  })

  it('an order the press prints: the preview says READY, not refused, and nothing but a warning', async () => {
    const preview = await ok('sales', 'GET', `/production/orders/${ids.on}/print-start`)
    expect(preview).toMatchObject({ state: 'READY', refused: false })
    expect((preview.problems as Problem[]).every((problem) => problem.class === 'WARN')).toBe(true)
    expect(await workOrdersOf(ids.on)).toEqual([])
  })
})

describe('a product with no garment label: said before the press, and made in one press', () => {
  type Problem = { code: string; class: string; params?: Record<string, string | number> }
  let style: { id: string; code: string; revision: string; label: string }
  const labelProblems = async () => ((await ok('sales', 'GET', `/production/orders/${ids.label}/print-start`)).problems as Problem[]).filter((problem) => ['NO_LABEL', 'LABEL_NUMBER', 'LABEL_ROOM', 'LABEL_TEMPLATE'].includes(problem.code))

  beforeAll(async () => {
    ;[style] = (await admin<typeof style>(
      `SELECT s.id::text, s.code, r.id::text AS revision, r."labelTemplateId"::text AS label FROM "SalesOrderLine" l JOIN "Style" s ON s.id = l."styleId" JOIN "StyleRevision" r ON r."styleId" = s.id AND r.status = 'RELEASED' WHERE l."orderId" = $1 AND l.kind = 'SIZE_GRID' ORDER BY l.seq LIMIT 1`,
      [ids.label],
    )) as [typeof style]
    // A new factory: the released revision names no label, and the product has none of its own.
    await force('UPDATE "StyleRevision" SET "labelTemplateId" = NULL WHERE id = $1', [style.revision])
    await force('UPDATE "LabelTemplate" SET "styleId" = NULL WHERE "styleId" = $1', [style.id])
  })
  afterAll(async () => {
    await force('UPDATE "StyleRevision" SET "labelTemplateId" = $2 WHERE id = $1', [style.revision, style.label])
    await force(`UPDATE "Style" SET "garmentTracking" = 'BATCH' WHERE id = $1`, [style.id])
  })

  it('traced by batch it is a warning; with a number on each garment the work does not start; the label made, both are gone and the print goes on', async () => {
    const params = { style: style.code, styleId: style.id }
    expect(await labelProblems()).toEqual([expect.objectContaining({ code: 'NO_LABEL', class: 'WARN', params })])
    await force(`UPDATE "Style" SET "garmentTracking" = 'SERIAL' WHERE id = $1`, [style.id])
    expect(await labelProblems()).toEqual([expect.objectContaining({ code: 'LABEL_NUMBER', class: 'STRUCTURE', params })])
    const stop = await refused('sales', 'POST', start(ids.label), { version: await versionOf(ids.label), materialReason: 'Test: leather on its way', override: { reason: 'Test: without a label', codes: ['NO_LABEL'] } }, 409)
    expect((stop.issues as Json[]).map((issue) => issue.path)).toContain('problem/LABEL_NUMBER')

    const made = await ok('labels', 'POST', '/compliance/labels/standard', { styleId: style.id, companyId: A.companyA }, 201)
    expect(made).toMatchObject({ made: true, label: { code: `LBL-${style.code}` } })
    // From the product's own facts: the maker, the language of who gets it and no other, the fibres of its lining, the phrase for its leather.
    const [label] = await admin<Json>('SELECT status::text, "styleId"::text AS style, languages, "makerName", "makerAddress", composition, "animalOriginPhrase" AS animal FROM "LabelTemplate" WHERE id = $1', [made.label.id])
    expect(label).toMatchObject({ status: 'ACTIVE', style: style.id, languages: ['it'], animal: true })
    expect([label!.makerName, label!.makerAddress].every((words) => words !== '')).toBe(true)
    expect((label!.composition as Json[]).map((part) => part.part)).toContain('lining')
    expect(await labelProblems()).toEqual([])

    // Too narrow for the number of its garments, on each road there is: the work does not start with it, and no reason passes it.
    const width = (labelId: string, mm: number) => force(`UPDATE "LabelTemplate" SET "widthMm" = $2, "heightMm" = 250 WHERE id = $1`, [labelId, mm])
    const tooNarrow = (en: string, it: string) => [expect.objectContaining({ code: 'LABEL_ROOM', class: 'STRUCTURE', said: { en: expect.stringMatching(new RegExp(`too narrow: the serial number.*${en}`)), it: expect.stringMatching(new RegExp(`troppo stretta.*${it}`)) } })]
    const narrow = tooNarrow('Take a wider label', 'Prendi un’etichetta più larga')
    // The product's own label, active since its garments were numbered by batch: by batch it has room, with a number for each it has not.
    await width(made.label.id, 28)
    await force(`UPDATE "Style" SET "garmentTracking" = 'BATCH' WHERE id = $1`, [style.id])
    expect(await labelProblems()).toEqual([])
    // A product and a label of many companies: the batch number is the one of the company whose work it is, not another's longer one.
    const [owner] = await admin<{ style: string | null; label: string | null }>('SELECT s."companyId"::text AS style, l."companyId"::text AS label FROM "Style" s, "LabelTemplate" l WHERE s.id = $1 AND l.id = $2', [style.id, made.label.id])
    const series = newId()
    await force(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) SELECT $1, "tenantId", $2, 'BATCH', 'LONG', '2026', 'YEARLY', 'MADE-UP-{YYYY}-{N:6}', false FROM "Style" WHERE id = $3`, [series, newId(), style.id])
    await force('UPDATE "Style" SET "companyId" = NULL WHERE id = $1', [style.id])
    await force('UPDATE "LabelTemplate" SET "companyId" = NULL WHERE id = $1', [made.label.id])
    expect(await labelProblems()).toEqual([])
    await force('DELETE FROM "NumberSeries" WHERE id = $1', [series])
    await force('UPDATE "Style" SET "companyId" = $2 WHERE id = $1', [style.id, owner!.style])
    await force('UPDATE "LabelTemplate" SET "companyId" = $2 WHERE id = $1', [made.label.id, owner!.label])
    await force(`UPDATE "Style" SET "garmentTracking" = 'SERIAL' WHERE id = $1`, [style.id])
    expect(await labelProblems()).toEqual(narrow)
    const small = await refused('sales', 'POST', start(ids.label), { version: await versionOf(ids.label), materialReason: 'Test: leather on its way', override: { reason: 'Test: the label is narrow', codes: ['NO_LABEL'] } }, 409)
    expect((small.issues as Json[]).map((issue) => issue.path)).toContain('problem/LABEL_ROOM')
    await width(made.label.id, 29)
    expect(await labelProblems()).toEqual([])
    // A label for many products, named by the version; also where the product is no protective clothing.
    await force('UPDATE "StyleRevision" SET "labelTemplateId" = $2 WHERE id = $1', [style.revision, style.label])
    const [usual] = await admin<{ w: string; h: string }>('SELECT "widthMm"::text AS w, "heightMm"::text AS h FROM "LabelTemplate" WHERE id = $1', [style.label])
    await width(style.label, 28)
    // The version is released, so it keeps its label: a new version is the way.
    expect(await labelProblems()).toEqual(tooNarrow('Make a new version', 'Fai una nuova versione'))
    await width(style.label, 29)
    expect(await labelProblems()).toEqual([])
    await force('UPDATE "LabelTemplate" SET "widthMm" = $2::numeric, "heightMm" = $3::numeric WHERE id = $1', [style.label, usual!.w, usual!.h])
    await force('UPDATE "StyleRevision" SET "labelTemplateId" = NULL WHERE id = $1', [style.revision])
    await width(made.label.id, 50)
    const printed = await ok('sales', 'POST', start(ids.label), { version: await versionOf(ids.label), materialReason: 'Test: leather on its way' })
    // The released revision is frozen without a label, so the work order names none: its garments use the product's own.
    expect(await admin(`SELECT DISTINCT "labelTemplateId" AS label FROM "WorkOrder" WHERE id = ANY($1::uuid[]) AND "styleId" = $2`, [printed.workOrders.map((workOrder: Json) => workOrder.id), style.id])).toEqual([{ label: null }])

    // Work that runs keeps the label it froze: its product does not become one number for each garment when that number has no room on it.
    SESSIONS.numbering = office([grant(['product.styles.view', 'product.styles.manage'])])
    const running = printed.workOrders.find((workOrder: Json) => workOrder.styleCode === style.code || workOrder.style?.id === style.id) ?? printed.workOrders[0]
    await force('UPDATE "WorkOrder" SET "labelTemplateId" = $2 WHERE id = $1 AND "styleId" = $3', [running.id, made.label.id, style.id])
    await force(`UPDATE "Style" SET "garmentTracking" = 'BATCH' WHERE id = $1`, [style.id])
    await width(made.label.id, 28)
    // The seed's older orders of this product released garments already: for a moment they are another product's.
    const older = (await admin<{ id: string }>('SELECT id::text AS id FROM "WorkOrder" WHERE "styleId" = $1 AND id <> $2', [style.id, running.id])).map((row) => row.id)
    const ofStyle = (styleId: string) => force('UPDATE "WorkOrder" SET "styleId" = $2 WHERE id = ANY($1::uuid[])', [older, styleId])
    await ofStyle(newId())
    const { version } = (await ok('numbering', 'GET', `/product/styles/${style.id}`)).style
    // On hold it runs too: it comes back with the label it froze.
    const [was] = await admin<{ status: string }>('SELECT status::text FROM "WorkOrder" WHERE id = $1', [running.id])
    for (const status of [was!.status, 'ON_HOLD']) {
      await force('UPDATE "WorkOrder" SET status = $2::"WorkOrderStatus" WHERE id = $1', [running.id, status])
      expect((await refused('numbering', 'PUT', `/product/styles/${style.id}/garment-tracking`, { version, tracking: 'SERIAL' }, 409)).message, status).toMatch(/^A work order runs already with its label\. The label .* is too narrow: the serial number .* That work keeps its label/)
    }
    await force('UPDATE "WorkOrder" SET status = $2::"WorkOrderStatus" WHERE id = $1', [running.id, was!.status])
    await ofStyle(style.id)
    await width(made.label.id, 50)
    await force('UPDATE "WorkOrder" SET "labelTemplateId" = NULL WHERE id = $1', [running.id])
  })
})

// owr-s2-ov2b (design/finish-audit-2026-12-03 BLOCKS A11, A13 "Sizes to follow"; the Owner via the S2 lead 2026-12-04: print anyway): a
// line whose sizes are still to follow prints its KNOWN sizes — the preview and the press say "Line N: N pieces still follow" (a WARN: no
// reason asked), the print's audit keeps it — and the same line takes a later work order when its sizes come (Make work orders).
describe('owr-s2-ov2b: a line whose sizes are still to follow prints its known sizes, the rest a warning; a later work order takes the rest', () => {
  it('the preview warns (no reason asked); the press makes the known sizes of every line; the audit keeps the warning', async () => {
    const lines = await admin<{ id: string; seq: number }>(`SELECT id, seq FROM "SalesOrderLine" WHERE "orderId" = $1 AND kind = 'SIZE_GRID' ORDER BY seq`, [ids.follow])
    const waiting = lines[0]!
    const warning = { code: 'SIZES_TO_FOLLOW', class: 'WARN', workOrderNumber: null, words: `Line ${waiting.seq}: 5 pieces still follow.` }
    const preview = await ok('sales', 'GET', `/production/orders/${ids.follow}/print-start`)
    expect(preview).toMatchObject({ state: 'READY', refused: false })
    // owr-gh-s2-print-words (glitch hunt T8): the numbers of the words, so the window says them in its own language.
    expect(preview.problems).toContainEqual({ ...warning, params: { line: waiting.seq, count: 5 } })
    expect(preview.overrideCodes).not.toContain('SIZES_TO_FOLLOW')
    // gh-s1-desk (glitch hunt 12-07, E12): the customer's design approval still waits — the print goes on, and its row says so (the window
    // tells the printer "The history keeps that you went on.").
    const [so] = await admin<{ companyId: string; partyId: string }>(`SELECT "companyId", "partyId" FROM "SalesOrder" WHERE id = $1`, [ids.follow])
    await force(
      `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", status) VALUES ($1, $2, $3, 'SalesOrder', $4, $5, 'ARTWORK', 'Test: is this design right?', now() + interval '3 days', 'OPEN')`,
      [newId(), A.tenant, so!.companyId, ids.follow, so!.partyId],
    )
    const printed = await ok('sales', 'POST', start(ids.follow), { version: await versionOf(ids.follow), materialReason: 'Test: leather on its way' })
    expect(printed.workOrders.length).toBeGreaterThan(0)
    // Every line's known sizes are on a work order now — the waiting line's too (its size rows, never its 5 without a size).
    const made = await admin<{ id: string; pieces: number; sized: number }>(
      `SELECT l.id, (SELECT coalesce(sum(c.quantity), 0)::int FROM "WorkOrderSize" c WHERE c."salesOrderLineId" = l.id) AS pieces, (SELECT coalesce(sum(s.quantity), 0)::int FROM "SalesOrderLineSize" s WHERE s."lineId" = l.id) AS sized FROM "SalesOrderLine" l WHERE l.id = ANY($1::uuid[]) ORDER BY l.seq`,
      [lines.map((line) => line.id)],
    )
    expect(made.every((line) => line.pieces === line.sized && line.pieces > 0)).toBe(true)
    const [audit] = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordType" = 'SalesOrder' AND "recordId" = $1 AND action = 'production.printAndStart'`, [ids.follow])
    expect(audit!.after.warnings).toContainEqual({ code: 'SIZES_TO_FOLLOW', workOrderNumber: null, words: warning.words })
    expect(audit!.after.warnings).toContainEqual({ code: 'DESIGN_WAITS', workOrderNumber: null, words: 'The customer had not approved the design yet: printed anyway.' }) // gh-s1-desk (E12)
    // Make work orders names the pieces still without a size on the line (the other lines have none), nothing of its sizes open.
    const open = await ok('planner', 'GET', `/production/work-orders/open-lines?salesOrderId=${ids.follow}`)
    expect((open.lines as Json[]).map((line) => [line.id, line.sizesToFollow])).toEqual(lines.map((line, index) => [line.id, index === 0 ? 5 : 0]))
    expect((open.lines as Json[]).every((line) => (line.sizes as Json[]).every((size) => size.open === 0))).toBe(true)
  })

  it('2 of the pieces get their size later (the amendment’s figure, written here): the same line takes a second work order for them', async () => {
    const [waiting] = await admin<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 AND kind = 'SIZE_GRID' ORDER BY seq LIMIT 1`, [ids.follow])
    await force(`UPDATE "SalesOrderLineSize" SET quantity = quantity + 2 WHERE id = (SELECT id FROM "SalesOrderLineSize" WHERE "lineId" = $1 ORDER BY size LIMIT 1)`, [waiting!.id])
    const open = await ok('planner', 'GET', `/production/work-orders/open-lines?salesOrderId=${ids.follow}`)
    const line = (open.lines as Json[]).find((entry) => entry.id === waiting!.id)!
    expect(line.sizesToFollow).toBe(3)
    expect((line.sizes as Json[]).filter((size) => size.open > 0).map((size) => size.open)).toEqual([2])
    const second = await ok('planner', 'POST', '/production/work-orders', { lines: [{ salesOrderLineId: waiting!.id }] }, 201)
    expect(second.workOrder.status).toBe('DRAFT')
    expect(await admin(`SELECT count(DISTINCT "workOrderId")::int AS n FROM "WorkOrderSize" WHERE "salesOrderLineId" = $1`, [waiting!.id])).toEqual([{ n: 2 }])
  })
})

describe('a line that had no size at the print stayed without work: one press starts it when its size is there', () => {
  it('named on the page Now and refused in words while it has no size; then one press makes its work, its basket and its paper, and nothing is made twice', async () => {
    await admin(copyOrderSql(seedA.quality.production.salesOrderId, 'SO-PRINT-LEFT'))
    const left = await orderId('SO-PRINT-LEFT')
    const [late] = await admin<{ id: string; quantity: number }>(`SELECT id::text AS id, quantity FROM "SalesOrderLine" WHERE "orderId" = $1 AND kind = 'SIZE_GRID' ORDER BY seq DESC LIMIT 1`, [left])
    const sizes = await admin<{ id: string; size: string; quantity: number }>(`SELECT id::text AS id, size, quantity FROM "SalesOrderLineSize" WHERE "lineId" = $1 ORDER BY size`, [late!.id])
    const pieces = sizes.reduce((sum, row) => sum + row.quantity, 0)
    // Its sizes are not known when the others are printed.
    const kept = (await admin<{ row: Json }>(`SELECT to_jsonb(s) AS row FROM "SalesOrderLineSize" s WHERE "lineId" = $1`, [late!.id])).map((entry) => entry.row)
    await force(`DELETE FROM "SalesOrderLineSize" WHERE "lineId" = $1`, [late!.id])
    const others = await piecesOf(left)
    const first = await ok('sales', 'POST', start(left), { version: await versionOf(left), materialReason: 'Test: leather on its way' })
    const seen = async () => ((await ok('planner', 'GET', '/production/now')).rows as Json[]).find((row) => row.orderId === left)!
    expect(await seen()).toMatchObject({ toStart: 0, leftOut: late!.quantity })
    const rest = `/production/orders/${left}/make-the-rest`
    const why = await refused('sales', 'POST', rest, {}, 409)
    expect((why.issues as Json[]).map((issue) => [issue.path, issue.words?.it])).toEqual([['refusal/NO_SIZE', expect.stringContaining('taglia')]])

    // The sizes come: the page names the pieces and the press; the goods that are ready may have left already.
    for (const row of kept) await force(`INSERT INTO "SalesOrderLineSize" SELECT * FROM jsonb_populate_record(NULL::"SalesOrderLineSize", $1::jsonb)`, [JSON.stringify(row)])
    const status = (await admin<{ status: string }>(`SELECT status::text AS status FROM "SalesOrder" WHERE id = $1`, [left]))[0]!.status
    await force(`UPDATE "SalesOrder" SET status = 'PARTLY_SHIPPED' WHERE id = $1`, [left])
    try {
      expect(await seen()).toMatchObject({ reason: 'PART_LEFT', act: 'START_REST', group: 'DO', toStart: pieces, leftOut: late!.quantity - pieces })
      const asked = await call('sales', 'POST', rest, {})
      const codes = asked.statusCode === 409 ? (asked.json().error.issues as Json[]).map((issue) => String(issue.path).replace('override/', '')) : []
      const second = asked.statusCode === 200 ? asked.json() : await ok('sales', 'POST', rest, { override: { reason: 'Test: leather on its way', codes } })
      expect(second.baskets).toBe(first.baskets === 0 ? 0 : pieces)
      expect(second.printId).not.toBe(first.printId)
      const cells = await admin<{ line: string; pieces: number }>(`SELECT c."salesOrderLineId"::text AS line, sum(c.quantity)::int AS pieces FROM "WorkOrderSize" c JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE l."orderId" = $1 GROUP BY 1`, [left])
      expect(cells.find((cell) => cell.line === late!.id)!.pieces).toBe(pieces)
      expect(cells.filter((cell) => cell.line !== late!.id).reduce((sum, cell) => sum + cell.pieces, 0)).toBe(others)
      // Its own paper: only this line's page. And a third press starts nothing.
      const [print] = await admin<{ pages: Json[] }>(`SELECT pages FROM "OrderPrint" WHERE id = $1`, [second.printId])
      expect(print!.pages.map((page) => page.salesOrderLineId)).toEqual([late!.id])
      expect(((await refused('sales', 'POST', rest, {}, 409)).issues as Json[]).map((issue) => issue.path)).toEqual(['refusal/PRINTED'])
      expect(await seen()).toMatchObject({ toStart: 0 })
    } finally {
      await force(`UPDATE "SalesOrder" SET status = $2::"SalesOrderStatus" WHERE id = $1`, [left, status])
    }
  })
})

describe('what "Start the rest" never starts, and what it asks although it has no window', () => {
  /** A printed order whose last line had no size then; its sizes are there now. */
  async function withLateLine(number: string) {
    await admin(copyOrderSql(seedA.quality.production.salesOrderId, number))
    const id = await orderId(number)
    const lines = await admin<{ id: string; seq: number }>(`SELECT id::text AS id, seq FROM "SalesOrderLine" WHERE "orderId" = $1 AND kind = 'SIZE_GRID' ORDER BY seq`, [id])
    const late = lines.at(-1)!
    const kept = (await admin<{ row: Json }>(`SELECT to_jsonb(s) AS row FROM "SalesOrderLineSize" s WHERE "lineId" = $1`, [late.id])).map((entry) => entry.row)
    await force(`DELETE FROM "SalesOrderLineSize" WHERE "lineId" = $1`, [late.id])
    const first = await ok('sales', 'POST', start(id), { version: await versionOf(id), materialReason: 'Test: leather on its way' })
    for (const row of kept) await force(`INSERT INTO "SalesOrderLineSize" SELECT * FROM jsonb_populate_record(NULL::"SalesOrderLineSize", $1::jsonb)`, [JSON.stringify(row)])
    return { id, running: lines[0]!, late, first, pieces: kept.reduce((sum, row) => sum + Number(row.quantity), 0), rest: `/production/orders/${id}/make-the-rest` }
  }
  const close = (line: string, closed: boolean) =>
    force(`UPDATE "SalesOrderLine" SET "closedShortQuantity" = ${closed ? 'quantity' : 'NULL'}, "closedShortAt" = ${closed ? 'now()' : 'NULL'}, "closedShortById" = $2, "closeShortReason" = ${closed ? "'Test: they do not want it'" : 'NULL'} WHERE id = $1`, [line, closed ? newId() : null])
  const madeOf = async (line: string) => (await admin<{ n: number }>(`SELECT coalesce(sum(c.quantity), 0)::int AS n FROM "WorkOrderSize" c JOIN "WorkOrder" w ON w.id = c."workOrderId" WHERE c."salesOrderLineId" = $1 AND w.status NOT IN ('DRAFT', 'CANCELLED')`, [line]))[0]!.n
  const asked = async (rest: string, body: Json = {}) => ((await refused('sales', 'POST', rest, body, 409)).issues as Json[]).map((issue) => issue)
  const passing = async (rest: string) => ({ override: { reason: 'Test: they want it now', codes: (await asked(rest)).map((issue) => String(issue.path).replace('override/', '')) } })

  it('a line that was closed: neither the rest nor the first print nor a work order by hand makes it; reopened, it counts again', async () => {
    const { id, late, rest, pieces } = await withLateLine('SO-REST-CLOSED')
    await close(late.id, true)
    expect(((await ok('planner', 'GET', '/production/now')).rows as Json[]).find((row) => row.orderId === id)).toMatchObject({ toStart: 0, leftOut: 0 })
    expect((await asked(rest)).map((issue) => issue.path)).toEqual(['refusal/PRINTED'])
    const byHand = await call('planner', 'POST', '/production/work-orders', { lines: [{ salesOrderLineId: late.id }] })
    expect(byHand.statusCode, byHand.body).toBeGreaterThanOrEqual(400)
    expect(await madeOf(late.id)).toBe(0)
    await close(late.id, false)
    await ok('sales', 'POST', rest, await passing(rest))
    expect(await madeOf(late.id)).toBe(pieces)

    await admin(copyOrderSql(seedA.quality.production.salesOrderId, 'SO-FIRST-CLOSED'))
    const other = await orderId('SO-FIRST-CLOSED')
    const [wanted, unwanted] = [...(await admin<{ id: string }>(`SELECT id::text AS id FROM "SalesOrderLine" WHERE "orderId" = $1 AND kind = 'SIZE_GRID' ORDER BY seq`, [other]))]
    await close(unwanted!.id, true)
    await ok('sales', 'POST', start(other), { version: await versionOf(other), materialReason: 'Test: leather on its way' })
    expect(await madeOf(wanted!.id)).toBeGreaterThan(0)
    expect(await madeOf(unwanted!.id)).toBe(0)
  })

  it('the design still waits for the customer: asked with a tick, in both languages; the history keeps it', async () => {
    const { id, late, rest, pieces } = await withLateLine('SO-REST-DESIGN')
    const [so] = await admin<{ companyId: string; partyId: string }>(`SELECT "companyId", "partyId" FROM "SalesOrder" WHERE id = $1`, [id])
    await force(
      `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", status) VALUES ($1, $2, $3, 'SalesOrder', $4, $5, 'ARTWORK', 'Test: is this design right?', now() + interval '3 days', 'OPEN')`,
      [newId(), A.tenant, so!.companyId, id, so!.partyId],
    )
    const issues = await asked(rest)
    expect(issues.find((issue) => issue.path === 'override/DESIGN_WAITS')!.words).toEqual({ en: 'The customer has not approved the design yet.', it: 'Il cliente non ha ancora approvato la grafica.' })
    expect(await madeOf(late.id)).toBe(0)
    const codes = issues.map((issue) => String(issue.path).replace('override/', ''))
    const done = await ok('sales', 'POST', rest, { override: { reason: 'Test: they want it now', codes } })
    expect(await madeOf(late.id)).toBe(pieces)
    const audits = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordId" = $1 AND action = 'production.printAndStart' ORDER BY at DESC, id DESC`, [id])
    const audit = audits.find((row) => row.after.printId === done.printId)!
    expect((audit.after.warnings as Json[]).filter((warning) => warning.code === 'DESIGN_WAITS')).toHaveLength(1)
    expect(audit.after.overridden.codes).toContain('DESIGN_WAITS')
  })

  it('a sheet of measures that stays out, for who presses may not read measures: asked with a tick, by the line and who may; no file and no name', async () => {
    const { late, rest } = await withLateLine('SO-REST-SHEET')
    // One garment, and its person's sheet on the line.
    await force(`DELETE FROM "SalesOrderLineSize" s WHERE s."lineId" = $1 AND s.id <> (SELECT min(id::text)::uuid FROM "SalesOrderLineSize" WHERE "lineId" = $1)`, [late.id])
    await force(`UPDATE "SalesOrderLineSize" SET quantity = 1 WHERE "lineId" = $1`, [late.id])
    await force(`UPDATE "SalesOrderLine" SET quantity = 1 WHERE id = $1`, [late.id])
    const sheet = newId()
    await force(
      `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, category, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "partyId", "availableAt", "updatedAt")
       SELECT $1, l."tenantId", l."companyId", 'SalesOrderLine', l.id, 'DOCUMENT', 'MEASUREMENTS', 'made-up-sheet-of-ada.pdf', 'application/pdf', 4000, repeat('a', 64), (SELECT id FROM "IntegrationAccount" WHERE "tenantId" = l."tenantId" AND provider = 'R2' ORDER BY id LIMIT 1), $3, 'AVAILABLE', '{OFFICE,PARTNER}', l."partyId", now(), now() FROM "SalesOrderLine" l WHERE l.id = $2`,
      [sheet, late.id, `made-up/${sheet}`],
    )
    SESSIONS['no-measures'] = office([grant(fromTemplate('sales').filter((permission) => permission !== 'sales.measurements.view'))])
    const issues = (await refused('no-measures', 'POST', rest, {}, 409)).issues as Json[]
    const kept = issues.filter((issue) => issue.path === 'override/SHEET_KEPT_BACK')
    const [line] = await admin<{ seq: number }>(`SELECT seq FROM "SalesOrderLine" WHERE id = $1`, [late.id])
    expect(kept).toHaveLength(1)
    expect(kept[0]!.words).toEqual({ en: expect.stringMatching(new RegExp(`^Line ${line!.seq} has a sheet of measures\\. You may not print it\\. Ask .+\\.$`)), it: expect.stringMatching(new RegExp(`^La riga ${line!.seq} ha una scheda misure\\.`)) })
    expect(JSON.stringify(issues)).not.toMatch(new RegExp(`made-up-sheet-of-ada|${sheet}`))
    // Who reads measures prints it with this press: nothing to say.
    expect((await asked(rest)).map((issue) => issue.path)).not.toContain('override/SHEET_KEPT_BACK')
    const done = await ok('no-measures', 'POST', rest, { override: { reason: 'Test: they want it now', codes: issues.map((issue) => String(issue.path).replace('override/', '')) } })
    const [print] = await admin<{ pages: Json[] }>(`SELECT pages FROM "OrderPrint" WHERE id = $1`, [done.printId])
    expect(print!.pages.filter((page) => page.kind === 'MEASUREMENTS')).toEqual([])
    expect(await madeOf(late.id)).toBe(1)
  })

  it('the customer’s own words for a leather are compared after the Confirm too: in the window of the print, and at "Make the rest"', async () => {
    const { id, late, rest, pieces } = await withLateLine('SO-REST-WORDS')
    const says = (words: string) => force(`UPDATE "SalesOrderLine" SET "materialText" = $2 WHERE id = $1`, [late.id, words])
    const leathers = async () => (await ok('sales', 'GET', `/production/orders/${id}/print-start/materials`)).leathers as Json[]
    await says('Seed ostrich, not kangaroo')
    const [seen] = await leathers()
    expect(seen).toMatchObject({ name: 'Seed ostrich, not kangaroo', nameI18n: null })
    expect(seen!.cut.length).toBeGreaterThan(0)
    const issues = await asked(rest)
    const words = issues.find((issue) => issue.path === 'override/LEATHER_NOT_FOLLOWED')!.words as Json
    expect(words.en).toContain('Seed ostrich, not kangaroo')
    expect(words.en).toContain(seen!.cut[0])
    // The very leather that is cut, in the customer's words: nothing to ask.
    await says(`${seen!.cut[0]}, please`)
    expect(await leathers()).toEqual([])
    const left = await asked(rest)
    expect(left.map((issue) => issue.path)).not.toContain('override/LEATHER_NOT_FOLLOWED')
    await ok('sales', 'POST', rest, { override: { reason: 'Test: leather on its way', codes: left.map((issue) => String(issue.path).replace('override/', '')) } })
    expect(await madeOf(late.id)).toBe(pieces)
  })

  it('one prepared work order with the late line and more pieces of one in work: only the late line starts, the others stay prepared', async () => {
    const { id, running, late, rest, pieces, first } = await withLateLine('SO-REST-MIXED')
    await force(`UPDATE "SalesOrderLineSize" SET quantity = quantity + 3 WHERE id = (SELECT id FROM "SalesOrderLineSize" WHERE "lineId" = $1 ORDER BY size LIMIT 1)`, [running.id])
    const draft = (await ok('planner', 'POST', '/production/work-orders', { lines: [{ salesOrderLineId: late.id }, { salesOrderLineId: running.id }] }, 201)).workOrder
    const before = await madeOf(running.id)
    const done = await ok('sales', 'POST', rest, await passing(rest))
    expect([await madeOf(late.id), await madeOf(running.id)]).toEqual([pieces, before])
    expect(done.baskets).toBe(first.baskets === 0 ? 0 : pieces)
    expect(await admin(`SELECT w.status::text AS status, sum(c.quantity)::int AS pieces FROM "WorkOrder" w JOIN "WorkOrderSize" c ON c."workOrderId" = w.id WHERE w.id = $1 GROUP BY 1`, [draft.id])).toEqual([{ status: 'DRAFT', pieces: 3 }])
    expect(await admin(`SELECT count(*)::int AS n FROM "SalesOrder" WHERE id = $1`, [id])).toEqual([{ n: 1 }])
  })
})

describe('2.2 print and start (sales, without workorders.manage)', () => {
  // owr-s2-f15dep (the Owner's word 2026-12-03, "Follow the prototype", rec.js:458): an open deposit never stops the print. The order
  // is not pressed here: the print sheet's test below reads it as never printed.
  it('an open deposit is no problem of the print: the preview names no DEPOSIT', async () => {
    const preview = await ok('sales', 'GET', `/production/orders/${ids.deposit}/print-start`)
    expect(preview.state).toBe('READY')
    expect((preview.problems as { code: string }[]).map((problem) => problem.code)).not.toContain('DEPOSIT')
    expect((await admin(`SELECT status FROM "DepositRequest" WHERE "orderId" = $1`, [ids.deposit])).every((row) => row.status !== 'PAID')).toBe(true)
  })

  it('switch on: the work orders released, one basket a piece, all made at print, no bundle_created; the FIRST print; the event', async () => {
    const version = await versionOf(ids.on)
    // owr-s2-reprint (the lead's door fault 12-02; the Owner's end list 22, M-118): the order read says its FIRST print — none yet
    expect((await ok('sales', 'GET', `/sales/orders/${ids.on}`)).order.chain.printedAt).toBeNull()
    const preview = await ok('sales', 'GET', `/production/orders/${ids.on}/print-start`)
    if (preview.needsMaterialReason) {
      const short = await refused('sales', 'POST', start(ids.on), { version }, 409)
      expect(short.message).toMatch(/Material is short/)
    }
    const printed = await ok('sales', 'POST', start(ids.on), { version, materialReason: 'Test: leather on its way' })
    ids.print = printed.printId
    expect(printed.baskets).toBe(await piecesOf(ids.on))
    const workOrders = await workOrdersOf(ids.on)
    expect(workOrders.length).toBeGreaterThan(0)
    expect(workOrders.every((row) => row.status === 'RELEASED')).toBe(true)
    expect(printed.workOrders.map((row: Json) => row.id).sort()).toEqual(workOrders.map((row) => row.id).sort())
    const baskets = await basketsOf(ids.on)
    expect(baskets).toHaveLength(printed.baskets)
    expect(baskets.every((basket) => basket.madeAtPrint && basket.cutLogIds.length === 0 && basket.quantity === 1)).toBe(true)
    expect(await admin(`SELECT 1 FROM "OutboxEvent" WHERE type = 'production.bundle_created' AND payload->>'bundleId' = ANY($1::text[])`, [baskets.map((basket) => basket.id)])).toEqual([])
    expect(await admin(`SELECT kind::text AS kind, cards FROM "OrderPrint" WHERE "salesOrderId" = $1`, [ids.on])).toEqual([{ kind: 'FIRST', cards: [] }])
    expect((await admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE type = 'production.order_print_started' AND subject = $1`, [ids.on])).map((row) => row.payload)).toEqual([expect.objectContaining({ printId: ids.print, baskets: printed.baskets, partyId: A.customer })])
    const [audit] = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordType" = 'SalesOrder' AND "recordId" = $1 AND action = 'production.printAndStart'`, [ids.on])
    expect(audit!.after).toMatchObject({ printId: ids.print, baskets: printed.baskets })
    // owr-s2-reprint: the order read's chain.printedAt IS the FIRST print's time; printed, the floor not started → still CONFIRMED (the
    // case the order page offers Print again… on)
    const [first] = await admin<{ at: Date }>(`SELECT "createdAt" AS at FROM "OrderPrint" WHERE "salesOrderId" = $1 AND kind = 'FIRST'`, [ids.on])
    const read = (await ok('sales', 'GET', `/sales/orders/${ids.on}`)).order
    expect(read.chain.printedAt).toBe(first!.at.toISOString())
    expect(read.status).toBe('CONFIRMED')
  })

  it('a second FIRST print is refused in words; the preview says PRINTED', async () => {
    const again = await refused('sales', 'POST', start(ids.on), { version: await versionOf(ids.on) }, 409)
    expect(again.issues[0].path).toBe('refusal/PRINTED')
    expect(again.message).toMatch(/^Printed on .*Use Print again/)
    expect((await ok('sales', 'GET', `/production/orders/${ids.on}/print-start`)).state).toBe('PRINTED')
  })

  it('switch off: the work orders released, no basket', async () => {
    // "Start anyway": a tick, no words; the history says that it was ticked.
    const preview = await ok('sales', 'GET', `/production/orders/${ids.off}/print-start`)
    expect(preview.needsMaterialReason).toBe(true)
    const printed = await ok('sales', 'POST', start(ids.off), { version: await versionOf(ids.off), override: { reason: '', codes: ['MATERIAL', ...preview.overrideCodes], ticked: ['MATERIAL', ...preview.overrideCodes] } })
    expect(printed.baskets).toBe(0)
    const [history] = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordType" = 'SalesOrder' AND "recordId" = $1 AND action = 'production.printAndStart'`, [ids.off])
    expect(history!.after.overridden).toMatchObject({ reason: '', ticked: expect.arrayContaining(['MATERIAL']) })
    expect((await workOrdersOf(ids.off)).every((row) => row.status === 'RELEASED')).toBe(true)
    expect(await basketsOf(ids.off)).toEqual([])
  })
})

describe('2.3 print again (the same codes) and the sheet', () => {
  it('AGAIN keeps every code, writes no BundleReprint; the PAPER call of a ticked basket is SOLVED, another stays open', async () => {
    const baskets = await basketsOf(ids.on)
    const [first, second] = baskets
    const codes = baskets.map((basket) => basket.code)
    // Two "Page lost or damaged" calls of the floor (made-up facts: copies of a seeded call row, on two baskets).
    const paper = (await admin<{ id: string }>(`SELECT id FROM "HelpCallType" WHERE "siteId" = $1 AND code = 'PAPER'`, [A.siteA1]))[0]
    expect(paper, 'the base seeds a PAPER call type at the demo site').toBeDefined()
    // Two stations: the database keeps one open call per station and type (HelpCall_one_open_per_station_type).
    const stations = await admin<{ id: string; lineId: string | null }>(`SELECT id, "lineId" FROM "Station" WHERE "siteId" = $1 ORDER BY code LIMIT 2`, [A.siteA1])
    expect(stations).toHaveLength(2)
    const workOrderOf = async (bundleId: string) => (await admin<{ workOrderId: string }>(`SELECT "workOrderId" FROM "Bundle" WHERE id = $1`, [bundleId]))[0]!.workOrderId
    const calls: string[] = []
    for (const [index, basket] of [first!, second!].entries()) {
      const callId = newId()
      const station = stations[index]!
      await force(`INSERT INTO "HelpCall" (id, "tenantId", "siteId", "typeId", "stationId", "lineId", "workOrderId", "bundleId", status, "sentAt") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'SENT', now())`, [callId, A.tenant, A.siteA1, paper!.id, station.id, station.lineId, await workOrderOf(basket.id), basket.id])
      calls.push(callId)
    }
    const again = await ok('sales', 'POST', `/production/orders/${ids.on}/prints`, { reason: 'LOST', pages: [], cards: [{ bundleId: first!.id }] }, 201)
    // owr-s3-fin2 (finish audit row 49; app.js:165): the answer also says what printed and how many baskets say "The design changed"
    expect(again).toEqual({ printId: expect.any(String), printNo: 2, solvedCalls: 1, pages: 0, cards: 1, changedBaskets: 0 })
    expect((await basketsOf(ids.on)).map((basket) => basket.code)).toEqual(codes)
    expect(await admin(`SELECT 1 FROM "BundleReprint" WHERE "bundleId" = ANY($1::uuid[])`, [baskets.map((basket) => basket.id)])).toEqual([])
    expect(await admin(`SELECT status::text AS status, "resolutionCode" FROM "HelpCall" WHERE id = ANY($1::uuid[]) ORDER BY "bundleId" = $2 DESC`, [calls, first!.id])).toEqual([
      { status: 'SOLVED', resolutionCode: 'PRINTED_AGAIN' },
      { status: 'SENT', resolutionCode: null },
    ])
  })

  it('a small change writes ONE note for the floor per work order of the pieces ticked; its words are required', async () => {
    const lineId = (await admin<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1`, [ids.on]))[0]!.id
    expect((await refused('sales', 'POST', `/production/orders/${ids.on}/prints`, { reason: 'SMALL_CHANGE', pages: [{ salesOrderLineId: lineId, page: 1 }], cards: [] }, 400)).issues[0].path).toBe('body/note')
    const printed = await ok('sales', 'POST', `/production/orders/${ids.on}/prints`, { reason: 'SMALL_CHANGE', note: 'The logo moves 2 cm left.', pages: [{ salesOrderLineId: lineId, page: 1 }], cards: [] }, 201)
    // owr-s3-fin2 (finish audit row 50; reprint.js:65): a page printed again also solves the "page lost" call of every basket of its piece
    const onLine = (await admin<{ id: string }>(`SELECT b.id FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" WHERE c."salesOrderLineId" = $1`, [lineId])).map((row) => row.id)
    expect(await admin(`SELECT "bundleId" FROM "HelpCall" WHERE "bundleId" = ANY($1::uuid[]) AND status = 'SENT'`, [onLine])).toEqual([])
    const notes = await admin<{ recordId: string; bodyText: string; forFloor: boolean }>(
      `SELECT t."recordId", m."bodyText", m."forFloor" FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordType" = 'WorkOrder' AND m."bodyText" LIKE 'The design changed:%'`,
    )
    const touched = (await admin<{ id: string }>(`SELECT DISTINCT c."workOrderId" AS id FROM "WorkOrderSize" c WHERE c."salesOrderLineId" = $1`, [lineId])).map((row) => row.id)
    expect(notes.map((note) => note.recordId).sort()).toEqual(touched.sort())
    expect(notes.every((note) => note.forFloor && note.bodyText === 'The design changed: The logo moves 2 cm left.')).toBe(true)
    expect((await admin(`SELECT 1 FROM "OutboxEvent" WHERE type = 'production.floor_note_posted' AND payload->>'salesOrderId' = $1`, [ids.on])).length).toBe(touched.length)
    // owr-s3-fin2 (finish audit row 49; app.js:165): the baskets that now say "The design changed" — the ACTIVE baskets of the noted work orders
    const changed = (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Bundle" WHERE "workOrderId" = ANY($1::uuid[]) AND status = 'ACTIVE'`, [touched]))[0]!.n
    expect(printed).toMatchObject({ pages: 1, cards: 0, changedBaskets: changed })
  })

  it('owb-ss-lm2b: the window reads what was printed again before (newest first) and which basket says its page is lost', async () => {
    const preview = await ok('sales', 'GET', `/production/orders/${ids.on}/print-start`)
    expect((preview.printedAgain as Json[]).map((row) => [row.reason, row.pages, row.cards])).toEqual([
      ['SMALL_CHANGE', 1, 0],
      ['LOST', 0, 1],
    ])
    expect(preview.printedAgain[0]).toMatchObject({ at: expect.any(String), note: 'The logo moves 2 cm left.' })
    expect((preview.printedAgain as Json[]).every((row) => row.by === null || typeof row.by === 'string')).toBe(true)
    // The first AGAIN print solved the first basket's PAPER call; the second basket's call stays open unless the small change printed a
    // page of its piece (owr-s3-fin2, row 50: a page printed again solves its piece's calls too).
    const [, second] = await basketsOf(ids.on)
    const firstLine = (await admin<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1`, [ids.on]))[0]!.id
    const secondOnPage = (await admin(`SELECT 1 FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" WHERE b.id = $1 AND c."salesOrderLineId" = $2`, [second!.id, firstLine])).length > 0
    const current = await ok('sales', 'GET', `/production/orders/${ids.on}/print-sheet`)
    expect((current.cards as Json[]).filter((card) => card.pageLost).map((card) => card.bundleId)).toEqual(secondOnPage ? [] : [second!.id])
    expect((current.cards as Json[]).every((card) => typeof card.salesOrderLineId === 'string')).toBe(true)
  })

  it('the sheet: the customer CODE, never a name or a price; codes and work order numbers; print numbers; the current sheet', async () => {
    const sheet = await ok('sales', 'GET', `/production/orders/${ids.on}/print-sheet?printId=${ids.print}`)
    expect(sheet).toMatchObject({ printId: ids.print, kind: 'FIRST', order: { number: 'SO-PRINT-ON', customerCode: expect.any(String) } })
    expect(JSON.stringify(sheet)).not.toMatch(/legalName|tradeName|Seed Customer One|price|amount/i)
    expect((sheet.cards as Json[]).every((card) => card.code.startsWith('BN') && card.printNo === 1 && card.shipped === false)).toBe(true)
    const current = await ok('sales', 'GET', `/production/orders/${ids.on}/print-sheet`)
    expect(current.cards).toHaveLength((await basketsOf(ids.on)).length)
    expect((current.cards as Json[]).some((card) => card.printNo === 2)).toBe(true)
    expect((await refused('sales', 'GET', `/production/orders/${ids.deposit}/print-sheet`, undefined, 404)).message).toBe('Nothing was printed yet: Print and start the work first.')
  })

  it('under each step ONE more language, and only one that is on at the site that sews it: Urdu, else Italian, else none; the preview names them', async () => {
    const [at] = await admin<{ siteId: string; floorLocales: string[] }>(`SELECT s.id AS "siteId", s."floorLocales" FROM "WorkOrder" w JOIN "Site" s ON s.id = w."siteId" WHERE w.id = $1`, [(await workOrdersOf(ids.on))[0]!.id])
    const speaks = (languages: string[]) => force(`UPDATE "Site" SET "floorLocales" = $2 WHERE id = $1`, [at!.siteId, languages])
    const steps = async (): Promise<Json[]> => ((await ok('sales', 'GET', `/production/orders/${ids.on}/print-sheet`)).cards as Json[]).flatMap((card) => card.steps as Json[])
    try {
      await speaks(['it', 'en', 'ur'])
      expect((await steps()).filter((step) => step.nameUr).length).toBeGreaterThan(0)
      expect((await steps()).filter((step) => step.nameIt && step.nameUr)).toEqual([])
      await speaks(['it', 'en'])
      const italian = await steps()
      expect(italian.filter((step) => step.nameUr)).toEqual([])
      expect(italian.find((step) => step.departmentNumber === 2 || step.departmentNumber === 4)?.nameIt).toMatch(/^(Taglio|Cucitura)$/)
      expect((await ok('sales', 'GET', `/production/orders/${ids.on}/print-start`)).card.floorLanguages).toEqual(['it', 'en'])
      await speaks(['en'])
      expect((await steps()).filter((step) => step.nameUr || step.nameIt)).toEqual([])
    } finally {
      await speaks(at!.floorLocales)
    }
  })
})

// ---- owr-s5-7 step 1 (lane owr-, S5; R6 C13; lead 68's yes 2026-11-30 for S5 to edit S3's print-start/store.ts + order-teams/read.ts) ---------
describe('owr-s5-7 — a molded part (its product type profile marked small parts): ONE basket per size cell at print, and counted so', () => {
  /** The cells (WorkOrderSize) of the order's lines that hold pieces, in id order. */
  const cellsOf = (id: string) => admin<{ id: string; quantity: number }>(`SELECT c.id, c.quantity FROM "WorkOrderSize" c JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE l."orderId" = $1 AND c.quantity > 0 ORDER BY c.id`, [id])
  /** The order's ACTIVE baskets, by their cell. */
  const basketsByCell = (id: string) =>
    admin<{ workOrderSizeId: string; quantity: number; madeAtPrint: boolean }>(`SELECT b."workOrderSizeId", b.quantity, b."madeAtPrint" FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE l."orderId" = $1 AND b.status = 'ACTIVE' ORDER BY b."workOrderSizeId"`, [id])

  /** The styles of the order's lines become a molded part (a made-up profile marked small parts, of their product type); gives back the undo. */
  async function markMolded(id: string, tag: string): Promise<() => Promise<void>> {
    const styles = await admin<{ id: string; productType: string; productTypeProfileId: string | null }>(`SELECT DISTINCT s.id, s."productType"::text AS "productType", s."productTypeProfileId" FROM "Style" s JOIN "SalesOrderLine" l ON l."styleId" = s.id WHERE l."orderId" = $1`, [id])
    const profiles: string[] = []
    for (const style of styles) {
      const profile = newId()
      profiles.push(profile)
      await force(`INSERT INTO "ProductTypeProfile" (id, "tenantId", "companyId", code, name, "productType", "smallParts", "updatedAt") VALUES ($1, $2, $3, $4, 'Molded part (made up)', $5::"ProductType", true, now())`, [profile, A.tenant, A.companyA, `OWR-MOLDED-${tag}-${profiles.length}`, style.productType])
      await force(`UPDATE "Style" SET "productTypeProfileId" = $2 WHERE id = $1`, [style.id, profile])
    }
    return async () => {
      for (const style of styles) await force(`UPDATE "Style" SET "productTypeProfileId" = $2 WHERE id = $1`, [style.id, style.productTypeProfileId])
      for (const profile of profiles) await force(`DELETE FROM "ProductTypeProfile" WHERE id = $1`, [profile])
    }
  }

  it('switch on: the print makes ONE basket per size cell holding all of its pieces (never one across two cells); the teams read counts them', async () => {
    await admin(copyOrderSql(seedA.quality.production.salesOrderId, 'SO-PRINT-MOLDED'))
    const molded = await orderId('SO-PRINT-MOLDED')
    const undo = await markMolded(molded, 'ON')
    try {
      // Counted before the press as the press makes them, though no work order stands yet.
      const before = await ok('sales', 'GET', `/production/orders/${molded}/print-start`)
      const printed = await ok('sales', 'POST', start(molded), { version: await versionOf(molded), materialReason: 'Test: leather on its way' })
      const cells = await cellsOf(molded)
      expect(cells.length).toBeGreaterThan(1)
      expect(printed.baskets).toBe(cells.length)
      expect(before.baskets.count).toBe(cells.length)
      const baskets = await basketsByCell(molded)
      // One basket a cell with the cell's every piece: no cell has two, none spans two (Bundle.workOrderSizeId, KEEP).
      expect(baskets.map((basket) => [basket.workOrderSizeId, basket.quantity])).toEqual(cells.map((cell) => [cell.id, cell.quantity]))
      expect(baskets.every((basket) => basket.madeAtPrint)).toBe(true)
      expect(baskets.reduce((sum, basket) => sum + basket.quantity, 0)).toBe(await piecesOf(molded))
      expect((await ok('planner', 'GET', `/production/orders/${molded}/teams`)).plannedBaskets).toBe(cells.length)
    } finally {
      await undo()
    }
  })

  it('switch off (its cutting makes the baskets): before any basket the teams read counts ONE a molded cell; a style not marked counts one a piece again', async () => {
    await admin(copyOrderSql(seedA.quality.production.salesOrderId, 'SO-PRINT-MOLDED-OFF'))
    const molded = await orderId('SO-PRINT-MOLDED-OFF')
    await force(`UPDATE "SalesOrderLine" SET "siteId" = $2 WHERE "orderId" = $1`, [molded, PLANT2])
    const undo = await markMolded(molded, 'OFF')
    try {
      const printed = await ok('sales', 'POST', start(molded), { version: await versionOf(molded), materialReason: 'Test: leather on its way' })
      expect(printed.baskets).toBe(0)
      const cells = await cellsOf(molded)
      expect(cells.length).toBeGreaterThan(1)
      expect((await ok('planner', 'GET', `/production/orders/${molded}/teams`)).plannedBaskets).toBe(cells.length)
    } finally {
      await undo()
    }
    // The profile's mark gone (and the style not GLOVES): one basket a piece, today's count.
    expect((await ok('planner', 'GET', `/production/orders/${molded}/teams`)).plannedBaskets).toBe(await piecesOf(molded))
  })
})
// ---- end owr-s5-7 step 1

// ---- owr-s3-18 (lane owr-, S3): the order picture's floor stamp never fails a print ---------------------------------------------------
/**
 * Step 6 of the print (sales/orders/floor-designs shareDesignsWithFloor) flags the order's chosen picture for the floor of the
 * site ONLY when the database takes the flag: the current version of a file of the site's own company. A picture "of the whole
 * factory" (StoredFile.companyId null: orders.picture.set and factory_order_picture_check allow it) or a superseded version was
 * refused by factory_stored_file_guard, and the whole print rolled back (409, at every try). Now such a file is left as it is and the
 * print goes on: that floor shows no order picture for the order.
 * Each case prints its own made-up copy of SEED-SO-0002 at site A1 (baskets at print ON: the print sheet has cards). The pictures are
 * made-up file rows of the order (their bytes are never read), written with the triggers off as facts other modules make (the files
 * platform, orders.picture.set); the stamp itself runs through the real route as the runtime login, every guard on. Each refusal
 * case first shows the database refusing that very flag (the premise), in the guard's own words.
 * WRITTEN, NOT RUN (Owner rule). Run with `node scripts/factory/run-pg-tests.mjs print-start`.
 */
describe('owr-s3-18 — the order picture’s floor stamp never fails a print', () => {
  const REASON = 'Print and start the work: the floor sees the design of each line'
  const MATERIAL = 'Test: leather on its way'
  interface FileFacts {
    visibility: string[]
    floorSiteId: string | null
    companyId: string | null
    version: number
    superseded: boolean
  }
  const fileOf = async (id: string): Promise<FileFacts> =>
    (await admin<FileFacts>(`SELECT visibility::text[] AS visibility, "floorSiteId"::text AS "floorSiteId", "companyId"::text AS "companyId", version, ("supersededAt" IS NOT NULL) AS superseded FROM "StoredFile" WHERE id = $1`, [id]))[0]!
  /** The floor flags written on the file (the stamp's audit rows), oldest first. */
  const stampsOf = (id: string) => admin<{ before: Json; after: Json; reason: string | null }>(`SELECT before, after, reason FROM "AuditLog" WHERE "recordType" = 'StoredFile' AND "recordId" = $1 AND action = 'files.setVisibility' ORDER BY at, id`, [id])
  /** The flag the stamp writes, tried by the owner with every trigger on: what the database itself says to it. */
  const flagForFloor = (id: string) => admin(`UPDATE "StoredFile" SET visibility = '{OFFICE,FLOOR}'::"FileAudience"[], "floorSiteId" = $2 WHERE id = $1`, [id, A.siteA1])
  const cardsOf = async (order: string): Promise<Json[]> => (await ok('sales', 'GET', `/production/orders/${order}/print-sheet`)).cards as Json[]

  /** A made-up file row of the order: an AVAILABLE PNG for the office only. `companyId` null: of the whole factory. `later`: a later version of that file. */
  async function pictureFile(order: string, companyId: string | null, name: string, later?: { readonly seriesId: string; readonly versionNo: number }): Promise<string> {
    const id = newId()
    const store = (await admin<{ id: string }>(`SELECT id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, [A.tenant]))[0]!.id
    await force(
      `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "availableAt", "seriesId", "versionNo", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, 'SalesOrder', $4, 'PHOTO', $5, 'image/png', 4000, repeat('a', 64), $6, $7, 'AVAILABLE', '{OFFICE}'::"FileAudience"[], now(), $8, $9, now(), now())`,
      [id, A.tenant, companyId, order, name, store, `t/${A.tenant}/${companyId ? `c/${companyId}` : 'tenant'}/2026/${id}`, later?.seriesId ?? null, later?.versionNo ?? 1],
    )
    return id
  }

  /** A fresh copy of SEED-SO-0002 (CONFIRMED, no work order yet) whose chosen picture is a made-up file of the order. */
  async function orderWithPicture(number: string, of: 'COMPANY' | 'WHOLE_FACTORY'): Promise<{ order: string; file: string; companyId: string }> {
    await admin(copyOrderSql(seedA.quality.production.salesOrderId, number))
    const order = await orderId(number)
    const companyId = (await admin<{ companyId: string }>(`SELECT "companyId"::text AS "companyId" FROM "SalesOrder" WHERE id = $1`, [order]))[0]!.companyId
    const file = await pictureFile(order, of === 'COMPANY' ? companyId : null, `${number} picture (made up).png`)
    // The order's three picture columns, all or none (orders.picture.set writes them; a made-up person set it).
    await force(`UPDATE "SalesOrder" SET "pictureFileId" = $2, "pictureSetAt" = now(), "pictureSetById" = $3 WHERE id = $1`, [order, file, newId()])
    return { order, file, companyId }
  }

  /** The print went through whole: the FIRST print, every work order released, the baskets made. */
  async function expectPrinted(order: string): Promise<void> {
    const printed = await ok('sales', 'POST', start(order), { version: await versionOf(order), materialReason: MATERIAL })
    expect(printed.workOrders.length).toBeGreaterThan(0)
    expect((await workOrdersOf(order)).every((row) => row.status === 'RELEASED')).toBe(true)
    expect(await admin(`SELECT kind::text AS kind FROM "OrderPrint" WHERE "salesOrderId" = $1`, [order])).toEqual([{ kind: 'FIRST' }])
    expect(printed.baskets).toBe(await piecesOf(order))
  }

  /** A question about a design with its own copies of what the customer saw, answered; the content of each file is its letter. Returns the copies' ids. */
  async function designAsk(at: { readonly type?: 'SalesOrder' | 'SalesOrderLine'; readonly id: string; readonly order: string; readonly companyId: string }, status: 'APPROVED' | 'APPROVED_WITH_CHANGES' | 'REFUSED', contents: readonly string[]): Promise<string[]> {
    const id = newId()
    const [so] = await admin<{ partyId: string }>(`SELECT "partyId" FROM "SalesOrder" WHERE id = $1`, [at.order])
    await force(`INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", status) VALUES ($1, $2, $3, $4, $5, $6, 'ARTWORK', 'Test: is this design right?', now() + interval '3 days', 'OPEN')`, [id, A.tenant, at.companyId, at.type ?? 'SalesOrder', at.id, so!.partyId])
    const copies: string[] = []
    for (const content of contents) {
      const copy = await pictureFile(at.order, at.companyId, `Drawing ${content} (made up).png`)
      await force(`UPDATE "StoredFile" SET "recordType" = 'ApprovalRequest', "recordId" = $2, sha256 = repeat($3, 64), visibility = '{OFFICE,PARTNER}'::"FileAudience"[], "partyId" = $4 WHERE id = $1`, [copy, id, content, so!.partyId])
      copies.push(copy)
    }
    await force(`UPDATE "ApprovalRequest" SET status = $2::"ApprovalStatus", answer = 'Test: the logo bigger', "answeredAt" = now(), "typedName" = 'Made-up Buyer' WHERE id = $1`, [id, status])
    return copies
  }
  const printOf = (order: string, who = 'sales') => ok(who, 'GET', `/production/orders/${order}/print-start`)
  const codesOf = (preview: Json) => (preview.problems as Json[]).map((problem) => problem.code)
  const named = (content: string, fileId: string) => ({ fileId, name: `Drawing ${content} (made up).png`, contentType: 'image/png' })

  it('the approved drawing is of the whole order, so no page of it prints: the window asks; one press prints it, the history keeps it, and nothing asks any more', async () => {
    const { order, companyId } = await orderWithPicture('SO-PICTURE-YES', 'COMPANY')
    // Nobody said yes to it: a picture alone asks nothing, and nothing is there to print.
    expect(await printOf(order)).toMatchObject({ drawing: null })
    expect(codesOf(await printOf(order))).not.toContain('DRAWING_NOT_PRINTED')
    expect((await refused('sales', 'POST', `/production/orders/${order}/print-drawing`, {}, 409)).issues).toMatchObject([{ path: 'refusal/NO_DRAWING' }])
    const [copy] = await designAsk({ id: order, order, companyId }, 'APPROVED', ['a'])
    const asked = await printOf(order)
    expect(asked.drawing).toEqual({ files: [named('a', copy!)], printedAt: null })
    expect(asked.overrideCodes).toContain('DRAWING_NOT_PRINTED')
    expect((asked.problems as Json[]).find((problem) => problem.code === 'DRAWING_NOT_PRINTED')!.said).toEqual({
      en: 'The approved drawing is of the whole order: it does not print by itself. Without a page: line 10 · Seed production jacket, line 20 · Seed production jacket.',
      it: 'Il disegno approvato è di tutto l’ordine: non si stampa da solo. Senza pagina: riga 10 · Seed production jacket, riga 20 · Seed production jacket.',
    })
    // The person who prints may open that very file; who may not open the order's files reads no file name.
    expect((await ok('sales', 'GET', `/files/${copy}`)).file).toMatchObject({ id: copy })
    expect((await printOf(order, 'printer')).drawing.files).toEqual([{ ...named('a', copy!), name: null }])
    const no = await refused('sales', 'POST', start(order), { version: await versionOf(order), materialReason: MATERIAL }, 409)
    expect((no.issues as Json[]).map((issue) => issue.path)).toContain('problem/DRAWING_NOT_PRINTED')
    expect(await workOrdersOf(order)).toEqual([])

    expect((await call('buyer', 'POST', `/production/orders/${order}/print-drawing`, {})).statusCode).toBe(403)
    expect(await ok('sales', 'POST', `/production/orders/${order}/print-drawing`, { fileIds: [copy] })).toMatchObject({ files: [{ fileId: copy }], printedAt: expect.any(String) })
    expect(await admin(`SELECT after->'fileIds' AS files FROM "AuditLog" WHERE "recordType" = 'SalesOrder' AND "recordId" = $1 AND action = 'production.printDrawing'`, [order])).toEqual([{ files: [copy] }])
    const after = await printOf(order)
    expect(after.drawing).toMatchObject({ files: [{ fileId: copy }], printedAt: expect.any(String) })
    expect(codesOf(after)).not.toContain('DRAWING_NOT_PRINTED')
    await expectPrinted(order)
  })

  it('what prints is what the yes was about: never the refused drawing that is still the picture of the order', async () => {
    const { order, companyId } = await orderWithPicture('SO-PICTURE-REFUSED', 'COMPANY')
    const at = { id: order, order, companyId }
    await designAsk(at, 'REFUSED', ['a'])
    const refusedOnly = await printOf(order)
    expect(refusedOnly.drawing).toBeNull()
    expect((refusedOnly.problems as Json[]).find((problem) => problem.code === 'DESIGN_NO')!.said.en).toBe('The customer said no to the design. Nobody asked them again since.')
    const [second] = await designAsk(at, 'APPROVED', ['b'])
    const read = await printOf(order)
    expect(read.drawing.files).toEqual([named('b', second!)])
    expect(codesOf(read)).not.toContain('DESIGN_NO')
  })

  it('a yes that the office took back is no yes: nothing of it prints, and each door asks with a tick', async () => {
    const { order, companyId } = await orderWithPicture('SO-PICTURE-BACK', 'COMPANY')
    await designAsk({ id: order, order, companyId }, 'APPROVED', ['a'])
    expect(codesOf(await printOf(order))).not.toContain('DESIGN_NO')
    await force(`UPDATE "ApprovalRequest" SET "reversedAt" = now(), "reversedById" = $2, "reverseReason" = 'Test: they never saw it' WHERE "recordId" = $1`, [order, newId()])
    const read = await printOf(order)
    expect(read).toMatchObject({ drawing: null, designWaits: false, designBefore: false })
    expect(read.overrideCodes).toContain('DESIGN_NO')
    expect((read.problems as Json[]).find((problem) => problem.code === 'DESIGN_NO')!.said).toEqual({ en: 'The customer’s answer about the design was taken back. Nobody asked them again since.', it: 'La risposta del cliente sulla grafica è stata ritirata. Da allora nessuno gliel’ha più chiesto.' })
    const no = await refused('sales', 'POST', start(order), { version: await versionOf(order), materialReason: MATERIAL }, 409)
    expect((no.issues as Json[]).map((issue) => issue.path)).toContain('problem/DESIGN_NO')
    expect(await workOrdersOf(order)).toEqual([])
    // A later yes to the design of ONE line is that line's: the others still have no yes.
    const lines = await admin<{ id: string }>(`SELECT id::text AS id FROM "SalesOrderLine" WHERE "orderId" = $1 AND kind <> 'FEE' ORDER BY seq`, [order])
    expect(lines.length).toBeGreaterThan(1)
    for (const [index, line] of lines.entries()) {
      expect(codesOf(await printOf(order)), `${index} of ${lines.length} lines have a yes of their own`).toContain('DESIGN_NO')
      await designAsk({ type: 'SalesOrderLine', id: line.id, order, companyId }, 'APPROVED', ['c'])
    }
    expect(codesOf(await printOf(order))).not.toContain('DESIGN_NO')
    // One line's no is no word about the others, and is asked while it is that line's last.
    await designAsk({ type: 'SalesOrderLine', id: lines[0]!.id, order, companyId }, 'REFUSED', ['d'])
    await designAsk({ type: 'SalesOrderLine', id: lines[1]!.id, order, companyId }, 'APPROVED', ['c'])
    expect(codesOf(await printOf(order))).toContain('DESIGN_NO')
    // Asked again about the whole order, and a new yes: nothing is asked any more.
    await designAsk({ id: order, order, companyId }, 'APPROVED', ['b'])
    expect(codesOf(await printOf(order))).not.toContain('DESIGN_NO')
    // Out of the way: later cases count what every open order needs.
    await force(`UPDATE "SalesOrder" SET status = 'CANCELLED' WHERE id = $1`, [order])
  })

  it('a yes to the proof of ONE line says nothing about the picture of the order', async () => {
    const { order, companyId } = await orderWithPicture('SO-PICTURE-LINE', 'COMPANY')
    const [line] = await admin<{ id: string }>(`SELECT id::text AS id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1`, [order])
    await designAsk({ type: 'SalesOrderLine', id: line!.id, order, companyId }, 'APPROVED', ['c'])
    const read = await printOf(order)
    expect(read.drawing).toBeNull()
    expect(codesOf(read)).not.toContain('DRAWING_NOT_PRINTED')
  })

  it('"yes, but the logo bigger" approves no drawing: nothing of it prints, and each door asks with a tick', async () => {
    const { order, companyId } = await orderWithPicture('SO-PICTURE-CHANGE', 'COMPANY')
    await designAsk({ id: order, order, companyId }, 'APPROVED_WITH_CHANGES', ['a'])
    const read = await printOf(order)
    expect(read.drawing).toBeNull()
    expect(read.overrideCodes).toContain('DESIGN_NO')
    expect((read.problems as Json[]).find((problem) => problem.code === 'DESIGN_NO')!.said).toEqual({ en: 'The customer said yes to the design, but with a change. Nobody asked them again since.', it: 'Il cliente ha detto di sì alla grafica, ma con una modifica. Da allora nessuno gliel’ha più chiesto.' })
    const no = await refused('sales', 'POST', start(order), { version: await versionOf(order), materialReason: MATERIAL }, 409)
    expect((no.issues as Json[]).map((issue) => issue.path)).toContain('problem/DESIGN_NO')
    await ok('sales', 'POST', start(order), { version: await versionOf(order), materialReason: MATERIAL, override: { reason: '', codes: ['DESIGN_NO'], ticked: ['DESIGN_NO'] } })
  })

  it('a yes to two files: both print and both are kept; what is a line’s page already prints there; a window that shows other files is told', async () => {
    const { order, companyId } = await orderWithPicture('SO-PICTURE-TWO', 'COMPANY')
    const [suit, jacket] = await designAsk({ id: order, order, companyId }, 'APPROVED', ['a', 'b'])
    expect((await printOf(order)).drawing.files).toEqual([named('a', suit!), named('b', jacket!)])
    const url = `/production/orders/${order}/print-drawing`
    expect((await refused('sales', 'POST', url, { fileIds: [suit] }, 409)).issues).toMatchObject([{ path: 'refusal/DRAWING_MOVED' }])
    expect((await printOf(order)).drawing.printedAt).toBeNull()
    await ok('sales', 'POST', url, { fileIds: [jacket, suit] })
    expect(await admin(`SELECT after->'fileIds' AS files FROM "AuditLog" WHERE "recordId" = $1 AND action = 'production.printDrawing'`, [order])).toEqual([{ files: [suit, jacket] }])
    expect((await printOf(order)).drawing.printedAt).toEqual(expect.any(String))

    const other = await orderWithPicture('SO-PICTURE-PAGE', 'COMPANY')
    const lines = await admin<{ id: string }>(`SELECT id::text AS id FROM "SalesOrderLine" WHERE "orderId" = $1 AND kind <> 'FEE' ORDER BY seq`, [other.order])
    expect(lines.length).toBeGreaterThan(1)
    const page = await pictureFile(other.order, other.companyId, 'The page of line 1 (made up).png')
    await force(`UPDATE "StoredFile" SET "recordType" = 'SalesOrderLine', "recordId" = $2, category = 'ARTWORK' WHERE id = $1`, [page, lines[0]!.id])
    const [, second] = await designAsk({ id: other.order, order: other.order, companyId: other.companyId }, 'APPROVED', ['a', 'b'])
    expect((await printOf(other.order)).drawing.files).toEqual([named('b', second!)])
  })

  it('or a tick starts without it, and the history says so; another picture after the yes is no approved drawing', async () => {
    const { order, companyId } = await orderWithPicture('SO-PICTURE-TICK', 'COMPANY')
    await designAsk({ id: order, order, companyId }, 'APPROVED', ['a'])
    const codes = ['DRAWING_NOT_PRINTED']
    const started = await ok('sales', 'POST', start(order), { version: await versionOf(order), materialReason: MATERIAL, override: { reason: '', codes, ticked: codes } })
    const audits = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordId" = $1 AND action = 'production.printAndStart'`, [order])
    expect(audits.find((row) => row.after.printId === started.printId)!.after.overridden.codes).toContain('DRAWING_NOT_PRINTED')

    const other = await orderWithPicture('SO-PICTURE-AFTER', 'COMPANY')
    await designAsk({ id: other.order, order: other.order, companyId: other.companyId }, 'APPROVED', ['a'])
    const next = await pictureFile(other.order, other.companyId, 'A newer picture (made up).png')
    await force(`UPDATE "StoredFile" SET sha256 = repeat('e', 64) WHERE id = $1`, [next])
    await force(`UPDATE "SalesOrder" SET "pictureFileId" = $2, "pictureSetAt" = now() WHERE id = $1`, [other.order, next])
    expect(await printOf(other.order)).toMatchObject({ drawing: null, designBefore: true })
  })

  // ---- which page is which product: a drawing with real pages, each of its own width ------------------------------------------------------------

  const system = () => callerFor(database, systemContext(A.tenant, newId()))
  /** A PDF whose pages have these widths (points): a cut page is known by its width. `locked`: it says that a password holds it. */
  async function pdfOf(widths: readonly number[], locked = false): Promise<Uint8Array> {
    const pdf = await PDFDocument.create()
    for (const width of widths) pdf.addPage([width, 400]).drawText(`Test page ${width}`, { size: 12 })
    if (locked) pdf.context.trailerInfo.Encrypt = pdf.context.register(pdf.context.obj({ Filter: 'Standard' }))
    return pdf.save()
  }
  /** The customer said yes to this PDF for the whole order; `waits`: they have not answered yet. */
  async function yesTo(order: string, companyId: string, drawing: readonly number[] | Uint8Array | null, more: { readonly copies?: readonly string[]; readonly waits?: boolean } = {}): Promise<string> {
    const id = newId()
    const [so] = await admin<{ partyId: string }>(`SELECT "partyId" FROM "SalesOrder" WHERE id = $1`, [order])
    await force(`INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", status) VALUES ($1, $2, $3, 'SalesOrder', $4, $5, 'ARTWORK', 'Test: is this design right?', now() + interval '3 days', 'OPEN')`, [id, A.tenant, companyId, order, so!.partyId])
    const fileOf = async (originalName: string, body: Uint8Array) => (await storeGeneratedFile(processFiles(), system(), { companyId, recordType: 'ApprovalRequest', recordId: id, kind: 'DOCUMENT', originalName, contentType: 'application/pdf', body, visibility: ['OFFICE', 'PARTNER'], partyId: so!.partyId })).id
    const file = drawing === null ? '' : await fileOf('suit-and-jacket.pdf', drawing instanceof Uint8Array ? drawing : await pdfOf(drawing))
    // What the order showed itself went along as a copy, as it does from the order's page.
    for (const from of more.copies ?? []) await force(`UPDATE "StoredFile" copy SET "sourceFileId" = file.id, sha256 = file.sha256 FROM "StoredFile" file WHERE copy.id = $1 AND file.id = $2`, [await fileOf('copy.pdf', await pdfOf([999])), from])
    if (!more.waits) await force(`UPDATE "ApprovalRequest" SET status = 'APPROVED', "answeredAt" = now(), "typedName" = 'Made-up Buyer' WHERE id = $1`, [id])
    return file
  }
  /** What the print asks about the drawing and its pages. */
  const ABOUT = ['DRAWING_NOT_PRINTED', 'PAGE_BEFORE', 'NO_PAGE']
  const saidOf = (read: Json, code: string) => (read.problems as Json[]).find((problem) => problem.code === code)!.said as { en: string; it: string }
  /** A person of the office puts this file on a line, now. */
  const byHand = (file: string, line: string) => force(`UPDATE "StoredFile" SET "recordType" = 'SalesOrderLine', "recordId" = $2, category = 'ARTWORK', sha256 = repeat('9', 64), "createdAt" = now(), "createdById" = $3 WHERE id = $1`, [file, line, newId()])
  /** What a person says in the window, about the state they see. */
  const put = async (url: string, said: object) => ok('sales', 'PUT' as never, url, { seen: (await ok('sales', 'GET', url)).seen, pages: [], ...said })
  const putRefused = async (url: string, said: object, status: number) => refused('sales', 'PUT' as never, url, { seen: (await ok('sales', 'GET', url)).seen, pages: [], ...said }, status)
  /** The live designs of one line. */
  const designsOf = async (line: string) => (await admin<{ id: string }>(`SELECT id::text AS id FROM "StoredFile" WHERE "recordType" = 'SalesOrderLine' AND "recordId" = $1 AND category = 'ARTWORK' AND status = 'AVAILABLE' ORDER BY "createdAt", id`, [line])).map((row) => row.id)
  /** A made-up order out of the way: later cases count what every open order needs. */
  const closed = (order: string) => force(`UPDATE "SalesOrder" SET status = 'CANCELLED' WHERE id = $1`, [order])
  /** Each line with its live designs, as widths of their pages. */
  async function pagesOnLines(order: string): Promise<Record<string, number[][]>> {
    const rows = await admin<{ line: string; account: string; key: string; size: number }>(`SELECT l.seq::text AS line, f."storeAccountId"::text AS account, f."storageKey" AS key, f."sizeBytes"::int AS size FROM "SalesOrderLine" l JOIN "StoredFile" f ON f."recordType" = 'SalesOrderLine' AND f."recordId" = l.id AND f.category = 'ARTWORK' AND f.status = 'AVAILABLE' WHERE l."orderId" = $1 ORDER BY l.seq, f."createdAt"`, [order])
    const out: Record<string, number[][]> = {}
    for (const row of rows) out[row.line] = [...(out[row.line] ?? []), (await PDFDocument.load((await processFiles().storage.read(system(), row.account, row.key, row.size))!)).getPages().map((page) => page.getWidth())]
    return out
  }

  it('a person says once which page is which product: each page is cut out as it is and is that product’s own design from then on', async () => {
    const { order, companyId } = await orderWithPicture('SO-PAGES', 'COMPANY')
    const url = `/production/orders/${order}/drawing-pages`
    const bytes = await pdfOf([300, 500])
    const drawing = await yesTo(order, companyId, bytes)
    const asked = await ok('sales', 'GET', url)
    expect(asked.files).toMatchObject([{ fileId: drawing, name: 'suit-and-jacket.pdf', contentType: 'application/pdf', locked: false, for: expect.arrayContaining([(asked.lines as Json[])[0]!.salesOrderLineId]) }])
    const [first, second] = asked.lines as Json[]
    expect((asked.lines as Json[]).map((line) => [line.own, line.page])).toEqual([[false, null], [false, null]])
    expect(first!.name).toBeTruthy()
    expect(codesOf(await printOf(order))).toContain('DRAWING_NOT_PRINTED')

    // Walls and nonsense: nothing is cut.
    expect((await call('buyer', 'GET', url)).statusCode).toBe(404)
    expect((await call('buyer', 'PUT' as never, url, { seen: 'x', pages: [{ salesOrderLineId: first!.salesOrderLineId, fileId: drawing, page: 1 }] })).statusCode).toBe(404)
    const no = (pages: unknown, status: number) => putRefused(url, { pages }, status)
    expect((await no([{ salesOrderLineId: first!.salesOrderLineId, fileId: drawing, page: 3 }], 400)).message).toBe('This drawing has 2 pages.')
    expect((await no([{ salesOrderLineId: first!.salesOrderLineId, fileId: newId(), page: 1 }], 409)).issues).toMatchObject([{ path: 'refusal/DRAWING_MOVED' }])
    expect((await no([{ salesOrderLineId: newId(), fileId: drawing, page: 1 }], 400)).message).toBe('These pages do not fit the order.')
    expect(await pagesOnLines(order)).toEqual({})

    // Only one said: the other product is still on no paper, and it is asked.
    const one = [{ salesOrderLineId: first!.salesOrderLineId, fileId: drawing, page: 1 }]
    await put(url, { pages: one })
    expect(saidOf(await printOf(order), 'DRAWING_NOT_PRINTED').en).toBe(`The approved drawing is of the whole order: it does not print by itself. Without a page: line ${second!.seq} · ${second!.name}.`)
    const both = [...one, { salesOrderLineId: second!.salesOrderLineId, fileId: drawing, page: 2 }]
    const said = await put(url, { pages: both })
    expect((said.lines as Json[]).map((line) => [line.own, line.page])).toEqual([[false, { fileId: drawing, page: 1 }], [false, { fileId: drawing, page: 2 }]])
    const lines = Object.keys(await pagesOnLines(order))
    expect(await pagesOnLines(order)).toEqual({ [lines[0]!]: [[300]], [lines[1]!]: [[500]] })
    // It is on paper now, the yes is still for this drawing, and the customer sees each page.
    const after = await printOf(order)
    expect(after).toMatchObject({ drawing: null, designBefore: false })
    expect(codesOf(after)).not.toContain('DRAWING_NOT_PRINTED')
    // Each product with its page, chosen and seen: the print asks nothing about the drawing.
    expect((after.overrideCodes as string[]).filter((code) => ABOUT.includes(code))).toEqual([])
    expect(after.drawingPages).toBe(true)
    expect((after.pages as Json[]).filter((page) => page.at === 'NOW').map((page) => page.name)).toEqual([first!.name, second!.name])
    expect(await admin(`SELECT DISTINCT visibility::text[] AS seen, "originalName" AS name FROM "StoredFile" WHERE "recordType" = 'SalesOrderLine' AND "recordId" = $1 AND status = 'AVAILABLE'`, [second!.salesOrderLineId])).toEqual([{ seen: ['OFFICE', 'PARTNER'], name: `${second!.seq as number} · ${second!.name as string} · suit-and-jacket · 2.pdf` }])

    // Said again: nothing new. Changed: the page takes the place of the one before.
    const files = () => admin<{ n: number }>(`SELECT count(*)::int AS n FROM "StoredFile" WHERE "recordType" = 'SalesOrderLine' AND "recordId" = ANY($1)`, [[first!.salesOrderLineId, second!.salesOrderLineId]])
    const count = await files()
    await put(url, { pages: both })
    expect(await files()).toEqual(count)
    await put(url, { pages: [{ ...both[0], page: 2 }, both[1]] })
    expect(await pagesOnLines(order)).toEqual({ [lines[0]!]: [[500]], [lines[1]!]: [[500]] })
    await put(url, { pages: both })

    // The next question to the customer leaves these pages out: they go with their drawing.
    const record = (await ok('sales', 'GET', `/sales/orders/${order}`)).order as Json
    const listed = (record.lines as Json[]).flatMap((line) => line.artwork as Json[])
    expect(listed.map((file) => file.cutPage)).toEqual([true, true])

    // The same drawing approved again is no other one, so its pages stay as they are.
    const stood = [await designsOf(first!.salesOrderLineId), await designsOf(second!.salesOrderLineId)]
    const again = await yesTo(order, companyId, bytes)
    expect([await designsOf(first!.salesOrderLineId), await designsOf(second!.salesOrderLineId)]).toEqual(stood)
    expect((await ok('sales', 'GET', url)).lines).toMatchObject([{ own: false, page: { fileId: again, page: 1 } }, { own: false, page: { fileId: again, page: 2 } }])
    expect(await printOf(order)).toMatchObject({ drawing: null, designBefore: false })
    await closed(order)
  })

  it('a yes to another drawing takes no page away: the print asks by name, and a person keeps the page, gives another one, or none', async () => {
    const { order, companyId } = await orderWithPicture('SO-PAGES-OTHER', 'COMPANY')
    const url = `/production/orders/${order}/drawing-pages`
    const [first, second] = (await ok('sales', 'GET', url)).lines as Json[]
    const [one, two] = [first!.salesOrderLineId as string, second!.salesOrderLineId as string]
    const named = (line: Json) => `line ${line.seq} · ${line.name}`
    const drawing = await yesTo(order, companyId, [300, 500])
    await put(url, { pages: [{ salesOrderLineId: one, fileId: drawing, page: 1 }, { salesOrderLineId: two, fileId: drawing, page: 2 }] })
    const stood = [await designsOf(one), await designsOf(two)]

    // Asked about another drawing: nothing moves, and the print says that these pages are from before the question.
    const asked = await yesTo(order, companyId, [550], { waits: true })
    expect([await designsOf(one), await designsOf(two)]).toEqual(stood)
    expect(saidOf(await printOf(order), 'PAGE_BEFORE').en).toBe(`What prints is from before the question that waits for the customer: ${named(first!)}, ${named(second!)}.`)
    await force(`UPDATE "ApprovalRequest" SET status = 'WITHDRAWN' WHERE id = (SELECT "recordId"::uuid FROM "StoredFile" WHERE id = $1)`, [asked])

    // A yes to a drawing of the second product alone. Both keep their page, and both are asked about.
    const next = await yesTo(order, companyId, [520])
    expect([await designsOf(one), await designsOf(two)]).toEqual(stood)
    const read = await ok('sales', 'GET', url)
    expect(read.lines).toMatchObject([{ own: false, page: null, has: { fileId: stood[0]![0], before: true } }, { own: false, page: null, has: { fileId: stood[1]![0], before: true } }])
    expect(saidOf(await printOf(order), 'PAGE_BEFORE').en).toBe(`What prints is from before the customer’s last yes: ${named(first!)}, ${named(second!)}.`)
    // The second gets its new page: the first is still there, and still asked about by name.
    await put(url, { pages: [{ salesOrderLineId: two, fileId: next, page: 1 }] })
    expect(await designsOf(one)).toEqual(stood[0])
    const left = await printOf(order)
    expect(left.drawing).toBeNull()
    expect(saidOf(left, 'PAGE_BEFORE').en).toBe(`What prints is from before the customer’s last yes: ${named(first!)}.`)

    // "Keep this page": said once for this yes, and the print asks nothing more. Said twice changes nothing.
    for (let time = 0; time < 2; time += 1) await put(url, { pages: [], keep: [one] })
    expect(await designsOf(one)).toEqual(stood[0])
    expect((await ok('sales', 'GET', url)).lines).toMatchObject([{ has: { fileId: stood[0]![0], before: false } }, { page: { fileId: next, page: 1 } }])
    // It is not said to be of the approved drawing.
    expect(((await printOf(order)).pages as Json[]).map((page) => page.at)).toEqual(['KEPT', 'NOW'])
    expect(((await printOf(order)).overrideCodes as string[]).filter((code) => ABOUT.includes(code))).toEqual([])

    // The next yes asks again. "No page here" takes it away, because a person said so; the print names the product that has none.
    await yesTo(order, companyId, [530])
    expect(saidOf(await printOf(order), 'PAGE_BEFORE').it).toBe(`Quello che si stampa è di prima dell’ultimo sì del cliente: riga ${first!.seq} · ${first!.name}, riga ${second!.seq} · ${second!.name}.`)
    const third = ((await ok('sales', 'GET', url)).files as Json[])[0]!.fileId as string
    await put(url, { pages: [{ salesOrderLineId: two, fileId: third, page: 1 }], none: [one] })
    expect(await designsOf(one)).toEqual([])
    const none = await printOf(order)
    expect(codesOf(none)).not.toContain('PAGE_BEFORE')
    expect(saidOf(none, 'NO_PAGE')).toEqual({ en: `No page of the approved drawing prints for ${named(first!)}.`, it: `Nessuna pagina del disegno approvato si stampa per riga ${first!.seq} · ${first!.name}.` })

    // The history of the order has one row for each press of the window, and says which page went to which product.
    const chosen = ((await ok('sales', 'GET', `/sales/orders/${order}/log`)).rows as Json[]).filter((row) => row.action === 'PAGES_CHOSEN')
    expect(chosen).toHaveLength(4)
    expect(chosen[0]!.said).toEqual({ en: `L${named(first!).slice(1)}: no page, ${named(second!)}: page 1.`, it: `Riga ${first!.seq} · ${first!.name}: nessuna pagina, riga ${second!.seq} · ${second!.name}: pagina 1.` })
    // Nothing starts before it is answered in the same window; then the order's history says who, when and which product, to the office alone.
    const body = { version: await versionOf(order), materialReason: MATERIAL }
    expect(((await refused('sales', 'POST', start(order), body, 409)).issues as Json[]).map((issue) => issue.path)).toContain('problem/NO_PAGE')
    await ok('sales', 'POST', start(order), { ...body, override: { reason: '', codes: ['NO_PAGE'], ticked: ['NO_PAGE'] } })
    const log = (await ok('sales', 'GET', `/sales/orders/${order}/log`)).rows as Json[]
    expect(log.find((row) => row.action === 'PRINT_STARTED')).toMatchObject({ at: expect.any(String), said: saidOf(none, 'NO_PAGE') })
    expect(await admin(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "recordId" = $1 AND action = 'production.printAndStart' AND "actorId" IS NOT NULL AND after->'overridden'->'codes' ? 'NO_PAGE'`, [order])).toEqual([{ n: 1 }])
    await closed(order)
  })

  it('a PDF that a password holds is said when the window opens; words that do not fit are refused, and nothing is changed', async () => {
    const { order, companyId } = await orderWithPicture('SO-PAGES-LOCKED', 'COMPANY')
    const url = `/production/orders/${order}/drawing-pages`
    const [first, second] = (await ok('sales', 'GET', url)).lines as Json[]
    const no = (body: object, status: number) => putRefused(url, body, status)
    const page = (line: Json, fileId: string) => ({ salesOrderLineId: line.salesOrderLineId, fileId, page: 1 })
    // Without an approved drawing there is nothing to keep, and no page to take.
    expect((await no({ keep: [first!.salesOrderLineId] }, 409)).issues).toMatchObject([{ path: 'refusal/NO_PAGE_TO_KEEP' }])
    const locked = await yesTo(order, companyId, await pdfOf([330, 530], true))
    expect((await ok('sales', 'GET', url)).files).toMatchObject([{ fileId: locked, locked: true }])
    expect((await no({ pages: [page(first!, locked)] }, 409)).issues).toMatchObject([{ path: 'refusal/DRAWING_LOCKED', words: { it: expect.stringContaining('protetto o danneggiato') } }])
    // A product that has no page keeps none; a product is said once.
    expect((await no({ pages: [], keep: [second!.salesOrderLineId] }, 409)).issues).toMatchObject([{ path: 'refusal/NO_PAGE_TO_KEEP' }])
    expect((await no({ pages: [page(first!, locked)], none: [first!.salesOrderLineId] }, 400)).message).toBe('These pages do not fit the order.')
    expect(await pagesOnLines(order)).toEqual({})
    // The whole drawing can still go to the printer: then nothing is asked about pages.
    await ok('sales', 'POST', `/production/orders/${order}/print-drawing`, {})
    expect(((await printOf(order)).overrideCodes as string[]).filter((code) => ABOUT.includes(code))).toEqual([])
    await closed(order)
  })

  /** What the print asks about the drawing now. */
  const asks = async (order: string) => ((await printOf(order)).overrideCodes as string[]).filter((code) => ABOUT.includes(code))

  it('a yes to the design of ONE product says nothing about the other: its page stays right, and the drawing of the order stays there to choose from', async () => {
    const { order, companyId } = await orderWithPicture('SO-PAGES-ALONE', 'COMPANY')
    const url = `/production/orders/${order}/drawing-pages`
    const [first, second] = (await ok('sales', 'GET', url)).lines as Json[]
    const drawing = await yesTo(order, companyId, [300, 500])
    await put(url, { pages: [{ salesOrderLineId: first!.salesOrderLineId, fileId: drawing, page: 1 }] })
    const page = await designsOf(first!.salesOrderLineId)
    // The other product gets a design of its own, by hand, and the customer says yes to that one alone.
    const hand = await pictureFile(order, companyId, 'By hand (made up).png')
    await byHand(hand, second!.salesOrderLineId)
    await yesTo(order, companyId, null, { copies: [hand] })
    expect([await designsOf(first!.salesOrderLineId), await designsOf(second!.salesOrderLineId)]).toEqual([page, [hand]])
    expect(await asks(order)).toEqual([])
    // It is offered to nobody else; the drawing of the order is still the approved one.
    const window = await ok('sales', 'GET', url)
    expect((window.files as Json[]).map((file) => file.fileId)).toEqual([drawing])
    expect((window.lines as Json[]).map((line) => [line.own, line.page])).toEqual([[false, { fileId: drawing, page: 1 }], [true, null]])
    // A yes to that very page: nothing is asked of it either.
    await yesTo(order, companyId, null, { copies: [page[0]!] })
    expect(await asks(order)).toEqual([])

    // A yes to another drawing of the whole order: both are older than it, also the one that was put on by hand; it can stay with one press.
    const next = await yesTo(order, companyId, [340, 540])
    expect(saidOf(await printOf(order), 'PAGE_BEFORE').en).toBe(`What prints is from before the customer’s last yes: line ${first!.seq} · ${first!.name}, line ${second!.seq} · ${second!.name}.`)
    // The first page is the picture of the order too: it leaves the product, and never the order.
    await force(`UPDATE "SalesOrder" SET "pictureFileId" = $2 WHERE id = $1`, [order, page[0]!])
    await put(url, { pages: [{ salesOrderLineId: first!.salesOrderLineId, fileId: next, page: 1 }], keep: [second!.salesOrderLineId] })
    expect(await admin(`SELECT status::text AS status, category::text AS category FROM "StoredFile" WHERE id = ANY($1) ORDER BY category NULLS FIRST`, [[page[0]!, hand]])).toEqual([{ status: 'AVAILABLE', category: null }, { status: 'AVAILABLE', category: 'ARTWORK' }])
    expect(await asks(order)).toEqual([])
    await put(url, { pages: [], none: [first!.salesOrderLineId] })
    expect(await designsOf(first!.salesOrderLineId)).toEqual([])
    expect(saidOf(await printOf(order), 'DRAWING_NOT_PRINTED').en).toContain(`Without a page: line ${first!.seq} · ${first!.name}.`)
    await closed(order)
  })

  it('whatever could change a page is asked about by the line’s number: another picture, another product, a drawing that was taken away; and it is silent again when a person said it', async () => {
    const { order, companyId } = await orderWithPicture('SO-PAGES-RULE', 'COMPANY')
    const url = `/production/orders/${order}/drawing-pages`
    const [first, second] = (await ok('sales', 'GET', url)).lines as Json[]
    const [one, two] = [first!.salesOrderLineId as string, second!.salesOrderLineId as string]
    // Two lines of one product: only the number tells them apart.
    const named = (line: Json) => `line ${line.seq} · ${line.name}`
    expect(first!.name).toBe(second!.name)
    const drawing = await yesTo(order, companyId, [300, 500])
    await put(url, { pages: [{ salesOrderLineId: one, fileId: drawing, page: 1 }, { salesOrderLineId: two, fileId: drawing, page: 2 }] })
    expect(await asks(order)).toEqual([])

    // The order gets another picture: the yes was for the one before, and so are the pages.
    const picture = await pictureFile(order, companyId, 'Another picture (made up).png')
    await force(`UPDATE "StoredFile" SET sha256 = repeat('d', 64) WHERE id = $1`, [picture])
    await force(`UPDATE "SalesOrder" SET "pictureFileId" = $2, "pictureSetAt" = now() WHERE id = $1`, [order, picture])
    const asked = await printOf(order)
    expect(saidOf(asked, 'PAGE_BEFORE').en).toBe(`What prints is from before the new picture of the order: ${named(first!)}, ${named(second!)}.`)
    expect([asked.drawing, asked.drawingPages, (asked.pages as Json[]).map((page) => page.at)]).toEqual([null, true, ['BEFORE', 'BEFORE']])
    // A tick is about the products a person read: one more since, and the question is read again.
    const old = asked.drawingSeen as string
    await put(url, { keep: [one] })
    const codes = ['PAGE_BEFORE']
    const press = async (drawingSeen: string) => ({ version: await versionOf(order), materialReason: MATERIAL, drawingSeen, override: { reason: '', codes, ticked: codes } })
    expect((await refused('sales', 'POST', start(order), await press(old), 409)).issues).toMatchObject([{ path: 'refusal/DRAWING_ASKS_NOW' }])
    expect(saidOf(await printOf(order), 'PAGE_BEFORE').en).toBe(`What prints is from before the new picture of the order: ${named(second!)}.`)
    await put(url, { keep: [two] })
    expect(await asks(order)).toEqual([])

    // Another product on the line: its page was chosen for the one before.
    await force(`UPDATE "SalesOrderLine" SET "colourwayId" = (SELECT "colourwayId" FROM "SalesOrderLine" WHERE id = $2) WHERE id = $1`, [one, two])
    expect(saidOf(await printOf(order), 'PAGE_BEFORE').en).toBe(`The product was changed after its page was chosen: ${named(first!)}.`)
    await put(url, { keep: [one] })
    expect(await asks(order)).toEqual([])

    // The window is open, and a yes to another drawing comes: "Keep this page" is about what stood on the screen, never about that one.
    const seen = (await ok('sales', 'GET', url)).seen
    const next = await yesTo(order, companyId, [310, 510])
    for (const said of [{ keep: [one, two] }, { none: [one] }]) expect((await refused('sales', 'PUT' as never, url, { seen, pages: [], ...said }, 409)).issues).toMatchObject([{ path: 'refusal/DRAWING_MOVED' }])
    expect(saidOf(await printOf(order), 'PAGE_BEFORE').en).toContain(`${named(first!)}, ${named(second!)}`)
    await put(url, { pages: [{ salesOrderLineId: one, fileId: next, page: 1 }, { salesOrderLineId: two, fileId: next, page: 2 }] })
    expect(await asks(order)).toEqual([])
    // The approved drawing is taken away.
    await force(`UPDATE "StoredFile" SET status = 'DELETED', "deletedAt" = now() WHERE id = $1`, [next])
    expect(saidOf(await printOf(order), 'PAGE_BEFORE').en).toBe(`The drawing of what prints is not there any more: ${named(first!)}, ${named(second!)}.`)
    await closed(order)
  })

  it('a design by hand on one product after the yes, and nothing chosen yet: the other one is asked about; so is a part that was split off', async () => {
    const { order, companyId } = await orderWithPicture('SO-PAGES-HAND', 'COMPANY')
    const url = `/production/orders/${order}/drawing-pages`
    const [first, second] = (await ok('sales', 'GET', url)).lines as Json[]
    const drawing = await yesTo(order, companyId, [300, 500])
    const hand = await pictureFile(order, companyId, 'By hand (made up).png')
    await byHand(hand, second!.salesOrderLineId)
    const read = await printOf(order)
    expect(saidOf(read, 'DRAWING_NOT_PRINTED').en).toBe(`The approved drawing is of the whole order: it does not print by itself. Without a page: line ${first!.seq} · ${first!.name}.`)
    expect([read.drawingPages, (await ok('sales', 'GET', url)).files]).toMatchObject([true, [{ fileId: drawing }]])

    // The approved drawing itself was put on that product by hand: it is this product's design now, and still the drawing of the order. The other one is asked about all the same.
    await force(`UPDATE "StoredFile" copy SET sha256 = file.sha256, "sourceFileId" = file.id FROM "StoredFile" file WHERE copy.id = $1 AND file.id = $2`, [hand, drawing])
    const same = await printOf(order)
    expect(saidOf(same, 'NO_PAGE').en).toBe(`No page of the approved drawing prints for line ${first!.seq} · ${first!.name}.`)
    expect((await ok('sales', 'GET', url)).files).toMatchObject([{ fileId: drawing }])

    // A part of this order: its products are the ones the customer said yes for, and nothing of the drawing came along.
    const part = await orderWithPicture('SO-PAGES-PART', 'COMPANY')
    await force(`UPDATE "SalesOrder" SET "pictureFileId" = NULL, "pictureSetAt" = NULL, "pictureSetById" = NULL WHERE id = $1`, [part.order])
    expect(await asks(part.order)).toEqual([])
    await force(`INSERT INTO "AuditLog" (id, "tenantId", "companyId", at, audience, "actorId", action, "recordType", "recordId", after, "requestId") VALUES ($1, $2, $3, now(), 'OFFICE', $4, 'orders.splitOff', 'SalesOrder', $5, jsonb_build_object('splitFrom', $6::text), 'test-split')`, [newId(), A.tenant, part.companyId, newId(), part.order, order])
    expect(await asks(part.order)).toEqual(['DRAWING_NOT_PRINTED'])
    // What is asked of the first order after the split is not about the part.
    await yesTo(order, companyId, [330, 530])
    expect(((await ok('sales', 'GET', `/production/orders/${part.order}/drawing-pages`)).files as Json[]).map((file) => file.fileId)).toEqual([drawing])
    // Who may not open the order's files reads no name of one.
    expect(((await ok('printer', 'GET', `/production/orders/${part.order}/drawing-pages`)).files as Json[]).map((file) => [file.fileId, file.name])).toEqual([[drawing, '1']])
    await closed(order)
    await closed(part.order)
  })

  it('a file of the customer is nobody’s choice, and neither is the copy that the app makes of it for a second line: both are asked about, and a page can take their place', async () => {
    const { order, companyId } = await orderWithPicture('SO-PAGES-LOGO', 'COMPANY')
    const url = `/production/orders/${order}/drawing-pages`
    const [first, second] = (await ok('sales', 'GET', url)).lines as Json[]
    const [one, two] = [first!.salesOrderLineId as string, second!.salesOrderLineId as string]
    // One row of the customer became two lines: the first has their logo itself, the second a copy that the app made when the order was accepted, after the yes.
    const [logo, copy] = [await pictureFile(order, companyId, 'Logo of the customer (made up).png'), await pictureFile(order, companyId, 'Logo of the customer (made up).png')]
    await byHand(logo, one)
    await force(`UPDATE "StoredFile" SET "createdById" = NULL WHERE id = $1`, [logo])
    // A new picture of the order after its lines came: it is asked about. The picture it began with is no news.
    expect(await asks(order)).toEqual(['PAGE_BEFORE'])
    await force(`UPDATE "SalesOrder" SET "pictureSetAt" = (SELECT min("createdAt") FROM "SalesOrderLine" WHERE "orderId" = $1) WHERE id = $1`, [order])
    expect(await asks(order)).toEqual([])
    const drawing = await yesTo(order, companyId, [300, 500])
    await byHand(copy, two)
    await force(`UPDATE "StoredFile" SET "sourceFileId" = $2 WHERE id = $1`, [copy, logo])
    // As if a person had put it there: only the other one is asked about.
    expect(saidOf(await printOf(order), 'PAGE_BEFORE').en).toBe(`What prints is a file that came with the order, and nobody said that it is the design: line ${first!.seq} · ${first!.name}.`)
    await force(`INSERT INTO "AuditLog" (id, "tenantId", "companyId", at, audience, "actorId", action, "recordType", "recordId", after, "requestId") VALUES ($1, $2, $3, now(), 'OFFICE', $4, 'portalOrdering.carryArtwork', 'StoredFile', $5, '{"carriedFrom":"PortalOrderRequest"}'::jsonb, 'test-carry')`, [newId(), A.tenant, companyId, newId(), copy])
    expect(saidOf(await printOf(order), 'PAGE_BEFORE').en).toBe(`What prints is a file that came with the order, and nobody said that it is the design: line ${first!.seq} · ${first!.name}, line ${second!.seq} · ${second!.name}.`)
    expect((await ok('sales', 'GET', url)).lines).toMatchObject([{ own: true, page: null, has: { fileId: logo, before: true } }, { own: true, page: null, has: { fileId: copy, before: true } }])
    // The page of the approved drawing for one, "keep it" for the other. Their file stays under the page.
    expect((await putRefused(url, { none: [one] }, 409)).issues).toMatchObject([{ path: 'refusal/OWN_DESIGN' }])
    await put(url, { pages: [{ salesOrderLineId: one, fileId: drawing, page: 1 }], keep: [two] })
    expect(await asks(order)).toEqual([])
    const [under, page] = await designsOf(one)
    expect([under, ((await printOf(order)).pages as Json[]).find((line) => line.salesOrderLineId === one)!.fileId]).toEqual([logo, page])
    // The customer sends another file after that: it would print, so it is asked about.
    const later = await pictureFile(order, companyId, 'Another logo (made up).png')
    await byHand(later, two)
    await force(`UPDATE "StoredFile" SET "createdById" = NULL, sha256 = repeat('8', 64) WHERE id = $1`, [later])
    expect(saidOf(await printOf(order), 'PAGE_BEFORE').en).toBe(`What prints is a file that came with the order, and nobody said that it is the design: line ${second!.seq} · ${second!.name}.`)
    await closed(order)
  })

  it('a drawing that came with the order is named beside a line that prints none; what was asked, what a message carries, papers of the app, prices and files of the office are not', async () => {
    const { order, companyId } = await orderWithPicture('SO-PAGES-REFERENCE', 'COMPANY')
    const [first, second] = (await ok('sales', 'GET', `/production/orders/${order}/drawing-pages`)).lines as Json[]
    const came = async (session = 'sales') => (await printOf(order, session)).cameWith as Json
    const sent = async (name: string, more: { readonly line?: string; readonly kind?: string; readonly priced?: boolean; readonly office?: boolean; readonly type?: string } = {}) => {
      const file = await pictureFile(order, companyId, `${name} (made up)`)
      await force(`UPDATE "StoredFile" SET category = NULL, "recordType" = $2, "recordId" = $3, kind = $4::"FileKind", priced = $5, "createdById" = $6, "contentType" = $7, sha256 = $8 WHERE id = $1`, [file, more.line ? 'SalesOrderLine' : 'SalesOrder', more.line ?? order, more.kind ?? 'PHOTO', more.priced === true, more.office ? newId() : null, more.type ?? 'image/png', newId().replaceAll('-', '').padEnd(64, '0')])
      return file
    }
    // The picture that the test's order began with is a photo without a maker too: out of the way.
    await force(`UPDATE "SalesOrder" SET "pictureFileId" = NULL, "pictureSetAt" = NULL, "pictureSetById" = NULL WHERE id = $1`, [order])
    await force(`UPDATE "StoredFile" SET "createdById" = $2 WHERE "recordType" = 'SalesOrder' AND "recordId" = $1`, [order, newId()])
    expect(await came()).toEqual({ files: [], more: 0 })
    const idea = await sent('Idea')
    const logo = await sent('Logo', { line: second!.salesOrderLineId as string, type: 'application/postscript', kind: 'ATTACHMENT' })
    await sent('Confirmation', { kind: 'DOCUMENT', type: 'application/pdf' })
    await sent('List of sizes', { kind: 'ATTACHMENT', type: 'text/csv' })
    await sent('Of the office', { office: true })
    const named = { files: [{ name: 'Idea (made up)', line: null }, { name: 'Logo (made up)', line: second!.seq }], more: 0 }
    expect(await came()).toEqual(named)
    // Who may not open the order's files reads no name of one.
    expect(await came('printer')).toEqual({ files: [], more: 0 })
    // A picture that a message carries, and one that its writer has not sent yet.
    const [so] = await admin<{ partyId: string }>(`SELECT "partyId"::text AS "partyId" FROM "SalesOrder" WHERE id = $1`, [order])
    const unsent = await sent('Not sent yet')
    expect(((await came()).files as Json[]).map((file) => file.name)).toContain('Not sent yet (made up)')
    await force(`INSERT INTO "ChatWait" (id, "tenantId", "companyId", "partyId", "recordType", "recordId", "authorId", "fromPortal", "portalCompanyId", "attachmentFileIds", "goesAt") VALUES ($1, $2, $3, $4, 'SalesOrder', $5, $6, true, $3, ARRAY[$7::uuid], now() + interval '10 seconds')`, [newId(), A.tenant, companyId, so!.partyId, order, newId(), unsent])
    expect(await came()).toEqual(named)
    // The most usual case: that very file is the picture of the order, they were asked with a copy of it, and said yes. It has its own way to the paper.
    await force(`UPDATE "SalesOrder" SET "pictureFileId" = $2, "pictureSetAt" = now(), "pictureSetById" = $3 WHERE id = $1`, [order, idea, newId()])
    await yesTo(order, companyId, null, { copies: [idea] })
    expect(await came()).toEqual({ files: [{ name: 'Logo (made up)', line: second!.seq }], more: 0 })
    // A person of the office puts the other one on its line as its design: it did not come by itself any more.
    await byHand(logo, second!.salesOrderLineId as string)
    expect(await came()).toEqual({ files: [], more: 0 })
    // Many: five are named, the rest is counted.
    for (let index = 0; index < 7; index += 1) await sent(`Photo ${index}`)
    expect(await came()).toMatchObject({ files: { length: 5 }, more: 2 })
    // Every line prints a design: nothing is missed.
    for (const line of [first!, second!]) await byHand(await pictureFile(order, companyId, 'By hand (made up).png'), line.salesOrderLineId as string)
    expect(await came()).toEqual({ files: [], more: 0 })
    await closed(order)
  })

  it('what changed while the pages were being cut is read again: a design put on by hand, and a yes to another drawing', async () => {
    const { order, companyId } = await orderWithPicture('SO-PAGES-MEANWHILE', 'COMPANY')
    const url = `/production/orders/${order}/drawing-pages`
    const hand = await pictureFile(order, companyId, 'By hand (made up).png')
    const drawing = await yesTo(order, companyId, [340, 540])
    const [first, second] = (await ok('sales', 'GET', url)).lines as Json[]
    const no = (line: Json, page: number) => putRefused(url, { pages: [{ salesOrderLineId: line.salesOrderLineId, fileId: drawing, page }] }, 409)
    const meanwhile = (what: () => Promise<unknown>) => {
      between.run = async () => {
        between.run = null
        await what()
      }
    }
    meanwhile(() => byHand(hand, second!.salesOrderLineId))
    expect((await no(second!, 2)).issues).toMatchObject([{ path: 'refusal/OWN_DESIGN' }])
    expect((await no(second!, 2)).issues).toMatchObject([{ path: 'refusal/OWN_DESIGN' }])
    let next = ''
    meanwhile(async () => { next = await yesTo(order, companyId, [350, 550]) })
    expect((await no(first!, 1)).issues).toMatchObject([{ path: 'refusal/DRAWING_MOVED' }])
    expect((await ok('sales', 'GET', url)).files).toMatchObject([{ fileId: next }])
    expect(((await ok('sales', 'GET', url)).lines as Json[]).map((line) => [line.own, line.page])).toEqual([[false, null], [true, null]])
    expect(await designsOf(second!.salesOrderLineId)).toEqual([hand])
    await closed(order)
  })

  // Set by the first case, read by the second (as `ids` above).
  let normal = { order: '', file: '' }

  it('the normal case: a picture of the site’s own company is flagged ONCE for that floor (version + 1, one audit row); the cards never show it', async () => {
    const made = await orderWithPicture('SO-PRINT-PIC', 'COMPANY')
    normal = { order: made.order, file: made.file }
    const before = await fileOf(made.file)
    expect(before).toMatchObject({ visibility: ['OFFICE'], floorSiteId: null, companyId: made.companyId, superseded: false })
    await expectPrinted(made.order)
    expect(await fileOf(made.file)).toEqual({ ...before, visibility: ['OFFICE', 'FLOOR'], floorSiteId: A.siteA1, version: before.version + 1 })
    const stamps = await stampsOf(made.file)
    expect(stamps).toHaveLength(1)
    expect(stamps[0]).toMatchObject({ before: { visibility: ['OFFICE'], floorSiteId: null }, after: { visibility: ['OFFICE', 'FLOOR'], floorSiteId: A.siteA1 }, reason: REASON })
    // owr-s3-25 (26A, the Owner's yes of 2026-12-02): a card shows the product's front, else the design of its line, never the order's picture (the
    // floor still gets that one, stamped above, for its own basket screens). This line has neither: its cards have no picture.
    const cards = await cardsOf(made.order)
    expect(cards.length).toBeGreaterThan(0)
    expect(cards.map((card) => card.pictureFileId)).toEqual(cards.map(() => null))
  })

  it('a second print stamps nothing twice: a second FIRST print is refused, Print again only reads — the file and its ONE audit row stay', async () => {
    expect(normal.order, 'the normal case ran first').not.toBe('')
    const stamped = await fileOf(normal.file)
    expect((await refused('sales', 'POST', start(normal.order), { version: await versionOf(normal.order), materialReason: MATERIAL }, 409)).issues[0].path).toBe('refusal/PRINTED')
    const [basket] = await basketsOf(normal.order)
    expect(basket, 'site A1 makes its baskets at print').toBeDefined()
    await ok('sales', 'POST', `/production/orders/${normal.order}/prints`, { reason: 'LOST', pages: [], cards: [{ bundleId: basket!.id }] }, 201)
    expect(await fileOf(normal.file)).toEqual(stamped)
    expect(await stampsOf(normal.file)).toHaveLength(1)
  })

  it('a picture of the whole factory (no company): the database refuses the flag — the print succeeds and stamps nothing', async () => {
    const made = await orderWithPicture('SO-PRINT-PIC-ALL', 'WHOLE_FACTORY')
    const before = await fileOf(made.file)
    expect(before).toMatchObject({ visibility: ['OFFICE'], floorSiteId: null, companyId: null, superseded: false })
    // The premise: this very flag is refused by the database (before owr-s3-18 the print failed on it).
    await expect(flagForFloor(made.file)).rejects.toThrow(/is shared with a floor, so it belongs to that site's company/)
    await expectPrinted(made.order)
    expect(await fileOf(made.file)).toEqual(before)
    expect(await stampsOf(made.file)).toEqual([])
    // What the floor shows: no order picture for this order (never this office file).
    const cards = await cardsOf(made.order)
    expect(cards.length).toBeGreaterThan(0)
    expect(cards.every((card) => card.pictureFileId !== made.file)).toBe(true)
  })

  it('a superseded picture (a newer version of its file was added, the order still names the old one): the same — printed, nothing stamped', async () => {
    const made = await orderWithPicture('SO-PRINT-PIC-OLD', 'COMPANY')
    await pictureFile(made.order, made.companyId, 'SO-PRINT-PIC-OLD picture, version 2 (made up).png', { seriesId: made.file, versionNo: 2 })
    await force(`UPDATE "StoredFile" SET "supersededAt" = now() WHERE id = $1`, [made.file])
    const before = await fileOf(made.file)
    expect(before).toMatchObject({ visibility: ['OFFICE'], floorSiteId: null, companyId: made.companyId, superseded: true })
    // The premise: a superseded version is never shared more widely (before owr-s3-18 the print failed on it).
    await expect(flagForFloor(made.file)).rejects.toThrow(/is a superseded version: it is never shared more widely/)
    await expectPrinted(made.order)
    expect(await fileOf(made.file)).toEqual(before)
    expect(await stampsOf(made.file)).toEqual([])
    const cards = await cardsOf(made.order)
    expect(cards.length).toBeGreaterThan(0)
    expect(cards.every((card) => card.pictureFileId !== made.file)).toBe(true)
  })
})
// ---- end owr-s3-18

// ---- owr-print-override (the Owner, 2026-12-04): a made-to-measure piece without its measurements prints — a warning, never a stop ----
/**
 * The Owner pressed "Print and start the work" on an order and got "Must be fixed first: … has no measurement template: choose the
 * template its made-to-measure units are measured with." His words: "There could be instances where we completely avoid it or don't use
 * a measurement sheet, so I should be able to print anyway. There must not be such restrictions in anything because, in manufacturing,
 * everything should be able to be overridden." A made-up copy of SEED-SO-0002 (site A1, baskets at print ON) whose first line becomes ONE
 * made-to-measure unit for the customer's seeded rider (the database wants a made-to-measure line to name its profile revision: that rule
 * stays), its measures never reviewed by the factory (no confirmed measurement sheet), of a style flagged made to measure with NO
 * measurement template. Made-up facts, written with the triggers off; the print runs through the real route, every guard on.
 */
describe('owr-print-override — a made-to-measure piece with no measurement template and unreviewed measures: a warning, then printed', () => {
  const REASON = 'Test: we print the design page only, the measurements come later'

  it('the preview warns (MEASUREMENTS, not refused); the press asks a reason, then makes and releases the unit’s work order and its basket; the audits name what it went past', async () => {
    await admin(copyOrderSql(seedA.quality.production.salesOrderId, 'SO-PRINT-MTM'))
    const order = await orderId('SO-PRINT-MTM')
    const lines = await admin<{ id: string; styleId: string; size: string }>(
      `SELECT l.id, l."styleId", (SELECT s.size FROM "SalesOrderLineSize" s WHERE s."lineId" = l.id AND s.quantity > 0 ORDER BY s.size LIMIT 1) AS size FROM "SalesOrderLine" l WHERE l."orderId" = $1 ORDER BY l.seq`,
      [order],
    )
    const unit = lines[0]!
    expect(unit.size, 'the copied line orders a size').toBeTruthy()
    const [profile] = await admin<{ id: string; reviewStatus: string; garmentType: string }>(`SELECT id, "reviewStatus"::text AS "reviewStatus", "garmentType" FROM "MeasurementProfile" WHERE "tenantId" = $1 AND "partyId" = $2 ORDER BY "garmentType", revision LIMIT 1`, [A.tenant, A.customer])
    expect(profile, 'the parties seed measures a rider of the customer').toBeDefined()
    expect(profile!.reviewStatus).not.toBe('CONFIRMED')
    // ONE made-to-measure unit (its base size one of the line's sizes), the order's other lines gone.
    await force(`DELETE FROM "SalesOrderLineSize" WHERE "lineId" IN (SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1)`, [order])
    await force(`DELETE FROM "SalesOrderLine" WHERE "orderId" = $1 AND id <> $2`, [order, unit.id])
    await force(`UPDATE "SalesOrderLine" SET kind = 'MADE_TO_MEASURE', "measurementProfileId" = $2, "baseSize" = $3, quantity = 1 WHERE id = $1`, [unit.id, profile!.id, unit.size])
    const [style] = await admin<{ code: string; mtmAllowed: boolean; measurementTemplateId: string | null }>(`SELECT code, "mtmAllowed", "measurementTemplateId" FROM "Style" WHERE id = $1`, [unit.styleId])
    await force(`UPDATE "Style" SET "mtmAllowed" = true, "measurementTemplateId" = NULL WHERE id = $1`, [unit.styleId])
    // Its certificate covers what is made to measure (the law's own question: production/baskets/check-once has the one that does not).
    await force(`UPDATE "CertificateCoverage" SET "allowsMadeToMeasure" = true WHERE "styleId" = $1`, [unit.styleId])
    try {
      // 1. The preview: warnings only (no WORK_ORDERS, no CELLS stop), a reason asked; nothing kept.
      const preview = await ok('sales', 'GET', `/production/orders/${order}/print-start`)
      expect(preview).toMatchObject({ state: 'READY', refused: false, overrideCodes: ['MEASUREMENTS', 'MEASURES_NOT_COMPARED'] })
      const problems = preview.problems as { code: string; class: string; words: string }[]
      expect(problems.every((problem) => problem.class === 'WARN'), JSON.stringify(problems)).toBe(true)
      const measures = problems.filter((problem) => problem.code === 'MEASUREMENTS')
      expect(measures.map((problem) => problem.words)).toEqual([
        expect.stringContaining(`${style!.code} has no measurement template: choose the template its made-to-measure units are measured with.`),
        expect.stringContaining('wait for the factory review'),
      ])
      // Its record says a chest, and the sizes a height too: what was not compared is said, by the place and never with a number.
      expect(problems.find((problem) => problem.code === 'MEASURES_NOT_COMPARED')!.words).toMatch(/^Line \d+: not compared with the certificate: height\.$/)
      expect(await workOrdersOf(order)).toEqual([])

      // 2. The press without the reason: 409 in words, every warning listed; nothing kept.
      const version = await versionOf(order)
      const material = preview.needsMaterialReason ? { materialReason: 'Test: leather on its way' } : {}
      const asked = await refused('sales', 'POST', start(order), { version, ...material }, 409)
      expect(asked.message).toBe('The work can start anyway: say why (the reason is kept with the release).')
      expect(asked.issues.map((issue: Json) => issue.path)).toContain('problem/MEASUREMENTS')
      expect(await workOrdersOf(order)).toEqual([])
      expect(await admin(`SELECT 1 FROM "OrderPrint" WHERE "salesOrderId" = $1`, [order])).toEqual([])

      // 3. With the reason: printed — the unit's work order made and RELEASED (its one cell names the profile), its one basket made at print.
      // owr-ov-b1: the override kit's shape — a reason too short, or the code not named, is still refused.
      expect((await call('sales', 'POST', start(order), { version, ...material, override: { reason: 'no', codes: ['MEASUREMENTS', 'MEASURES_NOT_COMPARED'] } })).statusCode).toBe(400)
      expect((await refused('sales', 'POST', start(order), { version, ...material, override: { reason: REASON, codes: ['BOM_GAP'] } }, 409)).issues.map((issue: Json) => issue.path)).toContain('problem/MEASUREMENTS')
      const printed = await ok('sales', 'POST', start(order), { version, ...material, override: { reason: REASON, codes: ['MEASUREMENTS', 'MEASURES_NOT_COMPARED'] } })
      const made = await workOrdersOf(order)
      expect(made).toHaveLength(1)
      expect(made[0]!.status).toBe('RELEASED')
      expect(printed.workOrders.map((row: Json) => row.id)).toEqual([made[0]!.id])
      expect(await admin(`SELECT w.kind::text AS kind, c."measurementProfileId", c.size, c.quantity FROM "WorkOrder" w JOIN "WorkOrderSize" c ON c."workOrderId" = w.id WHERE w.id = $1`, [made[0]!.id])).toEqual([
        { kind: 'MADE_TO_MEASURE', measurementProfileId: profile!.id, size: unit.size, quantity: 1 },
      ])
      expect(printed.baskets).toBe(1)
      expect((await basketsOf(order)).map((basket) => [basket.madeAtPrint, basket.quantity])).toEqual([[true, 1]])
      // A body measurement page never reaches the floor: the FIRST print holds design pages only.
      const [first] = await admin<{ pages: Json[] }>(`SELECT pages FROM "OrderPrint" WHERE "salesOrderId" = $1 AND kind = 'FIRST'`, [order])
      expect(first!.pages.every((page) => page.kind === undefined)).toBe(true)

      // 4. The print's audit names every warning it went past (`warnings`) and the override kit's note; the release's keeps its
      // override and CELLS OVERRIDDEN.
      const [printAudit] = await admin<{ after: Json; reason: string | null }>(`SELECT after, reason FROM "AuditLog" WHERE "recordType" = 'SalesOrder' AND "recordId" = $1 AND action = 'production.printAndStart'`, [order])
      expect(printAudit!.after).toMatchObject({ printId: printed.printId, overridden: { codes: expect.arrayContaining(['MEASUREMENTS', 'MEASURES_NOT_COMPARED']) } })
      expect((printAudit!.after.warnings as Json[]).filter((entry) => entry.code === 'MEASUREMENTS').map((entry) => entry.words)).toEqual(measures.map((problem) => problem.words))
      expect(printAudit!.reason ?? printAudit!.after.overridden.reason).toBeTruthy()
      const [releaseAudit] = await admin<{ after: Json; reason: string | null }>(`SELECT after, reason FROM "AuditLog" WHERE "recordType" = 'WorkOrder' AND "recordId" = $1 AND after->>'status' = 'RELEASED'`, [made[0]!.id])
      expect(releaseAudit!.after.checks).toContainEqual({ code: 'CELLS', state: 'OVERRIDDEN' })
      // The override kit's note (owr-b-61) on the release's row too: every audit row of the print carries it.
      expect(releaseAudit!.after.overridden).toMatchObject({ codes: expect.arrayContaining(['MEASUREMENTS']) })
      // The kit's reason is the press's when no material reason was asked (one reason field in the window).
      if (!preview.needsMaterialReason) expect(releaseAudit!.after.overridden.reason).toBe(REASON)
      // The release row's reason: the material's when the window asked it (the same words), else the kit's.
      expect(releaseAudit!.reason).toBe(preview.needsMaterialReason ? 'Test: leather on its way' : REASON)
    } finally {
      await force(`UPDATE "Style" SET "mtmAllowed" = $2, "measurementTemplateId" = $3 WHERE id = $1`, [unit.styleId, style!.mtmAllowed, style!.measurementTemplateId])
    }
  })
})
// ---- end owr-print-override

// ── owr-ov-b3 (design/finish-audit-2026-12-03 BLOCKS B9; the override kit): Print and start of a style whose spec is still a draft ──
/**
 * SEED-JKT-01 (the product seed: revision 1 DRAFT, nothing released) on a made-up copy of SEED-SO-0002: the print makes its work order to
 * that draft. For a holder of product.bom.release it is "Release revision 1 and start" — a warning (REVISION_DRAFT) and the product's own
 * stops the preview's rolled-back try found; for Sales (no such right) a stop, as before. The press, when nothing else stops it, releases
 * the revision first and then the work order. A made-up certificate covers the jacket (Category II PPE).
 */
describe('owr-ov-b3: Print and start of a style whose revision is a draft — "Release revision 1 and start" (B9)', () => {
  const jacket = idOf('product:style:JKT-01')
  const blk = idOf('product:colourway:JKT-01:BLK')
  const draftRevision = idOf('product:revision:JKT-01:1')

  it('the preview warns for the keeper (REVISION_DRAFT) and stops Sales; the press releases the draft first, then the work order', async () => {
    SESSIONS['keeper'] = office([grant([...fromTemplate('sales'), 'workorders.view', 'product.bom.view', 'product.bom.release', 'product.release.override'])])
    await database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) => {
      const certificateId = newId()
      await client.certificate.create({
        data: { id: certificateId, holderPartyId: A.customer, standard: 'EN 17092-3:2020', number: 'TEST-CERT-PRINT-B9', notifiedBodyName: 'Made-up Notified Body', notifiedBodyNumber: '9999', modelReference: 'SEED-JKT-01', validFrom: new Date('2026-01-01T00:00:00.000Z'), validTo: new Date('2030-12-31T00:00:00.000Z'), status: 'VALID', statusChangedAt: new Date() },
        select: { id: true },
      })
      await client.certificateCoverage.create({ data: { id: newId(), certificateId, styleId: jacket, sizes: ['50', '52', '54'] }, select: { id: true } })
    })
    await admin(copyOrderSql(seedA.quality.production.salesOrderId, 'SO-PRINT-B9'))
    const order = await orderId('SO-PRINT-B9')
    // One line of the draft jacket in black, its own sizes kept (the jacket's range is 50, 52, 54; made-up facts, triggers off).
    const [first] = await admin<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1`, [order])
    await force(`DELETE FROM "SalesOrderLineSize" WHERE "lineId" IN (SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 AND id <> $2)`, [order, first!.id])
    await force(`DELETE FROM "SalesOrderLine" WHERE "orderId" = $1 AND id <> $2`, [order, first!.id])
    await force(`UPDATE "SalesOrderLine" SET "styleId" = $2, "colourwayId" = $3, "styleRevisionId" = NULL WHERE id = $1`, [first!.id, jacket, blk])
    await force(`DELETE FROM "SalesOrderLineSize" WHERE "lineId" = $1 AND size NOT IN ('50', '52', '54')`, [first!.id])

    type Problem = { code: string; class: string; words: string }
    const sales = await ok('sales', 'GET', `/production/orders/${order}/print-start`)
    expect((sales.problems as Problem[]).find((problem) => problem.code === 'REVISION')).toMatchObject({ class: 'STRUCTURE', words: expect.stringContaining('Version 1 is DRAFT') })
    expect(sales.overrideCodes).not.toContain('REVISION_DRAFT')
    const keeper = await ok('keeper', 'GET', `/production/orders/${order}/print-start`)
    expect((keeper.problems as Problem[]).find((problem) => problem.code === 'REVISION_DRAFT')).toMatchObject({ class: 'WARN' })
    expect(keeper.overrideCodes).toContain('REVISION_DRAFT')
    // The dry run kept nothing: the revision is still a draft.
    expect((await admin(`SELECT status::text AS status FROM "StyleRevision" WHERE id = $1`, [draftRevision]))[0]).toEqual({ status: 'DRAFT' })
    if (keeper.refused) {
      // Something else stops it here (said in the preview): the press refuses with it, the revision stays a draft.
      await refused('keeper', 'POST', start(order), { version: await versionOf(order) }, 409)
      expect((await admin(`SELECT status::text AS status FROM "StyleRevision" WHERE id = $1`, [draftRevision]))[0]).toEqual({ status: 'DRAFT' })
      return
    }
    const reason = 'The spec is the customer’s PDF; the draft goes as it is (made up)'
    const printed = await ok('keeper', 'POST', start(order), { version: await versionOf(order), ...(keeper.needsMaterialReason ? { materialReason: 'Test: leather on its way' } : {}), override: { reason, codes: keeper.overrideCodes } })
    expect(printed.workOrders).toHaveLength(1)
    expect((await admin(`SELECT status::text AS status FROM "StyleRevision" WHERE id = $1`, [draftRevision]))[0]).toEqual({ status: 'RELEASED' })
    expect((await admin(`SELECT status::text AS status, "styleRevisionId" FROM "WorkOrder" WHERE id = $1`, [printed.workOrders[0].id]))[0]).toEqual({ status: 'RELEASED', styleRevisionId: draftRevision })
  })
})
// ── end owr-ov-b3 ──

// ── owr-ov-bmig (design/finish-audit-2026-12-03 BLOCKS B4; the override kit + its database half) ──
/**
 * A made-to-measure line that names NO measurement profile (its measures in the order's files): the print could not make its work order
 * (WORK_ORDERS). Now the preview warns (MEASUREMENTS, "names no measurement profile"), the press asks a reason, then makes the unit's
 * work order — its one cell of 1 with no profile, which the cell and release guards let through with the same code — and releases it.
 * A made-up copy of SEED-SO-0002, its first line one unit of a style flagged made to measure; written with the triggers off.
 */
describe('owr-ov-bmig (B4): a made-to-measure unit with no measurement profile prints with a reason', () => {
  const REASON = 'Test: the rider sent the measures as a PDF, they are in the order files'

  it('the preview warns (MEASUREMENTS); the press asks why, then makes and releases the unit with no profile', async () => {
    await admin(copyOrderSql(seedA.quality.production.salesOrderId, 'SO-PRINT-B4'))
    const order = await orderId('SO-PRINT-B4')
    const lines = await admin<{ id: string; styleId: string; size: string }>(
      `SELECT l.id, l."styleId", (SELECT s.size FROM "SalesOrderLineSize" s WHERE s."lineId" = l.id AND s.quantity > 0 ORDER BY s.size LIMIT 1) AS size FROM "SalesOrderLine" l WHERE l."orderId" = $1 ORDER BY l.seq`,
      [order],
    )
    const unit = lines[0]!
    await force(`DELETE FROM "SalesOrderLineSize" WHERE "lineId" IN (SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1)`, [order])
    await force(`DELETE FROM "SalesOrderLine" WHERE "orderId" = $1 AND id <> $2`, [order, unit.id])
    await force(`UPDATE "SalesOrderLine" SET kind = 'MADE_TO_MEASURE', "measurementProfileId" = NULL, "baseSize" = $2, quantity = 1 WHERE id = $1`, [unit.id, unit.size])
    const [style] = await admin<{ mtmAllowed: boolean }>(`SELECT "mtmAllowed" FROM "Style" WHERE id = $1`, [unit.styleId])
    await force(`UPDATE "Style" SET "mtmAllowed" = true WHERE id = $1`, [unit.styleId])
    await force(`UPDATE "CertificateCoverage" SET "allowsMadeToMeasure" = true WHERE "styleId" = $1`, [unit.styleId])
    try {
      const preview = await ok('sales', 'GET', `/production/orders/${order}/print-start`)
      expect(preview).toMatchObject({ refused: false })
      expect(preview.overrideCodes).toContain('MEASUREMENTS')
      expect((preview.problems as { code: string; words: string }[]).filter((problem) => problem.code === 'MEASUREMENTS').map((problem) => problem.words)).toContainEqual(expect.stringContaining('names no measurement profile'))
      expect(await workOrdersOf(order)).toEqual([])

      const version = await versionOf(order)
      const material = preview.needsMaterialReason ? { materialReason: 'Test: leather on its way' } : {}
      await refused('sales', 'POST', start(order), { version, ...material }, 409)
      expect(await workOrdersOf(order)).toEqual([])

      const printed = await ok('sales', 'POST', start(order), { version, ...material, override: { reason: REASON, codes: preview.overrideCodes } })
      const made = await workOrdersOf(order)
      expect(made).toHaveLength(1)
      expect(made[0]!.status).toBe('RELEASED')
      expect(printed.workOrders.map((row: Json) => row.id)).toEqual([made[0]!.id])
      expect(await admin(`SELECT w.kind::text AS kind, c."measurementProfileId", c.size, c.quantity FROM "WorkOrder" w JOIN "WorkOrderSize" c ON c."workOrderId" = w.id WHERE w.id = $1`, [made[0]!.id])).toEqual([
        { kind: 'MADE_TO_MEASURE', measurementProfileId: null, size: unit.size, quantity: 1 },
      ])
      const [releaseAudit] = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordType" = 'WorkOrder' AND "recordId" = $1 AND after->>'status' = 'RELEASED'`, [made[0]!.id])
      expect(releaseAudit!.after.overridden).toMatchObject({ codes: expect.arrayContaining(['MEASUREMENTS']), reason: expect.any(String) })
    } finally {
      await force(`UPDATE "Style" SET "mtmAllowed" = $2 WHERE id = $1`, [unit.styleId, style!.mtmAllowed])
    }
  })

  it('a unit whose order names no size: the size its product starts from, or "to measure" for a product that has no sizes', async () => {
    const one = async (number: string) => {
      await admin(copyOrderSql(seedA.quality.production.salesOrderId, number))
      const order = await orderId(number)
      const [unit] = await admin<{ id: string; styleId: string }>(`SELECT id, "styleId" FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1`, [order])
      await force(`DELETE FROM "SalesOrderLineSize" WHERE "lineId" IN (SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1)`, [order])
      await force(`DELETE FROM "SalesOrderLine" WHERE "orderId" = $1 AND id <> $2`, [order, unit!.id])
      await force(`UPDATE "SalesOrderLine" SET kind = 'MADE_TO_MEASURE', "measurementProfileId" = NULL, "baseSize" = NULL, quantity = 1 WHERE id = $1`, [unit!.id])
      return { order, styleId: unit!.styleId }
    }
    const printed = async (order: string) => {
      const preview = await ok('sales', 'GET', `/production/orders/${order}/print-start`)
      expect(preview.refused ? JSON.stringify(preview.problems) : '').toBe('')
      expect(preview.overrideCodes).not.toContain('SIZE_RANGE')
      await ok('sales', 'POST', start(order), { version: await versionOf(order), ...(preview.needsMaterialReason ? { materialReason: 'Test: leather on its way' } : {}), override: { reason: REASON, codes: preview.overrideCodes } })
      const [made] = await workOrdersOf(order)
      return (await admin<{ size: string; quantity: number }>(`SELECT size, quantity FROM "WorkOrderSize" WHERE "workOrderId" = $1`, [made!.id]))[0]
    }
    const { order, styleId } = await one('SO-PRINT-MTMBASE')
    const [style] = await admin<{ mtmAllowed: boolean; sizes: string[]; baseSize: string | null }>(`SELECT "mtmAllowed", sizes, "baseSize" FROM "Style" WHERE id = $1`, [styleId])
    const covers = await admin<{ id: string; sizes: string[]; allows: boolean }>(`SELECT id, sizes, "allowsMadeToMeasure" AS allows FROM "CertificateCoverage" WHERE "styleId" = $1`, [styleId])
    await force(`UPDATE "Style" SET "mtmAllowed" = true WHERE id = $1`, [styleId])
    await force(`UPDATE "CertificateCoverage" SET "allowsMadeToMeasure" = true WHERE "styleId" = $1`, [styleId])
    try {
      expect(await printed(order)).toEqual({ size: style!.baseSize ?? style!.sizes[0], quantity: 1 })

      // The product has no sizes at all. The law first: its certificate has to say that it covers what is made to measure.
      await force(`UPDATE "Style" SET sizes = '{}', "baseSize" = NULL WHERE id = $1`, [styleId])
      await force(`UPDATE "CertificateCoverage" SET sizes = '{}', "allowsMadeToMeasure" = false WHERE "styleId" = $1`, [styleId])
      const second = await one('SO-PRINT-MTMSIZE')
      const held = await ok('sales', 'GET', `/production/orders/${second.order}/print-start`)
      expect(held.refused).toBe(true)
      expect((held.problems as Json[]).filter((problem) => problem.class === 'LAW').map((problem) => problem.words).join(' ')).toContain('does not cover made-to-measure units')
      await force(`UPDATE "CertificateCoverage" SET "allowsMadeToMeasure" = true WHERE "styleId" = $1`, [styleId])
      expect(await printed(second.order)).toEqual({ size: 'MTM', quantity: 1 })
    } finally {
      await force(`UPDATE "Style" SET "mtmAllowed" = $2, sizes = $3, "baseSize" = $4 WHERE id = $1`, [styleId, style!.mtmAllowed, style!.sizes, style!.baseSize])
      for (const cover of covers) await force(`UPDATE "CertificateCoverage" SET sizes = $2, "allowsMadeToMeasure" = $3 WHERE id = $1`, [cover.id, cover.sizes, cover.allows])
    }
  })
})
// ── end owr-ov-bmig ──

// ── vid PR-17 (found while scripting OFF-10 "Print and start", 2026-12-20): the preview named one fixed cause for every refusal ──
/**
 * SEED-SO-0107's preview was refused with the true reason "Size 52 is not in the style's size range.", but it came as ONE WORK_ORDERS
 * problem, which the window says as "a making site or a number series is missing". Now (made-up copies of SEED-SO-0002, SEED-JKT-02 in
 * BLK and RED, sizes 50-54, written with the triggers off):
 *   - a size the style's range no longer holds is the release's own "do it anyway" warning (SIZE_RANGE, the override kit's B14): the
 *     print makes the cell all the same, the preview lists one warning per line and size with the range, the press asks a reason, then
 *     makes and releases it;
 *   - the other refusals of the work orders each name their own cause: two lines of one colour and size (SAME_SIZE_TWICE), no active
 *     work order number series (WORK_ORDER_SERIES) — the preview and the press say the same.
 */
describe('vid PR-17 — each refusal of the print\'s work orders in its own words; a size out of the range warns, per line', () => {
  type Problem = { code: string; class: string; workOrderNumber: string | null; words: string; params?: Record<string, string | number> }
  const JKT02 = 'SEED-JKT-02'

  it('a size out of the style\'s range: a SIZE_RANGE warning per line and size, with the range (never WORK_ORDERS); the press asks why, then makes and releases it', async () => {
    await admin(copyOrderSql(seedA.quality.production.salesOrderId, 'SO-PRINT-RANGE'))
    const order = await orderId('SO-PRINT-RANGE')
    const rows = await admin<{ seq: number; styleId: string; size: string }>(`SELECT l.seq, l."styleId", s.size FROM "SalesOrderLine" l JOIN "SalesOrderLineSize" s ON s."lineId" = l.id WHERE l."orderId" = $1 AND s.quantity > 0 ORDER BY l.seq, s.size`, [order])
    const styleId = rows[0]!.styleId
    const [style] = await admin<{ sizes: string[] }>(`SELECT sizes FROM "Style" WHERE id = $1`, [styleId])
    // The style drops the order's largest size after the order was taken (made up): the lines keep it.
    const gone = [...new Set(rows.map((row) => row.size))].sort().at(-1)!
    const range = style!.sizes.filter((size) => size !== gone)
    await force(`UPDATE "Style" SET sizes = $2 WHERE id = $1`, [styleId, range])
    // The law stays hard: a certificate that covers "the style's sizes" (no sizes of its own) no longer covers the dropped one
    // (CERTIFICATE, LAW). Here the certificate names its sizes, the dropped one too (made up), so only the range speaks.
    const covers = await admin<{ id: string }>(`SELECT id FROM "CertificateCoverage" WHERE "styleId" = $1 AND cardinality(sizes) = 0`, [styleId])
    await force(`UPDATE "CertificateCoverage" SET sizes = $2 WHERE id = ANY($1::uuid[])`, [covers.map((row) => row.id), style!.sizes])
    try {
      const preview = await ok('sales', 'GET', `/production/orders/${order}/print-start`)
      const problems = preview.problems as Problem[]
      expect(problems.map((problem) => problem.code), JSON.stringify(problems)).not.toContain('WORK_ORDERS')
      expect(preview, JSON.stringify(problems)).toMatchObject({ state: 'READY', refused: false })
      expect(preview.overrideCodes).toContain('SIZE_RANGE')
      const expected = rows.filter((row) => row.size === gone).map((row) => ({ line: row.seq, size: gone, range: range.join(', ') }))
      expect(expected.length).toBeGreaterThan(0)
      const sized = problems.filter((problem) => problem.code === 'SIZE_RANGE')
      expect(sized.every((problem) => problem.class === 'WARN' && problem.workOrderNumber === null)).toBe(true)
      expect(sized.map((problem) => problem.params).sort((a, b) => Number(a!.line) - Number(b!.line))).toEqual(expected)
      expect(await workOrdersOf(order)).toEqual([])

      // The press without a reason: 409, the warning named; nothing kept.
      const version = await versionOf(order)
      const material = preview.needsMaterialReason ? { materialReason: 'Test: leather on its way' } : {}
      const asked = await refused('sales', 'POST', start(order), { version, ...material }, 409)
      expect(asked.issues.map((issue: Json) => issue.path)).toContain('problem/SIZE_RANGE')
      expect(await workOrdersOf(order)).toEqual([])

      // With its tick: printed — the cells of the dropped size made and released, the release keeps what it went past.
      const printed = await ok('sales', 'POST', start(order), { version, ...material, override: { reason: '', codes: preview.overrideCodes, ticked: preview.overrideCodes } })
      const made = await workOrdersOf(order)
      expect(made.length).toBeGreaterThan(0)
      expect(made.every((row) => row.status === 'RELEASED')).toBe(true)
      expect(printed.workOrders.map((row: Json) => row.id).sort()).toEqual(made.map((row) => row.id).sort())
      const cells = await admin<{ size: string; seq: number }>(`SELECT c.size, l.seq FROM "WorkOrderSize" c JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE l."orderId" = $1 AND c.size = $2 ORDER BY l.seq`, [order, gone])
      expect(cells.map((cell) => cell.seq)).toEqual(expected.map((row) => row.line))
      const releases = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordType" = 'WorkOrder' AND "recordId" = ANY($1::uuid[]) AND after->>'status' = 'RELEASED'`, [made.map((row) => row.id)])
      expect(releases.some((row) => (row.after.overridden?.codes ?? []).includes('SIZE_RANGE'))).toBe(true)
      const [printAudit] = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordType" = 'SalesOrder' AND "recordId" = $1 AND action = 'production.printAndStart'`, [order])
      expect((printAudit!.after.warnings as Json[]).map((entry) => entry.code)).toContain('SIZE_RANGE')
    } finally {
      await force(`UPDATE "Style" SET sizes = $2 WHERE id = $1`, [styleId, style!.sizes])
      await force(`UPDATE "CertificateCoverage" SET sizes = '{}' WHERE id = ANY($1::uuid[])`, [covers.map((row) => row.id)])
    }
  })

  it('a size out of the range that the certificate does not cover: the law still stops it (CERTIFICATE), the range only warns', async () => {
    await admin(copyOrderSql(seedA.quality.production.salesOrderId, 'SO-PRINT-RANGE-LAW'))
    const order = await orderId('SO-PRINT-RANGE-LAW')
    const [line] = await admin<{ styleId: string }>(`SELECT "styleId" FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1`, [order])
    const [style] = await admin<{ sizes: string[] }>(`SELECT sizes FROM "Style" WHERE id = $1`, [line!.styleId])
    const gone = [...style!.sizes].sort().at(-1)!
    await force(`UPDATE "Style" SET sizes = $2 WHERE id = $1`, [line!.styleId, style!.sizes.filter((size) => size !== gone)])
    try {
      const preview = await ok('sales', 'GET', `/production/orders/${order}/print-start`)
      const problems = preview.problems as Problem[]
      expect(problems.map((problem) => problem.code), JSON.stringify(problems)).not.toContain('WORK_ORDERS')
      expect(preview.refused).toBe(true)
      expect(problems.filter((problem) => problem.code === 'SIZE_RANGE').every((problem) => problem.class === 'WARN')).toBe(true)
      expect(problems.find((problem) => problem.code === 'CERTIFICATE')).toMatchObject({ class: 'LAW', words: expect.stringContaining(`does not cover size ${gone}`) })
    } finally {
      await force(`UPDATE "Style" SET sizes = $2 WHERE id = $1`, [line!.styleId, style!.sizes])
    }
  })

  it('two lines of one colour and size: SAME_SIZE_TWICE per size, naming the lines (never WORK_ORDERS); the press says the same', async () => {
    await admin(copyOrderSql(seedA.quality.production.salesOrderId, 'SO-PRINT-TWICE'))
    const order = await orderId('SO-PRINT-TWICE')
    const lines = await admin<{ id: string; seq: number; colourwayId: string }>(`SELECT id, seq, "colourwayId" FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq`, [order])
    expect(lines.length).toBeGreaterThanOrEqual(2)
    // The second line made the first one's colour (made up): both lines now ask the same colour in the same sizes.
    await force(`UPDATE "SalesOrderLine" SET "colourwayId" = $2 WHERE id = $1`, [lines[1]!.id, lines[0]!.colourwayId])
    const shared = (await admin<{ size: string }>(`SELECT a.size FROM "SalesOrderLineSize" a JOIN "SalesOrderLineSize" b ON b.size = a.size AND b."lineId" = $2 AND b.quantity > 0 WHERE a."lineId" = $1 AND a.quantity > 0 ORDER BY a.size`, [lines[0]!.id, lines[1]!.id])).map((row) => row.size)
    expect(shared.length).toBeGreaterThan(0)
    const preview = await ok('sales', 'GET', `/production/orders/${order}/print-start`)
    const problems = preview.problems as Problem[]
    expect(problems.map((problem) => problem.code), JSON.stringify(problems)).not.toContain('WORK_ORDERS')
    expect(preview.refused).toBe(true)
    const twice = problems.filter((problem) => problem.code === 'SAME_SIZE_TWICE')
    const bySize = (a: [string, unknown], b: [string, unknown]) => String((a[1] as Json).size).localeCompare(String((b[1] as Json).size))
    expect(twice.map((problem): [string, unknown] => [problem.class, problem.params]).sort(bySize)).toEqual(shared.map((size) => ['STRUCTURE', { style: JKT02, lines: `${lines[0]!.seq}, ${lines[1]!.seq}`, size }]))
    expect(twice.find((problem) => problem.params?.size === shared[0])!.words).toBe(`Lines ${lines[0]!.seq}, ${lines[1]!.seq} are the same colour and size ${shared[0]} of ${JKT02}: one work order holds one cell per colour and size. Make one of them its own work order first: Make work orders… in that line's menu.`)
    const pressed = await refused('sales', 'POST', start(order), { version: await versionOf(order) }, 409)
    expect(pressed.issues.map((issue: Json) => issue.path)).toContain('problem/SAME_SIZE_TWICE')
    expect(await workOrdersOf(order)).toEqual([])
  })

  it('no active work order number series: WORK_ORDER_SERIES, once (never WORK_ORDERS); the press says the same', async () => {
    await admin(copyOrderSql(seedA.quality.production.salesOrderId, 'SO-PRINT-SERIES'))
    const order = await orderId('SO-PRINT-SERIES')
    const closed = await admin<{ id: string }>(`SELECT id FROM "NumberSeries" WHERE "companyId" = $1 AND kind = 'WORK_ORDER' AND status = 'ACTIVE'`, [A.companyA])
    expect(closed.length).toBeGreaterThan(0)
    await force(`UPDATE "NumberSeries" SET status = 'CLOSED' WHERE id = ANY($1::uuid[])`, [closed.map((row) => row.id)])
    try {
      const preview = await ok('sales', 'GET', `/production/orders/${order}/print-start`)
      const problems = preview.problems as Problem[]
      expect(problems.map((problem) => problem.code), JSON.stringify(problems)).not.toContain('WORK_ORDERS')
      expect(preview.refused).toBe(true)
      expect(problems.filter((problem) => problem.code === 'WORK_ORDER_SERIES')).toEqual([
        { code: 'WORK_ORDER_SERIES', class: 'STRUCTURE', workOrderNumber: null, words: 'The company has no active work order number series: an administrator sets one up in Admin › Documents & numbering.' },
      ])
      const pressed = await refused('sales', 'POST', start(order), { version: await versionOf(order) }, 409)
      expect(pressed.issues.map((issue: Json) => issue.path)).toContain('problem/WORK_ORDER_SERIES')
      expect(await workOrdersOf(order)).toEqual([])
    } finally {
      await force(`UPDATE "NumberSeries" SET status = 'ACTIVE' WHERE id = ANY($1::uuid[])`, [closed.map((row) => row.id)])
    }
  })
})
// ── end vid PR-17 ──

/**
 * FR-2 (fix round 2026-12-21, R2 #16): the two rare causes of a work order the print cannot make were WORK_ORDERS, the create's
 * English inside the Italian words. Each has its own code now, picked by the create's issue path (never its English):
 *   - the lines' making site is not an active plant (archived since the order was taken): MAKING_SITE_INACTIVE;
 *   - the lines are ordered to a revision that is OBSOLETE now and never was in use: REVISION_OBSOLETE, with the revision's number. One that WAS
 *     in use is whole: the order keeps it with a tick (OLD_VERSION).
 * The preview and the press say the same; no work order is made. Every name and number is made up.
 * WRITTEN, NOT RUN (Owner rule: tests at the end).
 */
describe('FR-2 — a making site that is not active and an obsolete revision: their own codes (never WORK_ORDERS)', () => {
  type Problem = { code: string; class: string; workOrderNumber: string | null; words: string; params?: Record<string, string | number> }
  const JKT02 = 'SEED-JKT-02'

  it('the lines\' making site is archived: MAKING_SITE_INACTIVE with the style, the way on in words; the press says the same', async () => {
    await admin(copyOrderSql(seedA.quality.production.salesOrderId, 'SO-PRINT-ASLEEP'))
    const order = await orderId('SO-PRINT-ASLEEP')
    // A third plant of company A, archived (a copy of site A1's row, made up), named by every line of the order.
    const asleep = newId()
    await force(`INSERT INTO "Site" SELECT * FROM jsonb_populate_record(NULL::"Site", (SELECT to_jsonb(s) || jsonb_build_object('id', $1::uuid, 'code', 'SEED-A3', 'name', 'Seed plant A3 (closed)', 'status', 'ARCHIVED') FROM "Site" s WHERE id = $2))`, [asleep, A.siteA1])
    await force(`UPDATE "SalesOrderLine" SET "siteId" = $2 WHERE "orderId" = $1`, [order, asleep])
    const preview = await ok('sales', 'GET', `/production/orders/${order}/print-start`)
    const problems = preview.problems as Problem[]
    expect(problems.map((problem) => problem.code), JSON.stringify(problems)).not.toContain('WORK_ORDERS')
    expect(preview.refused).toBe(true)
    const inactive = problems.filter((problem) => problem.code === 'MAKING_SITE_INACTIVE')
    expect(inactive).toContainEqual({ code: 'MAKING_SITE_INACTIVE', class: 'STRUCTURE', workOrderNumber: null, words: `The making site of ${JKT02} is not an active plant: choose another one in Make work orders… first.`, params: { style: JKT02 } })
    const pressed = await refused('sales', 'POST', start(order), { version: await versionOf(order) }, 409)
    expect(pressed.issues.map((issue: Json) => issue.path)).toContain('problem/MAKING_SITE_INACTIVE')
    expect(pressed.issues.map((issue: Json) => issue.path)).not.toContain('problem/WORK_ORDERS')
    expect(await workOrdersOf(order)).toEqual([])
  })

  it('the lines are ordered to an obsolete revision: REVISION_OBSOLETE with the style and the revision\'s number; the press says the same', async () => {
    await admin(copyOrderSql(seedA.quality.production.salesOrderId, 'SO-PRINT-OBSOLETE'))
    const order = await orderId('SO-PRINT-OBSOLETE')
    const [line] = await admin<{ styleId: string }>(`SELECT "styleId" FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1`, [order])
    // Revision 99 of the style, obsolete (a copy of one of its revisions, made up); every line of the style is ordered to it.
    const old = newId()
    await force(`INSERT INTO "StyleRevision" SELECT * FROM jsonb_populate_record(NULL::"StyleRevision", (SELECT to_jsonb(r) || jsonb_build_object('id', $1::uuid, 'revision', 99, 'status', 'OBSOLETE', 'releasedAt', NULL, 'releasedById', NULL) FROM "StyleRevision" r WHERE "styleId" = $2 ORDER BY revision DESC LIMIT 1))`, [old, line!.styleId])
    await force(`UPDATE "SalesOrderLine" SET "styleRevisionId" = $3 WHERE "orderId" = $1 AND "styleId" = $2`, [order, line!.styleId, old])
    const preview = await ok('sales', 'GET', `/production/orders/${order}/print-start`)
    const problems = preview.problems as Problem[]
    expect(problems.map((problem) => problem.code), JSON.stringify(problems)).not.toContain('WORK_ORDERS')
    expect(preview.refused).toBe(true)
    const obsolete = problems.filter((problem) => problem.code === 'REVISION_OBSOLETE')
    expect(obsolete).toContainEqual({
      code: 'REVISION_OBSOLETE',
      class: 'STRUCTURE',
      workOrderNumber: null,
      words: `The order lines of ${JKT02} are made to version 99, which is obsolete: a person who manages the products decides which version they are made to.`,
      params: { style: JKT02, revision: 99 },
    })
    const pressed = await refused('sales', 'POST', start(order), { version: await versionOf(order) }, 409)
    expect(pressed.issues.map((issue: Json) => issue.path)).toContain('problem/REVISION_OBSOLETE')
    expect(pressed.issues.map((issue: Json) => issue.path)).not.toContain('problem/WORK_ORDERS')
    expect(await workOrdersOf(order)).toEqual([])
    // The same revision, but it was in use once: a warning in both languages, no stop.
    await force(`UPDATE "StyleRevision" SET "releasedAt" = now() WHERE id = $1`, [old])
    const kept = await ok('sales', 'GET', `/production/orders/${order}/print-start`)
    expect(kept.overrideCodes).toContain('OLD_VERSION')
    const warning = (kept.problems as (Problem & { said?: { en: string; it: string } })[]).find((problem) => problem.code === 'OLD_VERSION')!
    expect(warning).toMatchObject({ class: 'WARN', said: { en: expect.stringContaining('This order is made to version 99.'), it: expect.stringContaining('versione 99') } })
  })
})
// ── end FR-2 ──

describe('an order without a team goes to the only team of its site at the press (../order-teams/no-team.ts)', () => {
  const teamsOf = (id: string) => admin<{ teamId: string; givenBy: string; inCharge: boolean; createdById: string | null }>(`SELECT "teamId"::text AS "teamId", "givenBy"::text AS "givenBy", "inCharge", "createdById"::text AS "createdById" FROM "OrderTeam" WHERE "salesOrderId" = $1 AND "endedAt" IS NULL`, [id])
  const copy = async (number: string): Promise<string> => {
    await admin(copyOrderSql(seedA.quality.production.salesOrderId, number))
    return orderId(number)
  }
  const TEAM = newId()

  it('the window names it; the press gives it with the work and the baskets; a no leaves the order without; two teams: nobody is named', async () => {
    const [company] = await admin<{ id: string }>(`SELECT "companyId"::text AS id FROM "Site" WHERE id = $1`, [A.siteA1])
    const before = await admin<{ id: string }>(`SELECT id::text AS id FROM "Team" WHERE "siteId" = $1 AND status = 'ACTIVE' AND "takesOrders"`, [A.siteA1])
    await force(`UPDATE "Team" SET "takesOrders" = false WHERE id = ANY($1::uuid[])`, [before.map((row) => row.id)])
    await force(`INSERT INTO "Team" (id, "tenantId", "companyId", "siteId", code, name) VALUES ($1, $2, $3, $4, 'PRINT-1', 'Seed Print Team')`, [TEAM, A.tenant, company!.id, A.siteA1])
    try {
      const given = await copy('SO-PRINT-TEAM')
      const left = await copy('SO-PRINT-NO-TEAM')
      expect((await ok('sales', 'GET', `/production/orders/${given}/print-start`)).onlyTeam).toEqual({ id: TEAM, name: 'Seed Print Team' })
      await ok('sales', 'POST', start(given), { version: await versionOf(given), materialReason: 'Test: leather on its way' })
      expect(await teamsOf(given)).toEqual([{ teamId: TEAM, givenBy: 'USER', inCharge: true, createdById: (SESSIONS.sales as { actorId: string }).actorId }])
      expect((await basketsOf(given)).length).toBeGreaterThan(0)
      expect((await ok('planner', 'GET', `/production/orders/${given}/teams`)).rows).toHaveLength(1)
      // Printed: the window has nothing more to give.
      expect((await ok('sales', 'GET', `/production/orders/${given}/print-start`)).onlyTeam).toBeNull()

      await ok('sales', 'POST', start(left), { version: await versionOf(left), materialReason: 'Test: leather on its way', noTeam: true })
      expect(await teamsOf(left)).toEqual([])

      await force(`UPDATE "Team" SET "takesOrders" = true WHERE id = $1`, [before[0]?.id ?? TEAM])
      if (before.length > 0) expect((await ok('sales', 'GET', `/production/orders/${await copy('SO-PRINT-TWO-TEAMS')}/print-start`)).onlyTeam).toBeNull()
    } finally {
      await force(`UPDATE "Team" SET "takesOrders" = true WHERE id = ANY($1::uuid[])`, [before.map((row) => row.id)])
      await force(`UPDATE "Team" SET "takesOrders" = false WHERE id = $1`, [TEAM])
    }
  })
})

describe('a wish of the customer that nobody settled: printed now, the old sizes are cut (customerAsksProblems)', () => {
  const copy = async (number: string): Promise<string> => {
    await admin(copyOrderSql(seedA.quality.production.salesOrderId, number))
    return orderId(number)
  }
  const asks = async (order: string, kind: string, sizes = 0): Promise<string> => {
    const id = newId()
    const [row] = await admin<{ companyId: string; partyId: string }>(`SELECT "companyId", "partyId" FROM "SalesOrder" WHERE id = $1`, [order])
    await force(`INSERT INTO "OrderChangeRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, status) VALUES ($1, $2, $3, $4, $5, $6::text::"OrderChangeRequestKind", 'OPEN')`, [id, A.tenant, row!.companyId, row!.partyId, order, kind])
    const cells = await admin<{ lineId: string; size: string; quantity: number }>(`SELECT s."lineId", s.size, s.quantity FROM "SalesOrderLineSize" s JOIN "SalesOrderLine" l ON l.id = s."lineId" WHERE l."orderId" = $1 AND s.quantity > 0 ORDER BY l.seq, s.size LIMIT $2`, [order, sizes])
    expect(cells).toHaveLength(sizes)
    for (const cell of cells) await force(`INSERT INTO "OrderChangeRequestLine" (id, "tenantId", "partyId", "requestId", "orderLineId", size, "quantityBefore", quantity) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [newId(), A.tenant, row!.partyId, id, cell.lineId, cell.size, cell.quantity, cell.quantity + 1])
    return id
  }
  const ANYWAY = 'Made-up: the customer said on the phone that the sizes stay'

  it('the window says it first; the press without words is refused and nothing is made; with words it goes on, and the history says past what', async () => {
    const order = await copy('SO-PRINT-ASKS')
    const request = await asks(order, 'CHANGE', 2)
    const preview = await ok('sales', 'GET', `/production/orders/${order}/print-start`)
    const problem = (preview.problems as Json[]).find((row) => row.code === 'CUSTOMER_ASKS')
    expect(problem).toMatchObject({ class: 'WARN', said: { en: 'The customer asks to change 2 sizes. Answer it first.', it: 'Il cliente chiede di cambiare 2 taglie. Prima rispondi.' }, params: { orderId: order, requestId: request } })
    expect(preview).toMatchObject({ refused: false, overrideCodes: ['CUSTOMER_ASKS'] })

    const version = await versionOf(order)
    const material = { materialReason: 'Test: leather on its way' }
    const no = await refused('sales', 'POST', start(order), { version, ...material }, 409)
    expect(no.issues.map((issue: Json) => issue.path)).toContain('problem/CUSTOMER_ASKS')
    // A tick is not enough for it.
    await refused('sales', 'POST', start(order), { version, ...material, override: { reason: '', codes: ['CUSTOMER_ASKS'], ticked: ['CUSTOMER_ASKS'] } }, 400)
    expect(await workOrdersOf(order)).toEqual([])
    expect(await basketsOf(order)).toEqual([])

    await ok('sales', 'POST', start(order), { version, ...material, override: { reason: ANYWAY, codes: ['CUSTOMER_ASKS'] } })
    expect((await workOrdersOf(order)).length).toBeGreaterThan(0)
    const [kept] = await admin<{ after: Json }>(`SELECT "after" FROM "AuditLog" WHERE "recordId" = $1 AND action = 'production.printAndStart'`, [order])
    expect(kept!.after.overridden).toMatchObject({ codes: expect.arrayContaining(['CUSTOMER_ASKS']), reason: ANYWAY })
    expect(kept!.after.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'CUSTOMER_ASKS' })]))
  })

  it('a cancel stops it too; an urgent wish, and one that is answered, do not', async () => {
    const order = await copy('SO-PRINT-ASKS-2')
    const codes = async () => ((await ok('sales', 'GET', `/production/orders/${order}/print-start`)).problems as Json[]).map((row) => row.code)
    await asks(order, 'RUSH')
    expect(await codes()).not.toContain('CUSTOMER_ASKS')
    const cancel = await asks(order, 'CANCEL')
    expect(await codes()).toContain('CUSTOMER_ASKS')
    // Today of whoever prints says the same, and who answers it; nothing of who asked.
    const today = async (session: string) => ((await ok(session, 'GET', '/production/print-start/needs')).rows as Json[]).filter((row) => row.kind === 'CUSTOMER_ASKS' && row.orders[0].id === order)
    expect(await today('sales')).toEqual([{ kind: 'CUSTOMER_ASKS', on: { id: cancel, name: '' }, said: { en: 'The customer asks to cancel the order. Answer it first.', it: 'Il cliente chiede di annullare l’ordine. Prima rispondi.' }, written: null, amount: null, orders: [{ id: order, number: 'SO-PRINT-ASKS-2' }], count: 1, stopsPrint: true, maySolve: true, solvedBy: [] }])
    expect(await today('printer')).toMatchObject([{ stopsPrint: true, maySolve: false, solvedBy: [] }])
    // Which role answers it is said by its name, never who keeps the roles while another can; and only a role that somebody holds at the company.
    const holds = async (name: string, rights: string[], everywhere = true) => {
      const [role, person] = [newId(), newId()]
      await force(`INSERT INTO "Role" (id, "tenantId", key, name, audience, permissions, "updatedAt") VALUES ($1, $2, $3, $4, 'OFFICE', $5, now())`, [role, A.tenant, `custom.${role}`, name, rights])
      await force(`INSERT INTO "User" (id, "tenantId", email, "displayName", status, "updatedAt") VALUES ($1, $2, $3, 'Made-up Person', 'ACTIVE', now())`, [person, A.tenant, `${person}@example.com`])
      await force(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "companyIds", "validFrom") VALUES ($1, $2, $3, $4, $5, $6, now() - interval '1 day')`, [newId(), A.tenant, person, role, everywhere, everywhere ? [] : [newId()]])
    }
    await holds('Seed keeper', ['orders.manage', 'roles.assign'])
    expect((await today('printer'))[0]!.solvedBy.map((role: Json) => role.name)).toEqual(['Seed keeper'])
    await holds('Seed sales desk', ['orders.manage'])
    await holds('Seed other company', ['orders.manage'], false)
    expect((await today('printer'))[0]!.solvedBy.map((role: Json) => role.name)).toEqual(['Seed sales desk'])
    await force(`UPDATE "OrderChangeRequest" SET status = 'REFUSED' WHERE id = $1`, [cancel])
    expect(await codes()).not.toContain('CUSTOMER_ASKS')
    expect(await today('sales')).toEqual([])
  })
})

describe('Today asks the buyer for a material only while it is still to buy', () => {
  it('goods that are here and wait for their test are not ordered a second time', async () => {
    const order = await orderId('SO-PRINT-ASKS-2')
    await force(`UPDATE "SalesOrderLineSize" SET quantity = 200 WHERE quantity > 0 AND "lineId" IN (SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1)`, [order])
    const [lining, grey] = [idOf('product:item:lining'), idOf('product:item-colour:lining:GRY')]
    const toOrder = async () => ((await ok('buyer', 'GET', '/production/print-start/needs')).rows as Json[]).find((row) => row.kind === 'MATERIAL' && row.on.id === `${lining}:${grey}:${A.siteA1}`)
    const before = (await toOrder())!
    expect(Number(before.amount.quantity)).toBeGreaterThan(10)
    const lot = newId()
    const [bin] = await admin<{ id: string }>(`SELECT id FROM "Location" WHERE "siteId" = $1 AND kind = 'BIN' ORDER BY code LIMIT 1`, [A.siteA1])
    await admin(`INSERT INTO "Lot" (id, "tenantId", "companyId", "siteId", "itemId", "itemColourId", code, "qualityStatus", "qualityDecidedAt", "receivedAt") VALUES ($1, $2, $3, $4, $5, $6, 'T-PRINT-HELD', 'RELEASED', now(), now())`, [lot, A.tenant, A.companyA, A.siteA1, lining, grey])
    const adjust = async (quantity: string) => ok('buyer', 'POST', '/inventory/adjustments', { siteId: A.siteA1, itemId: lining, itemColourId: grey, lotId: lot, locationId: bin!.id, direction: 'IN', quantity, note: 'Made-up lot.' }, 201)
    await adjust('10')
    await force(`UPDATE "Lot" SET "qualityStatus" = 'QUARANTINE' WHERE id = $1`, [lot])
    // Ten metres go to the orders that are in work already and miss it too: for these it is all still to order.
    expect((await toOrder())!.amount).toEqual(before.amount)
    await force(`UPDATE "Lot" SET "qualityStatus" = 'RELEASED', "qualityNote" = NULL WHERE id = $1`, [lot])
    await adjust('100000')
    await force(`UPDATE "Lot" SET "qualityStatus" = 'QUARANTINE' WHERE id = $1`, [lot])
    expect(await toOrder()).toBeUndefined()
    // Found bad, it helps nobody: the buyer is asked again.
    await force(`UPDATE "Lot" SET "qualityStatus" = 'BLOCKED', "qualityNote" = 'Made-up fault' WHERE id = $1`, [lot])
    expect((await toOrder())!).toMatchObject({ amount: before.amount, written: null, maySolve: true })
    // Somebody wrote the order and did not send it: said with its number, so that it is not forgotten; only to who reaches every customer.
    const [customer] = await admin<{ party: string }>(`SELECT "partyId" AS party FROM "SalesOrder" WHERE id = $1`, [order])
    SESSIONS.kept = office([{ permissions: ['home.view', 'purchasing.view', 'purchasing.manage'], companies: 'all', sites: 'all', parties: [customer!.party] }])
    const theirs = async () => ((await ok('kept', 'GET', '/production/print-start/needs')).rows as Json[]).filter((row) => row.kind === 'MATERIAL' && row.on.id.startsWith(lining))
    expect(await theirs()).toMatchObject([{ written: null }])
    const saved = await ok('buyer', 'POST', '/purchasing/order-now', { companyId: A.companyA, siteId: A.siteA1, supplierId: idOf('party:P2'), lines: [{ itemId: lining, itemColourId: grey, quantity: '100000', uom: 'M' }], needDate: '2099-01-10', how: 'LATER' }, 201)
    expect((await toOrder())!).toMatchObject({ written: { id: saved.order.id, number: saved.order.number }, maySolve: true })
    expect(await theirs()).toEqual([])
    // It waits for a yes: that person has it, the buyer is asked nothing.
    await force(`UPDATE "PurchaseOrder" SET status = 'PENDING_APPROVAL' WHERE id = $1`, [saved.order.id])
    expect(await toOrder()).toBeUndefined()
  })

  it('goods that are here and wait for their test go to the orders that need them first: the buyer reads the last one', async () => {
    const [lining, grey] = [idOf('product:item:lining'), idOf('product:item-colour:lining:GRY')]
    // The order that waited for a yes (the case before) is taken back: it covers nothing.
    await force(`UPDATE "PurchaseOrder" SET status = 'CANCELLED' WHERE status = 'PENDING_APPROVAL' AND id IN (SELECT "purchaseOrderId" FROM "PurchaseOrderLine" WHERE "itemId" = $1 AND quantity = 100000)`, [lining])
    const row = async () => ((await ok('buyer', 'GET', '/production/print-start/needs')).rows as Json[]).find((entry) => entry.kind === 'MATERIAL' && entry.on.id === `${lining}:${grey}:${A.siteA1}`)
    const last = await orderId('SO-PRINT-ASKS-2')
    await force(`UPDATE "SalesOrder" SET "promiseDate" = current_date + 300, "requestedDate" = current_date + 300 WHERE id = $1`, [last])
    await force(`UPDATE "SalesOrderLine" SET "promiseDate" = current_date + 300 WHERE "orderId" = $1`, [last])
    const before = (await row())!
    expect(before.orders.length).toBeGreaterThan(1)
    expect(before.orders.map((order: Json) => order.id)).toContain(last)
    const lot = newId()
    const [bin] = await admin<{ id: string }>(`SELECT id FROM "Location" WHERE "siteId" = $1 AND kind = 'BIN' ORDER BY code LIMIT 1`, [A.siteA1])
    await admin(`INSERT INTO "Lot" (id, "tenantId", "companyId", "siteId", "itemId", "itemColourId", code, "qualityStatus", "qualityDecidedAt", "receivedAt") VALUES ($1, $2, $3, $4, $5, $6, 'T-PRINT-TURN', 'RELEASED', now(), now())`, [lot, A.tenant, A.companyA, A.siteA1, lining, grey])
    const waits = async (quantity: string) => {
      await force(`UPDATE "Lot" SET "qualityStatus" = 'RELEASED' WHERE id = $1`, [lot])
      await ok('buyer', 'POST', '/inventory/adjustments', { siteId: A.siteA1, itemId: lining, itemColourId: grey, lotId: lot, locationId: bin!.id, direction: 'IN', quantity, note: 'Made-up lot.' }, 201)
      await force(`UPDATE "Lot" SET "qualityStatus" = 'QUARANTINE' WHERE id = $1`, [lot])
      return row()
    }
    // More and more of it lies here and waits: one after the other has its own, and the order with the last day is named to the end.
    let now: Json | undefined = before
    for (let step = 0; step < 16 && now !== undefined && now.orders.length > 1; step++) {
      expect(now.orders.map((order: Json) => order.id)).toContain(last)
      now = await waits((Number(now.amount.quantity) / 2).toFixed(4))
    }
    expect(now?.orders.map((order: Json) => order.id)).toEqual([last])
    expect(Number(now!.amount.quantity)).toBeGreaterThan(0)
    // The print window says the same: what an earlier order misses is here, in this lot, and nothing of it is to order; the last one still waits for more.
    const first = before.orders.find((order: Json) => order.id !== last)!.id as string
    const atPrint = async (order: string) => ((await ok('sales', 'GET', `/production/orders/${order}/print-start/materials`)).missing as Json[]).find((entry) => entry.itemId === lining && entry.itemColourId === grey)!
    const early = await atPrint(first)
    expect(early).toMatchObject({ waits: early.missing, waitsIn: [lot], comesOn: null })
    const late = await atPrint(last)
    expect(Number(late.waits)).toBeLessThan(Number(late.missing))
    expect(await waits('100000')).toBeUndefined()
    expect(await atPrint(last)).toMatchObject({ waits: late.missing, comesOn: null })
    // Found bad, it helps nobody: every order is named again.
    await force(`UPDATE "Lot" SET "qualityStatus" = 'BLOCKED', "qualityNote" = 'Made-up fault' WHERE id = $1`, [lot])
    expect(await row()).toMatchObject({ amount: before.amount, count: before.count })
    expect(await atPrint(first)).toMatchObject({ waits: '0.0000', waitsIn: [] })
  })
})
