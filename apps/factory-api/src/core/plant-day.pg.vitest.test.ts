import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { FastifyInstance, FastifyPluginAsync } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { CHANGE_REASONS } from '@nexus/factory-domain/people/piecerates/rates'
import { addDays } from '@nexus/factory-domain/planning/buy'
// The factory-db seeds are no package export: a test reads them where they live.
import { seedUuid, type SeedContext } from '../../../../packages/factory-db/src/seeding'
import { LOCAL_COOKIE_SECRET } from '../env'
import { runCertificateExpiry } from '../modules/compliance/certificates/expiry'
import { addUser, startHarness, type Harness } from '../platform/auth/sessions/testing/harness'
import { buildApp } from './app'
import { routesFiles } from './autoload'
import { testAuthenticator, type SessionContext } from './context'

/**
 * One plant, and the two days it can be there. The same act and the same row are asked twice: once with the plant (and its company) in the last place on
 * earth where a day ends, once in the first where the next one begins. Between them it is never the same day, so this needs no clock of its own: the
 * server and the database both ask the true time, and what is late, over, begun or refused follows the plant's own day in both of them. What a list
 * finds by a day is asked in two-clocks.pg.vitest.test.ts. Run with `node scripts/factory/run-pg-tests.mjs core/plant-day`.
 */

type Json = Record<string, any>
const NS = 'plant-day'
const key = (name: string) => seedUuid(NS, name)
const ids = { tenant: key('tenant'), company: key('company:A'), site: key('site:A1') }
const SEEDS = fileURLToPath(new URL('../../../../packages/factory-db/seed/', import.meta.url))
const SRC = fileURLToPath(new URL('..', import.meta.url))
const [WEST, EAST] = ['Etc/GMT+12', 'Pacific/Kiritimati']
/** Today there: read again in each test, the hour turns. */
const today = (zone: string) => businessDate(new Date(), zone)

const role = templateOf('owner')!
let person = ''
const owner = (): SessionContext => ({
  audience: 'office',
  tenantId: ids.tenant,
  actorId: person,
  grants: [{ permissions: [...role.permissions, ...role.grains.map((grain) => `money.${grain}`)] as Permission[], companies: 'all', sites: 'all', parties: 'all' }],
})

let h: Harness
let app: FastifyInstance
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
async function call(method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const answer = await app.inject({ method, url, headers: { 'x-test-session': 'owner', 'idempotency-key': newId() }, ...(payload === undefined ? {} : { payload: payload as object }) })
  expect(answer.statusCode, `${method} ${url} ${answer.body}`).toBe(status)
  return answer.json() as Json
}
/** The company and its plants move: no row of theirs changes. */
async function standIn(zone: string): Promise<void> {
  await admin('UPDATE "Company" SET timezone = $1 WHERE id = $2', [zone, ids.company])
  await admin('UPDATE "Site" SET timezone = $1 WHERE "companyId" = $2', [zone, ids.company])
}
/** The same question in both places: first in the west, then in the east. */
async function inBoth<T>(ask: () => Promise<T>): Promise<readonly [T, T]> {
  await standIn(WEST)
  const there = await ask()
  await standIn(EAST)
  return [there, await ask()]
}

beforeAll(async () => {
  h = await startHarness('plant_day')
  const context: SeedContext = { db: h.database, namespace: NS }
  for (const file of readdirSync(SEEDS).filter((name) => name.endsWith('.ts')).sort()) {
    await ((await import(pathToFileURL(join(SEEDS, file)).href)) as { seed: (context: SeedContext) => Promise<unknown> }).seed(context)
  }
  person = (await addUser(h, { id: ids.tenant, slug: NS, companies: [{ id: ids.company, code: 'SCA' }] }, { email: 'olga.owner@seed-a.example.com', role: 'owner' })).id
  const files = await Promise.all(routesFiles(SRC).map(async (file) => ((await import(pathToFileURL(file).href)) as { default: FastifyPluginAsync }).default))
  app = await buildApp({ environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET }, { database: h.database, officeAuth: h.auth, routes: files, authenticate: testAuthenticator((request) => (request.headers['x-test-session'] === 'owner' ? owner() : null)) })
}, 600_000)
beforeEach(() => standIn(WEST))
afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

const hire = async (lastName: string, startDate: string): Promise<string> => (await call('POST', '/people/employees', { siteId: ids.site, firstName: 'Seed', lastName, startDate }, 201)).employee.id

describe('the people of a plant', () => {
  it('begin on the day it is there', async () => {
    const id = await hire('Morning', today(EAST))
    expect(await inBoth(async () => (await call('GET', `/people/employees/${id}`)).employee.lifecycle)).toEqual(['STARTING', 'ACTIVE'])
    const [there, here] = await inBoth(async () => (await call('GET', `/people/employees/counts?siteId=${ids.site}`)).tiles)
    expect(here.ACTIVE - there.ACTIVE).toBeGreaterThan(0)
    expect(here.ACTIVE - there.ACTIVE).toBe(there.STARTING - here.STARTING)
  })

  it('leave when their last day is over there: not an hour before, and the day itself is their plant’s', async () => {
    const start = addDays(today(WEST), -40)
    const [first, second] = [await hire('Evening', start), await hire('Night', start)]
    const left = await call('POST', `/people/employees/${first}/leaving`, { lastWorkingDay: today(WEST), onlyNeeded: true }, 201)
    const state = async () => {
      await call('POST', `/people/leavers/${left.leaver.id}/check`, {})
      return (await call('GET', `/people/employees/${first}`)).employee.status
    }
    expect(await inBoth(state)).toEqual(['ACTIVE', 'LEFT'])
    // Without a day it is today, there.
    expect((await call('POST', `/people/employees/${second}/leaving`, { onlyNeeded: true }, 201)).leaver.lastWorkingDay).toBe(today(EAST))
  })

  it('are asked for overtime of today, never of a day that is over there', async () => {
    const id = await hire('Overtime', addDays(today(WEST), -40))
    const ask = (date: string, status: number) => call('POST', '/people/overtime-requests', { siteId: ids.site, date, minutes: 30, reason: 'A made-up truck comes late', employeeIds: [id] }, status)
    await ask(today(WEST), 201)
    await standIn(EAST)
    expect((await ask(today(WEST), 400)).error.message).toContain('today or a later day')
    await ask(today(EAST), 201)
  })

  it('are paid by a rate from the day it begins there, and told of it on that day at the latest', async () => {
    const [{ id: operationId }] = (await admin<{ id: string }>('SELECT id FROM "Operation" WHERE "tenantId" = $1 ORDER BY id LIMIT 1', [ids.tenant])) as [{ id: string }]
    const table = async (code: string) => (await call('POST', '/people/piece-rates/tables', { siteId: ids.site, code, name: 'Made-up rates' }, 201)).table.id as string
    const draft = async (tableId: string, effectiveFrom: string): Promise<Json> =>
      (await call('POST', `/people/piece-rates/tables/${tableId}/versions`, { changeReason: CHANGE_REASONS[0], effectiveFrom, rates: [{ operationId, basis: 'FIXED', ratePerPiece: '0.40' }] }, 201)).version
    const tell = (version: Json, status: number) => call('POST', `/people/piece-rates/versions/${version.id}/publish`, { version: version.version }, status)
    const next = await draft(await table('DAY-1'), today(EAST))
    await tell(next, 201)
    expect(await inBoth(async () => (await call('GET', `/people/piece-rates/versions/${next.id}`)).version.inForceToday)).toEqual([false, true])
    // A rate of the day that is over in the east: told in time in the west, too late in the east. The database says the same.
    const [here, there] = [await draft(await table('DAY-2'), today(WEST)), await draft(await table('DAY-3'), today(WEST))]
    await tell(there, 409)
    await standIn(WEST)
    await tell(here, 201)
  })
})

describe('the machines of a plant', () => {
  it('are late with a check when its day is over there, and a check is recorded up to today there', async () => {
    const [{ id: machineId }] = (await admin<{ id: string }>(`SELECT id FROM "Machine" m WHERE m."siteId" = $1 AND m.status <> 'RETIRED' AND NOT EXISTS (SELECT 1 FROM "MachineCheckPlan" p WHERE p."machineId" = m.id) ORDER BY id LIMIT 1`, [ids.site])) as [{ id: string }]
    const [{ id: checkTypeId }] = (await admin<{ id: string }>(`SELECT id FROM "MachineCheckType" WHERE "tenantId" = $1 AND active ORDER BY code LIMIT 1`, [ids.tenant])) as [{ id: string }]
    const { plan } = await call('POST', '/plant/checks/plans', { machineId, checkTypeId, interval: 12, intervalUnit: 'MONTH', firstDueOn: today(WEST), reminderDays: 0 }, 201)
    const find = async () => (await call('GET', `/plant/checks/plans?machineId=${machineId}`)).plans[0]
    expect(await inBoth(async () => (await find()).due.state)).toEqual(['DUE_SOON', 'OVERDUE'])
    const [there, here] = await inBoth(async () => (await call('GET', `/plant/checks/counts?siteId=${ids.site}`)).tiles.OVERDUE)
    expect(here - there).toBeGreaterThan(0)
    const done = (performedOn: string, status: number) => call('POST', '/plant/checks/results', { planId: plan.id, performedOn, outcome: 'PASSED', performedBy: 'Made-up body' }, status)
    await standIn(WEST)
    await done(today(EAST), 400)
    await standIn(EAST)
    await done(today(EAST), 201)
  })
})

describe('the safety of a plant', () => {
  const [siteId, companyId] = [ids.site, ids.company]
  const dueAt = (place: string | null) => call('POST', '/safety/deadlines', { companyId, siteId: place, title: 'A made-up check of the stairs', kind: 'OTHER', dueOn: today(WEST) }, 201)

  it('a deadline is late when the day is over at its plant; one of the whole company on the company’s own day', async () => {
    const [ofPlant, ofCompany] = [await dueAt(siteId), await dueAt(null)]
    const state = async (made: Json) => (await call('GET', `/safety/deadlines/${made.deadline.id}`)).deadline.state
    expect(await inBoth(() => state(ofPlant))).toEqual(['DUE_SOON', 'OVERDUE'])
    expect(await inBoth(() => state(ofCompany))).toEqual(['DUE_SOON', 'OVERDUE'])
    // Only the plant is in the east: its own are late, the company's are not. The calendar and its tile say the same.
    await standIn(WEST)
    const before = (await call('GET', `/safety/calendar/counts?companyId=${companyId}`)).overdue
    await admin('UPDATE "Site" SET timezone = $1 WHERE id = $2', [EAST, siteId])
    expect([await state(ofPlant), await state(ofCompany)]).toEqual(['OVERDUE', 'DUE_SOON'])
    expect((await call('GET', `/safety/calendar/counts?companyId=${companyId}`)).overdue).toBeGreaterThan(before)
    const { items } = await call('GET', `/safety/calendar?from=${addDays(today(WEST), -2)}&to=${addDays(today(EAST), 2)}&companyId=${companyId}`)
    expect(items.filter((row: Json) => [ofPlant, ofCompany].some((made) => made.deadline.id === row.recordId)).map((row: Json) => [row.siteId, row.state]).sort()).toEqual([[siteId, 'OVERDUE'], [null, 'DUE_SOON']].sort())
  })

  it('an appointment ends when its last day is over there', async () => {
    const { appointment } = await call('POST', '/safety/appointments', { companyId, siteId, role: 'FIRST_AID', outsideName: 'Made-up Helper', fromDate: addDays(today(WEST), -9), untilDate: today(WEST) }, 201)
    const listed = async () => (await call('GET', `/safety/organisation?siteId=${siteId}`)).appointments.some((row: Json) => row.id === appointment.id)
    expect(await inBoth(async () => [(await call('GET', `/safety/appointments/${appointment.id}`)).appointment.inForce, await listed()])).toEqual([[true, true], [false, false]])
  })

  it('a measure and a review are late there, and a training is of today there at the latest', async () => {
    const { assessment } = await call('POST', '/safety/risk/assessments', { companyId, siteId, name: 'A made-up hall', nextReviewOn: today(WEST) }, 201)
    const { measure } = await call('POST', '/safety/risk/measures', { assessmentId: assessment.id, title: 'A made-up rail', dueOn: today(WEST), source: 'OTHER' }, 201)
    const late = async () => (await call('GET', `/safety/risk/measures?siteId=${siteId}&view=overdue`)).measures.some((row: Json) => row.id === measure.id)
    expect(await inBoth(late)).toEqual([false, true])
    const [there, here] = await inBoth(async () => (await call('GET', `/safety/risk/counts?siteId=${siteId}`)).measuresOverdue)
    expect(here - there).toBeGreaterThan(0)
    const employeeId = await hire('Trainee', addDays(today(WEST), -40))
    const [{ id: courseId }] = (await admin<{ id: string }>(`SELECT id FROM "SafetyCourse" WHERE "tenantId" = $1 AND "companyId" IS NULL AND status = 'ACTIVE' ORDER BY code LIMIT 1`, [ids.tenant])) as [{ id: string }]
    const train = (status: number) => call('POST', '/safety/training/records', { courseId, completedOn: today(EAST), hours: '4', trainerName: 'Made-up Trainer', language: 'it', people: [{ employeeId, result: 'PASSED', languageChecked: true }] }, status)
    await standIn(WEST)
    await train(400)
    await standIn(EAST)
    await train(201)
  })
})

describe('the goods of a plant', () => {
  it('are held up to a day of that plant, and late when it is over there', async () => {
    const [{ code: reasonCode }] = (await admin<{ code: string }>(`SELECT code FROM "ReasonCode" WHERE "tenantId" = $1 AND "list" = 'HOLD' AND active AND NOT "needsDetail" ORDER BY code LIMIT 1`, [ids.tenant])) as [{ code: string }]
    const lots = await admin<{ id: string }>(`SELECT id FROM "Lot" WHERE "siteId" = $1 AND "qualityStatus" = 'RELEASED' ORDER BY id LIMIT 2`, [ids.site])
    const place = (lot: number, expectedReleaseOn: string, status: number) => call('POST', '/quality/holds', { subjectType: 'Lot', subjectIds: [lots[lot]!.id], reasonCode, expectedReleaseOn }, status)
    const { hold } = await place(0, today(WEST), 201)
    expect(await inBoth(async () => (await call('GET', `/quality/holds/${hold.id}`)).hold.overdue)).toEqual([false, true])
    const [there, here] = await inBoth(async () => (await call('GET', `/quality/holds/counts?siteId=${ids.site}`)).counts.overdue)
    expect(here - there).toBeGreaterThan(0)
    await place(1, today(WEST), 400)
    await place(1, today(EAST), 201)
  })
})

describe('the work of a company', () => {
  it('is due on its own day: a corrective action, and a task about it', async () => {
    const open = (dueOn: string, status: number) => call('POST', '/quality/capa', { companyId: ids.company, type: 'CAPA', title: 'A made-up cause', dueOn }, status)
    const { record } = await open(today(WEST), 201)
    expect(await inBoth(async () => (await call('GET', `/quality/capa/${record.capa.id}`)).record.capa.overdue)).toEqual([false, true])
    await open(today(WEST), 400)
    const { task } = await call('POST', '/tasks', { title: 'Ask the lab (made-up)', companyId: ids.company, assigneeId: person, dueDate: today(WEST) }, 201)
    expect(await inBoth(async () => (await call('GET', `/tasks/${task.id}`)).task.tile)).toEqual(['TODAY', 'OVERDUE'])
    expect(await inBoth(async () => (await call('GET', '/tasks?scope=MINE&tile=OVERDUE')).items.some((row: Json) => row.id === task.id))).toEqual([false, true])
  })

  it('leans on a certificate up to its last day there: the gate says so at once, and the night expires it', async () => {
    const [found] = await admin<{ id: string; style: string; colourway: string; size: string }>(
      `SELECT c.id, s.id AS style, w.id AS colourway, coalesce(v.sizes[1], s.sizes[1]) AS size FROM "Certificate" c JOIN "CertificateCoverage" v ON v."certificateId" = c.id AND v.status = 'ACTIVE'
         JOIN "Style" s ON s.id = v."styleId" AND s."ppeCategory" <> 'NOT_PPE' JOIN "Colourway" w ON w."styleId" = s.id AND (cardinality(v."colourwayIds") = 0 OR w.id = ANY(v."colourwayIds"))
        WHERE c."tenantId" = $1 AND c.status = 'VALID' ORDER BY c.id, w.id LIMIT 1`,
      [ids.tenant],
    )
    // It becomes this company's, and its last day this one, by hand and past the database's own rules: a certificate in force never changes.
    await admin('BEGIN')
    await admin(`SET LOCAL session_replication_role = 'replica'`)
    await admin('UPDATE "Certificate" SET "validTo" = $1, "companyId" = $2 WHERE id = $3', [today(WEST), ids.company, found!.id])
    await admin('UPDATE "Style" SET "companyId" = $1 WHERE id = $2', [ids.company, found!.style])
    await admin('COMMIT')
    const gate = async () => (await call('POST', '/compliance/certificates/gate', { styleId: found!.style, colourwayId: found!.colourway, size: found!.size })).allowed
    expect(await inBoth(gate)).toEqual([true, false])
    const run = async () => {
      await runCertificateExpiry({ database: h.database, log: { info: () => undefined, warn: () => undefined, error: () => undefined } } as unknown as Parameters<typeof runCertificateExpiry>[0])
      return (await admin<{ status: string }>('SELECT status::text AS status FROM "Certificate" WHERE id = $1', [found!.id]))[0]!.status
    }
    expect(await inBoth(run)).toEqual(['VALID', 'EXPIRED'])
  })
})
