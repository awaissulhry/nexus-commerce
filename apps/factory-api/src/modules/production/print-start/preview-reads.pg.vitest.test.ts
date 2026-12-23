import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { GRAIN_PERMISSIONS } from '@nexus/factory-domain/auth/grains/grains'
import { FACTORY_PERMISSIONS } from '@nexus/factory-domain/auth/permissions/catalogue'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { callerFor, type CommandCaller } from '../../../core/command'
import type { RequestContext } from '../../../core/context'
import { previewWith, printStartPreview } from './preview'

/**
 * The print's preview reads in one transaction and remembers what it read until something is written (core/remember-reads). It must say exactly what it
 * says when every question goes to the database, for every order of every seed and for people with different rights: the same work orders, problems,
 * words and order of them, or the same refusal. Run with `node scripts/factory/run-pg-tests.mjs preview-reads`.
 */
const SEED_DIR = fileURLToPath(new URL('../../../../../../packages/factory-db/seed', import.meta.url))
const NS = 'preview-reads'
const TENANT = seedUuid(NS, 'tenant')
let db: MigratedDatabase
let database: FactoryDatabase
let orders: { id: string; number: string }[]

const EVERYTHING = [...FACTORY_PERMISSIONS.assignable.map((one) => one.name), ...GRAIN_PERMISSIONS] as Permission[]
const without = (...away: string[]): Permission[] => EVERYTHING.filter((one) => !away.includes(one))
const caller = (permissions: readonly Permission[], scope: Partial<Grant> = {}): CommandCaller =>
  callerFor(database, { audience: 'office', tenantId: TENANT, actorId: newId(), requestId: newId(), grants: [{ permissions, companies: 'all', sites: 'all', parties: 'all', ...scope }] } as unknown as RequestContext)

const said = async (work: () => Promise<unknown>): Promise<unknown> => {
  try {
    return { answer: JSON.parse(JSON.stringify(await work())) as unknown }
  } catch (error) {
    return { refused: (error as Error).name, words: (error as Error).message }
  }
}

beforeAll(async () => {
  db = await migratedDatabase('preview_reads')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 6 } })
  for (const file of readdirSync(SEED_DIR).filter((name) => name.endsWith('.ts')).sort()) {
    const module = (await import(pathToFileURL(join(SEED_DIR, file)).href)) as { seed: (context: { db: FactoryDatabase; namespace: string }) => Promise<unknown> }
    await module.seed({ db: database, namespace: NS })
  }
  orders = (await db.admin.query(`SELECT id, number FROM "SalesOrder" WHERE "tenantId" = $1 ORDER BY number`, [TENANT])).rows as typeof orders
}, 600_000)
afterAll(async () => {
  await database?.close()
  await db?.close()
})

describe('the print’s preview', () => {
  it('says the same as when every question goes to the database, for every order and person', async () => {
    const people: Record<string, CommandCaller> = {
      everything: caller(EVERYTHING),
      noMeasures: caller(without('sales.measurements.view')),
      noOverride: caller(without('compliance.gates.override', 'product.release.override', 'product.styles.release')),
      noFiles: caller(without('files.read')),
      oneOtherCustomer: caller(EVERYTHING, { parties: [newId()] }),
      reader: caller(['orders.view', 'workorders.view']),
    }
    const met = new Set<string>()
    for (const [who, person] of Object.entries(people))
      for (const order of orders) {
        const now = await said(() => printStartPreview(person, order.id))
        expect(now, `${who} ${order.number}`).toEqual(await said(() => previewWith(person, order.id, (client) => client)))
        const answer = (now as { answer?: Pick<Awaited<ReturnType<typeof printStartPreview>>, 'state' | 'problems' | 'workOrders' | 'baskets'> }).answer
        if (answer?.workOrders.some((workOrder) => workOrder.workOrderId === null)) met.add('it makes a work order')
        if (answer && answer.baskets.count > 0) met.add('it makes baskets')
        met.add(answer ? `${who} ${answer.state}` : `${who} refused`)
        for (const problem of answer?.problems ?? []) met.add(problem.code)
      }
    // It met what it is for: writes between two same questions, orders in several states, problems of several kinds, and refusals.
    expect([...met]).toEqual(expect.arrayContaining(['it makes a work order', 'it makes baskets']))
    expect([...met].filter((one) => one.startsWith('everything ')).length).toBeGreaterThan(1)
    expect([...met].filter((one) => /^[A-Z_]+$/.test(one)).length).toBeGreaterThan(3)
    expect(met.has('reader refused') && met.has('oneOtherCustomer refused')).toBe(true)
  }, 400_000)

  it('also where the print makes the work order of one unit made to measure, whose measures nobody named yet', async () => {
    const everything = caller(EVERYTHING)
    const makes = async (order: { id: string }) => (await printStartPreview(everything, order.id)).workOrders.some((workOrder) => workOrder.workOrderId === null)
    let order: (typeof orders)[number] | undefined
    for (const one of orders) if (!order && (await makes(one))) order = one
    // The seeds have none: the order's first line becomes one, with the triggers off.
    const { rows } = await db.admin.query(`SELECT l.id, l."styleId", (SELECT s.size FROM "SalesOrderLineSize" s WHERE s."lineId" = l.id ORDER BY s.size LIMIT 1) AS size FROM "SalesOrderLine" l WHERE l."orderId" = $1 AND l.kind = 'SIZE_GRID' ORDER BY l.seq LIMIT 1`, [order!.id])
    const unit = rows[0] as { id: string; styleId: string; size: string | null }
    await db.admin.query('SET session_replication_role = replica')
    await db.admin.query(`DELETE FROM "SalesOrderLineSize" WHERE "lineId" = $1`, [unit.id])
    await db.admin.query(`UPDATE "SalesOrderLine" SET kind = 'MADE_TO_MEASURE', "measurementProfileId" = NULL, "baseSize" = $2, quantity = 1 WHERE id = $1`, [unit.id, unit.size])
    await db.admin.query(`UPDATE "Style" SET "mtmAllowed" = true WHERE id = $1`, [unit.styleId])
    await db.admin.query('SET session_replication_role = DEFAULT')
    for (const person of [everything, caller(without('sales.measurements.view'))]) {
      const now = await printStartPreview(person, order!.id)
      expect(now).toEqual(await previewWith(person, order!.id, (client) => client))
      expect(now.problems.map((problem) => problem.code)).toContain('MEASUREMENTS')
      expect(now.workOrders.some((workOrder) => workOrder.workOrderId === null)).toBe(true)
    }
  }, 120_000)
})
