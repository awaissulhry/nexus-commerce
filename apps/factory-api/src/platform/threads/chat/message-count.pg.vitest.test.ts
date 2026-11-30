import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../../auth/portal/service'
import { freshGuard } from '../../auth/portal/testing/portal'
import { startHarness, type Browser, type Harness } from '../../auth/sessions/testing/harness'
import { chatInfo } from './profile'
import { erased, everywhere, groupOf, hiddenFor, idOf, officeAs, onlyParty, OWNER, planted, portalAs, postedByPortal, SALES, s3World, written, type S3World } from './testing/s3-world'

/**
 * owr-s1-9 — the chat info's `messageCount` (S1-contract § info, added 2026-11-30): the messages of the chat the READER may read, for the
 * group delete window's "{n} messages · {people}" (chat.js:227-229). Never a quiet line or a SYSTEM line, never one the reader deleted for
 * themselves; the portal counts only shared messages; a message deleted for everyone still counts (the chat shows it as deleted). Both
 * doors, and the wall: customer B and an office person limited to B read no count of A's chat (404). Run with
 * `node scripts/factory/run-pg-tests.mjs platform/threads/chat/message-count`. Written, not run (the Owner's rule).
 */

let h: Harness
let world: S3World
let buyer: Browser
let buyerB: Browser
let order = ''

const owner = () => officeAs(h, world, world.office.owner, everywhere(OWNER))
const officeCount = async (): Promise<number | null> => (await chatInfo(owner(), { type: 'SalesOrder', id: order })).messageCount
const portalCount = async (): Promise<number | null> => {
  const answer = await buyer.get(`/portal/chat/threads/SalesOrder/${order}/info`)
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  return answer.body.messageCount as number | null
}

beforeAll(async () => {
  h = await startHarness('owr_s1_9_count')
  h.clock.set(new Date())
  freshGuard(h)
  world = await s3World(h, 's1count')
  buyer = await portalAs(h, world, world.people.buyer)
  buyerB = await portalAs(h, world, world.p3Buyer)
  order = await idOf(h, world, 'SalesOrder', 'SEED-SO-0001')
}, 900_000)

beforeEach(() => freshGuard(h))

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('owr-s1-9 the chat info’s messageCount', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('both doors count what their reader may read: the office every message, the portal the shared ones; never quiet or SYSTEM lines', async () => {
    const office0 = await officeCount()
    const portal0 = await portalCount()
    expect(office0).not.toBeNull()
    expect(portal0).not.toBeNull()
    // An office note (office only), a reply the customer reads, a portal post (both doors), a SYSTEM note and a SYSTEM message to the
    // customer (neither door), a quiet line (neither door).
    await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: 'Count: an office note' })
    const reply = await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: 'Count: a reply', direction: 'OUTBOUND', channel: 'PORTAL' })
    await postedByPortal(h, world, reply.threadId, world.p1, world.people.buyer, 'Count: a portal post')
    await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: 'Count: a system note', author: { kind: 'SYSTEM', id: null, name: null } })
    await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: 'Count: the factory writes', direction: 'OUTBOUND', channel: 'APP', author: { kind: 'SYSTEM', id: null, name: null } })
    await planted(h, [
      {
        sql: `INSERT INTO "Message" (id, "tenantId", "threadId", "partyId", direction, audience, channel, "authorKind", "authorName", "bodyText", "eventKey", "eventArgs", at, "createdAt")
              VALUES ($1, $2, $3, $4, 'OUTBOUND', 'PARTNER', 'APP', 'SYSTEM', NULL, '', 'quiet.lineAdded', '{"by":"FACTORY"}'::jsonb, now(), now())`,
        values: [newId(), world.tenantId, reply.threadId, world.p1],
      },
    ])
    expect(await officeCount()).toBe(office0! + 3)
    expect(await portalCount()).toBe(portal0! + 2)
  })

  it('a message deleted for me leaves MY count only; one deleted for everyone still counts on both doors', async () => {
    const office0 = (await officeCount())!
    const portal0 = (await portalCount())!
    const mine = await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: 'Count: hidden for the owner', direction: 'OUTBOUND', channel: 'PORTAL' })
    const theirs = await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: 'Count: hidden for the buyer', direction: 'OUTBOUND', channel: 'PORTAL' })
    const gone = await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: 'Count: deleted for everyone', direction: 'OUTBOUND', channel: 'PORTAL' })
    await hiddenFor(h, world, mine.threadId, mine.messageId, world.office.owner, null)
    await hiddenFor(h, world, theirs.threadId, theirs.messageId, world.people.buyer.id, world.p1)
    await erased(h, world, gone.threadId, gone.messageId, world.p1, world.office.owner)
    // The owner: + theirs + gone (mine is hidden for the owner). The buyer: + mine + gone (theirs is hidden for the buyer).
    expect(await officeCount()).toBe(office0 + 2)
    expect(await portalCount()).toBe(portal0 + 2)
  })

  it('a group with no message yet counts 0; a group’s own messages are its count', async () => {
    const group = await groupOf(h, world, world.p1, 'Counted group', world.office.owner, [world.people.buyer.id])
    expect((await chatInfo(owner(), { type: 'ChatGroup', id: group })).messageCount).toBe(0)
    await written(h, world, { type: 'ChatGroup', id: group }, { bodyText: 'Count: in the group', direction: 'OUTBOUND', channel: 'PORTAL' })
    await written(h, world, { type: 'ChatGroup', id: group }, { bodyText: 'Count: an office note in the group' })
    expect((await chatInfo(owner(), { type: 'ChatGroup', id: group })).messageCount).toBe(2)
    const portal = await buyer.get(`/portal/chat/threads/ChatGroup/${group}/info`)
    expect(portal.status, JSON.stringify(portal.body)).toBe(200)
    expect(portal.body.messageCount).toBe(1)
  })

  it('WALL: customer B and an office person limited to B read no count of A’s chat (404, nothing of it)', async () => {
    const answer = await buyerB.get(`/portal/chat/threads/SalesOrder/${order}/info`)
    expect(answer.status).toBe(404)
    expect(JSON.stringify(answer.body)).not.toContain('messageCount')
    await expect(chatInfo(officeAs(h, world, world.office.salesB, onlyParty(SALES, world.p3)), { type: 'SalesOrder', id: order })).rejects.toMatchObject({ code: 'not_found' })
  })
})
