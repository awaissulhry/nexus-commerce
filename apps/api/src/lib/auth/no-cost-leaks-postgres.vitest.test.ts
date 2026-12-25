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
 *   a sentence, a file, a stream             → the service leaves the number out (viewer.seesMoney); the page says "Hidden"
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
import { ALL_PERMISSIONS } from '@nexus/shared/permissions'
import { concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { withWorkspace } from '../workspace-context.js'

const LOCAL = new Set(['127.0.0.1', 'localhost', '::1', undefined])
const BUSINESS = 'nexus_legacy_workspace'

// ── The planted numbers, in euro. Nothing else in the seed has them.
const COST = 713.77, LAYER = 789.17, PRICE = 1999.9
const MONEY: ReadonlyArray<{ what: string; euro: number; times: number }> = [
  { what: 'what a piece costs us', euro: COST, times: 12 }, { what: 'the cost of a stock layer', euro: LAYER, times: 12 }, { what: 'price minus cost', euro: PRICE - COST, times: 12 },
  { what: 'transport of an order to a supplier', euro: 4133.71, times: 1 }, { what: 'the invoice of a supplier', euro: 2861.23, times: 1 }, { what: 'the smallest order of a supplier', euro: 4447.13, times: 1 },
  { what: 'what a label cost', euro: 123.71, times: 1 }, { what: 'what a return label cost', euro: 117.93, times: 1 }, { what: 'the fee of the channel', euro: 131.73, times: 1 }, { what: 'the fee for shipping by Amazon', euro: 114.39, times: 1 },
]
const PLANTED = new Map(MONEY.flatMap(({ what, euro, times }) => Array.from({ length: times }, (_, i) => Math.round(euro * 100) * (i + 1)).map((cents) => [cents, what] as const)))

/** Money that a person without the money right is meant to read. Address, place in the answer, why. Only gets shorter. */
const OPEN: ReadonlyArray<{ address: RegExp; place: RegExp; why: string }> = [
  { address: /^\/api\/fulfillment\/purchase-orders/, place: /approveCents$/, why: 'who gives the second yes sees the sum of that one order (buying-money.ts)' },
]

/** Not asked: they never end (streams), or they answer another program with its own key. */
const NOT_ASKED = /\/(events|stream)$|\/stream\/|^\/(mcp|\.well-known)|^\/(api\/)?(webhooks|oauth|auth|internal)\b|\/callback/

/** Every planted number in an answer, with its place. Days and ids are no numbers. */
function numbersIn(body: string): Array<{ place: string; text: string; what: string }> {
  const found: Array<{ place: string; text: string; what: string }> = []
  const look = (text: string, place: string) => {
    const plain = text.replace(/\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z?)?/g, ' ')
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
    expect(seen({ a: '2026-12-25T07:13:77.713Z', b: 'cm71377ab', c: 713, d: 171377, e: '71377-a' , f: 71.38 })).toEqual([])
  })
})

let database: Awaited<ReturnType<typeof concurrentDatabase>>
let app: FastifyInstance
let addresses: string[] = []
const only = process.env.COST_GUARD_ONLY ? new RegExp(process.env.COST_GUARD_ONLY) : null
const cookie = { owner: '', other: '' }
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
    for (const who of ['owner', 'other'] as const) cookie[who] = `${sessionCookieName()}=${(await createSession({ userId: `person-${who}`, mfaSatisfied: true } as never)).rawToken}`
  }, 600_000)
  afterAll(async () => {
    await app?.close()
    await database?.close()
    delete (globalThis as { workspacePrisma?: unknown }).workspacePrisma
    Socket.prototype.connect = connect
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
    Object.assign(process.env, saved)
  }, 120_000)

  const ask = async (who: 'owner' | 'other', url: string) => {
    const answer = await Promise.race([app.inject({ method: 'GET', url, headers: { cookie: cookie[who], 'x-nexus-workspace-id': BUSINESS } }), new Promise<null>((resolve) => { setTimeout(() => resolve(null), 20_000).unref() })])
    return answer && { status: answer.statusCode, body: answer.body }
  }
  /** Six at a time: the app has eight connections. */
  const each = async <T>(work: (address: string) => Promise<T>): Promise<Map<string, T>> => {
    const answers = new Map<string, T>(), wait = [...addresses]
    await Promise.all(Array.from({ length: 6 }, async () => { for (let next = wait.shift(); next; next = wait.shift()) answers.set(next, await work(next)) }))
    return answers
  }

  it('every reading address: the owner reads the numbers, a person without the money right reads none', async () => {
    const other = await each((address) => ask('other', urlOf(address)))
    const owner = await each((address) => ask('owner', urlOf(address)))
    const says = [...owner].filter(([, answer]) => answer && numbersIn(answer.body).length > 0).map(([address]) => address)
    const leaks = [...other].flatMap(([address, answer]) => (!answer ? [] : numbersIn(answer.body).filter((one) => !OPEN.some((open) => open.address.test(address) && open.place.test(one.place))).map((one) => `${address} → ${one.place}: ${one.text} (${one.what})`)))
    // eslint-disable-next-line no-console
    console.log(`[no cost leaks] ${addresses.length} addresses asked · ${says.length} name a planted number to the owner · ${[...other.values()].filter((a) => a && a.status < 300).length} answered the other person · ${[...other.values()].filter((a) => !a).length} gave no answer in time`)
    for (const leak of new Set(leaks)) console.log(`[no cost leaks] ${leak}`)
    // The eye works: these name the numbers to the owner. One that is missing here means that the seed, not the filter, went blind.
    expect(says).toEqual(expect.arrayContaining([
      '/api/products/:id', '/api/products/:id/activity', '/api/stock/cost-layers/:productId', '/api/stock/analytics/turnover', '/api/stock/kpis', '/api/fulfillment/purchase-orders/:id', '/api/fulfillment/purchase-orders/:id/match',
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
})

/** An address with real ids in it. */
function urlOf(address: string): string {
  const own: Array<[RegExp, string]> = [
    [/customers|buyers/, 'cg-customer'], [/returns\/desk\/claims/, 'cg-claim'], [/returns/, 'cg-return'], [/purchase-orders/, 'cg-po'], [/suppliers/, 'cg-supplier'], [/inbound/, 'cg-inbound'], [/shipments/, 'cg-shipment'], [/\/orders/, 'cg-order'], [/listings/, 'cg-listing'],
    [/accounts|connections/, 'cg-account'], [/change-history|audit/, 'cg-audit'],
  ]
  const path = address.replace(/:(\w+)(?:\([^)]*\))?/g, (_whole, name: string) => {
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
    '/api/stock/year-end-valuation': `year=${new Date().getUTCFullYear()}`,
  }
  return more[address] ? `${path}?${more[address]}` : path
}

async function seed(): Promise<void> {
  const { pool, client } = database
  const people = { owner: ['OWNER', []], other: ['ALL_BUT_MONEY', ALL_PERMISSIONS.filter((right) => !right.startsWith('financials.'))] } as const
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
    await put('return', { id: 'cg-return', orderId: 'cg-order', channel: 'AMAZON', rmaNumber: 'CG-RMA', status: 'RECEIVED', receivedAt: ago(1), labelCostCents: cents(117.93), items: { create: [{ sku: 'COST-GUARD-M', productId: 'cg-product', quantity: 1, conditionGrade: 'GOOD' }] } })
    await put('returnClaim', { id: 'cg-claim', sourceKey: 'BROKEN:cg-return', kind: 'AMAZON_STOCK', cause: 'BROKEN_AT_AMAZON', channel: 'AMAZON', marketplace: 'IT', returnId: 'cg-return', orderId: 'cg-order', productId: 'cg-product', sku: 'COST-GUARD-M', quantity: 1, currencyCode: 'EUR', amountCents: cents(COST), takenAt: ago(1), lastDay: ago(-30) })
    await put('channelListing', { id: 'cg-listing', productId: 'cg-product', channel: 'AMAZON', marketplace: 'IT', region: 'IT', channelMarket: 'AMAZON_IT', channelConnectionId: 'cg-account', price: PRICE, listingStatus: 'ACTIVE', externalListingId: 'B000COSTGD', estimatedFbaFee: 114.39 })
    await put('repricingRule', { id: 'cg-rule', channel: 'MANY', strategy: 'cost_plus', enabled: true, params: { percent: 80 }, name: 'Cost and a share on top' })
    await put('repricingDecision', { ruleId: 'cg-rule', channelListingId: 'cg-listing', waitsFor: 'cg-listing', state: 'WAITS', oldPrice: PRICE, newPrice: 1950, reason: `The cost is €${COST.toFixed(2)}`, applied: false })
    await put('auditLog', { id: 'cg-audit', entityType: 'Product', entityId: 'cg-product', action: 'update', userId: 'person-owner', before: { field: 'costPrice', value: 700 }, after: { field: 'costPrice', value: COST }, metadata: { source: 'bulk-patch' } })
    await put('productEvent', { aggregateId: 'cg-product', aggregateType: 'Product', eventType: 'PRODUCT_UPDATED', data: { field: 'costPrice', value: COST } })
  })
}
