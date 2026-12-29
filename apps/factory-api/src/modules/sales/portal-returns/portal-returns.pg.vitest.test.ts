import { createHash } from 'node:crypto'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedShipping } from '../../../../../../packages/factory-db/seed/shipping'
import { seed as seedCapa } from '../../../../../../packages/factory-db/seed/capa'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { callerFor } from '../../../core/command'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, Browser, startHarness, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { moveCapa } from '../../quality/capa/capa'
import { makeReport } from '../../quality/capa/report'
import { publishAnswer, shareEightD } from '../../quality/complaints/portal/publish'
import { authoriseReturn, rejectReturn } from './office'

/**
 * Returns and complaints from outside on the local stack (B-W2b-192; SAL-334, SAL-424; CO5:01, CO5:02), through the real
 * app, the real portal sign-in by code and real link tokens: the factory-db seeds up to the CAPA wave (SEED-RMA-0001
 * AUTHORISED, SEED-RMA-0002 INSPECTED, SEED-CMP-0001 a SAFETY complaint of the brand SEED-C1 with SEED-8D-0001 at D3 and a
 * letter written, SH-0001 SHIPPED), its portal switched on, the customer's buyer (with the upload right), quality and
 * viewer, another customer's buyer, an office person of sales. Every name, number and address is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/sales/portal-returns`.
 */

let h: Harness
const NS = 'portal-returns-a'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')
const CMP1 = seedUuid(NS, 'returns:CMP-0001')
const EIGHT_D = seedUuid(NS, 'capa:capa:8D-0001')
const tenant: TestTenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!
/** A seeded case as its customer reads it: its id and the customer's own number of it ("#1"). */
const ownCase = async (table: 'ReturnAuthorisation' | 'Complaint', number: string): Promise<{ id: string; number: string }> => {
  const row = await one<{ id: string; customerSeq: number }>(`SELECT id, "customerSeq" FROM "${table}" WHERE "tenantId" = $1 AND number = $2`, [T, number])
  return { id: row.id, number: `#${row.customerSeq}` }
}
const events = async (type: string) => (await admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = $2 ORDER BY "occurredAt", id`, [T, type])).map((row) => row.payload)

const people = { buyer: 'bianca.buyer@seed-racing.example', quality: 'quinto.quality@seed-racing.example', viewer: 'vito.viewer@seed-racing.example', other: 'otto.buyer@brand-alpha.example' }
const browsers = {} as Record<keyof typeof people, Browser>
const userIds = {} as Record<keyof typeof people, string>
let officeId = ''
let office: Browser

let keyCount = 0
const key = () => `w2b192-${process.pid}-${++keyCount}-${Date.now()}`
const post = (browser: Browser, url: string, body: unknown = {}) => browser.post(url, body, { headers: { 'idempotency-key': key() } })
const linkCall = (token: string, method: 'GET' | 'POST', url: string, payload?: unknown, idempotencyKey = key()) =>
  h.app.inject({ method, url, headers: { 'x-factory-link': token, 'user-agent': 'SeedPhone/1.0', ...(method === 'POST' ? { 'idempotency-key': idempotencyKey } : {}) }, ...(payload === undefined ? {} : { payload: payload as object }) })
const tokenOf = (url: string): string => decodeURIComponent(url.split('#token=')[1] ?? '')

const OFFICE: Permission[] = ['sales.returns.view', 'sales.returns.manage', 'quality.complaints.view', 'quality.complaints.manage', 'quality.capa.view', 'quality.capa.manage', 'files.read', 'files.manage', 'files.upload']
const officeCaller = () => callerFor(h.database, { audience: 'office', tenantId: T, actorId: officeId, requestId: newId(), grants: [{ permissions: OFFICE, companies: 'all', sites: 'all', parties: 'all' }] })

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

/** A made-up photo without location data: JFIF, a comment, then the image. */
function photo(): Buffer {
  const segment = (marker: number, data: number[]): number[] => [0xff, marker, ((data.length + 2) >> 8) & 0xff, (data.length + 2) & 0xff, ...data]
  const ascii = (text: string): number[] => Array.from(text, (c) => c.charCodeAt(0))
  return Buffer.from([0xff, 0xd8, ...segment(0xe0, [...ascii('JFIF\0'), 1, 2, 0, 0, 1, 0, 1, 0, 0]), ...segment(0xfe, ascii('made-up seam')), ...segment(0xc0, [8, 0, 2, 0, 2, 1, 1, 0x11, 0]), ...segment(0xda, [1, 1, 0, 0, 63, 0]), 0x11, 0x22, 0xff, 0x00, 0x33, 0xff, 0xd9])
}

async function sendPhoto(announce: () => Promise<{ status: number; body: Json }>, complete: (fileId: string) => Promise<{ status: number; body: Json }>): Promise<string> {
  const announced = await announce()
  expect(announced.status, JSON.stringify(announced.body)).toBe(201)
  const put = await h.app.inject({ method: 'PUT', url: announced.body.upload.url, headers: announced.body.upload.headers, payload: photo() })
  expect(put.statusCode, put.body).toBeLessThan(300)
  const done = await complete(announced.body.file.id)
  expect(done.status, JSON.stringify(done.body)).toBe(200)
  expect(done.body.file.status).toBe('AVAILABLE')
  return announced.body.file.id as string
}

const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

beforeAll(async () => {
  h = await startHarness('portal_returns')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedShipping({ db: h.database, namespace: NS })
  await seedCapa({ db: h.database, namespace: NS })
  await seedReasons({ db: h.database, namespace: NS })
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
  // The seeded FAKE file store allows a burst of 10 calls: this file stores, copies and serves more in a minute.
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider = 'R2'`, [T])
  // The letterhead the 8D report, the letter and the instructions need (c.c. art. 2250), made up.
  await admin(`UPDATE "Company" SET "vatNumber" = 'IT00000003038', "fiscalCode" = '00000003038', "reaOffice" = 'MI', "reaNumber" = '0000001' WHERE id = $1`, [companyA])
  const world = await portalWorld(h, tenant)
  freshGuard(h)
  userIds.buyer = await partnerPerson(people.buyer, P1, ['customer-buyer', 'partner-comment', 'partner-upload'])
  userIds.quality = await partnerPerson(people.quality, P1, ['customer-quality'])
  userIds.viewer = await partnerPerson(people.viewer, P1, ['customer-viewer'])
  userIds.other = await partnerPerson(people.other, world.partyId, ['customer-buyer'])
  for (const name of Object.keys(people) as (keyof typeof people)[]) browsers[name] = await signedIn(people[name])
  // The office person: a role of the returns' and complaints' permissions without two-factor (the system roles ask it).
  await admin(`INSERT INTO "Role" (id, "tenantId", key, name, permissions, "requireMfa") VALUES ($1, $2, 'claims-desk-192', 'Claims desk (test)', $3, false)`, [newId(), T, ['home.view', ...OFFICE]])
  officeId = (await addUser(h, tenant, { email: 'sara.sales.192@example.com', role: 'claims-desk-192' })).id
  office = new Browser(h.app)
  const signed = await office.signIn(NS, 'sara.sales.192@example.com', 'quiet-harbour-lantern-58')
  expect(signed.status, JSON.stringify(signed.body)).toBe(200)
}, 300_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

let requested: Json

describe('the cases and a return request from the portal (SAL-334)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('lists the customer cases with the next step in its words; another customer sees none of them', async () => {
    const list = await ok(browsers.buyer, '/portal/returns/grid?tab=ALL')
    // The brand wall: every case by the customer's own number ("#1"), never the office's RMA or complaint series.
    const [rma1, rma2, cmp1] = [await ownCase('ReturnAuthorisation', 'SEED-RMA-0001'), await ownCase('ReturnAuthorisation', 'SEED-RMA-0002'), await ownCase('Complaint', 'SEED-CMP-0001')]
    const all = [...list.cases, ...list.complaints]
    const numbers = all.map((item: Json) => ({ type: item.type, id: item.id, number: item.number }))
    expect(numbers).toEqual(expect.arrayContaining([{ type: 'RETURN', ...rma1 }, { type: 'RETURN', ...rma2 }, { type: 'COMPLAINT', ...cmp1 }]))
    expect(JSON.stringify(list)).not.toMatch(/SEED-(RMA|CMP)-/)
    const waiting = all.find((item: Json) => item.id === rma1.id)
    expect(waiting).toMatchObject({ type: 'RETURN', state: 'SEND_IT_BACK', next: { forYou: true, code: 'SEND_IT_BACK' }, open: true })
    expect((await ok(browsers.buyer, '/portal/returns/grid?tab=WAITING')).cases.map((item: Json) => item.id)).toContain(rma1.id)
    expect(all.find((item: Json) => item.id === cmp1.id)).toMatchObject({ type: 'COMPLAINT', state: 'INVESTIGATING', next: { forYou: false } })
    expect(list).toMatchObject({ mayRequest: true })
    expect((await ok(browsers.viewer, '/portal/returns/grid')).mayRequest).toBe(false)
    expect(await ok(browsers.other, '/portal/returns/grid?tab=ALL')).toMatchObject({ cases: [], complaints: [] })
    // The old list is gone: the address reads as a page that does not exist.
    expect((await browsers.buyer.get('/portal/returns')).status).toBe(404)
  })

  it('offers what may come back without a price for a role without prices, then makes an RMA REQUESTED from the request', async () => {
    const offer = await ok(browsers.buyer, '/portal/returns/returnable')
    const item = offer.items.find((entry: Json) => entry.canReturn >= 1)
    expect(item).toBeDefined()
    expect(offer.reasons.length).toBeGreaterThan(0)
    expect(offer.outcomes.map((entry: Json) => entry.code)).toEqual(['REPLACE', 'REPAIR', 'CREDIT'])
    const viewerOffer = await ok(browsers.viewer, '/portal/returns/returnable')
    expect(viewerOffer.items.every((entry: Json) => entry.unitPrice === undefined)).toBe(true)
    const reason = offer.reasons.find((entry: Json) => !entry.needsNote) ?? offer.reasons[0]
    const body = { lines: [{ invoiceLineId: item.invoiceLineId, salesOrderLineId: item.salesOrderLineId, size: item.size, quantity: 1, reasonCode: reason.code, reasonNote: 'The seam opened after two rides.' }], outcomeWanted: 'REPAIR', customerRef: 'CL-RET-1', note: 'Please collect it with the next delivery.' }
    // REFUSED: more than may come back (409 in words, at the line's quantity).
    const above = await post(browsers.buyer, '/portal/returns', { ...body, lines: [{ ...body.lines[0], quantity: 999 }] })
    expect(above.status, JSON.stringify(above.body)).toBe(409)
    expect(above.body.error.issues[0].path).toBe('body/lines/0/quantity')
    // REFUSED: the viewer may not ask.
    expect((await post(browsers.viewer, '/portal/returns', body)).status).toBe(403)
    const sent = await post(browsers.buyer, '/portal/returns', body)
    expect(sent.status, JSON.stringify(sent.body)).toBe(201)
    requested = sent.body.return
    expect(requested).toMatchObject({ status: 'REQUESTED', state: 'REQUESTED', yourRef: 'CL-RET-1', next: { forYou: false, code: 'WE_DECIDE' } })
    expect(requested.request).toMatchObject({ via: 'PORTAL', outcomeWanted: { code: 'REPAIR' }, note: 'Please collect it with the next delivery.' })
    expect(requested.request.lines).toHaveLength(1)
    expect(sent.body.sent.words.en).toMatch(new RegExp(`^Return request ${requested.number} opened\\.`))
    // B-W2b-F13b (wave 23): how it came, the wish and the words are the RMA's own columns, written with it.
    const row = await one('SELECT status::text, "createdById", "authorisedAt", "goodsDueBy", channel::text, "outcomeWanted"::text AS "outcomeWanted", "customerNote" FROM "ReturnAuthorisation" WHERE id = $1', [requested.id])
    expect(row).toEqual({ status: 'REQUESTED', createdById: userIds.buyer, authorisedAt: null, goodsDueBy: null, channel: 'PORTAL', outcomeWanted: 'REPAIR', customerNote: 'Please collect it with the next delivery.' })
    // The partner role reads them on its own RMA (wave 23's grant), never a hidden column; another party reads nothing.
    const asPartner = <R>(partyId: string, read: (client: any) => Promise<R>) => h.database.withScope({ audience: 'partner', tenantId: T, actorId: userIds.buyer, partyId }, read)
    expect(await asPartner(P1, (client) => client.returnAuthorisation.findUnique({ where: { id: requested.id }, select: { status: true, channel: true, outcomeWanted: true, customerNote: true } }))).toEqual({ status: 'REQUESTED', channel: 'PORTAL', outcomeWanted: 'REPAIR', customerNote: 'Please collect it with the next delivery.' })
    await expect(asPartner(P1, (client) => client.returnAuthorisation.findUnique({ where: { id: requested.id }, select: { internalNote: true } }))).rejects.toThrow(/permission denied/)
    await expect(asPartner(P1, (client) => client.returnAuthorisation.findUnique({ where: { id: requested.id }, select: { createdById: true } }))).rejects.toThrow(/permission denied/)
    expect(await asPartner(seedUuid(NS, 'party:P2'), (client) => client.returnAuthorisation.findUnique({ where: { id: requested.id }, select: { id: true } }))).toBeNull()
    expect((await events('return_request.sent')).find((payload) => payload.returnId === requested.id)).toMatchObject({ via: 'PORTAL', pieces: 1, partyId: P1 })
    const audit = await one('SELECT "actorId", after FROM "AuditLog" WHERE "recordType" = $1 AND "recordId" = $2 AND action = $3', ['ReturnAuthorisation', requested.id, 'portalReturns.request'])
    expect(audit).toMatchObject({ actorId: userIds.buyer, after: { via: 'PORTAL', byPartner: true, outcomeWanted: 'REPAIR' } })
  })

  it('takes photos of a line while undecided, served back without location data', async () => {
    const line = requested.request.lines[0]
    const bytes = photo()
    const fileId = await sendPhoto(
      () => post(browsers.buyer, `/portal/returns/${requested.id}/photos`, { lineId: line.id, originalName: 'seam.jpg', contentType: 'image/jpeg', sizeBytes: bytes.length, sha256: sha(bytes) }),
      (id) => post(browsers.buyer, `/portal/returns/${requested.id}/photos/${id}/complete`),
    )
    const record = (await ok(browsers.buyer, `/portal/returns/${requested.id}`)).return
    expect(record.request.lines[0].photos.map((file: Json) => file.id)).toEqual([fileId])
    expect(await one('SELECT visibility::text[] AS visibility, "partyId", "recordType" FROM "StoredFile" WHERE id = $1', [fileId])).toEqual({ visibility: ['OFFICE', 'PARTNER', 'LINK'], partyId: P1, recordType: 'ReturnLine' })
    const opened = await post(browsers.viewer, `/portal/returns/files/${fileId}/open`, { mode: 'preview' })
    expect(opened.status, JSON.stringify(opened.body)).toBe(200)
    expect(opened.body.download.url).toBeTruthy()
    // REFUSED: the viewer has no upload right; another customer does not find the return.
    expect((await post(browsers.viewer, `/portal/returns/${requested.id}/photos`, { originalName: 'x.jpg', contentType: 'image/jpeg', sizeBytes: bytes.length, sha256: sha(bytes) })).status).toBe(403)
    expect((await browsers.other.get(`/portal/returns/${requested.id}`)).status).toBe(404)
  })

  it('the office authorises it in Returns: the customer reads "send it back by" and prints the instructions', async () => {
    const before = await one<{ version: number }>('SELECT version FROM "ReturnAuthorisation" WHERE id = $1', [requested.id])
    const answer = await authoriseReturn(officeCaller(), requested.id, { version: before.version })
    // B-W2b-F13b: the office's record shows how it came, the wish and the customer's words.
    expect(answer.return).toMatchObject({ status: 'AUTHORISED', channel: 'PORTAL', outcomeWanted: 'REPAIR', customerNote: 'Please collect it with the next delivery.' })
    expect((await events('return.authorised')).some((payload) => payload.returnId === requested.id)).toBe(true)
    const record = (await ok(browsers.buyer, `/portal/returns/${requested.id}`)).return
    expect(record).toMatchObject({ state: 'SEND_IT_BACK', next: { forYou: true, code: 'SEND_IT_BACK' }, progress: { instructions: true } })
    expect(record.progress.decision.en).toMatch(/^Approved: send it back/)
    expect(record.progress.milestones.map((step: Json) => step.state)).toEqual(['DONE', 'DONE', 'CURRENT', 'TODO', 'TODO'])
    const pdf = await browsers.buyer.get(`/portal/returns/${requested.id}/instructions?language=en`)
    expect(pdf.status).toBe(200)
    expect(pdf.response.headers['content-type']).toBe('application/pdf')
    expect(pdf.response.rawPayload.subarray(0, 4).toString()).toBe('%PDF')
    // The goods are looked at: a grade can still be put right, so the customer reads none before the decision, and then with it.
    const line = await one<{ id: string }>('SELECT id FROM "ReturnLine" WHERE "returnId" = $1 ORDER BY seq LIMIT 1', [requested.id])
    const force = (sql: string) => admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "ReturnLine" SET ${sql} WHERE id = '${line.id}'; END $$`)
    await force(`grade = 'UNUSABLE', "receivedQuantity" = 1`)
    const looked = (await ok(browsers.buyer, `/portal/returns/${requested.id}`)).return
    expect(looked.progress.inspection).toEqual([])
    expect(JSON.stringify(looked)).not.toContain('UNUSABLE')
    await force(`disposition = 'REPAIR'`)
    expect((await ok(browsers.buyer, `/portal/returns/${requested.id}`)).return.progress.inspection).toEqual([expect.objectContaining({ received: 1, grade: expect.objectContaining({ code: 'UNUSABLE' }), outcome: expect.objectContaining({ code: 'REPAIR' }) })])
    // Its repairs: one line may hold several garments, each with a repair of its own. "Sent back" is said of those that left, never of all.
    const past = (sql: string) => admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; ${sql}; END $$`)
    await past(`UPDATE "ReturnAuthorisation" SET status = 'INSPECTED', "receivedAt" = now(), "inspectedAt" = now() WHERE id = '${requested.id}'`)
    const repairOf = async (number: string, made: string) => {
      const id = newId()
      await past(`INSERT INTO "RepairOrder" (id, "tenantId", "companyId", "siteId", "partyId", number, "returnLineId", problem, stage, "receivedAt", "createdAt", "updatedAt") SELECT '${id}', r."tenantId", r."companyId", r."siteId", r."partyId", '${number}', '${line.id}', 'Made up.', 'RECEIVED', now(), '${made}', now() FROM "ReturnAuthorisation" r WHERE r.id = '${requested.id}'`)
      return id
    }
    const goes = (id: string, day: string | null) => past(`UPDATE "RepairOrder" SET stage = '${day ? 'SHIPPED' : 'RECEIVED'}', "shippedAt" = ${day ? `'${day}T10:00:00Z'` : 'NULL'} WHERE id = '${id}'`)
    const readAll = async () => {
      const page = (await ok(browsers.buyer, `/portal/returns/${requested.id}`)).return
      const listed = (await ok(browsers.buyer, '/portal/returns/grid?tab=ALL')).cases.find((entry: Json) => entry.id === requested.id)
      expect(listed.next).toEqual(page.next)
      return { page, code: page.next.code, words: page.next.words, inspected: page.progress.inspection[0], row: listed.rows.find((entry: Json) => entry.id === line.id).state.en }
    }
    const first = await repairOf('MADE-UP-REP-7', '2026-11-18T08:00:00Z')
    expect(await readAll()).toMatchObject({ code: 'WE_CARRY_OUT', inspected: { sentBack: null, repairs: [{ id: first, sentBack: null }] }, row: 'We repair it and send it back' })
    await goes(first, '2026-11-20')
    const alone = await readAll()
    expect(alone).toMatchObject({ code: 'SENT_BACK', words: { en: expect.stringMatching(/^Sent back to you on 20 /), it: expect.stringMatching(/^Rispedito a voi il 20 /) }, inspected: { repairs: [{ id: first, sentBack: '2026-11-20' }] }, row: expect.stringMatching(/^Sent back to you on 20 /) })
    expect(JSON.stringify(alone.page)).not.toContain('MADE-UP-REP')
    // Two garments came back and one repair of them is made: the other garment is still with us.
    await force(`"quantity" = 2, "receivedQuantity" = 2`)
    expect(await readAll()).toMatchObject({ code: 'PARTLY_SENT_BACK', row: expect.stringMatching(/^1 of 2 sent back to you/) })
    // Both repairs made: the first alone left, then the last made one alone, then both.
    const second = await repairOf('MADE-UP-REP-8', '2026-11-19T08:00:00Z')
    expect(await readAll()).toMatchObject({ code: 'PARTLY_SENT_BACK', row: expect.stringMatching(/^1 of 2 sent back to you/), inspected: { repairs: [{ id: first, sentBack: '2026-11-20' }, { id: second, sentBack: null }] } })
    await goes(first, null)
    await goes(second, '2026-11-21')
    expect(await readAll()).toMatchObject({ code: 'PARTLY_SENT_BACK', words: { en: expect.stringContaining('1 of 2 sent back to you, the last one on 21') }, row: expect.stringMatching(/^1 of 2 sent back to you/) })
    await goes(first, '2026-11-20')
    expect(await readAll()).toMatchObject({ code: 'SENT_BACK', row: expect.stringMatching(/^All 2 sent back to you, the last one on 21/) })
    // One cancelled is none.
    await past(`UPDATE "RepairOrder" SET stage = 'CANCELLED', "shippedAt" = NULL, "cancelledAt" = now(), "cancelReason" = 'Made up.' WHERE id IN ('${first}', '${second}')`)
    expect(await readAll()).toMatchObject({ code: 'WE_CARRY_OUT', inspected: { sentBack: null, repairs: [] } })
    await past(`DELETE FROM "RepairOrder" WHERE id IN ('${first}', '${second}')`)
    await force(`"quantity" = 1, "receivedQuantity" = 1`)
    await past(`UPDATE "ReturnAuthorisation" SET status = 'AUTHORISED', "receivedAt" = NULL, "inspectedAt" = NULL WHERE id = '${requested.id}'`)
    await force(`grade = NULL, disposition = NULL, "receivedQuantity" = 0`)
    // REFUSED: authorised twice (409 in words).
    await expect(authoriseReturn(officeCaller(), requested.id, { version: answer.return.version })).rejects.toThrow(/authorised only while it is requested/)
  })

  it('cancels a request before the goods leave; refuses one whose goods are back; the office rejects another in words', async () => {
    const offer = await ok(browsers.buyer, '/portal/returns/returnable')
    const item = offer.items.find((entry: Json) => entry.canReturn >= 1)
    const body = { lines: [{ invoiceLineId: item.invoiceLineId, salesOrderLineId: item.salesOrderLineId, size: item.size, quantity: 1, reasonCode: offer.reasons[0].code, reasonNote: 'Wrong size.' }] }
    const second = (await post(browsers.buyer, '/portal/returns', body)).body.return
    const cancelled = await post(browsers.buyer, `/portal/returns/${second.id}/cancel`, { version: second.version, reason: 'Found the right size after all.' })
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200)
    expect(cancelled.body.return).toMatchObject({ status: 'CANCELLED', state: 'CANCELLED' })
    const rma2 = await ownCase('ReturnAuthorisation', 'SEED-RMA-0002')
    const inspected = (await ok(browsers.buyer, '/portal/returns/grid?tab=ALL')).cases.find((entry: Json) => entry.id === rma2.id)
    const refused = await post(browsers.buyer, `/portal/returns/${inspected.id}/cancel`, { version: 1 })
    expect(refused.status).toBe(409)
    expect(refused.body.error.message).toMatch(/with us already/)
    const third = (await post(browsers.buyer, '/portal/returns', body)).body.return
    await rejectReturn(officeCaller(), third.id, { version: 1, reason: 'Outside the return window agreed.' })
    const rejected = (await ok(browsers.buyer, `/portal/returns/${third.id}`)).return
    expect(rejected).toMatchObject({ state: 'NOT_ACCEPTED', next: { words: { en: 'Not accepted: Outside the return window agreed.' } } })
    expect((await ok(browsers.buyer, '/portal/returns/grid?tab=CLOSED')).cases.map((entry: Json) => entry.id)).toEqual(expect.arrayContaining([second.id, third.id]))
  })
})

describe('complaints from the portal and their status (SAL-424), the 8D shared (CO5:01) and the answer published (CO5:02)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  let complaint: Json

  it('a quality complaint arrives NEW, channel PORTAL; the buyer sees its status, not the investigation', async () => {
    const order = await one<{ id: string }>(`SELECT l.id FROM "SalesOrderLine" l JOIN "SalesOrder" o ON o.id = l."orderId" WHERE o."tenantId" = $1 AND o.number = 'SEED-SO-0002' ORDER BY l.seq LIMIT 1`, [T])
    const sent = await post(browsers.buyer, '/portal/complaints', { description: 'The knee protector pocket tore on the first ride.', salesOrderLineId: order.id, size: '50', customerRef: 'CL-CMP-9' })
    expect(sent.status, JSON.stringify(sent.body)).toBe(201)
    complaint = sent.body.complaint
    expect(complaint).toMatchObject({ status: 'NEW', state: 'RECEIVED', request: { via: 'PORTAL', item: { size: '50' } }, investigation: null })
    // fix-portal-numbers-1 (B-TH-303): the order it is about by the customer's own number, never the office's SEED-SO-0002.
    expect(complaint.request.order).toMatchObject({ id: expect.any(String), yourNumber: { seq: expect.any(Number) } })
    expect(complaint.request.order).not.toHaveProperty('number')
    expect(JSON.stringify(complaint)).not.toContain('SEED-SO-0002')
    expect(await one('SELECT channel::text, status::text, "createdById" FROM "Complaint" WHERE id = $1', [complaint.id])).toEqual({ channel: 'PORTAL', status: 'NEW', createdById: userIds.buyer })
    expect((await events('complaint.received')).some((payload) => payload.complaintId === complaint.id && payload.channel === 'PORTAL')).toBe(true)
    // REFUSED: an item of another customer's order (400 at the field).
    const foreign = await one<{ id: string }>(`SELECT l.id FROM "SalesOrderLine" l WHERE l."tenantId" = $1 AND l."partyId" <> $2 LIMIT 1`, [T, P1])
    if (foreign) expect((await post(browsers.buyer, '/portal/complaints', { description: 'x', salesOrderLineId: foreign.id })).body.error.issues[0].path).toBe('body/salesOrderLineId')
    // REFUSED: the Quality list is not the buyer's (403).
    expect((await browsers.buyer.get('/portal/complaints')).status).toBe(403)
  })

  // owr-s2-fl2 (full list row 11, the Owner's yes 2026-12-02; prototype ship.js:193 — no piece list): a complaint with no piece names its
  // order; only the customer's own, with this company (the same words for another's and an unknown id); a piece of another order refused.
  it('row 11: no piece named — the complaint keeps its order (the customer\'s own); another\'s, an unknown one or a mismatched piece refused', async () => {
    const order = await one<{ id: string }>(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND number = 'SEED-SO-0002'`, [T])
    const sent = await post(browsers.buyer, '/portal/complaints', { description: 'Made-up: the colour is not the one agreed.', salesOrderId: order.id })
    expect(sent.status, JSON.stringify(sent.body)).toBe(201)
    expect(sent.body.complaint.request.order).toMatchObject({ id: order.id })
    expect(await one('SELECT "salesOrderId"::text AS id, channel::text FROM "Complaint" WHERE id = $1', [sent.body.complaint.id])).toEqual({ id: order.id, channel: 'PORTAL' })
    const refusedWith = async (body: Json) => (await post(browsers.buyer, '/portal/complaints', { description: 'Made-up: x', ...body })).body.error.issues[0]
    const pick = { path: 'body/salesOrderId', message: 'Pick one of your orders.' }
    const foreign = await one<{ id: string } | undefined>(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND "partyId" <> $2 LIMIT 1`, [T, P1])
    if (foreign) expect(await refusedWith({ salesOrderId: foreign.id })).toMatchObject(pick)
    expect(await refusedWith({ salesOrderId: '0190f0e2-0000-7000-8000-00000000abcd' })).toMatchObject(pick)
    const line = await one<{ id: string }>(`SELECT l.id FROM "SalesOrderLine" l WHERE l."orderId" = $1 ORDER BY l.seq LIMIT 1`, [order.id])
    const other = await one<{ id: string } | undefined>(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND "partyId" = $2 AND id <> $3 LIMIT 1`, [T, P1, order.id])
    if (other) expect(await refusedWith({ salesOrderLineId: line.id, salesOrderId: other.id })).toMatchObject(pick)
    // owr-s1-p3 (FINISH PORTAL H5; P/rec.js:527 "The factory looks at your complaint"): the order read names its open complaint by kind.
    const read = await browsers.buyer.get(`/portal/sales-orders/${order.id}`)
    expect(read.status, JSON.stringify(read.body)).toBe(200)
    expect(read.body.order.openClaims).toContain('COMPLAINT')
  })

  it("the Quality role follows the seeded complaint's 8D steps; the 8D shared is a copy on the complaint", async () => {
    const list = await ok(browsers.quality, '/portal/complaints')
    expect(list.items.find((item: Json) => item.id === CMP1)).toMatchObject({ stepReached: { en: 'We stop the problem at once' } })
    const before = (await ok(browsers.quality, `/portal/complaints/${CMP1}`)).complaint
    expect(before.investigation.steps.slice(0, 4).map((step: Json) => step.state)).toEqual(['DONE', 'DONE', 'CURRENT', 'TODO'])
    expect(before.investigation.documents).toEqual([])
    // A version of the 8D kept on the CAPA (B-W2b-108's Report tab); the newest is the one shared.
    await makeReport(h.files, officeCaller(), EIGHT_D, { language: 'en' })
    const shared = await shareEightD(h.files, officeCaller(), CMP1, {})
    expect(shared.shared).toMatchObject({ capaNumber: 'SEED-8D-0001', made: true })
    expect(await one('SELECT visibility::text[] AS visibility, "partyId", "sourceFileId" FROM "StoredFile" WHERE id = $1', [shared.shared.fileId])).toEqual({ visibility: ['OFFICE', 'PARTNER', 'LINK'], partyId: P1, sourceFileId: null })
    // The customer's own edition, a paper of their complaint by its own number; the office's report is another file.
    expect(shared.shared.fileId).not.toBe(shared.shared.sourceFileId)
    expect(await one('SELECT kind::text, "recordType", "recordId", version, number FROM "GeneratedDocument" WHERE "fileId" = $1', [shared.shared.fileId])).toEqual({ kind: 'EIGHT_D', recordType: 'Complaint', recordId: CMP1, version: 1, number: (await ownCase('Complaint', 'SEED-CMP-0001')).number })
    expect((await one<{ visibility: string[] }>('SELECT visibility::text[] AS visibility FROM "StoredFile" WHERE id = $1', [shared.shared.sourceFileId])).visibility).toEqual(['OFFICE'])
    expect((await shareEightD(h.files, officeCaller(), CMP1, {})).shared.made).toBe(false)
    const after = (await ok(browsers.quality, `/portal/complaints/${CMP1}`)).complaint
    expect(after.investigation.documents).toEqual([expect.objectContaining({ id: shared.shared.fileId, role: 'EIGHT_D' })])
    expect((await post(browsers.quality, `/portal/returns/files/${shared.shared.fileId}/open`, { mode: 'download' })).status).toBe(200)
    // REFUSED: the buyer sees the complaint's status, not our reports (403 in words).
    expect((await post(browsers.buyer, `/portal/returns/files/${shared.shared.fileId}/open`, { mode: 'download' })).status).toBe(403)
    expect((await events('complaint_document.shared')).some((payload) => payload.fileId === shared.shared.fileId)).toBe(true)
  })

  it('publishes the written answer to the portal: ANSWERED via PORTAL, the letter for the Quality role', async () => {
    // REFUSED: a new complaint is not triaged yet.
    await expect(publishAnswer(h.files, officeCaller(), complaint.id, { version: 1 })).rejects.toThrow(/triage it first/)
    const version = (await one<{ version: number }>('SELECT version FROM "Complaint" WHERE id = $1', [CMP1])).version
    const published = await publishAnswer(h.files, officeCaller(), CMP1, { version })
    expect(published.complaint).toMatchObject({ status: 'ANSWERED' })
    expect(await one('SELECT status::text, "answeredVia"::text AS via, "answerDocumentId" IS NOT NULL AS letter FROM "Complaint" WHERE id = $1', [CMP1])).toEqual({ status: 'ANSWERED', via: 'PORTAL', letter: true })
    expect(await admin('SELECT id FROM "EmailOutbound" WHERE "recordType" = $1 AND "recordId" = $2', ['Complaint', CMP1])).toEqual([])
    const record = (await ok(browsers.quality, `/portal/complaints/${CMP1}`)).complaint
    expect(record).toMatchObject({ state: 'ANSWERED', next: { forYou: true, code: 'READ_ANSWER' }, investigation: { answeredVia: 'PORTAL' } })
    expect(record.investigation.documents.map((doc: Json) => doc.role).sort()).toEqual(['ANSWER_LETTER', 'EIGHT_D'])
    expect((await ok(browsers.buyer, `/portal/complaints/${CMP1}`)).complaint).toMatchObject({ next: { forYou: false, code: 'ANSWERED' }, investigation: null })
    expect((await events('complaint_answer.published')).map((payload) => payload.complaintId)).toContain(CMP1)
  })

  it("counts the customer's cases on Home", async () => {
    const count = (home: Json, name: string) => home.counts.find((entry: Json) => entry.key === name)?.value
    const home = await ok(browsers.quality, '/portal/home')
    expect(count(home, 'returns.open')).toBeGreaterThanOrEqual(3)
    expect(count(home, 'returns.complaints_open')).toBeGreaterThanOrEqual(1)
    expect(count(home, 'returns.waiting_for_you')).toBeGreaterThanOrEqual(1)
    expect(count(await ok(browsers.buyer, '/portal/home'), 'returns.complaints_open')).toBeNull()
  })
})

describe('"Report a problem" by a claim link', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  let token = ''
  let shipmentId = ''

  it('the office makes a claim link for a shipment that left; the holder sees its items without a price', async () => {
    shipmentId = (await one<{ id: string }>(`SELECT id FROM "Shipment" WHERE "tenantId" = $1 AND number = 'SEED-SH-0001'`, [T])).id
    const made = await office.post('/sales/claim-links', { recordType: 'Shipment', recordId: shipmentId, email: 'claims@seed-racing.example', send: false }, { headers: { 'idempotency-key': key() } })
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    expect(made.body.url).toContain('#token=')
    token = tokenOf(made.body.url)
    expect(await one('SELECT purpose::text, "recordType", "partyId", "tokenHash" <> $2 AS hashed FROM "OneOffLink" WHERE id = $1', [made.body.link.id, token])).toEqual({ purpose: 'CLAIM', recordType: 'Shipment', partyId: P1, hashed: true })
    // REFUSED: a shipment still a DRAFT has no claim link.
    const draft = await admin<{ id: string }>(`SELECT id FROM "Shipment" WHERE "tenantId" = $1 AND status = 'DRAFT' LIMIT 1`, [T])
    if (draft[0]) expect((await office.post('/sales/claim-links', { recordType: 'Shipment', recordId: draft[0].id, send: false }, { headers: { 'idempotency-key': key() } })).status).toBe(404)
    const page = await linkCall(token, 'GET', '/link/claim?language=en')
    expect(page.statusCode, page.body).toBe(200)
    const body = page.json() as Json
    expect(body).toMatchObject({ record: { type: 'Shipment', id: shipmentId }, types: ['RETURN', 'COMPLAINT'], cases: [], link: { usesLeft: 5 } })
    expect(body.items.length).toBeGreaterThan(0)
    expect(body.items.every((item: Json) => item.unitPrice === undefined)).toBe(true)
    // follow-up (th9-web-b; plan §0.5): the link names the customer's own order ("Your order N", their PO), never the office series.
    expect(body.items.filter((item: Json) => item.order !== null).every((item: Json) => item.order.number === undefined && 'yourNumber' in item.order && 'yourRef' in item.order)).toBe(true)
    // The page's own label (and the claim mail's subject) names the delivery note and the customer's own order, never the office order number.
    const orderNumber = (await admin<{ number: string }>(`SELECT so.number FROM "Shipment" s JOIN "SalesOrder" so ON so."tenantId" = s."tenantId" AND so.id = s."salesOrderId" WHERE s."tenantId" = $1 AND s.id = $2`, [T, shipmentId]))[0]?.number ?? null
    if (orderNumber) expect(String(body.record.label)).not.toContain(orderNumber)
    // owb-po-f1b (the brand wall): the delivery by its live DDT (144; the cancelled 143 never), never the office's SEED-SH-0001.
    expect(String(body.record.label)).toMatch(/^DDT 144\//)
    expect(String(body.record.label)).not.toMatch(/SH-\d/)
  })

  it('sends a return and a complaint: each a counted use, the draft dropped, the cases on the page; a refused one uses nothing', async () => {
    const page = (await linkCall(token, 'GET', '/link/claim')).json() as Json
    const item = page.items.find((entry: Json) => entry.canReturn >= 1)
    const reason = page.reasons[0]
    const line = { invoiceLineId: item.invoiceLineId, salesOrderLineId: item.salesOrderLineId, size: item.size, reasonCode: reason.code, reasonNote: 'Stitching undone.' }
    // REFUSED before any use: more than may come back.
    const above = await linkCall(token, 'POST', '/link/claim', { type: 'RETURN', lines: [{ ...line, quantity: 999 }] })
    expect(above.statusCode, above.body).toBe(409)
    expect(await one('SELECT uses FROM "OneOffLink" WHERE "tokenHash" IS NOT NULL AND purpose = $1 AND "recordId" = $2 ORDER BY "createdAt" DESC LIMIT 1', ['CLAIM', shipmentId])).toEqual({ uses: 0 })
    // A draft kept with us (B-W2b-163), dropped by the send.
    const draft = await h.app.inject({ method: 'PUT', url: '/link/draft', headers: { 'x-factory-link': token, 'idempotency-key': key() }, payload: { data: { step: 'item', type: 'RETURN' } } })
    expect(draft.statusCode, draft.body).toBe(200)
    const sent = await linkCall(token, 'POST', '/link/claim', { type: 'RETURN', lines: [{ ...line, quantity: 1 }], outcomeWanted: 'CREDIT', typedName: 'Carla Claims' })
    expect(sent.statusCode, sent.body).toBe(201)
    const answer = sent.json() as Json
    expect(answer.sent).toMatchObject({ type: 'RETURN' })
    expect(answer.cases.map((entry: Json) => entry.number)).toEqual([answer.sent.number])
    expect(await one('SELECT count(*)::int AS n FROM "LinkDraft" WHERE "tenantId" = $1', [T])).toEqual({ n: 0 })
    expect(await one('SELECT status::text, "createdById", channel::text, "outcomeWanted"::text AS "outcomeWanted", "customerNote" FROM "ReturnAuthorisation" WHERE id = $1', [answer.sent.id])).toEqual({ status: 'REQUESTED', createdById: null, channel: 'LINK', outcomeWanted: 'CREDIT', customerNote: null })
    expect((await linkCall(token, 'GET', `/link/claim/cases/RETURN/${answer.sent.id}`)).json()).toMatchObject({ return: { request: { via: 'LINK', outcomeWanted: { code: 'CREDIT' }, note: null } } })
    // Two garments of its line are repaired and one left: the link's visitor reads how many, and gets no way to a repair's own page.
    const past = (sql: string) => admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; ${sql}; END $$`)
    const repairs = [newId(), newId()]
    await past(`UPDATE "ReturnLine" SET quantity = 2, "receivedQuantity" = 2, grade = 'DAMAGED', disposition = 'REPAIR' WHERE "returnId" = '${answer.sent.id}'`)
    await past(`UPDATE "ReturnAuthorisation" SET status = 'INSPECTED', "authorisedAt" = now(), "receivedAt" = now(), "inspectedAt" = now() WHERE id = '${answer.sent.id}'`)
    for (const [index, id] of repairs.entries())
      await past(`INSERT INTO "RepairOrder" (id, "tenantId", "companyId", "siteId", "partyId", number, "returnLineId", problem, stage, "receivedAt", "shippedAt", "updatedAt") SELECT '${id}', r."tenantId", r."companyId", r."siteId", r."partyId", 'MADE-UP-LINK-${index}', l.id, 'Made up.', ${index === 0 ? `'SHIPPED', now(), '2026-11-20T10:00:00Z'` : `'RECEIVED', now(), NULL`}, now() FROM "ReturnAuthorisation" r JOIN "ReturnLine" l ON l."returnId" = r.id WHERE r.id = '${answer.sent.id}' LIMIT 1`)
    const behind = (await linkCall(token, 'GET', `/link/claim/cases/RETURN/${answer.sent.id}`)).json() as Json
    expect(behind.return.next).toMatchObject({ code: 'PARTLY_SENT_BACK', words: { en: expect.stringContaining('1 of 2 sent back to you') } })
    expect(behind.return.progress.inspection[0].repairs).toEqual([{ id: null, sentBack: '2026-11-20' }, { id: null, sentBack: null }])
    for (const hidden of [...repairs, 'MADE-UP-LINK']) expect(JSON.stringify(behind)).not.toContain(hidden)
    await past(`DELETE FROM "RepairOrder" WHERE id IN ('${repairs.join("', '")}')`)
    await past(`UPDATE "ReturnLine" SET quantity = 1, "receivedQuantity" = 0, grade = NULL, disposition = NULL WHERE "returnId" = '${answer.sent.id}'`)
    await past(`UPDATE "ReturnAuthorisation" SET status = 'REQUESTED', "authorisedAt" = NULL, "receivedAt" = NULL, "inspectedAt" = NULL WHERE id = '${answer.sent.id}'`)
    const complaintSent = await linkCall(token, 'POST', '/link/claim', { type: 'COMPLAINT', description: 'The zip broke on the second day.', salesOrderLineId: item.salesOrderLineId, size: item.size })
    expect(complaintSent.statusCode, complaintSent.body).toBe(201)
    const afterComplaint = complaintSent.json() as Json
    expect(afterComplaint.cases.map((entry: Json) => entry.type).sort()).toEqual(['COMPLAINT', 'RETURN'])
    expect(await one('SELECT channel::text FROM "Complaint" WHERE id = $1', [afterComplaint.sent.id])).toEqual({ channel: 'LINK' })
    const evidence = await admin<{ action: string }>('SELECT action::text FROM "LinkEvidence" WHERE "linkId" = (SELECT id FROM "OneOffLink" WHERE purpose = $1 AND "recordId" = $2 ORDER BY "createdAt" DESC LIMIT 1)', ['CLAIM', shipmentId])
    expect(evidence.filter((row) => row.action === 'SUBMITTED')).toHaveLength(2)
    expect(afterComplaint.link.usesLeft).toBe(3)
    // The portal sees the cases the link opened, as the customer's.
    const seen = await ok(browsers.buyer, '/portal/returns/grid?tab=ALL')
    expect([...seen.cases, ...seen.complaints].map((entry: Json) => entry.id)).toEqual(expect.arrayContaining([answer.sent.id, afterComplaint.sent.id]))
    // A photo of the return by the link.
    const bytes = photo()
    await sendPhoto(
      async () => {
        const response = await linkCall(token, 'POST', '/link/claim/photos', { caseType: 'RETURN', caseId: answer.sent.id, originalName: 'stitch.jpg', contentType: 'image/jpeg', sizeBytes: bytes.length, sha256: sha(bytes) })
        return { status: response.statusCode, body: response.json() as Json }
      },
      async (id) => {
        const response = await linkCall(token, 'POST', `/link/claim/photos/${id}/complete`)
        return { status: response.statusCode, body: response.json() as Json }
      },
    )
    // REFUSED: a case this link did not open (404), a garbage token (404).
    expect((await linkCall(token, 'GET', `/link/claim/cases/RETURN/${requested.id}`)).statusCode).toBe(404)
    expect((await linkCall('garbage', 'GET', '/link/claim')).statusCode).toBe(404)
  })

  it('the brand wall: the complaint the link opened names its shipment by its id only, never the office series SH-… (owb-po2c)', async () => {
    const complaint = await one<{ id: string }>('SELECT id FROM "Complaint" WHERE "tenantId" = $1 AND "shipmentId" = $2 ORDER BY "receivedAt" DESC LIMIT 1', [T, shipmentId])
    const record = (await ok(browsers.quality, `/portal/complaints/${complaint.id}`)).complaint
    expect(record.request.shipment).toEqual({ id: shipmentId })
    const { number } = await one<{ number: string }>('SELECT number FROM "Shipment" WHERE id = $1', [shipmentId])
    expect(JSON.stringify(record)).not.toContain(number)
  })
})

describe('the investigation’s steps are dated by their Rome day, not their UTC day (B-W2b-F35)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('a step reached at 23:30 UTC on 12 November (00:30 in Rome) shows 13 November to the customer', async () => {
    const { version } = await one<{ version: number }>('SELECT version FROM "Capa" WHERE id = $1', [EIGHT_D])
    // The command's "now" is `Date`, pinned here: its audit row (the day the stage was reached) is written at 23:30 UTC.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-12T23:30:00.000Z'))
    await moveCapa(officeCaller(), EIGHT_D, { version, to: 'D4' })
    vi.useRealTimers()
    const steps = (await ok(browsers.quality, `/portal/complaints/${CMP1}`)).complaint.investigation.steps as Json[]
    expect(steps.slice(2, 4).map((step) => [step.stage, step.state, step.on])).toEqual([
      ['D3', 'DONE', '2026-11-13'],
      ['D4', 'CURRENT', '2026-11-13'],
    ])
  })
})

// ---- follow-up (th9-web-b; plan §0.5 "counts do not leak"): the portal's start dialog names the customer's OWN order ("Your order 7",
// else their PO), never the office series (SO-…), which counts every customer's orders.
describe('the start dialog names the customer’s own order (plan §0.5)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('each item’s order says “Your order N” and the PO they gave, never the office number; another customer is offered none of these orders', async () => {
    const offer = await ok(browsers.buyer, '/portal/returns/returnable')
    const withOrder = (offer.items as Json[]).filter((item) => item.order !== null)
    expect(withOrder.length).toBeGreaterThan(0)
    const ids = [...new Set(withOrder.map((item) => item.order.id as string))]
    const rows = await admin<{ id: string; number: string; customerSeq: number | null; customerRef: string | null; partyId: string }>(
      'SELECT id, number, "customerSeq", "customerRef", "partyId" FROM "SalesOrder" WHERE id = ANY($1::uuid[])',
      [ids],
    )
    expect(rows).toHaveLength(ids.length)
    // The database gives every order of a customer its own number: these all have one.
    expect(rows.every((row) => row.customerSeq !== null)).toBe(true)
    for (const item of withOrder) {
      const row = rows.find((entry) => entry.id === item.order.id)!
      expect(row.partyId).toBe(P1)
      expect(item.order).toEqual({
        id: row.id,
        yourNumber: { seq: row.customerSeq, words: { en: `Your order ${row.customerSeq}`, it: `Il vostro ordine ${row.customerSeq}` } },
        yourRef: row.customerRef,
        lineSeq: expect.any(Number),
      })
    }
    // The office series appears nowhere in the answer.
    const text = JSON.stringify(offer)
    for (const row of rows) expect(text).not.toContain(row.number)
    // Brand wall: another customer's buyer is offered none of these orders.
    const other = await ok(browsers.other, '/portal/returns/returnable')
    expect((other.items as Json[]).filter((item) => item.order !== null && ids.includes(item.order.id))).toEqual([])
    expect(JSON.stringify(other)).not.toContain(rows[0]!.number)
  })
})
// ---- end follow-up

// ── B-SA-004b (Sales page plan P17') ──
/**
 * Every return.* event (and a return label's) names its RMA's own customer (`partyId`, from the RMA row the command read; never a
 * caller's value), so an office person limited to some customers is sent the live changes of their own customers' returns and
 * never another's.
 * The commands above: the office authorises and rejects a request, the customer cancels one in the portal (the RMA row
 * the portal read, of the session's own customer).
 */
describe('live: every return event names its RMA’s customer (B-SA-004b)', () => {
  it("each return.* row the office's authorise and reject and the customer's cancel wrote carries partyId = the RMA row’s own", async () => {
    const rows = await admin<{ type: string; party: string | null; own: string }>(
      `SELECT e.type, e.payload->>'partyId' AS party, r."partyId"::text AS own
         FROM "OutboxEvent" e JOIN "ReturnAuthorisation" r ON r.id = (e.payload->>'returnId')::uuid
        WHERE (e.type LIKE 'return.%' OR e.type = 'return_label.changed')
        ORDER BY e.type, e.id`,
    )
    expect([...new Set(rows.map((row) => row.type))]).toEqual(expect.arrayContaining(['return.status_changed']))
    expect(rows.filter((row) => row.party !== row.own)).toEqual([])
  })
})
// ── end B-SA-004b ──

// ---- owb-po-lms1 (LOOK MATCH, the order page's Shipments tab): the order's returns and complaints, the customer's own words.
describe('owb-po-lms1: the Shipments tab names the order’s claims (the walls)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the buyer reads the complaint it opened on the order — its own words, by YOU, OPEN; never an office series; another customer: 404', async () => {
    const row = await one<{ id: string; salesOrderId: string; number: string }>(`SELECT id, "salesOrderId", number FROM "Complaint" WHERE "tenantId" = $1 AND description = $2`, [T, 'The knee protector pocket tore on the first ride.'])
    const answer = await ok(browsers.buyer, `/portal/sales-orders/${row.salesOrderId}/shipments`)
    expect((answer.claims as Json[]).find((claim) => claim.id === row.id)).toMatchObject({ kind: 'COMPLAINT', words: 'The knee protector pocket tore on the first ride.', by: 'YOU', state: 'OPEN', at: expect.any(String) })
    const text = JSON.stringify(answer.claims)
    expect(text).not.toContain(row.number)
    expect(text).not.toMatch(/\b(RMA|CMP|SH|SO)-\d|SEED-(RMA|CMP|SH|SO)-/)
    // Only this order's: every claim listed is one of its own.
    const own = await admin<{ id: string }>(`SELECT id FROM "Complaint" WHERE "salesOrderId" = $1 UNION SELECT id FROM "ReturnAuthorisation" WHERE "salesOrderId" = $1`, [row.salesOrderId])
    expect((answer.claims as Json[]).every((claim) => own.some((entry) => entry.id === claim.id))).toBe(true)
    expect((await browsers.other.get(`/portal/sales-orders/${row.salesOrderId}/shipments`)).status).toBe(404)
  })
})

// gh-c C15 (glitch hunt 12-07): a live server with mail off (no sending address yet). "Send the link" refused NO_SENDER and the
// office had no link to give at all. Now the link is made all the same, no mail goes, and its address comes back ONCE (a replay
// answers no address); the audit row says `mailed: false`. With mail on nothing changes: mailed, no address.
describe('gh-c C15: a claim link with mail off — made, no mail, the link once', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const mailOff = (off: boolean) => admin(`UPDATE "EmailIdentity" SET status = $2::"EmailIdentityStatus" WHERE "companyId" = $1`, [companyA, off ? 'DISABLED' : 'ACTIVE'])
  afterAll(async () => {
    await mailOff(false)
  })

  it('mail on: mailed, no address; mail off: made, no mail, the address once; a replay answers no address', async () => {
    const shipmentId = (await one<{ id: string }>(`SELECT id FROM "Shipment" WHERE "tenantId" = $1 AND number = 'SEED-SH-0001'`, [T])).id
    const body = { recordType: 'Shipment', recordId: shipmentId, email: 'lia.cliente@example.com', send: true }
    const outbound = async () => (await one<{ n: number }>(`SELECT count(*)::int AS n FROM "EmailOutbound" WHERE "companyId" = $1`, [companyA])).n
    const before = await outbound()
    const mailed = await post(office, '/sales/claim-links', body)
    expect(mailed.status, JSON.stringify(mailed.body)).toBe(201)
    expect(mailed.body.url).toBeNull()
    expect(mailed.body.delivery).not.toBeNull()
    expect(await outbound()).toBe(before + 1)

    await mailOff(true)
    const idempotencyKey = key()
    const made = await office.post('/sales/claim-links', body, { headers: { 'idempotency-key': idempotencyKey } })
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    expect(made.body).toMatchObject({ delivery: null, link: { purpose: 'CLAIM', email: 'lia.cliente@example.com' } })
    expect(made.body.url).toMatch(/\/l#token=/)
    expect(await outbound()).toBe(before + 1)
    expect((await one<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordType" = 'OneOffLink' AND "recordId" = $1 AND after->>'mailed' IS NOT NULL`, [made.body.link.id])).after).toMatchObject({ purpose: 'CLAIM', mailed: false, email: 'lia.cliente@example.com' })
    expect((await events('claim_link.sent')).find((payload) => payload.linkId === made.body.link.id)).toMatchObject({ mailed: false, via: 'OFFICE' })
    // The link given by hand works.
    const page = await linkCall(tokenOf(made.body.url), 'GET', '/link/claim?language=en')
    expect(page.statusCode, page.body).toBe(200)

    const again = await office.post('/sales/claim-links', body, { headers: { 'idempotency-key': idempotencyKey } })
    expect(again.status, JSON.stringify(again.body)).toBe(201)
    expect(again.body).toMatchObject({ url: null, delivery: null, link: { id: made.body.link.id } })
    expect(await outbound()).toBe(before + 1)
    await mailOff(false)
  })
})
