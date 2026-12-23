import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { CUSTOMER_WAIT_WORDS } from './customer-waits'
import { keysIn, MONEY_KEY, officeWorld, type Json, type OfficeWorld } from './testing/office-world'

/**
 * owr-s2-29 (look round 3, C-O9: "Nothing waits for the customer." while the customer's portal said "Deposit to pay by …") — the
 * customer-waits read (./customer-waits.ts) through the app's real routes on a throwaway PostgreSQL 17 database from the migrations (the
 * runtime login: row-level security is real), the office orders world (SEED-SO-0001/-0002/-0003 are customer P1's). Rows are planted
 * with the database's rules off. Every name is made up.
 * `node scripts/factory/run-pg-tests.mjs modules/sales/orders/owr-s2-29-waits`.
 *
 *   DEPOSIT   an OPEN deposit request waits on the customer whether or not the order is marked depositRequired (the extra deposit
 *             asked after a change: SEED-SO-W39-02's case); a PAID or CANCELLED request does not; an OPEN before-shipping request
 *             stays REST
 *   WALL      customer B never reads customer A's waits: P4's answer holds none of P1's orders (a reader of every customer and a
 *             reader of P4 only); P4's reader asking for P1 gets 404 "Customer not found." and none of P1's ids; never an amount
 *   SCOPE     a reader of every customer with orders.view and no parties.view reaches the customer (one `anyOf` clause: Prisma drops
 *             an empty object inside OR — it was 404)
 *   SUBJECT   GET /sales/orders: a row's `subject` = the customer's Draft/Sent order it was confirmed from (portal-orders/store.ts
 *             orderSubjects); an order made in the office: null; P4's reader never gets P1's row or its subject
 */

vi.setConfig({ testTimeout: 120_000 })

let w: OfficeWorld
const OPEN_EXTRA = newId()
const PAID = newId()
const CANCELLED = newId()

const deposit = (id: string, orderId: string, status: 'OPEN' | 'PAID' | 'CANCELLED', amount: number) => ({
  sql: `INSERT INTO "DepositRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, currency, amount, "dueDate", "fiscalDocument", "fiscalRule", status, version, "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, 'ACCONTO', 'EUR', $6, current_date + 7, 'NONE', 'made-up-rule', $7, 1, now(), now())`,
  values: [id, w.tenant, w.ids.company, w.ids.p1, orderId, amount, status],
})

beforeAll(async () => {
  w = await officeWorld('s229waits') // the database label holds at most 20 characters (owb_of1_ + 12)
  await w.planted([
    // SEED-SO-0003: NOT marked depositRequired, an extra deposit asked after a change is OPEN (the portal: "Deposit to pay by …").
    { sql: `UPDATE "SalesOrder" SET "depositRequired" = false, "reapprovalNeededAt" = NULL, status = 'IN_PRODUCTION' WHERE id = $1`, values: [w.ids.so3] },
    deposit(OPEN_EXTRA, w.ids.so3, 'OPEN', 765432),
    // SEED-SO-0002: its requests are PAID and CANCELLED: nothing of them waits.
    { sql: `UPDATE "SalesOrder" SET "depositRequired" = false, status = 'CONFIRMED' WHERE id = $1`, values: [w.ids.so2] },
    deposit(PAID, w.ids.so2, 'PAID', 111111),
    deposit(CANCELLED, w.ids.so2, 'CANCELLED', 222222),
    // SUBJECT: SEED-SO-0002 was confirmed from SEED-RQ-0002 (ACCEPTED): its subject names the row.
    { sql: `UPDATE "PortalOrderRequest" SET subject = 'Made-up race kit 2027' WHERE id = $1`, values: [w.ids.rq2] },
  ])
}, 900_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

const waits = (who: Parameters<OfficeWorld['get']>[0], partyId: string) => w.get(who, `/sales/customers/${partyId}/customer-waits`)
const thingsOf = (answer: Json, orderId: string): Json[] => ((answer.orders as Json[]).find((row) => row.orderId === orderId)?.things as Json[] | undefined) ?? []

describe('C-O9 the deposit waits on the customer (owr-s2-29)', () => {
  it('an OPEN deposit request on an order NOT marked depositRequired is a DEPOSIT thing (en + it)', async () => {
    const read = await waits('sales', w.ids.p1)
    expect(read.statusCode, read.body.slice(0, 400)).toBe(200)
    const answer = read.json() as Json
    const row = (answer.orders as Json[]).find((order) => order.orderId === w.ids.so3)
    expect(row, JSON.stringify(answer).slice(0, 400)).toMatchObject({ number: 'SEED-SO-0003' })
    expect(row!.things).toContainEqual({ kind: 'DEPOSIT', words: CUSTOMER_WAIT_WORDS.DEPOSIT })
    expect(CUSTOMER_WAIT_WORDS.DEPOSIT.it.length).toBeGreaterThan(0)
  })

  it('who only sees orders is not told that a payment is open, and the answer says that it leaves this out', async () => {
    const theirs = (await waits('measures', w.ids.p1)).json() as Json
    expect(theirs.moneyTold).toBe(false)
    expect((theirs.orders as Json[]).flatMap((order) => (order.things as Json[]).map((thing) => thing.kind)).filter((kind) => kind === 'DEPOSIT' || kind === 'REST')).toEqual([])
    expect(((await waits('sales', w.ids.p1)).json() as Json).moneyTold).toBe(true)
  })

  it('a PAID or CANCELLED request waits on nobody: no DEPOSIT on SEED-SO-0002', async () => {
    const answer = (await waits('sales', w.ids.p1)).json() as Json
    expect(thingsOf(answer, w.ids.so2).map((thing) => thing.kind)).not.toContain('DEPOSIT')
  })

  it('MONEY: the amount never leaves (words only)', async () => {
    const answer = (await waits('sales', w.ids.p1)).json()
    expect([...keysIn(answer)].filter((key) => MONEY_KEY.test(key))).toEqual([])
    expect(JSON.stringify(answer)).not.toMatch(/765432|7654\.32/)
  })

  it('BRAND WALL: customer B (P4) never reads customer A\'s (P1) waits — a reader of every customer and a reader of P4 only', async () => {
    for (const who of ['sales', 'onlyP4'] as const) {
      const read = await waits(who, w.ids.p4)
      expect(read.statusCode, `${who}: ${read.body.slice(0, 300)}`).toBe(200)
      const answer = read.json() as Json
      expect(answer.partyId).toBe(w.ids.p4)
      for (const id of [w.ids.so1, w.ids.so2, w.ids.so3, OPEN_EXTRA]) expect(read.body).not.toContain(id)
      expect(read.body).not.toMatch(/SEED-SO-000[123]/)
    }
  })

  it('BRAND WALL: P4\'s reader asking for P1 gets 404 "Customer not found." and none of P1\'s ids', async () => {
    const theirs = await waits('onlyP4', w.ids.p1)
    expect(theirs.statusCode).toBe(404)
    expect(theirs.json().error.message).toBe('Customer not found.')
    for (const id of [w.ids.so1, w.ids.so2, w.ids.so3, OPEN_EXTRA]) expect(theirs.body).not.toContain(id)
  })
})

describe('owr-s2-29 — SCOPE and the office rows\' subject (C-O10a)', () => {
  it('SCOPE: orders.view over every customer, no parties.view, reaches the customer (200, not 404)', async () => {
    const read = await waits('sales', w.ids.p1)
    expect(read.statusCode, read.body.slice(0, 300)).toBe(200)
    expect((read.json() as Json).partyId).toBe(w.ids.p1)
  })

  it('SUBJECT: a row says the subject of the customer\'s order it was confirmed from; an order made in the office: null', async () => {
    const read = await w.get('sales', `/sales/orders?partyId=${w.ids.p1}&limit=50`)
    expect(read.statusCode, read.body.slice(0, 300)).toBe(200)
    const rows = (read.json() as Json).orders as Json[]
    expect(rows.find((row) => row.id === w.ids.so2)?.subject).toBe('Made-up race kit 2027')
    const so1 = rows.find((row) => row.id === w.ids.so1)
    expect(so1).toBeDefined()
    expect(so1!.subject).toBeNull()
    for (const row of rows) expect(row).toHaveProperty('subject')
  })

  it('BRAND WALL: P4\'s reader never gets P1\'s rows nor their subject', async () => {
    const read = await w.get('onlyP4', '/sales/orders?limit=50')
    expect(read.statusCode, read.body.slice(0, 300)).toBe(200)
    expect(read.body).not.toContain('Made-up race kit 2027')
    for (const id of [w.ids.so1, w.ids.so2, w.ids.so3]) expect(read.body).not.toContain(id)
  })
})
