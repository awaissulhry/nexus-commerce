import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { expect } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../../packages/factory-db/seed/_core'
import { seed as seedAndon } from '../../../../../../../packages/factory-db/seed/andon'
import { seed as seedNumbering } from '../../../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduction } from '../../../../../../../packages/factory-db/seed/production'
import { seed as seedReasons } from '../../../../../../../packages/factory-db/seed/reasons'
import { seed as seedOrdersDepth } from '../../../../../../../packages/factory-db/seed/sales-orders-depth'
import { seedUuid } from '../../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../../env'
/**
 * The world of the warehouse phone's database tests: two tenants of the seeds, a zip counted without lots that SEED-WO-0001 needs, a rack, and
 * two phones of the site, each its person's own (the first person is signed in). The test fixes its clock on 16 Nov 2026 before it opens
 * this. Every name and number is made up.
 */

export const NS = 'warehouse-phone'
const idOf = (key: string) => seedUuid(NS, key)
export const A = {
  tenant: idOf('tenant'), companyA: idOf('company:A'), companyB: idOf('company:B'), siteA1: idOf('site:A1'), siteB1: idOf('site:B1'), brand: idOf('party:P1'),
  lining: idOf('product:item:lining'), leather: idOf('product:item:leather'), hide2: idOf('inventory:hide:H2'), bin: idOf('inventory:location:A1-STORE-01'), hold: idOf('inventory:location:A1-QUA'),
  workOrder: idOf('production:work-order:WO-0001'), supplier: idOf('party:P2'), protector: idOf('product:item:protector'), leatherBLK: idOf('product:item-colour:leather:BLK'), liningGRY: idOf('product:item-colour:lining:GRY'), dock: idOf('inventory:location:A1-RCV'), tablet: idOf('device:A1:cutting'), tabletB: idOf('device:B1:cutting'), operator: idOf('worker:A1:operator'), lead: idOf('worker:A1:lead'),
}
const OTHER = 'warehouse-other'
export const ZIP = newId()
export const RACK = newId()
export const PHONE = newId()
export const PHONE_2 = newId()
export const PHONE_SESSION = newId()

const FLOOR: Permission[] = ['floor.work', 'inventory.issue', 'inventory.transfer', 'inventory.receive', 'inventory.locations.view', 'inventory.counts.scan', 'shipping.pack', 'production.scan']
const floor = (over: Partial<{ tenant: string; site: string; company: string; device: string; actor: string; permissions: Permission[] }> = {}): SessionContext => ({
  audience: 'floor', tenantId: over.tenant ?? A.tenant, actorId: over.actor ?? A.operator, siteId: over.site ?? A.siteA1, deviceId: over.device ?? PHONE,
  grants: [{ permissions: over.permissions ?? FLOOR, companies: [over.company ?? A.companyA], sites: [over.site ?? A.siteA1], parties: 'all' }],
})
export type Json = Record<string, any>
const SESSIONS: Record<string, SessionContext> = {
  phone: floor(),
  second: floor({ device: PHONE_2, actor: A.lead }),
  tablet: floor({ device: A.tablet }),
  /** A phone whose person may print labels too. */
  printing: floor({ permissions: [...FLOOR, 'print.view', 'print.labels'] }),
  sewer: floor({ permissions: ['floor.work', 'production.scan'] }),
  otherSite: floor({ site: A.siteB1, company: A.companyB, device: A.tabletB, actor: idOf('worker:B1:operator') }),
  otherTenant: floor({ tenant: seedUuid(OTHER, 'tenant'), site: seedUuid(OTHER, 'site:A1'), company: seedUuid(OTHER, 'company:A'), device: seedUuid(OTHER, 'device:A1:cutting'), actor: seedUuid(OTHER, 'worker:A1:operator') }),
  office: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [{ permissions: ['inventory.stock.view', 'inventory.adjust', 'inventory.issue', 'inventory.transfer', 'inventory.locations.view'], companies: 'all', sites: 'all', parties: 'all' }] },
  /** An office person who may also settle what was wrong with a delivery. */
  settler: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [{ permissions: ['inventory.stock.view', 'inventory.receive', 'inventory.discrepancies.manage', 'inventory.adjust', 'inventory.issue', 'inventory.transfer', 'inventory.locations.view'], companies: 'all', sites: 'all', parties: 'all' }] },
}

/** `customers`: with the orders whose customer gives material of its own. */
export async function warehouseWorld(label: string, more: { readonly customers?: boolean } = {}) {
  const db: MigratedDatabase = await migratedDatabase(label)
  const database: FactoryDatabase = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
  for (const namespace of [NS, OTHER]) {
    await seedCore({ db: database, namespace })
    await seedProduction({ db: database, namespace })
    await seedNumbering({ db: database, namespace })
    await seedReasons({ db: database, namespace })
    await seedAndon({ db: database, namespace })
    if (more.customers) await seedOrdersDepth({ db: database, namespace })
  }
  await admin(`INSERT INTO "Item" SELECT (jsonb_populate_record(NULL::"Item", to_jsonb(i) || jsonb_build_object('id', $1::text, 'code', 'SEED-ZIP-60', 'name', 'Seed zip black, 60 cm', 'kind', 'TRIM', 'tracking', 'NONE', 'baseUom', 'PCS', 'purchaseUom', 'PCS', 'purchaseFactor', '1', 'consumptionUom', 'PCS', 'consumptionFactor', '1', 'standardCost', '1.2'))).* FROM "Item" i WHERE i.id = $2`, [ZIP, A.lining])
  await admin(`INSERT INTO "Location" (id, "tenantId", "companyId", "siteId", code, name, kind) VALUES ($1, $2, $3, $4, 'A3-2', 'rack A', 'BIN')`, [RACK, A.tenant, A.companyA, A.siteA1])
  const line = newId()
  const client = db.admin
  await client.query('BEGIN')
  await client.query(`SET LOCAL session_replication_role = replica`)
  await client.query(
    `INSERT INTO "BomLine" SELECT (jsonb_populate_record(NULL::"BomLine", to_jsonb(b) || jsonb_build_object('id', $1::text, 'seq', 90, 'itemId', $2::text, 'itemColourId', NULL, 'qty', '3', 'uom', 'PCS', 'wastagePct', '0', 'colourDependent', false, 'sizeDependent', false, 'placement', 'Front'))).* FROM "BomLine" b WHERE b.id = (SELECT "bomLineId" FROM "WorkOrderMaterial" WHERE "workOrderId" = $3 AND "itemId" = $4 LIMIT 1)`,
    [line, ZIP, A.workOrder, A.lining],
  )
  await client.query(
    `INSERT INTO "WorkOrderMaterial" SELECT (jsonb_populate_record(NULL::"WorkOrderMaterial", to_jsonb(m) || jsonb_build_object('id', gen_random_uuid()::text, 'bomLineId', $1::text, 'itemId', $2::text, 'itemColourId', NULL, 'quantity', (3 * s.quantity)::text, 'baseQuantity', (3 * s.quantity)::text, 'uom', 'PCS'))).* FROM "WorkOrderMaterial" m JOIN "WorkOrderSize" s ON s.id = m."workOrderSizeId" WHERE m."workOrderId" = $3 AND m."itemId" = $4`,
    [line, ZIP, A.workOrder, A.lining],
  )
  // Two phones of the site, each its person's own; the first person is signed in on theirs.
  for (const [phone, worker] of [[PHONE, A.operator], [PHONE_2, A.lead]] as const) {
    await client.query(`INSERT INTO "Device" SELECT (jsonb_populate_record(NULL::"Device", to_jsonb(d) || jsonb_build_object('id', $1::text, 'name', $1::text, 'mode', 'PHONE', 'stationId', NULL, 'lineId', NULL, 'currentSessionId', NULL, 'personalWorkerId', $2::text, 'tokenHash', $3::text))).* FROM "Device" d WHERE d.id = $4`, [phone, worker, randomBytes(32).toString('hex'), A.tablet])
  }
  await client.query(`INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt") VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $7::timestamptz + interval '1 hour', $7::timestamptz + interval '8 hours')`, [PHONE_SESSION, A.tenant, A.siteA1, PHONE, A.operator, randomBytes(32).toString('hex'), '2026-11-16T09:00:00.000Z'])
  await client.query(`UPDATE "Device" SET "currentSessionId" = $1 WHERE id = $2`, [PHONE_SESSION, PHONE])
  await client.query('COMMIT')
  const app: FastifyInstance = await buildApp({ environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET }, { database, routesRoot: fileURLToPath(new URL('../../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) })
  const run = randomBytes(4).toString('hex')
  let keys = 0
  const call = (session: string, method: 'GET' | 'POST' | 'DELETE', url: string, payload?: unknown, key = `wp-${run}-${++keys}`) => app.inject({ method, url, headers: { 'x-test-session': session, 'idempotency-key': key }, ...(payload === undefined ? {} : { payload: payload as object }) })
  async function ok(session: string, method: 'GET' | 'POST' | 'DELETE', url: string, payload?: unknown, status = method === 'POST' ? 201 : 200, key?: string): Promise<Json> {
    const response = await call(session, method, url, payload, key)
    expect(response.statusCode, response.body).toBe(status)
    return response.json() as Json
  }
  const home = (session = 'phone') => ok(session, 'GET', '/inventory/warehouse-phone')
  const rowOf = (answer: Json): Json | undefined => (answer.give?.rows as Json[] | undefined)?.find((row) => row.workOrderId === A.workOrder)
  const adjust = (locationId: string, quantity: string, over: Json = {}) => ok('office', 'POST', '/inventory/adjustments', { siteId: A.siteA1, itemId: ZIP, locationId, direction: 'IN', quantity, note: 'Made-up stock.', ...over })
  const missingZips = (answer: Json) => (rowOf(answer)?.missing as Json[]).find((entry) => entry.itemId === ZIP)
  const session = async (): Promise<Json> => (await admin('SELECT "departmentId"::text AS d, "stationId"::text AS s, "atWarehouse" AS w FROM "FloorSession" WHERE id = $1', [PHONE_SESSION]))[0]!

  let orders = 0
  /** A confirmed purchase order of the site to the seeds' supplier, wanted on a day. */
  const makeOrder = async (lines: readonly { readonly itemId: string; readonly colourId?: string | null; readonly quantity: string; readonly uom: string; readonly estimatedHides?: number; readonly crVi?: boolean }[], day = '2026-11-16'): Promise<{ id: string; number: string; lines: string[] }> => {
    const id = newId()
    const number = `T-PO-${run}-${++orders}`
    await admin(`INSERT INTO "PurchaseOrder" (id, "tenantId", "companyId", "siteId", number, "partyId", "orderDate", "createdById") VALUES ($1, $2, $3, $4, $5, $6, '2026-11-01', $7)`, [id, A.tenant, A.companyA, A.siteA1, number, A.supplier, newId()])
    const ids: string[] = []
    for (const [index, line] of lines.entries()) {
      const lineId = newId()
      ids.push(lineId)
      await admin(
        `INSERT INTO "PurchaseOrderLine" (id, "tenantId", "purchaseOrderId", "partyId", "siteId", seq, "itemId", "itemColourId", quantity, uom, "baseQuantity", "unitPrice", "netAmount", "needDate", "estimatedHides", "requiresCrViTest")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::"Uom", $9, 1, round($9::numeric * 100)::int, $11, $12, $13)`,
        [lineId, A.tenant, id, A.supplier, A.siteA1, (index + 1) * 10, line.itemId, line.colourId ?? null, line.quantity, line.uom, day, line.estimatedHides ?? null, line.crVi ?? false],
      )
    }
    const net = lines.reduce((sum, line) => sum + Math.round(Number(line.quantity) * 100), 0)
    await admin(`UPDATE "PurchaseOrder" SET status = 'SENT', "sentAt" = '2026-11-02', "sentById" = $2, "netAmount" = $3, version = 2 WHERE id = $1`, [id, newId(), net])
    await admin(`UPDATE "PurchaseOrder" SET status = 'CONFIRMED', "confirmedAt" = '2026-11-03', "confirmedVia" = 'OFFICE', version = 3 WHERE id = $1`, [id])
    return { id, number, lines: ids }
  }
  const close = async () => {
    await app.close()
    await database.close()
    await db.close()
  }
  return { admin, run, call, ok, home, rowOf, adjust, missingZips, session, makeOrder, close, nextKey: () => `${run}-${++keys}` }
}
export type WarehouseWorld = Awaited<ReturnType<typeof warehouseWorld>>
