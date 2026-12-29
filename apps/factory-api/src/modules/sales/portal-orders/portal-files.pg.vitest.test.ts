import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { FACTORY_PERMISSIONS } from '@nexus/factory-domain/auth/permissions/catalogue'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedFiles } from '../../../../../../packages/factory-db/seed/files'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduction } from '../../../../../../packages/factory-db/seed/production'
import { seed as seedShipping } from '../../../../../../packages/factory-db/seed/shipping'
import { seedFile } from '../../../../../../packages/factory-db/src/seed-files'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Browser, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { findMarkers, markersOf, productionTwoBrands, twoBrandIds, twoBrandSessions, type Marker, type ProductionTwoBrands } from '../../production/testing/two-brands'
import { businessDayStart } from '@nexus/factory-domain/core/time'
import { lastMomentOf } from '../../../core/zones'

/**
 * B-SA-037 — the customer's face of an order's files (`GET /portal/sales-orders/:orderId/files`): Sales page plan N9, P14, R6, R7;
 * 13-backend B11 "Portal face". The Owner rule 2026-11-16: "One brand must not be able to see anything related to any other brand. But
 * we, as the production unit, should be able to see it all. And manage it all as well."
 *
 * On the local stack, through the real app and the real portal sign-in by code: the seeds up to shipping (Brand Alpha = the seeds'
 * customer P1, its SEED-SO-0002 with SH-0001), the production two-brand harness (Brand Beta = the threads' second brand with
 * SEED-SO-B001), both portals on, Alpha's buyer and Beta's buyer signed in. On Alpha's new order: a sheet shared with Alpha, an office
 * note never shared, a line artwork shared with Alpha, and an old copy of Beta's sheet shared with Alpha (made before the write rule:
 * the admin pool, its rules off) whose content is Beta's; on Beta's order its own shared sheet; on SH-0001 a document shared with
 * Alpha (a library entry of SEED-SO-0002 only). Every answer Beta's buyer got is scanned for Alpha's names, numbers and ids. Every
 * name is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/sales/portal-orders/portal-files`.
 */

let h: Harness
let officeApp: FastifyInstance
let w: ProductionTwoBrands
let tenant: TestTenant
const NS = 'sa037-portal-files'
const ids = twoBrandIds(NS)
const T = ids.tenantId
const companyA = seedUuid(NS, 'company:A')
const so2 = seedUuid(NS, 'production:sales-order:SO-0002')
const sh1 = seedUuid(NS, 'shipping:shipment:SH-0001')
const OFFICE_PERMISSIONS = FACTORY_PERMISSIONS.all.filter((definition) => definition.link === undefined && definition.partner === undefined).map((definition) => definition.name) as Permission[]
const SESSIONS = twoBrandSessions(T, ids.a, ids.b, OFFICE_PERMISSIONS)

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const lit = (value: string): string => {
  if (!isUuid(value)) throw new Error(`not an id: ${value}`)
  return `'${value}'`
}

const people = { alpha: 'anna.buyer@sa037-alpha.example.com', beta: 'bruno.buyer@sa037-beta.example.com', /** Of Alpha, without the price right. */ viewer: 'vera.viewer@sa037-alpha.example.com' }
const browsers = {} as Record<keyof typeof people, Browser>
const seenByB: { url: string; body: unknown }[] = []
let aMarkers: Marker[] = []
const files = { shared: '', office: '', artwork: '', copyOfBeta: '', beta: '', shipment: '' }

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

/** A refusal's words without its own request id: "the same words". */
const refusalOf = (body: Json): Json => {
  const { requestId: _requestId, ...error } = (body.error ?? {}) as Json
  return error
}

async function get(who: keyof typeof people, url: string, status = 200): Promise<Json> {
  const answer = await browsers[who].get(url)
  if (who === 'beta') seenByB.push({ url, body: answer.body })
  expect(answer.status, `${who} ${url}: ${JSON.stringify(answer.body).slice(0, 400)}`).toBe(status)
  return answer.body as Json
}
const filesOf = (orderId: string) => `/portal/sales-orders/${orderId}/files`
const everyFile = (answer: Json): Json[] => (answer.groups as Json[]).flatMap((group) => group.files as Json[])
const groupOf = (answer: Json, key: string): Json => (answer.groups as Json[]).find((group) => group.key === key) ?? {}

let minute = 0
async function fileOn(recordType: string, recordId: string, originalName: string, extra: { readonly category?: 'ARTWORK'; readonly sharedWith?: string } = {}): Promise<string> {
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
        ...(extra.category ? { category: extra.category } : {}),
        originalName,
        contentType: 'application/pdf',
        sizeBytes: 2048,
        storeAccountId: seedUuid(NS, 'files:account:r2'),
        storageKey: `t/${T}/c/${companyA}/2026/${newId()}`,
        status: 'AVAILABLE',
        availableAt: at,
        visibility: extra.sharedWith ? ['OFFICE', 'PARTNER'] : ['OFFICE'],
        ...(extra.sharedWith ? { partyId: extra.sharedWith } : {}),
        createdAt: at,
        updatedAt: at,
      }),
      select: { id: true },
    }),
  )
  return id
}

beforeAll(async () => {
  h = await startHarness('sa037_portal_files')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedFiles({ db: h.database, namespace: NS })
  await seedShipping({ db: h.database, namespace: NS })
  await seedProduction({ db: h.database, namespace: NS })
  await seedNumbering({ db: h.database, namespace: NS })
  tenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId })
    const accountId = newId()
    await client.integrationAccount.create({ data: { id: accountId, provider: 'SES', code: 'ses-portal', label: 'Mail (fake)', mode: 'FAKE', rateLimitPerMinute: 6000, rateLimitBurst: 1000 } })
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

  files.shared = await fileOn('SalesOrder', w.a.salesOrderId, 'T-SA037-A order sheet.pdf', { sharedWith: ids.a })
  files.office = await fileOn('SalesOrder', w.a.salesOrderId, 'T-SA037-A office notes.pdf')
  files.artwork = await fileOn('SalesOrderLine', w.a.salesOrderLineId, 'T-SA037-A logo artwork.pdf', { category: 'ARTWORK', sharedWith: ids.a })
  files.beta = await fileOn('SalesOrder', w.b.salesOrderId, 'T-SA037-B order sheet.pdf', { sharedWith: ids.b })
  files.shipment = await fileOn('Shipment', sh1, 'T-SA037-A packing photo.pdf', { sharedWith: ids.a })
  // An old copy of Beta's sheet on Alpha's order, shared with Alpha (before the write rule): its content is Beta's.
  files.copyOfBeta = newId()
  await admin(
    `BEGIN;
     SET LOCAL session_replication_role = replica;
     INSERT INTO "StoredFile" SELECT (jsonb_populate_record(NULL::"StoredFile", to_jsonb(f) || jsonb_build_object('id', ${lit(files.copyOfBeta)}, 'recordType', 'SalesOrder', 'recordId', ${lit(w.a.salesOrderId)}, 'sourceFileId', f.id, 'partyId', ${lit(ids.a)}, 'originalName', 'T-SA037-copy of a sheet.pdf', 'storageKey', 't/${T}/c/${companyA}/2026/${newId()}'))).* FROM "StoredFile" f WHERE f.id = ${lit(files.beta)};
     COMMIT;`,
  )

  await portalWorld(h, tenant)
  freshGuard(h)
  // owb-po-lms1: both may upload ("Add a file…"), so Beta's try on Alpha's order meets the brand wall (404), not the right (403).
  await partnerPerson(people.alpha, ids.a, ['customer-buyer', 'partner-upload'])
  await partnerPerson(people.beta, ids.b, ['customer-buyer', 'partner-upload'])
  await partnerPerson(people.viewer, ids.a, ['customer-viewer'])
  for (const person of Object.keys(people) as (keyof typeof people)[]) browsers[person] = await signedIn(people[person])

  aMarkers = [
    ...(await markersOf(h.db, ids.a)),
    ...Object.entries(files).filter(([key]) => key !== 'beta').map(([, text]) => ({ label: 'A file id', text })),
    ...['T-SA037-A order sheet.pdf', 'T-SA037-A office notes.pdf', 'T-SA037-A logo artwork.pdf', 'T-SA037-A packing photo.pdf'].map((text) => ({ label: 'A file', text })),
    { label: 'A order', text: w.a.salesOrderId },
  ]
}, 300_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await officeApp?.close()
  await h?.close()
})

describe('B-SA-037 GET /portal/sales-orders/:orderId/files — the customer’s face of the order’s files', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('lists only what is shared with the customer, in the office’s groups a customer may hold; never "also on", never "n hidden", never the office’s number', async () => {
    const answer = await get('alpha', filesOf(w.a.salesOrderId))
    // owr-s2-28 (pin moved): + INVOICES after SHIPMENTS — the design's "Invoices & credit notes"; Shipments says shipments only.
    expect((answer.groups as Json[]).map((group) => group.key)).toEqual(['ORDER', 'LINES', 'REQUESTS', 'SHIPMENTS', 'INVOICES', 'RETURNS'])
    expect(groupOf(answer, 'ORDER').words).toEqual({ it: 'Ordine e conversazione', en: 'Order & thread' })
    expect(groupOf(answer, 'SHIPMENTS').words).toEqual({ it: 'Spedizioni', en: 'Shipments' })
    expect(groupOf(answer, 'INVOICES').words).toEqual({ it: 'Fatture e note di credito', en: 'Invoices & credit notes' })
    expect((groupOf(answer, 'ORDER').files as Json[]).map((file) => file.id)).toEqual([files.shared])
    expect((groupOf(answer, 'LINES').files as Json[]).map((file) => [file.id, file.line?.seq])).toEqual([[files.artwork, 900]])
    // The office's own note is never shared; the copy whose content is Beta's is left out, uncounted (the content wall).
    expect(everyFile(answer).map((file) => file.id)).not.toContain(files.office)
    expect(everyFile(answer).map((file) => file.id)).not.toContain(files.copyOfBeta)
    expect(answer.total).toBe(everyFile(answer).length)
    const text = JSON.stringify(answer)
    expect(text).not.toMatch(/alsoOn|leftOut|hidden|OFFICE_ONLY|audience/)
    expect(text).not.toContain('T-SA037-copy of a sheet.pdf')
    // The order by the customer's own reference, never the office's series.
    const [order] = await admin<{ number: string }>(`SELECT number FROM "SalesOrder" WHERE id = $1`, [w.a.salesOrderId])
    expect(text).not.toContain(order!.number)
  })

  it('the order’s entries of the customer-documents library, of that order only', async () => {
    const other = await get('alpha', filesOf(so2))
    expect((groupOf(other, 'SHIPMENTS').files as Json[]).map((file) => file.id)).toContain(files.shipment)
    expect(everyFile(await get('alpha', filesOf(w.a.salesOrderId))).map((file) => file.id)).not.toContain(files.shipment)
  })

  it('the brand wall: Beta’s buyer gets 404 on Alpha’s order files, word for word the answer of an unknown order; Beta’s own order names nothing of Alpha', async () => {
    const unknown = await browsers.beta.get(filesOf(newId()))
    const alpha = await browsers.beta.get(filesOf(w.a.salesOrderId))
    seenByB.push({ url: filesOf(w.a.salesOrderId), body: alpha.body })
    expect([alpha.status, unknown.status]).toEqual([404, 404])
    expect(refusalOf(alpha.body as Json)).toEqual(refusalOf(unknown.body as Json))
    for (const orderId of [so2, w.a.salesOrderId]) expect((await browsers.beta.get(filesOf(orderId))).status).toBe(404)
    const own = await get('beta', filesOf(w.b.salesOrderId))
    expect(everyFile(own).map((file) => file.id)).toContain(files.beta)
    expect(JSON.stringify(own)).not.toMatch(/alsoOn/)
  })

  it('nothing Beta’s buyer got names Alpha', () => {
    expect(seenByB.length).toBeGreaterThan(0)
    const found = seenByB.flatMap((entry) => findMarkers(entry.body, aMarkers).map((marker) => `${entry.url} → ${marker}`))
    expect(found).toEqual([])
  })
})

// ---- owb-po-lms1 (LOOK MATCH, the Files tab): the factory's asks, what the person may do, "Add a file…" and "Download all".
describe('owb-po-lms1: the Files tab — asks, may, Add a file, Download all (the walls)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')
  const pdf = (text: string): Buffer => Buffer.from(`%PDF-1.4\n% made-up file of the lms1 test: ${text}\n%%EOF\n`)
  const post = (who: keyof typeof people, url: string, body: unknown = {}) => browsers[who].send('POST', url, body, { headers: { 'idempotency-key': `lms1-${newId()}` } })
  const meta = (name: string, bytes: Buffer, group: 'ORDER' | 'LINES', lineId?: string) => ({ originalName: name, contentType: 'application/pdf', sizeBytes: bytes.length, sha256: sha(bytes), group, ...(lineId ? { lineId } : {}) })
  let added = ''

  it('asks: the factory’s open document asks on the order, by the customer’s own number (never the office’s); may', async () => {
    const [order] = await admin<{ number: string; companyId: string }>('SELECT number, "companyId" FROM "SalesOrder" WHERE id = $1', [w.a.salesOrderId])
    const taskId = newId()
    const due = new Date(h.clock.now().getTime() - 2 * 86_400_000).toISOString()
    await admin(
      `BEGIN;
       SET LOCAL session_replication_role = replica;
       INSERT INTO "PartnerTask" (id, "tenantId", "companyId", "partyId", kind, "recordType", "recordId", "recordLabel", "sourceKey", "dueAt", status, version, "createdAt", "updatedAt")
         VALUES (${lit(taskId)}, ${lit(T)}, ${lit(order!.companyId)}, ${lit(ids.a)}, 'UPLOAD_DOCUMENT', 'SalesOrder', ${lit(w.a.salesOrderId)}, '${order!.number}', 'lms1:test', '${due}', 'OPEN', 1, now(), now());
       COMMIT;`,
    )
    const answer = await get('alpha', filesOf(w.a.salesOrderId))
    const ask = (answer.asks as Json[]).find((entry) => entry.id === taskId)
    expect(ask).toMatchObject({ from: 'FACTORY', state: 'OPEN', words: { en: expect.any(String), it: expect.any(String) } })
    expect(ask!.lateDays).toBeGreaterThanOrEqual(1)
    // Its day reads back as it was asked, on the company's clock, in Lahore and in New York.
    for (const zone of ['Asia/Karachi', 'America/New_York']) {
      await admin('UPDATE "Company" SET timezone = $1 WHERE id = $2', [zone, order!.companyId])
      for (const at of [businessDayStart('2026-11-05', zone), lastMomentOf('2026-11-05', zone)]) {
        await admin('UPDATE "PartnerTask" SET "dueAt" = $1 WHERE id = $2', [at, taskId])
        expect(((await get('alpha', filesOf(w.a.salesOrderId))).asks as Json[]).find((entry) => entry.id === taskId)!.dueOn, zone).toBe('2026-11-05')
      }
    }
    await admin(`UPDATE "Company" SET timezone = 'Europe/Rome' WHERE id = $1`, [order!.companyId])
    expect(JSON.stringify(answer.asks)).not.toContain(order!.number)
    // owr-s2-2 P10 (pin moved): "Ask the factory for a file" is built — the same capability as Add a file (portal.upload, an order still going).
    expect(answer.may).toEqual({ add: true, ask: true, zip: true })
    // Beta's own order holds none of Alpha's asks.
    expect(JSON.stringify((await get('beta', filesOf(w.b.salesOrderId))).asks ?? [])).not.toContain(taskId)
  })

  it('Add a file: on the order (two steps, shared, a quiet line); a line of another order and Beta on Alpha’s order: 404', async () => {
    const bytes = pdf('the order')
    const base = filesOf(w.a.salesOrderId)
    const announced = await post('alpha', base, meta('T-LMS1-A added.pdf', bytes, 'ORDER'))
    expect(announced.status, JSON.stringify(announced.body)).toBe(201)
    expect(announced.body.file).toMatchObject({ originalName: 'T-LMS1-A added.pdf', lineId: null, status: 'PENDING_UPLOAD' })
    const put = await h.app.inject({ method: 'PUT', url: announced.body.upload.url, headers: announced.body.upload.headers, payload: bytes })
    expect(put.statusCode, put.body).toBeLessThan(300)
    const done = await post('alpha', `${base}/${announced.body.file.id}/complete`)
    expect(done.status, JSON.stringify(done.body)).toBe(200)
    expect(done.body.file).toMatchObject({ id: announced.body.file.id, status: 'AVAILABLE' })
    added = announced.body.file.id
    expect(everyFile(await get('alpha', base)).map((file) => file.id)).toContain(added)
    expect(await admin('SELECT visibility::text[] AS visibility, "partyId" FROM "StoredFile" WHERE id = $1', [added])).toEqual([{ visibility: ['OFFICE', 'PARTNER'], partyId: ids.a }])
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Message" WHERE "eventKey" = 'quiet.fileShared' AND "eventArgs"->>'fileId' = $1`, [added]))[0]!.n).toBe(1)
    // owr-s2-c6 (S1's args; P files.js:85 "added a file: X"): the line names the file.
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Message" WHERE "eventKey" = 'quiet.fileShared' AND "eventArgs"->>'fileId' = $1 AND "eventArgs"->>'fileName' = 'T-LMS1-A added.pdf'`, [added]))[0]!.n).toBe(1)
    // LINES needs its line; a line of Beta's order on Alpha's: not found; Beta on Alpha's order: not found (as an unknown order).
    expect((await post('alpha', base, meta('x.pdf', bytes, 'LINES'))).status).toBe(400)
    expect((await post('alpha', base, meta('x.pdf', bytes, 'LINES', w.b.salesOrderLineId))).status).toBe(404)
    expect((await post('alpha', base, meta('x.pdf', bytes, 'LINES', w.a.salesOrderLineId))).status).toBe(201)
    const beta = await post('beta', base, meta('x.pdf', bytes, 'ORDER'))
    seenByB.push({ url: base, body: beta.body })
    expect(beta.status).toBe(404)
    expect((await post('beta', `${base}/${added}/complete`)).status).toBe(404)
  })

  it('owr-s2-c6 (CHAT row 11): a file that came with a chat message the customer reads says which (inThread); an office note never', async () => {
    const [thread] = await admin<{ id: string; tenantId: string; partyId: string }>(`SELECT id, "tenantId", "partyId" FROM "Thread" WHERE "recordType" = 'SalesOrder' AND "recordId" = $1`, [w.a.salesOrderId])
    expect(thread, 'the order has its chat (the quiet line above)').toBeDefined()
    const shared = newId()
    const note = newId()
    await admin(`INSERT INTO "Message" (id, "tenantId", "threadId", "partyId", direction, audience, channel, "authorKind", "bodyText", "attachmentFileIds", at, "createdAt") VALUES ($1, $2, $3, $4, 'OUTBOUND', 'PARTNER', 'APP', 'SYSTEM', 'Made-up: the file', ARRAY[$5]::uuid[], now(), now())`, [shared, thread!.tenantId, thread!.id, thread!.partyId, added])
    await admin(`INSERT INTO "Message" (id, "tenantId", "threadId", direction, audience, channel, "authorKind", "bodyText", "attachmentFileIds", at, "createdAt") VALUES ($1, $2, $3, 'INTERNAL_NOTE', 'OFFICE', 'APP', 'SYSTEM', 'Made-up office note', ARRAY[$4]::uuid[], now(), now())`, [note, thread!.tenantId, thread!.id, files.shared])
    const answer = await get('alpha', filesOf(w.a.salesOrderId))
    const byId = new Map(everyFile(answer).map((file) => [file.id as string, file]))
    expect(byId.get(added)?.inThread).toEqual({ messageId: shared })
    // A file only an office note carries: none (the customer never reads that note, nor its id).
    expect(byId.get(files.shared)?.inThread).toBeNull()
    expect(JSON.stringify(answer)).not.toContain(note)
  })

  // owr-s1-p3 (FINISH PORTAL H6; P/files.js:31 "Attach a mockup"): a line's mockup is ARTWORK — the line then shows it as its design.
  it('owr-s1-p3: "Attach a mockup" files it as the line’s ARTWORK (the order read names it as the line’s mockup); on the order, or not a PDF / JPG / PNG: 400', async () => {
    const bytes = pdf('the mockup')
    const onLine = async () => ((await get('alpha', `/portal/sales-orders/${w.a.salesOrderId}`)).lines as Json[]).find((line) => line.id === w.a.salesOrderLineId)?.mockup ?? null
    const before = await onLine()
    const base = filesOf(w.a.salesOrderId)
    const announced = await post('alpha', base, { ...meta('T-S1P3 mockup.pdf', bytes, 'LINES', w.a.salesOrderLineId), mockup: true })
    expect(announced.status, JSON.stringify(announced.body)).toBe(201)
    expect(await admin('SELECT category::text AS category FROM "StoredFile" WHERE id = $1', [announced.body.file.id])).toEqual([{ category: 'ARTWORK' }])
    const put = await h.app.inject({ method: 'PUT', url: announced.body.upload.url, headers: announced.body.upload.headers, payload: bytes })
    expect(put.statusCode, put.body).toBeLessThan(300)
    expect((await post('alpha', `${base}/${announced.body.file.id}/complete`)).status).toBe(200)
    const read = await get('alpha', `/portal/sales-orders/${w.a.salesOrderId}`)
    expect((read.lines as Json[]).find((line) => line.id === w.a.salesOrderLineId)?.mockup).toMatchObject({ name: 'T-S1P3 mockup.pdf', fileId: announced.body.file.id })
    // owr-s4-f2b (PRODUCTS row 16): the prices sheet's line reads the very same mockup (the ONE rule, ./line-mockups.ts).
    const sheet = await get('alpha', '/portal/pricing/prices')
    const sheetLine = (sheet.orders as Json[]).flatMap((order) => order.lines as Json[]).find((line) => line.lineId === w.a.salesOrderLineId)
    expect(sheetLine?.mockup).toEqual({ fileId: announced.body.file.id, name: 'T-S1P3 mockup.pdf' })
    expect((await post('alpha', base, { ...meta('m.pdf', bytes, 'ORDER'), mockup: true })).status).toBe(400)
    expect((await post('alpha', base, { ...meta('m.txt', bytes, 'LINES', w.a.salesOrderLineId), contentType: 'text/plain', mockup: true })).status).toBe(400)
    // The order is not printed: no paper to check, so nobody is told to (after the print: ../file-acts/file-acts.pg).
    expect(await admin(`SELECT id FROM "OutboxEvent" WHERE type = 'sales_order.customer_file_changed' AND payload->>'fileId' = $1`, [announced.body.file.id])).toEqual([])
    // The Undo of the message: the line shows what it showed before, by the customer's own act; another customer's press reaches nothing. Put back, it stands there again.
    expect((await post('beta', `/portal/files/${announced.body.file.id}/remove`, {})).status).toBe(404)
    expect((await post('alpha', `/portal/files/${announced.body.file.id}/remove`, {})).status).toBe(200)
    expect(await onLine()).toEqual(before)
    expect((await post('alpha', `/portal/files/${announced.body.file.id}/put-back`, {})).status).toBe(200)
    expect(await onLine()).toMatchObject({ fileId: announced.body.file.id })
  })

  // What we sent as the design and the customer said yes to belongs to its question: the order shows it all the same.
  it('the design they said yes to is a file of the order and is on its page, with the day of the yes; never after the office put the yes back, never to who reads no questions, never another customer’s', async () => {
    const ask = newId()
    const at = new Date(h.clock.now().getTime() - 60_000)
    await admin(
      `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", status, version, "createdAt", "updatedAt") VALUES ($1, $2, $3, 'SalesOrder', $4, $5, 'ARTWORK', 'Made-up: is this the design?', $6, 'OPEN', 1, $7, $7)`,
      [ask, T, companyA, w.a.salesOrderId, ids.a, new Date(at.getTime() + 86_400_000), at],
    )
    const seen = await fileOn('ApprovalRequest', ask, 'T-SAID our design.pdf', { sharedWith: ids.a })
    const mine = async () => everyFile(await get('alpha', filesOf(w.a.salesOrderId))).find((file) => file.id === seen) ?? null
    const onPage = async () => (await get('alpha', `/portal/sales-orders/${w.a.salesOrderId}`)).order.approvedDesigns
    // While it waits it is in its own window, not on the order.
    expect([await mine(), await onPage()]).toEqual([null, []])
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "ApprovalRequest" SET status = 'APPROVED', "answeredAt" = '${at.toISOString()}' WHERE id = '${ask}'; COMMIT;`)
    expect(await mine()).toMatchObject({ name: 'T-SAID our design.pdf', documentKind: null, documentWords: null, said: { en: 'The design you said yes to', it: 'Il disegno a cui avete detto di sì' }, at: at.toISOString(), canChange: { rename: false, replace: false, remove: false } })
    // It comes from no line, so it stands for every line that was there (this order has one).
    expect(await onPage()).toEqual([{ lineId: w.a.salesOrderLineId, fileId: seen, name: 'T-SAID our design.pdf' }])
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "ApprovalRequest" SET status = 'APPROVED_WITH_CHANGES' WHERE id = '${ask}'; COMMIT;`)
    expect((await mine())!.said).toEqual({ en: 'The design you said yes to, with changes', it: 'Il disegno a cui avete detto di sì, con modifiche' })
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "ApprovalRequest" SET status = 'APPROVED' WHERE id = '${ask}'; COMMIT;`)
    // A priced one is named only to who sees prices: not on the page, not in Files, not in the question (the buyer sees prices; the reader does not).
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "StoredFile" SET priced = true WHERE id = '${seen}'; COMMIT;`)
    expect((await onPage())).toHaveLength(1)
    for (const url of [`/portal/sales-orders/${w.a.salesOrderId}`, filesOf(w.a.salesOrderId), `/portal/approvals/${ask}`, '/portal/approvals?state=DONE']) {
      const answer = await get('viewer', url)
      expect(JSON.stringify(answer), url).not.toContain('T-SAID')
      expect(JSON.stringify(answer), url).not.toContain(seen)
    }
    expect(JSON.stringify(await get('alpha', `/portal/approvals/${ask}`))).toContain('T-SAID our design.pdf')
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "StoredFile" SET priced = false WHERE id = '${seen}'; COMMIT;`)
    const beta = await browsers.beta.get(filesOf(w.a.salesOrderId))
    expect(beta.status).toBe(404)
    // The office put the yes back: it is no design of theirs any more.
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "ApprovalRequest" SET "reversedAt" = now() WHERE id = '${ask}'; COMMIT;`)
    expect([await mine(), await onPage()]).toEqual([null, []])
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "ApprovalRequest" SET "reversedAt" = NULL WHERE id = '${ask}'; COMMIT;`)
    // The very same picture lies on a line already: it is listed once, where it is.
    const twin = await fileOn('SalesOrderLine', w.a.salesOrderLineId, 'T-SAID our design.pdf', { category: 'ARTWORK', sharedWith: ids.a })
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "StoredFile" SET sha256 = (SELECT sha256 FROM "StoredFile" WHERE id = '${seen}') WHERE id = '${twin}'; COMMIT;`)
    const names = everyFile(await get('alpha', filesOf(w.a.salesOrderId))).filter((file) => file.name === 'T-SAID our design.pdf')
    expect(names.map((file) => file.id)).toEqual([twin])
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "StoredFile" SET status = 'REMOVED' WHERE id = '${twin}'; COMMIT;`)
  })

  // "Send the design" asks about the whole order with a copy of every line's design: each copy is about its own line, and about no other product.
  it('a jacket with its design and a shirt without, asked together: the shirt never shows the jacket’s design', async () => {
    const shirt = newId()
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; INSERT INTO "SalesOrderLine" SELECT (jsonb_populate_record(NULL::"SalesOrderLine", to_jsonb(l) || jsonb_build_object('id', '${shirt}', 'seq', l.seq + 5))).* FROM "SalesOrderLine" l WHERE l.id = '${w.a.salesOrderLineId}'; COMMIT;`)
    const jacket = await fileOn('SalesOrderLine', w.a.salesOrderLineId, 'T-PAIR jacket.pdf', { category: 'ARTWORK' }) // the office's own, not shared
    const ask = newId()
    const at = new Date(h.clock.now().getTime() - 30_000)
    await admin(
      `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", status, version, "createdAt", "updatedAt") VALUES ($1, $2, $3, 'SalesOrder', $4, $5, 'ARTWORK', 'Made-up: are these the designs?', $6, 'OPEN', 1, $7, $7)`,
      [ask, T, companyA, w.a.salesOrderId, ids.a, new Date(at.getTime() + 86_400_000), at],
    )
    const copy = await fileOn('ApprovalRequest', ask, 'T-PAIR design 1.pdf', { sharedWith: ids.a })
    const plain = (sql: string) => admin(`BEGIN; SET LOCAL session_replication_role = replica; ${sql}; COMMIT;`)
    await plain(`UPDATE "ApprovalRequest" SET status = 'APPROVED', "answeredAt" = '${new Date(at.getTime() + 10_000).toISOString()}' WHERE id = '${ask}'; UPDATE "StoredFile" SET "sourceFileId" = '${jacket}' WHERE id = '${copy}'`)
    const stands = async () => new Map(((await get('alpha', `/portal/sales-orders/${w.a.salesOrderId}`)).order.approvedDesigns as { lineId: string; name: string }[]).map((one) => [one.lineId, one.name]))
    expect((await stands()).get(w.a.salesOrderLineId)).toBe('T-PAIR design 1.pdf')
    expect((await stands()).get(shirt)).not.toBe('T-PAIR design 1.pdf')
    // The order's picture is often the very design of one line, with no word of where it came from: the content says it.
    await plain(`UPDATE "StoredFile" SET "sourceFileId" = NULL, sha256 = (SELECT sha256 FROM "StoredFile" WHERE id = '${jacket}') WHERE id = '${copy}'`)
    expect((await stands()).get(w.a.salesOrderLineId)).toBe('T-PAIR design 1.pdf')
    expect((await stands()).get(shirt)).not.toBe('T-PAIR design 1.pdf')
    // The shirt's own design in the same question: each shows its own.
    const second = await fileOn('SalesOrderLine', shirt, 'T-PAIR shirt.pdf', { category: 'ARTWORK' })
    const copyTwo = await fileOn('ApprovalRequest', ask, 'T-PAIR design 2.pdf', { sharedWith: ids.a })
    await plain(`UPDATE "StoredFile" SET "sourceFileId" = '${second}' WHERE id = '${copyTwo}'`)
    expect([(await stands()).get(w.a.salesOrderLineId), (await stands()).get(shirt)]).toEqual(['T-PAIR design 1.pdf', 'T-PAIR design 2.pdf'])
    // A design that is no line's stands for the lines that were there, not for one that came after the yes.
    await plain(`UPDATE "StoredFile" SET status = 'REMOVED' WHERE id IN ('${copyTwo}', '${jacket}', '${second}'); UPDATE "StoredFile" SET "sourceFileId" = NULL, sha256 = repeat('7', 64) WHERE id = '${copy}'`)
    expect((await stands()).get(shirt)).toBe('T-PAIR design 1.pdf')
    await plain(`UPDATE "SalesOrderLine" SET "createdAt" = now() + interval '1 day' WHERE id = '${shirt}'`)
    expect((await stands()).get(shirt)).toBeUndefined()
    await plain(`DELETE FROM "SalesOrderLine" WHERE id = '${shirt}'; UPDATE "ApprovalRequest" SET status = 'WITHDRAWN' WHERE id = '${ask}'`)
  })

  it('Download all: ONE zip of what the tab lists (x-files + x-missing = the listed files), its audit row; Beta: 404', async () => {
    const listed = await get('alpha', filesOf(w.a.salesOrderId))
    const answer = await post('alpha', `${filesOf(w.a.salesOrderId)}/zip`)
    expect(answer.status, String(answer.response.body).slice(0, 300)).toBe(200)
    expect(String(answer.response.headers['content-type'])).toMatch(/application\/zip/)
    expect(answer.response.rawPayload.subarray(0, 2).toString('latin1')).toBe('PK')
    const inIt = Number(answer.response.headers['x-files'])
    expect(inIt).toBeGreaterThanOrEqual(1)
    expect(inIt + Number(answer.response.headers['x-missing'])).toBe(listed.total)
    expect(String(answer.response.headers['content-disposition'])).not.toMatch(/SO-|SEED-/)
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "AuditLog" WHERE action = 'portalOrders.files.zip' AND "recordId" = $1`, [w.a.salesOrderId]))[0]!.n).toBe(1)
    const beta = await post('beta', `${filesOf(w.a.salesOrderId)}/zip`)
    expect(beta.status).toBe(404)
  })
})
