import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seedDepartmentId } from '../../../../../../packages/factory-db/seed/product'
import { seed as seedSkills } from '../../../../../../packages/factory-db/seed/skills'
import { seed as seedPeople, type PeopleSeed } from '../../../../../../packages/factory-db/seed/people'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'

/**
 * owr-s3-fin3 (finish audit row 6, "Way B"; prototype org.js:176-177 "Can work in", :328) — the departments a person can work in
 * (EmployeeDepartment) on the local stack with the app's real routes: a throwaway PostgreSQL 17 database from the migrations (the
 * runtime login: row-level security and the grants are real), the factory-db seeds of one tenant up to the skills (people E1–E5, the
 * departments, the floor workers: A1's operator is E1, A1's lead is E2). Only an office person with people.employees.manage presses
 * them on and off; people.view reads them; a floor person reads only their own (the Me page), and the floor role reads nothing of the
 * table. Every person is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/people/employees/departments`.
 */

let h: Harness
let app: FastifyInstance
let people: PeopleSeed

const NS = 'owr-s3-fin3-departments'
const idOf = (key: string): string => seedUuid(NS, key)
const T = {
  tenant: idOf('tenant'),
  companyA: idOf('company:A'),
  companyB: idOf('company:B'),
  siteA1: idOf('site:A1'),
  operator: idOf('worker:A1:operator'),
  lead: idOf('worker:A1:lead'),
  device: idOf('device:A1:cutting'),
}
const dept = (number: number): string => seedDepartmentId(NS, number)

const grant = (permissions: Permission[], companies: Grant['companies'] = 'all'): Grant => ({ permissions, companies, sites: 'all', parties: 'all' })
const office = (grants: Grant[]): SessionContext => ({ audience: 'office', tenantId: T.tenant, actorId: newId(), grants })
const floor = (workerId: string): SessionContext => ({ audience: 'floor', tenantId: T.tenant, actorId: workerId, siteId: T.siteA1, deviceId: T.device, grants: [grant(['floor.work'], [T.companyA])] })
const SESSIONS: Record<string, SessionContext> = {
  manager: office([grant(['people.view', 'people.employees.manage'])]),
  viewer: office([grant(['people.view'])]),
  companyB: office([grant(['people.view', 'people.employees.manage'], [T.companyB])]),
  operator: floor(T.operator),
  lead: floor(T.lead),
}

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const run = randomBytes(4).toString('hex')
let keys = 0
const call = (session: string, method: 'GET' | 'PUT', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': `t-${run}-${++keys}` }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'PUT', url: string, payload?: unknown): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(200)
  return response.json()
}
const pathsOf = (body: Json): string[] => (body.error?.issues ?? []).map((issue: Json) => String(issue.path))
const url = (employeeId: string) => `/people/employees/${employeeId}/departments`

beforeAll(async () => {
  h = await startHarness('people_departments')
  await seedCore({ db: h.database, namespace: NS })
  people = await seedPeople({ db: h.database, namespace: NS })
  await seedSkills({ db: h.database, namespace: NS }) // the plant and the product (its departments) come with it
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, clock: h.clock, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('the departments a person can work in (owr-s3-fin3, Way B)', () => {
  it('people.view reads them (none yet) and is offered nothing; it may not press them (403), nothing is written', async () => {
    const read = await ok('viewer', 'GET', url(people.employeeIds.e1))
    expect(read).toEqual({ departments: [], offered: null, may: { change: false } })
    expect((await call('viewer', 'PUT', url(people.employeeIds.e1), { departmentIds: [dept(2)] })).statusCode).toBe(403)
    expect(await admin('SELECT count(*)::int AS n FROM "EmployeeDepartment"')).toEqual([{ n: 0 }])
  })

  it('people.employees.manage is offered every open department and presses them on and off; nothing is deleted; the History says it', async () => {
    const before = await ok('manager', 'GET', url(people.employeeIds.e1))
    expect(before.may).toEqual({ change: true })
    expect((before.offered as Json[]).map((row) => row.id)).toEqual(expect.arrayContaining([dept(2), dept(4)]))
    const on = await ok('manager', 'PUT', url(people.employeeIds.e1), { departmentIds: [dept(4), dept(2)] })
    expect((on.departments as Json[]).map((row) => row.shortName)).toEqual(['Cutting', 'Stitching'])
    expect(Object.keys(on.departments[0]).sort()).toEqual(['icon', 'id', 'name', 'nameI18n', 'number', 'shortName', 'tone'])
    const off = await ok('manager', 'PUT', url(people.employeeIds.e1), { departmentIds: [dept(2)] })
    expect((off.departments as Json[]).map((row) => row.shortName)).toEqual(['Cutting'])
    const rows = await admin<{ department: string; until: Date | null; ended: string | null }>(`SELECT "departmentId" AS department, until, "endedById" AS ended FROM "EmployeeDepartment" WHERE "employeeId" = $1 ORDER BY "createdAt", "departmentId"`, [people.employeeIds.e1])
    expect(rows).toHaveLength(2)
    expect(rows.find((row) => row.department === dept(2))).toMatchObject({ until: null, ended: null })
    expect(rows.find((row) => row.department === dept(4))!.until).not.toBeNull()
    // The same set again changes nothing (its audit row says unchanged; the History shows no line for it).
    await ok('manager', 'PUT', url(people.employeeIds.e1), { departmentIds: [dept(2)] })
    expect(await admin('SELECT count(*)::int AS n FROM "EmployeeDepartment" WHERE "employeeId" = $1', [people.employeeIds.e1])).toEqual([{ n: 2 }])
    const audit = await admin<{ before: Json; after: Json }>(`SELECT before, after FROM "AuditLog" WHERE action = 'people.setDepartments' AND "recordId" = $1 ORDER BY at, id`, [people.employeeIds.e1])
    expect(audit.map((row) => [row.before.departments, row.after.departments, row.after.unchanged ?? false])).toEqual([
      [[], ['Cutting', 'Stitching'], false],
      [['Cutting', 'Stitching'], ['Cutting'], false],
      [['Cutting'], ['Cutting'], true],
    ])
    const history = ((await ok('viewer', 'GET', `/people/employees/${people.employeeIds.e1}/history`)).rows as Json[]).map((row) => row.words)
    expect(history).toEqual(expect.arrayContaining(['Can work in: No department → Cutting, Stitching', 'Can work in: Cutting, Stitching → Cutting']))
    expect(history.filter((words) => String(words).startsWith('Can work in:'))).toHaveLength(2)
  })

  it('refused in words: a department that is not open (or unknown); a person who left; another company’s manager reads no such person', async () => {
    const unknown = await call('manager', 'PUT', url(people.employeeIds.e1), { departmentIds: [newId()] })
    expect(unknown.statusCode).toBe(409)
    expect(pathsOf(unknown.json())).toContain('refusal/DEPARTMENT_NOT_OPEN')
    const left = await call('manager', 'PUT', url(people.employeeIds.e5), { departmentIds: [dept(2)] })
    expect(left.statusCode).toBe(409)
    expect(pathsOf(left.json())).toContain('refusal/LEFT')
    expect((await call('companyB', 'GET', url(people.employeeIds.e1))).statusCode).toBe(404)
    expect((await call('companyB', 'PUT', url(people.employeeIds.e1), { departmentIds: [] })).statusCode).toBe(404)
  })

  it('a floor person reads only their own: E1’s phone says Cutting; E2’s (none chosen) every active department; the floor role reads nothing of the table', async () => {
    const mine = await ok('operator', 'GET', '/floor/me/profile')
    expect(mine.departmentsFrom).toBe('SKILLS')
    expect((mine.departments as Json[]).map((row) => row.id)).toEqual([dept(2)])
    const other = await ok('lead', 'GET', '/floor/me/profile')
    expect(other.departmentsFrom).toBe('ALL')
    expect((other.departments as Json[]).length).toBeGreaterThan(1)
    // The floor never reads another person's departments: no floor route names them, and the floor role has no grant on the table.
    expect((await call('operator', 'GET', url(people.employeeIds.e2))).statusCode).toBe(403)
    await expect(h.database.withScope({ audience: 'floor', tenantId: T.tenant, actorId: T.operator, siteId: T.siteA1 }, (client) => client.employeeDepartment.findMany())).rejects.toThrow(/permission denied/)
  })
})
