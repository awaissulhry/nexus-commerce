import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAndon } from '../../../../../../packages/factory-db/seed/andon'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduct } from '../../../../../../packages/factory-db/seed/product'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { localFileStore } from '../../../adapters/local-files/local'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { SYSTEM_ACTOR_ID, testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { createFilesRuntime, processFiles, useFiles } from '../../../platform/files/service'
import { USE_ON_WORDS } from '../../../platform/files/use-on'
import { createGateway } from '../../../platform/gateway/gateway'
import { testRedis, type TestRedis } from '../../../platform/outbox/testing'
import { createSecretsService } from '../../../platform/secrets/envelope'
import { localKeyProvider } from '../../../platform/secrets/local'
import { KEEP_WORDS, SHARE_WORDS } from './from-the-floor'
import { madeUpJpeg } from '../../../testing/pictures'

/**
 * owr-s5-32 (lane owr-, S5; build/briefs/owr-s5-32.md; the lead d3 12-02 "RIGHTS = A"; design P/fplus.js:213-215 fphShare /
 * fphShareAll / fphKeep, each `maySell()`) — Sales may Share with the customer and Keep inside a FLOOR photo of an order it may manage
 * (orders.manage on THAT order), nothing wider. On the local stack with the app's real routes (a throwaway PostgreSQL 17 from the
 * migrations: the runtime logins, row-level security and every guard are real), the files on a local store behind the gateway (the copy
 * reads the source's bytes back and checks their SHA-256), the factory-db seeds up to the line's signals (plant A1, WO-0001 of customer
 * P1 made for SEED-SO-0002). Written, not run (Owner rule: checks at the end). Every name is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs modules/production/baskets/from-the-floor-rights`.
 *
 *   the role     the Sales role AS ITS TEMPLATE HAS IT (factory-domain auth/roles/templates.ts, unchanged): orders.manage, files.upload,
 *                workorders.view — and no files.manage
 *   step 1       Sales keeps a floor photo of the order inside (the act's right: orders.manage on THAT order)
 *   step 2       Sales shares one (POST …/from-the-floor/photos/:fileId/share, the named exception): the copy on the SalesOrder, OFFICE +
 *                PARTNER, the order's party, sourceFileId = the photo, not priced, the same company, its audit row, once (409), a resend
 *                answers the first; a photo kept inside is not shared (409); the owner and files.upload + files.manage keep both acts
 *   step 4       the read's `mayDecide`: true for them, false for a person without orders.manage on that order and without files.manage
 *   walls        each NEVER as its own case: (a) another order's floor photo, (b) an office file of the order, (c) the generic use-on
 *                with PARTNER (still 403 shareNeedsManage), (d) a priced file, (e) another company's file, (f) another party (the body
 *                names none; the copy's party is the order's); a floor device and a portal refused at the route; a person without
 *                orders.manage on that order and without files.manage: 403 for both acts
 *
 * owr-s5-37 step 4 (the lead d3 12-02, "B — follow the design", pick A): a step photo's copy is named by the step's DEPARTMENT in the
 * order's language (nameI18n[language], else its name) — "Photo from the factory - Cutting" / "Foto dalla fabbrica - Taglio", "… -
 * Quality check" / "… - Controllo qualità" — never the office's operation name ("Cut leather panels", "Final inspection").
 *
 * Rows only an upload, a note or the floor reaches are planted by the owner with every trigger off (as the files PG tests do); the
 * floor photos are stored as the floor's paths store them (no maker, not a copy, OFFICE + FLOOR at A1) WITH their bytes in the store.
 */

let h: Harness
let app: FastifyInstance
let redis: TestRedis | null = null
let localRoot = ''
let store = ''

const ns = 'from-the-floor-rights'
const idOf = (key: string) => seedUuid(ns, key)
const A = {
  tenant: idOf('tenant'),
  companyA: idOf('company:A'),
  companyB: idOf('company:B'),
  siteA1: idOf('site:A1'),
  p1: idOf('party:P1'),
  p2: idOf('party:P2'),
  lead: idOf('worker:A1:lead'),
  order: idOf('production:sales-order:SO-0002'),
  wo1: idOf('production:work-order:WO-0001'),
  bundle1: idOf('production:bundle:WO-0001:1'),
  bundle2: idOf('production:bundle:WO-0001:2'),
}
/** The people's ids, known to the test (a session's actor). */
const WHO = { sales: newId(), owner: newId(), filesOnly: newId() }

const office = (actorId: string, permissions: readonly Permission[], parties: Grant['parties'] = 'all'): SessionContext => ({
  audience: 'office',
  tenantId: A.tenant,
  actorId,
  grants: [{ permissions: [...permissions], companies: 'all', sites: 'all', parties }],
})
/** A system role's permissions AS ITS TEMPLATE HAS THEM (never changed here), its grains as `money.<grain>`. */
function templatePermissions(key: string): Permission[] {
  const role = templateOf(key)
  if (!role) throw new Error(`No role template "${key}".`)
  return [...role.permissions, ...role.grains.map((grain): Permission => `money.${grain}`)]
}

const SESSIONS: Record<string, SessionContext> = {
  // The Sales role as it is: orders.manage on every customer, files.upload, and NO files.manage.
  sales: office(WHO.sales, templatePermissions('sales')),
  // The owner as it is: today's right (files.upload + files.manage) — it keeps both acts.
  owner: office(WHO.owner, templatePermissions('owner')),
  // Today's right alone: files.upload + files.manage, no orders.manage.
  filesOnly: office(WHO.filesOnly, ['workorders.view', 'files.read', 'files.upload', 'files.manage']),
  // The brand wall: the Sales role limited to another customer (P2): P1's order is not reached.
  salesOnlyP2: office(newId(), templatePermissions('sales'), [idOf('party:P2')]),
  // Reads the card of P1's order (workorders.view on every customer) but manages only P2's orders, and has no files.manage.
  salesOtherCustomer: {
    audience: 'office',
    tenantId: A.tenant,
    actorId: newId(),
    grants: [
      { permissions: ['workorders.view', 'orders.view', 'threads.read', 'files.read', 'files.upload'], companies: 'all', sites: 'all', parties: 'all' },
      { permissions: ['orders.manage'], companies: 'all', sites: 'all', parties: [idOf('party:P2')] },
    ],
  },
  // A reader of the card: no orders.manage, no files.manage.
  viewer: office(newId(), ['workorders.view', 'orders.view', 'files.read', 'files.upload']),
  // A floor device and a portal person: Share and Keep inside are the office's alone (each holds every right it could).
  floor: { audience: 'floor', tenantId: A.tenant, actorId: A.lead, siteId: A.siteA1, deviceId: newId(), grants: [{ permissions: ['floor.work', 'floor.lead', 'production.scan', 'workorders.view', 'orders.manage', 'files.upload', 'files.manage'], companies: [A.companyA], sites: [A.siteA1], parties: 'all' }] },
  portal: { audience: 'partner', tenantId: A.tenant, actorId: newId(), partyId: A.p1, grants: [{ permissions: ['orders.view', 'workorders.view', 'orders.manage', 'files.read', 'files.upload', 'files.manage'], companies: 'all', sites: 'all', parties: [A.p1] }] },
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
/** The owner, with every trigger (and so every reference check) off for one statement: a row only an upload, a note or the floor reaches. */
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
const freshKey = () => `ftfr-${run}-${++keys}`
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': freshKey() }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
const readAs = (session: string) => ok(session, 'GET', `/production/baskets/from-the-floor?salesOrderId=${A.order}`)
const photoOf = (read: Json, fileId: string): Json | undefined => (read.photos as Json[]).find((photo) => photo.fileId === fileId)
const shareUrl = (fileId: string) => `/production/baskets/from-the-floor/photos/${fileId}/share`
const keepUrl = (fileId: string) => `/production/baskets/from-the-floor/photos/${fileId}/keep`
const refusalOf = (body: Json): string => String(body.error?.issues?.[0]?.path ?? '')
const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

/** The copies that name a file as their source (a share is one shared with the PARTNER). */
const copiesOf = (fileId: string) =>
  admin<{ id: string; recordType: string; recordId: string; kind: string; visibility: string[]; partyId: string | null; companyId: string | null; floorSiteId: string | null; priced: boolean; sha256: string; status: string; createdById: string | null }>(
    `SELECT id, "recordType", "recordId", kind::text AS kind, visibility::text[] AS visibility, "partyId", "companyId", "floorSiteId", priced, sha256, status::text AS status, "createdById" FROM "StoredFile" WHERE "sourceFileId" = $1 ORDER BY "createdAt"`,
    [fileId],
  )
const keptOf = async (fileId: string) => (await admin<{ keptInsideAt: Date | null; keptInsideById: string | null }>('SELECT "keptInsideAt", "keptInsideById" FROM "StoredFile" WHERE id = $1', [fileId]))[0]!

let minutes = 0
/** A moment a minute after the last one (the files' order is their creation's). */
const nextMoment = (): string => new Date(Date.UTC(2026, 11, 2, 8, ++minutes)).toISOString()

/**
 * A file planted by the owner, every NOT NULL column named, its BYTES in the tenant's store (the share's copy reads them back): by default
 * an AVAILABLE floor upload of WO-0001 for A1's floor, as the floor's paths store it — OFFICE + FLOOR at A1, no maker (the site's system
 * uploader is no office caller), not a copy, not priced. The file alone is not listed: a floor act names it (plantFloorPhoto).
 * `changes` override any column.
 */
async function plantFile(changes: Record<string, unknown> = {}): Promise<string> {
  const id = newId()
  const bytes = madeUpJpeg(`made-up floor photo ${run} ${id}`)
  const storageKey = `t/${A.tenant}/c/${A.companyA}/2026/${newId()}`
  const caller = callerFor(h.database, { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [], requestId: newId() })
  await processFiles().storage.put(caller, store, { key: storageKey, contentType: 'image/jpeg', body: bytes, sha256: sha(bytes) })
  const row: Record<string, unknown> = {
    id,
    tenantId: A.tenant,
    companyId: A.companyA,
    recordType: 'WorkOrder',
    recordId: A.wo1,
    kind: 'PHOTO',
    originalName: `made-up-floor-photo-${run}.jpg`,
    contentType: 'image/jpeg',
    sizeBytes: bytes.length,
    sha256: sha(bytes),
    storeAccountId: store,
    storageKey,
    status: 'AVAILABLE',
    availableAt: new Date().toISOString(),
    visibility: ['OFFICE', 'FLOOR'],
    floorSiteId: A.siteA1,
    priced: false,
    createdById: null,
    createdAt: nextMoment(),
    ...changes,
  }
  const columns = Object.keys(row).map((column) => `"${column}"`).join(', ')
  await replica(`INSERT INTO "StoredFile" (${columns}) SELECT ${columns} FROM jsonb_populate_record(NULL::"StoredFile", $1::jsonb)`, [JSON.stringify(row)])
  return id
}

/** WO-0001's thread (the one a seed or an earlier step made, else a new one). */
async function workOrderThread(): Promise<string> {
  const known = await admin<{ id: string }>('SELECT id FROM "Thread" WHERE "tenantId" = $1 AND "recordType" = $2 AND "recordId" = $3', [A.tenant, 'WorkOrder', A.wo1])
  if (known[0]) return known[0].id
  const id = newId()
  await replica(`INSERT INTO "Thread" (id, "tenantId", "companyId", "partyId", "recordType", "recordId", "replyToken") VALUES ($1, $2, $3, NULL, 'WorkOrder', $4, $5)`, [id, A.tenant, A.companyA, A.wo1, randomBytes(16).toString('hex')])
  return id
}

/**
 * A floor photo as the basket's Photo button makes it: the floor's upload (plantFile's default) and the floor note that names it — its
 * message on WO-0001's thread and its audit row production.postFloorNote (tile OTHER, the basket, no operation), as floornotes/notes.ts
 * writes them. `changes` override the file's columns.
 */
async function plantFloorPhoto(changes: Record<string, unknown> = {}): Promise<string> {
  const fileId = await plantFile(changes)
  const messageId = newId()
  await replica(
    `INSERT INTO "Message" (id, "tenantId", "threadId", "partyId", direction, audience, channel, "authorKind", "authorId", "bodyText", "attachmentFileIds", "forFloor", held, at)
     VALUES ($1, $2, $3, NULL, 'INTERNAL_NOTE'::"MessageDirection", 'OFFICE'::"MessageAudience", 'APP', 'SYSTEM'::"MessageAuthorKind", NULL, 'Made-up words.', $4::uuid[], true, false, now())`,
    [messageId, A.tenant, await workOrderThread(), [fileId]],
  )
  await replica(
    `INSERT INTO "AuditLog" (id, "tenantId", "companyId", "siteId", audience, "actorId", action, "recordType", "recordId", after, "requestId") VALUES ($1, $2, $3, $4, 'SYSTEM', $5, 'production.postFloorNote', 'WorkOrder', $6, $7::jsonb, $8)`,
    [newId(), A.tenant, A.companyA, A.siteA1, SYSTEM_ACTOR_ID, A.wo1, JSON.stringify({ messageId, bundleId: A.bundle1, operationId: null, tileCode: 'OTHER', files: 1 }), `ftfr-${run}`],
  )
  return fileId
}

/** A problem the floor sent on a basket of WO-0001 (a help call at A1; its type and station: the seed's, else made up). */
async function plantCall(bundleId: string): Promise<string> {
  const id = newId()
  const type = (await admin<{ id: string }>('SELECT id FROM "HelpCallType" WHERE "tenantId" = $1 AND "siteId" = $2 ORDER BY code LIMIT 1', [A.tenant, A.siteA1]))[0]?.id ?? newId()
  const station = (await admin<{ id: string }>('SELECT id FROM "Station" WHERE "tenantId" = $1 AND "siteId" = $2 ORDER BY id LIMIT 1', [A.tenant, A.siteA1]))[0]?.id ?? newId()
  await replica(
    `INSERT INTO "HelpCall" (id, "tenantId", "siteId", "typeId", "stationId", "workOrderId", "bundleId", status, "sentAt", version, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, $7, 'SENT', now(), 1, now(), now())`,
    [id, A.tenant, A.siteA1, type, station, A.wo1, bundleId],
  )
  return id
}

beforeAll(async () => {
  h = await startHarness('ftf_rights')
  await seedCore({ db: h.database, namespace: ns })
  await seedReasons({ db: h.database, namespace: ns })
  await seedProduct({ db: h.database, namespace: ns })
  await seedAndon({ db: h.database, namespace: ns })
  await seedNumbering({ db: h.database, namespace: ns })
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) =>
    applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }),
  )
  // The tenant's file store (an R2 account in FAKE mode: the local folder) at test rates, as baskets.pg's design-sheet block sets it.
  if ((await admin(`SELECT 1 FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2'`, [A.tenant])).length === 0) {
    await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), A.tenant])
  }
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider = 'R2'`, [A.tenant])
  store = (await admin<{ id: string }>(`SELECT id::text AS id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, [A.tenant]))[0]!.id
  redis = testRedis()
  localRoot = mkdtempSync(join(tmpdir(), 'factory-floor-rights-test-'))
  const secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
  const gateway = createGateway({ environment: 'test', redis: redis.connect(), prefix: redis.prefix, secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } })
  useFiles(createFilesRuntime({ gateway, local: localFileStore({ root: localRoot, environment: 'test' }) }))
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  useFiles(undefined)
  await app?.close()
  await redis?.cleanup()
  if (localRoot) rmSync(localRoot, { recursive: true, force: true })
  await h?.close()
}, 60_000)

describe('owr-s5-32 — the roles stay as they are (the lead d3 "RIGHTS = A": nothing wider)', () => {
  it('the Sales role (templates.ts) holds orders.manage, files.upload and workorders.view — and NOT files.manage; the owner holds both files rights', () => {
    const sales = templatePermissions('sales')
    for (const permission of ['orders.manage', 'files.upload', 'workorders.view']) expect(sales, permission).toContain(permission)
    expect(sales).not.toContain('files.manage')
    const owner = templatePermissions('owner')
    for (const permission of ['files.upload', 'files.manage', 'workorders.view']) expect(owner, permission).toContain(permission)
  })
})

describe('owr-s5-32 step 4 — the read\'s `mayDecide` (the commands\' own rule, for THIS order)', () => {
  it('true for Sales (orders.manage on the order), the owner and files.upload + files.manage; false for who has neither on THAT order', async () => {
    for (const who of ['sales', 'owner', 'filesOnly']) expect((await readAs(who)).mayDecide, who).toBe(true)
    for (const who of ['salesOtherCustomer', 'viewer']) expect((await readAs(who)).mayDecide, who).toBe(false)
  })

  it('the brand wall first: Sales limited to another customer reads nothing of the order (404), so no `mayDecide` at all', async () => {
    expect((await call('salesOnlyP2', 'GET', `/production/baskets/from-the-floor?salesOrderId=${A.order}`)).statusCode).toBe(404)
  })
})

describe('owr-s5-35 — the copy the customer receives is named by the design\'s words in the order\'s language, never the floor\'s upload name', () => {
  // The floor's real upload name: the basket's card code and the floor's time stamp (look11 saw "BN-NZ-0001J2-2-photo-20261130233245.jpg").
  const floorName = `BN-ZZ-0009Q1-3-photo-20261130233245.jpg`
  const parts = ['BN-', 'ZZ', '0009Q1', '-3-', 'photo-', '20261130233245']
  const copyName = async (copyFileId: string): Promise<string> => (await admin<{ originalName: string }>('SELECT "originalName" FROM "StoredFile" WHERE id = $1', [copyFileId]))[0]!.originalName
  const orderLanguage = async (): Promise<string> => (await admin<{ language: string }>('SELECT language FROM "SalesOrder" WHERE id = $1', [A.order]))[0]!.language
  const setLanguage = (language: string) => replica('UPDATE "SalesOrder" SET language = $2 WHERE id = $1', [A.order, language])

  /**
   * A floor note's picture that names an operation of WO-0001 (the Operation screen's note): its `what` is that step — owr-s5-37 step 2:
   * the operation's DEPARTMENT. `seq`: the operation's place (10 "Cut leather panels" → 2 Cutting, 30 "Final inspection" → 5 Quality
   * check); `operation` = the office's operation name, which the copy's name never carries.
   */
  async function plantStepPhoto(changes: Record<string, unknown>, seq = 10): Promise<{ fileId: string; operation: string }> {
    const operation = (await admin<{ id: string; name: string }>('SELECT id, name FROM "WorkOrderOperation" WHERE "workOrderId" = $1 AND seq = $2', [A.wo1, seq]))[0]!
    const fileId = await plantFile(changes)
    const messageId = newId()
    await replica(
      `INSERT INTO "Message" (id, "tenantId", "threadId", "partyId", direction, audience, channel, "authorKind", "authorId", "bodyText", "attachmentFileIds", "forFloor", held, at)
       VALUES ($1, $2, $3, NULL, 'INTERNAL_NOTE'::"MessageDirection", 'OFFICE'::"MessageAudience", 'APP', 'SYSTEM'::"MessageAuthorKind", NULL, 'Made-up words.', $4::uuid[], true, false, now())`,
      [messageId, A.tenant, await workOrderThread(), [fileId]],
    )
    await replica(
      `INSERT INTO "AuditLog" (id, "tenantId", "companyId", "siteId", audience, "actorId", action, "recordType", "recordId", after, "requestId") VALUES ($1, $2, $3, $4, 'SYSTEM', $5, 'production.postFloorNote', 'WorkOrder', $6, $7::jsonb, $8)`,
      [newId(), A.tenant, A.companyA, A.siteA1, SYSTEM_ACTOR_ID, A.wo1, JSON.stringify({ messageId, bundleId: A.bundle1, operationId: operation.id, tileCode: 'OTHER', files: 1 }), `ftfr-${run}`],
    )
    return { fileId, operation: operation.name }
  }

  it('a note naming no step: "Foto dalla fabbrica.jpg" on an Italian order, "Photo from the factory.jpg" on an English one — none of the floor name\'s parts', async () => {
    const was = await orderLanguage()
    try {
      for (const [language, expected] of [['it', 'Foto dalla fabbrica.jpg'], ['en', 'Photo from the factory.jpg']] as const) {
        await setLanguage(language)
        const photo = await plantFloorPhoto({ originalName: floorName })
        const answer = await ok('sales', 'POST', shareUrl(photo), { salesOrderId: A.order }, 201)
        const name = await copyName(answer.photo.copyFileId)
        expect(name, language).toBe(expected)
        for (const part of parts) expect(name, `${language}: ${part}`).not.toContain(part)
        // The source keeps its own name (the office's card reads it; only the customer's copy is named anew).
        expect((await admin<{ originalName: string }>('SELECT "originalName" FROM "StoredFile" WHERE id = $1', [photo]))[0]!.originalName).toBe(floorName)
      }
    } finally {
      await setLanguage(was)
    }
  })

  // owr-s5-37 steps 2 + 4 (pin moved to the new truth): the step is the operation's DEPARTMENT in the order's language ("Cutting" /
  // "Taglio"), never the office's operation name ("Cut leather panels") — before, the copy was "Photo from the factory - Cut leather
  // panels.png" (look12 S5-22 saw "Foto dalla fabbrica - Cut leather panels.jpg" on an Italian order).
  it('a step\'s photo: "Photo from the factory - <the step\'s department>" in the order\'s language, never the operation\'s name; the extension from the content type', async () => {
    const was = await orderLanguage()
    try {
      // Op 10 "Cut leather panels" → 2 Cutting (it "Taglio"); Op 30 "Final inspection" → 5 Quality check (it "Controllo qualità": the
      // department's long name, never the chip's short "Quality" / "Qualità").
      const cases = [
        { seq: 10, language: 'en', expected: 'Photo from the factory - Cutting.png' },
        { seq: 10, language: 'it', expected: 'Foto dalla fabbrica - Taglio.png' },
        { seq: 30, language: 'en', expected: 'Photo from the factory - Quality check.png' },
        { seq: 30, language: 'it', expected: 'Foto dalla fabbrica - Controllo qualità.png' },
      ] as const
      for (const { seq, language, expected } of cases) {
        await setLanguage(language)
        const { fileId, operation } = await plantStepPhoto({ originalName: floorName.replace('.jpg', '.png'), contentType: 'image/png' }, seq)
        const answer = await ok('sales', 'POST', shareUrl(fileId), { salesOrderId: A.order }, 201)
        const name = await copyName(answer.photo.copyFileId)
        expect(name, `${seq} ${language}`).toBe(expected)
        expect(name, `${seq} ${language}`).not.toContain(operation)
        for (const part of parts) expect(name, `${seq} ${language}: ${part}`).not.toContain(part)
      }
    } finally {
      await setLanguage(was)
    }
  })
})

describe('owr-s5-33 — a share is ONE row on the order\'s Changes: "Floor photo shared" (S2\'s map, P fplus.js:213 fphShare)', () => {
  it('the office log names the copy\'s own row FLOOR_PHOTO_SHARED (send) — one row per share, no from / to, never the source\'s ids', async () => {
    const sharedRows = async (): Promise<Json[]> => ((await ok('sales', 'GET', `/sales/orders/${A.order}/log?limit=100`)).rows as Json[]).filter((row) => row.action === 'FLOOR_PHOTO_SHARED')
    const before = (await sharedRows()).length
    const photo = await plantFloorPhoto()
    const answer = await ok('sales', 'POST', shareUrl(photo), { salesOrderId: A.order }, 201)
    const after = await sharedRows()
    expect(after).toHaveLength(before + 1)
    const copy = (await admin<{ originalName: string }>('SELECT "originalName" FROM "StoredFile" WHERE id = $1', [answer.photo.copyFileId]))[0]!
    const row = after.find((one) => (one.subject as Json)?.label === copy.originalName)
    expect(row).toMatchObject({ icon: 'send', from: null, to: null, reason: null })
    // No raw `after` reaches a log value: the floor photo's id, its work order and the order's id stay out of the row.
    for (const secret of [photo, A.wo1]) expect(JSON.stringify(row), secret).not.toContain(secret)
    // ONE row: no second row on the SalesOrder itself.
    expect(await admin('SELECT id FROM "AuditLog" WHERE "recordType" = $1 AND "recordId" = $2 AND action = $3', ['SalesOrder', A.order, 'production.shareFloorPhoto'])).toEqual([])
  })
})

describe('owr-s5-32 steps 1–2 — Sales shares and keeps a floor photo of an order it may manage', () => {
  it('step 2: Sales shares it — the copy on the SalesOrder, OFFICE + PARTNER, the order\'s party, sourceFileId the photo, not priced, the same company; one audit row', async () => {
    const photo = await plantFloorPhoto()
    expect(photoOf(await readAs('sales'), photo)).toMatchObject({ shared: false, kept: false })
    const answer = await ok('sales', 'POST', shareUrl(photo), { salesOrderId: A.order }, 201)
    expect(answer).toMatchObject({ photo: { fileId: photo, shared: true, copyFileId: expect.any(String) }, replayed: false })
    const source = (await admin<{ sha256: string }>('SELECT sha256 FROM "StoredFile" WHERE id = $1', [photo]))[0]!
    const copies = await copiesOf(photo)
    expect(copies).toHaveLength(1)
    expect(copies[0]).toEqual({
      id: answer.photo.copyFileId,
      recordType: 'SalesOrder',
      recordId: A.order,
      kind: 'PHOTO',
      visibility: ['OFFICE', 'PARTNER'],
      partyId: A.p1,
      companyId: A.companyA,
      floorSiteId: null,
      priced: false,
      sha256: source.sha256,
      status: 'AVAILABLE',
      createdById: WHO.sales,
    })
    // The read: the photo is shared (the customer sees it), counted with the floor's shared photos.
    const read = await readAs('sales')
    expect(photoOf(read, photo)).toMatchObject({ shared: true, kept: false })
    expect(read.customerPhotos.fromFloor).toBeGreaterThanOrEqual(1)
    // ONE audit row, on the copy, under the command's name, naming its source as use-on's does.
    const rows = await admin<{ action: string; after: Json }>('SELECT action, after FROM "AuditLog" WHERE "recordType" = $1 AND "recordId" = $2', ['StoredFile', answer.photo.copyFileId])
    expect(rows).toHaveLength(1)
    expect(rows[0]!.action).toBe('production.shareFloorPhoto')
    expect(rows[0]!.after).toMatchObject({ floorPhotoShare: true, salesOrderId: A.order, sourceFileId: photo, sourceRecordType: 'WorkOrder', sourceRecordId: A.wo1, sourceVersionNo: 1 })
    // owr-s5-33 (S2's yes 2026-12-02): the copy's own row IS the share's row on the order's Changes (the copy is a file of the order):
    // no second row on the SalesOrder is written (it would show twice; see the owr-s5-33 case below).
    expect(await admin('SELECT id FROM "AuditLog" WHERE "recordType" = $1 AND "recordId" = $2 AND action = $3', ['SalesOrder', A.order, 'production.shareFloorPhoto'])).toEqual([])
  })

  it('step 2: once — a second share answers in words (409 SHARED); the same key again answers the first (replayed); still one copy', async () => {
    const photo = await plantFloorPhoto()
    const key = `ftfr-share-${run}`
    const send = () => app.inject({ method: 'POST', url: shareUrl(photo), headers: { 'x-test-session': 'sales', 'idempotency-key': key }, payload: { salesOrderId: A.order } })
    const first = await send()
    expect(first.statusCode, first.body).toBe(201)
    const resend = await send()
    expect(resend.statusCode, resend.body).toBe(200)
    expect(resend.json()).toMatchObject({ photo: { fileId: photo, shared: true, copyFileId: first.json().photo.copyFileId }, replayed: true })
    const again = await call('sales', 'POST', shareUrl(photo), { salesOrderId: A.order })
    expect(again.statusCode, again.body).toBe(409)
    expect(refusalOf(again.json())).toBe(`refusal/${SHARE_WORDS.shared.code}`)
    expect(await copiesOf(photo)).toHaveLength(1)
  })

  it('step 1: Sales keeps one inside (kept by the Sales person); a share of a kept photo answers in words (409 KEPT_INSIDE), nothing copied', async () => {
    const photo = await plantFloorPhoto()
    expect(await ok('sales', 'POST', keepUrl(photo), { salesOrderId: A.order })).toMatchObject({ photo: { fileId: photo, kept: true }, replayed: false })
    expect((await keptOf(photo)).keptInsideById).toBe(WHO.sales)
    expect(photoOf(await readAs('sales'), photo)).toMatchObject({ kept: true, shared: false })
    const refused = await call('sales', 'POST', shareUrl(photo), { salesOrderId: A.order })
    expect(refused.statusCode, refused.body).toBe(409)
    expect(refusalOf(refused.json())).toBe(`refusal/${SHARE_WORDS.kept.code}`)
    expect(await copiesOf(photo)).toEqual([])
  })

  it('step 1: Keep inside of a photo Sales shared answers in words (409 SHARED), and it stays not kept', async () => {
    const photo = await plantFloorPhoto()
    await ok('sales', 'POST', shareUrl(photo), { salesOrderId: A.order }, 201)
    const refused = await call('sales', 'POST', keepUrl(photo), { salesOrderId: A.order })
    expect(refused.statusCode, refused.body).toBe(409)
    expect(refusalOf(refused.json())).toBe(`refusal/${KEEP_WORDS.shared.code}`)
    expect((await keptOf(photo)).keptInsideAt).toBeNull()
  })

  it('Sales reaches a problem\'s photo too (the help call\'s branch of the card\'s scope): shared, the copy on the order', async () => {
    const photo = await plantFile({ recordType: 'HelpCall', recordId: await plantCall(A.bundle2) })
    await ok('sales', 'POST', shareUrl(photo), { salesOrderId: A.order }, 201)
    expect(await copiesOf(photo)).toEqual([expect.objectContaining({ recordType: 'SalesOrder', recordId: A.order, partyId: A.p1, visibility: ['OFFICE', 'PARTNER'] })])
  })

  it('the owner keeps both acts (today\'s right), and so does files.upload + files.manage without orders.manage', async () => {
    for (const [who, actorId] of [['owner', WHO.owner], ['filesOnly', WHO.filesOnly]] as const) {
      const shared = await plantFloorPhoto()
      await ok(who, 'POST', shareUrl(shared), { salesOrderId: A.order }, 201)
      expect(await copiesOf(shared), who).toEqual([expect.objectContaining({ recordType: 'SalesOrder', partyId: A.p1, createdById: actorId })])
      const kept = await plantFloorPhoto()
      await ok(who, 'POST', keepUrl(kept), { salesOrderId: A.order })
      expect((await keptOf(kept)).keptInsideById, who).toBe(actorId)
    }
  })
})

describe('owr-s5-32 — the walls: each NEVER as its own case', () => {
  it('NEVER (a): Sales shares no floor photo of ANOTHER order — through the order it manages, another work order\'s floor photo is "Photo not found." (404); limited to another customer, the order itself is not found (404)', async () => {
    // A floor upload of a work order that is not one of this order's (another order's): the card's scope reads only this order's work
    // orders and their floor acts, so no note of that work order can bring it in.
    const otherOrders = await plantFile({ recordId: newId() })
    for (const url of [shareUrl(otherOrders), keepUrl(otherOrders)]) {
      const answer = await call('sales', 'POST', url, { salesOrderId: A.order })
      expect(answer.statusCode, answer.body).toBe(404)
      expect(answer.body).toContain(SHARE_WORDS.notFound)
    }
    // The order's own floor photo, asked by Sales of another customer (the brand wall): not found either — and an unknown order.
    const ours = await plantFloorPhoto()
    expect((await call('salesOnlyP2', 'POST', shareUrl(ours), { salesOrderId: A.order })).statusCode).toBe(404)
    expect((await call('sales', 'POST', shareUrl(ours), { salesOrderId: newId() })).statusCode).toBe(404)
    expect(await copiesOf(otherOrders)).toEqual([])
    expect(await copiesOf(ours)).toEqual([])
  })

  it('NEVER (b): Sales shares no office file of the order — the order\'s own file, an office photo of its work order shared with the floor, an office-only file of the work order: 404, nothing copied', async () => {
    const officeFiles = {
      // a file on the order itself (an office upload; shared with the customer or not)
      onTheOrder: await plantFile({ recordType: 'SalesOrder', recordId: A.order, visibility: ['OFFICE'], floorSiteId: null, createdById: newId() }),
      // an office person's photo of the work order, shared with A1's floor (an office maker), even named by a floor note
      officeOnTheFloor: await plantFloorPhoto({ createdById: newId() }),
      // an office-only file of the work order the floor never saw
      officeOnly: await plantFile({ visibility: ['OFFICE'], floorSiteId: null, createdById: newId() }),
    }
    for (const [name, fileId] of Object.entries(officeFiles)) {
      const answer = await call('sales', 'POST', shareUrl(fileId), { salesOrderId: A.order })
      expect(answer.statusCode, `${name}: ${answer.body}`).toBe(404)
      expect(answer.body, name).toContain(SHARE_WORDS.notFound)
      expect(await copiesOf(fileId), name).toEqual([])
    }
  })

  it('NEVER (c): the generic POST /files/:fileId/use-on is unchanged — Sales sharing a floor photo there with the PARTNER is still 403 shareNeedsManage, nothing copied', async () => {
    const photo = await plantFloorPhoto()
    const refused = await call('sales', 'POST', `/files/${photo}/use-on`, { recordType: 'SalesOrder', recordId: A.order, visibility: ['OFFICE', 'PARTNER'] })
    expect(refused.statusCode, refused.body).toBe(403)
    expect(refused.json().error.message).toBe(USE_ON_WORDS.shareNeedsManage)
    expect(await copiesOf(photo)).toEqual([])
  })

  it('NEVER (d): a priced file — a problem\'s photo the office made priced (office only) is "Photo not found." (404) for Sales and for the owner, nothing copied', async () => {
    const priced = await plantFile({ recordType: 'HelpCall', recordId: await plantCall(A.bundle1), visibility: ['OFFICE'], floorSiteId: null, priced: true })
    for (const who of ['sales', 'owner']) {
      const answer = await call(who, 'POST', shareUrl(priced), { salesOrderId: A.order })
      expect(answer.statusCode, `${who}: ${answer.body}`).toBe(404)
      expect(answer.body, who).toContain(SHARE_WORDS.notFound)
    }
    expect(await copiesOf(priced)).toEqual([])
  })

  it('NEVER (e): a file of another company — a floor photo of the order\'s work order stored under company B is "Photo not found." (404), nothing copied', async () => {
    const otherCompany = await plantFloorPhoto({ companyId: A.companyB })
    const answer = await call('sales', 'POST', shareUrl(otherCompany), { salesOrderId: A.order })
    expect(answer.statusCode, answer.body).toBe(404)
    expect(answer.body).toContain(SHARE_WORDS.notFound)
    expect(await copiesOf(otherCompany)).toEqual([])
  })

  it('NEVER (f): another party — the body names the order only (a party, a record or a sharing is a 400, nothing copied); the copy\'s party is the order\'s', async () => {
    const photo = await plantFloorPhoto()
    for (const extra of [{ partyId: A.p2 }, { recordType: 'SalesOrder', recordId: newId() }, { visibility: ['OFFICE', 'LINK'] }]) {
      const refused = await call('sales', 'POST', shareUrl(photo), { salesOrderId: A.order, ...extra })
      expect(refused.statusCode, `${JSON.stringify(extra)}: ${refused.body}`).toBe(400)
    }
    expect(await copiesOf(photo)).toEqual([])
    await ok('sales', 'POST', shareUrl(photo), { salesOrderId: A.order }, 201)
    const [copy] = await copiesOf(photo)
    expect(copy).toMatchObject({ partyId: A.p1, recordType: 'SalesOrder', recordId: A.order })
    expect(copy!.partyId).not.toBe(A.p2)
    const order = (await admin<{ partyId: string }>('SELECT "partyId" FROM "SalesOrder" WHERE id = $1', [A.order]))[0]!
    expect(copy!.partyId).toBe(order.partyId)
  })

  it('a floor device and a portal person are refused at the route (403) for Share and Keep inside, whatever rights they hold', async () => {
    const photo = await plantFloorPhoto()
    for (const who of ['floor', 'portal']) {
      for (const url of [shareUrl(photo), keepUrl(photo)]) expect((await call(who, 'POST', url, { salesOrderId: A.order })).statusCode, `${who} ${url}`).toBe(403)
    }
    expect(await copiesOf(photo)).toEqual([])
    expect((await keptOf(photo)).keptInsideAt).toBeNull()
  })

  it('a person without orders.manage on THAT order and without files.manage: 403 in words for both acts; nothing copied, nothing kept', async () => {
    const photo = await plantFloorPhoto()
    for (const who of ['salesOtherCustomer', 'viewer']) {
      for (const url of [shareUrl(photo), keepUrl(photo)]) {
        const answer = await call(who, 'POST', url, { salesOrderId: A.order })
        expect(answer.statusCode, `${who} ${url}: ${answer.body}`).toBe(403)
        expect(answer.json().error.message, `${who} ${url}`).toBe(SHARE_WORDS.needsRights)
      }
    }
    expect(SHARE_WORDS.needsRights).toBe(KEEP_WORDS.needsRights)
    expect(await copiesOf(photo)).toEqual([])
    expect((await keptOf(photo)).keptInsideAt).toBeNull()
  })
})
