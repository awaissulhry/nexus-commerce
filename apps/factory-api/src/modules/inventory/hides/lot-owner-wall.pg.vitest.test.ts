import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedWarehouseDepth } from '../../../../../../packages/factory-db/seed/warehouse-depth'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'

/**
 * FR-1g (fix round 2026-12-21; the brand wall, Owner rule 2026-11-16: "One brand must not be able to see anything related to
 * any other brand. But we, as the production unit, should be able to see it all."): a lot of a customer's own material
 * (Lot.ownerPartyId) in the leather reads, the area check, a hide's grading and measures, the lab and incoming inspection.
 * T-LOW-P1-LEA is leather customer P1 sent us (a copy of the seed's leather lot SEED-LOT-LEA-01, in quarantine), one hide of
 * it on hand in A1-STORE-01. Three people with the same rights: one limited to customer P2, one limited to P1, one who reaches
 * every customer. On the local stack with the app's real routes (a throwaway PostgreSQL 17 from the migrations, the runtime
 * logins: row-level security is real) and the factory-db seeds up to the warehouse in depth.
 *
 *   - the P2 person: every door of the lot or its hide answers exactly as a made-up id (code and words, never the request id);
 *     the lists, tiles and sums leave it out; nothing of P1's is in any answer;
 *   - the P1 person and the every-customer person: they read it, and the P1 person blocks it.
 *
 * Run with `node scripts/factory/run-pg-tests.mjs modules/inventory/hides/lot-owner-wall` (one file).
 */

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PATCH'

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const ns = 'lot-owner-wall-a'
const idOf = (key: string) => seedUuid(ns, key)
const A = {
  tenant: idOf('tenant'),
  owner: idOf('actor'),
  member: idOf('user:member'),
  P1: idOf('party:P1'),
  P2: idOf('party:P2'),
  leatherLot: idOf('inventory:lot:LEA-01'),
  bin: idOf('inventory:location:A1-STORE-01'),
  /** T-LOW-P1-LEA and its hide T-LOW-P1-H1: made in beforeAll. */
  ownedLeather: newId(),
  p1Hide: newId(),
}
const OWNED_CODE = 'T-LOW-P1-LEA'
const HIDE_CODE = 'T-LOW-P1-H1'

const grant = (permissions: Permission[], parties: Grant['parties'] = 'all'): Grant => ({ permissions, companies: 'all', sites: 'all', parties })
const RIGHTS: Permission[] = [
  'inventory.stock.view',
  'inventory.hides.manage',
  'quality.lots.view',
  'quality.lots.test',
  'quality.lots.release',
  'quality.lots.reject',
  'quality.lots.documents',
  'quality.incoming.view',
  'quality.incoming.record',
]
const SESSIONS: Record<string, SessionContext> = {
  // The production unit: every customer.
  every: { audience: 'office', tenantId: A.tenant, actorId: A.member, grants: [grant(RIGHTS)] },
  // The same rights, limited to customer P1 (whose lot it is) …
  p1: { audience: 'office', tenantId: A.tenant, actorId: A.owner, grants: [grant(RIGHTS, [A.P1])] },
  // … and limited to customer P2.
  p2: { audience: 'office', tenantId: A.tenant, actorId: A.member, grants: [grant(RIGHTS, [A.P2])] },
}

const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const run = randomBytes(4).toString('hex')
let counter = 0
const freshKey = () => `low-${run}-${++counter}`
const call = (session: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': freshKey() }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
/** What a refusal says, without its request id: two refusals that say the same are the same to the person. */
const said = (body: Json) => ({ code: body.error?.code, message: body.error?.message, issues: body.error?.issues ?? null })

/** Every id, code and name of customer P1's the test holds: none may reach the P2 person, in any field. */
let p1: string[] = []
const holdsNothingOfP1 = (body: unknown) => {
  const text = JSON.stringify(body)
  for (const value of p1) expect(text, `P1's ${value} leaked`).not.toContain(value)
}

/**
 * The P2 person asks for P1's record (`url(real)`) and for a made-up one (`url(newId())`) with the same body: both 404, the
 * same code and words, and nothing of P1's.
 */
async function asUnknown(method: Method, url: (id: string) => string, real: string, payload?: unknown) {
  const walled = await call('p2', method, url(real), payload)
  const madeUp = await call('p2', method, url(newId()), payload)
  expect(walled.statusCode, walled.body).toBe(404)
  expect(madeUp.statusCode, madeUp.body).toBe(404)
  expect(said(walled.json())).toEqual(said(madeUp.json()))
  holdsNothingOfP1(walled.json())
}

let leatherItem: string

beforeAll(async () => {
  db = await migratedDatabase('lot_owner_wall')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 6 } })
  await seedCore({ db: database, namespace: ns })
  await seedWarehouseDepth({ db: database, namespace: ns })
  // Leather P1 sent us (no receipt line: a customer's lot by the database's rule, Lot_owner_check; it starts in quarantine and
  // needs the Cr VI test as our lot of the same article does), one hide of it on hand (a customer's own lot is never valued).
  await admin(
    `INSERT INTO "Lot" (id, "tenantId", "companyId", "siteId", "itemId", "itemColourId", code, "requiresCrViTest", "crViLimitMgKg", "ownerPartyId")
     SELECT $1, "tenantId", "companyId", "siteId", "itemId", "itemColourId", $4, "requiresCrViTest", "crViLimitMgKg", $2 FROM "Lot" WHERE id = $3`,
    [A.ownedLeather, A.P1, A.leatherLot, OWNED_CODE],
  )
  await admin(
    `INSERT INTO "Hide" (id, "tenantId", "siteId", "lotId", "itemId", code, area, "areaUom", "baseArea")
     SELECT $1, "tenantId", "siteId", id, "itemId", $3, 50, 'FT2'::"Uom", 50 FROM "Lot" WHERE id = $2`,
    [A.p1Hide, A.ownedLeather, HIDE_CODE],
  )
  await admin(
    `INSERT INTO "StockMove" (id, "tenantId", "companyId", "siteId", reason, "itemId", "itemColourId", "lotId", "hideId", "toLocationId", quantity, uom, "baseQuantity", reference, "idempotencyKey", "occurredAt", "createdById")
     SELECT $1, "tenantId", "companyId", "siteId", 'OPENING'::"StockMoveReason", "itemId", "itemColourId", id, $3, $4, 50, 'FT2'::"Uom", 50, 'Opening (FR-1g test)', $5, now(), $6 FROM "Lot" WHERE id = $2`,
    [newId(), A.ownedLeather, A.p1Hide, A.bin, `low-${run}-p1-hide`, A.owner],
  )
  leatherItem = (await admin<{ itemId: string }>(`SELECT "itemId"::text AS "itemId" FROM "Lot" WHERE id = $1`, [A.leatherLot]))[0]!.itemId
  const strings = (rows: Json[]) => rows.flatMap((row) => Object.values(row).filter((value): value is string => typeof value === 'string' && value.length > 0))
  p1 = [A.P1, ...strings(await admin(`SELECT code, "legalName", "tradeName" FROM "Party" WHERE id = $1`, [A.P1])), A.ownedLeather, OWNED_CODE, A.p1Hide, HIDE_CODE]
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, logger: false, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 240_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('FR-1g: the seed is what the test says', () => {
  it("T-LOW-P1-LEA is P1's own leather, in quarantine, beside our lot of the same article; P1 and P2 are two customers", async () => {
    const [lot] = await admin(`SELECT "ownerPartyId"::text AS owner, "qualityStatus"::text AS status, "itemId"::text AS item, "receiptLineId" FROM "Lot" WHERE id = $1`, [A.ownedLeather])
    expect(lot).toEqual({ owner: A.P1, status: 'QUARANTINE', item: leatherItem, receiptLineId: null })
    expect((await admin(`SELECT "ownerPartyId" FROM "Lot" WHERE id = $1`, [A.leatherLot]))[0]!.ownerPartyId).toBeNull()
    expect(A.P1).not.toBe(A.P2)
    expect(p1.length).toBeGreaterThan(5)
  })
})

describe('FR-1g: the leather reads (inventory/hides)', () => {
  it('grade-mix by lot: the P2 person gets no row of the lot; the P1 and every-customer people do', async () => {
    const byLot = '/inventory/leather/grade-mix?groupBy=lot'
    const mixP2 = await ok('p2', 'GET', byLot)
    expect(mixP2.groups.map((group: Json) => group.lot.code)).not.toContain(OWNED_CODE)
    holdsNothingOfP1(mixP2)
    expect((await ok('p1', 'GET', byLot)).groups.map((group: Json) => group.lot.code)).toContain(OWNED_CODE)
    expect((await ok('every', 'GET', byLot)).groups.map((group: Json) => group.lot.code)).toContain(OWNED_CODE)
  })

  it('grade-mix lotId=: the P2 person naming the lot gets what a made-up id gets', async () => {
    const one = (lotId: string) => `/inventory/leather/grade-mix?groupBy=lot&lotId=${lotId}`
    const walled = await ok('p2', 'GET', one(A.ownedLeather))
    expect(walled).toEqual(await ok('p2', 'GET', one(newId())))
    expect(walled.groups).toEqual([])
    holdsNothingOfP1(walled)
    expect((await ok('p1', 'GET', one(A.ownedLeather))).groups.map((group: Json) => group.lot.id)).toEqual([A.ownedLeather])
    expect((await ok('every', 'GET', one(A.ownedLeather))).groups.map((group: Json) => group.lot.id)).toEqual([A.ownedLeather])
  })

  it("grade-mix by article: the P2 person's sums leave P1's hide out (no difference to read it from)", async () => {
    const article = `/inventory/leather/grade-mix?itemId=${leatherItem}`
    const hides = (body: Json) => body.groups.reduce((sum: number, group: Json) => sum + group.hides, 0)
    const total = (body: Json) => body.totals.reduce((sum: number, row: Json) => sum + row.hides, 0)
    const [every, p1Mix, p2Mix] = [await ok('every', 'GET', article), await ok('p1', 'GET', article), await ok('p2', 'GET', article)]
    expect(hides(every) - hides(p2Mix)).toBe(1)
    expect(total(every) - total(p2Mix)).toBe(1)
    expect(hides(p1Mix)).toBe(hides(every))
    holdsNothingOfP1(p2Mix)
  })

  it('area check: the P2 person gets a made-up lot’s 404; the P1 and every-customer people read it', async () => {
    await asUnknown('GET', (id) => `/inventory/lots/${id}/area-check`, A.ownedLeather)
    expect((await ok('p1', 'GET', `/inventory/lots/${A.ownedLeather}/area-check`)).lot.id).toBe(A.ownedLeather)
    expect((await ok('every', 'GET', `/inventory/lots/${A.ownedLeather}/area-check`)).lot.id).toBe(A.ownedLeather)
  })

  it("a hide's grading and measures (read and write): the P2 person gets a made-up hide's 404; the P1 and every-customer people read them", async () => {
    await asUnknown('GET', (id) => `/inventory/hides/${id}/grading`, A.p1Hide)
    await asUnknown('GET', (id) => `/inventory/hides/${id}/measures`, A.p1Hide)
    await asUnknown('POST', (id) => `/inventory/hides/${id}/measures`, A.p1Hide, { measuredArea: '49.5', note: 'FR-1g wall test.' })
    await asUnknown('PATCH', (id) => `/inventory/hides/${id}/grading`, A.p1Hide, { version: 1, thicknessMm: '1.2', reason: 'FR-1g wall test.' })
    for (const session of ['p1', 'every']) {
      expect((await ok(session, 'GET', `/inventory/hides/${A.p1Hide}/grading`)).hide.id).toBe(A.p1Hide)
      await ok(session, 'GET', `/inventory/hides/${A.p1Hide}/measures`)
    }
  })
})

describe('FR-1g: the lab (quality/lab)', () => {
  it("the list and its tiles: the P2 person's leave the lot out; the P1 and every-customer people's hold it", async () => {
    const search = `q=${OWNED_CODE}`
    const listP2 = await ok('p2', 'GET', `/quality/lots?${search}&limit=200`)
    expect(listP2.lots).toEqual([])
    expect(await ok('p2', 'GET', `/quality/lots/counts?${search}`)).toEqual({ onHold: 0, waiting: 0, failed: 0, released: 0 })
    holdsNothingOfP1(await ok('p2', 'GET', '/quality/lots?limit=200'))
    for (const session of ['p1', 'every']) {
      expect((await ok(session, 'GET', `/quality/lots?${search}&limit=200`)).lots.map((lot: Json) => lot.id)).toEqual([A.ownedLeather])
      expect((await ok(session, 'GET', `/quality/lots/counts?${search}`)).onHold).toBe(1)
    }
  })

  it('the record, its release check, results and documents: the P2 person gets a made-up lot’s 404; the P1 and every-customer people read them', async () => {
    for (const door of ['', '/release-check', '/results', '/documents']) {
      await asUnknown('GET', (id) => `/quality/lots/${id}${door}`, A.ownedLeather)
      for (const session of ['p1', 'every']) await ok(session, 'GET', `/quality/lots/${A.ownedLeather}${door}`)
    }
  })

  it('release, reject and block: the P2 person gets a made-up lot’s 404 and the lot does not move; the P1 person blocks it', async () => {
    const [row] = await admin<{ version: number }>(`SELECT version FROM "Lot" WHERE id = $1`, [A.ownedLeather])
    if (!row) throw new Error(`${OWNED_CODE} is missing.`)
    const { version } = row
    await asUnknown('POST', (id) => `/quality/lots/${id}/release`, A.ownedLeather, { version, confirmCode: OWNED_CODE })
    await asUnknown('POST', (id) => `/quality/lots/${id}/reject`, A.ownedLeather, { version, confirmCode: OWNED_CODE, reason: 'FR-1g wall test.' })
    await asUnknown('POST', (id) => `/quality/lots/${id}/block`, A.ownedLeather, { version, reason: 'FR-1g wall test.' })
    expect((await admin(`SELECT "qualityStatus"::text AS status, version FROM "Lot" WHERE id = $1`, [A.ownedLeather]))[0]).toEqual({ status: 'QUARANTINE', version })
    const blocked = await ok('p1', 'POST', `/quality/lots/${A.ownedLeather}/block`, { version, reason: 'FR-1g wall test: held by the customer’s own person.' })
    expect(blocked.lot).toMatchObject({ id: A.ownedLeather, qualityStatus: 'BLOCKED' })
  })
})

describe('FR-1g: incoming inspection (quality/incoming)', () => {
  it('the scan of the lot and opening an inspection of it: the P2 person gets a made-up lot’s 404; the P1 and every-customer people scan it', async () => {
    await asUnknown('GET', (id) => `/quality/incoming/lots/${id}`, A.ownedLeather)
    // The lot is named in the body here, not the path.
    const opened = await call('p2', 'POST', '/quality/incoming', { lotId: A.ownedLeather })
    const madeUp = await call('p2', 'POST', '/quality/incoming', { lotId: newId() })
    expect(opened.statusCode, opened.body).toBe(404)
    expect(madeUp.statusCode, madeUp.body).toBe(404)
    expect(said(opened.json())).toEqual(said(madeUp.json()))
    holdsNothingOfP1(opened.json())
    expect(await admin(`SELECT id FROM "IncomingInspection" WHERE "lotId" = $1`, [A.ownedLeather])).toEqual([])
    for (const session of ['p1', 'every']) expect((await ok(session, 'GET', `/quality/incoming/lots/${A.ownedLeather}`)).lot.id).toBe(A.ownedLeather)
  })
})
