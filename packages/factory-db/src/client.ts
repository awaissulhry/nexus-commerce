import {
  AuditedPool,
  makeScope,
  TenantScopeError,
  type RuntimeRoleAudit,
  type ScopeDefinition,
  type ScopeValues,
} from '@nexus/db-kit'
import type { Pool, PoolClient, PoolConfig } from 'pg'
import type { PrismaClient } from './generated/prisma/client'
import { RUNTIME_ROLES, SCOPE_DEFINITIONS, type Audience } from './roles'
import { sharedEngine, type SharedEngineOptions } from './shared-engine'

/**
 * The factory's database client: one shared pg pool for the runtime login, audited per connection, one shared Prisma
 * engine on top of it, and one small client per scope in front of that (shared-engine.ts), behind db-kit's fail-closed
 * tenant adapter.
 *
 * Why one client per scope: Prisma batches some reads of one client into one statement, so a client that switched
 * scope per query could answer one tenant's read with another's rows. A client is made for a scope the first time it
 * is used and kept; about `clientCapacity` are kept, the least recently used idle ones are dropped. A lease never waits
 * for another CLIENT. It may still wait for a CONNECTION: the pool's are few and shared by every scope. So work inside an open
 * transaction, which holds one, does not take a second one from there: it reads before the transaction, on its own `tx`, or, where
 * it must, on the small inner lane (`besideTransaction`, shared-engine.ts).
 *
 * What it costs (2026-12-22, Prisma 7.10): the engine about 165 MB of heap (ENGINE_HEAP_BOUND_MB), once; each client a fraction
 * of a megabyte and about a millisecond. The cache is keyed by exactly what the database walls read, the role and its
 * settings (tenant; site; party), and never by the actor: every actor of one tenant (site, party) shares one client, which
 * is safe because their statements run with the same role and settings. Two tenants, sites or parties never share one.
 *
 * Use a client only inside the `withScope` callback that lent it.
 */

export type FactoryClient = PrismaClient

/**
 * A database scope. `actorId` names who acts and is required wherever a person or a link acts, but it is not sent to
 * the database and does not choose the client (no policy or guard reads it, see roles.ts).
 */
export type FactoryScope =
  | { readonly audience: 'office'; readonly tenantId: string; readonly actorId: string }
  | { readonly audience: 'floor'; readonly tenantId: string; readonly actorId: string; readonly siteId: string }
  | { readonly audience: 'partner'; readonly tenantId: string; readonly actorId: string; readonly partyId: string }
  | { readonly audience: 'platform' }

/** What the runtime login must look like (db-kit's auditRuntimeRole): checked once per physical connection. */
export const RUNTIME_LOGIN_AUDIT: RuntimeRoleAudit = { roles: RUNTIME_ROLES, inherit: false, setConfigLocked: true }

export interface FactoryDatabaseOptions extends Omit<SharedEngineOptions, 'innerLane'> {
  /** The runtime login's URL (`factory_app`), never the owner's. The caller's env loader checks the host. */
  readonly connectionString: string
  /** Other pg pool settings (size, timeouts). */
  readonly pool?: Omit<PoolConfig, 'connectionString'>
  /** About how many clients are kept, one per role and settings (busy ones always). Default DEFAULT_CLIENT_CAPACITY. */
  readonly clientCapacity?: number
}

/**
 * The most heap the shared engine may take, and each scope's client in front of it, in MB. Measured 2026-12-22: 165 MB for the
 * engine (it grows with the schema: 86 MB in early November), 0.1 MB for a new client, 2.7 MB for one that has used every model
 * there is. client.vitest.test.ts measures both.
 */
export const ENGINE_HEAP_BOUND_MB = 200
export const CLIENT_HEAP_BOUND_MB = 4
/**
 * What the engine's kept query plans may take, in MB (shared-engine.ts, PLAN_CACHE_SIZE). Measured 2026-12-22 with 4,137 different
 * questions to every model: 50 MB together, 3 KB (a count) to 45 KB (a list with six relations) each. A read by id joined with n others is one
 * more plan for each n, and grows with n: ask for a long list with `in`, not one by one.
 */
export const PLAN_CACHE_HEAP_BOUND_MB = 100

/**
 * The default number of clients kept, per process: enough that the people of a busy hour find theirs, and few enough to cost
 * little (64 of at most 4 MB; it could only be 8 while each client had an engine of its own, 165 MB). A scope beyond it is served as well, by a client made again in about a millisecond. What must fit under a process's
 * heap limit is the whole sum, the start of the program + the engine + the clients: apps/factory-api's
 * core/memory-budget.vitest.test.ts measures and holds it.
 */
export const DEFAULT_CLIENT_CAPACITY = 64

export interface FactoryDatabase {
  /** Runs `work` with the client of this scope. The scope is checked first; a missing tenant, site or party throws. */
  withScope<T>(scope: FactoryScope, work: (client: FactoryClient) => Promise<T>): Promise<T>
  /** Closes every client and the pool. */
  close(): Promise<void>
}

/**
 * The inner lane (`besideTransaction`, shared-engine.ts): its connections, beside the pool's own, and how long a statement there may
 * take, and a caller wait for a place. They count in what the database allows: factory-api's core/memory-budget.vitest.test.ts.
 */
export const INNER_LANE_CONNECTIONS = 3
export const INNER_LANE_LIMIT_MS = 5_000

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const UUID_KEYS = new Set(['tenantId', 'siteId', 'partyId'])
/** The audiences whose scope names an actor; the platform scope names none. */
const ACTOR_AUDIENCES: ReadonlySet<Audience> = new Set(['office', 'floor', 'partner'])

/**
 * The scope as db-kit values, checked: only the audience's keys, ids are UUIDs (the policies cast them), an actor
 * wherever one acts. The actor is checked and then left out: it is not a database setting.
 */
function scopeValues(scope: FactoryScope): { audience: Audience; values: ScopeValues } {
  if (scope === null || typeof scope !== 'object' || !Object.hasOwn(SCOPE_DEFINITIONS, scope.audience)) {
    throw new TenantScopeError('scope_required', 'A database scope with an audience (office, floor, partner, platform) is required.')
  }
  const { audience, ...rest } = scope as FactoryScope & Record<string, unknown>
  let values: Record<string, unknown> = rest
  if (ACTOR_AUDIENCES.has(audience)) {
    const { actorId, ...settings } = rest
    if (actorId === undefined || actorId === null || actorId === '') throw new TenantScopeError('scope_required', 'The database scope needs actorId.')
    if (typeof actorId !== 'string') throw new TenantScopeError('scope_invalid', 'Scope value actorId must be a string.')
    values = settings
  }
  for (const [key, value] of Object.entries(values)) {
    if (UUID_KEYS.has(key) && typeof value === 'string' && value !== '' && !UUID.test(value)) {
      throw new TenantScopeError('scope_invalid', `Scope value ${key} must be a UUID.`)
    }
  }
  return { audience, values: values as ScopeValues }
}

/** A scope's definition, values and cache key, checked by makeScope (required values, unknown keys) before anything else. */
function resolveScope(scope: FactoryScope): { definition: ScopeDefinition; values: ScopeValues; key: string } {
  const { audience, values } = scopeValues(scope)
  const definition = SCOPE_DEFINITIONS[audience]
  // The role and every setting its statements carry (TenantPg makes the same scope): exactly what the SQL can read.
  return { definition, values, key: JSON.stringify(makeScope(definition, values)) }
}

/** The key that chooses a scope's client: its role and settings, never the actor. Exported for tests. */
export const clientKey = (scope: FactoryScope): string => resolveScope(scope).key

interface Entry {
  readonly client: FactoryClient
  /** How many callers hold it now; it is dropped only at 0. */
  active: number
}

/** The per-scope cache over an existing pool (the pool's owner closes it). Exported for tests; use openFactoryDatabase. */
export function scopedClients(pool: Pool, clientCapacity = DEFAULT_CLIENT_CAPACITY, options: SharedEngineOptions = {}): FactoryDatabase {
  if (!Number.isInteger(clientCapacity) || clientCapacity < 1) throw new Error('clientCapacity must be a positive integer.')
  const engine = sharedEngine(pool, options)
  const entries = new Map<string, Entry>()
  let closed = false

  function acquire(scope: FactoryScope): Entry {
    const { definition, values, key } = resolveScope(scope)
    if (closed) throw new TenantScopeError('scope_closed', 'The factory database is closed.')
    let entry = entries.get(key)
    // Taken out and put back: the map's order is the order of last use.
    if (entry) entries.delete(key)
    else entry = { client: engine.clientFor(definition, values), active: 0 }
    entry.active++
    entries.set(key, entry)
    trim()
    return entry
  }

  /** Drops idle clients, the longest unused first, down to the capacity. A dropped client holds nothing: no connection, no engine. */
  function trim(): void {
    if (entries.size <= clientCapacity) return
    for (const [key, entry] of entries) {
      if (entry.active === 0) entries.delete(key)
      if (entries.size <= clientCapacity) return
    }
  }

  return {
    async withScope(scope, work) {
      engine.takesConnection()
      const entry = acquire(scope)
      try {
        return await work(entry.client)
      } finally {
        entry.active--
        trim()
      }
    },
    async close() {
      closed = true
      const clients = [...entries.values()].map((entry) => entry.client)
      entries.clear()
      await Promise.allSettled(clients.map((client) => client.$disconnect()))
      await engine.close()
    },
  }
}

/**
 * Opens the factory database: an audited pool for the runtime login and the per-scope clients. The first connection is
 * made and audited here, so an unsafe login (superuser, BYPASSRLS, an owner, a login that inherits a runtime role, an
 * unlocked set_config …) stops the process at boot with every failed check listed.
 */
export async function openFactoryDatabase(options: FactoryDatabaseOptions): Promise<FactoryDatabase> {
  // pg's own time limit gives up on a statement and drops those that wait behind it, a ROLLBACK too: the connection would go back
  // to the pool with its transaction open. PostgreSQL's statement_timeout ends a statement properly.
  if (options.pool?.query_timeout || new URL(options.connectionString).searchParams.has('query_timeout')) {
    throw new Error('factory-db: query_timeout is not allowed for this pool (it can leave a transaction open on a pooled connection). Use statement_timeout.')
  }
  const pool = new AuditedPool({ ...options.pool, connectionString: options.connectionString }, RUNTIME_LOGIN_AUDIT)
  const innerLane = new AuditedPool({ ...options.pool, max: INNER_LANE_CONNECTIONS, statement_timeout: INNER_LANE_LIMIT_MS, idle_in_transaction_session_timeout: INNER_LANE_LIMIT_MS, connectionTimeoutMillis: INNER_LANE_LIMIT_MS, connectionString: options.connectionString }, RUNTIME_LOGIN_AUDIT)
  const connections = [openConnections(pool), openConnections(innerLane)] // fx-9
  try {
    const connection = await pool.connect()
    connection.release()
  } catch (error) {
    await Promise.allSettled([pool.end(), innerLane.end()])
    throw error
  }
  const clients = scopedClients(pool, options.clientCapacity, { ...options, innerLane })
  return {
    withScope: (scope, work) => clients.withScope(scope, work),
    async close() {
      await clients.close()
      await Promise.all([pool.end(), innerLane.end()])
      await Promise.all(connections.map((one) => one.closed())) // fx-9
    },
  }
}

// ---- fx-9 (end check 11-19): close() returns once the pool's connections have closed
/**
 * The connections a pool has open, and a wait until none is. pg-pool's `end()` resolves as soon as no client is lent
 * out: it asks each idle connection to end (pg writes Terminate) and returns at once, before the server has seen it. A
 * database dropped right after — a test file's `DROP DATABASE … WITH (FORCE)` once its database is closed — terminated
 * those connections on their way out; the FATAL 57P01 reached pg-pool's idle-client listener, and the pool, with no Prisma
 * client listening any more, raised it as an unhandled 'error' after every test of the file had passed (GitHub run
 * 44440921192, API PostgreSQL shards 3, 5, 7, 16). A connection counts as closed at its client's 'end': its socket is gone.
 */
function openConnections(pool: Pool): { closed(): Promise<void> } {
  const open = new Set<PoolClient>()
  const waiting: (() => void)[] = []
  pool.on('connect', (client) => {
    open.add(client)
    client.once('end', () => {
      open.delete(client)
      if (open.size === 0) for (const resume of waiting.splice(0)) resume()
    })
  })
  return { closed: () => (open.size === 0 ? Promise.resolve() : new Promise<void>((resolve) => waiting.push(resolve))) }
}
// ---- end fx-9
