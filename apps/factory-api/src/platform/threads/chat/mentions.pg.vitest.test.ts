import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../../auth/portal/service'
import { freshGuard } from '../../auth/portal/testing/portal'
import { startHarness, type Browser, type Harness } from '../../auth/sessions/testing/harness'
import { postPortalReply } from '../replies'
import { postNote } from '../threads'
import { unreadOf } from './conversations'
import { adminOf, DESIGNER, everywhere, groupOf, idOf, officeAs, onlyParty, onOrder, OWNER, pooled, portalAs, SALES, s3World, type S3World } from './testing/s3-world'

/**
 * owr-s1-3 s3.2 — @ mentions in the shared chat (S1-contract § 4 "Mentions"): an office reply to the customer and a portal post name
 * only people the chat's people read offers (`mentionable`); anyone else is 400 refusal/MENTION_NOT_IN_CHAT with nothing written.
 * Run with `node scripts/factory/run-pg-tests.mjs platform/threads/chat/mentions`. Written, not run.
 */

let h: Harness
let world: S3World
let buyer: Browser
let order = ''

const count = async (sql: string, values: unknown[]): Promise<number> => (await adminOf(h)<{ n: number }>(sql, values))[0]!.n
const messagesOf = (recordId: string) => count(`SELECT count(*)::int AS n FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordId" = $1`, [recordId])
const belled = (userId: string) => count(`SELECT count(*)::int AS n FROM "OutboxEvent" WHERE type = 'thread.user_mentioned' AND payload->>'userId' = $1`, [userId])
const reply = (body: string, mentions: string[]) => postPortalReply(officeAs(h, world, world.office.owner, everywhere(OWNER)), { type: 'SalesOrder', id: order }, { body, mentions }, `s3m-${newId()}`)
const portalPost = (browser: Browser, body: string, mentions: string[]) => browser.send('POST', `/portal/threads/SalesOrder/${order}/messages`, { body, mentions }, { headers: { 'idempotency-key': `s3m-${newId()}` } })

beforeAll(async () => {
  h = await startHarness('owr_s1_3_mentions')
  h.clock.set(new Date())
  freshGuard(h)
  world = await s3World(h, 's3mention')
  buyer = await portalAs(h, world, world.people.buyer)
  order = await idOf(h, world, 'SalesOrder', 'SEED-SO-0001')
  // The order's people: sales and the designer follow it (office), the buyer is one of its portal people; the owner is in P1's pool.
  // owr-b-36: the buyer is on SEED-SO-0001 from the seed (seed/zz-order-people.ts; one open row per order and person).
  await onOrder(h, world, 'SalesOrder', order, world.office.sales)
  await onOrder(h, world, 'SalesOrder', order, world.office.designer)
  await onOrder(h, world, 'SalesOrder', order, world.office.owner)
  await pooled(h, world, world.p1, world.office.owner)
}, 900_000)

beforeEach(() => freshGuard(h))

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('owr-s1-3 s3.2 @ mentions in the shared chat', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('@ a member → one ChatMention; the list’s row says `mentioned` for that person only', async () => {
    const answer = await reply('Sara, can you check the sizes?', [world.office.sales])
    expect(answer.message.mentions).toEqual([world.office.sales])
    const rows = await adminOf(h)<{ userId: string; partyId: string | null }>(`SELECT "userId"::text AS "userId", "partyId"::text AS "partyId" FROM "ChatMention" WHERE "messageId" = $1`, [answer.message.id])
    expect(rows).toEqual([{ userId: world.office.sales, partyId: world.p1 }])
    // The @ badge (server A's list `mentioned`: unreadOf's mentions): for sales, never for the designer.
    const badge = (userId: string, grants: Parameters<typeof everywhere>[0]) => officeAs(h, world, userId, everywhere(grants)).withClient((client) => unreadOf(client, { userId, office: true, actor: { audience: 'office', tenantId: world.tenantId, userId, grants: [everywhere(grants)] } }, [answer.thread.id]))
    expect((await badge(world.office.sales, SALES)).get(answer.thread.id)?.mentions ?? 0).toBeGreaterThan(0)
    expect((await badge(world.office.designer, DESIGNER)).get(answer.thread.id)?.mentions ?? 0).toBe(0)
  })

  it('@ someone outside the chat → 400 MENTION_NOT_IN_CHAT, no message written', async () => {
    const before = await messagesOf(order)
    await expect(reply('Nina, look at this', [world.office.nobody])).rejects.toMatchObject({ code: 'validation_failed', issues: [{ path: 'refusal/MENTION_NOT_IN_CHAT', message: 'Not in the list? Add the person first.' }, expect.anything()] })
    expect(await messagesOf(order)).toBe(before)
  })

  it('the portal cannot @ a factory person not given to the brand', async () => {
    // Sales follows the order but is not in P1's pool: on the portal it is "The factory" — never offered, never named.
    const before = await messagesOf(order)
    const refused = await portalPost(buyer, 'Hello Sara', [world.office.sales])
    expect(refused.status).toBe(400)
    expect(JSON.stringify(refused.body)).toContain('refusal/MENTION_NOT_IN_CHAT')
    expect(await messagesOf(order)).toBe(before)
    // The owner is given to P1 (the pool) and on the order: the buyer names her; the answer's face has her name and id.
    const named = await portalPost(buyer, 'Olga, please confirm', [world.office.owner])
    expect(named.status, JSON.stringify(named.body)).toBe(201)
    expect(named.body.message.mentions).toEqual([expect.objectContaining({ key: `u:${world.office.owner}`, userId: world.office.owner, hidden: false })])
  })

  it('THE DESIGNER\'S WALL: a message the customer reads never names our designer, from either side; the office\'s own note does', async () => {
    // Dario works on the order (and is even given to the brand): nobody offers him in the customer's chat, and no words of it ring him.
    await pooled(h, world, world.p1, world.office.designer)
    const before = { messages: await messagesOf(order), bells: await belled(world.office.designer) }
    await expect(reply('Dario, can you answer the brand?', [world.office.designer])).rejects.toMatchObject({ code: 'validation_failed' })
    const refused = await portalPost(buyer, 'Hello Dario', [world.office.designer])
    expect(refused.status).toBe(400)
    expect(JSON.stringify(refused.body)).not.toContain('Dario Designer')
    expect(await messagesOf(order)).toBe(before.messages)
    expect(await belled(world.office.designer)).toBe(before.bells)
    // The office's note is theirs to read and to be called into.
    const note = await postNote(officeAs(h, world, world.office.owner, everywhere(OWNER)), { type: 'SalesOrder', id: order }, { body: 'Dario, please draw the back', mentions: [world.office.designer] }, `s3m-${newId()}`)
    expect(note.message.mentions).toContain(world.office.designer)
    expect(await belled(world.office.designer)).toBe(before.bells + 1)
  })

  it('an office note in a group cannot @ an office person outside it; the bell tells nobody outside', async () => {
    const group = await groupOf(h, world, world.p1, 'Sizes for spring', world.office.owner, [world.people.buyer.id])
    const before = await belled(world.office.designer)
    // The designer is no member and holds no D2 right (threads.groups.manage / manageOwn): A's group wall (inside mentionProblems, with the
    // person's id) refuses him — the note is refused in words, and nothing is written.
    await expect(postNote(officeAs(h, world, world.office.owner, everywhere(OWNER)), { type: 'ChatGroup', id: group }, { body: 'Dario, see this', mentions: [world.office.designer] }, `s3m-${newId()}`)).rejects.toMatchObject({ code: 'validation_failed', issues: [{ path: 'body/mentions/0' }] })
    expect(await count(`SELECT count(*)::int AS n FROM "MessageMention" WHERE "userId" = $1 AND "recordId" = $2`, [world.office.designer, group])).toBe(0)
    expect(await belled(world.office.designer)).toBe(before)
  })

  it('BRAND WALL: an id of customer B’s person in A’s chat → 400', async () => {
    const before = await messagesOf(order)
    await expect(reply('Bea, hello', [world.p3Buyer.id])).rejects.toMatchObject({ issues: [{ path: 'refusal/MENTION_NOT_IN_CHAT' }, expect.anything()] })
    const portal = await portalPost(buyer, 'Bea, hello', [world.p3Buyer.id])
    expect(portal.status).toBe(400)
    expect(JSON.stringify(portal.body)).not.toContain('Bea Buyer')
    expect(await messagesOf(order)).toBe(before)
    expect(await count(`SELECT count(*)::int AS n FROM "ChatMention" WHERE "userId" = $1`, [world.p3Buyer.id])).toBe(0)
  })

  it('the bell event goes only to office people who may read the chat', async () => {
    const salesBefore = await belled(world.office.sales)
    const buyerBefore = await belled(world.people.buyer.id)
    const answer = await reply('Sara and the buyer: one more thing', [world.office.sales, world.people.buyer.id])
    expect(answer.message.mentions).toEqual([world.office.sales, world.people.buyer.id])
    // Both get the @ (two ChatMention rows); only the office person who reads the chat gets the bell.
    expect(await count(`SELECT count(*)::int AS n FROM "ChatMention" WHERE "messageId" = $1`, [answer.message.id])).toBe(2)
    expect(await belled(world.office.sales)).toBe(salesBefore + 1)
    expect(await belled(world.people.buyer.id)).toBe(buyerBefore)
  })

  it('ORDER WALL on the bell: a person of the order chat who may not read the order gets no ChatMention row and no bell', async () => {
    // Bruno (sales limited to customer B) follows A's order: he is one of the chat's people (mentionable), but his own walls never reach
    // the order (threads.read and orders.view only over customer B) — the mention goes through, he is neither written nor belled.
    await onOrder(h, world, 'SalesOrder', order, world.office.salesB)
    const before = await belled(world.office.salesB)
    const answer = await reply('Bruno and Sara, please look', [world.office.salesB, world.office.sales])
    expect(answer.message.mentions).toEqual([world.office.sales])
    const rows = await adminOf(h)<{ userId: string }>(`SELECT "userId"::text AS "userId" FROM "ChatMention" WHERE "messageId" = $1 ORDER BY "userId"`, [answer.message.id])
    expect(rows.map((row) => row.userId)).toEqual([world.office.sales])
    expect(await belled(world.office.salesB)).toBe(before)
    // Bruno's own badge: nothing of A's order (he reads none of it).
    const reach = await officeAs(h, world, world.office.salesB, onlyParty(SALES, world.p3)).withClient((client) => unreadOf(client, { userId: world.office.salesB, office: true, actor: { audience: 'office', tenantId: world.tenantId, userId: world.office.salesB, grants: [onlyParty(SALES, world.p3)] } }, [answer.thread.id]))
    expect(reach.get(answer.thread.id)?.mentions ?? 0).toBe(0)
  })

  it('a portal post naming an office person: the bell names the poster (authorId), never crashes, and no portal person is belled', async () => {
    // owr-s1-22: the owner is in P1's pool from the setup (beforeAll); a second open pool row broke PartyOfficePerson_one_open.
    const posted = await portalPost(buyer, 'Olga, one question', [world.office.owner])
    expect(posted.status, JSON.stringify(posted.body)).toBe(201)
    const events = await adminOf(h)<{ payload: { userId: string; authorId: string | null } }>(`SELECT payload FROM "OutboxEvent" WHERE type = 'thread.user_mentioned' AND payload->>'messageId' = $1`, [posted.body.message.id])
    expect(events.map((event) => event.payload)).toEqual([expect.objectContaining({ userId: world.office.owner, authorId: world.people.buyer.id })])
  })
})
