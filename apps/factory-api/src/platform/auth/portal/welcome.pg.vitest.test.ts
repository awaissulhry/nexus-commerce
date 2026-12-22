import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Prisma } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { addTenant, addUser, Browser, enrolTotp, startHarness, stepUp, type Harness, type TestTenant } from '../sessions/testing/harness'
import { PORTAL_COOKIE } from './cookies'
import { usePortalOptions } from './service'
import { addPartner, askCode, freshGuard, inWorld, mailedCode, portalBrowser, portalWorld, PORTAL_PASSWORD, startByLink, type PortalWorld } from './testing/portal'

/**
 * The first visit by the invitation's own link on the local stack: reading it uses nothing, Start uses it once and does everything in one
 * command (the invitation accepted, the roles, the yes to the terms, the session); a refusal by the factory's own switches uses nothing —
 * neither this link nor a code by e-mail; a stopped, replaced, used or ended link opens nothing; brand B's link never opens brand A.
 */

let h: Harness
let tenant: TestTenant
let alpha: PortalWorld
let beta: PortalWorld
let owner: Browser
let ownerSecret: string
const SLUG = 'welcome-a'
const admin = async (text: string, values: unknown[] = []) => (await h.db.admin.query(text, values)).rows as Record<string, any>[]
const tokenOf = (link: string) => decodeURIComponent(link.split('#token=')[1]!)

beforeAll(async () => {
  h = await startHarness('portal_welcome')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  tenant = await addTenant(h, SLUG)
  alpha = await portalWorld(h, tenant)
  beta = await portalWorld(h, tenant)
  const account = await addUser(h, tenant, { email: 'owner@welcome-a.example.com', role: 'owner' })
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

/** Invites a person of a world's party and answers the link and the person. */
async function invited(world: PortalWorld, name: string, body: Record<string, unknown> = {}) {
  await stepUp(h, owner, ownerSecret)
  const answer = await owner.post(`/partners/${world.partyId}/people`, { email: `${name}@${world === alpha ? 'alpha' : 'beta'}.example.com`, displayName: `${name} Esempio`, roleKey: 'customer-admin', ...body })
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  return { link: answer.body.link as string, token: tokenOf(answer.body.link), ...(answer.body.invitation as { userId: string; version: number; id: string }) }
}
const portal = async (world: PortalWorld, on: boolean) => {
  await stepUp(h, owner, ownerSecret)
  const { version } = (await owner.get(`/partners/${world.partyId}`)).body.settings
  expect((await owner.post(`/partners/${world.partyId}/settings`, { portalOn: on, version })).status).toBe(200)
}

describe('the invitation’s own link', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('is read without being used; Start uses it once, in one command: the person ACTIVE with their roles, the yes to the terms, a session with rights', async () => {
    const one = await invited(alpha, 'paolo')
    const reader = await portalBrowser(h)
    for (let look = 0; look < 3; look++) {
      const page = await reader.post('/portal/invitation/preview', { token: one.token, locale: 'en' })
      expect(page.status, JSON.stringify(page.body)).toBe(200)
      expect(page.body).toMatchObject({ organisation: 'Brand Alpha', person: { displayName: 'paolo Esempio', email: 'paolo@alpha.example.com' }, problem: null, terms: { locale: 'en' } })
    }
    expect((await admin(`SELECT "acceptedAt" FROM "Invitation" WHERE id = $1`, [one.id]))[0]!.acceptedAt).toBeNull()
    // Without the CSRF double submit nothing is pressed: a program that posts the address by itself gets nowhere.
    const terms = (await reader.post('/portal/invitation/preview', { token: one.token, locale: 'en' })).body.terms
    expect((await reader.post('/portal/invitation/accept', { token: one.token, terms: { noticeId: terms.noticeId, noticeLocale: 'en', sha256: terms.sha256 } }, { csrf: false })).status).toBe(403)

    const browser = await portalBrowser(h)
    const started = await startByLink(browser, one.token)
    expect(started.status, JSON.stringify(started.body)).toBe(200)
    expect(started.body).toMatchObject({ status: 'signed_in', user: { email: 'paolo@alpha.example.com' }, party: { name: 'Brand Alpha' }, termsDue: false })
    expect(browser.cookies.has(PORTAL_COOKIE)).toBe(true)
    const me = await browser.get('/portal/me')
    expect(me.body).toMatchObject({ termsDue: false, party: { id: alpha.partyId } })
    expect(me.body.permissions).toContain('portal.colleagues.manage')
    const [person] = await admin(`SELECT status::text AS status FROM "User" WHERE id = $1`, [one.userId])
    expect(person).toEqual({ status: 'ACTIVE' })
    expect((await admin(`SELECT count(*)::int AS n FROM "PartnerNoticeAck" WHERE "userId" = $1`, [one.userId]))[0]!.n).toBe(1)

    // Used: nobody opens it a second time, and it says nothing of why.
    const again = await startByLink(await portalBrowser(h), one.token)
    expect(again.status).toBe(404)
    expect(again.body.error.message).toBe('This link does not work any more.')
  })

  /**
   * Presses that have all read the person before one of them may write: the person's row is held until each of them waits for it, then
   * `change` is written and the row is let go. Without it only chance decides which press reads first.
   */
  async function heldTogether<T>(userId: string, presses: readonly (() => Promise<T>)[], change?: Prisma.UserUpdateInput): Promise<T[]> {
    let locked!: () => void
    const holding = new Promise<void>((resolve) => (locked = resolve))
    let release!: () => void
    const released = new Promise<void>((resolve) => (release = resolve))
    const holder = h.database.withScope({ audience: 'office', tenantId: tenant.id, actorId: newId() }, (client) =>
      client.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT 1 FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`
          locked()
          await released
          if (change) await tx.user.update({ where: { id: userId }, data: change, select: { id: true } })
        },
        { timeout: 30_000 },
      ),
    )
    await Promise.race([holding, holder])
    const answers = Promise.all(presses.map((press) => press()))
    answers.catch(() => undefined)
    try {
      const waiting = async () => (await admin(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`))[0]!.n as number
      await expect.poll(waiting, { timeout: 20_000, interval: 25 }).toBe(presses.length)
    } finally {
      release()
      await holder
    }
    return answers
  }

  it('two presses in the same moment: exactly one comes in, the other hears that the link is used', async () => {
    const one = await invited(alpha, 'twice')
    const [a, b] = await Promise.all([portalBrowser(h), portalBrowser(h)])
    const answers = await heldTogether(one.userId, [() => startByLink(a, one.token), () => startByLink(b, one.token)])
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 404])
    expect(answers.find((answer) => answer.status === 404)!.body.error.message).toBe('This link does not work any more.')
    expect((await admin(`SELECT count(*)::int AS n FROM "Session" WHERE "userId" = $1`, [one.userId]))[0]!.n).toBe(1)
  })

  it('the office changes the person in the moment of the press: a 409, the link is not used and works at the next press', async () => {
    const one = await invited(alpha, 'renamed')
    const browser = await portalBrowser(h)
    const [answer] = await heldTogether(one.userId, [() => startByLink(browser, one.token)], { displayName: 'Renamed Esempio', version: { increment: 1 } })
    expect(answer!.status).toBe(409)
    expect((await admin(`SELECT "acceptedAt" FROM "Invitation" WHERE id = $1`, [one.id]))[0]!.acceptedAt).toBeNull()
    expect((await startByLink(browser, one.token)).status).toBe(200)
  })

  it('refused while the portal is off: said in the page, nothing is used, the same link works when it is on again', async () => {
    const one = await invited(alpha, 'early')
    await portal(alpha, false)
    const browser = await portalBrowser(h)
    expect((await browser.post('/portal/invitation/preview', { token: one.token })).body.problem).toBe('PORTAL_OFF')
    const refused = await startByLink(browser, one.token)
    expect(refused.status).toBe(403)
    expect(refused.body.error.issues[0].path).toBe('access/PORTAL_OFF')
    const [row] = await admin(`SELECT i."acceptedAt", u.status::text AS status FROM "Invitation" i JOIN "User" u ON u.id = i."userId" WHERE i.id = $1`, [one.id])
    expect(row).toEqual({ acceptedAt: null, status: 'INVITED' })
    await portal(alpha, true)
    expect((await startByLink(browser, one.token)).status).toBe(200)
  })

  it('another text of the terms than the one in force: a 409, the link stays', async () => {
    const one = await invited(alpha, 'reader')
    const browser = await portalBrowser(h)
    const terms = (await browser.post('/portal/invitation/preview', { token: one.token, locale: 'en' })).body.terms
    const wrong = await browser.post('/portal/invitation/accept', { token: one.token, terms: { noticeId: terms.noticeId, noticeLocale: 'en', sha256: 'a'.repeat(64) }, password: PORTAL_PASSWORD })
    expect(wrong.status).toBe(409)
    expect((await startByLink(browser, one.token)).status).toBe(200)
  })

  it('stopped, replaced by a new one, or past its 7 days: dead, the same words for each', async () => {
    const stopped = await invited(alpha, 'stopped')
    await stepUp(h, owner, ownerSecret)
    expect((await owner.post(`/partners/${alpha.partyId}/people/${stopped.userId}/invitation/revoke`, { version: stopped.version })).status).toBe(200)
    // A new link for a person whose link was stopped before they ever came in.
    await stepUp(h, owner, ownerSecret)
    const fresh = await owner.post(`/partners/${alpha.partyId}/people/${stopped.userId}/invitation`, {})
    expect(fresh.status, JSON.stringify(fresh.body)).toBe(200)
    await stepUp(h, owner, ownerSecret)
    const newer = await owner.post(`/partners/${alpha.partyId}/people/${stopped.userId}/invitation`, {})
    const words: string[] = []
    for (const token of [stopped.token, tokenOf(fresh.body.link), 'pi1.garbage', stopped.token.replace('pi1.', 'pl1.')]) {
      freshGuard(h)
      const dead = await startByLink(await portalBrowser(h), token)
      expect(dead.status).toBe(404)
      words.push(dead.body.error.message)
    }
    expect(new Set(words).size).toBe(1)
    h.clock.advance(7 * 24 * 60 * 60_000 + 1_000)
    freshGuard(h)
    expect((await startByLink(await portalBrowser(h), tokenOf(newer.body.link))).status).toBe(404)
    // The office's own session ended meanwhile (its longest length): it signs in again for the tests below.
    owner = new Browser(h.app)
    const account = await addUser(h, tenant, { email: `owner-${newId().slice(-6)}@welcome-a.example.com`, role: 'owner' })
    await owner.signIn(SLUG, account.email, account.password)
    ownerSecret = await enrolTotp(h, owner)
  })

  it('brand B’s link opens brand B and never brand A, whatever ids are written into it; the token stands in no table', async () => {
    const mine = await invited(beta, 'bianca')
    const theirs = await invited(alpha, 'anna')
    const [, tenantId, company, , secret] = mine.token.split('.')
    // Brand B's secret with brand A's person: nothing.
    expect((await startByLink(await portalBrowser(h), `pi1.${tenantId}.${company}.${theirs.userId}.${secret}`)).status).toBe(404)
    const browser = await portalBrowser(h)
    expect((await startByLink(browser, mine.token)).body.party.id).toBe(beta.partyId)
    const me = JSON.stringify((await browser.get('/portal/colleagues')).body)
    expect(me).toContain('bianca')
    expect(me).not.toContain('anna@alpha')
    for (const table of ['AuditLog', 'IdempotencyReceipt', 'Invitation', 'OutboxEvent', 'SecurityEvent', 'EmailOutbound', 'Session']) {
      expect((await admin(`SELECT count(*)::int AS n FROM "${table}" t WHERE t::text LIKE $1`, [`%${secret}%`]))[0]!.n, table).toBe(0)
    }
  })

  it('a person who used the portal before and is invited again: with mail the office gets no link (it goes to them alone)', async () => {
    const one = await invited(alpha, 'back')
    expect((await startByLink(await portalBrowser(h), one.token)).status).toBe(200)
    await stepUp(h, owner, ownerSecret)
    const version = (await admin(`SELECT version FROM "User" WHERE id = $1`, [one.userId]))[0]!.version
    expect((await owner.post(`/partners/${alpha.partyId}/people/${one.userId}/deactivate`, { version })).status).toBe(200)
    await stepUp(h, owner, ownerSecret)
    const again = await owner.post(`/partners/${alpha.partyId}/people`, { email: 'back@alpha.example.com', displayName: 'back Esempio', roleKey: 'customer-buyer' })
    expect(again.body.delivery).toBe('sent')
    expect(again.body.link).toBeUndefined()
    expect(again.body.invitation.userId).toBe(one.userId)
  })
})

describe('an invitation and the portal switch', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('opens the portal of an organisation where nobody was in; one closed with people in it only when it is said', async () => {
    const gamma = await portalWorld(h, tenant, { portalOn: false })
    await stepUp(h, owner, ownerSecret)
    const first = await owner.post(`/partners/${gamma.partyId}/people`, { email: 'gino@gamma.example.com', displayName: 'Gino', roleKey: 'customer-admin' })
    expect(first.status, JSON.stringify(first.body)).toBe(200)
    expect((await owner.get(`/partners/${gamma.partyId}`)).body.settings.portalOn).toBe(true)
    await addPartner(h, gamma, 'inside@gamma.example.com')
    await portal(gamma, false)
    await stepUp(h, owner, ownerSecret)
    const body = { email: 'gaia@gamma.example.com', displayName: 'Gaia', roleKey: 'customer-buyer' }
    const unsaid = await owner.post(`/partners/${gamma.partyId}/people`, body)
    expect(unsaid.status).toBe(409)
    expect(unsaid.body.error.issues[0].path).toBe('portal/off')
    expect((await owner.post(`/partners/${gamma.partyId}/people`, { ...body, openPortal: true })).status).toBe(200)
  })
})

describe('a code by e-mail that is refused', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('is not used up: the same code signs in once the office opened the portal', async () => {
    await addPartner(h, beta, 'waits@beta.example.com')
    await portal(beta, false)
    const browser = await portalBrowser(h)
    await askCode(h, browser, SLUG, 'waits@beta.example.com')
    const { code } = mailedCode(h, 'waits@beta.example.com')!
    const send = () => browser.post('/portal/signin/code', { tenant: SLUG, email: 'waits@beta.example.com', code })
    const refused = await send()
    expect(refused.status).toBe(403)
    expect(refused.body.error.issues[0].path).toBe('access/PORTAL_OFF')
    await inWorld(h, beta, (client) => client.portalSettings.update({ where: { id: beta.partyId }, data: { portalOn: true }, select: { id: true } }))
    expect((await send()).status).toBe(200)
    // And then it is used, once.
    expect((await send()).status).toBe(401)
  })
})
