import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { callerFor, command } from '../../../core/command'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../../auth/portal/service'
import { freshGuard } from '../../auth/portal/testing/portal'
import { startHarness, type Browser, type Harness } from '../../auth/sessions/testing/harness'
import { inTenant, partnerWorld, signIn, type PartnerWorld, type Person } from '../../search/partner/testing/world'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { ensureThread, writeMessage } from '../threads'
import { officeChatPeople } from './people'

/**
 * owr-s1-1 step 4 (S1 THE CHAT; LF2 plan/S1-contract.md § 2 "the ONE people read"; settled 6: the People button IS this read): the
 * office's and the portal's people of a chat, on the local stack — every base seed in one namespace, real portal sign-ins, the partner
 * role's row-level security; the office through the read itself (its walls are mayOnThread, the order wall and parties.view). The
 * seeds: SEED-SO-0002 was made from SEED-RQ-0002; P1's group "Sizes and fit" was made by P1's buyer, with the owner in it. Customer B
 * is the seeds' P3 with a buyer of its own. Every name is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs platform/threads/chat/people`.
 */

let h: Harness
let world: PartnerWorld
let buyer: Browser
let buyerB: Browser
const NS = 'owr-s1-people'

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const idOf = async (table: string, number: string): Promise<string> => (await admin<{ id: string }>(`SELECT id FROM "${table}" WHERE "tenantId" = $1 AND number = $2`, [world.tenantId, number]))[0]!.id
const grant = (permissions: readonly string[], parties: Grant['parties'] = 'all'): Grant => ({ permissions: permissions as Permission[], companies: 'all', sites: 'all', parties })
const officeAs = (actorId: string, permissions: readonly string[]) => callerFor(h.database, { audience: 'office', tenantId: world.tenantId, actorId, grants: [grant(permissions)], requestId: newId() })
const READER = ['home.view', 'threads.read', 'threads.post', 'files.read', 'parties.view']
const people = (browser: Browser, type: string, id: string) => browser.get(`/portal/chat/threads/${type}/${id}/people`)

const PEOPLE = { followsOrder: { id: newId(), name: 'Made-up Order Follower' }, followsRequest: { id: newId(), name: 'Made-up Request Follower' }, designer: { id: newId(), name: 'Made-up Designer' } }
const seeded = { so2: '', so3: '', rq2: '', sizes: '', p3: '', buyerId: '', viewerId: '' }

beforeAll(async () => {
  h = await startHarness('owr_s1_chat_people')
  h.clock.set(new Date())
  freshGuard(h)
  world = await partnerWorld(h, NS)
  seeded.p3 = seedUuid(NS, 'party:P3')
  seeded.so2 = await idOf('SalesOrder', 'SEED-SO-0002')
  seeded.so3 = await idOf('SalesOrder', 'SEED-SO-0003')
  seeded.rq2 = await idOf('PortalOrderRequest', 'SEED-RQ-0002')
  seeded.sizes = (await admin<{ id: string }>(`SELECT id FROM "ChatGroup" WHERE "tenantId" = $1 AND name = 'Sizes and fit'`, [world.tenantId]))[0]!.id
  seeded.buyerId = world.people.buyer.id
  seeded.viewerId = world.people.viewer.id
  await inTenant(h, world, async (client) => {
    for (const person of Object.values(PEOPLE)) await client.user.create({ data: { id: person.id, email: `${person.id.slice(-8)}.${NS}@example.com`, displayName: person.name, status: 'ACTIVE', audience: 'OFFICE', locale: 'en' }, select: { id: true } })
    // SEED-SO-0002's portal person: P1's viewer (an open OrderPortalPerson row of the order).
    await client.orderPortalPerson.create({ data: { id: newId(), recordType: 'SalesOrder', recordId: seeded.so2, partyId: world.p1, userId: seeded.viewerId, addedById: world.officeId }, select: { id: true } })
  })
  // The order's follower and its request's follower (office people), written as the follow rows are.
  await admin(`INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason) VALUES ($1, $2, 'SalesOrder', $3, $4, 'CHOSE'), ($5, $2, 'PortalOrderRequest', $6, $7, 'CHOSE')`, [newId(), world.tenantId, seeded.so2, PEOPLE.followsOrder.id, newId(), seeded.rq2, PEOPLE.followsRequest.id])
  // Customer B (P3): its portal on and a buyer of its own.
  const personB: Person = { id: newId(), email: `buyer.b.${NS}@example.com`, name: 'Bea Buyer' }
  await admin(
    `WITH turned AS (UPDATE "PortalSettings" SET "portalOn" = true WHERE "tenantId" = $2 AND "partyId" = $1 RETURNING id)
     INSERT INTO "PortalSettings" (id, "tenantId", "partyId", "portalOn", "createdAt", "updatedAt") SELECT $1, $2, $1, true, now(), now() WHERE NOT EXISTS (SELECT 1 FROM turned)`,
    [seeded.p3, world.tenantId],
  )
  await inTenant(h, world, async (client) => {
    await client.user.create({ data: { id: personB.id, email: personB.email, displayName: personB.name, status: 'ACTIVE', audience: 'PARTNER', partyId: seeded.p3, partnerKind: 'CUSTOMER', locale: 'en' }, select: { id: true } })
    const role = await client.role.findFirstOrThrow({ where: { audience: 'PARTNER', key: 'customer-buyer' }, select: { id: true } })
    await client.roleAssignment.create({ data: { id: newId(), userId: personB.id, roleId: role.id, allCompanies: true, partyIds: [seeded.p3], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
  })
  buyer = await signIn(h, world, world.people.buyer)
  buyerB = await signIn(h, world, personB)
}, 600_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('the ONE people read', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('an order\'s people = its followers + its request\'s followers + its portal people', async () => {
    const answer = await officeChatPeople(officeAs(world.officeId, [...READER, 'orders.view', 'threads.groups.manage']), { type: 'SalesOrder', id: seeded.so2 })
    expect(answer).toMatchObject({ kind: 'ORDER', everybody: false, may: { addPeople: true } })
    const ids = answer.people.map((person) => person.userId)
    expect(ids).toEqual(expect.arrayContaining([PEOPLE.followsOrder.id, PEOPLE.followsRequest.id, seeded.viewerId]))
    const viewer = answer.people.find((person) => person.userId === seeded.viewerId)!
    expect(viewer).toMatchObject({ side: 'CUSTOMER', hidden: false, mentionable: true, mayTakeOut: true, madeIt: false })
    expect(typeof viewer.company).toBe('string')
    expect(answer.people.find((person) => person.userId === PEOPLE.followsOrder.id)).toMatchObject({ side: 'FACTORY', name: PEOPLE.followsOrder.name, hidden: false })
    // The sent order it came from is there to read: its own people alone, and nobody is added there or taken out.
    const ofRequest = await officeChatPeople(officeAs(world.officeId, [...READER, 'orders.view', 'threads.groups.manage']), { type: 'PortalOrderRequest', id: seeded.rq2 })
    expect(ofRequest.people.map((person) => [person.userId, person.mayTakeOut])).toEqual([[PEOPLE.followsRequest.id, false]])
    expect(ofRequest.may.addPeople).toBe(false)
  })

  it('PORTAL: a factory person not in the pool is hidden, has no id, is not mentionable; given to the customer, named', async () => {
    const before = await people(buyer, 'SalesOrder', seeded.so2)
    expect(before.status, JSON.stringify(before.body)).toBe(200)
    const factory = (before.body.people as Json[]).filter((person) => person.side === 'FACTORY')
    expect(factory.length).toBeGreaterThanOrEqual(2)
    for (const person of factory) expect(person).toMatchObject({ userId: null, name: null, hidden: true, mentionable: false, mayTakeOut: false, letters: 'F', tone: 'slate' })
    const text = JSON.stringify(before.body)
    for (const marker of [PEOPLE.followsOrder.id, PEOPLE.followsOrder.name, PEOPLE.followsRequest.id, PEOPLE.followsRequest.name]) expect(text).not.toContain(marker)
    expect((before.body.people as Json[]).find((person) => person.userId === seeded.viewerId)).toMatchObject({ side: 'CUSTOMER', hidden: false, mentionable: true })
    // Given to P1 (its pool): the order follower is named; the request follower stays hidden.
    await inTenant(h, world, (client) => client.partyOfficePerson.create({ data: { id: newId(), companyId: world.companyA, partyId: world.p1, userId: PEOPLE.followsOrder.id, createdById: world.officeId }, select: { id: true } }))
    const after = await people(buyer, 'SalesOrder', seeded.so2)
    expect((after.body.people as Json[]).find((person) => person.userId === PEOPLE.followsOrder.id)).toMatchObject({ name: PEOPLE.followsOrder.name, hidden: false, mentionable: true, company: expect.any(String) })
    expect(JSON.stringify(after.body)).not.toContain(PEOPLE.followsRequest.id)
  })

  // Session 5 N23 (Owner round 2026-12-17, Q1 = A): still true here (an order's chat); only a chat the office opened with the floor lists
  // the floor people the office chose, by their shown name (chat/bridges.pg.vitest.test.ts).
  it('PORTAL: never a floor person (an account of a floor worker with no office role is no face at all)', async () => {
    // A floor worker's own account (Worker.userId) with no office role, following SEED-SO-0002 (written past the rules: test data).
    const floor = { id: newId(), name: 'Made-up Floor Person' }
    const site = (await admin<{ id: string; companyId: string }>(`SELECT id, "companyId" FROM "Site" WHERE "tenantId" = $1 ORDER BY id LIMIT 1`, [world.tenantId]))[0]!
    await h.db.admin.query('BEGIN')
    try {
      await h.db.admin.query("SET LOCAL session_replication_role = 'replica'")
      await h.db.admin.query(`INSERT INTO "User" (id, "tenantId", email, "displayName", status, audience, locale) VALUES ($1, $2, $3, $4, 'ACTIVE', 'OFFICE', 'en')`, [floor.id, world.tenantId, `floor.${NS}@example.com`, floor.name])
      await h.db.admin.query(`INSERT INTO "Worker" (id, "tenantId", "companyId", "siteId", "displayName", "userId") VALUES ($1, $2, $3, $4, $5, $6)`, [newId(), world.tenantId, site.companyId, site.id, floor.name, floor.id])
      await h.db.admin.query(`INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason) VALUES ($1, $2, 'SalesOrder', $3, $4, 'CHOSE')`, [newId(), world.tenantId, seeded.so2, floor.id])
      await h.db.admin.query('COMMIT')
    } catch (error) {
      await h.db.admin.query('ROLLBACK')
      throw error
    }
    const answer = await people(buyer, 'SalesOrder', seeded.so2)
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    expect(JSON.stringify(answer.body)).not.toContain(floor.name)
    expect(JSON.stringify(answer.body)).not.toContain(floor.id)
    for (const person of answer.body.people as Json[]) expect(['FACTORY', 'CUSTOMER']).toContain(person.side)
    // No hidden "The factory" face stands for them either: the factory faces are the two followers only.
    expect((answer.body.people as Json[]).filter((person) => person.side === 'FACTORY' && person.hidden).length).toBeLessThanOrEqual(2)
    const office = await officeChatPeople(officeAs(world.officeId, [...READER, 'orders.view']), { type: 'SalesOrder', id: seeded.so2 })
    expect(office.people.map((person) => person.userId)).not.toContain(floor.id)
  })

  it('GENERAL = portal people + the pool; addPeople false', async () => {
    const office = await officeChatPeople(officeAs(world.officeId, [...READER, 'orders.view', 'threads.groups.manage']), { type: 'Party', id: world.p1 })
    expect(office).toMatchObject({ kind: 'GENERAL', everybody: true, may: { addPeople: false } })
    const ids = office.people.map((person) => person.userId)
    expect(ids).toEqual(expect.arrayContaining([seeded.buyerId, seeded.viewerId, PEOPLE.followsOrder.id]))
    for (const person of office.people) expect(person.mayTakeOut).toBe(false)
    const portal = await people(buyer, 'Party', world.p1)
    expect(portal.status, JSON.stringify(portal.body)).toBe(200)
    expect(portal.body).toMatchObject({ kind: 'GENERAL', everybody: true, may: { addPeople: false } })
    // The pool's person is named (given to P1); nobody of the factory outside the pool is listed in General.
    expect((portal.body.people as Json[]).find((person) => person.userId === PEOPLE.followsOrder.id)).toMatchObject({ hidden: false })
    expect(JSON.stringify(portal.body)).not.toContain(PEOPLE.followsRequest.id)
  })

  it('GROUP: its people, the maker first and never taken out; the owner not given to P1 is hidden on the portal', async () => {
    const office = await officeChatPeople(officeAs(world.officeId, [...READER, 'threads.groups.manage']), { type: 'ChatGroup', id: seeded.sizes })
    expect(office).toMatchObject({ kind: 'GROUP', everybody: false, may: { addPeople: true } })
    expect(office.people[0]).toMatchObject({ userId: seeded.buyerId, madeIt: true, mayTakeOut: false })
    expect(office.people.map((person) => person.userId)).toEqual(expect.arrayContaining([seeded.buyerId, world.officeId]))
    // Sales (threads.groups.manageOwn) did not make this group: it reads its people, adds nobody.
    const sales = await officeChatPeople(officeAs(PEOPLE.designer.id, [...READER, 'threads.groups.manageOwn']), { type: 'ChatGroup', id: seeded.sizes })
    expect(sales.may.addPeople).toBe(false)
    const portal = await people(buyer, 'ChatGroup', seeded.sizes)
    expect(portal.status, JSON.stringify(portal.body)).toBe(200)
    expect(portal.body.people.find((person: Json) => person.userId === seeded.buyerId)).toMatchObject({ madeIt: true, you: true, mentionable: false })
    expect(portal.body.people.find((person: Json) => person.side === 'FACTORY')).toMatchObject({ hidden: true, userId: null })
    expect(JSON.stringify(portal.body)).not.toContain(world.officeId)
  })

  it('ORDER WALL → 404', async () => {
    // A Factory designer (orders.view.own) not on SEED-SO-0003; someone with neither order right.
    await expect(officeChatPeople(officeAs(PEOPLE.designer.id, [...READER, 'orders.view.own']), { type: 'SalesOrder', id: seeded.so3 })).rejects.toThrow('Chat not found.')
    await expect(officeChatPeople(officeAs(PEOPLE.designer.id, ['home.view', 'threads.read']), { type: 'SalesOrder', id: seeded.so3 })).rejects.toThrow('Chat not found.')
    await expect(officeChatPeople(officeAs(PEOPLE.designer.id, READER), { type: 'ChatGroup', id: seeded.sizes })).rejects.toThrow('Chat not found.')
    await expect(officeChatPeople(officeAs(world.officeId, [...READER, 'orders.view']), { type: 'WorkOrder', id: newId() })).rejects.toThrow('Chat not found.')
  })

  it('BRAND WALL: customer B reads 404 for A\'s order, group or General', async () => {
    for (const [type, id] of [['SalesOrder', seeded.so2], ['ChatGroup', seeded.sizes], ['Party', world.p1]] as const) {
      const refused = await people(buyerB, type, id)
      expect(refused.status, `${type}: ${JSON.stringify(refused.body)}`).toBe(404)
      expect(JSON.stringify(refused.body)).not.toContain('Made-up')
    }
    const own = await people(buyerB, 'Party', seeded.p3)
    expect(own.status, JSON.stringify(own.body)).toBe(200)
    expect(JSON.stringify(own.body)).not.toContain(seeded.buyerId)
  })

  it('the portal thread shows "The factory" for an unpooled office author and keeps the name of a pooled one', async () => {
    const { result } = await command(callerFor(h.database, { audience: 'office', tenantId: world.tenantId, actorId: world.officeId, grants: [], requestId: newId() }), { name: 'test.officeWrites', input: { owr: 'people' } }, async (tools) => {
      const { thread } = await ensureThread(tools, { type: 'SalesOrder', id: seeded.so2 }, world.officeId)
      const pooled = await writeMessage(tools, thread, { direction: 'OUTBOUND', channel: 'PORTAL', author: { kind: 'USER', id: PEOPLE.followsOrder.id, name: PEOPLE.followsOrder.name }, bodyText: 'Made-up: from the person given to you.' })
      const hidden = await writeMessage(tools, thread, { direction: 'OUTBOUND', channel: 'PORTAL', author: { kind: 'USER', id: PEOPLE.followsRequest.id, name: PEOPLE.followsRequest.name }, bodyText: 'Made-up: from someone not given to you.' })
      return { pooled: pooled.id, hidden: hidden.id }
    })
    const page = await buyer.get(`/portal/threads/SalesOrder/${seeded.so2}?limit=200`)
    expect(page.status, JSON.stringify(page.body)).toBe(200)
    const of = (id: string): Json => (page.body.messages as Json[]).find((message) => message.id === id)!
    expect(of(result.pooled).author).toMatchObject({ name: PEOPLE.followsOrder.name, hidden: false })
    expect(of(result.hidden).author).toMatchObject({ name: null, hidden: true })
    expect(JSON.stringify(page.body)).not.toContain(PEOPLE.followsRequest.name)
  })
})
