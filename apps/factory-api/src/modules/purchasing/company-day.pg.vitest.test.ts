import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduction } from '../../../../../packages/factory-db/seed/production'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../core/app'
import { testAuthenticator, type SessionContext } from '../../core/context'
import { useServerClock } from '../../core/time'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { startHarness, type Harness } from '../../platform/auth/sessions/testing/harness'
// This file fixes its clock on a night of its own, so it runs the seeds as written (seed-calendar).
await vi.hoisted(async () => (await import('@nexus/factory-db/testing')).seedsAsWritten())

/**
 * Buying and goods in, over the end of a year, on the local stack: company A in Pakistan, company B in Italy, at 01:30 on 1 January in Karachi,
 * when it is still 31 December in Italy.
 *
 *   - an order to a supplier is dated and numbered by the day of the company that buys; "delivery from today on" is that company's today
 *   - goods wanted on 31 December are late for the company in Pakistan and not yet for the one in Italy, in one list and in each one's own
 *   - goods that arrive are numbered in the year of their company; "received today" asks each company for its own day
 *   - a stock move may be dated on 1 January at the plant in Pakistan, not yet in Italy
 * Run with `node scripts/factory/run-pg-tests.mjs modules/purchasing/company-day`.
 */

type Json = Record<string, any>
const NS = 'buying-day'
const key = (name: string) => seedUuid(NS, name)
const ids = { tenant: key('tenant'), pakistan: key('company:A'), italy: key('company:B'), siteA: key('site:A1'), siteB: key('site:B1'), supplier: key('party:P2'), protector: key('product:item:protector') }
const KARACHI_NIGHT = new Date('2025-12-31T20:30:00.000Z')
const clock = { at: KARACHI_NIGHT }
const PERMISSIONS: Permission[] = ['purchasing.view', 'purchasing.manage', 'purchasing.send', 'inventory.stock.view', 'inventory.receive', 'money.cost']
const BUYER: SessionContext = { audience: 'office', tenantId: ids.tenant, actorId: newId(), grants: [{ permissions: PERMISSIONS, companies: 'all', sites: 'all', parties: 'all' }] }

let h: Harness
let app: FastifyInstance
let serial = 0
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
/** A row changed behind the guards: what time alone would have made of it. */
async function force(sql: string, values: unknown[] = []): Promise<void> {
  await admin(`SET session_replication_role = 'replica'`)
  try {
    await admin(sql, values)
  } finally {
    await admin(`SET session_replication_role = 'origin'`)
  }
}
async function call(method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown, status = 200): Promise<Json> {
  const answer = await app.inject({ method, url, headers: { 'x-test-session': 'buyer', ...(method === 'GET' ? {} : { 'idempotency-key': `buy-${randomBytes(4).toString('hex')}-${++serial}` }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
  expect(answer.statusCode, `${method} ${url} ${answer.body}`).toBe(status)
  return answer.json() as Json
}
const order = async (companyId: string, siteId: string, more: Json = {}, status = 201): Promise<Json> => call('POST', '/purchasing/orders', { companyId, siteId, partyId: ids.supplier, ...more }, status)

beforeAll(async () => {
  h = await startHarness('buying_day')
  await seedCore({ db: h.database, namespace: NS })
  await seedProduction({ db: h.database, namespace: NS }) // the supplier, the protector and its price come with it
  await seedNumbering({ db: h.database, namespace: NS })
  await admin(`UPDATE "Company" SET timezone = 'Asia/Karachi' WHERE id = $1`, [ids.pakistan])
  await admin(`UPDATE "Site" SET timezone = 'Asia/Karachi' WHERE "companyId" = $1`, [ids.pakistan])
  // The seed's supplier sells to company A alone: here to both.
  await force(`UPDATE "Party" SET "companyId" = NULL WHERE id = $1`, [ids.supplier])
  // One place at each site where goods come in.
  for (const [companyId, siteId] of [[ids.pakistan, ids.siteA], [ids.italy, ids.siteB]]) {
    await admin(`INSERT INTO "Location" (id, "tenantId", "companyId", "siteId", code, name, kind) SELECT $1, $2, $3, $4, 'DAY-IN', 'goods in', 'RECEIVING' WHERE NOT EXISTS (SELECT 1 FROM "Location" WHERE "siteId" = $4 AND kind = 'RECEIVING')`, [newId(), ids.tenant, companyId, siteId])
  }
  // Both companies count their papers of 2025; 2026 begins by itself.
  await admin(`UPDATE "NumberSeries" SET status = 'CLOSED' WHERE "tenantId" = $1 AND kind IN ('PURCHASE_ORDER', 'GOODS_RECEIPT')`, [ids.tenant])
  for (const companyId of [ids.pakistan, ids.italy]) {
    for (const [kind, prefix] of [['PURCHASE_ORDER', 'PO'], ['GOODS_RECEIPT', 'GR']] as const) {
      await admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, $4, 'DAY', '2025', 'YEARLY', $5, false)`, [newId(), ids.tenant, companyId, kind, `${prefix}-{YYYY}-{N:4}`])
    }
  }
  useServerClock({ now: () => clock.at })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../..', import.meta.url)), authenticate: testAuthenticator((request) => (request.headers['x-test-session'] === 'buyer' ? BUYER : null)), clock: { now: () => clock.at } },
  )
}, 300_000)

afterAll(async () => {
  useServerClock(undefined)
  await app?.close()
  await h?.close()
}, 60_000)

const made: Record<string, Json> = {}

describe('an order to a supplier', () => {
  it('is dated and numbered by the day of the company that buys', async () => {
    made.pakistan = (await order(ids.pakistan, ids.siteA)).order
    made.italy = (await order(ids.italy, ids.siteB)).order
    expect(made.pakistan).toMatchObject({ number: 'PO-2026-0001', orderDate: '2026-01-01' })
    expect(made.italy).toMatchObject({ number: 'PO-2025-0001', orderDate: '2025-12-31' })
  })

  it('"today or later" is that company’s today', async () => {
    expect((await order(ids.pakistan, ids.siteA, { requestedDate: '2025-12-31' }, 400)).error.issues.map((issue: Json) => issue.path)).toEqual(['body/requestedDate'])
    await order(ids.italy, ids.siteB, { requestedDate: '2025-12-31' })
  })

  it('goods wanted on 31 December are late in Karachi, and not yet in Italy', async () => {
    for (const name of ['pakistan', 'italy'] as const) {
      const { order: withLine } = await call('POST', `/purchasing/orders/${made[name]!.id}/lines`, { version: made[name]!.version, itemId: ids.protector, quantity: '24', needDate: '2026-01-20' }, 201)
      made[name] = withLine
      await force(`UPDATE "PurchaseOrderLine" SET "needDate" = '2025-12-31' WHERE "purchaseOrderId" = $1`, [withLine.id])
      await force(`UPDATE "PurchaseOrder" SET status = 'SENT', "sentAt" = $2, version = version + 1 WHERE id = $1`, [withLine.id, clock.at])
    }
    const { lines } = await call('GET', '/purchasing/expected')
    const mine = lines.filter((line: Json) => JSON.stringify(line).includes(made.pakistan!.id) || JSON.stringify(line).includes(made.italy!.id))
    expect(Object.fromEntries(mine.map((line: Json) => [line.companyId, [line.state, line.daysLate]]))).toEqual({ [ids.pakistan]: ['LATE', 1], [ids.italy]: ['THIS_WEEK', 0] })
    expect((await call('GET', `/purchasing/expected?companyId=${ids.pakistan}`)).today).toBe('2026-01-01')
    expect((await call('GET', `/purchasing/expected?companyId=${ids.italy}`)).today).toBe('2025-12-31')
    const late = await call('GET', '/purchasing/orders?due=LATE')
    expect(late.orders.map((row: Json) => row.id)).toEqual([made.pakistan!.id])
  })
})

describe('goods that arrive', () => {
  it('are numbered in the year of their company, and "today" asks each company for its own day', async () => {
    for (const [name, number] of [['pakistan', 'GR-2026-0001'], ['italy', 'GR-2025-0001']] as const) {
      const [line] = await admin(`SELECT id FROM "PurchaseOrderLine" WHERE "purchaseOrderId" = $1`, [made[name]!.id])
      const { receipt } = await call('POST', '/inventory/receipts', { purchaseOrderId: made[name]!.id, lines: [{ purchaseOrderLineId: line!.id, lots: [{ quantity: '24' }] }] }, 201)
      expect(receipt.number).toBe(number)
    }
    const { receipts } = await call('GET', `/inventory/receipts?f=${encodeURIComponent('received:today')}`)
    expect(receipts.map((row: Json) => row.number).sort()).toEqual(['GR-2025-0001', 'GR-2026-0001'])
  })

  it('a move may be dated on 1 January at the plant in Pakistan, not yet in Italy', async () => {
    const at = async (siteId: string) => {
      const { today, problem } = await call('GET', `/inventory/posting/check?siteId=${siteId}&day=2026-01-01`)
      return { today, held: problem !== null }
    }
    expect(await at(ids.siteA)).toEqual({ today: '2026-01-01', held: false })
    expect(await at(ids.siteB)).toEqual({ today: '2025-12-31', held: true })
  })
})
