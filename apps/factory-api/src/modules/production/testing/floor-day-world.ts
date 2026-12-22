import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAndon } from '../../../../../../packages/factory-db/seed/andon'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduct } from '../../../../../../packages/factory-db/seed/product'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'

/**
 * One day on the floor of a made-up factory, for the tests of what a worker and a team leader read on their phones: the seeds up to the
 * line's signals (site A1, team L1-A of the line, work order WO-0001 with its order), a worker's phone, the leader's phone, the app's real
 * routes and real logins. Every name is made up. A test adds its own sessions, teams and baskets.
 */

export type Json = Record<string, any>

export interface FloorDay {
  readonly h: Harness
  readonly app: FastifyInstance
  readonly ids: {
    readonly tenant: string
    readonly companyA: string
    readonly siteA1: string
    readonly operator: string
    readonly lead: string
    readonly teamA: string
    readonly wo1: string
    readonly bundle1: string
    readonly cut: string
    readonly phone: string
    readonly leadPhone: string
    readonly orderId: string
    readonly partyId: string
  }
  readonly sessions: Record<string, SessionContext>
  readonly floorAt: (deviceId: string, actorId: string, permissions: readonly Permission[], siteId?: string) => SessionContext
  readonly office: (permissions: readonly Permission[], limits?: Partial<Pick<Grant, 'parties' | 'sites'>>, actorId?: string) => SessionContext
  readonly admin: <T = Json>(sql: string, values?: unknown[]) => Promise<T[]>
  /** The owner, with every trigger off for one statement (a fact only time or another module reaches). */
  readonly replica: (sql: string, values?: unknown[]) => Promise<void>
  readonly call: (session: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown, key?: string) => Promise<{ readonly statusCode: number; readonly body: string; json(): any }>
  readonly ok: (session: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown, status?: number) => Promise<Json>
  /** A made-up basket of WO-0001's first cell (2 garments), waiting at its first step. */
  readonly basket: () => Promise<{ readonly id: string; readonly code: string }>
  readonly close: () => Promise<void>
}

export const WORKER_RIGHTS: readonly Permission[] = ['floor.work', 'production.scan']
export const LEAD_RIGHTS: readonly Permission[] = ['floor.work', 'floor.lead', 'production.scan', 'production.scan.behalf', 'production.dispatch.manage', 'production.baskets.move']

export async function startFloorDay(ns: string): Promise<FloorDay> {
  const idOf = (key: string) => seedUuid(ns, key)
  const run = randomBytes(4).toString('hex')
  const ids = {
    tenant: idOf('tenant'),
    companyA: idOf('company:A'),
    siteA1: idOf('site:A1'),
    operator: idOf('worker:A1:operator'),
    lead: idOf('worker:A1:lead'),
    teamA: idOf('people:team:A1:L1-A'),
    wo1: idOf('production:work-order:WO-0001'),
    bundle1: idOf('production:bundle:WO-0001:1'),
    cut: idOf('production:WO-0001:operation:10'),
    phone: newId(),
    leadPhone: newId(),
  }
  const h = await startHarness(ns.replace(/-/g, '_'))
  const admin: FloorDay['admin'] = async (sql, values = []) => (await h.db.admin.query(sql, values)).rows
  const replica: FloorDay['replica'] = async (sql, values = []) => {
    await h.db.admin.query('BEGIN')
    try {
      await h.db.admin.query("SET LOCAL session_replication_role = 'replica'")
      await h.db.admin.query(sql, values)
      await h.db.admin.query('COMMIT')
    } catch (error) {
      await h.db.admin.query('ROLLBACK')
      throw error
    }
  }
  for (const seed of [seedCore, seedReasons, seedProduct, seedAndon, seedNumbering]) await seed({ db: h.database, namespace: ns })
  await h.database.withScope({ audience: 'office', tenantId: ids.tenant, actorId: newId() }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }))
  for (const [id, workerId, name] of [[ids.phone, ids.operator, 'Operator phone'], [ids.leadPhone, ids.lead, 'Leader phone']] as const)
    await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'PHONE', $5, $6, 'HANDHELD', 'ACTIVE', now())`, [id, ids.tenant, ids.companyA, ids.siteA1, workerId, name])
  const [order] = await admin<{ id: string; partyId: string }>(`SELECT o.id::text AS id, o."partyId"::text AS "partyId" FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" JOIN "SalesOrder" o ON o.id = l."orderId" WHERE b.id = $1`, [ids.bundle1])
  if (!order) throw new Error("WO-0001's cell names its order line (seed/production.ts)")

  const floorAt: FloorDay['floorAt'] = (deviceId, actorId, permissions, siteId = ids.siteA1) => ({ audience: 'floor', tenantId: ids.tenant, actorId, siteId, deviceId, grants: [{ permissions: [...permissions], companies: [ids.companyA], sites: [siteId], parties: 'all' }] })
  const office: FloorDay['office'] = (permissions, limits = {}, actorId = newId()) => ({ audience: 'office', tenantId: ids.tenant, actorId, grants: [{ permissions: [...permissions], companies: 'all', sites: limits.sites ?? 'all', parties: limits.parties ?? 'all' }] })
  const sessions: Record<string, SessionContext> = { worker: floorAt(ids.phone, ids.operator, WORKER_RIGHTS), lead: floorAt(ids.leadPhone, ids.lead, LEAD_RIGHTS) }
  const app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => sessions[String(request.headers['x-test-session'])] ?? null) },
  )
  let keys = 0
  const call: FloorDay['call'] = async (session, method, url, payload, key = `${ns}-${run}-${++keys}`) =>
    app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': key }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
  const ok: FloorDay['ok'] = async (session, method, url, payload, status = 200) => {
    const response = await call(session, method, url, payload)
    if (response.statusCode !== status) throw new Error(`${method} ${url} answered ${response.statusCode}, not ${status}: ${response.body}`)
    return response.json()
  }
  let baskets = 0
  const basket: FloorDay['basket'] = async () => {
    const id = newId()
    const code = `FLOOR-BN-${++baskets}-${run}`.toUpperCase()
    await admin(`INSERT INTO "Bundle" (id, "tenantId", "siteId", "workOrderId", "workOrderSizeId", code, quantity, "createdAt", "updatedAt") SELECT $1, "tenantId", "siteId", "workOrderId", "workOrderSizeId", $2, 2, now(), now() FROM "Bundle" WHERE id = $3`, [id, code, ids.bundle1])
    return { id, code }
  }
  return {
    h,
    app,
    ids: { ...ids, orderId: order.id, partyId: order.partyId },
    sessions,
    floorAt,
    office,
    admin,
    replica,
    call,
    ok,
    basket,
    close: async () => {
      await app.close()
      await h.close()
    },
  }
}
