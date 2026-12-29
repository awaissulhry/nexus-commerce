import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { periodOfMonth } from '@nexus/factory-domain/accounting/periods'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedCosts } from '../../../../../packages/factory-db/seed/cost-actuals'
import { seed as seedNumbering } from '../../../../../packages/factory-db/seed/numbering'
import { seed as seedPrivacy } from '../../../../../packages/factory-db/seed/privacy'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../core/app'
import { callerFor } from '../../core/command'
import { SYSTEM_ACTOR_ID, testAuthenticator, type SessionContext } from '../../core/context'
import { useServerClock } from '../../core/time'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { readBridgeFacts } from './journals/facts'
import { COMPANY_SELECT } from './store'
// This file fixes its clock on a night of its own, so it runs the seeds as written (seed-calendar).
await vi.hoisted(async () => (await import('@nexus/factory-db/testing')).seedsAsWritten())

/**
 * One group that keeps its books on two clocks, over the end of a year, on the local stack: company A in Pakistan, company B in Italy, with the same
 * lining in both stores. One moment is enough: KARACHI_NIGHT, 1 January 01:30 in Karachi and still 31 December 21:30 in Italy.
 *
 *   - a stock move without a date belongs to the day it is at its own company: not in Pakistan's year end, in Italy's
 *   - the stock of the group "at the end of 31 December" is each company's own end of that day, added up
 *   - a cost of goods posted that night stands in January's journal in Pakistan; the same row, were the company in Italy, in December's
 *   - December is over in Pakistan that night; in Italy it is not
 *   - material given out that night still becomes a cost after December is closed for good: dated then, with why
 * Every figure is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/accounting/company-day`.
 */

vi.setConfig({ testTimeout: 90_000 })

type Json = Record<string, any>
const NS = 'books-company-day'
const id = (name: string) => seedUuid(NS, name)
const tenant = id('tenant')
const PAKISTAN = id('company:A')
const ITALY = id('company:B')
const LINING = id('product:item:lining')
const GREY = id('product:item-colour:lining:GRY')
const KARACHI_NIGHT = new Date('2026-12-31T20:30:00.000Z')

const role = templateOf('owner')!
const OWNER: SessionContext = { audience: 'office', tenantId: tenant, actorId: newId(), grants: [{ permissions: [...role.permissions, ...role.grains.map((grain) => `money.${grain}`)] as Permission[], companies: 'all', sites: 'all', parties: 'all' }] }

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let now = KARACHI_NIGHT
let serial = 0
const run = randomBytes(4).toString('hex')
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]

async function call(method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const answer = await app.inject({ method, url, headers: { 'x-test-session': 'owner', ...(method === 'GET' ? {} : { 'idempotency-key': `day-${run}-${++serial}` }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
  expect(answer.statusCode, `${method} ${url} ${answer.body}`).toBe(status)
  return answer.json() as Json
}
const valueOn = async (day: string, companyId?: string): Promise<number> => (await call('GET', `/costing/valuation?asOf=${day}&category=MATERIALS${companyId ? `&companyId=${companyId}` : ''}`)).value
const found = (site: string, location: string, lotId: string, quantity: string) =>
  call('POST', '/inventory/adjustments', { siteId: id(site), itemId: LINING, itemColourId: GREY, lotId, locationId: id(location), direction: 'IN', quantity, uom: 'M', note: 'Found at the count of the last night', unitCost: '3.1' }, 201)

beforeAll(async () => {
  db = await migratedDatabase('books_company_day')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 16 } })
  await seedCore({ db: database, namespace: NS })
  await seedNumbering({ db: database, namespace: NS })
  await seedPrivacy({ db: database, namespace: NS })
  await seedCosts({ db: database, namespace: NS })
  await admin(`UPDATE "Company" SET timezone = 'Asia/Karachi' WHERE id = $1`, [PAKISTAN])
  await admin(`UPDATE "Site" SET timezone = 'Asia/Karachi' WHERE "companyId" = $1`, [PAKISTAN])
  // The lining is bought by both; Italy has a roll of its own, still empty.
  await admin(`UPDATE "Item" SET "companyId" = NULL WHERE id = $1`, [LINING])
  await admin(
    `INSERT INTO "Lot" (id, "tenantId", "companyId", "siteId", "itemId", "itemColourId", code, "receivedAt", "qualityStatus", "qualityDecidedAt", "createdAt", "updatedAt")
     VALUES ($1, $2, $3, $4, $5, $6, 'SEED-LOT-LIN-B1', '2026-12-01', 'RELEASED', '2026-12-01', '2026-12-01', '2026-12-01')`,
    [id('test:lot:B'), tenant, ITALY, id('site:B1'), LINING, GREY],
  )
  useServerClock({ now: () => now })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, clock: { now: () => now }, routesRoot: fileURLToPath(new URL('../..', import.meta.url)), authenticate: testAuthenticator((request) => (request.headers['x-test-session'] === 'owner' ? OWNER : null)) },
  )
}, 240_000)

afterAll(async () => {
  useServerClock(undefined)
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('the stock at the end of the year', () => {
  it('counts a move without a date on the day of its own company, alone and in the sum of the group', async () => {
    const before = { pakistan: await valueOn('2026-12-31', PAKISTAN), italy: await valueOn('2026-12-31', ITALY), group: await valueOn('2026-12-31') }
    expect(before.group).toBe(before.pakistan + before.italy)
    await found('site:A1', 'inventory:location:A1-STORE-01', id('inventory:lot:LIN-01'), '10')
    await found('site:B1', 'inventory:location:B1-STORE', id('test:lot:B'), '20')
    // 10 m × 3.10 came after midnight in Karachi; 20 m × 3.10 before midnight in Italy: the same moment.
    expect(await valueOn('2026-12-31', PAKISTAN)).toBe(before.pakistan)
    expect(await valueOn('2027-01-01', PAKISTAN)).toBe(before.pakistan + 3_100)
    expect(await valueOn('2026-12-31', ITALY)).toBe(before.italy + 6_200)
    expect(await valueOn('2026-12-31')).toBe(before.group + 6_200)
    expect(await valueOn('2027-01-01')).toBe(before.group + 6_200 + 3_100)
  })
})

describe('the journal of the month', () => {
  it('holds a cost of goods in the month it was posted in at its company', async () => {
    const [cost] = await admin<{ id: string }>(`SELECT id FROM "CostOfSalesEntry" WHERE "companyId" = $1 AND "reversalOfId" IS NULL ORDER BY id LIMIT 1`, [PAKISTAN])
    // What was posted stays as it is: only this test may move the seed's own row to the night it is about.
    await admin(`SET session_replication_role = replica`)
    await admin(`UPDATE "CostOfSalesEntry" SET "postedAt" = $2 WHERE id = $1`, [cost!.id, KARACHI_NIGHT])
    await admin(`SET session_replication_role = DEFAULT`)
    const system = callerFor(database, { audience: 'system', tenantId: tenant, actorId: SYSTEM_ACTOR_ID, grants: [], requestId: newId() })
    const dayIn = async (month: string): Promise<string | null> =>
      system.withClient(async (client) => {
        const company = await client.company.findUniqueOrThrow({ where: { id: PAKISTAN }, select: COMPANY_SELECT })
        const { costFigures } = await readBridgeFacts(client, company, periodOfMonth(month), ['COST_OF_SALES'], { invoiceIds: [], supplierInvoiceIds: [], partyCodes: [] })
        return costFigures!.find((row) => row.id === cost!.id)?.day ?? null
      })
    expect([await dayIn('2026-12'), await dayIn('2027-01')]).toEqual([null, '2027-01-01'])
    await admin(`UPDATE "Company" SET timezone = 'Europe/Rome' WHERE id = $1`, [PAKISTAN])
    expect([await dayIn('2026-12'), await dayIn('2027-01')]).toEqual(['2026-12-31', null])
    await admin(`UPDATE "Company" SET timezone = 'Asia/Karachi' WHERE id = $1`, [PAKISTAN])
  })
})

describe('the end of a month', () => {
  it('comes when its last day ends at the company', async () => {
    const over = async (companyId: string): Promise<boolean> => (await call('GET', `/accounting/periods/2026-12?companyId=${companyId}`)).ended
    expect([await over(PAKISTAN), await over(ITALY)]).toEqual([true, false])
    now = new Date('2026-12-31T23:00:00.000Z') // midnight in Italy
    expect(await over(ITALY)).toBe(true)
    now = KARACHI_NIGHT
  })
})

// The last one: a month that is closed stays closed.
describe('a cost of the first hours of a month', () => {
  it('is written when the month before is closed for good: dated now, with why, never refused', async () => {
    const workOrder = id('production:work-order:WO-0001')
    const LOT = id('inventory:lot:LIN-01')
    const give = (quantity: string, why: string, more: Json = {}) => ({ lotId: LOT, quantity, uom: 'M', overIssueReason: why, ...more })
    // December is closed, but not for good: that hour is January in Pakistan, so nobody is asked for a reason.
    await admin(
      `INSERT INTO "PeriodLock" (id, "tenantId", "companyId", "periodStart", "periodEnd", level, status, "lockedAt", "lockedById") VALUES ($1, $2, $3, '2026-12-01', '2026-12-31', 'SOFT', 'LOCKED', '2026-12-31T20:00:00Z', $4)`,
      [newId(), tenant, PAKISTAN, OWNER.actorId],
    )
    // Lining for the jackets, given out at 01:30 on 1 January in Karachi: 31 December in Italy.
    const issued = await call('POST', `/inventory/picking/work-orders/${workOrder}/issue`, give('2', 'For the second lining'), 201)
    await admin(`UPDATE "PeriodLock" SET level = 'HARD' WHERE "companyId" = $1 AND "periodStart" = '2026-12-01'`, [PAKISTAN])
    now = new Date('2027-01-20T08:00:00.000Z')
    await call('POST', `/costing/work-orders/${workOrder}/post`, {}, 201)
    const entries = await admin<{ occurredAt: Date; reason: string | null }>(`SELECT "occurredAt", reason FROM "WorkOrderCostEntry" WHERE "stockMoveId" = $1`, [issued.issue.moves[0].id])
    expect(entries).toHaveLength(1)
    expect(entries[0]!.occurredAt.toISOString()).toBe(now.toISOString())
    expect(entries[0]!.reason).toContain('Dated 2027-01-20: 2027-01-01 (2026-12-31 in Italy) is in the locked period 2026-12-01 to 2026-12-31.')
    // A stock move of that hour is refused in words, not by the database; with a day of its own it goes in.
    const late = await app.inject({ method: 'POST', url: `/inventory/picking/work-orders/${workOrder}/issue`, headers: { 'x-test-session': 'owner', 'idempotency-key': `day-${run}-late` }, payload: give('1', 'Written down late', { occurredAt: KARACHI_NIGHT.toISOString() }) })
    expect([late.statusCode, late.body.includes('in Italy) is not posted')], late.body).toEqual([409, true])
  })
})
