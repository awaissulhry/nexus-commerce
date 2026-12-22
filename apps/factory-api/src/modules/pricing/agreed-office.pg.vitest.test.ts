import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { AGREED_WORDS } from '@nexus/factory-domain/pricing/agreed'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedPricing } from '../../../../../packages/factory-db/seed/pricing'
import { seed as seedAgreedPrices, type AgreedPricesSeed } from '../../../../../packages/factory-db/seed/agreed-prices'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { agreedFactOf } from '@nexus/factory-domain/sales/pricing/agreed-or-list-price'
import { agreedSourcesOf } from './agreed-or-list'
import { buildApp } from '../../core/app'
import { testAuthenticator, type SessionContext } from '../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { defaultStepId } from './sheet'
import { readableText } from '../../testing/readable'
import { HELD_ANSWER_RULES } from '../../platform/portal/notifications/rules/held-answers'

/**
 * owr-s4-2 step 2.1 on the local stack (the runtime login: row-level security and every guard real), through the app's real routes:
 * Finance › Agreed prices — the office's read and commands. The agreed prices seed: P1 (SEED-C1) of company A, NEXT year: steps 1 ·
 * 51 · 101; SEED-JKT-01 in Cowhide 420 / 400 AGREED, 380 an OFFER; SEED-JKT-02 in Cowhide 360 / 345 AGREED, its 101+ cell empty with
 * P1's open ask wishing 330. Customer B = P3 (SEED-C2): no grid (its year starts with the three steps, not stored).
 *
 *   the read (sheet, counts, choices; another customer's year never started) · a typed price = OFFER (one audit row, one event) · the
 *   open wish typed = AGREED and the ask answered · the same price again changes nothing · each refusal 4xx in words (never 500) · a
 *   stale version 409 · the steps (up to, a new one, out; a step with prices stays; the open last stays) · a row (checked, never stored;
 *   a duplicate 409; another customer's private label refused) · a percent (each priced cell a new offer) · the tick on an asked
 *   price · drafts, SENT requests, confirmed lines and invoices never written · the walls: Sales (no price grain) 403 in words; a person
 *   limited to P3 never reads P1 (404 "Customer not found."; its list holds P3 only).
 *
 * Every name and price is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/pricing/agreed-office`. Written, not run
 * (Owner rule: checks at the end).
 */

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PUT' | 'DELETE'

const NS = 'owr-s4-2-office'
const sid = (key: string): string => seedUuid(NS, key)
const T = sid('tenant')
const companyA = sid('company:A')
const P1 = sid('party:P1')
const P3 = sid('party:P3')
const OWNER = sid('actor') // the Seed Owner: an OFFICE user (a price is offered by an office person, the guard)
const run = randomBytes(4).toString('hex')
let keys = 0

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let seeded: AgreedPricesSeed
let Y: number

const grantsOf = (role: string, parties: Grant['parties'] = 'all'): Grant[] => {
  const template = templateOf(role)!
  return [{ permissions: [...template.permissions, ...template.grains.map((grain) => grainPermission(grain) as Permission)], companies: 'all', sites: 'all', parties }]
}
const SESSIONS: Record<string, () => SessionContext> = {
  owner: () => ({ audience: 'office', tenantId: T, actorId: OWNER, companyId: companyA, grants: grantsOf('owner') }),
  // The real Sales template: pricelists.view without the price grain (and no pricelists.manage).
  sales: () => ({ audience: 'office', tenantId: T, actorId: OWNER, grants: grantsOf('sales') }),
  // Every right, customer P3 only.
  onlyP3: () => ({ audience: 'office', tenantId: T, actorId: OWNER, companyId: companyA, grants: grantsOf('owner', [P3]) }),
}

const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await db.admin.query(sql, values)).rows as R[]
const call = (session: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method !== 'GET' ? { 'idempotency-key': `owr-s4-2-office-${run}-${++keys}` } : {}) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, `${method} ${url}: ${response.body}`).toBe(200)
  return response.json() as Json
}
async function no(session: string, method: Method, url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, `${method} ${url}: ${response.body}`).toBe(status)
  return (response.json() as Json).error ?? {}
}

const cow = (styleId: string) => ({ styleId, materialValueId: seeded.leather.cow })
const kangaroo = (styleId: string) => ({ styleId, materialValueId: seeded.leather.kangaroo })
const sheetOf = async (partyId: string, year = Y): Promise<Json> => (await ok('owner', 'GET', `/pricing/agreed?year=${year}&partyId=${partyId}`)).sheets[0]
const rowOf = (sheet: Json, ref: { styleId: string; materialValueId: string | null }): Json | undefined => sheet.rows.find((row: Json) => row.styleId === ref.styleId && row.materialValueId === ref.materialValueId)
const priceRow = (styleId: string, valueId: string, stepId: string) =>
  admin<Json>(`SELECT id, "unitPrice"::text AS "unitPrice", state::text AS state, version, "offeredById", "agreedById" FROM "AgreedPrice" WHERE "partyId" = $1 AND year = $2 AND "styleId" = $3 AND "materialValueId" = $4 AND "stepId" = $5`, [P1, Y, styleId, valueId, stepId]).then((rows) => rows[0])
const auditCount = (action: string) => admin<{ n: number }>(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "tenantId" = $1 AND action = $2`, [T, action]).then((rows) => rows[0]!.n)
const eventCount = () => admin<{ n: number }>(`SELECT count(*)::int AS n FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'agreed_price.changed'`, [T]).then((rows) => rows[0]!.n)
/** Every confirmed line and invoice line, as stored: a reprice never moves them. */
const frozenRows = async () => ({
  lines: await admin<Json>(`SELECT id, "unitPrice"::text, "priceSource"::text, "agreedUnitPrice"::text, version FROM "SalesOrderLine" WHERE "tenantId" = $1 ORDER BY id`, [T]),
  invoices: await admin<Json>(`SELECT * FROM "InvoiceLine" WHERE "tenantId" = $1 ORDER BY id`, [T]),
  requests: await admin<Json>(`SELECT id, "unitPriceShown"::text, "brandUnitPrice"::text, version FROM "PortalOrderRequestLine" WHERE "tenantId" = $1 ORDER BY id`, [T]),
})

beforeAll(async () => {
  db = await migratedDatabase('owr_s4_2_office')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: NS })
  await seedPricing({ db: database, namespace: NS })
  seeded = await seedAgreedPrices({ db: database, namespace: NS })
  Y = seeded.year
  // F1 (end run 1): customer B is an ACTIVE customer. Finance › Agreed prices lists (and finds a step not stored yet among) the
  // ACTIVE customers a person reaches (office-agreed.ts reachedCustomers, #2284); the seed's SEED-C2 is a PROSPECT (parties.ts).
  await admin(`UPDATE "Party" SET status = 'ACTIVE' WHERE id = $1`, [P3])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null) },
  )
}, 300_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('Finance › Agreed prices: the read (owr-s4-2 step 2.1)', () => {
  it('P1\'s sheet of the year: its steps, its two rows, each cell\'s price, state, ask and version, the counts, the choices', async () => {
    const read = await ok('owner', 'GET', `/pricing/agreed?year=${Y}&partyId=${P1}`)
    expect(read.year).toBe(Y)
    expect(read.years).toEqual(expect.arrayContaining([Y]))
    expect(read.customers.map((customer: Json) => customer.id)).toEqual([P1])
    const [sheet] = read.sheets as Json[]
    expect(sheet!.party.id).toBe(P1)
    expect(sheet!.currency).toBe('EUR')
    expect(sheet!.steps).toEqual([
      { id: seeded.steps.from1, from: 1, upTo: 50, version: 1 },
      { id: seeded.steps.from51, from: 51, upTo: 100, version: 1 },
      { id: seeded.steps.from101, from: 101, upTo: null, version: 1 },
    ])
    const jkt01 = rowOf(sheet!, cow(seeded.styles.jkt01))!
    expect(jkt01.material).toBe('Cowhide')
    expect(jkt01.cells.map((cell: Json) => [cell.price, cell.state])).toEqual([['420', 'AGREED'], ['400', 'AGREED'], ['380', 'OFFER']])
    const jkt02 = rowOf(sheet!, cow(seeded.styles.jkt02))!
    expect(jkt02.cells.map((cell: Json) => cell.price)).toEqual(['360', '345', null])
    expect(jkt02.cells[2]).toMatchObject({ priceId: null, state: null, version: null, ask: { id: seeded.askId, wish: '330' } })
    expect(sheet!.counts).toEqual({ agreed: 4, offers: 1, asks: 1 })
    // The choices: both jackets in both leathers (P1's own private labels); every key of the Shape.
    expect(sheet!.choices).toEqual(expect.arrayContaining([expect.objectContaining(cow(seeded.styles.jkt01)), expect.objectContaining(kangaroo(seeded.styles.jkt02))]))
    expect(Object.keys(sheet!).sort()).toEqual(['choices', 'counts', 'currency', 'party', 'rows', 'steps', 'year'])
    expect(Object.keys(jkt01).sort()).toEqual(['cells', 'linesUsing', 'material', 'materialValueId', 'product', 'styleId'])
    // owr-s4-ns-16b (no-stops 16-b): each choice carries its product's code, the row's own (the picker tells two products of one name apart).
    const choice = (sheet!.choices as Json[]).find((entry) => entry.styleId === seeded.styles.jkt01)!
    expect(choice.productCode).toBe(jkt01.product.code)
    expect(Object.keys(choice).sort()).toEqual(['material', 'materialValueId', 'product', 'productCode', 'styleId'])
  })

  it('a customer whose year was never started has the three steps a year starts with, not stored (version 0), and no row', async () => {
    const sheet = await sheetOf(P3)
    expect(sheet.steps).toEqual([
      { id: defaultStepId(P3, Y, 1), from: 1, upTo: 50, version: 0 },
      { id: defaultStepId(P3, Y, 51), from: 51, upTo: 100, version: 0 },
      { id: defaultStepId(P3, Y, 101), from: 101, upTo: null, version: 0 },
    ])
    expect(sheet.rows).toEqual([])
    // P1's private labels are never another customer's choice (the brand wall; the database's own rule).
    expect(sheet.choices.map((choice: Json) => choice.styleId)).not.toContain(seeded.styles.jkt01)
    expect(sheet.choices.map((choice: Json) => choice.styleId)).not.toContain(seeded.styles.jkt02)
  })

  it('without a customer: every customer reached, each with its sheet; no year asked: the year that holds today', async () => {
    const read = await ok('owner', 'GET', '/pricing/agreed')
    expect(read.customers.map((customer: Json) => customer.id)).toEqual(expect.arrayContaining([P1, P3]))
    expect(read.sheets.length).toBe(read.customers.length)
    // gh-s4 (glitch hunt AP-8): the read says whether more customers than it holds wait (it cut at 500 with no word).
    expect(read.truncated).toBe(false)
    // The seeded grid is next year's: today it holds nothing yet, so P1's sheet is today's year (three steps, not stored).
    expect(read.sheets.find((sheet: Json) => sheet.party.id === P1).year).toBe(read.year)
  })

  it('N33: the filter bar: a year shows only who has a sheet in it, a product only its rows; a person limited to P3 is offered P3 only; no price right, no choice', async () => {
    const read = (f: string, session = 'owner') => ok(session, 'GET', `/pricing/agreed?f=${encodeURIComponent(f)}`)
    expect((await read(`year:${Y}`)).sheets.map((sheet: Json) => [sheet.party.id, sheet.year])).toEqual([[P1, Y]])
    expect((await read(`customer:${P3}`)).sheets.map((sheet: Json) => sheet.party.id)).toEqual([P3])
    const [sheet] = (await read(`year:${Y};product:${seeded.styles.jkt01}`)).sheets as Json[]
    expect([...new Set(sheet!.rows.map((row: Json) => row.styleId))]).toEqual([seeded.styles.jkt01])
    expect(sheet!.counts).toEqual({ agreed: 2, offers: 1, asks: 0 })
    expect((await read(`customer:${P1};year:${Y}`, 'onlyP3')).sheets).toEqual([])
    const choices = async (session: string, field: string) => (await ok(session, 'GET', `/list-filters/finance.agreed/${field}`)).choices.map((choice: Json) => choice.value)
    expect(await choices('owner', 'year')).toContain(String(Y))
    expect(await choices('onlyP3', 'customer')).toEqual([P3])
    expect(await choices('onlyP3', 'product')).toEqual([])
    expect((await call('sales', 'GET', '/list-filters/finance.agreed/customer')).statusCode).toBe(403)
  })
})

describe('Finance › Agreed prices: the commands (owr-s4-2 step 2.1)', () => {
  it('a typed price is the factory\'s OFFER: one audit row with the money marked, one event, the sheet answered', async () => {
    const events = await eventCount()
    const audits = await auditCount('pricing.priceSet')
    const { sheet } = await ok('owner', 'PUT', '/pricing/agreed/cells', { partyId: P1, year: Y, ref: kangaroo(seeded.styles.jkt01), stepId: seeded.steps.from1, price: '450', version: null })
    expect(rowOf(sheet, kangaroo(seeded.styles.jkt01))!.cells[0]).toMatchObject({ price: '450', state: 'OFFER', version: 1 })
    expect(await priceRow(seeded.styles.jkt01, seeded.leather.kangaroo, seeded.steps.from1)).toMatchObject({ unitPrice: '450.000000', state: 'OFFER', offeredById: OWNER, agreedById: null })
    expect(await auditCount('pricing.priceSet')).toBe(audits + 1)
    const [audit] = await admin<Json>(`SELECT "recordType", after FROM "AuditLog" WHERE "tenantId" = $1 AND action = 'pricing.priceSet' ORDER BY at DESC LIMIT 1`, [T])
    expect(audit!.recordType).toBe('AgreedPrice')
    expect(JSON.stringify(audit!.after)).toContain('450')
    expect(await eventCount()).toBe(events + 1)
    const [event] = await admin<Json>(`SELECT payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'agreed_price.changed' ORDER BY "occurredAt" DESC LIMIT 1`, [T])
    expect(event!.payload).toEqual({ partyId: P1, year: Y })
  })

  it('the customer\'s open wish typed is AGREED at once, and its ask is answered (DONE, by the office person)', async () => {
    const { sheet } = await ok('owner', 'PUT', '/pricing/agreed/cells', { partyId: P1, year: Y, ref: cow(seeded.styles.jkt02), stepId: seeded.steps.from101, price: '330', version: null })
    expect(rowOf(sheet, cow(seeded.styles.jkt02))!.cells[2]).toMatchObject({ price: '330', state: 'AGREED', ask: null })
    const [ask] = await admin<Json>(`SELECT state::text AS state, "answeredById" FROM "AgreedPriceAsk" WHERE id = $1`, [seeded.askId])
    expect(ask).toEqual({ state: 'DONE', answeredById: OWNER })
  })

  it('a new price on an agreed cell is a new offer; the same price again changes nothing (no audit row, no event)', async () => {
    const before = await priceRow(seeded.styles.jkt01, seeded.leather.cow, seeded.steps.from1)
    const { sheet } = await ok('owner', 'PUT', '/pricing/agreed/cells', { partyId: P1, year: Y, ref: cow(seeded.styles.jkt01), stepId: seeded.steps.from1, price: '425', version: before!.version })
    expect(rowOf(sheet, cow(seeded.styles.jkt01))!.cells[0]).toMatchObject({ price: '425', state: 'OFFER', version: before!.version + 1 })
    const audits = await auditCount('pricing.priceChange')
    const events = await eventCount()
    await ok('owner', 'PUT', '/pricing/agreed/cells', { partyId: P1, year: Y, ref: cow(seeded.styles.jkt01), stepId: seeded.steps.from1, price: '425.00', version: before!.version + 1 })
    expect([await auditCount('pricing.priceChange'), await eventCount()]).toEqual([audits, events])
  })

  it('a new price in the seconds a customer\'s yes waits: that yes is not taken, and its person is told why; the same price again is no news', async () => {
    const at = { partyId: P1, year: Y, ref: cow(seeded.styles.jkt01), stepId: seeded.steps.from1 }
    const lost = () => admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'agreed_price.yes_not_taken'`, [T])
    const before = (await priceRow(seeded.styles.jkt01, seeded.leather.cow, seeded.steps.from1))!
    expect(before.state).toBe('OFFER')
    const person = newId()
    await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", locale, status, audience, "partyId", "partnerKind") VALUES ($1, $2, 'yes.waits@example.com', 'Made-up Person', 'en', 'ACTIVE', 'PARTNER', $3, 'CUSTOMER')`, [person, T, P1])
    await admin(`UPDATE "AgreedPrice" SET "yesHeldUntil" = now() + interval '20 seconds', "yesHeldById" = $2, version = version + 1, "updatedAt" = now() WHERE "partyId" = $3 AND "styleId" = $1 AND "materialValueId" = $4 AND "stepId" = $5`, [seeded.styles.jkt01, person, P1, seeded.leather.cow, seeded.steps.from1])
    await ok('owner', 'PUT', '/pricing/agreed/cells', { ...at, price: '425', version: before.version + 1 })
    expect(await lost()).toEqual([])
    const { sheet } = await ok('owner', 'PUT', '/pricing/agreed/cells', { ...at, price: '430', version: before.version + 1 })
    expect(rowOf(sheet, cow(seeded.styles.jkt01))!.cells[0]).toMatchObject({ price: '430', state: 'OFFER' })
    const [event, ...more] = await lost()
    expect(more).toEqual([])
    expect(event!.payload).toMatchObject({ partyId: P1, year: Y, heldById: person, count: 1, why: 'PRICE_CHANGED' })
    // The words of the message: the price changed, never "may not say yes any more".
    const rule = HELD_ANSWER_RULES.find((one) => one.events.includes('agreed_price.yes_not_taken'))!
    const drafts = await database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, (client) => rule.drafts({ tx: client } as never, event!.payload))
    expect(drafts.map((draft) => [draft.messageKey, draft.params])).toEqual([['portal.prices.yes_price_changed', { who: 'Made-up Person' }]])
    await ok('owner', 'PUT', '/pricing/agreed/cells', { ...at, price: '425', version: before.version + 2 })
    expect((await lost()).length).toBe(1)
  })

  it('each refusal is a 4xx in words, never a 500 — and nothing is written', async () => {
    const at = { partyId: P1, year: Y, ref: cow(seeded.styles.jkt01), stepId: seeded.steps.from51 }
    const stored = await priceRow(seeded.styles.jkt01, seeded.leather.cow, seeded.steps.from51)
    for (const price of ['0', '-5', '1000000', 'abc', '=500+20', '1.1234567']) expect((await no('owner', 'PUT', '/pricing/agreed/cells', { ...at, price, version: stored!.version }, 400)).message, price).toBe(AGREED_WORDS.price.en)
    expect((await no('owner', 'PUT', '/pricing/agreed/cells', { ...at, price: null, version: stored!.version }, 400)).message).toBe(AGREED_WORDS.keepsPrice.en)
    expect((await no('owner', 'PUT', '/pricing/agreed/cells', { ...at, price: '401', version: stored!.version + 5 }, 409)).message).toBe(AGREED_WORDS.stale.en)
    expect((await no('owner', 'PUT', '/pricing/agreed/cells', { ...at, ref: { styleId: seeded.styles.jkt01, materialValueId: null }, price: '401', version: null }, 400)).message).toBe(AGREED_WORDS.material.en)
    expect((await no('owner', 'PUT', '/pricing/agreed/cells', { ...at, stepId: newId(), price: '401', version: null }, 404)).message).toBe(AGREED_WORDS.gone.en)
    expect(await priceRow(seeded.styles.jkt01, seeded.leather.cow, seeded.steps.from51)).toEqual(stored)
  })

  it('the steps: "up to" moves the next step, a refused end says the rule, a new step after the last, a step with prices stays, the open last stays', async () => {
    let sheet = await sheetOf(P1)
    const first = sheet.steps[0]
    ;({ sheet } = await ok('owner', 'PUT', `/pricing/agreed/steps/${first.id}`, { upTo: 40, version: first.version }))
    expect(sheet.steps.map((step: Json) => [step.from, step.upTo])).toEqual([[1, 40], [41, 100], [101, null]])
    expect((await no('owner', 'PUT', `/pricing/agreed/steps/${first.id}`, { upTo: 100, version: sheet.steps[0].version }, 400)).message).toBe(AGREED_WORDS.step.en)
    expect((await no('owner', 'PUT', `/pricing/agreed/steps/${first.id}`, { upTo: 45, version: 0 }, 409)).message).toBe(AGREED_WORDS.stale.en)
    ;({ sheet } = await ok('owner', 'POST', '/pricing/agreed/steps', { partyId: P1, year: Y }))
    expect(sheet.steps.map((step: Json) => step.from)).toEqual([1, 41, 101, 201])
    expect((await no('owner', 'DELETE', `/pricing/agreed/steps/${sheet.steps[0].id}?version=${sheet.steps[0].version}`, undefined, 409)).message).toBe(AGREED_WORDS.stepHasPrices.en)
    expect((await no('owner', 'DELETE', `/pricing/agreed/steps/${sheet.steps[3].id}?version=${sheet.steps[3].version}`, undefined, 400)).message).toBe(AGREED_WORDS.lastStep.en)
    expect(await auditCount('pricing.stepAdd')).toBe(1)
  })

  it('a year never started: the first write stores its three steps under the ids the screen read; a step out leaves two', async () => {
    // F1: the screen reads with no year (AgreedPricesPage readAgreed(api, {})): P3's sheet is its year that holds today, the year
    // in which a step out finds a step not stored yet (office-agreed.ts stepOwner: "in the year each one's sheet shows").
    const read = await ok('owner', 'GET', `/pricing/agreed?partyId=${P3}`)
    const [sheet] = read.sheets as Json[]
    const year: number = sheet!.year
    expect(sheet!.steps.map((step: Json) => [step.id, step.version])).toEqual([[defaultStepId(P3, year, 1), 0], [defaultStepId(P3, year, 51), 0], [defaultStepId(P3, year, 101), 0]])
    const { sheet: after } = await ok('owner', 'DELETE', `/pricing/agreed/steps/${sheet!.steps[0].id}?version=0`)
    expect(after.steps.map((step: Json) => [step.id, step.from, step.upTo])).toEqual([
      [defaultStepId(P3, year, 51), 1, 100],
      [defaultStepId(P3, year, 101), 101, null],
    ])
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "AgreedPriceStep" WHERE "partyId" = $1 AND year = $2`, [P3, year]))[0]!.n).toBe(2)
    expect((await no('owner', 'DELETE', `/pricing/agreed/steps/${after.steps[0].id}?version=${after.steps[0].version}`, undefined, 400)).message).toBe(AGREED_WORDS.twoSteps.en)
  })

  it('owr-s4-29: a step of a year read with ?year= (never started) is found when the step names its sheet; without it, "gone" as before', async () => {
    const later = Y + 7
    const read = await ok('owner', 'GET', `/pricing/agreed?year=${later}&partyId=${P3}`)
    const [sheet] = read.sheets as Json[]
    expect(sheet!.year).toBe(later)
    const [s1, s51] = sheet!.steps as Json[]
    expect([s1!.id, s1!.version, s51!.id]).toEqual([defaultStepId(P3, later, 1), 0, defaultStepId(P3, later, 51)])
    // No sheet named: the step is looked for only in the year each customer's sheet shows → "gone", nothing stored.
    expect((await no('owner', 'PUT', `/pricing/agreed/steps/${s51!.id}`, { upTo: 80, version: 0 }, 404)).message).toBe(AGREED_WORDS.gone.en)
    const count = async (year: number) => (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "AgreedPriceStep" WHERE "partyId" = $1 AND year = $2`, [P3, year]))[0]!.n
    expect(await count(later)).toBe(0)
    // The sheet named: the year's three steps are stored under the ids the screen read, and the step ends where asked.
    const { sheet: moved } = await ok('owner', 'PUT', `/pricing/agreed/steps/${s51!.id}`, { upTo: 80, version: 0, partyId: P3, year: later })
    expect(moved.year).toBe(later)
    expect(moved.steps.map((step: Json) => [step.id, step.from, step.upTo])).toEqual([
      [defaultStepId(P3, later, 1), 1, 50],
      [defaultStepId(P3, later, 51), 51, 80],
      [defaultStepId(P3, later, 101), 81, null],
    ])
    expect(await count(later)).toBe(3)
    // A step out, by the query, in another year never started.
    const other = later + 1
    const { sheet: out } = await ok('owner', 'DELETE', `/pricing/agreed/steps/${defaultStepId(P3, other, 1)}?version=0&partyId=${P3}&year=${other}`)
    expect(out.steps.map((step: Json) => [step.id, step.from])).toEqual([[defaultStepId(P3, other, 51), 1], [defaultStepId(P3, other, 101), 101]])
    // A sheet named that is not the step's: the step is not found ("gone"), nothing stored.
    expect((await no('owner', 'PUT', `/pricing/agreed/steps/${defaultStepId(P3, later + 2, 51)}`, { upTo: 80, version: 0, partyId: P3, year: later + 3 }, 404)).message).toBe(AGREED_WORDS.gone.en)
    expect(await count(later + 2) + await count(later + 3)).toBe(0)
  })

  it('owr-s4-29 WALL: a step of P1 named with P1\'s sheet by a person limited to P3: "Customer not found.", nothing stored', async () => {
    const later = Y + 9
    const walled = await no('onlyP3', 'PUT', `/pricing/agreed/steps/${defaultStepId(P1, later, 51)}`, { upTo: 80, version: 0, partyId: P1, year: later }, 404)
    expect(walled.message).toBe('Customer not found.')
    const out = await no('onlyP3', 'DELETE', `/pricing/agreed/steps/${defaultStepId(P1, later, 1)}?version=0&partyId=${P1}&year=${later}`, undefined, 404)
    expect(out.message).toBe('Customer not found.')
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "AgreedPriceStep" WHERE "partyId" = $1 AND year = $2`, [P1, later]))[0]!.n).toBe(0)
  })

  it('a row: checked, never stored (it lives by its prices); a duplicate 409; no leather, or another customer\'s private label, refused', async () => {
    const { sheet } = await ok('owner', 'POST', '/pricing/agreed/rows', { partyId: P1, year: Y, ref: kangaroo(seeded.styles.jkt02) })
    expect(sheet.rows.at(-1)).toMatchObject({ ...kangaroo(seeded.styles.jkt02), material: 'Kangaroo', linesUsing: 0 })
    expect(sheet.rows.at(-1).cells.every((cell: Json) => cell.price === null && cell.ask === null)).toBe(true)
    expect((await no('owner', 'POST', '/pricing/agreed/rows', { partyId: P1, year: Y, ref: cow(seeded.styles.jkt01) }, 409)).message).toBe(AGREED_WORDS.duplicate.en)
    expect((await no('owner', 'POST', '/pricing/agreed/rows', { partyId: P1, year: Y, ref: { styleId: seeded.styles.jkt01, materialValueId: null } }, 400)).message).toBe(AGREED_WORDS.material.en)
    expect((await no('owner', 'POST', '/pricing/agreed/rows', { partyId: P3, year: Y, ref: cow(seeded.styles.jkt01) }, 400)).message).toBe(AGREED_WORDS.notAChoice.en)
  })

  it('a percent: each priced cell of the ticked rows a new offer (raiseByPct, Decimal); nothing to change answers 0; refusals in words', async () => {
    const audits = await auditCount('pricing.priceChange')
    const { changed, sheet } = await ok('owner', 'POST', '/pricing/agreed/percent', { partyId: P1, year: Y, refs: [cow(seeded.styles.jkt02)], pct: '10' })
    expect(changed).toBe(3)
    // Four steps since the steps case above (a new step from 201, no price in it): its cell stays empty.
    expect(rowOf(sheet, cow(seeded.styles.jkt02))!.cells.map((cell: Json) => [cell.price, cell.state])).toEqual([['396', 'OFFER'], ['379.5', 'OFFER'], ['363', 'OFFER'], [null, null]])
    expect(await auditCount('pricing.priceChange')).toBe(audits + 3)
    expect((await ok('owner', 'POST', '/pricing/agreed/percent', { partyId: P1, year: Y, refs: [kangaroo(seeded.styles.jkt02)], pct: '5' })).changed).toBe(0)
    expect((await no('owner', 'POST', '/pricing/agreed/percent', { partyId: P1, year: Y, refs: [cow(seeded.styles.jkt02)], pct: '0' }, 400)).message).toBe(AGREED_WORDS.percent.en)
    expect((await no('owner', 'POST', '/pricing/agreed/percent', { partyId: P1, year: Y, refs: [cow(seeded.styles.jkt02)], pct: '-100' }, 400)).message).toBe(AGREED_WORDS.percentRange.en)
  })

  it('the tick on an asked price: the wish becomes the agreed price, the ask answered', async () => {
    // P1's buyer asks 410 for JKT-01 Cowhide 51+ (put in place as the portal writes it: the buyer is P1's portal person).
    const askId = newId()
    await admin(`INSERT INTO "AgreedPriceAsk" (id, "tenantId", "partyId", year, "styleId", "materialValueId", "stepId", wish, "askedById", "askedAt", state, version) VALUES ($1, $2, $3, $4, $5, $6, $7, 395.00, $8, now(), 'OPEN', 1)`, [askId, T, P1, Y, seeded.styles.jkt01, seeded.leather.cow, seeded.steps.from51, seeded.buyerId])
    const { agreed, sheet } = await ok('owner', 'POST', '/pricing/agreed/asks/accept', { partyId: P1, askIds: [askId] })
    expect(agreed).toBe(1)
    expect(rowOf(sheet, cow(seeded.styles.jkt01))!.cells[1]).toMatchObject({ price: '395', state: 'AGREED', ask: null })
    expect((await admin<Json>(`SELECT state::text AS state FROM "AgreedPriceAsk" WHERE id = $1`, [askId]))[0]!.state).toBe('DONE')
    // Asked again: nothing open any more (0, the sheet as it is).
    expect((await ok('owner', 'POST', '/pricing/agreed/asks/accept', { partyId: P1, askIds: [askId] })).agreed).toBe(0)
  })

  it('drafts and SENT requests read a new price live: no request line, confirmed line or invoice line is written by any command', async () => {
    const before = await frozenRows()
    await ok('owner', 'PUT', '/pricing/agreed/cells', { partyId: P1, year: Y, ref: kangaroo(seeded.styles.jkt01), stepId: seeded.steps.from101, price: '360', version: null })
    await ok('owner', 'POST', '/pricing/agreed/percent', { partyId: P1, year: Y, refs: [kangaroo(seeded.styles.jkt01)], pct: '-3' })
    expect(await frozenRows()).toEqual(before)
  })
})

describe('Finance › Agreed prices: the walls (owr-s4-2 step 2.1, 2.5)', () => {
  it('Sales (pricelists.view without the price grain): the read 403 in words and no price; every write 403', async () => {
    const read = await call('sales', 'GET', `/pricing/agreed?year=${Y}&partyId=${P1}`)
    expect(read.statusCode, read.body).toBe(403)
    expect(read.json().error.message).toBe('Shown to people who see prices.')
    expect(readableText(read.json())).not.toContain('420')
    expect((await call('sales', 'GET', '/pricing/agreed')).statusCode).toBe(403)
    for (const [method, url, payload] of [
      ['PUT', '/pricing/agreed/cells', { partyId: P1, year: Y, ref: cow(seeded.styles.jkt01), stepId: seeded.steps.from1, price: '1', version: null }],
      ['POST', '/pricing/agreed/steps', { partyId: P1, year: Y }],
      ['POST', '/pricing/agreed/rows', { partyId: P1, year: Y, ref: kangaroo(seeded.styles.jkt01) }],
      ['POST', '/pricing/agreed/percent', { partyId: P1, year: Y, refs: [cow(seeded.styles.jkt01)], pct: '5' }],
      ['POST', '/pricing/agreed/asks/accept', { partyId: P1, askIds: [newId()] }],
    ] as const) {
      const response = await call('sales', method, url, payload)
      expect(response.statusCode, `${method} ${url}`).toBe(403)
    }
  })

  it('a person limited to P3 never reads P1: "Customer not found." (as an unknown id); the list holds P3 only', async () => {
    const walled = await call('onlyP3', 'GET', `/pricing/agreed?year=${Y}&partyId=${P1}`)
    const unknown = await call('onlyP3', 'GET', `/pricing/agreed?year=${Y}&partyId=${newId()}`)
    expect([walled.statusCode, unknown.statusCode]).toEqual([404, 404])
    expect(walled.json().error.message).toBe('Customer not found.')
    const all = await ok('onlyP3', 'GET', `/pricing/agreed?year=${Y}`)
    expect(all.customers.map((customer: Json) => customer.id)).toEqual([P3])
    expect(JSON.stringify(all)).not.toContain(P1)
    expect(JSON.stringify(all)).not.toContain(seeded.styles.jkt01)
    const write = await call('onlyP3', 'PUT', '/pricing/agreed/cells', { partyId: P1, year: Y, ref: cow(seeded.styles.jkt01), stepId: seeded.steps.from1, price: '1', version: null })
    expect(write.statusCode).toBe(404)
  })
})

describe('a new price waits, the one agreed before counts until the customer says yes', () => {
  const at = async (): Promise<Json> => rowOf(await sheetOf(P1), cow(seeded.styles.jkt01))!.cells[1]
  const type = (price: string, version: number) => ok('owner', 'PUT', '/pricing/agreed/cells', { partyId: P1, year: Y, ref: cow(seeded.styles.jkt01), stepId: seeded.steps.from51, price, version })
  /** What an order of 60 pieces of it is priced with on a day of that year. */
  const counts = async (): Promise<Json> => {
    const from = ((await sheetOf(P1)).steps as Json[]).find((step) => step.id === seeded.steps.from51)!.from
    const { agreed: facts } = await database.withScope({ audience: 'office', tenantId: T, actorId: OWNER }, (client) => agreedSourcesOf(client, { companyId: companyA, partyId: P1, day: `${Y}-06-01`, styleIds: [seeded.styles.jkt01] }))
    return facts.find((fact) => fact.fromQuantity === from && fact.materialValueId === seeded.leather.cow)!
  }
  let agreed: Json

  it('the old yes stands beside the new price with its day and person, and prices the orders', async () => {
    // Agreed first, whatever the tests before left on this cell.
    await admin(`UPDATE "AgreedPrice" SET state = 'AGREED', "agreedAt" = now(), "agreedById" = $1, "standingPrice" = NULL, "standingAgreedAt" = NULL, "standingAgreedById" = NULL WHERE "partyId" = $2 AND year = $3 AND "styleId" = $4 AND "materialValueId" = $5 AND "stepId" = $6`, [OWNER, P1, Y, seeded.styles.jkt01, seeded.leather.cow, seeded.steps.from51])
    agreed = await at()
    expect(agreed).toMatchObject({ state: 'AGREED', standing: null })
    await type('411', agreed.version)
    expect(await at()).toMatchObject({ price: '411', state: 'OFFER', standing: agreed.price })
    await type('412', (await at()).version)
    expect(await at()).toMatchObject({ price: '412', state: 'OFFER', standing: agreed.price })
    expect(await counts()).toMatchObject({ unitPrice: expect.stringMatching(new RegExp(`^${agreed.price}(\\.0+)?$`)), state: 'AGREED' })
  })

  it('the first price of the next year waits too: the one agreed this year stands beside it and prices the orders of January', async () => {
    const body = { partyId: P1, year: Y + 1, ref: cow(seeded.styles.jkt01) }
    const now = await at()
    // This year too a new price waits on the agreed one: that one is what both said yes to.
    expect(now).toMatchObject({ state: 'OFFER', standing: agreed.price })
    const same = ((await sheetOf(P1)).steps as Json[]).find((step) => step.id === seeded.steps.from51)!.from
    const step = ((await sheetOf(P1, Y + 1)).steps as Json[]).find((entry) => entry.from >= same)!
    const { sheet } = await ok('owner', 'PUT', '/pricing/agreed/cells', { ...body, stepId: step.id, price: '777', version: null })
    const cell = (rowOf(sheet, cow(seeded.styles.jkt01))!.cells as Json[]).find((entry) => entry.price === '777')
    expect(cell).toMatchObject({ state: 'OFFER', standing: agreed.price })
    const { agreed: facts, steps } = await database.withScope({ audience: 'office', tenantId: T, actorId: OWNER }, (client) => agreedSourcesOf(client, { companyId: companyA, partyId: P1, day: `${Y + 1}-01-02`, styleIds: [seeded.styles.jkt01] }))
    const ask = { styleId: seeded.styles.jkt01, materialValueId: seeded.leather.cow, orderQuantity: step.from }
    expect(agreedFactOf({ ...ask, day: `${Y + 1}-01-02` }, facts, steps)).toMatchObject({ state: 'AGREED', year: Y, unitPrice: expect.stringMatching(new RegExp(`^${agreed.price}(\\.0+)?$`)) })
    // This year is as it was.
    expect(await at()).toEqual(now)
  })

  it('taken back: agreed as it was, with the same day and person; once; another screen’s version is refused', async () => {
    const body = { partyId: P1, year: Y, ref: cow(seeded.styles.jkt01), stepId: seeded.steps.from51 }
    await no('owner', 'POST', '/pricing/agreed/cells/take-back', { ...body, version: agreed.version }, 409)
    await no('sales', 'POST', '/pricing/agreed/cells/take-back', { ...body, version: (await at()).version }, 403)
    await no('onlyP3', 'POST', '/pricing/agreed/cells/take-back', { ...body, version: (await at()).version }, 404)
    await ok('owner', 'POST', '/pricing/agreed/cells/take-back', { ...body, version: (await at()).version })
    expect(await at()).toMatchObject({ price: agreed.price, state: 'AGREED', standing: null })
    expect((await no('owner', 'POST', '/pricing/agreed/cells/take-back', { ...body, version: (await at()).version }, 409)).message).toBe('Nothing was agreed before this price: type another price instead.')
    // The database holds it: nothing stands beside a price that is agreed.
    await expect(admin(`UPDATE "AgreedPrice" SET "standingPrice" = 1, "standingAgreedAt" = now(), "standingAgreedById" = $1 WHERE "partyId" = $2 AND state = 'AGREED'`, [OWNER, P1])).rejects.toThrow(/AgreedPrice_standing_check|only while a new one waits/)
  })

  it('a yes to an asked price taken back: the price is what it was and the ask waits again', async () => {
    const askId = newId()
    const planted = (wish: number, id = askId) => admin(`INSERT INTO "AgreedPriceAsk" (id, "tenantId", "partyId", year, "styleId", "materialValueId", "stepId", wish, state, "askedAt", "askedById", version, "updatedAt") SELECT $1, "tenantId", "partyId", year, $2, $3, $4, $5, 'OPEN', now(), "askedById", 1, now() FROM "AgreedPriceAsk" WHERE id = $6`, [id, seeded.styles.jkt01, seeded.leather.cow, seeded.steps.from51, wish, seeded.askId])
    await planted(390)
    const before = await at()
    expect((await ok('owner', 'POST', '/pricing/agreed/asks/accept', { partyId: P1, askIds: [askId] })).agreed).toBe(1)
    expect(await at()).toMatchObject({ price: '390', state: 'AGREED', ask: null })
    expect((await ok('owner', 'POST', '/pricing/agreed/asks/undo', { partyId: P1, askIds: [askId] })).undone).toBe(1)
    expect(await at()).toMatchObject({ price: before.price, state: 'AGREED', standing: null, ask: { id: askId, wish: '390' } })
    // Asked while an offer of ours stood on an older agreed price: both are there again, the older one with its own yes.
    await ok('owner', 'POST', '/pricing/agreed/asks/accept', { partyId: P1, askIds: [askId] })
    await type('412', (await at()).version)
    const waiting = newId()
    await planted(388, waiting)
    const offer = await at()
    expect(offer).toMatchObject({ price: '412', state: 'OFFER', standing: '390' })
    const yesOf = async () => (await admin<Json>(`SELECT "standingAgreedAt" AS at, "standingAgreedById" AS by FROM "AgreedPrice" WHERE "partyId" = $1 AND "unitPrice" = 412`, [P1]))[0]
    const yes = await yesOf()
    // A price that stood before is only taken over from the agreed one (the rule every writer keeps).
    await admin(`CREATE FUNCTION test_only_taken_over() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW."standingPrice" IS NOT NULL AND (NEW."standingPrice", NEW."standingAgreedAt", NEW."standingAgreedById") IS DISTINCT FROM (OLD."standingPrice", OLD."standingAgreedAt", OLD."standingAgreedById")
         AND (OLD."state"::text <> 'AGREED' OR (NEW."standingPrice", NEW."standingAgreedAt", NEW."standingAgreedById") IS DISTINCT FROM (OLD."unitPrice", OLD."agreedAt", OLD."agreedById")) THEN
        RAISE EXCEPTION 'a price that stood before comes from nowhere';
      END IF;
      RETURN NULL; END $$`)
    await admin('CREATE TRIGGER test_only_taken_over AFTER UPDATE ON "AgreedPrice" FOR EACH ROW EXECUTE FUNCTION test_only_taken_over()')
    await ok('owner', 'POST', '/pricing/agreed/asks/accept', { partyId: P1, askIds: [waiting] })
    expect(await at()).toMatchObject({ price: '388', state: 'AGREED', standing: null })
    await ok('owner', 'POST', '/pricing/agreed/asks/undo', { partyId: P1, askIds: [waiting] })
    expect(await at()).toMatchObject({ price: '412', state: 'OFFER', standing: '390', ask: { id: waiting } })
    expect(await yesOf()).toEqual(yes)
    await admin('DROP TRIGGER test_only_taken_over ON "AgreedPrice"')
    // Ten minutes later the customer counts on our yes: a new price is an offer then.
    await ok('owner', 'POST', '/pricing/agreed/asks/accept', { partyId: P1, askIds: [waiting] })
    await admin('ALTER TABLE "AgreedPriceAsk" DISABLE TRIGGER USER')
    await admin(`UPDATE "AgreedPriceAsk" SET "answeredAt" = "answeredAt" - interval '11 minutes' WHERE id = $1`, [waiting])
    await admin('ALTER TABLE "AgreedPriceAsk" ENABLE TRIGGER USER')
    expect((await no('owner', 'POST', '/pricing/agreed/asks/undo', { partyId: P1, askIds: [waiting] }, 409)).message).toContain('older than ten minutes')
    // Something newer on the price: the way back is over.
    await admin('ALTER TABLE "AgreedPriceAsk" DISABLE TRIGGER USER')
    await admin(`UPDATE "AgreedPriceAsk" SET state = 'OPEN', "answeredAt" = NULL, "answeredById" = NULL WHERE id = $1`, [askId])
    await admin('ALTER TABLE "AgreedPriceAsk" ENABLE TRIGGER USER')
    await ok('owner', 'POST', '/pricing/agreed/asks/accept', { partyId: P1, askIds: [askId] })
    await type('395', (await at()).version)
    await no('owner', 'POST', '/pricing/agreed/asks/undo', { partyId: P1, askIds: [askId] }, 409)
  })
})
