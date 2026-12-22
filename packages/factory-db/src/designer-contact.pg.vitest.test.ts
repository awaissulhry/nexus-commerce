import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seed as seedAuth, type AuthSeed } from '../seed/auth'
import { seed as seedCore, type CoreSeed } from '../seed/_core'
import { seed as seedPortalSales, type PortalSalesSeed } from '../seed/portal-sales'
import { seed as seedTwoBrands, type TwoBrandsSeed } from '../seed/two-brands'
import { openFactoryDatabase, type FactoryClient, type FactoryDatabase, type FactoryScope } from './client'
import { RUNTIME_LOGIN } from './roles'
import { migratedDatabase, type MigratedDatabase } from './testing/database'

/**
 * The walls and the rules of …_designer_contact_guards on a database built from the migrations and seeded, through the real login and the scoped
 * client. P1 (seed/portal-sales.ts) and Seed Brand Two of the same factory (seed/two-brands.ts); the designer is the seed's office member.
 *   - the walls    the office alone reads and writes both tables; the customer and the floor hold no grant; no row is ever deleted.
 *   - a contact    born open, of an office person, for an order of its OWN customer or for all; one open per designer, customer and record; only
 *                  ended, once, then frozen.
 *   - a thing      born waiting (SHOWN: passed on); what it holds never changes; it only moves, one version at a time, never out of "taken back".
 * Every name is made up. Run with `node scripts/factory/run-pg-tests.mjs designer-contact`.
 */

const NS = 'designer-contact'
const DENIED = /permission denied/
const UNIQUE = /Unique constraint|duplicate key|unique/i
const CHECK = /check constraint|violates check/i

let db: MigratedDatabase
let factory: FactoryDatabase
let a: CoreSeed
let people: AuthSeed
let portal: PortalSalesSeed
let two: TwoBrandsSeed

const office = (): FactoryScope => ({ audience: 'office', tenantId: a.tenantId, actorId: people.ownerId })
const floor = (): FactoryScope => ({ audience: 'floor', tenantId: a.tenantId, actorId: randomUUID(), siteId: randomUUID() })
const brandA = (): FactoryScope => ({ audience: 'partner', tenantId: a.tenantId, actorId: portal.buyerId, partyId: portal.partyId })
const as = <T>(scope: FactoryScope, work: (client: FactoryClient) => Promise<T>): Promise<T> => factory.withScope(scope, work)
const run = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$executeRawUnsafe(text, ...values))
const insert = (scope: FactoryScope, table: 'DesignerContact' | 'DesignerPass', row: Record<string, unknown>) => {
  const columns = Object.keys(row).map((column) => `"${column}"`).join(', ')
  return run(scope, `INSERT INTO "${table}" (${columns}) SELECT ${columns} FROM jsonb_populate_record(NULL::"${table}", $1::jsonb)`, JSON.stringify(row))
}
const refusalOf = (work: Promise<unknown>): Promise<string | null> => work.then(() => null, (error: Error) => error.message)

const contactRow = (changes: Record<string, unknown> = {}): Record<string, unknown> => ({ id: randomUUID(), partyId: portal.partyId, userId: people.memberId, step: 'PASS', recordType: 'SalesOrder', recordId: portal.orders.so1, until: 'DESIGN_APPROVED', actId: randomUUID(), createdById: people.ownerId, updatedAt: new Date().toISOString(), ...changes })
const passRow = (changes: Record<string, unknown> = {}): Record<string, unknown> => ({ id: randomUUID(), partyId: portal.partyId, userId: people.memberId, recordType: 'SalesOrder', recordId: portal.orders.so1, kind: 'MESSAGE', state: 'WAITS', bodyText: 'Seed words', attachmentFileIds: [], createdById: people.memberId, updatedAt: new Date().toISOString(), ...changes })
const end = (id: unknown, reason = 'STOPPED', by: string | null = people.ownerId) => run(office(), `UPDATE "DesignerContact" SET "endedAt" = now(), "endReason" = $2::"DesignerContactEnd", "endedById" = $3::uuid, "version" = "version" + 1 WHERE id = $1::uuid`, id, reason, by)
const move = (id: unknown, state: string, more = '') => run(office(), `UPDATE "DesignerPass" SET "state" = $2::"DesignerPassState", "movedById" = $3::uuid, "movedAt" = now(), "version" = "version" + 1${more} WHERE id = $1::uuid`, id, state, people.ownerId)

beforeAll(async () => {
  db = await migratedDatabase('designercontact')
  factory = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  a = await seedCore({ db: factory, namespace: NS })
  people = await seedAuth({ db: factory, namespace: NS })
  portal = await seedPortalSales({ db: factory, namespace: NS })
  two = await seedTwoBrands({ db: factory, namespace: NS })
}, 1_500_000)

afterAll(async () => {
  await factory?.close()
  await db?.close()
}, 60_000)

describe('the walls', () => {
  it('the customer and the floor read and write neither table', async () => {
    for (const scope of [brandA(), floor()]) {
      for (const table of ['DesignerContact', 'DesignerPass'] as const) {
        expect(await refusalOf(run(scope, `SELECT 1 FROM "${table}" LIMIT 1`))).toMatch(DENIED)
        expect(await refusalOf(insert(scope, table, table === 'DesignerContact' ? contactRow() : passRow()))).toMatch(DENIED)
      }
    }
  })

  it('no row is deleted, by nobody', async () => {
    for (const table of ['DesignerContact', 'DesignerPass']) {
      expect(await refusalOf(run(office(), `DELETE FROM "${table}" WHERE false`))).toMatch(DENIED)
      await expect(db.admin.query(`TRUNCATE "${table}"`)).rejects.toThrow()
    }
  })
})

describe('a contact', () => {
  it('is for an order of its own customer; another customer\'s order is refused', async () => {
    expect(await refusalOf(insert(office(), 'DesignerContact', contactRow({ partyId: two.second.partyId })))).toMatch(/of its own customer/)
    expect(await refusalOf(insert(office(), 'DesignerContact', contactRow({ userId: portal.buyerId })))).toMatch(/of an office person/)
  })

  it('one open per designer, customer and record, and one for all orders; a new one after the end', async () => {
    const one = contactRow()
    await insert(office(), 'DesignerContact', one)
    expect(await refusalOf(insert(office(), 'DesignerContact', contactRow({ step: 'WRITE' })))).toMatch(UNIQUE)
    const all = contactRow({ recordType: null, recordId: null, until: 'NO_END' })
    await insert(office(), 'DesignerContact', all)
    expect(await refusalOf(insert(office(), 'DesignerContact', contactRow({ recordType: null, recordId: null, until: 'NO_END' })))).toMatch(UNIQUE)
    await end(one.id)
    const again = contactRow({ step: 'WRITE' })
    await insert(office(), 'DesignerContact', again)
    await end(again.id)
    await end(all.id)
  })

  it('its end is told right: a day has its day, the design is one order\'s, "no contact" for all is no row', async () => {
    expect(await refusalOf(insert(office(), 'DesignerContact', contactRow({ until: 'DAY' })))).toMatch(CHECK)
    expect(await refusalOf(insert(office(), 'DesignerContact', contactRow({ recordType: null, recordId: null })))).toMatch(CHECK)
    expect(await refusalOf(insert(office(), 'DesignerContact', contactRow({ recordType: null, recordId: null, until: 'NO_END', step: 'NONE' })))).toMatch(CHECK)
  })

  it('is only ended, once: nothing else of it changes, and never again', async () => {
    const row = contactRow({ recordId: portal.orders.so2 })
    await insert(office(), 'DesignerContact', row)
    expect(await refusalOf(run(office(), `UPDATE "DesignerContact" SET "step" = 'WRITE', "version" = "version" + 1 WHERE id = $1::uuid`, row.id))).toMatch(/is only ended, once/)
    expect(await refusalOf(end(row.id, 'STOPPED', null))).toMatch(CHECK)
    await end(row.id, 'DESIGN_APPROVED', null)
    expect(await refusalOf(end(row.id))).toMatch(/is only ended, once/)
  })
})

describe('a thing that goes through the office', () => {
  it('is born waiting, by the designer, about an order of its own customer', async () => {
    expect(await refusalOf(insert(office(), 'DesignerPass', passRow({ partyId: two.second.partyId })))).toMatch(/of its own customer/)
    expect(await refusalOf(insert(office(), 'DesignerPass', passRow({ state: 'SENT', movedById: people.ownerId, movedAt: new Date().toISOString() })))).toMatch(/starts at version 1/)
    expect(await refusalOf(insert(office(), 'DesignerPass', passRow({ createdById: people.ownerId })))).toMatch(/made by the designer/)
    expect(await refusalOf(insert(office(), 'DesignerPass', passRow({ bodyText: '  ' })))).toMatch(CHECK)
  })

  it('what it holds never changes; sent, back to waiting, declined; never out of "taken back"', async () => {
    const row = passRow()
    await insert(office(), 'DesignerPass', row)
    expect(await refusalOf(run(office(), `UPDATE "DesignerPass" SET "bodyText" = 'other words', "version" = "version" + 1 WHERE id = $1::uuid`, row.id))).toMatch(/only moves/)
    await move(row.id, 'SENT')
    expect(await refusalOf(move(row.id, 'DECLINED'))).toMatch(/only moves/)
    await move(row.id, 'WAITS')
    await move(row.id, 'DECLINED', `, "movedWords" = 'Seed: we ask it on the phone'`)
    await move(row.id, 'WAITS', ', "movedWords" = NULL')
    await move(row.id, 'TAKEN_BACK')
    expect(await refusalOf(move(row.id, 'WAITS'))).toMatch(/only moves/)
  })

  it('one wish to write waits per designer and order', async () => {
    const ask = passRow({ kind: 'ASK', bodyText: '' })
    await insert(office(), 'DesignerPass', ask)
    expect(await refusalOf(insert(office(), 'DesignerPass', passRow({ kind: 'ASK', bodyText: '' })))).toMatch(UNIQUE)
    await move(ask.id, 'DECLINED')
    await insert(office(), 'DesignerPass', passRow({ kind: 'ASK', bodyText: '' }))
  })
})
