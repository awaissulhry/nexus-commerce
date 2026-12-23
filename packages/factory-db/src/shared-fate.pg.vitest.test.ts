import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { seed, type CoreSeed } from '../seed/_core'
import { openFactoryDatabase, scopedClients, type FactoryClient, type FactoryDatabase, type FactoryScope } from './client'
import type { Prisma } from './generated/prisma/client'
import { RUNTIME_LOGIN } from './roles'
import { besideTransaction, type DatabaseProblem } from './shared-engine'
import { migratedDatabase, type MigratedDatabase } from './testing/database'

/**
 * What scopes share beside the wall, one by one: the values that stay in the shared plan cache, the memory of that cache, the
 * connections, and the engine's life. The storm of shared-engine.pg.vitest.test.ts sees none of them.
 */
const actorId = randomUUID()
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const office = (of: CoreSeed): FactoryScope => ({ audience: 'office', tenantId: of.tenantId, actorId })
const receipt = (key: string) => ({ id: randomUUID(), scope: 'test.fate', key: `${key}-${randomUUID()}`, requestHash: key, response: {}, actorId, requestId: key, expiresAt: new Date(Date.now() + 86_400_000) })

let db: MigratedDatabase
let a: CoreSeed
let b: CoreSeed
let pool: pg.Pool
let clients: FactoryDatabase
const problems: DatabaseProblem[] = []

beforeAll(async () => {
  db = await migratedDatabase('shared_fate')
  const factory = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 2 } })
  a = await seed({ db: factory, namespace: 'fate-a' })
  b = await seed({ db: factory, namespace: 'fate-b' })
  await factory.close()
  pool = new pg.Pool({ connectionString: db.url(RUNTIME_LOGIN), max: 4 })
  clients = scopedClients(pool, undefined, { report: (problem) => problems.push(problem) })
}, 180_000)
afterAll(async () => {
  await clients?.close()
  await pool?.end()
  await db?.close()
}, 60_000)

describe('the plan cache all scopes share', () => {
  it('keeps apart the values that stay in a query (Prisma does not turn a list into a parameter)', async () => {
    const lists = [['CUSTOMER'], ['SUPPLIER'], ['CUSTOMER', 'BRAND'], ['SUPPLIER', 'CARRIER'], ['BRAND', 'CUSTOMER']] as const
    const writes = lists.flatMap((roles, index) =>
      [a, b].map(async (of, side) => {
        // The two scopes take the lists in opposite order, all at once: the shapes are equal, the values are not.
        const own = side === 0 ? roles : lists[lists.length - 1 - index]!
        const id = randomUUID()
        const row = await clients.withScope(office(of), async (client) => {
          await client.party.create({ data: { id, code: `F-${id.slice(0, 12)}`, kind: 'ORGANISATION', legalName: 'Fate', roles: [...own] } })
          return client.party.findUniqueOrThrow({ where: { id }, select: { tenantId: true, roles: true } })
        })
        expect(row).toEqual({ tenantId: of.tenantId, roles: [...own] })
      }),
    )
    await Promise.all(writes)
  }, 30_000)
})

describe('the connections all scopes share', () => {
  const nested = (on: FactoryDatabase, inside: () => Promise<unknown>) =>
    Array.from({ length: 4 }, () =>
      on
        .withScope(office(a), (client) =>
          client.$transaction(async (tx) => {
            await tx.idempotencyReceipt.create({ data: receipt('nested') })
            await wait(60)
            await inside()
          }),
        )
        .then(() => 'done', (error: { code?: string }) => error.code ?? String(error)),
    )

  it('a second one from inside an open transaction is refused at once, so nobody waits: another scope, or the client instead of tx', async () => {
    let longest = 0
    const stranger = async (): Promise<void> => {
      await wait(120)
      const from = performance.now()
      await clients.withScope({ audience: 'platform' }, (client) => client.$queryRaw`SELECT 1`)
      longest = performance.now() - from
    }
    const written = async () => Number((await db.admin.query(`SELECT count(*) AS n FROM "IdempotencyReceipt" WHERE "requestId" = 'nested'`)).rows[0].n)
    const [outcomes] = await Promise.all([Promise.all(nested(clients, () => clients.withScope(office(b), (other) => other.idempotencyReceipt.count()))), stranger()])
    expect({ outcomes, longest: longest < 1_000 }).toEqual({ outcomes: Array(4).fill('inside_transaction'), longest: true })
    expect(await written()).toBe(0)
    const own = await clients.withScope(office(a), (client) =>
      Promise.all(
        [
          (tx: unknown) => client.idempotencyReceipt.count().finally(() => void tx),
          () => client.idempotencyReceipt.findUnique({ where: { id: randomUUID() } }),
          () => client.$transaction(async (second) => second.idempotencyReceipt.count()),
          () => client.$transaction([client.idempotencyReceipt.count()]),
        ].map((inside) => client.$transaction(async (tx) => inside(tx)).then(() => 'done', (error: { code?: string }) => error.code ?? String(error))),
      ),
    )
    expect(own).toEqual(Array(4).fill('inside_transaction'))
  }, 30_000)

  it('what is allowed goes on: tx itself, its savepoints, other scopes before and after it, and work begun inside that outlives it', async () => {
    let late: Promise<number> | undefined
    const seen = await clients.withScope(office(a), async (client) => {
      const before = await clients.withScope(office(b), (other) => other.tenant.count())
      const inside = await client.$transaction(async (tx) => {
        late = wait(80).then(() => clients.withScope(office(b), (other) => other.tenant.count()))
        return tx.$transaction(async (savepoint) => (await Promise.all([savepoint.tenant.count(), tx.tenant.findMany()])).length)
      })
      return [before, inside, await clients.withScope(office(b), (other) => other.tenant.count())]
    })
    expect([...seen, await late]).toEqual([1, 2, 1, 1])
  }, 30_000)

  it('a place that says so reads on the inner lane: every connection of the pool held that way at once, and still nobody waits', async () => {
    const innerLane = new pg.Pool({ connectionString: db.url(RUNTIME_LOGIN), max: 2 })
    const few = new pg.Pool({ connectionString: db.url(RUNTIME_LOGIN), max: 4 })
    const both = scopedClients(few, 8, { innerLane })
    const from = performance.now()
    const outcomes = await Promise.all(
      [...Array(3)].flatMap(() =>
        nested(both, async () => {
          const seen = await besideTransaction(() =>
            both.withScope(office(b), async (other) => {
              const [who] = await other.$queryRaw<{ tenant: string }[]>`SELECT current_setting('factory.tenant_id', true) AS tenant`
              return [who!.tenant, await other.tenant.count(), await other.$transaction(async (tx) => tx.idempotencyReceipt.count({ where: { requestId: 'nested' } }))]
            }),
          )
          // In its own scope, on a connection of its own: it does not see what the transaction around it has not committed.
          expect(seen).toEqual([b.tenantId, 1, 0])
        }),
      ),
    )
    expect(outcomes).toEqual(Array(12).fill('done'))
    expect(performance.now() - from).toBeLessThan(3_000)
    expect(innerLane.totalCount).toBeGreaterThan(0)
    // Its own work asks for nothing more: that would wait for itself.
    const third = await both
      .withScope(office(a), (client) => client.$transaction(async () => besideTransaction(() => both.withScope(office(b), (other) => other.$transaction(async () => other.tenant.count())))))
      .then(() => 'done', (error: { code?: string }) => error.code)
    expect(third).toBe('inside_transaction')
    // Only a read: a write there would stay when the transaction around it is rolled back. The database refuses it, in both forms.
    for (const write of [
      () => both.withScope(office(b), (other) => other.idempotencyReceipt.create({ data: receipt('beside') })),
      () => both.withScope(office(b), (other) => other.$transaction(async (tx) => tx.idempotencyReceipt.create({ data: receipt('beside') }))),
    ]) {
      const refused = await both.withScope(office(a), (client) => client.$transaction(async () => besideTransaction<unknown>(write))).then(() => 'done', (error: Error) => String(error))
      expect(refused).toMatch(/read-only transaction/)
    }
    // And the lane's connections are plain again: the next read-write use of one works.
    expect((await innerLane.query<{ mode: string }>('SHOW transaction_read_only')).rows).toEqual([{ transaction_read_only: 'off' }])
    await both.close()
    await Promise.all([few.end(), innerLane.end()])
  }, 30_000)

  it('on a live server a place that does not say so is served there too, and reported, each place in the code once', async () => {
    const problems: DatabaseProblem[] = []
    const innerLane = new pg.Pool({ connectionString: db.url(RUNTIME_LOGIN), max: 2 })
    const few = new pg.Pool({ connectionString: db.url(RUNTIME_LOGIN), max: 4 })
    const live = scopedClients(few, 8, { insideTransaction: 'report', report: (problem) => problems.push(problem), innerLane })
    const from = performance.now()
    expect(await Promise.all([...Array(3)].flatMap(() => nested(live, () => live.withScope(office(b), (other) => other.tenant.count()))))).toEqual(Array(12).fill('done'))
    expect(performance.now() - from).toBeLessThan(3_000)
    await live.close()
    await Promise.all([few.end(), innerLane.end()])
    expect(problems.length).toBeGreaterThan(0)
    expect(problems.length).toBeLessThanOrEqual(3)
    expect(problems[0]).toMatchObject({ kind: 'inside_transaction', message: expect.stringContaining('second connection') as string, stack: expect.stringContaining('shared-fate') as string })
  }, 30_000)

  it('a process that brings no log of its own writes the same word on standard error: one search finds it in every process', async () => {
    const lines: string[] = []
    const written = vi.spyOn(console, 'error').mockImplementation((line: string) => void lines.push(line))
    const innerLane = new pg.Pool({ connectionString: db.url(RUNTIME_LOGIN), max: 2 })
    const few = new pg.Pool({ connectionString: db.url(RUNTIME_LOGIN), max: 2 })
    const live = scopedClients(few, 8, { insideTransaction: 'report', innerLane })
    try {
      await live.withScope(office(a), (client) => client.$transaction(async () => live.withScope(office(b), (other) => other.tenant.count())))
    } finally {
      written.mockRestore()
      await live.close()
      await Promise.all([few.end(), innerLane.end()])
    }
    expect(lines).not.toEqual([])
    for (const line of lines) expect(line.split('\n')[0]).toMatch(/^factory-db: inside_transaction: .*second connection/)
  }, 30_000)

  it('on a live server a third one is served as well, and reported: there a customer is never the one who finds the mistake', async () => {
    const problems: DatabaseProblem[] = []
    const innerLane = new pg.Pool({ connectionString: db.url(RUNTIME_LOGIN), max: 2 })
    const few = new pg.Pool({ connectionString: db.url(RUNTIME_LOGIN), max: 2 })
    const live = scopedClients(few, 8, { insideTransaction: 'report', report: (problem) => problems.push(problem), innerLane })
    const third = (write: boolean) => (other: FactoryClient) =>
      other.$transaction(async () => live.withScope(office(b), (own) => (write ? own.idempotencyReceipt.create({ data: receipt('third') }).then(() => 1) : own.tenant.count())))
    const inside = (work: (other: FactoryClient) => Promise<number>, read: boolean): Promise<number | string> => {
      const open = () => live.withScope(office(b), work)
      return live.withScope(office(a), (client) => client.$transaction(async () => (read ? besideTransaction(open) : open()))).catch((error: Error) => String(error))
    }
    expect(await inside(third(false), true)).toBe(1)
    expect(await inside(third(true), false)).toBe(1)
    // What was named a read stays one, however deep.
    expect(await inside(third(true), true)).toMatch(/read-only transaction/)
    expect(problems.filter(({ message }) => message.startsWith('A third connection'))).not.toEqual([])
    await live.close()
    await Promise.all([few.end(), innerLane.end()])
  }, 30_000)

  it('what others ask of the same client in the same tick is theirs: it is neither refused nor sent to the lane, and may write', async () => {
    const innerLane = new pg.Pool({ connectionString: db.url(RUNTIME_LOGIN), max: 2 })
    const both = scopedClients(pool, 8, { innerLane })
    const id = randomUUID()
    const strangers: ((client: FactoryClient) => Promise<unknown>)[] = [
      (client) => client.party.findUnique({ where: { id }, select: { id: true } }),
      (client) => client.$transaction([client.idempotencyReceipt.create({ data: receipt('stranger'), select: { id: true } })]),
    ]
    const insiders: ((tx: Prisma.TransactionClient) => Promise<unknown>)[] = [
      (tx) => tx.party.findUnique({ where: { id }, select: { legalName: true } }),
      () => besideTransaction(() => both.withScope(office(a), (other) => other.party.findUnique({ where: { id }, select: { code: true } }))),
    ]
    for (const insider of insiders) {
      for (const stranger of strangers) {
        const connections = innerLane.totalCount
        let now!: () => void
        const tick = new Promise<void>((resolve) => (now = resolve))
        const outside = both.withScope(office(a), async (client) => (await tick, stranger(client)))
        const inside = both.withScope(office(a), (client) =>
          client.$transaction(async (tx) => {
            await tx.tenant.count()
            now()
            return insider(tx)
          }),
        )
        expect(await Promise.all([inside.then(() => 'read'), outside.then(() => 'done', (error: Error) => String(error))])).toEqual(['read', 'done'])
        if (insider === insiders[0]) expect(innerLane.totalCount).toBe(connections)
      }
    }
    // The other way round: the same question from outside comes first, and the read beside the transaction still goes on the lane by itself.
    const elsewhere = AsyncLocalStorage.snapshot()
    let onTheLane = 0
    innerLane.on('acquire', () => onTheLane++)
    const question = (client: FactoryClient) => client.party.findUnique({ where: { id }, select: { kind: true } })
    await both.withScope(office(a), (client) =>
      client.$transaction(async () => {
        const theirs = elsewhere(() => question(client).then(() => undefined))
        await besideTransaction(() => both.withScope(office(a), question))
        await theirs
      }),
    )
    expect(onTheLane).toBe(1)
    await both.close()
    await innerLane.end()
  }, 30_000)

  it("refuses pg's own query_timeout, in the settings and in the address", async () => {
    await expect(openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { query_timeout: 1_000 } })).rejects.toThrow(/query_timeout/)
    await expect(openFactoryDatabase({ connectionString: `${db.url(RUNTIME_LOGIN)}?query_timeout=1000` })).rejects.toThrow(/query_timeout/)
  })
})

describe("the engine's life all scopes share", () => {
  it("a crash of the query compiler in one scope leaves the other scopes' open transactions alone", async () => {
    const module = '@prisma/client/runtime/query_compiler_fast_bg.postgresql.mjs'
    const { QueryCompiler } = (await import(/* @vite-ignore */ module)) as { QueryCompiler: { prototype: { compile(request: string): unknown } } }
    const compile = QueryCompiler.prototype.compile
    const crash = globalThis as unknown as { PRISMA_WASM_PANIC_REGISTRY: { set_message(message: string): void } }
    const open = clients.withScope(office(a), (client) =>
      client.$transaction(async (tx) => {
        await tx.idempotencyReceipt.create({ data: receipt('survivor') })
        await wait(300)
        return tx.idempotencyReceipt.count({ where: { requestId: 'survivor' } })
      }),
    ).then((count) => `committed ${count}`, (error: { code?: string }) => `lost: ${error.code}`)
    await wait(100)
    // What the compiler does when it panics: it reports the message and stops with an exception.
    QueryCompiler.prototype.compile = () => {
      crash.PRISMA_WASM_PANIC_REGISTRY.set_message('on purpose')
      throw new Error('unreachable')
    }
    const failed = await clients.withScope(office(b), (client) => client.idempotencyReceipt.findMany({ where: { requestHash: 'never asked before' }, select: { key: true, scope: true } })).then(() => null, (error: Error) => error.name)
    QueryCompiler.prototype.compile = compile
    expect(failed).toMatch(/^PrismaClient/)
    // New calls go on at once, on a new engine, while the old one still has the open transaction.
    expect(await clients.withScope(office(b), (client) => client.idempotencyReceipt.count({ where: { requestHash: 'never asked before either' } }))).toBe(0)
    expect(await open).toBe('committed 1')
    // Told loudly, without the query or a value.
    expect(problems.map(({ kind }) => kind)).toEqual(['engine_retired'])
    expect(problems[0]!.message).not.toMatch(/never asked|requestHash|IdempotencyReceipt/)
  }, 30_000)
})
