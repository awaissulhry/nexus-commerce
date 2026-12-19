import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { CUSTOMER_WAIT_WORDS } from './customer-waits'
import { keysIn, MONEY_KEY, officeWorld, type Json, type OfficeWorld } from './testing/office-world'

/**
 * owr-s2-9c (S2 SERVER: the reads the web asked for) through the app's real routes on a throwaway PostgreSQL 17 database from the
 * migrations (the runtime login: row-level security is real) — the office orders world (seeds up to the customer portal:
 * SEED-SO-0001/-0002/-0003 are customer P1's). Approvals, deposit requests, files and follows are planted with the database's rules off.
 * Every name is made up. Tests WRITTEN, run at the end run (the Owner's rule):
 * `node scripts/factory/run-pg-tests.mjs modules/sales/orders/owr-s2-9c-reads`.
 *
 *   O9    GET /sales/customers/:partyId/customer-waits (07:27): per open order of the customer what waits on it — a design approval
 *         (DESIGN), a changed order asked to accept (ACCEPT: its page's row, an OPEN ask), an open deposit (DEPOSIT) — in the
 *         design's order, in en + it; an order with nothing waiting is left out
 *   WALL  another customer's role: 404 "Customer not found." (as an unknown id); neither right: 403; the designer reads only the
 *         orders she is on; no amount, price or cost key in any answer; never a worker
 *   FILES GET /sales/orders/:orderId/files (08:15): an order's own file names its earlier versions (newest first); `places` and
 *         `floorSiteId` are in the answer; a reader with no quality or shipping right gets no place
 */

vi.setConfig({ testTimeout: 120_000 })

let w: OfficeWorld
const APPROVAL = newId()
const REVISION = newId()
const DEPOSIT = newId()
const FILE = { v1: newId(), v2: newId() }

beforeAll(async () => {
  w = await officeWorld('s29creads') // owr-s2-29: the label held 23 characters (at most 20: "Bad test database label")
  const store = newId()
  const file = (id: string, versionNo: number, seriesId: string | null, superseded: boolean, name: string) => ({
    sql: `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "versionNo", "seriesId", "supersededAt", "availableAt")
          VALUES ($1, $2, $3, 'SalesOrder', $4, 'DOCUMENT', $5, 'application/pdf', 2400, repeat('0', 64), $6, $7, 'AVAILABLE', '{OFFICE}'::"FileAudience"[], $8, $9, $10, now())`,
    values: [id, w.tenant, w.ids.company, w.ids.so1, name, store, `test/${id}`, versionNo, seriesId, superseded ? new Date() : null],
  })
  await w.planted([
    // DESIGN: an OPEN artwork approval on SEED-SO-0001.
    {
      sql: `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", status, version, "createdAt", "updatedAt")
            VALUES ($1, $2, $3, 'SalesOrder', $4, $5, 'ARTWORK', 'Made-up: is the logo right?', now() + interval '7 days', 'OPEN', 1, now(), now())`,
      values: [APPROVAL, w.tenant, w.ids.company, w.ids.so1, w.ids.p1],
    },
    // ACCEPT: SEED-SO-0002 waits for the customer's yes to a change — next round 2026-12-18 (PR-4 fix 3): as its order page says it, a
    // revision and its OPEN REVISED_ORDER ask of the customer (the page's ACCEPT row), never the mark alone.
    { sql: `UPDATE "SalesOrder" SET "reapprovalNeededAt" = now(), status = 'CONFIRMED' WHERE id = $1`, values: [w.ids.so2] },
    {
      sql: `INSERT INTO "SalesOrderAmendment" (id, "tenantId", "companyId", "orderId", "partyId", revision, reason, before, after, "netAmountBefore", "netAmountAfter", "grossAmountBefore", "grossAmountAfter", "reacceptanceNeeded", "requestId", "createdAt")
            SELECT $1, "tenantId", "companyId", id, "partyId", 77, 'Made-up: two more jackets.', '{"header":{},"lines":[]}'::jsonb, '{"header":{},"lines":[]}'::jsonb, 0, 0, 0, 0, true, 'owr-s2-9c-accept', now() FROM "SalesOrder" WHERE id = $2`,
      values: [REVISION, w.ids.so2],
    },
    {
      sql: `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", status, version, "createdAt", "updatedAt")
            VALUES ($1, $2, $3, 'SalesOrderAmendment', $4, $5, 'REVISED_ORDER', 'Made-up: do you accept the changed order?', now() + interval '7 days', 'OPEN', 1, now(), now())`,
      values: [newId(), w.tenant, w.ids.company, REVISION, w.ids.p1],
    },
    // DEPOSIT: SEED-SO-0001 requires a deposit and its request is open (the amount never leaves).
    { sql: `UPDATE "SalesOrder" SET "depositRequired" = true, status = 'CONFIRMED' WHERE id = $1`, values: [w.ids.so1] },
    {
      sql: `INSERT INTO "DepositRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, currency, amount, "dueDate", "fiscalDocument", "fiscalRule", status, version, "createdAt", "updatedAt")
            VALUES ($1, $2, $3, $4, $5, 'ACCONTO', 'EUR', 123456, current_date + 7, 'NONE', 'made-up-rule', 'OPEN', 1, now(), now())`,
      values: [DEPOSIT, w.tenant, w.ids.company, w.ids.p1, w.ids.so1],
    },
    // SEED-SO-0003: nothing waits on the customer (no approval, no mark, no deposit): left out.
    { sql: `UPDATE "SalesOrder" SET "reapprovalNeededAt" = NULL, "depositRequired" = false, status = 'CONFIRMED' WHERE id = $1`, values: [w.ids.so3] },
    // FILES: two versions of one document on SEED-SO-0001 (v1 replaced by v2).
    file(FILE.v1, 1, null, true, 'Made-up order sheet v1.pdf'),
    file(FILE.v2, 2, FILE.v1, false, 'Made-up order sheet v2.pdf'),
    // The designer is on SEED-SO-0002 only.
    { sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason) VALUES ($1, $2, 'SalesOrder', $3, $4, 'ADDED')`, values: [newId(), w.tenant, w.ids.so2, w.people.designer] },
  ])
}, 900_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

const waits = (who: Parameters<OfficeWorld['get']>[0], partyId: string) => w.get(who, `/sales/customers/${partyId}/customer-waits`)

describe('O9 what waits on the customer, per open order', () => {
  it('Sales: DESIGN and DEPOSIT on SEED-SO-0001, ACCEPT on SEED-SO-0002, in en + it; SEED-SO-0003 (nothing waits) left out', async () => {
    const read = await waits('sales', w.ids.p1)
    expect(read.statusCode, read.body.slice(0, 400)).toBe(200)
    const answer = read.json() as Json
    expect(answer.partyId).toBe(w.ids.p1)
    const byOrder = new Map((answer.orders as Json[]).map((row) => [row.orderId, row]))
    expect(byOrder.get(w.ids.so1)).toMatchObject({ number: 'SEED-SO-0001', things: [{ kind: 'DESIGN', words: CUSTOMER_WAIT_WORDS.DESIGN }, { kind: 'DEPOSIT', words: CUSTOMER_WAIT_WORDS.DEPOSIT }] })
    expect(byOrder.get(w.ids.so2)?.things).toEqual(expect.arrayContaining([{ kind: 'ACCEPT', words: CUSTOMER_WAIT_WORDS.ACCEPT }]))
    expect(byOrder.has(w.ids.so3)).toBe(false)
    for (const row of answer.orders as Json[]) expect(row.things.length).toBeGreaterThan(0)
  })

  it('MONEY: no amount, price or cost key; the deposit\'s amount never leaves (words only)', async () => {
    const answer = (await waits('sales', w.ids.p1)).json()
    expect([...keysIn(answer)].filter((key) => MONEY_KEY.test(key))).toEqual([])
    expect(JSON.stringify(answer)).not.toMatch(/123456|1234\.56|Made-up: is the logo right/)
  })

  it('WALL: another customer\'s role 404 (as an unknown id); an unknown id 404; neither right 403', async () => {
    const theirs = await waits('onlyP4', w.ids.p1)
    expect(theirs.statusCode).toBe(404)
    expect(theirs.json().error.message).toBe('Customer not found.')
    expect(theirs.body).not.toContain(w.ids.so1)
    expect((await waits('sales', newId())).statusCode).toBe(404)
    expect((await waits('nobody', w.ids.p1)).statusCode).toBe(403)
  })

  it('WALL: the designer reads only the orders she is on (on-the-order.ts): SEED-SO-0002, never SEED-SO-0001', async () => {
    const read = await waits('designer', w.ids.p1)
    expect(read.statusCode, read.body.slice(0, 300)).toBe(200)
    const ids = (read.json().orders as Json[]).map((row) => row.orderId)
    expect(ids).toContain(w.ids.so2)
    expect(ids).not.toContain(w.ids.so1)
  })
})

describe('FILES the order files read: earlier versions, upload places, the floor site', () => {
  it('an order\'s own file names its earlier versions, newest first; places and floorSiteId are in the answer', async () => {
    const read = await w.get('sales', `/sales/orders/${w.ids.so1}/files`)
    expect(read.statusCode, read.body.slice(0, 400)).toBe(200)
    const answer = read.json() as Json
    const files: Json[] = (answer.groups as Json[]).flatMap((group) => (group.files as Json[]).map((file): Json => ({ ...file, group: group.key })))
    const v2 = files.find((file) => file.id === FILE.v2)
    expect(v2).toMatchObject({ group: 'ORDER', versionNo: 2, versions: 2, earlier: [{ versionNo: 1, name: 'Made-up order sheet v1.pdf', at: expect.any(String) }] })
    // The replaced version is not a card of its own.
    expect(files.some((file) => file.id === FILE.v1)).toBe(false)
    // Every file of the order's own groups says its earlier versions ([] for a first version); other groups leave the key out.
    for (const file of files) {
      if (file.group === 'ORDER' || file.group === 'LINES') expect(Array.isArray(file.earlier), file.id).toBe(true)
      else expect(file).not.toHaveProperty('earlier')
    }
    // Sales holds no quality or shipping right in this world: no place to land a file there.
    expect(answer.places).toEqual({ inspections: [], shipments: [] })
    expect(answer).toHaveProperty('floorSiteId')
    expect(answer.floorSiteId === null || typeof answer.floorSiteId === 'string').toBe(true)
  })

  it('WALL: another customer\'s role does not find the order\'s files (404); its earlier versions never leave', async () => {
    const theirs = await w.get('onlyP4', `/sales/orders/${w.ids.so1}/files`)
    expect(theirs.statusCode).toBe(404)
    expect(theirs.body).not.toContain('Made-up order sheet')
  })
})
