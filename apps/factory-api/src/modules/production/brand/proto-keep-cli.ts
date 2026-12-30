import { openFactoryDatabase } from '@nexus/factory-db'
import { runProto } from '@nexus/factory-db/seed-proto'
import { assertTestDatabaseUrl, readWorktree, worktreeDatabaseNames } from '@nexus/factory-db/test-database'
import { loadFactoryEnv } from '../../../env'
import type { Log } from '../../../core/queue'
import { keepProtoOrders } from './proto-keep'

/**
 * `npm run seed:proto-keep -w @nexus/factory-api` (owr-b-52) — the LAST step of every pack apply: `seed:proto` (factory-db), then
 * `seed:proto-files`, then this. It keeps the pack's sales orders — and every order in production with no row yet, the base seed's
 * too (PR-6) — by the brand keeper's nightly rule (proto-keep.ts): their BrandOrderProduction rows are made, and the keeper's own
 * events are written to the outbox — `brand_production.stage_reached` and `brand_production.health_changed`. Where a worker runs (a
 * test server), these become the portal notices of the order's party (the bell, and e-mail as each portal person chose), exactly as
 * the 00:35 night would send them.
 *
 * It finds the pack's orders the pack's own way: it runs the pack again, which on an applied pack FINDS every row and writes
 * nothing (the pack's second-run rule, counts.ts --second-run). Run it after seed:proto; on a database without the pack it writes
 * the pack first, exactly as seed:proto. Both guards: FACTORY_ENV local / test (as seed:proto-files) and the seed's own database
 * names (as seed:proto).
 */

function endHere(message: string): never {
  console.error(`seed:proto-keep: ${message}`)
  process.exit(1)
}

const env = (() => {
  try {
    return loadFactoryEnv()
  } catch (error) {
    return endHere((error as Error).message)
  }
})()
if (env.FACTORY_ENV !== 'local' && env.FACTORY_ENV !== 'test') endHere(`FACTORY_ENV=${env.FACTORY_ENV}: the data pack is for a local test server only.`)
try {
  assertTestDatabaseUrl(env.FACTORY_DATABASE_URL, worktreeDatabaseNames(readWorktree(process.cwd())))
} catch (error) {
  endHere((error as Error).message)
}

const log: Log = {
  info: (fields, message) => console.log(`seed:proto-keep: ${message} ${JSON.stringify(fields)}`),
  warn: (fields, message) => console.warn(`seed:proto-keep: ${message} ${JSON.stringify(fields)}`),
  error: (fields, message) => console.error(`seed:proto-keep: ${message} ${JSON.stringify({ ...fields, err: fields.err instanceof Error ? fields.err.message : fields.err })}`),
}

const database = await openFactoryDatabase({ connectionString: env.FACTORY_DATABASE_URL, pool: { max: 2 } })
try {
  const { records } = await runProto(database)
  const run = await keepProtoOrders(database, log, records)
  console.log(`seed:proto-keep: ${run.packOrders} pack order(s), ${run.withoutRow} other order(s) in production with no row; ${run.orders} in production kept, ${run.changed} changed, ${run.failed} failed`)
  if (run.failed > 0) process.exitCode = 1
} catch (error) {
  console.error(`seed:proto-keep: ${(error as Error).message}`)
  process.exitCode = 1
} finally {
  await database.close()
}
process.exit(process.exitCode ?? 0)
