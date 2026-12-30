import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { withLoginWithoutPrices } from '../../../testing/login-without-prices'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { depositCode } from '@nexus/factory-domain/sales/deposits/deposits'
import { addDays } from '@nexus/factory-domain/sales/quotes/quotes'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore, EXAMPLE_IBAN_IT } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedCompliance } from '../../../../../../packages/factory-db/seed/compliance'
import { seed as seedCosting } from '../../../../../../packages/factory-db/seed/costing'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { textOf } from '../../../adapters/ses/fake'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addTenant, addUser, Browser, enrolTotp, startHarness, stepUp, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { systemContext } from '../../../platform/outbox/system'
import { runQuoteValidity } from '../quote-terms/validity'
import { afterAcceptanceHandler, confirmAccept } from './after-acceptance' // F-CA-S3: confirmAccept

/**
 * Sending and accepting a quote (B-W1-24; A1 §2.5 "sending freezes a version; accept only on the latest version, through a
 * valid link, with a typed name"; SAL-157, SAL-192, SAL-194, SAL-093, SAL-195, SAL-304, FIN-066; PLAN §4.7 05-quote →
 * 06a-accept → 06b-deposit) on the local stack: a throwaway PostgreSQL 17 database from the migrations (the runtime login:
 * row-level security, the column grants and the …_sales_guards triggers are real), the real app with the real office
 * sign-in and the real one-off link authenticator (the customer's "second browser context" is a request that carries only
 * the link's token), the local file store for the PDFs, the FAKE SES mailbox (the only place a link's token exists), and a
 * second app with test sessions for the walls. The seeds' brand customer P1 (an Italian business, buyer
 * buyer.p1@example.com), its jacket in BLK and RED, sizes 50 / 52 / 54; every price, name and IBAN made up (the IBANs are
 * the IBAN registry's documented examples). Run with `node scripts/factory/run-pg-tests.mjs send`.
 */

let h: Harness
let walls: FastifyInstance
let sales: Browser
let finance: Browser
// B-CP-011 (the money wall): the Owner prices the quotes' lines and reads their money; Sales makes and reads them without it.
// B-CP-015: the quote's PDF shows prices, so the Owner sends it and mails a new link; Sales gets 403 PRICED_DOCUMENT.
let owner: Browser
let financeSecret: string
let other: TestTenant

const NS = 'quote-send'
const seedId = (key: string): string => seedUuid(NS, key)
const tenant = seedId('tenant')
const companyA = seedId('company:A')
const companyB = seedId('company:B')
const siteA = seedId('site:A1')
const P1 = seedId('party:P1')
const P3 = seedId('party:P3')
const jacket = seedId('product:style:JKT-01')
const BLK = seedId('product:colourway:JKT-01:BLK')
const RED = seedId('product:colourway:JKT-01:RED')
const BUYER = 'buyer.p1@example.com'
const YEAR = businessDate(new Date()).slice(0, 4)
const FAKE_VAT = '12345670009'
const EXAMPLE_IBAN_DE = 'DE89370400440532013000'

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const one = async <T = Json>(sql: string, values: unknown[] = []): Promise<T> => (await admin<T>(sql, values))[0]!
let counter = 0
const key = (label = 'k'): string => `qs-${label}-${++counter}-${newId()}`

async function as(browser: Browser, method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, body?: unknown, status = 200, headers: Record<string, string> = {}): Promise<Json> {
  const answer = await browser.send(method as 'POST', url, method === 'GET' ? undefined : (body ?? {}), { headers })
  expect(answer.status, JSON.stringify(answer.body)).toBe(status)
  return answer.body as Json
}

/** A request of the customer's browser: only the link's token, no cookie (the second browser context). */
async function link(token: string, method: 'GET' | 'POST', url: string, body?: unknown, headers: Record<string, string> = {}) {
  const response = await h.app.inject({
    method,
    url,
    headers: { 'x-factory-link': token, 'user-agent': 'Mozilla/5.0 (Customer test browser)', ...(method === 'POST' ? { 'idempotency-key': key('link') } : {}), ...headers },
    ...(body === undefined ? {} : { payload: body as object }),
  })
  return { status: response.statusCode, body: response.json() as Json }
}

const grid = (rows: [string, number][]) => rows.map(([size, quantity]) => ({ size, quantity }))
const BLK_GRID = grid([['50', 2], ['52', 4], ['54', 2]])
const RED_GRID = grid([['50', 1], ['52', 3], ['54', 2]])
const quoteUrl = (id: string) => `/sales/quotes/${id}`

/** A quote for P1 with two size-grid lines: 8 × 450 + 6 × 440 = 6240.00 net, 7612.80 gross, deposit 30 % = 2283.84. */
// B-CP-011: Sales makes the quote, the Owner adds the priced lines (Sales sends no unitPrice any more).
async function newQuote(extra: Json = {}): Promise<Json> {
  let quote = (await as(sales, 'POST', '/sales/quotes', { companyId: companyA, partyId: P1, customerRef: 'RFQ-0042', ...extra }, 201)).quote
  quote = (await as(owner, 'POST', `${quoteUrl(quote.id)}/lines`, { version: quote.version, styleId: jacket, colourwayId: BLK, sizes: BLK_GRID, unitPrice: '450' }, 201)).quote
  quote = (await as(owner, 'POST', `${quoteUrl(quote.id)}/lines`, { version: quote.version, styleId: jacket, colourwayId: RED, sizes: RED_GRID, unitPrice: '440' }, 201)).quote
  return quote
}

/** Sends a quote; returns the answer and the token the mail carried (read from the fake mailbox only). */
async function send(quote: Json, body: Json = {}, idempotencyKey = key('send')): Promise<{ answer: Json; token: string }> {
  const before = h.ses.mails.length
  // B-CP-011: the quote's PDF shows prices: the Owner (a price holder) sends it, never Sales (B-CP-015, 403 PRICED_DOCUMENT).
  const answer = await as(owner, 'POST', `${quoteUrl(quote.id)}/send`, { version: quote.version, ...body }, 200, { 'idempotency-key': idempotencyKey })
  const mail = h.ses.mails.slice(before).find((entry) => entry.outboundId === answer.sent?.emailId)
  const token = mail ? decodeURIComponent(/#token=(\S+)/.exec(textOf(mail.raw))?.[1] ?? '') : ''
  return { answer, token }
}

const tokens: string[] = []
const eventsOf = async (subject: string) => admin<{ type: string; payload: Json }>('SELECT type, payload FROM "OutboxEvent" WHERE subject = $1 ORDER BY "occurredAt", id', [subject])
/**
 * Q2 = A (next round PR-12, D6): the quote as its customer's papers name it, "#<its own number>" (Quote.customerSeq, given by the
 * database) — the PDF, its file name, the mails and the link page; the bank's reference alone keeps the office number.
 */
const ownOf = async (quoteId: string): Promise<string> => {
  const { customerSeq } = await one<{ customerSeq: number | null }>('SELECT "customerSeq" FROM "Quote" WHERE id = $1', [quoteId])
  expect(customerSeq).toEqual(expect.any(Number))
  return `#${customerSeq}`
}
const versionsOf = async (quoteId: string) => admin('SELECT id, revision, status, "sentAt", "closedAt", "documentSha256", "termsVersion", "billTo", "shipTo", "sentById" FROM "QuoteVersion" WHERE "quoteId" = $1 ORDER BY revision', [quoteId])

const grant = (permissions: Permission[], companies: Grant['companies'] = 'all'): Grant => ({ permissions, companies, sites: 'all', parties: 'all' })
const SESSIONS: Record<string, () => SessionContext> = {
  floor: () => ({ audience: 'floor', tenantId: tenant, actorId: newId(), siteId: siteA, deviceId: newId(), grants: [{ permissions: ['quotes.view', 'quotes.send', 'floor.work'], companies: [companyA], sites: [siteA], parties: 'all' }] }),
  partner: () => ({ audience: 'partner', tenantId: tenant, actorId: newId(), partyId: P1, grants: [{ permissions: ['quotes.view', 'quotes.send', 'money.price'], companies: 'all', sites: 'all', parties: [P1] }] }),
  companyB: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant(['quotes.view', 'quotes.send', 'quotes.manage', 'money.price', 'companies.bank.view'], [companyB])] }),
  otherTenant: () => ({ audience: 'office', tenantId: other.id, actorId: newId(), grants: [grant(['quotes.view', 'quotes.send', 'money.price', 'companies.bank.view'])] }),
  viewer: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant(['quotes.view', 'money.price'])] }),
}

beforeAll(async () => {
  h = await startHarness('quote_send')
  h.clock.set(new Date())
  await seedCore({ db: h.database, namespace: NS })
  await seedCompliance({ db: h.database, namespace: NS }) // the product and parties seeds come with it
  await seedCosting({ db: h.database, namespace: NS })
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: tenant, actorId }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId }))
  // Company A's letterhead (c.c. art. 2250), its quote series, a FAKE file store and a FAKE mail account with a verified
  // conversation address.
  await admin(`UPDATE "Company" SET "vatNumber" = $2, "fiscalCode" = $3, "reaOffice" = 'MI', "reaNumber" = '0000001' WHERE id = $1`, [companyA, `IT${FAKE_VAT}`, FAKE_VAT])
  await admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, 'QUOTE', 'MAIN', $4, 'YEARLY', 'Q-{YYYY}-{N:4}', false)`, [newId(), tenant, companyA, YEAR])
  await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), tenant])
  const ses = newId()
  await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'SES', 'ses', 'Mail', 'FAKE', 6000, 1000)`, [ses, tenant])
  await admin(
    `INSERT INTO "EmailIdentity" (id, "tenantId", "companyId", kind, domain, "fromAddress", "displayName", "displayNamePolicy", "replyDomain", "accountId", "verificationStatus", "dkimStatus", "isDefault")
     VALUES ($1, $2, $3, 'CONVERSATION', 'mail.seed-a.example.com', 'sales@mail.seed-a.example.com', 'Seed A', 'COMPANY', 'reply.seed-a.example.com', $4, 'SUCCESS', 'SUCCESS', true)`,
    [newId(), tenant, companyA, ses],
  )
  const seedTenant: TestTenant = { id: tenant, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
  const salesUser = await addUser(h, seedTenant, { email: 'sara.sales@seed-a.example.com', role: 'sales' })
  const financeUser = await addUser(h, seedTenant, { email: 'fabio.finance@seed-a.example.com', role: 'finance' })
  other = await addTenant(h, 'quote-send-other')
  sales = new Browser(h.app)
  expect((await sales.signIn(NS, salesUser.email, salesUser.password)).status).toBe(200)
  await enrolTotp(h, sales)
  finance = new Browser(h.app)
  expect((await finance.signIn(NS, financeUser.email, financeUser.password)).status).toBe(200)
  financeSecret = await enrolTotp(h, finance)
  // B-CP-011: the Owner, signed in for real as Sales and Finance are.
  const ownerUser = await addUser(h, seedTenant, { email: 'olga.owner@seed-a.example.com', role: 'owner' })
  owner = new Browser(h.app)
  expect((await owner.signIn(NS, ownerUser.email, ownerUser.password)).status).toBe(200)
  await enrolTotp(h, owner)
  walls = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null) },
  )
}, 180_000)

afterAll(async () => {
  await walls?.close()
  await h?.close()
}, 60_000)

const FIRST_MESSAGE = 'Gentile cliente, ecco la nostra offerta come concordato.'
let first: Json
let firstToken: string
let firstSent: Json

describe('send: the version frozen, its PDF, the accept link, the mail (SAL-157, SAL-192, SAL-093)', () => {
  it('the send check lists what stops the send, then nothing once the quote is complete', async () => {
    const empty = (await as(sales, 'POST', '/sales/quotes', { companyId: companyA, partyId: P1 }, 201)).quote
    const check = await as(sales, 'GET', `${quoteUrl(empty.id)}/send-check`)
    expect(check).toMatchObject({ ready: false, recipient: { name: 'Seed Buyer One', email: BUYER }, language: 'it' })
    expect(check.checks.map((entry: Json) => [entry.code, entry.severity])).toContainEqual(['NO_LINES', 'BLOCKS'])
    // Its terms ask to pay to somebody else: said, with the place it stands in.
    await as(sales, 'PATCH', quoteUrl(empty.id), { version: empty.version, termsText: 'Paga su DE89 3704 0044 0532 0130 00', termsVersion: '1' })
    expect((await as(sales, 'GET', `${quoteUrl(empty.id)}/send-check`)).checks.map((entry: Json) => [entry.code, entry.path])).toContainEqual(['TERMS_ACCOUNT', 'termsText/account'])
    first = await newQuote()
    const ready = await as(sales, 'GET', `${quoteUrl(first.id)}/send-check`)
    // Q2 = A: the paper's number and the mail's subject are the customer's own ("#3 v1"), never the office's QT-….
    const own = await ownOf(first.id)
    expect(ready).toMatchObject({ ready: true, checks: [], documentNumber: `${own} v1`, subject: `Offerta ${own} v1` })
    expect(`${ready.subject} ${ready.message}`).not.toContain(first.number)
    expect(ready.message).not.toContain('token')
  })

  it('freezes the version with its buyer, delivery address, PDF hash and terms; the link is made; the mail leaves with the link', async () => {
    // B-CP-011: as Sales worker the send is 403 in words (the PDF shows prices): nothing frozen, no link, no mail.
    const mails = h.ses.mails.length
    const bySales = await sales.send('POST', `${quoteUrl(first.id)}/send`, { version: first.version, message: FIRST_MESSAGE }, { headers: { 'idempotency-key': key('sales-send') } })
    expect(bySales.status).toBe(403)
    expect((bySales.body as Json).error.issues).toMatchObject([{ path: 'refusal/PRICED_DOCUMENT', message: 'It shows prices: it is sent by someone who sees prices.' }])
    expect(h.ses.mails.length).toBe(mails)
    expect((await versionsOf(first.id))[0]).toMatchObject({ status: 'DRAFT', sentAt: null, documentSha256: null })
    expect((await admin('SELECT count(*)::int AS n FROM "OneOffLink" WHERE "recordId" = $1', [first.id]))[0]!.n).toBe(0)
    const { answer, token } = await send(first, { message: FIRST_MESSAGE }, 'qs-first-send-0001')
    firstSent = answer
    firstToken = token
    tokens.push(token)
    expect(token).toMatch(/^[0-9a-f-]{36}\.[0-9a-f-]{36}\.[0-9a-f-]{36}\./)
    expect(answer).toMatchObject({ delivery: 'sent', quote: { status: 'SENT', current: { status: 'SENT', revision: 1 } }, sent: { revision: 1, to: BUYER, termsVersion: 'default-business-1', supersededVersionIds: [] } })
    const version = (await versionsOf(first.id))[0]!
    expect(version).toMatchObject({ status: 'SENT', termsVersion: 'default-business-1', documentSha256: answer.sent.documentSha256 })
    expect(version.sentById).not.toBeNull()
    expect(version.billTo).toMatchObject({ legalName: expect.any(String), taxMode: 'IT_B2B', vatNumber: 'IT00000001016', sdiRecipientCode: 'SEEDC01', address: { country: 'IT' } })
    expect(version.shipTo).toMatchObject({ line1: expect.any(String), country: 'IT' })
    const own = await ownOf(first.id)
    const file = await one('SELECT kind, "partyId", visibility::text[] AS visibility, sha256, "contentType", "originalName" FROM "StoredFile" WHERE id = $1', [answer.sent.documentFileId])
    // Q2 = A: the PDF the customer gets is named by its own number, never the office's QT-….
    expect(file).toMatchObject({ kind: 'FISCAL_ARCHIVE', partyId: P1, visibility: ['OFFICE', 'PARTNER', 'LINK'], sha256: version.documentSha256, contentType: 'application/pdf', originalName: `Offerta ${own} v1.pdf` })
    const row = await one('SELECT purpose, "recordType", "recordId", email, "maxUses", uses, "revokedAt", "tokenHash" FROM "OneOffLink" WHERE id = $1', [answer.sent.link.id])
    expect(row).toMatchObject({ purpose: 'QUOTE_ACCEPT', recordType: 'Quote', recordId: first.id, email: BUYER, maxUses: 1, uses: 0, revokedAt: null })
    // The mail: the thread keeps it without the link; it left (in this process) with the link and the PDF.
    const mail = await one('SELECT o.status, o.to, o.subject, m."bodyText", m."attachmentFileIds" FROM "EmailOutbound" o JOIN "Message" m ON m.id = o."messageId" WHERE o.id = $1', [answer.sent.emailId])
    expect(mail).toMatchObject({ status: 'SENT', to: [BUYER], subject: `Offerta ${own} v1`, attachmentFileIds: [answer.sent.documentFileId] })
    expect(`${mail.subject} ${mail.bodyText}`).not.toContain(first.number)
    expect(mail.bodyText).toContain("usate il link personale contenuto nell'e-mail inviata")
    expect(mail.bodyText).not.toContain('#token=')
    const sent = h.ses.mails.find((entry) => entry.outboundId === answer.sent.emailId)!
    expect(textOf(sent.raw)).toContain(`Gentile cliente, ecco la nostra offerta come concordato.`)
    expect(sent.raw).toContain(`filename="Offerta ${own} v1.pdf"`)
    expect(textOf(sent.raw)).not.toContain(first.number)
    expect((await eventsOf(first.id)).map((event) => event.type)).toContain('quote.sent')
    expect((await admin(`SELECT count(*)::int AS n FROM "OutboxEvent" WHERE type = 'email.queued' AND payload->>'outboundId' = $1`, [answer.sent.emailId]))[0]!.n).toBe(0)
  })

  it('is idempotent: the same key answers the first send, nothing is made or mailed again', async () => {
    const mails = h.ses.mails.length
    // B-CP-011: the Owner repeats its own send (Sales may not send a priced PDF).
    const again = await as(owner, 'POST', `${quoteUrl(first.id)}/send`, { version: first.version, message: FIRST_MESSAGE }, 200, { 'idempotency-key': 'qs-first-send-0001' })
    expect(again.sent).toEqual(firstSent.sent)
    expect(again.delivery).toBeNull()
    expect(h.ses.mails.length).toBe(mails)
    expect((await admin('SELECT count(*)::int AS n FROM "OneOffLink" WHERE "recordId" = $1', [first.id]))[0]!.n).toBe(1)
    // A new key on the version read before: the version changed (409 naming the current one).
    const stale = await owner.send('POST', `${quoteUrl(first.id)}/send`, { version: first.version }, { headers: { 'idempotency-key': key() } })
    expect(stale.status).toBe(409)
  })
})

describe('the link: open, accept with a typed name, the evidence, the deposit (SAL-093, SAL-195, FIN-066)', () => {
  it('opening it, even twice, uses nothing up (mail scanners); the customer sees its prices and never a cost', async () => {
    for (let index = 0; index < 2; index++) {
      expect((await link(firstToken, 'POST', '/link/open', {})).status).toBe(200)
      const view = await link(firstToken, 'GET', '/link/quote')
      expect(view.status).toBe(200)
      // Q2 = A: the link page names the customer's own number ("#3 v1"; its title "#3"), never the office's QT-….
      expect(view.body).toMatchObject({ state: 'OPEN', quote: { number: `${await ownOf(first.id)} v1`, quoteNumber: await ownOf(first.id), versionId: first.current.id, priceBasis: 'NET', totals: { net: 624000, gross: 761280 }, deposit: { pct: '30', kind: 'ACCONTO', amount: 228384 } } })
      expect(view.body.answers).toEqual([
        { action: 'accept', typedName: 'required', email: true, noWithdrawal: false },
        { action: 'decline', typedName: 'optional', email: false, noWithdrawal: false },
      ])
      expect(view.body.quote.lines.map((line: Json) => [line.code, line.quantity, line.unitPrice, line.sizesText])).toEqual([
        ['SEED-JKT-01 BLK', 8, '450', '50×2 · 52×4 · 54×2'],
        ['SEED-JKT-01 RED', 6, '440', '50×1 · 52×3 · 54×2'],
      ])
      expect(view.body.privacy.url).toBe(`http://localhost:3200/privacy/${companyA}`)
      const keys = JSON.stringify(view.body)
      for (const word of ['unitCost', 'costAmount', 'margin', 'internalNote', 'token']) expect(keys).not.toContain(word)
    }
    expect((await admin('SELECT uses FROM "OneOffLink" WHERE id = $1', [firstSent.sent.link.id]))[0]).toEqual({ uses: 0 })
  })

  it('the link page reads the PDF it accepts, as sent (its SHA-256 is the version\'s), through the link only (B-W1-21 part 2)', async () => {
    const response = await h.app.inject({ method: 'GET', url: '/link/quote/document', headers: { 'x-factory-link': firstToken } })
    expect(response.statusCode, response.body.slice(0, 200)).toBe(200)
    expect(response.headers['content-type']).toBe('application/pdf')
    expect(String(response.headers['content-disposition'])).toMatch(/^inline; filename=/)
    const sha = createHash('sha256').update(response.rawPayload).digest('hex')
    expect(sha).toBe(firstSent.sent.documentSha256)
    // A link of another quote, or none at all, reads nothing.
    expect((await h.app.inject({ method: 'GET', url: '/link/quote/document' })).statusCode).toBe(401)
    expect((await admin('SELECT uses FROM "OneOffLink" WHERE id = $1', [firstSent.sent.link.id]))[0]).toEqual({ uses: 0 })
  })

  it('an accept without the typed name, with another address, or for another version is refused and uses nothing', async () => {
    const versionId = first.current.id
    const noName = await link(firstToken, 'POST', '/link/quote/accept', { versionId, email: BUYER })
    expect(noName.status).toBe(400)
    expect(noName.body.error.issues).toMatchObject([{ path: 'typedName', message: 'Type your full name to confirm.' }])
    const wrongMail = await link(firstToken, 'POST', '/link/quote/accept', { versionId, typedName: 'Anna Finta', email: 'someone@example.com' })
    expect(wrongMail.status).toBe(400)
    expect(wrongMail.body.error.issues[0].path).toBe('email')
    const wrongVersion = await link(firstToken, 'POST', '/link/quote/accept', { versionId: newId(), typedName: 'Anna Finta', email: BUYER })
    expect(wrongVersion.status).toBe(400)
    expect(wrongVersion.body.error.issues[0].path).toBe('body/versionId')
    expect((await admin('SELECT uses FROM "OneOffLink" WHERE id = $1', [firstSent.sent.link.id]))[0]).toEqual({ uses: 0 })
    expect((await admin(`SELECT count(*)::int AS n FROM "LinkEvidence" WHERE "linkId" = $1 AND action = 'ACCEPTED'`, [firstSent.sent.link.id]))[0]!.n).toBe(0)
  })

  it('accepts: version and quote ACCEPTED, the evidence pack, the deposit request OPEN with the bank details, the confirmation mail', async () => {
    const accepted = await link(firstToken, 'POST', '/link/quote/accept', { versionId: first.current.id, typedName: '  Anna   Finta ', email: ' Buyer.P1@example.com ', note: 'Va bene così.' })
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200)
    const today = businessDate(new Date())
    expect(accepted.body).toMatchObject({
      state: 'ACCEPTED',
      acceptance: { signerName: 'Anna Finta', documentSha256: firstSent.sent.documentSha256, termsVersion: 'default-business-1' },
      deposit: {
        kind: 'ACCONTO',
        amount: 228384,
        dueDate: addDays(today, 7),
        fiscalDocument: 'TD02',
        status: 'OPEN',
        instructions: { method: 'BANK_TRANSFER', amount: 228384, reference: `Acconto offerta ${first.number} v1 ${depositCode(accepted.body.deposit.id)}`, bank: { accountHolder: 'Seed Company A', iban: EXAMPLE_IBAN_IT, bic: null, bankName: 'Seed example bank' } },
      },
    })
    const version = (await versionsOf(first.id))[0]!
    expect(version).toMatchObject({ status: 'ACCEPTED' })
    expect(version.closedAt).not.toBeNull()
    expect((await admin('SELECT status FROM "Quote" WHERE id = $1', [first.id]))[0]).toEqual({ status: 'ACCEPTED' })
    const acceptance = await one('SELECT channel, "linkId", "signerName", "emailCheck", "documentSha256", "termsVersion", "noWithdrawalAccepted", "requestId" FROM "QuoteAcceptance" WHERE "versionId" = $1', [first.current.id])
    expect(acceptance).toMatchObject({ channel: 'LINK', linkId: firstSent.sent.link.id, signerName: 'Anna Finta', emailCheck: 'MATCHED', documentSha256: firstSent.sent.documentSha256, termsVersion: 'default-business-1', noWithdrawalAccepted: false })
    const evidence = await one(`SELECT action, "useNumber", "typedName", "emailCheck", "ipHash", "userAgent" FROM "LinkEvidence" WHERE "requestId" = $1`, [acceptance.requestId])
    expect(evidence).toMatchObject({ action: 'ACCEPTED', useNumber: 1, typedName: 'Anna Finta', emailCheck: 'MATCHED', userAgent: 'Mozilla/5.0 (Customer test browser)' })
    expect(evidence.ipHash).toMatch(/\S/)
    const deposit = await one('SELECT status, amount, kind, "fiscalDocument", "fiscalRule", "quoteVersionId", "partyId", "companyId" FROM "DepositRequest" WHERE "quoteVersionId" = $1', [first.current.id])
    expect(deposit).toEqual({ status: 'OPEN', amount: 228384, kind: 'ACCONTO', fiscalDocument: 'TD02', fiscalRule: 'DEPOSIT_INVOICE_IT', quoteVersionId: first.current.id, partyId: P1, companyId: companyA })
    const events = await eventsOf(first.id)
    const acceptedEvent = events.find((event) => event.type === 'quote.accepted')!
    expect(acceptedEvent.payload).toMatchObject({ quoteId: first.id, versionId: first.current.id, revision: 1, number: first.number, companyId: companyA, partyId: P1, channel: 'LINK', taxMode: 'IT_B2B', currency: 'EUR', depositAsked: true, noWithdrawal: false })
    expect((await admin(`SELECT count(*)::int AS n FROM "OutboxEvent" WHERE type = 'deposit_request.created' AND payload->>'versionId' = $1`, [first.current.id]))[0]!.n).toBe(1)
    // The confirmation: a record mail (no link) the worker sends, with the PDF and the deposit's instructions.
    const confirmation = await one(`SELECT o.status, o.subject, m."bodyText", m."attachmentFileIds" FROM "EmailOutbound" o JOIN "Message" m ON m.id = o."messageId" WHERE o."recordId" = $1 AND o.subject LIKE 'Conferma%'`, [first.id])
    // The page says that the order is confirmed only when it is, and never by which day it will be. (The company's first order makes its number series.)
    const orders = await admin(`SELECT status::text AS status FROM "SalesOrder" WHERE "quoteVersionId" = $1`, [first.current.id])
    expect({ said: accepted.body.orderConfirmed, orders }).toEqual({ said: true, orders: [{ status: 'CONFIRMED' }] })
    // Q2 = A: the acceptance mail names the customer's own number; the bank's reference in it KEEPS the office number (unique), then the deposit's code.
    const own = await ownOf(first.id)
    expect(confirmation).toMatchObject({ status: 'QUEUED', subject: `Conferma di accettazione dell'offerta ${own} v1`, attachmentFileIds: [firstSent.sent.documentFileId] })
    expect(confirmation.bodyText).toContain(`dell'offerta ${own} v1`)
    const reference = `Acconto offerta ${first.number} v1 ${depositCode(accepted.body.deposit.id)}`
    expect(confirmation.bodyText).toContain(`causale «${reference}»`)
    for (const text of [JSON.stringify(accepted.body.deposit), confirmation.bodyText]) expect(text.replaceAll(reference, '')).not.toMatch(/\b(QT|SO)-\d/)
    expect(confirmation.bodyText).toContain(`IBAN ${EXAMPLE_IBAN_IT}`)
  })

  it('a second accept is refused cleanly: the link is used up (the uniform 404)', async () => {
    const again = await link(firstToken, 'POST', '/link/quote/accept', { versionId: first.current.id, typedName: 'Anna Finta', email: BUYER })
    expect(again.status).toBe(404)
    expect((await admin('SELECT count(*)::int AS n FROM "QuoteAcceptance" WHERE "versionId" = $1', [first.current.id]))[0]!.n).toBe(1)
  })

  it('the worker backstop runs the same steps once: no second deposit request, no second confirmation', async () => {
    const caller = callerFor(h.database, systemContext(tenant, newId()))
    const event = (await eventsOf(first.id)).find((entry) => entry.type === 'quote.accepted')!
    await afterAcceptanceHandler().handle({ eventId: newId(), type: 'quote.accepted', version: 1, tenantId: tenant, payload: event.payload } as never, { caller, attempt: 1 })
    expect((await admin('SELECT count(*)::int AS n FROM "DepositRequest" WHERE "quoteVersionId" = $1', [first.current.id]))[0]!.n).toBe(1)
    expect((await admin(`SELECT count(*)::int AS n FROM "EmailOutbound" WHERE "recordId" = $1 AND subject LIKE 'Conferma%'`, [first.id]))[0]!.n).toBe(1)
  })

  it('the office reads every version with its PDF, its links and the evidence pack', async () => {
    // B-CP-011: the deposit's amount is a price: read as the Owner (was Sales); Sales reads the same versions without it.
    const { versions } = await as(owner, 'GET', `${quoteUrl(first.id)}/versions`)
    expect(versions).toHaveLength(1)
    expect(versions[0]).toMatchObject({
      revision: 1,
      status: 'ACCEPTED',
      document: { fileId: firstSent.sent.documentFileId, sha256: firstSent.sent.documentSha256 },
      links: [{ id: firstSent.sent.link.id, state: 'USED_UP', email: BUYER, uses: 1 }],
      acceptance: { signerName: 'Anna Finta', emailCheck: 'MATCHED', documentMatches: true, termsVersion: 'default-business-1', evidence: { action: 'ACCEPTED', userAgent: 'Mozilla/5.0 (Customer test browser)' } },
      deposit: { status: 'OPEN', amount: 228384 },
    })
    const bySales = (await as(sales, 'GET', `${quoteUrl(first.id)}/versions`)).versions
    expect(bySales[0]).toMatchObject({ revision: 1, status: 'ACCEPTED', deposit: { status: 'OPEN' } })
    expect(bySales[0].deposit).not.toHaveProperty('amount')
    // ── B-OC-015 (order changes tab R11): the check in words — the PDF accepted is the one stored (MATCHES); with no stored PDF it
    // is PDF_MISSING, never "differs" (documentMatches stays for the quote page) ──
    expect(versions[0].acceptance.documentCheck).toBe('MATCHES')
    const fileId = firstSent.sent.documentFileId as string
    const stored = await one<{ recordId: string }>('SELECT "recordId"::text AS "recordId" FROM "StoredFile" WHERE id = $1', [fileId])
    /** The stored PDF moved to another record and back, with the database's rules off (only the read is under test). */
    const moveFile = async (recordId: string) => {
      await h.db.admin.query('BEGIN')
      try {
        await h.db.admin.query("SET LOCAL session_replication_role = 'replica'")
        await h.db.admin.query('UPDATE "StoredFile" SET "recordId" = $1 WHERE id = $2', [recordId, fileId])
        await h.db.admin.query('COMMIT')
      } catch (error) {
        await h.db.admin.query('ROLLBACK')
        throw error
      }
    }
    await moveFile(newId())
    try {
      const missing = (await as(owner, 'GET', `${quoteUrl(first.id)}/versions`)).versions[0]
      expect(missing).toMatchObject({ document: null, acceptance: { documentCheck: 'PDF_MISSING', documentMatches: false } })
    } finally {
      await moveFile(stored.recordId)
    }
    expect((await as(owner, 'GET', `${quoteUrl(first.id)}/versions`)).versions[0].acceptance.documentCheck).toBe('MATCHES')
    // ── end B-OC-015 ──
  })

  it('a deposit received through payments still marks the request PAID (markDepositPaid moved to sales)', async () => {
    const deposit = await one<{ id: string }>('SELECT id FROM "DepositRequest" WHERE "quoteVersionId" = $1', [first.current.id])
    const paid = await as(finance, 'POST', '/payments/deposit-received', { depositRequestId: deposit!.id, amount: 228384, receivedOn: businessDate(new Date()), externalRef: 'CRO-0000001', issueDepositInvoice: false }, 201)
    expect(paid.depositRequest).toEqual({ id: deposit!.id, status: 'PAID' })
    expect((await admin('SELECT status FROM "DepositRequest" WHERE id = $1', [deposit!.id]))[0]).toEqual({ status: 'PAID' })
  })
})

describe('a new version: the old link waits, then says it was replaced; only the latest SENT version is accepted', () => {
  let quote: Json
  let v1Token: string
  let v1: string

  it('revise copies the lines, sizes and costs into a DRAFT version 2; the sent version 1 waits (REVISING)', async () => {
    quote = await newQuote()
    v1 = quote.current.id
    const sent = await send(quote)
    v1Token = sent.token
    tokens.push(v1Token)
    quote = sent.answer.quote
    quote = (await as(sales, 'POST', `${quoteUrl(quote.id)}/revise`, { version: quote.version, changeNote: 'Prezzo rivisto' })).quote
    // B-CP-011: Sales revises without seeing the money; the Owner reads the copied total.
    expect(quote).toMatchObject({ status: 'DRAFT', currentRevision: 2, current: { revision: 2, status: 'DRAFT', changeNote: 'Prezzo rivisto' } })
    expect(quote.current).not.toHaveProperty('netAmount')
    expect((await as(owner, 'GET', quoteUrl(quote.id))).quote.current).toMatchObject({ revision: 2, netAmount: 624000 })
    expect(quote.lines.map((line: Json) => [line.colourway.code, line.quantity, line.sizes.length])).toEqual([
      ['BLK', 8, 3],
      ['RED', 6, 3],
    ])
    const copied = await one('SELECT "costSnapshot" IS NOT NULL AS has FROM "QuoteLine" WHERE "versionId" = $1 ORDER BY seq LIMIT 1', [quote.current.id])
    expect(copied).toEqual({ has: true })
    expect((await versionsOf(quote.id)).map((row) => [row.revision, row.status])).toEqual([
      [1, 'SENT'],
      [2, 'DRAFT'],
    ])
    const view = await link(v1Token, 'GET', '/link/quote')
    expect(view.body).toMatchObject({ state: 'REVISING', answers: [] })
    const refused = await link(v1Token, 'POST', '/link/quote/accept', { versionId: v1, typedName: 'Anna Finta', email: BUYER })
    expect(refused.status).toBe(409)
    expect(refused.body.error.message).toMatch(/^The sender is preparing a new version of this quote \(version 2\)/)
  })

  it('sending version 2 supersedes version 1: its link says so, and version 1 is never accepted', async () => {
    quote = (await as(sales, 'PATCH', quoteUrl(quote.id), { version: quote.version, paymentTerms: 'Saldo a 30 giorni' })).quote
    const sent = await send(quote)
    tokens.push(sent.token)
    expect(sent.answer.sent).toMatchObject({ revision: 2, supersededVersionIds: [v1] })
    expect((await versionsOf(quote.id)).map((row) => [row.revision, row.status])).toEqual([
      [1, 'SUPERSEDED'],
      [2, 'SENT'],
    ])
    expect((await link(v1Token, 'GET', '/link/quote')).body).toMatchObject({ state: 'SUPERSEDED', quote: { revision: 1 } })
    // Accept only the latest SENT version (A1 §2.5): the old link answers its own version 1, replaced.
    const old = await link(v1Token, 'POST', '/link/quote/accept', { versionId: v1, typedName: 'Anna Finta', email: BUYER })
    expect(old.status).toBe(409)
    expect(old.body.error.message).toMatch(/^This is version 1: version 2 replaced it and was sent to you\./)
    // The new link answers version 2 only.
    const wrong = await link(sent.token, 'POST', '/link/quote/accept', { versionId: v1, typedName: 'Anna Finta', email: BUYER })
    expect(wrong.status).toBe(400)
    expect((await admin('SELECT count(*)::int AS n FROM "QuoteAcceptance" a JOIN "QuoteVersion" v ON v.id = a."versionId" WHERE v."quoteId" = $1', [quote.id]))[0]!.n).toBe(0)
    const accepted = await link(sent.token, 'POST', '/link/quote/accept', { versionId: sent.answer.sent.versionId, typedName: 'Anna Finta', email: BUYER })
    expect(accepted.status).toBe(200)
    expect(accepted.body.quote).toMatchObject({ revision: 2, paymentTerms: 'Saldo a 30 giorni' })
  })
})

describe('the office withdraws, sends a new link; the customer declines, asks for a new link', () => {
  it('cancel after send needs a reason and voids the link (the uniform 404)', async () => {
    let quote = await newQuote()
    const sent = await send(quote)
    tokens.push(sent.token)
    quote = sent.answer.quote
    const noReason = await sales.send('POST', `${quoteUrl(quote.id)}/cancel`, { version: quote.version })
    expect(noReason.status).toBe(400)
    quote = (await as(sales, 'POST', `${quoteUrl(quote.id)}/cancel`, { version: quote.version, reason: 'Il cliente ha cambiato fornitore' })).quote
    expect(quote).toMatchObject({ status: 'CANCELLED', current: { status: 'CANCELLED' } })
    expect((await admin('SELECT "revokedAt" IS NOT NULL AS revoked FROM "OneOffLink" WHERE id = $1', [sent.answer.sent.link.id]))[0]).toEqual({ revoked: true })
    expect((await link(sent.token, 'GET', '/link/quote')).status).toBe(404)
  })

  it('a new link revokes the live one and is mailed with the PDF', async () => {
    let quote = await newQuote()
    const sent = await send(quote)
    tokens.push(sent.token)
    quote = sent.answer.quote
    const before = h.ses.mails.length
    // B-CP-011: the new link's mail carries the priced PDF: as Sales worker 403 in words, nothing revoked or mailed; the Owner sends it.
    const bySales = await sales.send('POST', `${quoteUrl(quote.id)}/send-link`, { version: quote.version }, { headers: { 'idempotency-key': key('sales-link') } })
    expect(bySales.status).toBe(403)
    expect((bySales.body as Json).error.issues).toMatchObject([{ path: 'refusal/PRICED_DOCUMENT', message: 'It shows prices: it is sent by someone who sees prices.' }])
    expect(h.ses.mails.length).toBe(before)
    expect((await admin('SELECT "revokedAt" FROM "OneOffLink" WHERE id = $1', [sent.answer.sent.link.id]))[0]).toEqual({ revokedAt: null })
    const renewed = await as(owner, 'POST', `${quoteUrl(quote.id)}/send-link`, { version: quote.version }, 200, { 'idempotency-key': key('link') })
    expect(renewed).toMatchObject({ delivery: 'sent', link: { revokedLinkIds: [sent.answer.sent.link.id], to: BUYER } })
    const mail = h.ses.mails.slice(before).find((entry) => entry.outboundId === renewed.link.emailId)!
    const token = decodeURIComponent(/#token=(\S+)/.exec(textOf(mail.raw))![1]!)
    tokens.push(token)
    expect(mail.raw).toContain(`filename="Offerta ${await ownOf(quote.id)} v1.pdf"`) // Q2 = A: the frozen PDF of this version
    expect((await link(sent.token, 'GET', '/link/quote')).status).toBe(404)
    expect((await link(token, 'GET', '/link/quote')).body.state).toBe('OPEN')
    // The customer declines it, with a reason: the version and the quote DECLINED.
    const declined = await link(token, 'POST', '/link/quote/decline', { versionId: quote.current.id, note: 'Troppo caro' })
    expect(declined.status).toBe(200)
    expect(declined.body.state).toBe('DECLINED')
    expect((await admin('SELECT status, "decisionNote" FROM "QuoteVersion" WHERE id = $1', [quote.current.id]))[0]).toEqual({ status: 'DECLINED', decisionNote: 'Troppo caro' })
    expect((await eventsOf(quote.id)).map((event) => event.type)).toContain('quote.declined')
  })

  it('after the offer’s last day the link says it ended (no expiry job) and lets the customer ask for a new one', async () => {
    const tomorrow = addDays(businessDate(new Date()), 1)
    let quote = await newQuote({ validUntil: tomorrow })
    const sent = await send(quote)
    tokens.push(sent.token)
    quote = sent.answer.quote
    const now = h.clock.now()
    h.clock.set(new Date(`${addDays(tomorrow, 2)}T10:00:00.000Z`))
    try {
      const view = await link(sent.token, 'GET', '/link/quote')
      expect(view.body).toMatchObject({ state: 'EXPIRED', message: `The offer ended on ${tomorrow}. Ask for a new one.`, answers: [] })
      const refused = await link(sent.token, 'POST', '/link/quote/accept', { versionId: quote.current.id, typedName: 'Anna Finta', email: BUYER })
      expect(refused.status).toBe(409)
      const asked = await link(sent.token, 'POST', '/link/quote/new-link', { note: 'Possiamo avere un nuovo link?' })
      expect(asked).toMatchObject({ status: 200, body: { asked: true } })
      expect((await eventsOf(quote.id)).find((event) => event.type === 'quote.link_requested')?.payload).toMatchObject({ quoteId: quote.id, state: 'EXPIRED' })
      expect((await admin('SELECT uses FROM "OneOffLink" WHERE id = $1', [sent.answer.sent.link.id]))[0]).toEqual({ uses: 0 })
    } finally {
      h.clock.set(now)
    }
  })
})

describe('an offer and who sees prices', () => {
  it('its contact sees none: said by the check, refused at the press and for a new link; a copy too', async () => {
    const quote = await newQuote({ customerRef: 'RFQ-NP' })
    await withLoginWithoutPrices(h.database, { tenantId: tenant, partyId: P1, email: BUYER }, async () => {
      const check = await as(owner, 'GET', `${quoteUrl(quote.id)}/send-check`)
      expect(check.ready).toBe(false)
      expect(check.checks.filter((entry: Json) => entry.code === 'READS_NO_PRICES')).toEqual([expect.objectContaining({ path: 'contactId', severity: 'BLOCKS' })])
      const mails = h.ses.mails.length
      expect((await owner.send('POST', `${quoteUrl(quote.id)}/send`, { version: quote.version }, { headers: { 'idempotency-key': key('np') } })).status).toBe(409)
      expect(h.ses.mails).toHaveLength(mails)
    })
    const sent = await send(quote)
    tokens.push(sent.token)
    await withLoginWithoutPrices(h.database, { tenantId: tenant, partyId: P1, email: BUYER }, async () => {
      const mails = h.ses.mails.length
      const again = await owner.send('POST', `${quoteUrl(quote.id)}/send-link`, { version: sent.answer.quote.version }, { headers: { 'idempotency-key': key('np-link') } })
      expect(again.status).toBe(409)
      expect((again.body as Json).error.issues[0].path).toBe('refusal/NO_PRICES')
      expect(h.ses.mails).toHaveLength(mails)
      expect((await admin('SELECT "revokedAt" FROM "OneOffLink" WHERE id = $1', [sent.answer.sent.link.id]))[0]).toEqual({ revokedAt: null })
    })
  })
})

describe('the mail after a yes, and who sees prices', () => {
  it('accepted by a link whose reader sees no prices now: no mail with the paper and the deposit, the audit says why', async () => {
    const sent = await send(await newQuote({ customerRef: 'RFQ-NP-2' }))
    tokens.push(sent.token)
    const quote = sent.answer.quote
    await withLoginWithoutPrices(h.database, { tenantId: tenant, partyId: P1, email: BUYER }, async () => {
      const accepted = await link(sent.token, 'POST', '/link/quote/accept', { versionId: quote.current.id, typedName: 'Anna Finta', email: BUYER })
      expect(accepted.status, JSON.stringify(accepted.body)).toBe(200)
      // The mail of the yes follows the acceptance; asked again it stays as it was.
      expect(await confirmAccept(callerFor(h.database, systemContext(tenant, newId())), { quoteId: quote.id, versionId: quote.current.id })).toEqual({ outboundId: null })
    })
    expect((await one(`SELECT after FROM "AuditLog" WHERE action = 'quotes.confirmAccept' AND "recordId" = $1`, [quote.id])).after).toMatchObject({ mailed: false, why: 'no address' })
  })
})

// ── F-CA-S3 (ca-s S.3; R-B11): after an acceptance, an archived contact is never mailed by default ──
describe('the acceptance confirmation and an archived contact (R-B11)', () => {
  it('accepted in the office (no link address), its contact archived since: no mail to it, the audit says why', async () => {
    const left = 'left.buyer.quote-send@example.com'
    const added = await as(sales, 'POST', `/parties/${P1}/contacts`, { name: 'Made-up Buyer Who Left', email: left, roles: ['ORDERS'] }, 201)
    const contact = (added.party.contacts as Json[]).find((row) => row.email === left)!
    const sent = await send(await newQuote({ contactId: contact.id, customerRef: 'RFQ-CA-S3' }))
    tokens.push(sent.token)
    const quote = sent.answer.quote
    const versionId: string = quote.current.id
    // The contact leaves (archived on the People tab); the customer's signed reply is then recorded by the office: no link.
    await as(sales, 'PATCH', `/parties/${P1}/contacts/${contact.id}`, { version: contact.version, status: 'ARCHIVED' })
    // Two statements in one query: one transaction, the version ACCEPTED first (the acceptance names an ACCEPTED version).
    await admin(
      `UPDATE "QuoteVersion" SET status = 'ACCEPTED', "closedAt" = now() WHERE id = '${versionId}';
       INSERT INTO "QuoteAcceptance" (id, "tenantId", "versionId", "partyId", channel, "signerName", "documentSha256", "termsVersion", "acceptedAt", "requestId")
       VALUES ('${newId()}', '${tenant}', '${versionId}', '${P1}', 'OFFICE', 'Made-up Buyer', (SELECT "documentSha256" FROM "QuoteVersion" WHERE id = '${versionId}'), 'default-business-1', now(), 'made-up-ca-s3')`,
    )
    await admin(`UPDATE "Quote" SET status = 'ACCEPTED' WHERE id = $1`, [quote.id])
    const caller = callerFor(h.database, systemContext(tenant, newId()))
    expect(await confirmAccept(caller, { quoteId: quote.id, versionId })).toEqual({ outboundId: null })
    expect((await admin(`SELECT count(*)::int AS n FROM "EmailOutbound" WHERE "recordId" = $1 AND subject LIKE 'Conferma%'`, [quote.id]))[0]!.n).toBe(0)
    expect((await one(`SELECT after FROM "AuditLog" WHERE action = 'quotes.confirmAccept' AND "recordId" = $1`, [quote.id])).after).toMatchObject({ versionId, mailed: false, why: 'no address' })
  })
})
// ── F-CA-S3 end ──

describe("the customer's answer, written down by the office", () => {
  const today = () => businessDate(new Date())
  const dayAfter = (day: string, days: number) => new Date(Date.parse(`${day}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
  const answerUrl = (quote: Json) => `${quoteUrl(quote.id)}/their-answer`
  const yes = (quote: Json, extra: Json = {}): Json => ({ version: quote.version, versionId: quote.current.id, answer: 'ACCEPTED', way: 'PHONE', name: 'Made-up Buyer', on: today(), ...extra })
  const sentQuote = async (extra: Json = {}) => {
    const sent = await send(await newQuote(extra))
    tokens.push(sent.token)
    return { quote: sent.answer.quote as Json, token: sent.token }
  }

  it('a yes on the phone does what the yes of the link does: the proof, the deposit, the order, the mail that confirms it', async () => {
    const { quote, token } = await sentQuote({ customerRef: 'RFQ-PHONE' })
    const asked = await as(owner, 'GET', answerUrl(quote))
    expect(asked).toMatchObject({ versionId: quote.current.id, revision: 1, sentOn: today(), today: today(), person: false, yesWays: ['PHONE', 'IN_PERSON', 'MAIL', 'SIGNED'], noWithdrawal: false, mayYes: true, name: expect.any(String), confirms: true })
    const press = key('phone')
    const done = await as(owner, 'POST', answerUrl(quote), yes(quote), 200, { 'idempotency-key': press })
    expect(done.quote).toMatchObject({ status: 'ACCEPTED', order: { state: 'MADE' } })
    expect(await one('SELECT channel::text AS channel, "linkId", "emailCheck", "signerName", "documentSha256" = (SELECT "documentSha256" FROM "QuoteVersion" WHERE id = $1) AS "sameDocument" FROM "QuoteAcceptance" WHERE "versionId" = $1', [quote.current.id])).toEqual({
      channel: 'OFFICE',
      linkId: null,
      emailCheck: null,
      signerName: 'Made-up Buyer',
      sameDocument: true,
    })
    expect((await one(`SELECT after FROM "AuditLog" WHERE action = 'quotes.accept' AND "recordId" = $1`, [quote.id])).after).toMatchObject({ writtenDown: true, way: 'PHONE', name: 'Made-up Buyer', on: today() })
    expect((await eventsOf(quote.id)).find((event) => event.type === 'quote.accepted')!.payload).toMatchObject({ channel: 'OFFICE', versionId: quote.current.id, depositAsked: true })
    expect((await admin('SELECT status::text AS status FROM "DepositRequest" WHERE "quoteVersionId" = $1', [quote.current.id]))).toEqual([{ status: 'OPEN' }])
    expect((await admin('SELECT id FROM "SalesOrder" WHERE "quoteVersionId" = $1', [quote.current.id]))).toHaveLength(1)
    // The office reads who said it, how and when, and who wrote it down.
    expect((await as(owner, 'GET', `${quoteUrl(quote.id)}/versions`)).versions[0]).toMatchObject({ acceptance: { channel: 'OFFICE', evidence: null }, writtenDown: { way: 'PHONE', name: 'Made-up Buyer', on: today(), by: expect.any(String) } })
    // The customer reads that we wrote their yes down, by mail and on their link.
    expect((await admin(`SELECT count(*)::int AS n FROM "EmailOutbound" WHERE "recordId" = $1 AND subject LIKE 'Conferma%'`, [quote.id]))[0]!.n).toBe(1)
    expect((await link(token, 'GET', '/link/quote')).body).toMatchObject({ state: 'ACCEPTED', acceptance: { signerName: 'Made-up Buyer' } })
    // The same press again changes nothing; another answer finds it answered.
    await as(owner, 'POST', answerUrl(quote), yes(quote), 200, { 'idempotency-key': press })
    expect((await admin('SELECT id FROM "SalesOrder" WHERE "quoteVersionId" = $1', [quote.current.id]))).toHaveLength(1)
    const late = await as(owner, 'POST', answerUrl(done.quote), yes(done.quote, { versionId: quote.current.id, answer: 'DECLINED' }), 409)
    expect(late.error.words.it).toBe('Questa offerta non aspetta più una risposta: è già arrivata, oppure è stata sostituita o annullata.')
  })

  it('a no keeps their reason, makes no order, and a new version may follow', async () => {
    const { quote } = await sentQuote({ customerRef: 'RFQ-NO' })
    const done = await as(owner, 'POST', answerUrl(quote), yes(quote, { answer: 'DECLINED', reason: 'Made-up: too late for the season.' }))
    expect(done.quote.status).toBe('DECLINED')
    expect(await one('SELECT status::text AS status, "decisionNote" FROM "QuoteVersion" WHERE id = $1', [quote.current.id])).toEqual({ status: 'DECLINED', decisionNote: 'Made-up: too late for the season.' })
    expect(await admin('SELECT id FROM "SalesOrder" WHERE "quoteVersionId" = $1', [quote.current.id])).toEqual([])
    expect((await as(owner, 'POST', `${quoteUrl(quote.id)}/revise`, { version: done.quote.version })).quote.current).toMatchObject({ revision: 2, status: 'DRAFT' })
  })

  it('the day: not before the offer went out, not to come; a yes of its last day counts one day later, a later one does not', async () => {
    const { quote } = await sentQuote({ customerRef: 'RFQ-DAY' })
    const said = async (body: Json, status: number) => (await as(owner, 'POST', answerUrl(quote), yes(quote, body), status)).error?.issues?.[0]
    expect(await said({ on: dayAfter(today(), -1) }, 400)).toMatchObject({ path: 'body/on', words: { it: expect.stringContaining('prima non può aver risposto') } })
    expect(await said({ on: dayAfter(today(), 1) }, 400)).toMatchObject({ path: 'body/on', words: { it: 'Questo giorno deve ancora venire.' } })
    expect(await said({ name: '  ' }, 400)).toMatchObject({ path: 'body/name' })
    // The same offer three days old, whose last day was yesterday (a sent version's days never change: its guards are off for this one write).
    await admin(`SET session_replication_role = replica; UPDATE "QuoteVersion" SET "sentAt" = "sentAt" - interval '3 days', "validUntil" = '${dayAfter(today(), -1)}' WHERE id = '${quote.current.id}'; SET session_replication_role = DEFAULT`)
    // The night's job ran in between: it puts no offer away while such a yes may still be written down.
    expect((await runQuoteValidity({ database: h.database, log: { info() {}, warn() {}, error() {} } })).failed).toBe(0)
    expect(await said({ on: today() }, 400)).toMatchObject({ path: 'body/on', words: { it: expect.stringContaining('questo sì è arrivato dopo') } })
    await as(owner, 'POST', answerUrl(quote), yes(quote, { on: dayAfter(today(), -1) }))
    // The money is asked from today: its last day is not counted from a day before anybody asked for it.
    expect((await one<{ due: string }>('SELECT "dueDate"::text AS due FROM "DepositRequest" WHERE "quoteVersionId" = $1', [quote.current.id])).due).toBe(dayAfter(today(), 7))
    // The mail says how and on which day they said it, never an hour that nobody named.
    const { body } = await one<{ body: string }>(`SELECT m."bodyText" AS body FROM "EmailOutbound" o JOIN "Message" m ON m.id = o."messageId" WHERE o."recordId" = $1 AND o.subject LIKE 'Conferma%'`, [quote.id])
    expect(body).toContain(`data al telefono il ${dayAfter(today(), -1).split('-').reverse().join('/')} da Made-up Buyer`)
    const { acceptedAt } = await one<{ acceptedAt: Date }>('SELECT "acceptedAt" FROM "QuoteAcceptance" WHERE "versionId" = $1', [quote.current.id])
    expect(businessDate(acceptedAt)).toBe(dayAfter(today(), -1))
  })

  it('a private person is bound by a yes in writing or signed, never by a call; a no counts however it is said', async () => {
    const styles = await admin('SELECT id, "brandPartyId" FROM "Style" WHERE "tenantId" = $1 AND "brandPartyId" IS NOT NULL', [tenant])
    await admin('UPDATE "Style" SET "brandPartyId" = NULL WHERE id = ANY($1::uuid[])', [styles.map((style) => style.id)])
    try {
      const party = (await as(sales, 'POST', '/parties', { code: 'T-PRIVATE', legalName: 'Made-up Rider', roles: ['CUSTOMER'], language: 'it', addresses: [{ kinds: ['BILL_TO', 'SHIP_TO'], line1: 'Via Finta 2', postalCode: '20100', city: 'Milano', province: 'MI', country: 'IT' }], contacts: [{ name: 'Made-up Rider', email: 'rider@example.com', roles: ['ORDERS'] }] }, 201)).party
      await admin(`UPDATE "Party" SET kind = 'PERSON' WHERE id = $1`, [party.id])
      const { quote } = await sentQuote({ partyId: party.id })
      expect(await as(owner, 'GET', answerUrl(quote))).toMatchObject({ person: true, yesWays: ['MAIL', 'SIGNED'] })
      const refused = await as(owner, 'POST', answerUrl(quote), yes(quote), 400)
      expect(refused.error.issues[0]).toMatchObject({ path: 'body/way', words: { it: expect.stringContaining('solo da un sì scritto o firmato') } })
      expect((await as(owner, 'POST', answerUrl(quote), yes(quote, { way: 'MAIL' }))).quote.status).toBe('ACCEPTED')
    } finally {
      for (const style of styles) await admin('UPDATE "Style" SET "brandPartyId" = $2 WHERE id = $1', [style.id, style.brandPartyId])
    }
  })

  it('a new version is being made, or nothing was sent: there is nothing to answer; who may not send or not make orders does not write it', async () => {
    const draft = await newQuote({ customerRef: 'RFQ-DRAFT' })
    expect((await as(owner, 'POST', answerUrl(draft), yes(draft), 409)).error.words.it).toContain('non è ancora partita')
    const { quote } = await sentQuote({ customerRef: 'RFQ-REV' })
    const revised = (await as(owner, 'POST', `${quoteUrl(quote.id)}/revise`, { version: quote.version })).quote
    const held = await as(owner, 'POST', answerUrl(quote), yes(revised, { versionId: quote.current.id }), 409)
    expect(held.error.words.it).toContain('Si sta preparando una nuova versione')
    // Sales of this factory sees no prices: the server says who writes it down.
    expect((await as(sales, 'GET', answerUrl(quote), undefined, 403)).error.words.it).toContain('la registra chi vede i prezzi')
    expect((await as(sales, 'POST', answerUrl(quote), yes(revised, { versionId: quote.current.id }), 403)).error.words.it).toContain('la registra chi vede i prezzi')
    for (const [session, status] of [['viewer', 403], ['floor', 403], ['partner', 403], ['companyB', 404], ['otherTenant', 404]] as const) {
      const answer = await walls.inject({ method: 'POST', url: answerUrl(quote), headers: { 'x-test-session': session, 'idempotency-key': key('wall') }, payload: yes(quote) })
      expect([session, answer.statusCode]).toEqual([session, status])
    }
  })
})

// gh-s1-mail-links (glitch hunt 12-07, T1): a live server with mail off (own-server: no SES identity). The send's mail threw 400 "No
// sending address" inside its one command, so nothing was frozen, no link was made and no quote could ever be accepted.
describe('gh-s1-mail-links: no sending address (mail off) — the quote is sent all the same, its link answered once', () => {
  const mailOff = (on: boolean) => admin(`UPDATE "EmailIdentity" SET status = $3::"EmailIdentityStatus" WHERE "tenantId" = $1 AND "companyId" = $2 AND kind = 'CONVERSATION'`, [tenant, companyA, on ? 'DISABLED' : 'ACTIVE'])
  afterAll(async () => {
    await mailOff(false)
  })

  it('send-check says so; Send freezes, makes the link and answers it once; no mail; a replay hands nothing; Send a new link the same', async () => {
    let quote = await newQuote()
    await mailOff(true)
    expect(await as(owner, 'GET', `${quoteUrl(quote.id)}/send-check`)).toMatchObject({ ready: true, mailReady: false })
    const mails = h.ses.mails.length
    const outbound = async () => (await one<{ n: number }>('SELECT count(*)::int AS n FROM "EmailOutbound"')).n
    const outboundBefore = await outbound()
    const sendKey = key('mail-off-send')
    const answer = await as(owner, 'POST', `${quoteUrl(quote.id)}/send`, { version: quote.version }, 200, { 'idempotency-key': sendKey })
    expect(answer).toMatchObject({ delivery: null, quote: { status: 'SENT', current: { status: 'SENT', revision: 1 } }, sent: { emailId: null, to: BUYER } })
    expect(answer.linkOnce.url).toMatch(/\/l#token=/)
    expect(h.ses.mails.length).toBe(mails)
    expect(await outbound()).toBe(outboundBefore)
    const token = decodeURIComponent(/#token=(\S+)/.exec(answer.linkOnce.url)![1]!)
    tokens.push(token)
    // The link the office passes on is the real one: the customer opens the quote with it.
    expect((await link(token, 'GET', '/link/quote')).body.state).toBe('OPEN')
    expect((await one('SELECT after FROM "AuditLog" WHERE action = $1 AND "recordId" = $2', ['quotes.send', quote.id])).after).toMatchObject({ outboundId: null, mailed: false })
    // A replay of the same key never hands the link twice.
    const again = await as(owner, 'POST', `${quoteUrl(quote.id)}/send`, { version: quote.version }, 200, { 'idempotency-key': sendKey })
    expect(again).toMatchObject({ delivery: null, linkOnce: null })
    quote = answer.quote
    // Send a new link: made, the old one revoked, answered once; still no mail.
    const renewed = await as(owner, 'POST', `${quoteUrl(quote.id)}/send-link`, { version: quote.version }, 200, { 'idempotency-key': key('mail-off-link') })
    expect(renewed).toMatchObject({ delivery: null, link: { revokedLinkIds: [answer.sent.link.id], emailId: null } })
    const second = decodeURIComponent(/#token=(\S+)/.exec(renewed.linkOnce.url)![1]!)
    tokens.push(second)
    expect((await link(token, 'GET', '/link/quote')).status).toBe(404)
    expect((await link(second, 'GET', '/link/quote')).body.state).toBe('OPEN')
    expect(h.ses.mails.length).toBe(mails)
    expect(await outbound()).toBe(outboundBefore)
    await mailOff(false)
    // Mail works again: it stands in the list of what waited, and goes from there by its own command; then it waits no more.
    const waited = async () => ((await as(owner, 'GET', '/integrations/mailbox/waited')).papers as Json[]).filter((paper) => paper.id === quote.id)
    const [paper] = await waited()
    expect(paper).toMatchObject({ kind: 'QUOTE', number: quote.number, to: BUYER, newLink: true, blocked: false, version: renewed.quote.version })
    const sent = await as(owner, 'POST', `${quoteUrl(quote.id)}/send-link`, { version: paper!.version }, 200, { 'idempotency-key': key('mail-on-link') })
    expect(sent).toMatchObject({ delivery: 'sent', linkOnce: null })
    expect(await waited()).toEqual([])
    expect((await link(second, 'GET', '/link/quote')).status).toBe(404) // the one given by hand stopped
  })
})

describe('a customer without tax details: sent, accepted and frozen without VAT', () => {
  const NICK = 'nick@example.com'
  let quote: Json
  let token: string
  let answer: Json
  let styles: Json[] = []

  // The seed's styles are the brand's own (private label): they are anybody's while this customer buys them.
  beforeAll(async () => {
    styles = await admin('SELECT id, "brandPartyId" FROM "Style" WHERE "tenantId" = $1 AND "brandPartyId" IS NOT NULL', [tenant])
    await admin('UPDATE "Style" SET "brandPartyId" = NULL WHERE id = ANY($1::uuid[])', [styles.map((style) => style.id)])
  })
  afterAll(async () => {
    for (const style of styles) await admin('UPDATE "Style" SET "brandPartyId" = $2 WHERE id = $1', [style.id, style.brandPartyId])
  })

  it('is sent: the mail, the PDF text and the link page say that VAT comes with the invoice', async () => {
    const party = (await as(sales, 'POST', '/parties', { code: 'T-NICK', legalName: 'Nick', roles: ['CUSTOMER'], language: 'en', addresses: [{ kinds: ['BILL_TO', 'SHIP_TO'], line1: 'Via Finta 1', postalCode: '20100', city: 'Milano', province: 'MI', country: 'IT' }], contacts: [{ name: 'Nick', email: NICK, roles: ['ORDERS'] }] }, 201)).party
    quote = await newQuote({ partyId: party.id })
    expect((await as(owner, 'GET', quoteUrl(quote.id))).quote.current).toMatchObject({ taxMode: null, netAmount: 624000, vatAmount: 0, grossAmount: 624000 })
    const check = await as(sales, 'GET', `${quoteUrl(quote.id)}/send-check`)
    expect(check).toMatchObject({ ready: true, checks: [expect.objectContaining({ code: 'VAT_UNDECIDED', severity: 'WARNING' })] })
    expect(check.message).toContain('The prices are without VAT: VAT comes with the invoice.')
    ;({ answer, token } = await send(quote, { message: 'Hi Nick, as agreed.' }))
    tokens.push(token)
    expect(answer.delivery).toBe('sent')
    expect(textOf(h.ses.mails.find((entry) => entry.outboundId === answer.sent.emailId)!.raw)).toContain('The prices are without VAT: VAT comes with the invoice.')
    // Frozen as it is: no tax mode and no tax ids, never a guessed one.
    const [version] = await versionsOf(quote.id)
    expect(version!.billTo).toMatchObject({ legalName: 'Nick', taxMode: null, country: 'IT' })
    expect(version!.billTo).not.toHaveProperty('vatNumber')
    const view = (await link(token, 'GET', '/link/quote')).body
    expect(view).toMatchObject({ state: 'OPEN', quote: { priceBasis: 'NET', totals: { net: 624000, vat: [], gross: 624000 } } })
    expect(view.quote.lines.map((line: Json) => [line.vatRatePct, line.vatNature])).toEqual([[null, null], [null, null]])
    expect(JSON.stringify(view.quote.terms)).toContain('VAT comes with the invoice')
  })

  it('tax details added after the send change nothing of what was sent; it is accepted as sent', async () => {
    const before = (await versionsOf(quote.id))[0]!
    await admin(`INSERT INTO "PartyTaxIdentity" (id, "tenantId", "partyId", country, "taxMode", "vatNumber", "validFrom") VALUES ($1, $2, $3, 'IT', 'IT_B2B', 'IT00000001016', '2026-01-01')`, [newId(), tenant, quote.partyId])
    const accepted = await link(token, 'POST', '/link/quote/accept', { versionId: quote.current.id, typedName: 'Nick', email: NICK })
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200)
    // The deposit is 30 % of the total without VAT.
    expect(accepted.body).toMatchObject({ state: 'ACCEPTED', deposit: { amount: 187200, status: 'OPEN' } })
    const after = (await versionsOf(quote.id))[0]!
    expect(after).toMatchObject({ status: 'ACCEPTED', documentSha256: before.documentSha256, billTo: before.billTo })
    expect(await one('SELECT "taxMode"::text AS "taxMode", "vatAmount", "grossAmount" FROM "QuoteVersion" WHERE id = $1', [quote.current.id])).toEqual({ taxMode: null, vatAmount: 0, grossAmount: 624000 })
    expect((await eventsOf(quote.id)).find((event) => event.type === 'quote.accepted')!.payload).toMatchObject({ taxMode: null })
  })
})

describe('a margin that rests on a cost the sender wrote by hand', () => {
  const idOf = async (email: string) => (await one<{ id: string }>('SELECT id FROM "User" WHERE email = $1', [email])).id
  /** `by` wrote the cost of line 10; `other` that of line 20. */
  const byHand = async (by: string | null, { other }: { other?: string } = {}) => {
    const quote = await newQuote()
    for (const [seq, who] of [[10, by], ...(other ? [[20, other]] : [])] as [number, string | null][]) {
      await admin(`UPDATE "QuoteLine" l SET "costSnapshot" = coalesce(l."costSnapshot", '{}'::jsonb) || jsonb_build_object('standard', jsonb_strip_nulls(jsonb_build_object('from', 'HAND', 'amount', '200', 'by', $2::text)))
                     FROM "QuoteVersion" v WHERE v.id = l."versionId" AND v."quoteId" = $1 AND l.seq = $3`, [quote.id, who, seq])
    }
    return (await as(owner, 'GET', quoteUrl(quote.id))).quote as Json
  }
  const asks = async (browser: Browser, id: string) => (await as(browser, 'GET', `${quoteUrl(id)}/send-check`)).checks.filter((entry: Json) => entry.code === 'APPROVAL_NEEDED').map((entry: Json) => entry.severity)

  it('asks another person first, and says it for who wrote it alone; approved, it goes', async () => {
    const mine = await byHand(await idOf('olga.owner@seed-a.example.com'))
    expect(mine.approval).toMatchObject({ needed: true, another: true })
    expect(mine.approval.rules.find((rule: Json) => rule.reason === 'MARGIN_FLOOR')).toMatchObject({ known: true, broken: true, ownCost: true, lines: [10] })
    expect(await asks(owner, mine.id)).toEqual(['BLOCKS'])
    // Somebody else who may approve a margin sends it: they are the second person. One who may only send is none.
    expect(await asks(finance, mine.id)).toEqual([])
    expect(await asks(sales, mine.id)).toEqual(['BLOCKS'])
    const refused = await as(owner, 'POST', `${quoteUrl(mine.id)}/send`, { version: mine.version }, 409, { 'idempotency-key': key('own') })
    expect(refused.error.issues.map((issue: Json) => issue.path)).toContain('approval')
    const asked = (await as(owner, 'POST', `${quoteUrl(mine.id)}/approval`, { version: mine.version })).quote
    const row = (await as(finance, 'GET', `/sales/quote-approvals?view=waiting`)).approvals.find((entry: Json) => entry.quoteId === mine.id)
    expect(row).toMatchObject({ ownCost: true, reasons: ['MARGIN_FLOOR'], mayDecide: true })
    // Who decides reads why it was asked, not a margin under the floor.
    expect((await as(finance, 'GET', quoteUrl(mine.id))).quote.approval.rules.find((rule: Json) => rule.reason === 'MARGIN_FLOOR')).toMatchObject({ ownCost: true })
    const approved = (await as(finance, 'POST', `${quoteUrl(mine.id)}/approval/approve`, { version: asked.version })).quote
    expect((await send(approved)).answer.quote.status).toBe('SENT')
  })

  it('who wrote the cost does not decide the request of somebody else about it', async () => {
    const mine = await byHand(await idOf('olga.owner@seed-a.example.com'))
    const asked = (await as(sales, 'POST', `${quoteUrl(mine.id)}/approval`, { version: mine.version })).quote
    const rowOf = async (browser: Browser) => (await as(browser, 'GET', `/sales/quote-approvals?view=all&quoteId=${mine.id}`)).approvals[0]
    expect(await rowOf(owner)).toMatchObject({ ownCost: true, mayDecide: false, held: 'OWN_COST' })
    expect((await as(owner, 'GET', quoteUrl(mine.id))).quote.approval.requests[0]).toMatchObject({ yourCost: true })
    await as(owner, 'POST', `${quoteUrl(mine.id)}/approval/approve`, { version: asked.version }, 403)
    expect(await rowOf(finance)).toMatchObject({ mayDecide: true, held: null })
    // Today calls who may decide it, never who wrote the cost.
    const today = async (browser: Browser) => ((await as(browser, 'GET', '/home/today')).items as Json[]).some((item) => item.kind === 'QUOTE_APPROVAL' && item.record.id === mine.id)
    expect([await today(finance), await today(owner)]).toEqual([true, false])
    expect((await as(finance, 'POST', `${quoteUrl(mine.id)}/approval/approve`, { version: asked.version })).quote.status).toBe('APPROVED')
  })

  it('two people wrote a cost each: a quote never waits for nobody', async () => {
    const olga = await idOf('olga.owner@seed-a.example.com')
    const fabio = await idOf('fabio.finance@seed-a.example.com')
    const linesOf = async (id: string) => (await as(finance, 'GET', quoteUrl(id))).quote.approval.rules.find((rule: Json) => rule.ownCost)?.lines
    // A third person asks about both. Each of the two wrote one: one of them decides, and the history says so.
    const both = await byHand(olga, { other: fabio })
    const asked = (await as(sales, 'POST', `${quoteUrl(both.id)}/approval`, { version: both.version })).quote
    // (Sales sees no margin, so nothing of its reason.)
    expect(await linesOf(both.id)).toEqual([10, 20])
    expect((await as(owner, 'POST', `${quoteUrl(both.id)}/approval/approve`, { version: asked.version })).quote.status).toBe('APPROVED')
    expect((await one<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE action = 'quotes.approve' AND "recordId" = $1`, [both.id])).after.costByHand).toEqual({ lines: [10], said: expect.stringContaining('nobody else may approve a margin') })
    // One of the two asks: only the line that nobody else has looked at is asked about, and the other one decides.
    const mine = await byHand(olga, { other: fabio })
    const own = (await as(owner, 'POST', `${quoteUrl(mine.id)}/approval`, { version: mine.version })).quote
    expect(await linesOf(mine.id)).toEqual([10])
    expect((await as(finance, 'POST', `${quoteUrl(mine.id)}/approval/approve`, { version: own.version })).quote.status).toBe('APPROVED')
  })

  it('under the floor as well: both are said, before it is asked and after, with the lines written by hand', async () => {
    const ruleOf = async (id: string) => (await as(finance, 'GET', quoteUrl(id))).quote.approval.rules.find((rule: Json) => rule.reason === 'MARGIN_FLOOR')
    const both = { broken: true, ownCost: true, alsoUnder: true, message: expect.stringMatching(/margin .*Line 10 was written by hand/) }
    let mine = await byHand(await idOf('olga.owner@seed-a.example.com'))
    for (const line of mine.lines) mine = (await as(owner, 'PATCH', `${quoteUrl(mine.id)}/lines/${line.id}`, { version: mine.version, unitPrice: '300' })).quote
    expect(mine.approval.rules.find((rule: Json) => rule.reason === 'MARGIN_FLOOR')).toMatchObject(both)
    await as(sales, 'POST', `${quoteUrl(mine.id)}/approval`, { version: mine.version })
    expect(await ruleOf(mine.id)).toMatchObject(both)
  })

  it('a writer who was not kept counts as the one who sends', async () => {
    expect(await asks(owner, (await byHand(null)).id)).toEqual(['BLOCKS'])
  })

  it('with nobody else who may approve it goes by itself, and the history says so', async () => {
    const fabio = await idOf('fabio.finance@seed-a.example.com')
    await admin(`UPDATE "RoleAssignment" SET "validTo" = now() - interval '1 minute' WHERE "userId" = $1`, [fabio])
    try {
      const mine = await byHand(await idOf('olga.owner@seed-a.example.com'))
      expect(mine.approval).toMatchObject({ needed: false, another: false })
      const { answer } = await send(mine)
      expect(answer.quote.status).toBe('SENT')
      expect((await one<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE action = 'quotes.send' AND "recordId" = $1`, [mine.id])).after.costByHand).toEqual({ lines: [10], said: expect.stringContaining('nobody else may approve') })
    } finally {
      await admin(`UPDATE "RoleAssignment" SET "validTo" = NULL WHERE "userId" = $1`, [fabio])
    }
  })
})

describe('walls (A1 §2.2, §2.6)', () => {
  it('a link session sees only its own quote: another party is behind the wall, another purpose opens no quote', async () => {
    const quote = (await as(sales, 'POST', '/sales/quotes', { companyId: companyA, partyId: P3 }, 201)).quote
    const row = await one<{ id: string }>('SELECT id FROM "OneOffLink" WHERE "recordId" = $1 LIMIT 1', [first.id])
    const seen = await h.database.withScope({ audience: 'partner', tenantId: tenant, actorId: row!.id, partyId: P1 }, async (client) => ({
      own: await client.quote.findUnique({ where: { id: first.id }, select: { id: true } }),
      other: await client.quote.findUnique({ where: { id: quote.id }, select: { id: true } }),
      deposit: await client.depositRequest.findFirst({ where: { quoteVersionId: first.current.id }, select: { id: true } }),
    }))
    expect(seen.own).toEqual({ id: first.id })
    expect(seen.other).toBeNull()
    expect(seen.deposit).not.toBeNull()
    // A token whose party part was changed finds nothing: the uniform 404.
    const [tenantPart, , linkPart, secret] = tokens[1]!.split('.')
    expect((await link([tenantPart, P3, linkPart, secret].join('.'), 'GET', '/link/quote')).status).toBe(404)
  })

  it('floor and portal sessions are refused; another tenant and another company see nothing', async () => {
    const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown) => walls.inject({ method, url, headers: { 'x-test-session': session }, ...(payload === undefined ? {} : { payload: payload as object }) })
    expect((await call('floor', 'POST', `${quoteUrl(first.id)}/send`, { version: 1 })).statusCode).toBe(403)
    expect((await call('partner', 'POST', `${quoteUrl(first.id)}/send`, { version: 1 })).statusCode).toBe(403)
    expect((await call('companyB', 'GET', `${quoteUrl(first.id)}/versions`)).statusCode).toBe(404)
    expect((await call('otherTenant', 'GET', `${quoteUrl(first.id)}/versions`)).statusCode).toBe(404)
    expect((await call('viewer', 'POST', `${quoteUrl(first.id)}/send`, { version: 1 })).statusCode).toBe(403)
    expect((await call('viewer', 'GET', `/link/quote`)).statusCode).toBe(403)
  })

  it('the token is in no answer, row, audit entry, event or receipt: only in the mail', async () => {
    expect(tokens.length).toBeGreaterThanOrEqual(5)
    const secrets = tokens.map((token) => token.split('.')[3]!)
    const dump = JSON.stringify([
      await admin('SELECT before, after, reason FROM "AuditLog"'),
      await admin('SELECT payload FROM "OutboxEvent"'),
      await admin('SELECT response FROM "IdempotencyReceipt"'),
      await admin('SELECT "bodyText" FROM "Message"'),
      await admin('SELECT * FROM "EmailOutbound"'),
      await admin('SELECT * FROM "LinkEvidence"'),
      await admin('SELECT "requestSummary", "responseSummary" FROM "IntegrationCall"'),
      firstSent,
    ])
    for (const secret of secrets) expect(dump).not.toContain(secret)
  })
})

describe("the company's bank account (Q12; a step-up to change it)", () => {
  const url = `/companies/${companyA}/bank-details`

  it('finance reads it; a change without a fresh step-up is refused; sales may not change it', async () => {
    const read = await as(finance, 'GET', url)
    expect(read).toMatchObject({ companyId: companyA, bank: { accountHolder: 'Seed Company A', iban: EXAMPLE_IBAN_IT, bic: null } })
    const refused = await finance.send('PUT' as 'POST', url, { version: read.version, accountHolder: 'Seed Company A', iban: EXAMPLE_IBAN_DE, bic: null, bankName: null })
    expect(refused.status).toBe(403)
    expect(refused.body.error.issues).toEqual([expect.objectContaining({ path: 'stepUp' })])
    expect((await sales.send('PUT' as 'POST', url, { version: read.version, accountHolder: 'X', iban: EXAMPLE_IBAN_DE, bic: null, bankName: null })).status).toBe(403)
  })

  it('with a step-up: a bad IBAN is refused; a good one is saved, audited from → to, and the owners are told (masked)', async () => {
    await stepUp(h, finance, financeSecret)
    const read = await as(finance, 'GET', url)
    const bad = await finance.send('PUT' as 'POST', url, { version: read.version, accountHolder: 'Seed Company A', iban: 'DE89370400440532013001', bic: null, bankName: null })
    expect(bad.status).toBe(400)
    expect(bad.body.error.issues[0]).toMatchObject({ path: 'body/iban' })
    const saved = await as(finance, 'PUT', url, { version: read.version, accountHolder: 'Seed Company A', iban: 'de89 3704 0044 0532 0130 00', bic: 'EXMPDEFFXXX', bankName: 'Banca Esempio' })
    expect(saved.bank).toEqual({ accountHolder: 'Seed Company A', iban: EXAMPLE_IBAN_DE, bic: 'EXMPDEFFXXX', bankName: 'Banca Esempio' })
    const audit = await one(`SELECT before, after FROM "AuditLog" WHERE action = 'companies.bank.save' AND "recordId" = $1`, [companyA])
    expect(audit).toEqual({ before: { accountHolder: 'Seed Company A', iban: EXAMPLE_IBAN_IT, bic: null, bankName: 'Seed example bank' }, after: { accountHolder: 'Seed Company A', iban: EXAMPLE_IBAN_DE, bic: 'EXMPDEFFXXX', bankName: 'Banca Esempio' } })
    const event = await one(`SELECT payload FROM "OutboxEvent" WHERE type = 'company.bank_details_changed'`)
    expect(event!.payload).toEqual({ companyId: companyA, fields: ['iban', 'bic', 'bankName'], ibanBefore: 'IT60…3456', ibanAfter: 'DE89…3000', endsBefore: '3456', endsAfter: '3000', byId: expect.any(String) })
  })

  it('the floor role cannot read the columns; the database refuses a bad IBAN for every login', async () => {
    await expect(h.database.withScope({ audience: 'floor', tenantId: tenant, actorId: newId(), siteId: siteA }, (client) => client.company.findUnique({ where: { id: companyA }, select: { iban: true } }))).rejects.toThrow(/permission denied/)
    expect(await h.database.withScope({ audience: 'floor', tenantId: tenant, actorId: newId(), siteId: siteA }, (client) => client.company.findUnique({ where: { id: companyA }, select: { legalName: true } }))).toEqual({ legalName: 'Seed Company A' })
    await expect(admin(`UPDATE "Company" SET iban = 'IT60 X054' WHERE id = $1`, [companyB])).rejects.toThrow(/company: the IBAN of .* is not an IBAN/)
    await expect(admin(`UPDATE "Company" SET "bankName" = 'Banca' WHERE id = $1`, [companyB])).rejects.toThrow(/bank details without an IBAN/)
  })
})

// ── B-SA-004b (Sales page plan P17') ──
/**
 * Every quote.* event names its quote's own customer (`partyId`, from the quote row the command read; never a caller's value),
 * so an office person limited to some customers is sent the live changes of their own customers' quotes and never another's.
 * The commands above: the send, a new link, a new version, the customer's accept, decline and ask for a new link (a link
 * write: the quote is read in the command, never the link's caller).
 */
describe('live: every quote event names its quote’s customer (B-SA-004b)', () => {
  it('each quote.* row the send, the link, the new version and the answers wrote carries partyId = the quote row’s own', async () => {
    const rows = await admin<{ type: string; party: string | null; own: string }>(
      `SELECT e.type, e.payload->>'partyId' AS party, q."partyId"::text AS own
         FROM "OutboxEvent" e JOIN "Quote" q ON q.id = (e.payload->>'quoteId')::uuid
        WHERE e.type LIKE 'quote.%'
        ORDER BY e.type, e.id`,
    )
    expect([...new Set(rows.map((row) => row.type))]).toEqual(expect.arrayContaining(['quote.sent', 'quote.link_sent', 'quote.revised', 'quote.declined', 'quote.link_requested', 'quote.accepted']))
    expect(rows.filter((row) => row.party !== row.own)).toEqual([])
  })
})
// ── end B-SA-004b ──
