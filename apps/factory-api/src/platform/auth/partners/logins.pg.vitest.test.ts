import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../portal/service'
import { freshGuard, inWorld, PORTAL_PASSWORD, portalBrowser, portalWorld, startByLink, type PortalWorld } from '../portal/testing/portal'
import { addTenant, addUser, Browser, enrolTotp, startHarness, stepUp, type Harness, type TestTenant } from '../sessions/testing/harness'

/**
 * The list of logins on the local stack: every customer, also one where nobody signs in; each person in one state with the act that fits;
 * a supplier only while it has a login; nothing for who may not see logins; and nothing secret in the answer.
 */

let h: Harness
let tenant: TestTenant
let alpha: PortalWorld
let empty: string
let supplier: string
let sales: Browser
let secret: string
const SLUG = 'logins-a'
const admin = async (text: string, values: unknown[] = []) => (await h.db.admin.query(text, values)).rows as Record<string, any>[]
const tokenOf = (link: string) => decodeURIComponent(link.split('#token=')[1]!)
const read = async (browser = sales, partyId?: string) => browser.get(`/partners/logins${partyId ? `?partyId=${partyId}` : ''}`)
type Row = Record<string, any>
const brandOf = async (partyId: string): Promise<Row> => (await read()).body.brands.find((brand: Row) => brand.party.id === partyId)
const loginOf = async (partyId: string, userId: string): Promise<Row> => (await brandOf(partyId)).people.find((person: Row) => person.id === userId)

async function signedIn(role: string): Promise<{ browser: Browser; secret: string }> {
  const user = await addUser(h, tenant, { email: `${role}@logins-a.example.com`, role })
  const browser = new Browser(h.app)
  await browser.signIn(SLUG, user.email, user.password)
  return { browser, secret: await enrolTotp(h, browser) }
}
const invite = async (partyId: string, name: string, roleKey: string, extra: Record<string, unknown> = {}) => {
  await stepUp(h, sales, secret)
  const answer = await sales.post(`/partners/${partyId}/people`, { email: `${name}@people.example.com`, displayName: `${name} Esempio`, roleKey, ...extra })
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  return { id: answer.body.invitation.userId as string, link: answer.body.link as string }
}

beforeAll(async () => {
  h = await startHarness('partner_logins')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  tenant = await addTenant(h, SLUG)
  alpha = await portalWorld(h, tenant)
  empty = newId()
  supplier = newId()
  await inWorld(h, alpha, async (client) => {
    await client.party.create({ data: { id: empty, code: 'APEX', kind: 'ORGANISATION', legalName: 'Apex Example Club', roles: ['CUSTOMER'], country: 'DE' }, select: { id: true } })
    await client.partyContact.create({ data: { id: newId(), partyId: empty, name: 'Lars Esempio', email: 'lars@apex.example.com' }, select: { id: true } })
    await client.party.create({ data: { id: supplier, code: 'TAN', kind: 'ORGANISATION', legalName: 'Tannery Example', roles: ['SUPPLIER'] }, select: { id: true } })
  })
  ;({ browser: sales, secret } = await signedIn('sales'))
}, 120_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('GET /partners/logins', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('names a customer where nobody signs in with the contact to invite; a supplier only once it has a login', async () => {
    const before = await read()
    expect(before.status, JSON.stringify(before.body)).toBe(200)
    expect(before.body.brands.map((brand: Row) => brand.party.id)).not.toContain(supplier)
    expect(await brandOf(empty)).toMatchObject({ portalOn: false, people: [], contact: { name: 'Lars Esempio', email: 'lars@apex.example.com', language: 'en' }, may: { invite: true, manage: true } })
    await invite(supplier, 'tina', 'supplier-orders')
    const after = (await read()).body.brands as Row[]
    expect(after.at(-1)).toMatchObject({ party: { id: supplier }, customer: false, portalOn: true, people: [{ state: 'LINK_WAITS', way: 'INVITATION' }] })
    expect((await read(sales, supplier)).body.brands).toHaveLength(1)
  })

  it('follows one login through its states: link waits, signs in with device and place, paused by whom, ends soon, link stopped, taken away', async () => {
    const paolo = await invite(alpha.partyId, 'paolo', 'customer-admin')
    expect(await loginOf(alpha.partyId, paolo.id)).toMatchObject({ state: 'LINK_WAITS', since: null, last: null, link: { kind: 'INVITATION', by: 'sales' }, way: 'INVITATION', admin: true, seesPrices: true })
    expect((await startByLink(await portalBrowser(h), tokenOf(paolo.link))).status).toBe(200)
    const inside = await loginOf(alpha.partyId, paolo.id)
    // With mail the person gets their own code: no link by hand any more.
    expect(inside).toMatchObject({ state: 'SIGNS_IN', link: null, way: null })
    expect(inside.since).toBeTruthy()
    expect(inside.last.at).toBeTruthy()

    await stepUp(h, sales, secret)
    expect((await sales.post(`/partners/${alpha.partyId}/people/${paolo.id}/suspend`, { version: inside.version })).status).toBe(200)
    const paused = await loginOf(alpha.partyId, paolo.id)
    expect(paused).toMatchObject({ state: 'PAUSED', paused: { by: 'sales' } })
    expect((await sales.post(`/partners/${alpha.partyId}/people/${paolo.id}/reactivate`, { version: paused.version })).status).toBe(200)
    const again = await loginOf(alpha.partyId, paolo.id)
    const until = new Date(h.clock.now().getTime() + 5 * 86_400_000).toISOString()
    expect((await sales.send('PATCH', `/partners/${alpha.partyId}/people/${paolo.id}`, { accessUntil: until, version: again.version })).status).toBe(200)
    const ending = await loginOf(alpha.partyId, paolo.id)
    expect(ending).toMatchObject({ state: 'ENDS_SOON', accessUntil: until })
    expect((await sales.post(`/partners/${alpha.partyId}/people/${paolo.id}/deactivate`, { version: ending.version })).status).toBe(200)
    expect(await loginOf(alpha.partyId, paolo.id)).toBeUndefined()

    const nora = await invite(alpha.partyId, 'nora', 'customer-buyer')
    const waiting = await loginOf(alpha.partyId, nora.id)
    expect((await sales.post(`/partners/${alpha.partyId}/people/${nora.id}/invitation/revoke`, { version: waiting.version })).status).toBe(200)
    expect(await loginOf(alpha.partyId, nora.id)).toMatchObject({ state: 'NO_LINK', way: 'INVITATION' })
  })

  it('while the portal terms are not published: says so before anybody types, with who may publish them; nothing once they are', async () => {
    expect((await read()).body).toMatchObject({ rulesMissing: [] })
    expect((await brandOf(empty)).rulesMissingAt).toBeNull()
    expect((await sales.get(`/partners/${alpha.partyId}`)).body).toMatchObject({ termsInForce: true, rulesMissing: null })
    const early = await addTenant(h, 'logins-early')
    const companyId = early.companies[0]!.id
    const owner = await addUser(h, early, { email: 'owner@logins-early.example.com', role: 'owner' })
    const clerk = await addUser(h, early, { email: 'sales@logins-early.example.com', role: 'sales' })
    const viewer = await addUser(h, early, { email: 'viewer@logins-early.example.com', role: 'read_only' })
    const as = async (user: { email: string; password: string }) => {
      const browser = new Browser(h.app)
      await browser.signIn('logins-early', user.email, user.password)
      await enrolTotp(h, browser)
      return browser
    }
    const sam = await as(clerk)
    // Nothing is made yet: the page says it all the same.
    expect((await read(sam)).body).toMatchObject({ brands: [], rulesMissing: [{ company: { id: companyId }, mayPublish: false, ask: { id: owner.id } }] })
    const made = await sam.post('/parties/new-customer', { type: 'BRAND', name: 'Seed Early', country: 'IT' })
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    const [brand] = (await read(sam, made.body.party.id)).body.brands
    expect(brand).toMatchObject({ rulesMissingAt: companyId, may: { invite: true } })
    const publisher = await as(owner)
    expect((await read(publisher)).body.rulesMissing).toEqual([{ company: { id: companyId, name: expect.any(String) }, mayPublish: true, ask: null }])
    // The organisation's own page ("Invite a person") says the same, also of an organisation of every company: before the names are typed and a code is asked.
    const tab = `/partners/${made.body.party.id}`
    expect((await sam.get(tab)).body).toMatchObject({ termsInForce: false, rulesMissing: { company: { id: companyId }, mayPublish: false, ask: { id: owner.id } } })
    expect((await publisher.get(tab)).body).toMatchObject({ termsInForce: false, rulesMissing: { company: { id: companyId }, mayPublish: true, ask: null } })
    // Who gives no logins hears nothing of it.
    expect((await read(await as(viewer))).body).toMatchObject({ rulesMissing: [], brands: [{ rulesMissingAt: null }] })
  })

  it('says who asks for a new link', async () => {
    const vera = await invite(alpha.partyId, 'vera', 'customer-buyer')
    expect((await startByLink(await portalBrowser(h), tokenOf(vera.link))).status).toBe(200)
    await (await portalBrowser(h)).post('/portal/signin/ask', { tenant: SLUG, email: 'vera@people.example.com' })
    await h.auth.settled()
    const asks = await loginOf(alpha.partyId, vera.id)
    expect(asks.state).toBe('ASKS')
    expect(asks.askedAt).toBeTruthy()
  })

  it('an ask is over once the person came in again, with the password they had', async () => {
    const elio = await invite(alpha.partyId, 'elio', 'customer-buyer')
    const own = await portalBrowser(h)
    expect((await startByLink(own, tokenOf(elio.link))).status).toBe(200)
    h.clock.advance(1_000)
    await (await portalBrowser(h)).post('/portal/signin/ask', { tenant: SLUG, email: 'elio@people.example.com' })
    await h.auth.settled()
    expect((await loginOf(alpha.partyId, elio.id)).state).toBe('ASKS')
    h.clock.advance(1_000)
    expect((await own.post('/portal/signin/password', { tenant: SLUG, email: 'elio@people.example.com', password: PORTAL_PASSWORD })).status).toBe(200)
    expect(await loginOf(alpha.partyId, elio.id)).toMatchObject({ state: 'SIGNS_IN', askedAt: null })
  })

  it('says that the door is closed, not that somebody signs in, while the portal is off', async () => {
    const world = await portalWorld(h, tenant)
    const remo = await invite(world.partyId, 'remo', 'customer-buyer')
    expect((await startByLink(await portalBrowser(h), tokenOf(remo.link))).status).toBe(200)
    await stepUp(h, sales, secret)
    expect((await sales.post(`/partners/${world.partyId}/settings`, { portalOn: false, version: (await brandOf(world.partyId)).settingsVersion })).status).toBe(200)
    expect(await loginOf(world.partyId, remo.id)).toMatchObject({ state: 'DOOR_CLOSED', way: null })
  })

  it('the wall between brands: who works for one customer reads that one alone; who only reads gets no device, no place and no number', async () => {
    const beta = await portalWorld(h, tenant)
    const bruno = await invite(beta.partyId, 'bruno', 'customer-buyer')
    expect((await startByLink(await portalBrowser(h), tokenOf(bruno.link))).status).toBe(200)
    await inWorld(h, beta, (client) => client.partyContact.create({ data: { id: newId(), partyId: beta.partyId, name: 'Bruno Esempio', email: 'bruno@people.example.com', phone: '+39 333 555 0199' }, select: { id: true } }))
    const clerk = async (name: string, permissions: string[], partyIds: string[]) => {
      const user = await addUser(h, tenant, { email: `${name}@logins-a.example.com` })
      await inWorld(h, beta, async (client) => {
        const roleId = newId()
        await client.role.create({ data: { id: roleId, key: `t-logins-${name}`, name: `Logins ${name} (made up)`, audience: 'OFFICE', permissions, grains: [] }, select: { id: true } })
        await client.roleAssignment.create({ data: { id: newId(), userId: user.id, roleId, allCompanies: true, partyIds, validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
      })
      const browser = new Browser(h.app)
      await browser.signIn(SLUG, user.email, user.password)
      return browser
    }
    const limited = await clerk('limited', ['parties.view', 'partners.view', 'partners.invite', 'partners.manage'], [beta.partyId])
    const answer = await read(limited)
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    expect(answer.body.brands.map((brand: Row) => brand.party.id)).toEqual([beta.partyId])
    expect(JSON.stringify(answer.body)).not.toContain('paolo@people.example.com')
    expect((await read(limited, alpha.partyId)).status).toBe(404)
    expect(answer.body.brands[0].people[0]).toMatchObject({ id: bruno.id, phone: '+39 333 555 0199' })

    const reader = await clerk('reader', ['parties.view', 'partners.view'], [])
    const seen = (await read(reader, beta.partyId)).body.brands[0]
    expect(seen).toMatchObject({ may: { invite: false, manage: false }, people: [{ id: bruno.id, phone: null, last: { at: expect.any(String), device: null, place: null } }] })
    expect(JSON.stringify((await read(reader)).body)).not.toContain('+39 333 555 0199')
  })

  it("a supplier's first login gets our orders too, in the same press; nobody is asked once somebody gets them", async () => {
    const [mill, trims] = [newId(), newId()]
    await inWorld(h, alpha, async (client) => {
      await client.party.create({ data: { id: mill, code: 'MILL', kind: 'ORGANISATION', legalName: 'Mill Example', roles: ['SUPPLIER'] }, select: { id: true } })
      await client.party.create({ data: { id: trims, code: 'TRIMS', kind: 'ORGANISATION', legalName: 'Trims Example', roles: ['SUPPLIER'] }, select: { id: true } })
      // Somebody stands there already, for the quality papers only.
      await client.partyContact.create({ data: { id: newId(), partyId: trims, name: 'Tea Esempio', email: 'Tea@people.example.com', roles: ['QUALITY'] }, select: { id: true } })
    })
    const nobody = async (partyId: string) => (await read(sales, partyId)).body.brands[0].nobodyGetsOrders as boolean
    const contacts = (partyId: string) => admin('SELECT name, email, roles::text[] AS roles, language, version FROM "PartyContact" WHERE "partyId" = $1 ORDER BY "createdAt"', [partyId])
    expect([await nobody(mill), await nobody(trims), await nobody(alpha.partyId)]).toEqual([true, true, false])

    // Not asked for: a login only.
    await invite(mill, 'quinn', 'supplier-quality')
    expect(await contacts(mill)).toEqual([])
    await invite(mill, 'milo', 'supplier-admin', { getsOrders: true, locale: 'en' })
    expect(await contacts(mill)).toEqual([{ name: 'milo Esempio', email: 'milo@people.example.com', roles: ['ORDERS'], language: 'en', version: 1 }])
    expect(await nobody(mill)).toBe(false)

    // The contact with this address gets it beside what they have; nobody stands there twice.
    await invite(trims, 'tea', 'supplier-orders', { getsOrders: true })
    expect(await contacts(trims)).toMatchObject([{ name: 'Tea Esempio', roles: ['QUALITY', 'ORDERS'], version: 2 }])

    // The organisation also buys from us: our purchase orders alone, never the role that gets our quotes and confirmations. And who receives them by
    // Purchasing's own mark counts as somebody.
    const both = newId()
    await inWorld(h, alpha, (client) => client.party.create({ data: { id: both, code: 'BOTH', kind: 'ORGANISATION', legalName: 'Both Example', roles: ['SUPPLIER', 'CUSTOMER'] }, select: { id: true } }))
    expect(await nobody(both)).toBe(true)
    await invite(both, 'bea', 'supplier-orders', { getsOrders: true, kind: 'SUPPLIER' })
    expect(await admin('SELECT roles::text[] AS roles, receives::text[] AS receives FROM "PartyContact" WHERE "partyId" = $1', [both])).toEqual([{ roles: [], receives: ['PO'] }])
    expect(await nobody(both)).toBe(false)
    expect((await admin(`SELECT count(*)::int AS n FROM "OutboxEvent" WHERE type = 'party.contacts_changed' AND subject = ANY ($1)`, [[mill, trims, both]]))[0]!.n).toBe(3)
    // An invitation that is refused leaves no contact.
    await stepUp(h, sales, secret)
    const again = await sales.post(`/partners/${both}/people`, { email: 'milo@people.example.com', displayName: 'Milo Esempio', roleKey: 'supplier-orders', kind: 'SUPPLIER', getsOrders: true })
    expect([again.status, (await contacts(both)).length]).toEqual([409, 1])

    // A customer's person: the word is without effect.
    await invite(alpha.partyId, 'olga', 'customer-viewer', { getsOrders: true })
    expect((await contacts(alpha.partyId)).filter((row) => row.email === 'olga@people.example.com')).toEqual([])
  })

  it('is for who may see logins; another organisation asked by its id is not found; nothing secret stands in it', async () => {
    const { browser: floor } = await signedIn('warehouse')
    expect((await read(floor)).status).toBe(403)
    expect((await read(sales, newId())).status).toBe(404)
    const text = JSON.stringify((await read()).body)
    const hashes = await admin(`SELECT "tokenHash" FROM "Invitation" WHERE "tenantId" = $1`, [tenant.id])
    for (const { tokenHash } of hashes) expect(text).not.toContain(tokenHash)
    for (const part of ['pi1.', 'pr1.', '$scrypt$', 'passwordHash', 'ipHash']) expect(text).not.toContain(part)
  })
})
