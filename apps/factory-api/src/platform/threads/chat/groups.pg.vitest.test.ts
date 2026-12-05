import { createHash } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { callerFor, command } from '../../../core/command'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../../auth/portal/service'
import { freshGuard } from '../../auth/portal/testing/portal'
import { startHarness, type Browser, type Harness } from '../../auth/sessions/testing/harness'
import { fanOut } from '../../notifications/fan-out'
import { systemContext } from '../../outbox/system'
import { partnerFanOut } from '../../portal/notifications/fan-out'
import { unsubscribeKeyOf } from '../../portal/notifications/mail'
import { inTenant, partnerWorld, signIn, type PartnerWorld, type Person } from '../../search/partner/testing/world'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { ensureThread, postNote, writeMessage } from '../threads'
import { officeConversations } from './conversations'
import { changeOfficeGroup, createOfficeGroup, deleteOfficeGroup, officePickList } from './groups'
import { officeAddPerson } from './people-write'

/**
 * owr-s1-2 step 1 (S1 THE CHAT; S1-contract § 3; R25, D2 a; core.js mayRename / mayDelTopic / pickList): chat groups on the local stack —
 * every base seed in one namespace, real portal sign-ins, the partner role's row-level security; the office through the commands
 * themselves (the functions the routes call). Also the walls opened before any group write (s2.0): a group's message is portal news only
 * for its people and the buyer; the office's fan-out tells a member without the D2 roles of a mention. Customer B is the seeds' P3 with
 * a buyer of its own. Every name is made up. Run with `node scripts/factory/run-pg-tests.mjs platform/threads/chat/groups`.
 */

let h: Harness
let world: PartnerWorld
let buyer: Browser
let viewer: Browser
let buyerB: Browser
let commentOnly: Browser
let supplier: Browser
const NS = 'owr-s2-groups'

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const grant = (permissions: readonly string[], parties: Grant['parties'] = 'all'): Grant => ({ permissions: permissions as Permission[], companies: 'all', sites: 'all', parties })
const READER = ['home.view', 'threads.read', 'threads.post', 'files.read', 'parties.view', 'orders.view']
const PEOPLE = { sales: { id: newId(), name: 'Made-up Sales Sara' }, pool: { id: newId(), name: 'Made-up Pool Paolo' }, stranger: { id: newId(), name: 'Made-up Stranger' }, member: { id: newId(), name: 'Made-up Member Mia' }, outsider: { id: newId(), name: 'Made-up Outsider Otto' } }
const asOwner = () => callerFor(h.database, { audience: 'office', tenantId: world.tenantId, actorId: world.officeId, grants: [grant([...READER, 'threads.groups.manage', 'threads.groups.manageOwn'])], requestId: newId() })
const asSales = () => callerFor(h.database, { audience: 'office', tenantId: world.tenantId, actorId: PEOPLE.sales.id, grants: [grant([...READER, 'threads.groups.manageOwn'])], requestId: newId() })
const system = () => callerFor(h.database, systemContext(world.tenantId, `owr-s2-${newId()}`))
const groupRow = async (id: string) => (await admin<{ name: string; tone: string; icon: string; deletedAt: Date | null; version: number; partyId: string; createdById: string; photoFileId: string | null }>(`SELECT name, tone, icon, "deletedAt", version, "partyId", "createdById", "photoFileId" FROM "ChatGroup" WHERE id = $1`, [id]))[0]
const membersOf = async (id: string) => (await admin<{ userId: string }>(`SELECT "userId" FROM "ChatGroupMember" WHERE "groupId" = $1 AND "endedAt" IS NULL ORDER BY "addedAt", id`, [id])).map((row) => row.userId)
const auditsOf = async (id: string, action: string) => (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "tenantId" = $1 AND "recordId" = $2 AND action = $3`, [world.tenantId, id, action]))[0]!.n

async function eventsOf(messageIds: readonly string[], types: readonly string[]): Promise<Json[]> {
  const rows = await admin(`SELECT * FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = ANY($2::text[]) AND payload->>'messageId' = ANY($3::text[]) ORDER BY "occurredAt", id`, [world.tenantId, types, messageIds])
  return rows.map((row) => ({ eventId: row.id, type: row.type, version: row.version, context: row.context, tenantId: row.tenantId, companyId: row.companyId, siteId: row.siteId, subject: row.subject, correlationId: row.correlationId, causationId: row.causationId, source: row.source, occurredAt: new Date(row.occurredAt).toISOString(), payload: row.payload }))
}

beforeAll(async () => {
  h = await startHarness('owr_s2_groups')
  h.clock.set(new Date())
  freshGuard(h)
  world = await partnerWorld(h, NS)
  const p3 = seedUuid(NS, 'party:P3')
  await inTenant(h, world, async (client) => {
    for (const person of Object.values(PEOPLE)) await client.user.create({ data: { id: person.id, email: `${person.id.slice(-8)}.${NS}@example.com`, displayName: person.name, status: 'ACTIVE', audience: 'OFFICE', locale: 'en' }, select: { id: true } })
    // The pool person is GIVEN to P1 (the owner's pool); the stranger is not.
    await client.partyOfficePerson.create({ data: { id: newId(), companyId: world.companyA, partyId: world.p1, userId: PEOPLE.pool.id, createdById: world.officeId }, select: { id: true } })
    await client.partyOfficePerson.create({ data: { id: newId(), companyId: world.companyA, partyId: world.p1, userId: PEOPLE.member.id, createdById: world.officeId }, select: { id: true } })
    // The member and the outsider read threads (Read-only: no group right at all, D2 a).
    const readOnly = await client.role.findFirstOrThrow({ where: { audience: 'OFFICE', key: 'read_only' }, select: { id: true } })
    for (const person of [PEOPLE.member, PEOPLE.outsider]) await client.roleAssignment.create({ data: { id: newId(), userId: person.id, roleId: readOnly.id, allCompanies: true, validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
  })
  // Customer B (P3): its portal on and a buyer of its own.
  const personB: Person = { id: newId(), email: `buyer.b.${NS}@example.com`, name: 'Bea Buyer' }
  await admin(
    `WITH turned AS (UPDATE "PortalSettings" SET "portalOn" = true WHERE "tenantId" = $2 AND "partyId" = $1 RETURNING id)
     INSERT INTO "PortalSettings" (id, "tenantId", "partyId", "portalOn", "createdAt", "updatedAt") SELECT $1, $2, $1, true, now(), now() WHERE NOT EXISTS (SELECT 1 FROM turned)`,
    [p3, world.tenantId],
  )
  await inTenant(h, world, async (client) => {
    await client.user.create({ data: { id: personB.id, email: personB.email, displayName: personB.name, status: 'ACTIVE', audience: 'PARTNER', partyId: p3, partnerKind: 'CUSTOMER', locale: 'en' }, select: { id: true } })
    const role = await client.role.findFirstOrThrow({ where: { audience: 'PARTNER', key: 'customer-buyer' }, select: { id: true } })
    await client.roleAssignment.create({ data: { id: newId(), userId: personB.id, roleId: role.id, allCompanies: true, partyIds: [p3], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
  })
  buyer = await signIn(h, world, world.people.buyer)
  viewer = await signIn(h, world, world.people.viewer)
  buyerB = await signIn(h, world, personB)
  commentOnly = await signIn(h, world, world.people.commentOnly)
  supplier = await signIn(h, world, world.people.orders)
}, 600_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('chat groups (owr-s1-2 step 1)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const made = { office: '', portal: '', bySales: '' }

  it('the pick list: the customer\'s active portal people + the owner\'s pool; never someone outside it', async () => {
    const office = await officePickList(asOwner(), world.p1)
    const ids = office.people.map((face) => face.userId)
    expect(ids).toEqual(expect.arrayContaining([world.people.buyer.id, world.people.viewer.id, PEOPLE.pool.id]))
    expect(ids).not.toContain(PEOPLE.stranger.id)
    const portal = await buyer.get('/portal/chat/pick-list')
    expect(portal.status, JSON.stringify(portal.body)).toBe(200)
    expect((portal.body.people as Json[]).every((face) => face.hidden === false)).toBe(true)
    expect(JSON.stringify(portal.body)).not.toContain(PEOPLE.stranger.id)
    // Not a customer the office reaches → "Customer not found."
    await expect(officePickList(asOwner(), newId())).rejects.toThrow('Customer not found.')
  })

  it('office New group: the maker is in it, people only from the pick list (400 NOT_IN_PICK_LIST)', async () => {
    const answer = await createOfficeGroup(asOwner(), { partyId: world.p1, name: '  Made-up Logos  ', people: [world.people.buyer.id, PEOPLE.pool.id] })
    made.office = answer.group.key.recordId
    expect(answer.group).toMatchObject({ key: { recordType: 'ChatGroup' }, version: 1 })
    expect(answer.row).toMatchObject({ kind: 'GROUP', title: { groupName: 'Made-up Logos' }, picture: { kind: 'GROUP', tone: 'blue', icon: 'users' }, memberCount: 3 })
    expect(await groupRow(made.office)).toMatchObject({ name: 'Made-up Logos', partyId: world.p1, createdById: world.officeId, deletedAt: null, version: 1 })
    expect(new Set(await membersOf(made.office))).toEqual(new Set([world.officeId, world.people.buyer.id, PEOPLE.pool.id]))
    const before = (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "ChatGroup" WHERE "tenantId" = $1`, [world.tenantId]))[0]!.n
    await expect(createOfficeGroup(asOwner(), { partyId: world.p1, name: 'Made-up refused', people: [PEOPLE.stranger.id] })).rejects.toMatchObject({ code: 'validation_failed', issues: [{ path: 'refusal/NOT_IN_PICK_LIST' }] })
    await expect(createOfficeGroup(asOwner(), { partyId: world.p1, name: '   ', people: [] })).rejects.toMatchObject({ issues: [{ path: 'refusal/GROUP_NAME' }] })
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "ChatGroup" WHERE "tenantId" = $1`, [world.tenantId]))[0]!.n).toBe(before)
    // Sales makes one too (its own).
    made.bySales = (await createOfficeGroup(asSales(), { partyId: world.p1, name: 'Made-up Sales room', people: [] })).group.key.recordId
  })

  it('portal New group on its own party only', async () => {
    const answer = await buyer.send('POST', '/portal/chat/groups', { name: 'Made-up Fit questions', tone: 'violet', icon: 'layers', people: [world.people.viewer.id, PEOPLE.pool.id] })
    expect(answer.status, JSON.stringify(answer.body)).toBe(201)
    made.portal = answer.body.group.key.recordId
    expect(await groupRow(made.portal)).toMatchObject({ partyId: world.p1, createdById: world.people.buyer.id, tone: 'violet', icon: 'layers' })
    expect(new Set(await membersOf(made.portal))).toEqual(new Set([world.people.buyer.id, world.people.viewer.id, PEOPLE.pool.id]))
    expect(answer.body.row).not.toHaveProperty('companyId')
    // A person of another customer, or an office person not given to the brand: 400 (in the person's words), nothing made.
    const refused = await buyer.send('POST', '/portal/chat/groups', { name: 'Made-up refused', people: [PEOPLE.stranger.id] })
    expect(refused.status, JSON.stringify(refused.body)).toBe(400)
    expect(refused.body.error.issues).toEqual([expect.objectContaining({ path: 'refusal/NOT_IN_PICK_LIST' })])
    // owr-s1-c5: a Viewer (portal.chatGroups.start, not .manage) picks nobody: a person asked = 400 NOT_IN_PICK_LIST, nothing made.
    const viewerPick = await viewer.send('POST', '/portal/chat/groups', { name: 'Made-up viewer group', people: [world.people.buyer.id] })
    expect(viewerPick.status, JSON.stringify(viewerPick.body)).toBe(400)
    expect(viewerPick.body.error.issues).toEqual([expect.objectContaining({ path: 'refusal/NOT_IN_PICK_LIST' })])
  })

  it('BRAND WALL: customer B patches or deletes A\'s group → 404, nothing changes', async () => {
    const before = await groupRow(made.portal)
    const patched = await buyerB.send('PATCH', `/portal/chat/groups/${made.portal}`, { version: before!.version, name: 'Made-up taken over' })
    expect(patched.status).toBe(404)
    expect(JSON.stringify(patched.body)).not.toContain('Fit questions')
    expect((await buyerB.send('DELETE', `/portal/chat/groups/${made.portal}?version=${before!.version}`, undefined)).status).toBe(404)
    expect(await groupRow(made.portal)).toEqual(before)
  })

  it('rename: the maker its own, the owner any; sales not another\'s; stale version → 409; a photo of another group → 400 GROUP_PHOTO', async () => {
    const renamed = await buyer.send('PATCH', `/portal/chat/groups/${made.portal}`, { version: 1, name: 'Made-up Fit and sizes', icon: 'tag' })
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200)
    expect(renamed.body.group.version).toBe(2)
    expect(await groupRow(made.portal)).toMatchObject({ name: 'Made-up Fit and sizes', icon: 'tag', version: 2 })
    const stale = await buyer.send('PATCH', `/portal/chat/groups/${made.portal}`, { version: 1, name: 'Made-up stale' })
    expect(stale.status).toBe(409)
    // The buyer renames no group it did not make.
    const notOwn = await buyer.send('PATCH', `/portal/chat/groups/${made.office}`, { version: 1, name: 'Made-up not mine' })
    expect(notOwn.status).toBe(403)
    expect(notOwn.body.error.issues).toEqual([expect.objectContaining({ path: 'refusal/NOT_YOUR_GROUP' })])
    await expect(changeOfficeGroup(asSales(), made.office, { version: 1, name: 'Made-up sales try' })).rejects.toMatchObject({ code: 'forbidden', issues: [{ path: 'refusal/NOT_YOUR_GROUP' }] })
    expect((await changeOfficeGroup(asSales(), made.bySales, { version: 1, tone: 'emerald' })).group.version).toBe(2)
    expect((await changeOfficeGroup(asOwner(), made.office, { version: 1, name: 'Made-up Logos 2028' })).group.version).toBe(2)
    // A photo of ANOTHER group (made past the rules: test data).
    const photo = newId()
    const store = (await admin<{ id: string }>(`SELECT id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, [world.tenantId]))[0]!.id
    await admin(
      `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "partyId", "availableAt")
       VALUES ($1, $2, NULL, 'ChatGroup', $3, 'PHOTO', 'Made-up team.jpg', 'image/jpeg', 100, $4, $5, $6, 'AVAILABLE', ARRAY['OFFICE', 'PARTNER']::"FileAudience"[], $7, now())`,
      [photo, world.tenantId, made.office, createHash('sha256').update(photo).digest('hex'), store, `t/${world.tenantId}/chat/${newId()}`, world.p1],
    )
    const wrongPhoto = await buyer.send('PATCH', `/portal/chat/groups/${made.portal}`, { version: 2, photoFileId: photo })
    expect(wrongPhoto.status, JSON.stringify(wrongPhoto.body)).toBe(400)
    expect(wrongPhoto.body.error.issues).toEqual([expect.objectContaining({ path: 'refusal/GROUP_PHOTO' })])
    expect((await changeOfficeGroup(asOwner(), made.office, { version: 2, photoFileId: photo })).group.version).toBe(3)
  })

  it('buyer deletes after the factory wrote → 409 GROUP_FACTORY_WROTE; sales DELETE → 403 NOT_YOUR_GROUP', async () => {
    await command(asOwner(), { name: 'test.groups.reply', input: { group: made.portal } }, async (tools) => {
      const { thread } = await ensureThread(tools, { type: 'ChatGroup', id: made.portal }, world.officeId)
      return (await writeMessage(tools, thread, { direction: 'OUTBOUND', channel: 'PORTAL', author: { kind: 'USER', id: world.officeId, name: 'Seed Owner' }, bodyText: 'Made-up: we read your group.' })).id
    })
    const refused = await buyer.send('DELETE', `/portal/chat/groups/${made.portal}?version=2`, undefined)
    expect(refused.status, JSON.stringify(refused.body)).toBe(409)
    expect(refused.body.error.issues).toEqual([expect.objectContaining({ path: 'refusal/GROUP_FACTORY_WROTE' })])
    await expect(deleteOfficeGroup(asSales(), made.bySales, 2)).rejects.toMatchObject({ code: 'forbidden', issues: [{ path: 'refusal/NOT_YOUR_GROUP' }] })
    expect((await groupRow(made.portal))!.deletedAt).toBeNull()
  })

  // owr-s1-l48 (P chat.js:227 "go away for everyone"): the portal's own doors answer as for a group that never existed.
  it('a deleted group leaves both lists; nobody opens it any more (as a group that never existed); its messages and its history stay', async () => {
    // A new group of the buyer, with a post of its own (no factory word yet): the buyer may delete it.
    const answer = await buyer.send('POST', '/portal/chat/groups', { name: 'Made-up Short-lived', people: [world.people.viewer.id] })
    const gone = answer.body.group.key.recordId as string
    expect((await buyer.send('POST', `/portal/threads/ChatGroup/${gone}/messages`, { body: 'Made-up: a first word.' })).status).toBe(201)
    const messages = (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordId" = $1`, [gone]))[0]!.n
    const deleted = await buyer.send('DELETE', `/portal/chat/groups/${gone}?version=1`, undefined)
    expect(deleted.status, JSON.stringify(deleted.body)).toBe(204)
    expect((await groupRow(gone))!.deletedAt).not.toBeNull()
    // Both lists leave it out.
    const portalKeys = ((await buyer.get('/portal/chat/conversations?tab=GROUPS&limit=50')).body.rows as Json[]).map((row) => row.key.recordId)
    expect(portalKeys).not.toContain(gone)
    expect((await officeConversations(asOwner(), { tab: 'GROUPS', limit: 50 })).rows.map((row) => row.key.recordId)).not.toContain(gone)
    // Its member (the viewer) and its maker (the buyer) open it no more: each portal door answers as for an id that never existed.
    const never = newId()
    const same = (answer: { status: number; body: any }) => ({ status: answer.status, code: answer.body?.error?.code ?? null, words: answer.body?.error?.message ?? null })
    for (const reader of [viewer, buyer]) {
      const read = await reader.get(`/portal/threads/ChatGroup/${gone}`)
      expect(same(read)).toEqual(same(await reader.get(`/portal/threads/ChatGroup/${never}`)))
      expect(read.status).toBe(404)
      expect(JSON.stringify(read.body)).not.toContain('a first word')
    }
    const post = await buyer.send('POST', `/portal/threads/ChatGroup/${gone}/messages`, { body: 'Made-up: one more?' })
    expect(same(post)).toEqual(same(await buyer.send('POST', `/portal/threads/ChatGroup/${never}/messages`, { body: 'Made-up: one more?' })))
    expect(post.status).toBe(404)
    const patch = await buyer.send('PATCH', `/portal/chat/groups/${gone}`, { version: 2, name: 'Made-up back' })
    expect(same(patch)).toEqual(same(await buyer.send('PATCH', `/portal/chat/groups/${never}`, { version: 2, name: 'Made-up back' })))
    expect(patch.status).toBe(404)
    const again = await buyer.send('DELETE', `/portal/chat/groups/${gone}?version=2`, undefined)
    expect(same(again)).toEqual(same(await buyer.send('DELETE', `/portal/chat/groups/${never}?version=2`, undefined)))
    // The office: a new note finds no group either.
    await expect(postNote(asOwner(), { type: 'ChatGroup', id: gone }, { body: 'Made-up: a note.' })).rejects.toThrow('not found')
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordId" = $1`, [gone]))[0]!.n).toBe(messages)
    expect(await auditsOf(gone, 'threads.chatGroup.delete')).toBe(1)
  })

  // owr-s1-l48b (P chat.js:227 "go away for everyone"): what the portal inbox was told about a group leaves it once the group is deleted.
  it('the portal inbox: an item of a deleted group leaves the list and the unread count (the row stays)', async () => {
    const made = await buyer.send('POST', '/portal/chat/groups', { name: 'Made-up Told then gone', people: [world.people.viewer.id] })
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    const gone = made.body.group.key.recordId as string
    const told = newId()
    await admin(
      `INSERT INTO "Notification" (id, "tenantId", "userId", "partyId", category, "eventType", "eventId", "recordType", "recordId", "recordLabel", "messageKey", params, "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, 'FOLLOWING', 'thread.message.posted', $5, 'ChatGroup', $6, 'Made-up Told then gone', 'notifications.following.note', '{}', now(), now())`,
      [told, world.tenantId, world.people.viewer.id, world.p1, newId(), gone],
    )
    const before = await viewer.get('/portal/notifications?limit=50')
    expect(before.status, JSON.stringify(before.body)).toBe(200)
    expect((before.body.items as Json[]).map((item) => item.id)).toContain(told)
    const unreadBefore = (await viewer.get('/portal/notifications/counts')).body.unread as number
    expect((await buyer.send('DELETE', `/portal/chat/groups/${gone}?version=1`, undefined)).status).toBe(204)
    const after = await viewer.get('/portal/notifications?limit=50')
    expect(after.status).toBe(200)
    expect((after.body.items as Json[]).map((item) => item.id)).not.toContain(told)
    expect(JSON.stringify(after.body)).not.toContain(gone)
    expect((await viewer.get('/portal/notifications/counts')).body.unread).toBe(unreadBefore - 1)
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Notification" WHERE id = $1`, [told]))[0]!.n).toBe(1)
  })

  it('each act writes one audit row', async () => {
    expect(await auditsOf(made.office, 'threads.chatGroup.create')).toBe(1)
    expect(await auditsOf(made.office, 'threads.chatGroup.change')).toBe(2)
    expect(await auditsOf(made.portal, 'threads.chatGroup.create')).toBe(1)
    expect(await auditsOf(made.portal, 'threads.chatGroup.change')).toBe(1)
    expect(await auditsOf(made.portal, 'threads.chatGroup.delete')).toBe(0)
  })

  it('s2.0: a group\'s message is portal news only for its people and the buyer; the office fan-out tells a member without the D2 roles of a mention', async () => {
    // The owner's group of P1 with the member (Read-only, pooled) and the buyer; the Viewer is not in it.
    const group = (await createOfficeGroup(asOwner(), { partyId: world.p1, name: 'Made-up News', people: [PEOPLE.member.id, world.people.buyer.id] })).group.key.recordId
    const { result: reply } = await command(asOwner(), { name: 'test.groups.news', input: { group } }, async (tools) => {
      const { thread } = await ensureThread(tools, { type: 'ChatGroup', id: group }, world.officeId)
      return (await writeMessage(tools, thread, { direction: 'OUTBOUND', channel: 'PORTAL', author: { kind: 'USER', id: world.officeId, name: 'Seed Owner' }, bodyText: 'Made-up: news for the group.' })).id
    })
    for (const event of await eventsOf([reply], ['thread.message_posted'])) await partnerFanOut(system(), event as never, { clock: h.clock, unsubscribeKey: unsubscribeKeyOf(h.auth.secrets) })
    const told = (await admin<{ userId: string }>(`SELECT "userId" FROM "Notification" WHERE "tenantId" = $1 AND anchor = $2`, [world.tenantId, `message:${reply}`])).map((row) => row.userId)
    expect(told).toContain(world.people.buyer.id)
    expect(told).not.toContain(world.people.viewer.id)
    // A mention of the member (Read-only: no group right) in an office note: allowed (a member), and the office fan-out tells them.
    const note = await postNote(asOwner(), { type: 'ChatGroup', id: group }, { body: 'Made-up: see this.', mentions: [PEOPLE.member.id] })
    for (const event of await eventsOf([note.message.id], ['thread.user_mentioned'])) await fanOut(system(), event as never)
    const mentioned = await admin<{ userId: string }>(`SELECT "userId" FROM "Notification" WHERE "tenantId" = $1 AND "recordType" = 'ChatGroup' AND "recordId" = $2 AND "userId" = $3`, [world.tenantId, group, PEOPLE.member.id])
    expect(mentioned.length).toBeGreaterThan(0)
    // Someone outside the group without the D2 roles is not mentionable there.
    await expect(postNote(asOwner(), { type: 'ChatGroup', id: group }, { body: 'Made-up: and you?', mentions: [PEOPLE.outsider.id] })).rejects.toMatchObject({ code: 'validation_failed' })
  })
})

/**
 * owr-s1-c5 (finish audit CHAT row 10; the lead's YES 2026-12-03; P chat.js:112 "New group" for every portal person, core.js:674 topicNew,
 * :476 mayRename, :492 mayDelTopic): every customer role holds portal.chatGroups.start — a group of its own party with only its maker.
 * The WALL: the holder reads only the groups it is in — never another group of its customer, never one of another customer. Runs after
 * the block above (the owner's group "Made-up Logos 2028" has the buyer and the pool, not the viewer; the buyer's has the viewer).
 */
describe('owr-s1-c5: New group for every customer person — a group of its own, read only by its people and the buyer', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const made = { viewer: '', ownerOnly: '', otherCustomer: '', viewerIn: '' }
  const groupKeys = async (who: Browser) => {
    const answer = await who.get('/portal/chat/conversations?tab=GROUPS&limit=50')
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    return (answer.body.rows as Json[]).filter((row) => row.key.recordType === 'ChatGroup').map((row) => row.key.recordId as string)
  }

  it('a Viewer starts a group alone: 201, the maker its only person, one audit row; the pick list stays the buyer\'s (403)', async () => {
    // Groups the viewer is NOT in: the owner's (with the buyer) and one of customer B. One the viewer IS in: the owner's with the viewer.
    made.ownerOnly = (await createOfficeGroup(asOwner(), { partyId: world.p1, name: 'Made-up Owner and buyer', people: [world.people.buyer.id] })).group.key.recordId
    made.viewerIn = (await createOfficeGroup(asOwner(), { partyId: world.p1, name: 'Made-up With the viewer', people: [world.people.viewer.id] })).group.key.recordId
    const other = await buyerB.send('POST', '/portal/chat/groups', { name: 'Made-up Customer B room', people: [] })
    expect(other.status, JSON.stringify(other.body)).toBe(201)
    made.otherCustomer = other.body.group.key.recordId

    const answer = await viewer.send('POST', '/portal/chat/groups', { name: 'Made-up Viewer room', people: [] })
    expect(answer.status, JSON.stringify(answer.body)).toBe(201)
    made.viewer = answer.body.group.key.recordId
    expect(answer.body.row).toMatchObject({ kind: 'GROUP', title: { groupName: 'Made-up Viewer room' }, memberCount: 1 })
    expect(await groupRow(made.viewer)).toMatchObject({ partyId: world.p1, createdById: world.people.viewer.id, deletedAt: null, version: 1 })
    expect(await membersOf(made.viewer)).toEqual([world.people.viewer.id])
    expect(await auditsOf(made.viewer, 'threads.chatGroup.create')).toBe(1)
    expect((await viewer.get('/portal/chat/pick-list')).status).toBe(403)
  })

  it('neither right → 403, nothing made: a customer person with only "can comment", a supplier\'s order desk', async () => {
    const before = (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "ChatGroup" WHERE "tenantId" = $1`, [world.tenantId]))[0]!.n
    expect((await commentOnly.send('POST', '/portal/chat/groups', { name: 'Made-up comment room', people: [] })).status).toBe(403)
    expect((await supplier.send('POST', '/portal/chat/groups', { name: 'Made-up supplier room', people: [] })).status).toBe(403)
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "ChatGroup" WHERE "tenantId" = $1`, [world.tenantId]))[0]!.n).toBe(before)
  })

  it('THE WALL: the Viewer\'s list holds its own group and the groups it is in — never another group of its customer, never customer B\'s', async () => {
    const keys = await groupKeys(viewer)
    expect(keys).toEqual(expect.arrayContaining([made.viewer, made.viewerIn]))
    expect(keys).not.toContain(made.ownerOnly)
    expect(keys).not.toContain(made.otherCustomer)
    // Every group of the list is one the viewer is in (the membership wall, not portal.chatGroups.start).
    const memberOf = new Set((await admin<{ groupId: string }>(`SELECT "groupId" FROM "ChatGroupMember" WHERE "userId" = $1 AND "endedAt" IS NULL`, [world.people.viewer.id])).map((row) => row.groupId))
    expect(keys.every((key) => memberOf.has(key))).toBe(true)
    // Opened by its id: 404 for a group it is not in, of its customer or another's (nothing of it leaks).
    for (const id of [made.ownerOnly, made.otherCustomer]) {
      const read = await viewer.get(`/portal/threads/ChatGroup/${id}`)
      expect(read.status).toBe(404)
      expect(JSON.stringify(read.body)).not.toMatch(/Owner and buyer|Customer B room/)
    }
    expect((await viewer.get(`/portal/threads/ChatGroup/${made.viewer}`)).status).toBe(200)
  })

  it('the buyer still reads every group of its customer (D2 a) — the Viewer\'s too; customer B never sees it', async () => {
    expect(await groupKeys(buyer)).toEqual(expect.arrayContaining([made.viewer, made.ownerOnly, made.viewerIn]))
    const keysB = await groupKeys(buyerB)
    expect(keysB).toContain(made.otherCustomer)
    expect(keysB).not.toContain(made.viewer)
    expect((await buyerB.get(`/portal/threads/ChatGroup/${made.viewer}`)).status).toBe(404)
  })

  it('a group of its own is start only (P mayRename / mayDelTopic): the Viewer neither renames nor deletes it (403), nothing changes', async () => {
    const before = await groupRow(made.viewer)
    const renamed = await viewer.send('PATCH', `/portal/chat/groups/${made.viewer}`, { version: 1, name: 'Made-up renamed' })
    expect(renamed.status).toBe(403)
    expect((await viewer.send('DELETE', `/portal/chat/groups/${made.viewer}?version=1`, undefined)).status).toBe(403)
    expect(await groupRow(made.viewer)).toEqual(before)
  })

  it('owr-s1-c4b in a write\'s answer row too: a person added (a quiet line) is the group\'s last line after a rename — never unread', async () => {
    await officeAddPerson(asOwner(), { type: 'ChatGroup', id: made.viewerIn }, PEOPLE.pool.id)
    const version = (await groupRow(made.viewerIn))!.version
    const answer = await changeOfficeGroup(asOwner(), made.viewerIn, { version, tone: 'emerald' })
    expect(answer.row?.last?.event?.key).toBe('quiet.personAdded')
    expect(answer.row?.unread).toBe(0)
  })
})
