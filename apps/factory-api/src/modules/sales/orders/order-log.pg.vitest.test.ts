import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedPortalSales } from '../../../../../../packages/factory-db/seed/portal-sales'
import { seed as seedProduct } from '../../../../../../packages/factory-db/seed/product'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor, command } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { carryPicture } from '../portal-ordering/office'
import { readableText } from '../../../testing/readable'

/**
 * owb- (order workflow, b3.4): the office's walls of the ONE order log, the order's picture and the departments read — through the
 * app's real routes on a throwaway PostgreSQL 17 database from the migrations (the runtime login: row-level security is real), on the
 * factory-db seeds up to the customer portal (SEED-SO-0001 and SEED-RQ-0001 are customer SEED-C1's, P1) and the product seed (the nine
 * departments). Audit rows and files the reads read are planted with the database's rules off (the reads are what is tested). Every
 * name and number is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/sales/orders/order-log`.
 *
 *   WS-OWB-1  brand B never reads brand A's order log (order or request): a person limited to another customer gets 404
 *   WS-OWB-3  a role without the price grain gets no price in a log value (nor does one with it: values are typed, never a raw row)
 *   WS-OWB-5  the picture of another party's order is refused (404); a file that is not the order's is refused in words (400)
 *   WS-OWB-6  the Confirm carry copies the request's picture (its three columns) onto the order made from it
 *   WS-OWB-7  the departments read gives the nine seeded in order (office with workorders.view or product.styles.view, the floor)
 *   ?lineId=  (session 2 PR 4) the history of one line of a Draft or Sent order: every row that names it, one that names several lines too
 * (WS-OWB-2 and WS-OWB-4, the customer's and the floor's faces: ../portal-orders/order-log.pg.vitest.test.ts and the domain's
 * sales/order-log build + faces unit tests.)
 */

vi.setConfig({ testTimeout: 120_000 })

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const NS = 'owb-order-log'
const id = (key: string): string => seedUuid(NS, key)
const tenant = id('tenant')
const R1 = id('party:P4')

const grant = (permissions: readonly Permission[], parties: Grant['parties'] = 'all'): Grant => ({ permissions, companies: 'all', sites: 'all', parties })
const office = (permissions: readonly Permission[], parties: Grant['parties'] = 'all') => (): SessionContext => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant(permissions, parties)] })
const READ: Permission[] = ['orders.view', 'files.read']
const MANAGE: Permission[] = ['orders.view', 'orders.manage', 'files.read']
let floorSite = ''
const SESSIONS: Record<string, () => SessionContext> = {
  reader: office(READ),
  priced: office([...READ, 'money.price' as Permission]),
  manager: office(MANAGE),
  // Reads the words of what we ask outside; one of them reads prices too.
  approvals: office([...READ, 'partners.approvals.view' as Permission]),
  approvalsPriced: office([...READ, 'partners.approvals.view' as Permission, 'money.price' as Permission]),
  margins: office([...READ, 'money.margin' as Permission]),
  // Hears that an order waits for money (it may have to wait with its work), and reads no price.
  starter: office([...READ, 'production.print.start' as Permission]),
  onlyR1: office(MANAGE, [R1]),
  works: office(['workorders.view']),
  products: office(['product.styles.view']),
  none: office(['home.view' as Permission]),
  floor: () => ({ audience: 'floor', tenantId: tenant, actorId: newId(), siteId: floorSite, deviceId: newId(), grants: [{ permissions: ['floor.work' as Permission], companies: 'all', sites: [floorSite], parties: 'all' }] }),
}

type Json = Record<string, any>
const run = randomBytes(4).toString('hex')
let serial = 0
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const one = async <T = Json>(sql: string, values: unknown[] = []): Promise<T> => (await admin<T>(sql, values))[0]!
const get = (session: string, url: string) => app.inject({ method: 'GET', url, headers: { 'x-test-session': session } })
const post = (session: string, url: string, payload: unknown) => app.inject({ method: 'POST', url, payload: payload as object, headers: { 'x-test-session': session, 'idempotency-key': `owb-log-${run}-${++serial}` } })

/** Rows written with the database's rules off (replica): what the reads read. */
async function planted(rows: readonly { readonly sql: string; readonly values: unknown[] }[]): Promise<void> {
  await db.admin.query('BEGIN')
  try {
    await db.admin.query("SET LOCAL session_replication_role = 'replica'")
    for (const row of rows) await db.admin.query(row.sql, row.values)
    await db.admin.query('COMMIT')
  } catch (error) {
    await db.admin.query('ROLLBACK')
    throw error
  }
}
const audit = (row: { recordType: string; recordId: string; action: string; audience?: string; actorId?: string; before?: Json | null; after?: Json | null; reason?: string | null; at?: string }) => ({
  sql: `INSERT INTO "AuditLog" (id, "tenantId", "companyId", at, audience, "actorId", action, "recordType", "recordId", before, after, reason, "requestId") VALUES ($1, $2, $3, $4::timestamptz, $5::"AuditAudience", $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12, 'owb-test')`,
  values: [newId(), tenant, seeded.company, row.at ?? new Date().toISOString(), row.audience ?? 'OFFICE', row.actorId ?? seeded.officeUser, row.action, row.recordType, row.recordId, row.before ? JSON.stringify(row.before) : null, row.after ? JSON.stringify(row.after) : null, row.reason ?? null],
})
/** A picture file of a record (an image, AVAILABLE, office only unless shared). */
async function pictureFile(recordType: string, recordId: string, name: string, over: { contentType?: string; priced?: boolean } = {}): Promise<string> {
  const fileId = newId()
  await planted([
    {
      sql: `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, priced) VALUES ($1, $2, $3, $4, $5, 'PHOTO', $6, $7, 2400, repeat('0', 64), $8, $9, 'AVAILABLE', '{OFFICE}', $10)`,
      values: [fileId, tenant, seeded.company, recordType, recordId, name, over.contentType ?? 'image/jpeg', seeded.store, `test/${fileId}`, over.priced ?? false],
    },
  ])
  return fileId
}

const seeded = { order: '', request: '', company: '', store: '', officeUser: '', orderVersion: 0 }

beforeAll(async () => {
  db = await migratedDatabase('owb_order_log')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 6 } })
  await seedCore({ db: database, namespace: NS })
  await seedProduct({ db: database, namespace: NS })
  await seedPortalSales({ db: database, namespace: NS })
  const order = await one<{ id: string; companyId: string; version: number }>(`SELECT id, "companyId", version FROM "SalesOrder" WHERE "tenantId" = $1 AND number = 'SEED-SO-0001'`, [tenant])
  seeded.order = order.id
  seeded.company = order.companyId
  seeded.orderVersion = order.version
  seeded.request = (await one<{ id: string }>(`SELECT id FROM "PortalOrderRequest" WHERE "tenantId" = $1 AND number = 'SEED-RQ-0001'`, [tenant])).id
  seeded.store = (await one<{ id: string }>(`SELECT id::text AS id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' LIMIT 1`, [tenant])).id
  seeded.officeUser = (await one<{ id: string }>(`SELECT id FROM "User" WHERE "tenantId" = $1 AND audience = 'OFFICE' ORDER BY "createdAt" LIMIT 1`, [tenant])).id
  floorSite = (await one<{ id: string }>(`SELECT id FROM "Site" WHERE "tenantId" = $1 ORDER BY code LIMIT 1`, [tenant])).id
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null) },
  )
}, 900_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('WS-OWB-1: the order log behind the brand wall (office)', () => {
  it('a person of the order\'s customer reads it in the ONE shape; a person limited to another customer gets 404 on the order and the request', async () => {
    await planted([audit({ recordType: 'SalesOrder', recordId: seeded.order, action: 'orders.changePromise', after: { previous: '2026-12-01', promiseDate: '2026-12-08' }, reason: 'Made-up office note' })])
    const read = await get('reader', `/sales/orders/${seeded.order}/log`)
    expect(read.statusCode, read.body).toBe(200)
    const answer = read.json()
    expect(Object.keys(answer).sort()).toEqual(['nextCursor', 'rows'])
    const moved = (answer.rows as Json[]).find((row) => row.action === 'PROMISE_MOVED')!
    expect(Object.keys(moved).sort()).toEqual(['action', 'at', 'from', 'icon', 'id', 'reason', 'subject', 'to', 'who'])
    expect(moved).toMatchObject({ who: { face: 'PERSON' }, from: { kind: 'DATE', date: '2026-12-01' }, to: { kind: 'DATE', date: '2026-12-08' }, reason: 'Made-up office note', subject: { kind: 'ORDER', label: 'SEED-SO-0001' } })
    expect((await get('reader', `/sales/order-requests/${seeded.request}/log`)).statusCode).toBe(200)
    for (const url of [`/sales/orders/${seeded.order}/log`, `/sales/order-requests/${seeded.request}/log`]) {
      const refused = await get('onlyR1', url)
      expect(refused.statusCode, url).toBe(404)
      expect(refused.body, url).not.toContain('SEED-SO-0001')
    }
    // An unknown order is the same 404 (nothing says it exists).
    expect((await get('reader', `/sales/orders/${newId()}/log`)).statusCode).toBe(404)
  })

  it('pages newest first with the cursor; a cursor that is not ours is refused in words', async () => {
    await planted([1, 2, 3].map((n) => audit({ recordType: 'SalesOrder', recordId: seeded.order, action: 'orders.priority', after: { priorityLevel: 'NORMAL' }, at: `2026-11-0${n}T10:00:00.000Z` })))
    const first = (await get('reader', `/sales/orders/${seeded.order}/log?limit=2`)).json()
    expect(first.rows).toHaveLength(2)
    expect(first.nextCursor).toEqual(expect.any(String))
    const second = (await get('reader', `/sales/orders/${seeded.order}/log?limit=2&cursor=${encodeURIComponent(first.nextCursor)}`)).json()
    expect(second.rows.map((row: Json) => row.id)).not.toContain(first.rows[0].id)
    expect(Date.parse(second.rows[0].at)).toBeLessThanOrEqual(Date.parse(first.rows[1].at))
    expect((await get('reader', `/sales/orders/${seeded.order}/log?cursor=not-ours`)).statusCode).toBe(400)
  })
})

describe('session 2 PR 4: the history of one line of a Draft or Sent order (office, ?lineId=)', () => {
  it('every row that names the line, one that names several too; no row of another line or of the order; another customer\'s person 404', async () => {
    const lines = await admin<{ id: string }>(`SELECT id FROM "PortalOrderRequestLine" WHERE "requestId" = $1 ORDER BY seq LIMIT 1`, [seeded.request])
    const line = lines[0]!.id
    const other = newId()
    const at = (minute: number) => `2026-12-10T10:${String(minute).padStart(2, '0')}:00.000Z`
    const asked: readonly (readonly [string, Json | null, Json])[] = [
      ['portalOrdering.addLines', null, { added: [other, line], lines: [{}, {}] }],
      ['portalOrdering.addCustomLine', null, { added: line, seq: 1 }],
      ['portalOrdering.changeLine', { lineId: line }, { lineId: line }],
      ['portalOrdering.removePerson', { lineId: line, personId: other }, { personId: null }],
      ['portalOrdering.upload', null, { added: [other], merged: [{ lineId: line, size: '50' }], kept: [], lines: [{}] }],
      ['portalOrdering.takePrices', null, { prices: { $money: 'price', value: [{ lineId: other, before: '1', after: '2' }, { lineId: line, before: '1', after: '2' }] } }],
      ['portalOrdering.dropEmptyRows', null, { takenOut: [{ lineId: line, seq: 1 }] }],
      // not this line's: another line's, one left as it was, one only copied from, the order's own
      ['portalOrdering.addLines', null, { added: [other], lines: [{}] }],
      ['portalOrdering.changeLine', { lineId: other }, { lineId: other }],
      ['portalOrdering.reorder', null, { added: [], merged: [], kept: [{ lineId: line, size: '50' }], lines: [{}] }],
      ['portalOrdering.copyLine', null, { added: other, copyOf: line }],
      ['portalOrdering.send', { status: 'DRAFT' }, { status: 'SENT', lines: 1 }],
    ]
    const rows = asked.map(([action, before, after], minute) => audit({ recordType: 'PortalOrderRequest', recordId: seeded.request, action, before, after, at: at(minute) }))
    const file = await pictureFile('PortalOrderRequestLine', line, 'made-up-line-logo.jpg')
    const elsewhere = await pictureFile('PortalOrderRequest', seeded.request, 'made-up-order-logo.jpg')
    const files = [file, elsewhere].map((id, index) => audit({ recordType: 'StoredFile', recordId: id, action: 'storedFiles.request', after: {}, at: at(30 + index) }))
    await planted([...rows, ...files])
    const idOf = (row: { values: unknown[] }) => row.values[0] as string
    const url = `/sales/order-requests/${seeded.request}/log`
    const read = await get('reader', `${url}?limit=100&lineId=${line}`)
    expect(read.statusCode, read.body).toBe(200)
    const mine = new Set([...rows, ...files].map(idOf))
    expect((read.json().rows as Json[]).map((row) => row.id).filter((id) => mine.has(id))).toEqual([idOf(files[0]!), ...rows.slice(0, 7).map(idOf).reverse()])
    // it pages as the whole log does; a line of no such request, and a person limited to another customer, are not found
    const first = (await get('reader', `${url}?limit=3&lineId=${line}`)).json()
    const next = (await get('reader', `${url}?limit=3&lineId=${line}&cursor=${encodeURIComponent(first.nextCursor)}`)).json()
    expect([...first.rows, ...next.rows].map((row: Json) => row.id)).toEqual((read.json().rows as Json[]).slice(0, 6).map((row) => row.id))
    expect((await get('reader', `${url}?lineId=${other}`)).statusCode).toBe(404)
    expect((await get('onlyR1', `${url}?lineId=${line}`)).statusCode).toBe(404)
  })
})

describe('WS-OWB-3: no price in a log value', () => {
  it('rows that carry prices give no amount to a reader without the price grain — nor to one with it (typed values only)', async () => {
    await planted([
      audit({ recordType: 'SalesOrder', recordId: seeded.order, action: 'orders.amend', after: { lines: [{ unitPrice: '481.250000', netAmount: { minor: 4812500, currency: 'EUR' } }] } }),
      audit({ recordType: 'PortalOrderRequest', recordId: seeded.request, action: 'portalOrdering.takePrices', audience: 'PARTNER', after: { prices: [{ unitPrice: { minor: 48125, currency: 'EUR' } }] } }),
    ])
    for (const session of ['reader', 'priced']) {
      const body = (await get(session, `/sales/orders/${seeded.order}/log?limit=100`)).body
      for (const amount of ['481.25', '4812500', '48125']) expect(readableText(body), `${session} ${amount}`).not.toContain(amount)
    }
  })
})

describe('session 2 PR 4: the history follows the price right (office)', () => {
  it('without it no row of a priced file, on the order, the request and one line, and no short page; with it every row', async () => {
    const line = (await one<{ id: string }>(`SELECT id FROM "PortalOrderRequestLine" WHERE "requestId" = $1 ORDER BY seq LIMIT 1`, [seeded.request])).id
    for (const [url, recordType, recordId, parent] of [
      [`/sales/orders/${seeded.order}/log?`, 'SalesOrder', seeded.order, seeded.order],
      [`/sales/order-requests/${seeded.request}/log?`, 'PortalOrderRequest', seeded.request, seeded.request],
      [`/sales/order-requests/${seeded.request}/log?lineId=${line}&`, 'PortalOrderRequestLine', line, seeded.request],
    ] as const) {
      const priced = await pictureFile(recordType, recordId, 'made-up price paper.jpg', { priced: true })
      const plain = await pictureFile(recordType, recordId, 'made-up plain paper.jpg')
      const owner = recordType === 'SalesOrder' ? 'SalesOrder' : 'PortalOrderRequest'
      const rows = [
        audit({ recordType: 'StoredFile', recordId: plain, action: 'files.rename', after: {}, at: '2026-12-11T10:00:00.000Z' }),
        audit({ recordType: owner, recordId: parent, action: 'orders.customerFileAsk.answer', after: { lineId: line, what: 'Made-up ask one', fileId: plain, fileName: 'made-up plain paper.jpg' }, at: '2026-12-11T10:01:00.000Z' }),
        audit({ recordType: 'StoredFile', recordId: priced, action: 'files.rename', after: {}, at: '2026-12-11T10:02:00.000Z' }),
        audit({ recordType: owner, recordId: parent, action: 'orders.customerFileAsk.answer', after: { lineId: line, what: 'Made-up ask two', fileId: priced, fileName: 'made-up price paper.jpg' }, at: '2026-12-11T10:03:00.000Z' }),
      ]
      await planted(rows)
      const ids = rows.map((row) => row.values[0] as string)
      const seen = async (session: string) => {
        const answer = await get(session, `${url}limit=100`)
        expect(answer.statusCode, answer.body).toBe(200)
        return { said: answer.body, ids: (answer.json().rows as Json[]).map((row) => row.id as string).filter((row) => ids.includes(row)) }
      }
      const without = await seen('reader')
      expect(without.ids, url).toEqual([ids[1], ids[0]])
      for (const secret of ['made-up price paper', 'Made-up ask two', priced]) expect(without.said, `${url} ${secret}`).not.toContain(secret)
      expect((await seen('priced')).ids, url).toEqual([...ids].reverse())
      const page = (await get('reader', `${url}limit=2`)).json()
      expect(page.rows, url).toHaveLength(2)
    }
  })
})

describe('the history follows who hears that an order waits for money (office)', () => {
  it('to who does not, no row that tells of a payment and nothing typed in it, and no short page; to who has the order in hand every row', async () => {
    const row = (action: string, minute: number, reason: string | null = null) => audit({ recordType: 'SalesOrder', recordId: seeded.order, action, after: {}, reason, at: `2026-12-12T10:0${minute}:00.000Z` })
    const rows = [row('orders.promise', 0), row('orders.waiveStep', 1, 'Made-up reason: 1234 euro came in cash'), row('orders.paymentNotice.answer', 2), row('orders.planByHand', 3), row('payments.depositRestKept', 4), row('orders.priority', 5)]
    await planted(rows)
    const ids = rows.map((entry) => entry.values[0] as string)
    const seen = async (session: string) => {
      const answer = await get(session, `/sales/orders/${seeded.order}/log?limit=100`)
      expect(answer.statusCode, answer.body).toBe(200)
      return { said: answer.body, ids: (answer.json().rows as Json[]).map((entry) => entry.id as string).filter((entry) => ids.includes(entry)) }
    }
    const without = await seen('reader')
    expect(without.ids).toEqual([ids[5], ids[0]])
    expect(without.said).not.toContain('1234 euro')
    expect((await get('reader', `/sales/orders/${seeded.order}/log?limit=2`)).json().rows).toHaveLength(2)
    expect((await seen('manager')).ids).toEqual([...ids].reverse())
    // Who starts the work hears of it by its rows, without what was typed: a sum may stand in it.
    const starter = await seen('starter')
    expect(starter.ids).toEqual([...ids].reverse())
    expect(starter.said).not.toContain('1234 euro')
    expect((await seen('manager')).said).toContain('1234 euro')
  })

  it('what was typed about a price or a credit that was passed: the row for everybody, its words only for who reads prices or has the order in hand', async () => {
    const no = audit({ recordType: 'SalesOrder', recordId: seeded.order, action: 'orders.priceApprovalNo', after: {}, reason: 'Made-up words: far below our price', at: '2026-12-13T10:00:00.000Z' })
    const passed = audit({ recordType: 'SalesOrder', recordId: seeded.order, action: 'production.printAndStart', after: { overridden: { codes: ['CREDIT_HOLD'], reason: 'Made-up words: they pay on Friday' } }, reason: 'Made-up words: they pay on Friday', at: '2026-12-13T10:01:00.000Z' })
    const other = audit({ recordType: 'SalesOrder', recordId: seeded.order, action: 'production.printAndStart', after: { overridden: { codes: ['MATERIAL'], reason: 'Made-up words: the thread comes today' } }, reason: 'Made-up words: the thread comes today', at: '2026-12-13T10:02:00.000Z' })
    await planted([no, passed, other])
    const ids = [no, passed, other].map((entry) => entry.values[0] as string)
    const words = async (session: string) => {
      const rows = (await get(session, `/sales/orders/${seeded.order}/log?limit=100`)).json().rows as Json[]
      return ids.map((id) => rows.find((row) => row.id === id)!.reason)
    }
    expect(await words('reader')).toEqual([null, null, 'Made-up words: the thread comes today'])
    for (const session of ['priced', 'manager']) expect(await words(session), session).toEqual(['Made-up words: far below our price', 'Made-up words: they pay on Friday', 'Made-up words: the thread comes today'])
  })
})

describe('what we asked the customer about the order (office)', () => {
  it('who asked, their yes, who took it back and why, once each and newest first; what holds an amount only for who reads prices; another customer\'s question never', async () => {
    const { partyId } = await one<{ partyId: string }>('SELECT "partyId" FROM "SalesOrder" WHERE id = $1', [seeded.order])
    const line = await one<{ id: string; seq: number }>('SELECT id, seq FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1', [seeded.order])
    const question = (kind: string, recordType: string, recordId: string, words: string, status: string, answer: string | null = null, party = partyId) => {
      const questionId = newId()
      const values = { id: questionId, tenantId: tenant, companyId: seeded.company, partyId: party, recordType, recordId, kind, question: words, status, answer, dueAt: '2026-12-30T10:00:00Z', createdAt: '2026-12-15T09:00:00Z', updatedAt: '2026-12-15T09:00:00Z', version: 1 }
      const columns = Object.keys(values)
      return { id: questionId, insert: { sql: `INSERT INTO "ApprovalRequest" (${columns.map((column) => `"${column}"`).join(', ')}) SELECT ${columns.map((column) => `r."${column}"`).join(', ')} FROM jsonb_populate_record(NULL::"ApprovalRequest", $1::jsonb) r`, values: [JSON.stringify(values)] } }
    }
    const design = question('PROOF', 'SalesOrderLine', line.id, 'Made-up: is this drawing right?', 'APPROVED')
    const price = question('ORDER_PRICE', 'SalesOrder', seeded.order, 'Made-up: our price is 4321 euro', 'REFUSED', 'Made-up: 4000 euro, please')
    const ended = question('ARTWORK', 'PortalOrderRequest', seeded.request, 'Made-up: asked before the order', 'WITHDRAWN')
    const theirs = question('ARTWORK', 'SalesOrder', seeded.order, 'Made-up: of another customer', 'OPEN', null, R1)
    const act = (at: string, questionId: string, action: string, after: Json, more: { reason?: string; audience?: string; actorId?: string } = {}) => audit({ recordType: 'ApprovalRequest', recordId: questionId, action, before: { status: 'OPEN' }, after, at: `2026-12-15T10:${at}:00.000Z`, ...more })
    const linkId = newId()
    const rows = [
      act('00', design.id, 'partners.approvals.ask', { kind: 'PROOF' }),
      act('01', design.id, 'approvalsOut.hold', { files: 1 }),
      act('02', design.id, 'approvalsOut.answer', { status: 'APPROVED', via: 'LINK', typedName: 'Bianca Made-Up' }, { audience: 'LINK', actorId: linkId }),
      act('03', design.id, 'approvalsOut.settle', { status: 'APPROVED' }),
      act('04', design.id, 'approvalsOut.reverse', { status: 'APPROVED' }, { reason: 'Made-up: not the right drawing' }),
      act('05', design.id, 'approvalsOut.undoReverse', { reversedAt: null }),
      act('06', price.id, 'partners.approvals.ask', { kind: 'ORDER_PRICE' }),
      act('07', price.id, 'approvalsOut.answer', { status: 'REFUSED', typedName: 'Bianca Made-Up' }, { audience: 'LINK', actorId: linkId }),
      act('08', ended.id, 'orders.cancel', { status: 'WITHDRAWN' }, { reason: 'Made-up: the order ended' }),
      act('09', theirs.id, 'partners.approvals.ask', { kind: 'ARTWORK' }),
    ]
    await planted([design.insert, price.insert, ended.insert, theirs.insert, ...rows])
    const ids = rows.map((row) => row.values[0] as string)
    const read = async (session: string, path = `/sales/orders/${seeded.order}/log?limit=100`) => {
      const answer = await get(session, path)
      expect(answer.statusCode, answer.body).toBe(200)
      return { body: answer.body, rows: (answer.json().rows as Json[]).filter((row) => ids.includes(row.id)) }
    }
    const said = await read('approvalsPriced')
    // The request that the order was made from is this order's only where the seed ties them; its own log says it below.
    expect(said.rows.filter((row) => row.question.kind !== 'ARTWORK').map((row) => [row.action, row.question.kind, row.question.line, row.reason])).toEqual([
      ['CUSTOMER_SAID_NO', 'ORDER_PRICE', null, 'Made-up: 4000 euro, please'],
      ['CUSTOMER_ASKED', 'ORDER_PRICE', null, null],
      ['CUSTOMER_ANSWER_COUNTS', 'PROOF', line.seq, null],
      ['CUSTOMER_ANSWER_TAKEN_BACK', 'PROOF', line.seq, 'Made-up: not the right drawing'],
      ['CUSTOMER_SAID_YES', 'PROOF', line.seq, null],
      ['CUSTOMER_ASKED', 'PROOF', line.seq, null],
    ])
    expect(said.rows.find((row) => row.action === 'CUSTOMER_SAID_YES')).toMatchObject({ who: { face: 'PERSON', name: 'Bianca Made-Up' }, subject: { kind: 'QUESTION' }, question: { words: 'Made-up: is this drawing right?', open: false } })
    expect(said.body).not.toContain('of another customer')
    // Without the right to prices: every row, and no amount in any word of it.
    const without = await read('approvals')
    expect(without.rows.map((row) => row.id)).toEqual(said.rows.map((row) => row.id))
    // Looked for in what a person reads: a made-up id can hold these digits by chance.
    for (const amount of ['4321', '4000']) expect(readableText(JSON.parse(without.body))).not.toContain(amount)
    expect(without.body).toContain('Made-up: is this drawing right?')
    // The words of a question have a right of their own: who reads the order without it (a warehouse, the planning) reads that it was asked, of what
    // kind, and what became of it; nothing that anybody typed. Prices or the order in hand give no such word either.
    for (const session of ['reader', 'priced', 'manager']) {
      const closed = await read(session)
      expect(closed.rows.map((row) => [row.id, row.action, row.question.kind, row.question.line]), session).toEqual(said.rows.map((row) => [row.id, row.action, row.question.kind, row.question.line]))
      expect(closed.rows.map((row) => [row.reason, row.question.words]), session).toEqual(said.rows.map(() => [null, null]))
    }
    // No short page: the acts that say nothing are not read.
    const page = await get('reader', `/sales/orders/${seeded.order}/log?limit=3`)
    expect(page.json().rows).toHaveLength(3)
    // The sent order says its own.
    const sent = await read('approvals', `/sales/order-requests/${seeded.request}/log?limit=100`)
    expect(sent.rows.map((row) => [row.action, row.reason])).toEqual([['QUESTION_TAKEN_BACK', 'Made-up: the order ended']])
    // A person of another customer reads nothing of it.
    expect((await get('onlyR1', `/sales/orders/${seeded.order}/log`)).statusCode).toBe(404)
  })
})

describe('why an order aims at another margin (office)', () => {
  it('the row for everybody, what was typed only for who reads margins: not for who reads prices or has the order in hand', async () => {
    const row = audit({ recordType: 'SalesOrder', recordId: seeded.order, action: 'orders.marginTarget', after: {}, reason: 'Made-up words: we live with less on this one', at: '2026-12-14T10:00:00.000Z' })
    await planted([row])
    const words = async (session: string) => ((await get(session, `/sales/orders/${seeded.order}/log?limit=100`)).json().rows as Json[]).find((entry) => entry.id === row.values[0])!.reason
    for (const session of ['reader', 'priced', 'manager', 'starter']) expect(await words(session), session).toBeNull()
    expect(await words('margins')).toBe('Made-up words: we live with less on this one')
  })
})

describe('WS-OWB-5: the order\'s picture (office)', () => {
  it('another customer\'s person: 404; a file that is not the order\'s, or a priced one: 400 in words; the order\'s own: set, logged', async () => {
    const own = await pictureFile('SalesOrder', seeded.order, 'made-up front.jpg')
    const elsewhere = await pictureFile('Party', R1, 'made-up other brand.jpg')
    const priced = await pictureFile('SalesOrder', seeded.order, 'made-up priced.pdf', { contentType: 'application/pdf', priced: true })
    const version = (await one<{ version: number }>('SELECT version FROM "SalesOrder" WHERE id = $1', [seeded.order])).version
    expect((await post('onlyR1', `/sales/orders/${seeded.order}/picture`, { fileId: own, version })).statusCode).toBe(404)
    for (const fileId of [elsewhere, priced, newId()]) {
      const refused = await post('manager', `/sales/orders/${seeded.order}/picture`, { fileId, version })
      expect(refused.statusCode, fileId).toBe(400)
      expect(refused.json().error).toMatchObject({ code: 'validation_failed', issues: [{ path: 'body/fileId' }] })
      expect(refused.json().error.message).toContain('cannot be the order’s picture')
    }
    expect((await post('manager', `/sales/orders/${seeded.order}/picture`, { fileId: own, version: version + 7 })).statusCode).toBe(409)
    const set = await post('manager', `/sales/orders/${seeded.order}/picture`, { fileId: own, version })
    expect(set.statusCode, set.body).toBe(200)
    expect(set.json()).toEqual({ pictureFileId: own, pictureSetAt: expect.any(String), version: version + 1 })
    const log = (await get('reader', `/sales/orders/${seeded.order}/log?limit=100`)).json()
    expect((log.rows as Json[]).find((row) => row.action === 'PICTURE_SET')).toMatchObject({ icon: 'image', to: { kind: 'PICTURE', fileId: own } })
    // The batch read shows the chosen picture first.
    const pictures = await post('reader', '/sales/orders/pictures', { orderIds: [seeded.order] })
    expect(pictures.json().pictures[0]).toMatchObject({ id: seeded.order, fileId: own })
    // Back to the default.
    const cleared = await post('manager', `/sales/orders/${seeded.order}/picture`, { fileId: null, version: version + 1 })
    expect(cleared.json()).toEqual({ pictureFileId: null, pictureSetAt: null, version: version + 2 })
  })
})

describe('WS-OWB-6: the Confirm carry', () => {
  it('copies the request\'s picture (file, when, who) onto the order made from it, in the accept\'s transaction', async () => {
    const fileId = await pictureFile('PortalOrderRequest', seeded.request, 'made-up mockup.png', { contentType: 'image/png' })
    const at = '2026-11-20T08:30:00.000Z'
    await planted([{ sql: `UPDATE "PortalOrderRequest" SET "pictureFileId" = $2, "pictureSetAt" = $3::timestamptz, "pictureSetById" = $4 WHERE id = $1`, values: [seeded.request, fileId, at, seeded.officeUser] }])
    // A fresh order of the same customer, made the way an accept makes it (planted), then the carry in a command.
    const orderId = newId()
    await planted([{ sql: `INSERT INTO "SalesOrder" SELECT * FROM jsonb_populate_record(NULL::"SalesOrder", (SELECT to_jsonb(o) || $2::jsonb FROM "SalesOrder" o WHERE o.id = $1))`, values: [seeded.order, JSON.stringify({ id: orderId, number: 'OWB-SO-CARRY', customerSeq: 9901, customerRef: null, quoteVersionId: null, pictureFileId: null, pictureSetAt: null, pictureSetById: null, version: 1 })] }])
    const caller = callerFor(database, { audience: 'office', tenantId: tenant, actorId: seeded.officeUser, grants: [grant(MANAGE)], requestId: newId() })
    await command(caller, { name: 'orders.picture.carryTest' as Permission, input: { orderId } }, async (tools) => {
      await carryPicture(tools.tx, seeded.request, orderId)
      tools.audit({ recordType: 'SalesOrder', recordId: orderId, companyId: seeded.company, after: { carried: true } })
      return null
    })
    const carried = await one<{ pictureFileId: string; pictureSetAt: Date; pictureSetById: string }>('SELECT "pictureFileId", "pictureSetAt", "pictureSetById" FROM "SalesOrder" WHERE id = $1', [orderId])
    expect(carried).toEqual({ pictureFileId: fileId, pictureSetAt: new Date(at), pictureSetById: seeded.officeUser })
  })
})

describe('WS-OWB-7: the departments read', () => {
  it('gives the nine seeded in order, to the office (work orders or products) and the floor; refuses anyone else in words', async () => {
    for (const session of ['works', 'products', 'floor']) {
      const read = await get(session, '/production/departments')
      expect(read.statusCode, `${session} ${read.body}`).toBe(200)
      const departments = read.json().departments as Json[]
      // owr-b-29: in the factory's TURN order (seq = place × 10; prototype js/prod.js:240): Design · Pattern · Cutting · Molding · Patch &
      // print · Stitching · Assembly · Quality · Packing — by number 7 1 2 8 3 4 9 5 6
      expect(departments.map((department) => department.number), session).toEqual([7, 1, 2, 8, 3, 4, 9, 5, 6])
      expect(departments.map((department) => department.seq), session).toEqual([10, 20, 30, 40, 50, 60, 70, 80, 90])
      expect(departments[1], session).toMatchObject({ number: 1, tone: 'blue', icon: 'ruler', workCentreKind: 'CUTTING', status: 'ACTIVE', floorReady: true })
      expect(departments[6], session).toMatchObject({ number: 9, workCentreKind: 'ASSEMBLY', floorReady: false })
      expect(departments[0], session).toMatchObject({ number: 7, tone: 'indigo', floorReady: false })
      // owb-pd1 (#2054, S4: departments you can manage) added the row's `version` (PATCH / close / open send it back).
      expect(Object.keys(departments[0]!).sort(), session).toEqual(['floorReady', 'icon', 'id', 'name', 'nameI18n', 'number', 'seq', 'shortName', 'status', 'tone', 'version', 'workCentreKind'])
    }
    const refused = await get('none', '/production/departments')
    expect(refused.statusCode).toBe(403)
    expect(refused.json().error.message).not.toMatch(/workorders\.view|product\.styles\.view/)
  })
})
