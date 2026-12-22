import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { businessDate } from '@nexus/factory-domain/core/time'
import { addDays } from '@nexus/factory-domain/people/employees/rules'
import { syncAllTenants } from '../../../platform/auth/roles/sync'
import { addTenant, addUser, Browser, enrolTotp, notBehindSystemClock, startHarness, stepUp, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { switchOnPerformance } from '../privacy/testing/performance-gate'

/**
 * People › Everybody through the real app with real sign-ins (office two-factor, an enrolled tablet, the FLOOR database role): one list of
 * office and floor with what is missing; several people added in one press whose printed badge really signs in; the first PIN chosen with
 * the badge; Undo while nobody signed in; "Leaves…" that closes by itself; "Came back" on the same record and its Undo; a new phone and a
 * closed login opened again with the roles kept. Each act is refused to who had no right to it before. Names are made up.
 */

let h: Harness
let tenant: TestTenant
let other: TestTenant
let owner: Browser
let hr: Browser
let supervisor: Browser
let site: { readonly id: string; readonly companyId: string }
let tablet: Browser
let operatorRole: string
let departmentId: string
let teamId: string
const totp = new Map<Browser, string>()
const ids = new Map<string, string>()
const stepped = (browser: Browser) => stepUp(h, browser, totp.get(browser)!)
const admin = async (sql: string, values: unknown[] = []) => (await h.db.admin.query(sql, values)).rows as Record<string, any>[]
const today = businessDate(new Date())
const PIN = '482913'

async function signedIn(email: string, role: string): Promise<Browser> {
  const user = await addUser(h, tenant, { email, role })
  ids.set(email, user.id)
  const browser = new Browser(h.app)
  expect((await browser.signIn(tenant.slug, user.email, user.password)).body.status).toBe('signed_in')
  totp.set(browser, await enrolTotp(h, browser))
  return browser
}

async function enrolledTablet(): Promise<Browser> {
  const made = await supervisor.post('/auth/floor/devices', { siteId: site.id, name: 'Tablet one' })
  const browser = new Browser(h.app)
  await browser.get('/auth/csrf')
  expect((await browser.post('/floor/device/enrol', { code: made.body.enrolment.code, appVersion: '1.0.0' })).status).toBe(200)
  return browser
}

const ok = async (answer: Promise<{ status: number; body: any }>, status = 200) => {
  const { status: got, body } = await answer
  expect(got, JSON.stringify(body)).toBe(status)
  return body
}
const list = (browser: Browser) => ok(browser.get('/people/everybody'))
const rowOf = async (browser: Browser, name: string) => (await list(browser)).people.find((row: { name: string }) => row.name === name)
const add = (browser: Browser, names: readonly [string, string][], more: Record<string, unknown> = {}) =>
  browser.post('/people/everybody/add', { siteId: site.id, people: names.map(([firstName, lastName]) => ({ firstName, lastName })), floorRoleId: operatorRole, locale: 'en', ...more })
const chooseAndSignIn = async (badgeCode: string, pin = PIN) => {
  await ok(tablet.post('/floor/first-pin', { badgeCode, newPin: pin }))
  const answer = await tablet.post('/floor/sign-in', { badgeCode, pin })
  await tablet.post('/floor/sign-out')
  return answer
}

beforeAll(async () => {
  h = await startHarness('people_everybody')
  notBehindSystemClock(h.clock)
  tenant = await addTenant(h, 'alpha')
  other = await addTenant(h, 'beta')
  const companyId = tenant.companies[0]!.id
  site = { id: newId(), companyId }
  departmentId = newId()
  teamId = newId()
  await h.database.withScope({ audience: 'office', tenantId: tenant.id, actorId: newId() }, async (client) => {
    await client.site.create({ data: { id: site.id, companyId, code: 'P1', name: 'Test plant', kind: 'PLANT' } })
    await client.team.create({ data: { id: teamId, companyId, siteId: site.id, code: 'CUT', name: 'Cutting team' } })
  })
  await admin(`INSERT INTO "Department" (id, "tenantId", number, name, "shortName", tone, icon, seq, "workCentreKind", "updatedAt") VALUES ($1, $2, 2, 'Cutting', 'Cutting', 'orange', 'scissors', 2, 'CUTTING', now())`, [departmentId, tenant.id])
  operatorRole = (await admin(`SELECT id::text FROM "Role" WHERE "tenantId" = $1 AND key = 'operator'`, [tenant.id]))[0]!.id
  owner = await signedIn('owner@example.com', 'owner')
  hr = await signedIn('hr@example.com', 'hr')
  supervisor = await signedIn('floor@example.com', 'floor_supervisor')
  tablet = await enrolledTablet()
}, 120_000)

afterAll(async () => {
  await h?.close()
})

describe('adding several people at once', () => {
  it('makes the record, the sign-in and the badge; the printed badge chooses its PIN and signs in', async () => {
    expect((await add(owner, [['Wes', 'Worker']])).status).toBe(403) // a badge is a key: a fresh code first
    await stepped(owner)
    const made = await ok(add(owner, [['Wes', 'Worker'], ['Wade', 'Worker'], ['Willa', 'Worker']], { departmentId, teamId }), 201)
    expect(made).toMatchObject({ records: true, signIns: true })
    expect(made.badges.map((badge: any) => badge.name)).toEqual(['Wes Worker', 'Wade Worker', 'Willa Worker'])
    const [wes, wade] = made.badges

    const before = await rowOf(owner, 'Wes Worker')
    expect(before).toMatchObject({ state: 'NOT_YET_IN', needs: ['NOT_YET_IN'], act: 'PRINT_AGAIN', team: { name: 'Cutting team' }, departments: [{ name: 'Cutting' }], floor: { pin: 'TO_CHOOSE', everIn: false } })

    // An unknown badge gets the same "no" as a badge with a PIN.
    expect(await ok(tablet.post('/floor/badge-check', { badgeCode: wes.code }))).toEqual({ choosesPin: true, name: expect.any(String) })
    expect(await ok(tablet.post('/floor/badge-check', { badgeCode: `${wes.code.slice(0, -1)}${wes.code.endsWith('0') ? '4' : '0'}` }))).toEqual({ choosesPin: false, name: null })
    // Without a PIN the badge alone opens nothing.
    expect((await tablet.post('/floor/sign-in', { badgeCode: wes.code, pin: '730561' })).status).toBe(401)
    expect((await tablet.post('/floor/first-pin', { badgeCode: wes.code, newPin: '123456' })).status).toBe(400)
    expect((await chooseAndSignIn(wes.code)).body).toMatchObject({ status: 'signed_in', worker: { displayName: 'Wes W.', locale: 'en' }, pinMustChange: false })
    expect(await ok(tablet.post('/floor/badge-check', { badgeCode: wes.code }))).toEqual({ choosesPin: false, name: null })
    // The choice is made once: the same badge does not choose again.
    expect((await tablet.post('/floor/first-pin', { badgeCode: wes.code, newPin: '730561' })).status).toBe(401)
    expect(await rowOf(owner, 'Wes Worker')).toMatchObject({ state: 'WORKS', needs: [], act: null })

    // No secret in the receipts, the audit or the events.
    for (const table of ['IdempotencyReceipt', 'AuditLog', 'OutboxEvent']) {
      const [row] = await admin(`SELECT count(*)::int AS n FROM "${table}" t WHERE t::text LIKE '%' || $1 || '%' OR t::text LIKE '%' || $2 || '%'`, [wade.code, PIN])
      expect(row!.n, table).toBe(0)
    }
  })

  it('a badge of another site, an old badge and a dead badge choose no PIN', async () => {
    await stepped(owner)
    const made = await ok(add(owner, [['Olga', 'Oldbadge']]), 201)
    const [badge] = made.badges
    await admin(`UPDATE "Badge" SET "issuedAt" = now() - interval '20 days' WHERE "workerId" = $1`, [badge.workerId])
    await admin(`UPDATE "Worker" SET "pinChangedAt" = NULL WHERE id = $1`, [badge.workerId])
    expect((await tablet.post('/floor/first-pin', { badgeCode: badge.code, newPin: PIN })).status).toBe(401)
    expect(await rowOf(owner, 'Olga Oldbadge')).toMatchObject({ needs: ['BADGE_OLD', 'SKILL'], act: 'PRINT_AGAIN' })
    await stepped(owner)
    const fresh = await ok(owner.post('/people/everybody/badges', { workerIds: [badge.workerId] }))
    expect((await tablet.post('/floor/first-pin', { badgeCode: badge.code, newPin: PIN })).status).toBe(401)
    expect((await chooseAndSignIn(fresh.badges[0].code)).status).toBe(200)
  })

  it('each person makes only what they could make before: HR the record, the supervisor the sign-in', async () => {
    const byHr = await ok(add(hr, [['Hanna', 'Halfway']]), 201)
    expect(byHr).toMatchObject({ records: true, signIns: false, badges: [] })
    expect(await rowOf(hr, 'Hanna Halfway')).toMatchObject({ state: 'NO_SIGN_IN', needs: ['SIGN_IN'], act: null, waitsFor: 'GIVE_SIGN_IN', floor: null })
    const waiting = await rowOf(supervisor, 'Hanna Halfway')
    expect(waiting).toMatchObject({ act: 'GIVE_SIGN_IN', may: { giveFloor: true, leaves: false, comeBack: false, team: false } })
    expect((await hr.post(`/people/employees/${waiting.employeeId}/floor-sign-in`, { floorRoleId: operatorRole })).status).toBe(403)
    await stepped(supervisor)
    const given = await ok(supervisor.post(`/people/employees/${waiting.employeeId}/floor-sign-in`, { floorRoleId: operatorRole }))
    expect((await chooseAndSignIn(given.badges[0].code)).status).toBe(200)
    expect((await supervisor.post(`/people/employees/${waiting.employeeId}/floor-sign-in`, { floorRoleId: operatorRole })).status).toBe(409)

    await stepped(supervisor)
    const byFloor = await ok(add(supervisor, [['Fred', 'Floor']]), 201)
    expect(byFloor).toMatchObject({ records: false, signIns: true, people: [{ employeeId: null }] })
    expect((await add(supervisor, [['Fay', 'Floor']], { teamId })).status).toBe(403)
    const sales = await signedIn('sales@example.com', 'sales')
    expect((await sales.get('/people/everybody')).status).toBe(403)
    expect((await add(sales, [['Nora', 'Nobody']])).status).toBe(403)
  })

  it('office logins and addresses only for who keeps them', async () => {
    const mine = await list(owner)
    expect(mine.people.find((row: any) => row.office?.email === 'hr@example.com')).toMatchObject({ state: 'WORKS', office: { codeApp: true, roles: ['HR'] } })
    const theirs = JSON.stringify(await list(supervisor))
    expect(theirs).not.toContain('@example.com')
    expect(mine.counts.all).toBe(mine.people.filter((row: any) => row.state !== 'LEFT' && row.state !== 'CLOSED').length)
  })
})

describe('the first PIN is the worker’s own', () => {
  const byName = (workerId: string, pin: string) => tablet.post('/floor/sign-in', { workerId, pin })
  const roleId = async (key: string) => (await admin(`SELECT id::text FROM "Role" WHERE "tenantId" = $1 AND key = $2`, [tenant.id, key]))[0]!.id as string

  it('a new badge is a new PIN and ends every sign-in: whoever took the first one is out, also by name', async () => {
    await stepped(owner)
    const made = await ok(add(owner, [['Stella', 'Stolen']]), 201)
    const { workerId } = made.people[0]
    // Somebody else had her paper in the hand first, and signs in by name from then on.
    await ok(tablet.post('/floor/first-pin', { badgeCode: made.badges[0].code, newPin: '730561' }))
    expect((await byName(workerId, '730561')).status).toBe(200)
    await stepped(owner)
    const fresh = await ok(owner.post('/people/everybody/badges', { workerIds: [workerId] }))
    expect((await tablet.get('/floor/me')).status).toBe(401)
    expect((await byName(workerId, '730561')).status).toBe(401)
    expect((await chooseAndSignIn(fresh.badges[0].code)).status).toBe(200)

    // The pad names whose PIN it is; no other badge gets a name.
    expect((await ok(tablet.post('/floor/badge-check', { badgeCode: fresh.badges[0].code }))).name).toBeNull()

    // The same from the page of one worker.
    expect((await byName(workerId, PIN)).status).toBe(200)
    await stepped(owner)
    const again = await ok(owner.post(`/auth/floor/workers/${workerId}/badges`))
    expect((await tablet.get('/floor/me')).status).toBe(401)
    expect((await byName(workerId, PIN)).status).toBe(401)
    expect((await chooseAndSignIn(again.code)).status).toBe(200)
  })

  it('"New PIN" opens the badge for one day, and never a badge nobody used in its own fourteen', async () => {
    await stepped(owner)
    const made = await ok(add(owner, [['Dora', 'Day'], ['Una', 'Unused']]), 201)
    const [dora, una] = made.badges
    await chooseAndSignIn(dora.code)
    await stepped(owner)
    await ok(owner.post(`/auth/floor/workers/${dora.workerId}/pin-choose`))
    expect(await ok(tablet.post('/floor/badge-check', { badgeCode: dora.code }))).toEqual({ choosesPin: true, name: expect.any(String) })
    await admin(`UPDATE "Badge" SET "issuedAt" = "issuedAt" - interval '3 days' WHERE "workerId" = $1`, [dora.workerId])
    await admin(`UPDATE "Worker" SET "pinChangedAt" = "pinChangedAt" - interval '26 hours' WHERE id = $1`, [dora.workerId])
    expect((await tablet.post('/floor/first-pin', { badgeCode: dora.code, newPin: PIN })).status).toBe(401)
    // It is no dead end: the office opens it for another day.
    await stepped(owner)
    await ok(owner.post(`/auth/floor/workers/${dora.workerId}/pin-choose`))
    expect((await chooseAndSignIn(dora.code)).status).toBe(200)

    // A paper found in a drawer: its own days ran out unused, so "New PIN" does not wake it. A new badge is the way.
    await admin(`UPDATE "Badge" SET "issuedAt" = "issuedAt" - interval '20 days' WHERE "workerId" = $1`, [una.workerId])
    await admin(`UPDATE "Worker" SET "pinChangedAt" = "pinChangedAt" - interval '20 days' WHERE id = $1`, [una.workerId])
    await stepped(owner)
    const refused = await owner.post(`/auth/floor/workers/${una.workerId}/pin-choose`)
    expect(refused.status, JSON.stringify(refused.body)).toBe(409)
    expect(refused.body.error.issues.map((issue: any) => issue.path)).toEqual(['refusal/BADGE_UNUSED'])
    expect((await tablet.post('/floor/first-pin', { badgeCode: una.code, newPin: PIN })).status).toBe(401)
  })

  it('who signs with the PIN never chooses it with the badge alone: the office tells one that is changed at once', async () => {
    const technician = await roleId('technician')
    await stepped(owner)
    const made = await ok(add(owner, [['Tessa', 'Technician']], { floorRoleId: technician }), 201)
    const [badge] = made.badges
    expect(await ok(tablet.post('/floor/badge-check', { badgeCode: badge.code }))).toEqual({ choosesPin: false, name: null })
    expect((await tablet.post('/floor/first-pin', { badgeCode: badge.code, newPin: PIN })).status).toBe(401)
    expect(made.pins).toEqual([{ workerId: badge.workerId, name: 'Tessa Technician', pin: expect.stringMatching(/^\d{6}$/) }])
    expect(await rowOf(owner, 'Tessa Technician')).toMatchObject({ floor: { pin: 'OFFICE', signs: true } })
    expect((await tablet.post('/floor/sign-in', { badgeCode: badge.code, pin: made.pins[0].pin })).body).toMatchObject({ status: 'signed_in', pinMustChange: true })
    await tablet.post('/floor/sign-out')
    expect((await owner.post(`/auth/floor/workers/${badge.workerId}/pin-choose`)).status).toBe(409)
    // A new badge tells a new one too, and neither PIN stands anywhere but in its answer.
    await stepped(owner)
    const fresh = await ok(owner.post('/people/everybody/badges', { workerIds: [badge.workerId] }))
    expect(fresh.pins).toHaveLength(1)
    expect((await tablet.post('/floor/sign-in', { badgeCode: fresh.badges[0].code, pin: made.pins[0].pin })).status).toBe(401)
    for (const table of ['IdempotencyReceipt', 'AuditLog', 'OutboxEvent']) {
      const [row] = await admin(`SELECT count(*)::int AS n FROM "${table}" t WHERE t::text LIKE '%"' || $1 || '"%' OR t::text LIKE '%"' || $2 || '"%'`, [made.pins[0].pin, fresh.pins[0].pin])
      expect(row!.n, table).toBe(0)
    }

    // A plain worker who gets such a role before the first PIN: from then on the badge alone is not enough either.
    await stepped(owner)
    const plain = await ok(add(owner, [['Percy', 'Promoted']]), 201)
    expect(plain.pins).toEqual([])
    await stepped(owner)
    const promoted = await ok(owner.put(`/auth/floor/workers/${plain.people[0].workerId}/roles`, { roleIds: [technician] }))
    expect(promoted).toMatchObject({ startsToSign: true, pin: expect.stringMatching(/^\d{6}$/) })
    expect(await rowOf(owner, 'Percy Promoted')).toMatchObject({ floor: { pin: 'OFFICE', signs: true } })
    expect((await tablet.post('/floor/first-pin', { badgeCode: plain.badges[0].code, newPin: PIN })).status).toBe(401)
  })

  it('who starts to sign gets a new PIN: the one chosen with the badge alone signs nothing from then on', async () => {
    const [technician, operator, leader] = [await roleId('technician'), await roleId('operator'), await roleId('team_leader')]
    await stepped(owner)
    const made = await ok(add(owner, [['Rita', 'Rises'], ['Nora', 'Nopin']]), 201)
    const [rita, nora] = made.badges
    // Whoever holds the badge chooses the PIN; it works, and stands on a tablet right now.
    for (const badge of [rita, nora]) await ok(tablet.post('/floor/first-pin', { badgeCode: badge.code, newPin: PIN }))
    expect((await tablet.post('/floor/sign-in', { badgeCode: rita.code, pin: PIN })).body).toMatchObject({ status: 'signed_in' })
    const roles = (workerId: string, roleIds: string[], who = owner) => who.put(`/auth/floor/workers/${workerId}/roles`, { roleIds })

    await stepped(owner)
    const answer = await ok(roles(rita.workerId, [operator, technician]))
    expect(answer).toMatchObject({ startsToSign: true, pin: expect.stringMatching(/^\d{6}$/), hasPin: true, pinMustChange: true })
    // The session that ran is over, the old PIN is dead, the told one works and must be changed at once.
    expect((await tablet.get('/floor/me')).status).toBe(401)
    expect((await tablet.post('/floor/sign-in', { badgeCode: rita.code, pin: PIN })).status).toBe(401)
    expect((await tablet.post('/floor/sign-in', { badgeCode: rita.code, pin: answer.pin })).body).toMatchObject({ status: 'signed_in', pinMustChange: true })
    await tablet.post('/floor/sign-out')
    const [kept] = await admin(`SELECT count(*)::int AS n FROM "AuditLog" t WHERE t::text LIKE '%"' || $1 || '"%'`, [answer.pin])
    expect(kept!.n).toBe(0)

    // Who signs already keeps the PIN: another signing role, or one role less, asks for none.
    await stepped(owner)
    expect(await ok(roles(rita.workerId, [technician, leader]))).toMatchObject({ startsToSign: false, pin: null })
    expect(await ok(roles(rita.workerId, [operator]))).toMatchObject({ startsToSign: false, pin: null })

    // Without a PIN and with a role that signs, the row says what is true: not "too old", a PIN has to be told.
    await stepped(owner)
    await ok(roles(nora.workerId, [technician]))
    await admin(`UPDATE "Worker" SET "pinHash" = NULL, "pinMustChange" = false WHERE "id" = $1`, [nora.workerId])
    expect(await rowOf(owner, 'Nora Nopin')).toMatchObject({ needs: expect.arrayContaining(['PIN']), act: 'NEW_PIN', floor: { pin: 'NONE', signs: true } })
  })

  it('a lost badge takes the PIN with it, also for a sign-in made by name', async () => {
    await stepped(owner)
    const made = await ok(add(owner, [['Lola', 'Lostbadge']]), 201)
    const [badge] = made.badges
    await ok(tablet.post('/floor/first-pin', { badgeCode: badge.code, newPin: PIN }))
    expect((await tablet.post('/floor/sign-in', { badgeCode: badge.code, pin: PIN })).body).toMatchObject({ status: 'signed_in' })
    const [row] = await admin(`SELECT "id" FROM "Badge" WHERE "workerId" = $1 AND "status" = 'ACTIVE'`, [badge.workerId])
    await stepped(owner)
    await ok(owner.post(`/auth/floor/badges/${row!.id}/revoke`, { status: 'LOST' }))
    expect((await tablet.get('/floor/me')).status).toBe(401)
    expect(await rowOf(owner, 'Lola Lostbadge')).toMatchObject({ needs: expect.arrayContaining(['BADGE']), floor: { badge: null, pin: 'NONE' } })
  })

  it('"they lost the badge too" stops the badge with the PIN: it opens nothing and clocks nobody in', async () => {
    await stepped(owner)
    const made = await ok(add(owner, [['Lola', 'Lost']]), 201)
    const { workerId } = made.people[0]
    await chooseAndSignIn(made.badges[0].code)
    await stepped(owner)
    const told = await ok(owner.post(`/auth/floor/workers/${workerId}/pin-reset`, { stopBadge: true }))
    expect((await admin(`SELECT status::text FROM "Badge" WHERE "workerId" = $1`, [workerId])).map((row) => row.status)).toEqual(['LOST'])
    expect((await tablet.post('/floor/sign-in', { badgeCode: made.badges[0].code, pin: told.pin })).status).toBe(401)
    expect((await byName(workerId, told.pin)).body).toMatchObject({ status: 'signed_in', pinMustChange: true })
    await tablet.post('/floor/sign-out')
  })

  it('the office sees when and at which tablet it was chosen', async () => {
    await stepped(owner)
    const made = await ok(add(owner, [['Wanda', 'When']]), 201)
    expect((await rowOf(owner, 'Wanda When')).floor.pinChosen).toBeNull()
    await chooseAndSignIn(made.badges[0].code)
    expect((await rowOf(owner, 'Wanda When')).floor).toMatchObject({ pin: 'CHOSEN', signs: false, pinChosen: { at: expect.any(String), tablet: 'Tablet one' } })
  })
})

describe('Undo of adding', () => {
  it('takes back people who never signed in; refused by name for one who did', async () => {
    await stepped(owner)
    const made = await ok(add(owner, [['Mia', 'Mistake'], ['Max', 'Mistake']], { teamId }), 201)
    const body = { employeeIds: made.people.map((person: any) => person.employeeId), workerIds: made.people.map((person: any) => person.workerId) }
    expect((await hr.post('/people/everybody/add/take-back', body)).status).toBe(403)
    await stepped(owner)
    // The way back stands on the rows for a day, the same moment for the people of one press.
    const moments = [(await rowOf(owner, 'Mia Mistake')).addedAt, (await rowOf(owner, 'Max Mistake')).addedAt]
    expect(moments).toEqual([expect.any(String), moments[0]])
    expect((await rowOf(hr, 'Mia Mistake')).addedAt).toBeNull()
    expect(await ok(owner.post('/people/everybody/add/take-back', body))).toEqual({ takenBack: 2, stayed: [] })
    // On no list any more, also not among those who left.
    expect(JSON.stringify(await ok(owner.get('/people/employees?limit=100')))).not.toContain('Mistake')
    expect(await rowOf(owner, 'Mia Mistake')).toBeUndefined()
    expect((await tablet.post('/floor/first-pin', { badgeCode: made.badges[0].code, newPin: PIN })).status).toBe(401)
    // Nothing is deleted, and a mistake never works again.
    const [row] = await admin('SELECT status::text, "addedByMistakeAt" IS NOT NULL AS mistake FROM "Employee" WHERE id = $1', [body.employeeIds[0]])
    expect(row).toEqual({ status: 'LEFT', mistake: true })
    await expect(admin(`UPDATE "Employee" SET status = 'ACTIVE' WHERE id = $1`, [body.employeeIds[0]])).rejects.toThrow(/added by mistake/)

    await stepped(owner)
    const next = await ok(add(owner, [['Ida', 'Inside'], ['Otto', 'Other']]), 201)
    await chooseAndSignIn(next.badges[0].code)
    const both = { employeeIds: next.people.map((person: any) => person.employeeId), workerIds: next.people.map((person: any) => person.workerId) }
    const refused = await owner.post('/people/everybody/add/take-back', both)
    expect(refused.status).toBe(409)
    expect(refused.body.error.issues.map((issue: any) => issue.path)).toEqual(['refusal/SIGNED_IN', 'stays/SIGNED_IN'])
    expect(refused.body.error.issues[1].message).toBe('Ida Inside')
    expect(await rowOf(owner, 'Otto Other')).toBeDefined()
    // "The others": she stays with her sign-in, he goes.
    expect(await ok(owner.post('/people/everybody/add/take-back', { ...both, theOthers: true }))).toEqual({ takenBack: 1, stayed: [{ name: 'Ida Inside', why: 'SIGNED_IN' }] })
    expect(await rowOf(owner, 'Otto Other')).toBeUndefined()
    expect(await rowOf(owner, 'Ida Inside')).toMatchObject({ state: 'WORKS', floor: { active: true, pin: 'CHOSEN' } })
  })
})

describe('leaving and coming back', () => {
  it('"Leaves…" asks the last day; the leaving closes by itself, the record comes back with its roles, and that has an Undo', async () => {
    await stepped(owner)
    const made = await ok(add(owner, [['Rita', 'Return']], { departmentId }), 201)
    const { employeeId, workerId } = made.people[0]
    await chooseAndSignIn(made.badges[0].code)
    await admin(`UPDATE "Employee" SET "startDate" = $2 WHERE id = $1`, [employeeId, addDays(today, -400)])

    const preview = await ok(hr.get(`/people/employees/${employeeId}/leaving/preview?lastWorkingDay=${today}&onlyNeeded=true`))
    expect(preview.steps.map((step: any) => step.kind)).toEqual(['BADGE_OFF', 'SESSIONS_ENDED', 'SHIFTS_CLEARED'])
    // Who works on what stays with the site while its switch for names is off.
    expect(preview.consequences.openBaskets).toBeNull()

    // Until the last day "Stays" takes it back.
    await ok(hr.post(`/people/employees/${employeeId}/leaving`, { lastWorkingDay: today, onlyNeeded: true }), 201)
    const leaving = await rowOf(hr, 'Rita Return')
    expect(leaving).toMatchObject({ state: 'LEAVES', act: 'STAYS', leaving: { lastWorkingDay: today } })
    await ok(hr.post(`/people/leavers/${leaving.leaving.caseId}/cancel`, { version: leaving.leaving.version, reason: 'Stays' }))
    expect(await rowOf(hr, 'Rita Return')).toMatchObject({ state: 'WORKS', leaving: null })

    // A last day that has passed: the badge stops, the person leaves, nothing waits for anybody.
    const lastDay = addDays(today, -3)
    await admin(`INSERT INTO "TeamMember" (id, "tenantId", "siteId", "teamId", "employeeId", since) VALUES ($1, $2, $3, $4, $5, $6)`, [newId(), tenant.id, site.id, teamId, employeeId, addDays(today, -100)])
    await ok(hr.post(`/people/employees/${employeeId}/leaving`, { lastWorkingDay: lastDay, onlyNeeded: true }), 201)
    const left = await rowOf(owner, 'Rita Return')
    expect(left).toMatchObject({ state: 'LEFT', leftOn: lastDay, needs: [], act: 'CAME_BACK', floor: { active: false, badge: null } })
    expect((await tablet.post('/floor/sign-in', { badgeCode: made.badges[0].code, pin: PIN })).status).toBe(401)
    expect(left.team).toBeNull()

    // The tablet's clock of this test runs some minutes ahead of the server's (every code moves it on): the old sign-ins were yesterday.
    await admin(`UPDATE "FloorSession" SET "startedAt" = "startedAt" - interval '1 day' WHERE "workerId" = $1`, [workerId])
    const back = { version: left.employeeVersion, firstDay: today, teamId }
    expect((await supervisor.post(`/people/employees/${employeeId}/came-back`, back)).status).toBe(403)
    expect((await owner.post(`/people/employees/${employeeId}/came-back`, { ...back, firstDay: lastDay })).status).toBe(409)
    await stepped(owner)
    const came = await ok(owner.post(`/people/employees/${employeeId}/came-back`, back))
    expect(came).toMatchObject({ floor: 'OPENED', officeClosed: false })
    const here = await rowOf(owner, 'Rita Return')
    expect(here).toMatchObject({ employeeId, since: today, team: { name: 'Cutting team' }, floor: { workerId, active: true, pin: 'TO_CHOOSE', roles: [{ key: 'operator' }] }, cameBack: { stayId: came.stayId } })

    // The mistake: everything stands as before, the badge of the press is dead; so is a PIN they chose in those minutes, before any sign-in.
    await ok(tablet.post('/floor/first-pin', { badgeCode: came.badges[0].code, newPin: '905173' }))
    await ok(owner.post(`/people/employees/${employeeId}/came-back/take-back`, { stayId: came.stayId }))
    expect(await rowOf(owner, 'Rita Return')).toMatchObject({ state: 'LEFT', leftOn: lastDay, team: null, floor: { active: false } })
    expect(await admin(`SELECT "pinHash" FROM "Worker" WHERE id = $1`, [workerId])).toEqual([{ pinHash: null }])
    expect((await tablet.post('/floor/first-pin', { badgeCode: came.badges[0].code, newPin: PIN })).status).toBe(401)
    expect((await owner.post(`/people/employees/${employeeId}/came-back/take-back`, { stayId: came.stayId })).status).toBe(409)

    // And forward again: a new badge, a new PIN; after a sign-in there is no Undo.
    await stepped(owner)
    const again = await ok(owner.post(`/people/employees/${employeeId}/came-back`, { ...back, version: (await rowOf(owner, 'Rita Return')).employeeVersion }))
    expect((await chooseAndSignIn(again.badges[0].code, '730561')).status).toBe(200)
    expect((await owner.post(`/people/employees/${employeeId}/came-back/take-back`, { stayId: again.stayId })).status).toBe(409)
    const stays = await admin(`SELECT "startDate"::text AS "from", "endDate"::text AS "to", "takenBackAt" IS NOT NULL AS back FROM "EmployeePastStay" WHERE "employeeId" = $1 ORDER BY "createdAt"`, [employeeId])
    expect(stays).toEqual([
      { from: addDays(today, -400), to: lastDay, back: true },
      { from: addDays(today, -400), to: lastDay, back: false },
    ])
    await expect(admin('DELETE FROM "EmployeePastStay" WHERE "employeeId" = $1', [employeeId])).rejects.toThrow(/never deleted/)
    await expect(admin(`UPDATE "EmployeePastStay" SET "endDate" = $2 WHERE "employeeId" = $1 AND "takenBackAt" IS NULL`, [employeeId, today])).rejects.toThrow(/keeps its person and its days/)
  })

  it('who comes back later gets the sign-in and the badge on the day, not a paper that lies about until then', async () => {
    await stepped(owner)
    const made = await ok(add(owner, [['Lena', 'Later']]), 201)
    const { employeeId } = made.people[0]
    await admin(`UPDATE "Employee" SET "startDate" = $2 WHERE id = $1`, [employeeId, addDays(today, -50)])
    await ok(hr.post(`/people/employees/${employeeId}/leaving`, { lastWorkingDay: addDays(today, -1), onlyNeeded: true }), 201)
    const left = await rowOf(owner, 'Lena Later')
    await stepped(owner)
    expect(await ok(owner.post(`/people/employees/${employeeId}/came-back`, { version: left.employeeVersion, firstDay: addDays(today, 30) }))).toMatchObject({ floor: 'NEEDED', badges: [], pins: [] })
    expect(await rowOf(owner, 'Lena Later')).toMatchObject({ state: 'STARTS', floor: { active: false, badge: null } })
  })

  it('after the last day an open step is no button for nobody: the row does not say that HR does it', async () => {
    const ola = await addUser(h, tenant, { email: 'ola@example.com', role: 'sales' })
    const made = await ok(hr.post('/people/employees/from-user', { siteId: site.id, userId: ola.id, firstName: 'Ola', lastName: 'Officeleaver', startDate: '2026-01-05' }), 201)
    await ok(hr.post(`/people/employees/${made.employee.id}/leaving`, { lastWorkingDay: addDays(today, -1), onlyNeeded: true }), 201)
    // The office login is still open: whoever may close it has the button, the others read who does; nobody can say "Stays" any more.
    for (const reader of [hr, supervisor]) {
      const row = (await ok(reader.get('/people/everybody'))).people.find((one: any) => one.name === 'Ola Officeleaver')
      if (row) expect(row).toMatchObject({ state: 'LEAVES', needs: ['OFFICE_OPEN'], act: null, waitsFor: 'CLOSE_OFFICE', leaving: { openSteps: 1 } })
    }
    expect(await rowOf(owner, 'Ola Officeleaver')).toMatchObject({ act: 'CLOSE_OFFICE', office: { status: 'ACTIVE' } })
  })

  it('who left and can still sign in to the office stands on Today and in the list until somebody closes it, also when that step was skipped', async () => {
    const olga = await addUser(h, tenant, { email: 'olga@example.com', role: 'sales' })
    const made = await ok(hr.post('/people/employees/from-user', { siteId: site.id, userId: olga.id, firstName: 'Olga', lastName: 'Stillopen', startDate: '2026-01-05' }), 201)
    const { leaver } = await ok(hr.post(`/people/employees/${made.employee.id}/leaving`, { lastWorkingDay: addDays(today, -1), onlyNeeded: true }), 201)
    const step = leaver.steps.find((one: any) => one.kind === 'ACCESS_ENDED')
    await ok(hr.post(`/people/leavers/${leaver.id}/steps/${step.id}/skip`, { version: leaver.version, reason: 'Made-up: later' }))
    const todayOf = async (reader: Browser) => ((await ok(reader.get('/home/today?limit=200&kind=LEFT_SIGN_IN_OPEN'))).items as any[]).map((item) => item.record.label)
    const row = await rowOf(owner, 'Olga Stillopen')
    expect(row).toMatchObject({ state: 'LEFT', needs: ['OFFICE_OPEN'], act: 'CLOSE_OFFICE', office: { status: 'ACTIVE' }, may: { comeBack: true } })
    expect(await todayOf(owner)).toEqual(expect.arrayContaining(['Olga Stillopen', 'Ola Officeleaver']))
    // Whoever cannot close it is not asked.
    expect(await todayOf(hr)).toEqual([])
    // One press: nobody signs in any more, the row is as every old name, and Today is empty of them.
    await stepped(owner)
    await ok(owner.post(`/auth/users/${olga.id}/deactivate`, { version: row.office.version, reason: 'They left.' }))
    expect(await rowOf(owner, 'Olga Stillopen')).toMatchObject({ state: 'LEFT', needs: [], act: 'CAME_BACK', office: { status: 'DEACTIVATED' } })
    expect(await todayOf(owner)).not.toContain('Olga Stillopen')
  })

  it('a release that lets a ready-made role sign stops the PIN of who holds it; who signed before keeps theirs', async () => {
    await stepped(owner)
    const made = await ok(add(owner, [['Nina', 'Newsigner'], ['Olaf', 'Oldsigner']], { departmentId }), 201)
    for (const [index, pin] of ['730562', '905174'].entries()) expect((await chooseAndSignIn(made.badges[index].code, pin)).status).toBe(200)
    const [nina, olaf] = made.people as { workerId: string }[]
    // Before the release: the leader's role signs nothing. Nina holds it, and so does Olaf beside the inspector's.
    const roleId = async (key: string) => (await admin(`SELECT id FROM "Role" WHERE "tenantId" = $1 AND key = $2`, [tenant.id, key]))[0]!.id
    const before = await admin(`SELECT permissions FROM "Role" WHERE id = $1`, [await roleId('team_leader')])
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "Role" SET permissions = '{floor.work}' WHERE id = '${await roleId('team_leader')}'; END $$`)
    for (const [workerId, keys] of [[nina!.workerId, ['team_leader']], [olaf!.workerId, ['team_leader', 'floor_inspector']]] as const)
      for (const key of keys) await admin(`INSERT INTO "WorkerRole" (id, "tenantId", "siteId", "workerId", "roleId", "grantedById", "createdAt") VALUES ($1, $2, $3, $4, $5, $6, now())`, [newId(), tenant.id, site.id, workerId, await roleId(key), newId()])
    const synced = await syncAllTenants({ database: h.database, log: { info: () => undefined, warn: () => undefined, error: () => undefined } as never, clock: h.clock })
    expect(synced).toMatchObject({ failed: 0, changed: 1 })
    expect((await admin(`SELECT permissions FROM "Role" WHERE id = $1`, [await roleId('team_leader')]))[0]!.permissions.sort()).toEqual([...before[0]!.permissions].sort())
    const pins = await admin(`SELECT id, "pinHash" IS NOT NULL AS has FROM "Worker" WHERE id = ANY($1::uuid[])`, [[nina!.workerId, olaf!.workerId]])
    expect(Object.fromEntries(pins.map((row) => [row.id, row.has]))).toEqual({ [nina!.workerId]: false, [olaf!.workerId]: true })
    expect((await tablet.post('/floor/sign-in', { badgeCode: made.badges[0].code, pin: '730562' })).status).toBe(401)
    // And the badge alone does not choose a new one: the office tells it.
    expect((await ok(tablet.post('/floor/badge-check', { badgeCode: made.badges[0].code }))).choosesPin).toBe(false)
    // Another run finds nothing to change and stops nothing.
    expect(await syncAllTenants({ database: h.database, log: { info: () => undefined, warn: () => undefined, error: () => undefined } as never, clock: h.clock })).toMatchObject({ changed: 0 })
  })

  it('HR opens the record; the sign-in waits for who keeps the badges', async () => {
    await stepped(owner)
    const made = await ok(add(owner, [['Hugo', 'Home']]), 201)
    const { employeeId, workerId } = made.people[0]
    await chooseAndSignIn(made.badges[0].code)
    // His own phone opens the floor for him, also at home.
    const own = await ok(supervisor.post('/auth/floor/devices', { siteId: site.id, name: 'Phone of Hugo', mode: 'PHONE', personalWorkerId: workerId }))
    const phone = new Browser(h.app)
    await phone.get('/auth/csrf')
    await ok(phone.post('/floor/device/enrol', { code: own.enrolment.code, appVersion: '1.0.0' }))
    expect((await phone.get('/floor/device')).status).toBe(200)
    await admin(`UPDATE "Employee" SET "startDate" = $2 WHERE id = $1`, [employeeId, addDays(today, -50)])
    await ok(hr.post(`/people/employees/${employeeId}/leaving`, { lastWorkingDay: addDays(today, -1), onlyNeeded: true }), 201)
    const left = await rowOf(hr, 'Hugo Home')
    expect(await ok(hr.post(`/people/employees/${employeeId}/came-back`, { version: left.employeeVersion, firstDay: today }))).toMatchObject({ floor: 'NEEDED', badges: [] })
    expect(await rowOf(hr, 'Hugo Home')).toMatchObject({ act: null, waitsFor: 'OPEN_AGAIN' })
    // The phone stopped with him; the tablet of the hall belongs to nobody and stays.
    expect((await phone.get('/floor/device')).status).toBe(401)
    expect((await tablet.get('/floor/device')).status).toBe(200)
    const waits = await rowOf(supervisor, 'Hugo Home')
    expect(waits).toMatchObject({ act: 'OPEN_AGAIN' })
    // "Open again" opens the sign-in, never the PIN of the time before: a new badge is the way in.
    await ok(supervisor.post(`/auth/floor/workers/${workerId}/reactivate`, { version: waits.floor.version }))
    expect((await tablet.post('/floor/sign-in', { workerId, pin: PIN })).status).toBe(401)
    expect(await rowOf(supervisor, 'Hugo Home')).toMatchObject({ floor: { active: true, pin: 'NONE', badge: null }, act: 'NEW_BADGE' })
  })
})

describe('the times of a worker', () => {
  it('are said only where the site may show the names of its workers', async () => {
    const row = await rowOf(owner, 'Wes Worker')
    expect(row.lastIn).toEqual({ shown: false, now: false, at: null })
    const off = await switchOnPerformance(admin, { tenantId: tenant.id, companyId: site.companyId, siteId: site.id, byId: newId() })
    expect((await rowOf(owner, 'Wes Worker')).lastIn).toMatchObject({ shown: true, now: false, at: expect.any(String) })
    await off()
    expect((await rowOf(owner, 'Wes Worker')).lastIn.shown).toBe(false)
  })
})

describe('the office login', () => {
  it('a new phone: the old one and the password stop, the roles stay, one link opens it again', async () => {
    const sam = await signedIn('sam@example.com', 'sales')
    const id = ids.get('sam@example.com')!
    expect((await hr.post(`/auth/users/${id}/new-phone`)).status).toBe(403)
    h.clock.advance(6 * 60_000)
    expect((await owner.post(`/auth/users/${id}/new-phone`)).status).toBe(403)
    await stepped(owner)
    expect((await owner.post(`/auth/users/${ids.get('owner@example.com')}/new-phone`)).status).toBe(403)
    const given = await ok(owner.post(`/auth/users/${id}/new-phone`))
    expect(given).toMatchObject({ userId: id, delivery: 'sent', code: expect.stringMatching(/^\d{6}$/) })
    expect((await sam.get('/auth/office/me')).status).toBe(401)
    const guest = new Browser(h.app)
    expect((await guest.signIn(tenant.slug, 'sam@example.com', 'quiet-harbour-lantern-58')).status).toBe(401)
    const link = h.mailer.last('password_reset', 'sam@example.com')!.link
    // The mail alone opens nothing: the code comes from the office, by voice.
    const token = decodeURIComponent(link.split('#token=')[1]!.split('&')[0]!)
    expect((await guest.post('/auth/office/password/reset', { token, password: 'bright-harbour-maple-61' })).status).toBe(400)
    await ok(guest.post('/auth/office/password/reset', { token, password: 'bright-harbour-maple-61', code: given.code }))
    const back = await guest.signIn(tenant.slug, 'sam@example.com', 'bright-harbour-maple-61')
    expect(back.body.status).toBe('signed_in')
    await enrolTotp(h, guest)
    expect(await rowOf(owner, 'sam@example.com').then((row) => row ?? list(owner).then((all) => all.people.find((entry: any) => entry.office?.userId === id)))).toMatchObject({ office: { roles: ['Sales'], codeApp: true } })
  })

  it('a closed login opens again with the roles of its last day, not with one taken away before', async () => {
    await signedIn('eva@example.com', 'sales')
    const id = ids.get('eva@example.com')!
    const buyer = (await admin(`SELECT id::text FROM "Role" WHERE "tenantId" = $1 AND key = 'buyer'`, [tenant.id]))[0]!.id
    const removed = newId()
    await admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "companyIds", "siteIds", "validFrom", "endedAt") VALUES ($1, $2, $3, $4, true, '{}', '{}', now() - interval '9 days', now() - interval '5 days')`, [removed, tenant.id, id, buyer])
    const version = async () => (await admin('SELECT version FROM "User" WHERE id = $1', [id]))[0]!.version
    await stepped(owner)
    expect((await owner.post(`/auth/users/${id}/open-again`)).status).toBe(409)
    await ok(owner.post(`/auth/users/${id}/deactivate`, { version: await version() }))
    const closed = (await list(owner)).people.find((row: any) => row.office?.userId === id)
    expect(closed).toMatchObject({ state: 'CLOSED', act: 'OPEN_AGAIN', office: { roles: [] } })
    expect((await hr.post(`/auth/users/${id}/open-again`)).status).toBe(403)
    expect(await ok(owner.post(`/auth/users/${id}/open-again`))).toMatchObject({ delivery: 'sent', rolesBack: 1, rolesLeft: [] })
    const invited = (await list(owner)).people.find((row: any) => row.office?.userId === id)
    expect(invited).toMatchObject({ state: 'INVITED', act: 'SEND_AGAIN', office: { roles: ['Sales'] } })
  })
})

describe('a team of the people who exist', () => {
  const worker = async (who: Browser, displayName: string) => {
    await stepped(who)
    return (await ok(who.post('/auth/floor/workers', { siteId: site.id, displayName, roleIds: [operatorRole] }))).id as string
  }
  const added = async (who: Browser, displayName: string) => {
    await stepped(who)
    return ok(who.post('/auth/floor/workers', { siteId: site.id, displayName, roleIds: [operatorRole] }))
  }
  const recordOf = async (workerId: string) => (await admin(`SELECT "employeeId"::text AS id FROM "Worker" WHERE id = $1`, [workerId]))[0]!.id as string | null

  it('a floor worker who is added gets the staff record in the same act, where the one who adds keeps records; never a second one', async () => {
    const tariq = await worker(owner, 'Tariq Leader')
    expect(await recordOf(tariq)).not.toBeNull()
    expect(await rowOf(owner, 'Tariq Leader')).toMatchObject({ needs: expect.not.arrayContaining(['RECORD']) })
    // The floor supervisor keeps no records: as before, the row says that the record is missing.
    expect(await recordOf(await worker(supervisor, 'Sana Stitcher'))).toBeNull()
    // One word is no name of a record; and somebody of this name in the register is most likely the same person.
    expect(await recordOf(await worker(owner, 'Mononym'))).toBeNull()
    await ok(hr.post('/people/employees', { siteId: site.id, firstName: 'Nadia', lastName: 'Known', locale: 'en', startDate: '2026-01-05' }), 201)
    const nadia = await added(owner, 'nadia known')
    expect(await recordOf(nadia.id)).toBeNull()
    // Said in the answer: until somebody joins the two, "Leaves…" on the record does not stop this badge.
    expect(nadia.sameName).toEqual({ employeeId: expect.any(String), name: 'Nadia Known' })
    expect((await added(owner, 'Nobody Alike')).sameName).toBeNull()
  })

  it('is made in one press with its people and its leader, by the role that keeps teams; nobody gets a new right', async () => {
    const manager = await signedIn('manager@example.com', 'production_manager')
    const [amir, bilal, ceri] = [await worker(owner, 'Amir Alpha'), await worker(owner, 'Bilal Beta'), await worker(supervisor, 'Ceri Gamma')]
    const people = [{ employeeId: (await recordOf(amir))!, leads: true }, { workerId: bilal }]
    // A worker without a record: the production manager may not make one, and nothing of the press stays.
    const refused = await manager.post('/people/teams/with-people', { siteId: site.id, name: 'Red team', people: [...people, { workerId: ceri }] })
    expect(refused.status).toBe(409)
    expect(refused.body.error.message).toContain('Ceri Gamma has no staff record yet')
    expect(await admin(`SELECT 1 FROM "Team" WHERE name = 'Red team'`)).toEqual([])

    const made = await ok(manager.post('/people/teams/with-people', { siteId: site.id, name: 'Red team', people }), 201)
    expect(made).toMatchObject({ came: ['Amir Alpha', 'Bilal Beta'], recordsMade: 0, team: { name: 'Red team', code: 'RED-TEAM', lead: { name: 'Amir Alpha' }, members: expect.arrayContaining([expect.objectContaining({ name: 'Bilal Beta' })]) } })
    // It takes orders like every team: that is what it was made for.
    expect(await admin(`SELECT "takesOrders" AS takes FROM "Team" WHERE id = $1`, [made.team.id])).toEqual([{ takes: true }])
    expect((await manager.post('/people/teams/with-people', { siteId: site.id, name: 'red team', people: [] })).body.error.issues[0].path).toBe('refusal/NAME_TAKEN')

    // Who may keep records brings the worker without one in the same press; the leader changes with it, one leader only.
    const more = await ok(owner.post(`/people/teams/${made.team.id}/people`, { people: [{ workerId: ceri, leads: true }] }))
    expect(more).toMatchObject({ came: ['Ceri Gamma'], recordsMade: 1, team: { lead: { name: 'Ceri Gamma' } } })
    expect(more.team.members).toHaveLength(3)
    expect((await manager.post(`/people/teams/${made.team.id}/people`, { people: [{ workerId: bilal, leads: true }, { workerId: amir, leads: true }] })).status).toBe(400)
    // Sales keeps no teams.
    expect((await (await signedIn('sal@example.com', 'sales')).post('/people/teams/with-people', { siteId: site.id, name: 'Blue team', people: [] })).status).toBe(403)
  })
})

it('the wall between two factories holds', async () => {
  const user = await addUser(h, other, { email: 'owner@beta.example.com', role: 'owner' })
  const stranger = new Browser(h.app)
  await stranger.signIn(other.slug, user.email, user.password)
  totp.set(stranger, await enrolTotp(h, stranger))
  const names = (await list(stranger)).people.map((row: any) => row.name)
  expect(names).toHaveLength(1)
  await stepped(stranger)
  const [worker] = await admin(`SELECT id::text FROM "Worker" WHERE "tenantId" = $1 AND status = 'ACTIVE' LIMIT 1`, [tenant.id])
  expect((await stranger.post('/people/everybody/badges', { workerIds: [worker!.id] })).status).toBe(404)
  expect((await stranger.post(`/auth/users/${ids.get('sam@example.com')}/new-phone`)).status).toBe(404)
})
