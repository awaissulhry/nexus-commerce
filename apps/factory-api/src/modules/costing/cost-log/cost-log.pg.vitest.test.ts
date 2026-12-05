import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedCostSheets } from '../../../../../../packages/factory-db/seed/cost-sheets'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'

/**
 * owr-s5-f5 (PRODUCTS row 11; design prototype cost.js:84 + :88, cost.js:11 "NO LOOPHOLE") — GET /costing/styles/:styleId/cost-log on a
 * throwaway PostgreSQL 17 database from the migrations (the runtime login: row-level security is real), the core and cost-sheets seeds
 * (SEED-JKT-01: P1's own label, every company's style; company A's versions 1 and 2 kept by the seed owner; tenant-wide rates and
 * settings). The audit rows of the changes are written by hand.
 *   - the WALL: costing.view without the cost grain reads no line (`{}`); no costing.view → 403; another customer's person → 404
 *   - each kind of line: a material's price, a standard cost kept, an other cost added and taken out (its row is gone), a department's
 *     cost of one minute, the planned efficiency of one save as ONE line, the overhead; newest first, the newest five
 *   - the rates of another company never show for a style the page costs for company A
 * Every name is made up. Run with `node scripts/factory/run-pg-tests.mjs cost-log`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const NS = 'owr-s5-f5-cost-log'
const id = (key: string) => seedUuid(NS, key)
const tenant = id('tenant')
const companyA = id('company:A')
const companyB = id('company:B')
const P3 = id('party:P3')
const jacket = id('product:style:JKT-01')
const leather = id('product:item:leather')
const owner = id('actor')
const removedCost = newId()
const rateA = newId()
const rateB = newId()

const grantOf = (permissions: readonly string[], scope: Partial<Grant> = {}): Grant => ({ permissions: permissions as Permission[], companies: 'all', sites: 'all', parties: 'all', ...scope })
const SESSIONS: Record<string, SessionContext> = {
  // The owner reads costs (costing.view + the cost grain); the screen works in company A.
  otto: { audience: 'office', tenantId: tenant, actorId: owner, companyId: companyA, grants: [grantOf(['costing.view', 'money.cost', 'money.price', 'money.margin'])] },
  // costing.view WITHOUT the cost grain (the production manager's, sales'): no line, not that one exists.
  noGrain: { audience: 'office', tenantId: tenant, actorId: newId(), companyId: companyA, grants: [grantOf(['costing.view', 'money.price'])] },
  // The cost grain without costing.view: the route refuses.
  noView: { audience: 'office', tenantId: tenant, actorId: newId(), companyId: companyA, grants: [grantOf(['product.styles.view', 'money.cost'])] },
  // Another customer's products only (the brand wall: P1's own label is not theirs).
  otherCustomer: { audience: 'office', tenantId: tenant, actorId: newId(), companyId: companyA, grants: [grantOf(['costing.view', 'money.cost'], { parties: [P3] })] },
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const get = (session: string) => app.inject({ method: 'GET', url: `/costing/styles/${jacket}/cost-log`, headers: { 'x-test-session': session } })
const linesOf = async (session = 'otto'): Promise<Json[]> => {
  const response = await get(session)
  expect(response.statusCode, response.body).toBe(200)
  return (response.json() as Json).lines
}
const cost = (value: string | null) => ({ $money: 'cost', value })

async function audit(at: string, action: string, recordType: string, recordId: string, extra: { companyId?: string | null; before?: object | null; after?: object | null } = {}): Promise<void> {
  const rowId = newId()
  await admin(
    `INSERT INTO "AuditLog" (id, "tenantId", "companyId", at, audience, "actorId", action, "recordType", "recordId", before, after, "requestId")
     VALUES ($1, $2, $3, $4, 'OFFICE', $5, $6, $7, $8, $9, $10, $11)`,
    [rowId, tenant, extra.companyId === undefined ? companyA : extra.companyId, at, owner, action, recordType, recordId, extra.before === undefined ? null : JSON.stringify(extra.before), extra.after === undefined ? null : JSON.stringify(extra.after), `req-${rowId}`],
  )
}

let leatherName = ''
let cutting: { id: string; name: string } | null = null

beforeAll(async () => {
  db = await migratedDatabase('owr_s5_f5_cost_log') // at most 20 characters
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: NS })
  await seedCostSheets({ db: database, namespace: NS })
  leatherName = (await admin<{ name: string }>('SELECT name FROM "Item" WHERE id = $1', [leather]))[0]!.name
  cutting = (await admin<{ id: string; name: string }>(`SELECT id, name FROM "Department" WHERE "tenantId" = $1 AND "workCentreKind" = 'CUTTING' ORDER BY number LIMIT 1`, [tenant]))[0] ?? null
  // Company A's own rate of the cutting department, and company B's (planted past the guards: only their audit rows matter here).
  await admin(
    `BEGIN; SET LOCAL session_replication_role = replica;
     INSERT INTO "LabourRate" (id, "tenantId", "companyId", "workCentreKind", "departmentId", "costPerMinute", currency, "plannedEfficiencyPct", "validFrom", "createdAt", "updatedAt")
       VALUES ('${rateA}', '${tenant}', '${companyA}', 'CUTTING', ${cutting ? `'${cutting.id}'` : 'NULL'}, 0.5, 'EUR', 100, '2026-01-01', now(), now()),
              ('${rateB}', '${tenant}', '${companyB}', 'CUTTING', NULL, 0.7, 'EUR', 100, '2026-01-01', now(), now());
     COMMIT;`,
  )
  // A material's price on the jacket's material list; an other cost added and then taken out (its row is gone, as the API leaves it).
  await audit('2026-11-20T08:00:00.000Z', 'product.materials.setStandardCost', 'Item', leather, { companyId: null, before: { standardCost: cost('3.2'), currency: 'EUR' }, after: { standardCost: cost('3.5'), currency: 'EUR' } })
  await audit('2026-11-21T08:00:00.000Z', 'costing.addOtherCost', 'StyleOtherCost', removedCost, { after: { styleId: jacket, name: 'Freight to the port', category: 'FREIGHT', amount: cost('16') } })
  await audit('2026-11-22T08:00:00.000Z', 'costing.removeOtherCost', 'StyleOtherCost', removedCost, { before: { name: 'Freight to the port', category: 'FREIGHT', amount: cost('16') } })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 300_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('the wall (cost.js:11 "NO LOOPHOLE")', () => {
  it('costing.view without the cost grain reads NO line — not that one exists (`{}`), never an amount or a name', async () => {
    const response = await get('noGrain')
    expect(response.statusCode, response.body).toBe(200)
    expect(response.json()).toEqual({})
    expect(response.body).not.toContain('Freight')
    expect(response.body).not.toContain('3.5')
  })

  it('no costing.view → 403; another customer\'s person → not found (as an unknown product)', async () => {
    expect((await get('noView')).statusCode).toBe(403)
    expect((await get('otherCustomer')).statusCode).toBe(404)
    expect((await app.inject({ method: 'GET', url: `/costing/styles/${newId()}/cost-log`, headers: { 'x-test-session': 'otto' } })).statusCode).toBe(404)
  })
})

describe('the lines (cost.js:84 + :88)', () => {
  it('a material\'s price, the kept versions (each from the one before), an other cost added and taken out — newest first', async () => {
    const lines = await linesOf()
    expect(lines.map((line) => line.code)).toEqual(['OTHER_COST', 'OTHER_COST', 'MATERIAL_COST', 'STANDARD_COST', 'STANDARD_COST'])
    expect(lines[0]).toMatchObject({ subject: 'Freight to the port', from: '16', to: null, currency: 'EUR', source: 'OFFICE', by: 'Seed Owner' })
    expect(lines[1]).toMatchObject({ subject: 'Freight to the port', from: null, to: '16' })
    expect(lines[2]).toMatchObject({ subject: leatherName, from: '3.2', to: '3.5', currency: 'EUR' })
    const [second, first] = [lines[3]!, lines[4]!]
    expect(first.from).toBeNull()
    expect(first.to).not.toBeNull()
    expect(second.from).toBe(first.to)
    expect(second).toMatchObject({ currency: 'EUR', source: 'OFFICE', by: 'Seed Owner' })
  })

  it('the rates: a department\'s cost of one minute, ONE line for the efficiency of one save, the overhead; the newest five; no other company\'s rate', async () => {
    await audit('2026-11-23T08:00:00.000Z', 'costing.updateRate', 'LabourRate', rateA, { before: { costPerMinute: cost('0.5') }, after: { costPerMinute: cost('0.55') } })
    await audit('2026-11-24T08:00:00.000Z', 'costing.updateRate', 'LabourRate', id('costing:rate:SEWING'), { companyId: null, before: { plannedEfficiencyPct: '80' }, after: { plannedEfficiencyPct: '85' } })
    await audit('2026-11-24T08:00:03.000Z', 'costing.updateRate', 'LabourRate', id('costing:rate:CUTTING'), { companyId: null, before: { plannedEfficiencyPct: '100' }, after: { plannedEfficiencyPct: '85' } })
    await audit('2026-11-25T08:00:00.000Z', 'costing.saveSettings', 'CostingSettings', tenant, { companyId: null, before: { overheadPct: '0' }, after: { overheadPct: '5' } })
    await audit('2026-11-26T08:00:00.000Z', 'costing.updateRate', 'LabourRate', rateB, { companyId: companyB, before: { costPerMinute: cost('0.7') }, after: { costPerMinute: cost('0.9') } })
    const lines = await linesOf()
    expect(lines).toHaveLength(5)
    expect(lines.map((line) => [line.code, line.from, line.to])).toEqual([
      ['OVERHEAD', '0', '5'],
      ['EFFICIENCY', '100', '85'],
      ['RATE', '0.5', '0.55'],
      ['OTHER_COST', '16', null],
      ['OTHER_COST', null, '16'],
    ])
    expect(lines[1]!.currency).toBeNull()
    expect(lines[2]).toMatchObject({ subject: cutting?.name ?? null, currency: 'EUR' })
    expect(JSON.stringify(lines)).not.toContain('0.9')
  })
})
