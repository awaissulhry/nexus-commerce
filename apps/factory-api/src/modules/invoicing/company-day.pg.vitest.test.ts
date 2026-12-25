import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedEmail } from '../../../../../packages/factory-db/seed/email'
import { seed as seedFiles } from '../../../../../packages/factory-db/seed/files'
import { seed as seedNumbering } from '../../../../../packages/factory-db/seed/numbering'
import { seed as seedParties } from '../../../../../packages/factory-db/seed/parties'
import { seed as seedReasons } from '../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../core/app'
import { callerFor } from '../../core/command'
import { testAuthenticator, type OfficeContext, type SessionContext } from '../../core/context'
import { useServerClock } from '../../core/time'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { startHarness, type Harness } from '../../platform/auth/sessions/testing/harness'
import { processFiles } from '../../platform/files/service'
import { runLadder } from '../receivables/ladder'
import { useReceivablesClock } from '../receivables/store'
import { ourBooks } from '../receivables/their-figures/ours'
import { issueInvoice } from './issue'
// This file fixes its clock on a night of its own, so it runs the seeds as written (seed-calendar).
await vi.hoisted(async () => (await import('@nexus/factory-db/testing')).seedsAsWritten())

/**
 * One group, two clocks, over the end of a year, on the local stack: company A in Pakistan, company B in Italy, the same customer. Three moments:
 *
 *   KARACHI_NIGHT   1 January 01:30 in Karachi, still 31 December in Italy
 *   ITALY_LATE      31 December 23:30 in Italy, 1 January 03:30 in Karachi
 *   ITALY_NEW_YEAR  1 January 00:30 in Italy
 *
 *   - an invoice is dated, and counted in the number series of the year, by the day of its own company; the look before the press, the finance
 *     settings and the paper's year say the same number
 *   - the Italian one keeps its day and its year to the last minute of 31 December
 *   - money may come in on the company's day, not on a day that has not begun there
 *   - what is owed is late from the company's day on: the ageing, the list of invoices, the desk of work; a stop that ends on 31 December is over
 *   - a reminder's step starts with its day at the company
 * Run with `node scripts/factory/run-pg-tests.mjs modules/invoicing/company-day`.
 */

type Json = Record<string, any>
const NS = 'company-day'
const key = (name: string) => seedUuid(NS, name)
const ids = { tenant: key('tenant'), pakistan: key('company:A'), italy: key('company:B'), customer: key('party:P1'), finance: newId() }
const KARACHI_NIGHT = new Date('2025-12-31T20:30:00.000Z')
const ITALY_LATE = new Date('2025-12-31T22:30:00.000Z')
const ITALY_NEW_YEAR = new Date('2025-12-31T23:30:00.000Z')

const clock = { at: new Date('2025-12-30T10:00:00.000Z') }
const at = (moment: Date) => void (clock.at = moment)
const role = templateOf('finance')!
const FINANCE: SessionContext = {
  audience: 'office',
  tenantId: ids.tenant,
  actorId: ids.finance,
  grants: [{ permissions: [...role.permissions, ...role.grains.map((grain) => `money.${grain}`), 'numbering.view', 'numbering.manage'] as Permission[], companies: 'all', sites: 'all', parties: 'all' }],
}

let h: Harness
let app: FastifyInstance
let serial = 0
const idem = () => `day-${randomBytes(4).toString('hex')}-${++serial}`
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]

async function call(method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, payload?: unknown, status = 200): Promise<Json> {
  const answer = await app.inject({ method, url, headers: { 'x-test-session': 'finance', ...(method === 'GET' ? {} : { 'idempotency-key': idem() }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
  expect(answer.statusCode, `${method} ${url} ${answer.body}`).toBe(status)
  return answer.json() as Json
}
const refusedAt = (answer: Json): string[] => answer.error.issues.map((issue: Json) => issue.path)

const draft = async (companyId: string, dueDate = '2025-12-31'): Promise<Json> =>
  (await call('POST', '/invoicing/invoices', { companyId, buyerPartyId: ids.customer, docType: 'TD01', payment: { method: 'MP05', dueDate }, lines: [{ description: 'Made-up repair', quantity: '1', unitPrice: '100', vatRatePct: companyId === ids.pakistan ? '0' : '22' }] }, 201)).invoice
const issue = async (invoice: Json): Promise<Json> => (await issueInvoice(processFiles(), callerFor(h.database, { ...FINANCE, requestId: newId() } as OfficeContext), invoice.id, {}, idem(), () => {})).invoice as unknown as Json
const kept = async (id: string) => (await admin(`SELECT number, year, "issueDate"::text AS "issueDate" FROM "Invoice" WHERE id = $1`, [id]))[0]

beforeAll(async () => {
  h = await startHarness('company_day')
  await seedCore({ db: h.database, namespace: NS })
  await seedParties({ db: h.database, namespace: NS })
  await seedNumbering({ db: h.database, namespace: NS })
  await seedReasons({ db: h.database, namespace: NS })
  await seedFiles({ db: h.database, namespace: NS })
  await seedEmail({ db: h.database, namespace: NS })
  await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, 'fiona@example.com', 'Fiona Neri', 'ACTIVE')`, [ids.finance, ids.tenant])
  // A made-up company in Pakistan: a name, a place, a tax number, an account; nothing of Italy.
  await admin(
    `UPDATE "Company" SET "legalName" = 'Seed Proof Leathers', "vatNumber" = NULL, "fiscalCode" = '1234567-8', "regimeFiscale" = NULL, "reaOffice" = NULL, "reaNumber" = NULL, "shareCapital" = NULL, pec = NULL, country = 'PK',
       timezone = 'Asia/Karachi', "documentFooter" = NULL, "bankAccountHolder" = 'Seed Proof Leathers', iban = 'PK36SCBL0000001123456702', bic = 'SCBLPKKX', "bankName" = 'Seed example bank', address = $2::jsonb WHERE id = $1`,
    [ids.pakistan, JSON.stringify({ line1: 'Plot 0, Made-up Road', postalCode: '', city: 'Sialkot', country: 'PK' })],
  )
  await admin(`UPDATE "Site" SET address = $2::jsonb, timezone = 'Asia/Karachi' WHERE "companyId" = $1`, [ids.pakistan, JSON.stringify({ line1: 'Plot 0, Made-up Road', postalCode: '', city: 'Sialkot', country: 'PK' })])
  // Both companies count their invoices of 2025 with the same pattern; 2026 begins by itself.
  await admin(`UPDATE "NumberSeries" SET status = 'CLOSED' WHERE "tenantId" = $1 AND kind = 'INVOICE'`, [ids.tenant])
  for (const companyId of [ids.pakistan, ids.italy]) {
    await admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, 'INVOICE', 'DAY', '2025', 'YEARLY', 'INV-{YYYY}-{N:4}', true)`, [newId(), ids.tenant, companyId])
  }
  await admin(`UPDATE "PartyTaxIdentity" SET "validFrom" = '2020-01-01' WHERE "tenantId" = $1`, [ids.tenant])
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1`, [ids.tenant])
  useServerClock({ now: () => clock.at })
  useReceivablesClock({ now: () => clock.at })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../..', import.meta.url)), authenticate: testAuthenticator((request) => (request.headers['x-test-session'] === 'finance' ? FINANCE : null)), clock: { now: () => clock.at } },
  )
}, 300_000)

afterAll(async () => {
  useServerClock(undefined)
  useReceivablesClock(undefined)
  await app?.close()
  await h?.close()
}, 60_000)

describe('the day and the number of an invoice', () => {
  it('before the night both companies count 2025', async () => {
    for (const companyId of [ids.pakistan, ids.italy]) expect(await issue(await draft(companyId))).toMatchObject({ number: 'INV-2025-0001', issueDate: '2025-12-30' })
  })

  it('01:30 in Karachi: the company in Pakistan writes the first invoice of 2026, the one in Italy still one of 2025', async () => {
    at(KARACHI_NIGHT)
    const [pakistan, italy] = [await draft(ids.pakistan), await draft(ids.italy)]
    // The look before the press says the number and the day that come out of it.
    expect(await call('GET', `/invoicing/invoices/${pakistan.id}/checks`)).toMatchObject({ numberPreview: 'INV-2026-0001', issueDate: '2026-01-01' })
    expect(await call('GET', `/invoicing/invoices/${italy.id}/checks`)).toMatchObject({ numberPreview: 'INV-2025-0002', issueDate: '2025-12-31' })
    expect(await issue(pakistan)).toMatchObject({ number: 'INV-2026-0001', issueDate: '2026-01-01' })
    expect(await issue(italy)).toMatchObject({ number: 'INV-2025-0002', issueDate: '2025-12-31' })
    expect(await kept(pakistan.id)).toEqual({ number: 'INV-2026-0001', year: 2026, issueDate: '2026-01-01' })
  })

  it('23:30 in Italy: its invoice is still of 31 December; an hour later it is the first of 2026', async () => {
    at(ITALY_LATE)
    const [late, next] = [await draft(ids.italy), await draft(ids.italy)]
    expect(await issue(late)).toMatchObject({ number: 'INV-2025-0003', issueDate: '2025-12-31' })
    expect(await issue(await draft(ids.pakistan))).toMatchObject({ number: 'INV-2026-0002', issueDate: '2026-01-01' })
    at(ITALY_NEW_YEAR)
    expect(await issue(next)).toMatchObject({ number: 'INV-2026-0001', issueDate: '2026-01-01' })
    // One row of a year for each company, and none of them went back.
    expect(await admin(`SELECT s."scopeKey", s."nextValue"::int AS next, s."lastIssuedDate"::text AS last FROM "NumberSeries" s WHERE s.kind = 'INVOICE' AND s.code = 'DAY' AND s."companyId" = $1 ORDER BY 1`, [ids.pakistan])).toEqual([
      { scopeKey: '2025', next: 2, last: '2025-12-30' },
      { scopeKey: '2026', next: 3, last: '2026-01-01' },
    ])
  })

  it('the settings of each company show its own next number', async () => {
    at(KARACHI_NIGHT)
    const { settings } = await call('GET', '/invoicing/settings')
    const next = (companyId: string) => settings.companies.find((row: Json) => row.id === companyId).series.find((row: Json) => row.kind === 'INVOICE').next
    expect(next(ids.pakistan)).toBe('INV-2026-0003')
    expect(next(ids.italy)).toBe('INV-2025-0004')
    expect((await call('GET', `/numbering/preview?companyId=${ids.pakistan}&kind=INVOICE`)).preview).toMatchObject({ scopeKey: '2026', number: 'INV-2026-0003' })
  })
})

describe('the money that comes in', () => {
  const pay = (companyId: string, receivedOn: string, status: number) => call('POST', '/payments', { companyId, partyId: ids.customer, amount: 100, receivedOn, externalRef: `MADE UP ${++serial}` }, status)

  it('may be of the day that has begun at the company, not of one that has not', async () => {
    at(KARACHI_NIGHT)
    expect((await pay(ids.pakistan, '2026-01-01', 201)).payment.receivedOn).toBe('2026-01-01')
    expect(refusedAt(await pay(ids.italy, '2026-01-01', 400))).toEqual(['body/receivedOn'])
    expect(refusedAt(await pay(ids.pakistan, '2026-01-02', 400))).toEqual(['body/receivedOn'])
    expect((await pay(ids.italy, '2025-12-31', 201)).payment.receivedOn).toBe('2025-12-31')
  })
})

describe('what is owed', () => {
  it('is late from the day of its company on: due on 31 December, late in Karachi and not yet in Italy', async () => {
    at(KARACHI_NIGHT)
    const late = async (companyId: string) => {
      const { asOf, customers } = await call('GET', `/receivables/ageing?companyId=${companyId}`)
      return { asOf, daysLate: customers[0].daysLate, lateInvoices: customers[0].lateInvoices > 0 }
    }
    expect(await late(ids.pakistan)).toEqual({ asOf: '2026-01-01', daysLate: 1, lateInvoices: true })
    expect(await late(ids.italy)).toEqual({ asOf: '2025-12-31', daysLate: null, lateInvoices: false })
    // One list over both: each row on its own clock.
    const { customers } = await call('GET', '/receivables/ageing')
    expect(Object.fromEntries(customers.map((row: Json) => [row.company.id, row.lateInvoices > 0]))).toEqual({ [ids.pakistan]: true, [ids.italy]: false })
    const { late: owed } = await call('GET', '/invoicing/work')
    expect(new Set(owed.rows.map((row: Json) => row.companyId))).toEqual(new Set([ids.pakistan]))
  })

  it('a difference written off that night is in the books of 31 December in Italy, and not in those of Karachi', async () => {
    at(KARACHI_NIGHT)
    const balance = async (companyId: string) =>
      (await callerFor(h.database, { ...FINANCE, requestId: newId() } as OfficeContext).withClient((db) => ourBooks(db, { companyId, partyId: ids.customer }, '2025-12-31', 'EUR'))).balance
    for (const [companyId, off] of [[ids.pakistan, 0], [ids.italy, 7]] as const) {
      const before = await balance(companyId)
      // Behind the guards: a difference of 0.07 of a payment, written off at this moment.
      await admin(`SET session_replication_role = 'replica'`)
      await admin(
        `INSERT INTO "PaymentWriteOff" (id, "tenantId", "companyId", "partyId", "paymentId", kind, amount, reason, "toleranceAmount", "writtenOffById", "createdAt")
         SELECT gen_random_uuid(), "tenantId", "companyId", "partyId", id, 'UNDERPAYMENT', 7, enum_first(null::"WriteOffReason"), 100, $2, $3 FROM "Payment" WHERE "companyId" = $1 LIMIT 1`,
        [companyId, ids.finance, KARACHI_NIGHT],
      )
      await admin(`SET session_replication_role = 'origin'`)
      expect(before - (await balance(companyId))).toBe(off)
    }
  })

  it('the bar of the invoices asks each company for its own day', async () => {
    at(KARACHI_NIGHT)
    const { invoices } = await call('GET', `/invoicing/invoices?limit=50&f=${encodeURIComponent('payment:OVERDUE')}`)
    expect(new Set(invoices.map((row: Json) => row.companyId))).toEqual(new Set([ids.pakistan]))
  })

  it('a stop that ends on 31 December is over in Karachi, and still holds in Italy', async () => {
    at(new Date('2025-12-31T09:00:00.000Z'))
    const one = async (companyId: string) => (await admin(`SELECT id FROM "Invoice" WHERE "companyId" = $1 AND number = 'INV-2025-0001'`, [companyId]))[0]!.id
    for (const companyId of [ids.pakistan, ids.italy]) await call('POST', '/receivables/stops', { invoiceId: await one(companyId), reason: 'PROMISE_TO_PAY', until: '2025-12-31', note: 'Made-up: they pay after the holidays.' }, 201)
    at(KARACHI_NIGHT)
    const stops = async (state: string) => (await call('GET', `/receivables/stops?state=${state}`)).stops.map((stop: Json) => stop.company.id)
    expect(await stops('holding')).toEqual([ids.italy])
    expect(await stops('over')).toEqual([ids.pakistan])
  })

  it('a step of the reminders starts with its day at the company', async () => {
    at(KARACHI_NIGHT)
    await admin(`INSERT INTO "ReceivablesSettings" (id, "tenantId", "remindersEnabled", ladder, "lateInterestMode") VALUES ($1, $2, true, $3::jsonb, 'NONE')`, [
      newId(),
      ids.tenant,
      JSON.stringify([{ level: 1, offsetDays: 7, action: 'EMAIL', template: 'LATE_7' }]),
    ])
    await runLadder({ database: h.database, log: { info() {}, warn() {}, error() {} } as never })
    const starts = await admin(`SELECT t."companyId", to_char(t."fireAt" AT TIME ZONE c.timezone, 'HH24:MI') AS start FROM "DueTimer" t JOIN "Company" c ON c.id = t."companyId" WHERE t."tenantId" = $1 AND t."recordType" = 'Invoice' AND t.status = 'PENDING'`, [ids.tenant])
    expect(new Set(starts.map((row) => row.companyId))).toEqual(new Set([ids.pakistan, ids.italy]))
    expect(new Set(starts.map((row) => row.start))).toEqual(new Set(['00:00']))
  })

  it('a clock nobody can read counts as Italy’s: the lists of all companies still answer', async () => {
    at(KARACHI_NIGHT)
    await admin(`UPDATE "Company" SET timezone = 'Moon/Crater' WHERE id = $1`, [ids.pakistan])
    const { customers } = await call('GET', '/receivables/ageing')
    expect(customers.length).toBeGreaterThan(0)
    for (const url of ['/invoicing/invoices?limit=50', '/receivables/stops?state=holding', `/receivables/ageing?companyId=${ids.pakistan}`]) await call('GET', url)
  })
})
