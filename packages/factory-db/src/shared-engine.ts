import { AsyncLocalStorage } from 'node:async_hooks'
import { makeScope, SharedTenantPg, TenantScopeError, type Lane, type ScopeDefinition, type ScopeValues } from '@nexus/db-kit'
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
 * Three things all scopes share beside it, and what holds for them:
 *   the connections   Work that holds a connection of the pool never waits for another one of it. A second one asked for inside an open
 *                     transaction (for another scope, or for this scope's client instead of `tx`) comes from a small INNER LANE of its
 *                     own, whose work waits for nobody. It is refused while building and testing, unless the place says
 *                     `besideTransaction` and so means it; on a live server it is served and reported (`insideTransaction`).
 *                     Better: read before the transaction, or on its own `tx`.
 *   the engine's life When its query compiler panics, Prisma stops its engine, and with it every open transaction. Here the engine
 *                     is only retired: the calls and transactions it has go on to their end on it, every new one goes to a new engine.
 *
 *   the same tick     Prisma starts everything one client was asked in a tick together, in the context of whoever asked first. Here each
 *                     part runs in the context of its own requests, and work inside and outside a transaction is never joined
 *                     (`ownContexts`): nobody's lane is somebody else's.
 *
 * This stands on three inner fields of Prisma's client (`_engine`, `_requestHandler.dataloader.options`, and `_originalClient`, the client
 * behind its proxy), on its option `__internal.configOverride` and on the symbol its transactions carry. None is a public promise, so the version is pinned
 * here as well: a new Prisma version refuses to start until someone has read its engine again and moved
 * REVIEWED_PRISMA_VERSION. What is compared is the version written into the GENERATED client. The runtime that is loaded and
 * `@prisma/adapter-pg` have the same exact version in package.json, and `pg` (^8.20.0 there) is held by package-lock.json alone: an
 * update of any of the three is read here too, and shared-engine.pg.vitest.test.ts and shared-fate.pg.vitest.test.ts run against it.
 */
export const REVIEWED_PRISMA_VERSION = '7.10.0'

/**
 * How many query plans the engine keeps (Prisma's default is 1,000 for each client; now there is one engine for everybody). A plan that is
 * not kept is made again, a few milliseconds of the only thread. What they cost in memory: PLAN_CACHE_HEAP_BOUND_MB in client.ts.
 */
const PLAN_CACHE_SIZE = 4_000

/** What Prisma's client calls on its engine (@prisma/client 7.10, runtime/client.js, class ClientEngine). */
interface Engine {
  start(): Promise<void>
  stop(): Promise<void>
  request(query: unknown, options: RequestOptions): Promise<unknown>
  requestBatch(queries: unknown, options: BatchOptions): Promise<unknown>
  transaction(action: 'start' | 'commit' | 'rollback', headers: unknown, options: TransactionOptions): Promise<unknown>
}
/** The transaction a call belongs to; none: the call takes a connection of its own. */
interface RequestOptions {
  readonly interactiveTransaction?: { readonly id: string } | undefined
}
interface BatchOptions {
  readonly transaction?: { readonly kind: 'itx'; readonly options: { readonly id: string } } | { readonly kind: 'batch' } | undefined
}
interface TransactionOptions {
  /** commit, rollback: the transaction. */
  readonly id?: string | undefined
  /** start: the open transaction a savepoint is made in. */
  readonly newTxId?: string | undefined
}
const ENGINE_CALLS = ['start', 'stop', 'request', 'requestBatch', 'transaction'] as const

type Transact = (this: unknown, work: unknown, options?: unknown) => Promise<unknown>
/** How Prisma joins what one client is asked in one tick (class DataLoader): the key of what may be joined, and the two ways to run it. */
interface Loader {
  batchBy(request: object): string | undefined
  singleLoader(request: object): Promise<unknown>
  batchLoader(requests: readonly object[]): Promise<unknown>
}
/** The inner fields this file stands on. */
interface ClientInternals {
  _originalClient: { _engine: Engine; $transaction: Transact; _requestHandler: { dataloader: { options: Loader } } }
  _engine: Engine
}
/** Prisma marks the client of an open transaction with it: `$transaction` on that one is a savepoint on the same connection. */
const IN_TRANSACTION = Symbol.for('prisma.client.transaction.scope_context')

/** An empty parameterization graph (no nodes, no roots), for a client whose own engine is never used. */
const EMPTY_GRAPH = { strings: [], graph: 'AAAA' } as const

/** Something the owner of the server must hear of. Never holds a query or a value. */
export interface DatabaseProblem {
  readonly kind: 'engine_retired' | 'inside_transaction'
  readonly message: string
  /** Where in the code it happened. */
  readonly stack?: string | undefined
}

export interface SharedEngineOptions {
  /** A second connection asked for inside an open transaction without `besideTransaction`, or a third one: refused (the default), or served and reported (a live server). */
  readonly insideTransaction?: 'refuse' | 'report'
  /** The small pool such a connection comes from. Without one (tests), the usual pool. */
  readonly innerLane?: Pool | undefined
  /** Told of every problem; the same place in the code once. Default: a line on standard error, with the problem's `kind` as a logger would write it: one search finds it in every process. */
  readonly report?: (problem: DatabaseProblem) => void
}

/** One Prisma engine and what still runs on it. */
interface Running {
  readonly engine: Engine
  /** Prisma's own stop: rolls back what is open. */
  readonly end: () => Promise<void>
  busy: number
  retired: boolean
}

/** An interactive transaction as its own work sees it. */
interface OpenTransaction {
  running: Running | null
  id: string | null
  open: boolean
  readonly lane: Lane
}

const beside = new AsyncLocalStorage<true>()
/**
 * A read in another scope that must happen INSIDE the open transaction: while its locks are held, of rows its own role may not see.
 * It runs on the inner lane, so it never waits for a connection that a transaction holds. Only a read: the database refuses a write
 * there (it would stay when the transaction around it is rolled back), ends a statement after INNER_LANE_LIMIT_MS, and a transaction
 * on the lane opens nothing further. Everything else reads before the transaction, or on its `tx`.
 */
export const besideTransaction = <T>(read: () => Promise<T>): Promise<T> => beside.run(true, read)

export interface SharedEngine {
  /** A new client for this scope. Nothing it does can run in another scope; `$disconnect` ends it alone. */
  clientFor(definition: ScopeDefinition, values: ScopeValues): PrismaClient
  /** The caller is about to take a connection: refused or reported when it stands inside an open transaction. */
  takesConnection(): Lane
  /** Ends the engine: every open transaction of every scope is rolled back. The pool's owner closes the pool. */
  close(): Promise<void>
}

const toStandardError = (problem: DatabaseProblem): void => console.error(`factory-db: ${problem.kind}: ${problem.message}${problem.stack ? `\n${problem.stack}` : ''}`)

export function sharedEngine(pool: Pool, options: SharedEngineOptions = {}): SharedEngine {
  if (Prisma.prismaVersion.client !== REVIEWED_PRISMA_VERSION) {
    throw new Error(`factory-db: Prisma ${Prisma.prismaVersion.client} is not the reviewed ${REVIEWED_PRISMA_VERSION}: read packages/factory-db/src/shared-engine.ts first.`)
  }
  const report = options.report ?? toStandardError
  const adapter = new SharedTenantPg(pool, options.innerLane)
  const all = new Set<Running>()
  /** The engine of each open interactive transaction, by Prisma's id of it. */
  const engineOf = new Map<string, Running>()
  const within = new AsyncLocalStorage<OpenTransaction>()
  const told = new Set<string>()
  let current: Running | null = null
  let closed = false

  function begin(): Running {
    // Never lent out: it only owns the engine. Its config is the generated one, with the whole graph.
    const owner = new PrismaClient({ adapter, queryPlanCacheMaxSize: PLAN_CACHE_SIZE })
    const engine = (owner as unknown as ClientInternals)._engine
    for (const name of ENGINE_CALLS) {
      if (typeof engine?.[name] !== 'function') throw new Error(`factory-db: Prisma's engine has no ${name}() any more: read packages/factory-db/src/shared-engine.ts.`)
    }
    const running: Running = { engine, end: engine.stop.bind(engine), busy: 0, retired: false }
    // Prisma calls this itself in one case only, when its query compiler panicked. The call that met the panic fails; nothing else does.
    engine.stop = async () => {
      if (running.retired) return
      running.retired = true
      if (current === running) current = null
      report({ kind: 'engine_retired', message: `the query compiler panicked. ${running.busy} call(s) and transaction(s) finish on the old engine; new ones get a new engine.` })
      settle(running)
    }
    all.add(running)
    return running
  }

  /** Ends a retired engine once nothing runs on it. */
  function settle(running: Running): void {
    if (!running.retired || running.busy > 0 || !all.delete(running)) return
    void running.end().catch(() => {})
  }

  const engineNow = (): Running => (current ??= begin())
  async function on<T>(running: Running, work: (engine: Engine) => Promise<T>): Promise<T> {
    running.busy++
    try {
      return await work(running.engine)
    } finally {
      running.busy--
      settle(running)
    }
  }

  /** Where a call that takes a connection of its own gets it from: is one held already, by the transaction this work stands in? */
  function takesConnection(): Lane {
    const around = within.getStore()
    if (around?.open !== true) return 'main'
    const lane = beside.getStore() ? 'inner-read' : 'inner'
    // The inner lane's own work asks for nothing more. On a live server it is served as well: the lane's time limit ends what would wait for itself.
    const third = around.lane !== 'main'
    if (!third && lane === 'inner-read') return lane
    const message = third ? 'A third connection was asked for inside a transaction that stands inside another one.' : 'A second connection was asked for inside an open transaction. Read before the transaction, or on its own tx (packages/factory-db/CLAUDE.md, "One engine, many scopes").'
    if (options.insideTransaction !== 'report') throw new TenantScopeError('inside_transaction', message)
    const lines = new Error('here').stack?.split('\n').slice(1) ?? []
    const stack = lines.join('\n')
    // The place: the first line that is neither this package's own nor Prisma's (by name: the built program is one file for both).
    const place = lines.find((line) => !/\b(?:takesConnection|withScope|transact|request|requestBatch|transaction|call)\b|node_modules|node:|processTicks|<anonymous>/.test(line)) ?? 'unknown'
    if (!told.has(place) && told.size < 1_000) {
      told.add(place)
      report({ kind: 'inside_transaction', message, stack })
    }
    return lane
  }

  /** Each part of a tick runs in the context of its own requests; what stands inside a transaction is joined with nothing outside it. */
  function ownContexts(loader: Loader): void {
    const { batchBy, singleLoader, batchLoader } = loader
    if (![batchBy, singleLoader, batchLoader].every((one) => typeof one === 'function')) throw new Error("factory-db: Prisma's client joins its reads in another way now: read packages/factory-db/src/shared-engine.ts.")
    const contexts = new WeakMap<object, ReturnType<typeof AsyncLocalStorage.snapshot>>()
    const inContextOf = <T>(request: object, work: () => T): T => (contexts.get(request) ?? ((run: () => T) => run()))(work)
    // Prisma asks for the key as the request arrives, still in the caller's context.
    loader.batchBy = (request) => {
      const key = batchBy(request)
      if (key === undefined) return key
      contexts.set(request, AsyncLocalStorage.snapshot())
      const around = within.getStore()
      return around?.open === true ? `${key} inside ${around.lane} ${beside.getStore() === true}` : key
    }
    loader.singleLoader = (request) => inContextOf(request, () => singleLoader(request))
    loader.batchLoader = (requests) => inContextOf(requests[0]!, () => batchLoader(requests))
  }

  /** A client's way to the shared engine: every call runs in this scope, and no call can name another one. */
  function engineOfScope(definition: ScopeDefinition, values: ScopeValues): Engine {
    const scope = makeScope(definition, values)
    let ended = false
    const call = async <T>(running: () => Running, work: (engine: Engine) => Promise<T>, lane: () => Lane = () => 'main'): Promise<T> => {
      // Prisma's engine would connect again by itself: a client kept beyond its time must not wake it.
      if (ended || closed) throw new TenantScopeError('scope_closed', "This scope's database client is closed.")
      const from = lane()
      return on(running(), (engine) => adapter.runInScope(scope, () => work(engine), from))
    }
    /** The engine a transaction was opened on; an id nobody knows is answered by the engine ("not found"). */
    const ofTransaction = (id: string) => (): Running => engineOf.get(id) ?? engineNow()
    return {
      start: () => call(engineNow, (engine) => engine.start()),
      // The shared engine goes on for the other scopes; only this client ends.
      stop: async () => {
        ended = true
      },
      request: (query, request) => (request.interactiveTransaction ? call(ofTransaction(request.interactiveTransaction.id), (engine) => engine.request(query, request)) : call(engineNow, (engine) => engine.request(query, request), takesConnection)),
      requestBatch: (queries, batch) => (batch.transaction?.kind === 'itx' ? call(ofTransaction(batch.transaction.options.id), (engine) => engine.requestBatch(queries, batch)) : call(engineNow, (engine) => engine.requestBatch(queries, batch), takesConnection)),
      async transaction(action, headers, transaction) {
        const known = action === 'start' ? transaction.newTxId : transaction.id
        if (known !== undefined) return call(ofTransaction(known), (engine) => engine.transaction(action, headers, transaction))
        // A new transaction: it stays on this engine, and keeps it alive, until its $transaction has ended (`transact`).
        const mine = within.getStore()
        let running!: Running
        return call(() => (running = engineNow()), async (engine) => {
          const started = (await engine.transaction(action, headers, transaction)) as { readonly id: string }
          if (mine && !mine.open && mine.id === null) {
            Object.assign(mine, { id: started.id, running })
            engineOf.set(started.id, running)
            running.busy++
          }
          return started
        }, () => mine?.lane ?? 'main')
      },
    }
  }

  /** `$transaction` with work: the work knows that it stands inside an open transaction, and the engine that there is one more. */
  const transact = (prisma: Transact): Transact =>
    async function (this: unknown, work, settings) {
      if (typeof work !== 'function' || (this as Record<symbol, unknown>)[IN_TRANSACTION] !== undefined) return prisma.call(this, work, settings)
      const mine: OpenTransaction = { running: null, id: null, open: false, lane: takesConnection() }
      try {
        return await within.run(mine, () =>
          prisma.call(
            this,
            async (tx: unknown) => {
              mine.open = true
              try {
                return await (work as (tx: unknown) => Promise<unknown>)(tx)
              } finally {
                mine.open = false
              }
            },
            settings,
          ),
        )
      } finally {
        if (mine.id !== null) engineOf.delete(mine.id)
        if (mine.running) {
          mine.running.busy--
          settle(mine.running)
        }
      }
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
  // At the start, not at the first request: it takes half a second, and a Prisma that changed is told at once.
  current = begin()

  return {
    takesConnection,
    clientFor(definition, values) {
      const client = new ScopeClient({ adapter: refuses, __internal: light } as ConstructorParameters<typeof PrismaClient>[0])
      const internals = client as unknown as ClientInternals
      const scoped = engineOfScope(definition, values)
      const original = internals._originalClient
      original._engine = scoped
      ownContexts(original._requestHandler.dataloader.options)
      original.$transaction = transact(original.$transaction)
      if (internals._engine !== scoped) throw new Error("factory-db: Prisma's client did not take the scope's engine: read packages/factory-db/src/shared-engine.ts.")
      return client as PrismaClient
    },
    async close() {
      closed = true
      const running = [...all]
      all.clear()
      await Promise.allSettled(running.map((one) => one.end()))
    },
  }
}
