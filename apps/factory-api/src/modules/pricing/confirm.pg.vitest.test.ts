import { randomBytes } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import { businessDate } from '@nexus/factory-domain/core/time'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { isIssueList } from '@nexus/factory-domain/sales/quotes/quotes'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAgreedPrices, type AgreedPricesSeed } from '../../../../../packages/factory-db/seed/agreed-prices'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../core/app'
import { testAuthenticator, type SessionContext } from '../../core/context'
import { LOCAL_COOKIE_SECRET, LOCAL_PIN_PEPPER } from '../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../platform/auth/roles/system-roles'
import { createOfficeAuth } from '../../platform/auth/sessions/office-auth'
import { planManualOrder, type ManualOrderBody } from '../sales/orders/manual'
import { readCatalogue } from '../sales/portal-ordering/catalogue'

/**
 * owr-s4-1 step 1.3 on the local stack (the runtime login: row-level security and every guard real), with every seed: the office's
 * Confirm / New order (orders/manual → orders/pricing newLineDraft), a NEW line of an amendment (orders/amend) and the office's line
 * search (orders/style-search) read the ONE price function. P1 (SEED-C1) gets this year's agreed prices for SEED-JKT-01 in Cowhide:
 * 1-10 405.00 (AGREED), 11+ 395.00 (an OFFER, which Confirm takes: S4 lead answer 2) — small steps keep the orders far below P1's
 * credit limit; its list SEED-PL-P1 prices the jacket 420.00 (RED 430.00). The leather of a typed line is its pick of the Leather
 * group (the agreed prices seed: takes MATERIAL).
 *
 *   8 + 4 pieces of the jacket in Cowhide take the 11+ price on BOTH lines · Kangaroo (no agreed price) and no leather keep the
 *   list · Confirm writes priceSource AGREED + agreedUnitPrice; a typed price writes HAND (with the agreed price it knew); a list
 *   price keeps priceSource null · the leather option adds nothing on an agreed line · a new amendment line takes the agreed price ·
 *   the line search calls an agreed-only product priced · S2's readers (S2's yes 2026-11-30): the office's view of a SENT request
 *   reads each line's one price for its leather, the accept of that request writes AGREED on the order line (its leather as the
 *   option), the customer's catalogue carries its own agreed range while a colour's price stays the list.
 *
 * Every name and price is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/pricing/confirm`. Written, not run (Owner
 * rule: checks at the end).
 */

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PUT' // gh-s4 (AP-2): PUT …/options

const SEED_DIR = fileURLToPath(new URL('../../../../../packages/factory-db/seed', import.meta.url))
const NS = 'owr-s4-1-confirm'
const sid = (key: string): string => seedUuid(NS, key)
const T = sid('tenant')
const companyA = sid('company:A')
const P1 = sid('party:P1')
const JKT01 = sid('product:style:JKT-01')
const JKT01_BLK = sid('product:colourway:JKT-01:BLK')
const JKT01_RED = sid('product:colourway:JKT-01:RED')
const thisYear = Number.parseInt(businessDate(new Date()).slice(0, 4), 10)

const PEOPLE = { owner: newId() } as const
const SESSIONS: Record<string, SessionContext> = {}
const grantsOf = (role: string): Grant[] => {
  const template = templateOf(role)!
  return [{ permissions: [...template.permissions, ...template.grains.map((grain) => grainPermission(grain) as Permission)], companies: 'all', sites: 'all', parties: 'all' }]
}

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let seeded: AgreedPricesSeed
let sizes: string[]
const run = randomBytes(4).toString('hex')
let keys = 0
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await db.admin.query(sql, values)).rows as R[]
const call = (method: Method, url: string, payload?: unknown) => app.inject({ method, url, headers: { 'x-test-session': 'owner', ...(method !== 'GET' ? { 'idempotency-key': `owr-s4-1-${run}-${++keys}` } : {}) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(method: Method, url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json() as Json
}
const cow = () => [{ valueId: seeded.leather.cow }]
const kangaroo = () => [{ valueId: seeded.leather.kangaroo }]
const grid = (pieces: number) => [{ size: sizes[0]!, quantity: pieces }]
const linesOf = (orderId: string) =>
  admin<{ seq: number; unitPrice: string; priceSource: string | null; agreedUnitPrice: string | null }>(`SELECT seq, "unitPrice"::text AS "unitPrice", "priceSource"::text AS "priceSource", "agreedUnitPrice"::text AS "agreedUnitPrice" FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq`, [orderId])

beforeAll(async () => {
  db = await migratedDatabase('owr_s4_1_confirm')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  for (const file of readdirSync(SEED_DIR).filter((name) => name.endsWith('.ts')).sort()) {
    const module = (await import(pathToFileURL(join(SEED_DIR, file)).href)) as { seed: (context: { db: FactoryDatabase; namespace: string }) => Promise<unknown> }
    await module.seed({ db: database, namespace: NS })
  }
  seeded = await seedAgreedPrices({ db: database, namespace: NS })
  // F1 (end run 1): the office makes SEED-JKT-01 active, as portal-ordering.pg's catalogue case does — the seed keeps it a DRAFT
  // (product.ts), and a DRAFT style is in no customer's catalogue (rules.ts mayOffer): S2's readers called the SENT request's
  // jacket lines "no longer sold to you" and the catalogue held no jacket.
  await admin(`UPDATE "Style" SET status = 'ACTIVE', version = version + 1 WHERE id = $1`, [JKT01])
  await database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: new Date(), actorId: newId() }))
  const roleIds = new Map((await admin<{ id: string; key: string }>(`SELECT id, key FROM "Role" WHERE "tenantId" = $1`, [T])).map((row) => [row.key, row.id]))
  await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, $4, 'ACTIVE')`, [PEOPLE.owner, T, `owr-s4-1-owner-${run}@example.com`, 'Made-up owner'])
  await admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "companyIds", "validFrom") VALUES ($1, $2, $3, $4, true, '{}'::uuid[], now() - interval '30 days')`, [newId(), T, PEOPLE.owner, roleIds.get('owner')])
  SESSIONS.owner = { audience: 'office', tenantId: T, actorId: PEOPLE.owner, companyId: companyA, grants: grantsOf('owner') }
  // owr-s4-ns-14b1: the owner's rights without the price grain (the money wall's reader)
  const ownerTemplate = templateOf('owner')!
  SESSIONS.noPrice = { audience: 'office', tenantId: T, actorId: PEOPLE.owner, companyId: companyA, grants: [{ permissions: [...ownerTemplate.permissions, ...ownerTemplate.grains.filter((grain) => grain !== 'price').map((grain) => grainPermission(grain) as Permission)], companies: 'all', sites: 'all', parties: 'all' }] }
  // P1's grid of THIS year (the seed's grid is next year's): steps 1 and 11; the jacket in Cowhide 405.00 agreed, 395.00 offered.
  const step1 = newId()
  const step11 = newId()
  await admin(`INSERT INTO "AgreedPriceStep" (id, "tenantId", "partyId", year, "fromQty", seq, version, "createdById") VALUES ($1, $2, $3, $4, 1, 0, 1, $5), ($6, $2, $3, $4, 11, 1, 1, $5)`, [step1, T, P1, thisYear, PEOPLE.owner, step11])
  await admin(
    `INSERT INTO "AgreedPrice" (id, "tenantId", "companyId", "partyId", year, "styleId", "materialValueId", "stepId", "unitPrice", currency, state, "offeredAt", "offeredById", "agreedAt", "agreedById", version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 405.00, 'EUR', 'AGREED', now() - interval '1 hour', $9, now(), $9, 1),
            ($10, $2, $3, $4, $5, $6, $7, $11, 395.00, 'EUR', 'OFFER', now(), $9, NULL, NULL, 1)`,
    [newId(), T, companyA, P1, thisYear, JKT01, seeded.leather.cow, step1, PEOPLE.owner, newId(), step11],
  )
  sizes = (await admin<{ size: string }>(`SELECT DISTINCT size FROM "Variant" WHERE "styleId" = $1 AND "colourwayId" = ANY($2::uuid[]) AND status = 'ACTIVE' GROUP BY size HAVING count(DISTINCT "colourwayId") = 2 ORDER BY size`, [JKT01, [JKT01_BLK, JKT01_RED]])).map((row) => row.size)
  // F1 (end run 1): the app carries an office sign-in (the sessions stay the test's): the accept of a request runs on the app's clock
  // (platform/portal/tasks/clock appClock), which answered 503 "Office sign-in is not configured" without one (as urgency-world.ts).
  const officeAuth = createOfficeAuth({ database, environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET, pinPepper: LOCAL_PIN_PEPPER, webOrigin: 'http://localhost:3200' })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, officeAuth, routesRoot: fileURLToPath(new URL('../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 900_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('Confirm and New order take the one price function (owr-s4-1 step 1.3)', () => {
  const body = (customerRef: string, lines: ManualOrderBody['lines']): ManualOrderBody => ({ companyId: companyA, partyId: P1, customerRef, lines })

  it('8 + 4 pieces in Cowhide take the 11+ price on BOTH lines (an offer: Confirm takes it); Kangaroo and no leather keep the list', async () => {
    const plan = await database.withScope({ audience: 'office', tenantId: T, actorId: PEOPLE.owner }, (client) =>
      planManualOrder(
        client,
        body('OWR-S4-1-PLAN', [
          { styleId: JKT01, colourwayId: JKT01_BLK, sizes: grid(8), options: cow() },
          { styleId: JKT01, colourwayId: JKT01_RED, sizes: grid(4), options: cow() },
          { styleId: JKT01, colourwayId: JKT01_RED, sizes: grid(2), options: kangaroo() },
          { styleId: JKT01, colourwayId: JKT01_BLK, sizes: grid(1) },
        ]),
        new Date(),
        null,
      ),
    )
    expect(isIssueList(plan), JSON.stringify(plan)).toBe(false)
    if (isIssueList(plan)) return
    expect(plan.priced.lines.map((line) => [line.seq, Number(line.unitPrice), line.priceSource ?? null, line.agreedUnitPrice === null || line.agreedUnitPrice === undefined ? null : Number(line.agreedUnitPrice)])).toEqual([
      // Our offer is a price of ours until they say yes: never stored as agreed.
      [10, 395, 'HAND', null],
      [20, 395, 'HAND', null],
      [30, 430, null, null],
      [40, 420, null, null],
    ])
  })

  it('Confirm writes AGREED + the agreed price; a typed price writes HAND with the agreed price it knew; a list price keeps none', async () => {
    const made = (
      await ok(
        'POST',
        '/sales/orders/manual',
        body('OWR-S4-1-CONFIRM', [
          { styleId: JKT01, colourwayId: JKT01_RED, sizes: grid(2), options: cow() },
          { styleId: JKT01, colourwayId: JKT01_BLK, sizes: grid(1), options: cow(), unitPrice: '300' },
          { styleId: JKT01, colourwayId: JKT01_BLK, sizes: grid(1) },
        ]),
        201,
      )
    ).order
    expect((await linesOf(made.id)).map((line) => [line.seq, Number(line.unitPrice), line.priceSource, line.agreedUnitPrice === null ? null : Number(line.agreedUnitPrice)])).toEqual([
      [10, 405, 'AGREED', 405],
      [20, 300, 'HAND', 405],
      [30, 420, null, null],
    ])
    // The leather option adds nothing on the agreed line (its row keeps no surcharge).
    const leatherRows = await admin<{ seq: number; surchargeAmount: string | null }>(
      `SELECT l.seq, o."surchargeAmount"::text AS "surchargeAmount" FROM "SalesOrderLineOption" o JOIN "SalesOrderLine" l ON l.id = o."lineId" WHERE l."orderId" = $1 AND o."valueId" = $2 ORDER BY l.seq`,
      [made.id, seeded.leather.cow],
    )
    expect(leatherRows.find((row) => row.seq === 10)?.surchargeAmount ?? null).toBeNull()
  })

  // gh-s4 (glitch hunt AP-2): the line's leather changed while hides of the old one were reserved for it (Planning › Leather & cut plan): the old
  // leather stayed held, unseen, for a line that no longer uses it. Released first now, as the order change's restyle asks.
  it('a line with material reserved for it changes its leather only once that is released', async () => {
    const made = (await ok('POST', '/sales/orders/manual', body('OWR-S4-AP2', [{ styleId: JKT01, colourwayId: JKT01_RED, sizes: grid(2), options: cow() }]), 201)).order
    const [line] = await admin<{ id: string; seq: number; companyId: string; partyId: string; status: string }>(`SELECT l.id, l.seq, o."companyId", o."partyId", o.status::text AS status FROM "SalesOrderLine" l JOIN "SalesOrder" o ON o.id = l."orderId" WHERE o.id = $1`, [made.id])
    const [site] = await admin<{ id: string }>(`SELECT id FROM "Site" WHERE "companyId" = $1 ORDER BY id LIMIT 1`, [line!.companyId])
    const [item] = await admin<{ id: string }>(`SELECT id FROM "Item" ORDER BY id LIMIT 1`)
    const reservationId = newId()
    // Test data written past the guards (the planner's reserve is another module's), as sales/orders/daily.pg does; a confirmed order.
    await admin(`DO $$ BEGIN
      SET LOCAL session_replication_role = replica;
      UPDATE "SalesOrder" SET status = 'CONFIRMED' WHERE id = '${made.id}' AND status NOT IN ('CONFIRMED', 'PENDING_APPROVAL');
      INSERT INTO "Reservation" (id, "tenantId", "companyId", "siteId", kind, "itemId", quantity, "salesOrderLineId", "partyId", status, "createdAt", "updatedAt")
        VALUES ('${reservationId}', (SELECT "tenantId" FROM "SalesOrder" WHERE id = '${made.id}'), '${line!.companyId}', '${site!.id}', 'QUANTITY', '${item!.id}', 1, '${line!.id}', '${line!.partyId}', 'ACTIVE', now(), now());
    END $$`)
    const url = `/sales/orders/${made.id}/lines/${line!.id}`
    const version = async () => (await ok('GET', `${url}/configurator`)).document.version as number
    const held = await call('PUT', `${url}/options`, { version: await version(), picks: kangaroo(), keepPrice: true })
    expect(held.statusCode, held.body).toBe(409)
    expect(held.json().error.issues).toMatchObject([{ path: 'refusal/LEATHER_RESERVED', message: `Line ${line!.seq} has material reserved for it: release it first (Planning › Leather & cut plan), then change its leather.` }])
    expect(await admin(`SELECT o."valueId" FROM "SalesOrderLineOption" o WHERE o."lineId" = $1 AND o."valueId" = $2`, [line!.id, seeded.leather.cow])).toHaveLength(1)
    // Released, it stops nothing any more.
    await admin(`DO $$ BEGIN
      SET LOCAL session_replication_role = replica;
      UPDATE "Reservation" SET status = 'RELEASED', "releasedAt" = now(), "releaseReason" = 'Made-up: not needed.' WHERE id = '${reservationId}';
    END $$`)
    const saved = await call('PUT', `${url}/options`, { version: await version(), picks: kangaroo(), keepPrice: true })
    expect(saved.statusCode, saved.body).toBe(200)
  })

  it('a NEW line of an amendment takes the agreed price (the kept lines\' pieces count for its step)', async () => {
    const made = (await ok('POST', '/sales/orders/manual', body('OWR-S4-1-AMEND', [{ styleId: JKT01, colourwayId: JKT01_BLK, sizes: grid(10), options: cow() }]), 201)).order
    const order = (await ok('GET', `/sales/orders/${made.id}`)).order
    const kept = (await linesOf(made.id)).length
    expect(kept).toBe(1)
    const lineId = (await admin<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1`, [made.id]))[0]!.id
    await ok('POST', `/sales/orders/${made.id}/amendments`, { version: order.version, reason: 'The customer adds a red jacket (made up).', askCustomer: false, lines: [{ id: lineId }, { styleId: JKT01, colourwayId: JKT01_RED, sizes: grid(1), options: cow() }] }, 201)
    const lines = await linesOf(made.id)
    // 10 kept + 1 new = 11 pieces of the key: the new line takes the 11+ price (395, an offer); the kept line keeps its 405.
    expect(lines.map((line) => [Number(line.unitPrice), line.priceSource])).toEqual([
      [405, 'AGREED'],
      [395, 'HAND'],
    ])
  })

  // owr-s4-ns-14b1 (no-stops 14-b1; lead 43: keep the save rule, true words): the Options window's check names the customer's agreed
  // (or offered) price of the product in the leather it picks — never a list price; the leather kept → none; a reader without the price
  // grain gets no field (money.price); the save's refusal names it beside the options' LIST surcharges.
  it('owr-s4-ns-14b1: the line check names the agreed price of a NEW leather (offer at its step; none when kept; dropped without prices)', async () => {
    const made = (await ok('POST', '/sales/orders/manual', body('OWR-S4-NS-14B1', [{ styleId: JKT01, colourwayId: JKT01_BLK, sizes: grid(2), options: kangaroo() }]), 201)).order
    const lineId = (await admin<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1`, [made.id]))[0]!.id
    const check = (picks: unknown, session = 'owner') =>
      app.inject({ method: 'POST', url: `/sales/orders/${made.id}/lines/${lineId}/configurator/check`, headers: { 'x-test-session': session, 'idempotency-key': `owr-s4-ns-14b1-${run}-${++keys}` }, payload: { picks } as never })
    const toCow = (await check(cow())).json() as Json
    expect(toCow.pricing.leatherPrice.source).toBe('AGREED')
    expect(Number(toCow.pricing.leatherPrice.unitPrice)).toBe(405)
    // the leather kept: nothing to name
    expect(((await check(kangaroo())).json() as Json).pricing.leatherPrice).toBeNull()
    // a reader without the price grain: the field is dropped (the money wall), the check still answers
    const blind = await check(cow(), 'noPrice')
    expect(blind.statusCode, blind.body).toBe(200)
    expect('leatherPrice' in (blind.json() as Json).pricing).toBe(false)
    // 12 pieces of the jacket on the order reach the 11+ step: the OFFER (395) is named, and says so
    const big = (await ok('POST', '/sales/orders/manual', body('OWR-S4-NS-14B1-BIG', [{ styleId: JKT01, colourwayId: JKT01_BLK, sizes: grid(12), options: kangaroo() }]), 201)).order
    const bigLine = (await admin<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1`, [big.id]))[0]!.id
    const offered = await app.inject({ method: 'POST', url: `/sales/orders/${big.id}/lines/${bigLine}/configurator/check`, headers: { 'x-test-session': 'owner', 'idempotency-key': `owr-s4-ns-14b1-${run}-${++keys}` }, payload: { picks: cow() } as never })
    expect((offered.json() as Json).pricing.leatherPrice).toMatchObject({ source: 'OFFER' })
    expect(Number((offered.json() as Json).pricing.leatherPrice.unitPrice)).toBe(395)
    // the save without keepPrice, Cowhide given a list surcharge (+25) for this case only: refused in true words — the options' LIST
    // surcharges, and the customer's agreed price for the leather beside them
    const effect = newId()
    await admin(`INSERT INTO "OptionEffect" (id, "tenantId", "valueId", kind, "priceDelta", currency) VALUES ($1, $2, $3, 'PRICE', 25, 'EUR')`, [effect, T, seeded.leather.cow])
    try {
      const order = (await ok('GET', `/sales/orders/${made.id}`)).order
      const save = await app.inject({ method: 'PUT', url: `/sales/orders/${made.id}/lines/${lineId}/options`, headers: { 'x-test-session': 'owner', 'idempotency-key': `owr-s4-ns-14b1-${run}-${++keys}` }, payload: { version: order.version, picks: cow() } as never })
      expect(save.statusCode, save.body).toBe(409)
      expect(save.body).toContain("By the options' list surcharges, these options change what the options add by 25")
      expect(save.body).toContain("The customer's agreed price for this leather is 405")
    } finally {
      await admin(`DELETE FROM "OptionEffect" WHERE id = $1`, [effect])
    }
  })

  // gh-s4 (glitch hunt AP-1b; lead 43 12-07: YES): a new leather whose agreed price is not the line's accepted price holds the save even
  // with no list surcharge moving (keep or amend); kept, the line is HAND with the NEW leather's agreed price ("Back to the agreed price"
  // takes it); an agreed line moved to a leather with no agreed price stops saying "agreed" (HAND, none).
  it('gh-s4 AP-1b: the agreed price of a new leather holds the save; keep → HAND; no stale "agreed" tag', async () => {
    const made = (await ok('POST', '/sales/orders/manual', body('GH-S4-AP1B', [{ styleId: JKT01, colourwayId: JKT01_BLK, sizes: grid(2), options: kangaroo() }, { styleId: JKT01, colourwayId: JKT01_RED, sizes: grid(2), options: cow() }]), 201)).order
    const ids = (await admin<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq`, [made.id])).map((row) => row.id)
    const before = await linesOf(made.id)
    expect(before.map((line) => [line.priceSource, line.agreedUnitPrice === null ? null : Number(line.agreedUnitPrice)])).toEqual([[null, null], ['AGREED', 405]])
    const listPrice = Number(before[0]!.unitPrice)
    expect(listPrice).not.toBe(405)
    const inject = (method: 'POST' | 'PUT', url: string, payload: unknown) => app.inject({ method, url, headers: { 'x-test-session': 'owner', 'idempotency-key': `gh-s4-ap1b-${run}-${++keys}` }, payload: payload as never })
    const version = async () => (await ok('GET', `/sales/orders/${made.id}`)).order.version as number
    const line = (index: number) => `/sales/orders/${made.id}/lines/${ids[index]}`

    const check = (await inject('POST', `${line(0)}/configurator/check`, { picks: cow() })).json() as Json
    expect(Number(check.pricing.leatherGap)).toBe(405 - listPrice)
    expect(check.pricing.optionsMoveMoney).toBe(true)
    expect(((await inject('POST', `${line(0)}/configurator/check`, { picks: kangaroo() })).json() as Json).pricing.leatherGap).toBeNull()

    const held = await inject('PUT', `${line(0)}/options`, { version: await version(), picks: cow() })
    expect(held.statusCode, held.body).toBe(409)
    expect(held.body).toContain(`The customer's agreed price for this leather is 405 a piece, ${Math.abs(405 - listPrice)} ${405 > listPrice ? 'more' : 'less'} than the accepted ${listPrice}: keep the accepted price, or amend the order so the customer accepts the new one.`)
    expect((await linesOf(made.id))[0]).toMatchObject({ priceSource: null, agreedUnitPrice: null })

    const kept = await inject('PUT', `${line(0)}/options`, { version: await version(), picks: cow(), keepPrice: true })
    expect(kept.statusCode, kept.body).toBe(200)
    const moved = await inject('PUT', `${line(1)}/options`, { version: await version(), picks: kangaroo(), keepPrice: true })
    expect(moved.statusCode, moved.body).toBe(200)
    expect((await linesOf(made.id)).map((row) => [Number(row.unitPrice), row.priceSource, row.agreedUnitPrice === null ? null : Number(row.agreedUnitPrice)])).toEqual([
      [listPrice, 'HAND', 405],
      [405, 'HAND', null],
    ])
    const [audit] = await admin<{ before: Json; after: Json }>(`SELECT before, after FROM "AuditLog" WHERE "recordId" = $1 AND action = 'orders.configureLine' ORDER BY at DESC, id DESC LIMIT 1`, [made.id])
    expect(JSON.stringify(audit!.before)).toContain('AGREED')
    expect(JSON.stringify(audit!.after)).toContain('HAND')
  })

  it('S2\'s readers: the office view of a SENT request and its accept take the line\'s agreed price for its leather', async () => {
    const request = (await admin<{ id: string; version: number }>(`SELECT id, version FROM "PortalOrderRequest" WHERE "tenantId" = $1 AND number = 'SEED-RQ-0001' AND status = 'SENT'`, [T]))[0]
    expect(request, 'the seeds hold P1\'s SENT request SEED-RQ-0001').toBeTruthy()
    const requestLines = await admin<{ id: string; styleId: string; pieces: number }>(`SELECT l.id, l."styleId", COALESCE((SELECT sum(s.quantity) FROM "PortalOrderRequestSize" s WHERE s."lineId" = l.id), 0)::int AS pieces FROM "PortalOrderRequestLine" l WHERE l."requestId" = $1 AND l."removedAt" IS NULL AND l.kind::text = 'CATALOGUE' ORDER BY l.seq`, [request!.id])
    const jacketLines = requestLines.filter((line) => line.styleId === JKT01)
    expect(jacketLines.length).toBeGreaterThan(0)
    // The leather on its jacket lines (a SENT line is frozen: put in place with the guards off — the portal's leather picker is S2's).
    await db.admin.query('BEGIN')
    try {
      await db.admin.query("SET LOCAL session_replication_role = 'replica'")
      await db.admin.query(`UPDATE "PortalOrderRequestLine" SET "materialValueId" = $1 WHERE id = ANY($2::uuid[])`, [seeded.leather.cow, jacketLines.map((line) => line.id)])
      await db.admin.query('COMMIT')
    } catch (error) {
      await db.admin.query('ROLLBACK')
      throw error
    }
    const pieces = jacketLines.reduce((total, line) => total + line.pieces, 0)
    const expected = pieces >= 11 ? 395 : 405
    const view = (await ok('GET', `/sales/order-requests/${request!.id}`)).request
    const viewLines = (view.lines as Json[]).filter((line) => line.style?.id === JKT01)
    for (const line of viewLines) expect(Number(line.listPriceNow), JSON.stringify(line)).toBe(expected)
    // Accept as an order: each jacket line takes the agreed price, AGREED, and its leather is the order line's option.
    await ok('POST', `/sales/order-requests/${request!.id}/accept`, { version: request!.version, as: 'ORDER' })
    const orderId = (await admin<{ salesOrderId: string }>(`SELECT "salesOrderId" FROM "PortalOrderRequest" WHERE id = $1`, [request!.id]))[0]!.salesOrderId
    const orderLines = await admin<{ id: string; styleId: string; unitPrice: string; priceSource: string | null; agreedUnitPrice: string | null }>(`SELECT id, "styleId", "unitPrice"::text AS "unitPrice", "priceSource"::text AS "priceSource", "agreedUnitPrice"::text AS "agreedUnitPrice" FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq`, [orderId])
    const jackets = orderLines.filter((line) => line.styleId === JKT01)
    expect(jackets.length).toBe(jacketLines.length)
    for (const line of jackets) expect([Number(line.unitPrice), line.priceSource, Number(line.agreedUnitPrice)]).toEqual([expected, 'AGREED', expected])
    const leathers = await admin<{ lineId: string }>(`SELECT "lineId" FROM "SalesOrderLineOption" WHERE "lineId" = ANY($1::uuid[]) AND "valueId" = $2`, [jackets.map((line) => line.id), seeded.leather.cow])
    expect(leathers.length).toBe(jackets.length)
  })

  it('S2\'s readers: the customer\'s catalogue carries its own agreed range; a colour\'s price stays the list', async () => {
    const catalogue = await database.withScope({ audience: 'office', tenantId: T, actorId: PEOPLE.owner }, (client) => readCatalogue(client, { companyId: companyA, partyId: P1, day: businessDate(new Date()), styleIds: [JKT01] }))
    const jacket = catalogue.styles.get(JKT01)
    expect(jacket?.agreed).toEqual({ low: '395', high: '405' })
    expect(jacket?.colourways.find((colourway) => colourway.id === JKT01_RED)?.price).toBe('430')
    expect(jacket?.colourways.find((colourway) => colourway.id === JKT01_BLK)?.price).toBe('420')
  })

  it('the line search for an order calls a product with an agreed price priced', async () => {
    const made = (await ok('POST', '/sales/orders/manual', body('OWR-S4-1-SEARCH', [{ styleId: JKT01, colourwayId: JKT01_BLK, sizes: grid(1) }]), 201)).order
    const found = await ok('GET', `/product/styles?forOrder=${made.id}&status=ALL&limit=200`)
    const jacket = (found.styles as Json[]).find((row) => row.id === JKT01)
    expect(jacket, 'the jacket is offered for its own customer').toBeTruthy()
    for (const colourway of jacket!.colourways ?? []) expect(colourway.listPriced).toBe(true)
  })
})
