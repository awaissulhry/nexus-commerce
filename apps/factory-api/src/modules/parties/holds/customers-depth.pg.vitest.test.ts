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
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, Browser, enrolTotp, startHarness, stepUp, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'

/**
 * Customers in depth (B-W2b-290; SAL-013, SAL-014, SAL-021, SAL-022, SAL-023, SAL-028) on the local stack with the app's
 * real routes: a throwaway PostgreSQL 17 database from the migrations (the runtime login: row-level security and the
 * …_sales_intake_w2b_guards triggers are real), tenant A from EVERY seed (SEED-C1 a tenant-wide brand and team with its
 * rider SEED-R2, terms with company A (PO number required, a credit limit) and B; SEED-C2 with its terms in A; their
 * requirements, holds and contacts' lawful bases). Test sessions hold the role templates' grants; the erasure (a fresh code)
 * goes through the harness's real sign-in with two-factor. Every name and number is made up.
 *
 * What it walks: requirements written, replaced and ended, and shown where they apply (order, shipment); an account hold
 * placed and released with words, a quote's warning, a typed order and a shipment refused, the order of an accepted quote
 * waiting for the release and then for its PO number; terms per company (made, changed, the company's own only, ended,
 * read by a new quote and a typed order); a contact's basis, objection, access copy and erasure; a rider under a team.
 * Run with `node scripts/factory/run-pg-tests.mjs modules/parties/`.
 */

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH'

const SEED_DIR = fileURLToPath(new URL('../../../../../../packages/factory-db/seed', import.meta.url))
const NS = 'customers-290'
const id = (key: string) => seedUuid(NS, key)
const A = { tenant: id('tenant'), companyA: id('company:A'), companyB: id('company:B'), siteA1: id('site:A1'), p1: id('party:P1'), p3: id('party:P3') }
const TENANT: TestTenant = { id: A.tenant, slug: NS, companies: [{ id: A.companyA, code: 'A' }, { id: A.companyB, code: 'B' }] }

function grantsOf(role: string, companies: 'all' | readonly string[] = 'all', drop: readonly string[] = []): Grant[] {
  const template = templateOf(role)!
  const permissions = [...template.permissions, ...template.grains.map((grain) => grainPermission(grain) as Permission)].filter((permission) => !drop.includes(permission))
  return [{ permissions, companies, sites: 'all', parties: 'all' }]
}
const SESSIONS: Record<string, SessionContext> = {}
const ACTORS: Record<string, string> = {}
function office(key: string, role: string, companies: 'all' | readonly string[] = 'all', drop: readonly string[] = []): void {
  ACTORS[key] = newId()
  SESSIONS[key] = { audience: 'office', tenantId: A.tenant, actorId: ACTORS[key]!, grants: grantsOf(role, companies, drop) }
}

let h: Harness
let app: FastifyInstance
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const one = async <T = Json>(sql: string, values: unknown[] = []): Promise<T> => (await admin<T>(sql, values))[0]!
/** Moves test data past its own guards (the admin's session only), then back. */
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
const freshKey = () => `w2b290-${run}-${++keys}`
const call = (session: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method !== 'GET' ? { 'idempotency-key': freshKey() } : {}) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json() as Json
}
async function no(session: string, method: Method, url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return (response.json() as Json).error
}
const paths = (error: Json): string[] => (error.issues ?? []).map((issue: Json) => String(issue.path))
const outbox = async (type: string) => (await admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = $2 ORDER BY "occurredAt", id`, [A.tenant, type])).map((row) => row.payload)

let jacketStyleId: string
const LINE = { colourwayId: '', size: '' }
const manualLine = () => [{ styleId: jacketStyleId, colourwayId: LINE.colourwayId, unitPrice: '100', sizes: [{ size: LINE.size, quantity: 1 }] }]
let so1: { id: string }
let q2: { id: string; versionId: string }

beforeAll(async () => {
  h = await startHarness('customers_w2b290')
  for (const file of readdirSync(SEED_DIR).filter((name) => name.endsWith('.ts')).sort()) {
    const module = (await import(pathToFileURL(join(SEED_DIR, file)).href)) as { seed: (context: { db: FactoryDatabase; namespace: string }) => Promise<unknown> }
    await module.seed({ db: h.database, namespace: NS })
  }
  // The system roles as the templates hold them now (parties.hold, parties.privacy, parties.erase for their templates).
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }))
  office('sales', 'sales')
  // B-CP-011: the Owner holds the price grain (Sales no longer does): typed lines with a unit price and the credit limit.
  office('owner', 'owner')
  office('finance', 'finance')
  office('buyer', 'buyer')
  office('warehouse', 'warehouse')
  office('reader', 'read_only')
  office('salesB', 'sales', [A.companyB])
  office('noOrders', 'sales', 'all', ['orders.view'])
  office('noMeasurements', 'sales', 'all', ['sales.measurements.view']) // F-CA-S4: parties.view, no measurements right
  office('noParties', 'sales', 'all', ['parties.view']) // F-CA-S5: no parties.view
  office('noQuotes', 'sales', 'all', ['quotes.view']) // F-CT-S4: parties.view, no quotes.view
  office('noHold', 'sales', 'all', ['parties.hold']) // owr-s2-ov3 (BLOCKS A16): orders.manage, not the right to lift a hold
  for (const [key, actorId] of Object.entries(ACTORS)) await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, $4, 'ACTIVE')`, [actorId, A.tenant, `w2b290-${key}-${run}@example.com`, `Made-up ${key}`])
  const colourway = await one<{ id: string; size: string }>(`SELECT c.id, (s.sizes)[1] AS size FROM "Colourway" c JOIN "Style" s ON s.id = c."styleId" WHERE c."tenantId" = $1 AND c."styleId" = (SELECT "styleIds"[1] FROM "CustomerRequirement" WHERE "tenantId" = $1 AND "supersedesId" IS NOT NULL) ORDER BY c."createdAt", c.id LIMIT 1`, [A.tenant])
  LINE.colourwayId = colourway.id
  LINE.size = colourway.size
  jacketStyleId = (await one<{ id: string }>(`SELECT "styleIds"[1]::text AS id FROM "CustomerRequirement" WHERE "tenantId" = $1 AND "supersedesId" IS NOT NULL`, [A.tenant])).id
  so1 = await one(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND number = 'SEED-SO-0001'`, [A.tenant])
  q2 = await one(`SELECT q.id, v.id AS "versionId" FROM "Quote" q JOIN "QuoteVersion" v ON v."quoteId" = q.id WHERE q."tenantId" = $1 AND q.number = 'SEED-Q-0002'`, [A.tenant])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 900_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('customer requirements (SAL-014)', () => {
  it('lists the requirements in force and the ended ones, with where each is shown', async () => {
    const { requirements } = await ok('sales', 'GET', `/parties/${A.p1}/requirements`)
    expect(requirements.inForce.map((row: Json) => row.kind).sort()).toEqual(['DOCUMENT', 'LABEL', 'PACKING'])
    const label = requirements.inForce.find((row: Json) => row.kind === 'LABEL')
    expect(label).toMatchObject({ everyStyle: false, styles: [{ id: jacketStyleId }], shownOn: { en: 'the quote · the order' }, supersedesId: expect.any(String) })
    expect(requirements.ended).toEqual([expect.objectContaining({ kind: 'LABEL', active: false, endReason: 'German added for the new market.' })])
    const documents = requirements.inForce.find((row: Json) => row.kind === 'DOCUMENT')
    expect(documents).toMatchObject({ companyId: null, file: { fileName: 'Seed routing guide.pdf' } })
  })

  it('adds one, replaces it in one command (the old one ended), ends it with its reason', async () => {
    const added = await ok('sales', 'POST', `/parties/${A.p1}/requirements`, { companyId: A.companyA, kind: 'SHIPPING', words: 'Pallets no higher than 1.6 m.', appliesAt: ['SHIPMENT', 'ORDER'] }, 201)
    const made = added.requirements.inForce.find((row: Json) => row.id === added.requirementId)
    expect(made).toMatchObject({ appliesAt: ['ORDER', 'SHIPMENT'], everyStyle: true, createdBy: 'Made-up sales' })
    const replaced = await ok('sales', 'POST', `/parties/${A.p1}/requirements/${made.id}/replace`, { version: made.version, companyId: A.companyA, kind: 'SHIPPING', words: 'Pallets no higher than 1.4 m.', appliesAt: ['SHIPMENT'], reason: 'New warehouse racks.' }, 201)
    const next = replaced.requirements.inForce.find((row: Json) => row.id === replaced.requirementId)
    expect(next).toMatchObject({ words: 'Pallets no higher than 1.4 m.', supersedesId: made.id })
    expect(replaced.requirements.ended.find((row: Json) => row.id === made.id)).toMatchObject({ endReason: 'New warehouse racks.', endedBy: 'Made-up sales' })
    const stale = await no('sales', 'POST', `/parties/${A.p1}/requirements/${made.id}/end`, { version: made.version, reason: 'Again' }, 409)
    expect(stale.message).toContain('ended already')
    const ended = await ok('sales', 'POST', `/parties/${A.p1}/requirements/${next.id}/end`, { version: next.version, reason: 'The customer dropped the rule.' })
    expect(ended.requirements.inForce.some((row: Json) => row.id === next.id)).toBe(false)
    expect((await outbox('party.requirement_changed')).map((payload) => payload.change)).toEqual(['ADDED', 'REPLACED', 'ENDED'])
  })

  it('refuses in words: no words, no place, a company the person does not work for, a reader', async () => {
    const empty = await no('sales', 'POST', `/parties/${A.p1}/requirements`, { companyId: null, kind: 'OTHER', words: ' ', appliesAt: [] }, 400)
    expect(paths(empty)).toEqual(['body/words', 'body/appliesAt'])
    await no('salesB', 'POST', `/parties/${A.p1}/requirements`, { companyId: A.companyA, kind: 'OTHER', words: 'A rule.', appliesAt: ['ORDER'] }, 403)
    await no('reader', 'POST', `/parties/${A.p1}/requirements`, { companyId: null, kind: 'OTHER', words: 'A rule.', appliesAt: ['ORDER'] }, 403)
  })

  // F-CT-S1 (customer terms lane, S1 — Owner rule 2026-11-16: "One brand must not be able to see anything related to any other brand").
  it("a requirement names only our own styles and this customer's: another brand's style is refused on save and never labelled", async () => {
    const styleOf = async (code: string) => one<{ id: string; brandPartyId: string | null }>(`SELECT id::text AS id, "brandPartyId"::text AS "brandPartyId" FROM "Style" WHERE "tenantId" = $1 AND code = $2`, [A.tenant, code])
    const ours = await styleOf('SEED-TRS-01') // our own collection: no brand
    const theirs = await styleOf('SEED-JKT-B2') // Seed Brand Two's own label (seed/two-brands.ts)
    expect(ours.brandPartyId).toBeNull()
    expect(theirs.brandPartyId).not.toBeNull()
    expect(theirs.brandPartyId).not.toBe(A.p1)
    // Our own style and SEED-C1's own jacket: saved, each with its code.
    const saved = await ok('sales', 'POST', `/parties/${A.p1}/requirements`, { companyId: A.companyA, kind: 'LABEL', words: 'Hangtag with the brand logo (made up).', appliesAt: ['ORDER'], styleIds: [ours.id, jacketStyleId] }, 201)
    const row = saved.requirements.inForce.find((entry: Json) => entry.id === saved.requirementId)
    expect(row.styles.map((style: Json) => style.id).sort()).toEqual([ours.id, jacketStyleId].sort())
    expect(row.styles.find((style: Json) => style.id === ours.id)).toMatchObject({ code: 'SEED-TRS-01' })
    expect(row.styles.every((style: Json) => style.code !== '')).toBe(true)
    // Another brand's style: refused on a new rule and on a replace, in the words of a style that does not fit.
    const refused = await no('sales', 'POST', `/parties/${A.p1}/requirements`, { companyId: A.companyA, kind: 'LABEL', words: 'A label (made up).', appliesAt: ['ORDER'], styleIds: [theirs.id] }, 400)
    expect(paths(refused)).toEqual(['body/styleIds'])
    expect(JSON.stringify(refused)).not.toContain('SEED-JKT-B2')
    const replaced = await no('sales', 'POST', `/parties/${A.p1}/requirements/${row.id}/replace`, { version: row.version, companyId: A.companyA, kind: 'LABEL', words: 'A label (made up).', appliesAt: ['ORDER'], styleIds: [ours.id, theirs.id] }, 400)
    expect(paths(replaced)).toEqual(['body/styleIds'])
    // A row that named it before the save checked (test data, past the route): read like a style no longer offered.
    await force(`UPDATE "CustomerRequirement" SET "styleIds" = $2::uuid[] WHERE id = $1`, [row.id, [ours.id, theirs.id]])
    const read = await ok('sales', 'GET', `/parties/${A.p1}/requirements`)
    const old = read.requirements.inForce.find((entry: Json) => entry.id === row.id)
    expect(old.styles).toEqual(expect.arrayContaining([{ id: theirs.id, code: '', name: '' }, expect.objectContaining({ id: ours.id, code: 'SEED-TRS-01' })]))
    expect(JSON.stringify(read)).not.toContain('SEED-JKT-B2')
    expect(JSON.stringify(read)).not.toContain('Seed Brand Two jacket')
    // The rule ends: the reads after this test stay as they were.
    await ok('sales', 'POST', `/parties/${A.p1}/requirements/${row.id}/end`, { version: old.version, reason: 'Test data (made up).' })
  })

  it('shows the requirements where they apply: the order (ORDER), the shipment (pick & pack, shipping checklist)', async () => {
    const onOrder = await ok('sales', 'GET', `/parties/requirements/for/SalesOrder/${so1.id}`)
    expect(onOrder.record).toMatchObject({ type: 'SalesOrder', number: 'SEED-SO-0001', companyId: A.companyA })
    expect(onOrder.stages.map((stage: Json) => stage.stage)).toEqual(['ORDER'])
    expect(onOrder.stages[0].requirements.map((row: Json) => row.kind)).toContain('PACKING')
    const shipment = await one<{ id: string }>(`SELECT id FROM "Shipment" WHERE "tenantId" = $1 AND number = 'SEED-SH-0002'`, [A.tenant])
    const onShipment = await ok('sales', 'GET', `/parties/requirements/for/Shipment/${shipment.id}`)
    const at = Object.fromEntries(onShipment.stages.map((stage: Json) => [stage.stage, stage.requirements.map((row: Json) => row.kind)]))
    expect(at.PACKING).toContain('PACKING')
    expect(at.SHIPMENT).toContain('DOCUMENT')
    // The record's own view permission decides: without orders.view the order is not found.
    await no('noOrders', 'GET', `/parties/requirements/for/SalesOrder/${so1.id}`, undefined, 404)
    await no('sales', 'GET', `/parties/requirements/for/Pallet/${so1.id}`, undefined, 400)
  })
})

describe('account on hold (SAL-023)', () => {
  let holdId: string
  let holdVersion: number

  it('places a hold for company A with its reason; one per company and reason', async () => {
    const { holds } = await ok('finance', 'POST', `/parties/${A.p1}/holds`, { companyId: A.companyA, reason: 'CREDIT', words: 'Two invoices overdue by 60 days.' }, 201)
    expect(holds.onHold).toBe(true)
    expect(holds.holds[0]).toMatchObject({ inForce: true, reason: 'CREDIT', companyId: A.companyA, company: { code: expect.any(String) }, placedBy: 'Made-up finance' })
    holdId = holds.holds[0].id
    holdVersion = holds.holds[0].version
    const twin = await no('sales', 'POST', `/parties/${A.p1}/holds`, { companyId: A.companyA, reason: 'CREDIT', words: 'Again.' }, 409)
    expect(paths(twin)).toEqual(['body/reason'])
    await no('reader', 'POST', `/parties/${A.p1}/holds`, { companyId: A.companyA, reason: 'LEGAL', words: 'No.' }, 403)
    await no('buyer', 'POST', `/parties/${A.p1}/holds`, { companyId: A.companyA, reason: 'LEGAL', words: 'No.' }, 403)
    const empty = await no('finance', 'POST', `/parties/${A.p1}/holds`, { companyId: null, reason: 'LEGAL', words: '' }, 400)
    expect(empty.message).toBe('Say why the account goes on hold.')
    expect(await outbox('party.hold_placed')).toEqual([expect.objectContaining({ partyId: A.p1, holdId, companyId: A.companyA, reason: 'CREDIT' })])
  })

  it('warns on the quote; a typed order asks why (the kit); a running order still plans its shipment; the order of an accepted quote waits', async () => {
    const { quote } = await ok('sales', 'GET', `/sales/quotes/${q2.id}`)
    expect(quote.issues).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'ACCOUNT_ON_HOLD', severity: 'WARNING', message: expect.stringContaining('SEED-C1 is on hold (credit: Two invoices overdue by 60 days.)') })]))
    // B-CP-011: a typed line with its unit price is the Owner's (Sales sends no price).
    // owr-s2-ov3 (BLOCKS A16; pin moved: the preview was a 409): the hold is the preview's problem now — the kit's warning, its words as before.
    const preview = await ok('owner', 'POST', '/sales/orders/manual/preview', { companyId: A.companyA, partyId: A.p1, customerRef: 'PO-290-1', lines: manualLine() })
    const hold = preview.problems.find((problem: Json) => problem.path === 'override/ACCOUNT_ON_HOLD')
    expect(hold.message).toContain('New orders wait until it is released')
    // owr-s2-21 (pin moved: a new shipment was refused, "Shipments wait until it is released") — the Owner, 2026-11-30 13:02: a hold stops
    // only new orders and the office's Confirm; a running order goes on and ships.
    const planned = await ok('warehouse', 'POST', '/shipping/shipments', { salesOrderId: so1.id, siteId: A.siteA1 }, 201)
    expect(planned.shipment).toMatchObject({ status: 'DRAFT', salesOrderId: so1.id })
    expect(hold.message).toContain('Running orders go on.')
    expect(hold.message).not.toMatch(/shipment/i)
    // SEED-Q-0002 accepted (test data, past its guards): its order is not made while the hold is in force.
    const accepted = await one<{ billTo: Json; shipTo: Json }>(`SELECT v."billTo", v."shipTo" FROM "QuoteVersion" v JOIN "Quote" q ON q.id = v."quoteId" WHERE q."tenantId" = $1 AND q.number = 'SEED-Q-0001'`, [A.tenant])
    await force(`UPDATE "QuoteVersion" SET status = 'ACCEPTED', "billTo" = $2, "shipTo" = $3 WHERE id = $1`, [q2.versionId, accepted.billTo, accepted.shipTo])
    await force(`UPDATE "Quote" SET status = 'ACCEPTED' WHERE id = $1`, [q2.id])
    // owr-s2-ov3 (BLOCKS A16, A17; pin moved: `party/hold`): ONE 409 naming both stops of the press; without parties.hold the hold is a
    // hard stop (`check/…`) even with a reason naming it; nothing is made.
    const held = await no('sales', 'POST', '/sales/orders', { quoteVersionId: q2.versionId }, 409)
    expect(paths(held)).toEqual(['override/ACCOUNT_ON_HOLD', 'override/PO_NUMBER_REQUIRED'])
    const hard = await no('noHold', 'POST', '/sales/orders', { quoteVersionId: q2.versionId, override: { reason: 'The customer paid by phone', codes: ['ACCOUNT_ON_HOLD', 'PO_NUMBER_REQUIRED'] } }, 409)
    expect(paths(hard)).toEqual(['check/ACCOUNT_ON_HOLD'])
    const { holds } = await ok('sales', 'GET', `/parties/${A.p1}/holds`)
    expect(holds.ordersWaiting).toEqual([expect.objectContaining({ number: 'SEED-Q-0002', quoteVersionId: q2.versionId })])
  })

  it('owr-s2-ov3 (BLOCKS A16): a typed order for a held customer is made with a reason — the hold stays, the audit row says why', async () => {
    const body = { companyId: A.companyA, partyId: A.p1, customerRef: 'PO-290-OV3', lines: manualLine() }
    const asked = await no('owner', 'POST', '/sales/orders/manual', body, 409)
    expect(paths(asked)).toEqual(['override/ACCOUNT_ON_HOLD'])
    const override = { reason: 'Rush order agreed with finance', codes: ['ACCOUNT_ON_HOLD'] }
    const { order } = await ok('owner', 'POST', '/sales/orders/manual', { ...body, override }, 201)
    expect(order).toMatchObject({ partyId: A.p1, customerRef: 'PO-290-OV3' })
    const [audit] = await admin<{ after: Json; reason: string | null }>(`SELECT after, reason FROM "AuditLog" WHERE action = 'orders.makeManual' AND "recordId" = $1`, [order.id])
    expect(audit).toMatchObject({ after: { overridden: override }, reason: override.reason })
    expect((await ok('sales', 'GET', `/parties/${A.p1}/holds`)).holds.onHold).toBe(true)
  })

  // F-CT-S4 (customer terms lane, S4): why each accepted quote waits for its order.
  it('each accepted quote says why it waits; without quotes.view only the counts', async () => {
    // SEED-Q-0002 (accepted above) waits for the hold with company A first — before its missing PO number, as the order asks.
    const { holds } = await ok('sales', 'GET', `/parties/${A.p1}/holds`)
    expect(holds.ordersWaiting).toEqual([expect.objectContaining({ number: 'SEED-Q-0002', quoteVersionId: q2.versionId, companyId: A.companyA, waitsFor: 'ACCOUNT_ON_HOLD' })])
    expect(holds.ordersWaitingCount).toEqual({ onHold: 1, poNumber: 0, other: 0 })
    // A reader of customers without quotes.view: no quote number, no PO reference, no link — the counts only.
    const blind = await ok('noQuotes', 'GET', `/parties/${A.p1}/holds`)
    expect(blind.holds.ordersWaiting).toEqual([])
    expect(blind.holds.ordersWaitingCount).toEqual({ onHold: 1, poNumber: 0, other: 0 })
    expect(JSON.stringify(blind)).not.toContain('SEED-Q-0002')
    expect(JSON.stringify(blind)).not.toContain(q2.id)
    // A person of company B: neither A's quotes nor their count.
    const ofB = await ok('salesB', 'GET', `/parties/${A.p1}/holds`)
    expect(ofB.holds.ordersWaiting).toEqual([])
    expect(ofB.holds.ordersWaitingCount).toEqual({ onHold: 0, poNumber: 0, other: 0 })
  })

  it('releases the hold with words; the history stays; then the PO number its terms require is asked at confirm', async () => {
    await no('finance', 'POST', `/parties/${A.p1}/holds/${holdId}/release`, { version: holdVersion, words: '' }, 400)
    const { holds } = await ok('finance', 'POST', `/parties/${A.p1}/holds/${holdId}/release`, { version: holdVersion, words: 'Both invoices paid.' })
    expect(holds.holds.find((row: Json) => row.id === holdId)).toMatchObject({ inForce: false, releaseWords: 'Both invoices paid.', releasedBy: 'Made-up finance' })
    expect(await outbox('party.hold_released')).toEqual([expect.objectContaining({ holdId, stillOnHold: false })])
    const again = await no('finance', 'POST', `/parties/${A.p1}/holds/${holdId}/release`, { version: holdVersion + 1, words: 'Again.' }, 409)
    expect(again.message).toContain('released already')
    const { quote } = await ok('sales', 'GET', `/sales/quotes/${q2.id}`)
    expect(quote.issues.some((issue: Json) => issue.code === 'ACCOUNT_ON_HOLD')).toBe(false)
    // F-CT-S4: released, SEED-Q-0002 now waits for the PO number its terms with A require.
    const waiting = (await ok('sales', 'GET', `/parties/${A.p1}/holds`)).holds
    expect(waiting.ordersWaiting).toEqual([expect.objectContaining({ number: 'SEED-Q-0002', waitsFor: 'PO_NUMBER_REQUIRED' })])
    expect(waiting.ordersWaitingCount).toEqual({ onHold: 0, poNumber: 1, other: 0 })
    // SEED-C1 with company A needs its PO number (SAL-013): the quote had none. owr-s2-ov3 (BLOCKS A17; pin moved: a 400 at
    // `body/customerRef`): the kit's warning, passed with a reason (made without it) or answered with the number.
    const missing = await no('sales', 'POST', '/sales/orders', { quoteVersionId: q2.versionId }, 409)
    expect(paths(missing)).toEqual(['override/PO_NUMBER_REQUIRED'])
    expect(missing.message).toContain("needs its purchase order number on every order with")
    const made = await ok('sales', 'POST', '/sales/orders', { quoteVersionId: q2.versionId, customerRef: 'PO-290-77' }, 201)
    expect(made.order).toMatchObject({ customerRef: 'PO-290-77', partyId: A.p1 })
    // F-CT-S4: its order made, nothing waits.
    expect((await ok('sales', 'GET', `/parties/${A.p1}/holds`)).holds).toMatchObject({ ordersWaiting: [], ordersWaitingCount: { onHold: 0, poNumber: 0, other: 0 } })
  })

  it('a typed order without the PO number asks why at confirm (owr-s2-ov3 A17), with it taken', async () => {
    // B-CP-011: the lines carry a unit price: the Owner types them; Sales sending a price is refused (the money wall).
    // owr-s2-ov3 (BLOCKS A17; pin moved: `body/customerRef`): the kit's warning — the order is made without it with a reason.
    const preview = await ok('owner', 'POST', '/sales/orders/manual/preview', { companyId: A.companyA, partyId: A.p1, lines: manualLine() })
    expect(preview.problems.map((problem: Json) => problem.path)).toContain('override/PO_NUMBER_REQUIRED')
    const withRef = await ok('owner', 'POST', '/sales/orders/manual/preview', { companyId: A.companyA, partyId: A.p1, customerRef: 'PO-290-2', lines: manualLine() })
    expect(withRef.problems.map((problem: Json) => problem.path)).not.toContain('override/PO_NUMBER_REQUIRED')
    const override = { reason: 'The PO follows by e-mail', codes: ['PO_NUMBER_REQUIRED'] }
    const { order } = await ok('owner', 'POST', '/sales/orders/manual', { companyId: A.companyA, partyId: A.p1, lines: manualLine(), override }, 201)
    expect(order.customerRef).toBeNull()
    const [audit] = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE action = 'orders.makeManual' AND "recordId" = $1`, [order.id])
    expect(audit!.after).toMatchObject({ overridden: override })
    // A tick is enough for the missing number: no words asked, and the history says it was ticked.
    const ticked = await ok('owner', 'POST', '/sales/orders/manual', { companyId: A.companyA, partyId: A.p1, lines: manualLine(), override: { codes: ['PO_NUMBER_REQUIRED'] } }, 201)
    const [tick] = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE action = 'orders.makeManual' AND "recordId" = $1`, [ticked.order.id])
    expect(tick!.after.overridden).toEqual({ codes: ['PO_NUMBER_REQUIRED'], reason: '', ticked: ['PO_NUMBER_REQUIRED'] })
    const priced = await no('sales', 'POST', '/sales/orders/manual/preview', { companyId: A.companyA, partyId: A.p1, customerRef: 'PO-290-2', lines: manualLine() }, 403)
    expect(priced.message).toBe('This request sends money fields you may not see.')
  })
})

describe('terms per company (SAL-028, SAL-013)', () => {
  it("reads every company's terms, what is in force and where it comes from", async () => {
    // B-CP-011: the credit limit is price grain: the Owner reads it; Sales no longer does (below).
    const { terms } = await ok('owner', 'GET', `/parties/${A.p1}/company-terms`)
    expect(terms.tenantWide).toBe(true)
    const a = terms.companies.find((row: Json) => row.company.id === A.companyA)
    const b = terms.companies.find((row: Json) => row.company.id === A.companyB)
    expect(a).toMatchObject({ terms: { poNumberRequired: true, depositPct: '30', creditLimitAmount: 5_000_000, creditLimitCurrency: 'EUR' }, inForce: { poNumberRequired: true, source: { deposit: 'COMPANY' } } })
    expect(b).toMatchObject({ terms: { depositPct: '40', poNumberRequired: false }, inForce: { depositPct: '40' } })
    // Without the price grain the limit is left out.
    const blind = await ok('buyer', 'GET', `/parties/${A.p1}/company-terms`)
    expect(blind.terms.companies.find((row: Json) => row.company.id === A.companyA).terms).not.toHaveProperty('creditLimitAmount')
    const sales = await ok('sales', 'GET', `/parties/${A.p1}/company-terms`)
    expect(sales.terms.companies.find((row: Json) => row.company.id === A.companyA).terms).toMatchObject({ poNumberRequired: true, depositPct: '30' })
    expect(sales.terms.companies.find((row: Json) => row.company.id === A.companyA).terms).not.toHaveProperty('creditLimitAmount')
  })

  // F-CT-S5 (customer terms lane, S5): ONE source of the terms in force, named the same way by both reads.
  it("the terms in force name their payment terms in both languages, from the company's row or the customer's own", async () => {
    const own = (await ok('sales', 'GET', `/parties/${A.p1}/commercial-terms`)).terms
    // SEED-C1's own terms: DEP30 (seed/pricing.ts) — its name, its English name, what it means in Italian and English, its deposit.
    expect(own.paymentTerms).toMatchObject({
      code: 'DEP30',
      name: "30% all'ordine, saldo prima della spedizione",
      nameI18n: { en: '30% with the order, the balance before shipping' },
      summary: { it: expect.any(String), en: expect.any(String) },
      deposit: { sharePct: '30', days: 0 },
    })
    expect(own.paymentTerms.summary.it).not.toBe('')
    expect(own.paymentTerms.summary.en).not.toBe(own.paymentTerms.summary.it)
    const { terms } = await ok('sales', 'GET', `/parties/${A.p1}/company-terms`)
    const a = terms.companies.find((row: Json) => row.company.id === A.companyA)
    const b = terms.companies.find((row: Json) => row.company.id === A.companyB)
    // With B the row names no payment terms or list: the customer's own, the SAME object the commercial terms read gives.
    expect(b.inForce.source).toMatchObject({ paymentTerms: 'PARTY', priceList: 'PARTY' })
    expect(b.inForce.paymentTerms).toEqual(own.paymentTerms)
    expect(b.inForce.priceList).toEqual({ id: own.priceList.id, code: own.priceList.code, name: own.priceList.name })
    // With A the company's own row: its library terms, named the same way, in both languages.
    const library = await one<{ id: string; code: string; name: string; nameI18n: Json | null }>(
      `SELECT t.id::text AS id, t.code, t.name, t."nameI18n" FROM "PaymentTerms" t JOIN "PartyCompanyTerms" c ON c."paymentTermsId" = t.id WHERE c."partyId" = $1 AND c."companyId" = $2 AND c."endedAt" IS NULL`,
      [A.p1, A.companyA],
    )
    expect(a.inForce.source).toMatchObject({ paymentTerms: 'COMPANY', priceList: 'COMPANY' })
    expect(a.inForce.paymentTerms).toMatchObject({ id: library.id, code: library.code, name: library.name, nameI18n: library.nameI18n, summary: { it: expect.any(String), en: expect.any(String) } })
    expect(a.inForce.paymentTerms.summary.en).not.toBe('')
    expect(a.inForce.paymentTerms.code).toBe(a.terms.paymentTermsLabel.code)
    expect(a.inForce.priceList).toMatchObject({ id: a.terms.priceListId, code: a.terms.priceListLabel.code, name: a.terms.priceListLabel.name })
    // A person of B reads B's row only: the customer's own terms, named.
    const ofB = (await ok('salesB', 'GET', `/parties/${A.p1}/company-terms`)).terms.companies
    expect(ofB.map((row: Json) => [row.company.id, row.inForce.paymentTerms?.code])).toEqual([[A.companyB, 'DEP30']])
  })

  it('makes, changes and ends one company’s terms; a person of B changes only B’s', async () => {
    // Company A is not one salesB works for: not found for them.
    await no('salesB', 'PUT', `/parties/${A.p3}/company-terms/${A.companyA}`, { depositPct: '25' }, 404)
    await no('reader', 'PUT', `/parties/${A.p3}/company-terms/${A.companyA}`, { depositPct: '25' }, 403)
    const made = await ok('salesB', 'PUT', `/parties/${A.p3}/company-terms/${A.companyB}`, { depositPct: '25', poNumberRequired: true })
    const b = made.terms.companies.find((row: Json) => row.company.id === A.companyB)
    expect(b).toMatchObject({ terms: { depositPct: '25', poNumberRequired: true, setBy: 'Made-up salesB' }, inForce: { depositPct: '25', poNumberRequired: true } })
    const twice = await no('salesB', 'PUT', `/parties/${A.p3}/company-terms/${A.companyB}`, { depositPct: '30' }, 409)
    expect(paths(twice)).toEqual(['body/version'])
    await no('salesB', 'PUT', `/parties/${A.p3}/company-terms/${A.companyB}`, { version: b.terms.version, depositPct: '0' }, 400)
    const changed = await ok('salesB', 'PUT', `/parties/${A.p3}/company-terms/${A.companyB}`, { version: b.terms.version, poNumberRequired: false })
    const after = changed.terms.companies.find((row: Json) => row.company.id === A.companyB)
    expect(after.terms).toMatchObject({ depositPct: '25', poNumberRequired: false })
    const ended = await ok('salesB', 'POST', `/parties/${A.p3}/company-terms/${A.companyB}/end`, { version: after.terms.version })
    const back = ended.terms.companies.find((row: Json) => row.company.id === A.companyB)
    expect(back).toMatchObject({ terms: null, inForce: { poNumberRequired: false, source: { deposit: 'PARTY' } } })
    expect(back.history[0]).toMatchObject({ endedBy: 'Made-up salesB' })
    // SEED-C1's terms with A carry its credit limit (B-W2b-304's): ended only by clearing the fields.
    const { terms } = await ok('sales', 'GET', `/parties/${A.p1}/company-terms`)
    const limited = await no('sales', 'POST', `/parties/${A.p1}/company-terms/${A.companyA}/end`, { version: terms.companies.find((row: Json) => row.company.id === A.companyA).terms.version }, 409)
    expect(limited.message).toContain('credit limit')
    expect((await outbox('party.company_terms_changed')).map((payload) => payload.change)).toEqual(['SET', 'SET', 'ENDED'])
  })

  it("a new quote of company B takes the customer's terms with B (deposit 40 %, not its own 30 %)", async () => {
    const { quote } = await ok('sales', 'POST', '/sales/quotes', { companyId: A.companyB, partyId: A.p1, customerRef: 'RFQ-290-B' }, 201)
    expect(Number(quote.current.depositPct)).toBe(40)
    const inA = await ok('sales', 'POST', '/sales/quotes', { companyId: A.companyA, partyId: A.p1, customerRef: 'RFQ-290-A' }, 201)
    expect(Number(inA.quote.current.depositPct)).toBe(30)
  })

  // F-CT-S3 (customer terms lane, S3): each read says what its reader may change, so a screen hides what the server refuses.
  it("a person of company B reads mayChange false on A's rule, hold and terms, true on B's", async () => {
    // A made-up customer of company B only, beside SEED-C1 (a customer of every company: changed only by a role over every company).
    const onlyB = newId()
    await admin(`INSERT INTO "Party" (id, "tenantId", "companyId", code, kind, "legalName", roles, status) VALUES ($1, $2, $3, $4, 'ORGANISATION', 'Made-up Customer of B S.r.l.', '{CUSTOMER}', 'ACTIVE')`, [onlyB, A.tenant, A.companyB, `CT-B-${run}`.toUpperCase()])

    // Commercial terms (the read and the PATCH's answer).
    const termsOf = async (session: string, partyId: string): Promise<Json> => (await ok(session, 'GET', `/parties/${partyId}/commercial-terms`)).terms
    expect((await termsOf('sales', A.p1)).mayChange).toBe(true)
    expect((await termsOf('salesB', A.p1)).mayChange).toBe(false)
    expect((await termsOf('reader', onlyB)).mayChange).toBe(false)
    const own = await termsOf('salesB', onlyB)
    expect(own.mayChange).toBe(true)
    const patched = await ok('salesB', 'PATCH', `/parties/${onlyB}/commercial-terms`, { version: own.version, incoterm: 'EXW' })
    expect(patched.terms).toMatchObject({ incoterm: 'EXW', mayChange: true })
    await no('salesB', 'PATCH', `/parties/${A.p1}/commercial-terms`, { version: (await termsOf('salesB', A.p1)).version, incoterm: 'EXW' }, 403)
    // Terms per company: a person of B reads B's row only, and may change it.
    const perCompany = (await ok('salesB', 'GET', `/parties/${A.p1}/company-terms`)).terms.companies
    expect(perCompany.map((row: Json) => [row.company.id, row.mayChange])).toEqual([[A.companyB, true]])

    // Requirements: A's rule is not even read by a person of B; every company's rule is read, not changed; B's is changed.
    const ruleA = (await ok('sales', 'POST', `/parties/${A.p1}/requirements`, { companyId: A.companyA, kind: 'OTHER', words: 'A rule with company A (made up).', appliesAt: ['ORDER'] }, 201)).requirementId
    const ruleB = (await ok('salesB', 'POST', `/parties/${A.p1}/requirements`, { companyId: A.companyB, kind: 'OTHER', words: 'A rule with company B (made up).', appliesAt: ['ORDER'] }, 201)).requirementId
    const rulesOf = async (session: string): Promise<Json> => (await ok(session, 'GET', `/parties/${A.p1}/requirements`)).requirements
    const ruleIn = (read: Json, ruleId: string): Json | undefined => read.inForce.find((row: Json) => row.id === ruleId)
    const forB = await rulesOf('salesB')
    expect(forB.mayAdd).toBe(true)
    expect(ruleIn(forB, ruleB)).toMatchObject({ mayChange: true })
    expect(ruleIn(forB, ruleA)).toBeUndefined()
    const everyCompany = forB.inForce.filter((row: Json) => row.companyId === null)
    expect(everyCompany.length).toBeGreaterThan(0)
    expect(everyCompany.every((row: Json) => row.mayChange === false)).toBe(true)
    const forAll = await rulesOf('sales')
    expect(forAll.mayAdd).toBe(true)
    expect([ruleIn(forAll, ruleA)?.mayChange, ruleIn(forAll, ruleB)?.mayChange]).toEqual([true, true])
    expect(forAll.ended.length).toBeGreaterThan(0)
    expect(forAll.ended.every((row: Json) => row.mayChange === false)).toBe(true)
    const forReader = await rulesOf('reader')
    expect(forReader.mayAdd).toBe(false)
    expect([...forReader.inForce, ...forReader.ended].every((row: Json) => row.mayChange === false)).toBe(true)
    // The record's read shares the rule's view: SEED-SO-0001 (company A) says the same for the same reader.
    const onOrder = await ok('sales', 'GET', `/parties/requirements/for/SalesOrder/${so1.id}`)
    expect(onOrder.stages[0].requirements.find((row: Json) => row.id === ruleA)).toMatchObject({ mayChange: true })
    // The server refuses what the flag hides.
    await no('salesB', 'POST', `/parties/${A.p1}/requirements/${everyCompany[0].id}/end`, { version: everyCompany[0].version, reason: 'No.' }, 403)

    // Holds: one of every company, one with B; A's (the released CREDIT hold) is not read by a person of B.
    const holdsOf = async (session: string): Promise<Json> => (await ok(session, 'GET', `/parties/${A.p1}/holds`)).holds
    const holdIn = (read: Json, holdId: string): Json | undefined => read.holds.find((row: Json) => row.id === holdId)
    const everyHold = (await ok('finance', 'POST', `/parties/${A.p1}/holds`, { companyId: null, reason: 'OTHER', words: 'A hold of every company (made up).' }, 201)).holds.holds.find((row: Json) => row.inForce && row.companyId === null).id
    const holdB = (await ok('salesB', 'POST', `/parties/${A.p1}/holds`, { companyId: A.companyB, reason: 'DATA_MISSING', words: 'A hold with company B (made up).' }, 201)).holds.holds.find((row: Json) => row.inForce && row.companyId === A.companyB).id
    const heldB = await holdsOf('salesB')
    expect(heldB.mayPlace).toBe(true)
    expect([holdIn(heldB, everyHold)?.mayRelease, holdIn(heldB, holdB)?.mayRelease]).toEqual([false, true])
    expect(heldB.holds.some((row: Json) => row.companyId === A.companyA)).toBe(false)
    const heldAll = await holdsOf('finance')
    expect([holdIn(heldAll, everyHold)?.mayRelease, holdIn(heldAll, holdB)?.mayRelease]).toEqual([true, true])
    expect(heldAll.holds.filter((row: Json) => !row.inForce).length).toBeGreaterThan(0)
    expect(heldAll.holds.filter((row: Json) => !row.inForce).every((row: Json) => row.mayRelease === false)).toBe(true)
    const heldReader = await holdsOf('reader')
    expect(heldReader.mayPlace).toBe(false)
    expect(heldReader.holds.every((row: Json) => row.mayRelease === false)).toBe(true)
    await no('salesB', 'POST', `/parties/${A.p1}/holds/${everyHold}/release`, { version: holdIn(heldB, everyHold)!.version, words: 'No.' }, 403)

    // Test data out again: the holds released, the two rules ended (the tests after this one read SEED-C1 as before).
    for (const holdId of [everyHold, holdB]) await ok('finance', 'POST', `/parties/${A.p1}/holds/${holdId}/release`, { version: holdIn(heldAll, holdId)!.version, words: 'Test data (made up).' })
    for (const ruleId of [ruleA, ruleB]) await ok('sales', 'POST', `/parties/${A.p1}/requirements/${ruleId}/end`, { version: ruleIn(forAll, ruleId)!.version, reason: 'Test data (made up).' })
  })
})

describe("contacts' personal data (SAL-022)", () => {
  const buyer = () => id('party-contact:P1:buyer')
  const p3Buyer = () => id('party-contact:P3:buyer')

  it('lists every contact with its lawful basis; the erased one stays blank', async () => {
    const { privacy } = await ok('sales', 'GET', `/parties/${A.p1}/contacts/privacy`)
    const byId = new Map(privacy.contacts.map((row: Json) => [row.id, row]))
    expect(byId.get(buyer())).toMatchObject({ lawfulBasis: 'CONTRACT', erased: false, basisWords: { article: 'GDPR art. 6(1)(b)' } })
    expect(privacy.contacts.find((row: Json) => row.erased)).toMatchObject({ name: 'Erased contact', status: 'ARCHIVED' })
  })

  it('records a consent with when and how, then the withdrawal once', async () => {
    const before = (await ok('sales', 'GET', `/parties/${A.p1}/contacts/privacy`)).privacy.contacts.find((row: Json) => row.id === buyer())
    const missing = await no('sales', 'PUT', `/parties/${A.p1}/contacts/${buyer()}/lawful-basis`, { version: before.version, lawfulBasis: 'CONSENT' }, 400)
    expect(paths(missing)).toContain('body/consentAt')
    const set = await ok('sales', 'PUT', `/parties/${A.p1}/contacts/${buyer()}/lawful-basis`, { version: before.version, lawfulBasis: 'CONSENT', consentAt: '2026-11-01T09:00:00.000Z', consentSource: 'Signed form at the fair (made up)' })
    const row = set.privacy.contacts.find((entry: Json) => entry.id === buyer())
    expect(row).toMatchObject({ lawfulBasis: 'CONSENT', consentSource: 'Signed form at the fair (made up)', consentAt: '2026-11-01T09:00:00.000Z' })
    const objected = await ok('sales', 'POST', `/parties/${A.p1}/contacts/${buyer()}/objection`, { version: row.version, words: 'Withdrawn by mail (made up).' })
    const after = objected.privacy.contacts.find((entry: Json) => entry.id === buyer())
    expect(after.objectedAt).not.toBeNull()
    await no('sales', 'POST', `/parties/${A.p1}/contacts/${buyer()}/objection`, { version: after.version, words: 'Again.' }, 409)
    await no('reader', 'PUT', `/parties/${A.p1}/contacts/${buyer()}/lawful-basis`, { version: after.version, lawfulBasis: 'CONTRACT' }, 403)
    expect((await outbox('party.contact_privacy_changed')).map((payload) => payload.change).slice(0, 2)).toEqual(['BASIS', 'OBJECTED'])
  })

  it('gives the access copy of what we hold, and records that it was given (never its content)', async () => {
    const { copy } = await ok('sales', 'POST', `/parties/${A.p1}/contacts/${buyer()}/access-copy`, { words: 'Asked by mail on 10 Nov (made up).' }, 201)
    expect(copy.person).toMatchObject({ email: 'buyer.p1@example.com', name: 'Seed Buyer One' })
    expect(copy.processing).toMatchObject({ lawfulBasis: 'CONSENT', organisation: { code: 'SEED-C1' } })
    expect(copy.records.quotes.map((row: Json) => row.number)).toContain('SEED-Q-0001')
    expect(copy.changes.map((row: Json) => row.action)).toEqual(expect.arrayContaining(['parties.setLawfulBasis', 'parties.recordObjection']))
    const audit = await one<Json>(`SELECT reason, after FROM "AuditLog" WHERE "tenantId" = $1 AND action = 'parties.accessCopy' AND "recordId" = $2`, [A.tenant, buyer()])
    expect(audit.reason).toBe('Asked by mail on 10 Nov (made up).')
    expect(JSON.stringify(audit.after)).not.toContain('buyer.p1@example.com')
  })

  it('erases a contact only with a fresh code, refuses while a portal user signs in with its e-mail, keeps the row blank', async () => {
    h.clock.set(new Date(Date.now() - 4 * 60_000))
    const user = await addUser(h, TENANT, { email: `w2b290-eraser-${run}@example.com`, role: 'finance' })
    const browser = new Browser(h.app)
    const signed = await browser.signIn(TENANT.slug, user.email, user.password)
    expect(signed.body.status).toBe('signed_in')
    const secret = await enrolTotp(h, browser)
    const send = (url: string, body: unknown) => browser.send('POST', url, body, { headers: { 'idempotency-key': freshKey() } })
    const first = (await ok('finance', 'GET', `/parties/${A.p3}/contacts/privacy`)).privacy.contacts.find((row: Json) => row.id === p3Buyer())
    // A recorded basis first (an audit row the erasure keeps).
    const current = (await ok('sales', 'PUT', `/parties/${A.p3}/contacts/${p3Buyer()}/lawful-basis`, { version: first.version, lawfulBasis: 'CONTRACT' })).privacy.contacts.find((row: Json) => row.id === p3Buyer())
    // Without a fresh code: refused.
    const unsigned = await send(`/parties/${A.p3}/contacts/${p3Buyer()}/erase`, { version: current.version, words: 'Erasure asked by letter (made up).' })
    expect(unsigned.status, JSON.stringify(unsigned.body)).toBe(403)
    await stepUp(h, browser, secret)
    // A contact whose e-mail a portal user signs in with: end that access first.
    const portal = await ok('sales', 'POST', `/parties/${A.p1}/contacts`, { name: 'Made-up Portal Person', email: `buyer.portal.${NS}@example.com`, roles: [] }, 201)
    const portalContact = (portal.party.contacts as Json[]).find((row) => row.email === `buyer.portal.${NS}@example.com`)!
    const busy = await send(`/parties/${A.p1}/contacts/${portalContact.id}/erase`, { version: portalContact.version, words: 'Asked (made up).' })
    expect(busy.status, JSON.stringify(busy.body)).toBe(409)
    expect((busy.body as Json).error.issues[0].path).toBe('privacy/PORTAL_USER')
    const erased = await send(`/parties/${A.p3}/contacts/${p3Buyer()}/erase`, { version: current.version, words: 'Erasure asked by letter (made up).' })
    expect(erased.status, JSON.stringify(erased.body)).toBe(200)
    const answer = erased.body as Json
    expect(answer.privacy.contacts.find((row: Json) => row.id === p3Buyer())).toMatchObject({ erased: true, name: 'Erased contact', status: 'ARCHIVED' })
    expect(answer.kept.map((entry: Json) => entry.kind)).toContain('auditRows')
    const row = await one<Json>(`SELECT name, email, phone, status::text AS status, "erasedById", version FROM "PartyContact" WHERE id = $1`, [p3Buyer()])
    expect(row).toMatchObject({ name: '', email: null, phone: null, status: 'ARCHIVED', erasedById: user.id })
    const audit = await one<Json>(`SELECT before, after FROM "AuditLog" WHERE "tenantId" = $1 AND action = 'parties.eraseContact'`, [A.tenant])
    expect(JSON.stringify(audit)).not.toContain('buyer.p3@example.com')
    // Afterwards: no copy to give, no new basis, and W1's contact PATCH answers in words.
    await no('sales', 'POST', `/parties/${A.p3}/contacts/${p3Buyer()}/access-copy`, { words: 'Again (made up).' }, 409)
    const patched = await no('sales', 'PATCH', `/parties/${A.p3}/contacts/${p3Buyer()}`, { version: row.version, name: 'Back again', roles: [] }, 409)
    expect(paths(patched)).toEqual(['privacy/CONTACT_ERASED'])
    // F-CA-S2 (ca-s S.2; R-B4): an Edit without a name and a Restore are refused in the same words, before any other rule
    // (no "The contact is not valid." for the blank name), and nothing changes.
    const edited = await no('sales', 'PATCH', `/parties/${A.p3}/contacts/${p3Buyer()}`, { version: row.version, roles: ['ORDERS'] }, 409)
    expect(paths(edited)).toEqual(['privacy/CONTACT_ERASED'])
    expect(edited.message).toContain('This contact was erased on request')
    const restored = await no('sales', 'PATCH', `/parties/${A.p3}/contacts/${p3Buyer()}`, { version: row.version, status: 'ACTIVE' }, 409)
    expect(paths(restored)).toEqual(['privacy/CONTACT_ERASED'])
    expect(await one<Json>(`SELECT name, status::text AS status, version FROM "PartyContact" WHERE id = $1`, [p3Buyer()])).toMatchObject({ name: '', status: 'ARCHIVED', version: row.version })
    // F-CA-S2 end
    await no('sales', 'PUT', `/parties/${A.p3}/contacts/${p3Buyer()}/lawful-basis`, { version: row.version, lawfulBasis: 'CONSENT' }, 409)
    // sales holds parties.privacy, not parties.erase.
    await no('sales', 'POST', `/parties/${A.p1}/contacts/${buyer()}/erase`, { version: 1, words: 'No.' }, 403)
    expect(await outbox('party.contact_erased')).toEqual([{ partyId: A.p3, code: 'SEED-C2', contactId: p3Buyer() }])
  })

  // ── F-CA-S1 (ca-s S.1; R-W1, R-W3 — the brand wall): one address, two customers ──
  it("the access copy and the erase count read only this customer's mails", async () => {
    const agent = `agent.${run}@example.com`
    const contactOf = (answer: Json): Json => (answer.party.contacts as Json[]).find((row) => row.email === agent)!
    // The same made-up agent is a contact of customer A (SEED-C1) and of customer B (SEED-C2).
    const inA = contactOf(await ok('sales', 'POST', `/parties/${A.p1}/contacts`, { name: 'Made-up Agent', email: agent, roles: [] }, 201))
    const inB = contactOf(await ok('sales', 'POST', `/parties/${A.p3}/contacts`, { name: 'Made-up Agent', email: agent, roles: [] }, 201))
    // A's thread (the seeds' quote of A) and a thread of B (made from it past the guards: B's party, its own record and token).
    const threadA = id('threads:quote:Q1')
    expect(await one<Json>(`SELECT "partyId" FROM "Thread" WHERE id = $1`, [threadA])).toEqual({ partyId: A.p1 })
    const threadB = newId()
    const token = Array.from(randomBytes(26), (byte) => 'abcdefghijklmnopqrstuvwxyz234567'[byte % 32]).join('')
    await force(`INSERT INTO "Thread" (id, "tenantId", "companyId", "partyId", "recordType", "recordId", "replyToken") SELECT $1, "tenantId", "companyId", $2, "recordType", $3, $4 FROM "Thread" WHERE id = $5`, [threadB, A.p3, newId(), token, threadA])
    /** A copy of a seeded received mail, from the agent, matched to `partyId` (and the contact, or its domain alone). */
    const received = async (subject: string, partyId: string, contactId: string | null): Promise<void> => {
      const source = await one<{ id: string }>(`SELECT id FROM "InboundEmail" WHERE "tenantId" = $1 ORDER BY id LIMIT 1`, [A.tenant])
      await admin(`CREATE TEMP TABLE _ca_in AS SELECT * FROM "InboundEmail" WHERE id = $1`, [source.id])
      try {
        await admin(
          `UPDATE _ca_in SET id = $1, "sesMessageId" = $2, "emailMessageId" = NULL, "fromAddress" = $3, subject = $4, "senderPartyId" = $5, "senderContactId" = $6,
             "threadId" = NULL, "messageId" = NULL, "matchedBy" = NULL, status = 'RECEIVED', "heldReason" = NULL, "rejectReason" = NULL, "receivedAt" = now()`,
          [newId(), `ca-s-${newId()}`, agent, subject, partyId, contactId],
        )
        await force(`INSERT INTO "InboundEmail" SELECT * FROM _ca_in`)
      } finally {
        await admin('DROP TABLE IF EXISTS _ca_in')
      }
    }
    /** A copy of a seeded outbound mail, to the agent, on `threadId` (its record's mail). */
    const sent = async (subject: string, threadId: string): Promise<void> => {
      const source = await one<{ id: string }>(`SELECT id FROM "EmailOutbound" WHERE "tenantId" = $1 ORDER BY id LIMIT 1`, [A.tenant])
      const outboundId = newId()
      await admin(`CREATE TEMP TABLE _ca_out AS SELECT * FROM "EmailOutbound" WHERE id = $1`, [source.id])
      try {
        await admin(
          `UPDATE _ca_out SET id = $1, "emailMessageId" = $2, "sesMessageId" = NULL, "threadId" = $3, "messageId" = NULL, "recordType" = 'Quote',
             "recordId" = (SELECT "recordId" FROM "Thread" WHERE id = $3), "to" = ARRAY[$4::text], cc = '{}', bcc = '{}', subject = $5, "queuedAt" = now()`,
          [outboundId, `<${outboundId}@example.com>`, threadId, agent, subject],
        )
        await force(`INSERT INTO "EmailOutbound" SELECT * FROM _ca_out`)
      } finally {
        await admin('DROP TABLE IF EXISTS _ca_out')
      }
    }
    await received('Made-up mail to A from its contact', A.p1, inA.id)
    await received('Made-up mail to A from its domain', A.p1, null)
    await received('Made-up mail to B', A.p3, inB.id)
    await sent("Made-up answer on A's thread", threadA)
    await sent("Made-up answer on B's thread", threadB)
    const words = { words: 'Asked by mail (made up).' }
    const mailsOf = (copy: Json) => ({ received: copy.mailsReceived.map((row: Json) => row.subject).sort(), sent: copy.mailsSent.map((row: Json) => row.subject).sort() })
    // A's copy holds A's mails only; B's copy holds B's only (the same address in both).
    const ofA = (await ok('sales', 'POST', `/parties/${A.p1}/contacts/${inA.id}/access-copy`, words, 201)).copy
    expect(mailsOf(ofA)).toEqual({ received: ['Made-up mail to A from its contact', 'Made-up mail to A from its domain'], sent: ["Made-up answer on A's thread"] })
    const ofB = (await ok('sales', 'POST', `/parties/${A.p3}/contacts/${inB.id}/access-copy`, words, 201)).copy
    expect(mailsOf(ofB)).toEqual({ received: ['Made-up mail to B'], sent: ["Made-up answer on B's thread"] })
    // A person limited to A gets A's copy whole, and nothing of B (not found, as an unknown customer).
    SESSIONS.limitedA = { audience: 'office', tenantId: A.tenant, actorId: ACTORS.sales!, grants: grantsOf('sales').map((grant) => ({ ...grant, parties: [A.p1] })) }
    const limited = (await ok('limitedA', 'POST', `/parties/${A.p1}/contacts/${inA.id}/access-copy`, words, 201)).copy
    expect(mailsOf(limited)).toEqual(mailsOf(ofA))
    await no('limitedA', 'POST', `/parties/${A.p3}/contacts/${inB.id}/access-copy`, words, 404)
    // The erase of B's contact counts what stays of B's mails: its one, never A's two (the same address).
    h.clock.set(new Date(Date.now() - 4 * 60_000))
    const user = await addUser(h, TENANT, { email: `w2b290-ca-eraser-${run}@example.com`, role: 'finance' })
    const browser = new Browser(h.app)
    expect((await browser.signIn(TENANT.slug, user.email, user.password)).body.status).toBe('signed_in')
    const secret = await enrolTotp(h, browser)
    await stepUp(h, browser, secret)
    const current = (await ok('finance', 'GET', `/parties/${A.p3}/contacts/privacy`)).privacy.contacts.find((row: Json) => row.id === inB.id)
    const erased = await browser.send('POST', `/parties/${A.p3}/contacts/${inB.id}/erase`, { version: current.version, words: 'Erasure asked by letter (made up).' }, { headers: { 'idempotency-key': freshKey() } })
    expect(erased.status, JSON.stringify(erased.body)).toBe(200)
    expect((erased.body as Json).kept.find((entry: Json) => entry.kind === 'inboundMails')).toMatchObject({ count: 1 })
  })
  // ── F-CA-S1 end ──
})

describe('riders under a team (SAL-021)', () => {
  it("lists the team's riders and puts a new rider (a person) under it; refuses an organisation as rider and a person as team", async () => {
    const { riders } = await ok('sales', 'GET', `/parties/${A.p1}/riders`)
    expect(riders.kind).toBe('ORGANISATION')
    expect(riders.riders.map((row: Json) => row.code)).toContain('SEED-R2')
    const rider = (await ok('sales', 'POST', '/parties', { code: `R290${run}`.toUpperCase().slice(0, 20), kind: 'PERSON', legalName: 'Made-up Rider 290', roles: ['CUSTOMER'], country: 'IT', currency: 'EUR', language: 'it' }, 201)).party
    const put = await ok('sales', 'PUT', `/parties/${rider.id}/team`, { version: rider.version, teamPartyId: A.p1 })
    expect(put.riders.team).toMatchObject({ id: A.p1, code: 'SEED-C1' })
    expect((await ok('sales', 'GET', `/parties/${A.p1}/riders`)).riders.riders.map((row: Json) => row.id)).toContain(rider.id)
    const r2 = await one<{ id: string; version: number }>(`SELECT id, version FROM "Party" WHERE "tenantId" = $1 AND code = 'SEED-R2'`, [A.tenant])
    const asTeam = await no('sales', 'PUT', `/parties/${rider.id}/team`, { version: put.riders.version, teamPartyId: r2.id }, 400)
    expect(asTeam.message).toContain('a rider rides for a team or dealer')
    const orgAsRider = await no('sales', 'PUT', `/parties/${A.p3}/team`, { version: 1, teamPartyId: A.p1 }, 400)
    expect(orgAsRider.message).toContain('only a person rides for a team')
    const off = await ok('sales', 'PUT', `/parties/${rider.id}/team`, { version: put.riders.version, teamPartyId: null })
    expect(off.riders.team).toBeNull()
    expect(await outbox('party.team_changed')).toEqual([
      expect.objectContaining({ partyId: rider.id, teamPartyId: A.p1, previousTeamPartyId: null }),
      expect.objectContaining({ partyId: rider.id, teamPartyId: null, previousTeamPartyId: A.p1 }),
    ])
  })

  // ── F-CA-S4 (ca-s S.4; R-B10 — body data) ──
  it('a reader without the measurements right reads no profile count on riders', async () => {
    const counted = (await ok('sales', 'GET', `/parties/${A.p1}/riders`)).riders.riders as Json[]
    expect(counted.length).toBeGreaterThan(0)
    for (const row of counted) expect(typeof row.measurementProfiles).toBe('number')
    const withheld = (await ok('noMeasurements', 'GET', `/parties/${A.p1}/riders`)).riders.riders as Json[]
    // The same riders (names and codes: parties.view), never how many profiles each one has.
    expect(withheld.map((row) => row.id)).toEqual(counted.map((row) => row.id))
    expect(withheld.map((row) => row.measurementProfiles)).toEqual(withheld.map(() => null))
  })
  // ── F-CA-S4 end ──
})

// ── F-CA-S5 (ca-s S.5; Owner decision D3, 2026-11-24): the usage read of the People & addresses tab ──
describe('the usage read of a customer (ca-s S.5)', () => {
  const usage = async (session: string, partyId: string): Promise<Json> => ok(session, 'GET', `/parties/${partyId}/usage`)
  const contactUse = (answer: Json, contactId: string): Json | undefined => (answer.contacts as Json[]).find((row) => row.contactId === contactId)
  const addressUse = (answer: Json, addressId: string): Json | undefined => (answer.addresses as Json[]).find((row) => row.addressId === addressId)
  const ownIds = (partyId: string) =>
    one<{ contacts: string[]; addresses: string[] }>(`SELECT ARRAY(SELECT id::text FROM "PartyContact" WHERE "partyId" = $1) AS contacts, ARRAY(SELECT id::text FROM "PartyAddress" WHERE "partyId" = $1) AS addresses`, [partyId])
  const timeless = (answer: Json): Json => ({ ...answer, asOf: null })

  it("the usage read counts only this customer's records", async () => {
    const a = await usage('sales', A.p1)
    expect(Object.keys(a).sort()).toEqual(['addresses', 'asOf', 'contacts', 'partyId'])
    expect(a.partyId).toBe(A.p1)
    expect(Number.isNaN(Date.parse(a.asOf))).toBe(false)
    // Every row is one of A's own contacts or addresses, with counts and dates only (no name, subject, amount or record id).
    const own = await ownIds(A.p1)
    expect(a.contacts.length + a.addresses.length).toBeGreaterThan(0)
    for (const row of a.contacts as Json[]) {
      expect(own.contacts).toContain(row.contactId)
      expect(Object.keys(row).sort()).toEqual(['contactId', 'lastMailInAt', 'lastQuoteAt', 'openComplaints', 'openQuotes', 'openReturns', 'openServiceCases'])
    }
    for (const row of a.addresses as Json[]) {
      expect(own.addresses).toContain(row.addressId)
      expect(Object.keys(row).sort()).toEqual(['addressId', 'draftQuoteVersions', 'openChangeRequests', 'openPortalRequests', 'openSampleShipments', 'preparedShipments'])
    }
    const b = await usage('sales', A.p3)
    const ownB = await ownIds(A.p3)
    for (const row of b.contacts as Json[]) expect(ownB.contacts).toContain(row.contactId)
    for (const row of b.addresses as Json[]) expect(ownB.addresses).toContain(row.addressId)
    // A new quote of B (its DRAFT version names B's office as bill-to AND ship-to: one version, counted once) moves B's
    // answer, never A's.
    const officeB = id('party-address:P3:office')
    await ok('sales', 'POST', '/sales/quotes', { companyId: A.companyA, partyId: A.p3, customerRef: 'RFQ-CA-S5-B' }, 201)
    expect(addressUse(await usage('sales', A.p3), officeB)?.draftQuoteVersions).toBe((addressUse(b, officeB)?.draftQuoteVersions ?? 0) + 1)
    expect(timeless(await usage('sales', A.p1))).toEqual(timeless(a))
    // A person limited to A reads A's answer whole; B is not found, in the words of an unknown customer; no parties.view: 403.
    SESSIONS.usageA = { audience: 'office', tenantId: A.tenant, actorId: ACTORS.sales!, grants: grantsOf('sales').map((grant) => ({ ...grant, parties: [A.p1] })) }
    expect(timeless(await usage('usageA', A.p1))).toEqual(timeless(a))
    const hidden = await no('usageA', 'GET', `/parties/${A.p3}/usage`, undefined, 404)
    expect(hidden.message).toBe((await no('usageA', 'GET', `/parties/${newId()}/usage`, undefined, 404)).message)
    await no('noParties', 'GET', `/parties/${A.p1}/usage`, undefined, 403)
  })

  it('one count per kind: a DRAFT quote version naming the address is 1, a SENT one 0; a PACKED shipment 1, a SHIPPED one 0', async () => {
    const email = `usage.${run}@example.com`
    const contact = ((await ok('sales', 'POST', `/parties/${A.p1}/contacts`, { name: 'Made-up Usage Buyer', email, roles: [] }, 201)).party.contacts as Json[]).find((row) => row.email === email)!
    const label = `Usage ${run}`
    const address = ((await ok('sales', 'POST', `/parties/${A.p1}/addresses`, { kinds: ['SHIP_TO'], name: label, line1: 'Via Esempio 99', postalCode: '00000', city: 'Seedville', province: 'MI', country: 'IT' }, 201)).party.addresses as Json[]).find((row) => row.name === label)!
    // Nothing names them yet: no row (never a row of zeros).
    let answer = await usage('sales', A.p1)
    expect([contactUse(answer, contact.id), addressUse(answer, address.id)]).toEqual([undefined, undefined])
    // A quote of the contact whose DRAFT version ships to the address: one open quote, one draft version.
    const { quote } = await ok('sales', 'POST', '/sales/quotes', { companyId: A.companyA, partyId: A.p1, contactId: contact.id, customerRef: 'RFQ-CA-S5-A' }, 201)
    await force(`UPDATE "QuoteVersion" SET "shipToAddressId" = $2 WHERE id = $1`, [quote.current.id, address.id])
    answer = await usage('sales', A.p1)
    expect(contactUse(answer, contact.id)).toEqual({ contactId: contact.id, openQuotes: 1, lastQuoteAt: expect.any(String), openReturns: 0, openComplaints: 0, openServiceCases: 0, lastMailInAt: null })
    expect(addressUse(answer, address.id)).toEqual({ addressId: address.id, draftQuoteVersions: 1, preparedShipments: 0, openSampleShipments: 0, openPortalRequests: 0, openChangeRequests: 0 })
    // SENT: the version holds its own copy of the address now (0: no row); a sent quote is still open.
    await force(`UPDATE "QuoteVersion" SET status = 'SENT' WHERE id = $1`, [quote.current.id])
    await force(`UPDATE "Quote" SET status = 'SENT' WHERE id = $1`, [quote.id])
    answer = await usage('sales', A.p1)
    expect(addressUse(answer, address.id)).toBeUndefined()
    expect(contactUse(answer, contact.id)).toMatchObject({ openQuotes: 1 })
    // Cancelled: no open quote; the row stays for the last quote's day.
    await force(`UPDATE "Quote" SET status = 'CANCELLED' WHERE id = $1`, [quote.id])
    answer = await usage('sales', A.p1)
    expect(contactUse(answer, contact.id)).toMatchObject({ openQuotes: 0, lastQuoteAt: expect.any(String) })
    // A PACKED shipment to the address: 1; once SHIPPED: 0 (a copy of a seeded shipment of A, past the guards).
    const source = await one<{ id: string }>(`SELECT id FROM "Shipment" WHERE "tenantId" = $1 AND "partyId" = $2 ORDER BY id LIMIT 1`, [A.tenant, A.p1])
    expect(source, 'a seeded shipment of A').toBeTruthy()
    const shipmentId = newId()
    await admin(`CREATE TEMP TABLE _ca_ship AS SELECT * FROM "Shipment" WHERE id = $1`, [source.id])
    try {
      await admin(`UPDATE _ca_ship SET id = $1, number = $2, "shipToAddressId" = $3, status = 'PACKED', "externalDdtNumber" = NULL, "externalDdtDate" = NULL, "splitFromId" = NULL, "manifestId" = NULL`, [shipmentId, `CA-S5-${run}`, address.id])
      await force(`INSERT INTO "Shipment" SELECT * FROM _ca_ship`)
    } finally {
      await admin('DROP TABLE IF EXISTS _ca_ship')
    }
    answer = await usage('sales', A.p1)
    expect(addressUse(answer, address.id)).toMatchObject({ preparedShipments: 1, draftQuoteVersions: 0 })
    await force(`UPDATE "Shipment" SET status = 'SHIPPED' WHERE id = $1`, [shipmentId])
    answer = await usage('sales', A.p1)
    expect(addressUse(answer, address.id)).toBeUndefined()
  })
})
// ── F-CA-S5 end ──

// owr-s2-ov3 (design/finish-audit-2026-12-03 BLOCKS A15; the override kit): a blocked or archived customer's typed order asks why — one
// who may lift a block (parties.block) passes it and the block stays; one who may reactivate (parties.manage) passes an archive and the
// customer is made active again in the same command (its own audit row and event). Last in the file: P1 ends ACTIVE as it began.
describe('owr-s2-ov3: an order for a blocked or archived customer, with a reason (BLOCKS A15)', () => {
  const body = () => ({ companyId: A.companyA, partyId: A.p1, customerRef: 'PO-OV3-A15', lines: manualLine() })
  const codesOf = (error: Json): string[] => paths(error).map((path) => path.slice(path.indexOf('/') + 1))

  it('blocked: the 409 names PARTY_BLOCKED; without parties.block it is a hard stop; with the reason the order is made, the block stays', async () => {
    const { party } = await ok('finance', 'GET', `/parties/${A.p1}`)
    await ok('finance', 'POST', `/parties/${A.p1}/block`, { version: party.version, reason: 'Made-up: a disputed delivery.' })
    const asked = await no('owner', 'POST', '/sales/orders/manual', body(), 409)
    expect(paths(asked)).toContain('override/PARTY_BLOCKED')
    expect(asked.message).toBe(`${party.legalName} is blocked: no order is taken from it until it is active again.`)
    // Sales may not lift a block: its preview says it as a stop it cannot pass (the price is the list's: no price key).
    const seen = await ok('sales', 'POST', '/sales/orders/manual/preview', { ...body(), lines: [{ styleId: jacketStyleId, colourwayId: LINE.colourwayId, sizes: [{ size: LINE.size, quantity: 1 }] }] })
    expect(seen.problems.map((problem: Json) => problem.path)).toContain('check/PARTY_BLOCKED')
    const override = { reason: 'Made-up: paid in advance, finance agrees', codes: codesOf(asked) }
    const { order } = await ok('owner', 'POST', '/sales/orders/manual', { ...body(), override }, 201)
    expect(order.partyId).toBe(A.p1)
    expect((await ok('finance', 'GET', `/parties/${A.p1}`)).party.status).toBe('BLOCKED')
    const [audit] = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE action = 'orders.makeManual' AND "recordId" = $1`, [order.id])
    expect(audit!.after).toMatchObject({ overridden: override })
  })

  it('archived: with the reason the customer is made active again in the same step (its audit row, its event), then the order', async () => {
    const blocked = (await ok('finance', 'GET', `/parties/${A.p1}`)).party
    const unblocked = (await ok('finance', 'POST', `/parties/${A.p1}/unblock`, { version: blocked.version })).party
    await ok('finance', 'POST', `/parties/${A.p1}/archive`, { version: unblocked.version })
    const asked = await no('owner', 'POST', '/sales/orders/manual', body(), 409)
    expect(paths(asked)).toContain('override/PARTY_ARCHIVED')
    expect(asked.message).toBe(`${blocked.legalName} is archived: no order is taken from it until it is active again. Going on makes it active again.`)
    expect((await ok('finance', 'GET', `/parties/${A.p1}`)).party.status).toBe('ARCHIVED')
    const override = { reason: 'Made-up: the customer is back for the new season', codes: codesOf(asked) }
    const { order } = await ok('owner', 'POST', '/sales/orders/manual', { ...body(), override }, 201)
    expect(order.partyId).toBe(A.p1)
    expect((await ok('finance', 'GET', `/parties/${A.p1}`)).party.status).toBe('ACTIVE')
    const [reactivated] = await admin<{ after: Json; reason: string | null }>(`SELECT after, reason FROM "AuditLog" WHERE action = 'parties.reactivate' AND "recordId" = $1 ORDER BY at DESC LIMIT 1`, [A.p1])
    expect(reactivated).toMatchObject({ after: { status: 'ACTIVE', overridden: override }, reason: override.reason })
    expect(await outbox('party.status_changed')).toEqual(expect.arrayContaining([expect.objectContaining({ partyId: A.p1, from: 'ARCHIVED', status: 'ACTIVE' })]))
  })
})
