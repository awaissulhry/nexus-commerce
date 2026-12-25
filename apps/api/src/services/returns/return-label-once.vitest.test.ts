/**
 * The label for the way back is bought once: two presses at one moment (two tabs, a rule and a person) ask the carrier once. Real SQL
 * (PGlite, production schema); the carrier is a stand-in, no parcel is ever made.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { inside, noQueue, returnsShop } from '../../test-support/returns-app.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../../lib/queue.js', () => noQueue(() => vi.fn()))
/** `meanwhile` runs while the carrier makes the label. */
const carrier = vi.hoisted(() => ({ bought: 0, refuse: false, meanwhile: null as null | (() => Promise<unknown>) }))
vi.mock('../sendcloud/index.js', () => {
  class SendcloudError extends Error { constructor(message: string, readonly status: number, readonly code: string) { super(message) } }
  return {
    SendcloudError, resolveCredentials: async () => ({}), listShippingMethods: async () => [{ id: 7, price: 4.9, carrier: 'test' }],
    createParcel: async () => { const work = carrier.meanwhile; carrier.meanwhile = null; await work?.(); if (carrier.refuse) throw new SendcloudError('No street.', 400, 'BAD_ADDRESS'); carrier.bought++; return { id: 100 + carrier.bought, tracking_number: `TEST${carrier.bought}`, label: { normal_printer: [`https://labels.example.test/${carrier.bought}.pdf`] } } },
  }
})
vi.mock('./desk/address.js', () => ({ returnAddressFor: async () => ({ name: 'Test shop', address: 'Test street 1', address2: null, city: 'Testville', postalCode: '00000', country: 'IT' }) }))
const { generateReturnLabel } = await import('./return-label.service.js')
const quiet = { warn: () => undefined, error: () => undefined }

let shop: Awaited<ReturnType<typeof returnsShop>>
beforeAll(async () => { database = await formulaDatabase(); shop = await returnsShop(database) }, 180_000)
afterAll(async () => { await database?.close() }, 60_000)
const press = (id: string) => inside(() => generateReturnLabel(id, quiet as never, { userId: 'person-1', ip: null }))

describe('one return, one label', () => {
  it('🔴 two more presses while the carrier makes the label: one label is bought, the others read why', async () => {
    const id = await shop.ret(await shop.order({ channel: 'SHOPIFY' }))
    const others: Array<Awaited<ReturnType<typeof press>>> = []
    carrier.meanwhile = async () => { others.push(await press(id), await press(id)) }
    expect(await press(id)).toMatchObject({ ok: true })
    expect(carrier.bought).toBe(1)
    expect(others.map((a) => [a.ok, (a.body as { code: string }).code])).toEqual([[false, 'LABEL_IN_PROGRESS'], [false, 'LABEL_IN_PROGRESS']])
    expect(await shop.row(id)).toMatchObject({ returnLabelUrl: 'https://labels.example.test/1.pdf', returnTrackingNumber: 'TEST1' })
  })
  it('the carrier said no: the next press can try again at once; a mark of a process that stopped holds nobody for ever', async () => {
    const id = await shop.ret(await shop.order({ channel: 'SHOPIFY' }))
    carrier.refuse = true
    expect(await press(id)).toMatchObject({ ok: false, body: { code: 'BAD_ADDRESS' } })
    carrier.refuse = false
    expect((await shop.row(id)).returnLabelGeneratedAt).toBeNull()
    await inside(() => shop.db.return.update({ where: { id }, data: { returnLabelGeneratedAt: new Date(Date.now() - 10 * 60_000) } }))
    expect(await press(id)).toMatchObject({ ok: true })
    expect(carrier.bought).toBe(2)
  })
})
