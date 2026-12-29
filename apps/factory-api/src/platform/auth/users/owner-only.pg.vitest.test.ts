import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { addTenant, addUser, Browser, enrolTotp, startHarness, stepUp, type Harness, type TestTenant, type TestUser } from '../sessions/testing/harness'

/**
 * gh-b-1 (glitch hunt 2026-12-07, BASE B2): only an Owner changes the access of an Owner. Before it an administrator could
 * suspend, deactivate, force a new password for, make a sign-in link for, or end the Owner role of the only Owner, and
 * nobody could give the Owner role again (it sees prices: only an Owner gives it). Made-up names and example.com only.
 */

let h: Harness
let tenant: TestTenant
let owner: TestUser
let secondOwner: TestUser
let admin: Browser
let adminSecret: string
let other: Browser
let otherSecret: string
let clerk: TestUser

async function signedIn(user: TestUser): Promise<{ browser: Browser; secret: string }> {
  const browser = new Browser(h.app)
  const answer = await browser.signIn('echo', user.email, user.password)
  if (answer.body.status !== 'signed_in') throw new Error(`sign-in ${user.email}: ${answer.status} ${JSON.stringify(answer.body)}`)
  return { browser, secret: await enrolTotp(h, browser) }
}
async function versionOf(browser: Browser, userId: string): Promise<number> {
  const users = (await browser.get('/auth/users')).body.users as { id: string; version: number }[]
  return users.find((user) => user.id === userId)!.version
}
async function act(browser: Browser, secret: string, userId: string, action: string) {
  await stepUp(h, browser, secret)
  const body = action === 'sign-in-link' ? {} : { version: await versionOf(browser, userId) }
  return browser.post(`/auth/users/${userId}/${action}`, body)
}
async function ownerAssignment(browser: Browser, userId: string) {
  const assignments = (await browser.get(`/auth/users/${userId}/roles`)).body.assignments as { id: string; roleKey: string; version: number; live: boolean }[]
  return assignments.find((row) => row.roleKey === 'owner' && row.live)!
}
const OWNER_ONLY = 'Only an Owner changes the access of an Owner.'

beforeAll(async () => {
  h = await startHarness('owner_only')
  tenant = await addTenant(h, 'echo')
  owner = await addUser(h, tenant, { email: 'owner@example.com', role: 'owner' })
  const a = await signedIn(await addUser(h, tenant, { email: 'admin@example.com', role: 'admin' }))
  admin = a.browser
  adminSecret = a.secret
  clerk = await addUser(h, tenant, { email: 'clerk@example.com', role: 'sales' })
}, 180_000)

afterAll(async () => {
  await h?.close()
})

describe('an administrator who is not an Owner', () => {
  it('cannot suspend, deactivate, force a new password, make a sign-in link or reactivate an Owner: 403 ownerOnly', async () => {
    for (const action of ['suspend', 'deactivate', 'require-password-reset', 'sign-in-link']) {
      const refused = await act(admin, adminSecret, owner.id, action)
      expect(refused.status, action).toBe(403)
      expect(refused.body.error.issues, action).toMatchObject([{ path: 'userId/ownerOnly', message: OWNER_ONLY }])
    }
    const rows = (await h.db.admin.query(`SELECT status, "passwordHash" IS NOT NULL AS "hasPassword", "mustChangePassword" FROM "User" WHERE id = $1`, [owner.id])).rows
    expect(rows).toEqual([{ status: 'ACTIVE', hasPassword: true, mustChangePassword: false }])
    expect(Number((await h.db.admin.query(`SELECT count(*) FROM "PasswordReset" WHERE "userId" = $1`, [owner.id])).rows[0].count)).toBe(0)
  })

  it('cannot end the Owner role of an Owner: 403 ownerOnly, the role stays', async () => {
    await stepUp(h, admin, adminSecret)
    const row = await ownerAssignment(admin, owner.id)
    const refused = await admin.post(`/auth/role-assignments/${row.id}/end`, { version: row.version })
    expect(refused.status).toBe(403)
    expect(refused.body.error.issues).toMatchObject([{ path: 'assignmentId/ownerOnly', message: OWNER_ONLY }])
    expect((await ownerAssignment(admin, owner.id)).live).toBe(true)
  })

  it('still changes the access of anyone else', async () => {
    const suspended = await act(admin, adminSecret, clerk.id, 'suspend')
    expect(suspended.status).toBe(200)
    expect(suspended.body.status).toBe('SUSPENDED')
    expect((await act(admin, adminSecret, clerk.id, 'reactivate')).status).toBe(200)
  })
})

describe('an Owner', () => {
  it('changes the access of another Owner (two Owners: one stays)', async () => {
    secondOwner = await addUser(h, tenant, { email: 'second.owner@example.com', role: 'owner' })
    const o = await signedIn(secondOwner)
    other = o.browser
    otherSecret = o.secret
    const suspended = await act(other, otherSecret, owner.id, 'suspend')
    expect(suspended.status).toBe(200)
    expect(suspended.body.status).toBe('SUSPENDED')
    // the administrator may not undo an Owner's decision either
    const notBack = await act(admin, adminSecret, owner.id, 'reactivate')
    expect(notBack.status).toBe(403)
    expect(notBack.body.error.issues).toMatchObject([{ path: 'userId/ownerOnly', message: OWNER_ONLY }])
    expect((await act(other, otherSecret, owner.id, 'reactivate')).status).toBe(200)
  })
})
