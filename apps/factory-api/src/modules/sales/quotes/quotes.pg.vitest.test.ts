import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Actor, Grant, Permission, ScopeSet } from '@nexus/factory-domain/core/permissions'
// B-SA-004b: the office's live wall.
import { EVENT_CATALOGUE } from '@nexus/factory-domain/events/catalogue'
import type { EventEnvelope } from '@nexus/factory-domain/events/envelope'
import { liveMessageFor, liveViewFor } from '@nexus/factory-domain/events/live'
import { addDays } from '@nexus/factory-domain/sales/quotes/quotes'
import { businessDate } from '@nexus/factory-domain/core/time'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedCompliance } from '../../../../../../packages/factory-db/seed/compliance'
import { seed as seedCosting } from '../../../../../../packages/factory-db/seed/costing'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { NO_COSTING_INPUTS, useCostingInputs } from '../../costing/inputs'
import { useQuoteRules } from './rules'
import { companyOfOne } from '../../../platform/approvals/testing/alone'

/**
 * Quotes, part 1 (B-W1-21; SAL-143, SAL-172, SAL-184, SAL-203, SAL-268, GAP-001, FIN-023) on the local stack, with the
 * app's real routes: a throwaway PostgreSQL 17 database from the migrations (the runtime login, so row-level security,
 * the column grants and the …_sales_guards triggers are real), the seeds' brand customer P1 (an Italian business), the
 * jacket SEED-JKT-01 in BLK and RED, sizes 50 / 52 / 54 (2 colours × 3 sizes), its cost sheet with the costing seed's
 * rates and no overhead (per garment 50 = 281.031, 52 = 290.439, 54 = 302.199: B-W1-16's hand-computed sheet) and the
 * compliance seed's certificate. Every price is made up and worked out by hand below. Run with
 * `node scripts/factory/run-pg-tests.mjs quotes`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const NS = 'quotes-seed'
const seedId = (key: string): string => seedUuid(NS, key)
const tenant = seedId('tenant')
const companyA = seedId('company:A')
const companyB = seedId('company:B')
const siteA = seedId('site:A1')
const P1 = seedId('party:P1')
const P2 = seedId('party:P2')
const P3 = seedId('party:P3')
const P4 = seedId('party:P4')
const jacket = seedId('product:style:JKT-01')
const revision1 = seedId('product:revision:JKT-01:1')
const BLK = seedId('product:colourway:JKT-01:BLK')
const RED = seedId('product:colourway:JKT-01:RED')
const otherTenant = newId()
const EU_NO_PROOF = newId()
const BLOCKED = newId()
const NO_IDENTITY = newId()
const NICKNAME = newId()
const YEAR = businessDate(new Date()).slice(0, 4)
const TODAY = businessDate(new Date())

const grainsOf = (grains: readonly string[]): Permission[] => grains.map((grain) => `money.${grain}` as Permission)
interface Person {
  readonly tenantId: string
  readonly actorId: string
  readonly permissions: readonly Permission[]
  readonly companies: ScopeSet
}
const fromTemplate = (key: string): Person => {
  const role = templateOf(key)!
  return { tenantId: tenant, actorId: newId(), permissions: [...role.permissions, ...grainsOf(role.grains)], companies: 'all' }
}
const withoutGrain = (person: Person, grain: string): Person => ({ ...person, permissions: person.permissions.filter((name) => name !== `money.${grain}`) })
const QUOTES: Permission[] = ['quotes.view', 'quotes.manage']
const PEOPLE: Record<string, Person> = {
  // The templates as they are: finance everything, and approves. B-CP-011 (the money wall; Owner O1 of 2026-11-19, reversing
  // the Owner's answer a to design question S2): sales sees no money at all (was: prices and the margin % against the floor).
  sales: fromTemplate('sales'),
  finance: fromTemplate('finance'),
  // Finance over company A only: it keeps company A's sales settings, never the tenant-wide ones.
  financeA: { ...fromTemplate('finance'), companies: [companyA] },
  // A copy of the sales role without the margin grain (S2's answer b, as a custom role may be): prices only.
  // B-CP-011: the Sales template holds no grain now, so this custom role is the sales role WITH the price grain alone.
  salesPriceOnly: withoutGrain({ ...fromTemplate('sales'), permissions: [...fromTemplate('sales').permissions, ...grainsOf(['price', 'margin'])] }, 'margin'),
  // B-CP-011: S2's answer a, now a custom role's (the Owner gives it): the sales role with the price and margin grains and no
  // cost grain: the margin % against the floor, never a cost or the margin amount.
  salesMargin: { ...fromTemplate('sales'), permissions: [...fromTemplate('sales').permissions, ...grainsOf(['price', 'margin'])] },
  // A manager who may edit and approve, with every grain: asks, then may not approve their own request.
  // B-W2b-358: a made-to-measure line names a rider's profile, read with sales.measurements.view.
  boss: { tenantId: tenant, actorId: newId(), permissions: [...QUOTES, 'quotes.approve', 'sales.measurements.view', ...grainsOf(['price', 'cost', 'margin'])], companies: 'all' },
  // owr-s4-ov4b (BLOCKS A20): the boss who also manages the styles — "Add this size / colour to the style and go on".
  stylist: { tenantId: tenant, actorId: newId(), permissions: [...QUOTES, 'quotes.approve', 'product.styles.manage', ...grainsOf(['price', 'cost', 'margin'])], companies: 'all' },
  // Who sets the standard costs, and one who may but sees no cost.
  costs: { tenantId: tenant, actorId: newId(), permissions: [...QUOTES, 'costing.rates.manage', ...grainsOf(['price', 'cost', 'margin'])], companies: 'all' },
  costsBlind: { tenantId: tenant, actorId: newId(), permissions: [...QUOTES, 'costing.rates.manage', ...grainsOf(['price', 'margin'])], companies: 'all' },
  // An approver without the margin grain.
  blindApprover: { tenantId: tenant, actorId: newId(), permissions: ['quotes.view', 'quotes.approve', 'money.price'], companies: 'all' },
  companyB: { tenantId: tenant, actorId: newId(), permissions: [...QUOTES, 'quotes.approve', ...grainsOf(['price', 'cost', 'margin'])], companies: [companyB] },
  otherTenant: { tenantId: otherTenant, actorId: newId(), permissions: [...QUOTES, ...grainsOf(['price', 'cost', 'margin'])], companies: 'all' },
}
const SESSIONS: Record<string, SessionContext> = Object.fromEntries(
  Object.entries(PEOPLE).map(([key, person]) => {
    const grant: Grant = { permissions: [...person.permissions], companies: person.companies, sites: 'all', parties: 'all' }
    return [key, { audience: 'office', tenantId: person.tenantId, actorId: person.actorId, grants: [grant] }]
  }),
)
// A floor device and a portal session holding even the quote permissions and the price grain: quotes are the office's.
SESSIONS.floor = { audience: 'floor', tenantId: tenant, actorId: newId(), siteId: siteA, deviceId: newId(), grants: [{ permissions: [...QUOTES, 'floor.work'], companies: [companyA], sites: [siteA], parties: 'all' }] }
SESSIONS.partner = { audience: 'partner', tenantId: tenant, actorId: newId(), partyId: P1, grants: [{ permissions: [...QUOTES, 'money.price'], companies: 'all', sites: 'all', parties: [P1] }] }

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const call = (session: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
async function refused(session: string, method: Method, url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json().error
}
/** Every key of a JSON value, at any depth. */
const keysOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.flatMap(keysOf) : value !== null && typeof value === 'object' ? Object.entries(value).flatMap(([key, item]) => [key, ...keysOf(item)]) : []
const eventsOf = async (subject: string) => (await admin<{ type: string }>('SELECT type FROM "OutboxEvent" WHERE subject = $1 ORDER BY "occurredAt", id', [subject])).map((event) => event.type)

const grid = (rows: [string, number][]) => rows.map(([size, quantity]) => ({ size, quantity }))
const BLK_GRID = grid([['50', 2], ['52', 4], ['54', 2]])
const RED_GRID = grid([['50', 1], ['52', 3], ['54', 2]])
const quoteUrl = (id: string) => `/sales/quotes/${id}`
const get = async (session: string, id: string): Promise<Json> => (await ok(session, 'GET', quoteUrl(id))).quote

async function addParty(id: string, code: string, status: string, identity: { country: string; taxMode: string; vatNumber: string } | null) {
  await admin(`INSERT INTO "Party" (id, "tenantId", code, kind, "legalName", roles, status, country) VALUES ($1, $2, $3, 'ORGANISATION', $4, '{CUSTOMER}', $5::"PartyStatus", $6)`, [id, tenant, code, `Cliente Fittizio ${code}`, status, identity?.country ?? 'IT'])
  if (identity) await admin(`INSERT INTO "PartyTaxIdentity" (id, "tenantId", "partyId", country, "taxMode", "vatNumber", "validFrom") VALUES ($1, $2, $3, $4, $5::"PartyTaxMode", $6, '2026-01-01')`, [newId(), tenant, id, identity.country, identity.taxMode, identity.vatNumber])
}

beforeAll(async () => {
  db = await migratedDatabase('quotes')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 16 } })
  await seedCore({ db: database, namespace: NS })
  await seedCompliance({ db: database, namespace: NS }) // the product and parties seeds come with it
  await seedCosting({ db: database, namespace: NS })
  await admin('INSERT INTO "Tenant" (id, slug, name) VALUES ($1, $2, $2)', [otherTenant, 'quotes-other'])
  for (const company of [companyA, companyB]) {
    await admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, 'QUOTE', 'MAIN', $4, 'YEARLY', 'Q-{YYYY}-{N:4}', false)`, [newId(), tenant, company, YEAR])
  }
  // A fresh VIES proof for the German customer P3 (the seed's is dated; a proof counts for 30 days).
  await admin(
    `INSERT INTO "ViesCheck" (id, "tenantId", "partyId", "taxIdentityId", "companyId", "countryCode", "vatNumber", "requestedAt", result, "consultationNumber", "requestId") VALUES ($1, $2, $3, $4, $5, 'DE', '000000003', now() - interval '1 minute', 'VALID', 'TESTVIES0000002', 'test-vies')`,
    [newId(), tenant, P3, seedId('party-tax:P3'), companyA],
  )
  await addParty(EU_NO_PROOF, 'T-DE', 'ACTIVE', { country: 'DE', taxMode: 'EU_B2B', vatNumber: 'DE000000003' })
  await addParty(BLOCKED, 'T-BLK', 'BLOCKED', { country: 'IT', taxMode: 'IT_B2B', vatNumber: 'IT00000001016' })
  await addParty(NO_IDENTITY, 'T-NOID', 'ACTIVE', null)
  await addParty(NICKNAME, 'T-NICK', 'ACTIVE', null)
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    {
      database,
      routesRoot: fileURLToPath(new URL('../../..', import.meta.url)),
      authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null),
    },
  )
}, 120_000)

afterAll(async () => {
  useCostingInputs(undefined)
  useQuoteRules(undefined)
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

let quote: Json
const addLine = async (session: string, body: Json, status = 201) => {
  const answer = await ok(session, 'POST', `${quoteUrl(quote.id)}/lines`, { version: quote.version, ...body }, status)
  quote = answer.quote
  return quote
}
const editLine = async (session: string, lineId: string, body: Json) => {
  quote = (await ok(session, 'PATCH', `${quoteUrl(quote.id)}/lines/${lineId}`, { version: quote.version, ...body })).quote
  return quote
}
const act = async (session: string, path: string, body: Json = {}, status = 200) => {
  const answer = await ok(session, 'POST', `${quoteUrl(quote.id)}${path}`, { version: quote.version, ...body }, status)
  quote = answer.quote
  return answer
}

describe('a quote for the brand customer: 2 colours × 3 sizes (SAL-143, SAL-203, SAL-268; golden flow 05-quote)', () => {
  it("is made with its number, the customer's defaults and the company's rules", async () => {
    quote = (await ok('sales', 'POST', '/sales/quotes', { companyId: companyA, partyId: P1, customerRef: 'RFQ-0042' }, 201)).quote
    expect(quote).toMatchObject({
      number: `Q-${YEAR}-0001`,
      companyId: companyA,
      partyId: P1,
      party: { code: 'SEED-C1', status: 'ACTIVE' },
      contactId: seedId('party-contact:P1:buyer'),
      contact: { email: 'buyer.p1@example.com' },
      customerRef: 'RFQ-0042',
      status: 'DRAFT',
      currentRevision: 1,
      createdById: PEOPLE.sales!.actorId,
      lines: [],
      canAskApproval: false,
    })
    expect(quote.current).toMatchObject({
      revision: 1,
      status: 'DRAFT',
      currency: 'EUR',
      language: 'it',
      taxMode: 'IT_B2B',
      priceBasis: 'NET',
      taxIdentityId: seedId('party-tax:P1'),
      billToAddressId: seedId('party-address:P1:office'),
      shipToAddressId: seedId('party-address:P1:workshop'),
      validUntil: addDays(TODAY, 30),
      depositPct: '30',
      depositKind: 'ACCONTO',
    })
    // B-CP-011: Sales' answer holds no money (no totals, no floor); a price role (Finance) reads them.
    for (const field of ['netAmount', 'grossAmount', 'marginFloorPct']) expect(quote.current, field).not.toHaveProperty(field)
    expect((await get('finance', quote.id)).current).toMatchObject({ netAmount: 0, grossAmount: 0 })
    // The floor the version is checked against: margin grain (the margin role sees it; the price-only copy and Sales do not).
    expect((await get('salesMargin', quote.id)).current.marginFloorPct).toBe('20')
    expect((await get('salesPriceOnly', quote.id)).current.marginFloorPct).toBeUndefined()
    expect((await get('finance', quote.id)).current.marginFloorPct).toBe('20')
    expect(quote.issues.map((issue: Json) => [issue.code, issue.severity])).toEqual([['NO_LINES', 'BLOCKS']])
    const [allocation] = await admin('SELECT formatted, "recordType" FROM "NumberAllocation" WHERE "recordId" = $1', [quote.id])
    expect(allocation).toEqual({ formatted: quote.number, recordType: 'Quote' })
  })

  it('prices the size grids: net, VAT 22 %, gross, deposit; costs each line from the cost sheet; margin against the floor', async () => {
    await addLine('boss', { styleId: jacket, colourwayId: BLK, sizes: BLK_GRID, unitPrice: '450.00' })
    await addLine('boss', { styleId: jacket, colourwayId: RED, sizes: RED_GRID, unitPrice: '440' })
    // BLK 8 × 450 = 3600.00; RED 6 × 440 = 2640.00; net 6240.00, VAT 1372.80, gross 7612.80, deposit 30 % 2283.84.
    expect(quote.current).toMatchObject({ netAmount: 624000, vatAmount: 137280, grossAmount: 761280, depositAmount: 228384, vat: [{ rate: '22.00', nature: null, taxable: 624000, vat: 137280, rounding: 0 }] })
    // Cost: BLK 2 × 281.031 + 4 × 290.439 + 2 × 302.199 = 2328.216 → 2328.22; RED 281.031 + 3 × 290.439 + 2 × 302.199 =
    // 1756.746 → 1756.75. Margin 6240.00 − 4084.97 = 2155.03 = 34.5357 % (floor 20 %): no approval needed.
    expect(quote.current).toMatchObject({ costAmount: 408497, costComplete: true, marginAmount: 215503, marginPct: '34.5357', marginFloorPct: '20', marginFloorBreached: false })
    expect(quote.lines.map((line: Json) => [line.seq, line.colourway.code, line.quantity, line.unitPrice, line.netAmount, line.vatRatePct, line.vatAmount, line.unitCost, line.costAmount, line.marginAmount, line.marginPct, line.belowFloor])).toEqual([
      [10, 'BLK', 8, '450', 360000, '22.00', 79200, '291.027', 232822, 127178, '35.3272', false],
      [20, 'RED', 6, '440', 264000, '22.00', 58080, '292.791', 175675, 88325, '33.4564', false],
    ])
    const [blk] = quote.lines
    expect(blk).toMatchObject({ styleId: jacket, styleRevisionId: revision1, styleRevision: { revision: 1, status: 'DRAFT' }, description: 'SEED-JKT-01 Giacca in pelle seed - Black', costMissing: [] })
    expect(blk.sizes.map((row: Json) => [row.size, row.quantity, row.unitPrice, row.certificate.outcome])).toEqual([
      ['50', 2, null, 'covered'],
      ['52', 4, null, 'covered'],
      ['54', 2, null, 'covered'],
    ])
    // The snapshot is the cost sheet's cells as priced (B-W1-16 cellView, with each size's pieces).
    expect(blk.costSnapshot).toMatchObject({ revisionId: revision1, revisionStatus: 'DRAFT', currency: 'EUR', complete: true, missing: [] })
    expect(blk.costSnapshot.cells.map((cell: Json) => [cell.size, cell.quantity, cell.total])).toEqual([
      ['50', 2, '281.031'],
      ['52', 4, '290.439'],
      ['54', 2, '302.199'],
    ])
    expect(quote.approval).toMatchObject({ needed: false, marginFloorPct: '20', discountLimitPct: '15', requests: [] })
    // A draft revision: an estimate, said; nothing stops the send.
    expect(quote.issues.map((issue: Json) => [issue.code, issue.severity])).toEqual([
      ['COST_ESTIMATE', 'INFO'],
      ['COST_ESTIMATE', 'INFO'],
    ])
    expect(quote.sendBlockers).toEqual([])
    const [row] = await admin('SELECT "netAmount", "costAmount", "marginFloorBreached", "marginFloorPct"::text AS floor FROM "QuoteVersion" WHERE "quoteId" = $1', [quote.id])
    expect(row).toEqual({ netAmount: 624000, costAmount: 408497, marginFloorBreached: false, floor: '20.0000' })
  })

  it('sales sees no money; the margin grain without the cost grain sees the margin % against the floor, never a cost or the margin amount; without the margin grain no margin (S2)', async () => {
    // B-CP-011 (Owner O1): the sales template holds no grain: no price, no margin, no cost; what blocks still reads in words.
    const bySales = await get('sales', quote.id)
    const salesKeys = new Set(keysOf(bySales))
    for (const key of ['unitCost', 'costAmount', 'costSnapshot', 'marginAmount', 'knownTotal', 'unitPrice', 'netAmount', 'grossAmount', 'vatAmount', 'depositAmount', 'marginPct', 'marginFloorPct', 'marginFloorBreached', 'belowFloor', 'details']) expect(salesKeys.has(key), key).toBe(false)
    expect(bySales.current).toMatchObject({ costComplete: true })
    expect(bySales.lines.map((line: Json) => [line.seq, line.quantity])).toEqual([[10, 8], [20, 6]])
    // Answer a (B-CP-011: a custom role now, was the sales template: the margin grain without the cost grain): percentages
    // against the floor, never an amount that gives the cost away (net − margin).
    const seen = await get('salesMargin', quote.id)
    const keys = new Set(keysOf(seen))
    for (const key of ['unitCost', 'costAmount', 'costSnapshot', 'marginAmount', 'knownTotal']) expect(keys.has(key), key).toBe(false)
    expect(seen.current).toMatchObject({ netAmount: 624000, grossAmount: 761280, costComplete: true, marginPct: '34.5357', marginFloorPct: '20', marginFloorBreached: false })
    expect(seen.lines[0]).toMatchObject({ unitPrice: '450', netAmount: 360000, costComplete: true, marginPct: '35.3272', belowFloor: false })
    // Answer b (a copy of the role without the margin grain): no margin at all; the price rules still say why, in words.
    const blind = await get('salesPriceOnly', quote.id)
    const blindKeys = new Set(keysOf(blind))
    for (const key of ['unitCost', 'costAmount', 'costSnapshot', 'marginAmount', 'knownTotal', 'marginPct', 'marginFloorPct', 'marginFloorBreached', 'belowFloor', 'details']) expect(blindKeys.has(key), key).toBe(false)
    expect(blind.current).toMatchObject({ netAmount: 624000, grossAmount: 761280, costComplete: true })
    // B-CP-012 (the money wall, views.ts forCaller): the margin floor rule is itself a margin flag — read only with the margin
    // grain; the discount limit is the price grain's, so this role still reads it.
    expect(blind.approval.rules.map((rule: Json) => [rule.reason, rule.broken, rule.message])).toEqual([
      ['DISCOUNT_LIMIT', false, 'No discount is over the 15 % limit.'],
    ])
    // The list: the same walls.
    const listed = (await ok('salesPriceOnly', 'GET', '/sales/quotes')).quotes
    expect(listed).toEqual([expect.objectContaining({ id: quote.id, number: quote.number, partyName: 'Seed Customer One S.r.l.', lineCount: 2, units: 14, netAmount: 624000, approval: null })])
    expect(Object.keys(listed[0])).not.toContain('marginPct')
    const [row] = (await ok('salesMargin', 'GET', '/sales/quotes')).quotes
    expect(row).toMatchObject({ marginPct: '34.5357', marginFloorBreached: false })
    for (const key of ['costAmount', 'marginAmount']) expect(Object.keys(row), key).not.toContain(key)
    // B-CP-011: Sales' row of the list holds no money.
    const [salesRow] = (await ok('sales', 'GET', '/sales/quotes')).quotes
    expect(salesRow).toMatchObject({ id: quote.id, number: quote.number, lineCount: 2, units: 14 })
    for (const key of ['netAmount', 'marginPct', 'marginFloorBreached', 'costAmount', 'marginAmount']) expect(Object.keys(salesRow), key).not.toContain(key)
  })

  it('asking for an approval when no rule breaks is refused: the quote can be sent as it is', async () => {
    const error = await refused('boss', 'POST', `${quoteUrl(quote.id)}/approval`, { version: quote.version }, 409)
    expect(error.message).toBe('No rule needs an approval: the quote can be sent as it is.')
  })

  it('under the floor → the rule breaks, the approval request freezes the lines (PENDING_APPROVAL)', async () => {
    await editLine('boss', quote.lines[0].id, { unitPrice: '340' })
    await editLine('boss', quote.lines[1].id, { unitPrice: '340' })
    // Net 14 × 340 = 4760.00; margin 4760.00 − 4084.97 = 675.03 = 14.1813 % < 20 %.
    expect(quote.current).toMatchObject({ netAmount: 476000, marginAmount: 67503, marginPct: '14.1813', marginFloorBreached: true })
    expect(quote.lines.map((line: Json) => [line.marginPct, line.belowFloor])).toEqual([
      ['14.4037', true],
      ['13.8848', true],
    ])
    expect(quote.approval.rules[0]).toEqual({ reason: 'MARGIN_FLOOR', known: true, broken: true, lines: [10, 20], message: "The quote's margin is under the floor: an approver decides." })
    expect(quote).toMatchObject({ canAskApproval: true, approval: { needed: true } })
    expect(quote.sendBlockers.map((issue: Json) => issue.message)).toEqual(['A rule is broken: ask for an approval first.'])

    await act('boss', '/approval', { note: 'Launch order for a new brand.' })
    expect(quote).toMatchObject({ status: 'PENDING_APPROVAL', current: { status: 'PENDING_APPROVAL' }, canAskApproval: false })
    const [request] = quote.approval.requests
    expect(request).toMatchObject({ status: 'PENDING', reasons: ['MARGIN_FLOOR'], requestNote: 'Launch order for a new brand.', createdById: PEOPLE.boss!.actorId, decidedById: null })
    expect(request.details.rules).toEqual([{ reason: 'MARGIN_FLOOR', marginPct: '14.1813', marginFloorPct: '20', lines: [{ seq: 10, marginPct: '14.4037' }, { seq: 20, marginPct: '13.8848' }] }])
    expect(request.details.asked).toMatchObject({ netAmount: 476000, grossAmount: 580720, marginPct: '14.1813', lines: [{ seq: 10, quantity: 8, unitPrice: '340' }, { seq: 20, quantity: 6, unitPrice: '340' }] })
    expect(request.details.fingerprint).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(request.details)).not.toMatch(/costAmount|unitCost|marginAmount/)
    // The lines are frozen: the API says to reopen first, and the database refuses the change for every login.
    const error = await refused('boss', 'PATCH', `${quoteUrl(quote.id)}/lines/${quote.lines[0].id}`, { version: quote.version, unitPrice: '500' }, 409)
    expect(error.message).toContain('Reopen it first')
    await expect(admin('UPDATE "QuoteLine" SET "unitPrice" = 500 WHERE id = $1', [quote.lines[0].id])).rejects.toThrow(/its lines change only while it is DRAFT/)
    // Waiting for approval: the list's tile.
    expect((await ok('sales', 'GET', '/sales/quotes?status=PENDING_APPROVAL')).quotes.map((row: Json) => [row.id, row.approval])).toEqual([[quote.id, 'PENDING']])
  })

  it('the person who asked never approves; an approver without the margin grain cannot decide a margin request; sales has no approve right', async () => {
    const own = await refused('boss', 'POST', `${quoteUrl(quote.id)}/approval/approve`, { version: quote.version }, 403)
    expect(own.message).toBe('You asked for this approval: another approver decides.')
    const blind = await refused('blindApprover', 'POST', `${quoteUrl(quote.id)}/approval/approve`, { version: quote.version }, 403)
    expect(blind.message).toBe('This request is about the margin floor: deciding it needs a role that sees margins.')
    await refused('sales', 'POST', `${quoteUrl(quote.id)}/approval/approve`, { version: quote.version }, 403)
    expect((await get('finance', quote.id)).status).toBe('PENDING_APPROVAL')
  })

  it('another person approves it: the exact change is answered and recorded (→ APPROVED)', async () => {
    const answer = await act('finance', '/approval/approve', { note: 'Strategic customer.' })
    expect(answer.decision).toEqual({ approvalId: quote.approval.requests[0].id, approval: { from: 'PENDING', to: 'APPROVED' }, status: { from: 'PENDING_APPROVAL', to: 'APPROVED' } })
    expect(quote).toMatchObject({ status: 'APPROVED', current: { status: 'APPROVED' }, sendBlockers: [] })
    expect(quote.approval.requests[0]).toMatchObject({ status: 'APPROVED', decidedById: PEOPLE.finance!.actorId, decisionNote: 'Strategic customer.' })
    const audit = await admin<{ action: string; actorId: string }>(`SELECT action, "actorId"::text AS "actorId" FROM "AuditLog" WHERE "recordId" = $1 AND action IN ('quotes.askApproval', 'quotes.approve') ORDER BY at`, [quote.id])
    expect(audit).toEqual([
      { action: 'quotes.askApproval', actorId: PEOPLE.boss!.actorId },
      { action: 'quotes.approve', actorId: PEOPLE.finance!.actorId },
    ])
    expect(await eventsOf(quote.id)).toEqual(expect.arrayContaining(['quote.created', 'quote.lines_changed', 'quote.approval_requested', 'quote.approval_decided']))
  })

  it('reopened for a change; asked again and rejected with a reason (→ DRAFT)', async () => {
    await act('boss', '/reopen', { reason: 'The customer asked for two more jackets.' })
    expect(quote).toMatchObject({ status: 'DRAFT', current: { status: 'DRAFT' } })
    await act('boss', '/approval')
    expect((await refused('finance', 'POST', `${quoteUrl(quote.id)}/approval/reject`, { version: quote.version }, 400)).code).toBe('validation_failed')
    const answer = await act('finance', '/approval/reject', { reason: 'Too far under the floor.' })
    expect(answer.decision.status).toEqual({ from: 'PENDING_APPROVAL', to: 'DRAFT' })
    expect(quote.approval.requests.map((request: Json) => [request.status, request.decisionNote])).toEqual([
      ['REJECTED', 'Too far under the floor.'],
      ['APPROVED', 'Strategic customer.'],
    ])
  })

  it('a discount off the list price over the limit asks for an approval too', async () => {
    // BLK: list 500, discount 20 % → 400 a piece (its margin 3200.00 − 2328.22 = 27.24 %); RED back to 440.
    await editLine('boss', quote.lines[0].id, { listUnitPrice: '500', discountPct: '20' })
    await editLine('boss', quote.lines[1].id, { unitPrice: '440' })
    expect(quote.lines.map((line: Json) => [line.listUnitPrice, line.unitPrice, line.discountPct])).toEqual([
      ['500', '400', '20'],
      [null, '440', null],
    ])
    expect(quote.approval.rules.map((rule: Json) => [rule.reason, rule.broken])).toEqual([
      ['MARGIN_FLOOR', false],
      ['DISCOUNT_LIMIT', true],
    ])
    expect(quote.approval.rules[1].message).toBe('Line 10 has a discount off the list price over the 15 % limit: an approver decides.')
    // The limit comes from the company's rules (the seam): a 25 % limit lets it through.
    useQuoteRules({ rulesFor: async () => ({ marginFloorPct: '20', discountLimitPct: '25', defaultValidityDays: 30, defaultDepositPct: '30', source: 'COMPANY' }) })
    try {
      expect((await get('boss', quote.id)).approval.needed).toBe(false)
    } finally {
      useQuoteRules(undefined)
    }
  })

  it('an incomplete cost is listed in words, never counted as 0 — owr-s4-ec (BLOCKS E27): a WARNING; the margin is not known, an approver decides', async () => {
    useCostingInputs(NO_COSTING_INPUTS)
    try {
      await act('boss', '/recompute')
    } finally {
      useCostingInputs(undefined)
    }
    expect(quote.current).toMatchObject({ costAmount: null, costComplete: false, marginAmount: null, marginPct: null, marginFloorBreached: false })
    expect(quote.lines[0]).toMatchObject({ unitCost: null, costAmount: null, costComplete: false, marginPct: null })
    expect(quote.lines[0].costMissing.map((entry: Json) => entry.code)).toEqual(['LABOUR_RATE', 'LABOUR_RATE', 'LABOUR_RATE', 'LABOUR_RATE'])
    expect(quote.approval.rules[0]).toMatchObject({ reason: 'MARGIN_FLOOR', known: false, broken: true, message: 'The margin is not known until every line has its cost: an approver decides.' })
    expect(quote.approval.needed).toBe(true)
    expect(quote.issues.filter((issue: Json) => issue.severity === 'BLOCKS')).toEqual([])
    const warned = quote.issues.filter((issue: Json) => issue.code === 'COST_INCOMPLETE')
    expect(warned.map((issue: Json) => [issue.severity, issue.path])).toEqual([
      ['WARNING', 'lines/0/cost'],
      ['WARNING', 'lines/1/cost'],
    ])
    expect(warned[0].message).toMatch(/^Line 10 \(SEED-JKT-01 Black\): the cost is incomplete — .+ The margin is not known: an approver decides\.$/)
    // Costed again with the rates back: complete.
    await act('boss', '/recompute')
    expect(quote.current).toMatchObject({ costAmount: 408497, costComplete: true })
  })

  it("owr-s4-ec (BLOCKS E27): the product's standard standing in is the line's cost — no COST_INCOMPLETE, an estimate said", async () => {
    const [style] = await admin<{ productType: string; profileId: string | null }>('SELECT "productType"::text AS "productType", "productTypeProfileId"::text AS "profileId" FROM "Style" WHERE id = $1', [jacket])
    const profile = newId()
    await admin(`INSERT INTO "ProductTypeProfile" (id, "tenantId", code, name, "productType", "roughStandardCost") VALUES ($1, $2, 'EC-ROUGH', 'Made-up jackets', $3::"ProductType", 30000)`, [profile, tenant, style!.productType])
    await admin('UPDATE "Style" SET "productTypeProfileId" = $1 WHERE id = $2', [profile, jacket])
    try {
      useCostingInputs(NO_COSTING_INPUTS)
      try {
        await act('boss', '/recompute')
      } finally {
        useCostingInputs(undefined)
      }
      expect(quote.lines.map((line: Json) => line.costComplete)).toEqual([true, true])
      expect(quote.issues.filter((issue: Json) => ['COST_INCOMPLETE', 'NO_COST_REVISION'].includes(issue.code))).toEqual([])
      expect(quote.issues.filter((issue: Json) => issue.code === 'COST_ESTIMATE').map((issue: Json) => [issue.severity, issue.message])).toEqual([
        ['INFO', "Line 10 (SEED-JKT-01 Black) is costed from the product's standard cost: an estimate until its cost sheet is complete."],
        ['INFO', "Line 20 (SEED-JKT-01 Red) is costed from the product's standard cost: an estimate until its cost sheet is complete."],
      ])
      expect(quote.approval.rules[0]).toMatchObject({ reason: 'MARGIN_FLOOR', known: true })
      // Who sets the costs knows this product better than the rough figure of its kind: written over it, and taken away it counts again.
      useCostingInputs(NO_COSTING_INPUTS)
      try {
        const seen = () => quote.lines.map((line: Json) => [line.costRough, line.costByHand, line.costComplete])
        const rough = (await get('boss', quote.id)).current.costAmount
        expect(seen()).toEqual([[true, false, true], [true, false, true]])
        const write = async (unitCost: string | null) => (quote = (await ok('costs', 'PUT', `${quoteUrl(quote.id)}/costs/${jacket}`, { version: quote.version, unitCost })).quote)
        await write('200')
        expect(seen()).toEqual([[false, true, true], [false, true, true]])
        expect(quote.lines.map((line: Json) => line.unitCost)).toEqual(['200', '200'])
        await write(null)
        expect(seen()).toEqual([[true, false, true], [true, false, true]])
        expect((await get('boss', quote.id)).current.costAmount).toBe(rough)
      } finally {
        useCostingInputs(undefined)
      }
    } finally {
      await admin('UPDATE "Style" SET "productTypeProfileId" = $1 WHERE id = $2', [style!.profileId, jacket])
      await act('boss', '/recompute')
    }
    expect(quote.current).toMatchObject({ costAmount: 408497, costComplete: true })
  })

  it('owr-s4-ec (BLOCKS E28): a line priced 0 — a free piece or a replacement — is a WARNING and goes through the approval WITH a reason', async () => {
    const red = quote.lines[1]
    const price = red.unitPrice
    await editLine('boss', red.id, { unitPrice: '0' })
    expect(quote.issues.filter((issue: Json) => issue.code === 'NOT_PRICED').map((issue: Json) => [issue.severity, issue.message])).toEqual([
      ['WARNING', 'Line 20 (SEED-JKT-01 Red) is priced 0: a free piece or a replacement goes through the approval, with a reason.'],
    ])
    expect(quote.issues.filter((issue: Json) => issue.severity === 'BLOCKS')).toEqual([])
    expect(quote.approval.rules.find((rule: Json) => rule.reason === 'SPECIAL_ITEM')).toEqual({ reason: 'SPECIAL_ITEM', known: true, broken: true, lines: [20], message: 'Line 20 is priced 0 (a free piece or a replacement): an approver decides.' })
    expect(quote.sendBlockers.map((issue: Json) => issue.code)).toContain('APPROVAL_NEEDED')
    // The money wall: without the price grain the rule is not read (it names a price).
    expect((await get('sales', quote.id)).approval.rules.map((rule: Json) => rule.reason)).not.toContain('SPECIAL_ITEM')
    // Without a reason: refused in words; with one: asked, SPECIAL_ITEM among the reasons, its note kept.
    const bare = await call('boss', 'POST', `${quoteUrl(quote.id)}/approval`, { version: quote.version, note: '  ' })
    expect(bare.statusCode, bare.body).toBe(400)
    expect((bare.json().error.issues as Json[]).map(({ path, message }) => ({ path, message }))).toEqual([{ path: 'body/note', message: 'Say why line 20 is priced 0 (a free piece or a replacement): the approver reads it.' }])
    await act('boss', '/approval', { note: 'A replacement jacket for a damaged one (made up).' })
    expect(quote).toMatchObject({ status: 'PENDING_APPROVAL' })
    expect(quote.approval.requests[0]).toMatchObject({ status: 'PENDING', requestNote: 'A replacement jacket for a damaged one (made up).' })
    expect(quote.approval.requests[0].reasons).toContain('SPECIAL_ITEM')
    expect(quote.approval.requests[0].details.rules).toContainEqual({ reason: 'SPECIAL_ITEM', lines: [{ seq: 20 }] })
    // Back as it was: reopened, the price again.
    await act('boss', '/reopen', { reason: 'Back to the priced jacket (made up).' })
    await editLine('boss', red.id, { unitPrice: price })
    expect(quote.approval.rules.map((rule: Json) => rule.reason)).not.toContain('SPECIAL_ITEM')
  })

  it('a size whose certificate does not reach the promise date is a warning per size; the grid follows its edits', async () => {
    // The seed certificate is valid until 2031-01-14: a later promise date is not covered.
    quote = (await ok('boss', 'PATCH', quoteUrl(quote.id), { version: quote.version, promiseDate: '2031-06-01' })).quote
    const warnings = quote.issues.filter((issue: Json) => issue.code === 'CERTIFICATE')
    expect(warnings.map((issue: Json) => [issue.severity, issue.size])).toEqual([
      ['WARNING', '50'],
      ['WARNING', '52'],
      ['WARNING', '54'],
      ['WARNING', '50'],
      ['WARNING', '52'],
      ['WARNING', '54'],
    ])
    expect(quote.lines[0].sizes[2].certificate.outcome).toBe('refused')
    quote = (await ok('boss', 'PATCH', quoteUrl(quote.id), { version: quote.version, promiseDate: null })).quote
    // A grid edit: 54 dropped (0), a 56 is not in the range, a size price. Pin moved (owr-s4-ov4b, BLOCKS A20): a 56 of the style's scale
    // may be added with a reason — the kit's 409 asks why ("Add this size to the style and go on").
    const error = await refused('boss', 'PATCH', `${quoteUrl(quote.id)}/lines/${quote.lines[1].id}`, { version: quote.version, sizes: grid([['56', 1]]) }, 409)
    expect(error.issues).toEqual([
      { path: 'override/SIZE_NOT_IN_RANGE', message: 'Size 56 is not in the range of SEED-JKT-01: going on adds it to the range.', words: { en: 'Size 56 is not among the sizes of SEED-JKT-01: going on adds it.', it: 'La taglia 56 non è tra le taglie di SEED-JKT-01: andando avanti si aggiunge.' } },
      { path: 'override/SIZE_NOT_OFFERED', message: 'Size 56 is not offered in colourway RED (no active SKU): going on makes the SKU.', words: { en: expect.any(String), it: 'La taglia 56 non è ancora nel colore RED: andando avanti diventa possibile.' } },
    ])
    await editLine('boss', quote.lines[1].id, { sizes: [{ size: '50', quantity: 1 }, { size: '52', quantity: 3, unitPrice: '450' }, { size: '54', quantity: 0 }] })
    // RED: 1 × 440 + 3 × 450 = 1790.00; cost 281.031 + 3 × 290.439 = 1152.348 → 1152.35.
    expect(quote.lines[1]).toMatchObject({ quantity: 4, netAmount: 179000, costAmount: 115235 })
    expect(quote.lines[1].sizes.map((row: Json) => [row.size, row.quantity, row.unitPrice])).toEqual([
      ['50', 1, null],
      ['52', 3, '450'],
    ])
  })

  it('a stale version is a 409 that names the current one (COL-078)', async () => {
    const error = await refused('boss', 'PATCH', quoteUrl(quote.id), { version: quote.version - 1, customerRef: 'RFQ-0043' }, 409)
    expect(error.message).toContain(`it is now at version ${quote.version}`)
  })

  it('removing a line and cancelling the quote', async () => {
    quote = (await ok('boss', 'DELETE', `${quoteUrl(quote.id)}/lines/${quote.lines[1].id}?version=${quote.version}`)).quote
    expect(quote.lines.map((line: Json) => line.seq)).toEqual([10])
    expect(quote.current).toMatchObject({ netAmount: 320000, costAmount: 232822 })
    await act('boss', '/cancel', { reason: 'Customer chose another supplier.' })
    expect(quote).toMatchObject({ status: 'CANCELLED', current: { status: 'CANCELLED' } })
    const error = await refused('boss', 'POST', `${quoteUrl(quote.id)}/lines`, { version: quote.version, styleId: jacket, colourwayId: BLK, sizes: BLK_GRID, unitPrice: '450' }, 409)
    expect(error.message).toContain('cancelled')
  })
})

describe('the words of a line follow its colour, when nobody typed them', () => {
  it('a line in another colour names it; words that a person typed stay', async () => {
    quote = (await ok('boss', 'POST', '/sales/quotes', { companyId: companyA, partyId: P1 }, 201)).quote
    await addLine('boss', { styleId: jacket, colourwayId: BLK, sizes: grid([['50', 1]]), unitPrice: '450' })
    const [made] = quote.lines
    const names = Object.fromEntries((await admin<{ id: string; name: string }>('SELECT id, name FROM "Colourway" WHERE id = ANY($1::uuid[])', [[BLK, RED]])).map((row) => [row.id, row.name]))
    expect(made.description).toContain(` - ${names[BLK]}`)
    await editLine('boss', made.id, { colourwayId: RED })
    expect(quote.lines[0].description).toBe(made.description.replace(` - ${names[BLK]}`, ` - ${names[RED]}`))
    await editLine('boss', made.id, { description: 'The jackets of Anna' })
    await editLine('boss', made.id, { colourwayId: BLK })
    expect(quote.lines[0].description).toBe('The jackets of Anna')
  })
})

describe('VAT by the customer (GAP-001; DL 331/1993 art. 41)', () => {
  it('an EU business with a VIES proof is zero-rated (N3.2)', async () => {
    quote = (await ok('boss', 'POST', '/sales/quotes', { companyId: companyA, partyId: P3 }, 201)).quote
    await addLine('boss', { styleId: jacket, colourwayId: BLK, sizes: BLK_GRID, unitPrice: '450' })
    expect(quote.current).toMatchObject({ taxMode: 'EU_B2B', netAmount: 360000, vatAmount: 0, grossAmount: 360000, vat: [{ rate: null, nature: 'N3.2', taxable: 360000, vat: 0 }] })
    expect(quote.lines[0]).toMatchObject({ vatRatePct: '0.00', vatNature: 'N3.2', vatAmount: 0 })
    expect(quote.issues.map((issue: Json) => issue.code)).not.toContain('VIES_NOT_PROVEN')
  })

  it('an EU business without a proof is charged Italian VAT at 22 %, and the quote says so', async () => {
    quote = (await ok('boss', 'POST', '/sales/quotes', { companyId: companyA, partyId: EU_NO_PROOF }, 201)).quote
    await addLine('boss', { styleId: jacket, colourwayId: BLK, sizes: BLK_GRID, unitPrice: '450' })
    expect(quote.current).toMatchObject({ taxMode: 'IT_B2B', netAmount: 360000, vatAmount: 79200, grossAmount: 439200 })
    const [vies] = quote.issues.filter((issue: Json) => issue.code === 'VIES_NOT_PROVEN')
    expect(vies).toMatchObject({ severity: 'WARNING', message: expect.stringMatching(/^VAT is charged at 22 % until VIES confirms the VAT number\./) })
  })
})

describe('a consumer (Codice del Consumo art. 49)', () => {
  it('is quoted VAT included (GROSS); the send needs the promise date', async () => {
    quote = (await ok('boss', 'POST', '/sales/quotes', { companyId: companyA, partyId: P4 }, 201)).quote
    await addLine('boss', { styleId: jacket, colourwayId: BLK, sizes: grid([['52', 1]]), unitPrice: '549' })
    // 549.00 VAT included = 450.00 + 99.00; deposit 30 % = 164.70. Cost 290.439 → 290.44; margin 159.56 = 35.4578 %.
    expect(quote.current).toMatchObject({ taxMode: 'IT_B2C', priceBasis: 'GROSS', netAmount: 45000, vatAmount: 9900, grossAmount: 54900, depositAmount: 16470, costAmount: 29044, marginAmount: 15956, marginPct: '35.4578' })
    expect(quote.lines[0]).toMatchObject({ unitPrice: '549', netAmount: 45000, vatAmount: 9900 })
    expect(quote.sendBlockers.map((issue: Json) => issue.code)).toContain('NO_PROMISE_DATE')
  })
})

describe('refusals', () => {
  it('a blocked customer, a supplier', async () => {
    expect((await refused('boss', 'POST', '/sales/quotes', { companyId: companyA, partyId: BLOCKED }, 409)).message).toBe('Cliente Fittizio T-BLK is blocked: no quote goes to it until it is active again.')
    expect((await refused('boss', 'POST', '/sales/quotes', { companyId: companyA, partyId: P2 }, 400)).issues).toMatchObject([{ path: 'body/partyId', message: 'Give the party the customer (or brand) role first.' }])
    expect(await admin('SELECT id FROM "Quote" WHERE "partyId" = ANY($1::uuid[])', [[BLOCKED, P2]])).toEqual([])
  })

  it('a customer blocked after the quote was made gets no new line', async () => {
    quote = (await ok('boss', 'POST', '/sales/quotes', { companyId: companyA, partyId: P1 }, 201)).quote
    await admin(`UPDATE "Party" SET status = 'BLOCKED' WHERE id = $1`, [P1])
    try {
      const error = await refused('boss', 'POST', `${quoteUrl(quote.id)}/lines`, { version: quote.version, styleId: jacket, colourwayId: BLK, sizes: BLK_GRID, unitPrice: '450' }, 409)
      expect(error.message).toContain('is blocked')
      expect((await get('boss', quote.id)).issues.map((issue: Json) => issue.code)).toContain('PARTY_NOT_QUOTABLE')
    } finally {
      await admin(`UPDATE "Party" SET status = 'ACTIVE' WHERE id = $1`, [P1])
    }
  })

  // B-W2b-358 (MM1:01): W1's "comes later" is lifted; while the template's made-to-measure rules are off (GATE-MTM, Owner 11-10) a unit is refused.
  it('a made-to-measure line: 409 while made-to-measure has not started for its template', async () => {
    const error = await refused('boss', 'POST', `${quoteUrl(quote.id)}/lines`, { version: quote.version, kind: 'MADE_TO_MEASURE', measurementProfileId: seedId('measurement:P1:rider:JACKET:1'), styleId: jacket, colourwayId: BLK, sizes: grid([['52', 1]]) }, 409)
    expect(error.message).toBe('Made-to-measure has not started for measurement template JACKET: its rules stay off until the Owner starts them (GATE-MTM).')
    expect(await admin('SELECT id FROM "QuoteLine" WHERE "versionId" = $1', [quote.current.id])).toEqual([])
  })

  it('a size not offered in the colourway, a discount with a unit price', async () => {
    await admin(`UPDATE "Variant" SET status = 'ARCHIVED' WHERE id = $1`, [seedId('product:variant:JKT-01:RED:54')])
    try {
      // Pin moved (owr-s4-ov4b, BLOCKS A20): the stop that may be passed is asked first (the kit's 409); the line's other problem
      // answers after it, as before (nothing is written: the command is undone).
      const error = await refused('boss', 'POST', `${quoteUrl(quote.id)}/lines`, { version: quote.version, styleId: jacket, colourwayId: RED, sizes: RED_GRID, unitPrice: '450', listUnitPrice: '500', discountPct: '5' }, 409)
      expect(error.issues).toEqual([{ path: 'override/SIZE_NOT_OFFERED', message: 'Size 54 is not offered in colourway RED (no active SKU): going on makes the SKU.', words: { en: 'Size 54 is not made in the colour RED yet: going on makes this possible.', it: 'La taglia 54 non è ancora nel colore RED: andando avanti diventa possibile.' } }])
      const after = await refused('stylist', 'POST', `${quoteUrl(quote.id)}/lines`, { version: quote.version, styleId: jacket, colourwayId: RED, sizes: RED_GRID, unitPrice: '450', listUnitPrice: '500', discountPct: '5', override: { reason: 'Made up.', codes: ['SIZE_NOT_OFFERED'] } }, 400)
      expect(after.issues).toMatchObject([{ path: 'body/discountPct', message: 'Send a unit price or a discount off the list price, not both.' }])
      expect((await admin<{ status: string }>(`SELECT status::text AS status FROM "Variant" WHERE id = $1`, [seedId('product:variant:JKT-01:RED:54')]))[0]!.status).toBe('ARCHIVED')
    } finally {
      await admin(`UPDATE "Variant" SET status = 'ACTIVE' WHERE id = $1`, [seedId('product:variant:JKT-01:RED:54')])
    }
  })
})

describe('walls (A1 §2.2, §2.6)', () => {
  it('floor and portal sessions are refused; another tenant and another company see nothing', async () => {
    await refused('floor', 'GET', '/sales/quotes', undefined, 403)
    await refused('partner', 'GET', quoteUrl(quote.id), undefined, 403)
    await refused('partner', 'POST', '/sales/quotes', { companyId: companyA, partyId: P1 }, 403)
    await refused('otherTenant', 'GET', quoteUrl(quote.id), undefined, 404)
    expect((await ok('otherTenant', 'GET', '/sales/quotes')).quotes).toEqual([])
    await refused('companyB', 'GET', quoteUrl(quote.id), undefined, 404)
    expect((await ok('companyB', 'GET', '/sales/quotes')).quotes).toEqual([])
    await refused('companyB', 'POST', '/sales/quotes', { companyId: companyA, partyId: P1 }, 404)
    await refused('companyB', 'PATCH', quoteUrl(quote.id), { version: quote.version, customerRef: 'X' }, 404)
    // Company B quotes from its own series.
    const own = (await ok('companyB', 'POST', '/sales/quotes', { companyId: companyB, partyId: P1 }, 201)).quote
    expect(own).toMatchObject({ companyId: companyB, number: `Q-${YEAR}-0001` })
  })

  it('a body that sends a price without the price grain is refused', async () => {
    SESSIONS.noPrice = { audience: 'office', tenantId: tenant, actorId: newId(), grants: [{ permissions: QUOTES, companies: 'all', sites: 'all', parties: 'all' }] }
    const error = await refused('noPrice', 'POST', `${quoteUrl(quote.id)}/lines`, { version: quote.version, styleId: jacket, colourwayId: BLK, sizes: BLK_GRID, unitPrice: '450' }, 403)
    expect(JSON.stringify(error)).toContain('unitPrice')
  })
})

describe('replays (PLT-189)', () => {
  it('a repeated Idempotency-Key answers from its receipt: one quote, one number', async () => {
    const send = () => app.inject({ method: 'POST', url: '/sales/quotes', headers: { 'x-test-session': 'sales', 'idempotency-key': 'quote-create-0001' }, payload: { companyId: companyA, partyId: P1, customerRef: 'RFQ-REPLAY' } })
    const first = await send()
    const again = await send()
    expect(first.statusCode, first.body).toBe(201)
    expect(again.statusCode, again.body).toBe(201)
    expect(again.json().quote).toEqual(first.json().quote)
    expect(await admin('SELECT count(*)::int AS n FROM "Quote" WHERE "customerRef" = $1', ['RFQ-REPLAY'])).toEqual([{ n: 1 }])
  })
})

describe('the sales settings: the quote rules of the tenant and of a company (SAL-184, FIN-023)', () => {
  const settingsUrl = '/sales/settings'
  it('no row: the defaults are in force; the floor only with the margin grain', async () => {
    const { settings } = await ok('finance', 'GET', settingsUrl)
    expect(settings).toEqual({
      tenant: null,
      company: null,
      inForce: { marginFloorPct: '20', discountLimitPct: '15', defaultValidityDays: 30, defaultDepositPct: '30', source: 'DEFAULT' },
      defaults: { marginFloorPct: '20', discountLimitPct: '15', defaultValidityDays: 30, defaultDepositPct: '30', source: 'DEFAULT' },
      // B-W2b-F38: both reminders off without a row (the Owner's default); finance may change them.
      reminders: { quoteRemindersEnabled: false, fittingRemindersEnabled: false, source: 'DEFAULT', canManage: true },
    })
    // B-CP-011: the floor is the margin grain: the margin role reads it; Sales (no grain) and the price-only copy do not.
    expect((await ok('salesMargin', 'GET', settingsUrl)).settings.inForce).toEqual({ marginFloorPct: '20', discountLimitPct: '15', defaultValidityDays: 30, defaultDepositPct: '30', source: 'DEFAULT' })
    for (const who of ['sales', 'salesPriceOnly']) expect((await ok(who, 'GET', settingsUrl)).settings.inForce, who).toEqual({ discountLimitPct: '15', defaultValidityDays: 30, defaultDepositPct: '30', source: 'DEFAULT' })
  })

  it('finance sets the tenant-wide rules; a new quote takes them (validity, deposit, the floor it is checked against)', async () => {
    await refused('sales', 'PUT', settingsUrl, { discountLimitPct: '10', defaultValidityDays: 45, defaultDepositPct: '40' }, 403)
    expect((await refused('financeA', 'PUT', settingsUrl, { marginFloorPct: '25', discountLimitPct: '10', defaultValidityDays: 45, defaultDepositPct: '40' }, 403)).message).toBe('The tenant-wide sales settings are changed only by a role over every company.')
    const invalid = await refused('finance', 'PUT', settingsUrl, { marginFloorPct: '101', discountLimitPct: '10', defaultValidityDays: 0, defaultDepositPct: '0' }, 400)
    expect(invalid.issues.map((issue: Json) => issue.path)).toEqual(['body/marginFloorPct', 'body/defaultDepositPct', 'body/defaultValidityDays'])
    const saved = (await ok('finance', 'PUT', settingsUrl, { marginFloorPct: '25', discountLimitPct: '10', defaultValidityDays: 45, defaultDepositPct: '40' })).settings
    expect(saved).toMatchObject({ id: tenant, companyId: null, marginFloorPct: '25', discountLimitPct: '10', defaultValidityDays: 45, defaultDepositPct: '40', version: 1 })
    expect((await refused('finance', 'PUT', settingsUrl, { marginFloorPct: '25', discountLimitPct: '10', defaultValidityDays: 45, defaultDepositPct: '40' }, 409)).message).toBe('These sales settings exist: send their version to change them.')

    quote = (await ok('boss', 'POST', '/sales/quotes', { companyId: companyA, partyId: P1 }, 201)).quote
    expect(quote.current).toMatchObject({ validUntil: addDays(TODAY, 45), depositPct: '40', marginFloorPct: '25' })
    // 8 BLK at 380: 3040.00 − 2328.22 = 711.78 = 23.41 %: over the old 20 %, under the tenant's new 25 %.
    await addLine('boss', { styleId: jacket, colourwayId: BLK, sizes: BLK_GRID, unitPrice: '380' })
    expect(quote.approval).toMatchObject({ needed: true, marginFloorPct: '25', discountLimitPct: '10' })
    expect(await eventsOf(tenant)).toEqual(['sales_settings.changed'])
  })

  it("a company's own row wins for its quotes; a stale version is a 409; the database holds the ranges for every login", async () => {
    // B-W2b-16: a company's own rules stricter than the tenant's save at once (a looser one, a raised limit, asks for a
    // fresh step-up: modules/sales/orders/followups.pg covers it with a real sign-in).
    const saved = (await ok('financeA', 'PUT', settingsUrl, { companyId: companyA, marginFloorPct: '30', discountLimitPct: '5', defaultValidityDays: 14, defaultDepositPct: null })).settings
    expect(saved).toMatchObject({ id: companyA, companyId: companyA, marginFloorPct: '30', defaultDepositPct: null, version: 1 })
    expect((await ok('finance', 'GET', `${settingsUrl}?companyId=${companyA}`)).settings).toMatchObject({ tenant: { id: tenant }, company: { id: companyA }, inForce: { marginFloorPct: '30', source: 'COMPANY' } })
    expect((await ok('finance', 'GET', `${settingsUrl}?companyId=${companyB}`)).settings.inForce).toMatchObject({ marginFloorPct: '25', source: 'TENANT' })
    // The draft's next change is checked against the company's rules: 380 (23.41 %) is under a 30 % floor.
    await act('boss', '/recompute')
    expect(quote.approval).toMatchObject({ needed: true, marginFloorPct: '30' })
    expect(quote.current.marginFloorPct).toBe('30')
    const fresh = (await ok('boss', 'POST', '/sales/quotes', { companyId: companyA, partyId: P1 }, 201)).quote
    expect(fresh.current).toMatchObject({ validUntil: addDays(TODAY, 14), depositPct: null, depositKind: null })

    expect((await ok('financeA', 'PUT', settingsUrl, { companyId: companyA, marginFloorPct: '35', discountLimitPct: '5', defaultValidityDays: 14, defaultDepositPct: null, version: 1 })).settings).toMatchObject({ marginFloorPct: '35', version: 2 })
    expect((await refused('financeA', 'PUT', settingsUrl, { companyId: companyA, marginFloorPct: '40', discountLimitPct: '5', defaultValidityDays: 14, defaultDepositPct: null, version: 1 }, 409)).message).toContain('it is now at version 2')
    await expect(admin('UPDATE "SalesSettings" SET "marginFloorPct" = 101 WHERE id = $1', [companyA])).rejects.toThrow(/margin floor of the sales settings .* is 0 to 100 percent/)
    await expect(admin('UPDATE "SalesSettings" SET "defaultValidityDays" = 0 WHERE id = $1', [companyA])).rejects.toThrow(/1 to 365 days/)
    await expect(admin('DELETE FROM "SalesSettings" WHERE id = $1', [companyA])).rejects.toThrow(/changed, never deleted/)
    // Another tenant sees none of it.
    expect((await ok('otherTenant', 'GET', settingsUrl)).settings).toMatchObject({ tenant: null, inForce: { source: 'DEFAULT' } })
  })
})

// ── B-SA-004b (Sales page plan P17') ──
/**
 * Every quote.* event names its quote's own customer (`partyId`, from the quote row the command read; never a caller's value),
 * so an office person limited to some customers is sent the live changes of their own customers' quotes and never another's.
 * The commands above: create, header, lines, recompute, the approval asked, decided and withdrawn, cancel — over P1, P3 and P4.
 * Then what each office person's live screen is sent (factory-domain events/live.ts liveViewFor, the SSE endpoint's own function).
 */
describe('live: every quote event names its quote’s customer (B-SA-004b)', () => {
  type Row = { id: string; type: string; version: number; context: string; tenantId: string; companyId: string | null; siteId: string | null; subject: string; correlationId: string; causationId: string | null; source: string; occurredAt: Date; payload: Json; own: string }
  const envelopeOf = (row: Row): EventEnvelope => ({ eventId: row.id, type: row.type, version: row.version, context: row.context, tenantId: row.tenantId, companyId: row.companyId, siteId: row.siteId, subject: row.subject, correlationId: row.correlationId, causationId: row.causationId, source: row.source, occurredAt: new Date(row.occurredAt).toISOString(), payload: row.payload })
  const viewer = (parties: Grant['parties']): Actor => ({ audience: 'office', tenantId: tenant, grants: [{ permissions: ['quotes.view'], companies: 'all', sites: 'all', parties }] })
  const sent = (row: Row, parties: Grant['parties']) => liveViewFor(liveMessageFor(envelopeOf(row), EVENT_CATALOGUE.get(row.type, row.version))!, viewer(parties), EVENT_CATALOGUE)

  it('each quote.* row the commands above wrote carries partyId = the quote row’s own', async () => {
    const rows = await admin<{ type: string; party: string | null; own: string }>(
      `SELECT e.type, e.payload->>'partyId' AS party, q."partyId"::text AS own
         FROM "OutboxEvent" e JOIN "Quote" q ON q.id = (e.payload->>'quoteId')::uuid
        WHERE e.type LIKE 'quote.%'
        ORDER BY e.type, e.id`,
    )
    expect([...new Set(rows.map((row) => row.type))]).toEqual(expect.arrayContaining(['quote.created', 'quote.updated', 'quote.lines_changed', 'quote.approval_requested', 'quote.approval_decided', 'quote.reopened', 'quote.cancelled']))
    expect(rows.filter((row) => row.party !== row.own)).toEqual([])
  })

  it("a person limited to P3 is sent none of P1's quote events; one limited to P1 all of them; every customer all; no party reaches the browser", async () => {
    const rows = await admin<Row>(
      `SELECT e.*, q."partyId"::text AS own FROM "OutboxEvent" e JOIN "Quote" q ON q.id = (e.payload->>'quoteId')::uuid
        WHERE e."tenantId" = $1 AND e.type LIKE 'quote.%' AND q."partyId" IN ($2::uuid, $3::uuid) ORDER BY e."occurredAt", e.id`,
      [tenant, P1, P3],
    )
    const ofP1 = rows.filter((row) => row.own === P1)
    const ofP3 = rows.filter((row) => row.own === P3)
    expect(ofP1.length).toBeGreaterThan(0)
    expect(ofP3.length).toBeGreaterThan(0)
    expect(ofP1.filter((row) => sent(row, [P3]) !== null).map((row) => row.type)).toEqual([])
    expect(ofP1.filter((row) => sent(row, [P1]) === null).map((row) => row.type)).toEqual([])
    expect(ofP3.filter((row) => sent(row, [P3]) === null).map((row) => row.type)).toEqual([])
    expect(rows.filter((row) => sent(row, 'all') === null).map((row) => row.type)).toEqual([])
    for (const row of ofP3) {
      const view = sent(row, [P3])!
      expect(view).not.toHaveProperty('partyIds')
      expect(view.fields).not.toHaveProperty('partyId')
    }
  })
})
// ── end B-SA-004b ──

// ── owr-s4-ov4b (design/finish-audit-2026-12-03 BLOCKS A20; the override kit) ──
describe('owr-s4-ov4b (BLOCKS A20): "Add this size / colour to the style and go on" — the product is fixed first, with a reason', () => {
  it('a size without its SKU, a colourway not active, an archived style: the kit\'s 409; 403 without product.styles.manage; passed: fixed, the line written, the audit says why', async () => {
    let quote = (await ok('boss', 'POST', '/sales/quotes', { companyId: companyA, partyId: P1, customerRef: 'PO-OV4B-A20' }, 201)).quote
    const anyway = (codes: string[]) => ({ reason: 'A special size for this rider (made up).', codes })
    const line = (colourwayId: string, size: string) => ({ styleId: jacket, colourwayId, sizes: [{ size, quantity: 1 }], unitPrice: '450' })
    const pathsOf = (answer: { json: () => Json }) => (answer.json().error.issues as Json[]).map((issue) => issue.path)
    // 1. Size 54 of BLK switched off (its SKU archived).
    await admin(`UPDATE "Variant" SET status = 'ARCHIVED' WHERE "styleId" = $1 AND "colourwayId" = $2 AND size = '54'`, [jacket, BLK])
    const bare = await call('boss', 'POST', `${quoteUrl(quote.id)}/lines`, { version: quote.version, ...line(BLK, '54') })
    expect(bare.statusCode, bare.body).toBe(409)
    expect(pathsOf(bare)).toEqual(['override/SIZE_NOT_OFFERED'])
    expect((await call('boss', 'POST', `${quoteUrl(quote.id)}/lines`, { version: quote.version, ...line(BLK, '54'), override: anyway(['SIZE_NOT_OFFERED']) })).statusCode).toBe(403)
    quote = (await ok('stylist', 'POST', `${quoteUrl(quote.id)}/lines`, { version: quote.version, ...line(BLK, '54'), override: anyway(['SIZE_NOT_OFFERED']) }, 201)).quote
    const [sku] = await admin<{ id: string; status: string }>(`SELECT id, status::text AS status FROM "Variant" WHERE "styleId" = $1 AND "colourwayId" = $2 AND size = '54'`, [jacket, BLK])
    expect(sku!.status).toBe('ACTIVE')
    const [skuAudit] = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordType" = 'Variant' AND "recordId" = $1 ORDER BY at DESC LIMIT 1`, [sku!.id])
    expect(skuAudit!.after.overridden).toEqual(anyway(['SIZE_NOT_OFFERED']))
    // 2. Colourway RED not active.
    await admin(`UPDATE "Colourway" SET status = 'ARCHIVED' WHERE id = $1`, [RED])
    const red = await call('boss', 'POST', `${quoteUrl(quote.id)}/lines`, { version: quote.version, ...line(RED, '50') })
    expect(red.statusCode, red.body).toBe(409)
    expect(pathsOf(red)).toEqual(['override/COLOURWAY_NOT_ACTIVE'])
    quote = (await ok('stylist', 'POST', `${quoteUrl(quote.id)}/lines`, { version: quote.version, ...line(RED, '50'), override: anyway(['COLOURWAY_NOT_ACTIVE']) }, 201)).quote
    expect((await admin(`SELECT status::text AS status FROM "Colourway" WHERE id = $1`, [RED]))[0]).toEqual({ status: 'ACTIVE' })
    // 3. The style archived: a line's change restores it.
    await admin(`UPDATE "Style" SET status = 'ARCHIVED' WHERE id = $1`, [jacket])
    const redLine = quote.lines.find((entry: Json) => entry.colourwayId === RED)
    const edit = await call('boss', 'PATCH', `${quoteUrl(quote.id)}/lines/${redLine.id}`, { version: quote.version, sizes: [{ size: '50', quantity: 2 }] })
    expect(edit.statusCode, edit.body).toBe(409)
    expect(pathsOf(edit)).toEqual(['override/STYLE_ARCHIVED'])
    quote = (await ok('stylist', 'PATCH', `${quoteUrl(quote.id)}/lines/${redLine.id}`, { version: quote.version, sizes: [{ size: '50', quantity: 2 }], override: anyway(['STYLE_ARCHIVED']) })).quote
    expect((await admin(`SELECT status::text AS status FROM "Style" WHERE id = $1`, [jacket]))[0]).toEqual({ status: 'ACTIVE' })
    const [restored] = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordType" = 'Style' AND "recordId" = $1 AND action = 'product.styles.restore' ORDER BY at DESC LIMIT 1`, [jacket])
    expect(restored!.after).toMatchObject({ status: 'ACTIVE', overridden: anyway(['STYLE_ARCHIVED']) })
  })
})
// ── end owr-s4-ov4b ──

// ── a customer without tax details ──
/**
 * The customer has a name and a code only: its quotes are made, priced, changed, copied and approved. The VAT is undecided:
 * stored as NULL (never 0 %, never an exemption), the amounts are without VAT. Tax details added later reach a draft at its
 * next change or recompute.
 */
describe('a customer without tax details: the VAT is undecided', () => {
  const identity = (party: string, taxMode: string) =>
    admin(`INSERT INTO "PartyTaxIdentity" (id, "tenantId", "partyId", country, "taxMode", "vatNumber", "fiscalCode", "validFrom") VALUES ($1, $2, $3, 'IT', $4::"PartyTaxMode", $5, $6, '2026-01-01')`, [newId(), tenant, party, taxMode, taxMode === 'IT_B2B' ? 'IT00000001016' : null, taxMode === 'IT_B2C' ? 'RSSMRA80A01H501U' : null])
  const stored = async (versionId: string) => ({
    version: (await admin('SELECT "taxMode"::text AS "taxMode", "netAmount", "vatAmount", "grossAmount" FROM "QuoteVersion" WHERE id = $1', [versionId]))[0],
    lines: await admin('SELECT "vatRatePct"::text AS rate, "vatNature" AS nature, "vatAmount" FROM "QuoteLine" WHERE "versionId" = $1 ORDER BY seq', [versionId]),
  })
  let draft: Json

  it('is quoted without VAT; nothing stops the quote because of it', async () => {
    // The rules of this file's settings test are the company's now: a floor of 35 %, a discount limit of 5 %.
    quote = (await ok('boss', 'POST', '/sales/quotes', { companyId: companyA, partyId: NO_IDENTITY }, 201)).quote
    expect(quote.current).toMatchObject({ taxMode: null, priceBasis: 'NET', taxIdentityId: null })
    await addLine('boss', { styleId: jacket, colourwayId: BLK, sizes: BLK_GRID, unitPrice: '450' })
    expect(quote.current).toMatchObject({ netAmount: 360000, vatAmount: 0, grossAmount: 360000, vat: [], costAmount: 232822, marginPct: '35.3272' })
    expect(quote.lines[0]).toMatchObject({ netAmount: 360000, vatAmount: 0, vatRatePct: null, vatNature: null })
    expect(quote.issues.filter((issue: Json) => issue.code === 'VAT_UNDECIDED').map((issue: Json) => issue.severity)).toEqual(['WARNING'])
    expect(quote.sendBlockers.map((issue: Json) => issue.code)).not.toContain('VAT_UNDECIDED')
    // Stored as undecided, not as a rate or a nature.
    expect(await stored(quote.current.id)).toEqual({ version: { taxMode: null, netAmount: 360000, vatAmount: 0, grossAmount: 360000 }, lines: [{ rate: null, nature: null, vatAmount: 0 }] })
  })

  it('is changed and copied the same way', async () => {
    await editLine('boss', quote.lines[0].id, { unitPrice: '460' })
    expect(quote.current).toMatchObject({ taxMode: null, netAmount: 368000, vatAmount: 0, grossAmount: 368000 })
    draft = quote
    const copy = (await ok('boss', 'POST', `${quoteUrl(quote.id)}/duplicate`, {}, 201)).quote
    expect(copy.current).toMatchObject({ taxMode: null, priceBasis: 'NET', netAmount: 368000, vatAmount: 0, grossAmount: 368000, vat: [] })
    expect(copy.lines[0]).toMatchObject({ unitPrice: '460', vatRatePct: null, vatNature: null })
  })

  it('a price under the floor is asked and approved as any other', async () => {
    quote = (await ok('boss', 'POST', '/sales/quotes', { companyId: companyA, partyId: NO_IDENTITY }, 201)).quote
    await addLine('boss', { styleId: jacket, colourwayId: BLK, sizes: BLK_GRID, unitPrice: '340' })
    await act('boss', '/approval', { note: 'A first order.' })
    expect(quote.approval.requests[0].details.asked).toMatchObject({ netAmount: 272000, grossAmount: 272000 })
    quote = (await ok('finance', 'POST', `${quoteUrl(quote.id)}/approval/approve`, { version: quote.version })).quote
    expect(quote).toMatchObject({ status: 'APPROVED', current: { taxMode: null, vatAmount: 0 } })
  })

  it('tax details added later: the draft takes its VAT at the next recompute', async () => {
    await identity(NO_IDENTITY, 'IT_B2B')
    quote = await get('boss', draft.id)
    // Nothing moved by itself.
    expect(quote.current).toMatchObject({ taxMode: null, vatAmount: 0 })
    await act('boss', '/recompute')
    expect(quote.current).toMatchObject({ taxMode: 'IT_B2B', priceBasis: 'NET', netAmount: 368000, vatAmount: 80960, grossAmount: 448960, vat: [{ rate: '22.00', nature: null, taxable: 368000, vat: 80960, rounding: 0 }] })
    expect(quote.lines[0]).toMatchObject({ unitPrice: '460', vatRatePct: '22.00' })
    expect(quote.issues.map((issue: Json) => issue.code)).not.toContain('VAT_UNDECIDED')
  })

  it('they turn out to be a consumer: the VAT comes on top of the price quoted, never out of it', async () => {
    quote = (await ok('boss', 'POST', '/sales/quotes', { companyId: companyA, partyId: NICKNAME }, 201)).quote
    await addLine('boss', { styleId: jacket, colourwayId: BLK, sizes: BLK_GRID, listUnitPrice: '500', discountPct: '10' })
    expect(quote.lines[0]).toMatchObject({ unitPrice: '450', listUnitPrice: '500', netAmount: 360000 })
    await identity(NICKNAME, 'IT_B2C')
    await act('boss', '/recompute')
    expect(quote.current).toMatchObject({ taxMode: 'IT_B2C', priceBasis: 'GROSS', netAmount: 360000, vatAmount: 79200, grossAmount: 439200 })
    expect(quote.lines[0]).toMatchObject({ unitPrice: '549', listUnitPrice: '610', vatRatePct: '22.00' })
  })
})
// ── end a customer without tax details ──

describe('an offer of a new product, before anybody made a SKU of it', () => {
  const fresh = { id: newId(), black: newId(), red: newId() }
  const skusOf = () => admin<{ size: string; colour: string; status: string }>(`SELECT v.size, c.code AS colour, v.status::text AS status FROM "Variant" v JOIN "Colourway" c ON c.id = v."colourwayId" WHERE v."styleId" = $1 ORDER BY c.code, v.size`, [fresh.id])
  const pathsOf = (error: Json) => (error.issues as Json[]).map((issue) => issue.path)
  const newOffer = async () => (await ok('boss', 'POST', '/sales/quotes', { companyId: companyA, partyId: P1 }, 201)).quote as Json

  beforeAll(async () => {
    // As the window "A new product" makes one: its sizes and its colours, no SKU, no version in use.
    await db.admin.query(`BEGIN; SET LOCAL session_replication_role = replica;
      INSERT INTO "Style" SELECT (jsonb_populate_record(s, jsonb_build_object('id', '${fresh.id}', 'code', 'SEED-NEW-1', 'status', 'DRAFT', 'sizes', '["50","52","54"]'::jsonb))).* FROM "Style" s WHERE s.id = '${jacket}';
      INSERT INTO "Colourway" SELECT (jsonb_populate_record(c, jsonb_build_object('id', '${fresh.black}', 'styleId', '${fresh.id}'))).* FROM "Colourway" c WHERE c.id = '${BLK}';
      INSERT INTO "Colourway" SELECT (jsonb_populate_record(c, jsonb_build_object('id', '${fresh.red}', 'styleId', '${fresh.id}'))).* FROM "Colourway" c WHERE c.id = '${RED}'; COMMIT;`)
  })

  it('is written in every size it was made with, by a person who may not change the products, and nothing of the product changes', async () => {
    quote = await newOffer()
    await addLine('boss', { styleId: fresh.id, colourwayId: fresh.black, sizes: grid([['50', 10]]), unitPrice: '450' })
    expect(quote.lines[0]).toMatchObject({ quantity: 10, netAmount: 450000 })
    await editLine('boss', quote.lines[0].id, { sizes: grid([['50', 8], ['54', 2]]) })
    await editLine('boss', quote.lines[0].id, { colourwayId: fresh.red })
    expect(quote.lines[0].sizes.map((row: Json) => [row.size, row.quantity])).toEqual([['50', 8], ['54', 2]])
    expect(await skusOf()).toEqual([])
  })

  it('what one piece costs is written by hand by who sets the standard costs: the margin is known and nobody is asked; it can be taken away', async () => {
    quote = await newOffer()
    await addLine('boss', { styleId: fresh.id, colourwayId: fresh.black, sizes: grid([['50', 10]]), unitPrice: '450' })
    // Nothing tells its cost: the margin is not known, so an approver would decide.
    expect(quote.lines[0]).toMatchObject({ costComplete: false, costByHand: false })
    expect(quote.approval).toMatchObject({ needed: true })
    const url = `${quoteUrl(quote.id)}/costs/${fresh.id}`
    for (const other of ['boss', 'costsBlind']) expect((await call(other, 'PUT', url, { version: quote.version, unitCost: '300' })).statusCode).toBe(403)
    await refused('costs', 'PUT', url, { version: quote.version, unitCost: '0' }, 400)
    const write = async (unitCost: string | null) => (quote = (await ok('costs', 'PUT', url, { version: quote.version, unitCost })).quote)
    await write('200')
    // 10 × 450 = 4500.00 for 10 × 200 = 2000.00: a margin of 55.56 %, over the company's floor.
    expect(quote.lines[0]).toMatchObject({ costComplete: true, costByHand: true, unitCost: '200', costAmount: 200000 })
    expect(quote.current).toMatchObject({ costAmount: 200000, marginAmount: 250000 })
    expect(quote.approval).toMatchObject({ needed: false })
    expect(quote.issues.filter((issue: Json) => issue.code === 'COST_ESTIMATE').map((issue: Json) => issue.message)).toEqual(['Line 10 (SEED-NEW-1 Black): its cost was written by hand: an estimate until its cost sheet is complete.'])
    // More pieces, another colour, a recompute: the same product, the same cost.
    await editLine('boss', quote.lines[0].id, { sizes: grid([['50', 12]]) })
    await addLine('boss', { styleId: fresh.id, colourwayId: fresh.red, sizes: grid([['52', 1]]), unitPrice: '450' })
    await act('boss', '/recompute')
    expect(quote.lines.map((line: Json) => [line.costByHand, line.costAmount])).toEqual([[true, 240000], [true, 20000]])
    // Too dear for the price: the floor still asks.
    await write('400')
    expect(quote.approval).toMatchObject({ needed: true })
    await write(null)
    expect(quote.lines.map((line: Json) => [line.costByHand, line.costComplete])).toEqual([[false, false], [false, false]])
    const [last] = await admin<{ before: Json; after: Json }>(`SELECT before, after FROM "AuditLog" WHERE action = 'quotes.setCost' AND "recordId" = $1 ORDER BY at DESC, id DESC LIMIT 1`, [quote.id])
    expect(last).toMatchObject({ before: { styleId: fresh.id }, after: { styleId: fresh.id } })
  })

  it('a product whose cost is known takes no cost by hand', async () => {
    quote = await newOffer()
    await addLine('boss', { styleId: jacket, colourwayId: BLK, sizes: grid([['50', 1]]), unitPrice: '450' })
    expect(quote.lines[0]).toMatchObject({ costComplete: true, costByHand: false })
    await refused('costs', 'PUT', `${quoteUrl(quote.id)}/costs/${jacket}`, { version: quote.version, unitCost: '1' }, 409)
    await refused('costs', 'PUT', `${quoteUrl(quote.id)}/costs/${fresh.id}`, { version: quote.version, unitCost: '1' }, 404)
  })

  it('a size it was not made with is asked, and that size alone; gone on with, the product gets its other sizes too', async () => {
    quote = await newOffer()
    const body = { version: quote.version, styleId: fresh.id, colourwayId: fresh.black, sizes: grid([['50', 1], ['56', 1]]), unitPrice: '450' }
    const error = await refused('stylist', 'POST', `${quoteUrl(quote.id)}/lines`, body, 409)
    expect(pathsOf(error)).toEqual(['override/SIZE_NOT_IN_RANGE', 'override/SIZE_NOT_OFFERED'])
    expect((error.issues as Json[]).every((issue) => issue.message.includes('Size 56 is'))).toBe(true)
    await addLine('stylist', { ...body, override: { reason: 'Made-up: one tall rider', codes: ['SIZE_NOT_IN_RANGE', 'SIZE_NOT_OFFERED'] } })
    // With the SKU of 56 alone, 52 and 54 would count as switched off from then on.
    expect((await skusOf()).map((row) => `${row.colour} ${row.size}`)).toEqual(['BLK 50', 'BLK 52', 'BLK 54', 'BLK 56', 'RED 50', 'RED 52', 'RED 54'])
  })

  it('once it has SKUs, one that a person switched off is not offered', async () => {
    await admin(`UPDATE "Variant" SET status = 'ARCHIVED' WHERE "styleId" = $1 AND "colourwayId" = $2`, [fresh.id, fresh.red])
    quote = await newOffer()
    const error = await refused('boss', 'POST', `${quoteUrl(quote.id)}/lines`, { version: quote.version, styleId: fresh.id, colourwayId: fresh.red, sizes: grid([['50', 1]]), unitPrice: '450' }, 409)
    expect(pathsOf(error)).toEqual(['override/SIZE_NOT_OFFERED'])
  })

  it('one that was put away comes back with a reason, and all its own sizes with it', async () => {
    const away = { id: newId(), black: newId() }
    await db.admin.query(`BEGIN; SET LOCAL session_replication_role = replica;
      INSERT INTO "Style" SELECT (jsonb_populate_record(s, jsonb_build_object('id', '${away.id}', 'code', 'SEED-NEW-3', 'status', 'ARCHIVED', 'sizes', '["50","52","54"]'::jsonb))).* FROM "Style" s WHERE s.id = '${jacket}';
      INSERT INTO "Colourway" SELECT (jsonb_populate_record(c, jsonb_build_object('id', '${away.black}', 'styleId', '${away.id}'))).* FROM "Colourway" c WHERE c.id = '${BLK}'; COMMIT;`)
    quote = await newOffer()
    const body = { version: quote.version, styleId: away.id, colourwayId: away.black, sizes: grid([['50', 1]]), unitPrice: '450' }
    expect(pathsOf(await refused('stylist', 'POST', `${quoteUrl(quote.id)}/lines`, body, 409))).toEqual(['override/STYLE_ARCHIVED'])
    await addLine('stylist', { ...body, override: { reason: 'Made-up: sold again', codes: ['STYLE_ARCHIVED'] } })
    expect((await admin<{ size: string }>('SELECT size FROM "Variant" WHERE "styleId" = $1 ORDER BY size', [away.id])).map((row) => row.size)).toEqual(['50', '52', '54'])
  })
})

describe('one person alone (platform/approvals/alone, door QUOTES)', () => {
  it('decides the offer they asked a yes for only while they are alone, in a company that said yes to a list with offers in it', async () => {
    quote = (await ok('boss', 'POST', '/sales/quotes', { companyId: companyA, partyId: P1 }, 201)).quote
    await addLine('boss', { styleId: jacket, colourwayId: BLK, sizes: BLK_GRID, unitPrice: '340' })
    await act('boss', '/approval', { note: 'A first order.' })
    const url = `${quoteUrl(quote.id)}/approval`
    const notTheirs = async () => {
      expect((await refused('boss', 'POST', `${url}/approve`, { version: quote.version }, 403)).message).toBe('You asked for this approval: another approver decides.')
      expect((await refused('boss', 'POST', `${url}/reject`, { version: quote.version, reason: 'Too low.' }, 403)).message).toBe('You asked for this approval: another approver decides.')
      expect((await get('boss', quote.id)).approval.alone).toBeNull()
    }
    const straightIn = () =>
      admin(`UPDATE "QuoteApproval" SET status = 'APPROVED', "decidedAt" = now(), "decidedById" = $2, version = version + 1 WHERE id = $1`, [quote.approval.requests[0].id, PEOPLE.boss!.actorId])
    const world = await companyOfOne(admin, { tenantId: tenant, companyId: companyA, personId: PEOPLE.boss!.actorId })
    try {
      await notTheirs()
      await expect(straightIn()).rejects.toThrow(/is decided by another person than the one who asked/)
      // Switched on before offers were in the list: it stays shut until the Owner said yes to that list too.
      await world.switched(true, 1)
      await notTheirs()
      await expect(straightIn()).rejects.toThrow(/is decided by another person than the one who asked/)
      await world.switched(true)
      await world.othersBack()
      await notTheirs()
      await world.othersGone()
      expect((await get('boss', quote.id)).approval.alone).toBe('MAY')
      // The wall of the margin stands: who sees none decides none, alone or not.
      expect((await refused('blindApprover', 'POST', `${url}/approve`, { version: quote.version }, 403)).message).toMatch(/needs a role that sees margins/)
      await act('boss', '/approval/approve', { note: 'I know this customer.' })
      expect(quote).toMatchObject({ status: 'APPROVED', approval: { requests: [{ status: 'APPROVED', decidedById: PEOPLE.boss!.actorId, createdById: PEOPLE.boss!.actorId }] } })
      expect(await world.lastSaidBy()).toBe(PEOPLE.boss!.actorId)
      expect((await admin(`SELECT after->>'alone' AS alone FROM "AuditLog" WHERE "recordId" = $1 AND action = 'quotes.approve'`, [quote.id]))).toEqual([{ alone: 'true' }])
      // Asked anew and refused by the same person: the same.
      await act('boss', '/reopen', { reason: 'One size more.' })
      await act('boss', '/approval')
      await act('boss', '/approval/reject', { reason: 'Too low after all.' })
      expect(quote.status).toBe('DRAFT')
      expect(await world.lastSaidBy()).toBe(PEOPLE.boss!.actorId)
    } finally {
      await world.back()
    }
  })
})
