import { createHash } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { officeWorld, type Json, type OfficeWorld } from '../orders/testing/office-world'
import { FILE_NOT_OF_ORDER, FILE_OTHER_CUSTOMER, /* owr-s3-asks */ FILE_REMOVED } from './office' // owr-s2-9b: FILE_NOT_SHARED's pin moved (the answer shares the file)

/**
 * owr-s2-2 P10 (R5 P10) — the office's side of the customer's asks for a file, through the app's real routes on a throwaway PostgreSQL 17
 * database from the migrations (the runtime login: row-level security and BASE's guard are real), on the office orders world (seeds up to
 * the customer portal: SEED-SO-0001/-0002/-0003 are customer P1's). A customer person's asks, the files and the designer's follow are
 * planted with the database's rules off. Every name is made up. Tests WRITTEN, run at the end run (the Owner's rule):
 * `node scripts/factory/run-pg-tests.mjs modules/sales/customer-file-asks/office`.
 *
 *   LIST    GET /sales/customer-file-asks: an order's open and arrived asks (a withdrawn one left out), who asked by name, may.answer;
 *           the order's files read carries them as `fromCustomer`
 *   ANSWER  "Upload for this ask": a file of THIS order shared with THIS customer answers it (ARRIVED, by the office person) — once;
 *           another order's file, an office-only file, a stale version, a withdrawn ask: refused in words; its log row on the order
 *   WALLS   another customer's role and the designer not on the order: not found; neither right: 403; no file right (Sales here
 *           holds no files.upload): may.answer false and the answer 403. The designer ON the order (files.upload) answers.
 *   owr-s2-9b  an office-only file of THIS order answers the ask and is shared with THE ASK'S customer in the same command (files.upload,
 *           lead 14's narrow rule; audited as files.setVisibility); a file shared with ANOTHER customer is refused in words; an
 *           asked-again ask is refused ("answer its next round"); the list shows the next round with the customer's why (round 2).
 */

vi.setConfig({ testTimeout: 120_000 })

let w: OfficeWorld
const PERSON = newId()
const ASK = { open: newId(), other: newId(), withdrawn: newId(), onSo3: newId() }
const FILE = { shared: newId(), officeOnly: newId(), otherOrder: newId(), /* owr-s2-9b */ otherCustomer: newId() }
// owr-s2-9b: an asked-again round 1 (answered with FILE.shared) and its round 2, on SEED-SO-0003.
const ROUND = { first: newId(), second: newId() }

beforeAll(async () => {
  w = await officeWorld('s22fileasks') // owr-s2-fx8: the database label owb_of1_<name> holds at most 20 characters ('owr-s2-2-file-asks' made 26)
  const store = (await w.admin<{ id: string }>(`SELECT id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, [w.tenant]))[0]!.id
  const file = (id: string, orderId: string, visibility: string[], partyId: string | null, name: string) => ({
    sql: `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "partyId", "availableAt")
          VALUES ($1, $2, $3, 'SalesOrder', $4, 'DOCUMENT', $5, 'application/pdf', 100, $6, $7, $8, 'AVAILABLE', $9::"FileAudience"[], $10, now())`,
    values: [id, w.tenant, w.ids.company, orderId, name, createHash('sha256').update(id).digest('hex'), store, `t/${w.tenant}/orders/${id}`, visibility, partyId],
  })
  const ask = (id: string, orderId: string, what: string, withdrawn: boolean) => ({
    sql: `INSERT INTO "CustomerFileAsk" (id, "tenantId", "companyId", "partyId", "recordType", "recordId", what, "dueOn", "askedById", "withdrawnAt", version, "createdAt", "updatedAt")
          VALUES ($1, $2, $3, $4, 'SalesOrder', $5, $6, DATE '2026-12-01', $7, $8, $9, now() - interval '1 hour', now() - interval '1 hour')`,
    values: [id, w.tenant, w.ids.company, w.ids.p1, orderId, what, PERSON, withdrawn ? new Date().toISOString() : null, withdrawn ? 2 : 1],
  })
  await w.planted([
    { sql: `INSERT INTO "User" (id, "tenantId", email, "displayName", status, audience, "partyId", "partnerKind") VALUES ($1, $2, 'owr.ask.p1@example.com', 'Made-up Bea', 'ACTIVE', 'PARTNER', $3, 'CUSTOMER')`, values: [PERSON, w.tenant, w.ids.p1] },
    ask(ASK.open, w.ids.so1, 'Photos of the finished suit', false),
    ask(ASK.other, w.ids.so1, 'The size chart as a PDF', false),
    ask(ASK.withdrawn, w.ids.so1, 'A file no longer wanted', true),
    ask(ASK.onSo3, w.ids.so3, 'The care label', false),
    file(FILE.shared, w.ids.so1, ['OFFICE', 'PARTNER'], w.ids.p1, 'Made-up finished suit.pdf'),
    file(FILE.officeOnly, w.ids.so1, ['OFFICE'], null, 'Made-up office notes.pdf'),
    file(FILE.otherOrder, w.ids.so2, ['OFFICE', 'PARTNER'], w.ids.p1, 'Made-up other order.pdf'),
    // owr-s2-9b: a file of SEED-SO-0001 shared with another customer (P4): never an answer to P1's ask.
    file(FILE.otherCustomer, w.ids.so1, ['OFFICE', 'PARTNER'], w.ids.p4, 'Made-up other customer.pdf'),
    {
      sql: `INSERT INTO "CustomerFileAsk" (id, "tenantId", "companyId", "partyId", "recordType", "recordId", what, "askedById", "answeredFileId", "answeredAt", "answeredById", "askedAgainAt", "askedAgainWhy", rounds, version, "createdAt", "updatedAt")
            VALUES ($1, $2, $3, $4, 'SalesOrder', $5, 'The mockup with the logo', $6, $7, now() - interval '50 minutes', $8, now() - interval '40 minutes', 'The logo is cut off on the left', 1, 3, now() - interval '1 hour', now() - interval '40 minutes')`,
      values: [ROUND.first, w.tenant, w.ids.company, w.ids.p1, w.ids.so3, PERSON, FILE.shared, w.people.designer],
    },
    {
      sql: `INSERT INTO "CustomerFileAsk" (id, "tenantId", "companyId", "partyId", "recordType", "recordId", what, "askedById", rounds, version, "createdAt", "updatedAt")
            VALUES ($1, $2, $3, $4, 'SalesOrder', $5, 'The mockup with the logo', $6, 2, 1, now() - interval '40 minutes', now() - interval '40 minutes')`,
      values: [ROUND.second, w.tenant, w.ids.company, w.ids.p1, w.ids.so3, PERSON],
    },
    // The designer is on SEED-SO-0001 only.
    { sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason) VALUES ($1, $2, 'SalesOrder', $3, $4, 'ADDED')`, values: [newId(), w.tenant, w.ids.so1, w.people.designer] },
  ])
}, 900_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

const list = (who: Parameters<OfficeWorld['get']>[0], orderId: string) => w.get(who, `/sales/customer-file-asks?recordType=SalesOrder&recordId=${orderId}`)

describe('LIST', () => {
  it('the order\'s open and arrived asks, oldest first, who asked by name; a withdrawn ask left out; the files read carries them', async () => {
    const answer = await list('sales', w.ids.so1)
    expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200)
    const asks = answer.json().asks as Json[]
    expect(asks.map((row) => row.id).sort()).toEqual([ASK.open, ASK.other].sort())
    // Sales here holds no files.upload: it reads the asks, it does not answer them.
    expect(asks[0]).toMatchObject({ recordType: 'SalesOrder', recordId: w.ids.so1, state: 'OPEN', dueOn: '2026-12-01', askedBy: { name: 'Made-up Bea' }, answered: null, may: { answer: false } })
    expect(((await list('answerer', w.ids.so1)).json().asks as Json[]).every((row) => row.may.answer === true)).toBe(true)
    // The designer's wall: what the customer asks is its words to the office, and the answer goes to it at once: a designer reads none of it.
    const mine = await list('designer', w.ids.so1)
    expect(mine.json().asks).toEqual([])
    expect(mine.body).not.toContain('Photos of the finished suit')
    expect((await w.get('designer', `/sales/orders/${w.ids.so1}/files`)).body).not.toContain('Photos of the finished suit')
    expect(answer.body).not.toContain(ASK.withdrawn)
    const files = await w.get('sales', `/sales/orders/${w.ids.so1}/files`)
    expect(files.statusCode, files.body.slice(0, 300)).toBe(200)
    expect((files.json().fromCustomer as Json[]).map((row) => row.id).sort()).toEqual([ASK.open, ASK.other].sort())
  })
})

describe('ANSWER', () => {
  const answer = (who: Parameters<OfficeWorld['post']>[0], askId: string, fileId: string, version = 1) => w.post(who, `/sales/customer-file-asks/${askId}/answer`, { fileId, version })

  it('THE DESIGNER\'S WALL: a designer on the order answers no ask — nothing is shared, nothing is written; the office does', async () => {
    const refused = await w.post('designer', `/sales/customer-file-asks/${ASK.open}/answer`, { fileId: FILE.officeOnly, version: 1 })
    expect(refused.statusCode, refused.body).toBe(403)
    expect(refused.json().error.issues).toEqual([expect.objectContaining({ path: 'refusal/DESIGNER_ONLY_OFFICE_SHARES' })])
    expect((await w.admin<Json>(`SELECT visibility::text[] AS visibility FROM "StoredFile" WHERE id = $1`, [FILE.officeOnly]))[0]).toEqual({ visibility: ['OFFICE'] })
    expect((await w.admin<Json>(`SELECT "answeredFileId", version FROM "CustomerFileAsk" WHERE id = $1`, [ASK.open]))[0]).toEqual({ answeredFileId: null, version: 1 })
  })

  it('refuses another order\'s file, a file shared with another customer and a stale version, in words', async () => {
    const other = await answer('answerer', ASK.open, FILE.otherOrder)
    expect(other.statusCode).toBe(400)
    expect(other.json().error.message).toBe(FILE_NOT_OF_ORDER)
    // owr-s2-9b (moved pin: an office-only file is no longer refused — the answer shares it, below): another customer's file is.
    const otherCustomer = await answer('answerer', ASK.open, FILE.otherCustomer)
    expect(otherCustomer.statusCode).toBe(400)
    expect(otherCustomer.json().error.message).toBe(FILE_OTHER_CUSTOMER)
    expect((await answer('answerer', ASK.open, FILE.shared, 7)).statusCode).toBe(409)
  })

  it('owr-s3-asks: a file removed from the order answers no ask, in words; put back, it may again', async () => {
    const move = (status: 'REMOVED' | 'AVAILABLE') => w.admin(`UPDATE "StoredFile" SET status = $2::"FileStatus", version = version + 1, "updatedAt" = now() WHERE id = $1`, [FILE.shared, status])
    await move('REMOVED')
    const gone = await answer('answerer', ASK.open, FILE.shared)
    expect(gone.statusCode).toBe(409)
    expect(gone.json().error.message).toBe(FILE_REMOVED)
    const [ask] = await w.admin<{ answeredFileId: string | null }>(`SELECT "answeredFileId" FROM "CustomerFileAsk" WHERE id = $1`, [ASK.open])
    expect(ask!.answeredFileId).toBeNull()
    await move('AVAILABLE')
  })

  it('another customer\'s content never goes with an answer: refused in words, nothing is shared or answered; never whose it is', async () => {
    const [order, twin] = [newId(), newId()]
    const planted = (sql: string) => w.admin(`BEGIN; SET LOCAL session_replication_role = replica; ${sql}; COMMIT`)
    // The same picture uploaded on another customer's order: no copy, so no source names it.
    await planted(`INSERT INTO "SalesOrder" SELECT * FROM jsonb_populate_record(NULL::"SalesOrder", (SELECT to_jsonb(o) || jsonb_build_object('id', '${order}', 'number', 'SEED-SO-9098', 'customerSeq', 9098, 'partyId', '${w.ids.p4}') FROM "SalesOrder" o WHERE o.id = '${w.ids.so1}'));
      INSERT INTO "StoredFile" SELECT * FROM jsonb_populate_record(NULL::"StoredFile", (SELECT to_jsonb(f) || jsonb_build_object('id', '${twin}', 'recordId', '${order}', 'storageKey', 'made-up/${twin}') FROM "StoredFile" f WHERE f.id = '${FILE.officeOnly}'))`)
    const refused = await answer('answerer', ASK.other, FILE.officeOnly)
    expect(refused.statusCode, refused.body).toBe(409)
    expect(refused.json().error.issues).toEqual([expect.objectContaining({ path: 'refusal/SAME_FILE_HERE', words: { en: expect.stringContaining('already'), it: expect.stringContaining('già') } })])
    expect(refused.body).not.toContain(order)
    expect((await w.admin<Json>(`SELECT visibility::text[] AS visibility FROM "StoredFile" WHERE id = $1`, [FILE.officeOnly]))[0]).toEqual({ visibility: ['OFFICE'] })
    expect((await w.admin<Json>(`SELECT "answeredFileId" FROM "CustomerFileAsk" WHERE id = $1`, [ASK.other]))[0]).toEqual({ answeredFileId: null })
    await planted(`DELETE FROM "StoredFile" WHERE id = '${twin}'; DELETE FROM "SalesOrder" WHERE id = '${order}'`)
  })

  it('owr-s2-9b: an office-only file of THIS order answers the ask and is shared with THE ASK\'S customer in the same command (files.upload)', async () => {
    const done = await answer('answerer', ASK.other, FILE.officeOnly)
    expect(done.statusCode, done.body.slice(0, 300)).toBe(200)
    expect(done.json().ask).toMatchObject({ id: ASK.other, state: 'ARRIVED', round: 1, again: null, accepted: null, answered: { file: { id: FILE.officeOnly } } })
    const file = (await w.admin<Json>(`SELECT visibility::text[] AS visibility, "partyId" FROM "StoredFile" WHERE id = $1`, [FILE.officeOnly]))[0]!
    expect(file).toEqual({ visibility: ['OFFICE', 'PARTNER'], partyId: w.ids.p1 })
    const share = await w.admin<Json>(`SELECT after FROM "AuditLog" WHERE "tenantId" = $1 AND "recordType" = 'StoredFile' AND "recordId" = $2 AND action = 'files.setVisibility'`, [w.tenant, FILE.officeOnly])
    expect(share).toHaveLength(1)
    expect(share[0]!.after).toMatchObject({ partyId: w.ids.p1, forAskId: ASK.other })
  })


  it('a file of THIS order shared with THIS customer answers it: ARRIVED, once; the log row on the order', async () => {
    const done = await answer('answerer', ASK.open, FILE.shared)
    expect(done.statusCode, done.body.slice(0, 300)).toBe(200)
    expect(done.json().ask).toMatchObject({ id: ASK.open, version: 2, state: 'ARRIVED', answered: { by: { name: 'Made-up answerer' }, file: { id: FILE.shared, name: 'Made-up finished suit.pdf' } }, may: { answer: false } })
    const row = (await w.admin<Json>(`SELECT "answeredFileId", "answeredById", version FROM "CustomerFileAsk" WHERE id = $1`, [ASK.open]))[0]!
    expect(row).toMatchObject({ answeredFileId: FILE.shared, answeredById: w.people.answerer, version: 2 })
    // owr-s2-fx8: this ask's row — the owr-s2-9b case above answered ASK.other on the same order (its own row).
    const log = await w.admin<Json>(`SELECT action, after FROM "AuditLog" WHERE "tenantId" = $1 AND "recordType" = 'SalesOrder' AND "recordId" = $2 AND action = 'orders.customerFileAsk.answer' AND after->>'askId' = $3`, [w.tenant, w.ids.so1, ASK.open])
    expect(log).toHaveLength(1)
    expect(log[0]!.after).toMatchObject({ askId: ASK.open, what: 'Photos of the finished suit', fileId: FILE.shared, fileName: 'Made-up finished suit.pdf' })
    // Once: the answer never changes.
    expect((await answer('answerer', ASK.open, FILE.shared, 2)).statusCode).toBe(409)
    // A withdrawn ask is not answered.
    expect((await answer('answerer', ASK.withdrawn, FILE.shared, 2)).statusCode).toBe(409)
  })
})

describe('WALLS', () => {
  it('another customer\'s role and the designer not on the order: not found; an unknown ask: not found; no file right: 403', async () => {
    for (const who of ['onlyP4', 'designer'] as const) expect((await list(who, w.ids.so3)).statusCode, who).toBe(404)
    const refused = await w.post('designer', `/sales/customer-file-asks/${ASK.onSo3}/answer`, { fileId: FILE.shared, version: 1 })
    expect(refused.statusCode).toBe(404)
    expect(refused.body).not.toContain('The care label')
    expect((await w.post('designer', `/sales/customer-file-asks/${newId()}/answer`, { fileId: FILE.shared, version: 1 })).statusCode).toBe(404)
    // Sales here holds no files.upload (the manifest's right): refused before anything is read.
    expect((await w.post('sales', `/sales/customer-file-asks/${ASK.other}/answer`, { fileId: FILE.shared, version: 1 })).statusCode).toBe(403)
  })

  it('the designer on the order may ask for the list (it is empty for them: the designer\'s wall); neither right: 403', async () => {
    expect((await list('designer', w.ids.so1)).statusCode).toBe(200)
    expect((await list('nobody', w.ids.so1)).statusCode).toBe(403)
    expect((await w.post('nobody', `/sales/customer-file-asks/${ASK.other}/answer`, { fileId: FILE.shared, version: 1 })).statusCode).toBe(403)
  })

  it('no office series and no price in the answers', async () => {
    const answer = await list('sales', w.ids.so1)
    expect(answer.body).not.toMatch(/SEED-SO-\d|SH-\d{4}|"(?:amount|unitPrice|price|cost)"/)
  })
})

describe('owr-s2-2 web B\'s ask: the office order read gives each line its material', () => {
  it('every line says its material (its MATERIAL option: id and name) or null — a name, never a price', async () => {
    const order = await w.get('sales', `/sales/orders/${w.ids.so1}`)
    expect(order.statusCode, order.body.slice(0, 300)).toBe(200)
    const lines = order.json().order.lines as Json[]
    expect(lines.length).toBeGreaterThan(0)
    for (const line of lines) {
      expect('material' in line, line.id).toBe(true)
      if (line.material !== null) expect(Object.keys(line.material).sort()).toEqual(['name', 'valueId'])
    }
  })
})

// After WALLS (which pins the designer OFF SEED-SO-0003): the designer is put on it here.
describe('owr-s2-9b: the customer asked again', () => {
  it('an asked-again ask is refused ("answer its next round"); the list shows round 2 with the customer\'s why, round 1 left out', async () => {
    await w.planted([{ sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason) VALUES ($1, $2, 'SalesOrder', $3, $4, 'ADDED')`, values: [newId(), w.tenant, w.ids.so3, w.people.designer] }])
    const refused = await w.post('answerer', `/sales/customer-file-asks/${ROUND.first}/answer`, { fileId: FILE.shared, version: 3 })
    expect(refused.statusCode).toBe(409)
    expect(refused.json().error.message).toBe('The customer asked again: answer its next round.')
    const asks = (await list('answerer', w.ids.so3)).json().asks as Json[]
    expect(asks.map((row) => row.id)).not.toContain(ROUND.first)
    expect(asks.find((row) => row.id === ROUND.second)).toMatchObject({ state: 'OPEN', round: 2, again: { times: 1, why: 'The logo is cut off on the left' }, answered: null, accepted: null, may: { answer: true } })
  })
})
