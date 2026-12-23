import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../../auth/portal/service'
import { freshGuard } from '../../auth/portal/testing/portal'
import { startHarness, type Browser, type Harness } from '../../auth/sessions/testing/harness'
import { markThreadRead } from '../reads'
import { readThread } from '../threads'
import { officeConversations } from './conversations'
import { chatInfo } from './profile'
import { adminOf, DESIGNER, everywhere, fileOf, groupOf, idOf, keysOf, officeAs, OWNER, planted, portalAs, SALES, s3World, written, type S3World } from './testing/s3-world'

/**
 * Who reads a chat, as the page says it: two ticks when somebody of the other SIDE opened it (a yes for the company, never who or when, never
 * the floor), "Also reads it" by what people do and never by name, and the list's last line in full ("3 photos", a voice message's length).
 * Under every wall: the office reads both sides, the customer its own, another customer nothing.
 */

let h: Harness
let world: S3World
let buyer: Browser
let buyerB: Browser
let order = ''

const owner = () => officeAs(h, world, world.office.owner, everywhere(OWNER))
const sales = () => officeAs(h, world, world.office.sales, everywhere(SALES))
const ORDER = () => ({ type: 'SalesOrder', id: order })

beforeAll(async () => {
  h = await startHarness('chat_readers')
  h.clock.set(new Date())
  freshGuard(h)
  world = await s3World(h, 'readers')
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

describe('two ticks: somebody of the other side opened the chat', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the office: sent until somebody of the customer opens it; then a yes for each message up to there — never who, never when', async () => {
    const before = await written(h, world, ORDER(), { bodyText: 'Made-up: the suits are cut.', direction: 'OUTBOUND', channel: 'PORTAL' })
    const note = await written(h, world, ORDER(), { bodyText: 'Made-up: office only.' })
    const page = async () => readThread(owner(), ORDER(), { limit: 50 })
    const of = (read: Awaited<ReturnType<typeof page>>, id: string) => read.messages.find((message) => message.id === id)
    // A colleague of the office opening it is not the customer.
    await markThreadRead(sales(), ORDER(), {}, 'readers-sales-1')
    expect(of(await page(), before.messageId)?.seen).toBe(false)
    expect((await buyer.post(`/portal/threads/SalesOrder/${order}/read`, {})).status).toBeLessThan(300)
    const after = await written(h, world, ORDER(), { bodyText: 'Made-up: and the next one.', direction: 'OUTBOUND', channel: 'PORTAL' })
    const read = await page()
    expect(of(read, before.messageId)?.seen).toBe(true)
    expect(of(read, after.messageId)?.seen).toBe(false) // written since: sent
    expect(of(read, note.messageId)?.seen).toBeUndefined() // an office note has no other side
    const said = JSON.stringify(of(read, before.messageId))
    expect(said).not.toContain(world.people.buyer.id)
    expect(said).not.toMatch(/readAt|seenBy|seenAt/)
  })

  it('the customer: a yes when somebody of the factory opened it, never who; nothing on the factory’s own messages; another customer reads nothing', async () => {
    const posted = await buyer.send('POST', `/portal/threads/SalesOrder/${order}/messages`, { body: 'Made-up: is Friday still right?' }, { headers: { 'idempotency-key': 'readers-post-1' } })
    expect(posted.status, JSON.stringify(posted.body)).toBe(201)
    const id = posted.body.message.id as string
    const page = async () => (await buyer.get(`/portal/threads/SalesOrder/${order}`)).body as { messages: { id: string; side: string; seen?: boolean }[] }
    expect((await page()).messages.find((message) => message.id === id)?.seen).toBeUndefined()
    await markThreadRead(sales(), ORDER(), {}, 'readers-sales-2')
    const read = await page()
    expect(read.messages.find((message) => message.id === id)?.seen).toBe(true)
    expect(read.messages.filter((message) => message.side === 'COMPANY').every((message) => message.seen === undefined)).toBe(true)
    expect(JSON.stringify(read)).not.toContain(world.office.sales)
    expect((await buyerB.get(`/portal/threads/SalesOrder/${order}`)).status).toBe(404)
  })
})

describe('"Also reads it": by what people do, never by name', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a group of one is not read by one: the office reads both sides, the customer its own people and that the factory reads it', async () => {
    const group = await groupOf(h, world, world.p1, 'Made-up group', world.people.buyer.id, [world.office.sales])
    await written(h, world, { type: 'ChatGroup', id: group }, { bodyText: 'Hello', direction: 'OUTBOUND', channel: 'PORTAL' })
    const office = (await chatInfo(owner(), { type: 'ChatGroup', id: group })).alsoReads
    expect(office.office).toContainEqual({ en: 'Owner', it: 'Titolare' })
    expect(office.officeReads).toBe(true)
    for (const name of ['Olga', 'Sara', 'Bruno', world.people.buyer.name]) expect(JSON.stringify(office)).not.toContain(name)
    const portal = await buyer.get(`/portal/chat/threads/ChatGroup/${group}/info`)
    expect(portal.status, JSON.stringify(portal.body)).toBe(200)
    expect(portal.body.alsoReads).toMatchObject({ office: [], officeReads: true })
    expect(JSON.stringify(portal.body.alsoReads)).not.toMatch(/Owner|Titolare|Sales|Vendite/)
    // The office person limited to another customer is not one of this chat's readers, and that customer finds no such chat.
    expect((await buyerB.get(`/portal/chat/threads/ChatGroup/${group}/info`)).status).toBe(404)
    // The designer's wall: who reads no customer words does not "also read" it.
    const designer = officeAs(h, world, world.office.designer, everywhere(DESIGNER))
    await expect(chatInfo(designer, { type: 'ChatGroup', id: group })).rejects.toMatchObject({ code: 'not_found' })
    expect(office.office).not.toContainEqual(expect.objectContaining({ en: 'Designer' }))
  })
})

describe('the list’s last line, and the filter Floor', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('"3 photos" and a voice message’s length — only of the files this reader may open; no other customer’s', async () => {
    const photo = () => fileOf(h, world, ORDER(), { kind: 'PHOTO', partyId: world.p1 })
    await written(h, world, ORDER(), { bodyText: '', direction: 'OUTBOUND', channel: 'PORTAL', attachments: [await photo(), await photo(), await photo()] })
    const rowOf = async (read: { rows: readonly { key: { recordId: string }; last: { kind: string; files?: number; seconds?: number } | null }[] }) => read.rows.find((row) => row.key.recordId === order)?.last
    expect(await rowOf(await officeConversations(owner(), { tab: 'ALL' }))).toMatchObject({ kind: 'PHOTO', files: 3 })
    const portal = await buyer.get('/portal/chat/conversations?tab=ALL')
    expect(await rowOf(portal.body)).toMatchObject({ kind: 'PHOTO', files: 3 })
    // One of them stays in the office: the customer counts two.
    const [mixed, two, three] = [await fileOf(h, world, ORDER(), { kind: 'PHOTO' }), await photo(), await photo()]
    await written(h, world, ORDER(), { bodyText: '', direction: 'OUTBOUND', channel: 'PORTAL', attachments: [mixed, two, three] })
    expect(await rowOf(await officeConversations(owner(), { tab: 'ALL' }))).toMatchObject({ files: 3 })
    expect(await rowOf((await buyer.get('/portal/chat/conversations?tab=ALL')).body)).toMatchObject({ files: 2 })
    const voice = await fileOf(h, world, ORDER(), { kind: 'AUDIO', partyId: world.p1 })
    await adminOf(h)(`UPDATE "StoredFile" SET "durationSeconds" = 21 WHERE id = $1`, [voice])
    await written(h, world, ORDER(), { bodyText: '', direction: 'OUTBOUND', channel: 'PORTAL', attachments: [voice] })
    expect(await rowOf(await officeConversations(owner(), { tab: 'ALL' }))).toMatchObject({ kind: 'VOICE', seconds: 21 })
    const heard = await rowOf((await buyer.get('/portal/chat/conversations?tab=ALL')).body)
    expect(heard).toMatchObject({ kind: 'VOICE', seconds: 21 })
    expect(keysOf(heard).has('durationSeconds')).toBe(false)
  })

  it('Floor: the chats the office opened with the floor, no other; the customer has no such filter', async () => {
    const bridge = await groupOf(h, world, world.p1, 'Made-up: with the floor', world.office.owner, [])
    const plain = await groupOf(h, world, world.p1, 'Made-up: a plain group', world.office.owner, [])
    await planted(h, [{ sql: `INSERT INTO "ChatFloorBridge" (id, "tenantId", "groupId", "partyId", "companyId", "openedById", "openedAt") VALUES ($1, $2, $3, $4, $5, $6, now())`, values: [newId(), world.tenantId, bridge, world.p1, world.companyA, world.office.owner] }])
    await written(h, world, { type: 'ChatGroup', id: plain }, { bodyText: 'Hello' })
    const floor = await officeConversations(owner(), { tab: 'FLOOR' })
    const ids = floor.rows.map((row) => row.key.recordId)
    expect(ids).toContain(bridge)
    expect(ids).not.toContain(plain)
    expect(ids).not.toContain(order)
    const portal = await buyer.get('/portal/chat/conversations?tab=FLOOR')
    expect(portal.status).toBe(200)
    expect(portal.body.rows).toEqual([])
  })
})
