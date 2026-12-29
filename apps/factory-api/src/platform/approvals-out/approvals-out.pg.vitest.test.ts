import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { revisedQuestion } from '@nexus/factory-domain/approvals-out/own-questions'
import { newId } from '@nexus/factory-domain/core/ids'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCapa, type CapaSeed } from '../../../../../packages/factory-db/seed/capa'
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../packages/factory-db/seed/numbering'
import { seed as seedPricing, type PricingSeed } from '../../../../../packages/factory-db/seed/pricing'
import { seed as seedProduction, type ProductionSeed } from '../../../../../packages/factory-db/seed/production'
import { seed as seedSafety } from '../../../../../packages/factory-db/seed/safety'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { textOf } from '../../adapters/ses/fake'
import { callerFor } from '../../core/command'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { mailOfficeApprovals } from '../../modules/insights/sources/approvals-mail'
import { usePortalOptions } from '../auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld } from '../auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../auth/roles/system-roles'
import { addUser, Browser, enrolTotp, startHarness, type Harness, type TestTenant } from '../auth/sessions/testing/harness'
import { storeGeneratedFile } from '../files/files'
import { systemContext } from '../outbox/system'
import { CONCESSION_ADAPTER } from '../../modules/quality/ncr/concession-answer' // fix-pr-10
import { sweepApprovals } from './sweep'

/**
 * Approval requests to partners on the local stack (B-W2b-184; COL-064, SAL-222, SAL-294, PLT-089; follow-ups AP1:01,
 * AP1:02): a throwaway PostgreSQL 17 database from the migrations (row-level security, the partner role's grants and the
 * …_links_depth_w2b_guards are real), the real app with an office owner and a production manager signed in, the customer's
 * people signed in to the portal by e-mail code, and APPROVAL links (FAKE mailbox, FAKE file store). The factory-db seeds
 * give the order SEED-SO-0001 of customer P1, its concession on SEED-NCR-0002 and the draft work order WO-0002; every name
 * is made up. Run with `node scripts/factory/run-pg-tests.mjs platform/approvals-out`.
 */

let h: Harness
let owner: Browser
let manager: Browser
let quality: Browser
let viewer: Browser
let capa: CapaSeed
let pricing: PricingSeed
let production: ProductionSeed
const NS = 'approvals-out'
const seedId = (key: string): string => seedUuid(NS, key)
const tenant = seedId('tenant')
const companyA = seedId('company:A')
const P1 = seedId('party:P1')
const people = { owner: 'olga.owner@seed-a.example.com', manager: 'pietro.pm@seed-a.example.com', quality: 'quinta.quality@customer-p1.example', viewer: 'vera.viewer@customer-p1.example' }
const BRAND_QA = 'qa.sample@customer-p1.example'
const ARROW = { kind: 'arrow', from: { x: 0.2, y: 0.2 }, to: { x: 0.6, y: 0.5 } }

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const one = async <T = Json>(sql: string, values: unknown[] = []): Promise<T> => (await admin<T>(sql, values))[0]!
let counter = 0
const key = (label = 'k'): string => `approvals-${label}-${++counter}-${newId()}`

async function as(browser: Browser, method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await browser.send(method as never, url, method === 'GET' ? undefined : (body ?? {}), { headers: method === 'GET' ? {} : { 'idempotency-key': key() } })
  expect(answer.status, JSON.stringify(answer.body)).toBe(status)
  return answer.body as Json
}

/** A request of the partner's phone: only the link's token, no cookie. */
async function viaLink(token: string, method: 'GET' | 'POST', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await h.app.inject({
    method,
    url,
    headers: { 'x-factory-link': token, 'user-agent': 'SeedPhone/1.0', ...(method === 'POST' ? { 'idempotency-key': key('link') } : {}) },
    ...(method === 'POST' ? { payload: (body ?? {}) as object } : {}),
  })
  expect(answer.statusCode, answer.body).toBe(status)
  return answer.json()
}

const tokenOf = (text: string): string => decodeURIComponent(/#token=(\S+)/.exec(text)![1]!)
const pathsOf = (body: Json): string[] => (body.error?.issues ?? []).map((issue: Json) => issue.path)
const eventsOf = async (subject: string) => admin<{ type: string; payload: Json }>('SELECT type, payload FROM "OutboxEvent" WHERE subject = $1 ORDER BY "occurredAt", id', [subject])
const taskOf = (requestId: string) => one<{ kind: string; status: string; doneById: string | null; sourceKey: string }>('SELECT kind, status, "doneById", "sourceKey" FROM "PartnerTask" WHERE "recordId" = $1', [requestId])
const system = () => callerFor(h.database, systemContext(tenant, newId()))
const log = { info() {}, warn() {}, error() {} } as never
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex')

async function photoOf(recordType: string, recordId: string, name: string): Promise<string> {
  const made = await storeGeneratedFile(h.files, system(), { companyId: companyA, recordType, recordId, kind: 'PHOTO', originalName: name, contentType: 'image/png', body: PNG })
  return made.id
}

async function partnerPerson(email: string, partyId: string, roleKeys: string[]): Promise<string> {
  const id = newId()
  await h.database.withScope({ audience: 'office', tenantId: tenant, actorId: newId() }, async (client) => {
    await client.user.create({ data: { id, email, displayName: email.split('@')[0]!.replace('.', ' '), locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind: 'CUSTOMER' }, select: { id: true } })
    for (const roleKey of roleKeys) {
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

async function officeBrowser(seedTenant: TestTenant, email: string, role: string): Promise<Browser> {
  const user = await addUser(h, seedTenant, { email, role })
  const browser = new Browser(h.app)
  expect((await browser.signIn(NS, user.email, user.password)).status).toBe(200)
  await enrolTotp(h, browser)
  return browser
}

const lastMail = (template: string, to: string) => h.ses.mails.filter((mail) => mail.templateKey === template && mail.to.includes(to)).at(-1)

beforeAll(async () => {
  h = await startHarness('approvals_out')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  capa = await seedCapa({ db: h.database, namespace: NS })
  pricing = await seedPricing({ db: h.database, namespace: NS })
  production = await seedProduction({ db: h.database, namespace: NS })
  await seedSafety({ db: h.database, namespace: NS })
  await seedNumbering({ db: h.database, namespace: NS })
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: tenant, actorId }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId }))
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1`, [tenant])
  const ses = newId()
  await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'SES', 'ses-ao', 'Mail', 'FAKE', 6000, 1000)`, [ses, tenant])
  for (const kind of ['CONVERSATION', 'NOTIFICATION']) {
    await admin(
      `INSERT INTO "EmailIdentity" (id, "tenantId", "companyId", kind, domain, "fromAddress", "displayName", "displayNamePolicy", "replyDomain", "accountId", "verificationStatus", "dkimStatus", "isDefault")
       SELECT $1, $2, $3, $4::"EmailIdentityKind", 'mail.seed-a.example.com', $5, 'Seed A', 'COMPANY', 'reply.seed-a.example.com', $6, 'SUCCESS', 'SUCCESS', true
       WHERE NOT EXISTS (SELECT 1 FROM "EmailIdentity" WHERE "tenantId" = $2 AND "companyId" = $3 AND kind = $4::"EmailIdentityKind" AND "isDefault")`,
      [newId(), tenant, companyA, kind, kind === 'CONVERSATION' ? 'vendite@mail.seed-a.example.com' : 'avvisi@mail.seed-a.example.com', ses],
    )
  }
  const seedTenant: TestTenant = { id: tenant, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
  await portalWorld(h, seedTenant)
  await h.database.withScope({ audience: 'office', tenantId: tenant, actorId }, async (client) => {
    const settings = await client.portalSettings.findFirst({ where: { partyId: P1 }, select: { id: true } })
    if (settings) await client.portalSettings.update({ where: { id: settings.id }, data: { portalOn: true }, select: { id: true } })
    else await client.portalSettings.create({ data: { id: P1, partyId: P1, portalOn: true }, select: { id: true } })
  })
  await partnerPerson(people.quality, P1, ['customer-quality', 'partner-approve'])
  await partnerPerson(people.viewer, P1, ['customer-viewer'])
  owner = await officeBrowser(seedTenant, people.owner, 'owner')
  manager = await officeBrowser(seedTenant, people.manager, 'production_manager')
  freshGuard(h)
  quality = await signedIn(people.quality)
  viewer = await signedIn(people.viewer)
}, 300_000)

afterAll(async () => {
  await h?.close()
})

describe('a sample asked on an order, answered by link with changes and a marked photo (COL-064)', () => {
  let requestId = ''
  let token = ''
  let photoCopy = ''

  it('the office asks: the request, its APPROVAL link, the partner\'s APPROVE task and the mail, in one command', async () => {
    const photo = await photoOf('SalesOrder', pricing.money.sales.orderId, 'Made-up sample front.png')
    // As an upload leaves its row (the row itself never changes afterwards): somebody of the office put it there, by hand.
    await admin('SET session_replication_role = replica')
    await admin(`UPDATE "StoredFile" SET "createdById" = (SELECT id FROM "User" WHERE "tenantId" = $2 AND audience = 'OFFICE' LIMIT 1), "createdAt" = "createdAt" - interval '4 seconds' WHERE id = $1`, [photo, tenant])
    await admin('SET session_replication_role = DEFAULT')
    const refused = await as(owner, 'POST', '/approvals-out', { kind: 'SAMPLE', recordType: 'SalesOrder', recordId: pricing.money.sales.orderId, email: BRAND_QA, question: 'Approve the stitching of the sample.', send: true, language: 'en' }, 400)
    expect(pathsOf(refused)).toEqual(['body/fileIds'])
    const made = await as(owner, 'POST', '/approvals-out', { kind: 'SAMPLE', recordType: 'SalesOrder', recordId: pricing.money.sales.orderId, email: BRAND_QA, question: 'Approve the stitching of the sample.', fileIds: [photo], send: true, language: 'en' }, 201)
    expect(made).toMatchObject({ url: null, delivery: 'SENT', request: { kind: 'SAMPLE', status: 'OPEN', record: { type: 'SalesOrder', words: { it: expect.any(String), en: expect.any(String) } }, party: { id: P1 } } })
    // B-W2b-F16: codes and the record's words; no English-only kind, state or due words.
    for (const field of ['kindName', 'stateWords', 'dueWords']) expect(made.request).not.toHaveProperty(field)
    requestId = made.request.id
    expect(made.request.files).toHaveLength(1)
    photoCopy = made.request.files[0].id
    const copy = await one('SELECT "recordType", "recordId", visibility::text[] AS visibility, "partyId", "sourceFileId" FROM "StoredFile" WHERE id = $1', [photoCopy])
    expect(copy).toEqual({ recordType: 'ApprovalRequest', recordId: requestId, visibility: ['OFFICE', 'PARTNER', 'LINK'], partyId: P1, sourceFileId: photo })
    expect(await taskOf(requestId)).toMatchObject({ kind: 'APPROVE', status: 'OPEN', sourceKey: `ApprovalRequest:${requestId}` })
    const link = await one('SELECT purpose, "recordType", "maxUses", email FROM "OneOffLink" WHERE "recordId" = $1', [requestId])
    expect(link).toEqual({ purpose: 'APPROVAL', recordType: 'ApprovalRequest', maxUses: 1, email: BRAND_QA })
    const mail = lastMail('approvals.request', BRAND_QA)!
    expect(textOf(mail.raw)).toContain('Approve the stitching of the sample.')
    token = tokenOf(textOf(mail.raw))
    expect((await eventsOf(requestId)).map((event) => event.type)).toContain('approval_request.asked')
    // REFUSED: a second open request of the same kind on the record; a person who may only see approvals.
    await as(owner, 'POST', '/approvals-out', { kind: 'SAMPLE', recordType: 'SalesOrder', recordId: pricing.money.sales.orderId, email: BRAND_QA, question: 'Again.', fileIds: [photo], send: false }, 409)
    await as(manager, 'POST', '/approvals-out', { kind: 'SAMPLE', recordType: 'SalesOrder', recordId: pricing.money.sales.orderId, email: BRAND_QA, question: 'Again.', fileIds: [photo], send: false }, 403)
  })

  it('the link shows what we ask, the photo, and what may be answered; opening uses nothing', async () => {
    const page = await viaLink(token, 'GET', '/link/approval?language=en')
    expect(page.request).toMatchObject({ kind: 'SAMPLE', question: 'Approve the stitching of the sample.', status: 'OPEN', from: { companyName: expect.any(String) } })
    // B-W2b-F16: a sample on an order is named by the order's number, the same in both languages (`label` keeps the English).
    expect(page.request.words.it).toBe(page.request.words.en)
    expect(page.request.label).toBe(page.request.words.en)
    for (const field of ['kindName', 'stateWords', 'dueWords']) expect(page.request).not.toHaveProperty(field)
    expect(page.files.map((file: Json) => file.id)).toEqual([photoCopy])
    expect(page.may).toEqual({ answer: true, withChanges: true, held: null })
    expect(page.content.revisedOrder).toBeNull()
    expect(page.link.usesLeft).toBe(1)
  })

  it('a file with prices on a link: the link holds the price right, so the page names it and it opens; nothing is said to be missing', async () => {
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "StoredFile" SET priced = true WHERE id = '${photoCopy}'; COMMIT;`)
    const page = await viaLink(token, 'GET', '/link/approval?language=en')
    expect(page).toMatchObject({ moreFiles: 0, files: [{ id: photoCopy }] })
    expect((await viaLink(token, 'GET', `/files/${photoCopy}`)).file?.id ?? photoCopy).toBe(photoCopy)
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "StoredFile" SET priced = false WHERE id = '${photoCopy}'; COMMIT;`)
  })

  it('REFUSED in words: changes without saying which; the answer then signs, marks the photo and closes the link', async () => {
    const empty = await viaLink(token, 'POST', '/link/approval/approve?language=en', { decision: 'APPROVED_WITH_CHANGES', answer: '', typedName: 'Anna Demo' }, 400)
    expect(pathsOf(empty)).toEqual(['body/answer'])
    // The yes of a page that showed other files is none.
    await viaLink(token, 'POST', '/link/approval/approve?language=en', { decision: 'APPROVED', typedName: 'Anna Demo', files: [newId()] }, 409)
    const answered = await viaLink(token, 'POST', '/link/approval/approve?language=en', { decision: 'APPROVED_WITH_CHANGES', answer: 'Darker thread on the collar.', typedName: 'Anna Demo', files: [photoCopy], markup: { fileId: photoCopy, page: null, shapes: [ARROW], note: 'Here.' } })
    expect(answered.request.decided).toMatch(/^Approved with changes — signed by Anna Demo at /)
    expect(answered.may.answer).toBe(false)
    expect(answered.receipt).toBe('SENT')
    const row = await one('SELECT status, answer, "typedName", "markupFileId", "answeredByUserId", "answeredViaLinkId" IS NOT NULL AS "byLink", "answerRequestId" IS NOT NULL AS "evidence", "answerIpHash" IS NOT NULL AS "ip" FROM "ApprovalRequest" WHERE id = $1', [requestId])
    expect(row).toEqual({ status: 'APPROVED_WITH_CHANGES', answer: 'Darker thread on the collar.', typedName: 'Anna Demo', markupFileId: photoCopy, answeredByUserId: null, byLink: true, evidence: true, ip: true })
    expect(await one('SELECT action, "typedName" FROM "LinkEvidence" WHERE "linkId" = (SELECT id FROM "OneOffLink" WHERE "recordId" = $1)', [requestId])).toEqual({ action: 'APPROVED', typedName: 'Anna Demo' })
    expect(await one('SELECT "partyId", "createdById", note, page FROM "FileMarkup" WHERE "fileId" = $1', [photoCopy])).toEqual({ partyId: P1, createdById: null, note: 'Here.', page: null })
    expect(await taskOf(requestId)).toMatchObject({ status: 'DONE', doneById: null })
    // The office's side: the order's thread keeps the partner's own signed message, the receipt went to the address.
    const message = await one(`SELECT m.direction, m."authorName", m."bodyText" FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordType" = 'SalesOrder' AND t."recordId" = $1 ORDER BY m."createdAt" DESC LIMIT 1`, [pricing.money.sales.orderId])
    expect(message).toMatchObject({ direction: 'INBOUND', authorName: 'Anna Demo' })
    expect(message.bodyText).toContain('Darker thread on the collar.')
    // The marked picture by the name the customer reads, never the one it was uploaded with.
    expect(message.bodyText).toMatch(/\nMarked on the photo: Photo 1( of your order \d+)?\.png$/)
    expect(textOf(lastMail('approvals.receipt', BRAND_QA)!.raw)).toContain('Your words: Darker thread on the collar.')
    // ---- fix-pr-10 (B-TH-303): the receipt and the answer on the order's thread (the customer's own) name the customer's OWN order
    // number (the seed's order may have none yet: "—"), never the office's series; the revision words of a revised order stay.
    const order = await one<{ number: string; customerSeq: number | null }>('SELECT number, "customerSeq" FROM "SalesOrder" WHERE id = $1', [pricing.money.sales.orderId])
    const mine = order.customerSeq === null ? '—' : `#${order.customerSeq}`
    const named = order.customerSeq === null ? '—' : `your order ${order.customerSeq}`
    const receipt = textOf(lastMail('approvals.receipt', BRAND_QA)!.raw)
    expect(receipt).toContain(`we received your answer on sample, ${named}, for `)
    expect(receipt).not.toContain(order.number)
    const subject = await one<{ subject: string }>(`SELECT subject FROM "EmailOutbound" WHERE "templateKey" = 'approvals.receipt' AND "recordId" = $1`, [requestId])
    expect(subject.subject).toBe(`Your answer: sample, ${named.replace(/^your /, '')}`)
    expect(message.bodyText.split('\n')[0]).toBe(`Sample · ${mine}`)
    expect(message.bodyText).not.toContain(order.number)
    // ---- end fix-pr-10
    expect(await admin(`SELECT 1 FROM "AuditLog" WHERE action = 'approvalsOut.settle' AND "recordId" = $1`, [requestId])).toHaveLength(1)
    expect((await eventsOf(requestId)).find((event) => event.type === 'approval_request.answered')!.payload).toMatchObject({ status: 'APPROVED_WITH_CHANGES', via: 'LINK', markedUp: true })
    // One answer per request: the link opens nothing any more.
    await viaLink(token, 'GET', '/link/approval', undefined, 404)
    const office = await as(owner, 'GET', `/approvals-out/${requestId}`)
    expect(office.request.answer).toMatchObject({ typedName: 'Anna Demo', via: 'LINK', markup: { fileId: photoCopy, note: 'Here.' } })
  })
})

describe('the customer\'s concession answered in the portal (QHS-085; AP1:01)', () => {
  let requestId = ''

  it('asked on the NCR\'s concession: the concession names the request; a viewer reads it but cannot answer', async () => {
    const made = await as(owner, 'POST', '/approvals-out', { kind: 'CONCESSION', recordType: 'NcrConcession', recordId: capa.concessionId, question: 'Accept the shade, slightly darker (ΔE 1.8)?', send: false }, 201)
    requestId = made.request.id
    expect(made.url).toContain('#token=')
    expect(await one('SELECT "approvalRequestId" FROM "NcrConcession" WHERE id = $1', [capa.concessionId])).toEqual({ approvalRequestId: requestId })
    const list = await as(viewer, 'GET', '/portal/approvals')
    expect(list.items.map((item: Json) => item.id)).toContain(requestId)
    // B-W2b-F16: the concession in both languages, the kind and state as codes.
    const item = list.items.find((entry: Json) => entry.id === requestId)
    // fix-pr-10 (B-TH-303): the concession as its task reads it, never the office's NCR number.
    expect(item).toMatchObject({ kind: 'CONCESSION', status: 'OPEN', words: { it: expect.stringMatching(/^concessione \d+$/), en: expect.stringMatching(/^concession \d+$/) } })
    for (const field of ['kindName', 'stateWords', 'dueWords', 'label']) expect(item).not.toHaveProperty(field)
    // ---- fix-pr-10: the customer's OWN number of the order its work order makes, never the office's NCR number, nor the NCR's title
    // (ours: it may name a person, a supplier, a lot or another customer). The seed's asked concession is of a material NCR (no work order): for these reads it names
    // WO-0001, which makes P1's order (its own number, or "—" while the order has none), and none of it again after.
    const ncr = await one<{ number: string; title: string }>('SELECT number, title FROM "Nonconformance" WHERE id = $1', [capa.ncrId])
    const orders = await admin<{ seq: number | null; number: string }>(
      `SELECT DISTINCT so."customerSeq" AS seq, so.number FROM "WorkOrderSize" c JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" JOIN "SalesOrder" so ON so.id = l."orderId" WHERE c."workOrderId" = $1 AND c."partyId" = $2`,
      [production.workOrderId, P1],
    )
    expect(orders.length).toBeGreaterThan(0)
    const ownOrders = [...new Set(orders.map((row) => (row.seq === null ? '—' : `#${row.seq}`)))].sort().join(', ')
    const ncrWorkOrder = async (workOrderId: string | null) => {
      await h.db.admin.query('BEGIN')
      try {
        await h.db.admin.query('SET LOCAL session_replication_role = replica')
        await h.db.admin.query('UPDATE "Nonconformance" SET "workOrderId" = $2 WHERE id = $1', [capa.ncrId, workOrderId])
        await h.db.admin.query('COMMIT')
      } catch (error) {
        await h.db.admin.query('ROLLBACK')
        throw error
      }
    }
    const ref = { id: requestId, companyId: '', kind: 'CONCESSION' as const, recordType: 'NcrConcession', recordId: capa.concessionId, partyId: P1, status: 'OPEN', answer: null, typedName: null, answeredAt: null }
    await ncrWorkOrder(production.workOrderId)
    let page: Json
    let italian: Awaited<ReturnType<typeof CONCESSION_ADAPTER.content>>
    try {
      page = await as(viewer, 'GET', `/portal/approvals/${requestId}`)
      italian = await h.database.withScope({ audience: 'office', tenantId: tenant, actorId: newId() }, (client) => CONCESSION_ADAPTER.content(client as never, ref, 'it'))
    } finally {
      await ncrWorkOrder(null)
    }
    expect(page.may.answer).toBe(false)
    expect(page.content.facts).toEqual([
      { label: 'Your order', value: ownOrders },
      expect.objectContaining({ label: 'The deviation' }),
      expect.objectContaining({ label: 'What we propose' }),
    ])
    expect(italian.facts.map((fact) => fact.label)).toEqual(['Il vostro ordine', 'La deviazione', 'Cosa proponiamo'])
    for (const read of [list, page, italian]) {
      expect(JSON.stringify(read)).not.toContain(ncr.number)
      expect(JSON.stringify(read)).not.toContain(ncr.title)
      for (const order of orders) expect(JSON.stringify(read)).not.toContain(order.number)
    }
    // ---- end fix-pr-10
    await as(viewer, 'POST', `/portal/approvals/${requestId}/answer`, { decision: 'APPROVED', typedName: 'Vera Viewer', version: page.request.version }, 403)
    await as(owner, 'POST', '/approvals-out', { kind: 'CONCESSION', recordType: 'NcrConcession', recordId: capa.concessionId, question: 'Again.', send: false }, 409)
  })

  it('the quality person refuses with words: the concession REFUSED by the customer (recordedById null), the request done', async () => {
    const page = await as(quality, 'GET', `/portal/approvals/${requestId}`)
    expect(page.may).toEqual({ answer: true, withChanges: true, held: null })
    const noWords = await as(quality, 'POST', `/portal/approvals/${requestId}/answer`, { decision: 'REFUSED', answer: ' ', typedName: 'Quinta Quality', version: page.request.version }, 400)
    expect(pathsOf(noWords)).toEqual(['body/answer'])
    await as(quality, 'POST', `/portal/approvals/${requestId}/answer`, { decision: 'REFUSED', answer: 'Too dark for our riders.', typedName: 'Quinta Quality', version: page.request.version + 5 }, 409)
    const answered = await as(quality, 'POST', `/portal/approvals/${requestId}/answer`, { decision: 'REFUSED', answer: 'Too dark for our riders.', typedName: 'Quinta Quality', version: page.request.version })
    expect(answered.request).toMatchObject({ status: 'REFUSED', answer: { typedName: 'Quinta Quality', words: 'Too dark for our riders.' } })
    expect(await one('SELECT status, answer, "answeredBy", "recordedById" FROM "NcrConcession" WHERE id = $1', [capa.concessionId])).toEqual({ status: 'REFUSED', answer: 'Too dark for our riders.', answeredBy: 'Quinta Quality', recordedById: null })
    const row = await one<{ answeredByUserId: string | null; viaLink: string | null }>('SELECT "answeredByUserId", "answeredViaLinkId" AS "viaLink" FROM "ApprovalRequest" WHERE id = $1', [requestId])
    expect(row.answeredByUserId).not.toBeNull()
    expect(row.viaLink).toBeNull()
    expect((await taskOf(requestId)).status).toBe('DONE')
    expect((await eventsOf(capa.ncrId)).map((event) => event.type)).toContain('ncr.changed')
    // The NCR's thread keeps it (an internal note when the thread is not the customer's).
    expect(await admin(`SELECT 1 FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordType" = 'Nonconformance' AND t."recordId" = $1 AND m."bodyText" LIKE '%Too dark for our riders.%'`, [capa.ncrId])).toHaveLength(1)
  })
})

describe('a revised order re-confirmed by the customer (SAL-222)', () => {
  it('REFUSED: an amendment saved without asking the customer needs no re-acceptance', async () => {
    const refused = await as(owner, 'POST', '/approvals-out', { kind: 'REVISED_ORDER', recordType: 'SalesOrderAmendment', recordId: pricing.amendmentId, question: 'Confirm the new date.', send: false }, 409)
    // B-OL-005 (order lines plan D3): the office's choice, in words.
    expect(refused.error.message).toMatch(/was saved without asking the customer to accept it again/)
  })

  it('an amendment that moves the net total: the customer reads it line by line with its prices and accepts; the wait clears', async () => {
    const order = (await as(owner, 'GET', `/sales/orders/${pricing.money.sales.orderId}`)).order
    const line = order.lines[0]
    const sizes = line.sizes.map((size: Json, index: number) => ({ size: size.size, quantity: size.quantity + (index === 0 ? 1 : 0) }))
    const amended = await as(owner, 'POST', `/sales/orders/${order.id}/amendments`, { version: order.version, reason: 'One more jacket, as the customer asked by phone.', lines: order.lines.map((entry: Json) => (entry.id === line.id ? { id: entry.id, sizes } : { id: entry.id })) }, 201)
    expect(amended.amendment.reacceptance).toBe('NEEDED')
    const made = await as(owner, 'POST', '/approvals-out', { kind: 'REVISED_ORDER', recordType: 'SalesOrderAmendment', recordId: amended.amendment.id, question: 'Please confirm the order as revised.', send: false }, 201)
    expect(await taskOf(made.request.id)).toMatchObject({ kind: 'RECONFIRM_ORDER', status: 'OPEN' })
    const token = tokenOf(made.url)
    const page = await viaLink(token, 'GET', '/link/approval?language=en')
    expect(page.may.withChanges).toBe(false)
    // B-W2b-F16: the revision in both languages (the page shows the reader's; Italian no longer reads "revision").
    // F-PR-16 (B-TH-303's rule): the customer reads its own order number (the seed's order has none yet: "—"), the office its own.
    const own = await one<{ customerSeq: number | null }>('SELECT "customerSeq" FROM "SalesOrder" WHERE id = $1', [order.id])
    const mine = own.customerSeq === null ? '—' : `#${own.customerSeq}`
    expect(page.request.words).toEqual({ it: `${mine} · versione ${amended.amendment.revision}`, en: `${mine} · version ${amended.amendment.revision}` })
    expect(JSON.stringify(page)).not.toContain(order.number)
    const office = await as(owner, 'GET', `/approvals-out/${made.request.id}`)
    expect(office.request.record).toEqual({ type: 'SalesOrderAmendment', id: amended.amendment.id, words: { it: `${order.number} · versione ${amended.amendment.revision}`, en: `${order.number} · version ${amended.amendment.revision}` } })
    expect(page.content.revisedOrder).toMatchObject({ orderNumber: mine, revision: amended.amendment.revision })
    expect(page.content.revisedOrder.netAmountAfter).toBeGreaterThan(page.content.revisedOrder.netAmountBefore)
    expect(page.content.revisedOrder.lines[0]).toMatchObject({ change: 'CHANGED', style: { code: expect.any(String) } })
    const changes = await viaLink(token, 'POST', '/link/approval/approve', { decision: 'APPROVED_WITH_CHANGES', answer: 'one more', typedName: 'Paolo Demo' }, 400)
    expect(pathsOf(changes)).toEqual(['body/decision'])
    expect((await one('SELECT "reapprovalNeededAt" IS NOT NULL AS waits FROM "SalesOrder" WHERE id = $1', [order.id])).waits).toBe(true)
    await viaLink(token, 'POST', '/link/approval/approve', { decision: 'APPROVED', typedName: 'Paolo Demo' })
    expect(await one('SELECT "reapprovalNeededAt", version FROM "SalesOrder" WHERE id = $1', [order.id])).toMatchObject({ reapprovalNeededAt: null, version: amended.order.version + 1 })
    expect((await taskOf(made.request.id)).status).toBe('DONE')
    expect(await admin(`SELECT 1 FROM "AuditLog" WHERE action = 'sales.reaccepted' AND "recordId" = $1`, [order.id])).toHaveLength(1)
  })
})

describe('a design proof holds the made-to-measure release (SAL-294)', () => {
  it('REFUSED on a line that is not made to measure; a proof waiting holds WO-0002\'s release check in words until withdrawn', async () => {
    const cell = await one<{ id: string; salesOrderLineId: string }>('SELECT id, "salesOrderLineId" FROM "WorkOrderSize" WHERE "workOrderId" = $1 ORDER BY id LIMIT 1', [production.draftWorkOrderId])
    const refused = await as(owner, 'POST', '/approvals-out', { kind: 'PROOF', recordType: 'SalesOrderLine', recordId: cell.salesOrderLineId, email: BRAND_QA, question: 'Check the names.', fileIds: [], send: false }, 409)
    expect(refused.error.message).toMatch(/not made to measure/)
    // A made-to-measure unit of the draft (the line's rider profile on the cell; the API makes no such work order yet) and its proof waiting.
    await admin(`ALTER TABLE "WorkOrderSize" DISABLE TRIGGER USER`)
    await admin(`UPDATE "WorkOrderSize" SET "measurementProfileId" = (SELECT id FROM "MeasurementProfile" WHERE "partyId" = "WorkOrderSize"."partyId" ORDER BY id LIMIT 1) WHERE id = $1`, [cell.id])
    await admin(`ALTER TABLE "WorkOrderSize" ENABLE TRIGGER USER`)
    expect((await one('SELECT "measurementProfileId" IS NOT NULL AS mtm FROM "WorkOrderSize" WHERE id = $1', [cell.id])).mtm).toBe(true)
    const proofId = newId()
    const party = (await one<{ partyId: string; companyId: string }>('SELECT "partyId", "companyId" FROM "SalesOrderLine" WHERE id = $1', [cell.salesOrderLineId]))
    await admin(`INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", "createdAt", "updatedAt") VALUES ($1, $2, $3, 'SalesOrderLine', $4, $5, 'PROOF', 'Check the names on the back.', now() + interval '3 days', now(), now())`, [proofId, tenant, party.companyId, cell.salesOrderLineId, party.partyId])
    const check = await as(owner, 'GET', `/production/work-orders/${production.draftWorkOrderId}/release-check`)
    const holds = check.checks.find((entry: Json) => entry.code === 'HOLDS')
    expect(holds.state).toBe('BLOCKED')
    expect(holds.problems.map((problem: Json) => problem.message).join(' ')).toMatch(/design proof of .* waits for the customer's approval .*The customer's approval of the proof lifts it\./)
    const withdrawn = (await as(owner, 'GET', `/approvals-out/${proofId}`)).request
    await as(owner, 'POST', `/approvals-out/${proofId}/withdraw`, { version: withdrawn.version, reason: 'The rider confirmed by phone.' })
    const again = await as(owner, 'GET', `/production/work-orders/${production.draftWorkOrderId}/release-check`)
    expect(again.checks.find((entry: Json) => entry.code === 'HOLDS').problems.map((problem: Json) => problem.message).join(' ')).not.toMatch(/design proof/)
  })
})

describe('withdrawn and expired requests open nothing', () => {
  it('the office withdraws an open request: WITHDRAWN, the link stops, the task is cancelled; a stale version is refused', async () => {
    const photo = await photoOf('SalesOrder', pricing.money.sales.orderId, 'Made-up colour card.png')
    const made = await as(owner, 'POST', '/approvals-out', { kind: 'COLOUR', recordType: 'SalesOrder', recordId: pricing.money.sales.orderId, email: BRAND_QA, question: 'Approve the red.', fileIds: [photo], send: false }, 201)
    const token = tokenOf(made.url)
    const sent = made.request.files[0].id as string
    await as(quality, 'GET', `/files/${sent}`)
    await as(owner, 'POST', `/approvals-out/${made.request.id}/withdraw`, { version: made.request.version + 1 }, 409)
    const done = await as(owner, 'POST', `/approvals-out/${made.request.id}/withdraw`, { version: made.request.version, reason: 'The customer chose by phone.' })
    expect(done.request).toMatchObject({ status: 'WITHDRAWN', withdrawn: { reason: 'The customer chose by phone.' } })
    expect((await taskOf(made.request.id)).status).toBe('CANCELLED')
    await viaLink(token, 'GET', '/link/approval', undefined, 404)
    // A wall: what was sent by mistake opens for the customer no more, by its id, its look or its download, and no page of theirs names it.
    for (const path of [`/files/${sent}`, `/files/${sent}/preview`, `/files/${sent}/download`]) await as(quality, 'GET', path, undefined, 404)
    const theirs = (await as(quality, 'GET', '/portal/approvals?state=DONE')).items.find((item: Json) => item.id === made.request.id)
    expect(theirs?.files ?? []).toEqual([])
    // The office keeps it, for its history.
    expect(done.request.files.map((file: Json) => file.id)).toEqual([sent])
  })

  it('an answered question: its files are taken back by one press, or by themselves when a design’s next one is asked after a no; the answer stays, and the customer opens nothing of it', async () => {
    const orderId = pricing.money.sales.orderId
    const asks = async (name: string, kind = 'COLOUR') => (await as(owner, 'POST', '/approvals-out', { kind, recordType: 'SalesOrder', recordId: orderId, question: `Made-up: ${name}?`, fileIds: [await photoOf('SalesOrder', orderId, `Made-up ${name}.png`)], send: false }, 201)).request as Json
    const says = (ask: Json, decision: string) => as(quality, 'POST', `/portal/approvals/${ask.id}/answer`, { decision, typedName: 'Made-up Person', version: ask.version, ...(decision === 'REFUSED' ? { answer: 'Made-up: this is not ours.' } : {}) })
    const opens = async (ask: Json) => (await quality.send('GET', `/files/${ask.files[0].id}`)).status
    const now = async (ask: Json) => (await as(owner, 'GET', `/approvals-out/${ask.id}`)).request as Json

    const yes = await asks('orange')
    expect(yes.may.takeFilesBack).toBe(false) // it waits: the whole question is taken back
    await as(owner, 'POST', `/approvals-out/${yes.id}/take-files-back`, { version: yes.version }, 409)
    await says(yes, 'APPROVED')
    expect(await opens(yes)).toBe(200)
    const answered = await now(yes)
    expect(answered.may.takeFilesBack).toBe(true)
    await as(quality, 'POST', `/approvals-out/${yes.id}/take-files-back`, { version: answered.version }, 401) // a door of the office
    const taken = (await as(owner, 'POST', `/approvals-out/${yes.id}/take-files-back`, { version: answered.version })).request
    expect(taken).toMatchObject({ status: 'APPROVED', answer: { typedName: 'Made-up Person' }, files: [{ id: yes.files[0].id }], may: { takeFilesBack: false } })
    expect(await opens(yes)).toBe(404)
    expect(await one(`SELECT "after" FROM "AuditLog" WHERE action = 'partners.approvals.takeFilesBack' AND "recordId" = $1`, [yes.id])).toEqual({ after: { filesTakenBack: 1 } })

    // A second press (a colleague was first): said in words, nothing is written.
    expect((await as(owner, 'POST', `/approvals-out/${yes.id}/take-files-back`, { version: answered.version }, 409)).error).toMatchObject({ message: 'They are back already.', issues: [{ path: 'refusal/BACK_ALREADY' }] })

    // A design's next one takes its place; a colour can be about something else of the same order, so its picture stays with their no.
    for (const [kind, status] of [['ARTWORK', 404], ['COLOUR', 200]] as const) {
      const no = await asks(`${kind} one`, kind)
      await says(no, 'REFUSED')
      expect(await opens(no)).toBe(200)
      const anew = await asks(`${kind} two`, kind)
      expect([await opens(no), await opens(anew)], kind).toEqual([status, 200])
      expect(await now(no)).toMatchObject({ status: 'REFUSED', answer: { words: 'Made-up: this is not ours.' } })
      await as(owner, 'POST', `/approvals-out/${anew.id}/withdraw`, { version: anew.version })
    }
  })

  it('a picture that lies on another customer’s record too: never in silence: who may share files says once that it is right, and the history keeps it', async () => {
    const orderId = pricing.money.sales.orderId
    /** Planted: this seed has the orders of one customer only. */
    const planted = (sql: string) => admin(`BEGIN; SET LOCAL session_replication_role = replica; ${sql}; COMMIT`)
    const other = newId()
    await planted(`INSERT INTO "SalesOrder" SELECT * FROM jsonb_populate_record(NULL::"SalesOrder", (SELECT to_jsonb(o) || jsonb_build_object('id', '${other}', 'number', 'SEED-SO-9099', 'customerSeq', 9099, 'partyId', (SELECT p.id FROM "Party" p WHERE p.id <> o."partyId" LIMIT 1)) FROM "SalesOrder" o WHERE o.id = '${orderId}'))`)
    // Uploaded a second time, so it names no source: only its content is the same.
    const theirs = await photoOf('SalesOrder', other, 'Made-up, on the other order.png')
    const here = await photoOf('SalesOrder', orderId, 'Made-up, picked by mistake.png')
    const body = { kind: 'COLOUR', recordType: 'SalesOrder', recordId: orderId, question: 'Made-up: this one?', fileIds: [here], send: false }
    const refused = await as(owner, 'POST', '/approvals-out', body, 409)
    expect(refused.error.issues).toEqual([expect.objectContaining({ path: 'override/SAME_FILE_KNOWN', words: { en: expect.stringContaining('already'), it: expect.stringContaining('già') } })])
    expect(JSON.stringify(refused)).not.toContain(other)
    const asked = (await as(owner, 'POST', '/approvals-out', { ...body, override: { reason: '', codes: ['SAME_FILE_KNOWN'], ticked: ['SAME_FILE_KNOWN'] } }, 201)).request
    expect(await one(`SELECT after->'overridden'->'ticked' AS ticked, "actorId" IS NOT NULL AS named FROM "AuditLog" WHERE "recordId" = $1 AND after ? 'overridden'`, [asked.id])).toEqual({ ticked: ['SAME_FILE_KNOWN'], named: true })
    await as(owner, 'POST', `/approvals-out/${asked.id}/withdraw`, { version: asked.version })
    await planted(`DELETE FROM "StoredFile" WHERE id = '${theirs}'; DELETE FROM "SalesOrder" WHERE id = '${other}'`) // every picture of this file has the same content
  })

  it('a deleted file of a question changes no more: the question is taken back all the same, and the step for the questions taken back before goes over it', async () => {
    const photos = [await photoOf('SalesOrder', pricing.money.sales.orderId, 'Made-up blue card.png'), await photoOf('SalesOrder', pricing.money.sales.orderId, 'Made-up green card.png')]
    const made = await as(owner, 'POST', '/approvals-out', { kind: 'COLOUR', recordType: 'SalesOrder', recordId: pricing.money.sales.orderId, email: BRAND_QA, question: 'Made-up: blue or green?', fileIds: photos, send: false }, 201)
    const [kept, deleted] = made.request.files.map((file: Json) => file.id as string) as [string, string]
    /** Planted: no door deletes a file of a question today; one could before. */
    const planted = (sql: string) => admin(`BEGIN; SET LOCAL session_replication_role = replica; ${sql}; COMMIT`)
    const shared = () => admin<{ id: string; seen: string; party: string | null }>(`SELECT id::text AS id, array_to_string(visibility, ',') AS seen, "partyId"::text AS party FROM "StoredFile" WHERE id = ANY($1::uuid[])`, [[kept, deleted]]).then((rows) => Object.fromEntries(rows.map((row) => [row.id, [row.seen, row.party === null]])))
    await planted(`UPDATE "StoredFile" SET status = 'DELETED', "deletedAt" = now() WHERE id = '${deleted}'`)
    await as(owner, 'POST', `/approvals-out/${made.request.id}/withdraw`, { version: made.request.version })
    const after = await shared()
    expect(after[kept]).toEqual(['OFFICE', true])
    expect(after[deleted]![1]).toBe(false)
    // As a question that was taken back before the app did this: its file still the customer's, beside the deleted one.
    await planted(`UPDATE "StoredFile" SET visibility = ARRAY['OFFICE', 'PARTNER']::"FileAudience"[], "partyId" = (SELECT "partyId" FROM "ApprovalRequest" WHERE id = '${made.request.id}') WHERE id = '${kept}'`)
    expect((await shared())[kept]).toEqual(['OFFICE,PARTNER', false])
    await admin(readFileSync(fileURLToPath(new URL('../../../../../packages/factory-db/prisma/migrations/202612250710_taken_back_questions_files_guards/migration.sql', import.meta.url)), 'utf8'))
    expect(await shared()).toEqual(after)
  })

  it('owr-ov-a7 (BLOCKS A47): another request while one waits — 409 override/REPLACES_WAITING; with the reason the waiting one is withdrawn in the same step', async () => {
    const photo = await photoOf('SalesOrder', pricing.money.sales.orderId, 'Made-up colour card, second draft.png')
    expect(await one(`SELECT count(*)::int AS open FROM "ApprovalRequest" WHERE kind = 'COLOUR' AND "recordId" = $1 AND status = 'OPEN'`, [pricing.money.sales.orderId])).toEqual({ open: 0 })
    const firstBody = { kind: 'COLOUR', recordType: 'SalesOrder', recordId: pricing.money.sales.orderId, email: BRAND_QA, question: 'Approve the blue.', fileIds: [photo], send: false }
    const firstKey = key()
    const firstAnswer = await owner.send('POST' as never, '/approvals-out', firstBody, { headers: { 'idempotency-key': firstKey } })
    expect(firstAnswer.status, JSON.stringify(firstAnswer.body)).toBe(201)
    const first = firstAnswer.body as Json
    const firstToken = tokenOf(first.url)
    // owr-s2-mounts (end run 10): the SAME call again (its Idempotency-Key) is no new ask — its receipt answers it, never the warning.
    const repeat = await owner.send('POST' as never, '/approvals-out', firstBody, { headers: { 'idempotency-key': firstKey } })
    expect([repeat.status, (repeat.body as Json).request?.id, (repeat.body as Json).url]).toEqual([201, first.request.id, null])
    // The same key for ANOTHER ask (another question) is no repeat: it meets the warning like any new ask.
    const reused = await owner.send('POST' as never, '/approvals-out', { ...firstBody, question: 'Approve the navy.' }, { headers: { 'idempotency-key': firstKey } })
    expect(reused.status, JSON.stringify(reused.body)).toBe(409)
    expect(pathsOf(reused.body as Json)).toEqual(['override/REPLACES_WAITING'])
    const body = { kind: 'COLOUR', recordType: 'SalesOrder', recordId: pricing.money.sales.orderId, email: BRAND_QA, question: 'Approve the darker blue.', fileIds: [photo], send: false }
    // Without the code: the warning, nothing written (the first one still waits, its link still opens).
    const warned = await as(owner, 'POST', '/approvals-out', body, 409)
    expect(pathsOf(warned)).toEqual(['override/REPLACES_WAITING'])
    expect(warned.error.message).toMatch(/waits on this record already: sending this one withdraws it\./)
    expect(await one('SELECT status FROM "ApprovalRequest" WHERE id = $1', [first.request.id])).toEqual({ status: 'OPEN' })
    await viaLink(firstToken, 'GET', '/link/approval?language=en')
    // A reason too short is the kit's own refusal (400).
    await as(owner, 'POST', '/approvals-out', { ...body, override: { reason: 'x', codes: ['REPLACES_WAITING'] } }, 400)
    // With the reason: the first WITHDRAWN with it (its link stops, its task is cancelled, the event), the new one OPEN.
    const reason = 'A new draft came from the designer.'
    const second = await as(owner, 'POST', '/approvals-out', { ...body, override: { reason, codes: ['REPLACES_WAITING'] } }, 201)
    expect(second.request).toMatchObject({ status: 'OPEN', kind: 'COLOUR' })
    expect(await one('SELECT status, "withdrawReason", "withdrawnById" IS NOT NULL AS "by" FROM "ApprovalRequest" WHERE id = $1', [first.request.id])).toEqual({ status: 'WITHDRAWN', withdrawReason: reason, by: true })
    expect((await taskOf(first.request.id)).status).toBe('CANCELLED')
    await viaLink(firstToken, 'GET', '/link/approval', undefined, 404)
    expect((await eventsOf(first.request.id)).map((event) => event.type)).toContain('approval_request.withdrawn')
    const audit = await admin<{ overridden: Json | null; reason: string | null }>(`SELECT after->'overridden' AS overridden, reason FROM "AuditLog" WHERE "recordType" = 'ApprovalRequest' AND "recordId" = $1 AND after->>'status' = 'WITHDRAWN'`, [first.request.id])
    expect(audit).toEqual([{ overridden: { codes: ['REPLACES_WAITING'], reason }, reason }])
    // Clean: the second one is withdrawn as before (the office's own Withdraw).
    await as(owner, 'POST', `/approvals-out/${second.request.id}/withdraw`, { version: second.request.version })
  })

  it('owr-ov-a7 (BLOCKS A50): the due day is a reminder — the sweep expires nothing; past it the link still opens and the answer is taken, marked late; an expired one stays closed', async () => {
    const photo = await photoOf('SalesOrder', pricing.money.sales.orderId, 'Made-up leather swatch.png')
    const made = await as(owner, 'POST', '/approvals-out', { kind: 'LEATHER', recordType: 'SalesOrder', recordId: pricing.money.sales.orderId, email: BRAND_QA, question: 'Approve the grain.', fileIds: [photo], send: false }, 201)
    const token = tokenOf(made.url)
    // The link outlives the due day (the APPROVAL link's longest life).
    expect(await one('SELECT l."expiresAt" > r."dueAt" AS outlives FROM "OneOffLink" l JOIN "ApprovalRequest" r ON r.id = l."recordId" WHERE r.id = $1', [made.request.id])).toEqual({ outlives: true })
    // Asked two hours ago, due an hour ago (the guard keeps when it was asked, so it is set aside for this one update).
    await admin(`ALTER TABLE "ApprovalRequest" DISABLE TRIGGER USER`)
    await admin(`UPDATE "ApprovalRequest" SET "createdAt" = now() - interval '2 hours', "dueAt" = now() - interval '1 hour' WHERE id = $1`, [made.request.id])
    await admin(`ALTER TABLE "ApprovalRequest" ENABLE TRIGGER USER`)
    await sweepApprovals({ database: h.database, log, clock: h.clock })
    expect(await one('SELECT status FROM "ApprovalRequest" WHERE id = $1', [made.request.id])).toEqual({ status: 'OPEN' })
    expect((await taskOf(made.request.id)).status).not.toBe('CANCELLED')
    expect((await eventsOf(made.request.id)).map((event) => event.type)).not.toContain('approval_request.expired')
    const page = await viaLink(token, 'GET', '/link/approval?language=en')
    expect(page.may.answer).toBe(true)
    await viaLink(token, 'POST', '/link/approval/approve?language=en', { decision: 'APPROVED', typedName: 'Anna Demo' })
    expect(await one('SELECT status FROM "ApprovalRequest" WHERE id = $1', [made.request.id])).toEqual({ status: 'APPROVED' })
    expect(await one(`SELECT after->>'late' AS late FROM "AuditLog" WHERE "recordType" = 'ApprovalRequest' AND "recordId" = $1 AND action = 'approvalsOut.answer' AND after->>'status' = 'APPROVED'`, [made.request.id])).toEqual({ late: 'true' })
    expect((await as(owner, 'GET', `/approvals-out/${made.request.id}`)).request.answer).toMatchObject({ late: true })
    // A request expired before (EXPIRED never changes again) stays closed: its answer is refused in words.
    const old = await as(owner, 'POST', '/approvals-out', { kind: 'LEATHER', recordType: 'SalesOrder', recordId: pricing.money.sales.orderId, email: BRAND_QA, question: 'Approve the other grain.', fileIds: [photo], send: false }, 201)
    await admin(`ALTER TABLE "ApprovalRequest" DISABLE TRIGGER USER`)
    await admin(`UPDATE "ApprovalRequest" SET status = 'EXPIRED', "createdAt" = now() - interval '2 hours', "dueAt" = now() - interval '1 hour' WHERE id = $1`, [old.request.id])
    await admin(`ALTER TABLE "ApprovalRequest" ENABLE TRIGGER USER`)
    const late = await viaLink(tokenOf(old.url), 'POST', '/link/approval/approve?language=en', { decision: 'APPROVED', typedName: 'Anna Demo' }, 409)
    expect(late.error.message).toMatch(/The time to answer has passed/)
  })
})

describe('outside signers of a DVR version (AP1:02)', () => {
  it('REFUSED while no outside signer with a party still signs the version', async () => {
    const version = await admin<{ id: string }>(`SELECT id FROM "RiskAssessmentVersion" WHERE "tenantId" = $1 AND status = 'AWAITING_SIGNATURES' LIMIT 1`, [tenant])
    expect(version).toHaveLength(1)
    const refused = await as(owner, 'POST', '/approvals-out', { kind: 'SIGNATURE', recordType: 'RiskAssessmentVersion', recordId: version[0]!.id, email: BRAND_QA, question: 'Sign the new version.', send: false }, 409)
    expect(refused.error.message).toMatch(/outside signer/)
  })
})

describe('office approvals by e-mail (PLT-089)', () => {
  it('a person who turned it on gets one mail per new approval, each link opening only for them after the sign-in', async () => {
    expect((await as(owner, 'GET', '/approvals/mail-me')).on).toBe(false)
    expect((await as(owner, 'PUT', '/approvals/mail-me', { on: true })).on).toBe(true)
    const ownerId = (await one<{ id: string }>('SELECT id FROM "User" WHERE email = $1', [people.owner])).id
    const notificationId = newId()
    await admin(
      `INSERT INTO "Notification" (id, "tenantId", "userId", "companyId", category, "eventType", "eventId", "recordType", "recordId", "recordLabel", anchor, "messageKey", params, "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, 'APPROVAL', 'quote.approval_requested', $5, 'Quote', $6, 'Q-2026-0142', 'approval:x', 'notifications.approval.quote_requested', '{}', $7, $7)`,
      [notificationId, tenant, ownerId, companyA, newId(), newId(), h.clock.now()],
    )
    const first = await mailOfficeApprovals({ database: h.database, log, cookieSecret: LOCAL_COOKIE_SECRET, clock: h.clock })
    expect(first).toEqual({ people: 1, sent: 1, failed: 0 })
    const text = textOf(lastMail('approvals.office', people.owner)!.raw)
    expect(text).toContain('Q-2026-0142')
    const mailedKey = decodeURIComponent(/#key=(\S+)/.exec(text)![1]!)
    expect((await mailOfficeApprovals({ database: h.database, log, cookieSecret: LOCAL_COOKIE_SECRET, clock: h.clock })).people).toBe(0)
    expect(await one('SELECT channel, outcome FROM "NotificationDelivery" WHERE "notificationId" = $1', [notificationId])).toEqual({ channel: 'EMAIL', outcome: 'SENT' })
    const opened = await as(owner, 'POST', '/approvals/mail-open', { key: mailedKey })
    expect(opened).toMatchObject({ record: { type: 'Quote', label: 'Q-2026-0142' }, anchor: 'approval:x', waiting: true })
    // A forwarded mail opens nothing for anybody else; a forged key neither.
    await as(manager, 'POST', '/approvals/mail-open', { key: mailedKey }, 404)
    await as(owner, 'POST', '/approvals/mail-open', { key: `${mailedKey.slice(0, -2)}AA` }, 404)
  })
})

// ---- F-PR-16 (the browser walk; B-TH-303's rule, the same as the party's tasks: platform/portal/tasks/partner-label.ts) ----------
describe('F-PR-16 — the customer reads its own order and quote numbers, never the office series (portal and link); the office its own', () => {
  const OFFICE_SERIES = /\b(?:SEED-)?(?:SO|QT|QU|Q)-\d/

  it('an artwork asked on an order and on a quote: the portal list, the portal page and the link page say "#<its own number>"', async () => {
    const orderId = pricing.money.sales.orderId
    const quoteId = pricing.money.sales.quoteId
    // The customer's own numbers are given by the database once (never set here).
    const order = await one<{ number: string; customerSeq: number }>('SELECT number, "customerSeq" FROM "SalesOrder" WHERE id = $1', [orderId])
    const quote = await one<{ number: string; customerSeq: number }>('SELECT number, "customerSeq" FROM "Quote" WHERE id = $1', [quoteId])
    expect(order.customerSeq).toBeGreaterThan(0)
    expect(quote.customerSeq).toBeGreaterThan(0)
    for (const [recordType, recordId, office, mine] of [['SalesOrder', orderId, order.number, `#${order.customerSeq}`], ['Quote', quoteId, quote.number, `#${quote.customerSeq}`]] as const) {
      const photo = await photoOf(recordType, recordId, `Made-up artwork ${recordType}.png`)
      // gh-s1-walk2-order (E16, S5's walk 2): the question names the office's number, as the order page's "Send the design for approval"
      // writes it (order-record-flow design.question) — the customer reads it with its own number on every door and in the mail.
      const made = await as(owner, 'POST', '/approvals-out', { kind: 'ARTWORK', recordType, recordId, email: BRAND_QA, question: `Please approve the design of ${office}.`, fileIds: [photo], send: true, language: 'en' }, 201)
      const id = made.request.id as string
      const asked = `Please approve the design of ${mine}.`
      // The office reads the office's number.
      expect(made.request.record.words).toEqual({ it: office, en: office })
      const officeRead = (await as(owner, 'GET', `/approvals-out/${id}`)).request
      expect(officeRead.record.words).toEqual({ it: office, en: office })
      expect(officeRead.question).toBe(`Please approve the design of ${office}.`)
      // gh-s1-walk2-order (E16): the request mail — its subject and its text — names the customer's own number, never the office's.
      const mailed = lastMail('approvals.request', BRAND_QA)!
      const subject = await one<{ subject: string }>(`SELECT subject FROM "EmailOutbound" WHERE "templateKey" = 'approvals.request' AND "recordId" = (SELECT id FROM "OneOffLink" WHERE "recordId" = $1 AND purpose = 'APPROVAL')`, [id])
      expect(subject.subject, recordType).toMatch(new RegExp(recordType === 'Quote' ? `, quote ${quote.customerSeq}$` : `, order ${order.customerSeq}$`))
      expect(subject.subject, recordType).not.toContain(office)
      expect(textOf(mailed.raw), recordType).toContain(asked)
      expect(textOf(mailed.raw), recordType).not.toContain(office)
      // The portal: the list and the page.
      const listed = (await as(quality, 'GET', '/portal/approvals?state=OPEN')).items.find((item: Json) => item.id === id)
      expect(listed?.words, recordType).toEqual({ it: mine, en: mine })
      const page = await as(quality, 'GET', `/portal/approvals/${id}`)
      expect(page.request.words, recordType).toEqual({ it: mine, en: mine })
      expect(page.request.label, recordType).toBe(mine)
      // The APPROVAL link (one use; opening uses nothing).
      const link = await viaLink(tokenOf(textOf(mailed.raw)), 'GET', '/link/approval?language=en')
      expect(link.request.id).toBe(id)
      expect(link.request.words, recordType).toEqual({ it: mine, en: mine })
      // gh-s1-walk2-order (E16): what we ask, on the list, the portal page and the link page.
      for (const [where, question] of [['list', listed?.question], ['portal', page.request.question], ['link', link.request.question]] as const) expect(question, `${recordType} ${where}`).toBe(asked)
      for (const [where, body] of [['list', listed], ['portal', page], ['link', link]] as const) {
        expect(JSON.stringify(body), `${recordType} ${where}`).not.toContain(office)
        expect(JSON.stringify({ words: body.words ?? body.request.words, label: body.request?.label ?? null }), `${recordType} ${where}`).not.toMatch(OFFICE_SERIES)
      }
      await as(owner, 'POST', `/approvals-out/${id}/withdraw`, { version: officeRead.version, reason: 'Made-up: asked again later.' })
    }
  })

  it('a question the app wrote itself: its mail is in the language the ask names, whatever language the question is kept in', async () => {
    const orderId = pricing.money.sales.orderId
    const photo = await photoOf('SalesOrder', orderId, 'Made-up artwork again.png')
    const made = await as(owner, 'POST', '/approvals-out', { kind: 'ARTWORK', recordType: 'SalesOrder', recordId: orderId, email: BRAND_QA, question: revisedQuestion(3, 'it'), fileIds: [photo], send: true, language: 'en' }, 201)
    const mail = textOf(lastMail('approvals.request', BRAND_QA)!.raw)
    expect(mail).toContain(revisedQuestion(3, 'en'))
    expect(mail).not.toContain(revisedQuestion(3, 'it'))
    const { request } = await as(owner, 'GET', `/approvals-out/${made.request.id}`)
    await as(owner, 'POST', `/approvals-out/${request.id}/withdraw`, { version: request.version, reason: 'Made-up: asked again later.' })
  })
})
// ---- end F-PR-16

// ---- pg-s1 S1.4 (the pt- lane's L-1): an approval answered in the portal is never new to the one who answered it — the settle
// writes the answer on the record's conversation in the tenant's system scope and moves the answerer's own mark to it (threads
// reads readOwnMessage); their colleagues still read it as new.
describe('pg-s1 S1.4: the portal person’s own answer never counts as new to them', () => {
  it('an artwork asked on an order and answered in the portal: the answer on its conversation leaves the answerer’s count at 0', async () => {
    const orderId = pricing.money.sales.orderId
    const photo = await photoOf('SalesOrder', orderId, 'Made-up artwork S1.4.png')
    const made = await as(owner, 'POST', '/approvals-out', { kind: 'ARTWORK', recordType: 'SalesOrder', recordId: orderId, email: BRAND_QA, question: 'Approve the artwork (S1.4).', fileIds: [photo], send: true, language: 'en' }, 201)
    const page = await as(quality, 'GET', `/portal/approvals/${made.request.id}`)
    expect(page.may.answer).toBe(true)
    await as(quality, 'POST', `/portal/approvals/${made.request.id}/answer`, { decision: 'APPROVED', typedName: 'Quinta S-one-four', version: page.request.version })
    // The answer, as the customer's own message on a conversation shared with it.
    const answer = await one<{ id: string; threadId: string; recordType: string; recordId: string }>(
      `SELECT m.id::text AS id, m."threadId"::text AS "threadId", t."recordType", t."recordId"::text AS "recordId" FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE m."authorName" = 'Quinta S-one-four' AND m.direction = 'INBOUND' AND m.audience = 'PARTNER'`,
    )
    expect(answer).toBeDefined()
    const record = { recordType: answer.recordType, recordId: answer.recordId }
    expect((await as(quality, 'POST', '/threads/unread', { records: [record] })).counts[0]).toMatchObject({ newCount: 0 })
    const mark = await admin<{ message: string }>('SELECT r."lastReadMessageId"::text AS message FROM "ThreadRead" r JOIN "User" u ON u.id = r."userId" WHERE u.email = $1 AND r."threadId" = $2', [people.quality, answer.threadId])
    expect(mark).toEqual([{ message: answer.id }])
    // Their colleague (nobody moved her mark) reads it as new.
    expect((await as(viewer, 'POST', '/threads/unread', { records: [record] })).counts[0].newCount).toBeGreaterThan(0)
  })
})
// ---- end pg-s1 S1.4

// ---- owb-b8 (the Owner's pick (b) of 2026-11-28; design § 5f "the designer sends the design for approval"): the office designer
// holds partners.approvals.ask and orders.view.own — never partners.approvals.view. It asks an ARTWORK or a PROOF on an order it is
// on (or one of its lines) without the order's write right, and reads only that record's ARTWORK / PROOF requests; every other kind,
// record, read and the withdraw keep today's rule. The designer's wall (factory-domain threads/designer/contact): what the designer sends
// goes to the OFFICE — an office-only note in the order's conversation — and nothing at all to the customer: no request, no task, no link,
// no mail, whatever address or words the call carries. Made-up names only.
describe('owb-b8: the office designer hands a design to the office on an order it is on', () => {
  const orderId = () => pricing.money.sales.orderId
  let designer: Browser
  let designerId = ''
  let photo = ''
  let otherOrderId = ''
  let lineId = ''
  let otherLineId = ''

  beforeAll(async () => {
    const seedTenant: TestTenant = { id: tenant, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
    const user = await addUser(h, seedTenant, { email: 'dora.designer@seed-a.example.com', role: 'designer' })
    designerId = user.id
    designer = new Browser(h.app)
    expect((await designer.signIn(NS, user.email, user.password)).status).toBe(200)
    photo = await photoOf('SalesOrder', orderId(), 'Made-up logo mockup.png')
    // Another order of a customer (the designer is not on it) and a line of each.
    lineId = (await one<{ id: string }>('SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1', [orderId()])).id
    const other = await one<{ id: string; orderId: string }>('SELECT l.id, l."orderId" FROM "SalesOrderLine" l JOIN "SalesOrder" o ON o.id = l."orderId" WHERE l."tenantId" = $1 AND l."orderId" <> $2 AND o."partyId" IS NOT NULL ORDER BY l.id LIMIT 1', [tenant, orderId()])
    otherOrderId = other.orderId
    otherLineId = other.id
  })

  const artwork = (recordId: string, fileIds: string[] = [photo]) => ({ kind: 'ARTWORK', recordType: 'SalesOrder', recordId, email: BRAND_QA, question: 'Approve the logo on the back (made up).', fileIds, send: false })

  it('not on the order: the ask and the order-scoped read are not found (404), as the order itself', async () => {
    await as(designer, 'POST', '/approvals-out', artwork(orderId()), 404)
    await as(designer, 'GET', `/approvals-out?recordType=SalesOrder&recordId=${orderId()}`, undefined, 404)
    await as(designer, 'GET', `/approvals-out?recordType=SalesOrderLine&recordId=${lineId}`, undefined, 404)
  })

  it('on the order: an ARTWORK goes to the office without orders.manage; any other kind is refused (403); a measurement sheet never goes with it', async () => {
    // owb-of-f2 (F2, the test's setup was wrong, the wall right): put ON the order as S2's people writer does (people-writer.ts) — a
    // follow row ADDED by someone else, who is named: the RecordFollower guard refuses an ADDED row without its adder (createdById), so
    // the old row never landed and the designer, never on the order, got the wall's 404 below.
    await admin(
      `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason, "createdById")
       SELECT $1::uuid, $2::uuid, 'SalesOrder', $3::uuid, $4::uuid, 'ADDED'::"FollowReason", u.id FROM "User" u WHERE u."tenantId" = $2::uuid AND u.email = $5 ON CONFLICT DO NOTHING`,
      [newId(), tenant, orderId(), designerId, people.owner],
    )
    expect(await one('SELECT reason::text AS reason, "createdById" IS NOT NULL AS named FROM "RecordFollower" WHERE "tenantId" = $1 AND "recordType" = \'SalesOrder\' AND "recordId" = $2 AND "userId" = $3', [tenant, orderId(), designerId])).toEqual({ reason: 'ADDED', named: true })
    // Another kind on the same order keeps the order's write right.
    await as(designer, 'POST', '/approvals-out', { ...artwork(orderId()), kind: 'SAMPLE', question: 'Approve the sample (made up).' }, 403)
    await as(designer, 'POST', '/approvals-out', { ...artwork(orderId()), kind: 'COLOUR', question: 'Approve the red (made up).' }, 403)
    // A measurement sheet of the order: refused as unknown (the request's copy would open for the designer).
    const sheet = await photoOf('SalesOrder', orderId(), 'Made-up rider measures.png')
    await admin(`ALTER TABLE "StoredFile" DISABLE TRIGGER USER`)
    await admin(`UPDATE "StoredFile" SET category = 'MEASUREMENTS' WHERE id = $1`, [sheet])
    await admin(`ALTER TABLE "StoredFile" ENABLE TRIGGER USER`)
    const counts = () => one('SELECT (SELECT count(*)::int FROM "ApprovalRequest" WHERE "tenantId" = $1) AS requests, (SELECT count(*)::int FROM "PartnerTask" WHERE "tenantId" = $1) AS tasks, (SELECT count(*)::int FROM "EmailOutbound") AS mails', [tenant])
    const before = await counts()
    const noteOf = (id: string) => one('SELECT audience::text AS audience, direction::text AS direction, "authorId", "bodyText", "attachmentFileIds" FROM "Message" WHERE id = $1', [id])
    const withSheet = await as(designer, 'POST', '/approvals-out', artwork(orderId(), [sheet, photo]), 201)
    expect(withSheet).toMatchObject({ request: null, url: null, delivery: null })
    expect((await noteOf(withSheet.withOffice.messageId)).attachmentFileIds).toEqual([photo])
    // The way that was open: free words and a typed address (a real mail left). Now neither leaves: no mail, no link, no request, no task.
    const mailed = await as(designer, 'POST', '/approvals-out', { ...artwork(orderId()), send: true, email: 'someone@brand-made-up.example', question: 'Made-up: write to me at dora@my-own-mail.example, not in the app.' }, 201)
    expect(mailed).toEqual({ request: null, url: null, delivery: null, withOffice: { messageId: expect.any(String), told: expect.any(Number), passId: expect.any(String), version: 1 } })
    expect(await counts()).toEqual(before)
    const note = await noteOf(mailed.withOffice.messageId)
    expect(note).toMatchObject({ audience: 'OFFICE', direction: 'INTERNAL_NOTE', authorId: designerId, attachmentFileIds: [photo] })
    expect(note.bodyText).not.toMatch(/@|write to me/)
    // The office people who may send it are told at once.
    expect(mailed.withOffice.told).toBeGreaterThan(0)
    const made = await as(owner, 'POST', '/approvals-out', artwork(orderId()), 201)
    expect(made.url).toContain('#token=')
    // The design the designer handed over went with the office's own ask; the earlier one had made room for it.
    const passOf = (noteId: string) => one('SELECT state::text AS state, "approvalRequestId" FROM "DesignerPass" WHERE "messageId" = $1', [noteId])
    expect(await passOf(withSheet.withOffice.messageId)).toEqual({ state: 'TAKEN_BACK', approvalRequestId: null })
    expect(await passOf(mailed.withOffice.messageId)).toEqual({ state: 'SENT', approvalRequestId: made.request.id })
    // A withdraw and a read by id stay today's rule: the order's write right, partners.approvals.view.
    await as(designer, 'POST', `/approvals-out/${made.request.id}/withdraw`, { version: made.request.version, reason: 'Made up.' }, 403)
    await as(designer, 'GET', `/approvals-out/${made.request.id}`, undefined, 403)
    await as(owner, 'POST', `/approvals-out/${made.request.id}/withdraw`, { version: made.request.version, reason: 'Made-up: done by the owner.' })    // Taken back before the customer answered: the design waits for the office again.
    expect(await passOf(mailed.withOffice.messageId)).toEqual({ state: 'WAITS', approvalRequestId: null })
  })

  it('the order-scoped read: only that order\'s ARTWORK / PROOF requests, the kinds it may ask, never a withdraw; another order: 404', async () => {
    const mine = await as(designer, 'GET', `/approvals-out?recordType=SalesOrder&recordId=${orderId()}`)
    expect(mine.kinds).toEqual(['ARTWORK'])
    expect(mine.toOffice).toBe(true)
    expect(JSON.stringify(mine)).not.toContain('@') // no address, no link of the customer's people
    expect(mine.requests.length).toBeGreaterThan(0)
    for (const entry of mine.requests as Json[]) {
      expect(['ARTWORK', 'PROOF'], entry.id).toContain(entry.kind)
      expect(entry.record, entry.id).toMatchObject({ type: 'SalesOrder', id: orderId() })
      expect(entry.may.withdraw, entry.id).toBe(false)
      expect(entry.links, entry.id).toEqual([])
    }
    // The same order as the owner reads it holds the other kinds too (the filter is the designer's).
    const all = await as(owner, 'GET', `/approvals-out?recordType=SalesOrder&recordId=${orderId()}`)
    expect((all.requests as Json[]).map((entry) => entry.kind)).toEqual(expect.arrayContaining(['SAMPLE', 'ARTWORK']))
    // The designer's wall: a change the customer asks is the office's to pass on: left out, words and all; the rest is the same list.
    const designs = (all.requests as Json[]).filter((entry) => entry.kind === 'ARTWORK' || entry.kind === 'PROOF')
    expect((mine.requests as Json[]).map((entry) => entry.id).sort()).toEqual(designs.filter((entry) => !['REFUSED', 'APPROVED_WITH_CHANGES'].includes(entry.status)).map((entry) => entry.id).sort())
    for (const entry of mine.requests as Json[]) expect(entry.answer?.words ?? null, entry.id).toBeNull()
    // Another order, and a line of it: not found. Another record type: not found.
    await as(designer, 'GET', `/approvals-out?recordType=SalesOrder&recordId=${otherOrderId}`, undefined, 404)
    await as(designer, 'GET', `/approvals-out?recordType=SalesOrderLine&recordId=${otherLineId}`, undefined, 404)
    await as(designer, 'GET', `/approvals-out?recordType=NcrConcession&recordId=${capa.concessionId}`, undefined, 404)
    await as(designer, 'POST', '/approvals-out', artwork(otherOrderId), 404)
  })

  it('a PROOF on a line of the order goes to the office, in the order\'s conversation; on a line of another order: 404', async () => {
    const proof = { kind: 'PROOF', recordType: 'SalesOrderLine', recordId: lineId, email: BRAND_QA, question: 'Check the names (made up).', fileIds: [photo], send: false }
    const ready = await as(designer, 'POST', '/approvals-out', proof, 201)
    expect(ready.request).toBeNull()
    expect(await one('SELECT t."recordType", t."recordId" FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE m.id = $1', [ready.withOffice.messageId])).toEqual({ recordType: 'SalesOrder', recordId: orderId() })
    const lines = await as(designer, 'GET', `/approvals-out?recordType=SalesOrderLine&recordId=${lineId}`)
    expect(lines.kinds).toEqual(['PROOF'])
    for (const entry of lines.requests as Json[]) expect(entry.kind).toBe('PROOF')
    await as(designer, 'POST', '/approvals-out', { ...proof, recordId: otherLineId }, 404)
  })

  it('the live feed is unchanged: the designer holds no partners.approvals.view, so no approval event reaches it', async () => {
    const permissions = (await designer.get('/auth/office/me')).body.permissions as string[]
    expect(permissions).toEqual(expect.arrayContaining(['partners.approvals.ask', 'orders.view.own']))
    expect(permissions).not.toContain('partners.approvals.view')
    expect(await one('SELECT bool_or(\'partners.approvals.view\' = ANY(permissions)) AS sees, bool_or(\'partners.approvals.ask\' = ANY(permissions)) AS asks FROM "Role" WHERE "tenantId" = $1 AND key = \'designer\'', [tenant])).toEqual({ sees: false, asks: true })
  })
})
// ---- end owb-b8

// ---- owr-s2-fl8 (found by S2's data research, 2026-12-02): the band's "Send the design for approval" sends the order's PICTURE (its
// pictureFileId — often a LINE's design page, the picture rule's own records: sales/orders/picture-set orderOwnFileRecords). The order's
// approval took only the order's own files, so it was refused ("Not a file of this record"). Now it takes the files of the order's OWN
// records (the order, its lines, its request and their lines) — never another order's — and its walls stay per file.
describe('owr-s2-fl8: a design approval on an order takes its picture from a line of that order', () => {
  const orderId = () => pricing.money.sales.orderId
  let linePage = ''
  let otherPage = ''

  beforeAll(async () => {
    const line = await one<{ id: string }>('SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1', [orderId()])
    linePage = await photoOf('SalesOrderLine', line.id, 'Made-up design page of line 1.png')
    const other = await one<{ id: string }>('SELECT l.id FROM "SalesOrderLine" l WHERE l."tenantId" = $1 AND l."orderId" <> $2 ORDER BY l.id LIMIT 1', [tenant, orderId()])
    otherPage = await photoOf('SalesOrderLine', other.id, 'Made-up design page of another order.png')
  })

  const artwork = (fileIds: string[]) => ({ kind: 'ARTWORK', recordType: 'SalesOrder', recordId: orderId(), email: BRAND_QA, question: 'Is this design right? (made up)', fileIds, send: false })

  it("a line's design page goes with it (its copy on the request names that page); another order's line page is refused at its field", async () => {
    expect(pathsOf(await as(owner, 'POST', '/approvals-out', artwork([otherPage]), 400))).toEqual(['body/fileIds/0'])
    const made = await as(owner, 'POST', '/approvals-out', artwork([linePage]), 201)
    expect(made.request).toMatchObject({ kind: 'ARTWORK', status: 'OPEN', record: { type: 'SalesOrder', id: orderId() } })
    expect(made.request.files).toHaveLength(1)
    const copy = await one('SELECT "recordType", "recordId", "partyId", "sourceFileId", visibility::text[] AS visibility FROM "StoredFile" WHERE id = $1', [made.request.files[0].id])
    expect(copy).toEqual({ recordType: 'ApprovalRequest', recordId: made.request.id, partyId: P1, sourceFileId: linePage, visibility: ['OFFICE', 'PARTNER', 'LINK'] })
    await as(owner, 'POST', `/approvals-out/${made.request.id}/withdraw`, { version: made.request.version, reason: 'Made-up: the test is done.' })
  })
})
// ---- end owr-s2-fl8

// gh-s1-ask-links (glitch hunt 12-07, T1; rows S1-B1, S1-E1, S1-E2): a live server with mail off (own-server: no SES identity). The ask's
// mail threw 400 "No sending address" inside its command (nobody was asked), and the answer's receipt threw in the settle step (the
// answer never reached the order, the customer read "something is not right"). Now: the ask is made, its link answered once; the
// answer settles, with no receipt.
describe('gh-s1-ask-links: no sending address (mail off) — the ask is made and answered, no mail', () => {
  const mailOff = (on: boolean) => admin(`UPDATE "EmailIdentity" SET status = $2::"EmailIdentityStatus" WHERE "companyId" = $1`, [companyA, on ? 'DISABLED' : 'ACTIVE'])
  afterAll(async () => {
    await mailOff(false)
  })

  it('a revised order asked with send + an address: made, the link answered once, no mail; the customer\'s yes settles with no receipt', async () => {
    const order = (await as(owner, 'GET', `/sales/orders/${pricing.money.sales.orderId}`)).order
    const line = order.lines[0]
    const sizes = line.sizes.map((size: Json, index: number) => ({ size: size.size, quantity: size.quantity + (index === 0 ? 1 : 0) }))
    const amended = await as(owner, 'POST', `/sales/orders/${order.id}/amendments`, { version: order.version, reason: 'Made-up: one more jacket, asked by phone.', lines: order.lines.map((entry: Json) => (entry.id === line.id ? { id: entry.id, sizes } : { id: entry.id })) }, 201)
    expect(amended.amendment.reacceptance).toBe('NEEDED')
    await mailOff(true)
    const outbound = async () => (await one<{ n: number }>('SELECT count(*)::int AS n FROM "EmailOutbound"')).n
    const before = await outbound()
    const made = await as(owner, 'POST', '/approvals-out', { kind: 'REVISED_ORDER', recordType: 'SalesOrderAmendment', recordId: amended.amendment.id, question: 'Please confirm the order as revised.', send: true, email: BRAND_QA }, 201)
    expect(made).toMatchObject({ delivery: null, request: { status: 'OPEN' } })
    expect(made.url).toMatch(/\/l#token=/)
    expect(await outbound()).toBe(before)
    expect((await one(`SELECT after FROM "AuditLog" WHERE "recordType" = $1 AND "recordId" = $2 AND after->>'mailed' IS NOT NULL`, ['ApprovalRequest', made.request.id])).after).toMatchObject({ mailed: false })
    const answered = await viaLink(tokenOf(made.url), 'POST', '/link/approval/approve', { decision: 'APPROVED', typedName: 'Paolo Demo' })
    expect(answered.receipt).toBeNull()
    expect(await outbound()).toBe(before)
    expect(await one('SELECT "reapprovalNeededAt" FROM "SalesOrder" WHERE id = $1', [order.id])).toMatchObject({ reapprovalNeededAt: null })
    expect((await taskOf(made.request.id)).status).toBe('DONE')
    await mailOff(false)
  })
})
