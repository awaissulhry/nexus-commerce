import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission, ScopeSet } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedPricing } from '../../../../../../packages/factory-db/seed/pricing'
import { seed as seedTwoBrands, type TwoBrandsSeed } from '../../../../../../packages/factory-db/seed/two-brands'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'

/**
 * owr-s4-14b item 14 (SP-22 / SP-23; design prod.js:114-131): GET /product/styles/:styleId/history on a throwaway PostgreSQL 17
 * database from the migrations (the runtime login: row-level security is real), the core, pricing and two-brands seeds —
 * SEED-JKT-01 (P1's own label) and the two-brands seed's SEED-JKT-B2 (Seed Brand Two's). The audit rows are written by hand.
 *   - the party wall: a person of brand P1 never reads brand Two's product history (the same 404 as an unknown product); no right → 403
 *   - Sam's read (product.styles.view, no cost grain): newest first, the office person by name, no cost line and no `costLines`
 *     key, never a price (the size surcharges' row is no line), never an amount
 *   - the owner's read (costing.view + the cost grain): the cost lines, marked "only you see it" by the web
 *   - no "since": a row from years ago is a line (the Tech pack's read only reads after a reader's newest PDF)
 *   - ONE allow-list: a floor write says FLOOR without a person
 * Every name is made up. Written, not run (Owner rule: checks at the end).
 */

type Json = Record<string, any>

const NS = 'owr-s4-14b-history'
const idOf = (key: string): string => seedUuid(NS, key)
const tenant = idOf('tenant')
const companyA = idOf('company:A')
const P1 = idOf('party:P1')
const jacket = idOf('product:style:JKT-01')
const owner = newId()
const floorWorker = newId()

const grant = (permissions: readonly Permission[], parties: ScopeSet = 'all'): Grant => ({ permissions: [...permissions], companies: 'all', sites: 'all', parties })
const SESSIONS: Record<string, () => SessionContext> = {
  // Sam: sales reads the product, no cost grain.
  sam: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), companyId: companyA, grants: [grant(['product.styles.view', 'money.price'] as Permission[])] }),
  // Otto: the owner reads the costs (costing.view and the cost grain).
  otto: () => ({ audience: 'office', tenantId: tenant, actorId: owner, companyId: companyA, grants: [grant(['product.styles.view', 'product.changes.view', 'costing.view', 'money.cost', 'money.price'] as Permission[])] }),
  // An office person limited to brand P1: Seed Brand Two's product is not found.
  brandOne: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant(['product.styles.view', 'costing.view', 'money.cost'] as Permission[], [P1])] }),
  noView: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant(['orders.view'] as Permission[])] }),
}

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let brands: TwoBrandsSeed

const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const get = (session: string, url: string) => app.inject({ method: 'GET', url, headers: { 'x-test-session': session } })

async function audit(at: string, action: string, extra: { styleId?: string; actorId?: string; audience?: string; recordType?: string; recordId?: string; before?: object; after?: object } = {}): Promise<void> {
  const id = newId()
  await admin(
    `INSERT INTO "AuditLog" (id, "tenantId", "companyId", at, audience, "actorId", action, "recordType", "recordId", before, after, "requestId")
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [id, tenant, companyA, at, extra.audience ?? 'OFFICE', extra.actorId ?? owner, action, extra.recordType ?? 'Style', extra.recordId ?? extra.styleId ?? jacket, JSON.stringify(extra.before ?? {}), JSON.stringify(extra.after ?? {}), `req-${id}`],
  )
}

beforeAll(async () => {
  db = await migratedDatabase('owr_s4_14b_history') // at most 20 characters
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: NS })
  await seedPricing({ db: database, namespace: NS })
  brands = await seedTwoBrands({ db: database, namespace: NS })
  await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, $4, 'ACTIVE')`, [owner, tenant, 'olivia.history@example.com', 'Olivia Owner'])
  // Newest last in time: a name change long ago, the CE class, a cost kept, the size surcharges (a price), a floor write.
  await audit('2020-01-15T09:00:00.000Z', 'product.styles.update', { before: { name: 'Seed jacket' }, after: { name: 'Seed leather jacket' } })
  await audit('2026-10-17T08:00:00.000Z', 'product.styles.update', { before: { ppeClass: 'A' }, after: { ppeClass: 'AA' } })
  await audit('2026-10-18T08:00:00.000Z', 'costing.keepCost', { after: { sheetId: newId(), sheetVersion: 2, mode: 'KEPT' } })
  await audit('2026-10-19T08:00:00.000Z', 'styles.setSizeSurcharges', { before: { surcharges: { $money: 'price', value: [] } }, after: { surcharges: { $money: 'price', value: [{ size: '54', amount: '12.50' }] } } })
  await audit('2026-10-20T08:00:00.000Z', 'product.styles.update', { audience: 'FLOOR', actorId: floorWorker, before: { name: 'Seed leather jacket' }, after: { name: 'Seed leather jacket, black' } })
  // Brand Two's product has a history too: a person of brand P1 never reads it.
  await audit('2026-10-21T08:00:00.000Z', 'product.styles.update', { styleId: brands.styleId, before: { name: 'B2' }, after: { name: 'B2 jacket' } })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('GET /product/styles/:styleId/history — the walls', () => {
  it('the party wall: brand Two\'s product is not found for a person of brand P1 (as an unknown one); no right → 403', async () => {
    expect((await get('brandOne', `/product/styles/${brands.styleId}/history`)).statusCode).toBe(404)
    expect((await get('brandOne', `/product/styles/${newId()}/history`)).statusCode).toBe(404)
    expect((await get('noView', `/product/styles/${jacket}/history`)).statusCode).toBe(403)
  })

  it('Sam\'s read: no cost line, no costLines key, never a price or an amount', async () => {
    const response = await get('sam', `/product/styles/${jacket}/history`)
    expect(response.statusCode, response.body).toBe(200)
    const body = response.json() as Json
    expect('costLines' in body).toBe(false)
    expect(body.lines.some((line: Json) => /COST/.test(line.code))).toBe(false)
    expect(response.body).not.toContain('12.50')
    expect(response.body).not.toContain('surcharge')
    expect(response.body).not.toContain('€')
  })

  it('the owner\'s read: the cost lines (the owner\'s own list, prod.js:116)', async () => {
    const response = await get('otto', `/product/styles/${jacket}/history`)
    expect(response.statusCode, response.body).toBe(200)
    const body = response.json() as Json
    expect(body.costLines).toEqual([expect.objectContaining({ code: 'STANDARD_COST_KEPT', subject: '2', source: 'OFFICE', by: 'Olivia Owner' })])
    expect(body.lines.some((line: Json) => /COST/.test(line.code))).toBe(false)
  })
})

describe('GET /product/styles/:styleId/history — the lines', () => {
  it('newest first, no "since" (the row of 2020 is a line), the office person by name, the floor without a person', async () => {
    const body = (await get('sam', `/product/styles/${jacket}/history`)).json() as Json
    const mine = body.lines.filter((line: Json) => ['NAME', 'CE_CLASS'].includes(line.code))
    expect(mine.map((line: Json) => [line.code, line.from, line.to, line.source, line.by])).toEqual([
      ['NAME', 'Seed leather jacket', 'Seed leather jacket, black', 'FLOOR', null],
      ['CE_CLASS', 'A', 'AA', 'OFFICE', 'Olivia Owner'],
      ['NAME', 'Seed jacket', 'Seed leather jacket', 'OFFICE', 'Olivia Owner'],
    ])
    const times = body.lines.map((line: Json) => line.at)
    expect([...times].sort().reverse()).toEqual(times)
    expect(body.lines.some((line: Json) => line.at.startsWith('2020-01-15'))).toBe(true)
  })

  // owr-s4-15b (look round 3 TP-5 a; design prod.js:173, techpack.js:128): a revision released is a change on Versions › What changed as
  // on the Tech pack's part 11 — from its own row when no audit row of the release names it (a seeded release has none), ONE line.
  it('a released revision is ONE line "Revision n released", from its own row; an audit row of the same release adds no second line', async () => {
    const [released] = await admin<{ id: string; styleId: string; revision: number; releasedAt: Date }>(
      `SELECT r.id, r."styleId", r.revision, r."releasedAt" FROM "StyleRevision" r JOIN "Style" s ON s.id = r."styleId" WHERE s."tenantId" = $1 AND r."releasedAt" IS NOT NULL ORDER BY r."releasedAt", r.id LIMIT 1`,
      [tenant],
    )
    expect(released, 'a seeded released revision').toBeDefined()
    const releases = async () => ((await get('otto', `/product/styles/${released!.styleId}/history`)).json() as Json).lines.filter((line: Json) => line.code === 'REVISION_RELEASED' && line.subject === String(released!.revision))
    let lines = await releases()
    expect(lines).toHaveLength(1)
    expect(lines[0].at).toBe(new Date(released!.releasedAt).toISOString())
    await audit(new Date(released!.releasedAt).toISOString(), 'product.bom.release', { styleId: released!.styleId, recordType: 'StyleRevision', recordId: released!.id, after: { revision: released!.revision } })
    lines = await releases()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ source: 'OFFICE', by: 'Olivia Owner' })
  })

  it('people: the office people of the revisions, by name (never "A colleague" where the office reads names)', async () => {
    const body = (await get('sam', `/product/styles/${jacket}/history`)).json() as Json
    const makers = await admin<{ id: string }>(`SELECT DISTINCT u.id FROM "StyleRevision" r JOIN "User" u ON u.id IN (r."createdById", r."releasedById") WHERE r."styleId" = $1`, [jacket])
    expect(body.people.map((person: Json) => person.id).sort()).toEqual(makers.map((row) => row.id).sort())
    for (const person of body.people) expect(typeof person.name).toBe('string')
  })
})

// owr-s5-f5 (PRODUCTS row 11, Q7; prod.js:123 reads cost.js:126 `clog(p, c.name, eur(c.amt), '—')`): costing.removeOtherCost deletes the
// row — its add and its take-out still are the owner's lines (costing/other-costs/ids: the ONE source with the Cost tab's last changes).
describe('owr-s5-f5 (Q7) — a taken-out other cost keeps its lines', () => {
  it('its row is gone; its add and its take-out show for the owner, newest first, with the amounts — never for Sam', async () => {
    const costId = newId()
    await audit('2026-10-22T08:00:00.000Z', 'costing.addOtherCost', { recordType: 'StyleOtherCost', recordId: costId, after: { styleId: jacket, name: 'Freight to the port', category: 'FREIGHT', amount: { $money: 'cost', value: '16' } } })
    await audit('2026-10-23T08:00:00.000Z', 'costing.removeOtherCost', { recordType: 'StyleOtherCost', recordId: costId, before: { name: 'Freight to the port', category: 'FREIGHT', amount: { $money: 'cost', value: '16' } } })
    expect(await admin('SELECT 1 FROM "StyleOtherCost" WHERE id = $1', [costId])).toEqual([])
    const otto = (await get('otto', `/product/styles/${jacket}/history`)).json() as Json
    const freight = otto.costLines.filter((line: Json) => line.code === 'OTHER_COST')
    expect(freight.map((line: Json) => [line.subject, line.from, line.to, line.by])).toEqual([
      ['Freight to the port', '16', null, 'Olivia Owner'],
      ['Freight to the port', null, '16', 'Olivia Owner'],
    ])
    const sam = await get('sam', `/product/styles/${jacket}/history`)
    expect(sam.statusCode, sam.body).toBe(200)
    expect(sam.body).not.toContain('Freight')
  })
})
