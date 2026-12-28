/**
 * Claude tools for fulfilment, PR 3 — the stock and supply reads on real SQL (PGlite, production schema), through the one
 * door (callTool), as a person with every right and as one without money.
 *
 *   the same numbers   each answer is compared with the service behind the page
 *   money              no cost reaches a person without the right: not by key, not inside the notes of an automatic order run
 *   people             never an e-mail, a login or an id as a person's name
 *   reads only         every table holds exactly the same rows after every call
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})

import { callTool, type UserPrincipal } from '../call-tool.js'
import { getTool } from '../tool-registry.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] as string[] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const who = (permissions: string[]): UserPrincipal => ({ kind: 'user', userId: 'u-supply', label: 'Supply test', permissions: { isOwner: false, permissions: new Set(permissions) }, workspace: business, via: 'claude' })
const actions = Object.values(FEATURES)
const cleared = who([...actions, ...Object.values(FIELDS)])
const noMoney = who(actions)
type Any = Record<string, any>
const ask = async (tool: string, args: Any = {}, principal = cleared): Promise<Any> => {
  const out = (await callTool(principal, tool, args)).visible!
  expect(out.ok, out.error).toBe(true)
  return out.data as Any
}
const refusal = async (tool: string, args: Any) => {
  const out = (await callTool(cleared, tool, args)).visible!
  expect(out.ok).toBe(false)
  return out.error!
}

const MAIL = 'packer.login@example.test'
const NAMED = 'anna.login@example.test'
const DAY = 86_400_000
const daysFrom = (n: number) => new Date(Date.now() + n * DAY)
const dateOnly = (n: number) => new Date(`${daysFrom(n).toISOString().slice(0, 10)}T00:00:00.000Z`)
const ids = { anna: '', jacket: '', boots: '', gloves: '', parent: '', main: '', second: '', supplier: '', po: '', order: '', lot: '', recall: '', transfer: '', scenario: '', run: '' }

/** Every row of every table, as one fingerprint per table. */
async function everything(): Promise<Record<string, string>> {
  const tables = (await database.db.query<{ t: string }>(`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`)).rows
  const out: Record<string, string> = {}
  for (const { t } of tables) out[t] = (await database.db.query<{ h: string }>(`SELECT count(*)::text || ':' || coalesce(md5(string_agg(x::text, '|' ORDER BY x::text)), '') AS h FROM "${t}" x`)).rows[0].h
  return out
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const db = database.client
    ids.anna = (await db.userProfile.create({ data: { email: NAMED, displayName: 'Anna Rossi' } as never })).id
    await db.userProfile.create({ data: { email: MAIL, displayName: MAIL } as never })
    const warehouse = async (code: string, isDefault: boolean) => {
      const w = await db.warehouse.create({ data: { code, name: code, addressLine1: 'Via Test 1', city: 'Testville', postalCode: '00000', country: 'IT', isDefault } })
      return (await db.stockLocation.create({ data: { type: 'WAREHOUSE', code, name: `${code} warehouse`, warehouseId: w.id } })).id
    }
    ids.main = await warehouse('TEST-MAIN', true)
    // A code with small letters: it is looked up exactly as written.
    ids.second = await warehouse('Test-second', false)
    await db.brandSettings.create({ data: { companyName: 'Test Company' } })
    const product = (sku: string, data: object = {}) => db.product.create({ data: { sku, name: `Test ${sku}`, basePrice: '100.00', totalStock: 0, lowStockThreshold: 5, ...data } as never })
    const level = (productId: string, locationId: string, quantity: number, reserved = 0) => db.stockLevel.create({ data: { productId, locationId, quantity, reserved, available: quantity - reserved } })
    ids.parent = (await product('TEST-FAMILY', { isParent: true, totalStock: 10 })).id
    ids.jacket = (await product('TEST-JACKET', { parentId: ids.parent, totalStock: 30, costPrice: '37.73' })).id
    ids.boots = (await product('TEST-BOOTS', { totalStock: 4, costPrice: '0' })).id
    ids.gloves = (await product('TEST-GLOVES')).id
    const jacketLevel = await level(ids.jacket, ids.main, 30, 6)
    await level(ids.boots, ids.main, 4)
    await level(ids.parent, ids.main, 10)
    for (let n = 1; n <= 60; n++) await db.dailySalesAggregate.create({ data: { sku: 'TEST-GLOVES', channel: 'AMAZON', marketplace: 'IT', day: dateOnly(-n), unitsSold: 1 } })

    const bin = await db.stockBin.create({ data: { locationId: ids.main, code: 'A-01', zone: 'A' } })
    await db.stockBin.create({ data: { locationId: ids.main, code: 'A-02', zone: 'A' } })
    await db.stockBinQuantity.create({ data: { stockLevelId: jacketLevel.id, binId: bin.id, quantity: 20 } })

    ids.supplier = (await db.supplier.create({ data: { name: 'Test Supplier', autoTriggerEnabled: true, autoTriggerMaxCostCentsPerPo: 777_700 } as never })).id
    await db.replenishmentRule.create({ data: { productId: ids.jacket, minStock: 3, reorderPoint: 12, reorderQuantity: 40, preferredSupplierId: ids.supplier, notes: `Ask ${MAIL}` } })
    await db.retailEvent.create({ data: { name: 'Test sale', startDate: dateOnly(20), endDate: dateOnly(23), expectedLift: '2.50', source: 'CUSTOM' } as never })
    ids.scenario = (await db.scenario.create({ data: { name: 'Promo', kind: 'PROMOTIONAL_UPLIFT', params: { upliftPct: 50 }, createdBy: MAIL } })).id
    const rec = (sku: string, deltaQty: number, deltaCostCents: number) => ({ id: sku, sku, baselineQty: 10, scenarioQty: 10 + deltaQty, deltaQty, baselineCostCents: 37_730, scenarioCostCents: 37_730 + deltaCostCents, deltaCostCents })
    ids.run = (await db.scenarioRun.create({ data: {
      scenarioId: ids.scenario, status: 'SUCCESS', inputs: {}, recsAffected: 2, totalUnitsDelta: 12, totalCostDeltaCents: 45_276, finishedAt: new Date(),
      output: { summary: { recsAffected: 2, totalUnitsDelta: 12, totalCostDeltaCents: 45_276, stockoutCount: 0 }, recommendations: [rec('TEST-BOOTS', 2, 7_546), rec('TEST-JACKET', 10, 37_730)], warnings: [] },
    } as never })).id
    await db.autoPoRunLog.create({ data: {
      triggeredBy: 'manual', dryRun: true, finishedAt: new Date(), totalCostCentsCreated: 150_920,
      notes: 'Test Supplier: declined (OVER_COST, qty=40, costEur=150920c, costSupplier=161230c)\nTest Supplier: would create PO (1 lines, 40 units, 150920c EUR / 161230c supplier)',
    } as never })

    ids.po = (await db.purchaseOrder.create({ data: { poNumber: 'PO-TEST-1', supplierId: ids.supplier, status: 'DRAFT', createdBy: ids.anna, items: { create: [{ productId: ids.jacket, sku: 'TEST-JACKET', quantityOrdered: 40, unitCostCents: 3_773 }] } } as never })).id
    await db.poEventLog.create({ data: { poId: ids.po, poNumber: 'PO-TEST-1', type: 'po.created', payload: {} } as never })
    await db.stockMovement.create({ data: { productId: ids.jacket, locationId: ids.main, change: 2, balanceAfter: 30, reason: 'MANUAL_ADJUSTMENT', actor: `user:${ids.anna}` } as never })
    await db.stockMovement.create({ data: { productId: ids.jacket, locationId: ids.main, change: -1, balanceAfter: 29, reason: 'WRITE_OFF', actor: MAIL } as never })

    ids.order = (await db.order.create({ data: { channel: 'SHOPIFY', channelOrderId: 'TEST-ORDER-1', status: 'PENDING', totalPrice: '10.00', customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: {} } as never })).id
    ids.lot = (await db.lot.create({ data: { productId: ids.jacket, lotNumber: 'LOT-A', unitsReceived: 10, unitsRemaining: 7, expiresAt: daysFrom(20), originPoId: ids.po } })).id
    await db.lot.create({ data: { productId: ids.boots, lotNumber: 'LOT-B', unitsReceived: 5, unitsRemaining: 5, expiresAt: daysFrom(200) } })
    for (const productId of [ids.boots, ids.gloves]) await db.lot.create({ data: { productId, lotNumber: 'LOT-TWICE', unitsReceived: 1, unitsRemaining: 0 } })
    await db.stockMovement.create({ data: { productId: ids.jacket, locationId: ids.main, change: -3, balanceAfter: 27, reason: 'ORDER_PLACED', orderId: ids.order, lotId: ids.lot, actor: 'automation:rule-abc' } as never })
    ids.recall = (await db.lotRecall.create({ data: { lotId: ids.lot, reason: 'Zip breaks', openedBy: MAIL } })).id
    await db.serialNumber.create({ data: { productId: ids.jacket, serialNumber: 'SN-001', lotId: ids.lot, locationId: ids.main } })
    const { createTransfer } = await import('../../stock/stock-transfer.service.js')
    ids.transfer = (await createTransfer({ sourceLocationId: ids.main, destinationLocationId: ids.second, lines: [{ productId: ids.jacket, quantity: 5 }], reference: 'Shop refill', notes: null, actor: MAIL })).id
  })
}, 180_000)
afterAll(async () => { await database?.close() })

describe('supply-status — the Supply desk\'s own levels', () => {
  it('every row is the page\'s; the worst first; counts and pages hold together', async () => {
    const { listSupplyStatuses } = await import('../../supply/supply-status.service.js')
    const page = await inside(() => listSupplyStatuses({}))
    expect(page.total).toBe(3)
    const out = await ask('supply-status')
    expect(out).toMatchObject({ total: 3, counts: page.counts, atRiskWhere: page.countsByWhere, waitingByPage: page.countsByPage, nextCursor: null })
    expect(out.items.map((i: Any) => [i.sku, i.level, i.rule, i.next.words])).toEqual(page.rows.map((r) => [r.sku, r.level, r.rule, r.next.words]))
    expect(out.items[0]).toMatchObject({ sku: 'TEST-GLOVES', level: 'OUT' })
    const first = await ask('supply-status', { limit: 2 })
    const second = await ask('supply-status', { limit: 2, cursor: first.nextCursor })
    expect([...first.items, ...second.items].map((i: Any) => i.sku)).toEqual(page.rows.map((r) => r.sku))
    expect(second.nextCursor).toBeNull()
    expect(await refusal('supply-status', { limit: 2, query: 'x', cursor: first.nextCursor })).toContain('cursor')
  })

  it('named SKUs; unknown ones are said; a parent says in words why it has no level', async () => {
    const out = await ask('supply-status', { skus: ['TEST-BOOTS', 'TEST-FAMILY', 'TEST-NOPE'] })
    expect(out).toMatchObject({ items: [{ sku: 'TEST-BOOTS' }], unknown: ['TEST-NOPE'], noStatus: [{ sku: 'TEST-FAMILY' }] })
    expect(await ask('supply-status', { skus: ['TEST-NOPE'] })).toEqual({ items: [], unknown: ['TEST-NOPE'], nextCursor: null })
    expect(await refusal('supply-status', { productIds: [ids.parent] })).toContain('A parent product has no stock of its own')
    expect((await ask('supply-status', { levels: ['out'] })).items.map((i: Any) => i.sku)).toEqual(['TEST-GLOVES'])
  })

  it('the story: the page\'s events, by name; the cost only with the right', async () => {
    const { story } = await ask('supply-status', { story: ids.jacket, days: 30 })
    const sentences = story.events.map((e: Any) => e.sentence)
    expect(sentences).toEqual(expect.arrayContaining(['Draft PO-TEST-1 made · 40 units', 'Manual adjustment +2 at TEST-MAIN · now 30']))
    const by = (kind: string) => story.events.find((e: Any) => e.kind === kind)
    expect(by('po.created')).toMatchObject({ who: 'Anna Rossi', amountCents: 150_920 })
    expect(by('stock.manual_adjustment').who).toBe('Anna Rossi')
    expect(by('stock.write_off').who).toBe('a person in Nexus')
    expect(await refusal('supply-status', { story: 'nope' })).toBe('No product with this id in this business')
  })

  it('switched off on the server: said in words', async () => {
    vi.stubEnv('NEXUS_DISABLE_SUPPLY_STATUS', '1')
    try { expect(await refusal('supply-status', {})).toContain('switched off') } finally { vi.unstubAllEnvs() }
  })
})

describe('replenishment-setup', () => {
  it('settings: the saved ones with the supplier; a named product without any shows the defaults', async () => {
    expect((await ask('replenishment-setup')).settings).toMatchObject([{ saved: true, sku: 'TEST-JACKET', minStock: 3, reorderPoint: 12, reorderQuantity: 40, supplier: { id: ids.supplier, name: 'Test Supplier' }, updatedAt: expect.anything() }])
    const named = await ask('replenishment-setup', { skus: ['TEST-BOOTS', 'TEST-JACKET', 'TEST-NOPE'] })
    expect(named.settings.map((s: Any) => [s.sku, s.saved, s.reorderPoint])).toEqual([['TEST-BOOTS', false, null], ['TEST-JACKET', true, 12]])
    expect(named.settings[0].updatedAt).toBeNull()
    expect(named.unknown).toEqual(['TEST-NOPE'])
  })

  it('events, what-ifs with one run, jobs', async () => {
    expect((await ask('replenishment-setup', { view: 'events' })).events).toMatchObject([{ name: 'Test sale', expectedLift: 2.5, editable: true }])
    expect((await ask('replenishment-setup', { view: 'scenarios' })).scenarios).toMatchObject([{ id: ids.scenario, lastRun: { id: ids.run, totalUnitsDelta: 12 } }])
    expect((await ask('replenishment-setup', { scenarioId: ids.scenario })).scenario.runs).toHaveLength(1)
    const { run } = await ask('replenishment-setup', { scenarioId: ids.scenario, runId: ids.run })
    expect(run.perSku.shown.map((r: Any) => r.sku)).toEqual(['TEST-JACKET', 'TEST-BOOTS'])
    expect(run.summary.totalCostDeltaCents).toBe(45_276)
    expect(await refusal('replenishment-setup', { scenarioId: 'nope' })).toBe('Scenario not found')
    expect(await refusal('replenishment-setup', { runId: ids.run })).toContain('needs its scenarioId')
    const { REPLENISHMENT_JOBS } = await import('../../replenishment/replenishment-health.service.js')
    expect((await ask('replenishment-setup', { view: 'jobs' })).jobs.map((j: Any) => j.job)).toEqual(REPLENISHMENT_JOBS.map((j) => j.label))
  })

  it('automatic orders: read only; "not known" is never "off"', async () => {
    const out = await ask('replenishment-setup', { view: 'automatic-orders' })
    expect(out.on).toBeNull()
    expect(out.limits.suppliers.shown).toMatchObject([{ name: 'Test Supplier', maxCostCentsEurPerPo: 777_700 }])
    expect(out.lastRun).toMatchObject({ dryRun: true, totalCostCentsCreated: 150_920, notes: expect.stringContaining('costEur=150920c') })
  })
})

describe('transfer-orders', () => {
  it('the list and one by number: places, units per line, the version', async () => {
    const { getTransfer } = await import('../../stock/stock-transfer.service.js')
    const t = await inside(() => getTransfer(ids.transfer))
    const { transfer } = await ask('transfer-orders', { number: t.number.toLowerCase() })
    expect(transfer).toMatchObject({
      id: ids.transfer, number: t.number, status: 'DRAFT', version: t.version, reference: 'Shop refill', from: { code: 'TEST-MAIN' }, to: { code: 'Test-second' }, createdBy: 'a person in Nexus',
      units: { planned: 5, shipped: 0, received: 0, lost: 0, inTransit: 0 }, lines: [{ sku: 'TEST-JACKET', planned: 5 }],
    })
    for (const args of [{}, { statuses: ['draft'] }, { location: 'Test-second' }, { query: 'jacket' }]) expect((await ask('transfer-orders', args)).transfers.map((x: Any) => x.id), JSON.stringify(args)).toEqual([ids.transfer])
    expect((await ask('transfer-orders', { statuses: ['CLOSED'] })).transfers).toEqual([])
    expect(await refusal('transfer-orders', { location: 'NOPE' })).toBe('No location has the code "NOPE".')
    expect(await refusal('transfer-orders', { number: 'TR-9' })).toBe('No transfer TR-9.')
  })
})

describe('lot-trace', () => {
  it('lots: soonest expiry first, empty ones on request; one lot with its whole way', async () => {
    const numbers = async (args: Any) => (await ask('lot-trace', args)).lots.map((l: Any) => l.lotNumber)
    expect(await numbers({})).toEqual(['LOT-A', 'LOT-B'])
    expect(await numbers({ expiringWithinDays: 30 })).toEqual(['LOT-A'])
    expect(await numbers({ sku: 'TEST-BOOTS', includeEmpty: true })).toEqual(['LOT-B', 'LOT-TWICE'])
    expect(await ask('lot-trace', { limit: 1 })).toMatchObject({ lots: [{ lotNumber: 'LOT-A' }], more: true })
    const one = await ask('lot-trace', { lotNumber: 'lot-a' })
    expect(one).toMatchObject({
      lot: { lotId: ids.lot, unitsRemaining: 7 }, cameFrom: { purchaseOrderId: ids.po }, wentTo: { orderIds: { shown: [ids.order] } },
      movements: { shown: [{ change: -3, actor: 'automation' }] }, recalls: [{ recallId: ids.recall, reason: 'Zip breaks', openedBy: 'a person in Nexus' }],
    })
    expect(await ask('lot-trace', { lotId: ids.lot })).toEqual(one)
    expect((await ask('lot-trace', { lotNumber: 'LOT-TWICE' })).severalProducts).toHaveLength(2)
  })

  it('an order\'s lots, recalls, serial numbers; refusals in words', async () => {
    expect((await ask('lot-trace', { orderId: ids.order })).lots).toMatchObject([{ lotNumber: 'LOT-A', sku: 'TEST-JACKET', change: -3 }])
    expect((await ask('lot-trace', { recalls: 'open' })).recalls).toMatchObject([{ recallId: ids.recall, lotNumber: 'LOT-A' }])
    expect((await ask('lot-trace', { recalls: 'closed' })).recalls).toEqual([])
    expect(await ask('lot-trace', { serialNumber: 'sn-001' })).toMatchObject({ serial: { serialNumber: 'SN-001', status: 'AVAILABLE', location: 'TEST-MAIN', lot: { lotNumber: 'LOT-A' } }, lotRecalled: true })
    expect((await ask('lot-trace', { serials: true })).serials).toHaveLength(1)
    expect(await refusal('lot-trace', { lotId: 'nope' })).toBe('Lot not found')
    expect(await refusal('lot-trace', { orderId: 'nope' })).toBe('Order not found')
    expect(await refusal('lot-trace', { serialNumber: 'nope' })).toBe('Serial number not found')
    expect(await refusal('lot-trace', { lotId: ids.lot, orderId: ids.order })).toContain('Name one')
  })
})

describe('stock-locations — totals and bins', () => {
  it('ownWarehouses is the Stock page\'s own strip: units on a parent are in it and named, a cost of 0 is not known', async () => {
    const { readStockKpis } = await import('../../stock/stock-kpis.service.js')
    const k = await inside(() => readStockKpis())
    const { ownWarehouses } = await ask('stock-locations')
    expect(ownWarehouses).toMatchObject({ onHand: 44, reserved: 6, available: 38, unitsOnParents: 10, unitsOnDeleted: 0, stockValue: 1131.9, skusWithoutCost: 2 })
    expect([ownWarehouses.onHand, ownWarehouses.reserved, ownWarehouses.available, ownWarehouses.unitsOnParents, ownWarehouses.stockValue, ownWarehouses.skus.out])
      .toEqual([k.totalStockUnits, k.totalReserved, k.totalAvailable, k.unitsOnParents, k.totalStockValue, k.stockouts])
  })

  it('one location: its bins, what is in them, and the units in no bin; one product\'s bins', async () => {
    const out = await ask('stock-locations', { location: 'TEST-MAIN' })
    expect(out).toMatchObject({ location: { code: 'TEST-MAIN' }, bins: [{ code: 'A-01', units: 20, products: [{ sku: 'TEST-JACKET', units: 20 }] }, { code: 'A-02', units: 0 }], inNoBin: { units: 24 } })
    expect(await ask('stock-locations', { location: 'TEST-MAIN', sku: 'TEST-JACKET' })).toMatchObject({ onHand: 30, bins: [{ code: 'A-01', units: 20 }] })
    expect(await refusal('stock-locations', { location: 'NOPE' })).toContain('No location')
    expect(await refusal('stock-locations', { sku: 'TEST-JACKET' })).toContain('need a location')
  })
})

describe('what Claude never gets', () => {
  const CALLS: Array<[string, () => Any]> = [
    ['supply-status', () => ({})], ['supply-status', () => ({ story: ids.jacket })],
    ['replenishment-setup', () => ({})], ['replenishment-setup', () => ({ view: 'events' })], ['replenishment-setup', () => ({ view: 'scenarios' })], ['replenishment-setup', () => ({ scenarioId: ids.scenario })],
    ['replenishment-setup', () => ({ scenarioId: ids.scenario, runId: ids.run })], ['replenishment-setup', () => ({ view: 'jobs' })], ['replenishment-setup', () => ({ view: 'automatic-orders' })],
    ['transfer-orders', () => ({})], ['lot-trace', () => ({})], ['lot-trace', () => ({ lotId: ids.lot })], ['lot-trace', () => ({ serialNumber: 'SN-001' })], ['lot-trace', () => ({ recalls: 'ALL' })],
    ['stock-locations', () => ({})], ['stock-locations', () => ({ location: 'TEST-MAIN' })],
  ]

  it('no cost without the right, by key or in the notes of a run', async () => {
    const raw = ['150920', '161230', '777700', '45276', '37730', '7546', '1131.9', '3773']
    let seen = 0
    for (const [tool, args] of CALLS) {
      const full = JSON.stringify(await ask(tool, args()))
      const bare = JSON.stringify(await ask(tool, args(), noMoney))
      for (const amount of raw) {
        if (full.includes(amount)) seen++
        expect(bare, `${tool} ${JSON.stringify(args())}: ${amount}`).not.toContain(amount)
      }
    }
    expect(seen, 'the fixture must hold amounts').toBeGreaterThan(8)
    const { lastRun } = await ask('replenishment-setup', { view: 'automatic-orders' }, noMoney)
    expect(lastRun.notes).toBe('Test Supplier: declined (OVER_COST, qty=40, costEur=(amount hidden), costSupplier=(amount hidden))\nTest Supplier: would create PO (1 lines, 40 units, (amount hidden) / (amount hidden))')
  })

  it('no e-mail, login or business id; no link', async () => {
    for (const [tool, args] of CALLS) {
      const text = JSON.stringify(await ask(tool, args()))
      expect(text, tool).not.toMatch(/example\.test|workspaceId|"href"|https?:\/\//)
      expect(text, tool).not.toContain(ids.anna)
    }
  })

  it('a change: every table is the same after every call', async () => {
    const before = await everything()
    for (const [tool, args] of CALLS) await ask(tool, args())
    expect(await everything()).toEqual(before)
  })

  it('read only, and refused without the page\'s right', async () => {
    for (const name of ['supply-status', 'replenishment-setup', 'transfer-orders', 'lot-trace', 'stock-locations']) {
      expect(getTool(name)).toMatchObject({ readOnly: true, riskTier: 'low' })
      expect(getTool(name)!.execute).toBeUndefined()
      await expect(callTool(who(['ai.run']), name, {})).rejects.toMatchObject({ code: 'forbidden' })
    }
  })
})
