import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seed as seedCore, type CoreSeed } from '../seed/_core'
import { seed as seedSales, type SalesSeed } from '../seed/sales'
import { seed as seedSalesIntake } from '../seed/sales-intake'
import { openFactoryDatabase, type FactoryClient, type FactoryDatabase, type FactoryScope } from './client'
import { RUNTIME_LOGIN } from './roles'
import { seedUuid } from './seeding'
import { migratedDatabase, type MigratedDatabase } from './testing/database'

/**
 * "Your order n" of a sent portal order (owr-s2-22; …_owr_s2_portal_no_guards): the customer's own number of an order is ONE series
 * per tenant, company and customer, shared by the order request (given at its first Send) and the sales order. On a database built
 * from the migrations and seeded, through the real login and the scoped client:
 *   - a draft has none, whatever the writer gives (D7); the first Send gives the next after the customer's orders AND requests;
 *   - given once (idempotent): "Take it back" keeps it, a Send after it keeps it, a write naming another is refused;
 *   - per customer: customer B's Send takes B's own next and never moves A's; another company keeps a series of its own;
 *   - an order made after a Send takes the next number, never the request's; the order made from the request (Confirm) keeps the
 *     request's number, as does the order of the quote the request became; a number no open request holds is replaced;
 *   - the customer's portal people read their own requests' numbers, another customer none.
 * The refusals are check_violation (23514); their messages are read through raw SQL. Written, not run (the Owner's rule).
 */

const NS = 'owr-s2-22-a'

let db: MigratedDatabase
let factory: FactoryDatabase
let a: CoreSeed
let sales: SalesSeed

const key = (name: string): string => seedUuid(NS, name)
const A = { company: key('company:A'), companyB: key('company:B'), P1: key('party:P1'), P3: key('party:P3') }
const office = (): FactoryScope => ({ audience: 'office', tenantId: a.tenantId, actorId: a.actorId })
const partner = (partyId: string): FactoryScope => ({ audience: 'partner', tenantId: a.tenantId, actorId: a.actorId, partyId })
const as = <T>(scope: FactoryScope, work: (client: FactoryClient) => Promise<T>): Promise<T> => factory.withScope(scope, work)
const run = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$executeRawUnsafe(text, ...values))
const sql = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$queryRawUnsafe<Record<string, unknown>[]>(text, ...values))
const admin = async (text: string, values: unknown[] = []) => (await db.admin.query(text, values)).rows as Record<string, unknown>[]
const copyRow = (scope: FactoryScope, table: string, id: string, changes: Record<string, unknown>) =>
  run(scope, `INSERT INTO "${table}" SELECT * FROM jsonb_populate_record(NULL::"${table}", (SELECT to_jsonb(r) || $1::jsonb FROM "${table}" r WHERE r.id = $2::uuid))`, JSON.stringify(changes), id)
const update = (scope: FactoryScope, table: string, id: string, set: string, ...values: unknown[]) => run(scope, `UPDATE "${table}" SET ${set} WHERE id = $1::uuid`, id, ...values)
const tag = (prefix: string): string => `${prefix}-${randomUUID().slice(0, 8)}`
const seqOf = async (table: string, id: string) => (await admin(`SELECT "customerSeq" FROM "${table}" WHERE id = $1::uuid`, [id]))[0]!.customerSeq as number | null
/** The highest own number of the customer in the company: its orders' and its requests' (the ONE series). */
const highest = async (companyId: string, partyId: string) =>
  Number(
    (
      await admin(
        `SELECT greatest((SELECT coalesce(max("customerSeq"), 0) FROM "SalesOrder" WHERE "companyId" = $1::uuid AND "partyId" = $2::uuid),
                         (SELECT coalesce(max("customerSeq"), 0) FROM "PortalOrderRequest" WHERE "companyId" = $1::uuid AND "partyId" = $2::uuid)) AS n`,
        [companyId, partyId],
      )
    )[0]!.n,
  )

/** A new DRAFT request of the customer, made by the office (od- s.1: both doors start one); `changes` as the writer gives them. */
async function newDraft(partyId: string, companyId: string = A.company, changes: { readonly customerSeq?: number; readonly subject?: string } = {}): Promise<string> {
  const id = randomUUID()
  await as(office(), (client) => client.portalOrderRequest.create({ data: { id, companyId, partyId, ...changes }, select: { id: true } }))
  return id
}
/** DRAFT → SENT as the office sends one (its RQ- number kept when it had one); `extra` names more columns. Answers the number given. */
async function send(id: string, extra = ''): Promise<number | null> {
  expect(await update(office(), 'PortalOrderRequest', id, `status = 'SENT', number = coalesce(number, $2), "sentAt" = now(), "sentById" = $3::uuid, version = version + 1${extra}`, tag('T-RQ'), a.actorId)).toBe(1)
  return seqOf('PortalOrderRequest', id)
}
/** "Take it back": SENT → DRAFT (the number stays). */
const takeBack = (id: string) => update(office(), 'PortalOrderRequest', id, `status = 'DRAFT', "sentAt" = NULL, "sentById" = NULL, version = version + 1`)
/** A new order of P1 in company A: a copy of the seeded order (a new office number), naming `changes` (customerSeq as a writer gives it). */
async function newOrder(changes: Record<string, unknown> = {}): Promise<string> {
  const id = randomUUID()
  expect(await copyRow(office(), 'SalesOrder', sales.orderId, { id, number: tag('T-SO'), quoteVersionId: null, customerSeq: null, ...changes })).toBe(1)
  return id
}

beforeAll(async () => {
  db = await migratedDatabase('portalordernumbers')
  factory = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  a = await seedCore({ db: factory, namespace: NS })
  await seedSalesIntake({ db: factory, namespace: NS })
  sales = await seedSales({ db: factory, namespace: NS })
}, 300_000)

afterAll(async () => {
  await factory?.close()
  await db?.close()
}, 60_000)

describe('a sent portal order is "Your order n": ONE series per customer with its orders (owr-s2-22)', () => {
  it('a draft has none, whatever the writer gives (D7); the first Send gives the next after the customer’s orders and requests', async () => {
    const id = await newDraft(A.P1, A.company, { customerSeq: 99, subject: 'Made-up spring jackets' })
    expect(await seqOf('PortalOrderRequest', id)).toBeNull()
    // A draft's own edit gives none; a write that names one is refused, for the office and for the customer's portal alike.
    expect(await update(office(), 'PortalOrderRequest', id, `subject = 'Made-up spring jackets, again', version = version + 1`)).toBe(1)
    expect(await seqOf('PortalOrderRequest', id)).toBeNull()
    await expect(update(office(), 'PortalOrderRequest', id, `"customerSeq" = 5`)).rejects.toThrow(/from the database at its first Send, never from a writer/)
    await expect(update(partner(A.P1), 'PortalOrderRequest', id, `"customerSeq" = 5`)).rejects.toThrow(/from the database at its first Send, never from a writer/)
    const next = (await highest(A.company, A.P1)) + 1
    // The writer's value at the Send is replaced too.
    expect(await send(id, `, "customerSeq" = 77`)).toBe(next)
    // The orders count in the series: never below the customer's highest order.
    const orders = Number((await admin(`SELECT coalesce(max("customerSeq"), 0) AS n FROM "SalesOrder" WHERE "companyId" = $1::uuid AND "partyId" = $2::uuid`, [A.company, A.P1]))[0]!.n)
    expect(next).toBeGreaterThan(orders)
  })

  it('is given once (idempotent): Take it back keeps it, a Send after it keeps it, a write naming another is refused', async () => {
    const id = await newDraft(A.P1)
    const given = await send(id)
    expect(given).toBe(await highest(A.company, A.P1))
    expect(await takeBack(id)).toBe(1)
    expect(await seqOf('PortalOrderRequest', id)).toBe(given)
    // Another Send meanwhile takes the next; the request sent again keeps its own (never a new one, never the other's).
    const other = await send(await newDraft(A.P1))
    expect(other).toBe(given! + 1)
    expect(await send(id)).toBe(given)
    await expect(update(office(), 'PortalOrderRequest', id, `"customerSeq" = $2`, given! + 50)).rejects.toThrow(/given by the database once and never changes/)
    await expect(update(office(), 'PortalOrderRequest', id, `"customerSeq" = NULL`)).rejects.toThrow(/given by the database once and never changes/)
    // A withdrawal keeps it.
    expect(await update(office(), 'PortalOrderRequest', id, `status = 'WITHDRAWN', "withdrawnAt" = now(), version = version + 1`)).toBe(1)
    expect(await seqOf('PortalOrderRequest', id)).toBe(given)
  })

  it('per customer: B’s Send takes B’s own next and never moves A’s; another company keeps a series of its own', async () => {
    const aBefore = await highest(A.company, A.P1)
    const bBefore = await highest(A.company, A.P3)
    const b1 = await send(await newDraft(A.P3))
    const b2 = await send(await newDraft(A.P3))
    expect([b1, b2]).toEqual([bBefore + 1, bBefore + 2])
    expect(await highest(A.company, A.P1)).toBe(aBefore)
    expect(await send(await newDraft(A.P1))).toBe(aBefore + 1)
    // The same customer in another company: that company's own series.
    const elsewhereBefore = await highest(A.companyB, A.P1)
    expect(await send(await newDraft(A.P1, A.companyB))).toBe(elsewhereBefore + 1)
    expect(await highest(A.company, A.P1)).toBe(aBefore + 1)
  })

  it('an order made after a Send takes the next number, never the request’s; Confirm keeps the request’s number', async () => {
    const sent = await newDraft(A.P1)
    const n = (await send(sent))!
    // The office's own order meanwhile (no request): the next after the request, never its number.
    const meanwhile = await newOrder()
    expect(await seqOf('SalesOrder', meanwhile)).toBe(n + 1)
    // Confirm: the order made naming its sent request's number keeps it (the request has no order yet).
    const confirmed = await newOrder({ customerSeq: n })
    expect(await seqOf('SalesOrder', confirmed)).toBe(n)
    expect(await update(office(), 'PortalOrderRequest', sent, `status = 'ACCEPTED', "salesOrderId" = $2::uuid, "decidedAt" = now(), "decidedById" = $3::uuid, version = version + 1`, confirmed, a.actorId)).toBe(1)
    expect(await seqOf('PortalOrderRequest', sent)).toBe(n)
    // A second order naming it: an order holds it, and the request has its order — the next instead.
    const again = await newOrder({ customerSeq: n })
    expect(await seqOf('SalesOrder', again)).toBe((await highest(A.company, A.P1)))
    expect(await seqOf('SalesOrder', again)).not.toBe(n)
    // A number no request holds, or a draft's, is replaced by the next as before.
    const made = await newOrder({ customerSeq: 99_999 })
    expect(await seqOf('SalesOrder', made)).toBe(await highest(A.company, A.P1))
    expect(await seqOf('SalesOrder', made)).not.toBe(99_999)
  })

  it('the quote a request became: its order keeps the request’s number; a second order of it takes the next', async () => {
    const sent = await newDraft(A.P1)
    const n = (await send(sent))!
    expect(await update(office(), 'PortalOrderRequest', sent, `status = 'ACCEPTED', "quoteId" = $2::uuid, "decidedAt" = now(), "decidedById" = $3::uuid, version = version + 1`, sales.quoteId, a.actorId)).toBe(1)
    // The seeded quote's ACCEPTED version (an order is made only from an accepted version of a quote of its own company).
    const version = sales.acceptedVersionId
    // Not as an order of no quote (that is Confirm's, and this request is decided): the next.
    const plain = await newOrder({ customerSeq: n })
    expect(await seqOf('SalesOrder', plain)).not.toBe(n)
    const ofQuote = await newOrder({ customerSeq: n, quoteVersionId: version })
    expect(await seqOf('SalesOrder', ofQuote)).toBe(n)
    const second = await newOrder({ customerSeq: n, quoteVersionId: version })
    expect(await seqOf('SalesOrder', second)).toBe(await highest(A.company, A.P1))
  })

  it('an order’s number still never changes once given (as before)', async () => {
    const id = await newOrder()
    await expect(update(office(), 'SalesOrder', id, `"customerSeq" = 4242`)).rejects.toThrow(/given by the database once and never changes/)
  })

  it('the customer’s portal people read their own requests’ numbers; another customer none', async () => {
    const id = await newDraft(A.P1)
    const n = await send(id)
    expect(await sql(partner(A.P1), `SELECT "customerSeq" FROM "PortalOrderRequest" WHERE id = $1::uuid`, id)).toEqual([{ customerSeq: n }])
    expect(await sql(partner(A.P3), `SELECT "customerSeq" FROM "PortalOrderRequest" WHERE id = $1::uuid`, id)).toEqual([])
    expect(await sql(partner(A.P3), `SELECT "customerSeq" FROM "PortalOrderRequest" WHERE "partyId" = $1::uuid`, A.P1)).toEqual([])
  })
})
