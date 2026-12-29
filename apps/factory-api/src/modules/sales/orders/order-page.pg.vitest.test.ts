import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { officeWorld, type Json, type OfficeKey, type OfficeWorld } from './testing/office-world'
import { readableText } from '../../../testing/readable'

/**
 * The order page and the orders list, the office's side (owner round 2026-12-17, Session 3 PR 2; contract § 5), through the real app on a
 * migrated, seeded database (testing/office-world.ts: P1's SEED-SO-0001..0003 and SEED-RQ-0001..0003; `sales` no price, `priced` prices,
 * `onlyP4` another customer only, `designer` only the orders it is on, `nobody` no order right). Facts of other doors are planted.
 *   - OP-1 N32 the message: the words the order was sent with, its files as tiles (a priced one only with the price right), one line of
 *          it on the list; null when nothing was written.
 *   - OP-2 N15 not read: nothing old is bold; a customer's file and message turn the row bold with what is new; opened → quiet; marked by
 *          hand → bold; many at once; never another person's mark; no audit row, no event, no order-log line.
 *   - OP-3 N15 the walls: 403 without an order right, 404 for an order of another customer (left out of a many, uncounted).
 *   - OP-4 N14 the one count: each ask +1 when asked, −1 when answered; the list's numbers are the window's rows; "I paid" only with the
 *          price right; the designer on the order counts no payment; another customer's reader counts nothing; the changed order waits on
 *          the customer for every office reader, priced or not, and its "no" is ours — counted, never priced.
 *   - OP-5 N9 the picture: who set it and when; the event carries ids only.
 *   - OP-6 N11 after the print: the list's chip and the order's notice come and go together; only with the files right, never another customer's.
 * Every name is made up. Not run in the build (Owner rule: PG tests at the very end).
 */

vi.setConfig({ testTimeout: 180_000 })

let w: OfficeWorld
const S = '/sales/orders'

const sheetRow = async (who: OfficeKey, id: string): Promise<Json | undefined> => {
  const answer = await w.get(who, `${S}/sheet?limit=100`)
  expect(answer.statusCode, answer.body.slice(0, 400)).toBe(200)
  return (answer.json().rows as Json[]).find((row) => row.id === id)
}
const orderOf = async (who: OfficeKey, id: string): Promise<Json> => {
  const answer = await w.get(who, `${S}/${id}`)
  expect(answer.statusCode, answer.body.slice(0, 400)).toBe(200)
  return answer.json().order
}
const marked = async (who: OfficeKey, url: string, body?: unknown): Promise<number> => {
  const answer = await w.post(who, url, body)
  expect(answer.statusCode, answer.body.slice(0, 400)).toBe(200)
  return answer.json().marked
}
const marksOf = async (who: OfficeKey) => w.admin<{ order: string | null; request: string | null }>(`SELECT "salesOrderId" AS order, "requestId" AS request FROM "OrderSeen" WHERE "personId" = $1 ORDER BY "createdAt"`, [w.people[who]])
const count = async (table: string): Promise<number> => (await w.admin<{ n: number }>(`SELECT count(*)::int AS n FROM "${table}" WHERE "tenantId" = $1`, [w.tenant]))[0]!.n

/** A file of the customer's on a record: its row and the person's own audit row that says who added it (file-acts ownersOf). */
const customerFile = (recordType: string, recordId: string, name: string, more: { readonly priced?: boolean } = {}) => {
  const id = newId()
  return [
    {
      sql: `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "partyId", "availableAt", priced, "createdAt", "updatedAt")
            VALUES ($1, $2, $3, $4, $5, 'DOCUMENT', $6, 'application/pdf', 100, repeat('a', 64), $7, $8, 'AVAILABLE', ARRAY['OFFICE', 'PARTNER']::"FileAudience"[], $9, now(), $10, now(), now())`,
      values: [id, w.tenant, w.ids.company, recordType, recordId, name, newId(), `t/${w.tenant}/orders/${id}`, w.ids.p1, more.priced ?? false],
    },
    {
      sql: `INSERT INTO "AuditLog" (id, "tenantId", "companyId", "partyId", at, audience, "actorId", action, "recordType", "recordId", after, "requestId") VALUES ($1, $2, $3, $4, now(), 'PARTNER', $5, 'portalOrders.addFile', $6, $7, jsonb_build_object('fileId', $8::text), $9)`,
      values: [newId(), w.tenant, w.ids.company, w.ids.p1, newId(), recordType, recordId, id, newId()],
    },
  ]
}
/** A message on the order's chat (its thread made when there is none). */
async function message(orderId: string, author: 'PARTY' | 'USER', audience: 'PARTNER' | 'OFFICE'): Promise<void> {
  const [found] = await w.admin<{ id: string }>(`SELECT id FROM "Thread" WHERE "tenantId" = $1 AND "recordType" = 'SalesOrder' AND "recordId" = $2`, [w.tenant, orderId])
  const thread = found?.id ?? newId()
  await w.planted([
    ...(found ? [] : [{ sql: `INSERT INTO "Thread" (id, "tenantId", "companyId", "partyId", "recordType", "recordId", "replyToken", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, 'SalesOrder', $5, $6, now(), now())`, values: [thread, w.tenant, w.ids.company, w.ids.p1, orderId, randomBytes(24).toString('hex')] }]),
    {
      sql: `INSERT INTO "Message" (id, "tenantId", "threadId", "partyId", direction, audience, channel, "authorKind", "bodyText", at, "createdAt") VALUES ($1, $2, $3, $4, $5::"MessageDirection", $6::"MessageAudience", $7::"MessageChannel", $8::"MessageAuthorKind", 'Made-up words', now(), now())`,
      values: [newId(), w.tenant, thread, audience === 'PARTNER' ? w.ids.p1 : null, audience === 'OFFICE' ? 'INTERNAL_NOTE' : author === 'PARTY' ? 'INBOUND' : 'OUTBOUND', audience, author === 'PARTY' ? 'PORTAL' : 'APP', author],
    },
    { sql: `UPDATE "Thread" SET "lastMessageAt" = now() WHERE id = $1`, values: [thread] },
  ])
}

beforeAll(async () => {
  w = await officeWorld('s3orderpage') // the database label owb_of1_s3orderpage: 19 characters (at most 20)
}, 900_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

describe('OP-1 the message the order was sent with', () => {
  it('the card: subject, text, who sent it, its files; a priced file only with the price right; its first words on the list', async () => {
    const note = `Ciao, made-up words.\n\nTwo suits for Rossi ${'and one more line of words '.repeat(8)}`
    await w.planted([
      { sql: `UPDATE "PortalOrderRequest" SET subject = 'Made-up: suits for March', note = $2 WHERE id = $1`, values: [w.ids.rq2, note] },
      ...customerFile('PortalOrderRequest', w.ids.rq2, 'made-up-sketch.pdf'),
      ...customerFile('PortalOrderRequest', w.ids.rq2, 'made-up-prices.pdf', { priced: true }),
    ])
    const sales = (await orderOf('sales', w.ids.so2)).message
    expect(sales).toMatchObject({ subject: 'Made-up: suits for March', text: note.trim(), sentAt: expect.any(String) })
    expect(sales.files.map((file: Json) => file.originalName)).toEqual(['made-up-sketch.pdf'])
    expect(sales.files[0]).toMatchObject({ from: { side: 'CUSTOMER' }, canChange: { rename: expect.any(Boolean), replace: expect.any(Boolean), remove: expect.any(Boolean) } })
    expect((await orderOf('priced', w.ids.so2)).message.files).toHaveLength(2)
    const { snippet } = (await sheetRow('sales', w.ids.so2))!
    expect(snippet.startsWith('Ciao, made-up words. Two suits for Rossi')).toBe(true)
    expect(snippet).not.toContain('\n')
    expect([...snippet].length).toBeLessThanOrEqual(120)
  })

  it('nothing written: no card and no words', async () => {
    const none = await w.admin(`SELECT 1 FROM "PortalOrderRequest" WHERE "salesOrderId" = $1`, [w.ids.so1])
    expect(none, 'SEED-SO-0001 came from a quote').toEqual([])
    expect((await orderOf('sales', w.ids.so1)).message).toBeNull()
    expect((await sheetRow('sales', w.ids.so1))!.snippet).toBeNull()
  })
})

describe('OP-2 not read', () => {
  it('what was there before the person is quiet; a customer file and message make the row bold; opening it makes it quiet again', async () => {
    expect(await sheetRow('sales', w.ids.so1)).toMatchObject({ unread: false, news: { newOrder: false, newFiles: 0 } })
    await w.planted(customerFile('SalesOrder', w.ids.so1, 'made-up-logo.pdf'))
    expect(await sheetRow('sales', w.ids.so1)).toMatchObject({ unread: true, news: { newFiles: 1 } })
    await message(w.ids.so1, 'PARTY', 'PARTNER')
    expect(await sheetRow('sales', w.ids.so1)).toMatchObject({ unread: true, news: { newFiles: 1, newMessages: expect.any(Number) } })

    const before = { audit: await count('AuditLog'), events: await count('OutboxEvent') }
    expect(await marked('sales', `${S}/${w.ids.so1}/seen`)).toBe(1)
    expect(await sheetRow('sales', w.ids.so1)).toMatchObject({ unread: false, news: { newFiles: 0 } })
    // Another person still reads it as new: a mark is the person's own.
    expect(await sheetRow('priced', w.ids.so1)).toMatchObject({ unread: true, news: { newFiles: 1 } })
    expect(await marksOf('priced')).toEqual([])
    // Invited long ago, they began a moment ago: what came before that is not new to them, on this list as in their chats.
    const invitation = newId()
    await w.planted([{ sql: `INSERT INTO "Invitation" (id, "tenantId", "userId", email, "tokenHash", "expiresAt", "acceptedAt") VALUES ($1, $2, $3, 'made-up.invited@example.com', $4, now() + interval '5 days', now())`, values: [invitation, w.tenant, w.people['priced' as OfficeKey], `made-up-${invitation}`] }])
    expect(await sheetRow('priced', w.ids.so1)).toMatchObject({ unread: false, news: { newFiles: 0 } })
    await w.planted([{ sql: `DELETE FROM "Invitation" WHERE id = $1`, values: [invitation] }])
    // A personal mark: no audit row, no event.
    expect({ audit: await count('AuditLog'), events: await count('OutboxEvent') }).toEqual(before)
  })

  it('the factory\'s own words and an internal note are no news to the office', async () => {
    await marked('sales', `${S}/${w.ids.so1}/seen`)
    await message(w.ids.so1, 'USER', 'PARTNER')
    await message(w.ids.so1, 'USER', 'OFFICE')
    expect((await sheetRow('sales', w.ids.so1))!.unread).toBe(false)
  })

  it('marked not read by hand: bold with nothing new, until it is opened; many at once, orders and requests mixed; twice is the same as once', async () => {
    expect(await marked('sales', `${S}/${w.ids.so1}/unread`)).toBe(1)
    expect(await sheetRow('sales', w.ids.so1)).toMatchObject({ unread: true, news: { newFiles: 0 } })
    expect(await marked('sales', `${S}/seen-many`, { ids: [w.ids.so1, w.ids.so1, w.ids.rq1, newId()] })).toBe(2)
    expect((await sheetRow('sales', w.ids.so1))!.unread).toBe(false)
    expect(await marked('sales', `${S}/unread-many`, { ids: [w.ids.rq1, w.ids.so3] })).toBe(2)
    expect((await sheetRow('sales', w.ids.rq1))!.unread).toBe(true)
    expect((await sheetRow('sales', w.ids.so3))!.unread).toBe(true)
    expect(await marked('sales', `/sales/order-requests/${w.ids.rq1}/seen`)).toBe(1)
    expect((await sheetRow('sales', w.ids.rq1))!.unread).toBe(false)
    expect(await marksOf('sales')).toHaveLength(3)
    expect((await w.post('sales', `${S}/seen-many`, { ids: Array.from({ length: 101 }, () => newId()) })).statusCode).toBe(400)
  })

  it('an order the customer has just sent is new to everybody; opening the confirmed order quiets what its request said', async () => {
    const person = newId()
    await w.planted([
      { sql: `INSERT INTO "User" (id, "tenantId", email, "displayName", status, audience, "partyId", "partnerKind") VALUES ($1, $2, $3, 'Made-up buyer', 'ACTIVE', 'PARTNER', $4, 'CUSTOMER')`, values: [person, w.tenant, `op2.${person}@example.com`, w.ids.p1] },
      { sql: `UPDATE "PortalOrderRequest" SET "sentAt" = now(), "sentById" = $2 WHERE id = ANY($1::uuid[])`, values: [[w.ids.rq1, w.ids.rq2], person] },
    ])
    expect(await sheetRow('priced', w.ids.rq1)).toMatchObject({ unread: true, news: { newOrder: true } })
    expect(await sheetRow('priced', w.ids.so2)).toMatchObject({ unread: true, news: { newOrder: true } })
    await marked('priced', `${S}/${w.ids.so2}/seen`)
    expect(await sheetRow('priced', w.ids.so2)).toMatchObject({ unread: false, news: { newOrder: false, newFiles: 0 } })
  })
})

describe('OP-3 the walls of the marks', () => {
  it('no order right: 403; another customer\'s reader: 404 alone, left out and uncounted in a many', async () => {
    expect((await w.post('nobody', `${S}/${w.ids.so1}/seen`)).statusCode).toBe(403)
    for (const url of [`${S}/${w.ids.so1}/seen`, `${S}/${w.ids.so1}/unread`, `/sales/order-requests/${w.ids.rq1}/seen`, `/sales/order-requests/${w.ids.rq1}/unread`]) expect((await w.post('onlyP4', url)).statusCode, url).toBe(404)
    const unknown = await w.post('onlyP4', `${S}/${newId()}/seen`)
    const walled = await w.post('onlyP4', `${S}/${w.ids.so1}/seen`)
    expect(walled.json().error.message).toBe(unknown.json().error.message)
    expect(await marked('onlyP4', `${S}/seen-many`, { ids: [w.ids.so1, w.ids.so2, w.ids.rq1] })).toBe(0)
    expect(await marksOf('onlyP4')).toEqual([])
  })
})

describe('OP-4 the one count', () => {
  const counts = async (who: OfficeKey, id: string): Promise<{ forYou: number; onOther: number }> => {
    const row = await sheetRow(who, id)
    const { waits } = await orderOf(who, id)
    // The list's numbers are the window's rows.
    expect(row!.waitCounts).toEqual({ forYou: waits.forYou.length, onOther: waits.onOther.length })
    for (const entry of [...waits.forYou, ...waits.onOther]) expect(Object.keys(entry).sort()).toEqual(['door', 'kind', 'label', 'late', 'since'])
    return row!.waitCounts
  }

  it('a change asked by the customer: +1 for us, −1 when it is answered; our counter-offer waits on the customer', async () => {
    const before = await counts('sales', w.ids.so1)
    const ask = newId()
    await w.planted([{ sql: `INSERT INTO "OrderChangeRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, status, "createdById") SELECT $1, "tenantId", "companyId", "partyId", id, 'CHANGE', 'OPEN', $3 FROM "SalesOrder" WHERE id = $2`, values: [ask, w.ids.so1, newId()] }])
    expect(await counts('sales', w.ids.so1)).toEqual({ forYou: before.forYou + 1, onOther: before.onOther })
    expect((await orderOf('sales', w.ids.so1)).waits.forYou).toContainEqual(expect.objectContaining({ kind: 'CHANGE_REQUEST', door: { to: 'CHANGE_REQUEST', id: ask } }))
    const offer = newId()
    await w.planted([
      { sql: `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", status, version, "createdAt", "updatedAt") VALUES ($1, $2, $3, 'OrderChangeRequest', $4, $5, 'COUNTER_OFFER', 'Made-up: is this offer right?', now() + interval '5 days', 'OPEN', 1, now(), now())`, values: [offer, w.tenant, w.ids.company, ask, w.ids.p1] },
      { sql: `UPDATE "OrderChangeRequest" SET status = 'COUNTERED', "counterApprovalId" = $2, "counteredAt" = now() WHERE id = $1`, values: [ask, offer] },
    ])
    expect(await counts('sales', w.ids.so1)).toEqual({ forYou: before.forYou, onOther: before.onOther + 1 })
    await w.planted([{ sql: `UPDATE "OrderChangeRequest" SET status = 'REFUSED', "answeredAt" = now() WHERE id = $1`, values: [ask] }])
    expect(await counts('sales', w.ids.so1)).toEqual(before)
  })

  it('new lines the customer asked for after Confirm: one row for the order with how many, gone when none waits (session 2 PR 3)', async () => {
    const before = await counts('sales', w.ids.so1)
    const asks = [newId(), newId()]
    await w.planted(asks.map((id) => ({ sql: `INSERT INTO "OrderLineAsk" (id, "tenantId", "companyId", "partyId", "orderId", status, kind, description, size, quantity) SELECT $1, "tenantId", "companyId", "partyId", id, 'ASKED', 'DESCRIBED', 'Made-up: a suit for the new rider', '52', 1 FROM "SalesOrder" WHERE id = $2`, values: [id, w.ids.so1] })))
    expect(await counts('sales', w.ids.so1)).toEqual({ forYou: before.forYou + 1, onOther: before.onOther })
    const row = ((await orderOf('sales', w.ids.so1)).waits.forYou as Json[]).find((entry) => entry.kind === 'NEW_LINES')
    expect(row).toMatchObject({ door: { to: 'LINES', id: w.ids.so1 }, label: { en: 'Answer the new lines the customer asked for: 2' } })
    await w.planted(asks.map((id) => ({ sql: `UPDATE "OrderLineAsk" SET status = 'WITHDRAWN', "withdrawnAt" = now() WHERE id = $1`, values: [id] })))
    expect(await counts('sales', w.ids.so1)).toEqual(before)
  })

  it('"I paid" and an open deposit: only with the price right, the deposit from its day, "I paid" ours until paid or not found; the designer on the order counts no payment', async () => {
    await w.planted([{ sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason) VALUES ($1, $2, 'SalesOrder', $3, $4, 'ADDED')`, values: [newId(), w.tenant, w.ids.so3, w.people.designer] }])
    const before = { sales: await counts('sales', w.ids.so3), priced: await counts('priced', w.ids.so3), designer: await counts('designer', w.ids.so3) }
    const [deposit, notice] = [newId(), newId()]
    await w.planted([{ sql: `INSERT INTO "DepositRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, currency, amount, "dueDate", "fiscalDocument", "fiscalRule") SELECT $1, "tenantId", "companyId", "partyId", id, 'ACCONTO', 'EUR', 30000, CURRENT_DATE + 5, 'NONE', 'test.deposit.EU_B2B_VIES' FROM "SalesOrder" WHERE id = $2`, values: [deposit, w.ids.so3] }])
    // End check (walk T4): its day is ahead — later on Money, so it waits for nobody yet; on its day it is the customer's.
    expect(await counts('priced', w.ids.so3)).toEqual(before.priced)
    await w.planted([{ sql: `UPDATE "DepositRequest" SET "dueDate" = CURRENT_DATE WHERE id = $1`, values: [deposit] }])
    expect(await counts('priced', w.ids.so3)).toEqual({ forYou: before.priced.forYou, onOther: before.priced.onOther + 1 })
    // The customer says it paid: ours to check, no longer asked of it.
    await w.planted([{ sql: `INSERT INTO "PaymentNotice" (id, "tenantId", "companyId", "partyId", "salesOrderId", "depositRequestId", amount, currency, "paidOn", state, version, "createdAt", "updatedAt") SELECT $1, "tenantId", "companyId", "partyId", id, $3, 30000, 'EUR', CURRENT_DATE, 'OPEN', 1, now(), now() FROM "SalesOrder" WHERE id = $2`, values: [notice, w.ids.so3, deposit] }])
    expect(await counts('priced', w.ids.so3)).toEqual({ forYou: before.priced.forYou + 1, onOther: before.priced.onOther })
    expect(await counts('sales', w.ids.so3)).toEqual(before.sales)
    expect(await counts('designer', w.ids.so3)).toEqual(before.designer)
    const text = JSON.stringify((await orderOf('designer', w.ids.so3)).waits)
    expect(text).not.toContain(deposit)
    expect(text).not.toContain(notice)
    // End check (walk T10). The office's "not found" (DISMISSED, asks-that-break AB-1) gives the turn back to the customer: the deposit is
    // asked again. A second "I paid", RECORDED (it books no payment), stays ours while the deposit is still open; paid, nothing waits.
    await w.planted([{ sql: `UPDATE "PaymentNotice" SET state = 'DISMISSED', "answeredAt" = now(), "answeredById" = $2 WHERE id = $1`, values: [notice, w.people.priced] }])
    expect(await counts('priced', w.ids.so3)).toEqual({ forYou: before.priced.forYou, onOther: before.priced.onOther + 1 })
    const again = newId()
    await w.planted([{ sql: `INSERT INTO "PaymentNotice" (id, "tenantId", "companyId", "partyId", "salesOrderId", "depositRequestId", amount, currency, "paidOn", state, version, "createdAt", "updatedAt") SELECT $1, "tenantId", "companyId", "partyId", id, $3, 30000, 'EUR', CURRENT_DATE, 'OPEN', 1, now(), now() FROM "SalesOrder" WHERE id = $2`, values: [again, w.ids.so3, deposit] }])
    await w.planted([{ sql: `UPDATE "PaymentNotice" SET state = 'RECORDED', "answeredAt" = now(), "answeredById" = $2 WHERE id = $1`, values: [again, w.people.priced] }])
    expect(await counts('priced', w.ids.so3)).toEqual({ forYou: before.priced.forYou + 1, onOther: before.priced.onOther })
    expect((await orderOf('priced', w.ids.so3)).waits.forYou).toContainEqual(expect.objectContaining({ kind: 'PAYMENT_NOTICE', door: { to: 'PAYMENT_NOTICE', id: again } }))
    await w.planted([{ sql: `UPDATE "DepositRequest" SET status = 'PAID', "paidAt" = now() WHERE id = $1`, values: [deposit] }])
    expect(await counts('priced', w.ids.so3)).toEqual(before.priced)
  })

  it('the changed order waits on the customer for every office reader, priced or not; the customer\'s "no" is ours; the row is counted, never priced', async () => {
    // End check (th9 step 13; the walk's fault C): Sales sees no price (Owner O1) and makes the change; its ask must count for Sales too.
    const unpriced = (waits: Json): void => {
      const text = readableText(waits)
      expect(text).not.toMatch(/"[a-zA-Z]*(amount|Amount|total|Total|price|Price|currency|Currency)[a-zA-Z]*":/)
      for (const figure of ['84000', '88100', '102480', '107480']) expect(text).not.toContain(figure)
    }
    const held = (await w.admin<{ held: Date | null }>(`SELECT "reapprovalNeededAt" AS held FROM "SalesOrder" WHERE id = $1`, [w.ids.so2]))[0]!.held
    const before = { sales: await counts('sales', w.ids.so2), priced: await counts('priced', w.ids.so2) }
    const [amendment, ask] = [newId(), newId()]
    await w.planted([
      {
        sql: `INSERT INTO "SalesOrderAmendment" (id, "tenantId", "companyId", "orderId", "partyId", revision, reason, before, after, "netAmountBefore", "netAmountAfter", "grossAmountBefore", "grossAmountAfter", "reacceptanceNeeded", "requestId", "createdAt", "createdById")
              SELECT $1, "tenantId", "companyId", id, "partyId", 77, 'Made-up: two more jackets.', '{"header":{},"lines":[]}'::jsonb, '{"header":{},"lines":[]}'::jsonb, 84000, 88100, 102480, 107480, true, 'op4-changed-order', now(), $3 FROM "SalesOrder" WHERE id = $2`,
        values: [amendment, w.ids.so2, w.people.sales],
      },
      { sql: `UPDATE "SalesOrder" SET "reapprovalNeededAt" = now() WHERE id = $1`, values: [w.ids.so2] },
      { sql: `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", status, version, "createdAt", "updatedAt") VALUES ($1, $2, $3, 'SalesOrderAmendment', $4, $5, 'REVISED_ORDER', 'Made-up: do you accept the changed order?', now() + interval '5 days', 'OPEN', 1, now(), now())`, values: [ask, w.tenant, w.ids.company, amendment, w.ids.p1] },
    ])
    for (const who of ['sales', 'priced'] as const) {
      expect(await counts(who, w.ids.so2), who).toEqual({ forYou: before[who].forYou, onOther: before[who].onOther + 1 })
      const { waits } = await orderOf(who, w.ids.so2)
      expect(waits.onOther, who).toContainEqual(expect.objectContaining({ kind: 'ACCEPT', door: { to: 'APPROVAL', id: ask } }))
      unpriced(waits)
    }
    // The customer says no: the order still waits for the yes, so it is ours (put it back, or change it again).
    await w.planted([{ sql: `UPDATE "ApprovalRequest" SET status = 'REFUSED', "answeredAt" = now(), answer = 'Made-up: no.' WHERE id = $1`, values: [ask] }])
    for (const who of ['sales', 'priced'] as const) {
      expect(await counts(who, w.ids.so2), who).toEqual({ forYou: before[who].forYou + 1, onOther: before[who].onOther })
      const { waits } = await orderOf(who, w.ids.so2)
      expect(waits.forYou, who).toContainEqual(expect.objectContaining({ kind: 'REVISION_REFUSED', door: { to: 'ACCEPTANCE', id: amendment } }))
      unpriced(waits)
    }
    await w.planted([{ sql: `UPDATE "SalesOrder" SET "reapprovalNeededAt" = $2 WHERE id = $1`, values: [w.ids.so2, held] }])
    expect(await counts('sales', w.ids.so2)).toEqual(before.sales)
  })

  it('a design asked on the Sent order counts on it; another customer\'s reader reads none of it', async () => {
    const before = (await sheetRow('sales', w.ids.rq1))!.waitCounts
    const design = newId()
    await w.planted([{ sql: `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", status, version, "createdAt", "updatedAt") VALUES ($1, $2, $3, 'PortalOrderRequest', $4, $5, 'ARTWORK', 'Made-up: is the logo right?', now() - interval '1 day', 'OPEN', 1, now(), now())`, values: [design, w.tenant, w.ids.company, w.ids.rq1, w.ids.p1] }])
    expect((await sheetRow('sales', w.ids.rq1))!.waitCounts).toEqual({ forYou: before.forYou, onOther: before.onOther + 1 })
    const walled = await w.get('onlyP4', `${S}/sheet?limit=100`)
    expect(walled.body).not.toContain(w.ids.rq1)
    expect(walled.body).not.toContain(w.ids.so1)
  })
})

describe('OP-5 the picture, live on the other door', () => {
  it('who set it and when on the read; the event carries the ids only', async () => {
    const [file] = customerFile('SalesOrder', w.ids.so1, 'made-up-page.pdf')
    await w.planted([file!])
    const fileId = file!.values[0] as string
    const { version } = await orderOf('sales', w.ids.so1)
    const set = await w.post('sales', `${S}/${w.ids.so1}/picture`, { fileId, version })
    expect(set.statusCode, set.body.slice(0, 400)).toBe(200)
    expect(await orderOf('sales', w.ids.so1)).toMatchObject({ pictureFileId: fileId, pictureSetBy: { side: 'FACTORY', name: 'Made-up sales' }, pictureSetAt: expect.any(String) })
    const events = await w.admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'sales_order.picture_set' ORDER BY "occurredAt" DESC`, [w.tenant])
    expect(Object.keys(events[0]!.payload).sort()).toEqual(['number', 'orderId', 'partyId'])
    expect(JSON.stringify(events[0]!.payload)).not.toContain(fileId)
  })
})

describe('OP-6 the customer changed a file after the print', () => {
  it('the list and the order say it until somebody of the office presses Seen; before the print, and to other readers, nothing', async () => {
    const says = async (who: OfficeKey) => [(await sheetRow(who, w.ids.so2))?.news.fileChangedAfterPrint, (await orderOf(who, w.ids.so2)).customerFileChangedAfterPrint]
    const change = (afterPrint: boolean) => {
      const [file] = customerFile('SalesOrder', w.ids.so2, 'made-up-sizes.pdf')
      const fileId = file!.values[0] as string
      return {
        fileId,
        rows: [
          file!,
          {
            sql: `INSERT INTO "AuditLog" (id, "tenantId", "companyId", "partyId", at, audience, "actorId", action, "recordType", "recordId", after, "requestId") VALUES ($1, $2, $3, $4, now(), 'PARTNER', $5, 'portal.files.replace', 'StoredFile', $6, $7::jsonb, $8)`,
            values: [newId(), w.tenant, w.ids.company, w.ids.p1, newId(), fileId, JSON.stringify({ fileIds: [fileId], orderId: w.ids.so2, act: 'REPLACED', afterPrint }), newId()],
          },
        ],
      }
    }
    await w.planted(change(false).rows)
    expect(await says('sales')).toEqual([false, null])
    const printed = change(true)
    await w.planted([
      { sql: `INSERT INTO "OrderPrint" (id, "tenantId", "companyId", "partyId", "salesOrderId", kind, pages, cards) SELECT $1, "tenantId", "companyId", "partyId", id, 'FIRST', '[]', '[]' FROM "SalesOrder" WHERE id = $2 AND NOT EXISTS (SELECT 1 FROM "OrderPrint" WHERE "salesOrderId" = $2)`, values: [newId(), w.ids.so2] },
      ...printed.rows,
    ])
    expect(await says('sales')).toEqual([true, expect.objectContaining({ fileId: printed.fileId, act: 'REPLACED' })])
    expect((await sheetRow('sales', w.ids.so1))!.news.fileChangedAfterPrint).toBe(false)
    expect((await w.get('onlyP4', `${S}/sheet?limit=100`)).body).not.toContain('"fileChangedAfterPrint":true')
    // Opening the order is this person's "seen"; the warning stays for everybody until Seen on the notice.
    await marked('sales', `${S}/${w.ids.so2}/seen`)
    expect((await says('sales'))[0]).toBe(true)
    const seen = await w.post('sales', `${S}/${w.ids.so2}/file-change-seen`, {})
    expect(seen.statusCode, seen.body.slice(0, 400)).toBe(200)
    for (const who of ['sales', 'priced'] as const) expect(await says(who)).toEqual([false, null])
  })
})
