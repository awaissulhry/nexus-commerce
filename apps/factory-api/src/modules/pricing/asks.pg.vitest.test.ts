import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedPricing } from '../../../../../packages/factory-db/seed/pricing'
import { seed as seedAgreedPrices, type AgreedPricesSeed } from '../../../../../packages/factory-db/seed/agreed-prices'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../core/app'
import { testAuthenticator, type SessionContext } from '../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { stepWords } from './asks'
import { readableText } from '../../testing/readable'

/**
 * owr-s4-1 step 1.4 on the local stack with the app's real routes: GET /pricing/agreed/asks (one customer's open price asks) and the
 * "n prices asked" of Before an order (GET /sales/before-order/counts priceAsks). The agreed prices seed: P1's buyer asks a price for
 * SEED-JKT-02 in Cowhide from 101 pieces, wishing 330.00 (OPEN). Customer B = P3 (SEED-C2) gets an open ask of its own (put in place
 * with the guards off: P3 has no portal person in these seeds).
 *
 *   the open asks of the customer only (product + leather, names, the step in figures, the wish, when); an answered ask is gone ·
 *   another customer's asks never (a person limited to P3 gets P1 as "Customer not found.") · no price grain (Sales) → 403 in words ·
 *   the count of Before an order equals the list for a price holder, and is null for Sales.
 *
 * Every name and price is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/pricing/asks`. Written, not run (Owner
 * rule: checks at the end).
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let seeded: AgreedPricesSeed
let p3Ask: string

const NS = 'owr-s4-1-asks'
const sid = (key: string): string => seedUuid(NS, key)
const tenant = sid('tenant')
const owner = sid('actor')
const P1 = sid('party:P1')
const P3 = sid('party:P3')

const grantsOf = (role: string, parties: Grant['parties'] = 'all'): Grant[] => {
  const template = templateOf(role)!
  return [{ permissions: [...template.permissions, ...template.grains.map((grain) => grainPermission(grain) as Permission)], companies: 'all', sites: 'all', parties }]
}
const SESSIONS: Record<string, () => SessionContext> = {
  owner: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: grantsOf('owner') }),
  // The real Sales template: pricelists.view without the price grain.
  sales: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: grantsOf('sales') }),
  // Every right, customer P3 only.
  onlyP3: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: grantsOf('owner', [P3]) }),
}

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await db.admin.query(sql, values)).rows as R[]
const get = (session: string, url: string) => app.inject({ method: 'GET', url, headers: { 'x-test-session': session } })
async function ok(session: string, url: string): Promise<Json> {
  const response = await get(session, url)
  expect(response.statusCode, response.body).toBe(200)
  return response.json()
}

beforeAll(async () => {
  db = await migratedDatabase('owr_s4_1_asks')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: NS })
  await seedPricing({ db: database, namespace: NS })
  seeded = await seedAgreedPrices({ db: database, namespace: NS })
  // P3's own open ask (its own step), with the guards off: these seeds give P3 no portal person to ask it.
  const step = newId()
  p3Ask = newId()
  await admin(`INSERT INTO "AgreedPriceStep" (id, "tenantId", "partyId", year, "fromQty", seq, version, "createdById") VALUES ($1, $2, $3, $4, 1, 0, 1, $5)`, [step, tenant, P3, seeded.year, owner])
  await db.admin.query('BEGIN')
  try {
    await db.admin.query("SET LOCAL session_replication_role = 'replica'")
    await db.admin.query(`INSERT INTO "AgreedPriceAsk" (id, "tenantId", "partyId", year, "styleId", "stepId", wish, "askedById", "askedAt", state, version) VALUES ($1, $2, $3, $4, $5, $6, 777.00, $7, now(), 'OPEN', 1)`, [p3Ask, tenant, P3, seeded.year, seeded.styles.jkt01, step, owner])
    await db.admin.query('COMMIT')
  } catch (error) {
    await db.admin.query('ROLLBACK')
    throw error
  }
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null) },
  )
}, 300_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('a customer\'s price asks (owr-s4-1 step 1.4)', () => {
  it('lists the open asks of the customer only: product + leather, their names, the step in figures, the wish, when', async () => {
    const { asks } = await ok('owner', `/pricing/agreed/asks?partyId=${P1}`)
    expect(asks).toHaveLength(1)
    const [ask] = asks as Json[]
    // owr-s4-2: the step also as numbers beside its figures (the web words "101 and more"): from 101, the open last step (upTo null).
    expect(ask).toMatchObject({ id: seeded.askId, ref: { styleId: seeded.styles.jkt02, materialValueId: seeded.leather.cow }, material: 'Cowhide', step: '101+', from: 101, upTo: null, wish: '330' })
    expect(typeof ask!.product).toBe('string')
    expect(ask!.product.length).toBeGreaterThan(0)
    expect(Date.parse(ask!.at)).not.toBeNaN()
    expect(Object.keys(ask!).sort()).toEqual(['at', 'from', 'id', 'material', 'product', 'ref', 'step', 'upTo', 'wish'])
    // Customer B's ask is never in customer A's list (and the other way round).
    expect(JSON.stringify(asks)).not.toContain(p3Ask)
    const forB = await ok('owner', `/pricing/agreed/asks?partyId=${P3}`)
    expect((forB.asks as Json[]).map((entry) => entry.id)).toEqual([p3Ask])
  })

  it('says the step in figures', () => {
    expect(stepWords(1, 51)).toBe('1 – 50')
    expect(stepWords(51, 101)).toBe('51 – 100')
    expect(stepWords(101, null)).toBe('101+')
  })

  it('a person limited to another customer gets "Customer not found." (as an unknown id); without the price grain, 403 in words', async () => {
    const walled = await get('onlyP3', `/pricing/agreed/asks?partyId=${P1}`)
    const unknown = await get('onlyP3', `/pricing/agreed/asks?partyId=${newId()}`)
    expect([walled.statusCode, unknown.statusCode]).toEqual([404, 404])
    expect(walled.json().error.message).toBe('Customer not found.')
    expect(readableText(walled.json())).not.toContain('330')
    const sales = await get('sales', `/pricing/agreed/asks?partyId=${P1}`)
    expect(sales.statusCode, sales.body).toBe(403)
    expect(sales.json().error.message).toBe('Shown to people who see prices.')
    expect(readableText(sales.json())).not.toContain('330')
  })

  it('"n prices asked" of Before an order counts the same asks for a price holder, and is left out (null) for Sales', async () => {
    expect((await ok('owner', `/sales/before-order/counts?partyId=${P1}`)).priceAsks).toBe(1)
    expect((await ok('sales', `/sales/before-order/counts?partyId=${P1}`)).priceAsks).toBeNull()
  })

  // owr-s4-f3 (PRODUCTS row 14; design rec.js:245, :249): the agreed-price OFFERS that wait for the customer's yes — counted for a price
  // holder (the year in force or later), null for Sales (no price grain: never a 0); customer B's offers never count for P1, nor P1's for B.
  it('owr-s4-f3 — "n new prices wait for the customer to accept": the customer\'s own offers for a price holder, null for Sales', async () => {
    const offersOf = async (partyId: string) =>
      Number((await admin<{ n: string }>(`SELECT count(*)::text AS n FROM "AgreedPrice" WHERE "partyId" = $1 AND state = 'OFFER' AND year >= extract(year FROM now())::int`, [partyId]))[0]!.n)
    const p1 = await offersOf(P1)
    expect(p1, 'the seed offers P1 a price').toBeGreaterThan(0)
    expect((await ok('owner', `/sales/before-order/counts?partyId=${P1}`)).priceOffers).toBe(p1)
    expect((await ok('sales', `/sales/before-order/counts?partyId=${P1}`)).priceOffers).toBeNull()
    expect((await ok('owner', `/sales/before-order/counts?partyId=${P3}`)).priceOffers).toBe(await offersOf(P3))
  })

  it('an answered ask is no longer listed nor counted', async () => {
    await admin(`UPDATE "AgreedPriceAsk" SET state = 'DONE', "answeredAt" = now(), "answeredById" = $1, version = version + 1 WHERE id = $2`, [owner, seeded.askId])
    expect((await ok('owner', `/pricing/agreed/asks?partyId=${P1}`)).asks).toEqual([])
    expect((await ok('owner', `/sales/before-order/counts?partyId=${P1}`)).priceAsks).toBe(0)
  })
})
