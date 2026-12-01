import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'

/**
 * owr-s2-39a (look round 7 W-14f; prototype ship.js:169 the claim row "<b>Complaint</b> · <its words> <small>who · when · shipment</small>")
 * — GET /sales/orders/:orderId/links, ADDITIVE: each complaint and return of the order carries its words and who logged it. Through the
 * app's real routes on a throwaway PostgreSQL 17 database from the migrations (the runtime login: row-level security is real), tenant A
 * from EVERY seed. All words are made up.
 *   - a complaint's words = its description; a return's = the customer's note, else its first line's reason note; `by` = its creator;
 *   - the brand wall: customer B's complaint words never reach customer A's order (W27), and B's rep finds no order;
 *   - the money grain: the answer has no price field (a return line's unit price, credit and fee are never read);
 *   - without the complaint / return rights: no list, so no words.
 * Run with `node scripts/factory/run-pg-tests.mjs owr-s2-39a-claims`.
 */

type Json = Record<string, any>
const SEED_DIR = fileURLToPath(new URL('../../../../../../packages/factory-db/seed', import.meta.url))
const NS = 'owr-s2-39a-claims'
let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const A = { tenant: seedUuid(NS, 'tenant') }
const grant = (permissions: readonly string[], scope: Partial<Grant> = {}): Grant => ({ permissions: permissions as Permission[], companies: 'all', sites: 'all', parties: 'all', ...scope })
const office = (grants: Grant[]): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants })
// Sales: the order and its after-sales lists, no price grain (orders.prices) — the read draws no price for anybody.
const SALES = ['orders.view', 'quality.complaints.view', 'sales.returns.view']
const SESSIONS: Record<string, SessionContext> = {}

const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const one = async <T = Json>(sql: string, values: unknown[] = []): Promise<T> => (await admin<T>(sql, values))[0]!
const get = (session: string, url: string) => app.inject({ method: 'GET', url, headers: { 'x-test-session': session } })
async function links(session: string, orderId: string): Promise<Json> {
  const response = await get(session, `/sales/orders/${orderId}/links`)
  expect(response.statusCode, response.body).toBe(200)
  return response.json() as Json
}
/** Every key of an answer, deep. */
const keysOf = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap(keysOf) : value !== null && typeof value === 'object' ? Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)]) : [])

let order: { id: string; partyId: string; companyId: string }
let other: { id: string; partyId: string; companyId: string }

beforeAll(async () => {
  db = await migratedDatabase('owr_s239a_claims')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 6 } })
  for (const file of readdirSync(SEED_DIR).filter((name) => name.endsWith('.ts')).sort()) {
    const module = (await import(pathToFileURL(join(SEED_DIR, file)).href)) as { seed: (context: { db: FactoryDatabase; namespace: string }) => Promise<unknown> }
    await module.seed({ db: database, namespace: NS })
  }
  order = await one(`SELECT o.id, o."partyId", o."companyId" FROM "SalesOrder" o JOIN "Complaint" c ON c."salesOrderId" = o.id WHERE c."tenantId" = $1 AND c.number = 'SEED-CMP-0001'`, [A.tenant])
  other = await one(`SELECT id, "partyId", "companyId" FROM "SalesOrder" WHERE "tenantId" = $1 AND "partyId" <> $2 ORDER BY number LIMIT 1`, [A.tenant, order.partyId])
  SESSIONS.sales = office([grant(SALES)])
  SESSIONS.manager = office([grant(['orders.view'])])
  SESSIONS.otherRep = office([grant(SALES, { parties: [other.partyId] })])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 240_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
})

describe('the claim rows\' words and who (additive)', () => {
  it('a complaint says its description and who logged it (its creator\'s name; null: not known)', async () => {
    const answer = await links('sales', order.id)
    const stored = await admin<{ id: string; description: string; name: string | null; createdById: string | null }>(
      `SELECT c.id, c.description, c."createdById", u."displayName" AS name FROM "Complaint" c LEFT JOIN "User" u ON u.id = c."createdById" WHERE c."tenantId" = $1 AND c."partyId" = $2 AND c."salesOrderId" = $3`,
      [A.tenant, order.partyId, order.id],
    )
    expect(stored.length).toBeGreaterThan(0)
    for (const row of stored) {
      const shown = answer.complaints.find((entry: Json) => entry.id === row.id)
      expect(shown, row.id).toBeTruthy()
      expect(shown.text).toBe(row.description)
      expect(shown.by).toEqual(row.name !== null && row.createdById !== null ? { id: row.createdById, name: row.name } : null)
    }
  })

  it('a return says the customer\'s note, else its first line\'s reason note (null: none), and who made it', async () => {
    const answer = await links('sales', order.id)
    expect(answer.returns.length).toBeGreaterThan(0)
    for (const shown of answer.returns as Json[]) {
      const row = await one<{ note: string | null; first: string | null; name: string | null; createdById: string | null }>(
        `SELECT r."customerNote" AS note, u."displayName" AS name, r."createdById",
                (SELECT l."reasonNote" FROM "ReturnLine" l WHERE l."returnId" = r.id AND l."reasonNote" IS NOT NULL AND btrim(l."reasonNote") <> '' ORDER BY l.seq LIMIT 1) AS first
           FROM "ReturnAuthorisation" r LEFT JOIN "User" u ON u.id = r."createdById" WHERE r.id = $1`,
        [shown.id],
      )
      expect(shown.text).toBe(row.note?.trim() || row.first?.trim() || null)
      expect(shown.by).toEqual(row.name !== null && row.createdById !== null ? { id: row.createdById, name: row.name } : null)
    }
    // A return the office made with words on its line (the ONE claim window's "What is wrong?"): those words come back. Its lines change
    // only before the goods arrive (the database's own guard), so a return still waiting for its goods is taken; none in the seeds: one
    // whose first line already has words, its customer's note taken off.
    const ids = (answer.returns as Json[]).map((entry) => entry.id as string)
    const waiting = await admin<{ id: string }>(`SELECT id FROM "ReturnAuthorisation" WHERE id = ANY($1::uuid[]) AND "receivedAt" IS NULL ORDER BY "requestedAt" LIMIT 1`, [ids])
    if (waiting[0]) {
      const id = waiting[0].id
      await admin(`UPDATE "ReturnAuthorisation" SET "customerNote" = NULL WHERE id = $1`, [id])
      await admin(`UPDATE "ReturnLine" SET "reasonNote" = 'Made-up words: the left sleeve is short.' WHERE id = (SELECT id FROM "ReturnLine" WHERE "returnId" = $1 ORDER BY seq LIMIT 1)`, [id])
      expect(((await links('sales', order.id)).returns as Json[]).find((entry) => entry.id === id)!.text).toBe('Made-up words: the left sleeve is short.')
    } else {
      const noted = await admin<{ id: string; first: string }>(
        `SELECT r.id, l."reasonNote" AS first FROM "ReturnAuthorisation" r JOIN LATERAL (SELECT "reasonNote" FROM "ReturnLine" WHERE "returnId" = r.id AND "reasonNote" IS NOT NULL AND btrim("reasonNote") <> '' ORDER BY seq LIMIT 1) l ON true WHERE r.id = ANY($1::uuid[]) LIMIT 1`,
        [ids],
      )
      expect(noted.length, 'a seeded return with words on a line').toBeGreaterThan(0)
      await admin(`UPDATE "ReturnAuthorisation" SET "customerNote" = NULL WHERE id = $1`, [noted[0]!.id])
      expect(((await links('sales', order.id)).returns as Json[]).find((entry) => entry.id === noted[0]!.id)!.text).toBe(noted[0]!.first.trim())
    }
  })

  it('the brand wall (W27): customer B\'s complaint words never reach customer A\'s order; B\'s rep finds no order of A', async () => {
    const template = await one(`SELECT "companyId" FROM "Complaint" WHERE number = 'SEED-CMP-0001' AND "tenantId" = $1`, [A.tenant])
    const words = `Made-up words of customer B ${newId()}`
    await admin(
      `INSERT INTO "Complaint" (id, "tenantId", "companyId", "partyId", number, channel, "receivedAt", description, "salesOrderId", status)
       VALUES ($1, $2, $3, $4, 'SEED-CMP-9902', 'EMAIL', now(), $5, $6, 'NEW')`,
      [newId(), A.tenant, other.companyId ?? template.companyId, other.partyId, words, other.id],
    ).catch(() => null)
    const answer = await links('sales', order.id)
    expect(JSON.stringify(answer)).not.toContain(words)
    expect(JSON.stringify(answer)).not.toContain('SEED-CMP-9902')
    expect((await get('otherRep', `/sales/orders/${order.id}/links`)).statusCode).toBe(404)
  })

  it('the money grain: no price field in the answer (sales, the claim rows included); without the rights no list and no words', async () => {
    const answer = await links('sales', order.id)
    expect(keysOf(answer).filter((key) => /price|cost|margin|credit|fee|amount/i.test(key))).toEqual([])
    const manager = await links('manager', order.id)
    expect(manager.complaints).toBeNull()
    expect(manager.returns).toBeNull()
  })
})
