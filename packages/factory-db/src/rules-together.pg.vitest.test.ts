import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seed as seedAgreedPrices, type AgreedPricesSeed } from '../seed/agreed-prices'
import { seed as seedCore, type CoreSeed } from '../seed/_core'
import { seed as seedPortalSales } from '../seed/portal-sales'
import { seed as seedTwoBrands, type TwoBrandsSeed } from '../seed/two-brands'
import { openFactoryDatabase, type FactoryClient, type FactoryDatabase, type FactoryScope } from './client'
import { RUNTIME_LOGIN } from './roles'
import { seedUuid } from './seeding'
import { migratedDatabase, type MigratedDatabase } from './testing/database'

/**
 * Two guards that hold the rules of two parts each (…_order_and_price_rules_together_guards), on a database built from the migrations and
 * seeded, through the real login and the scoped client. A later folder that redefines one of them from an older body fails here.
 *   - factory_sales_order_guard    the confirm and the print are taken back only by the command that names it; a closed order opens again
 *                                  and only its closing goes; neither way opens the other.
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
let baseOrder = ''

const office = (): FactoryScope => ({ audience: 'office', tenantId: a.tenantId, actorId: a.actorId })
const customer = (): FactoryScope => ({ audience: 'partner', tenantId: a.tenantId, actorId: prices.buyerId, partyId: prices.partyId })
const as = <T>(scope: FactoryScope, work: (client: FactoryClient) => Promise<T>): Promise<T> => factory.withScope(scope, work)
const run = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$executeRawUnsafe(text, ...values))
const admin = async (text: string, values: unknown[] = []) => (await db.admin.query(text, values)).rows as Record<string, unknown>[]
const refusalOf = (work: Promise<unknown>): Promise<string | null> => work.then(() => null, (error: Error) => error.message)

/** A copy of a seeded order in `status`, planted as the owner with every trigger off (set-up only). */
async function order(status: string, changes: Record<string, unknown> = {}): Promise<string> {
  const id = randomUUID()
  const row = { id, number: `T-SO-${id.slice(0, 8)}`, customerSeq: null, quoteVersionId: null, status, deliveredAt: null, closedAt: null, cancelReason: null, confirmationSentAt: null, confirmationVersion: null, ...changes }
  await db.admin.query('BEGIN')
  try {
    await db.admin.query("SET LOCAL session_replication_role = 'replica'")
    await db.admin.query('INSERT INTO "SalesOrder" SELECT * FROM jsonb_populate_record(NULL::"SalesOrder", (SELECT to_jsonb(r) || $1::jsonb FROM "SalesOrder" r WHERE r.id = $2::uuid))', [JSON.stringify(row), baseOrder])
    await db.admin.query('COMMIT')
  } catch (error) {
    await db.admin.query('ROLLBACK')
    throw error
  }
  return id
}
/** One change of an order by the office; with a code, in the transaction of the command that names it. */
const change = (id: string, set: string, code?: string) =>
  as(office(), (client) =>
    client.$transaction(async (tx) => {
      if (code) await tx.$queryRawUnsafe('SELECT "factory_override_allow"(ARRAY[$1]::text[], $2) AS ok', code, 'Made-up: pressed too early.')
      return tx.$executeRawUnsafe(`UPDATE "SalesOrder" SET ${set}, version = version + 1 WHERE id = $1::uuid`, id)
    }),
  )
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
  await seedPortalSales({ db: factory, namespace: NS })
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

  it('a closed order opens again as it was delivered or shipped: its closing goes, nothing else of it changes', async () => {
    const now = new Date().toISOString()
    const delivered = await order('CLOSED', { deliveredAt: now, closedAt: now })
    expect(await refusalOf(change(delivered, `status = 'DELIVERED', "closedAt" = NULL, "deliveredAt" = "deliveredAt" - interval '1 day'`))).toMatch(/is CLOSED; it never changes/)
    expect(await change(delivered, `status = 'DELIVERED', "closedAt" = NULL`)).toBe(1)
    const shipped = await order('CLOSED', { closedAt: now })
    expect(await change(shipped, `status = 'SHIPPED', "closedAt" = NULL`)).toBe(1)
    const cancelled = await order('CANCELLED', { closedAt: now, cancelReason: 'Made-up: the customer withdrew it.' })
    expect(await refusalOf(change(cancelled, `status = 'DELIVERED', "closedAt" = NULL, "cancelReason" = NULL`))).toMatch(/is CANCELLED; it never changes/)
  })

  it('one way back does not open the other: a closed order is never confirmed or waiting again, whatever the command names', async () => {
    const id = await order('CLOSED', { closedAt: new Date().toISOString() })
    for (const [status, code] of [['CONFIRMED', 'TAKE_BACK_PRINT'], ['PENDING_APPROVAL', 'TAKE_BACK_CONFIRM']] as const) expect(await refusalOf(change(id, `status = '${status}', "closedAt" = NULL`, code)), status).toMatch(/is CLOSED; it never changes/)
    expect(await statusOf(id)).toBe('CLOSED')
  })
})

describe('an agreed price: the one before counts while a new one waits, and a yes can wait some seconds', () => {
  it('the price agreed before stands with its day and its person, all three or none, only while the new one waits', async () => {
    const id = prices.prices.jkt01From1
    expect((await priceNow(id)).state).toBe('AGREED')
    expect(await refusalOf(price(office(), id, '"standingPrice" = 10, "standingAgreedAt" = "agreedAt", "standingAgreedById" = "agreedById"'))).toMatch(/only while a new one waits for a yes/)
    const before = (await priceNow(id)).price
    expect(await offerOver(id, 501)).toBe(1)
    expect(await priceNow(id)).toEqual({ state: 'OFFER', price: 501, standing: before, held: null })
    expect(await refusalOf(price(office(), id, '"standingAgreedById" = NULL'))).toMatch(/only while a new one waits for a yes/)
  })

  it('the customer says yes over a price agreed before: the yes counts, the one before is gone; kept beside the yes it is refused', async () => {
    const id = prices.prices.jkt01From1
    expect(await refusalOf(price(customer(), id, YES, prices.buyerId))).toMatch(/only while a new one waits for a yes/)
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
    expect(await refusalOf(price(customer(), id, `${YES}, ${NO_HOLD}`, prices.buyerId))).toMatch(/only while a new one waits for a yes/)
    expect(await price(customer(), id, `${YES}, ${NO_HOLD}, ${NONE_BEFORE}`, prices.buyerId)).toBe(1)
    expect(await priceNow(id)).toEqual({ state: 'AGREED', price: 503, standing: null, held: null })
  })
})
