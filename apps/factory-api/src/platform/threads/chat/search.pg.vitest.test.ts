import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { newReplyToken } from '@nexus/factory-domain/threads/rules'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../../auth/portal/service'
import { freshGuard } from '../../auth/portal/testing/portal'
import { startHarness, type Browser, type Harness } from '../../auth/sessions/testing/harness'
import { postFloorNote } from './floor'
import { escapeLike, excerptAround, searchChats, SEARCH_SCOPE_MAX } from './search'
import { adminOf, DESIGNER, erased, everywhere, fileOf, groupOf, hiddenFor, idOf, keysOf, officeAs, onlyParty, onOrder, OWNER, planted, portalAs, postedByPortal, SALES, s3World, written, type S3World } from './testing/s3-world'

/**
 * owr-s1-3 s3.1 — search across chats (S1-contract § 4): the reader's own chats with a message (≤ 500 threads, `capped`), or one chat,
 * under every wall; words, kinds, a person, "@ You". The office as the service's caller, the portal through the real route. Run with
 * `node scripts/factory/run-pg-tests.mjs platform/threads/chat/search`. Written, not run (the Owner's rule).
 */

let h: Harness
let world: S3World
let buyer: Browser
let buyerB: Browser
let designerPortal: Browser
let order = ''
let order3 = ''

const owner = () => officeAs(h, world, world.office.owner, everywhere(OWNER))
type Answer = Awaited<ReturnType<typeof searchChats>>
const ids = (answer: Answer) => answer.hits.map((hit) => hit.message.id)
const portalSearch = (browser: Browser, query: string) => browser.get(`/portal/chat/search?${query}`)

beforeAll(async () => {
  h = await startHarness('owr_s1_3_search')
  h.clock.set(new Date())
  freshGuard(h)
  world = await s3World(h, 's3search')
  buyer = await portalAs(h, world, world.people.buyer)
  buyerB = await portalAs(h, world, world.p3Buyer)
  designerPortal = await portalAs(h, world, world.p1Designer)
  order = await idOf(h, world, 'SalesOrder', 'SEED-SO-0001')
  order3 = await idOf(h, world, 'SalesOrder', 'SEED-SO-0003')
}, 900_000)

beforeEach(() => freshGuard(h))

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('owr-s1-3 s3.1 search: the pure parts', () => {
  it('escapes the LIKE marks and cuts an excerpt around the words', () => {
    expect(escapeLike('50%_off!')).toBe('50!%!_off!!')
    const long = `${'a'.repeat(100)} the leather sample arrived ${'b'.repeat(200)}`
    const cut = excerptAround(long, 'leather')
    expect(cut.length).toBeLessThanOrEqual(160)
    expect(cut.startsWith('…')).toBe(true)
    expect(cut).toContain('leather sample')
    expect(excerptAround('short words', null)).toBe('short words')
  })
})

describe('owr-s1-3 s3.1 search across chats', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a word finds the message in an order chat, a group and General', async () => {
    const inOrder = await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: 'The zebrawood buttons arrived', direction: 'OUTBOUND', channel: 'PORTAL' })
    const inGeneral = await written(h, world, { type: 'Party', id: world.p1 }, { bodyText: 'General: zebrawood is back in stock', direction: 'OUTBOUND', channel: 'PORTAL' })
    const group = await groupOf(h, world, world.p1, 'Buttons', world.office.owner, [world.people.buyer.id])
    const inGroup = await written(h, world, { type: 'ChatGroup', id: group }, { bodyText: 'Group: zebrawood or horn?', direction: 'INTERNAL_NOTE' })
    const found = await searchChats(owner(), { q: 'zebrawood', kind: 'ALL', limit: 50 })
    expect(ids(found)).toEqual(expect.arrayContaining([inOrder.messageId, inGeneral.messageId]))
    // A group's chat (the owner reads every group: threads.groups.manage, D2 a) — found through server A's group wall.
    expect(ids(found)).toContain(inGroup.messageId)
    expect(found.hits.find((one) => one.message.id === inGroup.messageId)?.key).toEqual({ recordType: 'ChatGroup', recordId: group })
    const portal = await portalSearch(buyer, 'q=zebrawood')
    expect(portal.status, JSON.stringify(portal.body)).toBe(200)
    expect(portal.body.hits.map((hit: { message: { id: string } }) => hit.message.id)).toEqual(expect.arrayContaining([inOrder.messageId, inGeneral.messageId]))
    const hit = found.hits.find((one) => one.message.id === inOrder.messageId)!
    expect(hit.key).toEqual({ recordType: 'SalesOrder', recordId: order })
    expect(hit.message.excerpt).toContain('zebrawood')
  })

  it('kind PHOTO / FILE / VOICE find only that kind', async () => {
    const photo = await fileOf(h, world, { type: 'SalesOrder', id: order }, { kind: 'PHOTO', partyId: world.p1 })
    const doc = await fileOf(h, world, { type: 'SalesOrder', id: order }, { kind: 'DOCUMENT', partyId: world.p1 })
    const voice = await fileOf(h, world, { type: 'SalesOrder', id: order }, { kind: 'AUDIO', partyId: world.p1 })
    const withPhoto = await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: 'A photo', direction: 'OUTBOUND', channel: 'PORTAL', attachments: [photo] })
    const withDoc = await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: 'A file', direction: 'OUTBOUND', channel: 'PORTAL', attachments: [doc] })
    const withVoice = await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: '', direction: 'OUTBOUND', channel: 'PORTAL', attachments: [voice] })
    const photos = await searchChats(owner(), { kind: 'PHOTO', limit: 50 })
    const files = await searchChats(owner(), { kind: 'FILE', limit: 50 })
    const voices = await searchChats(owner(), { kind: 'VOICE', limit: 50 })
    expect(ids(photos)).toContain(withPhoto.messageId)
    expect(ids(photos)).not.toEqual(expect.arrayContaining([withDoc.messageId]))
    expect(photos.hits.every((hit) => hit.message.kind === 'PHOTO')).toBe(true)
    expect(ids(files)).toContain(withDoc.messageId)
    expect(files.hits.every((hit) => hit.message.kind === 'FILE')).toBe(true)
    expect(ids(voices)).toContain(withVoice.messageId)
    expect(voices.hits.every((hit) => hit.message.kind === 'VOICE')).toBe(true)
  })

  it('from finds only that person’s messages', async () => {
    const mine = await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: 'From the owner: quillwort', direction: 'OUTBOUND', channel: 'PORTAL', authorId: world.office.owner, author: { kind: 'USER', id: world.office.owner, name: 'Olga Owner' } })
    const theirs = await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: 'From sales: quillwort', direction: 'OUTBOUND', channel: 'PORTAL', authorId: world.office.sales, author: { kind: 'USER', id: world.office.sales, name: 'Sara Sales' } })
    const thread = (await adminOf(h)<{ id: string }>(`SELECT id FROM "Thread" WHERE "recordType" = 'SalesOrder' AND "recordId" = $1`, [order]))[0]!.id
    const post = await postedByPortal(h, world, thread, world.p1, world.people.buyer, 'From the buyer: quillwort')
    const byOwner = await searchChats(owner(), { q: 'quillwort', kind: 'ALL', from: `u:${world.office.owner}`, limit: 50 })
    expect(ids(byOwner)).toEqual([mine.messageId])
    const byBuyer = await searchChats(owner(), { q: 'quillwort', kind: 'ALL', from: `u:${world.people.buyer.id}`, limit: 50 })
    expect(ids(byBuyer)).toEqual([post])
    // The people who wrote are listed ("From anybody"), each once.
    const all = await searchChats(owner(), { q: 'quillwort', kind: 'ALL', limit: 50 })
    const keys = all.from.map((face) => face.key)
    expect(keys).toEqual(expect.arrayContaining([`u:${world.office.owner}`, `u:${world.office.sales}`, `u:${world.people.buyer.id}`]))
    expect(new Set(keys).size).toBe(keys.length)
    expect(ids(all)).toEqual(expect.arrayContaining([mine.messageId, theirs.messageId, post]))
  })

  it('MENTIONS finds only messages naming me', async () => {
    const named = await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: 'Sara, a question about sizes', direction: 'OUTBOUND', channel: 'PORTAL' })
    const thread = (await adminOf(h)<{ id: string }>(`SELECT id FROM "Thread" WHERE "recordType" = 'SalesOrder' AND "recordId" = $1`, [order]))[0]!.id
    await planted(h, [{ sql: `INSERT INTO "ChatMention" (id, "tenantId", "threadId", "messageId", "partyId", "userId", "createdAt") VALUES ($1, $2, $3, $4, $5, $6, now())`, values: [newId(), world.tenantId, thread, named.messageId, world.p1, world.office.sales] }])
    const sales = officeAs(h, world, world.office.sales, everywhere(SALES))
    const mine = await searchChats(sales, { kind: 'MENTIONS', limit: 50 })
    expect(ids(mine)).toContain(named.messageId)
    const ownerMentions = await searchChats(owner(), { kind: 'MENTIONS', limit: 50 })
    expect(ids(ownerMentions)).not.toContain(named.messageId)
  })

  it('BRAND WALL: customer B never finds a message, chat title or file of customer A (answers scanned for A’s words)', async () => {
    const secret = `Brand-A-secret-${newId().slice(0, 8)}`
    const doc = await fileOf(h, world, { type: 'SalesOrder', id: order }, { kind: 'DOCUMENT', partyId: world.p1, name: `${secret}.pdf` })
    await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: `${secret} in the text`, direction: 'OUTBOUND', channel: 'PORTAL', attachments: [doc] })
    for (const query of [`q=${secret}`, 'kind=FILE', 'q=SEED-SO-0001', 'q=Seed Customer One', `from=u:${world.office.owner}`]) {
      const answer = await portalSearch(buyerB, query)
      expect(answer.status, JSON.stringify(answer.body)).toBe(200)
      const text = JSON.stringify(answer.body)
      expect(text).not.toContain(secret)
      expect(text).not.toContain(order)
      expect(text).not.toContain(world.p1)
      expect(text).not.toContain('Seed Customer One')
    }
    // Customer B's own buyer naming A's chat by key: not found (nothing says it exists).
    expect((await portalSearch(buyerB, `chat=SalesOrder:${order}&q=secret`)).status).toBe(404)
    // An office person limited to customer B: nothing of A.
    const salesB = officeAs(h, world, world.office.salesB, onlyParty(SALES, world.p3))
    const office = await searchChats(salesB, { q: secret, kind: 'ALL', limit: 50 })
    expect(JSON.stringify(office)).not.toContain(secret)
    await expect(searchChats(salesB, { q: 'secret', kind: 'ALL', chat: `SalesOrder:${order}`, limit: 50 })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('the words with the floor are found in the order’s chat they stand in — by the office with that order alone, never on the portal; another note of the work order never', async () => {
    const word = `Floor-word-${newId().slice(0, 8)}`
    const made = await idOf(h, world, 'SalesOrder', 'SEED-SO-0002')
    const [work] = await adminOf(h)<{ id: string }>(`SELECT DISTINCT w.id FROM "WorkOrder" w JOIN "WorkOrderSize" s ON s."workOrderId" = w.id JOIN "SalesOrderLine" l ON l.id = s."salesOrderLineId" WHERE l."orderId" = $1 AND w.kind <> 'REPAIR' AND w.status IN ('DRAFT', 'RELEASED', 'IN_PROGRESS', 'ON_HOLD') LIMIT 1`, [made])
    const said = await postFloorNote(owner(), made, { body: `${word} for the floor`, workOrderId: work!.id }, `floor-${newId()}`)
    await written(h, world, { type: 'SalesOrder', id: made }, { bodyText: 'Made-up: the chat of the order itself' })
    const inside = await written(h, world, { type: 'WorkOrder', id: work!.id }, { bodyText: `${word} for the planners alone` })
    for (const chat of [undefined, `SalesOrder:${made}`]) {
      const found = await searchChats(owner(), { q: word, kind: 'ALL', limit: 50, ...(chat ? { chat } : {}) })
      expect(ids(found), chat ?? 'all').toEqual([said.message.id])
      expect(found.hits[0]!.key).toMatchObject({ recordType: 'SalesOrder', recordId: made })
      expect(ids(found)).not.toContain(inside.messageId)
    }
    expect(JSON.stringify((await portalSearch(buyer, `q=${word}`)).body)).not.toContain('for the floor')
    expect(ids(await searchChats(officeAs(h, world, world.office.salesB, onlyParty(SALES, world.p3)), { q: word, kind: 'ALL', limit: 50 }))).toEqual([])
  })

  it('ORDER WALL: a designer with orders.view.own finds nothing of an order he is not on', async () => {
    const word = `Order-wall-${newId().slice(0, 8)}`
    const onIt = await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: `${word} on SO-0001` })
    const shared = await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: `${word} said to the customer`, direction: 'OUTBOUND', channel: 'PORTAL' })
    const offIt = await written(h, world, { type: 'SalesOrder', id: order3 }, { bodyText: `${word} on SO-0003` })
    await onOrder(h, world, 'SalesOrder', order, world.office.designer)
    const designer = officeAs(h, world, world.office.designer, everywhere(DESIGNER))
    const found = await searchChats(designer, { q: word, kind: 'ALL', limit: 50 })
    expect(ids(found)).toContain(onIt.messageId)
    expect(ids(found)).not.toContain(offIt.messageId)
    expect(ids(found)).not.toContain(shared.messageId) // the designer's wall: the words the office and the customer share are not a designer's
    await expect(searchChats(designer, { q: word, kind: 'ALL', chat: `SalesOrder:${order3}`, limit: 50 })).rejects.toMatchObject({ code: 'not_found' })
    // Neither orders.view nor orders.view.own: no order chat at all.
    const nobody = officeAs(h, world, world.office.nobody, everywhere(['home.view', 'threads.read', 'files.read'] as Permission[]))
    expect(ids(await searchChats(nobody, { q: word, kind: 'ALL', limit: 50 }))).toEqual([])
  })

  it('GROUP WALL: an office person outside a group finds nothing of it', async () => {
    const word = `Group-wall-${newId().slice(0, 8)}`
    const group = await groupOf(h, world, world.p1, 'Private group', world.office.owner, [])
    await written(h, world, { type: 'ChatGroup', id: group }, { bodyText: `${word} in the group` })
    const designer = officeAs(h, world, world.office.designer, everywhere(DESIGNER))
    const found = await searchChats(designer, { q: word, kind: 'ALL', limit: 50 })
    expect(JSON.stringify(found)).not.toContain(word)
    await expect(searchChats(designer, { q: word, kind: 'ALL', chat: `ChatGroup:${group}`, limit: 50 })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('a deleted message never hits — not for the owner either', async () => {
    const word = `Deleted-${newId().slice(0, 8)}`
    const gone = await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: `${word} said once`, direction: 'OUTBOUND', channel: 'PORTAL' })
    await erased(h, world, gone.threadId, gone.messageId, world.p1, world.office.owner)
    expect(ids(await searchChats(owner(), { q: word, kind: 'ALL', limit: 50 }))).toEqual([])
    expect((await portalSearch(buyer, `q=${word}`)).body.hits).toEqual([])
  })

  it('a message deleted for me never hits for me, still hits for others', async () => {
    const word = `Hidden-${newId().slice(0, 8)}`
    const one = await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: `${word} for all`, direction: 'OUTBOUND', channel: 'PORTAL' })
    await hiddenFor(h, world, one.threadId, one.messageId, world.office.owner, null)
    expect(ids(await searchChats(owner(), { q: word, kind: 'ALL', limit: 50 }))).toEqual([])
    expect(ids(await searchChats(officeAs(h, world, world.office.sales, everywhere(SALES)), { q: word, kind: 'ALL', limit: 50 }))).toEqual([one.messageId])
  })

  it('a Designer (portal) gets a priced file locked and never finds it by its name', async () => {
    const name = `Pricelist-${newId().slice(0, 8)}`
    const priced = await fileOf(h, world, { type: 'SalesOrder', id: order }, { kind: 'DOCUMENT', partyId: world.p1, priced: true, name: `${name}.pdf` })
    const message = await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: 'The prices for next year', direction: 'OUTBOUND', channel: 'PORTAL', attachments: [priced] })
    const byName = await portalSearch(designerPortal, `q=${name}`)
    expect(byName.status).toBe(200)
    expect(byName.body.hits).toEqual([])
    const byKind = await portalSearch(designerPortal, 'kind=FILE')
    const hit = byKind.body.hits.find((one: { message: { id: string } }) => one.message.id === message.messageId)
    expect(hit?.message.file).toMatchObject({ id: priced, locked: 'PRICED', originalName: '' })
    expect(JSON.stringify(byKind.body)).not.toContain(name)
    // The buyer (the price grain) finds it by its name.
    expect((await portalSearch(buyer, `q=${name}`)).body.hits.map((one: { message: { id: string } }) => one.message.id)).toContain(message.messageId)
  })

  it('no `amount` key in any answer', async () => {
    await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: 'Amount wall: an office note', amount: { value: 48000, currency: 'EUR' } }).catch(() => null)
    for (const answer of [await searchChats(owner(), { q: 'wall', kind: 'ALL', limit: 50 }), (await portalSearch(buyer, 'q=wall')).body]) expect(keysOf(answer).has('amount')).toBe(false)
  })

  it('the portal never finds an office note', async () => {
    const word = `Office-note-${newId().slice(0, 8)}`
    const note = await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: `${word}: their payment is late` })
    expect(ids(await searchChats(owner(), { q: word, kind: 'ALL', limit: 50 }))).toEqual([note.messageId])
    const portal = await portalSearch(buyer, `q=${word}`)
    expect(portal.body.hits).toEqual([])
    expect(JSON.stringify(portal.body)).not.toContain(word)
  })

  it('q of 1 letter with no kind/from → 400 SEARCH_EMPTY', async () => {
    await expect(searchChats(owner(), { q: 'a', kind: 'ALL', limit: 50 })).rejects.toMatchObject({ code: 'validation_failed', issues: [{ path: 'refusal/SEARCH_EMPTY', message: 'Type at least 2 letters, or pick a kind or a person.' }] })
    const portal = await portalSearch(buyer, 'q=a')
    expect(portal.status).toBe(400)
    expect(JSON.stringify(portal.body)).toContain('refusal/SEARCH_EMPTY')
  })

  it('more than 500 readable threads → `capped: true`; fewer → false', async () => {
    expect((await searchChats(owner(), { q: 'zz', kind: 'ALL', limit: 1 })).capped).toBe(false)
    // 501 more threads with a message: General threads of new customers of the owner's company (each a party with a message).
    const rows: { sql: string; values: unknown[] }[] = []
    for (let n = 0; n <= SEARCH_SCOPE_MAX; n += 1) {
      const party = newId()
      const thread = newId()
      rows.push(
        { sql: `INSERT INTO "Party" (id, "tenantId", "companyId", code, kind, "legalName", roles, status) VALUES ($1, $2, $3, $4, 'ORGANISATION', $5, ARRAY['CUSTOMER']::"PartyRole"[], 'ACTIVE')`, values: [party, world.tenantId, world.companyA, `S3-CAP-${n}`, `Made-up Customer ${n}`] },
        { sql: `INSERT INTO "Thread" (id, "tenantId", "companyId", "partyId", "recordType", "recordId", "replyToken", "lastMessageAt", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, 'Party', $4, $5, now(), now(), now())`, values: [thread, world.tenantId, world.companyA, party, newReplyToken()] },
        { sql: `INSERT INTO "Message" (id, "tenantId", "threadId", "partyId", direction, audience, channel, "authorKind", "authorName", "bodyText", at) VALUES ($1, $2, $3, $4, 'OUTBOUND', 'PARTNER', 'PORTAL', 'SYSTEM', NULL, 'Hello', now())`, values: [newId(), world.tenantId, thread, party] },
      )
    }
    await planted(h, rows)
    expect((await searchChats(owner(), { q: 'zz', kind: 'ALL', limit: 1 })).capped).toBe(true)
  })
})
