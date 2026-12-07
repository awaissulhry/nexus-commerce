import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../portal/service'
import { addPartner, freshGuard, inWorld, portalBrowser, portalWorld, type PortalWorld } from '../portal/testing/portal'
import { addTenant, addUser, Browser, enrolTotp, startHarness, stepUp, type Harness, type TestTenant } from '../sessions/testing/harness'
import { HAND_LINK_WORDS } from './office'

/**
 * Glitch hunt C1–C3 (2026-12-07; partners/hand-link.ts): a portal with no mail (an own server before its mail: the tenant
 * has no ready sending identity). The office gives a portal person a one-time sign-in link by hand, after a fresh code —
 * with the invitation, with "the invitation again", or on its own for a person who joined; the sign-in page makes no code
 * that could never arrive (so the hand link stays live) and says mail is off; "Confirm it's you" answers 503 in words,
 * never a 500. Made-up names and example.com only. The harness clock starts at the real time and only moves forward.
 */

let h: Harness
let tenant: TestTenant
let world: PortalWorld
let owner: Browser
let ownerSecret: string
const SLUG = 'mail-off-a'
const admin = async (text: string, values: unknown[] = []) => (await h.db.admin.query(text, values)).rows as Record<string, any>[]
const tokenOf = (link: string) => decodeURIComponent(link.split('#token=')[1]!)
const mailOff = () => h.db.admin.query(`UPDATE "EmailIdentity" SET "isDefault" = false WHERE "tenantId" = $1`, [tenant.id])
const mailOn = () => h.db.admin.query(`UPDATE "EmailIdentity" SET "isDefault" = true WHERE "tenantId" = $1`, [tenant.id])
const linkFor = (userId: string, key?: string) => owner.post(`/partners/${world.partyId}/people/${userId}/sign-in-link`, {}, key ? { headers: { 'idempotency-key': key } } : undefined)

async function useLink(link: string) {
  const browser = await portalBrowser(h)
  const answer = await browser.post('/portal/signin/link', { token: tokenOf(link) })
  return { browser, answer }
}

beforeAll(async () => {
  h = await startHarness('portal_mail_off')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  tenant = await addTenant(h, SLUG)
  world = await portalWorld(h, tenant)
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
    const ada = await addPartner(h, world, 'ada@brand-alpha.example.com')
    await mailOff()
    try {
      const asked = await linkFor(ada)
      expect(asked.status).toBe(403)
      expect(asked.body.error.issues).toEqual([{ path: 'stepUp', message: 'Required.' }])
    } finally {
      await mailOn()
    }
  })

  it('an invitation answers the link ONCE; it signs the person in and accepts the invitation; a repeat never shows it; never stored', async () => {
    await mailOff()
    try {
      await stepUp(h, owner, ownerSecret)
      const mails = h.ses.mails.length
      const key = `invite-by-hand-${Date.now()}`
      const body = { email: 'bea@brand-alpha.example.com', displayName: 'Bea Esempio', roleKey: 'customer-buyer', companyId: world.companyId }
      const invited = await owner.post(`/partners/${world.partyId}/people`, body, { headers: { 'idempotency-key': key } })
      expect(invited.status, JSON.stringify(invited.body)).toBe(200)
      expect(invited.body.delivery).toBe('link')
      expect(invited.body.link).toMatch(/^http:\/\/localhost:3200\/p\/signin\/continue#token=/)
      expect(h.ses.mails.length).toBe(mails)

      const repeat = await owner.post(`/partners/${world.partyId}/people`, body, { headers: { 'idempotency-key': key } })
      expect(repeat.body.delivery).toBe('link_given')
      expect(repeat.body.link).toBeUndefined()

      const token = tokenOf(invited.body.link)
      const secret = token.split('.').pop()!
      for (const table of ['AuditLog', 'IdempotencyReceipt', 'PortalSignInCode', 'OutboxEvent']) {
        expect((await admin(`SELECT count(*)::int AS n FROM "${table}" t WHERE t::text LIKE $1`, [`%${secret}%`]))[0]!.n, table).toBe(0)
      }
      const audit = await admin(`SELECT after FROM "AuditLog" WHERE "tenantId" = $1 AND "recordType" = 'PortalSignInCode' AND after->>'linkGivenByHand' = 'true'`, [tenant.id])
      expect(audit.map((row) => row.after.why)).toEqual(['INVITE'])

      const preview = await (await portalBrowser(h)).post('/portal/signin/link/preview', { token })
      expect(preview.status).toBe(200)
      expect(preview.body.email).toBe('bea@brand-alpha.example.com')
      const used = await useLink(invited.body.link)
      expect(used.answer.status, JSON.stringify(used.answer.body)).toBe(200)
      expect(used.answer.body.status).toBe('signed_in')
      const person = await inWorld(h, world, (client) => client.user.findFirstOrThrow({ where: { email: 'bea@brand-alpha.example.com' }, select: { status: true } }))
      expect(person.status).toBe('ACTIVE')
      expect((await useLink(invited.body.link)).answer.status).toBe(404)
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
      expect((await useLink(invited.body.link)).answer.status).toBe(404)
      expect((await useLink(again.body.link)).answer.status).toBe(200)
    } finally {
      await mailOn()
    }
  })

  it('a person who joined gets a link on its own; the sign-in page then makes no code, so the link stays live', async () => {
    const dino = await addPartner(h, world, 'dino@brand-alpha.example.com')
    await mailOff()
    try {
      await stepUp(h, owner, ownerSecret)
      const given = await linkFor(dino)
      expect(given.status, JSON.stringify(given.body)).toBe(200)
      expect(given.body).toEqual({ userId: dino, expiresAt: expect.any(String), delivery: 'link', link: expect.stringMatching(/\/p\/signin\/continue#token=/) })

      const codes = (await admin(`SELECT count(*)::int AS n FROM "PortalSignInCode" WHERE "userId" = $1`, [dino]))[0]!.n
      const page = await portalBrowser(h)
      const start = await page.post('/portal/signin/start', { tenant: SLUG, email: 'dino@brand-alpha.example.com' })
      expect(start.status).toBe(200)
      expect(start.body.status).toBe('sent')
      await h.auth.settled()
      expect((await admin(`SELECT count(*)::int AS n FROM "PortalSignInCode" WHERE "userId" = $1`, [dino]))[0]!.n).toBe(codes)
      expect((await useLink(given.body.link)).answer.status).toBe(200)
    } finally {
      await mailOn()
    }
  })

  it('refused while mail works (they ask for a code), and for a paused person', async () => {
    const ezio = await addPartner(h, world, 'ezio@brand-alpha.example.com')
    await stepUp(h, owner, ownerSecret)
    const works = await linkFor(ezio)
    expect(works.status).toBe(409)
    expect(JSON.stringify(works.body)).toContain(HAND_LINK_WORDS.mailWorks)

    const paused = await addPartner(h, world, 'fede@brand-alpha.example.com', { status: 'SUSPENDED' })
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
    const gino = await addPartner(h, world, 'gino@brand-alpha.example.com')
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
