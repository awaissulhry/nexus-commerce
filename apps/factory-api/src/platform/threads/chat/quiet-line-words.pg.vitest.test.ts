import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedPortalAuth } from '../../../../../../packages/factory-db/seed/portal-auth'
import { seed as seedPortalSales } from '../../../../../../packages/factory-db/seed/portal-sales'
import { seed as seedProduct } from '../../../../../../packages/factory-db/seed/product'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor, command } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { writeQuietLine } from '../quiet-lines'
import { ensureThread, writeMessage } from '../threads'

/**
 * owr-s1-1 step 5 (S1 THE CHAT; S1-contract § 1 "Office feed only"; look row r10, walk 110 "You added a line: <words>, <n> piece(s)"):
 * the office's quiet line of a Lines save names its line — its words and pieces — through the app's real thread route on a throwaway
 * PostgreSQL 17 database from the migrations, on the factory-db seeds up to the customer portal. The quiet lines are written by THE
 * writer (writeQuietLine) with the arguments the office Lines save gives them (modules/sales/orders/amend.ts: `{ lineId }`). Every
 * name is made up. Run with `node scripts/factory/run-pg-tests.mjs platform/threads/chat/quiet-line-words`.
 */

vi.setConfig({ testTimeout: 120_000 })

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const NS = 'owr-s1-quiet-words'
const id = (key: string): string => seedUuid(NS, key)
const tenant = id('tenant')
const P1 = id('party:P1')
const grant = (permissions: readonly string[], parties: Grant['parties'] = 'all'): Grant => ({ permissions: permissions as Permission[], companies: 'all', sites: 'all', parties })
let SESSIONS: Record<string, () => SessionContext> = {}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const get = (who: string, url: string) => app.inject({ method: 'GET', url, headers: { 'x-test-session': who } })
const seeded = { owner: '', so1: '', so3: '', ownLine: { id: '', words: '', pieces: 0 }, otherLine: '' }

async function quiet(eventKey: 'quiet.lineAdded' | 'quiet.lineChanged' | 'quiet.lineTakenOut', lineId: string): Promise<string> {
  const caller = callerFor(database, { audience: 'office', tenantId: tenant, actorId: seeded.owner, grants: [], requestId: newId() })
  const { result } = await command(caller, { name: 'orders.amend', input: { test: newId() } }, async (tools) => writeQuietLine(tools, { record: { type: 'SalesOrder', id: seeded.so1 }, eventKey, eventArgs: { lineId }, actorId: seeded.owner }))
  return result!
}

beforeAll(async () => {
  db = await migratedDatabase('owr_s1_quiet_words')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 6 } })
  const core = await seedCore({ db: database, namespace: NS })
  await seedProduct({ db: database, namespace: NS })
  await seedPortalSales({ db: database, namespace: NS })
  const portal = await seedPortalAuth({ db: database, namespace: NS })
  seeded.owner = core.actorId
  const order = async (number: string) => (await admin<{ id: string }>(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND number = $2`, [tenant, number]))[0]!.id
  seeded.so1 = await order('SEED-SO-0001')
  seeded.so3 = await order('SEED-SO-0003')
  const line = (await admin<{ id: string; description: string | null; quantity: number; style: string; colour: string }>(
    `SELECT l.id, l.description, l.quantity, s.name AS style, c.name AS colour FROM "SalesOrderLine" l JOIN "Style" s ON s.id = l."styleId" JOIN "Colourway" c ON c.id = l."colourwayId" WHERE l."orderId" = $1 ORDER BY l.seq LIMIT 1`,
    [seeded.so1],
  ))[0]!
  seeded.ownLine = { id: line.id, words: line.description?.trim() || [line.style, line.colour].filter((part) => part && part.trim() !== '').join(' '), pieces: line.quantity }
  seeded.otherLine = (await admin<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1`, [seeded.so3]))[0]!.id
  SESSIONS = {
    owner: () => ({ audience: 'office', tenantId: tenant, actorId: seeded.owner, grants: [grant(['home.view', 'threads.read', 'threads.post', 'files.read', 'orders.view', 'money.price'])] }),
    portal: () => ({ audience: 'partner', tenantId: tenant, actorId: portal.userIds.p1Buyer, partyId: P1, grants: [grant(['threads.read', 'files.read'], [P1])] }),
  }
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null) },
  )
}, 900_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('the office feed names the line of a Lines save\'s quiet line', () => {
  it('after a Lines save that adds a line, the office feed\'s quiet line reads line { words, pieces }; no price key', async () => {
    const quietId = await quiet('quiet.lineAdded', seeded.ownLine.id)
    const read = await get('owner', `/threads/SalesOrder/${seeded.so1}?limit=200`)
    expect(read.statusCode, read.body).toBe(200)
    const message = (read.json().messages as Json[]).find((row) => row.id === quietId)!
    expect(message.event).toMatchObject({ key: 'quiet.lineAdded', args: { lineId: seeded.ownLine.id }, line: { words: seeded.ownLine.words, pieces: seeded.ownLine.pieces } })
    expect(Object.keys(message.event.line).sort()).toEqual(['pieces', 'words'])
    expect(JSON.stringify(message.event)).not.toMatch(/price|amount|unitPrice|net/i)
  })

  it('a lineId of another order → line null', async () => {
    // An ordinary note between them, so the two quiet lines are never grouped into one.
    const caller = callerFor(database, { audience: 'office', tenantId: tenant, actorId: seeded.owner, grants: [], requestId: newId() })
    await command(caller, { name: 'test.note', input: { test: newId() } }, async (tools) => {
      const { thread } = await ensureThread(tools, { type: 'SalesOrder', id: seeded.so1 }, seeded.owner)
      return (await writeMessage(tools, thread, { direction: 'INTERNAL_NOTE', channel: 'APP', author: { kind: 'USER', id: seeded.owner, name: 'Seed Owner' }, bodyText: 'Made-up: between two quiet lines.' })).id
    })
    const quietId = await quiet('quiet.lineChanged', seeded.otherLine)
    const read = await get('owner', `/threads/SalesOrder/${seeded.so1}?limit=200`)
    const message = (read.json().messages as Json[]).find((row) => row.id === quietId)!
    expect(message.event).toMatchObject({ key: 'quiet.lineChanged', line: null })
    // A line that is gone (taken out and removed): none either.
    const goneId = await quiet('quiet.lineTakenOut', newId())
    const after = await get('owner', `/threads/SalesOrder/${seeded.so1}?limit=200`)
    expect((after.json().messages as Json[]).find((row) => row.id === goneId)?.event ?? { line: null }).toMatchObject({ line: null })
  })

  it('the portal feed answers no `line` key', async () => {
    const read = await get('portal', `/threads/SalesOrder/${seeded.so1}?limit=200`)
    expect(read.statusCode, read.body).toBe(200)
    const quietLines = (read.json().messages as Json[]).filter((row) => row.event)
    expect(quietLines.length).toBeGreaterThan(0)
    for (const row of quietLines) {
      expect(row.event).not.toHaveProperty('line')
      expect(row.event).not.toHaveProperty('who')
    }
  })
})
