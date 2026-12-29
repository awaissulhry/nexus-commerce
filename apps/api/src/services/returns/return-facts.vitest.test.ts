/**
 * Goods and money of a return: the rule on a loaded row and the database filter say the same, for every mix of status,
 * times and refund rows (a number above the list opens exactly its rows). Real SQL (PGlite, production schema).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { FACT_SELECT, GOODS, goodsOf, goodsTimesToKeep, goodsWhere, labelIsTest, MONEY, moneyOf, moneyWhere, notForStock, statusAfterGoods } from './return-facts.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)

const STATUSES = ['REQUESTED', 'AUTHORIZED', 'IN_TRANSIT', 'RECEIVED', 'INSPECTING', 'RESTOCKED', 'REFUNDED', 'REJECTED', 'SCRAPPED'] as const
const TIMES = ['authorizedAt', 'inTransitAt', 'receivedAt', 'inspectedAt', 'restockedAt', 'scrappedAt'] as const
const REFUNDS = [[], ['PENDING'], ['POSTED'], ['FAILED'], ['MANUAL_REQUIRED'], ['NOT_IMPLEMENTED'], ['UNKNOWN'], ['FAILED', 'POSTED'], ['NOT_IMPLEMENTED', 'POSTED'], ['FAILED', 'UNKNOWN']]
const REFUND_STATUS = ['PENDING', 'REFUNDED', 'CHANNEL_FAILED', 'CHANNEL_MANUAL', 'CHANNEL_UNKNOWN']

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const at = new Date()
    const rows = STATUSES.flatMap((status) => [null, ...TIMES].map((time) => ({ status, ...(time ? { [time]: at } : {}) })))
    await database.client.return.createMany({ data: rows.map((row) => ({ channel: 'EBAY', ...row })) as never })
    for (const status of ['RECEIVED', 'REFUNDED', 'REJECTED'] as const) for (const refundStatus of REFUND_STATUS) for (const isFbaReturn of [false, true]) for (const refunds of REFUNDS) {
      await database.client.return.create({ data: { channel: 'AMAZON', status, refundStatus, isFbaReturn, refunds: { create: refunds.map((channelStatus) => ({ amountCents: 1, channel: 'AMAZON', channelStatus })) } } as never })
    }
  })
}, 180_000)
afterAll(async () => { await database?.close() }, 60_000)

describe('one rule for a row and for the filter', () => {
  it('goods and money: every filter finds exactly the rows the rule names, and every row is in one', async () => {
    const all = await inside(() => database.client.return.findMany({ select: { id: true, ...FACT_SELECT } }))
    expect(all.length).toBe(9 * 7 + 3 * 5 * 2 * 10)
    const ids = (list: Array<{ id: string }>) => list.map((r) => r.id).sort()
    for (const goods of GOODS) expect(ids(await inside(() => database.client.return.findMany({ where: goodsWhere(goods), select: { id: true } }))), goods).toEqual(ids(all.filter((r) => goodsOf(r) === goods)))
    for (const money of MONEY) expect(ids(await inside(() => database.client.return.findMany({ where: moneyWhere(money), select: { id: true } }))), money).toEqual(ids(all.filter((r) => moneyOf(r) === money)))
    expect(await inside(() => database.client.return.count({ where: moneyWhere(...MONEY) }))).toBe(all.length)
    expect(ids(await inside(() => database.client.return.findMany({ where: goodsWhere('approved', 'on_the_way'), select: { id: true } })))).toEqual(ids(all.filter((r) => ['approved', 'on_the_way'].includes(goodsOf(r)))))
  })
})

describe('the facts', () => {
  const at = new Date()
  it('a refund does not hide where the goods are; a restock does not hide that money is owed', () => {
    expect(goodsOf({ status: 'REFUNDED', receivedAt: at })).toBe('arrived')
    expect(goodsOf({ status: 'REFUNDED', restockedAt: at, receivedAt: at })).toBe('in_stock')
    expect(goodsOf({ status: 'REFUNDED' })).toBe('none')
    expect(moneyOf({ status: 'RESTOCKED', refundStatus: 'PENDING', isFbaReturn: false, refunds: [] })).toBe('open')
    expect(statusAfterGoods('REFUNDED', 'RESTOCKED')).toBe('REFUNDED')
    expect(statusAfterGoods('INSPECTING', 'RESTOCKED')).toBe('RESTOCKED')
  })
  it('keeps the goods step a refund writes over', () => {
    expect(goodsTimesToKeep({ status: 'IN_TRANSIT', updatedAt: at })).toEqual({ inTransitAt: at })
    expect(goodsTimesToKeep({ status: 'IN_TRANSIT', inTransitAt: at, updatedAt: at })).toEqual({})
    expect(goodsTimesToKeep({ status: 'REFUNDED', updatedAt: at })).toEqual({})
  })
  it('grade AND place let an item into stock', () => {
    expect(notForStock({ conditionGrade: 'GOOD', disposition: 'SELLABLE' })).toBeNull()
    expect(notForStock({ conditionGrade: 'NEW', disposition: null })).toBeNull()
    expect(notForStock({ conditionGrade: 'GOOD', disposition: 'QUARANTINE' })).toBe('place Quarantine')
    expect(notForStock({ conditionGrade: 'DAMAGED', disposition: 'SELLABLE' })).toBe('grade Damaged')
    expect(notForStock({ conditionGrade: null, disposition: 'SELLABLE' })).toBe('not graded')
  })
  it('knows a made-up label, also one from before the flag', () => {
    expect(labelIsTest({ returnLabelIsTest: true })).toBe(true)
    expect(labelIsTest({ returnTrackingNumber: 'MOCK1700000000' })).toBe(true)
    expect(labelIsTest({ returnTrackingNumber: 'IT123' })).toBe(false)
  })
})
