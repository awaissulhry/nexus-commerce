import type { FactoryDatabase } from '@nexus/factory-db'
import type { PutRecord } from '@nexus/factory-db/seed-proto'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Log } from '../../../core/queue'
import type { Clock } from '../../../core/time'
import { activeTenants, asSystem } from '../../../platform/outbox/system'
import { KEEPER_ORDER_STATES } from './facts'
import { runBrandKeeperNightly, type KeeperNightlyRun } from './keeper'

/**
 * owr-b-52 — the data pack's orders get their production state the app's own way. The pack writes rows only, so no outbox event
 * reaches the keeper, and a pack order would have no BrandOrderProduction row (no stage on the portal's "Where your order is" and My
 * production) until the 00:35 night. This runs the night's rule ONCE for the pack's sales orders (`records`: the pack's rows, from
 * runProto). Never every order: on the base seed alone the night changes 4 of its hand-written rows and tells 8 events about them
 * (measured 2026-12-03), which the pack may never do (its rule 9).
 *
 * Videos 2026-12-20 (PR-6): and every order in production that has NO row yet. The base seed writes rows only too, so its orders in
 * production without a hand-written row (SEED-SO-0004, seed/sales-pricing.ts; SEED-SO-W39-02, seed/sales-orders-depth.ts) waited for
 * the night — and a copy with no scheduler never has one: the portal offered "Mark urgent" on SEED-SO-W39-02 and answered "try again
 * in a moment" for ever (production/brand/urgency.ts markInCommand: NOT_KEPT; the office's set-back and lock the same). In the app
 * every order gets its row a moment after the keeper reads its `sales_order.created` / `status_changed`. Making a missing row changes
 * no row that was there (rule 9 holds: the pack only adds); an order that has its row is left alone unless it is the pack's.
 */
export async function keepProtoOrders(database: FactoryDatabase, log: Log, records: readonly PutRecord[], clock?: Clock): Promise<KeeperNightlyRun & { readonly packOrders: number; readonly withoutRow: number }> {
  const packOrders = records.filter((record) => record.table === 'SalesOrder').map((record) => record.id)
  const withoutRow = (await ordersWithoutRow(database)).filter((id) => !packOrders.includes(id))
  const run = await runBrandKeeperNightly({ database, log, onlyOrders: [...packOrders, ...withoutRow], ...(clock ? { clock } : {}) })
  return { ...run, packOrders: packOrders.length, withoutRow: withoutRow.length }
}

/** Every order in production (the keeper's states) of every active tenant that has no BrandOrderProduction row yet. */
export async function ordersWithoutRow(database: FactoryDatabase): Promise<string[]> {
  const requestId = `proto-keep-${newId()}`
  const ids: string[] = []
  for (const tenantId of await activeTenants(database)) {
    const rows = await asSystem(database, tenantId, requestId, (client) =>
      client.salesOrder.findMany({ where: { status: { in: [...KEEPER_ORDER_STATES] }, brandProductions: { none: {} } }, select: { id: true }, orderBy: { id: 'asc' } }),
    )
    ids.push(...rows.map((row) => row.id))
  }
  return ids
}
