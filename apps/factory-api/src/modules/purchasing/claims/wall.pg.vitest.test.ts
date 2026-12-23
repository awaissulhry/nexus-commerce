import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedAccounting } from '../../../../../../packages/factory-db/seed/accounting'
import { seed as seedEmail } from '../../../../../../packages/factory-db/seed/email'
import { seed as seedFiles } from '../../../../../../packages/factory-db/seed/files'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduction } from '../../../../../../packages/factory-db/seed/production'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { callerFor } from '../../../core/command'
import { FakePaymentProvider } from '../../../adapters/payment-fake/fake'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { createGateway } from '../../../platform/gateway/gateway'
import { useInbound } from '../../../platform/inbound/providers'
import { createPaymentsRuntime, usePayments } from '../../payments/online/runtime'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, Browser, enrolTotp, startHarness, type Harness, type TestTenant, type TestUser } from '../../../platform/auth/sessions/testing/harness'
import { systemContext } from '../../../platform/outbox/system'
import { partnerFanOut } from '../../../platform/portal/notifications/fan-out'
import { unsubscribeKeyOf } from '../../../platform/portal/notifications/mail'

/**
 * The wall around a claim in the portal: one supplier's claim, with its letter, photos, conversation, request, answer and credit note, and every
 * door of it tried by people who have every right of their own kind: another supplier, a workshop, two customers, and a link of the other supplier.
 * The reads are found by audience in the app's own route list, so a door that comes later is tried by itself. Nobody reads a word of it, and
 * nothing of it moves; the supplier it is about reads it (the control). Every name, number and price is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/purchasing/claims/wall`.
 */

let h: Harness
let buyer: Browser
let buyerUser: TestUser
/** The supplier the claim is about: the control. */
let anna: Browser
let annaId: string
/** Who must find nothing of it. */
const strangers = new Map<string, Browser>()
/** A link the office mailed the other supplier for a claim of their own. */
let linkToken = ''
const NS = 'claim-wall'
const seedId = (key: string): string => seedUuid(NS, key)
const tenant = seedId('tenant')
const companyA = seedId('company:A')
const siteA1 = seedId('site:A1')
const P2 = seedId('party:P2')
const P1 = seedId('party:P1')
const P3 = seedId('party:P3')
const P9 = newId()
const W9 = newId()
const lining = seedId('product:item:lining')
const liningGRY = seedId('product:item-colour:lining:GRY')
const people = { anna: 'anna.orders@tannery-p2.example', otto: 'otto.orders@other-p9.example', wilma: 'wilma.jobs@workshop-w9.example', clara: 'clara.buyer@brand-p1.example', bruno: 'bruno.buyer@brand-p3.example' }

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
let counter = 0
const key = (): string => `claim-wall-${++counter}-${newId()}`
const system = () => callerFor(h.database, systemContext(tenant, newId()))

async function as(browser: Browser, method: 'GET' | 'POST', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await browser.send(method, url, method === 'GET' ? undefined : (body ?? {}), { headers: method === 'POST' ? { 'idempotency-key': key() } : {} })
  expect(answer.status, JSON.stringify(answer.body)).toBe(status)
  return answer.body as Json
}
/** A person of a party with every role of their kind, and every capability: what stops them is the wall, never a missing right. */
async function partnerPerson(email: string, partyId: string, partnerKind: 'SUPPLIER' | 'SUBCONTRACTOR' | 'CUSTOMER'): Promise<string> {
  const id = newId()
  const keys = (await admin<{ key: string }>(`SELECT key FROM "Role" WHERE "tenantId" = $1 AND (key LIKE $2 OR key LIKE 'partner-%')`, [tenant, `${partnerKind.toLowerCase()}-%`])).map((row) => row.key)
  expect(keys.length, partnerKind).toBeGreaterThan(3)
  await h.database.withScope({ audience: 'office', tenantId: tenant, actorId: newId() }, async (client) => {
    await client.user.create({ data: { id, email, displayName: email.split('@')[0]!.replace('.', ' '), locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind }, select: { id: true } })
    for (const roleKey of keys) {
      const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: tenant, key: roleKey } }, select: { id: true } })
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

/** A claim over ten metres of the supplier's lining, with a note of ours nobody outside may read. */
async function draft(remedy: 'CREDIT' | 'REPLACEMENT' = 'CREDIT'): Promise<Json> {
  const [lot] = await admin<{ id: string }>(`SELECT id FROM "Lot" WHERE "tenantId" = $1 AND code = 'SEED-LOT-LIN-01'`, [tenant])
  return (await as(buyer, 'POST', '/purchasing/claims', { kind: 'CLAIM', partyId: P2, siteId: siteA1, reasonCode: 'QUALITY', reasonNote: 'Holes near the edge (made-up)', internalNote: 'SECRET-OF-OURS', remedy, lines: [{ itemId: lining, itemColourId: liningGRY, lotId: lot!.id, quantity: '10', uom: 'M', reason: 'the first metres', unitCost: '4.321' }] }, 201)).claim
}
const eventsOf = async (subject: string, types: readonly string[]): Promise<Json[]> => admin(`SELECT * FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = ANY($2::text[]) AND (subject = $3 OR payload->>'recordId' = $3) ORDER BY "occurredAt", id`, [tenant, types, subject])
const envelope = (row: Json) => ({ eventId: row.id, type: row.type, version: row.version, context: row.context, tenantId: row.tenantId, companyId: row.companyId, siteId: row.siteId, subject: row.subject, correlationId: row.correlationId, causationId: row.causationId, occurredAt: row.occurredAt.toISOString(), payload: row.payload })
/** The bells of the supplier's people after what happened to this claim. */
async function partnerNews(claimId: string): Promise<void> {
  const tasks = (await admin<{ id: string }>(`SELECT id FROM "PartnerTask" WHERE "recordId" = $1`, [claimId])).map((row) => row.id)
  const rows = [...(await eventsOf(claimId, ['supplier_claim.sent', 'thread.message_posted'])), ...(await admin(`SELECT * FROM "OutboxEvent" WHERE type = 'partner_task.opened' AND payload->>'taskId' = ANY($1::text[])`, [tasks]))]
  for (const row of rows) await partnerFanOut(system(), envelope(row) as never, { clock: h.clock, unsubscribeKey: unsubscribeKeyOf(h.auth.secrets) })
}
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
beforeAll(async () => {
  h = await startHarness('claim_wall')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  // The customers' page of what they owe asks whether they can pay online: the fake provider, as on every local machine.
  useInbound({ environment: 'test', secrets: h.secrets, clock: h.clock })
  usePayments(createPaymentsRuntime({ gateway: createGateway({ environment: 'test', redis: h.redis, prefix: h.redisPrefix, secrets: h.secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } }), environment: 'test', fake: new FakePaymentProvider(h.clock) }))
  for (const seedOf of [seedCore, seedProduction, seedNumbering, seedReasons, seedFiles, seedEmail, seedAccounting]) await seedOf({ db: h.database, namespace: NS })
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: tenant, actorId }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId }))
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE provider = 'R2'`)
  await admin(`UPDATE "Company" SET "vatNumber" = 'IT12345670009', "fiscalCode" = '12345670009', "reaOffice" = 'MI', "reaNumber" = '0000001' WHERE id = $1`, [companyA])
  await admin(`UPDATE "NumberSeries" SET "lastIssuedDate" = NULL WHERE "tenantId" = $1 AND kind = 'CLAIM'`, [tenant])
  const seedTenant: TestTenant = { id: tenant, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
  await portalWorld(h, seedTenant)
  await h.database.withScope({ audience: 'office', tenantId: tenant, actorId }, async (client) => {
    for (const id of [P1, P2, P3]) await client.portalSettings.upsert({ where: { id }, create: { id, partyId: id, portalOn: true }, update: { portalOn: true }, select: { id: true } })
    for (const [id, role, legalName] of [[P9, 'SUPPLIER', 'Other Supplier S.r.l.'], [W9, 'SUBCONTRACTOR', 'Made-up Workshop S.n.c.']] as const) {
      await client.party.create({ data: { id, code: `P${id.slice(-6)}`, kind: 'ORGANISATION', legalName, roles: [role] }, select: { id: true } })
      await client.portalSettings.create({ data: { id, partyId: id, portalOn: true }, select: { id: true } })
    }
  })
  annaId = await partnerPerson(people.anna, P2, 'SUPPLIER')
  await partnerPerson(people.otto, P9, 'SUPPLIER')
  await partnerPerson(people.wilma, W9, 'SUBCONTRACTOR')
  await partnerPerson(people.clara, P1, 'CUSTOMER')
  await partnerPerson(people.bruno, P3, 'CUSTOMER')
  buyerUser = await addUser(h, seedTenant, { email: 'bianca.buyer@seed-a.example.com', role: 'buyer' })
  buyer = new Browser(h.app)
  expect((await buyer.signIn(NS, buyerUser.email, buyerUser.password)).status).toBe(200)
  await enrolTotp(h, buyer)
  freshGuard(h)
  anna = await signedIn(people.anna)
  for (const who of ['otto', 'wilma', 'clara', 'bruno'] as const) strangers.set(who, await signedIn(people[who]))
}, 300_000)
beforeEach(() => freshGuard(h))
afterAll(async () => {
  usePayments(undefined)
  useInbound(undefined)
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
}, 60_000)

interface Trail {
  readonly claim: Json
  readonly files: string[]
  readonly messageId: string
  readonly waitId: string
  readonly taskId: string
  readonly noticeId: string
  readonly creditId: string
  /** Words, numbers, names and ids that only this supplier may read. */
  readonly marks: string[]
}
const WORDS = 'Holes near the edge (made-up)'
const UUID = /[0-9a-f]{8}-[0-9a-f-]{27}/g
let trail: Trail

/** Every address of a read, with the claim's own things in it: each name the ids it takes, and the claim's id where it takes something else. */
function doorsOf(path: string): string[] {
  const records = [`SupplierClaim/${trail.claim.id}`, `SupplierInvoice/${trail.creditId}`, `Party/${P2}`]
  if (path === '/files') return records.map((record) => `/files?recordType=${record.split('/')[0]}&recordId=${record.split('/')[1]}`)
  if (path === '/portal/claims') return ['waiting', 'open', 'all'].map((show) => `/portal/claims?show=${show}`)
  if (path === '/portal/search' || path === '/portal/chat/search') return [trail.claim.number as string, 'Holes near', 'anna orders', 'T-NC-WALL'].map((word) => `${path}?q=${encodeURIComponent(word)}`)
  const ids: Record<string, string[]> = { claimId: [trail.claim.id], fileId: trail.files, taskId: [trail.taskId], userId: [annaId], personKey: [`u:${annaId}`], messageId: [trail.messageId] }
  let urls = path.includes(':recordType') ? records.map((record) => path.replace(':recordType/:recordId', record)) : [path]
  for (const [, name] of path.matchAll(/:(\w+)/g)) if (name !== 'recordType' && name !== 'recordId') urls = urls.flatMap((url) => (ids[name!] ?? [trail.claim.id as string]).map((id) => url.replace(`:${name}`, id)))
  return urls
}
const heldIn = (body: unknown): string[] => trail.marks.filter((mark) => JSON.stringify(body ?? null).includes(mark))
/** What a stranger's press could have moved. */
async function stateOf(): Promise<Json> {
  const [claim] = await admin(`SELECT version, status::text AS status, remedy::text AS remedy, "supplierAnswer" FROM "SupplierClaim" WHERE id = $1`, [trail.claim.id])
  const tasks = await admin(`SELECT id, status::text AS status, "assigneeId", version FROM "PartnerTask" WHERE "recordId" = $1 ORDER BY id`, [trail.claim.id])
  const files = await admin(`SELECT id, status::text AS status, "originalName" FROM "StoredFile" WHERE "recordId" = ANY($1::uuid[]) ORDER BY id`, [[trail.claim.id, trail.creditId]])
  const messages = await admin(`SELECT m.id, m."bodyText" FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordId" = $1 ORDER BY m.id`, [trail.claim.id])
  const history = await admin(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "recordId" = $1`, [trail.claim.id])
  return { claim, tasks, files, messages, history }
}

describe('one supplier’s claim and everybody else', () => {
  it('stands with all that belongs to it: letter, photos, a message, one that waits, the request, the bell and the credit note; the supplier reads it', async () => {
    let claim = await draft()
    const [shown, kept] = [await officePhoto(claim.id, 'shown.jpg', 'red'), await officePhoto(claim.id, 'kept-inside.jpg', 'blue')]
    claim = (await as(buyer, 'GET', `/purchasing/claims/${claim.id}`)).claim
    const check = await as(buyer, 'GET', `/purchasing/claims/${claim.id}/send-check`)
    claim = (await as(buyer, 'POST', `/purchasing/claims/${claim.id}/send`, { version: claim.version, mail: { contactIds: [check.recipients[0].contactId] }, photoIds: [shown] })).claim
    await partnerNews(claim.id)
    const theirs = await uploaded(anna, claim.id, 'their-roll.jpg')
    const message = await as(anna, 'POST', `/portal/threads/SupplierClaim/${claim.id}/messages`, { body: 'Which roll is it, WALL-WORD? (made-up)', attachments: [] }, 201)
    const waits = await as(anna, 'POST', `/portal/threads/SupplierClaim/${claim.id}/messages/waiting`, { body: 'This one waits, WALL-WORD (made-up)' }, 201)
    const [notice] = ((await as(anna, 'GET', '/portal/notifications')).items as Json[]).filter((row) => row.record?.id === claim.id)
    const [task] = ((await as(anna, 'GET', '/portal/tasks')).items as Json[]).filter((row) => row.record.id === claim.id)
    // Their credit note for it, with its file. (Triggers aside: only this test's data.)
    const [credit, creditFile] = [newId(), newId()]
    const [{ siteId } = { siteId: siteA1 }] = await admin<{ siteId: string }>(`SELECT "siteId" FROM "SupplierClaim" WHERE id = $1`, [claim.id])
    for (const table of ['SupplierInvoice', 'StoredFile']) await admin(`ALTER TABLE "${table}" DISABLE TRIGGER USER`)
    await admin(
      `INSERT INTO "SupplierInvoice" SELECT (jsonb_populate_record(NULL::"SupplierInvoice", to_jsonb(i) || jsonb_build_object('id', $1::text, 'number', 'T-NC-WALL', 'kind', 'CREDIT_NOTE', 'partyId', $2::text, 'claimId', $3::text, 'claimSiteId', $4::text, 'paidOn', NULL, 'paymentRef', NULL, 'sdiIdentifier', 'T-NC-WALL'))).* FROM "SupplierInvoice" i WHERE i."tenantId" = $5 LIMIT 1`,
      [credit, P2, claim.id, siteId, tenant],
    )
    await admin(
      `INSERT INTO "StoredFile" SELECT (jsonb_populate_record(NULL::"StoredFile", to_jsonb(f) || jsonb_build_object('id', $1::text, 'recordType', 'SupplierInvoice', 'recordId', $2::text, 'originalName', 'T-NC-WALL.pdf', 'storageKey', (f."storageKey" || '-wall')))).* FROM "StoredFile" f WHERE f.id = $3`,
      [creditFile, credit, theirs],
    )
    for (const table of ['SupplierInvoice', 'StoredFile']) await admin(`ALTER TABLE "${table}" ENABLE TRIGGER USER`)
    const files = (await admin<{ id: string }>(`SELECT id FROM "StoredFile" WHERE "recordId" = ANY($1::uuid[]) ORDER BY id`, [[claim.id, credit]])).map((row) => row.id)
    expect(files).toEqual(expect.arrayContaining([shown, kept, theirs, creditFile]))
    const names = (await admin<{ name: string }>(`SELECT "originalName" AS name FROM "StoredFile" WHERE id = ANY($1::uuid[])`, [files])).map((row) => row.name).filter((name) => !name.startsWith('photo-'))
    const [party] = await admin<{ name: string }>(`SELECT "legalName" AS name FROM "Party" WHERE id = $1`, [P2])
    trail = { claim, files, messageId: message.message.id, waitId: waits.waiting.id, taskId: task!.id, noticeId: notice!.id, creditId: credit, marks: [claim.id, claim.number, WORDS, 'WALL-WORD', 'T-NC-WALL', 'anna orders', people.anna, party!.name, message.message.id, task!.id, notice!.id, credit, ...files, ...names] }
    // The control: the doors are real, and hers.
    expect((await as(anna, 'GET', `/portal/claims/${claim.id}`)).claim).toMatchObject({ words: WORDS, canAnswer: true })
    expect(heldIn(await as(anna, 'GET', '/portal/claims?show=all'))).toEqual(expect.arrayContaining([claim.id, claim.number]))
    expect(heldIn(await as(anna, 'GET', `/portal/threads/SupplierClaim/${claim.id}`))).toContain('WALL-WORD')
  })

  it('the other supplier has a claim of their own, and a link that opens it (the control of the link)', async () => {
    const claim = (await as(buyer, 'POST', '/purchasing/claims', { kind: 'CLAIM', partyId: P9, siteId: siteA1, reasonCode: 'QUALITY', reasonNote: 'Other goods (made-up)', remedy: 'CREDIT', lines: [{ itemId: lining, itemColourId: liningGRY, quantity: '2', uom: 'M', unitCost: '1' }] }, 201)).claim
    const sent = (await as(buyer, 'POST', `/purchasing/claims/${claim.id}/send`, { version: claim.version, mail: null })).claim
    const made = await as(buyer, 'POST', '/shares', { recordType: 'SupplierClaim', recordId: claim.id, email: people.otto, permissions: ['COMMENT'], send: false }, 201)
    linkToken = decodeURIComponent(/#token=(\S+)/.exec(made.url as string)![1]!)
    const own = await new Browser(h.app).send('GET', '/link/share', undefined, { headers: { 'x-factory-link': linkToken } })
    expect([own.status, JSON.stringify(own.body).includes(sent.number)]).toEqual([200, true])
    expect((await as(strangers.get('otto')!, 'GET', '/portal/claims')).items).toMatchObject([{ id: claim.id }])
  })

  const everyRead = async (): Promise<void> => {
    const readsOf = (audience: string) => h.app.factoryRouteManifest.routes().flatMap(([name, entry]) => (name.startsWith('GET ') && name !== 'GET /portal/live' && entry.audiences !== 'public' && (entry.audiences as readonly string[]).includes(audience) ? [name] : []))
    const names = readsOf('partner')
    expect(readsOf('link')).toEqual(expect.arrayContaining(['GET /link/share', 'GET /link/share/messages', 'GET /link/files', 'GET /files/:fileId/download', 'GET /threads/:recordType/:recordId']))
    expect(names).toEqual(expect.arrayContaining(['GET /portal/claims', 'GET /portal/claims/:claimId', 'GET /files/:fileId', 'GET /files/:fileId/download', 'GET /files/:fileId/preview', 'GET /files/:fileId/versions', 'GET /threads/:recordType/:recordId', 'GET /records/:recordType/:recordId/summary', 'GET /portal/tasks', 'GET /portal/notifications', 'GET /portal/home', 'GET /portal/search', 'GET /portal/chat/conversations']))
    const open: string[] = []
    const link = { get: (url: string) => new Browser(h.app).send('GET', url, undefined, { headers: { 'x-factory-link': linkToken } }) }
    for (const [who, browser, doors] of [...[...strangers].map(([who, browser]) => [who, browser, names] as const), ['link', link, readsOf('link')] as const]) {
      for (const name of doors) {
        for (const url of doorsOf(name.slice(4))) {
          freshGuard(h)
          const answer = await browser.get(url)
          // A search says back what was typed (its words): that is the asker's own.
          const { query: _query, words: _words, q: _q, ...told } = (answer.body ?? {}) as Json
          const held = heldIn(name.endsWith('/search') ? told : answer.body)
          if (held.length > 0) open.push(`${who} ${url} (${answer.status}): ${held.join(', ')}`)
          if (answer.status >= 500) open.push(`${who} ${url}: ${answer.status}`)
          // A door that names the claim, or a thing of it, answers as it does for an id that is nobody's: not even "it is there".
          if (/:(claimId|fileId|recordId|taskId|messageId)/.test(name)) {
            const nobody = await browser.get(url.replace(UUID, newId()))
            const same = (body: unknown) => JSON.stringify(body ?? null).replace(/"requestId":"[^"]*"/, '')
            if (nobody.status !== answer.status || same(nobody.body) !== same(answer.body)) open.push(`${who} ${url}: ${answer.status} ${same(answer.body).slice(0, 160)}, for nobody's id ${nobody.status} ${same(nobody.body).slice(0, 160)}`)
          }
        }
      }
    }
    expect(open).toEqual([])
  }

  const everyPress = async (): Promise<void> => {
    const { claim, files, messageId, waitId, taskId, noticeId } = trail
    const [version] = await admin<{ claim: number; task: number }>(`SELECT c.version AS claim, t.version AS task FROM "SupplierClaim" c, "PartnerTask" t WHERE c.id = $1 AND t.id = $2`, [claim.id, taskId])
    const thread = `/portal/threads/SupplierClaim/${claim.id}`
    const file = { originalName: 'x.pdf', contentType: 'application/pdf', sizeBytes: 10, sha256: 'a'.repeat(64) }
    const presses: [method: 'POST' | 'PUT' | 'DELETE', url: string, body?: unknown][] = [
      ...['CREDIT', 'REPLACEMENT', 'NO'].map((answer): ['POST', string, unknown] => ['POST', `/portal/claims/${claim.id}/answer`, { version: version!.claim, answer, words: 'Not mine (made-up).', ...(answer === 'REPLACEMENT' ? { by: '2099-01-01' } : {}), fileIds: [] }]),
      ['POST', `${thread}/messages`, { body: 'Let me in (made-up)' }],
      ['POST', `${thread}/messages/waiting`, { body: 'Let me in (made-up)' }],
      ['POST', `${thread}/files`, file],
      ['POST', `${thread}/read`, {}],
      ['PUT', `${thread}/draft`, { body: 'Let me in (made-up)', attachments: [] }],
      ['DELETE', `${thread}/draft`],
      ['POST', `/portal/threads/waiting/${waitId}/undo`],
      ['POST', `/portal/threads/waiting/${waitId}/send`],
      ['POST', `/portal/tasks/${taskId}/done`, { version: version!.task }],
      ['POST', `/portal/tasks/${taskId}/undo`],
      ['POST', `/portal/tasks/${taskId}/assign`, { version: version!.task, assigneeId: null }],
      ['POST', `/portal/chat/messages/${messageId}/ok`, { word: 'OK' }],
      ['POST', `/portal/chat/messages/${messageId}/delete`, { for: 'EVERYONE' }],
      ['POST', `/portal/chat/messages/${messageId}/delete`, { for: 'ME' }],
      ['POST', `/portal/chat/threads/SupplierClaim/${claim.id}/people`, { userId: annaId }],
      ['DELETE', `/portal/chat/threads/SupplierClaim/${claim.id}/people/${annaId}`],
      ...files.flatMap((id): ['POST', string, unknown][] => [
        ['POST', `${thread}/files/${id}/complete`, undefined],
        ['POST', `/portal/files/${id}/complete`, undefined],
        ['POST', `/portal/files/${id}/remove`, {}],
        ['POST', `/portal/files/${id}/put-back`, undefined],
        ['POST', `/portal/files/${id}/rename`, { name: 'mine now' }],
        ['POST', `/portal/files/${id}/versions`, file],
      ]),
    ]
    const before = await stateOf()
    const open: string[] = []
    for (const [who, browser] of strangers) {
      for (const [method, url, body] of presses) {
        freshGuard(h)
        const answer = await browser.send(method, url, body, { headers: { 'idempotency-key': key() } })
        // "Not found" or "not for you", and nothing else: a conflict would say that it is there, a word about the body would prove nothing.
        if (![403, 404].includes(answer.status) || heldIn(answer.body).length > 0) open.push(`${who} ${method} ${url}: ${answer.status} ${JSON.stringify(answer.body).slice(0, 200)}`)
      }
      // Asked for many at once: they answer, and they answer the same as for ids that are nobody's.
      for (const [url, body] of [['/threads/unread', { records: [{ recordType: 'SupplierClaim', recordId: claim.id }] }], ['/portal/chat/thumbnails', { fileIds: files }], ['/portal/notifications/read', { ids: [noticeId] }]] as const) {
        freshGuard(h)
        const answer = await browser.send('POST', url, body, { headers: { 'idempotency-key': key() } })
        const nobody = await browser.send('POST', url, JSON.parse(JSON.stringify(body).replace(UUID, () => newId())) as unknown, { headers: { 'idempotency-key': key() } })
        const told = (value: unknown) => JSON.stringify(value).replace(UUID, ':id')
        if ((answer.status !== 200 && answer.status !== 403) || nobody.status !== answer.status || told(nobody.body) !== told(answer.body)) open.push(`${who} ${url}: ${answer.status} ${told(answer.body).slice(0, 200)}, for nobody's ids ${told(nobody.body).slice(0, 200)}`)
      }
    }
    expect(open).toEqual([])
    expect(await stateOf()).toEqual(before)
  }

  it('every read of the portal, found by audience, with the claim’s own ids: another supplier, a workshop and two customers find nothing', everyRead, 300_000)
  it('every press: the answer, a message, a file, the request, Undo; each is refused, and nothing moves', everyPress, 300_000)

  it('the same after the supplier answered with a file, and when the claim is closed', async () => {
    const { claim } = trail
    const theirs = await uploaded(anna, claim.id, 'their-answer.jpg')
    const [now] = await admin<{ version: number }>(`SELECT version FROM "SupplierClaim" WHERE id = $1`, [claim.id])
    await as(anna, 'POST', `/portal/claims/${claim.id}/answer`, { version: now!.version, answer: 'CREDIT', words: 'Our credit note comes, WALL-WORD (made-up).', fileIds: [theirs] })
    trail = { ...trail, files: [...trail.files, theirs], marks: [...trail.marks, theirs, 'their-answer.jpg'] }
    await everyRead()
    await everyPress()
    const office = (await as(buyer, 'GET', `/purchasing/claims/${claim.id}`)).claim
    await as(buyer, 'POST', `/purchasing/claims/${claim.id}/close`, { version: office.version, note: 'Settled (made-up).' })
    await everyRead()
    await everyPress()
    // She still reads it: the wall is around it, not on it.
    expect((await as(anna, 'GET', `/portal/claims/${claim.id}`)).claim).toMatchObject({ state: 'CLOSED' })
  }, 600_000)
})
