import { createHash } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { ourSeriesIn } from '@nexus/factory-domain/shipping/delivery-name'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seed as seedReturns } from '../../../../../../packages/factory-db/seed/returns'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { textOf } from '../../../adapters/ses/fake'
import { callerFor } from '../../../core/command'
import { systemContext } from '../../../platform/outbox/system'
import { partnerFanOut } from '../../../platform/portal/notifications/fan-out'
import { unsubscribeKeyOf } from '../../../platform/portal/notifications/mail'
import { SOURCES } from '../../insights/sources'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, Browser, startHarness, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'

/**
 * Repairs and alterations in depth on the local stack (B-W2b-342; SAL-384, SAL-385, SAL-387, SAL-391, SAL-393; RR1:01,
 * RR1:02), through the real app, the real portal sign-in by code, real office sign-ins and a real claim link token: the
 * factory-db seeds up to the returns wave (SEED-REP-0001 RECEIVED from SEED-RMA-0002's line, a protective jacket; SH-0001
 * shipped to P1; the serials SEED-SN-0001..0003), P1's portal switched on, its buyer (prices, upload) and viewer, another
 * customer's buyer, an office desk with prices and costs and one without. Every name, number and address is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs modules/sales/repairs-depth`.
 */

let h: Harness
const NS = 'repairs-depth-a'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')
const tenant: TestTenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!
const events = async (type: string) => (await admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = $2 ORDER BY "occurredAt", id`, [T, type])).map((row) => row.payload)

const people = { buyer: 'bruna.buyer@seed-racing.example', viewer: 'vera.viewer@seed-racing.example', other: 'oscar.buyer@brand-alpha.example' }
const browsers = {} as Record<keyof typeof people, Browser>
let desk: Browser
let blind: Browser

let keyCount = 0
const key = () => `w2b342-${process.pid}-${++keyCount}-${Date.now()}`
const send = (browser: Browser, method: 'POST' | 'PATCH' | 'DELETE', url: string, body?: unknown) => browser.send(method as 'POST', url, body ?? (method === 'DELETE' ? undefined : {}), { headers: { 'idempotency-key': key() } })
const post = (browser: Browser, url: string, body: unknown = {}) => send(browser, 'POST', url, body)
const linkCall = (token: string, method: 'GET' | 'POST', url: string, payload?: unknown, idempotencyKey = key()) =>
  h.app.inject({ method, url, headers: { 'x-factory-link': token, 'user-agent': 'SeedPhone/1.0', ...(method === 'POST' ? { 'idempotency-key': idempotencyKey } : {}) }, ...(payload === undefined ? {} : { payload: payload as object }) })
const tokenOf = (url: string): string => decodeURIComponent(url.split('#token=')[1] ?? '')

async function ok(browser: Browser, url: string): Promise<Json> {
  const answer = await browser.get(url)
  expect(answer.status, `${url}: ${JSON.stringify(answer.body)}`).toBe(200)
  return answer.body as Json
}
async function done(answer: { status: number; body: any }, status = 200): Promise<Json> {
  expect(answer.status, JSON.stringify(answer.body)).toBe(status)
  return answer.body as Json
}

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

/** A made-up photo without location data: JFIF, a comment, then the image. */
function photo(): Buffer {
  const segment = (marker: number, data: number[]): number[] => [0xff, marker, ((data.length + 2) >> 8) & 0xff, (data.length + 2) & 0xff, ...data]
  const ascii = (text: string): number[] => Array.from(text, (c) => c.charCodeAt(0))
  return Buffer.from([0xff, 0xd8, ...segment(0xe0, [...ascii('JFIF\0'), 1, 2, 0, 0, 1, 0, 1, 0, 0]), ...segment(0xfe, ascii('made-up tear')), ...segment(0xc0, [8, 0, 2, 0, 2, 1, 1, 0x11, 0]), ...segment(0xda, [1, 1, 0, 0, 63, 0]), 0x11, 0x22, 0xff, 0x00, 0x33, 0xff, 0xd9])
}
const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')
const photoBody = (name: string) => {
  const bytes = photo()
  return { originalName: name, contentType: 'image/jpeg', sizeBytes: bytes.length, sha256: sha(bytes) }
}

async function sendPhoto(announce: () => Promise<{ status: number; body: Json }>, complete: (fileId: string) => Promise<{ status: number; body: Json }>): Promise<string> {
  const announced = await announce()
  expect(announced.status, JSON.stringify(announced.body)).toBe(201)
  const put = await h.app.inject({ method: 'PUT', url: announced.body.upload.url, headers: announced.body.upload.headers, payload: photo() })
  expect(put.statusCode, put.body).toBeLessThan(300)
  const confirmed = await complete(announced.body.file.id)
  expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200)
  expect(confirmed.body.file.status).toBe('AVAILABLE')
  return announced.body.file.id as string
}

const REPAIRS: Permission[] = ['home.view', 'sales.repairs.view', 'sales.repairs.manage', 'sales.repairs.receive', 'sales.returns.view', 'sales.returns.manage', 'quality.complaints.view', 'files.read', 'files.upload', 'files.manage', 'tasks.manage', 'threads.read', 'threads.post']

beforeAll(async () => {
  h = await startHarness('repairs_depth')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedReturns({ db: h.database, namespace: NS })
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
  // The seeded FAKE file store allows a burst of 10 calls: this file stores and serves more in a minute.
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider = 'R2'`, [T])
  const world = await portalWorld(h, tenant)
  freshGuard(h)
  await partnerPerson(people.buyer, P1, ['customer-buyer', 'partner-upload'])
  await partnerPerson(people.viewer, P1, ['customer-viewer'])
  await partnerPerson(people.other, world.partyId, ['customer-buyer'])
  for (const name of Object.keys(people) as (keyof typeof people)[]) browsers[name] = await signedIn(people[name])
  // The office: a repairs desk with prices and costs, and one without prices (both without two-factor).
  await admin(`INSERT INTO "Role" (id, "tenantId", key, name, permissions, grains, "requireMfa") VALUES ($1, $2, 'repairs-desk-342', 'Repairs desk (test)', $3, $4, false)`, [newId(), T, [...REPAIRS].sort(), ['cost', 'price']])
  await admin(`INSERT INTO "Role" (id, "tenantId", key, name, permissions, "requireMfa") VALUES ($1, $2, 'repairs-blind-342', 'Repairs without prices (test)', $3, false)`, [newId(), T, [...REPAIRS].sort()])
  await addUser(h, tenant, { email: 'rita.repairs.342@example.com', role: 'repairs-desk-342' })
  await addUser(h, tenant, { email: 'bruno.blind.342@example.com', role: 'repairs-blind-342' })
  desk = new Browser(h.app)
  expect((await desk.signIn(NS, 'rita.repairs.342@example.com', 'quiet-harbour-lantern-58')).status).toBe(200)
  blind = new Browser(h.app)
  expect((await blind.signIn(NS, 'bruno.blind.342@example.com', 'quiet-harbour-lantern-58')).status).toBe(200)
}, 300_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

let asked: Json
/** The office's number of it; the customer reads their own (`asked.number`). */
let ours = ''

describe('a repair request from the portal with damage photos (SAL-384, SAL-385, RR1:02)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('makes a repair AWAITING_GOODS, channel PORTAL, from an item we delivered and the serial on its label; a viewer may not ask', async () => {
    const offer = await ok(browsers.buyer, '/portal/returns/returnable')
    const item = offer.items.find((entry: Json) => entry.salesOrderLineId)
    expect(item).toBeDefined()
    const body = { kind: 'REPAIR', salesOrderLineId: item.salesOrderLineId, size: item.size, serial: 'SEED-SN-0001', problem: 'The left shoulder seam opened after a slide.', workWanted: 'Re-sew the seam and check the shoulder protector.' }
    // REFUSED: a repair without words, and a viewer who may only read.
    expect((await done(await post(browsers.buyer, '/portal/repairs', { kind: 'REPAIR', salesOrderLineId: item.salesOrderLineId }), 400)).error.issues).toMatchObject([{ path: 'body/problem', message: 'Say what is wrong with the garment.' }])
    expect((await post(browsers.viewer, '/portal/repairs', body)).status).toBe(403)
    const sent = await done(await post(browsers.buyer, '/portal/repairs', body), 201)
    asked = sent.repair
    expect(asked).toMatchObject({ kind: 'REPAIR', stage: 'AWAITING_GOODS', channel: 'PORTAL', workWanted: body.workWanted, next: { code: 'SEND_GARMENT', forYou: true }, estimate: null, actions: { addPhotos: null, answer: 'NOT_ASKED' } })
    expect(asked.sendTo).toMatchObject({ name: expect.any(String) })
    expect(sent.sent).toMatchObject({ type: 'REPAIR', number: asked.number })
    const row = await one('SELECT number, channel::text, "garmentSerial", serial, "workWanted", "createdById" IS NOT NULL AS by, "ownerId", "safetyCheckRequired" FROM "RepairOrder" WHERE id = $1', [asked.id])
    expect(row).toMatchObject({ channel: 'PORTAL', garmentSerial: 'SEED-SN-0001', serial: 'SEED-SN-0001', workWanted: body.workWanted, by: true, ownerId: null })
    // The customer reads their own count: the second repair made for them. The office reads both, and finds it by either.
    ours = row.number
    expect(asked.number).toBe('#2')
    expect(ourSeriesIn(JSON.stringify(sent))).toBeNull()
    expect((await ok(desk, `/sales/repairs/${asked.id}`)).repair).toMatchObject({ number: ours, customerNumber: '#2' })
    expect((await ok(desk, `/sales/repairs?view=all&q=${encodeURIComponent('#2')}`)).repairs.map((entry: Json) => entry.id)).toContain(asked.id)
    expect((await events('repair_request.sent')).find((payload) => payload.repairId === asked.id)).toMatchObject({ via: 'PORTAL', kind: 'REPAIR', partyId: P1, garmentSerial: 'SEED-SN-0001' })
    expect((await events('repair.created')).some((payload) => payload.repairId === asked.id)).toBe(true)
    expect(await one('SELECT after FROM "AuditLog" WHERE "recordType" = $1 AND "recordId" = $2 AND action = $3', ['RepairOrder', asked.id, 'repairsDepth.request'])).toMatchObject({ after: { channel: 'PORTAL', byPartner: true } })
    // The list, and another customer who finds nothing.
    expect((await ok(browsers.buyer, '/portal/repairs')).items.map((entry: Json) => entry.number)).toContain(asked.number)
    expect((await ok(browsers.other, '/portal/repairs')).items).toEqual([])
    expect((await browsers.other.get(`/portal/repairs/${asked.id}`)).status).toBe(404)
  })

  it('refuses a second repair of the same garment while one is open, in words', async () => {
    const again = await post(browsers.buyer, '/portal/repairs', { kind: 'ALTERATION', serial: 'SEED-SN-0001', workWanted: 'Shorten the sleeves by 2 cm.' })
    expect(again.status, JSON.stringify(again.body)).toBe(409)
    expect(again.body.error.message).toBe(`Repair ${asked.number} is open for this garment already: follow it there.`)
  })

  it('takes the damage photos (DAMAGE_PHOTO, shared with the party), shows them to the customer and the office', async () => {
    for (const name of ['seam-1.jpg', 'seam-2.jpg']) {
      await sendPhoto(
        () => post(browsers.buyer, `/portal/repairs/${asked.id}/photos`, photoBody(name)),
        (fileId) => post(browsers.buyer, `/portal/repairs/${asked.id}/photos/${fileId}/complete`),
      )
    }
    const record = (await ok(browsers.buyer, `/portal/repairs/${asked.id}`)).repair
    expect(record.photos.map((entry: Json) => entry.name)).toEqual(['seam-1.jpg', 'seam-2.jpg'])
    expect(await admin('SELECT category::text, visibility::text[] AS visibility, "partyId" FROM "StoredFile" WHERE "recordType" = $1 AND "recordId" = $2 ORDER BY "createdAt"', ['RepairOrder', asked.id])).toEqual([
      { category: 'DAMAGE_PHOTO', visibility: ['OFFICE', 'PARTNER', 'LINK'], partyId: P1 },
      { category: 'DAMAGE_PHOTO', visibility: ['OFFICE', 'PARTNER', 'LINK'], partyId: P1 },
    ])
    expect((await done(await post(browsers.viewer, `/portal/repairs/files/${record.photos[0].id}/open`, { mode: 'preview' }))).download.url).toBeTruthy()
    // REFUSED: the viewer has no upload right.
    expect((await post(browsers.viewer, `/portal/repairs/${asked.id}/photos`, photoBody('x.jpg'))).status).toBe(403)
    // The office's intake: how it came, the work wanted, the garment of ours, the photos from the customer, the safety rule.
    const intake = (await ok(desk, `/sales/repairs/${asked.id}/intake`)).intake
    expect(intake).toMatchObject({ repair: { channel: 'PORTAL', stage: 'AWAITING_GOODS' }, workWanted: 'Re-sew the seam and check the shoulder protector.', garment: { garmentSerial: 'SEED-SN-0001' }, photosNeeded: 2, photosHeld: null })
    expect(intake.garment.ours).toMatchObject({ madeOn: expect.any(String), size: expect.any(String) })
    expect(intake.photos.map((entry: Json) => entry.fromCustomer)).toEqual([true, true])
    expect(intake.cover.words).toEqual(expect.any(String))
    // The office adds its own damage photo (office only).
    await sendPhoto(
      () => post(desk, `/sales/repairs/${asked.id}/photos`, photoBody('desk.jpg')),
      (fileId) => post(desk, `/sales/repairs/${asked.id}/photos/${fileId}/complete`),
    )
    expect((await ok(desk, `/sales/repairs/${asked.id}/intake`)).intake.photos.map((entry: Json) => entry.fromCustomer)).toEqual([true, true, false])
    expect((await ok(browsers.buyer, `/portal/repairs/${asked.id}`)).repair.photos).toHaveLength(2)
  })
})

describe('the estimate from parts and labour, accepted before work starts (SAL-387)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  let view: Json

  it('who sees no prices asks who does: named by the right and the prices, and the task opens the repair', async () => {
    const { people } = await ok(blind, `/purchasing/who-may?act=REPAIR_PRICE&companyId=${companyA}`)
    const names = (people as Json[]).map((person) => person.name as string)
    expect(names.some((name) => name.startsWith('rita'))).toBe(true)
    expect(names.some((name) => name.startsWith('bruno'))).toBe(false)
    const rita = (people as Json[]).find((person) => (person.name as string).startsWith('rita'))!
    const made = await done(await post(blind, '/tasks', { title: `Please write the estimate of ${ours}.`, description: null, assigneeId: rita.id, record: { type: 'RepairOrder', id: asked.id } }), 201)
    expect(made.task).toMatchObject({ assignee: { id: rita.id } })
    // Nobody here sends garments back.
    expect((await ok(blind, `/purchasing/who-may?act=REPAIR_SEND&companyId=${companyA}`)).people.map((person: Json) => person.id)).not.toContain(rita.id)
  })

  it('drafts an estimate with a part and a labour line (prices by grain), sends it and estimates the repair', async () => {
    const repair = (await ok(desk, `/sales/repairs/${asked.id}`)).repair
    await done(await post(desk, `/sales/repairs/${asked.id}/receive`, { version: repair.version, inboundDdtNumber: 'CL-DDT-342' }))
    view = await done(await post(desk, `/sales/repairs/${asked.id}/estimates`, { validUntil: null, customerNote: 'Prices include the return transport.' }), 201)
    const draft = view.estimates[0]
    expect(draft).toMatchObject({ revision: 1, status: 'DRAFT', currency: 'EUR', lines: [], summary: { amount: 0, lines: 0 } })
    // REFUSED: a second draft while one is live; a role without prices writes none.
    expect((await post(desk, `/sales/repairs/${asked.id}/estimates`, {})).status).toBe(409)
    expect((await done(await post(blind, `/sales/repairs/${asked.id}/estimates`, {}), 403)).error.message).toBe('An estimate is prices: your role does not see selling prices, so it cannot write one.')
    view = await done(await post(desk, `/sales/repairs/estimates/${draft.id}/lines`, { version: draft.version, kind: 'PART', description: 'Shoulder protector, level 2', quantity: '1', unitPrice: '18.50', unitCost: '9.00' }), 201)
    view = await done(await post(desk, `/sales/repairs/estimates/${draft.id}/lines`, { version: view.estimates[0].version, kind: 'LABOUR', description: 'Re-sew the left shoulder seam', quantity: '1', minutes: 40, unitPrice: '35.00', unitCost: '12.00' }), 201)
    expect(view.estimates[0].summary).toEqual({ amount: 5350, partsAmount: 1850, labourAmount: 3500, costAmount: 2100, labourMinutes: 40, lines: 2 })
    expect(view.estimates[0].lines.map((line: Json) => [line.seq, line.kind, line.amount, line.costAmount])).toEqual([[10, 'PART', 1850, 900], [20, 'LABOUR', 3500, 1200]])
    // The blind desk reads the estimate without a price or a cost.
    const blindView = await ok(blind, `/sales/repairs/${asked.id}/estimates`)
    expect(blindView.estimates[0].lines[0].unitPrice).toBeUndefined()
    expect(blindView.estimates[0].summary.amount).toBeUndefined()
    expect(blindView.estimates[0].lines[0].costAmount).toBeUndefined()
    // A line changed and one removed while a draft.
    const labour = view.estimates[0].lines[1]
    view = await done(await send(desk, 'PATCH', `/sales/repairs/estimates/${draft.id}/lines/${labour.id}`, { version: view.estimates[0].version, minutes: 45 }))
    expect(view.estimates[0].summary.labourMinutes).toBe(45)
    view = await done(await post(desk, `/sales/repairs/estimates/${draft.id}/lines`, { version: view.estimates[0].version, kind: 'PART', description: 'A line removed again', quantity: '1', unitPrice: '1' }), 201)
    const extra = view.estimates[0].lines[2]
    view = await done(await send(desk, 'DELETE', `/sales/repairs/estimates/${draft.id}/lines/${extra.id}?version=${view.estimates[0].version}`))
    expect(view.estimates[0].lines).toHaveLength(2)
    view = await done(await post(desk, `/sales/repairs/estimates/${draft.id}/send`, { version: view.estimates[0].version }))
    expect(view.estimates[0]).toMatchObject({ status: 'SENT', sentAt: expect.any(String) })
    expect(view.repair.stage).toBe('ESTIMATED')
    expect(view.workHeld.approve).toBe(`Estimate 1 of repair ${ours} waits for the customer's answer: record it (Estimate › Record the answer) before the repair is approved.`)
    expect((await events('repair_estimate.sent')).find((payload) => payload.repairId === asked.id)).toMatchObject({ revision: 1, partyId: P1 })
  })

  it('freezes what the customer saw; W2a\'s stage route waits for the answer (409 in words)', async () => {
    const sent = view.estimates[0]
    const late = await post(desk, `/sales/repairs/estimates/${sent.id}/lines`, { version: sent.version, kind: 'PART', description: 'Too late', quantity: '1', unitPrice: '1' })
    expect(late.status).toBe(409)
    expect(late.body.error.message).toBe(`Estimate 1 of repair ${ours} is sent: it changes no more (make a new version to change it).`)
    const repair = (await ok(desk, `/sales/repairs/${asked.id}`)).repair
    const approve = await post(desk, `/sales/repairs/${asked.id}/stage`, { version: repair.version, to: 'APPROVED', note: 'Approved by phone.' })
    expect(approve.status).toBe(409)
    expect(approve.body.error.message).toBe(view.workHeld.approve)
  })

  it('the customer reads the estimate in the portal (prices only with the grain) and accepts it: the repair is approved', async () => {
    const record = (await ok(browsers.buyer, `/portal/repairs/${asked.id}`)).repair
    expect(record).toMatchObject({ stage: 'ESTIMATED', next: { code: 'ANSWER_ESTIMATE', forYou: true }, estimate: { revision: 1, status: 'SENT', amount: 5350, customerNote: 'Prices include the return transport.' }, actions: { answer: null } })
    expect(record.estimate.lines.map((line: Json) => Object.keys(line).sort())).toEqual([
      ['amount', 'description', 'kind', 'minutes', 'quantity', 'seq', 'unitPrice'],
      ['amount', 'description', 'kind', 'minutes', 'quantity', 'seq', 'unitPrice'],
    ])
    const viewer = (await ok(browsers.viewer, `/portal/repairs/${asked.id}`)).repair
    expect(viewer.estimate.amount).toBeUndefined()
    expect(viewer.actions.answer).toBe('NO_REQUEST')
    expect((await post(browsers.viewer, `/portal/repairs/${asked.id}/estimate/answer`, { estimateId: record.estimate.id, version: record.estimate.version, answer: 'ACCEPTED' })).status).toBe(403)
    const accepted = await done(await post(browsers.buyer, `/portal/repairs/${asked.id}/estimate/answer`, { estimateId: record.estimate.id, version: record.estimate.version, answer: 'ACCEPTED' }))
    expect(accepted.repair).toMatchObject({ stage: 'APPROVED', next: { code: 'WE_REPAIR' }, estimate: { status: 'ACCEPTED', answeredVia: 'PORTAL' } })
    expect(await one('SELECT "answeredVia"::text AS via, "answeredByName" AS name, "recordedById" FROM "RepairEstimate" WHERE id = $1', [record.estimate.id])).toEqual({ via: 'PORTAL', name: 'bruna.buyer', recordedById: null })
    expect((await events('repair_estimate.answered')).find((payload) => payload.estimateId === record.estimate.id)).toMatchObject({ answer: 'ACCEPTED', via: 'PORTAL' })
    const stages = (await ok(desk, `/sales/repairs/${asked.id}`)).repair.stages.map((entry: Json) => entry.to)
    expect(stages.slice(-3)).toEqual(['RECEIVED', 'ESTIMATED', 'APPROVED'])
    // REFUSED: answered twice; a new estimate once approved.
    expect((await post(browsers.buyer, `/portal/repairs/${asked.id}/estimate/answer`, { estimateId: record.estimate.id, version: record.estimate.version + 1, answer: 'DECLINED', declineReason: 'x' })).status).toBe(409)
    expect((await done(await post(desk, `/sales/repairs/${asked.id}/estimates`, {}), 409)).error.message).toBe(`Repair ${ours} is approved by the customer: the estimate is made before the work starts.`)
  })

  it('a declined estimate refuses approval; a new revision replaces a sent one; the office records the yes by phone', async () => {
    const seeded = await one<{ id: string }>(`SELECT id FROM "RepairOrder" WHERE "tenantId" = $1 AND number = 'SEED-REP-0001'`, [T])
    let estimates = await done(await post(desk, `/sales/repairs/${seeded.id}/estimates`, {}), 201)
    let draft = estimates.estimates[0]
    estimates = await done(await post(desk, `/sales/repairs/estimates/${draft.id}/lines`, { version: draft.version, kind: 'LABOUR', description: 'Re-sew the seam', quantity: '1', minutes: 30, unitPrice: '30' }), 201)
    estimates = await done(await post(desk, `/sales/repairs/estimates/${draft.id}/send`, { version: estimates.estimates[0].version }))
    // The office replaces the sent estimate with a cheaper one: the sent one is withdrawn, its lines copied.
    estimates = await done(await post(desk, `/sales/repairs/${seeded.id}/estimates`, { replaces: draft.id }), 201)
    expect(estimates.estimates.map((row: Json) => [row.revision, row.status])).toEqual([[2, 'DRAFT'], [1, 'WITHDRAWN']])
    draft = estimates.estimates[0]
    expect(draft.lines).toHaveLength(1)
    estimates = await done(await send(desk, 'PATCH', `/sales/repairs/estimates/${draft.id}/lines/${draft.lines[0].id}`, { version: draft.version, unitPrice: '25' }))
    estimates = await done(await post(desk, `/sales/repairs/estimates/${draft.id}/send`, { version: estimates.estimates[0].version }))
    // REFUSED: a decline without the customer's words; then the decline, and the approval it refuses.
    const sent = estimates.estimates[0]
    expect((await post(desk, `/sales/repairs/estimates/${sent.id}/answer`, { version: sent.version, answer: 'DECLINED', how: 'By phone' })).status).toBe(400)
    estimates = await done(await post(desk, `/sales/repairs/estimates/${sent.id}/answer`, { version: sent.version, answer: 'DECLINED', how: 'By phone with the rider', declineReason: 'Too expensive for an old jacket.' }))
    expect(estimates.estimates[0]).toMatchObject({ status: 'DECLINED', answeredVia: 'OFFICE', declineReason: 'Too expensive for an old jacket.' })
    expect(estimates.workHeld.approve).toBe('The customer declined estimate 2 of repair SEED-REP-0001: make a new estimate, or send the garment back unrepaired.')
    const repair = (await ok(desk, `/sales/repairs/${seeded.id}`)).repair
    expect((await post(desk, `/sales/repairs/${seeded.id}/stage`, { version: repair.version, to: 'APPROVED', note: 'Approved by phone.' })).status).toBe(409)
    // A third revision, the lines copied, sent and accepted by phone: the repair is approved in the same command.
    estimates = await done(await post(desk, `/sales/repairs/${seeded.id}/estimates`, { copyLines: true }), 201)
    draft = estimates.estimates[0]
    estimates = await done(await post(desk, `/sales/repairs/estimates/${draft.id}/send`, { version: draft.version }))
    estimates = await done(await post(desk, `/sales/repairs/estimates/${draft.id}/answer`, { version: estimates.estimates[0].version, answer: 'ACCEPTED', how: 'By phone, 12 November', answeredByName: 'The rider' }))
    expect(estimates.repair.stage).toBe('APPROVED')
    expect(estimates.estimates[0]).toMatchObject({ revision: 3, status: 'ACCEPTED', answeredVia: 'OFFICE', recordedById: expect.any(String) })
    const after = (await ok(desk, `/sales/repairs/${seeded.id}`)).repair
    expect(after.stages.at(-1)).toMatchObject({ to: 'APPROVED', note: 'Estimate 3 accepted by the customer (recorded by the office: By phone, 12 November).' })
    expect((await events('repair_estimate.withdrawn')).some((payload) => payload.estimateId === sent.id || payload.revision === 1)).toBe(true)
  })
})

describe('the words of a repair on its customer\'s page are their own', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const read = async (id: string) => ok(browsers.buyer, `/portal/repairs/${id}`)
  it('made from a return: what the customer wrote there, whatever stands on the repair; our people\'s words stay in the office', async () => {
    const row = await one<{ id: string; lineId: string }>(`SELECT id, "returnLineId" AS "lineId" FROM "RepairOrder" WHERE "tenantId" = $1 AND "returnLineId" IS NOT NULL ORDER BY number LIMIT 1`, [T])
    const theirs = (await one<{ note: string }>(`SELECT "reasonNote" AS note FROM "ReturnLine" WHERE id = $1`, [row.lineId])).note
    expect(theirs).toBeTruthy()
    // A repair of before: the finding of the inspection was taken as its text.
    await admin(`UPDATE "RepairOrder" SET problem = 'MADE-UP finding: worn out, not our seam.', "workWanted" = 'MADE-UP: patch it from the inside.' WHERE id = $1`, [row.id])
    const page = await read(row.id)
    expect(page.repair).toMatchObject({ problem: theirs, workWanted: null })
    expect(JSON.stringify(page)).not.toContain('MADE-UP')
    expect((await ok(desk, `/sales/repairs/${row.id}`)).repair.problem).toBe('MADE-UP finding: worn out, not our seam.')
  })
  it('asked in the portal: as they sent it, also after the office wrote it anew', async () => {
    const before = (await read(asked.id)).repair
    expect([before.problem, before.workWanted]).toEqual(['The left shoulder seam opened after a slide.', expect.stringMatching(/^Re-sew the seam/)])
    const seen = (await ok(desk, `/sales/repairs/${asked.id}`)).repair
    const changed = await done(await send(desk, 'PATCH', `/sales/repairs/${asked.id}`, { version: seen.version, problem: 'MADE-UP office words.', workWanted: 'MADE-UP office work.' }))
    expect(changed.repair).toMatchObject({ problem: 'MADE-UP office words.', customerReads: { asSent: true } })
    const after = await read(asked.id)
    expect(after.repair).toMatchObject({ problem: before.problem, workWanted: before.workWanted })
    expect(JSON.stringify(after)).not.toContain('MADE-UP')
  })
  it('made or written in the office since its fields say who reads them: that text; one that was filled from elsewhere is never shown', async () => {
    const made = (await done(await post(desk, '/sales/repairs', { companyId: companyA, partyId: P1, kind: 'REPAIR', styleId: null, size: '50', problem: 'The lining is loose, you told us on the phone.', customerReads: ['problem'] }), 201)).repair
    expect((await read(made.id)).repair).toMatchObject({ problem: 'The lining is loose, you told us on the phone.', workWanted: null })
    const now = await done(await send(desk, 'PATCH', `/sales/repairs/${made.id}`, { version: made.version, workWanted: 'Sew the lining again.', customerReads: ['workWanted'] }))
    expect((await read(made.id)).repair).toMatchObject({ problem: 'The lining is loose, you told us on the phone.', workWanted: 'Sew the lining again.' })
    // A row of before, filled by the app: its history names nobody who wrote for the customer.
    await admin(`UPDATE "RepairOrder" SET problem = 'MADE-UP: chest +2.0 cm, a remark of the fitter.' WHERE id = $1`, [now.repair.id])
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "AuditLog" SET after = after - 'customerReads' WHERE "recordType" = 'RepairOrder' AND "recordId" = '${now.repair.id}'; END $$`)
    const old = await read(made.id)
    expect(old.repair).toMatchObject({ problem: null, workWanted: null })
    expect(JSON.stringify(old)).not.toContain('MADE-UP')
    // The office is told who reads what. One letter put right does not hand the text to the customer; the window's own word does, also for the same words.
    const office = (await ok(desk, `/sales/repairs/${made.id}`)).repair
    expect(office).toMatchObject({ problem: 'MADE-UP: chest +2.0 cm, a remark of the fitter.', customerReads: { problem: null, asSent: false }, fitting: null })
    const letter = (await done(await send(desk, 'PATCH', `/sales/repairs/${made.id}`, { version: office.version, problem: 'MADE-UP: chest +2.0 cm, a remark of the fitter!' }))).repair
    expect(letter.customerReads).toMatchObject({ problem: null })
    expect(JSON.stringify(await read(made.id))).not.toContain('MADE-UP')
    const given = (await done(await send(desk, 'PATCH', `/sales/repairs/${made.id}`, { version: letter.version, problem: letter.problem, customerReads: ['problem'] }))).repair
    expect(given.customerReads).toMatchObject({ problem: letter.problem })
    expect((await read(made.id)).repair.problem).toBe(letter.problem)
  })
})

describe('an alteration that keeps its safety check (SAL-393)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it("an office alteration of a protective garment keeps the check and names the rule; the work wanted is its own column", async () => {
    const made = await done(await post(desk, '/sales/repairs', { companyId: companyA, partyId: P1, kind: 'ALTERATION', serial: 'SEED-SN-0002', problem: 'Sleeves too long for the rider.', workWanted: 'Shorten both sleeves by 2 cm.' }), 201)
    expect(made.repair).toMatchObject({ kind: 'ALTERATION', stage: 'AWAITING_GOODS', safety: { required: true } })
    const intake = (await ok(desk, `/sales/repairs/${made.repair.id}/intake`)).intake
    expect(intake).toMatchObject({ repair: { channel: 'OFFICE', kind: 'ALTERATION' }, workWanted: 'Shorten both sleeves by 2 cm.', garment: { garmentSerial: 'SEED-SN-0002' }, photosNeeded: 0, cover: { required: true } })
    expect(intake.cover.words).toMatch(/^An alteration of a protective garment keeps its safety check/)
    const changed = await done(await send(desk, 'PATCH', `/sales/repairs/${made.repair.id}`, { version: made.repair.version, workWanted: 'Shorten both sleeves by 3 cm.' }))
    expect(changed.repair.version).toBe(made.repair.version + 1)
    expect((await ok(desk, `/sales/repairs/${made.repair.id}/intake`)).intake.workWanted).toBe('Shorten both sleeves by 3 cm.')
  })
})

describe('a repair by the claim link, with its photos (RR1:01)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  let token = ''
  let repairId = ''

  it('offers the repair on the claim link; a request that cannot go uses nothing; one that can is a repair channel LINK', async () => {
    const shipmentId = (await one<{ id: string }>(`SELECT id FROM "Shipment" WHERE "tenantId" = $1 AND number = 'SEED-SH-0001'`, [T])).id
    const made = await done(await post(desk, '/sales/claim-links', { recordType: 'Shipment', recordId: shipmentId, email: 'claims@seed-racing.example', send: false }), 201)
    token = tokenOf(made.url)
    const page = (await linkCall(token, 'GET', '/link/claim/repair')).json() as Json
    expect(page).toMatchObject({ offered: true, kinds: ['REPAIR', 'ALTERATION'], repairs: [], photos: { max: 10, damage: 2 } })
    const claim = (await linkCall(token, 'GET', '/link/claim?language=en')).json() as Json
    const item = claim.items.find((entry: Json) => entry.salesOrderLineId)
    const before = await one<{ uses: number }>('SELECT uses FROM "OneOffLink" WHERE id = $1', [made.link.id])
    // REFUSED: an alteration without the work wanted (400), and nothing used.
    const refused = await linkCall(token, 'POST', '/link/claim/repair', { kind: 'ALTERATION', salesOrderLineId: item.salesOrderLineId })
    expect(refused.statusCode, refused.body).toBe(400)
    expect((await one<{ uses: number }>('SELECT uses FROM "OneOffLink" WHERE id = $1', [made.link.id])).uses).toBe(before.uses)
    const sent = await linkCall(token, 'POST', '/link/claim/repair', { kind: 'ALTERATION', salesOrderLineId: item.salesOrderLineId, size: item.size, workWanted: 'Add 2 cm to the sleeves.', typedName: 'Carla Claims' })
    expect(sent.statusCode, sent.body).toBe(201)
    const answer = sent.json() as Json
    repairId = answer.sent.id
    expect(answer.repairs.map((row: Json) => [row.id, row.kind, row.channel, row.next.code])).toEqual([[repairId, 'ALTERATION', 'LINK', 'SEND_GARMENT']])
    expect(answer.link.usesLeft).toBeGreaterThanOrEqual(0)
    expect((await one<{ uses: number }>('SELECT uses FROM "OneOffLink" WHERE id = $1', [made.link.id])).uses).toBe(before.uses + 1)
    expect(await one('SELECT channel::text, "createdById", "workWanted", problem FROM "RepairOrder" WHERE id = $1', [repairId])).toEqual({ channel: 'LINK', createdById: null, workWanted: 'Add 2 cm to the sleeves.', problem: 'Add 2 cm to the sleeves.' })
    expect((await events('repair_request.sent')).find((payload) => payload.repairId === repairId)).toMatchObject({ via: 'LINK', kind: 'ALTERATION' })
  })

  it('takes a photo of the repair it opened; its record by link has no price; another repair is not found by this link', async () => {
    await sendPhoto(
      () => linkCall(token, 'POST', '/link/claim/repair/photos', { repairId, ...photoBody('fit.jpg') }).then((answer) => ({ status: answer.statusCode, body: answer.json() as Json })),
      (fileId) => linkCall(token, 'POST', `/link/claim/repair/photos/${fileId}/complete`).then((answer) => ({ status: answer.statusCode, body: answer.json() as Json })),
    )
    const record = (await linkCall(token, 'GET', `/link/claim/repair/${repairId}`)).json() as Json
    expect(record.repair).toMatchObject({ kind: 'ALTERATION', photos: [{ name: 'fit.jpg' }], estimate: null })
    expect((await linkCall(token, 'GET', `/link/claim/repair/${asked.id}`)).statusCode).toBe(404)
    // The link too shows what they sent, whatever the office wrote since.
    const seen = (await ok(desk, `/sales/repairs/${repairId}`)).repair
    await done(await send(desk, 'PATCH', `/sales/repairs/${repairId}`, { version: seen.version, problem: 'MADE-UP office words.', workWanted: 'MADE-UP office work.' }))
    const again = (await linkCall(token, 'GET', `/link/claim/repair/${repairId}`)).json() as Json
    expect(again.repair.workWanted).toBe('Add 2 cm to the sleeves.')
    expect(JSON.stringify(again)).not.toContain('MADE-UP')
    // The portal reads the same repair (one customer, two doors).
    expect((await ok(browsers.buyer, '/portal/repairs')).items.map((row: Json) => row.id)).toEqual(expect.arrayContaining([repairId, asked.id]))
  })
})

// ── PR-1d (next round 2026-12-18, the brand wall): the portal names no other customer's private-label style ─────────────────────
// Written for the end check (not run in the PR).
describe("PR-1d: a repair the office made for another customer of a garment of P1's style", { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it("its customer's portal reads the repair without P1's style or colour; P1's portal reads its own style as before", async () => {
    const otherParty = (await one<{ partyId: string }>(`SELECT "partyId"::text AS "partyId" FROM "User" WHERE "tenantId" = $1 AND email = $2`, [T, people.other])).partyId
    const style = await one<{ id: string }>(`SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = 'SEED-JKT-02'`, [T])
    const made = await done(await post(desk, '/sales/repairs', { companyId: companyA, partyId: otherParty, kind: 'REPAIR', styleId: style.id, size: '50', problem: 'MADE-UP-PR1D: the zip came off.', customerReads: ['problem'] }), 201)
    expect(made.repair.garment.style.code).toBe('SEED-JKT-02')
    const read = await ok(browsers.other, `/portal/repairs/${made.repair.id}`)
    expect(JSON.stringify(read)).not.toContain('SEED-JKT-02')
    // Typed in the office, in a field that says that the customer reads it.
    expect(read.repair.problem).toContain('MADE-UP-PR1D')
    const listed = ((await ok(browsers.other, '/portal/repairs')).items as Json[]).find((entry) => entry.id === made.repair.id)!
    expect(listed.garment).toMatchObject({ style: null, colourway: null, size: '50' })
    const own = ((await ok(browsers.buyer, '/portal/repairs')).items as Json[]).filter((entry) => entry.garment.style !== null)
    expect(own.every((entry) => entry.garment.style.code.startsWith('SEED-JKT'))).toBe(true)
  })
})
// ── end PR-1d ──

describe('a repaired garment: its safety check stands on Today, and its customer hears that it goes back', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const system = () => callerFor(h.database, systemContext(T, `sent-back-${newId()}`))
  const grants = (parties: 'all' | string[], permissions: Permission[]) => [{ permissions, companies: 'all' as const, sites: 'all' as const, parties }]
  const CHECKS: Permission[] = ['sales.repairs.view', 'sales.repairs.check']
  const waiting = async (parties: 'all' | string[] = 'all') => {
    const actor = { audience: 'office' as const, tenantId: T, grants: grants(parties, CHECKS) }
    const answer = await SOURCES.REPAIR_TO_CHECK!({ caller: callerFor(h.database, { ...actor, actorId: newId(), requestId: newId() }), viewer: { actor, now: h.clock.now() } as never })
    return answer.candidates.filter((row) => row.record.id === asked.id)
  }
  /** The row as the office's commands would leave it (their own rules are tested beside them). */
  const put = (set: string) => admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "RepairOrder" SET ${set} WHERE id = '${asked.id}'; END $$`)
  const peopleById = async () => new Map((await admin<{ id: string; email: string }>('SELECT id, email FROM "User" WHERE "tenantId" = $1', [T])).map((row) => [row.id, row.email]))
  const news = async () => { const who = await peopleById(); return (await admin<{ userId: string; recordLabel: string; params: Json; messageKey: string }>(`SELECT "userId", "recordLabel", params, "messageKey" FROM "Notification" WHERE "recordId" = $1 AND "messageKey" = 'portal.repair.sent_back'`, [asked.id])).map((row) => ({ ...row, email: who.get(row.userId) })) }
  const mails = (email: string) => h.ses.mails.filter((mail) => mail.to[0] === email).map((mail) => textOf(mail.raw)).filter((text) => text.includes('on its way back to you') || text.includes('in viaggio verso di voi'))
  let ddtId = ''
  const sent = async (to = 'SHIPPED') => {
    const event = { eventId: newId(), type: 'repair.stage_changed', occurredAt: h.clock.now().toISOString(), tenantId: T, companyId: companyA, siteId: null, payload: { repairId: asked.id, number: ours, from: 'REPAIRED', to, workOrderId: null, ddtId, partyId: P1 } } as never
    await partnerFanOut(system(), event, { clock: h.clock, unsubscribeKey: unsubscribeKeyOf(h.auth.secrets) })
  }

  it('stands on Today of who may sign it from the repair to the signature, and again after another repair; never for another customer’s people', async () => {
    await put(`stage = 'REPAIRED', "repairedAt" = now(), "safetyCheckRequired" = true, "safetyCheckResult" = NULL, "safetyCheckedAt" = NULL`)
    const [row] = await waiting()
    expect(row).toMatchObject({ kind: 'REPAIR_TO_CHECK', state: 'WAITS', record: { type: 'RepairOrder', id: asked.id, label: ours }, scope: { partyId: P1 } })
    expect(await waiting([P1])).toHaveLength(1)
    expect(await waiting([newId()])).toEqual([])
    await put(`"safetyCheckResult" = 'PASS', "safetyCheckedAt" = now() + interval '1 minute'`)
    expect(await waiting()).toEqual([])
    await put(`"repairedAt" = now() + interval '1 hour'`)
    expect((await waiting()).map((entry) => entry.state)).toEqual(['AGAIN'])
    // A check that failed is no check to sign: the repair goes back into work.
    await put(`"safetyCheckResult" = 'FAIL', "safetyCheckedAt" = now() + interval '2 hours'`)
    expect(await waiting()).toEqual([])
  })

  it('tells the people of its customer once it left: what was done and who brings it, by bell and mail, never a number or a note of ours', async () => {
    const [ddt] = await admin<{ id: string }>('SELECT id FROM "Ddt" WHERE "tenantId" = $1 LIMIT 1', [T])
    ddtId = ddt!.id
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "Ddt" SET "transportBy" = 'CARRIER', carrier = '{"name":"Made-up Courier"}' WHERE id = '${ddtId}'; END $$`)
    // One of them reads Italian, and the product has an Italian name of its own.
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "User" SET locale = 'it' WHERE email = '${people.viewer}'; UPDATE "Style" SET "nameI18n" = '{"it":"Giacca inventata","en":"Made-up jacket"}' WHERE id = (SELECT "styleId" FROM "RepairOrder" WHERE id = '${asked.id}'); DELETE FROM "StyleText" WHERE "styleId" = (SELECT "styleId" FROM "RepairOrder" WHERE id = '${asked.id}'); END $$`)
    // The office's window counted who will hear it.
    expect((await ok(desk, `/sales/repairs/${asked.id}`)).repair.hearsOfIt).toEqual({ people: 2, inPortal: 2 })
    // An event whose repair came back into work before the notice was made tells nothing; so does another stage.
    await sent()
    await sent('REPAIRED')
    expect(await news()).toEqual([])

    await put(`stage = 'SHIPPED', "shippedAt" = now(), "safetyCheckResult" = 'PASS', "safetyCheckedAt" = "repairedAt", "internalNote" = 'MADE-UP: worn by a big rider'`)
    await sent()
    const told = await news()
    expect(told.map((row) => row.email).sort()).toEqual([people.buyer, people.viewer].sort())
    for (const row of told) {
      expect(row.params).toEqual({ done: 'REPAIRED', fetched: false, carrier: 'Made-up Courier' })
      expect(JSON.stringify(row)).not.toMatch(/REP-|MADE-UP/)
    }
    expect((await ok(desk, `/sales/repairs/${asked.id}`)).repair.hearsOfIt).toBeNull()
    // Each by the product's name in their own language: the notice, the mail, and their page of the repair.
    const labelOf = (email: string) => told.find((row) => row.email === email)!.recordLabel
    expect([labelOf(people.buyer), labelOf(people.viewer)]).toEqual([expect.stringContaining('Made-up jacket'), expect.stringContaining('Giacca inventata')])
    expect(mails(people.viewer)[0]).toContain('Giacca inventata')
    expect((await ok(browsers.buyer, `/portal/repairs/${asked.id}`)).repair.garment.style.name).toBe('Made-up jacket')
    // At once, one mail each, with one address: their page of the repair.
    for (const email of [people.buyer, people.viewer]) {
      const [text, ...more] = mails(email)
      expect(more).toEqual([])
      expect(text).toContain('Made-up Courier')
      expect(text).toContain(`/open/RepairOrder/${asked.id}`)
      expect(text).not.toMatch(/REP-\d|MADE-UP/)
    }
    expect(mails(people.other)).toEqual([])
    // Their bell says it in words.
    const bell = (await ok(browsers.buyer, '/portal/notifications')).items as Json[]
    expect(JSON.stringify(bell)).toContain('on its way back to you with Made-up Courier')
  })

  it('taken back after they were told: the same people hear once that it has not left yet; its next leaving is news again', async () => {
    const back = async () => {
      const event = { eventId: newId(), type: 'repair.stage_changed', occurredAt: h.clock.now().toISOString(), tenantId: T, companyId: companyA, siteId: null, payload: { repairId: asked.id, number: ours, from: 'SHIPPED', to: 'REPAIRED', workOrderId: null, ddtId, partyId: P1 } } as never
      await partnerFanOut(system(), event, { clock: h.clock, unsubscribeKey: unsubscribeKeyOf(h.auth.secrets) })
    }
    const notSent = async () => (await admin<{ userId: string }>(`SELECT "userId" FROM "Notification" WHERE "recordId" = $1 AND "messageKey" = 'portal.repair.not_sent'`, [asked.id])).length
    // Gone again already when the news is made: nobody hears "not yet".
    await back()
    expect(await notSent()).toBe(0)
    await put(`stage = 'REPAIRED', "shippedAt" = NULL`)
    await back()
    await back()
    expect(await notSent()).toBe(2)
    const bell = JSON.stringify((await ok(browsers.buyer, '/portal/notifications')).items)
    expect(bell).toContain('it has not left us yet. We tell you when it does.')
    // An older sending is not told in the place of the one that stands.
    const before = (await news()).length
    await put(`stage = 'SHIPPED', "shippedAt" = now() + interval '1 hour'`)
    await sent()
    expect((await news()).length).toBe(before)
    await put(`"shippedAt" = now() - interval '1 minute'`)
    await sent()
    expect((await news()).length).toBe(before + 2)
  })

  it('without the portal, or without the right to read returns there, nobody hears it, and the office’s window knows which', async () => {
    await put(`stage = 'REPAIRED', "shippedAt" = NULL`)
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "PortalSettings" SET "portalOn" = false WHERE "partyId" = '${P1}'; END $$`)
    expect((await ok(desk, `/sales/repairs/${asked.id}`)).repair.hearsOfIt).toEqual({ people: 0, inPortal: 0 })
    // The portal on, and nobody of them may read returns there: the window says that, not that nobody uses it.
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "PortalSettings" SET "portalOn" = true WHERE "partyId" = '${P1}'; UPDATE "Role" SET permissions = array_remove(permissions, 'portal.returns.view') WHERE "tenantId" = '${T}' AND key IN ('customer-buyer', 'customer-viewer'); END $$`)
    expect((await ok(desk, `/sales/repairs/${asked.id}`)).repair.hearsOfIt).toEqual({ people: 0, inPortal: 2 })
    const before = (await news()).length
    await put(`stage = 'SHIPPED', "shippedAt" = now()`)
    await sent()
    expect((await news()).length).toBe(before)
  })
})
