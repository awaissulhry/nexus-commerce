import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission, ScopeSet } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedProduct } from '../../../../../../packages/factory-db/seed/product'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'

/**
 * owr-s5-f5 (PRODUCTS row 8; design prototype mat.js:47-48 + :75 `prodCeOk`) — "It is checked" on the Materials tab, on the local
 * stack: a throwaway PostgreSQL 17 database from the migrations (the runtime login: row-level security is real), the product seed's
 * jacket (a private-label style of the seed's brand, its revision 1 a DRAFT) and sessions from the test authenticator.
 *
 *   wall     compliance.certificates.manage (the route) AND product.bom.view over the style (another brand's style is not found);
 *            product.bom.view alone: 403.
 *   store    no column: ONE audit row `product.bom.ceChecked` on the draft revision; the BOM read and the BOM writes' answers send
 *            the newest row's marks (`ceChecked`); the revision's version never moves.
 *   history  the product's What changed says it as CE_CHECKED "Check again → Checked".
 *
 * Every code and name is made up. Run with `node scripts/factory/run-pg-tests.mjs ce-checked`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const NS = 'ce-checked-seed'
const seedId = (key: string): string => seedUuid(NS, key)
const tenant = seedId('tenant')
const jacket = seedId('product:style:JKT-01')
const revision1 = seedId('product:revision:JKT-01:1')
const protector = seedId('product:item:protector')
const line30 = seedId('product:bom:JKT-01:1:30')
const released = newId()
const otherParty = newId()

const VIEW: Permission = 'product.bom.view'
const CERTS: Permission = 'compliance.certificates.manage'
interface Person {
  readonly permissions: readonly Permission[]
  readonly parties: ScopeSet
}
const PEOPLE: Record<string, Person> = {
  owner: { permissions: [VIEW, 'product.bom.manage', CERTS, 'product.styles.view'], parties: 'all' },
  quality: { permissions: [VIEW, CERTS], parties: 'all' },
  viewer: { permissions: [VIEW, 'product.bom.manage'], parties: 'all' },
  certsOnly: { permissions: [CERTS], parties: 'all' },
  otherBrand: { permissions: [VIEW, CERTS], parties: [otherParty] },
}
const ACTORS: Record<string, string> = Object.fromEntries(Object.keys(PEOPLE).map((key) => [key, newId()]))
const SESSIONS: Record<string, SessionContext> = Object.fromEntries(
  Object.entries(PEOPLE).map(([key, person]) => {
    const grant: Grant = { permissions: [...person.permissions], companies: 'all', sites: 'all', parties: person.parties }
    return [key, { audience: 'office', tenantId: tenant, actorId: ACTORS[key]!, grants: [grant] }]
  }),
)

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const call = (session: string, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown, key?: string) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(key ? { 'idempotency-key': key } : {}) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function answer(session: string, method: 'GET' | 'POST' | 'PATCH', url: string, payload: unknown, status: number, key?: string): Promise<Json> {
  const response = await call(session, method, url, payload, key)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
const base = (revisionId = revision1) => `/product/styles/${jacket}/revisions/${revisionId}`
const check = (session: string, marks: unknown, status: number, revisionId = revision1, key?: string) => answer(session, 'POST', `${base(revisionId)}/ce-checked`, { marks }, status, key)
const bomOf = async (session = 'owner'): Promise<Json> => (await answer(session, 'GET', `${base()}/bom`, undefined, 200)).bom
const rowsOf = () => admin<{ action: string; recordType: string; before: Json; after: Json; actorId: string }>(`SELECT action, "recordType", before, after, "actorId" FROM "AuditLog" WHERE action = 'product.bom.ceChecked' AND "recordId" = $1 ORDER BY at, id`, [revision1])
const versionOf = async (): Promise<number> => (await admin<{ version: number }>('SELECT version FROM "StyleRevision" WHERE id = $1', [revision1]))[0]!.version

const OUT = `out:${protector}`
const CUST = `cust:${line30}`

beforeAll(async () => {
  db = await migratedDatabase('owr_s5_f5_ce_checked') // at most 20 characters, [a-z0-9_]
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: NS })
  await seedProduct({ db: database, namespace: NS })
  // A RELEASED revision of the jacket beside its draft (planted: the release itself is the BOM tests'), and a party of no grant.
  await admin(`BEGIN; SET LOCAL session_replication_role = replica; INSERT INTO "StyleRevision" (id, "tenantId", "styleId", revision, status, "releasedAt") VALUES ('${released}', '${tenant}', '${jacket}', 9, 'RELEASED', now()); COMMIT;`)
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    {
      database,
      routesRoot: fileURLToPath(new URL('../../..', import.meta.url)),
      authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null),
    },
  )
}, 180_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('the wall: compliance.certificates.manage AND the BOM read over the style', () => {
  it('product.bom.view alone is refused (403); the right without the BOM read, another brand and an unknown revision are not found (404)', async () => {
    expect((await check('viewer', [OUT], 403)).error.code).toBe('forbidden')
    expect((await check('certsOnly', [OUT], 404)).error.code).toBe('not_found')
    expect((await check('otherBrand', [OUT], 404)).error.code).toBe('not_found')
    expect((await check('owner', [OUT], 404, newId())).error.code).toBe('not_found')
    expect(await rowsOf()).toEqual([])
  })

  it('only a DRAFT has a CE check to say: a released revision is refused (409) in words', async () => {
    const refusal = (await check('owner', [OUT], 409, released)).error
    expect(refusal.message).toContain('not a draft')
    expect(await admin(`SELECT 1 FROM "AuditLog" WHERE action = 'product.bom.ceChecked' AND "recordId" = $1`, [released])).toEqual([])
  })

  it('refuses no mark, a mark of another shape, and more than 200 marks (400)', async () => {
    await check('owner', [], 400)
    await check('owner', ['protector'], 400)
    await check('owner', [`gone:${protector}`], 400)
    await check('owner', Array.from({ length: 201 }, () => `out:${newId()}`), 400)
    expect(await rowsOf()).toEqual([])
  })
})

describe('"It is checked": one audit row, read back by the BOM', () => {
  it('nothing checked yet: the BOM says null', async () => {
    expect((await bomOf()).ceChecked).toBeNull()
  })

  it('keeps the marks (each once) in ONE audit row on the draft; the revision keeps its version; the BOM reads them back', async () => {
    const before = await versionOf()
    expect(await check('quality', [OUT, CUST, OUT], 200)).toEqual({ ceChecked: [OUT, CUST] })
    const rows = await rowsOf()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ recordType: 'StyleRevision', before: { ce: 'CHECK_AGAIN' }, after: { ce: 'CHECKED', marks: [OUT, CUST] }, actorId: ACTORS.quality })
    expect(await versionOf()).toBe(before)
    expect((await bomOf()).ceChecked).toEqual([OUT, CUST])
  })

  it('the newest check wins; a write of the BOM answers with it too', async () => {
    await check('owner', [CUST], 200)
    expect((await bomOf()).ceChecked).toEqual([CUST])
    const version = await versionOf()
    const written = (await answer('owner', 'PATCH', base(), { version, changeNote: 'A note (made up).' }, 200)).bom
    expect(written.ceChecked).toEqual([CUST])
  })

  it('a replay with the same Idempotency-Key writes no second row', async () => {
    const count = (await rowsOf()).length
    await check('owner', [OUT], 200, revision1, 'ce-checked-replay-1')
    await check('owner', [OUT], 200, revision1, 'ce-checked-replay-1')
    expect((await rowsOf()).length).toBe(count + 1)
  })

  it('What changed says "CE certificate · Check again → Checked" (CE_CHECKED), by the person who checked', async () => {
    const history = await answer('owner', 'GET', `/product/styles/${jacket}/history`, undefined, 200)
    const lines = history.lines.filter((line: Json) => line.code === 'CE_CHECKED')
    expect(lines.length).toBeGreaterThanOrEqual(3)
    expect(lines[0]).toMatchObject({ from: 'CHECK_AGAIN', to: 'CHECKED', source: 'OFFICE' })
    expect(history.lines.some((line: Json) => line.code === 'MATERIALS' && line.at === lines[0].at)).toBe(false)
  })
})
