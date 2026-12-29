import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { officeWorld, type Json, type OfficeWorld } from './testing/office-world'
import { readableText } from '../../../testing/readable'

/**
 * Next round 2026-12-18 (B2, PR-2's leftover "I paid"): a count on a list or a card is a count of the SAME rows the order page's "Things that
 * wait" shows (./waits.ts orderWaitsOf), under the same walls — on the office world (a throwaway PostgreSQL 17 database from the
 * migrations, row-level security real; the seeds' SEED-SO-0001/-0002/-0003 of customer P1). Rows are planted with the database's rules off.
 *
 *   B2        the sheet's "n to answer" (news.openAsks) counts EVERY open ask of the customer — a rush and a hold too, not only a change or
 *             a cancel — exactly as the order page's CHANGE_REQUEST rows, and the same asks are in "n for you" (waitCounts.forYou);
 *             a counter-offer the customer still answers is theirs (never "to answer"); a role limited to another customer reads none.
 *   saysPaid  the board's "The customer says it paid" counts the order page's PAYMENT_NOTICE rows — money: a reader with the price right
 *             (priced) counts them, the Sales template without it (sales) none; the same number as the pages' rows.
 * Every name and number is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/sales/orders/sheet-counts`.
 */

vi.setConfig({ testTimeout: 180_000 })

let w: OfficeWorld

beforeAll(async () => {
  w = await officeWorld('sheetcnt') // the database label owb_of1_<name>: at most 20 characters
}, 900_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

type Who = Parameters<OfficeWorld['get']>[0]
const sheetRow = async (who: Who, orderId: string): Promise<Json | undefined> => {
  const answer = await w.get(who, '/sales/orders/sheet?limit=100&life=all')
  expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200)
  return ((answer.json() as { rows: Json[] }).rows).find((row) => row.id === orderId)
}
/** The order page's window of what waits: GET /sales/orders/:orderId answers `{ order }`, the window is `order.waits` (contract.ts orderView). */
const waitsOf = async (who: Who, orderId: string): Promise<{ forYou: Json[]; onOther: Json[] }> => {
  const answer = await w.get(who, `/sales/orders/${orderId}`)
  expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200)
  return (answer.json() as { order: { waits: { forYou: Json[]; onOther: Json[] } } }).order.waits
}
const pageWaits = async (who: Who, orderId: string): Promise<Json[]> => {
  const waits = await waitsOf(who, orderId)
  return [...waits.forYou, ...waits.onOther]
}
const forYouOf = async (who: Who, orderId: string): Promise<Json[]> => (await waitsOf(who, orderId)).forYou
/** An OPEN ask of the customer on the order, as the portal writes it (kind and state only: the reads are under test). */
const ask = (id: string, orderId: string, kind: 'CHANGE' | 'RUSH' | 'HOLD') => ({
  sql: `INSERT INTO "OrderChangeRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, status, reason) SELECT $1, "tenantId", "companyId", "partyId", id, $3::"OrderChangeRequestKind", 'OPEN', 'Made-up: as the customer wrote it' FROM "SalesOrder" WHERE id = $2`,
  values: [id, orderId, kind],
})
/**
 * Our counter-offer on an OPEN ask, as the office writes it: an OPEN COUNTER_OFFER request to the ask's customer, and the ask COUNTERED
 * with it, by whom, when and what it offers (words: no fee, so no money). The database's rule: a COUNTERED ask always carries its
 * counter-offer — one without it reads as a counter-offer answered or lapsed (COUNTER_AGREED, ours again: ./waits.ts).
 */
const counterOffer = (askId: string, offerId: string, byId: string) => [
  {
    sql: `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", status, version, "createdAt", "updatedAt") SELECT $1, "tenantId", "companyId", 'OrderChangeRequest', id, "partyId", 'COUNTER_OFFER', 'Made-up: is this offer right?', now() + interval '5 days', 'OPEN', 1, now(), now() FROM "OrderChangeRequest" WHERE id = $2`,
    values: [offerId, askId],
  },
  {
    sql: `UPDATE "OrderChangeRequest" SET status = 'COUNTERED', "counterApprovalId" = $2, "counteredAt" = now(), "counteredById" = $3, "counterNote" = 'Made-up: in black, not in red.' WHERE id = $1`,
    values: [askId, offerId, byId],
  },
]

describe('B2 — "n to answer" is the order page\'s CHANGE_REQUEST rows: every open ask, a rush and a hold too', () => {
  it('a RUSH and a HOLD count in "to answer" AND in "for you", as the page\'s rows; a COUNTERED ask is not "to answer"', async () => {
    const order = w.ids.so3
    const before = await sheetRow('sales', order)
    expect(before, 'SEED-SO-0003 is a row of the sheet').toBeDefined()
    const [rush, hold, countered, offer] = [newId(), newId(), newId(), newId()]
    await w.planted([ask(rush, order, 'RUSH'), ask(hold, order, 'HOLD'), ask(countered, order, 'CHANGE'), ...counterOffer(countered, offer, w.people.sales)])
    const after = (await sheetRow('sales', order))!
    expect(after.news.openAsks).toBe(before!.news.openAsks + 2)
    // The rush and the hold are ours; the countered ask waits on the customer (our open counter-offer), never "for you".
    expect(after.waitCounts).toEqual({ forYou: before!.waitCounts.forYou + 2, onOther: before!.waitCounts.onOther + 1 })
    expect((await waitsOf('sales', order)).onOther).toContainEqual(expect.objectContaining({ kind: 'COUNTER', door: { to: 'CHANGE_REQUEST', id: countered } }))
    // ONE rule with the order page: "to answer" = its CHANGE_REQUEST rows, each a door to its ask.
    const rows = await pageWaits('sales', order)
    const asks = rows.filter((row) => row.kind === 'CHANGE_REQUEST')
    expect(after.news.openAsks).toBe(asks.length)
    expect(asks.map((row) => row.door.id)).toEqual(expect.arrayContaining([rush, hold]))
    expect(asks.map((row) => row.door.id)).not.toContain(countered)
    // Both are the office's turn: in "for you" on the page too.
    expect((await forYouOf('sales', order)).filter((row) => row.kind === 'CHANGE_REQUEST').map((row) => row.door.id)).toEqual(expect.arrayContaining([rush, hold]))
    // Answered (refused here, past the rules): neither counts any more.
    await w.planted([{ sql: `UPDATE "OrderChangeRequest" SET status = 'REFUSED', "answeredAt" = now() WHERE id = ANY($1::uuid[])`, values: [[rush, hold]] }])
    expect((await sheetRow('sales', order))!.news.openAsks).toBe(before!.news.openAsks)
  })

  it('BRAND WALL: a role limited to another customer finds no row of P1, so no count of its asks', async () => {
    await w.planted([ask(newId(), w.ids.so1, 'RUSH')])
    expect(await sheetRow('onlyP4', w.ids.so1)).toBeUndefined()
  })
})

describe('saysPaid — the board counts the order page\'s PAYMENT_NOTICE rows, money-gated', () => {
  const board = async (who: Who): Promise<number> => {
    const answer = await w.get(who, `/sales/orders/board?partyId=${w.ids.p1}`)
    expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200)
    return (answer.json() as Json).saysPaid as number
  }
  it('an OPEN "I paid" notice: counted for the price holder, 0 for Sales without the price right — the pages\' own rows', async () => {
    const before = await board('priced')
    await w.planted([
      {
        sql: `INSERT INTO "PaymentNotice" (id, "tenantId", "companyId", "partyId", "salesOrderId", amount, currency, "paidOn", state, version, "createdAt", "updatedAt") SELECT $1, "tenantId", "companyId", "partyId", id, 12300, 'EUR', CURRENT_DATE, 'OPEN', 1, now(), now() FROM "SalesOrder" WHERE id = $2`,
        values: [newId(), w.ids.so2],
      },
    ])
    expect(await board('priced')).toBe(before + 1)
    expect(await board('sales')).toBe(0)
    // The same number as the customer's orders' pages show (PAYMENT_NOTICE rows), never an amount.
    let rows = 0
    for (const order of [w.ids.so1, w.ids.so2, w.ids.so3]) rows += (await pageWaits('priced', order)).filter((row) => row.kind === 'PAYMENT_NOTICE').length
    expect(await board('priced')).toBe(rows)
    const answer = await w.get('priced', `/sales/orders/board?partyId=${w.ids.p1}`)
    expect(readableText(answer.body)).not.toContain('12300')
  })

  it('WALL: a role limited to another customer counts none of P1\'s notices', async () => {
    expect(await board('onlyP4')).toBe(0)
  })
})
