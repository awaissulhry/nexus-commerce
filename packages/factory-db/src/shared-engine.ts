import { makeScope, SharedTenantPg, TenantScopeError, type ScopeDefinition, type ScopeValues } from '@nexus/db-kit'
import type { Pool } from 'pg'
import { Prisma, PrismaClient } from './generated/prisma/client'
import { getPrismaClientClass } from './generated/prisma/internal/class'

/**
 * One Prisma query engine for every database scope, and a small client of its own for each scope in front of it.
 *
 * Why: a Prisma client decodes the generated parameterization graph (the shape of the schema, no data) into about 165 MB
 * of objects of its own and keeps a query compiler of about 25 MB, so a client per customer filled the server's memory.
 * Both are the same for every scope. What may never be shared is what decides WHOSE rows a query reads:
 *
 *   per scope (never shared)                              shared by all scopes
 *   the client and its batching of reads                  the parameterization graph and the query compiler
 *   the scope: role and settings, one frozen object       the plan cache (keyed by the query's text; plans hold no scope)
 *                                                         the pg pool, as before; the list of open transactions, by random id
 *
 * How the wall holds. Prisma joins reads of ONE client that arrive in the same tick into one statement; every scope has its
 * own client, so only reads of one scope are ever joined. A client reaches the engine only through its own `EngineOfScope`,
 * which runs each call inside `SharedTenantPg.runInScope(scope, …)`; the adapter (db-kit) opens every transaction with that
 * scope's role and settings as its first statement, refuses a call without a scope, and refuses a statement on a
 * transaction another scope opened. The settings are local to the transaction and end with it, as before.
 * shared-engine.pg.vitest.test.ts proves it on real PostgreSQL.
 *
 * This stands on two inner fields of Prisma's client (`_engine`, and `_originalClient`, the client behind its proxy) and on
 * its option `__internal.configOverride`. None is a public promise, so the version is pinned here as well: a new
 * Prisma version refuses to start until someone has read its engine again and moved REVIEWED_PRISMA_VERSION.
 */
export const REVIEWED_PRISMA_VERSION = '7.10.0'

/** What Prisma's client calls on its engine (@prisma/client 7.10, runtime/client.js, class ClientEngine). */
interface Engine {
  start(): Promise<void>
  stop(): Promise<void>
  request(query: unknown, options: unknown): Promise<unknown>
  requestBatch(queries: unknown, options: unknown): Promise<unknown>
  transaction(action: 'start' | 'commit' | 'rollback', headers: unknown, options: unknown): Promise<unknown>
}
const ENGINE_CALLS = ['start', 'stop', 'request', 'requestBatch', 'transaction'] as const

/** The inner fields this file stands on. */
interface ClientInternals {
  _originalClient: { _engine: Engine }
  _engine: Engine
}

/** An empty parameterization graph (no nodes, no roots), for a client whose own engine is never used. */
const EMPTY_GRAPH = { strings: [], graph: 'AAAA' } as const

/** A client's way to the shared engine: every call runs in this scope, and no call can name another one. */
function engineOfScope(engine: Engine, adapter: SharedTenantPg, closed: () => boolean, definition: ScopeDefinition, values: ScopeValues): Engine {
  const scope = makeScope(definition, values)
  let ended = false
  const call = <T>(work: () => Promise<T>): Promise<T> => {
    // Prisma's engine would connect again by itself: a client kept beyond its time must not wake it.
    if (ended || closed()) return Promise.reject(new TenantScopeError('scope_closed', "This scope's database client is closed."))
    return adapter.runInScope(scope, work)
  }
  return {
    start: () => call(() => engine.start()),
    // The shared engine goes on for the other scopes; only this client ends.
    stop: async () => {
      ended = true
    },
    request: (query, options) => call(() => engine.request(query, options)),
    requestBatch: (queries, options) => call(() => engine.requestBatch(queries, options)),
    transaction: (action, headers, options) => call(() => engine.transaction(action, headers, options)),
  }
}

export interface SharedEngine {
  /** A new client for this scope. Nothing it does can run in another scope; `$disconnect` ends it alone. */
  clientFor(definition: ScopeDefinition, values: ScopeValues): PrismaClient
  /** Ends the engine: every open transaction of every scope is rolled back. The pool's owner closes the pool. */
  close(): Promise<void>
}

export function sharedEngine(pool: Pool): SharedEngine {
  if (Prisma.prismaVersion.client !== REVIEWED_PRISMA_VERSION) {
    throw new Error(`factory-db: Prisma ${Prisma.prismaVersion.client} is not the reviewed ${REVIEWED_PRISMA_VERSION}: read packages/factory-db/src/shared-engine.ts first.`)
  }
  const adapter = new SharedTenantPg(pool)
  // Never lent out: it only owns the engine. Its config is the generated one, with the whole graph.
  const owner = new PrismaClient({ adapter })
  const engine = (owner as unknown as ClientInternals)._engine
  for (const name of ENGINE_CALLS) {
    if (typeof engine?.[name] !== 'function') throw new Error(`factory-db: Prisma's engine has no ${name}() any more: read packages/factory-db/src/shared-engine.ts.`)
  }

  // A class of its own: `configOverride` changes the config of the class it is used on, and the owner's must stay whole.
  const ScopeClient = getPrismaClientClass()
  const light = { configOverride: (config: object) => ({ ...config, parameterizationSchema: EMPTY_GRAPH }) }
  // The engine each scope's client makes for itself is replaced before anyone sees it; if a call ever reached it, it would refuse.
  const refuses = {
    provider: adapter.provider,
    adapterName: adapter.adapterName,
    connect: () => Promise.reject(new TenantScopeError('scope_closed', "A scope's client has no connection of its own.")),
  }

  let closed = false
  return {
    clientFor(definition, values) {
      const client = new ScopeClient({ adapter: refuses, __internal: light } as ConstructorParameters<typeof PrismaClient>[0])
      const internals = client as unknown as ClientInternals
      const scoped = engineOfScope(engine, adapter, () => closed, definition, values)
      internals._originalClient._engine = scoped
      if (internals._engine !== scoped) throw new Error("factory-db: Prisma's client did not take the scope's engine: read packages/factory-db/src/shared-engine.ts.")
      return client as PrismaClient
    },
    async close() {
      closed = true
      await owner.$disconnect()
    },
  }
}
