import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import { addDays } from '@nexus/factory-domain/planning/buy'
import { businessDate } from '@nexus/factory-domain/core/time'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedCosts } from '../../../../../../packages/factory-db/seed/cost-actuals'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedPrivacy } from '../../../../../../packages/factory-db/seed/privacy'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, startHarness, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { systemContext } from '../../../platform/outbox/system'
import { RECORD_RULES } from '../../../platform/portal/notifications/rules/records'
import { floorMoveValuationHandler } from '../../inventory/ledger/valuation'
import { payablesHandlers } from '../../payables/sdi'
import { orderGoes } from '../order-now/going'
import { unvaluedMovesIn } from '../../accounting/facts'
import { valueMove } from '../../inventory/ledger/valuation'
import { goodsWithoutPrice, pricedAfter } from './month'
import { goodsValueHandler } from './value'
import { pricesGo } from './write'

/**
 * A price that comes after the goods, on the local stack: a delivery nobody ordered is in stock and a part of it left already; until its price is
 * written nothing of it is worth 0, it has no value. The price writes the order afterwards; then the goods, and what left meanwhile, are worth it.
 * The same for an order that went "price as agreed". Every name, number and price is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/purchasing/price-after`.
 */

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PUT'
const NS = 'price-after'
const id = (key: string): string => seedUuid(NS, key)
const tenant = id('tenant')
const company = id('company:A')
const site = id('site:A1')
const supplier = id('party:P2')
const lining = id('product:item:lining')
const grey = id('product:item-colour:lining:GRY')
const zip = id('test:item:zip')
const workOrder = id('production:work-order:WO-0001')

let h: Harness
let app: FastifyInstance
let person = ''
/** Another person of the office: the one a rule names. */
let second = ''
let bin = ''
const role = templateOf('owner')!
const all = { companies: 'all', sites: 'all', parties: 'all' } as const
const owner = [...role.permissions, ...role.grains.map((grain) => `money.${grain}`)] as Permission[]
const SESSIONS: Record<string, () => SessionContext> = {
  owner: () => ({ audience: 'office', tenantId: tenant, actorId: person, grants: [{ permissions: owner, ...all }] }),
  second: () => ({ audience: 'office', tenantId: tenant, actorId: second, grants: [{ permissions: owner, ...all }] }),
  // Buys and sends, but does not see what things cost.
  blind: () => ({ audience: 'office', tenantId: tenant, actorId: person, grants: [{ permissions: ['purchasing.view', 'purchasing.manage', 'purchasing.send'], ...all }] }),
  // Sees costs, buys nothing.
  reader: () => ({ audience: 'office', tenantId: tenant, actorId: person, grants: [{ permissions: ['purchasing.view', 'money.cost'] as Permission[], ...all }] }),
  // Keeps the books: with the costs, without them, and of some suppliers alone.
  books: () => ({ audience: 'office', tenantId: tenant, actorId: person, grants: [{ permissions: ['accounting.view', 'money.cost'] as Permission[], ...all }] }),
  booksBlind: () => ({ audience: 'office', tenantId: tenant, actorId: person, grants: [{ permissions: ['accounting.view'], ...all }] }),
  booksOfSome: () => ({ audience: 'office', tenantId: tenant, actorId: person, grants: [{ permissions: ['accounting.view', 'money.cost'] as Permission[], ...all, parties: [supplier] }] }),
  // Buys for the other company only.
  elsewhere: () => ({ audience: 'office', tenantId: tenant, actorId: person, grants: [{ permissions: owner, companies: [id('company:B')], sites: 'all', parties: 'all' }] }),
}
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const system = () => callerFor(h.database, systemContext(tenant, `test-price-after-${newId()}`))
async function call(method: Method, url: string, payload?: unknown, status = 200, session = 'owner'): Promise<Json> {
  const answer = await app.inject({ method, url, headers: { 'x-test-session': session, 'idempotency-key': newId() }, ...(payload === undefined ? {} : { payload: payload as object }) })
  expect(answer.statusCode, `${method} ${url} ${answer.body}`).toBe(status)
  return answer.json() as Json
}
const as = (session: string) => callerFor(h.database, { ...SESSIONS[session]!(), requestId: 'test-price-after' } as Parameters<typeof callerFor>[1])
const waiting = async (session = 'owner'): Promise<Json[]> => (await call('GET', '/purchasing/price-after', undefined, 200, session)).waiting
const windowOf = (which: string, status = 200, session = 'owner') => call('GET', `/purchasing/price-after/window?${which}`, undefined, status, session)

interface Came {
  readonly receipt: string
  readonly lots: readonly string[]
}
let deliveries = 0
/** Goods that nobody ordered are taken in: a posted delivery without an order, its lots and its moves, with no value (as the window of the stock does). */
async function came(lines: readonly { readonly itemId: string; readonly colourId: string | null; readonly quantity: string; readonly uom: 'M' | 'PCS'; readonly lot: boolean }[]): Promise<Came> {
  const receipt = newId()
  const at = h.clock.now()
  const n = ++deliveries
  const lots: string[] = []
  await h.database.withScope({ audience: 'office', tenantId: tenant, actorId: person }, (client) =>
    client.$transaction(async (tx) => {
      await tx.goodsReceipt.create({ data: { id: receipt, companyId: company, siteId: site, number: `TEST-GR-${n}`, supplierId: supplier, receivedAt: at, createdById: person }, select: { id: true } })
      for (const [index, line] of lines.entries()) {
        const lineId = newId()
        await tx.goodsReceiptLine.create({ data: { id: lineId, siteId: site, receiptId: receipt, seq: (index + 1) * 10, itemId: line.itemId, itemColourId: line.colourId, quantity: line.quantity, uom: line.uom, baseQuantity: line.quantity }, select: { id: true } })
        const lot = line.lot ? newId() : null
        if (lot) {
          lots.push(lot)
          await tx.lot.create({ data: { id: lot, companyId: company, siteId: site, itemId: line.itemId, itemColourId: line.colourId, code: `TEST-LOT-${n}-${index}`, supplierId: supplier, receiptLineId: lineId, receivedAt: at, qualityStatus: 'RELEASED', qualityDecidedAt: at }, select: { id: true } })
        }
        await tx.stockMove.create({ data: { id: newId(), companyId: company, siteId: site, reason: 'RECEIPT', itemId: line.itemId, itemColourId: line.colourId, lotId: lot, toLocationId: bin, quantity: line.quantity, uom: line.uom, baseQuantity: line.quantity, receiptLineId: lineId, idempotencyKey: `test-came-${lineId}`, occurredAt: at }, select: { id: true } })
      }
      await tx.goodsReceipt.update({ where: { id: receipt }, data: { status: 'POSTED', postedAt: at, postedById: person }, select: { id: true } })
    }),
  )
  return { receipt, lots }
}
const valuesOf = async (of: { readonly lot?: string; readonly item?: string }) =>
  (await admin<{ reason: string; quantity: string; cost: string | null; value: number | null; method: string | null }>(
    `SELECT m.reason::text AS reason, m."baseQuantity"::text AS quantity, v."unitCost"::text AS cost, v."valueAmount" AS value, v.method::text AS method FROM "StockMove" m LEFT JOIN "StockValuation" v ON v."moveId" = m.id
      WHERE ${of.lot ? 'm."lotId"' : 'm."itemId"'} = $1 ORDER BY m."occurredAt", m.id`,
    [of.lot ?? of.item],
  ))
/** What the order's margin says of this work order: material left for it that has no price. */
const marginOf = async (): Promise<{ readonly noPrice: boolean; readonly notBooked: string[]; readonly actual: string | null } | null> => {
  const [line] = await admin<{ order: string }>(`SELECT l."orderId" AS order FROM "WorkOrderSize" s JOIN "SalesOrderLine" l ON l.id = s."salesOrderLineId" WHERE s."workOrderId" = $1 LIMIT 1`, [workOrder])
  if (!line) return null
  const margin = await call('GET', `/costing/margins/orders/${line.order}`)
  const share = margin.workOrderShares.find((entry: Json) => entry.workOrder.id === workOrder)
  return { noPrice: share.noPrice, notBooked: share.notBooked, actual: margin.actualMarginPct }
}
const orderOf = async (orderId: string) => (await admin<{ status: string; net: number; sent: Date | null }>(`SELECT status::text AS status, "netAmount" AS net, "sentAt" AS sent FROM "PurchaseOrder" WHERE id = $1`, [orderId]))[0]!
const eventsOf = async (type: string, subject: string) => admin<{ id: string; occurredAt: Date; payload: Json }>('SELECT id, "occurredAt", payload FROM "OutboxEvent" WHERE type = $1 AND subject = $2 ORDER BY "occurredAt", id', [type, subject])
const tools = () => ({ caller: system() }) as Parameters<ReturnType<typeof goodsValueHandler>['handle']>[1]
/** What the supplier's portal would tell of this order's send. */
const newsOf = async (orderId: string) => {
  const rule = RECORD_RULES.find((entry) => entry.name === 'portalNews.purchaseOrderSent')!
  const sent = await eventsOf('purchase_order.sent', orderId)
  expect(sent.length).toBe(1)
  return (await system().withClient((tx) => rule.drafts({ tx } as never, sent[0]!.payload))).map((draft) => draft.messageKey)
}
/** The worker, when the Undo is over: the order goes, or the prices are written; then what waited is valued. */
async function worker(orderId: string): Promise<string> {
  const priced = (await eventsOf('purchase_order.price_going', orderId)).at(-1)
  const pressed = (await eventsOf('purchase_order.going', orderId)).at(-1)
  const went = priced ? await pricesGo(system(), { payload: priced.payload }) : await orderGoes(system(), { eventId: pressed!.id, occurredAt: pressed!.occurredAt.toISOString(), payload: pressed!.payload })
  for (const type of ['purchase_order.sent', 'purchase_order.priced'] as const) {
    for (const event of await eventsOf(type, orderId)) await goodsValueHandler().handle({ eventId: event.id, type, payload: event.payload } as never, tools())
  }
  return went
}

/** A thing leaves the shelf, or is found on it; the worker values the move, as it does for the floor. */
const moved = async (what: { readonly itemId: string; readonly colourId: string | null; readonly lotId: string | null; readonly uom: 'M' | 'PCS' }, quantity: string, way: 'OUT' | 'IN') => {
  const move = newId()
  await h.database.withScope({ audience: 'office', tenantId: tenant, actorId: person }, (tx) =>
    tx.stockMove.create({ data: { id: move, companyId: company, siteId: site, reason: 'ADJUSTMENT', itemId: what.itemId, itemColourId: what.colourId, lotId: what.lotId, ...(way === 'OUT' ? { fromLocationId: bin } : { toLocationId: bin }), quantity, uom: what.uom, baseQuantity: quantity, reasonCode: 'COUNT', idempotencyKey: `move:${move}`, occurredAt: h.clock.now(), createdById: person }, select: { id: true } }),
  )
  await valueMove(system(), move)
}
const usualCost = async (itemId: string, cost: number | null) => {
  await admin(`UPDATE "Item" SET "standardCost" = $2 WHERE id = $1`, [itemId, cost])
  await goodsValueHandler().handle({ eventId: newId(), type: 'material.standard_cost_changed', payload: { itemId, code: 'SEED' } } as never, tools())
}
const price = async (receipt: string, unitPrice: string) => {
  const seen = await windowOf(`receiptId=${receipt}`)
  const { order } = await call('POST', '/purchasing/price-after', { receiptId: receipt, version: seen.receipt.version, lines: seen.lines.map((line: Json) => ({ id: line.id, unitPrice })) }, 201)
  return order.id as string
}

beforeAll(async () => {
  h = await startHarness('price_after')
  h.clock.set(new Date())
  for (const seed of [seedCore, seedNumbering, seedPrivacy, seedCosts, seedReasons]) await seed({ db: h.database, namespace: NS })
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: tenant, actorId }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId }))
  await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000) ON CONFLICT DO NOTHING`, [newId(), tenant])
  await admin(`UPDATE "Company" SET "vatNumber" = 'IT12345670009', "fiscalCode" = '12345670009', "reaOffice" = 'MI', "reaNumber" = '0000001' WHERE id = $1`, [company])
  const seedTenant: TestTenant = { id: tenant, slug: NS, companies: [{ id: company, code: 'SCA' }] }
  person = (await addUser(h, seedTenant, { email: 'olga.owner@seed-a.example.com', role: 'owner' })).id
  second = (await addUser(h, seedTenant, { email: 'sam.second@seed-a.example.com', role: 'owner' })).id
  // Two materials nobody wrote a cost for: the lining is kept by its rolls, the zip only counted.
  await admin(`UPDATE "Item" SET "standardCost" = NULL WHERE id = $1`, [lining])
  await admin(`INSERT INTO "Item" SELECT (jsonb_populate_record(i, jsonb_build_object('id', $2::text, 'code', 'SEED-ZIP-1', 'name', 'Zip, made up', 'tracking', 'NONE', 'baseUom', 'PCS', 'purchaseUom', 'PCS', 'purchaseFactor', 1, 'consumptionUom', 'PCS', 'consumptionFactor', 1))).* FROM "Item" i WHERE id = $1`, [lining, zip])
  bin = (await admin<{ id: string }>(`SELECT id FROM "Location" WHERE "siteId" = $1 AND kind = 'BIN' AND status = 'ACTIVE' ORDER BY code LIMIT 1`, [site]))[0]!.id
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, clock: h.clock, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null) },
  )
}, 300_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('goods that nobody ordered', () => {
  let goods: Came
  it('are counted and have no value; the list says so to who buys and sees costs, and to nobody else', async () => {
    goods = await came([{ itemId: lining, colourId: grey, quantity: '40', uom: 'M', lot: true }, { itemId: zip, colourId: null, quantity: '12', uom: 'PCS', lot: false }])
    // Three metres leave for a work order, and two zips are found broken, before anybody knows what they cost.
    await call('POST', `/inventory/picking/work-orders/${workOrder}/issue`, { lotId: goods.lots[0], quantity: '3', uom: 'M', overIssueReason: 'For the second lining' }, 201)
    expect((await valuesOf({ lot: goods.lots[0]! })).map((move) => [move.reason, move.value])).toEqual([['RECEIPT', null], ['ISSUE', null]])
    // Nobody reads a margin that is too good: the material's cost is not known, not nothing.
    expect(await marginOf()).toMatchObject({ noPrice: true, actual: null })
    expect((await marginOf())!.notBooked).toContain('material')
    expect(await waiting()).toEqual([expect.objectContaining({ why: 'NO_ORDER', receipt: { id: goods.receipt, name: 'TEST-GR-1' }, order: null, supplier: expect.objectContaining({ id: supplier }), things: 2 })])
    await call('GET', '/purchasing/price-after', undefined, 403, 'blind')
    await call('GET', '/purchasing/price-after', undefined, 403, 'reader')
    expect(await waiting('elsewhere')).toEqual([])
    await windowOf(`receiptId=${goods.receipt}`, 403, 'blind')
    await windowOf(`receiptId=${goods.receipt}`, 404, 'elsewhere')
  })

  it('a price left out, or 0, is refused: nothing is worth 0', async () => {
    const seen = await windowOf(`receiptId=${goods.receipt}`)
    expect(seen).toMatchObject({ why: 'NO_ORDER', order: null, currency: 'EUR', lines: [{ item: { id: lining }, quantity: '40.0000', uom: 'M', unitPrice: null, priceFrom: null }, { item: { id: zip }, quantity: '12.0000', uom: 'PCS', unitPrice: null }] })
    const [first, second] = seen.lines
    await call('POST', '/purchasing/price-after', { receiptId: goods.receipt, version: seen.receipt.version, lines: [{ id: first.id, unitPrice: '2.50' }] }, 400)
    await call('POST', '/purchasing/price-after', { receiptId: goods.receipt, version: seen.receipt.version, lines: [{ id: first.id, unitPrice: '2.50' }, { id: second.id, unitPrice: '0' }] }, 400)
    expect((await waiting()).length).toBe(1)
  })

  it('taken back in time: no order, and the goods wait for their price again', async () => {
    const seen = await windowOf(`receiptId=${goods.receipt}`)
    const pressed = await call('POST', '/purchasing/price-after', { receiptId: goods.receipt, version: seen.receipt.version, lines: seen.lines.map((line: Json) => ({ id: line.id, unitPrice: '1.10' })) }, 201)
    expect(pressed).toMatchObject({ why: 'NO_ORDER', order: { status: 'DRAFT' }, going: { how: 'HERE' }, waitsForYes: null })
    // Nobody writes a second one meanwhile, and nobody sends it to the supplier as an order for new goods.
    expect(await waiting()).toEqual([])
    await call('POST', `/purchasing/orders/${pressed.order.id}/go`, { version: pressed.order.version, how: 'PHONE' }, 409)
    await call('POST', '/purchasing/price-after/back', { purchaseOrderId: pressed.order.id })
    expect((await orderOf(pressed.order.id)).status).toBe('CANCELLED')
    expect(await worker(pressed.order.id)).toBe('SETTLED')
    expect((await waiting()).map((row) => row.receipt.id)).toEqual([goods.receipt])
    expect((await valuesOf({ lot: goods.lots[0]! })).every((move) => move.value === null)).toBe(true)
  })

  it('priced: the order is there, received, nobody is told; the goods and what left of them are worth it', async () => {
    // The page that closes a month: how many wait up to a day, with the door to them for who writes prices; the list of that door says the same.
    const today = businessDate(h.clock.now())
    const [yesterday, month] = [addDays(today, -1), { companyId: company, to: today }]
    expect(await goodsWithoutPrice(as('owner'), { companyId: company, until: today })).toEqual({ deliveries: 1, path: `/purchasing/orders?until=${today}` })
    expect(await goodsWithoutPrice(as('reader'), { companyId: company, until: today })).toEqual({ deliveries: 1, path: null })
    expect(await goodsWithoutPrice(as('owner'), { companyId: company, until: yesterday })).toMatchObject({ deliveries: 0 })
    expect((await call('GET', `/purchasing/price-after?companyId=${company}&until=${today}`)).waiting.map((row: Json) => row.receipt.id)).toEqual([goods.receipt])
    expect((await call('GET', `/purchasing/price-after?until=${yesterday}`)).waiting).toEqual([])
    // The window that locks a month says it among what waits, with the door for who writes prices.
    const closing = async (session: string) => {
      const { goodsWithoutPrice: goodsLeft, pricedAfter: later } = await call('GET', `/accounting/locks/waiting?companyId=${company}&month=${today.slice(0, 7)}`, undefined, 200, session)
      return [goodsLeft?.count ?? null, goodsLeft?.href?.split('?')[0] ?? null, later]
    }
    expect(await closing('owner')).toEqual([1, '/purchasing/orders', []])
    expect(await closing('books')).toEqual([1, null, []])
    // The books are read whole, or not at all.
    await call('GET', `/accounting/locks/waiting?companyId=${company}&month=${today.slice(0, 7)}`, undefined, 403, 'booksOfSome')
    const [{ locked }] = (await admin<{ locked: Date }>('SELECT clock_timestamp() AS locked')) as [{ locked: Date }]
    const seen = await windowOf(`receiptId=${goods.receipt}`)
    const price = (line: Json) => (line.item.id === lining ? '2.50' : '0.80')
    const pressed = await call('POST', '/purchasing/price-after', { receiptId: goods.receipt, version: seen.receipt.version, lines: seen.lines.map((line: Json) => ({ id: line.id, unitPrice: price(line) })) }, 201)
    const mails = h.ses.mails.length
    expect(await worker(pressed.order.id)).toBe('SENT')
    // 40 m at 2.50 and 12 at 0.80.
    expect(await orderOf(pressed.order.id)).toMatchObject({ status: 'RECEIVED', net: 10_960 })
    expect(h.ses.mails.length).toBe(mails)
    // The supplier's portal is silent too: "new order" would bring the goods a second time.
    expect(await newsOf(pressed.order.id)).toEqual([])
    expect(await waiting()).toEqual([])
    expect((await valuesOf({ lot: goods.lots[0]! })).map((move) => [move.reason, move.cost, move.value, move.method])).toEqual([['RECEIPT', '2.500000', 10_000, 'PURCHASE_PRICE'], ['ISSUE', '2.500000', -750, 'LOT_COST']])
    expect((await valuesOf({ item: zip })).map((move) => [move.reason, move.cost, move.value])).toEqual([['RECEIPT', '0.800000', 960]])
    // Had the month been closed meanwhile, it would say this: one delivery, and what lies there of it (what left again is taken off). Not to who sees no costs.
    expect(await goodsWithoutPrice(as('owner'), { companyId: company, until: today })).toMatchObject({ deliveries: 0 })
    expect(await pricedAfter(as('owner'), { ...month, after: locked })).toEqual([{ deliveries: 1, amountMinor: 10_000 - 750 + 960, currency: 'EUR' }])
    expect(await pricedAfter(as('blind'), { ...month, after: locked })).toBeNull()
    // The month was locked then: its window says how much dearer it is since, to who sees costs.
    await admin(
      `INSERT INTO "PeriodLock" (id, "tenantId", "companyId", "periodStart", "periodEnd", level, status, "lockedAt", "lockedById")
       VALUES ($1, $2, $3, date_trunc('month', $4::date), (date_trunc('month', $4::date) + interval '1 month - 1 day')::date, 'SOFT', 'LOCKED', $5, $6)`,
      [newId(), tenant, company, today, locked, person],
    )
    for (const session of ['owner', 'books']) expect(await closing(session), session).toEqual([0, session === 'owner' ? '/purchasing/orders' : null, [{ since: 'LOCK', deliveries: 1, amount: 10_210, currency: 'EUR' }]])
    expect(await closing('booksBlind')).toEqual([0, null, null])
    // Made final later, the lock has a new moment and nothing came after it. The accountant's files of before it keep the older one, locked or opened again.
    await admin(`UPDATE "PeriodLock" SET level = 'HARD', "lockedAt" = clock_timestamp(), version = version + 1 WHERE "tenantId" = $1 AND status = 'LOCKED' AND "periodStart" = date_trunc('month', $2::date)`, [tenant, today])
    expect(await closing('books')).toEqual([0, null, []])
    // (A month has one first export; each later one amends the one before.)
    let before: string | null = null
    const filesMade = async (holds: string, number: string, at: Date) => {
      const made = newId()
      await admin('BEGIN')
      await admin(`SET LOCAL session_replication_role = 'replica'`)
      await admin(
        `INSERT INTO "AccountingExport" (id, "tenantId", "companyId", "periodStart", "periodEnd", packages, status, "numberSeriesId", number, "exportedAt", "exportedById", "updatedAt", "supersedesId")
         VALUES ($1, $2, $3, date_trunc('month', $4::date), (date_trunc('month', $4::date) + interval '1 month - 1 day')::date, ARRAY[$8]::"AccountingPackage"[], 'EXPORTED', $5, $9, $6, $7, now(), $10)`,
        [made, tenant, company, today, newId(), at, person, holds, number, before],
      )
      await admin('COMMIT')
      before = made
    }
    const sinceFiles = [0, null, [{ since: 'FILES', deliveries: 1, amount: 10_210, currency: 'EUR' }]]
    // Files that hold no figure of the stock count for nothing: alone, or made after those that do.
    await filesMade('SALES_JOURNAL', 'TEST-EXP-1', locked)
    expect(await closing('books')).toEqual([0, null, []])
    await filesMade('COST_OF_SALES', 'TEST-EXP-2', new Date(locked.getTime() + 1))
    expect(await closing('books')).toEqual(sinceFiles)
    await filesMade('SALES_JOURNAL', 'TEST-EXP-3', new Date())
    expect(await closing('books')).toEqual(sinceFiles)
    expect(await closing('booksBlind')).toEqual([0, null, null])
    await admin(`UPDATE "PeriodLock" SET status = 'UNLOCKED', "unlockedAt" = now(), "unlockedById" = $2, "unlockReason" = 'Made-up: opened again', version = version + 1 WHERE "tenantId" = $1 AND status = 'LOCKED' AND "periodStart" = date_trunc('month', $3::date)`, [tenant, person, today])
    expect(await closing('books')).toEqual(sinceFiles)
    expect(await pricedAfter(as('owner'), { ...month, after: new Date(Date.now() + 60_000) })).toEqual([])
    // The end of every later month is dearer by the same; the end of a day before they came is not.
    expect(await pricedAfter(as('owner'), { ...month, to: addDays(today, 60), after: locked })).toEqual([{ deliveries: 1, amountMinor: 10_000 - 750 + 960, currency: 'EUR' }])
    expect(await pricedAfter(as('owner'), { ...month, to: yesterday, after: locked })).toEqual([])
    // The zip is only counted: its first price is its usual cost from now on; the lining keeps none, its rolls have their own.
    expect(await admin(`SELECT code, "standardCost"::text AS cost FROM "Item" WHERE id = ANY($1::uuid[]) ORDER BY code`, [[lining, zip]])).toEqual([expect.objectContaining({ cost: null }), { code: 'SEED-ZIP-1', cost: '0.800000' }])
    expect(await marginOf()).toMatchObject({ noPrice: false })
    // The worker's job runs twice: nothing twice.
    await worker(pressed.order.id)
    expect((await valuesOf({ lot: goods.lots[0]! })).length).toBe(2)
    // A second price finds nothing to write: the receipt has its order.
    await call('POST', '/purchasing/price-after', { receiptId: goods.receipt, version: 99, lines: [{ id: seen.lines[0].id, unitPrice: '9' }] }, 409)
  })

  it('a material gets its usual cost: what was only found takes it, a delivery without a price waits for its own', async () => {
    const found = newId()
    await admin(`INSERT INTO "Lot" SELECT (jsonb_populate_record(l, jsonb_build_object('id', $2::text, 'code', 'TEST-FOUND', 'receiptLineId', NULL))).* FROM "Lot" l WHERE id = $1`, [(await came([{ itemId: lining, colourId: grey, quantity: '1', uom: 'M', lot: true }])).lots[0], found])
    const more = await came([{ itemId: lining, colourId: grey, quantity: '5', uom: 'M', lot: true }])
    const roll = { itemId: lining, colourId: grey, lotId: more.lots[0]!, uom: 'M' as const }
    await moved({ ...roll, lotId: found }, '4', 'IN')
    await usualCost(lining, 2)
    expect((await valuesOf({ lot: found })).map((move) => [move.cost, move.value, move.method])).toEqual([['2.000000', 800, 'STANDARD_COST']])
    // The delivery waits, and what leaves of it.
    await moved(roll, '1', 'OUT')
    expect((await valuesOf({ lot: more.lots[0]! })).map((move) => move.value)).toEqual([null, null])
    const order = await price(more.receipt, '3')
    // Written, and still to go: the price can be taken back.
    await usualCost(lining, 2)
    expect((await valuesOf({ lot: more.lots[0]! })).map((move) => move.value)).toEqual([null, null])
    await worker(order)
    expect((await valuesOf({ lot: more.lots[0]! })).map((move) => [move.cost, move.value, move.method])).toEqual([['3.000000', 1_500, 'PURCHASE_PRICE'], ['3.000000', -300, 'LOT_COST']])
    await usualCost(lining, null)
  })

  it('a thing that is only counted: the second delivery is worth what it costs, not what the first one did', async () => {
    const before = (await valuesOf({ item: zip })).reduce((sum, move) => sum + Number(move.value), 0)
    const here = (await valuesOf({ item: zip })).reduce((sum, move) => sum + (Number(move.value) < 0 ? -1 : 1) * Number(move.quantity), 0)
    const second = await came([{ itemId: zip, colourId: null, quantity: '100', uom: 'PCS', lot: false }])
    const thing = { itemId: zip, colourId: null, lotId: null, uom: 'PCS' as const }
    // As many leave as have a value: they take the usual cost. The next ones are out of the goods that wait.
    await moved(thing, String(here), 'OUT')
    await moved(thing, '30', 'OUT')
    const values = async () => (await valuesOf({ item: zip })).slice(-3).map((move) => [move.quantity, move.cost, move.value])
    expect(await values()).toEqual([['100.0000', null, null], [`${here}.0000`, '0.800000', -here * 80], ['30.0000', null, null]])
    await worker(await price(second.receipt, '2'))
    expect(await values()).toEqual([['100.0000', '2.000000', 20_000], [`${here}.0000`, '0.800000', -here * 80], ['30.0000', '0.800000', -2_400]])
    expect((await valuesOf({ item: zip })).reduce((sum, move) => sum + Number(move.value), 0)).toBe(before + 20_000 - here * 80 - 2_400)
  })

  it('goods that waited aside belong to the month in which somebody keeps them', async () => {
    const today = businessDate(h.clock.now())
    const aside = await came([{ itemId: lining, colourId: grey, quantity: '2', uom: 'M', lot: true }])
    const count = async (until: string) => (await goodsWithoutPrice(as('owner'), { companyId: company, until: until as typeof today })).deliveries
    const listed = async (until: string) => ((await call('GET', `/purchasing/price-after?until=${until}`)).waiting as Json[]).some((row) => row.receipt.id === aside.receipt)
    // It came ten days ago and was kept today.
    await admin('BEGIN')
    await admin(`SET LOCAL session_replication_role = 'replica'`)
    await admin(`UPDATE "GoodsReceipt" SET "receivedAt" = "receivedAt" - interval '10 days' WHERE id = $1`, [aside.receipt])
    await admin('COMMIT')
    expect([await listed(addDays(today, -1)), await listed(today)]).toEqual([false, true])
    expect(await count(today) - await count(addDays(today, -1))).toBeGreaterThan(0)
  })
})

describe('goods that are taken back', () => {
  const reverse = async (receipt: string) => {
    const seen = (await call('GET', `/inventory/receipts/${receipt}`)).receipt
    return call('POST', `/inventory/receipts/${receipt}/reverse`, { version: seen.version, reason: 'It was for somebody else (made-up).' }, 201)
  }
  it('take the order with them that was written for them, gone or still waiting; the value goes out as it came', async () => {
    const goods = await came([{ itemId: lining, colourId: grey, quantity: '6', uom: 'M', lot: true }])
    const seen = await windowOf(`receiptId=${goods.receipt}`)
    const pressed = await call('POST', '/purchasing/price-after', { receiptId: goods.receipt, version: seen.receipt.version, lines: [{ id: seen.lines[0].id, unitPrice: '3' }] }, 201)
    await worker(pressed.order.id)
    // The list of deliveries knows it before the press: this order was written for these goods.
    const row = (await call('GET', '/inventory/deliveries')).came.find((entry: Json) => entry.receiptId === goods.receipt)
    expect(row.order).toEqual({ id: pressed.order.id, number: pressed.order.number, takenBack: 'GOES' })
    await reverse(goods.receipt)
    expect((await orderOf(pressed.order.id)).status).toBe('CANCELLED')
    expect((await valuesOf({ lot: goods.lots[0]! })).map((move) => move.value)).toEqual([1_800, -1_800])

    // The same while the Undo still runs: the worker finds nothing to send.
    const other = await came([{ itemId: lining, colourId: grey, quantity: '6', uom: 'M', lot: true }])
    const facts = await windowOf(`receiptId=${other.receipt}`)
    const waits = await call('POST', '/purchasing/price-after', { receiptId: other.receipt, version: facts.receipt.version, lines: [{ id: facts.lines[0].id, unitPrice: '3' }] }, 201)
    await reverse(other.receipt)
    expect((await orderOf(waits.order.id)).status).toBe('CANCELLED')
    expect(await worker(waits.order.id)).toBe('SETTLED')
    const rows = (await waiting()).map((row) => row.receipt.id)
    expect([rows.includes(goods.receipt), rows.includes(other.receipt)]).toEqual([false, false])
  })

  it('what left while they waited takes the usual cost then: it was out of what is left on the shelf', async () => {
    const thing = { itemId: zip, colourId: null, lotId: null, uom: 'PCS' as const }
    const shelf = (await valuesOf({ item: zip })).reduce((sum, move) => sum + (Number(move.value) < 0 ? -1 : 1) * Number(move.quantity), 0)
    if (shelf > 0) await moved(thing, String(shelf), 'OUT')
    const goods = await came([{ itemId: zip, colourId: null, quantity: '100', uom: 'PCS', lot: false }])
    await moved(thing, '30', 'OUT')
    await moved(thing, '100', 'IN')
    const last = async () => (await valuesOf({ item: zip })).slice(-4).map((move) => [move.reason, move.quantity, move.value])
    expect((await last()).slice(-3)).toEqual([['RECEIPT', '100.0000', null], ['ADJUSTMENT', '30.0000', null], ['ADJUSTMENT', '100.0000', 8_000]])
    await reverse(goods.receipt)
    const [event] = await eventsOf('inventory.receipt_reversed', goods.receipt)
    await goodsValueHandler().handle({ eventId: event!.id, type: 'inventory.receipt_reversed', payload: event!.payload } as never, tools())
    expect((await last()).slice(0, 3)).toEqual([['RECEIPT', '100.0000', null], ['ADJUSTMENT', '30.0000', -2_400], ['ADJUSTMENT', '100.0000', 8_000]])
  })

  it('before they had a price: nobody waits for their value any more, not the last close of the month either', async () => {
    const today = businessDate(h.clock.now())
    const open = async () => {
      const month = await system().withClient((db) => unvaluedMovesIn(db as never, company, { start: addDays(today, -1), end: today } as never))
      const { unvaluedMoves } = await call('GET', `/costing/valuation?companyId=${company}`)
      return { month, stock: unvaluedMoves as number }
    }
    const goods = await came([{ itemId: lining, colourId: grey, quantity: '6', uom: 'M', lot: true }])
    const lot = goods.lots[0]!
    const here = await open()
    await reverse(goods.receipt)
    expect((await valuesOf({ lot })).map((move) => move.value)).toEqual([null, null])
    const gone = await open()
    expect([here.month - gone.month, here.stock - gone.stock]).toEqual([1, 1])
  })
})

describe('an order that went "price as agreed"', () => {
  it('its goods have no value until the price is written on its line, once', async () => {
    const asked = await call('POST', '/purchasing/orders', { companyId: company, siteId: site, partyId: supplier }, 201)
    const line = await call('POST', `/purchasing/orders/${asked.order.id}/lines`, { version: asked.order.version, itemId: lining, itemColourId: grey, quantity: '10', uom: 'M', unitPrice: '0', needDate: new Date(h.clock.now().getTime() + 864e6).toISOString().slice(0, 10) }, 201)
    const pressed = await call('POST', `/purchasing/orders/${asked.order.id}/go`, { version: line.order.version, how: 'PHONE', override: { codes: ['LINE_NOT_PRICED'], reason: 'The price follows (made-up).' } })
    await orderGoes(system(), { eventId: newId(), occurredAt: h.clock.now().toISOString(), payload: (await eventsOf('purchase_order.going', pressed.order.id)).at(-1)!.payload })
    const sent = (await call('GET', `/purchasing/orders/${pressed.order.id}`)).order
    // An order by phone for goods to come is told: the supplier's people see it in their portal.
    expect(await newsOf(sent.id)).toEqual(['portal.order.sent'])
    const receipt = await call('POST', '/inventory/receipts', { purchaseOrderId: sent.id, locationId: bin, lines: [{ purchaseOrderLineId: sent.lines[0].id, lots: [{ quantity: '10' }] }] }, 201)
    const lot = (await admin<{ id: string }>(`SELECT l.id FROM "Lot" l JOIN "GoodsReceiptLine" g ON g.id = l."receiptLineId" WHERE g."receiptId" = $1`, [receipt.receipt.id]))[0]!.id
    expect((await valuesOf({ lot })).map((move) => move.value)).toEqual([null])

    const row = (await waiting()).find((entry) => entry.why === 'NO_PRICE')!
    expect(row).toMatchObject({ order: { id: sent.id }, receipt: { id: receipt.receipt.id }, things: 1 })
    // The delivery's own address leads to its order.
    const seen = await windowOf(`receiptId=${receipt.receipt.id}`)
    expect(seen).toMatchObject({ why: 'NO_PRICE', order: { id: sent.id }, receipt: null, lines: [{ id: sent.lines[0].id, quantity: '10.0000', uom: 'M' }] })
    const body = { purchaseOrderId: sent.id, version: seen.order.version, lines: [{ id: seen.lines[0].id, unitPrice: '3.20' }] }
    const first = await call('POST', '/purchasing/price-after', body, 201)
    await call('POST', '/purchasing/price-after/back', { purchaseOrderId: sent.id, pressId: first.pressId })
    expect(await worker(sent.id)).toBe('SETTLED')
    expect((await valuesOf({ lot })).map((move) => move.value)).toEqual([null])

    // Who typed it may not write prices any more when it would go: it is not written, the history says so, and the goods wait for somebody who may.
    const lost = await call('POST', '/purchasing/price-after', body, 201)
    await admin(`UPDATE "User" SET status = 'SUSPENDED' WHERE id = $1`, [person])
    expect(await worker(sent.id)).toBe('SETTLED')
    await admin(`UPDATE "User" SET status = 'ACTIVE' WHERE id = $1`, [person])
    expect(await admin(`SELECT after FROM "AuditLog" WHERE action = 'purchasing.priceNotWritten' AND "recordId" = $1 ORDER BY "at" DESC LIMIT 1`, [sent.id])).toEqual([{ after: { pressId: lost.pressId, why: 'NO_RIGHT' } }])
    expect((await waiting()).find((entry) => entry.why === 'NO_PRICE')).toMatchObject({ order: { id: sent.id }, typed: null })

    const again = await call('POST', '/purchasing/price-after', body, 201)
    expect(await worker(sent.id)).toBe('WRITTEN')
    expect(await orderOf(sent.id)).toMatchObject({ status: 'RECEIVED', net: 3_200 })
    expect((await valuesOf({ lot })).map((move) => [move.cost, move.value, move.method])).toEqual([['3.200000', 3_200, 'PURCHASE_PRICE']])
    expect((await waiting()).some((entry) => entry.why === 'NO_PRICE')).toBe(false)
    // Written is written: the Undo says why, and nobody writes another price over it, not even in the database.
    await call('POST', '/purchasing/price-after/back', { purchaseOrderId: sent.id, pressId: again.pressId }, 409)
    await call('POST', '/purchasing/price-after', { ...body, version: seen.order.version + 1 }, 409)
    const write = (sql: string, values: unknown[]) => h.database.withScope({ audience: 'office', tenantId: tenant, actorId: person }, (client) => client.$executeRawUnsafe(sql, ...values))
    await expect(write(`UPDATE "PurchaseOrderLine" SET "unitPrice" = 4, "netAmount" = 4000 WHERE id = $1::uuid`, [sent.lines[0].id])).rejects.toThrow(/change only while it is DRAFT/)
    await expect(write(`UPDATE "GoodsReceipt" SET "purchaseOrderId" = NULL WHERE id = $1::uuid`, [receipt.receipt.id])).rejects.toThrow(/keeps its purchase order/)
    await expect(write(`UPDATE "GoodsReceiptLine" SET "purchaseOrderLineId" = NULL WHERE "receiptId" = $1::uuid`, [receipt.receipt.id])).rejects.toThrow(/lines change only while it is OPEN/)
  })
})

/** An order by phone, "price as agreed", and its goods in stock. */
async function asAgreed(quantity: string): Promise<{ readonly order: string; readonly lot: string }> {
  const asked = await call('POST', '/purchasing/orders', { companyId: company, siteId: site, partyId: supplier }, 201)
  const line = await call('POST', `/purchasing/orders/${asked.order.id}/lines`, { version: asked.order.version, itemId: lining, itemColourId: grey, quantity, uom: 'M', unitPrice: '0', needDate: new Date(h.clock.now().getTime() + 20 * 86_400_000).toISOString().slice(0, 10) }, 201)
  const pressed = await call('POST', `/purchasing/orders/${asked.order.id}/go`, { version: line.order.version, how: 'PHONE', override: { codes: ['LINE_NOT_PRICED'], reason: 'The price follows (made-up).' } })
  await orderGoes(system(), { eventId: newId(), occurredAt: h.clock.now().toISOString(), payload: (await eventsOf('purchase_order.going', pressed.order.id)).at(-1)!.payload })
  const sent = (await call('GET', `/purchasing/orders/${pressed.order.id}`)).order
  const receipt = await call('POST', '/inventory/receipts', { purchaseOrderId: sent.id, locationId: bin, lines: [{ purchaseOrderLineId: sent.lines[0].id, lots: [{ quantity }] }] }, 201)
  const [lot] = await admin<{ id: string }>(`SELECT l.id FROM "Lot" l JOIN "GoodsReceiptLine" g ON g.id = l."receiptLineId" WHERE g."receiptId" = $1`, [receipt.receipt.id])
  return { order: sent.id, lot: lot!.id }
}

describe('a rule that asks a second person for an order of that value', () => {
  let rule: Json
  const typePrice = async (orderId: string, unitPrice: string, status = 201): Promise<Json> => {
    const seen = await windowOf(`purchaseOrderId=${orderId}`)
    return call('POST', '/purchasing/price-after', { purchaseOrderId: orderId, version: seen.order.version, lines: [{ id: seen.lines[0].id, unitPrice }] }, status)
  }
  const taskOf = async (orderId: string) => (await admin<{ id: string; status: string }>(`SELECT id, status::text AS status FROM "ApprovalTask" WHERE "recordId" = $1 ORDER BY "requestedAt" DESC, id DESC LIMIT 1`, [orderId]))[0]
  const rowOf = async (orderId: string) => (await waiting()).find((row) => row.order?.id === orderId)
  const valueOf = async (lot: string) => (await valuesOf({ lot })).map((move) => move.value)

  beforeAll(async () => {
    const made = (await call('POST', '/approvals/rules', { kind: 'PURCHASE_ORDER', companyId: company, name: 'Orders above 1,000 (made-up)', condition: { combinator: 'and', rows: [{ id: 'r1', field: 'orderValue', operator: 'gt', value: '1000' }] }, approver: { userId: second }, sequence: 5 }, 201)).rule
    rule = (await call('PUT', `/approvals/rules/${made.id}`, { version: made.version, active: true })).rule
  })
  afterAll(async () => {
    await call('PUT', `/approvals/rules/${rule.id}`, { version: rule.version, active: false })
  })

  it('asks before the price is written, the order went long ago and nobody was asked then; the yes writes it', async () => {
    const goods = await asAgreed('10')
    const pressed = await typePrice(goods.order, '500.00')
    expect(pressed.waitsForYes).toMatchObject({ approver: expect.any(String) })
    // Typed once: nobody types a second one meanwhile.
    expect(await rowOf(goods.order)).toMatchObject({ typed: { pressId: pressed.pressId, forYes: false } })
    await call('POST', '/purchasing/price-after', { purchaseOrderId: goods.order, version: pressed.order.version, lines: [{ id: newId(), unitPrice: '1' }] }, 409)
    expect(await worker(goods.order)).toBe('WAITS')
    expect(await orderOf(goods.order)).toMatchObject({ status: 'RECEIVED', net: 0 })
    expect(await valueOf(goods.lot)).toEqual([null])
    expect(await rowOf(goods.order)).toMatchObject({ typed: { pressId: pressed.pressId, forYes: true, approver: expect.any(String) } })
    // Who typed the price does not say the yes; the other one reads what it will be.
    const task = (await call('GET', `/approvals/tasks/${(await taskOf(goods.order))!.id}`, undefined, 200, 'second')).task
    expect(JSON.stringify(task.preview ?? task)).toContain('5000')
    await call('POST', `/approvals/tasks/${task.id}/approve`, { version: task.version }, 403)
    await call('POST', `/approvals/tasks/${task.id}/approve`, { version: task.version, comment: 'Right (made-up).' }, 200, 'second')
    expect(await worker(goods.order)).toBe('WRITTEN')
    expect(await orderOf(goods.order)).toMatchObject({ status: 'RECEIVED', net: 500_000 })
    expect(await valueOf(goods.lot)).toEqual([500_000])
    expect(await rowOf(goods.order)).toBeUndefined()
  })

  it('a no, or a request taken back, leaves the goods without a price; the next one can be typed', async () => {
    const goods = await asAgreed('10')
    await typePrice(goods.order, '400.00')
    expect(await worker(goods.order)).toBe('WAITS')
    const task = (await call('GET', `/approvals/tasks/${(await taskOf(goods.order))!.id}`, undefined, 200, 'second')).task
    const [reason] = await admin<{ code: string }>(`SELECT c.code FROM "ReasonCode" c JOIN "ReasonCodeList" l ON l.id = c."listId" WHERE l.key = 'APPROVAL_REJECT' AND c.active LIMIT 1`).catch(() => [{ code: 'OVER_BUDGET' }])
    await call('POST', `/approvals/tasks/${task.id}/reject`, { version: task.version, reasonCode: reason?.code ?? 'OVER_BUDGET', reason: 'Too much (made-up).' }, 200, 'second')
    expect(await rowOf(goods.order)).toMatchObject({ typed: null })
    expect(await valueOf(goods.lot)).toEqual([null])

    const again = await typePrice(goods.order, '300.00')
    expect(await worker(goods.order)).toBe('WAITS')
    await call('POST', '/purchasing/price-after/back', { purchaseOrderId: goods.order, pressId: again.pressId })
    expect((await taskOf(goods.order))!.status).toBe('WITHDRAWN')
    expect(await rowOf(goods.order)).toMatchObject({ typed: null })

    // Below the rule nobody is asked: 10 m at 50.
    await typePrice(goods.order, '50.00')
    expect(await worker(goods.order)).toBe('WRITTEN')
    expect(await valueOf(goods.lot)).toEqual([50_000])
  })
})

describe('the invoice that comes first', () => {
  it('proposes its prices, and finds its goods by itself once they are written: matched, with no difference', async () => {
    const goods = await came([{ itemId: lining, colourId: grey, quantity: '20', uom: 'M', lot: true }, { itemId: zip, colourId: null, quantity: '30', uom: 'PCS', lot: false }])
    const invoice = newId()
    const day = h.clock.now().toISOString().slice(0, 10)
    await h.database.withScope({ audience: 'office', tenantId: tenant, actorId: person }, (client) =>
      client.$transaction(async (tx) => {
        await tx.supplierInvoice.create({ data: { id: invoice, companyId: company, partyId: supplier, source: 'MANUAL', number: 'TEST-INV-1', issueDate: new Date(day), receivedOn: new Date(day), netTotal: 7_100, vatTotal: 1_562, grossTotal: 8_662, createdById: person }, select: { id: true } })
        const line = { partyId: supplier, invoiceId: invoice, kind: 'GOODS' as const, vatRatePct: '22' }
        await tx.supplierInvoiceLine.create({ data: { ...line, id: newId(), seq: 1, description: 'Fodera grigia SEED-LIN-200', quantity: '20', uom: 'M', unitPrice: '2.80', netAmount: 5_600 }, select: { id: true } })
        await tx.supplierInvoiceLine.create({ data: { ...line, id: newId(), seq: 2, description: 'Cerniere', quantity: '30', uom: 'PCS', unitPrice: '0.50', netAmount: 1_500 }, select: { id: true } })
      }),
    )
    // The invoice's own prices: one line names the material, the other is the only one left and as many. The zip has a usual cost by now: the invoice wins.
    const seen = await windowOf(`receiptId=${goods.receipt}&invoiceId=${invoice}`)
    expect(seen.lines.map((line: Json) => [line.item.id, line.unitPrice, line.priceFrom])).toEqual([[lining, '2.800000', 'INVOICE'], [zip, '0.500000', 'INVOICE']])
    const pressed = await call('POST', '/purchasing/price-after', { receiptId: goods.receipt, version: seen.receipt.version, lines: seen.lines.map((line: Json) => ({ id: line.id, unitPrice: line.unitPrice })) }, 201)
    await worker(pressed.order.id)
    const priced = (await eventsOf('inventory.receipt_priced', goods.receipt)).at(-1)!
    const rematch = payablesHandlers().find((handler) => handler.name === 'payables.rematch')!
    await rematch.handle({ eventId: priced.id, type: 'inventory.receipt_priced', payload: priced.payload } as never, tools())
    const [state] = await admin<{ match: string }>(`SELECT "matchStatus"::text AS match FROM "SupplierInvoice" WHERE id = $1`, [invoice])
    const matches = await admin<{ within: boolean; difference: number; order: string }>(`SELECT m."withinTolerance" AS within, m."differenceAmount" AS difference, l."purchaseOrderId" AS order FROM "SupplierInvoiceMatch" m JOIN "PurchaseOrderLine" l ON l.id = m."purchaseOrderLineId" WHERE m."invoiceId" = $1`, [invoice])
    expect(matches).toEqual([{ within: true, difference: 0, order: pressed.order.id }, { within: true, difference: 0, order: pressed.order.id }])
    expect(state!.match).toBe('MATCHED')
    // The job again: nothing twice.
    await rematch.handle({ eventId: priced.id, type: 'inventory.receipt_priced', payload: priced.payload } as never, tools())
    expect((await admin(`SELECT id FROM "SupplierInvoiceMatch" WHERE "invoiceId" = $1`, [invoice])).length).toBe(2)
    // An order whose invoice is here stays when the goods are taken back: the accountant decides.
    const receipt = (await call('GET', `/inventory/receipts/${goods.receipt}`)).receipt
    await call('POST', `/inventory/receipts/${goods.receipt}/reverse`, { version: receipt.version, reason: 'Sent back (made-up).' }, 201)
    expect((await orderOf(pressed.order.id)).status).not.toBe('CANCELLED')
  })
})

describe('goods no invoice comes for', () => {
  const said = (receipt: string, seen: Json, lines: readonly Json[]) => ({ receiptId: receipt, version: seen.receipt.version, lines })
  const lineOf = async (orderId: string) => (await admin(`SELECT "unitPrice"::float AS price, "noInvoice"::text AS why, "worthPerBase"::float AS worth, "replacesClaimId" AS claim FROM "PurchaseOrderLine" WHERE "purchaseOrderId" = $1 ORDER BY seq`, [orderId])) as Json[]

  it('a present is worth 0, says so on its order, and nobody waits for it: neither what left of it nor the month', async () => {
    const gift = newId()
    await admin(`INSERT INTO "Item" SELECT (jsonb_populate_record(i, jsonb_build_object('id', $2::text, 'code', 'SEED-GIFT-1', 'name', 'Buttons, a present', 'standardCost', NULL))).* FROM "Item" i WHERE id = $1`, [zip, gift])
    const goods = await came([{ itemId: gift, colourId: null, quantity: '50', uom: 'PCS', lot: false }])
    await moved({ itemId: gift, colourId: null, lotId: null, uom: 'PCS' }, '20', 'OUT')
    expect((await valuesOf({ item: gift })).map((move) => move.value)).toEqual([null, null])
    const seen = await windowOf(`receiptId=${goods.receipt}`)
    // One of the two is said, never both and never none.
    await call('POST', '/purchasing/price-after', said(goods.receipt, seen, [{ id: seen.lines[0].id, unitPrice: '1', noInvoice: 'GIFT' }]), 400)
    await call('POST', '/purchasing/price-after', said(goods.receipt, seen, [{ id: seen.lines[0].id }]), 400)
    await call('POST', '/purchasing/price-after', said(goods.receipt, seen, [{ id: seen.lines[0].id, noInvoice: 'REPLACEMENT' }]), 400)
    const { order } = await call('POST', '/purchasing/price-after', said(goods.receipt, seen, [{ id: seen.lines[0].id, noInvoice: 'GIFT' }]), 201)
    expect((await valuesOf({ item: gift })).map((move) => move.value)).toEqual([null, null])
    await worker(order.id)
    expect(await orderOf(order.id)).toMatchObject({ status: 'RECEIVED', net: 0 })
    expect(await lineOf(order.id)).toEqual([{ price: 0, why: 'GIFT', worth: 0, claim: null }])
    expect((await valuesOf({ item: gift })).map((move) => move.value)).toEqual([0, 0])
    expect((await call('GET', `/purchasing/orders/${order.id}`)).order.lines[0]).toMatchObject({ noInvoice: 'GIFT' })
    // It says nothing of what such a thing costs, and nobody is asked for its price any more.
    expect(await admin(`SELECT "standardCost" AS cost FROM "Item" WHERE id = $1`, [gift])).toEqual([{ cost: null }])
    expect((await waiting()).some((row) => row.receipt.id === goods.receipt || row.order?.id === order.id)).toBe(false)
    // Nor does it wait for a price again: it stays a present, or takes the price of an invoice (below).
    const write = (sql: string) => h.database.withScope({ audience: 'office', tenantId: tenant, actorId: person }, (client) => client.$executeRawUnsafe(sql, order.id))
    await expect(write(`UPDATE "PurchaseOrderLine" SET "noInvoice" = NULL, "worthPerBase" = NULL WHERE "purchaseOrderId" = $1::uuid`)).rejects.toThrow(/change only while it is DRAFT/)
  })

  it('said to be a present by mistake: the invoice writes its price, the stock keeps its nothing, and an empty shelf is worth nothing', async () => {
    const id = newId()
    await admin(`INSERT INTO "Item" SELECT (jsonb_populate_record(i, jsonb_build_object('id', $2::text, 'code', 'SEED-GIFT-4', 'standardCost', 2))).* FROM "Item" i WHERE id = $1`, [zip, id])
    const zips = { itemId: id, colourId: null, lotId: null, uom: 'PCS' as const }
    const goods = await came([{ itemId: id, colourId: null, quantity: '100', uom: 'PCS', lot: false }])
    const seen = await windowOf(`receiptId=${goods.receipt}`)
    const { order } = await call('POST', '/purchasing/price-after', said(goods.receipt, seen, [{ id: seen.lines[0].id, noInvoice: 'GIFT' }]), 201)
    await worker(order.id)
    await moved(zips, '40', 'OUT')
    const values = async () => (await valuesOf({ item: id })).map((move) => move.value)
    expect(await values()).toEqual([0, 0])
    // Nobody is asked for a price; beside an invoice of this supplier it stands, and says what it was.
    expect((await waiting()).some((row) => row.order?.id === order.id)).toBe(false)
    const beside = (await call('GET', `/purchasing/price-after?companyId=${company}&supplierId=${supplier}`)).waiting.find((row: Json) => row.order?.id === order.id)
    expect(beside).toMatchObject({ why: 'NO_PRICE', present: true, replaces: null })
    const [line] = (await admin(`SELECT id FROM "PurchaseOrderLine" WHERE "purchaseOrderId" = $1`, [order.id])) as [Json]
    const now = (await call('GET', `/purchasing/orders/${order.id}`)).order
    await call('POST', '/purchasing/price-after', { purchaseOrderId: order.id, version: now.version, lines: [{ id: line.id, noInvoice: 'GIFT' }] }, 400)
    await call('POST', '/purchasing/price-after', { purchaseOrderId: order.id, version: now.version, lines: [{ id: line.id, unitPrice: '2' }] }, 201)
    expect(await worker(order.id)).toBe('WRITTEN')
    expect(await lineOf(order.id)).toEqual([{ price: 2, why: null, worth: null, claim: null }])
    expect((await orderOf(order.id)).net).toBe(20_000)
    expect(await values()).toEqual([0, 0])
    // It is no present any more by its order, but its goods lie there at nothing: the rest leaves at nothing too, not at the usual cost.
    await moved(zips, '60', 'OUT')
    expect(await values()).toEqual([0, 0, 0])
  })

  it('a present among goods that were paid: what leaves is some of both, and an empty shelf is worth nothing', async () => {
    const thing = async (code: string, cost: number | null) => {
      const id = newId()
      await admin(`INSERT INTO "Item" SELECT (jsonb_populate_record(i, jsonb_build_object('id', $2::text, 'code', $3::text, 'standardCost', $4::numeric))).* FROM "Item" i WHERE id = $1`, [zip, id, code, cost])
      return { itemId: id, colourId: null, lotId: null, uom: 'PCS' as const }
    }
    const take = async (what: { readonly itemId: string }, how: Json) => {
      const goods = await came([{ itemId: what.itemId, colourId: null, quantity: '100', uom: 'PCS', lot: false }])
      const seen = await windowOf(`receiptId=${goods.receipt}`)
      const { order } = await call('POST', '/purchasing/price-after', said(goods.receipt, seen, [{ id: seen.lines[0].id, ...how }]), 201)
      await worker(order.id)
    }
    const sum = async (itemId: string) => (await valuesOf({ item: itemId })).map((move) => move.value)
    // It has a usual cost: the present still leaves at nothing.
    const known = await thing('SEED-GIFT-2', 0.8)
    await take(known, { noInvoice: 'GIFT' })
    await moved(known, '100', 'OUT')
    expect(await sum(known.itemId)).toEqual([0, 0])
    // It gets one from the goods that are bought after the present: a hundred at nothing and a hundred at 2.00 leave at 1.00.
    const later = await thing('SEED-GIFT-3', null)
    await take(later, { noInvoice: 'GIFT' })
    await take(later, { unitPrice: '2' })
    await moved(later, '50', 'OUT')
    await moved(later, '150', 'OUT')
    expect(await sum(later.itemId)).toEqual([0, 20_000, -5_000, -15_000])
  })

  /** Bad goods that were paid, and the claim that asks for new ones: ten metres at 3.00, all of them bad. */
  const claimFor = async (quantity: string, unitPrice: string): Promise<{ readonly claim: string; readonly number: string }> => {
    const bad = await came([{ itemId: lining, colourId: grey, quantity, uom: 'M', lot: true }])
    await worker(await price(bad.receipt, unitPrice))
    const [claim, line] = [newId(), newId()]
    const number = `TEST-SC-${++deliveries}`
    const [{ id: receiptLine }] = (await admin(`SELECT id FROM "GoodsReceiptLine" WHERE "receiptId" = $1`, [bad.receipt])) as [Json]
    await admin(`INSERT INTO "SupplierClaim" (id, "tenantId", "companyId", "siteId", number, "partyId", kind, "foundAt", reason, remedy, status, currency) VALUES ($1, $2, $3, $4, $5, $6, 'RETURN', 'RECEIPT', 'Bad colour (made-up)', 'REPLACEMENT', 'DRAFT', 'EUR')`, [claim, tenant, company, site, number, supplier])
    await admin(`INSERT INTO "SupplierClaimLine" (id, "tenantId", "siteId", "partyId", "claimId", seq, "receiptLineId", "itemId", "itemColourId", "lotId", quantity, uom, "baseQuantity") VALUES ($1, $2, $3, $4, $5, 10, $6, $7, $8, $9, $10, 'M', $10)`, [line, tenant, site, supplier, claim, receiptLine, lining, grey, bad.lots[0], quantity])
    await admin(`UPDATE "SupplierClaim" SET status = 'SENT', "sentAt" = now() WHERE id = $1`, [claim])
    return { claim, number }
  }
  const newOnes = async (quantity: string) => {
    const goods = await came([{ itemId: lining, colourId: grey, quantity, uom: 'M', lot: true }])
    return { goods, seen: await windowOf(`receiptId=${goods.receipt}`) }
  }

  it('new goods for bad ones are known by the claim: worth what those were, in parts, never twice, never more', async () => {
    const { claim, number } = await claimFor('10', '3')
    const part = await newOnes('6')
    expect(part.seen.lines[0].replaces).toEqual({ claim: { id: claim, number }, owed: '10.0000', owedUom: 'M', not: null, worth: '3.000000' })
    const one = await call('POST', '/purchasing/price-after', said(part.goods.receipt, part.seen, [{ id: part.seen.lines[0].id, noInvoice: 'REPLACEMENT', claimId: claim }]), 201)
    await worker(one.order.id)
    expect(await lineOf(one.order.id)).toEqual([{ price: 0, why: 'REPLACEMENT', worth: 3, claim }])
    expect((await valuesOf({ lot: part.goods.lots[0]! })).map((move) => move.value)).toEqual([1_800])
    expect((await call('GET', `/purchasing/claims/${claim}`)).claim.newGoods).toEqual({ deliveries: [{ id: part.goods.receipt, number: expect.any(String) }], complete: false })
    // Much more than is still owed is something else; a little more is the same money in more goods.
    expect((await newOnes('8')).seen.lines[0].replaces).toMatchObject({ owed: '4.0000', not: 'MORE', worth: null })
    const rest = await newOnes('4.2')
    expect(rest.seen.lines[0].replaces).toMatchObject({ owed: '4.0000', not: null })
    const two = await call('POST', '/purchasing/price-after', said(rest.goods.receipt, rest.seen, [{ id: rest.seen.lines[0].id, noInvoice: 'REPLACEMENT', claimId: claim }]), 201)
    await worker(two.order.id)
    expect((await valuesOf({ lot: rest.goods.lots[0]! })).map((move) => move.value)).toEqual([1_200])
    expect((await call('GET', `/purchasing/claims/${claim}`)).claim.newGoods).toMatchObject({ complete: true })
    // The claim got all of it: the next delivery is no answer to it.
    const third = await newOnes('1')
    expect(third.seen.lines[0].replaces).toBeNull()
    expect((await call('POST', '/purchasing/price-after', said(third.goods.receipt, third.seen, [{ id: third.seen.lines[0].id, noInvoice: 'REPLACEMENT', claimId: claim }]), 409)).error.issues[0].path).toBe('refusal/CLAIM_SETTLED')
    // Taken back, the second delivery is owed again.
    const read = (await call('GET', `/inventory/receipts/${rest.goods.receipt}`)).receipt
    await call('POST', `/inventory/receipts/${rest.goods.receipt}/reverse`, { version: read.version, reason: 'Not ours (made-up).' }, 201)
    expect((await windowOf(`receiptId=${third.goods.receipt}`)).lines[0].replaces).toMatchObject({ owed: '4.0000', not: null })
  })

  it('the supplier gives the money back after all: the new goods get their price beside the invoice, and keep their worth', async () => {
    const { claim, number } = await claimFor('5', '3')
    const { goods, seen } = await newOnes('5')
    const { order } = await call('POST', '/purchasing/price-after', said(goods.receipt, seen, [{ id: seen.lines[0].id, noInvoice: 'REPLACEMENT', claimId: claim }]), 201)
    await worker(order.id)
    // Nobody is asked for a price; beside an invoice of this supplier they stand, for it may be theirs.
    expect((await waiting()).some((row) => row.order?.id === order.id)).toBe(false)
    const beside = (await call('GET', `/purchasing/price-after?companyId=${company}&supplierId=${supplier}`)).waiting.find((row: Json) => row.order?.id === order.id)
    expect(beside).toMatchObject({ why: 'NO_PRICE', replaces: number })
    const [line] = (await admin(`SELECT id FROM "PurchaseOrderLine" WHERE "purchaseOrderId" = $1`, [order.id])) as [Json]
    const now = (await call('GET', `/purchasing/orders/${order.id}`)).order
    await call('POST', '/purchasing/price-after', { purchaseOrderId: order.id, version: now.version, lines: [{ id: line.id, noInvoice: 'GIFT' }] }, 400)
    await call('POST', '/purchasing/price-after', { purchaseOrderId: order.id, version: now.version, lines: [{ id: line.id, unitPrice: '3.10' }] }, 201)
    expect(await worker(order.id)).toBe('WRITTEN')
    expect(await lineOf(order.id)).toEqual([{ price: 3.1, why: null, worth: null, claim: null }])
    expect((await valuesOf({ lot: goods.lots[0]! })).map((move) => move.value)).toEqual([1_500])
    // The claim waits for its goods again, until somebody closes it.
    expect((await newOnes('5')).seen.lines[0].replaces).toMatchObject({ claim: { id: claim } })
  })

  it('a claim that is settled while the price waits: nothing is written, and the goods wait again', async () => {
    await claimFor('5', '3')
    const asked = await call('POST', '/purchasing/orders', { companyId: company, siteId: site, partyId: supplier }, 201)
    const line = await call('POST', `/purchasing/orders/${asked.order.id}/lines`, { version: asked.order.version, itemId: lining, itemColourId: grey, quantity: '5', uom: 'M', unitPrice: '0', needDate: new Date(h.clock.now().getTime() + 864e6).toISOString().slice(0, 10) }, 201)
    const pressed = await call('POST', `/purchasing/orders/${asked.order.id}/go`, { version: line.order.version, how: 'PHONE', override: { codes: ['LINE_NOT_PRICED'], reason: 'The price follows (made-up).' } })
    await orderGoes(system(), { eventId: newId(), occurredAt: h.clock.now().toISOString(), payload: (await eventsOf('purchase_order.going', pressed.order.id)).at(-1)!.payload })
    const sent = (await call('GET', `/purchasing/orders/${pressed.order.id}`)).order
    await call('POST', '/inventory/receipts', { purchaseOrderId: sent.id, locationId: bin, lines: [{ purchaseOrderLineId: sent.lines[0].id, lots: [{ quantity: '5' }] }] }, 201)
    const seen = await windowOf(`purchaseOrderId=${sent.id}`)
    // The oldest claim that waits for such goods is proposed.
    const { claim: { id: claim } } = seen.lines[0].replaces
    await call('POST', '/purchasing/price-after', { purchaseOrderId: sent.id, version: seen.order.version, lines: [{ id: seen.lines[0].id, noInvoice: 'REPLACEMENT', claimId: claim }] }, 201)
    await admin(`UPDATE "SupplierClaim" SET status = 'CLOSED', "closedAt" = now(), "closeNote" = 'Settled by phone (made-up)' WHERE id = $1`, [claim])
    expect(await worker(sent.id)).toBe('SETTLED')
    expect(await lineOf(sent.id)).toEqual([{ price: 0, why: null, worth: null, claim: null }])
    expect((await waiting()).find((row) => row.order?.id === sent.id)).toMatchObject({ typed: null, replaces: null })
  })
})

it('the worker’s first look at a move without a price leaves it without a value, and does not stand in the way later', async () => {
  const goods = await came([{ itemId: lining, colourId: grey, quantity: '7', uom: 'M', lot: true }])
  const move = (await admin<{ id: string }>(`SELECT id FROM "StockMove" WHERE "lotId" = $1`, [goods.lots[0]]))[0]!.id
  await floorMoveValuationHandler().handle({ eventId: newId(), type: 'inventory.moved', payload: { moveId: move, valued: false, changesValue: true } } as never, tools())
  expect((await valuesOf({ lot: goods.lots[0]! })).map((entry) => entry.value)).toEqual([null])
  const seen = await windowOf(`receiptId=${goods.receipt}`)
  const pressed = await call('POST', '/purchasing/price-after', { receiptId: goods.receipt, version: seen.receipt.version, lines: [{ id: seen.lines[0].id, unitPrice: '4' }] }, 201)
  await worker(pressed.order.id)
  expect((await valuesOf({ lot: goods.lots[0]! })).map((entry) => entry.value)).toEqual([2_800])
})

describe('the first delivery of a new factory', () => {
  /** Buys, sends orders and sees costs; may not pass a supplier's standing. */
  const buyer = ['purchasing.view', 'purchasing.manage', 'purchasing.send', 'money.cost'] as Permission[]
  const party = async (status: string, standing: string | null) => admin(`UPDATE "Party" SET status = $2::"PartyStatus", "supplierStatus" = $3::"SupplierStatus" WHERE id = $1`, [supplier, status, standing])

  beforeAll(async () => {
    SESSIONS.buyer = () => ({ audience: 'office', tenantId: tenant, actorId: person, grants: [{ permissions: buyer, ...all }] })
    await admin(`UPDATE "Site" SET address = NULL WHERE id = $1`, [site])
  })

  it('its supplier was written down at the door and nobody approved it, its plant has no address: the price is written all the same', async () => {
    await party('PROSPECT', null)
    const goods = await came([{ itemId: lining, colourId: grey, quantity: '6', uom: 'M', lot: true }])
    const seen = await windowOf(`receiptId=${goods.receipt}`, 200, 'buyer')
    // No warning either: nobody holds this supplier back.
    expect(seen.standing).toBeNull()
    const body = { receiptId: goods.receipt, version: seen.receipt.version, lines: [{ id: seen.lines[0].id, unitPrice: '3' }] }
    const pressed = await call('POST', '/purchasing/price-after', body, 201, 'buyer')
    expect(await worker(pressed.order.id)).toBe('SENT')
    expect(await orderOf(pressed.order.id)).toMatchObject({ status: 'RECEIVED', net: 1_800 })
    expect((await valuesOf({ lot: goods.lots[0]! })).map((entry) => entry.value)).toEqual([1_800])
    // The supplier is what it was: approving them is somebody's own press.
    expect(await admin(`SELECT status::text AS status FROM "Party" WHERE id = $1`, [supplier])).toEqual([{ status: 'PROSPECT' }])
  })

  it('an order for goods that still come asks both, in the language of the reader; a supplier that somebody blocked is passed only by who may', async () => {
    const asked = await call('POST', '/purchasing/orders', { companyId: company, siteId: site, partyId: supplier }, 201)
    const line = await call('POST', `/purchasing/orders/${asked.order.id}/lines`, { version: asked.order.version, itemId: lining, itemColourId: grey, quantity: '5', uom: 'M', unitPrice: '2', needDate: addDays(businessDate(h.clock.now()), 9) }, 201)
    const refused = (await call('POST', `/purchasing/orders/${asked.order.id}/go`, { version: line.order.version, how: 'PHONE' }, 409)).error
    expect(refused.issues.map((issue: Json) => issue.path)).toEqual(expect.arrayContaining(['partyId', 'siteId']))
    expect(refused.issues.find((issue: Json) => issue.path === 'siteId').words.it).toContain('Società e stabilimenti')

    await party('BLOCKED', null)
    const goods = await came([{ itemId: lining, colourId: grey, quantity: '2', uom: 'M', lot: true }])
    const seen = await windowOf(`receiptId=${goods.receipt}`)
    const body = { receiptId: goods.receipt, version: seen.receipt.version, lines: [{ id: seen.lines[0].id, unitPrice: '3' }] }
    const stopped = (await call('POST', '/purchasing/price-after', body, 409, 'buyer')).error
    expect(stopped.issues.map((issue: Json) => issue.path)).not.toContain('siteId')
    expect((await call('POST', '/purchasing/price-after', body, 201)).order.status).toBe('DRAFT')
    await party('ACTIVE', null)
  })
})
