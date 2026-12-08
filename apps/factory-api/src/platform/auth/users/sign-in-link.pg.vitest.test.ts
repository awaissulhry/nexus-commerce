import { afterAll, beforeAll, describe, expect, it } from 'vitest'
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
}, 60_000)

afterAll(async () => {
  await h?.close()
})

describe('mail can go', () => {
  it('needs a fresh code, then mails a 72-hour link: never in the answer', async () => {
    const asked = await linkFor(ada.id)
    expect(asked.status).toBe(403)
    expect(asked.body.error.issues).toEqual([{ path: 'stepUp', message: 'Required.' }])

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
