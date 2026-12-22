import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../portal/service'
import { freshGuard, inWorld, portalBrowser, portalWorld, startByLink, type PortalWorld } from '../portal/testing/portal'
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

  it('says who asks for a new link', async () => {
    const vera = await invite(alpha.partyId, 'vera', 'customer-buyer')
    expect((await startByLink(await portalBrowser(h), tokenOf(vera.link))).status).toBe(200)
    await (await portalBrowser(h)).post('/portal/signin/ask', { tenant: SLUG, email: 'vera@people.example.com' })
    await h.auth.settled()
    const asks = await loginOf(alpha.partyId, vera.id)
    expect(asks.state).toBe('ASKS')
    expect(asks.askedAt).toBeTruthy()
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
