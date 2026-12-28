/**
 * Returns › Claims for a person who may not see money. Amazon pays what the goods cost us, so the sum of such a claim is our cost:
 * it stands in no answer for them, not in the list, the sums, the text or the return window (25 December 2026).
 * Real SQL (PGlite) and the real routes with the real money filter; no channel is called.
 */
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import type { ClaimDetail, ClaimsView } from '@nexus/shared/returns'

const holder = vi.hoisted(() => ({ client: null as unknown as Record<PropertyKey, unknown> }))
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_target, key) => Reflect.get(holder.client, key) }) }))
vi.mock('../lib/queue.js', async () => (await import('../test-support/returns-app.js')).noQueue(() => vi.fn()))
const { formulaDatabase } = await import('../test-support/formula-database.js')
const { business, inside, returnsShop, PERSON } = await import('../test-support/returns-app.js')
const { withWorkspace } = await import('../lib/workspace-context.js')
const { financialFilterHook } = await import('../lib/auth/field-filter.js')

let database: Awaited<ReturnType<typeof formulaDatabase>>
let app: FastifyInstance
let rights = new Set<string>()
let returnId = ''
const before = { workspaces: process.env.NEXUS_WORKSPACES_ENABLED, rbac: process.env.NEXUS_RBAC_MODE }
const get = async <T,>(url: string) => { const r = await app.inject({ url: `/api/returns/desk${url}` }); expect(r.statusCode, r.body).toBe(200); return { text: r.body, body: r.json() as T } }

beforeAll(async () => {
  process.env.NEXUS_WORKSPACES_ENABLED = '1'
  process.env.NEXUS_RBAC_MODE = 'enforce'
  database = await formulaDatabase()
  holder.client = database.client as never
  const shop = await returnsShop(database)
  // One piece that costs us 20.00 and sells for 50.00, broken by Amazon.
  const order = await shop.order({ channel: 'AMAZON', fulfillmentMethod: 'FBA' })
  returnId = await shop.ret(order, { isFbaReturn: true, channelDisposition: 'WAREHOUSE_DAMAGED' })
  const { findClaims } = await import('../services/returns/desk/claims.js')
  await inside(() => findClaims())
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => {
    Object.assign(request, { authUser: { id: PERSON.id }, __rbacResolved: { isOwner: false, permissions: rights } })
    withWorkspace(business, done)
  })
  app.addHook('preSerialization', financialFilterHook)
  await app.register((await import('./returns-desk.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 240_000)
afterAll(async () => {
  await app?.close(); await database?.close()
  for (const [key, value] of [['NEXUS_WORKSPACES_ENABLED', before.workspaces], ['NEXUS_RBAC_MODE', before.rbac]] as const) { if (value === undefined) delete process.env[key]; else process.env[key] = value }
}, 60_000)

it('🔴 without the right to see money no answer tells what the goods cost us', async () => {
  rights = new Set(['returns.view', 'orders.view'])
  const list = await get<ClaimsView>('/claims')
  expect(list.body.rows[0]).toMatchObject({ kind: 'AMAZON_STOCK', amount: null, amountHidden: true })
  expect(list.body).toMatchObject({ sums: { toAsk: 0, endsIn7Days: 0 }, sumsHidden: true })
  const one = await get<ClaimDetail>(`/claims/${list.body.rows[0].id}`)
  expect(one.body.row).toMatchObject({ amount: null, amountHidden: true })
  expect(one.body.text.en).not.toContain('We ask for')
  const window = await get(`/${returnId}`)
  // An id ("cmy66da920000b32v…") and a clock time can hold these digits too: they are no money.
  const noIds = (text: string) => text.replace(/\bc[a-z0-9]{24}\b/g, 'ID').replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'TIME')
  expect(noIds('{"id":"cmy66da920000b32v6bre0o13","at":"2026-12-27T18:21:20.001Z","cents":2000}')).toBe('{"id":"ID","at":"TIME","cents":2000}')
  for (const { text } of [list, one, window]) expect(noIds(text)).not.toMatch(/2000|20[.,]00/)
})

it('with the right the sum stands there, in the list, the text and the return', async () => {
  rights = new Set(['returns.view', 'orders.view', 'financials.view'])
  const list = await get<ClaimsView>('/claims')
  expect(list.body.rows[0].amount).toEqual({ cents: 2000, currency: 'EUR' })
  expect(list.body.rows[0].amountHidden).toBeUndefined()
  expect(list.body).toMatchObject({ sums: { toAsk: 2000 }, sumsHidden: false })
  expect((await get<ClaimDetail>(`/claims/${list.body.rows[0].id}`)).body.text.en).toContain('We ask for €20.00.')
})
