import { createHash } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { officeWorld, type Json, type OfficeWorld } from '../orders/testing/office-world'
import { FILE_NOT_OF_ORDER, FILE_NOT_SHARED } from './office'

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
 */

vi.setConfig({ testTimeout: 120_000 })

let w: OfficeWorld
const PERSON = newId()
const ASK = { open: newId(), other: newId(), withdrawn: newId(), onSo3: newId() }
const FILE = { shared: newId(), officeOnly: newId(), otherOrder: newId() }

beforeAll(async () => {
  w = await officeWorld('owr-s2-2-file-asks')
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
    expect(((await list('designer', w.ids.so1)).json().asks as Json[]).every((row) => row.may.answer === true)).toBe(true)
    expect(answer.body).not.toContain(ASK.withdrawn)
    const files = await w.get('sales', `/sales/orders/${w.ids.so1}/files`)
    expect(files.statusCode, files.body.slice(0, 300)).toBe(200)
    expect((files.json().fromCustomer as Json[]).map((row) => row.id).sort()).toEqual([ASK.open, ASK.other].sort())
  })
})

describe('ANSWER', () => {
  const answer = (who: Parameters<OfficeWorld['post']>[0], askId: string, fileId: string, version = 1) => w.post(who, `/sales/customer-file-asks/${askId}/answer`, { fileId, version })

  it('refuses another order\'s file, an office-only file and a stale version, in words', async () => {
    const other = await answer('designer', ASK.open, FILE.otherOrder)
    expect(other.statusCode).toBe(400)
    expect(other.json().error.message).toBe(FILE_NOT_OF_ORDER)
    const officeOnly = await answer('designer', ASK.open, FILE.officeOnly)
    expect(officeOnly.statusCode).toBe(400)
    expect(officeOnly.json().error.message).toBe(FILE_NOT_SHARED)
    expect((await answer('designer', ASK.open, FILE.shared, 7)).statusCode).toBe(409)
  })

  it('a file of THIS order shared with THIS customer answers it: ARRIVED, once; the log row on the order', async () => {
    const done = await answer('designer', ASK.open, FILE.shared)
    expect(done.statusCode, done.body.slice(0, 300)).toBe(200)
    expect(done.json().ask).toMatchObject({ id: ASK.open, version: 2, state: 'ARRIVED', answered: { by: { name: 'Made-up designer' }, file: { id: FILE.shared, name: 'Made-up finished suit.pdf' } }, may: { answer: false } })
    const row = (await w.admin<Json>(`SELECT "answeredFileId", "answeredById", version FROM "CustomerFileAsk" WHERE id = $1`, [ASK.open]))[0]!
    expect(row).toMatchObject({ answeredFileId: FILE.shared, answeredById: w.people.designer, version: 2 })
    const log = await w.admin<Json>(`SELECT action, after FROM "AuditLog" WHERE "tenantId" = $1 AND "recordType" = 'SalesOrder' AND "recordId" = $2 AND action = 'orders.customerFileAsk.answer'`, [w.tenant, w.ids.so1])
    expect(log).toHaveLength(1)
    expect(log[0]!.after).toMatchObject({ askId: ASK.open, what: 'Photos of the finished suit', fileId: FILE.shared, fileName: 'Made-up finished suit.pdf' })
    // Once: the answer never changes.
    expect((await answer('designer', ASK.open, FILE.shared, 2)).statusCode).toBe(409)
    // A withdrawn ask is not answered.
    expect((await answer('designer', ASK.withdrawn, FILE.shared, 2)).statusCode).toBe(409)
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

  it('the designer on the order reads its asks (orders.view.own while on it); neither right: 403', async () => {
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
