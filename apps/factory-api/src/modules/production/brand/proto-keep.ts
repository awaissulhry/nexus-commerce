import type { FactoryDatabase } from '@nexus/factory-db'
import type { PutRecord } from '@nexus/factory-db/seed-proto'
import type { Log } from '../../../core/queue'
import type { Clock } from '../../../core/time'
import { runBrandKeeperNightly, type KeeperNightlyRun } from './keeper'

/**
 * owr-b-52 — the data pack's orders get their production state the app's own way. The pack writes rows only, so no outbox event
 * reaches the keeper, and a pack order would have no BrandOrderProduction row (no stage on the portal's "Where your order is" and My
 * production) until the 00:35 night. This runs the night's rule ONCE for the pack's sales orders ONLY (`records`: the pack's rows, from
 * runProto). Never every order: on the base seed alone the night changes 4 of its hand-written rows and tells 8 events about them
 * (measured 2026-12-03), which the pack may never do (its rule 9).
 */
export async function keepProtoOrders(database: FactoryDatabase, log: Log, records: readonly PutRecord[], clock?: Clock): Promise<KeeperNightlyRun & { readonly packOrders: number }> {
  const onlyOrders = records.filter((record) => record.table === 'SalesOrder').map((record) => record.id)
  const run = await runBrandKeeperNightly({ database, log, onlyOrders, ...(clock ? { clock } : {}) })
  return { ...run, packOrders: onlyOrders.length }
}
