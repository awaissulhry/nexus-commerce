import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seed, type CoreSeed } from '../seed/_core'
import { openFactoryDatabase, scopedClients, type FactoryClient, type FactoryDatabase, type FactoryScope } from './client'
import { Prisma } from './generated/prisma/client'
import { RUNTIME_LOGIN, SCOPE_DEFINITIONS } from './roles'
import { REVIEWED_PRISMA_VERSION } from './shared-engine'
import { migratedDatabase, type MigratedDatabase } from './testing/database'

/**
 * The wall between scopes while they share one Prisma engine (shared-engine.ts), on real PostgreSQL: 51 scopes at once (two
 * tenants' offices, four floors, 44 partners, the platform) on 8 connections, each doing random work in random order, with
 * failures of every kind in the middle. Two independent witnesses:
 *
 *   the rows     every answer holds only rows of the scope that asked, and the database says it ran as that scope's role and settings
 *   the wire     every statement the driver sends is recorded per connection: none runs outside a transaction that entered a
 *                scope first, a transaction enters exactly one scope, and a value that marks one scope never travels under another
 *
 * The random order is made from SEED; a failure prints it, so a run can be repeated.
 *
 * Broken on purpose on 2026-12-22 to see it go red; do the same after a change here or in shared-engine.ts, and after a new Prisma:
 *   one client for all   every scope's reads through the batching of one client, the scope taken from the first caller: a
 *                        scope is handed rows of another one ("mark-30- read {…}"), in both the same-instant and the random run
 *   a plain variable     the scope of a call kept in a field of the adapter instead of its async context: nearly every scope
 *                        fails, most with "This transaction belongs to another scope"
 *   settings that stay   the scope set for the connection instead of the transaction: the database refuses the next scope
 */
const SEED = Number(process.env.FACTORY_SHARED_ENGINE_SEED ?? 20261222)
const ROUNDS = 12

interface Case {
  readonly mark: string
  /** An id no row has: it marks this scope's reads by id, also when Prisma joins them (a read by id takes no other value). */
  readonly markId: string
  readonly scope: FactoryScope
  readonly tenantId: string | null
  readonly siteId: string | null
  readonly partyId: string | null
  /** Receipts written before the run that this scope may see, by id. */
  readonly before: string[]
}
type Who = { role: string; tenant: string; site: string; party: string; mark: string }

let db: MigratedDatabase
let a: CoreSeed
let b: CoreSeed
let cases: Case[]
const day = 24 * 60 * 60 * 1000
const actorId = randomUUID()
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const receipt = (of: Case, key: string) => ({
  id: randomUUID(),
  siteId: of.siteId,
  partyId: of.partyId,
  scope: 'test.sharedEngine',
  key,
  requestHash: of.mark,
  response: { mark: of.mark },
  actorId,
  requestId: of.mark,
  expiresAt: new Date(Date.now() + day),
})
const mine = (of: Case, row: { tenantId: string; siteId: string | null; partyId: string | null }): boolean =>
  row.tenantId === of.tenantId && (of.siteId === null || row.siteId === of.siteId) && (of.partyId === null || row.partyId === of.partyId)

/** What the database itself says about the statement's scope; the mark travels as a bound value beside it. */
const whoAmI = async (client: Pick<FactoryClient, '$queryRaw'>, of: Case): Promise<Who> =>
  (
    await client.$queryRaw<Who[]>`
      SELECT current_user::text AS role, coalesce(current_setting('factory.tenant_id', true), '') AS tenant,
             coalesce(current_setting('factory.site_id', true), '') AS site, coalesce(current_setting('factory.party_id', true), '') AS party,
             ${of.mark}::text AS mark`
  )[0]!
const expected = (of: Case): Who => ({
  role: SCOPE_DEFINITIONS[of.scope.audience].role,
  tenant: of.tenantId ?? '',
  site: of.siteId ?? '',
  party: of.partyId ?? '',
  mark: of.mark,
})

// ---- the wire
interface Wire {
  problems: string[]
  statements: number
  marked: number
  /** The most ids one read by id carried: Prisma joined reads while the scopes ran together. */
  joined: number
  commits: number
  rollbacks: number
  stop(): void
}
function watchTheWire(): Wire {
  const original = pg.Client.prototype.query
  const wire: Wire = { problems: [], statements: 0, marked: 0, joined: 0, commits: 0, rollbacks: 0, stop: () => void (pg.Client.prototype.query = original) }
  const open = new WeakMap<pg.Client, { scope: string | null }>()
  const markOfId = new Map(cases.map((of) => [of.markId, of.mark]))
  const UUID = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/g
  const byScope = new Map(cases.map((of) => [[SCOPE_DEFINITIONS[of.scope.audience].role, of.tenantId, of.siteId, of.partyId].filter((part) => part !== null).join(' '), of.mark]))
  pg.Client.prototype.query = function (this: pg.Client, ...args: unknown[]) {
    const send = (): unknown => (original as (...a: unknown[]) => unknown).apply(this, args)
    if (this === (db.admin as unknown)) return send()
    const first = args[0] as { text?: string; values?: unknown[] } | string
    const text = (typeof first === 'string' ? first : (first?.text ?? '')).trim()
    const values = (typeof first === 'string' ? undefined : first?.values) ?? (Array.isArray(args[1]) ? (args[1] as unknown[]) : [])
    const now = open.get(this)
    wire.statements++
    const bad = (what: string): void => void wire.problems.push(`${what}: ${text.slice(0, 120)}`)
    if (/^BEGIN\b/i.test(text)) {
      if (now) bad('a transaction inside a transaction')
      open.set(this, { scope: null })
    } else if (/^(COMMIT|ROLLBACK)$/i.test(text)) {
      if (/^COMMIT$/i.test(text)) wire.commits++
      else wire.rollbacks++
      open.delete(this)
    } else if (/^SET TRANSACTION ISOLATION LEVEL [A-Z ]+$/i.test(text)) {
      if (!now || now.scope !== null) bad('an isolation level outside the start of a transaction')
    } else if (/set_config\(/i.test(text)) {
      if (!now) bad('a scope outside a transaction')
      else if (now.scope !== null) bad('a second scope in one transaction')
      // role, <role>, <setting>, <value>, …: the values are every second one.
      else now.scope = values.filter((_, index) => index % 2 === 1).join(' ')
    } else {
      if (!now) bad('a statement outside a transaction')
      else if (now.scope === null) bad('a statement before the scope')
      const sent = JSON.stringify(values)
      const marks = new Set([...(sent.match(/mark-\d+-/g) ?? []), ...(sent.match(UUID) ?? []).flatMap((id) => markOfId.get(id) ?? [])])
      if (marks.size > 0) wire.marked++
      const under = now?.scope == null ? undefined : byScope.get(now.scope)
      for (const mark of marks) if (mark !== under) bad(`a value of ${mark} under the scope of ${under}`)
      if (/^SELECT\b.*"IdempotencyReceipt"/.test(text) && marks.size > 0) wire.joined = Math.max(wire.joined, values.length)
    }
    return send()
  } as typeof original
  return wire
}

/** A small generator with a seed (mulberry32). */
function random(from: number): () => number {
  let state = from >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

beforeAll(async () => {
  db = await migratedDatabase('shared_engine')
  const factory = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 2 } })
  a = await seed({ db: factory, namespace: 'shared-a' })
  b = await seed({ db: factory, namespace: 'shared-b' })
  await factory.close()
  const made: Omit<Case, 'mark' | 'markId' | 'before'>[] = []
  for (const { tenantId, sites } of [a, b]) {
    made.push({ scope: { audience: 'office', tenantId, actorId }, tenantId, siteId: null, partyId: null })
    for (const { id } of sites) made.push({ scope: { audience: 'floor', tenantId, siteId: id, actorId }, tenantId, siteId: id, partyId: null })
    for (let i = 0; i < 22; i++) {
      const partyId = randomUUID()
      made.push({ scope: { audience: 'partner', tenantId, partyId, actorId }, tenantId, siteId: null, partyId })
    }
  }
  made.push({ scope: { audience: 'platform' }, tenantId: null, siteId: null, partyId: null })
  cases = made.map((of, index) => ({ ...of, mark: `mark-${index}-`, markId: randomUUID(), before: [] }))
  for (const of of cases.filter((one) => one.tenantId !== null)) {
    for (let i = 0; i < 3; i++) {
      const row = receipt(of, `before-${of.mark}${i}`)
      await db.admin.query(
        `INSERT INTO "IdempotencyReceipt" (id, "tenantId", "siteId", "partyId", scope, key, "requestHash", response, "actorId", "requestId", "expiresAt")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [row.id, of.tenantId, row.siteId, row.partyId, row.scope, row.key, row.requestHash, row.response, row.actorId, row.requestId, row.expiresAt],
      )
      for (const seer of cases) if (seer.tenantId !== null && mine(seer, { tenantId: of.tenantId!, siteId: of.siteId, partyId: of.partyId })) seer.before.push(row.id)
    }
  }
}, 180_000)

afterAll(() => db?.close(), 60_000)

describe('reads by id in the same instant', () => {
  it('Prisma joins the reads of one scope and never those of two, also when all fifty ask in one tick', async () => {
    const pool = new pg.Pool({ connectionString: db.url(RUNTIME_LOGIN), max: 8 })
    const clients = scopedClients(pool)
    const asking = cases.filter((of) => of.tenantId !== null)
    const ids = asking.filter((of) => of.scope.audience === 'partner').flatMap((of) => of.before)
    // Every client is made and has asked once, so that the real round below starts in one tick.
    for (const of of asking) await clients.withScope(of.scope, (client) => client.idempotencyReceipt.count())
    const wire = watchTheWire()
    try {
      for (let round = 0; round < 3; round++) {
        const seen = await Promise.all(
          asking.map((of) => clients.withScope(of.scope, (client) => Promise.all([...ids, of.markId].map((id) => client.idempotencyReceipt.findUnique({ where: { id }, select: { id: true } }))))),
        )
        seen.forEach((rows, index) => {
          expect(rows.flatMap((row) => (row ? [row.id] : [])).sort()).toEqual(ids.filter((id) => asking[index]!.before.includes(id)).sort())
        })
      }
      expect(wire.problems).toEqual([])
      // One statement a scope and round, each with every id: joined, and joined within the scope.
      expect(wire.marked).toBe(3 * asking.length)
      expect(wire.joined).toBeGreaterThan(ids.length)
    } finally {
      wire.stop()
      await clients.close()
      await pool.end()
    }
  }, 60_000)
})

describe('a new Prisma version', () => {
  it('is read before it carries the wall: the installed one is the reviewed one', () => {
    expect(Prisma.prismaVersion.client).toBe(REVIEWED_PRISMA_VERSION)
  })
})

describe('51 scopes at once on one engine and 8 connections', () => {
  it.each([
    ['every scope keeps its client', 64, SEED, 'refuse'],
    ['clients are closed and made again all the time; as on a live server', 5, SEED + 1, 'report'],
  ] as const)('%s', async (_label, capacity, from, insideTransaction) => {
    const pool = new pg.Pool({ connectionString: db.url(RUNTIME_LOGIN), max: 8 })
    // A connection the test ends on purpose reports its end here (the pool replaces it).
    pool.on('error', () => {})
    const clients: FactoryDatabase = scopedClients(pool, capacity, { insideTransaction, report: () => {} })
    const everyId = cases.filter((of) => of.tenantId !== null && of.scope.audience !== 'office').flatMap((of) => of.before)
    const kept: string[] = []
    const failed: Record<string, number> = {}
    const tenantCases = cases.filter((of) => of.tenantId !== null)
    const wire = watchTheWire()

    /** Every id of every scope in one tick: Prisma joins these reads into one statement, within one scope only. */
    const readAll = async (client: Pick<FactoryClient, 'idempotencyReceipt'>, of: Case): Promise<void> => {
      const found = await Promise.all([...everyId, of.markId].map((id) => client.idempotencyReceipt.findUnique({ where: { id } })))
      const seen = found.filter((row) => row !== null)
      for (const row of seen) expect(mine(of, row), `${of.mark} read ${JSON.stringify(row)}`).toBe(true)
      expect(seen.map((row) => row.id).sort()).toEqual(everyId.filter((id) => of.before.includes(id)).sort())
    }
    const list = async (client: Pick<FactoryClient, 'idempotencyReceipt'>, of: Case): Promise<void> => {
      const rows = await client.idempotencyReceipt.findMany({ where: { requestId: { not: `${of.mark}none` } }, orderBy: { id: 'asc' } })
      for (const row of rows) expect(mine(of, row), `${of.mark} listed ${JSON.stringify(row)}`).toBe(true)
      const ids = new Set(rows.map((row) => row.id))
      expect(of.before.filter((id) => !ids.has(id))).toEqual([])
    }
    const fails = async (kind: string, work: Promise<unknown>): Promise<void> => {
      const error = await work.then(() => null, (caught: unknown) => caught as Error)
      expect(error, `${kind} should have failed`).not.toBeNull()
      expect(String(error), kind).not.toMatch(/AssertionError/)
      failed[kind] = (failed[kind] ?? 0) + 1
    }

    async function live(of: Case, chance: () => number): Promise<void> {
      const pick = <T>(list: readonly T[]): T => list[Math.floor(chance() * list.length)]!
      const long = { maxWait: 60_000, timeout: 60_000 }
      const never = (): ReturnType<typeof receipt> => receipt(of, `never-${randomUUID()}`)
      const works: ((client: FactoryClient) => Promise<void>)[] = [
        async (client) => expect(await whoAmI(client, of)).toEqual(expected(of)),
        (client) => readAll(client, of),
        (client) => list(client, of),
        // Alone and joined reads of one scope in one tick.
        async (client) => void (await Promise.all([list(client, of), readAll(client, of), whoAmI(client, of).then((who) => expect(who).toEqual(expected(of)))])),
        async (client) => {
          const row = receipt(of, `kept-${randomUUID()}`)
          const made = await client.idempotencyReceipt.create({ data: row })
          expect(mine(of, made)).toBe(true)
          kept.push(row.id)
        },
        // A transaction that stands still in the middle, and inside it a call into another scope: refused, or let through on a live server.
        async (client) => {
          const other = pick(tenantCases)
          const row = receipt(of, `kept-${randomUUID()}`)
          await client.$transaction(async (tx) => {
            await tx.idempotencyReceipt.create({ data: row })
            await wait(chance() * 8)
            // This scope's transaction from inside the other scope's work. (Not a read of its own: that would take a second connection.)
            const nested = clients.withScope(other.scope, async () => {
              expect(await whoAmI(tx, of)).toEqual(expected(of))
              await readAll(tx, of)
            })
            if (insideTransaction === 'refuse') await expect(nested).rejects.toMatchObject({ code: 'inside_transaction' })
            else await nested
            expect(await whoAmI(tx, of)).toEqual(expected(of))
          }, long)
          kept.push(row.id)
        },
        async () => {
          const other = pick(tenantCases)
          await clients.withScope(other.scope, async (inner) => {
            expect(await whoAmI(inner, other)).toEqual(expected(other))
            await list(inner, other)
          })
        },
        // Two savepoints, the inner one fails and is caught.
        async (client) => {
          const row = receipt(of, `kept-${randomUUID()}`)
          await client.$transaction(async (tx) => {
            await tx.idempotencyReceipt.create({ data: row })
            await fails('savepoint', tx.$transaction(async (inner) => {
              await inner.idempotencyReceipt.create({ data: never() })
              expect(await whoAmI(inner, of)).toEqual(expected(of))
              throw new Error('on purpose')
            }))
            expect(await whoAmI(tx, of)).toEqual(expected(of))
          }, long)
          kept.push(row.id)
        },
        // Fails in the middle: the work throws; the database refuses; the time limit passes; the start takes too long; the connection dies.
        (client) => fails('thrown', client.$transaction(async (tx) => {
          await tx.idempotencyReceipt.create({ data: never() })
          await wait(chance() * 5)
          throw new Error('on purpose')
        }, long)),
        (client) => fails('refused', client.$transaction(async (tx) => {
          await tx.idempotencyReceipt.create({ data: never() })
          await tx.idempotencyReceipt.create({ data: { ...never(), id: of.before[0]! } })
        }, long)),
        (client) => fails('timed out', client.$transaction(async (tx) => {
          await tx.idempotencyReceipt.create({ data: never() })
          await wait(25)
          await Promise.all([readAll(tx, of), tx.idempotencyReceipt.create({ data: never() })])
        }, { maxWait: 60_000, timeout: 10 })),
        async (client) => {
          // Many starts at once with no patience: some get a connection, the others are given back when it arrives.
          await Promise.all(Array.from({ length: 4 }, () => client.$transaction(async (tx) => expect(await whoAmI(tx, of)).toEqual(expected(of)), { maxWait: 1, timeout: 60_000 }).catch((error: Error) => {
            expect(String(error)).toMatch(/Transaction API error|Unable to start a transaction/)
            failed['no patience'] = (failed['no patience'] ?? 0) + 1
          })))
        },
        (client) => fails('connection ended', client.$transaction(async (tx) => {
          await tx.idempotencyReceipt.create({ data: never() })
          const [{ pid }] = (await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`) as [{ pid: number }]
          await db.admin.query('SELECT pg_terminate_backend($1)', [pid])
          await wait(5)
          await readAll(tx, of)
        }, long)),
        async (client) => {
          const row = receipt(of, `kept-${randomUUID()}`)
          const [made, rows] = await client.$transaction([client.idempotencyReceipt.create({ data: row }), client.idempotencyReceipt.findMany({ where: { requestId: { not: `${of.mark}none` } } })])
          expect(mine(of, made)).toBe(true)
          for (const one of rows) expect(mine(of, one)).toBe(true)
          kept.push(row.id)
        },
        // Another scope's row by its own hand: the database refuses it (row-level security).
        (client) => fails('another scope\'s row', client.idempotencyReceipt.create({ data: { ...never(), tenantId: of.tenantId === a.tenantId ? b.tenantId : a.tenantId } })),
      ]
      // The platform scope reads no receipt: it only says who it is, between all the others.
      const order = of.tenantId === null ? Array.from({ length: works.length }, () => works[0]!) : works.map((work) => ({ work, at: chance() })).sort((x, y) => x.at - y.at).map(({ work }) => work)
      for (let round = 0; round < ROUNDS; round++) {
        const work = order[round % order.length]!
        await clients.withScope(of.scope, work)
        if (chance() < 0.3) await wait(chance() * 4)
      }
    }

    try {
      const outcomes = await Promise.allSettled(cases.map((of, index) => live(of, random(from + index * 7919))))
      const errors = outcomes.flatMap((outcome, index) => (outcome.status === 'rejected' ? [`${cases[index]!.mark}: ${String((outcome.reason as Error)?.stack ?? outcome.reason).slice(0, 900)}`] : []))
      expect(errors, `seed ${from}`).toEqual([])
      expect(wire.problems, `seed ${from}`).toEqual([])
    } finally {
      wire.stop()
    }

    // The run was the storm it says: hundreds of marked statements, joined reads, every kind of failure.
    expect(wire.marked).toBeGreaterThan(500)
    expect(wire.joined).toBeGreaterThan(100)
    expect(Object.keys(failed).sort()).toEqual(['another scope\'s row', 'connection ended', 'no patience', 'refused', 'savepoint', 'thrown', 'timed out'])

    // What was written: every kept row once and in its own scope, and nothing of any transaction that failed.
    const rows = (await db.admin.query<{ id: string; tenantId: string; siteId: string | null; partyId: string | null; key: string; requestId: string }>('SELECT id, "tenantId", "siteId", "partyId", key, "requestId" FROM "IdempotencyReceipt" WHERE id = ANY($1::uuid[]) OR key LIKE \'never-%\'', [kept])).rows
    expect(rows.filter((row) => row.key.startsWith('never-'))).toEqual([])
    expect(rows.map((row) => row.id).sort()).toEqual([...kept].sort())
    const byMark = new Map(cases.map((of) => [of.mark, of]))
    for (const row of rows) {
      const of = byMark.get(row.requestId)!
      expect([row.tenantId, row.siteId, row.partyId]).toEqual([of.tenantId, of.siteId, of.partyId])
    }

    // Every connection is the plain login again: no role, no setting, no open transaction.
    const connections = await Promise.all(Array.from({ length: 8 }, () => pool.connect()))
    for (const connection of connections) {
      const { rows: state } = await connection.query(
        `SELECT current_user::text AS role, coalesce(current_setting('factory.tenant_id', true), '') || coalesce(current_setting('factory.site_id', true), '')
           || coalesce(current_setting('factory.party_id', true), '') AS settings, now() = statement_timestamp() AS idle`,
      )
      expect(state).toEqual([{ role: RUNTIME_LOGIN, settings: '', idle: true }])
      connection.release()
    }
    await clients.close()
    await pool.end()
  }, 120_000)
})
