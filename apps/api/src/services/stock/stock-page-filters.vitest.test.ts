/**
 * The reads behind the filters, files and small charts of the Stock pages: Stock sync history (person, day, search, chart), Movements
 * (person, chart), Reserved (kind, location, source, search on the settled tabs), the stock file of all warehouses, the channels of
 * Sync control, Shopify's last report, the suggested moves past the first 8, and what was marked for write-off. All of them only read.
 *
 * Business profiles are ON, as on live: business A has the rows, business B must never see one of them.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []) }
  return { addJobSafely: vi.fn(async () => undefined), outboundSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, channelSyncQueue: queue, bulkJobQueue: queue, redis: { connection: null } }
})

const [A, B] = ['ws_filters_a', 'ws_filters_b']
const DAY = 24 * 3600_000
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const sql = async (text: string, params: unknown[] = []) => (await database.db.query(text, params)).rows as any[]
const at = (daysAgo: number) => new Date(Date.now() - daysAgo * DAY).toISOString()
const romeDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Europe/Rome' })

describe('the filters and files of the Stock pages', () => {
  let app: FastifyInstance
  const place = { main: '', outlet: '', fba: '', shop: '' }
  const product = { jacket: '', gloves: '' }
  const person = randomUUID()
  const read = async (path: string, business = A) => {
    const answer = await app.inject({ method: 'GET', url: `/api/stock/${path}`, headers: { 'x-business': business } })
    expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200)
    return answer.json() as any
  }
  const text = async (path: string, business = A) => (await app.inject({ method: 'GET', url: `/api/stock/${path}`, headers: { 'x-business': business } })).body

  const movement = (o: { productId: string; locationId: string; change: number; reason: string; actor?: string | null; days?: number; reservationId?: string; notes?: string }) =>
    sql(`INSERT INTO "StockMovement" (id,"workspaceId","productId","locationId",change,"balanceAfter",reason,actor,"reservationId",notes,"createdAt") VALUES ($1,$2,$3,$4,$5,0,$6::"StockMovementReason",$7,$8,$9,$10)`,
      [randomUUID(), A, o.productId, o.locationId, o.change, o.reason, o.actor ?? null, o.reservationId ?? null, o.notes ?? null, at(o.days ?? 0)])
  const audit = (o: { actor: string; scope?: string; name: string; field?: string; reason?: string; days: number }) =>
    sql(`INSERT INTO "SyncControlAudit" (id,"workspaceId",actor,"scopeType","scopeId","scopeName",field,reason,"createdAt") VALUES ($1,$2,$3,$4,'x',$5,$6,$7,$8)`,
      [randomUUID(), A, o.actor, o.scope ?? 'LISTING', o.name, o.field ?? 'stockBuffer', o.reason ?? null, at(o.days)])
  const hold = async (o: { productId: string; locationId: string; reason: string; orderId?: string; consumed?: boolean; released?: boolean; days: number }) => {
    const id = randomUUID()
    const [level] = await sql(`SELECT id FROM "StockLevel" WHERE "productId"=$1 AND "locationId"=$2`, [o.productId, o.locationId])
    await sql(`INSERT INTO "StockReservation" (id,"workspaceId","stockLevelId",quantity,reason,"orderId","expiresAt","consumedAt","releasedAt","createdAt") VALUES ($1,$2,$3,1,$4,$5,$6,$7,$8,$9)`,
      [id, A, level.id, o.reason, o.orderId ?? null, at(-30), o.consumed ? at(0) : null, o.released ? at(0) : null, at(o.days)])
    return id
  }

  beforeAll(async () => {
    database = await formulaDatabase()
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    for (const id of [A, B]) await sql(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1,$1,'active','filters',$1,now())`, [id])
    const location = async (type: string, code: string, channel: string | null = null) => {
      const id = randomUUID()
      await sql(`INSERT INTO "StockLocation" (id,"workspaceId",type,code,name,"externalChannel","externalLocationId","updatedAt") VALUES ($1,$2,$3,$4,$4,$5,$6,now())`, [id, A, type, code, channel, channel && '77'])
      return id
    }
    place.main = await location('WAREHOUSE', 'IT-MAIN')
    place.outlet = await location('WAREHOUSE', 'IT-OUTLET')
    place.fba = await location('AMAZON_FBA', 'AMAZON-EU-FBA')
    place.shop = await location('SHOPIFY_LOCATION', 'SHOPIFY-SHOP', 'SHOPIFY')
    const item = async (sku: string, name: string, levels: Array<[string, number]>) => {
      const id = randomUUID()
      await sql(`INSERT INTO "Product" (id,"workspaceId",sku,name,"basePrice","lowStockThreshold","updatedAt") VALUES ($1,$2,$3,$4,10,5,now())`, [id, A, sku, name])
      for (const [l, q] of levels) await sql(`INSERT INTO "StockLevel" (id,"workspaceId","locationId","productId",quantity,reserved,available,"lastUpdatedAt") VALUES ($1,$2,$3,$4,$5,0,$5,now())`, [randomUUID(), A, l, id, q])
      return id
    }
    product.jacket = await item('T-JACKET', 'Test jacket è', [[place.main, 40], [place.outlet, 0], [place.fba, 9]])
    product.gloves = await item('T-GLOVES', 'Test gloves', [[place.main, 7], [place.outlet, 3]])
    app = Fastify()
    app.addHook('preHandler', (request, _reply, done) => { withWorkspace({ workspaceId: String(request.headers['x-business']), actorUserId: null, membershipId: null, roleKeys: [] }, done) })
    await app.register((await import('@fastify/multipart')).default)
    await app.register((await import('../../routes/stock.routes.js')).default, { prefix: '/api' })
    await app.register((await import('../../routes/sync-control.routes.js')).default, { prefix: '/api' })
    await app.ready()
  }, 180_000)

  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await app?.close()
    await database?.close()
  })

  it('stock sync history: by person, by day and by a word of the target or the reason; who and each day beside it', async () => {
    await audit({ actor: 'anna@example.test', name: 'T-JACKET · eBay IT', days: 0 })
    await audit({ actor: 'anna@example.test', name: 'T-GLOVES · eBay IT', days: 3 })
    await audit({ actor: 'excel:bruno@example.test', name: 'T-GLOVES · Amazon IT', reason: 'Photos are redone', days: 3 })
    await audit({ actor: 'system:drift', scope: 'POLICY', name: 'ETSY:*', field: 'pushesPaused', days: 40 })
    const names = async (query: string) => (await read(`sync-control/audit?${query}`)).rows.map((r: any) => r.scopeName).sort()

    expect((await read('sync-control/audit?')).total).toBe(4)
    expect(await names('actor=anna@example.test')).toEqual(['T-GLOVES · eBay IT', 'T-JACKET · eBay IT'])
    expect(await names('actor=anna@example.test,system:drift')).toHaveLength(3)
    const third = romeDay(at(3))
    expect(await names(`from=${third}&to=${third}`)).toEqual(['T-GLOVES · Amazon IT', 'T-GLOVES · eBay IT'])
    expect(await names('q=t-gloves')).toEqual(['T-GLOVES · Amazon IT', 'T-GLOVES · eBay IT'])
    expect(await names('q=photos')).toEqual(['T-GLOVES · Amazon IT'])
    expect(await read(`sync-control/audit?q=t-gloves&actor=anna@example.test&from=${third}`)).toMatchObject({ total: 1 })
    expect((await app.inject({ method: 'GET', url: '/api/stock/sync-control/audit?from=2026-02-31', headers: { 'x-business': A } })).statusCode).toBe(400)

    const facets = await read(`sync-control/audit/facets?q=t-gloves&from=${romeDay(at(0))}`)
    expect(facets.people).toEqual([{ actor: 'anna@example.test', changes: 2 }, { actor: 'excel:bruno@example.test', changes: 1 }, { actor: 'system:drift', changes: 1 }])
    expect(facets.days).toHaveLength(14)
    // The chart keeps the search and leaves the picked days out: it shows where to look.
    expect(facets.days.filter((d: any) => d.changes)).toEqual([{ day: third, changes: 2 }])
    expect(facets.days[13].day).toBe(romeDay(at(0)))

    expect(await read('sync-control/audit?', B)).toMatchObject({ total: 0, rows: [] })
    expect(await read('sync-control/audit/facets?', B)).toMatchObject({ people: [] })
  })

  it('movements: by person, and what came in and went out per day in our own warehouses', async () => {
    await sql(`INSERT INTO "UserProfile" (id,email,"displayName","updatedAt") VALUES ($1,'anna@example.test','Anna Test',now())`, [person])
    await movement({ productId: product.jacket, locationId: place.main, change: 12, reason: 'INBOUND_RECEIVED', actor: person, days: 2 })
    await movement({ productId: product.jacket, locationId: place.main, change: -2, reason: 'ORDER_PLACED', actor: 'system:orders', days: 2 })
    await movement({ productId: product.gloves, locationId: place.outlet, change: -1, reason: 'WRITE_OFF', actor: 'anna@example.test', days: 0 })
    await movement({ productId: product.gloves, locationId: place.main, change: 5, reason: 'MANUAL_ADJUSTMENT', actor: null, days: 30 })
    await movement({ productId: product.jacket, locationId: place.fba, change: 9, reason: 'SYNC_RECONCILIATION', actor: 'system:amazon', days: 1 })
    const changes = async (query: string) => (await read(`movements?${query}`)).movements.map((m: any) => m.change).sort((a: number, b: number) => a - b)

    const people = await read('movements/people')
    expect(people.amazon).toBe(true)
    expect(people.people.filter((p: any) => p.actorName).map((p: any) => p.actorName)).toEqual(['Anna Test', 'Anna Test'])
    expect(people.people.map((p: any) => p.actor)).toEqual(expect.arrayContaining([person, 'anna@example.test', 'system:orders', null]))
    // The page writes "Amazon" at an Amazon FBA location, whoever read the number: that name is no person's.
    expect(people.people.map((p: any) => p.actor)).not.toContain('system:amazon')

    expect(await changes(`actor=${person},anna@example.test`)).toEqual([-1, 12])
    expect(await changes('actor=-')).toEqual([5])
    expect(await changes('actor=amazon')).toEqual([9])
    expect(await changes('actor=system:amazon,system:orders')).toEqual([-2])
    expect((await text(`movements/export.csv?actor=${person}`)).trim().split('\r\n')).toHaveLength(2)

    const { days } = await read('movements/days?')
    expect(days).toHaveLength(14)
    expect(days.filter((d: any) => d.in || d.out)).toEqual([{ day: romeDay(at(2)), in: 12, out: 2 }, { day: romeDay(at(0)), in: 0, out: 1 }])
    expect((await read(`movements/days?actor=system:orders&from=${romeDay(at(0))}`)).days.filter((d: any) => d.in || d.out)).toEqual([{ day: romeDay(at(2)), in: 0, out: 2 }])

    expect((await read('movements/people', B))).toEqual({ people: [], amazon: false })
    expect((await read('movements/days?', B)).days.some((d: any) => d.in || d.out)).toBe(false)
  })

  it('reserved: the settled tabs filter by kind, location, source and search, page by page; a hold made by hand says who and why', async () => {
    const order = async (channel: string, number: string, metadata: string | null = null) => {
      const id = randomUUID()
      await sql(`INSERT INTO "Order" (id,"workspaceId",channel,"channelOrderId","totalPrice","shippingAddress","customerName","customerEmail","shopifyMetadata","updatedAt") VALUES ($1,$2,$3::"OrderChannel",$4,10,'{}','Test','t@example.test',$5,now())`, [id, A, channel, number, metadata])
      return id
    }
    const ebay = await hold({ productId: product.jacket, locationId: place.main, reason: 'OPEN_ORDER', orderId: await order('EBAY', '11-22222-33333'), consumed: true, days: 4 })
    const shop = await hold({ productId: product.gloves, locationId: place.outlet, reason: 'OPEN_ORDER', orderId: await order('SHOPIFY', '5550001', '{"name":"#1500"}'), consumed: true, days: 3 })
    const made = await hold({ productId: product.gloves, locationId: place.main, reason: 'PROMOTION', released: true, days: 2 })
    const odd = await hold({ productId: product.gloves, locationId: place.main, reason: 'SOMETHING_OLD', released: true, days: 1 })
    await movement({ productId: product.gloves, locationId: place.main, change: 0, reason: 'RESERVATION_CREATED', actor: person, reservationId: made, notes: 'Reserved 1 for PROMOTION · for the window' })
    const ids = async (query: string, business = A) => (await read(`reservations?${query}`, business)).reservations.map((r: any) => r.id)

    expect(await ids('status=all')).toEqual([odd, made, shop, ebay])
    expect(await ids('status=consumed&kind=order')).toEqual([shop, ebay])
    expect(await ids('status=released&kind=promotion')).toEqual([made])
    expect(await ids('status=all&kind=other')).toEqual([odd])
    expect(await ids('status=all&kind=promotion,other')).toEqual([odd, made])
    expect(await ids('status=all&kind=constructor')).toEqual([])
    expect(await ids('status=consumed&location=IT-OUTLET')).toEqual([shop])
    expect(await ids('status=all&source=EBAY')).toEqual([ebay])
    expect(await ids('status=all&source=SHOPIFY,HAND')).toEqual([made, shop])
    expect(await ids('status=all&source=nowhere')).toEqual([])
    expect(await ids('status=consumed&q=22222')).toEqual([ebay])
    expect(await ids('status=consumed&q=%231500')).toEqual([shop])
    expect(await ids('status=all&q=t-gloves&kind=order')).toEqual([shop])
    // Page by page, with the number of all that match on the first page.
    const first = await read('reservations?status=all&q=test%20&limit=3')
    expect([first.total, first.count]).toEqual([4, 3])
    expect(await ids(`status=all&q=test%20&limit=3&cursor=${encodeURIComponent(first.nextCursor)}`)).toEqual([ebay])

    const rows = (await read('reservations?status=all')).reservations
    expect(rows.find((r: any) => r.id === made).madeBy).toEqual({ actor: person, name: 'Anna Test', note: 'for the window' })
    expect(rows.find((r: any) => r.id === ebay).madeBy).toBeNull()

    expect(await ids('status=all', B)).toEqual([])
    expect(await ids('status=all&q=test', B)).toEqual([])
    expect(await read('reservations?status=all&location=IT-MAIN', B)).toMatchObject({ total: 0 })
  })

  it('the stock file of all warehouses: one line per product, the sums and each warehouse; Amazon FBA is not in it', async () => {
    const file = await text('export?all=1')
    expect(file.charCodeAt(0), 'the mark that lets Excel read è').toBe(0xfeff)
    const lines = file.replace('\uFEFF', '').trim().split('\r\n')
    expect(lines[0]).toBe('sku,name,ean,on hand (all),reserved (all),available (all),IT-MAIN on hand,IT-MAIN reserved,IT-MAIN available,IT-OUTLET on hand,IT-OUTLET reserved,IT-OUTLET available,follow,buffer')
    expect(lines.slice(1)).toEqual(['T-GLOVES,Test gloves,,10,0,10,7,0,7,3,0,3,,0', 'T-JACKET,Test jacket è,,40,0,40,40,0,40,0,0,0,,0'])
    // The file of one location stays what the import reads.
    expect((await text('export?locationCode=IT-MAIN')).split('\r\n').slice(0, 2)).toEqual(['sku,quantity,name,ean,reserved,available,follow,buffer', 'T-GLOVES,7,Test gloves,,0,7,,0'])
    expect((await text('export?all=1', B)).replace('\uFEFF', '').trim().split('\r\n')).toEqual(['sku,name,ean,on hand (all),reserved (all),available (all),follow,buffer'])
  })

  it('the channels of Sync control: live or a dry run, the last stock number that arrived, what failed in 24 hours', async () => {
    const row = (channel: string, status: string, o: { syncedAt?: string; updated?: string; type?: string }) => sql(
      `INSERT INTO "OutboundSyncQueue" (id,"workspaceId","productId","targetChannel","syncStatus",payload,"syncType","syncedAt","updatedAt") VALUES ($1,$2,$3,$4::"SyncChannel",$5::"OutboundSyncStatus",'{}',$6,$7,$8)`,
      [randomUUID(), A, product.jacket, channel, status, o.type ?? 'QUANTITY_UPDATE', o.syncedAt ?? null, o.updated ?? at(0)])
    const last = at(1)
    await row('EBAY', 'SUCCESS', { syncedAt: at(3) })
    await row('EBAY', 'SUCCESS', { syncedAt: last })
    await row('EBAY', 'SUCCESS', { syncedAt: at(0), type: 'PRICE_UPDATE' })
    await row('EBAY', 'FAILED', {})
    await row('EBAY', 'FAILED', { updated: at(2) })
    await row('ETSY', 'SKIPPED', {}) // a dry run: nothing arrived
    vi.stubEnv('NEXUS_ENABLE_AMAZON_PUBLISH', 'true')
    vi.stubEnv('AMAZON_PUBLISH_MODE', 'live')
    try {
      const { pushes } = await read('sync-control/overview')
      const of = (channel: string) => pushes.find((p: any) => p.channel === channel)
      expect(pushes.map((p: any) => p.channel)).toEqual(['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY'])
      expect(of('EBAY')).toMatchObject({ failed24h: 1 })
      expect(Math.abs(Date.parse(of('EBAY').lastSentAt) - Date.parse(last))).toBeLessThan(1000)
      expect(of('AMAZON')).toEqual({ channel: 'AMAZON', mode: 'live', lastSentAt: null, failed24h: 0 })
      expect(of('ETSY')).toMatchObject({ lastSentAt: null, failed24h: 0 })
      expect((await read('sync-control/overview', B)).pushes.find((p: any) => p.channel === 'EBAY')).toMatchObject({ lastSentAt: null, failed24h: 0 })
    } finally { vi.unstubAllEnvs() }
  })

  it('a Shopify location says when Shopify last sent a number of it', async () => {
    const when = at(1)
    await sql(`INSERT INTO "ChannelStockEvent" (id,"workspaceId",channel,"channelEventId",sku,"locationId","channelReportedQty","localQtyAtObservation",drift,"createdAt","updatedAt") VALUES ($1,$2,'SHOPIFY','e1','T-JACKET',$3,4,4,0,$4,now())`,
      [randomUUID(), A, place.shop, when])
    const { locations } = await read('shopify-locations')
    expect(locations).toHaveLength(1)
    expect(Math.abs(Date.parse(locations[0].lastReportAt) - Date.parse(when))).toBeLessThan(1000)
    expect((await read('shopify-locations', B)).locations).toEqual([])
  })

  it('marked for write-off: one mark per product with who and why, gone once the units are written off', async () => {
    const mark = (productId: string, days: number, reason: string | null) => sql(
      `INSERT INTO "Notification" (id,"workspaceId","userId",type,title,"entityType","entityId",meta,"createdAt") VALUES ($1,$2,$3,'write-off-candidate','x','Product',$4,$5,$6)`,
      [randomUUID(), A, person, productId, JSON.stringify({ reason }), at(days)])
    await mark(product.jacket, 9, 'old words')
    await mark(product.jacket, 3, 'mould')
    await mark(product.gloves, 5, null) // its write-off came later (the movement of today above)
    const { marks } = await read('write-off-marks')
    expect(marks).toEqual([{ productId: product.jacket, at: expect.any(String), by: 'Anna Test', reason: 'mould' }])
    await mark(product.gloves, -1, null)
    expect((await read('write-off-marks')).marks).toHaveLength(2)
    expect(await read('write-off-marks', B)).toEqual({ marks: [] })
  })

  it('suggested moves: 8 for the panel of the Overview, all of them for the page that asks', async () => {
    for (let i = 0; i < 12; i++) {
      const id = randomUUID()
      await sql(`INSERT INTO "Product" (id,"workspaceId",sku,name,"basePrice","lowStockThreshold","updatedAt") VALUES ($1,$2,$3,'Gap',10,5,now())`, [id, A, `Z-GAP-${String(i).padStart(2, '0')}`])
      for (const [l, q] of [[place.main, 50], [place.outlet, 1]] as const) await sql(`INSERT INTO "StockLevel" (id,"workspaceId","locationId","productId",quantity,reserved,available,"lastUpdatedAt") VALUES ($1,$2,$3,$4,$5,0,$5,now())`, [randomUUID(), A, l, id, q])
    }
    const gaps = async (query: string, business = A) => (await read(`insights${query}`, business)).allocationGaps
    expect(await gaps('')).toHaveLength(8)
    const all = await gaps('?gaps=200')
    expect(all.map((g: any) => g.sku)).toEqual(['T-JACKET', ...Array.from({ length: 12 }, (_, i) => `Z-GAP-${String(i).padStart(2, '0')}`)])
    expect(all[1]).toMatchObject({ surplusLocation: { code: 'IT-MAIN', quantity: 50 }, deficitLocation: { code: 'IT-OUTLET', quantity: 1 }, suggestedTransfer: 4 })
    expect(await gaps('?gaps=200', B)).toEqual([])
  })
})
