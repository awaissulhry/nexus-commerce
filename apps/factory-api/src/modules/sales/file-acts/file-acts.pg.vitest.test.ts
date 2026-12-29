import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { FACTORY_PERMISSIONS } from '@nexus/factory-domain/auth/permissions/catalogue'
import { newId } from '@nexus/factory-domain/core/ids'
import { can, type Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedFiles } from '../../../../../../packages/factory-db/seed/files'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduction } from '../../../../../../packages/factory-db/seed/production'
import { seed as seedShipping } from '../../../../../../packages/factory-db/seed/shipping'
import { seedFile } from '../../../../../../packages/factory-db/src/seed-files'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { SYSTEM_ACTOR_ID, testAuthenticator } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Browser, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { useScanner } from '../../../platform/files/scan/service'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { findMarkers, markersOf, productionTwoBrands, twoBrandIds, twoBrandSessions, type Marker, type ProductionTwoBrands } from '../../production/testing/two-brands'
import { callerFor } from '../../../core/command'
import { fanOut, ruleContext } from '../../../platform/notifications/fan-out'
import { systemContext } from '../../../platform/outbox/system'
import { orderChangeNotes } from '../orders/change-notes'
import { FILE_ACT_REFUSALS } from './rules'
import { ZIP_EMPTY_WORDS } from '../orders/files-zip'
import { useServerClock } from '../../../core/time'

/**
 * s3-files (owner round 2026-12-17, Session 3 PR 1, N11 / N31; contract § 8) — files like Gmail on an order's files, through the real
 * app on the local stack: the seeds up to shipping, the production two-brand harness (Brand Alpha = the seeds' customer P1, Brand Beta
 * = the threads' second brand), both portals on, each brand's buyer signed in by code. On Alpha's order: the factory's file shared with
 * Alpha, an office-only file, and Alpha's own file (uploaded from Alpha's portal). The brand wall on every new route, the customer's own
 * file only (D2), Remove hiding the file from every list (both doors, the zip, the generic list, the download) and Put back bringing it
 * back, the quiet lines (none for an office-only file), the person's Delete of a removed file refused, the bytes kept, and an office
 * upload named like a price paper born priced. The review's rules (./rules.ts): a file the factory removed is put back by the factory
 * only, no new version from the portal while uploads from outside are closed, nothing changes on a closed or cancelled order. Every
 * name is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/sales/file-acts/file-acts`.
 *
 * nr-file-acts (next round 2026-12-18, A2; the last describe): each portal act is ONE command — the file, the system's row, the
 * person's own row (written as them), after the print the change for the office and the floor, and the quiet line commit together
 * (one requestId, one Idempotency-Key, one source), and a failure inside leaves the file as it was with no row at all.
 */

let h: Harness
let officeApp: FastifyInstance
let w: ProductionTwoBrands
let tenant: TestTenant
const NS = 's3-file-acts'
const ids = twoBrandIds(NS)
const T = ids.tenantId
const companyA = seedUuid(NS, 'company:A')
const OFFICE_PERMISSIONS = FACTORY_PERMISSIONS.all.filter((definition) => definition.link === undefined && definition.partner === undefined).map((definition) => definition.name) as Permission[]
const SESSIONS = twoBrandSessions(T, ids.a, ids.b, OFFICE_PERMISSIONS)

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]

const people = { alpha: 'ada.buyer@s3files-alpha.example.com', beta: 'bea.buyer@s3files-beta.example.com' }
const browsers = {} as Record<keyof typeof people, Browser>
const seenByB: { url: string; body: unknown }[] = []
let aMarkers: Marker[] = []
const files = { factory: '', officeOnly: '', own: '' }

async function partnerPerson(email: string, partyId: string, roleKeys: string[]): Promise<void> {
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
    const id = newId()
    await client.user.create({ data: { id, email, displayName: email.split('@')[0]!, locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind: 'CUSTOMER' }, select: { id: true } })
    for (const roleKey of roleKeys) {
      const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: T, key: roleKey } }, select: { id: true } })
      await client.roleAssignment.create({ data: { id: newId(), userId: id, roleId: role.id, allCompanies: true, partyIds: [partyId], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
    }
  })
}

async function signedIn(email: string): Promise<Browser> {
  const browser = await portalBrowser(h)
  h.clock.advance(61_000)
  expect((await browser.post('/portal/signin/start', { tenant: NS, company: 'SCA', email })).status).toBe(200)
  await h.auth.settled()
  const answer = await browser.post('/portal/signin/code', { tenant: NS, company: 'SCA', email, code: mailedCode(h, email)!.code })
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  const terms = await browser.get('/portal/terms?locale=en')
  expect((await browser.post('/portal/first-visit', { noticeId: terms.body.notice.id, noticeLocale: terms.body.notice.locale, sha256: terms.body.notice.sha256 })).status).toBe(200)
  return browser
}

const refusalOf = (body: Json): Json => {
  const { requestId: _requestId, ...error } = (body.error ?? {}) as Json
  return error
}
const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')
const pdf = (text: string): Buffer => Buffer.from(`%PDF-1.4\n% made-up file of the s3-files test: ${text}\n%%EOF\n`)

async function get(who: keyof typeof people, url: string, status = 200): Promise<Json> {
  const answer = await browsers[who].get(url)
  if (who === 'beta') seenByB.push({ url, body: answer.body })
  expect(answer.status, `${who} ${url}: ${JSON.stringify(answer.body).slice(0, 400)}`).toBe(status)
  return answer.body as Json
}
const post = async (who: keyof typeof people, url: string, body: unknown = {}) => {
  const answer = await browsers[who].send('POST', url, body, { headers: { 'idempotency-key': `s3files-${newId()}` } })
  if (who === 'beta') seenByB.push({ url, body: answer.body })
  return answer
}
const office = async (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: unknown) => {
  const answer = await officeApp.inject({ method, url, headers: { 'x-test-session': 'office.all', ...(method === 'GET' ? {} : { 'idempotency-key': `s3files-${newId()}` }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
  return { status: answer.statusCode, body: answer.json() as Json }
}
const portalFiles = (orderId: string, removed = false) => `/portal/sales-orders/${orderId}/files${removed ? '?removed=true' : ''}`
const officeFiles = (orderId: string, removed = false) => `/sales/orders/${orderId}/files${removed ? '?removed=true' : ''}`
const everyFile = (answer: Json): Json[] => (answer.groups as Json[]).flatMap((group) => group.files as Json[])
const listed = (answer: Json): string[] => everyFile(answer).map((file) => file.id as string)
const quietLines = async (key: string, fileId: string): Promise<number> =>
  (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Message" WHERE "eventKey" = $1 AND "eventArgs"->>'fileId' = $2`, [key, fileId]))[0]!.n

let minute = 0
async function fileOn(recordType: string, recordId: string, originalName: string, sharedWith?: string): Promise<string> {
  const id = newId()
  const at = new Date(Date.now() - 60 * 60_000 + ++minute * 60_000)
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, (client) =>
    client.storedFile.create({
      data: seedFile(T, {
        id,
        companyId: companyA,
        recordType,
        recordId,
        kind: 'DOCUMENT',
        originalName,
        contentType: 'application/pdf',
        sizeBytes: 2048,
        storeAccountId: seedUuid(NS, 'files:account:r2'),
        storageKey: `t/${T}/c/${companyA}/2026/${newId()}`,
        status: 'AVAILABLE',
        availableAt: at,
        visibility: sharedWith ? ['OFFICE', 'PARTNER'] : ['OFFICE'],
        ...(sharedWith ? { partyId: sharedWith } : {}),
        createdAt: at,
        updatedAt: at,
      }),
      select: { id: true },
    }),
  )
  return id
}

beforeAll(async () => {
  h = await startHarness('s3_file_acts')
  h.clock.set(new Date())
  // ONE clock for both doors (as urgency-world, fix-pr-9): the office app and the portal app write their audit times on it, so "the newest
  // remove" of a file is the one done last.
  useServerClock(h.clock)
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedFiles({ db: h.database, namespace: NS })
  // end-check fix: the file store at test rates, as platform/threads/chat/testing/s3-world.ts and production/testing/urgency-world.ts
  // do. The seeded FAKE R2 account keeps the production bucket (10 calls, refilled on the server clock), and here the server clock is
  // the harness's, which stands still after the sign-ins: this file's store calls (uploads confirmed, zips read, a rename copied) used
  // the 10 up, and nr-file-acts' last one, the new version's confirm, was refused rate_limited: 503 "The file store is not available".
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider = 'R2'`, [T])
  await seedShipping({ db: h.database, namespace: NS })
  await seedProduction({ db: h.database, namespace: NS })
  await seedNumbering({ db: h.database, namespace: NS })
  tenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId })
    // A ready default sender (a FAKE mailbox): without one no portal sign-in code is mailed (auth-mail.ts canDeliver).
    const accountId = newId()
    await client.integrationAccount.create({ data: { id: accountId, provider: 'SES', code: 'ses-portal-s3f', label: 'Mail (fake)', mode: 'FAKE', rateLimitPerMinute: 6000, rateLimitBurst: 1000 } })
    const domain = `mail.${NS}.example.com`
    await client.emailIdentity.create({
      data: { id: newId(), companyId: companyA, kind: 'NOTIFICATION', domain, fromAddress: `noreply@${domain}`, displayName: 'Seed A', displayNamePolicy: 'COMPANY', replyDomain: `reply.${NS}.example.com`, accountId, verificationStatus: 'SUCCESS', dkimStatus: 'SUCCESS', isDefault: true },
    })
  })
  officeApp = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session']) as keyof typeof SESSIONS] ?? null) },
  )
  w = await productionTwoBrands({ db: h.db, database: h.database, app: officeApp, namespace: NS })
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    for (const partyId of [ids.a, ids.b]) {
      const settings = await client.portalSettings.findUnique({ where: { id: partyId }, select: { id: true, version: true } })
      if (settings) await client.portalSettings.update({ where: { id: partyId }, data: { portalOn: true, version: settings.version + 1 }, select: { id: true } })
      else await client.portalSettings.create({ data: { id: partyId, partyId, portalOn: true }, select: { id: true } })
    }
  })
  files.factory = await fileOn('SalesOrder', w.a.salesOrderId, 'T-S3F-A factory sheet.pdf', ids.a)
  files.officeOnly = await fileOn('SalesOrder', w.a.salesOrderId, 'T-S3F-A office notes.pdf')

  await portalWorld(h, tenant)
  freshGuard(h)
  await partnerPerson(people.alpha, ids.a, ['customer-buyer', 'partner-upload'])
  await partnerPerson(people.beta, ids.b, ['customer-buyer', 'partner-upload'])
  for (const person of Object.keys(people) as (keyof typeof people)[]) browsers[person] = await signedIn(people[person])

  // Alpha's own file: "Add a file…" from Alpha's portal (announce, the bytes, confirm).
  const bytes = pdf('alpha own')
  const announced = await post('alpha', portalFiles(w.a.salesOrderId), { originalName: 'T-S3F-A own logo.pdf', contentType: 'application/pdf', sizeBytes: bytes.length, sha256: sha(bytes), group: 'ORDER' })
  expect(announced.status, JSON.stringify(announced.body)).toBe(201)
  const put = await h.app.inject({ method: 'PUT', url: announced.body.upload.url, headers: announced.body.upload.headers, payload: bytes })
  expect(put.statusCode, put.body).toBeLessThan(300)
  expect((await post('alpha', `${portalFiles(w.a.salesOrderId)}/${announced.body.file.id}/complete`)).status).toBe(200)
  files.own = announced.body.file.id

  aMarkers = [
    ...(await markersOf(h.db, ids.a)),
    ...Object.values(files).map((text) => ({ label: 'A file id', text })),
    ...['T-S3F-A factory sheet.pdf', 'T-S3F-A office notes.pdf', 'T-S3F-A own logo.pdf'].map((text) => ({ label: 'A file', text })),
    { label: 'A order', text: w.a.salesOrderId },
  ]
}, 300_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useServerClock(undefined)
  useAbuseGuard(undefined)
  usePortalOptions({})
  await officeApp?.close()
  await h?.close()
})

describe('s3-files: files like Gmail on an order (contract § 8)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('both lists say who sent each file and what the reader may change (§ 4): the customer only its own files', async () => {
    const portal = everyFile(await get('alpha', portalFiles(w.a.salesOrderId)))
    const own = portal.find((file) => file.id === files.own)
    const factory = portal.find((file) => file.id === files.factory)
    expect(own).toMatchObject({ from: { type: 'SalesOrder', side: 'CUSTOMER' }, canChange: { rename: true, replace: true, remove: true } })
    expect(factory).toMatchObject({ from: { type: 'SalesOrder', side: 'FACTORY', name: 'The factory' }, canChange: { rename: false, replace: false, remove: false } })
    const officeRead = await office('GET', officeFiles(w.a.salesOrderId))
    expect(officeRead.status, JSON.stringify(officeRead.body).slice(0, 300)).toBe(200)
    const byId = new Map(everyFile(officeRead.body).map((file) => [file.id as string, file]))
    expect(byId.get(files.own)).toMatchObject({ from: { side: 'CUSTOMER' }, canChange: { remove: true } })
    expect(byId.get(files.factory)).toMatchObject({ from: { side: 'FACTORY' }, canChange: { rename: true, replace: true, remove: true } })
  })

  it('the brand wall: Beta gets 404 on Alpha’s file on every new route, word for word an unknown id; and on Alpha’s ?removed=true', async () => {
    const unknown = newId()
    const routes = [
      (fileId: string) => post('beta', `/portal/files/${fileId}/remove`, {}),
      (fileId: string) => post('beta', `/portal/files/${fileId}/put-back`, {}),
      (fileId: string) => post('beta', `/portal/files/${fileId}/rename`, { name: 'x.pdf' }),
      (fileId: string) => post('beta', `/portal/files/${fileId}/versions`, { originalName: 'x.pdf', contentType: 'application/pdf', sizeBytes: 10, sha256: 'a'.repeat(64) }),
      (fileId: string) => post('beta', `/portal/files/${fileId}/complete`, {}),
    ]
    for (const route of routes) {
      for (const fileId of [files.own, files.factory, files.officeOnly]) {
        const answer = await route(fileId)
        const blank = await route(unknown)
        expect([answer.status, blank.status]).toEqual([404, 404])
        expect(refusalOf(answer.body as Json)).toEqual(refusalOf(blank.body as Json))
      }
    }
    expect((await browsers.beta.get(portalFiles(w.a.salesOrderId, true))).status).toBe(404)
  })

  it('D2: the customer never changes the factory’s file (403 in words); nothing changed', async () => {
    for (const [url, body] of [
      [`/portal/files/${files.factory}/remove`, {}],
      [`/portal/files/${files.factory}/rename`, { name: 'T-S3F renamed.pdf' }],
      [`/portal/files/${files.factory}/versions`, { originalName: 'x.pdf', contentType: 'application/pdf', sizeBytes: 10, sha256: 'a'.repeat(64) }],
    ] as const) {
      const answer = await post('alpha', url, body)
      expect(answer.status, `${url}: ${JSON.stringify(answer.body)}`).toBe(403)
    }
    expect(await admin(`SELECT status::text AS status FROM "StoredFile" WHERE id = $1`, [files.factory])).toEqual([{ status: 'AVAILABLE' }])
  })

  it('Remove hides the file from every list (both doors, ?removed, the generic list, the zip, the download); Put back brings it back', async () => {
    // The zip before: the customer's own file (uploaded, its bytes stored) is in it; the files planted straight in the table have no bytes.
    const zipBefore = await post('alpha', `${portalFiles(w.a.salesOrderId)}/zip`)
    expect(zipBefore.status, JSON.stringify(zipBefore.body)).toBe(200)
    const zippedBefore = Number(zipBefore.response.headers['x-files'])
    expect(zippedBefore).toBeGreaterThanOrEqual(1)
    const removed = await post('alpha', `/portal/files/${files.own}/remove`, { reason: 'Made-up: a wrong logo' })
    expect(removed.status, JSON.stringify(removed.body)).toBe(200)
    expect(removed.body.file).toMatchObject({ id: files.own, status: 'REMOVED' })
    // The bytes stay: the row keeps its key.
    expect((await admin(`SELECT status::text AS status, "storageKey" IS NOT NULL AS kept FROM "StoredFile" WHERE id = $1`, [files.own]))[0]).toEqual({ status: 'REMOVED', kept: true })
    expect(listed(await get('alpha', portalFiles(w.a.salesOrderId)))).not.toContain(files.own)
    const portalRemoved = everyFile(await get('alpha', portalFiles(w.a.salesOrderId, true)))
    expect(portalRemoved.map((file) => file.id)).toEqual([files.own])
    expect(portalRemoved[0]).toMatchObject({ status: 'REMOVED', removedAt: expect.any(String), removedBy: { side: 'CUSTOMER' }, canPutBack: true })
    expect(listed((await office('GET', officeFiles(w.a.salesOrderId))).body)).not.toContain(files.own)
    const officeRemoved = everyFile((await office('GET', officeFiles(w.a.salesOrderId, true))).body)
    expect(officeRemoved.map((file) => file.id)).toEqual([files.own])
    expect(officeRemoved[0]).toMatchObject({ status: 'REMOVED', removedBy: { side: 'CUSTOMER' }, canPutBack: true })
    const generic = await office('GET', `/files?recordType=SalesOrder&recordId=${w.a.salesOrderId}`)
    expect(JSON.stringify(generic.body)).not.toContain(files.own)
    expect((await office('GET', `/files/${files.own}/download`)).status).toBeGreaterThanOrEqual(400)
    // The removed file is zipped no more: one file fewer — or, when it was the only one with bytes, nothing left to zip (409 in words).
    const zip = await post('alpha', `${portalFiles(w.a.salesOrderId)}/zip`)
    if (zippedBefore === 1) expect([zip.status, zip.body.error?.message]).toEqual([409, ZIP_EMPTY_WORDS.en])
    else {
      expect(zip.status).toBe(200)
      expect(Number(zip.response.headers['x-files'])).toBe(zippedBefore - 1)
      expect(Number(zip.response.headers['x-files']) + Number(zip.response.headers['x-missing'])).toBe((await get('alpha', portalFiles(w.a.salesOrderId))).total)
    }
    // One quiet line, naming the (unpriced) file; the person's own row for the order log.
    expect(await quietLines('quiet.fileRemoved', files.own)).toBe(1)
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "AuditLog" WHERE action = 'portal.files.remove' AND "recordId" = $1 AND audience = 'PARTNER'`, [files.own]))[0]!.n).toBe(1)

    const back = await post('alpha', `/portal/files/${files.own}/put-back`, {})
    expect(back.status, JSON.stringify(back.body)).toBe(200)
    expect(back.body.file).toMatchObject({ id: files.own, status: 'AVAILABLE' })
    expect(listed(await get('alpha', portalFiles(w.a.salesOrderId)))).toContain(files.own)
    expect(listed((await office('GET', officeFiles(w.a.salesOrderId))).body)).toContain(files.own)
    expect(everyFile(await get('alpha', portalFiles(w.a.salesOrderId, true)))).toEqual([])
    expect(await quietLines('quiet.filePutBack', files.own)).toBe(1)
  })

  it('the office removes an office-only file with no quiet line; its Delete of an order’s file removes; a removed file is never deleted by a person', async () => {
    const removed = await office('DELETE', `/files/${files.officeOnly}?reason=Made-up%20reason`)
    expect(removed.status, JSON.stringify(removed.body)).toBe(200)
    expect(await admin(`SELECT status::text AS status FROM "StoredFile" WHERE id = $1`, [files.officeOnly])).toEqual([{ status: 'REMOVED' }])
    expect(await quietLines('quiet.fileRemoved', files.officeOnly)).toBe(0)
    // Removed already: the person's Delete (either route) refuses; the row stays REMOVED.
    expect((await office('DELETE', `/files/${files.officeOnly}`)).status).toBe(409)
    expect((await office('POST', `/files/${files.officeOnly}/delete-document`, { version: 1, reason: 'Made-up reason' })).status).toBe(409)
    expect(await admin(`SELECT status::text AS status FROM "StoredFile" WHERE id = $1`, [files.officeOnly])).toEqual([{ status: 'REMOVED' }])
    // The privacy package and the erasure read REMOVED files (their rows are still the person's data).
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "StoredFile" WHERE id = $1 AND status IN ('AVAILABLE', 'REMOVED')`, [files.officeOnly]))[0]!.n).toBe(1)
    const back = await office('POST', `/files/${files.officeOnly}/put-back`, {})
    expect(back.status, JSON.stringify(back.body)).toBe(200)
    expect(await admin(`SELECT status::text AS status FROM "StoredFile" WHERE id = $1`, [files.officeOnly])).toEqual([{ status: 'AVAILABLE' }])
  })

  it('§ 6: an office upload named like a price paper ("listino.pdf") is born priced and never shared with a floor', async () => {
    const bytes = pdf('listino')
    const answer = await office('POST', '/files', { companyId: companyA, recordType: 'SalesOrder', recordId: w.a.salesOrderId, kind: 'DOCUMENT', originalName: 'listino.pdf', contentType: 'application/pdf', sizeBytes: bytes.length, sha256: sha(bytes) })
    expect(answer.status, JSON.stringify(answer.body).slice(0, 300)).toBe(201)
    expect(await admin(`SELECT priced FROM "StoredFile" WHERE id = $1`, [answer.body.file.id])).toEqual([{ priced: true }])
  })

  it('6: the customer does not put back its own file the FACTORY removed (409 in words, no button); the factory puts it back', async () => {
    const removed = await office('POST', `/files/${files.own}/remove`, { reason: 'Made-up: not for this order' })
    expect(removed.status, JSON.stringify(removed.body)).toBe(200)
    expect(everyFile(await get('alpha', portalFiles(w.a.salesOrderId, true))).find((file) => file.id === files.own)).toMatchObject({ status: 'REMOVED', removedBy: { side: 'FACTORY' }, canPutBack: false })
    const refused = await post('alpha', `/portal/files/${files.own}/put-back`, {})
    expect([refused.status, refused.body.error?.message]).toEqual([409, FILE_ACT_REFUSALS.FACTORY_REMOVED.en])
    expect(await admin(`SELECT status::text AS status FROM "StoredFile" WHERE id = $1`, [files.own])).toEqual([{ status: 'REMOVED' }])
    expect(everyFile((await office('GET', officeFiles(w.a.salesOrderId, true))).body).find((file) => file.id === files.own)).toMatchObject({ canPutBack: true })
    expect((await office('POST', `/files/${files.own}/put-back`, {})).status).toBe(200)
    expect(listed(await get('alpha', portalFiles(w.a.salesOrderId)))).toContain(files.own)
  })

  it('2: while uploads from outside are closed (staging, no virus scanner) the portal sends no new version and shows no Replace', async () => {
    const before = process.env.FACTORY_ENV
    useScanner(null)
    process.env.FACTORY_ENV = 'staging'
    try {
      const own = everyFile(await get('alpha', portalFiles(w.a.salesOrderId))).find((file) => file.id === files.own)
      expect(own).toMatchObject({ canChange: { rename: true, replace: false, remove: true } })
      const refused = await post('alpha', `/portal/files/${files.own}/versions`, { originalName: 'T-S3F-A next.pdf', contentType: 'application/pdf', sizeBytes: 10, sha256: 'a'.repeat(64) })
      expect([refused.status, refused.body.error?.issues?.[0]?.path]).toEqual([503, 'refusal/UPLOADS_CLOSED'])
    } finally {
      if (before === undefined) delete process.env.FACTORY_ENV
      else process.env.FACTORY_ENV = before
      useScanner(undefined)
    }
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "StoredFile" WHERE "seriesId" = $1 AND "versionNo" > 1`, [files.own]))[0]!.n).toBe(0)
  })

  it('1: on a closed or cancelled order nothing changes from the portal — no button, every route 409 in words', async () => {
    const orderId = w.a.salesOrderId
    const [was] = await admin<{ status: string }>(`SELECT status::text AS status FROM "SalesOrder" WHERE id = $1`, [orderId])
    const bytes = pdf('alpha next version')
    const pending = await post('alpha', `/portal/files/${files.own}/versions`, { originalName: 'T-S3F-A own logo 2.pdf', contentType: 'application/pdf', sizeBytes: bytes.length, sha256: sha(bytes) })
    expect(pending.status, JSON.stringify(pending.body)).toBe(201)
    const gone = await fileOn('SalesOrder', orderId, 'T-S3F-A gone.pdf', ids.a)
    expect((await office('POST', `/files/${gone}/remove`, {})).status).toBe(200)
    const setStatus = (status: string) => admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "SalesOrder" SET status = '${status}', "closedAt" = ${status === 'CLOSED' ? 'now()' : 'NULL'}, "cancelReason" = ${status === 'CANCELLED' ? `'Made-up reason'` : 'NULL'} WHERE id = '${orderId}'; COMMIT;`)
    try {
      for (const status of ['CLOSED', 'CANCELLED']) {
        await setStatus(status)
        for (const file of everyFile(await get('alpha', portalFiles(orderId)))) expect(file.canChange, `${status} ${file.id}`).toEqual({ rename: false, replace: false, remove: false })
        for (const file of everyFile(await get('alpha', portalFiles(orderId, true)))) expect(file.canPutBack).toBe(false)
        for (const [url, body] of [
          [`/portal/files/${files.own}/remove`, {}],
          [`/portal/files/${files.own}/rename`, { name: 'T-S3F-A other.pdf' }],
          [`/portal/files/${files.own}/versions`, { originalName: 'x.pdf', contentType: 'application/pdf', sizeBytes: 10, sha256: 'a'.repeat(64) }],
          [`/portal/files/${pending.body.file.id}/complete`, {}],
        ] as const) {
          const answer = await post('alpha', url, body)
          expect([answer.status, answer.body.error?.message], `${status} ${url}`).toEqual([409, FILE_ACT_REFUSALS.CLOSED.en])
        }
      }
    } finally {
      await setStatus(was!.status)
    }
    // Its own removed file on a closed order: not put back either.
    expect((await post('alpha', `/portal/files/${files.own}/remove`, {})).status).toBe(200)
    await setStatus('CLOSED')
    try {
      const refused = await post('alpha', `/portal/files/${files.own}/put-back`, {})
      expect([refused.status, refused.body.error?.message]).toEqual([409, FILE_ACT_REFUSALS.CLOSED.en])
    } finally {
      await setStatus(was!.status)
    }
    expect((await post('alpha', `/portal/files/${files.own}/put-back`, {})).status).toBe(200)
  })

  it('nothing Beta’s buyer got names Alpha', () => {
    expect(seenByB.length).toBeGreaterThan(0)
    const found = seenByB.flatMap((entry) => findMarkers(entry.body, aMarkers).map((marker) => `${entry.url} → ${marker}`))
    expect(found).toEqual([])
  })
})

// ---- nr-file-acts (next round 2026-12-18, A2): a portal file act is ONE command ------------------------------------------------------

describe('nr-file-acts (A2): a portal file act is one command', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  type Row = { action: string; audience: string; actorId: string; partyId: string | null; idempotencyKey: string | null; requestId: string; after: Json | null }
  const AUDIT_COLUMNS = `action, audience::text AS audience, "actorId", "partyId", "idempotencyKey", "requestId", after`

  /** A new file of Alpha's own on Alpha's order, from Alpha's portal (announce, the bytes, confirm). */
  async function alphaOwnFile(name: string): Promise<string> {
    const bytes = pdf(name)
    const announced = await post('alpha', portalFiles(w.a.salesOrderId), { originalName: name, contentType: 'application/pdf', sizeBytes: bytes.length, sha256: sha(bytes), group: 'ORDER' })
    expect(announced.status, JSON.stringify(announced.body)).toBe(201)
    const put = await h.app.inject({ method: 'PUT', url: announced.body.upload.url, headers: announced.body.upload.headers, payload: bytes })
    expect(put.statusCode, put.body).toBeLessThan(300)
    expect((await post('alpha', `${portalFiles(w.a.salesOrderId)}/${announced.body.file.id}/complete`)).status).toBe(200)
    return announced.body.file.id as string
  }
  /** Alpha's order printed (a FIRST print, planted: printing is the print module's): a change of its own file is now "after the print". */
  const printAlphaOrder = () =>
    admin(`BEGIN; SET LOCAL session_replication_role = replica; INSERT INTO "OrderPrint" (id, "tenantId", "companyId", "partyId", "salesOrderId", kind, pages, cards) SELECT '${newId()}', "tenantId", "companyId", "partyId", id, 'FIRST', '[]', '[]' FROM "SalesOrder" WHERE id = '${w.a.salesOrderId}' AND NOT EXISTS (SELECT 1 FROM "OrderPrint" WHERE "salesOrderId" = '${w.a.salesOrderId}'); COMMIT;`)
  const alphaPerson = async (): Promise<string> => (await admin<{ id: string }>(`SELECT id FROM "User" WHERE email = $1`, [people.alpha]))[0]!.id
  const send = (url: string, key: string, body: unknown = {}) => browsers.alpha.send('POST', url, body, { headers: { 'idempotency-key': key } })
  /** The audit rows of one request (every command of it). */
  const rowsOfRequest = (requestId: string) => admin<Row>(`SELECT ${AUDIT_COLUMNS} FROM "AuditLog" WHERE "tenantId" = $1 AND "requestId" = $2 ORDER BY at, id`, [T, requestId])
  const eventsOf = (correlationId: string) => admin<{ type: string; source: string; payload: Json }>(`SELECT type, source, payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND "correlationId" = $2 ORDER BY id`, [T, correlationId])

  it('a remove after the print: the file, the system row, the person’s row, the change and the quiet line commit together — one requestId, one key, one command', async () => {
    const fileId = await alphaOwnFile('T-S3F-A one write.pdf')
    await printAlphaOrder()
    const key = `nr-file-acts-${newId()}`
    const answer = await send(`/portal/files/${fileId}/remove`, key, { reason: 'Made-up: one write' })
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    expect(await admin(`SELECT status::text AS status FROM "StoredFile" WHERE id = $1`, [fileId])).toEqual([{ status: 'REMOVED' }])
    // The person's own row, written as them (their audience, id and party), after the print.
    const [person] = await admin<Row>(`SELECT ${AUDIT_COLUMNS} FROM "AuditLog" WHERE action = 'portal.files.remove' AND "recordId" = $1`, [fileId])
    expect(person).toMatchObject({ audience: 'PARTNER', actorId: await alphaPerson(), partyId: ids.a, idempotencyKey: key, after: { afterPrint: true, act: 'REMOVED', orderId: w.a.salesOrderId } })
    expect(person!.requestId).toBe(answer.response.headers['x-request-id'])
    // Every row of the request carries the act's ONE key (before: the person's row had its own, the quiet line none).
    const rows = await rowsOfRequest(person!.requestId)
    expect(rows.map((row) => row.action)).toEqual(expect.arrayContaining(['files.removeForCustomer', 'portal.files.remove', 'threads.quietLine']))
    expect(rows.every((row) => row.idempotencyKey === key), JSON.stringify(rows)).toBe(true)
    expect(rows.find((row) => row.action === 'files.removeForCustomer')).toMatchObject({ audience: 'SYSTEM', actorId: SYSTEM_ACTOR_ID })
    expect(rows.filter((row) => row.action === 'portal.files.remove')).toHaveLength(1)
    // The events: the file's and the change the office and the floor hear of, from the same command (one source).
    const events = await eventsOf(person!.requestId)
    expect(events.map((event) => [event.type, event.source])).toEqual(expect.arrayContaining([['file.removed', 'files.removeForCustomer'], ['sales_order.customer_file_changed', 'files.removeForCustomer']]))
    expect(events.find((event) => event.type === 'sales_order.customer_file_changed')!.payload).toMatchObject({ orderId: w.a.salesOrderId, fileId, act: 'REMOVED', partyId: ids.a })
    // One quiet line; the office's order reads the change after the print.
    expect(await quietLines('quiet.fileRemoved', fileId)).toBe(1)
    const read = await office('GET', `/sales/orders/${w.a.salesOrderId}`)
    expect(read.status, JSON.stringify(read.body).slice(0, 300)).toBe(200)
    expect(read.body.order.customerFileChangedAfterPrint).toMatchObject({ fileId, act: 'REMOVED' })
  })

  it('a failure inside the act’s command writes nothing: the file stays AVAILABLE, no row, no event, no quiet line; the same request again runs whole', async () => {
    const fileId = await alphaOwnFile('T-S3F-A rolled back.pdf')
    await printAlphaOrder()
    const key = `nr-file-acts-${newId()}`
    // A made-up failure in the act's LAST write (the quiet line's message), for this one file only.
    await admin(`CREATE FUNCTION nr_file_acts_fail() RETURNS trigger LANGUAGE plpgsql AS $fail$ BEGIN IF NEW."eventArgs"->>'fileId' = '${fileId}' THEN RAISE EXCEPTION 'made-up failure (nr-file-acts)'; END IF; RETURN NEW; END $fail$`)
    await admin(`CREATE TRIGGER nr_file_acts_fail BEFORE INSERT ON "Message" FOR EACH ROW EXECUTE FUNCTION nr_file_acts_fail()`)
    try {
      const failed = await send(`/portal/files/${fileId}/remove`, key, { reason: 'Made-up: rolled back' })
      expect(failed.status, JSON.stringify(failed.body)).toBeGreaterThanOrEqual(500)
    } finally {
      await admin(`DROP TRIGGER IF EXISTS nr_file_acts_fail ON "Message"`)
      await admin(`DROP FUNCTION IF EXISTS nr_file_acts_fail()`)
    }
    expect(await admin(`SELECT status::text AS status FROM "StoredFile" WHERE id = $1`, [fileId])).toEqual([{ status: 'AVAILABLE' }])
    const actsOn = async () => (await admin<{ action: string }>(`SELECT action FROM "AuditLog" WHERE "recordId" = $1 AND action IN ('files.removeForCustomer', 'portal.files.remove') ORDER BY action`, [fileId])).map((row) => row.action)
    const eventsOn = async () => (await admin<{ type: string }>(`SELECT type FROM "OutboxEvent" WHERE "tenantId" = $1 AND payload->>'fileId' = $2 AND type IN ('file.removed', 'sales_order.customer_file_changed') ORDER BY type`, [T, fileId])).map((row) => row.type)
    expect(await actsOn()).toEqual([])
    expect(await eventsOn()).toEqual([])
    expect(await quietLines('quiet.fileRemoved', fileId)).toBe(0)
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "IdempotencyReceipt" WHERE key = $1`, [key]))[0]!.n).toBe(0)
    // The person presses again (the same key): nothing was half done, so it runs whole — one of each.
    const again = await send(`/portal/files/${fileId}/remove`, key, { reason: 'Made-up: rolled back' })
    expect(again.status, JSON.stringify(again.body)).toBe(200)
    expect(await admin(`SELECT status::text AS status FROM "StoredFile" WHERE id = $1`, [fileId])).toEqual([{ status: 'REMOVED' }])
    expect(await actsOn()).toEqual(['files.removeForCustomer', 'portal.files.remove'])
    expect(await eventsOn()).toEqual(['file.removed', 'sales_order.customer_file_changed'])
    expect(await quietLines('quiet.fileRemoved', fileId)).toBe(1)
  })

  /** The office people whose live roles may change orders of this company and of this customer. */
  const mayChange = (): Promise<string[]> =>
    h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
      const context = ruleContext(client as never, T, h.clock.now())
      const office = await client.user.findMany({ where: { status: 'ACTIVE', audience: 'OFFICE' }, orderBy: { id: 'asc' }, select: { id: true } })
      const found: string[] = []
      for (const { id } of office) if (can((await context.reader(id))!.actor, 'orders.manage', { companyId: companyA, siteId: null, partyId: ids.a })) found.push(id)
      return found
    })

  it('a NEW design on a line after the print: the office and the floor hear of it as of a replaced one, once, and Seen ends it; a plain file of the line says nothing', async () => {
    await printAlphaOrder()
    const add = async (name: string, mockup: boolean): Promise<{ fileId: string; key: string }> => {
      const bytes = pdf(name)
      const announced = await post('alpha', portalFiles(w.a.salesOrderId), { originalName: name, contentType: 'application/pdf', sizeBytes: bytes.length, sha256: sha(bytes), group: 'LINES', lineId: w.a.salesOrderLineId, ...(mockup ? { mockup: true } : {}) })
      expect(announced.status, JSON.stringify(announced.body)).toBe(201)
      const put = await h.app.inject({ method: 'PUT', url: announced.body.upload.url, headers: announced.body.upload.headers, payload: bytes })
      expect(put.statusCode, put.body).toBeLessThan(300)
      const fileId = announced.body.file.id as string
      const key = `line-design-${newId()}`
      const done = await send(`${portalFiles(w.a.salesOrderId)}/${fileId}/complete`, key)
      expect(done.status, JSON.stringify(done.body)).toBe(200)
      return { fileId, key }
    }
    const changes = (fileId: string) => admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'sales_order.customer_file_changed' AND payload->>'fileId' = $2`, [T, fileId])
    const noticeOf = async () => (await office('GET', `/sales/orders/${w.a.salesOrderId}`)).body.order.customerFileChangedAfterPrint
    const plain = await add('T-S3F-A care note.pdf', false)
    expect(await changes(plain.fileId)).toEqual([])
    expect((await noticeOf())?.fileId).not.toBe(plain.fileId)
    h.clock.advance(1_000)
    const design = await add('T-S3F-A new design.pdf', true)
    expect((await changes(design.fileId)).map((row) => row.payload)).toEqual([expect.objectContaining({ orderId: w.a.salesOrderId, act: 'ADDED', lineId: w.a.salesOrderLineId, partyId: ids.a })])
    expect(await noticeOf()).toMatchObject({ fileId: design.fileId, act: 'ADDED', fileName: 'T-S3F-A new design.pdf' })
    // The same confirm again says nothing twice.
    expect((await send(`${portalFiles(w.a.salesOrderId)}/${design.fileId}/complete`, design.key)).status).toBe(200)
    expect(await changes(design.fileId)).toHaveLength(1)
    // Nor does one that comes with a new key (its first answer was lost), and a file from before the print is no new one after it.
    expect((await send(`${portalFiles(w.a.salesOrderId)}/${design.fileId}/complete`, `line-design-${newId()}`)).status).toBe(200)
    expect(await changes(design.fileId)).toHaveLength(1)
    expect(await quietLines('quiet.fileShared', design.fileId)).toBe(1)
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "AuditLog" WHERE action = 'portalOrders.addFile' AND after->>'fileId' = $1`, [design.fileId]))[0]!.n).toBe(1)
    // Nobody is on this order: it is told to everybody of the office who may change orders here and reaches this customer, never to nobody; who follows
    // it in silence is left alone; the bell rings once for each.
    await admin(`DELETE FROM "RecordFollower" WHERE "recordType" = 'SalesOrder' AND "recordId" = $1`, [w.a.salesOrderId])
    const officePerson = async (name: string, roleKey: string, partyIds: string[] = []): Promise<string> => {
      const id = newId()
      await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
        await client.user.create({ data: { id, email: `${name}@s3files.example.com`, displayName: `Made-up ${name}`, locale: 'en', status: 'ACTIVE', audience: 'OFFICE' }, select: { id: true } })
        const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: T, key: roleKey } }, select: { id: true } })
        await client.roleAssignment.create({ data: { id: newId(), userId: id, roleId: role.id, allCompanies: true, partyIds, validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
      })
      return id
    }
    const [sam, silent, ofBeta, reader] = [await officePerson('sam', 'sales'), await officePerson('sina', 'sales'), await officePerson('bob', 'sales', [ids.b]), await officePerson('rita', 'read_only')]
    await admin(`INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason, muted) VALUES ($1, $2, 'SalesOrder', $3, $4, 'CHOSE', true)`, [newId(), T, w.a.salesOrderId, silent])
    const expected = (await mayChange()).filter((id) => id !== silent)
    expect(expected).toContain(sam)
    for (const other of [silent, ofBeta, reader]) expect(expected).not.toContain(other)
    const [event] = await admin<Json>(`SELECT * FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'sales_order.customer_file_changed' AND payload->>'fileId' = $2`, [T, design.fileId])
    const worker = callerFor(h.database, systemContext(T, event!.correlationId as string))
    await orderChangeNotes(worker, { ...event, eventId: event!.id, occurredAt: event!.occurredAt ?? event!.createdAt } as never)
    const [note] = await admin<Json>(`SELECT * FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'thread.message_posted' AND "correlationId" = $2 AND payload ? 'causedById' AND payload->>'recordType' = 'SalesOrder'`, [T, event!.correlationId])
    expect(note!.payload.causedById).toBeNull()
    expect([...(note!.payload.alsoTell as string[])].sort()).toEqual([...expected].sort())
    const [said] = await admin<{ bodyText: string }>(`SELECT "bodyText" FROM "Message" WHERE id = $1`, [note!.payload.messageId])
    expect(said!.bodyText).toMatch(new RegExp(`${expected.length} (person|people)`))
    await fanOut(worker, { ...note, eventId: note!.id } as never, [])
    const bells = await admin<{ userId: string }>(`SELECT "userId" FROM "Notification" WHERE "tenantId" = $1 AND params->>'messageId' = $2`, [T, note!.payload.messageId])
    expect(bells.map((row) => row.userId).sort()).toEqual([...expected].sort())
    h.clock.advance(1_000)
    expect((await office('POST', `/sales/orders/${w.a.salesOrderId}/file-change-seen`, {})).status).toBe(200)
    expect(await noticeOf()).toBeNull()
  })

  it('rename and a new version: the person’s row and the quiet line (after the print the change too) are written in the files module’s own command', async () => {
    await printAlphaOrder()
    const me = await alphaPerson()
    // Rename (renameFile's `also`).
    const renamed = await alphaOwnFile('T-S3F-A to rename.pdf')
    const renameKey = `nr-file-acts-${newId()}`
    const rename = await send(`/portal/files/${renamed}/rename`, renameKey, { name: 'T-S3F-A renamed.pdf' })
    expect(rename.status, JSON.stringify(rename.body)).toBe(201)
    const madeId = rename.body.file.id as string
    const renameRows = (await admin<Row>(`SELECT ${AUDIT_COLUMNS} FROM "AuditLog" WHERE "recordId" = $1 AND action IN ('files.renameForCustomer', 'portal.files.rename') ORDER BY action`, [madeId]))
    expect(renameRows.map((row) => [row.action, row.audience, row.idempotencyKey])).toEqual([
      ['files.renameForCustomer', 'SYSTEM', renameKey],
      ['portal.files.rename', 'PARTNER', renameKey],
    ])
    expect(renameRows[1]).toMatchObject({ actorId: me, partyId: ids.a, after: { renamedFrom: renamed } })
    expect(new Set(renameRows.map((row) => row.requestId)).size).toBe(1)
    expect(await quietLines('quiet.fileRenamed', madeId)).toBe(1)
    // A new version (completeUpload's `also`): announced, its bytes, confirmed.
    const replaced = await alphaOwnFile('T-S3F-A to replace.pdf')
    const bytes = pdf('alpha replaced version')
    const pending = await post('alpha', `/portal/files/${replaced}/versions`, { originalName: 'T-S3F-A replaced 2.pdf', contentType: 'application/pdf', sizeBytes: bytes.length, sha256: sha(bytes) })
    expect(pending.status, JSON.stringify(pending.body)).toBe(201)
    const version2 = pending.body.file.id as string
    const put = await h.app.inject({ method: 'PUT', url: pending.body.upload.url, headers: pending.body.upload.headers, payload: bytes })
    expect(put.statusCode, put.body).toBeLessThan(300)
    const completeKey = `nr-file-acts-${newId()}`
    const complete = await send(`/portal/files/${version2}/complete`, completeKey)
    expect(complete.status, JSON.stringify(complete.body)).toBe(200)
    const replaceRows = (await admin<Row>(`SELECT ${AUDIT_COLUMNS} FROM "AuditLog" WHERE "recordId" = $1 AND action IN ('files.completeUpload', 'portal.files.replace') ORDER BY action`, [version2]))
    expect(replaceRows.map((row) => [row.action, row.audience, row.idempotencyKey])).toEqual([
      ['files.completeUpload', 'SYSTEM', completeKey],
      ['portal.files.replace', 'PARTNER', completeKey],
    ])
    expect(replaceRows[1]).toMatchObject({ actorId: me, partyId: ids.a, after: { act: 'REPLACED', afterPrint: true } })
    const events = await eventsOf(replaceRows[1]!.requestId)
    expect(events.filter((event) => event.type === 'sales_order.customer_file_changed').map((event) => [event.source, event.payload.fileId, event.payload.act])).toEqual([['files.completeUpload', version2, 'REPLACED']])
    expect(await quietLines('quiet.fileReplaced', version2)).toBe(1)
  })
})
