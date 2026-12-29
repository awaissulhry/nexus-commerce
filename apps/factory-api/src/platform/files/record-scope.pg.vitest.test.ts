import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds and fixtures are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedFiles } from '../../../../../packages/factory-db/seed/files'
import { seed as seedNumbering } from '../../../../../packages/factory-db/seed/numbering'
import { seed as seedParties } from '../../../../../packages/factory-db/seed/parties'
import { seed as seedProduct } from '../../../../../packages/factory-db/seed/product'
import { seed as seedSales } from '../../../../../packages/factory-db/seed/sales'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { seedSecondBrand, type SecondBrand } from '../../../../../packages/factory-db/src/testing/second-brand'
import { buildApp } from '../../core/app'
import { testAuthenticator, type SessionContext } from '../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { EVERY_CUSTOMER_RECORDS } from '../audit/history-scope'
import { startHarness, type Harness } from '../auth/sessions/testing/harness'
import { readsThroughModule } from './owned'

/**
 * B-PR-44 (the production lane's finding in B-TH-029's area; Decision 17: "a customer limit covers customer records"; Owner rule
 * 2026-11-16: "One brand must not be able to see anything related to any other brand. But we, as the production unit, should be
 * able to see it all"). A file of an order line or a quote line (a configured line's artwork) is read through its order or
 * quote: a person limited to customer B gets 404 on customer A's line file — by id, download, preview, versions, history — and
 * never sees it in the line's list, nor changes it (share, delete); customer A's own limited person opens it; the factory reads it
 * all. A line whose order is gone opens only for every-customer readers (fail closed); a type that names no customer keeps the
 * company check for everyone. Use on reads a line's customer through its order too.
 *
 * Two brands of one tenant: P1 (the seeds' customer, SEED-SO-0001 and its quote's lines: Brand Alpha) and the second brand of
 * factory-db's testing/second-brand.ts (SEED-SO-B001: Brand Beta). Run with `node scripts/factory/run-pg-tests.mjs platform/files/record-scope`.
 */

let h: Harness
let app: FastifyInstance
let second: SecondBrand
const NS = 'files-record-scope'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')
const SO1 = seedUuid(NS, 'sales:SO1')
type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
let counter = 0
const office = (permissions: Permission[], parties: Grant['parties'] = 'all'): SessionContext => ({ audience: 'office', tenantId: T, actorId: newId(), grants: [{ permissions, companies: 'all', sites: 'all', parties }] })
// Session 6 (N22): + quotes.view, the right of a quote's own files (../threads/records THREAD_GATES); the customer limit is what is tested here.
const WORK: Permission[] = ['files.read', 'files.upload', 'files.manage', 'files.delete', 'quotes.view']
const SESSIONS: Record<string, () => SessionContext> = {
  everyBrand: () => office(WORK),
  alphaOnly: () => office(WORK, [P1]),
  betaOnly: () => office(WORK, [second.partyId]),
  // Session 6 (N22): reads files, never quotes (the designer's and production's rights here).
  noQuotes: () => office(['files.read']),
}

async function call(session: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, body?: unknown): Promise<{ status: number; body: Json }> {
  const response = await app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': `record-scope-${++counter}-${newId()}` }) }, ...(body === undefined ? {} : { payload: body as object }) })
  return { status: response.statusCode, body: response.json() as Json }
}
async function uploaded(name: string, record: { recordType: string; recordId: string }): Promise<Json> {
  const body = Buffer.from(`%PDF-1.7 made-up line artwork of the record-scope test: ${name}`)
  const announced = await call('everyBrand', 'POST', '/files', { companyId: companyA, kind: 'DOCUMENT', originalName: name, contentType: 'application/pdf', sizeBytes: body.length, sha256: createHash('sha256').update(body).digest('hex'), ...record })
  expect(announced.status, JSON.stringify(announced.body)).toBe(201)
  expect((await app.inject({ method: 'PUT', url: announced.body.upload.url, headers: announced.body.upload.headers, payload: body })).statusCode).toBe(200)
  const done = await call('everyBrand', 'POST', `/files/${announced.body.file.id}/complete`)
  expect(done.status, JSON.stringify(done.body)).toBe(200)
  return done.body.file
}

const ORDER_LINE_FILE = 'Brand Alpha order line artwork (made up).pdf'
// No priced stem in the name ("quote" makes an office upload priced: priced-name.ts): this file is read without the price grain.
const QUOTE_LINE_FILE = 'Brand Alpha line logo (made up).pdf'
/** An AVAILABLE office file of a record, written straight into the table (a version's proofs have their own upload route). */
async function plantedFile(name: string, recordType: string, recordId: string): Promise<string> {
  const id = newId()
  const store = (await admin<{ id: string }>(`SELECT id::text FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, [T]))[0]!.id
  await admin(
    `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "availableAt")
     VALUES ($1, $2, $3, $4, $5, 'DOCUMENT', $6, 'application/pdf', 100, $7, $8, $9, 'AVAILABLE', ARRAY['OFFICE']::"FileAudience"[], now())`,
    [id, T, companyA, recordType, recordId, name, createHash('sha256').update(id).digest('hex'), store, `t/${T}/c/${companyA}/2026/${newId()}`],
  )
  return id
}

let orderLine: string
let quoteLine: string
let orderLineFile: Json
let quoteLineFile: Json
let orphanFile: Json
let plainFile: Json

beforeAll(async () => {
  h = await startHarness('files_record_scope')
  h.clock.set(new Date())
  for (const seed of [seedCore, seedNumbering, seedParties, seedFiles, seedProduct, seedSales]) await seed({ db: h.database, namespace: NS })
  second = await seedSecondBrand({ db: h.database, namespace: NS })
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider = 'R2'`, [T])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null) },
  )
  orderLine = (await admin<{ id: string }>('SELECT id::text FROM "SalesOrderLine" WHERE "tenantId" = $1 AND "orderId" = $2 ORDER BY id LIMIT 1', [T, SO1]))[0]!.id
  quoteLine = (await admin<{ id: string }>('SELECT ql.id::text FROM "QuoteLine" ql JOIN "QuoteVersion" qv ON qv.id = ql."versionId" JOIN "Quote" q ON q.id = qv."quoteId" WHERE ql."tenantId" = $1 AND q."partyId" = $2 ORDER BY ql.id LIMIT 1', [T, P1]))[0]!.id
  orderLineFile = await uploaded(ORDER_LINE_FILE, { recordType: 'SalesOrderLine', recordId: orderLine })
  quoteLineFile = await uploaded(QUOTE_LINE_FILE, { recordType: 'QuoteLine', recordId: quoteLine })
  // A line whose order is gone (its id names no line): the customer cannot be read.
  orphanFile = await uploaded('Orphan line artwork (made up).pdf', { recordType: 'SalesOrderLine', recordId: newId() })
  // A record type that names no customer: the company decides, as before.
  plainFile = await uploaded('Chemical safety sheet (made up).pdf', { recordType: 'Chemical', recordId: newId() })
}, 300_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('B-PR-44: an order line’s and a quote line’s file follow their order and quote (Decision 17)', () => {
  it('a person limited to customer B gets 404 on customer A’s line files by id, download, preview, versions and history, and lists none', async () => {
    for (const [file, line, type, name] of [
      [orderLineFile, orderLine, 'SalesOrderLine', ORDER_LINE_FILE],
      [quoteLineFile, quoteLine, 'QuoteLine', QUOTE_LINE_FILE],
    ] as const) {
      for (const url of [`/files/${file.id}`, `/files/${file.id}/download`, `/files/${file.id}/preview`, `/files/${file.id}/versions`, `/files/${file.id}/history`, `/files/${file.id}/markups`]) {
        const answer = await call('betaOnly', 'GET', url)
        expect(answer.status, `${type} ${url}: ${JSON.stringify(answer.body)}`).toBe(404)
        expect(JSON.stringify(answer.body)).not.toContain(name)
      }
      const list = await call('betaOnly', 'GET', `/files?recordType=${type}&recordId=${line}`)
      expect(list.body.files, type).toEqual([])
      expect(JSON.stringify(list.body)).not.toContain(name)
    }
  })

  it('nor changes them by id: share, delete, a new version, a tag', async () => {
    expect((await call('betaOnly', 'PUT', `/files/${orderLineFile.id}/visibility`, { visibility: ['OFFICE'], version: orderLineFile.version })).status).toBe(404)
    expect((await call('betaOnly', 'DELETE', `/files/${quoteLineFile.id}?version=${quoteLineFile.version}`)).status).toBe(404)
    expect((await call('betaOnly', 'POST', `/files/${orderLineFile.id}/versions`, { originalName: 'v2.pdf', contentType: 'application/pdf', sizeBytes: 10, sha256: 'a'.repeat(64) })).status).toBe(404)
    expect((await call('betaOnly', 'PUT', `/files/${orderLineFile.id}/document`, { category: 'OTHER', version: orderLineFile.version })).status).toBe(404)
    expect((await admin('SELECT status::text FROM "StoredFile" WHERE id = $1', [quoteLineFile.id]))[0]).toEqual({ status: 'AVAILABLE' })
  })

  it('customer A’s own limited person opens them and lists them; the factory reads them all', async () => {
    for (const session of ['alphaOnly', 'everyBrand']) {
      for (const [file, line, type] of [
        [orderLineFile, orderLine, 'SalesOrderLine'],
        [quoteLineFile, quoteLine, 'QuoteLine'],
      ] as const) {
        expect((await call(session, 'GET', `/files/${file.id}`)).status, `${session} ${type}`).toBe(200)
        expect((await call(session, 'GET', `/files/${file.id}/download`)).status, `${session} ${type}`).toBe(200)
        expect((await call(session, 'GET', `/files?recordType=${type}&recordId=${line}`)).body.files.map((one: Json) => one.id), `${session} ${type}`).toContain(file.id)
      }
    }
  })

  it('a line whose order cannot be read opens only for every-customer readers (fail closed); a type of no customer keeps the company check', async () => {
    expect((await call('alphaOnly', 'GET', `/files/${orphanFile.id}`)).status).toBe(404)
    expect((await call('betaOnly', 'GET', `/files/${orphanFile.id}`)).status).toBe(404)
    expect((await call('everyBrand', 'GET', `/files/${orphanFile.id}`)).status).toBe(200)
    for (const session of ['alphaOnly', 'betaOnly', 'everyBrand']) expect((await call(session, 'GET', `/files/${plainFile.id}`)).status, session).toBe(200)
  })

  it('Use on reads a line’s customer through its order: customer A’s line artwork never goes onto customer B’s order', async () => {
    const refused = await call('everyBrand', 'POST', `/files/${orderLineFile.id}/use-on`, { recordType: 'SalesOrder', recordId: second.salesOrderId })
    expect(refused.status, JSON.stringify(refused.body)).toBe(409)
    expect(refused.body.error.issues[0].path).toBe('refusal/OTHER_PARTY')
    expect((await call('everyBrand', 'POST', `/files/${orderLineFile.id}/use-on`, { recordType: 'SalesOrder', recordId: SO1 })).status).toBe(201)
  })
})

describe('session 6 (N22): a quote’s files ask quotes.view; what an order took from the quote is read as the order’s', () => {
  it('a quote’s own file, and a line’s and a version’s no order took, are not found without quotes.view', async () => {
    const [open] = await admin<{ quoteId: string; versionId: string; lineId: string }>(
      `SELECT q.id::text AS "quoteId", qv.id::text AS "versionId", ql.id::text AS "lineId"
         FROM "QuoteLine" ql JOIN "QuoteVersion" qv ON qv.id = ql."versionId" JOIN "Quote" q ON q.id = qv."quoteId"
        WHERE ql."tenantId" = $1 AND NOT EXISTS (SELECT 1 FROM "SalesOrder" o WHERE o."quoteVersionId" = qv.id) AND NOT EXISTS (SELECT 1 FROM "SalesOrderLine" l WHERE l."quoteLineId" = ql.id)
        ORDER BY ql.id LIMIT 1`,
      [T],
    )
    expect(open, 'a seeded quote no order was made from').toBeDefined()
    for (const [recordType, recordId] of [
      ['Quote', open!.quoteId],
      ['QuoteVersion', open!.versionId],
      ['QuoteLine', open!.lineId],
    ] as const) {
      const name = `Made-up open ${recordType}.pdf`
      const file = await plantedFile(name, recordType, recordId)
      for (const url of [`/files/${file}`, `/files/${file}/download`, `/files/${file}/preview`]) {
        const answer = await call('noQuotes', 'GET', url)
        expect(answer.status, `${url}: ${JSON.stringify(answer.body)}`).toBe(404)
        expect(JSON.stringify(answer.body)).not.toContain(name)
      }
      expect((await call('noQuotes', 'GET', `/files?recordType=${recordType}&recordId=${recordId}`)).body.files, recordType).toEqual([])
      expect((await call('everyBrand', 'GET', `/files/${file}`)).status, recordType).toBe(200)
    }
  })

  it('the artwork of a line and the proofs of a version an order took open without quotes.view; the quote’s own file does not', async () => {
    const [taken] = await admin<{ quoteId: string; versionId: string; lineId: string }>(
      `SELECT q.id::text AS "quoteId", qv.id::text AS "versionId", ql.id::text AS "lineId"
         FROM "SalesOrderLine" l JOIN "QuoteLine" ql ON ql.id = l."quoteLineId" JOIN "QuoteVersion" qv ON qv.id = ql."versionId" JOIN "Quote" q ON q.id = qv."quoteId"
         JOIN "SalesOrder" o ON o.id = l."orderId" AND o."quoteVersionId" = qv.id
        WHERE l."tenantId" = $1 ORDER BY ql.id LIMIT 1`,
      [T],
    )
    expect(taken, 'a seeded order made from a quote').toBeDefined()
    for (const [recordType, recordId] of [
      ['QuoteLine', taken!.lineId],
      ['QuoteVersion', taken!.versionId],
    ] as const) {
      const file = await plantedFile(`Made-up taken ${recordType}.pdf`, recordType, recordId)
      expect((await call('noQuotes', 'GET', `/files/${file}`)).status, recordType).toBe(200)
      expect((await call('betaOnly', 'GET', `/files/${file}`)).status, recordType).toBe(404)
    }
    const own = await plantedFile('Made-up quote paper.pdf', 'Quote', taken!.quoteId)
    expect((await call('noQuotes', 'GET', `/files/${own}`)).status).toBe(404)
  })
})

describe('a file that stands on a record of several customers, or on one nobody has placed', () => {
  const doors = async (session: string, file: string, recordType: string, recordId: string) => {
    const by = await Promise.all(['', '/download', '/versions', '/history'].map(async (end) => (await call(session, 'GET', `/files/${file}${end}`)).status))
    return [...by, (await call(session, 'GET', `/files?recordType=${recordType}&recordId=${recordId}`)).body.files.length]
  }
  const OPEN = [200, 200, 200, 200, 1]
  const SHUT = [404, 404, 404, 404, 0]

  it('opens for who works for every customer of the company, for nobody who works for some', async () => {
    const kinds = [...EVERY_CUSTOMER_RECORDS].filter((type) => !readsThroughModule(type))
    expect(kinds).toEqual(expect.arrayContaining(['BankStatement', 'RibaBatch', 'PaymentProposal', 'InvoiceRun', 'AccountingExport', 'ReportRun', 'ImportJob', 'ExportJob', 'TransferOrder', 'DispatchManifest']))
    for (const recordType of [...kinds, 'SomethingNew']) {
      const recordId = newId()
      const file = await plantedFile(`Made-up list ${recordType}.pdf`, recordType, recordId)
      expect(await doors('alphaOnly', file, recordType, recordId), recordType).toEqual(SHUT)
      expect(await doors('everyBrand', file, recordType, recordId), recordType).toEqual(OPEN)
    }
  }, 120_000)

  it('a collection of one customer alone and a mail of one customer are that customer’s; a stranger’s mail is nobody’s', async () => {
    const [account] = await admin<{ id: string }>(`SELECT id::text FROM "IntegrationAccount" WHERE "tenantId" = $1 ORDER BY id LIMIT 1`, [T])
    const mail = async (partyId: string | null) => {
      const id = newId()
      await admin(
        `INSERT INTO "InboundEmail" (id, "tenantId", "companyId", "accountId", "receiptId", "sesMessageId", "s3Bucket", "s3Key", "receivedAt", "fetchedAt", "spfVerdict", "dkimVerdict", "dmarcVerdict", "spamVerdict", "virusVerdict", status, "senderPartyId")
         VALUES ($1, $2, $3, $4, gen_random_uuid(), $5, 'made-up', $5, now(), now(), 'PASS', 'PASS', 'PASS', 'PASS', 'PASS', 'TRIAGE', $6)`,
        [id, T, companyA, account!.id, `made-up-${id}`, partyId],
      )
      return id
    }
    const [alphas, betas, strangers] = [await mail(P1), await mail(second.partyId), await mail(null)]
    const seen = async (session: string) => Promise.all([alphas, betas, strangers].map(async (id) => (await doors(session, files.get(id)!, 'InboundEmail', id)).join()))
    const files = new Map(await Promise.all([alphas, betas, strangers].map(async (id) => [id, await plantedFile('Made-up attachment.pdf', 'InboundEmail', id)] as const)))
    expect(await seen('alphaOnly')).toEqual([OPEN, SHUT, OPEN].map(String))
    expect(await seen('betaOnly')).toEqual([SHUT, OPEN, OPEN].map(String))
    expect(await seen('everyBrand')).toEqual([OPEN, OPEN, OPEN].map(String))
  })

  it('a list a person asked for themselves is theirs, and nobody else’s who works for some customers', async () => {
    const [user, recordId] = [{ id: newId() }, newId()]
    await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, 'Made-up person', 'ACTIVE')`, [user.id, T, `asked-${user.id}@example.test`])
    await admin(`INSERT INTO "ExportJob" (id, "tenantId", "companyId", "requestedById", "listKey", format, query) VALUES ($1, $2, $3, $4, 'orders', 'CSV', '{}')`, [recordId, T, companyA, user.id])
    const file = await plantedFile('Made-up export.csv', 'ExportJob', recordId)
    SESSIONS['asked'] = () => ({ ...office(WORK, [P1]), actorId: user.id }) as SessionContext
    expect(await doors('asked', file, 'ExportJob', recordId)).toEqual(OPEN)
    expect(await doors('alphaOnly', file, 'ExportJob', recordId)).toEqual(SHUT)
  })
})
