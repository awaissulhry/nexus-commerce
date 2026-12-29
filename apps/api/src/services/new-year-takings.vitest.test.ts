/**
 * The takings of a day at the change of the year. From 1 January 2027 on a day begins at midnight where the shop is; every day of
 * before stays as it was counted, in UTC. So 31 December is one hour shorter, and no sale stands in two days or in none.
 * An invented shop in Italy on PostgreSQL (PGlite). Every order is 122.00.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, key) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), key) }) }
})
import { inside, paperShop, TEST_ISSUER } from '../test-support/paper-shop.js'
import { generateCorrispettiviDaily, takingsDay } from './corrispettivi.service.js'
import { takingsByDay } from './insights/takings.js'
import { rangeOfDays } from './numbers/period.js'
import { orderReport } from './orders/order-report.service.js'

const ROME = 'Europe/Rome'
const { order } = paperShop(() => database.client as any)
const sold = (at: string, channel = 'SHOPIFY') => order(channel, '122.00', [{ quantity: 1, price: '122.00' }], { channelOrderId: `${channel} ${at}`, fiscalKind: 'B2C', partitaIva: null, purchaseDate: new Date(at) })
/** The moments on the server's clock (UTC); Rome is one hour ahead. */
const LAST_OF_30 = '2026-12-30T23:30:00Z', OLD_EVENING = '2026-12-31T22:59:59Z', NEW_FIRST = '2026-12-31T23:00:00Z', NEW_NIGHT = '2026-12-31T23:59:00Z', NEW_NOON = '2027-01-01T12:00:00Z', SECOND = '2027-01-01T23:30:00Z'
const ALL = [LAST_OF_30, OLD_EVENING, NEW_FIRST, NEW_NIGHT, NEW_NOON, SECOND]
const DAYS = { '2026-12-30': [LAST_OF_30], '2026-12-31': [OLD_EVENING], '2027-01-01': [NEW_FIRST, NEW_NIGHT, NEW_NOON], '2027-01-02': [SECOND], '2027-01-03': [] }

beforeAll(async () => {
  for (const [key, value] of Object.entries(TEST_ISSUER)) vi.stubEnv(`NEXUS_ISSUER_${key}`, value)
  database = await formulaDatabase()
  for (const at of ALL) await sold(at)
  await sold(NEW_NIGHT, 'EBAY')
})
afterAll(async () => { vi.useRealTimers(); vi.unstubAllEnvs(); await database?.close() })

describe('the takings at the change of the year', () => {
  it('the file of each day holds the sales of that day in Rome from 2027 on, and each sale stands in one file', async () => {
    const counts: Record<string, number> = {}
    for (const day of Object.keys(DAYS)) counts[day] = (await inside(() => generateCorrispettiviDaily(day))).orderCount
    expect(counts).toEqual(Object.fromEntries(Object.entries(DAYS).map(([day, sales]) => [day, sales.length])))
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(ALL.length)
  })

  it('the page says the same days, and eBay beside them on the same ones', async () => {
    const page = async (first: string, last: string) => (await inside(() => takingsByDay({ ...rangeOfDays(first, last, ROME), timeZone: ROME }))).days.map((d) => [d.day, d.file.orders, d.ebay.orders])
    expect(await page('2026-10-01', '2026-12-31')).toEqual([['2026-12-30', 1, 0], ['2026-12-31', 1, 0]])
    expect(await page('2027-01-01', '2027-03-31')).toEqual([['2027-01-01', 3, 1], ['2027-01-02', 1, 0]])
  })

  it('one day ends where the next begins, also over the change of the year and of the summer time', () => {
    for (const [day, next] of [['2026-06-30', '2026-07-01'], ['2026-12-30', '2026-12-31'], ['2026-12-31', '2027-01-01'], ['2027-01-01', '2027-01-02'], ['2027-03-28', '2027-03-29']]) {
      expect(takingsDay(day, ROME).end.getTime() + 1).toBe(takingsDay(next, ROME).start.getTime())
    }
    expect([takingsDay('2026-12-31', ROME).start.toISOString(), takingsDay('2027-01-01', ROME).start.toISOString(), takingsDay('2027-07-01', ROME).start.toISOString()]).toEqual(['2026-12-31T00:00:00.000Z', '2026-12-31T23:00:00.000Z', '2027-06-30T22:00:00.000Z'])
  })

  it('money that went back at 00:30 in Rome on 1 January is said on 1 January', async () => {
    const back = async (day: string) => (await inside(() => generateCorrispettiviDaily(day))).paidBack
    const db = database.client as any
    const o = await inside(() => db.order.findFirst({ where: { channelOrderId: `SHOPIFY ${OLD_EVENING}` } })) as { id: string }
    const ret = await inside(() => db.return.create({ data: { orderId: o.id, channel: 'SHOPIFY', status: 'REFUNDED', refundStatus: 'REFUNDED', refundCents: 2000, refundedAt: new Date('2026-12-31T23:30:00Z') } })) as { id: string }
    await inside(() => db.refund.create({ data: { returnId: ret.id, amountCents: 2000, channel: 'SHOPIFY', channelStatus: 'POSTED', channelPostedAt: new Date('2026-12-31T23:30:00Z') } }))
    expect([await back('2026-12-31'), await back('2027-01-01')]).toEqual([0, 20])
  })

  it('"the takings of yesterday", asked at 00:30 in Rome on 1 January, are those of 31 December', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-31T23:30:00Z') })
    try { expect(await inside(() => orderReport('corrispettivi'))).toMatchObject({ date: '2026-12-31', orderCount: 1 }) } finally { vi.useRealTimers() }
  })
})
