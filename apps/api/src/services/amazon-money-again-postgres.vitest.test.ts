/**
 * The older days of Amazon's money, read again by two servers at once and beside the daily read, on a REAL PostgreSQL: one row for one
 * event. Invented orders; Amazon is a mock.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any, waits: 0, go: null as null | (() => void), all: null as null | Promise<void> }))
vi.mock('@nexus/database', () => ({ default: new Proxy({}, { get: (_t, key) => { const client = state.db?.client; if (!client) throw new Error(`no database (read "${String(key)}")`); const value = client[key]; return typeof value === 'function' ? value.bind(client) : value } }) }))
vi.mock('./listings/reported-sku.js', () => ({ amazonAccountIdFor: async () => 'account-one' }))
const eur = (n: number) => ({ CurrencyCode: 'EUR', CurrencyAmount: n })
const at = '2026-12-27T10:00:00Z'
const back = (principal: number) => ({ AmazonOrderId: 'RACE-1', PostedDate: at, ShipmentItemAdjustmentList: [{ ItemChargeAdjustmentList: [{ ChargeType: 'Principal', ChargeAmount: { CurrencyCode: 'EUR', CurrencyAmount: -principal } }], ItemFeeAdjustmentList: [{ FeeType: 'Commission', FeeAmount: { CurrencyCode: 'EUR', CurrencyAmount: 1.5 } }] }] })
vi.mock('./marketplaces/amazon.service.js', () => ({ AmazonService: class {
  isConfigured = async () => true
  fetchFinancialEvents = async (from: Date, to: Date) => {
    if (!(at >= from.toISOString() && at < to.toISOString())) return { orderEvents: [], refundEvents: [] }
    // Nobody writes before all have read the same days.
    if (state.all) { if (--state.waits === 0) state.go!(); await state.all }
    return { orderEvents: [{ AmazonOrderId: 'RACE-1', PostedDate: at, ShipmentItemList: [{ ItemChargeList: [{ ChargeType: 'Principal', ChargeAmount: eur(30) }] }] }], refundEvents: [back(10), back(10), back(5)] }
  }
} }))

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../test-support/concurrent-database.js'
import { syncFinancialEvents } from './amazon-financial-events.service.js'
import { readOldAmazonMoney } from './amazon-money-again.service.js'

const OTHER = 'money-again-other'
const as = (workspaceId: string) => <T>(work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const inside = as(LEGACY_WORKSPACE_ID), other = as(OTHER)
const NIGHT = new Date('2026-12-30T04:20:00Z')
const meet = (n: number) => { state.waits = n; state.all = new Promise((go) => { state.go = go }) }
const money = (scope = inside) => scope(() => prisma.financialTransaction.findMany({ orderBy: { amount: 'asc' } }))

describe.skipIf(!concurrentDatabaseUrl())(`Old Amazon money read again by two at once (needs ${CONCURRENT_PG_ENV})`, () => {
  beforeAll(async () => {
    state.db = await concurrentDatabase()
    await state.db.pool.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, now())`, [OTHER])
    for (const scope of [inside, other]) await scope(() => prisma.order.create({ data: { channel: 'AMAZON', channelOrderId: 'RACE-1', marketplace: 'IT', status: 'DELIVERED', totalPrice: 61, currencyCode: 'EUR', customerName: 'Test', customerEmail: 't@example.test', shippingAddress: {} } }))
  }, 180_000)
  afterAll(async () => { await state.db?.close() }, 60_000)
  beforeEach(async () => { state.all = null; for (const scope of [inside, other]) await scope(async () => { await prisma.financialTransaction.deleteMany({}); await prisma.amazonMoneyAgain.deleteMany({}) }) })

  it('🔴 two servers and the daily read in the same minute: each event once, the stored refund gets its fees, one mark', async () => {
    const order = await inside(() => prisma.order.findFirstOrThrow({}))
    // Kept by older code: one of the two refunds of 10, without its fees.
    await inside(() => prisma.financialTransaction.create({ data: { orderId: order.id, amazonTransactionId: 'RACE-1', transactionType: 'Refund', transactionDate: new Date(at), amount: -10, currencyCode: 'EUR', grossRevenue: -10, netRevenue: -10, status: 'Completed', amazonMetadata: { postedDate: at, isRefund: true } } }))
    meet(3)
    const [a, b] = await Promise.all([inside(() => readOldAmazonMoney(NIGHT, 0)), inside(() => readOldAmazonMoney(NIGHT, 0)), inside(() => syncFinancialEvents(new Date('2026-12-26T00:00:00Z'), new Date('2026-12-29T00:00:00Z')))])
    const rows = await money()
    expect(rows.map((r) => [r.transactionType, Number(r.amount)])).toEqual([['Refund', -10], ['Refund', -10], ['Refund', -5], ['Order', 30]])
    expect(rows.filter((r) => r.transactionType === 'Refund').map((r) => (r.amazonMetadata as { feeBack?: number }).feeBack)).toEqual([1.5, 1.5, 1.5])
    const marks = await inside(() => prisma.amazonMoneyAgain.findMany({}))
    expect(marks).toHaveLength(1)
    // One of them moved the mark step by step to the end of its night, the other one went home at the first step.
    expect([a.days, b.days].sort((x, y) => x - y)).toEqual([0, 30])
    expect(marks[0].doneTo.toISOString().slice(0, 10)).toBe('2026-11-30')
  }, 60_000)

  it('🔴 two businesses at the same moment, one order number: each has its own rows and its own mark', async () => {
    meet(2)
    await Promise.all([inside(() => readOldAmazonMoney(NIGHT, 0)), other(() => readOldAmazonMoney(NIGHT, 0))])
    for (const scope of [inside, other]) {
      expect((await money(scope)).map((r) => Number(r.amount))).toEqual([-10, -10, -5, 30])
      expect(await scope(() => prisma.amazonMoneyAgain.count({}))).toBe(1)
    }
  }, 60_000)
})
