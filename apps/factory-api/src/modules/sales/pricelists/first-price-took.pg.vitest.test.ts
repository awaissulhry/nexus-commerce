import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedCompliance } from '../../../../../../packages/factory-db/seed/compliance'
import { seed as seedCosting } from '../../../../../../packages/factory-db/seed/costing'
import { seed as seedSales } from '../../../../../../packages/factory-db/seed/sales'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'

/** The way back of a first price says how many orders and quotations took the price meanwhile: they keep it. With the seed's own order and quotations. */
let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
const NS = 'first-price-took-seed'
const tenant = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const WRITER: readonly Permission[] = ['pricelists.view', 'pricelists.manage', 'parties.view', 'parties.manage', 'product.styles.view', 'money.price']
const session: SessionContext = { audience: 'office', tenantId: tenant, actorId: newId(), grants: [{ permissions: [...WRITER], companies: 'all', sites: 'all', parties: 'all' }] }

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
async function press(url: string, payload: unknown, status: number): Promise<Json> {
  const response = await app.inject({ method: 'POST', url, payload: payload as object })
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
/** Made-up rows as they would stand after a customer ordered; no trigger of the order's own life is asked. */
async function asIf(tables: readonly string[], work: () => Promise<unknown>): Promise<void> {
  for (const table of tables) await admin(`ALTER TABLE "${table}" DISABLE TRIGGER ALL`)
  await work()
  for (const table of tables) await admin(`ALTER TABLE "${table}" ENABLE TRIGGER ALL`)
}

beforeAll(async () => {
  db = await migratedDatabase('first_price_took')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: NS })
  await seedCompliance({ db: database, namespace: NS })
  await seedCosting({ db: database, namespace: NS })
  await seedSales({ db: database, namespace: NS })
  app = await buildApp({ environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET }, { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator(() => session) })
}, 120_000)
afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
})

describe('the way back of a first price', () => {
  it('says how many orders and quotations took it meanwhile, an older order that got it since too; one of before and one of another price do not count', async () => {
    const jacket = seedUuid(NS, 'product:style:JKT-01')
    const style = newId()
    const columns = (await admin<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_name = 'Style' AND is_generated = 'NEVER' AND column_name NOT IN ('id', 'code', 'companyId', 'brandPartyId')`)).map((row) => `"${row.column_name}"`).join(', ')
    await admin(`INSERT INTO "Style" (id, code, "companyId", ${columns}) SELECT $1, 'T-TOOK', NULL, ${columns} FROM "Style" WHERE id = $2`, [style, jacket])
    const [order] = await admin(`SELECT o.id, l.id AS "lineId", o.status FROM "SalesOrder" o JOIN "SalesOrderLine" l ON l."orderId" = o.id WHERE o."companyId" = $1 LIMIT 1`, [companyA])
    const [quote] = await admin(`SELECT q.id, l.id AS "lineId" FROM "Quote" q JOIN "QuoteVersion" v ON v."quoteId" = q.id JOIN "QuoteLine" l ON l."versionId" = v.id WHERE q."companyId" = $1 LIMIT 1`, [companyA])
    expect([order, quote].every(Boolean), 'the seed has an order and a quotation').toBe(true)
    const again = async (): Promise<Json> => press('/sales/first-price', { companyId: companyA, styleId: style, unitPrice: '41.5' }, 201)
    const back = (made: Json): Promise<Json> => press(`/sales/first-price/${made.entryId}/take-back`, {}, 200)
    const TABLES = ['SalesOrder', 'SalesOrderLine', 'QuoteLine']

    expect(await back(await again())).toEqual({ undone: true, took: 0 })

    let made = await again()
    await asIf(TABLES, async () => {
      await admin(`UPDATE "SalesOrder" SET "createdAt" = now() - interval '1 day', "updatedAt" = now() + interval '1 second' WHERE id = $1`, [order!.id])
      await admin(`UPDATE "SalesOrderLine" SET "styleId" = $2, "unitPrice" = 41.5, "takenOut" = false WHERE id = $1`, [order!.lineId, style])
      await admin(`UPDATE "QuoteLine" SET "styleId" = $2, "unitPrice" = 41.5, "updatedAt" = now() + interval '1 second' WHERE id = $1`, [quote!.lineId, style])
    })
    expect(await back(made)).toEqual({ undone: true, took: 2 })

    made = await again()
    await asIf(TABLES, async () => {
      await admin(`UPDATE "SalesOrder" SET "updatedAt" = now() - interval '1 day' WHERE id = $1`, [order!.id])
      await admin(`UPDATE "QuoteLine" SET "unitPrice" = 40, "updatedAt" = now() + interval '1 second' WHERE id = $1`, [quote!.lineId])
    })
    expect(await back(made)).toEqual({ undone: true, took: 0 })
  })
})
