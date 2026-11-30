import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seed as seedAgreedPrices, type AgreedPricesSeed } from '../seed/agreed-prices'
import { seed as seedBrandBook, type BrandBookSeed } from '../seed/brand-book'
import { seed as seedCore, type CoreSeed } from '../seed/_core'
import { seed as seedPortalSales, type PortalSalesSeed } from '../seed/portal-sales'
import { seed as seedTwoBrands, type TwoBrandsSeed } from '../seed/two-brands'
import { openFactoryDatabase, type FactoryClient, type FactoryDatabase, type FactoryScope } from './client'
import { RUNTIME_LOGIN } from './roles'
import { seedUuid } from './seeding'
import { migratedDatabase, type MigratedDatabase } from './testing/database'

/**
 * owr-b-1 DB-B (lane owr- "the order workflow, the rest", BASE schema wave 1; build/briefs/owr-b-1-dbb.md; the Owner's yes on D10):
 * the walls and the rules of …_owr_book_prices_guards on a database built from the migrations and seeded, through the real login and
 * the scoped client. Tenant A: P1 (company SCA) with its own customer book, "Deliver directly" and agreed prices (seed/brand-book.ts,
 * seed/agreed-prices.ts), and Seed Brand Two of the same factory (seed/two-brands.ts: its portal buyer, its order SEED-SO-B001, its
 * private-label jacket SEED-JKT-B2).
 *   - the book        the office (factory_runtime), the floor and brand B read and write NONE of P1's book (D10: the brand is the
 *                     controller, the factory reads nothing); writing it leaves no AuditLog row and no outbox event.
 *   - the guards      every check, partial unique and trigger refuses its bad row: names, amounts, currencies, days, own orders
 *                     only, one delivery address, delete only without orders and payments, the erase once, the history kept, the
 *                     art. 28 acceptance append-only, Deliver directly before shipping and switched off once.
 *   - agreed prices   the office types steps and prices, the customer only says Yes, asks (and withdraws its ask) and adds a step
 *                     after the last (owr-s4-9: insert only, no person, never another customer's, never a price); a leather
 *                     the product offers, never another customer's private label; brand B reads none of P1's prices.
 *   - order lines     SalesOrderLine.priceSource / agreedUnitPrice in pairs; a draft line picks a leather its style offers.
 * The refusals are check_violation (SQLSTATE 23514; a key a unique_violation, a grant "permission denied", a wall "row-level
 * security"). Every name is made up.
 */

const NS = 'owr-b-1-book-prices'
const DENIED = /permission denied/
const RLS = /row-level security/
const UNIQUE = /Unique constraint|duplicate key|unique/i
const CHECK = /check constraint|violates check/i

let db: MigratedDatabase
let factory: FactoryDatabase
let a: CoreSeed
let portal: PortalSalesSeed
let book: BrandBookSeed
let prices: AgreedPricesSeed
let two: TwoBrandsSeed

const key = (name: string): string => seedUuid(NS, name)
const siteA = key('site:A1')
const office = (): FactoryScope => ({ audience: 'office', tenantId: a.tenantId, actorId: a.actorId })
const floor = (): FactoryScope => ({ audience: 'floor', tenantId: a.tenantId, actorId: randomUUID(), siteId: siteA })
const brandA = (): FactoryScope => ({ audience: 'partner', tenantId: a.tenantId, actorId: book.buyerId, partyId: book.partyId })
const brandB = (): FactoryScope => ({ audience: 'partner', tenantId: a.tenantId, actorId: two.second.userId, partyId: two.second.partyId })
const as = <T>(scope: FactoryScope, work: (client: FactoryClient) => Promise<T>): Promise<T> => factory.withScope(scope, work)
const run = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$executeRawUnsafe(text, ...values))
const rows = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$queryRawUnsafe<Record<string, unknown>[]>(text, ...values))
const admin = async (text: string, values: unknown[] = []) => (await db.admin.query(text, values)).rows as Record<string, unknown>[]
const insert = (scope: FactoryScope, table: string, row: Record<string, unknown>) => {
  const columns = Object.keys(row).map((column) => `"${column}"`).join(', ')
  return run(scope, `INSERT INTO "${table}" (${columns}) SELECT ${columns} FROM jsonb_populate_record(NULL::"${table}", $1::jsonb)`, JSON.stringify(row))
}
const refusalOf = (work: Promise<unknown>): Promise<string | null> => work.then(() => null, (error: Error) => error.message)

/** A new customer of P1 (every NOT NULL column named). */
const customerRow = (changes: Record<string, unknown> = {}): Record<string, unknown> => ({ id: randomUUID(), partyId: book.partyId, name: 'Seed Test Customer', createdById: book.buyerId, ...changes })
/** A new order link of P1 (every NOT NULL column named). */
const orderRow = (customerId: string, recordType: string, recordId: string, changes: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: randomUUID(),
  partyId: book.partyId,
  customerId,
  recordType,
  recordId,
  currency: 'EUR',
  createdById: book.buyerId,
  ...changes,
})
/** A new payment of P1's customer (every NOT NULL column named). */
const paymentRow = (customerId: string, changes: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: randomUUID(),
  partyId: book.partyId,
  customerId,
  amount: 10_000,
  currency: 'EUR',
  paidOn: '2026-11-14',
  method: 'CASH',
  byId: book.buyerId,
  ...changes,
})
/** A new agreed price of P1 (every NOT NULL column named), offered by the Seed Owner now. */
const priceRow = (changes: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: randomUUID(),
  companyId: prices.companyId,
  partyId: prices.partyId,
  year: prices.year,
  styleId: prices.styles.jkt02,
  materialValueId: prices.leather.cow,
  stepId: prices.steps.from101,
  unitPrice: '330.000000',
  currency: 'EUR',
  state: 'OFFER',
  offeredAt: new Date().toISOString(),
  offeredById: prices.ownerId,
  ...changes,
})

const BOOK_TABLES = ['BrandCustomer', 'BrandCustomerContact', 'BrandCustomerAddress', 'BrandCustomerLink', 'BrandCustomerOrder', 'BrandCustomerPayment', 'BrandCustomerChange'] as const

beforeAll(async () => {
  db = await migratedDatabase('owrbookprices')
  factory = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  a = await seedCore({ db: factory, namespace: NS })
  portal = await seedPortalSales({ db: factory, namespace: NS })
  book = await seedBrandBook({ db: factory, namespace: NS })
  prices = await seedAgreedPrices({ db: factory, namespace: NS })
  two = await seedTwoBrands({ db: factory, namespace: NS })
  // Brand B's own book row and quantity step, so each wall is tested in both directions (written as each side's app does).
  await insert(brandB(), 'BrandCustomer', { id: key('brand-b:customer'), partyId: two.second.partyId, name: 'Seed Brand Two Customer', createdById: two.second.userId })
  await insert(office(), 'AgreedPriceStep', { id: key('brand-b:step:1'), partyId: two.second.partyId, year: prices.year, fromQty: 1 })
}, 1_500_000)

afterAll(async () => {
  await factory?.close()
  await db?.close()
}, 60_000)

describe('the brand\'s own customer book: the factory reads nothing (D10)', () => {
  it.each([...BOOK_TABLES])('%s: the office (factory_runtime) is refused every privilege, select too', async (table) => {
    expect(await refusalOf(rows(office(), `SELECT 1 FROM "${table}" LIMIT 1`))).toMatch(DENIED)
    expect(await refusalOf(run(office(), `INSERT INTO "${table}" (id) VALUES ($1::uuid)`, randomUUID()))).toMatch(DENIED)
    expect(await refusalOf(run(office(), `UPDATE "${table}" SET id = id WHERE false`))).toMatch(DENIED)
    expect(await refusalOf(run(office(), `DELETE FROM "${table}" WHERE false`))).toMatch(DENIED)
  })

  it.each([...BOOK_TABLES, 'BrandBookAgreement', 'OrderDeliverTo', 'AgreedPrice', 'AgreedPriceStep', 'AgreedPriceAsk'])('%s: the floor reads none of it', async (table) => {
    expect(await refusalOf(rows(floor(), `SELECT 1 FROM "${table}" LIMIT 1`))).toMatch(DENIED)
  })

  it('brand B never reads brand A\'s book, nor brand A brand B\'s; each reads its own', async () => {
    const seenByB = await rows(brandB(), `SELECT id::text AS id, "partyId"::text AS party FROM "BrandCustomer"`)
    expect(seenByB.map((row) => row.party)).toEqual([two.second.partyId])
    expect(await rows(brandB(), `SELECT id FROM "BrandCustomer" WHERE id = $1::uuid`, book.customers.rossi)).toEqual([])
    for (const table of BOOK_TABLES) expect(await rows(brandB(), `SELECT id FROM "${table}" WHERE "partyId" = $1::uuid`, book.partyId)).toEqual([])
    const seenByA = await rows(brandA(), `SELECT DISTINCT "partyId"::text AS party FROM "BrandCustomer"`)
    expect(seenByA.map((row) => row.party)).toEqual([book.partyId])
    expect(await rows(brandA(), `SELECT id FROM "BrandCustomer" WHERE id = $1::uuid`, key('brand-b:customer'))).toEqual([])
    // Brand A cannot write into brand B's book, nor move its own row there.
    expect(await refusalOf(insert(brandA(), 'BrandCustomer', customerRow({ partyId: two.second.partyId, createdById: two.second.userId })))).toMatch(RLS)
    expect(await refusalOf(run(brandA(), `UPDATE "BrandCustomer" SET "partyId" = $1::uuid WHERE id = $2::uuid`, two.second.partyId, book.customers.marco))).toMatch(RLS)
  })

  it('a book write leaves no AuditLog row and no outbox event the office could read', async () => {
    const count = async () => (await admin(`SELECT (SELECT count(*) FROM "AuditLog")::int AS audit, (SELECT count(*) FROM "OutboxEvent")::int AS outbox`))[0]
    const before = await count()
    const customerId = randomUUID()
    expect(await insert(brandA(), 'BrandCustomer', customerRow({ id: customerId, name: 'Seed Quiet Customer' }))).toBe(1)
    expect(await insert(brandA(), 'BrandCustomerChange', { id: randomUUID(), partyId: book.partyId, customerId, what: 'New customer', after: 'Seed Quiet Customer', byId: book.buyerId })).toBe(1)
    expect(await count()).toEqual(before)
  })

  it('the art. 28 acceptance and Deliver directly are the factory\'s to read (the office), never to write', async () => {
    expect((await rows(office(), `SELECT id::text AS id FROM "BrandBookAgreement" WHERE id = $1::uuid`, book.agreementId)).length).toBe(1)
    expect((await rows(office(), `SELECT name, city FROM "OrderDeliverTo" WHERE id = $1::uuid`, book.deliverTo.id))[0]).toEqual({ name: 'Rossi Moto Club', city: 'Roma' })
    expect(await refusalOf(insert(office(), 'BrandBookAgreement', { id: randomUUID(), partyId: book.partyId, textVersion: 'office-try', acceptedById: book.buyerId }))).toMatch(DENIED)
    expect(await refusalOf(run(office(), `UPDATE "OrderDeliverTo" SET name = name WHERE id = $1::uuid`, book.deliverTo.id))).toMatch(DENIED)
    // Brand B reads neither of P1's.
    expect(await rows(brandB(), `SELECT id FROM "BrandBookAgreement" WHERE "partyId" = $1::uuid`, book.partyId)).toEqual([])
    expect(await rows(brandB(), `SELECT id FROM "OrderDeliverTo" WHERE "partyId" = $1::uuid`, book.partyId)).toEqual([])
  })
})

describe('BrandCustomer and its parts (…_owr_book_prices_guards)', () => {
  it('takes a name of 1 to 120 and a note of up to 2000; born at version 1 by a portal person of the brand', async () => {
    expect(await refusalOf(insert(brandA(), 'BrandCustomer', customerRow({ name: '   ' })))).toMatch(CHECK)
    expect(await refusalOf(insert(brandA(), 'BrandCustomer', customerRow({ name: 'x'.repeat(121) })))).toMatch(CHECK)
    expect(await refusalOf(insert(brandA(), 'BrandCustomer', customerRow({ note: 'y'.repeat(2001) })))).toMatch(CHECK)
    expect(await refusalOf(insert(brandA(), 'BrandCustomer', customerRow({ version: 2 })))).toMatch(/a new customer is at version 1/)
    expect(await refusalOf(insert(brandA(), 'BrandCustomer', customerRow({ createdById: a.actorId })))).toMatch(/added by a portal person of its brand/)
    expect(await refusalOf(insert(brandA(), 'BrandCustomer', customerRow({ createdById: two.second.userId })))).toMatch(/added by a portal person of its brand/)
    expect(await insert(brandA(), 'BrandCustomer', customerRow({ kind: 'SHOP', note: 'A good shop.' }))).toBe(1)
  })

  it('keeps its brand, creation and adder; the version goes up by one; an update that changes nothing passes', async () => {
    const id = book.customers.marco
    expect(await run(brandA(), `UPDATE "BrandCustomer" SET name = name WHERE id = $1::uuid`, id)).toBe(1)
    expect(await run(brandA(), `UPDATE "BrandCustomer" SET kind = 'COMPANY', version = version + 1 WHERE id = $1::uuid`, id)).toBe(1)
    expect(await refusalOf(run(brandA(), `UPDATE "BrandCustomer" SET version = version + 3 WHERE id = $1::uuid`, id))).toMatch(/keeps its brand, creation/)
    expect(await refusalOf(db.admin.query(`UPDATE "BrandCustomer" SET "createdAt" = "createdAt" - interval '1 day' WHERE id = $1::uuid`, [id]))).toMatch(/keeps its brand, creation/)
  })

  it('ONE delivery address per customer; a part keeps its customer', async () => {
    const address = (isDelivery: boolean) => ({ id: randomUUID(), partyId: book.partyId, customerId: book.customers.rossi, label: 'Workshop', isDelivery })
    expect(await insert(brandA(), 'BrandCustomerAddress', address(false))).toBe(1)
    expect(await refusalOf(insert(brandA(), 'BrandCustomerAddress', address(true)))).toMatch(UNIQUE)
    expect(await refusalOf(insert(brandA(), 'BrandCustomerContact', { id: randomUUID(), partyId: book.partyId, customerId: book.customers.rossi, phone: '9'.repeat(41) }))).toMatch(CHECK)
    expect(await refusalOf(run(brandA(), `UPDATE "BrandCustomerContact" SET "customerId" = $1::uuid WHERE id = $2::uuid`, book.customers.marco, book.contacts.rossi))).toMatch(/keeps its customer and creation/)
    // A part of another brand's customer is refused by the composite reference (and the wall).
    expect(await refusalOf(insert(brandA(), 'BrandCustomerLink', { id: randomUUID(), partyId: book.partyId, customerId: key('brand-b:customer'), label: 'Site' }))).toMatch(/foreign key|_fkey|row-level security/)
  })

  it('is deleted only without orders and payments (else archived); its parts go with it', async () => {
    expect(await refusalOf(run(brandA(), `DELETE FROM "BrandCustomer" WHERE id = $1::uuid`, book.customers.rossi))).toMatch(/has orders or payments; it goes to the archive/)
    expect(await run(brandA(), `UPDATE "BrandCustomer" SET "archivedAt" = now(), version = version + 1 WHERE id = $1::uuid`, book.customers.rossi)).toBe(1)
    expect(await run(brandA(), `DELETE FROM "BrandCustomer" WHERE id = $1::uuid`, book.customers.officina)).toBe(1)
    expect(await admin(`SELECT id FROM "BrandCustomerContact" WHERE id = $1::uuid`, [book.contacts.officina])).toEqual([])
    expect(await admin(`SELECT id FROM "BrandCustomerAddress" WHERE id = $1::uuid`, [book.addresses.officinaDelivery])).toEqual([])
    // Its history stays (no foreign key).
    expect((await admin(`SELECT id FROM "BrandCustomerChange" WHERE "customerId" = $1::uuid`, [book.customers.officina])).length).toBeGreaterThan(0)
  })

  it('is erased once: parts removed, notes blanked, name "—", archived; then frozen; its history blanked after', async () => {
    const customerId = randomUUID()
    const contactId = randomUUID()
    const changeId = randomUUID()
    expect(await insert(brandA(), 'BrandCustomer', customerRow({ id: customerId, name: 'Seed Erase Me', note: 'Call after six.' }))).toBe(1)
    expect(await insert(brandA(), 'BrandCustomerContact', { id: contactId, partyId: book.partyId, customerId, name: 'Seed Erase Me', phone: '+39 000 000 0099' })).toBe(1)
    expect(await insert(brandA(), 'BrandCustomerChange', { id: changeId, partyId: book.partyId, customerId, what: 'Phone', before: '—', after: '+39 000 000 0099', byId: book.buyerId })).toBe(1)
    const erase = `UPDATE "BrandCustomer" SET name = '—', note = NULL, "archivedAt" = now(), "erasedAt" = now(), version = version + 1 WHERE id = $1::uuid`
    // Its history is blanked only once it is erased.
    expect(await refusalOf(run(brandA(), `UPDATE "BrandCustomerChange" SET before = NULL, after = NULL WHERE id = $1::uuid`, changeId))).toMatch(/kept as written/)
    expect(await refusalOf(run(brandA(), erase, customerId))).toMatch(/erased only once its contacts, addresses and links are removed/)
    expect(await run(brandA(), `DELETE FROM "BrandCustomerContact" WHERE id = $1::uuid`, contactId)).toBe(1)
    expect(await refusalOf(run(brandA(), `UPDATE "BrandCustomer" SET "erasedAt" = now(), version = version + 1 WHERE id = $1::uuid`, customerId))).toMatch(/keeps the name "—", no note/)
    expect(await run(brandA(), erase, customerId)).toBe(1)
    expect(await refusalOf(run(brandA(), `UPDATE "BrandCustomer" SET "archivedAt" = NULL, version = version + 1 WHERE id = $1::uuid`, customerId))).toMatch(/is erased; it never changes again/)
    expect(await refusalOf(insert(brandA(), 'BrandCustomerContact', { id: randomUUID(), partyId: book.partyId, customerId, name: 'Again' }))).toMatch(/is erased; nothing is added/)
    expect(await refusalOf(insert(brandA(), 'BrandCustomerChange', { id: randomUUID(), partyId: book.partyId, customerId, what: 'Name', before: '—', after: 'Again', byId: book.buyerId }))).toMatch(/holds no value before or after/)
    expect(await run(brandA(), `UPDATE "BrandCustomerChange" SET before = NULL, after = NULL WHERE id = $1::uuid`, changeId)).toBe(1)
  })
})

describe('BrandCustomerOrder: own orders only (…_owr_book_prices_guards)', () => {
  it('links an order of the SAME brand only, once; a type, an amount and a currency that fit', async () => {
    expect(await refusalOf(insert(brandA(), 'BrandCustomerOrder', orderRow(book.customers.marco, 'SalesOrder', two.second.salesOrderId)))).toMatch(/names an order of its own brand only/)
    expect(await refusalOf(insert(brandA(), 'BrandCustomerOrder', orderRow(book.customers.marco, 'SalesOrder', book.orders.so1)))).toMatch(UNIQUE)
    expect(await refusalOf(insert(brandA(), 'BrandCustomerOrder', orderRow(book.customers.marco, 'Quote', portal.requests.draft)))).toMatch(CHECK)
    expect(await refusalOf(insert(brandA(), 'BrandCustomerOrder', orderRow(book.customers.marco, 'PortalOrderRequest', portal.requests.draft, { saleAmount: -1 })))).toMatch(CHECK)
    expect(await refusalOf(insert(brandA(), 'BrandCustomerOrder', orderRow(book.customers.marco, 'PortalOrderRequest', portal.requests.draft, { saleAmount: 999_999_901 })))).toMatch(CHECK)
    expect(await refusalOf(insert(brandA(), 'BrandCustomerOrder', orderRow(book.customers.marco, 'PortalOrderRequest', portal.requests.draft, { currency: 'eur' })))).toMatch(CHECK)
    expect(await refusalOf(insert(brandA(), 'BrandCustomerOrder', orderRow(book.customers.marco, 'PortalOrderRequest', portal.requests.draft, { createdById: a.actorId })))).toMatch(/made by a portal person of its brand/)
    expect(await insert(brandA(), 'BrandCustomerOrder', orderRow(book.customers.marco, 'PortalOrderRequest', portal.requests.draft, { saleAmount: 999_999_900 }))).toBe(1)
  })

  it('moves to another customer only while no payment names it; never changes its order', async () => {
    expect(await refusalOf(run(brandA(), `UPDATE "BrandCustomerOrder" SET "customerId" = $1::uuid, version = version + 1 WHERE id = $2::uuid`, book.customers.marco, book.orderLinks.rossiSo1))).toMatch(/moves to another customer only while no payment names it/)
    // (an order no customer has: another one's would meet the unique key first)
    expect(await refusalOf(run(brandA(), `UPDATE "BrandCustomerOrder" SET "recordType" = 'PortalOrderRequest', "recordId" = $1::uuid, version = version + 1 WHERE id = $2::uuid`, portal.requests.refused, book.orderLinks.rossiSo1))).toMatch(/keeps its order, creation/)
    const linkId = randomUUID()
    expect(await insert(brandA(), 'BrandCustomerOrder', orderRow(book.customers.rossi, 'PortalOrderRequest', portal.requests.sent, { id: linkId }))).toBe(1)
    expect(await run(brandA(), `UPDATE "BrandCustomerOrder" SET "customerId" = $1::uuid, version = version + 1 WHERE id = $2::uuid`, book.customers.marco, linkId)).toBe(1)
    // Never deleted: no grant.
    expect(await refusalOf(run(brandA(), `DELETE FROM "BrandCustomerOrder" WHERE id = $1::uuid`, linkId))).toMatch(DENIED)
  })
})

describe('BrandCustomerPayment (…_owr_book_prices_guards)', () => {
  it('takes 1 to 999 999 900 minor units, paid on a day from 2000 to today (Rome), for an order of its own customer', async () => {
    const [{ tomorrow }] = (await admin(`SELECT ((now() AT TIME ZONE 'Europe/Rome')::date + 1)::text AS tomorrow`)) as [{ tomorrow: string }]
    expect(await refusalOf(insert(brandA(), 'BrandCustomerPayment', paymentRow(book.customers.marco, { amount: 0 })))).toMatch(CHECK)
    expect(await refusalOf(insert(brandA(), 'BrandCustomerPayment', paymentRow(book.customers.marco, { amount: 999_999_901 })))).toMatch(CHECK)
    expect(await refusalOf(insert(brandA(), 'BrandCustomerPayment', paymentRow(book.customers.marco, { paidOn: '1999-12-31' })))).toMatch(CHECK)
    expect(await refusalOf(insert(brandA(), 'BrandCustomerPayment', paymentRow(book.customers.marco, { paidOn: tomorrow })))).toMatch(/came in today or before/)
    expect(await refusalOf(insert(brandA(), 'BrandCustomerPayment', paymentRow(book.customers.marco, { customerOrderId: book.orderLinks.rossiSo1 })))).toMatch(/pays an order of its own customer only/)
    expect(await refusalOf(insert(brandA(), 'BrandCustomerPayment', paymentRow(book.customers.marco, { byId: a.actorId })))).toMatch(/recorded by a portal person of its brand/)
    expect(await insert(brandA(), 'BrandCustomerPayment', paymentRow(book.customers.marco, { customerOrderId: book.orderLinks.marcoSo2, method: 'PAYPAL' }))).toBe(1)
  })

  it('is changed with the pencil, taken out once, then frozen; never deleted', async () => {
    const id = randomUUID()
    expect(await insert(brandA(), 'BrandCustomerPayment', paymentRow(book.customers.rossi, { id, note: 'Second half.' }))).toBe(1)
    expect(await run(brandA(), `UPDATE "BrandCustomerPayment" SET amount = 20000, version = version + 1 WHERE id = $1::uuid`, id)).toBe(1)
    expect(await refusalOf(run(brandA(), `UPDATE "BrandCustomerPayment" SET "byId" = $1::uuid, version = version + 1 WHERE id = $2::uuid`, a.actorId, id))).toMatch(/keeps its customer, creation and the person who recorded it/)
    expect(await run(brandA(), `UPDATE "BrandCustomerPayment" SET "takenOutAt" = now(), version = version + 1 WHERE id = $1::uuid`, id)).toBe(1)
    expect(await refusalOf(run(brandA(), `UPDATE "BrandCustomerPayment" SET "takenOutAt" = NULL, version = version + 1 WHERE id = $1::uuid`, id))).toMatch(/was taken out; it never changes again/)
    expect(await refusalOf(run(brandA(), `DELETE FROM "BrandCustomerPayment" WHERE id = $1::uuid`, id))).toMatch(DENIED)
  })
})

describe('BrandCustomerChange and BrandBookAgreement: kept as written (…_owr_book_prices_guards)', () => {
  it('the history is written by the brand about its own customers, and never changed or deleted', async () => {
    const line = (changes: Record<string, unknown>) => ({ id: randomUUID(), partyId: book.partyId, what: 'Name', byId: book.buyerId, ...changes })
    expect(await refusalOf(insert(brandA(), 'BrandCustomerChange', line({ what: ' ' })))).toMatch(CHECK)
    expect(await refusalOf(insert(brandA(), 'BrandCustomerChange', line({ byId: a.actorId })))).toMatch(/written by a portal person of its brand/)
    expect(await refusalOf(insert(brandA(), 'BrandCustomerChange', line({ customerId: key('brand-b:customer') })))).toMatch(/about a customer of its own brand/)
    expect(await refusalOf(run(brandA(), `UPDATE "BrandCustomerChange" SET what = 'Something else' WHERE id = $1::uuid`, book.changeIds[0]))).toMatch(/kept as written/)
    expect(await refusalOf(run(brandA(), `UPDATE "BrandCustomerChange" SET before = NULL, after = NULL WHERE id = $1::uuid`, book.changeIds[1]))).toMatch(/kept as written/)
    expect(await refusalOf(run(brandA(), `DELETE FROM "BrandCustomerChange" WHERE id = $1::uuid`, book.changeIds[0]))).toMatch(DENIED)
    expect(await refusalOf(db.admin.query(`DELETE FROM "BrandCustomerChange" WHERE id = $1::uuid`, [book.changeIds[0]]))).toMatch(/is kept, never deleted/)
    expect(await refusalOf(db.admin.query('TRUNCATE "BrandCustomerChange"'))).toMatch(/TRUNCATE on "BrandCustomerChange" is refused/)
  })

  it('the art. 28 acceptance is append-only, by a portal person of the brand, with a text version of 1 to 40 and no space', async () => {
    const agreement = (changes: Record<string, unknown>) => ({ id: randomUUID(), partyId: book.partyId, textVersion: `v-${randomUUID().slice(0, 8)}`, acceptedById: book.buyerId, ...changes })
    expect(await refusalOf(insert(brandA(), 'BrandBookAgreement', agreement({ textVersion: 'two words' })))).toMatch(CHECK)
    expect(await refusalOf(insert(brandA(), 'BrandBookAgreement', agreement({ acceptedById: a.actorId })))).toMatch(/accepted by a portal person of its brand/)
    expect(await refusalOf(insert(brandA(), 'BrandBookAgreement', agreement({ textVersion: 'demo-2026-11' })))).toMatch(UNIQUE)
    expect(await insert(brandA(), 'BrandBookAgreement', agreement({}))).toBe(1)
    expect(await refusalOf(run(brandA(), `UPDATE "BrandBookAgreement" SET "acceptedAt" = now() WHERE id = $1::uuid`, book.agreementId))).toMatch(DENIED)
    expect(await refusalOf(db.admin.query(`UPDATE "BrandBookAgreement" SET "acceptedAt" = now() WHERE id = $1::uuid`, [book.agreementId]))).toMatch(/is append-only; UPDATE is refused/)
    expect(await refusalOf(db.admin.query(`DELETE FROM "BrandBookAgreement" WHERE id = $1::uuid`, [book.agreementId]))).toMatch(/is append-only; DELETE is refused/)
    expect(await refusalOf(db.admin.query('TRUNCATE "BrandBookAgreement"'))).toMatch(/TRUNCATE on "BrandBookAgreement" is refused/)
  })
})

describe('OrderDeliverTo: "Deliver directly" (…_owr_book_prices_guards)', () => {
  const copy = (recordType: string, recordId: string, changes: Record<string, unknown> = {}) => ({
    id: randomUUID(),
    partyId: book.partyId,
    recordType,
    recordId,
    brandCustomerId: book.customers.marco,
    name: 'Seed Rider Marco',
    lines: 'Corso Seed 7',
    city: 'Milano',
    createdById: book.buyerId,
    ...changes,
  })

  it('goes on an order of the SAME brand before shipping, once open per order, copied from a customer of the brand', async () => {
    expect(await refusalOf(insert(brandA(), 'OrderDeliverTo', copy(book.deliverTo.recordType, book.deliverTo.recordId)))).toMatch(UNIQUE)
    expect(await refusalOf(insert(brandA(), 'OrderDeliverTo', copy('SalesOrder', two.second.salesOrderId)))).toMatch(/for an order of its own brand that is not shipping yet/)
    // SEED-SO-0002 follows its facts to PARTLY_SHIPPED (seed/portal-sales.ts, once shipping is seeded): too late then.
    const [so2] = await admin(`SELECT status::text AS status FROM "SalesOrder" WHERE id = $1::uuid`, [book.orders.so2])
    if (!['PENDING_APPROVAL', 'CONFIRMED', 'IN_PRODUCTION', 'READY'].includes(String(so2!.status))) {
      expect(await refusalOf(insert(brandA(), 'OrderDeliverTo', copy('SalesOrder', book.orders.so2)))).toMatch(/not shipping yet/)
    }
    // The REFUSED request is no draft and not sent.
    expect(await refusalOf(insert(brandA(), 'OrderDeliverTo', copy('PortalOrderRequest', portal.requests.refused)))).toMatch(/a draft or sent/)
    expect(await refusalOf(insert(brandA(), 'OrderDeliverTo', copy('PortalOrderRequest', portal.requests.draft, { brandCustomerId: key('brand-b:customer') })))).toMatch(/copied from a customer of its own brand/)
    expect(await refusalOf(insert(brandA(), 'OrderDeliverTo', copy('PortalOrderRequest', portal.requests.draft, { city: ' ' })))).toMatch(CHECK)
    expect(await refusalOf(insert(brandA(), 'OrderDeliverTo', copy('PortalOrderRequest', portal.requests.draft, { createdById: a.actorId })))).toMatch(/set by a portal person of its brand/)
    expect(await insert(brandA(), 'OrderDeliverTo', copy('PortalOrderRequest', portal.requests.draft))).toBe(1)
  })

  it('keeps its copy; switched off once, then frozen; a new press is a new row', async () => {
    // A draft or sent request of P1 with no open delivery (P1 has several drafts: seed/portal-sales.ts).
    const [free] = await admin(
      `SELECT r.id::text AS id FROM "PortalOrderRequest" r WHERE r."tenantId" = $1::uuid AND r."partyId" = $2::uuid AND r.status::text IN ('DRAFT', 'SENT')
          AND NOT EXISTS (SELECT 1 FROM "OrderDeliverTo" d WHERE d."tenantId" = r."tenantId" AND d."recordId" = r.id AND d."endedAt" IS NULL)
        ORDER BY r.id LIMIT 1`,
      [a.tenantId, book.partyId],
    )
    const requestId = String(free!.id)
    const id = randomUUID()
    expect(await insert(brandA(), 'OrderDeliverTo', copy('PortalOrderRequest', requestId, { id }))).toBe(1)
    expect(await refusalOf(run(brandA(), `UPDATE "OrderDeliverTo" SET name = 'Someone else', version = version + 1 WHERE id = $1::uuid`, id))).toMatch(/keeps its copy; it is only switched off, once/)
    expect(await run(brandA(), `UPDATE "OrderDeliverTo" SET "endedAt" = now(), version = version + 1 WHERE id = $1::uuid`, id)).toBe(1)
    expect(await refusalOf(run(brandA(), `UPDATE "OrderDeliverTo" SET "endedAt" = NULL, version = version + 1 WHERE id = $1::uuid`, id))).toMatch(/only switched off, once/)
    expect(await insert(brandA(), 'OrderDeliverTo', copy('PortalOrderRequest', requestId))).toBe(1)
    expect(await refusalOf(run(brandA(), `DELETE FROM "OrderDeliverTo" WHERE id = $1::uuid`, id))).toMatch(DENIED)
  })
})

describe('agreed prices: steps, prices, asks (…_owr_book_prices_guards)', () => {
  it('a step is the office\'s: from 1 piece or more, in a year of 2000 to 2999, once per customer and year', async () => {
    const step = (changes: Record<string, unknown>) => ({ id: randomUUID(), partyId: prices.partyId, year: prices.year, fromQty: 251, ...changes })
    expect(await refusalOf(insert(office(), 'AgreedPriceStep', step({ fromQty: 0 })))).toMatch(CHECK)
    expect(await refusalOf(insert(office(), 'AgreedPriceStep', step({ year: 1999 })))).toMatch(CHECK)
    expect(await refusalOf(insert(office(), 'AgreedPriceStep', step({ fromQty: 51 })))).toMatch(UNIQUE)
    // owr-s4-9: the customer adds a step too (its own test below); a step the office typed is the office's to change and remove.
    expect(await insert(office(), 'AgreedPriceStep', step({}))).toBe(1)
    expect(await refusalOf(run(office(), `UPDATE "AgreedPriceStep" SET year = year + 1, version = version + 1 WHERE id = $1::uuid`, prices.steps.from1))).toMatch(/keeps its customer, year and creation|foreign key|_fkey/)
    // A step a price names is not removed (Restrict).
    expect(await refusalOf(run(office(), `DELETE FROM "AgreedPriceStep" WHERE id = $1::uuid`, prices.steps.from1))).toMatch(/foreign key|_fkey/)
  })

  it('owr-s4-9 walk 17: the customer adds a step after the last one — insert only, its person never named, never another customer\'s; no price', async () => {
    // P1's steps of the year: 1 · 51 · 101 (seed) and 251 (the office, the test above).
    const step = (changes: Record<string, unknown>) => ({ id: randomUUID(), partyId: prices.partyId, year: prices.year, fromQty: 351, seq: 4, ...changes })
    // The guard (…_owr_s4_partner_step_guards, BEFORE INSERT) speaks for a portal session before the range check and the unique key.
    expect(await refusalOf(insert(brandA(), 'AgreedPriceStep', step({ fromQty: 0 })))).toMatch(/a quantity step starts at 1 piece or more/)
    expect(await refusalOf(insert(brandA(), 'AgreedPriceStep', step({ seq: -1 })))).toMatch(/a quantity step starts at 1 piece or more/)
    expect(await refusalOf(insert(brandA(), 'AgreedPriceStep', step({ fromQty: 75 })))).toMatch(/adds a quantity step after the last one/)
    expect(await refusalOf(insert(brandA(), 'AgreedPriceStep', step({ fromQty: 251 })))).toMatch(/adds a quantity step after the last one/)
    // Its person is not the portal's to write (createdById stays hidden: no column grant); the audit row of the command names who.
    expect(await refusalOf(insert(brandA(), 'AgreedPriceStep', step({ createdById: prices.buyerId })))).toMatch(DENIED)
    // The brand wall: brand B never inserts a step of P1, nor P1 one of brand B (row-level security, after the guard).
    expect(await refusalOf(insert(brandB(), 'AgreedPriceStep', step({})))).toMatch(RLS)
    expect(await refusalOf(insert(brandA(), 'AgreedPriceStep', step({ partyId: two.second.partyId, fromQty: 51 })))).toMatch(RLS)
    const added = randomUUID()
    expect(await insert(brandA(), 'AgreedPriceStep', step({ id: added }))).toBe(1)
    expect((await admin(`SELECT "fromQty", version, "createdById" FROM "AgreedPriceStep" WHERE id = $1::uuid`, [added]))[0]).toEqual({ fromQty: 351, version: 1, createdById: null })
    // The same quantity twice: refused (the guard; the unique key behind it).
    expect(await refusalOf(insert(brandA(), 'AgreedPriceStep', step({})))).toMatch(/adds a quantity step after the last one/)
    // Insert only: the customer never changes or removes a step; it never reads who typed one.
    expect(await refusalOf(run(brandA(), `UPDATE "AgreedPriceStep" SET "fromQty" = 401, version = version + 1 WHERE id = $1::uuid`, added))).toMatch(DENIED)
    expect(await refusalOf(run(brandA(), `DELETE FROM "AgreedPriceStep" WHERE id = $1::uuid`, added))).toMatch(DENIED)
    expect(await refusalOf(rows(brandA(), `SELECT "createdById" FROM "AgreedPriceStep" LIMIT 1`))).toMatch(DENIED)
    expect(await rows(brandB(), `SELECT id FROM "AgreedPriceStep" WHERE id = $1::uuid`, added)).toEqual([])
    // A step carries no price: the customer inserts no AgreedPrice (no offer, no agreed price); its asks are AgreedPriceAsk rows (OPEN, no wish).
    expect(await refusalOf(insert(brandA(), 'AgreedPrice', priceRow({ stepId: added })))).toMatch(DENIED)
    expect(await refusalOf(insert(brandA(), 'AgreedPrice', priceRow({ stepId: added, state: 'AGREED', agreedAt: new Date().toISOString(), agreedById: prices.buyerId })))).toMatch(DENIED)
    expect(await insert(brandA(), 'AgreedPriceAsk', { id: randomUUID(), partyId: prices.partyId, year: prices.year, styleId: prices.styles.jkt01, materialValueId: prices.leather.cow, stepId: added, askedById: prices.buyerId })).toBe(1)
    // A year never started: its three first steps in ONE statement, in order (a BEFORE row trigger sees the rows written before it).
    const insertThree = (year: number, froms: readonly number[]) =>
      run(brandA(), `INSERT INTO "AgreedPriceStep" (id, "partyId", year, "fromQty", seq) SELECT gen_random_uuid(), $1::uuid, $2::int, f, o::int - 1 FROM unnest($3::int[]) WITH ORDINALITY AS t(f, o)`, prices.partyId, year, froms)
    expect(await insertThree(prices.year + 2, [1, 51, 101])).toBe(3)
    expect(await refusalOf(insertThree(prices.year + 3, [101, 51]))).toMatch(/adds a quantity step after the last one/)
    // The office is not bound by the customer's rule: it may still put a step between two.
    expect(await insert(office(), 'AgreedPriceStep', step({ fromQty: 301, seq: 5 }))).toBe(1)
  })

  it('a price is above 0, offered by an office person, for a product the customer may see in a leather it offers', async () => {
    expect(await refusalOf(insert(office(), 'AgreedPrice', priceRow({ unitPrice: '0' })))).toMatch(CHECK)
    expect(await refusalOf(insert(office(), 'AgreedPrice', priceRow({ state: 'AGREED' })))).toMatch(CHECK)
    expect(await refusalOf(insert(office(), 'AgreedPrice', priceRow({ offeredById: prices.buyerId })))).toMatch(/offered by an office person/)
    // Brand B's private-label jacket (offering the leather too) is never P1's to price.
    await as(office(), (client) =>
      client.styleOptionGroup.createMany({ data: [{ id: key('brand-b:style-option:leather'), styleId: two.styleId, groupId: prices.leather.groupId, seq: 90, status: 'ACTIVE' }], skipDuplicates: true }),
    )
    expect(await refusalOf(insert(office(), 'AgreedPrice', priceRow({ styleId: two.styleId })))).toMatch(/for a product of its company that the customer may see/)
    // A value of a group that takes no material is no leather.
    const [notLeather] = await admin(
      `SELECT v.id::text AS id FROM "OptionValue" v JOIN "OptionGroup" g ON g."tenantId" = v."tenantId" AND g.id = v."groupId" WHERE v."tenantId" = $1::uuid AND g.takes IS DISTINCT FROM 'MATERIAL' ORDER BY v.id LIMIT 1`,
      [a.tenantId],
    )
    if (notLeather) expect(await refusalOf(insert(office(), 'AgreedPrice', priceRow({ materialValueId: notLeather.id })))).toMatch(/in a leather the product offers/)
    expect(await insert(office(), 'AgreedPrice', priceRow())).toBe(1)
    expect(await refusalOf(insert(brandA(), 'AgreedPrice', priceRow({ stepId: prices.steps.from1, styleId: prices.styles.jkt01, materialValueId: prices.leather.kangaroo })))).toMatch(DENIED)
  })

  it('the customer only says Yes to an offer, with its own person and time; nothing else', async () => {
    const offer = prices.prices.jkt01From101
    expect(await refusalOf(run(brandA(), `UPDATE "AgreedPrice" SET "unitPrice" = 1, version = version + 1 WHERE id = $1::uuid`, offer))).toMatch(/only says yes to an offer/)
    expect(await refusalOf(run(brandA(), `UPDATE "AgreedPrice" SET state = 'AGREED', "agreedAt" = now(), "agreedById" = $1::uuid, version = version + 1 WHERE id = $2::uuid`, a.actorId, offer))).toMatch(/only says yes to an offer/)
    expect(await refusalOf(run(brandA(), `UPDATE "AgreedPrice" SET state = 'OFFER', "agreedAt" = NULL, "agreedById" = NULL, version = version + 1 WHERE id = $1::uuid`, prices.prices.jkt01From1))).toMatch(/only says yes to an offer/)
    expect(await run(brandA(), `UPDATE "AgreedPrice" SET state = 'AGREED', "agreedAt" = now(), "agreedById" = $1::uuid, version = version + 1 WHERE id = $2::uuid`, prices.buyerId, offer)).toBe(1)
    // Brand B reads none of P1's prices, steps or asks, and says yes to none.
    expect(await rows(brandB(), `SELECT id FROM "AgreedPrice" WHERE "partyId" = $1::uuid`, prices.partyId)).toEqual([])
    expect(await rows(brandB(), `SELECT id FROM "AgreedPriceStep" WHERE "partyId" = $1::uuid`, prices.partyId)).toEqual([])
    expect(await rows(brandB(), `SELECT id FROM "AgreedPriceAsk" WHERE "partyId" = $1::uuid`, prices.partyId)).toEqual([])
    expect(await run(brandB(), `UPDATE "AgreedPrice" SET state = 'AGREED' WHERE id = $1::uuid`, prices.prices.jkt02From1)).toBe(0)
    expect((await rows(brandA(), `SELECT DISTINCT "partyId"::text AS party FROM "AgreedPriceStep"`)).map((row) => row.party)).toEqual([prices.partyId])
    // The office person who typed it is never sent to the portal.
    expect(await refusalOf(rows(brandA(), `SELECT "offeredById" FROM "AgreedPrice" LIMIT 1`))).toMatch(DENIED)
  })

  it('a new office price is a new offer: a later offer time, agreed again only with a new time; the key never changes', async () => {
    const id = prices.prices.jkt02From1
    expect(await refusalOf(run(office(), `UPDATE "AgreedPrice" SET "unitPrice" = 350, version = version + 1 WHERE id = $1::uuid`, id))).toMatch(/is a new offer/)
    expect(await run(office(), `UPDATE "AgreedPrice" SET "unitPrice" = 350, "offeredAt" = now(), state = 'OFFER', "agreedAt" = NULL, "agreedById" = NULL, version = version + 1 WHERE id = $1::uuid`, id)).toBe(1)
    expect(await refusalOf(run(office(), `UPDATE "AgreedPrice" SET currency = 'USD', version = version + 1 WHERE id = $1::uuid`, id))).toMatch(/keeps its customer, year, product, leather, step and currency/)
    expect(await refusalOf(run(office(), `UPDATE "AgreedPrice" SET state = 'AGREED', "agreedAt" = now(), "agreedById" = $1::uuid, version = version + 1 WHERE id = $2::uuid`, two.second.userId, id))).toMatch(/agreed by a portal person of its customer or an office person/)
    expect(await run(office(), `UPDATE "AgreedPrice" SET state = 'AGREED', "agreedAt" = now(), "agreedById" = $1::uuid, version = version + 1 WHERE id = $2::uuid`, a.actorId, id)).toBe(1)
  })

  it('an ask is OPEN at first, by a portal person of the customer; DONE by the office or WITHDRAWN by the customer, once', async () => {
    const ask = (changes: Record<string, unknown>) => ({ id: randomUUID(), partyId: prices.partyId, year: prices.year, styleId: prices.styles.jkt01, askedById: prices.buyerId, ...changes })
    expect(await refusalOf(insert(brandA(), 'AgreedPriceAsk', ask({ state: 'WITHDRAWN' })))).toMatch(/a new price ask is OPEN at version 1/)
    expect(await refusalOf(insert(brandA(), 'AgreedPriceAsk', ask({ askedById: a.actorId })))).toMatch(/asked by a portal person of its customer/)
    expect(await refusalOf(insert(brandA(), 'AgreedPriceAsk', ask({ wish: '0' })))).toMatch(CHECK)
    expect(await refusalOf(insert(brandA(), 'AgreedPriceAsk', ask({ styleId: null, materialValueId: prices.leather.cow })))).toMatch(CHECK)
    expect(await refusalOf(insert(brandA(), 'AgreedPriceAsk', ask({ styleId: two.styleId, materialValueId: prices.leather.cow })))).toMatch(/names a leather its product offers/)
    expect(await refusalOf(insert(office(), 'AgreedPriceAsk', ask({})))).toMatch(DENIED)
    const withdrawn = randomUUID()
    expect(await insert(brandA(), 'AgreedPriceAsk', ask({ id: withdrawn, materialValueId: prices.leather.kangaroo, wish: '410.000000' }))).toBe(1)
    expect(await refusalOf(run(brandA(), `UPDATE "AgreedPriceAsk" SET state = 'DONE', "answeredAt" = now(), "answeredById" = $1::uuid, version = version + 1 WHERE id = $2::uuid`, a.actorId, withdrawn))).toMatch(DENIED)
    expect(await refusalOf(run(brandA(), `UPDATE "AgreedPriceAsk" SET wish = 1, version = version + 1 WHERE id = $1::uuid`, withdrawn))).toMatch(/keeps what was asked/)
    expect(await run(brandA(), `UPDATE "AgreedPriceAsk" SET state = 'WITHDRAWN', version = version + 1 WHERE id = $1::uuid`, withdrawn)).toBe(1)
    expect(await refusalOf(run(office(), `UPDATE "AgreedPriceAsk" SET state = 'DONE', "answeredAt" = now(), "answeredById" = $1::uuid, version = version + 1 WHERE id = $2::uuid`, a.actorId, withdrawn))).toMatch(/only an OPEN ask is answered or withdrawn, once/)
    // The seeded OPEN ask: the office answers it, by an office person; the customer's own person is no answer.
    expect(await refusalOf(run(office(), `UPDATE "AgreedPriceAsk" SET state = 'WITHDRAWN', version = version + 1 WHERE id = $1::uuid`, prices.askId))).toMatch(/the factory answers price ask/)
    expect(await refusalOf(run(office(), `UPDATE "AgreedPriceAsk" SET state = 'DONE', "answeredAt" = now(), "answeredById" = $1::uuid, version = version + 1 WHERE id = $2::uuid`, prices.buyerId, prices.askId))).toMatch(/the factory answers price ask/)
    expect(await run(office(), `UPDATE "AgreedPriceAsk" SET state = 'DONE', "answeredAt" = now(), "answeredById" = $1::uuid, version = version + 1 WHERE id = $2::uuid`, a.actorId, prices.askId)).toBe(1)
  })
})

describe('the order line\'s side: price source and the draft line\'s leather', () => {
  it('SalesOrderLine.priceSource and agreedUnitPrice come in pairs; the agreed price above 0', async () => {
    const [line] = await admin(`SELECT l.id::text AS id FROM "SalesOrderLine" l WHERE l."tenantId" = $1::uuid AND l."orderId" = $2::uuid ORDER BY l.seq LIMIT 1`, [a.tenantId, book.orders.so1])
    const set = (fields: string) => run(office(), `UPDATE "SalesOrderLine" SET ${fields}, version = version + 1 WHERE id = $1::uuid`, line!.id)
    expect(await refusalOf(set(`"priceSource" = 'AGREED', "agreedUnitPrice" = NULL`))).toMatch(/SalesOrderLine_price_source_check|check constraint/)
    expect(await refusalOf(set(`"priceSource" = NULL, "agreedUnitPrice" = 420`))).toMatch(/SalesOrderLine_price_source_check|check constraint/)
    expect(await refusalOf(set(`"priceSource" = 'HAND', "agreedUnitPrice" = 0`))).toMatch(/SalesOrderLine_price_source_check|check constraint/)
    expect(await set(`"priceSource" = 'HAND', "agreedUnitPrice" = NULL`)).toBe(1)
    expect(await set(`"priceSource" = 'AGREED', "agreedUnitPrice" = 420`)).toBe(1)
    // The customer reads both (its portal's "agreed" tag).
    expect((await rows(brandA(), `SELECT "priceSource"::text AS source, "agreedUnitPrice"::text AS agreed FROM "SalesOrderLine" WHERE id = $1::uuid`, line!.id))[0]).toEqual({ source: 'AGREED', agreed: '420.000000' })
  })

  it('a draft line picks a leather its style offers, and names its style', async () => {
    const [jkt03] = await admin(`SELECT id::text AS id FROM "Style" WHERE "tenantId" = $1::uuid AND code = 'SEED-JKT-03'`, [a.tenantId])
    const line = (styleId: string) => ({ id: randomUUID(), partyId: book.partyId, requestId: portal.requests.draft, seq: 900 + Math.floor(Math.random() * 90), styleId })
    const offered = line(prices.styles.jkt02)
    const notOffered = line(String(jkt03!.id))
    expect(await insert(brandA(), 'PortalOrderRequestLine', offered)).toBe(1)
    expect(await insert(brandA(), 'PortalOrderRequestLine', { ...notOffered, seq: Number(offered.seq) + 1 })).toBe(1)
    expect(await run(brandA(), `UPDATE "PortalOrderRequestLine" SET "materialValueId" = $1::uuid, version = version + 1 WHERE id = $2::uuid`, prices.leather.cow, offered.id)).toBe(1)
    expect(await refusalOf(run(brandA(), `UPDATE "PortalOrderRequestLine" SET "materialValueId" = $1::uuid, version = version + 1 WHERE id = $2::uuid`, prices.leather.cow, notOffered.id))).toMatch(/picks a leather its style offers/)
    // Moving the line to a style that does not offer the leather is refused too.
    expect(await refusalOf(run(brandA(), `UPDATE "PortalOrderRequestLine" SET "styleId" = $1::uuid, version = version + 1 WHERE id = $2::uuid`, jkt03!.id, offered.id))).toMatch(/picks a leather its style offers/)
  })
})
