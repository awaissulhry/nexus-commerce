import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seed as seedCore } from '../seed/_core'
import { seed as seedFiles } from '../seed/files'
import { seed as seedPortalAuth, type PortalAuthSeed } from '../seed/portal-auth'
import { openFactoryDatabase, type FactoryClient, type FactoryDatabase, type FactoryScope } from './client'
import { RUNTIME_LOGIN } from './roles'
import { seedFile } from './seed-files'
import { seedUuid } from './seeding'
import { migratedDatabase, type MigratedDatabase } from './testing/database'
import { seedOwrChatRest, type OwrChatRestFixture } from './testing/owr-chat-rest'

/**
 * owr-s2-9b (owr- S2 small wave; shared-asks 2026-11-30 06:46 → lead 14's answer 07:13): the rules of …_owr_s2_file_ask_guards and
 * the additive enum value, on a database built from the migrations and seeded (as owr-rest.pg), through the real login:
 *   - CustomerFileAsk  the customer's answer to the file that came — accepted (when + an active portal person of the party) or asked
 *                      again (when + why 1 to 200) — once, never both, only on an answered ask; the ask KEEPS its answer; the next
 *                      round is a NEW ask of the same order and words at round + 1, one for each asked-again round; a new ask is
 *                      round 1, neither accepted nor asked again; the round never changes; the office never writes the customer's
 *                      answer; a portal session changes only withdrawnAt, the four answer columns and the version; party B never
 *                      reads or writes party A's asks (row-level security).
 *   - SalesFeeKind     CHARGE is a fee kind: a FEE line takes it (the fee kind rule unchanged).
 * Written, not run (Owner rule: checks at the end). Run with `cd packages/factory-db && npx vitest run src/owr-s2-wave.pg.vitest.test.ts`.
 * Every name is made up.
 */

const NS = 'owr-s2-9b-wave'
const DENIED = /permission denied/
const AT = new Date('2026-11-14T11:00:00.000Z')

let db: MigratedDatabase
let factory: FactoryDatabase
let fx: OwrChatRestFixture
let portal: PortalAuthSeed

const key = (name: string): string => seedUuid(NS, name)
const A = {
  P1: key('party:P1'),
  P3: key('party:P3'),
  companyA: key('company:A'),
  sharedFile: key('owr-s2-9b:file:mockup:shared'),
  secondFile: key('owr-s2-9b:file:mockup:second'),
}
const office = (): FactoryScope => ({ audience: 'office', tenantId: fx.tenantId, actorId: fx.ownerId })
const partner = (partyId = A.P1, actorId = fx.buyerId): FactoryScope => ({ audience: 'partner', tenantId: fx.tenantId, actorId, partyId })
const as = <T>(scope: FactoryScope, work: (client: FactoryClient) => Promise<T>): Promise<T> => factory.withScope(scope, work)
const run = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$executeRawUnsafe(text, ...values))
const sql = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$queryRawUnsafe<Record<string, unknown>[]>(text, ...values))
const insert = (scope: FactoryScope, table: string, row: Record<string, unknown>) => {
  const columns = Object.keys(row).map((column) => `"${column}"`).join(', ')
  return run(scope, `INSERT INTO "${table}" (${columns}) SELECT ${columns} FROM jsonb_populate_record(NULL::"${table}", $1::jsonb)`, JSON.stringify(row))
}
const refusalOf = (work: Promise<unknown>): Promise<string | null> => work.then(() => null, (error: Error) => error.message)

beforeAll(async () => {
  db = await migratedDatabase('owrs29bwave')
  factory = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  // owr-f1-s2 (as owr-s1-16 in owr-rest.pg): the tenant, its companies and sites first — the parties seed (via portal-auth) names
  // company A (Party_tenantId_companyId_fkey, since the parties schema #837).
  await seedCore({ db: factory, namespace: NS })
  portal = await seedPortalAuth({ db: factory, namespace: NS })
  fx = await seedOwrChatRest({ db: factory, namespace: NS })
  await seedFiles({ db: factory, namespace: NS })
  // Two files of SEED-SO-0001 shared with P1: the first answer and the second round's.
  const file = (id: string, name: string) =>
    seedFile(fx.tenantId, {
      id,
      companyId: A.companyA,
      recordType: 'SalesOrder',
      recordId: fx.salesOrderId,
      partyId: A.P1,
      kind: 'DOCUMENT',
      originalName: name,
      contentType: 'application/pdf',
      sizeBytes: 2048,
      storageKey: `t/${fx.tenantId}/c/${A.companyA}/2026/${key(`owr-s2-9b:file:key:${name}`)}`,
      visibility: ['OFFICE', 'PARTNER'],
      status: 'AVAILABLE',
      availableAt: AT,
      storeAccountId: key('files:account:r2'),
      createdAt: AT,
      updatedAt: AT,
      createdById: fx.ownerId,
    })
  await as(office(), (client) => client.storedFile.createMany({ data: [file(A.sharedFile, 'Seed mockup.pdf'), file(A.secondFile, 'Seed mockup v2.pdf')], skipDuplicates: true }))
}, 1_500_000)

afterAll(async () => {
  await factory?.close()
  await db?.close()
}, 60_000)

describe('CustomerFileAsk: the customer accepts the file or asks again (owr-s2-9b)', () => {
  const WHAT = 'The mockup with the logo'
  const ask = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    id: randomUUID(),
    companyId: A.companyA,
    partyId: A.P1,
    recordType: 'SalesOrder',
    recordId: fx.salesOrderId,
    what: WHAT,
    askedById: fx.buyerId,
    ...extra,
  })
  /** An ask of P1, answered by the office with `file`: its id. */
  const answered = async (file = A.sharedFile, extra: Record<string, unknown> = {}): Promise<string> => {
    const id = randomUUID()
    expect(await insert(partner(), 'CustomerFileAsk', ask({ id, ...extra }))).toBe(1)
    expect(await run(office(), `UPDATE "CustomerFileAsk" SET "answeredFileId" = $2::uuid, "answeredAt" = now(), "answeredById" = $3::uuid, version = version + 1 WHERE id = $1::uuid`, id, file, fx.ownerId)).toBe(1)
    return id
  }
  const accept = (scope: FactoryScope, id: string, by: string) => run(scope, `UPDATE "CustomerFileAsk" SET "acceptedAt" = now(), "acceptedById" = $2::uuid, version = version + 1 WHERE id = $1::uuid`, id, by)
  const again = (scope: FactoryScope, id: string, why: string) => run(scope, `UPDATE "CustomerFileAsk" SET "askedAgainAt" = now(), "askedAgainWhy" = $2, version = version + 1 WHERE id = $1::uuid`, id, why)

  it('a new ask is round 1 (the database default), neither accepted nor asked again', async () => {
    const id = randomUUID()
    expect(await insert(partner(), 'CustomerFileAsk', ask({ id }))).toBe(1)
    expect((await sql(partner(), `SELECT rounds, "acceptedAt", "askedAgainAt" FROM "CustomerFileAsk" WHERE id = $1::uuid`, id))[0]).toEqual({ rounds: 1, acceptedAt: null, askedAgainAt: null })
    expect(await refusalOf(insert(partner(), 'CustomerFileAsk', ask({ acceptedAt: AT.toISOString(), acceptedById: fx.buyerId })))).toMatch(/neither accepted nor asked again/)
    expect(await refusalOf(insert(partner(), 'CustomerFileAsk', ask({ askedAgainAt: AT.toISOString(), askedAgainWhy: 'No' })))).toMatch(/neither accepted nor asked again/)
    expect(await refusalOf(insert(partner(), 'CustomerFileAsk', ask({ rounds: 0 })))).toMatch(/round 1 or later/)
  })

  it('accepted once, by an active person of the customer, only after the file came; never also asked again', async () => {
    const open = randomUUID()
    expect(await insert(partner(), 'CustomerFileAsk', ask({ id: open }))).toBe(1)
    expect(await refusalOf(accept(partner(), open, fx.buyerId))).toMatch(/only a file that came for an ask is accepted or asked again/)
    const id = await answered()
    expect(await refusalOf(run(partner(), `UPDATE "CustomerFileAsk" SET "acceptedAt" = now() WHERE id = $1::uuid`, id))).toMatch(/both or neither/)
    expect(await refusalOf(accept(partner(), id, fx.ownerId))).toMatch(/accepted by an active person of the order's own customer/)
    expect(await refusalOf(accept(partner(), id, fx.viewerId))).toMatch(/accepted by an active person/) // invited, not active
    expect(await refusalOf(accept(partner(), id, portal.userIds.p2Orders))).toMatch(/accepted by an active person/) // another customer's
    expect(await accept(partner(), id, fx.buyerId)).toBe(1)
    expect(await refusalOf(accept(partner(), id, fx.buyerId))).toMatch(/accepted once; it stays accepted/)
    expect(await refusalOf(again(partner(), id, 'The logo is cut off'))).toMatch(/never both/)
    // The answer stays as it came.
    expect((await sql(office(), `SELECT "answeredFileId", "acceptedById" FROM "CustomerFileAsk" WHERE id = $1::uuid`, id))[0]).toEqual({ answeredFileId: A.sharedFile, acceptedById: fx.buyerId })
  })

  it('asked again once with a why of 1 to 200; the ask keeps its answer; the next round is a new ask, one for each', async () => {
    const id = await answered()
    expect(await refusalOf(again(partner(), id, ''))).toMatch(/1 to 200 characters/)
    expect(await refusalOf(again(partner(), id, 'Cut off '))).toMatch(/1 to 200 characters/)
    expect(await refusalOf(again(partner(), id, 'x'.repeat(201)))).toMatch(/1 to 200 characters/)
    expect(await refusalOf(run(partner(), `UPDATE "CustomerFileAsk" SET "askedAgainAt" = now() WHERE id = $1::uuid`, id))).toMatch(/when and why, both or neither/)
    // Round 2 before the ask is asked again: refused.
    expect(await refusalOf(insert(partner(), 'CustomerFileAsk', ask({ rounds: 2 })))).toMatch(/follows an ask of the same order and words that was asked again/)
    expect(await again(partner(), id, 'The logo is cut off on the left')).toBe(1)
    expect(await refusalOf(again(partner(), id, 'Again'))).toMatch(/asked again once; its next round is a new ask/)
    expect(await refusalOf(accept(partner(), id, fx.buyerId))).toMatch(/never both/)
    // Nothing erased: the earlier round keeps its file, when and who.
    expect((await sql(office(), `SELECT "answeredFileId", "askedAgainWhy", rounds FROM "CustomerFileAsk" WHERE id = $1::uuid`, id))[0]).toEqual({ answeredFileId: A.sharedFile, askedAgainWhy: 'The logo is cut off on the left', rounds: 1 })
    // Round 2 of other words, or round 3: refused; round 2 of the same words: born open; a second round 2: refused.
    expect(await refusalOf(insert(partner(), 'CustomerFileAsk', ask({ rounds: 2, what: 'Another file' })))).toMatch(/follows an ask/)
    expect(await refusalOf(insert(partner(), 'CustomerFileAsk', ask({ rounds: 3 })))).toMatch(/follows an ask/)
    const next = randomUUID()
    expect(await insert(partner(), 'CustomerFileAsk', ask({ id: next, rounds: 2 }))).toBe(1)
    expect(await refusalOf(insert(partner(), 'CustomerFileAsk', ask({ rounds: 2 })))).toMatch(/follows an ask/)
    // The round never changes; the next round is answered with the second file and accepted.
    expect(await refusalOf(run(partner(), `UPDATE "CustomerFileAsk" SET rounds = 3 WHERE id = $1::uuid`, next))).toMatch(/never change/)
    expect(await run(office(), `UPDATE "CustomerFileAsk" SET "answeredFileId" = $2::uuid, "answeredAt" = now(), "answeredById" = $3::uuid, version = version + 1 WHERE id = $1::uuid`, next, A.secondFile, fx.ownerId)).toBe(1)
    expect(await accept(partner(), next, fx.buyerId)).toBe(1)
  })

  it('the office never writes the customer\'s answer; a portal session changes only its answer columns; party B never reaches A', async () => {
    const id = await answered()
    expect(await refusalOf(accept(office(), id, fx.buyerId))).toMatch(/only the customer accepts the file/)
    expect(await refusalOf(again(office(), id, 'Not right'))).toMatch(/only the customer accepts the file/)
    expect(await refusalOf(run(partner(), `UPDATE "CustomerFileAsk" SET "dueOn" = '2026-12-24' WHERE id = $1::uuid`, id))).toMatch(/never change/)
    expect(await refusalOf(run(partner(), `UPDATE "CustomerFileAsk" SET "answeredById" = $2::uuid WHERE id = $1::uuid`, id, fx.ownerId))).toMatch(DENIED)
    // The brand wall: party P3 reads none of P1's asks and its update reaches no row.
    expect(await sql(partner(A.P3, randomUUID()), `SELECT id FROM "CustomerFileAsk" WHERE id = $1::uuid`, id)).toEqual([])
    expect(await run(partner(A.P3, randomUUID()), `UPDATE "CustomerFileAsk" SET "acceptedAt" = now(), "acceptedById" = $2::uuid WHERE id = $1::uuid`, id, fx.buyerId)).toBe(0)
    // The portal reads its own answer columns (its colleague), never who in the office answered.
    expect((await sql(partner(), `SELECT "acceptedAt", "askedAgainWhy", rounds FROM "CustomerFileAsk" WHERE id = $1::uuid`, id)).length).toBe(1)
    expect(await refusalOf(sql(partner(), `SELECT "answeredById" FROM "CustomerFileAsk" LIMIT 1`))).toMatch(DENIED)
  })
})

describe('SalesFeeKind CHARGE: an extra charge the office adds (owr-s2-9b, walk 42)', () => {
  it('is a fee kind of the enum (the fee kind rule — a fee kind exactly on a FEE line — unchanged)', async () => {
    const values = (await db.admin.query(`SELECT unnest(enum_range(NULL::"SalesFeeKind"))::text AS v`)).rows.map((row) => (row as { v: string }).v)
    expect(values).toEqual(['DEVELOPMENT', 'SAMPLE', 'TOOLING', 'CHARGE'])
  })
})
