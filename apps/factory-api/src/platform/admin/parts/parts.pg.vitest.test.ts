import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { PARTS } from '@nexus/factory-domain/org/parts'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { startHarness, type Harness } from '../../auth/sessions/testing/harness'
import { partsOn } from './parts'
await vi.hoisted(async () => (await import('@nexus/factory-db/testing')).seedsAsWritten())

/**
 * The parts of the app a company uses, with the app's real routes on a throwaway PostgreSQL 17 database:
 *   1. a new company has none; a record of a part switches it on, for that company alone;
 *   2. a choice wins over the records, names who made it, and goes back to exactly what was before (Undo);
 *   3. who may see the company reads it, who may change the company chooses; nobody else, and no other company.
 * Made-up names. Run with `node scripts/factory/run-pg-tests.mjs platform/admin/parts`.
 */

let h: Harness
let app: FastifyInstance
const NS = 'parts'
const T = seedUuid(NS, 'tenant')
const A = seedUuid(NS, 'company:A')
const B = seedUuid(NS, 'company:B')
type Json = Record<string, any>
const admin = async (sql: string, values: unknown[] = []): Promise<Json[]> => (await h.db.admin.query(sql, values)).rows as Json[]

const who = { boss: newId(), looks: newId(), onlyB: newId(), nobody: newId() }
const office = (actorId: string, permissions: Permission[], companies: Grant['companies'] = 'all'): SessionContext => ({ audience: 'office', tenantId: T, actorId, grants: [{ permissions, companies, sites: 'all', parties: 'all' }] }) as unknown as SessionContext
const SESSIONS: Record<string, SessionContext> = {
  boss: office(who.boss, ['companies.view', 'companies.manage']),
  looks: office(who.looks, ['companies.view']),
  onlyB: office(who.onlyB, ['companies.view', 'companies.manage'], [B]),
  nobody: office(who.nobody, ['orders.view']),
}
const call = (as: string, method: 'GET' | 'PUT', url: string, payload?: unknown) => app.inject({ method, url, headers: { 'x-test-session': as }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(as: string, method: 'GET' | 'PUT', url: string, payload?: unknown): Promise<Json> {
  const answer = await call(as, method, url, payload)
  expect(answer.statusCode, answer.body.slice(0, 600)).toBe(200)
  return answer.json()
}
const listOf = (companyId: string, as = 'boss') => ok(as, 'GET', `/org/companies/${companyId}/parts`)
const partOf = async (companyId: string, part: string) => (await listOf(companyId)).parts.find((row: Json) => row.part === part)
const onOf = async (companyId: string): Promise<string[]> => (await listOf(companyId)).parts.filter((row: Json) => row.on).map((row: Json) => row.part)
const choose = (companyId: string, part: string, on: boolean | null, version: number, as = 'boss') => ok(as, 'PUT', `/org/companies/${companyId}/parts/${part}`, { on, version })

beforeAll(async () => {
  h = await startHarness('company_parts')
  await seedCore({ db: h.database, namespace: NS })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
  for (const [name, id] of Object.entries(who)) await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, $4, 'ACTIVE')`, [id, T, `${name.toLowerCase()}@seed.example`, `Seed ${name}`])
}, 300_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('while nobody chose', () => {
  it('a part is on exactly when the company has a record of it, and a record of one company says nothing about another', async () => {
    const fresh = newId()
    await admin(`INSERT INTO "Company" (id, "tenantId", code, "legalName", country, currency, timezone, locale, "updatedAt") SELECT $1, "tenantId", 'NEW', 'Seed New', country, currency, timezone, locale, now() FROM "Company" WHERE id = $2`, [fresh, A])
    expect((await listOf(fresh)).parts.map((row: Json) => row.part)).toEqual([...PARTS])
    expect(await onOf(fresh)).toEqual([])
    const before = await onOf(A)
    expect(before).not.toContain('samples')
    await admin(`INSERT INTO "Project" (id, "tenantId", "companyId", number, name, "leadId", "targetDate", "updatedAt") VALUES ($1, $2, $3, 'PRJ-1', 'Seed project', $4, '2027-03-01', now())`, [newId(), T, A, who.boss])
    expect(await onOf(A)).toEqual(PARTS.filter((part) => part === 'samples' || before.includes(part)))
    expect(await partOf(A, 'samples')).toMatchObject({ on: true, inUse: true, chosen: null, version: 0, changedBy: null })
    expect(await onOf(fresh)).toEqual([])
    // The one read for the rest of the server says the same.
    expect(await callerFor(h.database, SESSIONS.boss as never).withClient((client) => partsOn(client, A))).toEqual(await onOf(A))
  })
})

describe('a choice', () => {
  it('wins over the records, is named, and goes back to exactly what was before', async () => {
    const off = await choose(A, 'samples', false, 0)
    // The project is not finished: whoever switches the part off reads that one job of it is still open. While it is on, nobody is asked.
    expect(off).toMatchObject({ before: null, part: { on: false, inUse: true, open: 1, chosen: false, version: 1, changedBy: { name: 'Seed boss' } } })
    expect((await listOf(A)).parts.filter((row: Json) => row.on).every((row: Json) => row.open === 0)).toBe(true)
    await admin(`UPDATE "Project" SET status = 'ON_HOLD' WHERE "companyId" = $1`, [A])
    expect(await partOf(A, 'samples')).toMatchObject({ open: 1 })
    expect(await onOf(A)).not.toContain('samples')
    // Undo: what was before is sent back. Nobody has chosen again, and the records decide.
    expect(await choose(A, 'samples', off.before, 1)).toMatchObject({ before: false, part: { on: true, chosen: null, version: 2 } })
    // The other way: a part without a record is switched on, and off again.
    expect(await choose(A, 'planAhead', true, 0)).toMatchObject({ before: null, part: { on: true, inUse: false } })
    expect(await onOf(B)).not.toContain('planAhead')
    expect(await choose(A, 'planAhead', false, 1)).toMatchObject({ before: true, part: { on: false, version: 2 } })
    const trail = await admin(`SELECT before, after, "actorId" FROM "AuditLog" WHERE "recordType" = 'CompanyPart' ORDER BY at, id`)
    expect(trail.map((row) => [row.before.chosen, row.after.chosen])).toEqual([[null, false], [false, null], [null, true], [true, false]])
    // Nothing of the part itself was touched.
    expect((await admin(`SELECT count(*)::int AS n FROM "Project" WHERE "companyId" = $1`, [A]))[0]!.n).toBe(1)
  })

  it('the same again changes nothing; an old version is refused; a part that is none is refused, also by the database', async () => {
    const now = await partOf(A, 'planAhead')
    expect(await choose(A, 'planAhead', false, now.version)).toMatchObject({ before: false, part: { version: now.version } })
    expect(await admin(`SELECT after FROM "AuditLog" WHERE action = 'org.choosePart.unchanged'`)).toEqual([{ after: { part: 'planAhead', chosen: false, unchanged: true } }])
    expect((await call('boss', 'PUT', `/org/companies/${A}/parts/planAhead`, { on: true, version: 0 })).statusCode).toBe(409)
    expect((await call('boss', 'PUT', `/org/companies/${A}/parts/everything`, { on: true, version: 0 })).statusCode).toBe(400)
    await expect(admin(`INSERT INTO "CompanyPart" (id, "tenantId", "companyId", part) VALUES ($1, $2, $3, 'everything')`, [newId(), T, A])).rejects.toThrow(/CompanyPart_part_check/)
  })
})

describe('who', () => {
  it('who sees the company reads it, who may change the company chooses; nobody else, and not another company', async () => {
    expect((await listOf(A, 'looks')).mayChange).toBe(false)
    expect((await call('looks', 'PUT', `/org/companies/${A}/parts/clock`, { on: true, version: 0 })).statusCode).toBe(403)
    expect((await call('onlyB', 'GET', `/org/companies/${A}/parts`)).statusCode).toBe(404)
    expect((await call('onlyB', 'PUT', `/org/companies/${A}/parts/clock`, { on: true, version: 0 })).statusCode).toBe(404)
    expect((await listOf(B, 'onlyB')).mayChange).toBe(true)
    expect((await call('nobody', 'GET', `/org/companies/${A}/parts`)).statusCode).toBe(403)
  })
})
