/**
 * Returns › Rules: the rule of a channel that a person switched off on the old page Policies (25 December 2026). The database
 * allows one row for "all markets" of a channel, on or off (ReturnPolicy_scope_uniq, in packages/database/prisma/live-locks.sql). Before, each change in that column wanted a second row and failed.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { inside, returnsShop } from '../../../test-support/returns-app.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
import { rulesView, saveCell, saveException } from './rules-page.js'

const db = () => database.client as any
const owner = { can: () => true, seesMoney: true, userId: null } as never
const who = { userId: null, ip: null }
const view = () => inside(() => rulesView(owner))
const days = async (channel: 'EBAY' | 'SHOPIFY') => (await view()).lines.find((l) => l.id === 'days')!.cells[channel]

beforeAll(async () => {
  database = await formulaDatabase()
  await returnsShop(database)
}, 240_000)
afterAll(async () => { await database?.close() })
beforeEach(() => inside(async () => { await db().returnPolicy.deleteMany({}); await db().returnPolicy.create({ data: { id: 'off-ebay', channel: 'EBAY', windowDays: 60, restockingFeePct: 10, isActive: false } }) }))

describe('a rule that was switched off on the old page', () => {
  it('🔴 is named as switched off, with what it says; the table shows the start values that count', async () => {
    expect((await view()).off).toEqual([{ id: 'old:off-ebay', column: 'EBAY', name: 'eBay', says: '60 days · 10 % fee' }])
    expect(await days('EBAY')).toMatchObject({ value: 14, held: expect.stringContaining('switched off') })
    expect((await view()).exceptions).toEqual([])
    expect(await days('SHOPIFY')).not.toHaveProperty('held')
  })
  it('🔴 a change in its column is refused in words, and nothing of it is lost', async () => {
    expect(await inside(() => saveCell({ column: 'EBAY', line: 'days', value: 30 }, who))).toMatchObject({ ok: false, status: 409, code: 'SWITCHED_OFF', error: expect.stringContaining('Switch it on') })
    expect(await inside(() => db().returnPolicy.findMany())).toMatchObject([{ id: 'off-ebay', windowDays: 60, isActive: false }])
  })
  it('🔴 switched on again it counts, can be changed, and Undo switches it off', async () => {
    const on = await inside(() => saveException('old:off-ebay', { on: true }, who))
    expect(on).toMatchObject({ ok: true, body: { undo: { on: false } } })
    expect((await view()).off).toEqual([])
    expect(await days('EBAY')).toMatchObject({ value: 60 })
    expect(await inside(() => saveCell({ column: 'EBAY', line: 'days', value: 30 }, who))).toMatchObject({ ok: true, body: { undo: { column: 'EBAY', line: 'days', value: 60 } } })
    expect(await inside(() => db().returnPolicy.count())).toBe(1)
    await inside(() => saveException('old:off-ebay', { on: false }, who))
    expect((await view()).off).toHaveLength(1)
  })
  it('a channel without any row makes its first one', async () => {
    expect(await inside(() => saveCell({ column: 'SHOPIFY', line: 'days', value: 30 }, who))).toMatchObject({ ok: true })
    expect(await days('SHOPIFY')).toMatchObject({ value: 30 })
  })
})
