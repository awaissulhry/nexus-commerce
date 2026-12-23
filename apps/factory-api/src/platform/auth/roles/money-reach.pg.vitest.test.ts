import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { moneyReachNames } from '@nexus/factory-domain/auth/roles/money-reach'
import { newId } from '@nexus/factory-domain/core/ids'
import { addTenant, addUser, Browser, enrolTotp, startHarness, stepUp, type Harness, type TestTenant } from '../sessions/testing/harness'

/**
 * Two roles of one person never show more money than either was given for: refused in words on every way a role comes to somebody (given, invited,
 * opened again) and when a role is changed under the people who hold it, whichever of the two came first; taking away is never refused, and who
 * holds two such roles already is named in All settings. Through the real app and sign-in, on a throwaway database. Every name is made up.
 */

let h: Harness
let tenant: TestTenant
let owner: Browser
let secret: string
const PARTY = newId()
const OTHER = newId()
let prices: string
let reader: string
let count = 0

type Json = Record<string, any>
const asOwner = async (method: 'post' | 'patch', url: string, body: Json = {}) => {
  await stepUp(h, owner, secret)
  return method === 'patch' ? owner.send('PATCH' as never, url, body) : owner.post(url, body)
}
const roleMade = async (name: string, content: Json): Promise<Json> => {
  const answer = await asOwner('post', '/auth/roles', { key: `made_up_${++count}`, name, ...content })
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  return answer.body
}
const somebody = async (name = `Made-up ${++count}`) => {
  const user = await addUser(h, tenant, { email: `reach.${++count}@example.com` })
  await h.db.admin.query(`UPDATE "User" SET "displayName" = $2 WHERE id = $1`, [user.id, name])
  return user.id
}
const give = (userId: string, roleId: string, scope: Json = { allCompanies: true }) => asOwner('post', `/auth/users/${userId}/roles`, { roleId, ...scope })
/** A role written before this was asked: straight into the database. */
const hadBefore = (userId: string, roleId: string, scope: { readonly partyIds?: string[] } = {}) =>
  h.db.admin.query(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "partyIds", "validFrom", "updatedAt") VALUES ($1, $2, $3, $4, true, $5::uuid[], now() - interval '400 days', now())`, [newId(), tenant.id, userId, roleId, scope.partyIds ?? []])
const rolesOf = async (userId: string) => ((await owner.get(`/auth/users/${userId}/roles`)).body.assignments as Json[]).filter((entry) => entry.endedAt === null)
const ONE = { allCompanies: true, partyIds: [PARTY] }
const refusedAt = (answer: { readonly status: number; readonly body: Json }) => {
  const names = moneyReachNames(answer.body?.error?.issues ?? [])
  if (names) for (const role of [names.limited, names.wider]) expect(role.key).toMatch(/^custom\./)
  return { status: answer.status, path: answer.body?.error?.issues?.[0]?.path, names: names && { ...names, limited: names.limited.name, wider: names.wider.name } }
}
const attention = async () => ((await owner.get('/admin/security/attention')).body.items as Json[]).filter((item) => item.kind === 'moneyFurther')

beforeAll(async () => {
  h = await startHarness('money_reach')
  tenant = await addTenant(h, 'reach', 2)
  const user = await addUser(h, tenant, { email: 'owner@example.com', role: 'owner' })
  owner = new Browser(h.app)
  const answer = await owner.signIn('reach', user.email, user.password)
  if (answer.body.status !== 'signed_in') throw new Error(JSON.stringify(answer.body))
  secret = await enrolTotp(h, owner)
  prices = (await roleMade('Prices of some', { permissions: ['orders.view'], grains: ['price'], requireMfa: true })).id
  reader = (await roleMade('Reads every order', { permissions: ['orders.view', 'parties.view'], grains: [] })).id
}, 600_000)

afterAll(async () => {
  await h?.close()
})

describe('a role is given', () => {
  it('prices of one customer, then a role that reads every customer: refused, with the two roles; and the other way round', async () => {
    const first = await somebody()
    expect((await give(first, prices, ONE)).status).toBe(200)
    expect(refusedAt(await give(first, reader))).toEqual({ status: 409, path: 'roleId/moneyReachesFurther', names: { grains: ['price'], limited: 'Prices of some', wider: 'Reads every order', more: 0 } })
    const second = await somebody()
    expect((await give(second, reader)).status).toBe(200)
    expect(refusedAt(await give(second, prices, ONE))).toMatchObject({ status: 409, path: 'roleId/moneyReachesFurther', names: { limited: 'Prices of some', wider: 'Reads every order' } })
    for (const id of [first, second]) expect(await rolesOf(id)).toHaveLength(1)
  })

  it('both ways out work: the other role limited to the same customer, or the money for everything', async () => {
    const first = await somebody()
    expect((await give(first, prices, ONE)).status).toBe(200)
    expect((await give(first, reader, ONE)).status).toBe(200)
    expect(refusedAt(await give(first, reader, { allCompanies: true, partyIds: [PARTY, OTHER] })).status).toBe(409)
    const second = await somebody()
    expect((await give(second, prices)).status).toBe(200)
    expect((await give(second, reader)).status).toBe(200)
  })

  it('one company beside every company; and a role from a later day is asked today', async () => {
    const [company] = tenant.companies
    const first = await somebody()
    expect((await give(first, prices, { allCompanies: false, companyIds: [company!.id] })).status).toBe(200)
    const later = new Date(h.clock.now().getTime() + 30 * 86_400_000).toISOString()
    expect(refusedAt(await give(first, reader, { allCompanies: true, validFrom: later })).status).toBe(409)
    expect((await give(first, reader, { allCompanies: false, companyIds: [company!.id] })).status).toBe(200)
  })

  it('two people give the two roles in the same second: only one of them is taken, every time', async () => {
    for (let turn = 0; turn < 6; turn++) {
      const id = await somebody()
      await stepUp(h, owner, secret)
      const answers = await Promise.all([owner.post(`/auth/users/${id}/roles`, { roleId: prices, ...ONE }), owner.post(`/auth/users/${id}/roles`, { roleId: reader, allCompanies: true })])
      expect(answers.map((answer) => answer.status).sort(), `turn ${turn}`).toEqual([200, 409])
      expect(await rolesOf(id)).toHaveLength(1)
    }
  })
})

describe('an invitation, and a login opened again', () => {
  it('two such roles in one invitation: refused at the role, and nobody is invited', async () => {
    const invite = (roles: Json[]) => asOwner('post', '/auth/invitations', { email: `reach.invited.${++count}@example.com`, displayName: 'Made-up invited', roles })
    expect(refusedAt(await invite([{ roleId: reader, allCompanies: true }, { roleId: prices, ...ONE }]))).toMatchObject({ status: 409, path: 'roles/1/roleId/moneyReachesFurther', names: { limited: 'Prices of some', wider: 'Reads every order' } })
    expect(refusedAt(await invite([{ roleId: prices, ...ONE }, { roleId: reader, allCompanies: true }]))).toMatchObject({ status: 409, path: 'roles/0/roleId/moneyReachesFurther' })
    expect((await h.db.admin.query(`SELECT count(*)::int AS n FROM "User" WHERE email LIKE 'reach.invited.%'`)).rows[0].n).toBe(0)
    expect((await invite([{ roleId: prices, ...ONE }, { roleId: reader, ...ONE }])).status).toBeLessThan(300)
  })

  it('a closed login with two such roles of before opens again without the money one, and says which did not come back', async () => {
    const id = await somebody()
    await hadBefore(id, prices, { partyIds: [PARTY] })
    await hadBefore(id, reader)
    const version = (await h.db.admin.query(`SELECT version FROM "User" WHERE id = $1`, [id])).rows[0].version
    const closed = await asOwner('post', `/auth/users/${id}/deactivate`, { version, reason: 'Made-up: left' })
    expect(closed.status, JSON.stringify(closed.body)).toBeLessThan(300)
    const opened = await asOwner('post', `/auth/users/${id}/open-again`)
    expect(opened.status, JSON.stringify(opened.body)).toBeLessThan(300)
    expect(opened.body).toMatchObject({ rolesBack: 1, rolesLeft: ['Prices of some'] })
    expect((await rolesOf(id)).map((row) => row.roleName)).toEqual(['Reads every order'])
  })
})

describe('a role is changed under the people who hold it', () => {
  const versionOf = async (roleId: string) => ((await owner.get('/auth/roles')).body.roles as Json[]).find((role) => role.id === roleId)!.version as number
  const edit = async (roleId: string, body: Json) => asOwner('patch', `/auth/roles/${roleId}`, { version: await versionOf(roleId), ...body })

  it('it gets a money right that some of them hold beside a wider role: refused, with whose roles and how many more', async () => {
    const desk = await roleMade('Desk of some', { permissions: ['orders.view'], grains: [], requireMfa: true })
    for (const name of ['Made-up Zoe', 'Made-up Amir']) {
      const id = await somebody(name)
      expect((await give(id, desk.id, ONE)).status).toBe(200)
      expect((await give(id, reader)).status).toBe(200)
    }
    const refused = await edit(desk.id, { grains: ['cost'] })
    expect(refusedAt(refused)).toEqual({ status: 409, path: 'body/moneyReachesFurther', names: { grains: ['cost'], limited: 'Desk of some', wider: 'Reads every order', person: 'Made-up Amir', more: 1 } })
    expect((await h.db.admin.query(`SELECT grains FROM "Role" WHERE id = $1`, [desk.id])).rows[0].grains).toEqual([])
    // Another name, or less than before, asks nothing.
    expect((await edit(desk.id, { name: 'Desk of a few' })).status).toBe(200)
  })

  it('the wider role lets them read more: refused; less is always taken', async () => {
    const wide = await roleMade('Wide reader', { permissions: ['orders.view', 'parties.view'], grains: [] })
    const id = await somebody('Made-up Before')
    await hadBefore(id, prices, { partyIds: [PARTY] })
    await hadBefore(id, wide.id)
    expect(refusedAt(await edit(wide.id, { permissions: ['orders.view', 'parties.view', 'quotes.view'] }))).toMatchObject({ status: 409, names: { person: 'Made-up Before', limited: 'Prices of some', wider: 'Wide reader', more: 0 } })
    expect((await edit(wide.id, { permissions: ['orders.view'] })).status).toBe(200)
  })
})

describe('who holds two such roles already', () => {
  it('is named in All settings with the way to their page, until one of the roles goes; ending a role is never refused', async () => {
    const id = await somebody('Made-up Already')
    const finance = (await roleMade('Every price', { permissions: ['orders.view'], grains: ['price'], requireMfa: true })).id
    await hadBefore(id, prices, { partyIds: [PARTY] })
    await hadBefore(id, reader)
    await hadBefore(id, finance)
    const mine = async () => (await attention()).filter((item) => item.subject === 'Made-up Already')
    // While they see every price anyway nothing goes further.
    expect(await mine()).toEqual([])
    const end = async (roleId: string) => {
      const row = (await rolesOf(id)).find((entry) => entry.roleId === roleId)!
      return asOwner('post', `/auth/role-assignments/${row.id}/end`, { version: row.version, reason: 'Made-up' })
    }
    const ended = await end(finance)
    expect(ended.status, JSON.stringify(ended.body)).toBeLessThan(300)
    // Who takes the wide money role away thinks it is done: the answer says what is left, and because of which two roles.
    expect(ended.body.stillShows).toMatchObject({ grains: ['price'], limited: { name: 'Prices of some' }, wider: { name: 'Reads every order' }, person: 'Made-up Already', more: 0 })
    expect(await mine()).toMatchObject([{ kind: 'moneyFurther', href: `/admin/users/${id}?tab=roles`, severity: 'critical' }])
    const last = await end(reader)
    expect([last.status, last.body.stillShows]).toEqual([200, null])
    expect(await mine()).toEqual([])
  })

  it('a role that loses its money, or is put away, says who still sees it all the same, and for how many', async () => {
    const wide = await roleMade('Every price of the desk', { permissions: ['orders.view'], grains: ['price', 'cost'], requireMfa: true })
    for (const name of ['Made-up Berta', 'Made-up Carlo']) {
      const id = await somebody(name)
      await hadBefore(id, prices, { partyIds: [PARTY] })
      await hadBefore(id, reader)
      await hadBefore(id, wide.id)
    }
    // Somebody who holds nothing beside it sees nothing any more.
    await hadBefore(await somebody('Made-up Alone'), wide.id)
    const version = async () => ((await owner.get('/auth/roles')).body.roles as Json[]).find((role) => role.id === wide.id)!.version as number
    const renamed = await asOwner('patch', `/auth/roles/${wide.id}`, { version: await version(), name: 'Every price of the office' })
    expect([renamed.status, renamed.body.stillShows]).toEqual([200, null])
    const lowered = await asOwner('patch', `/auth/roles/${wide.id}`, { version: await version(), grains: ['cost'] })
    expect(lowered.status, JSON.stringify(lowered.body)).toBe(200)
    expect(lowered.body.stillShows).toMatchObject({ grains: ['price'], limited: { name: 'Prices of some' }, person: 'Made-up Berta', more: 1 })
    const away = await asOwner('post', `/auth/roles/${wide.id}/archive`, { version: await version(), reason: 'Made-up: not used any more' })
    expect(away.status, JSON.stringify(away.body)).toBe(200)
    expect(away.body.stillShows).toMatchObject({ person: 'Made-up Berta', wider: { name: 'Reads every order' }, more: 1 })
  })

  it('the name of who still sees it is only for who reads people and their roles for every customer', async () => {
    const wide = await roleMade('Every price of the back desk', { permissions: ['orders.view'], grains: ['price'], requireMfa: true })
    const some = await somebody('Made-up Dario')
    await hadBefore(some, prices, { partyIds: [PARTY] })
    await hadBefore(some, reader)
    await hadBefore(some, wide.id)
    // Somebody who changes roles, for every customer, and does not read people.
    const maker = await addUser(h, tenant, { email: 'maker@example.com' })
    const making = await roleMade('Makes roles', { permissions: ['roles.view', 'roles.manage', 'roles.assign', 'orders.view', 'parties.view', 'quotes.view'], grains: ['price'], requireMfa: true })
    await hadBefore(maker.id, making.id)
    const browser = new Browser(h.app)
    expect((await browser.signIn('reach', maker.email, maker.password)).body.status).toBe('signed_in')
    const code = await enrolTotp(h, browser)
    const roles = async () => (await browser.get('/auth/roles')).body.roles as Json[]
    const edit = async (body: Json, roleId = wide.id as string) => {
      await stepUp(h, browser, code)
      return browser.send('PATCH' as never, `/auth/roles/${roleId}`, { version: (await roles()).find((role) => role.id === roleId)!.version, ...body })
    }
    const lowered = await edit({ grains: [] })
    expect(lowered.status, JSON.stringify(lowered.body)).toBe(200)
    expect(lowered.body.stillShows).toMatchObject({ grains: ['price'], limited: { name: 'Prices of some' }, person: null, more: 0 })
    expect(JSON.stringify(lowered.body)).not.toContain('Dario')
    // The refusal of an edit under many people counts them, and names nobody either.
    const under = await roleMade('Reads some orders', { permissions: ['orders.view'], grains: [] })
    for (const name of ['Made-up Elsa', 'Made-up Fabio']) {
      const id = await somebody(name)
      await hadBefore(id, prices, { partyIds: [PARTY] })
      await hadBefore(id, under.id)
    }
    const refused = await edit({ permissions: ['orders.view', 'parties.view'] }, under.id)
    expect(refusedAt(refused)).toEqual({ status: 409, path: 'body/moneyReachesFurther', names: { grains: ['price'], limited: 'Prices of some', wider: 'Reads some orders', more: 1 } })
    expect(JSON.stringify(refused.body)).not.toMatch(/Elsa|Fabio/)
  })
})
