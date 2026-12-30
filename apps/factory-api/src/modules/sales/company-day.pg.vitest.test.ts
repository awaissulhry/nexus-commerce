import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedCompliance } from '../../../../../packages/factory-db/seed/compliance'
import { seed as seedCosting } from '../../../../../packages/factory-db/seed/costing'
import { seed as seedEmail } from '../../../../../packages/factory-db/seed/email'
import { seed as seedFiles } from '../../../../../packages/factory-db/seed/files'
import { seed as seedNumbering } from '../../../../../packages/factory-db/seed/numbering'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { textOf } from '../../adapters/ses/fake'
import { buildApp } from '../../core/app'
import { testAuthenticator, type SessionContext } from '../../core/context'
import { useServerClock } from '../../core/time'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { startHarness, type Harness } from '../../platform/auth/sessions/testing/harness'
import { runQuoteValidity } from './quote-terms/validity'
// This file fixes its clock on a night of its own, so it runs the seeds as written (seed-calendar).
await vi.hoisted(async () => (await import('@nexus/factory-db/testing')).seedsAsWritten())

/**
 * One group that sells from two clocks, over the end of a year, on the local stack: company A in Pakistan, company B in Italy, the same customer and
 * the same jacket. Three moments:
 *
 *   KARACHI_NIGHT   1 January 01:30 in Karachi, still 31 December in Italy
 *   ITALY_LATE      31 December 23:30 in Italy, 1 January 03:30 in Karachi
 *   ITALY_NEW_YEAR  1 January 00:30 in Italy
 *
 *   - an order and an offer are dated, and numbered in the series of the year, by the day of their own company; the number said before the press is
 *     the number that comes
 *   - an order is late from its company's day on, in one list over both; a promise cannot be given for a day that is over there
 *   - an offer ends when its last day ends at its company: the night's job, and the customer's own link
 *   - a price that begins on 1 January is asked in Karachi when the year begins there
 *   - a request came on a day of the company it was sent to
 * Run with `node scripts/factory/run-pg-tests.mjs modules/sales/company-day`.
 */

vi.setConfig({ testTimeout: 90_000 })

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH'
const NS = 'sales-company-day'
const key = (name: string) => seedUuid(NS, name)
const ids = { tenant: key('tenant'), pakistan: key('company:A'), italy: key('company:B'), customer: key('party:P1'), jacket: key('product:style:JKT-01'), black: key('product:colourway:JKT-01:BLK'), owner: newId() }
const BOTH = [ids.pakistan, ids.italy] as const
const NOON = new Date('2025-12-30T11:00:00.000Z')
const KARACHI_NIGHT = new Date('2025-12-31T20:30:00.000Z')
const ITALY_LATE = new Date('2025-12-31T22:30:00.000Z')
const ITALY_NEW_YEAR = new Date('2025-12-31T23:30:00.000Z')

const role = templateOf('owner')!
const OWNER: SessionContext = {
  audience: 'office',
  tenantId: ids.tenant,
  actorId: ids.owner,
  grants: [{ permissions: [...role.permissions, ...role.grains.map((grain) => `money.${grain}`)] as Permission[], companies: 'all', sites: 'all', parties: 'all' }],
}

let h: Harness
let app: FastifyInstance
let serial = 0
const run = randomBytes(4).toString('hex')
const idem = () => `day-${run}-${++serial}`
const at = (moment: Date) => h.clock.set(moment)
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]

async function call(method: Method, url: string, payload?: unknown, status = 200): Promise<Json> {
  const answer = await app.inject({ method, url, headers: { 'x-test-session': 'owner', ...(method === 'GET' ? {} : { 'idempotency-key': idem() }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
  expect(answer.statusCode, `${method} ${url} ${answer.body}`).toBe(status)
  return answer.json() as Json
}
const refusedAt = (answer: Json): string[] => answer.error.issues.map((issue: Json) => issue.path)

const LINE = { styleId: ids.jacket, colourwayId: ids.black, sizes: [{ size: '50', quantity: 1 }, { size: '52', quantity: 2 }], unitPrice: '520' }
const orderBody = (companyId: string, more: Json = {}) => ({ companyId, partyId: ids.customer, customerRef: `PO-${run}-${++serial}`, depositPct: null, lines: [LINE], ...more })
const order = async (companyId: string, more: Json = {}): Promise<Json> => (await call('POST', '/sales/orders/manual', orderBody(companyId, more), 201)).order
const nextOrder = async (companyId: string): Promise<string> => (await call('GET', `/sales/order-numbers/next?companyId=${companyId}`)).number

async function offer(companyId: string, validUntil: string): Promise<Json> {
  let { quote } = await call('POST', '/sales/quotes', { companyId, partyId: ids.customer, customerRef: `RFQ-${run}-${++serial}`, depositPct: null, validUntil }, 201)
  ;({ quote } = await call('POST', `/sales/quotes/${quote.id}/lines`, { version: quote.version, ...LINE }, 201))
  return quote
}
/** Sent for real: the customer's link is only in the mail, or, for a company without a mail address, in the answer, once. */
async function sent(quote: Json): Promise<{ readonly quote: Json; readonly token: string }> {
  const before = h.ses.mails.length
  const answer = await call('POST', `/sales/quotes/${quote.id}/send`, { version: quote.version })
  const words: string = answer.linkOnce?.url ?? textOf(h.ses.mails.slice(before)[0]!.raw)
  return { quote: answer.quote, token: decodeURIComponent(/#token=(\S+)/.exec(words)![1]!) }
}
/** The customer opens their link: another browser, with nothing but the link. */
async function opened(token: string): Promise<Json> {
  const answer = await h.app.inject({ method: 'GET', url: '/link/quote', headers: { 'x-factory-link': token, 'user-agent': 'Mozilla/5.0 (Customer test browser)' } })
  expect(answer.statusCode, answer.body).toBe(200)
  return answer.json() as Json
}
async function answered(token: string, page: Json, status: number): Promise<Json> {
  const answer = await h.app.inject({ method: 'POST', url: '/link/quote/accept', headers: { 'x-factory-link': token, 'user-agent': 'Mozilla/5.0 (Customer test browser)', 'idempotency-key': idem() }, payload: { versionId: page.quote.versionId, typedName: 'Seed Buyer One', email: 'buyer.p1@example.com' } })
  expect(answer.statusCode, answer.body).toBe(status)
  return answer.json() as Json
}

beforeAll(async () => {
  h = await startHarness('sales_company_day')
  at(NOON)
  await seedCore({ db: h.database, namespace: NS })
  await seedCompliance({ db: h.database, namespace: NS })
  await seedCosting({ db: h.database, namespace: NS })
  await seedNumbering({ db: h.database, namespace: NS })
  await seedFiles({ db: h.database, namespace: NS })
  await seedEmail({ db: h.database, namespace: NS })
  await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, 'olga@example.com', 'Olga Neri', 'ACTIVE')`, [ids.owner, ids.tenant])
  // A made-up company in Pakistan: a name, a place, a tax number; nothing of Italy.
  await admin(
    `UPDATE "Company" SET "legalName" = 'Seed Proof Leathers', "vatNumber" = NULL, "fiscalCode" = '1234567-8', "regimeFiscale" = NULL, "reaOffice" = NULL, "reaNumber" = NULL, "shareCapital" = NULL, pec = NULL, country = 'PK',
       timezone = 'Asia/Karachi', "documentFooter" = NULL, address = $2::jsonb WHERE id = $1`,
    [ids.pakistan, JSON.stringify({ line1: 'Plot 0, Made-up Road', postalCode: '', city: 'Sialkot', country: 'PK' })],
  )
  await admin(`UPDATE "Site" SET address = $2::jsonb, timezone = 'Asia/Karachi' WHERE "companyId" = $1`, [ids.pakistan, JSON.stringify({ line1: 'Plot 0, Made-up Road', postalCode: '', city: 'Sialkot', country: 'PK' })])
  // Both companies sell the jacket, and count their orders and offers of 2025 with the same pattern; 2026 begins by itself.
  await admin(`UPDATE "Style" SET "companyId" = NULL WHERE id = $1`, [ids.jacket])
  await admin(`UPDATE "Party" SET "companyId" = NULL WHERE id = $1`, [ids.customer])
  await admin(`UPDATE "NumberSeries" SET status = 'CLOSED' WHERE "tenantId" = $1 AND kind IN ('SALES_ORDER', 'QUOTE')`, [ids.tenant])
  for (const companyId of BOTH) {
    for (const [kind, pattern] of [['SALES_ORDER', 'SO-{YYYY}-{N:4}'], ['QUOTE', 'Q-{YYYY}-{N:4}'], ['INQUIRY', 'INQ-{YYYY}-{N:4}']]) {
      await admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, $4, $6, '2025', 'YEARLY', $5, false)`, [newId(), ids.tenant, companyId, kind, pattern, kind === 'INQUIRY' ? 'MAIN' : 'DAY'])
    }
  }
  await admin(`UPDATE "LabourRate" SET "validFrom" = '2020-01-01' WHERE "tenantId" = $1`, [ids.tenant])
  await admin(`UPDATE "PartyTaxIdentity" SET "validFrom" = '2020-01-01' WHERE "tenantId" = $1`, [ids.tenant])
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1`, [ids.tenant])
  useServerClock({ now: () => h.clock.now() })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, officeAuth: h.auth, clock: h.clock, routesRoot: fileURLToPath(new URL('../..', import.meta.url)), authenticate: testAuthenticator((request) => (request.headers['x-test-session'] === 'owner' ? OWNER : null)) },
  )
}, 300_000)

afterAll(async () => {
  useServerClock(undefined)
  await app?.close()
  await h?.close()
}, 60_000)

describe('the day and the number of an order', () => {
  it('before the night both companies count 2025', async () => {
    for (const companyId of BOTH) {
      expect(await nextOrder(companyId)).toBe('SO-2025-0001')
      expect(await order(companyId, { promiseDate: '2025-12-31' })).toMatchObject({ number: 'SO-2025-0001', orderDate: '2025-12-30' })
    }
  })

  it('01:30 in Karachi: the first order of 2026 there, one of 2025 still in Italy', async () => {
    at(KARACHI_NIGHT)
    expect([await nextOrder(ids.pakistan), await nextOrder(ids.italy)]).toEqual(['SO-2026-0001', 'SO-2025-0002'])
    expect(await order(ids.pakistan)).toMatchObject({ number: 'SO-2026-0001', orderDate: '2026-01-01' })
    expect(await order(ids.italy)).toMatchObject({ number: 'SO-2025-0002', orderDate: '2025-12-31' })
  })

  it('23:30 in Italy: still an order of 31 December; an hour later the first of 2026', async () => {
    at(ITALY_LATE)
    expect(await order(ids.italy)).toMatchObject({ number: 'SO-2025-0003', orderDate: '2025-12-31' })
    at(ITALY_NEW_YEAR)
    expect(await nextOrder(ids.italy)).toBe('SO-2026-0001')
    expect(await order(ids.italy)).toMatchObject({ number: 'SO-2026-0001', orderDate: '2026-01-01' })
  })
})

describe('the promise of an order', () => {
  it('cannot be a day that is over at the company', async () => {
    at(KARACHI_NIGHT)
    expect(refusedAt(await call('POST', '/sales/orders/manual', orderBody(ids.pakistan, { promiseDate: '2025-12-31' }), 400))).toEqual(['body/promiseDate'])
    expect(await order(ids.italy, { promiseDate: '2025-12-31' })).toMatchObject({ promiseDate: '2025-12-31' })
  })

  it('is not moved to one either, without a reason why', async () => {
    at(KARACHI_NIGHT)
    for (const [companyId, status] of [[ids.pakistan, 409], [ids.italy, 200]] as const) {
      const made = await order(companyId, { promiseDate: '2026-02-10' })
      const answer = await call('PUT', `/sales/orders/${made.id}/promise`, { version: made.version, promiseDate: '2025-12-31', reason: 'Made-up: earlier.', lineIds: [] }, status)
      if (status === 409) expect(refusedAt(answer)).toContain('override/PROMISE_DAY_PAST')
    }
  })

  it('of 31 December is late in Karachi that night, and not yet in Italy: one list, each order on its own clock', async () => {
    at(KARACHI_NIGHT)
    const late = async (term: string) => {
      const { orders } = await call('GET', `/sales/orders?limit=100&f=${encodeURIComponent(term)}`)
      return orders.filter((row: Json) => row.promiseDate === '2025-12-31')
    }
    const overdue = await late('promised:late')
    expect(new Set(overdue.map((row: Json) => row.companyId))).toEqual(new Set([ids.pakistan]))
    expect(new Set(overdue.map((row: Json) => row.daysLate))).toEqual(new Set([1]))
    const today = await late('promised:today')
    expect(new Set(today.map((row: Json) => row.companyId))).toEqual(new Set([ids.italy]))
    // An order of the day: written on 1 January in Karachi, on 31 December in Italy.
    const { orders } = await call('GET', `/sales/orders?limit=100&f=${encodeURIComponent('ordered:today')}`)
    expect(new Set(orders.map((row: Json) => `${row.companyId === ids.pakistan ? 'PK' : 'IT'} ${row.orderDate}`))).toEqual(new Set(['PK 2026-01-01', 'IT 2025-12-31']))
  })
})

describe('an offer', () => {
  it('is numbered in the year of its company, and stands to the end of its last day there', async () => {
    at(NOON)
    const [pakistan, italy] = [await sent(await offer(ids.pakistan, '2025-12-31')), await sent(await offer(ids.italy, '2025-12-31'))]
    expect([pakistan.quote.number, italy.quote.number]).toEqual(['Q-2025-0001', 'Q-2025-0001'])
    const pages = { pakistan: await opened(pakistan.token), italy: await opened(italy.token) }
    expect([pages.pakistan.state, pages.italy.state]).toEqual(['OPEN', 'OPEN'])

    // 31 December is over in Karachi: its link says so and takes no yes; the Italian one is still open.
    at(KARACHI_NIGHT)
    expect([(await opened(pakistan.token)).state, (await opened(italy.token)).state]).toEqual(['EXPIRED', 'OPEN'])
    await answered(pakistan.token, pages.pakistan, 409)
    const numbers = await Promise.all(BOTH.map(async (companyId) => (await call('GET', `/sales/quote-numbers/next?companyId=${companyId}`)).number))
    expect(numbers).toEqual(['Q-2026-0001', 'Q-2025-0002'])

    // The night's job puts an offer away a week after its last day, that week counted in its company's own days too.
    await admin(`SET session_replication_role = replica; UPDATE "QuoteVersion" SET "validUntil" = '2025-12-24', "sentAt" = '2025-12-20T10:00:00Z' WHERE "quoteId" IN ('${pakistan.quote.id}', '${italy.quote.id}'); SET session_replication_role = DEFAULT`)
    const log = { info() {}, warn() {}, error() {} }
    const statusOf = async (id: string) => (await admin(`SELECT status FROM "Quote" WHERE id = $1`, [id]))[0]!.status
    expect((await runQuoteValidity({ database: h.database, log, clock: h.clock })).failed).toBe(0)
    expect([await statusOf(pakistan.quote.id), await statusOf(italy.quote.id)]).toEqual(['EXPIRED', 'SENT'])
    await admin(`SET session_replication_role = replica; UPDATE "QuoteVersion" SET "validUntil" = '2025-12-31' WHERE "quoteId" = '${italy.quote.id}'; SET session_replication_role = DEFAULT`)

    // In the last hour of Italy's year the customer still says yes there: the order is of that day.
    at(ITALY_LATE)
    expect(await answered(italy.token, pages.italy, 200)).toMatchObject({ state: 'ACCEPTED' })

    at(ITALY_NEW_YEAR)
    expect((await call('GET', `/sales/quote-numbers/next?companyId=${ids.italy}`)).number).toBe('Q-2026-0001')
  })
})

describe('a price from 1 January', () => {
  it('is asked in Karachi when the year begins there, in Italy an hour after its last', async () => {
    at(NOON)
    for (const companyId of BOTH) {
      const { list } = await call('POST', '/sales/price-lists', { companyId, code: companyId === ids.pakistan ? 'DAY-PK' : 'DAY-IT', name: 'Made-up list of the day', kind: 'BASE', currency: 'EUR' }, 201)
      const entry = (unitPrice: string) => ({ entries: [{ styleId: ids.jacket, colourwayId: null, unitPrice }] })
      const first = list.versions[0]
      await call('PUT', `/sales/price-lists/${list.id}/versions/${first.id}/entries`, { version: first.version, ...entry('300') })
      const filled = (await call('GET', `/sales/price-lists/${list.id}`)).list.versions[0]
      await call('POST', `/sales/price-lists/${list.id}/versions/${first.id}/activate`, { version: filled.version, validFrom: '2025-12-30' })
      await call('POST', `/sales/price-lists/${list.id}/versions`, {}, 201)
      const next = (await call('GET', `/sales/price-lists/${list.id}`)).list.versions.find((version: Json) => version.status === 'DRAFT')
      await call('PUT', `/sales/price-lists/${list.id}/versions/${next.id}/entries`, { version: next.version, ...entry('330') })
      const ready = (await call('GET', `/sales/price-lists/${list.id}`)).list.versions.find((version: Json) => version.id === next.id)
      await call('POST', `/sales/price-lists/${list.id}/versions/${next.id}/activate`, { version: ready.version, validFrom: '2026-01-01' })
    }
    const price = async (companyId: string): Promise<number> => Number((await call('GET', `/sales/first-price?companyId=${companyId}&styleId=${ids.jacket}`)).everyone.price)
    const both = async () => [await price(ids.pakistan), await price(ids.italy)]
    expect(await both()).toEqual([300, 300])
    at(KARACHI_NIGHT)
    expect(await both()).toEqual([330, 300])
    // The list of the lists says the same: each on its own day.
    const { lists } = await call('GET', '/sales/price-lists')
    const from = (companyId: string) => lists.find((row: Json) => row.companyId === companyId && row.code.startsWith('DAY')).shownVersion.validFrom
    expect([from(ids.pakistan), from(ids.italy)]).toEqual(['2026-01-01', '2025-12-30'])
    at(ITALY_NEW_YEAR)
    expect(await both()).toEqual([330, 330])
  })
})

describe('a request', () => {
  it('came on a day of the company it was sent to', async () => {
    at(KARACHI_NIGHT)
    for (const companyId of BOTH) await call('POST', '/sales/inquiries', { companyId, partyId: ids.customer, source: 'PHONE', request: 'Made-up: three jackets for the spring.' }, 201)
    const of = async (day: string) => (await call('GET', `/sales/inquiries?tile=ALL&receivedFrom=${day}&receivedTo=${day}`)).rows.map((row: Json) => row.companyId)
    expect(await of('2026-01-01')).toEqual([ids.pakistan])
    expect(await of('2025-12-31')).toEqual([ids.italy])
  })
})
