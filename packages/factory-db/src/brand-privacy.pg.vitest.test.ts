import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seed as seedCore, type CoreSeed } from '../seed/_core'
import { seed as seedPortalSales, type PortalSalesSeed } from '../seed/portal-sales'
import { seed as seedTwoBrands, type TwoBrandsSeed } from '../seed/two-brands'
import { openFactoryDatabase, type FactoryClient, type FactoryDatabase, type FactoryScope } from './client'
import { RUNTIME_LOGIN } from './roles'
import { migratedDatabase, type MigratedDatabase } from './testing/database'

/**
 * N22 (owner round 2026-12-17, session 6): the walls and the rules of …_brand_privacy_guards on a database built from the migrations and
 * seeded, through the real login and the scoped client. P1 (seed/portal-sales.ts: its buyer, its orders and order requests) and Seed Brand
 * Two of the same factory (seed/two-brands.ts).
 *   - the walls    the factory reads a brand's shares and writes none; the floor reads none; a brand reads and writes its own only.
 *   - the guards   born open at version 1 by a portal person of the brand, for an order or request of its own; one open share per thing and
 *                  record; only ended, once, then frozen; never deleted or truncated.
 * The refusals are check_violation (a key a unique_violation, a grant "permission denied", a wall "row-level security"). Every name is
 * made up. Run with `node scripts/factory/run-pg-tests.mjs brand-privacy`.
 */

const NS = 's6-brand-privacy'
const DENIED = /permission denied/
const RLS = /row-level security/
const UNIQUE = /Unique constraint|duplicate key|unique/i
const CHECK = /check constraint|violates check/i

let db: MigratedDatabase
let factory: FactoryDatabase
let a: CoreSeed
let portal: PortalSalesSeed
let two: TwoBrandsSeed

const office = (): FactoryScope => ({ audience: 'office', tenantId: a.tenantId, actorId: a.actorId })
const floor = (): FactoryScope => ({ audience: 'floor', tenantId: a.tenantId, actorId: randomUUID(), siteId: randomUUID() })
const brandA = (): FactoryScope => ({ audience: 'partner', tenantId: a.tenantId, actorId: portal.buyerId, partyId: portal.partyId })
const brandB = (): FactoryScope => ({ audience: 'partner', tenantId: a.tenantId, actorId: two.second.userId, partyId: two.second.partyId })
const as = <T>(scope: FactoryScope, work: (client: FactoryClient) => Promise<T>): Promise<T> => factory.withScope(scope, work)
const run = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$executeRawUnsafe(text, ...values))
const rows = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$queryRawUnsafe<Record<string, unknown>[]>(text, ...values))
const insert = (scope: FactoryScope, row: Record<string, unknown>) => {
  const columns = Object.keys(row).map((column) => `"${column}"`).join(', ')
  return run(scope, `INSERT INTO "DesignerShare" (${columns}) SELECT ${columns} FROM jsonb_populate_record(NULL::"DesignerShare", $1::jsonb)`, JSON.stringify(row))
}
const refusalOf = (work: Promise<unknown>): Promise<string | null> => work.then(() => null, (error: Error) => error.message)

/** A new share of P1 (always, unless a record is named). */
const shareRow = (what: string, changes: Record<string, unknown> = {}): Record<string, unknown> => ({ id: randomUUID(), partyId: portal.partyId, what, createdById: portal.buyerId, updatedAt: new Date().toISOString(), ...changes })
const END = `UPDATE "DesignerShare" SET "endedAt" = now(), "endedById" = $2::uuid, "version" = "version" + 1 WHERE id = $1::uuid`

beforeAll(async () => {
  db = await migratedDatabase('s6brandprivacy')
  factory = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  a = await seedCore({ db: factory, namespace: NS })
  portal = await seedPortalSales({ db: factory, namespace: NS })
  two = await seedTwoBrands({ db: factory, namespace: NS })
}, 1_500_000)

afterAll(async () => {
  await factory?.close()
  await db?.close()
}, 60_000)

describe('who reads and writes a share', () => {
  it('the factory reads it and can never write it; the floor reads none', async () => {
    const mine = shareRow('PRICE')
    await insert(brandA(), mine)
    expect(await rows(office(), `SELECT "what"::text FROM "DesignerShare" WHERE id = $1::uuid`, mine.id)).toEqual([{ what: 'PRICE' }])
    expect(await refusalOf(insert(office(), shareRow('ADDRESS')))).toMatch(DENIED)
    expect(await refusalOf(run(office(), END, mine.id, portal.buyerId))).toMatch(DENIED)
    expect(await refusalOf(rows(floor(), 'SELECT 1 FROM "DesignerShare" LIMIT 1'))).toMatch(DENIED)
    await run(brandA(), END, mine.id, portal.buyerId)
  })

  it('a brand never reads, makes or stops another brand\'s share', async () => {
    const mine = shareRow('ADDRESS')
    await insert(brandA(), mine)
    expect(await rows(brandB(), `SELECT id FROM "DesignerShare" WHERE "partyId" = $1::uuid`, portal.partyId)).toEqual([])
    expect(await refusalOf(insert(brandB(), shareRow('END_CUSTOMER')))).toMatch(RLS)
    expect(await run(brandB(), END, mine.id, two.second.userId)).toBe(0)
    await run(brandA(), END, mine.id, portal.buyerId)
  })

  it('nobody deletes or empties it', async () => {
    for (const scope of [brandA(), office()]) expect(await refusalOf(run(scope, 'DELETE FROM "DesignerShare" WHERE false'))).toMatch(DENIED)
    await expect(db.admin.query('TRUNCATE "DesignerShare"')).rejects.toThrow()
  })
})

describe('what a share may be', () => {
  it('is born open at version 1, by a portal person of its brand', async () => {
    expect(await refusalOf(insert(brandA(), shareRow('PRICE', { version: 2 })))).toMatch(/is at version 1 and open/)
    expect(await refusalOf(insert(brandA(), shareRow('PRICE', { endedAt: new Date().toISOString(), endedById: portal.buyerId })))).toMatch(/is at version 1 and open/)
    expect(await refusalOf(insert(brandA(), shareRow('PRICE', { createdById: two.second.userId })))).toMatch(/made by a portal person of its brand/)
    expect(await refusalOf(insert(brandA(), shareRow('PRICE', { createdById: a.actorId })))).toMatch(/made by a portal person of its brand/)
  })

  it('names an order or an order request of its own brand, type and id together', async () => {
    for (const [recordType, recordId] of [['SalesOrder', portal.orders.so1], ['PortalOrderRequest', portal.requests.draft]] as const) {
      const row = shareRow('PRICE', { recordType, recordId })
      await insert(brandA(), row)
      await run(brandA(), END, row.id, portal.buyerId)
    }
    expect(await refusalOf(insert(brandA(), shareRow('PRICE', { recordType: 'SalesOrder', recordId: two.second.salesOrderId })))).toMatch(/an order or an order request of its own brand/)
    expect(await refusalOf(insert(brandA(), shareRow('PRICE', { recordType: 'SalesOrder', recordId: portal.requests.draft })))).toMatch(/an order or an order request of its own brand/)
    expect(await refusalOf(insert(brandA(), shareRow('PRICE', { recordType: 'Invoice', recordId: portal.invoiceId })))).toMatch(CHECK)
    expect(await refusalOf(insert(brandA(), shareRow('PRICE', { recordType: 'SalesOrder' })))).toMatch(CHECK)
  })

  it('is open once per thing and record; open again after a stop', async () => {
    const onOrder = { recordType: 'SalesOrder', recordId: portal.orders.so1 }
    const always = shareRow('PRICE')
    const one = shareRow('PRICE', onOrder)
    await insert(brandA(), always)
    await insert(brandA(), one) // the order beside "always": two records, two rows
    expect(await refusalOf(insert(brandA(), shareRow('PRICE')))).toMatch(UNIQUE)
    expect(await refusalOf(insert(brandA(), shareRow('PRICE', onOrder)))).toMatch(UNIQUE)
    await run(brandA(), END, one.id, portal.buyerId)
    const again = shareRow('PRICE', onOrder)
    await insert(brandA(), again)
    await run(brandA(), END, again.id, portal.buyerId)
    await run(brandA(), END, always.id, portal.buyerId)
    // The history: every row stands.
    expect(await rows(brandA(), `SELECT id FROM "DesignerShare" WHERE id = ANY($1::uuid[]) AND "endedAt" IS NOT NULL`, [always.id, one.id, again.id])).toHaveLength(3)
  })

  it('is only ended, once, by a portal person of its brand; then it is frozen', async () => {
    const row = shareRow('END_CUSTOMER')
    await insert(brandA(), row)
    const changed = (set: string) => refusalOf(run(brandA(), `UPDATE "DesignerShare" SET ${set} WHERE id = $1::uuid`, row.id))
    expect(await changed(`"what" = 'PRICE', "version" = "version" + 1`)).toMatch(/is only ended, once/)
    expect(await changed(`"version" = "version" + 1`)).toMatch(/is only ended, once/)
    expect(await refusalOf(run(brandA(), `UPDATE "DesignerShare" SET "endedAt" = now(), "endedById" = $2::uuid WHERE id = $1::uuid`, row.id, portal.buyerId))).toMatch(/is only ended, once/)
    expect(await refusalOf(run(brandA(), END, row.id, two.second.userId))).toMatch(/ended by a portal person of its brand/)
    await run(brandA(), END, row.id, portal.buyerId)
    expect(await refusalOf(run(brandA(), END, row.id, portal.buyerId))).toMatch(/is only ended, once/)
    expect(await changed(`"endedAt" = NULL, "endedById" = NULL, "version" = "version" + 1`)).toMatch(/is only ended, once/)
  })
})
