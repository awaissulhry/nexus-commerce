/**
 * Nobody without the right to see money reads what things cost us, whatever the number is called (15-4, 25 December 2026).
 *
 * The filter of the answers knows names (financial-fields.ts, answer-money.ts). A list of names always misses the next one: twice
 * a cost went out under a new name. So this test does not look at names. It plants numbers that stand nowhere else (one product that
 * costs 713.77, its stock, one order to a supplier, a label, the fees of an order), asks EVERY reading address of the real app as a
 * person who has every right but the money, and looks for the numbers themselves: the cost, a multiple of it, the price minus it.
 *
 * Red? The line says the address, the place in the answer and the number. Then:
 *   a clear name (labelCostCents)            → RESTRICTED_FIELDS in financial-fields.ts
 *   a general name (totalCents) at one place → MONEY_BY_ADDRESS in answer-money.ts
 *   a sentence, a file, a stream             → the service leaves the number out (viewer.seesMoney); the page says "Hidden".
 *                                              A sentence that many doors hand out: COST_SENTENCES in answer-money.ts
 *   it is meant for this person              → OPEN below, with the reason. This list only gets shorter.
 *
 * A new kind of money (a new table) needs its number planted here. An address that does not name the numbers to the OWNER either
 * proves nothing; their count is printed.
 *
 * While you repair one place, ask only that: COST_GUARD_ONLY='/api/stock' (a pattern of addresses).
 *
 * Real PostgreSQL (scripts/run-real-postgres-tests.mjs). The app gets no network: every connection that is not to this machine fails.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Socket } from 'node:net'
import type { FastifyInstance } from 'fastify'
import { ALL_PERMISSIONS, SYSTEM_ROLES } from '@nexus/shared/permissions'
import { concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { withWorkspace } from '../workspace-context.js'

const LOCAL = new Set(['127.0.0.1', 'localhost', '::1', undefined])
const BUSINESS = 'nexus_legacy_workspace'

// ── The planted numbers, in euro. Nothing else in the seed has them.
const COST = 713.77, LAYER = 789.17, PRICE = 1999.9, DEARER = 861.43, FBA_FEE = 114.39
const MONEY: ReadonlyArray<{ what: string; euro: number; times: number }> = [
  { what: 'what a piece costs us', euro: COST, times: 12 }, { what: 'the cost of a stock layer', euro: LAYER, times: 12 }, { what: 'price minus cost', euro: PRICE - COST, times: 12 },
  { what: 'transport of an order to a supplier', euro: 4133.71, times: 1 }, { what: 'the invoice of a supplier', euro: 2861.23, times: 1 }, { what: 'the smallest order of a supplier', euro: 4447.13, times: 1 },
  { what: 'what a piece costs at another supplier', euro: DEARER, times: 12 }, { what: 'how much more another supplier asks', euro: DEARER - COST, times: 1 }, { what: 'how much more another supplier asks, landed', euro: DEARER - LAYER, times: 1 },
  { what: 'what a buyer spent in all', euro: 6337.19, times: 1 },
  { what: 'what a label cost', euro: 123.71, times: 1 }, { what: 'what a return label cost', euro: 117.93, times: 1 }, { what: 'the fee of the channel', euro: 131.73, times: 1 }, { what: 'the fee for shipping by Amazon', euro: FBA_FEE, times: 1 },
  // The pricing engine (pricing-engine.service.ts): cost and 10 percent and the fee. Who knows the sum knows the cost.
  { what: 'the floor of the price, worked out from the cost', euro: LAYER * 1.1 + FBA_FEE, times: 1 }, { what: 'the price of a label that was paid but not recorded', euro: 127.31, times: 1 },
]
const PLANTED = new Map(MONEY.flatMap(({ what, euro, times }) => Array.from({ length: times }, (_, i) => Math.round(euro * 100) * (i + 1)).map((cents) => [cents, what] as const)))

/** Money that a person without the money right is meant to read. Address, place in the answer, why. Only gets shorter. */
const OPEN: ReadonlyArray<{ address: RegExp; place: RegExp; why: string }> = [
  { address: /^\/api\/fulfillment\/purchase-orders/, place: /approveCents$/, why: 'who gives the second yes sees the sum of that one order (buying-money.ts)' },
  { address: /^\/api\/insights\/customers$/, place: /^ltvBands\[\]\.totalSpendCents$/, why: 'Insights shows sales in sums to whoever may open Insights; what ONE buyer spent stays back (27 December 2026)' },
]

/** Not asked: they never end (streams), or they answer another program with its own key. */
const NOT_ASKED = /\/(events|stream)$|\/execution-events$|\/stream\/|^\/(mcp|\.well-known)|^\/(api\/)?(webhooks|oauth|auth|internal)\b|\/callback/

/**
 * They read the queue in Redis, and this test has none, so they never answer here (27 December 2026; every other address does, in seconds). What they
 * hold: how many jobs wait, a job with its name, state and refusal, the result of one bulk publish. An address that is silent and not in here was
 * not looked at: read what it can answer before you add it.
 */
const NEEDS_REDIS = ['/api/monitoring/jobs', '/api/monitoring/queue-stats', '/api/monitoring/queue/stats/detailed', '/listings/bulk-publish-to-ebay/:jobId']

/** Every planted number in an answer, with its place. Days and ids are no numbers. */
function numbersIn(body: string): Array<{ place: string; text: string; what: string }> {
  const found: Array<{ place: string; text: string; what: string }> = []
  const look = (text: string, place: string) => {
    // "costEur=71377c": cents with a letter behind them.
    const plain = text.replace(/\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z?)?/g, ' ').replace(/(\d)c\b/g, '$1 ')
    for (const [token] of plain.matchAll(/(?<![\w.,])(?<!\w-)\d[\d.,]*\d(?!-?\w)/g)) {
      // 2,861.23 · 2.861,23 · 2861.23 · 286123
      const decimal = /[.,](\d{1,2})$/.exec(token), whole = token.slice(0, decimal ? -decimal[0].length : undefined).replace(/[.,]/g, '')
      const cents = decimal ? [Number(whole) * 100 + Number(decimal[1].padEnd(2, '0'))] : [Number(whole), ...(/^\d+\.\d{3,}$/.test(token) ? [Math.round(Number(token) * 100)] : [])]
      for (const one of cents) { const what = PLANTED.get(one); if (what) found.push({ place, text: token, what }) }
    }
  }
  const walk = (value: unknown, place: string): void => {
    if (typeof value === 'number') look(String(value), place)
    else if (typeof value === 'string') look(value, place)
    else if (Array.isArray(value)) value.forEach((one) => walk(one, `${place}[]`))
    else if (value && typeof value === 'object') for (const [key, one] of Object.entries(value)) walk(one, place ? `${place}.${key}` : key)
  }
  let json: unknown
  // A file: as it stands, and cell by cell (in a CSV the comma ends a number).
  try { json = JSON.parse(body) } catch { look(body, 'text'); for (const cell of body.split(/[,;\t\n"]/)) look(cell, 'text'); return found }
  walk(json, '')
  return found
}

describe('the eye of this test', () => {
  it('finds a planted number as cents, euro, text, minus, a multiple and in a file; not in a day, an id or another number', () => {
    const seen = (value: unknown) => numbersIn(typeof value === 'string' ? value : JSON.stringify(value)).map((one) => one.place)
    expect(seen({ a: 71377, b: [{ c: '713.77' }], d: -71377, e: 'The cost is €713.77.', f: '7.137,70', g: 1427.54, h: 713.7700001 })).toEqual(['a', 'b[].c', 'd', 'e', 'f', 'g', 'h'])
    expect(seen('sku,cost,pieces\nA,713.77,9\n').length).toBeGreaterThan(0)
    expect(seen({ a: 'declined (qty=9, costEur=71377c)', b: 'https://files.example.test/713.77/invoice.pdf' })).toEqual(['a', 'b'])
    expect(seen({ a: '2026-12-25T07:13:77.713Z', b: 'cm71377ab', c: 713, d: 171377, e: '71377-a' , f: 71.38 })).toEqual([])
  })
})

let database: Awaited<ReturnType<typeof concurrentDatabase>>
let app: FastifyInstance
let addresses: string[] = []
const only = process.env.COST_GUARD_ONLY ? new RegExp(process.env.COST_GUARD_ONLY) : null
const cookie = { owner: '', other: '', packer: '' }
type Who = keyof typeof cookie
const connect = Socket.prototype.connect
const saved = { ...process.env }

describe.skipIf(!concurrentDatabaseUrl())('no answer tells our costs to a person without the money right', () => {
  beforeAll(async () => {
    // No network, before anything of the app is read: the root .env of a computer can hold live keys.
    Socket.prototype.connect = function (this: Socket, ...args: unknown[]) {
      const first = (Array.isArray(args[0]) ? args[0][0] : args[0]) as { host?: string; path?: string } | number
      const host = typeof first === 'object' ? first.host : typeof args[1] === 'string' ? args[1] : undefined
      if (!LOCAL.has(host)) { process.nextTick(() => this.destroy(new Error(`no network in this test: ${host}`))); return this }
      return (connect as (...all: unknown[]) => Socket).apply(this, args)
    } as typeof connect
    database = await concurrentDatabase({ maxConnections: 8 })
    Object.assign(process.env, {
      REDIS_URL: 'redis://127.0.0.1:1', RBAC_COVERAGE: '1', NEXUS_WORKSPACES_ENABLED: '1', NEXUS_RBAC_MODE: 'enforce',
      NEXUS_DISABLE_RATE_LIMIT: '1', ENABLE_QUEUE_WORKERS: '0', NEXUS_CREDENTIAL_ENC_KEY: '0'.repeat(64), NEXUS_PUBLIC_LINK_SECRET: 'test-only', LOG_LEVEL: 'silent',
    })
    await seed()
    // The app takes this client in place of its own (packages/database/index.ts): the throwaway database, with the restricted login.
    Object.assign(globalThis, { workspacePrisma: database.client })
    const index = await import('../../index.js')
    app = index.app as unknown as FastifyInstance
    await app.ready()
    addresses = [...new Set(index.REGISTERED_ROUTES.filter((r) => r.method === 'GET').map((r) => r.url))].filter((url) => !NOT_ASKED.test(url) && (!only || only.test(url))).sort()
    const { createSession } = await import('./session.js')
    const { sessionCookieName } = await import('./cookies.js')
    for (const who of ['owner', 'other', 'packer'] as const) cookie[who] = `${sessionCookieName()}=${(await createSession({ userId: `person-${who}`, mfaSatisfied: true } as never)).rawToken}`
  }, 600_000)
  afterAll(async () => {
    await app?.close()
    await database?.close()
    delete (globalThis as { workspacePrisma?: unknown }).workspacePrisma
    Socket.prototype.connect = connect
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
    Object.assign(process.env, saved)
  }, 120_000)

  const ask = async (who: Who, url: string) => {
    const answer = await Promise.race([app.inject({ method: 'GET', url, headers: { cookie: cookie[who], 'x-nexus-workspace-id': BUSINESS } }), new Promise<null>((resolve) => { setTimeout(() => resolve(null), 20_000).unref() })])
    return answer && { status: answer.statusCode, body: answer.body }
  }
  /** Six at a time: the app has eight connections. */
  const each = async <T>(work: (address: string) => Promise<T>, asked = addresses): Promise<Map<string, T>> => {
    const answers = new Map<string, T>(), wait = [...asked]
    await Promise.all(Array.from({ length: 6 }, async () => { for (let next = wait.shift(); next; next = wait.shift()) answers.set(next, await work(next)) }))
    return answers
  }

  it('every reading address: the owner reads the numbers, a person without the money right reads none', async () => {
    const other = await each((address) => ask('other', urlOf(address)))
    const owner = await each((address) => ask('owner', urlOf(address)))
    const says = [...owner].filter(([, answer]) => answer && numbersIn(answer.body).length > 0).map(([address]) => address)
    // The people of the warehouse have rights of their own: their default role, where the owner reads a number.
    const packer = await each((address) => ask('packer', urlOf(address)), says)
    const leaks = [...other, ...packer].flatMap(([address, answer]) => (!answer ? [] : numbersIn(answer.body).filter((one) => !OPEN.some((open) => open.address.test(address) && open.place.test(one.place))).map((one) => `${address} → ${one.place}: ${one.text} (${one.what})`)))
    // eslint-disable-next-line no-console
    console.log(`[no cost leaks] ${addresses.length} addresses asked · ${says.length} name a planted number to the owner · ${[...other.values()].filter((a) => a && a.status < 300).length} answered the other person · ${[...packer.values()].filter((a) => a && a.status < 300).length} of those with a number answered the role Fulfillment · ${[...other.values()].filter((a) => !a).length} gave no answer in time`)
    for (const leak of new Set(leaks)) console.log(`[no cost leaks] ${leak}`)
    const silent = [...new Set([...other, ...owner, ...packer].filter(([, answer]) => !answer).map(([address]) => address))].filter((address) => !NEEDS_REDIS.includes(address))
    expect(silent, 'gave no answer in time, so nobody looked at it').toEqual([])
    // The eye works: these name the numbers to the owner. One that is missing here means that the seed, not the filter, went blind.
    expect(says).toEqual(expect.arrayContaining([
      '/api/products/:id', '/api/products/:id/activity', '/api/stock/cost-layers/:productId', '/api/stock/analytics/turnover', '/api/stock/kpis', '/api/stock/as-of', '/api/stock/write-offs', '/api/fulfillment/purchase-orders/:id', '/api/fulfillment/purchase-orders/:id/match',
      '/api/fulfillment/inbound/:id', '/api/fulfillment/suppliers/:id', '/api/orders/:id/export.json', '/api/returns/desk/claims', '/api/pricing/auto',
    ].filter((address) => !only || only.test(address))))
    expect([...new Set(leaks)].sort()).toEqual([])
  }, 1_200_000)

  it('the graph: another name for the field changes nothing', async () => {
    const { csrfCookieName } = await import('./cookies.js')
    const query = (who: 'owner' | 'other') => app.inject({ method: 'POST', url: '/graphql', headers: { cookie: `${cookie[who]}; ${csrfCookieName()}=token`, 'x-nexus-csrf': 'token', 'x-nexus-workspace-id': BUSINESS, 'content-type': 'application/json' }, payload: { query: '{ product(sku: "COST-GUARD-M") { sku costPrice other: costPrice } }' } })
    expect(numbersIn((await query('owner')).body).map((one) => one.place)).toEqual(['data.product.costPrice', 'data.product.other'])
    const answer = await query('other')
    expect(answer.json().data.product.sku).toBe('COST-GUARD-M')
    expect(numbersIn(answer.body)).toEqual([])
  }, 60_000)

  it("Claude's answers: every tool that only reads, asked for the same rows", async () => {
    const [{ callTool }, { listTools }, { z }] = await Promise.all([import('../../services/agents/call-tool.js'), import('../../services/agents/tool-registry.js'), import('zod')])
    const business = { workspaceId: BUSINESS, actorUserId: null, membershipId: null, roleKeys: [] }
    const run = async (who: 'owner' | 'other', name: string, args: Record<string, unknown>): Promise<string> => {
      const permissions = { isOwner: who === 'owner', permissions: new Set<string>(ALL_PERMISSIONS.filter((right) => !right.startsWith('financials.'))) }
      const principal = { kind: 'user' as const, userId: `person-${who}`, label: who, permissions, workspace: business, via: 'claude' as const }
      // What it refuses, and why, is an answer too.
      const answer = callTool(principal, name, args).then((out) => JSON.stringify(out.visible), (error: unknown) => String(error))
      return Promise.race([answer, new Promise<string>((resolve) => { setTimeout(() => resolve(''), 15_000).unref() })])
    }
    const known: Record<string, unknown> = {
      productId: 'cg-product', productIds: ['cg-product'], products: ['cg-product'], sku: 'COST-GUARD-M', skus: ['COST-GUARD-M'], orderId: 'cg-order', purchaseOrderId: 'cg-po', supplierId: 'cg-supplier',
      shipmentId: 'cg-inbound', returnId: 'cg-return', customerId: 'cg-customer', listingId: 'cg-listing', planId: 'cg-plan', scenarioId: 'cg-scenario', story: 'cg-product', query: 'COST-GUARD', id: 'cg-product', entityId: 'cg-product',
    }
    // The ads tools have their own lists and their own tests.
    const tools = listTools().filter((tool) => tool.readOnly && !/^(ad|ads|sd|google|meta|ebay-ad|bid|harvest|media-plan)(-|$)/.test(tool.name) && (!only || only.test(`claude:${tool.name}`)))
    const leaks = new Set<string>()
    let says = 0
    for (const tool of tools) {
      const shape = tool.input instanceof z.ZodObject ? tool.input.shape as Record<string, unknown> : {}
      const views = ['settings', 'events', 'scenarios', 'jobs', 'automatic-orders'].filter(() => 'view' in shape).map((view) => ({ view }))
      const both = 'scenarioId' in shape && 'runId' in shape ? [{ scenarioId: 'cg-scenario', runId: 'cg-run' }] : []
      const place = 'channel' in shape && 'marketplace' in shape && 'productId' in shape ? [{ productId: 'cg-product', channel: 'AMAZON', marketplace: 'IT' }] : []
      const asks = [{}, ...Object.keys(known).filter((key) => key in shape).map((key) => ({ [key]: known[key] })), ...('shipmentId' in shape ? [{ shipmentId: 'cg-fba-shipment' }, { shipmentId: 'cg-shipment' }] : []), ...views, ...both, ...place]
      for (const args of asks) {
        says += numbersIn(await run('owner', tool.name, args)).length ? 1 : 0
        for (const one of numbersIn(await run('other', tool.name, args))) leaks.add(`${tool.name} ${JSON.stringify(args)} → ${one.place}: ${one.text} (${one.what})`)
      }
    }
    // eslint-disable-next-line no-console
    console.log(`[no cost leaks] ${tools.length} tools of Claude asked · ${says} answers name a planted number to the owner`)
    for (const leak of leaks) console.log(`[no cost leaks] ${leak}`)
    if (!only) expect(says).toBeGreaterThan(8)
    expect([...leaks]).toEqual([])
  }, 600_000)
})

/** An address with real ids in it. */
function urlOf(address: string): string {
  const own: Array<[RegExp, string]> = [
    [/customers|buyers/, 'cg-customer'], [/returns\/desk\/claims/, 'cg-claim'], [/returns/, 'cg-return'], [/purchase-orders/, 'cg-po'], [/suppliers/, 'cg-supplier'], [/inbound/, 'cg-inbound'], [/shipments/, 'cg-shipment'], [/\/orders/, 'cg-order'], [/listings/, 'cg-listing'],
    [/accounts|connections/, 'cg-account'], [/change-history|audit/, 'cg-audit'],
  ]
  const path = address.replace(/:(\w+)(?:\([^)]*\))?/g, (_whole, name: string) => {
    if (/\/development\/projects/.test(address)) return 'cg-project'
    if (/\/scenarios/.test(address)) return name === 'runId' ? 'cg-run' : 'cg-scenario'
    if (/\/segments/.test(address)) return 'cg-segment'
    if (/\/bundles/.test(address)) return 'cg-bundle'
    if (/\/fba\/claims/.test(address)) return 'cg-fba-claim'
    if (/\/fba\/.*shipments/.test(address)) return 'cg-fba-shipment'
    if (/listing/i.test(name)) return 'cg-listing'
    if (/order/i.test(name)) return 'cg-order'
    if (/product|parent|master/i.test(name)) return 'cg-product'
    if (/sku/i.test(name)) return 'COST-GUARD-M'
    if (/channel/i.test(name)) return 'AMAZON'
    if (/market/i.test(name)) return 'IT'
    if (/date|day/i.test(name)) return new Date().toISOString().slice(0, 10)
    return own.find(([area]) => area.test(address))?.[1] ?? 'cg-product'
  }).replace(/\*$/, 'x')
  const more: Record<string, string> = {
    '/api/pricing/prices/why': 'listingId=cg-listing', '/api/products/selling-now': 'ids=cg-product', '/api/insights/tabs/export': 'tab=overview', '/api/returns/desk/find': 'code=COST-GUARD-M', '/api/returns/desk/claims': 'state=send', '/api/returns/desk/bulk': 'act=pay&ids=cg-return',
    '/api/stock/as-of': `date=${new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date())}&value=1`, '/api/stock/write-offs': `from=${new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10)}`,
    '/api/stock/year-end-valuation': `year=${new Date().getUTCFullYear()}`, '/api/pricing/explain': 'sku=COST-GUARD-M&channel=AMAZON&marketplace=IT',
  }
  return more[address] ? `${path}?${more[address]}` : path
}

async function seed(): Promise<void> {
  const { pool, client } = database
  const people = { owner: ['OWNER', []], other: ['ALL_BUT_MONEY', ALL_PERMISSIONS.filter((right) => !right.startsWith('financials.'))], packer: ['FULFILLMENT', SYSTEM_ROLES.FULFILLMENT.permissions] } as const
  for (const [who, [key, rights]] of Object.entries(people)) {
    await pool.query(`INSERT INTO "Role" (id, key, name, description, permissions, "isSystem", "requireMfa", "createdAt", "updatedAt") VALUES ($1, $1, $1, '', $2, true, false, now(), now())`, [key, rights])
    await pool.query(`INSERT INTO "UserProfile" (id, email, "displayName", status, "updatedAt") VALUES ($1, $1 || '@example.test', $1, 'active', now())`, [`person-${who}`])
    await pool.query(`INSERT INTO "WorkspaceMembership" (id, "workspaceId", "userId", status, "updatedAt") VALUES ($1, $2, $3, 'active', now())`, [`member-${who}`, BUSINESS, `person-${who}`])
    await pool.query(`INSERT INTO "WorkspaceMemberRole" ("membershipId", "roleId") VALUES ($1, $2)`, [`member-${who}`, key])
  }
  const cents = (euro: number) => Math.round(euro * 100), now = Date.now(), ago = (days: number) => new Date(now - days * 86_400_000), db = client as never as Record<string, { create: (input: { data: unknown }) => Promise<unknown> }>
  const put = async (table: string, data: Record<string, unknown>) => { try { await db[table].create({ data }) } catch (error) { throw new Error(`seed ${table}: ${error instanceof Error ? error.message.slice(-400) : String(error)}`) } }
  await withWorkspace({ workspaceId: BUSINESS, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, async () => {
    await put('marketplace', { channel: 'AMAZON', code: 'IT', name: 'Italy', currency: 'EUR', vatRate: 22, region: 'EU', language: 'it', languages: ['it'], isActive: true })
    await put('channelConnection', { id: 'cg-account', channelType: 'AMAZON', accountLabel: 'Amazon', isActive: true, isPrimary: true })
    await put('warehouse', { id: 'cg-house', code: 'CG', name: 'Test house', isDefault: true })
    await put('stockLocation', { id: 'cg-place', code: 'CG', name: 'Test house', type: 'WAREHOUSE', warehouseId: 'cg-house' })
    await put('product', { id: 'cg-product', sku: 'COST-GUARD-M', name: 'Test jacket M', status: 'ACTIVE', basePrice: PRICE, costPrice: COST, weightedAvgCostCents: cents(LAYER), totalStock: 9, lowStockThreshold: 12, fulfillmentMethod: 'FBM', productType: 'JACKET' })
    await put('productReadCache', { id: 'cg-product', sku: 'COST-GUARD-M', name: 'Test jacket M', status: 'ACTIVE', basePrice: PRICE, createdAt: ago(300), updatedAt: ago(1) })
    await put('stockLevel', { productId: 'cg-product', locationId: 'cg-place', quantity: 9, available: 9, reserved: 0 })
    await put('stockCostLayer', { productId: 'cg-product', locationId: 'cg-place', unitCost: LAYER, unitsReceived: 9, unitsRemaining: 9, receivedAt: ago(200) })
    await put('stockMovement', { productId: 'cg-product', locationId: 'cg-place', change: -1, balanceAfter: 9, reason: 'ORDER_PLACED', cogsCents: cents(COST) })
    await put('stockMovement', { productId: 'cg-product', locationId: 'cg-place', change: -1, balanceAfter: 9, reason: 'WRITE_OFF', notes: '[DAMAGE]', cogsCents: cents(COST) })
    await put('supplier', { id: 'cg-supplier', name: 'Test supplier', minOrderCents: cents(4447.13), defaultCurrency: 'EUR', leadTimeDays: 20 })
    await put('supplierProduct', { supplierId: 'cg-supplier', productId: 'cg-product', costCents: cents(COST), currencyCode: 'EUR', isPrimary: true, lastLandedCostCents: cents(LAYER) })
    await put('replenishmentRule', { productId: 'cg-product', preferredSupplierId: 'cg-supplier' })
    await put('purchaseOrder', { id: 'cg-po', poNumber: 'CG-PO-1', supplierId: 'cg-supplier', warehouseId: 'cg-house', status: 'PARTIAL', currencyCode: 'EUR', totalCents: 3 * cents(COST), invoiceCents: cents(2861.23), expectedDeliveryDate: ago(-10), submittedAt: ago(5), items: { create: [{ id: 'cg-po-line', productId: 'cg-product', sku: 'COST-GUARD-M', quantityOrdered: 3, quantityReceived: 2, unitCostCents: cents(COST) }] } })
    await put('inboundShipment', { id: 'cg-inbound', type: 'SUPPLIER', status: 'PARTIALLY_RECEIVED', reference: 'CG-IN-1', warehouseId: 'cg-house', purchaseOrderId: 'cg-po', currencyCode: 'EUR', shippingCostCents: cents(4133.71), items: { create: [{ id: 'cg-in-line', productId: 'cg-product', sku: 'COST-GUARD-M', quantityExpected: 3, quantityReceived: 2, purchaseOrderItemId: 'cg-po-line', unitCostCents: cents(COST) }] } })
    await put('inboundDiscrepancy', { inboundShipmentId: 'cg-inbound', reasonCode: 'COST_VARIANCE', status: 'REPORTED', expectedValue: '700', actualValue: COST.toFixed(2), costImpactCents: cents(COST), quantityImpact: 1 })
    await put('customer', { id: 'cg-customer', email: 'buyer@example.test', name: 'Test Buyer' })
    await put('order', { id: 'cg-order', channel: 'AMAZON', channelOrderId: 'CG-ORDER-1', marketplace: 'IT', status: 'SHIPPED', currencyCode: 'EUR', totalPrice: PRICE, customerId: 'cg-customer', customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: { city: 'Testville', countryCode: 'IT' }, fulfillmentMethod: 'MFN', purchaseDate: ago(3), items: { create: [{ id: 'cg-line', sku: 'COST-GUARD-M', productId: 'cg-product', quantity: 1, price: PRICE }] } })
    await put('financialTransaction', { orderId: 'cg-order', transactionType: 'Order', transactionDate: ago(2), amount: PRICE, amazonFee: 131.73, fbaFee: 114.39, grossRevenue: PRICE, netRevenue: 1500, status: 'Processed' })
    await put('shipment', { id: 'cg-shipment', orderId: 'cg-order', warehouseId: 'cg-house', carrierCode: 'SENDCLOUD', status: 'SHIPPED', costCents: cents(123.71), costSource: 'CARRIER', trackingNumber: 'CG-TRACK', labelPrintedAt: ago(2), shippedAt: ago(2), items: { create: [{ sku: 'COST-GUARD-M', productId: 'cg-product', quantity: 1, orderItemId: 'cg-line' }] } })
    // Paid but not recorded: the hold reason names the label and its price (fulfillment/shipment.service.ts).
    await put('order', { id: 'cg-order-held', channel: 'AMAZON', channelOrderId: 'CG-ORDER-2', marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: 50, customerName: 'Test Buyer', customerEmail: 'buyer-2@example.test', shippingAddress: { city: 'Testville', countryCode: 'IT' }, fulfillmentMethod: 'MFN', purchaseDate: ago(1), items: { create: [{ sku: 'COST-GUARD-M', productId: 'cg-product', quantity: 1, price: 50 }] } })
    await put('shipment', { id: 'cg-shipment-held', orderId: 'cg-order-held', warehouseId: 'cg-house', carrierCode: 'SENDCLOUD', status: 'ON_HOLD', heldAt: ago(1), heldReason: 'Label bought at the carrier but not recorded: Sendcloud (brt), Sendcloud parcel 7001, tracking CG-PAID, about €127.31 (estimate). Void it at the carrier or record it before buying again.', items: { create: [{ sku: 'COST-GUARD-M', productId: 'cg-product', quantity: 1 }] } })
    await put('return', { id: 'cg-return', orderId: 'cg-order', channel: 'AMAZON', rmaNumber: 'CG-RMA', status: 'RECEIVED', receivedAt: ago(1), labelCostCents: cents(117.93), items: { create: [{ sku: 'COST-GUARD-M', productId: 'cg-product', quantity: 1, conditionGrade: 'GOOD' }] } })
    await put('returnClaim', { id: 'cg-claim', sourceKey: 'BROKEN:cg-return', kind: 'AMAZON_STOCK', cause: 'BROKEN_AT_AMAZON', channel: 'AMAZON', marketplace: 'IT', returnId: 'cg-return', orderId: 'cg-order', productId: 'cg-product', sku: 'COST-GUARD-M', quantity: 1, currencyCode: 'EUR', amountCents: cents(COST), takenAt: ago(1), lastDay: ago(-30) })
    await put('channelListing', { id: 'cg-listing', productId: 'cg-product', channel: 'AMAZON', marketplace: 'IT', region: 'IT', channelMarket: 'AMAZON_IT', channelConnectionId: 'cg-account', price: PRICE, listingStatus: 'ACTIVE', externalListingId: 'B000COSTGD', estimatedFbaFee: 114.39 })
    await put('repricingRule', { id: 'cg-rule', channel: 'MANY', strategy: 'cost_plus', enabled: true, params: { percent: 80 }, name: 'Cost and a share on top' })
    await put('repricingDecision', { ruleId: 'cg-rule', channelListingId: 'cg-listing', waitsFor: 'cg-listing', state: 'WAITS', oldPrice: PRICE, newPrice: 1950, reason: `The cost is €${COST.toFixed(2)}`, applied: false })
    await put('auditLog', { id: 'cg-audit', entityType: 'Product', entityId: 'cg-product', action: 'update', userId: 'person-owner', before: { field: 'costPrice', value: 700 }, after: { field: 'costPrice', value: COST }, metadata: { source: 'bulk-patch' } })
    await put('productEvent', { aggregateId: 'cg-product', aggregateType: 'Product', eventType: 'PRODUCT_UPDATED', data: { field: 'costPrice', value: COST } })
    // 27 December 2026: sentences and papers. The papers carry the number in their address: an address that comes out opens the paper.
    const paper = (kind: string) => ({ kind, url: `https://files.example.test/${COST}/${kind}.pdf`, filename: `${kind}.pdf` })
    for (const kind of ['INVOICE', 'PROFORMA', 'QUOTE', 'CONTRACT', 'EMAIL']) {
      await put('purchaseOrderAttachment', { purchaseOrderId: 'cg-po', ...paper(kind) })
      await put('inboundShipmentAttachment', { inboundShipmentId: 'cg-inbound', ...paper(kind) })
    }
    await put('supplier', { id: 'cg-supplier-2', name: 'Dearer supplier', defaultCurrency: 'EUR', leadTimeDays: 9, autoTriggerEnabled: true, autoTriggerMaxCostCentsPerPo: 6 * cents(COST) })
    await put('supplierProduct', { supplierId: 'cg-supplier-2', productId: 'cg-product', costCents: cents(DEARER), currencyCode: 'EUR', isPrimary: false })
    await put('supplierComm', { supplierId: 'cg-supplier', purchaseOrderId: 'cg-po', channel: 'EMAIL', kind: 'ORDER', subject: 'Order CG-PO-1', body: 'Please make this order.', amountCents: 3 * cents(COST), currencyCode: 'EUR' })
    await put('replenishmentRecommendation', { productId: 'cg-product', sku: 'COST-GUARD-M', status: 'ACTIVE', velocity: 1, velocitySource: 'TRAILING_VELOCITY', leadTimeDays: 20, leadTimeSource: 'SUPPLIER_DEFAULT', safetyDays: 7, totalAvailable: 9, inboundWithinLeadTime: 0, effectiveStock: 9, reorderPoint: 30, reorderQuantity: 4, urgency: 'CRITICAL', needsReorder: true, isManufactured: false, preferredSupplierId: 'cg-supplier', unitCostCents: cents(COST), unitCostCurrency: 'EUR', landedCostPerUnitCents: cents(LAYER) })
    // As the runs before 27 December 2026 wrote it.
    await put('autoPoRunLog', { triggeredBy: 'cron', eligibleCount: 1, totalCostCentsCreated: 4 * cents(COST), notes: `Test supplier: declined (COST_CEILING_EXCEEDED, qty=4, costEur=${4 * cents(COST)}c, costSupplier=${4 * cents(COST)}c)\nDearer supplier: would create PO (1 lines, 4 units, ${4 * cents(COST)}c EUR / ${4 * cents(COST)}c supplier)` })
    await put('stockoutEvent', { productId: 'cg-product', sku: 'COST-GUARD-M', detectedBy: 'cron', velocityAtStart: 1, unitCostCents: cents(COST), sellingPriceCents: cents(PRICE), marginCentsPerUnit: cents(PRICE) - cents(COST) })
    await put('scenario', { id: 'cg-scenario', name: 'Another supplier', kind: 'SUPPLIER_SWAP' })
    await put('scenarioRun', { id: 'cg-run', scenarioId: 'cg-scenario', status: 'SUCCESS', inputs: {}, totalCostDeltaCents: 4 * cents(COST), output: { summary: { baselineCostCents: 4 * cents(COST), scenarioCostCents: 4 * cents(DEARER), deltaCostCents: 4 * cents(COST) }, recommendations: [{ sku: 'COST-GUARD-M', deltaQty: 0, unitCostCents: cents(COST) }] } })
    await put('developmentProject', { id: 'cg-project', code: 'CG-DEV-1', name: 'Test glove', targetCostCents: cents(COST), candidates: { create: [{ supplierId: 'cg-supplier', quotedCostCents: cents(COST), isSelected: true }] } })
    await put('customerSegment', { id: 'cg-segment', name: 'Everybody', conditions: [] })
    await client.customer.update({ where: { id: 'cg-customer' }, data: { totalSpentCents: cents(6337.19), totalOrders: 3 } })
    await put('bundle', { id: 'cg-bundle', productId: 'cg-product', name: 'Test set', computedCostCents: 2 * cents(COST), components: { create: [{ productId: 'cg-product', quantity: 2, unitCostCents: cents(COST) }] } })
    await put('workOrder', { productId: 'cg-product', quantity: 4, costCents: 4 * cents(COST) })
    await put('poTemplate', { name: 'Each month', supplierId: 'cg-supplier', items: { create: [{ productId: 'cg-product', sku: 'COST-GUARD-M', quantityOrdered: 4, unitCostCents: cents(COST) }] } })
    await put('yearEndSnapshot', { year: new Date().getUTCFullYear() - 1, asOf: ago(300), totalUnits: 9, totalValueEurCents: 9 * cents(LAYER), layerCount: 1, byLocation: [{ code: 'CG', units: 9, valueCents: 9 * cents(LAYER) }], byMethod: [], byCurrency: [], vatTreatment: {} })
    await put('pricingSnapshot', { sku: 'COST-GUARD-M', channel: 'AMAZON', marketplace: 'IT', computedPrice: PRICE, currency: 'EUR', source: 'MASTER', breakdown: { costPrice: COST, landedCost: LAYER }, warnings: [`Landed cost ${LAYER.toFixed(2)} > entered cost ${COST.toFixed(2)} — review supplier estimate`, `The listing's price ${PRICE.toFixed(2)} is below the floor ${(LAYER * 1.1 + FBA_FEE).toFixed(2)} EUR (the product's floor, MAP, or cost + 10% + fees). It is not changed here.`] })
    await put('fbaInboundPlanV2', { id: 'cg-plan', name: 'Send 1', status: 'SHIPPED' })
    await put('fBAShipment', { id: 'cg-fba-shipment', shipmentId: 'FBA-CG-1', destinationFC: 'MXP5', status: 'CLOSED', amazonStatus: 'CLOSED', planRowId: 'cg-plan', shippedAt: ago(30), items: { create: [{ productId: 'cg-product', quantitySent: 5, quantityReceived: 1 }] } })
    await put('fbaInboundClaim', { id: 'cg-fba-claim', planId: 'cg-plan', shipmentId: 'cg-fba-shipment', shipmentConfirmationId: 'FBA-CG-1', createdBy: 'person-owner', unitsMissing: 4, expectedCents: 4 * cents(COST), valueBasis: 'COST', lines: [{ productId: 'cg-product', sku: 'COST-GUARD-M', msku: null, fnsku: null, sent: 5, received: 1, missing: 4, unitValueCents: cents(COST), boxes: [] }] })
    await put('fbaStorageAge', { sku: 'COST-GUARD-M', marketplace: 'IT', productId: 'cg-product', projectedLtsFee30dCents: cents(114.39), currentStorageFeeCents: cents(114.39) })
    await put('carrier', { id: 'cg-carrier', code: 'SENDCLOUD', name: 'Test carrier' })
    await put('carrierMetric', { carrierId: 'cg-carrier', windowDays: 30, totalCostCents: cents(123.71), avgCostCents: cents(123.71) })
  })
}
