import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// B-W2b-F45: on a first visit, what arrived in the last 30 days is new.
import { FIRST_VISIT_NEW_DAYS } from '@nexus/factory-domain/sales/portal-documents/library'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedEmail } from '../../../../../../packages/factory-db/seed/email'
import { seed as seedMoney } from '../../../../../../packages/factory-db/seed/money'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedShipping, type ShippingSeed } from '../../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { seedFile } from '../../../../../../packages/factory-db/src/seed-files' // B-PR-44
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld, type PortalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, startHarness, type Browser, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
// fix-portal-numbers-1: a task the office asks on the customer's order, opened as the office's route opens it.
import { callerFor, command } from '../../../core/command'
import { systemContext } from '../../../platform/outbox/system'
import { openTaskInCommand, taskById } from '../../../platform/portal/tasks/store'
import { taskView } from '../../../platform/portal/tasks/views'
import { fileTravelDocuments, madeUpPdf, TRAVEL_DOCUMENT_PERMISSIONS } from '../../shipping/documents/testing/compliance'

/**
 * Customer documents in the portal on the local stack (B-W2b-178; SAL-086, SAL-087, SAL-092, QHS-111), through the real
 * app and the real portal sign-in by code. Tenant A from the factory-db seeds up to money (SEED-SO-0002's SH-0001 SHIPPED
 * with SEED-JKT-02 BLK 50 and RED 52 of WO-0001, its PASSED inspection; FT-2026-00001 and the deposit invoice FT-2026-00003
 * of the customer SEED-C1, XML only). The office (a test session on a second app over the same database) makes the
 * documents the way its own screens do: the style's DoC and leaflet put on file and copied onto the shipment (B-W1-49), the
 * inspection report and the certificate of conformity kept and shared (B-W2b-123), a file shared on the order and replaced
 * by a second version (B-W2b-160); the accepted quote's PDF is written as the quote send stores it. The customer's buyer,
 * finance, quality and designer people and another customer's buyer read them. Every name, number and price is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs modules/sales/portal-documents`.
 */

let h: Harness
let app: FastifyInstance
let shipping: ShippingSeed
let world: PortalWorld
const NS = 'portal-documents-a'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')
const TENANT: TestTenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!
let counter = 0
const key = () => `pdocs-${++counter}-${newId()}`

const grant = (permissions: Permission[]): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
const QUALITY: Permission[] = [...TRAVEL_DOCUMENT_PERMISSIONS, 'quality.inspections.view', 'shipping.view', 'shipping.manage', 'quality.documents.make', 'quality.documents.share', 'files.manage']
let qualityActor = ''
const SESSIONS: Record<string, () => SessionContext> = { quality: () => ({ audience: 'office', tenantId: T, actorId: qualityActor, grants: [grant(QUALITY)] }) }

async function office(method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, status = 201): Promise<Json> {
  const response = await app.inject({ method, url, headers: { 'x-test-session': 'quality', ...(method === 'GET' ? {} : { 'idempotency-key': key() }) }, ...(body === undefined ? {} : { payload: body as object }) })
  expect(response.statusCode, response.body).toBe(status)
  return response.json() as Json
}

const people = {
  buyer: 'bianca.buyer@seed-racing.example',
  finance: 'franca.finance@seed-racing.example',
  quality: 'quinto.quality@seed-racing.example',
  designer: 'dora.designer@seed-racing.example',
  other: 'otto.buyer@brand-alpha.example',
}
const browsers = {} as Record<keyof typeof people, Browser>
const personId = {} as Record<keyof typeof people, string>

async function partnerPerson(email: string, partyId: string, roleKeys: string[]): Promise<string> {
  const id = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
    await client.user.create({ data: { id, email, displayName: email.split('@')[0]!, locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind: 'CUSTOMER' }, select: { id: true } })
    for (const roleKey of roleKeys) {
      const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: T, key: roleKey } }, select: { id: true } })
      await client.roleAssignment.create({ data: { id: newId(), userId: id, roleId: role.id, allCompanies: true, partyIds: [partyId], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
    }
  })
  return id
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

async function ok(browser: Browser, url: string): Promise<Json> {
  const answer = await browser.get(url)
  expect(answer.status, `${url}: ${JSON.stringify(answer.body)}`).toBe(200)
  return answer.body as Json
}

const MONEY = /cost|margin|price|amount|total|wage/i
const keysOf = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap(keysOf) : value && typeof value === 'object' ? Object.entries(value).flatMap(([name, item]) => [name, ...keysOf(item)]) : [])
const kinds = (list: Json) => (list.items as Json[]).map((item) => item.kind).sort()
const byKind = (list: Json, kind: string): Json => (list.items as Json[]).find((item) => item.kind === kind) ?? {}

/** The accepted quote version's PDF, stored as the quote's send stores it (FISCAL_ARCHIVE, shared with the customer). */
async function quotePdf(): Promise<string> {
  const version = await one<{ quoteId: string; documentSha256: string }>(`SELECT "quoteId", "documentSha256" FROM "QuoteVersion" WHERE "tenantId" = $1 AND status = 'ACCEPTED' AND "documentSha256" IS NOT NULL LIMIT 1`, [T])
  const store = await one<{ id: string }>(`SELECT id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY code LIMIT 1`, [T])
  const id = newId()
  const at = new Date()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: qualityActor }, (client) =>
    client.$transaction(async (tx) => {
      await tx.storedFile.create({
        data: {
          id,
          companyId: companyA,
          recordType: 'Quote',
          recordId: version.quoteId,
          kind: 'FISCAL_ARCHIVE',
          originalName: 'quote.pdf',
          contentType: 'application/pdf',
          sizeBytes: 1024,
          sha256: version.documentSha256,
          storeAccountId: store.id,
          storageKey: `legal/t/${T}/c/${companyA}/2026/${newId()}`,
          status: 'AVAILABLE',
          availableAt: at,
          visibility: ['OFFICE', 'PARTNER', 'LINK'],
          partyId: P1,
          retainUntil: new Date(at.getTime() + 11 * 365 * 86_400_000),
        },
        select: { id: true },
      })
      await tx.auditLog.create({ data: { id: newId(), audience: 'OFFICE', actorId: qualityActor, action: 'quotes.send', recordType: 'StoredFile', recordId: id, after: { documentType: 'QUOTE' }, requestId: newId(), companyId: companyA }, select: { id: true } })
    }),
  )
  return id
}

/** A file shared with the customer on its order, then its second version (the office's files panel, B-W2b-160). */
async function orderFileWithTwoVersions(orderId: string): Promise<{ first: string; second: string }> {
  const upload = async (url: string, body: Buffer, extra: Json) => {
    const announced = await office('POST', url, { originalName: 'care-and-fit-notes.pdf', contentType: 'application/pdf', sizeBytes: body.length, sha256: createHash('sha256').update(body).digest('hex'), ...extra }, 201)
    const upload = announced.upload
    expect((await app.inject({ method: 'PUT', url: upload.url, headers: upload.headers, payload: body })).statusCode).toBe(200)
    await office('POST', `/files/${announced.file.id}/complete`, undefined, 200)
    return announced.file.id as string
  }
  const first = await upload('/files', madeUpPdf('care and fit notes v1'), { recordType: 'SalesOrder', recordId: orderId, kind: 'DOCUMENT', companyId: companyA, visibility: ['OFFICE', 'PARTNER'], partyId: P1 })
  const second = await upload(`/files/${first}/versions`, madeUpPdf('care and fit notes v2'), {})
  return { first, second }
}

let docs: { quote: string; orderFile: { first: string; second: string }; reportV1: string } = { quote: '', orderFile: { first: '', second: '' }, reportV1: '' }

beforeAll(async () => {
  h = await startHarness('portal_customer_docs')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedNumbering({ db: h.database, namespace: NS })
  shipping = await seedShipping({ db: h.database, namespace: NS })
  await seedMoney({ db: h.database, namespace: NS })
  await seedEmail({ db: h.database, namespace: NS })
  // The letterhead a document needs (made up); the seeded accounts' bursts are production settings.
  await admin(`UPDATE "Company" SET "vatNumber" = 'IT00000003038', "fiscalCode" = '00000003038', "reaOffice" = 'MI', "reaNumber" = '0000001' WHERE id = $1`, [companyA])
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider IN ('R2', 'SES')`, [T])
  qualityActor = (await addUser(h, TENANT, { email: 'quality.documents@example.com' })).id
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId })
    const accountId = newId()
    await client.integrationAccount.create({ data: { id: accountId, provider: 'SES', code: 'ses-portal', label: 'Mail (fake)', mode: 'FAKE', rateLimitPerMinute: 6000, rateLimitBurst: 1000 } })
    const domain = `mail.${NS}.example.com`
    await client.emailIdentity.create({
      data: { id: newId(), companyId: companyA, kind: 'NOTIFICATION', domain, fromAddress: `noreply@${domain}`, displayName: 'Seed A', displayNamePolicy: 'COMPANY', replyDomain: `reply.${NS}.example.com`, accountId, verificationStatus: 'SUCCESS', dkimStatus: 'SUCCESS', isDefault: true },
    })
    await client.portalSettings.create({ data: { id: P1, partyId: P1, portalOn: true }, select: { id: true } })
  })
  world = await portalWorld(h, TENANT)
  freshGuard(h)
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null) },
  )

  // The office's documents, as its screens make them.
  const production = shipping.quality.production
  await fileTravelDocuments(app, 'quality', production.styleId, production.revisionId)
  await office('POST', `/shipping/shipments/${shipping.shipmentId}/documents/attach`, {}, 200)
  await office('POST', `/quality/inspections/${shipping.quality.passedInspectionId}/reports`, { language: 'en' })
  await office('POST', `/quality/inspections/${shipping.quality.passedInspectionId}/reports/share`, { shipmentId: shipping.shipmentId })
  docs.reportV1 = (await one<{ id: string }>(`SELECT id FROM "StoredFile" WHERE "recordType" = 'Shipment' AND "recordId" = $1 AND "originalName" LIKE '%inspection report%'`, [shipping.shipmentId])).id
  await office('POST', `/quality/shipments/${shipping.shipmentId}/certificates`, {})
  await office('POST', `/quality/shipments/${shipping.shipmentId}/certificates/share`, {})
  docs.orderFile = await orderFileWithTwoVersions(production.salesOrderId)
  docs.quote = await quotePdf()

  personId.buyer = await partnerPerson(people.buyer, P1, ['customer-buyer'])
  personId.finance = await partnerPerson(people.finance, P1, ['customer-finance'])
  personId.quality = await partnerPerson(people.quality, P1, ['customer-quality'])
  personId.designer = await partnerPerson(people.designer, P1, ['customer-designer'])
  personId.other = await partnerPerson(people.other, world.partyId, ['customer-buyer'])
  for (const name of Object.keys(people) as (keyof typeof people)[]) browsers[name] = await signedIn(people[name])
}, 1_500_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await app?.close()
  await h?.close()
}, 60_000)

/** Rows written as an older build wrote them (before the copy rule and the content wall), the database's rules off for them. */
async function replica(statements: readonly { readonly sql: string; readonly values?: unknown[] }[]): Promise<void> {
  await admin('BEGIN')
  try {
    await admin('SET LOCAL session_replication_role = replica')
    for (const statement of statements) await admin(statement.sql, statement.values ?? [])
    await admin('COMMIT')
  } catch (error) {
    await admin('ROLLBACK')
    throw error
  }
}

describe('the library per account by role (SAL-086)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('shows the buyer the delivery, conformity and order documents, newest first, each in its fixed version; no invoice', async () => {
    const list = await ok(browsers.buyer, '/portal/customer-documents')
    expect(list.chips.map((chip: Json) => chip.chip)).toEqual(['ALL', 'DELIVERY', 'CONFORMITY', 'ORDERS', 'OTHER'])
    // The files seed shares a made-up test report of the company with the customer: a certificate kind of file.
    expect(kinds(list)).toEqual(['CERTIFICATE', 'CERTIFICATE_OF_CONFORMITY', 'DECLARATION_OF_CONFORMITY', 'INSPECTION_REPORT', 'ORDER_CONFIRMATION', 'OTHER', 'USER_INFORMATION'])
    expect(byKind(list, 'CERTIFICATE')).toMatchObject({ group: 'CONFORMITY', for: { type: 'Company', label: null } })
    const doc = byKind(list, 'DECLARATION_OF_CONFORMITY')
    // fix-portal-numbers-1 (B-TH-303): its order by the customer's own number ("Your order N"), never the office's SEED-SO-….
    // owb-po-f1b (the brand wall): the shipment by its live DDT (144, the cancelled 143 never), never the office's SEED-SH-0001.
    expect(doc).toMatchObject({ group: 'CONFORMITY', version: 1, language: 'it', current: true, replacedBy: null, new: true, for: { type: 'Shipment', label: expect.stringMatching(/^DDT 144\//), order: { yourNumber: { seq: expect.any(Number) } } } })
    expect(doc.for.order.number).toBeUndefined()
    for (const item of (list.items as Json[]).filter((entry) => entry.for?.type === 'Shipment')) expect(item.for.label ?? '', item.kind).not.toMatch(/SH-\d/)
    expect(doc.title.en).toMatch(/^EU declaration of conformity · .*SEED-JKT-02 · v1$/)
    expect(doc.fingerprint).toBe(doc.sha256.slice(0, 12))
    expect(byKind(list, 'INSPECTION_REPORT')).toMatchObject({ version: 1, language: 'en' })
    expect(byKind(list, 'ORDER_CONFIRMATION')).toMatchObject({ group: 'ORDERS', for: { type: 'Quote' } })
    // The order's file: only its second version is current; the first names it.
    expect(byKind(list, 'OTHER')).toMatchObject({ id: docs.orderFile.second, version: 2, current: true })
    const all = await ok(browsers.buyer, '/portal/customer-documents?versions=all&group=OTHER')
    expect(all.items.map((item: Json) => [item.version, item.current, item.replacedBy?.id ?? null])).toEqual([
      [2, true, null],
      [1, false, docs.orderFile.second],
    ])
  })

  it('gives finance the invoices with their PDF or XML and amounts; quality the conformity without prices; not the designer', async () => {
    const finance = await ok(browsers.finance, '/portal/customer-documents?group=FINANCE')
    expect(finance.chips.map((chip: Json) => chip.chip)).toEqual(['ALL', 'DELIVERY', 'FINANCE', 'ORDERS', 'OTHER'])
    expect(finance.items.map((item: Json) => [item.kind, item.for?.label ?? null])).toEqual(expect.arrayContaining([['INVOICE', 'FT-2026-00001'], ['DEPOSIT_INVOICE', expect.any(String)]]))
    const invoice: Json = finance.items.find((item: Json) => item.title.en === 'Invoice · FT-2026-00001') ?? {}
    expect(invoice).toMatchObject({ grossTotal: 61000, currency: 'EUR', files: [{ format: 'XML' }] })
    expect((await ok(browsers.finance, '/portal/customer-documents')).items.some((item: Json) => item.group === 'CONFORMITY')).toBe(false)

    const quality = await ok(browsers.quality, '/portal/customer-documents')
    expect(quality.seesPrices).toBe(false)
    expect(quality.chips.map((chip: Json) => chip.chip)).toEqual(['ALL', 'DELIVERY', 'CONFORMITY', 'OTHER'])
    expect(kinds(quality)).not.toContain('ORDER_CONFIRMATION')
    expect(keysOf(quality.items).filter((name) => MONEY.test(name))).toEqual([])
    expect((await browsers.quality.get('/portal/customer-documents?group=FINANCE')).status).toBe(400)
    expect((await browsers.designer.get('/portal/customer-documents')).status).toBe(403)
    expect((await browsers.designer.get('/portal/customer-documents/conformity')).status).toBe(403)
  })

  it('keeps another customer out, and filters by order, by search and by new', async () => {
    expect((await ok(browsers.other, '/portal/customer-documents')).count).toBe(0)
    expect((await browsers.other.get(`/portal/customer-documents/${docs.orderFile.second}`)).status).toBe(404)
    const order = shipping.quality.production.salesOrderId
    const ofOrder = await ok(browsers.buyer, `/portal/customer-documents?orderId=${order}`)
    expect(kinds(ofOrder)).toEqual(['CERTIFICATE_OF_CONFORMITY', 'DECLARATION_OF_CONFORMITY', 'INSPECTION_REPORT', 'OTHER', 'USER_INFORMATION'])
    expect((await ok(browsers.buyer, `/portal/customer-documents?q=${encodeURIComponent('leaflet nothing')}`)).count).toBe(0)
    expect(kinds(await ok(browsers.buyer, `/portal/customer-documents?q=${encodeURIComponent('conformita JKT-02')}`))).toEqual(['DECLARATION_OF_CONFORMITY'])
    // B-W2b-F45: new = arrived after the previous visit (on the first one: the last 30 days) and not opened yet. The made-up
    // documents arrive as the test runs; one keeps a fixed day of the seed and leaves "new" 30 days after it: the documents
    // that arrived since then, read from the library's own answer (its dates and the last visit).
    const library = await ok(browsers.buyer, '/portal/customer-documents')
    const since = library.lastVisitAt ? Date.parse(library.lastVisitAt) : Date.now() - FIRST_VISIT_NEW_DAYS * 86_400_000
    const arrived = (library.items as Json[]).filter((item) => Date.parse(item.date) > since).map((item) => item.id).sort()
    const fresh = await ok(browsers.buyer, '/portal/customer-documents?new=true')
    expect(fresh.count).toBe(arrived.length)
    expect((fresh.items as Json[]).map((item) => item.id).sort()).toEqual(arrived)
    // B-W2b-F45 end
  })

  // N33 (owner round 2026-12-17, session 7): the library's filter bar.
  it('the bar keeps after every wall: the chips and the count stand under it, and its choices are this party’s only', async () => {
    const at = (browser: Browser, term: string) => ok(browser, `/portal/customer-documents?f=${encodeURIComponent(term)}`)
    const choices = async (browser: Browser, field: string): Promise<Json[]> => (await ok(browser, `/portal/list-filters/portal.documents/${field}?limit=50`)).choices
    const order = shipping.quality.production.salesOrderId

    const kept = await at(browsers.buyer, 'kind:DECLARATION_OF_CONFORMITY,INSPECTION_REPORT')
    expect(kinds(kept)).toEqual(['DECLARATION_OF_CONFORMITY', 'INSPECTION_REPORT'])
    expect(kept.count).toBe(kept.items.length)
    expect(kept.chips.find((chip: Json) => chip.chip === 'ALL').count).toBe(kept.count)
    // Each document is of one group: the groups' chips add up to All's, all under the term.
    expect(kept.chips.filter((chip: Json) => chip.chip !== 'ALL').reduce((sum: number, chip: Json) => sum + chip.count, 0)).toBe(kept.count)
    // The order of the bar keeps what the order's own tab keeps (its shipments' papers too).
    expect(kinds(await at(browsers.buyer, `order:${order}`))).toEqual(kinds(await ok(browsers.buyer, `/portal/customer-documents?orderId=${order}`)))
    expect((await at(browsers.buyer, 'language:en')).items.every((item: Json) => item.language === 'en')).toBe(true)
    // A price document is never a row of a person without prices, so the bar keeps none of it.
    expect((await at(browsers.quality, 'kind:INVOICE,ORDER_CONFIRMATION')).count).toBe(0)
    expect((await browsers.buyer.get(`/portal/customer-documents?f=${encodeURIComponent('customer:X')}`)).status).toBe(400)

    const orders = await choices(browsers.buyer, 'order')
    expect(orders.map((choice) => choice.value)).toContain(order)
    expect(JSON.stringify(orders)).not.toMatch(/SO-\d/)
    expect((await choices(browsers.quality, 'kind')).map((choice) => choice.value)).not.toContain('INVOICE')
    expect((await choices(browsers.buyer, 'language')).every((choice) => typeof choice.label === 'string')).toBe(true)
    // Another customer: no document of P1 is a row, so none of its orders or products is a choice.
    for (const field of ['order', 'product', 'kind']) expect(await choices(browsers.other, field), field).toEqual([])
    expect((await browsers.other.get(`/portal/list-filters/portal.documents/order?party=${P1}`)).status).toBe(400)
    expect((await browsers.designer.get('/portal/list-filters/portal.documents/order')).status).toBe(403)
  })
})

describe('downloads logged (QHS-111) and fixed versions (SAL-092)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('opens a document in place or saves it, each open recorded with who and what; then it is no longer new', async () => {
    const list = await ok(browsers.buyer, '/portal/customer-documents')
    const doc = byKind(list, 'DECLARATION_OF_CONFORMITY')
    const preview = await browsers.buyer.post(`/portal/customer-documents/${doc.id}/download`, { mode: 'preview' })
    expect(preview.status, JSON.stringify(preview.body)).toBe(200)
    expect(preview.body).toMatchObject({ document: { id: doc.id, kind: 'DECLARATION_OF_CONFORMITY', format: 'PDF' }, download: { mode: 'inline', method: 'GET' } })
    const bytes = await h.app.inject({ method: 'GET', url: (preview.body as Json).download.url })
    expect(bytes.statusCode).toBe(200)
    expect(bytes.rawPayload.subarray(0, 5).toString()).toBe('%PDF-')
    expect((await browsers.buyer.post(`/portal/customer-documents/${doc.id}/download`, {})).body).toMatchObject({ download: { mode: 'download' } })
    const logged = await admin<{ audience: string; actorId: string; partyId: string; after: Json }>(
      `SELECT audience::text AS audience, "actorId", "partyId", after FROM "AuditLog" WHERE action = 'customerDocuments.download' AND "recordId" = $1 ORDER BY at`,
      [doc.id],
    )
    expect(logged.map((row) => [row.audience, row.actorId, row.partyId, row.after.mode, row.after.kind])).toEqual([
      ['PARTNER', personId.buyer, P1, 'preview', 'DECLARATION_OF_CONFORMITY'],
      ['PARTNER', personId.buyer, P1, 'download', 'DECLARATION_OF_CONFORMITY'],
    ])
    expect(byKind(await ok(browsers.buyer, '/portal/customer-documents'), 'DECLARATION_OF_CONFORMITY').new).toBe(false)
    // Still new for a colleague who has not opened it.
    expect(byKind(await ok(browsers.quality, '/portal/customer-documents'), 'DECLARATION_OF_CONFORMITY').new).toBe(true)
  })

  it("serves finance an invoice's office-only XML; refuses it to a role without invoices", async () => {
    const invoice: Json = (await ok(browsers.finance, '/portal/customer-documents?group=FINANCE')).items.find((item: Json) => item.title.en === 'Invoice · FT-2026-00001') ?? {}
    const xml = invoice.files[0].fileId
    const opened = await browsers.finance.post(`/portal/customer-documents/${xml}/download`, {})
    expect(opened.status, JSON.stringify(opened.body)).toBe(200)
    expect(opened.body).toMatchObject({ document: { kind: 'INVOICE', format: 'XML' }, download: { mode: 'download' } })
    expect((await browsers.quality.post(`/portal/customer-documents/${xml}/download`, {})).status).toBe(404)
    expect((await browsers.buyer.post(`/portal/customer-documents/${xml}/download`, {})).status).toBe(404)
    expect((await browsers.designer.post(`/portal/customer-documents/${xml}/download`, {})).status).toBe(403)
  })

  it('names the version that replaced an earlier one; a withdrawn copy leaves the library and names the newer one', async () => {
    const earlier = await ok(browsers.buyer, `/portal/customer-documents/${docs.orderFile.first}`)
    expect(earlier.document).toMatchObject({ version: 1, current: false, replacedBy: { id: docs.orderFile.second, version: 2 } })
    expect(earlier.versions.map((version: Json) => version.version)).toEqual([2, 1])

    // A signed correction makes the inspection report's version 2; sharing it withdraws version 1's copy (B-W2b-123).
    const passed = shipping.quality.passedInspectionId
    const [defect] = await admin<{ id: string; siteId: string }>('SELECT id, "siteId" FROM "InspectionDefect" WHERE "inspectionId" = $1 LIMIT 1', [passed])
    const request = newId()
    await admin(
      `INSERT INTO "InspectionAmendment" (id, "tenantId", "siteId", "inspectionId", kind, field, "recordType", "recordId", before, after, reason, "signedById", "signedAt", "signatureSha256") VALUES ($1, $2, $3, $4, 'REQUEST', 'zone', 'InspectionDefect', $5, 'null'::jsonb, '"ELBOW_L"'::jsonb, 'Pinned at the wrong place.', $6, now(), $7)`,
      [request, T, defect!.siteId, passed, defect!.id, newId(), 'a'.repeat(64)],
    )
    await admin(`INSERT INTO "InspectionAmendment" (id, "tenantId", "siteId", "inspectionId", kind, "requestId", "signedById", "signedAt", "signatureSha256") VALUES ($1, $2, $3, $4, 'SIGNED', $5, $6, now(), $7)`, [newId(), T, defect!.siteId, passed, request, newId(), 'b'.repeat(64)])
    await office('POST', `/quality/inspections/${passed}/reports`, { language: 'en' })
    await office('POST', `/quality/inspections/${passed}/reports/share`, { shipmentId: shipping.shipmentId })

    const list = await ok(browsers.buyer, '/portal/customer-documents?group=CONFORMITY&versions=all')
    const reports = (list.items as Json[]).filter((item) => item.kind === 'INSPECTION_REPORT')
    expect(reports.map((item) => item.version)).toEqual([2])
    const gone = await ok(browsers.buyer, `/portal/customer-documents/${docs.reportV1}`)
    expect(gone).toMatchObject({ document: null, withdrawn: { version: 1, replacedBy: { id: reports[0]!.id, version: 2 } } })
    const refused = await browsers.buyer.post(`/portal/customer-documents/${docs.reportV1}/download`, {})
    expect(refused.status).toBe(409)
    expect((refused.body as Json).error.issues[0]).toMatchObject({ path: 'document/WITHDRAWN', message: expect.stringMatching(/withdrawn: open Inspection report.* \(version 2\) instead/) })
    expect((refused.body as Json).error.words).toEqual({ en: (refused.body as Json).error.message, it: `Questa versione è stata ritirata: aprite invece ${reports[0]!.title.it} (versione 2).` })
    // Another customer learns nothing of it.
    expect((await browsers.other.get(`/portal/customer-documents/${docs.reportV1}`)).status).toBe(404)
  })
})

describe('conformity per style received (SAL-087) and Home', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('names, per shipment of a style, the declaration and leaflet that travelled and the certificate valid on the shipping date', async () => {
    const answer = await ok(browsers.quality, '/portal/customer-documents/conformity')
    const style: Json = (answer.styles as Json[]).find((entry) => entry.style.code === 'SEED-JKT-02') ?? {}
    expect(style).toMatchObject({ ppe: true, certificateRequired: true })
    const row = style.received[0]
    const shipped = await one<{ id: string }>(`SELECT id FROM "Shipment" WHERE "tenantId" = $1 AND number = 'SEED-SH-0001'`, [T])
    expect(row).toMatchObject({
      shipment: { id: shipped.id }, // owb-po2c: by its id, never the office's SEED-SH-0001
      order: { yourNumber: { seq: expect.any(Number) } }, // fix-portal-numbers-1 (B-TH-303): never the office's SEED-SO-0002
      revision: 1,
      state: 'COMPLETE',
      declaration: { kind: 'DECLARATION_OF_CONFORMITY', version: 1, language: 'it' },
      userInformation: { kind: 'USER_INFORMATION' },
      certificate: { number: 'SEED-CERT-0003', validOnShippingDate: true },
    })
    expect(row.reports.map((report: Json) => report.kind).sort()).toEqual(['CERTIFICATE_OF_CONFORMITY', 'INSPECTION_REPORT'])
    // B-W2b-166: the style's public DoC address, and each batch's (the address its garment labels' QR holds).
    expect(style.publicDocAddress).toMatch(/\/doc\/[0-9A-HJKMNP-TV-Z]{8}$/)
    expect(row.batches).toEqual([{ number: 'SEED-BT-0001', publicDocAddress: expect.stringMatching(/\/doc\/[0-9A-HJKMNP-TV-Z]{8}$/) }])
    expect((await ok(browsers.quality, '/portal/customer-documents/conformity?q=nothing-like-this')).count).toBe(0)
    expect((await browsers.finance.get('/portal/customer-documents/conformity')).status).toBe(403)
  })

  it('the brand wall: a conformity row names its shipment by its id only, never the office series SH-… (owb-po2c)', async () => {
    const answer = await ok(browsers.quality, '/portal/customer-documents/conformity')
    const rows = (answer.styles as Json[]).flatMap((style) => style.received as Json[])
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect(Object.keys(row.shipment)).toEqual(['id'])
    const series = (await admin<{ number: string }>('SELECT number FROM "Shipment" WHERE "tenantId" = $1', [T])).map((entry) => entry.number)
    expect(series.length).toBeGreaterThan(0)
    expect(series.filter((number) => JSON.stringify(answer).includes(number))).toEqual([])
  })

  it('a wrong declaration that was taken back is marked, and names the right one beside it; the same PDF may stand for another product', async () => {
    const wrong = byKind(await ok(browsers.quality, '/portal/customer-documents?group=CONFORMITY'), 'DECLARATION_OF_CONFORMITY')
    expect(wrong.notValidSince).toBeNull()
    const [copy] = await admin<{ sourceFileId: string }>(`SELECT "sourceFileId" FROM "StoredFile" WHERE id = $1`, [wrong.id])
    const like = (id: string, from: string, more: string) => ({ sql: `INSERT INTO "StoredFile" SELECT * FROM jsonb_populate_record(NULL::"StoredFile", (SELECT to_jsonb(f) || jsonb_build_object('id', $1::uuid, 'storageKey', f."storageKey" || $1::text${more}) FROM "StoredFile" f WHERE f.id = $2))`, values: [id, from] })
    const declarations = async (versions = 'current') => ((await ok(browsers.quality, `/portal/customer-documents?group=CONFORMITY&versions=${versions}`)).items as Json[]).filter((item) => item.kind === 'DECLARATION_OF_CONFORMITY').map((item) => [item.id, item.notValidSince !== null, item.replacedBy?.id ?? null]).sort()
    const [other, otherFile, source, right] = [newId(), newId(), newId(), newId()]
    try {
      await replica([{ sql: `UPDATE "StoredFile" SET status = 'REMOVED' WHERE id = $1`, values: [copy!.sourceFileId] }])
      expect(await declarations()).toEqual([[wrong.id, true, null]])
      expect((await ok(browsers.quality, `/portal/customer-documents/${wrong.id}`)).document).toMatchObject({ current: false, notValidSince: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) })
      // The very same PDF is the paper of a product that is not on this shipment, and stands there: here it is wrong all the same.
      await replica([
        { sql: `INSERT INTO "ComplianceDocument" SELECT * FROM jsonb_populate_record(NULL::"ComplianceDocument", (SELECT to_jsonb(d) || jsonb_build_object('id', $1::uuid, 'styleId', (SELECT s.id FROM "Style" s WHERE s."tenantId" = d."tenantId" AND s.id <> d."styleId" AND NOT EXISTS (SELECT 1 FROM "ComplianceDocument" e WHERE e."styleId" = s.id) ORDER BY s.id LIMIT 1)) FROM "ComplianceDocument" d JOIN "StoredFile" f ON f."recordId" = d.id WHERE f.id = $2))`, values: [other, copy!.sourceFileId] },
        like(otherFile, copy!.sourceFileId, `, 'status', 'AVAILABLE', 'recordId', '${other}'`),
      ])
      expect(await declarations()).toEqual([[wrong.id, true, null]])
      // The files on the order's page and every other reader give no paper that was wrong, not even with a mark they do not draw.
      const onOrder = async () => (((await ok(browsers.quality, `/portal/sales-orders/${wrong.for.order.id}/files`)).groups as Json[]).flatMap((group) => group.files.map((file: Json) => file.id)))
      expect(await onOrder()).not.toContain(wrong.id)
      // Filed where it belongs, at another revision: on this shipment it was wrong, and stays so.
      const belongs = (more: string) => replica([{ sql: `UPDATE "ComplianceDocument" d SET ${more}, "styleId" = o."styleId" FROM "ComplianceDocument" o JOIN "StoredFile" f ON f."recordId" = o.id WHERE d.id = $1 AND f.id = $2`, values: [other, copy!.sourceFileId] }])
      await belongs('revision = o.revision + 7')
      expect(await declarations()).toEqual([[wrong.id, true, null]])
      // Filed as the wrong kind first: it is the leaflet of these very goods now, and is called so.
      await belongs(`revision = o.revision, kind = 'USER_INFORMATION', language = 'fr'`)
      expect(await declarations()).toEqual([])
      expect((await ok(browsers.quality, `/portal/customer-documents/${wrong.id}`)).document).toMatchObject({ kind: 'USER_INFORMATION', notValidSince: null, current: true })
      expect(await onOrder()).toContain(wrong.id)
      await belongs('revision = o.revision + 7')
      await replica([like(source, copy!.sourceFileId, `, 'status', 'AVAILABLE', 'sha256', repeat('ab', 32)`), like(right, wrong.id, `, 'sourceFileId', '${source}', 'sha256', repeat('ab', 32)`)])
      expect(await declarations()).toEqual([[right, false, null]])
      expect(await declarations('all')).toEqual([[right, false, null], [wrong.id, true, right]].sort())
    } finally {
      await replica([{ sql: `DELETE FROM "StoredFile" WHERE id = ANY ($1::uuid[])`, values: [[otherFile, source, right]] }, { sql: `DELETE FROM "ComplianceDocument" WHERE id = $1`, values: [other] }, { sql: `UPDATE "StoredFile" SET status = 'AVAILABLE' WHERE id = $1`, values: [copy!.sourceFileId] }])
    }
    expect(await declarations()).toEqual([[wrong.id, false, null]])
  })

  it('a withdrawn declaration leaves the library; the style says a document is missing', async () => {
    const doc = byKind(await ok(browsers.quality, '/portal/customer-documents?group=CONFORMITY'), 'DECLARATION_OF_CONFORMITY')
    await admin(`UPDATE "ComplianceDocument" SET status = 'WITHDRAWN', version = version + 1 WHERE "tenantId" = $1 AND kind = 'DECLARATION_OF_CONFORMITY' AND status = 'ISSUED'`, [T])
    expect(kinds(await ok(browsers.quality, '/portal/customer-documents?group=CONFORMITY'))).not.toContain('DECLARATION_OF_CONFORMITY')
    expect(await ok(browsers.quality, `/portal/customer-documents/${doc.id}`)).toMatchObject({ document: null, withdrawn: { version: 1, replacedBy: null } })
    const refused = await browsers.quality.post(`/portal/customer-documents/${doc.files[0].fileId}/download`, {})
    expect([refused.status, (refused.body as Json).error.words]).toEqual([409, { en: 'This version was withdrawn: ask us for the current one.', it: 'Questa versione è stata ritirata: chiedeteci quella di adesso.' }])
    const row = ((await ok(browsers.quality, '/portal/customer-documents/conformity')).styles as Json[]).find((entry) => entry.style.code === 'SEED-JKT-02')?.received[0]
    expect(row).toMatchObject({ state: 'INCOMPLETE', declaration: null })
  })

  it("counts the customer's new documents on Home, for the kinds the person sees; nothing for the designer", async () => {
    const counts = async (browser: Browser) => Object.fromEntries(((await ok(browser, '/portal/home')).counts as Json[]).map((count) => [count.key, count.value]))
    const buyer = await counts(browsers.buyer)
    expect(buyer['documents.new']).toBe((await ok(browsers.buyer, '/portal/customer-documents?new=true')).count)
    expect(buyer['documents.new']).toBeGreaterThan(0)
    expect((await counts(browsers.designer))['documents.new']).toBeNull()
  })
})

// ---- B-PR-44 (production plan L16; PW-16 "the portal tab shows only P2's shared files"): the files shared on an order's lines -----
describe("B-PR-44: an order line's files and its quote line's artwork under the line's order (PW-16)", { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it("lists them on the order's tab for the customer's buyer; another customer never sees them", async () => {
    // A line of the customer's made from its quote (the sales seed's SEED-SO-0001), and the file store.
    const line = await one<{ id: string; orderId: string; quoteLineId: string; number: string; customerSeq: number }>(
      `SELECT l.id, l."orderId", l."quoteLineId", o.number, o."customerSeq" FROM "SalesOrderLine" l JOIN "SalesOrder" o ON o.id = l."orderId" WHERE l."tenantId" = $1 AND l."partyId" = $2 AND l."quoteLineId" IS NOT NULL ORDER BY o.number, l.seq LIMIT 1`,
      [T, P1],
    )
    const store = await one<{ id: string }>(`SELECT id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY code LIMIT 1`, [T])
    // Artwork shown to the customer (as the order's "show in the portal" shares it: PARTNER, the record's own party).
    const shared = async (recordType: string, recordId: string, originalName: string): Promise<string> => {
      const id = newId()
      const at = new Date()
      await h.database.withScope({ audience: 'office', tenantId: T, actorId: qualityActor }, (client) =>
        client.storedFile.create({
          data: seedFile(T, { id, companyId: companyA, recordType, recordId, kind: 'DOCUMENT', category: 'ARTWORK', originalName, contentType: 'application/pdf', sizeBytes: 2048, storeAccountId: store.id, storageKey: `t/${T}/c/${companyA}/2026/${newId()}`, status: 'AVAILABLE', availableAt: at, visibility: ['OFFICE', 'PARTNER'], partyId: P1, createdAt: at, updatedAt: at }),
          select: { id: true },
        }),
      )
      return id
    }
    const lineFile = await shared('SalesOrderLine', line.id, 'pr2b line artwork.pdf')
    const quoteFile = await shared('QuoteLine', line.quoteLineId, 'pr2b quote line artwork.pdf')
    const ofOrder = await ok(browsers.buyer, `/portal/customer-documents?orderId=${line.orderId}`)
    const entry = (id: string): Json => (ofOrder.items as Json[]).find((item) => item.id === id) ?? {}
    // fix-portal-numbers-1 (B-TH-303): the line's order by the customer's own number ("#N"), never the office's series.
    expect(entry(lineFile)).toMatchObject({ kind: 'OTHER', group: 'OTHER', for: { type: 'SalesOrderLine', id: line.id, label: `#${line.customerSeq}`, order: { id: line.orderId, yourNumber: { seq: line.customerSeq } } } })
    expect(entry(quoteFile)).toMatchObject({ kind: 'OTHER', group: 'OTHER', for: { type: 'QuoteLine', id: line.quoteLineId, label: `#${line.customerSeq}`, order: { id: line.orderId, yourNumber: { seq: line.customerSeq } } } })
    // Another customer: not on the order's tab, not in its library, not by id.
    expect((await ok(browsers.other, `/portal/customer-documents?orderId=${line.orderId}`)).count).toBe(0)
    const theirs = JSON.stringify(await ok(browsers.other, '/portal/customer-documents?versions=all'))
    for (const id of [lineFile, quoteFile]) {
      expect(theirs).not.toContain(id)
      expect((await browsers.other.get(`/portal/customer-documents/${id}`)).status).toBe(404)
    }
  })
})
// ---- end B-PR-44

// ---- fix-pr-4 (the brand wall; the pr3m findings): an old copy of another customer's content, and the documents that carry prices -----
describe("fix-pr-4: an old copy whose content is another customer's is never listed or opened; a proforma only for a role with prices", { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  /** A made-up file of a record, as the office's files panel keeps it (shared with the customer when `partyId` is given). */
  async function fileOn(recordType: string, recordId: string, originalName: string, partyId: string | null): Promise<string> {
    const store = await one<{ id: string }>(`SELECT id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY code LIMIT 1`, [T])
    const id = newId()
    const at = new Date()
    await h.database.withScope({ audience: 'office', tenantId: T, actorId: qualityActor }, (client) =>
      client.storedFile.create({
        data: seedFile(T, { id, companyId: companyA, recordType, recordId, kind: 'DOCUMENT', originalName, contentType: 'application/pdf', sizeBytes: 2048, storeAccountId: store.id, storageKey: `t/${T}/c/${companyA}/2026/${newId()}`, status: 'AVAILABLE', availableAt: at, visibility: partyId ? ['OFFICE', 'PARTNER'] : ['OFFICE'], partyId, createdAt: at, updatedAt: at }),
        select: { id: true },
      }),
    )
    return id
  }

  it("leaves out of the library, by id and from a download a copy shared with the customer whose source is another customer's; its own copy stays", async () => {
    const order = shipping.quality.production.salesOrderId
    // The source: a file of the other customer's own record (office only).
    const theirs = await fileOn('Party', world.partyId, 'fix-pr-4 their price sheet.pdf', null)
    const ours = await fileOn('Party', P1, 'fix-pr-4 our own sheet.pdf', null)
    // Two old copies shared with this customer on its order: of the other customer's file, and of its own.
    const walled = await fileOn('SalesOrder', order, 'fix-pr-4 old copy.pdf', P1)
    const own = await fileOn('SalesOrder', order, 'fix-pr-4 own copy.pdf', P1)
    await replica([
      { sql: `UPDATE "StoredFile" SET "sourceFileId" = $2 WHERE id = $1`, values: [walled, theirs] },
      { sql: `UPDATE "StoredFile" SET "sourceFileId" = $2 WHERE id = $1`, values: [own, ours] },
    ])
    const all = await ok(browsers.buyer, '/portal/customer-documents?versions=all')
    const listed = (all.items as Json[]).map((item) => item.id)
    expect(listed).toContain(own)
    expect(listed).not.toContain(walled)
    expect(JSON.stringify(await ok(browsers.buyer, `/portal/customer-documents?orderId=${order}&versions=all`))).not.toContain(walled)
    // By id and on a download: not found, as a wrong id (never a word that another customer exists).
    const byId = await browsers.buyer.get(`/portal/customer-documents/${walled}`)
    expect(byId.status).toBe(404)
    const download = await browsers.buyer.post(`/portal/customer-documents/${walled}/download`, {})
    expect(download.status).toBe(404)
    for (const answer of [byId, download]) expect(JSON.stringify(answer.body)).not.toMatch(/their price sheet|another customer/i)
    expect((await browsers.buyer.get(`/portal/customer-documents/${own}`)).status).toBe(200)
  })

  it('a proforma shared on the shipment is a "Proforma invoice" of the priced group for the buyer; the quality person (no prices) never lists, opens or downloads it', async () => {
    const file = await fileOn('Shipment', shipping.shipmentId, 'fix-pr-4 proforma.pdf', P1)
    await replica([
      {
        sql: `INSERT INTO "GeneratedDocument" (id, "tenantId", "companyId", "recordType", "recordId", kind, version, fingerprint, language, number, "fileId", "createdAt") VALUES ($1, $2, $3, 'Shipment', $4, 'PROFORMA', 1, $5, 'en', 'PF-T-0001', $6, now())`,
        values: [newId(), T, companyA, shipping.shipmentId, 'c'.repeat(64), file],
      },
    ])
    const buyer = await ok(browsers.buyer, '/portal/customer-documents?group=ORDERS')
    expect((buyer.items as Json[]).find((item) => item.id === file)).toMatchObject({ kind: 'PROFORMA', group: 'ORDERS', title: { en: 'Proforma invoice · PF-T-0001', it: 'Fattura proforma · PF-T-0001' } })
    const quality = await ok(browsers.quality, '/portal/customer-documents?versions=all')
    expect((quality.items as Json[]).map((item) => item.id)).not.toContain(file)
    expect(kinds(quality)).not.toContain('PROFORMA')
    expect((await browsers.quality.get(`/portal/customer-documents/${file}`)).status).toBe(404)
    expect((await browsers.quality.post(`/portal/customer-documents/${file}/download`, {})).status).toBe(404)
  })
})
// ---- end fix-pr-4

// ---- fix-portal-numbers-1 (B-TH-303, Owner decision PR-06; end check walk F-PR-16 on SCR-183) -------------------------------------
// A customer reads ITS OWN running numbers ("Your order 7", "#7") and its own PO, never our shared series (SEED-SO-…, SEED-QT-…), so
// no customer reads another's volume from it. Fiscal numbers (invoices, DDTs) stay. What Home reads — What waits for you (GET
// /portal/home, /portal/tasks), the next deliveries, the new documents, the search — and the Documents page carry none of the
// customer's office numbers (file names are the documents' own and are left out of the scan); the office's read still does.
describe("fix-portal-numbers-1: the customer's Home reads name its own numbers, never the office's series", { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const email = 'pia.numbers@seed-racing.example'
  let reader: Browser
  beforeAll(async () => {
    await partnerPerson(email, P1, ['customer-buyer', 'partner-upload'])
    freshGuard(h)
    reader = await signedIn(email)
  }, 600_000)

  /** What the customer reads, without the files' own names (a document's file is named as it was made). */
  const words = (value: unknown): string => JSON.stringify(value, (key, item) => (key === 'files' || key === 'fileName' ? undefined : item))

  it('What waits for you, the next deliveries, the new documents, the library, conformity, parcels and the search: its own numbers only; the office still reads its own', async () => {
    const orders = await admin<{ id: string; number: string; customerSeq: number | null }>(`SELECT id, number, "customerSeq" FROM "SalesOrder" WHERE "tenantId" = $1 AND "partyId" = $2`, [T, P1])
    const quotes = await admin<{ number: string }>(`SELECT number FROM "Quote" WHERE "tenantId" = $1 AND "partyId" = $2`, [T, P1])
    const officeNumbers = [...orders.map((row) => row.number), ...quotes.map((row) => row.number)]
    expect(orders.length).toBeGreaterThan(0)
    expect(orders.every((row) => row.customerSeq !== null)).toBe(true)
    const order = orders.find((row) => row.id === shipping.quality.production.salesOrderId)!

    // The office asks the customer for a document on its order, as POST /partners/:partyId/tasks opens it (its label: the office's
    // own number, recordLabelOf); this app has no office sign-in (that route runs on the app's clock), so the task opens here.
    const opened = await command(callerFor(h.database, systemContext(T, `test-${newId()}`)), { name: 'partnerTasks.open', input: { orderId: order.id } }, async (tools) => ({
      taskId: (await openTaskInCommand(tools, { companyId: companyA, partyId: P1, kind: 'UPLOAD_DOCUMENT', record: { type: 'SalesOrder', id: order.id, label: order.number }, sourceKey: `Ask:${newId()}`, dueAt: null, askedBy: { id: qualityActor, name: 'Made-up sales' } })).task.id,
    }))
    // The office keeps reading its own number (its view of the task, as the office's list gives it).
    const row = await h.database.withScope({ audience: 'office', tenantId: T, actorId: qualityActor }, (client) => taskById(client, opened.result.taskId))
    expect(taskView(row!, h.clock.now(), 'Europe/Rome').record).toMatchObject({ type: 'SalesOrder', id: order.id, label: order.number })

    const home = await ok(reader, '/portal/home')
    const waiting = (home.waiting as Json[]).find((task) => task.record.id === order.id)
    expect(waiting).toMatchObject({ kind: 'UPLOAD_DOCUMENT', record: { label: `#${order.customerSeq}` }, words: { en: `Upload the document we asked for on #${order.customerSeq}` } })
    const next = await ok(reader, '/portal/sales-orders?chip=OPEN&limit=5&progress=true')
    expect((next.items as Json[]).filter((row) => row.kind === 'ORDER').every((row) => row.number === null && row.yourNumber?.seq > 0)).toBe(true)
    const library = await ok(reader, '/portal/customer-documents?versions=all')
    expect((library.items as Json[]).filter((item) => item.for?.order).every((item) => item.for.order.yourNumber?.seq > 0 && !('number' in item.for.order))).toBe(true)
    const reads: Record<string, unknown> = {
      home,
      tasks: await ok(reader, '/portal/tasks?state=OPEN'),
      next,
      newDocuments: await ok(reader, '/portal/customer-documents?new=true&limit=5'),
      library,
      conformity: await ok(reader, '/portal/customer-documents/conformity'),
      // Found by the office's number (printed on the papers it holds) or a delivery's, shown by its own.
      searchOrder: (await ok(reader, `/portal/search?q=${encodeURIComponent(order.number)}`)).groups,
      searchShipment: (await ok(reader, '/portal/search?q=SEED-SH-0001')).groups,
    }
    expect(JSON.stringify(reads.searchOrder)).toContain(`#${order.customerSeq}`)
    // owb-po-f1e (the brand wall): the delivery found by the office's SEED-SH-0001 is shown by its live DDT (144), never by it.
    expect(JSON.stringify(reads.searchShipment)).toMatch(/"ourRef":"144\//)
    expect(JSON.stringify(reads.searchShipment)).not.toMatch(/SH-\d/)
    for (const [name, read] of Object.entries(reads)) expect(officeNumbers.filter((number) => words(read).includes(number)), name).toEqual([])
  })
})
// ---- end fix-portal-numbers-1
