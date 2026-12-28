/**
 * Returns › Rules: "Dear goods: ask me first" and "Money back within". Both stood on the old page Policies, and the server kept
 * obeying them while no page showed them (25 December 2026).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { inside, returnsShop } from '../../../test-support/returns-app.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
import { rulesView, saveCell } from './rules-page.js'
import { ruleBook, whyNotByItself } from './rules.js'

const db = () => database.client as any
const owner = { can: () => true, seesMoney: true, userId: null } as never
const who = { userId: null, ip: null }
const cell = async (line: string, column = 'EBAY') => (await inside(() => rulesView(owner))).lines.find((l) => l.id === line)!.cells[column as 'EBAY']
const save = (line: string, value: unknown, column = 'EBAY') => inside(() => saveCell({ column, line, value }, who))
const base = async (channel = 'EBAY') => (await inside(() => ruleBook())).base(channel)

beforeAll(async () => { database = await formulaDatabase(); await returnsShop(database) }, 240_000)
afterAll(async () => { await database?.close() })
beforeEach(() => inside(async () => { await db().returnPolicy.deleteMany({}); await db().returnPolicy.create({ data: { channel: 'EBAY', windowDays: 30, refundDeadlineDays: 8, highValueThresholdCents: 12_345 } }) }))

describe('the two lines', () => {
  it('🔴 show what the database holds, also a value that is in no list', async () => {
    expect(await cell('moneyBack')).toMatchObject({ value: 8, choices: expect.arrayContaining([{ value: 8, label: '8 days' }, { value: 14, label: '14 days' }]) })
    expect(await cell('lookFirst')).toMatchObject({ value: 12_345, choices: expect.arrayContaining([{ value: 0, label: 'never' }]) })
    expect([await cell('lookFirst', 'SHOPIFY'), await cell('moneyBack', 'SHOPIFY')]).toMatchObject([{ value: 0 }, { value: 14 }])
  })
  it('🔴 a change counts at once, and Undo puts back exactly what stood there', async () => {
    const paid = { days: { day: 3, inTime: true, inLaw: true }, reason: 'small' as const, paidCents: 12_400, canTell: true as const }
    const why = async () => whyNotByItself({ rule: { ...(await base()), autoYes: true, backUntil: null, askFirst: false, notTaken: false, exceptions: [] }, ...paid })
    expect(await why()).toContain('worth a lot')
    const never = await save('lookFirst', 0)
    expect(never).toMatchObject({ ok: true, body: { undo: { line: 'lookFirst', value: 12_345 } } })
    expect([await why(), (await base()).highValueCents]).toEqual([null, null])
    const from = await save('lookFirst', 20_000)
    expect((await base()).highValueCents).toBe(20_000)
    await save('lookFirst', (from as { body: { undo: { value: unknown } } }).body.undo.value)
    expect((await base()).highValueCents, 'Undo of the first limit: none again').toBeNull()
    expect(await save('moneyBack', 5)).toMatchObject({ ok: true, body: { undo: { value: 8 } } })
    expect((await base()).refundDays).toBe(5)
  })
  it('🔴 never later than the law, and nothing where the channel decides', async () => {
    for (const value of [0, 15, 3.5, '7']) expect(await save('moneyBack', value), String(value)).toMatchObject({ ok: false, code: 'BAD_VALUE' })
    for (const value of [-1, 1.5]) expect(await save('lookFirst', value), String(value)).toMatchObject({ ok: false, code: 'BAD_VALUE' })
    expect(await save('lookFirst', 5000, 'AMAZON')).toMatchObject({ ok: false, code: 'LOCKED' })
    expect(await save('moneyBack', 7, 'AMAZON_SHIPS')).toMatchObject({ ok: false, code: 'LOCKED' })
    expect(await save('moneyBack', 7, 'AMAZON'), 'our own clock, also for Amazon orders that we ship').toMatchObject({ ok: true })
    expect((await base('AMAZON'))).toMatchObject({ refundDays: 7, windowDays: 30 })
  })
})
