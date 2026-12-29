import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { COLLECT_STATES, COLLECT_STEP_KINDS } from '@nexus/factory-domain/sales/orders/customer-worth'
import { keysIn, MONEY_KEY, officeWorld, type Json, type OfficeWorld } from './testing/office-world'
import { readableText } from '../../../testing/readable'

/**
 * owr-s2-32 (C-O10c, the customer's Money tab: "Orders in work: € … Delivered: € …" and Balance's In work · Delivered · Orders) — the
 * order-worth read (./customer-worth.ts) through the app's real routes on a throwaway PostgreSQL 17 database from the migrations (the
 * runtime login: row-level security is real), the office orders world (SEED-SO-0001/-0002/-0003 are customer P1's). The orders' states
 * and nets are planted with the database's rules off. Every name and figure is made up.
 * `node scripts/factory/run-pg-tests.mjs modules/sales/orders/owr-s2-32-worth`.
 *
 *   GROUPS   SEED-SO-0001 IN_PRODUCTION (in work) · SEED-SO-0002 DELIVERED (delivered) · SEED-SO-0003 CANCELLED (no worth)
 *   PRICE    a reader with the price grain reads the nets per currency (in work 123 456, delivered 65 432; the cancelled 99 999 never)
 *            and the lines not equal; a reader without it (Sales) reads the counts and NO amount — no key, no figure
 *   WALL     customer B never reads customer A: P4's answer holds nothing of P1's (a reader of every customer and a reader of P4
 *            only); P4's reader asking for P1 gets 404 "Customer not found." and none of P1's ids or figures; an unknown id 404s
 *   SCOPE    the designer (orders.view.own, parties.view) reaches the customer but counts only the orders it is on (none here)
 *   COLLECT  (step 5c) only the order in work is listed, each step a kind and a state; its amount for a price holder only
 */

vi.setConfig({ testTimeout: 120_000 })

let w: OfficeWorld

const IN_WORK_NET = 123_456
const DELIVERED_NET = 65_432
const CANCELLED_NET = 99_999

beforeAll(async () => {
  w = await officeWorld('s232worth') // the database label holds at most 20 characters (owb_of1_ + 12)
  await w.planted([
    // Every other order of the tenant (SEED-SO-0003, and any a seed adds for P1 or P4) is cancelled: no worth — the figures are known.
    { sql: `UPDATE "SalesOrder" SET status = 'CANCELLED', "cancelReason" = 'Made-up reason', "closedAt" = now(), currency = 'EUR', "netAmount" = $2 WHERE "tenantId" = $1 AND id <> ALL($3::uuid[])`, values: [w.tenant, CANCELLED_NET, [w.ids.so1, w.ids.so2]] },
    { sql: `UPDATE "SalesOrder" SET status = 'IN_PRODUCTION', currency = 'EUR', "netAmount" = $2 WHERE id = $1`, values: [w.ids.so1, IN_WORK_NET] },
    { sql: `UPDATE "SalesOrder" SET status = 'DELIVERED', "deliveredAt" = now(), currency = 'EUR', "netAmount" = $2 WHERE id = $1`, values: [w.ids.so2, DELIVERED_NET] },
  ])
}, 900_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

const worth = (who: Parameters<OfficeWorld['get']>[0], partyId: string, query = '') => w.get(who, `/sales/customers/${partyId}/order-worth${query}`)
const P1_IDS = () => [w.ids.so1, w.ids.so2, w.ids.so3]
const FIGURES = /123456|1234\.56|65432|654\.32|99999|999\.99/

describe('C-O10c the groups and the money grain (owr-s2-32)', () => {
  it('PRICE: a price holder reads in work and delivered per currency; the cancelled order has no worth', async () => {
    const read = await worth('priced', w.ids.p1)
    expect(read.statusCode, read.body.slice(0, 400)).toBe(200)
    const answer = read.json() as Json
    expect(answer.partyId).toBe(w.ids.p1)
    expect(answer.orders).toBe(2)
    expect(answer.currencies).toEqual([{ currency: 'EUR', inWork: { orders: 1, amount: IN_WORK_NET }, delivered: { orders: 1, amount: DELIVERED_NET } }])
    expect(typeof answer.linesNotEqual).toBe('number')
    expect(readableText(read.body)).not.toMatch(/99999/)
  })

  it('PRICE: the page\'s company names the same orders; another company id reads none', async () => {
    const same = (await worth('priced', w.ids.p1, `?companyId=${w.ids.company}`)).json() as Json
    expect(same.orders).toBe(2)
    const other = await worth('priced', w.ids.p1, `?companyId=${w.tenant}`)
    expect(other.statusCode, other.body.slice(0, 300)).toBe(200)
    expect((other.json() as Json).orders).toBe(0)
    expect((other.json() as Json).currencies).toEqual([])
  })

  it('MONEY: a reader without the price grain (Sales) reads the counts and no amount — no key, no figure', async () => {
    const read = await worth('sales', w.ids.p1)
    expect(read.statusCode, read.body.slice(0, 400)).toBe(200)
    const answer = read.json() as Json
    expect(answer.orders).toBe(2)
    expect(answer.currencies).toEqual([{ currency: 'EUR', inWork: { orders: 1 }, delivered: { orders: 1 } }])
    expect(answer).not.toHaveProperty('linesNotEqual')
    expect([...keysIn(answer)].filter((key) => MONEY_KEY.test(key))).toEqual([])
    expect(read.body).not.toMatch(FIGURES)
  })
})

describe('C-O10c To collect (owr-s2-32 step 5c): each order in work, its payment steps and their state', () => {
  it('a price holder: only the order in work (SEED-SO-0001), each step a kind, a state and its amount', async () => {
    const answer = (await worth('priced', w.ids.p1)).json() as Json
    const collect = answer.collect as Json[]
    expect(collect.map((order) => order.orderId)).toEqual([w.ids.so1])
    expect(collect[0]).toMatchObject({ number: 'SEED-SO-0001', currency: 'EUR' })
    const steps = collect[0]!.steps as Json[]
    expect(steps.length).toBeGreaterThan(0)
    for (const step of steps) {
      expect(COLLECT_STEP_KINDS).toContain(step.kind)
      expect(COLLECT_STATES).toContain(step.state)
      expect(typeof step.amount).toBe('number')
    }
  })

  it('MONEY: Sales reads the same steps and states, never an amount', async () => {
    const priced = ((await worth('priced', w.ids.p1)).json() as Json).collect as Json[]
    const read = await worth('sales', w.ids.p1)
    const collect = (read.json() as Json).collect as Json[]
    expect(collect.map((order) => order.orderId)).toEqual([w.ids.so1])
    expect((collect[0]!.steps as Json[]).map((step) => `${step.kind}:${step.state}`)).toEqual((priced[0]!.steps as Json[]).map((step) => `${step.kind}:${step.state}`))
    for (const step of collect[0]!.steps as Json[]) expect(step).not.toHaveProperty('amount')
  })

  it('MONEY: who only sees orders gets the counts, and no payment step of any order', async () => {
    const answer = (await worth('measures', w.ids.p1)).json() as Json
    expect(answer.orders).toBe(2)
    expect(answer.collect).toEqual([])
  })
})

describe('C-O10c the brand wall (owr-s2-32): customer B never reads customer A', () => {
  it('P4\'s answer holds nothing of P1\'s — a reader of every customer and a reader of P4 only', async () => {
    for (const who of ['priced', 'sales', 'onlyP4'] as const) {
      const read = await worth(who, w.ids.p4)
      expect(read.statusCode, `${who}: ${read.body.slice(0, 300)}`).toBe(200)
      const answer = read.json() as Json
      expect(answer.partyId).toBe(w.ids.p4)
      expect(answer.orders, who).toBe(0)
      expect(answer.currencies, who).toEqual([])
      expect(answer.collect, who).toEqual([])
      for (const id of P1_IDS()) expect(read.body).not.toContain(id)
      expect(read.body).not.toMatch(FIGURES)
    }
  })

  it('P4\'s reader asking for P1 gets 404 "Customer not found." — none of P1\'s ids or figures; an unknown id the same', async () => {
    const theirs = await worth('onlyP4', w.ids.p1)
    expect(theirs.statusCode).toBe(404)
    expect(theirs.json().error.message).toBe('Customer not found.')
    for (const id of P1_IDS()) expect(theirs.body).not.toContain(id)
    expect(theirs.body).not.toMatch(FIGURES)
    const unknown = await worth('priced', '00000000-0000-4000-8000-000000000000')
    expect(unknown.statusCode).toBe(404)
    expect(unknown.json().error.message).toBe('Customer not found.')
  })

  it('a reader with neither orders.view nor orders.view.own is refused; the designer counts only the orders it is on (none)', async () => {
    const nobody = await worth('nobody', w.ids.p1)
    expect(nobody.statusCode).toBe(403)
    expect(nobody.body).not.toMatch(FIGURES)
    const designer = await worth('designer', w.ids.p1)
    expect(designer.statusCode, designer.body.slice(0, 300)).toBe(200)
    expect((designer.json() as Json).orders).toBe(0)
    expect(designer.body).not.toMatch(FIGURES)
  })
})
