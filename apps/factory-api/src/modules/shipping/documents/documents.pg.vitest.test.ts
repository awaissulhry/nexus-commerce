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
import { ourSeriesIn } from '@nexus/factory-domain/shipping/delivery-name'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { linkTokenHash, mintLinkToken } from '@nexus/factory-domain/links/token'
import { RENEW_ANSWER } from '@nexus/factory-domain/shipping/documents/documents'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedEmail } from '../../../../../../packages/factory-db/seed/email'
import { seed as seedMoney } from '../../../../../../packages/factory-db/seed/money'
import type { ShippingSeed } from '../../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { localFileStore } from '../../../adapters/local-files/local'
import { FakeSes, headerOf, readableOf, textOf, type FakeMail } from '../../../adapters/ses/fake'
import { sesMailAdapter } from '../../../adapters/ses/ses'
import { buildApp } from '../../../core/app'
import { callerFor, command } from '../../../core/command'
import { SYSTEM_ACTOR_ID, testAuthenticator, type SessionContext } from '../../../core/context'
import type { Clock } from '../../../core/time'
import { LOCAL_COOKIE_SECRET, LOCAL_PIN_PEPPER } from '../../../env'
import { createOfficeAuth, type OfficeAuth } from '../../../platform/auth/sessions/office-auth'
import { createEmailRuntime, useEmail, type EmailRuntime } from '../../../platform/email-out/service'
import { storeGeneratedFile } from '../../../platform/files/files'
import { createFilesRuntime, useFiles, type FilesRuntime } from '../../../platform/files/service'
import { createGateway } from '../../../platform/gateway/gateway'
import { carriesLink, LINK_HEADER, LINK_UNAVAILABLE, linkAuthenticator } from '../../../platform/links/authenticator'
import { systemContext } from '../../../platform/outbox/system'
import { testRedis, type TestRedis } from '../../../platform/outbox/testing'
import { createSecretsService } from '../../../platform/secrets/envelope'
import { localKeyProvider } from '../../../platform/secrets/local'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { shipDocumentsHandler } from './handler'
import { putRightPaperOn } from './right-paper'
import { shipmentDocumentBlockers, useShipmentDocumentsClock } from './read'

/**
 * The documents that travel with a shipment and the party's link to them (B-W1-49; PLAN §4.7 stage 14-ship "DoC by
 * link"; Reg. (EU) 2016/425 art. 8(8)) on the local stack, with the app's real routes: a throwaway PostgreSQL 17 database
 * from the migrations (the runtime login: row-level security — the partner role's wall for link sessions — and the
 * files and links guard triggers are real), the factory-db seeds of two tenants (the DRAFT SH-0002 of the serial-tracked
 * SEED-JKT-03; SEED-SO-0002's released SEED-JKT-02 garments), the local file store behind the seeded FAKE R2 account,
 * email out with the FAKE SES mailbox (the only place a link's token can be read), the real link authenticator and the
 * real office auth's after-the-answer work, on a clock the test moves. Every name, number and address is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs documents`.
 */

const WEB_ORIGIN = 'http://localhost:3200'
let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let redis: TestRedis
let connection: Redis
let localRoot: string
let files: FilesRuntime
let email: EmailRuntime
let auth: OfficeAuth
let seedA: ShippingSeed
const ses = new FakeSes()

let current = Date.now()
const clock: Clock & { advance(ms: number): void } = { now: () => new Date(current), advance: (ms) => void (current += ms) }
const DAY = 24 * 60 * 60 * 1000

const ns = { a: 'shipdocs-a', b: 'shipdocs-b' } as const
const idOf = (namespace: string, key: string) => seedUuid(namespace, key)
const A = {
  tenant: idOf(ns.a, 'tenant'),
  companyA: idOf(ns.a, 'company:A'),
  companyB: idOf(ns.a, 'company:B'),
  siteA1: idOf(ns.a, 'site:A1'),
  P1: idOf(ns.a, 'party:P1'),
  P2: idOf(ns.a, 'party:P2'),
  buyer: idOf(ns.a, 'party-contact:P1:buyer'),
  operator: idOf(ns.a, 'worker:A1:operator'),
}
const B = { tenant: idOf(ns.b, 'tenant'), companyA: idOf(ns.b, 'company:A') }
const BUYER = 'buyer.p1@example.com'
const YEAR = businessDate(new Date()).slice(0, 4)

const SHIPPING: Permission[] = ['shipping.view', 'shipping.manage', 'shipping.pack', 'shipping.ddt.issue', 'shipping.ddt.cancel']
const grant = (permissions: Permission[], companies: Grant['companies'] = 'all'): Grant => ({ permissions, companies, sites: 'all', parties: 'all' })
const office = (tenantId: string, grants: Grant[]): SessionContext => ({ audience: 'office', tenantId, actorId: newId(), grants })
const SESSIONS: Record<string, SessionContext> = {
  warehouse: office(A.tenant, [grant([...SHIPPING, 'files.read'])]),
  quality: office(A.tenant, [grant(['compliance.certificates.view', 'compliance.declarations.manage', 'files.read', 'files.upload'])]),
  viewer: office(A.tenant, [grant(['shipping.view', 'files.read'])]),
  qualityShips: office(A.tenant, [grant(['compliance.certificates.view', 'compliance.declarations.manage', 'files.read', 'files.upload', 'shipping.view'])]),
  companyB: office(A.tenant, [grant([...SHIPPING, 'files.read'], [A.companyB])]),
  otherTenant: office(B.tenant, [grant([...SHIPPING, 'files.read'])]),
  packerA1: { audience: 'floor', tenantId: A.tenant, actorId: A.operator, siteId: A.siteA1, deviceId: newId(), grants: [{ permissions: ['shipping.pack'], companies: [A.companyA], sites: [A.siteA1], parties: 'all' }] },
}

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const run = randomBytes(4).toString('hex')
let keys = 0
const key = () => `shipdocs-${run}-${++keys}`
const call = (session: string, method: Method, url: string, payload?: unknown, headers: Record<string, string> = {}) =>
  app.inject({
    method,
    url,
    headers: { 'x-test-session': session, ...(SESSIONS[session]?.audience === 'floor' && method !== 'GET' ? { 'idempotency-key': key() } : {}), ...headers },
    ...(payload === undefined ? {} : { payload: payload as object }),
  })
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
/** A request of a link's holder: the token in x-factory-link (as the link page sends it from the fragment). */
const asLink = (token: string | undefined, method: Method, url: string, payload?: unknown, idempotencyKey?: string) =>
  app.inject({ method, url, headers: { ...(token === undefined ? {} : { [LINK_HEADER]: token }), ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}) }, ...(payload === undefined ? {} : { payload: payload as object }) })

const pdf = (text: string) => Buffer.from(`%PDF-1.4\n% made-up signed document: ${text}\n%%EOF\n`)
const sha = (body: Buffer) => createHash('sha256').update(body).digest('hex')
const system = (tenantId = A.tenant) => callerFor(database, systemContext(tenantId, newId()))
const documentsUrl = (shipmentId: string) => `/shipping/shipments/${shipmentId}/documents`

/** The Owner's three steps on the style's Compliance tab: announce the signed PDF, send it, confirm it. */
async function uploadDoc(styleId: string, revisionId: string, kind: string, language: string, body: Buffer): Promise<Json> {
  const announced = await ok(
    'quality',
    'POST',
    `/product/styles/${styleId}/compliance/documents`,
    { revisionId, kind, language, originalName: `${kind.toLowerCase()}-${language}.pdf`, contentType: 'application/pdf', sizeBytes: body.length, sha256: sha(body) },
    201,
  )
  const sent = await app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: body })
  expect(sent.statusCode, sent.body).toBe(200)
  await ok('quality', 'POST', `/product/styles/${styleId}/compliance/documents/${announced.document.id}/files/${announced.file.id}/complete`)
  return announced.file
}

/** Runs the worker's handler for the goods leaving, with the event the ship command wrote. */
async function shipped(shipmentId: string): Promise<void> {
  const [event] = await admin<{ id: string; payload: Json }>(
    `SELECT id, payload FROM "OutboxEvent" WHERE type = 'shipment.status_changed' AND subject = $1 AND payload->>'to' = 'SHIPPED' ORDER BY "occurredAt" DESC LIMIT 1`,
    [shipmentId],
  )
  expect(event, 'the ship command wrote its event').toBeDefined()
  await shipDocumentsHandler({ files: () => files, email: () => email, clock }).handle({ eventId: event!.id, type: 'shipment.status_changed', version: 1, tenantId: A.tenant, payload: event!.payload } as never, {
    caller: system(),
    attempt: 1,
  })
}

const mailsTo = (address: string): FakeMail[] => ses.mails.filter((mail) => mail.to.includes(address))
const tokenOf = (mail: FakeMail): string => decodeURIComponent(/#token=(\S+)/.exec(textOf(mail.raw))![1]!)
/** The papers' own link in the mail that says that the goods left: the row under them (the mail's first link is the parcel's page). */
const papersTokenOf = (mail: FakeMail): string => decodeURIComponent(/- (?:I documenti|The papers): \S+#token=(\S+)/.exec(textOf(mail.raw))![1]!)
const shipmentFiles = (shipmentId: string) =>
  admin<{ id: string; sha256: string; kind: string; visibility: string[]; partyId: string | null; retainUntil: Date | null; originalName: string }>(
    `SELECT id, sha256, kind::text AS kind, visibility::text[] AS visibility, "partyId", "retainUntil", "originalName" FROM "StoredFile" WHERE "recordType" = 'Shipment' AND "recordId" = $1 AND visibility @> ARRAY['LINK']::"FileAudience"[] ORDER BY "createdAt", id`,
    [shipmentId],
  )
const linksOf = (shipmentId: string) =>
  admin<{ id: string; email: string; revokedAt: Date | null; expiresAt: Date; maxUses: number; uses: number; createdById: string; partyId: string }>(
    `SELECT id, email, "revokedAt", "expiresAt", "maxUses", uses, "createdById", "partyId" FROM "OneOffLink" WHERE "recordType" = 'Shipment' AND "recordId" = $1 AND purpose = 'DOCUMENT_VIEW' ORDER BY "createdAt", id`,
    [shipmentId],
  )
const addYears = (date: Date, years: number) => {
  const next = new Date(date.getTime())
  next.setUTCFullYear(next.getUTCFullYear() + years)
  return next
}

beforeAll(async () => {
  db = await migratedDatabase('ship_documents')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 12 } })
  for (const namespace of [ns.a, ns.b]) await seedCore({ db: database, namespace })
  seedA = (await seedMoney({ db: database, namespace: ns.a })).shipping
  await seedMoney({ db: database, namespace: ns.b })
  for (const namespace of [ns.a, ns.b]) await seedEmail({ db: database, namespace })
  for (const [tenantId, companyId] of [
    [A.tenant, A.companyA],
    [B.tenant, B.companyA],
  ] as const) {
    await admin(`UPDATE "Company" SET "vatNumber" = 'IT12345670009', "fiscalCode" = '12345670009', "reaOffice" = 'MI', "reaNumber" = '0000001' WHERE id = $1`, [companyId])
    await admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, 'SHIPMENT', 'MAIN', 'ALL', 'NEVER', 'SH-{N:5}', false) ON CONFLICT DO NOTHING`, [newId(), tenantId, companyId])
    await admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, 'DDT', 'MAIN', $4, 'YEARLY', '{N}/{YYYY}', true) ON CONFLICT DO NOTHING`, [newId(), tenantId, companyId, YEAR])
    await admin(`UPDATE "NumberSeries" SET "lastIssuedDate" = NULL WHERE "tenantId" = $1 AND kind = 'DDT'`, [tenantId])
    // A test copies and mails more than the seeded accounts' default bursts (production settings) allow.
    await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider IN ('R2', 'SES')`, [tenantId])
  }

  redis = testRedis()
  connection = redis.connect()
  localRoot = mkdtempSync(join(tmpdir(), 'factory-ship-documents-test-'))
  const secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
  const gateway = createGateway({ environment: 'test', redis: connection, prefix: redis.prefix, secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } })
  files = createFilesRuntime({ gateway, local: localFileStore({ root: localRoot, environment: 'test' }) })
  useFiles(files)
  const neverSes = sesMailAdapter({
    clientFor: () => {
      throw new Error('This test never calls SES; its accounts are FAKE.')
    },
  })
  email = createEmailRuntime({ gateway, fake: ses, webOrigin: WEB_ORIGIN, ses: neverSes, files: files.storage })
  useEmail(email)
  useShipmentDocumentsClock(clock)
  const limits = { max: 10_000, timeWindowMs: 60_000 }
  auth = createOfficeAuth({
    database,
    environment: 'test',
    cookieSecret: LOCAL_COOKIE_SECRET,
    pinPepper: LOCAL_PIN_PEPPER,
    webOrigin: WEB_ORIGIN,
    clock,
    mailer: { deliver: async () => {} },
    rateLimits: { signIn: limits, resetRequest: limits, tokenUse: limits, codes: limits, linkUse: limits, floorSignIn: limits },
  })
  const links = linkAuthenticator({ database, clock })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET, webOrigin: WEB_ORIGIN, rateLimit: limits },
    {
      database,
      officeAuth: auth,
      clock,
      routesRoot: fileURLToPath(new URL('../../..', import.meta.url)),
      // The real link authenticator for a link's token; the test's office and floor sessions otherwise.
      authenticate: testAuthenticator((request) => (carriesLink(request) ? links(request) : (SESSIONS[String(request.headers['x-test-session'])] ?? null))),
      logger: false,
    },
  )
}, 180_000)

afterAll(async () => {
  useFiles(undefined)
  useEmail(undefined)
  useShipmentDocumentsClock(undefined)
  await app?.close()
  await redis?.cleanup()
  await database?.close()
  await db?.close()
  if (localRoot) rmSync(localRoot, { recursive: true, force: true })
}, 60_000)

// SH-0002 (seeded DRAFT, SEED-JKT-03 revision 1 of SO-0003): two garments in two parcels; then SB (SEED-JKT-02, WO-0001
// frozen at revision 1, while the style has a revision 2 with its own DoC).
const sh2 = () => seedA.draftShipmentId
const S: Record<string, string> = {}
const BODY = {
  jkt3DocIt: pdf('SEED-JKT-03 DoC r1 it'),
  jkt3DocEn: pdf('SEED-JKT-03 DoC r1 en'),
  jkt3LeafletEn: pdf('SEED-JKT-03 leaflet r1 en'),
  jkt2DocR1: pdf('SEED-JKT-02 DoC r1 it'),
  jkt2LeafletR1: pdf('SEED-JKT-02 leaflet r1 it'),
  jkt2DocR2: pdf('SEED-JKT-02 DoC r2 it'),
}

describe('the documents of a packed shipment (LOG-020)', () => {
  it('packs SH-0002 into two parcels with a serial each', async () => {
    const [, second, third] = seedA.quality.serialIds
    const codes = Object.fromEntries((await admin<{ id: string; serial: string }>('SELECT id, serial FROM "GarmentSerial" WHERE id = ANY($1::uuid[])', [[second, third]])).map((row) => [row.id, row.serial]))
    const added = (await ok('warehouse', 'POST', `/shipping/shipments/${sh2()}/lines`, { lines: [{ workOrderSizeId: seedA.quality.serialCellId, quantity: 1 }] })).shipment
    S.p1 = seedA.draftParcelId
    S.p2 = (await ok('warehouse', 'POST', `/shipping/packing/${sh2()}/parcels`, {}, 201)).parcelId
    const loose = added.lines.find((line: Json) => line.parcelId === null)
    await ok('warehouse', 'PUT', `/shipping/packing/${sh2()}/lines/${loose.id}/parcel`, { parcelId: S.p2 })
    await ok('warehouse', 'POST', `/shipping/packing/${sh2()}/serials`, { serial: codes[second!], parcelId: S.p1 })
    await ok('warehouse', 'POST', `/shipping/packing/${sh2()}/serials`, { serial: codes[third!], parcelId: S.p2 })
    await ok('warehouse', 'PATCH', `/shipping/packing/${sh2()}/parcels/${S.p1}`, { grossWeightKg: '1.85' })
    await ok('warehouse', 'PATCH', `/shipping/packing/${sh2()}/parcels/${S.p2}`, { grossWeightKg: '1.90' })
    expect((await ok('packerA1', 'POST', `/shipping/packing/${sh2()}/pack`, {})).shipment.status).toBe('PACKED')
  })

  it('names what is missing: no DDT yet, and no DoC or leaflet of SEED-JKT-03 revision 1, which blocks shipping in words', async () => {
    const { documents } = await ok('warehouse', 'GET', documentsUrl(sh2()))
    expect(documents.languages).toEqual(['it', 'en'])
    expect(documents.documents.map((document: Json) => [document.kind, document.state, document.style?.code ?? null, document.style?.revision ?? null])).toEqual([
      ['DDT', 'MISSING', null, null],
      ['DECLARATION_OF_CONFORMITY', 'MISSING', 'SEED-JKT-03', 1],
      ['USER_INFORMATION', 'MISSING', 'SEED-JKT-03', 1],
      ['PACKING_LIST', 'MISSING', null, null],
    ])
    expect(documents.blockers.map((check: Json) => [check.code, check.state, check.blocks])).toEqual([
      ['DECLARATION_OF_CONFORMITY', 'BLOCKED', ['SHIPPING']],
      ['USER_INFORMATION', 'BLOCKED', ['SHIPPING']],
    ])
    expect(documents.blockers[0].problems).toEqual([
      {
        path: 'documents/DECLARATION_OF_CONFORMITY/SEED-JKT-03',
        message: 'No signed EU Declaration of Conformity of SEED-JKT-03 for version 1 is on file in it or en: PPE is shipped only with it (Reg. (EU) 2016/425 art. 8(8), art. 15).',
        words: { en: expect.stringMatching(/^No signed EU Declaration/), it: expect.stringMatching(/^Manca la dichiarazione di conformità UE firmata di SEED-JKT-03 per la versione 1 /) },
      },
    ])
    expect(documents.blockers[0].words.it).toMatch(/^La dichiarazione di conformità UE non c’è per SEED-JKT-03 versione 1 /)
    expect(documents.recipients).toEqual([{ contactId: A.buyer, name: 'Seed Buyer One', email: BUYER }])
    // The ship step's question, inside its own transaction: the same blockers.
    const blockers = await system().withClient((client) => shipmentDocumentBlockers(client, sh2()))
    expect(blockers.map((check) => check.code)).toEqual(['DECLARATION_OF_CONFORMITY', 'USER_INFORMATION'])
  })

  it('keeps the documents to the office: a viewer reads but never attaches or mails; another company or tenant finds nothing', async () => {
    expect((await refused('viewer', 'POST', `${documentsUrl(sh2())}/attach`, {}, 403)).code).toBe('forbidden')
    expect((await refused('viewer', 'POST', `${documentsUrl(sh2())}/link`, {}, 403)).code).toBe('forbidden')
    for (const session of ['companyB', 'otherTenant']) {
      expect((await refused(session, 'GET', documentsUrl(sh2()), undefined, 404)).code).toBe('not_found')
      expect((await refused(session, 'POST', `${documentsUrl(sh2())}/attach`, {}, 404)).code).toBe('not_found')
      expect((await refused(session, 'POST', `${documentsUrl(sh2())}/link`, {}, 404)).code).toBe('not_found')
    }
    expect((await refused('packerA1', 'GET', documentsUrl(sh2()), undefined, 403)).code).toBe('forbidden')
  })

  it('refuses to let the goods leave without them (409 in the compliance step\'s words, no number used), but issues the DDT', async () => {
    const numbers = async () => (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "NumberAllocation" WHERE "recordType" = 'Ddt'`))[0]!.n
    const before = await numbers()
    const shipNow = await refused('warehouse', 'POST', `/shipping/shipments/${sh2()}/ddt`, { ship: true }, 409)
    // owr-ov-d1 (BLOCKS D15): a stop of the override kit for whoever may not pass the papers (check/…; papers-travel.pg passes them).
    expect(shipNow).toMatchObject({ code: 'conflict', issues: [{ path: 'check/PPE_PAPERS_NOT_ON_FILE' }] })
    expect(shipNow.message).toBe(
      'The EU Declaration of Conformity is not on file for SEED-JKT-03 version 1 (Reg. (EU) 2016/425 art. 8(8), art. 15): PPE is shipped only with it. ' +
        'The user information leaflet is not on file for SEED-JKT-03 version 1 (Reg. (EU) 2016/425 art. 8(7), Annex II 1.4): PPE is shipped only with it.',
    )
    expect(await numbers()).toBe(before)
    expect(await admin('SELECT id FROM "Ddt" WHERE "shipmentId" = $1', [sh2()])).toEqual([])
    // The DDT alone (the goods stay PACKED) never asks for them.
    const issued = await ok('warehouse', 'POST', `/shipping/shipments/${sh2()}/ddt`, {}, 201)
    expect(issued.shipment.status).toBe('PACKED')
    expect(await numbers()).toBe(before + 1)
    S.ddtFile = issued.file.id
    S.ddtNumber = issued.ddt.number
    const handOver = await refused('warehouse', 'POST', `/shipping/shipments/${sh2()}/ship`, {}, 409)
    expect(handOver).toMatchObject({ code: 'conflict', message: shipNow.message, issues: [{ path: 'check/PPE_PAPERS_NOT_ON_FILE' }] })
    expect((await admin<{ status: string }>('SELECT status::text AS status FROM "Shipment" WHERE id = $1', [sh2()]))[0]!.status).toBe('PACKED')
  })

  it('takes the DoC in the buyer\'s language and the leaflet in its fallback once they are on file (a warning, no blocker)', async () => {
    await uploadDoc(seedA.quality.serialStyleId, seedA.quality.serialRevisionId, 'DECLARATION_OF_CONFORMITY', 'en', BODY.jkt3DocEn)
    await uploadDoc(seedA.quality.serialStyleId, seedA.quality.serialRevisionId, 'DECLARATION_OF_CONFORMITY', 'it', BODY.jkt3DocIt)
    await uploadDoc(seedA.quality.serialStyleId, seedA.quality.serialRevisionId, 'USER_INFORMATION', 'en', BODY.jkt3LeafletEn)
    const { documents } = await ok('warehouse', 'GET', documentsUrl(sh2()))
    const [, doc, leaflet] = documents.documents
    expect(doc).toMatchObject({ state: 'ON_FILE', language: 'it', fallback: false, source: { sha256: sha(BODY.jkt3DocIt) } })
    expect(leaflet).toMatchObject({ state: 'ON_FILE', language: 'en', fallback: true, wantedLanguage: 'it', source: { sha256: sha(BODY.jkt3LeafletEn) } })
    expect(documents.blockers).toEqual([])
    expect(documents.warnings).toEqual([expect.objectContaining({ path: 'documents/USER_INFORMATION/SEED-JKT-03' })])
    expect(await system().withClient((client) => shipmentDocumentBlockers(client, sh2()))).toEqual([])
  })
})

describe('when the goods leave (the worker attaches the documents and mails the link, in the one mail that says so)', () => {
  it('hands SH-0002 over once they are on file, then copies the DDT, the DoC and the leaflet onto it for its party, kept ten years', async () => {
    expect((await ok('warehouse', 'POST', `/shipping/shipments/${sh2()}/ship`, {})).shipment.status).toBe('SHIPPED')
    const ddtPdf = (await admin<{ sha256: string; id: string }>('SELECT id, sha256 FROM "StoredFile" WHERE id = $1', [S.ddtFile]))[0]!
    await shipped(sh2())

    const [shipment] = await admin<{ shippedAt: Date }>('SELECT "shippedAt" FROM "Shipment" WHERE id = $1', [sh2()])
    const keep = addYears(shipment!.shippedAt, 10)
    const copies = await shipmentFiles(sh2())
    expect(copies.map((file) => file.sha256).sort()).toEqual([ddtPdf.sha256, sha(BODY.jkt3DocIt), sha(BODY.jkt3LeafletEn)].sort())
    for (const file of copies) expect(file).toMatchObject({ kind: 'DOCUMENT', visibility: ['OFFICE', 'PARTNER', 'LINK'], partyId: A.P1, retainUntil: keep })
    expect(copies.map((file) => file.originalName).sort()).toEqual([
      `DDT ${S.ddtNumber!.replace('/', '-')}.pdf`,
      'EU Declaration of Conformity, SEED-JKT-03 version 1 (it).pdf',
      'User information, SEED-JKT-03 version 1 (en).pdf',
    ])
    // The sources are kept as long: the signed DoC and leaflet (their style's files, office only) and the DDT's PDF.
    const sources = await admin<{ sha256: string; retainUntil: Date; visibility: string[] }>(
      `SELECT sha256, "retainUntil", visibility::text[] AS visibility FROM "StoredFile" WHERE sha256 = ANY($1::text[]) AND "recordType" <> 'Shipment'`,
      [[sha(BODY.jkt3DocIt), sha(BODY.jkt3LeafletEn), ddtPdf.sha256]],
    )
    expect(sources).toHaveLength(3)
    for (const source of sources) expect(source.retainUntil.getTime()).toBeGreaterThanOrEqual(keep.getTime())
    expect(sources.find((source) => source.sha256 === sha(BODY.jkt3DocIt))!.visibility).toEqual(['OFFICE'])
    const audit = await admin(`SELECT action, after FROM "AuditLog" WHERE "recordType" = 'Shipment' AND "recordId" = $1 AND action = 'shipping.attachDocuments'`, [sh2()])
    expect(audit).toEqual([{ action: 'shipping.attachDocuments', after: expect.objectContaining({ attached: 3, retained: 3, missing: 1 }) }])
    expect(await admin(`SELECT count(*)::int AS n FROM "OutboxEvent" WHERE type = 'shipment.documents_attached' AND subject = $1`, [sh2()])).toEqual([{ n: 1 }])
  })

  it('mails the buyer ONE mail on the shipment\'s thread, the parcel\'s page and the papers in it: the tokens in the mail only, never in a row, an event or a receipt', async () => {
    const [link] = await linksOf(sh2())
    expect(link).toMatchObject({ email: BUYER, revokedAt: null, maxUses: 100, uses: 0, createdById: SYSTEM_ACTOR_ID, partyId: A.P1 })
    expect(Math.round((link!.expiresAt.getTime() - clock.now().getTime()) / DAY)).toBe(365)
    expect(mailsTo(BUYER)).toHaveLength(1)
    const [mail] = mailsTo(BUYER)
    const text = textOf(mail!.raw)
    // It goes as a message, whose words a person may type: so here it is looked at, not by the fake mailbox.
    expect(ourSeriesIn(readableOf(mail!.raw))).toBeNull()
    const token = papersTokenOf(mail!)
    expect(token).not.toBe(tokenOf(mail!))
    expect(text).toContain(`${WEB_ORIGIN}/l#token=`)
    expect(text).toMatch(/- EU Declaration of Conformity, SEED-JKT-03 version 1 \(it\)|- Dichiarazione UE di conformità, SEED-JKT-03 versione 1 \(it\)/)
    expect(headerOf(mail!.raw, 'Reply-To')).toMatch(/^r-[a-z2-7]{26}@reply\./)
    expect(headerOf(mail!.raw, 'Auto-Submitted')).toBe('auto-generated')
    expect(linkTokenHash(token)).toBe((await admin<{ tokenHash: string }>('SELECT "tokenHash" FROM "OneOffLink" WHERE id = $1', [link!.id]))[0]!.tokenHash)

    const [outbound] = await admin<{ status: string; messageId: string; threadId: string }>(`SELECT status::text AS status, "messageId", "threadId" FROM "EmailOutbound" WHERE "threadId" = (SELECT id FROM "Thread" WHERE "recordType" = 'Shipment' AND "recordId" = $1)`, [sh2()])
    expect(outbound!.status).toBe('SENT')
    const [message] = await admin<{ bodyText: string; partyId: string; direction: string }>('SELECT "bodyText", "partyId", direction::text AS direction FROM "Message" WHERE id = $1', [outbound!.messageId])
    expect(message).toMatchObject({ partyId: A.P1, direction: 'OUTBOUND' })
    // What the thread keeps names every paper given, and no link.
    expect(message!.bodyText).toMatch(/SEED-JKT-03 (version|versione) 1 \(it\)/)
    expect(message!.bodyText).toMatch(/- (I documenti|The papers): \[/)
    expect(message!.bodyText).not.toContain('#token=')
    // The worker never sends this mail from its stored text: no email.queued for it.
    expect(await admin(`SELECT count(*)::int AS n FROM "OutboxEvent" WHERE type = 'email.queued' AND payload->>'threadId' = $1`, [outbound!.threadId])).toEqual([{ n: 0 }])
    for (const secret of [token, tokenOf(mail!)].map((one) => one.split('.').at(-1)!))
      for (const [table, column] of [
        ['Message', '"bodyText"'],
        ['AuditLog', 'after::text'],
        ['OutboxEvent', 'payload::text'],
        ['IdempotencyReceipt', 'response::text'],
        ['EmailOutbound', 'subject'],
        ['OneOffLink', 'note'],
      ] as const) {
        expect(await admin(`SELECT count(*)::int AS n FROM "${table}" WHERE ${column} LIKE $1`, [`%${secret}%`]), table).toEqual([{ n: 0 }])
      }
    expect(await admin(`SELECT count(*)::int AS n FROM "OutboxEvent" WHERE type = 'shipment.documents_link_sent' AND subject = $1 AND payload->>'reason' = 'SHIPPED'`, [sh2()])).toEqual([{ n: 1 }])
    S.token1 = token
  })

  it('does it once: the same event again, and the office\'s attach, copy and mail nothing more', async () => {
    const before = { files: (await shipmentFiles(sh2())).length, links: (await linksOf(sh2())).length, mails: ses.mails.length }
    await shipped(sh2())
    const again = await ok('warehouse', 'POST', `${documentsUrl(sh2())}/attach`, {})
    expect(again).toMatchObject({ attached: 0, retained: 0 })
    expect(again.documents.counts).toEqual({ attached: 3, toAttach: 0, missing: 1 })
    expect(again.documents.documents.map((document: Json) => document.state)).toEqual(['ATTACHED', 'ATTACHED', 'ATTACHED', 'MISSING'])
    expect(again.documents.links).toEqual([expect.objectContaining({ email: BUYER, state: 'LIVE', automatic: true, uses: 0 })])
    expect({ files: (await shipmentFiles(sh2())).length, links: (await linksOf(sh2())).length, mails: ses.mails.length }).toEqual(before)
  })
})

describe('the party opens its link (SCR-101)', () => {
  it('lists exactly the shipment\'s shared documents, and opening it twice does not use it up', async () => {
    for (let open = 1; open <= 2; open++) {
      const opened = await asLink(S.token1, 'POST', '/link/open', {}, key())
      expect(opened.statusCode, opened.body).toBe(200)
      expect(opened.json().link).toMatchObject({ purpose: 'DOCUMENT_VIEW', record: { type: 'Shipment', id: sh2() }, usesLeft: 100 - open })
    }
    const listed = await asLink(S.token1, 'GET', '/shipping/link/documents')
    expect(listed.statusCode, listed.body).toBe(200)
    const body = listed.json()
    expect(body.link.usesLeft).toBe(98)
    // The delivery by its note and by the order as the customer counts it; nothing of our own series on the page.
    expect(body.shipment).toMatchObject({ name: { noteNumber: expect.stringMatching(/^\d+\/\d{4}$/), orderRef: expect.any(String) }, status: 'SHIPPED', shippedAt: expect.any(String) })
    expect(ourSeriesIn(JSON.stringify({ shipment: body.shipment, titles: body.documents.map((document: Json) => document.title) }))).toBeNull()
    expect(body.documents.map((document: Json) => [document.kind, document.title])).toEqual([
      ['DDT', expect.stringMatching(/^Delivery note \d+\/\d{4}$/)],
      ['DECLARATION_OF_CONFORMITY', 'EU Declaration of Conformity, SEED-JKT-03 version 1 (it)'],
      ['USER_INFORMATION', 'User information, SEED-JKT-03 version 1 (en)'],
    ])
    expect(body.documents.map((document: Json) => document.fileId).sort()).toEqual((await shipmentFiles(sh2())).map((file) => file.id).sort())
    // Reading never uses the link; it is still live.
    expect((await linksOf(sh2()))[0]).toMatchObject({ uses: 2, revokedAt: null })
    S.docFile = body.documents[1].fileId
  })

  it('downloads a document (logged), the same bytes as the signed DoC', async () => {
    const answer = await asLink(S.token1, 'POST', `/shipping/link/documents/${S.docFile}/download`, {}, key())
    expect(answer.statusCode, answer.body).toBe(200)
    const got = await app.inject({ method: 'GET', url: answer.json().download.url })
    expect(got.rawPayload.equals(BODY.jkt3DocIt)).toBe(true)
    expect(await admin(`SELECT count(*)::int AS n FROM "AuditLog" WHERE action = 'shipping.downloadDocument' AND "recordId" = $1`, [S.docFile])).toEqual([{ n: 1 }])
    // A link write needs an Idempotency-Key (a link may be clicked twice).
    expect((await asLink(S.token1, 'POST', `/shipping/link/documents/${S.docFile}/download`, {})).statusCode).toBe(400)
  })

  it('never shows a carrier label, the packing list, an office file or a file shared with another party', async () => {
    const make = (recordType: string, recordId: string, name: string, sharing: Json) =>
      storeGeneratedFile(files, system(), { companyId: A.companyA, recordType, recordId, kind: 'DOCUMENT', originalName: name, contentType: 'application/pdf', body: pdf(name), ...sharing })
    const label = await make('Parcel', S.p1!, 'label.pdf', { visibility: ['FLOOR'], floorSiteId: A.siteA1 })
    const packing = await make('Shipment', sh2(), 'packing list.pdf', { visibility: ['FLOOR'], floorSiteId: A.siteA1 })
    const internal = await make('Shipment', sh2(), 'internal.pdf', {})
    // ---- WALL-G02 (TH-2, …_files_record_party_th_guards): a file of P1's shipment shared with another party is not even
    // written: the database refuses it, whatever path writes it.
    await expect(make('Shipment', sh2(), 'for P2.pdf', { visibility: ['LINK'], partyId: A.P2 })).rejects.toThrow(/shared only with the party its Shipment belongs to/)
    // ---- end WALL-G02
    const listed = (await asLink(S.token1, 'GET', '/shipping/link/documents')).json().documents.map((document: Json) => document.fileId)
    expect(listed).toHaveLength(3)
    for (const file of [label, packing, internal]) {
      expect(listed).not.toContain(file.id)
      expect((await asLink(S.token1, 'POST', `/shipping/link/documents/${file.id}/download`, {}, key())).statusCode).toBe(404)
      // The files platform's own routes agree (the link reads files: DOCUMENT_VIEW holds files.read).
      expect((await asLink(S.token1, 'GET', `/files/${file.id}/download`)).statusCode).toBe(404)
    }
    expect((await asLink(S.token1, 'GET', `/files?recordType=Parcel&recordId=${S.p1}`)).json().files).toEqual([])
    expect((await asLink(S.token1, 'GET', `/files?recordType=Shipment&recordId=${sh2()}`)).json().files.map((file: Json) => file.id).sort()).toEqual([...listed].sort())
    // The office sees the packing list as printed (it travels in the parcels, not by the link).
    const { documents } = await ok('warehouse', 'GET', documentsUrl(sh2()))
    expect(documents.documents.at(-1)).toMatchObject({ kind: 'PACKING_LIST', state: 'ON_FILE', byLink: false })
  })

  // It lists the files of the tenant through row-level security (5 s on a full machine).
  it('another party\'s link sees nothing of it, even one made at the database level for this very shipment', { timeout: SLOW_TEST_TIMEOUT_MS }, async () => {
    const linkId = newId()
    const forged = mintLinkToken({ tenantId: A.tenant, partyId: A.P2, linkId })
    await admin(
      `INSERT INTO "OneOffLink" (id, "tenantId", "companyId", "partyId", purpose, "recordType", "recordId", "tokenHash", email, "expiresAt", "maxUses", "createdById") VALUES ($1, $2, $3, $4, 'DOCUMENT_VIEW', 'Shipment', $5, $6, 'orders.p2@example.com', $7, 100, $8)`,
      [linkId, A.tenant, A.companyA, A.P2, sh2(), linkTokenHash(forged.value), new Date(clock.now().getTime() + 30 * DAY), SYSTEM_ACTOR_ID],
    )
    const listed = await asLink(forged.value, 'GET', '/shipping/link/documents')
    expect(listed.statusCode).toBe(404)
    expect(listed.json().error.message).toBe(LINK_UNAVAILABLE)
    for (const file of await shipmentFiles(sh2())) {
      if (file.partyId !== A.P1) continue
      expect((await asLink(forged.value, 'POST', `/shipping/link/documents/${file.id}/download`, {}, key())).statusCode).toBe(404)
      expect((await asLink(forged.value, 'GET', `/files/${file.id}/download`)).statusCode).toBe(404)
    }
    const generic = (await asLink(forged.value, 'GET', `/files?recordType=Shipment&recordId=${sh2()}`)).json().files
    expect(generic.every((file: Json) => file.partyId === A.P2)).toBe(true)
    // A link of another tenant's party finds nothing either.
    const stranger = mintLinkToken({ tenantId: B.tenant, partyId: idOf(ns.b, 'party:P1'), linkId: newId() }).value
    expect((await asLink(stranger, 'GET', '/shipping/link/documents')).json().error.message).toBe(LINK_UNAVAILABLE)
  })
})

describe('the frozen revision (a style revised after the work order was released)', () => {
  it('sends the DoC of the work order\'s revision 1 with SEED-JKT-02, not the newer revision 2\'s', async () => {
    const production = seedA.quality.production
    const rev2 = newId()
    await admin(`INSERT INTO "StyleRevision" (id, "tenantId", "styleId", revision, status, "labelTemplateId", "changeNote") VALUES ($1, $2, $3, 2, 'DRAFT', $4, 'A made-up second revision.')`, [
      rev2,
      A.tenant,
      production.styleId,
      production.labelTemplateId,
    ])
    await uploadDoc(production.styleId, production.revisionId, 'DECLARATION_OF_CONFORMITY', 'it', BODY.jkt2DocR1)
    await uploadDoc(production.styleId, production.revisionId, 'USER_INFORMATION', 'it', BODY.jkt2LeafletR1)
    await uploadDoc(production.styleId, rev2, 'DECLARATION_OF_CONFORMITY', 'it', BODY.jkt2DocR2)
    expect(await admin(`SELECT revision, status::text AS status FROM "ComplianceDocument" WHERE "styleId" = $1 AND kind = 'DECLARATION_OF_CONFORMITY' AND language = 'it' ORDER BY revision`, [production.styleId])).toEqual([
      { revision: 1, status: 'SUPERSEDED' },
      { revision: 2, status: 'ISSUED' },
    ])

    const sb = (await ok('warehouse', 'POST', '/shipping/shipments', { salesOrderId: production.salesOrderId, lines: [{ workOrderSizeId: production.cellIds['BLK-52'], quantity: 1 }] }, 201)).shipment
    S.sb = sb.id
    const parcel = (await ok('warehouse', 'POST', `/shipping/packing/${sb.id}/parcels`, { grossWeightKg: '2.5' }, 201)).parcelId
    await ok('warehouse', 'PUT', `/shipping/packing/${sb.id}/lines/${sb.lines[0].id}/parcel`, { parcelId: parcel })
    expect((await ok('warehouse', 'POST', `/shipping/packing/${sb.id}/pack`, {})).shipment.status).toBe('PACKED')
    // The DDT issued and the goods shipped at once: allowed, SEED-JKT-02 revision 1's DoC and leaflet are on file.
    expect((await ok('warehouse', 'POST', `/shipping/shipments/${sb.id}/ddt`, { ship: true }, 201)).shipment.status).toBe('SHIPPED')
    await shipped(sb.id)

    const copies = (await shipmentFiles(sb.id)).map((file) => file.sha256)
    expect(copies).toContain(sha(BODY.jkt2DocR1))
    expect(copies).toContain(sha(BODY.jkt2LeafletR1))
    expect(copies).not.toContain(sha(BODY.jkt2DocR2))
    const { documents } = await ok('warehouse', 'GET', documentsUrl(sb.id))
    expect(documents.documents[1]).toMatchObject({ kind: 'DECLARATION_OF_CONFORMITY', state: 'ATTACHED', style: { code: 'SEED-JKT-02', revision: 1 } })
  })
})

describe('a link that no longer opens (ask for a new link)', () => {
  it('the office sends a new link (it replaces the older live one); its answer holds no token', async () => {
    const sent = await call('warehouse', 'POST', `${documentsUrl(sh2())}/link`, { expiresInDays: 1 })
    expect(sent.statusCode, sent.body).toBe(201)
    const body = sent.json()
    expect(body.links).toEqual([expect.objectContaining({ email: BUYER, maxUses: 100, delivery: 'SENT' })])
    expect(sent.body).not.toContain('#token=')
    const [first, second] = await linksOf(sh2())
    expect(first).toMatchObject({ revokedAt: expect.any(Date) })
    expect(second).toMatchObject({ email: BUYER, revokedAt: null })
    expect((await asLink(S.token1, 'GET', '/shipping/link/documents')).statusCode).toBe(404)
    const mail = mailsTo(BUYER).at(-1)!
    S.token2 = tokenOf(mail)
    expect(S.token2).not.toBe(S.token1)
    expect((await asLink(S.token2, 'GET', '/shipping/link/documents')).statusCode).toBe(200)
  })

  it('an expired link answers the one end state, and asking again answers the same whatever the token', async () => {
    clock.advance(2 * DAY)
    const expired = await asLink(S.token2, 'GET', '/shipping/link/documents')
    const garbage = await asLink('not-a-token', 'GET', '/shipping/link/documents')
    expect([expired.statusCode, garbage.statusCode]).toEqual([404, 404])
    expect(expired.json().error.message).toBe(garbage.json().error.message)

    const mails = ses.mails.length
    const answers = [
      await asLink(S.token2, 'POST', '/shipping/link/renew', {}),
      await asLink('not-a-token', 'POST', '/shipping/link/renew', {}),
      await asLink(undefined, 'POST', '/shipping/link/renew', {}),
      await asLink(S.token1, 'POST', '/shipping/link/renew', {}),
    ]
    for (const answer of answers) {
      expect(answer.statusCode, answer.body).toBe(202)
      expect(answer.json()).toEqual({ status: 'requested', message: RENEW_ANSWER })
    }
    await auth.settled()
    // Only the expired link of an address on file got a new one; the withdrawn one (token 1) and the garbage nothing.
    expect(ses.mails.slice(mails).map((mail) => mail.to)).toEqual([[BUYER]])
    const renewed = ses.mails.at(-1)!
    expect(textOf(renewed.raw)).toContain('come richiesto, ecco un nuovo link')
    expect(ourSeriesIn(readableOf(renewed.raw))).toBeNull()
    const token3 = tokenOf(renewed)
    expect((await asLink(token3, 'GET', '/shipping/link/documents')).json().documents).toHaveLength(3)
    expect(await admin(`SELECT count(*)::int AS n FROM "OutboxEvent" WHERE type = 'shipment.documents_link_sent' AND subject = $1 AND payload->>'reason' = 'ASKED_AGAIN'`, [sh2()])).toEqual([{ n: 1 }])
    S.token3 = token3
  })

  it('makes no second link within ten minutes, and none for an address no longer on file', async () => {
    const mails = ses.mails.length
    await asLink(S.token2, 'POST', '/shipping/link/renew', {})
    await auth.settled()
    expect(ses.mails.length).toBe(mails)

    clock.advance(366 * DAY)
    expect((await asLink(S.token3, 'GET', '/shipping/link/documents')).statusCode).toBe(404)
    await admin(`UPDATE "PartyContact" SET status = 'ARCHIVED' WHERE id = $1`, [A.buyer])
    const answer = await asLink(S.token3, 'POST', '/shipping/link/renew', {})
    expect(answer.statusCode).toBe(202)
    await auth.settled()
    expect(ses.mails.length).toBe(mails)
    await admin(`UPDATE "PartyContact" SET status = 'ACTIVE' WHERE id = $1`, [A.buyer])
    // The address is on file again: a new link goes to it (and only to it).
    await asLink(S.token3, 'POST', '/shipping/link/renew', {})
    await auth.settled()
    expect(ses.mails.slice(mails).map((mail) => mail.to)).toEqual([[BUYER]])
  })
})

describe('goods of two revisions of one product in one shipment', () => {
  const past = (sql: string) => admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; ${sql}; END $$`)
  const copy = (table: string, from: string, other: Record<string, string>) =>
    past(`INSERT INTO "${table}" SELECT * FROM jsonb_populate_record(NULL::"${table}", (SELECT to_jsonb(one) || '${JSON.stringify(other)}'::jsonb FROM "${table}" one WHERE one.id = '${from}'))`)

  it('each paper is judged by the revision its goods were made to: the one taken back is replaced, the other stays; a PDF that is right for the other goods stands for them', async () => {
    const [sb] = await admin<{ partyId: string; companyId: string; lineId: string; workOrderId: string; styleId: string }>(
      `SELECT s."partyId", s."companyId", l.id AS "lineId", w.id AS "workOrderId", w."styleId" FROM "Shipment" s JOIN "ShipmentLine" l ON l."shipmentId" = s.id JOIN "WorkOrder" w ON w.id = l."workOrderId" WHERE s.id = $1`,
      [S.sb],
    )
    const paper = async (body: Buffer) => (await admin<{ id: string; documentId: string }>(`SELECT id, "recordId" AS "documentId" FROM "StoredFile" WHERE sha256 = $1 AND "recordType" = 'ComplianceDocument'`, [sha(body)]))[0]!
    const [first, second] = [await paper(BODY.jkt2DocR1), await paper(BODY.jkt2DocR2)]
    const [rev2] = await admin<{ id: string }>(`SELECT id FROM "StyleRevision" WHERE "styleId" = $1 AND revision = 2`, [sb!.styleId])
    const [copied] = await admin<{ id: string }>(`SELECT id FROM "StoredFile" WHERE "recordType" = 'Shipment' AND "recordId" = $1 AND sha256 = $2`, [S.sb, sha(BODY.jkt2DocR1)])
    const made = { order: newId(), line: newId(), onIt: newId(), sameElsewhere: newId() }
    const linkId = newId()
    const link = mintLinkToken({ tenantId: A.tenant, partyId: sb!.partyId, linkId })
    await admin(`INSERT INTO "OneOffLink" (id, "tenantId", "companyId", "partyId", purpose, "recordType", "recordId", "tokenHash", email, "expiresAt", "maxUses", "createdById") VALUES ($1, $2, $3, $4, 'DOCUMENT_VIEW', 'Shipment', $5, $6, 'made.up@example.com', $7, 100, $8)`, [linkId, A.tenant, sb!.companyId, sb!.partyId, S.sb, linkTokenHash(link.value), new Date(clock.now().getTime() + DAY), SYSTEM_ACTOR_ID])
    /** The declarations on the customer's page: whose PDF it is, and whether it still counts. */
    const page = async () =>
      ((await asLink(link.value, 'GET', '/shipping/link/documents')).json().documents as Json[])
        .filter((document) => document.kind === 'DECLARATION_OF_CONFORMITY')
        .map((document) => [document.sha256 === sha(BODY.jkt2DocR1) ? 'first' : 'second', document.replacedOn === null ? 'counts' : 'replaced'])
        .sort()
    try {
      await copy('WorkOrder', sb!.workOrderId, { id: made.order, number: `SEED-WO-R2-${run}`, batchNumber: `SEED-BATCH-R2-${run}`, styleRevisionId: rev2!.id })
      await copy('ShipmentLine', sb!.lineId, { id: made.line, workOrderId: made.order })
      await copy('StoredFile', copied!.id, { id: made.onIt, sha256: sha(BODY.jkt2DocR2), sourceFileId: second.id, storageKey: `seed-second-${run}` })
      expect(await page()).toEqual([['first', 'counts'], ['second', 'counts']])
      await past(`UPDATE "StoredFile" SET status = 'REMOVED' WHERE id = '${first.id}'`)
      expect(await page()).toEqual([['first', 'replaced'], ['second', 'counts']])
      // The two were swapped: that very PDF is the right one of the second revision. Goods of it are here, so it counts for them.
      await past(`UPDATE "StoredFile" SET status = 'REMOVED' WHERE id = '${second.id}'`)
      await copy('StoredFile', first.id, { id: made.sameElsewhere, recordId: second.documentId, status: 'AVAILABLE', storageKey: `seed-same-${run}` })
      expect(await page()).toEqual([['first', 'counts'], ['second', 'replaced']])
      // Without those goods it is right for another shipment, and not for this one.
      await past(`DELETE FROM "ShipmentLine" WHERE id = '${made.line}'`)
      expect((await page())[0]).toEqual(['first', 'replaced'])
    } finally {
      await past(`DELETE FROM "ShipmentLine" WHERE id = '${made.line}'; DELETE FROM "WorkOrder" WHERE id = '${made.order}'; DELETE FROM "StoredFile" WHERE id IN ('${made.onIt}', '${made.sameElsewhere}'); DELETE FROM "OneOffLink" WHERE id = '${linkId}'; UPDATE "StoredFile" SET status = 'AVAILABLE' WHERE id IN ('${first.id}', '${second.id}')`)
    }
  })
})

describe('a wrong paper is taken back after it was copied onto a shipment', () => {
  const paperOf = async () => (await admin<{ id: string; documentId: string }>(`SELECT f.id, f."recordId" AS "documentId" FROM "StoredFile" f WHERE f.sha256 = $1 AND f."recordType" = 'ComplianceDocument'`, [sha(BODY.jkt3DocIt)]))[0]!
  const copyStatus = async () => (await admin<{ status: string }>(`SELECT status::text AS status FROM "StoredFile" WHERE "sourceFileId" = $1 AND "recordType" = 'Shipment' AND "recordId" = $2`, [(await paperOf()).id, sh2()])).map((row) => row.status)
  const press = async (session: string, act: string) => {
    const paper = await paperOf()
    return ok(session, 'POST', `/product/styles/${seedA.quality.serialStyleId}/compliance/documents/${paper.documentId}/files/${paper.id}/${act}`)
  }
  const setStatus = (status: string) => admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "Shipment" SET status = '${status}' WHERE id = '${sh2()}'; END $$`)

  it('what has left keeps its copy, and the answer says which shipment and how many pieces; without the right to shipments only how many', async () => {
    const [{ number, pieces }] = (await admin<{ number: string; pieces: number }>(
      `SELECT s.number, (SELECT sum(l.quantity)::int FROM "ShipmentLine" l JOIN "WorkOrder" w ON w.id = l."workOrderId" WHERE l."shipmentId" = s.id AND w."styleId" = $2) AS pieces FROM "Shipment" s WHERE s.id = $1`,
      [sh2(), seedA.quality.serialStyleId],
    )) as [{ number: string; pieces: number }]
    expect(await copyStatus()).toEqual(['AVAILABLE'])
    expect((await press('qualityShips', 'take-back')).wentOut).toEqual({ shipments: [{ id: sh2(), number, pieces }], others: 0 })
    expect(await copyStatus()).toEqual(['AVAILABLE'])
    expect((await press('qualityShips', 'put-back')).wentOut).toBeNull()
    expect((await press('quality', 'take-back')).wentOut).toEqual({ shipments: [], others: 1 })
    await press('quality', 'put-back')
  })

  it('off a shipment that is still here the copy goes with it, and comes back with it', async () => {
    const [before] = await admin<{ status: string }>(`SELECT status::text AS status FROM "Shipment" WHERE id = $1`, [sh2()])
    await setStatus('PACKED')
    try {
      expect((await press('quality', 'take-back')).wentOut).toEqual({ shipments: [], others: 0 })
      expect(await copyStatus()).toEqual(['REMOVED'])
      expect(await admin(`SELECT count(*)::int AS n FROM "AuditLog" WHERE action = 'shipping.wrongPaperOff' AND "recordId" = $1`, [sh2()])).toEqual([{ n: 1 }])
      await press('quality', 'put-back')
      expect(await copyStatus()).toEqual(['AVAILABLE'])
    } finally {
      await setStatus(before!.status)
    }
  })

  it('goods in our own warehouse are here: the wrong copy goes off them; once they were sent on it stays', async () => {
    const [shipment] = await admin<{ status: string; companyId: string; siteId: string; partyId: string }>(`SELECT status::text AS status, "companyId", "siteId", "partyId" FROM "Shipment" WHERE id = $1`, [sh2()])
    const leg = (sentOn: boolean) =>
      admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica;
        DELETE FROM "ShipmentWarehouseLeg" WHERE "shipmentId" = '${sh2()}';
        INSERT INTO "ShipmentWarehouseLeg" (id, "tenantId", "companyId", "siteId", "partyId", "shipmentId", "warehouseSiteId", "arrivedAt", "forwardedAt") VALUES (gen_random_uuid(), '${A.tenant}', '${shipment!.companyId}', '${shipment!.siteId}', '${shipment!.partyId}', '${sh2()}', '${shipment!.siteId}', now(), ${sentOn ? 'now()' : 'NULL'});
        UPDATE "Shipment" SET status = 'SHIPPED' WHERE id = '${sh2()}'; END $$`)
    try {
      await leg(false)
      expect((await press('qualityShips', 'take-back')).wentOut).toEqual({ shipments: [], others: 0 })
      expect(await copyStatus()).toEqual(['REMOVED'])
      expect((await press('quality', 'put-back')).inForce).toBe(true)
      expect(await copyStatus()).toEqual(['AVAILABLE'])
      await leg(true)
      expect((await press('qualityShips', 'take-back')).wentOut!.shipments).toHaveLength(1)
      expect(await copyStatus()).toEqual(['AVAILABLE'])
      await press('quality', 'put-back')
    } finally {
      await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; DELETE FROM "ShipmentWarehouseLeg" WHERE "shipmentId" = '${sh2()}'; END $$`)
      await setStatus(shipment!.status)
    }
  })

  it('the same content in force keeps the copy; put back while a newer signed paper is in force it is an older version, and no copy comes back', async () => {
    const [before] = await admin<{ status: string }>(`SELECT status::text AS status FROM "Shipment" WHERE id = $1`, [sh2()])
    const paper = await paperOf()
    // Another signed file on the same document: `content` null = the very same content, else a newer right paper.
    const add = async (content: string | null) => {
      const [{ id }] = (await admin<{ id: string }>(`SELECT gen_random_uuid()::text AS id`)) as [{ id: string }]
      const columns = (await admin<{ name: string }>(`SELECT column_name AS name FROM information_schema.columns WHERE table_name = 'StoredFile' AND is_generated = 'NEVER' AND column_name NOT IN ('id', 'sha256', 'createdAt', 'storageKey', 'seriesId', 'sourceFileId', 'status')`)).map((row) => `"${row.name}"`).join(', ')
      await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica;
        INSERT INTO "StoredFile" (id, status, sha256, "createdAt", "storageKey", ${columns}) SELECT '${id}', 'AVAILABLE', ${content ? `'${sha(Buffer.from(content))}'` : 'sha256'}, "createdAt" + interval '1 hour', "storageKey" || '-${id}', ${columns} FROM "StoredFile" WHERE id = '${paper.id}'; END $$`)
      return id
    }
    const drop = (id: string) => admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; DELETE FROM "StoredFile" WHERE id = '${id}'; END $$`)
    const files = `/product/styles/${seedA.quality.serialStyleId}/compliance/documents/${paper.documentId}/files/${paper.id}`
    const copies = async () => (await admin<{ status: string }>(`SELECT status::text AS status FROM "StoredFile" WHERE "sourceFileId" = $1 AND "recordType" = 'Shipment' AND "recordId" = $2`, [paper.id, sh2()])).map((row) => row.status)
    await setStatus('PACKED')
    try {
      const same = await add(null)
      await ok('quality', 'POST', `${files}/take-back`)
      expect(await copies()).toEqual(['AVAILABLE'])
      await ok('quality', 'POST', `${files}/put-back`)
      await drop(same)

      await ok('quality', 'POST', `${files}/take-back`)
      expect(await copies()).toEqual(['REMOVED'])
      const right = await add('a newer right paper')
      expect((await ok('quality', 'POST', `${files}/put-back`)).inForce).toBe(false)
      expect(await copies()).toEqual(['REMOVED'])
      await drop(right)
    } finally {
      await setStatus(before!.status)
    }
  })

  it('a new version takes the place of the one before on a shipment that is here, also one put on by hand; taken back, the one before comes back', async () => {
    const [before] = await admin<{ status: string }>(`SELECT status::text AS status FROM "Shipment" WHERE id = $1`, [sh2()])
    const paper = await paperOf()
    const base = `/product/styles/${seedA.quality.serialStyleId}/compliance/documents/${paper.documentId}/files`
    const statusOf = async (sha256: string) => (await admin<{ status: string }>(`SELECT status::text AS status FROM "StoredFile" WHERE sha256 = $1 AND "recordType" = 'Shipment' AND "recordId" = $2 ORDER BY id`, [sha256, sh2()])).map((row) => row.status)
    // The paper is in force and on the shipment once, as somebody who uploaded the PDF there by hand leaves it: it has no source.
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica;
      UPDATE "StoredFile" SET status = 'AVAILABLE' WHERE id = '${paper.id}';
      UPDATE "StoredFile" SET status = 'AVAILABLE', "sourceFileId" = NULL WHERE sha256 = '${sha(BODY.jkt3DocIt)}' AND "recordType" = 'Shipment' AND "recordId" = '${sh2()}'; END $$`)
    await setStatus('PACKED')
    try {
      const body = pdf('a new version of the declaration')
      const [document] = await admin<{ kind: string; language: string; revision: number }>(`SELECT kind::text AS kind, language, revision FROM "ComplianceDocument" WHERE id = $1`, [paper.documentId])
      const [{ id: revisionId }] = (await admin<{ id: string }>(`SELECT id FROM "StyleRevision" WHERE "styleId" = $1 AND revision = $2`, [seedA.quality.serialStyleId, document!.revision])) as [{ id: string }]
      const announced = await ok('quality', 'POST', `/product/styles/${seedA.quality.serialStyleId}/compliance/documents`, { revisionId, kind: document!.kind, language: document!.language, originalName: 'new-version.pdf', contentType: 'application/pdf', sizeBytes: body.length, sha256: sha(body) }, 201)
      expect(announced.document.id).toBe(paper.documentId)
      expect((await app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: body })).statusCode).toBe(200)
      const done = await ok('quality', 'POST', `${base}/${announced.file.id}/complete`)
      expect(done.wentOut).toEqual({ shipments: [], others: 0 })
      expect(await statusOf(sha(BODY.jkt3DocIt))).toEqual(['REMOVED'])
      expect((await ok('quality', 'POST', `${base}/${announced.file.id}/take-back`)).inForce).toBe(false)
      expect(await statusOf(sha(BODY.jkt3DocIt))).toEqual(['AVAILABLE'])
      // Put back again: the one before goes off again, so that nobody reads two.
      expect((await ok('quality', 'POST', `${base}/${announced.file.id}/put-back`)).inForce).toBe(true)
      expect(await statusOf(sha(BODY.jkt3DocIt))).toEqual(['REMOVED'])
    } finally {
      await setStatus(before!.status)
    }
  })

  it('an attach that meets a take-back waits for it, and puts nothing on that is no paper any more', async () => {
    const [before] = await admin<{ status: string }>(`SELECT status::text AS status FROM "Shipment" WHERE id = $1`, [sh2()])
    // The paper in force now, and no copy of it on the shipment: the attach would put it on.
    const [paper] = await admin<{ id: string; sha256: string }>(`SELECT id, sha256 FROM "StoredFile" WHERE "recordType" = 'ComplianceDocument' AND "recordId" = $1 AND status = 'AVAILABLE' ORDER BY "createdAt" DESC, id DESC LIMIT 1`, [(await paperOf()).documentId])
    const onIt = async () => (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "StoredFile" WHERE sha256 = $1 AND "recordType" = 'Shipment' AND "recordId" = $2 AND status = 'AVAILABLE'`, [paper!.sha256, sh2()]))[0]!.n
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; DELETE FROM "StoredFile" WHERE sha256 = '${paper!.sha256}' AND "recordType" = 'Shipment'; END $$`)
    await setStatus('PACKED')
    let release: () => void = () => undefined
    const released = new Promise<void>((resolve) => (release = resolve))
    try {
      // A take-back that has the paper and is not finished yet.
      let has: () => void = () => undefined
      const taken = new Promise<void>((resolve) => (has = resolve))
      const back = command(system(), { name: 'test.takeBack', input: {} }, async (tools) => {
        await tools.tx.storedFile.update({ where: { id: paper!.id }, data: { status: 'REMOVED' }, select: { id: true } })
        tools.audit({ recordType: 'StoredFile', recordId: paper!.id, after: { status: 'REMOVED' } })
        has()
        await released
        return {}
      })
      await taken
      let done = false
      const attach = call('warehouse', 'POST', `${documentsUrl(sh2())}/attach`, {}).then((answer) => ((done = true), answer))
      await new Promise((resolve) => setTimeout(resolve, 2_500))
      expect(done, 'it waits for the take-back').toBe(false)
      release()
      await back
      const answer = await attach
      expect(answer.statusCode, answer.body).toBeLessThan(500)
      expect(await onIt()).toBe(0)
      await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "StoredFile" SET status = 'AVAILABLE' WHERE id = '${paper!.id}'; END $$`)
      await call('warehouse', 'POST', `${documentsUrl(sh2())}/attach`, {})
      expect(await onIt()).toBe(1)
    } finally {
      release()
      await setStatus(before!.status)
    }
  })
})

describe('goods that leave our own warehouse', () => {
  const RIGHT = pdf('SEED-JKT-03 DoC r1 it, the right one')
  const past = (sql: string) => admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; ${sql}; END $$`)
  /** The declarations on the shipment that its link shows: the wrong one, the right one. */
  const shown = async () => (await admin<{ sha256: string }>(`SELECT sha256 FROM "StoredFile" WHERE "recordType" = 'Shipment' AND "recordId" = $1 AND status = 'AVAILABLE' AND sha256 = ANY ($2::text[])`, [sh2(), [sha(BODY.jkt3DocIt), sha(RIGHT)]])).map((row) => (row.sha256 === sha(RIGHT) ? 'RIGHT' : 'WRONG')).sort()
  const left = (type: string) => shipDocumentsHandler({ files: () => files, email: () => email, clock }).handle({ eventId: newId(), type, version: 1, tenantId: A.tenant, payload: { shipmentId: sh2(), number: 'SEED' } } as never, { caller: system(), attempt: 1 })

  it('a wrong paper taken back while they lie there goes off them; the right one is put on when they leave, on the link the customer has, without a second mail', async () => {
    const [shipment] = await admin<{ status: string; companyId: string; siteId: string; partyId: string }>(`SELECT status::text AS status, "companyId", "siteId", "partyId" FROM "Shipment" WHERE id = $1`, [sh2()])
    const [paper] = await admin<{ id: string; documentId: string }>(`SELECT id, "recordId" AS "documentId" FROM "StoredFile" WHERE sha256 = $1 AND "recordType" = 'ComplianceDocument'`, [sha(BODY.jkt3DocIt)])
    const press = (act: string) => ok('quality', 'POST', `/product/styles/${seedA.quality.serialStyleId}/compliance/documents/${paper!.documentId}/files/${paper!.id}/${act}`)
    const place = `'${A.tenant}', '${shipment!.companyId}', '${shipment!.siteId}', '${shipment!.partyId}', '${sh2()}', '${shipment!.siteId}'`
    // It begins with this one paper in force and no copy of another version, whatever was filed before.
    await past(`DELETE FROM "StoredFile" WHERE "recordType" = 'Shipment' AND "recordId" = '${sh2()}' AND sha256 IN (SELECT sha256 FROM "StoredFile" WHERE "recordType" = 'ComplianceDocument' AND "recordId" = '${paper!.documentId}'); UPDATE "StoredFile" SET status = CASE WHEN id = '${paper!.id}' THEN 'AVAILABLE' ELSE 'REMOVED' END::"FileStatus" WHERE "recordType" = 'ComplianceDocument' AND "recordId" = '${paper!.documentId}'`)
    try {
      await past(`INSERT INTO "ShipmentWarehouseLeg" (id, "tenantId", "companyId", "siteId", "partyId", "shipmentId", "warehouseSiteId", "arrivedAt") VALUES (gen_random_uuid(), ${place}, now()); UPDATE "Shipment" SET status = 'SHIPPED' WHERE id = '${sh2()}'`)
      // The wrong one is on the goods, as it was put on when they left the factory.
      await left('shipment.forwarded')
      expect(await shown()).toEqual(['WRONG'])
      const mails = ses.mails.length
      await press('take-back')
      expect(await shown()).toEqual([])
      await uploadDoc(seedA.quality.serialStyleId, seedA.quality.serialRevisionId, 'DECLARATION_OF_CONFORMITY', 'it', RIGHT)
      await left('shipment.forwarded')
      expect(await shown()).toEqual(['RIGHT'])
      // Pieces that follow on their own bring no second one.
      await left('shipment.part_sent')
      expect(await shown()).toEqual(['RIGHT'])
      expect(ses.mails.length).toBe(mails)

      // One piece went on by itself: the paper travelled with it, so its copy stays when that paper is taken back.
      const part = newId()
      await past(`INSERT INTO "ShipmentWarehousePart" (id, "tenantId", "companyId", "siteId", "partyId", "shipmentId", "warehouseSiteId", seq, pieces, "shipTo", "transportBy", packages, "grossWeightKg", "sentAt", "sentById", "updatedAt") VALUES ('${part}', ${place}, 1, 1, '{}', 'SENDER', 1, 1, now(), gen_random_uuid(), now())`)
      await past(`INSERT INTO "ShipmentWarehousePartLine" (id, "tenantId", "siteId", "partyId", "shipmentId", "partId", "shipmentLineId", quantity) SELECT gen_random_uuid(), "tenantId", '${shipment!.siteId}', '${shipment!.partyId}', "shipmentId", '${part}', id, 1 FROM "ShipmentLine" WHERE "shipmentId" = '${sh2()}' ORDER BY id LIMIT 1`)
      const [right] = await admin<{ id: string; documentId: string }>(`SELECT id, "recordId" AS "documentId" FROM "StoredFile" WHERE sha256 = $1 AND "recordType" = 'ComplianceDocument'`, [sha(RIGHT)])
      const wentOut = await ok('qualityShips', 'POST', `/product/styles/${seedA.quality.serialStyleId}/compliance/documents/${right!.documentId}/files/${right!.id}/take-back`)
      expect(await shown()).toEqual(['RIGHT'])
      // Of the pieces on it one went out: that is the number somebody tells the customer.
      expect((await admin<{ n: number }>(`SELECT sum(quantity)::int AS n FROM "ShipmentLine" WHERE "shipmentId" = $1`, [sh2()]))[0]!.n).toBeGreaterThan(1)
      expect(wentOut.wentOut.shipments.map((row: Json) => row.pieces)).toEqual([1])
      // The customer's page keeps it, and says that it counts no more; what is in force stands before it.
      const linkId = newId()
      const link = mintLinkToken({ tenantId: A.tenant, partyId: shipment!.partyId, linkId })
      await admin(`INSERT INTO "OneOffLink" (id, "tenantId", "companyId", "partyId", purpose, "recordType", "recordId", "tokenHash", email, "expiresAt", "maxUses", "createdById") VALUES ($1, $2, $3, $4, 'DOCUMENT_VIEW', 'Shipment', $5, $6, 'made.up@example.com', $7, 100, $8)`, [linkId, A.tenant, shipment!.companyId, shipment!.partyId, sh2(), linkTokenHash(link.value), new Date(clock.now().getTime() + 30 * DAY), SYSTEM_ACTOR_ID])
      const page = (await asLink(link.value, 'GET', '/shipping/link/documents')).json().documents as Json[]
      const old = page.filter((document) => document.replacedOn !== null)
      expect(old).toEqual([expect.objectContaining({ kind: 'DECLARATION_OF_CONFORMITY', language: 'it', sha256: sha(RIGHT), replacedOn: expect.stringMatching(/^\d{4}-\d\d-\d\d$/), title: expect.stringContaining('EU Declaration of Conformity') })])
      expect(page.at(-1)).toEqual(old[0])

      // While no right one is in force nothing is put on; once it is filed it stands on the page of who has the wrong one, before it, without a mail.
      const NEW = pdf('SEED-JKT-03 DoC r1 it, right at last')
      const posted = ses.mails.length
      const papers = async () => (await asLink(link.value, 'GET', '/shipping/link/documents')).json().documents.filter((document: Json) => document.kind === 'DECLARATION_OF_CONFORMITY').map((document: Json) => [document.sha256 === sha(NEW) ? 'NEW' : 'OLD', document.replacedOn === null])
      const filed = async (type: string) => {
        const [event] = await admin<{ id: string; payload: Json }>(`SELECT id, payload FROM "OutboxEvent" WHERE type = $1 AND payload->>'styleId' = $2 ORDER BY "occurredAt" DESC LIMIT 1`, [type, seedA.quality.serialStyleId])
        await shipDocumentsHandler({ files: () => files, email: () => email, clock }).handle({ eventId: event!.id, type, version: 1, tenantId: A.tenant, payload: event!.payload } as never, { caller: system(), attempt: 1 })
      }
      await filed('style.compliance_document_taken_back')
      expect(await papers()).toEqual([['OLD', false]])
      // The wrong one was of another language, for want of the order's own; the right one comes in Italian: it stands there all the same.
      await past(`UPDATE "ComplianceDocument" SET language = 'fr' WHERE id = '${right!.documentId}'`)
      await uploadDoc(seedA.quality.serialStyleId, seedA.quality.serialRevisionId, 'DECLARATION_OF_CONFORMITY', 'it', NEW)
      for (let again = 0; again < 2; again++) await filed('style.compliance_document_replaced')
      expect(await papers()).toEqual([['NEW', true], ['OLD', false]])
      expect(ses.mails.length).toBe(posted)

      // One shipment whose files can not be read stops none of the others; the job says that one is left.
      const others = (await admin<{ id: string }>(`SELECT id FROM "Shipment" WHERE "tenantId" = $1 AND status IN ('SHIPPED', 'DELIVERED') AND id <> $2 ORDER BY id LIMIT 2`, [A.tenant, sh2()])).map((row) => row.id)
      expect(others.length).toBeGreaterThan(0)
      for (const other of others) await past(`INSERT INTO "StoredFile" SELECT * FROM jsonb_populate_record(NULL::"StoredFile", (SELECT to_jsonb(f) || jsonb_build_object('id', gen_random_uuid(), 'recordId', '${other}', 'storageKey', f."storageKey" || '${other}') FROM "StoredFile" f WHERE "recordType" = 'Shipment' AND "recordId" = '${sh2()}' AND sha256 = '${sha(RIGHT)}' LIMIT 1))`)
      const [first, ...rest] = [...others, sh2()].sort()
      const reached: string[] = []
      const job = putRightPaperOn(files, system(), { styleId: seedA.quality.serialStyleId, kind: 'DECLARATION_OF_CONFORMITY', revision: 1 }, newId(), async (_files, _caller, shipment) => {
        if (shipment.id === first) throw new Error('unreadable')
        reached.push(shipment.id)
        return { attached: 1, retained: 0, copies: [] }
      })
      await expect(job).rejects.toThrow(/not on 1 shipment/)
      expect(reached).toEqual(rest)
    } finally {
      await past(`DELETE FROM "ShipmentWarehousePart" WHERE "shipmentId" = '${sh2()}'; DELETE FROM "ShipmentWarehouseLeg" WHERE "shipmentId" = '${sh2()}'; UPDATE "Shipment" SET status = '${shipment!.status}' WHERE id = '${sh2()}'`)
    }
  })
})

describe('no mail can carry the link', () => {
  const tasks = () => admin<{ status: string; title: string; description: string; who: string | null }>(`SELECT t.status::text AS status, t.title, t.description, u."displayName" AS who FROM "Task" t LEFT JOIN "User" u ON u.id = t."assigneeId" WHERE t."recordType" = 'Shipment' AND t."recordId" = $1 ORDER BY t."createdAt"`, [sh2()])
  const mailOff = (off: boolean) => admin(`UPDATE "EmailIdentity" SET status = $1::"EmailIdentityStatus" WHERE "companyId" = (SELECT "companyId" FROM "Shipment" WHERE id = $2) AND status::text = $3`, [off ? 'DISABLED' : 'ACTIVE', sh2(), off ? 'ACTIVE' : 'DISABLED'])

  it('tells who marked the goods handed over, once, instead of failing where nobody looks', async () => {
    await mailOff(true)
    // The one of the warehouse who pressed "Mark handed over", with a role that keeps tasks.
    const { actorId } = SESSIONS.warehouse as { actorId: string }
    const role = newId()
    await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status, locale) VALUES ($1, $2, 'walter.warehouse@example.com', 'Walter Warehouse', 'ACTIVE', 'en')`, [actorId, A.tenant])
    await admin(`INSERT INTO "Role" (id, "tenantId", key, name, audience, permissions) VALUES ($1, $2, 'made_up_warehouse', 'Made up', 'OFFICE', '{home.view,tasks.manage,threads.read,shipping.view,shipping.manage}')`, [role, A.tenant])
    await admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "validFrom") VALUES ($1, $2, $3, $4, true, now() - interval '1 day')`, [newId(), A.tenant, actorId, role])
    // As when it left: no link was made yet.
    await admin(`UPDATE "OneOffLink" SET "revokedAt" = now(), "revokedById" = $2 WHERE "recordId" = $1 AND "revokedAt" IS NULL`, [sh2(), SYSTEM_ACTOR_ID])
    const mails = ses.mails.length
    await shipped(sh2())
    await shipped(sh2())
    expect(await tasks()).toEqual([expect.objectContaining({ status: 'OPEN', who: 'Walter Warehouse', title: expect.stringMatching(/^Give the customer the link to the papers: SEED-SH-/), description: expect.stringMatching(/WhatsApp\. The tracking link did not go either: send it from the same shipment/) })])
    expect(ses.mails.length).toBe(mails)
  })

  it('makes the link for the office to give: answered once, kept nowhere, opens the papers, and the task is done', async () => {
    const key = newId()
    const press = () => call('warehouse', 'POST', `${documentsUrl(sh2())}/link`, { expiresInDays: 30 }, { 'idempotency-key': key })
    const made = await press()
    expect(made.statusCode, made.body).toBe(201)
    const [link] = made.json().links
    expect(link).toMatchObject({ email: BUYER, delivery: 'BY_HAND', outboundId: null, url: expect.stringContaining(`${WEB_ORIGIN}/l#token=`) })
    const token = decodeURIComponent(link.url.split('#token=')[1])
    expect((await asLink(token, 'GET', '/shipping/link/documents')).statusCode).toBe(200)
    expect((await tasks()).map((task) => task.status)).toEqual(['DONE'])
    // The same press again (a lost answer): no second link, and the link is in no answer any more.
    const again = (await press()).json().links
    expect(again).toEqual([expect.objectContaining({ linkId: link.linkId, url: null })])
    const secret = token.split('.').at(-1)!
    for (const [table, column] of [['AuditLog', 'after::text'], ['OutboxEvent', 'payload::text'], ['IdempotencyReceipt', 'response::text'], ['OneOffLink', 'note'], ['Task', 'description']] as const)
      expect(await admin(`SELECT count(*)::int AS n FROM "${table}" WHERE ${column} LIKE $1`, [`%${secret}%`]), table).toEqual([{ n: 0 }])
  })

  it('makes one link for a customer nobody of whom has an address, and only who may manage shipping makes it', async () => {
    await mailOff(false)
    await admin(`UPDATE "PartyContact" SET status = 'ARCHIVED' WHERE "partyId" = $1`, [A.P1])
    const [link] = (await ok('warehouse', 'POST', `${documentsUrl(sh2())}/link`, {}, 201)).links
    expect(link).toMatchObject({ email: null, delivery: 'BY_HAND', url: expect.stringContaining('#token=') })
    expect((await call('viewer', 'POST', `${documentsUrl(sh2())}/link`, {})).statusCode).toBe(403)
    const token = decodeURIComponent(link.url.split('#token=')[1])
    expect((await asLink(token, 'GET', '/shipping/link/documents')).statusCode).toBe(200)
    // Somebody has an address now and gets the papers by mail: the link that named nobody ends.
    await admin(`UPDATE "PartyContact" SET status = 'ACTIVE' WHERE "partyId" = $1`, [A.P1])
    const [mailed] = (await ok('warehouse', 'POST', `${documentsUrl(sh2())}/link`, {}, 201)).links
    expect(mailed).toMatchObject({ email: BUYER, delivery: 'SENT', url: null })
    expect((await asLink(token, 'GET', '/shipping/link/documents')).statusCode).toBe(404)
  })
})
