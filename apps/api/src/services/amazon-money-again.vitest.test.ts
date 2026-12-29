/**
 * The older days of Amazon's money are read again by themselves (amazon-money-again.service.ts): 30 days a night, once per account,
 * never two rows for one event, and it stops when Amazon says "too many calls". Real SQL (PGlite, production schema); Amazon is a mock.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 240_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, key) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), key) }) }
})
const account = vi.hoisted(() => ({ id: 'account-one' as string | null }))
vi.mock('./listings/reported-sku.js', () => ({ amazonAccountIdFor: async () => account.id }))
interface Ask { from: string; to: string; accountId?: string; once?: boolean }
const amazon = vi.hoisted(() => ({ asks: [] as Ask[], events: [] as any[], failAt: 0, error: null as Error | null }))
vi.mock('./marketplaces/amazon.service.js', () => ({ AmazonService: class {
  isConfigured = async () => true
  fetchFinancialEvents = async (from: Date, to: Date, options: { accountId?: string; once?: boolean } = {}) => {
    amazon.asks.push({ from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10), ...options })
    if (amazon.error && amazon.asks.length >= amazon.failAt) throw amazon.error
    const own = amazon.events.filter((e) => e.PostedDate >= from.toISOString() && e.PostedDate < to.toISOString())
    return { orderEvents: own.filter((e) => e.ShipmentItemList), refundEvents: own.filter((e) => e.ShipmentItemAdjustmentList) }
  }
} }))
import { runAmazonMoneyAgain } from '../jobs/amazon-money-again.job.js'
import { oldAmazonMoneyState, readOldAmazonMoney } from './amazon-money-again.service.js'

const OTHER = 'money-other-business'
const as = (workspaceId: string) => <T>(work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const inside = as(LEGACY_WORKSPACE_ID), other = as(OTHER)
const db = () => database.client as any
const NIGHT = (n: number) => new Date(Date.UTC(2026, 11, 30 + n, 4, 20))
const night = (n = 0) => inside(() => readOldAmazonMoney(NIGHT(n), 0))
const state = () => inside(() => oldAmazonMoneyState())
const eur = (n: number) => ({ CurrencyCode: 'EUR', CurrencyAmount: n })
const sale = (AmazonOrderId: string, PostedDate: string, principal: number) => ({ AmazonOrderId, PostedDate, ShipmentItemList: [{ ItemChargeList: [{ ChargeType: 'Principal', ChargeAmount: eur(principal) }], ItemFeeList: [{ FeeType: 'Commission', FeeAmount: eur(-1.5) }] }] })
const back = (AmazonOrderId: string, PostedDate: string, principal: number) => ({ AmazonOrderId, PostedDate, ShipmentItemAdjustmentList: [{ ItemChargeAdjustmentList: [{ ChargeType: 'Principal', ChargeAmount: eur(-principal) }, { ChargeType: 'Tax', ChargeAmount: eur(-2.2) }], ItemFeeAdjustmentList: [{ FeeType: 'Commission', FeeAmount: eur(1.5) }, { FeeType: 'RefundCommission', FeeAmount: eur(-0.3) }] }] })
const money = (scope = inside) => scope(() => db().financialTransaction.findMany({ orderBy: [{ transactionDate: 'asc' }, { transactionType: 'asc' }] })) as Promise<any[]>

beforeAll(async () => {
  database = await formulaDatabase()
  await database.client.$executeRawUnsafe(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "createdAt", "updatedAt") VALUES ('${OTHER}', 'Other', 'active', 'test', 'money-other', now(), now())`)
  for (const [scope, no] of [[inside, 'OLD-1'], [inside, 'OLD-2'], [other, 'OLD-1']] as const) {
    await scope(() => db().order.create({ data: { channel: 'AMAZON', channelOrderId: no, marketplace: 'IT', status: 'DELIVERED', totalPrice: '61.00', currencyCode: 'EUR', customerName: 'Test', customerEmail: 't@example.test', shippingAddress: {}, purchaseDate: new Date('2026-08-01') } }))
  }
})
afterAll(async () => { await database?.close() })
beforeEach(async () => {
  Object.assign(amazon, { asks: [], events: [], failAt: 0, error: null }); account.id = 'account-one'
  for (const scope of [inside, other]) await scope(async () => { await db().financialTransaction.deleteMany(); await db().amazonMoneyAgain.deleteMany() })
})

describe('the older days of Amazon’s money', () => {
  it('🔴 180 days, the newest first, 30 a night, and then never again', async () => {
    expect(await night(0)).toEqual({ state: 'READ', days: 30, added: 0, completed: 0 })
    expect(amazon.asks).toHaveLength(6)
    expect(amazon.asks[0]).toEqual({ from: '2026-12-25', to: '2026-12-30', accountId: 'account-one', once: true })
    expect(amazon.asks[5]).toMatchObject({ from: '2026-11-30', to: '2026-12-05' })
    expect(await state()).toEqual({ doneFrom: '2026-11-30', goal: '2026-07-03', nightsLeft: 5, lastStop: null })
    // The next nights go on where the last one ended, also after a night without a run.
    for (const n of [1, 3, 4, 5]) expect((await night(n)).state).toBe('READ')
    expect(await night(6)).toMatchObject({ state: 'FINISHED', days: 30 })
    expect(amazon.asks.at(-1)).toMatchObject({ from: '2026-07-03', to: '2026-07-08' })
    // No hole and nothing twice.
    expect(amazon.asks.slice(1).every((a, i) => a.to === amazon.asks[i].from)).toBe(true)
    expect(amazon.asks).toHaveLength(36)
    expect(await state()).toBeNull()
    expect(await night(7)).toMatchObject({ state: 'DONE_BEFORE' })
    expect(amazon.asks).toHaveLength(36)
  })

  it('🔴 adds the second refund that older code threw away, says the fees of the first, and a second read adds nothing', async () => {
    const order = await inside(() => db().order.findFirstOrThrow({ where: { channelOrderId: 'OLD-1' } })) as any
    // As the code before 24 December 2026 wrote it: one refund of the order, without its VAT and its fees.
    await inside(() => db().financialTransaction.create({ data: { orderId: order.id, amazonTransactionId: 'OLD-1', transactionType: 'Refund', transactionDate: new Date('2026-12-10T10:00:00Z'), amount: -10, currencyCode: 'EUR', amazonFee: 1.8, grossRevenue: -10, netRevenue: -8.2, status: 'Completed', amazonMetadata: { postedDate: '2026-12-10T10:00:00Z', isRefund: true } } }))
    amazon.events = [sale('OLD-1', '2026-12-08T08:00:00Z', 30), back('OLD-1', '2026-12-10T10:00:00Z', 10), back('OLD-1', '2026-12-12T11:00:00Z', 5), sale('OLD-2', '2026-12-09T08:00:00Z', 20), sale('NOT-OURS', '2026-12-09T08:00:00Z', 20)]
    expect(await night()).toMatchObject({ added: 3, completed: 1 })
    const rows = await money()
    expect(rows.map((r) => [r.transactionType, Number(r.amount)])).toEqual([['Order', 30], ['Order', 20], ['Refund', -10], ['Refund', -5]])
    expect(rows[2].amazonMetadata).toMatchObject({ postedDate: '2026-12-10T10:00:00Z', tax: 2.2, feeBack: 1.5, feeTaken: 0.3 })
    // The same days once more, from the beginning: not one row more, and nothing left to complete.
    await inside(() => db().amazonMoneyAgain.deleteMany())
    expect(await night()).toMatchObject({ added: 0, completed: 0 })
    expect(await money()).toEqual(rows)
  })

  it('🔴 Amazon says "too many calls": it stops at once, keeps what it has, and goes on there the next night', async () => {
    amazon.events = [sale('OLD-1', '2026-12-26T08:00:00Z', 30), sale('OLD-2', '2026-12-16T08:00:00Z', 20)]
    Object.assign(amazon, { failAt: 3, error: Object.assign(new Error('You exceeded your quota for the requested resource.'), { code: 'QuotaExceeded' }) })
    expect(await night(0)).toEqual({ state: 'TOO_OFTEN', days: 10, added: 1, completed: 0 })
    expect(amazon.asks).toHaveLength(3)
    expect(await state()).toMatchObject({ doneFrom: '2026-12-20', nightsLeft: 6, lastStop: 'TOO_OFTEN' })
    amazon.error = null
    expect(await night(1)).toMatchObject({ state: 'READ', days: 30, added: 1 })
    expect(amazon.asks[3]).toMatchObject({ from: '2026-12-15', to: '2026-12-20' })
    expect(await state()).toMatchObject({ lastStop: null })
  })

  it('no answer from Amazon is another word, and no account is no read', async () => {
    Object.assign(amazon, { failAt: 1, error: new Error('Amazon did not answer: timeout') })
    expect(await night()).toMatchObject({ state: 'NO_ANSWER', days: 0 })
    account.id = null
    expect(await night()).toMatchObject({ state: 'NO_ACCOUNT' })
    expect(amazon.asks).toHaveLength(1)
  })

  it('another account of the same business has its own 180 days', async () => {
    await night()
    account.id = 'account-two'
    await night(1)
    expect(amazon.asks[6]).toMatchObject({ to: '2026-12-31', accountId: 'account-two' })
    expect(await inside(() => db().amazonMoneyAgain.count())).toBe(2)
  })

  it('🔴 two businesses with the same order number: each one gets its own money and has its own nights', async () => {
    amazon.events = [sale('OLD-1', '2026-12-26T08:00:00Z', 30)]
    await night()
    expect((await money(other))).toEqual([])
    expect(await other(() => oldAmazonMoneyState())).toBeNull()
    expect(await other(() => readOldAmazonMoney(NIGHT(0), 0))).toMatchObject({ added: 1 })
    expect([(await money()).length, (await money(other)).length]).toEqual([1, 1])
  })

  it('🔴 the Tax page says it too, and no file with Amazon’s money is "Ready" before it is done', async () => {
    await night()
    const { taxTab } = await import('./insights/tabs.js'), { periodOf } = await import('./numbers/period.js')
    const ask = (channels: string[]) => inside(() => taxTab({ period: periodOf({ key: 'custom', first: '2026-10-01', last: '2026-10-31', compare: 'none' }, 'Europe/Rome', NIGHT(0)), filter: { channels, markets: [] }, fresh: false }))
    const [all, shop] = [await ask([]), await ask(['SHOPIFY'])]
    expect(all.amazonAgain).toMatchObject({ nightsLeft: expect.any(Number) })
    expect(all.papers.filter((p) => ['vat', 'oss', 'orders'].includes(p.file ?? '')).map((p) => [p.state, p.ready])).toEqual(Array(3).fill(['Amazon is read again', false]))
    expect(shop.amazonAgain).toBeNull()
  })

  it('runs only where the daily read runs, and a line stops it', async () => {
    const job = async (env: Record<string, string>) => { for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v); amazon.asks = []; await inside(() => runAmazonMoneyAgain()); vi.unstubAllEnvs(); return amazon.asks.length > 0 }
    Object.assign(amazon, { failAt: 1, error: new Error('stop here') })
    expect(await job({ NEXUS_ENABLE_AMAZON_FINANCIAL_CRON: '' })).toBe(false)
    expect(await job({ NEXUS_ENABLE_AMAZON_FINANCIAL_CRON: '1', NEXUS_ENABLE_AMAZON_MONEY_AGAIN: '0' })).toBe(false)
    expect(await job({ NEXUS_ENABLE_AMAZON_FINANCIAL_CRON: '1' })).toBe(true)
  })
})
