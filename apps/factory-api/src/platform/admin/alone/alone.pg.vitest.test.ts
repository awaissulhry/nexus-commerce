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

/**
 * "While you are the only person who may say yes, you may say yes to your own ask. It stops by itself when a second person can."
 * (./alone.ts, platform/approvals/alone.ts, the …_alone_yes_guards functions and triggers) on the local stack: a throwaway PostgreSQL 17
 * database from the migrations (the runtime login: row-level security and the guards are real), the app's real routes, real sign-ins with
 * two-factor. A company of one person who keeps its settings; a second person comes, is suspended, comes back and loses the right. Every
 * name and number is made up. Run with `node scripts/factory/run-pg-tests.mjs platform/admin/alone`.
 */

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH'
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
    expect(await as(boss, 'GET', `/org/companies/${A.company}/alone`)).toEqual({ companyId: A.company, on: null, offAt: null, others: false, maySwitchOn: true })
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
