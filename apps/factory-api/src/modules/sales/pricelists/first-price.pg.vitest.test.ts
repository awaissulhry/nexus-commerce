import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission, ScopeSet } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { addDays } from '@nexus/factory-domain/sales/quotes/quotes'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedCompliance } from '../../../../../../packages/factory-db/seed/compliance'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { readCatalogue } from '../portal-ordering/catalogue'
import { everHadList, ownWithoutList } from '../portal-ordering/no-list'
import { priceListFor } from '../../parties/company-terms/in-force'
import { portalChainOf } from '../../pricing/portal'
import { priceChainOf } from './store'

/**
 * The first price of a product, typed in the small window: on a throwaway PostgreSQL 17 with the app's real routes. What an order would find is
 * asked of `priceChainOf`, the function every order asks.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const NS = 'first-price-seed'
const seedId = (key: string): string => seedUuid(NS, key)
const tenant = seedId('tenant')
const companyA = seedId('company:A')
const companyB = seedId('company:B')
const P1 = seedId('party:P1')
const P4 = seedId('party:P4')
const P3 = seedId('party:P3')
const jacket = seedId('product:style:JKT-01')
const TODAY = businessDate(new Date())

const WRITER: readonly Permission[] = ['pricelists.view', 'pricelists.manage', 'parties.view', 'parties.manage', 'product.styles.view', 'money.price']
const office = (permissions: readonly Permission[], companies: ScopeSet = 'all', parties: ScopeSet = 'all'): SessionContext => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [{ permissions: [...permissions], companies, sites: 'all', parties }] })
const without = (gone: Permission) => WRITER.filter((permission) => permission !== gone)
const SESSIONS: Record<string, SessionContext> = {
  writer: office(WRITER),
  second: office(WRITER),
  noPrice: office(without('money.price')),
  reader: office(without('pricelists.manage')),
  noCustomers: office(without('parties.manage')),
  onlyB: office(WRITER, [companyB]),
  onlyOne: office(WRITER, 'all', [P4]),
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const call = (session: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: unknown, key?: string) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(key ? { 'idempotency-key': key } : {}) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
const no = async (session: string, payload: unknown, status = 409, url = '/sales/first-price'): Promise<string> => {
  const response = await call(session, 'POST', url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return String(response.json().error.issues?.[0]?.path ?? '')
}
const price = (styleId: string, unitPrice: string, more: Json = {}): Json => ({ companyId: companyA, styleId, unitPrice, ...more })
const look = (query: string, session = 'writer') => ok(session, 'GET', `/sales/first-price?companyId=${companyA}${query}`)

/** What an order of this customer finds for a product on a day. */
async function found(styleId: string, partyId: string | null = null, day = TODAY, companyId = companyA): Promise<string | null> {
  return database.withScope({ audience: 'office', tenantId: tenant, actorId: newId() }, async (client) => {
    const party = partyId ? await client.party.findUniqueOrThrow({ where: { id: partyId }, select: { id: true, priceListId: true } }) : null
    const chain = await priceChainOf(client, { companyId, currency: 'EUR', partyListId: party ? await priceListFor(client, party, companyId) : null, pinnedVersionId: null, day, styleIds: [styleId] })
    return chain.levels.flatMap((level) => level.entries)[0]?.unitPrice ?? null
  })
}

/** A copy of the seed's jacket: a product with nothing on it. */
async function product(code: string, companyId: string | null = null): Promise<string> {
  const id = newId()
  const columns = (await admin<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_name = 'Style' AND is_generated = 'NEVER'`)).map((row) => row.column_name).filter((name) => !['id', 'code', 'name', 'companyId', 'brandId', 'brandPartyId'].includes(name))
  const list = columns.map((name) => `"${name}"`).join(', ')
  await admin(`INSERT INTO "Style" (id, code, name, "companyId", ${list}) SELECT $1, $2, $3, $4, ${list} FROM "Style" WHERE id = $5`, [id, code, `Demo ${code}`, companyId, jacket])
  return id
}
/** What the same customer reads on the portal: never another price than the order's. */
const portalPrice = (styleId: string, partyId: string, companyId = companyA): Promise<string | null> =>
  asOffice(async (client) => (await portalChainOf(client, { companyId, partyId, currency: 'EUR', day: TODAY, styleIds: [styleId] })).levels.flatMap((level) => level.entries)[0]?.unitPrice ?? null)
/** A made-up customer of every company, with no price list. */
async function customer(code: string): Promise<string> {
  const id = newId()
  const columns = (await admin<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_name = 'Party' AND is_generated = 'NEVER' AND column_name NOT IN ('id', 'code', 'legalName', 'tradeName', 'priceListId', 'companyId')`)).map((row) => `"${row.column_name}"`).join(', ')
  await admin(`ALTER TABLE "Party" DISABLE TRIGGER USER`)
  await admin(`INSERT INTO "Party" (id, code, "legalName", "tradeName", "priceListId", "companyId", ${columns}) SELECT $1, $2, $3, NULL, NULL, NULL, ${columns} FROM "Party" WHERE id = $4`, [id, code, `Demo ${code}`, P4])
  await admin(`ALTER TABLE "Party" ENABLE TRIGGER USER`)
  return id
}
const listsOf = (companyId = companyA) => admin(`SELECT id, code, name, kind, "baseListId" FROM "PriceList" WHERE "companyId" = $1 ORDER BY "createdAt", code`, [companyId])
const entriesOf = (listId: string) => admin(`SELECT e."versionId", e."styleId", e."unitPrice"::text AS price, v.status, v.revision FROM "PriceListEntry" e JOIN "PriceListVersion" v ON v.id = e."versionId" WHERE v."listId" = $1 ORDER BY v.revision, e."createdAt"`, [listId])

beforeAll(async () => {
  db = await migratedDatabase('first_price')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 16 } })
  await seedCore({ db: database, namespace: NS })
  await seedCompliance({ db: database, namespace: NS }) // the product and parties seeds come with it
  await admin(`UPDATE "Party" SET roles = '{CUSTOMER}', currency = 'EUR', status = 'ACTIVE' WHERE id = ANY($1)`, [[P3, P4]])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 120_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
})

const asOffice = <T>(work: Parameters<typeof database.withScope<T>>[1]) => database.withScope({ audience: 'office', tenantId: tenant, actorId: newId() }, work)

describe('the first price of a company', () => {
  it('closes what customers found without a list, says it before, and its way back opens it again', async () => {
    expect(await listsOf()).toEqual([])
    const own = await product('T-OWN')
    await admin(`UPDATE "Style" SET "brandPartyId" = $2 WHERE id = $1`, [own, P1])
    // Ready to order: the jacket's own version, on this product.
    const columns = (await admin<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_name = 'StyleRevision' AND is_generated = 'NEVER' AND column_name NOT IN ('id', 'styleId', 'status')`)).map((row) => `"${row.column_name}"`).join(', ')
    await admin(`ALTER TABLE "StyleRevision" DISABLE TRIGGER USER`)
    await admin(`INSERT INTO "StyleRevision" (id, "styleId", status, ${columns}) SELECT $1, $2, 'RELEASED', ${columns} FROM "StyleRevision" WHERE "styleId" = $3 LIMIT 1`, [newId(), own, jacket])
    await admin(`ALTER TABLE "StyleRevision" ENABLE TRIGGER USER`)
    await admin(`UPDATE "Style" SET status = 'ACTIVE' WHERE id = $1`, [own])
    const open = () => asOffice((client) => ownWithoutList(client, { companyId: companyA, partyId: P1, day: TODAY }))
    const before = [...(await open())]
    expect(before).toContain(own)
    // Another product gets the first price: this one would not be found any more, and the window says so before.
    expect((await look(`&styleId=${jacket}`)).closes).toBeGreaterThanOrEqual(1)
    const ofItself = await look(`&styleId=${own}`)
    expect(ofItself).toMatchObject({ product: { oneBrand: true } })
    expect(ofItself.closes).toBe((await look(`&styleId=${await product('T-NEVER')}`)).closes - 1)
    const made = await ok('writer', 'POST', '/sales/first-price', price(own, '55', { listName: 'Prezzi per tutti' }), 201)
    expect([...(await open())]).toEqual([])
    expect((await look(`&styleId=${own}`)).closes).toBeNull()
    await ok('writer', 'POST', `/sales/first-price/${made.entryId}/take-back`)
    expect(await asOffice((client) => everHadList(client, companyA, TODAY))).toBe(false)
    expect([...(await open())].sort()).toEqual(before.sort())
  })
})

describe('for every customer', () => {
  it('an empty factory: one price, and it is in force at once, in one standard list', async () => {
    const before = await look('')
    expect(before).toMatchObject({ currency: 'EUR', product: null, everyone: null, may: { everyone: true, customer: true } })
    expect(before.products.map((row: Json) => row.id)).toContain(jacket)
    expect(await look(`&styleId=${jacket}`)).toMatchObject({ product: { id: jacket, open: true }, everyone: { no: null, price: null } })

    const made = await ok('writer', 'POST', '/sales/first-price', price(jacket, '480', { listName: 'Prezzi per tutti' }), 201)
    expect(made).toMatchObject({ list: { name: 'Prezzi per tutti' }, until: null })
    expect(await found(jacket)).toBe('480')
    expect(await found(jacket, P1)).toBe('480')
    // Another company's orders read nothing of it.
    expect(await found(jacket, null, TODAY, companyB)).toBeNull()
    expect(await listsOf()).toMatchObject([{ kind: 'BASE', code: 'STANDARD', baseListId: null }])
    const after = await look(`&styleId=${jacket}`)
    expect(after.everyone).toMatchObject({ no: 'PRICED', price: '480', list: { id: made.list.id } })
    expect((await look('')).products.map((row: Json) => row.id)).not.toContain(jacket)
  })

  it('a second product on the same day goes into the same version, in force at once', async () => {
    const vest = await product('T-VEST')
    await ok('writer', 'POST', '/sales/first-price', price(vest, '99.5'), 201)
    expect(await found(vest)).toBe('99.5')
    expect(await found(jacket)).toBe('480')
    const [list, ...others] = await listsOf()
    expect(others).toEqual([])
    const entries = await entriesOf(list!.id)
    expect(entries.map((row) => [row.styleId, row.revision, row.status])).toEqual([[jacket, 1, 'ACTIVE'], [vest, 1, 'ACTIVE']])
  })

  it('never changes a price that is there', async () => {
    expect(await no('writer', price(jacket, '470'))).toBe('refusal/PRICED')
    expect(await found(jacket)).toBe('480')
  })

  it('joins the versions after it too: the price does not vanish when the next one starts', async () => {
    const [list] = await listsOf()
    const next = await ok('writer', 'POST', `/sales/price-lists/${list!.id}/versions`, {}, 201)
    const from = addDays(TODAY, 30)
    await ok('writer', 'POST', `/sales/price-lists/${list!.id}/versions/${next.version.id}/activate`, { version: next.version.version, validFrom: from })
    await ok('writer', 'POST', `/sales/price-lists/${list!.id}/versions`, {}, 201)
    const suit = await product('T-SUIT')
    const made = await ok('writer', 'POST', '/sales/first-price', price(suit, '900'), 201)
    // It goes on in the next version, so no last day is said.
    expect(made.until).toBeNull()
    expect(await found(suit)).toBe('900')
    expect(await found(suit, null, addDays(TODAY, 60))).toBe('900')
    expect((await entriesOf(list!.id)).filter((row) => row.styleId === suit).map((row) => [row.revision, row.status])).toEqual([[1, 'ACTIVE'], [2, 'ACTIVE'], [3, 'DRAFT']])
    // Its way back takes it out of all three.
    await ok('writer', 'POST', `/sales/first-price/${made.entryId}/take-back`)
    expect((await entriesOf(list!.id)).filter((row) => row.styleId === suit)).toEqual([])
    expect(await found(suit)).toBeNull()
  })

  it('takes a price above 0 for a product that is there and not archived', async () => {
    const old = await product('T-OLD')
    await admin(`UPDATE "Style" SET status = 'ARCHIVED' WHERE id = $1`, [old]).catch(() => undefined)
    await no('writer', price(old, '0'), 400)
    await no('writer', price(old, '-5'), 400)
    await no('writer', price(newId(), '10'), 400)
    await no('writer', price(await product('T-OF-B', companyB), '10'), 400)
    expect((await listsOf()).length).toBe(1)
  })
})

describe('the way back', () => {
  it('takes the price away and leaves the others; pressed twice it is done once', async () => {
    const hat = await product('T-HAT')
    const made = await ok('writer', 'POST', '/sales/first-price', price(hat, '30'), 201)
    expect(await ok('second', 'POST', `/sales/first-price/${made.entryId}/take-back`)).toEqual({ undone: true, took: 0 })
    expect(await found(hat)).toBeNull()
    expect(await found(jacket)).toBe('480')
    // Typed again, another price: in force again.
    await ok('writer', 'POST', '/sales/first-price', price(hat, '33'), 201)
    expect(await found(hat)).toBe('33')
    const backs = await admin(`SELECT before FROM "AuditLog" WHERE action = 'priceLists.firstPriceBack'`)
    expect(backs.length).toBeGreaterThan(0)
  })

  it('is over after ten minutes, and no hand takes a price of a version in force away after that', async () => {
    const belt = await product('T-BELT')
    const made = await ok('writer', 'POST', '/sales/first-price', price(belt, '20'), 201)
    await admin(`ALTER TABLE "PriceListEntry" DISABLE TRIGGER USER`)
    await admin(`UPDATE "PriceListEntry" SET "createdAt" = now() - interval '11 minutes' WHERE "styleId" = $1`, [belt])
    await admin(`ALTER TABLE "PriceListEntry" ENABLE TRIGGER USER`)
    expect(await no('writer', undefined, 409, `/sales/first-price/${made.entryId}/take-back`)).toBe('refusal/TOO_LATE')
    expect(await found(belt)).toBe('20')
    await admin(`ALTER TABLE "PriceListEntry" DISABLE TRIGGER USER`)
    await admin(`UPDATE "PriceListEntry" SET "createdAt" = now() - interval '16 minutes' WHERE "styleId" = $1`, [belt])
    await admin(`ALTER TABLE "PriceListEntry" ENABLE TRIGGER USER`)
    await expect(admin(`DELETE FROM "PriceListEntry" WHERE id = $1`, [made.entryId])).rejects.toThrow(/its prices are fixed/)
  })

  it('a next version that copied the price since: it is changed there, whatever the clock says; a price that was there before holds nothing up', async () => {
    const { version: draft } = await admin(`SELECT v.id, v.version FROM "PriceListVersion" v JOIN "PriceList" l ON l.id = v."listId" WHERE l."companyId" = $1 AND l.kind = 'BASE' AND v.status = 'DRAFT'`, [companyA]).then(([row]) => ({ version: row! }))
    const [list] = await listsOf()
    const coat = await product('T-COAT')
    // The draft prices the coat already: that price is somebody's, stays, and the way back does not wait for it.
    await ok('writer', 'PUT', `/sales/price-lists/${list!.id}/versions/${draft.id}/entries`, { version: draft.version, entries: [{ styleId: coat, colourwayId: null, unitPrice: '610' }] })
    const beside = await ok('writer', 'POST', '/sales/first-price', price(coat, '600'), 201)
    await ok('writer', 'POST', `/sales/first-price/${beside.entryId}/take-back`)
    expect((await entriesOf(list!.id)).filter((row) => row.styleId === coat).map((row) => row.status)).toEqual(['DRAFT'])
    // The draft goes, the price is typed, the next version copies it: begun a moment before, by its clock.
    const now = (await ok('writer', 'GET', `/sales/price-lists/${list!.id}`)).list.versions.find((row: Json) => row.id === draft.id)
    expect((await app.inject({ method: 'DELETE', url: `/sales/price-lists/${list!.id}/versions/${draft.id}?version=${now.version}`, headers: { 'x-test-session': 'writer' } })).statusCode).toBe(200)
    const made = await ok('writer', 'POST', '/sales/first-price', price(coat, '600'), 201)
    const next = await ok('writer', 'POST', `/sales/price-lists/${list!.id}/versions`, {}, 201)
    await admin(`ALTER TABLE "PriceListVersion" DISABLE TRIGGER USER`)
    await admin(`UPDATE "PriceListVersion" SET "createdAt" = now() - interval '1 hour' WHERE id = $1`, [next.version.id])
    await admin(`ALTER TABLE "PriceListVersion" ENABLE TRIGGER USER`)
    expect(await no('writer', undefined, 409, `/sales/first-price/${made.entryId}/take-back`)).toBe('refusal/MOVED_ON')
    expect(await found(coat)).toBe('600')
  })

  it('a price of a season that is over holds nothing up: the wrong price goes again', async () => {
    const [list] = await listsOf()
    const bag = await product('T-BAG')
    const ended = newId()
    for (const table of ['PriceListVersion', 'PriceListEntry']) await admin(`ALTER TABLE "${table}" DISABLE TRIGGER USER`)
    await admin(`INSERT INTO "PriceListVersion" (id, "tenantId", "listId", revision, status, "validFrom", "validTo", "activatedAt", "activatedById") VALUES ($1, $2, $3, 99, 'ACTIVE', $4, $5, now(), $6)`, [ended, tenant, list!.id, addDays(TODAY, -60), addDays(TODAY, -1), newId()])
    await admin(`INSERT INTO "PriceListEntry" (id, "tenantId", "versionId", "styleId", "unitPrice") VALUES ($1, $2, $3, $4, 50)`, [newId(), tenant, ended, bag])
    for (const table of ['PriceListVersion', 'PriceListEntry']) await admin(`ALTER TABLE "${table}" ENABLE TRIGGER USER`)
    const made = await ok('writer', 'POST', '/sales/first-price', price(bag, '5'), 201)
    expect(await found(bag)).toBe('5')
    expect(await ok('writer', 'POST', `/sales/first-price/${made.entryId}/take-back`)).toEqual({ undone: true, took: 0 })
    expect(await found(bag)).toBeNull()
    expect((await entriesOf(list!.id)).filter((row) => row.styleId === bag).map((row) => row.versionId)).toEqual([ended])
  })

  it('leaves the price of a draft that got quantity steps', async () => {
    const [list] = await listsOf()
    const scarf = await product('T-TOOK')
    const made = await ok('writer', 'POST', '/sales/first-price', price(scarf, '41.5'), 201)
    // The next version is written already and has the price too: somebody gives it a step there.
    const inDraft = (await admin(`SELECT e.id, e."versionId" FROM "PriceListEntry" e JOIN "PriceListVersion" v ON v.id = e."versionId" WHERE v."listId" = $1 AND v.status = 'DRAFT' AND e."styleId" = $2`, [list!.id, scarf]))[0]!
    await admin(`ALTER TABLE "PriceBreak" DISABLE TRIGGER USER`)
    await admin(`INSERT INTO "PriceBreak" (id, "tenantId", "versionId", "entryId", "minQuantity", "unitPrice") VALUES ($1, $2, $3, $4, 50, 39)`, [newId(), tenant, inDraft.versionId, inDraft.id])
    await admin(`ALTER TABLE "PriceBreak" ENABLE TRIGGER USER`)
    expect(await ok('writer', 'POST', `/sales/first-price/${made.entryId}/take-back`)).toEqual({ undone: true, took: 0 })
    expect((await entriesOf(list!.id)).filter((row) => row.styleId === scarf).map((row) => row.status)).toEqual(['DRAFT'])
    expect(await found(scarf)).toBeNull()
  })

  it('never takes away a price that this window did not write', async () => {
    const [list] = await listsOf()
    const [typed] = await admin(`SELECT e.id FROM "PriceListEntry" e JOIN "PriceListVersion" v ON v.id = e."versionId" WHERE v."listId" = $1 AND v.revision = 2 LIMIT 1`, [list!.id])
    await no('writer', undefined, 404, `/sales/first-price/${typed!.id}/take-back`)
  })
})

describe('the database keeps what is in force', () => {
  it('takes only a product the version has no price for, and changes none', async () => {
    const [list] = await listsOf()
    const [version] = await admin(`SELECT id FROM "PriceListVersion" WHERE "listId" = $1 AND revision = 1`, [list!.id])
    const put = (columns: string, values: string, args: unknown[]) => admin(`INSERT INTO "PriceListEntry" (id, "tenantId", "versionId", "styleId", "unitPrice"${columns}) VALUES ($1, $2, $3, $4, 5${values})`, [newId(), tenant, version!.id, ...args])
    await expect(put('', '', [jacket])).rejects.toThrow(/its other prices are fixed/)
    await expect(put(', "colourwayId"', ', $5', [jacket, seedId('product:colourway:JKT-01:BLK')])).rejects.toThrow(/its other prices are fixed/)
    await expect(put(', "validFrom"', ', $5', [await product('T-DATED'), TODAY])).rejects.toThrow(/its other prices are fixed/)
    await expect(admin(`UPDATE "PriceListEntry" SET "unitPrice" = 1 WHERE "versionId" = $1 AND "styleId" = $2`, [version!.id, jacket])).rejects.toThrow(/its prices are fixed/)
  })
})

describe('for one customer', () => {
  it('gets a list of their own that falls back to the standard one; nobody else pays that price', async () => {
    const boot = await product('T-BOOT')
    const made = await ok('writer', 'POST', '/sales/first-price', price(boot, '210', { partyId: P4 }), 201)
    expect(await found(boot, P4)).toBe('210')
    expect(await found(boot, P1)).toBeNull()
    expect(await found(boot)).toBeNull()
    // The standard price still reaches them.
    expect(await found(jacket, P4)).toBe('480')
    const [standard] = await listsOf()
    expect((await listsOf()).find((list) => list.id === made.list.id)).toMatchObject({ kind: 'CUSTOMER', baseListId: standard!.id })
    expect(await admin(`SELECT "validTo" FROM "PartyPriceListAssignment" WHERE "partyId" = $1`, [P4])).toEqual([{ validTo: null }])
    // A second product goes into the same list; a price for every customer beside it is another one.
    const lace = await product('T-LACE')
    const again = await ok('writer', 'POST', '/sales/first-price', price(lace, '4', { partyId: P4 }), 201)
    expect(again.list.id).toBe(made.list.id)
    await ok('writer', 'POST', '/sales/first-price', price(boot, '250'), 201)
    expect(await found(boot, P4)).toBe('210')
    expect(await found(boot, P1)).toBe('250')
    expect((await look(`&styleId=${boot}&partyId=${P4}`)).customer).toMatchObject({ no: 'PRICED', price: '210' })
    expect(await no('writer', price(boot, '1', { partyId: P4 }))).toBe('refusal/PRICED')
  })

  it('a customer first, then every customer: the standard list is there for both', async () => {
    const id = async (code: string) => product(code)
    const [glove, sock] = [await id('T-GLOVE'), await id('T-SOCK')]
    await admin(`UPDATE "Party" SET currency = 'EUR' WHERE id = $1`, [P1])
    // Company B has no list yet.
    expect(await listsOf(companyB)).toEqual([])
    await ok('writer', 'POST', '/sales/first-price', { companyId: companyB, styleId: glove, unitPrice: '70', partyId: P1 }, 201)
    expect((await listsOf(companyB)).map((list) => list.kind).sort()).toEqual(['BASE', 'CUSTOMER'])
    expect(await found(glove, null, TODAY, companyB)).toBeNull()
    await ok('writer', 'POST', '/sales/first-price', { companyId: companyB, styleId: sock, unitPrice: '9' }, 201)
    expect(await found(sock, P1, TODAY, companyB)).toBe('9')
    expect(await found(glove, P1, TODAY, companyB)).toBe('70')
    expect((await listsOf(companyB)).length).toBe(2)
  })

  it('a customer of two companies gets a price of their own at each: in their terms there, the same on the portal', async () => {
    const [who, cap, belt] = [await customer('T-TWO'), await product('T-CAP'), await product('T-STRAP')]
    const atA = await ok('writer', 'POST', '/sales/first-price', price(cap, '25', { partyId: who }), 201)
    // At company B their list prices nothing: every product is without a price of theirs there.
    const seen = await ok('writer', 'GET', `/sales/first-price?companyId=${companyB}&styleId=${cap}&partyId=${who}`)
    expect(seen.customer).toMatchObject({ no: null, may: true })
    expect((await ok('writer', 'GET', `/sales/first-price?companyId=${companyB}&partyId=${who}`)).products.map((row: Json) => row.id)).toContain(cap)
    const atB = await ok('writer', 'POST', '/sales/first-price', { companyId: companyB, styleId: cap, unitPrice: '29', partyId: who }, 201)
    expect(atB.list.id).not.toBe(atA.list.id)
    for (const [company, amount] of [[companyA, '25'], [companyB, '29']] as const) {
      expect(await found(cap, who, TODAY, company)).toBe(amount)
      expect(await portalPrice(cap, who, company)).toBe(amount)
    }
    // A second product goes into the same list; the terms they have there stay what they are.
    await admin(`UPDATE "PartyCompanyTerms" SET "poNumberRequired" = true WHERE "partyId" = $1 AND "companyId" = $2`, [who, companyB]).catch(() => undefined)
    expect((await ok('writer', 'POST', '/sales/first-price', { companyId: companyB, styleId: belt, unitPrice: '7', partyId: who }, 201)).list.id).toBe(atB.list.id)
    expect(await admin(`SELECT count(*)::int AS n FROM "PartyCompanyTerms" WHERE "partyId" = $1 AND "endedAt" IS NULL`, [who])).toEqual([{ n: 1 }])
  })

  it('a list that others fall back to is left to its own page; the day it is taken away, the customer gets a price of their own', async () => {
    const [who, cap] = [await customer('T-SHARES'), await product('T-VISOR')]
    const { list } = await ok('writer', 'POST', '/sales/price-lists', { companyId: companyA, code: 'T-SHARED', name: 'Demo shared', kind: 'CUSTOMER', currency: 'EUR' }, 201)
    await ok('writer', 'POST', '/sales/price-lists', { companyId: companyA, code: 'T-BELOW', name: 'Demo below', kind: 'CUSTOMER', currency: 'EUR', baseListId: list.id }, 201)
    await ok('writer', 'POST', `/sales/price-lists/${list.id}/customers`, { partyIds: [who] })
    expect(await no('writer', price(cap, '5', { partyId: who }))).toBe('refusal/OTHER_LIST')
    await ok('writer', 'POST', `/sales/price-lists/${list.id}/customers/remove`, { partyIds: [who] })
    expect((await look(`&styleId=${cap}&partyId=${who}`)).customer).toMatchObject({ no: null, price: null, may: true })
    const made = await ok('writer', 'POST', '/sales/first-price', price(cap, '5', { partyId: who }), 201)
    expect(made.list.id).not.toBe(list.id)
    // Today, in an order and on the portal: in their terms with this company, for their history keeps one list a day.
    expect([await found(cap, who), await portalPrice(cap, who)]).toEqual(['5', '5'])
    expect((await listsOf()).filter((row) => row.name === 'Demo T-SHARES')).toHaveLength(1)
    // The list's own page names them, counts them, and is not put away while they have it.
    const page = async (listId: string) => (await ok('writer', 'GET', `/sales/price-lists/${listId}`)).list as Json
    const own = await page(made.list.id)
    expect(own).toMatchObject({ customers: [{ id: who, from: null, atCompanies: [{ id: companyA }] }] })
    expect((await ok('writer', 'GET', `/sales/price-lists?companyId=${companyA}`)).lists.find((row: Json) => row.id === made.list.id)).toMatchObject({ customers: 1 })
    expect((await call('writer', 'POST', `/sales/price-lists/${made.list.id}/archive`, { version: own.version })).statusCode).toBe(409)
    // Taken away there, they have none again; twice says so.
    await ok('writer', 'POST', `/sales/price-lists/${made.list.id}/customers/remove`, { partyIds: [who] })
    expect((await page(made.list.id)).customers).toEqual([])
    expect(await found(cap, who)).toBeNull()
    expect((await call('writer', 'POST', `/sales/price-lists/${made.list.id}/customers/remove`, { partyIds: [who] })).statusCode).toBe(400)
  })

  it('a list given on its own page wins over the one their terms name, and leaves their list of another company', async () => {
    const [who, cap] = [await customer('T-WINS'), await product('T-GOGGLE')]
    const atA = await ok('writer', 'POST', '/sales/first-price', price(cap, '9', { partyId: who }), 201)
    await ok('writer', 'POST', '/sales/first-price', { companyId: companyB, styleId: cap, unitPrice: '11', partyId: who }, 201)
    const { list } = await ok('writer', 'POST', '/sales/price-lists', { companyId: companyB, code: 'T-LATER', name: 'Demo later', kind: 'CUSTOMER', currency: 'EUR' }, 201)
    expect((await ok('writer', 'POST', `/sales/price-lists/${list.id}/customers`, { partyIds: [who] })).list.customers).toMatchObject([{ id: who, atCompanies: [{ id: companyB }] }])
    // The new list has no price for it yet; at the first company nothing moved.
    expect([await found(cap, who, TODAY, companyB), await found(cap, who)]).toEqual([null, '9'])
    expect((await ok('writer', 'GET', `/sales/price-lists/${atA.list.id}`)).list.customers).toMatchObject([{ id: who, atCompanies: [] }])
    // Given again nothing changes.
    await ok('writer', 'POST', `/sales/price-lists/${list.id}/customers`, { partyIds: [who] })
    expect(await admin(`SELECT count(*)::int AS n FROM "PartyCompanyTerms" WHERE "partyId" = $1 AND "endedAt" IS NULL AND "priceListId" = $2`, [who, list.id])).toEqual([{ n: 1 }])
    // Not for a day to come, in the terms as little as in their history.
    const { list: next } = await ok('writer', 'POST', '/sales/price-lists', { companyId: companyB, code: 'T-NEXT', name: 'Demo next', kind: 'CUSTOMER', currency: 'EUR' }, 201)
    const later = await call('writer', 'POST', `/sales/price-lists/${next.id}/customers`, { partyIds: [who], validFrom: addDays(TODAY, 30) })
    expect([later.statusCode, later.json().error.issues[0].path]).toEqual([400, 'body/validFrom'])
  })

  it('a list of every company, in the terms of a customer with one of them: a person of another company reads neither the customer nor the count', async () => {
    const [who, cap] = [await customer('T-AT-B'), await product('T-GAITER')]
    await ok('writer', 'POST', '/sales/first-price', price(cap, '9', { partyId: who }), 201)
    await ok('writer', 'POST', '/sales/first-price', { companyId: companyB, styleId: cap, unitPrice: '29', partyId: who }, 201)
    const { list } = await ok('writer', 'POST', '/sales/price-lists', { companyId: null, code: 'T-ALL-B', name: 'Demo everywhere, by terms', kind: 'CUSTOMER', currency: 'EUR' }, 201)
    await admin(`UPDATE "PartyCompanyTerms" SET "priceListId" = $2 WHERE "partyId" = $1 AND "companyId" = $3 AND "endedAt" IS NULL`, [who, list.id, companyB])
    SESSIONS.onlyA = office(WRITER, [companyA])
    const seen = async (session: string) => [(await ok(session, 'GET', `/sales/price-lists/${list.id}`)).list.customers.map((row: Json) => row.atCompanies.map((at: Json) => at.id)), (await ok(session, 'GET', '/sales/price-lists')).lists.find((row: Json) => row.id === list.id).customers]
    expect(await seen('writer')).toEqual([[[companyB]], 1])
    expect(await seen('onlyA')).toEqual([[], 0])
  })

  it('a list of every company leaves the one in their terms with a company, and its page names that company', async () => {
    const [who, cap] = [await customer('T-GROUPWIDE'), await product('T-SNOOD')]
    await ok('writer', 'POST', '/sales/first-price', price(cap, '9', { partyId: who }), 201)
    await ok('writer', 'POST', '/sales/first-price', { companyId: companyB, styleId: cap, unitPrice: '29', partyId: who }, 201)
    await admin(`UPDATE "Party" SET "priceListId" = NULL WHERE id = $1`, [who])
    await admin(`ALTER TABLE "PartyPriceListAssignment" DISABLE TRIGGER USER`)
    await admin(`DELETE FROM "PartyPriceListAssignment" WHERE "partyId" = $1`, [who])
    await admin(`ALTER TABLE "PartyPriceListAssignment" ENABLE TRIGGER USER`)
    const { list } = await ok('writer', 'POST', '/sales/price-lists', { companyId: null, code: 'T-ALL', name: 'Demo everywhere', kind: 'CUSTOMER', currency: 'EUR' }, 201)
    expect((await ok('writer', 'POST', `/sales/price-lists/${list.id}/customers`, { partyIds: [who] })).list.customers).toMatchObject([{ id: who, atCompanies: [], notAt: [{ id: companyB }] }])
    expect(await found(cap, who, TODAY, companyB)).toBe('29')
    // Taken off again it goes from everywhere else, and the one at the company stays still.
    expect((await ok('writer', 'POST', `/sales/price-lists/${list.id}/customers/remove`, { partyIds: [who] })).list.customers).toEqual([])
    expect(await found(cap, who, TODAY, companyB)).toBe('29')
  })

  it('a list of one company given to a customer who has one of every company holds with that company alone; taken away, the first holds again', async () => {
    const [who, cap] = [await customer('T-EVERYWHERE'), await product('T-EVERYWHERE-CAP')]
    const given = async (code: string, companyId: string | null) => {
      const { list } = await ok('writer', 'POST', '/sales/price-lists', { companyId, code, name: `Demo ${code}`, kind: 'CUSTOMER', currency: 'EUR' }, 201)
      return { id: list.id as string, page: (await ok('writer', 'POST', `/sales/price-lists/${list.id}/customers`, { partyIds: [who] })).list as Json }
    }
    const wide = await given('T-WIDE', null)
    await ok('writer', 'POST', '/sales/first-price', price(cap, '9', { partyId: who }), 201)
    expect([await found(cap, who), await found(cap, who, TODAY, companyB)]).toEqual(['9', '9'])

    const atB = await given('T-ONLY-B', companyB)
    expect(atB.page.customers).toMatchObject([{ id: who, atCompanies: [{ id: companyB }] }])
    // The new list has no price for it yet; with the first company nothing moved, and the page of the wide list says where it does not hold.
    expect([await found(cap, who), await found(cap, who, TODAY, companyB)]).toEqual(['9', null])
    expect((await ok('writer', 'GET', `/sales/price-lists/${wide.id}`)).list.customers).toMatchObject([{ id: who, notAt: [{ id: companyB }] }])

    await ok('writer', 'POST', `/sales/price-lists/${atB.id}/customers/remove`, { partyIds: [who] })
    expect([await found(cap, who), await found(cap, who, TODAY, companyB)]).toEqual(['9', '9'])
    await ok('writer', 'POST', `/sales/price-lists/${wide.id}/customers/remove`, { partyIds: [who] })
  })

  it('one person takes a list away while another gives the next one: what the other gave stays, and the first is told', async () => {
    const [who, cap] = [await customer('T-CROSS'), await product('T-CROSSED')]
    await ok('writer', 'POST', '/sales/first-price', price(cap, '9', { partyId: who }), 201)
    const mine = await ok('writer', 'POST', '/sales/first-price', { companyId: companyB, styleId: cap, unitPrice: '11', partyId: who }, 201)
    const { list: next } = await ok('writer', 'POST', '/sales/price-lists', { companyId: companyB, code: 'T-CROSS-NEXT', name: 'Demo crossed', kind: 'CUSTOMER', currency: 'EUR' }, 201)
    await admin('BEGIN')
    let press: ReturnType<typeof call>
    try {
      // The other one holds the customer, as every such press does, and gives the next list in their terms.
      await admin('SELECT id FROM "Party" WHERE id = $1 FOR UPDATE', [who])
      press = call('writer', 'POST', `/sales/price-lists/${mine.list.id}/customers/remove`, { partyIds: [who] })
      void press.then(() => undefined)
      for (let look = 0; look < 200 && (await admin<{ n: number }>('SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted'))[0]!.n === 0; look += 1) await new Promise((resolve) => setTimeout(resolve, 10))
      await admin(`UPDATE "PartyCompanyTerms" SET "priceListId" = $3, version = version + 1 WHERE "partyId" = $1 AND "companyId" = $2 AND "endedAt" IS NULL`, [who, companyB, next.id])
    } finally {
      await admin('COMMIT')
    }
    expect((await press!).statusCode).toBe(400)
    expect(await admin(`SELECT "priceListId" AS list FROM "PartyCompanyTerms" WHERE "partyId" = $1 AND "companyId" = $2 AND "endedAt" IS NULL`, [who, companyB])).toEqual([{ list: next.id }])
  })
})

describe('who finds it, and who has a price of their own', () => {
  it('a draft is found by nobody, whatever it costs: the answer is the catalogue’s own', async () => {
    const code = 'T-FOUND'
    const style = await product(code)
    const finds = async () => ({ said: (await look(`&styleId=${style}`)).product.found, catalogue: await asOffice(async (client) => (await readCatalogue(client, { companyId: companyA, partyId: P4, day: TODAY })).styles.has(style)) })
    await admin(`UPDATE "Style" SET status = 'DRAFT' WHERE id = $1`, [style])
    await ok('writer', 'POST', '/sales/first-price', price(style, '39.90'), 201)
    expect(await finds()).toEqual({ said: 'DRAFT', catalogue: false })
    await admin(`UPDATE "Style" SET status = 'ACTIVE' WHERE id = $1`, [style])
    expect(await finds()).toEqual({ said: 'NO_SIZES', catalogue: false })
    // A colour with one size.
    const copy = async (table: string, own: Record<string, string>, from: string, args: unknown[]) => {
      const skip = Object.keys(own)
      const columns = (await admin<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_name = '${table}' AND is_generated = 'NEVER'`)).map((row) => row.column_name).filter((name) => !skip.includes(name)).map((name) => `"${name}"`).join(', ')
      await admin(`ALTER TABLE "${table}" DISABLE TRIGGER USER`)
      await admin(`INSERT INTO "${table}" (${skip.map((name) => `"${name}"`).join(', ')}, ${columns}) SELECT ${Object.values(own).join(', ')}, ${columns} FROM "${table}" WHERE ${from} LIMIT 1`, args)
      await admin(`ALTER TABLE "${table}" ENABLE TRIGGER USER`)
    }
    const colour = newId()
    const BLK = seedId('product:colourway:JKT-01:BLK')
    await copy('Colourway', { id: '$1', styleId: '$2' }, 'id = $3', [colour, style, BLK])
    const unique = (await admin<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_name = 'Variant' AND column_name IN ('sku', 'gtin', 'ean')`)).map((row) => row.column_name)
    await copy('Variant', { id: '$1', styleId: '$2', colourwayId: '$3', ...Object.fromEntries(unique.map((name) => [name, name === 'sku' ? `'T-FOUND-1'` : 'NULL'])) }, `"colourwayId" = $4 AND status = 'ACTIVE'`, [newId(), style, colour, BLK])
    expect(await finds()).toEqual({ said: 'YES', catalogue: true })
  })

  it('for one customer: the products with no price of theirs, the ones with a price for every customer too', async () => {
    const [cape, own] = [await product('T-CAPE'), await product('T-THEIRS')]
    await admin(`UPDATE "Style" SET "brandPartyId" = $2 WHERE id = $1`, [own, P1])
    await ok('writer', 'POST', '/sales/first-price', price(cape, '70'), 201)
    const offered = async (partyId?: string) => (await look(partyId ? `&partyId=${partyId}` : '')).products.map((row: Json) => row.id as string)
    expect(await offered()).not.toContain(cape)
    expect(await offered(P4)).toContain(cape)
    // What is made for another brand is not theirs to buy.
    expect([(await offered(P4)).includes(own), (await offered(P1)).includes(own)]).toEqual([false, true])
    await ok('writer', 'POST', '/sales/first-price', price(cape, '61', { partyId: P4 }), 201)
    expect(await offered(P4)).not.toContain(cape)
    expect([await found(cape, P4), await found(cape)]).toEqual(['61', '70'])
    const seen = await look(`&styleId=${cape}`)
    expect(seen).toMatchObject({ everyone: { no: 'PRICED', price: '70' }, own: [{ id: P4, price: '61' }], ownMore: 0 })
    // Who keeps another customer alone reads nothing of this one.
    SESSIONS.onlyP3 = office(WRITER, 'all', [P3])
    expect((await look(`&styleId=${cape}`, 'onlyP3')).own).toEqual([])
  })
})

describe('for every customer, but not for all', () => {
  it('says how many customers have a list of their own that never reads this price', async () => {
    const mitt = await product('T-MITT')
    const before = (await look(`&styleId=${mitt}`)).notReached
    // The list this window made for a customer falls back to the standard one: they get the price.
    expect(before).toBe(0)
    const { list } = await ok('writer', 'POST', '/sales/price-lists', { companyId: companyA, code: 'T-ALONE', name: 'Demo alone', kind: 'CUSTOMER', currency: 'EUR' }, 201)
    await ok('writer', 'POST', `/sales/price-lists/${list.id}/customers`, { partyIds: [P3] })
    expect((await look(`&styleId=${mitt}`)).notReached).toBe(1)
    await ok('writer', 'POST', '/sales/first-price', price(mitt, '80'), 201)
    expect([await found(mitt), await found(mitt, P4), await found(mitt, P3)]).toEqual(['80', '80', null])
    await ok('writer', 'POST', `/sales/price-lists/${list.id}/customers/remove`, { partyIds: [P3] })
    expect([await found(mitt, P3), (await look(`&styleId=${mitt}`)).notReached]).toEqual(['80', 0])
    // A product of one brand asks that brand alone.
    await admin(`UPDATE "Style" SET "brandPartyId" = $2 WHERE id = $1`, [mitt, P1])
    expect((await look(`&styleId=${mitt}`)).notReached).toBe(0)
  })
})

describe('who may', () => {
  it('asks what writing a price asks today, and nobody without the price right sees one', async () => {
    const tie = await product('T-TIE')
    await no('noPrice', price(tie, '10'), 403)
    expect((await call('noPrice', 'GET', `/sales/first-price?companyId=${companyA}&styleId=${jacket}`)).statusCode).toBe(403)
    await no('reader', price(tie, '10'), 403)
    expect((await look(`&styleId=${jacket}`, 'reader')).may).toEqual({ everyone: false, customer: false })
    await no('onlyB', price(tie, '10'), 403)
    expect((await call('onlyB', 'GET', `/sales/first-price?companyId=${companyA}&styleId=${jacket}`)).statusCode).toBe(403)
    // Who keeps one customer writes no price for every customer, and none for another one.
    await no('onlyOne', price(tie, '10'), 403)
    await no('onlyOne', price(tie, '10', { partyId: P1 }), 404)
    expect((await look(`&styleId=${tie}`, 'onlyOne')).may).toEqual({ everyone: false, customer: true })
    await ok('onlyOne', 'POST', '/sales/first-price', price(tie, '10', { partyId: P4 }), 201)
    expect(await found(tie, P4)).toBe('10')
    expect(await found(tie)).toBeNull()
  })

  it('giving a customer a list of their own is a change of the customer', async () => {
    const pin = await product('T-PIN')
    const refusedFor = await call('noCustomers', 'POST', '/sales/first-price', price(pin, '3', { partyId: await customer('T-NEW') }))
    expect(refusedFor.statusCode, refusedFor.body).toBe(403)
    // The customer that has one needs no such change.
    await ok('noCustomers', 'POST', '/sales/first-price', price(pin, '3', { partyId: P4 }), 201)
  })
})

describe('two people at the same moment', () => {
  it('the same product: one price stands, the other person is told', async () => {
    const scarf = await product('T-SCARF')
    const answers = await Promise.all([call('writer', 'POST', '/sales/first-price', price(scarf, '40')), call('second', 'POST', '/sales/first-price', price(scarf, '45'))])
    expect(answers.map((answer) => answer.statusCode).sort()).toEqual([201, 409])
    const [list] = await listsOf()
    const rows = (await entriesOf(list!.id)).filter((row) => row.styleId === scarf && row.revision === 1)
    expect(rows.length).toBe(1)
  })

  it('two products into a company with no list: one standard list, both prices', async () => {
    // A company with nothing: its lists are put away.
    await admin(`ALTER TABLE "PriceList" DISABLE TRIGGER USER`)
    await admin(`UPDATE "PriceList" SET status = 'ARCHIVED' WHERE "companyId" = $1`, [companyB])
    await admin(`ALTER TABLE "PriceList" ENABLE TRIGGER USER`)
    const [one, two] = [await product('T-ONE'), await product('T-TWO')]
    const answers = await Promise.all([one, two].map((styleId, at) => call(at === 0 ? 'writer' : 'second', 'POST', '/sales/first-price', { companyId: companyB, styleId, unitPrice: '12' })))
    expect(answers.map((answer) => answer.statusCode), answers.map((answer) => answer.body).join(' ')).toEqual([201, 201])
    expect(await admin(`SELECT count(*)::int AS n FROM "PriceList" WHERE "companyId" = $1 AND kind = 'BASE' AND status = 'ACTIVE'`, [companyB])).toEqual([{ n: 1 }])
    expect([await found(one!, null, TODAY, companyB), await found(two!, null, TODAY, companyB)]).toEqual(['12', '12'])
  })

  it('the same press sent twice writes once', async () => {
    const zip = await product('T-ZIP')
    const key = newId()
    const [a, b] = [await call('writer', 'POST', '/sales/first-price', price(zip, '2'), key), await call('writer', 'POST', '/sales/first-price', price(zip, '2'), key)]
    expect([a.statusCode, b.statusCode]).toEqual([201, 201])
    expect(a.json()).toEqual(b.json())
  })
})

describe('a list that is somebody’s work', () => {
  it('a written list that does not hold yet is not put in force by a price of another product', async () => {
    await admin(`ALTER TABLE "PriceList" DISABLE TRIGGER USER`)
    await admin(`UPDATE "PriceList" SET status = 'ARCHIVED' WHERE "companyId" = $1`, [companyB])
    await admin(`ALTER TABLE "PriceList" ENABLE TRIGGER USER`)
    const [mine, other] = [await product('T-DRAFT'), await product('T-OTHER')]
    const { list } = await ok('writer', 'POST', '/sales/price-lists', { companyId: companyB, code: 'T-WRITTEN', name: 'Demo written', kind: 'BASE', currency: 'EUR' }, 201)
    const draft = list.versions[0]
    // Empty, but somebody planned its last day: theirs to begin, and that day is never lost.
    await ok('writer', 'PATCH', `/sales/price-lists/${list.id}/versions/${draft.id}`, { version: draft.version, validTo: addDays(TODAY, 20) })
    expect(await no('writer', { companyId: companyB, styleId: mine, unitPrice: '8' })).toBe('refusal/WRITTEN')
    await ok('writer', 'PATCH', `/sales/price-lists/${list.id}/versions/${draft.id}`, { version: draft.version + 1, validTo: null })
    // Empty and with no day: it is begun with this price.
    const begun = await ok('writer', 'POST', '/sales/first-price', { companyId: companyB, styleId: mine, unitPrice: '8' }, 201)
    expect(begun.list.id).toBe(list.id)
    expect((await entriesOf(list.id)).map((row) => [row.versionId, row.status])).toEqual([[draft.id, 'ACTIVE']])

    await admin(`ALTER TABLE "PriceList" DISABLE TRIGGER USER`)
    await admin(`UPDATE "PriceList" SET status = 'ARCHIVED' WHERE id = $1`, [list.id])
    await admin(`ALTER TABLE "PriceList" ENABLE TRIGGER USER`)
    const second = (await ok('writer', 'POST', '/sales/price-lists', { companyId: companyB, code: 'T-WRITTEN-2', name: 'Demo written two', kind: 'BASE', currency: 'EUR' }, 201)).list
    await ok('writer', 'PUT', `/sales/price-lists/${second.id}/versions/${second.versions[0].id}/entries`, { version: second.versions[0].version, entries: [{ styleId: other, colourwayId: null, unitPrice: '6' }] })
    expect(await no('writer', { companyId: companyB, styleId: mine, unitPrice: '8' })).toBe('refusal/WRITTEN')
    const seen = await ok('writer', 'GET', `/sales/first-price?companyId=${companyB}&styleId=${mine}`)
    expect(seen.everyone).toMatchObject({ no: 'WRITTEN', list: { id: second.id } })
    expect(await found(other, null, TODAY, companyB)).toBeNull()
  })

  it('the database itself takes no price into a version whose days are over', async () => {
    const [one, two] = [await product('T-OVER'), await product('T-OPEN')]
    const { list } = await ok('writer', 'POST', '/sales/price-lists', { companyId: companyA, code: 'T-ENDED', name: 'Demo ended', kind: 'CUSTOMER', currency: 'EUR' }, 201)
    const days = (await admin(`SELECT to_char((now() AT TIME ZONE 'Europe/Rome')::date - 40, 'YYYY-MM-DD') AS first, to_char((now() AT TIME ZONE 'Europe/Rome')::date - 1, 'YYYY-MM-DD') AS yesterday, to_char((now() AT TIME ZONE 'Europe/Rome')::date, 'YYYY-MM-DD') AS today`))[0]!
    const version = newId()
    /** As it stands after its season: no command writes one back in time. */
    const stands = async (validTo: string | null): Promise<void> => {
      await admin(`ALTER TABLE "PriceListVersion" DISABLE TRIGGER USER`)
      await admin(`INSERT INTO "PriceListVersion" (id, "tenantId", "listId", revision, status, "validFrom", "validTo", "updatedAt") VALUES ($1, $2, $3, 2, 'ACTIVE', $4, $5, now()) ON CONFLICT (id) DO UPDATE SET "validTo" = EXCLUDED."validTo"`, [version, tenant, list.id, days.first, validTo])
      await admin(`ALTER TABLE "PriceListVersion" ENABLE TRIGGER USER`)
    }
    const write = (styleId: string) => admin(`INSERT INTO "PriceListEntry" (id, "tenantId", "versionId", "styleId", "unitPrice", "updatedAt") VALUES ($1, $2, $3, $4, 12, now())`, [newId(), tenant, version, styleId])
    await stands(days.yesterday)
    await expect(write(one)).rejects.toThrow(/ended on .*; no price goes into it any more/)
    // Its last day is still a day of its own.
    await stands(days.today)
    await write(one)
    await stands(null)
    await write(two)
  })

})
