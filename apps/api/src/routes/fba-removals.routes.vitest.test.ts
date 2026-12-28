/**
 * The doors of Outbound › Removals and of Stock › Amazon FBA.
 *
 *   permission  removals: `inbound.manage` for both; stock: `inventory.view` to read, `inventory.adjust` to ask Amazon now
 *   fee         reaches the reader only when the person may see fees
 *   double      "Expect it in Inbound" and "Copy into a new draft" are keyed: one key runs once, a resend replays the answer
 *   never       no address of the API asks Amazon to take pieces out
 *
 * The real route plugins and hooks on real SQL (PGlite: the command receipts); the services are spies.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { FEATURES as F, FIELDS } from '@nexus/shared/permissions'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../lib/auth/audit.js', () => ({ writeAuthAudit: vi.fn(async () => undefined) }))
vi.mock('../services/fba-removal/read.service.js', async (real) => ({ ...(await real<object>()), readRemovals: vi.fn(async () => ({ rows: [] })) }))
vi.mock('../services/fba-removal/arrival.service.js', async (real) => ({ ...(await real<object>()), expectParcel: vi.fn(async () => ({ shipmentId: 'in-1', made: true })) }))
vi.mock('../services/fba-read-now.service.js', () => ({ readFbaReadNow: vi.fn(async () => ({ running: false })), askAmazonNow: vi.fn(async () => ({ started: true })) }))
vi.mock('../services/fba-ledger/centres.service.js', () => ({ readCentres: vi.fn(async () => ({ centres: [] })) }))
vi.mock('../services/fba-ledger/compare.service.js', async (real) => ({ ...(await real<object>()), readCompare: vi.fn(async () => ({ rows: [] })) }))

import { rbacHook } from '../lib/auth/rbac-hook.js'
import { COMMAND_SCOPE_ROUTES, registerCommandIdempotency } from '../lib/command-idempotency.js'
import { RemovalArrivalError, expectParcel } from '../services/fba-removal/arrival.service.js'
import { readRemovals } from '../services/fba-removal/read.service.js'
import { askAmazonNow } from '../services/fba-read-now.service.js'
import { readCompare } from '../services/fba-ledger/compare.service.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
let app: FastifyInstance
type Json = any
async function call(method: 'GET' | 'POST', url: string, rights: string[], headers: Record<string, string> = {}): Promise<{ status: number; body: Json }> {
  const r = await app.inject({ method, url, ...(method === 'POST' ? { payload: {} } : {}), headers: { 'x-test-permissions': rights.join(','), ...headers } })
  return { status: r.statusCode, body: r.body ? r.json() : null }
}

beforeAll(async () => {
  database = await formulaDatabase()
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => {
    const named = request.headers['x-test-permissions']
    request.__sessionLoaded = true
    request.authUser = { id: 'u-marco', email: 'marco@example.test', roleKeys: [] } as never
    request.__rbacResolved = { isOwner: false, permissions: new Set(typeof named === 'string' ? named.split(',') : []) } as never
    withWorkspace(business, done)
  })
  app.addHook('preHandler', rbacHook)
  registerCommandIdempotency(app)
  await app.register((await import('./fba-removals.routes.js')).default, { prefix: '/api' })
  await app.register((await import('./fba-stock.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
beforeEach(() => { vi.stubEnv('NEXUS_RBAC_MODE', 'enforce'); vi.clearAllMocks() })
afterAll(async () => { vi.unstubAllEnvs(); await app?.close(); await database?.close() })

const REMOVALS = '/api/fulfillment/fba/removals'
const EXPECT = `${REMOVALS}/parcels/p1/expect`

describe('removals', () => {
  it('asks for the right of Inbound; the query is read; the fee only for who may see fees', async () => {
    expect((await call('GET', REMOVALS, [F.inventoryView])).status).toBe(403)
    expect((await call('POST', EXPECT, [F.inventoryView])).status).toBe(403)
    expect((await call('GET', `${REMOVALS}?view=done&q=bag&type=dispose&arrive=1&page=2&pageSize=25`, [F.inboundManage])).status).toBe(200)
    expect(readRemovals).toHaveBeenLastCalledWith({ view: 'done', q: 'bag', type: 'DISPOSE', arrive: true, page: 2, pageSize: 25 }, false)
    await call('GET', REMOVALS, [F.inboundManage, FIELDS.financialsFeesView])
    expect(readRemovals).toHaveBeenLastCalledWith(expect.objectContaining({ view: 'open', page: 1, pageSize: 50 }), true)
  })

  it('one press, one arrival: the same key runs once; the person is the session’s; a refusal keeps its words', async () => {
    const key = { 'idempotency-key': 'test-removal-key-0001' }
    expect(await call('POST', EXPECT, [F.inboundManage], key)).toEqual({ status: 200, body: { shipmentId: 'in-1', made: true } })
    expect(await call('POST', EXPECT, [F.inboundManage], key)).toEqual({ status: 200, body: { shipmentId: 'in-1', made: true } })
    expect(expectParcel).toHaveBeenCalledTimes(1)
    expect(expectParcel).toHaveBeenCalledWith('p1', 'u-marco')
    vi.mocked(expectParcel).mockRejectedValueOnce(new RemovalArrivalError(409, 'no_pieces', 'Amazon names no pieces.'))
    expect(await call('POST', EXPECT, [F.inboundManage])).toEqual({ status: 409, body: { error: 'Amazon names no pieces.', code: 'no_pieces' } })
    expect(COMMAND_SCOPE_ROUTES).toEqual(expect.arrayContaining(['/api/fba/inbound/plans/:id/copy', '/api/fulfillment/fba/removals/parcels/:id/expect']))
  })
})

describe('Stock › Amazon FBA', () => {
  it('reads with "see stock"; asking Amazon now takes "adjust stock"', async () => {
    for (const path of ['fba-read', 'fba-centres', 'fba-compare?state=missing&q=bag']) expect((await call('GET', `/api/stock/${path}`, [F.inventoryView])).status).toBe(200)
    expect(readCompare).toHaveBeenLastCalledWith({ state: 'missing', q: 'bag', page: 1, pageSize: 50 })
    expect((await call('POST', '/api/stock/fba-read', [F.inventoryView])).status).toBe(403)
    expect(await call('POST', '/api/stock/fba-read', [F.inventoryAdjust, F.inventoryView])).toEqual({ status: 202, body: { started: true } })
    vi.mocked(askAmazonNow).mockResolvedValueOnce({ started: false, code: 'too_soon', error: 'x' }).mockResolvedValueOnce({ started: false, code: 'running', error: 'y' })
    expect((await call('POST', '/api/stock/fba-read', [F.inventoryAdjust])).status).toBe(429)
    expect((await call('POST', '/api/stock/fba-read', [F.inventoryAdjust])).status).toBe(409)
  })
})

describe('the hardest rule', () => {
  it('no code of the API asks Amazon to take pieces out of FBA', () => {
    const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : /\.ts$/.test(f) && !/\.test\.ts$/.test(f) ? [p] : [] })
    const guilty = files(join(__dirname, '..')).filter((f) => /FBA_CREATE_REMOVAL|FBA_REMOVAL_FEED_TYPE|buildFbaRemovalFlatFile/.test(readFileSync(f, 'utf8')))
    expect(guilty).toEqual([])
  })
})
