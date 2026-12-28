/**
 * The euro of a past day (GET /api/stock/as-of?value=1), of what was written off (GET /api/stock/write-offs), the brand of a stockout and
 * of a row of a stock file, and the note of a reservation: through the real routes and real SQL. Business profiles are ON, and the money
 * is asked for by a person who may see costs and by one who may not.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { FIELDS } from '@nexus/shared/permissions'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'
import { costOnDay } from './past-costs.service.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []) }
  return { addJobSafely: vi.fn(async () => undefined), outboundSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, channelSyncQueue: queue, bulkJobQueue: queue, redis: { connection: null } }
})
vi.mock('../product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(async () => undefined), refreshMany: vi.fn(async () => undefined), refreshInTransaction: vi.fn(async () => undefined) } }))

const [A, B] = ['ws_past_a', 'ws_past_b']
const DAY = 24 * 3600_000
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const sql = async (text: string, params: unknown[] = []) => (await database.db.query(text, params)).rows as any[]
const at = (daysAgo: number) => new Date(Date.now() - daysAgo * DAY).toISOString()
const romeDay = (daysAgo: number) => new Date(at(daysAgo)).toLocaleDateString('en-CA', { timeZone: 'Europe/Rome' })

describe('what a piece cost on a past day (pure)', () => {
  const end = new Date('2026-12-01T00:00:00Z')
  const on = (day: string, before: number | null | undefined, after: number | null | undefined) => ({ at: new Date(`2026-${day}T10:00:00Z`), before, after })
  const today = { typed: 5000, present: 5000 }
  it('🔴 the first change after the day says what stood there; nothing noted = today’s cost, and it says so', () => {
    expect(costOnDay(end, [on('11-02', 3000, 4000), on('12-05', 4000, 4500), on('12-20', 4500, 5000)], today, null)).toEqual({ cents: 4000, how: 'DAY' })
    expect(costOnDay(end, [], today, null)).toEqual({ cents: 5000, how: 'TODAY' })
    // Nothing changed since: the last note up to the day is still today's cost.
    expect(costOnDay(end, [on('11-02', 3000, 5000)], today, null)).toEqual({ cents: 5000, how: 'DAY' })
    // Somebody changed it on a way that notes nothing.
    expect(costOnDay(end, [on('11-02', 3000, 4000)], today, null)).toEqual({ cents: 5000, how: 'TODAY' })
  })
  it('no cost was typed on the day, or the note does not say it: the note before it, else today’s cost; no cost at all is no number', () => {
    expect(costOnDay(end, [on('12-05', null, 5000)], today, null)).toEqual({ cents: 5000, how: 'TODAY' })
    expect(costOnDay(end, [on('11-02', 3000, 4000), on('12-05', undefined, 5000)], today, null)).toEqual({ cents: 4000, how: 'DAY' })
    expect(costOnDay(end, [on('12-05', undefined, 5000)], today, null)).toEqual({ cents: 5000, how: 'TODAY' })
    expect(costOnDay(end, [], { typed: null, present: 4400 }, 4100)).toEqual({ cents: 4100, how: 'DAY' })
    expect(costOnDay(end, [], { typed: null, present: null }, null)).toBeNull()
  })
})

describe('the euro of a past day and of the write-offs', () => {
  let app: FastifyInstance
  const loc = { main: '', outlet: '', fba: '' }
  const call = async (method: 'GET' | 'POST', url: string, o: { business?: string; sees?: boolean; payload?: unknown } = {}) => {
    const r = await app.inject({ method, url: `/api/stock/${url}`, headers: { 'x-business': o.business ?? A, 'x-sees': o.sees === false ? '0' : '1' }, ...(o.payload === undefined ? {} : { payload: o.payload as never }) })
    return { status: r.statusCode, body: r.json() as any, text: r.body }
  }
  const product = async (sku: string, o: { cost?: number | null; average?: number; levels?: Array<[string, number]>; brand?: string; parentId?: string } = {}) => {
    const id = randomUUID()
    await sql(`INSERT INTO "Product" (id,"workspaceId",sku,name,"basePrice","costPrice","weightedAvgCostCents",brand,"parentId","updatedAt") VALUES ($1,$2,$3,$3,90,$4,$5,$6,$7,now())`, [id, A, sku, o.cost ?? null, o.average ?? null, o.brand ?? null, o.parentId ?? null])
    for (const [l, q] of o.levels ?? []) {
      await sql(`INSERT INTO "StockLevel" (id,"workspaceId","locationId","productId",quantity,reserved,available,"lastUpdatedAt") VALUES ($1,$2,$3,$4,$5,0,$5,now())`, [randomUUID(), A, l, id, q])
      await sql(`INSERT INTO "StockMovement" (id,"workspaceId","productId","locationId",change,"balanceAfter",reason,"createdAt") VALUES ($1,$2,$3,$4,$5,$5,'INBOUND_RECEIVED',$6)`, [randomUUID(), A, id, l, q, at(60)])
    }
    return id
  }
  const cost = (productId: string, before: unknown, after: unknown, days: number, action = 'update') =>
    sql(`INSERT INTO "AuditLog" (id,"workspaceId","entityType","entityId",action,before,after,"createdAt") VALUES ($1,$2,'Product',$3,$4,$5,$6,$7)`, [randomUUID(), A, productId, action, JSON.stringify(before), JSON.stringify(after), at(days)])
  const off = (productId: string, units: number, o: { cogs?: number | null; notes?: string; days?: number; reason?: string; id?: string; before?: number } = {}) =>
    sql(`INSERT INTO "StockMovement" (id,"workspaceId","productId","locationId",change,"quantityBefore","balanceAfter",reason,"cogsCents",notes,"createdAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8::"StockMovementReason",$9,$10,$11)`,
      [o.id ?? randomUUID(), A, productId, loc.main, -units, o.before ?? 50, (o.before ?? 50) - units, o.reason ?? 'WRITE_OFF', o.cogs ?? null, o.notes ?? null, at(o.days ?? 5)])

  beforeAll(async () => {
    database = await formulaDatabase()
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    for (const id of [A, B]) await sql(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1,$1,'active','past',$1,now())`, [id])
    for (const [key, type, code] of [['main', 'WAREHOUSE', 'IT-MAIN'], ['outlet', 'WAREHOUSE', 'IT-OUTLET'], ['fba', 'AMAZON_FBA', 'AMAZON-EU-FBA']] as const) {
      loc[key] = randomUUID()
      await sql(`INSERT INTO "StockLocation" (id,"workspaceId",type,code,name,"updatedAt") VALUES ($1,$2,$3,$4,$4,now())`, [loc[key], A, type, code])
    }
    app = Fastify()
    app.addHook('preHandler', (request, _reply, done) => {
      ;(request as any).__rbacResolved = { isOwner: false, permissions: new Set(request.headers['x-sees'] === '1' ? [FIELDS.financialsCostsView] : []) }
      withWorkspace({ workspaceId: String(request.headers['x-business']), actorUserId: null, membershipId: null, roleKeys: [] }, done)
    })
    await app.register((await import('@fastify/multipart')).default)
    await app.register((await import('../../routes/stock.routes.js')).default, { prefix: '/api' })
    await app.ready()
  }, 180_000)
  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await app?.close()
    await database?.close()
  })

  it('🔴 as of a date: the cost of that day where it was noted, else today’s; only for a person who may see costs, and only this business', async () => {
    const levels: Array<[string, number]> = [[loc.main, 4], [loc.outlet, 1]]
    const sheet = await product('V-SHEET', { cost: 50, levels }), order = await product('V-ORDER', { cost: 45.5, levels }), quiet = await product('V-QUIET', { cost: 30, levels })
    const received = await product('V-RECEIVED', { average: 2100, levels }), none = await product('V-NONE', { levels })
    await cost(sheet, { field: 'costPrice', value: '40.00' }, { field: 'costPrice', value: '50.00' }, 3)
    await cost(sheet, { field: 'name', value: 'x' }, { field: 'name', value: 'y' }, 4)
    await cost(order, { costCents: 4400 }, { costCents: 4550 }, 2, 'cost')
    const layer = (productId: string, euro: number, days: number, o: { freight?: number; notes?: string } = {}) =>
      sql(`INSERT INTO "StockCostLayer" (id,"workspaceId","productId","unitCost","freightCents","unitsReceived","unitsRemaining","receivedAt",notes) VALUES ($1,$2,$3,$4,$5,5,5,$6,$7)`, [randomUUID(), A, productId, euro, o.freight ?? null, at(days), o.notes ?? null])
    await layer(received, 18, 60, { freight: 100 })
    await layer(received, 23, 2)
    await layer(received, 99, 20, { notes: 'No receipt: counted' })

    const day = `as-of?date=${romeDay(10)}&value=1`
    const { body } = await call('GET', day)
    const costs = Object.fromEntries(body.items.map((i: any) => [i.sku, i.cost]))
    expect(costs).toEqual({
      'V-SHEET': { unitCostCents: 4000, how: 'DAY' }, 'V-ORDER': { unitCostCents: 4400, how: 'DAY' }, 'V-QUIET': { unitCostCents: 3000, how: 'TODAY' },
      'V-RECEIVED': { unitCostCents: 1900, how: 'DAY' }, 'V-NONE': null,
    })
    // Today is no past day: its cost is known.
    expect((await call('GET', `as-of?date=${romeDay(0)}&value=1&productId=${quiet}`)).body.items[0].cost).toEqual({ unitCostCents: 3000, how: 'DAY' })
    const hidden = await call('GET', day, { sees: false })
    expect(hidden.body.items).toHaveLength(5)
    expect(hidden.body.items.every((i: any) => !('cost' in i))).toBe(true)
    // Whole numbers only: an id is random and holds "4000" now and then.
    expect(hidden.text).not.toMatch(/[:,\[](4000|4400)[,}\]]|unitCostCents/)
    // Not asked for: not worked out.
    expect('cost' in (await call('GET', `as-of?date=${romeDay(10)}`)).body.items[0]).toBe(false)
    expect((await call('GET', day, { business: B })).body.items).toEqual([])
    expect(none).toBeTruthy()
  })

  it('🔴 write-offs: the cost kept with the movement, older ones at today’s cost; what was taken back does not count; what a transfer lost does', async () => {
    const a = await product('W-A', { cost: 20 }), b = await product('W-B')
    await off(a, 2, { cogs: 3000, notes: '[DAMAGE] wet' })
    await off(a, 3, { notes: '[DAMAGE]' })
    await off(b, 1, { cogs: 0, notes: '[THEFT]' })
    await off(a, 4, { cogs: 5200, reason: 'TRANSIT_LOST', notes: 'Transfer TR-000001 closed' })
    await off(a, 1, { cogs: 1300, notes: 'Held units written off' })
    await off(a, 9, { cogs: 9900, notes: '[SCRAP]', days: 90 })
    // Undo in the message after the press: "[UNDO]" puts the shelf back to the number before. And Undo in Change history names the movement.
    await off(a, 7, { cogs: 7700, notes: '[SCRAP]', before: 40 })
    await sql(`INSERT INTO "StockMovement" (id,"workspaceId","productId","locationId",change,"quantityBefore","balanceAfter",reason,notes,"createdAt") VALUES ($1,$2,$3,$4,7,33,40,'INVENTORY_COUNT','[UNDO]',$5)`, [randomUUID(), A, a, loc.main, new Date(Date.parse(at(5)) + 20_000).toISOString()])
    const named = randomUUID()
    await off(a, 6, { cogs: 6600, notes: '[SCRAP]', id: named })
    await sql(`INSERT INTO "StockMovement" (id,"workspaceId","productId","locationId",change,"balanceAfter",reason,"referenceType","referenceId","createdAt") VALUES ($1,$2,$3,$4,6,50,'MANUAL_ADJUSTMENT','Undo',$5,$6)`, [randomUUID(), A, a, loc.main, named, at(1)])

    const { body } = await call('GET', `write-offs?from=${romeDay(29)}`)
    expect(body).toMatchObject({ costs: true, units: 11, valueCents: 3000 + 3 * 2000 + 5200 + 1300, unitsAtToday: 3, unitsWithoutCost: 1 })
    expect(body.reasons).toEqual([
      { id: 'DAMAGE', units: 5, valueCents: 9000, unitsAtToday: 3, unitsWithoutCost: 0 },
      { id: 'LOST', units: 4, valueCents: 5200, unitsAtToday: 0, unitsWithoutCost: 0 },
      { id: 'OTHER', units: 1, valueCents: 1300, unitsAtToday: 0, unitsWithoutCost: 0 },
      { id: 'THEFT', units: 1, valueCents: null, unitsAtToday: 0, unitsWithoutCost: 1 },
    ])
    expect((await call('GET', `write-offs?from=${romeDay(100)}`)).body.units).toBe(20)
    const hidden = await call('GET', `write-offs?from=${romeDay(29)}`, { sees: false })
    expect(hidden.body).toMatchObject({ costs: false, units: 11, valueCents: null })
    expect(hidden.text).not.toMatch(/9000|5200|15500/)
    expect((await call('GET', `write-offs?from=${romeDay(29)}`, { business: B })).body).toMatchObject({ units: 0, reasons: [] })
    expect((await call('GET', 'write-offs?from=2026-02-31')).status).toBe(400)
  })

  it('🔴 brand: a stockout and a row of a stock file carry the brand of the product, else of its family', async () => {
    const inA = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: A, actorUserId: null, membershipId: null, roleKeys: [] }, work)
    const family = await product('B-FAMILY', { brand: 'Aireon' }), size = await product('B-SIZE', { parentId: family }), plain = await product('B-PLAIN')
    for (const [id, sku] of [[size, 'B-SIZE'], [plain, 'B-PLAIN']]) await sql(`INSERT INTO "StockoutEvent" (id,"workspaceId","productId",sku,"locationId","startedAt","detectedBy","velocityAtStart") VALUES ($1,$2,$3,$4,$5,$6,'cron',1)`, [randomUUID(), A, id, sku, loc.main, at(3)])
    const { listStockoutEvents } = await import('../stockout-detector.service.js')
    const { items } = await inA(() => listStockoutEvents({ sinceDays: 30 }))
    expect(Object.fromEntries(items.map((i) => [i.sku, i.brand]))).toEqual({ 'B-SIZE': 'Aireon', 'B-PLAIN': null })
    const { previewImport } = await import('../stock-import.service.js')
    const { rows } = await inA(() => previewImport({ rows: ['B-SIZE', 'B-PLAIN', 'B-NOWHERE'].map((raw) => ({ raw, quantity: 1 })) as never, locationCode: 'IT-MAIN', mode: 'SET', target: 'WAREHOUSE' }))
    expect(rows.map((r) => r.brand)).toEqual(['Aireon', null, null])
  })

  it('🔴 Matrix and Cards of the Overview filter by ABC and by fulfilment', async () => {
    for (const [sku, abc, by] of [['M-A', 'A', 'FBM'], ['M-B', 'B', 'FBM'], ['M-C', 'A', 'FBA']]) await sql(`UPDATE "Product" SET "abcClass"=$2, "fulfillmentMethod"=$3 WHERE id=$1`, [await product(sku), abc, by])
    const skus = async (query: string) => (await call('GET', `by-product?search=M-&${query}`)).body.products.map((p: any) => p.sku).sort()
    expect([await skus('abcClass=A'), await skus('abcClass=A,B&fulfillmentMethod=FBM'), await skus('fulfillmentMethod=FBA')]).toEqual([['M-A', 'M-C'], ['M-A', 'M-B'], ['M-C']])
  })

  it('🔴 the note of a reservation made for many rows is kept, and Reserved shows it', async () => {
    const held = await product('N-HELD', { levels: [[loc.main, 5]] })
    const made = await call('POST', 'reserve', { payload: { productId: held, locationId: loc.main, quantity: 2, reason: 'MANUAL_HOLD', note: '  For the fair  ' } })
    expect(made.status, made.text).toBe(200)
    const [move] = await sql(`SELECT notes FROM "StockMovement" WHERE "productId"=$1 AND reason='RESERVATION_CREATED'`, [held])
    expect(move.notes).toContain('· For the fair')
    const list = (await call('GET', 'reservations')).body
    expect(JSON.stringify(list)).toContain('For the fair')
  })
})
