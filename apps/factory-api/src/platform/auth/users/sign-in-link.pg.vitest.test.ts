import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { addTenant, addUser, Browser, enrolTotp, PASSWORD, startHarness, stepUp, type Harness, type TestTenant, type TestUser } from '../sessions/testing/harness'
import { SIGN_IN_LINK_TTL_MS } from './sign-in-link'

/**
 * owr-b-95 (no-stops S10, the Owner's answer A of 2026-12-05): Admin › Users › a person › "New sign-in link…". By mail
 * when mail can go; once in the answer when it cannot (an own server before its mail), for the administrator to give by
 * hand. users.resetPassword after a fresh code; never one's own account; only an active office person. Made-up names
 * and example.com only. The clock only moves forward in this file.
 */

let h: Harness
let tenant: TestTenant
let owner: Browser
let ownerSecret: string
let ownerId: string
let ada: TestUser
const admin = async (text: string, values: unknown[] = []) => (await h.db.admin.query(text, values)).rows as Record<string, any>[]
const inThreeDays = () => new Date(h.clock.now().getTime() + SIGN_IN_LINK_TTL_MS).toISOString()
const tokenOf = (link: string) => decodeURIComponent(link.split('#token=')[1]!)
const linkFor = (userId: string, key?: string) => owner.post(`/auth/users/${userId}/sign-in-link`, {}, key ? { headers: { 'idempotency-key': key } } : undefined)
async function setPassword(token: string, password: string) {
  const guest = new Browser(h.app)
  await guest.get('/auth/csrf')
  return guest.post('/auth/office/password/reset', { token, password })
}

beforeAll(async () => {
  h = await startHarness('sign_in_link')
  tenant = await addTenant(h, 'delta')
  const account = await addUser(h, tenant, { email: 'owner@example.com', role: 'owner' })
  ownerId = account.id
  owner = new Browser(h.app)
  await owner.signIn('delta', account.email, account.password)
  ownerSecret = await enrolTotp(h, owner)
  ada = await addUser(h, tenant, { email: 'ada@example.com', role: 'sales' })
}, 180_000)

afterAll(async () => {
  await h?.close()
})

describe('mail can go', () => {
  it('needs a fresh code, then mails a 72-hour link: never in the answer', async () => {
    const asked = await linkFor(ada.id)
    expect(asked.status).toBe(403)
    expect(asked.body.error.issues).toMatchObject([{ path: 'stepUp', message: 'Required.' }])

    await stepUp(h, owner, ownerSecret)
    const expiresAt = inThreeDays()
    const sent = await linkFor(ada.id)
    expect(sent.status).toBe(200)
    expect(sent.body).toEqual({ userId: ada.id, expiresAt, delivery: 'sent' })
    const mail = h.mailer.last('password_reset', 'ada@example.com')!
    expect(mail.link).toMatch(/^http:\/\/localhost:3200\/reset-password#token=/)
    expect((await setPassword(tokenOf(mail.link), 'bright-harbour-maple-61')).body).toEqual({ status: 'password_set' })
  })

  it('refuses one\'s own account, a person who has not joined, and someone without the right', async () => {
    await stepUp(h, owner, ownerSecret)
    expect((await linkFor(ownerId)).status).toBe(403)
    const invited = await addUser(h, tenant, { email: 'later@example.com', status: 'INVITED' })
    const notJoined = await linkFor(invited.id)
    expect(notJoined.status).toBe(409)
    expect(JSON.stringify(notJoined.body)).toContain('has not joined yet: invite them again')

    const clerk = await addUser(h, tenant, { email: 'clerk@example.com', role: 'sales' })
    const browser = new Browser(h.app)
    await browser.signIn('delta', clerk.email, PASSWORD)
    expect((await browser.post(`/auth/users/${ada.id}/sign-in-link`, {})).status).toBe(403)
  })
})

describe('no mail can go (the Owner\'s 12-05 A)', () => {
  it('answers the link once, after a fresh code; it sets a password once; earlier links stop; never stored; a repeat never shows it', async () => {
    await stepUp(h, owner, ownerSecret)
    const mailed = await linkFor(ada.id)
    const earlier = tokenOf(h.mailer.last('password_reset', 'ada@example.com')!.link)
    expect(mailed.body.delivery).toBe('sent')

    await h.db.admin.query(`UPDATE "EmailIdentity" SET "isDefault" = false WHERE "tenantId" = $1`, [tenant.id])
    try {
      const mails = h.mailer.messages.length
      const key = `sign-in-link-${Date.now()}`
      const byHand = await linkFor(ada.id, key)
      expect(byHand.status).toBe(200)
      expect(byHand.body).toEqual({ userId: ada.id, expiresAt: inThreeDays(), delivery: 'link', link: expect.stringMatching(/^http:\/\/localhost:3200\/reset-password#token=/) })
      expect(h.mailer.messages.length).toBe(mails)
      const token = tokenOf(byHand.body.link)

      const repeat = await linkFor(ada.id, key)
      expect(repeat.body).toEqual({ userId: ada.id, expiresAt: byHand.body.expiresAt, delivery: 'link_given' })

      // The test clock stands still: pick the rows by what they say, not by their time.
      const audit = await admin(`SELECT after FROM "AuditLog" WHERE action = 'users.signInLink' ORDER BY (after->>'linkGivenByHand') = 'true'`)
      expect(audit.map((row) => row.after.linkGivenByHand)).toEqual([false, false, true])
      expect(audit[2]!.after).toMatchObject({ userId: ada.id, kind: 'REQUESTED', byAdministrator: true, linkGivenByHand: true, earlierLinksStopped: 1 })
      const secret = token.split('.').pop()!
      for (const table of ['AuditLog', 'IdempotencyReceipt', 'PasswordReset']) {
        expect((await admin(`SELECT count(*)::int AS n FROM "${table}" t WHERE t::text LIKE $1`, [`%${secret}%`]))[0]!.n, table).toBe(0)
      }

      expect((await setPassword(earlier, 'quiet-orchard-lamp-62')).status).toBe(404)
      expect((await setPassword(token, 'quiet-orchard-lamp-63')).body).toEqual({ status: 'password_set' })
      expect((await setPassword(token, 'quiet-orchard-lamp-64')).status).toBe(404)
      const again = new Browser(h.app)
      expect((await again.signIn('delta', 'ada@example.com', 'quiet-orchard-lamp-63')).body.status).toBe('signed_in')
    } finally {
      await h.db.admin.query(`UPDATE "EmailIdentity" SET "isDefault" = true WHERE "tenantId" = $1`, [tenant.id])
    }
  })

  it('a link lives 72 hours', async () => {
    await h.db.admin.query(`UPDATE "EmailIdentity" SET "isDefault" = false WHERE "tenantId" = $1`, [tenant.id])
    try {
      await stepUp(h, owner, ownerSecret)
      const byHand = await linkFor(ada.id)
      expect(byHand.body.delivery).toBe('link')
      h.clock.advance(SIGN_IN_LINK_TTL_MS + 60_000)
      expect((await setPassword(tokenOf(byHand.body.link), 'late-river-stone-65')).status).toBe(404)
    } finally {
      await h.db.admin.query(`UPDATE "EmailIdentity" SET "isDefault" = true WHERE "tenantId" = $1`, [tenant.id])
    }
  })
})

describe('a new phone opens no door to money', () => {
  const newPhone = (by: Browser, userId: string) => by.post(`/auth/users/${userId}/new-phone`, {})
  const confirm = async (body: Record<string, unknown>) => {
    const guest = new Browser(h.app)
    await guest.get('/auth/csrf')
    return guest.post('/auth/office/password/reset', body)
  }
  const signedIn = async (email: string, role: string) => {
    const user = await addUser(h, tenant, { email, role })
    const browser = new Browser(h.app)
    await browser.signIn('delta', user.email, user.password)
    return { id: user.id, browser, secret: await enrolTotp(h, browser) }
  }

  // An Owner of their own: the tests above move the clock past the first one's session.
  let boss: Awaited<ReturnType<typeof signedIn>>
  beforeAll(async () => {
    boss = await signedIn('boss@example.com', 'owner')
  }, 60_000)

  it('is pressed by who holds every money right of the person, else by the Owner only; nothing of the account changes when it is refused', async () => {
    const admina = await signedIn('admina@example.com', 'admin')
    const fina = await signedIn('fina@example.com', 'finance')
    const sally = await signedIn('sally@example.com', 'sales')
    await stepUp(h, admina.browser, admina.secret)
    const refused = await newPhone(admina.browser, fina.id)
    expect(refused.status, JSON.stringify(refused.body)).toBe(403)
    expect(refused.body.error.issues.map((issue: any) => issue.path)).toEqual(['userId/onlyOwnerSeesMoney'])
    expect((await admin('SELECT "passwordHash" IS NOT NULL AS password, "totpConfirmedAt" IS NOT NULL AS phone FROM "User" WHERE id = $1', [fina.id]))[0]).toEqual({ password: true, phone: true })
    expect((await fina.browser.get('/auth/office/me')).status).toBe(200)
    // Without money rights there is nothing to win: the Administrator helps as before. The Owner helps everybody.
    expect((await newPhone(admina.browser, sally.id)).status).toBe(200)
    // A role with money that starts next week counts today: the login would be waiting for it.
    const [finance] = await admin(`SELECT id::text FROM "Role" WHERE "tenantId" = $1 AND key = 'finance'`, [tenant.id])
    const nina = await signedIn('nina@example.com', 'sales')
    await admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "companyIds", "siteIds", "validFrom") VALUES (gen_random_uuid(), $1, $2, $3, true, '{}', '{}', now() + interval '7 days')`, [tenant.id, nina.id, finance!.id])
    await stepUp(h, admina.browser, admina.secret)
    expect((await newPhone(admina.browser, nina.id)).status).toBe(403)
    await stepUp(h, boss.browser, boss.secret)
    expect((await newPhone(boss.browser, fina.id)).status).toBe(200)
  })

  it('never opens an account of another company: whose right reaches one company makes no link, of any kind, for who works also elsewhere', async () => {
    const other = newId()
    await admin(`INSERT INTO "Company" (id, "tenantId", code, "legalName", "updatedAt") VALUES ($1, $2, 'C2', 'Test company C2', now())`, [other, tenant.id])
    const own = tenant.companies[0]!.id
    /** The person's roles reach these companies only. */
    const only = (userId: string, companies: string[]) => admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "RoleAssignment" SET "allCompanies" = false, "companyIds" = ARRAY['${companies.join("','")}']::uuid[] WHERE "userId" = '${userId}'; END $$`)
    const local = await signedIn('local@example.com', 'admin')
    const here = await signedIn('here@example.com', 'sales')
    const there = await signedIn('there@example.com', 'sales')
    const both = await signedIn('both@example.com', 'sales')
    const later = await signedIn('later2@example.com', 'sales')
    await only(local.id, [own])
    await only(here.id, [own])
    await only(there.id, [other])
    await only(both.id, [own, other])
    await only(later.id, [own])
    await admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "companyIds", "siteIds", "validFrom") SELECT gen_random_uuid(), "tenantId", "userId", "roleId", false, ARRAY[$2]::uuid[], '{}', now() + interval '7 days' FROM "RoleAssignment" WHERE "userId" = $1`, [later.id, other])
    await stepUp(h, local.browser, local.secret)
    for (const person of [there, both, later]) {
      for (const door of ['new-phone', 'sign-in-link']) {
        const refused = await local.browser.post(`/auth/users/${person.id}/${door}`, {})
        expect([refused.status, refused.body.error?.issues?.map((issue: any) => issue.path)], `${door} ${JSON.stringify(refused.body)}`).toEqual([403, ['userId/accountOutOfReach']])
      }
      // Nothing of the account changed: the password, the phone, the session.
      expect((await admin('SELECT "passwordHash" IS NOT NULL AS password, "totpConfirmedAt" IS NOT NULL AS phone FROM "User" WHERE id = $1', [person.id]))[0]).toEqual({ password: true, phone: true })
      expect((await person.browser.get('/auth/office/me')).status).toBe(200)
      expect(await admin('SELECT id FROM "PasswordReset" WHERE "userId" = $1', [person.id])).toEqual([])
    }
    // At home they help as before; the Owner helps everybody.
    expect((await newPhone(local.browser, here.id)).status).toBe(200)
    await stepUp(h, boss.browser, boss.secret)
    expect((await newPhone(boss.browser, there.id)).status).toBe(200)
  })

  it('by mail the link alone is not enough: the office tells a code, five wrong ones end it, and "Forgot password" is no way round', async () => {
    const mia = await signedIn('mia@example.com', 'finance')
    await stepUp(h, boss.browser, boss.secret)
    const made = await newPhone(boss.browser, mia.id)
    expect(made.body).toMatchObject({ delivery: 'sent', code: expect.stringMatching(/^\d{6}$/) })
    const mail = h.mailer.last('password_reset', 'mia@example.com')!
    expect(JSON.stringify(mail)).not.toContain(made.body.code)
    const token = decodeURIComponent(mail.link.split('#token=')[1]!.split('&')[0]!)
    const password = 'bright-harbour-maple-61'
    const asked = await confirm({ token, password })
    expect(asked.status, JSON.stringify(asked.body)).toBe(400)
    expect(asked.body.error.issues[0].path).toBe('code')

    // The mailbox alone: the public "Forgot password" sends nothing while the account waits for its new phone.
    const before = h.mailer.messages.filter((one: any) => one.to === 'mia@example.com').length
    const guest = new Browser(h.app)
    await guest.get('/auth/csrf')
    expect((await guest.post('/auth/office/password/reset-request', { tenant: 'delta', email: 'mia@example.com' })).body).toEqual({ status: 'requested' })
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(h.mailer.messages.filter((one: any) => one.to === 'mia@example.com').length).toBe(before)
    // And another "New sign-in link…" keeps asking the code.
    await stepUp(h, boss.browser, boss.secret)
    const second = await boss.browser.post(`/auth/users/${mia.id}/sign-in-link`, {})
    expect(second.body).toMatchObject({ delivery: 'sent', code: expect.stringMatching(/^\d{6}$/) })
    const fresh = decodeURIComponent(h.mailer.last('password_reset', 'mia@example.com')!.link.split('#token=')[1]!.split('&')[0]!)
    expect((await confirm({ token, password, code: made.body.code })).status).toBe(404)
    expect((await confirm({ token: fresh, password, code: second.body.code })).body).toEqual({ status: 'password_set' })

    // Five wrong codes end a link, the right one after them too.
    await stepUp(h, boss.browser, boss.secret)
    const third = await newPhone(boss.browser, mia.id)
    const last = decodeURIComponent(h.mailer.last('password_reset', 'mia@example.com')!.link.split('#token=')[1]!.split('&')[0]!)
    const wrong = third.body.code === '000001' ? '000002' : '000001'
    for (let turn = 0; turn < 5; turn++) expect((await confirm({ token: last, password, code: wrong })).status).toBeGreaterThanOrEqual(400)
    expect((await confirm({ token: last, password, code: third.body.code })).status).toBe(404)
    expect((await admin(`SELECT payload FROM "OutboxEvent" WHERE type = 'user.code_tries_ended'`)).map((row: any) => [row.payload.userId, row.payload.link])).toEqual([[mia.id, 'PASSWORD']])
    // The code stands nowhere: not in the audit, a receipt or an event.
    for (const table of ['IdempotencyReceipt', 'AuditLog', 'OutboxEvent', 'PasswordReset']) {
      const [row] = await admin(`SELECT count(*)::int AS n FROM "${table}" t WHERE t::text LIKE '%"' || $1 || '"%'`, [third.body.code])
      expect(row!.n, table).toBe(0)
    }
  })
})
