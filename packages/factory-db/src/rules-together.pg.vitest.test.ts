import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seed as seedAgreedPrices, type AgreedPricesSeed } from '../seed/agreed-prices'
import { seed as seedCore, type CoreSeed } from '../seed/_core'
import { seed as seedPortalSales, type PortalSalesSeed } from '../seed/portal-sales'
import { seed as seedTwoBrands, type TwoBrandsSeed } from '../seed/two-brands'
import { openFactoryDatabase, type FactoryClient, type FactoryDatabase, type FactoryScope } from './client'
import { RUNTIME_LOGIN } from './roles'
import { seedUuid } from './seeding'
import { migratedDatabase, type MigratedDatabase } from './testing/database'

/**
 * Two guards that hold the rules of several parts each (…_order_and_price_rules_together_guards), on a database built from the migrations and
 * seeded, through the real login and the scoped client. A later folder that redefines one of them from an older body fails here.
 *   - factory_sales_order_guard    every way back of an order (its confirm, its print, its end, a delivery) only by the command that names
 *                                  it, and no way opens another.
 *   - factory_deposit_request_guard, factory_sales_order_milestone_guard   cancelled with the order: open again with it; paid by mistake:
 *                                  asked for again, and only what the payment wrote goes.
 *   - factory_portal_order_request_guard   the office's no taken back by its own command; a deleted draft waits for its end.
 *   - factory_agreed_price_guard   the price agreed before counts while a new one waits (all of it or none, gone with the yes); a
 *                                  customer's yes that waits is of a person of that customer, and becomes the yes also over an older price.
 * Every name is made up.
 */

const NS = 'rules-together'
let db: MigratedDatabase
let factory: FactoryDatabase
let a: CoreSeed
let prices: AgreedPricesSeed
let two: TwoBrandsSeed
let portal: PortalSalesSeed
let baseOrder = ''

const office = (): FactoryScope => ({ audience: 'office', tenantId: a.tenantId, actorId: a.actorId })
const customer = (): FactoryScope => ({ audience: 'partner', tenantId: a.tenantId, actorId: prices.buyerId, partyId: prices.partyId })
const as = <T>(scope: FactoryScope, work: (client: FactoryClient) => Promise<T>): Promise<T> => factory.withScope(scope, work)
const run = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$executeRawUnsafe(text, ...values))
const admin = async (text: string, values: unknown[] = []) => (await db.admin.query(text, values)).rows as Record<string, unknown>[]
const refusalOf = (work: Promise<unknown>): Promise<string | null> => work.then(() => null, (error: Error) => error.message)

/** Set-up only: written as the owner with every trigger off. */
async function force(text: string, values: unknown[]): Promise<void> {
  await db.admin.query('BEGIN')
  try {
    await db.admin.query("SET LOCAL session_replication_role = 'replica'")
    await db.admin.query(text, values)
    await db.admin.query('COMMIT')
  } catch (error) {
    await db.admin.query('ROLLBACK')
    throw error
  }
}
/** A copy of row `from` of `table` with `changes`; its id. */
async function plant(table: string, from: string, changes: Record<string, unknown>): Promise<string> {
  const id = randomUUID()
  await force(`INSERT INTO "${table}" SELECT * FROM jsonb_populate_record(NULL::"${table}", (SELECT to_jsonb(r) || $1::jsonb FROM "${table}" r WHERE r.id = $2::uuid))`, [JSON.stringify({ ...changes, id }), from])
  return id
}
/** A copy of a seeded order in `status`. */
const order = (status: string, changes: Record<string, unknown> = {}): Promise<string> =>
  plant('SalesOrder', baseOrder, { number: `T-SO-${randomUUID().slice(0, 8)}`, customerSeq: null, quoteVersionId: null, status, deliveredAt: null, closedAt: null, cancelReason: null, confirmationSentAt: null, confirmationVersion: null, ...changes })
/** A deposit of `orderId` in `status`, with no payment and no invoice on it. */
const deposit = (orderId: string, status: string, changes: Record<string, unknown> = {}): Promise<string> => plant('DepositRequest', portal.depositRequestId, { orderId, quoteVersionId: null, status, paidAt: null, statusNote: null, ...changes })
/** The deposit's step in the payment plan of its order. */
async function stepOf(orderId: string, depositRequestId: string, status: string, changes: { readonly paidAt?: string; readonly statusNote?: string } = {}): Promise<string> {
  const id = randomUUID()
  await force(
    `INSERT INTO "SalesOrderMilestone" (id, "tenantId", "companyId", "orderId", "partyId", seq, kind, amount, "depositRequestId", status, "paidAt", "statusNote", "updatedAt")
     SELECT $1::uuid, o."tenantId", o."companyId", o.id, o."partyId", 1, 'DEPOSIT', 1000, $3::uuid, $4::"SalesMilestoneStatus", $5::timestamptz, $6, now() FROM "SalesOrder" o WHERE o.id = $2::uuid`,
    [id, orderId, depositRequestId, status, changes.paidAt ?? null, changes.statusNote ?? null],
  )
  return id
}
/** One change by the office; with a code, in the transaction of the command that names it. */
const changeOf = (table: string) => (id: string, set: string, code?: string) =>
  as(office(), (client) =>
    client.$transaction(async (tx) => {
      if (code) await tx.$queryRawUnsafe('SELECT "factory_override_allow"(ARRAY[$1]::text[], $2) AS ok', code, 'Made-up: pressed too early.')
      return tx.$executeRawUnsafe(`UPDATE "${table}" SET ${set}, version = version + 1 WHERE id = $1::uuid`, id)
    }),
  )
const change = changeOf('SalesOrder')
const statusOf = async (id: string) => (await admin('SELECT status::text AS status FROM "SalesOrder" WHERE id = $1::uuid', [id]))[0]!.status

/** One change of an agreed price, by the office or by the customer. */
const price = (scope: FactoryScope, id: string, set: string, ...values: unknown[]) => run(scope, `UPDATE "AgreedPrice" SET ${set}, version = version + 1 WHERE id = $1::uuid`, id, ...values)
const priceNow = async (id: string) =>
  (await admin('SELECT state::text AS state, "unitPrice"::float AS price, "standingPrice"::float AS standing, "yesHeldById"::text AS held FROM "AgreedPrice" WHERE id = $1::uuid', [id]))[0]!
/** A new price of the office over one that was agreed: the agreed one stands until the customer says yes. */
const offerOver = (id: string, unitPrice: number) =>
  price(office(), id, '"standingPrice" = "unitPrice", "standingAgreedAt" = "agreedAt", "standingAgreedById" = "agreedById", "unitPrice" = $2::numeric, "offeredAt" = clock_timestamp(), state = \'OFFER\', "agreedAt" = NULL, "agreedById" = NULL', unitPrice)
const YES = 'state = \'AGREED\', "agreedAt" = clock_timestamp(), "agreedById" = $2::uuid'
const NONE_BEFORE = '"standingPrice" = NULL, "standingAgreedAt" = NULL, "standingAgreedById" = NULL'
const HOLD = '"yesHeldUntil" = clock_timestamp() + interval \'10 seconds\', "yesHeldById" = $2::uuid'
const NO_HOLD = '"yesHeldUntil" = NULL, "yesHeldById" = NULL'

beforeAll(async () => {
  db = await migratedDatabase('rulestogether')
  factory = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  a = await seedCore({ db: factory, namespace: NS })
  portal = await seedPortalSales({ db: factory, namespace: NS })
  prices = await seedAgreedPrices({ db: factory, namespace: NS })
  two = await seedTwoBrands({ db: factory, namespace: NS })
  baseOrder = String((await admin('SELECT id::text AS id FROM "SalesOrder" WHERE "tenantId" = $1::uuid AND "partyId" = $2::uuid AND status = \'CONFIRMED\' ORDER BY number LIMIT 1', [a.tenantId, seedUuid(NS, 'party:P1')]))[0]!.id)
}, 1_500_000)

afterAll(async () => {
  await factory?.close()
  await db?.close()
}, 60_000)

describe('an order: taken back by its own command, opened again after its closing', () => {
  it('the confirm taken back: a confirmed order waits for the yes again only when the command names it', async () => {
    const id = await order('CONFIRMED')
    expect(await refusalOf(change(id, `status = 'PENDING_APPROVAL'`))).toMatch(/waits for a yes \(PENDING_APPROVAL\) only from its making/)
    expect(await refusalOf(change(id, `status = 'PENDING_APPROVAL'`, 'TAKE_BACK_PRINT'))).toMatch(/waits for a yes \(PENDING_APPROVAL\) only from its making/)
    expect(await change(id, `status = 'PENDING_APPROVAL'`, 'TAKE_BACK_CONFIRM')).toBe(1)
    expect(await change(id, `status = 'CONFIRMED'`)).toBe(1)
  })

  it('the print taken back: an order in production is confirmed again only when the command names it, never by a plain update', async () => {
    const id = await order('IN_PRODUCTION')
    expect(await refusalOf(change(id, `status = 'CONFIRMED'`))).toMatch(/cannot move from IN_PRODUCTION to CONFIRMED/)
    expect(await refusalOf(change(id, `status = 'CONFIRMED'`, 'TAKE_BACK_CONFIRM'))).toMatch(/cannot move from IN_PRODUCTION to CONFIRMED/)
    expect(await change(id, `status = 'CONFIRMED'`, 'TAKE_BACK_PRINT')).toBe(1)
    const ready = await order('READY')
    expect(await refusalOf(change(ready, `status = 'CONFIRMED'`, 'TAKE_BACK_PRINT'))).toMatch(/cannot move from READY to CONFIRMED/)
  })

  it('its end taken back: a closed order as it was delivered or shipped, a cancelled one as it was; only what the end wrote goes', async () => {
    const now = new Date().toISOString()
    const delivered = await order('CLOSED', { deliveredAt: now, closedAt: now })
    expect(await refusalOf(change(delivered, `status = 'DELIVERED', "closedAt" = NULL`))).toMatch(/is CLOSED; it never changes/)
    expect(await refusalOf(change(delivered, `status = 'DELIVERED', "closedAt" = NULL, "deliveredAt" = "deliveredAt" - interval '1 day'`, 'TAKE_BACK_CLOSE'))).toMatch(/taking the end of sales order .* back changes only/)
    expect(await change(delivered, `status = 'DELIVERED', "closedAt" = NULL`, 'TAKE_BACK_CLOSE')).toBe(1)
    const cancelled = await order('CANCELLED', { closedAt: now, cancelReason: 'Made-up: the customer withdrew it.' })
    expect(await refusalOf(change(cancelled, `status = 'CONFIRMED', "closedAt" = NULL, "cancelReason" = NULL`, 'TAKE_BACK_CLOSE'))).toMatch(/is CANCELLED; it never changes/)
    expect(await change(cancelled, `status = 'CONFIRMED', "closedAt" = NULL, "cancelReason" = NULL`, 'TAKE_BACK_CANCEL')).toBe(1)
  })

  it('one way back does not open another: a closed order is never confirmed or waiting again, a delivery goes back only with its shipment', async () => {
    const now = new Date().toISOString()
    const id = await order('CLOSED', { closedAt: now })
    for (const [status, code] of [['CONFIRMED', 'TAKE_BACK_PRINT'], ['PENDING_APPROVAL', 'TAKE_BACK_CONFIRM'], ['CONFIRMED', 'TAKE_BACK_CANCEL']] as const) expect(await refusalOf(change(id, `status = '${status}', "closedAt" = NULL`, code)), code).toMatch(/is CLOSED; it never changes/)
    expect(await statusOf(id)).toBe('CLOSED')
    const delivered = await order('DELIVERED', { deliveredAt: now })
    expect(await refusalOf(change(delivered, `status = 'SHIPPED', "deliveredAt" = NULL`, 'TAKE_BACK_CLOSE'))).toMatch(/cannot move from DELIVERED to SHIPPED/)
    expect(await change(delivered, `status = 'SHIPPED', "deliveredAt" = NULL`, 'SHIPMENT_UNDONE')).toBe(1)
  })
})

describe('the deposit of an order and its step: open again with a cancel taken back, asked for again when paid by mistake', () => {
  it('cancelled with the order: open again only by the command that takes the cancel back, with the same amount', async () => {
    const of = await order('CONFIRMED')
    const asked = await deposit(of, 'CANCELLED', { statusNote: 'Made-up: the order was cancelled.' })
    const step = await stepOf(of, asked, 'CANCELLED', { statusNote: 'Made-up: the order was cancelled.' })
    for (const [table, id] of [['DepositRequest', asked], ['SalesOrderMilestone', step]] as const) {
      expect(await refusalOf(changeOf(table)(id, `status = 'OPEN', "statusNote" = NULL`)), table).toMatch(/is CANCELLED; it never changes/)
      expect(await refusalOf(changeOf(table)(id, `status = 'OPEN', "statusNote" = NULL, amount = amount + 1`, 'TAKE_BACK_CANCEL')), table).toMatch(/is CANCELLED; it never changes/)
      expect(await changeOf(table)(id, `status = 'OPEN', "statusNote" = NULL`, 'TAKE_BACK_CANCEL'), table).toBe(1)
    }
  })

  it('paid by mistake: the deposit is asked for again, then its step is open with it; the amount never changes', async () => {
    const now = new Date().toISOString()
    const of = await order('CONFIRMED')
    const asked = await deposit(of, 'PAID', { paidAt: now })
    const step = await stepOf(of, asked, 'PAID', { paidAt: now })
    // Only the command that says so opens a paid deposit again.
    expect(await refusalOf(changeOf('DepositRequest')(asked, `status = 'OPEN', "paidAt" = NULL`))).toMatch(/is PAID; it never changes/)
    // Its deposit still says paid: the step stays paid.
    expect(await refusalOf(changeOf('SalesOrderMilestone')(step, `status = 'OPEN', "paidAt" = NULL`))).toMatch(/is PAID; it never changes/)
    for (const [table, id] of [['DepositRequest', asked], ['SalesOrderMilestone', step]] as const) {
      expect(await refusalOf(changeOf(table)(id, `status = 'OPEN', "paidAt" = NULL, amount = amount + 1`)), table).toMatch(/is PAID; it never changes/)
      expect(await changeOf(table)(id, `status = 'OPEN', "paidAt" = NULL`, 'TAKE_BACK_PAID'), table).toBe(1)
    }
  })
})

describe('an order a customer sends: our no taken back, a draft that is deleted', () => {
  const request = changeOf('PortalOrderRequest')
  it('our no is taken back only by its own command: the order is sent again as before', async () => {
    const back = `status = 'SENT', "refuseReason" = NULL, "decidedAt" = NULL, "decidedById" = NULL`
    expect(await refusalOf(request(portal.requests.refused, back))).toMatch(/REFUSED/)
    expect(await request(portal.requests.refused, back, 'TAKE_BACK_REFUSE')).toBe(1)
  })

  it('a draft its customer deleted waits for its end, and Undo clears that; an order that is sent has no such end', async () => {
    const set = (id: string, value: string) => run(customer(), `UPDATE "PortalOrderRequest" SET "discardAt" = ${value}, version = version + 1 WHERE id = $1::uuid`, id)
    expect(await set(portal.requests.draft, `clock_timestamp() + interval '10 seconds'`)).toBe(1)
    expect(await set(portal.requests.draft, 'NULL')).toBe(1)
    expect(await refusalOf(set(portal.requests.sent, `clock_timestamp() + interval '10 seconds'`))).not.toBeNull()
  })
})

/** Said by the table's own check, else by the guard. */
const ONLY_WHILE_IT_WAITS = /AgreedPrice_standing_check|only while a new one waits for a yes/

describe('an agreed price: the one before counts while a new one waits, and a yes can wait some seconds', () => {
  it('the price agreed before stands with its day and its person, all three or none, only while the new one waits', async () => {
    const id = prices.prices.jkt01From1
    expect((await priceNow(id)).state).toBe('AGREED')
    expect(await refusalOf(price(office(), id, '"standingPrice" = 10, "standingAgreedAt" = "agreedAt", "standingAgreedById" = "agreedById"'))).toMatch(ONLY_WHILE_IT_WAITS)
    const before = (await priceNow(id)).price
    // Only what was agreed can stand before a new price: with its own price, its own day and its own person.
    expect(await refusalOf(price(office(), id, `state = 'OFFER', "agreedAt" = NULL, "agreedById" = NULL, "unitPrice" = 501, "offeredAt" = clock_timestamp(), "standingPrice" = 7, "standingAgreedAt" = "agreedAt", "standingAgreedById" = "agreedById"`))).toMatch(/is the one that was agreed, with who and when/)
    expect(await refusalOf(run(customer(), 'SELECT "standingAgreedById" FROM "AgreedPrice" WHERE id = $1::uuid', id)), 'the customer never reads who of the factory agreed').toMatch(/permission denied/)
    expect(await offerOver(id, 501)).toBe(1)
    expect(await priceNow(id)).toEqual({ state: 'OFFER', price: 501, standing: before, held: null })
    expect(await refusalOf(price(office(), id, '"standingAgreedById" = NULL'))).toMatch(ONLY_WHILE_IT_WAITS)
  })

  it('the customer says yes over a price agreed before: the yes counts, the one before is gone; kept beside the yes it is refused', async () => {
    const id = prices.prices.jkt01From1
    expect(await refusalOf(price(customer(), id, YES, prices.buyerId))).toMatch(ONLY_WHILE_IT_WAITS)
    expect(await refusalOf(price(customer(), id, `${YES}, ${NONE_BEFORE}, "unitPrice" = 1`, prices.buyerId))).toMatch(/only says yes to an offer/)
    expect(await price(customer(), id, `${YES}, ${NONE_BEFORE}`, prices.buyerId)).toBe(1)
    expect(await priceNow(id)).toEqual({ state: 'AGREED', price: 501, standing: null, held: null })
  })

  it('a yes that waits is of a person of that customer; a new price of ours ends it', async () => {
    const id = prices.prices.jkt01From1
    expect(await offerOver(id, 502)).toBe(1)
    for (const other of [two.second.userId, a.actorId]) expect(await refusalOf(price(office(), id, HOLD, other))).toMatch(/the yes that waits on price .* is of a portal person of its customer/)
    expect(await price(office(), id, HOLD, prices.buyerId)).toBe(1)
    expect(await priceNow(id)).toEqual({ state: 'OFFER', price: 502, standing: 501, held: prices.buyerId })
    expect(await refusalOf(price(office(), id, '"unitPrice" = 503, "offeredAt" = clock_timestamp()'))).toMatch(/is a new offer \(a later offer time, no yes that waits\)/)
    expect(await price(office(), id, `"unitPrice" = 503, "offeredAt" = clock_timestamp(), ${NO_HOLD}`)).toBe(1)
    expect(await priceNow(id)).toEqual({ state: 'OFFER', price: 503, standing: 501, held: null })
  })

  it('the yes that waited becomes the yes also over a price agreed before: both the waiting and the one before are gone', async () => {
    const id = prices.prices.jkt01From1
    expect(await price(office(), id, HOLD, prices.buyerId)).toBe(1)
    expect(await refusalOf(price(customer(), id, `${YES}, ${NO_HOLD}`, prices.buyerId))).toMatch(ONLY_WHILE_IT_WAITS)
    expect(await price(customer(), id, `${YES}, ${NO_HOLD}, ${NONE_BEFORE}`, prices.buyerId)).toBe(1)
    expect(await priceNow(id)).toEqual({ state: 'AGREED', price: 503, standing: null, held: null })
  })
})
