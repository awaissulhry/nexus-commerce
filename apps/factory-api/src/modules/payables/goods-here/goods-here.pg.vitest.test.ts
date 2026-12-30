import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedCosts } from '../../../../../../packages/factory-db/seed/cost-actuals'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { systemContext } from '../../../platform/outbox/system'
import { orderGoes } from '../../purchasing/order-now/going'
import { goodsValueHandler } from '../../purchasing/price-after/value'
import { payablesHandlers } from '../sdi'

/**
 * An invoice typed in from its paper, for goods that are here, on a throwaway PostgreSQL 17 database: what came from this supplier and has no
 * invoice; the invoice's lines are those goods; its amounts are their price; then it finds them by itself, two colours of one material too. Every
 * name, number and price is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/payables/goods-here`.
 */

type Json = Record<string, any>
const NS = 'goods-here'
const id = (key: string): string => seedUuid(NS, key)
const tenant = id('tenant')
const company = id('company:A')
const site = id('site:A1')
const lining = id('product:item:lining')
const grey = id('product:item-colour:lining:GRY')
const supplier = newId()
const other = newId()
const brown = newId()

const grant = (permissions: Permission[], parties: Grant['parties'] = 'all'): Grant => ({ permissions, companies: 'all', sites: 'all', parties })
/** A person of the office: the worker asks again, when the Undo is over, whether they still may. */
let person = ''
const office = (grants: Grant[]): (() => SessionContext) => () => ({ audience: 'office', tenantId: tenant, actorId: person, grants })
const BUYS: Permission[] = ['payables.view', 'payables.manage', 'money.cost', 'purchasing.view', 'purchasing.manage', 'purchasing.send', 'inventory.stock.view', 'inventory.receive']
const SESSIONS: Record<string, () => SessionContext> = {
  owner: office([grant(BUYS)]),
  blind: office([grant(['payables.view', 'payables.manage'])]),
  elsewhere: office([grant(['payables.view', 'payables.manage', 'money.cost'], [other])]),
}

let h: Harness
let app: FastifyInstance
let bin = ''
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
async function call(method: 'GET' | 'POST', url: string, payload?: unknown, status = 200, session = 'owner'): Promise<Json> {
  const answer = await app.inject({ method, url, headers: { 'x-test-session': session, 'idempotency-key': newId() }, ...(payload === undefined ? {} : { payload: payload as object }) })
  expect(answer.statusCode, `${method} ${url} ${answer.body}`).toBe(status)
  return answer.json() as Json
}
const here = async (session = 'owner', of = supplier) => (await call('GET', `/payables/goods-here?companyId=${company}&supplierId=${of}`, undefined, 200, session)).deliveries as Json[]
const system = () => callerFor(h.database, systemContext(tenant, `test-goods-here-${newId()}`))
/** The worker, when the Undo is over: the order goes, and what is here is worth its price. */
async function worker(orderId: string): Promise<void> {
  const [event] = await admin<{ id: string; occurredAt: Date; payload: Json }>(`SELECT id, "occurredAt", payload FROM "OutboxEvent" WHERE type = 'purchase_order.going' AND subject = $1 ORDER BY "occurredAt" DESC LIMIT 1`, [orderId])
  expect(await orderGoes(system(), { eventId: event!.id, occurredAt: event!.occurredAt.toISOString(), payload: event!.payload })).toBe('SENT')
  for (const sent of await admin<{ id: string; payload: Json }>(`SELECT id, payload FROM "OutboxEvent" WHERE type = 'purchase_order.sent' AND subject = $1`, [orderId])) await goodsValueHandler().handle({ eventId: sent.id, type: 'purchase_order.sent', payload: sent.payload } as never, { caller: system() } as never)
}
const TODAY = () => businessDate(h.clock.now())

let deliveries = 0
/** Goods that nobody ordered, counted and in stock. */
async function came(lines: readonly { readonly colourId: string | null; readonly quantity: string }[], from = supplier): Promise<string> {
  const receipt = newId()
  const at = h.clock.now()
  const n = ++deliveries
  const by = person
  await h.database.withScope({ audience: 'office', tenantId: tenant, actorId: by }, (client) =>
    client.$transaction(async (tx) => {
      await tx.goodsReceipt.create({ data: { id: receipt, companyId: company, siteId: site, number: `TEST-GH-${n}`, supplierId: from, receivedAt: at, createdById: by }, select: { id: true } })
      for (const [index, line] of lines.entries()) {
        const [lineId, lot] = [newId(), newId()]
        await tx.goodsReceiptLine.create({ data: { id: lineId, siteId: site, receiptId: receipt, seq: (index + 1) * 10, itemId: lining, itemColourId: line.colourId, quantity: line.quantity, uom: 'M', baseQuantity: line.quantity }, select: { id: true } })
        await tx.lot.create({ data: { id: lot, companyId: company, siteId: site, itemId: lining, itemColourId: line.colourId, code: `TEST-GHL-${n}-${index}`, supplierId: from, receiptLineId: lineId, receivedAt: at, qualityStatus: 'RELEASED', qualityDecidedAt: at }, select: { id: true } })
        await tx.stockMove.create({ data: { id: newId(), companyId: company, siteId: site, reason: 'RECEIPT', itemId: lining, itemColourId: line.colourId, lotId: lot, toLocationId: bin, quantity: line.quantity, uom: 'M', baseQuantity: line.quantity, receiptLineId: lineId, idempotencyKey: `test-here-${lineId}`, occurredAt: at }, select: { id: true } })
      }
      await tx.goodsReceipt.update({ where: { id: receipt }, data: { status: 'POSTED', postedAt: at, postedById: by }, select: { id: true } })
    }),
  )
  return receipt
}
const typed = (number: string, lines: readonly Json[], status = 201) =>
  call('POST', '/payables/invoices', { companyId: company, partyId: supplier, source: 'MANUAL', number, issueDate: TODAY(), currency: 'EUR', lines }, status)
const lineFor = (line: Json, net: number): Json => ({
  kind: 'GOODS', description: [line.thing.name, line.thing.colour].filter(Boolean).join(', '), itemCode: line.thing.code, quantity: line.quantity, uom: line.uom, unitPrice: (net / 100 / Number(line.quantity)).toFixed(6), netAmount: net, vatRatePct: '0', vatNature: 'N2.1',
  ...(line.orderLineId ? { purchaseOrderLineId: line.orderLineId } : {}),
})

beforeAll(async () => {
  h = await startHarness('goods_here')
  h.clock.set(new Date())
  for (const seed of [seedCore, seedNumbering, seedCosts]) await seed({ db: h.database, namespace: NS })
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: tenant, actorId }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId }))
  person = (await addUser(h, { id: tenant, slug: NS, companies: [{ id: company, code: 'SCA' }] }, { email: 'olga.owner@seed-gh.example.com', role: 'owner' })).id
  await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000) ON CONFLICT DO NOTHING`, [newId(), tenant])
  await admin(`UPDATE "Company" SET "vatNumber" = 'IT12345670009', "fiscalCode" = '12345670009', "reaOffice" = 'MI', "reaNumber" = '0000001' WHERE id = $1`, [company])
  for (const [party, code] of [[supplier, 'DE-GOODS'], [other, 'DE-OTHER']]) await admin(`INSERT INTO "Party" (id, "tenantId", "companyId", code, kind, "legalName", roles, status, country, currency) VALUES ($1, $2, NULL, $3, 'ORGANISATION', 'Beispiel Stoffe GmbH', '{SUPPLIER}', 'ACTIVE', 'DE', 'EUR')`, [party, tenant, code])
  await admin(`INSERT INTO "ItemColour" SELECT (jsonb_populate_record(c, jsonb_build_object('id', $2::text, 'code', 'BRN', 'name', 'Brown, made up'))).* FROM "ItemColour" c WHERE c.id = $1`, [grey, brown])
  bin = (await admin<{ id: string }>(`SELECT id FROM "Location" WHERE "siteId" = $1 AND kind = 'BIN' AND status = 'ACTIVE' ORDER BY code LIMIT 1`, [site]))[0]!.id
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, clock: h.clock, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null), logger: false },
  )
}, 300_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('the goods an invoice may be for', () => {
  let receipt = ''
  it('are what came from this supplier without an invoice; another supplier’s are not among them, and no price travels without its right', async () => {
    receipt = await came([{ colourId: grey, quantity: '40' }, { colourId: brown, quantity: '40' }])
    await came([{ colourId: grey, quantity: '7' }], other)
    const [one, ...more] = await here()
    expect(more).toEqual([])
    expect(one).toMatchObject({ receipt: { id: receipt, number: 'TEST-GH-1' }, order: null, waitsForPrice: true, lines: [{ orderLineId: null, quantity: '40.0000', uom: 'M', unitPrice: null }, { thing: { colour: 'Brown, made up' } }] })
    expect(one!.lines.map((line: Json) => line.priceLineId)).toEqual(one!.lines.map((line: Json) => line.id))
    expect(JSON.stringify(await here('blind'))).not.toContain('unitPrice')
    await call('GET', `/payables/goods-here?companyId=${company}&supplierId=${supplier}`, undefined, 404, 'elsewhere')
  })

  it('the invoice is typed for them, its amounts are their price, and it finds both colours by itself', async () => {
    const [one] = await here()
    const { invoice } = await typed('GH-1', [lineFor(one!.lines[0], 10_000), lineFor(one!.lines[1], 12_000)])
    expect(invoice).toMatchObject({ matchStatus: 'PENDING', netTotal: 22_000 })
    const facts = await call('GET', `/purchasing/price-after/window?receiptId=${receipt}&invoiceId=${invoice.id}`)
    // Each colour has the price of its own line, not of the other one's.
    expect(facts.lines.map((line: Json) => [line.unitPrice, line.priceFrom])).toEqual([['2.500000', 'INVOICE'], ['3.000000', 'INVOICE']])
    const pressed = await call('POST', '/purchasing/price-after', { receiptId: receipt, version: facts.receipt.version, lines: facts.lines.map((line: Json) => ({ id: line.id, unitPrice: line.unitPrice })) }, 201)
    // While the price is on its way nobody writes a second invoice on an order that may still go back.
    expect((await here())[0]).toMatchObject({ order: null, waitsForPrice: false, lines: [{ orderLineId: null }, { orderLineId: null }] })
    await worker(pressed.order.id)
    const [priced] = await admin<{ id: string; payload: Json }>(`SELECT id, payload FROM "OutboxEvent" WHERE type = 'inventory.receipt_priced' AND subject = $1 ORDER BY "occurredAt" DESC LIMIT 1`, [receipt])
    await payablesHandlers().find((handler) => handler.name === 'payables.rematch')!.handle({ eventId: priced!.id, type: 'inventory.receipt_priced', payload: priced!.payload } as never, { caller: system() } as never)
    const seen = (await call('GET', `/payables/invoices/${invoice.id}`)).invoice
    expect(seen).toMatchObject({ matchStatus: 'MATCHED', differencesToCheck: 0 })
    // Billed: no other invoice is asked whether it is for them.
    expect(await here()).toEqual([])
  })

  it('of an order that comes in two deliveries each one waits for its own invoice, and the line bills the order at once', async () => {
    const asked = (await call('POST', '/purchasing/orders', { companyId: company, siteId: site, partyId: supplier }, 201)).order
    const line = (await call('POST', `/purchasing/orders/${asked.id}/lines`, { version: asked.version, itemId: lining, itemColourId: grey, quantity: '30', uom: 'M', unitPrice: '2', needDate: businessDate(new Date(h.clock.now().getTime() + 5 * 86_400_000)) }, 201)).order
    const pressed = (await call('POST', `/purchasing/orders/${asked.id}/go`, { version: line.version, how: 'PHONE' })).order
    await worker(pressed.id)
    const sent = (await call('GET', `/purchasing/orders/${pressed.id}`)).order
    const arrives = (quantity: string) => call('POST', '/inventory/receipts', { purchaseOrderId: sent.id, locationId: bin, lines: [{ purchaseOrderLineId: sent.lines[0].id, lots: [{ quantity }] }] }, 201)
    await arrives('10')
    const [first] = await here()
    expect(first).toMatchObject({ order: { id: sent.id, number: sent.number }, waitsForPrice: false, lines: [{ orderLineId: sent.lines[0].id, priceLineId: null, quantity: '10.0000', unitPrice: '2.000000' }] })
    const { invoice } = await typed('GH-2', [lineFor(first!.lines[0], 2_000)])
    expect(invoice.lines[0].purchaseOrderLine).toMatchObject({ id: sent.lines[0].id })
    expect(await here()).toEqual([])
    await arrives('20')
    expect(await here()).toEqual([expect.objectContaining({ lines: [expect.objectContaining({ quantity: '20.0000', orderLineId: sent.lines[0].id })] })])
    // The first ten came and were billed more than a year ago: their bill is not taken off what came now.
    const cameFirst = async (sql: string) => {
      await admin('ALTER TABLE "GoodsReceipt" DISABLE TRIGGER USER')
      await admin(`UPDATE "GoodsReceipt" SET "receivedAt" = ${sql} WHERE id = $1`, [first!.receipt.id])
      await admin('ALTER TABLE "GoodsReceipt" ENABLE TRIGGER USER')
    }
    await cameFirst(`"receivedAt" - interval '400 days'`)
    expect((await here()).map((one) => one.lines[0].quantity)).toEqual(['20.0000'])
    await cameFirst(`"receivedAt" + interval '400 days'`)
    // Cancelled: its goods wait for an invoice again.
    await call('POST', `/payables/invoices/${invoice.id}/void`, { version: invoice.version, reason: 'Typed twice (made-up)' })
    expect((await here()).map((one) => one.lines[0].quantity)).toEqual(['20.0000', '10.0000'])
  })
})
