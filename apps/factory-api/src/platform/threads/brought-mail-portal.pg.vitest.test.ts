import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { callerFor } from '../../core/command'
import { ourEmptyDrafts } from '../../modules/sales/portal-ordering/empty-drafts'
import { SLOW_TEST_TIMEOUT_MS } from '../../testing/timeouts'
import { useAbuseGuard } from '../abuse/guard'
import { usePortalOptions } from '../auth/portal/service'
import { freshGuard } from '../auth/portal/testing/portal'
import { startHarness, type Browser, type Harness } from '../auth/sessions/testing/harness'
import { inTenant, partnerWorld, signIn, type PartnerWorld, type Person } from '../search/partner/testing/world'
import { putWordsIn } from './brought-mail'
import { deleteOfficeMessage } from './chat/deletions'
import { readThread } from './threads'

/**
 * A mail that the office put into a chat by hand, read by the people of the customer: real portal sign-ins and the partner role's row-level security, every
 * base seed in one namespace. SEED-SO-0001 is P1's; customer B is the seeds' P3 with a buyer of its own. Every name is made up.
 */

type Json = Record<string, any>
let h: Harness
let world: PartnerWorld
let buyer: Browser
let buyerB: Browser
const NS = 'brought-portal'
const WORDS = 'Made-up: fifteen jackets, as we said on the phone.'
const PEOPLE = { sales: newId(), designer: newId() }
const seeded = { so1: '', p3: '', contact: newId(), message: '' }

const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const office = (actorId: string, permissions: readonly string[]) =>
  callerFor(h.database, { audience: 'office', tenantId: world.tenantId, actorId, grants: [{ permissions: permissions as Permission[], companies: 'all', sites: 'all', parties: 'all' }], requestId: newId() })
const READER = ['home.view', 'threads.read', 'threads.post', 'files.read', 'parties.view']
const asSales = () => office(PEOPLE.sales, [...READER, 'orders.view'])
const asDesigner = () => office(PEOPLE.designer, [...READER, 'orders.view.own'])
const put = (caller = asSales(), text = WORDS) => putWordsIn(caller, { type: 'SalesOrder', id: seeded.so1 }, { text, contactId: seeded.contact, at: new Date().toISOString() })
const portalPage = (browser: Browser) => browser.get(`/portal/threads/SalesOrder/${seeded.so1}`)
const lastLine = async (browser: Browser) => JSON.stringify((await browser.get('/portal/chat/conversations?tab=ORDERS&limit=50')).body.rows.find((row: Json) => row.key.recordId === seeded.so1) ?? null)

beforeAll(async () => {
  h = await startHarness('brought_portal')
  h.clock.set(new Date())
  freshGuard(h)
  world = await partnerWorld(h, NS)
  seeded.p3 = seedUuid(NS, 'party:P3')
  seeded.so1 = (await admin<{ id: string }>(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND number = 'SEED-SO-0001'`, [world.tenantId]))[0]!.id
  const personB: Person = { id: newId(), email: `buyer.b.${NS}@example.com`, name: 'Bea Buyer' }
  await admin(
    `WITH turned AS (UPDATE "PortalSettings" SET "portalOn" = true WHERE "tenantId" = $2 AND "partyId" = $1 RETURNING id)
     INSERT INTO "PortalSettings" (id, "tenantId", "partyId", "portalOn", "createdAt", "updatedAt") SELECT $1, $2, $1, true, now(), now() WHERE NOT EXISTS (SELECT 1 FROM turned)`,
    [seeded.p3, world.tenantId],
  )
  await inTenant(h, world, async (client) => {
    for (const [name, id] of Object.entries(PEOPLE)) await client.user.create({ data: { id, email: `office.${name}.${NS}@example.com`, displayName: `Made-up ${name}`, status: 'ACTIVE', audience: 'OFFICE', locale: 'en' }, select: { id: true } })
    await client.partyContact.create({ data: { id: seeded.contact, partyId: world.p1, name: 'Carla Contact', email: `carla.${NS}@buyer-one.example.com` } })
    await client.user.create({ data: { id: personB.id, email: personB.email, displayName: personB.name, status: 'ACTIVE', audience: 'PARTNER', partyId: seeded.p3, partnerKind: 'CUSTOMER', locale: 'en' }, select: { id: true } })
    const role = await client.role.findFirstOrThrow({ where: { audience: 'PARTNER', key: 'customer-buyer' }, select: { id: true } })
    await client.roleAssignment.create({ data: { id: newId(), userId: personB.id, roleId: role.id, allCompanies: true, partyIds: [seeded.p3], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
  })
  await admin(`INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason) VALUES ($1, $2, 'SalesOrder', $3, $4, 'CHOSE')`, [newId(), world.tenantId, seeded.so1, PEOPLE.designer])
  buyer = await signIn(h, world, world.people.buyer)
  buyerB = await signIn(h, world, personB)
}, 600_000)
beforeEach(() => freshGuard(h))
afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('a mail put in by hand, on the customer’s side', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the customer reads it as the words of their own contact, by e-mail, put in by the factory; never who', async () => {
    seeded.message = (await put()).messageId
    const page = await portalPage(buyer)
    expect(page.status).toBe(200)
    const message = page.body.messages.find((one: Json) => one.id === seeded.message)
    expect(message).toMatchObject({ channel: 'EMAIL', body: WORDS, byHand: true })
    expect(JSON.stringify(message)).toContain('Carla Contact')
    for (const never of ['broughtBy', PEOPLE.sales, 'Made-up sales']) expect(JSON.stringify(page.body)).not.toContain(never)
    expect(await lastLine(buyer)).toContain('fifteen jackets')
  })

  it('the office’s page says when nobody of the customer can sign in: no login that runs, or the portal is off for them', async () => {
    const page = () => readThread(asSales(), { type: 'SalesOrder', id: seeded.so1 }, { limit: 50 })
    expect(await page()).not.toHaveProperty('noPortal')
    await admin(`UPDATE "PortalSettings" SET "portalOn" = false WHERE "tenantId" = $1 AND "partyId" = $2`, [world.tenantId, world.p1])
    expect(await page()).toMatchObject({ noPortal: true })
    await admin(`UPDATE "PortalSettings" SET "portalOn" = true WHERE "tenantId" = $1 AND "partyId" = $2`, [world.tenantId, world.p1])
    expect(await page()).not.toHaveProperty('noPortal')
  })

  it('another customer sees nothing of it', async () => {
    expect((await portalPage(buyerB)).status).toBe(404)
    expect(await lastLine(buyerB)).toBe('null')
  })

  it('a designer of the office who does not write to this customer puts nothing in', async () => {
    await expect(put(asDesigner(), 'Made-up: not mine to bring.')).rejects.toMatchObject({ code: expect.stringMatching(/forbidden|conflict|not_found/) })
    expect(await admin(`SELECT id FROM "Message" WHERE "bodyText" = 'Made-up: not mine to bring.'`)).toEqual([])
  })

  it('taken out again it is gone from the customer’s page and list, for they deleted nothing; the office keeps the line', async () => {
    const counted = async () => (await buyer.get(`/portal/chat/threads/SalesOrder/${seeded.so1}/info`)).body.messageCount as number
    const before = await counted()
    expect(before).toBeGreaterThan(0)
    await deleteOfficeMessage(asSales(), seeded.message, 'EVERYONE')
    expect(await counted()).toBe(before - 1)
    expect(((await portalPage(buyer)).body.messages as Json[]).map((one) => one.id)).not.toContain(seeded.message)
    expect(await lastLine(buyer)).not.toContain('fifteen jackets')
    expect(await lastLine(buyer)).not.toContain(seeded.message)
    const office = await readThread(asSales(), { type: 'SalesOrder', id: seeded.so1 }, { limit: 50 })
    expect(office.messages.find((one) => one.id === seeded.message)).toMatchObject({ body: '', deleted: { at: expect.any(String) } })
  })

  it('a draft that the office began and that held only such a mail is empty again once it is taken out: the customer reads nothing of it', async () => {
    const companyId = (await admin<{ companyId: string }>(`SELECT "companyId" FROM "SalesOrder" WHERE id = $1`, [seeded.so1]))[0]!.companyId
    const maker = office(PEOPLE.sales, [...READER, 'orders.view', 'orders.manage'])
    const draft = newId()
    await inTenant(h, world, async (client) => client.portalOrderRequest.create({ data: { id: draft, companyId, partyId: world.p1, source: 'PICKER', currency: 'EUR', createdAt: h.clock.now(), updatedAt: h.clock.now(), createdById: PEOPLE.sales, lastEditedById: PEOPLE.sales, lastEditedAt: h.clock.now() }, select: { id: true } }))
    const reads = async () => JSON.stringify((await buyer.get('/portal/chat/conversations?tab=ALL&limit=50')).body).includes(draft)
    const hidden = () => inTenant(h, world, async (client) => (await ourEmptyDrafts(client, world.p1, [draft])).has(draft))
    expect([await hidden(), await reads()]).toEqual([true, false])
    const put = await putWordsIn(maker, { type: 'PortalOrderRequest', id: draft }, { text: 'Made-up: twenty vests before Easter.', contactId: seeded.contact, at: new Date().toISOString() })
    expect([await hidden(), await reads()]).toEqual([false, true])
    await deleteOfficeMessage(maker, put.messageId, 'EVERYONE')
    expect([await hidden(), await reads()]).toEqual([true, false])
  })

  it('a group of theirs: the row they get back when they change it says nothing of a mail that was taken out', async () => {
    const group = (await buyer.send('POST', '/portal/chat/groups', { name: 'Made-up Gloves', people: [world.people.viewer.id] })).body.group.key.recordId as string
    expect((await buyer.send('POST', `/portal/threads/ChatGroup/${group}/messages`, { body: 'Made-up: a first word.' })).status).toBe(201)
    const maker = office(PEOPLE.sales, [...READER, 'orders.view', 'threads.groups.manage'])
    const mail = await putWordsIn(maker, { type: 'ChatGroup', id: group }, { text: 'Made-up: a mail for the group.', contactId: seeded.contact, at: new Date(Date.now() + 1000).toISOString() })
    await deleteOfficeMessage(maker, mail.messageId, 'EVERYONE')
    const renamed = await buyer.send('PATCH', `/portal/chat/groups/${group}`, { name: 'Made-up Mittens', version: 1 })
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200)
    expect(renamed.body.row.last).toMatchObject({ excerpt: 'Made-up: a first word.', kind: 'TEXT' })
  })
})
