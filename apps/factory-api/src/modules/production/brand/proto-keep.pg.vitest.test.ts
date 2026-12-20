import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { runProto, type ProtoFile, type ProtoOutcome } from '@nexus/factory-db/seed-proto'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { compareSnapshots, snapshot, type Snapshot } from '../../../../../../packages/factory-db/seed-proto/counts'
import type { Log } from '../../../core/queue'
import { KEEPER_ORDER_STATES } from './facts'
import { keepProtoOrders } from './proto-keep'

/**
 * owr-b-52 — `seed:proto-keep` on a REAL database: the WHOLE base seed (with its hand-written BrandOrderProduction rows), then a
 * pack file of this test's own (ONE confirmed order, through ctx.put as a lane writes it; the real lanes need the Owner's ot.* people,
 * which only people.mts makes through a running API — the full pack is the dry run's), then the keeper's nightly rule for the pack's
 * orders only. The pack order gets its BrandOrderProduction row; no row that was there changes (the pack's rule 9: on the base seed
 * alone the plain night changes 4 of them); the events name the pack order only; a second keep changes nothing.
 * Videos 2026-12-20 (PR-6): the base seed's own orders in production with no row (SEED-SO-0004, SEED-SO-W39-02) get theirs too, the
 * same way — no order in production is left without one (else the portal's "Mark urgent" answers "try again in a moment" for ever).
 * Run with `node scripts/factory/run-pg-tests.mjs modules/production/brand/proto-keep.pg`.
 */

/**
 * This test's pack file: one CONFIRMED order with goods lines (the keeper makes no row for an order without one), its facts and lines
 * copied from the base seed's SEED-SO-0004 (the base seed leaves that order without a row; the night makes it one).
 */
const ONE_ORDER: ProtoFile = {
  name: '00-one-order.ts',
  run: (ctx) =>
    ctx.inTenant(async (client) => {
      const like = await client.salesOrder.findFirstOrThrow({
        where: { number: 'SEED-SO-0004' },
        select: { id: true, companyId: true, partyId: true, currency: true, language: true, taxMode: true, billTo: true, shipTo: true, paymentTerms: true, paymentTermsId: true, orderDate: true, requestedDate: true, promiseDate: true, originalPromiseDate: true, createdById: true },
      })
      const { id: likeId, ...facts } = like
      const { id: orderId } = await ctx.put(client, 'SalesOrder', 'order:keep-test', (id) =>
        client.salesOrder.create({
          data: { ...withoutNulls(facts), id, number: 'PROTO-SO-KEEP', status: 'CONFIRMED', createdAt: ctx.ago({ days: 1 }), updatedAt: ctx.ago({ days: 1 }) } as Parameters<typeof client.salesOrder.create>[0]['data'],
          select: { id: true },
        }),
      )
      const lines = await client.salesOrderLine.findMany({ where: { orderId: likeId }, orderBy: { id: 'asc' } })
      for (const [index, line] of lines.entries()) {
        const { id: _lineId, orderId: _likeOrderId, createdAt: _createdAt, updatedAt: _updatedAt, ...rest } = line
        await ctx.put(client, 'SalesOrderLine', `order:keep-test:line:${index + 1}`, (id) =>
          client.salesOrderLine.create({ data: { ...withoutNulls(rest), id, orderId } as Parameters<typeof client.salesOrderLine.create>[0]['data'], select: { id: true } }),
        )
      }
    }),
}

/** A copied row without its empty fields (Prisma takes no plain null for a JSON field). */
function withoutNulls<T extends object>(row: T): Partial<T> {
  return Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null)) as Partial<T>
}

/** Every order in production (the keeper's states) with no BrandOrderProduction row, with its number. */
async function withoutRow(): Promise<{ id: string; number: string }[]> {
  return (await db.admin.query(`SELECT o.id::text AS id, o.number FROM "SalesOrder" o WHERE o.status::text = ANY($1::text[]) AND NOT EXISTS (SELECT 1 FROM "BrandOrderProduction" b WHERE b."salesOrderId" = o.id) ORDER BY o.number`, [[...KEEPER_ORDER_STATES]])).rows
}

const SEED_DIR = join(import.meta.dirname, '../../../../../../packages/factory-db/seed')
const silent: Log = { info: () => {}, warn: () => {}, error: () => {} }
let db: MigratedDatabase
let factory: FactoryDatabase
let pack: ProtoOutcome
let afterKeep: Snapshot

beforeAll(async () => {
  db = await migratedDatabase('protokeep')
  factory = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  for (const file of readdirSync(SEED_DIR).filter((name) => name.endsWith('.ts')).sort()) {
    const module = (await import(pathToFileURL(join(SEED_DIR, file)).href)) as { seed: (context: { db: FactoryDatabase; namespace: string }) => Promise<unknown> }
    await module.seed({ db: factory, namespace: 'seed' })
  }
  pack = await runProto(factory, { files: [ONE_ORDER] })
}, 600_000)

afterAll(async () => {
  await factory?.close()
  await db?.close()
}, 60_000)

describe('owr-b-52: the pack\'s orders get their production state the keeper\'s way', () => {
  it('each pack order in production gets its row, and every other order in production without one; no row that was there changes; the events name those orders only', async () => {
    const packOrders = pack.records.filter((record) => record.table === 'SalesOrder').map((record) => record.id)
    expect(packOrders.length).toBeGreaterThan(0)
    // PR-6: the base seed's orders in production that have no row (it writes rows only; no event reaches the keeper).
    const base = (await withoutRow()).filter((order) => !packOrders.includes(order.id))
    expect(base.map((order) => order.number)).toEqual(expect.arrayContaining(['SEED-SO-0004', 'SEED-SO-W39-02']))
    const before = await snapshot(db.url('postgres'))
    const startedAt = new Date()
    const run = await keepProtoOrders(factory, silent, pack.records)
    afterKeep = await snapshot(db.url('postgres'))

    const inProduction = (await db.admin.query(`SELECT id::text FROM "SalesOrder" WHERE id = ANY($1::uuid[]) AND status::text = ANY($2::text[])`, [packOrders, [...KEEPER_ORDER_STATES]])).rows.map((row: { id: string }) => row.id)
    expect(inProduction.length).toBeGreaterThan(0)
    expect(run).toMatchObject({ packOrders: packOrders.length, withoutRow: base.length, orders: inProduction.length + base.length, failed: 0 })
    const kept = (await db.admin.query(`SELECT "salesOrderId"::text AS id FROM "BrandOrderProduction" WHERE "salesOrderId" = ANY($1::uuid[])`, [inProduction])).rows.map((row: { id: string }) => row.id)
    expect(kept.sort()).toEqual([...inProduction].sort())
    // No order in production is left without its row: the urgency commands' NOT_KEPT ("try again in a moment") cannot stay.
    expect(await withoutRow()).toEqual([])

    const report = compareSnapshots(before, afterKeep, false)
    expect(report.problems).toEqual([])
    expect(report.growth).toContainEqual(['BrandOrderProduction', inProduction.length + base.length])

    const named = [...packOrders, ...base.map((order) => order.id)]
    const subjects = (await db.admin.query(`SELECT DISTINCT type, subject FROM "OutboxEvent" WHERE "occurredAt" >= $1`, [startedAt])).rows as { type: string; subject: string }[]
    expect(subjects.length).toBeGreaterThan(0)
    for (const event of subjects) {
      expect(event.type).toMatch(/^brand_production\.(stage_reached|health_changed)$/)
      expect(named).toContain(event.subject)
    }
  })

  it('a second keep changes nothing', async () => {
    const run = await keepProtoOrders(factory, silent, pack.records)
    expect(run).toMatchObject({ changed: 0, failed: 0, withoutRow: 0 })
    expect(compareSnapshots(afterKeep, await snapshot(db.url('postgres')), true)).toEqual({ growth: [], problems: [], volatile: [] })
  })
})
