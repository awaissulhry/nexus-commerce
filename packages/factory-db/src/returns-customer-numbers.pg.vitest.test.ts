import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seed as seedCore, type CoreSeed } from '../seed/_core'
import { seed as seedReturns } from '../seed/returns'
import { seed as seedShipping } from '../seed/shipping'
import { openFactoryDatabase, type FactoryClient, type FactoryDatabase, type FactoryScope } from './client'
import { RUNTIME_LOGIN } from './roles'
import { seedUuid } from './seeding'
import { migratedDatabase, type MigratedDatabase } from './testing/database'

/**
 * The brand wall, the last two gaps (…_returns_customer_numbers_guards), on a database built from the migrations and seeded,
 * through the real login: each customer's returns and complaints are numbered 1, 2, 3 … by the database, customer B's never move
 * customer A's next number, the number never changes, and each customer reads its own only; a person asked for at an address somebody
 * else holds never becomes ACTIVE, and the partner role cannot read that the address was asked for.
 */

const NS = 'returns-own-numbers'
const TABLES = ['ReturnAuthorisation', 'Complaint'] as const

let db: MigratedDatabase
let factory: FactoryDatabase
let a: CoreSeed

const P1 = seedUuid(NS, 'party:P1')
const P3 = seedUuid(NS, 'party:P3')
const office = (): FactoryScope => ({ audience: 'office', tenantId: a.tenantId, actorId: a.actorId })
const partner = (partyId: string): FactoryScope => ({ audience: 'partner', tenantId: a.tenantId, actorId: a.actorId, partyId })
const as = <T>(scope: FactoryScope, work: (client: FactoryClient) => Promise<T>): Promise<T> => factory.withScope(scope, work)
const run = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$executeRawUnsafe(text, ...values))
const sql = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$queryRawUnsafe<Record<string, unknown>[]>(text, ...values))
const admin = async (text: string, values: unknown[] = []) => (await db.admin.query(text, values)).rows as Record<string, unknown>[]
const seqOf = async (table: string, id: string) => (await admin(`SELECT "customerSeq" FROM "${table}" WHERE id = $1::uuid`, [id]))[0]!.customerSeq as number
const highest = async (table: string, partyId: string, companyId: string) =>
  Number((await admin(`SELECT coalesce(max("customerSeq"), 0) AS n FROM "${table}" WHERE "partyId" = $1::uuid AND "companyId" = $2::uuid`, [partyId, companyId]))[0]!.n)

/** A fresh REQUESTED return or NEW complaint of the customer, with only what its guards ask for. */
async function add(table: (typeof TABLES)[number], partyId: string, customerSeq: number | null = null): Promise<string> {
  const id = randomUUID()
  const number = `T-${id.slice(0, 8)}`
  if (table === 'ReturnAuthorisation') {
    await run(
      office(),
      `INSERT INTO "ReturnAuthorisation" (id, "tenantId", "companyId", "siteId", "partyId", number, status, "requestedAt", "customerSeq", "createdAt", "updatedAt")
       SELECT $1::uuid, "tenantId", "companyId", "siteId", $2::uuid, $3, 'REQUESTED', now(), $4, now(), now() FROM "ReturnAuthorisation" ORDER BY id LIMIT 1`,
      id, partyId, number, customerSeq,
    )
  } else {
    await run(
      office(),
      `INSERT INTO "Complaint" (id, "tenantId", "companyId", "partyId", number, channel, "receivedAt", description, status, "customerSeq", "createdAt", "updatedAt")
       SELECT $1::uuid, "tenantId", "companyId", $2::uuid, $3, 'EMAIL', now(), 'Made-up: a seam opened.', 'NEW', $4, now(), now() FROM "Complaint" ORDER BY id LIMIT 1`,
      id, partyId, number, customerSeq,
    )
  }
  return id
}

beforeAll(async () => {
  db = await migratedDatabase('returnsownnumbers')
  factory = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  a = await seedCore({ db: factory, namespace: NS })
  await seedShipping({ db: factory, namespace: NS })
  await seedReturns({ db: factory, namespace: NS })
}, 300_000)

afterAll(async () => {
  await factory?.close()
  await db?.close()
}, 60_000)

describe("each customer's own number of its returns and complaints", () => {
  it.each(TABLES)('%s: the seeded rows are 1, 2, 3 … per company and customer, with no gap', async (table) => {
    const groups = await admin(`SELECT array_agg("customerSeq" ORDER BY "customerSeq") AS seqs FROM "${table}" GROUP BY "tenantId", "companyId", "partyId"`)
    expect(groups.length).toBeGreaterThan(0)
    for (const group of groups) expect(group.seqs).toEqual((group.seqs as number[]).map((_, index) => index + 1))
  })

  it.each(TABLES)('%s: what brand B sends never moves brand A’s next number; a number the writer gives is not taken', async (table) => {
    const companyId = (await admin(`SELECT "companyId" FROM "${table}" ORDER BY id LIMIT 1`))[0]!.companyId as string
    const ownBefore = await highest(table, P1, companyId)
    const otherBefore = await highest(table, P3, companyId)
    const ids = [await add(table, P3, 99), await add(table, P3), await add(table, P3)]
    expect([await seqOf(table, ids[0]!), await seqOf(table, ids[1]!), await seqOf(table, ids[2]!)]).toEqual([otherBefore + 1, otherBefore + 2, otherBefore + 3])
    expect(await highest(table, P1, companyId)).toBe(ownBefore)
    const own = await add(table, P1)
    expect(await seqOf(table, own)).toBe(ownBefore + 1)
    await expect(run(office(), `UPDATE "${table}" SET "customerSeq" = 77 WHERE id = $1::uuid`, own)).rejects.toThrow(/given by the database once and never changes/)
    // Its own portal people read it; the other brand reads nothing of it.
    expect(await sql(partner(P1), `SELECT "customerSeq" FROM "${table}" WHERE id = $1::uuid`, own)).toEqual([{ customerSeq: ownBefore + 1 }])
    expect(await sql(partner(P3), `SELECT "customerSeq" FROM "${table}" WHERE id = $1::uuid`, own)).toEqual([])
  })
})

describe('the rows made before the migration', () => {
  it('its backfill numbers them per customer in the order they were made, and leaves every guard on', async () => {
    const text = readFileSync(new URL('../prisma/migrations/202612161501_returns_customer_numbers_guards/migration.sql', import.meta.url), 'utf8')
    const backfill = text.slice(text.indexOf('ALTER TABLE'), text.indexOf('CREATE TRIGGER'))
    const read = () => Promise.all(TABLES.map((table) => admin(`SELECT id, "customerSeq" FROM "${table}" ORDER BY "companyId", "partyId", "createdAt", id`)))
    const order = await read()
    for (const table of TABLES) await admin(`ALTER TABLE "${table}" DISABLE TRIGGER USER; UPDATE "${table}" SET "customerSeq" = NULL; ALTER TABLE "${table}" ENABLE TRIGGER USER`)
    await admin(backfill)
    const after = await read()
    for (const [index, rows] of after.entries()) {
      expect(rows.map((row) => row.id)).toEqual(order[index]!.map((row) => row.id))
      expect(rows.length).toBeGreaterThan(3)
      const groups = await admin(`SELECT array_agg("customerSeq" ORDER BY "createdAt", id) AS seqs FROM "${TABLES[index]!}" GROUP BY "tenantId", "companyId", "partyId"`)
      for (const group of groups) expect(group.seqs).toEqual((group.seqs as number[]).map((_, at) => at + 1))
    }
    expect(await admin(`SELECT tgname FROM pg_trigger WHERE tgrelid IN ('"ReturnAuthorisation"'::regclass, '"Complaint"'::regclass) AND NOT tgisinternal AND tgenabled = 'D'`)).toEqual([])
  })
})

describe('a person asked for at an address somebody else holds', () => {
  it('waits under a placeholder and never becomes ACTIVE, whatever writes it; the partner role cannot read askedEmail', async () => {
    const id = randomUUID()
    const insert = (email: string, status: string) =>
      run(
        office(),
        `INSERT INTO "User" (id, "tenantId", email, "askedEmail", "displayName", status, audience, "partyId", "partnerKind", "createdAt", "updatedAt")
         VALUES ($1::uuid, $2::uuid, $3, 'held@example.com', 'Made-up', $4::"UserStatus", 'PARTNER', $5::uuid, 'CUSTOMER', now(), now())`,
        id, a.tenantId, email, status, P1,
      )
    await expect(insert('real@example.com', 'INVITED')).rejects.toThrow(/never sign in/)
    await expect(insert('held.x@held.invalid', 'ACTIVE')).rejects.toThrow(/never sign in/)
    expect(await insert('held.x@held.invalid', 'INVITED')).toBe(1)
    await expect(run(office(), `UPDATE "User" SET status = 'ACTIVE' WHERE id = $1::uuid`, id)).rejects.toThrow(/never sign in/)
    await expect(sql(partner(P1), `SELECT "askedEmail" FROM "User" WHERE id = $1::uuid`, id)).rejects.toThrow(/permission denied/)
    expect(await sql(partner(P1), `SELECT status::text AS status FROM "User" WHERE id = $1::uuid`, id)).toEqual([{ status: 'INVITED' }])
    // The address is free: it becomes theirs and they are an ordinary invited person.
    expect(await run(office(), `UPDATE "User" SET email = 'held@example.com', "askedEmail" = NULL WHERE id = $1::uuid`, id)).toBe(1)
    expect(await run(office(), `UPDATE "User" SET status = 'ACTIVE' WHERE id = $1::uuid`, id)).toBe(1)
  })
})
