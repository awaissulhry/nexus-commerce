import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { callerFor, command } from '../../core/command'
import { SLOW_TEST_TIMEOUT_MS } from '../../testing/timeouts'
import { useAbuseGuard } from '../abuse/guard'
import { usePortalOptions } from '../auth/portal/service'
import { freshGuard } from '../auth/portal/testing/portal'
import { startHarness, type Browser, type Harness } from '../auth/sessions/testing/harness'
import { systemContext } from '../outbox/system'
import { partnerFanOut } from '../portal/notifications/fan-out'
import { unsubscribeKeyOf } from '../portal/notifications/mail'
import { inTenant, partnerWorld, signIn, type PartnerWorld, type Person } from '../search/partner/testing/world'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { postFactoryMessage } from './factory-message'

/**
 * owr-s1-1 step 5 (S1 THE CHAT; S1-contract § 2 "Exported writer — for S2's G1 'Ask the customer'"): postFactoryMessage inside a
 * caller's command, on the local stack — every base seed in one namespace, real portal sign-ins, the partner role's row-level security,
 * the portal's news as the worker's fan-out makes it. Customer B is the seeds' P3 with a buyer of its own. Every name is made up. Run
 * with `node scripts/factory/run-pg-tests.mjs platform/threads/factory-message`.
 */

let h: Harness
let world: PartnerWorld
let buyer: Browser
let buyerB: Browser
const NS = 'owr-s1-factory-message'
const ACTOR = newId()

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const idOf = async (table: string, number: string): Promise<string> => (await admin<{ id: string }>(`SELECT id FROM "${table}" WHERE "tenantId" = $1 AND number = $2`, [world.tenantId, number]))[0]!.id
/** The caller's command (S2's "Ask the customer" calls the writer from its own), as the office person who pressed it. */
const asTheCaller = (input: Parameters<typeof postFactoryMessage>[1]) =>
  command(callerFor(h.database, { audience: 'office', tenantId: world.tenantId, actorId: ACTOR, grants: [], requestId: newId() }), { name: 'production.calls.askCustomer', input: { ...input } }, async (tools) => postFactoryMessage(tools, input))
const messageCount = async () => (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Message" WHERE "tenantId" = $1`, [world.tenantId]))[0]!.n

const seeded = { so1: '', draft: '', p3: '' }
const BODY = 'Made-up: is the left sleeve logo 8 cm or 10 cm wide?'

beforeAll(async () => {
  h = await startHarness('owr_s1_fmsg') // owr-s1-18: the label held 22 characters (at most 20: "Bad test database label"), so the file never ran
  h.clock.set(new Date())
  freshGuard(h)
  world = await partnerWorld(h, NS)
  seeded.p3 = seedUuid(NS, 'party:P3')
  seeded.so1 = await idOf('SalesOrder', 'SEED-SO-0001')
  seeded.draft = (await admin<{ id: string }>(`SELECT id FROM "PortalOrderRequest" WHERE "tenantId" = $1 AND "partyId" = $2 AND status = 'DRAFT' ORDER BY id LIMIT 1`, [world.tenantId, world.p1]))[0]!.id
  await inTenant(h, world, (client) => client.user.create({ data: { id: ACTOR, email: `asker.${NS}@example.com`, displayName: 'Made-up Asker', status: 'ACTIVE', audience: 'OFFICE', locale: 'en' }, select: { id: true } }))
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

describe('postFactoryMessage (S2\'s G1 "Ask the customer")', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  let made: { messageId: string; threadId: string }
  let unreadBefore = 0

  it('one OUTBOUND PARTNER APP SYSTEM message, authorId and authorName null; actorId is in the audit row only', async () => {
    const before = (await buyer.get('/portal/chat/conversations?tab=ORDERS&limit=50')).body.rows.find((row: Json) => row.key.recordId === seeded.so1)
    unreadBefore = before?.unread ?? 0
    made = (await asTheCaller({ record: { type: 'SalesOrder', id: seeded.so1 }, bodyText: BODY, actorId: ACTOR })).result
    const [row] = await admin(`SELECT direction::text, audience::text, channel::text, "authorKind"::text AS "authorKind", "authorId", "authorName", "eventKey", "eventArgs", "partyId", "bodyText" FROM "Message" WHERE id = $1`, [made.messageId])
    expect(row).toEqual({ direction: 'OUTBOUND', audience: 'PARTNER', channel: 'APP', authorKind: 'SYSTEM', authorId: null, authorName: null, eventKey: null, eventArgs: null, partyId: world.p1, bodyText: BODY })
    const audits = await admin<{ action: string; after: Json; actorId: string | null }>(`SELECT action, after, "actorId" FROM "AuditLog" WHERE "tenantId" = $1 AND "recordType" = 'Message' AND "recordId" = $2`, [world.tenantId, made.messageId])
    expect(audits.find((audit) => audit.action === 'threads.factoryMessage')?.after).toMatchObject({ actorId: ACTOR, recordType: 'SalesOrder', recordId: seeded.so1 })
    // Who pressed it is in the audit row only: never in the message, its arguments or its event.
    const events = await admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'thread.message_posted' AND payload->>'messageId' = $2`, [world.tenantId, made.messageId])
    expect(events).toHaveLength(1)
    expect(events[0]!.payload).toMatchObject({ direction: 'OUTBOUND', audience: 'PARTNER', partyId: world.p1 })
    expect(JSON.stringify(events[0]!.payload)).not.toContain(ACTOR)
  })

  it('the portal reads it as "The factory" (hidden face)', async () => {
    const page = await buyer.get(`/portal/threads/SalesOrder/${seeded.so1}?limit=200`)
    expect(page.status, JSON.stringify(page.body)).toBe(200)
    const message = (page.body.messages as Json[]).find((entry) => entry.id === made.messageId)!
    expect(message).toMatchObject({ side: 'COMPANY', channel: 'APP', author: { name: null, hidden: true, mine: false }, body: BODY })
    expect(JSON.stringify(page.body)).not.toContain('Made-up Asker')
    expect(JSON.stringify(page.body)).not.toContain(ACTOR)
  })

  it('it counts as unread for the customer and rings (the event + the portal notification as a reply)', async () => {
    const row = (await buyer.get('/portal/chat/conversations?tab=ORDERS&limit=50')).body.rows.find((entry: Json) => entry.key.recordId === seeded.so1)
    expect(row).toMatchObject({ last: { messageId: made.messageId, kind: 'SYSTEM', author: { name: null, hidden: true } } })
    expect(row.unread).toBe(unreadBefore + 1)
    // The portal's news, as the worker's fan-out makes it from the event: the customer's readers are told, as of a reply in the portal.
    const [event] = await admin(`SELECT * FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'thread.message_posted' AND payload->>'messageId' = $2`, [world.tenantId, made.messageId])
    if (!event) throw new Error('owr-s1-1: no thread.message_posted event for the factory message')
    const envelope = { eventId: event.id, type: event.type, version: event.version, context: event.context, tenantId: event.tenantId, companyId: event.companyId, siteId: event.siteId, subject: event.subject, correlationId: event.correlationId, causationId: event.causationId, source: event.source, occurredAt: new Date(event.occurredAt).toISOString(), payload: event.payload }
    await partnerFanOut(callerFor(h.database, systemContext(world.tenantId, `owr-fm-${newId()}`)), envelope as never, { clock: h.clock, unsubscribeKey: unsubscribeKeyOf(h.auth.secrets) })
    const told = await admin<{ userId: string; messageKey: string; partyId: string }>(`SELECT "userId", "messageKey", "partyId" FROM "Notification" WHERE "tenantId" = $1 AND anchor = $2`, [world.tenantId, `message:${made.messageId}`])
    expect(told.map((notice) => notice.userId)).toContain(world.people.buyer.id)
    for (const notice of told) expect(notice).toMatchObject({ messageKey: 'portal.message.posted', partyId: world.p1 })
  })

  it('a DRAFT request → refused, nothing written', async () => {
    const before = await messageCount()
    await expect(asTheCaller({ record: { type: 'PortalOrderRequest', id: seeded.draft }, bodyText: BODY, actorId: ACTOR })).rejects.toThrow()
    expect(await messageCount()).toBe(before)
    expect(await admin(`SELECT id FROM "AuditLog" WHERE "tenantId" = $1 AND action = 'threads.factoryMessage' AND after->>'recordId' = $2`, [world.tenantId, seeded.draft])).toEqual([])
    // An empty text and an unknown order: refused too.
    await expect(asTheCaller({ record: { type: 'SalesOrder', id: seeded.so1 }, bodyText: '   ', actorId: ACTOR })).rejects.toThrow()
    await expect(asTheCaller({ record: { type: 'SalesOrder', id: newId() }, bodyText: BODY, actorId: ACTOR })).rejects.toThrow()
    expect(await messageCount()).toBe(before)
  })

  it('the party is the record\'s, never an input (BRAND WALL)', async () => {
    const [thread] = await admin<{ partyId: string }>(`SELECT "partyId" FROM "Thread" WHERE id = $1`, [made.threadId])
    expect(thread!.partyId).toBe(world.p1)
    expect((await buyerB.get(`/portal/threads/SalesOrder/${seeded.so1}`)).status).toBe(404)
    const rows = (await buyerB.get('/portal/chat/conversations?limit=50')).body.rows
    expect(JSON.stringify(rows)).not.toContain(BODY)
    expect(JSON.stringify(rows)).not.toContain(seeded.so1)
  })
})
