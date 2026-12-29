import { PARTNER_WORDS } from '@nexus/factory-domain/auth/partners/rules'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../portal/service'
import { addPartner, freshGuard, inWorld, portalBrowser, portalWorld, startByLink, type PortalWorld } from '../portal/testing/portal'
import { addTenant, addUser, Browser, enrolTotp, startHarness, stepUp, type Harness, type TestTenant } from '../sessions/testing/harness'
import { HAND_LINK_WORDS } from './office'

/**
 * Glitch hunt C1–C3 (2026-12-07; partners/hand-link.ts): a portal with no mail (an own server before its mail: the tenant
 * has no ready sending identity). The office gives an invited person the invitation's own link, and a person who joined a
 * one-time sign-in link, by hand, after a fresh code; the sign-in page makes no code
 * that could never arrive (so the hand link stays live) and says mail is off; "Confirm it's you" answers 503 in words,
 * never a 500. Made-up names and example.com only. The harness clock starts at the real time and only moves forward.
 */

let h: Harness
let tenant: TestTenant
let world: PortalWorld
let tannery: PortalWorld
let owner: Browser
let ownerSecret: string
const SLUG = 'mail-off-a'
const admin = async (text: string, values: unknown[] = []) => (await h.db.admin.query(text, values)).rows as Record<string, any>[]
const tokenOf = (link: string) => decodeURIComponent(link.split('#token=')[1]!)
const mailOff = () => h.db.admin.query(`UPDATE "EmailIdentity" SET "isDefault" = false WHERE "tenantId" = $1`, [tenant.id])
const mailOn = () => h.db.admin.query(`UPDATE "EmailIdentity" SET "isDefault" = true WHERE "tenantId" = $1`, [tenant.id])
/** The sign-in link by hand is for the people of a supplier: a customer's get a link for a new password (portal/password-link.ts). */
const linkFor = (userId: string, key?: string, of: PortalWorld = tannery) => owner.post(`/partners/${of.partyId}/people/${userId}/sign-in-link`, {}, key ? { headers: { 'idempotency-key': key } } : undefined)

async function useLink(link: string) {
  const browser = await portalBrowser(h)
  const answer = await browser.post('/portal/signin/link', { token: tokenOf(link) })
  return { browser, answer }
}

/** The invitation's own link: read, its terms said yes to, Start. */
const start = async (link: string) => {
  const browser = await portalBrowser(h)
  return { browser, answer: await startByLink(browser, tokenOf(link)) }
}

beforeAll(async () => {
  h = await startHarness('portal_mail_off')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  tenant = await addTenant(h, SLUG)
  world = await portalWorld(h, tenant)
  tannery = await portalWorld(h, tenant, { supplier: true })
  const account = await addUser(h, tenant, { email: 'owner@mail-off-a.example.com', role: 'owner' })
  owner = new Browser(h.app)
  await owner.signIn(SLUG, account.email, account.password)
  ownerSecret = await enrolTotp(h, owner)
}, 120_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('the office gives a portal sign-in link by hand while no mail can go', () => {
  it('needs a fresh code first', async () => {
    const ada = await addPartner(h, tannery, 'ada@tannery.example.com')
    await mailOff()
    try {
      const asked = await linkFor(ada)
      expect(asked.status).toBe(403)
      expect(asked.body.error.issues).toMatchObject([{ path: 'stepUp', message: 'Required.' }])
    } finally {
      await mailOn()
    }
  })

  it('an invitation answers its own link ONCE; Start signs the person in and accepts the invitation; a repeat never shows it; never stored', async () => {
    await mailOff()
    try {
      await stepUp(h, owner, ownerSecret)
      const mails = h.ses.mails.length
      const key = `invite-by-hand-${Date.now()}`
      const body = { email: 'bea@brand-alpha.example.com', displayName: 'Bea Esempio', roleKey: 'customer-buyer', companyId: world.companyId }
      const invited = await owner.post(`/partners/${world.partyId}/people`, body, { headers: { 'idempotency-key': key } })
      expect(invited.status, JSON.stringify(invited.body)).toBe(200)
      expect(invited.body.delivery).toBe('link')
      expect(invited.body.link).toMatch(/^http:\/\/localhost:3200\/p\/welcome#token=pi1\./)
      expect(h.ses.mails.length).toBe(mails)

      const repeat = await owner.post(`/partners/${world.partyId}/people`, body, { headers: { 'idempotency-key': key } })
      expect(repeat.body.delivery).toBe('link_given')
      expect(repeat.body.link).toBeUndefined()

      const token = tokenOf(invited.body.link)
      const secret = token.split('.').pop()!
      for (const table of ['AuditLog', 'IdempotencyReceipt', 'Invitation', 'PortalSignInCode', 'OutboxEvent', 'SecurityEvent']) {
        expect((await admin(`SELECT count(*)::int AS n FROM "${table}" t WHERE t::text LIKE $1`, [`%${secret}%`]))[0]!.n, table).toBe(0)
      }
      const preview = await (await portalBrowser(h)).post('/portal/invitation/preview', { token })
      expect(preview.status).toBe(200)
      expect(preview.body.person.email).toBe('bea@brand-alpha.example.com')
      const used = await start(invited.body.link)
      expect(used.answer.status, JSON.stringify(used.answer.body)).toBe(200)
      expect(used.answer.body.status).toBe('signed_in')
      const person = await inWorld(h, world, (client) => client.user.findFirstOrThrow({ where: { email: 'bea@brand-alpha.example.com' }, select: { status: true } }))
      expect(person.status).toBe('ACTIVE')
      expect((await start(invited.body.link)).answer.status).toBe(404)
    } finally {
      await mailOn()
    }
  })

  it('"the invitation again" answers a new link; the older one stops', async () => {
    await mailOff()
    try {
      await stepUp(h, owner, ownerSecret)
      const invited = await owner.post(`/partners/${world.partyId}/people`, { email: 'cleo@brand-alpha.example.com', displayName: 'Cleo Esempio', roleKey: 'customer-buyer', companyId: world.companyId })
      expect(invited.body.delivery).toBe('link')
      const again = await owner.post(`/partners/${world.partyId}/people/${invited.body.invitation.userId}/invitation`, { companyId: world.companyId })
      expect(again.status, JSON.stringify(again.body)).toBe(200)
      expect(again.body.delivery).toBe('link')
      expect((await start(invited.body.link)).answer.status).toBe(404)
      expect((await start(again.body.link)).answer.status).toBe(200)
    } finally {
      await mailOn()
    }
  })

  it('a second invitation to an address that has one is said, and stops nothing; "invite anew" takes its place; one that ran out asks nothing', async () => {
    await mailOff()
    try {
      await stepUp(h, owner, ownerSecret)
      const url = `/partners/${world.partyId}/people`
      const body = { email: 'dora@brand-alpha.example.com', displayName: 'Dora Esempio', roleKey: 'customer-buyer', companyId: world.companyId }
      const first = await owner.post(url, body)
      expect(first.status, JSON.stringify(first.body)).toBe(200)
      // Another person of the office, another role, the same address in other letters.
      const second = await owner.post(url, { ...body, email: 'Dora@Brand-Alpha.example.com', roleKey: 'customer-viewer' })
      expect(second.status).toBe(409)
      expect(second.body.error.issues.map((issue: { path: string }) => issue.path)).toEqual(['refusal/STILL_INVITED', 'email'])
      expect(second.body.error.message).toBe(PARTNER_WORDS.stillInvited)
      const role = async () => (((await owner.get(`/partners/${world.partyId}`)).body.people as Record<string, any>[]).find((person) => person.email === body.email)!).roleKey
      expect(await role()).toBe('customer-buyer')
      // The first link was not stopped (asked in the table: opening it would use it).
      expect(await admin('SELECT count(*)::int AS n FROM "Invitation" WHERE id = $1 AND "revokedAt" IS NULL AND "acceptedAt" IS NULL', [first.body.invitation.id])).toEqual([{ n: 1 }])
      // Known and wanted: the new one takes its place.
      const anew = await owner.post(url, { ...body, roleKey: 'customer-viewer', replace: true })
      expect(anew.status, JSON.stringify(anew.body)).toBe(200)
      expect(anew.body.invitation.userId).toBe(first.body.invitation.userId)
      expect(await role()).toBe('customer-viewer')
      expect((await start(first.body.link)).answer.status).toBe(404)
      // Its time is over: nothing is stopped by a new one, so nothing is asked.
      await admin('UPDATE "Invitation" SET "expiresAt" = $2 WHERE "userId" = $1 AND "revokedAt" IS NULL', [first.body.invitation.userId, h.clock.now()])
      const later = await owner.post(url, body)
      expect(later.status, JSON.stringify(later.body)).toBe(200)
    } finally {
      await mailOn()
    }
  })

  it('a person who joined gets a link on its own; the sign-in page then makes no code, so the link stays live', async () => {
    const dino = await addPartner(h, tannery, 'dino@tannery.example.com')
    await mailOff()
    try {
      await stepUp(h, owner, ownerSecret)
      const given = await linkFor(dino)
      expect(given.status, JSON.stringify(given.body)).toBe(200)
      expect(given.body).toEqual({ userId: dino, expiresAt: expect.any(String), delivery: 'link', link: expect.stringMatching(/\/p\/signin\/continue#token=/) })

      const codes = (await admin(`SELECT count(*)::int AS n FROM "PortalSignInCode" WHERE "userId" = $1`, [dino]))[0]!.n
      const page = await portalBrowser(h)
      const start = await page.post('/portal/signin/start', { tenant: SLUG, email: 'dino@tannery.example.com' })
      expect(start.status).toBe(200)
      expect(start.body.status).toBe('sent')
      await h.auth.settled()
      expect((await admin(`SELECT count(*)::int AS n FROM "PortalSignInCode" WHERE "userId" = $1`, [dino]))[0]!.n).toBe(codes)
      expect((await useLink(given.body.link)).answer.status).toBe(200)
    } finally {
      await mailOn()
    }
  })

  it('never for a customer\'s person, with a password or without one: the office opens no such account as it stands', async () => {
    const lia = await addPartner(h, world, 'lia@brand-alpha.example.com')
    const iris = await addPartner(h, world, 'iris@brand-alpha.example.com', { status: 'INVITED' })
    await mailOff()
    try {
      await stepUp(h, owner, ownerSecret)
      const refused = await linkFor(lia, undefined, world)
      expect(refused.status).toBe(409)
      expect(JSON.stringify(refused.body)).toContain(HAND_LINK_WORDS.customers)
      expect((await linkFor(iris, undefined, world)).status).toBe(409)
      expect((await owner.post(`/partners/${world.partyId}/people/${lia}/password-link`, {})).body.link).toMatch(/\/p\/welcome#token=pr1\./)
    } finally {
      await mailOn()
    }
  })

  it('refused while mail works (they ask for a code), and for a paused person', async () => {
    const ezio = await addPartner(h, tannery, 'ezio@tannery.example.com')
    await stepUp(h, owner, ownerSecret)
    const works = await linkFor(ezio)
    expect(works.status).toBe(409)
    expect(JSON.stringify(works.body)).toContain(HAND_LINK_WORDS.mailWorks)

    const paused = await addPartner(h, tannery, 'fede@tannery.example.com', { status: 'SUSPENDED' })
    await mailOff()
    try {
      const refused = await linkFor(paused)
      expect(refused.status).toBe(409)
      expect(JSON.stringify(refused.body)).toContain(HAND_LINK_WORDS.notNow)
    } finally {
      await mailOn()
    }
  })
})

describe('the portal says mail is off', () => {
  it('the sign-in page head and the office Portal access read say whether mail can go', async () => {
    const head = (await (await portalBrowser(h)).get(`/branding/portal-sign-in?tenant=${SLUG}`)).body.head
    expect(head.mailReady).toBe(true)
    expect((await owner.get(`/partners/${world.partyId}`)).body.mailReady).toBe(true)
    await mailOff()
    try {
      expect((await (await portalBrowser(h)).get(`/branding/portal-sign-in?tenant=${SLUG}`)).body.head.mailReady).toBe(false)
      expect((await owner.get(`/partners/${world.partyId}`)).body.mailReady).toBe(false)
    } finally {
      await mailOn()
    }
  })

  it('"Confirm it\'s you" answers 503 in words, never a 500, and makes no code', async () => {
    const gino = await addPartner(h, tannery, 'gino@tannery.example.com')
    await mailOff()
    try {
      await stepUp(h, owner, ownerSecret)
      const { browser, answer } = await useLink((await linkFor(gino)).body.link)
      expect(answer.status).toBe(200)
      const terms = await browser.get('/portal/terms?locale=en')
      expect((await browser.post('/portal/first-visit', { noticeId: terms.body.notice.id, noticeLocale: terms.body.notice.locale, sha256: terms.body.notice.sha256 })).status).toBe(200)
      const start = await browser.post('/portal/step-up/start')
      expect(start.status).toBe(503)
      expect(start.body.error.code).toBe('not_ready')
      // In the person's language (a partner person is Italian unless set otherwise).
      expect(start.body.error.message).toContain('questo portale non può ancora inviare e-mail')
      expect((await admin(`SELECT count(*)::int AS n FROM "PortalSignInCode" WHERE "userId" = $1 AND purpose = 'STEP_UP'`, [gino]))[0]!.n).toBe(0)
    } finally {
      await mailOn()
    }
  })
})
