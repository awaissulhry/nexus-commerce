import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { callerFor } from '../../../core/command'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, portalBrowser, portalWorld, startByLink, type PortalWorld } from '../../../platform/auth/portal/testing/portal'
import { addTenant, addUser, Browser, enrolTotp, startHarness, stepUp, type Harness, type TestTenant, type TestUser } from '../../../platform/auth/sessions/testing/harness'
import { fanOut } from '../../../platform/notifications/fan-out'
import { systemContext } from '../../../platform/outbox/system'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'

/**
 * A new customer from one window on the local stack: the party, the person who orders and their login in ONE command or nothing; the short
 * code the server finds; a fresh code only for a login; what a login misses, said before; the look while typing, which never tells a brand's
 * own data to somebody who may not see it; the link that opens the new brand and no other; Undo until somebody came in.
 */

let h: Harness
let tenant: TestTenant
let world: PortalWorld
let sales: Browser
let salesUser: TestUser
let secret: string
const SLUG = 'new-customer-a'
const admin = async (text: string, values: unknown[] = []) => (await h.db.admin.query(text, values)).rows as Record<string, any>[]
const tokenOf = (link: string) => decodeURIComponent(link.split('#token=')[1]!)
const parties = async () => (await admin(`SELECT count(*)::int AS n FROM "Party" WHERE "tenantId" = $1`, [tenant.id]))[0]!.n as number

/** An office person with a made-up role of these permissions, for every company or for some. */
async function clerkOf(name: string, permissions: string[], companyIds: string[] = []): Promise<{ browser: Browser; secret: string }> {
  const user = await addUser(h, tenant, { email: `clerk-${name}@new-customer-a.example.com` })
  await h.database.withScope({ audience: 'office', tenantId: tenant.id, actorId: user.id }, async (client) => {
    const roleId = newId()
    await client.role.create({ data: { id: roleId, key: `t-clerk-${name}`, name: `Clerk ${name} (made up)`, audience: 'OFFICE', permissions, grains: [] }, select: { id: true } })
    await client.roleAssignment.create({ data: { id: newId(), userId: user.id, roleId, allCompanies: companyIds.length === 0, companyIds, validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
  })
  const browser = new Browser(h.app)
  await browser.signIn(SLUG, user.email, user.password)
  return { browser, secret: await enrolTotp(h, browser) }
}

async function person(role: string, name = role): Promise<{ browser: Browser; user: TestUser; secret: string }> {
  const user = await addUser(h, tenant, { email: `${name}@new-customer-a.example.com`, role })
  const browser = new Browser(h.app)
  await browser.signIn(SLUG, user.email, user.password)
  return { browser, user, secret: await enrolTotp(h, browser) }
}

beforeAll(async () => {
  h = await startHarness('new_customer')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  tenant = await addTenant(h, SLUG)
  world = await portalWorld(h, tenant)
  ;({ browser: sales, user: salesUser, secret } = await person('sales'))
}, 120_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

const slugOf = (name: string) => name.toLowerCase().replace(/[^a-z]+/g, '-')
const brand = (name: string, over: Record<string, unknown> = {}) => ({
  type: 'BRAND',
  name,
  country: 'IT',
  person: { name: 'Paolo Prova', email: `paolo@${slugOf(name)}.example.com`, phone: '+39 333 555 0100', language: 'it' },
  login: {},
  ...over,
})

describe('one press', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('makes the brand, its contact, the open portal, the person as their admin and the link; the link opens that brand', async () => {
    // No fresh code yet: a login asks one, and nothing is written.
    h.clock.advance(6 * 60_000)
    const before = await parties()
    const early = await sales.post('/parties/new-customer', brand('Seed Moto'))
    expect(early.status).toBe(403)
    expect(early.body.error.issues).toMatchObject([{ path: 'stepUp', message: 'Required.' }])
    expect(await parties()).toBe(before)

    await stepUp(h, sales, secret)
    const headers = { 'idempotency-key': 'new-customer-one-press-1' }
    const made = await sales.post('/parties/new-customer', brand('Seed Moto'), { headers })
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    expect(made.body).toMatchObject({ party: { code: 'SEED-MOTO', name: 'Seed Moto', version: 1 }, login: { displayName: 'Paolo Prova', email: 'paolo@seed-moto.example.com', delivery: 'sent', version: 1 } })
    expect(made.body.login.link).toMatch(/\/p\/welcome#token=pi1\./)
    const partyId = made.body.party.id as string
    const party = (await sales.get(`/parties/${partyId}`)).body.party
    expect(party).toMatchObject({ roles: ['CUSTOMER', 'BRAND'], status: 'ACTIVE', kind: 'ORGANISATION', contacts: [expect.objectContaining({ name: 'Paolo Prova', roles: ['ORDERS'], phone: '+39 333 555 0100' })] })
    const portal = (await sales.get(`/partners/${partyId}`)).body
    expect(portal).toMatchObject({ settings: { portalOn: true }, people: [expect.objectContaining({ displayName: 'Paolo Prova', roleKey: 'customer-admin', status: 'INVITED' })] })

    // The same press again (a lost answer): the same brand, never the link again.
    const repeat = await sales.post('/parties/new-customer', brand('Seed Moto'), { headers })
    expect(repeat.body.party.id).toBe(partyId)
    expect(repeat.body.login.link).toBeUndefined()
    expect(repeat.body.login.delivery).toBe('already_sent')
    const secretPart = tokenOf(made.body.login.link).split('.').pop()!
    for (const table of ['AuditLog', 'IdempotencyReceipt', 'Invitation', 'OutboxEvent']) expect((await admin(`SELECT count(*)::int AS n FROM "${table}" t WHERE t::text LIKE $1`, [`%${secretPart}%`]))[0]!.n, table).toBe(0)

    const browser = await portalBrowser(h)
    const started = await startByLink(browser, tokenOf(made.body.login.link))
    expect(started.body, JSON.stringify(started.body)).toMatchObject({ status: 'signed_in', party: { id: partyId, name: 'Seed Moto' } })

    // The maker of the link hears of the first visit, once, by the bell.
    const [event] = await admin(`SELECT id, type, payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'partner_user.signed_in' AND payload->>'partyId' = $2`, [tenant.id, partyId])
    expect(await fanOut(callerFor(h.database, systemContext(tenant.id, 'new-customer-fan')), { eventId: event!.id, type: event!.type, payload: event!.payload } as never)).toBe(1)
    const [bell] = await admin(`SELECT "userId", "messageKey", params, "recordId" FROM "Notification" WHERE "tenantId" = $1 AND "eventId" = $2`, [tenant.id, event!.id])
    expect(bell).toMatchObject({ userId: salesUser.id, recordId: partyId, params: expect.objectContaining({ title: 'Paolo Prova' }) })
    expect(bell!.messageKey).toMatch(/^notifications\.partners\.cameIn/)
  })

  it('without a login: no code is asked, no portal, no person; a taken short code gets the next number', async () => {
    h.clock.advance(6 * 60_000)
    const { login: _login, ...plain } = brand('Seed Moto', { person: { name: 'Pia Prova', phone: '+39 333 555 0101', language: 'en' } })
    const made = await sales.post('/parties/new-customer', plain)
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    expect(made.body).toMatchObject({ party: { code: 'SEED-MOTO-2' }, login: null })
    expect((await admin(`SELECT count(*)::int AS n FROM "PortalSettings" WHERE id = $1`, [made.body.party.id]))[0]!.n).toBe(0)
    const rider = await sales.post('/parties/new-customer', { type: 'RIDER', name: 'Rita Esempio', country: 'DE' })
    expect((await sales.get(`/parties/${rider.body.party.id}`)).body.party).toMatchObject({ kind: 'PERSON', roles: ['CUSTOMER'] })
  })

  it('all or nothing: an address that is a login already, or a login without an e-mail, writes no party', async () => {
    await stepUp(h, sales, secret)
    const before = await parties()
    const taken = await sales.post('/parties/new-customer', brand('Seed Volta', { person: { name: 'Somebody', email: 'paolo@seed-moto.example.com', language: 'it' } }))
    expect(taken.status).toBe(409)
    expect(taken.body.error.issues[0].path).toBe('email')
    const nameless = await sales.post('/parties/new-customer', brand('Seed Volta', { person: { name: 'Somebody', language: 'it' } }))
    expect(nameless.status).toBe(400)
    expect(nameless.body.error.issues.map((issue: { path: string }) => issue.path)).toEqual(['body/person/email'])
    expect(await parties()).toBe(before)
  })
})

describe('who may, and two at once', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a person who may make customers but give no logins makes the brand alone', async () => {
    const { browser: clerk, secret: clerkSecret } = await clerkOf('brands', ['parties.view', 'parties.manage'])
    await stepUp(h, clerk, clerkSecret)
    const before = await parties()
    expect((await clerk.post('/parties/new-customer', brand('Seed Clerk'))).status).toBe(403)
    expect(await parties()).toBe(before)
    const { login: _login, ...plain } = brand('Seed Clerk')
    expect((await clerk.post('/parties/new-customer', plain)).status).toBe(201)
  })

  it('a role of one company makes customers of that company', async () => {
    const { browser: clerk, secret: clerkSecret } = await clerkOf('one', ['parties.view', 'parties.manage', 'partners.view', 'partners.invite', 'partners.manage'], [world.companyId])
    await stepUp(h, clerk, clerkSecret)
    const made = await clerk.post('/parties/new-customer', brand('Seed One'))
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    expect(await admin(`SELECT "companyId" FROM "Party" WHERE id = $1`, [made.body.party.id])).toEqual([{ companyId: world.companyId }])
  })

  it('two people give the same address a login at the same moment: one brand has it, the other press writes nothing', async () => {
    const both = { name: 'Paolo Prova', email: 'paolo@seed-both.example.com', language: 'it' }
    await stepUp(h, sales, secret)
    const before = await parties()
    const answers = await Promise.all([sales.post('/parties/new-customer', brand('Seed Both A', { person: both })), sales.post('/parties/new-customer', brand('Seed Both B', { person: both }))])
    expect(answers.map((answer) => answer.status).sort()).toEqual([201, 409])
    expect(await parties()).toBe(before + 1)
  })
})

describe('before and while typing', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('says what a login misses and whom to ask; while the rules are missing only the brand is made', async () => {
    const early = await addTenant(h, 'new-customer-b')
    const owner = await addUser(h, early, { email: 'otto.owner@new-customer-b.example.com', role: 'owner' })
    const user = await addUser(h, early, { email: 'sam.sales@new-customer-b.example.com', role: 'sales' })
    const browser = new Browser(h.app)
    await browser.signIn('new-customer-b', user.email, user.password)
    const code = await enrolTotp(h, browser)
    const ready = await browser.get('/parties/new-customer/ready')
    expect(ready.status, JSON.stringify(ready.body)).toBe(200)
    expect(ready.body).toMatchObject({ rulesPublished: false, mayPublish: false, mayInvite: true, ask: { id: owner.id } })
    await stepUp(h, browser, code)
    const refused = await browser.post('/parties/new-customer', brand('Seed Early'))
    expect(refused.status).toBe(409)
    expect((await admin(`SELECT count(*)::int AS n FROM "Party" WHERE "tenantId" = $1`, [early.id]))[0]!.n).toBe(0)
    const { login: _login, ...plain } = brand('Seed Early')
    expect((await browser.post('/parties/new-customer', plain)).status).toBe(201)
  })

  it('shows a customer that looks the same and an address that signs in elsewhere; a person without the right learns nothing', async () => {
    const look = await sales.post('/parties/new-customer/look', { name: 'Seed Moto', country: 'IT', email: 'paolo@seed-moto.example.com' })
    expect(look.status, JSON.stringify(look.body)).toBe(200)
    expect(look.body.parties.map((party: { name: string }) => party.name)).toContain('Seed Moto')
    expect(look.body.address).toBe('OTHER_CUSTOMER')
    expect((await sales.post('/parties/new-customer/look', { email: salesUser.email })).body.address).toBe('OFFICE')
    expect((await sales.post('/parties/new-customer/look', { name: 'Nobody Like This', email: 'free@nobody.example.com' })).body).toEqual({ parties: [], address: 'NONE' })
    // Only a name that is really alike: another customer with the same mail domain is not named, with or without a name typed.
    const names = async (body: object) => (await sales.post('/parties/new-customer/look', { country: 'IT', ...body })).body.parties.map((party: { name: string }) => party.name)
    expect(await names({ name: 'Volta Rider', email: 'vera@seed-moto.example.com' })).toEqual([])
    expect(await names({ email: 'vera@seed-moto.example.com' })).toEqual([])
    expect(await names({ name: 'Seed Motto', email: 'vera@volta.example.com' })).toContain('Seed Moto')
    const { browser: reader } = await person('read_only')
    expect((await reader.post('/parties/new-customer/look', { email: 'paolo@seed-moto.example.com' })).status).toBe(403)
    expect((await reader.post('/parties/new-customer', brand('Seed Nope'))).status).toBe(403)
    const partner = await portalBrowser(h)
    expect((await partner.post('/parties/new-customer/look', { email: 'paolo@seed-moto.example.com' })).status).toBe(401)
  })
})

describe('Undo', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('stops the link, closes the portal and archives the brand; nothing is deleted; and forward again', async () => {
    await stepUp(h, sales, secret)
    const made = await sales.post('/parties/new-customer', brand('Seed Undo'))
    const partyId = made.body.party.id as string
    const undone = await sales.post(`/parties/${partyId}/new-customer/undo`, { version: made.body.party.version })
    expect(undone.status, JSON.stringify(undone.body)).toBe(200)
    expect(undone.body).toEqual({ party: { id: partyId, status: 'ARCHIVED' }, linksStopped: 1 })
    expect((await startByLink(await portalBrowser(h), tokenOf(made.body.login.link))).status).toBe(404)
    expect((await sales.get(`/partners/${partyId}`)).body).toMatchObject({ settings: { portalOn: false }, people: [expect.objectContaining({ status: 'DEACTIVATED' })] })
    // The brand reactivated, a new link for the same person opens the portal with it.
    const party = (await sales.get(`/parties/${partyId}`)).body.party
    expect((await sales.post(`/parties/${partyId}/reactivate`, { version: party.version })).status).toBe(200)
    await stepUp(h, sales, secret)
    const again = await sales.post(`/partners/${partyId}/people/${made.body.login.userId}/invitation`, {})
    expect(again.status, JSON.stringify(again.body)).toBe(200)
    expect((await startByLink(await portalBrowser(h), tokenOf(again.body.link))).status).toBe(200)
  })

  it('after it, or after "Stop the link", the address is free: the brand is made again with the same person; the old row takes it back when it can', async () => {
    const paolo = { name: 'Paolo Prova', email: 'paolo@seed-typo.example.com', language: 'it' }
    await stepUp(h, sales, secret)
    const typo = await sales.post('/parties/new-customer', brand('Sed Typo', { person: paolo }))
    expect((await sales.post(`/parties/${typo.body.party.id}/new-customer/undo`, { version: typo.body.party.version })).status).toBe(200)
    expect((await sales.post('/parties/new-customer/look', { name: 'Seed Typo', country: 'IT', email: paolo.email })).body.address).toBe('NONE')
    const right = await sales.post('/parties/new-customer', brand('Seed Typo', { person: paolo }))
    expect(right.status, JSON.stringify(right.body)).toBe(201)
    expect(await admin(`SELECT "partyId", email, "askedEmail", status::text AS status FROM "User" WHERE "tenantId" = $1 AND $2 IN (email, "askedEmail") ORDER BY "createdAt"`, [tenant.id, paolo.email])).toEqual([
      { partyId: typo.body.party.id, email: expect.stringMatching(/@held\.invalid$/), askedEmail: paolo.email, status: 'DEACTIVATED' },
      { partyId: right.body.party.id, email: paolo.email, askedEmail: null, status: 'INVITED' },
    ])
    // Stopped by hand: the same. Once the person came in, the address is theirs there.
    await stepUp(h, sales, secret)
    expect((await sales.post(`/partners/${right.body.party.id}/people/${right.body.login.userId}/invitation/revoke`, { version: right.body.login.version })).status).toBe(200)
    const third = await sales.post('/parties/new-customer', brand('Seed Third', { person: paolo }))
    expect(third.status, JSON.stringify(third.body)).toBe(201)
    expect((await startByLink(await portalBrowser(h), tokenOf(third.body.login.link))).status).toBe(200)
    await stepUp(h, sales, secret)
    expect((await sales.post('/parties/new-customer', brand('Seed Fourth', { person: paolo }))).status).toBe(409)
  })

  it('is for the slip just made: not after a day, and never by somebody who may not close a portal', async () => {
    await stepUp(h, sales, secret)
    const made = await sales.post('/parties/new-customer', brand('Seed Old'))
    const undo = (browser: Browser) => browser.post(`/parties/${made.body.party.id}/new-customer/undo`, { version: made.body.party.version })
    const { browser: clerk, secret: clerkSecret } = await clerkOf('undo', ['parties.view', 'parties.manage', 'partners.view', 'partners.invite'])
    await stepUp(h, clerk, clerkSecret)
    expect((await undo(clerk)).status).toBe(403)
    h.clock.advance(25 * 60 * 60_000)
    ;({ browser: sales, user: salesUser, secret } = await person('sales', 'later'))
    await stepUp(h, sales, secret)
    expect((await undo(sales)).status).toBe(409)
    expect((await sales.get(`/parties/${made.body.party.id}`)).body.party.status).toBe('ACTIVE')
  })

  it('is refused once the person came in: named, and the brand stays', async () => {
    await stepUp(h, sales, secret)
    const made = await sales.post('/parties/new-customer', brand('Seed Stays'))
    expect((await startByLink(await portalBrowser(h), tokenOf(made.body.login.link))).status).toBe(200)
    const refused = await sales.post(`/parties/${made.body.party.id}/new-customer/undo`, { version: made.body.party.version })
    expect(refused.status).toBe(409)
    expect(refused.body.error.issues[0]).toMatchObject({ path: `stands/Party/${made.body.party.id}`, label: 'Paolo Prova' })
    expect((await sales.get(`/parties/${made.body.party.id}`)).body.party.status).toBe('ACTIVE')
    expect(world.partyId).not.toBe(made.body.party.id)
  })

  it('is refused while a request of the brand stands in Incoming: named by its number', async () => {
    await stepUp(h, sales, secret)
    const made = await sales.post('/parties/new-customer', brand('Seed Asks'))
    const partyId = made.body.party.id as string
    await h.database.withScope({ audience: 'office', tenantId: tenant.id, actorId: salesUser.id }, (client) =>
      client.inquiry.create({ data: { id: newId(), companyId: world.companyId, number: 'INQ-T-0001', source: 'PHONE', receivedAt: new Date(Date.now() - 60_000), partyId, request: 'Made-up: a call, twenty jackets for the spring.' }, select: { id: true } }),
    )
    const refused = await sales.post(`/parties/${partyId}/new-customer/undo`, { version: made.body.party.version })
    expect(refused.status, JSON.stringify(refused.body)).toBe(409)
    expect(refused.body.error.issues.map((issue: { label?: string }) => issue.label)).toEqual(['INQ-T-0001'])
    expect((await sales.get(`/parties/${partyId}`)).body.party.status).toBe('ACTIVE')
  })
})
