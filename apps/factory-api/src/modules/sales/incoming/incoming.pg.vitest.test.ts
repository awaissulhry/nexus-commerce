import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedAuth } from '../../../../../../packages/factory-db/seed/auth'
import { seed as seedMoney } from '../../../../../../packages/factory-db/seed/money'
import { seed as seedOptions } from '../../../../../../packages/factory-db/seed/options'
import { seed as seedPortalSales } from '../../../../../../packages/factory-db/seed/portal-sales'
import { seed as seedRoles } from '../../../../../../packages/factory-db/seed/roles'
import { seed as seedSalesIntake } from '../../../../../../packages/factory-db/seed/sales-intake'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { completeContext, testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { inquiries as exportSource } from '../inquiries/export-source'
import { waitingCount } from './incoming' // B-SA-010
// B-CQ-050: a question of ours on a request's thread, written through the threads' seam.
import { command } from '../../../core/command'
import type { RequestContext } from '../../../core/context'
import { ensureThread, writeMessage } from '../../../platform/threads/threads'

/**
 * B-TH-039 (threads plan G2, L2-G07; O-SAL-INQ-LIST.list / .tiles / .band, O-HOME-TODAY.incoming, O-HOME-APV.list; wall W27/W30,
 * test T30): GET /sales/incoming lists requests, catalogue orders and change requests in ONE paged list, each row checked against
 * its OWN view permission (requests sales.inquiries.view; catalogue orders and change requests orders.view), the tiles counted
 * under the same filters; change requests only of the kinds CHANGE and CANCEL, opening Home › Approvals (agreement T3); the
 * `sales.inquiries` export source reads the same list to its end. Through the app's real routes on a throwaway PostgreSQL 17
 * database from the migrations, on the seeds up to the portal's sales (P1: SEED-RQ-0001 SENT, -0002 ACCEPTED as SEED-SO-0002,
 * -0003 REFUSED, a DRAFT that is theirs alone; change requests on SEED-SO-0002 OPEN, SEED-SO-0003 cancel REFUSED, SEED-SO-0001
 * ACCEPTED; requests SEED-INQ-0001 a prospect's NEW, -0002 P3's ASSIGNED, -0003 from a mail NEED_INFO, -0004 P1's QUOTED, -0005 P3's
 * DECLINED, -0006 LOST). Made-up data only. Run with `node scripts/factory/run-pg-tests.mjs modules/sales/incoming`.
 */

vi.setConfig({ testTimeout: 120_000 })

type Json = Record<string, any>

const NS = 'th039-incoming'
const idOf = (key: string): string => seedUuid(NS, key)
const T = idOf('tenant')
const P1 = idOf('party:P1')
const P3 = idOf('party:P3')
const salesTemplate = templateOf('sales')!
const SALES = [...salesTemplate.permissions, ...salesTemplate.grains.map((grain) => `money.${grain}`)] as Permission[]
const grant = (permissions: Permission[], parties: Grant['parties'] = 'all'): Grant => ({ permissions, companies: 'all', sites: 'all', parties })
const office = (permissions: Permission[], parties: Grant['parties'] = 'all'): SessionContext => ({ audience: 'office', tenantId: T, actorId: newId(), grants: [grant(permissions, parties)] })
const SESSIONS: Record<string, SessionContext> = {
  sales: office(SALES),
  // Reads requests, not orders: the catalogue orders and change requests are not listed, their counts are null.
  requestsOnly: office(['sales.inquiries.view', 'home.view'] as Permission[]),
  // Wall T30: a person limited to one customer lists none of the other's rows of any kind.
  onlyP1: office(SALES, [P1]),
  onlyP3: office(SALES, [P3]),
  // B-SA-010: reads Home only (no kind of Incoming).
  homeOnly: office(['home.view'] as Permission[]),
}

let h: Harness
let app: FastifyInstance
const run = randomBytes(4).toString('hex')
const call = (session: string, url: string) => app.inject({ method: 'GET', url, headers: { 'x-test-session': session, 'x-run': run } })
// owr-s2-9b (BASE 04:13: nothing unused may stay): GET /sales/incoming/waiting-count is gone — the shell reads the same count in
// GET /shell/nav-counts 'incoming' (platform/shell/nav-counts.ts → waitingCount); these pins read the ONE function itself.
const countFor = async (session: string): Promise<Json> => (await waitingCount(callerFor(h.database, completeContext(SESSIONS[session]!, 'sa010')))) as unknown as Json
async function get(session: string, url: string): Promise<Json> {
  const response = await call(session, url)
  expect(response.statusCode, response.body).toBe(200)
  return response.json()
}
const list = (session: string, query = '') => get(session, `/sales/incoming${query ? `?${query}` : ''}`)
const numbers = (rows: readonly Json[]) => rows.map((row) => row.number)
const ofKind = (rows: readonly Json[], kind: string) => rows.filter((row) => row.kind === kind)

/** Every page of a query, by its cursor (limit rows a page). */
async function allPages(session: string, query: string, limit: number): Promise<Json[]> {
  const rows: Json[] = []
  let cursor: string | null = null
  for (let page = 0; page < 100; page++) {
    const answer: Json = await list(session, `${query}&limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
    expect(answer.rows.length).toBeLessThanOrEqual(limit)
    rows.push(...answer.rows)
    cursor = answer.next
    if (!cursor) return rows
  }
  throw new Error('more than 100 pages')
}

beforeAll(async () => {
  h = await startHarness('th039_incoming')
  // In the CLI's name order (each seed runs the ones it builds on itself).
  await seedCore({ db: h.database, namespace: NS })
  await seedAuth({ db: h.database, namespace: NS })
  await seedMoney({ db: h.database, namespace: NS })
  await seedOptions({ db: h.database, namespace: NS })
  await seedPortalSales({ db: h.database, namespace: NS })
  await seedRoles({ db: h.database, namespace: NS })
  await seedSalesIntake({ db: h.database, namespace: NS })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 900_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('Sales › Incoming over every door (B-TH-039)', () => {
  it('ALL lists every kind: the requests, the catalogue orders sent (never a draft) and the change and cancel requests; newest first', async () => {
    const all = await list('sales', 'tile=ALL')
    const kinds = new Set(all.rows.map((row: Json) => row.kind))
    expect([...kinds].sort()).toEqual(['CATALOGUE_ORDER', 'CHANGE_REQUEST', 'REQUEST'])
    expect(numbers(ofKind(all.rows, 'CATALOGUE_ORDER')).sort()).toEqual(['SEED-RQ-0001', 'SEED-RQ-0002', 'SEED-RQ-0003'])
    for (const number of ['SEED-INQ-0001', 'SEED-INQ-0002', 'SEED-INQ-0003', 'SEED-INQ-0004', 'SEED-INQ-0005', 'SEED-INQ-0006']) expect(numbers(ofKind(all.rows, 'REQUEST'))).toContain(number)
    // A change request is named by its order and opens Home › Approvals (agreement T3); the others open in Incoming's pane.
    const changes = ofKind(all.rows, 'CHANGE_REQUEST')
    expect(changes).toHaveLength(3)
    for (const row of changes) {
      expect(['CHANGE', 'CANCEL']).toContain(row.changeRequest.kind)
      expect(row.opens).toEqual({ place: 'APPROVALS', id: row.id })
      expect(row.number).toBe(row.changeRequest.order.number)
      expect(row.request).toBeNull()
    }
    for (const row of all.rows.filter((entry: Json) => entry.kind !== 'CHANGE_REQUEST')) expect(row.opens).toEqual({ place: 'INCOMING', id: row.id })
    // Newest first (not a queue tile); each row's key is unique.
    const at = all.rows.map((row: Json) => row.receivedAt)
    expect([...at].sort().reverse()).toEqual(at)
    expect(new Set(all.rows.map((row: Json) => row.key)).size).toBe(all.rows.length)
    // The request keeps every cell of its old row (the web reuses them).
    const quoted = all.rows.find((row: Json) => row.number === 'SEED-INQ-0004')
    expect(quoted.request).toMatchObject({ number: 'SEED-INQ-0004', status: 'QUOTED', party: { id: P1 } })
    expect(quoted.stateWords.en).toBe('Quoted')
    const accepted = all.rows.find((row: Json) => row.number === 'SEED-RQ-0002')
    expect(accepted.catalogueOrder).toMatchObject({ status: 'ACCEPTED', customerRef: 'PO-SEED-7002', salesOrder: { number: 'SEED-SO-0002' } })
    expect(all.next).toBeNull()
    expect(all.kinds).toEqual({ REQUEST: ofKind(all.rows, 'REQUEST').length, CATALOGUE_ORDER: 3, CHANGE_REQUEST: 3 })
  })

  it('OPEN (the default) holds what waits for the office, oldest first; each tile counts every kind under the same filters', async () => {
    const open = await list('sales')
    const keys = open.rows.map((row: Json) => `${row.kind}:${row.state}`)
    expect(keys).toContain('CATALOGUE_ORDER:SENT')
    expect(keys).toContain('CHANGE_REQUEST:OPEN')
    expect(open.rows.every((row: Json) => row.open)).toBe(true)
    expect(numbers(open.rows)).not.toContain('SEED-RQ-0002')
    const at = open.rows.map((row: Json) => row.receivedAt)
    expect([...at].sort()).toEqual(at)
    // Every tile's count is the rows that tile lists (one page of 200 holds them all here).
    // fix-pg-2 (B-TH-047): CUSTOMER_REPLIES is the "Customer replies" saved row (GET /threads/waiting?side=CUSTOMER lists it; its
    // count is checked in platform/threads/waiting-list.pg), not a tile of this list.
    for (const tile of Object.keys(open.counts).filter((key) => key !== 'CUSTOMER_REPLIES')) {
      const rows = (await list('sales', `tile=${tile}`)).rows
      expect(open.counts[tile], tile).toBe(rows.length)
    }
    expect(open.counts.NEW).toBe((await list('sales', 'tile=NEW')).rows.length)
    // The kinds in the tiles of the design.
    const tiles = async (tile: string) => (await list('sales', `tile=${tile}`)).rows.map((row: Json) => `${row.kind}:${row.number}`)
    expect(await tiles('NEW')).toEqual(expect.arrayContaining(['REQUEST:SEED-INQ-0001', 'CATALOGUE_ORDER:SEED-RQ-0001', 'CHANGE_REQUEST:SEED-SO-0002']))
    expect(await tiles('WAITING_CUSTOMER')).toEqual(['REQUEST:SEED-INQ-0003'])
    expect(await tiles('ORDERED')).toContain('CATALOGUE_ORDER:SEED-RQ-0002')
    expect(await tiles('DECLINED')).toEqual(expect.arrayContaining(['REQUEST:SEED-INQ-0005', 'CATALOGUE_ORDER:SEED-RQ-0003', 'CHANGE_REQUEST:SEED-SO-0003']))
    expect(await tiles('NOT_AN_ORDER')).toEqual([])
    expect(await tiles('LOST')).toEqual(['REQUEST:SEED-INQ-0006'])
    // The accepted change (its order changed) waits nowhere: ALL only.
    for (const tile of ['NEW', 'OPEN', 'DECLINED', 'LOST', 'ORDERED', 'QUOTED']) expect(await tiles(tile)).not.toContain('CHANGE_REQUEST:SEED-SO-0001')
  })

  it('WAITING_US: the catalogue order and the change request that wait over a working day are there, with their waiting time', async () => {
    const waiting = await list('sales', 'tile=WAITING_US')
    const sent = waiting.rows.find((row: Json) => row.number === 'SEED-RQ-0001')
    const change = waiting.rows.find((row: Json) => row.kind === 'CHANGE_REQUEST')
    for (const row of [sent, change]) {
      expect(row).toBeDefined()
      expect(row.waiting).toMatchObject({ for: 'US', overdue: true })
      expect(row.waiting.workingMinutes).toBeGreaterThan(480)
    }
    expect(waiting.rows.every((row: Json) => row.waiting.overdue)).toBe(true)
    expect(waiting.complete).toBe(true)
  })

  it('pages to the end by the cursor: every row once, in the same order as one read; a bad cursor is refused in words', async () => {
    for (const tile of ['ALL', 'OPEN']) {
      const one = (await list('sales', `tile=${tile}`)).rows.map((row: Json) => row.key)
      const paged = (await allPages('sales', `tile=${tile}`, 2)).map((row) => row.key)
      expect(paged, tile).toEqual(one)
    }
    const bad = await call('sales', '/sales/incoming?cursor=not-a-cursor')
    expect(bad.statusCode).toBe(400)
    expect(bad.body).toContain('cursor')
  })

  it('the filters: one kind, a customer, the portal door, a request status, a search by number or customer reference', async () => {
    expect(ofKind((await list('sales', 'tile=ALL&kind=CATALOGUE_ORDER')).rows, 'CATALOGUE_ORDER')).toHaveLength(3)
    expect((await list('sales', 'tile=ALL&kind=CATALOGUE_ORDER')).rows.every((row: Json) => row.kind === 'CATALOGUE_ORDER')).toBe(true)
    const p3 = (await list('sales', `tile=ALL&partyId=${P3}`)).rows
    expect(p3.length).toBeGreaterThan(0)
    expect(p3.every((row: Json) => row.party?.id === P3)).toBe(true)
    // A request's status lists requests only; a door other than the portal too.
    expect((await list('sales', 'tile=ALL&status=QUOTED')).rows.map((row: Json) => row.kind)).toEqual(['REQUEST'])
    expect((await list('sales', 'tile=ALL&source=MAIL')).rows.every((row: Json) => row.kind === 'REQUEST')).toBe(true)
    expect(new Set((await list('sales', 'tile=ALL&source=PORTAL')).rows.map((row: Json) => row.kind))).toEqual(new Set(['CATALOGUE_ORDER', 'CHANGE_REQUEST']))
    expect(numbers((await list('sales', 'tile=ALL&q=PO-SEED-7001')).rows)).toEqual(['SEED-RQ-0001'])
    expect(numbers((await list('sales', 'tile=ALL&q=SEED-SO-0003')).rows)).toEqual(['SEED-SO-0003'])
    const prospects = (await list('sales', 'tile=ALL&prospect=true')).rows
    expect(prospects.every((row: Json) => row.kind === 'REQUEST' && row.prospect)).toBe(true)
  })

  it('each row follows its own view right: a reader of requests only lists requests, the other kinds are not counted', async () => {
    const answer = await list('requestsOnly', 'tile=ALL')
    expect(answer.rows.length).toBeGreaterThan(0)
    expect(answer.rows.every((row: Json) => row.kind === 'REQUEST')).toBe(true)
    expect(answer.kinds).toMatchObject({ CATALOGUE_ORDER: null, CHANGE_REQUEST: null })
    expect(JSON.stringify(answer)).not.toMatch(/SEED-RQ-|SEED-SO-/)
    expect(answer.counts.NEW).toBe((await list('requestsOnly', 'tile=NEW')).rows.length)
  })

  it('T30: a person limited to one customer lists, counts and pages none of the other customer’s rows of any kind', async () => {
    // P1 has rows of every kind; a person limited to P3 never reads one of them — nor their numbers, their customer or their counts.
    const p3 = await list('onlyP3', 'tile=ALL')
    expect(p3.rows.length).toBeGreaterThan(0)
    for (const row of p3.rows) expect(row.party === null || row.party.id === P3, row.number).toBe(true)
    const text = JSON.stringify(p3)
    for (const leak of [P1, 'SEED-RQ-', 'SEED-SO-', 'SEED-INQ-0004', 'PO-SEED-']) expect(text, leak).not.toContain(leak)
    expect(p3.kinds).toEqual({ REQUEST: p3.rows.length, CATALOGUE_ORDER: 0, CHANGE_REQUEST: 0 })
    for (const tile of ['NEW', 'WAITING_US', 'OPEN', 'ORDERED', 'DECLINED', 'ALL']) expect((await list('onlyP3', `tile=${tile}`)).rows.every((row: Json) => row.party === null || row.party.id === P3)).toBe(true)
    expect((await allPages('onlyP3', 'tile=ALL', 1)).map((row) => row.key)).toEqual(p3.rows.map((row: Json) => row.key))
    // A filter naming P1 finds nothing for them.
    expect((await list('onlyP3', `tile=ALL&partyId=${P1}`)).rows).toEqual([])
    expect((await list('onlyP3', 'tile=ALL&q=SEED-SO-0002')).rows).toEqual([])
    // And the other way: limited to P1, every kind of P1's, none of P3's requests.
    const p1 = await list('onlyP1', 'tile=ALL')
    expect(new Set(p1.rows.map((row: Json) => row.kind))).toEqual(new Set(['REQUEST', 'CATALOGUE_ORDER', 'CHANGE_REQUEST']))
    for (const row of p1.rows) expect(row.party === null || row.party.id === P1, row.number).toBe(true)
    expect(JSON.stringify(p1)).not.toContain(P3)
    expect(numbers(p1.rows)).not.toContain('SEED-INQ-0002')
  })

  it('the `sales.inquiries` export source reads the same list to its end, page after page (list key unchanged)', async () => {
    expect(exportSource.listKey).toBe('sales.inquiries')
    const caller = callerFor(h.database, completeContext(SESSIONS.onlyP1!, 'th039'))
    const query = exportSource.query(new URLSearchParams('tile=ALL'))
    const rows: Json[] = []
    let cursor: string | null = null
    do {
      const page = await exportSource.read(caller, query, cursor, 2)
      rows.push(...(page.rows as Json[]))
      cursor = page.next
    } while (cursor)
    const screen = (await list('onlyP1', 'tile=ALL')).rows
    expect(rows.map((row) => row.key)).toEqual(screen.map((row: Json) => row.key))
    expect(await exportSource.count!(caller, query)).toBe(screen.length)
    // The cells: the kind, the state in the file's language.
    const words = (code: string) => (exportSource.words!.en as Record<string, string>)[code] ?? code
    const change = rows.find((row) => row.kind === 'CHANGE_REQUEST' && row.state === 'OPEN')!
    expect(exportSource.columns.kind!.value(change, words)).toBe('Change request')
    expect(exportSource.columns.status!.value(change, words)).toBe('Change request · Waiting for our answer')
    expect(JSON.stringify(rows)).not.toContain(P3)
  })
})

// ---- B-SA-010 (sales page plan N1, pick P1; 12-lists-board §1.3): the office shell's "N waiting on us" --------------------------
describe('waitingCount (was GET /sales/incoming/waiting-count; the shell\'s nav-counts reads it): the rows whose next move is ours (B-SA-010)', () => {
  const count = countFor
  /** The rows of the landing view (tile OPEN) that wait on us: the badge counts exactly these. */
  const ours = (rows: readonly Json[]): Json[] => rows.filter((row) => row.waiting.for === 'US')

  it('counts requests NEW or ASSIGNED, catalogue orders SENT and change or cancel requests OPEN — the landing view\'s "waiting on us" rows', async () => {
    const open = (await list('sales')).rows as Json[]
    const answer = await count('sales')
    expect(answer.count).toBe(ours(open).length)
    expect(Date.parse(answer.asOf)).not.toBeNaN()
    // The four states, each of them counted (the seeds hold one of each).
    expect(new Set(ours(open).map((row) => `${row.kind}:${row.state}`))).toEqual(new Set(['REQUEST:NEW', 'REQUEST:ASSIGNED', 'CATALOGUE_ORDER:SENT', 'CHANGE_REQUEST:OPEN']))
    expect(numbers(ours(open))).toEqual(expect.arrayContaining(['SEED-INQ-0001', 'SEED-INQ-0002', 'SEED-RQ-0001', 'SEED-SO-0002']))
    // A request waiting on the customer, an answered or withdrawn row: never counted.
    expect(numbers(ours(open))).not.toContain('SEED-INQ-0003')
    expect(numbers(ours(open))).not.toContain('SEED-RQ-0002')
  })

  it('an OPEN pause or rush is no Incoming row (agreement T3: answered in Home › Approvals): not counted', async () => {
    const before = (await count('sales')).count as number
    // A HOLD asked on the order of the open change request (its customer, its company), as the portal would write it.
    await h.db.admin.query(
      `INSERT INTO "OrderChangeRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, reason)
       SELECT gen_random_uuid(), "tenantId", "companyId", "partyId", "orderId", 'HOLD', 'Please pause it for a week.' FROM "OrderChangeRequest" WHERE "tenantId" = $1 AND status = 'OPEN' AND kind = 'CHANGE' LIMIT 1`,
      [T],
    )
    expect((await h.db.admin.query(`SELECT count(*)::int AS n FROM "OrderChangeRequest" WHERE "tenantId" = $1 AND status = 'OPEN' AND kind = 'HOLD'`, [T])).rows[0].n).toBe(1)
    expect((await count('sales')).count).toBe(before)
    expect((await count('sales')).count).toBe(ours((await list('sales')).rows).length)
  })

  it('each kind under its own right and wall: requests only without orders.view; a person limited to a customer counts only its rows', async () => {
    const open = (await list('sales')).rows as Json[]
    expect((await count('requestsOnly')).count).toBe(ours(open).filter((row) => row.kind === 'REQUEST').length)
    // Limited to P3: P1's catalogue order and change request (and its requests) are never counted.
    const p3 = await count('onlyP3')
    expect(p3.count).toBe(ours(open).filter((row) => row.party === null || row.party.id === P3).length)
    expect(p3.count).toBe(ours((await list('onlyP3')).rows).length)
    expect(p3.count).toBeLessThan((await count('sales')).count)
    expect(JSON.stringify(p3)).not.toContain(P1)
    const p1 = await count('onlyP1')
    expect(p1.count).toBe(ours(open).filter((row) => row.party === null || row.party.id === P1).length)
  })

  it('null when the reader lists no kind (the shell shows no badge, never a guessed 0); the route asks sales.inquiries.view', async () => {
    const none = await waitingCount(callerFor(h.database, completeContext(SESSIONS.homeOnly!, 'sa010')))
    expect(none.count).toBeNull()
    // owr-s2-9b: the route is gone (nothing unused may stay); the shell's nav-counts gives the count.
    expect((await call('sales', '/sales/incoming/waiting-count')).statusCode).toBe(404)
  })
})
// ---- end B-SA-010

// ---- B-SA-046 (sales page plan P7, N1; review C-10): a customer's design change is a Sales row of Incoming, counted as waiting on us
describe('B-SA-046: a design change waiting for our answer is listed and counted, under the reader\'s walls', () => {
  it('lists the OPEN design change as a change request of its order and counts it in "waiting on us"; another customer\'s person neither', async () => {
    const before = (await count()).count as number
    const beforeP3 = (await countOf('onlyP3')).count as number
    // A design change asked on P1's SEED-SO-0003 (its customer, its company), its one line as a whole — as the portal writes it: the
    // request and its line in one transaction (the database wants a line at commit).
    // B-OO-016: not on the order of the open change request any more — SEED-SO-0002 is seeded PARTLY_SHIPPED (its true status), and a
    // partly shipped order takes no change (the database's words). SEED-SO-0003 is P1's CONFIRMED order with no open request.
    await h.db.admin.query('BEGIN')
    try {
      const made = await h.db.admin.query(
        `INSERT INTO "OrderChangeRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, reason)
         SELECT gen_random_uuid(), "tenantId", "companyId", "partyId", id, 'DESIGN', 'Move the logo to the left sleeve.' FROM "SalesOrder" WHERE "tenantId" = $1 AND number = 'SEED-SO-0003'
         RETURNING id, "orderId", "partyId"`,
        [T],
      )
      const request = made.rows[0] as { id: string; orderId: string; partyId: string }
      await h.db.admin.query(
        `INSERT INTO "OrderChangeRequestLine" (id, "tenantId", "partyId", "requestId", "orderLineId", size, "quantityBefore", quantity)
         SELECT gen_random_uuid(), $1, $2, $3, l.id, NULL, l.quantity, l.quantity FROM "SalesOrderLine" l WHERE l."orderId" = $4 ORDER BY l.seq LIMIT 1`,
        [T, request.partyId, request.id, request.orderId],
      )
      await h.db.admin.query('COMMIT')
    } catch (error) {
      await h.db.admin.query('ROLLBACK')
      throw error
    }
    const open = (await list('sales')).rows as Json[]
    const design = open.filter((row) => row.kind === 'CHANGE_REQUEST' && row.changeRequest?.kind === 'DESIGN')
    expect(design).toHaveLength(1)
    expect(design[0]).toMatchObject({ waiting: { for: 'US' } })
    expect((await count()).count).toBe(before + 1)
    expect((await count()).count).toBe(ours((await list('sales')).rows).length)
    // P1's design change: never listed or counted for a person limited to P3.
    expect((await countOf('onlyP3')).count).toBe(beforeP3)
    expect(((await list('onlyP3')).rows as Json[]).some((row) => row.changeRequest?.kind === 'DESIGN')).toBe(false)
  })

  const count = async (): Promise<Json> => countFor('sales') // owr-s2-9b: the ONE function (the route is gone)
  const countOf = countFor
  const ours = (rows: readonly Json[]): Json[] => rows.filter((row) => row.waiting.for === 'US')
})
// ---- end B-SA-046

// ---- B-CQ-020 / B-CQ-021 (customer page › Quotes & incoming, settle C8, L7; 13-backend §4): the TO_ANSWER and ENDED tiles, `kinds` ----
describe('B-CQ: the tiles TO_ANSWER and ENDED, the `kinds` term, and the before-order counts behind the same doors', () => {
  const TO_ANSWER: Readonly<Record<string, readonly string[]>> = { REQUEST: ['NEW', 'ASSIGNED'], CATALOGUE_ORDER: ['SENT'], CHANGE_REQUEST: ['OPEN'] }
  const ENDED: Readonly<Record<string, readonly string[]>> = { REQUEST: ['DECLINED', 'LOST', 'WITHDRAWN'], CATALOGUE_ORDER: ['REFUSED', 'WITHDRAWN'], CHANGE_REQUEST: ['REFUSED', 'WITHDRAWN'] }
  const KINDS = 'kinds=REQUEST,CATALOGUE_ORDER'

  it('TO_ANSWER holds exactly what waits on us (the shell badge’s set: its door at last), oldest first; ENDED every ending of every kind', async () => {
    const toAnswer = await list('sales', 'tile=TO_ANSWER')
    expect(toAnswer.rows.length).toBeGreaterThan(0)
    for (const row of toAnswer.rows) {
      expect(TO_ANSWER[row.kind], `${row.kind} ${row.number}`).toContain(row.state)
      expect(row.waiting.for, row.number).toBe('US')
    }
    // The badge counts exactly these rows (and the landing view's rows that wait on us).
    expect(toAnswer.counts.TO_ANSWER).toBe(toAnswer.rows.length)
    expect((await countFor('sales')).count).toBe(toAnswer.rows.length) // owr-s2-9b: the ONE function (the route is gone)
    expect(numbers(toAnswer.rows).sort()).toEqual(numbers((await list('sales')).rows.filter((row: Json) => row.waiting.for === 'US')).sort())
    const at = toAnswer.rows.map((row: Json) => row.receivedAt)
    expect([...at].sort()).toEqual(at)
    expect(numbers(toAnswer.rows)).toEqual(expect.arrayContaining(['SEED-INQ-0001', 'SEED-INQ-0002', 'SEED-RQ-0001']))
    expect(numbers(toAnswer.rows)).not.toContain('SEED-INQ-0003')
    const ended = await list('sales', 'tile=ENDED')
    for (const row of ended.rows) expect(ENDED[row.kind], `${row.kind} ${row.number}`).toContain(row.state)
    // Every decline ("Not an order" too), the office's LOST, the refused portal order and the refused cancel request.
    expect(ended.rows.map((row: Json) => `${row.kind}:${row.number}`)).toEqual(expect.arrayContaining(['REQUEST:SEED-INQ-0005', 'REQUEST:SEED-INQ-0006', 'CATALOGUE_ORDER:SEED-RQ-0003', 'CHANGE_REQUEST:SEED-SO-0003']))
    expect(ended.counts.ENDED).toBe(ended.rows.length)
    // Newest first (not a queue).
    const endedAt = ended.rows.map((row: Json) => row.receivedAt)
    expect([...endedAt].sort().reverse()).toEqual(endedAt)
  })

  it('`kinds=REQUEST,CATALOGUE_ORDER` leaves change requests out of the rows, every tile and `kinds`; a wrong kind is refused', async () => {
    const all = await list('sales', `tile=ALL&${KINDS}`)
    expect(all.rows.length).toBeGreaterThan(0)
    expect(new Set(all.rows.map((row: Json) => row.kind))).toEqual(new Set(['REQUEST', 'CATALOGUE_ORDER']))
    expect(all.kinds.CHANGE_REQUEST).toBeNull()
    // Every tile's count is the rows that tile lists under the same kinds (one page holds them).
    for (const tile of Object.keys(all.counts).filter((key) => key !== 'CUSTOMER_REPLIES')) {
      const rows = (await list('sales', `tile=${tile}&${KINDS}`)).rows as Json[]
      expect(all.counts[tile], tile).toBe(rows.length)
      expect(rows.some((row) => row.kind === 'CHANGE_REQUEST'), tile).toBe(false)
    }
    const withChanges = await list('sales', 'tile=TO_ANSWER')
    expect(all.counts.TO_ANSWER).toBe(ofKind(withChanges.rows, 'REQUEST').length + ofKind(withChanges.rows, 'CATALOGUE_ORDER').length)
    // Page by page, the same rows.
    expect((await allPages('sales', `tile=ALL&${KINDS}`, 2)).map((row) => row.key)).toEqual(all.rows.map((row: Json) => row.key))
    for (const kinds of ['NOPE', 'REQUEST,NOPE', 'REQUEST,,CATALOGUE_ORDER']) expect((await call('sales', `/sales/incoming?kinds=${kinds}`)).statusCode, kinds).toBe(400)
    // The file reads it too (screen = file); a wrong one is refused, never dropped.
    expect(exportSource.query(new URLSearchParams(`tile=ALL&${KINDS}`))).toMatchObject({ tile: 'ALL', kinds: ['REQUEST', 'CATALOGUE_ORDER'] })
    expect(() => exportSource.query(new URLSearchParams('kinds=NOPE'))).toThrow()
  })

  it('T30 with the new terms: a person limited to one customer lists and counts none of the other’s rows in TO_ANSWER, ENDED or with `kinds`', async () => {
    for (const tile of ['TO_ANSWER', 'ENDED']) {
      for (const query of [`tile=${tile}`, `tile=${tile}&${KINDS}`]) {
        const p3 = await list('onlyP3', query)
        for (const row of p3.rows) expect(row.party === null || row.party.id === P3, `${query} ${row.number}`).toBe(true)
        const text = JSON.stringify(p3)
        for (const leak of [P1, 'SEED-RQ-', 'SEED-SO-']) expect(text, `${query} ${leak}`).not.toContain(leak)
        expect(p3.counts[tile]).toBe(p3.rows.length)
        const p1 = await list('onlyP1', `${query}&partyId=${P1}`)
        for (const row of p1.rows) expect(row.party?.id, `${query} ${row.number}`).toBe(P1)
        expect(JSON.stringify(p1)).not.toContain(P3)
      }
    }
    expect((await list('onlyP3', `tile=TO_ANSWER&${KINDS}&partyId=${P1}`)).rows).toEqual([])
  })

  it('the before-order counts are these doors: TO_ANSWER, WON = ORDERED, MOVED = QUOTED, LOST = ENDED, WAITING_CUSTOMER — for Sales and the limited person', async () => {
    for (const session of ['sales', 'onlyP1']) {
      const counts = await get(session, `/sales/before-order/counts?partyId=${P1}`)
      const door = async (tile: string): Promise<number> => (await list(session, `tile=${tile}&${KINDS}&partyId=${P1}`)).counts[tile]
      expect(counts.groups.TO_ANSWER, `${session} TO_ANSWER`).toBe(await door('TO_ANSWER'))
      expect(counts.byKind.requests.WON + counts.byKind.portalOrders.WON, `${session} WON`).toBe(await door('ORDERED'))
      expect(counts.groups.MOVED, `${session} MOVED`).toBe(await door('QUOTED'))
      expect(counts.byKind.requests.LOST + counts.byKind.portalOrders.LOST, `${session} LOST`).toBe(await door('ENDED'))
      expect(counts.byKind.requests.WAITING_CUSTOMER, `${session} WAITING_CUSTOMER`).toBe(await door('WAITING_CUSTOMER'))
      // The rows themselves, not only the tile numbers.
      expect(counts.groups.TO_ANSWER).toBe((await list(session, `tile=TO_ANSWER&${KINDS}&partyId=${P1}`)).rows.length)
    }
    // P1's sent portal order waits on us; its accepted one is WON, its refused one LOST (the seeds).
    expect(numbers((await list('sales', `tile=TO_ANSWER&${KINDS}&partyId=${P1}`)).rows)).toContain('SEED-RQ-0001')
    expect(numbers((await list('sales', `tile=ORDERED&${KINDS}&partyId=${P1}`)).rows)).toContain('SEED-RQ-0002')
    expect(numbers((await list('sales', `tile=ENDED&${KINDS}&partyId=${P1}`)).rows)).toContain('SEED-RQ-0003')
    // The person limited to P1 asks for P3: as an unknown customer.
    const refused = await call('onlyP1', `/sales/before-order/counts?partyId=${P3}`)
    expect(refused.statusCode).toBe(404)
    expect(refused.json().error.message).toBe('Customer not found.')
  })

  // ---- B-CQ-050 (PR S2; Q2-B7): the wait clock of a request waiting on the customer
  it('B-CQ-050: a request waiting on the customer counts from our newest question on its thread — the thread head’s own number; NEW unchanged', async () => {
    const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url, payload: payload as object, headers: { 'x-test-session': 'sales', 'x-run': run, 'idempotency-key': `cq050-${run}-${newId()}` } })
    const rowOf = async (number: string): Promise<Json> => ((await list('sales', 'tile=ALL')).rows as Json[]).find((row) => row.number === number)!
    const fresh = await rowOf('SEED-INQ-0001')
    // P3's ASSIGNED request (SEED-INQ-0002, since 3 Nov) now waits on the customer (the real route, no message): from arrival, as
    // nothing of ours is on its thread yet.
    const target = await rowOf('SEED-INQ-0002')
    expect((await post(`/sales/inquiries/${target.id}/ask-info`, { version: target.version })).statusCode).toBe(200)
    const waiting = await rowOf('SEED-INQ-0002')
    expect(waiting.waiting.for).toBe('CUSTOMER')
    const fromArrival = waiting.waiting.workingMinutes as number
    expect(fromArrival).toBeGreaterThan(60)
    try {
      // Our question an hour ago on its thread (the threads' seam, as a seeded office person).
      const askedAt = new Date(Date.now() - 3_600_000)
      const context = { audience: 'office', tenantId: T, actorId: idOf('user:member'), grants: [grant(SALES)], requestId: newId() } as unknown as RequestContext
      await command(callerFor(h.database, context), { name: 'threads.postNote', input: { inquiryId: target.id } }, async (tools) => {
        const { thread } = await ensureThread(tools, { type: 'Inquiry', id: target.id }, idOf('user:member'))
        await writeMessage(tools, thread, { direction: 'OUTBOUND', channel: 'EMAIL', author: { kind: 'USER', id: idOf('user:member'), name: 'Made-up member' }, bodyText: 'Made-up: which sizes, please?', at: askedAt })
        return { done: true }
      })
      const after = await rowOf('SEED-INQ-0002')
      expect(after.waiting.for).toBe('CUSTOMER')
      expect(after.waiting.workingMinutes as number).toBeLessThanOrEqual(60)
      expect(after.waiting.workingMinutes as number).toBeLessThan(fromArrival)
      // The row and the thread head tell one wait (one rule; minutes read a moment apart).
      const head = (await get('sales', `/threads/Inquiry/${target.id}`)).head
      expect(head.waiting).toMatchObject({ on: 'CUSTOMER', since: askedAt.toISOString() })
      expect(Math.abs((head.waiting.workingMinutes as number) - (after.waiting.workingMinutes as number))).toBeLessThanOrEqual(1)
      // A request that waits on us keeps counting from when it came.
      expect(Math.abs(((await rowOf('SEED-INQ-0001')).waiting.workingMinutes as number) - (fresh.waiting.workingMinutes as number))).toBeLessThanOrEqual(2)
    } finally {
      // Back as it was: the customer answered (ASSIGNED again).
      const back = await rowOf('SEED-INQ-0002')
      expect((await post(`/sales/inquiries/${target.id}/resume`, { version: back.version })).statusCode).toBe(200)
    }
  })
  // ---- end B-CQ-050
})
// ---- end B-CQ

// ---- N33: the filter bar's term on the one read — several values, each kind through its own fields, the wall, the file ----
describe('N33: the filter bar of Incoming', () => {
  const f = (term: string, tile = 'ALL') => `tile=${tile}&f=${encodeURIComponent(term)}`
  const choices = async (session: string, field: string, query = '') => (await get(session, `/list-filters/sales.inquiries/${field}${query ? `?${query}` : ''}`)).choices as { value: string; label: string }[]

  it('several values of a field are any of them, two fields are both; a field a kind has not gives no row of that kind', async () => {
    const all = (await list('sales', 'tile=ALL')).rows as Json[]
    const keys = (rows: readonly Json[]) => rows.map((row) => row.key).sort()
    const is = async (term: string, of: (row: Json) => boolean) => expect(keys((await list('sales', f(term))).rows), term).toEqual(keys(all.filter(of)))
    await is(`customer:${P1},${P3}`, (row) => [P1, P3].includes(row.party?.id))
    await is('kind:REQUEST,CHANGE_REQUEST', (row) => row.kind !== 'CATALOGUE_ORDER')
    await is('state:SENT,QUOTED,OPEN', (row) => ['SENT', 'QUOTED', 'OPEN'].includes(row.state))
    await is(`kind:CATALOGUE_ORDER;customer:${P1}`, (row) => row.kind === 'CATALOGUE_ORDER' && row.party?.id === P1)
    await is('source:MAIL', (row) => row.kind === 'REQUEST' && row.request.source === 'MAIL')
    await is('prospect:true', (row) => row.prospect === true)
  })

  it('the tiles count under the bar; the tile on screen counts its own rows; an unknown field or value is refused in words', async () => {
    const term = `customer:${P1};kind:REQUEST,CATALOGUE_ORDER`
    const open = await list('sales', f(term, 'OPEN'))
    for (const tile of ['NEW', 'OPEN', 'ORDERED', 'ALL']) expect(open.counts[tile], tile).toBe((await list('sales', f(term, tile))).rows.length)
    const sent = await list('sales', f('state:SENT', 'ALL'))
    expect(sent.counts.ALL).toBe(sent.rows.length)
    for (const wrong of ['nothing:X', 'kind:NOPE', 'wanted:sometimes']) expect((await call('sales', `/sales/incoming?${f(wrong)}`)).statusCode, wrong).toBe(400)
  })

  it('T30: a person limited to one customer finds none of the other\'s rows with the bar, and the choices never name the other', async () => {
    expect((await list('onlyP3', f(`customer:${P1}`))).rows).toEqual([])
    expect((await list('onlyP3', f(`customer:${P1},${P3}`))).rows.every((row: Json) => row.party?.id === P3)).toBe(true)
    expect((await choices('onlyP3', 'customer')).map((choice) => choice.value)).toEqual([P3])
    expect((await choices('onlyP1', 'customer')).map((choice) => choice.value)).toEqual([P1])
    // A picked value of another customer is not named either.
    expect(JSON.stringify(await choices('onlyP3', 'customer', `picked=${P1}`))).not.toContain(P1)
    const owners = new Set(((await list('onlyP3', 'tile=ALL')).rows as Json[]).flatMap((row) => (row.request?.assignee ? [row.request.assignee.id] : [])))
    for (const owner of await choices('onlyP3', 'owner')) expect(owners).toContain(owner.value)
  })

  it('the file holds the rows of the screen under the bar', async () => {
    const caller = callerFor(h.database, completeContext(SESSIONS.sales!, 'n33'))
    const address = f(`customer:${P1};kind:CATALOGUE_ORDER`)
    const page = await exportSource.read(caller, exportSource.query(new URLSearchParams(address)), null, 100)
    expect((page.rows as Json[]).map((row) => row.key)).toEqual((await list('sales', address)).rows.map((row: Json) => row.key))
  })
})
// ---- end N33
