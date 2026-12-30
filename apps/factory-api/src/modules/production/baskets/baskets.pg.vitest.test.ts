import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { formatScanId, tenantTag } from '@nexus/factory-domain/numbering/scan-id'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAndon } from '../../../../../../packages/factory-db/seed/andon'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduct, seedDepartmentId } from '../../../../../../packages/factory-db/seed/product'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
// owr-s5-21: the test file store for the design sheet's pictures (their small preview's short address), as instructions.pg sets it.
import { localFileStore } from '../../../adapters/local-files/local'
import { createFilesRuntime, useFiles } from '../../../platform/files/service'
import { createGateway } from '../../../platform/gateway/gateway'
import { testRedis, type TestRedis } from '../../../platform/outbox/testing'
import { createSecretsService } from '../../../platform/secrets/envelope'
import { localKeyProvider } from '../../../platform/secrets/local'
import { madeUpJpeg } from '../../../testing/pictures'
import { NOT_FOR_THE_FLOOR } from '../../../platform/files/floor-view' // owr-f1-wall2

/**
 * owb-fl1 (S5 server A) — the basket read, the home, the department pick and the quality photo's refusals, on the local stack
 * with the app's real routes (a throwaway PostgreSQL 17 database from the migrations: the runtime logins, row-level security
 * and the guards are real) and the factory-db seeds up to the line's calls (plant A1 names workers; WO-0001 with its bundles,
 * its steps 10 cut / 20 sew / 30 QC / 40 pack; the nine departments). Written, not run (Owner rule: checks at the end). Every
 * name is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/production/baskets/baskets`.
 *
 * Walls: a floor read carries no customer name, no price key and — at a STATION site — no worker name; another site's basket is
 * not found (404); the office without production.bundles.view is refused (403); a held work order answers `hold` with
 * `can.start` false; a restricted order answers `restricted` with no picture and no notes. Contract: every field of § 3.
 */

let h: Harness
let app: FastifyInstance

const ns = 'basket-read'
const idOf = (key: string) => seedUuid(ns, key)
const A = {
  tenant: idOf('tenant'),
  companyA: idOf('company:A'),
  companyB: idOf('company:B'),
  siteA1: idOf('site:A1'),
  siteB1: idOf('site:B1'),
  operator: idOf('worker:A1:operator'),
  lead: idOf('worker:A1:lead'),
  wo1: idOf('production:work-order:WO-0001'),
  bundle1: idOf('production:bundle:WO-0001:1'),
  bundle2: idOf('production:bundle:WO-0001:2'),
  sew: idOf('production:WO-0001:operation:20'),
  qc: idOf('production:WO-0001:operation:30'),
  phone: newId(),
  phoneSession: newId(),
  leadTablet: newId(),
  otherSiteTablet: newId(),
}

const floorAt = (deviceId: string, actorId: string, permissions: Permission[], siteId = A.siteA1, companyId = A.companyA): SessionContext => ({
  audience: 'floor',
  tenantId: A.tenant,
  actorId,
  siteId,
  deviceId,
  grants: [{ permissions, companies: [companyId], sites: [siteId], parties: 'all' }],
})
const office = (permissions: Permission[]): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: idOf('actor'), grants: [{ permissions, companies: 'all', sites: 'all', parties: 'all' }] }) as unknown as SessionContext
const SESSIONS: Record<string, SessionContext> = {
  worker: floorAt(A.phone, A.operator, ['floor.work', 'production.scan', 'production.baskets.move']),
  lead: floorAt(A.leadTablet, A.lead, ['floor.work', 'floor.lead', 'production.scan', 'production.baskets.move', 'production.baskets.route']),
  otherSite: floorAt(A.otherSiteTablet, A.operator, ['floor.work', 'production.scan'], A.siteB1, A.companyB),
  manager: office(['production.bundles.view', 'production.baskets.move', 'production.baskets.route']),
  // owb-fl-lm13: an office person limited to another customer (the brand wall of the basket's own columns).
  otherCustomer: { audience: 'office', tenantId: A.tenant, actorId: idOf('actor:other-customer'), grants: [{ permissions: ['production.bundles.view'], companies: 'all', sites: 'all', parties: [idOf('party:P2')] }] } as unknown as SessionContext,
  clerk: office(['workorders.view']),
  // owr-s5-20 step 7: a floor device of the basket's site whose grant names another customer (the brand wall of the design sheet).
  otherCustomerFloor: { ...floorAt(A.phone, A.operator, ['floor.work', 'production.scan']), grants: [{ permissions: ['floor.work', 'production.scan'], companies: [A.companyA], sites: [A.siteA1], parties: [idOf('party:P2')] }] } as unknown as SessionContext,
  // owr-s4-32 (21A): the office person who marks a product picture's side in Gallery › Picture details (the picture PATCH).
  productMaker: office(['product.styles.view', 'product.styles.manage', 'files.read', 'files.upload']),
  // owr-a-f8s: an office person with a User row (a made-up name) who reads the board and moves baskets by hand from the office.
  mover: { audience: 'office', tenantId: A.tenant, actorId: idOf('actor:f8s-mover'), grants: [{ permissions: ['workorders.view', 'production.bundles.view', 'production.baskets.move', 'production.baskets.route'], companies: 'all', sites: 'all', parties: 'all' }] } as unknown as SessionContext,
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
/** The owner, with every trigger off for one statement (a fact only time or another module reaches). */
async function replica(sql: string, values: unknown[] = []): Promise<void> {
  await h.db.admin.query('BEGIN')
  try {
    await h.db.admin.query("SET LOCAL session_replication_role = 'replica'")
    await h.db.admin.query(sql, values)
    await h.db.admin.query('COMMIT')
  } catch (error) {
    await h.db.admin.query('ROLLBACK')
    throw error
  }
}
const run = randomBytes(4).toString('hex')
let keys = 0
const freshKey = () => `bsk-${run}-${++keys}`
const call = (session: string, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': freshKey() }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
const codeOf = async (bundleId: string): Promise<string> => (await admin<{ code: string }>('SELECT code FROM "Bundle" WHERE id = $1', [bundleId]))[0]!.code

/** Every field of the § 3 sketch (and the fields the web builders added), top level and inside `basket`. owr-s5-15: `access` (the locked
 *  basket's one-tap "Ask the team leader"; null on an open basket). */
// owr-s5-c15-fold (pin moved; C12, C13, C19): + `passes` (the passes given for the basket here, and what the reader may pass).
// `check` (how the final check is done here, this reader's rights in it, the check that stands) is answered to who reads inspections only;
// `sentBack` (what Quality said is wrong) to whoever may open the basket and mends it.
const TOP_FIELDS = ['scanned', 'refusal', 'basket', 'picture', 'route', 'place', 'work', 'here', 'hold', 'passes', 'changedDesign', 'flags', 'restricted', 'access', 'quality', 'check', 'inspection', 'helpsTeam', 'sentBack', 'countWaits', 'countRefused', 'next', 'notes', 'history', 'designPageHref', 'can'].sort()
// owb-fl-lm8: `salesOrderNumber` (look row 29) and `worker` (look G6); owb-fl-lm13: `ownColumns` (look row 4); owr-s5-6: `restricted`
// (F5, the head's chip) and `photos` (F4, the "Photos n" chip); owr-s5-43 step 1: `onHold` (F5, the held basket's head chip).
const BASKET_FIELDS = ['id', 'code', 'quantity', 'atStep', 'toMeasure', 'smallParts', 'workOrderId', 'workOrderNumber', 'salesOrderId', 'salesOrderNumber', 'customerCode', 'due', 'words', 'team', 'rush', 'worker', 'ownColumns', 'restricted', 'repair', 'photos', 'onHold'].sort()
const PRICE_KEY = /"(price|unitPrice|amount|amountMinor|cost|margin|total)[A-Za-z]*"\s*:/i

beforeAll(async () => {
  h = await startHarness('basket_read')
  await seedCore({ db: h.database, namespace: ns })
  await seedReasons({ db: h.database, namespace: ns })
  await seedProduct({ db: h.database, namespace: ns })
  await seedAndon({ db: h.database, namespace: ns })
  await seedNumbering({ db: h.database, namespace: ns })
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) =>
    applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }),
  )
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'PHONE', $5, 'Operator phone', 'HANDHELD', 'ACTIVE', now())`, [A.phone, A.tenant, A.companyA, A.siteA1, A.operator])
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'STATION', 'Leader tablet', 'TABLET', 'ACTIVE', now())`, [A.leadTablet, A.tenant, A.companyA, A.siteA1])
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'STATION', 'B1 tablet', 'TABLET', 'ACTIVE', now())`, [A.otherSiteTablet, A.tenant, A.companyB, A.siteB1])
  await admin(
    `INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt") VALUES ($1, $2, $3, $4, $5, $6, now(), now(), now() + interval '1 hour', now() + interval '8 hours')`,
    [A.phoneSession, A.tenant, A.siteA1, A.phone, A.operator, randomBytes(32).toString('hex')],
  )
  await admin('UPDATE "Device" SET "currentSessionId" = $2, "inUseSince" = now() WHERE id = $1', [A.phone, A.phoneSession])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('GET /production/baskets/:bundleId — the contract', () => {
  it('a worker reads a basket by its ticket code; every field of § 3 is there; with no move and no edit the place is today\'s', async () => {
    const code = await codeOf(A.bundle1)
    const read = await ok('worker', 'GET', `/production/baskets/${encodeURIComponent(code)}?via=scan`)
    expect(Object.keys(read).sort()).toEqual(TOP_FIELDS)
    expect(Object.keys(read.basket).sort()).toEqual(BASKET_FIELDS)
    expect(read.scanned).toBe(true)
    expect(read.basket).toMatchObject({ id: A.bundle1, code, workOrderId: A.wo1 })
    expect(read.route).toMatchObject({ own: false })
    expect(read.route.steps.map((step: Json) => step.state)).toContain('HERE')
    expect(read.place).toMatchObject({ how: 'SCANS' })
    // Each step carries its department as the chips draw it.
    for (const step of read.route.steps) if (step.department) expect(Object.keys(step.department).sort()).toEqual(['icon', 'id', 'name', 'nameI18n', 'number', 'shortName', 'tone'])
    expect(read.can).toEqual(expect.objectContaining({ give: false, flag: false, late: false }))
    expect(read.designPageHref).toBe('/floor/instructions')
    // A worker without the right to read inspections is told nothing of the final check; nothing was sent back here.
    expect([read.check, read.sentBack]).toEqual([null, null])
  })

  it('by its id too (a board or a list links it); `scanned` false without ?via=scan', async () => {
    const read = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
    expect(read.basket.id).toBe(A.bundle1)
    expect(read.scanned).toBe(false)
  })

  it('the team leader may give, flag and say late; the office reads with production.bundles.view, no notes and no design page', async () => {
    const lead = await ok('lead', 'GET', `/production/baskets/${A.bundle1}`)
    expect(lead.can).toEqual(expect.objectContaining({ give: true, flag: true, late: true, route: true }))
    const manager = await ok('manager', 'GET', `/production/baskets/${A.bundle1}`)
    expect(manager).toMatchObject({ notes: [], designPageHref: null, here: { departmentId: null } })
    expect(manager.can).toEqual(expect.objectContaining({ start: false, done: false, give: false }))
  })
})

describe('GET /production/baskets/:bundleId — the walls', () => {
  it('a floor read carries no customer name and no price key', async () => {
    const body = (await call('worker', 'GET', `/production/baskets/${A.bundle1}`)).body
    for (const name of ['Seed Customer One', 'Seed Racing', 'S.r.l.']) expect(body).not.toContain(name)
    expect(body).not.toMatch(PRICE_KEY)
  })

  it('a worker name only in basket.worker (owb-fl-lm8); at a STATION site none, and the history names a department, never "You"', async () => {
    const before = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
    expect(JSON.stringify({ ...before, basket: { ...before.basket, worker: null } })).not.toContain('Seed Worker')
    await replica('UPDATE "ProductionSettings" SET "scanSubject" = \'STATION\' WHERE id = $1', [A.siteA1])
    try {
      const read = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
      expect(JSON.stringify(read)).not.toContain('Seed Worker')
      expect(read.basket.worker).toBeNull()
      for (const line of read.history) expect(line.who.face).not.toBe('YOU')
    } finally {
      await replica('UPDATE "ProductionSettings" SET "scanSubject" = \'WORKER\' WHERE id = $1', [A.siteA1])
    }
  })

  it('another site\'s basket is not found (404); an unknown code too', async () => {
    expect((await call('otherSite', 'GET', `/production/baskets/${A.bundle1}`)).statusCode).toBe(404)
    expect((await call('otherSite', 'GET', `/production/baskets/${encodeURIComponent(await codeOf(A.bundle1))}`)).statusCode).toBe(404)
    expect((await call('worker', 'GET', '/production/baskets/B-NOT-THERE')).statusCode).toBe(404)
  })

  it('the office without production.bundles.view is refused (403)', async () => {
    expect((await call('clerk', 'GET', `/production/baskets/${A.bundle1}`)).statusCode).toBe(403)
  })

  // owr-s5-43 step 1 (look F5) moved this pin: the held basket answers AS A BASKET (no `refusal`, `basket.onHold`), every act still held.
  it('a held work order: `hold` in today\'s words, the basket answered (no refusal, `onHold`), `can.start` false (pick B; the scan rule untouched)', async () => {
    await replica(`UPDATE "WorkOrder" SET "heldFromStatus" = status, status = 'ON_HOLD', "holdReason" = 'Made-up: leather check', "heldAt" = now() WHERE id = $1`, [A.wo1])
    try {
      const read = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
      expect(read.refusal).toBeNull()
      expect(read.basket).toMatchObject({ id: A.bundle1, onHold: true })
      expect(read.hold).toMatchObject({ kind: 'HOLD' })
      expect(read.hold.words).toMatch(/not scanned/)
      expect(read.can.start).toBe(false)
      expect(read.can.done).toBe(false)
    } finally {
      await replica(`UPDATE "WorkOrder" SET status = "heldFromStatus", "heldFromStatus" = NULL, "holdReason" = NULL, "heldAt" = NULL WHERE id = $1`, [A.wo1])
    }
  })

  it('a restricted order: `restricted` for a worker not given the basket, no picture, no notes; the team leader reads it', async () => {
    const [order] = await admin<{ id: string }>(
      `SELECT l."orderId"::text AS id FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE b.id = $1`,
      [A.bundle1],
    )
    expect(order, 'WO-0001\'s cell names its order line (seed/production.ts)').toBeDefined()
    await replica('UPDATE "SalesOrder" SET "floorRestricted" = true, "floorRestrictedAt" = now() WHERE id = $1', [order!.id])
    try {
      const read = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
      expect(read).toMatchObject({ restricted: 'RESTRICTED', picture: null, notes: [], designPageHref: null })
      expect(read.can).toEqual(expect.objectContaining({ start: false, done: false, moveForward: false }))
      expect((await ok('lead', 'GET', `/production/baskets/${A.bundle1}`)).restricted).toBeNull()
    } finally {
      await replica('UPDATE "SalesOrder" SET "floorRestricted" = false, "floorRestrictedAt" = NULL WHERE id = $1', [order!.id])
    }
  })
})

describe('POST /floor/session/department and the home', () => {
  it('Stitching: two sewing stations at A1 → choose; the pick with stationId takes it; the session keeps both', async () => {
    const [stitching] = await admin<{ id: string }>('SELECT id::text AS id FROM "Department" WHERE "tenantId" = $1 AND number = 4', [A.tenant])
    expect(stitching).toBeDefined()
    const first = await ok('worker', 'POST', '/floor/session/department', { departmentId: stitching!.id })
    expect(first.department).toMatchObject({ id: stitching!.id, number: 4 })
    expect(first.station).toBeNull()
    expect(first.choose.length).toBeGreaterThanOrEqual(2)
    const picked = await ok('worker', 'POST', '/floor/session/department', { departmentId: stitching!.id, stationId: first.choose[0].id })
    expect(picked.station).toEqual(first.choose[0])
    expect(picked.choose).toEqual([])
    expect(await admin('SELECT "departmentId"::text AS d, "stationId"::text AS s FROM "FloorSession" WHERE id = $1', [A.phoneSession])).toEqual([{ d: stitching!.id, s: first.choose[0].id }])
    // A station of another department is refused (400); an unknown department is not found (404).
    const [cutting] = await admin<{ id: string }>('SELECT id::text AS id FROM "Department" WHERE "tenantId" = $1 AND number = 2', [A.tenant])
    expect((await call('worker', 'POST', '/floor/session/department', { departmentId: cutting!.id, stationId: first.choose[0].id })).statusCode).toBe(400)
    expect((await call('worker', 'POST', '/floor/session/department', { departmentId: newId() })).statusCode).toBe(404)
  })

  it('with the department picked, the basket read says how it stands to it, and the home lists In this department / Coming next', async () => {
    const read = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
    expect(read.here.departmentId).not.toBeNull()
    const home = await ok('worker', 'GET', '/production/baskets/home')
    expect(home.department).toMatchObject({ number: 4 })
    for (const row of [...home.here, ...home.comingNext]) {
      // owb-fl-lm8 (look G6): `label`, `pieces`, `worker` and `flags.newDesign`; owr-s5-6 (F5): `restricted` and `onHold` (the chips);
      // S5 N25 (#3259): `givenToYou`, the basket the office or the team leader gave to this device's own worker. `size`: the chip on the
      // card; `check`: what waits for the final check, for who reads inspections only (a worker: null).
      expect(Object.keys(row).sort()).toEqual(['bundleId', 'check', 'code', 'customerCode', 'flags', 'givenToYou', 'label', 'onHold', 'picture', 'pieces', 'repair', 'restricted', 'sentBack', 'size', 'state', 'step', 'toMeasure', 'worker'])
      expect(row.check).toBeNull()
      expect([row.toMeasure, typeof row.sentBack]).toEqual([null, 'boolean'])
      expect(typeof row.size).toBe('string')
      expect(typeof row.givenToYou).toBe('boolean')
      expect(typeof row.restricted).toBe('boolean')
      expect(typeof row.onHold).toBe('boolean')
      expect(Object.keys(row.flags).sort()).toEqual(['first', 'late', 'newDesign', 'problem'])
      expect(JSON.stringify(row)).not.toMatch(/Seed Customer One|Seed Racing/)
    }
    // The office has no home.
    expect((await call('manager', 'GET', '/production/baskets/home')).statusCode).toBe(403)
  })
})

describe('the quality step photo — refusals', () => {
  it('an operation that is not the work order\'s is refused (409); another site\'s basket is not found (404)', async () => {
    const announce = { workOrderOperationId: newId(), originalName: 'front.jpg', contentType: 'image/jpeg', sizeBytes: 1000, sha256: 'a'.repeat(64) }
    expect((await call('worker', 'POST', `/production/baskets/${A.bundle1}/checklist/FRONT/photo`, announce)).statusCode).toBe(409)
    expect((await call('otherSite', 'POST', `/production/baskets/${A.bundle1}/checklist/FRONT/photo`, { ...announce, workOrderOperationId: A.sew })).statusCode).toBe(404)
    // Not a picture: refused by the contract (400).
    expect((await call('worker', 'POST', `/production/baskets/${A.bundle1}/checklist/FRONT/photo`, { ...announce, workOrderOperationId: A.sew, contentType: 'audio/webm' })).statusCode).toBe(400)
  })
})

describe('the quality step photo — a step proved by a photo (owb-fl-f1a: `[p] CODE words`)', () => {
  const bytes = madeUpJpeg(`made-up front photo ${run}`)
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  let events = 0
  const eventId = () => `qc-${run}-${String(++events).padStart(4, '0')}`
  /** A tick or a scan: its Idempotency-Key is its own client id (the routes refuse any other value). */
  const keyed = (url: string, payload: Json, key: string) => app.inject({ method: 'POST', url, headers: { 'x-test-session': 'worker', 'idempotency-key': key }, payload })
  const tick = (stepCode: string, outcome?: 'DONE' | 'NOT_APPLICABLE') => {
    const clientEventId = eventId()
    return keyed('/production/checklists/tick', { bundleId: A.bundle2, workOrderOperationId: A.qc, stepCode, clientEventId, ...(outcome ? { outcome } : {}) }, clientEventId)
  }
  const report = async () => {
    const clientScanId = eventId()
    return keyed('/production/scans', { code: await codeOf(A.bundle2), workOrderOperationId: A.qc, good: (await admin<{ quantity: number }>('SELECT quantity FROM "Bundle" WHERE id = $1', [A.bundle2]))[0]!.quantity, clientScanId }, clientScanId)
  }
  const refusalCode = (body: Json): string => String(body.error?.issues?.[0]?.path ?? '')

  it('counted with the photos; a plain tick on it refused in words; Passed waits for its photo; the photo tick meets it', async () => {
    // The quality step's checklist, typed in its routing step (no instruction of the QC operation is published).
    await replica(
      `UPDATE "RoutingOperation" r SET instructions = $2 FROM "WorkOrderOperation" o WHERE o.id = $1 AND r."revisionId" = o."styleRevisionId" AND r.seq = o."routingSeq"`,
      [A.qc, 'Check the jacket.\n[ ] SEAMS Check the seams\n[p] PHOTO_FRONT Photo of the front'],
    )
    // Bundle 2 waits at 10 cut by its scans (seed/production.ts): "Take it here" brings it to the quality step.
    expect(await ok('worker', 'POST', '/production/baskets/move', { bundleIds: [A.bundle2], toOperationId: A.qc, kind: 'TAKEN_HERE', clientEventId: eventId() }, 201)).toMatchObject({ moved: 1 })
    const before = await ok('worker', 'GET', `/production/baskets/${A.bundle2}`)
    expect(before.place).toMatchObject({ operationId: A.qc, how: 'MOVE' })
    // owr-s5-43 step 5 moved this pin: `atQuality` — the check of the QUALITY step (an INSPECTION step: the card, Passed, the send back).
    expect(before.quality).toEqual({
      operationId: A.qc,
      atQuality: true,
      // Its jacket protects and its materials name what closes it: nothing of the final check is left out.
      notOnIt: [],
      ticks: { required: 1, done: 0 },
      photos: { required: 1, done: 0 },
      steps: [
        // `ticked`: a tick stands on it, whoever's; `points`: what its tick answers of the final check (none: the routing's own plain steps).
        { code: 'SEAMS', words: 'Check the seams', icon: null, required: true, photo: false, done: false, ticked: false, points: [] },
        { code: 'PHOTO_FRONT', words: 'Photo of the front', icon: null, required: true, photo: true, done: false, ticked: false, points: [] },
      ],
    })
    // The same garment, when somebody who keeps the declarations said that it does not protect: what it has not is not asked, and is named.
    const styleOf = `(SELECT w."styleId" FROM "WorkOrder" w JOIN "Bundle" b ON b."workOrderId" = w.id WHERE b.id = $1)`
    const [style] = await admin<{ id: string; category: string; said: boolean }>(`SELECT id, "ppeCategory"::text AS category, "protectionSaid" AS said FROM "Style" WHERE id = ${styleOf}`, [A.bundle2])
    await replica(`UPDATE "Style" SET "ppeCategory" = 'NOT_PPE', "protectionSaid" = true WHERE id = $1`, [style!.id])
    const plain = await ok('worker', 'GET', `/production/baskets/${A.bundle2}`)
    await replica(`UPDATE "Style" SET "ppeCategory" = $2::"PpeCategory", "protectionSaid" = $3 WHERE id = $1`, [style!.id, style!.category, style!.said])
    if (plain.check?.way?.way === 'TILES') {
      expect(plain.quality.notOnIt).toEqual(expect.arrayContaining(['CE_MARK', 'EN17092_CLASS_LABEL', 'REFLECTIVES', 'ARMOUR_FITTED']))
      expect(JSON.stringify(plain.quality.steps)).not.toMatch(/CE_MARK|EN17092|REFLECTIVES|ARMOUR/)
      expect(JSON.stringify(plain.quality.steps)).toMatch(/FIBRE_COMPOSITION/)
    } else expect(plain.quality.notOnIt).toEqual([])
    // A plain tick on the photo step, DONE or NOT_APPLICABLE: refused in words (409), nothing written.
    for (const outcome of ['DONE', 'NOT_APPLICABLE'] as const) {
      const plain = await tick('PHOTO_FRONT', outcome)
      expect(plain.statusCode, plain.body).toBe(409)
      expect(refusalCode(plain.json())).toBe('refusal/CHECKLIST_PHOTO_NEEDED')
      expect(plain.body).toContain('proved by a photo')
    }
    expect((await admin('SELECT count(*)::int AS n FROM "OperationChecklistResult" WHERE "bundleId" = $1 AND "stepCode" = $2', [A.bundle2, 'PHOTO_FRONT']))[0]!.n).toBe(0)
    // The plain step takes its tick; Passed (the REPORT at the quality step) still waits for the photo.
    expect((await tick('SEAMS')).statusCode).toBe(201)
    const held = await report()
    expect(held.statusCode, held.body).toBe(409)
    expect(refusalCode(held.json())).toBe('refusal/CHECKLIST_OPEN')
    expect(held.body).toContain('Photo of the front')
    // The photo, through the QC photo route: announced, sent, completed → a DONE tick WITH the photo.
    const announced = await ok('worker', 'POST', `/production/baskets/${A.bundle2}/checklist/PHOTO_FRONT/photo`, { workOrderOperationId: A.qc, originalName: 'front.jpg', contentType: 'image/jpeg', sizeBytes: bytes.length, sha256 }, 201)
    const sent = await app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: bytes })
    expect(sent.statusCode, sent.body).toBeLessThan(300)
    const photo = await ok('worker', 'POST', `/production/baskets/${A.bundle2}/checklist/PHOTO_FRONT/photo/${announced.file.id}/complete`, { workOrderOperationId: A.qc, clientEventId: eventId() })
    expect(photo.tick).toMatchObject({ stepCode: 'PHOTO_FRONT', outcome: 'DONE', fileId: announced.file.id })
    // owr-f1-wall2: the floor's view of its own photo — none of the office's columns, no `priced`.
    expect(photo.file).toMatchObject({ id: announced.file.id, visibility: ['OFFICE', 'FLOOR'] })
    for (const column of NOT_FOR_THE_FLOOR) expect(photo.file, column).not.toHaveProperty(column)
    const after = await ok('worker', 'GET', `/production/baskets/${A.bundle2}`)
    expect(after.quality).toMatchObject({ ticks: { required: 1, done: 1 }, photos: { required: 1, done: 1 } })
    expect(after.quality.steps.every((step: Json) => step.done)).toBe(true)
    // Every step done: Passed is no longer held by the checklist.
    const passed = await report()
    expect(refusalCode(passed.statusCode === 409 ? passed.json() : {}), passed.body).not.toBe('refusal/CHECKLIST_OPEN')
    expect(passed.statusCode, passed.body).toBe(201)
  })
})

describe('owb-fl-lm8 — what a basket is, its order number, who holds it, a changed design (look G6, rows 1, 29)', () => {
  /** What the read should say: the style's name (and the part the bundle carries), and the order's office number. */
  const expected = async (bundleId: string) =>
    (
      await admin<{ label: string | null; number: string | null; workOrderId: string }>(
        `SELECT NULLIF(concat_ws(' · ', NULLIF(trim(s.name), ''), NULLIF(trim(b.part), '')), '') AS label, o.number, b."workOrderId"::text AS "workOrderId"
           FROM "Bundle" b JOIN "WorkOrder" w ON w.id = b."workOrderId" JOIN "Style" s ON s.id = w."styleId"
           JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" LEFT JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" LEFT JOIN "SalesOrder" o ON o.id = l."orderId"
          WHERE b.id = $1`,
        [bundleId],
      )
    )[0]!
  let startId: string | null = null

  it('the basket read: words.label is the product\'s name (and its part), salesOrderNumber the order\'s office number — the floor and the office alike', async () => {
    const want = await expected(A.bundle1)
    const floor = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
    expect(floor.basket.words.label).toBe(want.label)
    expect(floor.basket.salesOrderNumber).toBe(want.number)
    expect(want.number, "WO-0001's cell names its order line (seed/production.ts)").toEqual(expect.any(String))
    const office = await ok('manager', 'GET', `/production/baskets/${A.bundle1}`)
    expect(office.basket).toMatchObject({ salesOrderNumber: want.number, workOrderNumber: expect.any(String) })
    expect(office.basket.salesOrderNumber).not.toBe(office.basket.workOrderNumber)
  })

  it('who holds it: the worker of the open stretch at its step (the site names workers) — `mine` for that worker only; none on a restricted basket for one not given it', async () => {
    const lead = await ok('lead', 'GET', `/production/baskets/${A.bundle1}`)
    const operationId = lead.place.operationId as string
    expect(operationId).toEqual(expect.any(String))
    // A START by the operator at the step it is at (a fact the terminal's own command writes; here by hand, triggers off).
    startId = newId()
    await replica(
      `INSERT INTO "OperationScan" (id, "tenantId", "siteId", "workOrderId", "workOrderOperationId", "bundleId", kind, "workerId", "deviceId", "clientScanId", "serverTime") VALUES ($1, $2, $3, $4, $5, $6, 'START', $7, $8, $9, now())`,
      [startId, A.tenant, A.siteA1, A.wo1, operationId, A.bundle1, A.operator, A.phone, `lm8-start-${run}`],
    )
    const [operator] = await admin<{ name: string }>('SELECT "displayName" AS name FROM "Worker" WHERE id = $1', [A.operator])
    const mine = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
    expect(mine.basket.worker).toEqual({ name: operator!.name, mine: true })
    expect((await ok('lead', 'GET', `/production/baskets/${A.bundle1}`)).basket.worker).toEqual({ name: operator!.name, mine: false })
    // The home (the phone in the step's department): the row names who holds it, as the basket read.
    const department = (lead.route.steps as Json[]).find((step) => step.operationId === operationId)?.department
    if (department) {
      const first = await ok('worker', 'POST', '/floor/session/department', { departmentId: department.id })
      if (first.choose.length > 0) await ok('worker', 'POST', '/floor/session/department', { departmentId: department.id, stationId: first.choose[0].id })
      const home = await ok('worker', 'GET', '/production/baskets/home')
      const row = (home.here as Json[]).find((entry) => entry.bundleId === A.bundle1)
      expect(row, 'bundle 1 is In this department').toBeDefined()
      expect(row).toMatchObject({ label: (await expected(A.bundle1)).label, worker: { name: operator!.name, mine: true } })
      expect(row!.pieces === null || Number.isInteger(row!.pieces)).toBe(true)
      for (const item of home.forYou as Json[]) expect('picture' in item).toBe(true)
    }
    // A restricted order: a worker not given the basket reads nobody.
    const [order] = await admin<{ id: string }>(`SELECT l."orderId"::text AS id FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE b.id = $1`, [A.bundle1])
    await replica('UPDATE "SalesOrder" SET "floorRestricted" = true, "floorRestrictedAt" = now() WHERE id = $1', [order!.id])
    try {
      expect((await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)).basket.worker).toBeNull()
    } finally {
      await replica('UPDATE "SalesOrder" SET "floorRestricted" = false, "floorRestrictedAt" = NULL WHERE id = $1', [order!.id])
    }
  })

  it('a changed design: the home row says `newDesign` once a "The design changed: …" note for the floor stands on its work order', async () => {
    const before = await ok('worker', 'GET', '/production/baskets/home')
    const row = (before.here as Json[]).find((entry) => entry.bundleId === A.bundle1)
    expect(row?.flags.newDesign).toBe(false)
    const workOrderId = (await expected(A.bundle1)).workOrderId
    let [thread] = await admin<{ id: string }>(`SELECT id::text AS id FROM "Thread" WHERE "tenantId" = $1 AND "recordType" = 'WorkOrder' AND "recordId" = $2`, [A.tenant, workOrderId])
    if (!thread) {
      thread = { id: newId() }
      await admin(`INSERT INTO "Thread" (id, "tenantId", "companyId", "siteId", "recordType", "recordId", "replyToken") VALUES ($1, $2, $3, $4, 'WorkOrder', $5, $6)`, [thread.id, A.tenant, A.companyA, A.siteA1, workOrderId, randomBytes(24).toString('hex')])
    }
    await admin(
      `INSERT INTO "Message" (id, "tenantId", "threadId", direction, audience, channel, "authorKind", "authorName", "bodyText", at, "forFloor") VALUES ($1, $2, $3, 'INTERNAL_NOTE', 'OFFICE', 'APP', 'SYSTEM', NULL, $4, now(), true)`,
      [newId(), A.tenant, thread.id, 'The design changed: the chest logo is 2 cm bigger (made up).'],
    )
    const after = await ok('worker', 'GET', '/production/baskets/home')
    expect((after.here as Json[]).find((entry) => entry.bundleId === A.bundle1)?.flags.newDesign).toBe(true)
    // The START made by hand above goes again (the suite's other files never see it).
    if (startId) await replica('DELETE FROM "OperationScan" WHERE id = $1', [startId])
  })
})

describe('owb-fl-lm11 — what a basket is made of (look row 4)', () => {
  /** What the read should say: the name of the colourway its cell is made in, trimmed (blank: nothing). */
  const colourwayOf = async (bundleId: string) =>
    (
      await admin<{ name: string; colourwayId: string }>(
        `SELECT cw.name, cw.id::text AS "colourwayId" FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "Colourway" cw ON cw.id = c."colourwayId" WHERE b.id = $1`,
        [bundleId],
      )
    )[0]!

  it('words.leather is its cell’s colourway’s name, as the order page says a line’s Material — the floor and the office alike', async () => {
    const want = await colourwayOf(A.bundle1)
    expect(want.name.trim()).not.toBe('')
    expect((await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)).basket.words.leather).toBe(want.name.trim())
    expect((await ok('manager', 'GET', `/production/baskets/${A.bundle1}`)).basket.words.leather).toBe(want.name.trim())
  })

  it('a colourway that names nothing: words.leather null (the phone’s open "Not decided yet"); no price key', async () => {
    const want = await colourwayOf(A.bundle1)
    await replica('UPDATE "Colourway" SET name = $2 WHERE id = $1', [want.colourwayId, '   '])
    try {
      const read = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
      expect(read.basket.words.leather).toBeNull()
      expect(JSON.stringify(read)).not.toMatch(PRICE_KEY)
    } finally {
      await replica('UPDATE "Colourway" SET name = $2 WHERE id = $1', [want.colourwayId, want.name])
    }
  })
})

describe('owb-fl-lm13 — the line\'s own columns on the basket (look row 4)', () => {
  // Made-up columns of the basket's customer, on its order and its line (the G8 guards check every shape: plain inserts).
  const tag = run.slice(0, 6)
  const names = { sizing: `Sizing ${tag}`, remake: `Remake ${tag}`, comment: `Comment ${tag}`, rider: `Rider number ${tag}`, logo: `Logo ready ${tag}` }
  const ids = { sizing: newId(), remake: newId(), comment: newId(), rider: newId(), logo: newId() }
  const uses: Record<keyof typeof ids, string> = { sizing: newId(), remake: newId(), comment: newId(), rider: newId(), logo: newId() }
  const words = 'Made-up: the collar 1 cm lower.'
  /** The basket's order, its line, its company and customer, and the customer's names (never on a floor read). */
  const lineOf = async () =>
    (
      await admin<{ orderId: string; lineId: string; companyId: string; partyId: string; legalName: string; tradeName: string | null }>(
        `SELECT o.id::text AS "orderId", l.id::text AS "lineId", o."companyId"::text AS "companyId", o."partyId"::text AS "partyId", p."legalName", p."tradeName"
           FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId"
           JOIN "SalesOrder" o ON o.id = l."orderId" JOIN "Party" p ON p.id = o."partyId"
          WHERE b.id = $1`,
        [A.bundle1],
      )
    )[0]!
  const mine = (read: Json): Json[] => (read.basket.ownColumns as Json[]).filter((fact) => (Object.values(ids) as string[]).includes(fact.columnId))
  const WANT = () => [
    { columnId: ids.sizing, name: names.sizing, kind: 'CHOICE', value: 'Made to measure' },
    { columnId: ids.remake, name: names.remake, kind: 'YES_NO', value: 'yes' },
    { columnId: ids.comment, name: names.comment, kind: 'TEXT', value: words },
    { columnId: ids.rider, name: names.rider, kind: 'NUMBER', value: '19.5' },
  ]

  beforeAll(async () => {
    const line = await lineOf()
    expect(line, "WO-0001's cell names its order line (seed/production.ts)").toBeDefined()
    const column = (id: string, name: string, kind: string, choices: string[], seq: number) =>
      admin(`INSERT INTO "PartyLineColumn" (id, "tenantId", "partyId", name, kind, choices, seq) VALUES ($1, $2, $3, $4, $5::"OrderLineColumnKind", $6::text[], $7)`, [id, A.tenant, line.partyId, name, kind, choices, seq])
    await column(ids.sizing, names.sizing, 'CHOICE', ['Standard size', 'Made to measure'], 901)
    await column(ids.remake, names.remake, 'YES_NO', [], 902)
    await column(ids.comment, names.comment, 'TEXT', [], 903)
    await column(ids.rider, names.rider, 'NUMBER', [], 904)
    await column(ids.logo, names.logo, 'YES_NO', [], 905)
    let seq = 900
    for (const key of ['sizing', 'remake', 'comment', 'rider', 'logo'] as const) {
      await admin(`INSERT INTO "OrderLineColumnUse" (id, "tenantId", "companyId", "partyId", "salesOrderId", "columnId", seq) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [uses[key], A.tenant, line.companyId, line.partyId, line.orderId, ids[key], ++seq])
    }
    const value = (columnId: string, fields: { text?: string; number?: string; bool?: boolean }) =>
      admin(`INSERT INTO "OrderLineOwnValue" (id, "tenantId", "partyId", "columnId", "salesOrderLineId", "valueText", "valueNumber", "valueBool") VALUES ($1, $2, $3, $4, $5, $6, $7::numeric, $8)`, [
        newId(),
        A.tenant,
        line.partyId,
        columnId,
        line.lineId,
        fields.text ?? null,
        fields.number ?? null,
        fields.bool ?? null,
      ])
    await value(ids.sizing, { text: 'Made to measure' })
    await value(ids.remake, { bool: true })
    await value(ids.comment, { text: words })
    await value(ids.rider, { number: '19.5000' })
    // A "No" is said, but it is no fact on the basket (P lcHas).
    await value(ids.logo, { bool: false })
  })

  afterAll(async () => {
    // Switched off (a use is never deleted): the suite's other reads see none of them.
    await admin('UPDATE "OrderLineColumnUse" SET seq = seq + 1000, version = version + 1 WHERE id = ANY($1::uuid[]) AND seq < 1001', [Object.values(uses)])
  })

  it('the worker reads the line\'s facts in the order\'s column order: a choice, a Yes, the comment, a number as its text — never a No', async () => {
    const read = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
    expect(mine(read)).toEqual(WANT())
    for (const fact of read.basket.ownColumns as Json[]) expect(Object.keys(fact).sort()).toEqual(['columnId', 'kind', 'name', 'value'])
    expect(mine(read).some((fact) => fact.columnId === ids.logo)).toBe(false)
  })

  it('the floor face: no customer name, no price key; the office reads the same facts', async () => {
    const line = await lineOf()
    const body = (await call('worker', 'GET', `/production/baskets/${A.bundle1}`)).body
    for (const name of [line.legalName, line.tradeName].filter((word): word is string => Boolean(word))) expect(body).not.toContain(name)
    expect(body).not.toMatch(PRICE_KEY)
    expect(mine(await ok('manager', 'GET', `/production/baskets/${A.bundle1}`))).toEqual(WANT())
  })

  it('the brand wall: an office person limited to another customer does not reach the basket (404), nor its facts', async () => {
    const response = await call('otherCustomer', 'GET', `/production/baskets/${A.bundle1}`)
    expect(response.statusCode).toBe(404)
    for (const name of Object.values(names)) expect(response.body).not.toContain(name)
    expect(response.body).not.toContain(words)
  })

  it('a restricted order: none for a worker not given the basket; the team leader reads them', async () => {
    const line = await lineOf()
    await replica('UPDATE "SalesOrder" SET "floorRestricted" = true, "floorRestrictedAt" = now() WHERE id = $1', [line.orderId])
    try {
      const read = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
      expect(read.restricted).toBe('RESTRICTED')
      expect(read.basket.ownColumns).toEqual([])
      expect(mine(await ok('lead', 'GET', `/production/baskets/${A.bundle1}`))).toEqual(WANT())
    } finally {
      await replica('UPDATE "SalesOrder" SET "floorRestricted" = false, "floorRestrictedAt" = NULL WHERE id = $1', [line.orderId])
    }
  })

  it('a column switched off on the order keeps its row and value, and leaves the basket (S1\'s reader skips it)', async () => {
    await admin('UPDATE "OrderLineColumnUse" SET seq = seq + 1000, version = version + 1 WHERE id = $1', [uses.comment])
    const read = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
    expect(mine(read).map((fact) => fact.columnId)).toEqual([ids.sizing, ids.remake, ids.rider])
  })
})

describe('owr-s5-16 (look W-95; design core.js openStages) — "Add a step" offers only what the site can do', () => {
  // Site A1's work centres: cutting, sewing, inspection, packing (seed _core) — no finishing, no assembly. The nine departments' default
  // library operations (seed product DEPT-n): 1 Pattern and 2 Cutting cut, 3 Patch & print finishes, 4 sews, 5 inspects, 6 packs,
  // 7 Design finishes, 8 Molding and 9 Assembly assemble.
  it('the team leader\'s read names the departments a step may be added of — the ones a Save takes, never one it refuses', async () => {
    const lead = await ok('lead', 'GET', `/production/baskets/${A.bundle1}`)
    const addable = new Set<string>(lead.route.addable)
    for (const number of [1, 2, 4, 5, 6]) expect(addable.has(seedDepartmentId(ns, number)), `department ${number}`).toBe(true)
    for (const number of [3, 7, 8, 9]) expect(addable.has(seedDepartmentId(ns, number)), `department ${number}`).toBe(false)
    expect(addable.size).toBe(5)
    // The same department the read leaves out is the one a Save refuses (the 409 the look round met: no finishing work centre here),
    // for a team leader whose role adds the extra step (production.extraops.add, as the look copy's).
    SESSIONS.leadAdds = floorAt(A.leadTablet, A.lead, ['floor.work', 'floor.lead', 'production.scan', 'production.baskets.move', 'production.baskets.route', 'production.extraops.add'])
    const refused = await call('leadAdds', 'POST', '/production/baskets/route', { bundleIds: [A.bundle1], edits: [{ kind: 'ADD', departmentId: seedDepartmentId(ns, 3) }], reason: 'CUSTOMER' })
    expect(refused.statusCode, refused.body).toBe(409)
    expect(refused.body).toContain('no active finishing work centre')
    expect((await ok('lead', 'GET', `/production/baskets/${A.bundle1}`)).route.own).toBe(false)
  })

  it('a reader who may not change the route reads none (the worker); the office manager who may reads the same five', async () => {
    expect((await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)).route.addable).toEqual([])
    expect((await ok('manager', 'GET', `/production/baskets/${A.bundle1}`)).route.addable.length).toBe(5)
  })
})

// ---- owr-s5-14 (look/S5.md W-83, W-19, W-118, W-82) ----------------------------------------------------------------------------

describe('owr-s5-14 — For you in words, the answered ask, the changed design for the whole department', () => {
  const RAW_CODE = /^[A-Z][A-Z0-9_]*$/
  const typeOf = async (code: string) => (await admin<{ id: string }>('SELECT id::text AS id FROM "HelpCallType" WHERE "tenantId" = $1 AND "siteId" = $2 AND code = $3', [A.tenant, A.siteA1, code]))[0]!.id
  const stationOf = async () => (await admin<{ id: string }>('SELECT id::text AS id FROM "Station" WHERE "tenantId" = $1 AND "siteId" = $2 ORDER BY id LIMIT 1', [A.tenant, A.siteA1]))[0]!.id
  const made: string[] = []
  /** A call of the operator's phone on bundle 1, as the station's command writes it (here by hand, triggers off). */
  async function plant(code: string, state: { readonly status: 'SENT' | 'SOLVED'; readonly minutesAgo: number; readonly note?: string | null; /** Who called (null: nobody is named). */ readonly worker?: string | null }): Promise<string> {
    const id = newId()
    made.push(id)
    await replica(
      `INSERT INTO "HelpCall" (id, "tenantId", "siteId", "typeId", "stationId", "workerId", "workOrderId", "bundleId", "deviceId", status, "sentAt", "solvedAt", "resolutionNote", version, "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::"HelpCallStatus", now() - make_interval(mins => $11), CASE WHEN $10 = 'SOLVED' THEN now() - make_interval(mins => $11) + interval '1 minute' ELSE NULL END, $12, 1, now(), now())`,
      [id, A.tenant, A.siteA1, await typeOf(code), await stationOf(), state.worker === undefined ? A.operator : state.worker, A.wo1, A.bundle1, A.phone, state.status, state.minutesAgo, state.note ?? null],
    )
    return id
  }
  /** The worker's phone stands in bundle 1's department (In this department lists it). */
  async function standInBundleOneDepartment(): Promise<boolean> {
    const lead = await ok('lead', 'GET', `/production/baskets/${A.bundle1}`)
    const department = (lead.route.steps as Json[]).find((step) => step.operationId === lead.place.operationId)?.department
    if (!department) return false
    const first = await ok('worker', 'POST', '/floor/session/department', { departmentId: department.id })
    if (first.choose.length > 0) await ok('worker', 'POST', '/floor/session/department', { departmentId: department.id, stationId: first.choose[0].id })
    return true
  }

  afterAll(async () => {
    if (made.length > 0) await replica('DELETE FROM "HelpCall" WHERE id = ANY($1::uuid[])', [made])
  })

  it('step 2 (W-83, W-118): a solved problem is "Your problem is solved" with its call\'s code — never the code as its words', async () => {
    const paper = await plant('PAPER', { status: 'SOLVED', minutesAgo: 30 })
    const home = await ok('worker', 'GET', '/production/baskets/home')
    const solved = (home.forYou as Json[]).find((item) => item.kind === 'SOLVED' && item.call?.callId === paper)
    expect(solved, 'the solved PAPER problem is in For you').toBeDefined()
    expect(solved).toMatchObject({ bundleId: A.bundle1, words: '', call: { callId: paper, typeCode: 'PAPER', state: 'SOLVED', escalated: false, by: null } })
    expect(Number.isInteger(solved!.call.minutes)).toBe(true)
    for (const item of home.forYou as Json[]) {
      expect(RAW_CODE.test(item.words), `${item.kind} says a code`).toBe(false)
      expect('call' in item).toBe(true)
    }
  })

  it('news of a call go to who called: not to the next person at the same device; a call that names nobody is news of the place', async () => {
    const mine = await plant('PAPER', { status: 'SOLVED', minutesAgo: 9 })
    const others = await plant('PAPER', { status: 'SOLVED', minutesAgo: 8, worker: A.lead })
    const nobodys = await plant('PAPER', { status: 'SOLVED', minutesAgo: 7, worker: null })
    const home = await ok('worker', 'GET', '/production/baskets/home')
    const named = Object.fromEntries((home.forYou as Json[]).filter((item) => item.kind === 'SOLVED').map((item) => [item.call.callId, item.call.named]))
    expect(named[mine]).toBe(true)
    expect(named[nobodys]).toBe(false)
    expect(others in named, 'the problem of another person who stood here').toBe(false)
  })

  it('step 3 (W-19): an ask answered with no words is "An answer for you" all the same; the basket keeps the ask with state SOLVED', async () => {
    const patch = await plant('ASK_PATCH', { status: 'SOLVED', minutesAgo: 20 })
    const home = await ok('worker', 'GET', '/production/baskets/home')
    expect((home.forYou as Json[]).find((item) => item.kind === 'ANSWER' && item.call?.callId === patch)).toMatchObject({ bundleId: A.bundle1, words: '', call: { typeCode: 'ASK_PATCH', state: 'SOLVED' } })
    const read = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
    expect(read.flags.ask).toMatchObject({ callId: patch, typeCode: 'ASK_PATCH', state: 'SOLVED' })
    expect(read.flags.answer).toBeNull()
  })

  it('step 3: the designer\'s words answer THAT ask (answer.callId); an open ask wins the card, the answer stays', async () => {
    const logo = await plant('ASK_LOGO', { status: 'SOLVED', minutesAgo: 10, note: 'Use the 2026 logo (made up).' })
    const answered = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
    expect(answered.flags.ask).toMatchObject({ callId: logo, state: 'SOLVED' })
    expect(answered.flags.answer).toMatchObject({ callId: logo, words: 'Use the 2026 logo (made up).' })
    const open = await plant('ASK_OTHER', { status: 'SENT', minutesAgo: 1 })
    const asked = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
    expect(asked.flags.ask).toMatchObject({ callId: open, state: 'SENT' })
    expect(asked.flags.answer).toMatchObject({ callId: logo })
    const home = await ok('worker', 'GET', '/production/baskets/home')
    expect((home.forYou as Json[]).find((item) => item.kind === 'ANSWER' && item.call?.callId === logo)).toMatchObject({ words: 'Use the 2026 logo (made up).' })
  })

  it('step 6 (W-82): "The design changed" for a basket of the department NOT given to the worker, its words without the prefix — the home and the basket alike', async () => {
    const workOrderId = A.wo1
    const notes = await admin<{ n: number }>(
      `SELECT count(*)::int AS n FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."tenantId" = $1 AND t."recordType" = 'WorkOrder' AND t."recordId" = $2 AND m."forFloor" AND m."bodyText" LIKE 'The design changed:%'`,
      [A.tenant, workOrderId],
    )
    if (notes[0]!.n === 0) {
      let [thread] = await admin<{ id: string }>(`SELECT id::text AS id FROM "Thread" WHERE "tenantId" = $1 AND "recordType" = 'WorkOrder' AND "recordId" = $2`, [A.tenant, workOrderId])
      if (!thread) {
        thread = { id: newId() }
        await admin(`INSERT INTO "Thread" (id, "tenantId", "companyId", "siteId", "recordType", "recordId", "replyToken") VALUES ($1, $2, $3, $4, 'WorkOrder', $5, $6)`, [thread.id, A.tenant, A.companyA, A.siteA1, workOrderId, randomBytes(24).toString('hex')])
      }
      await admin(
        `INSERT INTO "Message" (id, "tenantId", "threadId", direction, audience, channel, "authorKind", "authorName", "bodyText", at, "forFloor") VALUES ($1, $2, $3, 'INTERNAL_NOTE', 'OFFICE', 'APP', 'SYSTEM', NULL, $4, now(), true)`,
        [newId(), A.tenant, thread.id, 'The design changed: the chest logo is 2 cm bigger (made up).'],
      )
    }
    const placed = await standInBundleOneDepartment()
    const given = (await admin<{ n: number }>('SELECT count(*)::int AS n FROM "DispatchAssignment" WHERE "workerId" = $1 AND $2 = ANY("bundleIds")', [A.operator, A.bundle1]))[0]!.n
    const home = await ok('worker', 'GET', '/production/baskets/home')
    const here = (home.here as Json[]).some((row) => row.bundleId === A.bundle1)
    const line = (home.forYou as Json[]).find((item) => item.kind === 'CHANGED_DESIGN' && item.bundleId === A.bundle1)
    if (placed && here) {
      if (given === 0) expect(line, 'a basket of the department, not given to the worker, says it').toBeDefined()
      if (line) {
        expect(line.words).toBe('the chest logo is 2 cm bigger (made up).')
        expect(line.call).toBeNull()
      }
    }
    const read = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
    if (read.changedDesign) expect(read.changedDesign.words).not.toMatch(/^The design changed:/)
  })
})

/**
 * owr-s5-19 step 7 (look row W-5; design walk 5: Omar types the basket's NAME and it opens) — written, run at the end (Owner rule). The
 * floor shows a basket as "B-" and the running part of its card code (web floor/basket/model basketNameOf); typed under "No camera? Type
 * the basket number" it reads that basket. Walls: another site's floor and an office person limited to another customer get 404 by the
 * name as by the code; a name of no basket, or of two (never a guess), is not found.
 */
describe('owr-s5-19 step 7 — GET /production/baskets/<the basket\'s NAME>', () => {
  // owr-s5-19 step 15: the name reads a ticket's code (`BN-<tag>-<ref>-<check>`: the ref a whole middle part). The seed's bundles carry
  // 3-part codes (SEED-BN-000n), so bundle 1 wears a ticket's code in this block (triggers off) and gets its own back after it.
  const ticket = formatScanId({ type: 'BUNDLE', tenantTag: tenantTag(A.tenant), ref: 987_654 })
  let seedCode = ''
  beforeAll(async () => {
    seedCode = await codeOf(A.bundle1)
    await replica('UPDATE "Bundle" SET code = $2 WHERE id = $1', [A.bundle1, ticket])
  })
  afterAll(async () => {
    if (seedCode) await replica('UPDATE "Bundle" SET code = $2 WHERE id = $1', [A.bundle1, seedCode])
  })

  it('"B-<running part>" reads the one basket of the site whose card code it names, as a scan; typed in small letters too', async () => {
    const code = await codeOf(A.bundle1)
    const ref = code.split('-')[2]!
    const name = `B-${ref}`
    const [alike] = await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Bundle" WHERE "siteId" = $1 AND split_part(code, '-', 3) = $2`, [A.siteA1, ref])
    expect(alike!.n, 'the seed names one basket of A1 by this name').toBe(1)
    const read = await ok('worker', 'GET', `/production/baskets/${encodeURIComponent(name)}?via=scan`)
    expect(read.basket).toMatchObject({ id: A.bundle1, code })
    expect(read.scanned).toBe(true)
    expect((await ok('worker', 'GET', `/production/baskets/${encodeURIComponent(name.toLowerCase())}`)).basket.id).toBe(A.bundle1)
    expect((await ok('lead', 'GET', `/production/baskets/${encodeURIComponent(name)}`)).basket.id).toBe(A.bundle1)
  })

  it('the brand wall: another site\'s floor and an office person limited to another customer get 404 by the name; a name of no basket 404', async () => {
    const name = `B-${(await codeOf(A.bundle1)).split('-')[2]!}`
    expect((await call('otherSite', 'GET', `/production/baskets/${encodeURIComponent(name)}`)).statusCode).toBe(404)
    const other = await call('otherCustomer', 'GET', `/production/baskets/${encodeURIComponent(name)}`)
    expect(other.statusCode).toBe(404)
    expect(other.body).not.toContain(await codeOf(A.bundle1))
    expect((await call('worker', 'GET', '/production/baskets/B-ZZZZZZZZ')).statusCode).toBe(404)
    // A code that is no name keeps today's answer.
    expect((await call('worker', 'GET', '/production/baskets/B-NOT-THERE')).statusCode).toBe(404)
  })

  it('step 15: the ref is a WHOLE code part — a cut number reads no code that only contains it; a 3-part code is read by its name', async () => {
    // The ticket's own running part, cut short at its end, names nothing.
    const ref = ticket.split('-')[2]!
    expect((await call('worker', 'GET', `/production/baskets/${encodeURIComponent(`B-${ref.slice(0, -1)}`)}`)).statusCode).toBe(404)
    // The seed's 3-part code (SEED-BN-0002: its ref is its last part) is read by its name too, as the floor shows it ("B-0002"),
    // when it is the only basket of A1 with that third part; by its code always.
    const second = await codeOf(A.bundle2)
    const secondRef = second.split('-')[2]!
    const [alike] = await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Bundle" WHERE "siteId" = $1 AND split_part(code, '-', 3) = $2`, [A.siteA1, secondRef])
    const byName = await call('worker', 'GET', `/production/baskets/${encodeURIComponent(`B-${secondRef}`)}`)
    if (alike!.n === 1) expect(byName.statusCode).toBe(200)
    else expect(byName.statusCode).toBe(404)
    expect((await ok('worker', 'GET', `/production/baskets/${encodeURIComponent(second)}`)).basket.id).toBe(A.bundle2)
  })

  it('nobody types the zeros in front: "7777" and "B-7777" are basket B-007777; two of them are nobody\'s', async () => {
    const [seven, twin] = [newId(), newId()]
    // A ticket's number, B-007777 (base 32), and a 3-part code whose number is the same without a zero.
    const ticket7 = formatScanId({ type: 'BUNDLE', tenantTag: tenantTag(A.tenant), ref: 7 * (32 ** 3 + 32 ** 2 + 32 + 1) })
    expect(ticket7.split('-')[2]).toBe('007777')
    const make = (id: string, code: string) =>
      replica(`INSERT INTO "Bundle" SELECT (jsonb_populate_record(b, jsonb_build_object('id', $2::uuid, 'code', $3::text, 'replacedCodes', '[]'::jsonb))).* FROM "Bundle" b WHERE b.id = $1`, [A.bundle2, id, code])
    const [there] = await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Bundle" WHERE "siteId" = $1 AND ltrim(split_part(code, '-', 3), '0') = '7777'`, [A.siteA1])
    expect(there!.n).toBe(0)
    await make(seven, ticket7)
    try {
      for (const typed of ['7777', 'B-7777', '007777', 'b-007777']) expect((await ok('worker', 'GET', `/production/baskets/${encodeURIComponent(typed)}`)).basket.id, typed).toBe(seven)
      await make(twin, 'SEED-BN-07777')
      expect((await call('worker', 'GET', '/production/baskets/7777')).statusCode).toBe(404)
      // The whole number is still that one basket.
      expect((await ok('worker', 'GET', '/production/baskets/B-007777')).basket.id).toBe(seven)
    } finally {
      await replica(`DELETE FROM "Bundle" WHERE id = ANY($1::uuid[])`, [[seven, twin]])
    }
  })

  it('two baskets of the site named alike: not found — the name is never a guess', async () => {
    const code = await codeOf(A.bundle1)
    const ref = code.split('-')[2]!
    const twin = newId()
    // A second bundle of the same work order whose card code has the same running part (by hand, triggers off).
    await replica(
      `INSERT INTO "Bundle" SELECT (jsonb_populate_record(b, jsonb_build_object('id', $2::uuid, 'code', $3::text, 'replacedCodes', '[]'::jsonb))).* FROM "Bundle" b WHERE b.id = $1`,
      [A.bundle2, twin, `TW-IN-${ref}-9`],
    )
    try {
      expect((await call('worker', 'GET', `/production/baskets/${encodeURIComponent(`B-${ref}`)}`)).statusCode).toBe(404)
      // Its own card code reads it as before.
      expect((await ok('worker', 'GET', `/production/baskets/${encodeURIComponent(code)}`)).basket.id).toBe(A.bundle1)
    } finally {
      await replica('DELETE FROM "Bundle" WHERE id = $1', [twin])
    }
  })
})

/**
 * owr-s5-19 step 12 (look row W-82 (1); P/fplus.js:89 chgOpen) — written, run at the end (Owner rule). A CHANGED_DESIGN line of the
 * worker's home carries its note's own id, so the phone hides it once "Got it" was tapped for that note there (the mark stays on the
 * device: nothing comes back, no read record of a worker); the other lines carry none.
 */
describe('owr-s5-19 step 12 — the For-you line of a changed design names its note', () => {
  it('each CHANGED_DESIGN line\'s noteId is the newest "The design changed" note of its basket\'s work order; no other line has one', async () => {
    const home = await ok('worker', 'GET', '/production/baskets/home')
    for (const item of home.forYou as Json[]) {
      if (item.kind !== 'CHANGED_DESIGN') {
        expect(item.noteId ?? null).toBeNull()
        continue
      }
      const [newest] = await admin<{ id: string }>(
        `SELECT m.id::text AS id FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" JOIN "Bundle" b ON b."workOrderId" = t."recordId"
          WHERE b.id = $1 AND t."recordType" = 'WorkOrder' AND m."forFloor" AND m."bodyText" LIKE 'The design changed:%' ORDER BY m.at DESC, m.id DESC LIMIT 1`,
        [item.bundleId],
      )
      expect(item.noteId).toBe(newest!.id)
    }
  })
})

/**
 * owr-s5-20 step 7 (look W-82 (3) c; P/ui.js:297 designSheetHTML) — GET /production/baskets/:bundleId/design: the design sheet and nothing
 * else (Front · Back pictures, Measurements (cm), Details). Walls: no price key, no customer (not even its code), no person; another
 * site's floor and a floor limited to another customer get 404; the office has no door (403); a restricted order refuses a worker not given
 * the basket (403) and opens for the team leader. Measurements: the APPROVED spec of the work order's revision for the basket's size, in
 * the spec's order, in cm (a point in MM ÷ 10); a draft spec is never shown. Pictures: a file with no small preview yet is no picture
 * (nothing made up; the choice itself: design-sheet.vitest.test.ts).
 * owr-s5-21 — the Owner's "1" (LF2/OWNER-YES.md, addendum 2026-11-30 22:30): the style's own FRONT / BACK show WITHOUT the FLOOR mark —
 * of no company or of the work order's company, AVAILABLE, the current version, never priced, of the cell's colourway or none — and only
 * for a worker who may open the basket. Walls: another site's floor and a floor limited to another customer 404, a need-to-know worker
 * 403 (none of them reads a picture); a priced file, another company's, a superseded version, a file being checked, another colourway's
 * never; nothing is stamped (the files stay OFFICE only); the ORDER's picture keeps the FLOOR mark in the basket read.
 */
describe('owr-s5-20 step 7 — GET /production/baskets/:bundleId/design (the design sheet)', () => {
  const DESIGN_FIELDS = ['back', 'bundleId', 'code', 'design', 'details', 'front', 'label', 'measurements', 'product', 'toMeasure']
  const design = (bundle = A.bundle1) => `/production/baskets/${encodeURIComponent(bundle)}/design`
  const facts = async () =>
    (
      await admin<{ styleId: string; revisionId: string; size: string; companyId: string; colourwayId: string }>(
        `SELECT w."styleId"::text AS "styleId", w."styleRevisionId"::text AS "revisionId", c.size, w."companyId"::text AS "companyId", c."colourwayId"::text AS "colourwayId"
           FROM "Bundle" b JOIN "WorkOrder" w ON w.id = b."workOrderId" JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" WHERE b.id = $1`,
        [A.bundle1],
      )
    )[0]!

  // owr-s5-21: the files runtime on a local folder through the gateway, for this block only (as instructions.pg sets it): a picture the
  // sheet shows carries its small preview's short address (a presign; no object is read). The tenant's file store at test rates: the
  // seed's FAKE R2 account keeps the production burst of 10, fewer than this block's presigns (floor-chat.pg, owr-s5-21 Part B).
  let redis: TestRedis | null = null
  let localRoot = ''
  let store = ''
  beforeAll(async () => {
    if ((await admin(`SELECT 1 FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2'`, [A.tenant])).length === 0) {
      await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), A.tenant])
    }
    await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider = 'R2'`, [A.tenant])
    store = (await admin<{ id: string }>(`SELECT id::text AS id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, [A.tenant]))[0]!.id
    redis = testRedis()
    localRoot = mkdtempSync(join(tmpdir(), 'factory-basket-design-test-'))
    const secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
    const gateway = createGateway({ environment: 'test', redis: redis.connect(), prefix: redis.prefix, secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } })
    useFiles(createFilesRuntime({ gateway, local: localFileStore({ root: localRoot, environment: 'test' }) }))
  }, 60_000)
  afterAll(async () => {
    useFiles(undefined)
    await redis?.cleanup()
    if (localRoot) rmSync(localRoot, { recursive: true, force: true })
  }, 60_000)

  /**
   * owr-s5-21: a made-up picture of the work order's style — its file a PNG with its small preview, AVAILABLE, the current version, not
   * priced, OFFICE only (NO FLOOR mark), of no company unless `file.companyId` — and its StyleImage marked `view`, of no revision and no
   * colourway unless `image.colourwayId`. `file` and `image` change a column each. Its file's id; dropPictures removes what was made.
   */
  const made = { files: [] as string[], images: [] as string[] }
  async function stylePicture(
    view: 'FRONT' | 'BACK',
    file: { readonly companyId?: string | null; readonly priced?: boolean; readonly status?: 'AVAILABLE' | 'QUARANTINED'; readonly superseded?: boolean } = {},
    image: { readonly colourwayId?: string | null; readonly isMain?: boolean } = {},
  ): Promise<string> {
    const wo = await facts()
    const [fileId, imageId] = [newId(), newId()]
    const companyId = file.companyId ?? null
    const owner = companyId ? `c/${companyId}` : 'tenant'
    made.files.push(fileId)
    await replica(
      `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, priced, "supersededAt", "thumbnailKey", "exifStrippedAt", "availableAt", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, 'Style', $4, 'PHOTO', 'Made-up front.png', 'image/png', 4000, $5, $6, $7, $8, '{OFFICE}'::"FileAudience"[], $9, $10, $11, now(), now(), now(), now())`,
      [fileId, A.tenant, companyId, wo.styleId, createHash('sha256').update(fileId).digest('hex'), store, `t/${A.tenant}/${owner}/2026/${newId()}`, file.status ?? 'AVAILABLE', file.priced ?? false, file.superseded ? new Date() : null, `t/${A.tenant}/${owner}/2026/${newId()}`],
    )
    made.images.push(imageId)
    await replica(`INSERT INTO "StyleImage" (id, "tenantId", "styleId", "colourwayId", "fileId", kind, view, seq, "isMain") VALUES ($1, $2, $3, $4, $5, 'SKETCH', $6, 0, $7)`, [imageId, A.tenant, wo.styleId, image.colourwayId ?? null, fileId, view, image.isMain ?? false])
    return fileId
  }
  async function dropPictures(): Promise<void> {
    await replica('DELETE FROM "StyleImage" WHERE id = ANY($1::uuid[])', [made.images.splice(0)])
    await replica('DELETE FROM "StoredFile" WHERE id = ANY($1::uuid[])', [made.files.splice(0)])
  }

  it('the sheet and nothing else: product, what the basket is, Front · Back, measurements, details — by its id and by its card code', async () => {
    const read = await ok('worker', 'GET', design())
    expect(Object.keys(read).sort()).toEqual(DESIGN_FIELDS)
    expect(Object.keys(read.details).sort()).toEqual(['material', 'pieces', 'product', 'size'])
    const basket = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
    // owr-s5-20 step 16 (P `it.qty`): Pieces is the ORDER LINE's quantity, not the basket's.
    const [line] = await admin<{ quantity: number }>(`SELECT l.quantity FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE b.id = $1`, [A.bundle1])
    expect(line, 'WO-0001\'s cell names its order line (seed/production.ts)').toBeDefined()
    expect(read).toMatchObject({ bundleId: A.bundle1, code: basket.basket.code, label: basket.basket.words.label, details: { size: basket.basket.words.size, material: basket.basket.words.leather, pieces: line!.quantity } })
    expect(read.product).toEqual(expect.any(String))
    expect(read.details.product).toBe(read.product)
    expect((await ok('worker', 'GET', design(await codeOf(A.bundle1)))).bundleId).toBe(A.bundle1)
  })

  it('the walls: no price key, no customer (not even its code), no person', async () => {
    const body = (await call('worker', 'GET', design())).body
    expect(body).not.toMatch(PRICE_KEY)
    for (const name of ['Seed Customer One', 'Seed Racing', 'S.r.l.', 'Seed Worker']) expect(body).not.toContain(name)
    const basket = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
    if (basket.basket.customerCode) expect(body).not.toContain(basket.basket.customerCode)
    expect(body).not.toMatch(/"(customer|customerCode|partyId|worker|workerId|salesOrderId)"\s*:/)
  })

  it('the brand wall: another site\'s floor and a floor limited to another customer get 404; an unknown basket 404; the office has no door', async () => {
    expect((await call('otherSite', 'GET', design())).statusCode).toBe(404)
    expect((await call('otherSite', 'GET', design(await codeOf(A.bundle1)))).statusCode).toBe(404)
    expect((await call('otherCustomerFloor', 'GET', design())).statusCode).toBe(404)
    expect((await call('worker', 'GET', design('B-NOT-THERE'))).statusCode).toBe(404)
    expect((await call('manager', 'GET', design())).statusCode).toBe(403)
  })

  it('need to know: a restricted order refuses a worker not given the basket (403, in words); the team leader reads its sheet', async () => {
    const [order] = await admin<{ id: string }>(`SELECT l."orderId"::text AS id FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE b.id = $1`, [A.bundle1])
    expect(order, 'WO-0001\'s cell names its order line (seed/production.ts)').toBeDefined()
    await replica('UPDATE "SalesOrder" SET "floorRestricted" = true, "floorRestrictedAt" = now() WHERE id = $1', [order!.id])
    try {
      const refused = await call('worker', 'GET', design())
      expect(refused.statusCode).toBe(403)
      expect(refused.body).toContain('need to know')
      expect(refused.body).not.toContain('"measurements"')
      expect((await ok('lead', 'GET', design())).bundleId).toBe(A.bundle1)
    } finally {
      await replica('UPDATE "SalesOrder" SET "floorRestricted" = false, "floorRestrictedAt" = NULL WHERE id = $1', [order!.id])
    }
  })

  it('measurements: the APPROVED spec of the work order\'s revision for the basket\'s size, in the spec\'s order, in cm (MM ÷ 10); a draft none', async () => {
    const wo = await facts()
    expect(wo.revisionId, 'WO-0001 names its style version (seed/production.ts)').toBeTruthy()
    expect((await ok('worker', 'GET', design())).measurements).toEqual([])
    const [chest, sleeve, spec] = [newId(), newId(), newId()]
    const [chestCode, sleeveCode] = [`DSG_${run}_CHEST`.toUpperCase(), `DSG_${run}_SLEEVE`.toUpperCase()]
    const point = (id: string, code: string, name: string, uom: 'CM' | 'MM', words: string | null) =>
      replica(`INSERT INTO "PointOfMeasure" (id, "tenantId", code, name, "nameI18n", kind, "bodyZone", uom) VALUES ($1, $2, $3, $4, $5::jsonb, 'GARMENT', 'UPPER', $6)`, [id, A.tenant, code, name, words, uom])
    const value = (pointId: string, size: string, seq: number, nominal: string) =>
      replica(`INSERT INTO "MeasurementSpecValue" (id, "tenantId", "revisionId", "specId", "pointOfMeasureId", size, seq, nominal, "toleranceMinus", "tolerancePlus") VALUES ($1, $2, $3, $4, $5, $6, $7, $8::numeric, 1, 1)`, [newId(), A.tenant, wo.revisionId, spec, pointId, size, seq, nominal])
    try {
      await point(chest, chestCode, 'Chest width (made up)', 'CM', JSON.stringify({ it: 'Larghezza petto (inventata)' }))
      await point(sleeve, sleeveCode, 'Sleeve (made up)', 'MM', null)
      await replica(`INSERT INTO "MeasurementSpec" (id, "tenantId", "styleId", "revisionId", "baseSize", status, "approvedAt", "approvedById") VALUES ($1, $2, $3, $4, $5, 'APPROVED', now(), $6)`, [spec, A.tenant, wo.styleId, wo.revisionId, wo.size, newId()])
      await value(sleeve, wo.size, 2, '640')
      await value(chest, wo.size, 1, '52.50')
      await value(chest, `${wo.size}-OTHER`, 1, '99')
      expect((await ok('worker', 'GET', design())).measurements).toEqual([
        { code: chestCode, name: 'Chest width (made up)', nameI18n: { it: 'Larghezza petto (inventata)' }, cm: '52.5' },
        { code: sleeveCode, name: 'Sleeve (made up)', nameI18n: {}, cm: '64' },
      ])
      // Made to measure: the size is only the one its pattern starts from, so its table is not sent (it would be cut from), and the basket, its
      // row and the sheet say so. The measurements are on a paper: whether one was printed is all that reaches the floor, never the file. They are in no
      // record, so nobody is told that they open here once the basket is started.
      const said = async () => ({ sheet: await ok('worker', 'GET', design()), basket: (await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)).basket })
      expect((await said()).basket.toMeasure).toBeNull()
      const [cell] = await admin<{ workOrderId: string; lineId: string; orderId: string; companyId: string; partyId: string }>(`SELECT b."workOrderId", l.id AS "lineId", l."orderId", o."companyId", o."partyId" FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" JOIN "SalesOrder" o ON o.id = l."orderId" WHERE b.id = $1`, [A.bundle1])
      const [paper, print] = [newId(), newId()]
      await replica(`UPDATE "WorkOrder" SET kind = 'MADE_TO_MEASURE' WHERE id = $1`, [cell!.workOrderId])
      try {
        const before = await said()
        expect([before.sheet.measurements, before.sheet.toMeasure, before.basket.toMeasure]).toEqual([[], { paper: false }, { paper: false, measures: null, nameLeftOut: false }])
        await replica(`INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, category, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "availableAt", "createdAt", "updatedAt") VALUES ($1, $2, $3, 'SalesOrderLine', $4, 'DOCUMENT', 'MEASUREMENTS', 'Made-up body sheet.pdf', 'application/pdf', 4000, $5, $6, $7, 'AVAILABLE', '{OFFICE}'::"FileAudience"[], now(), now() - interval '1 hour', now())`, [paper, A.tenant, cell!.companyId, cell!.lineId, createHash('sha256').update(paper).digest('hex'), store, `t/${A.tenant}/c/${cell!.companyId}/2026/${paper}`])
        // The sheet is there and nothing is printed yet: no paper.
        expect((await said()).basket.toMeasure).toMatchObject({ paper: false })
        await replica(`INSERT INTO "OrderPrint" (id, "tenantId", "companyId", "partyId", "salesOrderId", kind, pages, cards) VALUES ($1, $2, $3, $4, $5, 'FIRST', $6::jsonb, '[]'::jsonb)`, [print, A.tenant, cell!.companyId, cell!.partyId, cell!.orderId, JSON.stringify([{ salesOrderLineId: cell!.lineId, page: 1 }])])
        const printed = await said()
        expect([printed.sheet.toMeasure, printed.basket.toMeasure]).toEqual([{ paper: true }, { paper: true, measures: null, nameLeftOut: false }])
        expect(JSON.stringify(printed)).not.toMatch(new RegExp(`body sheet|${paper}`))
      } finally {
        await replica('DELETE FROM "OrderPrint" WHERE id = $1', [print])
        await replica('DELETE FROM "StoredFile" WHERE id = $1', [paper])
        await replica(`UPDATE "WorkOrder" SET kind = 'SIZE_GRID' WHERE id = $1`, [cell!.workOrderId])
      }
      await replica(`UPDATE "MeasurementSpec" SET status = 'DRAFT', "approvedAt" = NULL, "approvedById" = NULL WHERE id = $1`, [spec])
      expect((await ok('worker', 'GET', design())).measurements).toEqual([])
    } finally {
      await replica('DELETE FROM "MeasurementSpecValue" WHERE "specId" = $1', [spec])
      await replica('DELETE FROM "MeasurementSpec" WHERE id = $1', [spec])
      await replica('DELETE FROM "PointOfMeasure" WHERE id = ANY($1::uuid[])', [[chest, sleeve]])
    }
  })

  // Pin moved (owr-s5-21, the Owner's "1", to the new truth): an office-only file of the style no longer stays off the sheet for want of the
  // FLOOR mark; without its small preview it is still no picture, with the mark or without it (nothing made up).
  it('pictures: a file with no small preview yet is no picture (nothing made up) — without the FLOOR mark and with it', async () => {
    const wo = await facts()
    const [file, image] = [newId(), newId()]
    try {
      await replica(
        `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "availableAt", "createdAt", "updatedAt")
         VALUES ($1, $2, $3, 'Style', $4, 'PHOTO', 'front.png', 'image/png', 4000, repeat('f', 64), $5, $6, 'AVAILABLE', '{OFFICE}'::"FileAudience"[], now(), now(), now())`,
        [file, A.tenant, wo.companyId, wo.styleId, newId(), `t/${A.tenant}/c/${wo.companyId}/2026/${file}`],
      )
      await replica(`INSERT INTO "StyleImage" (id, "tenantId", "styleId", "fileId", kind, view, seq, "isMain") VALUES ($1, $2, $3, $4, 'SKETCH', 'FRONT', 0, false)`, [image, A.tenant, wo.styleId, file])
      expect(await ok('worker', 'GET', design())).toMatchObject({ front: null, back: null })
      await replica(`UPDATE "StoredFile" SET visibility = '{OFFICE,FLOOR}'::"FileAudience"[], "floorSiteId" = $2 WHERE id = $1`, [file, A.siteA1])
      expect(await ok('worker', 'GET', design())).toMatchObject({ front: null, back: null })
    } finally {
      await replica('DELETE FROM "StyleImage" WHERE id = $1', [image])
      await replica('DELETE FROM "StoredFile" WHERE id = $1', [file])
    }
  })

  // ---- owr-s5-21 — the Owner's "1" (LF2/OWNER-YES.md, addendum 2026-11-30 22:30) ----------------------------------------------------
  it('owr-s5-21: the style\'s own Front and Back WITHOUT the FLOOR mark show — of no company, of the work order\'s company — and nothing is stamped', async () => {
    const wo = await facts()
    try {
      const front = await stylePicture('FRONT')
      const back = await stylePicture('BACK')
      const read = await ok('worker', 'GET', design())
      expect(read.front).toEqual({ fileId: front, src: expect.any(String), expiresAt: expect.any(String) })
      expect(read.back).toEqual({ fileId: back, src: expect.any(String), expiresAt: expect.any(String) })
      expect(JSON.stringify(read)).not.toContain('Made-up front.png')
      // The work order's own company's picture of the cell's colourway comes first (designImageOf): shown too.
      const own = await stylePicture('FRONT', { companyId: wo.companyId }, { colourwayId: wo.colourwayId })
      expect((await ok('worker', 'GET', design())).front).toMatchObject({ fileId: own, src: expect.any(String) })
      // No stamp: the files stay OFFICE only, with no floor site (the office's share step is untouched).
      const rows = await admin<{ visibility: string[]; floorSiteId: string | null }>(`SELECT visibility::text[] AS visibility, "floorSiteId"::text AS "floorSiteId" FROM "StoredFile" WHERE id = ANY($1::uuid[])`, [[front, back, own]])
      expect(rows).toEqual([0, 1, 2].map(() => ({ visibility: ['OFFICE'], floorSiteId: null })))
    } finally {
      await dropPictures()
    }
  })

  it('owr-s5-21: never a priced file, another company\'s, a superseded version, a file being checked, another colourway\'s — even ranked first', async () => {
    const wo = await facts()
    const [other] = await admin<{ id: string }>(`SELECT id::text AS id FROM "Colourway" WHERE "styleId" = $1 AND id <> $2 ORDER BY code LIMIT 1`, [wo.styleId, wo.colourwayId])
    expect(other, 'WO-0001\'s style has two colourways (seed/production.ts BLK, RED)').toBeDefined()
    // Each "never" picture is the cell's colourway's main one (it would rank first); another colourway's is the main one too.
    const cases: readonly (readonly [string, Parameters<typeof stylePicture>[1], Parameters<typeof stylePicture>[2]])[] = [
      ['a priced file', { priced: true }, { colourwayId: wo.colourwayId, isMain: true }],
      ['another company\'s file', { companyId: A.companyB }, { colourwayId: wo.colourwayId, isMain: true }],
      ['a superseded version', { superseded: true }, { colourwayId: wo.colourwayId, isMain: true }],
      ['a file being checked', { status: 'QUARANTINED' }, { colourwayId: wo.colourwayId, isMain: true }],
      ['another colourway\'s picture', {}, { colourwayId: other!.id, isMain: true }],
    ]
    for (const [what, file, image] of cases) {
      try {
        const never = await stylePicture('FRONT', file, image)
        expect((await ok('worker', 'GET', design())).front, what).toBeNull()
        const shown = await stylePicture('FRONT')
        const read = await ok('worker', 'GET', design())
        expect(read.front?.fileId, what).toBe(shown)
        expect(JSON.stringify(read), what).not.toContain(never)
      } finally {
        await dropPictures()
      }
    }
  })

  it('owr-s5-21: only for a worker who may open the basket — another site\'s floor and a floor limited to another customer 404, a need-to-know worker 403; none reads the picture', async () => {
    const [order] = await admin<{ id: string }>(`SELECT l."orderId"::text AS id FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE b.id = $1`, [A.bundle1])
    expect(order, 'WO-0001\'s cell names its order line (seed/production.ts)').toBeDefined()
    try {
      const front = await stylePicture('FRONT')
      expect((await ok('worker', 'GET', design())).front.fileId).toBe(front)
      for (const session of ['otherSite', 'otherCustomerFloor']) {
        const refused = await call(session, 'GET', design())
        expect(refused.statusCode, session).toBe(404)
        expect(refused.body, session).not.toContain(front)
      }
      await replica('UPDATE "SalesOrder" SET "floorRestricted" = true, "floorRestrictedAt" = now() WHERE id = $1', [order!.id])
      const refused = await call('worker', 'GET', design())
      expect(refused.statusCode).toBe(403)
      expect(refused.body).not.toContain(front)
      expect((await ok('lead', 'GET', design())).front.fileId).toBe(front)
    } finally {
      await replica('UPDATE "SalesOrder" SET "floorRestricted" = false, "floorRestrictedAt" = NULL WHERE id = $1', [order!.id])
      await dropPictures()
    }
  })

  it('the ORDER\'s picture keeps the FLOOR mark — without it a basket shows its product\'s front (./pictures.ts: line, order, product), with it the order\'s', async () => {
    const wo = await facts()
    const [order] = await admin<{ id: string; pictureFileId: string | null; pictureSetAt: Date | null; pictureSetById: string | null }>(
      `SELECT o.id::text AS id, o."pictureFileId"::text AS "pictureFileId", o."pictureSetAt", o."pictureSetById"::text AS "pictureSetById"
         FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" JOIN "SalesOrder" o ON o.id = l."orderId" WHERE b.id = $1`,
      [A.bundle1],
    )
    expect(order, 'WO-0001\'s cell names its order line (seed/production.ts)').toBeDefined()
    try {
      const file = await stylePicture('FRONT', { companyId: wo.companyId })
      await replica('UPDATE "SalesOrder" SET "pictureFileId" = $2, "pictureSetAt" = now(), "pictureSetById" = $3 WHERE id = $1', [order!.id, file, idOf('actor')])
      expect((await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)).picture).toMatchObject({ fileId: file, of: 'PRODUCT' })
      expect((await ok('worker', 'GET', design())).front.fileId).toBe(file)
      // With the FLOOR mark of the basket's site (as the office's "Print and start the work" stamps it) the basket read shows it.
      await replica(`UPDATE "StoredFile" SET visibility = '{OFFICE,FLOOR}'::"FileAudience"[], "floorSiteId" = $2 WHERE id = $1`, [file, A.siteA1])
      expect((await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)).picture).toMatchObject({ fileId: file, of: 'ORDER', src: expect.any(String) })
    } finally {
      await replica('UPDATE "SalesOrder" SET "pictureFileId" = $2, "pictureSetAt" = $3, "pictureSetById" = $4 WHERE id = $1', [order!.id, order!.pictureFileId, order!.pictureSetAt, order!.pictureSetById])
      await dropPictures()
    }
  })
})

/**
 * owr-s4-32 (21A, LF2/OWNER-YES.md addendum 2026-12-02 10:32) — the side set in the product's Gallery › Picture details (the picture
 * PATCH, `view`) is what the design sheet reads, end to end, inside the floor's own walls (owr-s5-21 above): a picture marked FRONT of the
 * cell's colour version shows; a second FRONT of that colour version takes the mark and the sheet follows; cleared, none; a PRICED file
 * is refused at the mark and the sheet shows none; another company's file may be marked on a style for every company, yet the floor of
 * this work order's company never reads it.
 */
describe('owr-s4-32 — the gallery’s Front / Back mark is the design sheet’s', () => {
  const design = `/production/baskets/${encodeURIComponent(A.bundle1)}/design`
  const facts = async () =>
    (
      await admin<{ styleId: string; colourwayId: string; companyId: string }>(
        `SELECT w."styleId"::text AS "styleId", c."colourwayId"::text AS "colourwayId", w."companyId"::text AS "companyId" FROM "Bundle" b JOIN "WorkOrder" w ON w.id = b."workOrderId" JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" WHERE b.id = $1`,
        [A.bundle1],
      )
    )[0]!
  let redis: TestRedis | null = null
  let localRoot = ''
  let store = ''
  const made = { files: [] as string[], images: [] as string[] }
  beforeAll(async () => {
    if ((await admin(`SELECT 1 FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2'`, [A.tenant])).length === 0) {
      await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), A.tenant])
    }
    await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider = 'R2'`, [A.tenant])
    store = (await admin<{ id: string }>(`SELECT id::text AS id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, [A.tenant]))[0]!.id
    redis = testRedis()
    localRoot = mkdtempSync(join(tmpdir(), 'factory-basket-side-test-'))
    const secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
    const gateway = createGateway({ environment: 'test', redis: redis.connect(), prefix: redis.prefix, secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } })
    useFiles(createFilesRuntime({ gateway, local: localFileStore({ root: localRoot, environment: 'test' }) }))
  }, 60_000)
  afterAll(async () => {
    await replica('DELETE FROM "StyleImage" WHERE id = ANY($1::uuid[])', [made.images.splice(0)])
    await replica('DELETE FROM "StoredFile" WHERE id = ANY($1::uuid[])', [made.files.splice(0)])
    useFiles(undefined)
    await redis?.cleanup()
    if (localRoot) rmSync(localRoot, { recursive: true, force: true })
  }, 60_000)

  /** An UNMARKED picture of the work order's style (a PNG with its small preview, AVAILABLE, OFFICE only) of the cell's colour version. */
  async function unmarked(file: { readonly companyId?: string | null; readonly priced?: boolean } = {}): Promise<{ fileId: string; imageId: string }> {
    const wo = await facts()
    const [fileId, imageId] = [newId(), newId()]
    const companyId = file.companyId ?? null
    const owner = companyId ? `c/${companyId}` : 'tenant'
    made.files.push(fileId)
    await replica(
      `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, priced, "thumbnailKey", "exifStrippedAt", "availableAt", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, 'Style', $4, 'PHOTO', $5, 'image/png', 4000, $6, $7, $8, 'AVAILABLE', '{OFFICE}'::"FileAudience"[], $9, $10, now(), now(), now(), now())`,
      [fileId, A.tenant, companyId, wo.styleId, `Made-up side ${fileId.slice(0, 8)}.png`, createHash('sha256').update(fileId).digest('hex'), store, `t/${A.tenant}/${owner}/2026/${newId()}`, file.priced ?? false, `t/${A.tenant}/${owner}/2026/${newId()}`],
    )
    made.images.push(imageId)
    await replica(`INSERT INTO "StyleImage" (id, "tenantId", "styleId", "colourwayId", "fileId", kind, seq, "isMain") VALUES ($1, $2, $3, $4, $5, 'SKETCH', 50, false)`, [imageId, A.tenant, wo.styleId, wo.colourwayId, fileId])
    return { fileId, imageId }
  }
  /** The picture's side through Gallery › Picture details (the PATCH at the picture's current version), as the office person. */
  async function mark(imageId: string, view: 'FRONT' | 'BACK' | null, status = 200): Promise<Json> {
    const wo = await facts()
    const [row] = await admin<{ version: number }>('SELECT version FROM "StyleImage" WHERE id = $1', [imageId])
    return ok('productMaker', 'PATCH', `/product/styles/${wo.styleId}/pictures/${imageId}`, { version: row!.version, view }, status)
  }

  it('marked in the gallery, it is the sheet’s front; a second Front of the colour version takes the mark; cleared, none', async () => {
    expect((await ok('worker', 'GET', design)).front).toBeNull()
    const first = await unmarked()
    expect((await ok('worker', 'GET', design)).front, 'unmarked: none').toBeNull()
    await mark(first.imageId, 'FRONT')
    expect((await ok('worker', 'GET', design)).front).toEqual({ fileId: first.fileId, src: expect.any(String), expiresAt: expect.any(String) })
    const second = await unmarked()
    await mark(second.imageId, 'FRONT')
    expect((await ok('worker', 'GET', design)).front.fileId).toBe(second.fileId)
    expect((await admin<{ view: string | null }>('SELECT view::text AS view FROM "StyleImage" WHERE id = $1', [first.imageId]))[0]!.view).toBeNull()
    await mark(first.imageId, 'BACK')
    expect(await ok('worker', 'GET', design)).toMatchObject({ front: { fileId: second.fileId }, back: { fileId: first.fileId } })
    await mark(second.imageId, null)
    await mark(first.imageId, null)
    expect(await ok('worker', 'GET', design)).toMatchObject({ front: null, back: null })
    // Nothing is stamped: the files stay OFFICE only.
    const rows = await admin<{ visibility: string[]; floorSiteId: string | null }>(`SELECT visibility::text[] AS visibility, "floorSiteId"::text AS "floorSiteId" FROM "StoredFile" WHERE id = ANY($1::uuid[])`, [[first.fileId, second.fileId]])
    expect(rows).toEqual([0, 1].map(() => ({ visibility: ['OFFICE'], floorSiteId: null })))
  })

  it('a priced file is refused at the mark and never read; another company’s file, marked, never reaches this work order’s floor', async () => {
    const priced = await unmarked({ priced: true })
    const refused = await mark(priced.imageId, 'FRONT', 400)
    expect(refused.error.issues).toMatchObject([{ path: 'body/view', message: expect.stringContaining('carries prices: it is never the front or the back') }])
    const read = await ok('worker', 'GET', design)
    expect(read.front).toBeNull()
    expect(JSON.stringify(read)).not.toContain(priced.fileId)
    const other = await unmarked({ companyId: A.companyB })
    await mark(other.imageId, 'FRONT')
    const after = await ok('worker', 'GET', design)
    expect(after.front).toBeNull()
    expect(JSON.stringify(after)).not.toContain(other.fileId)
    await mark(other.imageId, null)
  })
})

/**
 * owr-s5-24 step 9 (a) (look W-93; the lead's pick A; the Owner, 2026-11-30: "After Work again, the step may start again … Moved by mistake
 * stays blocked") — the read's `can.start` says what the START will do: the read judges the step the basket is at on factory-domain
 * standingForStart, the START command's own rule (terminal/timing.ts), over the same reads. Each case takes a made-up basket of WO-0001's
 * first cell (2 garments): reported at cut and sew by the worker a day ago (older than the move back that follows), waiting at QC.
 */
describe('owr-s5-24 step 9 (a) — `can.start` says what the START will do (W-93)', () => {
  const cut = idOf('production:WO-0001:operation:10')
  let cid = 0
  const clientId = () => `s524-${run}-${String(++cid).padStart(4, '0')}`
  let baskets = 0
  const scan = (code: string, workOrderOperationId: string) => {
    const clientScanId = clientId()
    return app.inject({ method: 'POST', url: '/production/scans', headers: { 'x-test-session': 'worker', 'idempotency-key': clientScanId }, payload: { code, good: 2, clientScanId, workOrderOperationId } })
  }
  const start = (bundleId: string, workOrderOperationId: string) =>
    app.inject({ method: 'POST', url: '/production/terminal/start', headers: { 'x-test-session': 'worker' }, payload: { clientScanId: clientId(), bundleId, workOrderOperationId } })
  const refusalOf = (body: Json): string => String(body.error?.issues?.[0]?.path ?? '')

  /** A made-up basket of WO-0001's first cell; `reported`: reported at cut and sew a day ago (it waits at QC). */
  async function basket(reported: boolean): Promise<{ readonly id: string; readonly code: string }> {
    const cell = (await admin<{ cell: string }>('SELECT "workOrderSizeId"::text AS cell FROM "Bundle" WHERE id = $1', [A.bundle1]))[0]!.cell
    const id = newId()
    const code = `S524-BN-${++baskets}-${run}`.toUpperCase()
    await admin(`INSERT INTO "Bundle" (id, "tenantId", "siteId", "workOrderId", "workOrderSizeId", code, quantity, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, 2, now(), now())`, [id, A.tenant, A.siteA1, A.wo1, cell, code])
    if (reported) {
      for (const step of [cut, A.sew]) {
        const sent = await scan(code, step)
        expect(sent.statusCode, sent.body).toBe(201)
      }
      await replica(`UPDATE "OperationScan" SET "serverTime" = now() - interval '1 day' WHERE "bundleId" = $1 AND kind = 'REPORT'`, [id])
    }
    return { id, code }
  }
  async function back(bundleId: string, reason: 'REDO' | 'MISTAKE' | 'OTHER'): Promise<void> {
    const sent = await ok('lead', 'POST', '/production/baskets/move', { bundleIds: [bundleId], toOperationId: cut, kind: 'BACK', reason, ...(reason === 'OTHER' ? { note: 'Made-up: the wrong rack' } : {}), clientEventId: clientId() }, 201)
    expect(sent).toMatchObject({ moved: 1 })
  }

  beforeAll(async () => {
    // The phone stands in no department here (earlier cases picked one): its pick never decides these cases.
    await replica('UPDATE "FloorSession" SET "departmentId" = NULL, "stationId" = NULL, "placeToldAt" = NULL WHERE id = $1', [A.phoneSession])
    // A1 names workers: the team leader who moves the baskets back acknowledged the information notice too (the seeds: the operator only).
    await admin(
      'INSERT INTO "WorkerNoticeAck" (id, "tenantId", "siteId", "workerId", "noticeId", "noticeVersion", locale, "noticeSha256", channel, "deviceId", "deviceTime", "serverTime") SELECT gen_random_uuid(), a."tenantId", a."siteId", $1, a."noticeId", a."noticeVersion", a.locale, a."noticeSha256", a.channel, a."deviceId", a."deviceTime", a."serverTime" FROM "WorkerNoticeAck" a WHERE a."workerId" = $2 AND NOT EXISTS (SELECT 1 FROM "WorkerNoticeAck" b WHERE b."workerId" = $1)',
      [A.lead, A.operator],
    )
  })

  it('a fresh basket waiting at its first step: can.start true, and the START is accepted', async () => {
    const fresh = await basket(false)
    const read = await ok('worker', 'GET', `/production/baskets/${fresh.id}`)
    expect(read).toMatchObject({ place: { operationId: cut, how: 'SCANS' }, work: { state: 'WAITING' }, restricted: null, hold: null })
    expect(read.can.start).toBe(true)
    const started = await start(fresh.id, cut)
    expect(started.statusCode, started.body).toBe(201)
    // Done closes the worker's stretch (the next cases start other baskets: never OTHER_RUNNING)
    const done = await scan(fresh.code, cut)
    expect(done.statusCode, done.body).toBe(201)
  })

  it('"Moved by mistake" back to a step already reported: can.start FALSE — and the START is indeed refused (ALREADY_REPORTED)', async () => {
    const mistake = await basket(true)
    await back(mistake.id, 'MISTAKE')
    const read = await ok('worker', 'GET', `/production/baskets/${mistake.id}`)
    expect(read).toMatchObject({ place: { operationId: cut, how: 'MOVE' }, work: { state: 'WAITING' } })
    expect(read.can.start).toBe(false)
    // the way on stays: a move forward (the Steps window) and Done (the second Done)
    expect(read.can).toMatchObject({ moveForward: true, done: true })
    const refused = await start(mistake.id, cut)
    expect(refused.statusCode, refused.body).toBe(409)
    expect(refusalOf(refused.json())).toBe('refusal/ALREADY_REPORTED')
    // the team leader reads the same (the START refuses everyone)
    expect((await ok('lead', 'GET', `/production/baskets/${mistake.id}`)).can.start).toBe(false)
  })

  it('"Other" back to a step already reported: can.start false, as the START', async () => {
    const other = await basket(true)
    await back(other.id, 'OTHER')
    expect((await ok('worker', 'GET', `/production/baskets/${other.id}`)).can.start).toBe(false)
    expect(refusalOf((await start(other.id, cut)).json())).toBe('refusal/ALREADY_REPORTED')
  })

  it('"Work again" back to it (the Owner\'s case, 11-30): can.start TRUE, and the START is accepted', async () => {
    const again = await basket(true)
    await back(again.id, 'REDO')
    const read = await ok('worker', 'GET', `/production/baskets/${again.id}`)
    expect(read).toMatchObject({ place: { operationId: cut, how: 'MOVE' }, work: { state: 'WAITING' } })
    expect(read.can.start).toBe(true)
    const started = await start(again.id, cut)
    expect(started.statusCode, started.body).toBe(201)
    // working now: no second Start
    expect((await ok('worker', 'GET', `/production/baskets/${again.id}`)).can.start).toBe(false)
  })
})

// ---- owr-f1-wall2 (the floor file walls): a floor device completes only a file shared with ITS floor ------------------------------
describe('the measures of a garment made to one person\'s measures: only for who has the basket in their hands, in Pattern or Cutting', () => {
  const cut = idOf('production:WO-0001:operation:10')
  const OPENED = 'production.baskets.measuresOpened'
  const basket = { id: newId(), code: `MSR-BN-${run}`.toUpperCase() }
  const record = newId()
  const NUMBERS = /101\.5|64\.5|Testoni|TESTONI|one shoulder/
  let cell = ''
  let partyId = ''
  let events = 0
  const eventId = () => `msr-${run}-${String(++events).padStart(4, '0')}`
  const send = (session: string) => app.inject({ method: 'POST', url: `/production/baskets/${basket.id}/measures`, headers: { 'x-test-session': session, 'idempotency-key': eventId() } })
  const asked = async (session: string) => {
    const answer = await send(session)
    expect(answer.body).not.toMatch(/"measures"|kg/)
    expect(answer.body).not.toMatch(NUMBERS)
    return [answer.statusCode, (answer.json().error?.issues ?? [])[0]?.path ?? null]
  }
  const page = async (session = 'worker') => (await ok(session, 'GET', `/production/baskets/${basket.id}`)).basket as Json
  const said = async () => (await page()).toMeasure.measures
  const opened = () => admin<Json>('SELECT * FROM "AuditLog" WHERE "tenantId" = $1 AND action = $2', [A.tenant, OPENED])
  const standIn = (number: number) => replica('UPDATE "FloorSession" SET "departmentId" = (SELECT id FROM "Department" WHERE "tenantId" = $2 AND number = $3), "stationId" = NULL WHERE id = $1', [A.phoneSession, A.tenant, number])
  /** The same with one fact changed, and the fact as it was again. */
  const while_ = async (change: string, back: string, check: () => Promise<void>) => {
    await replica(change)
    try {
      await check()
    } finally {
      await replica(back)
    }
  }
  const operationOfCut = async () => (await admin<{ id: string }>('SELECT coalesce(o."operationId", r."operationId")::text AS id FROM "WorkOrderOperation" o LEFT JOIN "RoutingOperation" r ON r."revisionId" = o."styleRevisionId" AND r.seq = o."routingSeq" WHERE o.id = $1', [cut]))[0]!.id
  /** The step asks a skill that nobody has, and does not ask it again. */
  const askingSkill = (operationId: string): readonly [string, string] => {
    const skill = newId()
    return [`INSERT INTO "Skill" (id, "tenantId", code, name, kind, "operationId", "updatedAt") VALUES ('${skill}', '${A.tenant}', 'MSR-${skill}', 'Made-up cutting', 'OPERATION', '${operationId}', now())`, `DELETE FROM "Skill" WHERE id = '${skill}'`]
  }
  const timing = async (action: 'start' | 'pause') => {
    const answer = await app.inject({ method: 'POST', url: `/production/terminal/${action}`, headers: { 'x-test-session': 'worker' }, payload: { clientScanId: eventId(), bundleId: basket.id, workOrderOperationId: cut } })
    expect(answer.statusCode, answer.body).toBe(201)
  }

  beforeAll(async () => {
    cell = (await admin<{ cell: string }>('SELECT "workOrderSizeId"::text AS cell FROM "Bundle" WHERE id = $1', [A.bundle1]))[0]!.cell
    await admin(`INSERT INTO "Bundle" (id, "tenantId", "siteId", "workOrderId", "workOrderSizeId", code, quantity, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, 1, now(), now())`, [basket.id, A.tenant, A.siteA1, A.wo1, cell, basket.code])
    const values = { sleeve: { value: '64.5', unit: 'cm' }, chest: { value: '101.5', unit: 'cm' }, height: { value: '181', unit: 'cm' }, weight: { value: '82', unit: 'kg' }, shoe: { value: '43', unit: 'EU' } }
    const [line] = await admin<{ partyId: string; companyId: string; orderId: string; lineId: string }>('SELECT o."partyId"::text AS "partyId", o."companyId"::text AS "companyId", o.id::text AS "orderId", l.id::text AS "lineId" FROM "WorkOrderSize" c JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" JOIN "SalesOrder" o ON o.id = l."orderId" WHERE c.id = $1', [cell])
    partyId = line!.partyId
    await replica(
      `INSERT INTO "MeasurementProfile" (id, "tenantId", "partyId", "riderName", "garmentType", revision, measurements, "fitNotes", "internalNote", "takenAt", "takenBy", "privacyNoticeRef", "privacyNoticeAt", "createdById")
       VALUES ($1, $2, $3, 'Orlando Testoni', 'JACKET', 77, $4::jsonb, 'Made-up: one shoulder is lower', 'Made-up: for the office only', now(), 'Made-up Fitter', 'made-up-notice', now(), $5)`,
      [record, A.tenant, partyId, JSON.stringify(values), idOf('actor')],
    )
    await replica('UPDATE "WorkOrderSize" SET "measurementProfileId" = $2 WHERE id = $1', [cell, record])
    // Columns of the customer: one says who it is for, one what to do, and one is chosen from a list that has the same word in it.
    for (const [index, [name, words, choices]] of ([['Who', 'For TESTONI, race of May', []], ['Zips', 'Red ones, please', []], ['Leather', 'Blue Testoni', ['Blue Testoni', 'Black']]] as const).entries()) {
      const column = newId()
      await admin(`INSERT INTO "PartyLineColumn" (id, "tenantId", "partyId", name, kind, choices, seq) VALUES ($1, $2, $3, $4, $5::"OrderLineColumnKind", $6, $7)`, [column, A.tenant, partyId, `${name} ${run}`, choices.length > 0 ? 'CHOICE' : 'TEXT', choices, 940 + index])
      await admin(`INSERT INTO "OrderLineColumnUse" (id, "tenantId", "companyId", "partyId", "salesOrderId", "columnId", seq) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [newId(), A.tenant, line!.companyId, partyId, line!.orderId, column, 940 + index])
      await admin(`INSERT INTO "OrderLineOwnValue" (id, "tenantId", "partyId", "columnId", "salesOrderLineId", "valueText") VALUES ($1, $2, $3, $4, $5, $6)`, [newId(), A.tenant, partyId, column, line!.lineId, words])
    }
    await standIn(2)
    // What the cases before left running is over: one person works on one basket.
    await replica(`UPDATE "OperationScan" SET "serverTime" = "serverTime" - interval '60 days', "deviceTime" = "deviceTime" - interval '60 days' WHERE "workerId" = $1 AND kind IN ('START', 'RESUME', 'PAUSE')`, [A.operator])
  })
  afterAll(async () => {
    await replica('UPDATE "WorkOrderSize" SET "measurementProfileId" = NULL WHERE id = $1', [cell])
    await replica('DELETE FROM "MeasurementProfile" WHERE id = $1', [record])
    await replica(`UPDATE "OrderLineColumnUse" SET seq = seq + 1000 WHERE seq IN (940, 941, 942)`)
    await replica('UPDATE "FloorSession" SET "departmentId" = NULL, "stationId" = NULL WHERE id = $1', [A.phoneSession])
  })

  it('lying there is not in their hands: the page says to start it first, and nothing opens or is written down', async () => {
    expect(await said()).toBe('START_FIRST')
    expect(await asked('worker')).toEqual([409, 'refusal/NOT_STARTED'])
    // Nobody is told to start a basket whose measures would not open for them then.
    await while_(...askingSkill(await operationOfCut()), async () => expect([await asked('worker'), await said()]).toEqual([[409, 'refusal/NO_SKILL'], null]))
    expect(await opened()).toEqual([])
  })

  it('started by this person: the points of the garment and the height, nothing else; one line in the log for each answer, without a number', async () => {
    await timing('start')
    expect(await said()).toBe('OPEN')
    const answer = await send('worker')
    expect(answer.statusCode, answer.body).toBe(200)
    expect(answer.json()).toEqual({
      bundleId: basket.id,
      code: basket.code,
      confirmed: false,
      measures: [{ code: 'chest', name: 'Chest', value: '101.5', unit: 'cm' }, { code: 'sleeve', name: 'Sleeve', value: '64.5', unit: 'cm' }, { code: 'height', name: null, value: '181', unit: 'cm' }],
    })
    await while_(`UPDATE "MeasurementProfile" SET "reviewStatus" = 'CONFIRMED' WHERE id = '${record}'`, `UPDATE "MeasurementProfile" SET "reviewStatus" = 'WAITING' WHERE id = '${record}'`, async () => {
      expect((await send('worker')).json().confirmed).toBe(true)
    })
    const lines = await opened()
    expect(lines).toEqual([expect.objectContaining({ recordType: 'MeasurementProfile', recordId: record }), expect.objectContaining({ recordId: record })])
    expect(JSON.stringify(lines)).toContain(basket.id)
    const kept = await admin<Json>('SELECT * FROM "IdempotencyReceipt" WHERE "tenantId" = $1', [A.tenant])
    expect(kept.length).toBeGreaterThan(0)
    for (const text of [JSON.stringify(lines), JSON.stringify(kept)]) expect(text).not.toMatch(NUMBERS)
  })

  it('no page of the floor says whose they are: not the name in the customer\'s words, nor the code of a private person; the office reads both', async () => {
    const texts = (of: Json) => (of.ownColumns as Json[]).map((fact) => fact.value)
    expect(texts(await page())).toContain('Red ones, please')
    // The wish stays; only the name goes, and the page says that it did.
    expect((await page()).ownColumns).toContainEqual(expect.objectContaining({ value: 'For …, race of May', nameLeftOut: true }))
    expect((await page()).toMeasure.nameLeftOut).toBe(true)
    expect(texts(await page()).join()).not.toMatch(/TESTONI/)
    // What was chosen from a list is nobody's name.
    expect(texts(await page())).toContain('Blue Testoni')
    expect(texts(await page('manager')).join()).toContain('TESTONI')
    for (const url of [`/production/baskets/${basket.id}`, `/production/baskets/${basket.id}/design`, '/production/baskets/home']) expect((await call('worker', 'GET', url)).body.replaceAll('Blue Testoni', '')).not.toMatch(NUMBERS)
    const code = (await page()).customerCode
    expect(code).not.toBe('')
    const [party] = await admin<{ kind: string }>('SELECT kind::text AS kind FROM "Party" WHERE id = $1', [partyId])
    await while_(`UPDATE "Party" SET kind = 'PERSON' WHERE id = '${partyId}'`, `UPDATE "Party" SET kind = '${party!.kind}' WHERE id = '${partyId}'`, async () => {
      expect([(await page()).customerCode, (await page('manager')).customerCode]).toEqual(['', code])
      const home = await ok('worker', 'GET', '/production/baskets/home')
      expect([...home.here, ...home.given, ...home.comingNext].filter((row: Json) => row.bundleId === basket.id).map((row: Json) => row.customerCode)).toContain('')
    })
  })

  it('an alteration that a fitting asked for: its sheet goes with the garment to every step, so no step says whose it is, though its cell names no measures', async () => {
    const [repair, fitting] = [newId(), newId()]
    const texts = async () => ((await page()).ownColumns as Json[]).map((fact) => fact.value).join()
    await while_(`UPDATE "WorkOrderSize" SET "measurementProfileId" = NULL WHERE id = '${cell}'`, `UPDATE "WorkOrderSize" SET "measurementProfileId" = '${record}' WHERE id = '${cell}'`, async () => {
      // A garment of a size: its page reads what the customer typed.
      expect(await texts()).toContain('For TESTONI')
      await replica(
        `INSERT INTO "RepairOrder" (id, "tenantId", "companyId", "siteId", number, "partyId", kind, problem, "workOrderId", "updatedAt")
         SELECT $1, $2, w."companyId", w."siteId", $3, $4, 'ALTERATION', 'Made-up', w.id, now() FROM "WorkOrder" w WHERE w.id = $5`,
        [repair, A.tenant, `MSR-REP-${run}`, partyId, A.wo1],
      )
      await replica(
        `INSERT INTO "FittingResult" (id, "tenantId", "companyId", "partyId", "measurementProfileId", "fittedAt", verdict, "alterationRepairId", "updatedAt")
         SELECT $1, $2, w."companyId", $3, $4, now(), 'ALTER', $5, now() FROM "WorkOrder" w WHERE w.id = $6`,
        [fitting, A.tenant, partyId, record, repair, A.wo1],
      )
      try {
        expect(await texts()).not.toMatch(/TESTONI/)
        expect((await page()).ownColumns).toContainEqual(expect.objectContaining({ value: 'For …, race of May', nameLeftOut: true }))
        // The worker's own list, one tap before the basket: no code of a private person either. The team leader, who gives the work, reads it.
        const [party] = await admin<{ kind: string }>('SELECT kind::text AS kind FROM "Party" WHERE id = $1', [partyId])
        await while_(`UPDATE "Party" SET kind = 'PERSON' WHERE id = '${partyId}'`, `UPDATE "Party" SET kind = '${party!.kind}' WHERE id = '${partyId}'`, async () => {
          const rows = async (session: string) => { const home = await ok(session, 'GET', '/production/baskets/home'); return [...home.here, ...home.given, ...home.comingNext].filter((entry: Json) => entry.bundleId === basket.id).map((entry: Json) => entry.customerCode as string) }
          expect(new Set(await rows('worker'))).toEqual(new Set(['']))
          expect(await rows('lead')).not.toContain('')
        })
      } finally {
        await replica('DELETE FROM "FittingResult" WHERE id = $1', [fitting])
        await replica('DELETE FROM "RepairOrder" WHERE id = $1', [repair])
      }
    })
  })

  it('not for anybody else, while this person has it: the team leader, another department, another site, another customer, the office', async () => {
    const before = (await opened()).length
    expect((await asked('lead'))[0]).toBe(409)
    expect(await asked('otherSite')).toEqual([404, null])
    expect(await asked('otherCustomerFloor')).toEqual([404, null])
    expect((await asked('manager'))[0]).toBe(403)
    // Pattern (1) and Cutting are two departments: the measures open where the basket is.
    for (const number of [4, 1]) {
      await standIn(number)
      expect([await asked('worker'), await said()]).toEqual([[409, 'refusal/OTHER_DEPARTMENT'], null])
    }
    await standIn(2)
    expect((await opened()).length).toBe(before)
  })

  it('only work that may be worked on: an order on hold or cancelled and a voided basket are closed', async () => {
    for (const status of ['ON_HOLD', 'CANCELLED']) {
      await while_(`UPDATE "WorkOrder" SET status = '${status}' WHERE id = '${A.wo1}'`, `UPDATE "WorkOrder" SET status = 'IN_PROGRESS' WHERE id = '${A.wo1}'`, async () => expect((await asked('worker'))[0]).toBeGreaterThanOrEqual(404))
    }
    await while_(`UPDATE "Bundle" SET status = 'VOID' WHERE id = '${basket.id}'`, `UPDATE "Bundle" SET status = 'ACTIVE' WHERE id = '${basket.id}'`, async () => expect((await asked('worker'))[0]).toBeGreaterThanOrEqual(404))
    expect((await send('worker')).statusCode).toBe(200)
  })

  it('a step that asks a skill: a person without it reads the paper, also at a site where a missing skill only warns', async () => {
    await while_(...askingSkill(await operationOfCut()), async () => expect([await asked('worker'), await said()]).toEqual([[409, 'refusal/NO_SKILL'], null]))
    expect(await said()).toBe('OPEN')
  })

  it('a restricted order: only who was given the basket by name; a sheet that came as a file stays on paper', async () => {
    const [order] = await admin<{ id: string }>('SELECT l."orderId"::text AS id FROM "WorkOrderSize" c JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE c.id = $1', [cell])
    await while_(`UPDATE "SalesOrder" SET "floorRestricted" = true, "floorRestrictedAt" = now() WHERE id = '${order!.id}'`, `UPDATE "SalesOrder" SET "floorRestricted" = false, "floorRestrictedAt" = NULL WHERE id = '${order!.id}'`, async () => expect((await asked('worker'))[0]).toBe(403))
    await while_(`UPDATE "WorkOrderSize" SET "measurementProfileId" = NULL WHERE id = '${cell}'`, `UPDATE "WorkOrderSize" SET "measurementProfileId" = '${record}' WHERE id = '${cell}'`, async () => {
      expect(await asked('worker')).toEqual([409, 'refusal/NOT_TO_MEASURE'])
      await while_(`UPDATE "WorkOrder" SET kind = 'MADE_TO_MEASURE' WHERE id = '${A.wo1}'`, `UPDATE "WorkOrder" SET kind = 'SIZE_GRID' WHERE id = '${A.wo1}'`, async () => expect([await asked('worker'), await said()]).toEqual([[409, 'refusal/ON_PAPER'], null]))
    })
  })

  it('paused: open for the rest of that day, and closed on the next one', async () => {
    await timing('pause')
    expect(await said()).toBe('OPEN')
    const older = (days: number) => `UPDATE "OperationScan" SET "serverTime" = "serverTime" - interval '${days} days', "deviceTime" = "deviceTime" - interval '${days} days' WHERE "bundleId" = '${basket.id}'`
    await while_(older(2), older(-2), async () => expect([await asked('worker'), await said()]).toEqual([[409, 'refusal/NOT_STARTED'], 'START_FIRST']))
  })

  it('reported: the basket went on to be sewn, and its measures are closed again', async () => {
    const id = eventId()
    const done = await app.inject({ method: 'POST', url: '/production/scans', headers: { 'x-test-session': 'worker', 'idempotency-key': id }, payload: { code: basket.code, good: 1, clientScanId: id, workOrderOperationId: cut } })
    expect(done.statusCode, done.body).toBe(201)
    expect([await asked('worker'), await said()]).toEqual([[409, 'refusal/OTHER_WORK'], null])
    // Where no number opens the customer's words are read as they were typed: a name can belong on the garment.
    const sewing = await page()
    expect(sewing.ownColumns).toContainEqual(expect.objectContaining({ value: 'For TESTONI, race of May' }))
    expect(JSON.stringify(sewing)).not.toContain('nameLeftOut":true')
  })
})

/**
 * Before: POST /production/floor-notes/work-orders/:workOrderId/files/:fileId/complete and POST /production/baskets/:bundleId/checklist/
 * :stepCode/photo/:fileId/complete looked the file up by id, the work order and PHOTO only, through the site's SYSTEM uploader, and
 * answered its OFFICE view — a floor device that sent the id of an office-only photo of the work order got its name, checksum, size and
 * sharing (a priced one too), a pending office upload was confirmed by the floor, and the step photo route went on to its tick. Now
 * such a file is the same "File not found." as an unknown id, nothing changes and nothing is written; the floor's own upload (born
 * OFFICE + FLOOR at the work order's site) completes as before and answers the floor's view (platform/files/floor-view.ts).
 */
describe('owr-f1-wall2 — the work order\'s floor uploads complete only a file shared with the floor', () => {
  beforeAll(async () => {
    // The harness's own file store again: the design sheet block above ends with useFiles(undefined), which leaves every later upload
    // of this file on no store (an announce answered 500).
    useFiles(h.files)
    // The quality step's photo step (as the photo block above sets it): PHOTO_FRONT on the QC operation.
    await replica(
      `UPDATE "RoutingOperation" r SET instructions = $2 FROM "WorkOrderOperation" o WHERE o.id = $1 AND r."revisionId" = o."styleRevisionId" AND r.seq = o."routingSeq"`,
      [A.qc, 'Check the jacket.\n[ ] SEAMS Check the seams\n[p] PHOTO_FRONT Photo of the front'],
    )
  })

  /** An OFFICE-ONLY photo of WO-0001 (no FLOOR, no floor site), priced, with a name and checksum of its own. */
  async function officeOnlyPhoto(status: 'AVAILABLE' | 'PENDING_UPLOAD'): Promise<{ id: string; name: string; sha: string }> {
    const id = newId()
    const name = `Made-up office price sheet ${run} ${status}.jpg`
    const sha = createHash('sha256').update(`office-only ${id}`).digest('hex')
    const store = (await admin<{ id: string }>(`SELECT id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, [A.tenant]))[0]!.id
    await admin(
      `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "floorSiteId", "availableAt", priced)
       VALUES ($1, $2, $3, 'WorkOrder', $4, 'PHOTO', $5, 'image/jpeg', 100, $6, $7, $8, $9::"FileStatus", '{OFFICE}'::"FileAudience"[], NULL, CASE WHEN $9 = 'AVAILABLE' THEN now() END, true)`,
      [id, A.tenant, A.companyA, A.wo1, name, sha, store, `t/${A.tenant}/c/${A.companyA}/2026/${newId()}`, status],
    )
    return { id, name, sha }
  }
  const rowOf = async (fileId: string) => (await admin<{ status: string; version: number; visibility: string[] }>('SELECT status::text AS status, version, visibility::text[] AS visibility FROM "StoredFile" WHERE id = $1', [fileId]))[0]!
  const ticksOf = async () => (await admin<{ n: number }>('SELECT count(*)::int AS n FROM "OperationChecklistResult" WHERE "bundleId" = $1', [A.bundle2]))[0]!.n
  let events = 0
  const eventId = () => `wall2-${run}-${String(++events).padStart(4, '0')}`
  const ROUTES = {
    'floor note': (fileId: string) => call('worker', 'POST', `/production/floor-notes/work-orders/${A.wo1}/files/${fileId}/complete`),
    'quality step photo': (fileId: string) => call('worker', 'POST', `/production/baskets/${A.bundle2}/checklist/PHOTO_FRONT/photo/${fileId}/complete`, { workOrderOperationId: A.qc, clientEventId: eventId() }),
  } as const

  it('the allowed side: the floor note\'s own photo, announced, sent and completed (200), OFFICE + FLOOR; its answer is the floor\'s view', async () => {
    const bytes = madeUpJpeg(`made-up floor note photo ${run} ${newId()}`)
    const announced = await ok('worker', 'POST', `/production/floor-notes/work-orders/${A.wo1}/files`, { originalName: 'basket.jpg', contentType: 'image/jpeg', sizeBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }, 201)
    expect(announced.file).toMatchObject({ status: 'PENDING_UPLOAD', visibility: ['OFFICE', 'FLOOR'], floorSiteId: A.siteA1 })
    const sent = await app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: bytes })
    expect(sent.statusCode, sent.body).toBeLessThan(300)
    const done = await ok('worker', 'POST', `/production/floor-notes/work-orders/${A.wo1}/files/${announced.file.id}/complete`)
    expect(done.file).toMatchObject({ id: announced.file.id, status: 'AVAILABLE', visibility: ['OFFICE', 'FLOOR'] })
    for (const column of NOT_FOR_THE_FLOOR) expect(done.file, column).not.toHaveProperty(column)
  })

  for (const [route, complete] of Object.entries(ROUTES)) {
    it(`${route}: an OFFICE-ONLY (priced) photo of the same work order, AVAILABLE → 404 "File not found." as an unknown id; unnamed, unchanged, no tick`, async () => {
      const office = await officeOnlyPhoto('AVAILABLE')
      const before = await rowOf(office.id)
      const ticks = await ticksOf()
      const refused = await complete(office.id)
      expect(refused.statusCode, refused.body).toBe(404)
      expect(refused.json().error.message).toBe('File not found.')
      for (const secret of [office.name, office.sha, 'price sheet']) expect(refused.body).not.toContain(secret)
      const unknown = await complete(newId())
      expect(unknown.statusCode).toBe(404)
      expect(unknown.json().error.message).toBe(refused.json().error.message)
      expect(await rowOf(office.id)).toEqual(before)
      expect(await ticksOf()).toBe(ticks)
      expect((await admin<{ n: number }>('SELECT count(*)::int AS n FROM "OperationChecklistResult" WHERE "fileId" = $1', [office.id]))[0]!.n).toBe(0)
    })

    it(`${route}: a PENDING office-only upload of the same work order → the same 404; still pending, no tick`, async () => {
      const pending = await officeOnlyPhoto('PENDING_UPLOAD')
      const ticks = await ticksOf()
      const refused = await complete(pending.id)
      expect(refused.statusCode, refused.body).toBe(404)
      expect(refused.json().error.message).toBe('File not found.')
      for (const secret of [pending.name, pending.sha]) expect(refused.body).not.toContain(secret)
      expect(await rowOf(pending.id)).toEqual({ status: 'PENDING_UPLOAD', version: 1, visibility: ['OFFICE'] })
      expect(await ticksOf()).toBe(ticks)
    })
  }
})
// ---- end owr-f1-wall2

// ---- owr-a-f8s (F8 row 30, F18 W6 + W16; S5's OK of 12-05): the board card's hand, next, since and qualityDone ---------------------
/**
 * The office order page's Production tab reads S5's board (GET /production/baskets/board) with four more facts of the same pair: `hand`
 * (its step was set by hand in the office, who · when — P core.js:582 sets it for an office move only, fsteps.js:105 a floor move clears
 * it), `next` (the next department of ITS OWN route), `since` (when it came to the step it is at) and `qualityDone` (its route's quality
 * step passed). S5's rules: `hand.by` only in the OFFICE reader's answer (the floor's board carries no `hand` and never an office
 * person's name) and never a worker's name; the PERFORMANCE worker gate is untouched (`hand` never reads a worker).
 */
describe('owr-a-f8s — the board card: who set its step by hand, its next department, since when, its quality step', () => {
  const cut = idOf('production:WO-0001:operation:10')
  const pack = idOf('production:WO-0001:operation:40')
  const moverId = idOf('actor:f8s-mover')
  const MOVER = 'Made-up Office Mover'
  let cid = 0
  const clientId = () => `f8s-${run}-${String(++cid).padStart(4, '0')}`
  let made = 0
  const cardsOf = (board: Json): Json[] => [...board.columns.flatMap((column: Json) => column.baskets), ...board.readyToShip, ...board.elsewhere]
  const boardOf = (session: 'mover' | 'lead'): Promise<Json> => ok(session, 'GET', session === 'lead' ? '/production/baskets/board?scope=floor' : '/production/baskets/board')
  /** The basket's card on the office board (mover) or on the team leader's whole-floor board (lead). */
  async function cardOf(session: 'mover' | 'lead', bundleId: string): Promise<Json> {
    const card = cardsOf(await boardOf(session)).find((one) => one.bundleId === bundleId)
    expect(card, `${session} ${bundleId}`).toBeTruthy()
    return card!
  }
  /** A made-up basket of WO-0001's first cell, waiting at its first step (cut), nothing reported, never moved. */
  async function basket(): Promise<{ readonly id: string; readonly code: string }> {
    const cell = (await admin<{ cell: string }>('SELECT "workOrderSizeId"::text AS cell FROM "Bundle" WHERE id = $1', [A.bundle1]))[0]!.cell
    const id = newId()
    const code = `F8S-BN-${++made}-${run}`.toUpperCase()
    await admin(`INSERT INTO "Bundle" (id, "tenantId", "siteId", "workOrderId", "workOrderSizeId", code, quantity, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, 2, now(), now())`, [id, A.tenant, A.siteA1, A.wo1, cell, code])
    return { id, code }
  }
  async function move(session: 'mover' | 'lead', bundleId: string, toOperationId: string): Promise<Json> {
    const sent = await ok(session, 'POST', '/production/baskets/move', { bundleIds: [bundleId], toOperationId, kind: 'FORWARD', clientEventId: clientId() }, 201)
    expect(sent).toMatchObject({ moved: 1 })
    return sent
  }
  /** The basket's newest move (not an UNDO row) as stored: when, and who made it. */
  const newestMove = async (bundleId: string) =>
    (await admin<{ serverTime: Date; userId: string | null; deviceId: string | null; workerId: string | null }>(`SELECT "serverTime", "userId", "deviceId", "workerId" FROM "BasketMove" WHERE "bundleId" = $1 AND kind <> 'UNDO' ORDER BY "serverTime" DESC, id DESC LIMIT 1`, [bundleId]))[0]!
  const ms = (iso: string | null): number | null => (iso === null ? null : new Date(iso).getTime())
  /** Each step's department on WO-0001's route, as the basket read names it. */
  let departmentOf: Map<string, string | null>

  beforeAll(async () => {
    await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status, "updatedAt") VALUES ($1, $2, $3, $4, 'ACTIVE', now())`, [moverId, A.tenant, `f8s-mover-${run}@example.test`, MOVER])
    // The phone stands in no department (earlier cases picked one); the team leader who moves on the floor acknowledged the information
    // notice too (A1 names workers; the seeds: the operator only) — as owr-s5-24's cases above.
    await replica('UPDATE "FloorSession" SET "departmentId" = NULL, "stationId" = NULL, "placeToldAt" = NULL WHERE id = $1', [A.phoneSession])
    await admin(
      'INSERT INTO "WorkerNoticeAck" (id, "tenantId", "siteId", "workerId", "noticeId", "noticeVersion", locale, "noticeSha256", channel, "deviceId", "deviceTime", "serverTime") SELECT gen_random_uuid(), a."tenantId", a."siteId", $1, a."noticeId", a."noticeVersion", a.locale, a."noticeSha256", a.channel, a."deviceId", a."deviceTime", a."serverTime" FROM "WorkerNoticeAck" a WHERE a."workerId" = $2 AND NOT EXISTS (SELECT 1 FROM "WorkerNoticeAck" b WHERE b."workerId" = $1)',
      [A.lead, A.operator],
    )
    const read = await ok('mover', 'GET', `/production/baskets/${A.bundle1}`)
    departmentOf = new Map((read.route.steps as Json[]).map((step) => [step.operationId, step.department?.id ?? null]))
  })

  it('row 30: an office move → `hand` { by: the office person, at: the move } and `since` the same; the floor board has none; a floor move clears it', async () => {
    const b = await basket()
    expect(await cardOf('mover', b.id)).toMatchObject({ hand: null, since: null })
    await move('mover', b.id, A.qc)
    const office = await newestMove(b.id)
    expect(office).toMatchObject({ userId: moverId, deviceId: null, workerId: null })
    const card = await cardOf('mover', b.id)
    expect(card.hand).toEqual({ by: MOVER, at: expect.any(String) })
    expect(ms(card.hand.at)).toBe(office.serverTime.getTime())
    expect(ms(card.since)).toBe(office.serverTime.getTime())
    // S5's rule 1: the floor's board carries no `hand` — and the office person's name nowhere in it.
    expect((await cardOf('lead', b.id)).hand).toBeNull()
    expect(JSON.stringify(await boardOf('lead'))).not.toContain(MOVER)
    // A floor move (the team leader's: a named worker at A1, on the leader's tablet): no hand, and never the worker's name in its place.
    await move('lead', b.id, pack)
    const floor = await newestMove(b.id)
    expect(floor.deviceId).not.toBeNull()
    const after = await cardOf('mover', b.id)
    expect(after.hand).toBeNull()
    expect(ms(after.since)).toBe(floor.serverTime.getTime())
  })

  it('row 30: the Undo of the office move takes its hand away (an UNDO and the move it undoes count for nothing): no hand, no since', async () => {
    const b = await basket()
    const sent = await move('mover', b.id, A.sew)
    expect((await cardOf('mover', b.id)).hand).toMatchObject({ by: MOVER })
    await ok('mover', 'POST', `/production/baskets/moves/${sent.groupId}/undo`, { clientEventId: clientId() }, 201)
    expect(await cardOf('mover', b.id)).toMatchObject({ hand: null, since: null, step: { operationId: cut } })
  })

  // The lead 12-05 (honest UI; DIFFERS FROM P, whose done() keeps `b.hand`): a floor Done newer than the office move walks the basket on —
  // its step is then the scan's, so `hand` is null; `since` is that scan's time.
  it('row 30: an office move, then a floor Done that walks the basket on → no hand (its step is the scan\'s); since = that scan', async () => {
    const b = await basket()
    await move('mover', b.id, A.sew)
    expect(await cardOf('mover', b.id)).toMatchObject({ hand: { by: MOVER }, step: { operationId: A.sew } })
    const clientScanId = clientId()
    const done = await app.inject({ method: 'POST', url: '/production/scans', headers: { 'x-test-session': 'worker', 'idempotency-key': clientScanId }, payload: { code: b.code, good: 2, clientScanId, workOrderOperationId: A.sew } })
    expect(done.statusCode, done.body).toBe(201)
    const report = (await admin<{ serverTime: Date }>(`SELECT "serverTime" FROM "OperationScan" WHERE "bundleId" = $1 AND kind = 'REPORT' ORDER BY "serverTime" DESC LIMIT 1`, [b.id]))[0]!
    expect(report.serverTime.getTime()).toBeGreaterThan((await newestMove(b.id)).serverTime.getTime())
    const card = await cardOf('mover', b.id)
    expect(card).toMatchObject({ hand: null, step: { operationId: A.qc } })
    expect(ms(card.since)).toBe(report.serverTime.getTime())
  })

  it('S5\'s rules 1 + 2: `hand.by` is never a worker\'s name on the office board; the floor board carries no hand on any card', async () => {
    const b = await basket()
    await move('mover', b.id, A.sew)
    const workers = new Set((await admin<{ name: string }>('SELECT "displayName" AS name FROM "Worker" WHERE "tenantId" = $1', [A.tenant])).map((row) => row.name))
    const hands = cardsOf(await boardOf('mover')).flatMap((card) => (card.hand ? [card.hand] : []))
    expect(hands.map((hand) => hand.by)).toContain(MOVER)
    for (const hand of hands) expect(workers.has(hand.by), hand.by).toBe(false)
    const floor = cardsOf(await boardOf('lead'))
    expect(floor.map((card) => card.bundleId)).toContain(b.id)
    expect(floor.every((card) => card.hand === null)).toBe(true)
  })

  it('W6: `next` is the next department of ITS OWN route — a route that skips Stitching names Quality after Cutting; at its last step: none', async () => {
    expect(departmentOf.get(A.sew)).toBeTruthy()
    expect(departmentOf.get(A.qc)).toBeTruthy()
    expect(departmentOf.get(A.sew)).not.toBe(departmentOf.get(A.qc))
    const plain = await basket()
    const skips = await basket()
    expect(await ok('mover', 'POST', '/production/baskets/route', { bundleIds: [skips.id], edits: [{ kind: 'SKIP', operationId: A.sew }], reason: 'NOT_NEEDED' })).toMatchObject({ changed: 1 })
    const [p, s] = [await cardOf('mover', plain.id), await cardOf('mover', skips.id)]
    expect(p.step.department.id).toBe(departmentOf.get(cut))
    expect(s.step.department.id).toBe(departmentOf.get(cut))
    expect(p.next.id).toBe(departmentOf.get(A.sew))
    expect(s.next.id).toBe(departmentOf.get(A.qc))
    // The column's shape; the floor reads the same department (no name in it).
    expect(Object.keys(s.next).sort()).toEqual(['icon', 'id', 'name', 'nameI18n', 'number', 'shortName', 'tone'])
    expect((await cardOf('lead', skips.id)).next.id).toBe(departmentOf.get(A.qc))
    // At its last step no department follows (Ready to ship next).
    await move('mover', plain.id, pack)
    expect((await cardOf('mover', plain.id)).next).toBeNull()
  })

  it('W6: `since` — null before anything moved it; then the report that walked it on (a scan at Cutting)', async () => {
    const b = await basket()
    expect((await cardOf('mover', b.id)).since).toBeNull()
    const clientScanId = clientId()
    const sent = await app.inject({ method: 'POST', url: '/production/scans', headers: { 'x-test-session': 'worker', 'idempotency-key': clientScanId }, payload: { code: b.code, good: 2, clientScanId, workOrderOperationId: cut } })
    expect(sent.statusCode, sent.body).toBe(201)
    const report = (await admin<{ serverTime: Date }>(`SELECT "serverTime" FROM "OperationScan" WHERE "bundleId" = $1 AND kind = 'REPORT' ORDER BY "serverTime" DESC LIMIT 1`, [b.id]))[0]!
    const card = await cardOf('mover', b.id)
    expect(card).toMatchObject({ step: { operationId: A.sew }, hand: null })
    expect(ms(card.since)).toBe(report.serverTime.getTime())
  })

  it('W16: `qualityDone` — true only after a real report at its quality step; taken past it by hand: false and skipped, by whom for the office; null when its own route has none', async () => {
    const before = await basket()
    const past = await basket()
    const none = await basket()
    await move('mover', past.id, pack)
    expect(await ok('mover', 'POST', '/production/baskets/route', { bundleIds: [none.id], edits: [{ kind: 'SKIP', operationId: A.qc }], reason: 'NOT_NEEDED' })).toMatchObject({ changed: 1, warnings: ['NO_QUALITY_LEFT'] })
    for (const session of ['mover', 'lead'] as const) {
      expect((await cardOf(session, before.id)).qualityDone, session).toBe(false)
      expect((await cardOf(session, past.id)), session).toMatchObject({ qualityDone: false, qualitySkipped: { by: session === 'mover' ? MOVER : null } })
      expect((await cardOf(session, before.id)).qualitySkipped, session).toBeNull()
      expect((await cardOf(session, none.id)).qualityDone, session).toBeNull()
    }
  })
})
// ---- end owr-a-f8s
