import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { unsubscribeToken } from '@nexus/factory-domain/portal/notifications/mail'
import { callerFor } from '../../../core/command'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { fanOut } from '../../notifications/fan-out'
import { systemContext } from '../../outbox/system'
import { unsubscribeKeyOf } from '../../portal/notifications/mail'
import { addTenant, addUser, Browser, enrolTotp, startHarness, stepUp, type Harness, type TestTenant } from '../sessions/testing/harness'
import { PORTAL_COOKIE } from './cookies'
import { WRONG_PASSWORD } from './password'
import { usePortalOptions } from './service'
import { addPartner, askCode, freshGuard, inWorld, mailedCode, PORTAL_PASSWORD, portalBrowser, portalWorld, startByLink, type PortalWorld } from './testing/portal'

/**
 * A customer's own password and "keep me signed in" on the local stack: chosen on the first visit; one answer for every way it can be
 * wrong; the lock of the Office for strangers, never for the person's own browser; "I forgot my password" with a code by e-mail, and with a link by hand while no mail can go; "Confirm it's
 * you" by password; a kept session of 30 days that every switch of the office still ends; brand B's password never opens brand A; the
 * Office never takes it; no other partner ever has one; the password stands in no table.
 */

let h: Harness
let tenant: TestTenant
let alpha: PortalWorld
let beta: PortalWorld
let owner: Browser
let ownerSecret: string
const SLUG = 'password-a'
const OTHER = 'seven silver bridges'
const DAY = 24 * 60 * 60_000
const admin = async (text: string, values: unknown[] = []) => (await h.db.admin.query(text, values)).rows as Record<string, any>[]
const tokenOf = (link: string) => decodeURIComponent(link.split('#token=')[1]!)
/** The tenant's rules for portal sessions, as they stand now (30 minutes and 12 hours when nobody set them): changed, never deleted. */
const portalRules = (idleMinutes = 30, longestHours = 12) =>
  admin(
    `INSERT INTO "SecuritySettings" (id, "tenantId", "portalIdleMinutes", "portalLongestHours", "updatedAt") VALUES ($1, $1, $2, $3, now())
     ON CONFLICT (id) DO UPDATE SET "portalIdleMinutes" = $2, "portalLongestHours" = $3, version = "SecuritySettings".version + 1, "updatedAt" = now()`,
    [tenant.id, idleMinutes, longestHours],
  )
const mail = (on: boolean) => admin(`UPDATE "EmailIdentity" SET "verificationStatus" = $2 WHERE "tenantId" = $1`, [tenant.id, on ? 'SUCCESS' : 'PENDING'])

async function officeAgain(): Promise<void> {
  const account = await addUser(h, tenant, { email: `owner-${newId().slice(-6)}@password-a.example.com`, role: 'owner' })
  owner = new Browser(h.app)
  await owner.signIn(SLUG, account.email, account.password)
  ownerSecret = await enrolTotp(h, owner)
}

beforeAll(async () => {
  h = await startHarness('portal_password')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  tenant = await addTenant(h, SLUG)
  alpha = await portalWorld(h, tenant)
  beta = await portalWorld(h, tenant)
  await officeAgain()
}, 120_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

/** A person of a world who came in by their link and chose PORTAL_PASSWORD. */
async function person(world: PortalWorld, name: string, extra: Record<string, unknown> = {}): Promise<{ id: string; email: string; browser: Browser }> {
  const email = `${name}@${world === alpha ? 'alpha' : 'beta'}.example.com`
  await stepUp(h, owner, ownerSecret)
  const invited = await owner.post(`/partners/${world.partyId}/people`, { email, displayName: `${name} Esempio`, roleKey: 'customer-admin' })
  expect(invited.status, JSON.stringify(invited.body)).toBe(200)
  const browser = await portalBrowser(h)
  const started = await startByLink(browser, tokenOf(invited.body.link), extra)
  expect(started.status, JSON.stringify(started.body)).toBe(200)
  return { id: invited.body.invitation.userId, email, browser }
}
const signIn = async (email: string, password: string, extra: Record<string, unknown> = {}) => {
  const browser = await portalBrowser(h)
  return { browser, answer: await browser.post('/portal/signin/password', { tenant: SLUG, email, password, ...extra }) }
}

describe('the own password', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('is chosen on the first visit (a weak one uses nothing of the link) and signs in the next day, without mail and without the office', async () => {
    await stepUp(h, owner, ownerSecret)
    const invited = await owner.post(`/partners/${alpha.partyId}/people`, { email: 'nadia@alpha.example.com', displayName: 'Nadia Esempio', roleKey: 'customer-admin' })
    const token = tokenOf(invited.body.link)
    const browser = await portalBrowser(h)
    expect((await browser.post('/portal/invitation/preview', { token })).body).toMatchObject({ password: true, mayKeep: true })
    for (const [password, fault] of [[undefined, 'missing'], ['too short', 'short'], ['password1234', 'common'], ['nadia likes tea', 'name']] as const) {
      const weak = await startByLink(browser, token, { password })
      expect(weak.status).toBe(400)
      expect(weak.body.error.issues[0].path).toBe(`body/password/${fault}`)
    }
    const started = await startByLink(browser, token)
    expect(started.body).toMatchObject({ status: 'signed_in', passwordSet: true })
    expect((await browser.get('/portal/me')).body).toMatchObject({ user: { hasPassword: true }, session: { kept: false } })
    h.clock.advance(DAY)
    await officeAgain()
    expect((await browser.get('/portal/me')).status).toBe(401)
    const next = await signIn(' Nadia@Alpha.example.com ', PORTAL_PASSWORD)
    expect(next.answer.status, JSON.stringify(next.answer.body)).toBe(200)
    expect(next.answer.body).toMatchObject({ party: { id: alpha.partyId }, termsDue: false, passwordSet: false })
    expect((await next.browser.get('/portal/sessions')).body.password).toMatchObject({ helped: null })
  })

  it('one answer for an unknown address, no password, a wrong one, an office person, and while locked — even for the right one', async () => {
    const paolo = await person(alpha, 'paolo')
    await addPartner(h, alpha, 'codes-only@alpha.example.com')
    const colleague = await addUser(h, tenant, { email: 'office-person@password-a.example.com', role: 'sales' })
    const answers = [
      await signIn('nobody@alpha.example.com', PORTAL_PASSWORD),
      await signIn('codes-only@alpha.example.com', PORTAL_PASSWORD),
      await signIn(colleague.email, colleague.password),
      await signIn(paolo.email, 'not the right words'),
    ]
    for (const { answer, browser } of answers) {
      expect(answer.status).toBe(401)
      expect(answer.body.error).toMatchObject({ code: 'unauthenticated', message: WRONG_PASSWORD, issues: [{ path: 'password', message: WRONG_PASSWORD }] })
      expect(browser.cookies.has(PORTAL_COOKIE)).toBe(false)
    }
    // Four more wrong ones lock the person for a minute; the right password then says the same words. (A fresh guard: six wrong answers
    // of one network would ask it for a proof of work first.)
    freshGuard(h)
    for (let n = 0; n < 4; n++) expect((await signIn(paolo.email, 'not the right words')).answer.status).toBe(401)
    freshGuard(h)
    expect((await signIn(paolo.email, PORTAL_PASSWORD)).answer.body.error.message).toBe(WRONG_PASSWORD)
    await h.auth.settled()
    const events = await admin(`SELECT kind::text AS kind, details->>'reason' AS reason, details->>'what' AS what FROM "SecurityEvent" WHERE "tenantId" = $1 AND "actorId" = $2 AND surface = 'PORTAL' ORDER BY at`, [tenant.id, paolo.id])
    expect(events.filter((event) => event.kind === 'SIGN_IN_FAILED').map((event) => event.reason)).toEqual([...Array<string>(5).fill('WRONG_PASSWORD'), 'LOCKED'])
    expect(events).toContainEqual({ kind: 'LOCKOUT', reason: null, what: 'ACCOUNT' })
    h.clock.advance(61_000)
    expect((await signIn(paolo.email, PORTAL_PASSWORD)).answer.status).toBe(200)
    expect((await admin(`SELECT "failedAttempts" AS n, "lockedUntil" AS until FROM "User" WHERE id = $1`, [paolo.id]))[0]).toEqual({ n: 0, until: null })
  })

  it('never opens the Office, nor another brand; brand B with brand A\'s address gets the one answer', async () => {
    const anna = await person(alpha, 'anna')
    const bianca = await person(beta, 'bianca')
    const office = new Browser(h.app)
    await office.get('/auth/csrf')
    const refused = await office.post('/auth/office/sign-in', { tenant: SLUG, email: anna.email, password: PORTAL_PASSWORD })
    expect(refused.status).toBe(401)
    const nobody = await office.post('/auth/office/sign-in', { tenant: SLUG, email: 'nobody@alpha.example.com', password: PORTAL_PASSWORD })
    expect(refused.body.error.message).toBe(nobody.body.error.message)
    // The same password in two brands: each address opens its own brand and nothing of the other.
    const b = await signIn(bianca.email, PORTAL_PASSWORD)
    expect(b.answer.body.party.id).toBe(beta.partyId)
    expect((await b.browser.get('/portal/me')).body.party.id).toBe(beta.partyId)
    expect(JSON.stringify((await b.browser.get('/portal/colleagues')).body)).not.toContain('anna@alpha')
    const cookie = b.browser.cookies.get(PORTAL_COOKIE)!
    b.browser.cookies.set(PORTAL_COOKIE, cookie.replace(beta.partyId, alpha.partyId))
    expect((await b.browser.get('/portal/me')).status).toBe(401)
  })

  it('a right password hears why the door is closed, and nothing opens', async () => {
    const dario = await person(alpha, 'dario')
    await inWorld(h, alpha, (client) => client.user.update({ where: { id: dario.id }, data: { status: 'SUSPENDED' }, select: { id: true } }))
    const closed = await signIn(dario.email, PORTAL_PASSWORD)
    expect(closed.answer.status).toBe(403)
    expect(closed.answer.body.error.issues[0].path).toBe('access/PAUSED')
    expect(closed.browser.cookies.has(PORTAL_COOKIE)).toBe(false)
  })
})

describe('"I forgot my password"', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('with mail: the code sets a new one; a weak one keeps the code; the old one and every other session are over', async () => {
    const carla = await person(alpha, 'carla')
    const browser = await portalBrowser(h)
    h.clock.advance(61_000)
    await askCode(h, browser, SLUG, carla.email)
    const { code } = mailedCode(h, carla.email)!
    const send = (password: string) => browser.post('/portal/signin/code', { tenant: SLUG, email: carla.email, code, password })
    expect((await send('short')).status).toBe(400)
    // The person's own name in it is said only after the right code, and the code is still good.
    const named = await send('esempio is my name')
    expect(named.body.error.issues[0].path).toBe('body/password/name')
    const done = await send(OTHER)
    expect(done.status, JSON.stringify(done.body)).toBe(200)
    expect(done.body.passwordSet).toBe(true)
    expect((await carla.browser.get('/portal/me')).status).toBe(401)
    expect((await signIn(carla.email, PORTAL_PASSWORD)).answer.status).toBe(401)
    expect((await signIn(carla.email, OTHER)).answer.status).toBe(200)
  })

  it('without mail: the person asks, the office gives a link by hand for a NEW password; with mail there is no such link', async () => {
    const vera = await person(alpha, 'vera')
    const link = () => owner.post(`/partners/${alpha.partyId}/people/${vera.id}/password-link`, {})
    await stepUp(h, owner, ownerSecret)
    expect((await link()).status).toBe(409)
    await mail(false)
    try {
      const outside = await portalBrowser(h)
      const known = await outside.post('/portal/signin/ask', { tenant: SLUG, email: vera.email })
      const unknown = await outside.post('/portal/signin/ask', { tenant: SLUG, email: 'nobody@alpha.example.com' })
      expect([known.status, known.body]).toEqual([unknown.status, unknown.body])
      await outside.post('/portal/signin/ask', { tenant: SLUG, email: vera.email })
      await h.auth.settled()
      const asks = await admin(`SELECT kind::text AS kind, "usedAt" FROM "PasswordReset" WHERE "userId" = $1`, [vera.id])
      expect(asks).toEqual([{ kind: 'REQUESTED', usedAt: null }])
      expect((await admin(`SELECT count(*)::int AS n FROM "OutboxEvent" WHERE type = 'partner_user.link_asked' AND payload->>'userId' = $1`, [vera.id]))[0]!.n).toBe(1)
      // Who invited them hears it by the bell.
      const [event] = await admin(`SELECT id, type, payload FROM "OutboxEvent" WHERE type = 'partner_user.link_asked' AND payload->>'userId' = $1`, [vera.id])
      expect(await fanOut(callerFor(h.database, systemContext(tenant.id, 'link-asked-fan')), { eventId: event!.id, type: event!.type, payload: event!.payload } as never)).toBe(1)
      expect((await admin(`SELECT "messageKey", params->>'title' AS title FROM "Notification" WHERE "eventId" = $1`, [event!.id]))[0]).toEqual({ messageKey: 'notifications.partners.linkAsked', title: 'vera Esempio' })

      await stepUp(h, owner, ownerSecret)
      const given = await link()
      expect(given.status, JSON.stringify(given.body)).toBe(200)
      expect(given.body.link).toMatch(/\/p\/welcome#token=pr1\./)
      const token = tokenOf(given.body.link)
      // The ask is answered; the old password still works until the link is used.
      expect(await admin(`SELECT count(*)::int AS n FROM "PasswordReset" WHERE "userId" = $1 AND "usedAt" IS NULL`, [vera.id])).toEqual([{ n: 1 }])
      const page = await outside.post('/portal/password/preview', { token })
      expect(page.body).toMatchObject({ organisation: 'Brand Alpha', person: { email: vera.email }, problem: null })
      expect(page.body.madeBy).toMatch(/^owner/)
      expect((await outside.post('/portal/password/set', { token, password: 'short' })).status).toBe(400)
      const set = await outside.post('/portal/password/set', { token, password: OTHER })
      expect(set.status, JSON.stringify(set.body)).toBe(200)
      expect((await vera.browser.get('/portal/me')).status).toBe(401)
      expect((await outside.get('/portal/sessions')).body.password.helped.by).toMatch(/^owner/)
      // Once; and the link of an invitation or of a sign-in is not this one.
      expect((await outside.post('/portal/password/set', { token, password: OTHER })).status).toBe(404)
      expect((await outside.post('/portal/invitation/preview', { token })).status).toBe(404)
      const secret = token.split('.').at(-1)
      for (const table of ['AuditLog', 'IdempotencyReceipt', 'PasswordReset', 'OutboxEvent', 'SecurityEvent']) expect((await admin(`SELECT count(*)::int AS n FROM "${table}" t WHERE t::text LIKE $1`, [`%${secret}%`]))[0]!.n, table).toBe(0)

      // Stopped: dead, and the password stays as it was.
      await stepUp(h, owner, ownerSecret)
      const second = tokenOf((await link()).body.link)
      expect((await owner.post(`/partners/${alpha.partyId}/people/${vera.id}/password-link/stop`, {})).body).toEqual({ stopped: 1 })
      freshGuard(h)
      expect((await outside.post('/portal/password/preview', { token: second })).status).toBe(404)
      expect((await signIn(vera.email, OTHER)).answer.status).toBe(200)
      // Her own later change does not wipe out that a link of the factory was used.
      expect((await outside.post('/portal/step-up/password', { password: OTHER })).status).toBe(200)
      expect((await outside.post('/portal/me/password', { password: PORTAL_PASSWORD })).status).toBe(200)
      expect((await outside.get('/portal/sessions')).body.password.helped.by).toMatch(/^owner/)
      // The office opens no account with a password as it stands.
      expect((await owner.post(`/partners/${alpha.partyId}/people/${vera.id}/sign-in-link`, {})).status).toBe(409)
    } finally {
      await mail(true)
    }
  })
})

describe('the link for a new password: who gives it, how long and how often it works', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const linkFor = (userId: string, partyId = alpha.partyId, by = owner) => by.post(`/partners/${partyId}/people/${userId}/password-link`, {})
  it('two presses at once: one wins; a link that was only made or stopped is never "with a link from …"', async () => {
    const [twice, own] = [await person(alpha, 'twice'), await person(alpha, 'ownway')]
    await mail(false)
    try {
      await stepUp(h, owner, ownerSecret)
      const token = tokenOf((await linkFor(twice.id)).body.link)
      const browsers = [await portalBrowser(h), await portalBrowser(h)]
      const answers = await Promise.all(browsers.map((browser) => browser.post('/portal/password/set', { token, password: OTHER })))
      expect(answers.map((answer) => answer.status).sort()).toEqual([200, 404])
      // A link lies open while the person changes the password themselves: the change is their own.
      expect((await linkFor(own.id)).status).toBe(200)
      expect((await own.browser.post('/portal/step-up/password', { password: PORTAL_PASSWORD })).status).toBe(200)
      expect((await own.browser.post('/portal/me/password', { password: OTHER })).status).toBe(200)
      expect((await own.browser.get('/portal/sessions')).body.password).toMatchObject({ changedAt: expect.any(String), helped: null })
    } finally {
      await mail(true)
    }
  })

  it('asks a fresh code; finds nobody of another party; an office person of other customers gets nowhere', async () => {
    const lena = await person(alpha, 'lena')
    const user = await addUser(h, tenant, { email: 'only-beta@password-a.example.com' })
    await inWorld(h, alpha, async (client) => {
      const roleId = newId()
      await client.role.create({ data: { id: roleId, key: 't-password-beta', name: 'Beta only (made up)', audience: 'OFFICE', permissions: ['parties.view', 'partners.view', 'partners.invite', 'partners.manage'], grains: [] }, select: { id: true } })
      await client.roleAssignment.create({ data: { id: newId(), userId: user.id, roleId, allCompanies: true, partyIds: [beta.partyId], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
    })
    const limited = new Browser(h.app)
    await limited.signIn(SLUG, user.email, user.password)
    const limitedSecret = await enrolTotp(h, limited)
    await mail(false)
    try {
      h.clock.advance(6 * 60_000)
      const early = await linkFor(lena.id)
      expect([early.status, early.body.error.issues]).toMatchObject([403, [{ path: 'stepUp', message: 'Required.' }]])
      await stepUp(h, owner, ownerSecret)
      expect((await linkFor(lena.id, beta.partyId)).status).toBe(404)
      await stepUp(h, limited, limitedSecret)
      expect((await linkFor(lena.id, alpha.partyId, limited)).status).toBe(404)
      expect(await admin(`SELECT count(*)::int AS n FROM "PasswordReset" WHERE "userId" = $1`, [lena.id])).toEqual([{ n: 0 }])
    } finally {
      await mail(true)
    }
  })

  it('a paused person hears why and the link stays good; after 7 days it is dead', async () => {
    const rosa = await person(alpha, 'rosa')
    const status = (to: 'ACTIVE' | 'SUSPENDED') => inWorld(h, alpha, (client) => client.user.update({ where: { id: rosa.id }, data: { status: to }, select: { id: true } }))
    await mail(false)
    try {
      await stepUp(h, owner, ownerSecret)
      const token = tokenOf((await linkFor(rosa.id)).body.link)
      const browser = await portalBrowser(h)
      await status('SUSPENDED')
      const closed = await browser.post('/portal/password/set', { token, password: OTHER })
      expect([closed.status, closed.body.error.issues[0].path]).toEqual([403, 'access/PAUSED'])
      await status('ACTIVE')
      expect((await browser.post('/portal/password/preview', { token })).status).toBe(200)
      h.clock.advance(7 * DAY + 1_000)
      freshGuard(h)
      expect((await browser.post('/portal/password/set', { token, password: OTHER })).status).toBe(404)
      expect((await signIn(rosa.email, PORTAL_PASSWORD)).answer.status).toBe(200)
    } finally {
      await mail(true)
      await officeAgain()
    }
  })
})

describe('a stranger who only knows the address', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('locks it for strangers, up to an hour, never for the person: their own browser signs in and confirms, a code by e-mail works', async () => {
    const ugo = await person(alpha, 'ugo')
    const stranger = async (n: number) => (await (await portalBrowser(h, `203.0.113.${n}`)).post('/portal/signin/password', { tenant: SLUG, email: ugo.email, password: 'not the right words' })).status
    const lock = async () => (await admin(`SELECT "failedAttempts" AS n, "lockedUntil" AS until FROM "User" WHERE id = $1`, [ugo.id]))[0] as { n: number; until: Date | null }
    for (let n = 1; n <= 12; n++) {
      h.clock.advance(61 * 60_000)
      expect(await stranger(n)).toBe(401)
    }
    const locked = await lock()
    expect([locked.n, locked.until!.getTime() - h.clock.now().getTime()]).toEqual([12, 60 * 60_000])
    // The right password from a browser nobody knows: the one answer.
    expect((await signIn(ugo.email, PORTAL_PASSWORD)).answer.body.error.message).toBe(WRONG_PASSWORD)
    const own = await ugo.browser.post('/portal/signin/password', { tenant: SLUG, email: ugo.email, password: PORTAL_PASSWORD })
    expect(own.status, JSON.stringify(own.body)).toBe(200)
    expect((await ugo.browser.get('/portal/me')).status).toBe(200)

    // Locked again while Ugo is in: "Confirm it's you" does not hear of it.
    for (let n = 21; n <= 25; n++) expect(await stranger(n)).toBe(401)
    expect((await lock()).until!.getTime()).toBeGreaterThan(h.clock.now().getTime())
    expect((await ugo.browser.post('/portal/step-up/password', { password: PORTAL_PASSWORD })).status).toBe(200)
    // Nor does the code by e-mail, on a new phone; the phone is known from then on.
    const phone = await portalBrowser(h)
    await askCode(h, phone, SLUG, ugo.email)
    expect((await phone.post('/portal/signin/code', { tenant: SLUG, email: ugo.email, code: mailedCode(h, ugo.email)!.code })).status).toBe(200)
    expect((await phone.post('/portal/signin/password', { tenant: SLUG, email: ugo.email, password: PORTAL_PASSWORD })).status).toBe(200)
    await officeAgain()
  })

  it('the own browser has 5 tries in an hour of its own, then it is as any other; its mark opens nothing for anybody else', async () => {
    const ines = await person(alpha, 'ines')
    const other = await person(alpha, 'otto')
    const failed = async (id: string) => (await admin(`SELECT "failedAttempts" AS n FROM "User" WHERE id = $1`, [id]))[0]!.n as number
    const from = (browser: Browser, email: string, password = 'not the right words') => browser.post('/portal/signin/password', { tenant: SLUG, email, password })
    for (let n = 0; n < 5; n++) expect((await from(ines.browser, ines.email)).status).toBe(401)
    expect(await failed(ines.id)).toBe(0)
    expect((await from(ines.browser, ines.email)).status).toBe(401)
    expect(await failed(ines.id)).toBe(1)
    freshGuard(h)
    expect((await from(ines.browser, other.email)).status).toBe(401)
    expect(await failed(other.id)).toBe(1)
  })

  it('"Confirm it\'s you": 5 wrong ones in a session hold it for an hour; the sign-in of the person is not touched', async () => {
    const gaia = await person(alpha, 'gaia', { keep: true })
    const confirm = (password: string) => gaia.browser.post('/portal/step-up/password', { password })
    for (let n = 0; n < 5; n++) expect((await confirm('not the right words')).body.error.issues[0].path).toBe('password')
    expect((await confirm(PORTAL_PASSWORD)).body.error.issues[0].path).toBe('password/LOCKED')
    expect((await signIn(gaia.email, PORTAL_PASSWORD)).answer.status).toBe(200)
    h.clock.advance(60 * 60_000 + 1_000)
    expect((await confirm(PORTAL_PASSWORD)).status).toBe(200)
  })

  it('10 wrong ones in a row, however many hours apart, end an open session; the person and the office hear it', async () => {
    const lost = await person(alpha, 'lia', { keep: true })
    const confirm = (password: string) => lost.browser.post('/portal/step-up/password', { password })
    const wrong = async (times: number) => {
      const paths: string[] = []
      for (let n = 0; n < times; n++) {
        paths.push((await confirm('not the right words')).body.error.issues[0].path)
        h.clock.advance(13 * 60_000)
      }
      return paths
    }
    // A right one starts the count again.
    expect(await wrong(4)).toEqual(Array(4).fill('password'))
    h.clock.advance(60 * 60_000)
    expect((await confirm(PORTAL_PASSWORD)).status).toBe(200)
    h.clock.advance(60 * 60_000)
    expect(await wrong(9)).toEqual(Array(9).fill('password'))
    expect((await lost.browser.get('/portal/me')).status).toBe(200)
    expect(await wrong(1)).toEqual(['password/ENDED'])
    expect((await lost.browser.get('/portal/me')).status).toBe(401)

    await h.auth.settled()
    const mails = h.ses.mails.filter((entry) => entry.templateKey === 'auth.portal_tries_ended' && entry.to[0] === lost.email)
    expect(mails).toHaveLength(1)
    const [event] = await admin(`SELECT id, type, payload FROM "OutboxEvent" WHERE type = 'partner_user.tries_ended' AND payload->>'userId' = $1`, [lost.id])
    expect(await fanOut(callerFor(h.database, systemContext(tenant.id, 'tries-ended-fan')), { eventId: event!.id, type: event!.type, payload: event!.payload } as never)).toBe(1)
    expect((await admin(`SELECT "messageKey" FROM "Notification" WHERE "eventId" = $1`, [event!.id]))[0]).toEqual({ messageKey: 'notifications.partners.triesEnded' })
    // Their own password still opens the portal, and the Account page says what happened.
    freshGuard(h)
    const back = await signIn(lost.email, PORTAL_PASSWORD)
    expect(back.answer.status).toBe(200)
    expect((await back.browser.get('/portal/sessions')).body.password.thrownOut).toMatchObject({ at: expect.any(String) })
    await officeAgain()
  })

  it('a known browser is a stranger\'s after 20 wrong ones since its last right one', async () => {
    const enzo = await person(alpha, 'enzo')
    const guess = () => enzo.browser.post('/portal/signin/password', { tenant: SLUG, email: enzo.email, password: 'not the right words' })
    const failed = async () => (await admin(`SELECT "failedAttempts" AS n FROM "User" WHERE id = $1`, [enzo.id]))[0]!.n as number
    for (let n = 0; n < 20; n++) {
      expect((await guess()).status).toBe(401)
      h.clock.advance(13 * 60_000)
    }
    expect(await failed()).toBe(0)
    expect((await guess()).status).toBe(401)
    expect(await failed()).toBe(1)
    await officeAgain()
  })

  it('waits as long for an address that has a login as for one that has none (the real wait)', async () => {
    const mara = await person(alpha, 'mara')
    usePortalOptions({ answerFloorMs: 400 })
    try {
      for (const [email, password] of [[mara.email, 'not the right words'], ['nobody@alpha.example.com', 'not the right words'], ['nobody@alpha.example.com', PORTAL_PASSWORD]] as const) {
        const browser = await portalBrowser(h)
        const startedAt = Date.now()
        expect((await browser.post('/portal/signin/password', { tenant: SLUG, email, password })).status).toBe(401)
        // Two whole steps at least, counted from the arrival: the reads and the writes of a known address are inside.
        expect(Date.now() - startedAt, email).toBeGreaterThanOrEqual(795)
      }
    } finally {
      usePortalOptions({ answerFloorMs: 0 })
    }
  })
})

describe('"Confirm it\'s you" by password', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('opens the sensitive acts for 5 minutes, without any mail; a wrong one counts; then a new password ends the other sessions', async () => {
    const elena = await person(alpha, 'elena')
    expect((await elena.browser.post('/portal/me/password', { password: OTHER })).body.error.issues).toMatchObject([{ path: 'stepUp', message: 'Required.' }])
    const wrong = await elena.browser.post('/portal/step-up/password', { password: 'not the right words' })
    expect([wrong.status, wrong.body.error.issues[0].path]).toEqual([401, 'password'])
    expect((await elena.browser.get('/portal/me')).status).toBe(200)
    expect((await elena.browser.post('/portal/step-up/password', { password: PORTAL_PASSWORD })).body.stepUpUntil).toBeTruthy()
    const phone = await signIn(elena.email, PORTAL_PASSWORD)
    const changed = await elena.browser.post('/portal/me/password', { password: OTHER })
    expect(changed.body).toEqual({ changed: true, sessionsEnded: 1 })
    expect((await phone.browser.get('/portal/me')).status).toBe(401)
    expect((await elena.browser.get('/portal/me')).status).toBe(200)
    h.clock.advance(5 * 60_000 + 1_000)
    expect((await elena.browser.post('/portal/me/password', { password: PORTAL_PASSWORD })).status).toBe(403)
  })
})

describe('"Keep me signed in"', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('lasts 30 days on that device, used or not, and never longer; the ordinary one 30 minutes', async () => {
    const kept = await person(alpha, 'keeper', { keep: true })
    const short = await signIn(kept.email, PORTAL_PASSWORD)
    expect((await kept.browser.get('/portal/me')).body.session.kept).toBe(true)
    h.clock.advance(20 * DAY)
    expect((await short.browser.get('/portal/me')).status).toBe(401)
    expect((await kept.browser.get('/portal/me')).status).toBe(200)
    // The CSRF token of the browser lives as long: a write still works.
    expect((await kept.browser.post('/portal/sessions/refresh', {})).status).toBe(200)
    h.clock.advance(10 * DAY - 1_000)
    expect((await kept.browser.get('/portal/me')).status).toBe(200)
    h.clock.advance(2_000)
    expect((await kept.browser.get('/portal/me')).status).toBe(401)
    await officeAgain()
  })

  it('stands in the office\'s list after hours without use, and ends from there', async () => {
    await officeAgain()
    const kept = await person(alpha, 'lostphone', { keep: true })
    const short = await signIn(kept.email, PORTAL_PASSWORD)
    h.clock.advance(2 * 60 * 60_000)
    expect((await short.browser.get('/portal/me')).status).toBe(401)
    const listed = await owner.get(`/auth/users/${kept.id}/sessions`)
    expect(listed.status, JSON.stringify(listed.body)).toBe(200)
    expect(listed.body.sessions).toEqual([expect.objectContaining({ surface: 'PORTAL' })])
    expect(new Date(listed.body.sessions[0].absoluteExpiresAt).getTime() - h.clock.now().getTime()).toBeGreaterThan(29 * DAY)
    expect((await owner.post(`/auth/users/${kept.id}/sessions/end`, {})).body.ended).toBeGreaterThanOrEqual(1)
    expect((await kept.browser.get('/portal/me')).status).toBe(401)
  })

  it('is over when the portal goes off, the brand is blocked or archived, or the access had ended: open again, the old device stays out', async () => {
    await officeAgain()
    const world = await portalWorld(h, tenant)
    const email = 'nina@gamma.example.com'
    await stepUp(h, owner, ownerSecret)
    const invited = await owner.post(`/partners/${world.partyId}/people`, { email, displayName: 'Nina Esempio', roleKey: 'customer-admin' })
    const first = await portalBrowser(h)
    expect((await startByLink(first, tokenOf(invited.body.link), { keep: true })).status).toBe(200)
    const again = async () => {
      freshGuard(h)
      const { browser, answer } = await signIn(email, PORTAL_PASSWORD, { keep: true })
      expect(answer.status, JSON.stringify(answer.body)).toBe(200)
      return browser
    }
    const settings = async (portalOn: boolean) => {
      await stepUp(h, owner, ownerSecret)
      const { version } = (await owner.get(`/partners/${world.partyId}`)).body.settings
      const answer = await owner.post(`/partners/${world.partyId}/settings`, { portalOn, version })
      expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    }
    const move = async (to: string, body: Record<string, unknown> = {}) => {
      const { version } = (await owner.get(`/parties/${world.partyId}`)).body.party
      const answer = await owner.post(`/parties/${world.partyId}/${to}`, { version, ...body })
      expect(answer.status, `${to} ${JSON.stringify(answer.body)}`).toBe(200)
    }
    const out = async (browser: Browser) => expect((await browser.get('/portal/me')).status).toBe(401)

    await settings(false)
    await out(first)
    await settings(true)
    await out(first)

    const second = await again()
    await move('block', { reason: 'Made-up: a disputed delivery.' })
    await move('unblock')
    await out(second)

    const third = await again()
    await move('archive')
    await move('reactivate')
    await out(third)

    // The access ends on a day; the office gives a later one after it: the device that slept signs in again.
    const fourth = await again()
    const until = async (at: Date | null) => {
      await stepUp(h, owner, ownerSecret)
      const [{ version }] = (await admin(`SELECT version FROM "User" WHERE id = $1`, [invited.body.invitation.userId])) as [{ version: number }]
      const answer = await owner.send('PATCH', `/partners/${world.partyId}/people/${invited.body.invitation.userId}`, { accessUntil: at ? at.toISOString() : null, version })
      expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    }
    await until(new Date(h.clock.now().getTime() + 2 * 60 * 60_000))
    expect((await fourth.get('/portal/me')).status).toBe(200)
    h.clock.advance(3 * 60 * 60_000)
    await out(fourth)
    await until(null)
    await out(fourth)
    expect((await again()).cookies.has(PORTAL_COOKIE)).toBe(true)
  })

  it('is over when the company forbids it: allowed again, the old device stays out', async () => {
    await officeAgain()
    const kept = await person(alpha, 'forbidden', { keep: true })
    const save = async (portalLongestHours: number) => {
      await stepUp(h, owner, ownerSecret)
      const { version, sessions } = (await owner.get('/auth/security-settings')).body
      const answer = await owner.put('/auth/security-settings/sessions', { version, officeIdleMinutes: sessions.office.idleMinutes, officeLongestHours: sessions.office.longestHours, portalIdleMinutes: 30, portalLongestHours })
      expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    }
    try {
      await save(10)
      await save(12)
      expect((await kept.browser.get('/portal/me')).status).toBe(401)
      expect((await signIn(kept.email, PORTAL_PASSWORD, { keep: true })).answer.status).toBe(200)
    } finally {
      await portalRules()
    }
  })

  it('ends at once when the person is paused or the tenant wants short sessions; then it is not offered', async () => {
    const kept = await person(alpha, 'paused', { keep: true })
    await stepUp(h, owner, ownerSecret)
    const version = async () => (await admin(`SELECT version FROM "User" WHERE id = $1`, [kept.id]))[0]!.version as number
    expect((await owner.post(`/partners/${alpha.partyId}/people/${kept.id}/suspend`, { version: await version() })).status).toBe(200)
    expect((await kept.browser.get('/portal/me')).status).toBe(401)
    expect((await owner.post(`/partners/${alpha.partyId}/people/${kept.id}/reactivate`, { version: await version() })).status).toBe(200)
    const again = await signIn(kept.email, PORTAL_PASSWORD, { keep: true })
    expect((await again.browser.get('/portal/me')).body.session.kept).toBe(true)
    await portalRules(10, 4)
    try {
      h.clock.advance(11 * 60_000)
      expect((await again.browser.get('/portal/me')).status).toBe(401)
      const strict = await signIn(kept.email, PORTAL_PASSWORD, { keep: true })
      expect((await strict.browser.get('/portal/me')).body.session.kept).toBe(false)
      expect((await strict.browser.get(`/branding/portal-sign-in?tenant=${SLUG}&company=C1`)).body.head.mayKeep).toBe(false)
    } finally {
      await portalRules()
    }
  })

  it('a taken-away login keeps no password: invited again, the person chooses a new one', async () => {
    await officeAgain()
    const gone = await person(beta, 'gone')
    await stepUp(h, owner, ownerSecret)
    const [{ version }] = (await admin(`SELECT version FROM "User" WHERE id = $1`, [gone.id])) as [{ version: number }]
    expect((await owner.post(`/partners/${beta.partyId}/people/${gone.id}/deactivate`, { version })).status).toBe(200)
    expect((await admin(`SELECT "passwordHash" IS NULL AS none, "passwordChangedAt" AS at FROM "User" WHERE id = $1`, [gone.id]))[0]).toEqual({ none: true, at: null })
    expect((await signIn(gone.email, PORTAL_PASSWORD)).answer.status).toBe(401)
    // "Stop these e-mails" in an old mail still stops them: it opens nothing and shows the address only in part.
    const token = unsubscribeToken(unsubscribeKeyOf(h.auth.secrets), tenant.id, gone.id)
    const reader = await portalBrowser(h)
    const page = await reader.post('/portal/unsubscribe/preview', { token })
    expect(page.status, JSON.stringify(page.body)).toBe(200)
    expect(page.body.email).not.toContain('gone@')
    expect((await reader.post('/portal/unsubscribe', { token })).status).toBe(200)
    expect(reader.cookies.has(PORTAL_COOKIE)).toBe(false)
  })
})

describe('who has none', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a supplier\'s person: no password on the first visit, none by a code, none later, no kept session', async () => {
    const partyId = newId()
    await inWorld(h, alpha, (client) => client.party.create({ data: { id: partyId, code: 'SUP-1', kind: 'ORGANISATION', legalName: 'Tannery Example', roles: ['SUPPLIER'] }, select: { id: true } }))
    await stepUp(h, owner, ownerSecret)
    const invited = await owner.post(`/partners/${partyId}/people`, { email: 'tina@tannery.example.com', displayName: 'Tina Esempio', roleKey: 'supplier-orders' })
    expect(invited.status, JSON.stringify(invited.body)).toBe(200)
    const browser = await portalBrowser(h)
    const token = tokenOf(invited.body.link)
    expect((await browser.post('/portal/invitation/preview', { token })).body).toMatchObject({ password: false, mayKeep: false })
    const started = await startByLink(browser, token, { password: PORTAL_PASSWORD, keep: true })
    expect(started.body).toMatchObject({ status: 'signed_in', passwordSet: false })
    expect((await browser.get('/portal/me')).body).toMatchObject({ user: { hasPassword: false }, session: { kept: false } })
    expect((await browser.get('/portal/sessions')).body.password).toBeNull()
    expect((await browser.post('/portal/me/password', { password: PORTAL_PASSWORD })).status).toBe(403)
    expect((await signIn('tina@tannery.example.com', PORTAL_PASSWORD)).answer.status).toBe(401)
    // "I forgot my password" is the same page for everybody: the code lets them in, and the answer says that no password was kept.
    const mailed = await portalBrowser(h)
    h.clock.advance(61_000)
    await askCode(h, mailed, SLUG, 'tina@tannery.example.com')
    const byCode = await mailed.post('/portal/signin/code', { tenant: SLUG, email: 'tina@tannery.example.com', code: mailedCode(h, 'tina@tannery.example.com')!.code, password: PORTAL_PASSWORD, keep: true })
    expect(byCode.body, JSON.stringify(byCode.body)).toMatchObject({ status: 'signed_in', passwordSet: false })
    expect((await mailed.get('/portal/me')).body.session.kept).toBe(false)
    expect((await admin(`SELECT count(*)::int AS n FROM "User" WHERE "partyId" = $1 AND "passwordHash" IS NOT NULL`, [partyId]))[0]!.n).toBe(0)
  })
})

describe('the password itself', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('stands in no table but as its hash', async () => {
    for (const table of ['User', 'AuditLog', 'IdempotencyReceipt', 'OutboxEvent', 'SecurityEvent', 'PasswordReset', 'Session', 'EmailOutbound']) {
      for (const password of [PORTAL_PASSWORD, OTHER]) expect((await admin(`SELECT count(*)::int AS n FROM "${table}" t WHERE t::text LIKE $1`, [`%${password}%`]))[0]!.n, table).toBe(0)
    }
    const hashes = await admin(`SELECT count(*)::int AS n FROM "AuditLog" t WHERE t::text LIKE '%$scrypt$%'`)
    expect(hashes[0]!.n).toBe(0)
  })
})
