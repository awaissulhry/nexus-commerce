import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { newId } from '@nexus/factory-domain/core/ids'
import { SALES_REPORTS_VIEW } from '@nexus/factory-domain/insights/sales-reports/permissions'
import { callerFor } from '../../../core/command'
import { completeContext, type SessionContext } from '../../../core/context'
import { flow } from '../../insights/flow'
import { backlogAnswer } from '../../insights/sales-reports/reads'
import { officeWorld, type Json, type OfficeWorld } from './testing/office-world'

/**
 * FR-11 (fix round 2026-12-21, R2 #4–#5) — the Orders sheet's door terms keep EXACTLY the orders the doors count, by the facts, as the doors
 * do (never the step shown by hand, never a near miss):
 *   stage:deposit   Today's flow strip "Waiting for deposit": CONFIRMED with an OPEN request of the deposit it needs (a before-shipping
 *                   step's request is the balance, not the deposit);
 *   deposit:open    Today's panel "Orders waiting for deposit" (GET /sales/orders?deposit=OPEN): the same open deposit, at any step;
 *   stage:partly    the flow strip's "Partly shipped" (PARTLY_SHIPPED);
 *   stage:shipped   the flow strip's "Shipped" (SHIPPED; delivered and closed are not);
 *   stage:open      Sales reports' backlog and the customer's open orders (GET /sales/orders?open=true): CONFIRMED, IN_PRODUCTION, READY,
 *                   PARTLY_SHIPPED.
 * Each term keeps no Draft or Sent order, stands under the person's own wall (a role limited to another customer keeps only that
 * customer's), and needs orders.view (a Factory designer, orders.view.own only, is refused in words: 403).
 * On the office world (a throwaway PostgreSQL 17 database from the migrations, row-level security real; the seeds' SEED-SO-0001/-0002/-0003
 * and SEED-RQ-0001 of customer P1): copies of SEED-SO-0001 for P1 and P4, then their states, deposits, a balance step and two hand steps
 * planted with the database's rules off (what the reads read is tested). Every name and number is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs modules/sales/orders/fr21-sheet-doors`.
 */

vi.setConfig({ testTimeout: 180_000 })

let w: OfficeWorld

type Status = 'CONFIRMED' | 'IN_PRODUCTION' | 'READY' | 'PARTLY_SHIPPED' | 'SHIPPED' | 'DELIVERED' | 'CLOSED' | 'CANCELLED'
interface Case {
  readonly number: string
  readonly party: 'p1' | 'p4'
  readonly status: Status
  /** The order's deposit request: OPEN, PAID or CANCELLED; BALANCE = an OPEN request of a before-shipping step (the balance). */
  readonly deposit?: 'OPEN' | 'PAID' | 'CANCELLED' | 'BALANCE'
  /** A standing hand step (N16): the step shown, the facts unchanged. */
  readonly hand?: Status
}

const CASES: readonly Case[] = [
  { number: 'T-FR21-P1-DEP', party: 'p1', status: 'CONFIRMED', deposit: 'OPEN' },
  { number: 'T-FR21-P1-PLAIN', party: 'p1', status: 'CONFIRMED' },
  { number: 'T-FR21-P1-PAID', party: 'p1', status: 'CONFIRMED', deposit: 'PAID' },
  { number: 'T-FR21-P1-BAL', party: 'p1', status: 'CONFIRMED', deposit: 'BALANCE' },
  { number: 'T-FR21-P1-HAND', party: 'p1', status: 'CONFIRMED', deposit: 'OPEN', hand: 'IN_PRODUCTION' },
  { number: 'T-FR21-P1-MAKE', party: 'p1', status: 'IN_PRODUCTION', deposit: 'OPEN' },
  { number: 'T-FR21-P1-READY', party: 'p1', status: 'READY' },
  { number: 'T-FR21-P1-PART', party: 'p1', status: 'PARTLY_SHIPPED' },
  { number: 'T-FR21-P1-PARTH', party: 'p1', status: 'PARTLY_SHIPPED', hand: 'SHIPPED' },
  { number: 'T-FR21-P1-SHIP', party: 'p1', status: 'SHIPPED' },
  { number: 'T-FR21-P1-DLVD', party: 'p1', status: 'DELIVERED' },
  { number: 'T-FR21-P1-DONE', party: 'p1', status: 'CLOSED' },
  { number: 'T-FR21-P1-GONE', party: 'p1', status: 'CANCELLED', deposit: 'CANCELLED' },
  { number: 'T-FR21-P4-DEP', party: 'p4', status: 'CONFIRMED', deposit: 'OPEN' },
  { number: 'T-FR21-P4-PART', party: 'p4', status: 'PARTLY_SHIPPED' },
  { number: 'T-FR21-P4-SHIP', party: 'p4', status: 'SHIPPED' },
]

/** What each term keeps of the planted orders (the near misses stay out). */
const KEEPS: Readonly<Record<string, readonly string[]>> = {
  'stage:deposit': ['T-FR21-P1-DEP', 'T-FR21-P1-HAND', 'T-FR21-P4-DEP'],
  'deposit:open': ['T-FR21-P1-DEP', 'T-FR21-P1-HAND', 'T-FR21-P1-MAKE', 'T-FR21-P4-DEP'],
  'stage:partly': ['T-FR21-P1-PART', 'T-FR21-P1-PARTH', 'T-FR21-P4-PART'],
  'stage:shipped': ['T-FR21-P1-SHIP', 'T-FR21-P4-SHIP'],
  'stage:open': ['T-FR21-P1-DEP', 'T-FR21-P1-PLAIN', 'T-FR21-P1-PAID', 'T-FR21-P1-BAL', 'T-FR21-P1-HAND', 'T-FR21-P1-MAKE', 'T-FR21-P1-READY', 'T-FR21-P1-PART', 'T-FR21-P1-PARTH', 'T-FR21-P4-DEP', 'T-FR21-P4-PART'],
}
const TERMS = Object.keys(KEEPS)

/** The deposit the doors mean, in SQL: needed, with an OPEN request that is no before-shipping step's (factory-api orders.ts depositOpenWhere). */
const DEPOSIT_OPEN = `o."depositRequired" AND EXISTS (SELECT 1 FROM "DepositRequest" d WHERE d."orderId" = o.id AND d.status = 'OPEN'
  AND NOT EXISTS (SELECT 1 FROM "SalesOrderMilestone" m WHERE m."depositRequestId" = d.id AND m.kind = 'BEFORE_SHIPPING'))`
/** Each term's truth, by the FACTS (SalesOrder.status) — as the flow strip, Today's panel and the backlog count. */
const TRUTH: Readonly<Record<string, string>> = {
  'stage:deposit': `o.status = 'CONFIRMED' AND ${DEPOSIT_OPEN}`,
  // The sheet's All keeps no withdrawn order (a cancelled order's deposit requests are closed with it).
  'deposit:open': `o.status <> 'CANCELLED' AND ${DEPOSIT_OPEN}`,
  'stage:partly': `o.status = 'PARTLY_SHIPPED'`,
  'stage:shipped': `o.status = 'SHIPPED'`,
  'stage:open': `o.status IN ('CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED')`,
}

/** A version-4 UUID derived from an id and a salt (the copies' ids are valid UUIDs, as the contracts ask) — as sheet-terms.pg. */
const v4 = (expression: string, salt: string): string => {
  const hash = `md5(${expression}::text || '${salt}')`
  return `(substr(${hash}, 1, 8) || '-' || substr(${hash}, 9, 4) || '-4' || substr(${hash}, 14, 3) || '-8' || substr(${hash}, 18, 3) || '-' || substr(${hash}, 21, 12))::uuid`
}

/** SEED-SO-0001 copied for `partyId` as `number`, CONFIRMED with its lines and sizes (sheet-terms.pg plainCopy). */
async function copyOf(number: string, partyId: string): Promise<string> {
  const salt = number.toLowerCase()
  await w.admin(`
    CREATE TEMP TABLE o AS SELECT * FROM "SalesOrder" WHERE "tenantId" = '${w.tenant}' AND number = 'SEED-SO-0001';
    CREATE TEMP TABLE l AS SELECT * FROM "SalesOrderLine" WHERE "orderId" = (SELECT id FROM o);
    CREATE TEMP TABLE s AS SELECT * FROM "SalesOrderLineSize" WHERE "lineId" IN (SELECT id FROM l);
    UPDATE s SET id = ${v4('id', salt)}, "lineId" = ${v4('"lineId"', salt)}, "partyId" = '${partyId}';
    UPDATE l SET id = ${v4('id', salt)}, "orderId" = ${v4('"orderId"', salt)}, "partyId" = '${partyId}', "quoteLineId" = NULL, "styleRevisionId" = NULL;
    UPDATE o SET id = ${v4('id', salt)}, "partyId" = '${partyId}', number = '${number}', "quoteVersionId" = NULL, "customerRef" = NULL, "customerSeq" = NULL,
      status = 'CONFIRMED', "cancelReason" = NULL, "closedAt" = NULL;
    INSERT INTO "SalesOrder" SELECT * FROM o;
    INSERT INTO "SalesOrderLine" SELECT * FROM l;
    INSERT INTO "SalesOrderLineSize" SELECT * FROM s;
    DROP TABLE o, l, s;`)
  return (await w.admin<{ id: string }>(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND number = $2`, [w.tenant, number]))[0]!.id
}

/** The case's state, deposit, balance step and hand step, with the database's rules off. */
function stateOf(orderId: string, c: Case): { sql: string; values: unknown[] }[] {
  const rows: { sql: string; values: unknown[] }[] = [
    {
      sql: `UPDATE "SalesOrder" SET status = $2::"SalesOrderStatus", "depositRequired" = $3,
        "closedAt" = CASE WHEN $4 THEN now() ELSE NULL END, "cancelReason" = CASE WHEN $5 THEN 'Made-up: the customer withdrew it.' ELSE NULL END,
        "deliveredAt" = CASE WHEN $6 THEN now() ELSE NULL END WHERE id = $1`,
      values: [orderId, c.status, c.deposit !== undefined, c.status === 'CLOSED' || c.status === 'CANCELLED', c.status === 'CANCELLED', c.status === 'DELIVERED'],
    },
  ]
  if (c.deposit) {
    const request = newId()
    const status = c.deposit === 'BALANCE' ? 'OPEN' : c.deposit
    rows.push({
      sql: `INSERT INTO "DepositRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, currency, amount, "dueDate", "fiscalDocument", "fiscalRule", status, "paidAt")
        SELECT $1, "tenantId", "companyId", "partyId", id, 'ACCONTO', 'EUR', 30000, CURRENT_DATE, 'NONE', 'test.deposit.EU_B2B_VIES', $3::"DepositRequestStatus", CASE WHEN $4 THEN now() ELSE NULL END
        FROM "SalesOrder" WHERE id = $2`,
      values: [request, orderId, status, status === 'PAID'],
    })
    if (c.deposit === 'BALANCE') {
      rows.push({
        sql: `INSERT INTO "SalesOrderMilestone" (id, "tenantId", "companyId", "orderId", "partyId", seq, kind, amount, "depositRequestId")
          SELECT $1, "tenantId", "companyId", id, "partyId", 90, 'BEFORE_SHIPPING', 30000, $3 FROM "SalesOrder" WHERE id = $2`,
        values: [newId(), orderId, request],
      })
    }
  }
  if (c.hand) {
    rows.push({
      sql: `INSERT INTO "SalesOrderStepSet" (id, "tenantId", "companyId", "partyId", "orderId", step, "factStatusAtSet", reason, "setById")
        SELECT $1, "tenantId", "companyId", "partyId", id, $3::"SalesOrderStatus", status, 'Made-up: moved by hand', $4 FROM "SalesOrder" WHERE id = $2`,
      values: [newId(), orderId, c.hand, w.people.stepper],
    })
  }
  return rows
}

const ids: Record<string, string> = {}
const numberOf = new Map<string, string>()

beforeAll(async () => {
  w = await officeWorld('fr21doors') // the database label owb_of1_<name>: at most 20 characters
  for (const c of CASES) {
    const id = await copyOf(c.number, w.ids[c.party])
    ids[c.number] = id
    numberOf.set(id, c.number)
  }
  for (const c of CASES) await w.planted(stateOf(ids[c.number]!, c))
}, 900_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

type Who = Parameters<OfficeWorld['get']>[0]
const asked = (f: string, more = '') => `/sales/orders/sheet?limit=100${more}&f=${encodeURIComponent(f)}`
async function sheet(who: Who, address: string): Promise<{ rows: Json[]; counts: Json }> {
  const answer = await w.get(who, address)
  expect(answer.statusCode, `${address} ${answer.body.slice(0, 300)}`).toBe(200)
  return answer.json() as { rows: Json[]; counts: Json }
}
const orderIdsOf = (page: { rows: Json[] }) => page.rows.filter((row) => row.kind === 'ORDER').map((row) => row.id as string).sort()
const plantedOf = (orderIds: readonly string[]) => orderIds.map((id) => numberOf.get(id)).filter((number): number is string => number !== undefined).sort()
async function truth(term: string, partyId: string | null = null): Promise<string[]> {
  const rows = await w.admin<{ id: string }>(`SELECT o.id FROM "SalesOrder" o WHERE o."tenantId" = $1 AND ($2::uuid IS NULL OR o."partyId" = $2::uuid) AND ${TRUTH[term]}`, [w.tenant, partyId])
  return rows.map((row) => row.id).sort()
}
async function listIds(who: Who, query: string): Promise<string[]> {
  const answer = await w.get(who, `/sales/orders?limit=200&${query}`)
  expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200)
  return ((answer.json() as { orders: Json[] }).orders).map((row) => row.id as string).sort()
}

// The flow strip and the backlog, read as a person (their routes ask home.view / sales.reports.view: called here as the route does).
const grant = (permissions: readonly Permission[], parties: Grant['parties'] = 'all'): Grant => ({ permissions, companies: 'all', sites: 'all', parties })
const session = (grants: Grant[]): SessionContext => ({ audience: 'office', tenantId: w.tenant, actorId: newId(), grants })
const callerOf = (grants: Grant[]) => callerFor(w.database, completeContext(session(grants), `test-fr21-${newId()}`))
async function flowCounts(grants: Grant[]): Promise<Record<string, number>> {
  const answer = await flow(callerOf(grants), {})
  const orders = answer.lenses.find((lens) => lens.lens === 'ORDERS')!
  return Object.fromEntries(orders.stages.map((stage) => [stage.key, stage.count]))
}

describe('FR-11 — each door term keeps exactly its stage’s orders', () => {
  it.each(TERMS)('%s: the sheet’s rows are the truth by the facts — every order of the stage, no other, no Draft or Sent order', async (term) => {
    const page = await sheet('sales', asked(term))
    expect(orderIdsOf(page)).toEqual(await truth(term))
    expect(plantedOf(orderIdsOf(page))).toEqual([...KEEPS[term]!].sort())
    expect(page.rows.filter((row) => row.kind === 'REQUEST')).toEqual([])
    // The tab count of All is the rows (no request, nothing else).
    expect(page.counts.all).toBe(page.rows.length)
  })

  it('the stages read the FACTS: a hand step shown on the row neither adds nor drops it (the flow strip counts by the facts too)', async () => {
    const deposit = await sheet('sales', asked('stage:deposit'))
    const hand = deposit.rows.find((row) => row.id === ids['T-FR21-P1-HAND'])
    expect(hand, 'confirmed, deposit open, moved to In production by hand: still waits for its deposit').toBeDefined()
    expect(hand!.factStatus).toBe('CONFIRMED')
    expect(hand!.byHand).not.toBeNull()
    for (const row of deposit.rows) expect(row.factStatus, row.number).toBe('CONFIRMED')
    const partly = await sheet('sales', asked('stage:partly'))
    expect(orderIdsOf(partly)).toContain(ids['T-FR21-P1-PARTH'])
    for (const row of partly.rows) expect(row.factStatus, row.number).toBe('PARTLY_SHIPPED')
    const shipped = await sheet('sales', asked('stage:shipped'))
    expect(orderIdsOf(shipped)).not.toContain(ids['T-FR21-P1-PARTH'])
    for (const row of shipped.rows) expect(row.factStatus, row.number).toBe('SHIPPED')
    // Why the doors do not open the Confirmed tab: the tab keeps by the step shown, so the hand-moved order would be missed there.
    expect(orderIdsOf(await sheet('sales', asked('deposit:open', '&life=confirmed')))).not.toContain(ids['T-FR21-P1-HAND'])
  })

  it('the near misses stay out: no deposit, a paid one, a balance step, delivered, closed, cancelled', async () => {
    const deposit = plantedOf(orderIdsOf(await sheet('sales', asked('stage:deposit'))))
    for (const number of ['T-FR21-P1-PLAIN', 'T-FR21-P1-PAID', 'T-FR21-P1-BAL', 'T-FR21-P1-MAKE']) expect(deposit, number).not.toContain(number)
    const shipped = plantedOf(orderIdsOf(await sheet('sales', asked('stage:shipped'))))
    for (const number of ['T-FR21-P1-DLVD', 'T-FR21-P1-DONE', 'T-FR21-P1-PART']) expect(shipped, number).not.toContain(number)
    const open = plantedOf(orderIdsOf(await sheet('sales', asked('stage:open'))))
    for (const number of ['T-FR21-P1-SHIP', 'T-FR21-P1-DLVD', 'T-FR21-P1-DONE', 'T-FR21-P1-GONE']) expect(open, number).not.toContain(number)
  })

  it('a term with the customer (the backlog of one customer, ?party=&f=stage:open) keeps that customer’s orders of the stage only', async () => {
    for (const term of TERMS) {
      const page = await sheet('sales', asked(term, `&partyId=${w.ids.p1}`))
      expect(orderIdsOf(page), term).toEqual(await truth(term, w.ids.p1))
      for (const row of page.rows) expect(row.party.id, `${term} ${row.number}`).toBe(w.ids.p1)
    }
  })

  it('an unknown stage is refused in words (400), never read as no filter', async () => {
    expect((await w.get('sales', asked('stage:planned'))).statusCode).toBe(400)
    expect((await w.get('sales', asked('deposit:paid'))).statusCode).toBe(400)
  })
})

describe('FR-11 — the doors count the same orders the sheet opens', () => {
  it('the flow strip’s Waiting for deposit, Partly shipped and Shipped are the rows of stage:deposit, stage:partly and stage:shipped', async () => {
    // payments.view: they hear that an order waits for money (money-waits.ts).
    const counts = await flowCounts([grant(['orders.view', 'payments.view'])])
    expect(counts.WAITING_FOR_DEPOSIT).toBe((await sheet('sales', asked('stage:deposit'))).rows.length)
    expect(counts.PARTLY_SHIPPED).toBe((await sheet('sales', asked('stage:partly'))).rows.length)
    expect(counts.SHIPPED).toBe((await sheet('sales', asked('stage:shipped'))).rows.length)
    expect(counts.WAITING_FOR_DEPOSIT).toBeGreaterThan(0)
  })

  it('who only sees orders does not hear of a payment: the strip counts none, and both doors open nothing', async () => {
    expect((await flowCounts([grant(['orders.view'])])).WAITING_FOR_DEPOSIT ?? 0).toBe(0)
    for (const term of ['stage:deposit', 'deposit:open']) expect(orderIdsOf(await sheet('measures', asked(term))), term).toEqual([])
    expect(await listIds('measures', 'deposit=OPEN')).toEqual([])
  })

  it('Today’s "Orders waiting for deposit" (GET /sales/orders?deposit=OPEN) are the rows of deposit:open', async () => {
    expect(orderIdsOf(await sheet('sales', asked('deposit:open')))).toEqual(await listIds('sales', 'deposit=OPEN'))
  })

  it('the customer’s open orders (GET /sales/orders?open=true&partyId) are the rows of stage:open for that customer', async () => {
    for (const party of [w.ids.p1, w.ids.p4]) {
      expect(orderIdsOf(await sheet('sales', asked('stage:open', `&partyId=${party}`)))).toEqual(await listIds('sales', `open=true&partyId=${party}`))
    }
  })

  it('every order of Sales reports’ backlog is a row of stage:open (the backlog opens the open orders)', async () => {
    const answer = await backlogAnswer(callerOf([grant(['orders.view', SALES_REPORTS_VIEW])]), { by: 'customer' })
    const backlog = [...new Set(answer.lines.map((line) => line.orderId))]
    expect(backlog.length).toBeGreaterThan(0)
    const open = orderIdsOf(await sheet('sales', asked('stage:open')))
    for (const orderId of backlog) expect(open, numberOf.get(orderId) ?? orderId).toContain(orderId)
  })
})

describe('FR-11 — the walls', () => {
  it('BRAND WALL: a role limited to another customer (P4) keeps only P4’s orders of each stage — the flow strip counts the same', async () => {
    for (const term of TERMS) {
      const page = await sheet('onlyP4', asked(term))
      for (const row of page.rows) expect(row.party.id, `${term} ${row.number}`).toBe(w.ids.p4)
      expect(orderIdsOf(page), term).toEqual(await truth(term, w.ids.p4))
      expect(JSON.stringify(page), term).not.toContain('T-FR21-P1-')
    }
    const counts = await flowCounts([grant(['orders.view', 'payments.view'], [w.ids.p4])])
    expect(counts.WAITING_FOR_DEPOSIT).toBe((await sheet('onlyP4', asked('stage:deposit'))).rows.length)
    expect(counts.PARTLY_SHIPPED).toBe((await sheet('onlyP4', asked('stage:partly'))).rows.length)
    expect(counts.SHIPPED).toBe((await sheet('onlyP4', asked('stage:shipped'))).rows.length)
    expect(orderIdsOf(await sheet('onlyP4', asked('deposit:open')))).toEqual(await listIds('onlyP4', 'deposit=OPEN'))
  })

  it('a role limited to P4 that names P1 finds nothing', async () => {
    for (const term of TERMS) expect((await sheet('onlyP4', asked(term, `&partyId=${w.ids.p1}`))).rows, term).toEqual([])
  })

  it('a Factory designer (orders.view.own only) is refused the door terms in words (403), and still reads its own sheet', async () => {
    for (const term of TERMS) expect((await w.get('designer', asked(term))).statusCode, term).toBe(403)
    expect((await w.get('designer', '/sales/orders/sheet?limit=100')).statusCode).toBe(200)
  })
})
