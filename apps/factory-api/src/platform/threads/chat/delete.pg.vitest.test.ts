import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { callerFor, command } from '../../../core/command'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../../auth/portal/service'
import { freshGuard } from '../../auth/portal/testing/portal'
import { startHarness, type Browser, type Harness } from '../../auth/sessions/testing/harness'
import { officeQuotes, partnerQuotes } from '../../email-out/digest/message-text'
import { inTenant, partnerWorld, signIn, type PartnerWorld, type Person } from '../../search/partner/testing/world'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { pinMessage } from '../pins'
import { postPortalReply } from '../replies'
import { ensureThread, postNote, readThread, writeMessage } from '../threads'
import { readTimeline } from '../timeline'
import { officeConversations } from './conversations'
import { deleteOfficeMessage } from './deletions'

/**
 * owr-s1-2 step 3 (S1 THE CHAT; R18, D1 a; core.js mayDelMe / mayDelAll; S1-contract § 1 "Message reads change", § 3): Delete for
 * everyone / for me, and the blank in EVERY read, on the local stack — every base seed in one namespace, real portal sign-ins, the partner
 * role's row-level security; the office through the reads and commands themselves. SEED-SO-0001 is P1's. Customer B is the seeds' P3 with
 * a buyer of its own; P1 also gets a portal Designer. Every name is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs platform/threads/chat/delete`.
 */

let h: Harness
let world: PartnerWorld
let buyer: Browser
let viewer: Browser
let designerP: Browser
let buyerB: Browser
const NS = 'owr-s2-delete'
const SECRET = 'Made-up: the secret words of the buyer.'
const LAST = 'Made-up: the last words of the buyer.'

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const grant = (permissions: readonly string[], parties: Grant['parties'] = 'all'): Grant => ({ permissions: permissions as Permission[], companies: 'all', sites: 'all', parties })
const READER = ['home.view', 'threads.read', 'threads.post', 'files.read', 'parties.view']
const PEOPLE = { sales: newId(), designer: newId() }
const office = (actorId: string, permissions: readonly string[]) => callerFor(h.database, { audience: 'office', tenantId: world.tenantId, actorId, grants: [grant(permissions)], requestId: newId() })
const asOwner = () => office(world.officeId, [...READER, 'orders.view', 'threads.manage', 'threads.groups.manage', 'threads.groups.manageOwn', 'threads.erased.read', 'audit.read'])
const asSales = () => office(PEOPLE.sales, [...READER, 'orders.view', 'threads.groups.manageOwn'])
const asDesigner = () => office(PEOPLE.designer, [...READER, 'orders.view.own'])
const portalPost = async (browser: Browser, body: Json): Promise<string> => {
  const posted = await browser.send('POST', `/portal/threads/SalesOrder/${seeded.so1}/messages`, body)
  expect(posted.status, JSON.stringify(posted.body)).toBe(201)
  return posted.body.message.id as string
}
const portalDelete = (browser: Browser, messageId: string, deleteFor: 'EVERYONE' | 'ME') => browser.send('POST', `/portal/chat/messages/${messageId}/delete`, { for: deleteFor })
const officeWrites = async (channel: 'PORTAL' | 'EMAIL', bodyText: string): Promise<string> =>
  (await command(asOwner(), { name: 'test.delete.officeWrites', input: { channel, bodyText } }, async (tools) => {
    const { thread } = await ensureThread(tools, { type: 'SalesOrder', id: seeded.so1 }, world.officeId)
    return (await writeMessage(tools, thread, { direction: 'OUTBOUND', channel, author: { kind: 'USER', id: world.officeId, name: 'Seed Owner' }, bodyText })).id
  })).result

const seeded = { so1: '', p3: '', secret: '', reply: '', last: '' }

beforeAll(async () => {
  h = await startHarness('owr_s2_delete')
  h.clock.set(new Date())
  freshGuard(h)
  world = await partnerWorld(h, NS)
  seeded.p3 = seedUuid(NS, 'party:P3')
  seeded.so1 = (await admin<{ id: string }>(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND number = 'SEED-SO-0001'`, [world.tenantId]))[0]!.id
  await inTenant(h, world, async (client) => {
    // owr-f1-s1: an own prefix — the portal Designer below is `designer.<NS>@example.com` (User_tenantId_email_key): with the bare name
    // the world never set up and every case of this file failed on its first user.
    for (const [name, id] of Object.entries(PEOPLE)) await client.user.create({ data: { id, email: `office.${name}.${NS}@example.com`, displayName: `Made-up ${name}`, status: 'ACTIVE', audience: 'OFFICE', locale: 'en' }, select: { id: true } })
  })
  // The office designer is ON SEED-SO-0001 (a follow).
  await admin(`INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason) VALUES ($1, $2, 'SalesOrder', $3, $4, 'CHOSE')`, [newId(), world.tenantId, seeded.so1, PEOPLE.designer])
  // A portal Designer of P1, and customer B (P3) with a buyer of its own.
  const designerPerson: Person = { id: newId(), email: `designer.${NS}@example.com`, name: 'Dina Designer' }
  const personB: Person = { id: newId(), email: `buyer.b.${NS}@example.com`, name: 'Bea Buyer' }
  await admin(
    `WITH turned AS (UPDATE "PortalSettings" SET "portalOn" = true WHERE "tenantId" = $2 AND "partyId" = $1 RETURNING id)
     INSERT INTO "PortalSettings" (id, "tenantId", "partyId", "portalOn", "createdAt", "updatedAt") SELECT $1, $2, $1, true, now(), now() WHERE NOT EXISTS (SELECT 1 FROM turned)`,
    [seeded.p3, world.tenantId],
  )
  await inTenant(h, world, async (client) => {
    for (const [person, partyId, key] of [[designerPerson, world.p1, 'customer-designer'], [personB, seeded.p3, 'customer-buyer']] as const) {
      await client.user.create({ data: { id: person.id, email: person.email, displayName: person.name, status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind: 'CUSTOMER', locale: 'en' }, select: { id: true } })
      const role = await client.role.findFirstOrThrow({ where: { audience: 'PARTNER', key }, select: { id: true } })
      await client.roleAssignment.create({ data: { id: newId(), userId: person.id, roleId: role.id, allCompanies: true, partyIds: [partyId], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
    }
  })
  // The customer's Designer writes in the chats too.
  await inTenant(h, world, async (client) => {
    const role = await client.role.findFirstOrThrow({ where: { audience: 'PARTNER', key: 'partner-comment' }, select: { id: true } })
    await client.roleAssignment.create({ data: { id: newId(), userId: designerPerson.id, roleId: role.id, allCompanies: true, partyIds: [world.p1], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
  })
  buyer = await signIn(h, world, world.people.buyer)
  viewer = await signIn(h, world, world.people.viewer)
  designerP = await signIn(h, world, designerPerson)
  buyerB = await signIn(h, world, personB)
  // The buyer's words, a reply quoting them, and its last words; the owner pins the first.
  seeded.secret = await portalPost(buyer, { body: SECRET })
  seeded.reply = await portalPost(buyer, { body: 'Made-up: about my words above.', replyToMessageId: seeded.secret })
  seeded.last = await portalPost(buyer, { body: LAST })
  await pinMessage(asOwner(), { type: 'SalesOrder', id: seeded.so1 }, seeded.secret)
}, 600_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('Delete for everyone / for me (owr-s1-2 step 3)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the owner deletes for everyone; twice → 200, one MessageErasure row; the live event carries ids only', async () => {
    const first = await deleteOfficeMessage(asOwner(), seeded.secret, 'EVERYONE')
    expect(first).toEqual({ messageId: seeded.secret, for: 'EVERYONE', mailed: false, words: null })
    expect(await deleteOfficeMessage(asOwner(), seeded.secret, 'EVERYONE')).toEqual(first)
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "MessageErasure" WHERE "messageId" = $1`, [seeded.secret]))[0]!.n).toBe(1)
    await deleteOfficeMessage(asOwner(), seeded.last, 'EVERYONE')
    // The text stays in the database (D1 a).
    expect((await admin<{ bodyText: string }>(`SELECT "bodyText" FROM "Message" WHERE id = $1`, [seeded.secret]))[0]!.bodyText).toBe(SECRET)
    const events = await admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'thread.message_deleted' AND payload->>'messageId' = $2`, [world.tenantId, seeded.secret])
    expect(events).toHaveLength(1)
    expect(Object.keys(events[0]!.payload).sort()).toEqual(['messageId', 'partyId', 'recordId', 'recordType', 'threadId'])
    expect(JSON.stringify(events[0]!.payload)).not.toContain('secret')
    const audits = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "tenantId" = $1 AND action = 'threads.messageDeleted' AND "recordId" = $2`, [world.tenantId, seeded.secret])
    expect(audits.length).toBeGreaterThan(0)
    expect(JSON.stringify(audits)).not.toContain('secret words')
  })

  it('after it, the buyer and sales read body \'\' and `deleted` (thread office + portal, the quote, the pins, the timeline, the lists); the owner alone reads deletedText', async () => {
    // The portal: the thread, the quote of the reply, the pins, the old list and the chat list.
    const page = await buyer.get(`/portal/threads/SalesOrder/${seeded.so1}?limit=200`)
    expect(page.status, JSON.stringify(page.body)).toBe(200)
    const of = (body: Json, id: string): Json => (body.messages as Json[]).find((message) => message.id === id)!
    expect(of(page.body, seeded.secret)).toMatchObject({ body: '', bodyHtml: null, attachments: [], deleted: { at: expect.any(String) } })
    expect(of(page.body, seeded.reply).replyTo).toMatchObject({ id: seeded.secret, deleted: true, excerpt: '' })
    expect(JSON.stringify(page.body)).not.toContain('secret words')
    expect(JSON.stringify(page.body)).not.toContain('deletedText')
    const pins = await buyer.get(`/threads/SalesOrder/${seeded.so1}/pins`)
    expect(pins.status, JSON.stringify(pins.body)).toBe(200)
    expect((pins.body.pins as Json[]).find((pin) => pin.messageId === seeded.secret)!.message).toMatchObject({ deleted: true, excerpt: '', attachmentCount: 0 })
    const list = await buyer.get('/portal/threads?limit=50')
    expect((list.body.conversations as Json[]).find((row) => row.record.id === seeded.so1)!.last).toMatchObject({ id: seeded.last, deleted: true, excerpt: '' })
    const chats = await buyer.get('/portal/chat/conversations?tab=ORDERS&limit=50')
    expect((chats.body.rows as Json[]).find((row) => row.key.recordId === seeded.so1)!.last).toMatchObject({ messageId: seeded.last, kind: 'DELETED', excerpt: null })
    // The designer on the order never read the customer's words: not the blank either (the designer's wall).
    const designerRead = await readThread(asDesigner(), { type: 'SalesOrder', id: seeded.so1 }, { limit: 200 })
    expect(designerRead.messages.map((message) => message.id)).not.toContain(seeded.secret)
    expect(JSON.stringify(designerRead)).not.toContain('secret words')
    // The office: sales reads the blank; the owner also reads who and the old text.
    for (const caller of [asSales()]) {
      const read = await readThread(caller, { type: 'SalesOrder', id: seeded.so1 }, { limit: 200 })
      const gone = read.messages.find((message) => message.id === seeded.secret)!
      expect(gone).toMatchObject({ body: '', bodyHtml: null, attachments: [], mentions: [], deleted: { at: expect.any(String) } })
      expect(gone).not.toHaveProperty('deletedText')
      expect(gone.deleted).not.toHaveProperty('byName')
      expect(JSON.stringify(read)).not.toContain('secret words')
      const timeline = await readTimeline(caller, { type: 'SalesOrder', id: seeded.so1 }, { kinds: ['message'] as const, limit: 200 })
      expect(timeline.entries.find((entry) => entry.id === seeded.secret)).toMatchObject({ excerpt: '', attachmentCount: 0, deleted: { at: expect.any(String) } })
      expect(JSON.stringify(timeline)).not.toContain('secret words')
    }
    const ownerRead = await readThread(asOwner(), { type: 'SalesOrder', id: seeded.so1 }, { limit: 200 })
    expect(ownerRead.messages.find((message) => message.id === seeded.secret)).toMatchObject({ body: '', deletedText: SECRET, deleted: { byName: 'Seed Owner' } })
    const ownerTimeline = await readTimeline(asOwner(), { type: 'SalesOrder', id: seeded.so1 }, { kinds: ['message'] as const, limit: 200 })
    expect(ownerTimeline.entries.find((entry) => entry.id === seeded.secret)).toMatchObject({ excerpt: '', deletedText: SECRET })
    const officeRow = (await officeConversations(asSales(), { tab: 'ORDERS', limit: 50 })).rows.find((row) => row.key.recordId === seeded.so1)!
    expect(officeRow.last).toMatchObject({ messageId: seeded.last, kind: 'DELETED', excerpt: null })
  })

  it('no mail quote names it (officeQuotes / partnerQuotes)', async () => {
    const notice = newId()
    const quotes = await h.database.withScope({ audience: 'office', tenantId: world.tenantId, actorId: world.officeId }, async (client) => ({
      office: await officeQuotes(client, { audience: 'office', tenantId: world.tenantId, grants: [grant([...READER, 'orders.view'])] }, world.officeId, [{ id: notice, params: { messageId: seeded.secret } }]),
      partner: await partnerQuotes(client, world.p1, [{ id: notice, anchor: `message:${seeded.secret}` }]),
    }))
    expect(quotes.office.has(notice)).toBe(false)
    expect(quotes.partner.has(notice)).toBe(false)
  })

  it('the buyer\'s Delete for everyone of a factory message → 403 DELETE_OWN_ONLY; Delete for me hides it for the buyer alone', async () => {
    const factory = await officeWrites('PORTAL', 'Made-up: the factory speaks.')
    const refused = await portalDelete(buyer, factory, 'EVERYONE')
    expect(refused.status, JSON.stringify(refused.body)).toBe(403)
    expect(refused.body.error.issues).toEqual([expect.objectContaining({ path: 'refusal/DELETE_OWN_ONLY' })])
    const hidden = await portalDelete(buyer, factory, 'ME')
    expect(hidden.status, JSON.stringify(hidden.body)).toBe(200)
    expect(hidden.body).toMatchObject({ messageId: factory, for: 'ME', mailed: false })
    const buyerPage = await buyer.get(`/portal/threads/SalesOrder/${seeded.so1}?limit=200`)
    expect((buyerPage.body.messages as Json[]).map((message) => message.id)).not.toContain(factory)
    const viewerPage = await viewer.get(`/portal/threads/SalesOrder/${seeded.so1}?limit=200`)
    expect((viewerPage.body.messages as Json[]).find((message) => message.id === factory)).toMatchObject({ body: 'Made-up: the factory speaks.' })
    expect((await readThread(asSales(), { type: 'SalesOrder', id: seeded.so1 }, { limit: 200 })).messages.map((message) => message.id)).toContain(factory)
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "MessageHide" WHERE "messageId" = $1`, [factory]))[0]!.n).toBe(1)
    // The buyer deletes its own post for everyone.
    const own = await portalPost(buyer, { body: 'Made-up: my own words, gone soon.' })
    expect((await portalDelete(buyer, own, 'EVERYONE')).status).toBe(200)
    expect((await viewer.get(`/portal/threads/SalesOrder/${seeded.so1}?limit=200`)).body.messages.find((message: Json) => message.id === own)).toMatchObject({ body: '', deleted: { at: expect.any(String) } })
  })

  it('an OUTBOUND e-mail → mailed: true + the words; it is blanked anyway', async () => {
    const mail = await officeWrites('EMAIL', 'Made-up: a mail that went out.')
    const answer = await deleteOfficeMessage(asOwner(), mail, 'EVERYONE')
    expect(answer).toEqual({ messageId: mail, for: 'EVERYONE', mailed: true, words: { en: 'The email was sent already.', it: "L'email è già stata inviata." } })
    const page = await buyer.get(`/portal/threads/SalesOrder/${seeded.so1}?limit=200`)
    expect((page.body.messages as Json[]).find((message) => message.id === mail)).toMatchObject({ body: '', deleted: { at: expect.any(String) } })
  })

  it('everybody deletes their OWN message for everyone, without a right for it: a colleague of the office, a designer’s note, every person of the customer; the line stays, the owner alone reads what it said', async () => {
    const at = { type: 'SalesOrder', id: seeded.so1 }
    const bySales = (await postPortalReply(asSales(), at, { body: 'Made-up: Sales wrote this.' })).message.id
    const byDesigner = (await postNote(asDesigner(), at, { body: 'Made-up: the designer’s own note.' })).message.id
    // Not each other’s.
    await expect(deleteOfficeMessage(asDesigner(), bySales, 'EVERYONE')).rejects.toBeInstanceOf(Error)
    await expect(deleteOfficeMessage(asSales(), byDesigner, 'EVERYONE')).rejects.toMatchObject({ code: 'forbidden' })
    expect(await deleteOfficeMessage(asSales(), bySales, 'EVERYONE')).toMatchObject({ messageId: bySales, for: 'EVERYONE' })
    expect(await deleteOfficeMessage(asDesigner(), byDesigner, 'EVERYONE')).toMatchObject({ messageId: byDesigner, for: 'EVERYONE' })
    const byColleague = await portalPost(designerP, { body: 'Made-up: a colleague of the buyer.' })
    expect((await portalDelete(buyer, byColleague, 'EVERYONE')).status).toBe(403)
    expect((await portalDelete(designerP, byColleague, 'EVERYONE')).status).toBe(200)
    const customer = JSON.stringify((await buyer.get(`/portal/threads/SalesOrder/${seeded.so1}?limit=200`)).body)
    for (const words of ['Sales wrote this', 'own note', 'a colleague of the buyer']) expect(customer).not.toContain(words)
    const sales = (await readThread(asSales(), at, { limit: 200 })).messages
    for (const id of [bySales, byDesigner, byColleague]) expect(sales.find((message) => message.id === id)).toMatchObject({ body: '', deleted: { at: expect.any(String) } })
    expect((await readThread(asOwner(), at, { limit: 200 })).messages.find((message) => message.id === bySales)).toMatchObject({ deletedText: 'Made-up: Sales wrote this.' })
  })

  it('sales, a designer, a portal Viewer or Designer delete no message of another person (403); a quiet or system line is never deleted', async () => {
    const target = await officeWrites('PORTAL', 'Made-up: nobody but the owner deletes this.')
    await expect(deleteOfficeMessage(asSales(), target, 'ME')).rejects.toMatchObject({ code: 'forbidden' })
    await expect(deleteOfficeMessage(asDesigner(), target, 'EVERYONE')).rejects.toMatchObject({ code: 'forbidden' })
    expect((await portalDelete(viewer, target, 'ME')).status).toBe(403)
    expect((await portalDelete(designerP, target, 'ME')).status).toBe(403)
    const quiet = (await admin<{ id: string }>(`SELECT m.id FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordId" = $1 AND m."authorKind" = 'SYSTEM' ORDER BY m.at DESC LIMIT 1`, [seeded.so1]))[0]
    if (quiet) await expect(deleteOfficeMessage(asOwner(), quiet.id, 'EVERYONE')).rejects.toMatchObject({ code: 'conflict', issues: [{ path: 'refusal/SYSTEM_LINE' }] })
  })

  it('BRAND WALL: customer B deleting A\'s message → 404; a floor or link session → refused', async () => {
    const refused = await portalDelete(buyerB, seeded.reply, 'ME')
    expect(refused.status).toBe(404)
    expect((await portalDelete(buyerB, seeded.reply, 'EVERYONE')).status).toBe(404)
    expect(JSON.stringify(refused.body)).not.toContain('about my words')
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "MessageErasure" WHERE "messageId" = $1`, [seeded.reply]))[0]!.n).toBe(0)
    const site = (await admin<{ id: string }>(`SELECT id FROM "Site" WHERE "tenantId" = $1 ORDER BY id LIMIT 1`, [world.tenantId]))[0]!.id
    const floor = callerFor(h.database, { audience: 'floor', tenantId: world.tenantId, actorId: newId(), siteId: site, deviceId: newId(), grants: [grant(['threads.erased.read'])], requestId: newId() })
    await expect(deleteOfficeMessage(floor, seeded.reply, 'ME')).rejects.toMatchObject({ code: 'forbidden' })
    const link = callerFor(h.database, { audience: 'link', tenantId: world.tenantId, linkId: newId(), partyId: world.p1, record: { type: 'SalesOrder', id: seeded.so1 }, grants: [grant(['portal.chatGroups.manage'], [world.p1])], requestId: newId() })
    await expect(deleteOfficeMessage(link, seeded.reply, 'ME')).rejects.toMatchObject({ code: 'forbidden' })
  })
})
