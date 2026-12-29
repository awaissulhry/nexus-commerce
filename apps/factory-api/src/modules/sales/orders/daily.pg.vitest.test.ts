import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { addDays } from '@nexus/factory-domain/sales/quotes/quotes'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedCompliance } from '../../../../../../packages/factory-db/seed/compliance'
import { seed as seedCosting } from '../../../../../../packages/factory-db/seed/costing'
import { seed as seedPricing, type PricingSeed } from '../../../../../../packages/factory-db/seed/pricing'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { notBehindSystemClock, startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { systemContext } from '../../../platform/outbox/system'
import { orderHandlers } from './handlers'
// B-OL-004: the automatic words, and the customer's re-acceptance page read as the portal reads it.
import { AUTOMATIC_REASONS } from '@nexus/factory-domain/sales/amendments/reasons'
import type { RequestRef } from '../../../platform/approvals-out/adapter'
import { REACCEPTANCE_ADAPTER } from './reacceptance'
// ---- B-W2b-F53: this file fixes its clock on a day of the seeds' story, so it runs the seeds as written (seed-calendar)
await vi.hoisted(async () => (await import('@nexus/factory-db/testing')).seedsAsWritten())

// ---- B-W2b-F43: the clock is fixed at Friday 13 Nov 2026 09:00 UTC (10:00 at the plant), in the seeds' week, and runs on from
// there: the expectations read the seeds' fixed days and failed once those days passed (a fake clock on 2026-12-07 or 2027-01-15
// found it). The routes read the same clock (serverClock); the office sign-in keeps its own movable clock.
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-13T09:00:00.000Z'), shouldAdvanceTime: true })
afterAll(() => vi.useRealTimers())
// ---- end B-W2b-F43

/**
 * Orders every day (B-W2a-30; SAL-202 manual entry, SAL-155 duplicate a quote, SAL-209 + SAL-217 locked orders and
 * amendments with their snapshot, SAL-210 close remaining lines, SAL-211 cancel with its impact check, SAL-216 the payment
 * schedule) on the local stack: a throwaway PostgreSQL 17 database from the migrations (the runtime login: row-level
 * security, the column grants and the …_sales_guards / …_sales_w2a_guards triggers are real) and the real app with test
 * sessions. One made-up tenant from the factory-db seeds up to pricing: P1 buys on DEP30 (30 % on the order, the rest
 * before shipping) from its list SEED-PL-P1 (SEED-JKT-01 420.00, its RED 430.00; SEED-JKT-02 from the base list,
 * 410.00); SEED-SO-0001 (CONFIRMED, deposit PAID, schedule, amendment 1), SEED-SO-0002 (WO-0001 released, WO-0002 a
 * draft, SH-0001 SHIPPED with 2 of its 7 jackets, a DRAFT TD24), SEED-Q-0001 (ACCEPTED). Every name, price and number is
 * made up. B-CP-011 (the money wall; the order lead agreed "Sales = no price"): the Sales session holds no money grain, so a
 * typed price and every amount are the Owner's; Sales still amends sizes, closes, reopens, cancels and puts back.
 * Run with `node scripts/factory/run-pg-tests.mjs sales/orders/daily`.
 */

let h: Harness
let app: FastifyInstance
let seeded: PricingSeed

const NS = 'w2a30-daily-a'
const idIn = (key: string) => seedUuid(NS, key)
const T = idIn('tenant')
const companyA = idIn('company:A')
const P1 = idIn('party:P1')
const P3 = idIn('party:P3')
const JKT01 = idIn('product:style:JKT-01')
const JKT01_BLK = idIn('product:colourway:JKT-01:BLK')
const JKT01_RED = idIn('product:colourway:JKT-01:RED')
const JKT02 = idIn('production:style:JKT-02')
const JKT02_RED = idIn('production:colourway:JKT-02:RED')
const TODAY = businessDate(new Date())
const YEAR = TODAY.slice(0, 4)
const PROMISE = addDays(TODAY, 40)

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!
let counter = 0
const key = (label = 'k'): string => `daily-${label}-${++counter}-${newId()}`

const grant = (permissions: Permission[]): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
const office = (permissions: Permission[], actorId = newId()): (() => SessionContext) => () => ({ audience: 'office', tenantId: T, actorId, grants: [grant(permissions)] })
// B-CP-011 (the money wall): Sales holds no money grain (no money.price, no money.cost any more).
const SALES: Permission[] = ['orders.view', 'orders.manage', 'quotes.view', 'quotes.manage', 'paymentterms.view']
const SALES_ACTOR = newId()
// B-OP-013: the Owner (every right of the order and its work orders) and a Sales person limited to another customer (P3).
const OWNER_ACTOR = newId()
// B-CP-011: a person the Owner gave a role with the price grain (a custom role from the Sales template plus the price grain,
// Owner decision O3) and no work-order right: their office changes propose the gap to the work orders, as Sales's do.
const PRICED_ACTOR = newId()
const SESSIONS: Record<string, () => SessionContext> = {
  sales: office(SALES, SALES_ACTOR),
  // B-CP-011: the Owner holds the money grains (price and cost) itself now, no longer through SALES.
  owner: office([...SALES, 'money.price', 'money.cost', 'workorders.view', 'workorders.manage'], OWNER_ACTOR),
  pricedSales: office([...SALES, 'money.price'], PRICED_ACTOR),
  salesP3: () => ({ audience: 'office', tenantId: T, actorId: newId(), grants: [{ permissions: SALES, companies: 'all', sites: 'all', parties: [P3] }] }),
  pricesOnly: office(['orders.view', 'orders.manage', 'quotes.view', 'quotes.manage', 'money.price']),
  viewer: office(['orders.view']),
  floor: () => ({ audience: 'floor', tenantId: T, actorId: newId(), siteId: idIn('site:A1'), deviceId: newId(), grants: [{ permissions: ['floor.work', ...SALES], companies: [companyA], sites: [idIn('site:A1')], parties: 'all' }] }),
  // B-OL-033: the style search for an order — a person who reads orders and styles (every customer, and one limited to P3).
  styles: office(['orders.view', 'product.styles.view']),
  stylesP1: () => ({ audience: 'office', tenantId: T, actorId: newId(), grants: [{ permissions: ['orders.view', 'product.styles.view'], companies: 'all', sites: 'all', parties: [P1] }] }),
  stylesP3: () => ({ audience: 'office', tenantId: T, actorId: newId(), grants: [{ permissions: ['orders.view', 'product.styles.view'], companies: 'all', sites: 'all', parties: [P3] }] }),
}

async function call(session: string, method: 'GET' | 'POST', url: string, body?: unknown) {
  const response = await app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': key(session) }) }, ...(body === undefined ? {} : { payload: body as object }) })
  return { status: response.statusCode, body: response.json() as Json }
}
async function ok(session: string, method: 'GET' | 'POST', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await call(session, method, url, body)
  expect(answer.status, JSON.stringify(answer.body)).toBe(status)
  return answer.body
}
async function refused(session: string, method: 'GET' | 'POST', url: string, body: unknown, status: number): Promise<Json> {
  const answer = await call(session, method, url, body)
  expect(answer.status, JSON.stringify(answer.body)).toBe(status)
  return answer.body.error
}

const orderUrl = (id: string) => `/sales/orders/${id}`
const systemCaller = () => callerFor(h.database, systemContext(T, newId()))
const handler = (name: string) => orderHandlers().find((entry) => entry.name === name)!
const envelope = (type: string, payload: Json) => ({ eventId: newId(), type, version: 1, tenantId: T, payload }) as never
const events = (type: string, subject: string) => admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE type = $1 AND subject = $2 ORDER BY "occurredAt", id`, [type, subject])
const recordOf = async (orderId: string, session = 'sales') => (await ok(session, 'GET', orderUrl(orderId))).order

const grid = (rows: [string, number][]) => rows.map(([size, quantity]) => ({ size, quantity }))
const MANUAL = {
  companyId: companyA,
  partyId: P1,
  customerRef: 'PO-REPEAT-77',
  promiseDate: PROMISE,
  lines: [
    // P1's list: 420.00 for SEED-JKT-01.
    { styleId: JKT01, colourwayId: JKT01_BLK, sizes: grid([['50', 2], ['52', 2]]) },
    // A typed price for SEED-JKT-02 (its list price would be the base list's 410.00).
    { styleId: JKT02, colourwayId: JKT02_RED, sizes: grid([['52', 3]]), unitPrice: '400' },
  ],
}

beforeAll(async () => {
  h = await startHarness('sales_orders_daily')
  h.clock.set(new Date())
  await seedCore({ db: h.database, namespace: NS })
  await seedCompliance({ db: h.database, namespace: NS })
  await seedCosting({ db: h.database, namespace: NS })
  seeded = await seedPricing({ db: h.database, namespace: NS })
  // B-OP-012: Sales is an active office person, so its office changes propose (and carry along) the gap to the work orders.
  await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, 'daily-sales@example.com', 'Made-up Sales', 'ACTIVE')`, [SALES_ACTOR, T])
  // B-OP-013: the Owner proposes (and carries along) too.
  await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, 'daily-owner@example.com', 'Made-up Owner', 'ACTIVE')`, [OWNER_ACTOR, T])
  // B-CP-011: the person with the price role is an active office person too (its changes propose to the work orders).
  await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, 'daily-priced@example.com', 'Made-up Price holder', 'ACTIVE')`, [PRICED_ACTOR, T])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    // The routes of a customer's ask read their clock from the office sign-in (platform/portal/tasks/clock appClock): the harness's own.
    { database: h.database, officeAuth: h.auth, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null) },
  )
}, 300_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

let manual: Json

describe('manual order entry (SAL-202): an order without a quote, for repeat business', () => {
  it('shows the number it will get and prices the draft from the customer’s terms and list', async () => {
    expect(await ok('sales', 'GET', `/sales/order-numbers/next?companyId=${companyA}`)).toEqual({ number: `SO-${YEAR}-0001` })
    // B-CP-011: the seller may not send the typed price (refused); the Owner previews the priced draft.
    await refused('sales', 'POST', '/sales/orders/manual/preview', MANUAL, 403)
    const preview = await ok('owner', 'POST', '/sales/orders/manual/preview', MANUAL)
    expect(preview).toMatchObject({ ok: true, number: `SO-${YEAR}-0001`, problems: [] })
    expect(preview.order).toMatchObject({ taxMode: 'IT_B2B', priceBasis: 'NET', paymentTermsId: seeded.paymentTermsIds.DEP30, depositPct: '30', netAmount: 288_000, vatAmount: 63_360, grossAmount: 351_360, depositAmount: 105_408 })
    expect(preview.order.lines.map((line: Json) => [line.seq, line.unitPrice, line.quantity, line.netAmount])).toEqual([
      [10, '420', 4, 168_000],
      [20, '400', 3, 120_000],
    ])
    expect(preview.order.schedule.map((step: Json) => [step.kind, step.amount, step.dueDate])).toEqual([
      ['DEPOSIT', 105_408, null],
      ['BEFORE_SHIPPING', 245_952, PROMISE],
    ])
    // Without the cost grain the costs are not answered; without the price grain no amount at all.
    const priceOnly = await ok('pricesOnly', 'POST', '/sales/orders/manual/preview', MANUAL)
    expect(priceOnly.order).not.toHaveProperty('costAmount')
    expect(priceOnly.order.lines[0]).not.toHaveProperty('costAmount')
    await refused('viewer', 'POST', '/sales/orders/manual/preview', MANUAL, 403)
  })

  it('refuses what it cannot make, in words: a size the colourway does not offer, a past promise, no lines', async () => {
    const wrong = { ...MANUAL, promiseDate: addDays(TODAY, -1), lines: [{ styleId: JKT01, colourwayId: JKT01_BLK, sizes: grid([['60', 1]]) }] }
    const preview = await ok('sales', 'POST', '/sales/orders/manual/preview', wrong)
    expect(preview).toMatchObject({ ok: false, order: null })
    expect(preview.problems.map((issue: Json) => issue.path)).toEqual(['body/promiseDate', 'body/lines/0/sizes/0/size'])
    const made = await refused('sales', 'POST', '/sales/orders/manual', wrong, 400)
    expect(made.issues.map((issue: Json) => issue.path)).toEqual(['body/promiseDate', 'body/lines/0/sizes/0/size'])
    await refused('sales', 'POST', '/sales/orders/manual', { ...MANUAL, lines: [] }, 400)
    await refused('floor', 'POST', '/sales/orders/manual', MANUAL, 403)
    expect((await admin('SELECT count(*)::int AS n FROM "SalesOrder" WHERE "quoteVersionId" IS NULL AND number LIKE $1', [`SO-${YEAR}-%`]))[0]!.n).toBe(0)
  })

  it('Confirm order makes it CONFIRMED in one command: number, lines, deposit request, payment schedule, audit, event', async () => {
    // B-CP-011: the typed price is the Owner's (the seller is refused it above).
    const made = await ok('owner', 'POST', '/sales/orders/manual', MANUAL, 201)
    manual = made.order
    expect(manual).toMatchObject({
      number: `SO-${YEAR}-0001`,
      status: 'CONFIRMED',
      customerRef: 'PO-REPEAT-77',
      paymentTermsId: seeded.paymentTermsIds.DEP30,
      promiseDate: PROMISE,
      originalPromiseDate: PROMISE,
      depositRequired: true,
      netAmount: 288_000,
      grossAmount: 351_360,
      locked: true,
      amendments: { count: 0, latestRevision: null },
      chain: { quote: null, workOrders: [], shipments: [], invoices: [] },
    })
    expect(manual.billTo).toMatchObject({ taxMode: 'IT_B2B' })
    expect(manual.shipTo).toHaveProperty('line1')
    expect(manual.chain.depositRequests).toEqual([
      expect.objectContaining({ orderId: manual.id, quoteVersionId: null, status: 'OPEN', amount: 105_408, depositPct: '30', stepKind: 'DEPOSIT' }),
      // B-W2a-F2: the balance before shipping has its own request — an advance (TD02 when paid before the goods leave),
      // of the step's amount, due on its day, with the deposit's fiscal rule.
      expect.objectContaining({ orderId: manual.id, quoteVersionId: null, status: 'OPEN', kind: 'ACCONTO', amount: 245_952, depositPct: '70', dueDate: PROMISE, fiscalDocument: 'TD02', stepKind: 'BEFORE_SHIPPING' }),
    ])
    // The orders list and the release gate read the deposit only: the balance's request is not "the deposit".
    expect((await ok('sales', 'GET', `/sales/orders?q=${manual.number}`)).orders[0].deposit).toEqual({ state: 'OPEN', dueDate: manual.chain.depositRequests[0].dueDate, extraOpenDue: null /* B-CW-012: the order's own deposit is no extra */ })
    expect(manual.dailyActions.map((action: Json) => [action.action, action.allowed])).toEqual([['amend', true], ['closeLines', true], ['reopenLines', false], ['copyAsQuote', true]])
    const audit = await one(`SELECT after FROM "AuditLog" WHERE action = 'orders.makeManual' AND "recordId" = $1`, [manual.id])
    expect(audit.after).toMatchObject({ number: manual.number, quoteVersionId: null, depositRequired: true, lines: 2, pieces: 7 })
    expect((await events('sales_order.created', manual.id)).map((row) => row.payload)).toEqual([expect.objectContaining({ quoteId: null, versionId: null, partyId: P1, depositRequestIds: [manual.chain.depositRequests[0].id] })])
    expect(await ok('sales', 'GET', `/sales/order-numbers/next?companyId=${companyA}`)).toEqual({ number: `SO-${YEAR}-0002` })
  })
})

describe('the payment schedule (SAL-216)', () => {
  it('the deposit and the balance before shipping, with their state; the deposit step follows its request', async () => {
    // B-CP-011: the amounts are the Owner's read.
    const schedule = await ok('owner', 'GET', `${orderUrl(manual.id)}/schedule`)
    expect(schedule.steps.map((step: Json) => [step.seq, step.kind, step.amount, step.status, step.dueDate, step.depositRequestId])).toEqual([
      [10, 'DEPOSIT', 105_408, 'OPEN', manual.chain.depositRequests[0].dueDate, manual.chain.depositRequests[0].id],
      [20, 'BEFORE_SHIPPING', 245_952, 'OPEN', PROMISE, manual.chain.depositRequests[1].id],
    ])
    expect(schedule).toMatchObject({ grossAmount: 351_360, openAmount: 351_360, paidAmount: 0, cancelled: [] })
    // Who only sees orders does not hear that money is open: no plan, not even its steps. The order itself says neither.
    await ok('viewer', 'GET', `${orderUrl(manual.id)}/schedule`, undefined, 403)
    const seen = (await ok('viewer', 'GET', orderUrl(manual.id))).order
    expect([seen.depositRequired, seen.chain.depositRequests]).toEqual([null, []])
    // B-CP-011: Sales has the order in hand and sees the steps, not their amounts.
    const seller = await ok('sales', 'GET', `${orderUrl(manual.id)}/schedule`)
    expect(seller.steps.map((step: Json) => step.kind)).toEqual(['DEPOSIT', 'BEFORE_SHIPPING'])
    expect(seller.steps[0]).not.toHaveProperty('amount')
    expect(seller).not.toHaveProperty('grossAmount')

    // The money module marks the request PAID (payments markDepositPaid) and emits payment.deposit_paid.
    const requestId = manual.chain.depositRequests[0].id
    await admin(`UPDATE "DepositRequest" SET status = 'PAID', "paidAt" = now(), version = version + 1 WHERE id = $1`, [requestId])
    for (let attempt = 1; attempt <= 2; attempt++) {
      await handler('sales.ordersFollowDeposits').handle(envelope('payment.deposit_paid', { depositRequestId: requestId, partyId: P1, orderId: manual.id }), { caller: systemCaller(), attempt })
    }
    const paid = await ok('owner', 'GET', `${orderUrl(manual.id)}/schedule`)
    expect(paid.steps.map((step: Json) => [step.kind, step.status])).toEqual([['DEPOSIT', 'PAID'], ['BEFORE_SHIPPING', 'OPEN']])
    expect(paid).toMatchObject({ paidAmount: 105_408, openAmount: 245_952 })
    expect((await events('sales_order.schedule_changed', manual.id)).map((row) => row.payload.change)).toEqual(['MADE', 'PAID'])
  })

  it('an order made at acceptance has its schedule from the quote’s terms (SEED-SO-0001 already has one: none is added)', async () => {
    const schedule = await ok('sales', 'GET', `${orderUrl(seeded.money.sales.orderId)}/schedule`)
    expect(schedule.steps.map((step: Json) => [step.kind, step.status])).toEqual([['DEPOSIT', 'PAID'], ['BEFORE_SHIPPING', 'OPEN']])
  })
})

describe('amendments (SAL-209, SAL-217): a confirmed order changes only through a reviewed amendment with its snapshot', () => {
  const change = () => {
    const [blk, red] = manual.lines
    return {
      reason: 'The customer wants two more 52s and one red jacket in 54.',
      lines: [
        { id: blk.id, sizes: grid([['50', 2], ['52', 4]]) },
        { id: red.id },
        { styleId: JKT01, colourwayId: JKT01_RED, sizes: grid([['54', 1]]) },
      ],
    }
  }

  it('the review: lines old → new by size, the money change and whether the customer accepts again', async () => {
    const review = await ok('sales', 'POST', `${orderUrl(manual.id)}/amendments/preview`, { version: manual.version, ...change() })
    expect(review).toMatchObject({ ok: true, revision: 1, problems: [] })
    expect(review.diff.lines.map((line: Json) => [line.change, line.seq, line.piecesBefore, line.piecesAfter, line.sizes])).toEqual([
      ['CHANGED', 10, 4, 6, [{ size: '52', before: 2, after: 4 }]],
      ['ADDED', 30, 0, 1, [{ size: '54', before: 0, after: 1 }]],
    ])
    // P1's list: 430.00 for the RED colourway; the net goes 2880.00 → 3880.00 (+2 × 420 + 430).
    // B-CP-011: the money change is the Owner's read; the seller's review says the same without it (the keys left out).
    expect(review.diff).toMatchObject({ reacceptanceNeeded: true })
    expect(review.diff).not.toHaveProperty('netAmountBefore')
    const priced = await ok('owner', 'POST', `${orderUrl(manual.id)}/amendments/preview`, { version: manual.version, ...change() })
    expect(priced.diff).toMatchObject({ netAmountBefore: 288_000, netAmountAfter: 415_000, reacceptanceNeeded: true })
    // B-OL-004 (order lines plan D2): a reason is optional — the review without one is the same review.
    const noReason = await ok('sales', 'POST', `${orderUrl(manual.id)}/amendments/preview`, { ...change(), reason: '' })
    expect(noReason).toMatchObject({ ok: true, problems: [] })
    expect(noReason.diff.lines.map((line: Json) => [line.change, line.seq])).toEqual(review.diff.lines.map((line: Json) => [line.change, line.seq]))
    const viewer = await ok('viewer', 'GET', `${orderUrl(manual.id)}/amendments`)
    expect(viewer.amendments).toEqual([])
  })

  it('applies it in one command: lines, totals, re-acceptance, the amendment with before / after, the schedule made again', async () => {
    await refused('sales', 'POST', `${orderUrl(manual.id)}/amendments`, { version: manual.version + 3, ...change() }, 409)
    await refused('viewer', 'POST', `${orderUrl(manual.id)}/amendments`, { version: manual.version, ...change() }, 403)
    // B-CP-011: the totals and prices of the answer are the Owner's read (an order without work orders: the same apply).
    const applied = await ok('owner', 'POST', `${orderUrl(manual.id)}/amendments`, { version: manual.version, ...change() }, 201)
    expect(applied.order).toMatchObject({ netAmount: 415_000, grossAmount: 506_300, amendments: { count: 1, latestRevision: 1 } })
    expect(applied.order.reapprovalNeededAt).not.toBeNull()
    expect(applied.order.lines.map((line: Json) => [line.seq, line.colourway.code, line.unitPrice, line.quantity])).toEqual([
      [10, 'BLK', '420', 6],
      [20, 'RED', '400', 3],
      [30, 'RED', '430', 1],
    ])
    expect(applied.amendment).toMatchObject({ revision: 1, reason: change().reason, reacceptance: 'NEEDED', diff: { netAmountBefore: 288_000, netAmountAfter: 415_000 } })
    const row = await one('SELECT revision, before, after, "netAmountBefore", "netAmountAfter", "reacceptanceNeeded", "requestId" FROM "SalesOrderAmendment" WHERE "orderId" = $1', [manual.id])
    expect(row).toMatchObject({ revision: 1, netAmountBefore: 288_000, netAmountAfter: 415_000, reacceptanceNeeded: true })
    expect(row.before.lines.map((line: Json) => line.quantity)).toEqual([4, 3])
    expect(row.after.lines.map((line: Json) => [line.id, line.quantity])).toEqual(applied.order.lines.map((line: Json) => [line.id, line.quantity]))
    // The snapshot never carries a cost.
    expect(JSON.stringify(row.before) + JSON.stringify(row.after)).not.toMatch(/cost/i)
    // The deposit (PAID) stays; the balance is made again for the new total: 5063.00 − 1054.08.
    const schedule = await ok('owner', 'GET', `${orderUrl(manual.id)}/schedule`)
    expect(schedule.steps.map((step: Json) => [step.kind, step.status, step.amount])).toEqual([
      ['DEPOSIT', 'PAID', 105_408],
      ['BEFORE_SHIPPING', 'OPEN', 400_892],
    ])
    expect(schedule.cancelled.map((step: Json) => [step.kind, step.statusNote])).toEqual([['BEFORE_SHIPPING', 'Amendment 1: the schedule was made again for the new total.']])
    // B-W2a-F2: the old balance's request (nothing paid on it) is cancelled with its step; the new balance has its own.
    const requests = await admin<{ status: string; amount: number; statusNote: string | null }>('SELECT status::text AS status, amount, "statusNote" FROM "DepositRequest" WHERE id = ANY($1::uuid[]) ORDER BY "createdAt", id', [[schedule.cancelled[0].depositRequestId, schedule.steps[1].depositRequestId]])
    expect(requests).toEqual([
      { status: 'CANCELLED', amount: 245_952, statusNote: 'Amendment 1: the schedule was made again for the new total.' },
      { status: 'OPEN', amount: 400_892, statusNote: null },
    ])
    expect((await events('sales_order.amended', manual.id)).map((event) => event.payload)).toEqual([expect.objectContaining({ revision: 1, reacceptanceNeeded: true })])
    // The append-only ledger: nobody changes an amendment, the owner included.
    await expect(admin(`UPDATE "SalesOrderAmendment" SET reason = 'x' WHERE "orderId" = $1`, [manual.id])).rejects.toThrow(/append-only/)
    const list = await ok('sales', 'GET', `${orderUrl(manual.id)}/amendments`)
    expect(list.amendments.map((entry: Json) => [entry.revision, entry.reacceptance, entry.diff.lines.length])).toEqual([[1, 'NEEDED', 2]])
    // gh-s1-reads (glitch hunt 12-07, F15, B13): Before → after reads the one it shows; the ask reads its state only (no snapshot).
    const single = await ok('sales', 'GET', `${orderUrl(manual.id)}/amendments?amendmentId=${list.amendments[0].id}`)
    expect(single.amendments.map((entry: Json) => entry.id)).toEqual([list.amendments[0].id])
    expect(single.amendments[0]).toEqual(list.amendments[0])
    const state = await ok('sales', 'GET', `${orderUrl(manual.id)}/amendments?only=askAcceptance`)
    expect(state).toMatchObject({ amendments: [], askAcceptance: list.askAcceptance })
    manual = applied.order
  })

  it('numbers after what the order has (SEED-SO-0001 has amendment 1); a line in work orders may drop under them (B-SA-042), and is closed short when left out (B-OP-014)', async () => {
    const so1 = await recordOf(seeded.money.sales.orderId)
    const first = so1.lines[0]
    const bump = first.sizes.map((size: Json, index: number) => ({ size: size.size, quantity: size.quantity + (index === 0 ? 1 : 0) }))
    const applied = await ok('sales', 'POST', `${orderUrl(so1.id)}/amendments`, { version: so1.version, reason: 'One more of the first size.', lines: [{ id: first.id, sizes: bump }, ...so1.lines.slice(1).map((line: Json) => ({ id: line.id }))] }, 201)
    expect(applied.amendment.revision).toBe(2)
    // SEED-SO-0002: WO-0001 makes BLK 52 twice (WO-0002 once more) — B-SA-042 (P6', R1): a size may now go under what work orders
    // make (the gap is proposed to them, never below what is cut); the preview names the extra pieces it would leave. B-OP-014: a line
    // in work orders left out is closed short (never deleted: their cells point at it), not refused.
    const so2 = await recordOf(seeded.money.shipping.quality.production.salesOrderId)
    const blk = so2.lines.find((line: Json) => line.colourway.code === 'BLK')
    const red = so2.lines.find((line: Json) => line.colourway.code === 'RED')
    const lower = await ok('sales', 'POST', `${orderUrl(so2.id)}/amendments/preview`, { reason: 'Fewer.', lines: [{ id: blk.id, sizes: grid([['50', 1], ['52', 1], ['54', 1]]) }, { id: red.id }] })
    expect((lower.problems as Json[]).some((issue) => /work orders already make/.test(issue.message))).toBe(false)
    expect(lower.workOrders).toMatchObject({ extra: expect.any(Array), needsOutcome: expect.any(Boolean) })
    const removal = await ok('sales', 'POST', `${orderUrl(so2.id)}/amendments/preview`, { reason: 'Only black.', lines: [{ id: blk.id }] })
    expect(removal).toMatchObject({ ok: true, problems: [] })
    expect(removal.diff.lines.map((line: Json) => [line.change, line.seq, line.closedShort])).toEqual([['REMOVED', 20, true]])
    expect(removal.workOrders.plan.length).toBeGreaterThan(0)
  })
})

// ── B-OL-004 + B-OL-015 (order lines plan D2, §2; 18 F22, F23): a reason is optional; a kept past requested date never blocks ──
describe('B-OL-004 + B-OL-015: no reason needed (the automatic words are stored); the requested date is checked only when it changes', () => {
  let typed: Json
  const linesOf = (order: Json) => order.lines.map((line: Json) => ({ id: line.id }))

  it('an amendment, a close and a reopen without a reason store the automatic words; the customer’s page leaves them out', async () => {
    // B-CP-011: the typed price of MANUAL is the Owner's.
    typed = (await ok('owner', 'POST', '/sales/orders/manual', { ...MANUAL, customerRef: 'PO-OL004-1' }, 201)).order
    const [blk, red] = typed.lines
    const applied = await ok('sales', 'POST', `${orderUrl(typed.id)}/amendments`, { version: typed.version, lines: [{ id: blk.id, sizes: grid([['50', 2], ['52', 3]]) }, { id: red.id }] }, 201)
    expect(applied.amendment.reason).toBe(AUTOMATIC_REASONS.amend)
    expect((await one('SELECT reason FROM "SalesOrderAmendment" WHERE id = $1', [applied.amendment.id])).reason).toBe(AUTOMATIC_REASONS.amend)
    expect((await one(`SELECT reason FROM "AuditLog" WHERE action = 'orders.amend' AND "recordId" = $1 ORDER BY at DESC, id DESC LIMIT 1`, [typed.id])).reason).toBe(AUTOMATIC_REASONS.amend)
    // The REVISED_ORDER page (B-W2b-184) the customer reads: no "Why it changed" for automatic words, its reason empty.
    const content = await h.database.withScope({ audience: 'office', tenantId: T, actorId: SALES_ACTOR }, (client) => REACCEPTANCE_ADAPTER.content(client as never, { recordId: applied.amendment.id } as RequestRef, 'en'))
    expect(content.facts.map((fact) => fact.label)).not.toContain('Why it changed')
    expect(content.revisedOrder).toMatchObject({ reason: '' })
    expect(JSON.stringify(content)).not.toContain(AUTOMATIC_REASONS.amend)
    // A reason typed is stored and shown as typed.
    const said = await ok('sales', 'POST', `${orderUrl(typed.id)}/amendments`, { version: applied.order.version, reason: '  The customer asked by phone.  ', lines: [{ id: blk.id, sizes: grid([['50', 2], ['52', 2]]) }, { id: red.id }] }, 201)
    expect(said.amendment.reason).toBe('The customer asked by phone.')
    const saidContent = await h.database.withScope({ audience: 'office', tenantId: T, actorId: SALES_ACTOR }, (client) => REACCEPTANCE_ADAPTER.content(client as never, { recordId: said.amendment.id } as RequestRef, 'en'))
    expect(saidContent.facts).toEqual(expect.arrayContaining([{ label: 'Why it changed', value: 'The customer asked by phone.' }]))
    // Close one line and reopen it, neither with a reason.
    const closed = await ok('sales', 'POST', `${orderUrl(typed.id)}/close-lines`, { version: said.order.version, lineIds: [red.id] })
    expect(closed.order.lines.find((line: Json) => line.id === red.id).closedShort).toMatchObject({ reason: AUTOMATIC_REASONS.close })
    expect((await one('SELECT "closeShortReason" FROM "SalesOrderLine" WHERE id = $1', [red.id])).closeShortReason).toBe(AUTOMATIC_REASONS.close)
    const reopened = await ok('sales', 'POST', `${orderUrl(typed.id)}/reopen-lines`, { version: closed.order.version, lineIds: [red.id] })
    expect(reopened.reopened).toEqual([red.id])
    expect((await one(`SELECT reason FROM "AuditLog" WHERE action = 'orders.reopenLines' AND "recordId" = $1 ORDER BY at DESC, id DESC LIMIT 1`, [typed.id])).reason).toBe(AUTOMATIC_REASONS.reopen)
    typed = reopened.order
  })

  it('a requested date the order keeps, passed since, never blocks a change; a new one in the past still does', async () => {
    const past = addDays(TODAY, -3)
    // The order was asked for three days ago (as an import would leave it): its requested date is in the past now.
    await planted([{ sql: 'UPDATE "SalesOrder" SET "requestedDate" = $2::date WHERE id = $1', values: [typed.id, past] }])
    const record = await recordOf(typed.id)
    expect(record.requestedDate).toBe(past)
    // The screen sends the date it read with the change: kept as it is, it is no new date.
    const kept = await ok('sales', 'POST', `${orderUrl(typed.id)}/amendments`, { version: record.version, requestedDate: past, customerRef: 'PO-OL004-2', lines: linesOf(record) }, 201)
    expect(kept.order).toMatchObject({ customerRef: 'PO-OL004-2', requestedDate: past })
    // Another past day is a new date: refused in words, nothing written.
    const moved = await refused('sales', 'POST', `${orderUrl(typed.id)}/amendments`, { version: kept.order.version, requestedDate: addDays(TODAY, -2), lines: linesOf(kept.order) }, 400)
    expect(moved.issues).toEqual([{ path: 'body/requestedDate', message: 'A requested date is today or later.' }])
    typed = kept.order
  })
})
// ── end B-OL-004 + B-OL-015 ──

// ── B-OL-005 (order lines plan D3; 18 F10): the customer accepts the new order again only when asked ──
describe('B-OL-005: the customer is asked only when ticked, else when the total goes up; the preview says if the amount moves, its direction by grain', () => {
  let typed: Json
  it('a lower total asks nothing by default; the preview tells every writer the amount moves and only the price grain which way', async () => {
    // B-CP-011: the typed price of MANUAL is the Owner's.
    typed = (await ok('owner', 'POST', '/sales/orders/manual', { ...MANUAL, customerRef: 'PO-OL005-1' }, 201)).order
    const [blk, red] = typed.lines
    const fewer = { version: typed.version, lines: [{ id: blk.id, sizes: grid([['50', 2], ['52', 1]]) }, { id: red.id }] }
    const forOwner = await ok('owner', 'POST', `${orderUrl(typed.id)}/amendments/preview`, fewer)
    expect(forOwner).toMatchObject({ ok: true, amountChanges: true, totalUp: false })
    // Sales never learns the direction: the amount moves, and nothing more.
    const forSales = await ok('sales', 'POST', `${orderUrl(typed.id)}/amendments/preview`, fewer)
    expect(forSales).toMatchObject({ ok: true, amountChanges: true })
    expect(forSales).not.toHaveProperty('totalUp')
    const more = await ok('owner', 'POST', `${orderUrl(typed.id)}/amendments/preview`, { version: typed.version, lines: [{ id: blk.id, sizes: grid([['50', 2], ['52', 3]]) }, { id: red.id }] })
    expect(more).toMatchObject({ amountChanges: true, totalUp: true })
    // Applied without the tick: the total went down, the customer is not asked (it used to be, on any change of the net).
    const applied = await ok('sales', 'POST', `${orderUrl(typed.id)}/amendments`, fewer, 201)
    expect(applied.amendment).toMatchObject({ reacceptance: 'NOT_NEEDED' })
    expect(applied.order.reapprovalNeededAt).toBeNull()
    expect((await events('sales_order.amended', typed.id)).map((event) => event.payload.reacceptanceNeeded)).toEqual([false])
    typed = applied.order
  })

  it('a change of words alone with the tick asks the customer; the same tick off on a higher total asks nothing', async () => {
    const [blk, red] = typed.lines
    const words = { version: typed.version, askCustomer: true, lines: [{ id: blk.id, note: 'Made-up: logo 2 cm higher.' }, { id: red.id }] }
    const preview = await ok('owner', 'POST', `${orderUrl(typed.id)}/amendments/preview`, words)
    expect(preview).toMatchObject({ ok: true, amountChanges: false, totalUp: false })
    const asked = await ok('sales', 'POST', `${orderUrl(typed.id)}/amendments`, words, 201)
    expect(asked.amendment).toMatchObject({ reacceptance: 'NEEDED' })
    expect(asked.order.reapprovalNeededAt).not.toBeNull()
    expect((await events('sales_order.amended', typed.id)).map((event) => event.payload.reacceptanceNeeded)).toEqual([false, true])
    // The office says the customer need not be asked: a higher total, the tick off.
    const higher = await ok('sales', 'POST', `${orderUrl(typed.id)}/amendments`, { version: asked.order.version, askCustomer: false, lines: [{ id: blk.id, sizes: grid([['50', 3], ['52', 1]]) }, { id: red.id }] }, 201)
    expect(higher.amendment).toMatchObject({ reacceptance: 'NOT_NEEDED' })
    expect((await one('SELECT "reacceptanceNeeded" FROM "SalesOrderAmendment" WHERE id = $1', [higher.amendment.id])).reacceptanceNeeded).toBe(false)
  })
})
// ── end B-OL-005 ──

// ── B-OL-012 (order lines plan O12): a charge (fee) line no longer blocks the order ──
describe('B-OL-012: an order with a charge line takes an amendment; the charge stays as stored and still counts in the totals', () => {
  it('amends the goods; the totals are goods + the charge; the charge row and its snapshot are unchanged', async () => {
    // B-CP-011: the typed price of MANUAL is the Owner's.
    const order = (await ok('owner', 'POST', '/sales/orders/manual', { ...MANUAL, customerRef: 'PO-OL012-1' }, 201)).order
    const [blk, red] = order.lines
    // A development charge (50.00 × 1) written whole, as an accepted quote's fee line is, and the order's totals with it:
    // 2880.00 + 50.00 net, VAT 22 % 644.60, 3574.60 gross.
    const feeId = newId()
    await planted([
      copyRow('SalesOrderLine', red.id, { id: feeId, seq: 90, kind: 'FEE', feeKind: 'DEVELOPMENT', quantity: 1, unitPrice: '50.000000', netAmount: 5_000, vatAmount: 1_100, costAmount: null, unitCost: null, description: 'Made-up development charge', note: null, quoteLineId: null, version: 1 }),
      { sql: 'UPDATE "SalesOrder" SET "netAmount" = "netAmount" + 5000, "vatAmount" = "vatAmount" + 1100, "grossAmount" = "grossAmount" + 6100 WHERE id = $1', values: [order.id] },
    ])
    const record = await recordOf(order.id, 'owner')
    expect(record).toMatchObject({ netAmount: 293_000, grossAmount: 357_460 })
    const feeRow = () => one('SELECT kind::text AS kind, "unitPrice"::text AS "unitPrice", quantity, "netAmount", "vatAmount", version FROM "SalesOrderLine" WHERE id = $1', [feeId])
    const feeBefore = await feeRow()
    // One more black 52 (P1's list: 420.00): the goods go 2880.00 → 3300.00, the charge stays 50.00.
    const change = { version: record.version, lines: [{ id: blk.id, sizes: grid([['50', 2], ['52', 3]]) }, { id: red.id }] }
    const preview = await ok('owner', 'POST', `${orderUrl(order.id)}/amendments/preview`, change)
    expect(preview).toMatchObject({ ok: true, problems: [] })
    expect(preview.diff).toMatchObject({ netAmountBefore: 293_000, netAmountAfter: 335_000 })
    expect(preview.diff.lines.map((line: Json) => line.lineId)).toEqual([blk.id])
    const applied = await ok('sales', 'POST', `${orderUrl(order.id)}/amendments`, change, 201)
    expect(await one('SELECT "netAmount", "vatAmount", "grossAmount" FROM "SalesOrder" WHERE id = $1', [order.id])).toMatchObject({ netAmount: 335_000, vatAmount: 73_700, grossAmount: 408_700 })
    expect(await feeRow()).toEqual(feeBefore)
    expect(feeBefore).toMatchObject({ kind: 'FEE', unitPrice: '50.000000', quantity: 1, netAmount: 5_000 })
    // Both snapshots carry the charge as stored; the change names only the black line.
    const row = await one('SELECT before, after FROM "SalesOrderAmendment" WHERE id = $1', [applied.amendment.id])
    const feeOf = (snapshot: Json) => (snapshot.lines as Json[]).find((line) => line.id === feeId)
    expect(feeOf(row.after)).toEqual(feeOf(row.before))
    expect(feeOf(row.after)).toMatchObject({ kind: 'FEE', quantity: 1, netAmount: 5_000, sizes: [] })
    expect(applied.amendment.diff.lines.map((line: Json) => line.lineId)).toEqual([blk.id])
    // The charge never takes a part in the next change either: leaving it out of the body keeps it.
    const next = await ok('sales', 'POST', `${orderUrl(order.id)}/amendments/preview`, { version: applied.order.version, lines: [{ id: blk.id }, { id: red.id, sizes: grid([['52', 2]]) }] })
    expect(next).toMatchObject({ ok: true })
    expect(next.diff.lines.map((line: Json) => [line.lineId, line.change])).toEqual([[red.id, 'CHANGED']])
  })

  // gh-s1-cancel-money (glitch hunt P0): a charge ships nothing, so Close remaining lines took it with the rest — and a closed charge
  // is never invoiced (price-waterfall/fee-invoicing.ts). It is never closed short: refused by name, and the goods decide "every line".
  it('gh-s1-cancel-money: Close remaining lines never closes the charge line', async () => {
    const order = (await ok('owner', 'POST', '/sales/orders/manual', { ...MANUAL, customerRef: 'PO-GH-S1-FEE' }, 201)).order
    const [blk, red] = order.lines
    const feeId = newId()
    await planted([
      copyRow('SalesOrderLine', red.id, { id: feeId, seq: 90, kind: 'FEE', feeKind: 'TOOLING', quantity: 1, unitPrice: '50.000000', netAmount: 5_000, vatAmount: 1_100, costAmount: null, unitCost: null, description: 'Made-up tooling charge', note: null, quoteLineId: null, version: 1 }),
      { sql: 'UPDATE "SalesOrder" SET "netAmount" = "netAmount" + 5000, "vatAmount" = "vatAmount" + 1100, "grossAmount" = "grossAmount" + 6100 WHERE id = $1', values: [order.id] },
    ])
    const fee = await ok('owner', 'POST', `${orderUrl(order.id)}/close-lines/preview`, { lineIds: [feeId] })
    expect(fee).toMatchObject({ ok: false, problems: [{ path: 'body/lineIds/0', message: 'Line 90 is a charge: it ships nothing and is never closed short (it is invoiced with the goods).' }] })
    // Both goods lines of an order that shipped nothing: the charge alone would stay — an empty order, so Cancel instead.
    const goods = await ok('owner', 'POST', `${orderUrl(order.id)}/close-lines/preview`, { lineIds: [blk.id, red.id] })
    expect(goods).toMatchObject({ ok: false, problems: [{ path: 'body/lineIds', message: expect.stringContaining('closing every line would leave an empty order') }] })
    const one_ = await ok('owner', 'POST', `${orderUrl(order.id)}/close-lines/preview`, { lineIds: [red.id] })
    expect(one_).toMatchObject({ ok: true, closed: [{ lineId: red.id }] })
    const record = await recordOf(order.id, 'owner')
    await refused('owner', 'POST', `${orderUrl(order.id)}/close-lines`, { version: record.version, reason: 'Made-up: no tooling after all.', lineIds: [feeId] }, 400)
    expect((await one('SELECT "closedShortQuantity" FROM "SalesOrderLine" WHERE id = $1', [feeId])).closedShortQuantity).toBeNull()
  })
})
// ── end B-OL-012 ──

// ── B-OL-033 (order lines plan, 18 F1 and F24): the style search for an order ("Add a style") ──
describe('B-OL-033: the style search for an order — our collection and this customer’s own styles, and whether its list prices each colour', () => {
  it('P1’s order lists P1’s own styles and our own collection, never another customer’s; each colour says whether P1’s list prices it', async () => {
    // Our own collection's jacket (SEED-JKT-02 copied with no brand: no list prices it) and P3's own private-label jacket.
    const own = { style: newId(), colourway: newId() }
    const ofP3 = { style: newId(), colourway: newId() }
    await planted([
      copyRow('Style', JKT02, { id: own.style, code: 'T-OL033-OWN', name: 'Made-up own jacket', brandPartyId: null, soldUnderOurName: false }),
      copyRow('Colourway', JKT02_RED, { id: own.colourway, styleId: own.style }),
      copyRow('Style', JKT02, { id: ofP3.style, code: 'T-OL033-P3', name: 'Made-up jacket of P3', brandPartyId: P3, soldUnderOurName: false }),
      copyRow('Colourway', JKT02_RED, { id: ofP3.colourway, styleId: ofP3.style }),
    ])
    const listed = await ok('styles', 'GET', `/product/styles?status=ALL&limit=200&forOrder=${manual.id}`)
    const rows = new Map((listed.styles as Json[]).map((row) => [row.id as string, row]))
    expect(rows.has(JKT01), "P1's own style").toBe(true)
    expect(rows.has(own.style), 'our own collection').toBe(true)
    expect(rows.has(ofP3.style), "P3's private style for P1's order").toBe(false)
    // P1's list prices SEED-JKT-01 in both colours (420.00, its RED 430.00); no list prices our new jacket. A yes or no, never a price.
    const jkt01 = (rows.get(JKT01)!.colourways as Json[]).filter((colour) => [JKT01_BLK, JKT01_RED].includes(colour.id))
    expect(jkt01.map((colour) => [colour.id, colour.listPriced])).toEqual([
      [JKT01_BLK, true],
      [JKT01_RED, true],
    ])
    expect(rows.get(own.style)!.colourways).toEqual([{ id: own.colourway, code: expect.any(String), name: expect.any(String), listPriced: false }])
    expect(Object.keys(jkt01[0]!).sort()).toEqual(['code', 'id', 'listPriced', 'name'])
    // The plain search is unchanged: a person over every customer finds both new jackets, without colourways.
    const plain = await ok('styles', 'GET', '/product/styles?status=ALL&limit=200&q=T-OL033')
    expect((plain.styles as Json[]).map((row) => row.id).sort()).toEqual([own.style, ofP3.style].sort())
    expect(plain.styles[0]).not.toHaveProperty('colourways')
    // An order the person may not see (another customer's) answers in the words of an unknown one.
    const hidden = await refused('stylesP3', 'GET', `/product/styles?forOrder=${manual.id}`, undefined, 404)
    const unknown = await refused('stylesP3', 'GET', `/product/styles?forOrder=${newId()}`, undefined, 404)
    expect(hidden.message).toBe(unknown.message)
    // P1 rides for the team P3: the team's product is P1's order's to take, also for who has P1 and not the team; in that order alone.
    const found = async (url: string) => ((await ok('stylesP1', 'GET', `/product/styles?status=ALL&limit=200&${url}`)).styles as Json[]).map((row) => row.id)
    expect(await found(`forOrder=${manual.id}`)).toEqual(expect.arrayContaining([JKT01, own.style]))
    expect(await found(`forOrder=${manual.id}`)).not.toContain(ofP3.style)
    const [party] = await admin<{ teamPartyId: string | null }>('SELECT "teamPartyId" FROM "Party" WHERE id = $1', [P1])
    await planted([{ sql: 'UPDATE "Party" SET "teamPartyId" = $2 WHERE id = $1', values: [P1, P3] }])
    try {
      expect(await found(`forOrder=${manual.id}`)).toEqual(expect.arrayContaining([JKT01, own.style, ofP3.style]))
      expect(await found('q=T-OL033')).toEqual([own.style])
    } finally {
      await planted([{ sql: 'UPDATE "Party" SET "teamPartyId" = $2 WHERE id = $1', values: [P1, party!.teamPartyId] }])
    }
  })
})
// ── end B-OL-033 ──

// ── B-OP-013 (order page plan N2, D1 + D3; 13-backend §1.3): each preview says what the apply then does, for Sales and the Owner ──
/** Rows written whole, the database's rules off for them (as an import would). */
async function planted(rows: readonly { sql: string; values: unknown[] }[]): Promise<void> {
  await h.db.admin.query('BEGIN')
  try {
    await h.db.admin.query("SET LOCAL session_replication_role = 'replica'")
    for (const row of rows) await h.db.admin.query(row.sql, row.values)
    await h.db.admin.query('COMMIT')
  } catch (error) {
    await h.db.admin.query('ROLLBACK')
    throw error
  }
}
const copyRow = (table: string, from: string, over: Json) => ({ sql: `INSERT INTO "${table}" SELECT * FROM jsonb_populate_record(NULL::"${table}", (SELECT to_jsonb(r) || $1::jsonb FROM "${table}" r WHERE r.id = $2::uuid))`, values: [JSON.stringify(over), from] })
let copies = 0
/**
 * SEED-SO-0002 copied whole, nothing shipped (IN_PRODUCTION): its lines BLK 1/2/1 and RED 1/1/1 of 50/52/54, made by a copy of
 * WO-0001 (in progress, both colours, nothing cut on the copy) and of WO-0002 (a DRAFT of one cell, BLK 52).
 */
async function orderInWork(): Promise<{ id: string; version: number; blk: Json; red: Json; inProgress: string; draft: string }> {
  const source = seeded.money.shipping.quality.production.salesOrderId
  const tag = `T-OP013-${++copies}`
  const lines = await admin<{ id: string }>('SELECT id::text AS id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq', [source])
  const lineIds = lines.map((line) => line.id)
  const sizes = await admin<{ id: string; lineId: string }>('SELECT id::text AS id, "lineId"::text AS "lineId" FROM "SalesOrderLineSize" WHERE "lineId" = ANY($1::uuid[])', [lineIds])
  const cells = await admin<{ id: string; workOrderId: string; salesOrderLineId: string }>('SELECT id::text AS id, "workOrderId"::text AS "workOrderId", "salesOrderLineId"::text AS "salesOrderLineId" FROM "WorkOrderSize" WHERE "salesOrderLineId" = ANY($1::uuid[])', [lineIds])
  const workOrders = await admin<{ id: string; status: string }>('SELECT id::text AS id, status::text AS status FROM "WorkOrder" WHERE id = ANY($1::uuid[]) ORDER BY number', [[...new Set(cells.map((cell) => cell.workOrderId))]])
  const orderId = newId()
  const lineOf = new Map(lineIds.map((id) => [id, newId()]))
  const workOrderOf = new Map(workOrders.map((row) => [row.id, newId()]))
  const seq = (await one<{ seq: number }>('SELECT coalesce(max(o."customerSeq"), 0) + 1 AS seq FROM "SalesOrder" o JOIN "SalesOrder" f ON f.id = $1 WHERE o."tenantId" = f."tenantId" AND o."companyId" = f."companyId" AND o."partyId" = f."partyId"', [source])).seq
  await planted([
    copyRow('SalesOrder', source, { id: orderId, number: tag, status: 'IN_PRODUCTION', version: 1, reapprovalNeededAt: null, customerSeq: seq }),
    ...lineIds.map((id) => copyRow('SalesOrderLine', id, { id: lineOf.get(id), orderId, closedShortQuantity: null, closedShortAt: null, closedShortById: null, closeShortReason: null, closedShortReasonCode: null, version: 1 })),
    ...sizes.map((size) => copyRow('SalesOrderLineSize', size.id, { id: newId(), lineId: lineOf.get(size.lineId) })),
    ...workOrders.map((row, index) => copyRow('WorkOrder', row.id, { id: workOrderOf.get(row.id), number: `${tag}-WO${index + 1}`, batchNumber: row.status === 'DRAFT' ? null : `${tag}-BT${index + 1}`, version: 1 })),
    ...cells.map((cell) => copyRow('WorkOrderSize', cell.id, { id: newId(), workOrderId: workOrderOf.get(cell.workOrderId), salesOrderLineId: lineOf.get(cell.salesOrderLineId), version: 1 })),
  ])
  const record = await recordOf(orderId)
  return {
    id: orderId,
    version: record.version,
    blk: record.lines.find((line: Json) => line.colourway.code === 'BLK'),
    red: record.lines.find((line: Json) => line.colourway.code === 'RED'),
    inProgress: workOrderOf.get(workOrders.find((row) => row.status !== 'DRAFT')!.id)!,
    draft: workOrderOf.get(workOrders.find((row) => row.status === 'DRAFT')!.id)!,
  }
}
/** BLK 52 down from 2 to 1: the DRAFT's one cell goes (it is cancelled), the work order in progress makes one less. */
const fewerBlack = (order: { blk: Json; red: Json }) => ({ reason: 'One black 52 less.', lines: [{ id: order.blk.id, sizes: grid([['50', 1], ['52', 1], ['54', 1]]) }, { id: order.red.id }] })
/** The plan's rows as the apply answers them: the ones that follow now, and the ones that wait. */
const asApplied = (plan: Json[]) => plan.filter((row) => row.appliesNow).map((row) => [row.workOrderId, row.number, row.route, row.reprint])
const asWaiting = (plan: Json[]) => plan.filter((row) => !row.appliesNow).map((row) => [row.workOrderId, row.number, row.held])
const cellsOfWorkOrder = (workOrderId: string) => admin<{ size: string; quantity: number }>('SELECT size, quantity FROM "WorkOrderSize" WHERE "workOrderId" = $1 ORDER BY "colourwayId", size', [workOrderId])
const statusOfWorkOrder = async (workOrderId: string) => (await one<{ status: string }>('SELECT status::text AS status FROM "WorkOrder" WHERE id = $1', [workOrderId])).status

describe('B-OP-013: the previews say what the work orders will do — and the apply then does exactly that', () => {
  it('Sales: the DRAFT follows in the click, the work order in progress waits for production; nothing named to Sales', async () => {
    const order = await orderInWork()
    const preview = await ok('sales', 'POST', `${orderUrl(order.id)}/amendments/preview`, fewerBlack(order))
    expect(preview).toMatchObject({ ok: true, workOrders: { extra: [], needsOutcome: false } })
    const plan = preview.workOrders.plan as Json[]
    expect(plan.map((row) => [row.kind, row.route, row.appliesNow, row.cells.map((cell: Json) => [cell.size, cell.from, cell.to, cell.cut])])).toEqual([
      ['LOWER_TO_ORDER', 'CANCEL_WORK_ORDER', true, [['52', 1, 0, 0]]],
      ['LOWER_TO_ORDER', 'LOWER_RELEASED', false, [['52', 2, 1, 0]]],
    ])
    // The wall: Sales holds no workorders.view — no id, number or status, words that name no work order.
    for (const row of plan) expect(row).toMatchObject({ workOrderId: null, number: null, status: null })
    expect(plan[1]).toMatchObject({ held: { en: 'A work order waits: production applies the change on its own page.' }, reprint: true })
    const applied = await ok('sales', 'POST', `${orderUrl(order.id)}/amendments`, { version: order.version, ...fewerBlack(order) }, 201)
    expect(applied.workOrders.applied.map((entry: Json) => [entry.workOrderId, entry.number, entry.route, entry.reprint])).toEqual(asApplied(plan))
    expect(applied.workOrders.waiting.map((entry: Json) => [entry.workOrderId, entry.number, entry.words])).toEqual(asWaiting(plan))
    expect(await statusOfWorkOrder(order.draft)).toBe('CANCELLED')
    expect((await cellsOfWorkOrder(order.inProgress)).find((cell) => cell.size === '52' && cell.quantity === 2)).toBeDefined()
  })

  it('the Owner: both follow in the click, the one in progress lowered with its reprint mark — as the preview said', async () => {
    const order = await orderInWork()
    const preview = await ok('owner', 'POST', `${orderUrl(order.id)}/amendments/preview`, fewerBlack(order))
    const plan = preview.workOrders.plan as Json[]
    expect(plan.map((row) => [row.workOrderId, row.status === 'DRAFT', row.route, row.appliesNow, row.held, row.reprint])).toEqual([
      [order.draft, true, 'CANCEL_WORK_ORDER', true, null, false],
      [order.inProgress, false, 'LOWER_RELEASED', true, null, true],
    ])
    expect(plan.every((row) => typeof row.number === 'string' && row.number.startsWith('T-OP013-'))).toBe(true)
    const applied = await ok('owner', 'POST', `${orderUrl(order.id)}/amendments`, { version: order.version, ...fewerBlack(order) }, 201)
    expect(applied.workOrders.applied.map((entry: Json) => [entry.workOrderId, entry.number, entry.route, entry.reprint])).toEqual(asApplied(plan))
    expect(applied.workOrders.waiting).toEqual([])
    expect(await statusOfWorkOrder(order.draft)).toBe('CANCELLED')
    expect((await cellsOfWorkOrder(order.inProgress)).filter((cell) => cell.size === '52').map((cell) => cell.quantity).sort()).toEqual([1, 1])
  })

  it('the close of lines has its preview: what it closes, and each work order as the close then carries it', async () => {
    const order = await orderInWork()
    const body = { lineIds: [order.blk.id] }
    const preview = await ok('owner', 'POST', `${orderUrl(order.id)}/close-lines/preview`, body)
    expect(preview).toMatchObject({ ok: true, version: order.version, problems: [], closed: [{ lineId: order.blk.id, seq: order.blk.seq, closedShortQuantity: 4 }], workOrders: { extra: [], needsOutcome: false } })
    // The rows in the gap's order (its sizes as read): compared by route here, and row for row with the close's answer below.
    const plan = preview.workOrders.plan as Json[]
    expect(plan.map((row) => [row.workOrderId, row.route, row.appliesNow]).sort((a, b) => String(a[1]).localeCompare(String(b[1])))).toEqual([
      [order.draft, 'CANCEL_WORK_ORDER', true],
      [order.inProgress, 'LOWER_RELEASED', true],
    ])
    // Nothing was written by the preview.
    expect(await statusOfWorkOrder(order.draft)).toBe('DRAFT')
    const closed = await ok('owner', 'POST', `${orderUrl(order.id)}/close-lines`, { version: preview.version, reason: 'The customer takes the red ones only.', ...body })
    expect(closed.closed).toEqual(preview.closed)
    expect(closed.workOrders.applied.map((entry: Json) => [entry.workOrderId, entry.number, entry.route, entry.reprint])).toEqual(expect.arrayContaining(asApplied(plan)))
    expect(closed.workOrders.applied).toHaveLength(plan.length)
    expect(closed.workOrders.waiting).toEqual([])
    // A state that takes no close is a 409, as the close; a line named twice comes back as a problem.
    const twice = await ok('owner', 'POST', `${orderUrl(order.id)}/close-lines/preview`, { lineIds: [order.red.id, order.red.id] })
    expect(twice).toMatchObject({ ok: false, workOrders: null, problems: [{ path: 'body/lineIds/1', message: 'This line is named twice.' }] })
  })

  it('the cancel check names each work order too; its extra pieces never hold the cancel (production decides without an outcome)', async () => {
    const order = await orderInWork()
    // Every line wants none: each work order's every cell goes to 0, so each is cancelled (nothing is cut on the copies).
    const sales = await ok('sales', 'GET', `${orderUrl(order.id)}/cancel-check`)
    expect(sales.workOrders).toMatchObject({ extra: [], needsOutcome: false, words: null })
    expect((sales.workOrders.plan as Json[]).map((row) => [row.route, row.appliesNow, row.number]).sort((a, b) => Number(b[1]) - Number(a[1]))).toEqual([
      ['CANCEL_WORK_ORDER', true, null],
      ['CANCEL_WORK_ORDER', false, null],
    ])
    // What applies now for them is the draft alone, which they may not see: the cancel can be taken back.
    expect(sales.forGood).toBe(false)
    const owner = await ok('owner', 'GET', `${orderUrl(order.id)}/cancel-check`)
    expect(owner.forGood).toBe(true)
    expect((owner.workOrders.plan as Json[]).map((row) => [row.workOrderId, row.appliesNow]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual(
      [
        [order.draft, true],
        [order.inProgress, true],
      ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    )
  })

  it('the wall: another customer\'s order is not found, in the words of an unknown id; Sales without the right is refused', async () => {
    const order = await orderInWork()
    const unknown = await refused('salesP3', 'POST', `${orderUrl(newId())}/close-lines/preview`, {}, 404)
    const walled = await refused('salesP3', 'POST', `${orderUrl(order.id)}/close-lines/preview`, {}, 404)
    expect(walled).toMatchObject({ code: 'not_found', message: 'Sales order not found.' })
    expect(walled.message).toBe(unknown.message)
    expect(JSON.stringify(walled)).not.toContain('T-OP013-')
    await refused('viewer', 'POST', `${orderUrl(order.id)}/close-lines/preview`, {}, 403)
  })
})
// ── end B-OP-013 ──

// ── B-OP-014 (order page plan N1; 13-backend §1.4): a line in work orders left out of an amendment is closed short in its command ──
describe('B-OP-014: a line work orders make, left out of an amendment, is closed short — its cut pieces need their outcome', () => {
  it('held without the outcome (nothing written); with it ONE command closes the line short, never deleted, and its gap goes to the work orders', async () => {
    const order = await orderInWork()
    // 2 of the BLK 52 pieces on the work order in progress are bundled: cut.
    const cell = await one<{ id: string }>(`SELECT id::text AS id FROM "WorkOrderSize" WHERE "workOrderId" = $1 AND "salesOrderLineId" = $2 AND size = '52'`, [order.inProgress, order.blk.id])
    await planted([{ sql: `INSERT INTO "Bundle" (id, "tenantId", "siteId", "workOrderId", "workOrderSizeId", code, quantity) SELECT $1, "tenantId", "siteId", $2, $3, $4, 2 FROM "WorkOrderSize" WHERE id = $3::uuid`, values: [newId(), order.inProgress, cell.id, `T-OP014-BN-${cell.id.slice(-8)}`] }])
    const body = { reason: 'The customer drops the black jackets.', lines: [{ id: order.red.id }] }

    const preview = await ok('sales', 'POST', `${orderUrl(order.id)}/amendments/preview`, body)
    expect(preview).toMatchObject({ ok: false, problems: [], workOrders: { needsOutcome: true, words: { en: 'Choose what happens to the 2 extra pieces' } } })
    expect(preview.diff.lines.map((line: Json) => [line.change, line.lineId, line.piecesBefore, line.piecesAfter, line.closedShort])).toEqual([['REMOVED', order.blk.id, 4, 0, true]])
    // s2-lines-tabs (R6): the line taken out leaves the order's money, as a line deleted before (a close by "Close line" moves none).
    // B-CP-011: the money is the Owner's read (the same preview, nothing written); the seller's leaves it out.
    expect(preview.diff).toMatchObject({ reacceptanceNeeded: true })
    expect(preview.diff).not.toHaveProperty('netAmountBefore')
    const pricedPreview = await ok('owner', 'POST', `${orderUrl(order.id)}/amendments/preview`, body)
    const blkNet = Number((await one('SELECT "netAmount"::int AS net FROM "SalesOrderLine" WHERE id = $1', [order.blk.id])).net)
    const redNet = Number((await one('SELECT "netAmount"::int AS net FROM "SalesOrderLine" WHERE id = $1', [order.red.id])).net)
    expect(blkNet).toBeGreaterThan(0)
    expect(pricedPreview.diff).toMatchObject({ netAmountAfter: redNet, reacceptanceNeeded: true })
    expect(preview.workOrders.extra.map((entry: Json) => [entry.size, entry.count])).toEqual([['52', 2]])

    const held = await refused('sales', 'POST', `${orderUrl(order.id)}/amendments`, { version: order.version, ...body }, 409)
    expect(held.issues).toEqual([{ path: 'refusal/EXTRA_OUTCOME', message: 'Choose what happens to the 2 extra pieces', words: { en: 'Choose what happens to the 2 extra pieces', it: 'Scegli cosa fare dei 2 pezzi in più' } }])
    expect(await one('SELECT "closedShortQuantity" AS closed FROM "SalesOrderLine" WHERE id = $1', [order.blk.id])).toEqual({ closed: null })

    const applied = await ok('sales', 'POST', `${orderUrl(order.id)}/amendments`, { version: order.version, ...body, extraOutcome: 'LEFTOVER' }, 201)
    expect(await one('SELECT "closedShortQuantity" AS closed, "closeShortReason" AS reason, "closedShortById"::text AS by FROM "SalesOrderLine" WHERE id = $1', [order.blk.id])).toEqual({ closed: 4, reason: body.reason, by: SALES_ACTOR })
    expect(applied.order.lines.find((line: Json) => line.id === order.blk.id)).toMatchObject({ closedShort: { quantity: 4, reason: body.reason } })
    expect(applied.amendment.diff.lines).toEqual([expect.objectContaining({ change: 'REMOVED', lineId: order.blk.id, closedShort: true })])
    expect(await one('SELECT "takenOut", "netAmount"::int AS net, "vatAmount"::int AS vat, quantity FROM "SalesOrderLine" WHERE id = $1', [order.blk.id])).toEqual({ takenOut: true, net: 0, vat: 0, quantity: 4 })
    expect((await recordOf(order.id, 'owner')).netAmount).toBe(redNet)
    expect(applied.order.progress).toMatchObject({ ordered: order.red.quantity, closedShort: 0 })
    // The work orders, as the preview said: the DRAFT's one cell (BLK 52) goes with the click, so it is cancelled; the work order in
    // progress waits for production (Sales holds no workorders.manage) with its 2 cut pieces kept as leftover — never below cut.
    expect(applied.workOrders.applied.map((entry: Json) => entry.route)).toEqual(['CANCEL_WORK_ORDER'])
    expect(applied.workOrders.waiting).toHaveLength(1)
    expect(await statusOfWorkOrder(order.draft)).toBe('CANCELLED')
    expect(await one(`SELECT status::text AS status, "extraOutcome"::text AS outcome, extra FROM "WorkOrderChange" WHERE "workOrderId" = $1 AND "amendmentId" = $2`, [order.inProgress, applied.amendment.id])).toMatchObject({
      status: 'PROPOSED',
      outcome: 'LEFTOVER',
      extra: [expect.objectContaining({ workOrderSizeId: cell.id, size: '52', count: 2 })],
    })
    // Announced as a close of lines is (the floor's note, the settlement), beside the amendment.
    expect((await events('sales_order.lines_closed', order.id)).map((event) => event.payload)).toEqual([expect.objectContaining({ change: 'CLOSED', lineIds: [order.blk.id], partyId: P1 })])
    expect((await events('sales_order.amended', order.id)).map((event) => event.payload.lineIds)).toEqual([[order.blk.id]])
  })

  it('R6: a line nothing refers to is taken out, never deleted, and counts in no total, as the order without it; put back, it counts again', async () => {
    const typed = (await ok('owner', 'POST', '/sales/orders/manual', { ...MANUAL, customerRef: 'PO-S2-R6' }, 201)).order
    // The same order made without the line: what main showed once the line was deleted.
    const without = (await ok('owner', 'POST', '/sales/orders/manual', { ...MANUAL, customerRef: 'PO-S2-R6-WITHOUT', lines: [MANUAL.lines[0]] }, 201)).order
    /** Every sum of an order a person reads: header, pieces, the orders list, the steps, the paper, the price check. */
    const sums = async (id: string, number: string) => {
      const record = await recordOf(id, 'owner')
      const row = (await ok('owner', 'GET', `/sales/orders?q=${number}`)).orders[0]
      const schedule = await ok('owner', 'GET', `${orderUrl(id)}/schedule`)
      const check = await ok('owner', 'GET', `${orderUrl(id)}/price-check`)
      return {
        header: [record.netAmount, record.vatAmount, record.grossAmount, record.costAmount],
        pieces: [record.progress.ordered, record.progress.toShip, record.progress.closedShort],
        list: [row.lineCount, row.units, row.netAmount, row.grossAmount],
        steps: schedule.openAmount,
        check: [check.lines.length, check.total.ourPrice ?? null],
      }
    }
    const [blk, red] = typed.lines
    const open = async () => Number((await one(`SELECT coalesce(sum(amount), 0)::int AS total FROM "SalesOrderMilestone" WHERE "orderId" = $1 AND status <> 'CANCELLED'`, [typed.id])).total)
    const whole = await open()
    const before = await sums(typed.id, typed.number)
    const applied = await ok('sales', 'POST', `${orderUrl(typed.id)}/amendments`, { version: typed.version, reason: 'Made-up: no red ones.', lines: [{ id: blk.id }] }, 201)
    expect(applied.amendment.diff.lines).toEqual([expect.objectContaining({ change: 'REMOVED', lineId: red.id, piecesAfter: 0, closedShort: true })])
    expect(applied.order.lines.find((line: Json) => line.id === red.id).closedShort).toMatchObject({ quantity: red.quantity, reason: 'Made-up: no red ones.' })
    expect(await admin('SELECT size FROM "SalesOrderLineSize" WHERE "lineId" = $1', [red.id])).toHaveLength(red.sizes.length)
    expect(await sums(typed.id, typed.number)).toEqual(await sums(without.id, without.number))
    expect(await open()).toBe(without.grossAmount)
    expect(await one('SELECT "takenOut", "netAmount"::int AS net, "unitPrice"::float AS price FROM "SalesOrderLine" WHERE id = $1', [red.id])).toEqual({ takenOut: true, net: 0, price: 400 })
    // The database holds the rule: a line taken out never carries money, and the mark never stands without the close.
    await expect(admin('UPDATE "SalesOrderLine" SET "netAmount" = 1 WHERE id = $1', [red.id])).rejects.toThrow(/taken out/)
    await expect(admin('UPDATE "SalesOrderLine" SET "takenOut" = true WHERE id = $1', [blk.id])).rejects.toThrow(/taken out/)
    // Another change of the order leaves it out of the money still.
    const again = await ok('owner', 'POST', `${orderUrl(typed.id)}/amendments`, { version: applied.order.version, reason: 'Made-up: one more black.', lines: [{ id: blk.id, sizes: grid([['50', 3], ['52', 2]]) }, { id: red.id }] }, 201)
    expect(again.order).toMatchObject({ netAmount: 210_000, grossAmount: 256_200 })
    const down = await ok('owner', 'POST', `${orderUrl(typed.id)}/amendments`, { version: again.order.version, reason: 'Made-up: as before.', lines: [{ id: blk.id, sizes: grid([['50', 2], ['52', 2]]) }, { id: red.id }] }, 201)
    const back = await ok('sales', 'POST', `${orderUrl(typed.id)}/reopen-lines`, { version: down.order.version, lineIds: [red.id] })
    expect(back.order.lines.find((line: Json) => line.id === red.id)).toMatchObject({ closedShort: null, takenOut: false })
    expect(await open()).toBe(whole)
    expect(await sums(typed.id, typed.number)).toEqual(before)
  })

  it('R6: the only line may be taken out when the same change adds a new one; "Close line" moves no money, as today', async () => {
    const typed = (await ok('owner', 'POST', '/sales/orders/manual', { ...MANUAL, customerRef: 'PO-S2-R6-SWAP', lines: [MANUAL.lines[0]] }, 201)).order
    const swapped = await ok('owner', 'POST', `${orderUrl(typed.id)}/amendments`, { version: typed.version, reason: 'Made-up: another jacket.', lines: [MANUAL.lines[1]] }, 201)
    expect(swapped.order).toMatchObject({ netAmount: 120_000, grossAmount: 146_400, progress: { ordered: 3, closedShort: 0 } })
    const two = (await ok('owner', 'POST', '/sales/orders/manual', { ...MANUAL, customerRef: 'PO-S2-R6-CLOSE' }, 201)).order
    const closed = await ok('owner', 'POST', `${orderUrl(two.id)}/close-lines`, { version: two.version, reason: 'Made-up: not made.', lineIds: [two.lines[1].id] })
    expect(closed.order).toMatchObject({ netAmount: two.netAmount, grossAmount: two.grossAmount, progress: { ordered: 7, closedShort: 3 } })
    expect(closed.order.lines.find((line: Json) => line.id === two.lines[1].id)).toMatchObject({ takenOut: false, netAmount: two.lines[1].netAmount })
  })

  it('a line closed short already is never left out; reopen it first', async () => {
    const order = await orderInWork()
    const closed = await ok('sales', 'POST', `${orderUrl(order.id)}/close-lines`, { version: order.version, reason: 'No red after all.', lineIds: [order.red.id] })
    const refusedLeave = await ok('sales', 'POST', `${orderUrl(order.id)}/amendments/preview`, { reason: 'Only black.', lines: [{ id: order.blk.id }] })
    expect(refusedLeave).toMatchObject({ ok: false, diff: null, problems: [{ path: 'body/lines', message: `Line ${order.red.seq} is closed short: reopen it before removing it.` }] })
    expect(closed.order.version).toBeGreaterThan(order.version)
  })
})
// ── end B-OP-014 ──

// ── B-OP-014 fix (lead, A07): putting back a change that closed a line short reopens that line, as Reopen lines does ──
describe('B-OP-014: the put-back of a change that closed a line short reopens it', () => {
  it('the customer refused the change: its put-back reopens the line, the price comes back, the waiting work-order change goes stale', async () => {
    const order = await orderInWork()
    // B-CP-011: the price is read by the Owner and typed by the person with the price role (no work-order right, as Sales: the
    // work order in progress waits); the seller may not send it.
    const before = await recordOf(order.id, 'owner')
    const red = before.lines.find((line: Json) => line.id === order.red.id)
    // B-OL-005 (order lines plan D3): the total goes down, so the office ticks the customer's re-acceptance itself (else not asked).
    const body = { reason: 'The customer drops the black jackets; the red ones at a new price.', lines: [{ id: order.red.id, unitPrice: '1.00' }], askCustomer: true }
    await refused('sales', 'POST', `${orderUrl(order.id)}/amendments`, { version: order.version, ...body }, 403)
    const applied = await ok('pricedSales', 'POST', `${orderUrl(order.id)}/amendments`, { version: order.version, ...body }, 201)
    expect(applied.amendment).toMatchObject({ reacceptance: 'NEEDED' })
    expect(await one('SELECT "closedShortQuantity" AS closed, "netAmount"::int AS net FROM "SalesOrderLine" WHERE id = $1', [order.blk.id])).toEqual({ closed: 4, net: 0 })
    const waiting = await one<{ id: string; status: string }>(`SELECT id::text AS id, status::text AS status FROM "WorkOrderChange" WHERE "amendmentId" = $1 AND "workOrderId" = $2`, [applied.amendment.id, order.inProgress])
    expect(waiting.status).toBe('PROPOSED')
    // The customer refuses the revised order (its REVISED_ORDER answer): the change may be put back.
    await planted([
      {
        sql: `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", status, "answeredAt", answer) VALUES ($1, $2, $3, 'SalesOrderAmendment', $4, $5, 'REVISED_ORDER', 'Made-up: do you accept the revised order?', now() + interval '2 days', 'REFUSED', now(), 'Made-up: no.')`,
        values: [newId(), T, companyA, applied.amendment.id, P1],
      },
    ])
    expect((await ok('sales', 'GET', `${orderUrl(order.id)}/changes`)).changes[0]).toMatchObject({ id: applied.amendment.id, putBack: { may: true, why: null } })
    // B-OC-010 (order changes tab R6a): the customer's no offers the restore to a reader with orders.manage; B-OC-011: how it said no.
    expect((await ok('sales', 'GET', `${orderUrl(order.id)}/changes`)).changes[0]).toMatchObject({ putBack: { offered: true }, customer: { decision: 'REFUSED', via: null } })
    const put = await ok('sales', 'POST', `${orderUrl(order.id)}/changes/${applied.amendment.id}/put-back`, { version: applied.order.version }, 201)
    // Reopened as Reopen lines reopens it: the four columns and the code cleared; the order as it was before the change.
    expect(await one('SELECT "closedShortQuantity" AS closed, "closedShortAt" AS at, "closedShortById" AS by, "closeShortReason" AS reason, "closedShortReasonCode" AS code FROM "SalesOrderLine" WHERE id = $1', [order.blk.id])).toEqual({ closed: null, at: null, by: null, reason: null, code: null })
    // B-CP-011: the price that came back is the Owner's read.
    const after = await recordOf(order.id, 'owner')
    expect(after.lines.find((line: Json) => line.id === order.red.id)).toMatchObject({ unitPrice: red.unitPrice })
    // s2-lines-tabs (R6): the line put back takes its money again.
    expect(after.lines.find((line: Json) => line.id === order.blk.id)).toMatchObject({ takenOut: false, netAmount: before.lines.find((line: Json) => line.id === order.blk.id).netAmount })
    expect(put.order.lines.find((line: Json) => line.id === order.blk.id)).toMatchObject({ closedShort: null })
    expect(put.change.diff.lines).toEqual(expect.arrayContaining([expect.objectContaining({ lineId: order.blk.id, change: 'CHANGED', reopened: true, closedShort: false, piecesBefore: 0, piecesAfter: 4 })]))
    expect((await events('sales_order.lines_closed', order.id)).map((event) => [event.payload.change, event.payload.lineIds])).toEqual([
      ['CLOSED', [order.blk.id]],
      ['REOPENED', [order.blk.id]],
    ])
    // What the change proposed and nobody applied is no longer needed.
    expect((await one<{ status: string }>('SELECT status::text AS status FROM "WorkOrderChange" WHERE id = $1', [waiting.id])).status).toBe('STALE')
    expect((await one(`SELECT after FROM "AuditLog" WHERE action = 'orders.amend' AND "recordId" = $1 ORDER BY at DESC LIMIT 1`, [order.id])).after).toMatchObject({ reopenedLineIds: [order.blk.id] })
  })
})
// ── end B-OP-014 fix ──

describe('the cancel with its impact check (SAL-211)', () => {
  it('SEED-SO-0002: names what stops it (a draft work order, goods that left, a draft invoice) and what it would leave behind', async () => {
    const so2 = seeded.money.shipping.quality.production.salesOrderId
    const check = await ok('sales', 'GET', `${orderUrl(so2)}/cancel-check`)
    expect(check.impact.cancellable).toBe(false)
    expect(check.impact.blocks.map((item: Json) => item.code)).toEqual(['DRAFT_WORK_ORDERS', 'SHIPPED', 'INVOICE_DRAFT'])
    expect(check.impact.leavesBehind.map((item: Json) => item.code)).toEqual(expect.arrayContaining(['WORK_ORDERS_OPEN', 'LEATHER_CUT']))
    expect(check.leatherCut).toEqual([expect.objectContaining({ number: 'SEED-WO-0001', hides: 1 })])
    const refusedCancel = await refused('sales', 'POST', `${orderUrl(so2)}/cancel`, { version: (await recordOf(so2)).version, reason: 'The customer withdrew.' }, 409)
    expect(refusedCancel.message).toMatch(/draft work orders cancelled first \(SEED-WO-0002\)/)
    expect(refusedCancel.message).toMatch(/a fiscal document is never deleted|Draft invoices of the order/)
  })

  it('a typed order: its open deposit and steps are cancelled with it, the typed number confirms it', async () => {
    const second = (await ok('sales', 'POST', '/sales/orders/manual', { ...MANUAL, customerRef: 'PO-REPEAT-78', lines: [MANUAL.lines[0]] }, 201)).order
    // B-CP-011: the amounts it touches are the Owner's read.
    const check = await ok('owner', 'GET', `${orderUrl(second.id)}/cancel-check`)
    expect(check.impact).toMatchObject({ cancellable: true, blocks: [], leavesBehind: [] })
    expect(check.forGood).toBe(false)
    // B-W2a-F2: the deposit and the balance's own request, both open, are cancelled with it.
    expect(check.impact.touches.map((item: Json) => [item.code, item.amount, item.message])).toEqual([
      ['DEPOSITS_CANCELLED', 204_960, 'The deposit and the balance before shipping not paid yet are cancelled with the order: the customer is no longer asked for them.'],
      ['PAYMENT_STEPS_CANCELLED', 204_960, '2 open step(s) of the payment schedule are cancelled.'],
    ])
    const wrong = await refused('sales', 'POST', `${orderUrl(second.id)}/cancel`, { version: second.version, reason: 'Duplicate order.', confirmNumber: 'SO-WRONG' }, 400)
    expect(wrong.issues).toEqual([{ path: 'body/confirmNumber', message: `Type ${second.number} to confirm.` }])
    const cancelled = await ok('sales', 'POST', `${orderUrl(second.id)}/cancel`, { version: second.version, reason: 'Duplicate order.', confirmNumber: second.number })
    expect(cancelled.order).toMatchObject({ status: 'CANCELLED', cancelReason: 'Duplicate order.' })
    expect(cancelled.impact.touches.map((item: Json) => item.code)).toEqual(['DEPOSITS_CANCELLED', 'PAYMENT_STEPS_CANCELLED'])
    const schedule = await ok('sales', 'GET', `${orderUrl(second.id)}/schedule`)
    expect(schedule.steps).toEqual([])
    expect(schedule.cancelled.map((step: Json) => step.statusNote)).toEqual([`Order ${second.number} cancelled: Duplicate order.`, `Order ${second.number} cancelled: Duplicate order.`])
    expect(await admin('SELECT status::text AS status FROM "DepositRequest" WHERE "orderId" = $1', [second.id])).toEqual([{ status: 'CANCELLED' }, { status: 'CANCELLED' }])
  })

  it('SEED-SO-0001: a paid deposit and its deposit invoice are left behind, named; the cancelled order copies as a new quote', async () => {
    const so1 = await recordOf(seeded.money.sales.orderId)
    const cancelled = await ok('sales', 'POST', `${orderUrl(so1.id)}/cancel`, { version: so1.version, reason: 'The brand stopped the line.' })
    expect(cancelled.order.status).toBe('CANCELLED')
    const paid = cancelled.impact.leavesBehind.find((item: Json) => item.code === 'DEPOSIT_PAID')
    expect(paid).toMatchObject({ refs: expect.arrayContaining([expect.objectContaining({ type: 'Invoice', number: 'FT-2026-00003' })]) })
    expect(cancelled.paidDepositRequestIds).toEqual([seeded.money.sales.depositRequestId])
    const copy = await ok('sales', 'POST', `${orderUrl(so1.id)}/copy-as-quote`, {}, 201)
    expect(copy.quote).toMatchObject({ status: 'DRAFT', partyId: P1 })
    expect(copy.quote.lines.length).toBe(so1.lines.length)
    // B-CP-011: the prices copied are the Owner's read; the seller's answer leaves them out.
    expect(copy.quote.lines[0]).not.toHaveProperty('unitPrice')
    const pricedCopy = (await ok('owner', 'GET', `/sales/quotes/${copy.quote.id}`)).quote
    const pricedSource = await recordOf(so1.id, 'owner')
    expect(pricedCopy.lines.map((line: Json) => line.unitPrice)).toEqual(pricedSource.lines.map((line: Json) => line.unitPrice))
    expect(pricedCopy.lines.every((line: Json) => typeof line.unitPrice === 'string')).toBe(true)
    expect((await one(`SELECT after FROM "AuditLog" WHERE action = 'quotes.duplicate' AND "recordId" = $1`, [copy.quote.id])).after).toMatchObject({ from: { orderId: so1.id }, sameCustomer: true })
  })
})

describe('close remaining lines (SAL-210) and reopen them', () => {
  const so2 = () => seeded.money.shipping.quality.production.salesOrderId

  it('the shipped part stays, what is left will not be made: the order is SHIPPED, an approved reduction is done', async () => {
    // WO-0001 released and SH-0001 shipped 2 of 7: the order follows to PARTLY_SHIPPED.
    const production = seeded.money.shipping.quality.production
    await handler('sales.ordersFollowWorkOrders').handle(envelope('workorder.released', { workOrderId: production.workOrderId, number: 'SEED-WO-0001', salesOrderIds: [so2()] }), { caller: systemCaller(), attempt: 1 })
    expect((await recordOf(so2())).status).toBe('PARTLY_SHIPPED')
    // An approved REDUCE (B-W2a-13) of BLK 54 waits for the order line to be lowered.
    const reduceId = newId()
    await admin(
      `INSERT INTO "ReplacementRequest" (id, "tenantId", "companyId", "siteId", "workOrderId", "workOrderSizeId", kind, quantity, reason, status, "createdById", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, $6, 'REDUCE', 1, 'Scrapped at sewing.', 'OPEN', $7, now())`,
      [reduceId, T, companyA, idIn('site:A1'), production.workOrderId, production.cellIds['BLK-54'], newId()],
    )
    await admin(`UPDATE "ReplacementRequest" SET status = 'APPROVED', "decidedAt" = now(), "decidedById" = $2 WHERE id = $1`, [reduceId, newId()])

    const record = await recordOf(so2())
    // B-OP-012: the released SEED-WO-0001's cells as they are before the close.
    const released = () => admin<{ id: string; quantity: number }>('SELECT id::text AS id, quantity FROM "WorkOrderSize" WHERE "workOrderId" = $1 ORDER BY id', [production.workOrderId])
    const releasedBefore = await released()
    expect(record.dailyActions.find((action: Json) => action.action === 'amend')).toMatchObject({ allowed: false })
    await refused('sales', 'POST', `${orderUrl(so2())}/amendments`, { version: record.version, reason: 'More.', lines: record.lines.map((line: Json) => ({ id: line.id })) }, 409)
    // B-OL-004: words are optional now; too many are still refused (nothing written).
    await refused('sales', 'POST', `${orderUrl(so2())}/close-lines`, { version: record.version, reason: 'x'.repeat(1001) }, 400)
    const closed = await ok('sales', 'POST', `${orderUrl(so2())}/close-lines`, { version: record.version, reason: 'The customer takes what shipped; the rest is not made.' })
    expect(closed.closed.map((line: Json) => [line.seq, line.closedShortQuantity])).toEqual([
      [10, 3],
      [20, 2],
    ])
    expect(closed.reducesDone).toEqual([reduceId])
    expect((await one('SELECT status, "doneAt" FROM "ReplacementRequest" WHERE id = $1', [reduceId])).status).toBe('DONE')
    expect(closed.order).toMatchObject({ status: 'SHIPPED', progress: { ordered: 7, shipped: 2, toShip: 0, closedShort: 5 } })
    expect(closed.order.lines[0].closedShort).toMatchObject({ quantity: 3, byId: SALES_ACTOR, reason: 'The customer takes what shipped; the rest is not made.' })
    expect((await events('sales_order.lines_closed', so2())).map((event) => event.payload.change)).toEqual(['CLOSED'])
    expect((await events('sales_order.status_changed', so2())).at(-1)!.payload).toMatchObject({ from: 'PARTLY_SHIPPED', to: 'SHIPPED', by: 'person' })
    // B-OP-012 (D1, the wall): Sales (orders.manage, no workorders.manage nor workorders.view) closes — the released SEED-WO-0001
    // waits for production, untouched; the answer names no work order to a person who does not reach them.
    expect(await released()).toEqual(releasedBefore)
    expect(await admin('SELECT status::text AS status FROM "WorkOrderChange" WHERE "workOrderId" = $1', [production.workOrderId])).toEqual(expect.arrayContaining([{ status: 'PROPOSED' }]))
    expect(closed.workOrders.waiting.length).toBeGreaterThan(0)
    for (const entry of [...closed.workOrders.applied, ...closed.workOrders.waiting]) expect(entry).toMatchObject({ workOrderId: null, number: null })
    for (const entry of closed.workOrders.waiting) expect(entry.words).toEqual({ en: 'A work order waits: production applies the change on its own page.', it: 'Un ordine di lavoro è in attesa: la modifica la applica la produzione dalla sua pagina.' })
    expect(JSON.stringify(closed.workOrders)).not.toMatch(/SEED-WO-/)
  })

  it('reopen lines: the closed pieces are back to ship, the order PARTLY_SHIPPED again', async () => {
    const record = await recordOf(so2())
    const reopened = await ok('sales', 'POST', `${orderUrl(so2())}/reopen-lines`, { version: record.version, reason: 'The customer wants the rest after all.', lineIds: [record.lines[0].id] })
    expect(reopened.reopened).toEqual([record.lines[0].id])
    expect(reopened.order).toMatchObject({ status: 'PARTLY_SHIPPED', progress: { toShip: 3, closedShort: 2 } })
    expect(reopened.order.lines.map((line: Json) => line.closedShort?.quantity ?? null)).toEqual([null, 2])
    const again = await refused('sales', 'POST', `${orderUrl(so2())}/reopen-lines`, { version: reopened.order.version, reason: 'Again.', lineIds: [record.lines[0].id] }, 400)
    expect(again.issues).toEqual([{ path: 'body/lineIds/0', message: 'Line 10 is not closed short.' }])
  })
})

describe('duplicate a quote (SAL-155)', () => {
  it('a new DRAFT with its own number, the lines copied and costed again; for another customer its own terms', async () => {
    const source = (await ok('sales', 'GET', `/sales/quotes/${seeded.money.sales.quoteId}`)).quote
    const copy = await ok('sales', 'POST', `/sales/quotes/${source.id}/duplicate`, { customerRef: 'RFQ-AGAIN' }, 201)
    expect(copy.quote).toMatchObject({ status: 'DRAFT', partyId: P1, customerRef: 'RFQ-AGAIN', current: { revision: 1, status: 'DRAFT' } })
    expect(copy.quote.number).not.toBe(source.number)
    expect(copy.quote.lines.map((line: Json) => [line.colourwayId, line.quantity])).toEqual(source.lines.map((line: Json) => [line.colourwayId, line.quantity]))
    expect(copy.dropped).toEqual([])
    const audit = await one(`SELECT after FROM "AuditLog" WHERE action = 'quotes.duplicate' AND "recordId" = $1`, [copy.quote.id])
    expect(audit.after).toMatchObject({ from: { quoteId: source.id, versionId: source.current.id }, sameCustomer: true })
    expect((await events('quote.created', copy.quote.id)).length).toBe(1)

    const other = await ok('sales', 'POST', `/sales/quotes/${source.id}/duplicate`, { partyId: P3 }, 201)
    expect(other.quote).toMatchObject({ partyId: P3, status: 'DRAFT' })
    expect(other.quote.current.taxMode).toBe('EU_B2B')
    await refused('viewer', 'POST', `/sales/quotes/${source.id}/duplicate`, {}, 403)
  })
})

// ── owr-ov-a5 (BLOCKS A40, A44; the override kit) ──
describe('owr-ov-a5: a line changed in place before print; an order cancelled with its draft work orders', () => {
  it('owr-ov-a5 (BLOCKS A40): before print a line changes colour in place with a reason; once a work order makes it, a stop', async () => {
    const order = (await ok('sales', 'POST', '/sales/orders/manual', { ...MANUAL, customerRef: 'PO-OV5-A40', lines: [MANUAL.lines[0]] }, 201)).order
    const record = await recordOf(order.id)
    const line = record.lines[0]
    const change = { reason: 'Made-up: the customer wants red.', lines: [{ id: line.id, colourwayId: JKT01_RED, sizes: grid([['54', 1]]) }] }
    // The kit's warning, nothing written; a wrong code is no pass.
    const warned = await refused('sales', 'POST', `${orderUrl(order.id)}/amendments`, { version: record.version, ...change }, 409)
    expect(warned.issues).toMatchObject([{ path: 'override/LINE_OTHER_COLOURWAY', message: expect.stringMatching(/changes colour in place/) }])
    expect((await refused('sales', 'POST', `${orderUrl(order.id)}/amendments`, { version: record.version, ...change, override: { reason: 'Made-up: red.', codes: ['FROZEN'] } }, 409)).issues.map((issue: Json) => issue.path)).toEqual(['override/LINE_OTHER_COLOURWAY'])
    const reason = 'Made-up: the customer wants red; nothing is printed yet.'
    // The lead's decision (12-04): a colour change on the same revision, with no route picked and nothing reserved, passes.
    const revision = (await one<{ styleRevisionId: string | null }>(`SELECT "styleRevisionId" FROM "SalesOrderLine" WHERE id = $1`, [line.id])).styleRevisionId
    await ok('sales', 'POST', `${orderUrl(order.id)}/amendments`, { version: record.version, ...change, override: { reason, codes: ['LINE_OTHER_COLOURWAY'] } }, 201)
    expect((await admin(`SELECT "styleId", "colourwayId", "styleRevisionId", quantity FROM "SalesOrderLine" WHERE id = $1`, [line.id]))[0]).toEqual({ styleId: JKT01, colourwayId: JKT01_RED, styleRevisionId: revision, quantity: 1 })
    // A work order makes it now: another colour in place is a stop (remove it and add a new line), with or without a reason.
    await ok('owner', 'POST', '/production/work-orders', { lines: [{ salesOrderLineId: line.id }] }, 201)
    const after = await recordOf(order.id)
    const stop = await call('sales', 'POST', `${orderUrl(order.id)}/amendments`, { version: after.version, reason: 'Made-up: black again.', lines: [{ id: line.id, colourwayId: JKT01_BLK, sizes: grid([['50', 1]]) }], override: { reason, codes: ['LINE_OTHER_COLOURWAY'] } })
    expect(stop.status).not.toBe(201)
    expect(JSON.stringify(stop.body)).toMatch(/Work orders already make line/)
  })

  it('a line that changes its colour: words nobody typed name the new one, in the language of the order; typed words stay, and the person is told', async () => {
    const wordsOf = async (orderId: string): Promise<string | null> => (await recordOf(orderId)).lines[0].description
    const change = async (orderId: string, lineId: string, override: Json = {}) =>
      call('sales', 'POST', `${orderUrl(orderId)}/amendments`, { version: (await recordOf(orderId)).version, reason: 'Made-up: red.', lines: [{ id: lineId, colourwayId: JKT01_RED, sizes: grid([['54', 1]]) }], ...override })
    const pass = { override: { reason: 'Made-up: the customer wants red.', codes: ['LINE_OTHER_COLOURWAY'] } }
    const made = async (more: Json, customerRef: string) => (await ok('sales', 'POST', '/sales/orders/manual', { ...MANUAL, language: 'it', customerRef, lines: [{ ...MANUAL.lines[0], ...more }] }, 201)).order.id as string

    const order = await made({}, 'PO-WORDS-MADE')
    const before = await wordsOf(order)
    expect(before).toMatch(/^SEED-JKT-01 Giacca in pelle seed - /)
    const lineId = (await recordOf(order)).lines[0].id as string
    // A note of the customer typed on the line leaves its words alone: the papers go on naming the product.
    await ok('sales', 'POST', `${orderUrl(order)}/amendments`, { version: (await recordOf(order)).version, reason: 'Made-up: a note.', lineDetails: [{ lineId, customerNote: 'The zip in red, please.' }] }, 201)
    expect((await recordOf(order)).lines[0]).toMatchObject({ description: before, customerNote: 'The zip in red, please.' })
    expect((await change(order, lineId)).body.error.issues[0].message).not.toContain('stay')
    expect((await change(order, lineId, pass)).status).toBe(201)
    const [black, red] = await Promise.all([JKT01_BLK, JKT01_RED].map(async (id) => (await one<{ name: string }>('SELECT name FROM "Colourway" WHERE id = $1', [id])).name))
    expect(await wordsOf(order)).toBe(before!.replace(` - ${black}`, ` - ${red}`))
    expect(await wordsOf(order)).not.toBe(before)

    const typed = await made({ description: 'The black jackets of Anna' }, 'PO-WORDS-TYPED')
    const typedLine = (await recordOf(typed)).lines[0].id as string
    expect((await change(typed, typedLine)).body.error.issues[0].message).toContain('The words typed on line 10 stay: "The black jackets of Anna"')
    expect((await change(typed, typedLine, pass)).status).toBe(201)
    expect(await wordsOf(typed)).toBe('The black jackets of Anna')
  })

  it("owr-ov-a5 (BLOCKS A40; the lead's decision 12-04): material reserved for the line, or a route picked on it when the product changes, is one clear step first", async () => {
    const order = (await ok('sales', 'POST', '/sales/orders/manual', { ...MANUAL, customerRef: 'PO-OV5-A40B', lines: [MANUAL.lines[0]] }, 201)).order
    const lineId = (await recordOf(order.id)).lines[0].id as string
    const row = await one<{ companyId: string; partyId: string; styleRevisionId: string | null }>(`SELECT o."companyId", o."partyId", l."styleRevisionId" FROM "SalesOrderLine" l JOIN "SalesOrder" o ON o.id = l."orderId" WHERE l.id = $1`, [lineId])
    const amend = async (lines: Json[], codes?: string[]) =>
      call('sales', 'POST', `${orderUrl(order.id)}/amendments`, { version: (await recordOf(order.id)).version, reason: 'Made-up: the customer asked.', lines, ...(codes ? { override: { reason: 'Made-up: the customer asked, nothing printed.', codes } } : {}) })
    const colour = [{ id: lineId, colourwayId: JKT01_RED, sizes: grid([['54', 1]]) }]
    const product = [{ id: lineId, styleId: JKT02, colourwayId: JKT02_RED, sizes: grid([['52', 1]]) }]
    const stored = async () => one(`SELECT "styleId", "colourwayId" FROM "SalesOrderLine" WHERE id = $1`, [lineId])

    // 1. Material held for the line (an ACTIVE reservation, before its work order): released first, with a reason or without.
    const site = await one<{ id: string }>(`SELECT id FROM "Site" WHERE "tenantId" = $1 AND "companyId" = $2 ORDER BY id LIMIT 1`, [T, row.companyId])
    const item = await one<{ id: string }>(`SELECT id FROM "Item" WHERE "tenantId" = $1 ORDER BY id LIMIT 1`, [T])
    const reservationId = newId()
    // Test data written past the reservation guard (the planner's reserve is another module's).
    await admin(`DO $$ BEGIN
      SET LOCAL session_replication_role = replica;
      INSERT INTO "Reservation" (id, "tenantId", "companyId", "siteId", kind, "itemId", quantity, "salesOrderLineId", "partyId", status, "createdAt", "updatedAt")
        VALUES ('${reservationId}', '${T}', '${row.companyId}', '${site.id}', 'QUANTITY', '${item.id}', 1, '${lineId}', '${row.partyId}', 'ACTIVE', now(), now());
    END $$`)
    const held = await amend(colour, ['LINE_OTHER_COLOURWAY'])
    expect(held.status).not.toBe(201)
    expect(JSON.stringify(held.body)).toMatch(/Line \d+ has material reserved for it: release it first, or remove it and add a new line\./)
    expect(await stored()).toEqual({ styleId: JKT01, colourwayId: JKT01_BLK })
    // Released, it stops nothing any more.
    await admin(`DO $$ BEGIN
      SET LOCAL session_replication_role = replica;
      UPDATE "Reservation" SET status = 'RELEASED', "releasedAt" = now(), "releaseReason" = 'Made-up: not needed.' WHERE id = '${reservationId}';
    END $$`)

    // 2. A route picked on the line (a MODEL route of its product and revision), test data written past the route guards.
    // The line's revision, else one of its style's (the seeds release none of SEED-JKT-01's: the line names none).
    const revisionId = row.styleRevisionId ?? (await one<{ id: string }>(`SELECT id FROM "StyleRevision" WHERE "styleId" = $1 ORDER BY revision LIMIT 1`, [JKT01])).id
    const routeId = newId()
    await admin(`DO $$ BEGIN
      SET LOCAL session_replication_role = replica;
      INSERT INTO "StyleRoute" (id, "tenantId", "styleId", "revisionId", "companyId", name, kind, "partyId", seq, version, "createdAt", "updatedAt")
        VALUES ('${routeId}', '${T}', '${JKT01}', '${revisionId}', NULL, 'Made-up model route', 'MODEL', NULL, 1, 1, now(), now());
      INSERT INTO "SalesOrderLineRoute" (id, "tenantId", "companyId", "partyId", "salesOrderId", "salesOrderLineId", "styleRouteId", "pickedAt", version, "createdAt", "updatedAt")
        VALUES ('${newId()}', '${T}', '${row.companyId}', '${row.partyId}', '${order.id}', '${lineId}', '${routeId}', now(), 1, now(), now());
    END $$`)
    // Another product: the route would be another product's — a stop (pick none first), with a reason or without; nothing written.
    const routed = await amend(product, ['LINE_OTHER_PRODUCT'])
    expect(routed.status).not.toBe(201)
    expect(JSON.stringify(routed.body)).toMatch(/Line \d+ has a route picked for its product: pick none first, or remove it and add a new line\./)
    expect(await stored()).toEqual({ styleId: JKT01, colourwayId: JKT01_BLK })
    // Another colour on the same product and revision: the picked route still fits — the kit's warning, then done with a reason.
    expect((await amend(colour)).body.error.issues).toMatchObject([{ path: 'override/LINE_OTHER_COLOURWAY', message: expect.stringMatching(/changes colour in place/) }])
    expect((await amend(colour, ['LINE_OTHER_COLOURWAY'])).status).toBe(201)
    expect(await stored()).toEqual({ styleId: JKT01, colourwayId: JKT01_RED })
    // None picked any more ("Only this order" alone would not stop it): the product changes in place with a reason.
    await admin(`DO $$ BEGIN
      SET LOCAL session_replication_role = replica;
      UPDATE "SalesOrderLineRoute" SET "styleRouteId" = NULL, "pickedAt" = NULL, "pickedById" = NULL WHERE "salesOrderLineId" = '${lineId}';
    END $$`)
    expect((await amend(product)).body.error.issues).toMatchObject([{ path: 'override/LINE_OTHER_PRODUCT', message: expect.stringMatching(/changes product in place/) }])
    expect((await amend(product, ['LINE_OTHER_PRODUCT'])).status).toBe(201)
    expect(await stored()).toEqual({ styleId: JKT02, colourwayId: JKT02_RED })
  })

  it('owr-ov-a5 (BLOCKS A44): its draft work orders cancelled with it in one step, with a reason; anything else that stops it stays a refusal', async () => {
    const order = (await ok('sales', 'POST', '/sales/orders/manual', { ...MANUAL, customerRef: 'PO-OV5-A44', lines: [MANUAL.lines[0]] }, 201)).order
    const lineId = (await recordOf(order.id)).lines[0].id as string
    const made = await ok('owner', 'POST', '/production/work-orders', { lines: [{ salesOrderLineId: lineId }] }, 201)
    const workOrderId = (made.workOrder ?? made).id as string
    expect((await admin(`SELECT status::text AS status FROM "WorkOrder" WHERE id = $1`, [workOrderId]))[0]).toEqual({ status: 'DRAFT' })
    const version = (await recordOf(order.id)).version
    // The draft is the one thing that stops it: the kit's warning (409 override/…), nothing written.
    const warned = await refused('sales', 'POST', `${orderUrl(order.id)}/cancel`, { version, reason: 'Made-up: the customer withdrew.' }, 409)
    expect(warned.issues).toEqual([{ path: 'override/CANCEL_DRAFT_WORK_ORDERS', message: expect.stringMatching(/draft work orders are cancelled first .*They are cancelled with the order\./), words: { en: expect.stringMatching(/are cancelled with it: /), it: expect.stringMatching(/si annullano con lui: /) } }])
    expect((await recordOf(order.id)).status).toBe('CONFIRMED')
    const reason = 'Made-up: the customer withdrew before print.'
    await ok('sales', 'POST', `${orderUrl(order.id)}/cancel`, { version, reason, override: { reason, codes: ['CANCEL_DRAFT_WORK_ORDERS'] } })
    expect((await recordOf(order.id)).status).toBe('CANCELLED')
    const [wo] = await admin(`SELECT status::text AS status, "cancelReason" FROM "WorkOrder" WHERE id = $1`, [workOrderId])
    expect(wo).toEqual({ status: 'CANCELLED', cancelReason: expect.stringContaining(reason) })
    const [audit] = await admin(`SELECT after, reason FROM "AuditLog" WHERE action = 'orders.cancel' AND "recordType" = 'SalesOrder' AND "recordId" = $1`, [order.id])
    expect(audit!.after).toMatchObject({ overridden: { codes: ['CANCEL_DRAFT_WORK_ORDERS'], reason } })
  })

  it('the customer asks to cancel it: the yes is the same cancel — its drafts are the same warning, the typed reason stays on the order, the ask is accepted', async () => {
    const order = (await ok('sales', 'POST', '/sales/orders/manual', { ...MANUAL, customerRef: 'PO-ASKED-CANCEL', lines: [MANUAL.lines[0]] }, 201)).order
    const lineId = (await recordOf(order.id)).lines[0].id as string
    const made = await ok('owner', 'POST', '/production/work-orders', { lines: [{ salesOrderLineId: lineId }] }, 201)
    const askId = newId()
    await h.db.admin.query('BEGIN')
    try {
      await h.db.admin.query("SET LOCAL session_replication_role = 'replica'")
      await h.db.admin.query(
        `INSERT INTO "OrderChangeRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, "reasonCode", reason, status, version, "createdAt", "updatedAt")
         SELECT $1, o."tenantId", o."companyId", o."partyId", o.id, 'CANCEL', 'OTHER', 'Made-up: the event was called off.', 'OPEN', 1, o."createdAt", o."createdAt" FROM "SalesOrder" o WHERE o.id = $2`,
        [askId, order.id],
      )
      await h.db.admin.query('COMMIT')
    } catch (error) {
      await h.db.admin.query('ROLLBACK')
      throw error
    }
    // The answer is written on the sign-in's clock, which stands still between its moves: never before the ask it answers.
    notBehindSystemClock(h.clock)
    expect((await ok('sales', 'GET', `/sales/change-requests/${askId}/apply-plan`)).request).toMatchObject({ kind: 'CANCEL', cancelsOrder: true })
    const reason = 'Made-up: the event was called off, told on the phone.'
    const warned = await refused('sales', 'POST', `/sales/change-requests/${askId}/accept`, { version: 1, reason }, 409)
    expect(warned.issues).toEqual([{ path: 'override/CANCEL_DRAFT_WORK_ORDERS', message: expect.stringMatching(/They are cancelled with the order\./), words: { en: expect.stringMatching(/are cancelled with it: /), it: expect.stringMatching(/si annullano con lui: /) } }])
    expect((await recordOf(order.id)).status).toBe('CONFIRMED')
    const accepted = await ok('sales', 'POST', `/sales/change-requests/${askId}/accept`, { version: 1, reason, override: { reason: 'Made-up: nothing was started.', codes: ['CANCEL_DRAFT_WORK_ORDERS'] } })
    expect(accepted).toMatchObject({ orderCancelled: true, request: { status: 'ACCEPTED' } })
    expect(await recordOf(order.id)).toMatchObject({ status: 'CANCELLED', cancelReason: reason })
    expect((await admin(`SELECT status::text AS status FROM "WorkOrder" WHERE id = $1`, [(made.workOrder ?? made).id]))[0]).toEqual({ status: 'CANCELLED' })
  })

  it("owr-ov-a5 (BLOCKS A44; the lead's decision 12-04): a draft that also makes another order's lines stops the whole cancel; nothing written", async () => {
    // Order X: its black line on a draft of its own, its red line on a draft shared with order Y's red line (one customer, B-PR-02).
    const x = (await ok('sales', 'POST', '/sales/orders/manual', { ...MANUAL, customerRef: 'PO-OV5-A44X', lines: [MANUAL.lines[0], { styleId: JKT01, colourwayId: JKT01_RED, sizes: grid([['54', 1]]) }] }, 201)).order
    const y = (await ok('sales', 'POST', '/sales/orders/manual', { ...MANUAL, customerRef: 'PO-OV5-A44Y', lines: [{ styleId: JKT01, colourwayId: JKT01_RED, sizes: grid([['52', 1]]) }] }, 201)).order
    const xLines = (await recordOf(x.id)).lines as Json[]
    const xBlack = xLines.find((line) => line.colourwayId === JKT01_BLK)!.id as string
    const xRed = xLines.find((line) => line.colourwayId === JKT01_RED)!.id as string
    const yRed = (await recordOf(y.id)).lines[0].id as string
    const solo = await ok('owner', 'POST', '/production/work-orders', { lines: [{ salesOrderLineId: xBlack }] }, 201)
    const shared = await ok('owner', 'POST', '/production/work-orders', { lines: [{ salesOrderLineId: xRed }, { salesOrderLineId: yRed }] }, 201)
    const soloId = (solo.workOrder ?? solo).id as string
    const sharedWo = (shared.workOrder ?? shared) as Json
    const statuses = async () => ({
      x: (await recordOf(x.id)).status,
      y: (await recordOf(y.id)).status,
      workOrders: (await admin<{ status: string }>(`SELECT status::text AS status FROM "WorkOrder" WHERE id = ANY($1::uuid[]) ORDER BY id`, [[soloId, sharedWo.id]])).map((row) => row.status),
    })
    const before = await statuses()
    expect(before).toEqual({ x: 'CONFIRMED', y: 'CONFIRMED', workOrders: ['DRAFT', 'DRAFT'] })
    const version = (await recordOf(x.id)).version
    // A hard stop (check/…), never a warning — with a reason or without; it names the shared draft and the other order.
    const reason = 'Made-up: the customer withdrew order X.'
    for (const body of [{ version, reason }, { version, reason, override: { reason, codes: ['CANCEL_DRAFT_WORK_ORDERS'] } }]) {
      const stop = await refused('sales', 'POST', `${orderUrl(x.id)}/cancel`, body, 409)
      expect(stop.issues).toEqual([{ path: 'check/DRAFT_WORK_ORDER_SHARED', message: `${sharedWo.number} also makes ${y.number}: take this order's lines off it, or cancel it on its own page; then cancel the order.` }])
    }
    expect(await statuses()).toEqual(before)
  })
})

// ── owr-s2-ov2b (design/finish-audit-2026-12-03 BLOCKS A11, A13 "Sizes to follow"; P office.js:149 "Line N: sizes come later") ──
// The typed New order's line may keep its pieces with none or some of its sizes (`pieces`): SIZES_TO_FOLLOW, the order's own warning,
// passed with a reason (orders.manage); the count is priced at the line's price. The amendment carries the count and takes the sizes
// later: sizes up to the count keep it, more raise it.
describe('owr-s2-ov2b: a typed line with its pieces and its sizes to follow; the amendment adds the sizes later', () => {
  const words = 'Line 1: sizes come later.'
  // P1's list: 420.00 for SEED-JKT-01 black; 10 pieces, 2 of size 50 known.
  const TO_FOLLOW = { companyId: companyA, partyId: P1, customerRef: 'PO-OV2B-1', promiseDate: PROMISE, lines: [{ styleId: JKT01, colourwayId: JKT01_BLK, sizes: grid([['50', 2]]), pieces: 10 }] }
  let order: Json
  const lineOf = async (id: string) => one<{ pieces: number; net: number; sizes: Json[] | null }>(`SELECT l.quantity AS pieces, l."netAmount"::int AS net, (SELECT json_agg(json_build_object('size', s.size, 'quantity', s.quantity) ORDER BY s.size) FROM "SalesOrderLineSize" s WHERE s."lineId" = l.id) AS sizes FROM "SalesOrderLine" l WHERE l."orderId" = $1`, [id])

  it('the preview names the warning; Confirm asks why (409), a reason makes it: the count, the known size, priced at the count, in the audit', async () => {
    const preview = await ok('sales', 'POST', '/sales/orders/manual/preview', TO_FOLLOW)
    expect(preview).toMatchObject({ ok: false, order: null, problems: [{ path: 'override/SIZES_TO_FOLLOW', message: words }] })
    const asked = await refused('sales', 'POST', '/sales/orders/manual', TO_FOLLOW, 409)
    expect(asked.issues).toEqual([{ path: 'override/SIZES_TO_FOLLOW', message: words }])
    // Pieces under its sizes, and a line with neither sizes nor pieces: refused in words (a line has at least one piece).
    const under = await refused('sales', 'POST', '/sales/orders/manual', { ...TO_FOLLOW, lines: [{ ...TO_FOLLOW.lines[0]!, pieces: 1 }] }, 400)
    expect(under.issues).toEqual([{ path: 'body/lines/0/pieces', message: 'At least the pieces of its sizes (2).' }])
    const empty = await refused('sales', 'POST', '/sales/orders/manual', { ...TO_FOLLOW, lines: [{ styleId: JKT01, colourwayId: JKT01_BLK, sizes: [] }] }, 400)
    expect(empty.issues.map((issue: Json) => issue.path)).toEqual(['body/lines/0/sizes'])
    const reason = 'Made-up: the team sends its sizes on Monday'
    order = (await ok('sales', 'POST', '/sales/orders/manual', { ...TO_FOLLOW, override: { reason, codes: ['SIZES_TO_FOLLOW'] } }, 201)).order
    expect(order.lines.map((line: Json) => [line.seq, line.quantity, line.sizes.map((size: Json) => [size.size, size.quantity])])).toEqual([[10, 10, [['50', 2]]]])
    expect(await lineOf(order.id)).toEqual({ pieces: 10, net: 420_000, sizes: [{ size: '50', quantity: 2 }] })
    expect(await one('SELECT "netAmount"::int AS net FROM "SalesOrder" WHERE id = $1', [order.id])).toEqual({ net: 420_000 })
    const audit = await one(`SELECT after FROM "AuditLog" WHERE action = 'orders.makeManual' AND "recordId" = $1`, [order.id])
    expect(audit.after).toMatchObject({ lines: 1, pieces: 10, sizesToFollow: [{ seq: 10, pieces: 8 }], overridden: { codes: ['SIZES_TO_FOLLOW'], reason } })
    // The order's read counts the count: 10 to ship, 8 of them still without a size.
    expect((await recordOf(order.id)).progress).toMatchObject({ ordered: 10, toShip: 10 })
  })

  it('an amendment that leaves the line as it is keeps its count and its money (never the 2 of its size row)', async () => {
    const applied = await ok('sales', 'POST', `${orderUrl(order.id)}/amendments`, { version: (await recordOf(order.id)).version, customerRef: 'PO-OV2B-2' }, 201)
    expect(applied.order.customerRef).toBe('PO-OV2B-2')
    expect(await lineOf(order.id)).toEqual({ pieces: 10, net: 420_000, sizes: [{ size: '50', quantity: 2 }] })
  })

  it('the sizes added later up to the count keep it (the rest still follow, the money the same); more raise it', async () => {
    const [line] = (await recordOf(order.id)).lines
    const some = { version: (await recordOf(order.id)).version, lines: [{ id: line.id, sizes: grid([['50', 4], ['52', 3]]) }] }
    const preview = await ok('owner', 'POST', `${orderUrl(order.id)}/amendments/preview`, some)
    expect(preview).toMatchObject({ ok: true, amountChanges: false })
    expect(preview.diff.lines.map((entry: Json) => [entry.piecesBefore, entry.piecesAfter])).toEqual([[10, 10]])
    await ok('sales', 'POST', `${orderUrl(order.id)}/amendments`, some, 201)
    expect(await lineOf(order.id)).toEqual({ pieces: 10, net: 420_000, sizes: [{ size: '50', quantity: 4 }, { size: '52', quantity: 3 }] })
    // 12 sizes for a count of 10: the line asks 12 now, priced again (12 × 420.00).
    const more = { version: (await recordOf(order.id)).version, askCustomer: false, lines: [{ id: line.id, sizes: grid([['50', 6], ['52', 6]]) }] }
    await ok('sales', 'POST', `${orderUrl(order.id)}/amendments`, more, 201)
    expect(await lineOf(order.id)).toEqual({ pieces: 12, net: 504_000, sizes: [{ size: '50', quantity: 6 }, { size: '52', quantity: 6 }] })
    // Its sizes are its pieces now: a size lowered lowers it, as on any line.
    const fewer = { version: (await recordOf(order.id)).version, lines: [{ id: line.id, sizes: grid([['50', 6], ['52', 4]]) }] }
    await ok('sales', 'POST', `${orderUrl(order.id)}/amendments`, fewer, 201)
    expect(await lineOf(order.id)).toMatchObject({ pieces: 10, net: 420_000 })
  })

  it('a split moves sizes only: the pieces still to follow stay on the order split — with no size row when every known size moved', async () => {
    const reason = 'Made-up: the team sends its sizes on Monday'
    const make = async (ref: string) => (await ok('sales', 'POST', '/sales/orders/manual', { ...TO_FOLLOW, customerRef: ref, lines: [{ ...TO_FOLLOW.lines[0]!, sizes: grid([['50', 2], ['52', 1]]) }], override: { reason, codes: ['SIZES_TO_FOLLOW'] } }, 201)).order
    // 10 pieces, 3 known (50 × 2, 52 × 1), 7 to follow: the two 50s move to a new order; the 52 and the 7 stay.
    const some = await make('PO-OV2B-SPLIT-1')
    const split = await ok('sales', 'POST', `${orderUrl(some.id)}/split`, { version: some.version, parts: [{ lines: [{ lineId: some.lines[0].id, sizes: grid([['50', 2]]) }] }] }, 201)
    expect(await lineOf(some.id)).toEqual({ pieces: 8, net: 336_000, sizes: [{ size: '52', quantity: 1 }] })
    expect(await lineOf(split.orders[0].id)).toEqual({ pieces: 2, net: 84_000, sizes: [{ size: '50', quantity: 2 }] })
    // Every known size moves: the line stays with its 7 pieces to follow and no size row (never dropped, never moved).
    const all = await make('PO-OV2B-SPLIT-2')
    const moved = await ok('sales', 'POST', `${orderUrl(all.id)}/split`, { version: all.version, parts: [{ lines: [{ lineId: all.lines[0].id, sizes: grid([['50', 2], ['52', 1]]) }] }] }, 201)
    expect(await lineOf(all.id)).toEqual({ pieces: 7, net: 294_000, sizes: null })
    expect(await lineOf(moved.orders[0].id)).toEqual({ pieces: 3, net: 126_000, sizes: [{ size: '50', quantity: 2 }, { size: '52', quantity: 1 }] })
    expect((await recordOf(all.id)).progress).toMatchObject({ ordered: 7, toShip: 7 })
  })
})
// ── end owr-s2-ov2b ──
