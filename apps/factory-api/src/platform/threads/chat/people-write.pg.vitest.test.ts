import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { callerFor } from '../../../core/command'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../../auth/portal/service'
import { freshGuard } from '../../auth/portal/testing/portal'
import { startHarness, type Browser, type Harness } from '../../auth/sessions/testing/harness'
import { inTenant, partnerWorld, signIn, type PartnerWorld, type Person } from '../../search/partner/testing/world'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { readThread } from '../threads'
import { officeConversations } from './conversations'
import { officeAddPerson, officeTakeOutPerson } from './people-write'

/**
 * owr-s1-2 step 2 (S1 THE CHAT; S1-contract § 3 "people"; core.js mayPeople / memberAdd / memberRemove; D11 line 6): the people of an
 * order and of a group, written by the office and by the customer's buyer, on the local stack — every base seed in one namespace, real
 * portal sign-ins, the partner role's row-level security; the office through the commands themselves. SEED-SO-0001 is P1's, with P1's
 * buyer and the seeds' member on it (owr-b-36, seed/zz-order-people.ts); P1's group
 * "Sizes and fit" was made by P1's buyer. Customer B is the seeds' P3 with a buyer of its own. Every name is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs platform/threads/chat/people-write`.
 */

let h: Harness
let world: PartnerWorld
let buyer: Browser
let viewer: Browser
let buyerB: Browser
const NS = 'owr-s2-people'

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const grant = (permissions: readonly string[], parties: Grant['parties'] = 'all'): Grant => ({ permissions: permissions as Permission[], companies: 'all', sites: 'all', parties })
const READER = ['home.view', 'threads.read', 'threads.post', 'files.read', 'parties.view']
const PEOPLE = { designer: { id: newId(), name: 'Made-up Designer Dora' }, stranger: { id: newId(), name: 'Made-up Stranger Sven' }, leaver: { id: newId(), name: 'Made-up Leaver Lia' } }
const office = (actorId: string, permissions: readonly string[]) => callerFor(h.database, { audience: 'office', tenantId: world.tenantId, actorId, grants: [grant(permissions)], requestId: newId() })
const asOwner = () => office(world.officeId, [...READER, 'orders.view', 'threads.groups.manage', 'threads.groups.manageOwn'])
const asDesigner = () => office(PEOPLE.designer.id, [...READER, 'orders.view.own'])
const people = (browser: Browser, method: 'POST' | 'DELETE', type: string, id: string, userId: string) =>
  method === 'POST' ? browser.send('POST', `/portal/chat/threads/${type}/${id}/people`, { userId }) : browser.send('DELETE', `/portal/chat/threads/${type}/${id}/people/${userId}`, undefined)
// owr-b-36: oldest first — SEED-SO-0001 has P1's buyer on it from the seed (seed/zz-order-people.ts), before anyone this file adds.
const openPortalPeople = async (orderId: string) => (await admin<{ userId: string }>(`SELECT "userId" FROM "OrderPortalPerson" WHERE "recordId" = $1 AND "endedAt" IS NULL ORDER BY "addedAt", id`, [orderId])).map((row) => row.userId)
const followers = async (recordId: string) => admin<{ userId: string; reason: string; createdById: string | null }>(`SELECT "userId", reason::text, "createdById" FROM "RecordFollower" WHERE "recordId" = $1 AND "partyId" IS NULL`, [recordId])

const seeded = { so1: '', so3: '', sizes: '', p3: '', personB: '' }

beforeAll(async () => {
  h = await startHarness('owr_s2_people_write')
  h.clock.set(new Date())
  freshGuard(h)
  world = await partnerWorld(h, NS)
  seeded.p3 = seedUuid(NS, 'party:P3')
  seeded.so1 = (await admin<{ id: string }>(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND number = 'SEED-SO-0001'`, [world.tenantId]))[0]!.id
  seeded.so3 = (await admin<{ id: string }>(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND number = 'SEED-SO-0003'`, [world.tenantId]))[0]!.id
  seeded.sizes = (await admin<{ id: string }>(`SELECT id FROM "ChatGroup" WHERE "tenantId" = $1 AND name = 'Sizes and fit'`, [world.tenantId]))[0]!.id
  await inTenant(h, world, async (client) => {
    for (const person of Object.values(PEOPLE)) await client.user.create({ data: { id: person.id, email: `${person.id.slice(-8)}.${NS}@example.com`, displayName: person.name, status: 'ACTIVE', audience: 'OFFICE', locale: 'en' }, select: { id: true } })
    // The designer and the leaver are GIVEN to P1 (the owner's pool); the stranger is not.
    for (const person of [PEOPLE.designer, PEOPLE.leaver]) await client.partyOfficePerson.create({ data: { id: newId(), companyId: world.companyA, partyId: world.p1, userId: person.id, createdById: world.officeId }, select: { id: true } })
  })
  // Customer B (P3): its portal on and a buyer of its own.
  const personB: Person = { id: newId(), email: `buyer.b.${NS}@example.com`, name: 'Bea Buyer' }
  seeded.personB = personB.id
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
  viewer = await signIn(h, world, world.people.viewer)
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

describe('the people of a chat, written (owr-s1-2 step 2)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the buyer adds its own colleague to an order → one OrderPortalPerson row; add twice → 200, one row', async () => {
    const added = await people(buyer, 'POST', 'SalesOrder', seeded.so1, world.people.viewer.id)
    expect(added.status, JSON.stringify(added.body)).toBe(200)
    expect((added.body.people as Json[]).map((person) => person.userId)).toContain(world.people.viewer.id)
    expect(await openPortalPeople(seeded.so1)).toEqual([world.people.buyer.id, world.people.viewer.id]) // owr-b-36: the buyer from the seed
    const again = await people(buyer, 'POST', 'SalesOrder', seeded.so1, world.people.viewer.id)
    expect(again.status).toBe(200)
    expect(await openPortalPeople(seeded.so1)).toEqual([world.people.buyer.id, world.people.viewer.id])
    // One quiet line of the act (personAdded), by the customer.
    const lines = await admin<{ eventArgs: Json }>(`SELECT m."eventArgs" FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordId" = $1 AND m."eventKey" = 'quiet.personAdded'`, [seeded.so1])
    expect(lines).toHaveLength(1)
    expect(lines[0]!.eventArgs).toMatchObject({ by: 'CUSTOMER', whom: world.people.viewer.id })
  })

  it('the buyer adds a pool person → a RecordFollower row; that designer (orders.view.own) now reads the order\'s chat', async () => {
    // Before: not on the order — not found.
    await expect(readThread(asDesigner(), { type: 'SalesOrder', id: seeded.so1 }, { limit: 20 })).rejects.toThrow()
    const added = await people(buyer, 'POST', 'SalesOrder', seeded.so1, PEOPLE.designer.id)
    expect(added.status, JSON.stringify(added.body)).toBe(200)
    const rows = await followers(seeded.so1)
    expect(rows.find((row) => row.userId === PEOPLE.designer.id)).toMatchObject({ reason: 'ADDED', createdById: world.people.buyer.id })
    // The person the buyer added is named on the portal (given to the brand) and reads the order's chat now (the order wall's one source).
    expect((added.body.people as Json[]).find((person) => person.userId === PEOPLE.designer.id)).toMatchObject({ name: PEOPLE.designer.name, hidden: false })
    const read = await readThread(asDesigner(), { type: 'SalesOrder', id: seeded.so1 }, { limit: 20 })
    expect(read.thread?.recordId).toBe(seeded.so1)
    expect((await officeConversations(asDesigner(), { tab: 'ORDERS', limit: 50 })).rows.map((row) => row.key.recordId)).toContain(seeded.so1)
  })

  it('a factory person NOT in the pool → 400 NOT_IN_PICK_LIST; a person of another customer → 400, nothing written (BRAND WALL)', async () => {
    const before = { portal: await openPortalPeople(seeded.so1), follows: (await followers(seeded.so1)).length }
    for (const userId of [PEOPLE.stranger.id, seeded.personB]) {
      const refused = await people(buyer, 'POST', 'SalesOrder', seeded.so1, userId)
      expect(refused.status, JSON.stringify(refused.body)).toBe(400)
      expect(refused.body.error.issues).toEqual([expect.objectContaining({ path: 'refusal/NOT_IN_PICK_LIST' })])
      expect(JSON.stringify(refused.body)).not.toContain('Bea Buyer')
    }
    await expect(officeAddPerson(asOwner(), { type: 'SalesOrder', id: seeded.so1 }, PEOPLE.stranger.id)).rejects.toMatchObject({ code: 'validation_failed', issues: [{ path: 'refusal/NOT_IN_PICK_LIST' }] })
    expect({ portal: await openPortalPeople(seeded.so1), follows: (await followers(seeded.so1)).length }).toEqual(before)
    // Customer B on A's order or group: 404, nothing written.
    expect((await people(buyerB, 'POST', 'SalesOrder', seeded.so1, seeded.personB)).status).toBe(404)
    expect((await people(buyerB, 'POST', 'ChatGroup', seeded.sizes, seeded.personB)).status).toBe(404)
    expect((await people(buyerB, 'DELETE', 'ChatGroup', seeded.sizes, world.people.buyer.id)).status).toBe(404)
  })

  it('General → 409 GENERAL_HAS_EVERYBODY; the group\'s maker → 409 MAKER_STAYS', async () => {
    const general = await people(buyer, 'POST', 'Party', world.p1, world.people.viewer.id)
    expect(general.status, JSON.stringify(general.body)).toBe(409)
    expect(general.body.error.issues).toEqual([expect.objectContaining({ path: 'refusal/GENERAL_HAS_EVERYBODY' })])
    await expect(officeAddPerson(asOwner(), { type: 'Party', id: world.p1 }, world.people.viewer.id)).rejects.toMatchObject({ code: 'conflict', issues: [{ path: 'refusal/GENERAL_HAS_EVERYBODY' }] })
    // The buyer made "Sizes and fit": the owner cannot take the buyer out.
    await expect(officeTakeOutPerson(asOwner(), { type: 'ChatGroup', id: seeded.sizes }, world.people.buyer.id)).rejects.toMatchObject({ code: 'conflict', issues: [{ path: 'refusal/MAKER_STAYS' }] })
    const maker = await people(buyer, 'DELETE', 'ChatGroup', seeded.sizes, world.people.buyer.id)
    expect(maker.status).toBe(409)
  })

  it('a Viewer (no portal.chatGroups.manage) → 403; an office designer (no threads.groups.manageOwn) → 403', async () => {
    // owr-s1-22: a group the Viewer is NOT in is out of its reach (D2 a) → 404 "Chat not found.", never 403 (it must not learn the
    // group exists; people.ts). The right check itself: once the buyer added the Viewer, it reads the group, and its write is 403.
    expect((await people(viewer, 'POST', 'ChatGroup', seeded.sizes, world.people.viewer.id)).status).toBe(404)
    expect((await people(buyer, 'POST', 'ChatGroup', seeded.sizes, world.people.viewer.id)).status).toBe(200)
    expect((await people(viewer, 'POST', 'ChatGroup', seeded.sizes, world.people.buyer.id)).status).toBe(403)
    // The Viewer stays in the group: the next case (the buyer adds — already in — and takes it out) ends its ONE row.
    expect((await people(viewer, 'POST', 'SalesOrder', seeded.so1, world.people.viewer.id)).status).toBe(403)
    // The office designer IS in reach of the order (it opens: 'forbidden', never 'not_found'), so this is the right check itself.
    await expect(officeAddPerson(asDesigner(), { type: 'SalesOrder', id: seeded.so1 }, PEOPLE.leaver.id)).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('the group: the buyer adds and takes out a person (the row ended, never deleted); the owner adds a pool person', async () => {
    const added = await people(buyer, 'POST', 'ChatGroup', seeded.sizes, world.people.viewer.id)
    expect(added.status, JSON.stringify(added.body)).toBe(200)
    const out = await people(buyer, 'DELETE', 'ChatGroup', seeded.sizes, world.people.viewer.id)
    expect(out.status, JSON.stringify(out.body)).toBe(200)
    expect((out.body.people as Json[]).map((person) => person.userId)).not.toContain(world.people.viewer.id)
    const rows = await admin<{ endedAt: Date | null; endedById: string | null }>(`SELECT "endedAt", "endedById" FROM "ChatGroupMember" WHERE "groupId" = $1 AND "userId" = $2`, [seeded.sizes, world.people.viewer.id])
    expect(rows).toHaveLength(1)
    expect(rows[0]!.endedAt).not.toBeNull()
    expect(rows[0]!.endedById).toBe(world.people.buyer.id)
    const answer = await officeAddPerson(asOwner(), { type: 'ChatGroup', id: seeded.sizes }, PEOPLE.leaver.id)
    expect(answer.people.map((person) => person.userId)).toContain(PEOPLE.leaver.id)
  })

  it('the office takes a person out of an order: the follow row goes (audited), the portal person\'s row ends', async () => {
    await officeTakeOutPerson(asOwner(), { type: 'SalesOrder', id: seeded.so1 }, PEOPLE.designer.id)
    expect((await followers(seeded.so1)).map((row) => row.userId)).not.toContain(PEOPLE.designer.id)
    await officeTakeOutPerson(asOwner(), { type: 'SalesOrder', id: seeded.so1 }, world.people.viewer.id)
    expect(await openPortalPeople(seeded.so1)).toEqual([world.people.buyer.id]) // owr-b-36: the seed's buyer stays on it
    const audits = await admin<{ action: string }>(`SELECT action FROM "AuditLog" WHERE "tenantId" = $1 AND action IN ('threads.unfollow', 'threads.chatPeople.takeOut') AND "recordType" IN ('RecordFollower', 'OrderPortalPerson') AND after->>'userId' = ANY($2::text[])`, [world.tenantId, [PEOPLE.designer.id, world.people.viewer.id]])
    // owr-s1-22: the ORDER's rows only (the follow row, the portal person's row) — the earlier cases' GROUP take-outs of the same person
    // (ChatGroupMember) are audited too, under the same action, and are not this case's.
    expect(audits.map((row) => row.action).sort()).toEqual(['threads.chatPeople.takeOut', 'threads.unfollow'])
  })

  it('the portal feed\'s added line shows a hidden face for an unpooled person, never an id; the office feed names them', async () => {
    // The owner adds the leaver (given to P1) to SEED-SO-0003; then the leaver leaves P1's pool (ended past the rules: test data).
    await officeAddPerson(asOwner(), { type: 'SalesOrder', id: seeded.so3 }, PEOPLE.leaver.id)
    await admin(`UPDATE "PartyOfficePerson" SET "endedAt" = now(), "endedById" = $3 WHERE "partyId" = $1 AND "userId" = $2 AND "endedAt" IS NULL`, [world.p1, PEOPLE.leaver.id, world.officeId])
    const page = await buyer.get(`/portal/threads/SalesOrder/${seeded.so3}?limit=200`)
    expect(page.status, JSON.stringify(page.body)).toBe(200)
    const line = (page.body.messages as Json[]).find((message) => message.event?.key === 'quiet.personAdded')
    expect(line).toBeDefined()
    expect(line!.event).toMatchObject({ args: { by: 'FACTORY' }, whom: { hidden: true, userId: null, name: null } })
    expect(line!.event.args).not.toHaveProperty('whom')
    expect(JSON.stringify(page.body)).not.toContain(PEOPLE.leaver.id)
    expect(JSON.stringify(page.body)).not.toContain(PEOPLE.leaver.name)
    const officeRead = await readThread(asOwner(), { type: 'SalesOrder', id: seeded.so3 }, { limit: 200 })
    const officeLine = officeRead.messages.find((message) => message.event?.key === 'quiet.personAdded')
    expect(officeLine?.event).toMatchObject({ whom: { userId: PEOPLE.leaver.id, name: PEOPLE.leaver.name, hidden: false } })
  })
})
