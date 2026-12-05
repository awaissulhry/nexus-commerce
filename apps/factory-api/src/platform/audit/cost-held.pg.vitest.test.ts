import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import { fixedClock } from '@nexus/factory-domain/core/time'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { markMoney } from '@nexus/factory-domain/money/marked'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { buildApp } from '../../core/app'
import { callerFor, COMMAND_SETTINGS, runCommand } from '../../core/command'
import { testAuthenticator, type RequestContext, type SessionContext } from '../../core/context'
import { COST_HELD_ACTIONS, COST_HELD_RECORDS } from './cost-held'

/**
 * owr-b-81 (the lead's wall check, 12-05): THAT a cost or a rate changed is cost information. Before, GET /audit needed only audit.read,
 * and Sales (audit.read, no cost grain) read every cost row — the action, an other cost's name, who and when (amounts masked); only the
 * customer's prices were held (B-CP-025). Now three kinds of row are read only with the cost grain, through every audit door (GET /audit,
 * a record's history, the search, one entry, an entry's siblings, the deletes count): a cost record's row (whatever wrote it), a costing
 * action's row (whatever record it names), another area's cost action. Each kind is written so only ITS rule can hold it. A material's
 * other history stays readable. Real role templates, the app's real routes.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
const tenant = newId()
const company = newId()
const user = newId()
const AT = '2026-11-21T09:00:00.000Z'
const WINDOW = 'from=2026-11-21T00:00:00.000Z&to=2026-11-22T00:00:00.000Z'
/** An action no cost rule names (not `costing.…`, not a cost action, not a delete): only the record rule can hold its row. */
const PLAIN = 'sites.rename'

/** Rule 1, the records: one row per cost record type, written by a plain action. */
const RECORD_OF = Object.fromEntries(COST_HELD_RECORDS.map((type) => [type, newId()])) as Record<string, string>
/** Rule 2, the costing area: its actions on records that are not costs (as keep.ts, the work-order and landed-cost posts write them). */
const COSTING_ROWS = [
  { action: 'costing.keepCost', recordType: 'Style', recordId: newId() },
  { action: 'costing.postWorkOrderCosts', recordType: 'WorkOrder', recordId: newId() },
  { action: 'costing.removeLandedCost', recordType: 'Shipment', recordId: newId() }, // a delete: the deletes view
] as const
/** Rule 3, other areas' cost actions: on a material (Item) and a nonconformity, whose other rows stay readable. */
const materialId = newId()
const ncrId = newId()

/** The rows' ids, by a key. */
const ids: Record<string, string> = {}

const grant = (permissions: Grant['permissions']): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
/** A role template's office grants (its permissions and its grains), over every company and customer. */
const as = (role: string): SessionContext => {
  const template = templateOf(role)!
  return { audience: 'office', tenantId: tenant, actorId: user, grants: [grant([...template.permissions, ...template.grains.map((grain) => grainPermission(grain) as Permission)])] }
}
const SESSIONS: Record<string, SessionContext> = {}
/** Audit readers without the cost grain (the role templates that hold audit.read without it; a plain audit reader). */
const WITHOUT = ['sales', 'production_manager', 'read_only', 'admin', 'plain-reader'] as const
/** With it: the Owner, Finance, Buyer, and a plain audit reader named with the cost grain. */
const WITH = ['owner', 'finance', 'buyer', 'cost-reader'] as const

const get = (session: string, url: string) => app.inject({ method: 'GET', url, headers: { 'x-test-session': session } })
type Entry = { id: string; recordType: string; recordId: string; action: string; after: Record<string, unknown> | null }
const entriesOf = async (session: string, url: string): Promise<Entry[]> => {
  const response = await get(session, url)
  expect(response.statusCode, `${session} ${url}: ${response.body}`).toBe(200)
  return (response.json() as { entries: Entry[] }).entries
}

/** One command; each `rows` entry is one audit row it writes (the same request id). */
async function write(action: string, rows: readonly { recordType: string; recordId: string; after: Record<string, unknown> }[]) {
  const context: RequestContext = { audience: 'office', tenantId: tenant, actorId: user, grants: [], requestId: newId() }
  await runCommand(callerFor(database, context), { name: action as 'sites.rename', input: { at: AT } }, async ({ audit }) => {
    for (const row of rows) audit({ ...row, companyId: company, before: null })
    return null
  }, { ...COMMAND_SETTINGS, clock: fixedClock(AT) })
}
async function idOf(recordType: string, recordId: string, action: string): Promise<string> {
  const found = await db.admin.query(`SELECT id FROM "AuditLog" WHERE "recordType" = $1 AND "recordId" = $2 AND action = $3`, [recordType, recordId, action])
  expect(found.rows, `${recordType} ${action}`).toHaveLength(1)
  return (found.rows[0] as { id: string }).id
}

beforeAll(async () => {
  db = await migratedDatabase('audit_cost_held')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  for (const role of ['sales', 'production_manager', 'read_only', 'admin', 'owner', 'finance', 'buyer']) SESSIONS[role] = as(role)
  SESSIONS['plain-reader'] = { audience: 'office', tenantId: tenant, actorId: user, grants: [grant(['audit.read'])] }
  SESSIONS['cost-reader'] = { audience: 'office', tenantId: tenant, actorId: user, grants: [grant(['audit.read', grainPermission('cost') as Permission])] }
  // The roles this test reads as: these hold audit.read and no cost grain; Owner, Finance, Buyer hold both.
  for (const role of ['sales', 'production_manager', 'read_only', 'admin']) {
    expect(templateOf(role)!.permissions, role).toContain('audit.read')
    expect(templateOf(role)!.grains, role).not.toContain('cost')
  }
  for (const role of ['owner', 'finance', 'buyer']) expect(templateOf(role)!.grains, role).toContain('cost')

  for (const type of COST_HELD_RECORDS) {
    await write(PLAIN, [{ recordType: type, recordId: RECORD_OF[type]!, after: { name: `Thread ${type}`, amount: markMoney('cost', '12.50') } }])
    ids[type] = await idOf(type, RECORD_OF[type]!, PLAIN)
  }
  for (const row of COSTING_ROWS) {
    await write(row.action, [{ recordType: row.recordType, recordId: row.recordId, after: { name: 'kept' } }])
    ids[row.action] = await idOf(row.recordType, row.recordId, row.action)
  }
  await write('product.materials.setStandardCost', [{ recordType: 'Item', recordId: materialId, after: { standardCost: markMoney('cost', '4.20'), currency: 'EUR' } }])
  await write('product.materials.update', [{ recordType: 'Item', recordId: materialId, after: { name: 'Calf black' } }])
  ids.itemCost = await idOf('Item', materialId, 'product.materials.setStandardCost')
  ids.itemRename = await idOf('Item', materialId, 'product.materials.update')
  for (const action of COST_HELD_ACTIONS.filter((name) => name.startsWith('quality.'))) {
    await write(action, [{ recordType: 'Ncr', recordId: ncrId, after: { kind: 'SCRAP_VALUE', amount: markMoney('cost', '9.00') } }])
    ids[action] = await idOf('Ncr', ncrId, action)
  }
  await write('quality.updateNcr', [{ recordType: 'Ncr', recordId: ncrId, after: { title: 'Loose stitch' } }])
  ids.ncrPlain = await idOf('Ncr', ncrId, 'quality.updateNcr')
  // One plain request that wrote a plain record and a cost record: the cost row is a sibling of the plain one.
  const siteId = newId()
  await write(PLAIN, [{ recordType: 'Site', recordId: siteId, after: { name: 'Cutting' } }, { recordType: 'CostSheet', recordId: newId(), after: { name: 'applied' } }])
  ids.site = await idOf('Site', siteId, PLAIN)
  ids.siblingCost = ((await db.admin.query(`SELECT b.id FROM "AuditLog" a JOIN "AuditLog" b ON b."requestId" = a."requestId" AND b.id <> a.id WHERE a.id = $1`, [ids.site])).rows[0] as { id: string }).id

  app = await buildApp(
    // Many reads by one person in a minute (every door × every reader × every row): the limit raised, as tasks-batch.pg does.
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET, rateLimit: { max: 10_000, timeWindowMs: 60_000 } },
    {
      database,
      routesRoot: fileURLToPath(new URL('../..', import.meta.url)),
      authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null),
    },
  )
}, 120_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
})

/** Every door for one row: hidden from every reader without the cost grain, shown to every reader with it. */
async function heldEverywhere(recordType: string, recordId: string, id: string) {
  for (const session of WITHOUT) {
    expect((await entriesOf(session, `/audit?${WINDOW}&limit=200`)).map((entry) => entry.id), session).not.toContain(id)
    expect((await entriesOf(session, `/audit?recordType=${recordType}&recordId=${recordId}`)).map((entry) => entry.id), session).not.toContain(id)
    expect((await entriesOf(session, `/audit/${recordType}/${recordId}`)).map((entry) => entry.id), session).not.toContain(id)
    expect((await entriesOf(session, `/audit/search?recordType=${recordType}&limit=50`)).map((entry) => entry.id), session).not.toContain(id)
    expect((await get(session, `/audit/entries/${id}`)).statusCode, session).toBe(404)
  }
  for (const session of WITH) {
    expect((await entriesOf(session, `/audit?${WINDOW}&limit=200`)).map((entry) => entry.id), session).toContain(id)
    expect((await entriesOf(session, `/audit/${recordType}/${recordId}`)).map((entry) => entry.id), session).toContain(id)
    expect((await entriesOf(session, `/audit/search?recordType=${recordType}&limit=50`)).map((entry) => entry.id), session).toContain(id)
    expect((await get(session, `/audit/entries/${id}`)).statusCode, session).toBe(200)
  }
}

describe('owr-b-81: cost rows in the audit read need the cost grain', () => {
  it.each(COST_HELD_RECORDS)('record %s (written by a plain action): held from every reader without the cost grain, at every door', async (type) => {
    await heldEverywhere(type, RECORD_OF[type]!, ids[type]!)
    const [entry] = (await entriesOf('owner', `/audit/${type}/${RECORD_OF[type]}`)).filter((row) => row.id === ids[type])
    expect(entry!.after).toMatchObject({ name: `Thread ${type}`, amount: '12.50' })
  })

  it.each(COSTING_ROWS.map((row) => [row.action, row.recordType, row.recordId] as const))('costing action %s on a %s: held at every door', async (action, recordType, recordId) => {
    await heldEverywhere(recordType, recordId, ids[action]!)
  })

  it("a material: THAT its standard cost was set is held; its other history stays readable for every audit reader", async () => {
    await heldEverywhere('Item', materialId, ids.itemCost!)
    for (const session of WITHOUT) {
      expect((await entriesOf(session, `/audit/Item/${materialId}`)).map((entry) => entry.id), session).toEqual([ids.itemRename])
      expect((await get(session, `/audit/entries/${ids.itemRename}`)).statusCode, session).toBe(200)
    }
  })

  it("a nonconformity: its cost lines are held; its other history stays readable", async () => {
    for (const action of COST_HELD_ACTIONS.filter((name) => name.startsWith('quality.'))) await heldEverywhere('Ncr', ncrId, ids[action]!)
    for (const session of WITHOUT) expect((await entriesOf(session, `/audit/Ncr/${ncrId}`)).map((entry) => entry.id), session).toEqual([ids.ncrPlain])
  })

  it("one entry's siblings leave out a cost row for a reader without the grain", async () => {
    const siblingsOf = async (session: string) => {
      const response = await get(session, `/audit/entries/${ids.site}`)
      expect(response.statusCode, session).toBe(200)
      return (response.json() as { siblings: { id: string }[] }).siblings.map((sibling) => sibling.id)
    }
    for (const session of WITHOUT) expect(await siblingsOf(session), session).toEqual([])
    for (const session of WITH) expect(await siblingsOf(session), session).toEqual([ids.siblingCost])
  })

  it('the deletes view does not count a cost removal for a reader without the grain', async () => {
    const deletes = async (session: string) => ((await get(session, `/audit?${WINDOW}&withCounts=true`)).json() as { counts: { deletes: number } }).counts.deletes
    expect(await deletes('sales')).toBe(0)
    expect(await deletes('owner')).toBe(2) // costing.removeLandedCost, quality.removeNcrCostLine
  })
})
