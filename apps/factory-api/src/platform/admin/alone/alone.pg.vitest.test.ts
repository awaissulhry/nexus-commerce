import { randomBytes } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FactoryDatabase } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { businessDate } from '@nexus/factory-domain/core/time'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { applySystemRoleChanges, systemRoleChanges } from '../../auth/roles/system-roles'
import { addRole, addUser, Browser, enrolTotp, startHarness, stepUp, type Harness, type TestTenant } from '../../auth/sessions/testing/harness'
import { companyOfOne, inNoProduct, keptStyle, saidToProtect } from '../../approvals/testing/alone'
import { ALONE_LIST } from '@nexus/factory-domain/approvals/alone'

/**
 * "While you are the only person who may say yes, you may say yes to your own ask. It stops by itself when a second person can."
 * (./alone.ts, platform/approvals/alone.ts, the …_alone_yes_guards functions and triggers) on the local stack: a throwaway PostgreSQL 17
 * database from the migrations (the runtime login: row-level security and the guards are real), the app's real routes, real sign-ins with
 * two-factor. A company of one person who keeps its settings; a second person comes, is suspended, comes back and loses the right. Every
 * name and number is made up. Run with `node scripts/factory/run-pg-tests.mjs platform/admin/alone`.
 */

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH'
const CHECK = 'quality.inspections.record'
interface Person {
  readonly id: string
  readonly browser: Browser
  readonly secret: string
}

const SEED_DIR = fileURLToPath(new URL('../../../../../../packages/factory-db/seed', import.meta.url))
const NS = 'alone-yes'
const id = (key: string) => seedUuid(NS, key)
const A = { tenant: id('tenant'), company: id('company:A'), companyB: id('company:B'), site: id('site:A1') }
const TENANT: TestTenant = { id: A.tenant, slug: NS, companies: [{ id: A.company, code: 'A' }, { id: A.companyB, code: 'B' }] }
const DECIDE = 'approvals.decide'

let h: Harness
let boss: Person
let second: Person
let supplierId: string
let itemId: string
let ordered = 0
const run = randomBytes(4).toString('hex')
let keys = 0

const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
/** Moves test data past its own guards (the admin's session only), then back. */
async function force(sql: string, values: unknown[] = []): Promise<void> {
  await admin('SET session_replication_role = replica')
  try {
    await admin(sql, values)
  } finally {
    await admin('SET session_replication_role = DEFAULT')
  }
}
async function as(person: Person, method: Method, url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await person.browser.send(method, url, body, method === 'GET' ? {} : { headers: { 'idempotency-key': `alone-${run}-${++keys}` } })
  expect(answer.status, `${method} ${url} ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}
const paths = (answer: Json): string[] => (answer.error.issues ?? []).map((issue: Json) => String(issue.path))
const code = (person: Person) => stepUp(h, person.browser, person.secret)

async function signedIn(name: string, role: string): Promise<Person> {
  const user = await addUser(h, TENANT, { email: `${name}-${run}@example.test`, role })
  const browser = new Browser(h.app)
  const answer = await browser.signIn(TENANT.slug, user.email, user.password)
  if (answer.body.status !== 'signed_in') throw new Error(`sign-in ${name}: ${answer.status} ${JSON.stringify(answer.body)}`)
  return { id: user.id, browser, secret: await enrolTotp(h, browser) }
}

const need = businessDate(new Date(Date.now() + 40 * 86_400_000))
/** A purchase order this person wrote and asks a yes for. */
async function ownAsk(person: Person, companyId = A.company): Promise<Json> {
  const made = (await as(person, 'POST', '/purchasing/orders', { companyId, siteId: A.site, partyId: supplierId }, 201)).order
  await as(person, 'POST', `/purchasing/orders/${made.id}/lines`, { version: made.version, itemId, quantity: String(10 + ++ordered), needDate: need, unitPrice: '12.00' }, 201)
  return (await as(person, 'POST', '/approvals/requests', { kind: 'PURCHASE_ORDER', recordId: made.id, note: null }, 201)).task
}
const read = async (person: Person, taskId: string): Promise<Json> => (await as(person, 'GET', `/approvals/tasks/${taskId}`)).task
const approve = (person: Person, task: Json, status = 200) => as(person, 'POST', `/approvals/tasks/${task.id}/approve`, { version: task.version }, status)
/** Any other path: the runtime login writes the yes itself. */
const writeYes = (person: Person, task: Json, alone: boolean) =>
  h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: person.id }, (client) =>
    client.approvalTask.update({ where: { id: task.id as string }, data: { status: 'APPROVED', decidedAt: new Date(), decidedById: person.id, decidedAlone: alone, version: 2 } }),
  )
const othersMay = async (right: string, person: string, company = A.company, tenant = A.tenant): Promise<boolean> =>
  (await admin<{ yes: boolean }>(`SELECT "factory_others_may"($1, $2, $3, $4) AS yes`, [tenant, company, right, person]))[0]!.yes

beforeAll(async () => {
  h = await startHarness('alone_yes')
  h.clock.set(new Date())
  for (const file of readdirSync(SEED_DIR).filter((name) => name.endsWith('.ts')).sort()) {
    const module = (await import(pathToFileURL(join(SEED_DIR, file)).href)) as { seed: (context: { db: FactoryDatabase; namespace: string }) => Promise<unknown> }
    await module.seed({ db: h.database, namespace: NS })
  }
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }))
  // A company of one: nobody of the seed holds a right any more.
  await force(`UPDATE "RoleAssignment" SET "endedAt" = now() WHERE "tenantId" = $1 AND "endedAt" IS NULL`, [A.tenant])
  await force(`UPDATE "WorkerRole" SET "endedAt" = now() WHERE "tenantId" = $1 AND "endedAt" IS NULL`, [A.tenant])
  boss = await signedIn('boss', 'owner')
  supplierId = (await admin<{ partyId: string }>(`SELECT "partyId" FROM "PurchaseOrder" WHERE "tenantId" = $1 AND number = 'SEED-PO-0001'`, [A.tenant]))[0]!.partyId
  itemId = (await admin<{ itemId: string }>(`SELECT l."itemId" FROM "PurchaseOrderLine" l JOIN "PurchaseOrder" o ON o.id = l."purchaseOrderId" WHERE o."tenantId" = $1 AND o.number = 'SEED-PO-0002'`, [A.tenant]))[0]!.itemId
  // Every purchase order asks a yes of Finance: a role that nobody holds in a company of one.
  const [finance] = await admin<{ id: string }>(`SELECT id FROM "Role" WHERE "tenantId" = $1 AND key = 'finance'`, [A.tenant])
  const { rule } = await as(boss, 'POST', '/approvals/rules', { kind: 'PURCHASE_ORDER', companyId: null, name: 'Every order asks (made-up)', condition: { combinator: 'and', rows: [] }, approver: { roleId: finance!.id }, sequence: 1 }, 201)
  await as(boss, 'PUT', `/approvals/rules/${rule.id}`, { version: rule.version, active: true })
}, 900_000)

afterAll(async () => {
  await h?.close()
}, 60_000)

describe('off, as every company stands', () => {
  let task: Json

  it('refuses the yes to their own ask, on the route and in the database, whether it is said to be alone or not', async () => {
    task = await ownAsk(boss)
    expect(paths(await approve(boss, task, 403))).toEqual(['refusal/OWN_REQUEST'])
    await expect(writeYes(boss, task, false)).rejects.toThrow(/nobody approves their own request/)
    await expect(writeYes(boss, task, true)).rejects.toThrow(/approvals:/)
  })

  it('says at the ask that a switch would help, to the Owner', async () => {
    expect(await read(boss, task.id)).toMatchObject({ alone: 'SWITCH', approve: { allowed: false } })
    expect(await as(boss, 'GET', `/org/companies/${A.company}/alone`)).toMatchObject({ companyId: A.company, on: null, offAt: null, others: false, maySwitchOn: true, workers: [], sure: false, joinsNew: false })
  })

  it('is switched on only with a fresh code, and opens nothing before that', async () => {
    h.clock.advance(6 * 60_000)
    expect(paths(await as(boss, 'PUT', `/org/companies/${A.company}/alone`, { on: true }, 403))).toEqual(['stepUp'])
    expect(paths(await approve(boss, task, 403))).toEqual(['refusal/OWN_REQUEST'])
  })
})

describe('on, and nobody else could', () => {
  let said: Json

  it('the yes is theirs, and the record, its history and the audit say that one person did both', async () => {
    await code(boss)
    expect(await as(boss, 'PUT', `/org/companies/${A.company}/alone`, { on: true })).toMatchObject({ on: { by: expect.any(String) }, others: false })
    const task = await ownAsk(boss)
    expect(await read(boss, task.id)).toMatchObject({ alone: 'MAY', approve: { allowed: true } })
    said = (await approve(boss, task)).task
    expect(said).toMatchObject({ status: 'APPROVED', decided: { by: { id: boss.id }, alone: true } })
    const [line] = await admin<Json>(`SELECT action::text AS action, "byId", words FROM "ApprovalEvent" WHERE "taskId" = $1 AND action = 'APPROVED'`, [task.id])
    expect(line).toMatchObject({ byId: boss.id, words: expect.stringContaining('nobody else in the company could') })
    const [switched] = await admin<Json>(`SELECT "actorId", after FROM "AuditLog" WHERE "tenantId" = $1 AND "recordType" = 'Company' AND "recordId" = $2 AND after ? 'aloneYes'`, [A.tenant, A.company])
    expect(switched).toMatchObject({ actorId: boss.id, after: { aloneYes: true } })
  })

  it('in this company only: another one of the same group stands as it was', async () => {
    expect(await as(boss, 'GET', `/org/companies/${A.companyB}/alone`)).toMatchObject({ on: null })
    const [row] = await admin<{ yes: boolean }>(`SELECT "factory_alone_may"($1, $2, $3, $4) AS yes`, [A.tenant, A.companyB, DECIDE, boss.id])
    expect(row!.yes).toBe(false)
  })

  it('a no to their own ask stays a withdrawal', async () => {
    const task = await ownAsk(boss)
    expect(paths(await as(boss, 'POST', `/approvals/tasks/${task.id}/reject`, { version: task.version, reasonCode: 'OVER_BUDGET', reason: 'Too dear for this season.' }, 403))).toEqual(['refusal/OWN_REQUEST'])
  })
})

describe('a second person', () => {
  let task: Json

  it('ends it by being there: refused again on the route and in the database; what was said before stays true', async () => {
    task = await ownAsk(boss)
    second = await signedIn('second', 'finance')
    expect(await othersMay(DECIDE, boss.id)).toBe(true)
    expect(await read(boss, task.id)).toMatchObject({ alone: null, approve: { allowed: false } })
    expect(paths(await approve(boss, task, 403))).toEqual(['refusal/OWN_REQUEST'])
    await expect(writeYes(boss, task, true)).rejects.toThrow(/approvals:/)
    expect(await as(boss, 'GET', `/org/companies/${A.company}/alone`)).toMatchObject({ on: expect.anything(), others: true })
    const before = await admin<Json>(`SELECT "decidedAlone" FROM "ApprovalTask" WHERE "tenantId" = $1 AND "decidedAlone"`, [A.tenant])
    expect(before).toHaveLength(1)
  })

  it('says the yes themselves, and it is not said to be alone', async () => {
    expect((await approve(second, await read(second, task.id))).task).toMatchObject({ status: 'APPROVED', decided: { by: { id: second.id }, alone: false } })
    const other = await ownAsk(boss)
    await expect(writeYes(second, other, true)).rejects.toThrow(/approvals:/)
  })

  it('is suspended: alone again; is back: not alone', async () => {
    const asked = await ownAsk(boss)
    await code(boss)
    const version = async () => (await admin<{ version: number }>(`SELECT version FROM "User" WHERE id = $1`, [second.id]))[0]!.version
    await as(boss, 'POST', `/auth/users/${second.id}/suspend`, { version: await version(), reason: 'Away for a while.' })
    expect(await othersMay(DECIDE, boss.id)).toBe(false)
    expect(await read(boss, asked.id)).toMatchObject({ alone: 'MAY' })
    await as(boss, 'POST', `/auth/users/${second.id}/reactivate`, { version: await version(), reason: 'Back again.' })
    expect(await othersMay(DECIDE, boss.id)).toBe(true)
    expect(paths(await approve(boss, asked, 403))).toEqual(['refusal/OWN_REQUEST'])
  })

  it('loses the right: alone again, and the history says who took it, when and why', async () => {
    const asked = await ownAsk(boss)
    const [held] = await admin<{ id: string; version: number }>(`SELECT id, version FROM "RoleAssignment" WHERE "userId" = $1 AND "endedAt" IS NULL`, [second.id])
    await code(boss)
    await as(boss, 'POST', `/auth/role-assignments/${held!.id}/end`, { version: held!.version, reason: 'Another job.' })
    expect((await approve(boss, asked)).task).toMatchObject({ decided: { alone: true } })
    const [taken] = await admin<Json>(`SELECT "actorId", reason, after FROM "AuditLog" WHERE "tenantId" = $1 AND "recordType" = 'RoleAssignment' AND "recordId" = $2 ORDER BY at DESC LIMIT 1`, [A.tenant, held!.id])
    expect(taken).toMatchObject({ actorId: boss.id, reason: 'Another job.', after: { endedAt: expect.any(String) } })
  })

  it('counts whatever their plant or their customers, and only while the right is theirs now', async () => {
    const assignment = await addRole(h, TENANT, second.id, 'admin')
    await force(`UPDATE "RoleAssignment" SET "allCompanies" = false, "companyIds" = $2 WHERE id = $1`, [assignment, [A.companyB]])
    expect(await othersMay(DECIDE, boss.id)).toBe(false)
    await force(`UPDATE "RoleAssignment" SET "companyIds" = $2 WHERE id = $1`, [assignment, [A.company]])
    expect(await othersMay(DECIDE, boss.id)).toBe(true)
    await force(`UPDATE "RoleAssignment" SET "validTo" = now() - interval '1 minute' WHERE id = $1`, [assignment])
    expect(await othersMay(DECIDE, boss.id)).toBe(false)
    await force(`UPDATE "RoleAssignment" SET "endedAt" = now() WHERE id = $1`, [assignment])
  })

  it('may be a worker of the floor; the person themselves on a tablet is no second person', async () => {
    const [worker] = await admin<{ id: string; roleId: string; permission: string }>(
      `SELECT w.id, r.id AS "roleId", r.permissions[1] AS permission FROM "Worker" w, "Role" r WHERE w."tenantId" = $1 AND w."companyId" = $2 AND w.status = 'ACTIVE' AND r."tenantId" = $1 AND r.audience = 'FLOOR' AND cardinality(r.permissions) > 0 LIMIT 1`,
      [A.tenant, A.company],
    )
    expect(await othersMay(worker!.permission, boss.id)).toBe(false)
    await force(`INSERT INTO "WorkerRole" (id, "tenantId", "siteId", "workerId", "roleId", "grantedById") SELECT $1, "tenantId", "siteId", id, $3, $4 FROM "Worker" WHERE id = $2`, [newId(), worker!.id, worker!.roleId, boss.id])
    expect(await othersMay(worker!.permission, boss.id)).toBe(true)
    await force(`UPDATE "Worker" SET "userId" = $2 WHERE id = $1`, [worker!.id, boss.id])
    expect(await othersMay(worker!.permission, boss.id)).toBe(false)
    expect(await othersMay(worker!.permission, worker!.id)).toBe(false)
  })
})

describe('who presses it', () => {
  it('a person who does not keep the settings is never offered it and may not press it', async () => {
    const buyer = await signedIn('buyer', 'buyer')
    await code(buyer)
    await as(buyer, 'PUT', `/org/companies/${A.company}/alone`, { on: false }, 403)
    expect((await read(buyer, (await ownAsk(buyer)).id)).alone).toBeNull()
  })

  it('switched off with one press, without a code: refused as before; the yeses of before stand', async () => {
    h.clock.advance(6 * 60_000)
    expect(await as(boss, 'PUT', `/org/companies/${A.company}/alone`, { on: false })).toMatchObject({ on: null, offAt: expect.any(String) })
    const task = await ownAsk(boss)
    expect(paths(await approve(boss, task, 403))).toEqual(['refusal/OWN_REQUEST'])
    await expect(writeYes(boss, task, true)).rejects.toThrow(/approvals:/)
    // An administrator keeps the settings, and does not switch it on: the press is the Owner's own yes.
    const keeper = await signedIn('keeper', 'admin')
    await code(keeper)
    expect(await as(keeper, 'GET', `/org/companies/${A.company}/alone`)).toMatchObject({ on: null, maySwitchOn: false })
    await as(keeper, 'PUT', `/org/companies/${A.company}/alone`, { on: true }, 403)
    expect(await as(keeper, 'GET', `/org/companies/${A.company}/alone`)).toMatchObject({ on: null })
    expect(await admin(`SELECT id FROM "ApprovalTask" WHERE "tenantId" = $1 AND "decidedAlone"`, [A.tenant])).toHaveLength(2)
  })

  it('another tenant learns nothing: somebody could, always', async () => {
    const other = newId()
    const [row] = await h.database.withScope({ audience: 'office', tenantId: other, actorId: boss.id }, (client) => client.$queryRaw<{ yes: boolean }[]>`SELECT "factory_others_may"(${A.tenant}::uuid, ${A.company}::uuid, ${DECIDE}, ${boss.id}::uuid) AS yes`)
    expect(row!.yes).toBe(true)
  })
})

describe('the one person who also works on the floor', () => {
  let world: Awaited<ReturnType<typeof companyOfOne>>
  let keeper: Person
  let name: string
  let worker: Json
  let inspectorRole: string
  const url = `/org/companies/${A.company}/alone`
  const state = (person: Person) => as(person, 'GET', url)
  const row = async (id: string) => (await admin<{ userId: string | null; version: number }>(`SELECT "userId", version FROM "Worker" WHERE id = $1`, [id]))[0]!
  const audits = (action: string, id: string) => admin<Json>(`SELECT after, "actorId" FROM "AuditLog" WHERE "tenantId" = $1 AND action = $2 AND "recordId" = $3 ORDER BY at`, [A.tenant, action, id])
  const make = (person: Person, displayName: string, more: Json = {}, status = 200) => as(person, 'POST', '/auth/floor/workers', { siteId: A.site, displayName, roleIds: [inspectorRole], ...more }, status)
  const yourself = /This worker is you|link a floor worker to yourself/

  beforeAll(async () => {
    keeper = await signedIn('keeper2', 'admin')
    name = (await admin<{ name: string }>(`SELECT "displayName" AS name FROM "User" WHERE id = $1`, [boss.id]))[0]!.name
    inspectorRole = (await admin<{ id: string }>(`SELECT id FROM "Role" WHERE "tenantId" = $1 AND key = 'floor_inspector'`, [A.tenant]))[0]!.id
    world = await companyOfOne(admin, { tenantId: A.tenant, companyId: A.company, personId: boss.id })
    await world.switched(false)
  }, 60_000)

  it('off: nobody joins a worker to themselves, as before; the two entries count as two people', async () => {
    await code(boss)
    expect((await make(boss, name, { userId: boss.id }, 403)).error.message).toMatch(yourself)
    worker = await make(boss, name)
    expect((await row(worker.id)).userId).toBeNull()
    expect(await othersMay(CHECK, boss.id)).toBe(true)
    expect(await othersMay(CHECK, worker.id)).toBe(true)
    expect(await state(boss)).toMatchObject({ on: null, workers: [{ id: worker.id, name }], sure: true, joinsNew: false })
  })

  it('the press that switches it on joins them, with the same fresh code; the history says that it was said alone', async () => {
    const other = await make(boss, 'Somebody Else')
    h.clock.advance(6 * 60_000)
    expect(paths(await as(boss, 'PUT', url, { on: true, workerIds: [worker.id] }, 403))).toEqual(['stepUp'])
    await code(boss)
    // A worker of another name is nobody they can be; nothing of the press stands then.
    expect(paths(await as(boss, 'PUT', url, { on: true, workerIds: [other.id] }, 400))).toEqual(['body/workerIds'])
    expect(await state(boss)).toMatchObject({ on: null })
    expect(await as(boss, 'PUT', url, { on: true, workerIds: [worker.id] })).toMatchObject({ on: expect.anything(), workers: [], joinsNew: true })
    // Pressed again: it stands as it is, and nothing is written.
    expect(await as(boss, 'PUT', url, { on: true })).toMatchObject({ on: expect.anything(), workers: [] })
    expect((await row(worker.id)).userId).toBe(boss.id)
    expect(await audits('workers.joinSelf', worker.id)).toEqual([{ actorId: boss.id, after: { userId: boss.id, alone: true } }])
    expect(await othersMay(CHECK, boss.id)).toBe(true)
    await force(`UPDATE "WorkerRole" SET "endedAt" = '2001-01-01T00:00:00Z' WHERE "workerId" = $1`, [other.id])
    expect(await othersMay(CHECK, boss.id)).toBe(false)
    expect(await othersMay(CHECK, worker.id)).toBe(false)
  })

  it('while they are alone: their own badge, PIN and roles, each with a fresh code, each said in the history', async () => {
    h.clock.advance(6 * 60_000)
    const badge = `/auth/floor/workers/${worker.id}/badges`
    expect(paths(await as(boss, 'POST', badge, undefined, 403))).toEqual(['stepUp'])
    await code(boss)
    const made = await as(boss, 'POST', badge)
    expect(made.code).toEqual(expect.any(String))
    await as(boss, 'POST', `/auth/floor/workers/${worker.id}/pin-reset`, {})
    await as(boss, 'PUT', `/auth/floor/workers/${worker.id}/roles`, { roleIds: [inspectorRole] })
    expect((await audits('workers.issueBadge', made.badge.id)).at(-1)!.after).toMatchObject({ alone: true })
    expect((await audits('workers.resetPin', worker.id)).at(-1)!.after).toMatchObject({ alone: true })
    expect((await audits('workers.setRoles', worker.id)).at(-1)!.after).toMatchObject({ alone: true })
    // One person stays one person: nobody takes their own join apart.
    expect((await as(boss, 'PATCH', `/auth/floor/workers/${worker.id}`, { version: (await row(worker.id)).version, userId: null }, 403)).error.message).toMatch(/This worker is you/)
    expect((await row(worker.id)).userId).toBe(boss.id)
    // "I work here too" at another moment: joined from the start.
    const again = await make(boss, name, { userId: boss.id })
    expect((await row(again.id)).userId).toBe(boss.id)
    expect((await audits('workers.create', again.id)).at(-1)!.after).toMatchObject({ alone: true, userId: boss.id })
    await force(`UPDATE "Worker" SET status = 'INACTIVE', "userId" = NULL WHERE id = $1`, [again.id])
  })

  it('the yes is to the list the page showed: what came later stays shut until they say yes to it too, with a fresh code', async () => {
    const door = async (list: number) => (await admin<{ may: boolean }>(`SELECT "factory_alone_door"($1, $2, $3::int, 'approvals.decide', $4) AS may`, [A.tenant, A.company, list, boss.id]))[0]!.may
    // Switched on by a page that named no list: the first one.
    expect(await state(boss)).toMatchObject({ on: expect.anything(), list: 1 })
    expect([await door(1), await door(ALONE_LIST)]).toEqual([true, false])
    // A page whose record does not say it asks for the rights: offered until they said yes to the list with its door, theirs after that.
    const mine = async (person: Person) => (await as(person, 'GET', `${url}/mine`)) as { rights: string[]; offers: { right: string; companyId: string }[] }
    const later = ['quality.ncr.approve', 'production.scan.correct', 'purchasing.bank.callBack']
    expect(await mine(boss)).toMatchObject({ rights: [], offers: expect.arrayContaining(later.map((right) => ({ right, companyId: A.company }))) })
    h.clock.advance(20 * 60_000)
    expect(paths(await as(boss, 'PUT', url, { on: true, list: ALONE_LIST }, 403))).toEqual(['stepUp'])
    await code(boss)
    expect(await as(boss, 'PUT', url, { on: true, list: ALONE_LIST })).toMatchObject({ list: ALONE_LIST })
    expect(await door(ALONE_LIST)).toBe(true)
    expect(await mine(boss)).toMatchObject({ rights: expect.arrayContaining(later), offers: [] })
    // For a thing of the whole group the other company is still to be said yes for: it is named.
    const everywhere = (await as(boss, 'GET', `${url}/mine?everywhere=true`)) as { rights: string[]; offers: { right: string; companyId: string }[] }
    expect(everywhere.rights).toEqual([])
    expect(everywhere.offers).toContainEqual({ right: 'purchasing.bank.callBack', companyId: A.companyB })
    // A page that shows an older list takes nothing away; a list nobody has is refused.
    expect(await as(boss, 'PUT', url, { on: true })).toMatchObject({ list: ALONE_LIST })
    await as(boss, 'PUT', url, { on: true, list: ALONE_LIST + 1 }, 400)
    expect((await audits('org.aloneYes', A.company)).at(-1)!.after).toMatchObject({ list: ALONE_LIST, opens: expect.arrayContaining(['QUOTES']) })
  })

  it('a second person who may do it ends all of it, in the words of before; they are told once, and may take the join apart', async () => {
    await world.othersBack()
    await code(boss)
    for (const [method, path, body] of [
      ['POST', `/auth/floor/workers/${worker.id}/badges`, undefined],
      ['POST', `/auth/floor/workers/${worker.id}/pin-reset`, {}],
      ['PUT', `/auth/floor/workers/${worker.id}/roles`, { roleIds: [] }],
    ] as const) {
      expect((await as(boss, method, path, body, 403)).error.message, path).toMatch(yourself)
    }
    expect((await make(boss, name, { userId: boss.id }, 403)).error.message).toMatch(yourself)
    const lone = await make(boss, name)
    expect((await as(boss, 'PUT', url, { on: true, workerIds: [lone.id] }, 403)).error.message).toMatch(yourself)
    expect(await as(boss, 'GET', `${url}/mine`)).toEqual({ rights: [], offers: [] })
    // Only the Owner is asked who they are.
    expect(await state(keeper)).toMatchObject({ workers: [], sure: false, maySwitchOn: false })
    // The history has a view of what was said alone; who said it is no second person, the second one answers their Today by looking.
    const list = await as(keeper, 'GET', '/audit?view=alone&limit=200')
    expect(list.entries.length).toBeGreaterThan(4)
    expect(list.entries.every((entry: Json) => entry.after.alone === true)).toBe(true)
    const looked = (person: Person) => as(person, 'POST', `${url}/looked`, {})
    const today = async (person: Person) => (await as(person, 'GET', '/home/today?limit=200')).items.filter((item: Json) => item.kind === 'SAID_ALONE').map((item: Json) => item.record.id)
    expect(await today(boss)).toEqual([])
    expect(await today(keeper)).toEqual([A.company])
    expect(await looked(boss)).toEqual({ looked: false })
    expect(await looked(keeper)).toEqual({ looked: true })
    expect(await looked(keeper)).toEqual({ looked: false })
    expect(await today(keeper)).toEqual([])
    // Two people, each alone for things of their own: each reads of the other's; a look leaves one's own for the other.
    const sayAlone = (person: Person) => admin(`SELECT "factory_alone_said"($1, $2, $3)`, [A.tenant, A.company, person.id])
    await sayAlone(boss)
    await sayAlone(keeper)
    expect([await today(boss), await today(keeper)]).toEqual([[A.company], [A.company]])
    expect(await looked(keeper)).toEqual({ looked: true })
    expect([await today(boss), await today(keeper)]).toEqual([[A.company], []])
    expect(await looked(boss)).toEqual({ looked: true })
    expect([await today(boss), await today(keeper)]).toEqual([[], []])
    await code(keeper)
    await as(keeper, 'PATCH', `/auth/floor/workers/${worker.id}`, { version: (await row(worker.id)).version, userId: null })
    expect((await row(worker.id)).userId).toBeNull()
    // Two workers of one name: nobody can tell, so nothing is ticked.
    expect(await state(boss)).toMatchObject({ sure: false, workers: [expect.anything(), expect.anything()] })
  })

  it('joined on the staff record, a login and a worker are one person too, whoever joins them there; nobody their own, but who is alone', async () => {
    const record = async (workerId: string) => (await admin<{ id: string; version: number; userId: string | null }>(`SELECT e.id, e.version, e."userId" FROM "Worker" w JOIN "Employee" e ON e.id = w."employeeId" WHERE w.id = $1`, [workerId]))[0]!
    const third = await signedIn('third', 'sales')
    // The record gets its login: its worker is joined with it.
    const sewer = await make(keeper, 'Terza Persona')
    const hers = await record(sewer.id)
    await as(keeper, 'PUT', `/people/employees/${hers.id}/user`, { version: hers.version, userId: third.id })
    expect((await row(sewer.id)).userId).toBe(third.id)
    expect((await audits('workers.join', sewer.id)).at(-1)).toMatchObject({ actorId: keeper.id, after: { userId: third.id } })
    // The record that lets go of it leaves them one person: that is undone where the worker is changed.
    await as(keeper, 'PUT', `/people/employees/${hers.id}/user`, { version: (await record(sewer.id)).version, userId: null })
    expect((await row(sewer.id)).userId).toBe(third.id)
    await force(`UPDATE "Worker" SET "userId" = NULL, "employeeId" = NULL WHERE id = $1`, [sewer.id])
    // A record with a login gets a worker: the same.
    const { employee } = await as(keeper, 'POST', '/people/employees/from-user', { userId: third.id, siteId: A.site, kind: 'EMPLOYEE', firstName: 'Terza', lastName: 'Persona', startDate: businessDate(new Date()) }, 201)
    await as(keeper, 'POST', `/people/employees/${employee.id}/workers`, { version: employee.version, workerId: sewer.id })
    expect((await row(sewer.id)).userId).toBe(third.id)
    expect(await othersMay(CHECK, third.id)).toBe(await othersMay(CHECK, sewer.id))
    // Their own: another person does it; the Owner who is alone does it themselves, and the history says so.
    // The boss's own worker and record stand there already; nobody joined them yet.
    const [twin, anna] = [await make(boss, 'Prima Persona'), await make(boss, 'Anna Vera')]
    await force(`UPDATE "User" SET "displayName" = 'Prima  persona' WHERE id = $1`, [boss.id])
    const own = async (status: number, worker = twin) => as(boss, 'PUT', `/people/employees/${(await record(worker.id)).id}/user`, { version: (await record(worker.id)).version, userId: boss.id }, status)
    expect((await own(409)).error.message).toMatch(/You cannot link your own office account/)
    expect((await row(twin.id)).userId).toBeNull()
    await world.othersGone()
    await force(`UPDATE "WorkerRole" SET "endedAt" = '2001-01-01T00:00:00Z' WHERE "endedAt" IS NULL AND "tenantId" = $1`, [A.tenant])
    // Never the record or the worker of another name: the work of two people would count as one person's.
    expect((await own(409, anna)).error.message).toMatch(/You cannot link your own office account/)
    // It is one person for every yes from then on: with a fresh code, as the switch itself.
    await force(`UPDATE "Session" SET "stepUpAt" = NULL WHERE "userId" = $1`, [boss.id])
    expect((await own(403)).error).toMatchObject({ code: 'forbidden', issues: [{ path: 'stepUp' }] })
    expect((await row(twin.id)).userId).toBeNull()
    await code(boss)
    await own(200)
    const [mine, hersToo] = [await record(twin.id), await record(anna.id)]
    await force(`UPDATE "Worker" SET "employeeId" = NULL WHERE id = $1`, [anna.id])
    await force(`UPDATE "Worker" SET status = 'INACTIVE' WHERE id = $1`, [twin.id])
    expect((await as(boss, 'POST', `/people/employees/${mine.id}/workers`, { version: mine.version, workerId: anna.id }, 403)).error.message).toMatch(yourself)
    expect([(await row(anna.id)).userId, (await record(twin.id)).userId]).toEqual([null, boss.id])
    await force(`UPDATE "Worker" SET "employeeId" = $2 WHERE id = $1`, [anna.id, hersToo.id])
    // Who keeps the staff records and may not change the workers of the floor joins nobody with a login there.
    const hr = await signedIn('keeps', 'hr')
    const herRecord = await record(anna.id)
    const joins = (person: Person, status: number) => as(person, 'PUT', `/people/employees/${herRecord.id}/user`, { version: herRecord.version, userId: second.id }, status)
    expect((await joins(hr, 403)).error.message).toMatch(/who may change the workers of the floor joins them/)
    expect((await record(anna.id)).userId).toBeNull()
    expect((await row(twin.id)).userId).toBe(boss.id)
    expect((await audits('workers.joinSelf', twin.id)).at(-1)!.after).toMatchObject({ alone: true })
    await force(`UPDATE "Worker" SET "userId" = NULL, status = 'INACTIVE' WHERE id = ANY($1::uuid[])`, [[twin.id, anna.id]])
    await force(`UPDATE "User" SET "displayName" = $2 WHERE id = $1`, [boss.id, name])
  })

  it('their own floor roles are a right of its own: who else could give them ends that, also while nobody else may make a worker', async () => {
    const roleId = newId()
    await force(`INSERT INTO "Role" (id, "tenantId", key, name, permissions, "updatedAt") VALUES ($1, $2, 'custom.gives_roles', 'Made-up: gives floor roles', ARRAY['workers.roles'], now())`, [roleId, A.tenant])
    await force(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "validFrom", "updatedAt") VALUES ($1, $2, $3, $4, true, now() - interval '1 day', now())`, [newId(), A.tenant, second.id, roleId])
    await code(boss)
    expect((await make(boss, name, { userId: boss.id }, 403)).error.message).toMatch(yourself)
    const bare = await make(boss, name, { userId: boss.id, roleIds: [] })
    expect((await row(bare.id)).userId).toBe(boss.id)
    await force(`UPDATE "RoleAssignment" SET "endedAt" = now() WHERE "roleId" = $1`, [roleId])
  })
})

describe('the history, read by a second person', () => {
  it('names each record of the view "said alone" by its number, its code or its supplier; never a rider, never a person of the floor', async () => {
    // One line for one record of every kind that has a name here (platform/audit/names), as the seed or this test has them.
    const kinds = ['ApprovalRequest', 'ApprovalTask', 'CostSheet', 'CutLog', 'InProcessCheck', 'Inspection', 'InspectionPlanVersion', 'Lot', 'MeasurementProfile', 'NcrDispositionLine', 'Nonconformance', 'OffStandardEntry', 'OperationScan',
      'OperationTimeVersion', 'PaymentProposal', 'QualityHold', 'QualityRelease', 'Quote', 'ReplacementRequest', 'SalesOrder', 'StockCount', 'StockCountScan', 'Style', 'SupplierBankAccount', 'SupplierInvoice', 'WorkInstructionVersion', 'WorkOrder']
    const planted = new Map<string, string>()
    for (const kind of kinds) {
      const [row] = await admin<{ id: string }>(`SELECT id FROM "${kind}" WHERE "tenantId" = $1 ORDER BY id LIMIT 1`, [A.tenant])
      if (!row) continue
      planted.set(kind, row.id)
      await admin(`INSERT INTO "AuditLog" (id, "tenantId", "companyId", audience, "actorId", action, "recordType", "recordId", after, "requestId") VALUES ($1, $2, $3, 'OFFICE', $4, 'made.up', $5, $6, '{"alone": true}', 'made-up')`, [newId(), A.tenant, A.company, boss.id, kind, row.id])
    }
    const reader = await signedIn('reads', 'admin')
    const { entries } = await as(reader, 'GET', '/audit?view=alone&action=made.up&limit=200')
    const named = new Map<string, string | undefined>((entries as Json[]).map((entry) => [entry.recordType, entry.recordName]))
    for (const kind of ['Lot', 'Style', 'WorkOrder', 'SalesOrder', 'Quote'].filter((one) => planted.has(one))) {
      const column = kind === 'Lot' || kind === 'Style' ? 'code' : 'number'
      const [row] = await admin<{ name: string }>(`SELECT "${column}" AS name FROM "${kind}" WHERE id = $1`, [planted.get(kind)])
      expect(named.get(kind), kind).toBe(row!.name)
    }
    if (planted.has('SupplierBankAccount')) {
      const [row] = await admin<{ name: string }>(`SELECT p."legalName" AS name FROM "SupplierBankAccount" a JOIN "Party" p ON p.id = a."partyId" WHERE a.id = $1`, [planted.get('SupplierBankAccount')])
      expect(named.get('SupplierBankAccount')).toBe(row!.name)
    }
    expect([...planted.keys()].length).toBeGreaterThan(8)
    // Elsewhere in the history nothing is added.
    const all = await as(reader, 'GET', '/audit?action=made.up&limit=200')
    expect((all.entries as Json[]).every((entry) => entry.recordName === undefined)).toBe(true)
  })
})

describe('what protects its rider keeps its second person', () => {
  const asked = async (sql: string, values: unknown[]) => (await admin<{ yes: boolean }>(`SELECT ${sql} AS yes`, values))[0]!.yes

  it('a garment whose product was said not to protect does all the same while a part that protects is among the materials of its version', async () => {
    const [order] = await admin<{ id: string; styleId: string; revisionId: string }>(
      `SELECT w.id, w."styleId", w."styleRevisionId" AS "revisionId" FROM "WorkOrder" w WHERE w."tenantId" = $1 AND EXISTS (SELECT 1 FROM "BomLine" b WHERE b."revisionId" = w."styleRevisionId") ORDER BY w.id LIMIT 1`, [A.tenant])
    const kept = await keptStyle(admin, order!.styleId)
    const items = await admin<{ id: string; kind: string; part: boolean }>(`SELECT DISTINCT i.id, i.kind::text AS kind, i."isPpeComponent" AS part FROM "BomLine" b JOIN "Item" i ON i.id = b."itemId" WHERE b."revisionId" = $1`, [order!.revisionId])
    const protects = () => asked('"factory_order_protects"($1, $2)', [A.tenant, order!.id])
    const [line] = await admin<{ id: string; itemId: string }>(`SELECT id, "itemId" FROM "BomLine" WHERE "revisionId" = $1 AND "subAssemblyRevisionId" IS NULL ORDER BY seq LIMIT 1`, [order!.revisionId])
    // Two made-up parts, each a copy of the garment's product, its version and one line, with a material of its own.
    const insert: { id: string; styleId: string; revisionId: string; itemId: string }[] = []
    for (const code of ['MADE-UP-INSERT', 'MADE-UP-CASE']) {
      const made = { id: newId(), styleId: newId(), revisionId: newId(), itemId: newId() }
      const copy = (table: string, from: string, change: Record<string, unknown>) =>
        force(`INSERT INTO "${table}" SELECT (jsonb_populate_record(x, $2::jsonb)).* FROM "${table}" x WHERE x.id = $1`, [from, JSON.stringify(change)])
      await copy('Item', items[0]!.id, { id: made.itemId, code, kind: 'TRIM', isPpeComponent: false })
      await copy('Style', order!.styleId, { id: made.styleId, code, protectionSaid: true, ppeCategory: 'NOT_PPE', ppeStandard: null, ppeClass: null })
      await copy('StyleRevision', order!.revisionId, { id: made.revisionId, styleId: made.styleId })
      await copy('BomLine', line!.id, { id: made.id, styleId: made.styleId, revisionId: made.revisionId, itemId: made.itemId })
      insert.push(made)
    }
    const set = (id: string, kind: string, part: boolean) => force(`UPDATE "Item" SET kind = $2::"ItemKind", "isPpeComponent" = $3 WHERE id = $1`, [id, kind, part])
    // The other products of the practice company leave this material for the time of the case: what they say of their riders is about it too.
    const elsewhere = await inNoProduct(admin, line!.itemId, order!.revisionId)
    try {
      for (const item of items) await set(item.id, 'TRIM', false)
      await saidToProtect(admin, order!.styleId, false)
      expect(await protects()).toBe(false)
      await set(items[0]!.id, 'TRIM', true)
      expect(await protects()).toBe(true)
      await set(items[0]!.id, 'PROTECTOR', false)
      expect(await protects()).toBe(true)
      await set(items[0]!.id, 'TRIM', false)
      expect(await protects()).toBe(false)
      // A part made separately, with materials of its own (a removable insert), and one more inside it: what protects in there protects the garment.
      const deep = async (yes: boolean) => {
        await force(`UPDATE "Item" SET "isPpeComponent" = $2 WHERE id = $1`, [insert[0]!.itemId, yes])
        // The insert itself, as a material on the shelf or under a hold, says the same as the garment it goes into.
        expect(await asked('"factory_material_protects"($1, $2)', [A.tenant, line!.itemId])).toBe(yes)
        return protects()
      }
      await force(`UPDATE "BomLine" SET "subAssemblyStyleId" = $2, "subAssemblyRevisionId" = $3 WHERE id = $1`, [line!.id, insert[1]!.styleId, insert[1]!.revisionId])
      await force(`UPDATE "BomLine" SET "subAssemblyStyleId" = $2, "subAssemblyRevisionId" = $3 WHERE id = $1`, [insert[1]!.id, insert[0]!.styleId, insert[0]!.revisionId])
      expect([await deep(false), await deep(true), await deep(false)]).toEqual([false, true, false])
      // Nobody said yet of the insert that it does not protect: as for the garment, it does.
      for (const said of [false, true]) {
        await force(`UPDATE "Style" SET "protectionSaid" = $2 WHERE id = $1`, [insert[0]!.styleId, said])
        expect(await protects()).toBe(!said)
      }
      // What stands on the garments though the version does not name it: by its lot, instead of a material, or given out and not brought back.
      const extra = newId()
      const site = `(SELECT "siteId" FROM "WorkOrder" WHERE id = $2::uuid)`
      await force(`INSERT INTO "Item" SELECT (jsonb_populate_record(x, $2::jsonb)).* FROM "Item" x WHERE x.id = $1`, [items[0]!.id, JSON.stringify({ id: extra, code: 'MADE-UP-ARMOUR', kind: 'PROTECTOR', isPpeComponent: true })])
      const rows = Array.from({ length: 6 }, () => newId())
      try {
        expect(await protects()).toBe(false)
        await force(`INSERT INTO "GarmentProtectorLot" (id, "tenantId", "siteId", "workOrderId", "itemId", "lotId", "updatedAt") VALUES ($1, $3, ${site}, $2, $4, $5, now())`, [rows[0], order!.id, A.tenant, extra, newId()])
        expect(await protects()).toBe(true)
        await force(`UPDATE "GarmentProtectorLot" SET "voidedAt" = now(), "voidedById" = $2, "voidReason" = 'Another lot (made up).' WHERE id = $1`, [rows[0], boss.id])
        expect(await protects()).toBe(false)
        await force(
          `INSERT INTO "MaterialSubstitution" (id, "tenantId", "siteId", "workOrderId", "styleRevisionId", "bomLineId", "fromItemId", "toItemId", quantity, uom, "baseQuantity", reason, "ruleAnswer", "requestedById", "updatedAt")
           VALUES ($1, $3, ${site}, $2, $5, $6, $7, $4, 1, 'PCS', 1, 'Made up.', '{"may": true, "held": [], "message": "Made up."}', $8, now())`, [rows[1], order!.id, A.tenant, extra, order!.revisionId, line!.id, line!.itemId, boss.id])
        expect(await protects()).toBe(true)
        await force(`DELETE FROM "MaterialSubstitution" WHERE id = $1`, [rows[1]])
        // An undone move keeps its reason and goes the other way.
        const move = (id: string, reason: 'ISSUE' | 'RETURN', undone = false) =>
          force(`INSERT INTO "StockMove" SELECT (jsonb_populate_record(NULL::"StockMove", to_jsonb(m) || jsonb_build_object('id', $1::text, 'idempotencyKey', $1::text, 'itemId', $4::text, 'workOrderId', $2::uuid, 'siteId', ${site}, 'reason', $5::text, 'baseQuantity', 2, 'lotId', NULL, 'hideId', NULL)
                     || CASE WHEN ($5 = 'RETURN') <> $6::boolean THEN jsonb_build_object('fromLocationId', NULL, 'toLocationId', m."fromLocationId") ELSE '{}' END)).*
                   FROM (SELECT * FROM "StockMove" WHERE "tenantId" = $3 AND reason = 'ISSUE' AND "fromLocationId" IS NOT NULL ORDER BY id LIMIT 1) m`, [id, order!.id, A.tenant, extra, reason, undone])
        await move(rows[2]!, 'ISSUE')
        expect(await protects()).toBe(true)
        await move(rows[3]!, 'RETURN')
        expect(await protects()).toBe(false)
        await move(rows[4]!, 'RETURN', true)
        expect(await protects()).toBe(true)
        await move(rows[5]!, 'ISSUE', true)
        expect(await protects()).toBe(false)
      } finally {
        await force(`DELETE FROM "GarmentProtectorLot" WHERE id = $1`, [rows[0]])
        await force(`DELETE FROM "MaterialSubstitution" WHERE id = $1`, [rows[1]])
        await force(`DELETE FROM "StockMove" WHERE id = ANY($1::uuid[])`, [rows])
        await force(`DELETE FROM "Item" WHERE id = $1`, [extra])
      }
      // An order that names no version yet asks every version of its product.
      await force(`UPDATE "WorkOrder" SET "styleRevisionId" = NULL WHERE id = $1`, [order!.id])
      expect([await deep(true), await deep(false)]).toEqual([true, false])
      await saidToProtect(admin, order!.styleId, null)
      expect(await protects()).toBe(true)
    } finally {
      await force(`UPDATE "WorkOrder" SET "styleRevisionId" = $2 WHERE id = $1`, [order!.id, order!.revisionId])
      await force(`DELETE FROM "BomLine" WHERE "revisionId" = ANY($1::uuid[])`, [insert.map((made) => made.revisionId)])
      await force(`DELETE FROM "StyleRevision" WHERE id = ANY($1::uuid[])`, [insert.map((made) => made.revisionId)])
      await force(`DELETE FROM "Style" WHERE id = ANY($1::uuid[])`, [insert.map((made) => made.styleId)])
      await force(`DELETE FROM "Item" WHERE id = ANY($1::uuid[])`, [insert.map((made) => made.itemId)])
      await force(`UPDATE "BomLine" SET "subAssemblyStyleId" = NULL, "subAssemblyRevisionId" = NULL WHERE id = $1`, [line!.id])
      for (const item of items) await set(item.id, item.kind, item.part)
      await elsewhere.back()
      await kept.back()
    }
  })

  it('a hold on a lot or a hide that is such a part; on a shipment, a parcel, or nothing that is found: always', async () => {
    const [lot] = await admin<{ id: string; itemId: string; kind: string; part: boolean; hide: string | null }>(
      `SELECT l.id, l."itemId", i.kind::text AS kind, i."isPpeComponent" AS part, (SELECT h.id FROM "Hide" h WHERE h."lotId" = l.id LIMIT 1) AS hide FROM "Lot" l JOIN "Item" i ON i.id = l."itemId" WHERE l."tenantId" = $1 AND EXISTS (SELECT 1 FROM "Hide" h WHERE h."lotId" = l.id) ORDER BY l.id LIMIT 1`, [A.tenant])
    const held = (type: string, ...ids: string[]) => asked('"factory_held_protects"($1, $2, $3::uuid[])', [A.tenant, type, ids])
    const set = (part: boolean) => force(`UPDATE "Item" SET "isPpeComponent" = $2 WHERE id = $1`, [lot!.itemId, part])
    const both = async () => [await held('Lot', lot!.id), await held('Hide', lot!.hide!)]
    // Made-up products: one has this leather among its materials, the other may use it there instead of its own.
    const [line] = await admin<{ id: string; styleId: string; revisionId: string }>(`SELECT id, "styleId", "revisionId" FROM "BomLine" WHERE "tenantId" = $1 AND "subAssemblyRevisionId" IS NULL ORDER BY id LIMIT 1`, [A.tenant])
    const used = [`SELECT "id" FROM "BomLine" WHERE "tenantId" = '${A.tenant}' AND "itemId" = '${lot!.itemId}'`, `SELECT "id" FROM "BomLineAlternate" WHERE "tenantId" = '${A.tenant}' AND "itemId" = '${lot!.itemId}'`] as const
    const [lines, alternates] = [await admin<{ id: string }>(used[0]), await admin<{ id: string }>(used[1])]
    const other = { itemId: newId(), alternateId: newId() }
    const made = [0, 1].map(() => ({ id: newId(), styleId: newId(), revisionId: newId() }))
    const copy = (table: string, from: string, change: Record<string, unknown>) =>
      force(`INSERT INTO "${table}" SELECT (jsonb_populate_record(x, $2::jsonb)).* FROM "${table}" x WHERE x.id = $1`, [from, JSON.stringify(change)])
    const say = (index: number, said: boolean, category: string) => force(`UPDATE "Style" SET "protectionSaid" = $2, "ppeCategory" = $3::"PpeCategory", "ppeStandard" = NULL, "ppeClass" = NULL WHERE id = $1`, [made[index]!.styleId, said, category])
    try {
      // The practice company's own products leave this leather for the time of the case.
      await copy('Item', lot!.itemId, { id: other.itemId, code: 'MADE-UP-OTHER', kind: 'TRIM', isPpeComponent: false })
      await force(`UPDATE "BomLine" SET "itemId" = $2 WHERE id = ANY($1::uuid[])`, [lines.map((row) => row.id), other.itemId])
      await force(`UPDATE "BomLineAlternate" SET "itemId" = $2 WHERE id = ANY($1::uuid[])`, [alternates.map((row) => row.id), other.itemId])
      await set(false)
      expect([...(await both()), await held('Shipment', lot!.id), await held('Parcel', lot!.id), await held('Lot', newId())]).toEqual([false, false, true, true, true])
      // One of them is not found: nobody can say that it does not.
      expect([await held('Lot', lot!.id, newId()), await held('Hide', lot!.hide!, newId()), await held('Lot', lot!.id, lot!.id)]).toEqual([true, true, false])
      await set(true)
      expect(await both()).toEqual([true, true])
      await set(false)
      for (const [index, one] of made.entries()) {
        await copy('Style', line!.styleId, { id: one.styleId, code: `MADE-UP-LEATHER-${index}`, protectionSaid: true, ppeCategory: 'NOT_PPE', ppeStandard: null, ppeClass: null })
        await copy('StyleRevision', line!.revisionId, { id: one.revisionId, styleId: one.styleId })
        await copy('BomLine', line!.id, { id: one.id, styleId: one.styleId, revisionId: one.revisionId, itemId: index === 0 ? lot!.itemId : other.itemId })
      }
      await force(`INSERT INTO "BomLineAlternate" (id, "tenantId", "revisionId", "bomLineId", priority, "itemId") VALUES ($1, $2, $3, $4, 1, $5)`, [other.alternateId, A.tenant, made[1]!.revisionId, made[1]!.id, lot!.itemId])
      expect(await both()).toEqual([false, false])
      for (const index of [0, 1]) {
        // The garment protects its rider; or nobody said yet that it does not.
        await say(index, true, 'CATEGORY_II')
        expect(await both(), `product ${index}: it protects`).toEqual([true, true])
        await say(index, false, 'NOT_PPE')
        expect(await both(), `product ${index}: nobody said`).toEqual([true, true])
        await say(index, true, 'NOT_PPE')
        expect(await both(), `product ${index}: it does not`).toEqual([false, false])
      }
      // A part that protects stands beside the leather in that version.
      const beside = newId()
      await copy('BomLine', made[0]!.id, { id: beside, seq: 9_001, itemId: other.itemId })
      expect(await both()).toEqual([false, false])
      await force(`UPDATE "Item" SET "isPpeComponent" = true WHERE id = $1`, [other.itemId])
      expect(await both()).toEqual([true, true])
    } finally {
      await force(`DELETE FROM "BomLineAlternate" WHERE id = $1`, [other.alternateId])
      await force(`DELETE FROM "BomLine" WHERE "revisionId" = ANY($1::uuid[])`, [made.map((one) => one.revisionId)])
      await force(`DELETE FROM "StyleRevision" WHERE id = ANY($1::uuid[])`, [made.map((one) => one.revisionId)])
      await force(`DELETE FROM "Style" WHERE id = ANY($1::uuid[])`, [made.map((one) => one.styleId)])
      await force(`UPDATE "BomLine" SET "itemId" = $2 WHERE id = ANY($1::uuid[])`, [lines.map((row) => row.id), lot!.itemId])
      await force(`UPDATE "BomLineAlternate" SET "itemId" = $2 WHERE id = ANY($1::uuid[])`, [alternates.map((row) => row.id), lot!.itemId])
      await force(`DELETE FROM "Item" WHERE id = $1`, [other.itemId])
      await set(lot!.part)
    }
  })

  it('a lot, an incoming check and a non-conformity about such a leather keep theirs too; of all that a non-conformity names, one thing is enough', async () => {
    const [lot] = await admin<{ id: string; itemId: string; companyId: string; siteId: string; part: boolean }>(
      `SELECT l.id, l."itemId", l."companyId", l."siteId", i."isPpeComponent" AS part FROM "Lot" l JOIN "Item" i ON i.id = l."itemId" WHERE l."tenantId" = $1 AND EXISTS (SELECT 1 FROM "Hide" h WHERE h."lotId" = l.id) ORDER BY l.id LIMIT 1`, [A.tenant])
    const [order] = await admin<{ id: string; styleId: string; revisionId: string; lineId: string }>(
      `SELECT w.id, w."styleId", w."styleRevisionId" AS "revisionId", b.id AS "lineId" FROM "WorkOrder" w JOIN "BomLine" b ON b."revisionId" = w."styleRevisionId" AND b."subAssemblyRevisionId" IS NULL WHERE w."tenantId" = $1 ORDER BY w.id, b.seq LIMIT 1`, [A.tenant])
    const [product, ncr, check] = [{ styleId: newId(), revisionId: newId(), lineId: newId() }, newId(), newId()]
    const copy = (table: string, from: string, change: Record<string, unknown>) =>
      force(`INSERT INTO "${table}" SELECT (jsonb_populate_record(x, $2::jsonb)).* FROM "${table}" x WHERE x.id = $1`, [from, JSON.stringify(change)])
    const kept = await keptStyle(admin, order!.styleId)
    const free = await inNoProduct(admin, lot!.itemId)
    const say = (said: boolean, category: string) => force(`UPDATE "Style" SET "protectionSaid" = $2, "ppeCategory" = $3::"PpeCategory" WHERE id = $1`, [product.styleId, said, category])
    const whole = { workOrderId: order!.id, styleId: order!.styleId, itemId: lot!.itemId, lotId: lot!.id }
    const about = async (named: Partial<typeof whole>) => {
      await force('UPDATE "Nonconformance" SET "workOrderId" = $2, "styleId" = $3, "itemId" = $4, "lotId" = $5 WHERE id = $1', [ncr, named.workOrderId ?? null, named.styleId ?? null, named.itemId ?? null, named.lotId ?? null])
      return asked('"factory_checked_protects"($1, $2, $3)', [A.tenant, 'Nonconformance', ncr])
    }
    const incoming = async (named: { itemId?: string; lotId?: string }) => {
      await force('UPDATE "IncomingInspection" SET "itemId" = $2, "lotId" = $3, "workOrderId" = NULL WHERE id = $1', [check, named.itemId ?? null, named.lotId ?? null])
      return asked('"factory_checked_protects"($1, $2, $3)', [A.tenant, 'IncomingInspection', check])
    }
    // The leather by itself (what the release of its lot asks), a check of it by its lot and by its name, and non-conformities that name it last.
    const leather = async () => [
      await asked('"factory_material_protects"($1, $2)', [A.tenant, lot!.itemId]),
      await incoming({ lotId: lot!.id }),
      await incoming({ itemId: lot!.itemId }),
      await about({ lotId: lot!.id }),
      await about({ workOrderId: order!.id, itemId: lot!.itemId }),
      await about({ styleId: order!.styleId, lotId: lot!.id }),
      await about(whole),
    ]
    const all = (yes: boolean) => Array.from({ length: 7 }, () => yes)
    try {
      await force(`UPDATE "Item" SET "isPpeComponent" = false WHERE id = $1`, [lot!.itemId])
      await saidToProtect(admin, order!.styleId, false)
      await force(
        `INSERT INTO "Nonconformance" (id, "tenantId", "companyId", "siteId", number, title, source, "foundAt", "foundOn", "quantityAffected", uom, severity)
         VALUES ($1, $2, $3, $4, 'MADE-UP-NCR', 'Made up', (enum_range(NULL::"NcrSource"))[1], (enum_range(NULL::"QualityStage"))[1], now(), 1, 'PCS', 'MAJOR')`, [ncr, A.tenant, lot!.companyId, lot!.siteId])
      await force(`INSERT INTO "IncomingInspection" (id, "tenantId", "companyId", "siteId", number, "planVersionId", "lotSize", uom, "sampleSize") VALUES ($1, $2, $3, $4, 'MADE-UP-CHECK', $5, 1, 'FT2', 1)`, [check, A.tenant, lot!.companyId, lot!.siteId, newId()])
      expect(await leather()).toEqual(all(false))
      // It names nothing: nobody knows what it is about.
      expect(await about({})).toBe(true)
      // A made-up garment of this leather: it protects; nobody said yet that it does not; it does not.
      await copy('Style', order!.styleId, { id: product.styleId, code: 'MADE-UP-SUIT', protectionSaid: true, ppeCategory: 'NOT_PPE', ppeStandard: null, ppeClass: null })
      await copy('StyleRevision', order!.revisionId, { id: product.revisionId, styleId: product.styleId })
      await copy('BomLine', order!.lineId, { id: product.lineId, styleId: product.styleId, revisionId: product.revisionId, itemId: lot!.itemId })
      expect(await leather()).toEqual(all(false))
      await say(true, 'CATEGORY_II')
      expect(await leather()).toEqual(all(true))
      // Beside an order that does not protect, the product it names is enough; so is the order beside a product that does not.
      expect(await about({ workOrderId: order!.id, styleId: product.styleId })).toBe(true)
      expect(await about({ workOrderId: order!.id, styleId: order!.styleId })).toBe(false)
      await say(false, 'NOT_PPE')
      expect(await leather()).toEqual(all(true))
      await say(true, 'NOT_PPE')
      expect(await leather()).toEqual(all(false))
      await saidToProtect(admin, order!.styleId, true)
      expect(await about({ workOrderId: order!.id, styleId: product.styleId, lotId: lot!.id })).toBe(true)
    } finally {
      await force('DELETE FROM "Nonconformance" WHERE id = $1', [ncr])
      await force('DELETE FROM "IncomingInspection" WHERE id = $1', [check])
      await force('DELETE FROM "BomLine" WHERE id = $1', [product.lineId])
      await force('DELETE FROM "StyleRevision" WHERE id = $1', [product.revisionId])
      await force('DELETE FROM "Style" WHERE id = $1', [product.styleId])
      await force('UPDATE "Item" SET "isPpeComponent" = $2 WHERE id = $1', [lot!.itemId, lot!.part])
      await free.back()
      await kept.back()
    }
  })

  it('"it does not protect", said by who is alone, stands among what was said yes to alone: it opens the rest', async () => {
    const [style] = await admin<{ id: string }>(
      `SELECT s.id FROM "Style" s WHERE s."tenantId" = $1 AND s.status <> 'ARCHIVED' AND NOT EXISTS (SELECT 1 FROM "WorkOrder" w WHERE w."styleId" = s.id) AND NOT EXISTS (SELECT 1 FROM "SalesOrderLine" l WHERE l."styleId" = s.id) ORDER BY s.id LIMIT 1`, [A.tenant])
    const kept = await keptStyle(admin, style!.id)
    await saidToProtect(admin, style!.id, null)
    await as(boss, 'POST', '/product/styles/say-protection', { styleIds: [style!.id], protects: false, override: { reason: 'Made-up: it is a scarf', codes: ['PROTECTION_GOES'] } })
    const [line] = await admin<Json>(`SELECT after FROM "AuditLog" WHERE "recordType" = 'Style' AND "recordId" = $1 ORDER BY at DESC, id DESC LIMIT 1`, [style!.id])
    expect(line!.after).toMatchObject({ ppeCategory: 'NOT_PPE', protectionSaid: true, alone: true })
    await kept.back()
  })
})
