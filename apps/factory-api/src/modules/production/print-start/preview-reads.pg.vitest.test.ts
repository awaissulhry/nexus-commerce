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
        const answer = (now as { answer?: { state: string; problems: { code: string }[] } }).answer
        met.add(answer ? `${who} ${answer.state}` : `${who} refused`)
        for (const problem of answer?.problems ?? []) met.add(problem.code)
      }
    // It met what it is for: orders in several states, problems of several kinds, and refusals.
    expect([...met].filter((one) => one.startsWith('everything ')).length).toBeGreaterThan(1)
    expect([...met].filter((one) => /^[A-Z_]+$/.test(one)).length).toBeGreaterThan(3)
    expect(met.has('reader refused') && met.has('oneOtherCustomer refused')).toBe(true)
  }, 400_000)
})
