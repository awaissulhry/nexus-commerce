import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedPeople } from '../../../../../../packages/factory-db/seed/people'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { PERSONAL_COLUMNS } from '../../../platform/privacy/erasure/sources/own'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'

/**
 * owr-b-47 (step B of owr-b-44; the design's Edit profile "Phone (not needed)", prototype org.js:251): Employee.phone is PERSONAL — read
 * and written only with fields.personal.view on the person. Through the app's real routes on a throwaway PostgreSQL 17 (the runtime
 * login: row-level security is real), on the factory-db seeds' people. Two office people with the same HR rights, ONE of them with
 * fields.personal.view. Every name and number is made up. Run with `node scripts/factory/run-pg-tests.mjs people/employees/employee-phone`.
 *
 *   EP-1  without the right: the person's read has NO phone key; a change with a phone is refused (403) and nothing changes
 *   EP-2  with the right: the change sets it; the read and the answer show it; the history keeps only that a phone is set
 *   EP-3  never in a list, not even for the right; without the right other fields still change and the phone stays
 *   EP-4  more than 30 characters: refused (400)
 *   EP-5  the floor's database role cannot read the column; an erasure blanks it
 */

let h: Harness
let app: FastifyInstance
const NS = 'owr-b-47-phone'
const idOf = (key: string): string => seedUuid(NS, key)
const TENANT = idOf('tenant')
const PHONE = '+39 02 0000 0047'

const HR: Permission[] = ['people.view', 'people.employees.manage', 'audit.read']
const grant = (permissions: Permission[]): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
const SESSIONS: Record<string, SessionContext> = {
  hr: { audience: 'office', tenantId: TENANT, actorId: newId(), grants: [grant(HR)] },
  personal: { audience: 'office', tenantId: TENANT, actorId: newId(), grants: [grant([...HR, 'fields.personal.view'])] },
}

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const run = randomBytes(4).toString('hex')
let keys = 0
const call = (session: string, method: 'GET' | 'PATCH', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': `ep-${run}-${++keys}` }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
const keysOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.flatMap(keysOf) : value && typeof value === 'object' ? Object.entries(value).flatMap(([key, item]) => [key, ...keysOf(item)]) : []
const stored = async (id: string) => (await admin<{ phone: string | null; version: number; jobRole: string | null }>(`SELECT phone, version, "jobRole" FROM "Employee" WHERE id = $1`, [id]))[0]!

let employeeId = ''

beforeAll(async () => {
  h = await startHarness('owr_b47_phone')
  await seedCore({ db: h.database, namespace: NS })
  await seedPeople({ db: h.database, namespace: NS })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
  const list = (await call('hr', 'GET', '/people/employees')).json()
  employeeId = list.employees.find((row: Json) => row.lifecycle === 'ACTIVE').id
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('owr-b-47: a person\'s phone is personal (fields.personal.view)', () => {
  it('EP-1: without the right the read has NO phone key, and a change with a phone is refused — nothing changes', async () => {
    const read = (await call('hr', 'GET', `/people/employees/${employeeId}`)).json()
    expect(Object.keys(read.employee)).not.toContain('phone')
    const before = await stored(employeeId)
    const refused = await call('hr', 'PATCH', `/people/employees/${employeeId}`, { version: before.version, phone: PHONE })
    expect(refused.statusCode, refused.body).toBe(403)
    expect(await stored(employeeId)).toEqual(before)
  })

  it('EP-2: with the right the change sets it; the read and the answer show it; the history keeps only that one is set', async () => {
    const before = await stored(employeeId)
    const changed = await call('personal', 'PATCH', `/people/employees/${employeeId}`, { version: before.version, phone: ` ${PHONE} ` })
    expect(changed.statusCode, changed.body).toBe(200)
    expect(changed.json().employee.phone).toBe(PHONE)
    expect((await stored(employeeId)).phone).toBe(PHONE)
    expect((await call('personal', 'GET', `/people/employees/${employeeId}`)).json().employee.phone).toBe(PHONE)
    const audits = await admin<{ before: Json; after: Json }>(`SELECT before, after FROM "AuditLog" WHERE "tenantId" = $1 AND "recordId" = $2 AND action = 'people.updateEmployee' ORDER BY "at" DESC, id DESC LIMIT 1`, [TENANT, employeeId])
    expect(audits[0]!.before).toMatchObject({ hasPhone: false })
    expect(audits[0]!.after).toMatchObject({ hasPhone: true })
    expect(JSON.stringify(audits)).not.toContain('0000 0047')
  })

  it('EP-3: never in a list, not even with the right; without the right other fields still change and the phone stays', async () => {
    for (const session of ['hr', 'personal']) expect(keysOf((await call(session, 'GET', '/people/employees')).json()).filter((key) => key === 'phone')).toEqual([])
    expect(Object.keys((await call('hr', 'GET', `/people/employees/${employeeId}`)).json().employee)).not.toContain('phone')
    const before = await stored(employeeId)
    const changed = await call('hr', 'PATCH', `/people/employees/${employeeId}`, { version: before.version, jobRole: 'Made-up cutter' })
    expect(changed.statusCode, changed.body).toBe(200)
    expect(Object.keys(changed.json().employee)).not.toContain('phone')
    expect(await stored(employeeId)).toMatchObject({ phone: PHONE, jobRole: 'Made-up cutter' })
  })

  it('EP-4: more than 30 characters is refused (400), nothing changes', async () => {
    const before = await stored(employeeId)
    const refused = await call('personal', 'PATCH', `/people/employees/${employeeId}`, { version: before.version, phone: '+39 '.padEnd(31, '0') })
    expect(refused.statusCode, refused.body).toBe(400)
    expect(await stored(employeeId)).toEqual(before)
  })

  it('EP-5: the floor\'s database role cannot read the column; an erasure blanks it with the names', async () => {
    const client = h.db.admin
    try {
      await client.query('BEGIN')
      await client.query('SET LOCAL ROLE factory_floor_runtime')
      await expect(client.query(`SELECT phone FROM "Employee" LIMIT 1`)).rejects.toThrow(/permission denied/)
    } finally {
      await client.query('ROLLBACK').catch(() => undefined)
    }
    expect(PERSONAL_COLUMNS.Employee).toEqual(expect.arrayContaining(['firstName', 'lastName', 'displayName', 'phone']))
  })
})
