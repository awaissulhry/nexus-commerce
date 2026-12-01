import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission, ScopeSet } from '@nexus/factory-domain/core/permissions'
import { ARTWORK_WORDS } from '@nexus/factory-domain/product/techpack/artwork'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedProduct } from '../../../../../../packages/factory-db/seed/product'
import { seed as seedTwoBrands, type TwoBrandsSeed } from '../../../../../../packages/factory-db/seed/two-brands'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'

/**
 * owr-s4-7s step 2 (round 38 "Logos and artwork") on the local stack, with the app's real routes and the runtime login (row-level
 * security and BASE's StyleArtwork_guard are real): the product seed's SEED-JKT-01 (brand P1, revision 1 DRAFT) and the two-brands
 * seed's SEED-JKT-B2 (Seed Brand Two's, revision 1 RELEASED). The office people are real users (a row taken out names an active
 * office person). Rows added, changed, lettered, taken out (kept) and put back; 12 in at most; the designer on a RELEASED product
 * (R72 a, S4 lead Q2); the refusals in the design's words; brand B's product not found; office only. Made-up names.
 * Run with `node scripts/factory/run-pg-tests.mjs product/artwork`. Written, not run (Owner rule: checks at the end).
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let brands: TwoBrandsSeed

const NS = 'owr-s4-7s-artwork'
const seedId = (key: string): string => seedUuid(NS, key)
const tenant = seedId('tenant')
const companyA = seedId('company:A')
const siteA = seedId('site:A1')
const partyP1 = seedId('party:P1')
const jacket = seedId('product:style:JKT-01')
const run = randomBytes(4).toString('hex')
let keys = 0
const key = () => `art-${run}-${++keys}`

const PEOPLE = { maker: newId(), designer: newId(), viewer: newId(), brandOne: newId() } as const
const grant = (permissions: readonly string[], parties: ScopeSet = 'all'): Grant => ({ permissions: permissions as Permission[], companies: 'all', sites: 'all', parties })
const SESSIONS: Record<string, SessionContext> = {
  maker: { audience: 'office', tenantId: tenant, actorId: PEOPLE.maker, companyId: companyA, grants: [grant(['product.styles.view', 'product.styles.manage', 'audit.read'])] },
  // The designer template's product rights: no styles.manage, the draft right (R72 a: logo rows at any time).
  designer: { audience: 'office', tenantId: tenant, actorId: PEOPLE.designer, grants: [grant(['product.styles.view', 'product.bom.view', 'product.drafts.edit'])] },
  viewer: { audience: 'office', tenantId: tenant, actorId: PEOPLE.viewer, grants: [grant(['product.styles.view'])] },
  // An office person limited to brand P1: Seed Brand Two's product is not found.
  brandOne: { audience: 'office', tenantId: tenant, actorId: PEOPLE.brandOne, grants: [grant(['product.styles.view', 'product.styles.manage'], [partyP1])] },
  floor: { audience: 'floor', tenantId: tenant, actorId: newId(), siteId: siteA, deviceId: newId(), grants: [{ permissions: ['floor.work', 'home.view', 'product.styles.view'] as Permission[], companies: [companyA], sites: [siteA], parties: 'all' }] },
  partner: { audience: 'partner', tenantId: tenant, actorId: newId(), partyId: partyP1, grants: [grant(['portal.catalogue.view', 'product.styles.view'])] },
}

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PATCH'
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const call = (session: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': key() }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
const url = (styleId: string, rest = '') => `/product/styles/${styleId}/artwork${rest}`

beforeAll(async () => {
  db = await migratedDatabase('owr_s4_7s_artwork')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: NS })
  await seedProduct({ db: database, namespace: NS })
  brands = await seedTwoBrands({ db: database, namespace: NS })
  for (const [person, userId] of Object.entries(PEOPLE)) {
    await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, $4, 'ACTIVE')`, [userId, tenant, `art-${person}-${run}@example.com`, `Made-up ${person}`])
  }
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 300_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe("a product's logo rows (owr-s4-7s step 2)", () => {
  it('reads the rows, the places of the type and whether the person may change them', async () => {
    const view = await ok('maker', 'GET', url(jacket))
    expect(view).toMatchObject({ mayEdit: true, held: null, out: [] })
    expect(view.places.map((place: Json) => place.key)).toEqual(['chestL', 'chestR', 'chestC', 'sleeveL', 'sleeveR', 'backT', 'backC', 'collar'])
    const read = await ok('viewer', 'GET', url(jacket))
    expect(read).toMatchObject({ mayEdit: false, held: ARTWORK_WORDS.NO_RIGHT })
    expect((await call('viewer', 'POST', url(jacket), {})).statusCode).toBe(403)
  })

  let first: Json
  let second: Json

  it('adds empty rows (how: Print), letters them, changes one; a gap is said, never refused', async () => {
    first = (await ok('maker', 'POST', url(jacket), {}, 201)).row
    expect(first).toMatchObject({ letter: 'A', name: null, place: null, widthMm: null, heightMm: null, method: 'PRINT', gaps: ['Logo A has no name and no place and no size'] })
    const changed = await ok('maker', 'PATCH', url(jacket, `/${first.id}`), { version: first.version, name: '  Club logo ', place: 'chestL', widthMm: 80, heightMm: 40, colourRef: 'Pantone 186 C' })
    expect(changed.row).toMatchObject({ letter: 'A', name: 'Club logo', place: { key: 'chestL', words: 'Left chest', view: 'FRONT' }, widthMm: 80, heightMm: 40, colourRef: 'Pantone 186 C', gaps: [] })
    first = changed.row
    second = (await ok('maker', 'POST', url(jacket), {}, 201)).row
    const named = await ok('maker', 'PATCH', url(jacket, `/${second.id}`), { version: second.version, name: 'Number plate', method: 'PATCH' })
    expect(named.row).toMatchObject({ letter: 'B', gaps: ['Logo B (Number plate) has no place and no size'] })
    second = named.row
    expect(named.artwork.rows.map((row: Json) => row.letter)).toEqual(['A', 'B'])
    // Audited per row; the event carries ids only.
    const audits = await admin(`SELECT action FROM "AuditLog" WHERE "recordType" = 'StyleArtwork' AND "recordId" = $1 ORDER BY at`, [first.id])
    expect(audits.map((row) => row.action)).toEqual(['product.artwork.add', 'product.artwork.change'])
    const events = await admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE type = 'style.artwork_changed' AND subject = $1 ORDER BY "occurredAt", id`, [jacket])
    expect(events[0]!.payload).toEqual({ styleId: jacket, artworkId: first.id, change: 'ADDED' })
  })

  it('refuses a width out of 1 to 2000, a place not of the product, and a stale version, in words', async () => {
    const wide = await call('maker', 'PATCH', url(jacket, `/${first.id}`), { version: first.version, widthMm: 5000 })
    expect(wide.statusCode, wide.body).toBe(400)
    expect(wide.json().error.message).toBe('Logo A, the width: type a number from 1 to 2000, in millimetres. The old value stays.')
    // owr-s4-29 (F1): the name and the colour reference over their limits answer in the logo's own words too (the contract caps them no more)
    const long = await call('maker', 'PATCH', url(jacket, `/${first.id}`), { version: first.version, name: 'N'.repeat(61) })
    expect(long.statusCode, long.body).toBe(400)
    expect(long.json().error.message).toBe('Logo A: what it is, in 60 characters at most. The old value stays.')
    const colour = await call('maker', 'PATCH', url(jacket, `/${first.id}`), { version: first.version, colourRef: 'C'.repeat(41) })
    expect(colour.statusCode, colour.body).toBe(400)
    expect(colour.json().error.message).toBe('Logo A: the colour reference, in 40 characters at most. The old value stays.')
    // the trim comes first: 60 characters with spaces around are taken
    const trimmed = await ok('maker', 'PATCH', url(jacket, `/${first.id}`), { version: first.version, name: `  ${'N'.repeat(60)}  ` })
    expect(trimmed.row.name).toBe('N'.repeat(60))
    first = trimmed.row
    const back = await ok('maker', 'PATCH', url(jacket, `/${first.id}`), { version: first.version, name: 'Club logo' })
    first = back.row
    const seat = await call('maker', 'PATCH', url(jacket, `/${first.id}`), { version: first.version, place: 'seat' })
    expect(seat.statusCode, seat.body).toBe(400)
    const stale = await call('maker', 'PATCH', url(jacket, `/${first.id}`), { version: first.version + 3, name: 'Late' })
    expect(stale.statusCode, stale.body).toBe(409)
  })

  it('takes a row out and KEEPS it (who and when); the letters follow the rows in; put back, it is in again', async () => {
    const out = await ok('maker', 'POST', url(jacket, `/${first.id}/take-out`), { version: first.version })
    expect(out.artwork.rows.map((row: Json) => [row.letter, row.id])).toEqual([['A', second.id]])
    expect(out.artwork.out).toEqual([expect.objectContaining({ id: first.id, name: 'Club logo' })])
    expect(await admin(`SELECT "takenOutById", "takenOutAt" IS NOT NULL AS out FROM "StyleArtwork" WHERE id = $1`, [first.id])).toEqual([{ takenOutById: PEOPLE.maker, out: true }])
    const back = await ok('maker', 'POST', url(jacket, `/${first.id}/put-back`), { version: out.row.version })
    expect(back.artwork.rows.map((row: Json) => row.letter)).toEqual(['A', 'B'])
    expect(back.row).toMatchObject({ id: first.id, letter: 'A' })
    first = back.row
  })

  it('keeps 12 rows in at most: the 13th and a put-back over 12 are refused in the design\'s words', async () => {
    let view = await ok('maker', 'GET', url(jacket))
    while (view.rows.length < 12) view = (await ok('maker', 'POST', url(jacket), {}, 201)).artwork
    const full = await call('maker', 'POST', url(jacket), {})
    expect(full.statusCode, full.body).toBe(409)
    expect(full.json().error).toMatchObject({ message: ARTWORK_WORDS.FULL, issues: [{ path: 'refusal/FULL' }] })
    const last = view.rows.at(-1)
    const out = await ok('maker', 'POST', url(jacket, `/${last.id}/take-out`), { version: last.version })
    await ok('maker', 'POST', url(jacket), {}, 201)
    const again = await call('maker', 'POST', url(jacket, `/${last.id}/put-back`), { version: out.row.version })
    expect(again.statusCode, again.body).toBe(409)
    expect(again.json().error.message).toBe(ARTWORK_WORDS.FULL)
    // Never deleted: every row is still there.
    expect(await admin(`SELECT count(*)::int AS n FROM "StyleArtwork" WHERE "styleId" = $1`, [jacket])).toEqual([{ n: 13 }])
  })

  it('lets the designer place logos on a RELEASED product (R72 a)', async () => {
    const view = await ok('designer', 'GET', url(brands.styleId))
    expect(view).toMatchObject({ mayEdit: true })
    const row = (await ok('designer', 'POST', url(brands.styleId), {}, 201)).row
    const placed = await ok('designer', 'PATCH', url(brands.styleId, `/${row.id}`), { version: row.version, name: 'Team badge', place: 'backT', widthMm: 200, heightMm: 60 })
    expect(placed.row).toMatchObject({ letter: 'A', place: { key: 'backT', view: 'BACK' }, gaps: [] })
    const out = await ok('designer', 'POST', url(brands.styleId, `/${row.id}/take-out`), { version: placed.row.version })
    expect(out.artwork.out).toHaveLength(1)
  })

  it('refuses an archived product in the design\'s words; its rows stay', async () => {
    const [was] = await admin<{ status: string }>(`SELECT status::text AS status FROM "Style" WHERE id = $1`, [brands.styleId])
    await admin(`UPDATE "Style" SET status = 'ARCHIVED' WHERE id = $1`, [brands.styleId])
    try {
      const view = await ok('maker', 'GET', url(brands.styleId))
      expect(view).toMatchObject({ mayEdit: false, held: ARTWORK_WORDS.ARCHIVED })
      const refused = await call('maker', 'POST', url(brands.styleId), {})
      expect(refused.statusCode, refused.body).toBe(409)
      expect(refused.json().error).toMatchObject({ message: ARTWORK_WORDS.ARCHIVED, issues: [{ path: 'refusal/ARCHIVED' }] })
    } finally {
      await admin(`UPDATE "Style" SET status = $2::"StyleStatus" WHERE id = $1`, [brands.styleId, was!.status])
    }
  })

  it('the brand wall: brand B\'s product is not found (read and write); office only (floor and portal 403)', async () => {
    await ok('brandOne', 'GET', url(jacket))
    expect((await call('brandOne', 'GET', url(brands.styleId))).statusCode).toBe(404)
    expect((await call('brandOne', 'POST', url(brands.styleId), {})).statusCode).toBe(404)
    for (const session of ['floor', 'partner']) {
      expect((await call(session, 'GET', url(jacket))).statusCode).toBe(403)
      expect((await call(session, 'POST', url(jacket), {})).statusCode).toBe(403)
    }
    // Another style's row is not found under this style.
    expect((await call('maker', 'PATCH', url(brands.styleId, `/${first.id}`), { version: first.version, name: 'Moved' })).statusCode).toBe(404)
  })
})
