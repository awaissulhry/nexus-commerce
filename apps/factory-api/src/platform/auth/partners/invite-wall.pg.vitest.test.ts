import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bothOf } from '@nexus/factory-domain/core/errors'
import { PARTNER_WORDS } from '@nexus/factory-domain/auth/partners/rules'
import { newId } from '@nexus/factory-domain/core/ids'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../portal/service'
import { freshGuard, inWorld, mailedCode, portalBrowser, portalWorld, type PortalWorld } from '../portal/testing/portal'
import { addTenant, addUser, Browser, enrolTotp, startHarness, stepUp, type Harness, type TestTenant } from '../sessions/testing/harness'

/**
 * The brand wall (Owner rule 2026-11-16: "one brand must not be able to see anything related to any other brand"; B-TH-007, then its
 * last gap): a brand's portal admin who invites a colleague cannot tell an address held by another organisation, or by the office,
 * from a free one: the same answer, the same row in the list, the same seat, and the same answers to send again, withdraw, invite
 * again and expiry. For a held address no mail goes and nothing of the holder's account changes; the office reads the real reason on the
 * person, and hears it when it invites the address itself. With the app's real routes and sign-ins. Made-up names and
 * addresses only. Run with `node scripts/factory/run-pg-tests.mjs platform/auth/partners/invite-wall`.
 */

const SLUG = 'invite-wall'
let h: Harness
let tenant: TestTenant
let world: PortalWorld
let owner: Browser
let ownerSecret = ''
let ownerEmail = ''
let alphaAdmin: Browser
const ADMIN = 'ada.admin@brand-alpha.example'
const BETA_PERSON = 'berta.becker@brand-beta.example'
const betaParty = newId()

async function asOwner(url: string, body: Record<string, unknown>) {
  await stepUp(h, owner, ownerSecret)
  return owner.post(url, body)
}

beforeAll(async () => {
  h = await startHarness('invite_wall')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  freshGuard(h)
  tenant = await addTenant(h, SLUG, 2)
  world = await portalWorld(h, tenant)
  const ownerUser = await addUser(h, tenant, { email: 'owner@invite-wall.example', role: 'owner' })
  ownerEmail = ownerUser.email
  owner = new Browser(h.app)
  await owner.signIn(SLUG, ownerUser.email, ownerUser.password)
  ownerSecret = await enrolTotp(h, owner)
  // Brand Beta: another customer of the factory, with a person who has an account in its portal.
  await inWorld(h, world, async (client) => {
    await client.party.create({ data: { id: betaParty, code: 'IW-BETA', kind: 'ORGANISATION', legalName: 'Brand Beta GmbH', tradeName: 'Brand Beta', roles: ['CUSTOMER', 'BRAND'] }, select: { id: true } })
    await client.portalSettings.create({ data: { id: betaParty, partyId: betaParty, portalOn: true }, select: { id: true } })
    await client.user.create({ data: { id: newId(), email: BETA_PERSON, displayName: 'Berta Becker', status: 'ACTIVE', audience: 'PARTNER', partyId: betaParty, partnerKind: 'CUSTOMER', locale: 'en' }, select: { id: true } })
  })
  // Brand Alpha's admin: invited by the office, signed in, the terms taken, a fresh portal step-up.
  const invited = await asOwner(`/partners/${world.partyId}/people`, { companyId: world.companyId, email: ADMIN, displayName: 'Ada Admin', roleKey: 'customer-admin' })
  expect(invited.status, JSON.stringify(invited.body)).toBe(200)
  alphaAdmin = await portalBrowser(h)
  expect((await alphaAdmin.post('/portal/signin/start', { tenant: SLUG, company: 'C1', email: ADMIN })).status).toBe(200)
  await h.auth.settled()
  expect((await alphaAdmin.post('/portal/signin/code', { tenant: SLUG, company: 'C1', email: ADMIN, code: mailedCode(h, ADMIN)!.code })).status).toBe(200)
  const terms = await alphaAdmin.get('/portal/terms?locale=en')
  expect((await alphaAdmin.post('/portal/first-visit', { noticeId: terms.body.notice.id, noticeLocale: terms.body.notice.locale, sha256: terms.body.notice.sha256 })).status).toBe(200)
}, 120_000)

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

async function portalStepUp(): Promise<void> {
  h.clock.advance(61_000)
  expect((await alphaAdmin.post('/portal/step-up/start')).status).toBe(200)
  const proved = await alphaAdmin.post('/portal/step-up', { code: mailedCode(h, ADMIN, 'auth.portal_step_up')!.code })
  expect(proved.status, JSON.stringify(proved.body)).toBe(200)
}

describe('B-TH-007 portal invitations never reveal another organisation (T04)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  /** A row or an answer without what differs between any two people: ids, name and address. */
  const plain = (value: Record<string, unknown>) => {
    const { id: _id, userId: _userId, displayName: _name, email: _email, ...rest } = value
    return rest
  }
  const FREE = 'fred@brand-alpha.example'
  const held = () => [BETA_PERSON, ownerEmail]
  const list = async () => (await alphaAdmin.get('/portal/colleagues')).body as { people: Record<string, any>[]; seats: { taken: number } }
  const rowOf = async (email: string) => (await list()).people.find((person) => person.email === email)!
  const mailsTo = (email: string) => h.ses.mails.filter((mail) => mail.to.includes(email)).length
  const holders = async () => (await h.db.admin.query('SELECT * FROM "User" WHERE "tenantId" = $1 AND email = ANY($2) ORDER BY id', [tenant.id, held()])).rows.map(({ lastSignInAt: _at, ...row }) => row)

  it('a free address, Brand Beta’s person and an office person: the same answer, row, seat and acts; no mail to a held address, its holder unchanged', async () => {
    const before = await holders()
    expect(before).toHaveLength(2)
    const mailed = held().map(mailsTo)
    const answers: unknown[] = []
    const seats: number[] = [(await list()).seats.taken]
    await portalStepUp()
    for (const email of [FREE, ...held()]) {
      const invited = await alphaAdmin.post('/portal/colleagues', { email, displayName: `P ${email}`, roleKey: 'customer-viewer' })
      expect(invited.status, JSON.stringify(invited.body)).toBe(200)
      expect(invited.body.invitation.email).toBe(email)
      answers.push({ delivery: invited.body.delivery, keys: Object.keys(invited.body), invitation: plain(invited.body.invitation) })
      seats.push((await list()).seats.taken)
    }
    await h.auth.settled()
    expect(answers[1]).toEqual(answers[0])
    expect(answers[2]).toEqual(answers[0])
    expect(seats.map((taken) => taken - seats[0]!)).toEqual([0, 1, 2, 3])
    const rows = [await rowOf(FREE), await rowOf(BETA_PERSON), await rowOf(ownerEmail)]
    expect(rows[0]).toMatchObject({ status: 'INVITED', roleKey: 'customer-viewer' })
    expect(plain(rows[1]!)).toEqual(plain(rows[0]!))
    expect(plain(rows[2]!)).toEqual(plain(rows[0]!))
    const everything = JSON.stringify(await list())
    for (const word of ['held', 'Beta', 'OTHER_ORGANISATION', 'OFFICE']) expect(everything).not.toContain(word)
    expect(mailsTo(FREE)).toBe(1)
    expect(held().map(mailsTo)).toEqual(mailed)

    // Send again, change the role, withdraw, act on one withdrawn, invite again: step by step the same.
    // A withdrawn person leaves the list: the next act goes to the row as last read.
    const last = new Map<string, Record<string, any>>()
    const act = async (email: string, work: (row: Record<string, any>) => Promise<{ status: number; body: any }>) => {
      const answer = await work((await rowOf(email)) ?? last.get(email)!)
      const { invitation, error, ...rest } = answer.body ?? {}
      const row = await rowOf(email)
      if (row) last.set(email, row)
      return { status: answer.status, rest: plain(rest), invitation: invitation ? plain(invitation) : null, message: error?.message ?? null, row: row ? plain(row) : null }
    }
    const steps: ((row: Record<string, any>) => Promise<{ status: number; body: any }>)[] = [
      (row) => alphaAdmin.post(`/portal/colleagues/${row.id}/invitation`, { version: row.version }),
      (row) => alphaAdmin.post('/portal/colleagues', { email: row.email, displayName: row.displayName, roleKey: 'customer-buyer' }),
      (row) => alphaAdmin.post(`/portal/colleagues/${row.id}/suspend`, { version: row.version }),
      (row) => alphaAdmin.post(`/portal/colleagues/${row.id}/invitation/revoke`, { version: row.version }),
      (row) => alphaAdmin.post(`/portal/colleagues/${row.id}/invitation`, { version: row.version }),
      (row) => alphaAdmin.post('/portal/colleagues', { email: row.email, displayName: row.displayName, roleKey: 'customer-viewer' }),
    ]
    const statuses: number[] = []
    const listed: boolean[] = []
    await portalStepUp()
    for (const step of steps) {
      const free = await act(FREE, step)
      for (const email of held()) expect(await act(email, step)).toEqual(free)
      statuses.push(free.status)
      listed.push(free.row !== null)
    }
    expect(statuses[0]).toBe(200)
    // Invited already, and the link still opens: said in the same words for all three (their role is changed in the list).
    expect(statuses[1]).toBe(409)
    expect(statuses[3]).toBe(200)
    expect(listed[2]).toBe(true)
    expect(listed[3]).toBe(false) // withdrawn: gone from the list, for a held address as for a free one
    expect(listed[5]).toBe(true)
    expect(statuses[4]).toBeGreaterThanOrEqual(400)
    expect(statuses[5]).toBe(200)
    await h.auth.settled()
    expect(held().map(mailsTo)).toEqual(mailed)
    expect(await holders()).toEqual(before)
  })

  it('the office reads the real reason on the person; nobody signs in as them; once the address is free the invitation goes', async () => {
    const people = (await owner.get(`/partners/${world.partyId}`)).body.people as Record<string, any>[]
    const reason = (email: string) => people.find((person) => person.email === email)!.heldBy
    expect([reason(FREE), reason(BETA_PERSON), reason(ownerEmail)]).toEqual([null, 'OTHER_ORGANISATION', 'OFFICE'])
    const beta = people.find((person) => person.email === BETA_PERSON)!
    const refused = await asOwner(`/partners/${world.partyId}/people/${beta.id}/invitation`, { companyId: world.companyId })
    expect(refused.status).toBe(409)
    expect(refused.body.error.issues).toEqual([{ path: 'email', message: PARTNER_WORDS.otherOrganisation, words: bothOf(PARTNER_WORDS.otherOrganisation) }])
    // Brand Beta's person leaves that address (erased, or another address): it is free.
    await h.db.admin.query('UPDATE "User" SET email = $1 WHERE "tenantId" = $2 AND email = $3', ['berta.new@brand-beta.example', tenant.id, BETA_PERSON])
    const free = ((await owner.get(`/partners/${world.partyId}`)).body.people as Record<string, any>[]).find((person) => person.id === beta.id)!
    expect(free.heldBy).toBe('FREE')
    const mailed = mailsTo(BETA_PERSON)
    const sent = await asOwner(`/partners/${world.partyId}/people/${beta.id}/invitation`, { companyId: world.companyId })
    expect(sent.status, JSON.stringify(sent.body)).toBe(200)
    expect(mailsTo(BETA_PERSON)).toBe(mailed + 1)
    expect((await h.db.admin.query('SELECT email, "askedEmail", status::text AS status FROM "User" WHERE id = $1', [beta.id])).rows).toEqual([{ email: BETA_PERSON, askedEmail: null, status: 'INVITED' }])
    // Back as it was for the next tests: the person withdrawn, the address Brand Beta's again.
    await h.db.admin.query('UPDATE "User" SET email = $1 WHERE id = $2', ['was.berta@brand-alpha.example', beta.id])
    await h.db.admin.query('UPDATE "User" SET email = $1 WHERE "tenantId" = $2 AND email = $3', [BETA_PERSON, tenant.id, 'berta.new@brand-beta.example'])
  })

  it('the office, inviting the same addresses to Brand Alpha’s portal, reads the real reason', async () => {
    const other = await asOwner(`/partners/${world.partyId}/people`, { companyId: world.companyId, email: BETA_PERSON, displayName: 'Someone', roleKey: 'customer-viewer' })
    expect(other.status, JSON.stringify(other.body)).toBe(409)
    expect(other.body.error.issues).toEqual([{ path: 'email', message: PARTNER_WORDS.otherOrganisation, words: bothOf(PARTNER_WORDS.otherOrganisation) }])
    const office = await asOwner(`/partners/${world.partyId}/people`, { companyId: world.companyId, email: ownerEmail, displayName: 'Someone', roleKey: 'customer-viewer' })
    expect(office.status, JSON.stringify(office.body)).toBe(409)
    expect(office.body.error.issues).toEqual([{ path: 'email', message: PARTNER_WORDS.officeAddress, words: bothOf(PARTNER_WORDS.officeAddress) }])
  })

  it('a colleague of Brand Alpha’s own is still invited from the portal (the wall refuses nothing else)', async () => {
    await portalStepUp()
    const invited = await alphaAdmin.post('/portal/colleagues', { email: 'carl@brand-alpha.example', displayName: 'Carl', roleKey: 'customer-viewer' })
    expect(invited.status, JSON.stringify(invited.body)).toBe(200)
  })
})
