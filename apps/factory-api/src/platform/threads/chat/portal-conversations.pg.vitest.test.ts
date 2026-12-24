import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { callerFor, command } from '../../../core/command'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../../auth/portal/service'
import { freshGuard } from '../../auth/portal/testing/portal'
import { startHarness, type Browser, type Harness } from '../../auth/sessions/testing/harness'
import { inTenant, partnerWorld, signIn, type PartnerWorld, type Person } from '../../search/partner/testing/world'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { ensureThread, writeMessage } from '../threads'
import { writeQuietLine } from '../quiet-lines' // owr-s1-c4b

/**
 * owr-s1-1 step 3 (S1 THE CHAT; LF2 plan/S1-contract.md § 2 GET /portal/chat/conversations, /portal/chat/count): the portal's chat
 * list on the local stack, through the real app — the base seeds in one namespace (owr-b-1's P1 groups "Sizes and fit" with P1's
 * buyer and the owner in it, "Logos 2027" with the owner), real portal sign-ins by e-mail code, the partner role's row-level security.
 * Customer B is the seeds' P3 with a buyer of its own. Every name is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs platform/threads/chat/portal-conversations`.
 */

let h: Harness
let world: PartnerWorld
let buyer: Browser
let viewer: Browser
let buyerB: Browser
const NS = 'owr-s1-pc'

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const idOf = async (table: string, number: string): Promise<string> => (await admin<{ id: string }>(`SELECT id FROM "${table}" WHERE "tenantId" = $1 AND number = $2`, [world.tenantId, number]))[0]!.id
const office = () => callerFor(h.database, { audience: 'office', tenantId: world.tenantId, actorId: world.officeId, grants: [], requestId: newId() })
const key = (row: Json): string => `${row.key.recordType}:${row.key.recordId}`

async function allPages(browser: Browser, tab: string, limit: number): Promise<Json[]> {
  const rows: Json[] = []
  let cursor: string | null = null
  for (let page = 0; page < 200; page += 1) {
    const answer = await browser.get(`/portal/chat/conversations?tab=${tab}&limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    rows.push(...answer.body.rows)
    cursor = answer.body.nextCursor
    if (!cursor) break
  }
  return rows
}

/** A message written as the office does (the threads seam): an internal note, or a reply the party reads in its portal. */
async function officeWrites(type: string, recordId: string, direction: 'INTERNAL_NOTE' | 'OUTBOUND', body: string): Promise<string> {
  const { result } = await command(office(), { name: 'test.officeWrites', input: { type, recordId, direction, body } }, async (tools) => {
    const { thread } = await ensureThread(tools, { type, id: recordId }, world.officeId)
    const row = await writeMessage(tools, thread, { direction, channel: direction === 'OUTBOUND' ? 'PORTAL' : 'APP', author: { kind: 'USER', id: world.officeId, name: 'Seed Owner' }, bodyText: body })
    return row.id
  })
  return result
}

const seeded = { so1: '', so2: '', so3: '', rq1: '', rq2: '', rq3: '', drafts: [] as string[], sizes: '', logos: '', p3: '' }

beforeAll(async () => {
  h = await startHarness('owr_s1_portal_chat')
  h.clock.set(new Date())
  freshGuard(h)
  world = await partnerWorld(h, NS)
  seeded.p3 = seedUuid(NS, 'party:P3')
  seeded.so1 = await idOf('SalesOrder', 'SEED-SO-0001')
  seeded.so2 = await idOf('SalesOrder', 'SEED-SO-0002')
  seeded.so3 = await idOf('SalesOrder', 'SEED-SO-0003')
  seeded.rq1 = await idOf('PortalOrderRequest', 'SEED-RQ-0001')
  seeded.rq2 = await idOf('PortalOrderRequest', 'SEED-RQ-0002')
  seeded.rq3 = await idOf('PortalOrderRequest', 'SEED-RQ-0003')
  seeded.drafts = (await admin<{ id: string }>(`SELECT id FROM "PortalOrderRequest" WHERE "tenantId" = $1 AND "partyId" = $2 AND status = 'DRAFT'`, [world.tenantId, world.p1])).map((row) => row.id)
  seeded.sizes = (await admin<{ id: string }>(`SELECT id FROM "ChatGroup" WHERE "tenantId" = $1 AND name = 'Sizes and fit'`, [world.tenantId]))[0]!.id
  seeded.logos = (await admin<{ id: string }>(`SELECT id FROM "ChatGroup" WHERE "tenantId" = $1 AND name = 'Logos 2027'`, [world.tenantId]))[0]!.id
  // Customer B (the seeds' P3): its portal on and a buyer of its own.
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

describe('the portal chat list', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('General is first, also with no message; a portal row has neither companyId nor party', async () => {
    const rows = await allPages(buyer, 'ALL', 50)
    expect(rows[0]).toMatchObject({ key: { recordType: 'Party', recordId: world.p1 }, kind: 'GENERAL', title: { companyName: expect.any(String), customerName: null }, picture: { kind: 'GENERAL' } })
    for (const row of rows) {
      expect(row, key(row)).not.toHaveProperty('companyId')
      expect(row, key(row)).not.toHaveProperty('party')
      expect(row.title.ref, key(row)).toBeNull()
    }
    expect(JSON.stringify(rows)).not.toContain('SEED-SO-0001')
  })

  it('every order of the party is listed, drafts too for a draft keeper', async () => {
    const keys = (await allPages(buyer, 'ORDERS', 50)).map(key)
    for (const orderId of [seeded.so1, seeded.so2, seeded.so3]) expect(keys).toContain(`SalesOrder:${orderId}`)
    expect(keys).toContain(`PortalOrderRequest:${seeded.rq1}`)
    expect(keys).not.toContain(`PortalOrderRequest:${seeded.rq2}`)
    expect(seeded.drafts.length).toBeGreaterThan(0)
    for (const draft of seeded.drafts) expect(keys).toContain(`PortalOrderRequest:${draft}`)
  })

  it('their sent order that we answered with a quote keeps its chat while the quote stands, as on the Orders page', async () => {
    const past = (sql: string) => admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; ${sql}; END $$`)
    const quote = newId()
    await past(`
      INSERT INTO "Quote" SELECT q.* FROM (SELECT to_jsonb(o) || jsonb_build_object('id', '${quote}', 'number', 'SEED-QT-9001', 'customerSeq', 9001, 'status', 'SENT', 'partyId', '${world.p1}') AS made FROM "Quote" o WHERE o."tenantId" = '${world.tenantId}' LIMIT 1) one, jsonb_populate_record(NULL::"Quote", one.made) q;
      INSERT INTO "QuoteVersion" SELECT v.* FROM (SELECT to_jsonb(o) || jsonb_build_object('id', '${newId()}', 'quoteId', '${quote}', 'status', 'SENT', 'sentAt', now(), 'validUntil', '2099-01-22', 'partyId', '${world.p1}') AS made FROM "QuoteVersion" o WHERE o."tenantId" = '${world.tenantId}' LIMIT 1) one, jsonb_populate_record(NULL::"QuoteVersion", one.made) v;
      UPDATE "PortalOrderRequest" SET status = 'ACCEPTED', "decidedAt" = now(), "quoteId" = '${quote}' WHERE id = '${seeded.rq1}'`)
    const row = async (browser: Browser, tab = 'ORDERS') => (await allPages(browser, tab, 50)).find((one) => key(one) === `PortalOrderRequest:${seeded.rq1}`)
    expect(await row(buyer)).toMatchObject({ life: { life: 'SENT', note: 'QUOTE' }, title: { ref: null }, last: null })
    expect(await row(buyerB, 'ALL')).toBeUndefined()
    await officeWrites('PortalOrderRequest', seeded.rq1, 'OUTBOUND', 'Made-up: here is our quote.')
    expect(await row(buyer)).toMatchObject({ unread: 1, last: { excerpt: 'Made-up: here is our quote.' } })
    await past(`UPDATE "QuoteVersion" SET "validUntil" = '2020-01-22' WHERE "quoteId" = '${quote}'`)
    expect(await row(buyer)).toBeUndefined()
    await past(`UPDATE "PortalOrderRequest" SET status = 'SENT', "decidedAt" = NULL, "quoteId" = NULL WHERE id = '${seeded.rq1}'`)
    expect(await row(buyer)).toBeDefined()
  })

  it('a draft that we started and that holds nothing yet is no chat of theirs; as soon as it holds something, or when they asked for it, it is', async () => {
    const draft = newId()
    const past = (sql: string) => admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; ${sql}; END $$`)
    await past(`INSERT INTO "PortalOrderRequest" (id, "tenantId", "companyId", "partyId", number, status, "createdById") VALUES ('${draft}', '${world.tenantId}', '${world.companyA}', '${world.p1}', 'SEED-RQ-9002', 'DRAFT', '${world.officeId}')`)
    const listed = async () => (await allPages(buyer, 'ALL', 2)).map(key)
    const others = await listed()
    expect(others).not.toContain(`PortalOrderRequest:${draft}`)
    for (const own of seeded.drafts) expect(others).toContain(`PortalOrderRequest:${own}`)
    // One made from a request of theirs is theirs, also with nothing in it: they asked for it.
    await past(`UPDATE "PortalOrderRequest" SET "inquiryId" = '${newId()}' WHERE id = '${draft}'`)
    expect((await listed()).sort()).toEqual([...others, `PortalOrderRequest:${draft}`].sort())
    await past(`UPDATE "PortalOrderRequest" SET "inquiryId" = NULL WHERE id = '${draft}'`)
    expect(await listed()).toEqual(others)
    await past(`UPDATE "PortalOrderRequest" SET subject = 'Made-up: spring suits' WHERE id = '${draft}'`)
    expect((await listed()).sort()).toEqual([...others, `PortalOrderRequest:${draft}`].sort())
    await past(`DELETE FROM "PortalOrderRequest" WHERE id = '${draft}'`)
  })

  it('a Viewer does not list a draft', async () => {
    const keys = (await allPages(viewer, 'ALL', 50)).map(key)
    for (const draft of seeded.drafts) expect(keys).not.toContain(`PortalOrderRequest:${draft}`)
    expect(keys).toContain(`SalesOrder:${seeded.so1}`)
  })

  it('a portal person outside a group without portal.chatGroups.manage does not list it and reads 404; the buyer lists every group of its party', async () => {
    const viewerKeys = (await allPages(viewer, 'ALL', 50)).map(key)
    expect(viewerKeys.filter((value) => value.startsWith('ChatGroup:'))).toEqual([])
    expect((await viewer.get(`/portal/threads/ChatGroup/${seeded.sizes}`)).status).toBe(404)
    const buyerRows = await allPages(buyer, 'GROUPS', 50)
    expect(buyerRows.map(key)).toEqual(expect.arrayContaining([`ChatGroup:${seeded.sizes}`, `ChatGroup:${seeded.logos}`]))
    expect(buyerRows.find((row) => row.key.recordId === seeded.sizes)).toMatchObject({ title: { groupName: 'Sizes and fit', customerName: null }, memberCount: 2 })
    expect((await buyer.get(`/portal/threads/ChatGroup/${seeded.sizes}`)).status).toBe(200)
  })

  it('an office note is never `last`, never counted; a reply of an office person not given to the customer is "The factory"', async () => {
    const before = (await allPages(buyer, 'ORDERS', 50)).find((row) => row.key.recordId === seeded.so3)!
    const countBefore = (await buyer.get('/portal/chat/count')).body
    await officeWrites('SalesOrder', seeded.so3, 'INTERNAL_NOTE', 'Internal: keep this in the office.')
    const afterNote = (await allPages(buyer, 'ORDERS', 50)).find((row) => row.key.recordId === seeded.so3)!
    expect(afterNote.last?.messageId ?? null).toBe(before.last?.messageId ?? null)
    expect(afterNote.unread).toBe(before.unread)
    expect((await buyer.get('/portal/chat/count')).body).toEqual(countBefore)
    expect(JSON.stringify(afterNote)).not.toContain('keep this in the office')
    const reply = await officeWrites('SalesOrder', seeded.so3, 'OUTBOUND', 'Made-up: your order ships next week.')
    const rows = await allPages(buyer, 'ALL', 50)
    // General first, then the newest chat with a message.
    expect(rows[1]!.key).toEqual({ recordType: 'SalesOrder', recordId: seeded.so3 })
    expect(rows[1]!.last).toMatchObject({ messageId: reply, author: { name: null, hidden: true, you: false }, excerpt: 'Made-up: your order ships next week.' })
    expect(rows[1]!.unread).toBe(before.unread + 1)
    expect(JSON.stringify(rows[1])).not.toContain('Seed Owner')
    expect(JSON.stringify(rows[1])).not.toContain(world.officeId)
    const count = (await buyer.get('/portal/chat/count')).body
    expect(count.unread).toBe(countBefore.unread + 1)
  })

  it('BRAND WALL: customer B lists, counts and opens none of customer A\'s groups or orders', async () => {
    const rows = await allPages(buyerB, 'ALL', 50)
    expect(rows[0]).toMatchObject({ key: { recordType: 'Party', recordId: seeded.p3 } })
    const text = JSON.stringify(rows)
    for (const marker of [world.p1, seeded.so1, seeded.so2, seeded.so3, seeded.rq1, seeded.sizes, seeded.logos, 'Sizes and fit', 'Logos 2027', 'ships next week', ...seeded.drafts]) expect(text).not.toContain(marker)
    expect((await buyerB.get(`/portal/threads/ChatGroup/${seeded.sizes}`)).status).toBe(404)
    expect((await buyerB.get(`/portal/threads/SalesOrder/${seeded.so1}`)).status).toBe(404)
    const count = await buyerB.get('/portal/chat/count')
    expect(count.status).toBe(200)
    expect(count.body).toMatchObject({ unread: 0, mentions: 0 })
  })

  it('the cursor pages with no row twice or lost', async () => {
    const big = (await allPages(buyer, 'ALL', 50)).map(key)
    const small = (await allPages(buyer, 'ALL', 1)).map(key)
    expect(small).toEqual(big)
    expect(new Set(small).size).toBe(small.length)
  })
})

/**
 * owr-s1-c4b (finish audit CHAT row 5, the lead's A 12-03; prototype chat.js:50 previewOf → sysLine): a quiet line IS the chat's last
 * line — still never unread — and the portal's row names who made it only by THE face rule (C2): "The factory" (who null) for an office
 * person not given to the customer, their name once the owner gives them (PartyOfficePerson); never an id, never a price.
 */
describe('owr-s1-c4b: a quiet line as the chat\'s last line', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the last line is the quiet line (never unread); who by THE face rule; the line\'s words; the list ordered by it', async () => {
    const sales = { id: newId(), name: 'Sam Sales (made up)' }
    await inTenant(h, world, (client) => client.user.create({ data: { id: sales.id, email: `sam.sales.${NS}@example.com`, displayName: sales.name, status: 'ACTIVE', locale: 'en' }, select: { id: true } }))
    const order = (await admin<{ companyId: string }>(`SELECT "companyId" FROM "SalesOrder" WHERE id = $1`, [seeded.so2]))[0]!
    const line = (await admin<{ id: string; description: string | null; quantity: number; style: string; colour: string }>(
      `SELECT l.id, l.description, l.quantity, s.name AS style, c.name AS colour FROM "SalesOrderLine" l JOIN "Style" s ON s.id = l."styleId" JOIN "Colourway" c ON c.id = l."colourwayId" WHERE l."orderId" = $1 ORDER BY l.seq LIMIT 1`,
      [seeded.so2],
    ))[0]!
    const words = { words: line.description?.trim() || [line.style, line.colour].filter((part) => part && part.trim() !== '').join(' '), pieces: line.quantity }
    const quiet = async (eventKey: 'quiet.lineAdded' | 'quiet.lineChanged') =>
      (await command(office(), { name: 'test.quiet', input: { eventKey } }, async (tools) => writeQuietLine(tools, { record: { type: 'SalesOrder', id: seeded.so2 }, eventKey, eventArgs: { lineId: line.id }, actorId: sales.id }))).result!
    const rowOf = async () => (await allPages(buyer, 'ORDERS', 50)).find((row) => row.key.recordId === seeded.so2)!

    const before = await rowOf()
    await officeWrites('SalesOrder', seeded.so2, 'OUTBOUND', 'Made-up: between two quiet lines.')
    const first = await quiet('quiet.lineAdded')
    const after = await rowOf()
    expect(after.last.messageId).toBe(first)
    expect(after.last.event).toMatchObject({ key: 'quiet.lineAdded', who: null, line: words })
    expect(after.last.event.args).not.toHaveProperty('actorId')
    expect(JSON.stringify(after.last)).not.toContain(sales.id)
    expect(JSON.stringify(after.last)).not.toMatch(/price|amount|unitPrice/i)
    expect(after.unread).toBe(before.unread + 1) // the reply between counts; the quiet line never does
    // The list is ordered by it: the order with the newest quiet line is the first order row.
    expect((await allPages(buyer, 'ORDERS', 50))[0]!.key).toEqual({ recordType: 'SalesOrder', recordId: seeded.so2 })

    await admin(`INSERT INTO "PartyOfficePerson" (id, "tenantId", "companyId", "partyId", "userId", version) VALUES ($1, $2, $3, $4, $5, 1)`, [newId(), world.tenantId, order.companyId, world.p1, sales.id])
    await officeWrites('SalesOrder', seeded.so2, 'OUTBOUND', 'Made-up: between two quiet lines, again.')
    const second = await quiet('quiet.lineChanged')
    const named = await rowOf()
    expect(named.last.messageId).toBe(second)
    expect(named.last.event.who).toEqual({ name: sales.name, you: false })
    expect(named.last.event.line).toEqual(words)
    expect(JSON.stringify(named.last)).not.toContain(sales.id)
  })
})
