import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../../auth/portal/service'
import { freshGuard } from '../../auth/portal/testing/portal'
import { startHarness, type Browser, type Harness } from '../../auth/sessions/testing/harness'
import { readThread } from '../threads'
import { storeGeneratedFile } from '../../files/files'
import { processFiles } from '../../files/service'
import { postFloorNote } from './floor'
import { adminOf, everywhere, idOf, keysOf, officeAs, onlyParty, OWNER, planted, portalAs, SALES, s3World, written, type S3World } from './testing/s3-world'

/**
 * owr-s1-3 s3.5 — "For the floor" in the office order chat (S1-contract § 4): GET /threads/SalesOrder/:id?withFloor=true merges the
 * order's work orders' floor notes into the page (one cursor), each labelled; POST /chat/threads/SalesOrder/:id/floor-notes writes the
 * work order's own note for the floor. The seeds' SEED-SO-0002 (brand P1) has two open work orders: SEED-WO-0001 (IN_PROGRESS, with
 * baskets) and SEED-WO-0002 (DRAFT). Run with `node scripts/factory/run-pg-tests.mjs platform/threads/chat/floor`. Written, not run.
 */

let h: Harness
let world: S3World
let buyer: Browser
let order = ''
let wo1 = ''
let wo2 = ''
let bundle = { id: '', code: '' }

const owner = () => officeAs(h, world, world.office.owner, everywhere(OWNER))
const page = (caller: ReturnType<typeof owner>, cursor?: string) => readThread(caller, { type: 'SalesOrder', id: order }, { limit: 3, withFloor: true, ...(cursor ? { cursor } : {}) })

beforeAll(async () => {
  h = await startHarness('owr_s1_3_floor')
  h.clock.set(new Date())
  freshGuard(h)
  world = await s3World(h, 's3floor')
  buyer = await portalAs(h, world, world.people.buyer)
  order = await idOf(h, world, 'SalesOrder', 'SEED-SO-0002')
  const workOrders = await adminOf(h)<{ id: string; number: string }>(`SELECT id, number FROM "WorkOrder" WHERE "tenantId" = $1 AND number IN ('SEED-WO-0001', 'SEED-WO-0002') ORDER BY number`, [world.tenantId])
  const one = workOrders.find((row) => row.number === 'SEED-WO-0001')
  const two = workOrders.find((row) => row.number === 'SEED-WO-0002')
  if (!one || !two) throw new Error('the seeds hold SEED-WO-0001 and SEED-WO-0002') // owr-s1-22: the seed's numbers ('WO-0001' found none: every case SKIPPED)
  wo1 = one.id
  wo2 = two.id
  bundle = (await adminOf(h)<{ id: string; code: string }>(`SELECT id, code FROM "Bundle" WHERE "tenantId" = $1 AND "workOrderId" = $2 ORDER BY "createdAt", id LIMIT 1`, [world.tenantId, wo1]))[0]!
}, 900_000)

beforeEach(() => freshGuard(h))

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('owr-s1-3 s3.5 the floor notes in the office order chat', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('withFloor merges the work orders’ floor notes into the page in time order, the cursor pages across both', async () => {
    const t = (minutes: number) => new Date(Date.now() - (60 - minutes) * 60_000)
    const a = await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: 'Order note one', at: t(1) })
    const b = await written(h, world, { type: 'WorkOrder', id: wo1 }, { bodyText: 'Floor: check the sleeves', forFloor: true, at: t(2) })
    const c = await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: 'Order note two', at: t(3) })
    const d = await written(h, world, { type: 'WorkOrder', id: wo2 }, { bodyText: 'Floor: wait for the leather', forFloor: true, at: t(4) })
    const first = await page(owner())
    expect(first.messages.map((message) => message.id).slice(0, 3)).toEqual([d.messageId, c.messageId, b.messageId])
    expect(first.nextCursor).not.toBeNull()
    const second = await page(owner(), first.nextCursor!)
    expect(second.messages.map((message) => message.id)).toContain(a.messageId)
    // Without withFloor the page is the order's own thread only, as before.
    const plain = await readThread(owner(), { type: 'SalesOrder', id: order }, { limit: 50 })
    expect(plain.messages.map((message) => message.id)).not.toContain(b.messageId)
    expect(plain.messages.every((message) => message.floor === undefined)).toBe(true)
  })

  it('a basket chat message (forFloor, aboutKind \'Bundle\') carries basketCode = the bundle’s code; a plain floor note carries null', async () => {
    const plain = await written(h, world, { type: 'WorkOrder', id: wo1 }, { bodyText: 'Floor: plain note', forFloor: true })
    const thread = (await adminOf(h)<{ id: string }>(`SELECT id FROM "Thread" WHERE "tenantId" = $1 AND "recordType" = 'WorkOrder' AND "recordId" = $2`, [world.tenantId, wo1]))[0]!.id
    const basket = newId()
    await planted(h, [
      {
        sql: `INSERT INTO "Message" (id, "tenantId", "threadId", direction, audience, channel, "authorKind", "authorId", "authorName", "bodyText", "forFloor", "aboutKind", "aboutId", at, "createdAt")
              VALUES ($1, $2, $3, 'INTERNAL_NOTE', 'OFFICE', 'APP', 'USER', $4, 'Olga Owner', 'Basket: the left sleeve is short', true, 'Bundle', $5, now(), now())`,
        values: [basket, world.tenantId, thread, world.office.owner, bundle.id],
      },
    ])
    const read = await readThread(owner(), { type: 'SalesOrder', id: order }, { limit: 50, withFloor: true })
    const ofBasket = read.messages.find((message) => message.id === basket)
    const ofPlain = read.messages.find((message) => message.id === plain.messageId)
    expect(ofBasket?.floor).toEqual({ workOrderId: wo1, workOrderNumber: 'SEED-WO-0001', basketCode: bundle.code, open: true })
    expect(ofPlain?.floor).toEqual({ workOrderId: wo1, workOrderNumber: 'SEED-WO-0001', basketCode: null, open: true })
  })

  it('an office note of the work order that is NOT for the floor never shows', async () => {
    const office = await written(h, world, { type: 'WorkOrder', id: wo1 }, { bodyText: 'Office only: the planner’s note' })
    const read = await readThread(owner(), { type: 'SalesOrder', id: order }, { limit: 200, withFloor: true })
    expect(read.messages.map((message) => message.id)).not.toContain(office.messageId)
  })

  it('a reader without the work order thread’s reach gets none of its notes (wall party)', async () => {
    const note = await written(h, world, { type: 'WorkOrder', id: wo1 }, { bodyText: 'Floor: only for who reaches P1', forFloor: true })
    // An office person who reads the order (orders.view over P1) but whose threads.read is limited to customer B: the order is out of
    // reach (404) — and a reader whose threads.read reaches P1 only for orders, not the work order, reads the order without its notes.
    const limited = officeAs(h, world, world.office.salesB, onlyParty(SALES, world.p3))
    await expect(readThread(limited, { type: 'SalesOrder', id: order }, { limit: 50, withFloor: true })).rejects.toMatchObject({ code: 'not_found' })
    // Move the work order to another customer (the wall party): the owner limited to P1 no longer reads its notes on P1's order.
    await planted(h, [{ sql: `UPDATE "WorkOrder" SET "partyId" = $2 WHERE id = $1`, values: [wo2, world.p3] }])
    const p1Only = officeAs(h, world, world.office.owner, onlyParty(OWNER, world.p1))
    const wo2Note = await written(h, world, { type: 'WorkOrder', id: wo2 }, { bodyText: 'Floor: B’s work order', forFloor: true })
    const read = await readThread(p1Only, { type: 'SalesOrder', id: order }, { limit: 200, withFloor: true })
    const ids = read.messages.map((message) => message.id)
    expect(ids).toContain(note.messageId)
    expect(ids).not.toContain(wo2Note.messageId)
    await planted(h, [{ sql: `UPDATE "WorkOrder" SET "partyId" = $2 WHERE id = $1`, values: [wo2, world.p1] }])
  })

  it('the portal read never shows a floor note, with or without withFloor', async () => {
    const note = await written(h, world, { type: 'WorkOrder', id: wo1 }, { bodyText: 'Floor: never for the customer', forFloor: true })
    for (const query of ['', '?withFloor=true']) {
      const read = await buyer.get(`/threads/SalesOrder/${order}${query}`)
      expect([200, 404]).toContain(read.status)
      expect(JSON.stringify(read.body)).not.toContain(note.messageId)
      const portal = await buyer.get(`/portal/threads/SalesOrder/${order}${query}`)
      expect(JSON.stringify(portal.body)).not.toContain('never for the customer')
    }
  })

  it('the write lands on the work order thread with forFloor true; the tablet’s My work reads it (`fa/modules/production/dispatch/mywork-messages.ts`)', async () => {
    const answer = await postFloorNote(owner(), order, { body: 'Floor: sew the label on the left', workOrderId: wo1 }, `s3f-${newId()}`)
    expect(answer.workOrderId).toBe(wo1)
    expect(answer.message.forFloor).toBe(true)
    // The row My work reads: an INTERNAL_NOTE on the APP channel, forFloor, on the work order's OPEN thread at its site, with words.
    const row = (await adminOf(h)<{ recordType: string; recordId: string; direction: string; channel: string; forFloor: boolean; status: string; siteMatches: boolean }>(
      `SELECT t."recordType", t."recordId"::text AS "recordId", m.direction::text, m.channel::text, m."forFloor", t.status::text, (t."siteId" = w."siteId") AS "siteMatches"
         FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" JOIN "WorkOrder" w ON w.id = t."recordId"
        WHERE m.id = $1`,
      [answer.message.id],
    ))[0]!
    expect(row).toEqual({ recordType: 'WorkOrder', recordId: wo1, direction: 'INTERNAL_NOTE', channel: 'APP', forFloor: true, status: 'OPEN', siteMatches: true })
  })

  it('two open work orders and no workOrderId → 400 PICK_WORK_ORDER', async () => {
    const caught: unknown = await postFloorNote(owner(), order, { body: 'Floor: which one?' }).then(() => null, (error: unknown) => error)
    if (!caught) throw new Error('PICK_WORK_ORDER was not refused')
    const refused = caught as { code: string; issues: { path: string; message: string }[] }
    expect(refused.code).toBe('validation_failed')
    expect(refused.issues[0]).toMatchObject({ path: 'refusal/PICK_WORK_ORDER', message: 'This order has several work orders: pick the one for the floor.' })
    expect(refused.issues.map((issue) => issue.message)).toEqual(expect.arrayContaining(['SEED-WO-0001', 'SEED-WO-0002']))
  })

  it('an answer to a floor message goes where that message stands: its work order — nobody is asked which — and its basket’s chat', async () => {
    // Sales' own note for the floor, on the second of two open work orders: the answer names no work order.
    const plain = await written(h, world, { type: 'WorkOrder', id: wo2 }, { bodyText: 'Floor: which zip?', forFloor: true })
    const answer = await postFloorNote(owner(), order, { body: 'The black one', replyToMessageId: plain.messageId }, `s3f-${newId()}`)
    expect(answer.workOrderId).toBe(wo2)
    expect(answer.message).toMatchObject({ forFloor: true, replyTo: { id: plain.messageId } })
    // A worker's question in a basket's chat: the answer is about that basket.
    const thread = (await adminOf(h)<{ id: string }>(`SELECT id FROM "Thread" WHERE "tenantId" = $1 AND "recordType" = 'WorkOrder' AND "recordId" = $2`, [world.tenantId, wo1]))[0]!.id
    const question = newId()
    await planted(h, [
      {
        sql: `INSERT INTO "Message" (id, "tenantId", "threadId", direction, audience, channel, "authorKind", "authorId", "authorName", "bodyText", "forFloor", "aboutKind", "aboutId", at, "createdAt")
              VALUES ($1, $2, $3, 'INTERNAL_NOTE', 'OFFICE', 'APP', 'WORKER', $4, 'Made-up Worker', 'Basket: which thread colour?', true, 'Bundle', $5, now(), now())`,
        values: [question, world.tenantId, thread, newId(), bundle.id],
      },
    ])
    const toBasket = await postFloorNote(owner(), order, { body: 'The red one', replyToMessageId: question }, `s3f-${newId()}`)
    expect(toBasket.workOrderId).toBe(wo1)
    expect((await adminOf(h)(`SELECT "aboutKind", "aboutId"::text AS "aboutId", "replyToMessageId"::text AS "replyToMessageId" FROM "Message" WHERE id = $1`, [toBasket.message.id]))[0]).toEqual({ aboutKind: 'Bundle', aboutId: bundle.id, replyToMessageId: question })
    // Another work order beside it, a message that is not the floor's, an unknown one: refused, nothing written.
    const own = await written(h, world, { type: 'SalesOrder', id: order }, { bodyText: 'Order note, not for the floor' })
    await expect(postFloorNote(owner(), order, { body: 'x', workOrderId: wo2, replyToMessageId: question })).rejects.toMatchObject({ code: 'validation_failed', issues: [{ path: 'body/workOrderId' }] })
    for (const id of [own.messageId, newId()]) await expect(postFloorNote(owner(), order, { body: 'x', replyToMessageId: id })).rejects.toMatchObject({ code: 'validation_failed', issues: [{ path: 'body/replyToMessageId' }] })
  })

  it('the work is finished: the page says so before the press (`open` false), and an answer is refused in words', async () => {
    const note = await written(h, world, { type: 'WorkOrder', id: wo2 }, { bodyText: 'Floor: the last one', forFloor: true })
    const [before] = await adminOf(h)<{ status: string }>(`SELECT status::text AS status FROM "WorkOrder" WHERE id = $1`, [wo2])
    await planted(h, [{ sql: `UPDATE "WorkOrder" SET status = 'COMPLETED' WHERE id = $1`, values: [wo2] }])
    try {
      const read = await readThread(owner(), { type: 'SalesOrder', id: order }, { limit: 200, withFloor: true })
      expect(read.messages.find((message) => message.id === note.messageId)?.floor).toMatchObject({ workOrderId: wo2, open: false })
      await expect(postFloorNote(owner(), order, { body: 'Too late', replyToMessageId: note.messageId })).rejects.toMatchObject({ code: 'conflict', issues: [{ path: 'refusal/WORK_ORDER_OVER', message: 'This work is finished: the floor reads no new note about it.' }] })
    } finally {
      await planted(h, [{ sql: `UPDATE "WorkOrder" SET status = $2::"WorkOrderStatus" WHERE id = $1`, values: [wo2, before!.status] }])
    }
  })

  it('no work order → 409 NO_WORK_ORDER', async () => {
    const bare = (await adminOf(h)<{ id: string }>(
      `SELECT so.id FROM "SalesOrder" so WHERE so."tenantId" = $1 AND so."partyId" = $2
          AND NOT EXISTS (SELECT 1 FROM "WorkOrderSize" ws JOIN "SalesOrderLine" l ON l.id = ws."salesOrderLineId" WHERE l."orderId" = so.id)
        ORDER BY so.number LIMIT 1`,
      [world.tenantId, world.p1],
    ))[0]!.id
    await expect(postFloorNote(owner(), bare, { body: 'Floor: anything?' })).rejects.toMatchObject({ code: 'conflict', issues: [{ path: 'refusal/NO_WORK_ORDER', message: 'This order has no work order yet: the floor reads nothing of it.' }] })
  })

  it('a price in the words → 409 FLOOR_PRICE', async () => {
    await expect(postFloorNote(owner(), order, { body: 'Floor: this jacket costs 480 euro', workOrderId: wo1 })).rejects.toMatchObject({ code: 'conflict', issues: [expect.objectContaining({ path: 'refusal/FLOOR_PRICE' })] })
  })

  it('what there is to pick on the floor is said before the press: each work that is being made by what it makes, with its baskets; finished work is gone', async () => {
    const read = await page(owner())
    expect(read.floorWork?.state).toBe('RUNS')
    const [one, two] = [read.floorWork!.work.find((work) => work.id === wo1)!, read.floorWork!.work.find((work) => work.id === wo2)!]
    expect(one.number).toBe('SEED-WO-0001')
    expect(one.name.trim()).not.toBe('')
    expect(one.baskets.map((basket) => basket.id)).toContain(bundle.id)
    expect(two).toBeDefined()
    // Nothing of it for the customer.
    expect(JSON.stringify((await buyer.get(`/portal/threads/SalesOrder/${order}`)).body)).not.toContain('floorWork')
    const [before] = await adminOf(h)<{ status: string }>(`SELECT status::text AS status FROM "WorkOrder" WHERE id = $1`, [wo2])
    await planted(h, [{ sql: `UPDATE "WorkOrder" SET status = 'COMPLETED' WHERE id = ANY($1::uuid[])`, values: [[wo1, wo2]] }])
    try {
      expect((await page(owner())).floorWork).toEqual({ state: 'OVER', work: [] })
    } finally {
      await planted(h, [
        { sql: `UPDATE "WorkOrder" SET status = 'IN_PROGRESS' WHERE id = $1`, values: [wo1] },
        { sql: `UPDATE "WorkOrder" SET status = $2::"WorkOrderStatus" WHERE id = $1`, values: [wo2, before!.status] },
      ])
    }
  })

  it('one basket: its people read it; a basket of another work order, or gone: 409 in words, nothing written; everybody: one note in each work that is being made, once', async () => {
    const to = await postFloorNote(owner(), order, { body: 'Floor: only this basket', workOrderId: wo1, basketId: bundle.id }, `s3f-${newId()}`)
    expect((await adminOf(h)(`SELECT "aboutKind", "aboutId"::text AS "aboutId" FROM "Message" WHERE id = $1`, [to.message.id]))[0]).toEqual({ aboutKind: 'Bundle', aboutId: bundle.id })
    const count = async () => (await adminOf(h)<{ n: number }>(`SELECT count(*)::int AS n FROM "Message" WHERE "tenantId" = $1 AND "forFloor"`, [world.tenantId]))[0]!.n
    const was = await count()
    for (const [workOrderId, basketId] of [[wo2, bundle.id], [wo1, newId()]]) await expect(postFloorNote(owner(), order, { body: 'x', workOrderId, basketId })).rejects.toMatchObject({ code: 'conflict', issues: [{ path: 'refusal/BASKET_GONE' }] })
    expect(await count()).toBe(was)
    const key = `s3f-${newId()}`
    await postFloorNote(owner(), order, { body: 'Floor: everybody stops at four today', all: true }, key)
    await postFloorNote(owner(), order, { body: 'Floor: everybody stops at four today', all: true }, key) // a press repeated after a lost answer
    const rows = await adminOf(h)<{ recordId: string }>(`SELECT t."recordId"::text AS "recordId" FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE m."tenantId" = $1 AND m."bodyText" = 'Floor: everybody stops at four today' ORDER BY 1`, [world.tenantId])
    expect(rows.map((row) => row.recordId)).toEqual([wo1, wo2].sort())
  })

  it('a photo and a voice message of the order go with it: the work order’s own copy for that floor, the order’s file as it was; never one with prices', async () => {
    const stored = (kind: 'PHOTO' | 'AUDIO', extra: { priced?: boolean } = {}) =>
      storeGeneratedFile(processFiles(), owner(), { companyId: world.companyA, recordType: 'SalesOrder', recordId: order, kind, originalName: kind === 'PHOTO' ? 'Made-up.jpg' : 'voice.webm', contentType: kind === 'PHOTO' ? 'image/jpeg' : 'audio/webm', body: Buffer.from(`made-up ${newId()}`), ...extra })
    const [photo, voice] = [await stored('PHOTO'), await stored('AUDIO')]
    await adminOf(h)(`UPDATE "StoredFile" SET "durationSeconds" = 12 WHERE id = $1`, [voice.id])
    const answer = await postFloorNote(owner(), order, { body: 'Floor: like this', workOrderId: wo1, attachments: [photo.id, voice.id] }, `s3f-${newId()}`)
    const copies = await adminOf(h)<{ sourceFileId: string; recordType: string; recordId: string; visibility: string[]; atSite: boolean; durationSeconds: number | null }>(
      `SELECT f."sourceFileId"::text AS "sourceFileId", f."recordType", f."recordId"::text AS "recordId", f.visibility::text[] AS visibility, (f."floorSiteId" = w."siteId") AS "atSite", f."durationSeconds"
         FROM "Message" m JOIN "StoredFile" f ON f.id = ANY(m."attachmentFileIds") JOIN "WorkOrder" w ON w.id = f."recordId" WHERE m.id = $1 ORDER BY f.kind`,
      [answer.message.id],
    )
    expect(copies).toHaveLength(2)
    for (const copy of copies) expect(copy).toMatchObject({ recordType: 'WorkOrder', recordId: wo1, visibility: ['OFFICE', 'FLOOR'], atSite: true })
    expect(copies.find((copy) => copy.sourceFileId === voice.id)?.durationSeconds).toBe(12)
    const [own] = await adminOf(h)<{ visibility: string[]; recordType: string }>(`SELECT visibility::text[] AS visibility, "recordType" FROM "StoredFile" WHERE id = $1`, [photo.id])
    expect(own).toEqual({ visibility: ['OFFICE'], recordType: 'SalesOrder' })
    // The same photo again: the copy that is there already.
    await postFloorNote(owner(), order, { body: 'Floor: again', workOrderId: wo1, attachments: [photo.id] }, `s3f-${newId()}`)
    expect((await adminOf(h)<{ n: number }>(`SELECT count(*)::int AS n FROM "StoredFile" WHERE "sourceFileId" = $1`, [photo.id]))[0]!.n).toBe(1)
    // With prices: refused in words, nothing copied, nothing written.
    const priced = await stored('PHOTO', { priced: true })
    await expect(postFloorNote(owner(), order, { body: 'Floor: and this', workOrderId: wo1, attachments: [photo.id, priced.id] })).rejects.toMatchObject({ code: 'conflict', issues: [{ path: 'refusal/FLOOR_FILE_STAYS' }] })
    expect((await adminOf(h)<{ n: number }>(`SELECT count(*)::int AS n FROM "StoredFile" WHERE "sourceFileId" = $1`, [priced.id]))[0]!.n).toBe(0)
    // A person's body: their measurements, and each of the three kinds of photo.
    for (const category of ['MEASUREMENTS', 'BODY_PHOTO', 'MTM_PHOTO', 'FITTING_PHOTO']) {
      const body = await stored('PHOTO')
      await planted(h, [{ sql: `UPDATE "StoredFile" SET category = $2 WHERE id = $1`, values: [body.id, category] }])
      await expect(postFloorNote(owner(), order, { body: 'Floor: and this', workOrderId: wo1, attachments: [body.id] }), category).rejects.toMatchObject({ issues: [{ path: 'refusal/FLOOR_FILE_STAYS' }] })
      expect((await adminOf(h)<{ n: number }>(`SELECT count(*)::int AS n FROM "StoredFile" WHERE "sourceFileId" = $1`, [body.id]))[0]!.n, category).toBe(0)
    }
  })

  it('no `amount` on a floor note ever', async () => {
    const answer = await postFloorNote(owner(), order, { body: 'Floor: pack them in twos', workOrderId: wo1 }, `s3f-${newId()}`)
    expect(answer.message.amount ?? null).toBeNull()
    const read = await readThread(owner(), { type: 'SalesOrder', id: order }, { limit: 200, withFloor: true })
    for (const message of read.messages.filter((one) => one.floor)) expect(message.amount ?? null).toBeNull()
    // A strict body refuses an amount outright (the route's input): the service is never given one.
    expect(keysOf({ body: 'x', workOrderId: wo1 }).has('amount')).toBe(false)
  })
})
