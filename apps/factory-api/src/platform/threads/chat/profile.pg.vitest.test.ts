import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { FLOOR_PROBLEM_CODES } from '@nexus/factory-domain/production/baskets/signals'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../../auth/portal/service'
import { freshGuard } from '../../auth/portal/testing/portal'
import { startHarness, type Browser, type Harness } from '../../auth/sessions/testing/harness'
import { chatInfo, chatMedia, personProfile } from './profile'
import { adminOf, DESIGNER, erased, everywhere, fileOf, groupOf, idOf, officeAs, onlyParty, onOrder, OWNER, planted, pooled, portalAs, portalOnOrder, SALES, s3World, written, type S3World } from './testing/s3-world'

/**
 * owr-s1-3 s3.4 — the chat's and a person's profile (S1-contract § 4): GET …/info, GET …/media, GET /chat/people/:personKey and their
 * portal twins, under every wall. Run with `node scripts/factory/run-pg-tests.mjs platform/threads/chat/profile`. Written, not run.
 */

let h: Harness
let world: S3World
let buyer: Browser
let buyerB: Browser
let order = ''
let order2 = ''

const owner = () => officeAs(h, world, world.office.owner, everywhere(OWNER))
const sales = () => officeAs(h, world, world.office.sales, everywhere(SALES))

beforeAll(async () => {
  h = await startHarness('owr_s1_3_profile')
  h.clock.set(new Date())
  freshGuard(h)
  world = await s3World(h, 's3profile')
  buyer = await portalAs(h, world, world.people.buyer)
  buyerB = await portalAs(h, world, world.p3Buyer)
  order = await idOf(h, world, 'SalesOrder', 'SEED-SO-0001')
  order2 = await idOf(h, world, 'SalesOrder', 'SEED-SO-0002')
}, 900_000)

beforeEach(() => freshGuard(h))

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('owr-s1-3 s3.4 chat and person profiles', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('counts match the media lists by kind', async () => {
    const photos = [await fileOf(h, world, { type: 'SalesOrder', id: order }, { kind: 'PHOTO', partyId: world.p1 }), await fileOf(h, world, { type: 'SalesOrder', id: order }, { kind: 'PHOTO', partyId: world.p1 })]
    const doc = await fileOf(h, world, { type: 'SalesOrder', id: order }, { kind: 'DOCUMENT', partyId: world.p1 })
    const voice = await fileOf(h, world, { type: 'SalesOrder', id: order }, { kind: 'AUDIO', partyId: world.p1 })
    await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: 'Two photos', direction: 'OUTBOUND', channel: 'PORTAL', attachments: photos })
    await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: 'A file and a voice', direction: 'OUTBOUND', channel: 'PORTAL', attachments: [doc, voice] })
    for (const reader of [owner()]) {
      const info = await chatInfo(reader, { type: 'SalesOrder', id: order })
      const listed = async (kind: 'PHOTO' | 'FILE' | 'VOICE') => (await chatMedia(reader, { type: 'SalesOrder', id: order }, { kind, limit: 50 })).items.length
      expect(info.counts).toEqual({ photos: await listed('PHOTO'), files: await listed('FILE'), voice: await listed('VOICE') })
      expect(info.counts.photos).toBeGreaterThanOrEqual(2)
    }
    const portalInfo = await buyer.get(`/portal/chat/threads/SalesOrder/${order}/info`)
    expect(portalInfo.status, JSON.stringify(portalInfo.body)).toBe(200)
    for (const [kind, key] of [['PHOTO', 'photos'], ['FILE', 'files'], ['VOICE', 'voice']] as const) {
      const media = await buyer.get(`/portal/chat/threads/SalesOrder/${order}/media?kind=${kind}`)
      expect(media.body.items.length).toBe(portalInfo.body.counts[key])
    }
  })

  it('a deleted photo is in no count and no list', async () => {
    const photo = await fileOf(h, world, { type: 'SalesOrder', id: order2 }, { kind: 'PHOTO', partyId: world.p1 })
    const message = await written(h, world, { type: 'SalesOrder', id: order2 }, { bodyText: 'A photo to delete', direction: 'OUTBOUND', channel: 'PORTAL', attachments: [photo] })
    const before = await chatInfo(owner(), { type: 'SalesOrder', id: order2 })
    await erased(h, world, message.threadId, message.messageId, world.p1, world.office.owner)
    const after = await chatInfo(owner(), { type: 'SalesOrder', id: order2 })
    expect(after.counts.photos).toBe(before.counts.photos - 1)
    const list = await chatMedia(owner(), { type: 'SalesOrder', id: order2 }, { kind: 'PHOTO', limit: 50 })
    expect(list.items.map((item) => item.file.id)).not.toContain(photo)
  })

  it('PORTAL: a factory person not in the pool → hidden face, no chats, no id', async () => {
    // Sales writes on P1's order but is not given to P1: the portal sees "The factory" — the media author has no id, its card is not found.
    const doc = await fileOf(h, world, { type: 'SalesOrder', id: order }, { kind: 'DOCUMENT', partyId: world.p1 })
    await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: 'From sales', direction: 'OUTBOUND', channel: 'PORTAL', attachments: [doc], authorId: world.office.sales, author: { kind: 'USER', id: world.office.sales, name: 'Sara Sales' } })
    const media = await buyer.get(`/portal/chat/threads/SalesOrder/${order}/media?kind=FILE`)
    const item = media.body.items.find((one: { file: { id: string } }) => one.file.id === doc)
    expect(item.author).toMatchObject({ key: expect.stringMatching(/^factory:\d+$/), userId: null, name: null, hidden: true })
    expect(JSON.stringify(media.body)).not.toContain(world.office.sales)
    expect(JSON.stringify(media.body)).not.toContain('Sara Sales')
    expect((await buyer.get(`/portal/chat/people/u:${world.office.sales}`)).status).toBe(404)
    const hidden = await buyer.get('/portal/chat/people/factory:1')
    expect(hidden.body).toEqual({ face: expect.objectContaining({ hidden: true, userId: null }), chats: [], mayFindMessages: false })
    // Given to P1 (the pool), the owner is named on the portal.
    await pooled(h, world, world.p1, world.office.owner)
    const named = await buyer.get(`/portal/chat/people/u:${world.office.owner}`)
    expect(named.status, JSON.stringify(named.body)).toBe(200)
    expect(named.body.face).toMatchObject({ userId: world.office.owner, name: 'Olga Owner', hidden: false, side: 'FACTORY' })
    // owr-s1-14 (look r18; prototype chat.js:44 `listFace`): a factory face's role is the person's office role in words, never "The factory".
    expect(named.body.face.role).toEqual({ en: 'Owner', it: 'Titolare' })
    expect((await personProfile(owner(), `u:${world.office.sales}`)).face.role).toEqual({ en: 'Sales', it: 'Vendite' })
  })

  it('owr-s1-14 (look r19 r21): the General of the person’s customer is one of the chats with this person, a message in it or not', async () => {
    // The office: the buyer's own customer's General (every person of the customer is in it).
    const ownerKeys = (await personProfile(owner(), `u:${world.people.buyer.id}`)).chats.map((chat) => `${chat.key.recordType}:${chat.key.recordId}`)
    expect(ownerKeys).toContain(`Party:${world.p1}`)
    expect(ownerKeys).not.toContain(`Party:${world.p3}`)
    // The portal: a factory person given to the brand — the reader's own General first; never another customer's.
    await pooled(h, world, world.p1, world.office.sales)
    const card = await buyer.get(`/portal/chat/people/u:${world.office.sales}`)
    expect(card.status, JSON.stringify(card.body)).toBe(200)
    expect(card.body.chats[0].key).toMatchObject({ recordType: 'Party', recordId: world.p1 })
    expect(JSON.stringify(card.body)).not.toContain(world.p3)
    // The designer's wall: a factory designer given to the brand is nobody the brand knows — an unknown person, no name, no chat.
    await pooled(h, world, world.p1, world.office.designer)
    const unknown = await buyer.get(`/portal/chat/people/u:${world.office.designer}`)
    expect(unknown.status, JSON.stringify(unknown.body)).toBe(404)
    expect(JSON.stringify(unknown.body)).not.toContain('Dario')
  })

  it('chats with this person lists only chats the READER may read (ORDER WALL + GROUP WALL)', async () => {
    // The buyer is on SO-0001 and SO-0002 (portal people) and in a group; the designer reads only SO-0001 (he is on it).
    // owr-b-36: on SO-0001 from the seed (seed/zz-order-people.ts; one open row per order and person), on SO-0002 planted here.
    await portalOnOrder(h, world, 'SalesOrder', order2, world.p1, world.people.buyer.id)
    await onOrder(h, world, 'SalesOrder', order, world.office.designer)
    const group = await groupOf(h, world, world.p1, 'Buyer only', world.people.buyer.id, [])
    await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: 'So one', direction: 'OUTBOUND', channel: 'PORTAL' })
    await written(h, world, { type: 'SalesOrder', id: order2 }, { bodyText: 'So two', direction: 'OUTBOUND', channel: 'PORTAL' })
    await written(h, world, { type: 'ChatGroup', id: group }, { bodyText: 'Group', direction: 'OUTBOUND', channel: 'PORTAL' })
    // The office's own words on SO-0001: what the designer reads of that chat (the designer's wall).
    await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: 'So one, a note of the office' })
    const designer = officeAs(h, world, world.office.designer, everywhere(DESIGNER))
    const card = await personProfile(designer, `u:${world.people.buyer.id}`)
    const keys = card.chats.map((chat) => `${chat.key.recordType}:${chat.key.recordId}`)
    expect(keys).toContain(`SalesOrder:${order}`)
    expect(keys).not.toContain(`SalesOrder:${order2}`)
    expect(keys).not.toContain(`ChatGroup:${group}`)
    // The owner reads both orders.
    const ownerKeys = (await personProfile(owner(), `u:${world.people.buyer.id}`)).chats.map((chat) => `${chat.key.recordType}:${chat.key.recordId}`)
    expect(ownerKeys).toEqual(expect.arrayContaining([`SalesOrder:${order}`, `SalesOrder:${order2}`]))
  })

  it('BRAND WALL: customer B opening A’s person or chat → 404', async () => {
    expect((await buyerB.get(`/portal/chat/threads/SalesOrder/${order}/info`)).status).toBe(404)
    expect((await buyerB.get(`/portal/chat/threads/SalesOrder/${order}/media?kind=PHOTO`)).status).toBe(404)
    expect((await buyerB.get(`/portal/chat/threads/Party/${world.p1}/info`)).status).toBe(404)
    expect((await buyerB.get(`/portal/chat/people/u:${world.people.buyer.id}`)).status).toBe(404)
    const salesB = officeAs(h, world, world.office.salesB, onlyParty(SALES, world.p3))
    await expect(chatInfo(salesB, { type: 'SalesOrder', id: order })).rejects.toMatchObject({ code: 'not_found', message: 'Chat not found.' })
    await expect(personProfile(salesB, `u:${world.people.buyer.id}`)).rejects.toMatchObject({ code: 'not_found' })
    const answer = await buyerB.get(`/portal/chat/threads/SalesOrder/${order}/info`)
    expect(JSON.stringify(answer.body)).not.toContain('SEED-SO-0001')
  })

  it('`may.delete` true for the owner, for the buyer on its own group before the factory wrote, never for sales', async () => {
    const group = await groupOf(h, world, world.p1, 'Buyer’s own', world.people.buyer.id, [world.office.sales])
    const ownerInfo = await chatInfo(owner(), { type: 'ChatGroup', id: group })
    expect(ownerInfo.may.delete).toBe(true)
    expect((await chatInfo(sales(), { type: 'ChatGroup', id: group })).may.delete).toBe(false)
    const mine = await buyer.get(`/portal/chat/threads/ChatGroup/${group}/info`)
    expect(mine.body.may).toMatchObject({ rename: true, picture: true, delete: true })
    // The factory wrote in it: the buyer's bin is gone.
    await written(h, world, { type: 'ChatGroup', id: group }, { bodyText: 'The factory writes', direction: 'OUTBOUND', channel: 'PORTAL' })
    expect((await buyer.get(`/portal/chat/threads/ChatGroup/${group}/info`)).body.may.delete).toBe(false)
  })

  it('`problem` true while one basket of the order has an open PROBLEM call, false when none; null for a reader without workorders.view; null on the portal', async () => {
    // SEED-SO-0002's baskets (SEED-WO-0001's bundles; owr-s1-22: the seed's number — 'WO-0001' found none). No open PROBLEM call: false.
    expect((await chatInfo(owner(), { type: 'SalesOrder', id: order2 })).problem).toBe(false)
    const bundle = (await adminOf(h)<{ id: string; workOrderId: string; siteId: string }>(`SELECT b.id, b."workOrderId", b."siteId" FROM "Bundle" b JOIN "WorkOrder" w ON w.id = b."workOrderId" WHERE b."tenantId" = $1 AND w.number = 'SEED-WO-0001' AND b.status = 'ACTIVE' ORDER BY b."createdAt" LIMIT 1`, [world.tenantId]))[0]!
    // An open call of a floor problem kind (FLOOR_PROBLEM_CODES: material, damaged, unclear, machine, paper) on the basket, at its site.
    const type = (await adminOf(h)<{ id: string }>(`SELECT id FROM "HelpCallType" WHERE "tenantId" = $1 AND "siteId" = $2 AND code = ANY($3::text[]) ORDER BY code LIMIT 1`, [world.tenantId, bundle.siteId, [...FLOOR_PROBLEM_CODES]]))[0]
    const station = (await adminOf(h)<{ id: string }>(`SELECT id FROM "Station" WHERE "tenantId" = $1 AND "siteId" = $2 ORDER BY id LIMIT 1`, [world.tenantId, bundle.siteId]))[0]
    if (type && station) {
      await planted(h, [{
        sql: `INSERT INTO "HelpCall" (id, "tenantId", "siteId", "typeId", "stationId", "bundleId", "workOrderId", status, "sentAt", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, $7, 'SENT', now(), now(), now())`,
        values: [newId(), world.tenantId, bundle.siteId, type.id, station.id, bundle.id, bundle.workOrderId],
      }])
      expect((await chatInfo(owner(), { type: 'SalesOrder', id: order2 })).problem).toBe(true)
    }
    // Sales reads the order but holds no workorders.view: null. The portal: always null.
    expect((await chatInfo(sales(), { type: 'SalesOrder', id: order2 })).problem).toBeNull()
    expect((await buyer.get(`/portal/chat/threads/SalesOrder/${order2}/info`)).body.problem).toBeNull()
    // Another chat kind: null.
    expect((await chatInfo(owner(), { type: 'Party', id: world.p1 })).problem).toBeNull()
  })

  it('info `version` is a group’s version (null otherwise); `party` is the office’s customer, null on the portal', async () => {
    const order = await chatInfo(owner(), { type: 'SalesOrder', id: order2 })
    expect(order.version).toBeNull()
    expect(order.party).toEqual({ id: world.p1, name: expect.any(String) })
    const portal = await buyer.get(`/portal/chat/threads/SalesOrder/${order2}/info`)
    expect(portal.status, JSON.stringify(portal.body)).toBe(200)
    expect(portal.body.version).toBeNull()
    expect(portal.body.party).toBeNull()
    expect(JSON.stringify(portal.body)).not.toContain(world.p1)
    // A group: its version, and it moves with the row (the guard of PATCH …/groups/:groupId).
    const group = await groupOf(h, world, world.p1, 'Versioned', world.office.owner, [world.people.buyer.id])
    expect((await chatInfo(owner(), { type: 'ChatGroup', id: group })).version).toBe(1)
    await planted(h, [{ sql: `UPDATE "ChatGroup" SET version = 4 WHERE id = $1`, values: [group] }])
    const after = await chatInfo(owner(), { type: 'ChatGroup', id: group })
    expect(after.version).toBe(4)
    expect(after.party).toEqual({ id: world.p1, name: expect.any(String) })
    const portalGroup = await buyer.get(`/portal/chat/threads/ChatGroup/${group}/info`)
    expect(portalGroup.body).toMatchObject({ version: 4, party: null })
  })
})
