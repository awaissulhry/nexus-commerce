import { createHash } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../../auth/portal/service'
import { freshGuard } from '../../auth/portal/testing/portal'
import { startHarness, type Browser, type Harness } from '../../auth/sessions/testing/harness'
import { readThread } from '../threads'
import { postPortalReply } from '../replies'
import { postFloorNote } from './floor'
import { chatInfo, chatMedia, personProfile } from './profile'
import { searchChats } from './search'
import { chatThumbnails } from './thumbnails'
import { announceVoice } from './voice'
import { adminOf, everywhere, fileOf, idOf, keysOf, officeAs, onlyParty, OWNER, portalAs, SALES, s3World, written, type S3World } from './testing/s3-world'

/**
 * owr-s1-3 close — the walls of EVERY s3 read and write (S1-contract § 0, § 4), driven by customer B's buyer (P3) and by an office person
 * limited to customer B, against customer A's (P1) chats: each answer is 404 or empty, nothing is written, and every answer is scanned
 * for A's names, refs, file names and ids (the wall-party.pg.vitest.test.ts way). Server A's `chat-walls.pg.vitest.test.ts` (owr-s1-1/2)
 * holds the s1 lines; this file is owr-s1-3's own (a second new file of the same name would not merge cleanly — the lead may fold them).
 * Run with `node scripts/factory/run-pg-tests.mjs platform/threads/chat/chat-walls-s3`. Written, not run.
 */

let h: Harness
let world: S3World
let buyerB: Browser
let order = ''
let order2 = ''
const A = { secret: '', fileName: '', photo: '', doc: '', messageId: '' }

const salesB = () => officeAs(h, world, world.office.salesB, onlyParty(SALES, world.p3))
const sha = () => createHash('sha256').update(newId()).digest('hex')

/** Nothing of customer A in an answer: its party, orders, file names and ids, its words, its people. */
function holdsNothingOfA(answer: unknown): void {
  const text = JSON.stringify(answer ?? null)
  for (const needle of [A.secret, A.fileName, A.photo, A.doc, A.messageId, order, order2, world.p1, 'SEED-SO-0001', 'SEED-SO-0002', 'Seed Customer One', world.people.buyer.id, 'Seed Portal Buyer']) {
    expect(text, needle).not.toContain(needle)
  }
}

beforeAll(async () => {
  h = await startHarness('owr_s1_3_walls')
  h.clock.set(new Date())
  freshGuard(h)
  world = await s3World(h, 's3walls')
  buyerB = await portalAs(h, world, world.p3Buyer)
  order = await idOf(h, world, 'SalesOrder', 'SEED-SO-0001')
  order2 = await idOf(h, world, 'SalesOrder', 'SEED-SO-0002')
  A.secret = `A-only-${newId().slice(0, 8)}`
  A.fileName = `${A.secret}-sizes.pdf`
  A.photo = await fileOf(h, world, { type: 'SalesOrder', id: order }, { kind: 'PHOTO', partyId: world.p1 })
  A.doc = await fileOf(h, world, { type: 'SalesOrder', id: order }, { kind: 'DOCUMENT', partyId: world.p1, name: A.fileName })
  A.messageId = (await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: `${A.secret}: the sizes`, direction: 'OUTBOUND', channel: 'PORTAL', attachments: [A.photo, A.doc] })).messageId
  await written(h, world, { type: 'Party', id: world.p1 }, { bodyText: `${A.secret} in General`, direction: 'OUTBOUND', channel: 'PORTAL' })
}, 900_000)

beforeEach(() => freshGuard(h))

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('owr-s1-3 walls: customer B and an office person limited to B reach nothing of customer A', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('search (portal and office): no hit, no chat, no person of A; A’s chat by key → 404', async () => {
    for (const query of [`q=${A.secret}`, `q=${A.fileName}`, 'kind=PHOTO', 'kind=FILE', 'kind=VOICE', 'kind=MENTIONS', `from=u:${world.people.buyer.id}`, `from=u:${world.office.owner}`, 'q=Seed Customer One', 'q=SEED-SO']) {
      const answer = await buyerB.get(`/portal/chat/search?${query}`)
      expect(answer.status, `${query} ${JSON.stringify(answer.body)}`).toBe(200)
      holdsNothingOfA(answer.body)
    }
    for (const key of [`SalesOrder:${order}`, `Party:${world.p1}`]) expect((await buyerB.get(`/portal/chat/search?chat=${key}&q=sizes`)).status).toBe(404)
    holdsNothingOfA(await searchChats(salesB(), { q: A.secret, kind: 'ALL', limit: 50 }))
    holdsNothingOfA(await searchChats(salesB(), { kind: 'PHOTO', limit: 50 }))
    await expect(searchChats(salesB(), { q: 'sizes', kind: 'ALL', chat: `SalesOrder:${order}`, limit: 50 })).rejects.toMatchObject({ code: 'not_found', message: 'Chat not found.' })
  })

  it('info, media and people cards: 404 for A’s chats and people', async () => {
    for (const url of [
      `/portal/chat/threads/SalesOrder/${order}/info`,
      `/portal/chat/threads/SalesOrder/${order}/media?kind=PHOTO`,
      `/portal/chat/threads/Party/${world.p1}/info`,
      `/portal/chat/threads/Party/${world.p1}/media?kind=FILE`,
      `/portal/chat/people/u:${world.people.buyer.id}`,
    ]) {
      const answer = await buyerB.get(url)
      expect(answer.status, url).toBe(404)
      holdsNothingOfA(answer.body)
    }
    await expect(chatInfo(salesB(), { type: 'SalesOrder', id: order })).rejects.toMatchObject({ code: 'not_found' })
    await expect(chatMedia(salesB(), { type: 'Party', id: world.p1 }, { kind: 'FILE', limit: 50 })).rejects.toMatchObject({ code: 'not_found' })
    await expect(personProfile(salesB(), `u:${world.people.buyer.id}`)).rejects.toMatchObject({ code: 'not_found' })
  })

  it('small previews: A’s files answer null for B, the same as an unknown id', async () => {
    const portal = await buyerB.post('/portal/chat/thumbnails', { fileIds: [A.photo, A.doc] })
    expect(portal.status).toBe(200)
    expect(portal.body.items.every((item: { url: string | null }) => item.url === null)).toBe(true)
    expect((await chatThumbnails(salesB(), { fileIds: [A.photo] })).items[0]!.url).toBeNull()
  })

  it('writes: a voice, a floor note, a reply naming A’s people — refused, nothing written', async () => {
    const files = async () => (await adminOf(h)<{ n: number }>(`SELECT count(*)::int AS n FROM "StoredFile" WHERE "recordId" = $1`, [order]))[0]!.n
    const messages = async () => (await adminOf(h)<{ n: number }>(`SELECT count(*)::int AS n FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordId" = ANY($1::uuid[])`, [[order, order2]]))[0]!.n
    const filesBefore = await files()
    const messagesBefore = await messages()
    await expect(announceVoice(salesB(), { type: 'SalesOrder', id: order }, { originalName: 'v.webm', contentType: 'audio/webm', sizeBytes: 100, sha256: sha(), durationSeconds: 5, audience: 'PARTNER' })).rejects.toMatchObject({ code: 'not_found' })
    await expect(postFloorNote(salesB(), order2, { body: 'Floor: from B' })).rejects.toMatchObject({ code: 'not_found' })
    // B's buyer cannot reach A's composer: its file door (a voice) and its post (with a mention of A's buyer) are not found.
    expect((await buyerB.post(`/portal/threads/SalesOrder/${order}/files`, { originalName: 'v.webm', contentType: 'audio/webm', sizeBytes: 100, sha256: sha(), durationSeconds: 5 }, { headers: { 'idempotency-key': `s3w-${newId()}` } })).status).toBe(404)
    expect((await buyerB.post(`/portal/threads/SalesOrder/${order}/messages`, { body: 'hello', mentions: [world.people.buyer.id] }, { headers: { 'idempotency-key': `s3w-${newId()}` } })).status).toBe(404)
    // The owner's reply on A's order naming B's buyer: 400, nothing sent.
    await expect(postPortalReply(officeAs(h, world, world.office.owner, everywhere(OWNER)), { type: 'SalesOrder', id: order }, { body: 'Bea, look', mentions: [world.p3Buyer.id] }, `s3w-${newId()}`)).rejects.toMatchObject({ issues: [{ path: 'refusal/MENTION_NOT_IN_CHAT' }, expect.anything()] })
    expect(await files()).toBe(filesBefore)
    expect(await messages()).toBe(messagesBefore)
  })

  it('the order page with withFloor: B reaches nothing of A’s order nor its work orders’ notes', async () => {
    await expect(readThread(salesB(), { type: 'SalesOrder', id: order2 }, { limit: 50, withFloor: true })).rejects.toMatchObject({ code: 'not_found' })
    const portal = await buyerB.get(`/threads/SalesOrder/${order2}?withFloor=true`)
    expect([200, 404]).toContain(portal.status)
    holdsNothingOfA(portal.body)
  })

  it('no `amount` and no `durationSeconds` in any /chat/* answer of A’s own reader (the price grain stays on messageView)', async () => {
    const owner = officeAs(h, world, world.office.owner, everywhere(OWNER))
    const answers = [
      await searchChats(owner, { q: A.secret, kind: 'ALL', limit: 50 }),
      await chatInfo(owner, { type: 'SalesOrder', id: order }),
      await chatMedia(owner, { type: 'SalesOrder', id: order }, { kind: 'FILE', limit: 50 }),
      await personProfile(owner, `u:${world.people.buyer.id}`),
    ]
    for (const answer of answers) {
      const keys = keysOf(answer)
      expect(keys.has('amount')).toBe(false)
      expect(keys.has('durationSeconds')).toBe(false)
    }
    // The order page's floor notes carry no amount (a note for the floor never has one).
    const page = await readThread(owner, { type: 'SalesOrder', id: order2 }, { limit: 50, withFloor: true })
    for (const message of page.messages.filter((one) => one.floor)) expect(message.amount ?? null).toBeNull()
  })
})
