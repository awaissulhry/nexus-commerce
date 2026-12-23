import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { businessDate } from '@nexus/factory-domain/core/time'
import { addDays } from '@nexus/factory-domain/planning/buy'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedEmail } from '../../../../../../packages/factory-db/seed/email'
import { seed as seedFiles } from '../../../../../../packages/factory-db/seed/files'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduction } from '../../../../../../packages/factory-db/seed/production'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { callerFor } from '../../../core/command'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, Browser, enrolTotp, startHarness, type Harness, type TestTenant, type TestUser } from '../../../platform/auth/sessions/testing/harness'
import { fanOut } from '../../../platform/notifications/fan-out'
import { systemContext } from '../../../platform/outbox/system'
import { partnerFanOut } from '../../../platform/portal/notifications/fan-out'
import { unsubscribeKeyOf } from '../../../platform/portal/notifications/mail'

/**
 * Our claims in the supplier's portal on the local stack: a throwaway PostgreSQL 17 database from the migrations, the real app, the buyer who
 * sends claims and the suppliers' people signed in to the portal. What they read, what they never read, the answer in one press with its file,
 * and who hears it. Every name, number and price is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/purchasing/claims`.
 */

let h: Harness
let buyer: Browser
let buyerUser: TestUser
let anna: Browser
let vito: Browser
let otto: Browser
let quinn: Browser
const NS = 'claim-portal'
const seedId = (key: string): string => seedUuid(NS, key)
const tenant = seedId('tenant')
const companyA = seedId('company:A')
const siteA1 = seedId('site:A1')
const P2 = seedId('party:P2')
const P9 = newId()
const lining = seedId('product:item:lining')
const liningGRY = seedId('product:item-colour:lining:GRY')
const people = { anna: 'anna.orders@tannery-p2.example', vito: 'vito.viewer@tannery-p2.example', otto: 'otto.orders@other-p9.example', quinn: 'quinn.quality@tannery-p2.example' }
const today = () => businessDate(h.clock.now())

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
let counter = 0
const key = (): string => `claim-portal-${++counter}-${newId()}`
const system = () => callerFor(h.database, systemContext(tenant, newId()))

async function as(browser: Browser, method: 'GET' | 'POST', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await browser.send(method, url, method === 'GET' ? undefined : (body ?? {}), { headers: method === 'POST' ? { 'idempotency-key': key() } : {} })
  expect(answer.status, JSON.stringify(answer.body)).toBe(status)
  return answer.body as Json
}
async function partnerPerson(email: string, partyId: string, roleKeys: string[]): Promise<void> {
  const id = newId()
  await h.database.withScope({ audience: 'office', tenantId: tenant, actorId: newId() }, async (client) => {
    await client.user.create({ data: { id, email, displayName: email.split('@')[0]!.replace('.', ' '), locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind: 'SUPPLIER' }, select: { id: true } })
    for (const roleKey of roleKeys) {
      const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: tenant, key: roleKey } }, select: { id: true } })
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

/** A claim over ten metres of the supplier's lining, with a note of ours nobody outside may read. */
async function draft(remedy: 'CREDIT' | 'REPLACEMENT' = 'CREDIT'): Promise<Json> {
  const [lot] = await admin<{ id: string }>(`SELECT id FROM "Lot" WHERE "tenantId" = $1 AND code = 'SEED-LOT-LIN-01'`, [tenant])
  return (await as(buyer, 'POST', '/purchasing/claims', { kind: 'CLAIM', partyId: P2, siteId: siteA1, reasonCode: 'QUALITY', reasonNote: 'Holes near the edge (made-up)', internalNote: 'SECRET-OF-OURS', remedy, lines: [{ itemId: lining, itemColourId: liningGRY, lotId: lot!.id, quantity: '10', uom: 'M', reason: 'the first metres', unitCost: '4.321' }] }, 201)).claim
}
async function send(claim: Json, mail: Json | null = null): Promise<Json> {
  return (await as(buyer, 'POST', `/purchasing/claims/${claim.id}/send`, { version: claim.version, mail })).claim
}
const eventsOf = async (subject: string, types: readonly string[]): Promise<Json[]> => admin(`SELECT * FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = ANY($2::text[]) AND (subject = $3 OR payload->>'recordId' = $3) ORDER BY "occurredAt", id`, [tenant, types, subject])
const envelope = (row: Json) => ({ eventId: row.id, type: row.type, version: row.version, context: row.context, tenantId: row.tenantId, companyId: row.companyId, siteId: row.siteId, subject: row.subject, correlationId: row.correlationId, causationId: row.causationId, occurredAt: row.occurredAt.toISOString(), payload: row.payload })
/** The bells of the supplier's people after what happened to this claim. */
async function partnerNews(claimId: string): Promise<void> {
  const tasks = (await admin<{ id: string }>(`SELECT id FROM "PartnerTask" WHERE "recordId" = $1`, [claimId])).map((row) => row.id)
  const rows = [...(await eventsOf(claimId, ['supplier_claim.sent', 'thread.message_posted'])), ...(await admin(`SELECT * FROM "OutboxEvent" WHERE type = 'partner_task.opened' AND payload->>'taskId' = ANY($1::text[])`, [tasks]))]
  for (const row of rows) await partnerFanOut(system(), envelope(row) as never, { clock: h.clock, unsubscribeKey: unsubscribeKeyOf(h.auth.secrets) })
}
const bell = async (browser: Browser, claimId: string): Promise<string[]> => ((await as(browser, 'GET', '/portal/notifications')).items as Json[]).filter((row) => row.record?.id === claimId).map((row) => JSON.stringify(row))
async function uploaded(browser: Browser, claimId: string, name: string, type = 'image/jpeg'): Promise<string> {
  const bytes = type === 'image/jpeg' ? Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`${name}-${newId()}`)]) : Buffer.from(`%PDF-1.4 ${name} ${newId()}`)
  const announced = await as(browser, 'POST', `/portal/threads/SupplierClaim/${claimId}/files`, { originalName: name, contentType: type, sizeBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }, 201)
  const put = await h.app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: bytes })
  expect(put.statusCode, put.body).toBeLessThan(300)
  await as(browser, 'POST', `/portal/threads/SupplierClaim/${claimId}/files/${announced.file.id}/complete`)
  return announced.file.id as string
}
/** A photo the office puts on the claim; `colour` null: bytes that are no picture. */
async function officePhoto(claimId: string, name: string, colour: string | null): Promise<string> {
  const bytes = colour ? await sharp({ create: { width: 40, height: 30, channels: 3, background: colour } }).jpeg().toBuffer() : Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(name)])
  const announced = await as(buyer, 'POST', `/purchasing/claims/${claimId}/photos`, { originalName: name, contentType: 'image/jpeg', sizeBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }, 201)
  const put = await h.app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: bytes })
  expect(put.statusCode, put.body).toBeLessThan(300)
  await as(buyer, 'POST', `/purchasing/claims/${claimId}/photos/${announced.file.id}/complete`)
  return announced.file.id as string
}
/** Nothing of money, of ours or of others may be in what a supplier gets. */
function traces(body: unknown): string[] {
  const text = JSON.stringify(body)
  return [/price/i, /amount/i, /cost/i, /credit"\s*:/i, /4[.,]321/, /SECRET/, /internalNote/i, /sentById/, /createdById/, /SEED-SO-/, /ncr/i, /foundAt/].filter((pattern) => pattern.test(text)).map(String)
}

beforeAll(async () => {
  h = await startHarness('claim_portal')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  for (const seedOf of [seedCore, seedProduction, seedNumbering, seedReasons, seedFiles, seedEmail]) await seedOf({ db: h.database, namespace: NS })
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: tenant, actorId }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId }))
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE provider = 'R2'`)
  await admin(`UPDATE "Company" SET "vatNumber" = 'IT12345670009', "fiscalCode" = '12345670009', "reaOffice" = 'MI', "reaNumber" = '0000001' WHERE id = $1`, [companyA])
  await admin(`UPDATE "NumberSeries" SET "lastIssuedDate" = NULL WHERE "tenantId" = $1 AND kind = 'CLAIM'`, [tenant])
  const seedTenant: TestTenant = { id: tenant, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
  await portalWorld(h, seedTenant)
  await h.database.withScope({ audience: 'office', tenantId: tenant, actorId }, async (client) => {
    await client.portalSettings.upsert({ where: { id: P2 }, create: { id: P2, partyId: P2, portalOn: true }, update: { portalOn: true }, select: { id: true } })
    await client.party.create({ data: { id: P9, code: `P${P9.slice(-6)}`, kind: 'ORGANISATION', legalName: 'Other Supplier S.r.l.', roles: ['SUPPLIER'] }, select: { id: true } })
    await client.portalSettings.create({ data: { id: P9, partyId: P9, portalOn: true }, select: { id: true } })
  })
  await partnerPerson(people.anna, P2, ['supplier-orders', 'partner-approve', 'partner-upload', 'partner-comment'])
  await partnerPerson(people.vito, P2, ['supplier-orders'])
  await partnerPerson(people.otto, P9, ['supplier-orders', 'partner-approve', 'partner-upload', 'partner-comment'])
  // The supplier's Quality: no orders, but claims are its work.
  await partnerPerson(people.quinn, P2, ['supplier-quality', 'partner-comment', 'partner-upload'])
  buyerUser = await addUser(h, seedTenant, { email: 'bianca.buyer@seed-a.example.com', role: 'buyer' })
  buyer = new Browser(h.app)
  expect((await buyer.signIn(NS, buyerUser.email, buyerUser.password)).status).toBe(200)
  await enrolTotp(h, buyer)
  freshGuard(h)
  anna = await signedIn(people.anna)
  vito = await signedIn(people.vito)
  otto = await signedIn(people.otto)
  quinn = await signedIn(people.quinn)
}, 300_000)
beforeEach(() => freshGuard(h))
afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
}, 60_000)

describe('our claim in the supplier’s portal', () => {
  let claim: Json

  it('a draft does not exist for the supplier; sent, it stands in the list and on Home as something to answer', async () => {
    claim = await draft()
    await as(anna, 'GET', `/portal/claims/${claim.id}`, undefined, 404)
    expect(await as(anna, 'GET', '/portal/claims')).toMatchObject({ counts: { waiting: 0, open: 0, all: 0 }, items: [] })
    claim = await send(claim)
    const list = await as(anna, 'GET', '/portal/claims?show=waiting')
    expect(list).toMatchObject({ counts: { waiting: 1, open: 1, all: 1 }, items: [{ id: claim.id, number: claim.number, state: 'WAITS_YOU', asked: 'CREDIT', things: 1, goodsBack: false, canAnswer: true, first: { quantity: '10.0000', uom: 'M' }, what: { en: expect.any(String), it: expect.any(String) } }] })
    const [task] = (await as(anna, 'GET', '/portal/tasks')).items.filter((row: Json) => row.record.id === claim.id)
    expect(task).toMatchObject({ kind: 'ANSWER_MESSAGE', canMarkDone: false })
    expect(JSON.stringify(task)).toContain(`Answer our claim ${claim.number}`)
  })

  it('reads what is wrong in our words and never a price, our own note, or who we are inside', async () => {
    const seen = (await as(anna, 'GET', `/portal/claims/${claim.id}`)).claim
    expect(seen).toMatchObject({ company: expect.any(String), words: 'Holes near the edge (made-up)', lines: [{ quantity: '10.0000', uom: 'M', words: 'the first metres' }], files: [], answer: null, askedAgain: false, returnNote: null })
    expect([traces(seen), traces(await as(anna, 'GET', '/portal/claims'))]).toEqual([[], []])
  })

  it('another supplier finds nothing of it, by any door', async () => {
    expect(await as(otto, 'GET', '/portal/claims?show=all')).toMatchObject({ counts: { waiting: 0, open: 0, all: 0 }, items: [] })
    await as(otto, 'GET', `/portal/claims/${claim.id}`, undefined, 404)
    await as(otto, 'POST', `/portal/claims/${claim.id}/answer`, { version: claim.version, answer: 'CREDIT' }, 404)
    await as(otto, 'GET', `/portal/threads/SupplierClaim/${claim.id}`, undefined, 404)
    await as(otto, 'POST', `/portal/threads/SupplierClaim/${claim.id}/files`, { originalName: 'x.pdf', contentType: 'application/pdf', sizeBytes: 10, sha256: 'a'.repeat(64) }, 404)
    // The office has its own door, never this one.
    expect((await buyer.get('/portal/claims')).status).toBeGreaterThanOrEqual(401)
  })

  it('who may not approve reads it and does not answer', async () => {
    expect((await as(vito, 'GET', `/portal/claims/${claim.id}`)).claim.canAnswer).toBe(false)
    await as(vito, 'POST', `/portal/claims/${claim.id}/answer`, { version: claim.version, answer: 'CREDIT' }, 403)
    expect((await as(vito, 'GET', '/portal/tasks')).items.filter((row: Json) => row.record.id === claim.id)).toEqual([])
  })

  it('the supplier’s Quality opens it without reading our orders, writes and sends a file, and does not answer', async () => {
    await as(quinn, 'GET', '/portal/purchase-orders', undefined, 403)
    const seen = (await as(quinn, 'GET', `/portal/claims/${claim.id}`)).claim
    expect([seen.canAnswer, traces(seen)]).toEqual([false, []])
    await as(quinn, 'POST', `/portal/claims/${claim.id}/answer`, { version: claim.version, answer: 'CREDIT' }, 403)
  })

  it('one claim is one bell item: the request for who answers, the news for who only reads', async () => {
    await partnerNews(claim.id)
    expect((await bell(anna, claim.id)).length).toBe(1)
    expect((await bell(vito, claim.id)).length).toBe(1)
    expect((await bell(quinn, claim.id)).length).toBe(1)
    expect(JSON.stringify(await bell(anna, claim.id))).toContain('asks you')
    expect(JSON.stringify(await bell(vito, claim.id))).toContain('New claim')
    expect(await bell(otto, claim.id)).toEqual([])
  })

  it('no needs words, new goods need a day; a file that is not theirs is refused; nothing is written then', async () => {
    const paths = async (body: Json, status = 400) => ((await as(anna, 'POST', `/portal/claims/${claim.id}/answer`, { version: claim.version, ...body }, status)).error.issues as Json[]).map((issue) => issue.path)
    expect(await paths({ answer: 'NO', words: '  ' })).toEqual(['body/words'])
    expect(await paths({ answer: 'REPLACEMENT' })).toEqual(['body/by'])
    expect(await paths({ answer: 'REPLACEMENT', by: addDays(today(), -1) })).toEqual(['body/by'])
    expect(await paths({ answer: 'CREDIT', fileIds: [newId()] })).toEqual(['body/fileIds'])
    expect((await as(anna, 'GET', `/portal/claims/${claim.id}`)).claim).toMatchObject({ state: 'WAITS_YOU', version: claim.version })
  })

  it('new goods in place of the credit, with a picture: the office reads who comes with what and by when, and expects no credit any more', async () => {
    const fileId = await uploaded(anna, claim.id, 'new-roll.jpg')
    // Chosen, never sent: nobody else's, neither the office's nor a colleague's.
    await uploaded(anna, claim.id, 'wrong-picture.jpg')
    expect((await as(vito, 'GET', `/portal/claims/${claim.id}`)).claim.files).toEqual([])
    const by = addDays(today(), 12)
    const seen = (await as(anna, 'POST', `/portal/claims/${claim.id}/answer`, { version: claim.version, answer: 'REPLACEMENT', by, words: 'A new roll leaves on Monday (made-up).', fileIds: [fileId] })).claim
    expect(seen).toMatchObject({ state: 'YOU_SAID_YES', canAnswer: false, answer: { said: 'REPLACEMENT', by, words: 'A new roll leaves on Monday (made-up).' }, files: [{ id: fileId, name: 'new-roll.jpg', kind: 'YOURS' }] })
    const office = (await as(buyer, 'GET', `/purchasing/claims/${claim.id}`)).claim
    expect(office).toMatchObject({ status: 'ACCEPTED', remedy: 'REPLACEMENT', supplierAnswer: 'A new roll leaves on Monday (made-up).', supplierBy: by, expectedCreditAmount: null, supplierFiles: [{ id: fileId, originalName: 'new-roll.jpg' }], photos: [] })
    // The history says the supplier's person, never the factory, and that no credit is expected any more.
    const [row] = await admin(`SELECT audience::text AS audience, before, after FROM "AuditLog" WHERE "recordId" = $1 AND action = 'purchasing.claims.portalAnswer'`, [claim.id])
    expect(row).toMatchObject({ audience: 'PARTNER', before: { expectedCreditAmount: { value: 4321 } }, after: { via: 'PORTAL', byName: 'anna orders', expectedCreditAmount: { value: null } } })
    expect((await as(anna, 'GET', '/portal/tasks')).items.filter((task: Json) => task.record.id === claim.id)).toEqual([])
    const again = await as(anna, 'POST', `/portal/claims/${claim.id}/answer`, { version: office.version, answer: 'CREDIT' }, 409)
    expect(again.error.issues[0].path).toBe('refusal/ANSWERED')
  })

  it('the person who sent the claim hears it; an answer the office writes down itself tells nobody', async () => {
    for (const row of await eventsOf(claim.id, ['supplier_claim.answered'])) await fanOut(system(), envelope(row) as never)
    const notes = await admin(`SELECT "userId", "messageKey", params FROM "Notification" WHERE "recordId" = $1 AND "messageKey" LIKE 'notifications.claims.%'`, [claim.id])
    expect(notes).toMatchObject([{ userId: buyerUser.id, messageKey: 'notifications.claims.replacement' }])
    const told = await send(await draft())
    const written = (await as(buyer, 'POST', `/purchasing/claims/${told.id}/answer`, { version: told.version, outcome: 'ACCEPTED', answer: 'They said yes on the phone, grumbling (made-up).' })).claim
    for (const row of await eventsOf(told.id, ['supplier_claim.answered'])) await fanOut(system(), envelope(row) as never)
    expect(await admin(`SELECT id FROM "Notification" WHERE "recordId" = $1 AND "messageKey" LIKE 'notifications.claims.%'`, [told.id])).toEqual([])
    // Their page says yes without our words for it, and asks nothing any more.
    expect((await as(anna, 'GET', `/portal/claims/${written.id}`)).claim).toMatchObject({ state: 'YOU_SAID_YES', answer: { said: 'CREDIT', words: null, by: null } })
    expect((await as(anna, 'GET', '/portal/tasks')).items.filter((task: Json) => task.record.id === told.id)).toEqual([])
  })

  it('the buyer hears it too when the warehouse sent the claim: who ordered the goods, else whoever orders from this supplier', async () => {
    const tenantOf: TestTenant = { id: tenant, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
    const walter = await addUser(h, tenantOf, { email: 'walter.warehouse@seed-a.example.com', role: 'warehouse' })
    const second = await addUser(h, tenantOf, { email: 'bea.buyer@seed-a.example.com', role: 'buyer' })
    const heardOf = async (order: string | null) => {
      const claim = await send(await draft())
      await admin(`SET session_replication_role = 'replica'`)
      await admin(`UPDATE "SupplierClaim" SET "sentById" = $2, "createdById" = $2, "purchaseOrderId" = $3 WHERE id = $1`, [claim.id, walter.id, order])
      await admin('SET session_replication_role = DEFAULT')
      await as(anna, 'POST', `/portal/claims/${claim.id}/answer`, { version: claim.version, answer: 'CREDIT' })
      for (const row of await eventsOf(claim.id, ['supplier_claim.answered'])) await fanOut(system(), envelope(row) as never)
      return (await admin<{ userId: string }>(`SELECT "userId" FROM "Notification" WHERE "recordId" = $1 AND "messageKey" = 'notifications.claims.credit'`, [claim.id])).map((row) => row.userId).sort()
    }
    const [order] = await admin<{ id: string; by: string | null }>(`SELECT id, "createdById" AS by FROM "PurchaseOrder" WHERE "tenantId" = $1 AND "partyId" = $2 LIMIT 1`, [tenant, P2])
    // Nobody we know ordered it: every buyer hears it, beside the one who sent the claim.
    expect(await heardOf(null)).toEqual([walter.id, buyerUser.id, second.id].sort())
    await admin(`SET session_replication_role = 'replica'`)
    await admin(`UPDATE "PurchaseOrder" SET "createdById" = $2 WHERE id = $1`, [order!.id, second.id])
    await admin('SET session_replication_role = DEFAULT')
    expect(await heardOf(order!.id)).toEqual([walter.id, second.id].sort())
    await admin(`SET session_replication_role = 'replica'`)
    await admin(`UPDATE "PurchaseOrder" SET "createdById" = $2 WHERE id = $1`, [order!.id, order!.by])
    await admin('SET session_replication_role = DEFAULT')
  })

  it('no is a no with words; asked again, their old answer stands beside the question; closed, it is over', async () => {
    let other = await send(await draft('REPLACEMENT'))
    await as(anna, 'POST', `/portal/claims/${other.id}/answer`, { version: other.version, answer: 'NO', words: 'It was good when it left (made-up).' })
    other = (await as(buyer, 'GET', `/purchasing/claims/${other.id}`)).claim
    expect(other).toMatchObject({ status: 'REJECTED', remedy: 'REPLACEMENT', supplierBy: null })
    other = await send(other)
    expect((await as(anna, 'GET', `/portal/claims/${other.id}`)).claim).toMatchObject({ state: 'WAITS_YOU', canAnswer: true, askedAgain: true, answer: { said: 'NO', words: 'It was good when it left (made-up).' } })
    expect((await as(anna, 'GET', '/portal/tasks')).items.filter((task: Json) => task.record.id === other.id)).toHaveLength(1)
    // A credit where we asked for new goods: what we expect is the value of the lines, for who may see it here.
    await as(anna, 'POST', `/portal/claims/${other.id}/answer`, { version: other.version, answer: 'CREDIT' })
    const [row] = await admin<{ remedy: string; expected: number }>(`SELECT remedy::text AS remedy, "expectedCreditAmount" AS expected FROM "SupplierClaim" WHERE id = $1`, [other.id])
    expect(row).toEqual({ remedy: 'CREDIT', expected: 4321 })
    const third = await send(await draft())
    await as(buyer, 'POST', `/purchasing/claims/${third.id}/close`, { version: third.version, note: 'Settled (made-up).' })
    // The open page hears it: the event names the supplier, for the server alone.
    expect((await eventsOf(third.id, ['supplier_claim.closed'])).map((row) => row.payload)).toEqual([expect.objectContaining({ supplierClaimId: third.id, partyId: P2 })])
    expect((await as(anna, 'GET', `/portal/claims/${third.id}`)).claim).toMatchObject({ state: 'CLOSED', canAnswer: false, answer: null })
    expect((await as(anna, 'GET', '/portal/tasks')).items.filter((task: Json) => task.record.id === third.id)).toEqual([])
  })

  it('the supplier sees the photos a person ticked and no other, by a name that says nothing, also when it was told another way; asked again, each stands there once', async () => {
    let made = await draft()
    const [red, blue, broken] = [await officePhoto(made.id, 'Brand Alpha hide.jpg', 'red'), await officePhoto(made.id, 'blue.jpg', 'blue'), await officePhoto(made.id, 'broken.jpg', null)]
    made = (await as(buyer, 'GET', `/purchasing/claims/${made.id}`)).claim
    const sendWith = async (photoIds: string[], status = 200) => as(buyer, 'POST', `/purchasing/claims/${made.id}/send`, { version: made.version, mail: null, photoIds }, status)
    // One that does not open, or is not the claim's, is said; nothing went.
    for (const [id, why] of [[broken, 'NOT_OPEN'], [newId(), 'NOT_HERE']] as const) expect((await sendWith([red, id], 400)).error.issues[0].path).toBe(`body/photoIds/1/${why}`)
    await admin(`UPDATE "StoredFile" SET priced = true WHERE id = $1`, [blue])
    expect((await sendWith([blue], 400)).error.issues[0].path).toBe('body/photoIds/0/SHOWS_PRICES')
    await admin(`UPDATE "StoredFile" SET priced = false WHERE id = $1`, [blue])
    await as(anna, 'GET', `/portal/claims/${made.id}`, undefined, 404)
    made = (await sendWith([red])).claim
    const seen = async () => (await as(anna, 'GET', `/portal/claims/${made.id}`)).claim.files as Json[]
    expect(await seen()).toEqual([expect.objectContaining({ kind: 'PHOTO', name: 'photo-1.jpg', contentType: 'image/jpeg', ready: true })])
    expect((await anna.get(`/files/${(await seen())[0]!.id}/download`)).status).toBe(200)
    expect((await otto.get(`/files/${(await seen())[0]!.id}/download`)).status).toBe(404)
    expect((await anna.get(`/files/${red}/download`)).status).toBe(404)
    await as(anna, 'POST', `/portal/claims/${made.id}/answer`, { version: made.version, answer: 'NO', words: 'We see nothing (made-up).' })
    made = (await as(buyer, 'GET', `/purchasing/claims/${made.id}`)).claim
    made = (await sendWith([red, blue])).claim
    expect((await seen()).map((file) => file.kind)).toEqual(['PHOTO', 'PHOTO'])
  })

  it('the mail it goes out with is the claim, not a new message beside it; its letter and nothing else of the claim’s files stand on the page', async () => {
    const made = await draft()
    const check = await as(buyer, 'GET', `/purchasing/claims/${made.id}/send-check`)
    const sent = await send(made, { contactIds: [check.recipients[0].contactId] })
    await partnerNews(sent.id)
    expect((await bell(anna, sent.id)).length).toBe(1)
    const seen = (await as(anna, 'GET', `/portal/claims/${sent.id}`)).claim
    expect(seen.files.map((file: Json) => file.kind)).toEqual(check.letter.attached ? ['LETTER'] : [])
    expect(traces(seen)).toEqual([])
    // Their word in the conversation reaches the office on the claim.
    await as(anna, 'POST', `/portal/threads/SupplierClaim/${sent.id}/messages`, { body: 'Which roll is it? (made-up)' }, 201)
    expect((await as(anna, 'GET', `/portal/threads/SupplierClaim/${sent.id}`)).record.id).toBe(sent.id)
  })
})
