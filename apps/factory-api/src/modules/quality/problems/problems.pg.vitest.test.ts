import { randomBytes } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FactoryDatabase } from '@nexus/factory-db'
import { ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { answeredOf } from './read'
import { addUser, Browser, enrolTotp, startHarness, stepUp, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'

/**
 * A problem answered in one press, on the app's real routes (a throwaway PostgreSQL 17 database from the migrations; row-level security and
 * the guards are real; every seed), with the rights the app's own roles give: quality answers, the production manager is the second person,
 * and a real quality person with two-factor signs the closing. Every name and number is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/quality/problems`.
 */

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
const SEED_DIR = fileURLToPath(new URL('../../../../../../packages/factory-db/seed', import.meta.url))
const NS = 'problems-a'
const id = (key: string) => seedUuid(NS, key)
const A = {
  tenant: id('tenant'),
  companyA: id('company:A'),
  companyB: id('company:B'),
  siteA1: id('site:A1'),
  P1: id('party:P1'),
  P2: id('party:P2'),
  wo1: id('production:work-order:WO-0001'),
  seedNcr2: id('holds:ncr:NCR-0002'),
  complaint: id('returns:CMP-0001'),
}
const TENANT: TestTenant = { id: A.tenant, slug: NS, companies: [{ id: A.companyA, code: 'A' }, { id: A.companyB, code: 'B' }] }

let h: Harness
let app: FastifyInstance
let signer: { browser: Browser; secret: string }
const grant = (permissions: readonly Permission[]): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
/** The rights the app's own role gives, never a made-up set. */
const roleOf = (key: string): Permission[] => [...ROLE_TEMPLATES.find((role) => role.key === key)!.permissions]
const ACTORS: Record<string, string> = {}
const as = (key: string, role: string) => (): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: ACTORS[key]!, grants: [grant(roleOf(role))] })
const ONE_BRAND = newId()
const SESSIONS: Record<string, () => SessionContext> = {
  quinn: as('quinn', 'quality_inspector'),
  mario: as('mario', 'production_manager'),
  sales: as('sales', 'sales'),
  owner: as('owner', 'owner'),
  // Quality, for one customer only.
  oneBrand: () => ({ audience: 'office', tenantId: A.tenant, actorId: ACTORS.quinn!, grants: [{ ...grant(roleOf('quality_inspector')), parties: [ONE_BRAND] }] }) as SessionContext,
}

const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const run = randomBytes(4).toString('hex')
let keys = 0
const freshKey = () => `w2b113-${run}-${++keys}`
const call = (session: string, method: Method, url: string, payload?: unknown, key = freshKey()) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method !== 'GET' ? { 'idempotency-key': key } : {}) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json() as Json
}
async function refused(session: string, method: Method, url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return (response.json() as Json).error
}
const firstAidOf = async (id: string) => (await admin<{ note: string }>(`SELECT "evidenceNote" AS note FROM "NcrContainmentAction" WHERE "ncrId" = $1 ORDER BY "createdAt"`, [id])).map((row) => row.note)
const refusalOf = (error: Json): string => String(error.issues?.[0]?.path ?? '')

let bundle: { id: string; code: string }

beforeAll(async () => {
  h = await startHarness('quality_problems')
  for (const file of readdirSync(SEED_DIR).filter((name) => name.endsWith('.ts')).sort()) {
    const module = (await import(pathToFileURL(join(SEED_DIR, file)).href)) as { seed: (context: { db: FactoryDatabase; namespace: string }) => Promise<unknown> }
    await module.seed({ db: h.database, namespace: NS })
  }
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }))
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null) },
  )
  const person = async (key: string, name: string, role: string) => {
    const user = await addUser(h, TENANT, { email: `${key}.${run}@example.com`, role })
    await admin(`UPDATE "User" SET "displayName" = $2 WHERE id = $1`, [user.id, name])
    ACTORS[key] = user.id
    return user
  }
  const quinn = await person('quinn', 'Quinn Quality', 'quality_inspector')
  await person('mario', 'Mario Production', 'production_manager')
  await person('sales', 'Sara Sales', 'sales')
  await person('owner', 'Olivia Owner', 'owner')
  const browser = new Browser(h.app)
  const signed = await browser.signIn(TENANT.slug, quinn.email, quinn.password)
  if (signed.body.status !== 'signed_in') throw new Error(`sign-in: ${signed.status} ${JSON.stringify(signed.body)}`)
  signer = { browser, secret: await enrolTotp(h, browser) }
  bundle = (await admin<{ id: string; code: string }>(`SELECT id, code FROM "Bundle" WHERE "workOrderId" = $1 AND code = 'SEED-BN-0001'`, [A.wo1]))[0]!
}, 1_500_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
})

const raise = async (title: string, more: Json = {}) => (await ok('quinn', 'POST', '/quality/ncr', { from: { recordType: 'Bundle', recordId: bundle.id }, title, quantityAffected: '1', severity: 'MAJOR', ...more }, 201)).record.ncr.id as string
const read = (id: string, session = 'quinn') => ok(session, 'GET', `/quality/problems/${id}`)
const listed = async (tab: string, session = 'quinn') => ((await ok(session, 'GET', `/quality/problems?tab=${tab}&siteId=${A.siteA1}`)).problems as Json[]).map((row) => row.id)
const reworksOf = (id: string) => admin(`SELECT status::text AS status, "scrapQuantity", quantity FROM "ReworkOrder" WHERE "recordId" = $1`, [id])

describe('what the page asks', () => {
  it('shows the problem with its goods, who told it, and only the answers the reader may give; the others say whom to ask', async () => {
    const id = await raise('The logo is on the wrong arm')
    const answer = await read(id)
    expect(answer.problem).toMatchObject({ tab: 'TO_DECIDE', title: 'The logo is on the wrong arm', basket: { code: 'SEED-BN-0001' }, toldBy: 'Quinn Quality', stopped: false, answered: null })
    expect(answer.problem.workOrder.number).toMatch(/WO/)
    expect(Object.fromEntries(answer.answers.map((one: Json) => [one.answer, one.may]))).toEqual({ REPAIR: true, MAKE_AGAIN: false, AS_IS: true, SCRAP: true })
    const again = answer.answers.find((one: Json) => one.answer === 'MAKE_AGAIN')
    expect(again.ask.map((person: Json) => person.name)).toEqual(expect.arrayContaining(['Mario Production', 'Olivia Owner']))
    expect(answer.steps.filter((step: Json) => step.proposed)).toHaveLength(1)
    // A reader who decides nothing sees the problem and no press.
    const sales = await read(id, 'sales')
    expect(sales.answers.some((one: Json) => one.may)).toBe(false)
    await refused('sales', 'POST', `/quality/problems/${id}/answer`, { answer: 'AS_IS' }, 403)
    await refused('quinn', 'POST', `/quality/problems/${id}/answer`, { answer: 'MAKE_AGAIN' }, 403)
  })
})

describe('"Repair it"', () => {
  it('sends the piece back in one press; the problem moves to the work', async () => {
    const id = await raise('A seam is open')
    const done = await ok('quinn', 'POST', `/quality/problems/${id}/answer`, { answer: 'REPAIR', words: 'Close the seam again' })
    expect(done).toMatchObject({ state: 'DECIDED' })
    // The record says only what happened: nothing of this problem was stopped.
    expect(await firstAidOf(id)).toEqual(['Nothing was stopped.'])
    expect(await reworksOf(id)).toEqual([{ status: expect.stringMatching(/OPEN|WAITING|IN_WORK|SENT/), scrapQuantity: expect.anything(), quantity: 1 }])
    expect(await listed('WORK')).toContain(id)
    expect(await listed('TO_DECIDE')).not.toContain(id)
    expect((await read(id)).problem.answered).toMatchObject({ answer: 'REPAIR', words: 'Close the seam again', by: 'Quinn Quality', waitsForYes: false, done: true })
    expect(refusalOf(await refused('quinn', 'POST', `/quality/problems/${id}/answer`, { answer: 'AS_IS' }, 409))).toBe('refusal/PROBLEM_NOT_NOW')
  })

  it('and closes it in the same press for who signs, only with a fresh code', async () => {
    const id = await raise('A button hangs')
    const url = `/quality/problems/${id}/answer`
    const noCode = await signer.browser.post(url, { answer: 'REPAIR', close: true })
    expect(noCode.status, JSON.stringify(noCode.body)).toBe(403)
    // Refused before anything was written.
    expect((await read(id)).problem.answered).toBeNull()
    await stepUp(h, signer.browser, signer.secret)
    const closed = await signer.browser.post(url, { answer: 'REPAIR', close: true })
    expect(closed.status, JSON.stringify(closed.body)).toBe(200)
    expect(closed.body).toMatchObject({ state: 'CLOSED' })
    expect(await listed('DONE')).toContain(id)
  })
})

describe('an answer that throws goods away or takes them as they are', () => {
  it('waits for a second person, never the one who answered; it can be taken back until then', async () => {
    const id = await raise('Burnt panel')
    expect(await ok('quinn', 'POST', `/quality/problems/${id}/answer`, { answer: 'SCRAP' })).toMatchObject({ state: 'WAITS_FOR_YES' })
    expect(await reworksOf(id)).toEqual([])
    const waiting = await read(id)
    expect(waiting).toMatchObject({ yes: { may: false }, mayTakeBack: true, mayCarry: false, problem: { tab: 'TO_DECIDE', answered: { answer: 'SCRAP', waitsForYes: true, mine: true } } })
    expect(waiting.yes.who.map((person: Json) => person.name)).toContain('Mario Production')
    expect(refusalOf(await refused('quinn', 'POST', `/quality/problems/${id}/yes`, {}, 409))).toBe('refusal/PROBLEM_OWN_ANSWER')
    // Changed on the problem's own page, it still asks the second person.
    const { record } = await ok('quinn', 'GET', `/quality/ncr/${id}`)
    const changed = await ok('quinn', 'PATCH', `/quality/ncr/${id}/decisions/${record.decisions[0].id}`, { version: record.decisions[0].version, note: 'Other words' })
    expect(changed.record.decisions[0].approvalRequired).toBe(true)
    expect(await ok('quinn', 'POST', `/quality/problems/${id}/take-back`, {})).toMatchObject({ state: 'TAKEN_BACK' })
    expect((await read(id)).problem).toMatchObject({ tab: 'TO_DECIDE', answered: null })
    // Answered again, the second person says yes and the work is made in the same press: the piece is scrap.
    await ok('quinn', 'POST', `/quality/problems/${id}/answer`, { answer: 'SCRAP', words: 'Not repairable' })
    expect(await ok('mario', 'POST', `/quality/problems/${id}/yes`, {})).toMatchObject({ state: 'DECIDED' })
    expect(await reworksOf(id)).toEqual([{ status: 'DONE', scrapQuantity: 1, quantity: 1 }])
    expect(await listed('WORK')).toContain(id)
  })

  it('"Make it again" scraps this one and asks a new one from the cutting room, once', async () => {
    const id = await raise('The leather is torn')
    await ok('mario', 'POST', `/quality/problems/${id}/answer`, { answer: 'MAKE_AGAIN' })
    // Quality is the second person here, but may not order new pieces: the yes stands, and the manager makes the work.
    expect(await ok('quinn', 'POST', `/quality/problems/${id}/yes`, {})).toMatchObject({ state: 'DECIDED' })
    expect(await reworksOf(id)).toEqual([])
    expect((await read(id, 'mario')).mayCarry).toBe(true)
    await ok('mario', 'POST', `/quality/problems/${id}/carry`, {})
    const again = await admin(`SELECT r.kind::text AS kind, r.quantity FROM "ReplacementRequest" r JOIN "ReworkOrder" w ON w.id = r."reworkOrderId" WHERE w."recordId" = $1`, [id])
    expect(again).toEqual([{ kind: 'RECUT', quantity: 1 }])
  })

  it('"Take it as it is" needs no work; a critical fault is never taken as it is', async () => {
    const id = await raise('A little darker than agreed', { severity: 'MINOR' })
    await ok('quinn', 'POST', `/quality/problems/${id}/answer`, { answer: 'AS_IS' })
    await ok('mario', 'POST', `/quality/problems/${id}/yes`, {})
    expect((await read(id)).problem.answered).toMatchObject({ done: true })
    const critical = await raise('The CE label is missing', { severity: 'CRITICAL' })
    expect(refusalOf(await refused('quinn', 'POST', `/quality/problems/${critical}/answer`, { answer: 'AS_IS' }, 409))).toBe('refusal/PROBLEM_CRITICAL')
  })
})

describe('a problem told in one window', () => {
  it('finds the thing by its code, stops it, and the answer lets it go on', async () => {
    const basket = (await admin<{ id: string; code: string }>(`SELECT id, code FROM "Bundle" WHERE "workOrderId" = $1 AND status = 'ACTIVE' AND code <> 'SEED-BN-0001' ORDER BY code LIMIT 1`, [A.wo1]))[0]!
    const wrong = await refused('quinn', 'POST', '/quality/problems', { siteId: A.siteA1, title: 'A stain on the sleeve', code: 'NO-SUCH-CODE' }, 400)
    expect(refusalOf(wrong)).toBe('body/code')
    const { problemId } = await ok('quinn', 'POST', '/quality/problems', { siteId: A.siteA1, title: 'A stain on the sleeve', code: basket.code.toLowerCase(), quantity: 1, stop: true }, 201)
    expect((await read(problemId)).problem).toMatchObject({ basket: { code: basket.code }, stopped: true, tab: 'TO_DECIDE' })
    const stopped = await ok('quinn', 'GET', `/quality/problems/stopped?siteId=${A.siteA1}`)
    expect(stopped.holds.find((hold: Json) => hold.problem?.id === problemId)).toMatchObject({ kind: 'QUALITY', what: basket.code })
    await ok('quinn', 'POST', `/quality/problems/${problemId}/answer`, { answer: 'REPAIR', words: 'Wash it' })
    expect(await firstAidOf(problemId)).toEqual(['The goods wait for this answer.'])
    expect((await read(problemId)).problem).toMatchObject({ stopped: false, tab: 'WORK' })
  })

  it('finds a garment and a lot by their codes too', async () => {
    const [garment] = await admin<{ serial: string }>(`SELECT serial FROM "GarmentSerial" WHERE "tenantId" = $1 AND "siteId" = $2 AND status = 'MADE' ORDER BY serial LIMIT 1`, [A.tenant, A.siteA1])
    const [lot] = await admin<{ code: string }>(`SELECT code FROM "Lot" WHERE "tenantId" = $1 AND "siteId" = $2 ORDER BY code LIMIT 1`, [A.tenant, A.siteA1])
    for (const code of [garment?.serial, lot!.code].filter(Boolean)) {
      const { problemId } = await ok('quinn', 'POST', '/quality/problems', { siteId: A.siteA1, title: `A mark on ${code}`, code, quantity: 1 }, 201)
      expect((await read(problemId)).problem.title).toBe(`A mark on ${code}`)
    }
    // A customer's own lot is as unknown as a wrong code to somebody of another customer: no problem, no hold, no word that it exists.
    const other = newId()
    const own = async (party: string | null) => admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "Lot" SET "ownerPartyId" = ${party ? `'${party}'` : 'NULL'} WHERE code = '${lot!.code}' AND "tenantId" = '${A.tenant}'; END $$`)
    await own(other)
    const before = (await admin(`SELECT id FROM "Nonconformance" WHERE "tenantId" = $1`, [A.tenant])).length
    const theirs = await refused('oneBrand', 'POST', '/quality/problems', { siteId: A.siteA1, title: 'A dark lot', code: lot!.code, quantity: 1, stop: true }, 400)
    const nothing = await refused('oneBrand', 'POST', '/quality/problems', { siteId: A.siteA1, title: 'A dark lot', code: 'NO-SUCH-CODE', quantity: 1, stop: true }, 400)
    expect(theirs).toMatchObject({ message: nothing.message, issues: nothing.issues })
    expect((await admin(`SELECT id FROM "Nonconformance" WHERE "tenantId" = $1`, [A.tenant])).length).toBe(before)
    await own(null)
    // A lot is no garment in work: only what fits is offered.
    const { problemId } = await ok('quinn', 'POST', '/quality/problems', { siteId: A.siteA1, title: 'A dark lot', code: lot!.code, quantity: 1 }, 201)
    expect((await read(problemId)).answers.find((one: Json) => one.answer === 'REPAIR').held).toBe('NOT_IN_WORK')
  })

  it('raised by mistake it is taken off with its stop; a closed one comes back as a new one that names it', async () => {
    const { problemId } = await ok('quinn', 'POST', '/quality/problems', { siteId: A.siteA1, title: 'Not a problem at all', code: bundle.code, quantity: 1, stop: true }, 201)
    await ok('quinn', 'POST', `/quality/problems/${problemId}/mistake`, {})
    expect((await read(problemId)).problem).toMatchObject({ stage: 'CANCELLED', stopped: false, tab: 'DONE' })
    const again = await ok('quinn', 'POST', `/quality/problems/${problemId}/again`, {}, 201)
    const fresh = (await read(again.problemId)).problem
    expect(fresh).toMatchObject({ stage: 'OPEN', title: 'Not a problem at all', basket: { code: bundle.code } })
    expect(fresh.description).toMatch(/^Again: /)
    await refused('quinn', 'POST', `/quality/problems/${again.problemId}/again`, {}, 409)
  })
})

describe('what stands still', () => {
  it('shows the plain hold of a work order, let go in one press and put back in one; a reader of one kind sees that kind', async () => {
    const order = (await admin<{ id: string; version: number }>(`SELECT id, version FROM "WorkOrder" WHERE id = $1`, [A.wo1]))[0]!
    const placed = await ok('mario', 'POST', `/production/work-orders/${order.id}/holds`, { version: order.version, reasonCode: 'CAPACITY' }, 201)
    const row = (await ok('mario', 'GET', `/quality/problems/stopped?siteId=${A.siteA1}`)).holds.find((hold: Json) => hold.id === placed.hold.id)
    expect(row).toMatchObject({ kind: 'PLAIN', mayLetGo: true, workOrder: { id: order.id }, owner: 'Mario Production' })
    await ok('mario', 'POST', `/production/work-orders/${order.id}/holds/${row.id}/lift`, { version: row.version, reason: 'Goes on' })
    expect((await ok('mario', 'GET', '/quality/problems/stopped')).holds.some((hold: Json) => hold.id === row.id)).toBe(false)
  })
})

describe('what the floor tells the office', () => {
  it('is read with the name only where the worker gave it, put away and brought back', async () => {
    const tell = async (kind: string, words: string, workerId: string | null) => {
      const id = newId()
      await admin(`INSERT INTO "FloorSuggestion" (id, "tenantId", "companyId", "siteId", kind, words, "workerId", "clientEventId") VALUES ($1, $2, $3, $4, $5::"FloorSuggestionKind", $6, $7, $8)`, [id, A.tenant, A.companyA, A.siteA1, kind, words, workerId, newId()])
      return id
    }
    const worker = (await admin<{ id: string }>(`SELECT id FROM "Worker" WHERE "tenantId" = $1 AND "siteId" = $2 ORDER BY id LIMIT 1`, [A.tenant, A.siteA1]))[0]!
    const plain = await tell('IDEA', 'Put the glue nearer to the bench', null)
    const named = await tell('WRONG', 'The lamp is broken', worker.id)
    const { told } = await ok('quinn', 'GET', `/quality/problems/told?siteId=${A.siteA1}`)
    expect(told.find((row: Json) => row.id === plain)).toMatchObject({ kind: 'IDEA', name: null, away: null, mayPutAway: true })
    expect(told.find((row: Json) => row.id === named).name).toEqual(expect.any(String))
    await refused('sales', 'GET', '/quality/problems/told', undefined, 403)
    await ok('quinn', 'POST', `/quality/problems/told/${plain}/put-away`, {})
    await refused('quinn', 'POST', `/quality/problems/told/${plain}/put-away`, {}, 409)
    expect((await ok('quinn', 'GET', '/quality/problems/told')).told.find((row: Json) => row.id === plain).away).toMatchObject({ by: 'Quinn Quality' })
    await ok('quinn', 'POST', `/quality/problems/told/${plain}/bring-back`, {})
    expect((await ok('quinn', 'GET', '/quality/problems/told')).told.find((row: Json) => row.id === plain).away).toBeNull()
  })
})

it('of a problem answered in parts, the part that waits for a yes stands first, then the one not made, then the newest', () => {
  const part = (id: string, over: Json = {}) => ({ id, ncrId: 'n', approvalRequired: false, approvedAt: null, doneAt: new Date(), ...over })
  const standing = (...decisions: Json[]) => answeredOf({ decisions, answers: [] } as never, 'n')?.decision.id
  expect(standing(part('new'), part('open', { doneAt: null }), part('waits', { doneAt: null, approvalRequired: true }))).toBe('waits')
  expect(standing(part('new'), part('open', { doneAt: null }))).toBe('open')
  expect(standing(part('new'), part('old'))).toBe('new')
  expect(standing()).toBeUndefined()
})
