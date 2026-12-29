import { randomBytes } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FactoryDatabase } from '@nexus/factory-db'
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { WAIT_WORDS } from '@nexus/factory-domain/sales/orders-depth/rules'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'

/**
 * The made-to-measure follow-ups (B-W2b-368; XF1:01 – XF1:05) on the local stack, through the app's real routes: a throwaway
 * PostgreSQL 17 database with every factory-db seed (the JACKET template, SEED-JKT-01 flagged made to measure, the private rider
 * SEED-R1, company A's plant, numbering and mail identity), FAKE files and mail (the harness), and office people holding their role
 * templates (sales, the production manager, the administrator, the owner, read-only). Made-to-measure is started for JACKET here
 * (GATE-MTM, B-W2b-248's switch) and stopped again where a test says so. Test data past its guards: SEED-JKT-01's brand cleared (the
 * private rider may order it), the quote version accepted, a returned unit's RMA copied from SEED-RMA-0002, and a confirmed review
 * put back to waiting for one release check. Every name, number and address is made up; every time is relative to now. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/sales/mtm/followups`.
 */

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

const SEED_DIR = fileURLToPath(new URL('../../../../../../packages/factory-db/seed', import.meta.url))
const NS = 'mtm-368'
const sid = (key: string) => seedUuid(NS, key)
const T = sid('tenant')
const companyA = sid('company:A')

const PEOPLE = { sales: newId(), pm: newId(), admin: newId(), owner: newId(), reader: newId() } as const
type Person = keyof typeof PEOPLE
const ROLE_OF: Record<Person, string> = { sales: 'sales', pm: 'production_manager', admin: 'admin', owner: 'owner', reader: 'read_only' }
const SESSIONS: Record<string, SessionContext> = {}
const grantsOf = (role: string): Grant[] => {
  const template = templateOf(role)!
  return [{ permissions: [...template.permissions, ...template.grains.map((grain) => grainPermission(grain) as Permission)], companies: 'all', sites: 'all', parties: 'all' }]
}

let h: Harness
let app: FastifyInstance
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!
async function force(sql: string, values: unknown[] = []): Promise<void> {
  await admin('SET session_replication_role = replica')
  try {
    await admin(sql, values)
  } finally {
    await admin('SET session_replication_role = DEFAULT')
  }
}
const run = randomBytes(4).toString('hex')
let keys = 0
const call = (person: Person, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': person, ...(method !== 'GET' ? { 'idempotency-key': `w2b368-${run}-${++keys}` } : {}) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(person: Person, method: Method, url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(person, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json() as Json
}
async function no(person: Person, method: Method, url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(person, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return (response.json() as Json).error
}
const messages = (error: Json): string[] => (error.issues ?? []).map((issue: Json) => String(issue.message))
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()

const S = { r1: '', jacket: '', jkt01: '', blk: '' }
const RIDER = 'Made-up rider 368'
const values = { chest: '100', waist: '84', sleeve: '64', height: '178' }

const templateUrl = () => `/product/measurement-templates/${S.jacket}`
async function switchMtm(on: boolean): Promise<void> {
  const rules = (await ok('owner', 'GET', `${templateUrl()}/mtm-rules`)).rules
  await ok('owner', 'PUT', `${templateUrl()}/mtm-rules/switch`, { version: rules.template.version, on, reason: on ? 'Made-up first made-to-measure order.' : 'Made-up pause.' })
}
const quoteVersion = async (id: string) => (await one<{ version: number }>(`SELECT version FROM "Quote" WHERE id = $1`, [id])).version
const orderVersion = async (id: string) => (await one<{ version: number }>(`SELECT version FROM "SalesOrder" WHERE id = $1`, [id])).version

beforeAll(async () => {
  h = await startHarness('mtm_w2b368')
  for (const file of readdirSync(SEED_DIR).filter((name) => name.endsWith('.ts')).sort()) {
    const module = (await import(pathToFileURL(join(SEED_DIR, file)).href)) as { seed: (context: { db: FactoryDatabase; namespace: string }) => Promise<unknown> }
    await module.seed({ db: h.database, namespace: NS })
  }
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }))
  for (const [person, role] of Object.entries(ROLE_OF) as Array<[Person, string]>) {
    await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, $4, 'ACTIVE')`, [PEOPLE[person], T, `w2b368-${person}-${run}@example.com`, `Made-up ${person}`])
    SESSIONS[person] = { audience: 'office', tenantId: T, actorId: PEOPLE[person], grants: grantsOf(role) }
  }
  S.r1 = (await one<{ id: string }>(`SELECT id FROM "Party" WHERE "tenantId" = $1 AND code = 'SEED-R1'`, [T])).id
  S.jacket = (await one<{ id: string }>(`SELECT id FROM "MeasurementTemplate" WHERE "tenantId" = $1 AND code = 'JACKET'`, [T])).id
  S.jkt01 = (await one<{ id: string }>(`SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = 'SEED-JKT-01'`, [T])).id
  S.blk = (await one<{ id: string }>(`SELECT id FROM "Colourway" WHERE "styleId" = $1 AND code = 'BLK'`, [S.jkt01])).id
  await force(`UPDATE "Style" SET "brandPartyId" = NULL WHERE id = $1`, [S.jkt01])
  await admin(`UPDATE "Company" SET "vatNumber" = 'IT12345670009', "fiscalCode" = '12345670009', "reaOffice" = 'MI', "reaNumber" = '0000001' WHERE id = $1`, [companyA])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
  // The template measures the height too (the certificate gate reads it), then made-to-measure starts for JACKET.
  const template = (await ok('owner', 'GET', templateUrl())).template
  await ok('owner', 'PUT', `${templateUrl()}/points`, {
    version: template.version,
    points: [
      { code: 'chest', name: 'Chest', minValue: '70', maxValue: '150' },
      { code: 'waist', name: 'Waist', minValue: '60', maxValue: '140' },
      { code: 'sleeve', name: 'Sleeve', minValue: '50', maxValue: '80' },
      { code: 'height', name: 'Height', minValue: '140', maxValue: '210', required: false },
    ],
  })
  await switchMtm(true)
}, 900_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

let rev1 = ''
let quoteId = ''
let orderId = ''
let unitLine = ''
let gridLine = ''
let unitWorkOrder = ''
let baseSize = ''

describe('the order waits for the factory review, in words (XF1:02)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a unit whose measures wait makes a waiting order: its reason is MEASUREMENTS (no yes is asked of anyone)', async () => {
    rev1 = (await ok('sales', 'POST', '/sales/mtm/profiles', { partyId: S.r1, riderName: RIDER, garmentType: 'JACKET', measurements: values, takenAt: ago(1), measuredByUserId: PEOPLE.sales, measuredPlace: 'Made-up showroom', privacyNoticeRef: 'Made-up notice v1', privacyNoticeAt: ago(2) }, 201)).profile.id
    const quote = (await ok('sales', 'POST', '/sales/quotes', { companyId: companyA, partyId: S.r1 }, 201)).quote
    quoteId = quote.id
    // B-CP-011 (the money wall): the sales role may not send a typed price (refused, nothing written); the owner types it.
    await no('sales', 'POST', `/sales/quotes/${quoteId}/lines/made-to-measure`, { version: quote.version, styleId: S.jkt01, colourwayId: S.blk, measurementProfileId: rev1, unitPrice: '610' }, 403)
    await ok('owner', 'POST', `/sales/quotes/${quoteId}/lines/made-to-measure`, { version: quote.version, styleId: S.jkt01, colourwayId: S.blk, measurementProfileId: rev1, unitPrice: '610' }, 201)
    await ok('sales', 'POST', `/sales/quotes/${quoteId}/lines`, { version: await quoteVersion(quoteId), styleId: S.jkt01, colourwayId: S.blk, sizes: [{ size: '52', quantity: 2 }] }, 201)
    const version = await one<{ id: string }>(`SELECT id FROM "QuoteVersion" WHERE "quoteId" = $1 ORDER BY revision DESC LIMIT 1`, [quoteId])
    const accepted = await one<{ billTo: Json; shipTo: Json }>(`SELECT v."billTo", v."shipTo" FROM "QuoteVersion" v JOIN "Quote" q ON q.id = v."quoteId" WHERE q."tenantId" = $1 AND q.number = 'SEED-Q-0001'`, [T])
    await force(`UPDATE "QuoteVersion" SET status = 'ACCEPTED', "billTo" = $2, "shipTo" = $3 WHERE id = $1`, [version.id, accepted.billTo, accepted.shipTo])
    await force(`UPDATE "Quote" SET status = 'ACCEPTED' WHERE id = $1`, [quoteId])
    orderId = (await ok('sales', 'POST', '/sales/orders', { quoteVersionId: version.id, customerRef: 'PO-368-1' }, 201)).order.id
    const lines = await admin<{ id: string; kind: string; baseSize: string | null }>(`SELECT id, kind::text, "baseSize" FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq`, [orderId])
    unitLine = lines.find((line) => line.kind === 'MADE_TO_MEASURE')!.id
    gridLine = lines.find((line) => line.kind === 'SIZE_GRID')!.id
    baseSize = lines.find((line) => line.kind === 'MADE_TO_MEASURE')!.baseSize!
    expect(baseSize).toBeTruthy()
    const approval = await ok('sales', 'GET', `/sales/orders/${orderId}/approval`)
    expect(approval).toMatchObject({ status: 'PENDING_APPROVAL', waiting: true, reasons: [{ reason: 'MEASUREMENTS', words: WAIT_WORDS.MEASUREMENTS }] })
    expect((await ok('sales', 'GET', `/sales/orders/${orderId}/made-to-measure`)).made).toMatchObject({ waitsForReview: true, units: [{ lineId: unitLine, profile: { id: rev1, review: 'WAITING' } }] })
  })
})

// ---- B-SA-035b (sales page plan N7; 10-order-page §2.2 L3): the order read names a made-to-measure line's rider ONLY under
// sales.measurements.view over the customer — the rider's name, the garment type, the profile's revision; never a measurement --------
describe('the order read names the unit’s rider only with the measurements right (B-SA-035b)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const ORDERS_ONLY = 'ordersOnly' as Person
  const OTHER_CUSTOMER = 'measurementsOfAnother' as Person
  beforeAll(() => {
    SESSIONS[ORDERS_ONLY] = { audience: 'office', tenantId: T, actorId: newId(), grants: [{ permissions: ['orders.view'], companies: 'all', sites: 'all', parties: 'all' }] }
    // Measurements of another customer only (the order itself read under an all-customers orders right): still no rider here.
    SESSIONS[OTHER_CUSTOMER] = { audience: 'office', tenantId: T, actorId: newId(), grants: [{ permissions: ['orders.view'], companies: 'all', sites: 'all', parties: 'all' }, { permissions: ['sales.measurements.view'], companies: 'all', sites: 'all', parties: [newId()] }] }
  })
  const linesOf = async (person: Person) => ((await ok(person, 'GET', `/sales/orders/${orderId}`)).order.lines as Json[])

  it('with sales.measurements.view: the unit line’s rider by name, garment and revision; the grid line none; no measurement in the read', async () => {
    const lines = await linesOf('sales')
    const unit = lines.find((line) => line.id === unitLine)!
    expect(unit.rider).toEqual({ profileId: rev1, name: RIDER, garmentType: 'JACKET', revision: expect.any(Number) })
    expect(lines.find((line) => line.id === gridLine)!.rider).toBeNull()
    expect(Object.keys(unit.rider).sort()).toEqual(['garmentType', 'name', 'profileId', 'revision'])
    expect(JSON.stringify(unit)).not.toMatch(/"(measurements|fitNotes|internalNote|chest|waist|sleeve)"/)
  })

  it('without it (or with it for another customer only): rider null — the line says only "Made to measure"', async () => {
    for (const person of [ORDERS_ONLY, OTHER_CUSTOMER]) {
      const lines = await linesOf(person)
      expect(lines.find((line) => line.id === unitLine)!.rider, person).toBeNull()
      expect(JSON.stringify(lines), person).not.toContain(RIDER)
    }
  })
})
// ---- end B-SA-035b

describe('the worksheet PDF is made once per revision (XF1:05)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('two people keeping the same new version at once get ONE version and ONE stored PDF', async () => {
    const [first, second] = await Promise.all([ok('sales', 'POST', `/sales/mtm/profiles/${rev1}/worksheets`, { companyId: companyA, language: 'en' }), ok('admin', 'POST', `/sales/mtm/profiles/${rev1}/worksheets`, { companyId: companyA, language: 'en' })])
    expect(second.worksheet.id).toBe(first.worksheet.id)
    expect(first.worksheet.version).toBe(1)
    expect((await one(`SELECT count(*)::int AS n FROM "GeneratedDocument" WHERE "recordType" = 'MeasurementProfile' AND "recordId" = $1`, [rev1])).n).toBe(1)
    expect((await one(`SELECT count(*)::int AS n FROM "StoredFile" WHERE "recordType" = 'MeasurementProfile' AND "recordId" = $1 AND kind = 'DOCUMENT'`, [rev1])).n).toBe(1)
  })
})

describe('a quote prices a suit to measure as it prices a sized one', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the list, the price its cost suggests, a typed one with its reason and discount, and a target: one piece, every step in words; a size asked is no part of it', async () => {
    const made = (await ok('sales', 'POST', '/sales/quotes', { companyId: companyA, partyId: S.r1 }, 201)).quote
    await ok('owner', 'POST', `/sales/quotes/${made.id}/lines/made-to-measure`, { version: made.version, styleId: S.jkt01, colourwayId: S.blk, measurementProfileId: rev1, unitPrice: '610' }, 201)
    const read = async (who: Person = 'owner') => (await ok(who, 'GET', `/sales/quotes/${made.id}/pricing`)).lines[0] as Json
    const stored = (lineId: string) => one<Json>('SELECT kind::text, quantity, "unitPrice"::float8 AS price, "netAmount" AS net, "adjustmentReason" AS reason, "priceSteps" IS NOT NULL AS steps, (SELECT count(*)::int FROM "QuoteLineSize" s WHERE s."lineId" = l.id) AS sizes FROM "QuoteLine" l WHERE id = $1', [lineId])
    const price = async (body: Json, status = 200) => {
      const answer = await call('owner', 'PUT', `/sales/quotes/${made.id}/lines/${line.lineId}/price`, { version: await quoteVersion(made.id), ...body })
      expect(answer.statusCode, answer.body).toBe(status)
      return answer.json() as Json
    }
    // A private rider's price has the VAT inside.
    const net = (gross: number) => Math.round((gross * 100) / 1.22)
    const line = await read()
    expect(line).toMatchObject({ kind: 'MADE_TO_MEASURE', quantity: 1, steps: null })
    // From the price list, where one prices it; else the refusal says what to do.
    const fromList = await price({ start: 'LIST' }, line.fromList ? 200 : 409)
    if (line.fromList) expect(fromList.line.steps.map((step: Json) => step.kind)).toEqual(['LIST', 'NET'])
    else expect(fromList.error.message).toMatch(/type one with its reason/)
    // Typed, with its reason, a discount off it: one piece at the net, the steps in words.
    const typed = await price({ start: 'MANUAL', startPrice: '700', startReasonCode: 'VOLUME', discount: { pct: '10' } })
    expect(typed.line.unitPrice).toBe('630')
    expect(typed.line.steps.map((step: Json) => step.kind)).toEqual(['MANUAL', 'DISCOUNT', 'NET'])
    expect(typed.line.why.sentence).toBeTruthy()
    expect(await stored(line.lineId)).toEqual({ kind: 'MADE_TO_MEASURE', quantity: 1, price: 630, net: net(630), reason: 'VOLUME', steps: true, sizes: 0 })
    // The price its cost suggests, of its base size; held in words where the cost is not whole.
    const suggested = (await read()).suggested
    const from = await price({ start: 'SUGGESTED' }, suggested?.unitPrice ? 200 : 409)
    if (suggested?.unitPrice) expect(from.line.unitPrice).toBe(suggested.unitPrice)
    else expect(from.error.message.length).toBeGreaterThan(20)
    // A target price for the whole quote takes the suit too.
    const goal = await ok('owner', 'POST', `/sales/quotes/${made.id}/goal-seek`, { version: await quoteVersion(made.id), target: { kind: 'UNIT_PRICE', unitPrice: '590' } })
    expect(goal.lines ?? goal.goal?.lines).toEqual([expect.objectContaining({ lineId: line.lineId, pieces: 1, to: expect.objectContaining({ unitPrice: '590' }) })])
    expect(await stored(line.lineId)).toMatchObject({ quantity: 1, price: 590, net: net(590), sizes: 0 })
    // Without the price right no figure; the size it is graded from is on the quote's line, for its cost.
    for (const field of ['unitPrice', 'steps', 'fromList']) expect(await read('sales'), field).not.toHaveProperty(field)
    expect((await ok('owner', 'GET', `/sales/quotes/${made.id}`)).quote.lines[0]).toMatchObject({ kind: 'MADE_TO_MEASURE', baseSize: expect.any(String) })
  })
})

describe('a suit to measure takes the price list’s surcharge of the size it is graded from', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  // A private rider's prices have the VAT inside: 549.00 is 669.78, 30.00 is 36.60.
  const [LIST, EXTRA] = [669.78, 36.6]
  let quote = ''
  let line = ''
  let sizes: string[] = []
  const put = async (body: Json, status = 200) => {
    const answer = await call('owner', 'PUT', `/sales/quotes/${quote}/lines/${line}/price`, { version: await quoteVersion(quote), ...body })
    expect(answer.statusCode, answer.body).toBe(status)
    return answer.json() as Json
  }
  const grade = async (baseSize: string, more: Json = {}) => ok('owner', 'PATCH', `/sales/quotes/${quote}/lines/${line}/made-to-measure`, { version: await quoteVersion(quote), baseSize, ...more })
  const add = async (more: Json) => {
    await ok('owner', 'POST', `/sales/quotes/${quote}/lines/made-to-measure`, { version: await quoteVersion(quote), styleId: S.jkt01, colourwayId: S.blk, measurementProfileId: rev1, ...more }, 201)
    return (await one<{ id: string }>(`SELECT l.id FROM "QuoteLine" l JOIN "QuoteVersion" v ON v.id = l."versionId" WHERE v."quoteId" = $1 ORDER BY l.seq DESC LIMIT 1`, [quote])).id
  }
  /** The price of the line, and its steps as [kind, what it changes]. */
  const stands = async (id = line) => {
    const row = await one<Json>(`SELECT "unitPrice"::float8 AS price, "priceSteps" AS steps FROM "QuoteLine" WHERE id = $1`, [id])
    return [row.price, (row.steps as Json[] | null)?.map((step) => (step.delta === undefined ? step.kind : `${step.kind} ${Number(step.delta)}`)) ?? null]
  }
  const plus = (...parts: number[]) => Math.round(parts.reduce((sum, part) => sum + part, 0) * 1e6) / 1e6

  beforeAll(async () => {
    sizes = (await one<{ sizes: string[] }>(`SELECT sizes FROM "Style" WHERE id = $1`, [S.jkt01])).sizes
    const { list } = await ok('owner', 'POST', '/sales/price-lists', { companyId: companyA, code: 'PL-MADE-UP-MTM', name: 'Made-up', kind: 'CONTRACT' }, 201)
    const at = `/sales/price-lists/${list.id}/versions/${list.versions[0].id}`
    const version = async () => (await ok('owner', 'GET', `/sales/price-lists/${list.id}`)).list.versions[0].version as number
    await ok('owner', 'PUT', `${at}/entries`, { version: await version(), entries: [{ styleId: S.jkt01, colourwayId: null, unitPrice: '549' }] })
    await ok('owner', 'PUT', `${at}/size-surcharges`, { version: await version(), surcharges: [{ styleId: null, size: sizes.at(-1), amount: '30', pct: null }] })
    await ok('owner', 'POST', `${at}/activate`, { version: await version() })
    await force(`UPDATE "Party" SET "priceListId" = $2 WHERE id = $1`, [S.r1, list.id])
    quote = (await ok('sales', 'POST', '/sales/quotes', { companyId: companyA, partyId: S.r1 }, 201)).quote.id
    line = await add({ baseSize: sizes.at(-1) })
  }, SLOW_TEST_TIMEOUT_MS)

  it('added at its list price it holds it as a step of its own, and costs what the same jacket in that size costs', async () => {
    expect(await stands()).toEqual([plus(LIST, EXTRA), ['LIST', `SIZE_SURCHARGE ${EXTRA}`, 'NET']])
    await ok('owner', 'POST', `/sales/quotes/${quote}/lines`, { version: await quoteVersion(quote), styleId: S.jkt01, colourwayId: S.blk, sizes: [{ size: sizes.at(-1), quantity: 1 }] }, 201)
    const grid = await one<{ id: string }>(`SELECT l.id FROM "QuoteLine" l JOIN "QuoteVersion" v ON v.id = l."versionId" WHERE v."quoteId" = $1 AND l.kind = 'SIZE_GRID'`, [quote])
    await ok('owner', 'PUT', `/sales/quotes/${quote}/lines/${grid.id}/price`, { version: await quoteVersion(quote), start: 'LIST' })
    expect((await one<Json>(`SELECT "unitPrice"::float8 AS price FROM "QuoteLineSize" WHERE "lineId" = $1`, [grid.id])).price).toBe(plus(LIST, EXTRA))
    // Said to who sees prices, in words; the page offers it from the list as well.
    const read = (await ok('owner', 'GET', `/sales/quotes/${quote}/pricing`)).lines.find((row: Json) => row.lineId === line) as Json
    expect(read.why.sentence).toContain('Size surcharge')
    expect(read.fromList.map((step: Json) => step.kind)).toEqual(['LIST', 'SIZE_SURCHARGE', 'NET'])
    expect(read.stepsProblem).toBeNull()
    expect((await ok('sales', 'GET', `/sales/quotes/${quote}/pricing`)).lines.find((row: Json) => row.lineId === line)).not.toHaveProperty('steps')
  })

  it('the person takes it off and puts it in again; a discount is of the price before it, as for a size', async () => {
    expect((await put({ start: 'LIST', sizeSurcharge: false })).line.unitPrice).toBe(String(LIST))
    expect(await stands()).toEqual([LIST, ['LIST', 'NET']])
    // Left out, it stays out: also for a target.
    await ok('owner', 'POST', `/sales/quotes/${quote}/goal-seek`, { version: await quoteVersion(quote), lineIds: [line], target: { kind: 'DISCOUNT', pct: '10' } })
    expect((await stands())[0]).toBe(plus(LIST, -LIST / 10))
    expect((await put({ start: 'LIST', sizeSurcharge: true, discount: { pct: '10' } })).line.steps.map((step: Json) => step.kind)).toEqual(['LIST', 'DISCOUNT', 'SIZE_SURCHARGE', 'NET'])
    expect((await stands())[0]).toBe(plus(LIST, -LIST / 10, EXTRA))
    // In it, it stays in it: a target moves the rest.
    await ok('owner', 'POST', `/sales/quotes/${quote}/goal-seek`, { version: await quoteVersion(quote), lineIds: [line], target: { kind: 'DISCOUNT', pct: '20' } })
    expect((await stands())[0]).toBe(plus(LIST, -LIST / 5, EXTRA))
    await put({ start: 'LIST' })
  })

  it('graded from another size its price follows the list; a price typed, and a net typed, never move', async () => {
    await grade(sizes[0]!)
    expect(await stands()).toEqual([LIST, ['LIST', 'NET']])
    await grade(sizes.at(-1)!)
    expect(await stands()).toEqual([plus(LIST, EXTRA), ['LIST', `SIZE_SURCHARGE ${EXTRA}`, 'NET']])
    await grade(sizes.at(-1)!, { note: 'Made-up words.' })
    expect((await stands())[0]).toBe(plus(LIST, EXTRA))
    await put({ start: 'LIST', net: { unitPrice: '650', reasonCode: 'VOLUME' } })
    await grade(sizes[0]!)
    expect((await stands())[0]).toBe(650)
    // Also a net that is just what the steps make, for the one size and for the other, and beside a discount with a reason of its own: NET says it was typed.
    const off = { discount: { pct: '10', reasonCode: 'VOLUME' } }
    for (const [net, reasonCode, more] of [[LIST, 'VOLUME', {}], [plus(LIST, EXTRA), 'VOLUME', {}], [plus(LIST, -LIST / 10), 'VOLUME', off], [plus(LIST, -LIST / 10), 'TARGET_PRICE', off], [plus(LIST, -LIST / 10, EXTRA), 'TARGET_PRICE', off]] as const) {
      const typed = await put({ start: 'LIST', ...more, net: { unitPrice: String(net), reasonCode, note: 'Made-up words.' } })
      expect(typed.line.steps.findLast((step: Json) => step.kind === 'MANUAL' || step.kind === 'NET' && step.reasonCode), `${net} ${reasonCode}`).toMatchObject({ reasonCode, note: 'Made-up words.' })
      for (const size of [sizes.at(-1)!, sizes[0]!, sizes.at(-1)!, sizes[0]!]) {
        await grade(size)
        expect((await stands())[0], `${net} from ${size}`).toBe(net)
        expect((await one<Json>(`SELECT "adjustmentReason" AS reason FROM "QuoteLine" WHERE id = $1`, [line])).reason).toBe(reasonCode)
      }
    }
    // A discount with a reason and no net typed follows the list.
    await grade(sizes[0]!)
    await put({ start: 'LIST', ...off })
    await grade(sizes.at(-1)!)
    expect((await stands())[0]).toBe(plus(LIST, -LIST / 10, EXTRA))
    // With a discount off the list it is discount and surcharge, as when it is added so; left out it stays out.
    await grade(sizes.at(-1)!)
    await put({ start: 'LIST' })
    await grade(sizes.at(-1)!, { discountPct: '10' })
    expect((await stands())[0]).toBe(plus(LIST, -LIST / 10, EXTRA))
    await put({ start: 'LIST', sizeSurcharge: false })
    await grade(sizes.at(-1)!, { discountPct: '20' })
    expect((await stands())[0]).toBe(plus(LIST, -LIST / 5))
    await grade(sizes.at(-1)!, { unitPrice: '640' })
    expect(await stands()).toEqual([640, null])
    // Added with a price of its own: no step, no surcharge.
    expect(await stands(await add({ baseSize: sizes.at(-1), unitPrice: '610' }))).toEqual([610, null])
    // At the list's price with a discount, it comes in after the discount.
    expect(await stands(await add({ baseSize: sizes.at(-1), discountPct: '10' }))).toEqual([plus(LIST, -LIST / 10, EXTRA), ['LIST', `DISCOUNT ${plus(-LIST / 10)}`, `SIZE_SURCHARGE ${EXTRA}`, 'NET']])
    await force(`UPDATE "Party" SET "priceListId" = NULL WHERE id = $1`, [S.r1])
  })
})

describe('a W1 work order takes a made-to-measure unit (XF1:01)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the review’s CONFIRM lets the order go on; nothing waits any more', async () => {
    await ok('pm', 'POST', `/sales/mtm/profiles/${rev1}/review`, { decision: 'CONFIRM' })
    expect(await ok('sales', 'GET', `/sales/orders/${orderId}/approval`)).toMatchObject({ status: 'CONFIRMED', waiting: false, reasons: [] })
  })

  it('shows the unit as one piece of its base size; makes it on its own MADE_TO_MEASURE work order, once, with its revision', async () => {
    const open = await ok('owner', 'GET', `/production/work-orders/open-lines?salesOrderId=${orderId}`)
    expect(open.lines.find((line: Json) => line.id === unitLine)).toMatchObject({ kind: 'MADE_TO_MEASURE', madeToMeasure: true, sizes: [{ size: baseSize, ordered: 1, onWorkOrders: 0, open: 1 }] })
    const mixed = await no('owner', 'POST', '/production/work-orders', { lines: [{ salesOrderLineId: unitLine }, { salesOrderLineId: gridLine }] }, 400)
    expect(mixed.message).toMatch(/line 10 is a made-to-measure unit: it is made on its own work order \(one garment for one rider\)\. Name it alone\.$/)
    const made = (await ok('owner', 'POST', '/production/work-orders', { lines: [{ salesOrderLineId: unitLine }] }, 201)).workOrder
    unitWorkOrder = made.id
    expect(made).toMatchObject({ kind: 'MADE_TO_MEASURE', status: 'DRAFT', cells: [{ size: baseSize, quantity: 1 }] })
    expect(await one(`SELECT "measurementProfileId", quantity FROM "WorkOrderSize" WHERE "workOrderId" = $1`, [unitWorkOrder])).toEqual({ measurementProfileId: rev1, quantity: 1 })
    expect((await no('owner', 'POST', '/production/work-orders', { lines: [{ salesOrderLineId: unitLine }] }, 400)).message).toBe('Nothing is open to make on these order lines.')
    expect((await no('owner', 'PUT', `/production/work-orders/${unitWorkOrder}/cells`, { version: made.version, cells: [{ salesOrderLineId: unitLine, size: baseSize, quantity: 0 }] }, 409)).message).toContain('makes one made-to-measure unit: its cell does not change')
    // The size grid of the same order is a work order as before (W1).
    expect((await ok('owner', 'POST', '/production/work-orders', { lines: [{ salesOrderLineId: gridLine }] }, 201)).workOrder).toMatchObject({ kind: 'SIZE_GRID', cells: [{ size: '52', quantity: 2 }] })
  })

  it('the release check reads the confirmed revision; it holds a unit whose measures wait, and while made-to-measure is off', async () => {
    const cells = async () => (await ok('owner', 'GET', `/production/work-orders/${unitWorkOrder}/release-check`)).checks.find((check: Json) => check.code === 'CELLS')
    const cellId = (await one<{ id: string }>(`SELECT id FROM "WorkOrderSize" WHERE "workOrderId" = $1`, [unitWorkOrder])).id
    expect(await cells()).toMatchObject({ state: 'OK', message: expect.stringContaining(`for ${RIDER}, JACKET version 1), the measures confirmed by the factory review.`) })
    // Test data past its guards: the confirmed review put back to waiting for this one check.
    await force(`UPDATE "MeasurementProfile" SET "reviewStatus" = 'WAITING' WHERE id = $1`, [rev1])
    expect(await cells()).toMatchObject({ state: 'BLOCKED', problems: [{ path: `cells/${cellId}/measures`, message: expect.stringContaining('wait for the factory review') }] })
    await force(`UPDATE "MeasurementProfile" SET "reviewStatus" = 'CONFIRMED' WHERE id = $1`, [rev1])
    await switchMtm(false)
    expect(await cells()).toMatchObject({ state: 'BLOCKED', problems: [{ path: `cells/${cellId}/mtm`, message: expect.stringContaining('Made-to-measure has not started for measurement template JACKET') }] })
    const draft = (await ok('owner', 'GET', `/production/work-orders/${unitWorkOrder}`)).workOrder
    await ok('owner', 'POST', `/production/work-orders/${unitWorkOrder}/cancel`, { version: draft.version, reason: 'Made-up: made again later.' })
    expect((await no('owner', 'POST', '/production/work-orders', { lines: [{ salesOrderLineId: unitLine }] }, 409)).message).toContain('Made-to-measure has not started for measurement template JACKET')
    await switchMtm(true)
    unitWorkOrder = (await ok('owner', 'POST', '/production/work-orders', { lines: [{ salesOrderLineId: unitLine }] }, 201)).workOrder.id
  })

  it('released by hand it says the same as the print: the start size nobody wrote, the measures that were not compared', async () => {
    const size = (await one<{ size: string | null }>(`SELECT "baseSize" AS size FROM "SalesOrderLine" WHERE id = $1`, [unitLine])).size
    await force(`UPDATE "SalesOrderLine" SET "baseSize" = NULL WHERE id = $1`, [unitLine])
    // Its product is in use: the release would stop at its version before it asks anything else.
    const revision = (await one<{ id: string }>(`SELECT r.id FROM "StyleRevision" r JOIN "SalesOrderLine" l ON l."styleId" = r."styleId" WHERE l.id = $1 ORDER BY (r.status = 'RELEASED') DESC, r.revision DESC LIMIT 1`, [unitLine])).id
    const { version } = (await ok('owner', 'GET', `/production/work-orders/${unitWorkOrder}`)).workOrder
    await ok('owner', 'PATCH', `/production/work-orders/${unitWorkOrder}`, { version, styleRevisionId: revision })
    // Its record says no height, and the sizes name one.
    await force(`UPDATE "MeasurementProfile" SET measurements = measurements - 'height' WHERE id = $1`, [rev1])
    try {
      const asked = await no('owner', 'POST', `/production/work-orders/${unitWorkOrder}/release`, { materialOverride: { reason: 'Made-up: it comes tomorrow' } }, 409)
      const said = (asked.issues as Json[]).map((issue) => `${issue.path}: ${issue.message}`).join('\n')
      expect(said).toContain('override/NO_START_SIZE: Line 10: no start size is written.')
      expect(said).toContain('override/MEASURES_NOT_COMPARED: Line 10: not compared with the certificate: height.')
    } finally {
      await force(`UPDATE "SalesOrderLine" SET "baseSize" = $2 WHERE id = $1`, [unitLine, size])
    }
  })
})

describe('an amendment takes the made-to-measure unit (XF1:01)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('amends an order with a unit: the size grid changes, the unit stays as it was sold; leaving it out is refused in words', async () => {
    const before = await one<{ quantity: number; netAmount: number }>(`SELECT quantity, "netAmount" FROM "SalesOrderLine" WHERE id = $1`, [unitLine])
    const body = { reason: 'Made-up: one more jacket in 52.', lines: [{ id: unitLine }, { id: gridLine, sizes: [{ size: '52', quantity: 3 }] }] }
    const preview = await ok('sales', 'POST', `/sales/orders/${orderId}/amendments/preview`, body)
    expect(preview).toMatchObject({ ok: true, problems: [] })
    expect(preview.diff.lines.map((line: Json) => [line.lineId, line.change, line.piecesBefore, line.piecesAfter])).toEqual([[gridLine, 'CHANGED', 2, 3]])
    const left = await ok('sales', 'POST', `/sales/orders/${orderId}/amendments/preview`, { ...body, lines: [body.lines[1]] })
    expect(left.ok).toBe(false)
    expect(left.problems.map((problem: Json) => problem.message)).toContain('Line 10 is made to measure for one person: a change never leaves it out. Close the line instead.')
    await ok('sales', 'POST', `/sales/orders/${orderId}/amendments`, { ...body, version: await orderVersion(orderId) }, 201)
    expect(await one(`SELECT quantity, "netAmount" FROM "SalesOrderLine" WHERE id = $1`, [unitLine])).toEqual(before)
    expect((await one(`SELECT count(*)::int AS n FROM "SalesOrderLineSize" WHERE "lineId" = $1`, [unitLine])).n).toBe(0)
    expect((await one(`SELECT quantity FROM "SalesOrderLine" WHERE id = $1`, [gridLine])).quantity).toBe(3)
  })

  it('its price changes while a work order makes it, and comes back: the garment stays in its work order, also when its product names no base size', async () => {
    const unit = () => one<Json>(`SELECT kind::text, quantity, "unitPrice"::float8 AS price, "netAmount", "baseSize", "measurementProfileId" FROM "SalesOrderLine" WHERE id = $1`, [unitLine])
    const inWork = () => admin<Json>(`SELECT s.size, s.quantity, w.status::text AS status FROM "WorkOrderSize" s JOIN "WorkOrder" w ON w.id = s."workOrderId" WHERE s."salesOrderLineId" = $1 AND w.status <> 'CANCELLED' ORDER BY s.id`, [unitLine])
    const asked = async () => (await one<{ n: number }>(`SELECT count(*)::int AS n FROM "WorkOrderChange" WHERE "salesOrderId" = $1 AND status = 'PROPOSED'`, [orderId])).n
    const [before, made, waiting] = [await unit(), await inWork(), await asked()]
    expect(made).toHaveLength(1)
    for (const size of [before.baseSize, null]) {
      await force(`UPDATE "SalesOrderLine" SET "baseSize" = $2 WHERE id = $1`, [unitLine, size])
      const body = { reason: 'Made-up: another price.', lines: [{ id: unitLine, unitPrice: '650' }, { id: gridLine }] }
      await no('sales', 'POST', `/sales/orders/${orderId}/amendments`, { ...body, version: await orderVersion(orderId) }, 403)
      await ok('owner', 'POST', `/sales/orders/${orderId}/amendments`, { ...body, askCustomer: false, version: await orderVersion(orderId) }, 201)
      expect(await unit()).toEqual({ ...before, baseSize: size, price: 650, netAmount: Math.round((before.netAmount * 650) / before.price) })
      expect([await inWork(), await asked()]).toEqual([made, waiting])
      await ok('owner', 'POST', `/sales/orders/${orderId}/amendments`, { ...body, askCustomer: false, lines: [{ id: unitLine, unitPrice: String(before.price) }, { id: gridLine }], version: await orderVersion(orderId) }, 201)
      expect(await unit()).toEqual({ ...before, baseSize: size })
      expect([await inWork(), await asked()]).toEqual([made, waiting])
    }
    await force(`UPDATE "SalesOrderLine" SET "baseSize" = $2 WHERE id = $1`, [unitLine, before.baseSize])
    const other = await no('owner', 'POST', `/sales/orders/${orderId}/amendments`, { reason: 'Made-up.', version: await orderVersion(orderId), lines: [{ id: unitLine, unitPrice: '650', sizes: [{ size: '54', quantity: 1 }] }, { id: gridLine }] }, 400)
    expect(messages(other)).toEqual(['This line is made to measure for one person: its size and its piece stay. Its price may change.'])
    expect(await unit()).toEqual(before)
  })
})

const rma = sid('rma:368')
const rmaLine = sid('rma-line:368')

describe('a remake is a return outcome (XF1:03)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the decision preview offers REMAKE for the unit’s line (scrapped or quarantined), never for another line', async () => {
    await force(
      `INSERT INTO "ReturnAuthorisation" SELECT (jsonb_populate_record(NULL::"ReturnAuthorisation", to_jsonb(r) || $2::jsonb)).* FROM "ReturnAuthorisation" r WHERE r."tenantId" = $1 AND r.number = 'SEED-RMA-0002'`,
      [T, JSON.stringify({ id: rma, number: 'RMA-368-0001', partyId: S.r1, contactId: null, salesOrderId: null, status: 'RECEIVED', outcomeWanted: null, inspectedAt: null, replacementOrderId: null, closedAt: null, statusReason: null, finishReason: null, scanCode: null, policyId: null, withdrawal: false, version: 1 })],
    )
    await force(
      `INSERT INTO "ReturnLine" SELECT (jsonb_populate_record(NULL::"ReturnLine", to_jsonb(l) || $2::jsonb)).* FROM "ReturnLine" l JOIN "ReturnAuthorisation" r ON r.id = l."returnId" WHERE r."tenantId" = $1 AND r.number = 'SEED-RMA-0002' ORDER BY l.seq LIMIT 1`,
      [T, JSON.stringify({ id: rmaLine, returnId: rma, partyId: S.r1, seq: 10, salesOrderLineId: unitLine, size: null, invoiceLineId: null, description: 'Made-up made-to-measure jacket', serial: null, batchNumber: null, quantity: 1, receivedQuantity: 1, receiptId: null, grade: 'DAMAGED', cause: 'NO_FAULT', disposition: null, goodsOutcome: null, decidedAt: null, decidedById: null, replacementLineId: null, garmentSerial: null, garmentBatch: null, parentLineId: null, creditWithoutReturn: false, exchangeSize: null, feeRuleId: null, feeAmount: null, creditAmount: 0, version: 1 })],
    )
    const preview = await ok('sales', 'POST', `/sales/returns/${rma}/decisions/preview`, { lines: [{ lineId: rmaLine, disposition: 'CREDIT_ONLY' }] })
    const remake = preview.lines[0].options.find((option: Json) => option.disposition === 'REMAKE')
    expect(remake).toMatchObject({ outcomes: [{ outcome: 'SCRAP', held: null }, { outcome: 'QUARANTINE', held: null }] })
    const seeded = await one<{ id: string; lineId: string }>(`SELECT r.id, l.id AS "lineId" FROM "ReturnAuthorisation" r JOIN "ReturnLine" l ON l."returnId" = r.id WHERE r."tenantId" = $1 AND r.number = 'SEED-RMA-0002' ORDER BY l.seq LIMIT 1`, [T])
    const other = await ok('sales', 'POST', `/sales/returns/${seeded.id}/decisions/preview`, { lines: [{ lineId: seeded.lineId, disposition: 'CREDIT_ONLY' }] })
    expect(other.lines[0].options.map((option: Json) => option.disposition)).not.toContain('REMAKE')
    const restock = await ok('sales', 'POST', `/sales/returns/${rma}/decisions/preview`, { lines: [{ lineId: rmaLine, disposition: 'REMAKE', goodsOutcome: 'RESTOCK' }] })
    expect(restock.ok).toBe(false)
  })

  it('the office’s remake mark records the customer’s wish REMAKE on the RMA', async () => {
    const version = (await one<{ version: number }>(`SELECT version FROM "ReturnAuthorisation" WHERE id = $1`, [rma])).version
    await ok('sales', 'POST', `/sales/returns/${rma}/remake`, { version, lineIds: [rmaLine], fit: 'Made-up: the sleeves are 3 cm short.' })
    expect((await one(`SELECT "outcomeWanted"::text AS wish FROM "ReturnAuthorisation" WHERE id = $1`, [rma])).wish).toBe('REMAKE')
    expect((await ok('sales', 'GET', `/sales/returns/${rma}`)).return).toMatchObject({ outcomeWanted: 'REMAKE' })
  })

  it('while made-to-measure is off, the remake is offered held with GATE-MTM’s words', async () => {
    await switchMtm(false)
    const preview = await ok('sales', 'POST', `/sales/returns/${rma}/decisions/preview`, { lines: [{ lineId: rmaLine, disposition: 'REMAKE' }] })
    const remake = preview.lines[0].options.find((option: Json) => option.disposition === 'REMAKE')
    expect(remake.outcomes.map((outcome: Json) => outcome.held)).toEqual([expect.stringContaining('Made-to-measure has not started'), expect.stringContaining('Made-to-measure has not started')])
    expect(messages({ issues: preview.problems })).toEqual(expect.arrayContaining([expect.stringContaining('Made-to-measure has not started')]))
    await switchMtm(true)
  })
})
