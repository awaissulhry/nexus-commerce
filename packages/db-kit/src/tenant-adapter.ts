import { AsyncLocalStorage } from 'node:async_hooks'
import { PrismaPg } from '@prisma/adapter-pg'
import type { SqlDriverAdapterFactory } from '@prisma/client/runtime/client'
import type { Pool } from 'pg'
import { makeScope, scopeStatement, TenantScopeError, type Scope, type ScopeDefinition, type ScopeValues } from './scope'
import { checkStatement } from './sql-guard'

/**
 * The fail-closed tenant adapter for Prisma 7 + `pg`: around a `PrismaPg`, every statement runs inside a transaction that
 * first enters the scope (the role and every setting, in ONE statement with bound values). Ported from Commerce's
 * `WorkspacePg` (packages/database/workspace-adapter.ts), made generic and stricter:
 *   - the scope is checked when the adapter is made; a missing required value throws, there is no fallback scope;
 *   - every statement passes `checkStatement` (sql-guard.ts) first, Prisma's own statements included;
 *   - a statement outside a transaction gets its own: BEGIN, the scope, the statement, COMMIT (Commerce's "off switch"
 *     path; its one-round-trip batch on pg internals is not ported);
 *   - inside a transaction, the bare COMMIT or ROLLBACK that Prisma's engine sends ends it, and the adapter then
 *     refuses any further statement on it (a raw COMMIT cannot leave later statements running unscoped);
 *   - `executeScript` (migrations) is refused: DDL never runs through a scoped adapter.
 *
 * One client must never serve two scopes, because Prisma batches some reads of one client into one statement. So:
 *   - `TenantPg`: the scope is FIXED per adapter. Make one PrismaClient per scope on it.
 *   - `SharedTenantPg`: one adapter under one shared query ENGINE; each call into the engine says its scope
 *     (`runInScope`). It is only for a caller that keeps one client, with its own batching, per scope in front of that
 *     engine (factory-db's shared-engine.ts). A call without a scope is refused, and so is a statement on a transaction
 *     that another scope opened.
 * Both wrap a `PrismaPg` instead of extending it, so no unscoped method of the pg adapter (a shadow database, the raw
 * pool) is reachable through them.
 */

type Adapter = Awaited<ReturnType<SqlDriverAdapterFactory['connect']>>
type Transaction = Awaited<ReturnType<Adapter['startTransaction']>>
type Query = Parameters<Adapter['queryRaw']>[0]
type Isolation = Parameters<Adapter['startTransaction']>[0]
type PrismaPgOptions = ConstructorParameters<typeof PrismaPg>[1]

const TEXT = { scalarType: 'string', dbType: 'TEXT', arity: 'scalar' } as const

/** What a call into the adapter says: its scope, which pool its connection comes from, and whether it may only read. */
interface ScopedCall {
  readonly scope: Scope
  readonly pool: number
  readonly readOnly: boolean
}

async function enterScope(tx: Transaction, { scope, readOnly }: ScopedCall): Promise<void> {
  const { sql, values } = scopeStatement(scope, readOnly)
  await tx.queryRaw({ sql, args: values, argTypes: values.map(() => TEXT) })
}

/**
 * Ends a transaction after a failure: ROLLBACK, then hand the connection back (Prisma's own order). A failure here is
 * swallowed so the caller rethrows the error that matters (a refused scope, a policy violation), not the cleanup's.
 */
async function abandon(tx: Transaction): Promise<void> {
  try {
    await tx.executeRaw({ sql: 'ROLLBACK', args: [], argTypes: [] })
  } catch {
    // The connection is broken or the transaction is gone; either way the scope ended with it.
  } finally {
    await tx.rollback().catch(() => {})
  }
}

/**
 * A transaction whose statements are guarded and which refuses everything once COMMIT or ROLLBACK went through. Its connection is
 * given back once only: a second time it could be somebody else's already.
 * `scopeNow` says in which scope the caller of a statement works: only the scope that opened the transaction may run
 * statements on it or commit it. Its ROLLBACK is always let through (Prisma sends it from its time limit, too).
 */
function guardedTransaction(tx: Transaction, scope: Scope, scopeNow: () => Scope): Transaction {
  let ended: 'commit' | 'rollback' | null = null
  let given: Promise<void> | null = null
  const giveBack = (end: () => Promise<void>): Promise<void> => (given ??= end())
  const own = (): void => {
    if (scopeNow() !== scope) throw new TenantScopeError('scope_mismatch', 'This transaction belongs to another scope; no statement may run on it.')
  }
  const open = (): void => {
    if (ended === 'rollback') throw new TenantScopeError('rolled_back', 'This transaction already ended (it was rolled back); no statement may run on it.')
    if (ended) throw new TenantScopeError('scope_closed', 'This transaction already ended; no statement may run on it.')
  }
  const run =
    <R>(method: 'queryRaw' | 'executeRaw') =>
    async (query: Query): Promise<R> => {
      open()
      const kind = checkStatement(query.sql)
      if (kind !== 'rollback') own()
      if (kind !== 'query') ended = kind
      return (await tx[method](query)) as R
    }
  const savepoint = (method: 'createSavepoint' | 'rollbackToSavepoint' | 'releaseSavepoint') => {
    const inner = tx[method]
    if (inner === undefined) return undefined
    return async (name: string): Promise<void> => {
      open()
      own()
      await inner.call(tx, name)
    }
  }
  const guarded: Transaction = {
    provider: tx.provider,
    adapterName: tx.adapterName,
    options: tx.options,
    queryRaw: run('queryRaw'),
    executeRaw: run('executeRaw'),
    commit: () => giveBack(() => tx.commit()),
    rollback: () => giveBack(() => tx.rollback()),
  }
  for (const method of ['createSavepoint', 'rollbackToSavepoint', 'releaseSavepoint'] as const) {
    const wrapped = savepoint(method)
    if (wrapped) guarded[method] = wrapped
  }
  return guarded
}

/** pg's pool says it in words only. */
const noPlaceInTime = (error: unknown): boolean => error instanceof Error && error.message === 'timeout exceeded when trying to connect'

/** A transaction on a connection of this pool. */
async function begin(from: Adapter, isolation?: Isolation): Promise<Transaction> {
  try {
    return await from.startTransaction(isolation)
  } catch (error) {
    throw noPlaceInTime(error) ? new TenantScopeError('no_connection', 'No database connection became free in time.') : error
  }
}

/**
 * The pg adapter behind the scope: `callNow` (the scope, and which of the pools) is read once, as the call arrives, and holds for
 * that call's whole transaction. `pools`: the first is the usual one.
 */
async function connectScoped(pools: readonly PrismaPg[], callNow: () => ScopedCall): Promise<Adapter> {
  const inners = await Promise.all(pools.map((pg) => pg.connect()))
  const inner = inners[0]!

  const startTransaction = async (isolation?: Isolation): Promise<Transaction> => {
    const call = callNow()
    const tx = await begin(inners[call.pool]!, isolation)
    try {
      await enterScope(tx, call)
    } catch (error) {
      await abandon(tx)
      throw error
    }
    return guardedTransaction(tx, call.scope, () => callNow().scope)
  }

  const standalone =
    <R>(method: 'queryRaw' | 'executeRaw') =>
    async (query: Query): Promise<R> => {
      const call = callNow()
      const from = inners[call.pool]!
      // Refuse before a connection is taken. COMMIT or ROLLBACK outside a transaction has nothing to end.
      if (checkStatement(query.sql) !== 'query') {
        throw new TenantScopeError('statement_refused', 'Statement refused by the tenant scope: transaction control outside a transaction.')
      }
      const tx = await begin(from)
      let result: R
      try {
        await enterScope(tx, call)
        result = (await tx[method](query)) as R
        await tx.executeRaw({ sql: 'COMMIT', args: [], argTypes: [] })
      } catch (error) {
        await abandon(tx)
        throw error
      }
      await tx.commit()
      return result
    }

  const adapter: Adapter = {
    provider: inner.provider,
    adapterName: inner.adapterName,
    queryRaw: standalone('queryRaw'),
    executeRaw: standalone('executeRaw'),
    startTransaction,
    executeScript: async () => {
      throw new TenantScopeError('scope_closed', 'A scoped adapter does not run scripts; migrations use the owner login.')
    },
    dispose: async () => {
      await Promise.all(inners.map((one) => one.dispose()))
    },
  }
  const info = inner.getConnectionInfo?.bind(inner)
  if (info) adapter.getConnectionInfo = info
  return adapter
}

export class TenantPg<K extends string = string> implements SqlDriverAdapterFactory {
  readonly provider = 'postgres' as const
  readonly adapterName: string
  /** The checked, frozen scope every statement of this adapter runs in. */
  readonly scope: Scope
  private readonly pg: PrismaPg

  constructor(pool: Pool, definition: ScopeDefinition<K>, values: ScopeValues<K>, options?: PrismaPgOptions) {
    // Check first: a bad scope never reaches the pool.
    this.scope = makeScope(definition, values)
    this.pg = new PrismaPg(pool, options)
    this.adapterName = this.pg.adapterName
  }

  connect(): Promise<Adapter> {
    const call: ScopedCall = { scope: this.scope, pool: 0, readOnly: false }
    return connectScoped([this.pg], () => call)
  }
}

/** Where a call's connection comes from: the usual pool, or the inner lane; there the database may refuse every write. */
export type Lane = 'main' | 'inner' | 'inner-read'

export class SharedTenantPg implements SqlDriverAdapterFactory {
  readonly provider = 'postgres' as const
  readonly adapterName: string
  private readonly pools: readonly PrismaPg[]
  private readonly calls = new AsyncLocalStorage<ScopedCall>()

  /**
   * `innerLane`: a second, small pool for calls made from inside an open transaction (`lane`). A caller that holds a
   * connection of the first pool then never waits for another one of the same pool.
   */
  constructor(pool: Pool, innerLane?: Pool, options?: PrismaPgOptions) {
    this.pools = [pool, ...(innerLane ? [innerLane] : [])].map((one) => new PrismaPg(one, options))
    this.adapterName = this.pools[0]!.adapterName
  }

  /**
   * Runs ONE call into the engine in this scope: every statement and transaction that call starts carries it, however many
   * other calls run at the same time. Pass a scope made by `makeScope`, the same object for every call of one client.
   */
  runInScope<T>(scope: Scope, call: () => T, lane: Lane = 'main'): T {
    return this.calls.run({ scope, pool: lane !== 'main' && this.pools.length > 1 ? 1 : 0, readOnly: lane === 'inner-read' }, call)
  }

  connect(): Promise<Adapter> {
    return connectScoped(this.pools, () => {
      const call = this.calls.getStore()
      if (!call) throw new TenantScopeError('scope_required', 'A database scope is required: no query runs without one.')
      return call
    })
  }
}
